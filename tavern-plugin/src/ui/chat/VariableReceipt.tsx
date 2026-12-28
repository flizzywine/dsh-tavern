import React from 'react'
import { Alert, IconButton } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'
import { DamperReceiptSummaryUi, type DamperReceipt } from './NarrativeDamperStatus.tsx'

const t = (key: string, fallback: string, params?: Record<string, string | number>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const out = params ? fn(key, params) : fn(key)
    if (out !== undefined && out !== null) return String(out)
  }
  return fallback
}

const VARIABLE_HIDDEN_ROOTS = /^\/(?:delta_data|display_data|schema)(?:\/|$)/

export type VariableChange = {
  path?: string
  before?: unknown
  after?: unknown
  operation?: string
  origin?: 'added' | 'removed' | string
  hidden?: {
    mode?: string
    beforeTier?: string
    afterTier?: string
    crossed?: boolean
    direction?: string
    strength?: string
    text?: string
    after?: string
  } | null
}

export type VariableReceiptData = {
  status?: string
  summary?: string
  diagnosticId?: string
  changes?: VariableChange[]
  sideEffects?: VariableChange[]
  failures?: Array<{ path?: string; command?: string; message?: string }>
  missingRequiredTools?: string[]
  runtimeDiagnostics?: Array<{ level?: string; message?: string }>
  damper?: DamperReceipt['damper']
}

function variableMissing(): string {
  return t('variableReceipt.7e10add3', '（不存在）')
}

export function variableText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value === variableMissing() ? '' : value
  try { return JSON.stringify(value) } catch { return String(value) }
}

function variableSegments(path?: string): string[] {
  const segments = String(path || '').split('/').slice(1).map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
  if (segments[0] === 'stat_data') segments.shift()
  return segments.filter(segment => segment !== '')
}

function variableSegmentName(segment: string): string {
  return /^\d+$/.test(segment) ? '#' + (Number(segment) + 1) : segment
}

export function variableLabel(path?: string) {
  const segments = variableSegments(path)
  if (!segments.length) return { section: '', trail: [] as string[], key: t('variableReceipt.4643f06e', '全部变量') }
  let key = segments.pop() as string
  if (/^\d+$/.test(key) && segments.length) key = `${segments.pop()} #${Number(key) + 1}`
  const section = segments.length ? (segments.shift() as string) : ''
  return { section, trail: segments.map(variableSegmentName), key }
}

function variableTrail(trail: string[]): string {
  const shown = trail.length > 4 ? [trail[0], '…', ...trail.slice(-2)] : trail
  return shown.join(' › ')
}

