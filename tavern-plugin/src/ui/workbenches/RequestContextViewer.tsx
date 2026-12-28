import React from 'react'
import { Button } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, string | number>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const out = params ? fn(key, params) : fn(key)
    if (out !== undefined && out !== null) return String(out)
  }
  return fallback
}

export type ContextOverviewItem = {
  id: string
  title: string
  subtitle?: string
  bucket: string
  tokens: number
  index: number
  cacheKey?: string
  isFirstBreak?: boolean
  cacheStatus?: string
}

export type ContextOverviewBucket = {
  key: string
  label: string
  shortLabel: string
  tokens: number
}

export type ContextOverviewSummary = {
  health: string
  hasBackground?: boolean
  measured?: boolean
  usedTokens: number
  contextWindow?: number | null
  usedPercent: number | null
  freeTokens: number
  firstBreakKey?: string
  recentSeries?: unknown[]
  compactionThresholdPercent?: number
  buckets?: ContextOverviewBucket[]
  items?: ContextOverviewItem[]
  cache?: {
    measured?: boolean
    hasAlert?: boolean
    hitRate?: number
    readTokens?: number
    writeTokens?: number
    uncachedTokens?: number
  } | null
}

export type ContextOverviewCardUiProps = {
  summary: ContextOverviewSummary
  variant: 'full' | 'popover' | 'sheet'
  scope?: string
  modelName?: string
  healthLabel: string
  usedTokensText: string
  contextWindowText: string
  freeTokensText: string
  cacheHitText: string
  cacheReadText: string
  cacheWriteText: string
  cacheUncachedText: string
  turnStepLabel?: string
  activeBucket: string
  showAll: boolean
  topLimit: number
  sortedItems: ContextOverviewItem[]
  nonZeroBuckets: ContextOverviewBucket[]
  canCompact: boolean
  compacting?: boolean
  compactDisabled?: boolean
  compactionNotice?: string
  compactError?: string
  loading?: boolean
  mapViz: React.ReactNode
  sparkline?: React.ReactNode
  formatTokens: (tokens: number) => string
  onScopeChange?: (scope: string) => void
  onRefresh?: () => void
  onClose?: () => void
  onSelectSection?: (key: string, item?: ContextOverviewItem) => void
  onCompact?: () => void
  onOpenFull?: () => void
  onActiveBucketChange: (bucket: string) => void
  onToggleShowAll: () => void
  onRowHoverChange: (hover: { kind: 'item'; itemId: string; bucket: string } | null) => void
}

