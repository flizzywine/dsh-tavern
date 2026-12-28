import React from 'react'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, string | number>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const out = params ? fn(key, params) : fn(key)
    if (out !== undefined && out !== null) return String(out)
  }
  return fallback
}

export type DamperClampedItem = {
  path?: string
  hidden?: boolean
  dropped?: boolean
  requestedDelta?: number
  requestedAfter?: unknown
  before?: unknown
  after?: unknown
  clampedDelta?: number
}

export type DamperOutcome = {
  status?: string
  source?: string
  code?: string
  message?: string
  model?: string
  mode?: string
  judgeMode?: string
  rulingTier?: string
  deltaBudget?: string
  leverageScore?: number
  explicitSceneShift?: boolean
  clampMvuDelta?: boolean
  judgeTier?: string
  retriedSafetyFallback?: boolean
  safetyEscalated?: boolean
  latencyMs?: number
  godmodeThreshold?: number
  godmode?: number
  retcon?: number
  epistemic?: number
  plainState?: {
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
  } | null
}

export type DamperReceipt = {
  status?: string
  changes?: unknown[]
  damper?: {
    mode?: string
    deltaBudget?: string
    clampEnabled?: boolean
    clamped?: DamperClampedItem[]
  } | null
}

const PLAIN_AXES = [
  { key: 'intimacy_trust', labelKey: 'narrativeDamperStatus.b052c51d', fallback: '亲密信任', inverse: false },
  { key: 'psychological_guard', labelKey: 'narrativeDamperStatus.b3b6ea56', fallback: '心理防线', inverse: true },
  { key: 'arousal_or_tension', labelKey: 'narrativeDamperStatus.16446ffd', fallback: '情绪张力', inverse: false },
  { key: 'leverage_depth', labelKey: 'narrativeDamperStatus.60b55db9', fallback: '筹码深度', inverse: false },
] as const

export function damperBudgetLabel(deltaBudget?: string, mode?: string): string {
  const strict = mode === 'strict'
  if (deltaBudget === 'backfire') return t('narrativeDamperStatus.d6d8e403', '反弹收紧（正向禁涨）')
  if (deltaBudget === 'frozen') return t('narrativeDamperStatus.79b1fd14', '防线冻结（±1）')
  if (deltaBudget === 'breakthrough') {
    const p0 = strict ? '8' : '12'
    return t('narrativeDamperStatus.09dd288d', `阶段突破（±${p0}）`, { p0 })
  }
  const p0 = strict ? '3' : '5'
  return t('narrativeDamperStatus.eb166762', `渐进微调（±${p0}）`, { p0 })
}

export function damperSignedNumber(value: unknown): string {
  const num = Number(value)
  if (!Number.isFinite(num) || num === 0) return '0'
  return (num > 0 ? '+' : '−') + String(Math.abs(num))
}

export function damperPathLabel(rawPath?: string): string {
  const segments = String(rawPath || '')
    .split('/')
    .slice(1)
    .map(seg => seg.replace(/~1/g, '/').replace(/~0/g, '~'))
    .filter(Boolean)
  if (segments[0] === 'stat_data') segments.shift()
  if (!segments.length) return t('narrativeDamperStatus.c6c59035', '状态变量')
  if (segments.length <= 3) return segments.join(' › ')
  return [segments[0], '…', segments[segments.length - 2], segments[segments.length - 1]].join(' › ')
}

