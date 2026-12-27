import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Checkbox, ConfirmDialog } from '@dsh-tavern/ui'
import { command, errorText, storyTarget, type StoryRowLike } from './adapter'
import { MessageDeletionDockUi } from './ComposerDock'
import type { ChatActions } from './TurnActionBar'

function selector(row: StoryRowLike, revision?: number) {
  const target = storyTarget(row, revision)
  if (!target) return
  const swipe = row.message.swipeId
  return { ...target, ...(swipe != null && Number.isSafeInteger(swipe) && swipe >= 0 ? { swipe } : {}) }
}

type Selection = Map<number, NonNullable<ReturnType<typeof selector>>>

export function useMessageSelection({
  api,
  sessionId,
  revision,
  rows,
  refresh,
  disabled,
  onTool,
}: Pick<ChatActions, 'api' | 'sessionId' | 'revision' | 'refresh' | 'disabled'> & {
  rows: StoryRowLike[]
  onTool: (open: boolean) => void
}) {
  const [selected, setSelected] = useState<Selection>()
  const [confirm, setConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const active = !!selected
  const locked = deleting || disabled
  const count = selected?.size ?? 0
  const cancel = useCallback(() => {
    setConfirm(false)
    setError('')
    setSelected(undefined)
  }, [])

  useEffect(() => {
    if (!confirm) return
    onTool(true)
    return () => onTool(false)
  }, [confirm, onTool])
  useEffect(() => {
    if (!active || confirm || deleting) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) cancel()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [active, confirm, deleting, cancel])

  // Never silently retarget a checked index when the underlying transcript changes.
  const stale = useMemo(() => {
    if (!selected?.size) return false
    const current = new Map(rows.map((row) => [row.absoluteIndex, row]))
    for (const [index, item] of selected) {
      const row = current.get(index)
      const next = row && selector(row, revision)
      if (
        !next ||
        next.messageUid !== item.messageUid ||
        next.role !== item.role ||
        next.text !== item.text ||
        next.swipe !== item.swipe ||
        (!item.messageUid && item.revision !== revision)
      )
        return true
    }
    return false
  }, [rows, selected, revision])
  useEffect(() => {
    if (!stale || deleting) return
    setConfirm(false)
    setSelected(new Map())
    setError('消息已变化，请重新勾选。')
  }, [stale, deleting])

  const checkbox = useCallback(
    (row: StoryRowLike) => {
      if (!selected) return null
      const item = selector(row, revision)
      return (
        <Checkbox
          aria-label={row.message.role === 'user' ? '选择这条用户输入' : '选择这条 AI 输出'}
          checked={selected.has(row.absoluteIndex)}
          disabled={!item || locked}
          onCheckedChange={(checked) => {
            if (!item) return
            setError('')
            setSelected((previous) => {
              const next = new Map(previous)
              if (checked) next.set(row.absoluteIndex, item)
              else next.delete(row.absoluteIndex)
              return next
            })
          }}
        />
      )
    },
    [selected, revision, locked],
  )

  async function remove() {
    if (locked || !selected?.size || stale) return
    setDeleting(true)
    try {
      await command(api, sessionId, 'deleteMessages', { items: Array.from(selected.values()) })
      cancel()
      await refresh()
    } catch (err) {
      const message = errorText(err)
      setError(message)
      if (/已(?:经)?变化|不存在|无效/.test(message)) {
        setSelected(new Map())
        await refresh()
      }
    } finally {
      setDeleting(false)
    }
  }

  return {
    active,
    checkbox,
    enter: () => setSelected(new Map()),
    dock: active && (
      <>
        <MessageDeletionDockUi
          count={count}
          deleting={deleting}
          disabled={disabled || stale}
          error={error}
          countLabel={'已选 ' + count + ' 条'}
          onClear={() => {
            setSelected(new Map())
            setError('')
          }}
          onCancel={cancel}
          onDelete={() => setConfirm(true)}
        />
        {confirm && (
          <ConfirmDialog
            open
            tone="danger"
            title={'删除选中的 ' + count + ' 条消息？'}
            description="这些消息将从对话和后续模型上下文中移除。"
            confirmLabel="确认删除"
            cancelLabel="取消"
            onClose={() => setConfirm(false)}
            onConfirm={remove}
          />
        )}
      </>
    ),
  }
}
