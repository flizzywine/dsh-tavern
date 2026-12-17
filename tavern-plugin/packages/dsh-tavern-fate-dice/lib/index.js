import { createHash } from 'node:crypto'
import {
  DICE_RULES, DIFFICULTY_LABELS, DIFFICULTY_TIERS, OUTCOME_LABELS, OUTCOME_TIERS,
  RULE_LABELS, RULE_TARGETS, SKILL_BUDGET_SPECS,
  aggregateRollTier, generateFateTape, normalizeDifficulty, normalizeRule,
  parseAllTapeUsagesFromText, rollCheck, rollExpression
} from './dice-engine.js'
import {
  SKILL_CATEGORIES, buildProfileDigest, collectCharacterMaterial, diffCharacterProfiles,
  normalizeCharacterProfile, refreshProfileWithBackgroundLlm, resolveDomainChoice,
  resolveEffectiveCapability, summarizeMvuVariables
} from './auto-profiler.js'
import { buildDamperJudgeQuestions, resolveCheckFromDamperContext } from './damper-bridge.js'
import { judgeActionDifficulty } from './difficulty-judge.js'
import { MULTI_CHECK_MAX_DEFAULT, MULTI_CHECK_MODES, decomposeMultiChecks, normalizeMultiCheckSettings, normalizeRollList } from './multi-check.js'
import { buildEncounterInjection, buildFateTapeInjection, buildHybridTapeInjection, buildMultiTurnInjection, buildTurnInjection, extractContextSnippet } from './prompt-builder.js'
import {
  PRE_SEND_GATE_HOST_BUDGET_MS, PRE_SEND_GATE_IDLE_MS, PRE_SEND_GATE_REROLL_RESERVE_MS, PRE_SEND_GATE_WAIT_DEFAULT_SEC,
  createPreSendGateBroker, normalizePreSendGateSettings, planPreSendGate, resolvePreSendGateAction
} from './pre-send-gate.js'

export const name = 'dsh-tavern-fate-dice'
export const inject = ['tavern']
export const PLUGIN_VERSION = '1.4.2'

const TONE_BIAS_BONUS = Object.freeze({ balanced: 0, heroic: 1, gritty: -1 })
const SENSITIVITY_VALUES = Object.freeze(['strict', 'normal', 'rare'])
const ANIMATION_VALUES = Object.freeze([
  'atelier', 'pixel', 'etching', 'urushi', 'bauhaus', 'murano', 'monogatari',
  'bounce', 'prism', 'inferno', 'cyber', 'jianxin', 'singularity', 'compact', 'none'
])
const MONOGATARI_ACTOR_VALUES = Object.freeze(['auto', 'hitagi', 'shinobu', 'hanekawa', 'mayoi', 'dual', 'dual2'])
const MONOGATARI_INTRO_VALUES = Object.freeze(['full', 'fast'])
const TONE_VALUES = Object.freeze(Object.keys(TONE_BIAS_BONUS))
const REVEAL_TIMING_VALUES = Object.freeze(['immediate', 'stream-end'])
const GLOBAL_GAME_ID = '__fate_dice_global__'
const MAX_CACHE_ENTRIES = 60
const MAX_SETTLED_LOCKS = 60
const DEFAULT_FATE_POINTS = 2
const MAX_FATE_POINTS = 3
const FAILS_PER_FATE_RECHARGE = 2
const AGENT_DICE_TOOL_NAME = 'fate_dice_roll'
const GAME_CONFIG_OVERRIDE_KEYS = Object.freeze(['autoCheck', 'enabled', 'rule'])
const BOOL_SETTING_KEYS = Object.freeze([
  'enabled', 'autoCheck', 'alwaysRoll', 'damperLinkage', 'allowHidden',
  'allowHeuristicFallback', 'tapeFallbackEnabled', 'autoSuccessEnabled',
  'contestEnabled', 'preSendPause', 'multiCheckEnabled'
])
const ENUM_SETTING_LISTS = Object.freeze([
  ['sensitivity', SENSITIVITY_VALUES], ['animation', ANIMATION_VALUES],
  ['monogatariActor', MONOGATARI_ACTOR_VALUES], ['monogatariIntroMode', MONOGATARI_INTRO_VALUES],
  ['toneBias', TONE_VALUES], ['revealTiming', REVEAL_TIMING_VALUES], ['multiCheckMode', MULTI_CHECK_MODES]
])

export const DEFAULT_GLOBAL_SETTINGS = Object.freeze({
  enabled: false, autoCheck: true, alwaysRoll: false, damperLinkage: true,
  allowHeuristicFallback: false, tapeFallbackEnabled: false, autoSuccessEnabled: true, contestEnabled: true,
  revealTiming: 'immediate', rule: '2d6', sensitivity: 'normal', toneBias: 'balanced', allowHidden: true,
  animation: 'atelier', monogatariActor: 'auto', monogatariIntroMode: 'full', monogatariMediaBase: '',
  preSendPause: false, preSendScope: 'both', preSendWait: PRE_SEND_GATE_WAIT_DEFAULT_SEC,
  multiCheckEnabled: false, multiCheckMode: 'decompose', multiCheckMax: MULTI_CHECK_MAX_DEFAULT
})

function hashText(text) {
  return createHash('sha1').update(String(text || '').trim()).digest('hex').slice(0, 16)
}

function extractActionInput(raw) {
  return String(raw || '')
    .replace(/\n*<current_body>[\s\S]*$/i, '')
    .replace(/\n*<rewrite_request>[\s\S]*$/i, '')
    .replace(/\n*<turn_extra_request>[\s\S]*$/i, '')
    .trim()
}

function settingsCacheSignature(s) {
  if (!s || typeof s !== 'object') return ''
  return [
    s.rule || '2d6', s.sensitivity || 'normal', s.toneBias || 'balanced',
    s.alwaysRoll ? 1 : 0, s.allowHidden ? 1 : 0, s.damperLinkage ? 1 : 0,
    s.allowHeuristicFallback ? 1 : 0, s.tapeFallbackEnabled ? 1 : 0,
    s.autoSuccessEnabled !== false ? 1 : 0, s.contestEnabled !== false ? 1 : 0,
    s.multiCheckEnabled ? 1 : 0, s.multiCheckMode || 'decompose', s.multiCheckMax || MULTI_CHECK_MAX_DEFAULT
  ].join(':')
}

function toInt(value, fallback = 0) {
  const num = Number(value)
  return Number.isFinite(num) ? Math.trunc(num) : fallback
}

function emptySummary() {
  return { total: 0, counts: { critical: 0, success: 0, costly: 0, failure: 0, fumble: 0 }, recent: [] }
}

function appendToSummary(prev, roll, turn, damperSynced = false, options = {}) {
  const base = prev && typeof prev === 'object' ? prev : emptySummary()
  if (!roll || typeof roll !== 'object') return base
  const turnNum = Number(turn) || 0
  const rawRecent = Array.isArray(base.recent) ? base.recent : []
  const reusedSettled = Boolean(options?.reusedSettled)
  const prevRecent = (!reusedSettled && !options?.replaceExistingTurn && turnNum > 0)
    ? rawRecent.filter(item => (Number(item?.turn) || 0) <= turnNum)
    : rawRecent
  const existingForTurn = turnNum > 0 ? prevRecent.find(item => Number(item?.turn) === turnNum) : null
  const counts = { ...emptySummary().counts, ...(base.counts || {}) }
  let total = Number(base.total) || 0

  if (!(reusedSettled && existingForTurn)) {
    if ((options?.replaceExistingTurn || existingForTurn) && existingForTurn) {
      if (existingForTurn.tier && Object.hasOwn(counts, existingForTurn.tier)) {
        counts[existingForTurn.tier] = Math.max(0, (Number(counts[existingForTurn.tier]) || 0) - 1)
      }
      if (Object.hasOwn(counts, roll.tier)) counts[roll.tier] += 1
    } else {
      if (Object.hasOwn(counts, roll.tier)) counts[roll.tier] += 1
      total += 1
    }
  }

  const synced = Boolean(damperSynced || roll.damper?.applied)
  const entry = {
    turn: turnNum, rule: roll.rule, check: roll.check, skillId: roll.skillId || 'general',
    skillBonus: Number(roll.skillBonus) || 0, difficulty: roll.difficulty, difficultyLabel: roll.difficultyLabel,
    total: roll.total, target: roll.target, tier: roll.tier, tierLabel: roll.tierLabel,
    hidden: Boolean(roll.hidden), damperSynced: synced, damper: synced, rolledAt: roll.rolledAt || Date.now()
  }
  return { total, counts, recent: [entry, ...prevRecent.filter(item => item.turn !== entry.turn)].slice(0, 10) }
}

function sanitizeSettings(input = {}, fallback = DEFAULT_GLOBAL_SETTINGS) {
  const next = { ...DEFAULT_GLOBAL_SETTINGS, ...(fallback || {}) }
  const source = input && typeof input === 'object' ? input : {}
  for (const key of BOOL_SETTING_KEYS) { if (source[key] !== undefined) next[key] = Boolean(source[key]) }
  if (source.autoHidden !== undefined && source.allowHidden === undefined) next.allowHidden = Boolean(source.autoHidden)
  if (source.heuristicFallback !== undefined && source.allowHeuristicFallback === undefined) next.allowHeuristicFallback = Boolean(source.heuristicFallback)
  if (source.rule !== undefined) next.rule = normalizeRule(source.rule)
  for (const [key, allowed] of ENUM_SETTING_LISTS) {
    if (source[key] !== undefined && allowed.includes(source[key])) next[key] = source[key]
  }
  if (source.monogatariMediaBase !== undefined) next.monogatariMediaBase = String(source.monogatariMediaBase || '').trim().slice(0, 320)
  if (source.preSendScope !== undefined) next.preSendScope = source.preSendScope
  if (source.preSendWait !== undefined) next.preSendWait = source.preSendWait
  if (source.multiCheckMax !== undefined) next.multiCheckMax = source.multiCheckMax
  const gateDefaults = normalizePreSendGateSettings(next)
  const multiDefaults = normalizeMultiCheckSettings(next)
  return {
    ...next,
    preSendScope: gateDefaults.scope, preSendWait: gateDefaults.waitSec,
    multiCheckEnabled: multiDefaults.enabled, multiCheckMode: multiDefaults.mode, multiCheckMax: multiDefaults.maxChecks
  }
}

function normalizeGlobalStore(raw) {
  const data = raw && typeof raw === 'object' ? raw : {}
  const prevVersion = toInt(data.version, 0)
  const settings = sanitizeSettings(data.settings, DEFAULT_GLOBAL_SETTINGS)
  /* v4 起命运之骰的开启/关闭改为按会话记忆：迁移旧版存盘（version < 4）时重置历史全局 enabled */
  if (prevVersion > 0 && prevVersion < 4) settings.enabled = false
  return { version: 4, settings, updatedAt: toInt(data.updatedAt, Date.now()) }
}

function normalizeFateState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const rawPoints = src.points === undefined ? DEFAULT_FATE_POINTS : toInt(src.points, DEFAULT_FATE_POINTS)
  return {
    points: Math.max(0, Math.min(MAX_FATE_POINTS, rawPoints)), max: MAX_FATE_POINTS,
    failCount: Math.max(0, toInt(src.failCount, 0)), lastAwardTurn: Math.max(0, toInt(src.lastAwardTurn, 0))
  }
}

function applyPushRollConsequences(roll) {
  if (!roll || typeof roll !== 'object') return roll
  if (roll.tier === 'failure') { roll.tier = 'fumble'; roll.tierLabel = OUTCOME_LABELS.fumble; roll.pushedFumble = true }
  else if (roll.tier === 'critical') { roll.tier = 'success'; roll.tierLabel = OUTCOME_LABELS.success; roll.pushedCapped = true }
  if (roll.tier === 'success' || roll.tier === 'costly') roll.pushedCostRequired = true
  roll.rerollMeta = { count: 1, mode: 'push', label: '孤注一掷' }
  return roll
}

function applyRerollMode(roll, mode, fate) {
  if (mode === 'push') applyPushRollConsequences(roll)
  else if (mode === 'fate') {
    roll.rerollMeta = { count: 1, mode: 'fate', label: '逆命重投', fateRemaining: Math.max(0, normalizeFateState(fate).points - 1) }
  }
  return roll
}

function cleanRollsForLock(rolls) {
  return normalizeRollList(rolls).map(item => {
    const copy = structuredClone(item)
    delete copy.reusedOnRegenerate
    return copy
  })
}

function isUnconfiguredDamper(damperContext) {
  const code = damperContext?.outcome?.status === 'bypassed' ? String(damperContext.outcome.code || '') : ''
  return code === 'DAMPER_NO_KEY' || code === 'DAMPER_INVALID_CONFIG' || code === 'DAMPER_AUTH_ERROR' ? code : ''
}

function evaluateRerollEligibility({ turn, game, roll, rolls = null, pending = null, settledLock = null, liveLatestTurn = 0, inFlightPreSend = false } = {}) {
  const fate = normalizeFateState(game?.fate)
  const list = normalizeRollList(rolls && rolls.length ? rolls : roll)
  const primaryRoll = list[0] || roll || null
  const base = {
    allowed: false, canFate: false, canPush: false, recommendedMode: null,
    fatePoints: fate.points, fateMax: fate.max, failCount: fate.failCount,
    rerollCount: 0, rerollableIndices: [], code: 'NO_ROLL', reason: '本轮无检定记录'
  }
  const turnNum = toInt(turn, 0)
  if (!primaryRoll || typeof primaryRoll !== 'object' || turnNum <= 0) return base

  const rerollCount = Math.max(toInt(primaryRoll.rerollMeta?.count, 0), ...list.map(r => toInt(r?.rerollMeta?.count, 0)), toInt(settledLock?.rerollCount, 0), toInt(pending?.rerollCount, 0))
  base.rerollCount = rerollCount
  if (rerollCount >= 1) return { ...base, code: 'ALREADY_REROLLED', reason: '本轮已重投锁定（每轮限 1 次）' }

  const isActivePending = Boolean(inFlightPreSend || (pending && toInt(pending.turn, 0) === turnNum))
  const liveTurn = toInt(liveLatestTurn, 0), storedLastTurn = toInt(game?.lastTurn, 0)
  const effectiveStoredLastTurn = (liveTurn > 0 && storedLastTurn > liveTurn && !game?.settledRolls?.[String(storedLastTurn)]) ? liveTurn : storedLastTurn
  const latestTurn = Math.max(effectiveStoredLastTurn, toInt(pending?.turn, 0))
  const isCurrentLiveFloor = liveTurn > 0 && turnNum >= liveTurn && !game?.settledRolls?.[String(latestTurn)]
  if (!isActivePending && !(liveTurn > 0 && turnNum === liveTurn) && !isCurrentLiveFloor && latestTurn > 0 && turnNum < latestTurn) {
    return { ...base, code: 'HISTORY_LOCKED', reason: '仅最新楼层可重投，历史因果已锁定' }
  }

  const rerollableIndices = []
  list.forEach((item, idx) => {
    if (item && !item.hidden && item.tier !== 'critical' && item.tier !== 'success') rerollableIndices.push(idx)
  })
  if (!rerollableIndices.length) {
    return list.every(item => item?.hidden)
      ? { ...base, code: 'HIDDEN_LOCKED', reason: '感知/洞察类暗骰不可重投' }
      : { ...base, code: 'ALREADY_SUCCEEDED', reason: '检定已达成成功，无需重投' }
  }
  const canFate = fate.points > 0
  return { ...base, allowed: true, canFate, canPush: true, recommendedMode: canFate ? 'fate' : 'push', rerollableIndices, code: 'OK', reason: '' }
}

