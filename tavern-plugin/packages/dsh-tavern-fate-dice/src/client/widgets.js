/* ------------------------------------------------------------------ *
 * widgets.js —— 聊天流挂件：输入栏揭晓动效条 / 楼层折叠检定胶囊 / 状态卡
 * 三处挂载点在无数据时均返回 null 或原 children（零占位、零样式污染）
 * ------------------------------------------------------------------ */

const FD_STREAM_POLL_DELAYS = [1200, 2800, 5500]
const FD_POST_SETTLE_DELAYS = [600, 1600]
const FD_STORY_EVENTS = ['dsh-tavern-session-changed', 'dsh-tavern-story-mutated', 'dsh-tavern-message-rendered']

function fdOn(target, events, handler, capture) {
  if (!target || typeof target.addEventListener !== 'function') return fdNoop
  const list = Array.isArray(events) ? events : [events]
  for (const ev of list) target.addEventListener(ev, handler, capture)
  return () => {
    if (typeof target.removeEventListener !== 'function') return
    for (const ev of list) target.removeEventListener(ev, handler, capture)
  }
}

function fdClearTimers(list) {
  if (!Array.isArray(list)) return
  while (list.length) {
    const t = list.pop()
    if (t) clearTimeout(t)
  }
}

function fdRecordHasPayload(record) {
  return Boolean(record && (record.roll || record.setupRequiredReason || (record.judged && record.judged.shouldRoll === false)))
}

function fdSkippedProbLabel(judged) {
  if (judged.damperSync && judged.damperSync.skipped === 'scene-shift') {
    return (globalThis.__dshTavernT?.("narrativeDamperStatus.76482998") ?? "场景放行")
  }
  const prob = Number(judged.needProbability)
  if (!Number.isFinite(prob)) return (globalThis.__dshTavernT?.("fateDiceWidgets.71750058") ?? "免检定")
  return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.8eb7079f", { p0: Math.round(prob * 100) }) : (`免检定 ${Math.round(prob * 100)}%`))
}

function fdRollSuffix(roll, plain) {
  const mode = roll && roll.rerollMeta && roll.rerollMeta.mode
  if (mode === 'push') {
    return plain
      ? (globalThis.__dshTavernT?.("fateDiceWidgets.68f12d55") ?? " · 孤注")
      : (globalThis.__dshTavernT?.("fateDiceWidgets.c2f664bd") ?? " · 🔥孤注")
  }
  if (mode === 'fate') {
    return plain
      ? (globalThis.__dshTavernT?.("fateDiceWidgets.af4a6469") ?? " · 逆命")
      : (globalThis.__dshTavernT?.("fateDiceWidgets.e5e6b57f") ?? " · ✦逆命")
  }
  if (roll && roll.reusedOnRegenerate) {
    return plain
      ? (globalThis.__dshTavernT?.("fateDiceWidgets.7222b4f2") ?? " · 锁骰")
      : (globalThis.__dshTavernT?.("fateDiceWidgets.c3f9edfa") ?? " · 🔒锁骰")
  }
  return ''
}

