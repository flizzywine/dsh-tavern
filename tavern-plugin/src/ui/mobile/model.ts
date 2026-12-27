import type { ReactNode } from 'react'

import type { ChatPluginExtensions } from '../chat/StoryTurnBody'
import type { PlatformBridge } from './platform'
import type { Session as Game, Preview } from '../directory/adapter'
export type { Game }
export type Row = {
  absoluteIndex: number
  messageUid?: string
  floorNo?: number
  projection?: { mode?: string; parts?: { kind: string; text?: string }[] }
  message: { role: string; text?: string; greeting?: boolean; placeholder?: boolean; name?: string }
}
export type Story = { from: number; messages: Row[] }
export type Live = { running: boolean; partial: string }
export type Page = {
  withoutSession?: boolean
  id: string
  title: string
  render: (sessionId: string, meta?: unknown, visible?: boolean) => ReactNode
}
export type MobileAdapter = {
  rpc: (
    method: string,
    args: Record<string, unknown>,
    id?: string,
    options?: { signal: AbortSignal; singleAttempt?: boolean } | { singleAttempt: true },
  ) => Promise<any>
  onSession?: (notify: (id: string) => void) => () => void
  directoryModes?: () => Promise<{ value: string; label: string }[]>
  groups?: (
    items: Game[],
    archived: Set<string>,
    recent: boolean,
    play: boolean,
  ) => { key: string; name: string; items: Game[] }[]
  preview?: (value: unknown) => Preview
  archiveBatch?: (
    items: Game[],
    archive: boolean,
  ) => Promise<{ failures: { chatId: string; message: string }[] }>
  removeChats?: (games: Game[]) => Promise<{ failures: { error: string }[] }>
  archive?: (id: string, archive: boolean) => Promise<string[]>
  archives?: (update: (ids: string[]) => void) => () => void
  poll?: boolean
  current?: () => string
  select?: (id: string) => Promise<unknown>
  watch?: (id: string, update: (live: Live) => void, invalidate: () => void) => () => void
  subscribePages?: (notify: () => void) => () => void
  pages: () => Page[]
  route?: (
    open: (id: string, meta?: unknown, sessionId?: string) => boolean,
    update: (id: string, meta: unknown) => void,
  ) => () => void
  exit?: () => void
  formatChoice?: (item: unknown) => string
  project: (story: Story) => Array<Row & { hidden?: boolean; streaming?: boolean; text: string }>
  markdown?: (text: string) => ReactNode
  extensions?: ChatPluginExtensions
  platform?: PlatformBridge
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
