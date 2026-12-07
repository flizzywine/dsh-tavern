/* ------------------------------------------------------------------ *
 * bridge.js —— 宿主 RPC 安全桥、本地持久化、工作台视图模型归一化
 * 所有宿主调用均经 fdCall 包裹：宿主未实现该接口时返回 { ok:false }，绝不抛错。
 * ------------------------------------------------------------------ */

function fdNoop() {}

let fdCurrentGameId = ''
const fdGameIdListeners = new Set()

function fdDetectUrlGameId() {
  return fdSafe(() => {
    if (typeof window !== 'undefined' && window.location) {
      const search = String(window.location.search || '')
      const hash = String(window.location.hash || '')
      const combinedQuery = search + (hash.includes('?') ? '&' + hash.slice(hash.indexOf('?') + 1) : '')
      const qMatch = /[?&](?:sessionId|gameId)=([^&#]+)/.exec(combinedQuery)
      if (qMatch && qMatch[1]) return decodeURIComponent(qMatch[1])
      const routeText = String(window.location.pathname || '') + ' ' + hash
      const pMatch = /\/(?:sessions?|chats?|play|c)\/([a-zA-Z0-9_.:-]{6,})/.exec(routeText)
      if (pMatch && pMatch[1]) return decodeURIComponent(pMatch[1])
      const sMatch = /\b(session-[a-zA-Z0-9_.:-]{6,})\b/.exec(routeText)
      if (sMatch && sMatch[1]) return sMatch[1]
    }
    if (typeof document !== 'undefined') {
      const sel = '[data-dsh-tavern-card-app-session], [data-session]'
      const els = typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll(sel)
        : (typeof document.querySelector === 'function' ? [document.querySelector(sel)].filter(Boolean) : [])
      for (let i = els.length - 1; i >= 0; i--) {
        const el = els[i]
        if (!el || typeof el.getAttribute !== 'function') continue
        const sid = (el.getAttribute('data-dsh-tavern-card-app-session') || el.getAttribute('data-session') || '').trim()
        if (sid) return sid
      }
    }
    return ''
  }, '')
}

function fdNoteActiveGameId(gameId) {
  const next = typeof gameId === 'string' ? gameId.trim() : ''
  if (!next || next === '__fate_dice_global__' || next === fdCurrentGameId) return
  fdCurrentGameId = next
  fdGameIdListeners.forEach(fn => { try { fn(next) } catch {} })
}

function fdGetActiveGameId() {
  const detected = fdDetectUrlGameId()
  if (detected && detected !== '__fate_dice_global__') {
    if (detected !== fdCurrentGameId) fdNoteActiveGameId(detected)
    return detected
  }
  return fdCurrentGameId || ''
}

function fdSubscribeActiveGameId(listener) {
  if (typeof listener !== 'function') return fdNoop
  fdGameIdListeners.add(listener)
  return () => { fdGameIdListeners.delete(listener) }
}

function fdSafe(fn, fallback) {
  try { return fn() } catch { return fallback }
}

/* 别名表：宿主侧若采用不同命名仍可命中；主名始终优先 */
const FD_RPC_ALIASES = {
  'fate-dice:workbench': ['fate-dice:read-workbench', 'fate-dice:workbench-state'],
  'fate-dice:save-global-settings': ['fate-dice:save-settings', 'fate-dice:global-settings'],
  'fate-dice:save-binding': ['fate-dice:bind-groups', 'fate-dice:save-bind']
}

function fdCall(ui, rpc, payload) {
  if (!ui || typeof ui.callHost !== 'function') return Promise.resolve({ ok: false, error: (globalThis.__dshTavernT?.("fateDiceBridge.deb43a50") ?? "宿主未提供 callHost") })
  const names = [rpc].concat(FD_RPC_ALIASES[rpc] || [])
  let lastError = (globalThis.__dshTavernT?.("fateDiceBridge.79374066") ?? "宿主调用失败")
  const attempt = index => {
    if (index >= names.length) return Promise.resolve({ ok: false, error: lastError })
    return Promise.resolve()
      .then(() => ui.callHost(names[index], payload))
      .then(data => ({ ok: true, data, rpc: names[index] }))
      .catch(error => {
        lastError = (error && error.message) || String(error || (globalThis.__dshTavernT?.("fateDiceBridge.79374066") ?? "宿主调用失败"))
        return attempt(index + 1)
      })
  }
  return attempt(0)
}

function fdWatch(ui, gameId, name, handler) {
  if (!ui || typeof ui.watchState !== 'function') return fdNoop
  return fdSafe(() => {
    const off = ui.watchState(gameId, name, handler)
    return typeof off === 'function' ? off : fdNoop
  }, fdNoop)
}

function fdStoreGet(key, fallback) {
  return fdSafe(() => {
    if (typeof window === 'undefined' || !window.localStorage) return fallback
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed === null || parsed === undefined ? fallback : parsed
  }, fallback)
}

function fdStoreSet(key, value) {
  return fdSafe(() => {
    if (typeof window === 'undefined' || !window.localStorage) return false
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  }, false)
}

function fdEnsureStyleInjected() {
  fdSafe(() => {
    if (typeof document === 'undefined' || !document.head) return
    const existing = document.getElementById(FD_STYLE_ID)
    if (existing) {
      if (existing.textContent !== CSS_TEXT) existing.textContent = CSS_TEXT
      return
    }
    const el = document.createElement('style')
    el.id = FD_STYLE_ID
    el.textContent = CSS_TEXT
    document.head.appendChild(el)
  })
}

function fdNumber(value, fallback) {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

function fdEvictLru(map, max) {
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/* 仅保留白名单内的检定参数（含发前暂停闸门）；其余历史字段一律丢弃 */
function fdNormalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const settings = { ...FD_DEFAULT_SETTINGS }
  for (const k of ['enabled', 'alwaysRoll', 'damperLinkage', 'tapeFallbackEnabled', 'autoSuccessEnabled', 'contestEnabled', 'preSendPause', 'multiCheckEnabled']) {
    if (typeof src[k] === 'boolean') settings[k] = src[k]
  }
  if (typeof src.autoHidden === 'boolean') settings.autoHidden = src.autoHidden
  else if (typeof src.allowHidden === 'boolean') settings.autoHidden = src.allowHidden
  if (typeof src.allowHeuristicFallback === 'boolean') settings.allowHeuristicFallback = src.allowHeuristicFallback
  else if (typeof src.heuristicFallback === 'boolean') settings.allowHeuristicFallback = src.heuristicFallback
  for (const [k, opts] of [
    ['sensitivity', FD_SENSITIVITY_OPTIONS], ['toneBias', FD_TONE_OPTIONS], ['animation', FD_ANIMATION_OPTIONS],
    ['revealTiming', FD_REVEAL_TIMING_OPTIONS], ['preSendScope', FD_PRE_SEND_SCOPE_OPTIONS], ['multiCheckMode', FD_MULTI_CHECK_MODE_OPTIONS]
  ]) {
    if (opts.some(o => o.value === src[k])) settings[k] = src[k]
  }
  for (const [k, opts] of [['preSendWait', FD_PRE_SEND_WAIT_OPTIONS], ['multiCheckMax', FD_MULTI_CHECK_MAX_OPTIONS]]) {
    const rounded = Math.round(fdNumber(src[k], settings[k]))
    if (opts.some(o => Number(o.value) === rounded)) settings[k] = rounded
  }
  return settings
}

function fdNormalizeRecent(raw) {
  if (!Array.isArray(raw)) return []
  return raw.filter(item => item && typeof item === 'object').map(item => ({
    turn: fdNumber(item.turn, 0),
    check: String(item.check || item.skill || (globalThis.__dshTavernT?.("common.f6751247") ?? "检定")),
    total: fdNumber(item.total, 0),
    tier: String(item.tier || 'success'),
    tierLabel: String(item.tierLabel || item.tier || (globalThis.__dshTavernT?.("common.0a2c91ce") ?? "结果")),
    hidden: Boolean(item.hidden),
    damper: Boolean(item.damperSynced ?? item.damper ?? false),
    rolledAt: fdNumber(item.rolledAt, 0)
  }))
}

function fdNormalizeFate(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const max = Math.max(1, fdNumber(src.max, 3))
  return { points: fdClamp(fdNumber(src.points, 2), 0, max), max, failCount: Math.max(0, fdNumber(src.failCount, 0)) }
}

function fdStatsFromSummary(summary) {
  const counts = summary.counts && typeof summary.counts === 'object' ? summary.counts : {}
  return {
    total: fdNumber(summary.total, 0),
    good: fdNumber(counts.critical, 0) + fdNumber(counts.success, 0),
    bad: fdNumber(counts.costly, 0) + fdNumber(counts.failure, 0) + fdNumber(counts.fumble, 0)
  }
}

function fdBindStatusSummary(view, status) {
  if (!status || typeof status !== 'object') return view
  const next = { ...view }
  if (status.judgeStatus) next.judgeStatus = status.judgeStatus
  if (status.fate) next.fate = fdNormalizeFate(status.fate)
  const summary = status.summary
  if (summary && typeof summary === 'object') {
    next.summary = summary
    next.stats = fdStatsFromSummary(summary)
    if (Array.isArray(summary.recent) && summary.recent.length) next.recent = fdNormalizeRecent(summary.recent)
  }
  return next
}

function fdEmptyCharacterProfile() {
  return { characterName: '', archetype: '', traits: [], mvuHighlights: [], customNote: '', updatedTurn: 0, updatedAt: 0 }
}

function fdEmptyContextSources() {
  return { playerName: '', hasCard: false, cardName: '', loreCount: 0, mvuKeyCount: 0, historyTurns: 0, backgroundModelReady: false }
}

const FD_PROFILE_SOURCES = [
  (globalThis.__dshTavernT?.("fateDiceBridge.5faece5e") ?? "角色卡"),
  (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"),
  'MVU',
  (globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文"),
  (globalThis.__dshTavernT?.("fateDiceBridge.a1bcc375") ?? "综合")
]

function fdNormalizeProfileTrait(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const label = String(src.label || src.name || src.trait || src.title || '').trim()
  if (!label) return null
  const source = FD_PROFILE_SOURCES.includes(src.source) ? src.source : (globalThis.__dshTavernT?.("fateDiceBridge.a1bcc375") ?? "综合")
  const bonus = fdClamp(fdNumber(src.bonus ?? src.value ?? src.mod, 0), -50, 50)
  return {
    id: String(src.id || (source + ':' + label)), name: label, label,
    tier: fdClamp(fdNumber(src.tier, 0), -3, 3), bonus,
    tone: src.tone === 'good' || src.tone === 'bad' || src.tone === 'neutral' ? src.tone : (bonus > 0 ? 'good' : (bonus < 0 ? 'bad' : 'neutral')),
    source, hidden: Boolean(src.hidden ?? src.dark ?? false), reason: String(src.reason || src.note || src.basis || '')
  }
}

function fdNormalizeMvuHighlights(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) {
    return raw.map(item => {
      if (item && typeof item === 'object') {
        const key = String(item.key || item.name || item.path || '').trim()
        return key ? { key, value: String(item.value === undefined || item.value === null ? '' : item.value) } : null
      }
      const text = String(item || '').trim()
      if (!text) return null
      const idx = text.indexOf(':')
      return idx < 0 ? { key: text, value: '' } : { key: text.slice(0, idx).trim(), value: text.slice(idx + 1).trim() }
    }).filter(Boolean).slice(0, 24)
  }
  if (typeof raw === 'object') {
    return Object.keys(raw).slice(0, 24).map(key => ({ key, value: String(raw[key] === undefined || raw[key] === null ? '' : raw[key]) }))
  }
  return []
}

function fdNormalizeCharacterProfile(raw) {
  if (!raw || typeof raw !== 'object') return fdEmptyCharacterProfile()
  return {
    characterName: String(raw.characterName || raw.name || raw.character || ''),
    archetype: String(raw.archetype || raw.tagline || raw.summary || ''),
    traits: Array.isArray(raw.traits) ? raw.traits.map(fdNormalizeProfileTrait).filter(Boolean).slice(0, 24) : [],
    mvuHighlights: fdNormalizeMvuHighlights(raw.mvuHighlights || raw.mvu || raw.variables),
    customNote: String(raw.customNote || raw.note || ''),
    updatedTurn: Math.max(0, fdNumber(raw.updatedTurn ?? raw.turn, 0)),
    updatedAt: Math.max(0, fdNumber(raw.updatedAt, 0))
  }
}

function fdNormalizeContextSources(raw) {
  if (!raw || typeof raw !== 'object') return fdEmptyContextSources()
  return {
    playerName: String(raw.playerName || raw.userName || ''),
    hasCard: Boolean(raw.hasCard ?? raw.cardReady ?? false),
    cardName: String(raw.cardName || raw.characterName || ''),
    loreCount: Math.max(0, fdNumber(raw.loreCount ?? raw.worldbookCount ?? raw.lore, 0)),
    mvuKeyCount: Math.max(0, fdNumber(raw.mvuKeyCount ?? raw.mvuCount ?? raw.variableCount, 0)),
    historyTurns: Math.max(0, fdNumber(raw.historyTurns ?? raw.turns ?? raw.history, 0)),
    backgroundModelReady: Boolean(raw.backgroundModelReady ?? raw.modelReady ?? false)
  }
}

function fdProfileCacheKey(gameId) { return String(gameId || '__global__') }

function fdLoadProfileCache(gameId) {
  const cache = fdStoreGet(FD_STORAGE_KEYS.characterProfile, null)
  return fdNormalizeCharacterProfile(cache && typeof cache === 'object' && !Array.isArray(cache) ? cache[fdProfileCacheKey(gameId)] : null)
}

function fdSaveProfileCache(gameId, profile) {
  const cache = fdStoreGet(FD_STORAGE_KEYS.characterProfile, null)
  const map = cache && typeof cache === 'object' && !Array.isArray(cache) ? { ...cache } : {}
  map[fdProfileCacheKey(gameId)] = fdNormalizeCharacterProfile(profile)
  return fdStoreSet(FD_STORAGE_KEYS.characterProfile, map)
}

function fdEmptyWorkbench() {
  const settings = { ...fdNormalizeSettings(fdStoreGet(FD_STORAGE_KEYS.settings, FD_DEFAULT_SETTINGS)), enabled: false }
  return {
    settings, rule: '2d6', autoCheck: true, binding: { enabled: false, autoCheck: true },
    damper: { available: false, linkage: settings.damperLinkage }, judgeStatus: { available: false },
    fate: { points: 2, max: 3, failCount: 0 }, lastTurn: 0,
    summary: { total: 0, counts: {}, recent: [] }, stats: { total: 0, good: 0, bad: 0 }, recent: [],
    characterProfile: fdLoadProfileCache(''), contextSources: fdEmptyContextSources(), source: 'local'
  }
}

function fdMergeWorkbench(base, raw) {
  if (!raw || typeof raw !== 'object') return base
  const view = { ...base }
  const payload = raw.workbench || raw.state || raw.data || raw

  const settingsSrc = payload.settings || payload.globalSettings || (payload.global && payload.global.settings) || null
  if (settingsSrc || payload.sensitivity || payload.animation) {
    view.settings = fdNormalizeSettings({ ...view.settings, ...(settingsSrc || {}), ...(settingsSrc ? {} : payload) })
  }
  if (payload.rule && FD_RULES.some(r => r.id === payload.rule)) view.rule = payload.rule
  const binding = payload.binding || payload.bind || null
  if (binding && typeof binding === 'object') {
    if (typeof binding.enabled === 'boolean' && (!settingsSrc || typeof settingsSrc.enabled !== 'boolean')) {
      view.settings = fdNormalizeSettings({ ...view.settings, enabled: binding.enabled })
    }
    if (typeof binding.autoCheck === 'boolean') view.autoCheck = binding.autoCheck
  }
  if (typeof payload.autoCheck === 'boolean') view.autoCheck = payload.autoCheck
  else if (typeof payload.autoSkillCheck === 'boolean') view.autoCheck = payload.autoSkillCheck
  view.binding = { ...view.binding, enabled: Boolean(view.settings && view.settings.enabled), autoCheck: view.autoCheck }

  const damper = payload.damper || payload.damperBridge || {}
  view.damper = {
    available: Boolean(payload.damperBridgeAvailable ?? damper.available ?? view.damper.available),
    linkage: Boolean(payload.damperLinkage ?? damper.linkage ?? view.settings.damperLinkage)
  }
  if (payload.judgeStatus) view.judgeStatus = payload.judgeStatus
  if (typeof payload.agentToolAvailable === 'boolean') view.agentToolAvailable = payload.agentToolAvailable
  if (payload.fate) view.fate = fdNormalizeFate(payload.fate)
  if (Object.prototype.hasOwnProperty.call(payload, 'pendingEncounter')) view.pendingEncounter = payload.pendingEncounter || null
  if (payload.lastTurn !== undefined) view.lastTurn = Math.max(0, fdNumber(payload.lastTurn, view.lastTurn || 0))
  else if (payload.turn !== undefined && fdNumber(payload.turn, 0) > 0) view.lastTurn = Math.max(view.lastTurn || 0, fdNumber(payload.turn, 0))
  if (payload.summary) {
    view.stats = fdStatsFromSummary(payload.summary)
    if (Array.isArray(payload.summary.recent)) view.recent = fdNormalizeRecent(payload.summary.recent)
  }
  if (Array.isArray(payload.recent)) view.recent = fdNormalizeRecent(payload.recent)
  if (payload.characterProfile || payload.profile) view.characterProfile = fdNormalizeCharacterProfile(payload.characterProfile || payload.profile)
  if (payload.contextSources || payload.context) view.contextSources = fdNormalizeContextSources(payload.contextSources || payload.context)
  view.source = payload.source === 'local' ? 'local' : 'host'
  return view
}

/* ---- 运行态开关感知、按局楼层缓存与单帧微任务合批读取 ---- */
const fdRuntimeFlags = { known: false, enabled: false, autoCheck: true, preSendPause: false, byGame: new Map() }
const fdTurnCacheByGame = new Map()
const fdPendingTurnBatches = new Map()
const fdBootstrapByUi = new WeakMap()
const fdSavedSettingsListeners = new Set()
const FD_MAX_CACHED_GAMES = 16
const FD_MAX_CACHED_TURNS_PER_GAME = 256
const FD_FLAG_KEYS = ['enabled', 'autoCheck', 'preSendPause']

function fdNoteRuntimeFlags(gameId, raw) {
  if (!raw || typeof raw !== 'object') return
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : raw
  const globalSrc = raw.globalSettings && typeof raw.globalSettings === 'object' ? raw.globalSettings : null
  const picked = {}
  let anyFlag = false
  for (const k of FD_FLAG_KEYS) {
    if (typeof raw[k] === 'boolean') { picked[k] = raw[k]; anyFlag = true }
    else if (typeof settings[k] === 'boolean') { picked[k] = settings[k]; anyFlag = true }
  }
  if (!anyFlag && !globalSrc) return

  const gid = String(gameId || '').trim()
  const isGlobalScope = !gid || gid === '__fate_dice_global__'
  if (globalSrc) {
    fdRuntimeFlags.known = true
    for (const k of FD_FLAG_KEYS) { if (typeof globalSrc[k] === 'boolean') fdRuntimeFlags[k] = globalSrc[k] }
  } else if (isGlobalScope) {
    fdRuntimeFlags.known = true
    Object.assign(fdRuntimeFlags, picked)
  }
  if (!isGlobalScope) {
    const prev = fdRuntimeFlags.byGame.get(gid) || { enabled: fdRuntimeFlags.enabled, autoCheck: fdRuntimeFlags.autoCheck, preSendPause: fdRuntimeFlags.preSendPause }
    fdRuntimeFlags.byGame.delete(gid)
    fdRuntimeFlags.byGame.set(gid, { ...prev, ...picked })
    fdEvictLru(fdRuntimeFlags.byGame, FD_MAX_CACHED_GAMES)
  }
}

function fdIsEnabledForGame(gameId) {
  const gid = String(gameId || '').trim()
  if (gid && fdRuntimeFlags.byGame.has(gid)) return fdRuntimeFlags.byGame.get(gid).enabled
  return fdRuntimeFlags.known ? fdRuntimeFlags.enabled : null
}

function fdMayNeedPreSendGate(gameId) {
  const gid = String(gameId || '').trim()
  const entry = (gid && fdRuntimeFlags.byGame.get(gid)) || (fdRuntimeFlags.known ? fdRuntimeFlags : null)
  if (entry) return Boolean(entry.enabled && entry.autoCheck && entry.preSendPause)
  const localSettings = fdNormalizeSettings(fdStoreGet(FD_STORAGE_KEYS.settings, FD_DEFAULT_SETTINGS))
  return Boolean(localSettings.enabled && localSettings.preSendPause)
}

function fdGetGameTurnCache(gameId) {
  const gid = String(gameId || '').trim()
  if (!gid) return null
  const map = fdTurnCacheByGame.get(gid) || new Map()
  fdTurnCacheByGame.delete(gid)
  fdTurnCacheByGame.set(gid, map)
  fdEvictLru(fdTurnCacheByGame, FD_MAX_CACHED_GAMES)
  return map
}

function fdRememberTurnRecord(gameId, turn, record) {
  const t = Math.floor(fdNumber(turn, 0))
  if (!gameId || t <= 0 || (record && record.streaming === true)) return
  const map = fdGetGameTurnCache(gameId)
  if (!map) return
  map.delete(t)
  map.set(t, record || null)
  fdEvictLru(map, FD_MAX_CACHED_TURNS_PER_GAME)
}

function fdInvalidateTurnCache(gameId, turn) {
  const gid = String(gameId || '').trim()
  if (!gid) { fdTurnCacheByGame.clear(); return [] }
  const targetTurn = Math.floor(fdNumber(turn, 0))
  const map = fdTurnCacheByGame.get(gid)
  if (!map) return targetTurn > 0 ? [targetTurn] : []
  if (targetTurn <= 0) { map.clear(); return [] }
  const affected = new Set([targetTurn])
  map.forEach((cached, cachedTurn) => {
    if (cached && cached.rerollState && cached.rerollState.allowed) affected.add(cachedTurn)
  })
  affected.forEach(t => map.delete(t))
  return Array.from(affected)
}

function fdBootstrapActiveGame(ui) {
  if (!ui || typeof ui !== 'object') return Promise.resolve(null)
  const existing = fdBootstrapByUi.get(ui)
  if (existing) return existing
  const task = fdCall(ui, FD_RPC.status, {})
    .then(res => {
      if (!res || !res.ok || !res.data) return null
      const active = res.data.activeGameId || res.data.gameId || ''
      fdNoteRuntimeFlags(active, res.data)
      if (active) fdNoteActiveGameId(String(active))
      return res.data
    })
    .catch(() => null)
    .finally(() => { fdBootstrapByUi.delete(ui) })
  fdBootstrapByUi.set(ui, task)
  return task
}

function fdReadTurnBatched(ui, options) {
  const opts = options && typeof options === 'object' ? options : {}
  const gameId = String(opts.gameId || fdGetActiveGameId() || '').trim()
  const turn = Math.floor(fdNumber(opts.turn, 0))
  const streaming = Boolean(opts.streaming)
  const latest = Boolean(opts.latest)
  const force = Boolean(opts.force)

  if (!ui || typeof ui.callHost !== 'function') {
    return Promise.resolve({ ok: false, error: (globalThis.__dshTavernT?.("fateDiceBridge.deb43a50") ?? "宿主未提供 callHost") })
  }
  if ((!gameId && turn <= 0 && !streaming && !latest) || (streaming && !latest && fdIsEnabledForGame(gameId) === false)) {
    return Promise.resolve({ ok: true, data: null })
  }
  if (gameId && turn > 0 && !streaming && !latest && !force) {
    const map = fdTurnCacheByGame.get(gameId)
    if (map && map.has(turn)) return Promise.resolve({ ok: true, data: map.get(turn), cached: true })
  }

  const batchKey = gameId || '__active__'
  let batch = fdPendingTurnBatches.get(batchKey)
  if (!batch || batch.ui !== ui) {
    batch = { ui, gameId, turns: new Set(), streamingTurn: 0, streamingOnly: false, includeLatest: false, latestTurn: 0, latestStreaming: false, waiters: [] }
    fdPendingTurnBatches.set(batchKey, batch)
    Promise.resolve().then(() => {
      if (fdPendingTurnBatches.get(batchKey) === batch) fdPendingTurnBatches.delete(batchKey)
      const turnsList = Array.from(batch.turns)
      const payload = {
        gameId: batch.gameId || undefined,
        turns: turnsList,
        ...(batch.streamingTurn > 0 ? { streamingTurn: batch.streamingTurn } : {}),
        ...(batch.streamingOnly ? { streaming: true } : {}),
        ...(batch.includeLatest ? { includeLatest: true, latestTurn: batch.latestTurn, latestStreaming: batch.latestStreaming } : {})
      }
      fdCall(batch.ui, FD_RPC.readTurns, payload).then(res => {
        if (res && res.ok && res.data && typeof res.data === 'object' && res.data.turns && typeof res.data.turns === 'object') {
          const resolvedId = String(res.data.gameId || batch.gameId || '').trim()
          if (resolvedId) fdNoteActiveGameId(resolvedId)
          fdNoteRuntimeFlags(resolvedId, res.data)
          turnsList.forEach(t => {
            const rec = Object.prototype.hasOwnProperty.call(res.data.turns, String(t)) ? res.data.turns[String(t)] : null
            if (t !== batch.streamingTurn && !(rec && rec.streaming === true)) fdRememberTurnRecord(resolvedId, t, rec)
          })
          if (res.data.latest && res.data.latest.turn > 0 && res.data.latest.streaming !== true && (res.data.latest.roll || res.data.latest.judged)) {
            fdRememberTurnRecord(resolvedId, res.data.latest.turn, res.data.latest)
          }
          batch.waiters.forEach(w => {
            const item = w.latest ? (res.data.latest || null)
              : w.turn > 0 ? (Object.prototype.hasOwnProperty.call(res.data.turns, String(w.turn)) ? res.data.turns[String(w.turn)] : null)
              : w.streaming ? (res.data.streamingRecord || null) : null
            w.resolve({ ok: true, data: item })
          })
          return
        }
        batch.waiters.forEach(w => {
          fdCall(batch.ui, FD_RPC.readTurn, {
            gameId: batch.gameId || '', turn: w.turn,
            ...(w.streaming ? { streaming: true } : {}), ...(w.latest ? { latest: true } : {})
          }).then(single => {
            const singleData = single && single.ok ? single.data : null
            const resolvedId = String((singleData && singleData.gameId) || batch.gameId || '').trim()
            if (singleData && typeof singleData === 'object') fdNoteRuntimeFlags(resolvedId, singleData)
            if (resolvedId && w.turn > 0 && !w.streaming && !w.latest && single && single.ok && !(singleData && singleData.streaming === true)) {
              fdRememberTurnRecord(resolvedId, w.turn, singleData || null)
            }
            w.resolve(single)
          })
        })
      })
    })
  }

  if (latest) {
    batch.includeLatest = true
    if (turn > batch.latestTurn) batch.latestTurn = turn
    if (streaming) batch.latestStreaming = true
  } else if (turn > 0) {
    batch.turns.add(turn)
    if (streaming) batch.streamingTurn = turn
  } else if (streaming) {
    batch.streamingOnly = true
  }

  return new Promise(resolve => { batch.waiters.push({ turn, streaming, latest, resolve }) })
}

function fdLoadWorkbench(ui, gameId) {
  const base = fdEmptyWorkbench()
  const finalizeView = view => {
    const cachedProfile = fdLoadProfileCache(gameId)
    const hasHostProfile = Boolean(view.characterProfile && (view.characterProfile.traits || []).length)
    const next = (!hasHostProfile && (cachedProfile.traits.length || cachedProfile.customNote)) ? { ...view, characterProfile: cachedProfile } : view
    if (!gameId) next.source = 'local'
    return next
  }
  return fdCall(ui, FD_RPC.workbench, { gameId: gameId || null })
    .then(res => {
      if (res.ok && res.data && typeof res.data === 'object') {
        fdNoteRuntimeFlags(gameId, res.data)
        const view = fdMergeWorkbench(base, res.data)
        if (res.data.summary !== undefined || res.data.judgeStatus !== undefined || res.data.settings !== undefined) return finalizeView(view)
      }
      return fdCall(ui, FD_RPC.status, { gameId: gameId || undefined }).then(status => {
        let view = res.ok && res.data ? fdMergeWorkbench(base, res.data) : base
        if (status.ok && status.data) {
          fdNoteRuntimeFlags(gameId, status.data)
          view = fdBindStatusSummary(view, status.data)
          if (!gameId) view.judgeStatus = status.data.judgeStatus || view.judgeStatus
        }
        return finalizeView(view)
      })
    })
    .catch(() => base)
}

function fdPersistSettings(ui, settings) {
  const src = settings && typeof settings === 'object' ? settings : {}
  const hasEnabled = Object.prototype.hasOwnProperty.call(src, 'enabled') && typeof src.enabled === 'boolean'
  const normalized = fdNormalizeSettings(src)
  fdStoreSet(FD_STORAGE_KEYS.settings, hasEnabled ? normalized : { ...normalized, enabled: false })
  const outgoing = { ...normalized }
  if (!hasEnabled) delete outgoing.enabled
  fdNoteRuntimeFlags('', hasEnabled ? { settings: normalized } : { preSendPause: normalized.preSendPause })
  fdRuntimeFlags.byGame.forEach(entry => { entry.preSendPause = normalized.preSendPause })
  fdInvalidateTurnCache('')
  return fdCall(ui, FD_RPC.saveSettings, { settings: outgoing }).then(res => {
    if (res.ok && res.data?.ok && res.data.settings) {
      if (hasEnabled) {
        fdNoteRuntimeFlags('', res.data)
        fdSavedSettingsListeners.forEach(listener => listener(res.data.settings))
      } else {
        fdNoteRuntimeFlags('', { preSendPause: res.data.settings.preSendPause })
      }
    }
    return { ...res, local: true }
  })
}

/* 本局绑定同步「本局启用开关 / 自动行动检定 / 骰制」 */
function fdPersistBinding(ui, gameId, binding) {
  if (!gameId) return Promise.resolve({ ok: false, error: (globalThis.__dshTavernT?.("fateDiceBridge.dea0978e") ?? "需要进入对话后绑定") })
  const src = binding && typeof binding === 'object' ? binding : {}
  const payload = {}
  if (typeof src.enabled === 'boolean') payload.enabled = src.enabled
  if (typeof src.autoCheck === 'boolean') payload.autoCheck = src.autoCheck
  if (typeof src.rule === 'string' && src.rule) payload.rule = src.rule
  if (typeof payload.enabled === 'boolean' || typeof payload.autoCheck === 'boolean') fdNoteRuntimeFlags(gameId, payload)
  fdInvalidateTurnCache(gameId)
  return fdCall(ui, FD_RPC.saveBinding, { gameId, binding: payload }).then(res => {
    if (res && res.ok && res.data && res.data.ok !== false) {
      const resolvedEnabled = typeof res.data.enabled === 'boolean'
        ? res.data.enabled
        : (typeof res.data.settings?.enabled === 'boolean' ? res.data.settings.enabled : payload.enabled)
      if (typeof resolvedEnabled === 'boolean') {
        fdNoteRuntimeFlags(gameId, { enabled: resolvedEnabled, ...(res.data.settings ? { settings: res.data.settings } : {}) })
        fdSavedSettingsListeners.forEach(listener => listener({ enabled: resolvedEnabled, gameId }))
      }
    }
    return res
  })
}

function fdFreeRoll(ui, gameId, expression, options) {
  const opts = options && typeof options === 'object' ? options : {}
  return fdCall(ui, FD_RPC.freeRoll, {
    gameId: gameId || null, expression,
    ...(opts.injectAsEncounter ? { injectAsEncounter: true } : {}),
    ...(opts.clearEncounter ? { clearEncounter: true } : {})
  })
}

/* ---- AI 角色动态画像：刷新提取 / 备注保存 ---- */
function fdRefreshProfile(ui, gameId) {
  if (!gameId) return Promise.resolve({ ok: false, error: (globalThis.__dshTavernT?.("fateDiceBridge.7e60ca79") ?? "需要进入对话后才能提取角色能力画像") })
  return fdCall(ui, FD_RPC.refreshProfile, { gameId }).then(res => {
    const data = (res && res.data) || null
    const profile = fdNormalizeCharacterProfile((data && (data.characterProfile || data.profile)) || null)
    const contextSources = fdNormalizeContextSources((data && (data.contextSources || data.context)) || null)
    const hasProfile = Boolean(profile.characterName || profile.archetype || profile.traits.length)
    if (hasProfile) fdSaveProfileCache(gameId, profile)
    return {
      ok: Boolean(res && res.ok && (!data || data.ok !== false)) && hasProfile,
      error: (data && data.error) || (res && res.error) || (hasProfile ? '' : (globalThis.__dshTavernT?.("fateDiceBridge.eb4b88af") ?? "宿主尚未返回画像数据")),
      characterProfile: hasProfile ? profile : null,
      contextSources,
      raw: data
    }
  })
}

function fdSaveProfileNote(ui, gameId, payload) {
  const src = payload && typeof payload === 'object' ? payload : {}
  const customNote = String(src.customNote || '')
  const rule = src.rule ? String(src.rule) : ''
  if (gameId) fdSaveProfileCache(gameId, { ...fdLoadProfileCache(gameId), customNote, updatedAt: Date.now() })
  if (rule) fdInvalidateTurnCache(gameId || '')
  return fdCall(ui, FD_RPC.saveProfileNote, { gameId: gameId || null, customNote, ...(rule ? { rule } : {}) }).then(res => ({ ...res, customNote }))
}

function fdTierOf(tier) {
  const value = String(tier || 'success')
  return ['critical', 'success', 'costly', 'failure', 'fumble', 'hidden'].includes(value) ? value : 'success'
}

const FD_TIER_COLORS = { critical: '#c8941f', success: '#2f8f66', costly: '#b9772f', failure: '#bb5044', fumble: '#a8402f', hidden: '#8a8a95' }
function fdTierColor(tier) { return FD_TIER_COLORS[fdTierOf(tier)] || FD_TIER_COLORS.success }
