import React, { type ComponentProps, type ReactNode } from 'react'
import {
  Alert, Badge, Button, Checkbox, EmptyState, Field, IconButton, Inline, Input, PanelHeader,
  PanelPage, PanelSkeleton, SearchInput, Segmented, Select, SettingRow, Slider, Stack, Switch, Text, Textarea, Toolbar,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

function SessionPage({ children, ...props }: ComponentProps<typeof PanelPage>) {
  return <TavernUiRoot><PanelPage {...props}>{children}</PanelPage></TavernUiRoot>
}

function GraphBookTools(p: {
  global: boolean; count: number; bookScope: string; setBookScope: (value: string) => void
  entryFilter: string; setEntryFilter: (value: string) => void
  entryQuery: string; setEntryQuery: (value: string) => void
}) {
  const label = t('storyGraphPanel.161909ad', '搜索条目标题、关键词或正文…')
  const filters = [
    ['all', t('common.778fc8f9', '全部')], ['constant', t('common.08a4dc38', '常驻')],
    ['keyword', t('storyGraphPanel.cc1b21e8', '关键词')], ['initvar', '[initvar]'], ['mvu_update', '[mvu_update]'],
  ]
  return <Stack gap={8}>
    {!p.global && <Segmented fullWidth size="sm" value={p.bookScope} onValueChange={p.setBookScope}
      aria-label={t('storyGraphPanel.865e6a32', '世界书内容')} options={[
        { value: 'stage', label: t('storyGraphPanel.7b21af16', '本阶段世界书（' + p.count + '）', { p0: p.count }) },
        { value: 'effective', label: t('storyGraphPanel.17cb401a', '本阶段完整生效（全局 + 阶段）') },
      ]} />}
    <Toolbar wrap={false} leading={<SearchInput value={p.entryQuery} label={label} placeholder={label}
      onChange={event => p.setEntryQuery(event.target.value)} onClear={() => p.setEntryQuery('')} />}
      trailing={<Select aria-label={t('common.51543d15', '筛选条目')} value={p.entryFilter}
        options={filters.map(([value, label]) => ({ value, label }))} onValueChange={p.setEntryFilter} />} />
  </Stack>
}

function GraphStatus({ loading, error, openCard, refresh }: {
  loading: boolean; error: string; openCard: () => void; refresh: () => void
}) {
  const title = t('common.77141e85', '剧情图')
  return <SessionPage>
    <PanelHeader title={title}>
      <IconButton name="refresh" size="sm" label={t('common.38108eaa', '刷新')} onClick={refresh} disabled={loading} />
    </PanelHeader>
    {loading ? <PanelSkeleton label={t('storyGraphPanel.7c4e8dcf', '正在读取剧情图…')} />
      : error ? <Alert tone="error" role="alert">{error}</Alert>
      : <EmptyState title={t('storyGraphPanel.86c13fe4', '暂无剧情图人物卡')}
          description={t('storyGraphPanel.766b5f5a', '当前会话与人物卡库中还没有包含多阶段剧情图（x_dsh_story_graph）的卡片。导入支持剧情图的 .dshcard 后，这里将显示剧情图。')}
          action={<Button onClick={openCard}>{t('storyGraphPanel.8b4810c0', '前往人物卡库 ↗')}</Button>} />}
  </SessionPage>
}

function GraphHeader({ title, mode, summary, children }: { title: string; mode: string; summary: string; children: ReactNode }) {
  return <Stack gap={8}>
    <PanelHeader title={title}><Badge>{mode}</Badge></PanelHeader>
    <Text variant="caption" tone="secondary">{summary}</Text>
    <Inline gap={8}>{children}</Inline>
  </Stack>
}

function GalleryHeader(p: {
  count: number; ready: boolean; failed: boolean; busy: boolean; picking: boolean; selected: number
  refresh: () => void; begin: () => void; finish: () => void; toggleAll: () => void; remove: () => void
}) {
  return <>
    <PanelHeader title={t('common.7032f8c7', '画廊')}>
      <IconButton size="sm" name="refresh" label={t('common.38108eaa', '刷新')} disabled={p.busy} onClick={p.refresh} />
      {(p.picking || p.count > 0) && <Button size="sm" disabled={p.busy} onClick={p.picking ? p.finish : p.begin}>
        {p.picking ? t('common.33246f6a', '完成') : t('sceneImages.362aedce', '批量删除')}
      </Button>}
    </PanelHeader>
    <Text variant="caption" tone="secondary">{p.ready ? t('sceneImages.526fe979', '本局共 ' + p.count + ' 张，按轮次排列', { p0: p.count })
      : p.failed ? t('common.d9f607a2', '读取失败') : t('common.f950213a', '读取中…')}</Text>
    {p.picking && <Inline gap={8} justify="between">
      <Button size="sm" disabled={p.busy} onClick={p.toggleAll}>{p.selected === p.count ? t('common.78fe5b03', '取消全选') : t('common.3e44b2a9', '全选')}</Button>
      <Button size="sm" danger disabled={p.busy || !p.selected} onClick={p.remove}>{t('sceneImages.1a662166', '删除选中的 ' + p.selected + ' 张', { p0: p.selected })}</Button>
    </Inline>}
  </>
}

function ContextTools(p: {
  query: string; setQuery: (value: string) => void; available: boolean; copied: boolean; copy: () => void; download: () => void
}) {
  return <Stack gap={8}>
    <SearchInput label={t('requestContext.ab958d91', '搜索完整上下文')} placeholder={t('requestContext.0bb91121', '搜索提示词、来源（如世界书/预设/插件）、消息或工具…')}
      value={p.query} onChange={e => p.setQuery(e.target.value)} onClear={() => p.setQuery('')} />
    {p.available && <Inline gap={8} justify="end">
      <Button size="sm" onClick={p.copy}>{p.copied ? t('common.e381a576', '已复制') : t('requestContext.651cff29', '复制 JSON')}</Button>
      <Button size="sm" onClick={p.download}>{t('requestContext.e8d627e9', '下载 JSON')}</Button>
    </Inline>}
  </Stack>
}

function HistoryTools(p: {
  query: string; setQuery: (value: string) => void; checked: boolean; mixed: boolean; disabled: boolean
  toggle: () => void; children: ReactNode
}) {
  return <TavernUiRoot><Stack gap={8} padding={12}>
    <Toolbar wrap={false}
      leading={<SearchInput label={t('sidebar.11b93c0d', '搜索会话')} value={p.query} placeholder={t('sidebar.a89c91c2', '搜索对话')}
        onChange={event => p.setQuery(event.target.value)} onClear={() => p.setQuery('')} />}
      trailing={<Checkbox label={t('common.3e44b2a9', '全选')} aria-label={t('sidebar.d96a34b4', '全选筛选结果')}
        disabled={p.disabled} checked={p.checked} indeterminate={p.mixed} onCheckedChange={p.toggle} />} />
    <Inline gap={8} wrap>{p.children}</Inline>
  </Stack></TavernUiRoot>
}

type OpeningFieldProps = {
  field: { type: string; label: string; placeholder?: string; help?: string; min: number; max: number; step?: number
    locked?: boolean; maxLength?: number; multiline?: boolean }
  value: string | number | boolean; disabled: boolean; onChange: (value: string | number | boolean) => void
  options: { label: string; value: string | number }[]; budget?: { left: number }
}
function OpeningField({ field: f, value, disabled, onChange, options, budget }: OpeningFieldProps) {
  const label = f.label
  if (f.type === 'toggle') return <SettingRow title={label} description={f.help}>
    <Switch label={label} disabled={disabled} checked={!!value} onCheckedChange={onChange} />
  </SettingRow>
  const renderControl = () => {
    if (f.type === 'slider') {
      const current = Number(value ?? f.min)
      const limit = budget ? Math.min(f.max, current + Math.max(0, budget.left)) : f.max
      return <Slider label={label} value={current} min={f.min} max={f.max} showValue step={f.step || 1} disabled={disabled}
        onValueChange={next => onChange(Math.min(limit, next))} />
    }
    if (f.type === 'choice') {
      const choices = options.map((o, i) => ({ value: String(i), label: String(o.label) }))
      const choose = (key: string) => {
        const option = options[Number(key)]
        if (option) onChange(option.value)
      }
      const props = { 'aria-label': label, value: String(options.findIndex(o => o.value === value)), options: choices, disabled, onValueChange: choose }
      return choices.length <= 3 && choices.every(o => o.label.length <= 8) ? <Segmented {...props} /> : <Select {...props} />
    }
    const maxLength = f.maxLength || (f.type === 'name' ? 40 : 200)
    const text = String(value ?? '')
    const props = { 'aria-label': label, value: text, disabled: disabled || f.locked, maxLength,
      placeholder: f.placeholder || (f.type === 'name' ? t('common.5630b886', '你') : t('common.287a1d10', '未填写')),
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value) }
    return <Stack gap={4}>
      {f.multiline ? <Textarea rows={4} {...props} /> : <Input {...props} />}
      {!f.locked && text.length >= maxLength * 0.9 && <Text variant="caption" tone="secondary">{text.length} / {maxLength}</Text>}
    </Stack>
  }
  return <Field label={label} description={f.help}>{renderControl()}</Field>
}

export const SessionPanels = { SessionPage, GraphBookTools, GraphStatus, GraphHeader, GalleryHeader, ContextTools, HistoryTools, OpeningField }