function advanceFateOnSettle(prevFate, { turnNum, roll, reusedSettled, forceReroll, hadPriorLock } = {}) {
  const fate = normalizeFateState(prevFate)
  if (!roll || reusedSettled || forceReroll || hadPriorLock || (Number(roll.rerollMeta?.count) || 0) > 0 || turnNum <= 0 || turnNum <= fate.lastAwardTurn) return fate
  if (roll.tier === 'fumble') return { ...fate, points: Math.min(fate.max, fate.points + 1), failCount: 0, lastAwardTurn: turnNum }
  if (roll.tier === 'failure') {
    const nextFail = fate.failCount + 1
    return nextFail >= FAILS_PER_FATE_RECHARGE
      ? { ...fate, points: Math.min(fate.max, fate.points + 1), failCount: 0, lastAwardTurn: turnNum }
      : { ...fate, failCount: nextFail, lastAwardTurn: turnNum }
  }
  return fate
}

function normalizeSettledRolls(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const entries = []
  for (const [key, item] of Object.entries(raw)) {
    if (!item || typeof item !== 'object') continue
    const turn = toInt(item.turn ?? key, 0)
    const inputHash = typeof item.inputHash === 'string' ? item.inputHash.trim() : ''
    if (turn <= 0 || !inputHash || !item.roll || typeof item.roll !== 'object') continue
    entries.push([String(turn), {
      turn, input: typeof item.input === 'string' ? item.input : '', inputHash,
      roll: item.roll, rolls: normalizeRollList(item.rolls?.length ? item.rolls : item.roll),
      judged: item.judged && typeof item.judged === 'object' ? item.judged : null,
      damperUsed: Boolean(item.damperUsed),
      rerollCount: Math.max(0, toInt(item.rerollCount, item.roll?.rerollMeta?.count || 0)),
      preSendHandled: Boolean(item.preSendHandled), lockedAt: toInt(item.lockedAt, Date.now())
    }])
  }
  entries.sort((a, b) => a[1].turn - b[1].turn)
  return Object.fromEntries(entries.slice(-MAX_SETTLED_LOCKS))
}

function normalizeGameState(raw, fallbackRule = '2d6') {
  const data = raw && typeof raw === 'object' ? raw : {}
  const config = data.config && typeof data.config === 'object' ? { ...data.config } : {}
  const rule = normalizeRule(config.rule || fallbackRule)
  return {
    version: 3, config,
    characterProfile: normalizeCharacterProfile(data.characterProfile && typeof data.characterProfile === 'object' ? data.characterProfile : {}, rule),
    fate: normalizeFateState(data.fate),
    settledRolls: normalizeSettledRolls(data.settledRolls),
    summary: data.summary && typeof data.summary === 'object' ? data.summary : emptySummary(),
    lastRoll: data.lastRoll && typeof data.lastRoll === 'object' ? data.lastRoll : null,
    lastTurn: toInt(data.lastTurn, 0),
    updatedAt: toInt(data.updatedAt, Date.now())
  }
}

