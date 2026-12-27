import React from 'react'
import { useOptionalTavernBridge } from './bridge.tsx'

/**
 * Optional host-only rich chat content renderers (MarkdownText, JsonBlock, FileTypeIcon).
 * Intentionally decoupled from @dsh-tavern/ui core so core UI stays 100% host-independent.
 */
export function HostMarkdown({ text, labels }: { text: string; labels?: Record<string, any> }) {
  const hostDshUi = useOptionalTavernBridge()?.hostDshUi
  const Comp = hostDshUi?.MarkdownText
  if (typeof Comp === 'function') {
    return <Comp text={text} labels={labels} />
  }
  return <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text}</div>
}

export function HostJsonBlock({
  label,
  payload,
  truncatedLabel,
}: {
  label: string
  payload: unknown
  truncatedLabel?: (total: number) => string
}) {
  const hostDshUi = useOptionalTavernBridge()?.hostDshUi
  const Comp = hostDshUi?.JsonBlock
  if (typeof Comp === 'function') {
    return <Comp label={label} payload={payload} truncatedLabel={truncatedLabel} />
  }
  return (
    <pre style={{ margin: 0, overflow: 'auto', fontSize: 12 }}>
      {typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2)}
    </pre>
  )
}
