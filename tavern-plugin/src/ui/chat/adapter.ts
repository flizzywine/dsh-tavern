import type React from 'react'

export type ChatPluginMarker = {
  id?: string
  pattern?: RegExp
  match?: (text: string) => boolean
  render: (props: {
    text: string
    groups?: string[]
    sessionId: string
    gameId?: string
    turn?: number
    floorNo?: number
    streaming?: boolean
  }) => React.ReactNode
}

export type ChatPluginTurnView = {
  id: string
  key?: string
  placement?: 'before' | 'after'
  render: (props: {
    sessionId: string
    gameId: string
    turn?: number
    floorNo?: number
    messageUid?: string
    text: string
    role: string
    settled?: boolean
    greeting?: boolean
  }) => React.ReactNode
}

export type ChatPluginMediaRenderer = {
  kind: string
  render: (props: {
    item: any
    sessionId: string
    gameId?: string
    turn?: number
    floorNo?: number
  }) => React.ReactNode
}

export type ChatVariableReceiptSummary = {
  id?: string
  label: string
  detail?: string
  tone?: 'neutral' | 'success' | 'warning' | 'error'
}

import type { PluginAction, PluginTool } from './PluginControls'
export type ChatPluginExtensions = {
  startGroups?: () => { title: string; tabs: string[] }[]
  messageActions?: () => PluginAction[]
  composerActions?: () => PluginAction[]
  composerSlots?: () => PluginTool[]
  composerTools?: () => PluginTool[]
  headerTools?: () => PluginTool[]
  turnViews?: () => ChatPluginTurnView[]
  markers?: () => ChatPluginMarker[]
  mediaRenderers?: () => Map<string, ChatPluginMediaRenderer>
  variableReceiptSummaries?: (sessionId: string) => ChatVariableReceiptSummary[]
  subscribe?: (listener: () => void) => () => void
}

export type ChatReplyVersion = {
  swipeId: number
  count: number
  turn?: number | null
  messageUid?: string
}

export type ChatCompactionPhase = 'running' | 'failed' | 'completed' | 'ended' | 'succeeded'

export type StoryRowLike = {
  requestId?: string | null
  key?: string
  role?: string
  attachments?: Array<{ url?: string; name?: string; mime?: string }>
  absoluteIndex: number
  messageUid?: string
  floorNo?: number
  legacyTurn?: number
  text: string
  hidden?: boolean
  streaming?: boolean
  greeting?: boolean
  reasoningText?: string
  reasoningLive?: boolean
  toolCalls?: Array<{
    id?: string
    name?: string
    status?: string
    summary?: string
    input?: unknown
    output?: unknown
  }>
  projection?: {
    mode?: string
    text?: string
    parts?: Array<{ kind: string; text?: string; html?: string; content?: string; media?: any }>
  }
  message: {
    ts?: number
    role: string
    text?: string
    turn?: number
    greeting?: boolean
    placeholder?: boolean
    name?: string
    swipeId?: number
    replyVersionCount?: number
    media?: any[]
    receipts?: Array<{ label: string; detail?: string }>
  }
}

// Both hosts already load dsh-presentation-protocol/candidate-tabs.cjs.
export type CandidateItem = {
  index: number
  text: string
  type?: string
  actor?: string
  actors?: string[]
}
type CandidateTab = {
  key: string
  kind: string
  label: string
  custom?: boolean
  items: CandidateItem[]
}
export type CandidateProtocol = {
  normalizeCandidateChoice: (choice: unknown, index: number) => CandidateItem
  buildCandidateChoiceTabs: (
    items: CandidateItem[],
    options: { isScript: boolean },
  ) => {
    hasTabs: boolean
    tabs: CandidateTab[]
    current: CandidateTab
  }
  formatCandidateChoiceText: (choice: CandidateItem) => string
  candidateChoiceBadges: (
    choice: CandidateItem,
    options: { tabKind: string },
  ) => { kind: string; label: string }[]
}

export function storyTarget(row: StoryRowLike, revision?: number) {
  if (
    revision == null ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isSafeInteger(row.absoluteIndex) ||
    row.absoluteIndex < 0 ||
    row.message.placeholder
  )
    return
  return {
    role: row.message.role,
    messageIndex: row.absoluteIndex,
    revision,
    ...(row.messageUid ? { messageUid: row.messageUid } : {}),
    ...(typeof row.message.text === 'string' ? { text: row.message.text } : {}),
  }
}

export type ChatHostAdapter = {
  backgroundActivity?: (result: unknown) => { operationId?: string } | undefined
  rpc: (
    method: string,
    args: Record<string, unknown>,
    id?: string,
    options?: { signal: AbortSignal; singleAttempt?: boolean } | { singleAttempt: true },
  ) => Promise<any>
  candidateTabs: CandidateProtocol
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// A dropped reply may already have charged the player. Never replay a command.
export const command = (
  api: Pick<ChatHostAdapter, 'rpc'>,
  id: string,
  method: string,
  args: Record<string, unknown> = {},
) => api.rpc(method, args, id, { singleAttempt: true })