function damperTierTable(authorMode: boolean) {
  const base = {
    scene_shift: {
      tone: 'scene',
      short: t('narrativeDamperStatus.76482998', '场景放行'),
      title: t('narrativeDamperStatus.c5230f21', '显式场景转换放行'),
      showScore: false,
      desc: t('narrativeDamperStatus.11afff56', '识别到场景转换标记，放行镜头与时空切换，同时保留既有记忆与关系防线锚点。'),
    },
    strip_delusion: {
      tone: 'strip',
      short: t('narrativeDamperStatus.6861af35', '越权剥离'),
      title: t('narrativeDamperStatus.6861af35', '越权剥离'),
      showScore: false,
      desc: t('narrativeDamperStatus.599f9828', '检测到越权指定 NPC 反应、凭空捏造设定或使用场外天眼，已剥离自封结果，仅保留受控角色单方面言行并触发客观反制。'),
    },
    resist_pushback: {
      tone: 'resist',
      short: t('narrativeDamperStatus.4bd426a2', '防线受阻'),
      title: t('narrativeDamperStatus.4bd426a2', '防线受阻'),
      showScore: true,
      desc: t('narrativeDamperStatus.482a3ab4', '行动尺度超出当前关系与心理防线阈值且筹码铺垫不足，角色依人设表现错愕、回绝或收紧防备。'),
    },
    costly_advance: {
      tone: 'costly',
      short: t('narrativeDamperStatus.e560f326', '带代价推进'),
      title: t('narrativeDamperStatus.e560f326', '带代价推进'),
      showScore: true,
      desc: t('narrativeDamperStatus.0d1f93df', '冒险试探勉强奏效，但伴随相应代价（引发警惕怀疑、消耗把柄筹码或留下疏离隐患）。'),
    },
    conflicted_half_step: {
      tone: 'half',
      short: t('narrativeDamperStatus.cd0d6769', '半步拉扯'),
      title: t('narrativeDamperStatus.7ccb66d6', '有效筹码 · 半步拉扯'),
      showScore: true,
      desc: t('narrativeDamperStatus.4df0c7d6', '筹码或铺垫有效，允许实质推进半步，但受心理防线或羞耻约束，角色保留嘴硬、抗拒或身心拉扯感。'),
    },
    full_accept: {
      tone: 'accept',
      short: t('narrativeDamperStatus.6b299a39', '顺势成立'),
      title: t('narrativeDamperStatus.6b299a39', '顺势成立'),
      showScore: true,
      desc: t('narrativeDamperStatus.56de3ade', '行动尺度与当前关系、气氛及状态指标匹配，顺畅达成预期互动。'),
    },
    legacy_plain: {
      tone: 'accept',
      short: t('narrativeDamperStatus.34887318', '状态已记录'),
      title: t('narrativeDamperStatus.b3e85fb6', '四维惯性状态已记录'),
      showScore: false,
      desc: t('narrativeDamperStatus.63df54c6', '本轮已维护通用四维惯性锚点。'),
    },
  } as const
  if (!authorMode) return base
  return {
    ...base,
    strip_delusion: {
      tone: 'strip',
      short: t('narrativeDamperStatus.892853b5', '设定冲突'),
      title: t('narrativeDamperStatus.892853b5', '设定冲突'),
      showScore: false,
      desc: t('narrativeDamperStatus.aebcaff0', '新增内容与既有正史直接矛盾（吃书），未追认为既成事实；可改写为伏笔、传闻、误记，或显式改写既有段落并交代改动。'),
    },
    resist_pushback: {
      tone: 'resist',
      short: t('narrativeDamperStatus.510e7fca', '节奏失配'),
      title: t('narrativeDamperStatus.510e7fca', '节奏失配'),
      showScore: true,
      desc: t('narrativeDamperStatus.8c327ffd', '推进跨度超出当前情境承载，需要补写过渡与动机，而不是直接跳到结果。'),
    },
    costly_advance: {
      tone: 'costly',
      short: t('narrativeDamperStatus.e560f326', '带代价推进'),
      title: t('narrativeDamperStatus.e560f326', '带代价推进'),
      showScore: true,
      desc: t('narrativeDamperStatus.95244301', '推进成立，但须在正文里落下合理后效（时间、资源、关系裂痕、暴露风险或欠下的承诺）。'),
    },
    conflicted_half_step: {
      tone: 'half',
      short: t('narrativeDamperStatus.054ef0d0', '有效推进'),
      title: t('narrativeDamperStatus.d2e6241d', '铺垫成立 · 有效推进'),
      showScore: true,
      desc: t('narrativeDamperStatus.115ded5e', '铺垫成立，允许实质推进；转折须保留可追溯的动机与过程。'),
    },
    full_accept: {
      tone: 'accept',
      short: t('narrativeDamperStatus.6b299a39', '顺势成立'),
      title: t('narrativeDamperStatus.6b299a39', '顺势成立'),
      showScore: true,
      desc: t('narrativeDamperStatus.35d70f47', '与既有设定和当前状态自洽，按既定节奏自然延展。'),
    },
  } as const
}

