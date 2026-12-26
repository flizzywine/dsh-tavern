import React from 'react'
import { Alert, Badge, Button, Dropdown, Icon, Inline, SubpageHeader, PanelSkeleton, Section, Select, Stack, Switch, Text, Textarea, Toolbar } from '@dsh-tavern/ui'

type Item = { id: string; name: string; text: string }
type Prompt = { name: string; label: string; description: string; customized?: boolean; text: string }
type Status = { busy: boolean; loading: boolean; error: string; notice: string }
type Action = { id: string; label: string; disabled?: boolean; danger?: boolean }
const t = (id: string, fallback: string) => (globalThis as any).__dshTavernT?.(id) ?? fallback
const translate = (s: string) => (globalThis as any).__dshTavernI18n?.translateText?.(s) ?? s

function EditorControls({ state, label, options, value, actions, select, run }: {
  state: Status; label: string; options: { value: string; label: string }[]; value: string
  actions: Action[]; select: (value: string) => void; run: (id: string) => void
}) {
  const disabled = state.busy || state.loading
  return <>
    <Toolbar wrap={false} leading={<Select aria-label={label} value={value} options={options} disabled={disabled} onValueChange={select} />}
      trailing={<Inline gap={4} wrap={false}>
        <Button size="sm" disabled={disabled} onClick={() => run('create')}>{t('common.0cda8d1c', '新建')}</Button>
        <Dropdown size="sm" variant="ghost" label={(globalThis as any).__dshTavernT?.('common.b2800f5b', { p0: label }) ?? label + ' 操作'}
          iconOnly icon={<Icon name="more" />} disabled={disabled} items={actions} onSelect={run} />
      </Inline>} />
    {state.notice && <Text role="status" tone="secondary">{state.notice}</Text>}
    {state.error && <Alert role="alert" tone="error">{state.error}</Alert>}
    {state.loading && <PanelSkeleton label={label} />}
  </>
}

const actionsFor = (disabled: boolean): Action[] => [
  { id: 'duplicate', label: t('common.4edd1d00', '复制'), disabled },
  { id: 'rename', label: t('common.1cd80fd7', '重命名'), disabled },
]
export function SystemPromptsUi(p: {
  onBack?: () => void
  state: Status & { promptSets: { activeId: string; sets: Item[] }; prompts: Prompt[]; systemAppendEnabled: boolean }
  draft: (item: Prompt) => string; edit: (name: string, value: string) => void
  save: (item: Prompt) => void; restore: (item: Prompt) => void; restoreAll: () => void
  toggleSystemAppend: (enabled: boolean) => void; manageSet: (action: string, id?: string) => void; exportSet: () => void
}) {
  const { state } = p
  const { activeId, sets } = state.promptSets
  return <>
    <SubpageHeader onBack={p.onBack} backLabel={t('presetHub.f745239c', '返回预设')} title={t('common.19398128', '系统提示词')} help={t('systemPrompts.dc49b131', '选中的方案对所有游戏生效')} />
    <EditorControls state={state} label={t('common.1b080c86', '系统提示词方案')} value={activeId}
      options={sets.map(item => ({ value: item.id, label: translate(item.name) }))}
      actions={[...actionsFor(!activeId), { id: 'export', label: t('common.18889679', '导出') },
        { id: 'reset', label: t('systemPrompts.46195d76', '当前方案全部恢复默认'), disabled: !state.prompts.some(item => item.customized), danger: true },
        { id: 'delete', label: t('common.3755f56f', '删除'), disabled: sets.length < 2, danger: true }]}
      select={id => p.manageSet('select', id)}
      run={action => {
        if (action === 'reset') return p.restoreAll()
        if (action === 'export') return p.exportSet()
        p.manageSet(action, action === 'rename' || action === 'delete' ? activeId : undefined)
      }} />
    <Alert tone="warning" role="note">{t('systemPrompts.d31a387d', '修改系统提示词可能导致正文生成异常、人物卡指令冲突、后台任务失败或输出格式失效。不了解其作用时请保持默认；出现问题时请恢复默认。')}</Alert>
    {state.prompts.map(item => {
      const value = p.draft(item)
      const dirty = value !== (item.text || '')
      const append = item.name === 'system-append'
      const title = translate(item.label)
      return <Section key={item.name} variant="plain" collapsible defaultOpen={false} title={title} description={translate(item.description)}
        action={append ? <Switch label={t('systemPrompts.9eb095a0', '启用 system 附加指令')} checked={state.systemAppendEnabled} disabled={state.busy} onCheckedChange={p.toggleSystemAppend} />
          : <Badge>{item.customized ? t('common.c920e429', '已修改') : t('common.c8d09cf9', '默认')}</Badge>}>
        <Stack gap={8}>
          <Textarea aria-label={title} rows={9} value={value} disabled={state.busy} onChange={e => p.edit(item.name, e.target.value)} />
          <Inline justify="end">
            <Button size="sm" disabled={state.busy || (!item.customized && !dirty)} onClick={() => p.restore(item)}>{t('common.a191935b', '恢复默认')}</Button>
            <Button size="sm" variant="primary" disabled={state.busy || !dirty || (!value.trim() && !append)} onClick={() => p.save(item)}>{t('systemPrompts.08b8acf7', '保存此项')}</Button>
          </Inline>
        </Stack>
      </Section>
    })}
  </>
}

