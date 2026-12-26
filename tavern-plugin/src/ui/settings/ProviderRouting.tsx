import React from 'react'
import { Alert, Badge, Button, Checkbox, Field, IconButton, Inline, Input, List, ListItem, ListRow, SearchInput, Section, Select, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'

type Rule = { only: string[]; allowFallbacks: boolean }
type Upstream = {
  provider: string; displayName: string; quantization?: string; supportsPromptCaching: boolean; available: boolean
  pricing?: { cacheReadInputPer1kTokens?: number; inputPer1kTokens?: number; outputPer1kTokens?: number }
  cacheReadRate: number | null; uptimePct: number | null; tps: number | null; ttftMs: number | null
}
type Model = {
  tr: (id: string, fallback: string, args?: Record<string, unknown>) => string
  expanded: boolean; setExpanded: (open: boolean) => void; configuredEntries: [string, Rule][]
  activeModel: string; activeEntry: Rule; selectedModel: string; customModel: string; optionIds: { id: string; label: string }[]
  selectModel: (key: string) => void; setCustomModel: (id: string) => void; clear: (id: string) => void
  busy: boolean; statusText: string; error: string; manualInput: string; setManualInput: (text: string) => void
  handleAddManual: () => void; handleRemoveOnly: (id: string) => void; handleToggleFallbacks: (enabled: boolean) => void
  isNanoGpt: boolean; nanoLoading: boolean; nanoError: string; nanoResult: unknown; nanoProviders: Upstream[]
  nanoFilter: string; setNanoFilter: (filter: string) => void; nanoCacheOnly: boolean; setNanoCacheOnly: (checked: boolean) => void
  handleFetchNanoGpt: () => void; filteredNanoProviders: Upstream[]; handleToggleUpstream: (id: string) => void
  formatPricePerMillion: (price?: number) => string
}
function Upstreams({ model: m }: { model: Model }) {
  const { tr, formatPricePerMillion: price } = m
  const filter = tr('providerRouting.filterPlaceholder', '按名称或量化过滤…')
  return <Stack gap={8}>
    <Inline>
      <Button size="sm" disabled={m.nanoLoading || !m.activeModel} onClick={m.handleFetchNanoGpt}>
        {m.nanoLoading ? tr('providerRouting.fetching', '正在拉取 NanoGPT 上游列表…') : tr('providerRouting.fetchNanoGpt', '拉取 NanoGPT 上游列表')}
      </Button>
      {!!m.nanoResult && <Badge>{tr('providerRouting.nanoCount', '共 {p0} 个上游', { p0: m.nanoProviders.length })}</Badge>}
    </Inline>
    {m.nanoError && <Alert tone="error" role="alert">{m.nanoError}</Alert>}
    {!!m.nanoResult && <>
      <SearchInput value={m.nanoFilter} label={filter} placeholder={filter} onChange={e => m.setNanoFilter(e.target.value)} onClear={() => m.setNanoFilter('')} />
      <Checkbox label={tr('providerRouting.cacheOnly', '仅看支持缓存')} checked={m.nanoCacheOnly} onCheckedChange={m.setNanoCacheOnly} />
      {!m.filteredNanoProviders.length && <Text tone="secondary">{tr('providerRouting.noMatchingUpstreams', '没有匹配的上游提供商')}</Text>}
      <List>{m.filteredNanoProviders.map(item => {
        const cache = price(item.pricing?.cacheReadInputPer1kTokens)
        const input = price(item.pricing?.inputPer1kTokens), output = price(item.pricing?.outputPer1kTokens)
        const metrics = [
          cache && tr('providerRouting.metricCachePrice', '缓存读 {p0}', { p0: cache }),
          input && output && tr('providerRouting.metricInOut', '输入/输出 {p0}/{p1}', { p0: input, p1: output }),
          item.cacheReadRate != null && tr('providerRouting.metricCacheRate', '命中 {p0}%', { p0: Math.round(item.cacheReadRate * 100) }),
          item.uptimePct != null && tr('providerRouting.metricUptime', '在线 {p0}%', { p0: item.uptimePct }),
          item.tps != null && Math.round(item.tps) + ' tok/s',
          item.ttftMs != null && 'TTFT ' + Math.round(item.ttftMs) + 'ms',
        ].filter(Boolean).join(' · ')
        return <ListRow key={item.provider}><Stack gap={4}>
          <Checkbox label={item.displayName || item.provider} checked={m.activeEntry.only.includes(item.provider)} disabled={m.busy} onCheckedChange={() => m.handleToggleUpstream(item.provider)} />
          <Inline gap={4}>
            <Text variant="caption">{item.provider}</Text>
            <Badge>{item.supportsPromptCaching ? tr('providerRouting.badgeCache', '支持缓存') : tr('providerRouting.badgeNoCache', '无缓存')}</Badge>
            {item.quantization && <Badge>{item.quantization}</Badge>}
            {!item.available && <Badge tone="warning">{tr('providerRouting.badgeUnavailable', '暂不可用')}</Badge>}
          </Inline>
          {metrics && <Text variant="caption" tone="secondary">{metrics}</Text>}
        </Stack></ListRow>
      })}</List>
    </>}
  </Stack>
}

export function ProviderRoutingUi(m: Model) {
  const { tr, activeEntry, configuredEntries, busy } = m
  const custom = tr('providerRouting.customModelOption', '手动输入模型 ID…')
  const onlyLabel = tr('providerRouting.onlyLabel', '固定上游提供商（only）')
  return <TavernUiRoot><Section variant="plain" collapsible open={m.expanded} onOpenChange={m.setExpanded}
    title={tr('providerRouting.title', '模型上游路由（固定提供商）')}
    helpLabel={tr('providerRouting.helpLabel', '模型上游路由说明')}
    help={tr('providerRouting.helpText', '为 NanoGPT、OpenRouter 等聚合渠道的指定模型固定上游提供商（请求体注入 provider.only 与 allow_fallbacks），有助于稳定 Prompt Cache 命中率。改完立即生效，不用点应用。')}
    badge={configuredEntries.length ? tr('providerRouting.configuredCount', '已固定 {p0} 个模型', { p0: configuredEntries.length }) : undefined}>
    <Stack>
      {configuredEntries.length > 0 && <List>{configuredEntries.map(([id, rule]) =>
        <ListRow key={id}><ListItem as="div" title={id} selected={id === m.activeModel} onClick={() => m.selectModel(id)}
          description={rule.only.join(', ') + ' · ' + (rule.allowFallbacks ? tr('providerRouting.fallbackOn', '允许回退') : tr('providerRouting.fallbackOff', '严格固定'))}>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => m.clear(id)}>{tr('providerRouting.clear', '清除')}</Button>
        </ListItem></ListRow>)}</List>}
      <Field label={tr('providerRouting.modelLabel', '目标模型')}>
        <Select value={m.selectedModel || (m.optionIds.length ? '' : '__custom__')} disabled={busy} onValueChange={m.selectModel}
          options={[...m.optionIds.map(o => ({ value: o.id, label: o.label })), { value: '__custom__', label: custom }]} />
      </Field>
      {(m.selectedModel === '__custom__' || !m.optionIds.length) && <Input aria-label={custom} value={m.customModel} disabled={busy}
        placeholder={tr('providerRouting.customModelPlaceholder', '例如 google/gemma-4-31b-it')} onChange={e => {
          if (m.selectedModel !== '__custom__') m.selectModel('__custom__')
          m.setCustomModel(e.target.value)
        }} />}
      <Inline justify="between"><Text variant="bodyStrong">{onlyLabel}</Text>
        {activeEntry.only.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => m.clear(m.activeModel)}>{tr('providerRouting.clearAll', '清空')}</Button>}
      </Inline>
      {activeEntry.only.length ? <Inline>{activeEntry.only.map(id => <Inline key={id} gap={4}>
        <Text>{id}</Text><IconButton name="close" label={tr('providerRouting.removeUpstream', '移除 {p0}', { p0: id })} size="sm" disabled={busy} onClick={() => m.handleRemoveOnly(id)} />
      </Inline>)}</Inline> : <Text variant="caption" tone="secondary">{tr('providerRouting.emptyHint', '未配置固定上游；将按渠道默认策略自动路由。')}</Text>}
      <Inline wrap={false}><Stack grow><Input aria-label={onlyLabel} value={m.manualInput} disabled={busy || !m.activeModel}
        placeholder={tr('providerRouting.manualPlaceholder', '手动输入提供商 ID，逗号分隔（如 creekside, inferact）')}
        onChange={e => m.setManualInput(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); m.handleAddManual() }
        }} /></Stack>
        <Button disabled={busy || !m.activeModel || !m.manualInput.trim()} onClick={m.handleAddManual}>{tr('providerRouting.add', '添加')}</Button>
      </Inline>
      <Checkbox label={tr('providerRouting.allowFallbacks', '允许在指定上游不可用时回退到其他上游（allow_fallbacks）')}
        checked={activeEntry.allowFallbacks} disabled={busy || !activeEntry.only.length} onCheckedChange={m.handleToggleFallbacks} />
      {m.statusText && <Text role="status">{m.statusText}</Text>}
      {m.error && <Alert role="alert" tone="error">{m.error}</Alert>}
      {m.isNanoGpt && <Upstreams model={m} />}
    </Stack>
  </Section></TavernUiRoot>
}
