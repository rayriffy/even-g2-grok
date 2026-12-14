import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { WIDGET_GRANT_STORAGE, WIDGET_ROW_ICON, WIDGET_ROWS, WIDGET_TEXT_WIDTH, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import { widgetSettings } from '../src/widget.ts'

interface Container {
  containerID: number
  containerName: string
  xPosition: number
  yPosition: number
  width: number
  height: number
}

test('Dashboard rows fit both canvases with the existing pixel icon before each name', async () => {
  const sourceIcon = await readFile(new URL('../../../assets/grok-bot-icon.png', import.meta.url))
  assert.deepEqual(Buffer.from(WIDGET_ROW_ICON, 'base64'), sourceIcon)
  const layout = JSON.parse(await readFile(new URL('../widget/layout.json', import.meta.url), 'utf8'))
  for (const [view, canvasWidth] of [['card', 352], ['expanded', 576]] as const) {
    const { textObject: text, imageObject: icons, containerTotalNum } = layout[view] as {
      textObject: Container[]; imageObject: Container[]; containerTotalNum: number
    }
    const rows = view === 'card' ? WIDGET_ROWS.filter(row => 'preview' in row) : WIDGET_ROWS
    assert.equal(text.length, rows.length * 2)
    assert.equal(icons.length, rows.length)
    const containers = [...text, ...icons]
    assert.equal(containerTotalNum, containers.length)
    assert.equal(new Set(containers.map(container => container.containerID)).size, containers.length)
    assert.ok(containers.every(container =>
      container.xPosition >= 0 && container.yPosition >= 0 &&
      container.xPosition + container.width <= canvasWidth && container.yPosition + container.height <= 288))

    for (const [index, row] of rows.entries()) {
      const name = text[index * 2]
      const preview = text[index * 2 + 1]
      const icon = icons[index]
      const showCompact = view === 'card' && 'preview' in row
      assert.equal(name.containerName, row.source)
      assert.equal(preview.containerName, showCompact ? row.preview : row.expanded)
      assert.equal(icon.containerName, row.icon)
      assert.deepEqual([icon.width, icon.height], [24, 24])
      assert.ok(icon.xPosition + icon.width < name.xPosition)
      assert.ok(icon.yPosition >= name.yPosition && icon.yPosition + icon.height <= name.yPosition + name.height)
      assert.ok(name.yPosition + name.height < preview.yPosition)
      assert.ok(name.width >= WIDGET_TEXT_WIDTH.source && preview.width >= WIDGET_TEXT_WIDTH[showCompact ? 'preview' : 'expanded'])
      assert.equal(preview.height, 28)
      if (index + 1 < rows.length) assert.ok(preview.yPosition + preview.height < text[index * 2 + 2].yPosition)
    }
  }
})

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