export function CardPersonasUi({ onBack, state, text, dirty, edit, manage, active }: {
  onBack?: () => void
  state: Status & { items: Item[]; activeId: string }; text: string; dirty: boolean; active: Item | null
  edit: (value: string) => void; manage: (action: string, notice: string, extra?: object) => void
}) {
  const label = t('common.dd810c0e', '卡片工作台性格')
  const notices: Record<string, string> = {
    create: t('cardPersonas.14081b4c', '已新建性格并切换使用。'),
    duplicate: t('cardPersonas.54453aa2', '已复制并切换使用。'),
    rename: t('common.231733f9', '已重命名。'),
    delete: t('cardPersonas.91326417', '性格已删除，已切换为空白。'),
  }
  return <>
    <SubpageHeader onBack={onBack} backLabel={t('presetHub.f745239c', '返回预设')} title={label} help={t('cardPersonas.31b228dd', '选中的性格作为卡片 Agent 的自定义 system 指令，对所有卡片会话生效')} />
    <EditorControls state={state} label={label} value={state.activeId}
      options={[{ value: '', label: t('common.fc105a5a', '空白（默认）') }, ...state.items.map(item => ({ value: item.id, label: item.name }))]}
      actions={[...actionsFor(!active), { id: 'delete', label: t('common.3755f56f', '删除'), disabled: !active, danger: true }]}
      select={id => manage('select', id ? t('cardPersonas.438e33a1', '已切换性格，将从下一次卡片 Agent 请求开始生效。') : t('cardPersonas.697ddb69', '已切换为空白。'), { id })}
      run={action => manage(action, notices[action])} />
    {active ? <>
      <Textarea rows={12} aria-label={t('cardPersonas.d9fd6480', '性格内容')} value={text} disabled={state.busy} onChange={e => edit(e.target.value)} />
      <Inline justify="end"><Button variant="primary" disabled={state.busy || !dirty} onClick={() => manage('save', t('cardPersonas.7372f0fd', '已保存，将从下一次卡片 Agent 请求开始生效。'), { text })}>{t('common.fadf24db', '保存')}</Button></Inline>
    </> : !state.loading && <Text tone="secondary">{state.items.length ? t('cardPersonas.c1b06f48', '当前为空白：卡片 Agent 不带自定义性格。从上方选择一个性格，或新建一个。') : t('cardPersonas.9a2443c0', '当前为空白：卡片 Agent 不带自定义性格。点击上方「新建」自建性格。')}</Text>}
  </>
}