export function ContextOverviewCardUi(props: ContextOverviewCardUiProps) {
  const { summary, variant, sortedItems, nonZeroBuckets, topLimit, activeBucket, showAll } = props
  const shownItems = showAll ? sortedItems : sortedItems.slice(0, topLimit)
  const maxItemTokens = sortedItems.length ? Math.max(1, sortedItems[0].tokens) : 1
  const usedPctStr = summary.usedPercent !== null ? `${Math.round(summary.usedPercent * 10) / 10}%` : '—'

  return (
    <TavernUiRoot>
      <div className={`dsh-ctx-card is-${variant}`}>
        <div className="dsh-ctx-card-top">
          <div className="dsh-ctx-card-title-row">
            <span className="dsh-ctx-card-title">{t('requestContext.9a1fbe0b', '上下文窗口')}</span>
            <span className={`dsh-ctx-health is-${summary.health}`}>{props.healthLabel}</span>
            {variant === 'full' && summary.hasBackground && props.onScopeChange ? (
              <div className="dsh-ctx-scope-switch" role="group" aria-label={t('requestContext.5073bd7c', '作用域切换')}>
                <button
                  type="button"
                  className={`dsh-ctx-scope-btn${props.scope !== 'background' ? ' is-active' : ''}`}
                  onClick={() => props.onScopeChange?.('foreground')}
                >
                  {t('common.89408f6d', '前台')}
                </button>
                <button
                  type="button"
                  className={`dsh-ctx-scope-btn${props.scope === 'background' ? ' is-active' : ''}`}
                  onClick={() => props.onScopeChange?.('background')}
                >
                  {t('common.579e1d73', '后台')}
                </button>
              </div>
            ) : null}
          </div>
          <div className="dsh-ctx-card-actions">
            {props.modelName ? <span className="dsh-ctx-model-pill" title={props.modelName}>{props.modelName}</span> : null}
            {variant === 'full' && props.onRefresh ? (
              <button type="button" className="dsh-ctx-icon-btn" disabled={props.loading} onClick={props.onRefresh}>
                {props.loading ? t('common.f950213a', '读取中…') : t('common.38108eaa', '刷新')}
              </button>
            ) : null}
            {props.onClose ? (
              <button
                type="button"
                className="dsh-ctx-close-btn"
                aria-label={t('requestContext.190ce16a', '关闭上下文窗口')}
                onClick={props.onClose}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>

        <div className="dsh-ctx-kpi-grid">
          <div className="dsh-ctx-kpi">
            <div className="dsh-ctx-kpi-label">
              <span>{t('requestContext.902f71af', '已用上下文')}</span>
              <span className="dsh-ctx-measure-tag">
                {summary.measured ? t('requestContext.8669fc92', '实测') : t('requestContext.b73b8f52', '估算')}
              </span>
            </div>
            <div className="dsh-ctx-kpi-main">
              <strong className="dsh-ctx-kpi-value">{props.usedTokensText}</strong>
              <span className="dsh-ctx-kpi-cap">{summary.contextWindow ? ` / ${props.contextWindowText} token` : ' token'}</span>
            </div>
            <div className="dsh-ctx-kpi-sub">
              {summary.contextWindow
                ? t('requestContext.f3927878', `已用 ${usedPctStr} · 剩余 ${props.freeTokensText}`, { p0: usedPctStr, p1: props.freeTokensText })
                : t('requestContext.ba464827', '模型窗口上限未知')}
            </div>
          </div>

          <div className="dsh-ctx-kpi">
            <div className="dsh-ctx-kpi-label">
              <span>{t('requestContext.c684222f', '缓存命中率')}</span>
              {summary.cache?.hasAlert ? (
                <span className="dsh-ctx-cache-alert-dot">{t('common.1ef91bc9', '缓存中断')}</span>
              ) : null}
            </div>
            <div className="dsh-ctx-kpi-main">
              <strong className={`dsh-ctx-kpi-value${summary.cache?.hasAlert ? ' is-warn' : ''}`}>
                {props.cacheHitText}
              </strong>
              {summary.cache?.hasAlert && summary.firstBreakKey && props.onSelectSection ? (
                <button
                  type="button"
                  className="dsh-ctx-break-link"
                  onClick={() => props.onSelectSection?.(summary.firstBreakKey!)}
                >
                  {t('requestContext.d26b2d4e', '定位首处断层 ›')}
                </button>
              ) : null}
            </div>
            <div className="dsh-ctx-kpi-sub">
              {summary.cache?.measured
                ? t('requestContext.c7bd58fa', `读 ${props.cacheReadText} · 写 ${props.cacheWriteText} · 未命中 ${props.cacheUncachedText}`, {
                    p0: props.cacheReadText,
                    p1: props.cacheWriteText,
                    p2: props.cacheUncachedText,
                  })
                : t('requestContext.39b4ac50', '等待供应商缓存统计')}
            </div>
          </div>
        </div>

        {props.mapViz}

        {variant !== 'popover' && (props.sparkline || props.canCompact) ? (
          <div className="dsh-ctx-trend-row">
            {props.sparkline}
            {variant === 'full' && props.canCompact ? (
              <div className="dsh-ctx-compact-wrap">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={props.compacting || props.compactDisabled}
                  onClick={props.onCompact}
                >
                  {props.compacting ? t('common.29e5e0e4', '压缩中…') : t('requestContext.c9610111', '手动压缩上下文')}
                </Button>
                {props.compactionNotice ? <span className="dsh-ctx-compact-note">{props.compactionNotice}</span> : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="dsh-ctx-ranking">
          <div className="dsh-ctx-ranking-head">
            <span className="dsh-ctx-ranking-title">{t('requestContext.222ac682', '内容分布')}</span>
            {nonZeroBuckets.length > 1 ? (
              <div className="dsh-ctx-chips" role="group" aria-label={t('requestContext.e5fbdebe', '按语境桶筛选内容')}>
                <button
                  type="button"
                  className={`dsh-ctx-chip${!activeBucket ? ' is-active' : ''}`}
                  onClick={() => props.onActiveBucketChange('')}
                >
                  {t('common.778fc8f9', '全部')}
                </button>
                {nonZeroBuckets.map(b => (
                  <button
                    key={b.key}
                    type="button"
                    className={`dsh-ctx-chip${activeBucket === b.key ? ' is-active' : ''}`}
                    onClick={() => props.onActiveBucketChange(activeBucket === b.key ? '' : b.key)}
                  >
                    {variant === 'popover' ? b.shortLabel : b.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="dsh-ctx-rows">
            {shownItems.map(item => {
              const barPct = Math.max(3, Math.round((item.tokens / maxItemTokens) * 100))
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`dsh-ctx-row${item.isFirstBreak ? ' is-break' : ''}`}
                  onMouseEnter={variant === 'sheet' ? undefined : () => props.onRowHoverChange({ kind: 'item', itemId: item.id, bucket: item.bucket })}
                  onMouseLeave={variant === 'sheet' ? undefined : () => props.onRowHoverChange(null)}
                  onClick={() => item.cacheKey && props.onSelectSection && props.onSelectSection(item.cacheKey, item)}
                >
                  <span className={`dsh-ctx-dot is-bucket-${item.bucket}`} />
                  <span className="dsh-ctx-row-main">
                    <span className="dsh-ctx-row-title">{item.title}</span>
                    {item.subtitle ? <span className="dsh-ctx-row-sub">{item.subtitle}</span> : null}
                  </span>
                  {item.isFirstBreak ? (
                    <span className="dsh-ctx-row-badge is-break">{t('requestContext.b8e5e9c7', '首处差异')}</span>
                  ) : item.cacheStatus === 'appended' ? (
                    <span className="dsh-ctx-row-badge is-appended">{t('common.2cd9e6ce', '新增')}</span>
                  ) : null}
                  <span className="dsh-ctx-row-meter" aria-hidden="true">
                    <span className={`dsh-ctx-row-fill is-bucket-${item.bucket}`} style={{ width: `${barPct}%` }} />
                  </span>
                  <span className="dsh-ctx-row-val">{props.formatTokens(item.tokens)}</span>
                </button>
              )
            })}
          </div>

          {sortedItems.length > topLimit ? (
            <button type="button" className="dsh-ctx-show-all" onClick={props.onToggleShowAll}>
              {showAll
                ? t('requestContext.58a70b4b', '收起明细')
                : t('requestContext.738fc1a6', `显示全部 ${sortedItems.length} 项`, { p0: sortedItems.length })}
            </button>
          ) : null}
        </div>

        {variant === 'popover' && (props.compactError || props.compactionNotice || props.compacting) ? (
          <div
            className={`dsh-ctx-popover-feedback${props.compactError ? ' is-error' : props.compacting ? ' is-running' : ' is-ok'}`}
            role={props.compactError ? 'alert' : 'status'}
          >
            {props.compactError || (props.compacting ? (props.compactionNotice || t('playControls.ebc6b0d8', '正在压缩前后台上下文…')) : props.compactionNotice)}
          </div>
        ) : null}

        {variant === 'popover' ? (
          <div className="dsh-ctx-popover-footer">
            {props.canCompact ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={props.compacting || props.compactDisabled}
                onClick={props.onCompact}
              >
                {props.compacting ? t('common.29e5e0e4', '压缩中…') : t('common.14a84866', '压缩上下文')}
              </Button>
            ) : (
              <span className="dsh-ctx-footer-hint">{props.turnStepLabel || ''}</span>
            )}
            {props.onOpenFull ? (
              <Button type="button" size="sm" variant="primary" onClick={props.onOpenFull}>
                {t('requestContext.6c8cd4d1', '完整分析 ›')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </TavernUiRoot>
  )
}