export function apply(ctx) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern !== 'object') return

  let runtimeLlm = null
  let agentToolRegistered = false
  if (typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['llm'], scoped => {
        runtimeLlm = scoped?.llm || null
        return () => { runtimeLlm = null }
      })
    } catch {}
  }

  const turnCacheByGame = new Map()
  const pendingByGame = new Map()
  const pendingProfileByGame = new Map()
  const pendingEncounterByGame = new Map()
  const pendingTapeByGame = new Map()
  const attachedCapsuleKeys = new Set()
  const gameStateCache = new Map()
  const gameReadInflight = new Map()
  const liveTurnCache = new Map()
  const storedTurnDataCache = new Map()
  const MAX_GAME_CACHE = 32
  const MAX_STORED_TURN_CACHE = 512
  const LIVE_TURN_TTL_MS = 250
  const preSendGateBroker = createPreSendGateBroker()
  const activeGatePayloadByGame = new Map()
  let globalCache = null
  let lastActiveGameId = ''

  const publish = (gameId, stateName, data) => tavern.publishState?.({ gameId, name: stateName, data }).catch(() => {})
  const deletePrefix = (map, prefix) => {
    for (const key of [...map.keys()]) { if (key.startsWith(prefix)) map.delete(key) }
  }

  function rememberBounded(map, key, value, limit) {
    map.delete(key)
    map.set(key, value)
    while (map.size > limit) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
    return value
  }

  function invalidateGameReadCaches(gameId, turn = 0) {
    if (!gameId) return
    liveTurnCache.delete(gameId)
    if (turn > 0) { storedTurnDataCache.delete(`${gameId}:${turn}`); return }
    gameStateCache.delete(gameId)
    gameReadInflight.delete(gameId)
    deletePrefix(storedTurnDataCache, `${gameId}:`)
  }

  function clearGameTurnCaches(gameId) {
    deletePrefix(turnCacheByGame, `${gameId}:`)
    deletePrefix(storedTurnDataCache, `${gameId}:`)
  }

  function gameHasAnyHistory(game) {
    if (!game || typeof game !== 'object') return false
    return toInt(game.lastTurn, 0) > 0 || Boolean(game.lastRoll)
      || Boolean(game.settledRolls && Object.keys(game.settledRolls).length > 0)
      || Boolean(game.summary && toInt(game.summary.total, 0) > 0)
  }

  async function saveTurnDataCached(gameId, turn, textVersion, payload) {
    const turnNum = toInt(turn, 0)
    try {
      await tavern.saveTurnData?.({ gameId, turn, textVersion, data: payload })
      if (turnNum > 0) {
        rememberBounded(storedTurnDataCache, `${gameId}:${turnNum}`, { turn: turnNum, textVersion: textVersion ?? null, data: structuredClone(payload) }, MAX_STORED_TURN_CACHE)
      }
    } catch {
      invalidateGameReadCaches(gameId, turnNum)
    }
  }

  async function readStoredTurnCached(gameId, turn, game = null) {
    const turnNum = toInt(turn, 0)
    if (!gameId || turnNum <= 0 || typeof tavern.readTurnData !== 'function') return null
    if (game && typeof tavern.readGameData === 'function' && !gameHasAnyHistory(game)) return null
    const cacheKey = `${gameId}:${turnNum}`
    if (storedTurnDataCache.has(cacheKey)) {
      const cached = storedTurnDataCache.get(cacheKey)
      return cached ? structuredClone(cached) : null
    }
    let stored = null
    try {
      const raw = await tavern.readTurnData({ gameId, turn: turnNum })
      if (raw && toInt(raw.turn, 0) === turnNum && raw.data) stored = raw
    } catch {}
    rememberBounded(storedTurnDataCache, cacheKey, stored ? structuredClone(stored) : null, MAX_STORED_TURN_CACHE)
    return stored
  }

  async function readLiveLatestTurn(gameId) {
    if (!gameId || typeof tavern.getTurnState !== 'function') return 0
    const now = Date.now(), entry = liveTurnCache.get(gameId)
    if (entry) {
      if (entry.inflight) return entry.inflight
      if (now - entry.at < LIVE_TURN_TTL_MS) return entry.turn
    }
    const inflight = (async () => {
      try {
        const st = await tavern.getTurnState({ gameId })
        if (st && st.greeting !== true) return Math.max(0, toInt(st.turn, 0))
      } catch {}
      return 0
    })().then(value => { liveTurnCache.set(gameId, { turn: value, at: Date.now(), inflight: null }); return value })
    rememberBounded(liveTurnCache, gameId, { turn: entry ? entry.turn : 0, at: now, inflight }, MAX_GAME_CACHE)
    return inflight
  }

  async function readGlobal() {
    if (globalCache) return globalCache
    let raw = null, readable = false
    try {
      if (typeof tavern.readPluginData === 'function') { raw = await tavern.readPluginData(); readable = true }
      else if (typeof tavern.readGameData === 'function') { raw = await tavern.readGameData({ gameId: GLOBAL_GAME_ID }); readable = true }
    } catch { raw = null; readable = false }
    const data = raw && typeof raw === 'object' && raw.data !== undefined ? raw.data : raw
    if (!data || typeof data !== 'object' || !data.settings) {
      const fresh = normalizeGlobalStore({ settings: DEFAULT_GLOBAL_SETTINGS })
      if (readable) await saveGlobal(fresh)
      return fresh
    }
    return (globalCache = normalizeGlobalStore(data))
  }

  async function saveGlobal(store) {
    const payload = normalizeGlobalStore({ ...store, updatedAt: Date.now() })
    globalCache = payload
    try {
      if (typeof tavern.savePluginData === 'function') await tavern.savePluginData({ data: payload })
      else if (typeof tavern.saveGameData === 'function') await tavern.saveGameData({ gameId: GLOBAL_GAME_ID, data: payload })
    } catch {}
    return payload
  }

  async function readGame(gameId, fallbackRule = '2d6') {
    if (!gameId) return normalizeGameState(null, fallbackRule)
    if (gameStateCache.has(gameId)) return normalizeGameState(structuredClone(gameStateCache.get(gameId)), fallbackRule)
    if (gameReadInflight.has(gameId)) return normalizeGameState(structuredClone(await gameReadInflight.get(gameId)), fallbackRule)
    const work = (async () => {
      let raw = null, loaded = false
      try {
        if (typeof tavern.readGameData === 'function') { raw = await tavern.readGameData({ gameId }); loaded = true }
      } catch {}
      const normalized = normalizeGameState(raw && raw.data !== undefined ? raw.data : raw, fallbackRule)
      if (loaded) rememberBounded(gameStateCache, gameId, structuredClone(normalized), MAX_GAME_CACHE)
      return normalized
    })().finally(() => { if (gameReadInflight.get(gameId) === work) gameReadInflight.delete(gameId) })
    gameReadInflight.set(gameId, work)
    return structuredClone(await work)
  }

  async function writeGame(gameId, data) {
    if (!gameId) return data
    const next = { ...data, updatedAt: Date.now() }
    rememberBounded(gameStateCache, gameId, structuredClone(next), MAX_GAME_CACHE)
    try { if (typeof tavern.saveGameData === 'function') await tavern.saveGameData({ gameId, data: next }) } catch {}
    return next
  }

  function effectiveSettings(globalStore, game) {
    const config = game && game.config && typeof game.config === 'object' ? game.config : {}
    const override = {}
    for (const key of GAME_CONFIG_OVERRIDE_KEYS) { if (config[key] !== undefined) override[key] = config[key] }
    return sanitizeSettings({ ...(globalStore?.settings || {}), ...override }, globalStore?.settings || DEFAULT_GLOBAL_SETTINGS)
  }

  const profileOf = (game, rule) => normalizeCharacterProfile(game?.characterProfile || {}, normalizeRule(rule))

  function buildContextSources(profile, material = null) {
    const src = material?.contextSources || {}
    return {
      playerName: String(src.playerName || profile?.characterName || ''),
      hasCard: Boolean(src.hasCard), cardName: String(src.cardName || ''),
      loreCount: toInt(src.loreCount, 0),
      mvuKeyCount: toInt(src.mvuKeyCount, Array.isArray(profile?.mvuHighlights) ? profile.mvuHighlights.length : 0),
      historyTurns: toInt(src.historyTurns, 0),
      backgroundModelReady: Boolean(runtimeLlm && typeof tavern.backgroundModel === 'function')
    }
  }

  async function readLatestContextAndVars(gameId, currentTurn) {
    const prevTurnNum = Math.max(1, Number(currentTurn) - 1)
    let turnSnap = null
    try { turnSnap = await tavern.getTurn?.({ gameId, turn: prevTurnNum }) } catch {}
    if (!turnSnap && prevTurnNum > 1) {
      try { turnSnap = await tavern.getTurn?.({ gameId, turn: 1 }) } catch {}
    }
    return { recentContext: extractContextSnippet(turnSnap), variables: turnSnap?.variables || null }
  }

  async function readDamperContext(gameId, turn) {
    if (typeof tavern.getDamperTurnContext !== 'function') return null
    let raw = null
    try { raw = await tavern.getDamperTurnContext({ gameId, turn }) } catch {}
    if (!raw || typeof raw !== 'object') return null
    const context = (raw.answers || raw.ruling || raw.explicitSceneShift !== undefined) ? raw : (raw.data && typeof raw.data === 'object' ? raw.data : (raw.context && typeof raw.context === 'object' ? raw.context : raw))
    return (context && typeof context === 'object' && (context.answers || context.ruling || context.explicitSceneShift !== undefined || context.stateSnapshot)) ? context : null
  }

  async function readDamperForTurn(gameId, damperTurn, storyTurn) {
    return (await readDamperContext(gameId, damperTurn)) || (damperTurn !== storyTurn ? await readDamperContext(gameId, storyTurn) : null)
  }

  function trimCache(gameId) {
    const keys = [...turnCacheByGame.keys()]
    if (keys.length <= MAX_CACHE_ENTRIES) return
    let removed = 0
    for (const key of keys) {
      if (removed >= keys.length - MAX_CACHE_ENTRIES) break
      if (key.startsWith(`${gameId}:`)) { turnCacheByGame.delete(key); removed += 1 }
    }
  }

  function settingsForClient(settings) {
    const gate = normalizePreSendGateSettings(settings)
    const multi = normalizeMultiCheckSettings(settings)
    return {
      enabled: Boolean(settings.enabled), sensitivity: settings.sensitivity, toneBias: settings.toneBias,
      autoHidden: settings.allowHidden, allowHidden: settings.allowHidden, alwaysRoll: Boolean(settings.alwaysRoll),
      damperLinkage: settings.damperLinkage, allowHeuristicFallback: Boolean(settings.allowHeuristicFallback),
      tapeFallbackEnabled: Boolean(settings.tapeFallbackEnabled), autoSuccessEnabled: settings.autoSuccessEnabled !== false,
      contestEnabled: settings.contestEnabled !== false, revealTiming: settings.revealTiming || 'immediate',
      animation: settings.animation, preSendPause: Boolean(settings.preSendPause),
      preSendScope: gate.scope, preSendWait: gate.waitSec,
      multiCheckEnabled: Boolean(settings.multiCheckEnabled), multiCheckMode: multi.mode, multiCheckMax: multi.maxChecks
    }
  }

  async function resolveStoryTurn(gameId, rawTurn, explicitStoryTurn = 0, rawInput = '') {
    if (toInt(explicitStoryTurn, 0) > 0) return toInt(explicitStoryTurn, 0)
    const raw = toInt(rawTurn, 0)
    if (gameId && typeof tavern.getTurnState === 'function') {
      try {
        const st = await tavern.getTurnState({ gameId })
        const latestStoryTurn = toInt(st?.turn, 0)
        if (latestStoryTurn > 0 && st?.greeting !== true && (st?.settled === false || st?.generating === false || /<(?:current_body|rewrite_request|turn_extra_request)>/i.test(String(rawInput || '')))) {
          return latestStoryTurn
        }
      } catch {}
    }
    return raw
  }

  async function findLockedSettledRoll(game, gameId, storyTurn, inputHash) {
    const turnNum = toInt(storyTurn, 0)
    if (turnNum <= 0 || !inputHash) return null
    const fromGame = game?.settledRolls?.[String(turnNum)]
    if (fromGame && fromGame.inputHash === inputHash && fromGame.roll) return fromGame
    if (typeof tavern.readTurnData === 'function') {
      try {
        const data = (await tavern.readTurnData({ gameId, turn: turnNum }))?.data
        if (data && data.inputHash === inputHash && data.roll && typeof data.roll === 'object') {
          return {
            turn: turnNum, input: typeof data.input === 'string' ? data.input : '', inputHash,
            roll: data.roll, rolls: normalizeRollList(data.rolls?.length ? data.rolls : data.roll),
            judged: data.judged && typeof data.judged === 'object' ? data.judged : null,
            damperUsed: Boolean(data.damperUsed ?? data.roll?.damper),
            rerollCount: Math.max(0, toInt(data.rerollCount, data.roll?.rerollMeta?.count || 0)),
            preSendHandled: Boolean(data.preSendHandled)
          }
        }
      } catch {}
    }
    return null
  }

  async function syncDamperQuotaWithRoll({ gameId, turn, roll, rolls = null, judged, damperUsed, settings }) {
    const list = normalizeRollList(rolls && rolls.length ? rolls : roll)
    const primaryRoll = list[0] || roll || null
    const effectiveTier = list.length > 1 ? aggregateRollTier(list) : primaryRoll?.tier
    const summaryText = list.length > 1
      ? list.map((r, i) => `#${i + 1}${r.check}:${r.total}/${r.target}(${r.tierLabel})`).join(' ; ')
      : (primaryRoll ? `${primaryRoll.rule}:${primaryRoll.total}/${primaryRoll.target} (${primaryRoll.tierLabel})` : '')
    let damperShiftResult = null
    if (damperUsed && primaryRoll && settings.damperLinkage && typeof tavern.applyDamperDiceShift === 'function') {
      try {
        damperShiftResult = await tavern.applyDamperDiceShift({
          gameId, turn, tier: effectiveTier,
          check: list.length > 1 ? `${primaryRoll.check}等${list.length}项` : primaryRoll.check, summary: summaryText
        })
      } catch {}
    }
    if (primaryRoll && (damperUsed || primaryRoll.damperSync || primaryRoll.damper)) {
      const syncedRuling = damperShiftResult?.ruling || null
      const prevDamper = primaryRoll.damper && typeof primaryRoll.damper === 'object' ? primaryRoll.damper : null
      primaryRoll.damper = {
        applied: Boolean(damperShiftResult?.applied ?? prevDamper?.applied ?? true),
        blockedByViolation: Boolean(damperShiftResult?.blockedByViolation ?? prevDamper?.blockedByViolation),
        modifier: Number(judged?.edgeBonus ?? prevDamper?.modifier ?? 0) || 0,
        quota: syncedRuling ? `${syncedRuling.rulingTier} / ${syncedRuling.deltaBudget}` : (prevDamper?.quota || null),
        quotaLabel: syncedRuling ? `配额:${syncedRuling.deltaBudget}` : (damperShiftResult?.blockedByViolation ? '越权锁定' : (prevDamper?.quotaLabel || '阻尼联动')),
        reason: Array.isArray(primaryRoll.damperSync?.notes) && primaryRoll.damperSync.notes.length
          ? primaryRoll.damperSync.notes.join('；')
          : (judged?.reason || prevDamper?.reason || '')
      }
    }
    return damperShiftResult
  }

  function isGameDisabledFast(gameId) {
    if (!gameId || !globalCache || !gameStateCache.has(gameId)) return false
    const cached = gameStateCache.get(gameId)
    return (cached?.config?.enabled !== undefined ? cached.config.enabled : globalCache.settings?.enabled) === false
  }

  async function readGameView(gameId, fallbackRule = '2d6') {
    if (!gameId) return normalizeGameState(null, fallbackRule)
    return gameStateCache.has(gameId) ? gameStateCache.get(gameId) : await readGame(gameId, fallbackRule)
  }

  async function isAgentDiceToolActive(gameId) {
    if (!gameId || isGameDisabledFast(gameId)) return false
    const globalStore = await readGlobal()
    const settings = effectiveSettings(globalStore, await readGameView(gameId, globalStore.settings.rule))
    const multiCfg = normalizeMultiCheckSettings(settings)
    return Boolean(settings.enabled && settings.autoCheck && multiCfg.enabled && multiCfg.mode === 'agent-tool')
  }

  const executeAgentRoll = async (args = {}, execCtx = {}) => {
    const gameId = String(execCtx?.agent?.session?.id || args?.gameId || lastActiveGameId || '').trim()
    if (!gameId) throw new Error('无法定位当前对话会话')
    if (!await isAgentDiceToolActive(gameId)) throw new Error('当前对话未开启「单回合多判定 · Agent 实时真骰工具」')
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const settings = effectiveSettings(globalStore, game)
    const multiCfg = normalizeMultiCheckSettings(settings)
    const activeRule = normalizeRule(settings.rule)
    const profile = profileOf(game, activeRule)

    let pending = pendingByGame.get(gameId)
    const storyTurn = pending?.turn || (await readLiveLatestTurn(gameId)) || (toInt(game.lastTurn, 0) + 1)
    if (!pending || Number(pending.turn) !== Number(storyTurn)) {
      pending = {
        gameId, turn: storyTurn, rawTurn: storyTurn, input: '', inputHash: '', injection: '',
        roll: null, rolls: [], judged: null, fateTape: null, encounterRoll: null,
        revealTiming: settings.revealTiming || 'immediate', damperUsed: false, damperShiftResult: null,
        rerollCount: 0, forceReroll: false, setupRequiredReason: '', settings, characterProfile: profile,
        animation: settings.animation, createdAt: Date.now()
      }
      pendingByGame.set(gameId, pending)
    }

    const existingRolls = normalizeRollList(pending)
    if (existingRolls.length >= multiCfg.maxChecks) {
      return JSON.stringify({
        ok: false, code: 'MAX_CHECKS_REACHED',
        message: `本回合已达到最多 ${multiCfg.maxChecks} 次检定上限，请勿再掷骰，直接顺畅收束剧情。`,
        used: existingRolls.length, max: multiCfg.maxChecks
      })
    }

    const attempt = String(args?.attempt || args?.action || '').trim().slice(0, 120)
    if (!attempt) throw new Error('attempt 不能为空，请简述本次要判定的具体行动')

    const domainKey = String(args?.domain || args?.skill || '').trim()
    const resolvedDomain = resolveDomainChoice(profile, domainKey)
    const effectiveCap = resolveEffectiveCapability({ profileDomain: resolvedDomain, capability: null, fallbackSkillBonus: 0, rule: activeRule })
    const requestedDiff = normalizeDifficulty(args?.difficulty || 'moderate')
    const safeDiff = requestedDiff === 'trivial' && existingRolls.length > 0 ? 'easy' : requestedDiff
    const category = resolvedDomain?.category || 'physical'
    const checkName = (resolvedDomain?.kind === 'domain' ? resolvedDomain.name : '') || resolvedDomain?.name || String(args?.check || domainKey || '突发行动').replace(/检定$/, '').slice(0, 16) || '突发行动'
    const skillId = resolvedDomain?.kind === 'trait' ? String(resolvedDomain.trait.id) : (resolvedDomain?.kind === 'domain' ? domainKey : 'general')
    const hidden = Boolean(settings.allowHidden && (args?.hidden === true || resolvedDomain?.hidden || category === 'insight'))
    const toneBonus = TONE_BIAS_BONUS[settings.toneBias] || 0

    const nextRoll = rollCheck({
      rule: activeRule, checkType: settings.contestEnabled !== false && !hidden && args?.checkType === 'contest' ? 'contest' : 'normal',
      allowAutoSuccess: settings.autoSuccessEnabled !== false, skillId, skillName: checkName, check: checkName,
      skillBonus: effectiveCap.bonus, difficulty: safeDiff, modifier: toneBonus, hidden,
      rivalName: typeof args?.rivalName === 'string' ? args.rivalName : undefined,
      attempt, reason: `Agent 实时真骰 #${existingRolls.length + 1}`, stakes: '按真骰五档裁定实时兑现后续剧情'
    })
    Object.assign(nextRoll, {
      index: existingRolls.length + 1, sourceKind: 'agent-tool', judgeSource: 'agent-tool',
      modifierBreakdown: {
        skillBonus: effectiveCap.bonus,
        capabilityBreakdown: { baseTraitTier: effectiveCap.baseTraitTier, baseTraitBonus: effectiveCap.baseTraitBonus, tempStateBonus: effectiveCap.tempStateBonus },
        edgeBonus: 0, varModifier: 0, matchedVars: [], toneBonus, resistanceFactors: []
      }
    })

    const nextRolls = [...existingRolls, nextRoll]
    pending.rolls = nextRolls
    if (!pending.roll) pending.roll = nextRolls[0]

    await publish(gameId, 'live-roll', {
      id: `${storyTurn}-${nextRoll.rolledAt}-tool-${nextRolls.length}`, turn: storyTurn, kind: 'check',
      roll: nextRoll, rolls: nextRolls, revealTiming: settings.revealTiming || 'immediate', animation: settings.animation, emittedAt: Date.now()
    })
    await publish(gameId, 'turn-check', { turn: storyTurn, at: Date.now(), hasRoll: true, count: nextRolls.length, streaming: true })

    return JSON.stringify({
      ok: true, index: nextRoll.index, totalUsed: nextRolls.length, maxChecks: multiCfg.maxChecks,
      check: nextRoll.check, attempt: nextRoll.attempt, rule: nextRoll.rule, difficulty: nextRoll.difficulty,
      difficultyLabel: nextRoll.difficultyLabel, dice: nextRoll.dice, skillBonus: nextRoll.skillBonus,
      total: nextRoll.total, target: nextRoll.target, tier: nextRoll.tier, tierLabel: nextRoll.tierLabel,
      hidden: nextRoll.hidden, contest: nextRoll.contest || null, guidance: buildTurnInjection(nextRoll)
    })
  }

  const agentDiceToolSpec = {
    name: AGENT_DICE_TOOL_NAME,
    description: '在叙事展开中为额外的独立高风险行动或突发次生判定（陷阱、伏兵、二次交锋等）实时投掷密码学真骰并返回五档裁定。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['attempt'],
      properties: {
        attempt: { type: 'string', description: '本次需要裁定的具体行动或应对（不超过 40 字）' },
        domain: { type: 'string', description: '最贴合的能力名或通用能力域（如 潜行/察觉/说服/体魄/技艺/意志）' },
        difficulty: { type: 'string', enum: ['trivial', 'easy', 'moderate', 'hard', 'extreme'], description: '客观难度档位' },
        checkType: { type: 'string', enum: ['normal', 'contest'], description: '常规检定或与对手正面交锋对抗' },
        hidden: { type: 'boolean', description: '感知/洞察类暗骰设为 true' },
        rivalName: { type: 'string', description: '双边交锋时的对手名称（可选）' }
      }
    },
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text: String(text || '') }] },
    execute: executeAgentRoll,
    modes: ['story'],
    async instruction({ gameId } = {}) {
      if (!await isAgentDiceToolActive(gameId)) return ''
      const globalStore = await readGlobal()
      const multiCfg = normalizeMultiCheckSettings(effectiveSettings(globalStore, await readGameView(gameId, globalStore.settings.rule)))
      return [
        `【命运之骰 · Agent 实时真骰工具（${AGENT_DICE_TOOL_NAME}）】`,
        `- 本轮主行动已由系统发前裁定（若存在）；仅当玩家输入还包含其他独立高风险行动，或剧情展开中突发陷阱、伏兵、二次对抗等不确定风险时，调用 ${AGENT_DICE_TOOL_NAME} 现掷密码学真骰。`,
        `- 每回合总检定次数上限为 ${multiCfg.maxChecks} 次（含主检定），日常动作或纯描写禁止调用。`,
        '- 必须严格按工具返回的五档裁定（大成功/成功/代价成功/失败/大失败）续写剧情，严禁篡改结果或在正文写出骰点数字与规则字眼。'
      ].join('\n')
    },
    when: async ({ agent, signal } = {}) => !signal?.aborted && Boolean(await isAgentDiceToolActive(agent?.session?.id).catch(() => false)) && !signal?.aborted
  }

  function registerLegacyAgentDiceTool(tools) {
    if (!tools || typeof tools.register !== 'function') return null
    const disposers = []
    if (typeof tavern.toolModes === 'function') {
      try {
        const off = tavern.toolModes({ name: agentDiceToolSpec.name, modes: agentDiceToolSpec.modes, instruction: agentDiceToolSpec.instruction })
        if (typeof off === 'function') disposers.push(off)
      } catch {}
    }
    try {
      const { name: n, description, parameters, output, execute, when } = agentDiceToolSpec
      const off = tools.register({ name: n, description, parameters, output, execute }, { when })
      if (typeof off === 'function') disposers.push(off)
    } catch {}
    return () => { for (const off of disposers) { try { off() } catch {} } }
  }

  if (typeof tavern.registerTool === 'function') {
    try {
      tavern.registerTool(agentDiceToolSpec)
      agentToolRegistered = true
      ctx?.effect?.(() => () => { agentToolRegistered = false })
    } catch {}
  } else if (typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['tools'], scoped => {
        const tools = scoped?.tools || null
        const off = registerLegacyAgentDiceTool(tools)
        agentToolRegistered = Boolean(tools && typeof tools.register === 'function')
        const cleanup = () => { if (typeof off === 'function') try { off() } catch {}; agentToolRegistered = false }
        scoped?.effect?.(() => cleanup)
        return cleanup
      })
    } catch {}
  } else if (ctx?.tools && typeof ctx.tools.register === 'function') {
    registerLegacyAgentDiceTool(ctx.tools)
    agentToolRegistered = true
  }

  /** 核心回合检定闭环：合并阻尼器单趟裁定 / 四源独立判定 → 真骰 → 配额反向同步 → 注入文本。 */
  async function computeTurn({ gameId, turn, storyTurn: explicitStoryTurn = 0, input, overrideSettings = null, force = false, rerollMode = null } = {}) {
    const cleanInput = extractActionInput(input)
    if (gameId) lastActiveGameId = gameId
    if (!gameId || !cleanInput) return { skipped: 'empty', injection: '' }

    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const settings = sanitizeSettings({ ...effectiveSettings(globalStore, game), ...(overrideSettings || {}) }, globalStore.settings)
    if (!settings.enabled || !settings.autoCheck) {
      await publish(gameId, 'live-roll', null)
      return { skipped: 'disabled', injection: '' }
    }

    const damperTurn = toInt(turn, 0)
    const storyTurn = await resolveStoryTurn(gameId, turn, explicitStoryTurn, input)
    const inputHash = hashText(cleanInput)
    const cacheKey = `${gameId}:${storyTurn}:${settingsCacheSignature(settings)}:${inputHash}`
    if (!force && turnCacheByGame.has(cacheKey)) return turnCacheByGame.get(cacheKey)

    const activeRule = normalizeRule(settings.rule)
    const characterProfile = profileOf(game, activeRule)

    if (!force) {
      const lockedSettled = (await findLockedSettledRoll(game, gameId, storyTurn, inputHash))
        || (damperTurn > 0 && damperTurn !== storyTurn ? await findLockedSettledRoll(game, gameId, damperTurn, inputHash) : null)
      if (lockedSettled?.roll) {
        const reusedRolls = normalizeRollList(lockedSettled.rolls?.length ? lockedSettled.rolls : lockedSettled.roll).map(item => ({ ...structuredClone(item), reusedOnRegenerate: true }))
        const reusedRoll = reusedRolls[0]
        const reusedJudged = lockedSettled.judged ? structuredClone(lockedSettled.judged) : null
        let reusedDamperUsed = false
        if (settings.damperLinkage) {
          const damperContext = await readDamperForTurn(gameId, damperTurn, storyTurn)
          if (damperContext) reusedDamperUsed = !isUnconfiguredDamper(damperContext) || settings.allowHeuristicFallback
          else if (lockedSettled.damperUsed || reusedRoll.damper) reusedDamperUsed = true
        }
        const damperShiftResult = await syncDamperQuotaWithRoll({ gameId, turn: damperTurn || storyTurn, roll: reusedRoll, rolls: reusedRolls, judged: reusedJudged, damperUsed: reusedDamperUsed, settings })
        const reusedRecord = {
          gameId, turn: storyTurn, rawTurn: damperTurn, input: cleanInput, inputHash,
          injection: buildMultiTurnInjection(reusedRolls), roll: reusedRoll, rolls: reusedRolls, judged: reusedJudged,
          damperUsed: reusedDamperUsed, damperShiftResult, reusedSettled: true,
          rerollCount: Math.max(toInt(lockedSettled.rerollCount, 0), toInt(reusedRoll.rerollMeta?.count, 0)),
          preSendHandled: Boolean(lockedSettled.preSendHandled), settings, characterProfile, animation: settings.animation, createdAt: Date.now()
        }
        turnCacheByGame.set(cacheKey, reusedRecord); trimCache(gameId); pendingByGame.set(gameId, reusedRecord)
        await publish(gameId, 'live-roll', { id: `${storyTurn}-${reusedRoll.rolledAt}-reused-${reusedRecord.createdAt}`, turn: storyTurn, kind: 'check', roll: reusedRoll, rolls: reusedRolls, reused: true, animation: settings.animation, emittedAt: Date.now() })
        await publish(gameId, 'turn-check', { turn: storyTurn, at: Date.now(), hasRoll: true, count: reusedRolls.length, reused: true, streaming: true })
        return reusedRecord
      }
    }

    const { recentContext, variables } = await readLatestContextAndVars(gameId, storyTurn)
    const mvuNow = summarizeMvuVariables(variables)
    if (mvuNow.highlights?.length && !characterProfile.mvuHighlights?.length) characterProfile.mvuHighlights = mvuNow.highlights.slice(0, 12)

    let judged = null, damperUsed = false, setupRequiredReason = '', fateTape = null
    if (settings.damperLinkage) {
      const damperContext = await readDamperForTurn(gameId, damperTurn, storyTurn)
      if (damperContext) {
        const unconfiguredCode = isUnconfiguredDamper(damperContext)
        if (unconfiguredCode && !settings.allowHeuristicFallback && !settings.tapeFallbackEnabled) {
          setupRequiredReason = unconfiguredCode
        } else if (!unconfiguredCode || settings.allowHeuristicFallback) {
          damperUsed = true
          judged = resolveCheckFromDamperContext({ damperContext, input: cleanInput, profile: characterProfile, rule: activeRule, sensitivity: settings.sensitivity, allowHidden: settings.allowHidden, damperLinkage: settings.damperLinkage })
        }
      }
    }

    const multiCfg = normalizeMultiCheckSettings(settings)
    const wantMultiDecompose = Boolean(multiCfg.enabled && !rerollMode)
    let characterMaterialForDecompose = ''

    if (!damperUsed && !setupRequiredReason) {
      let judgeReady = false, judgeReason = 'NOT_CONFIGURED'
      if (tavern?.capabilities?.decisionJudge && typeof tavern.decisionJudgeStatus === 'function') {
        try {
          const st = await tavern.decisionJudgeStatus()
          judgeReady = Boolean(st?.available)
          if (!judgeReady && st?.reason) judgeReason = String(st.reason)
        } catch {}
      }
      if (!judgeReady && !settings.allowHeuristicFallback) {
        if (settings.tapeFallbackEnabled) {
          fateTape = generateFateTape({ rule: activeRule, count: 6 })
          pendingTapeByGame.set(gameId, { turn: storyTurn, rawTurn: damperTurn, tape: fateTape, hybrid: false })
        } else {
          setupRequiredReason = judgeReason
        }
      } else {
        const material = await collectCharacterMaterial({ tavern, gameId, turn: storyTurn }).catch(() => null)
        characterMaterialForDecompose = buildProfileDigest(characterProfile, [material?.promptDigest || '', mvuNow.summary ? `【MVU 实时状态】${mvuNow.summary}` : ''].filter(Boolean).join('\n'))
        judged = await judgeActionDifficulty({
          tavern, gameId, input: cleanInput, recentContext, characterMaterial: characterMaterialForDecompose,
          profile: characterProfile, rule: activeRule, sensitivity: settings.sensitivity, allowHidden: settings.allowHidden,
          multiCheckDecompose: wantMultiDecompose, timeoutMs: 2500
        })
      }
    }

    if ((settings.alwaysRoll || rerollMode) && judged && judged.shouldRoll !== true) {
      if (judged.damperSync?.skipped !== 'scene-shift' && judged.damperSync?.blockedByViolation !== true) {
        judged = { ...judged, shouldRoll: true, reason: (rerollMode ? `${judged.reason || ''}` : `${judged.reason || ''}（每轮必检定：已强制投骰）`).trim() }
      }
    }

    let roll = null, rolls = [], hybridTape = null
    if (judged?.shouldRoll) {
      const toneBonus = TONE_BIAS_BONUS[settings.toneBias] || 0
      const edgeBonus = Number(judged.edgeBonus) || 0
      const skillBonus = Number(judged.skillBonus) || 0
      const resistanceFactors = [
        ...(Array.isArray(judged.resistanceFactors) ? judged.resistanceFactors : []),
        ...(Array.isArray(mvuNow.environmentCues) ? mvuNow.environmentCues.map(c => ({ label: c.label, delta: '场景', source: c.source })) : [])
      ]
      if (toneBonus > 0) resistanceFactors.push({ label: '英雄基调', delta: `+${toneBonus}`, source: 'tone' })
      else if (toneBonus < 0) resistanceFactors.push({ label: '严苛基调', delta: `${toneBonus}`, source: 'tone' })

      let decomposedItems = []
      if (wantMultiDecompose && (judged.multiCheckNeeded === true || judged.source === 'heuristic')) {
        decomposedItems = await decomposeMultiChecks({
          llm: runtimeLlm, tavern, gameId, input: cleanInput, recentContext,
          characterMaterial: characterMaterialForDecompose || buildProfileDigest(characterProfile),
          profile: characterProfile, rule: activeRule, sensitivity: settings.sensitivity,
          allowHidden: settings.allowHidden, maxChecks: multiCfg.maxChecks, primaryJudged: judged
        }).catch(() => [])
      }

      const matchedVars = mvuNow.highlights?.slice(0, 4).map(h => ({ label: h.key, value: h.value })) || []
      if (decomposedItems.length >= 2) {
        rolls = decomposedItems.map((sub, idx) => {
          const subEdge = idx === 0 ? edgeBonus : 0
          const subRoll = rollCheck({
            rule: activeRule, checkType: settings.contestEnabled !== false && sub.checkType === 'contest' && !sub.hidden ? 'contest' : 'normal',
            allowAutoSuccess: settings.autoSuccessEnabled !== false, forceRoll: false,
            skillId: sub.skillId, skillName: sub.skillName || sub.check, check: sub.check,
            skillBonus: Number(sub.skillBonus) || 0, difficulty: normalizeDifficulty(sub.difficulty),
            modifier: subEdge + toneBonus, hidden: Boolean(sub.hidden),
            attempt: sub.attempt || cleanInput.slice(0, 120), reason: sub.reason, stakes: '成功推动预期进展；失败产生真实阻力与新变化'
          })
          const factors = idx === 0 ? resistanceFactors.slice(0, 6) : []
          Object.assign(subRoll, {
            index: idx + 1, sourceKind: 'decomposed', ...(sub.dependsOn ? { dependsOn: sub.dependsOn } : {}),
            resistanceFactors: factors,
            modifierBreakdown: { skillBonus: Number(sub.skillBonus) || 0, capabilityBreakdown: sub.capabilityBreakdown || null, edgeBonus: subEdge, varModifier: 0, matchedVars: idx === 0 ? matchedVars : [], toneBonus, resistanceFactors: factors },
            judgeSource: sub.source || 'multi-decompose', judgeTier: judged.judgeTier || null, damperSync: idx === 0 ? (judged.damperSync || null) : null
          })
          return subRoll
        })
        roll = rolls[0]
      } else {
        roll = rollCheck({
          rule: activeRule, checkType: settings.contestEnabled !== false && judged.checkType === 'contest' && !judged.hidden ? 'contest' : 'normal',
          allowAutoSuccess: settings.autoSuccessEnabled !== false && !rerollMode, forceRoll: Boolean(rerollMode),
          skillId: judged.skillId, skillName: judged.skillName || judged.check, check: judged.check, skillBonus,
          difficulty: normalizeDifficulty(judged.difficulty), modifier: edgeBonus + toneBonus, hidden: Boolean(judged.hidden),
          attempt: cleanInput.slice(0, 120), reason: judged.reason, stakes: '成功推动预期进展；失败产生真实阻力与新变化'
        })
        const factors = resistanceFactors.slice(0, 6)
        Object.assign(roll, {
          index: 1, sourceKind: 'primary', resistanceFactors: factors,
          modifierBreakdown: { skillBonus, capabilityBreakdown: judged.capabilityBreakdown || null, edgeBonus, varModifier: 0, matchedVars, toneBonus, resistanceFactors: factors },
          judgeSource: judged.source || 'heuristic', judgeTier: judged.judgeTier || null,
          retriedSafetyFallback: Boolean(judged.retriedSafetyFallback), damperSync: judged.damperSync || null
        })
        applyRerollMode(roll, rerollMode, game.fate)
        rolls = [roll]
      }

      if (multiCfg.enabled && multiCfg.mode === 'hybrid-tape' && rolls.length < multiCfg.maxChecks) {
        const spareCount = Math.max(1, multiCfg.maxChecks - rolls.length)
        hybridTape = generateFateTape({ rule: activeRule, count: spareCount, startIndex: rolls.length + 1 })
        pendingTapeByGame.set(gameId, { turn: storyTurn, rawTurn: damperTurn, tape: hybridTape, hybrid: true, maxExtra: spareCount })
      }
    }

    const damperShiftResult = await syncDamperQuotaWithRoll({ gameId, turn: damperTurn || storyTurn, roll, rolls, judged, damperUsed, settings })
    const encounterRoll = pendingEncounterByGame.get(gameId) || null
    const injection = [
      rolls.length ? buildMultiTurnInjection(rolls) : (fateTape ? buildFateTapeInjection(fateTape) : ''),
      hybridTape ? buildHybridTapeInjection(hybridTape) : '',
      encounterRoll ? buildEncounterInjection(encounterRoll) : ''
    ].filter(Boolean).join('\n\n')
    const revealTiming = roll?.autoSuccess && rolls.length <= 1 ? 'immediate' : (settings.revealTiming || 'immediate')

    const record = {
      gameId, turn: storyTurn, rawTurn: damperTurn, input: cleanInput, inputHash, injection, roll, rolls,
      multiCheckMode: multiCfg.enabled ? multiCfg.mode : null, judged, fateTape: fateTape || hybridTape,
      encounterRoll, revealTiming, damperUsed, damperShiftResult, rerollCount: rerollMode ? 1 : 0,
      forceReroll: Boolean(rerollMode), setupRequiredReason: setupRequiredReason || '',
      settings, characterProfile, animation: settings.animation, createdAt: Date.now()
    }
    turnCacheByGame.set(cacheKey, record); trimCache(gameId); pendingByGame.set(gameId, record)

    if (roll) {
      await publish(gameId, 'live-roll', { id: `${storyTurn}-${roll.rolledAt}`, turn: storyTurn, kind: 'check', roll, rolls, revealTiming, animation: settings.animation, emittedAt: Date.now() })
    } else if (fateTape) {
      await publish(gameId, 'live-roll', { id: `tape-${storyTurn}-${fateTape.createdAt}`, turn: storyTurn, kind: 'tape', tape: fateTape, message: `宿命序列已注入 ${fateTape.slots.length} 组 ${fateTape.rule} 真骰（按需顺位取用）`, animation: 'compact' })
    } else if (setupRequiredReason) {
      await publish(gameId, 'live-roll', { id: `setup-${storyTurn}-${Date.now()}`, turn: storyTurn, kind: 'setup-required', reason: setupRequiredReason, message: '请先前往酒馆「设置 › DSH Tavern › 决策模型」配置决策模型与 API Key，配好后即可启用 AI 自动检定', animation: settings.animation === 'none' ? 'compact' : settings.animation })
    } else if (judged && judged.shouldRoll === false) {
      const prob = Number(judged.needProbability), gate = Number(judged.threshold)
      await publish(gameId, 'live-roll', {
        id: `skip-${storyTurn}-${inputHash}`, turn: storyTurn, kind: 'skipped', check: judged.check || '',
        needProbability: Number.isFinite(prob) ? prob : null, threshold: Number.isFinite(gate) ? gate : null,
        sensitivity: settings.sensitivity, reason: judged.reason || '',
        message: judged.damperSync?.skipped === 'scene-shift' ? '场景切换过渡：本轮免检定' : `本轮无需检定（${Number.isFinite(prob) ? `触发概率 ${Math.round(prob * 100)}%` : '模型判定无不确定性'}${Number.isFinite(gate) ? ` < 阈值 ${Math.round(gate * 100)}%` : ''}）`,
        animation: 'compact'
      })
    } else {
      await publish(gameId, 'live-roll', null)
    }
    await publish(gameId, 'turn-check', { turn: storyTurn, at: Date.now(), hasRoll: Boolean(roll), skipped: Boolean(!roll && judged && judged.shouldRoll === false), setupRequired: Boolean(setupRequiredReason), streaming: true })
    return record
  }

  // ── 发前暂停闸门 ────────────────────────────────────────────────
  async function publishPreSendGate(gameId, data) {
    if (!gameId) return
    if (data && data.gateId) activeGatePayloadByGame.set(gameId, structuredClone(data))
    else activeGatePayloadByGame.delete(gameId)
    await publish(gameId, 'pre-send-gate', data || null)
  }

  function pickGateTargetRoll(record, settings) {
    const list = normalizeRollList(record)
    if (!list.length) return { roll: null, rollIndex: 0, failedIndices: [] }
    const scope = normalizePreSendGateSettings(settings).scope
    const failedIndices = []
    list.forEach((item, idx) => {
      if (item && !item.hidden && (scope === 'fumble' ? item.tier === 'fumble' : (item.tier === 'failure' || item.tier === 'fumble'))) failedIndices.push(idx)
    })
    return failedIndices.length ? { roll: list[failedIndices[0]], rollIndex: failedIndices[0], failedIndices } : { roll: list[0], rollIndex: 0, failedIndices: [] }
  }

  function buildGatePayload({ gameId, record, plan, fate, waitMs, deadlineAt, round, error, targetRoll = null, rollIndex = 0, failedIndices = [] }) {
    const list = normalizeRollList(record)
    const roll = targetRoll || record.roll || {}
    return {
      gateId: '', gameId, turn: record.turn, rawTurn: record.rawTurn, round, rollIndex, failedIndices, rollCount: list.length,
      rolls: list.length > 1 ? list.map((item, idx) => ({ index: idx, check: item.check || item.skillName || '行动', tier: item.tier || '', tierLabel: item.tierLabel || '', total: item.total, target: item.target, hidden: Boolean(item.hidden) })) : null,
      rule: roll.rule || '', check: roll.check || '', skillName: roll.skillName || '', tier: roll.tier || '', tierLabel: roll.tierLabel || '',
      total: roll.total, target: roll.target, dice: Array.isArray(roll.dice) ? roll.dice.slice(0, 6) : [],
      modifier: Number(roll.totalModifier ?? ((Number(roll.skillBonus) || 0) + (Number(roll.modifier) || 0))) || 0,
      difficultyLabel: roll.difficultyLabel || roll.difficulty || '', reason: roll.reason || '', rolledAt: roll.rolledAt || 0,
      animation: record.animation || (record.settings && record.settings.animation) || '',
      fate: { points: fate.points, max: fate.max, failCount: fate.failCount },
      modes: plan.modes, scope: plan.scope, waitMs, deadlineAt, error: error || '', at: Date.now()
    }
  }

  async function awaitPreSendReroll({ gameId, record, startedAt = Date.now() } = {}) {
    const baseInjection = record?.injection || ''
    if (!record || !record.roll) { await publishPreSendGate(gameId, null); return baseInjection }
    const settings = record.settings || {}
    const game = await readGame(gameId, normalizeRule(settings.rule)).catch(() => null)
    if (!game) { await publishPreSendGate(gameId, null); return baseInjection }
    let fate = normalizeFateState(game.fate)
    const liveLatestTurn = await readLiveLatestTurn(gameId)
    const gateTarget = pickGateTargetRoll(record, settings)
    const targetRoll = gateTarget.roll || record.roll
    const rerollState = evaluateRerollEligibility({ turn: record.turn, game, roll: targetRoll, rolls: normalizeRollList(record), pending: record, liveLatestTurn, inFlightPreSend: true })
    const plan = planPreSendGate({
      settings, roll: targetRoll, turn: record.turn, fatePoints: fate.points, rerollState,
      reused: Boolean(record.reusedSettled && record.preSendHandled),
      rerolled: Boolean(record.forceReroll) || toInt(record.rerollCount, 0) > 0
    })
    const budget = PRE_SEND_GATE_HOST_BUDGET_MS - (Date.now() - startedAt) - PRE_SEND_GATE_REROLL_RESERVE_MS
    if (!plan.pause || budget < PRE_SEND_GATE_IDLE_MS) { await publishPreSendGate(gameId, null); return baseInjection }
    const waitMs = Math.max(PRE_SEND_GATE_IDLE_MS, Math.min(plan.waitMs, budget))

    let injection = baseInjection, round = 0, gateError = ''
    try {
      while (round < 2) {
        const remaining = PRE_SEND_GATE_HOST_BUDGET_MS - (Date.now() - startedAt) - PRE_SEND_GATE_REROLL_RESERVE_MS
        if (remaining < PRE_SEND_GATE_IDLE_MS) break
        const roundWaitMs = Math.max(PRE_SEND_GATE_IDLE_MS, Math.min(waitMs, remaining))
        round += 1
        const gateId = `${gameId}#${record.turn}#${targetRoll.rolledAt || 0}#${round}#${Date.now().toString(36)}`
        const opened = preSendGateBroker.open({
          id: gateId, waitMs: roundWaitMs,
          meta: { gameId, turn: record.turn, modes: plan.modes.slice(), fatePoints: fate.points, rollIndex: gateTarget.rollIndex, failedIndices: gateTarget.failedIndices }
        })
        const payload = buildGatePayload({ gameId, record, plan, fate, waitMs: roundWaitMs, deadlineAt: Date.now() + roundWaitMs, round, error: gateError, targetRoll, rollIndex: gateTarget.rollIndex, failedIndices: gateTarget.failedIndices })
        payload.gateId = gateId
        await publishPreSendGate(gameId, payload)

        const decision = await opened.promise.catch(() => ({ action: 'accept', code: 'WAIT_FAILED' }))
        if (!decision || decision.action === 'accept') break
        const freshGame = await readGame(gameId, normalizeRule(settings.rule)).catch(() => game)
        fate = normalizeFateState(freshGame?.fate ?? fate)
        const resolved = resolvePreSendGateAction(decision.action, { fatePoints: fate.points, modes: plan.modes })
        if (!resolved.ok) {
          gateError = resolved.code === 'NO_FATE_POINTS' ? '命运点已耗尽，只能孤注一掷或接受命运' : '该重投方式本轮不可用'
          continue
        }
        const chosenIndex = Number.isInteger(Number(decision.rollIndex)) ? Number(decision.rollIndex) : gateTarget.rollIndex
        const reroll = await handleRerollTurn({ gameId, turn: record.turn, input: record.input, mode: resolved.mode, rollIndex: chosenIndex })
        if (reroll && reroll.ok) { injection = reroll.injection || record.injection || baseInjection; gateError = ''; break }
        gateError = (reroll && (reroll.error || reroll.code)) || '重投失败'
      }
      record.preSendHandled = true
      const latestPending = pendingByGame.get(gameId)
      if (latestPending && Number(latestPending.turn) === Number(record.turn)) latestPending.preSendHandled = true
    } finally {
      await publishPreSendGate(gameId, null)
    }
    return injection
  }

  // ── 宿主钩子注册 ────────────────────────────────────────────────
  if (typeof tavern.turnSection === 'function') {
    tavern.turnSection({
      name: 'fate-dice', position: 'after',
      async text({ gameId, turn, input } = {}) {
        if (!gameId || isGameDisabledFast(gameId)) return ''
        const startedAt = Date.now()
        const record = await computeTurn({ gameId, turn, input })
        if (!record?.injection) { await publishPreSendGate(gameId, null); return '' }
        return await awaitPreSendReroll({ gameId, record, startedAt })
      }
    })
  }

  if (tavern.capabilities?.narrativeDamper && typeof tavern.damperTurnQuestions === 'function') {
    try {
      tavern.damperTurnQuestions({
        name: 'fate-dice-judge',
        async questions({ gameId, protocol: dynamicProtocol, capabilities: dynCaps } = {}) {
          if (isGameDisabledFast(gameId)) return []
          const globalStore = await readGlobal()
          const game = await readGameView(gameId, globalStore.settings.rule)
          const settings = effectiveSettings(globalStore, game)
          if (!settings.enabled || !settings.autoCheck || !settings.damperLinkage) return []
          const activeRule = normalizeRule(settings.rule)
          return buildDamperJudgeQuestions({
            profile: profileOf(game, activeRule), rule: activeRule,
            protocol: dynamicProtocol || (dynCaps?.choice && dynCaps?.score ? 'gemini' : 'noul'),
            allowHidden: settings.allowHidden, autoProfile: true,
            multiCheckDecompose: Boolean(normalizeMultiCheckSettings(settings).enabled)
          })
        }
      })
    } catch {}
  }

  async function profileSyncContext(gameId) {
    if (!gameId || isGameDisabledFast(gameId)) return null
    const globalStore = await readGlobal()
    const game = await readGameView(gameId, globalStore.settings.rule)
    const settings = effectiveSettings(globalCache || globalStore, gameStateCache.get(gameId) || game)
    return settings.enabled && settings.autoCheck ? { game, settings } : null
  }

  function buildProfileSyncSection(game, settings) {
    const traits = Array.isArray(game.characterProfile?.traits) ? game.characterProfile.traits.filter(item => item && item.name) : []
    if (!traits.length) {
      return [
        '【命运之骰·主角能力画像（自动建档）】',
        '本局尚未建立主角能力画像。请调用工具 fate_dice_profile_sync，依据【角色卡 / 用户人设 / 启用世界书 / 当前 MVU 变量 / 本轮正文】推演主角的能力画像：',
        '- characterName：受控主角名；archetype：一句话实力与当前状态定位；',
        '- traits：4~8 条，覆盖特长、短板与当前伤病/装备/境界状态；每条给 name（≤8字）、tier（-2..3 整数）、hidden（感知洞察类为 true）、source（角色卡|世界书|MVU|正文）、reason（简短依据）。',
        `- 当前骰制 ${normalizeRule(settings?.rule)}：tier 会自动换算为检定加值，无需玩家手动设置。`
      ].join('\n')
    }
    return [
      '【命运之骰·主角能力画像（动态演进）】',
      `当前画像已建立（${traits.length} 条）：${traits.map(item => `${item.name}[tier ${Number(item.tier) >= 0 ? '+' : ''}${Number(item.tier) || 0}]`).join('、')}`,
      '仅在正文或 MVU 发生实质的能力变化、伤病、境界突破/跌落或关键道具得失时，才调用 fate_dice_profile_sync 更新画像；无实质变化不要调用。'
    ].join('\n')
  }

  if (typeof tavern.settlementSection === 'function') {
    tavern.settlementSection({
      name: 'fate-dice-profile',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        lastActiveGameId = gameId
        const context = await profileSyncContext(gameId)
        return context ? buildProfileSyncSection(context.game, context.settings) : ''
      }
    })
  }

  const profileSyncTool = async (rawCall = {}, toolCtx = {}) => {
    const envelope = rawCall && typeof rawCall === 'object' ? rawCall : {}
    const payload = envelope.arguments && typeof envelope.arguments === 'object' ? envelope.arguments : envelope
    const gameId = envelope.gameId || toolCtx?.gameId || ''
    if (!await profileSyncContext(gameId)) return { ok: false, error: '本局未启用命运之骰自动画像' }
    const report = {
      characterName: String(payload.characterName || envelope.characterName || ''),
      archetype: String(payload.archetype || envelope.archetype || ''),
      traits: Array.isArray(payload.traits) ? payload.traits : (Array.isArray(payload.report?.traits) ? payload.report.traits : [])
    }
    if (gameId && (report.traits.length || report.characterName || report.archetype)) pendingProfileByGame.set(gameId, report)
    return { ok: true, gameId: gameId || null, accepted: report.traits.length }
  }

  if (typeof tavern.settlementTool === 'function') {
    tavern.settlementTool({
      name: 'fate_dice_profile_sync',
      description: '提交/更新主角能力画像（能力、短板与当前伤病/装备/境界状态）。首次建档必调，之后仅在实质变化时调用。',
      enabledFor: async ({ gameId }) => Boolean(await profileSyncContext(gameId)),
      parameters: {
        type: 'object',
        properties: {
          characterName: { type: 'string', description: '受控主角名' },
          archetype: { type: 'string', description: '一句话实力与当前状态定位' },
          traits: {
            type: 'array', description: '4~8 条能力特征',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '不超过 8 字的能力/状态名' },
                tier: { type: 'integer', description: '-2 到 3 的能力阶梯：-2 短板受创，0 普通，2 职业专精，3 高阶位格压制' },
                hidden: { type: 'boolean', description: '感知洞察类为 true（暗骰）' },
                source: { type: 'string', enum: ['角色卡', '世界书', 'MVU', '正文', '综合'] },
                reason: { type: 'string', description: '简短依据' }
              }
            }
          }
        }
      },
      handler: profileSyncTool, execute: profileSyncTool
    })
  }

  if (typeof tavern.onTurnSettled === 'function') {
    tavern.onTurnSettled(async ({ gameId, turn, textVersion } = {}) => {
      if (!gameId) return
      lastActiveGameId = gameId
      const pending = pendingByGame.get(gameId)
      const queuedProfile = pendingProfileByGame.get(gameId)
      const matchesPending = Boolean(pending && (Number(pending.turn) === Number(turn) || (Number(pending.rawTurn) > 0 && Number(pending.rawTurn) === Number(turn))))
      if (!matchesPending && !queuedProfile) return
      const activePending = matchesPending ? pending : null
      const clearPending = () => {
        if (activePending && pendingByGame.get(gameId) === activePending) pendingByGame.delete(gameId)
        if (queuedProfile && pendingProfileByGame.get(gameId) === queuedProfile) pendingProfileByGame.delete(gameId)
      }

      try {
        const globalStore = await readGlobal()
        const game = await readGame(gameId, globalStore.settings.rule)
        const currentSettings = effectiveSettings(globalCache || globalStore, gameStateCache.get(gameId) || game)
        if (!currentSettings.enabled) return
        const syncedProfile = currentSettings.autoCheck ? queuedProfile : null
        if (!activePending && !syncedProfile) return
        const activeRule = normalizeRule((activePending?.settings || currentSettings).rule)

        const mvuNow = summarizeMvuVariables((await readLatestContextAndVars(gameId, Number(turn) + 1)).variables)
        const prevCharacterProfile = profileOf(game, activeRule)
        let characterProfile = prevCharacterProfile, profileChanges = []
        if (syncedProfile) {
          characterProfile = normalizeCharacterProfile({
            ...characterProfile,
            characterName: syncedProfile.characterName || characterProfile.characterName,
            archetype: syncedProfile.archetype || characterProfile.archetype,
            traits: syncedProfile.traits?.length ? syncedProfile.traits : characterProfile.traits,
            mvuHighlights: mvuNow.highlights?.length ? mvuNow.highlights : characterProfile.mvuHighlights,
            customNote: characterProfile.customNote, updatedTurn: Number(turn) || game.lastTurn, updatedAt: Date.now()
          }, activeRule)
          profileChanges = diffCharacterProfiles(prevCharacterProfile, characterProfile)
        } else if (mvuNow.highlights?.length) {
          characterProfile = { ...characterProfile, mvuHighlights: mvuNow.highlights.slice(0, 12) }
        }

        const pendingTape = pendingTapeByGame.get(gameId)
        if (activePending && pendingTape?.tape && typeof tavern.getTurn === 'function') {
          try {
            const snap = await tavern.getTurn({ gameId, turn: Number(turn) })
            const tapeRolls = parseAllTapeUsagesFromText(String(snap?.text || snap?.content || snap?.output || ''), pendingTape.tape, { maxCount: pendingTape.hybrid ? (pendingTape.maxExtra || 2) : 6 })
            if (tapeRolls.length) {
              const baseRolls = normalizeRollList(activePending)
              if (pendingTape.hybrid && baseRolls.length) {
                activePending.rolls = [...baseRolls, ...tapeRolls.map((r, i) => ({ ...r, index: baseRolls.length + i + 1 }))]
                activePending.roll = activePending.rolls[0]
              } else if (!baseRolls.length) {
                activePending.rolls = tapeRolls.map((r, i) => ({ ...r, index: i + 1 }))
                activePending.roll = activePending.rolls[0]
              }
            }
          } catch {}
        }
        if (pendingTape && Number(pendingTape.turn) === Number(turn)) pendingTapeByGame.delete(gameId)
        if (activePending?.encounterRoll && pendingEncounterByGame.get(gameId) === activePending.encounterRoll) pendingEncounterByGame.delete(gameId)

        const turnNum = toInt(turn, 0)
        const nextSettledRolls = { ...(game.settledRolls || {}) }
        const hadPriorLock = Boolean(turnNum > 0 && nextSettledRolls[String(turnNum)])
        if (turnNum > 0 && activePending) {
          for (const key of Object.keys(nextSettledRolls)) { if (toInt(key, 0) > turnNum) delete nextSettledRolls[key] }
          const turnKey = String(turnNum), existingLock = nextSettledRolls[turnKey]
          const activeRolls = normalizeRollList(activePending)
          if (activeRolls.length) {
            if (!existingLock || existingLock.inputHash !== activePending.inputHash || activePending.forceReroll || activeRolls.length > normalizeRollList(existingLock).length) {
              const cleanLockedRolls = cleanRollsForLock(activeRolls)
              nextSettledRolls[turnKey] = {
                turn: turnNum, input: activePending.input || '', inputHash: activePending.inputHash || hashText(activePending.input || ''),
                roll: cleanLockedRolls[0], rolls: cleanLockedRolls,
                judged: activePending.judged ? structuredClone(activePending.judged) : null,
                damperUsed: Boolean(activePending.damperUsed),
                rerollCount: Math.max(toInt(activePending.rerollCount, 0), ...cleanLockedRolls.map(r => toInt(r.rerollMeta?.count, 0))),
                preSendHandled: Boolean(activePending.preSendHandled || (existingLock && existingLock.inputHash === activePending.inputHash && existingLock.preSendHandled)),
                lockedAt: Date.now()
              }
            } else if (existingLock && activePending.preSendHandled && !existingLock.preSendHandled) {
              nextSettledRolls[turnKey] = { ...existingLock, preSendHandled: true }
            }
          } else if (existingLock && (existingLock.inputHash !== activePending.inputHash || activePending.forceReroll)) {
            delete nextSettledRolls[turnKey]
          }
        }

        const baseFate = normalizeFateState(game.fate)
        if (turnNum > 0 && activePending && baseFate.lastAwardTurn > turnNum) baseFate.lastAwardTurn = hadPriorLock ? turnNum : Math.max(0, turnNum - 1)
        const nextFate = advanceFateOnSettle(baseFate, { turnNum, roll: activePending?.roll || null, reusedSettled: Boolean(activePending?.reusedSettled), forceReroll: Boolean(activePending?.forceReroll), hadPriorLock })
        const preservedLock = turnNum > 0 ? nextSettledRolls[String(turnNum)] : null
        let priorTurnStored = null
        if (!activePending && !preservedLock && turnNum > 0 && typeof tavern.readTurnData === 'function') {
          try { priorTurnStored = await tavern.readTurnData({ gameId, turn: turnNum }) } catch {}
        }
        const effectiveRolls = activePending ? normalizeRollList(activePending) : normalizeRollList(preservedLock || priorTurnStored?.data)
        const effectiveRoll = effectiveRolls[0] || null
        const fallbackSrc = preservedLock || priorTurnStored?.data || {}
        const effectiveRerollCount = activePending
          ? Math.max(toInt(activePending.rerollCount, 0), toInt(activePending.roll?.rerollMeta?.count, 0))
          : Math.max(toInt(preservedLock?.rerollCount, 0), toInt(priorTurnStored?.data?.rerollCount, 0), toInt(effectiveRoll?.rerollMeta?.count, 0))

        const nextSummary = activePending?.roll ? appendToSummary(game.summary, activePending.roll, turn, activePending.damperUsed, { reusedSettled: Boolean(activePending.reusedSettled) }) : game.summary
        const nextGame = {
          ...game, characterProfile, fate: nextFate, settledRolls: normalizeSettledRolls(nextSettledRolls),
          summary: nextSummary, lastRoll: activePending?.roll || game.lastRoll,
          lastTurn: turnNum > 0 ? turnNum : toInt(game.lastTurn, 0), updatedAt: Date.now()
        }
        const latestSettings = effectiveSettings(globalCache || globalStore, gameStateCache.get(gameId) || game)
        if (!latestSettings.enabled || (syncedProfile && !latestSettings.autoCheck)) return
        await writeGame(gameId, nextGame)

        await saveTurnDataCached(gameId, turn, textVersion, {
          input: activePending ? (activePending.input || '') : (fallbackSrc.input || ''),
          inputHash: activePending ? (activePending.inputHash || null) : (fallbackSrc.inputHash || null),
          damperUsed: activePending ? Boolean(activePending.damperUsed) : Boolean(fallbackSrc.damperUsed),
          rerollCount: effectiveRerollCount,
          preSendHandled: Boolean(activePending?.preSendHandled || preservedLock?.preSendHandled || priorTurnStored?.data?.preSendHandled),
          roll: effectiveRoll, rolls: effectiveRolls,
          judged: activePending ? (activePending.judged || null) : (fallbackSrc.judged || null),
          characterProfile, profileChanges
        })
        liveTurnCache.delete(gameId)
        clearPending()

        if (effectiveRoll && turnNum > 0 && typeof textVersion === 'string' && textVersion && typeof tavern.attach === 'function') {
          const attachKey = `${gameId}:${turnNum}:${textVersion}`
          if (!attachedCapsuleKeys.has(attachKey)) {
            attachedCapsuleKeys.add(attachKey)
            if (attachedCapsuleKeys.size > 300) {
              const oldest = attachedCapsuleKeys.values().next().value
              if (oldest) attachedCapsuleKeys.delete(oldest)
            }
            try { await tavern.attach({ gameId, turn: turnNum, textVersion, item: { kind: 'dsh-tavern-fate-dice/roll-capsule', status: 'ready', data: { turn: turnNum } } }) } catch {}
          }
        }

        await publish(gameId, 'summary', nextSummary)
        await publish(gameId, 'turn-check', { turn: toInt(turn, 0), at: Date.now() })
        await publish(gameId, 'workbench-sync', {
          turn, lastTurn: nextGame.lastTurn, fate: nextFate, summary: nextSummary, characterProfile,
          profileChanges, pendingEncounter: pendingEncounterByGame.get(gameId) || null, lastRoll: nextGame.lastRoll
        })
        for (const pfx of [`${gameId}:${turn}:`, activePending?.turn ? `${gameId}:${activePending.turn}:` : '', activePending?.rawTurn ? `${gameId}:${activePending.rawTurn}:` : ''].filter(Boolean)) {
          deletePrefix(turnCacheByGame, pfx)
        }
      } finally {
        clearPending()
      }
    })
  }

  if (typeof tavern.onTimelineChanged === 'function') {
    tavern.onTimelineChanged(({ gameId, kind } = {}) => {
      if (!gameId) return
      if (kind !== 'regenerate' && kind !== 'edit') {
        pendingByGame.delete(gameId); pendingProfileByGame.delete(gameId); pendingTapeByGame.delete(gameId)
      }
      invalidateGameReadCaches(gameId)
      deletePrefix(turnCacheByGame, `${gameId}:`)
    })
  }

  if (typeof tavern.onGameRemoved === 'function') {
    tavern.onGameRemoved(({ gameId } = {}) => {
      if (!gameId) return
      pendingByGame.delete(gameId); pendingProfileByGame.delete(gameId); pendingEncounterByGame.delete(gameId); pendingTapeByGame.delete(gameId)
      invalidateGameReadCaches(gameId)
      deletePrefix(turnCacheByGame, `${gameId}:`)
    })
  }

  // ── 浏览器侧极简 RPC ────────────────────────────────────────────
  const handle = (rpcName, fn) => { if (typeof tavern.handle === 'function') tavern.handle(rpcName, fn) }

  async function buildWorkbenchView(params = {}) {
    const gameId = params.gameId || ''
    if (gameId) lastActiveGameId = gameId
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const settings = effectiveSettings(globalStore, game)
    const activeRule = normalizeRule(settings.rule)
    const characterProfile = profileOf(game, activeRule)
    let judgeStatus = { available: false }
    if (typeof tavern.decisionJudgeStatus === 'function') {
      try { judgeStatus = await tavern.decisionJudgeStatus() } catch {}
    }
    let profileMaterial = null
    if (gameId) {
      profileMaterial = await collectCharacterMaterial({ tavern, gameId, turn: Math.max(2, toInt(game.lastTurn, 1) + 1) }).catch(() => null)
      if (profileMaterial?.mvuHighlights?.length && !characterProfile.mvuHighlights?.length) characterProfile.mvuHighlights = profileMaterial.mvuHighlights.slice(0, 12)
    }
    const damperAvail = Boolean(tavern.capabilities?.narrativeDamper)
    return {
      ok: true, name, version: PLUGIN_VERSION, gameId: gameId || null, activeGameId: gameId || lastActiveGameId || null,
      rules: DICE_RULES.map(rule => ({ value: rule, label: RULE_LABELS[rule], targets: RULE_TARGETS[rule], budget: SKILL_BUDGET_SPECS[rule] })),
      difficulties: DIFFICULTY_TIERS.map(value => ({ value, label: DIFFICULTY_LABELS[value] })),
      outcomes: OUTCOME_TIERS.map(value => ({ value, label: OUTCOME_LABELS[value] })),
      categories: SKILL_CATEGORIES, settings: settingsForClient(settings), globalSettings: globalStore.settings,
      rule: activeRule, autoCheck: settings.autoCheck, characterProfile,
      contextSources: buildContextSources(characterProfile, profileMaterial),
      binding: { enabled: Boolean(settings.enabled), autoCheck: settings.autoCheck, rule: activeRule },
      damper: { available: damperAvail, linkage: settings.damperLinkage }, damperBridgeAvailable: damperAvail, damperLinkage: settings.damperLinkage,
      agentToolAvailable: agentToolRegistered, judgeStatus, fate: game.fate,
      pendingEncounter: gameId ? (pendingEncounterByGame.get(gameId) || null) : null,
      summary: game.summary || emptySummary(), lastRoll: game.lastRoll, lastTurn: game.lastTurn, source: 'host'
    }
  }
  handle('fate-dice:workbench', buildWorkbenchView)
  handle('fate-dice:bootstrap', buildWorkbenchView)
  handle('fate-dice:status', buildWorkbenchView)

  async function handleSaveGlobalSettings(params = {}) {
    const globalStore = await readGlobal()
    const settings = sanitizeSettings(params.settings || params.data || params.config || params, globalStore.settings)
    const saved = await saveGlobal({ ...globalStore, version: 4, settings })
    turnCacheByGame.clear(); storedTurnDataCache.clear()
    const syncGameId = params.gameId || lastActiveGameId || ''
    if (syncGameId) {
      const activeGame = await readGameView(syncGameId, saved.settings.rule)
      await publish(syncGameId, 'workbench-sync', { settings: settingsForClient(effectiveSettings(saved, activeGame)) })
    }
    return { ok: true, settings: settingsForClient(saved.settings) }
  }
  handle('fate-dice:save-global-settings', handleSaveGlobalSettings)
  handle('fate-dice:save-settings', handleSaveGlobalSettings)

  async function handleSaveBinding(params = {}) {
    const gameId = params.gameId
    if (!gameId) return { ok: false, error: '缺少 gameId' }
    lastActiveGameId = gameId
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const incoming = params.binding || params.config || params.settings || params
    const config = { ...game.config }
    if (typeof incoming.autoCheck === 'boolean') config.autoCheck = incoming.autoCheck
    if (typeof incoming.enabled === 'boolean') config.enabled = incoming.enabled
    if (typeof incoming.rule === 'string' && incoming.rule) config.rule = normalizeRule(incoming.rule)
    const activeRule = normalizeRule(config.rule || globalStore.settings.rule)
    const nextGame = await writeGame(gameId, { ...game, config, characterProfile: profileOf(game, activeRule) })
    clearGameTurnCaches(gameId)
    const effective = effectiveSettings(globalStore, nextGame)
    const clientSettings = settingsForClient(effective)
    if (!effective.enabled) await publishPreSendGate(gameId, null)
    await publish(gameId, 'workbench-sync', {
      settings: clientSettings, binding: { enabled: Boolean(effective.enabled), autoCheck: effective.autoCheck, rule: activeRule },
      rule: activeRule, autoCheck: effective.autoCheck
    })
    return { ok: true, gameId, enabled: Boolean(effective.enabled), config, settings: clientSettings, rule: activeRule, autoCheck: effective.autoCheck }
  }
  handle('fate-dice:save-binding', handleSaveBinding)
  handle('fate-dice:save-game-config', handleSaveBinding)

  handle('fate-dice:refresh-profile', async (params = {}) => {
    const gameId = params.gameId || lastActiveGameId || ''
    if (!gameId) return { ok: false, error: '缺少 gameId' }
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const settings = effectiveSettings(globalStore, game)
    const turn = Math.max(2, toInt(Number(params.turn) || toInt(game.lastTurn, 1) + 1, 2))
    const result = await refreshProfileWithBackgroundLlm({ llm: runtimeLlm, tavern, gameId, turn, rule: settings.rule, existingProfile: game.characterProfile || null })
    const characterProfile = normalizeCharacterProfile(result.characterProfile, settings.rule)
    const contextSources = buildContextSources(characterProfile, { contextSources: result.contextSources })
    if (!result.ok || !characterProfile.traits.length) {
      return { ok: false, error: result.error || '未推演出有效的角色能力画像', characterProfile, contextSources }
    }
    const saved = { ...characterProfile, updatedTurn: turn, updatedAt: Date.now() }
    await writeGame(gameId, { ...game, characterProfile: saved })
    await publish(gameId, 'workbench-sync', { characterProfile: saved, contextSources, refreshedAt: Date.now(), turn })
    return { ok: true, turn, characterProfile: saved, contextSources }
  })

  handle('fate-dice:save-profile-note', async (params = {}) => {
    const gameId = params.gameId || ''
    const globalStore = await readGlobal()
    if (!gameId) {
      if (params.rule !== undefined && params.rule !== '') {
        const saved = await saveGlobal({ ...globalStore, settings: { ...globalStore.settings, rule: normalizeRule(params.rule) } })
        turnCacheByGame.clear(); storedTurnDataCache.clear()
        return { ok: true, rule: saved.settings.rule, characterProfile: null, contextSources: null }
      }
      return { ok: false, error: '缺少 gameId' }
    }
    const game = await readGame(gameId, globalStore.settings.rule)
    const nextRule = (params.rule !== undefined && params.rule !== '') ? normalizeRule(params.rule) : normalizeRule(effectiveSettings(globalStore, game).rule)
    const config = { ...game.config, ...(params.rule !== undefined && params.rule !== '' ? { rule: nextRule } : {}) }
    const characterProfile = normalizeCharacterProfile(game.characterProfile || {}, nextRule)
    if (params.customNote !== undefined) characterProfile.customNote = String(params.customNote || '').slice(0, 200)
    characterProfile.updatedAt = Date.now()
    await writeGame(gameId, { ...game, config, characterProfile })
    clearGameTurnCaches(gameId)
    const contextSources = buildContextSources(characterProfile)
    await publish(gameId, 'workbench-sync', { characterProfile, contextSources, rule: nextRule })
    return { ok: true, rule: nextRule, characterProfile, contextSources }
  })

  function inferLatestTurn({ game, pending, liveLatestTurn }) {
    const settledTurns = Object.keys(game.settledRolls || {}).map(k => toInt(k, 0)).filter(n => n > 0)
    const recentTurn = Array.isArray(game.summary?.recent) && game.summary.recent[0] ? toInt(game.summary.recent[0].turn, 0) : 0
    const storedLatest = (liveLatestTurn > 0 && toInt(game.lastTurn, 0) > liveLatestTurn && !game.settledRolls?.[String(game.lastTurn)]) ? liveLatestTurn : toInt(game.lastTurn, 0)
    return Math.max(0, toInt(pending?.turn, 0), storedLatest, recentTurn, settledTurns.length ? Math.max(...settledTurns) : 0)
  }

  async function resolveSingleTurnView({ gameId, turn: rawTurn, streaming = false, wantLatest = false, game, settings, pending, liveLatestTurn }) {
    let turn = toInt(rawTurn, 0)
    if (turn <= 0 && wantLatest) turn = inferLatestTurn({ game, pending, liveLatestTurn })
    const makeView = extra => ({
      enabled: Boolean(settings.enabled), rule: normalizeRule(settings.rule), autoCheck: Boolean(settings.autoCheck),
      preSendPause: Boolean(settings.preSendPause), revealTiming: settings.revealTiming || 'immediate',
      animation: settings.animation || 'atelier', gameId, turn, streaming: false, textVersion: null, fate: game.fate, ...extra
    })

    if (pending && (Number(pending.turn) === turn || (Number(pending.rawTurn) > 0 && Number(pending.rawTurn) === turn) || Boolean(streaming))) {
      const pTurn = turn > 0 ? turn : toInt(pending.turn, turn)
      const pRolls = normalizeRollList(pending), pRoll = pRolls[0] || pending.roll || null
      return makeView({
        turn: pTurn, streaming: true, roll: pRoll, rolls: pRolls, judged: pending.judged,
        setupRequiredReason: pending.setupRequiredReason || null, characterProfile: pending.characterProfile || null,
        rerollState: evaluateRerollEligibility({ turn: pTurn, game, roll: pRoll, rolls: pRolls, pending, settledLock: game.settledRolls?.[String(pTurn)] || null })
      })
    }

    const settledLock = turn > 0 ? (game.settledRolls?.[String(turn)] || null) : null
    if (settledLock?.roll) {
      const memStored = storedTurnDataCache.get(`${gameId}:${turn}`) || null
      if (!memStored?.data?.roll || (Number(settledLock.roll?.rolledAt) || 0) >= (Number(memStored?.data?.roll?.rolledAt) || 0)) {
        const lockRolls = normalizeRollList(settledLock), lockRoll = lockRolls[0] || settledLock.roll
        return makeView({
          textVersion: memStored?.textVersion ?? null, roll: lockRoll, rolls: lockRolls,
          judged: settledLock.judged || memStored?.data?.judged || null,
          characterProfile: memStored?.data?.characterProfile || game.characterProfile || null,
          rerollState: evaluateRerollEligibility({ turn, game, roll: lockRoll, rolls: lockRolls, settledLock, liveLatestTurn })
        })
      }
    }

    const stored = turn > 0 ? await readStoredTurnCached(gameId, turn, game) : null
    if (!settledLock?.roll && !stored?.data?.roll && !stored?.data?.judged && turn === toInt(game.lastTurn, 0) && game.lastRoll) {
      return makeView({
        textVersion: stored?.textVersion ?? null, roll: game.lastRoll, rolls: [game.lastRoll], judged: null,
        characterProfile: stored?.data?.characterProfile || game.characterProfile || null,
        rerollState: evaluateRerollEligibility({ turn, game, roll: game.lastRoll, rolls: [game.lastRoll], settledLock, liveLatestTurn })
      })
    }
    if (stored && stored.turn === turn && stored.data) {
      const storedRolls = normalizeRollList(stored.data), storedRoll = storedRolls[0] || stored.data.roll || null
      return makeView({
        textVersion: stored.textVersion ?? null, roll: storedRoll, rolls: storedRolls, judged: stored.data.judged || null,
        characterProfile: stored.data.characterProfile || null,
        profileChanges: Array.isArray(stored.data.profileChanges) ? stored.data.profileChanges : [],
        rerollState: evaluateRerollEligibility({ turn, game, roll: storedRoll, rolls: storedRolls, settledLock: stored.data.rerollCount ? { rerollCount: stored.data.rerollCount } : settledLock, liveLatestTurn })
      })
    }
    return wantLatest ? makeView({ roll: null, judged: null, setupRequiredReason: null, characterProfile: game.characterProfile || null, rerollState: null }) : null
  }

  handle('fate-dice:read-turn', async (params = {}) => {
    const gameId = params.gameId || lastActiveGameId || ''
    const wantLatest = Boolean(params.latest), turn = toInt(params.turn, 0)
    if (!gameId || (turn <= 0 && !params.streaming && !wantLatest)) return null
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const pending = pendingByGame.get(gameId)
    const liveLatestTurn = (wantLatest || Boolean(pending) || gameHasAnyHistory(game) || typeof tavern.readGameData !== 'function') ? await readLiveLatestTurn(gameId) : 0
    return resolveSingleTurnView({ gameId, turn, streaming: Boolean(params.streaming), wantLatest, game, settings: effectiveSettings(globalStore, game), pending, liveLatestTurn })
  })

  handle('fate-dice:read-turns', async (params = {}) => {
    const gameId = params.gameId || lastActiveGameId || ''
    const rawTurns = Array.isArray(params.turns) ? params.turns : []
    const streamingTurn = toInt(params.streamingTurn, 0)
    const globalStore = await readGlobal()
    const game = gameId ? await readGame(gameId, globalStore.settings.rule) : normalizeGameState(null, globalStore.settings.rule)
    const settings = effectiveSettings(globalStore, game)
    const res = {
      ok: true, gameId: gameId || null, enabled: Boolean(settings.enabled), autoCheck: Boolean(settings.autoCheck),
      preSendPause: Boolean(settings.preSendPause), rule: normalizeRule(settings.rule), animation: settings.animation || 'atelier',
      fate: game.fate, turns: {}, latest: null
    }
    if (!gameId) return res

    const seen = new Set(), uniqueTurns = []
    for (let i = 0; i < rawTurns.length && uniqueTurns.length < 200; i++) {
      const t = toInt(rawTurns[i], 0)
      if (t > 0 && !seen.has(t)) { seen.add(t); uniqueTurns.push(t) }
    }
    if (streamingTurn > 0 && !seen.has(streamingTurn)) { seen.add(streamingTurn); uniqueTurns.push(streamingTurn) }

    const pending = pendingByGame.get(gameId)
    const hasHistory = gameHasAnyHistory(game) || Boolean(pending) || typeof tavern.readGameData !== 'function'
    const liveLatestTurn = (hasHistory || params.includeLatest) ? await readLiveLatestTurn(gameId) : 0
    const ctxBase = { gameId, game, settings, pending, liveLatestTurn }

    for (const t of uniqueTurns) {
      const isStream = streamingTurn > 0 && t === streamingTurn
      res.turns[String(t)] = (!hasHistory && !isStream) ? null : await resolveSingleTurnView({ ...ctxBase, turn: t, streaming: isStream, wantLatest: false })
    }
    if (params.streaming && streamingTurn <= 0 && rawTurns.length === 0) {
      res.streamingRecord = await resolveSingleTurnView({ ...ctxBase, turn: 0, streaming: true, wantLatest: false })
    }
    if (params.includeLatest) {
      res.latest = await resolveSingleTurnView({ ...ctxBase, turn: toInt(params.latestTurn, 0), streaming: Boolean(params.latestStreaming), wantLatest: true })
    }
    return res
  })

  async function handleRerollTurn(params = {}) {
    const gameId = params.gameId || lastActiveGameId || ''
    if (!gameId) return { ok: false, code: 'MISSING_GAME', error: '缺少 gameId' }
    const globalStore = await readGlobal()
    const game = await readGame(gameId, globalStore.settings.rule)
    const pendingRecord = pendingByGame.get(gameId)
    const turn = toInt(params.turn, pendingRecord?.turn || game.lastTurn || 0)
    if (turn <= 0) return { ok: false, code: 'INVALID_TURN', error: '缺少有效楼层 turn', turn: 0 }

    const turnKey = String(turn), settledLock = game.settledRolls?.[turnKey] || null
    const storedTurn = await readStoredTurnCached(gameId, turn, game)
    const activePending = pendingRecord && Number(pendingRecord.turn) === turn ? pendingRecord : null
    const liveLatestTurn = await readLiveLatestTurn(gameId)
    const legacyRoll = (!activePending && !settledLock?.roll && !storedTurn?.data?.roll && turn === toInt(game.lastTurn, 0) && game.lastRoll) ? game.lastRoll : null
    const currentRolls = normalizeRollList(activePending || settledLock || storedTurn?.data || legacyRoll)
    const effectiveLock = settledLock || (storedTurn?.data?.rerollCount ? { rerollCount: storedTurn.data.rerollCount } : null)
    const check = evaluateRerollEligibility({ turn, game, roll: currentRolls[0] || null, rolls: currentRolls, pending: activePending, settledLock: effectiveLock, liveLatestTurn })
    if (!check.allowed) return { ok: false, turn, code: check.code, error: check.reason, fate: game.fate, rerollState: check }

    const requestedIdx = params.rollIndex !== undefined && params.rollIndex !== null && params.rollIndex !== '' ? Math.trunc(Number(params.rollIndex)) : NaN
    const targetIdx = Number.isInteger(requestedIdx) && check.rerollableIndices?.includes(requestedIdx) ? requestedIdx : (check.rerollableIndices?.[0] || 0)
    const currentRoll = currentRolls[targetIdx] || currentRolls[0] || null
    const requestedMode = params.mode === 'fate' || params.mode === 'push' ? params.mode : 'auto'
    if (requestedMode === 'fate' && !check.canFate) return { ok: false, turn, code: 'NO_FATE_POINTS', error: '命运点已耗尽，仅可选择孤注一掷', fate: game.fate, rerollState: check }
    const chosenMode = requestedMode === 'auto' ? check.recommendedMode : requestedMode

    const sourceInput = String(activePending?.input || settledLock?.input || storedTurn?.data?.input || currentRoll?.attempt || params.input || '').trim()
    if (!sourceInput) return { ok: false, code: 'MISSING_INPUT', error: '缺少原始输入，无法重投该轮', turn, fate: game.fate, rerollState: check }

    const wasSettled = Boolean((settledLock || storedTurn?.data?.roll || legacyRoll) && !activePending)
    const settings = effectiveSettings(globalStore, game)
    const existingJudged = activePending?.judged || settledLock?.judged || storedTurn?.data?.judged || null
    const damperUsed = Boolean(activePending?.damperUsed ?? settledLock?.damperUsed ?? storedTurn?.data?.damperUsed ?? Boolean(currentRoll?.damperSync || currentRoll?.damper))
    const damperTurn = activePending?.rawTurn ?? turn
    const inputHash = activePending?.inputHash || settledLock?.inputHash || storedTurn?.data?.inputHash || hashText(sourceInput)

    invalidateGameReadCaches(gameId, turn)
    deletePrefix(turnCacheByGame, `${gameId}:${turn}:`)

    let record = null
    if (currentRoll && typeof currentRoll === 'object') {
      const rerolled = rollCheck({
        rule: normalizeRule(currentRoll.rule || settings.rule),
        checkType: currentRoll.checkType === 'contest' && !currentRoll.hidden ? 'contest' : 'normal',
        allowAutoSuccess: false, forceRoll: true, skillId: currentRoll.skillId, skillName: currentRoll.skillName || currentRoll.check,
        check: currentRoll.check, skillBonus: Number(currentRoll.skillBonus) || 0, difficulty: normalizeDifficulty(currentRoll.difficulty),
        modifier: Number(currentRoll.modifier) || 0, hidden: Boolean(currentRoll.hidden),
        attempt: currentRoll.attempt || sourceInput.slice(0, 120), reason: currentRoll.reason || existingJudged?.reason || '',
        stakes: currentRoll.stakes || '成功推动预期进展；失败产生真实阻力与新变化', rivalName: currentRoll.contest?.rivalName
      })
      if (Array.isArray(currentRoll.resistanceFactors)) rerolled.resistanceFactors = structuredClone(currentRoll.resistanceFactors)
      if (currentRoll.modifierBreakdown) rerolled.modifierBreakdown = structuredClone(currentRoll.modifierBreakdown)
      Object.assign(rerolled, {
        index: currentRoll.index || (targetIdx + 1), sourceKind: currentRoll.sourceKind || 'primary',
        ...(currentRoll.dependsOn ? { dependsOn: currentRoll.dependsOn } : {}),
        judgeSource: currentRoll.judgeSource || existingJudged?.source || 'heuristic',
        judgeTier: currentRoll.judgeTier ?? existingJudged?.judgeTier ?? null,
        retriedSafetyFallback: Boolean(currentRoll.retriedSafetyFallback),
        damperSync: currentRoll.damperSync ? structuredClone(currentRoll.damperSync) : (existingJudged?.damperSync ? structuredClone(existingJudged.damperSync) : null)
      })
      applyRerollMode(rerolled, chosenMode, game.fate)

      const nextRolls = currentRolls.length > 1 ? currentRolls.map((item, idx) => (idx === targetIdx ? rerolled : structuredClone(item))) : [rerolled]
      const primaryRoll = nextRolls[0]
      const damperShiftResult = !wasSettled ? await syncDamperQuotaWithRoll({ gameId, turn: damperTurn || turn, roll: primaryRoll, rolls: nextRolls, judged: existingJudged, damperUsed, settings }) : null
      const encounterRoll = activePending?.encounterRoll || pendingEncounterByGame.get(gameId) || null
      const injection = [
        buildMultiTurnInjection(nextRolls),
        activePending?.fateTape && nextRolls.length >= 1 && settings.multiCheckEnabled && settings.multiCheckMode === 'hybrid-tape' ? buildHybridTapeInjection(activePending.fateTape) : '',
        encounterRoll ? buildEncounterInjection(encounterRoll) : ''
      ].filter(Boolean).join('\n\n')
      const revealTiming = settings.revealTiming || 'immediate'

      record = {
        gameId, turn, rawTurn: damperTurn, input: sourceInput, inputHash, injection, roll: primaryRoll, rolls: nextRolls,
        rerolledIndex: targetIdx, rerolledRoll: rerolled, judged: existingJudged ? structuredClone(existingJudged) : null,
        fateTape: activePending?.fateTape || null, encounterRoll, revealTiming, damperUsed, damperShiftResult,
        rerollCount: 1, forceReroll: true, setupRequiredReason: '', settings,
        characterProfile: activePending?.characterProfile || storedTurn?.data?.characterProfile || game.characterProfile,
        animation: settings.animation, createdAt: Date.now()
      }
      turnCacheByGame.set(`${gameId}:${turn}:${inputHash}`, record); trimCache(gameId); pendingByGame.set(gameId, record)
      await publish(gameId, 'live-roll', { id: `${turn}-${rerolled.rolledAt}`, turn, kind: 'check', roll: rerolled, rolls: nextRolls, revealTiming, animation: settings.animation, emittedAt: Date.now() })
    } else {
      record = await computeTurn({ gameId, turn, storyTurn: turn, input: sourceInput, force: true, rerollMode: chosenMode })
      record.forceReroll = true; record.rerollCount = 1
    }

    if (!record || !record.roll) {
      return { ok: false, turn, mode: chosenMode, code: 'REROLL_NO_RESULT', error: '重投未产出有效骰果，未扣减命运点', fate: game.fate, rerollState: check, roll: null }
    }

    const baseFate = normalizeFateState(game.fate)
    const nextFate = chosenMode === 'fate' ? { ...baseFate, points: Math.max(0, baseFate.points - 1), failCount: 0 } : { ...baseFate, failCount: 0 }

    if (wasSettled) {
      const cleanRolls = cleanRollsForLock(record)
      const nextSettledRolls = {
        ...(game.settledRolls || {}),
        [turnKey]: { turn, input: record.input, inputHash: record.inputHash, roll: cleanRolls[0] || structuredClone(record.roll), rolls: cleanRolls, judged: record.judged ? structuredClone(record.judged) : null, damperUsed: Boolean(record.damperUsed), rerollCount: 1, lockedAt: Date.now() }
      }
      const nextSummary = appendToSummary(game.summary, record.roll, turn, record.damperUsed, { replaceExistingTurn: true })
      const nextGame = { ...game, fate: nextFate, settledRolls: normalizeSettledRolls(nextSettledRolls), summary: nextSummary, lastRoll: record.roll || game.lastRoll, updatedAt: Date.now() }
      await writeGame(gameId, nextGame)
      await saveTurnDataCached(gameId, turn, storedTurn?.textVersion ?? undefined, {
        input: record.input, inputHash: record.inputHash, damperUsed: Boolean(record.damperUsed), rerollCount: 1,
        roll: record.roll || null, rolls: cleanRolls, judged: record.judged || null, characterProfile: record.characterProfile || game.characterProfile
      })
      await publish(gameId, 'summary', nextSummary)
      await publish(gameId, 'turn-check', { turn: toInt(turn, 0), at: Date.now() })
      await publish(gameId, 'workbench-sync', { turn, fate: nextFate, summary: nextSummary, characterProfile: game.characterProfile, lastRoll: nextGame.lastRoll })
      deletePrefix(turnCacheByGame, `${gameId}:${turn}:`)
      pendingByGame.delete(gameId)
    } else {
      await writeGame(gameId, { ...game, fate: nextFate })
      await publish(gameId, 'workbench-sync', { turn, fate: nextFate, summary: game.summary, characterProfile: game.characterProfile, lastRoll: record.roll || game.lastRoll })
    }

    return {
      ok: true, turn, mode: chosenMode, rollIndex: targetIdx, fate: nextFate,
      rerollState: evaluateRerollEligibility({ turn, game: { ...game, fate: nextFate }, roll: record.roll, pending: wasSettled ? null : record, settledLock: wasSettled ? { rerollCount: 1 } : null }),
      roll: record.roll || null, rolls: normalizeRollList(record), rerolledRoll: record.rerolledRoll || record.roll || null, injection: record.injection || ''
    }
  }
  handle('fate-dice:reroll-turn', handleRerollTurn)

  handle('fate-dice:gate-resolve', async (params = {}) => {
    const gateId = String(params.gateId || '')
    if (!gateId) return { ok: false, code: 'MISSING_GATE', error: '缺少 gateId' }
    const openGate = preSendGateBroker.peek(gateId)
    if (!openGate) return { ok: false, code: 'NO_PENDING_GATE', error: '当前没有等待中的发前重投' }
    const gateGameId = String(openGate.meta?.gameId || ''), requestedGameId = String(params.gameId || '')
    if (gateGameId && requestedGameId && gateGameId !== requestedGameId) return { ok: false, code: 'GATE_MISMATCH', error: '该发前重投不属于当前对话' }
    let fatePoints = toInt(openGate.meta?.fatePoints, 0)
    if (gateGameId) {
      try {
        const globalStore = await readGlobal()
        fatePoints = normalizeFateState((await readGame(gateGameId, globalStore.settings.rule))?.fate).points
      } catch {}
    }
    const resolved = resolvePreSendGateAction(params.action, { fatePoints, modes: openGate.meta?.modes })
    if (!resolved.ok) return { ok: false, code: resolved.code, error: resolved.code === 'NO_FATE_POINTS' ? '命运点已耗尽，仅可选择孤注一掷或接受命运' : '该选择本轮不可用', fatePoints }
    const requestedIdx = params.rollIndex !== undefined && params.rollIndex !== null && params.rollIndex !== '' ? Math.trunc(Number(params.rollIndex)) : undefined
    const settled = preSendGateBroker.resolve(gateId, resolved.action, resolved.code, Number.isInteger(requestedIdx) ? { rollIndex: requestedIdx } : null)
    if (!settled.ok) return { ok: false, code: settled.code, error: '该发前重投已结束' }
    return { ok: true, gateId, action: resolved.action, mode: resolved.mode, code: resolved.code, fatePoints }
  })

  handle('fate-dice:gate-peek', async (params = {}) => {
    const requestedGameId = String(params.gameId || '').trim()
    const targetGameId = requestedGameId || lastActiveGameId || ''
    let payload = targetGameId ? (activeGatePayloadByGame.get(targetGameId) || null) : null
    if (!payload && activeGatePayloadByGame.size === 1) {
      const sole = activeGatePayloadByGame.values().next().value || null
      if (!requestedGameId || (sole?.gameId && sole.gameId === lastActiveGameId)) payload = sole
    }
    if (payload?.gateId && !preSendGateBroker.peek(payload.gateId)) {
      if (payload.gameId) activeGatePayloadByGame.delete(payload.gameId)
      payload = null
    }
    return { ok: true, gameId: (payload && payload.gameId) || targetGameId || null, gate: payload ? structuredClone(payload) : null }
  })

  handle('fate-dice:free-roll', async (params = {}) => {
    const gameId = params.gameId || ''
    if (params.clearEncounter && gameId) {
      pendingEncounterByGame.delete(gameId)
      deletePrefix(turnCacheByGame, `${gameId}:`)
      await publish(gameId, 'workbench-sync', { pendingEncounter: null })
      return { ok: true, cleared: true }
    }
    const globalStore = await readGlobal()
    const settings = effectiveSettings(globalStore, gameId ? await readGame(gameId, globalStore.settings.rule) : null)
    const result = rollExpression(params.expression || '2d6')
    const injectAsEncounter = Boolean(params.injectAsEncounter && gameId)
    if (injectAsEncounter) {
      result.injectAsEncounter = true
      pendingEncounterByGame.set(gameId, result)
      deletePrefix(turnCacheByGame, `${gameId}:`)
    }
    if (gameId) {
      await publish(gameId, 'live-roll', { id: `free-${result.rolledAt}`, turn: 0, kind: 'free', result, animation: settings.animation })
      if (injectAsEncounter) await publish(gameId, 'workbench-sync', { pendingEncounter: result })
    }
    return { ok: true, result, injectAsEncounter }
  })
}

export default { name, inject, apply }
