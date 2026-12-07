/* ------------------------------------------------------------------ *
 * pre-send-gate.js —— 「失败 / 大失败时暂停发送」的发前逆命弹窗
 *
 * 宿主在正文请求组装阶段（turnSection）把真骰压住不发送，并广播 pre-send-gate；
 * 这里用纯 DOM 覆层（不依赖 React 树、不受流式布局影响）把选择权交给玩家：
 *   ✦ 逆命重投（消耗 1 点命运点） / 🔥 孤注一掷（0 点，败则恶化大失败） / 接受命运
 * 选择经 fate-dice:gate-resolve 回传，宿主完成重投后清空状态，正文才真正发送。
 * ------------------------------------------------------------------ */

const FD_GATE_STATE = 'pre-send-gate'
const FD_GATE_ACTION_LABEL = {
  fate: (globalThis.__dshTavernT?.("fateDicePreSendGate.e65830cd") ?? "✦ 正在逆命重投…"),
  push: (globalThis.__dshTavernT?.("fateDicePreSendGate.2c4614d2") ?? "🔥 正在孤注一掷…"),
  accept: (globalThis.__dshTavernT?.("fateDicePreSendGate.8341dc2a") ?? "已记录：照常按原骰点发送正文…")
}

const fdPreSendGate = {
  ui: null, root: null, ticker: 0, payload: null, gameId: '', busy: false,
  resolvingMode: '', selectedRollIndex: 0, pendingPower: 0, closeTimer: 0,
  probeTimers: [], cardRo: null, offWinResize: fdNoop,
  offWatch: fdNoop, offGame: fdNoop, offEvents: fdNoop, disposed: false
}

function fdGateClearChildren(node) {
  if (!node) return
  node.textContent = ''
  if (Array.isArray(node.children) && !('firstChild' in node)) node.children.length = 0
}

function fdIsPreSendGateHoldingOverlay() {
  return Boolean(!fdPreSendGate.disposed && fdPreSendGate.payload && fdPreSendGate.payload.gateId)
}

function fdConsumePreSendGatePower() {
  const p = Math.max(0, Number(fdPreSendGate.pendingPower) || 0)
  fdPreSendGate.pendingPower = 0
  return p
}

function fdNotifyPreSendGateRerollLaunched() {
  if (fdPreSendGate.payload && fdPreSendGate.resolvingMode) fdClearPreSendGate({ keepStageCharge: true })
}