function bypassCopyOf(code?: string): { short: string; title: string; hint?: string } | null {
  switch (code) {
    case 'DAMPER_NO_KEY':
      return {
        short: t('narrativeDamperStatus.8e5cdf84', '未配密钥'),
        title: t('narrativeDamperStatus.a0492a4b', '未生效 · 尚未配置 API Key'),
        hint: t('narrativeDamperStatus.4296eec4', '请前往「插件 › 叙事阻尼器」填写决策模型 API Key 并点击测试连接。本轮已自动静默放行，未阻塞正文生成。'),
      }
    case 'DAMPER_AUTH_ERROR':
      return {
        short: t('narrativeDamperStatus.f0733912', '密钥无效'),
        title: t('narrativeDamperStatus.d66bf46f', '未生效 · 密钥鉴权失败'),
        hint: t('narrativeDamperStatus.a40683a3', '当前配置的决策模型 API Key 无效或无权访问目标模型，请在「插件 › 叙事阻尼器」更换后测试连接。本轮已静默放行。'),
      }
    case 'DAMPER_ENDPOINT_ERROR':
      return {
        short: t('narrativeDamperStatus.e138b4bb', '决策接口错误'),
        title: t('narrativeDamperStatus.c5b707b2', '未生效 · 决策接口错误'),
      }
    case 'DAMPER_TIMEOUT':
      return {
        short: t('narrativeDamperStatus.e7413a81', '超时放行'),
        title: t('narrativeDamperStatus.bf72907a', '未生效 · 决策请求超时'),
        hint: t('narrativeDamperStatus.13c45d0a', '决策模型在超时上限内未返回结果，已自动静默放行以保证正文生成流畅。若网络较慢可在设置中调高超时上限。'),
      }
    case 'DAMPER_RATE_LIMIT':
      return {
        short: t('narrativeDamperStatus.6bf41297', '限流放行'),
        title: t('narrativeDamperStatus.61213d62', '未生效 · 触发速率限制'),
        hint: t('narrativeDamperStatus.5ae5824a', '决策模型接口返回 429 速率限制，本轮已自动静默放行。'),
      }
    case 'DAMPER_SAFETY_BLOCKED':
      return {
        short: t('narrativeDamperStatus.d8bc8e3f', '拦截放行'),
        title: t('narrativeDamperStatus.80223608', '未生效 · 送审内容被远端拦截'),
        hint: t('narrativeDamperStatus.d7ff76d6', '三级送审降级（全量脱敏 → 骨架 → 结构摘要）均被远端决策接口输入过滤拒绝，本轮已自动静默放行，主写作模型提示词不受影响。若长期出现可改用兼容端点或在「插件 › 叙事阻尼器」关闭 R18 送审脱敏后自查。'),
      }
    case 'DAMPER_INACTIVE':
      return {
        short: t('narrativeDamperStatus.596c3926', '地址未配'),
        title: t('narrativeDamperStatus.8c7d37cd', '未生效 · 接口地址无效'),
        hint: t('narrativeDamperStatus.ab887cc8', '自定义决策接口地址未配置或格式无效，本轮已静默放行。'),
      }
    default:
      return null
  }
}

