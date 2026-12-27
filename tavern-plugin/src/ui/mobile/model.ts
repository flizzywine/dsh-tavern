import type { ReactNode } from 'react'

export type Game = { sessionId: string; title?: string; cardName?: string; mode?: string; id?: string }
export type Row = {
  absoluteIndex: number
  messageUid?: string
  floorNo?: number
  projection?: { mode?: string; parts?: { kind: string; text?: string }[] }
  message: { role: string; text?: string; greeting?: boolean; placeholder?: boolean; name?: string }
}
export type Story = { from: number; messages: Row[] }
export type Live = { running: boolean; partial: string }
export type Page = { id: string; title: string; render: (sessionId: string, meta?: unknown) => ReactNode }
export type MobileAdapter = {
  rpc: (
    method: string,
    args: Record<string, unknown>,
    id?: string,
    options?: { signal: AbortSignal; singleAttempt?: boolean } | { singleAttempt: true },
  ) => Promise<any>
  onSession?: (notify: (id: string) => void) => () => void
  poll?: boolean
  current?: () => string
  select?: (id: string) => Promise<unknown>
  watch?: (id: string, update: (live: Live) => void, invalidate: () => void) => () => void
  pages: () => Page[]
  route?: (open: (id: string, meta?: unknown, sessionId?: string) => boolean) => () => void
  exit?: () => void
  formatChoice?: (item: unknown) => string
  project: (story: Story) => Array<Row & { hidden?: boolean; streaming?: boolean; text: string }>
  markdown?: (text: string) => ReactNode
}
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
export const titleOf = (game: Game) => game.title || game.cardName || '未命名会话'

// A dropped reply may already have charged the player. Never replay a command.
export const command = (
  api: Pick<MobileAdapter, 'rpc'>,
  id: string,
  method: string,
  args: Record<string, unknown> = {},
) => api.rpc(method, args, id, { singleAttempt: true })