export function variableParse(text: string): unknown {
  if (!/^\s*[\[{]/.test(text)) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function variableExpandable(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const items = Array.isArray(value) ? value : Object.values(value)
  return items.length > 0 && (!Array.isArray(value) || items.some(item => item && typeof item === 'object'))
}

function variableExpand(changes: VariableChange[]): VariableChange[] {
  const result: VariableChange[] = []
  function walk(path: string, value: unknown, origin: 'added' | 'removed', depth: number) {
    if (depth < 4 && variableExpandable(value)) {
      const entries = Array.isArray(value)
        ? value.map((item, index) => [String(index), item] as [string, unknown])
        : Object.entries(value as Record<string, unknown>)
      for (const [k, v] of entries) {
        walk(`${path}/${String(k).replace(/~/g, '~0').replace(/\//g, '~1')}`, v, origin, depth + 1)
      }
      return
    }
    const text = value !== null && typeof value === 'object' ? JSON.stringify(value) : variableText(value)
    result.push(origin === 'added' ? { path, before: '', after: text, origin } : { path, before: text, after: '', origin })
  }
  for (const change of changes) {
    const before = variableText(change?.before)
    const after = variableText(change?.after)
    const operation = String(change?.operation || '')
    const removed = operation === 'delete' || operation === 'remove' || (before !== '' && after === '')
    const value = removed ? variableParse(before) : before === '' ? variableParse(after) : null
    if (variableExpandable(value)) walk(String(change?.path || ''), value, removed ? 'removed' : 'added', 0)
    else result.push(change || {})
  }
  return result
}

type GroupRow = { id: number; key: string; path: string; change: VariableChange }
type TrailGroup = { trail: string[]; rows: GroupRow[]; mark?: string }
type SectionGroup = { name: string; groups: TrailGroup[]; byTrail: Map<string, TrailGroup>; mark?: string }

function variableGroups(changes: VariableChange[]): SectionGroup[] {
  const sections: SectionGroup[] = []
  const bySection = new Map<string, SectionGroup>()
  variableExpand(changes).forEach((change, index) => {
    const label = variableLabel(change?.path)
    let section = bySection.get(label.section)
    if (!section) {
      section = { name: label.section, groups: [], byTrail: new Map() }
      bySection.set(label.section, section)
      sections.push(section)
    }
    const trailKey = label.trail.join('\u0000')
    let group = section.byTrail.get(trailKey)
    if (!group) {
      group = { trail: label.trail, rows: [] }
      section.byTrail.set(trailKey, group)
      section.groups.push(group)
    }
    group.rows.push({ id: index, key: label.key, path: String(change?.path || '/'), change: change || {} })
  })
  const markOf = (rows: GroupRow[]) => {
    const origin = rows[0]?.change.origin
    return origin && rows.every(row => row.change.origin === origin) ? origin : ''
  }
  for (const section of sections) {
    for (const group of section.groups) group.mark = markOf(group.rows)
    section.mark = markOf(section.groups.flatMap(g => g.rows))
  }
  sections.sort((a, b) => (a.name ? 1 : 0) - (b.name ? 1 : 0))
  return sections
}

function variableNumber(text: string): number | null {
  return /^-?\d+(?:\.\d+)?$/.test(String(text).trim()) ? Number(text) : null
}

function renderVariableTree(value: unknown, depth: number): React.ReactNode {
  if (value === null || typeof value !== 'object') return variableText(value)
  const entries = Array.isArray(value)
    ? value.map((item, index) => [`#${index + 1}`, item] as [string, unknown])
    : Object.entries(value as Record<string, unknown>)
  if (!entries.length) return Array.isArray(value) ? t('variableReceipt.0b74aec2', '（空列表）') : t('common.c6db2737', '（空）')
  if (Array.isArray(value) && value.every(item => item === null || typeof item !== 'object')) {
    return value.map(variableText).join('、')
  }
  if (depth >= 4) return JSON.stringify(value)
  return (
    <dl className="fork-var-object">
      {entries.map(([k, v], index) => (
        <React.Fragment key={index}>
          <dt>{k}</dt>
          <dd>{renderVariableTree(v, depth + 1)}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

function renderVariableRich(text: string, className: string): React.ReactNode {
  let parsed: unknown = null
  if (/^\s*[\[{]/.test(text)) {
    try { parsed = JSON.parse(text) } catch { parsed = null }
  }
  if (!parsed || typeof parsed !== 'object') return <span className={className}>{text}</span>
  return <div className={`${className} fork-var-tree`}>{renderVariableTree(parsed, 0)}</div>
}

function VariableValue({ change }: { change: VariableChange }) {
  if (change?.hidden && typeof change.hidden === 'object') {
    const hidden = change.hidden
    if (hidden.mode === 'tiered') {
      if (!hidden.afterTier) {
        return (
          <div className="fork-var-value" data-kind="removed" data-hidden-mode="tiered">
            <span className="fork-var-old">{hidden.beforeTier || t('common.c6db2737', '（空）')}</span>
            <span className="fork-var-tag" data-mark="removed">{t('variableReceipt.4e5c4958', '已移除')}</span>
          </div>
        )
      }
      if (!hidden.beforeTier) {
        return (
          <div className="fork-var-value" data-kind="added" data-hidden-mode="tiered">
            <span className="fork-var-new">{hidden.afterTier}</span>
            <span className="fork-var-tag" data-mark="added">{t('common.2cd9e6ce', '新增')}</span>
          </div>
        )
      }
      if (hidden.crossed) {
        const arrowBadge = hidden.direction === 'up'
          ? (hidden.strength === 'major' ? '↑↑' : '↑')
          : hidden.direction === 'down'
            ? (hidden.strength === 'major' ? '↓↓' : '↓')
            : ''
        return (
          <div className="fork-var-value" data-kind="short" data-hidden-mode="tiered">
            <span className="fork-var-old">{hidden.beforeTier}</span>
            <span className="fork-var-arrow" aria-hidden="true">→</span>
            <span className="fork-var-new">{hidden.afterTier}</span>
            {arrowBadge ? <span className="fork-var-delta" data-sign={hidden.direction}>{arrowBadge}</span> : null}
          </div>
        )
      }
      const trendText = hidden.direction === 'up'
        ? (hidden.strength === 'major' ? t('variableReceipt.af52b446', '大幅上升 ↑↑') : t('variableReceipt.d226a3cf', '略有上升 ↑'))
        : hidden.direction === 'down'
          ? (hidden.strength === 'major' ? t('variableReceipt.6ec9b93e', '大幅下降 ↓↓') : t('variableReceipt.1706cb2e', '略有下降 ↓'))
          : ''
      return (
        <div className="fork-var-value" data-kind="short" data-hidden-mode="tiered">
          <span className="fork-var-new">{hidden.afterTier}</span>
          {trendText
            ? <span className="fork-var-delta" data-sign={hidden.direction}>{trendText}</span>
            : <span className="fork-var-tag" data-mark="masked">{t('variableReceipt.ab8eb95f', '已发生变化')}</span>}
        </div>
      )
    }
    return (
      <div className="fork-var-value" data-kind="short" data-hidden-mode={hidden.mode || 'masked'}>
        {hidden.direction
          ? <span className="fork-var-delta" data-sign={hidden.direction}>{String(hidden.text || '')}</span>
          : <span className="fork-var-tag" data-mark={hidden.after === '' ? 'removed' : 'masked'}>{String(hidden.text || t('variableReceipt.ab8eb95f', '已发生变化'))}</span>}
      </div>
    )
  }

  const before = variableText(change.before)
  const after = variableText(change.after)
  const operation = String(change.operation || '')
  if (change.origin === 'added') return <div className="fork-var-value" data-kind="plain">{renderVariableRich(after, 'fork-var-new')}</div>
  if (change.origin === 'removed') return <div className="fork-var-value" data-kind="plain"><span className="fork-var-old">{before}</span></div>

  const removed = operation === 'delete' || operation === 'remove' || (before !== '' && after === '')
  const added = !removed && (operation === 'insert' || operation === 'add' || before === '')
  if (removed) {
    return (
      <div className="fork-var-value" data-kind="removed">
        <span className="fork-var-old">{before || t('common.c6db2737', '（空）')}</span>
        <span className="fork-var-tag" data-mark="removed">
          {operation === 'delete' || operation === 'remove' ? t('common.fb5fe1e2', '已删除') : t('variableReceipt.f8a66770', '已清空')}
        </span>
      </div>
    )
  }
  if (added) {
    return (
      <div className="fork-var-value" data-kind="added">
        {renderVariableRich(after, 'fork-var-new')}
        <span className="fork-var-tag" data-mark="added">{t('common.2cd9e6ce', '新增')}</span>
      </div>
    )
  }
  const beforeNumber = variableNumber(before)
  const afterNumber = variableNumber(after)
  if (beforeNumber !== null && afterNumber !== null) {
    const delta = Math.round((afterNumber - beforeNumber) * 1000) / 1000
    return (
      <div className="fork-var-value" data-kind="number">
        <span className="fork-var-old">{before}</span>
        <span className="fork-var-arrow" aria-hidden="true">→</span>
        <span className="fork-var-new">{after}</span>
        {delta ? <span className="fork-var-delta" data-sign={delta > 0 ? 'up' : 'down'}>{(delta > 0 ? '+' : '−') + Math.abs(delta)}</span> : null}
      </div>
    )
  }
  const multiline = /\n/.test(before + after)
  if (!multiline && before.length + after.length <= 24) {
    return (
      <div className="fork-var-value" data-kind="short">
        <span className="fork-var-old">{before}</span>
        <span className="fork-var-arrow" aria-hidden="true">→</span>
        <span className="fork-var-new">{after}</span>
      </div>
    )
  }
  if (!multiline && before.length <= 32 && after.length <= 32) {
    return (
      <div className="fork-var-value" data-kind="stacked">
        <span className="fork-var-old">{before}</span>
        <span className="fork-var-new">{after}</span>
      </div>
    )
  }
  return (
    <div className="fork-var-value" data-kind="long">
      {renderVariableRich(after, 'fork-var-new')}
      <details className="fork-var-before">
        <summary>{t('variableReceipt.d1aa62c0', '之前')}</summary>
        {renderVariableRich(before, 'fork-var-old')}
      </details>
    </div>
  )
}

function VariableMark({ mark }: { mark?: string }) {
  if (!mark) return null
  return (
    <span className="fork-var-tag" data-mark={mark}>
      {mark === 'added' ? t('common.2cd9e6ce', '新增') : t('variableReceipt.4e5c4958', '已移除')}
    </span>
  )
}

function VariableGroups({ changes }: { changes: VariableChange[] }) {
  return (
    <>
      {variableGroups(changes).map((section, index) => (
        <section key={`section:${index}`} className="fork-var-group">
          {section.name ? (
            <h4 className="fork-var-group-name">
              {section.name}
              <VariableMark mark={section.groups.length === 1 && !section.groups[0].trail.length ? section.mark : ''} />
            </h4>
          ) : null}
          {section.groups.map((group, groupIndex) => (
            <div key={`group:${groupIndex}`} className="fork-var-sub" data-mark={group.mark || undefined}>
              {group.trail.length ? (
                <div className="fork-var-sub-name" title={group.trail.join(' › ')}>
                  {variableTrail(group.trail)}
                  <VariableMark mark={group.mark} />
                </div>
              ) : null}
              {group.rows.map(row => (
                <div key={row.id} className="fork-var-row" title={row.path}>
                  <div className="fork-var-key">{row.key}</div>
                  <VariableValue change={row.change} />
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </>
  )
}

export function VariableReceiptUi(props: {
  receipt: VariableReceiptData
  busy?: boolean
  summary?: { text: string; covered: Set<VariableChange> } | null
}) {
  const receipt = props.receipt || {}
  const changes = Array.isArray(receipt.changes) ? receipt.changes : []
  const summary = props.summary || null
  const covered = (change: VariableChange) => Boolean(summary?.covered?.has(change))
  const ordinary = summary ? changes.filter(change => !covered(change)) : changes
  const sideEffects = (Array.isArray(receipt.sideEffects) ? receipt.sideEffects : []).filter(
    change => !VARIABLE_HIDDEN_ROOTS.test(String(change?.path || '')),
  )
  const failures = Array.isArray(receipt.failures) ? receipt.failures : []
  const missingRequiredTools = Array.isArray(receipt.missingRequiredTools) ? receipt.missingRequiredTools.filter(Boolean) : []
  const status = ['pending', 'updated', 'partial', 'error', 'stale', 'interrupted', 'unchanged'].includes(String(receipt.status || ''))
    ? String(receipt.status)
    : 'unchanged'
  const notices: Record<string, string> = {
    pending: props.busy ? t('variableReceipt.2f8a7cbc', '正在结算本轮变量…') : t('variableReceipt.2d845389', '变量结算排队中，等待后台处理。'),
    interrupted: t('variableReceipt.28006f03', '变量结算被中断，本轮变量可能没有更新。'),
    partial: t('variableReceipt.17b155c9', `有 ${failures.length} 项变量没能写入，其余已更新。`, { p0: failures.length }),
    error: t('variableReceipt.22552881', '变量更新失败，本轮变量没有变化。'),
    stale: t('variableReceipt.a75644f0', '这次结算已过期，没有覆盖当前状态。'),
    unchanged: changes.length ? '' : t('variableReceipt.c1419328', '本轮没有需要更新的变量。'),
    updated: changes.length ? '' : t('variableReceipt.d9c63a5b', '变量已更新（旧记录没有明细）。'),
  }
  const runtime = (status === 'error' || status === 'partial') && Array.isArray(receipt.runtimeDiagnostics)
    ? receipt.runtimeDiagnostics.filter(item => item?.message && ['warn', 'error'].includes(String(item.level))).slice(-3)
    : []
  const noticeTone = status === 'error' ? 'error' : ['partial', 'stale', 'interrupted'].includes(status) ? 'warning' : 'info'

  return (
    <TavernUiRoot>
      <div className="fork-var-receipt" data-status={status}>
        {notices[status] ? (
          <Alert tone={noticeTone} className="fork-var-notice" data-status={status}>
            {notices[status]}
          </Alert>
        ) : null}
        {missingRequiredTools.length ? (
          <Alert tone="warning" className="fork-var-notice" data-status="partial">
            {`本轮有 ${missingRequiredTools.length} 个必交插件结算工具未提交：${missingRequiredTools.join('、')}`}
          </Alert>
        ) : null}
        {receipt.damper ? <DamperReceiptSummaryUi damper={receipt.damper} /> : null}
        {receipt.summary ? <p className="fork-var-reason">{String(receipt.summary)}</p> : null}
        {failures.length || runtime.length ? (
          <ul className="fork-var-failures">
            {failures.map((failure, index) => {
              const label = variableLabel(failure.path || failure.command)
              return (
                <li key={`failure:${index}`} title={String(failure.path || failure.command || '')}>
                  <strong>{[label.section, ...label.trail, label.key].filter(Boolean).join(' › ')}</strong>
                  {String(failure.message || t('common.5f76edc5', '未知错误'))}
                </li>
              )
            })}
            {runtime.map((item, index) => (
              <li key={`runtime:${index}`}>
                <strong>{t('variableReceipt.cef81543', '运行时')}</strong>
                {String(item.message)}
              </li>
            ))}
          </ul>
        ) : null}
        {summary ? <p className="fork-var-card-summary">{summary.text}</p> : null}
        {ordinary.length ? <VariableGroups changes={ordinary} /> : null}
        {summary ? (
          <details className="fork-var-side-effects">
            <summary>{t('variableReceipt.19b66825', '查看已摘要的变量变化')}</summary>
            <VariableGroups changes={changes.filter(covered)} />
          </details>
        ) : null}
        {sideEffects.length ? (
          <details className="fork-var-side-effects">
            <summary>{t('variableReceipt.b54c7958', `人物卡脚本联动 · ${sideEffects.length} 项`, { p0: sideEffects.length })}</summary>
            <VariableGroups changes={sideEffects} />
          </details>
        ) : null}
      </div>
    </TavernUiRoot>
  )
}

export function VariableRetryButtonUi(props: {
  status?: string
  busy?: boolean
  retrying?: boolean
  onClick: () => void
}) {
  const status = String(props.status || '')
  const label = props.busy
    ? t('common.87b143ef', '结算中…')
    : props.retrying
      ? t('common.1a8933af', '重试中…')
      : status === 'pending'
        ? t('common.fd7386ab', '重新投递结算')
        : ['error', 'stale', 'interrupted', 'partial'].includes(status)
          ? t('common.3534f0c5', '重试变量结算')
          : t('common.99ce49ca', '重新结算变量')
  const isBusy = Boolean(props.busy || props.retrying)
  return (
    <TavernUiRoot>
      <IconButton
        name="refresh"
        size="sm"
        variant="ghost"
        className="fork-var-retry"
        data-busy={isBusy ? 'true' : undefined}
        label={label}
        loading={isBusy}
        disabled={isBusy}
        onClick={props.onClick}
      />
    </TavernUiRoot>
  )
}
