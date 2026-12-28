import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, Icon, IconButton, Popover, SelectionBar, Stack } from '@dsh-tavern/ui'
import { command, errorText, type StoryRowLike } from './adapter'
import { TurnActionPanel, type ChatActions, type TurnAction } from './TurnActionBar'
import { CompactionStatusBannerUi, type CompactionStatusBannerUiProps } from './CompactionNodes'
import { DockButtonUi } from '../workbenches/PlayInteractionPanels'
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
      <Button
        pill
        variant="ghost"
        className="fork-jump-latest-btn"
        aria-label={label}
        title={label}
        onClick={onJump}
      >
        <Icon name="arrowDown" size={14} />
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

const moreOrder = ['stop', 'edit', 'rollback', 'undo', 'delete', 'debug', 'compact'] as const

export type ComposerMoreMenuUiProps = {
  label: string
  srSuffix?: string
  title?: string
  busy?: boolean
  onToggle?: (open: boolean) => void
  actions: Partial<Record<typeof moreOrder[number], React.ReactNode>>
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
  actions,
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
          contentClassName="dt-menu-popover"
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
            className="dt-menu-list"
            role="menu"
            onKeyDown={onMenuKeyDown}
            onClick={(event) => {
              const target = event.target as HTMLElement | null
              if (target?.closest?.('button:not(:disabled)') && event.currentTarget.contains(target)) closeMenu()
            }}
          >
            {moreOrder.map(key => <React.Fragment key={key}>{actions[key]}</React.Fragment>)}
          </div>
        </Popover>
      </div>
    </TavernUiRoot>
  )
}

export function BatchDeleteAction({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return <button type="button" role="menuitem" className="danger" disabled={disabled} onClick={onClick}>
    批量删除消息
  </button>
}

// The transcript deliberately omits rollback evidence. Read the windowed session
// only while the menu is open, and discard results after a switch or dismissal.
function useMenuActions(props: ChatActions, visible: boolean) {
  const { api, sessionId, revision, disabled, refresh, report } = props
  const [undo, setUndo] = useState(0)
  const [operation, setOperation] = useState<string>()
  const [pending, setPending] = useState(false)
  useEffect(() => {
    setUndo(0)
    setOperation(undefined)
    if (!visible || pending) return
    const abort = new AbortController()
    const signal = abort.signal
    api.rpc('getSession', { viewSync: 1, openingWindow: 1 }, sessionId, { signal }).then(({ view }) => {
      if (signal.aborted || !view?.undoRollbackTurn) return
      const order = view.displayRoundOrder
      setUndo(Array.isArray(order) ? order.length + 1 : Number(view.undoRollbackTurn))
    }).catch(() => {})
    if (api.backgroundActivity) api.rpc('syncSession', { kind: 'candidate' }, sessionId, { signal })
      .then(result => { if (!signal.aborted) setOperation(api.backgroundActivity?.(result)?.operationId) })
      .catch(() => {})
    return () => abort.abort()
  }, [api, sessionId, revision, visible, pending])
  async function run(method: string, args = {}) {
    if (pending) return
    setPending(true)
    try {
      await command(api, sessionId, method, args)
      await refresh()
    } catch (error) {
      report(errorText(error))
    } finally {
      setPending(false)
    }
  }
  return {
    stop: operation && <button type="button" role="menuitem" disabled={pending}
      onClick={() => void run('stopBackground', { operationId: operation })}>{t('playControls.12830651', '停止后台')}</button>,
    undo: undo > 0 && <button type="button" role="menuitem" disabled={pending || disabled}
      onClick={() => void run('undoRollbackTurn')}>
      {(globalThis as any).__dshTavernT?.('playControls.4ced201e', { p0: undo }) ?? `撤销回退（恢复第 ${undo} 轮）`}
    </button>,
  }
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
  const [menuOpen, setMenuOpen] = useState(false)
  const menuActions = useMenuActions(props, menuOpen)
  const toggleMenu = React.useCallback((value: boolean) => {
    setMenuOpen(value)
    onTool(value)
  }, [onTool])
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
        <DockButtonUi data-fork-action="regen" disabled={!canRevise} onClick={() => open({ kind: 'regen' })}>
          {t('common.b189b30d', '重新生成正文')}
        </DockButtonUi>
        <ComposerMoreMenuUi label={t('common.9b0c6c78', '更多')} onToggle={toggleMenu} actions={{
          ...menuActions,
          edit: <button type="button" role="menuitem" disabled={!canRevise}
            onClick={() => assistant && open({ kind: 'edit', row: assistant, revision })}>
            {t('common.85a86377', '编辑正文')}
          </button>,
          rollback: <button type="button" role="menuitem" className="danger" disabled={!canRevise}
            onClick={() => assistant && open({ kind: 'rollback', row: assistant })}>{t('playControls.372f8d76', '回退本轮')}</button>,
          delete: <BatchDeleteAction disabled={disabled || !tail || revision == null} onClick={props.onDelete} />,
          compact: <button type="button" role="menuitem" disabled={disabled || !tail}
            onClick={() => void compact()}>{t('common.14a84866', '压缩上下文')}</button>,
        }} />
      </CandidateDock>
      {panel && <TurnActionPanel {...props} action={panel} />}
    </>
  )
}
