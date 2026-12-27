import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Grid, Icon, IconButton, Inline, Input,
  List, ListItem, ListRow, PanelHeader, PanelPage, Popover, SearchInput, Section, Segmented, Select,
  SelectionBar, Spinner, Stack, Switch, Text, Textarea, Toolbar,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

// State and mutations are owned by the legacy feature, so both renderers share
// the exact same refresh, validation, confirmation and RPC behaviour.
type Model = Record<string, any>
type Entry = Record<string, any>
type Placement = { id: number; label: string }
const t = (key: string, fallback: string, params?: Record<string, any>): string =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

function CommitInput({ label, value, onCommit, disabled, placeholder, maxLength, number, optional, trim }: {
  label: string; value: string | number | null; onCommit: (value: any) => void
  disabled?: boolean; placeholder?: string; maxLength?: number; number?: boolean; optional?: boolean; trim?: boolean
}) {
  const [draft, setDraft] = useState(String(value ?? ''))
  const [error, setError] = useState('')
  const last = useRef(String(value ?? ''))
  const focused = useRef(false)
  const cancelled = useRef(false)
  useEffect(() => {
    const next = String(value ?? '')
    if (next !== last.current) { last.current = next; if (!focused.current) { setDraft(next); setError('') } }
  }, [value])
  const commit = () => {
    const text = number || trim !== false ? draft.trim() : draft
    if (text === last.current) { setError(''); setDraft(text); return true }
    if (number) {
      const n = Number(text)
      const message = !text && !optional ? t('inlineField.2e8d65eb', '请填写' + label, { p0: label })
        : text && (!Number.isFinite(n) || !Number.isInteger(n)) ? label + t('inlineField.15515cc3', '需为') + t('inlineField.58306b30', '整数')
          : text && n < 0 ? t('inlineField.22edf421', label + '需为 0–', { p0: label, p1: 0, p2: '', p3: '' }) : ''
      if (message) { setError(message); return false }
    }
    setError(''); last.current = text; setDraft(text)
    onCommit(number ? (text ? Number(text) : null) : text)
    return true
  }
  return <>
    <Input aria-label={label} aria-invalid={!!error} value={draft} placeholder={placeholder} maxLength={maxLength}
      disabled={disabled} inputMode={number ? 'numeric' : undefined} spellCheck={false}
      onFocus={() => { focused.current = true }} onChange={event => { setDraft(event.target.value); setError('') }}
      onBlur={() => { focused.current = false; if (cancelled.current) { cancelled.current = false; return }; commit() }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter') { event.preventDefault(); if (commit()) event.currentTarget.blur() }
        if (event.key === 'Escape' && (draft !== last.current || error)) { event.preventDefault(); event.stopPropagation(); cancelled.current = true; setDraft(last.current); setError(''); event.currentTarget.blur() }
        if (number && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault(); const n = Number(draft)
          if (Number.isFinite(n)) { setDraft(String(Math.max(0, n + (event.key === 'ArrowUp' ? 1 : -1)))); setError('') }
        }
      }} />
    {error ? <Text tone="error" role="alert">{error}</Text> : null}
  </>
}

