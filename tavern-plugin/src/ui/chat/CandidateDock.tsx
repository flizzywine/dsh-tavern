import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Sheet } from '@dsh-tavern/ui'
import { DockButtonUi, CandidateQuestionCardUi, RegenGuideFormUi } from '../workbenches/PlayInteractionPanels'
import type { ChatActions } from './TurnActionBar'
import { command, errorText, type CandidateProtocol } from './adapter'

type DraftPort = { draft: string; edit: (value: string) => void }

function CandidateCard({
  protocol,
  choices,
  script,
  draft,
  edit,
  onClose,
}: DraftPort & {
  protocol: CandidateProtocol
  choices: unknown[]
  script: boolean
  onClose: () => void
}) {
  const [active, setActive] = useState('featured')
  const { items, groups } = useMemo(() => {
    const items = choices.map((choice, index) => protocol.normalizeCandidateChoice(choice, index))
    return { items, groups: protocol.buildCandidateChoiceTabs(items, { isScript: script }) }
  }, [choices, protocol, script])
  const current = groups.tabs.find((tab) => tab.key === active) ?? groups.current
  const lines = draft.split('\n')
  const picked = new Set(lines)
  const format = protocol.formatCandidateChoiceText

  return (
    <CandidateQuestionCardUi
      title="接下来的行动"
      summary={script ? '跟随剧本' : '可多选'}
      expanded
      hasContent
      toggleLabel="收起行动列表"
      tablistLabel="行动视角切换"
      directMode={false}
      tabs={
        groups.hasTabs
          ? groups.tabs.map((tab) => ({
              key: tab.key,
              label: tab.label,
              kind: tab.kind,
              selected: current.key === tab.key,
              hasPicked:
                (tab.kind !== 'featured' || !!tab.custom) &&
                tab.items.some((item) => picked.has(format(item))),
            }))
          : []
      }
      items={current.items.map((item) => ({
        index: item.index,
        text: item.text,
        accessibleLabel: format(item),
        type: item.type,
        actorAttr: item.actor || item.actors?.join(','),
        isAdded: picked.has(format(item)),
        badges: protocol.candidateChoiceBadges(item, { tabKind: current.kind }).map(({ label }) => ({
          label,
          className: 'dt-chat-choice-badge',
        })),
      }))}
      onToggle={onClose}
      onSelectTab={setActive}
      onTabKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const tabs = groups.tabs
        const index =
          (tabs.indexOf(current) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
        setActive(tabs[index].key)
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus()
      }}
      onPick={(index) => {
        const text = format(items[index])
        if (!text) return
        const at = lines.lastIndexOf(text)
        if (at < 0) edit(draft + (draft && !draft.endsWith('\n') ? '\n' : '') + text)
        else edit(lines.filter((_, i) => i !== at).join('\n'))
      }}
      pickTitle={(item) => (item.isAdded ? '从输入框移除' : '追加到输入框')}
    />
  )
}

type Props = DraftPort &
  Pick<ChatActions, 'api' | 'sessionId' | 'disabled' | 'open'> & {
    messageId: string
    script: boolean
    readSaved: boolean
    onTool: (open: boolean) => void
    children: React.ReactNode
  }