function fdRollFromGatePayload(payload) {
  if (!payload || !payload.tier) return null
  return {
    rule: payload.rule || '2d6',
    check: payload.check || payload.skillName || (globalThis.__dshTavernT?.("common.8af638ba") ?? "行动"),
    skillName: payload.skillName || '',
    tier: payload.tier || 'failure',
    tierLabel: payload.tierLabel || (payload.tier === 'fumble' ? (globalThis.__dshTavernT?.("common.b151dbbb") ?? "大失败") : (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败")),
    total: payload.total, target: payload.target,
    dice: Array.isArray(payload.dice) ? payload.dice.slice() : [],
    totalModifier: fdNumber(payload.modifier, 0), modifier: fdNumber(payload.modifier, 0),
    difficultyLabel: payload.difficultyLabel || '', hidden: false, rolledAt: fdNumber(payload.rolledAt, 0)
  }
}

function fdMeasurePreSendGateCardHeight() {
  const root = fdPreSendGate.root
  if (!root || root.hidden) return 0
  const card = typeof root.querySelector === 'function' ? root.querySelector('.fd-presend-card') : null
  if (!card) return 204
  const h = Number(card.offsetHeight) || (typeof card.getBoundingClientRect === 'function' ? Number(card.getBoundingClientRect().height) : 0)
  return h > 40 ? Math.round(h) : 204
}

function fdApplyPreSendGateDockGeometry(geo) {
  const root = fdPreSendGate.root
  if (!root || !geo) return
  const docked = Boolean(geo.docked)
  if (typeof fdToggleNodeClass === 'function') fdToggleNodeClass(root, 'is-docked', docked)
  if (typeof fdSetNodeCssVar === 'function') {
    fdSetNodeCssVar(root, '--fd-presend-left', typeof geo.left === 'number' ? `${Math.round(geo.left)}px` : '0px')
    fdSetNodeCssVar(root, '--fd-presend-width', typeof geo.width === 'number' ? `${Math.round(geo.width)}px` : '100vw')
    fdSetNodeCssVar(root, '--fd-presend-top', docked && typeof geo.top === 'number' ? `${Math.round(geo.top)}px` : '')
  }
}

function fdSyncPreSendGateLayout() {
  const root = fdPreSendGate.root
  if (!root || root.hidden || !fdPreSendGate.payload) return
  const ov = typeof fdGetPrimaryFloorRollOverlay === 'function' ? fdGetPrimaryFloorRollOverlay() : null
  if (ov && ov.wrap && (ov.wrap.isConnected || ov.wrap.parentNode) && typeof ov.syncGeometry === 'function') {
    ov.syncGeometry()
    return
  }
  let left = 0, width = null
  if (typeof document !== 'undefined' && typeof fdResolveConversationPane === 'function') {
    const pane = fdResolveConversationPane(document, null)
    if (pane && typeof pane.getBoundingClientRect === 'function') {
      const r = pane.getBoundingClientRect()
      if (r.width > 120 && r.height > 96) { left = r.left; width = r.width }
    }
  }
  fdApplyPreSendGateDockGeometry({ docked: false, left, width })
}

function fdDetachGateLayoutWatchers() {
  if (fdPreSendGate.cardRo) { fdSafe(() => fdPreSendGate.cardRo.disconnect()); fdPreSendGate.cardRo = null }
  fdSafe(() => fdPreSendGate.offWinResize())
  fdPreSendGate.offWinResize = fdNoop
}

function fdGateEl(tag, className, text, attrs, children) {
  return fdEl(document, tag, className, text, attrs, children)
}

function fdGateSecondsLeft(payload) {
  const waitMs = Math.max(1000, fdNumber(payload && payload.waitMs, 18000))
  const deadlineAt = fdNumber(payload && payload.deadlineAt, 0)
  if (!deadlineAt) return Math.ceil(waitMs / 1000)
  return Math.max(0, Math.ceil(Math.max(0, Math.min(waitMs, deadlineAt - Date.now())) / 1000))
}

function fdGateDiceText(payload) {
  if (!payload) return ''
  const rule = String(payload.rule || '').trim()
  const dice = Array.isArray(payload.dice) && payload.dice.length ? `[${payload.dice.join('+')}]` : ''
  const modifier = fdNumber(payload.modifier, 0)
  const modText = modifier ? (modifier > 0 ? ` +${modifier}` : ` ${modifier}`) : ''
  const total = payload.total === undefined || payload.total === null ? '' : ` = ${payload.total}`
  const target = payload.target === undefined || payload.target === null ? '' : (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDicePreSendGate.3ee025d4", { p0: payload.target }) : (` vs 目标 ${payload.target}`))
  return [rule, dice + modText + total + target].filter(Boolean).join(' · ')
}

function fdGateBodyText(payload) {
  if (!payload) return ''
  const check = [payload.skillName, payload.check].filter(Boolean)[0] || (globalThis.__dshTavernT?.("fateDicePreSendGate.80df67b7") ?? "行动检定")
  const difficulty = String(payload.difficultyLabel || '').trim()
  return difficulty ? `${check} · ${difficulty}` : check
}

function fdEnsureGateRoot() {
  if (typeof document === 'undefined' || !document.body) return null
  if (fdPreSendGate.root && fdPreSendGate.root.isConnected) return fdPreSendGate.root
  const root = fdGateEl('div', 'fd-presend-overlay', '', {
    role: 'dialog', 'aria-modal': 'true', 'aria-live': 'polite',
    'aria-label': (globalThis.__dshTavernT?.("fateDicePreSendGate.00c785e2") ?? "检定失败：是否逆命重投")
  })
  root.hidden = true
  document.body.appendChild(root)
  fdPreSendGate.root = root
  return root
}

function fdStopGateTicker() {
  if (!fdPreSendGate.ticker) return
  clearInterval(fdPreSendGate.ticker)
  fdPreSendGate.ticker = 0
}

function fdTickGateCountdown() {
  const payload = fdPreSendGate.payload
  if (!payload) { fdStopGateTicker(); return }
  const node = fdPreSendGate.root && fdPreSendGate.root.querySelector('.fd-presend-count')
  if (!node) return
  const left = fdGateSecondsLeft(payload)
  node.textContent = left > 0
    ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDicePreSendGate.892d2d0f", { p0: left }) : (`${left}s 后自动接受`))
    : (globalThis.__dshTavernT?.("fateDicePreSendGate.3e7c6d6b") ?? "超时：正在按原骰点发送…")
  if (left > 0) return
  fdStopGateTicker()
  if (!fdPreSendGate.closeTimer) {
    fdPreSendGate.closeTimer = setTimeout(() => {
      fdPreSendGate.closeTimer = 0
      if (fdPreSendGate.payload && fdGateSecondsLeft(fdPreSendGate.payload) <= 0) fdClearPreSendGate()
    }, 2500)
  }
}

function fdSetGateBusy(busy, action) {
  const root = fdPreSendGate.root
  if (!root) return
  root.querySelectorAll('.fd-presend-btn').forEach(btn => { btn.disabled = Boolean(busy) })
  const hint = root.querySelector('.fd-presend-hint')
  if (hint && busy) hint.textContent = FD_GATE_ACTION_LABEL[action] || (globalThis.__dshTavernT?.("fateDicePreSendGate.00ba3f95") ?? "正在提交选择…")
}

function fdSetGateNotice(text) {
  const notice = fdPreSendGate.root && fdPreSendGate.root.querySelector('.fd-presend-notice')
  if (!notice) return
  notice.textContent = String(text || '')
  notice.hidden = !text
  fdSyncPreSendGateLayout()
}

async function fdResolvePreSendGate(action, power) {
  const payload = fdPreSendGate.payload
  if (!payload || !payload.gateId || fdPreSendGate.busy) return
  const isReroll = action === 'fate' || action === 'push'
  const launchPower = isReroll ? Math.max(0, Number(power) || 0) : 0
  fdPreSendGate.busy = true
  fdPreSendGate.resolvingMode = isReroll ? action : ''
  fdPreSendGate.pendingPower = launchPower
  fdSetGateBusy(true, action)
  fdSetGateNotice('')

  const activeStage = isReroll && typeof fdGetActiveFloorRollStage === 'function' ? fdGetActiveFloorRollStage() : null
  if (launchPower > 0.1 && activeStage && !activeStage.charging && typeof activeStage.startButtonCharge === 'function') {
    fdSafe(() => activeStage.startButtonCharge(action))
  }

  const targetGameId = payload.gameId || fdPreSendGate.gameId
  const res = await fdCall(fdPreSendGate.ui, FD_RPC.gateResolve, {
    gameId: targetGameId, gateId: payload.gateId, action,
    ...(Number.isInteger(fdPreSendGate.selectedRollIndex) ? { rollIndex: fdPreSendGate.selectedRollIndex } : {})
  })
  const data = res && res.ok ? res.data : null
  if (!data || data.ok !== true) {
    fdPreSendGate.busy = false; fdPreSendGate.resolvingMode = ''; fdPreSendGate.pendingPower = 0
    if (activeStage && activeStage.charging && typeof activeStage.cancelButtonCharge === 'function') fdSafe(() => activeStage.cancelButtonCharge())
    fdSetGateBusy(false, '')
    fdSetGateNotice((data && data.error) || (res && res.error) || (globalThis.__dshTavernT?.("fateDicePreSendGate.897778b3") ?? "宿主未响应这次选择，请再点一次"))
    return
  }
  if (data.action === 'accept' || action === 'accept') {
    setTimeout(() => { if (fdPreSendGate.payload && fdPreSendGate.payload.gateId === payload.gateId) fdClearPreSendGate() }, 80)
  } else {
    setTimeout(() => fdProbePreSendGate(targetGameId), 420)
    setTimeout(() => fdProbePreSendGate(targetGameId), 1250)
  }
}

function fdClearPreSendGate(options) {
  fdStopGateTicker()
  fdDetachGateLayoutWatchers()
  if (fdPreSendGate.closeTimer) { clearTimeout(fdPreSendGate.closeTimer); fdPreSendGate.closeTimer = 0 }
  const wasRerolling = Boolean(fdPreSendGate.resolvingMode)
  fdPreSendGate.payload = null; fdPreSendGate.busy = false; fdPreSendGate.resolvingMode = ''
  if (fdPreSendGate.root) {
    fdPreSendGate.root.hidden = true
    if (typeof fdToggleNodeClass === 'function') fdToggleNodeClass(fdPreSendGate.root, 'is-docked', false)
    fdGateClearChildren(fdPreSendGate.root)
  }
  if (typeof fdReleaseFloorRollOverlayFromGate === 'function') {
    const keepCharge = Boolean(options && options.keepStageCharge)
    fdReleaseFloorRollOverlayFromGate({ keepStageCharge: keepCharge, exitDelayMs: wasRerolling && !keepCharge ? 1800 : 260 })
  }
}

function fdRenderPreSendGate(payload) {
  const root = fdEnsureGateRoot()
  if (!root) return
  if (!payload || !payload.gateId) { fdClearPreSendGate(); return }
  fdDetachGateLayoutWatchers()
  fdPreSendGate.payload = payload
  fdPreSendGate.selectedRollIndex = Number.isInteger(Number(payload.rollIndex)) ? Number(payload.rollIndex) : 0
  fdPreSendGate.busy = false; fdPreSendGate.resolvingMode = ''
  root.hidden = false
  fdGateClearChildren(root)

  const isFumble = payload.tier === 'fumble'
  const tone = isFumble ? 'is-fumble' : 'is-failure'
  const diceText = fdGateDiceText(payload)
  const fate = payload.fate && typeof payload.fate === 'object' ? payload.fate : {}
  const points = Math.max(0, fdNumber(fate.points, 0))
  const maxPoints = Math.max(1, fdNumber(fate.max, 3))

  let picker = null
  if (Array.isArray(payload.rolls) && payload.rolls.length > 1 && Array.isArray(payload.failedIndices) && payload.failedIndices.length > 1) {
    picker = fdGateEl('div', 'fd-multi-tabs')
    payload.failedIndices.forEach(idx => {
      const item = payload.rolls[idx]
      if (!item) return
      const btn = fdGateEl('button', 'fd-multi-tab' + (idx === fdPreSendGate.selectedRollIndex ? ' is-active' : ''),
        `#${idx + 1} ${item.check || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")} · ${item.tierLabel || (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败")}`,
        { type: 'button', 'data-tier': item.tier || 'failure' })
      btn.addEventListener('click', () => {
        fdPreSendGate.selectedRollIndex = idx
        picker.querySelectorAll('.fd-multi-tab').forEach(node => node.classList.toggle('is-active', node === btn))
      })
      picker.appendChild(btn)
    })
  }

  const notice = fdGateEl('div', 'fd-presend-notice', payload.error || '')
  if (!payload.error) notice.hidden = true

  const makeHoldBtn = (cls, mode, label, title) => {
    const btn = fdGateEl('button', `fd-presend-btn ${cls} fd-hold-btn`, '', { type: 'button', title }, [fdGateEl('span', 'fd-reroll-btn-title', label)])
    if (typeof fdAttachHoldChargeToDomBtn === 'function') {
      fdAttachHoldChargeToDomBtn(btn, {
        mode, baseLabel: label,
        getStage: () => (typeof fdGetActiveFloorRollStage === 'function' ? fdGetActiveFloorRollStage() : null),
        onTrigger: (_m, pwr) => fdResolvePreSendGate(mode, pwr)
      })
    } else {
      btn.addEventListener('click', () => fdResolvePreSendGate(mode, 0))
    }
    return btn
  }

  const modes = Array.isArray(payload.modes) && payload.modes.length ? payload.modes : ['push']
  const showFateSlot = modes.includes('fate') || points <= 0
  const showPushSlot = modes.includes('push')
  const acceptBtn = fdGateEl('button', 'fd-presend-btn is-accept', (globalThis.__dshTavernT?.("fateDicePreSendGate.5155a42b") ?? "接受命运 · 直接生成"), {
    type: 'button', title: (globalThis.__dshTavernT?.("fateDicePreSendGate.46c98de0") ?? "按本次失败结果照常推进正文，之后仍可在楼层胶囊里重投")
  })
  acceptBtn.addEventListener('click', () => fdResolvePreSendGate('accept', 0))

  const actions = fdGateEl('div', 'fd-presend-actions' + (showFateSlot && showPushSlot ? ' has-pair' : ''), '', null, [
    modes.includes('fate')
      ? makeHoldBtn('is-fate', 'fate', (globalThis.__dshTavernT?.("fateDicePreSendGate.4c28b083") ?? "✦ 逆命重投 · -1 命运点"),
        (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDicePreSendGate.935ee12f", { p0: points, p1: maxPoints }) : (`消耗 1 点命运点稳妥重掷（当前 ${points}/${maxPoints}）；长按可聚能蓄力`)))
      : (points <= 0 ? fdGateEl('button', 'fd-presend-btn is-fate', (globalThis.__dshTavernT?.("fateDicePreSendGate.e13ba2f0") ?? "✦ 命运点已耗尽"), { type: 'button', disabled: true }) : null),
    showPushSlot
      ? makeHoldBtn('is-push', 'push', (globalThis.__dshTavernT?.("fateDicePreSendGate.e427c4c3") ?? "🔥 孤注一掷 · 0 点"),
        (globalThis.__dshTavernT?.("fateDicePreSendGate.1529f5be") ?? "不耗命运点强行一搏：失败会恶化为大失败，成功也要背负挂彩/透支代价；长按可熔炉蓄力"))
      : null,
    acceptBtn
  ])

  const card = fdGateEl('div', 'fd-presend-card ' + tone, '', { 'data-tier': isFumble ? 'fumble' : 'failure' }, [
    fdGateEl('div', 'fd-presend-rail'),
    fdGateEl('div', 'fd-presend-top', '', null, [
      fdGateEl('span', 'fd-presend-seal ' + tone, isFumble ? (globalThis.__dshTavernT?.("fateDicePreSendGate.e93595ec") ?? "💀 大失败") : (globalThis.__dshTavernT?.("fateDicePreSendGate.5ce55fca") ?? "⚠️ 失败")),
      fdGateEl('span', 'fd-presend-title', payload.rollCount > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDicePreSendGate.3d1b50d3", { p0: payload.rollCount }) : (`本轮共 ${payload.rollCount} 项判定 · 正文还没发送`)) : (globalThis.__dshTavernT?.("fateDicePreSendGate.7f37fee3") ?? "骰已落定 · 正文还没发送")),
      fdGateEl('span', 'fd-presend-count', '')
    ]),
    fdGateEl('div', 'fd-presend-summary', '', null, [
      fdGateEl('span', 'fd-presend-check', fdGateBodyText(payload)),
      diceText ? fdGateEl('span', 'fd-presend-dice', diceText) : null
    ]),
    picker,
    fdGateEl('div', 'fd-presend-fate', (globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDicePreSendGate.77790a9d", { p0: points, p1: maxPoints }) : (`✦ 命运点 ${points}/${maxPoints} · 本轮限重投 1 次 · 拒绝重投将按失败推进正文`))),
    notice,
    actions,
    fdGateEl('div', 'fd-presend-hint', (globalThis.__dshTavernT?.("fateDicePreSendGate.1578eea2") ?? "正文请求被按住，你选完才发送 · 长按重投可聚能蓄力"))
  ])
  root.appendChild(card)

  if (typeof fdEnsureFloorRollForGate === 'function') fdEnsureFloorRollForGate(payload)
  fdSyncPreSendGateLayout()
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fdSyncPreSendGateLayout())
  fdPreSendGate.offWinResize = fdOn(typeof window !== 'undefined' ? window : null, 'resize', () => fdSyncPreSendGateLayout())
  if (typeof ResizeObserver === 'function') {
    fdSafe(() => { fdPreSendGate.cardRo = new ResizeObserver(() => fdSyncPreSendGateLayout()); fdPreSendGate.cardRo.observe(card) })
  }

  fdStopGateTicker()
  fdPreSendGate.ticker = setInterval(() => fdTickGateCountdown(), 250)
  fdTickGateCountdown()
  const primary = actions.querySelector('.fd-presend-btn.is-fate') || actions.querySelector('.fd-presend-btn.is-push')
  if (primary && typeof primary.focus === 'function') fdSafe(() => primary.focus({ preventScroll: true }))
}

function fdApplyPreSendGatePayload(data, gameId) {
  if (fdPreSendGate.disposed) return
  if (!data || !data.gateId) {
    if (fdPreSendGate.payload && (!gameId || !fdPreSendGate.payload.gameId || fdPreSendGate.payload.gameId === gameId)) fdClearPreSendGate()
    return
  }
  if (fdPreSendGate.payload && fdPreSendGate.payload.gateId === data.gateId) {
    fdPreSendGate.payload = { ...fdPreSendGate.payload, ...data }
    if (typeof fdEnsureFloorRollForGate === 'function') fdEnsureFloorRollForGate(fdPreSendGate.payload)
    fdSyncPreSendGateLayout()
    if (!fdPreSendGate.busy) fdTickGateCountdown()
    return
  }
  const activeStage = typeof fdGetActiveFloorRollStage === 'function' ? fdGetActiveFloorRollStage() : null
  if (activeStage && activeStage.charging && typeof activeStage.cancelButtonCharge === 'function') fdSafe(() => activeStage.cancelButtonCharge())
  fdRenderPreSendGate(data)
}

function fdProbePreSendGate(hintGameId) {
  const ui = fdPreSendGate.ui
  if (!ui || fdPreSendGate.disposed) return Promise.resolve(null)
  const gameId = String(hintGameId || fdGetActiveGameId() || fdPreSendGate.gameId || '').trim()
  return fdCall(ui, FD_RPC.gatePeek, gameId ? { gameId } : {}).then(res => {
    if (fdPreSendGate.disposed || !res || !res.ok || !res.data) return null
    const nextGameId = String((res.data.gate && res.data.gate.gameId) || res.data.gameId || '').trim()
    if (nextGameId) fdNoteActiveGameId(nextGameId)
    if (res.data.gate && res.data.gate.gateId) {
      fdApplyPreSendGatePayload(res.data.gate, nextGameId || gameId)
      return res.data.gate
    }
    if (fdPreSendGate.payload && (!nextGameId || !fdPreSendGate.payload.gameId || fdPreSendGate.payload.gameId === nextGameId)) fdClearPreSendGate()
    return null
  }).catch(() => null)
}

function fdSchedulePreSendGateProbes(hintGameId) {
  if (!fdPreSendGate.ui || fdPreSendGate.disposed) return
  const targetId = String(hintGameId || fdGetActiveGameId() || fdPreSendGate.gameId || '').trim()
  if (typeof fdMayNeedPreSendGate === 'function' && !fdMayNeedPreSendGate(targetId)) return
  fdClearTimers(fdPreSendGate.probeTimers)
  for (const delay of [260, 1100]) {
    fdPreSendGate.probeTimers.push(setTimeout(() => {
      if (!fdPreSendGate.disposed && !fdPreSendGate.payload && (typeof fdMayNeedPreSendGate !== 'function' || fdMayNeedPreSendGate(targetId))) {
        fdProbePreSendGate(hintGameId)
      }
    }, delay))
  }
}

function fdTeardownGateListeners() {
  fdClearTimers(fdPreSendGate.probeTimers)
  fdSafe(() => fdPreSendGate.offWatch())
  fdSafe(() => fdPreSendGate.offGame())
  fdSafe(() => fdPreSendGate.offEvents())
  fdPreSendGate.offWatch = fdNoop
  fdPreSendGate.offGame = fdNoop
  fdPreSendGate.offEvents = fdNoop
}

function fdMountPreSendGate(ui) {
  if (typeof document === 'undefined' || !document.body) return fdNoop
  if (fdPreSendGate.ui && fdPreSendGate.ui !== ui) { fdTeardownGateListeners(); fdClearPreSendGate() }
  if (!fdEnsureGateRoot()) return fdNoop
  fdPreSendGate.disposed = false
  fdPreSendGate.ui = ui

  const bindGame = nextId => {
    const id = String(nextId || '').trim()
    if (!id || id === fdPreSendGate.gameId || fdPreSendGate.disposed) return
    fdSafe(() => fdPreSendGate.offWatch())
    fdPreSendGate.gameId = id
    fdPreSendGate.offWatch = fdWatch(ui, id, FD_GATE_STATE, data => fdApplyPreSendGatePayload(data, id))
    if (typeof fdMayNeedPreSendGate !== 'function' || fdMayNeedPreSendGate(id)) fdProbePreSendGate(id)
  }

  fdPreSendGate.offGame = fdSubscribeActiveGameId(bindGame)

  const onSessionEvent = ev => {
    const sid = ev && ev.detail && ev.detail.sessionId
    if (sid) fdNoteActiveGameId(String(sid))
    else { const detected = fdGetActiveGameId(); if (detected) bindGame(detected) }
  }
  const onComposerKeyDown = ev => {
    if (!ev || ev.key !== 'Enter' || ev.shiftKey || ev.altKey || ev.isComposing) return
    const target = ev.target
    const tag = target && target.tagName ? String(target.tagName).toUpperCase() : ''
    if (tag === 'TEXTAREA' || (target && target.isContentEditable)) fdSchedulePreSendGateProbes('')
  }
  const onActionClick = ev => {
    const target = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button, [role="button"]') : null
    if (!target || (fdPreSendGate.root && fdPreSendGate.root.contains(target))) return
    const label = String((typeof target.getAttribute === 'function' && (target.getAttribute('aria-label') || target.getAttribute('title'))) || target.textContent || '')
    if (/发送|重新生成|重试|继续|send|regenerate|retry/i.test(label) || target.type === 'submit') fdSchedulePreSendGateProbes('')
  }
  const offs = [
    fdOn(typeof window !== 'undefined' ? window : null, ['dsh-tavern-session-changed', 'popstate', 'hashchange'], onSessionEvent),
    fdOn(document, 'keydown', onComposerKeyDown, true),
    fdOn(document, 'click', onActionClick, true)
  ]
  fdPreSendGate.offEvents = () => offs.forEach(off => off())

  const active = fdGetActiveGameId()
  if (active) bindGame(active)
  else if (typeof fdBootstrapActiveGame === 'function') fdBootstrapActiveGame(ui)
  else fdCall(ui, FD_RPC.status, {}).then(res => {
    const nextActive = res && res.ok && res.data && (res.data.activeGameId || res.data.gameId)
    if (nextActive) fdNoteActiveGameId(String(nextActive))
  }).catch(() => {})

  return () => {
    fdPreSendGate.disposed = true
    fdTeardownGateListeners()
    fdPreSendGate.gameId = ''
    fdClearPreSendGate()
    const node = fdPreSendGate.root
    fdPreSendGate.root = null
    if (node && node.parentNode) node.parentNode.removeChild(node)
  }
}