export function RegexLibraryTabUi(m: Model) {
  const {
    data, error, notice, busy, query, filter, stateFilter, selectedCount, visibleEntries,
    openKeys, drafts, newDraft, formError, tests, chainOpen, chainTest, chainResult,
    importInput, counts, stateCounts, playMode, REGEX_PLACEMENTS: placements,
    REGEX_SAMPLE: sample,
  } = m
  const [filterOpen, setFilterOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const selectionMode = selecting || selectedCount > 0

  const placementList = placements as Placement[]
  const emptyText = t('common.c6db2737', '（空）')
  const unnamed = t('common.0058b935', '未命名正则')
  const heading = t('common.195e738d', '正则库')
  const field = (label: string, content: ReactNode, description?: string) =>
    <Field label={label} description={description}>{content}</Field>
  const fieldGroup = (label: string, content: ReactNode, description?: string) =>
    <Field label={label} description={description}><Field.Reset>{content}</Field.Reset></Field>
  const btn = (label: string, onClick: () => void, disabled = busy, danger = false, title?: string) =>
    <Button type="button" size="sm" variant={danger ? 'ghost' : 'secondary'} danger={danger} disabled={disabled} onClick={onClick} title={title}>{label}</Button>
  const selectPreview = (label: string, value: string, options: { value: string; label: string }[], onChange: (value: string) => void) =>
    <Field label={label}><Select aria-label={label} value={value} options={options} disabled={busy} onValueChange={onChange} /></Field>

  const helpContent = (
    <ul>
      <li>{t('regexLibrary.a90ce371', '管理会作用于正文的正则。执行顺序：全局 → 预设 → 人物卡。全局改动立即生效；预设和人物卡只显示本局来源，开关只影响本局，不修改来源文件。')}</li>
      <li>{t('regexLibrary.5a81665a', '预设/人物卡的正则来自本局快照；开关只影响本局，要修改来源文件请到预设编辑器或人物卡工作台。')}</li>
    </ul>
  )

  function previewControls(state: Entry, options: Entry, patch: (patch: Entry) => void) {
    const identity = data?.previewIdentity || {}
    const unset = t('common.55a04b58', '未设置')
    return <Stack gap={8}>
      <Grid min={110} gap={8}>
        {selectPreview(t('regexLibrary.previewPlacement', '试运行位置'), String(options.placement), placementList.map(item => ({ value: String(item.id), label: item.label })), value => patch({ placement: Number(value), isMarkdown: undefined }))}
        {field(t('regexLibrary.previewDepth', '试运行深度'), <CommitInput label={t('regexLibrary.previewDepth', '试运行深度')} value={options.depth} number disabled={busy} onCommit={depth => patch({ depth })} />)}
        {selectPreview(t('regexLibrary.5bfbe824', '作用层'), options.isMarkdown ? 'display' : 'context', [
          { value: 'display', label: t('regexLibrary.f33b7f1f', '显示层') },
          { value: 'context', label: t('regexLibrary.1a044a3f', '上下文层') },
        ], value => patch({ isMarkdown: value === 'display' }))}
      </Grid>
      <Grid min={140} gap={8}>
        {field(t('regexLibrary.previewChar', '角色名'), <CommitInput label={t('regexLibrary.previewChar', '角色名')} value={state.charName || ''} placeholder={identity.charName || unset} disabled={busy} onCommit={charName => patch({ charName })} />)}
        {field(t('regexLibrary.previewUser', '玩家名'), <CommitInput label={t('regexLibrary.previewUser', '玩家名')} value={state.userName || ''} placeholder={identity.userName || unset} disabled={busy} onCommit={userName => patch({ userName })} />)}
      </Grid>
      <Text variant="caption" tone="tertiary">{t('regexLibrary.previewHint', '名字留空时使用本局设定。临时输入仅用于试运行，不会保存。')}</Text>
    </Stack>
  }

  function diagnostics(result: Entry | null) {
    if (!result) return null
    const labels: Record<string, string> = {
      disabled: t('common.6c7dcbb7', '已停用'), placement: t('regexLibrary.skipPosition', '位置不符'),
      layer: t('regexLibrary.skipLayer', '作用层不符'), depth: t('regexLibrary.skipDepth', '深度不符'),
      identity: t('regexLibrary.skipIdentity', '请补充规则所需的角色名或玩家名'),
      edit: t('regexLibrary.skipEdit', '未开启编辑时执行'), empty: t('regexLibrary.dfb43b8a', '查找正则不能为空'),
    }
    const reasons = Object.entries(result.skipped || {}).map(([reason, count]) => labels[reason] + ' × ' + count)
    return reasons.length ? <Text variant="caption" tone="secondary" role="status">{t('regexLibrary.skipped', '已跳过：') + reasons.join(' · ')}</Text> : null
  }

  function testPanel(source: string, entry: Entry | null, draft: Entry | null) {
    const key = source + ':' + (entry ? entry.key : '__new__')
    const state = tests[key] || {}
    const script = draft ? m.regexDraftScript(draft) : m.regexEntryScript(entry)
    const options = m.regexPreviewOptions(state, script)
    const result = state.result
    const hits = result?.applied?.reduce((total: number, item: Entry) => total + item.matches, 0) || 0
    const meta = result ? (result.applied?.length ? t('regexLibrary.87307ee4', `匹配 ${hits} 处`, { p0: hits }) : t('regexLibrary.50a8c24a', '没有命中')) +
      (result.warnings?.length ? t('regexLibrary.0930c9be', ` · ${result.warnings.length} 个警告`, { p0: result.warnings.length }) : '') : ''
    return <Section variant="plain" collapsible defaultOpen={false} title={t('regexLibrary.2d0d3fe9', '试运行')}
      description={t('regexLibrary.7eb8b781', '只跑当前这一条，按') + (options.isMarkdown ? t('regexLibrary.f33b7f1f', '显示层') : t('regexLibrary.1a044a3f', '上下文层'))}>
      <Stack gap={8}>
        {previewControls(state, options, patch => m.patchTest(key, patch))}
        <Textarea autoSize rows={4} value={state.input ?? sample} spellCheck={false} disabled={busy} aria-label={t('regexLibrary.54dcc3b7', '试运行文本')} onChange={event => m.patchTest(key, { input: event.target.value })} />
        <Inline gap={8}>{btn(t('common.0c3acd44', '运行'), () => { void m.runPreview([script], state, options, (result: Entry) => m.setTests((current: Entry) => ({ ...current, [key]: { ...state, result } }))) })}<Text variant="caption" tone="secondary">{meta}</Text></Inline>
        {diagnostics(result)}
        {result ? <Textarea data-regex-result="" aria-label={t('regexLibrary.previewResult', '试运行结果')} autoSize readOnly rows={2} spellCheck={false} value={result.text || emptyText} /> : null}
        {result?.warnings?.length ? <Alert tone="warning">{result.warnings.join('\n')}</Alert> : null}
      </Stack>
    </Section>
  }

  function chainPanel() {
    if (!chainOpen) return null
    const options = m.regexPreviewOptions(chainTest)
    const patch = (changes: Entry) => { m.setChainTest((current: Entry) => ({ ...current, ...changes })); m.setChainResult(null) }
    const result = chainResult?.result
    return (
      <Card padding="sm" role="group" aria-label={t('regexLibrary.5d2ba240', '全链路试运行')}>
        <Stack gap={8}>
          <Inline justify="between" align="center" gap={8}>
            <Inline gap={8} align="center">
              <Text variant="bodyStrong">{t('regexLibrary.5d2ba240', '全链路试运行')}</Text>
              <Text variant="caption" tone="tertiary">{t('regexLibrary.4849fff7', '全局 → 预设 → 人物卡')}</Text>
            </Inline>
            <IconButton name="close" size="sm" label={t('common.4d0b4688', '关闭')} onClick={() => m.setChainOpen(false)} />
          </Inline>
          {previewControls(chainTest, options, patch)}
          <Textarea autoSize rows={4} value={chainTest.input ?? sample} spellCheck={false} disabled={busy} aria-label={t('regexLibrary.789960fa', '全链路试运行文本')} onChange={event => patch({ input: event.target.value })} />
          <Inline gap={8} align="center">
            <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => {
              const items = m.enabledScripts()
              void m.runPreview(items.map((item: Entry) => m.regexEntryScript(item.entry)), chainTest, options, (result: Entry) => m.setChainResult({ result, items }))
            }}>{t('common.0c3acd44', '运行')}</Button>
            {result ? <Text variant="caption" tone="secondary">{result.applied.length + t('regexLibrary.6ed75c34', ' 条命中') + (result.warnings.length ? t('regexLibrary.0930c9be', ` · ${result.warnings.length} 个警告`, { p0: result.warnings.length }) : '')}</Text> : null}
          </Inline>
          {diagnostics(result)}
          {result?.applied.map((applied: Entry) => {
            const item = chainResult.items[applied.index]
            return item ? <Inline key={applied.index} gap={8} align="center"><Text variant="caption">{m.regexSourceLabel(item.source) + ' · ' + item.entry.name}</Text><Badge size="sm">{t('regexLibrary.2916bae4', `${applied.matches} 处`, { p0: applied.matches })}</Badge></Inline> : null
          })}
          {result ? <Textarea data-regex-result="" aria-label={t('regexLibrary.previewResult', '试运行结果')} autoSize readOnly rows={2} spellCheck={false} value={result.text || emptyText} /> : null}
          {result?.warnings?.length ? <Alert tone="warning">{result.warnings.join('\n')}</Alert> : null}
        </Stack>
      </Card>
    )
  }

  function rowMeta(source: string, entry: Entry, draft: Entry | null) {
    const item = draft || entry
    const min = draft ? draft.minText : item.minDepth
    const max = draft ? draft.maxText : item.maxDepth
    const hasMin = min !== null && min !== undefined && String(min).trim() !== ''
    const hasMax = max !== null && max !== undefined && String(max).trim() !== ''
    const parts = [m.regexPlacementText(item), m.regexLayerText(item)]
    if (item.runOnEdit) parts.push(t('common.25ecd07a', '编辑时运行'))
    if (hasMin || hasMax) parts.push(t('regexLibrary.53735258', `深度 ${hasMin ? min : '0'}–${hasMax ? max : '∞'}`, { p0: hasMin ? String(min) : '0', p1: hasMax ? String(max) : '∞' }))
    const isOverridden = source !== 'global' && entry.overridden
    const isSourceOff = source !== 'global' && entry.sourceEnabled !== entry.enabled && !entry.overridden
    const isDirty = source === 'global' && draft && m.regexDraftSignature(draft) !== m.regexDraftSignature(m.regexDraftFromEntry(entry))
    return (
      <Inline gap={8} align="center" wrap>
        <Text variant="caption" tone="tertiary">{parts.join(' · ')}</Text>
        {isOverridden ? <Badge size="sm" tone="accent">{t('regexLibrary.27b34c12', '本局覆盖')}</Badge> : null}
        {isSourceOff ? <Badge size="sm">{t('regexLibrary.9c4ae53c', '来源已停用')}</Badge> : null}
        {isDirty ? <Badge size="sm" tone="warning">{t('regexLibrary.4123f1fa', '未保存')}</Badge> : null}
      </Inline>
    )
  }

  function globalEditor(entry: Entry | null, draft: Entry) {
    if (!draft) return null
    const patch = (changes: Entry) => m.patchDraft(entry, changes)
    const dirty = entry ? m.regexDraftSignature(draft) !== m.regexDraftSignature(m.regexDraftFromEntry(entry)) : true
    return <Stack gap={12} data-regex-editor="">
      {field(t('common.1be7ae4f', '名称'), <CommitInput trim={false} label={t('common.1be7ae4f', '名称')} value={draft.name} maxLength={120} disabled={busy} onCommit={name => patch({ name })} />)}
      {field(t('common.c23292c1', '查找正则'), <Textarea autoSize rows={3} value={draft.findRegex} spellCheck={false} disabled={busy} aria-label={t('common.c23292c1', '查找正则')} onChange={event => patch({ findRegex: event.target.value })} />, t('regexLibrary.93bf5a4b', 'SillyTavern 格式，支持 /pattern/flags。'))}
      {formError ? <Alert tone="error" role="alert">{formError}</Alert> : null}
      {field(t('common.f56aff4f', '替换内容'), <Textarea autoSize rows={2} value={draft.replaceString} spellCheck={false} disabled={busy} aria-label={t('common.f56aff4f', '替换内容')} onChange={event => patch({ replaceString: event.target.value })} />, t('regexLibrary.9c0b95c5', '可用 $1、$<name>、{{match}}，留空表示删除。'))}
      {fieldGroup(t('regexLibrary.71b9f90d', '作用位置'), <Inline gap={8}>{placementList.map(item => <Checkbox key={item.id} label={item.label} checked={(draft.placement || []).map(Number).includes(item.id)} disabled={busy} onCheckedChange={on => {
        const values = (draft.placement || []).map(Number).filter((id: number) => id !== item.id)
        if (on) values.push(item.id)
        values.sort((a: number, b: number) => a - b)
        patch({ placement: values })
      }} />)}</Inline>, t('regexLibrary.7dee5fb7', '通常只需要「AI 输出」；不选任何位置时这条规则不会运行。'))}
      {fieldGroup(t('regexLibrary.5bfbe824', '作用层'), <Stack gap={8}>
        <Checkbox label={<><b>{t('regexLibrary.c223013e', '仅显示层')}</b>{t('regexLibrary.40720b14', ' 只改玩家看到的正文')}</>} checked={draft.markdownOnly === true} disabled={busy} onCheckedChange={on => patch({ markdownOnly: on })} />
        <Checkbox label={<><b>{t('regexLibrary.bbc1d0f2', '仅上下文层')}</b>{t('regexLibrary.15ed137a', ' 只改发给模型的历史')}</>} checked={draft.promptOnly === true} disabled={busy} onCheckedChange={on => patch({ promptOnly: on })} />
        <Text variant="caption" tone="tertiary">{t('regexLibrary.d5365270', '两个都不勾＝永久替换（显示和上下文都改）；两个都勾＝两层分别替换，原始输出仍留档。')}</Text>
      </Stack>)}
      <Section variant="plain" collapsible defaultOpen={false} title={t('regexLibrary.378a5408', '高级选项')} description={t('regexLibrary.88e28d8a', '深度、修剪、编辑时运行')}>
        <Stack gap={8}>
          <Checkbox label={t('regexLibrary.980a9086', '编辑消息时也运行')} checked={draft.runOnEdit === true} disabled={busy} onCheckedChange={on => patch({ runOnEdit: on })} />
          {fieldGroup(t('regexLibrary.5a8d2173', '深度范围'), <Inline gap={8}>
            <CommitInput number optional label={t('regexLibrary.3566649c', '最小深度')} value={draft.minText} placeholder={t('regexLibrary.31793b67', '最小')} disabled={busy} onCommit={value => patch({ minText: value === null ? '' : String(value) })} />
            <Text>{t('regexLibrary.792bbe6e', '到')}</Text>
            <CommitInput number optional label={t('regexLibrary.2044399d', '最大深度')} value={draft.maxText} placeholder={t('regexLibrary.ed690ebb', '最大')} disabled={busy} onCommit={value => patch({ maxText: value === null ? '' : String(value) })} />
          </Inline>, t('regexLibrary.eba62e98', '0 = 最新一条，留空不限。'))}
          {field(t('regexLibrary.8df5d464', '修剪字符串'), <CommitInput trim={false} label={t('regexLibrary.8df5d464', '修剪字符串')} value={draft.trimText} placeholder={t('regexLibrary.ae32efcd', '例如：\\n, 　')} disabled={busy} onCommit={trimText => patch({ trimText })} />, t('regexLibrary.bfa6cff4', '逗号分隔；从捕获内容里去掉。'))}
        </Stack>
      </Section>
      {testPanel('global', entry, draft)}
      <Toolbar wrap>
        {entry ? btn(t('common.3755f56f', '删除'), () => { void m.removeEntry(entry) }, busy, true) : null}
        {entry ? btn(t('common.4edd1d00', '复制'), () => { void m.duplicateEntry(entry) }) : null}
        {entry ? btn(t('common.8a0c8397', '上移'), () => { void m.moveEntry(entry, -1) }, busy || data.global[0]?.key === entry.key) : null}
        {entry ? btn(t('common.05c46fa3', '下移'), () => { void m.moveEntry(entry, 1) }, busy || data.global[data.global.length - 1]?.key === entry.key) : null}
        <Text variant="caption" tone="secondary">{dirty ? t('regexLibrary.4123f1fa', '未保存') : ''}</Text>
        {btn(t('common.4d0b4688', '取消'), () => {
          if (entry) {
            m.setDrafts((current: Entry) => { const next = { ...current }; delete next[entry.key]; return next })
            m.setOpenKeys((current: Set<string>) => { const next = new Set(current); next.delete(entry.key); return next })
          } else m.setNewDraft(null)
          m.setFormError('')
        })}
        <Button size="sm" variant="primary" disabled={busy || (!!entry && !dirty)} onClick={() => { void m.saveDraft(entry) }}>{t('common.fadf24db', '保存')}</Button>
      </Toolbar>
    </Stack>
  }

  function sourceEditor(source: string, entry: Entry) {
    const preset = source === 'preset'
    return <Stack gap={8} data-regex-editor="">
      <Text as="p" variant="caption" tone="secondary">{t('regexLibrary.16593aa8', '来自') + (preset ? t('common.5b12ab5c', '本局预设') : t('regexLibrary.c1bcdf70', '本局人物卡')) + t('regexLibrary.5d498e3c', '，这里的开关只影响本局，不改写') + (preset ? t('regexLibrary.3eed30b3', '预设文件') : t('regexLibrary.ff3759b2', '人物卡文件')) + '。'}</Text>
      {field(t('common.c23292c1', '查找正则'), <Text as="div" variant="code" preserveLines>{entry.findRegex || emptyText}</Text>)}
      {field(t('common.f56aff4f', '替换内容'), <Text as="div" variant="code" preserveLines>{entry.replaceString || emptyText}</Text>)}
      <Stack gap={4}>
        <Text variant="caption" tone="secondary">{t('regexLibrary.bfe85c14', '作用位置：' + m.regexPlacementText(entry), { p0: m.regexPlacementText(entry) })}</Text>
        <Text variant="caption" tone="secondary">{t('regexLibrary.fa526c0c', '作用层：') + m.regexLayerText(entry) + (entry.runOnEdit ? t('regexLibrary.79907e14', ' · 编辑时运行') : '')}</Text>
        <Text variant="caption" tone="secondary">{t('regexLibrary.b3599831', `深度：${entry.minDepth ?? '0'}–${entry.maxDepth ?? '∞'}`, { p0: entry.minDepth ?? '0', p1: entry.maxDepth ?? '∞' })}</Text>
        <Text variant="caption" tone="secondary">{t('regexLibrary.64b3b59a', '来源：') + (entry.sourceEnabled ? t('common.d4e9ca3d', '启用') : t('common.d989e551', '停用')) + t('regexLibrary.f10860ba', ' · 本局：') + (entry.enabled ? t('common.d4e9ca3d', '启用') : t('common.d989e551', '停用'))}</Text>
      </Stack>
      <Toolbar wrap>
        {btn(t('regexLibrary.58ffaefa', '复制到全局'), () => { void m.copyToGlobal(entry) })}
        {entry.overridden ? btn(t('regexLibrary.51fd91ca', '恢复跟随来源'), () => { void m.setOverride(source, entry, null) }) : null}
        <Text variant="caption" tone="secondary">{entry.overridden ? t('regexLibrary.fc4d086a', '本局覆盖已生效') : ''}</Text>
      </Toolbar>
      {testPanel(source, entry, null)}
    </Stack>
  }

  function row(source: string, entry: Entry) {
    const open = openKeys.has(entry.key)
    const draft = source === 'global' ? drafts[entry.key] : null
    const current = draft || entry
    const title = current.name || unnamed
    const patternSummary = `${current.findRegex || emptyText} → ${current.replaceString || t('regexLibrary.de7b5462', '（删除匹配）')}`
    const item = (
      <ListItem
        as="div"
        aria-expanded={open}
        selected={open || m.isSelected(source, entry.key)}
        title={title}
        description={<Text as="code" variant="caption" tone="secondary" truncate>{patternSummary}</Text>}
        meta={rowMeta(source, entry, draft)}
        onClick={() => m.toggleOpen(entry)}
      >
        <Switch
          checked={!!entry.enabled}
          disabled={busy}
          aria-label={entry.name + (entry.enabled ? t('regexLibrary.ad4fb17e', ' 已启用') : t('regexLibrary.afda8867', ' 已停用'))}
          onCheckedChange={() => { if (source === 'global') void m.toggleGlobal(entry); else void m.setOverride(source, entry, !entry.enabled) }}
        />
      </ListItem>
    )
    return (
      <ListRow key={source + ':' + entry.key}>
        {selectionMode ? (
          <Inline gap={8} align="center" wrap={false}>
            <Checkbox
              checked={m.isSelected(source, entry.key)}
              disabled={busy}
              aria-label={t('regexLibrary.63b2603c', '选择 ') + (entry.name || unnamed)}
              onCheckedChange={() => m.toggleSelected(source, entry.key)}
            />
            <Stack grow>{item}</Stack>
          </Inline>
        ) : item}
        {open ? (
          <Card padding="sm">{source === 'global' ? globalEditor(entry, draft) : sourceEditor(source, entry)}</Card>
        ) : null}
      </ListRow>
    )
  }

  function renderNewDraftCard() {
    if (!newDraft) return null
    return (
      <Card padding="sm">
        <Stack gap={8}>
          <Inline justify="between" align="center" gap={8}>
            <Inline gap={8} align="center">
              <Text variant="bodyStrong">{t('regexLibrary.8a7eb1ff', '新建正则')}</Text>
              <Badge size="sm" tone="warning">{t('regexLibrary.4123f1fa', '未保存')}</Badge>
            </Inline>
            <IconButton name="close" size="sm" label={t('common.4d0b4688', '取消')} onClick={() => { m.setNewDraft(null); m.setFormError('') }} />
          </Inline>
          {globalEditor(null, newDraft)}
        </Stack>
      </Card>
    )
  }

  const actions = (
    <Inline gap={4} align="center">
      <IconButton name="refresh" size="sm" label={t('common.38108eaa', '刷新')} disabled={busy} onClick={() => { void m.load() }} />
      <IconButton name="upload" size="sm" label={t('common.60e2bcad', '导入')} disabled={busy} onClick={() => importInput.current?.click()} />
      <IconButton name="download" size="sm" label={t('common.18889679', '导出')} disabled={busy} onClick={m.exportAll} />
      <Button size="sm" variant="primary" disabled={busy || !!newDraft} onClick={m.startNew}>
        {t('common.0cda8d1c', '新建')}
      </Button>
    </Inline>
  )

  if (data === null) return <TavernUiRoot>
    <PanelPage>
      <PanelHeader title={heading} help={helpContent} helpLabel={t('regexLibrary.helpLabel', '正则库说明')} />
      {error ? <Alert tone="error" role="alert">{error}</Alert> : <Inline gap={8} align="center"><Spinner /><Text variant="caption" tone="secondary">{t('regexLibrary.5df5baed', '正在读取正则…')}</Text></Inline>}
    </PanelPage>
  </TavernUiRoot>

  const scopes = playMode ? ['all', 'global', 'preset', 'card'] : ['all', 'global']
  const scopeLabels: Record<string, string> = {
    all: t('common.778fc8f9', '全部'),
    global: t('common.a5644f4b', '全局'),
    preset: t('common.9a0158b4', '预设'),
    card: t('common.c2daf946', '人物卡'),
  }
  const stateLabels: Record<string, string> = {
    all: t('common.778fc8f9', '全部'),
    enabled: t('common.25d28431', '已启用'),
    disabled: t('common.6c7dcbb7', '已停用'),
  }

  const candidateSources = playMode
    ? (filter === 'all' ? ['global', 'preset', 'card'] : [filter])
    : ['global']

  const groups = candidateSources.map((source) => {
    const isGlobal = source === 'global'
    const groupData = isGlobal ? null : data[source]
    const all: Entry[] = isGlobal ? data.global || [] : groupData?.scripts || []
    const entries = all.filter(m.matches)
    const label = isGlobal
      ? t('regexLibrary.ae73b717', '全局正则')
      : source === 'preset'
        ? t('common.9a0158b4', '预设')
        : t('common.c2daf946', '人物卡')
    const title = groupData ? `${label} · ${groupData.name}` : label
    const pathTip = isGlobal
      ? t('regexLibrary.d422e415', '所有存档生效 · 最先执行 · tavern-extension-settings.json › regex')
      : groupData
        ? `${source === 'preset' ? t('regexLibrary.1b6e546c', '本局预设快照') : t('regexLibrary.c1bcdf70', '本局人物卡')} · ${groupData.path}`
        : ''
    const allEnabled = all.length > 0 && all.every((entry: Entry) => entry.enabled)
    const emptyReason = !groupData && !isGlobal
      ? (source === 'preset' ? t('regexLibrary.83d418eb', '本局没有载入预设，或预设没有正则。') : t('regexLibrary.76a7f410', '本局没有绑定人物卡，或人物卡没有正则。'))
      : query || stateFilter !== 'all'
        ? (isGlobal ? t('regexLibrary.e0444314', '没有匹配的全局正则。') : t('regexLibrary.92d9911b', '没有匹配的正则。'))
        : isGlobal
          ? t('regexLibrary.bb543c56', '暂无全局正则。点「新建」写一条，或从酒馆导入。')
          : t('regexLibrary.ad78e8a0', '这一层没有正则。')
    return { source, isGlobal, all, entries, title, pathTip, allEnabled, emptyReason }
  })

  // In "全部" view, omit empty groups so actual rules surface immediately instead of being pushed down by empty boxes.
  const shownGroups = filter === 'all'
    ? groups.filter((g) => g.entries.length > 0)
    : groups

  const hasActiveFilter = Boolean(query.trim()) || stateFilter !== 'all'
  const filterTriggerLabel = stateFilter === 'all'
    ? t('regexLibrary.e9e418eb', '按启用状态筛选')
    : `${t('common.62e951a6', '状态')}：${stateLabels[stateFilter]}`

  return <TavernUiRoot>
    <PanelPage>
      <PanelHeader title={heading} help={helpContent} helpLabel={t('regexLibrary.helpLabel', '正则库说明')}>
        {actions}
      </PanelHeader>
      <input type="file" ref={importInput} multiple accept=".json,application/json" hidden onChange={event => {
        const files = Array.from(event.target.files || [])
        event.target.value = ''
        if (files.length) void m.importFiles(files)
      }} />

      <Toolbar
        wrap={false}
        leading={
          <SearchInput
            label={t('regexLibrary.f2416ae7', '搜索正则')}
            placeholder={t('regexLibrary.89e701ef', '搜索名称、查找规则或替换内容')}
            value={query}
            onChange={event => m.setQuery(event.target.value)}
            onClear={() => m.setQuery('')}
          />
        }
        trailing={
          <>
            <Popover
              label={t('regexLibrary.e9e418eb', '按启用状态筛选')}
              open={filterOpen}
              onOpenChange={setFilterOpen}
              trigger={(trigger) => (
                <IconButton {...trigger} name="filter" variant={stateFilter !== 'all' ? 'soft' : 'ghost'} label={filterTriggerLabel} />
              )}
            >
              <Stack gap={4} role="menu" aria-label={t('regexLibrary.e9e418eb', '按启用状态筛选')}>
                {(['all', 'enabled', 'disabled'] as const).map((state) => (
                  <Button
                    key={state}
                    size="sm"
                    variant={stateFilter === state ? 'soft' : 'ghost'}
                    role="menuitemradio"
                    aria-checked={stateFilter === state}
                    onClick={() => { m.setStateFilter(state); setFilterOpen(false) }}
                  >
                    {stateLabels[state]} · {stateCounts[state]}
                  </Button>
                ))}
              </Stack>
            </Popover>
            <IconButton
              name="play"
              variant={chainOpen ? 'soft' : 'ghost'}
              aria-pressed={chainOpen}
              label={t('regexLibrary.5d2ba240', '全链路试运行')}
              onClick={() => m.setChainOpen(!chainOpen)}
            />
            <IconButton
              name="checklist"
              variant={selectionMode ? 'soft' : 'ghost'}
              aria-pressed={selectionMode}
              label={t('common.eae7c2c8', '批量操作')}
              onClick={() => {
                if (selectionMode) { m.clearSelected(); setSelecting(false) }
                else setSelecting(true)
              }}
            />
          </>
        }
      />

      {playMode ? (
        <Segmented
          fullWidth
          size="sm"
          aria-label={t('regexLibrary.scopeFilter', '按来源筛选')}
          value={filter}
          onValueChange={m.setFilter}
          options={scopes.map((scope) => ({
            value: scope,
            label: counts[scope] ? `${scopeLabels[scope]} ${counts[scope]}` : scopeLabels[scope],
          }))}
        />
      ) : null}

      {stateFilter !== 'all' ? (
        <Inline justify="between" align="center" gap={8}>
          <Text variant="caption" tone="secondary">
            {t('common.62e951a6', '状态')}：{stateLabels[stateFilter]}（{stateCounts[stateFilter]}）
          </Text>
          <Button size="sm" variant="ghost" onClick={() => m.setStateFilter('all')}>
            {t('inlineField.318ea18e', '清除筛选')}
          </Button>
        </Inline>
      ) : null}

      {selectionMode ? (
        <Stack>
          <SelectionBar count={selectedCount} clearLabel={t('common.eae7c2c8', '批量操作')}
            label={selectedCount > 0 ? t('common.898bc958', '已选 ' + selectedCount + ' 条', { p0: selectedCount }) : t('common.53e2db70', '未选择')}>
            <Stack gap={4}>
              <Inline gap={4}>
                {btn(t('regexLibrary.9543da0f', '全选当前'), m.selectAllVisible, busy || visibleEntries.length === 0, false, t('regexLibrary.efb99a1a', '选择当前筛选下的全部规则'))}
                {selectedCount > 0 && btn(t('common.7b15e5e8', '清除'), m.clearSelected)}
                <Button size="sm" variant="ghost" onClick={() => { m.clearSelected(); setSelecting(false) }}>
                  {t('common.f4d628be', '完成')}
                </Button>
              </Inline>
              {selectedCount > 0 ? <Inline gap={4}>
                {btn(t('common.d4e9ca3d', '启用'), () => { void m.bulkSetEnabled(true) })}
                {btn(t('common.d989e551', '停用'), () => { void m.bulkSetEnabled(false) })}
                {btn(t('common.18889679', '导出'), m.bulkExport)}
                {btn(t('common.3755f56f', '删除'), () => { void m.bulkDelete() }, busy, true, t('regexLibrary.4a766b0f', '只删除选中的全局正则；预设/人物卡规则来自来源文件'))}
              </Inline> : null}
            </Stack>
          </SelectionBar>
        </Stack>
      ) : null}

      {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
      {notice ? <Text variant="caption" tone="secondary" role="status">{notice}</Text> : null}

      {chainPanel()}
      {renderNewDraftCard()}

      {shownGroups.length > 0 ? (
        shownGroups.map((g) => (
          <Stack key={g.source} gap={4}>
            <Inline justify="between" align="center" gap={8} title={g.pathTip || undefined}>
              <Inline gap={8} align="center">
                <Text variant="captionStrong" tone="secondary">{g.title}</Text>
                <Text variant="caption" tone="tertiary" tabular>{g.entries.length}</Text>
              </Inline>
              {g.isGlobal && g.all.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const scripts = g.all.map((entry: Entry) => ({ ...m.regexEntryScript(entry), enabled: !g.allEnabled }))
                    void m.writeGlobal(scripts, g.allEnabled ? t('regexLibrary.fa1ebe39', '已停用全部全局正则。') : t('regexLibrary.cc3f1f94', '已启用全部全局正则。'))
                  }}
                >
                  {g.allEnabled ? t('regexLibrary.f721a819', '全部停用') : t('regexLibrary.6bc71e03', '全部启用')}
                </Button>
              ) : null}
            </Inline>
            {g.entries.length > 0 ? (
              <List aria-label={g.title}>{g.entries.map((entry: Entry) => row(g.source, entry))}</List>
            ) : !(g.isGlobal && newDraft) ? (
              <EmptyState
                compact
                title={g.emptyReason}
                action={g.isGlobal && !hasActiveFilter ? (
                  <Button size="sm" variant="primary" disabled={busy || !!newDraft} onClick={m.startNew}>
                    {t('common.0cda8d1c', '新建')}
                  </Button>
                ) : hasActiveFilter ? (
                  <Button size="sm" variant="ghost" onClick={() => { m.setQuery(''); m.setStateFilter('all') }}>
                    {t('inlineField.318ea18e', '清除筛选')}
                  </Button>
                ) : undefined}
              />
            ) : null}
          </Stack>
        ))
      ) : !newDraft ? (
        <EmptyState
          compact
          title={hasActiveFilter
            ? t('regexLibrary.92d9911b', '没有匹配的正则。')
            : t('regexLibrary.bb543c56', '暂无正则规则。点「新建」写一条，或从酒馆导入。')}
          action={hasActiveFilter ? (
            <Button size="sm" variant="ghost" onClick={() => { m.setQuery(''); m.setStateFilter('all') }}>
              {t('inlineField.318ea18e', '清除筛选')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" disabled={busy} onClick={m.startNew}>
              {t('common.0cda8d1c', '新建')}
            </Button>
          )}
        />
      ) : null}

      {!playMode ? (
        <Text as="p" variant="caption" tone="tertiary">
          {t('regexLibrary.5f9b7f4a', '打开一局游玩会话后，这里会显示本局预设与人物卡自带的正则。')}
        </Text>
      ) : null}
    </PanelPage>
  </TavernUiRoot>
}

export const RegexLibrary = { RegexLibraryTabUi }
