import React, { useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, DisclosureRow, Icon, IconButton, Inline, Stack, Text, Textarea } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const WORKBENCH_GUIDE_LIMIT = 1600
const WORKBENCH_QUEUE_LIMIT = 24

export type WorkbenchGuideQueue = {
  pending?: string[]
  used?: Array<{ turn: number; text: string }>
  usedCount?: number
}

export type WorkbenchGuideQueuePanelProps = {
  queue?: WorkbenchGuideQueue | null
  disabled?: boolean
  error?: string
  onSave: (items: string[]) => Promise<boolean> | boolean
  onClose: () => void
}

export function WorkbenchGuideQueuePanelUi(props: WorkbenchGuideQueuePanelProps) {
  const queue = props.queue || { pending: [], used: [] }
  const pending = Array.isArray(queue.pending) ? queue.pending : []
  const used = Array.isArray(queue.used) ? queue.used : []
  const disabled = Boolean(props.disabled)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null)
  const [inserting, setInserting] = useState<{ index: number; text: string } | null>(null)
  const [usedOpen, setUsedOpen] = useState(false)

  useEffect(() => {
    setEditing(current => (current && current.index < pending.length ? current : null))
    setInserting(current => (current && current.index <= pending.length ? current : null))
  }, [pending.length])

  async function addEntry(event?: React.FormEvent) {
    if (event) event.preventDefault()
    const text = draft.trim()
    if (!text || disabled || pending.length >= WORKBENCH_QUEUE_LIMIT) return
    if (await props.onSave(pending.concat([text]))) setDraft('')
  }

  async function saveInsert(event?: React.FormEvent) {
    if (event) event.preventDefault()
    if (!inserting || disabled || pending.length >= WORKBENCH_QUEUE_LIMIT) return
    const text = inserting.text.trim()
    if (!text) return
    const next = pending.slice()
    next.splice(inserting.index, 0, text)
    if (await props.onSave(next)) setInserting(null)
  }

  async function saveEdit(event?: React.FormEvent) {
    if (event) event.preventDefault()
    if (!editing || disabled) return
    const text = editing.text.trim()
    if (!text) return
    const next = pending.map((item, idx) => (idx === editing.index ? text : item))
    if (await props.onSave(next)) setEditing(null)
  }

  async function moveEntry(index: number, delta: number) {
    const target = index + delta
    if (disabled || target < 0 || target >= pending.length) return
    const next = pending.slice()
    const tmp = next[index]
    next[index] = next[target]
    next[target] = tmp
    if (await props.onSave(next)) {
      setEditing(null)
      setInserting(null)
    }
  }

  async function removeEntry(index: number) {
    if (disabled) return
    const next = pending.filter((_, idx) => idx !== index)
    if (await props.onSave(next)) {
      setEditing(null)
      setInserting(null)
    }
  }

  async function clearPending() {
    if (disabled || !pending.length) return
    if (await props.onSave([])) {
      setEditing(null)
      setInserting(null)
    }
  }

  return (
    <TavernUiRoot>
      <Card padding="sm" role="region" aria-label="Guide 队列">
        <Stack gap={8}>
          <Inline justify="between" align="center" gap={8} wrap>
            <Inline align="center" gap={8}>
              <Text variant="bodyStrong">Guide 队列</Text>
              <Text variant="caption" tone="secondary">{`待用 ${pending.length} · 已用 ${used.length}`}</Text>
            </Inline>
            <Inline gap={4} wrap={false}>
              {pending.length > 0 ? (
                <Button size="sm" variant="ghost" danger disabled={disabled} onClick={() => void clearPending()}>
                  清空待用
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={props.onClose}>
                收起
              </Button>
            </Inline>
          </Inline>

          {props.error ? <Alert tone="error" role="alert">{props.error}</Alert> : null}

          {used.length > 0 ? (
            <DisclosureRow label={`已用 ${used.length} 条`} open={usedOpen} onToggle={() => setUsedOpen(v => !v)}>
              <Stack gap={8}>
                {used.map((entry, idx) => (
                  <Stack key={`${entry.turn}-${idx}`} gap={4}>
                    <Text variant="captionStrong" tone="secondary">{`第 ${entry.turn} 轮`}</Text>
                    <Text variant="body" preserveLines>{entry.text}</Text>
                  </Stack>
                ))}
              </Stack>
            </DisclosureRow>
          ) : null}

          {pending.length === 0 ? (
            <Text variant="caption" tone="secondary">队列为空，关联对局下一轮不会注入 Guide。</Text>
          ) : (
            <Stack gap={8}>
              {pending.map((item, index) => {
                const isEditing = editing && editing.index === index
                const isInserting = inserting && inserting.index === index
                return (
                  <React.Fragment key={`${index}-${item.slice(0, 24)}`}>
                    {isInserting ? (
                      <Card padding="sm">
                        <form onSubmit={event => void saveInsert(event)}>
                          <Stack gap={8}>
                            <Badge tone={index === 0 ? 'accent' : 'neutral'}>
                              {index === 0 ? '插入到队头（下一轮）' : `插入到第 ${index + 1} 条之前`}
                            </Badge>
                            <Textarea
                              value={inserting.text}
                              rows={2}
                              maxLength={WORKBENCH_GUIDE_LIMIT}
                              disabled={disabled}
                              placeholder="输入要插入的 Guide…"
                              onChange={event => setInserting({ index: inserting.index, text: event.target.value })}
                              onKeyDown={event => {
                                if (event.key === 'Escape') {
                                  event.preventDefault()
                                  setInserting(null)
                                } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                                  event.preventDefault()
                                  void saveInsert()
                                }
                              }}
                            />
                            <Inline justify="end" gap={8}>
                              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setInserting(null)}>
                                取消
                              </Button>
                              <Button size="sm" variant="primary" type="submit" disabled={disabled || !inserting.text.trim()}>
                                插入
                              </Button>
                            </Inline>
                          </Stack>
                        </form>
                      </Card>
                    ) : null}

                    <Card padding="sm">
                      <Stack gap={8}>
                        <Inline justify="between" align="center" gap={8} wrap>
                          <Badge tone={index === 0 ? 'accent' : 'neutral'}>
                            {index === 0 ? '下一轮' : `#${index + 1}`}
                          </Badge>
                          {!isEditing ? (
                            <Inline gap={4} wrap={false}>
                              <IconButton name="arrow-up" size="sm" variant="ghost" label="上移" disabled={disabled || index === 0} onClick={() => void moveEntry(index, -1)} />
                              <IconButton name="arrow-down" size="sm" variant="ghost" label="下移" disabled={disabled || index === pending.length - 1} onClick={() => void moveEntry(index, 1)} />
                              <IconButton name="plus" size="sm" variant="ghost" label="在此前插入" disabled={disabled || pending.length >= WORKBENCH_QUEUE_LIMIT} onClick={() => { setEditing(null); setInserting({ index, text: '' }) }} />
                              <IconButton name="edit" size="sm" variant="ghost" label="编辑" disabled={disabled} onClick={() => { setInserting(null); setEditing({ index, text: item }) }} />
                              <IconButton name="close" size="sm" variant="ghost" danger label="删除" disabled={disabled} onClick={() => void removeEntry(index)} />
                            </Inline>
                          ) : null}
                        </Inline>

                        {isEditing ? (
                          <form onSubmit={event => void saveEdit(event)}>
                            <Stack gap={8}>
                              <Textarea
                                value={editing.text}
                                rows={2}
                                maxLength={WORKBENCH_GUIDE_LIMIT}
                                disabled={disabled}
                                onChange={event => setEditing({ index: editing.index, text: event.target.value })}
                                onKeyDown={event => {
                                  if (event.key === 'Escape') {
                                    event.preventDefault()
                                    setEditing(null)
                                  } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                                    event.preventDefault()
                                    void saveEdit()
                                  }
                                }}
                              />
                              <Inline justify="end" gap={8}>
                                <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setEditing(null)}>
                                  取消
                                </Button>
                                <Button size="sm" variant="primary" type="submit" disabled={disabled || !editing.text.trim()}>
                                  保存
                                </Button>
                              </Inline>
                            </Stack>
                          </form>
                        ) : (
                          <Text variant="body" preserveLines>{item}</Text>
                        )}
                      </Stack>
                    </Card>
                  </React.Fragment>
                )
              })}
            </Stack>
          )}

          <form onSubmit={event => void addEntry(event)}>
            <Inline gap={8} align="end" wrap={false}>
              <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                <Textarea
                  value={draft}
                  rows={1}
                  autoSize
                  maxLength={WORKBENCH_GUIDE_LIMIT}
                  disabled={disabled || pending.length >= WORKBENCH_QUEUE_LIMIT}
                  placeholder={pending.length >= WORKBENCH_QUEUE_LIMIT ? '待用队列已满（最多 24 条）' : '追加下一轮 Guide（Ctrl/⌘+Enter）…'}
                  onChange={event => setDraft(event.target.value)}
                  onKeyDown={event => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault()
                      void addEntry()
                    }
                  }}
                />
              </div>
              <Button size="sm" variant="primary" type="submit" disabled={disabled || !draft.trim() || pending.length >= WORKBENCH_QUEUE_LIMIT}>
                追加
              </Button>
            </Inline>
          </form>
        </Stack>
      </Card>
    </TavernUiRoot>
  )
}

