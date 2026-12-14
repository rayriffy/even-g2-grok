export interface ChatRef { agentId: string; sessionId: string }
export interface Bot { id: string; name: string; chat?: ChatRef; kind?: 'group' }
export interface Profile { id: string; name: string; email?: string; bots: Bot[]; botNames?: string[] }
export type AccountProfile = Omit<Profile, 'bots'> & { bots?: Bot[] }
export interface Message { id: string; role: 'you' | 'bot'; text: string; at: number }
export interface Transcript { messages: Message[]; cursor: string; busy: boolean; reset?: boolean }
export interface ReadTarget { bot: Bot; cursor: string }
export type ReadResult = { id: string } & ({ transcript: Transcript } | { error: string })

export const WIDGET_GRANT_STORAGE = 'grok-bot-widget-grant-v1'
export const WIDGET_DATA_ROUTE = '/widget/latest-reply'
export interface WidgetGrant { token: string; expiresAt: number }

export const WIDGET_ROWS = [
  { source: 'source', preview: 'preview', expanded: 'expanded', icon: 'icon1' },
  { source: 'source2', preview: 'preview2', expanded: 'expanded2', icon: 'icon2' },
  { source: 'source3', preview: 'preview3', expanded: 'expanded3', icon: 'icon3' },
  { source: 'source4', expanded: 'expanded4', icon: 'icon4' },
] as const
export const WIDGET_TEXT_WIDTH = { source: 268, preview: 300, expanded: 512 } as const

// The existing assets/grok-bot-icon.png, embedded for both the gateway and widget fixtures.
export const WIDGET_ROW_ICON = 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAATklEQVR42mNgGPbgy5cv//HhwWsBIYMptohmFpBqIMkW0cwCSg0kaNGAW4DLwKFvAdHJdtBYQHbGo7kF1LKI6mUQzcukwVeaDp8abcgAANGyN8XM9vBKAAAAAElFTkSuQmCC'