export function CandidateDock({
  api,
  sessionId,
  messageId,
  script,
  draft,
  edit,
  disabled,
  readSaved,
  open,
  onTool,
  children,
}: Props) {
  const [choices, setChoices] = useState<unknown[]>([])
  const [expanded, setExpanded] = useState(false)
  const [guide, setGuide] = useState(false)
  const [guidance, setGuidance] = useState('')
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!guide) return
    onTool(true)
    return () => onTool(false)
  }, [guide, onTool])

  useEffect(() => {
    if (!readSaved) return
    open()
    if (pending.current) return
    if (choices.length) {
      setExpanded(true)
      return
    }
    const controller = (pending.current = new AbortController())
    setBusy(true)
    setIssue('')
    // A transcript uid can differ from the native projection id. Let the server resolve the latest reply.
    api
      .rpc('getChoices', { latest: true }, sessionId, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        const saved = result.candidates?.choices
        if (!Array.isArray(saved) || !saved.length)
          throw new Error('本轮还没有保存的候选项，可点击「生成候选项」。')
        setChoices(saved)
        setExpanded(true)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIssue(errorText(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          pending.current = null
          setBusy(false)
        }
      })
  }, [readSaved, api, sessionId, open, choices])

  // The server implements generation as a persistent candidate task. Only poll its id,
  // never submit another model request when a response is lost.
  async function generateChoices() {
    if (disabled || pending.current) return
    const controller = (pending.current = new AbortController())
    const { signal } = controller
    setBusy(true)
    setIssue('')
    try {
      const kind = 'candidate'
      const requestId = 'candidate-request-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      let { sync } = await command(api, sessionId, 'submitTask', {
        kind,
        requestId,
        messageId,
        guidance: guide ? guidance.trim() : '',
      })
      // Once accepted, progress belongs to the dock. Do not trap the player in a sheet while the model runs.
      if (!signal.aborted) setGuide(false)
      while (!signal.aborted) {
        const task = sync?.tasks?.candidate ?? sync?.task
        if (!task) throw new Error('未找到候选任务，请核对本轮候选项。')
        if (task.status === 'succeeded') {
          const result = task.result?.candidates?.choices
          if (!Array.isArray(result) || !result.length) throw new Error('本次未生成可用候选项。')
          setChoices(result)
          setExpanded(true)
          setGuidance('')
          return
        }
        if (task.terminal || !task.busy)
          throw new Error(task.error?.message || task.error || '候选项生成已结束。')
        await new Promise((resolve) => window.setTimeout(resolve, 1000))
        if (signal.aborted) return
        const response = await api.rpc(
          'syncSession',
          { kind, requestId: task.requestId || requestId },
          sessionId,
          { signal },
        )
        sync = response.sync
      }
    } catch (error) {
      if (!signal.aborted) setIssue(errorText(error))
    } finally {
      if (!signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  const cancel = () => {
    if (pending.current) return
    setIssue('')
    setGuide(false)
  }
  return (
    <>
      {issue && !guide && (
        <Alert tone="warning" closable onClose={() => setIssue('')}>
          {issue}
        </Alert>
      )}
      {expanded && !disabled && (
        <div className="dt-chat-choices">
          <CandidateCard
            protocol={api.candidateTabs}
            choices={choices}
            script={script}
            draft={draft}
            edit={edit}
            onClose={() => setExpanded(false)}
          />
        </div>
      )}
      <div className="dt-chat-dock">
        <DockButtonUi
          data-fork-action={choices.length ? 'choices-again' : 'choices'}
          loading={busy}
          disabled={disabled || busy}
          onClick={() => {
            if (choices.length) setGuide(true)
            else void generateChoices()
          }}
        >
          {choices.length
            ? ((globalThis as any).__dshTavernT?.('common.8e585d5d') ?? '重新生成候选项')
            : ((globalThis as any).__dshTavernT?.('common.255b4811') ?? '生成候选项')}
        </DockButtonUi>
        {children}
      </div>
      {guide && (
        <Sheet open title="候选项引导" onClose={cancel} closable={!busy} closeLabel="关闭">
          <RegenGuideFormUi
            title="重新生成候选项"
            hint={script ? '跟随剧本，只重新生成一个推荐候选' : '角色与全局候选项通用'}
            value={guidance}
            onChange={setGuidance}
            error={issue}
            placeholder="对候选的要求（可选）"
            loading={busy ? '正在重新生成候选项…' : undefined}
            submitLabel="重新生成"
            onSubmit={() => void generateChoices()}
            onCancel={cancel}
          />
        </Sheet>
      )}
    </>
  )
}