export function damperMetaOf(outcome?: DamperOutcome | null) {
  if (!outcome || typeof outcome !== 'object') return null
  if (outcome.status === 'bypassed') {
    const copy = bypassCopyOf(outcome.code) || {
      short: t('narrativeDamperStatus.2ed178b6', '未生效'),
      title: t('narrativeDamperStatus.1bc271b1', '未生效 · ') + String(outcome.message || t('narrativeDamperStatus.84fe0f96', '决策请求失败')),
    }
    const msgPrefix = outcome.message ? `${String(outcome.message)}。` : ''
    return {
      bypassed: true,
      tone: 'bypassed',
      pillText: t('narrativeDamperStatus.41339540', `阻尼 · ${copy.short}`, { p0: copy.short }),
      title: copy.title,
      desc: copy.hint || t('narrativeDamperStatus.b8cf5bbe', `${msgPrefix}本轮已自动放行，正文照常生成。`, { p0: msgPrefix }),
      showMetrics: false,
    }
  }
  const table = damperTierTable(outcome.judgeMode === 'author') as Record<string, { tone: string; short: string; title: string; showScore: boolean; desc: string }>
  const key = outcome.explicitSceneShift === true ? 'scene_shift' : (outcome.rulingTier && table[outcome.rulingTier] ? outcome.rulingTier : 'full_accept')
  const tier = table[key]
  const score = Number(outcome.leverageScore)
  const scoreText = tier.showScore && Number.isFinite(score) ? ' ' + score.toFixed(1) : ''
  const judgePrefix = outcome.judgeMode === 'author' ? t('narrativeDamperStatus.11eb6bbb', '写作 · ') : ''
  return {
    bypassed: false,
    tone: tier.tone,
    pillText: t('narrativeDamperStatus.9abb2f61', `阻尼 · ${judgePrefix}${tier.short}${scoreText}`, { p0: judgePrefix, p1: tier.short, p2: scoreText }),
    title: (outcome.judgeMode === 'author' ? t('narrativeDamperStatus.f49136d3', '写作模式 · ') : '') + tier.title,
    desc: tier.desc,
    showMetrics: !outcome.explicitSceneShift && outcome.rulingTier !== 'legacy_plain',
  }
}

function damperProjectionTag(outcome?: DamperOutcome | null): string {
  if (!outcome || outcome.status === 'bypassed') return ''
  const tier = String(outcome.judgeTier || '')
  if (tier === 'skeleton') return t('narrativeDamperStatus.fa191e1f', '送审降级 · 骨架')
  if (tier === 'digest') return t('narrativeDamperStatus.9268ed6e', '送审降级 · 结构摘要')
  return outcome.retriedSafetyFallback ? t('narrativeDamperStatus.f27b1a0d', '骨架脱敏重试') : ''
}

