import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { getTextWidth } from '@evenrealities/pretext'
import { WIDGET_DATA_ROUTE, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import { createGateway } from '../src/index.ts'
import { request } from './request.ts'

const personalKeys = ['synthetic-cursor-key-alice', 'synthetic-cursor-key-rene']
const longReply = 'The release moved\nto Friday afternoon and the updated agenda is ready for everyone to review.'
const entry = (seq: number, entryKind: string, text: string, timestampMs: number, role = 'assistant') => ({
  seq: String(seq), entryKind, body: Buffer.from(JSON.stringify({ text, timestampMs, role })).toString('base64'),
})

test('a widget grant returns only the latest received bot or group reply for its account', async () => {
  let providerCalls = 0
  const app = createGateway(async (input, init) => {
    providerCalls++
    const upstream = new Request(input, init)
    const path = new URL(upstream.url).pathname.split('/').at(-1)
    const bearer = upstream.headers.get('Authorization')
    if (path === 'exchange_user_api_key') {
      const owner = personalKeys.findIndex(key => bearer === `Bearer ${key}`)
      if (owner < 0) return new Response(null, { status: 401 })
      return Response.json({ accessToken: `synthetic-cursor-session-${owner}` })
    }
    const owner = bearer?.endsWith('-1') ? 1 : 0
    assert.equal(bearer, `Bearer synthetic-cursor-session-${owner}`)
    if (path === 'ListGrokBotAgents') {
      const agents = owner ? [{ agentId: 'other', name: 'Rene bot' }] : [
        { agentId: 'scout', name: 'Scout' }, { agentId: 'room', viewerSessionId: 'room-session', name: 'Project group', kind: 2 },
      ]
      return Response.json({ agents })
    }
    assert.equal(path, 'ListGrokBotTranscriptEntries')
    const { agentId, sessionId, limit, beforeSeq } = await upstream.json()
    assert.equal(limit, beforeSeq ? 64 : 16)
    if (owner) {
      assert.equal(agentId, 'other')
      return Response.json({ entries: [] })
    }
    if (agentId === 'scout') return Response.json({ entries: [entry(18, 'send-message', 'Older reply.', 400)] })
    assert.equal(agentId, 'room')
    assert.equal(sessionId, 'room-session')
    if (!beforeSeq) return Response.json({ entries: Array.from({ length: 16 }, (_, i) =>
      entry(16 + i, 'tool-call', 'Newer tool call', 1000 + i)), generation: 5 })
    assert.equal(beforeSeq, '16')
    return Response.json({ entries: [
      entry(7, 'send-message', longReply, 800), entry(11, 'message', 'Newer user message', 900, 'user'),
      entry(12, 'message', 'Private model draft', 950), entry(4, 'send-message', 'Older group reply', 700),
    ], generation: 5 })
  }, randomBytes(32).toString('hex'))

  const issue = async (key: string): Promise<WidgetGrant> => {
    const response = await request(app, '/widget/grant', { method: 'POST', headers: { Authorization: `Bearer ${key}` } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return response.json()
  }
  const fetchWidget = (grant: object) => request(app, WIDGET_DATA_ROUTE, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant: JSON.stringify(grant) }),
  })

  const grant = await issue(personalKeys[0])
  assert.ok(grant.expiresAt > Date.now())
  assert.ok(!grant.token.includes(personalKeys[0]))
  const beforeInvalid = providerCalls
  const tampered = (grant.token[0] === 'A' ? 'B' : 'A') + grant.token.slice(1)
  assert.equal((await fetchWidget({ token: tampered })).status, 401)
  assert.equal((await fetchWidget({ token: personalKeys[0] })).status, 401)
  assert.equal(providerCalls, beforeInvalid)

  const reply = await fetchWidget({ ...grant, owner: 'ignored-client-owner' })
  assert.equal(reply.status, 200)
  assert.equal(reply.headers.get('Cache-Control'), 'no-store')
  const data = await reply.json()
  assert.deepEqual(Object.keys(data).sort(), ['expanded', 'preview', 'source', 'title'])
  assert.equal(data.source, 'Project group')
  assert.match(data.preview, /^The release moved to .+…$/u)
  assert.ok(getTextWidth(data.preview) <= 296 && getTextWidth(data.expanded) <= 520)
  assert.ok(data.expanded.length > data.preview.length)
  assert.doesNotMatch(data.expanded, /draft|Newer user/u)

  const empty = await fetchWidget(await issue(personalKeys[1]))
  assert.equal(empty.status, 200)
  assert.equal((await empty.json()).preview, 'No bot replies yet.')
})