function fdPanelTitle(roll, setupReason, judged, opts) {
  if (roll) {
    const prefix = opts && opts.multiPrefix ? `命运之骰裁定（${opts.multiPrefix}）· ` : '命运之骰裁定 · '
    const check = roll.check || (globalThis.__dshTavernT?.("common.8af638ba") ?? "行动")
    const status = opts && opts.covered
      ? (globalThis.__dshTavernT?.("fateDiceWidgets.d9bd769e") ?? "暗骰已揭晓")
      : (roll.tierLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定"))
    return `${prefix}${check}检定（${status}）`
  }
  if (setupReason) return (globalThis.__dshTavernT?.("fateDiceWidgets.1fd1a29f") ?? "命运之骰 · 待配置决策模型")
  if (opts && opts.allowIdle && !(judged && judged.shouldRoll === false)) {
    return (globalThis.__dshTavernT?.("fateDiceWidgets.1dc25a14") ?? "命运之骰 · 本局尚未检定")
  }
  return (globalThis.__dshTavernT?.("fateDiceWidgets.0db1b50f") ?? "命运之骰 · 本轮免检定")
}

function fdRunTurnReroll(opts) {
  const {
    ui, gameId, cacheGameId, turn, mode, power, rollIndex, animation, fallbackFate,
    article, entry, pushHint, fateHint, onRecord, onHint, onDone
  } = opts
  const payload = {
    gameId,
    turn,
    mode: mode || 'auto',
    ...(rollIndex !== undefined ? { rollIndex } : {})
  }
  return fdCall(ui, FD_RPC.rerollTurn, payload)
    .then(res => {
      const data = res && res.ok ? res.data : null
      const nextRoll = data && data.ok !== false && data.roll ? data.roll : null
      if (nextRoll) {
        fdInvalidateTurnCache(cacheGameId || gameId, turn)
        const nextRerollState = data.rerollState || {
          allowed: false,
          reason: (globalThis.__dshTavernT?.("fateDiceWidgets.b4b80d39") ?? "本轮已重投锁定（每轮限 1 次）")
        }
        onRecord(true, { data, nextRoll, nextRerollState, fallbackFate })
        fdPlayFloorRollAnim(article || null, entry || null, data.rerolledRoll || nextRoll, animation, { power })
        onHint(data.mode === 'push' ? pushHint : fateHint)
      } else {
        if (data && data.rerollState) onRecord(false, { data, fallbackFate })
        onHint((data && data.error) || (res && res.error) || (globalThis.__dshTavernT?.("fateDiceWidgets.1fca7faf") ?? "当前条件不允许重投"))
      }
    })
    .catch(() => onHint((globalThis.__dshTavernT?.("fateDiceWidgets.2bdbbbd9") ?? "手动重投失败")))
    .finally(() => { if (typeof onDone === 'function') onDone() })
}

function FdFloorPillButton(props) {
  const { buttonRef, extraClass, tone, expanded, hasPopup, tooltip, text, onClick } = props
  return h('button', {
    ref: buttonRef,
    type: 'button',
    className: extraClass ? `fd-floor-pill ${extraClass}` : 'fd-floor-pill',
    'data-tone': tone,
    'data-expanded': expanded ? 'true' : undefined,
    'aria-expanded': hasPopup ? (expanded ? 'true' : 'false') : Boolean(expanded),
    'aria-haspopup': hasPopup ? 'dialog' : undefined,
    title: tooltip,
    'aria-label': text,
    onClick
  },
  h('span', { className: 'fd-floor-dot', 'aria-hidden': 'true' }),
  h('span', { className: 'fd-floor-pill-icon', 'aria-hidden': 'true' }),
  h('span', { className: 'fd-floor-pill-text' }, text))
}

function FdFloorPanelHead(props) {
  const { title, roll, fallbackRule, fate, onClose } = props
  return h('div', { className: 'fd-floor-panel-head' },
    h('strong', { className: 'fd-floor-panel-title' }, title),
    h('div', { className: 'fd-floor-panel-tags' },
      roll ? h('span', { className: 'fd-floor-tag' }, String(roll.rule || '2d6')) : null,
      !roll && fallbackRule ? h('span', { className: 'fd-floor-tag' }, String(fallbackRule)) : null,
      roll && roll.difficultyLabel ? h('span', { className: 'fd-floor-tag' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.b7db2bdb", { p0: roll.difficultyLabel }) : (`难度：${roll.difficultyLabel}`))) : null,
      roll && roll.damper ? h('span', { className: 'fd-floor-tag' }, `⛓ ${roll.damper.quotaLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.28880e52") ?? "阻尼联动")}`) : null,
      h('span', { className: 'fd-floor-tag' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.254b2fa6", { p0: fate.points, p1: fate.max }) : (`✦ 命运点 ${fate.points}/${fate.max}`))),
      onClose ? h('button', {
        type: 'button',
        className: 'fd-popover-close',
        'aria-label': (globalThis.__dshTavernT?.("fateDiceWidgets.a815b68c") ?? "关闭裁定窗口"),
        title: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),
        onClick: e => {
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
          onClose()
        }
      }, '×') : null))
}

function DieGlyph(props) {
  const { sides, label, rolling, tier, hidden } = props || {}
  const faceCount = fdNumber(sides, 6)
  const stroke = hidden ? 'currentColor' : fdTierColor(tier)
  const fill = hidden ? 'rgba(128,128,142,0.14)' : fdTierColor(tier) + '22'
  const points = faceCount >= 20 ? '20,3 35,11 35,29 20,37 5,29 5,11'
    : faceCount >= 10 ? '20,3 36,20 20,37 4,20'
    : faceCount === 8 ? '20,3 34,13 34,27 20,37 6,27 6,13'
    : faceCount === 4 ? '20,4 36,34 4,34' : null
  const opacity = hidden ? 0.7 : 1
  const shape = points
    ? h('polygon', { points, fill, stroke, strokeWidth: 2, strokeLinejoin: 'round', opacity })
    : h('rect', { x: 4, y: 4, width: 32, height: 32, rx: 7, fill, stroke, strokeWidth: 2, opacity })
  const text = hidden ? '?' : String(label === undefined || label === null ? '?' : label)
  return h('svg', {
    className: 'fd-die-svg' + (rolling ? ' is-rolling' : ' is-settled'),
    'data-tier': hidden ? 'hidden' : fdTierOf(tier),
    viewBox: '0 0 40 40', 'aria-hidden': 'true', focusable: 'false'
  },
  shape,
  h('text', { x: 20, y: 21, textAnchor: 'middle', dominantBaseline: 'central', fill: stroke, fontSize: text.length >= 3 ? 10 : 14, fontWeight: 700 }, text))
}

function formatRollSummary(roll, revealed) {
  if (!roll) return ''
  if (roll.hidden && !revealed) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.6a11b6b1", { p0: roll.check }) : (`${roll.check}暗骰 · 等待揭晓`))
  if (roll.autoSuccess) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.a26689a2", { p0: roll.check }) : (`${roll.check}稳压 · 免骰直通`))
  if (roll.checkType === 'contest' && roll.contest) {
    const z = Number(roll.contest.margin) || 0
    return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.4365451e", { p0: roll.check, p1: roll.total, p2: roll.contest.rivalTotal, p3: z > 0 ? `+${z}` : String(z), p4: roll.tierLabel }) : (`${roll.check}交锋 · ${roll.total} vs ${roll.contest.rivalTotal}(z${z > 0 ? `+${z}` : String(z)}) · ${roll.tierLabel}`))
  }
  const mod = roll.modifier ? (roll.modifier > 0 ? `+${roll.modifier}` : String(roll.modifier)) : ''
  const dicePart = Array.isArray(roll.dice) && roll.dice.length > 1
    ? `[${roll.dice.join('+')}]${mod}=${roll.total}`
    : `${roll.total}${mod ? `(${mod})` : ''}`
  return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.bf9bda81", { p0: roll.check, p1: dicePart, p2: roll.tierLabel }) : (`${roll.check}检定 · ${dicePart} · ${roll.tierLabel}`))
}

function fdFormatProfileChanges(changes) {
  if (!Array.isArray(changes) || !changes.length) return ''
  return changes.map(item => {
    if (!item) return ''
    if (item.kind === 'init') return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.223f5fa3", { p0: item.count }) : (`初始建档(${item.count}项)`))
    if (item.kind === 'removed') return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.eb30bb59", { p0: item.name }) : (`移除「${item.name}」`))
    const val = Number(item.delta)
    const sign = Number.isFinite(val) ? (val > 0 ? `+${val}` : String(val)) : ''
    return `${item.name}${sign ? `(${sign})` : ''}`
  }).filter(Boolean).join('、')
}

function fdCollectResistanceFactors(roll) {
  const fromRoll = Array.isArray(roll && roll.resistanceFactors) ? roll.resistanceFactors : []
  if (fromRoll.length) return fromRoll
  return Array.isArray(roll && roll.modifierBreakdown && roll.modifierBreakdown.resistanceFactors) ? roll.modifierBreakdown.resistanceFactors : []
}

function fdDamperChip(roll) {
  const damper = roll && (roll.damper || roll.damperLink || roll.linkage)
  if (!damper) return null
  const applied = damper.applied !== false
  const text = damper.quotaLabel || damper.label || (applied ? (globalThis.__dshTavernT?.("fateDiceWidgets.28880e52") ?? "阻尼联动") : (globalThis.__dshTavernT?.("fateDiceWidgets.70dc4782") ?? "阻尼未联动"))
  return h('span', { className: 'fd-event-pill', title: damper.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.cc131922") ?? "叙事阻尼器联动标记") }, `${applied ? '⛓' : '⛓̶'} ${text}`)
}

function fdRerollChip(roll) {
  const meta = roll && roll.rerollMeta
  if (!meta || !meta.mode) return null
  if (meta.mode === 'push') {
    return h('span', {
      className: 'fd-event-pill',
      title: roll.pushedFumble
        ? (globalThis.__dshTavernT?.("fateDiceWidgets.81f9eb6e") ?? "孤注一掷失手：普通失败已强制恶化为大失败")
        : (globalThis.__dshTavernT?.("fateDiceWidgets.e1a6679c") ?? "孤注一掷：强行逆转亦须承受挂彩/透支等叙事代价")
    }, (globalThis.__dshTavernT?.("fateDiceWidgets.f7504aee") ?? "🔥 孤注一掷"))
  }
  return h('span', {
    className: 'fd-event-pill',
    title: (globalThis.__dshTavernT?.("fateDiceWidgets.cd511c3a") ?? "消耗 1 点命运点发动的逆命重投")
  }, (globalThis.__dshTavernT?.("fateDiceWidgets.538bfbb1") ?? "✦ 逆命重投"))
}

function LiveRollBanner(props) {
  const { event, onDismiss } = props || {}
  const [rolling, setRolling] = useState(true)
  const [tickFace, setTickFace] = useState('?')
  const [revealed, setRevealed] = useState(false)

  const animation = (event && event.animation) || 'atelier'
  const isSetup = Boolean(event && event.kind === 'setup-required')
  const isSkipped = Boolean(event && event.kind === 'skipped')
  const isTape = Boolean(event && event.kind === 'tape')
  const isFree = Boolean(event && event.kind === 'free')
  const isDelayedReveal = Boolean(event && event.kind === 'check' && event.revealTiming === 'stream-end' && !(event.roll && event.roll.autoSuccess))
  const roll = isFree ? null : (event && event.roll) || null
  const isReused = Boolean((event && event.reused) || (roll && roll.reusedOnRegenerate))
  const freeResult = isFree ? (event && event.result) || null : null
  const hidden = Boolean(roll && roll.hidden && !revealed)
  const eventId = event ? event.id : null
  const dismiss = () => { if (typeof onDismiss === 'function') onDismiss() }

  useEffect(() => {
    setRevealed(false)
    if (!eventId) return undefined
    /* 未配置决策模型 / 免检定 / 宿命序列 / 延迟揭晓 / 锁骰复用：不播滚动随机点数，定时自动收起 */
    if (isSetup || isSkipped || isTape || isDelayedReveal || isReused) {
      if (!isSetup) setRolling(false)
      const ms = isSetup ? 5000 : isReused ? 3600 : isDelayedReveal ? 3200 : 6000
      const closer = setTimeout(dismiss, ms)
      return () => clearTimeout(closer)
    }
    const reduced = fdSafe(() => typeof document !== 'undefined' && Boolean(document.documentElement && document.documentElement.getAttribute('data-dsh-motion') === 'reduced'), false)
    if (animation === 'none' || reduced) {
      setRolling(false)
      return undefined
    }
    const use3D = Boolean(FD3D.canUseWebGL2() && FD3D.resolveTheme(animation, 'normal', hidden))
    setRolling(true)
    const sides = fdNumber(roll && roll.sides, fdNumber(freeResult && freeResult.sides, 6))
    const ticker = use3D ? 0 : setInterval(() => setTickFace(String(1 + Math.floor(Math.random() * Math.max(2, sides)))), 70)
    const stopper = setTimeout(() => { if (ticker) clearInterval(ticker); setRolling(false) }, animation === 'compact' ? 320 : (use3D ? 1120 : 760))
    const hider = setTimeout(dismiss, animation === 'monogatari' ? 12500 : (use3D ? 5200 : 4200))
    return () => { if (ticker) clearInterval(ticker); clearTimeout(stopper); clearTimeout(hider) }
  }, [eventId])

  if (!event) return null

  if (isSetup) {
    return h('div', { className: 'fd-root', style: { padding: '2px 0' } },
      h('div', { className: 'fd-guide-banner is-lite', role: 'status', 'aria-live': 'polite', onClick: dismiss },
        h('div', { className: 'fd-guide-banner-head' },
          h('span', { className: 'fd-guide-banner-icon', 'aria-hidden': 'true' }, '⚠️'),
          h('span', { className: 'fd-guide-banner-title' }, (globalThis.__dshTavernT?.("fateDiceWidgets.5802ff63") ?? "命运之骰尚未配置决策模型"))),
        h('div', { className: 'fd-guide-banner-step' },
          (globalThis.__dshTavernT?.("fateDiceWidgets.bbbd2361") ?? "请前往酒馆「设置 › 模型 › 决策模型」填写决策模型与 API Key（轻触收起）"))))
  }

  if (isSkipped || isTape || isDelayedReveal) {
    const noteText = isTape
      ? (event.message || (globalThis.__dshTavernT?.("fateDiceWidgets.437a647d") ?? "宿命序列已就绪"))
      : isDelayedReveal
        ? (globalThis.__dshTavernT?.("fateDiceWidgets.049bf54d") ?? "命运真骰已暗定，待本轮正文落定揭晓")
        : (event.message || (globalThis.__dshTavernT?.("fateDiceWidgets.795f1cc6") ?? "本轮无需检定"))
    return h('div', { className: 'fd-root', style: { padding: '2px 0' } },
      h('div', { className: 'fd-skip-note', role: 'status', 'aria-live': 'polite', title: event.reason ? String(event.reason) : noteText, onClick: dismiss },
        h('span', { className: 'fd-skip-icon', 'aria-hidden': 'true' }, isTape ? '📜' : '🎲'),
        h('span', { className: 'fd-skip-text' }, noteText),
        event.check && !isDelayedReveal ? h('span', { className: 'fd-skip-check' }, `· ${event.check}`) : null))
  }

  if (!roll && !freeResult) return null

  const tier = hidden ? 'hidden' : fdTierOf(isFree ? 'success' : (roll ? roll.tier : 'success'))
  const faces = isFree
    ? ((freeResult && Array.isArray(freeResult.dice) && freeResult.dice.length) ? freeResult.dice : [freeResult && freeResult.total])
    : (hidden ? ['?'] : ((roll && Array.isArray(roll.dice) && roll.dice.length) ? roll.dice : [roll ? roll.total : '?']))
  const sides = fdNumber(roll && roll.sides, fdNumber(freeResult && freeResult.sides, 6))
  const titleText = isFree
    ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.8f1e6e90", { p0: freeResult.expression || '' }) : (`自由骰 ${freeResult.expression || ''}`))
    : `${roll.check}检定（${roll.difficultyLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定")}）`
  const subText = rolling
    ? (globalThis.__dshTavernT?.("fateDiceWidgets.bd9c9401") ?? "正在投掷命运真骰…")
    : isFree
      ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.22db6ae1", { p0: (freeResult.dice || []).join(', '), p1: freeResult.bonus ? (freeResult.bonus > 0 ? ' +' : ' ') + freeResult.bonus : '' }) : (`骰面 [${(freeResult.dice || []).join(', ')}]${freeResult.bonus ? (freeResult.bonus > 0 ? ' +' : ' ') + freeResult.bonus : ''} · 轻触收起`))
      : hidden
        ? (isReused ? (globalThis.__dshTavernT?.("fateDiceWidgets.e166548d") ?? "已复用本轮首次暗骰结果（轻触偷看）") : (globalThis.__dshTavernT?.("fateDiceWidgets.603d4b02") ?? "结果已暗中注入本轮裁定（轻触偷看）"))
        : (isReused ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.127c0b1b", { p0: formatRollSummary(roll, true) }) : (`已锁定复用首次真骰 · ${formatRollSummary(roll, true)}`)) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.790e7a70", { p0: formatRollSummary(roll, true) }) : (`${formatRollSummary(roll, true)} · 轻触收起`)))
  const use3DBanner = Boolean(FD3D.canUseWebGL2() && FD3D.resolveTheme(animation, FD3D.resolveThemeMode(roll, hidden), hidden))

  return h('div', { className: 'fd-root', style: { padding: '2px 0' } },
    h('div', {
      className: 'fd-live-card', 'data-tier': tier, role: 'status', 'aria-live': 'polite',
      onClick: () => { if (hidden && !rolling) setRevealed(true); else dismiss() }
    },
    use3DBanner
      ? h(Fd3DDiceStage, { roll: isFree ? freeResult : roll, isFree, revealed, animation, banner: true, animateOnMount: !isReused })
      : h('div', { className: 'fd-die-stage' },
        (faces.length ? faces : ['?']).slice(0, 3).map((face, idx) => h(DieGlyph, { key: idx, sides, label: rolling && !hidden ? tickFace : face, rolling, tier, hidden }))),
    h('div', { className: 'fd-live-body' },
      h('div', { className: 'fd-live-title' },
        h('span', { className: 'fd-turn-summary', style: { minWidth: 0 } }, titleText),
        !rolling ? h('span', { className: 'fd-tier-pill', 'data-tier': tier },
          isFree ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.dfe4d727", { p0: freeResult.total }) : (`总计 ${freeResult.total}`))
            : hidden ? (globalThis.__dshTavernT?.("fateDiceWidgets.71619b99") ?? "暗骰 · 点按揭晓")
            : `${roll.tierLabel || ''} · ${roll.total}`) : null,
        !rolling && isReused ? h('span', { className: 'fd-event-pill', title: (globalThis.__dshTavernT?.("fateDiceWidgets.d6e3a0b0") ?? "同一楼层输入未变，重新生成已强制复用首次已结算的真骰结果") }, (globalThis.__dshTavernT?.("fateDiceWidgets.be9827d1") ?? "🔒 锁骰复用")) : null,
        !rolling ? fdRerollChip(roll) : null,
        !rolling ? fdDamperChip(roll) : null),
      h('div', { className: 'fd-live-sub' }, subText))))
}

function fdLatestDomFloorInfo() {
  return fdSafe(() => {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return { turn: 0, streaming: false }
    const articles = document.querySelectorAll('article.dsh-tavern-story-floor')
    for (let i = articles.length - 1; i >= 0; i -= 1) {
      const article = articles[i]
      if (!article || (typeof article.hasAttribute === 'function' && (article.hasAttribute('data-greeting') || article.hasAttribute('data-story-held')))) continue
      const turn = fdExtractFloorTurn(article)
      const streaming = Boolean(article.classList && typeof article.classList.contains === 'function' && article.classList.contains('dsh-tavern-story-streaming'))
      if (turn > 0 || streaming) return { turn, streaming }
    }
    return { turn: 0, streaming: false }
  }, { turn: 0, streaming: false })
}

function fdComputePopoverStyle(rect) {
  const vw = (typeof window !== 'undefined' && Number(window.innerWidth) > 0) ? Number(window.innerWidth) : 1024
  const vh = (typeof window !== 'undefined' && Number(window.innerHeight) > 0) ? Number(window.innerHeight) : 768
  const pad = 12
  const maxWidth = Math.min(760, Math.max(240, vw - pad * 2))
  if (!rect) {
    return { position: 'fixed', left: pad + 'px', bottom: '96px', width: maxWidth + 'px', maxHeight: Math.max(180, vh - pad * 2) + 'px' }
  }
  const left = Math.round(Math.max(pad, Math.min(Number(rect.left) || pad, vw - maxWidth - pad)))
  const spaceAbove = (Number(rect.top) || 0) - pad - 8
  const spaceBelow = vh - (Number(rect.bottom) || 0) - pad - 8
  const placeAbove = spaceAbove >= 200 || spaceAbove >= spaceBelow
  return {
    position: 'fixed',
    left: left + 'px',
    ...(placeAbove
      ? { bottom: Math.round(Math.max(pad, vh - (Number(rect.top) || 0) + 8)) + 'px' }
      : { top: Math.round(Math.max(pad, (Number(rect.bottom) || 0) + 8)) + 'px' }),
    width: Math.round(maxWidth) + 'px',
    maxHeight: Math.round(Math.max(160, placeAbove ? spaceAbove : spaceBelow)) + 'px'
  }
}

function fdRecordRolls(record) {
  if (!record || typeof record !== 'object') return []
  if (Array.isArray(record.rolls) && record.rolls.length) return record.rolls.filter(item => item && typeof item === 'object')
  return record.roll && typeof record.roll === 'object' ? [record.roll] : []
}

function fdAggregateRollsTone(rolls, peeked) {
  const list = Array.isArray(rolls) ? rolls : []
  if (!list.length) return 'idle'
  if (list.every(item => item && item.hidden && !peeked)) return 'hidden'
  const visible = list.filter(item => item && (!item.hidden || peeked))
  for (const tier of ['fumble', 'failure', 'costly', 'critical']) {
    if (visible.some(r => r.tier === tier)) return tier
  }
  return 'success'
}

function fdResolveFloorToneAndLabel(record, peeked, awaitingLiveRoll) {
  if (awaitingLiveRoll) {
    return {
      tone: 'skipped', covered: false,
      pillText: (globalThis.__dshTavernT?.("fateDiceWidgets.e0e43633") ?? "🎲 真骰定难中…"),
      tooltip: (globalThis.__dshTavernT?.("fateDiceWidgets.f6694f0b") ?? "命运之骰正在读取本轮情境并投掷真骰…")
    }
  }
  const rolls = fdRecordRolls(record)
  const roll = rolls[0] || null
  const judged = (record && record.judged) || null
  const setupReason = (record && record.setupRequiredReason) || ''
  const fate = fdNormalizeFate(record && record.fate)
  const covered = Boolean(rolls.length && rolls.every(r => r.hidden) && !peeked)

  if (rolls.length > 1) {
    if (covered) {
      return {
        tone: 'hidden', covered: true,
        pillText: (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.f8effb15", { p0: rolls.length }) : (`暗骰 · ${rolls.length}项检定 · 点按偷看`)),
        tooltip: (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.f9a1a0cc", { p0: rolls.length }) : (`本轮共 ${rolls.length} 项感知/洞察暗骰（点击揭晓并展开详情）`))
      }
    }
    const visible = rolls.filter(r => !r.hidden || peeked)
    const okCount = visible.filter(r => r.tier === 'critical' || r.tier === 'success' || r.tier === 'costly').length
    const failCount = visible.filter(r => r.tier === 'failure' || r.tier === 'fumble').length
    const hiddenCount = rolls.length - visible.length
    const parts = [
      okCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.e66783f3", { p0: okCount }) : (`${okCount}成`)) : '',
      failCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.762eecaf", { p0: failCount }) : (`${failCount}败`)) : '',
      hiddenCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.48ca3c3a", { p0: hiddenCount }) : (`${hiddenCount}暗`)) : ''
    ].filter(Boolean)
    return {
      tone: fdAggregateRollsTone(rolls, peeked), covered: false,
      pillText: `🎲 ${rolls.length}项检定 · ${parts.join('/') || (globalThis.__dshTavernT?.("fateDiceWidgets.a2c8557f") ?? "已裁定")}`,
      tooltip: rolls.map((r, i) => `#${i + 1} ${r.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")}：${r.hidden && !peeked ? (globalThis.__dshTavernT?.("common.7d532117") ?? "暗骰") : (r.tierLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.8a7fd868") ?? "已定"))}`).join(' | ')
        + (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.26f2343b", { p0: fate.points, p1: fate.max }) : (` · ✦ 命运点 ${fate.points}/${fate.max}（点击展开逐项详情）`))
    }
  }

  if (roll) {
    const tone = covered ? 'hidden' : fdTierOf(roll.tier)
    if (covered) {
      return {
        tone, covered: true,
        pillText: `暗骰 · ${roll.check || (globalThis.__dshTavernT?.("fateDiceWidgets.1ccc9bf6") ?? "感知")} · 点按偷看`,
        tooltip: (globalThis.__dshTavernT?.("fateDiceWidgets.f2f44163") ?? "感知/洞察暗骰（点击揭晓并展开详情）")
      }
    }
    const check = roll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")
    return {
      tone, covered: false,
      pillText: `🎲 ${check} ${fdFormatCompactDice(roll)} · ${roll.tierLabel || ''}${fdRollSuffix(roll, false)}`,
      tooltip: `${roll.rule || '2d6'} ${check}（难度：${roll.difficultyLabel || (globalThis.__dshTavernT?.("imagePromptStructureEditor.7cda072d") ?? "普通")}）· ✦ 命运点 ${fate.points}/${fate.max}（点击打开裁定小窗）`
    }
  }
  if (setupReason) {
    return {
      tone: 'skipped', covered: false,
      pillText: (globalThis.__dshTavernT?.("fateDiceWidgets.ad590e0b") ?? "🎲 待配决策模型"),
      tooltip: (globalThis.__dshTavernT?.("fateDiceWidgets.945235e1") ?? "尚未配置决策模型 API Key（点击查看指引）")
    }
  }
  if (judged && judged.shouldRoll === false) {
    return {
      tone: 'skipped', covered: false,
      pillText: `🎲 ${fdSkippedProbLabel(judged)}`,
      tooltip: `${judged.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.cbb15d95") ?? "本轮行动无显著不确定性，免于投骰")}（点击展开详情）`
    }
  }
  return {
    tone: 'idle', covered: false,
    pillText: (globalThis.__dshTavernT?.("common.4092b979") ?? "🎲 命运之骰"),
    tooltip: (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.f64aa3f9", { p0: fate.points, p1: fate.max }) : (`打开命运之骰裁定小窗（✦ 命运点 ${fate.points}/${fate.max}）`))
  }
}

function ComposerDicePopover(props) {
  const { record, peeked, rerolling, rerollHint, isStreaming, popoverStyle, popoverRef, onReroll, onClose } = props || {}
  const stageRef = useRef(null)
  const roll = (record && record.roll) || null
  const judged = (record && record.judged) || null
  const setupReason = (record && record.setupRequiredReason) || ''
  const fate = fdNormalizeFate(record && record.fate)
  const covered = Boolean(roll && roll.hidden && !peeked)
  const tone = roll ? (covered ? 'hidden' : fdTierOf(roll.tier)) : ((setupReason || (judged && judged.shouldRoll === false)) ? 'skipped' : 'idle')
  const rerollState = record && record.rerollState && typeof record.rerollState === 'object'
    ? record.rerollState
    : { allowed: false, reason: (globalThis.__dshTavernT?.("fateDiceWidgets.84e40b35") ?? "本轮骰点已锁定") }

  return h('section', {
    ref: popoverRef,
    className: 'fd-root fd-floor-panel fd-composer-popover',
    'data-tone': tone, role: 'dialog',
    'aria-label': (globalThis.__dshTavernT?.("fateDiceWidgets.dcec344e") ?? "命运之骰本轮裁定详情"),
    style: popoverStyle || undefined
  },
  h(FdFloorPanelHead, {
    title: fdPanelTitle(roll, setupReason, judged, { covered, allowIdle: true }),
    roll, fallbackRule: record && record.rule, fate, onClose
  }),
  roll
    ? h(Fragment, null,
      !roll.autoSuccess ? h(Fd3DDiceStage, { roll, revealed: !covered, animation: record && record.animation, compact: true, animateOnMount: false, stageRef }) : null,
      fdBuildTurnDetails(record, !covered),
      h(FdRerollActionBox, { rerollState, fate, rerolling, rerollHint, isStreaming, compact: true, stageRef, onReroll }))
    : h('div', { className: 'fd-hint' },
      setupReason
        ? (globalThis.__dshTavernT?.("fateDiceWidgets.fc5cebd8") ?? "请前往酒馆「设置 › 模型 › 决策模型」填写决策模型与 API Key，配好后即可自动定难并投掷真骰。")
        : (judged && judged.shouldRoll === false
          ? (judged.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.ee990ed0") ?? "本轮行动无显著不确定性，免于投骰。"))
          : (globalThis.__dshTavernT?.("fateDiceWidgets.903d5c02") ?? "发送一条行动消息触发检定后，可在此直接查看骰面详情并执行逆命重投或孤注一掷。"))))
}

/* 输入栏上方停靠：揭晓动效条 + 左下角骰子悬浮胶囊（点开弹出与楼层一致的裁定小窗） */
function ComposerLiveDock(props) {
  const { ui, sessionId, gameId } = props || {}
  const [liveEvent, setLiveEvent] = useState(null)
  const [record, setRecord] = useState(null)
  const [open, setOpen] = useState(false)
  const [peeked, setPeeked] = useState(false)
  const [rerolling, setRerolling] = useState(false)
  const [rerollHint, setRerollHint] = useState('')
  const [popoverStyle, setPopoverStyle] = useState(null)
  const lastIdRef = useRef('')
  const pillRef = useRef(null)
  const popoverRef = useRef(null)
  const reqSeqRef = useRef(0)
  const retryTimerRef = useRef(0)
  const retryCountRef = useRef(0)
  const replyStreamingRef = useRef(false)
  const lastRecordTurnRef = useRef(0)
  const stateKey = sessionId || gameId || null
  const keys = stateKey && gameId && gameId !== stateKey ? [stateKey, gameId] : (stateKey ? [stateKey] : [])
  const keysKey = keys.join('|')

  useEffect(() => { if (stateKey) fdNoteActiveGameId(String(stateKey)) }, [stateKey])

  useEffect(() => {
    if (!keys.length) {
      setLiveEvent(null); setRecord(null); setOpen(false); lastRecordTurnRef.current = 0
      return undefined
    }
    let alive = true
    setLiveEvent(null); setRecord(null); setOpen(false); setPeeked(false); setRerollHint('')
    lastRecordTurnRef.current = 0; retryCountRef.current = 0
    const clearRetry = () => { if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = 0 } }
    const syncTurnReset = nextTurn => {
      const n = fdNumber(nextTurn, 0)
      if (n > 0 && n !== lastRecordTurnRef.current) { lastRecordTurnRef.current = n; setPeeked(false); setRerollHint('') }
    }
    const loadLatest = opts => {
      if (!alive) return
      clearRetry()
      const seq = ++reqSeqRef.current
      const dom = fdLatestDomFloorInfo()
      const streamingHint = Boolean(dom.streaming || replyStreamingRef.current)
      if (streamingHint && fdIsEnabledForGame(stateKey) === false) return
      fdReadTurnBatched(ui, { gameId: stateKey, turn: dom.turn, latest: true, streaming: streamingHint, force: Boolean(opts && opts.force) }).then(res => {
        if (!alive || reqSeqRef.current !== seq) return
        const data = res && res.ok && res.data && typeof res.data === 'object' ? res.data : null
        if (data) { fdNoteRuntimeFlags(stateKey, data); syncTurnReset(data.turn); setRecord(data) }
        const pluginActive = fdIsEnabledForGame(stateKey) !== false && !(data && (data.enabled === false || data.autoCheck === false))
        if (pluginActive && Boolean(streamingHint || (data && data.streaming)) && !fdRecordHasPayload(data) && retryCountRef.current < FD_STREAM_POLL_DELAYS.length) {
          retryTimerRef.current = setTimeout(() => loadLatest({ force: true }), FD_STREAM_POLL_DELAYS[retryCountRef.current++])
        }
      })
    }
    const acceptLive = data => {
      if (!alive) return
      clearRetry()
      if (!data) { setLiveEvent(null); return }
      syncTurnReset(data.turn)
      setRecord(prev => fdRecordFromLiveEvent(stateKey, data.turn, data, prev) || prev)
      retryCountRef.current = FD_STREAM_POLL_DELAYS.length
      /* 关闭动画时不再展示骰面卡，但未配置决策模型的引导提示仍需露面 */
      if (data.animation === 'none' && data.kind !== 'setup-required' && data.kind !== 'skipped') { setLiveEvent(null); return }
      const id = data.id || `${data.kind || 'live'}-${data.turn || 0}-${Date.now()}`
      if (id === lastIdRef.current) return
      lastIdRef.current = id
      setLiveEvent({ ...data, id })
    }
    const refresh = () => { retryCountRef.current = 0; loadLatest({ force: true }) }

    loadLatest()
    const offs = []
    let lastTurnObserved = 0, lastSettledObserved = true
    keys.forEach(key => {
      offs.push(fdWatch(ui, key, 'live-roll', acceptLive))
      offs.push(fdWatch(ui, key, 'turn-check', data => { fdInvalidateTurnCache(key, data && data.turn); refresh() }))
      offs.push(fdWatch(ui, key, 'workbench-sync', payload => {
        fdNoteRuntimeFlags(key, payload)
        if (payload && (payload.settings || payload.rule || payload.binding)) refresh()
        else if (payload && payload.fate) setRecord(prev => (prev && typeof prev === 'object' ? { ...prev, fate: fdNormalizeFate(payload.fate) } : prev))
      }))
      if (ui && typeof ui.watchTurnState === 'function') {
        fdSafe(() => {
          const offTurn = ui.watchTurnState(key, st => {
            if (fdIsEnabledForGame(key) === false) return
            const nextTurn = fdNumber(st && st.turn, 0), nextSettled = Boolean(st && st.settled)
            const settledChanged = nextSettled && (!lastSettledObserved || nextTurn !== lastTurnObserved)
            lastTurnObserved = nextTurn; lastSettledObserved = nextSettled
            if (settledChanged) refresh()
          })
          if (typeof offTurn === 'function') offs.push(offTurn)
        })
      }
      if (ui && typeof ui.watchReply === 'function') {
        fdSafe(() => {
          const offReply = ui.watchReply(key, reply => {
            const nextStreaming = Boolean(reply && (reply.streaming || reply.busy))
            const changed = nextStreaming !== replyStreamingRef.current
            replyStreamingRef.current = nextStreaming
            if (fdIsEnabledForGame(key) !== false && changed) refresh()
          })
          if (typeof offReply === 'function') offs.push(offReply)
        })
      }
    })
    offs.push(fdOn(typeof window !== 'undefined' ? window : null, FD_STORY_EVENTS, ev => {
      const sid = ev && ev.detail && ev.detail.sessionId
      if (sid && String(sid).trim() !== String(stateKey)) return
      if (ev && ev.type === 'dsh-tavern-session-changed') refresh()
    }))

    return () => { alive = false; clearRetry(); offs.forEach(off => off()) }
  }, [keysKey])

  useEffect(() => {
    if (!open) return undefined
    const updatePosition = () => {
      const rect = pillRef.current && typeof pillRef.current.getBoundingClientRect === 'function' ? pillRef.current.getBoundingClientRect() : null
      setPopoverStyle(fdComputePopoverStyle(rect))
    }
    updatePosition()
    const win = typeof window !== 'undefined' ? window : null
    const doc = typeof document !== 'undefined' ? document : null
    const offs = [
      fdOn(win, 'resize', updatePosition),
      fdOn(win, 'scroll', updatePosition, true),
      fdOn(doc, 'keydown', e => { if (e && e.key === 'Escape') setOpen(false) }),
      fdOn(doc, 'pointerdown', e => {
        const t = e && e.target
        if (!t) return
        if (pillRef.current && typeof pillRef.current.contains === 'function' && pillRef.current.contains(t)) return
        if (popoverRef.current && typeof popoverRef.current.contains === 'function' && popoverRef.current.contains(t)) return
        setOpen(false)
      })
    ]
    return () => offs.forEach(off => off())
  }, [open])

  if (!stateKey) return null

  const dom = fdLatestDomFloorInfo()
  const isStreaming = Boolean((record && record.streaming) || dom.streaming || replyStreamingRef.current)
  const awaitingLiveRoll = Boolean(isStreaming && !fdRecordHasPayload(record) && (record && record.streaming))
  const effectiveTurn = fdNumber((record && record.turn) || dom.turn, 0)
  const pillMeta = fdResolveFloorToneAndLabel(record, peeked, awaitingLiveRoll)

  const handleReroll = (mode, power) => {
    if (rerolling || !effectiveTurn) return
    setRerolling(true); setRerollHint('')
    fdRunTurnReroll({
      ui, gameId: stateKey, turn: effectiveTurn, mode, power,
      animation: record && record.animation,
      pushHint: (globalThis.__dshTavernT?.("fateDiceWidgets.b34bdf32") ?? "🔥 已孤注一掷并同步配额！现在点下方「重新生成正文」即可按新结果与代价改写剧情"),
      fateHint: (globalThis.__dshTavernT?.("fateDiceWidgets.4876ae9b") ?? "✦ 已消耗 1 点命运点逆命重投！现在点下方「重新生成正文」即可按新点数改写剧情"),
      onRecord: (ok, { data, nextRoll, nextRerollState }) => setRecord(prev => ok
        ? { ...(prev || {}), turn: effectiveTurn, roll: nextRoll, fate: data.fate || (prev && prev.fate), rerollState: nextRerollState }
        : { ...(prev || {}), fate: data.fate || (prev && prev.fate), rerollState: data.rerollState }),
      onHint: setRerollHint,
      onDone: () => setRerolling(false)
    })
  }

  const togglePopup = e => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
    if (pillMeta.covered && !peeked) { setPeeked(true); setOpen(true); return }
    const nextOpen = !open
    setOpen(nextOpen)
    if (nextOpen) {
      const latestDom = fdLatestDomFloorInfo()
      fdReadTurnBatched(ui, { gameId: stateKey, turn: latestDom.turn, latest: true, streaming: Boolean(latestDom.streaming || replyStreamingRef.current), force: true }).then(res => {
        const data = res && res.ok && res.data && typeof res.data === 'object' ? res.data : null
        if (data) setRecord(data)
      })
    }
  }

  const popoverNode = open ? h(ComposerDicePopover, { record, peeked, rerolling, rerollHint, isStreaming, popoverStyle, popoverRef, onReroll: handleReroll, onClose: () => setOpen(false) }) : null
  const portaledPopover = popoverNode && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined' && document.body
    ? ReactDOM.createPortal(popoverNode, document.body)
    : popoverNode

  return h(Fragment, null,
    liveEvent ? h('div', { className: 'fd-root', style: { padding: '0 2px 4px' } }, h(LiveRollBanner, { event: liveEvent, onDismiss: () => setLiveEvent(null) })) : null,
    h('div', { className: 'fd-composer-dock-wrap' },
      h(FdFloorPillButton, { buttonRef: pillRef, extraClass: 'fd-composer-pill', tone: pillMeta.tone, expanded: open, hasPopup: true, tooltip: pillMeta.tooltip, text: pillMeta.pillText, onClick: togglePopup })),
    portaledPopover)
}

function fdBuildTurnDetails(record, peeked) {
  const roll = record.roll || {}
  const breakdown = roll.modifierBreakdown || {}
  if (roll.hidden && !peeked) {
    return h('dl', { className: 'fd-turn-details' },
      h('dt', { className: 'fd-turn-dt' }, (globalThis.__dshTavernT?.("common.7d532117") ?? "暗骰")),
      h('dd', { className: 'fd-turn-dd' }, (globalThis.__dshTavernT?.("fateDiceWidgets.f76226a1") ?? "结果尚未揭晓，点按胶囊头部偷看")))
  }

  const rows = []
  const pushRow = (k, label, value) => {
    rows.push(h('dt', { key: `dt-${k}`, className: 'fd-turn-dt' }, label))
    rows.push(h('dd', { key: `dd-${k}`, className: 'fd-turn-dd' }, value))
  }

  if (roll.autoSuccess) {
    pushRow('rule', (globalThis.__dshTavernT?.("fateDiceWidgets.2a26363b") ?? "免骰直通"),
      `⚡ 能力稳压「${roll.difficultyLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.d293c4d7") ?? "容易")}」（保底 ${roll.total} ≥ 目标 ${roll.target === undefined ? '—' : roll.target}）· 直接达成`)
  } else if (roll.checkType === 'contest' && roll.contest) {
    const c = roll.contest
    pushRow('rule', (globalThis.__dshTavernT?.("common.a5e2e3b3") ?? "交锋对抗"),
      `我方 ${roll.rule || '2d6'} [${(roll.dice || []).join(', ')}] = ${roll.total} vs ${c.rivalName || (globalThis.__dshTavernT?.("common.4f76b088") ?? "对手")} [${(c.rivalDice || []).join(', ')}] = ${c.rivalTotal}（差值 z = ${c.margin > 0 ? `+${c.margin}` : String(c.margin)}）`)
  } else {
    pushRow('rule', (globalThis.__dshTavernT?.("fateDiceWidgets.024fcbb1") ?? "骰面算式"),
      (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.b08bf517", { p0: roll.rule || 'd6', p1: (roll.dice || []).join(', ') }) : (`${roll.rule || 'd6'} 原骰 [${(roll.dice || []).join(', ')}]`))
      + (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.f1e1499e", { p0: roll.total, p1: roll.rule === 'd100' ? ' ≤ ' : ' ≥ ', p2: roll.target === undefined ? '—' : roll.target }) : (` = ${roll.total}（目标${roll.rule === 'd100' ? ' ≤ ' : ' ≥ '}${roll.target === undefined ? '—' : roll.target}）`)))
  }

  const skillBonus = fdNumber(breakdown.skillBonus ?? roll.skillBonus, 0)
  pushRow('skill', (globalThis.__dshTavernT?.("fateDiceWidgets.e862934c") ?? "角色能力修正"),
    `${roll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")} ${skillBonus >= 0 ? '+' : ''}${skillBonus}`
    + (roll.modifier ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.2b924b85", { p0: roll.modifier > 0 ? '+' : '', p1: roll.modifier }) : (`（总修正 ${roll.modifier > 0 ? '+' : ''}${roll.modifier}）`)) : ''))

  const factors = fdCollectResistanceFactors(roll)
  if (factors.length) {
    pushRow('factors', (globalThis.__dshTavernT?.("fateDiceWidgets.cc179c2c") ?? "外部阻力"),
      h('div', { className: 'fd-factor-row' }, factors.map((f, idx) => h('span', { key: idx, className: 'fd-factor-chip' }, `${f.label} ${f.delta}`))))
  }

  const varMod = fdNumber(breakdown.varModifier, 0)
  const matched = Array.isArray(breakdown.matchedVars) ? breakdown.matchedVars : []
  if (varMod || matched.length) {
    pushRow('var', (globalThis.__dshTavernT?.("fateDiceWidgets.99289ec9") ?? "MVU 变量修正"),
      `${varMod >= 0 ? '+' : ''}${varMod}`
      + (matched.length ? ` · ${matched.map(v => `${v.label || v.path || (globalThis.__dshTavernT?.("fateDiceWidgets.b418ca60") ?? "变量")}(${v.raw ?? v.value ?? ''})`).join('、')}` : ''))
  }

  const damper = roll.damper || roll.damperSync || null
  if (damper) {
    const quota = damper.quota || damper.quotaSync || null
    pushRow('damper', (globalThis.__dshTavernT?.("common.55081499") ?? "叙事阻尼器"),
      `${damper.applied === false ? (globalThis.__dshTavernT?.("fateDiceWidgets.9734c667") ?? "未联动") : (globalThis.__dshTavernT?.("fateDiceWidgets.6bd1450c") ?? "联动")}`
      + (damper.modifier ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.3f3be4e3", { p0: damper.modifier > 0 ? '+' : '', p1: damper.modifier }) : (` · 修正 ${damper.modifier > 0 ? '+' : ''}${damper.modifier}`)) : '')
      + (quota ? ` · 配额同步 ${typeof quota === 'string' ? quota : (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.f64d1a3a", { p0: fdNumber(quota.plotPush, 0), p1: fdNumber(quota.maxPlotPush, 0), p2: fdNumber(quota.ambience, 0), p3: fdNumber(quota.maxAmbience, 0) }) : (`推动 ${fdNumber(quota.plotPush, 0)}/${fdNumber(quota.maxPlotPush, 0)}、氛围 ${fdNumber(quota.ambience, 0)}/${fdNumber(quota.maxAmbience, 0)}`))}` : '')
      + (damper.reason ? ` · ${damper.reason}` : ''))
  }

  pushRow('diff', (globalThis.__dshTavernT?.("fateDiceWidgets.9225f6ca") ?? "难度理由"),
    `${roll.difficultyLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定")} · ${roll.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.22136c87") ?? "本地启发式快判")}`)

  const deltaText = fdFormatProfileChanges(record.profileChanges)
  if (deltaText) pushRow('delta', (globalThis.__dshTavernT?.("fateDiceWidgets.1404c3e8") ?? "能力演进"), `✦ ${deltaText}`)

  return h('dl', { className: 'fd-turn-details' }, rows)
}

const fdMountedTurnViews = new Set()

function TurnRollCapsule(props) {
  const { ui, gameId, turn, children, defaultOpen, fromTurnView, emptyFallback } = props || {}
  const stageRef = useRef(null)
  const [record, setRecord] = useState(undefined)
  const [open, setOpen] = useState(Boolean(defaultOpen))
  const [peeked, setPeeked] = useState(false)
  const [rerolling, setRerolling] = useState(false)
  const [rerollHint, setRerollHint] = useState('')

  useEffect(() => {
    if (!fromTurnView || !gameId || !turn) return undefined
    const key = `${gameId}:${turn}`
    fdMountedTurnViews.add(key)
    return () => { fdMountedTurnViews.delete(key) }
  }, [fromTurnView, gameId, turn])

  useEffect(() => {
    if (!gameId || !turn) { setRecord(null); return undefined }
    let alive = true
    const reload = opts => {
      fdReadTurnBatched(ui, { gameId, turn, force: Boolean(opts && opts.force) }).then(res => {
        if (!alive) return
        const data = res && res.ok ? res.data : null
        setRecord(data && typeof data === 'object' ? data : null)
      })
    }
    setRecord(undefined); setPeeked(false); setRerollHint('')
    reload()
    const offSync = fdWatch(ui, gameId, 'workbench-sync', payload => {
      if (!alive) return
      fdNoteRuntimeFlags(gameId, payload)
      if (payload && (payload.settings || payload.rule || payload.binding || fdNumber(payload.turn, 0) === fdNumber(turn, 0))) reload({ force: true })
      else if (payload && payload.fate) setRecord(prev => (prev && typeof prev === 'object' ? { ...prev, fate: fdNormalizeFate(payload.fate) } : prev))
    })
    return () => { alive = false; offSync() }
  }, [gameId, turn])

  const roll = (record && record.roll) || null
  if (record === undefined) return children || null
  if (!record || !roll) return emptyFallback || children || null

  const covered = Boolean(roll.hidden && !peeked)
  const tier = covered ? 'hidden' : fdTierOf(roll.tier)
  const fate = fdNormalizeFate(record.fate)
  const rerollState = record.rerollState && typeof record.rerollState === 'object'
    ? record.rerollState
    : {
      allowed: !roll.hidden && !(roll.rerollMeta && roll.rerollMeta.count >= 1) && roll.tier !== 'critical' && roll.tier !== 'success',
      canFate: fate.points > 0, canPush: true, fatePoints: fate.points, fateMax: fate.max,
      reason: roll.hidden
        ? (globalThis.__dshTavernT?.("fateDiceWidgets.9680d22f") ?? "感知/洞察类暗骰不可重投")
        : (roll.rerollMeta && roll.rerollMeta.count >= 1
          ? (globalThis.__dshTavernT?.("fateDiceWidgets.b4b80d39") ?? "本轮已重投锁定（每轮限 1 次）")
          : ((roll.tier === 'critical' || roll.tier === 'success') ? (globalThis.__dshTavernT?.("fateDiceWidgets.46142f28") ?? "检定已达成成功，无需重投") : ''))
    }

  const manualReroll = (mode, power) => {
    if (rerolling || !gameId || !turn) return
    setRerolling(true); setRerollHint('')
    fdRunTurnReroll({
      ui, gameId, turn, mode, power, animation: record && record.animation, fallbackFate: fate,
      pushHint: (globalThis.__dshTavernT?.("fateDiceWidgets.a29784cb") ?? "已孤注一掷并同步配额（点酒馆「重新生成」按新结果与代价重写正文）"),
      fateHint: (globalThis.__dshTavernT?.("fateDiceWidgets.b6641e88") ?? "已消耗 1 点命运点逆命重投（点酒馆「重新生成」按新点数重写正文）"),
      onRecord: (ok, { data, nextRoll, nextRerollState }) => setRecord(prev => ok
        ? { ...(prev || {}), roll: nextRoll, fate: data.fate || (prev && prev.fate) || fate, rerollState: nextRerollState }
        : { ...(prev || {}), fate: data.fate || (prev && prev.fate), rerollState: data.rerollState }),
      onHint: setRerollHint,
      onDone: () => setRerolling(false)
    })
  }

  return h(Fragment, null,
    h('div', { className: 'fd-root', style: { padding: '0 0 2px' } },
      h('div', { className: 'fd-turn-capsule', 'data-tier': tier },
        h('button', {
          type: 'button', className: 'fd-turn-head', 'aria-expanded': open ? 'true' : 'false',
          onClick: e => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
            if (covered) setPeeked(true); else setOpen(prev => !prev)
          }
        },
        h('span', { className: 'fd-turn-head-left' },
          h('span', { 'aria-hidden': 'true' }, covered ? '🎴' : '🎲'),
          h('span', { className: 'fd-turn-summary' }, formatRollSummary(roll, peeked)),
          roll.reusedOnRegenerate ? h('span', { className: 'fd-event-pill', title: (globalThis.__dshTavernT?.("fateDiceWidgets.f8574638") ?? "重新生成已复用本轮已锁定的真骰结果") }, (globalThis.__dshTavernT?.("fateDiceWidgets.4d79c56b") ?? "🔒 锁骰")) : null,
          fdRerollChip(roll),
          roll.damper ? h('span', { className: 'fd-event-pill' }, (globalThis.__dshTavernT?.("common.23ad45bb") ?? "⛓ 阻尼")) : null),
        h('span', { className: 'fd-tier-pill', 'data-tier': tier },
          covered ? (globalThis.__dshTavernT?.("fateDiceWidgets.80838b8b") ?? "点按揭晓") : (roll.tierLabel || (globalThis.__dshTavernT?.("common.0a2c91ce") ?? "结果")))),
        open ? h(Fragment, null,
          !covered ? h(Fd3DDiceStage, { roll, revealed: true, animation: record && record.animation, compact: false, animateOnMount: false, stageRef }) : null,
          fdBuildTurnDetails(record, peeked),
          !covered ? h(FdRerollActionBox, { rerollState, fate, rerolling, rerollHint, isStreaming: false, compact: false, stageRef, onReroll: manualReroll }) : null) : null)),
    children || null)
}

const fdMountedHeaderTurns = new Set()
const fdHeaderMountListeners = new Set()

function FdRerollActionBox(props) {
  const { rerollState, fate, rerolling, rerollHint, isStreaming, compact, stageRef, onReroll } = props || {}
  const state = rerollState && typeof rerollState === 'object' ? rerollState : { allowed: false }
  const safeFate = fdNormalizeFate(fate)
  const compactCls = compact ? ' is-compact' : ''
  const trigger = (mode, power) => (typeof onReroll === 'function' ? onReroll(mode, power) : undefined)
  const fateHold = useFdHoldCharge({ mode: 'fate', disabled: Boolean(rerolling), stageRef, onTrigger: trigger })
  const pushHold = useFdHoldCharge({ mode: 'push', disabled: Boolean(rerolling), stageRef, onTrigger: trigger })

  if (isStreaming) {
    return h('div', { className: 'fd-reroll-status' + compactCls },
      (globalThis.__dshTavernT?.("fateDiceWidgets.08fcdeb1") ?? "⏳ 正文正在按上述真骰结果生成；待本轮生成落盘后，可在此执行逆命重投或孤注一掷"))
  }

  if (state.allowed) {
    const remPoints = fdNumber(state.fatePoints, safeFate.points)
    const maxPoints = fdNumber(state.fateMax, safeFate.max)
    const renderBtn = (cls, hold, title, label, tag, sub) => h('button', {
      type: 'button',
      className: `fd-reroll-btn ${cls}${hold.charging ? ' is-charging' : ''}`,
      disabled: Boolean(rerolling), title, ...hold.bindProps
    },
    h('span', { className: 'fd-reroll-btn-top' },
      h('span', { className: 'fd-reroll-btn-title' }, label),
      h('span', { className: 'fd-reroll-btn-tag' }, tag)),
    h('span', { className: 'fd-reroll-btn-sub' }, sub))

    return h('div', { className: 'fd-reroll-bar' + compactCls },
      h('div', { className: 'fd-reroll-prompt' },
        h('span', null, (globalThis.__dshTavernT?.("fateDiceWidgets.e4198e70") ?? "⚡ 点按即投 · 长按按钮可蓄力聚能（每轮限 1 次）")),
        h('span', { className: 'fd-hint' }, (globalThis.__dshTavernT?.("fateDiceWidgets.0b109949") ?? "蓄力移出按钮可取消 · 重投后点「重新生成正文」生效"))),
      h('div', { className: 'fd-reroll-grid' },
        state.canFate ? renderBtn('is-fate', fateHold,
          (globalThis.__dshTavernT?.("fateDiceWidgets.ff6ad485") ?? "消耗 1 点命运点稳妥重掷（点按即投；长按按钮激活反重力星轨蓄力，松手冲霄逆命，移出按钮可无损取消）"),
          rerolling ? (globalThis.__dshTavernT?.("fateDiceWidgets.23868204") ?? "⏳ 重投中…")
            : (fateHold.charging ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.55007876", { p0: fateHold.chargePct }) : (`✦ 逆命蓄力 ${fateHold.chargePct}% · 松手改命`)) : (globalThis.__dshTavernT?.("fateDiceWidgets.538bfbb1") ?? "✦ 逆命重投")),
          (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.920e6b5e", { p0: remPoints, p1: maxPoints }) : (`-1 点 · 余 ${remPoints}/${maxPoints} ▸`)),
          (globalThis.__dshTavernT?.("fateDiceWidgets.4ffd27ed") ?? "无恶化与挂彩惩罚 · 长按反重力星轨蓄力")) : null,
        renderBtn('is-push', pushHold,
          (globalThis.__dshTavernT?.("fateDiceWidgets.acce9df7") ?? "不耗命运点强行一搏（点按即投；长按按钮激活掌心紧攥剧颤蓄力，松手雷霆猛砸，移出按钮可无损取消）"),
          rerolling ? (globalThis.__dshTavernT?.("fateDiceWidgets.79e77fba") ?? "⏳ 搏命中…")
            : (pushHold.charging ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6daf0847", { p0: pushHold.chargePct }) : (`🔥 搏命蓄力 ${pushHold.chargePct}% · 松手猛砸`)) : (globalThis.__dshTavernT?.("fateDiceWidgets.f7504aee") ?? "🔥 孤注一掷")),
          (globalThis.__dshTavernT?.("fateDiceWidgets.62a1cbf9") ?? "0 点 · 成王败寇 ▸"),
          (globalThis.__dshTavernT?.("fateDiceWidgets.6cc1e0f7") ?? "败则恶化大失败 · 长按紧攥剧颤蓄力"))),
      h('div', { className: 'fd-reroll-foot' },
        rerollHint || (globalThis.__dshTavernT?.("fateDiceWidgets.056b24f7") ?? "直接点「重新生成正文」将自动复用原骰点；不重投认栽可攒回命运点")))
  }

  if (rerollHint) return h('div', { className: 'fd-reroll-done' + compactCls }, rerollHint)
  return h('div', { className: 'fd-reroll-status' + compactCls }, `🔒 ${state.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.84e40b35") ?? "本轮骰点已锁定")}`)
}

function fdNotifyHeaderTurns() {
  fdHeaderMountListeners.forEach(fn => { try { fn() } catch {} })
}

function MediaTurnRollCapsule(props) {
  const { ui, gameId, turn, item } = props || {}
  const resolvedTurn = fdNumber(turn || (item && item.data && item.data.turn), 0)
  const [, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(v => v + 1)
    fdHeaderMountListeners.add(bump)
    return () => { fdHeaderMountListeners.delete(bump) }
  }, [])
  if (!gameId || !resolvedTurn) return null
  fdNoteActiveGameId(gameId)
  const key = `${gameId}:${resolvedTurn}`
  if (fdMountedTurnViews.has(key) || fdMountedHeaderTurns.has(key)) return null
  return h(TurnRollCapsule, { ui, gameId, turn: resolvedTurn })
}

function fdFormatCompactDice(roll) {
  if (!roll) return ''
  if (roll.autoSuccess) return (globalThis.__dshTavernT?.("fateDiceWidgets.2a26363b") ?? "免骰直通")
  if (roll.checkType === 'contest' && roll.contest) return `${roll.total}vs${roll.contest.rivalTotal}`
  if (roll.rule === 'd100') return `${roll.total}/${roll.target === undefined ? 100 : roll.target}`
  const totalMod = fdNumber(roll.totalModifier ?? ((Number(roll.skillBonus) || 0) + (Number(roll.modifier) || 0)), 0)
  const modStr = totalMod ? (totalMod > 0 ? `+${totalMod}` : String(totalMod)) : ''
  if (Array.isArray(roll.dice) && roll.dice.length > 1) return `[${roll.dice.join('+')}]${modStr}=${roll.total}`
  const raw = Array.isArray(roll.dice) && roll.dice.length === 1 ? roll.dice[0] : (roll.rawTotal ?? roll.total)
  return modStr ? `${raw}${modStr}=${roll.total}` : String(roll.total)
}

function StoryFloorDiceItem(props) {
  const { ui, gameId, turn, streaming, headSlot, panelSlot } = props || {}
  const stageRef = useRef(null)
  const [record, setRecord] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [peeked, setPeeked] = useState(false)
  const [rerolling, setRerolling] = useState(false)
  const [rerollHint, setRerollHint] = useState('')

  useEffect(() => {
    if (!turn) return undefined
    let alive = true
    const load = opts => {
      fdReadTurnBatched(ui, { gameId: gameId || '', turn, streaming: Boolean(streaming), force: Boolean(opts && opts.force) }).then(res => {
        if (!alive) return
        const data = res && res.ok ? res.data : null
        setRecord(data && typeof data === 'object' ? data : null)
      })
    }
    load()
    const watchKey = gameId || fdGetActiveGameId()
    const offs = watchKey ? [
      fdWatch(ui, watchKey, 'turn-check', data => {
        if (!alive) return
        const evTurn = fdNumber(data && data.turn, 0)
        const affected = fdInvalidateTurnCache(watchKey, evTurn)
        if (!evTurn || evTurn === fdNumber(turn, 0) || affected.includes(fdNumber(turn, 0))) load({ force: true })
      }),
      fdWatch(ui, watchKey, 'workbench-sync', data => {
        if (!alive) return
        fdNoteRuntimeFlags(watchKey, data)
        if (data && (data.settings || data.rule || data.binding)) load({ force: true })
        else if (data && data.fate) setRecord(prev => (prev && typeof prev === 'object' ? { ...prev, fate: fdNormalizeFate(data.fate) } : prev))
      }),
      fdWatch(ui, watchKey, 'live-roll', data => {
        if (!alive || !data) return
        const evTurn = fdNumber(data.turn, 0)
        if (streaming || (evTurn && evTurn === fdNumber(turn, 0))) setRecord(prev => fdRecordFromLiveEvent(watchKey, turn, data, prev) || prev)
      })
    ] : []
    return () => { alive = false; offs.forEach(off => off()) }
  }, [gameId, turn, streaming])

  const effectiveTurn = fdNumber((record && record.turn) || turn, 0)
  const hasVisibleContent = fdRecordHasPayload(record)

  useEffect(() => {
    const activeId = gameId || fdGetActiveGameId()
    if (!hasVisibleContent || !activeId || !effectiveTurn) return undefined
    const key = `${activeId}:${effectiveTurn}`
    fdMountedHeaderTurns.add(key); fdNotifyHeaderTurns()
    return () => { fdMountedHeaderTurns.delete(key); fdNotifyHeaderTurns() }
  }, [hasVisibleContent, gameId, effectiveTurn])

  if (!hasVisibleContent || !ReactDOM || typeof ReactDOM.createPortal !== 'function' || !headSlot) return null

  const roll = record.roll || null
  const judged = record.judged || null
  const setupReason = record.setupRequiredReason || ''
  const fate = fdNormalizeFate(record.fate)
  const covered = Boolean(roll && roll.hidden && !peeked)
  const isStreaming = Boolean(streaming || record.streaming)

  let tone = 'skipped'
  let pillText = (globalThis.__dshTavernT?.("fateDiceWidgets.01d9a212") ?? "骰子 · 免检定")
  let tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.4d2d7cc3") ?? "点击展开命运之骰本轮详情")

  if (roll) {
    tone = covered ? 'hidden' : fdTierOf(roll.tier)
    if (covered) {
      pillText = `暗骰 · ${roll.check || (globalThis.__dshTavernT?.("fateDiceWidgets.1ccc9bf6") ?? "感知")} · 点按偷看`
      tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.f2f44163") ?? "感知/洞察暗骰（点击揭晓并展开详情）")
    } else {
      const check = roll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")
      pillText = `真骰 · ${check} ${fdFormatCompactDice(roll)} · ${roll.tierLabel || ''}${fdRollSuffix(roll, true)}`
      tooltip = `${roll.rule || '2d6'} ${check}（难度：${roll.difficultyLabel || (globalThis.__dshTavernT?.("imagePromptStructureEditor.7cda072d") ?? "普通")}）· 命运点 ${fate.points}/${fate.max}（点击展开详情与重投）`
    }
  } else if (setupReason) {
    pillText = (globalThis.__dshTavernT?.("fateDiceWidgets.3ad261d3") ?? "真骰 · 待配决策模型")
    tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.945235e1") ?? "尚未配置决策模型 API Key（点击查看指引）")
  } else if (judged && judged.shouldRoll === false) {
    const probPart = fdSkippedProbLabel(judged)
    pillText = (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.5f9b37ab", { p0: probPart }) : (`真骰 · ${probPart}`))
    tooltip = `${judged.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.cbb15d95") ?? "本轮行动无显著不确定性，免于投骰")}（点击展开详情）`
  }

  const rerollState = record.rerollState && typeof record.rerollState === 'object'
    ? record.rerollState
    : { allowed: false, reason: (globalThis.__dshTavernT?.("fateDiceWidgets.28e08740") ?? "本轮无重投项") }

  const runManualReroll = (mode, power) => {
    if (rerolling || !effectiveTurn) return
    setRerolling(true); setRerollHint('')
    fdRunTurnReroll({
      ui, gameId: gameId || '', cacheGameId: gameId || fdGetActiveGameId(), turn: effectiveTurn, mode, power,
      animation: record && record.animation, fallbackFate: fate,
      pushHint: (globalThis.__dshTavernT?.("fateDiceWidgets.89a06eb9") ?? "已孤注一掷并同步阻尼配额！点击下方「重新生成正文」即可按新结果与代价改写剧情"),
      fateHint: (globalThis.__dshTavernT?.("fateDiceWidgets.c5a6621a") ?? "已消耗 1 点命运点逆命重投！点击下方「重新生成正文」即可按新点数改写剧情"),
      onRecord: (ok, { data, nextRoll, nextRerollState }) => setRecord(prev => ok
        ? { ...(prev || {}), roll: nextRoll, fate: data.fate || (prev && prev.fate) || fate, rerollState: nextRerollState }
        : { ...(prev || {}), fate: data.fate || (prev && prev.fate), rerollState: data.rerollState }),
      onHint: setRerollHint,
      onDone: () => setRerolling(false)
    })
  }

  const pillNode = h(FdFloorPillButton, {
    tone, expanded, tooltip, text: pillText,
    onClick: e => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
      if (covered && !peeked) { setPeeked(true); setExpanded(true) } else setExpanded(prev => !prev)
    }
  })

  const panelNode = expanded && panelSlot
    ? ReactDOM.createPortal(
      h('section', { className: 'fd-root fd-floor-panel', 'data-tone': tone, 'aria-label': (globalThis.__dshTavernT?.("fateDiceWidgets.dcec344e") ?? "命运之骰本轮裁定详情") },
        h(FdFloorPanelHead, { title: fdPanelTitle(roll, setupReason, judged, { covered }), roll, fate }),
        roll
          ? h(Fragment, null,
            h(Fd3DDiceStage, { roll, revealed: true, animation: record && record.animation, compact: true, animateOnMount: false, stageRef }),
            fdBuildTurnDetails(record, true))
          : h('div', { className: 'fd-hint' },
            setupReason
              ? (globalThis.__dshTavernT?.("fateDiceWidgets.dab206f0") ?? "请前往酒馆「设置 › 模型 › 决策模型」填写决策模型与 API Key，配置后即可自动定难并投掷真骰。")
              : ((judged && judged.reason) || (globalThis.__dshTavernT?.("fateDiceWidgets.ee990ed0") ?? "本轮行动无显著不确定性，免于投骰。"))),
        roll ? h(FdRerollActionBox, { rerollState, fate, rerolling, rerollHint, isStreaming, compact: true, stageRef, onReroll: runManualReroll }) : null),
      panelSlot)
    : null

  return h(Fragment, null, ReactDOM.createPortal(pillNode, headSlot), panelNode)
}

function fdExtractFloorTurn(article) {
  if (!article || typeof article.getAttribute !== 'function') return 0
  const legacy = fdNumber(article.getAttribute('data-legacy-turn'), 0)
  if (legacy > 0) return legacy
  const rkMatch = /^turn:(\d+)$/.exec(String(article.getAttribute('data-row-key') || ''))
  if (rkMatch && fdNumber(rkMatch[1], 0) > 0) return fdNumber(rkMatch[1], 0)
  const chatTurn = fdNumber(article.getAttribute('data-chat-turn'), 0)
  return chatTurn > 0 ? chatTurn : fdNumber(article.getAttribute('data-floor'), 0)
}

function fdEl(doc, tag, className, text, attrs, children) {
  const el = doc.createElement(tag)
  if (className) el.className = className
  if (text !== undefined && text !== null && text !== '') el.textContent = String(text)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue
      if (k === 'type' || k === 'disabled' || k === 'title') el[k] = v
      else el.setAttribute(k, String(v))
    }
  }
  if (children) {
    for (const child of children) { if (child) el.appendChild(child) }
  }
  return el
}

function fdRecordFromLiveEvent(gameId, fallbackTurn, data, prevRecord) {
  if (!data || typeof data !== 'object') return null
  const kind = String(data.kind || '')
  if (kind !== 'check' && kind !== 'skipped' && kind !== 'setup-required') return null
  return {
    gameId: gameId || (prevRecord && prevRecord.gameId) || '',
    turn: fdNumber(data.turn, fallbackTurn) || fallbackTurn || 0,
    streaming: true,
    revealTiming: data.revealTiming || (prevRecord && prevRecord.revealTiming) || 'immediate',
    animation: data.animation || (prevRecord && prevRecord.animation) || 'atelier',
    textVersion: null,
    roll: kind === 'check' && data.roll ? data.roll : null,
    rolls: kind === 'check' ? (Array.isArray(data.rolls) && data.rolls.length ? data.rolls : (data.roll ? [data.roll] : [])) : [],
    setupRequiredReason: kind === 'setup-required' ? String(data.reason || 'SETUP_REQUIRED') : null,
    judged: kind === 'skipped'
      ? { shouldRoll: false, check: String(data.check || ''), needProbability: Number.isFinite(Number(data.needProbability)) ? Number(data.needProbability) : null, reason: String(data.reason || '') }
      : ((prevRecord && prevRecord.judged) || null),
    fate: (prevRecord && prevRecord.fate) || null,
    rerollState: (prevRecord && prevRecord.rerollState) || null
  }
}

/* ------------------------------------------------------------------ *
 * 对话视口正中央的全宽宽银幕投骰剧场（与尾部胶囊彻底剥离）
 * ------------------------------------------------------------------ */
const fdFloorRollOverlays = new Set()
const fdPlayedRollAnimKeys = new Set()
const FD_FLOOR_ROLL_MAX = 1

function fdFloorRollAnimKey(roll) {
  if (!roll) return ''
  return [
    roll.rolledAt || '',
    roll.total === undefined || roll.total === null ? '' : String(roll.total),
    Array.isArray(roll.dice) ? roll.dice.join(',') : '',
    String(roll.tier || ''),
    (roll.rerollMeta && roll.rerollMeta.mode) || ''
  ].join(':')
}

function fdRememberPlayedRollKey(key) {
  if (!key) return
  fdPlayedRollAnimKeys.add(key)
  while (fdPlayedRollAnimKeys.size > 80) {
    const first = fdPlayedRollAnimKeys.values().next().value
    if (!first) break
    fdPlayedRollAnimKeys.delete(first)
  }
}

function fdResolveConversationPane(doc, hintNode) {
  if (!doc) return hintNode || null
  const isBoxVisible = node => {
    if (!node || typeof node.getBoundingClientRect !== 'function') return false
    const r = node.getBoundingClientRect()
    return r.width > 120 && r.height > 96
  }
  if (hintNode && typeof hintNode.closest === 'function') {
    const direct = hintNode.closest('[data-conversation-scroll]') || hintNode.closest('[data-conversation-content]')
    if (direct && isBoxVisible(direct)) return direct
  }
  if (typeof doc.querySelectorAll === 'function') {
    const activeId = fdGetActiveGameId()
    const scrolls = Array.from(doc.querySelectorAll('[data-conversation-scroll]')).filter(isBoxVisible)
    if (scrolls.length) {
      if (activeId) {
        const matched = scrolls.find(el => {
          const owner = el.closest && el.closest('[data-conversation-session]')
          return owner && owner.getAttribute('data-conversation-session') === activeId
        })
        if (matched) return matched
      }
      return scrolls.find(el => {
        const content = el.closest && el.closest('[data-conversation-content]')
        return !(content && String(content.className || '').includes('embedded'))
      }) || scrolls[0]
    }
    const contents = Array.from(doc.querySelectorAll('[data-conversation-content], [data-chat-flow]')).filter(isBoxVisible)
    if (contents.length) return contents[0]
  }
  return hintNode && isBoxVisible(hintNode) ? hintNode : null
}

function fdToggleNodeClass(node, cls, on) {
  if (!node || !cls) return
  const next = Boolean(on)
  if (node.classList) {
    if (next && typeof node.classList.add === 'function') { node.classList.add(cls); return }
    if (!next && typeof node.classList.remove === 'function') { node.classList.remove(cls); return }
    if (typeof node.classList.toggle === 'function') { node.classList.toggle(cls, next); return }
  }
  const list = String(node.className || '').split(/\s+/).filter(c => c && c !== cls)
  if (next) list.push(cls)
  node.className = list.join(' ')
}

function fdSetNodeCssVar(node, name, value) {
  if (!node || !node.style || !name) return
  if (value === null || value === undefined || value === '') {
    if (typeof node.style.removeProperty === 'function') node.style.removeProperty(name)
    else node.style[name] = ''
    return
  }
  const str = String(value)
  if (typeof node.style.setProperty === 'function') node.style.setProperty(name, str)
  else node.style[name] = str
}

function fdGetPrimaryFloorRollOverlay() {
  for (const ov of fdFloorRollOverlays) { if (ov && ov.wrap) return ov }
  return null
}

function fdGetActiveFloorRollStage() {
  const ov = fdGetPrimaryFloorRollOverlay()
  return ov && ov.stage ? ov.stage : null
}

function fdBuildFloorRollKickerText(roll, hidden, mode, power) {
  const checkTitle = String((roll && roll.check) || (globalThis.__dshTavernT?.("common.8af638ba") ?? "行动"))
  if (hidden) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.50a15b61", { p0: checkTitle }) : (`✦ 命运暗骰 · ${checkTitle}检定 ✦`))
  const diffTitle = roll && roll.difficultyLabel ? ` · ${roll.difficultyLabel}` : ''
  const pwrNum = Number(power) || 0
  const pwrText = pwrNum > 0.1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.4b1761fa", { p0: Math.round(pwrNum * 100) }) : (`（蓄力 ${Math.round(pwrNum * 100)}%）`)) : ''
  const rerollBadge = mode === 'push'
    ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.b69def92", { p0: pwrText }) : (` · 🔥孤注一掷${pwrText}`))
    : (mode === 'fate' ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.5fca4bfa", { p0: pwrText }) : (` · ✦逆命重投${pwrText}`)) : (pwrText ? ` · ${pwrText}` : ''))
  if (roll && roll.checkType === 'contest' && roll.contest && !rerollBadge) {
    return `⚔ 双骰交锋对抗 · ${checkTitle} vs ${roll.contest.rivalName || (globalThis.__dshTavernT?.("common.4f76b088") ?? "对手")}${diffTitle} ✦`
  }
  return (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.985c06ad", { p0: checkTitle, p1: diffTitle, p2: rerollBadge }) : (`✦ 命运真骰裁定 · ${checkTitle}检定${diffTitle}${rerollBadge} ✦`))
}

function fdPopulateFloorRollReadout(doc, readout, roll, hidden) {
  if (!doc || !readout || !roll) return
  readout.textContent = ''
  if (Array.isArray(readout.children)) readout.children.length = 0
  const checkTitle = String(roll.check || (globalThis.__dshTavernT?.("common.8af638ba") ?? "行动"))
  let formula = ''
  let tierText = roll.tierLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定")
  if (hidden) {
    formula = (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.33354090", { p0: checkTitle }) : (`${checkTitle}检定`))
    tierText = (globalThis.__dshTavernT?.("fateDiceWidgets.f0c295a6") ?? "暗骰封存")
  } else if (roll.checkType === 'contest' && roll.contest) {
    const c = roll.contest
    formula = `我方 ${roll.total} vs ${c.rivalName || (globalThis.__dshTavernT?.("common.4f76b088") ?? "对手")} ${c.rivalTotal}（z = ${c.margin > 0 ? `+${c.margin}` : String(c.margin)}）`
  } else {
    const rawDiceText = Array.isArray(roll.dice) && roll.dice.length ? `[${roll.dice.join('+')}]` : String(roll.total ?? '')
    const netMod = fdNumber(roll.totalModifier ?? (fdNumber(roll.skillBonus, 0) + fdNumber(roll.modifier, 0)), 0)
    const modText = netMod ? (netMod > 0 ? ` +${netMod}` : ` ${netMod}`) : ''
    const targetText = roll.target !== undefined && roll.target !== null
      ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.c8dbaa00", { p0: roll.rule === 'd100' ? '≤' : '≥', p1: roll.target }) : (`（目标${roll.rule === 'd100' ? '≤' : '≥'}${roll.target}）`))
      : ''
    formula = `${checkTitle} · ${roll.rule || '2d6'} ${rawDiceText}${modText} = ${roll.total}${targetText}`
  }
  readout.appendChild(fdEl(doc, 'span', 'fd-floor-roll-readout-formula', formula))
  readout.appendChild(fdEl(doc, 'span', 'fd-floor-roll-readout-tier', tierText))
}

function fdBuildFloorRollStageSpec(roll, hidden, tier) {
  const spec = fdSafe(() => FD3D.rollToStageSpec({ ...roll, hidden }, false), null)
  /* 宽银幕剧场慢镜：0.58x 舒展抛物线 + 落地凝滞慢镜，骰子飞行与碰撞弹跳约 2.7s */
  if (spec) return { ...spec, pace: 0.58 }
  return {
    diceSpecs: [{ meshKey: 'd20', sides: 20, targetValue: Math.max(1, Math.min(20, fdNumber(roll && roll.total, 1))) }],
    tier, mode: hidden ? 'hidden' : 'normal', total: fdNumber(roll && roll.total, 0),
    checkName: (roll && roll.check) || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定"),
    pace: 0.58
  }
}

function fdTeardownFloorRollOverlay(ov) {
  if (!ov) return
  fdSafe(() => fdClearTimers(ov.timers))
  fdSafe(() => fdClearTimers(ov.exitTimers))
  fdSafe(() => { if (ov.safetyTimer) clearTimeout(ov.safetyTimer) })
  fdSafe(() => { if (ov.ro) ov.ro.disconnect() })
  fdSafe(() => { if (ov.offWinResize) ov.offWinResize() })
  fdSafe(() => ov.stage.stop())
  fdSafe(() => { if (ov.wrap.parentNode) ov.wrap.parentNode.removeChild(ov.wrap) })
  fdFloorRollOverlays.delete(ov)
  if (typeof fdSyncPreSendGateLayout === 'function') fdSafe(() => fdSyncPreSendGateLayout())
}

function fdDisposeFloorRollOverlay(entry) {
  if (!entry || !entry.rollOverlay) return
  const ov = entry.rollOverlay
  entry.rollOverlay = null
  fdTeardownFloorRollOverlay(ov)
}

function fdPlayFloorRollAnim(article, entry, roll, animationPref, options) {
  if (!roll || roll.autoSuccess || (entry && entry.disposed)) return false
  const baseKey = fdFloorRollAnimKey(roll)
  const eventKey = options && options.eventKey ? String(options.eventKey) : ''
  const dedupKey = eventKey || baseKey
  const forceGatePin = Boolean(options && options.forceGatePin)
  const rememberKeys = () => {
    fdRememberPlayedRollKey(dedupKey)
    if (baseKey && baseKey !== dedupKey) fdRememberPlayedRollKey(baseKey)
  }

  const existingOv = fdGetPrimaryFloorRollOverlay()
  if (existingOv && baseKey && existingOv.baseKey === baseKey) {
    if (forceGatePin && typeof existingOv.setGatePinned === 'function') existingOv.setGatePinned(true)
    rememberKeys()
    return true
  }

  if (!forceGatePin) {
    if (entry && baseKey && entry.rollAnimKey === baseKey) return false
    if (dedupKey && fdPlayedRollAnimKeys.has(dedupKey)) return false
    if (baseKey && !eventKey && fdPlayedRollAnimKeys.has(baseKey)) return false
  }

  const pref = String(animationPref || fdGetCachedAnimationPref() || 'atelier')
  const hidden = Boolean(roll.hidden)
  const mode = FD3D.resolveThemeMode(roll, hidden)
  const theme = fdSafe(() => FD3D.resolveTheme(pref, mode, hidden), null)
  const supported = Boolean(theme) && (Boolean(options && options._testForceSupported) || fdSafe(() => FD3D.canUseWebGL2(), false))
  if (!supported) return false

  const doc = (article && article.ownerDocument) || (typeof document !== 'undefined' ? document : null)
  const mountHost = (doc && doc.body && typeof doc.body.appendChild === 'function')
    ? doc.body
    : (article && typeof article.appendChild === 'function' ? article : null)
  if (!doc || !mountHost) return false

  const tier = hidden ? 'hidden' : fdTierOf(roll.tier)
  const spec = fdBuildFloorRollStageSpec(roll, hidden, tier)
  const rawPower = fdNumber(options && options.power, 0)
  const gatePower = rawPower > 0 ? 0 : (typeof fdConsumePreSendGatePower === 'function' ? fdConsumePreSendGatePower() : 0)
  const power = Math.max(0, Math.min(1, rawPower || gatePower || 0))

  /* 若当前剧场仍敞开（例如发前逆命弹窗刚刚触发了重投），直接在已展开的剧场内无缝抛入新骰 */
  if (existingOv && existingOv.stage && (existingOv.wrap.isConnected || existingOv.wrap.parentNode)) {
    if (typeof fdNotifyPreSendGateRerollLaunched === 'function') fdSafe(() => fdNotifyPreSendGateRerollLaunched(roll))
    if (existingOv.entry && existingOv.entry !== entry && existingOv.entry.rollOverlay === existingOv) existingOv.entry.rollOverlay = null
    if (entry) {
      if (entry.rollOverlay && entry.rollOverlay !== existingOv) fdDisposeFloorRollOverlay(entry)
      entry.rollOverlay = existingOv
      entry.rollAnimKey = baseKey
    }
    existingOv.rethrow({ entry, article, roll, hidden, mode, tier, theme, spec, power, baseKey, forceGatePin })
    rememberKeys()
    return true
  }

  if (entry) fdDisposeFloorRollOverlay(entry)
  while (fdFloorRollOverlays.size >= FD_FLOOR_ROLL_MAX) {
    const oldest = fdFloorRollOverlays.values().next().value
    if (!oldest) break
    fdTeardownFloorRollOverlay(oldest)
  }

  const canvas = fdEl(doc, 'canvas', 'fd-3d-canvas fd-floor-roll-canvas')
  const kicker = fdEl(doc, 'div', 'fd-floor-roll-kicker', fdBuildFloorRollKickerText(roll, hidden, mode, power))
  const readout = fdEl(doc, 'div', 'fd-floor-roll-readout')
  fdPopulateFloorRollReadout(doc, readout, roll, hidden)
  const wrap = fdEl(doc, 'div', 'fd-floor-roll-overlay', '', { 'aria-hidden': 'true', 'data-tier': tier, 'data-skin': theme && theme.id ? theme.id : null }, [
    fdEl(doc, 'div', 'fd-floor-roll-backdrop'),
    fdEl(doc, 'div', 'fd-floor-roll-stage-mask', '', null, [canvas]),
    fdEl(doc, 'div', 'fd-floor-roll-rail is-top'),
    fdEl(doc, 'div', 'fd-floor-roll-rail is-bottom'),
    kicker,
    readout
  ])

  const initialPinned = Boolean(forceGatePin || (typeof fdIsPreSendGateHoldingOverlay === 'function' && fdIsPreSendGateHoldingOverlay()))
  if (initialPinned) fdToggleNodeClass(wrap, 'has-presend-gate', true)

  let paneEl = null
  const ov = {
    doc, article: article || null, entry: entry || null, baseKey, wrap, kicker, readout,
    stage: null, timers: [], exitTimers: [], safetyTimer: 0, ro: null, offWinResize: null,
    settled: false, closing: false, exitDeferred: false, pinnedByGate: initialPinned,
    dockBottomPx: 0, paneLeftPx: 0, paneWidthPx: 0
  }

  ov.isHeldByGate = () => Boolean(ov.pinnedByGate || (typeof fdIsPreSendGateHoldingOverlay === 'function' && fdIsPreSendGateHoldingOverlay()))
  ov.clearExitTimers = () => { fdClearTimers(ov.exitTimers); ov.closing = false; fdToggleNodeClass(wrap, 'is-fading', false) }

  ov.scheduleExit = afterMs => {
    const deferIfHeld = () => {
      if (!ov.isHeldByGate()) return false
      ov.exitDeferred = true; ov.clearExitTimers(); return true
    }
    if (deferIfHeld() || ov.closing) return
    ov.closing = true; ov.exitDeferred = false
    const delay = Math.max(0, Number(afterMs) || 0)
    ov.exitTimers.push(setTimeout(() => {
      if (!fdFloorRollOverlays.has(ov) || deferIfHeld()) return
      fdToggleNodeClass(wrap, 'is-fading', true)
    }, delay))
    ov.exitTimers.push(setTimeout(() => {
      if (!fdFloorRollOverlays.has(ov) || deferIfHeld()) return
      if (ov.entry && ov.entry.rollOverlay === ov) ov.entry.rollOverlay = null
      fdTeardownFloorRollOverlay(ov)
    }, delay + 880))
  }

  ov.armSafetyTimer = powerVal => {
    if (ov.safetyTimer) { clearTimeout(ov.safetyTimer); ov.safetyTimer = 0 }
    const baseMs = (theme && theme.id === 'monogatari') ? 15000 : 7200
    ov.safetyTimer = setTimeout(() => {
      ov.safetyTimer = 0
      if (!fdFloorRollOverlays.has(ov)) return
      ov.settled = true
      fdToggleNodeClass(wrap, 'is-settled', true)
      ov.scheduleExit(0)
    }, baseMs + Math.round(Math.max(0, Number(powerVal) || 0) * 500))
  }

  if (typeof wrap.addEventListener === 'function') {
    wrap.addEventListener('pointerdown', () => {
      if (ov.stage && typeof ov.stage.skipMonogatariIntro === 'function') ov.stage.skipMonogatariIntro()
    })
  }

  const syncPaneGeometry = () => {
    paneEl = fdResolveConversationPane(doc, ov.article)
    const winW = (typeof window !== 'undefined' && Number(window.innerWidth)) || 1280
    const winH = (typeof window !== 'undefined' && Number(window.innerHeight)) || 820
    let paneLeft = 0, paneTop = 0, paneWidth = winW, paneHeight = winH, hasPane = false
    if (paneEl && typeof paneEl.getBoundingClientRect === 'function') {
      const r = paneEl.getBoundingClientRect()
      if (r.width > 120 && r.height > 96) { paneLeft = r.left; paneTop = r.top; paneWidth = r.width; paneHeight = r.height; hasPane = true }
    }
    const held = ov.isHeldByGate()
    fdToggleNodeClass(wrap, 'has-presend-gate', held)
    const measuredH = Number(wrap.offsetHeight) || (typeof wrap.getBoundingClientRect === 'function' ? Number(wrap.getBoundingClientRect().height) : 0)
    const fallbackH = held ? Math.min(326, Math.max(232, Math.round(winH * 0.34))) : Math.min(385, Math.max(290, Math.round(winH * 0.42)))
    const stageH = Math.max(180, Math.round(measuredH || fallbackH))

    if (held) {
      const gateCardH = typeof fdMeasurePreSendGateCardHeight === 'function' ? fdMeasurePreSendGateCardHeight() : 204
      const gapPx = 4
      const stageTop = Math.round(Math.max(8, Math.min(Math.max(8, winH - 12 - gateCardH - gapPx - stageH), paneTop + (paneHeight - stageH - gapPx - gateCardH) * 0.5)))
      wrap.style.left = `${Math.round(paneLeft)}px`
      wrap.style.width = `${Math.round(paneWidth)}px`
      wrap.style.top = `${Math.round(stageTop + stageH * 0.5)}px`
      ov.dockBottomPx = stageTop + stageH + gapPx
      ov.paneLeftPx = Math.round(paneLeft)
      ov.paneWidthPx = Math.round(paneWidth)
      if (typeof fdApplyPreSendGateDockGeometry === 'function') {
        fdApplyPreSendGateDockGeometry({ docked: true, left: ov.paneLeftPx, width: ov.paneWidthPx, top: ov.dockBottomPx })
      }
      return
    }

    wrap.style.left = hasPane ? `${Math.round(paneLeft)}px` : '0px'
    wrap.style.width = hasPane ? `${Math.round(paneWidth)}px` : '100vw'
    wrap.style.top = hasPane ? `${Math.round(paneTop + paneHeight / 2)}px` : '50%'
    ov.paneLeftPx = hasPane ? Math.round(paneLeft) : 0
    ov.paneWidthPx = Math.round(hasPane ? paneWidth : winW)
    ov.dockBottomPx = Math.round((hasPane ? paneTop + paneHeight / 2 : winH / 2) + stageH * 0.40 + 8)
  }
  ov.syncGeometry = syncPaneGeometry

  const syncAndDraw = () => {
    syncPaneGeometry()
    fdSafe(() => { if (ov.stage) { ov.stage.resize(); ov.stage.renderSingleFrame() } })
  }

  ov.setGatePinned = (pinned, releaseOpts) => {
    const nextPinned = Boolean(pinned)
    ov.pinnedByGate = nextPinned
    if (ov.stage) ov.stage.pinSettled = nextPinned
    if (nextPinned) ov.clearExitTimers()
    syncAndDraw()
    if (!nextPinned && ov.settled) {
      ov.scheduleExit(releaseOpts && typeof releaseOpts.exitDelayMs === 'number' ? releaseOpts.exitDelayMs : 260)
    }
  }

  ov.rethrow = next => {
    ov.entry = next.entry || null
    if (next.article) ov.article = next.article
    ov.baseKey = next.baseKey || ''
    ov.settled = false; ov.exitDeferred = false
    ov.clearExitTimers(); fdClearTimers(ov.timers)
    ov.pinnedByGate = Boolean(next.forceGatePin || (typeof fdIsPreSendGateHoldingOverlay === 'function' && fdIsPreSendGateHoldingOverlay()))
    if (ov.stage) ov.stage.pinSettled = ov.pinnedByGate
    fdToggleNodeClass(wrap, 'is-open', true)
    fdToggleNodeClass(wrap, 'is-settled', false)
    fdToggleNodeClass(wrap, 'is-fading', false)
    fdToggleNodeClass(wrap, 'has-presend-gate', ov.pinnedByGate)
    wrap.setAttribute('data-tier', next.tier)
    if (next.theme && next.theme.id) wrap.setAttribute('data-skin', next.theme.id)
    kicker.textContent = fdBuildFloorRollKickerText(next.roll, next.hidden, next.mode, next.power)
    fdPopulateFloorRollReadout(doc, readout, next.roll, next.hidden)
    fdSafe(() => {
      ov.stage.setTheme(next.theme)
      syncPaneGeometry()
      ov.stage.resize()
      const launchPower = Math.max(0, Number(next.power) || 0)
      if (launchPower > 0.1 && typeof ov.stage.releaseButtonCharge === 'function') {
        ov.stage.releaseButtonCharge(next.spec, launchPower)
      } else {
        if (ov.stage.charging && typeof ov.stage.cancelButtonCharge === 'function') ov.stage.cancelButtonCharge()
        ov.stage.throwDice(next.spec)
      }
    })
    ov.armSafetyTimer(next.power)
  }

  syncPaneGeometry()
  mountHost.appendChild(wrap)

  let stage = null
  try {
    const StageCtor = (options && options._testStageCtor) || FD3D.SharedBlitDiceStage
    stage = new StageCtor(canvas, {
      audio: FD3D.getAudio(), banner: false, compact: false, theater: true,
      onRollSettled: () => {
        if (!fdFloorRollOverlays.has(ov)) return
        ov.settled = true
        fdToggleNodeClass(wrap, 'is-open', true)
        fdToggleNodeClass(wrap, 'is-settled', true)
        ov.scheduleExit(2450)
      }
    })
    stage.pinSettled = ov.pinnedByGate
    stage.setTheme(theme)
    ov.stage = stage
  } catch {
    fdSafe(() => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap) })
    return false
  }

  if (entry) { entry.rollOverlay = ov; entry.rollAnimKey = baseKey }
  rememberKeys()
  fdFloorRollOverlays.add(ov)

  const handleResize = () => { if (fdFloorRollOverlays.has(ov)) syncAndDraw() }
  ov.offWinResize = fdOn(typeof window !== 'undefined' ? window : null, 'resize', handleResize)
  if (paneEl && typeof ResizeObserver === 'function') {
    fdSafe(() => { ov.ro = new ResizeObserver(handleResize); ov.ro.observe(paneEl) })
  }

  /* 第 0 帧先把宽银幕台面点亮，随裂隙拉开 180ms 后双翼抛入真骰 */
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(handleResize)
  else setTimeout(handleResize, 16)

  ov.timers.push(setTimeout(() => {
    if (!fdFloorRollOverlays.has(ov)) return
    fdSafe(() => {
      syncPaneGeometry()
      stage.resize()
      if (power > 0.1 && typeof stage.releaseButtonCharge === 'function') stage.releaseButtonCharge(spec, power)
      else stage.throwDice(spec)
    })
  }, 180))

  ov.armSafetyTimer(power)
  return true
}

function fdEnsureFloorRollForGate(payload) {
  let ov = fdGetPrimaryFloorRollOverlay()
  if (!ov && payload && payload.tier && typeof fdRollFromGatePayload === 'function') {
    const gateRoll = fdRollFromGatePayload(payload)
    if (gateRoll) {
      fdPlayFloorRollAnim(null, null, gateRoll, payload.animation || '', { forceGatePin: true })
      ov = fdGetPrimaryFloorRollOverlay()
    }
  }
  if (ov && typeof ov.setGatePinned === 'function') ov.setGatePinned(true)
  return ov
}

function fdReleaseFloorRollOverlayFromGate(options) {
  const ov = fdGetPrimaryFloorRollOverlay()
  if (!ov) return
  if (ov.stage && ov.stage.charging && !(options && options.keepStageCharge)) fdSafe(() => ov.stage.cancelButtonCharge())
  if (typeof ov.setGatePinned === 'function') ov.setGatePinned(false, options)
}

/* 纯原生 DOM 楼层顶栏挂载：不依赖宿主未暴露的 react-dom/client，任何浏览器页面加载即刻生效 */
function fdMountImperativeFloorHeaders(ui) {
  if (typeof document === 'undefined' || !document.body || typeof MutationObserver !== 'function') return fdNoop
  const doc = document
  const entries = new Map()
  let rafId = 0, disposed = false, watchedGameId = '', latestLiveEvent = null, stopWatches = fdNoop

  const clearMountedKey = entry => {
    if (!entry.mountedKey) return
    fdMountedHeaderTurns.delete(entry.mountedKey)
    entry.mountedKey = ''
    fdNotifyHeaderTurns()
  }

  const disposeStage = entry => {
    entry.stage3d?.stop()
    entry.stage3d = null
    entry.stageWrapEl = null
    entry.lastStageRollKey = ''
  }

  const disposeEntry = entry => {
    entry.disposed = true
    if (entry.retryTimer) clearTimeout(entry.retryTimer)
    disposeStage(entry)
    clearMountedKey(entry)
    /* 切宿主（流式 head -> 结算后 tailActions）绝不能中断正在对话中央播放的投骰剧场 */
    entry.rollOverlay = null
    fdSafe(() => { if (entry.headSlot.parentNode) entry.headSlot.parentNode.removeChild(entry.headSlot) })
    fdSafe(() => { if (entry.panelSlot.parentNode) entry.panelSlot.parentNode.removeChild(entry.panelSlot) })
  }

  const refreshAll = opts => {
    if (disposed) return
    entries.forEach(entry => { entry.retryCount = 0; loadEntry(entry, opts) })
  }

  const refreshTurns = (affectedTurns, opts) => {
    if (disposed) return
    const turnSet = new Set((affectedTurns || []).map(t => fdNumber(t, 0)).filter(t => t > 0))
    entries.forEach(entry => {
      if (entry.streaming || (entry.record && entry.record.rerollState && entry.record.rerollState.allowed) || turnSet.has(entry.turn)) {
        entry.retryCount = 0; loadEntry(entry, opts)
      }
    })
  }

  const applyLiveEventToStreamingEntries = (gameId, data) => {
    if (disposed || !data || typeof data !== 'object') return false
    let matched = false
    entries.forEach(entry => {
      if (!entry.streaming) return
      const optimistic = fdRecordFromLiveEvent(gameId, entry.turn, data, entry.record)
      if (!optimistic) return
      matched = true
      if (entry.retryTimer) { clearTimeout(entry.retryTimer); entry.retryTimer = 0 }
      entry.retryCount = FD_STREAM_POLL_DELAYS.length
      entry.record = optimistic
      entry.gotLiveStreamRecord = true
      const evTurn = fdNumber(data.turn, 0)
      const deferReveal = data.revealTiming === 'stream-end' && !(typeof fdIsPreSendGateHoldingOverlay === 'function' && fdIsPreSendGateHoldingOverlay())
      if (optimistic.roll && !deferReveal && (!evTurn || !entry.turn || evTurn === entry.turn)) {
        fdPlayFloorRollAnim(entry.article, entry, optimistic.roll, data.animation)
      }
      renderEntry(entry)
    })
    return matched
  }

  const bindGameWatches = nextId => {
    const id = String(nextId || '').trim()
    if (!id || id === watchedGameId || disposed) return
    if (watchedGameId && watchedGameId !== id) Array.from(fdFloorRollOverlays).forEach(fdTeardownFloorRollOverlay)
    stopWatches()
    watchedGameId = id; latestLiveEvent = null
    let lastObservedTurn = 0, lastObservedSettled = true

    const offs = [
      fdWatch(ui, id, 'turn-check', data => {
        const evTurn = fdNumber(data && data.turn, 0)
        const affected = fdInvalidateTurnCache(id, evTurn)
        if (evTurn > 0 || affected.length > 0) refreshTurns(affected, { force: true })
        else refreshAll({ force: true })
      }),
      fdWatch(ui, id, 'live-roll', data => {
        latestLiveEvent = data && typeof data === 'object' ? { gameId: id, data } : null
        if (!data || typeof data !== 'object') return
        if (data.kind === 'check' && data.roll) {
          const ts = fdNumber(data.emittedAt, fdNumber(data.roll.rolledAt, 0))
          if ((!ts || Math.abs(Date.now() - ts) < 25000) && data.revealTiming !== 'stream-end') {
            fdPlayFloorRollAnim(null, null, data.roll, data.animation, { eventKey: data.id || '' })
          }
          if (!data.roll.hidden && (data.roll.tier === 'failure' || data.roll.tier === 'fumble')
            && typeof fdProbePreSendGate === 'function'
            && (typeof fdMayNeedPreSendGate !== 'function' || fdMayNeedPreSendGate(id))) {
            setTimeout(() => fdProbePreSendGate(id), 60)
            setTimeout(() => fdProbePreSendGate(id), 260)
          }
        }
        const matched = applyLiveEventToStreamingEntries(id, data)
        const evTurn = fdNumber(data.turn, 0)
        if (!matched && evTurn > 0) refreshTurns([evTurn], { force: true })
      }),
      fdWatch(ui, id, 'workbench-sync', data => {
        fdNoteRuntimeFlags(id, data)
        if (data && (data.settings || data.rule || data.binding)) { fdInvalidateTurnCache(id); refreshAll({ force: true }); return }
        if (data && data.fate) {
          const nextFate = fdNormalizeFate(data.fate)
          entries.forEach(entry => {
            if (!entry.record || typeof entry.record !== 'object') return
            entry.record = { ...entry.record, fate: nextFate }
            if (entry.record.rerollState && entry.record.rerollState.allowed) {
              entry.record.rerollState = { ...entry.record.rerollState, fatePoints: nextFate.points, fateMax: nextFate.max, canFate: nextFate.points > 0 }
            }
            renderEntry(entry)
          })
        }
      })
    ]
    if (ui && typeof ui.watchTurnState === 'function') {
      fdSafe(() => {
        const stopTurnState = ui.watchTurnState(id, st => {
          if (fdIsEnabledForGame(id) === false) return
          const nextTurn = fdNumber(st && st.turn, 0), nextSettled = Boolean(st && st.settled)
          const settledChanged = nextSettled && (!lastObservedSettled || (nextTurn > 0 && nextTurn !== lastObservedTurn))
          lastObservedTurn = nextTurn; lastObservedSettled = nextSettled
          if (settledChanged) {
            const affected = fdInvalidateTurnCache(id, nextTurn)
            refreshTurns(affected.length ? affected : [nextTurn], { force: true })
          }
        })
        if (typeof stopTurnState === 'function') offs.push(stopTurnState)
      })
    }
    stopWatches = () => offs.forEach(off => off())
    refreshAll()
  }

  const offGameSub = fdSubscribeActiveGameId(bindGameWatches)
  const offWindowEvents = fdOn(typeof window !== 'undefined' ? window : null, FD_STORY_EVENTS, ev => {
    const sid = ev && ev.detail && ev.detail.sessionId
    const prevId = watchedGameId
    if (sid) fdNoteActiveGameId(String(sid))
    if (disposed) return
    schedule()
    if (ev && ev.type === 'dsh-tavern-session-changed' && (!sid || String(sid).trim() === prevId)) {
      entries.forEach(entry => { if (!entry.loadedOnce) { entry.retryCount = 0; loadEntry(entry) } })
    }
  })

  if (fdGetActiveGameId()) bindGameWatches(fdGetActiveGameId())
  else if (typeof fdBootstrapActiveGame === 'function') fdBootstrapActiveGame(ui)
  else fdCall(ui, FD_RPC.status, {}).then(res => {
    const active = res && res.ok && res.data && (res.data.activeGameId || res.data.gameId)
    if (active) fdNoteActiveGameId(String(active))
  })

  const makeDomPill = ({ tone, expanded, tooltip, ariaLabel, text, onClick }) => {
    const btn = fdEl(doc, 'button', 'fd-floor-pill', '', {
      type: 'button', 'data-tone': tone,
      'data-expanded': expanded ? 'true' : null,
      'aria-expanded': expanded !== undefined ? (expanded ? 'true' : 'false') : null,
      title: tooltip, 'aria-label': ariaLabel || text
    }, [
      fdEl(doc, 'span', 'fd-floor-dot', '', { 'aria-hidden': 'true' }),
      fdEl(doc, 'span', 'fd-floor-pill-icon', '', { 'aria-hidden': 'true' }),
      fdEl(doc, 'span', 'fd-floor-pill-text', text)
    ])
    if (onClick) btn.addEventListener('click', onClick)
    return btn
  }

  function renderEntry(entry) {
    if (disposed) return
    const { headSlot, panelSlot, record } = entry
    headSlot.textContent = ''; panelSlot.textContent = ''

    const hasRecordPayload = fdRecordHasPayload(record)
    const pluginActive = fdIsEnabledForGame(watchedGameId || fdGetActiveGameId()) !== false && !(record && (record.enabled === false || record.autoCheck === false))
    const awaitingLiveRoll = Boolean(pluginActive && entry.streaming && (!hasRecordPayload || (record.streaming !== true && !entry.gotLiveStreamRecord)))
    if (!awaitingLiveRoll && !hasRecordPayload) { disposeStage(entry); clearMountedKey(entry); return }

    if (awaitingLiveRoll) {
      disposeStage(entry)
      headSlot.appendChild(makeDomPill({
        tone: 'skipped',
        tooltip: (globalThis.__dshTavernT?.("fateDiceWidgets.f6694f0b") ?? "命运之骰正在读取本轮情境并投掷真骰…"),
        ariaLabel: (globalThis.__dshTavernT?.("fateDiceWidgets.c0bd68ce") ?? "真骰定难中…"),
        text: (globalThis.__dshTavernT?.("fateDiceWidgets.e0e43633") ?? "🎲 真骰定难中…")
      }))
      return
    }

    const effectiveTurn = fdNumber((record && record.turn) || entry.turn, 0)
    const activeId = fdGetActiveGameId()
    const nextKey = activeId && effectiveTurn ? `${activeId}:${effectiveTurn}` : ''
    if (nextKey !== entry.mountedKey) {
      clearMountedKey(entry)
      if (nextKey) { entry.mountedKey = nextKey; fdMountedHeaderTurns.add(nextKey); fdNotifyHeaderTurns() }
    }

    const roll = record.roll || null
    const judged = record.judged || null
    const setupReason = record.setupRequiredReason || ''
    const fate = fdNormalizeFate(record.fate)
    const isStreaming = Boolean(entry.streaming || record.streaming)
    const delayedCover = Boolean(roll && !roll.autoSuccess && record.revealTiming === 'stream-end' && isStreaming)
    const covered = Boolean(roll && ((roll.hidden && !entry.peeked) || delayedCover))

    let tone = 'skipped'
    let pillText = (globalThis.__dshTavernT?.("fateDiceWidgets.9520f188") ?? "真骰 · 免检定")
    let tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.4d2d7cc3") ?? "点击展开命运之骰本轮详情")

    if (roll) {
      tone = covered ? 'hidden' : fdTierOf(roll.tier)
      if (delayedCover) {
        pillText = `🎲 ${roll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")} · 待正文落定揭晓`
        tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.100b8732") ?? "已设置随正文落定揭晓（点击可提前偷看，或待正文写完自动播骰）")
      } else if (covered) {
        pillText = `暗骰 · ${roll.check || (globalThis.__dshTavernT?.("fateDiceWidgets.1ccc9bf6") ?? "感知")} · 点按偷看`
        tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.f2f44163") ?? "感知/洞察暗骰（点击揭晓并展开详情）")
      } else {
        const check = roll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")
        pillText = `🎲 ${check} ${fdFormatCompactDice(roll)} · ${roll.tierLabel || ''}${fdRollSuffix(roll, false)}`
        tooltip = `${roll.rule || '2d6'} ${check}（难度：${roll.difficultyLabel || (globalThis.__dshTavernT?.("imagePromptStructureEditor.7cda072d") ?? "普通")}）· ✦ 命运点 ${fate.points}/${fate.max}（点击展开详情与重投）`
      }
    } else if (setupReason) {
      pillText = (globalThis.__dshTavernT?.("fateDiceWidgets.ad590e0b") ?? "🎲 待配决策模型")
      tooltip = (globalThis.__dshTavernT?.("fateDiceWidgets.945235e1") ?? "尚未配置决策模型 API Key（点击查看指引）")
    } else if (judged && judged.shouldRoll === false) {
      pillText = `🎲 ${fdSkippedProbLabel(judged)}`
      tooltip = `${judged.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.cbb15d95") ?? "本轮行动无显著不确定性，免于投骰")}（点击展开详情）`
    }

    headSlot.appendChild(makeDomPill({
      tone, expanded: entry.expanded, tooltip, text: pillText,
      onClick: e => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
        if (covered && !entry.peeked) { entry.peeked = true; entry.expanded = true }
        else entry.expanded = !entry.expanded
        renderEntry(entry)
      }
    }))

    if (!entry.expanded) {
      disposeStage(entry)
      return
    }

    const rolls = fdRecordRolls(record)
    const activeIdx = rolls.length > 1 ? Math.max(0, Math.min(rolls.length - 1, fdNumber(entry.selectedRollIdx, 0))) : 0
    const activeRoll = rolls[activeIdx] || roll
    const panel = fdEl(doc, 'section', 'fd-root fd-floor-panel', '', { 'data-tone': tone, 'aria-label': (globalThis.__dshTavernT?.("fateDiceWidgets.dcec344e") ?? "命运之骰本轮裁定详情") })

    const pTags = fdEl(doc, 'div', 'fd-floor-panel-tags', '', null, [
      activeRoll ? fdEl(doc, 'span', 'fd-floor-tag', String(activeRoll.rule || '2d6')) : null,
      activeRoll && activeRoll.difficultyLabel ? fdEl(doc, 'span', 'fd-floor-tag', (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.b7db2bdb", { p0: activeRoll.difficultyLabel }) : (`难度：${activeRoll.difficultyLabel}`))) : null,
      activeRoll && activeRoll.damper ? fdEl(doc, 'span', 'fd-floor-tag', `⛓ ${activeRoll.damper.quotaLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.28880e52") ?? "阻尼联动")}`) : null,
      fdEl(doc, 'span', 'fd-floor-tag', (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.254b2fa6", { p0: fate.points, p1: fate.max }) : (`✦ 命运点 ${fate.points}/${fate.max}`)))
    ])
    panel.appendChild(fdEl(doc, 'div', 'fd-floor-panel-head', '', null, [
      fdEl(doc, 'strong', 'fd-floor-panel-title', fdPanelTitle(activeRoll, setupReason, judged, { multiPrefix: rolls.length > 1 ? `${activeIdx + 1}/${rolls.length}` : '' })),
      pTags
    ]))

    if (rolls.length > 1) {
      const tabBar = fdEl(doc, 'div', 'fd-multi-tabs')
      rolls.forEach((item, idx) => {
        const tabBtn = fdEl(doc, 'button', 'fd-multi-tab' + (idx === activeIdx ? ' is-active' : ''),
          `#${idx + 1} ${item.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")} · ${item.hidden && !entry.peeked ? (globalThis.__dshTavernT?.("common.7d532117") ?? "暗骰") : (item.tierLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定"))}`,
          { type: 'button', 'data-tier': item.hidden && !entry.peeked ? 'hidden' : fdTierOf(item.tier) })
        tabBtn.addEventListener('click', e => { e.stopPropagation(); entry.selectedRollIdx = idx; entry.lastStageRollKey = ''; renderEntry(entry) })
        tabBar.appendChild(tabBtn)
      })
      panel.appendChild(tabBar)
    }

    if (!activeRoll) disposeStage(entry)
    if (activeRoll) {
      const animPref = (record && record.animation) || fdGetCachedAnimationPref()
      const theme3d = FD3D.resolveTheme(animPref, String(animPref || 'atelier') === 'bounce' ? 'normal' : FD3D.resolveThemeMode(activeRoll, false), false)
      if (theme3d && FD3D.canUseWebGL2()) {
        if (!entry.stageWrapEl || !entry.stage3d) {
          const cv = fdEl(doc, 'canvas', 'fd-3d-canvas', '', { 'aria-hidden': 'true' })
          entry.stageWrapEl = fdEl(doc, 'div', 'fd-3d-stage is-compact', '', null, [cv])
          entry.stage3d = new FD3D.SharedBlitDiceStage(cv, { audio: FD3D.getAudio(), banner: false, compact: true })
          entry.lastStageRollKey = ''
        }
        panel.appendChild(entry.stageWrapEl)
        const rKey = `${activeIdx}:${activeRoll.rolledAt || ''}:${activeRoll.total || ''}:${(activeRoll.dice || []).join(',')}`
        const spec = FD3D.rollToStageSpec({ ...activeRoll, hidden: false }, false)
        entry.stage3d.setTheme(theme3d)
        if (spec && entry.lastStageRollKey !== rKey) {
          entry.lastStageRollKey = rKey
          const stage = entry.stage3d
          requestAnimationFrame(() => { if (entry.stage3d === stage) { stage.resize(); stage.setStaticRoll(spec) } })
        }
      } else disposeStage(entry)

      const dl = fdEl(doc, 'dl', 'fd-turn-details')
      const addRow = (label, value) => { dl.appendChild(fdEl(doc, 'dt', 'fd-turn-dt', label)); dl.appendChild(fdEl(doc, 'dd', 'fd-turn-dd', value)) }
      if (activeRoll.attempt) addRow((globalThis.__dshTavernT?.("fateDiceWidgets.3fa8d9fa") ?? "判定动作"), activeRoll.attempt)
      if (activeRoll.autoSuccess) {
        addRow((globalThis.__dshTavernT?.("fateDiceWidgets.2a26363b") ?? "免骰直通"), `⚡ 能力稳压「${activeRoll.difficultyLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.d293c4d7") ?? "容易")}」（保底 ${activeRoll.total} ≥ 目标 ${activeRoll.target === undefined ? '—' : activeRoll.target}）· 直接达成`)
      } else if (activeRoll.checkType === 'contest' && activeRoll.contest) {
        const c = activeRoll.contest
        addRow((globalThis.__dshTavernT?.("common.a5e2e3b3") ?? "交锋对抗"), `我方 ${activeRoll.rule || '2d6'} [${(activeRoll.dice || []).join(', ')}] = ${activeRoll.total} vs ${c.rivalName || (globalThis.__dshTavernT?.("common.4f76b088") ?? "对手")} [${(c.rivalDice || []).join(', ')}] = ${c.rivalTotal}（差值 z = ${c.margin > 0 ? `+${c.margin}` : String(c.margin)}）`)
      } else {
        addRow((globalThis.__dshTavernT?.("fateDiceWidgets.024fcbb1") ?? "骰面算式"),
          (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.9672b270", { p0: activeRoll.rule || '2d6', p1: (activeRoll.dice || []).join(', '), p2: activeRoll.total, p3: activeRoll.rule === 'd100' ? ' ≤ ' : ' ≥ ', p4: activeRoll.target === undefined ? '—' : activeRoll.target }) : (`${activeRoll.rule || '2d6'} 原骰 [${(activeRoll.dice || []).join(', ')}] = ${activeRoll.total}（目标${activeRoll.rule === 'd100' ? ' ≤ ' : ' ≥ '}${activeRoll.target === undefined ? '—' : activeRoll.target}）`)))
      }
      const skillBonus = fdNumber((activeRoll.modifierBreakdown || {}).skillBonus ?? activeRoll.skillBonus, 0)
      addRow((globalThis.__dshTavernT?.("fateDiceWidgets.439b875e") ?? "能力修正"),
        `${activeRoll.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")} ${skillBonus >= 0 ? '+' : ''}${skillBonus}${activeRoll.modifier ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.b2660170", { p0: activeRoll.modifier > 0 ? '+' : '', p1: activeRoll.modifier }) : (`（环境/基调修正 ${activeRoll.modifier > 0 ? '+' : ''}${activeRoll.modifier}）`)) : ''}`)
      const factors = fdCollectResistanceFactors(activeRoll)
      if (factors.length) {
        dl.appendChild(fdEl(doc, 'dt', 'fd-turn-dt', (globalThis.__dshTavernT?.("fateDiceWidgets.cc179c2c") ?? "外部阻力")))
        dl.appendChild(fdEl(doc, 'dd', 'fd-turn-dd', '', null, [fdEl(doc, 'div', 'fd-factor-row', '', null, factors.map(f => fdEl(doc, 'span', 'fd-factor-chip', `${f.label} ${f.delta}`)))]))
      }
      const damper = activeRoll.damper || activeRoll.damperSync || null
      if (damper) {
        const quota = damper.quota || damper.quotaSync || ''
        addRow((globalThis.__dshTavernT?.("common.55081499") ?? "叙事阻尼器"),
          `${damper.applied === false ? (globalThis.__dshTavernT?.("fateDiceWidgets.9734c667") ?? "未联动") : (globalThis.__dshTavernT?.("fateDiceWidgets.86cd6a9d") ?? "双向联动")}${quota ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.50b34f89", { p0: quota }) : (` · 配额 ${quota}`)) : ''}${damper.reason ? ` · ${damper.reason}` : ''}`)
      }
      addRow((globalThis.__dshTavernT?.("fateDiceWidgets.9225f6ca") ?? "难度理由"), `${activeRoll.difficultyLabel || (globalThis.__dshTavernT?.("fateDiceWidgets.b6cb2164") ?? "判定")} · ${activeRoll.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.51f0e09e") ?? "AI 综合评定")}`)
      const deltaText = fdFormatProfileChanges(record.profileChanges)
      if (deltaText) addRow((globalThis.__dshTavernT?.("fateDiceWidgets.1404c3e8") ?? "能力演进"), `✦ ${deltaText}`)
      panel.appendChild(dl)

      const rerollState = record.rerollState && typeof record.rerollState === 'object'
        ? record.rerollState
        : { allowed: false, reason: (globalThis.__dshTavernT?.("fateDiceWidgets.84e40b35") ?? "本轮骰点已锁定") }

      if (isStreaming) {
        panel.appendChild(fdEl(doc, 'div', 'fd-reroll-status is-compact', (globalThis.__dshTavernT?.("fateDiceWidgets.db85651d") ?? "⏳ 正文正在按上述真骰结果生成；生成完成后可在此执行逆命重投或孤注一掷")))
      } else if (rerollState.allowed) {
        const triggerReroll = (mode, power) => {
          if (entry.rerolling || !effectiveTurn) return
          entry.rerolling = true; entry.rerollHint = ''; renderEntry(entry)
          const curId = fdGetActiveGameId()
          fdRunTurnReroll({
            ui, gameId: curId, turn: effectiveTurn, mode, power,
            rollIndex: rolls.length > 1 ? activeIdx : undefined,
            animation: entry.record && entry.record.animation, fallbackFate: fate,
            article: entry.article, entry,
            pushHint: (globalThis.__dshTavernT?.("fateDiceWidgets.b34bdf32") ?? "🔥 已孤注一掷并同步配额！现在点下方「重新生成正文」即可按新结果与代价改写剧情"),
            fateHint: (globalThis.__dshTavernT?.("fateDiceWidgets.4876ae9b") ?? "✦ 已消耗 1 点命运点逆命重投！现在点下方「重新生成正文」即可按新点数改写剧情"),
            onRecord: (ok, { data, nextRoll, nextRerollState }) => {
              if (ok) {
                entry.record = { ...(entry.record || {}), roll: nextRoll, rolls: Array.isArray(data.rolls) && data.rolls.length ? data.rolls : [nextRoll], fate: data.fate || fate, rerollState: nextRerollState }
                fdRememberTurnRecord(curId, effectiveTurn, entry.record)
              } else {
                entry.record = { ...(entry.record || {}), fate: data.fate || fate, rerollState: data.rerollState }
              }
            },
            onHint: h => { entry.rerollHint = h },
            onDone: () => { entry.rerolling = false; renderEntry(entry) }
          })
        }
        const buildRerollBtn = (cls, titleText, tagText, subText, tip, mode) => {
          const btn = fdEl(doc, 'button', 'fd-reroll-btn ' + cls, '', { type: 'button', disabled: entry.rerolling, title: tip }, [
            fdEl(doc, 'span', 'fd-reroll-btn-top', '', null, [fdEl(doc, 'span', 'fd-reroll-btn-title', titleText), fdEl(doc, 'span', 'fd-reroll-btn-tag', tagText)]),
            fdEl(doc, 'span', 'fd-reroll-btn-sub', subText)
          ])
          fdAttachHoldChargeToDomBtn(btn, { mode, getStage: () => entry.stage3d, onTrigger: (m, p) => triggerReroll(m, p), baseLabel: titleText })
          return btn
        }
        const remPoints = fdNumber(rerollState.fatePoints, fate.points)
        const maxPoints = fdNumber(rerollState.fateMax, fate.max)
        panel.appendChild(fdEl(doc, 'div', 'fd-reroll-bar is-compact', '', null, [
          fdEl(doc, 'div', 'fd-reroll-prompt', '', null, [
            fdEl(doc, 'span', '', (globalThis.__dshTavernT?.("fateDiceWidgets.e4198e70") ?? "⚡ 点按即投 · 长按按钮可蓄力聚能（每轮限 1 次）")),
            fdEl(doc, 'span', 'fd-hint', (globalThis.__dshTavernT?.("fateDiceWidgets.0b109949") ?? "蓄力移出按钮可取消 · 重投后点「重新生成正文」生效"))
          ]),
          fdEl(doc, 'div', 'fd-reroll-grid', '', null, [
            rerollState.canFate ? buildRerollBtn('is-fate',
              entry.rerolling ? (globalThis.__dshTavernT?.("fateDiceWidgets.23868204") ?? "⏳ 重投中…") : (globalThis.__dshTavernT?.("fateDiceWidgets.538bfbb1") ?? "✦ 逆命重投"),
              (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.920e6b5e", { p0: remPoints, p1: maxPoints }) : (`-1 点 · 余 ${remPoints}/${maxPoints} ▸`)),
              (globalThis.__dshTavernT?.("fateDiceWidgets.3c3e3016") ?? "无恶化与挂彩惩罚 · 长按按钮可聚能蓄力"),
              (globalThis.__dshTavernT?.("fateDiceWidgets.21be8638") ?? "消耗 1 点命运点稳妥重掷（点按即投；长按按钮激活 3D 星晶旋涡蓄力，移出取消）"), 'fate') : null,
            buildRerollBtn('is-push',
              entry.rerolling ? (globalThis.__dshTavernT?.("fateDiceWidgets.79e77fba") ?? "⏳ 搏命中…") : (globalThis.__dshTavernT?.("fateDiceWidgets.f7504aee") ?? "🔥 孤注一掷"),
              (globalThis.__dshTavernT?.("fateDiceWidgets.62a1cbf9") ?? "0 点 · 成王败寇 ▸"),
              (globalThis.__dshTavernT?.("fateDiceWidgets.5105693b") ?? "败则恶化大失败 · 长按按钮可熔炉蓄力"),
              (globalThis.__dshTavernT?.("fateDiceWidgets.ef6df746") ?? "不耗命运点强行一搏（点按即投；长按按钮激活 3D 焚天熔炉蓄力，移出取消）"), 'push')
          ]),
          fdEl(doc, 'div', 'fd-reroll-foot', entry.rerollHint || (globalThis.__dshTavernT?.("fateDiceWidgets.e80234c2") ?? "直接点「重新生成正文」将强制复用原骰点；不重投认栽可攒回命运点"))
        ]))
      } else if (entry.rerollHint) {
        panel.appendChild(fdEl(doc, 'div', 'fd-reroll-done is-compact', entry.rerollHint))
      } else {
        panel.appendChild(fdEl(doc, 'div', 'fd-reroll-status is-compact', `🔒 ${rerollState.reason || (globalThis.__dshTavernT?.("fateDiceWidgets.84e40b35") ?? "本轮骰点已锁定")}`))
      }
    } else {
      panel.appendChild(fdEl(doc, 'div', 'fd-hint',
        setupReason
          ? (globalThis.__dshTavernT?.("fateDiceWidgets.fc5cebd8") ?? "请前往酒馆「设置 › 模型 › 决策模型」填写决策模型与 API Key，配好后即可自动定难并投掷真骰。")
          : ((judged && judged.reason) || (globalThis.__dshTavernT?.("fateDiceWidgets.ee990ed0") ?? "本轮行动无显著不确定性，免于投骰。"))))
    }

    panelSlot.appendChild(panel)
  }

  function loadEntry(entry, opts) {
    if (disposed) return
    if (entry.retryTimer) { clearTimeout(entry.retryTimer); entry.retryTimer = 0 }
    const reqSeq = (entry.reqSeq || 0) + 1
    entry.reqSeq = reqSeq
    const activeGameId = fdGetActiveGameId()
    if (entry.streaming && fdIsEnabledForGame(activeGameId) === false) {
      entry.loadedOnce = true; entry.record = null; renderEntry(entry); return
    }
    fdReadTurnBatched(ui, { gameId: activeGameId, turn: entry.turn, streaming: Boolean(entry.streaming), force: Boolean(opts && opts.force) }).then(res => {
      if (disposed || entry.disposed || entry.reqSeq !== reqSeq) return
      const data = res && res.ok ? res.data : null
      if (data && data.gameId) fdNoteActiveGameId(String(data.gameId))
      const nextRecord = data && typeof data === 'object' ? data : null
      if (nextRecord) {
        fdNoteRuntimeFlags(data.gameId || activeGameId, nextRecord)
        if (nextRecord.streaming === true) entry.gotLiveStreamRecord = true
        const finishedNow = Boolean(entry.justFinishedStream && !entry.streaming && nextRecord.streaming !== true)
        entry.justFinishedStream = false
        entry.record = nextRecord
        const deferReveal = nextRecord.revealTiming === 'stream-end' && (nextRecord.streaming === true || entry.streaming)
        if (nextRecord.roll && !deferReveal && (nextRecord.streaming === true || entry.streaming || (finishedNow && nextRecord.revealTiming === 'stream-end'))) {
          fdPlayFloorRollAnim(entry.article, entry, nextRecord.roll, nextRecord.animation)
        }
      } else if (entry.streaming && entry.gotLiveStreamRecord && entry.record) {
        /* 保持已收到的实时检定快照，避免轮询间隙闪回「定难中」 */
      } else if (!entry.streaming && entry.justFinishedStream && entry.gotLiveStreamRecord && entry.record && (entry.retryCount || 0) < FD_POST_SETTLE_DELAYS.length) {
        entry.record = { ...entry.record, streaming: false }
      } else {
        entry.record = null
      }
      if (!entry.streaming && !(nextRecord && nextRecord.streaming === true)) entry.loadedOnce = true
      renderEntry(entry)
      const pluginActive = fdIsEnabledForGame(activeGameId) !== false && !(nextRecord && (nextRecord.enabled === false || nextRecord.autoCheck === false))
      const awaitingLive = Boolean(pluginActive && entry.streaming && (!fdRecordHasPayload(entry.record) || (entry.record.streaming !== true && !entry.gotLiveStreamRecord)))
      const retryIdx = entry.retryCount || 0
      const delays = awaitingLive ? FD_STREAM_POLL_DELAYS : (pluginActive && !entry.streaming && entry.justFinishedStream && !nextRecord ? FD_POST_SETTLE_DELAYS : null)
      if (delays && retryIdx < delays.length) {
        entry.retryCount = retryIdx + 1
        entry.retryTimer = setTimeout(() => loadEntry(entry, { force: true }), delays[retryIdx])
      } else if (!entry.streaming) {
        entry.justFinishedStream = false
      }
    })
  }

  const scan = () => {
    rafId = 0
    if (disposed) return
    const urlId = fdDetectUrlGameId()
    if (urlId) fdNoteActiveGameId(urlId)
    const seenArticles = new Set()
    const articles = doc.querySelectorAll('article.dsh-tavern-story-floor')
    for (let i = 0; i < articles.length; i++) {
      const article = articles[i]
      if (article.hasAttribute('data-greeting') || article.hasAttribute('data-story-held')) continue
      const head = article.querySelector('.dsh-tavern-story-floor-head')
      if (!head || head.parentNode !== article) continue
      const tailActions = article.querySelector('.dsh-tavern-story-row-actions')
      const host = tailActions && tailActions.parentNode === article ? tailActions : head
      const turn = fdExtractFloorTurn(article)
      const streaming = article.classList.contains('dsh-tavern-story-streaming')
      if (turn <= 0 && !streaming) continue

      seenArticles.add(article)
      let entry = entries.get(article)
      if (!entry || entry.head !== head || entry.host !== host) {
        const inheritedRecord = entry && entry.gotLiveStreamRecord && entry.record ? entry.record : null
        const inheritedLive = Boolean(entry && entry.gotLiveStreamRecord)
        const wasStreaming = Boolean(entry && entry.streaming)
        if (entry) disposeEntry(entry)
        const headSlot = fdEl(doc, 'span', 'fd-floor-head-slot')
        const panelSlot = fdEl(doc, 'div', 'fd-floor-panel-slot')
        host.appendChild(headSlot); host.appendChild(panelSlot)
        let seedRecord = inheritedRecord, seedGotLive = inheritedLive
        if (!seedRecord && streaming && latestLiveEvent && latestLiveEvent.gameId === watchedGameId) {
          const evTurn = fdNumber(latestLiveEvent.data && latestLiveEvent.data.turn, 0)
          if (!evTurn || !turn || evTurn === turn) {
            seedRecord = fdRecordFromLiveEvent(watchedGameId, turn, latestLiveEvent.data, null)
            seedGotLive = Boolean(seedRecord)
          }
        }
        entry = {
          head, host, article, headSlot, panelSlot, turn, streaming,
          record: seedRecord, gotLiveStreamRecord: seedGotLive, justFinishedStream: Boolean(wasStreaming && !streaming),
          loadedOnce: false, expanded: false, peeked: false, rerolling: false, rerollHint: '',
          mountedKey: '', retryCount: 0, retryTimer: 0, reqSeq: 0, rollOverlay: null, rollAnimKey: '', disposed: false
        }
        entries.set(article, entry)
        if (seedRecord) {
          if (seedRecord.roll && streaming && seedRecord.revealTiming !== 'stream-end') fdPlayFloorRollAnim(article, entry, seedRecord.roll, seedRecord.animation)
          renderEntry(entry)
        }
        loadEntry(entry, { force: Boolean(wasStreaming && !streaming) })
      } else {
        const prevStreaming = entry.streaming
        const changed = entry.turn !== turn || prevStreaming !== streaming
        if (!prevStreaming && streaming) { entry.gotLiveStreamRecord = false; entry.justFinishedStream = false }
        else if (prevStreaming && !streaming) entry.justFinishedStream = true
        entry.turn = turn; entry.streaming = streaming; entry.host = host
        if (entry.headSlot.parentNode !== host) host.appendChild(entry.headSlot)
        if (entry.panelSlot.parentNode !== host) host.appendChild(entry.panelSlot)
        else if (host.lastElementChild !== entry.panelSlot) { host.appendChild(entry.headSlot); host.appendChild(entry.panelSlot) }
        if (changed) { entry.loadedOnce = false; entry.retryCount = 0; loadEntry(entry, { force: Boolean(prevStreaming && !streaming) }) }
      }
    }
    entries.forEach((entry, article) => { if (!seenArticles.has(article)) { disposeEntry(entry); entries.delete(article) } })
  }

  const schedule = () => {
    if (rafId || disposed) return
    rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(scan) : setTimeout(scan, 16)
  }

  scan()
  const observer = new MutationObserver(mutations => {
    for (let i = 0; i < mutations.length; i++) {
      const t = mutations[i].target
      if (t && t.closest && (t.closest('.fd-floor-head-slot') || t.closest('.fd-floor-panel-slot') || t.closest('.fd-floor-roll-overlay'))) continue
      schedule(); break
    }
  })
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-legacy-turn', 'data-chat-turn', 'data-row-key', 'data-story-held', 'class'] })

  return () => {
    disposed = true; observer.disconnect(); offGameSub(); stopWatches(); offWindowEvents()
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
    entries.forEach(disposeEntry)
    Array.from(fdFloorRollOverlays).forEach(fdTeardownFloorRollOverlay)
    fdFloorRollOverlays.clear(); entries.clear()
  }
}

function StatusDiceSection(props) {
  const { ui, gameId } = props || {}
  const [view, setView] = useState(null)

  useEffect(() => {
    let alive = true
    if (!gameId) { setView(null); return undefined }
    fdNoteActiveGameId(String(gameId))
    fdLoadWorkbench(ui, gameId).then(data => { if (alive) setView(data) })
    const offSummary = fdWatch(ui, gameId, 'summary', summary => {
      if (alive && summary) setView(prev => fdBindStatusSummary(prev || fdEmptyWorkbench(), { summary }))
    })
    const offWorkbench = fdWatch(ui, gameId, 'workbench-sync', payload => {
      if (alive && payload) setView(prev => fdMergeWorkbench(prev || fdEmptyWorkbench(), payload))
    })
    return () => { alive = false; offSummary(); offWorkbench() }
  }, [gameId])

  const current = view || fdEmptyWorkbench()
  const enabled = current.settings ? Boolean(current.settings.enabled) : false
  const judgeReady = Boolean(current.judgeStatus && current.judgeStatus.available)
  const fate = fdNormalizeFate(current.fate)
  const stats = current.stats || { total: 0, good: 0, bad: 0 }
  const recent = (current.recent || []).slice(0, 5)
  const statCells = [
    [stats.total || 0, (globalThis.__dshTavernT?.("common.f81a7446") ?? "累计检定")],
    [stats.good || 0, (globalThis.__dshTavernT?.("fateDiceWidgets.92d666db") ?? "大成功+成功")],
    [stats.bad || 0, (globalThis.__dshTavernT?.("fateDiceWidgets.971d9cb1") ?? "代价+失手")]
  ]

  return h('div', { className: 'fd-root fd-status' },
    h('div', { className: 'fd-badge-row' },
      h(WorkbenchBadge, { tone: enabled ? 'ok' : 'off' }, enabled ? (globalThis.__dshTavernT?.("fateDiceWidgets.f661e419") ?? "🎲 已开启") : (globalThis.__dshTavernT?.("fateDiceWidgets.3bca4a14") ?? "🎲 已关闭")),
      h(WorkbenchBadge, { tone: judgeReady ? 'ok' : 'warn' }, judgeReady ? `⚡ 决策模型 ${current.judgeStatus.provider || (globalThis.__dshTavernT?.("fateDiceWidgets.b796f2d4") ?? "就绪")}` : (globalThis.__dshTavernT?.("fateDiceWidgets.08b9335b") ?? "⚠️ 待配决策模型")),
      h(WorkbenchBadge, { tone: current.damper && current.damper.linkage ? 'ok' : 'off' }, current.damper && current.damper.linkage ? (globalThis.__dshTavernT?.("fateDiceWidgets.9a421c0a") ?? "⛓ 阻尼联动") : (globalThis.__dshTavernT?.("fateDiceWidgets.2df54670") ?? "⛓ 阻尼未联动")),
      h(WorkbenchBadge, { tone: fate.points > 0 ? 'ok' : 'warn' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceWidgets.254b2fa6", { p0: fate.points, p1: fate.max }) : (`✦ 命运点 ${fate.points}/${fate.max}`)))),
    !enabled
      ? h('div', { className: 'fd-guide-banner is-lite', role: 'note' }, h('div', { className: 'fd-guide-banner-step' }, (globalThis.__dshTavernT?.("fateDiceWidgets.21a272e2") ?? "在「命运之骰」面板标题旁可开启检定")))
      : (judgeReady ? null : h('div', { className: 'fd-guide-banner is-lite', role: 'note' }, h('div', { className: 'fd-guide-banner-step' }, (globalThis.__dshTavernT?.("fateDiceWidgets.6ce1e356") ?? "需前往「设置 › 模型 › 决策模型」配置决策模型与 API Key 后方可启用 AI 自动检定")))),
    h('div', { className: 'fd-stat-grid' },
      statCells.map(([val, lbl], idx) => h('div', { key: idx, className: 'fd-stat-cell' }, h('span', { className: 'fd-stat-num' }, String(val)), h('span', { className: 'fd-stat-lbl' }, lbl)))),
    recent.length
      ? h('div', { className: 'fd-list' },
        recent.map(item => h('div', { key: `${item.turn}-${item.rolledAt}`, className: 'fd-list-item' },
          h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.7eea25f7", { p0: item.turn, p1: item.check }) : (`第 ${item.turn} 轮 · ${item.check}`))),
          h('span', { className: 'fd-hint' }, item.hidden ? (globalThis.__dshTavernT?.("common.7d532117") ?? "暗骰") : `${item.total} ${item.tierLabel}`))))
      : h('div', { className: 'fd-hint' }, (globalThis.__dshTavernT?.("common.06acebdd") ?? "本局尚无检定记录，发送一轮行动后开始记录")))
}
