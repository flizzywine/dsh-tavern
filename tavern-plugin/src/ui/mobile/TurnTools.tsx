import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, EmptyState, IconButton, List, ListItem, Sheet, Stack } from '@dsh-tavern/ui'
import { BodyEditPanelUi, RegenGuideFormUi } from '../workbenches/PlayInteractionPanels'
import { command, errorText, type MobileAdapter } from './model'

type Edit = {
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
type Props = {
  api: MobileAdapter
  id: string
  disabled: boolean
  append: (value: string) => void
  refresh: () => Promise<void>
  onOpen: (value: boolean) => void
  report: (message: string) => void
}

export function TurnTools({ api, id, disabled, append, refresh, onOpen, report }: Props) {
  const [mode, setMode] = useState<'choices' | 'edit' | 'regen'>()
  const [choices, setChoices] = useState<string[]>([])
  const [edit, setEdit] = useState<Edit>()
  const [texts, setTexts] = useState<string[]>([])
  const [guidance, setGuidance] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const read = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      read.current?.abort()
      onOpen(false)
    },
    [onOpen],
  )
  function close() {
    if (lock.current) return
    read.current?.abort()
    setMode(undefined)
    setError('')
    setEdit(undefined)
    setChoices([])
    setGuidance('')
    onOpen(false)
  }
  async function open(kind: 'choices' | 'edit' | 'regen') {
    if (disabled || mode) return
    setBusy(false)
    setMode(kind)
    onOpen(true)
    if (kind === 'regen') return
    const controller = (read.current = new AbortController())
    setBusy(true)
    try {
      if (kind === 'edit') {
        const { edit: body } = await api.rpc('getBodyEdit', {}, id, {
          signal: controller.signal,
          singleAttempt: true,
        })
        if (controller.signal.aborted) return
        const parts: Edit['parts'] = body.parts
        const initial = parts.filter((part) => part.kind === 'text').map((part) => part.text || '')
        if (!initial.length) throw new Error('本轮没有可编辑的正文。')
        setTexts(initial)
        setEdit(body)
      } else {
        const result = await api.rpc('getChoices', { latest: true }, id, { signal: controller.signal })
        if (!controller.signal.aborted)
          setChoices((result.candidates?.choices || []).map(api.formatChoice!).filter(Boolean))
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(errorText(err))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  async function submit() {
    if (lock.current || busy || disabled) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      if (mode === 'edit' && edit) {
        const { token, role, index, turn, seq, messageIndex, revision, messageUid } = edit
        const saved = await command(api, id, 'saveBodyEdit', {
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
      } else if (mode === 'regen') {
        await command(api, id, 'regenBody', { guidance: guidance.trim() })
      }
      lock.current = false
      close()
      await refresh()
    } catch (err) {
      setError('请核对本轮记录后再操作。' + errorText(err))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <div className="dt-mobile-actions">
        {api.formatChoice && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => open('choices')}>
            候选项
          </Button>
        )}
        <IconButton name="edit" label="编辑正文" disabled={disabled} onClick={() => open('edit')} />
        <IconButton name="refresh" label="重新生成正文" disabled={disabled} onClick={() => open('regen')} />
      </div>
      <Sheet
        open={!!mode}
        onClose={close}
        closable={!lock.current}
        closeLabel="关闭"
        title={mode === 'edit' ? '本轮正文' : mode === 'regen' ? '重新生成' : '候选项'}
      >
        {error && <Alert tone="error">{error}</Alert>}
        {busy && !lock.current && <div role="status">正在读取…</div>}
        {mode === 'choices' &&
          !busy &&
          !error &&
          (choices.length ? (
            <List>
              {choices.map((text, i) => (
                <ListItem
                  key={i}
                  title={text}
                  onClick={() => {
                    append(text)
                    close()
                  }}
                />
              ))}
            </List>
          ) : (
            <EmptyState compact title="本轮还没有保存的候选项" />
          ))}
        {mode === 'edit' && edit && (
          <BodyEditPanelUi
            label="编辑正文"
            mobile={false}
            busy={busy}
            parts={edit.parts}
            texts={texts}
            cancelLabel="取消"
            closeLabel="关闭"
            saveLabel="保存"
            htmlLabel="保留原有 HTML 内容"
            textLabel={(n) => '正文 ' + n}
            onChange={(i, v) => setTexts((old) => old.map((text, j) => (i === j ? v : text)))}
            onClose={close}
            onSave={submit}
          />
        )}
        {mode === 'regen' && (
          <Stack>
            <RegenGuideFormUi
              title="重新生成正文"
              hint="将重新请求模型并替换本轮回复，可能产生费用。"
              placeholder="指导意见（可选）"
              value={guidance}
              onChange={setGuidance}
              loading={busy ? '正在生成…' : undefined}
              onCancel={close}
              onSubmit={submit}
              submitLabel="确认重新生成"
            />
          </Stack>
        )}
      </Sheet>
    </>
  )
}
