import React, { useEffect, useRef, useState } from 'react'
import { Button, Dropdown, Icon, IconButton, Inline, Popover, Sheet, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'


const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type ReplyVersionNavUiProps = {
  current: number
  count: number
  disabled?: boolean
  onSelect: (nextSwipeId: number) => void
}

/**
 * Unified reply version switcher (‹ 1/3 ›), shared by desktop story rows,
 * latest-reply bar.
 */
export function ReplyVersionNavUi({ current, count, disabled, onSelect }: ReplyVersionNavUiProps) {
  if (count <= 1) return null
  const safeCurrent = Math.max(0, Math.min(count - 1, Number(current) || 0))
  const label = `正文版本 ${safeCurrent + 1}/${count}`
  return (
    <TavernUiRoot>
      <Inline
        gap={4}
        align="center"
        wrap={false}
        className="dsh-tavern-reply-version-nav"
        role="group"
        aria-label={label}
      >
        <IconButton
          name="left"
          size="sm"
          variant="ghost"
          label="上一版正文"
          tooltip={false}
          disabled={disabled || safeCurrent <= 0}
          onClick={() => onSelect(safeCurrent - 1)}
        />
        <Text
          as="span"
          variant="caption"
          tone="secondary"
          className="dsh-tavern-reply-version-count"
          aria-live="polite"
        >
          {safeCurrent + 1}/{count}
        </Text>
        <IconButton
          name="right"
          size="sm"
          variant="ghost"
          label="下一版正文"
          tooltip={false}
          disabled={disabled || safeCurrent >= count - 1}
          onClick={() => onSelect(safeCurrent + 1)}
        />
      </Inline>
    </TavernUiRoot>
  )
}

export type DesktopStoryRowActionsUiProps = {
  role: 'user' | 'assistant'
  latest?: boolean
  hidden?: boolean
  copied?: boolean
  busy?: string
  running?: boolean
  copyLabel: string
  editLabel: string
  hideLabel: string
  hiddenBadgeLabel?: string
  forkLabel?: string
  onCopy: () => void
  onEdit: () => void
  onToggleHidden: () => void
  onFork?: () => void
  versionNav?: React.ReactNode
  assistantExtras?: React.ReactNode
  rollbackAction?: React.ReactNode
  illustrateAction?: React.ReactNode
  selectionCheckbox?: React.ReactNode
  turnFooter?: React.ReactNode
}

/**
 * Unified desktop story row action bar rendered with @dsh-tavern/ui IconButton/Button
 * so copy/edit/hide/fork share the same monochrome flat visual grammar as the rest of the kit.
 */
export function DesktopStoryRowActionsUi({
  role,
  latest,
  hidden,
  copied,
  busy,
  running,
  copyLabel,
  editLabel,
  hideLabel,
  hiddenBadgeLabel = '已隐藏',
  forkLabel = '从这一轮分叉',
  onCopy,
  onEdit,
  onToggleHidden,
  onFork,
  versionNav,
  assistantExtras,
  rollbackAction,
  illustrateAction,
  selectionCheckbox,
  turnFooter,
}: DesktopStoryRowActionsUiProps) {
  const copyBtn = (
    <IconButton
      name={copied ? 'check' : 'copy'}
      size="sm"
      variant="ghost"
      label={copyLabel}
      className={'dsh-tavern-story-row-action dsh-tavern-story-row-copy'}
      onClick={onCopy}
    />
  )
  const editBtn = (
    <IconButton
      name="edit"
      size="sm"
      variant="ghost"
      label={editLabel}
      disabled={Boolean(busy)}
      className={'dsh-tavern-story-row-action dsh-tavern-story-row-edit'}
      onClick={onEdit}
    />
  )
  const hideBtn = hidden ? (
    <Button
      size="sm"
      variant="soft"
      icon={<Icon name="eyeOff" size={14} />}
      className={'dsh-tavern-story-row-action dsh-tavern-story-row-hide is-hidden'}
      data-hidden="true"
      aria-pressed="true"
      aria-label={hideLabel}
      title={hideLabel}
      disabled={Boolean(busy) || running === true}
      onClick={onToggleHidden}
    >
      {hiddenBadgeLabel}
    </Button>
  ) : (
    <IconButton
      name="eye"
      size="sm"
      variant="ghost"
      label={hideLabel}
      aria-pressed="false"
      disabled={Boolean(busy) || running === true}
      className={'dsh-tavern-story-row-action dsh-tavern-story-row-hide'}
      onClick={onToggleHidden}
    />
  )
  const forkBtn =
    role === 'assistant' && onFork ? (
      <IconButton
        name="branch"
        size="sm"
        variant="ghost"
        label={forkLabel}
        disabled={Boolean(busy) || running === true}
        className={'dsh-tavern-story-row-action dsh-tavern-story-row-fork'}
        onClick={onFork}
      />
    ) : null

  return (
    <TavernUiRoot>
      <div
        className={'dsh-tavern-story-row-actions'}
        data-story-latest-actions={latest || undefined}
      >
        {versionNav}
        {role === 'user' ? hideBtn : copyBtn}
        {editBtn}
        {role === 'user' ? copyBtn : hideBtn}
        {assistantExtras}
        {rollbackAction}
        {forkBtn}
        {illustrateAction}
        {selectionCheckbox}
        {turnFooter}
      </div>
    </TavernUiRoot>
  )
}

export type TurnPopoverMenuUiProps = {
  label?: string
  children: React.ReactNode
}

/**
 * Unified turn "⋯" overflow menu backed by @dsh-tavern/ui IconButton + Popover.
 * Replaces legacy `.fork-turn-more` CSS mask button and `.fork-turn-menu` manual portal.
 */
export function TurnPopoverMenuUi({
  label = t('common.9b0c6c78', '更多'),
  children,
}: TurnPopoverMenuUiProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    if (!items.length) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
    items[next]?.focus()
  }

  return (
    <TavernUiRoot>
      <span data-fork-turn="more">
        <Popover
          open={open}
          onOpenChange={setOpen}
          side="bottom"
          align="start"
          label={label}
          contentClassName="dt-menu-popover"
          trigger={
            <IconButton
              name="more"
              size="sm"
              variant="ghost"
              label={label}
              tooltip={false}
              aria-haspopup="menu"
              aria-expanded={open}
            />
          }
        >
          <div
            ref={menuRef}
            className="dt-menu-list"
            role="menu"
            onKeyDown={onMenuKeyDown}
            onClick={(event) => {
              const target = event.target as HTMLElement | null
              if (target?.closest?.('button:not(:disabled)')) setOpen(false)
            }}
          >
            {children}
          </div>
        </Popover>
      </span>
    </TavernUiRoot>
  )
}

