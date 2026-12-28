import React, { Component, useRef, type ButtonHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Alert, Button, Checkbox, ErrorBoundary, Icon, SearchInput, SelectionBar, Spinner, SubpageHeader, Switch, Text } from '@dsh-tavern/ui'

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

export function PackSwitchRowUi({ label, ariaLabel, name, checked, disabled, onChange, status, onOpen, tag, onRowClick }: {
  label: string; ariaLabel?: string; name: ReactNode; checked?: boolean; disabled?: boolean;
  onChange?: (checked: boolean) => void; status?: ReactNode; onOpen?: unknown; tag?: ReactNode;
  onRowClick?: React.MouseEventHandler<HTMLDivElement>
}) {
  const toggle = <Switch label={ariaLabel || label} checked={!!checked} disabled={disabled} onChange={onChange} />
  return <div className={'ap-switch-row' + (tag ? ' has-tag' : '') + (onOpen ? ' is-openable' : '')} data-disabled={disabled || undefined} onClick={onOpen ? onRowClick : undefined}>
    {tag ? <div className="ap-switch-main">{name}{status}{tag}</div> : onOpen
      ? <div className="ap-switch-main"><label className="ap-switch-hit">{toggle}</label>{name}{status}</div>
      : <label className="ap-switch-main">{toggle}{name}{status}</label>}
  </div>
}

export function PackHideCheckUi({ checked, disabled, onToggle, label }: { checked: boolean; disabled?: boolean; onToggle: () => void; label: string }) {
  return <Checkbox className="ap-confirm-hide" label={label} checked={checked} disabled={disabled} onChange={onToggle} />
}

export function PackHintLineUi({ text, action, onAction, compact, link, label }: { text: string; action?: string; onAction?: () => void; compact?: boolean; link?: boolean; label?: string }) {
  if (link) return <Button size="sm" variant="ghost" className="ap-hint-line is-link ap-kit-button" aria-label={label || text} title={label} onClick={onAction}><Icon name="warning" />{text}</Button>
  const chip = action && <Button size="sm" variant="secondary" className="ap-hint-chip ap-kit-button" aria-label={compact ? action + '（' + text + '）' : undefined} title={compact ? text : undefined} onClick={onAction}>{action}</Button>
  if (compact) return <span className="ap-hint-line is-compact"><Icon name="warning" label={text} />{chip}</span>
  return <Alert tone="warning" className="ap-hint-line" action={chip}>{text}</Alert>
}

export function PackStageSectionUi({ title, meta, help, blocked, folded, level, className, bodyId, toggleRef, onToggle, lead, aside, action, needLabel, enableLabel, onEnable, children }: {
  title: ReactNode; meta?: ReactNode; help?: ReactNode; blocked: boolean; folded: boolean; level: number; className?: string;
  bodyId: string; toggleRef: Ref<HTMLButtonElement>; onToggle: () => void; lead?: ReactNode; aside?: ReactNode; action?: ReactNode;
  needLabel?: string; enableLabel: string; onEnable: () => void; children?: ReactNode
}) {
  const heading = <><Button size="sm" variant="ghost" className="ap-section-toggle ap-kit-button" aria-expanded={!folded} aria-controls={bodyId} ref={toggleRef} onClick={onToggle}>
    <Text className="ap-section-title" variant="bodyStrong">{title}</Text>{meta != null && !blocked && <Text className="ap-section-meta" variant="caption" tone="secondary">{meta}</Text>}
    <Icon name={folded ? 'right' : 'down'} size={14} />
  </Button>{help}</>
  return <section className={'ap-section' + (className ? ' ' + className : '')} data-blocked={blocked || undefined} data-folded={folded || undefined} data-level={level}>
    <header className="ap-section-head">{lead}{level === 2 ? <h4>{heading}</h4> : <h3>{heading}</h3>}{!blocked && aside}{blocked ? <span className="ap-need"><Text variant="caption" tone="secondary">{needLabel}</Text> · <Button size="sm" variant="soft" className="ap-kit-button" onClick={onEnable}>{enableLabel}</Button></span> : action}</header>
    <div className="ap-section-body" id={bodyId} hidden={folded || undefined} inert={blocked || undefined}>{children}</div>
  </section>
}

export function PackMenuItemUi({ danger, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }) {
  return <Button {...props} size="sm" variant="ghost" danger={danger} role="menuitem" className={'ap-menu-item ap-kit-button' + (danger ? ' is-danger' : '')}>{children}</Button>
}

export function PackConfirmBodyUi({ body, extra, children, error, hideControl, busy, busyLabel, uncertain, cancelLabel, confirmLabel, danger, onClose, onConfirm }: {
  body?: ReactNode; extra?: ReactNode; children?: ReactNode; error?: ReactNode; hideControl?: ReactNode; busy: boolean; busyLabel: string;
  uncertain: boolean; cancelLabel: string; confirmLabel: ReactNode; danger?: boolean; onClose: () => void; onConfirm: () => void
}) {
  return <><p>{body}</p>{extra && <p className="ap-confirm-extra">{extra}</p>}{children}{error && <Alert tone="error" className="ap-alert ap-kit-alert">{error}</Alert>}
    <div className="ap-actions">{hideControl}{busy && <span className="ap-busy"><Spinner size="sm" />{busyLabel}</span>}
      <Button size="sm" variant="secondary" className="ap-kit-button" disabled={busy} onClick={onClose}>{cancelLabel}</Button>
      <Button size="sm" variant="primary" className="ap-kit-button" danger={danger} disabled={busy || uncertain} onClick={onConfirm}>{confirmLabel}</Button></div></>
}

export function PackFormRowUi({ icon, label, htmlFor, help, className, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & {
  icon?: ReactNode; label: ReactNode; htmlFor?: string; help?: ReactNode; children?: ReactNode
}) {
  return (
    <div className={'ap-form-row' + (className ? ' ' + className : '')} {...rest}>
      <span className="ap-form-label">
        {icon}
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {help}
      </span>
      <div className="ap-form-control">{children}</div>
    </div>
  )
}

export function PackTitleEditUi({ shown, editLabel, pencilRef, onStartEdit }: {
  shown: ReactNode; editLabel: string; pencilRef?: Ref<HTMLButtonElement>; onStartEdit: () => void
}) {
  return (
    <span className="ap-title">
      <span className="ap-title-text" title={typeof shown === 'string' ? shown : undefined}>{shown}</span>
      <Button
        ref={pencilRef}
        type="button"
        size="sm"
        variant="ghost"
        className="ap-icon-button ap-title-pencil ap-kit-button"
        aria-label={editLabel}
        title={editLabel}
        onClick={onStartEdit}
      >
        <Icon name="edit" size={14} />
      </Button>
    </span>
  )
}

export function PackUploadButtonUi({ label, text, accept, disabled, primary, onFile }: {
  label: string; text?: string; accept: string; disabled?: boolean; primary?: boolean; onFile: (file: File) => void
}) {
  return (
    <label
      className={'ap-file-button' + (primary ? ' is-accent' : '')}
      data-disabled={disabled || undefined}
      title={text ? label : undefined}
    >
      {text ? <><Icon name="upload" size={14} />{text}</> : label}
      <input
        type="file"
        accept={accept}
        aria-label={label}
        disabled={disabled}
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
    </label>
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
  PackSwitchRowUi, PackHideCheckUi, PackHintLineUi, PackStageSectionUi, PackMenuItemUi, PackConfirmBodyUi,
  PackFormRowUi, PackTitleEditUi, PackUploadButtonUi,
}
