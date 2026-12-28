import React, { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  ConfirmDialog,
  Dropdown,
  Icon,
  IconButton,
  Inline,
  Popover,
  Sheet,
  Text,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
import { BodyEditPanelUi, RegenGuideFormUi, TurnRegenIconButtonUi } from '../workbenches/PlayInteractionPanels.tsx'
import { command, errorText, storyTarget, type ChatHostAdapter, type StoryRowLike } from './adapter'


const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type ReplyVersionNavUiProps = {
  current: number
  count: number
  disabled?: boolean
  onSelect: (nextSwipeId: number) => void
}

/**
 * Unified reply version switcher (‹ 1/3 ›), shared by desktop story rows,
 * latest-reply bar, and mobile reader.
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
  compact?: boolean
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
  compact,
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
      className={compact ? undefined : 'dsh-tavern-story-row-action dsh-tavern-story-row-copy'}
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
      className={compact ? undefined : 'dsh-tavern-story-row-action dsh-tavern-story-row-edit'}
      onClick={onEdit}
    />
  )
  const hideBtn = hidden ? (
    <Button
      size="sm"
      variant="soft"
      icon={<Icon name="eyeOff" size={14} />}
      className={compact ? undefined : 'dsh-tavern-story-row-action dsh-tavern-story-row-hide is-hidden'}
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
      className={compact ? undefined : 'dsh-tavern-story-row-action dsh-tavern-story-row-hide'}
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
        className={compact ? undefined : 'dsh-tavern-story-row-action dsh-tavern-story-row-fork'}
        onClick={onFork}
      />
    ) : null

  return (
    <TavernUiRoot>
      <div
        className={compact ? 'dt-mobile-actions' : 'dsh-tavern-story-row-actions'}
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

type EditPayload = {
  parts: { kind: string; text?: string }[]
  token: string
  role?: string
  index?: number
  turn?: number
  seq?: number
  messageIndex?: number
  revision?: number
  messageUid?: string
}

export type TurnAction =
  | { kind: 'edit'; row: StoryRowLike; revision?: number }
  | { kind: 'regen' }
  | { kind: 'rollback' | 'rollbackTo'; row: StoryRowLike }
  | { kind: 'choices' }

export type ChatActions = {
  api: ChatHostAdapter
  sessionId: string
  disabled: boolean
  revision?: number
  refresh: () => Promise<void>
  report: (message: string) => void
  open: (action?: TurnAction) => void
}

export function SharedTurnActionBar({
  api,
  sessionId,
  row,
  isLatest,
  revision,
  disabled,
  open,
  refresh,
  report,
  onFork,
}: ChatActions & {
  row: StoryRowLike
  isLatest: boolean
  onFork?: (target: {
    messageIndex: number
    revision: number
    messageUid?: string
    turn?: number
  }) => Promise<void>
}) {
  const [busy, setBusy] = useState('')
  const [copied, setCopied] = useState(false)
  const target = storyTarget(row, revision)
  const turn = row.legacyTurn ?? row.message.turn
  const player = row.message.role === 'user'
  const latestReply = isLatest && !player && !row.message.greeting
  const timestamp = row.message.ts
  const date = typeof timestamp === 'number' && timestamp > 0 ? new Date(timestamp) : null
  const locked = disabled || !!busy
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1200)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function run(label: string, operation: () => Promise<unknown>) {
    if (locked) return
    setBusy(label)
    try {
      await operation()
      await refresh()
    } catch (error) {
      report(label + '失败，' + errorText(error))
    } finally {
      setBusy('')
    }
  }

  const hideLabel = row.hidden ? '取消隐藏消息' : '隐藏消息'
  return (
    <DesktopStoryRowActionsUi
      compact
      role={player ? 'user' : 'assistant'}
      latest={isLatest}
      hidden={row.hidden}
      busy={locked || (!target && !latestReply) ? 'busy' : ''}
      running={!target}
      copied={copied}
      copyLabel={copied ? '已复制' : '复制'}
      editLabel={player ? '编辑输入' : '编辑正文'}
      hideLabel={hideLabel}
      onCopy={async () => {
        try {
          await navigator.clipboard.writeText(row.text)
          setCopied(true)
        } catch {
          report('复制失败，请长按正文手动复制。')
        }
      }}
      onEdit={() => open({ kind: 'edit', row, revision })}
      onToggleHidden={() =>
        target &&
        void run(hideLabel, () =>
          command(api, sessionId, 'setMessageHidden', { ...target, hidden: !row.hidden }),
        )
      }
      onFork={onFork && target ? () => void run('分叉对话', () => onFork({ ...target, turn })) : undefined}
      versionNav={
        latestReply && (
          <ReplyVersionNavUi
            current={row.message.swipeId ?? 0}
            count={row.message.replyVersionCount ?? 0}
            disabled={locked}
            onSelect={(swipeId) =>
              void run('切换正文版本', () =>
                command(api, sessionId, 'switchReplyVersion', { swipeId, turn, messageUid: row.messageUid }),
              )
            }
          />
        )
      }
      assistantExtras={
        isLatest &&
        !player && (
          <>
            {latestReply && <TurnRegenIconButtonUi aria-label="重新生成这一轮正文" disabled={locked}
              onClick={() => open({ kind: 'regen' })} />}
            <IconButton name="checklist" size="sm" variant="ghost" label="候选项" tooltip={false}
              disabled={locked} onClick={() => open({ kind: 'choices' })} />
            {latestReply && <TurnPopoverMenuUi label="本轮更多操作">
              <button type="button" role="menuitem" disabled={locked}
                onClick={() => open({ kind: 'edit', row, revision })}>编辑正文</button>
              <button type="button" role="menuitem" className="danger" disabled={locked}
                onClick={() => open({ kind: 'rollback', row })}>回退本轮</button>
            </TurnPopoverMenuUi>}
          </>
        )
      }
      turnFooter={latestReply && date && Number.isFinite(date.getTime()) && (
        <time dateTime={date.toISOString()}>{date.toLocaleString(undefined, {
          month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        })}</time>
      )}
      rollbackAction={
        !isLatest &&
        !player &&
        !!turn &&
        !!row.messageUid && (
          <TurnRollbackToButtonUi
            label={row.floorNo ? '回退到第 ' + row.floorNo + ' 楼' : '回退到此轮'}
            disabled={locked}
            onClick={() => open({ kind: 'rollbackTo', row })}
          />
        )
      }
    />
  )
}

// One editor/confirmation host for the entire transcript and the composer.
export function TurnActionPanel({
  action,
  api,
  sessionId,
  disabled,
  refresh,
  report,
  open,
}: ChatActions & { action: Exclude<TurnAction, { kind: 'choices' }> }) {
  const [edit, setEdit] = useState<EditPayload>()
  const [texts, setTexts] = useState<string[]>([])
  const [guidance, setGuidance] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const close = () => {
    if (!lock.current) open()
  }

  useEffect(() => {
    if (action.kind !== 'edit') return
    const controller = new AbortController()
    async function read(row: StoryRowLike, revision?: number) {
      try {
        const target = storyTarget(row, revision)
        const { edit: body } = (await api.rpc('getBodyEdit', target ?? {}, sessionId, {
          signal: controller.signal,
          singleAttempt: true,
        })) as { edit: EditPayload }
        if (controller.signal.aborted) return
        if (target?.messageUid && target.messageUid !== body.messageUid)
          throw new Error('消息已变化，请重新打开编辑。')
        const initial = body.parts.filter((part) => part.kind === 'text').map((part) => part.text || '')
        if (!initial.length) throw new Error('本轮没有可编辑的正文。')
        setTexts(initial)
        setEdit(body)
      } catch (err) {
        if (!controller.signal.aborted) setError(errorText(err))
      }
    }
    void read(action.row, action.revision)
    return () => controller.abort()
  }, [action, api, sessionId])

  async function submit() {
    if (lock.current || disabled) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (action.kind === 'edit' && edit) {
        const { token, role, index, turn, seq, messageIndex, revision, messageUid } = edit
        const saved = await command(api, sessionId, 'saveBodyEdit', {
          token,
          role,
          index,
          turn,
          seq,
          messageIndex,
          revision,
          messageUid,
          texts,
        })
        if (saved.queued) report('正文修改已排队，结算完成后生效。')
      } else if (action.kind === 'regen') {
        await command(api, sessionId, 'regenBody', { guidance: guidance.trim() })
      }
      open()
      await refresh()
    } catch (err) {
      setError('请核对本轮记录后再操作。' + errorText(err))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  if (action.kind === 'rollback' || action.kind === 'rollbackTo') {
    const { row } = action
    const turn = row.legacyTurn ?? row.message.turn
    const historical = action.kind === 'rollbackTo'
    return (
      <ConfirmDialog
        open
        tone="danger"
        title={
          historical ? (row.floorNo ? '回退到第 ' + row.floorNo + ' 楼？' : '回退到此轮？') : '回退本轮？'
        }
        description={
          historical
            ? '将移除该楼层之后的全部对话记录，影响后续上下文。'
            : '将移除最近一次用户输入和本轮回复。'
        }
        confirmLabel="确认回退"
        cancelLabel="取消"
        onClose={close}
        onConfirm={async () => {
          if (disabled) throw new Error('当前对话忙，请稍后再试。')
          if (historical)
            await command(api, sessionId, 'rollbackToTurn', { turn, messageUid: row.messageUid })
          else await command(api, sessionId, 'rollbackTurn', turn ? { expectedTurn: turn } : {})
          await refresh()
        }}
      />
    )
  }

  const player = action.kind === 'edit' && action.row.message.role === 'user'
  return (
    <Sheet
      open
      onClose={close}
      closable={!busy}
      closeLabel="关闭"
      title={action.kind === 'regen' ? '重新生成' : player ? '本轮输入' : '本轮正文'}
    >
      {error && <Alert tone="error">{error}</Alert>}
      {action.kind === 'edit' && !edit && !error && <div role="status">正在读取…</div>}
      {edit && (
        <BodyEditPanelUi
          label={player ? '编辑输入' : '编辑正文'}
          mobile={false}
          busy={busy || disabled}
          parts={edit.parts}
          texts={texts}
          cancelLabel="取消"
          closeLabel="关闭"
          saveLabel="保存"
          htmlLabel="保留原有 HTML 内容"
          textLabel={(n) => (player ? '输入 ' : '正文 ') + n}
          onChange={(i, value) => setTexts((old) => old.map((text, j) => (i === j ? value : text)))}
          onClose={close}
          onSave={() => void submit()}
        />
      )}
      {action.kind === 'regen' && (
        <RegenGuideFormUi
          title="重新生成正文"
          hint="将重新请求模型并替换本轮回复，可能产生费用。"
          loading={busy ? '正在提交重生成…' : undefined}
          value={guidance}
          placeholder="指导意见（可选）"
          submitLabel="确认重新生成"
          onChange={setGuidance}
          onSubmit={() => void submit()}
          onCancel={close}
        />
      )}
    </Sheet>
  )
}
