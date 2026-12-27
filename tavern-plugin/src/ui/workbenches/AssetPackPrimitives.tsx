import React, { Component, useRef, type ButtonHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Alert, Button, ErrorBoundary, SearchInput, SelectionBar, SubpageHeader } from '@dsh-tavern/ui'

type PanelProps = {
  name?: string
  resetKey?: unknown
  lead?: ReactNode
  children?: ReactNode
  InlineGlyph?: ComponentType<{ name: string }>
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

export function PackPanelBoundaryUi({ name, resetKey, lead, children }: PanelProps) {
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
        <Alert
          tone="warning"
          role="alert"
          className="ap-hint-line fork-panel-error"
          data-panel={name || undefined}
          action={<Button size="sm" variant="secondary" className="ap-hint-chip" onClick={retry}>{translate('common.e2d53a6d', '重试')}</Button>}
        >
          {translate('inlineField.b18e318a', '这一项暂时无法显示')}
        </Alert>
      </>}
    >
      <NormalizePanelErrors>{children}</NormalizePanelErrors>
    </ErrorBoundary>
  )
}

export type PackButtonUiProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  primary?: boolean
  danger?: boolean
}

export function PackButtonUi({ primary, danger, className, children, ...props }: PackButtonUiProps) {
  const isIcon = typeof className === 'string' && className.includes('ap-icon-button')
  const isDanger = danger || (typeof className === 'string' && (className.includes('is-danger') || className.includes('ap-danger-text')))
  const variant = primary ? 'primary' : isIcon ? 'ghost' : 'secondary'
  const mergedClass = [primary ? 'ap-primary' : '', className || ''].filter(Boolean).join(' ') || undefined
  return (
    <Button
      {...props}
      size="sm"
      variant={variant}
      danger={isDanger}
      className={mergedClass}
    >
      {children}
    </Button>
  )
}

export function PackErrorBoxUi({ error, reload, reloadLabel }: { error?: ReactNode; reload?: () => void; reloadLabel: string }) {
  if (!error) return null
  return (
    <Alert
      tone="error"
      role="alert"
      className="ap-alert"
      action={reload ? <Button size="sm" variant="secondary" onClick={reload}>{reloadLabel}</Button> : undefined}
    >
      {error}
    </Alert>
  )
}

export function PackSearchBoxUi({
  value,
  onChange,
  label,
  placeholder,
  className = '',
  onKeyDown,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder?: string
  className?: string
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
}) {
  return (
    <SearchInput
      className={('ap-search ' + className).trim()}
      label={label}
      placeholder={placeholder || label}
      value={value}
      onChange={event => onChange(event.target.value)}
      onClear={() => onChange('')}
      onKeyDown={onKeyDown}
    />
  )
}

export function PackSelectBarUi({
  count,
  action,
  danger = false,
  busy = false,
  cancelLabel,
  onAction,
  onCancel,
}: {
  count: number
  action: ReactNode
  danger?: boolean
  busy?: boolean
  cancelLabel: string
  onAction: () => void
  onCancel: () => void
}) {
  return (
    <SelectionBar count={count} onClear={busy ? undefined : onCancel} clearLabel={cancelLabel}>
      <Button size="sm" variant="ghost" className="ap-manage ap-pick-cancel" disabled={busy} onClick={onCancel}>
        {cancelLabel}
      </Button>
      <Button
        size="sm"
        variant={danger ? 'ghost' : 'primary'}
        danger={danger}
        className={'ap-manage ap-pick-action' + (danger ? ' ap-danger-text' : ' is-done')}
        disabled={busy || !count}
        onClick={onAction}
      >
        {action}
      </Button>
    </SelectionBar>
  )
}

export function PackSubpageHeaderUi({
  backLabel,
  title,
  onBack,
  titleRef,
  help,
  tools,
  className,
}: {
  backLabel: string
  title: ReactNode
  onBack?: () => void
  titleRef?: Ref<HTMLSpanElement>
  help?: ReactNode
  tools?: ReactNode
  className?: string
}) {
  return (
    <SubpageHeader
      className={className ? 'ap-subhead ' + className : 'ap-subhead'}
      onBack={onBack}
      backLabel={backLabel}
      title={<span ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="ap-subhead-text">{title}</span>}
      badge={help}
      actions={tools}
    />
  )
}

// Registered by the workbench coordinator when its bridge is assembled.
export const AssetPackPrimitives = {
  PackPanelBoundaryUi,
  PackButtonUi,
  PackErrorBoxUi,
  PackSearchBoxUi,
  PackSelectBarUi,
  PackSubpageHeaderUi,
}
