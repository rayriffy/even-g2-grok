import { WIDGET_GRANT_STORAGE, type WidgetGrant } from '@rayriffy/g2-grokbot-protocol'
import type { Account } from './session.ts'

type Storage = {
  getLocalStorage(key: string): Promise<string>
  setLocalStorage(key: string, value: string): Promise<boolean>
}
type StoredGrant = WidgetGrant & { owner: string }
const RENEWAL_WINDOW = 2 * 24 * 60 * 60 * 1000
export type ConfigureWidget = (account: Account | undefined, signal: AbortSignal, renew: boolean) => Promise<void>

export class WidgetPreference {
  enabled = false
  working = false
  status = ''
  error = ''
  private request?: AbortController
  private readonly configure: ConfigureWidget
  private readonly render: () => void

  constructor(configure: ConfigureWidget, render: () => void) {
    this.configure = configure
    this.render = render
  }

  sync(active: Account | undefined, renew = false) {
    this.close()
    const request = this.request = new AbortController()
    const account = this.enabled ? active : undefined
    this.working = true
    this.status = ''
    this.error = ''
    this.render()
    void this.configure(account, request.signal, renew).then(() => {
      if (!request.signal.aborted && account) this.status = 'Ready to add from Dashboard settings.'
    }).catch(error => {
      if (!request.signal.aborted) this.error = error instanceof Error ? error.message : 'Could not set up the Dashboard widget.'
    }).finally(() => {
      if (request.signal.aborted) return
      this.working = false
      this.render()
    })
  }

  close() { this.request?.abort() }
}

function storedGrant(json: string): Partial<StoredGrant> {
  try { return JSON.parse(json) ?? {} }
  catch { return {} }
}

export function widgetSettings(storage: () => Storage | undefined, issue: (key: string, signal: AbortSignal) => Promise<WidgetGrant>): ConfigureWidget {
  let writes = Promise.resolve()

  return async (account: Account | undefined, signal: AbortSignal, renew: boolean) => {
    const bridge = storage()
    if (!bridge) {
      if (!account) return
      throw new Error('Open Grok Bot in the Even Realities app to set up the widget.')
    }

    function serialize<T>(task: () => Promise<T>) {
      const result = writes.then(() => {
        signal.throwIfAborted()
        return task()
      })
      writes = result.then(() => {}, () => {})
      return result
    }

    const save = async (value: string) => {
      if (!await bridge.setLocalStorage(WIDGET_GRANT_STORAGE, value)) throw new Error('Could not save Dashboard widget settings.')
    }

    const current = await serialize(async () => {
      const raw = await bridge.getLocalStorage(WIDGET_GRANT_STORAGE)
      const previous = storedGrant(raw)
      signal.throwIfAborted()
      if (raw && (!account || previous.owner !== account.id || renew)) await save('')
      return previous
    })
    if (!account || (!renew && current.owner === account.id && current.token &&
      (current.expiresAt ?? 0) > Date.now() + RENEWAL_WINDOW)) return

    const grant = await issue(account.key, signal)
    if (!grant.token || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= Date.now()) {
      throw new Error('Gateway returned an invalid widget grant.')
    }
    await serialize(() => save(JSON.stringify({ ...grant, owner: account.id })))
  }
}
