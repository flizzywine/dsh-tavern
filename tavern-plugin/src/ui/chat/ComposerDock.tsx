import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, Icon, Popover, SelectionBar, Stack } from '@dsh-tavern/ui'
import { command, errorText, type StoryRowLike } from './adapter'
import { TurnActionPanel, type ChatActions, type TurnAction } from './TurnActionBar'
import { CompactionStatusBannerUi, type CompactionStatusBannerUiProps } from './CompactionNodes'
import { CandidateDock } from './CandidateDock'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type MessageDeletionDockUiProps = {
  count: number
  deleting: boolean
  disabled?: boolean
  error?: string
  countLabel: string
  clearLabel?: string
  cancelLabel?: string
  deleteLabel?: string
  deletingLabel?: string
  onClear: () => void
  onCancel: () => void
  onDelete: () => void
}

/**
 * Unified batch message deletion dock bar, built on @dsh-tavern/ui SelectionBar.
 */
export function MessageDeletionDockUi({
  count,
  deleting,
  disabled,
  error,
  countLabel,
  clearLabel = t('common.84fcd70d', '清空'),
  cancelLabel = t('common.4d0b4688', '取消'),
  deleteLabel = t('common.3755f56f', '删除'),
  deletingLabel = t('messageDeletion.60793243', '删除中…'),
  onClear,
  onCancel,
  onDelete,
}: MessageDeletionDockUiProps) {
  return (
    <TavernUiRoot>
      <section
        className="dsh-tavern-message-deletion-dock"
        aria-label={t('messageDeletion.c5dc622a', '删除消息')}
        aria-busy={deleting || undefined}
      >
        <Stack gap={8}>
          <SelectionBar
            count={count}
            label={
              <span className="dsh-tavern-message-deletion-count" role="status">
                {countLabel}
              </span>
            }
            clearLabel="批量删除消息"
          >
            <Button size="sm" variant="ghost" disabled={deleting || count === 0} onClick={onClear}>
              {clearLabel}
            </Button>
            <Button size="sm" variant="secondary" disabled={deleting} onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button
              size="sm"
              variant="primary"
              danger
              disabled={disabled || deleting || count === 0}
              onClick={onDelete}
            >
              {deleting ? deletingLabel : deleteLabel}
            </Button>
          </SelectionBar>
          {error ? (
            <Alert tone="error" role="alert">
              {error}
            </Alert>
          ) : null}
        </Stack>
      </section>
    </TavernUiRoot>
  )
}

export type ChatJumpLatestUiProps = {
  visible: boolean
  label?: string
  onJump: () => void
}

/**
 * Unified floating "Jump to latest" button shared by desktop chat and Mobile Shell.
 */
export function ChatJumpLatestUi({
  visible,
  label = t('common.5bf60b31', '回到最新'),
  onJump,
}: ChatJumpLatestUiProps) {
  if (!visible) return null
  return (
    <TavernUiRoot>
      <Button pill size="sm" variant="secondary" onClick={onJump}>
        {label}
      </Button>
    </TavernUiRoot>
  )
}

export function MobileDockActionsToggleUi({
  open = true,
  label,
  onToggle,
}: {
  open?: boolean
  label?: string
  onToggle: () => void
}) {
  const ariaLabel = label || (open ? t('playControls.adb4e9f4', '收起操作栏') : t('playControls.1ac1beb7', '展开操作栏'))
  return (
    <TavernUiRoot>
      <div className="dsh-tavern-mobile-dock-toggle-row">
        <button
          type="button"
          className="dsh-tavern-mobile-dock-toggle"
          aria-label={ariaLabel}
          title={ariaLabel}
          aria-expanded={open}
          onClick={onToggle}
        >
          <span aria-hidden="true" className="dsh-tavern-mobile-dock-toggle-tab">
            <Icon name="chevron-down" size={12} className="dsh-tavern-mobile-dock-toggle-icon" />
          </span>
        </button>
      </div>
    </TavernUiRoot>
  )
}

export function StoryTranscriptErrorUi({
  sessionId,
  message,
  retryLabel,
  onRetry,
}: {
  sessionId: string
  message?: string
  retryLabel?: string
  onRetry?: () => void
}) {
  return (
    <TavernUiRoot>
      <div
        className="dsh-tavern-story-transcript-row dsh-tavern-story-error"
        role="alert"
        data-story-transcript="story"
        data-story-fallback-session={sessionId}
      >
        <Alert tone="error">
          <span>{message || t('storyTranscriptList.cb128ee2', '故事历史读取失败')}</span>
          {onRetry ? (
            <Button size="sm" variant="secondary" onClick={onRetry}>
              {retryLabel || t('common.e2d53a6d', '重试')}
            </Button>
          ) : null}
        </Alert>
      </div>
    </TavernUiRoot>
  )
}

export type ComposerMoreMenuUiProps = {
  label: string
  srSuffix?: string
  title?: string
  busy?: boolean
  onToggle?: (open: boolean) => void
  children: React.ReactNode
}

/**
 * Unified composer dock "More" menu backed by @dsh-tavern/ui Popover
 * (OverlayStack Esc handling, viewport flip, and automatic Bottom Sheet on phone).
 */