export type WorkbenchLinkedPlayControlsProps = {
  linked?: {
    title?: string
    cardName?: string
    turn?: number
    missing?: boolean
  } | null
  pendingCount: number
  busy: boolean
  guideOpen: boolean
  onOpenPicker: () => void
  onToggleGuide: () => void
}

export function WorkbenchLinkedPlayControlsUi(props: WorkbenchLinkedPlayControlsProps) {
  const { linked, pendingCount, busy, guideOpen, onOpenPicker, onToggleGuide } = props
  if (!linked) {
    return (
      <TavernUiRoot>
        <Button
          size="sm"
          variant="ghost"
          className="dsh-tavern-choice-trigger"
          data-fork-action="link-play-chat"
          disabled={busy}
          title="关联一场游玩对话：同步最新剧情、讨论走向、排 Guide 队列、事后修订正文、修改世界书与人物卡"
          onClick={onOpenPicker}
        >
          <Icon name="link" size={14} />
          关联对话
        </Button>
      </TavernUiRoot>
    )
  }

  const rawTitle = String(linked.title || linked.cardName || '游玩对话')
  const shortTitle = rawTitle.length > 14 ? `${rawTitle.slice(0, 14)}…` : rawTitle
  const linkLabel = linked.missing
    ? '关联对话已失效'
    : `关联：${shortTitle}${linked.turn && linked.turn > 0 ? ` · 第 ${linked.turn} 轮` : ''}`

  return (
    <TavernUiRoot>
      <Inline gap={4} wrap={false}>
        <Button
          size="sm"
          variant="soft"
          className="dsh-tavern-choice-trigger"
          data-fork-action="link-play-chat"
          data-linked="true"
          disabled={busy}
          title={linked.missing ? '原游玩对话已不存在，点击更换或断开' : `已关联：${rawTitle}${linked.cardName ? `（${linked.cardName}）` : ''}，点击更换、打开或断开`}
          onClick={onOpenPicker}
        >
          <Icon name="link" size={14} />
          {linkLabel}
        </Button>
        {!linked.missing ? (
          <Button
            size="sm"
            variant={guideOpen ? 'soft' : 'ghost'}
            className="dsh-tavern-choice-trigger"
            data-fork-action="workbench-guide-queue"
            aria-expanded={guideOpen}
            disabled={busy}
            title="查看或编辑关联对局的待用 Guide 队列（与侧边导演共享）"
            onClick={onToggleGuide}
          >
            <Icon name="list" size={14} />
            {pendingCount > 0 ? `Guide 队列 (${pendingCount})` : 'Guide 队列'}
          </Button>
        ) : null}
      </Inline>
    </TavernUiRoot>
  )
}
