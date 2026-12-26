import React, { Component, useRef, type ComponentType, type ReactNode } from 'react'
import { ErrorBoundary } from '@dsh-tavern/ui'

type PanelProps = {
  name?: string
  resetKey?: unknown
  lead?: ReactNode
  children?: ReactNode
  InlineGlyph: ComponentType<{ name: string }>
}

// ErrorBoundary uses null as its healthy state. React also permits throwing a
// falsy value, so wrap caught values before forwarding them to the kit boundary.
class PanelRenderError extends Error {
  constructor(readonly original: unknown) { super('Panel render failed') }
}

class NormalizePanelErrors extends Component<{ children?: ReactNode }, { caught: { value: unknown } | null }> {
  state: { caught: { value: unknown } | null } = { caught: null }
  static getDerivedStateFromError(value: unknown) { return { caught: { value } } }
  render(): ReactNode {
    if (this.state.caught) throw new PanelRenderError(this.state.caught.value)
    return this.props.children
  }
}

type Translate = (key: string) => string
const translate = (key: string, fallback: string) =>
  (globalThis as typeof globalThis & { __dshTavernT?: Translate }).__dshTavernT?.(key) ?? fallback

export function PackPanelBoundaryUi({ name, resetKey, lead, children, InlineGlyph }: PanelProps) {
  // Match the legacy boundary's !== comparison, including NaN and signed zero.
  const reset = useRef({ key: resetKey, version: 0 })
  if (reset.current.key !== resetKey) reset.current = { key: resetKey, version: reset.current.version + 1 }
  return (
    <ErrorBoundary
      resetKeys={[reset.current.version]}
      onError={(error, info) => console.error('[dsh-tavern] panel ' + (name || '') + ' failed to render:',
        error instanceof PanelRenderError ? error.original : error, info?.componentStack || '')}
      fallback={({ reset: retry }) => <>
        {lead || null}
        <p className="ap-hint-line fork-panel-error" role="alert" data-panel={name || undefined}>
          <span className="ap-hint-mark" aria-hidden="true"><InlineGlyph name="warning" /></span>
          <span>{translate('inlineField.b18e318a', '这一项暂时无法显示')}</span>
          <button type="button" className="ap-hint-chip" onClick={retry}>{translate('common.e2d53a6d', '重试')}</button>
        </p>
      </>}
    >
      <NormalizePanelErrors>{children}</NormalizePanelErrors>
    </ErrorBoundary>
  )
}

// Registered by the workbench coordinator when its bridge is assembled.
export const AssetPackPrimitives = { PackPanelBoundaryUi }
