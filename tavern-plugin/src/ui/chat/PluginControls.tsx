import React, { memo, useState } from 'react'
import { Button, ErrorBoundary, Inline } from '@dsh-tavern/ui'
import { errorText } from './adapter'

type Context = { gameId: string; turn?: number; settled?: boolean; text?: string; busy?: boolean }
export type PluginAction = {
  owner: string
  id: string
  label: string
  when?: (context: Context) => boolean
  run: (context: Context) => unknown
}
export type PluginTool = {
  owner: string
  key: string
  modes?: string[]
  render: React.ComponentType<{ gameId: string; sessionId: string; busy: boolean; menu: boolean }>
}
export const PluginActions = memo(function PluginActions({
  entries, report, ...context
}: Context & { entries?: PluginAction[]; report: (error: string) => void }) {
  const [pending, setPending] = useState('')
  const visible = entries?.filter(entry => {
    try { return !entry.when || entry.when({ ...context }) }
    catch (error) { console.warn(entry.owner, error); return false }
  })
  if (!visible?.length) return null
  return <Inline gap={4}>{visible.map(entry => {
    const key = entry.owner + ':' + entry.id
    return <Button key={key} size="sm" variant="ghost" disabled={!!pending || context.busy}
      loading={pending === key} onClick={async () => {
        setPending(key)
        try { await entry.run({ ...context }) }
        catch (error) { report(entry.label + '失败，' + errorText(error)) }
        finally { setPending('') }
      }}>{entry.label}</Button>
  })}</Inline>
})

export const PluginTools = memo(function PluginTools({ entries, id, busy, mode }: {
  entries?: PluginTool[]; id: string; busy: boolean; mode?: string
}) {
  return <>{entries?.map(({ key, modes, render: Tool }) => {
    if (mode && !modes?.includes(mode) && !(['story','script'].includes(mode) && modes?.includes('play'))) return null
    return <ErrorBoundary key={key} resetKeys={[Tool, id]} fallback={() => null}>
      <Tool sessionId={id} gameId={id} busy={busy} menu={false} />
    </ErrorBoundary>
  })}</>
})
