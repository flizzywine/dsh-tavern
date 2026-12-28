import type { ReactNode } from 'react'

import type { ChatHostAdapter, ChatPluginExtensions, StoryRowLike } from '../chat/adapter'
import type { PlatformBridge } from './platform'
import type { Session as Game, Preview } from '../directory/adapter'
export type { Game }
export type Row = Omit<StoryRowLike, 'text'>
export type Story = { from: number; revision?: number; floorCount?: number; messages: Row[] }
export type Live = { running: boolean; partial: string }
export type Page = {
  withoutSession?: boolean
  id: string
  title: string
  render: (sessionId: string, meta?: unknown, visible?: boolean) => ReactNode
}
export type MobileAdapter = ChatHostAdapter & {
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
  project: (story: Story) => StoryRowLike[]
  markdown?: (text: string) => ReactNode
  allowPlugin?: (owner: string, id: string) => boolean
  fork?: (game: Game, target: { messageIndex: number; revision: number; messageUid?: string }) => Promise<void>
  extensions?: ChatPluginExtensions
  platform?: PlatformBridge
}
export { command, errorText } from '../chat/adapter'
export const titleOf = (game: Game) => game.title || game.cardName || '未命名会话'
