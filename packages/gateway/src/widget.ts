import { getAdvW, getTextWidth } from '@evenrealities/pretext'
import { WIDGET_ROW_ICON, WIDGET_ROWS, WIDGET_TEXT_WIDTH, type Message, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import { discoveredBots, readGrokChat } from './grok-bot.ts'
import { GatewayError } from './http.ts'

const GRANT_LIFETIME = 30 * 24 * 60 * 60 * 1000
const scope = new TextEncoder().encode('grokbot/latest-reply/v1')
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const cursorKeyFormat = /^[!-~]{12,512}$/
// A decodable, fully unlit 24 × 24 image for a row without a conversation.
const emptyRowIcon = 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAAAAADFHGIkAAAAD0lEQVR42mNgGAWjgPoAAAJYAAEZvjBEAAAAAElFTkSuQmCC'

function invalidGrant() {
  return new GatewayError('Reconnect the Grok Bot Dashboard widget in Accounts.', 401)
}

function encodeToken(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function widgetGrants(secret?: string) {
  let key: Promise<CryptoKey> | undefined
  function encryptionKey() {
    if (key) return key
    if (!secret || !/^[0-9a-f]{64}$/i.test(secret)) throw new GatewayError('Dashboard widget is unavailable on this gateway.', 502)
    const bytes = Uint8Array.from(secret.match(/../g)!, byte => Number.parseInt(byte, 16))
    return key = crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  }

  return {
    async issue(cursorKey: string): Promise<WidgetGrant> {
      const expiresAt = Date.now() + GRANT_LIFETIME
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: scope }, await encryptionKey(),
        encoder.encode(JSON.stringify({ cursorKey, expiresAt })))
      const token = new Uint8Array(iv.length + encrypted.byteLength)
      token.set(iv)
      token.set(new Uint8Array(encrypted), iv.length)
      return { token: encodeToken(token), expiresAt }
    },
    async open(value: unknown): Promise<string> {
      if (typeof value !== 'string') throw invalidGrant()
      const secretKey = await encryptionKey()
      try {
        const { token } = JSON.parse(value)
        if (typeof token !== 'string' || !/^[a-z0-9_-]{50,1024}$/i.test(token)) throw invalidGrant()
        const bytes = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
        const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: scope }, secretKey, bytes.subarray(12))
        const { cursorKey, expiresAt } = JSON.parse(decoder.decode(clear))
        if (typeof cursorKey === 'string' && cursorKeyFormat.test(cursorKey) && Number.isSafeInteger(expiresAt) && expiresAt > Date.now()) return cursorKey
      } catch {
        throw invalidGrant()
      }
      throw invalidGrant()
    },
  }
}

function width(text: string) {
  let pixels = getTextWidth(text)
  for (const glyph of text) {
    if (!/^[\p{Mark}\p{Cf}]$/u.test(glyph) && !getAdvW(glyph.codePointAt(0)!)) pixels += 20
  }
  return pixels
}

function oneLine(value: string, pixels: number) {
  const text = value.replace(/\s+/gu, ' ').replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '').trim()
  let line = ''
  for (const { segment, index } of graphemes.segment(text)) {
    const next = line + segment
    const suffix = index + segment.length === text.length ? '' : '…'
    if (width(next + suffix) > pixels || encoder.encode(next + suffix).byteLength > 256) return line.trimEnd() + '…'
    line = next
  }
  return line
}

export async function recentWidgetReplies(
  rpc: Parameters<typeof readGrokChat>[0], signal: AbortSignal,
) {
  const { agents } = await rpc('ListGrokBotAgents', { includeTeamAgents: false })
  if (agents !== undefined && !Array.isArray(agents)) throw new GatewayError('Could not load the Grok Bot roster.', 502)
  const roster = discoveredBots(agents ?? [])
  const latest: { name: string; message?: Message }[] = []
  for (let offset = 0; offset < roster.length; offset += 4) {
    signal.throwIfAborted()
    const replies = await Promise.all(roster.slice(offset, offset + 4).map(async ({ name, chat }) => {
      if (!chat) return
      try {
        const { messages } = await readGrokChat(rpc, chat, '-1', { latestReply: true })
        const message = messages.reduce<Message | undefined>((best, item) => !best || BigInt(item.id) > BigInt(best.id) ? item : best, undefined)
        return { name, message }
      } catch (error) {
        if (error instanceof GatewayError && error.status === 404) return
        throw error
      }
    }))
    for (const reply of replies) if (reply) latest.push(reply)
    latest.sort((left, right) => (right.message?.at ?? -1) - (left.message?.at ?? -1))
    latest.splice(WIDGET_ROWS.length)
  }

  // Keep the original first-row fields for widget packages already installed.
  const data: Record<string, string> = { title: 'Latest reply' }
  for (const [index, row] of WIDGET_ROWS.entries()) {
    const reply = latest[index]
    const fallback = reply ? 'No replies yet.' : index === 0 ? 'No bot replies yet.' : ''
    const text = reply?.message?.text
    data[row.source] = reply ? oneLine(reply.name, WIDGET_TEXT_WIDTH.source) : ''
    data[row.icon] = reply ? WIDGET_ROW_ICON : emptyRowIcon
    data[row.expanded] = text ? oneLine(text, WIDGET_TEXT_WIDTH.expanded) : fallback
    if ('preview' in row) data[row.preview] = text ? oneLine(text, WIDGET_TEXT_WIDTH.preview) : fallback
  }
  return data
}
