import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { getTextWidth } from '@evenrealities/pretext'
import { WIDGET_DATA_ROUTE, WIDGET_ROW_ICON, WIDGET_ROWS, WIDGET_TEXT_WIDTH, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import { createGateway } from '../src/index.ts'
import { recentWidgetReplies } from '../src/widget.ts'
import { request } from './request.ts'

const personalKeys = ['synthetic-cursor-key-alice', 'synthetic-cursor-key-rene']
const longReply = 'The release moved\nto Friday afternoon and the updated agenda is ready for everyone to review.'
const entry = (seq: number, entryKind: string, text: string, timestampMs: number, role = 'assistant') => ({
  seq: String(seq), entryKind, body: Buffer.from(JSON.stringify({ text, timestampMs, role })).toString('base64'),
})

test('a widget grant returns the four newest conversations for its account, one incoming reply each', async () => {
  let providerCalls = 0
  const bots = [
    { agentId: 'scout', name: 'Scout', at: 400 },
    { agentId: 'studio', name: 'Studio', at: 750 },
    { agentId: 'ops', name: 'Ops', at: 600 },
    { agentId: 'older', name: 'Older bot', at: 300 },
  ]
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
      const agents = owner ? [
        { agentId: 'quiet', name: 'Quiet bot' }, { agentId: 'other', name: 'Rene bot' },
        { agentId: 'room-quiet', name: 'Quiet group', kind: 2 },
      ] : [
        ...bots.map(({ agentId, name }) => ({ agentId, name })),
        { agentId: 'room', viewerSessionId: 'room-session', name: 'Project group', kind: 2 },
      ]
      return Response.json({ agents })
    }
    assert.equal(path, 'ListGrokBotTranscriptEntries')
    const { agentId, sessionId, limit, beforeSeq } = await upstream.json()
    assert.equal(limit, beforeSeq ? 64 : 16)
    if (owner) {
      assert.ok(['quiet', 'other', 'room-quiet'].includes(agentId))
      return Response.json({ entries: agentId === 'other' ? [entry(1, 'send-message', 'Rene reply', 200)] : [] })
    }
    const bot = bots.find(item => item.agentId === agentId)
    if (bot) return Response.json({ entries: [entry(18, 'send-message', `Reply from ${bot.name}.`, bot.at)] })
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
  const rejected = await fetchWidget({ token: tampered })
  assert.equal(rejected.status, 401)
  assert.equal(rejected.headers.get('X-Grokbot-Widget-Schema'), '2')
  assert.equal((await fetchWidget({ token: personalKeys[0] })).status, 401)
  assert.equal(providerCalls, beforeInvalid)

  const reply = await fetchWidget({ ...grant, owner: 'ignored-client-owner' })
  assert.equal(reply.status, 200)
  assert.equal(reply.headers.get('Cache-Control'), 'no-store')
  const data = await reply.json()
  assert.deepEqual(Object.keys(data).sort(), ['title', ...WIDGET_ROWS.flatMap(row => Object.values(row))].sort())
  assert.equal(data.title, 'Latest reply')
  assert.deepEqual(WIDGET_ROWS.map(row => data[row.source]), ['Project group', 'Studio', 'Ops', 'Scout'])
  assert.deepEqual(WIDGET_ROWS.map(row => data[row.icon]), Array(4).fill(WIDGET_ROW_ICON))
  assert.deepEqual(WIDGET_ROWS.slice(1).map(row => data[row.expanded]), ['Reply from Studio.', 'Reply from Ops.', 'Reply from Scout.'])
  assert.match(data.preview, /^The release moved to .+…$/u)
  assert.ok(getTextWidth(data.preview) <= WIDGET_TEXT_WIDTH.preview && getTextWidth(data.expanded) <= WIDGET_TEXT_WIDTH.expanded)
  assert.ok(data.expanded.length > data.preview.length)
  assert.doesNotMatch(data.expanded, /draft|Newer user/u)

  const quieter = await fetchWidget(await issue(personalKeys[1]))
  assert.equal(quieter.status, 200)
  const quietData = await quieter.json()
  assert.deepEqual(WIDGET_ROWS.map(row => quietData[row.source]), ['Rene bot', 'Quiet bot', 'Quiet group', ''])
  assert.deepEqual(WIDGET_ROWS.map(row => quietData[row.expanded]), ['Rene reply', 'No replies yet.', 'No replies yet.', ''])
  assert.ok(WIDGET_ROWS.slice(0, 3).every(row => quietData[row.icon] === WIDGET_ROW_ICON))
  assertUnlitIcon(quietData.icon4)
})

function assertUnlitIcon(value: string) {
  const png = Buffer.from(value, 'base64')
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), 24)
  assert.equal(png.readUInt32BE(20), 24)
  assert.deepEqual([...png.subarray(24, 26)], [8, 0])
  assert.equal(png.subarray(37, 41).toString(), 'IDAT')
  assert.deepEqual(inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))), Buffer.alloc(24 * 25))
}

test('an empty roster leaves one status line and sends valid unlit PNGs for all slots', async () => {
  const data = await recentWidgetReplies(async () => ({ agents: [] }), new AbortController().signal)
  assert.equal(data.preview, 'No bot replies yet.')
  for (const row of WIDGET_ROWS) {
    assert.equal(data[row.source], '')
    assertUnlitIcon(data[row.icon])
  }
})