export function TavernDamperClampedListUi({ items }: { items?: DamperClampedItem[] | null }) {
  const list = Array.isArray(items) ? items : []
  if (!list.length) return null
  return (
    <ul className="dsh-tavern-damper-clamped-list">
      {list.map((item, idx) => {
        const pathLabel = damperPathLabel(item.path)
        let detailText = ''
        if (item.hidden === true) {
          detailText = item.dropped
            ? t('narrativeDamperStatus.9485641a', '越界增长已拦截（数值隐藏）')
            : t('narrativeDamperStatus.8de11ecf', '跳变幅度已按配额截断（数值隐藏）')
        } else if (item.dropped === true) {
          const p0 = damperSignedNumber(item.requestedDelta)
          const p1 = item.requestedAfter !== undefined ? `（→ ${String(item.requestedAfter)}）` : ''
          const p2 = String(item.before ?? '')
          detailText = t('narrativeDamperStatus.e070cca5', `原提交 ${p0}${p1} → 已拦截，保持 ${p2}`, { p0, p1, p2 })
        } else {
          const p0 = String(item.before ?? '')
          const p1 = String(item.after ?? '')
          const p2 = damperSignedNumber(item.clampedDelta)
          const p3 = damperSignedNumber(item.requestedDelta)
          detailText = t('narrativeDamperStatus.68ca1f0d', `${p0} → ${p1}（${p2}，原提交 ${p3}）`, { p0, p1, p2, p3 })
        }
        return (
          <li key={`${String(item.path || '')}:${idx}`} className="dsh-tavern-damper-clamped-row" title={String(item.path || '')}>
            <span className="dsh-tavern-damper-clamped-key">{pathLabel}</span>
            <span className="dsh-tavern-damper-clamped-val" data-dropped={item.dropped === true ? 'true' : undefined}>
              {detailText}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function StoryFloorDamperPillUi(props: {
  outcome?: DamperOutcome | null
  receipt?: DamperReceipt | null
  expanded?: boolean
  onToggle?: () => void
}) {
  const meta = damperMetaOf(props.outcome)
  if (!meta) return null
  const clampedCount = Array.isArray(props.receipt?.damper?.clamped) ? props.receipt!.damper!.clamped!.length : 0
  const label = meta.pillText + (!meta.bypassed && clampedCount > 0 ? t('narrativeDamperStatus.ace641e5', ` · 钳制 ${clampedCount} 项`, { p0: String(clampedCount) }) : '')
  const tooltip = meta.title + (clampedCount > 0 ? t('narrativeDamperStatus.de135bef', ` · 已钳制 ${clampedCount} 项变量跳变`, { p0: String(clampedCount) }) : '') + t('narrativeDamperStatus.405fdf42', '（点击展开裁定详情）')
  return (
    <TavernUiRoot>
      <button
        type="button"
        className="dsh-tavern-damper-pill"
        data-tone={meta.tone}
        data-expanded={props.expanded ? 'true' : undefined}
        aria-expanded={Boolean(props.expanded)}
        title={tooltip}
        onClick={props.onToggle}
      >
        <span className="dsh-tavern-damper-dot" aria-hidden="true" />
        <span className="dsh-tavern-damper-pill-text">{label}</span>
      </button>
    </TavernUiRoot>
  )
}

export function StoryFloorDamperPanelUi(props: {
  outcome?: DamperOutcome | null
  receipt?: DamperReceipt | null
  hasMvu?: boolean
  streaming?: boolean
  mvuPending?: boolean
}) {
  const outcome = props.outcome
  const meta = damperMetaOf(outcome)
  if (!outcome || !meta) return null

  const modeLabel = outcome.mode === 'strict' ? t('narrativeDamperStatus.263245ab', '慢热严苛') : t('narrativeDamperStatus.aecebd76', '标准拉扯')
  const authorMode = outcome.judgeMode === 'author'
  const judgeLabel = authorMode ? t('narrativeDamperStatus.db9f6bf9', '写作模式') : t('narrativeDamperStatus.0ac31384', '角色扮演')
  const latencyText = outcome.source === 'cache'
    ? t('narrativeDamperStatus.c6d24f0a', '命中缓存')
    : outcome.source === 'scene-shift'
      ? t('narrativeDamperStatus.b46a7d7c', '标记直通')
      : (Number.isFinite(Number(outcome.latencyMs)) && Number(outcome.latencyMs) > 0 ? `${Math.round(Number(outcome.latencyMs))} ms` : '')

  if (meta.bypassed) {
    return (
      <TavernUiRoot>
        <section className="dsh-tavern-damper-panel" data-tone="bypassed" aria-label={t('narrativeDamperStatus.801305f6', '叙事阻尼器本轮状态')}>
          <div className="dsh-tavern-damper-panel-head">
            <strong className="dsh-tavern-damper-panel-title">
              {t('narrativeDamperStatus.c4842d83', `叙事阻尼器 · ${meta.title}`, { p0: meta.title })}
            </strong>
            <div className="dsh-tavern-damper-tags">
              {outcome.model ? <span className="dsh-tavern-damper-tag">{String(outcome.model)}</span> : null}
              {latencyText ? <span className="dsh-tavern-damper-tag">{latencyText}</span> : null}
            </div>
          </div>
          <p className="dsh-tavern-damper-desc">{meta.desc}</p>
        </section>
      </TavernUiRoot>
    )
  }

  const threshold = Number.isFinite(Number(outcome.godmodeThreshold)) ? Number(outcome.godmodeThreshold) : (outcome.mode === 'strict' ? 0.64 : 0.72)
  const score = Number.isFinite(Number(outcome.leverageScore)) ? Number(outcome.leverageScore) : 1
  const scorePct = Math.min(100, Math.max(0, Math.round((score / 3) * 100)))
  const riskItems = [
    { key: 'godmode', label: authorMode ? t('narrativeDamperStatus.da33542f', '角色失真') : t('narrativeDamperStatus.17608b21', '越权代笔'), value: Number(outcome.godmode) || 0 },
    { key: 'retcon', label: authorMode ? t('narrativeDamperStatus.892853b5', '设定冲突') : t('narrativeDamperStatus.e5d6e564', '无据篡改'), value: Number(outcome.retcon) || 0 },
    { key: 'epistemic', label: authorMode ? t('narrativeDamperStatus.56300060', '视角穿帮') : t('narrativeDamperStatus.c127288e', '场外天眼'), value: Number(outcome.epistemic) || 0 },
  ]

  const receipt = props.receipt || null
  const mvuActive = Boolean(receipt || props.hasMvu)
  const mvuStatus = receipt ? receipt.status : (props.streaming || props.mvuPending ? 'pending' : '')
  const damperReport = receipt?.damper || null
  const clampedList = Array.isArray(damperReport?.clamped) ? damperReport!.clamped! : []
  const plainState = outcome.plainState && outcome.plainState.after ? outcome.plainState : null
  const projectionTag = damperProjectionTag(outcome)

  let effectFooter: React.ReactNode = null
  if (mvuActive) {
    if (props.streaming) {
      effectFooter = <div className="dsh-tavern-damper-state-note">{t('narrativeDamperStatus.d6f31fca', '正文生成完成后将按本轮配额钳制后台 MVU 变量结算。')}</div>
    } else if (mvuStatus === 'pending') {
      effectFooter = <div className="dsh-tavern-damper-state-note">{t('narrativeDamperStatus.75dc3e06', '后台变量结算进行中，完成后将显示数值钳制结果…')}</div>
    } else if (outcome.clampMvuDelta === false || (damperReport && damperReport.clampEnabled === false)) {
      effectFooter = <div className="dsh-tavern-damper-state-note">{t('narrativeDamperStatus.4af5e960', '后台 MVU 数值涨跌钳制开关当前已关闭。')}</div>
    } else if (clampedList.length > 0) {
      effectFooter = (
        <div className="dsh-tavern-damper-clamped-box">
          <div className="dsh-tavern-damper-subhead">
            {t('narrativeDamperStatus.73281cad', `已硬性钳制 ${clampedList.length} 项超限数值变动`, { p0: String(clampedList.length) })}
          </div>
          <TavernDamperClampedListUi items={clampedList} />
        </div>
      )
    } else if (receipt && (receipt.status === 'updated' || receipt.status === 'unchanged')) {
      effectFooter = (
        <div className="dsh-tavern-damper-state-note">
          {Array.isArray(receipt.changes) && receipt.changes.length > 0
            ? t('narrativeDamperStatus.70fc1381', `本轮后台提交的 ${receipt.changes.length} 项变量变动均符合配额上限，未触发硬性截断。`, { p0: String(receipt.changes.length) })
            : t('narrativeDamperStatus.04579267', '本轮无核心数值跳变。')}
        </div>
      )
    }
  } else if (plainState) {
    const before = plainState.before || null
    const after = plainState.after || {}
    effectFooter = (
      <div className="dsh-tavern-damper-plain-box">
        <div className="dsh-tavern-damper-subhead">{t('narrativeDamperStatus.89caccac', '通用四维惯性状态演进')}</div>
        <div className="dsh-tavern-damper-plain-grid">
          {PLAIN_AXES.map(axis => {
            const cur = Number(after[axis.key])
            const prev = before && Number.isFinite(Number(before[axis.key])) ? Number(before[axis.key]) : null
            if (!Number.isFinite(cur)) return null
            const delta = prev === null ? 0 : cur - prev
            const signTone = delta === 0 ? 'flat' : ((axis.inverse ? delta < 0 : delta > 0) ? 'up' : 'down')
            return (
              <div key={axis.key} className="dsh-tavern-damper-plain-cell">
                <span className="dsh-tavern-damper-plain-label">{t(axis.labelKey, axis.fallback)}</span>
                <span className="dsh-tavern-damper-plain-val">
                  {prev !== null && prev !== cur ? `${prev} → ${cur}` : String(cur)}
                  {delta !== 0 ? (
                    <em className="dsh-tavern-damper-plain-delta" data-sign={signTone}>
                      {damperSignedNumber(delta)}
                    </em>
                  ) : null}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <TavernUiRoot>
      <section className="dsh-tavern-damper-panel" data-tone={meta.tone} aria-label={t('narrativeDamperStatus.fd4c4592', '叙事阻尼器裁定详情')}>
        <div className="dsh-tavern-damper-panel-head">
          <strong className="dsh-tavern-damper-panel-title">
            {t('narrativeDamperStatus.fba00ff5', `叙事阻尼裁定 · ${meta.title}`, { p0: meta.title })}
          </strong>
          <div className="dsh-tavern-damper-tags">
            {outcome.rulingTier !== 'legacy_plain' ? <span className="dsh-tavern-damper-tag">{judgeLabel}</span> : null}
            {outcome.rulingTier !== 'legacy_plain' ? <span className="dsh-tavern-damper-tag">{modeLabel}</span> : null}
            {outcome.deltaBudget ? (
              <span className="dsh-tavern-damper-tag" data-budget={outcome.deltaBudget}>
                {t('narrativeDamperStatus.1fc56ea9', `配额：${damperBudgetLabel(outcome.deltaBudget, outcome.mode)}`, { p0: damperBudgetLabel(outcome.deltaBudget, outcome.mode) })}
              </span>
            ) : null}
            {projectionTag ? <span className="dsh-tavern-damper-tag">{projectionTag}</span> : null}
            {outcome.safetyEscalated ? (
              <span className="dsh-tavern-damper-tag" data-safety="escalated">
                {t('narrativeDamperStatus.acbd443f', '输入过滤降级')}
              </span>
            ) : null}
            {latencyText ? <span className="dsh-tavern-damper-tag">{latencyText}</span> : null}
          </div>
        </div>
        <p className="dsh-tavern-damper-desc">{meta.desc}</p>
        {meta.showMetrics ? (
          <div className="dsh-tavern-damper-metrics">
            <div className="dsh-tavern-damper-leverage">
              <span className="dsh-tavern-damper-metric-label">{t('narrativeDamperStatus.b81855f6', '筹码铺垫')}</span>
              <span className="dsh-tavern-damper-bar" aria-hidden="true">
                <span className="dsh-tavern-damper-bar-fill" style={{ width: `${scorePct}%` }} />
              </span>
              <span className="dsh-tavern-damper-metric-score">{score.toFixed(2)} / 3.00</span>
            </div>
            <div className="dsh-tavern-damper-risks">
              {riskItems.map(risk => {
                const flagged = risk.value >= threshold || (outcome.rulingTier === 'strip_delusion' && risk.value >= 0.6)
                const tipPrefix = authorMode
                  ? t('narrativeDamperStatus.f86e801c', '设定冲突判定阈值 ')
                  : t('narrativeDamperStatus.8a40a242', '越权判定阈值 ')
                return (
                  <span
                    key={risk.key}
                    className="dsh-tavern-damper-risk"
                    data-alert={flagged ? 'true' : undefined}
                    title={`${tipPrefix}${Math.round(threshold * 100)}%`}
                  >
                    {`${risk.label} ${Math.round(risk.value * 100)}%`}
                  </span>
                )
              })}
            </div>
          </div>
        ) : null}
        {effectFooter}
      </section>
    </TavernUiRoot>
  )
}

export function DamperReceiptSummaryUi({ damper }: { damper?: DamperReceipt['damper'] }) {
  if (!damper || typeof damper !== 'object') return null
  const clamped = Array.isArray(damper.clamped) ? damper.clamped : []
  const budgetLabel = damperBudgetLabel(damper.deltaBudget, damper.mode)
  const badgeText = damper.clampEnabled === false
    ? t('narrativeDamperStatus.caef1d11', '数值钳制已关闭')
    : clamped.length > 0
      ? t('narrativeDamperStatus.1747e19e', `已钳制 ${clamped.length} 项跳变`, { p0: String(clamped.length) })
      : t('narrativeDamperStatus.b51b6cc7', '符合配额')
  return (
    <TavernUiRoot>
      <section className="fork-var-damper" data-clamped={clamped.length > 0 ? 'true' : undefined}>
        <div className="fork-var-damper-head">
          <strong>{t('narrativeDamperStatus.3ace8750', `叙事阻尼配额 · ${budgetLabel}`, { p0: budgetLabel })}</strong>
          <span className="fork-var-damper-badge">{badgeText}</span>
        </div>
        {clamped.length > 0 ? <TavernDamperClampedListUi items={clamped} /> : null}
      </section>
    </TavernUiRoot>
  )
}