export function ComposerMoreMenuUi({
  label,
  srSuffix,
  title,
  busy,
  onToggle,
  children,
}: ComposerMoreMenuUiProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [stageScheme, setStageScheme] = useState<string>()
  useEffect(() => {
    if (!open) return
    onToggle?.(true)
    return () => onToggle?.(false)
  }, [open, onToggle])
  function closeMenu() {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }
  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      closeMenu()
      return
    }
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
      <div className="dsh-tavern-more-actions">
        <Popover
          open={open}
          ref={triggerRef}
          onOpenChange={next => {
            if (next) setStageScheme(triggerRef.current?.closest<HTMLElement>('[data-dsh-card-stage-scheme]')?.dataset.dshCardStageScheme)
            setOpen(next)
          }}
          side="top"
          align="end"
          label={label}
          trigger={
            <Button
              size="sm"
              variant="secondary"
              className="dsh-tavern-choice-trigger"
              data-fork-action="more"
              data-busy={busy || undefined}
              aria-busy={busy || undefined}
              title={title}
              aria-haspopup="menu"
              aria-expanded={open}
            >
              <span>{label}</span>
              {srSuffix ? <span className="dsh-tavern-sr-only">{srSuffix}</span> : null}
              <Icon name="down" size={12} />
            </Button>
          }
        >
          <div
            data-dsh-card-stage-scheme={stageScheme}
            className="dsh-tavern-more-menu-inline"
            role="menu"
            onKeyDown={onMenuKeyDown}
            onClick={(event) => {
              const target = event.target as HTMLElement | null
              if (target?.closest?.('button:not(:disabled)') && event.currentTarget.contains(target)) closeMenu()
            }}
          >
            {children}
          </div>
        </Popover>
      </div>
    </TavernUiRoot>
  )
}

type ComposerProps = ChatActions & {
  tail?: StoryRowLike
  script: boolean
  action?: TurnAction
  draft: string
  edit: (value: string) => void
  onDelete: () => void
  onTool: (value: boolean) => void
  onCompacting: (value: boolean) => void
}

export function ChatComposerDock(props: ComposerProps) {
  const { api, tail, sessionId, script, revision, disabled, action, open, onTool, onCompacting } = props
  const [status, setStatus] = useState<CompactionStatusBannerUiProps>()
  const assistant = tail?.message.role === 'assistant' ? tail : undefined
  // Keep the candidate task tied to the reply across unrelated background revisions.
  const replyKey = React.useMemo(
    () =>
      JSON.stringify([
        sessionId,
        assistant?.messageUid,
        assistant?.absoluteIndex,
        assistant?.message.swipeId,
        assistant?.text,
      ]),
    [sessionId, assistant],
  )
  const canRevise = !!assistant && !assistant.message.greeting && !disabled
  const panel = action && action.kind !== 'choices' ? action : undefined
  useEffect(() => {
    if (!panel) return
    onTool(true)
    return () => onTool(false)
  }, [panel, onTool])

  async function compact() {
    if (disabled || status?.phase === 'running') return
    onCompacting(true)
    setStatus({ phase: 'running', text: '正在压缩上下文…' })
    try {
      const { result } = await command(api, sessionId, 'runCompaction')
      if (result?.status !== 'completed') {
        const detail = [result?.foreground, result?.background]
          .filter((side) => side?.status === 'failed')
          .map((side) => side.message)
          .join(' ')
        throw new Error(result?.message || detail || '上下文压缩未全部完成。')
      }
      const skipped =
        (result.foreground?.status === 'skipped' ||
          /没有可压缩的历史|No compactable history/.test(result.foreground?.message)) &&
        (!result.backgroundSessionId || result.background?.status === 'skipped')
      setStatus({ phase: 'completed', text: skipped ? '暂时没有可以整理的较早剧情' : '上下文压缩完成' })
      await props.refresh()
    } catch (error) {
      setStatus({ phase: 'failed', text: '压缩失败，' + errorText(error) })
    } finally {
      onCompacting(false)
    }
  }

  return (
    <>
      {status && <CompactionStatusBannerUi {...status} onDismiss={() => setStatus(undefined)} />}
      <CandidateDock
        key={replyKey}
        api={api}
        sessionId={sessionId}
        messageId={assistant?.messageUid || ''}
        script={script}
        disabled={disabled || !assistant}
        readSaved={action?.kind === 'choices'}
        open={open}
        draft={props.draft}
        edit={props.edit}
        onTool={onTool}
      >
        <Button size="sm" disabled={!canRevise} onClick={() => open({ kind: 'regen' })}>
          重新生成正文
        </Button>
        <ComposerMoreMenuUi label="更多" onToggle={onTool}>
          <Stack gap={4}>
            <Button
              role="menuitem"
              variant="ghost"
              disabled={!canRevise}
              onClick={() => assistant && open({ kind: 'edit', row: assistant, revision })}
            >
              编辑正文
            </Button>
            <Button
              role="menuitem"
              variant="ghost"
              danger
              disabled={!canRevise}
              onClick={() => assistant && open({ kind: 'rollback', row: assistant })}
            >
              回退本轮
            </Button>
            <Button
              role="menuitem"
              variant="ghost"
              danger
              disabled={disabled || !tail || revision == null}
              onClick={props.onDelete}
            >
              批量删除消息
            </Button>
            <Button
              role="menuitem"
              variant="ghost"
              disabled={disabled || !tail}
              onClick={() => void compact()}
            >
              压缩上下文
            </Button>
          </Stack>
        </ComposerMoreMenuUi>
      </CandidateDock>
      {panel && <TurnActionPanel {...props} action={panel} />}
    </>
  )
}
