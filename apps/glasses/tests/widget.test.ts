import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WIDGET_GRANT_STORAGE, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import { widgetSettings } from '../src/widget.ts'

test('switching accounts clears the old widget grant and discards a stale refresh', async () => {
  let value = ''
  let release: ((grant: WidgetGrant) => void) | undefined
  const issueCalls: string[] = []
  const bridge = {
    async getLocalStorage(key: string) { assert.equal(key, WIDGET_GRANT_STORAGE); return value },
    async setLocalStorage(key: string, next: string) { assert.equal(key, WIDGET_GRANT_STORAGE); value = next; return true },
  }
  const expiresAt = Date.now() + 14 * 24 * 60 * 60 * 1000
  const alice = { id: 'alice', name: 'Alice', key: 'alice-private-key', bots: [] }
  const rene = { id: 'rene', name: 'Rene', key: 'rene-private-key', bots: [] }
  const configure = widgetSettings(() => bridge, async key => {
    issueCalls.push(key)
    if (key === alice.key && issueCalls.length > 1) return new Promise(resolve => { release = resolve })
    return { token: key === alice.key ? 'first-grant' : 'second-grant', expiresAt }
  })

  await configure(alice, new AbortController().signal, false)
  assert.deepEqual(JSON.parse(value), { owner: 'alice', token: 'first-grant', expiresAt })
  await configure(alice, new AbortController().signal, false)
  assert.deepEqual(issueCalls, [alice.key])

  const old = new AbortController()
  const refresh = configure(alice, old.signal, true)
  const stale = assert.rejects(refresh, { name: 'AbortError' })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(value, '')
  old.abort()
  await configure(rene, new AbortController().signal, false)
  release!({ token: 'stale-grant', expiresAt })
  await stale
  assert.deepEqual(JSON.parse(value), { owner: 'rene', token: 'second-grant', expiresAt })
  assert.ok(!value.includes(rene.key))

  await configure(undefined, new AbortController().signal, false)
  assert.equal(value, '')
})