export type TurnReceiptTriggerUiProps = {
  shown: string
  title: string
  detail?: string
  onClick: () => void
}

/**
 * Unified variable receipt trigger button rendered with @dsh-tavern/ui Icon (`sliders`),
 * eliminating fragile CSS mask-image pseudo-elements.
 */
export function TurnReceiptTriggerUi({ shown, title, detail, onClick }: TurnReceiptTriggerUiProps) {
  const toneColor =
    shown === 'error'
      ? 'var(--dsh-ui-error)'
      : shown === 'partial' || shown === 'stale' || shown === 'interrupted'
        ? 'var(--dsh-ui-warn)'
        : shown === 'running'
          ? 'var(--dsh-ui-accent)'
          : undefined

  return (
    <TavernUiRoot>
      {detail ? (
        <Button
          size="sm"
          variant="ghost"
          icon={<Icon name="sliders" size={14} />}
          data-receipt={shown}
          title={title}
          aria-label={title}
          onClick={onClick}
        >
          <Text
            as="span"
            variant="caption"
            tone={shown === 'error' ? 'error' : shown === 'partial' ? 'warning' : 'success'}
          >
            {detail}
          </Text>
        </Button>
      ) : (
        <IconButton
          name="sliders"
          size="sm"
          variant="ghost"
          label={title}
          data-receipt={shown}
          style={toneColor ? { color: toneColor } : undefined}
          onClick={onClick}
        />
      )}
    </TavernUiRoot>
  )
}

export type TurnRollbackToButtonUiProps = {
  label: string
  disabled?: boolean
  onClick: () => void
}

/**
 * Unified rollback-to-turn icon button matching the 16x16 1.5px monochrome icon set.
 */
export function TurnRollbackToButtonUi({ label, disabled, onClick }: TurnRollbackToButtonUiProps) {
  return (
    <TavernUiRoot>
      <IconButton
        name="rollbackTo"
        size="sm"
        variant="ghost"
        label={label}
        disabled={disabled}
        className="dsh-tavern-story-row-action dsh-tavern-message-rollback"
        onClick={onClick}
      />
    </TavernUiRoot>
  )
}

export type TurnOverflowMenuItem = {
  id: string
  label: string
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export type TurnOverflowMenuUiProps = {
  label?: string
  items: TurnOverflowMenuItem[]
  disabled?: boolean
}

/**
 * Semantic overflow menu for a turn's secondary actions, replacing manual
 * document.body portals with @dsh-tavern/ui Dropdown (OverlayStack + Sheet on phone).
 */
export function TurnOverflowMenuUi({
  label = t('common.9b0c6c78', '更多'),
  items,
  disabled,
}: TurnOverflowMenuUiProps) {
  if (!items.length) return null
  return (
    <TavernUiRoot>
      <span data-fork-turn="more">
        <Dropdown
          size="sm"
          variant="ghost"
          label={label}
          icon={<Icon name="more" size={14} />}
          iconOnly
          showChevron={false}
          disabled={disabled}
          items={items.map((item) => ({
            id: item.id,
            label: item.label,
            danger: item.danger,
            disabled: item.disabled,
          }))}
          onSelect={(id) => {
            const hit = items.find((item) => item.id === id)
            hit?.onSelect()
          }}
        />
      </span>
    </TavernUiRoot>
  )
}
