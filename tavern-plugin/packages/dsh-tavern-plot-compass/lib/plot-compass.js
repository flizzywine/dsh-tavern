import { randomUUID } from 'node:crypto'
import {
  NOVEL_REF_MODES,
  NOVEL_REF_WEIGHTS,
  applyNovelCursorUpdate,
  buildNovelBodyGuidance,
  buildNovelCandidateGuidance,
  buildNovelReferenceSection,
  emptyNovelRef,
  normalizeNovelRef
} from './novel-reference.js'

export const PLOT_COMPASS_SUBMIT_TOOL_NAME = 'plot_compass_submit'
export const PLOT_COMPASS_HORIZONS = Object.freeze(['shortTerm', 'midTerm', 'longTerm'])
export const PLOT_COMPASS_SCOPES = Object.freeze(['all', 'shortTerm', 'midTerm', 'longTerm'])
export const PLOT_COMPASS_PACES = Object.freeze(['foreshadow', 'natural', 'climax'])
export const PLOT_COMPASS_STRENGTHS = Object.freeze(['soft', 'guided', 'strict'])
export const PLOT_COMPASS_GOAL_HORIZON_LABELS = Object.freeze({
  shortTerm: '短期',
  midTerm: '中期',
  longTerm: '长期'
})
export const PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL = 100
export const PLOT_COMPASS_MAX_GOAL_LENGTH = 300
export const PLOT_COMPASS_MIN_MAX_ROUTES = 1
export const PLOT_COMPASS_DEFAULT_MAX_ROUTES = 4
export const PLOT_COMPASS_MAX_MAX_ROUTES = 10

const MAX_STEPS_PER_ROUTE = 4
const MAX_STAGE_TURNS = 3
const MAX_ARCHETYPES = 5
const MAX_ARCHIVED = 8
const MAX_CUSTOM_DIRECTIVE_LENGTH = 240
const MAX_GOAL_TEXT_LENGTH = PLOT_COMPASS_MAX_GOAL_LENGTH
const MAX_COMPASS_CHAT_MESSAGES = 16
const MAX_BRAINSTORM_SUGGESTIONS = 4

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function copy(value) {
  return value === undefined ? undefined : structuredClone(value)
}

export function promptSection(tag, text) {
  return text === '' ? '' : `<${tag}>\n${text}\n</${tag}>`
}

export function decodeLiteralUnicodeEscapes(value) {
  const text = str(value)
  if (!/\\u[0-9a-fA-F]{4}/.test(text)) return text
  return text.replace(/(?:\\u[0-9a-fA-F]{4})+/g, run => {
    try {
      const decoded = JSON.parse('"' + run + '"')
      return typeof decoded.isWellFormed !== 'function' || decoded.isWellFormed() ? decoded : run
    } catch {
      return run
    }
  })
}

function normalizePlotCompassPace(value) {
  return PLOT_COMPASS_PACES.includes(value) ? value : 'natural'
}

export function normalizePlotCompassStrength(value) {
  return PLOT_COMPASS_STRENGTHS.includes(value) ? value : 'guided'
}

export function normalizePlotCompassAutoUpdateInterval(value) {
  if (value === undefined || value === null || value === '' || value === false) return 0
  if (typeof value === 'boolean') return null
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) return null
  return Math.min(PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL, n)
}

export function normalizePlotCompassMaxRoutes(value) {
  if (value === undefined || value === null || value === '' || value === false) return PLOT_COMPASS_DEFAULT_MAX_ROUTES
  if (typeof value === 'boolean') return null
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < PLOT_COMPASS_MIN_MAX_ROUTES) return null
  return Math.min(PLOT_COMPASS_MAX_MAX_ROUTES, n)
}

export function normalizePlotCompassAttachPreset(value) {
  if (value === undefined || value === null || value === '' || value === false || value === 'off') return 'off'
  if (value === true || value === 'game') return 'game'
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const presetPath = str(value.path).trim()
    if (presetPath) return { path: presetPath.slice(0, 300) }
  }
  return null
}

function cleanText(value, { card, chat, playerName, maxLength = 240 } = {}) {
  const userName = str(playerName || chat?.macroState?.userName).trim() || '你'
  const charName = str(card?.name).trim()
  const decoded = decodeLiteralUnicodeEscapes(str(value)).replace(/\{\{\s*(user|char)\s*\}\}/gi, (_match, name) =>
    String(name).toLowerCase() === 'user' ? userName : charName
  ).replace(/\s+/g, ' ').trim()
  return maxLength > 0 && decoded.length > maxLength ? decoded.slice(0, maxLength).trim() : decoded
}

// 今期阶段的预计回合数（1–3）；旧版节拍没有这个字段时返回 0。
function stageTurns(step) {
  const n = Math.trunc(Number(object(step)?.turns))
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_STAGE_TURNS, n) : 0
}

function cleanSteps(rawSteps, options = {}, { stages = false } = {}) {
  const items = Array.isArray(rawSteps) ? rawSteps : []
  const result = []
  const seen = new Set()
  for (const raw of items) {
    if (result.length >= MAX_STEPS_PER_ROUTE) break
    const item = object(raw)
    const text = cleanText(typeof raw === 'string' ? raw : item?.text, { ...options, maxLength: 90 })
    if (!text || seen.has(text)) continue
    seen.add(text)
    const done = item?.done === true
    if (!stages) {
      result.push({ text, done })
      continue
    }
    // 今期节拍是多回合阶段，带预计轮数、阻力/变数与达成标志；旧数据只有 text 和 done。
    const turns = stageTurns(item)
    const friction = cleanText(item?.friction, { ...options, maxLength: 100 })
    const doneWhen = cleanText(item?.doneWhen, { ...options, maxLength: 90 })
    result.push({
      text,
      ...(turns ? { turns } : {}),
      ...(friction ? { friction } : {}),
      ...(doneWhen ? { doneWhen } : {}),
      done
    })
  }
  return result
}

function normalizeTag(rawTag, fallbackTitle, options = {}) {
  const cleaned = cleanText(rawTag, { ...options, maxLength: 10 }).replace(/^[【〔\[]+|[】〕\]]+$/g, '').trim()
  if (cleaned) return cleaned
  const fromTitle = cleanText(fallbackTitle, { ...options, maxLength: 6 }).replace(/[：:·—\-\s].*$/, '').trim()
  return fromTitle || '分支'
}

function normalizeCausalBasis(item, options = {}) {
  return cleanText(item.causalBasis || item.causal || item.premiseBasis, { ...options, maxLength: 100 })
}

function normalizeDiegeticOmen(item, options = {}) {
  return cleanText(item.diegeticOmen || item.worldWhisper || item.omen, { ...options, maxLength: 100 })
}

function normalizeShortRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const summary = cleanText(item.summary || item.description || item.premise, { ...options, maxLength: 180 })
  const beats = cleanSteps(item.beats || item.steps, options, { stages: true })
  if (!title && !summary && beats.length === 0) return null
  const finalTitle = title || (beats[0]?.text ? beats[0].text.slice(0, 18) : `近期方向 ${index + 1}`)
  const id = cleanText(item.id, { maxLength: 40 }) || `st-${index + 1}-${randomUUID().slice(0, 6)}`
  const sourceHook = cleanText(item.sourceHook || item.hookSource, { ...options, maxLength: 16 })
  const novelTechnique = cleanText(item.novelTechnique || item.referenceTechnique, { ...options, maxLength: 96 })
  const direction = cleanText(item.direction || item.angle, { ...options, maxLength: 32 })
  const causalBasis = normalizeCausalBasis(item, options)
  const sceneTrigger = cleanText(item.sceneTrigger || item.entryTrigger || item.catalyst, { ...options, maxLength: 90 })
  return {
    id,
    tag: normalizeTag(item.tag || item.routeTag, finalTitle, options),
    title: finalTitle,
    ...(direction ? { direction } : {}),
    summary: summary || beats.map(b => b.text).join(' → '),
    ...(causalBasis ? { causalBasis } : {}),
    ...(sceneTrigger ? { sceneTrigger } : {}),
    beats: beats.length > 0 ? beats : [{ text: summary || finalTitle, done: false }],
    ...(novelTechnique ? { novelTechnique } : {}),
    ...(sourceHook ? { sourceHook } : {})
  }
}

function normalizeMidRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const summary = cleanText(item.summary || item.conflict || item.description, { ...options, maxLength: 200 })
  const entryHook = cleanText(item.entryHook || item.trigger || item.entry, { ...options, maxLength: 120 })
  const milestones = cleanSteps(item.milestones || item.steps || item.beats, options)
  const stakes = cleanText(item.stakes || item.payoffAndRisk, { ...options, maxLength: 140 })
  if (!title && !summary && milestones.length === 0) return null
  const finalTitle = title || `中期篇章 ${index + 1}`
  const id = cleanText(item.id, { maxLength: 40 }) || `mt-${index + 1}-${randomUUID().slice(0, 6)}`
  const sourceHook = cleanText(item.sourceHook || item.hookSource, { ...options, maxLength: 16 })
  const novelTechnique = cleanText(item.novelTechnique || item.referenceTechnique, { ...options, maxLength: 96 })
  const direction = cleanText(item.direction || item.angle, { ...options, maxLength: 32 })
  const causalBasis = normalizeCausalBasis(item, options)
  const diegeticOmen = normalizeDiegeticOmen(item, options)
  return {
    id,
    tag: normalizeTag(item.tag || item.routeTag, finalTitle, options),
    title: finalTitle,
    ...(direction ? { direction } : {}),
    summary: summary || entryHook || finalTitle,
    ...(causalBasis ? { causalBasis } : {}),
    ...(entryHook ? { entryHook } : {}),
    milestones: milestones.length > 0 ? milestones : [{ text: summary || finalTitle, done: false }],
    ...(stakes ? { stakes } : {}),
    ...(diegeticOmen ? { diegeticOmen } : {}),
    ...(novelTechnique ? { novelTechnique } : {}),
    ...(sourceHook ? { sourceHook } : {})
  }
}

function normalizeLongRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const vision = cleanText(item.vision || item.summary || item.ending || item.description, { ...options, maxLength: 220 })
  const tone = cleanText(item.tone || item.direction, { ...options, maxLength: 32 })
  const toneGuidance = cleanText(item.toneGuidance || item.antiSpoilerNote, { ...options, maxLength: 140 })
  const diegeticOmen = normalizeDiegeticOmen(item, options)
  const prerequisites = (Array.isArray(item.prerequisites) ? item.prerequisites : [])
    .map(entry => cleanText(typeof entry === 'string' ? entry : entry?.text, { ...options, maxLength: 90 }))
    .filter(Boolean)
    .slice(0, 3)
  if (!title && !vision) return null
  const finalTitle = title || `远期终局 ${index + 1}`
  const id = cleanText(item.id, { maxLength: 40 }) || `lt-${index + 1}-${randomUUID().slice(0, 6)}`
  const sourceHook = cleanText(item.sourceHook || item.hookSource, { ...options, maxLength: 16 })
  const novelTechnique = cleanText(item.novelTechnique || item.referenceTechnique, { ...options, maxLength: 96 })
  return {
    id,
    tag: normalizeTag(item.tag || item.routeTag, finalTitle, options),
    title: finalTitle,
    ...(tone ? { tone } : {}),
    vision: vision || finalTitle,
    prerequisites,
    toneGuidance: toneGuidance || (tone ? `维持「${tone}」的长线叙事伏脉，渐进蓄力，不提前挑明终局结果` : ''),
    ...(diegeticOmen ? { diegeticOmen } : {}),
    ...(novelTechnique ? { novelTechnique } : {}),
    ...(sourceHook ? { sourceHook } : {})
  }
}

export function normalizeArchetypeList(values, options = {}) {
  const list = Array.isArray(values) ? values : []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    if (out.length >= MAX_ARCHETYPES) break
    const item = cleanText(raw, { ...options, maxLength: 20 })
    if (!item || seen.has(item.toLowerCase())) continue
    seen.add(item.toLowerCase())
    out.push(item)
  }
  return out
}

export function normalizePlotCompassGoal(raw, options = {}) {
  const src = typeof raw === 'string'
    ? { text: raw, enabled: Boolean(raw.trim()) }
    : object(raw)
  if (!src) {
    return { enabled: false, horizon: 'shortTerm', text: '' }
  }
  const horizon = PLOT_COMPASS_HORIZONS.includes(src.horizon) ? src.horizon : 'shortTerm'
  const text = cleanText(src.text, { ...options, maxLength: MAX_GOAL_TEXT_LENGTH })
  const enabled = text ? (typeof src.enabled === 'boolean' ? src.enabled : true) : false
  return { enabled, horizon, text }
}

export function activePlotCompassGoal(compassRaw) {
  const src = object(compassRaw)
  const goal = src && src.version === 1 && object(src.goal)
    ? normalizePlotCompassGoal(src.goal)
    : readPlotCompass(compassRaw).goal
  return goal?.enabled && goal?.text ? goal : null
}

export function emptyBrainstormSuggestions() {
  return { items: [], contextKey: '', updatedAt: 0 }
}

export function normalizeBrainstormSuggestions(rawItems, options = {}) {
  const list = Array.isArray(rawItems)
    ? rawItems
    : (Array.isArray(rawItems?.suggestions) ? rawItems.suggestions
      : (Array.isArray(rawItems?.items) ? rawItems.items : []))
  const out = []
  const seenLabels = new Set()
  const seenTexts = new Set()
  for (const raw of list) {
    if (out.length >= MAX_BRAINSTORM_SUGGESTIONS) break
    let label = ''
    let text = ''
    if (typeof raw === 'string') {
      text = cleanText(raw, { ...options, maxLength: 200 })
      label = text.length > 16 ? text.slice(0, 15).trim() + '…' : text
    } else {
      const item = object(raw)
      if (!item) continue
      label = cleanText(item.label || item.title || item.short || '', { ...options, maxLength: 28 })
      text = cleanText(item.text || item.prompt || item.message || item.content || '', { ...options, maxLength: 200 })
      if (!label && text) {
        label = text.length > 16 ? text.slice(0, 15).trim() + '…' : text
      }
      if (!text && label) {
        text = label
      }
    }
    if (!label || !text) continue
    const labelKey = label.toLowerCase()
    const textKey = text.toLowerCase()
    if (seenLabels.has(labelKey) || seenTexts.has(textKey)) continue
    seenLabels.add(labelKey)
    seenTexts.add(textKey)
    out.push({ label, text })
  }
  return out
}

export function normalizeBrainstormSuggestionsState(raw, options = {}) {
  const src = object(raw)
  if (!src) return emptyBrainstormSuggestions()
  const items = normalizeBrainstormSuggestions(src.items ?? src.suggestions, options)
  const contextKey = str(src.contextKey).trim().slice(0, 260)
  const updatedAt = Math.max(0, Number(src.updatedAt) || 0)
  return {
    items,
    contextKey: items.length > 0 ? contextKey : '',
    updatedAt: items.length > 0 ? updatedAt : 0
  }
}

export function emptyPlotCompass() {
  return {
    version: 1,
    updatedAt: 0,
    basedOnTurn: 0,
    lastCheckedTurn: 0,
    stalledTurns: 0,
    autoUpdateInterval: 0,
    maxRoutes: PLOT_COMPASS_DEFAULT_MAX_ROUTES,
    strength: 'guided',
    pace: 'natural',
    blindBox: false,
    attachPreset: 'off',
    customDirective: '',
    goal: { enabled: false, horizon: 'shortTerm', text: '' },
    novelRef: emptyNovelRef(),
    playArchetypes: [],
    customArchetypes: [],
    situationDigest: '',
    shortTerm: [],
    midTerm: [],
    longTerm: [],
    pinned: { shortTerm: null, midTerm: null, longTerm: null },
    archived: [],
    chatHistory: [],
    brainstormSuggestions: emptyBrainstormSuggestions()
  }
}

function normalizeCompassChatEntry(raw, index = 0) {
  const row = object(raw)
  if (!row) return null
  const role = row.role === 'assistant' ? 'assistant' : (row.role === 'user' ? 'user' : '')
  if (!role) return null
  const text = decodeLiteralUnicodeEscapes(str(row.text)).trim()
  if (!text) return null
  const maxLength = role === 'assistant' ? 3200 : 800
  const scopeApplied = PLOT_COMPASS_SCOPES.includes(row.scopeApplied) ? row.scopeApplied : ''
  return {
    id: str(row.id).trim() || `compass-msg-${index + 1}`,
    role,
    text: text.length > maxLength ? text.slice(0, maxLength).trim() : text,
    ...(scopeApplied ? { scopeApplied } : {}),
    turn: Math.max(0, Number(row.turn) || 0),
    createdAt: Math.max(0, Number(row.createdAt) || 0)
  }
}

export function readPlotCompass(value) {
  const src = object(value)
  if (!src || src.version !== 1) return emptyPlotCompass()
  const maxRoutes = normalizePlotCompassMaxRoutes(src.maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  const shortTerm = (Array.isArray(src.shortTerm) ? src.shortTerm : []).map((item, i) => normalizeShortRoute(item, i)).filter(Boolean).slice(0, maxRoutes)
  const midTerm = (Array.isArray(src.midTerm) ? src.midTerm : []).map((item, i) => normalizeMidRoute(item, i)).filter(Boolean).slice(0, maxRoutes)
  const longTerm = (Array.isArray(src.longTerm) ? src.longTerm : []).map((item, i) => normalizeLongRoute(item, i)).filter(Boolean).slice(0, maxRoutes)
  const rawPinned = object(src.pinned) || {}
  const resolvePin = (list, id) => {
    const target = str(id).trim()
    return target && list.some(item => item.id === target) ? target : null
  }
  const archived = (Array.isArray(src.archived) ? src.archived : [])
    .map(entry => {
      const row = object(entry)
      if (!row) return null
      const title = cleanText(row.title, { maxLength: 40 })
      const reason = cleanText(row.reason, { maxLength: 140 })
      if (!title && !reason) return null
      return {
        horizon: PLOT_COMPASS_HORIZONS.includes(row.horizon) ? row.horizon : 'shortTerm',
        title: title || '旧路线',
        reason,
        turn: Math.max(0, Number(row.turn) || 0)
      }
    })
    .filter(Boolean)
    .slice(-MAX_ARCHIVED)
  const chatHistory = (Array.isArray(src.chatHistory) ? src.chatHistory : [])
    .map((entry, idx) => normalizeCompassChatEntry(entry, idx))
    .filter(Boolean)
    .slice(-MAX_COMPASS_CHAT_MESSAGES)
  const basedOnTurn = Math.max(0, Number(src.basedOnTurn) || 0)
  const pinnedShort = resolvePin(shortTerm, rawPinned.shortTerm)
  return {
    version: 1,
    updatedAt: Math.max(0, Number(src.updatedAt) || 0),
    basedOnTurn,
    lastCheckedTurn: Math.max(basedOnTurn, Number(src.lastCheckedTurn) || 0),
    stalledTurns: pinnedShort ? Math.max(0, Math.min(99, Math.trunc(Number(src.stalledTurns) || 0))) : 0,
    autoUpdateInterval: normalizePlotCompassAutoUpdateInterval(src.autoUpdateInterval) ?? 0,
    maxRoutes,
    strength: normalizePlotCompassStrength(src.strength),
    pace: normalizePlotCompassPace(src.pace),
    blindBox: src.blindBox === true,
    attachPreset: normalizePlotCompassAttachPreset(src.attachPreset) || 'off',
    customDirective: cleanText(src.customDirective, { maxLength: MAX_CUSTOM_DIRECTIVE_LENGTH }),
    goal: normalizePlotCompassGoal(src.goal),
    novelRef: normalizeNovelRef(src.novelRef),
    playArchetypes: normalizeArchetypeList(src.playArchetypes),
    customArchetypes: normalizeArchetypeList(src.customArchetypes),
    situationDigest: cleanText(src.situationDigest, { maxLength: 240 }),
    shortTerm,
    midTerm,
    longTerm,
    pinned: {
      shortTerm: pinnedShort,
      midTerm: resolvePin(midTerm, rawPinned.midTerm),
      longTerm: resolvePin(longTerm, rawPinned.longTerm)
    },
    archived,
    chatHistory,
    brainstormSuggestions: normalizeBrainstormSuggestionsState(src.brainstormSuggestions)
  }
}

function parseJsonLenient(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  let source = str(raw).trim()
  if (!source) return {}
  if (source.startsWith('```')) {
    const nl = source.indexOf('\n')
    if (nl >= 0) source = source.slice(nl + 1)
    if (source.endsWith('```')) source = source.slice(0, -3)
    source = source.trim()
  }
  try {
    const parsed = JSON.parse(source)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(source.slice(start, end + 1))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {}
  }
  return {}
}

// 中期里程碑：一句有戏感的篇章级转折。
const STEP_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    text: {
      type: 'string',
      minLength: 1,
      description: '12-26字的篇章转折短语（写活核心戏眼、关系翻盘或局面爆点，严禁写成空洞公文或说教总结，也不写死单一微操动作）'
    },
    done: { type: 'boolean' }
  },
  required: ['text']
})

// 今期节拍：一轮演不完的推进阶段，带预计轮数、现场拉扯/变数与达成标志。
const SHORT_STAGE_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    text: {
      type: 'string',
      minLength: 1,
      description: '12-30字的阶段戏眼：本阶段要演出的关系拉扯、情绪爆点、打脸翻盘或局面转折（具体鲜活、让人想点开看，严禁写成“理性沟通/化解心结”类说教公文，也不锁死单个肢体动作）'
    },
    turns: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_STAGE_TURNS,
      description: '本阶段预计占用的正文轮数（1-3），同一路线各阶段相加约 2-5 轮。干净利落的反转/打脸/爆点用 1；撩拨拉扯、闹剧升级、试探交锋、追逐或越界升温用 2-3'
    },
    friction: {
      type: 'string',
      minLength: 1,
      description: '15-45字的现场变数或拉扯点：让本阶段一轮演不完、更有戏看或更上头的活因素（如对方嘴硬心软的反撩、醋意上头、差点被熟人撞破、离谱乌龙越描越黑、对手自作聪明挖坑、信息差或倒计时；须贴合本局真实基调，严禁为显得深刻硬塞苦情代价或说教挫折）'
    },
    doneWhen: {
      type: 'string',
      minLength: 1,
      description: '12-35字的达成标志：正文出现什么可验证的结果才算本阶段完成（用于自动打勾；阶段开始、尝试或口头承诺都不算）'
    },
    done: { type: 'boolean' }
  },
  required: ['text', 'turns', 'friction', 'doneWhen']
})

export function buildPlotCompassSubmitTool(maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES, { includeNovelCursorUpdate = false } = {}) {
  const limit = normalizePlotCompassMaxRoutes(maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  const minItems = Math.min(2, limit)
  const countDesc = limit === 1 ? '1 条' : (limit === 2 ? '2 条' : `最多 ${limit} 条（建议 ${Math.max(2, limit - 1)}-${limit} 条）`)
  const novelTechProp = {
    type: 'string',
    description: '可选：若本路线化用了参考小说骨架，用10-35字简述借用的叙事手法或冲突结构（不含剧透与原著专有名词）'
  }
  const cursorProp = includeNovelCursorUpdate
    ? {
        novelCursorUpdate: {
          type: 'object',
          additionalProperties: false,
          description: '仅在顺轨改编模式（track_arc）需要推进、跳过或重新嫁接小说游标时填写',
          properties: {
            nextCursorUnit: { type: 'integer', minimum: 0, description: '更新后的当前游标单元下标（0-based）' },
            markAdaptedUnits: { type: 'array', items: { type: 'integer', minimum: 0 }, description: '本轮起已演完或正在消化的单元下标列表' },
            markSkippedUnits: { type: 'array', items: { type: 'integer', minimum: 0 }, description: '因玩家偏离而跳过的单元下标列表' },
            graftNote: { type: 'string', description: '15-80字简述本次游标推进或偏离嫁接理由' }
          }
        }
      }
    : {}
  return Object.freeze({
    name: PLOT_COMPASS_SUBMIT_TOOL_NAME,
    description: '提交今期（2-5轮）、中期（5-20轮）、长期（20+轮）的多路线剧情灵感规划。必须贴合当前人物卡与正文的真实基调、尺度、幽默感或爽点，给出情绪体验与玩法口味反差鲜明、让人手痒想玩的分支；严禁说教、心理辅导腔、强行三观升华或“冷静观察/理性协商”类无聊凑数。若上下文包含 <player_goal> 目标导向，整棵剧情树的所有分支路线必须殊途同归导向达成玩家设定的目标结果。',
    parameters: Object.freeze({
      type: 'object',
      additionalProperties: false,
      properties: {
        playArchetypes: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          items: { type: 'string', minLength: 1 },
          description: '识别出的 1-3 个贴合本局真实气质的游玩母题（如：情感拉扯、修罗场、搞笑整活、爽文打脸、恶役乐子、越界失控、悬疑暗算、副本探索、经营养成、高自由沙盒）'
        },
        situationDigest: {
          type: 'string',
          minLength: 1,
          description: '一句话点出当前最有意思的张力焦点、微妙局势或待引爆的看点（不超过120字，不说教）'
        },
        shortTerm: {
          type: 'array',
          minItems,
          maxItems: limit,
          description: `今期规划（未来 2-5 轮）：${countDesc}情绪口味与玩法切口反差鲜明的近期路线（每条都要有让人想点开玩的鲜活戏眼，禁“冷静观察/理性沟通”凑数；每条由 2-3 个多轮推进阶段组成，阶段轮数相加约 2-5 轮）`,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              tag: { type: 'string', minLength: 1, description: '2-6字有戏感的路线短签（将直接作为下一轮候选项角标，如：贴脸开大、顺水推舟、拱火吃瓜、反客为主、抓包修罗、将错就错）' },
              title: { type: 'string', minLength: 1, description: '让人一看就想点的鲜活路线标题（忌公文/说教腔）' },
              direction: { type: 'string', description: '路线趣味/戏剧口味（如：直球上头、缺德拱火、尴尬修罗、爽快反杀、顺手薅羊毛）' },
              summary: { type: 'string', minLength: 1, description: '一句话写活这条线的核心看点、反差或爽点（拒绝干巴巴的公文概括，也不锁死逐动作微操）' },
              causalBasis: { type: 'string', description: '现场引火点（一句话说明眼前哪句话、哪点私心或哪件东西让这出戏顺理成章开演，禁止无铺垫瞬移，也不要写成学术论证）' },
              sceneTrigger: { type: 'string', description: '备选破冰参考（12-35字）：仅当玩家被动空转时可供借用的一句鲜活引子或人物反应，不限制临场发挥' },
              beats: { type: 'array', minItems: 1, maxItems: 3, description: '2-3 个多轮推进阶段：每个阶段是一轮演不完的拉扯、升级或交锋周期，不是单个动作清单', items: SHORT_STAGE_SCHEMA },
              novelTechnique: novelTechProp,
              sourceHook: { type: 'string', description: '灵感来源标签（如：伏笔回收、世界书暗线、数值临界、原著主线、IF偏离、小说化用、顺轨改编）' }
            },
            required: ['tag', 'title', 'summary', 'beats']
          }
        },
        midTerm: {
          type: 'array',
          minItems,
          maxItems: limit,
          description: `中期规划（未来 5-20 轮）：${countDesc}风格反差鲜明的平行篇章弧（大胆升级、意外歪楼、欲望/乐子驱动支线或世界书暗线）`,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              tag: { type: 'string', minLength: 1 },
              title: { type: 'string', minLength: 1 },
              direction: { type: 'string' },
              summary: { type: 'string', minLength: 1 },
              causalBasis: { type: 'string', description: '触发这个篇章的眼前秘密、人物私欲、执念或局势引子' },
              entryHook: { type: 'string', description: '开放式入线诱因（15-38字）：戳哪根软肋、顺哪条好奇心或借哪场意外就能自然拐进这个篇章' },
              milestones: { type: 'array', minItems: 1, maxItems: 4, items: STEP_ITEM_SCHEMA },
              stakes: { type: 'string', description: '看点回报与可能失控/翻车惹出的乐子或代价（贴合本局基调，不强塞苦情说教）' },
              diegeticOmen: { type: 'string', description: '无剧透的世界内自然细节或风声（贴合本局世界观，如未读消息、偷听到的八卦、反常眼神、奇怪传闻，供正文自然透出）' },
              novelTechnique: novelTechProp,
              sourceHook: { type: 'string' }
            },
            required: ['tag', 'title', 'summary', 'milestones']
          }
        },
        longTerm: {
          type: 'array',
          minItems,
          maxItems: limit,
          description: `长期规划（20+ 轮至远期）：${countDesc}反差鲜明的远期走向或新常态蓝图（日常/恋爱/喜剧/沙盒卡写令人上头的关系蜕变或疯狂新日常，切忌强行拔高成拯救世界或悲情说教史诗）`,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              tag: { type: 'string', minLength: 1 },
              title: { type: 'string', minLength: 1 },
              tone: { type: 'string', description: '远期口味基调（贴合本局题材，如：全员修罗、共犯失控、爽快掀桌、鸡飞狗跳、暗中操盘、另立新规）' },
              vision: { type: 'string', minLength: 1, description: '有吸引力的远期关系格局、疯批新常态或世界终局假想（严禁说教升华）' },
              prerequisites: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', minLength: 1 } },
              toneGuidance: { type: 'string', description: '无剧透的前台氛围与戏感提示（仅供正文把握暗流气质，不暴露结局、不写说教口号）' },
              diegeticOmen: { type: 'string', description: '无剧透的远期征象或细微世界回响（贴合本局世界观），不提前剧透结局' },
              novelTechnique: novelTechProp,
              sourceHook: { type: 'string' }
            },
            required: ['tag', 'title', 'vision']
          }
        },
        divergedNote: {
          type: 'string',
          description: '若此前点亮的路线因玩家实际行动已偏离分流，简述分流原因（无则留空）'
        },
        ...cursorProp
      },
      required: ['playArchetypes', 'situationDigest', 'shortTerm', 'midTerm', 'longTerm']
    })
  })
}

export const PLOT_COMPASS_SUBMIT_TOOL = buildPlotCompassSubmitTool(PLOT_COMPASS_DEFAULT_MAX_ROUTES)

export function buildPlotCompassChatSubmitTool(maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES, options = {}) {
  const baseTool = buildPlotCompassSubmitTool(maxRoutes, options)
  return Object.freeze({
    name: PLOT_COMPASS_SUBMIT_TOOL_NAME,
    description: '仅当玩家明确要求生成、修改、重推或替换剧情路线时调用此工具；支持通过 targetScope 指定只刷新某一个时间层级（如 shortTerm / midTerm / longTerm）或 all。',
    parameters: Object.freeze({
      type: 'object',
      additionalProperties: false,
      properties: {
        targetScope: {
          type: 'string',
          enum: ['shortTerm', 'midTerm', 'longTerm', 'all'],
          description: '本次要更新的时间层级。只改动某一层时选对应层级，未选中的层级会完整保留玩家已有路线。'
        },
        ...baseTool.parameters.properties
      },
      required: ['targetScope']
    })
  })
}

export const PLOT_COMPASS_CHAT_SUBMIT_TOOL = buildPlotCompassChatSubmitTool(PLOT_COMPASS_DEFAULT_MAX_ROUTES)

export function parsePlotCompassSubmission(rawArgs, { scope = 'all', card, chat, playerName, maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES } = {}) {
  const payload = parseJsonLenient(rawArgs)
  const opts = { card, chat, playerName }
  const limit = normalizePlotCompassMaxRoutes(maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  const minRequired = Math.min(2, limit)
  const requestedTarget = PLOT_COMPASS_SCOPES.includes(payload.targetScope) ? payload.targetScope : ''
  const effectiveScope = scope === 'chat'
    ? (requestedTarget || 'all')
    : (PLOT_COMPASS_SCOPES.includes(scope) ? scope : 'all')

  const shortTerm = (Array.isArray(payload.shortTerm) ? payload.shortTerm : [])
    .map((item, index) => normalizeShortRoute(item, index, opts))
    .filter(Boolean)
    .slice(0, limit)
  const midTerm = (Array.isArray(payload.midTerm) ? payload.midTerm : [])
    .map((item, index) => normalizeMidRoute(item, index, opts))
    .filter(Boolean)
    .slice(0, limit)
  const longTerm = (Array.isArray(payload.longTerm) ? payload.longTerm : [])
    .map((item, index) => normalizeLongRoute(item, index, opts))
    .filter(Boolean)
    .slice(0, limit)

  if ((effectiveScope === 'all' || effectiveScope === 'shortTerm') && shortTerm.length < minRequired) {
    throw new Error(`今期规划（shortTerm）至少需要提供 ${minRequired} 条不同方向的路线`)
  }
  if ((effectiveScope === 'all' || effectiveScope === 'midTerm') && midTerm.length < minRequired) {
    throw new Error(`中期规划（midTerm）至少需要提供 ${minRequired} 条不同方向的篇章路线`)
  }
  if ((effectiveScope === 'all' || effectiveScope === 'longTerm') && longTerm.length < minRequired) {
    throw new Error(`长期规划（longTerm）至少需要提供 ${minRequired} 条不同方向的终局蓝图`)
  }

  return {
    targetScope: effectiveScope,
    playArchetypes: normalizeArchetypeList(payload.playArchetypes, opts),
    situationDigest: cleanText(payload.situationDigest, { ...opts, maxLength: 240 }),
    shortTerm,
    midTerm,
    longTerm,
    divergedNote: cleanText(payload.divergedNote, { ...opts, maxLength: 140 }),
    novelCursorUpdate: object(payload.novelCursorUpdate) || null
  }
}

export function mergePlotCompassUpdate(previousRaw, submitted, { scope = 'all', turn = 0, now = Date.now(), fresh = false, novelTotalUnits = 0 } = {}) {
  const prev = readPlotCompass(previousRaw)
  const next = copy(prev)
  next.updatedAt = now
  next.basedOnTurn = Math.max(0, Number(turn) || 0)
  next.lastCheckedTurn = Math.max(next.basedOnTurn, Number(prev.lastCheckedTurn) || 0)
  // 全新生成：旧路线整体作废，点亮标记一并清空（不做 id/标题匹配，也不写入 archived）。
  if (fresh) {
    next.pinned = { shortTerm: null, midTerm: null, longTerm: null }
    next.stalledTurns = 0
  }
  if (submitted.situationDigest) next.situationDigest = submitted.situationDigest
  if (submitted.playArchetypes?.length) {
    const merged = [...prev.customArchetypes]
    for (const tag of submitted.playArchetypes) {
      if (merged.length >= MAX_ARCHETYPES) break
      if (!merged.some(existing => existing.toLowerCase() === tag.toLowerCase())) merged.push(tag)
    }
    next.playArchetypes = merged
  } else if (prev.customArchetypes.length && !next.playArchetypes.length) {
    next.playArchetypes = [...prev.customArchetypes]
  }

  const updateHorizon = horizon => {
    const rawIncoming = submitted[horizon]
    if (!Array.isArray(rawIncoming) || rawIncoming.length === 0) return
    const incoming = rawIncoming.slice(0, next.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES)
    const prevPinnedId = fresh ? null : prev.pinned[horizon]
    const prevPinnedRoute = prevPinnedId ? prev[horizon].find(item => item.id === prevPinnedId) : null
    next[horizon] = incoming
    if (prevPinnedId) {
      // 优先按保留 id 匹配；若模型重生成了 id，则按同标签或同标题对齐。
      const matched = incoming.find(item => item.id === prevPinnedId) ||
        (prevPinnedRoute && incoming.find(item => item.title === prevPinnedRoute.title || item.tag === prevPinnedRoute.tag))
      if (matched) {
        next.pinned[horizon] = matched.id
        if (horizon === 'shortTerm') {
          const prevNextBeat = (prevPinnedRoute?.beats || []).find(step => !step.done)?.text || ''
          const newNextBeat = (matched.beats || []).find(step => !step.done)?.text || ''
          if (prevNextBeat !== newNextBeat) next.stalledTurns = 0
        }
      } else {
        next.pinned[horizon] = null
        if (horizon === 'shortTerm') next.stalledTurns = 0
        if (prevPinnedRoute && submitted.divergedNote) {
          next.archived = [...next.archived, {
            horizon,
            title: prevPinnedRoute.title,
            reason: submitted.divergedNote,
            turn: next.basedOnTurn
          }].slice(-MAX_ARCHIVED)
        }
      }
    }
  }

  if (scope === 'all') {
    updateHorizon('shortTerm')
    updateHorizon('midTerm')
    updateHorizon('longTerm')
  } else if (PLOT_COMPASS_HORIZONS.includes(scope)) {
    updateHorizon(scope)
  }

  if (submitted.novelCursorUpdate && next.novelRef?.enabled && next.novelRef?.mode === 'track_arc') {
    next.novelRef = applyNovelCursorUpdate(next.novelRef, submitted.novelCursorUpdate, novelTotalUnits)
  }

  return readPlotCompass(next)
}

export function applyPlotCompassPin(previousRaw, { horizon, routeId, now = Date.now() } = {}) {
  if (!PLOT_COMPASS_HORIZONS.includes(horizon)) throw new Error('无效的规划层级：' + str(horizon))
  const next = readPlotCompass(previousRaw)
  const target = str(routeId).trim()
  if (!target) {
    next.pinned[horizon] = null
  } else {
    if (!next[horizon].some(item => item.id === target)) throw new Error('未找到对应的剧情路线，请刷新面板后重试')
    next.pinned[horizon] = next.pinned[horizon] === target ? null : target
  }
  if (horizon === 'shortTerm') next.stalledTurns = 0
  next.updatedAt = now
  return next
}

export function setPlotCompassPin(previousRaw, { horizon, routeId, now = Date.now() } = {}) {
  if (!PLOT_COMPASS_HORIZONS.includes(horizon)) throw new Error('无效的规划层级：' + str(horizon))
  const next = readPlotCompass(previousRaw)
  const target = str(routeId).trim()
  const prevShort = next.pinned.shortTerm
  if (!target) next.pinned[horizon] = null
  else if (next[horizon].some(item => item.id === target)) next.pinned[horizon] = target
  if (horizon === 'shortTerm' && next.pinned.shortTerm !== prevShort) next.stalledTurns = 0
  next.updatedAt = now
  return next
}

export function applyPlotCompassStepToggle(previousRaw, { horizon, routeId, stepIndex, now = Date.now() } = {}) {
  if (!['shortTerm', 'midTerm'].includes(horizon)) throw new Error('只有今期和中期路线包含可勾选节点')
  const next = readPlotCompass(previousRaw)
  const route = next[horizon].find(item => item.id === str(routeId))
  if (!route) throw new Error('未找到对应的剧情路线')
  const listKey = horizon === 'shortTerm' ? 'beats' : 'milestones'
  const steps = Array.isArray(route[listKey]) ? route[listKey] : []
  const idx = Number(stepIndex)
  if (!Number.isInteger(idx) || idx < 0 || idx >= steps.length) throw new Error('节点序号无效')
  steps[idx] = { ...steps[idx], done: !steps[idx].done }
  if (horizon === 'shortTerm' && next.pinned.shortTerm === route.id) next.stalledTurns = 0
  next.updatedAt = now
  return next
}

export function applyPlotCompassCustomArchetypes(previousRaw, archetypes, { now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const cleaned = normalizeArchetypeList(archetypes)
  next.customArchetypes = cleaned
  const merged = [...cleaned]
  for (const existing of next.playArchetypes) {
    if (merged.length >= MAX_ARCHETYPES) break
    if (!merged.some(item => item.toLowerCase() === existing.toLowerCase())) merged.push(existing)
  }
  next.playArchetypes = merged
  next.updatedAt = now
  return next
}

/**
 * 设置或更新剧情罗盘的目标导向配置（目标结果文本、短期/中期/长期跨度、启停状态）。
 */
export function applyPlotCompassGoal(previousRaw, { text, horizon, enabled, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevGoal = next.goal || { enabled: false, horizon: 'shortTerm', text: '' }
  let nextHorizon = prevGoal.horizon
  if (horizon !== undefined) {
    if (!PLOT_COMPASS_HORIZONS.includes(horizon)) {
      throw new Error('无效的目标跨度选项：' + str(horizon))
    }
    nextHorizon = horizon
  }
  const nextText = text !== undefined
    ? cleanText(text, { maxLength: MAX_GOAL_TEXT_LENGTH })
    : prevGoal.text
  let nextEnabled
  if (!nextText) {
    if (enabled === true) throw new Error('请先输入目标内容后再开启目标导向')
    nextEnabled = false
  } else if (enabled !== undefined) {
    nextEnabled = Boolean(enabled)
  } else if (text !== undefined) {
    nextEnabled = true
  } else {
    nextEnabled = prevGoal.enabled
  }
  next.goal = {
    enabled: nextEnabled,
    horizon: nextHorizon,
    text: nextText
  }
  next.updatedAt = now
  return next
}

/**
 * 更新剧情罗盘的控制偏好（约束力度、推进节奏、盲盒防剧透开关、附加预设、玩家自定义微调引导、定时自动更新间隔、每层规划条目上限、可选目标导向）。
 */
export function applyPlotCompassPreferences(previousRaw, { strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal, now = Date.now() } = {}) {
  let next = readPlotCompass(previousRaw)
  if (strength !== undefined) {
    if (!PLOT_COMPASS_STRENGTHS.includes(strength)) throw new Error('无效的约束力度选项：' + str(strength))
    next.strength = strength
  }
  if (pace !== undefined) {
    if (!PLOT_COMPASS_PACES.includes(pace)) throw new Error('无效的推进节奏选项：' + str(pace))
    next.pace = pace
  }
  if (blindBox !== undefined) {
    next.blindBox = Boolean(blindBox)
  }
  if (attachPreset !== undefined) {
    const normalizedPreset = normalizePlotCompassAttachPreset(attachPreset)
    if (!normalizedPreset) throw new Error('无效的附加预设配置')
    next.attachPreset = normalizedPreset
  }
  if (customDirective !== undefined) {
    next.customDirective = cleanText(customDirective, { maxLength: MAX_CUSTOM_DIRECTIVE_LENGTH })
  }
  if (autoUpdateInterval !== undefined) {
    if (typeof autoUpdateInterval === 'boolean' || autoUpdateInterval === null || (typeof autoUpdateInterval === 'string' && !autoUpdateInterval.trim())) {
      throw new Error(`自动更新间隔须为 0–${PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL} 的整数（0 表示关闭）`)
    }
    const parsed = Number(autoUpdateInterval)
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL) {
      throw new Error(`自动更新间隔须为 0–${PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL} 的整数（0 表示关闭）`)
    }
    next.autoUpdateInterval = parsed
  }
  if (maxRoutes !== undefined) {
    if (typeof maxRoutes === 'boolean' || maxRoutes === null || (typeof maxRoutes === 'string' && !maxRoutes.trim())) {
      throw new Error(`剧情规划条目上限须为 ${PLOT_COMPASS_MIN_MAX_ROUTES}–${PLOT_COMPASS_MAX_MAX_ROUTES} 的整数`)
    }
    const parsed = Number(maxRoutes)
    if (!Number.isSafeInteger(parsed) || parsed < PLOT_COMPASS_MIN_MAX_ROUTES || parsed > PLOT_COMPASS_MAX_MAX_ROUTES) {
      throw new Error(`剧情规划条目上限须为 ${PLOT_COMPASS_MIN_MAX_ROUTES}–${PLOT_COMPASS_MAX_MAX_ROUTES} 的整数`)
    }
    next.maxRoutes = parsed
    next = readPlotCompass(next)
  }
  if (goal !== undefined) {
    const goalPatch = typeof goal === 'string' ? { text: goal } : (object(goal) || { text: '', enabled: false })
    next = applyPlotCompassGoal(next, { ...goalPatch, now })
  }
  next.updatedAt = now
  return next
}

/**
 * 更新本局剧情罗盘的小说参考绑定配置（启用状态、全局骨架 ID、结构化用/顺轨改编模式、参考比重与顺轨游标）。
 */
export function applyPlotCompassNovelRef(previousRaw, patch = {}, { totalUnits = 0, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevRef = next.novelRef || emptyNovelRef()
  const src = object(patch) || {}

  let mode = prevRef.mode
  if (src.mode !== undefined) {
    if (!NOVEL_REF_MODES.includes(src.mode)) throw new Error('无效的小说参考模式：' + str(src.mode))
    mode = src.mode
  }

  let weight = prevRef.weight
  if (src.weight !== undefined) {
    if (!NOVEL_REF_WEIGHTS.includes(src.weight)) throw new Error('无效的小说参考比重：' + str(src.weight))
    weight = src.weight
  }

  const blueprintId = src.blueprintId !== undefined
    ? cleanText(src.blueprintId, { maxLength: 64 })
    : prevRef.blueprintId
  const switchedBook = src.blueprintId !== undefined && blueprintId !== prevRef.blueprintId
  const shouldReset = switchedBook || src.resetProgress === true

  let cursorUnit = shouldReset ? 0 : prevRef.cursorUnit
  let adaptedUnits = shouldReset ? [] : [...prevRef.adaptedUnits]
  let skippedUnits = shouldReset ? [] : [...prevRef.skippedUnits]
  let graftNote = shouldReset ? '' : prevRef.graftNote

  if (src.cursorUnit !== undefined) {
    if (typeof src.cursorUnit === 'boolean' || src.cursorUnit === null || (typeof src.cursorUnit === 'string' && !src.cursorUnit.trim())) {
      throw new Error('参考游标单元序号须为非负整数')
    }
    const parsed = Number(src.cursorUnit)
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new Error('参考游标单元序号须为非负整数')
    }
    cursorUnit = parsed
  }

  if (totalUnits > 0) {
    cursorUnit = Math.max(0, Math.min(totalUnits - 1, cursorUnit))
  }

  let enabled
  if (!blueprintId) {
    if (src.enabled === true) throw new Error('请先从全局骨架库选择一本参考小说后再开启')
    enabled = false
  } else if (src.enabled !== undefined) {
    enabled = Boolean(src.enabled)
  } else {
    enabled = prevRef.enabled
  }

  next.novelRef = normalizeNovelRef({
    enabled,
    blueprintId,
    mode,
    weight,
    cursorUnit,
    adaptedUnits,
    skippedUnits,
    graftNote
  })
  next.updatedAt = now
  return next
}

/**
 * 向剧情罗盘的脑暴聊天记录追加一条对话消息（保留最近 16 条）。
 */
export function appendPlotCompassChat(previousRaw, entry = {}, { now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const normalized = normalizeCompassChatEntry({
    ...entry,
    id: entry.id || `compass-msg-${randomUUID().slice(0, 8)}`,
    createdAt: entry.createdAt ?? now
  }, next.chatHistory.length)
  if (!normalized) return next
  next.chatHistory = [...next.chatHistory, normalized].slice(-MAX_COMPASS_CHAT_MESSAGES)
  next.updatedAt = now
  return next
}

/**
 * 清空剧情罗盘脑暴聊天历史（同时清空已缓存的实时预测建议）。
 */
export function clearPlotCompassChat(previousRaw, { now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  next.chatHistory = []
  next.brainstormSuggestions = emptyBrainstormSuggestions()
  next.updatedAt = now
  return next
}

/**
 * 计算脑暴实时预测建议的上下文指纹，用于判断已缓存建议是否仍与当前回合、对话、聚焦路线及目标一致。
 */
export function buildBrainstormSuggestionContextKey(compassRaw, { latestTurn = 0, focusedRoute = null } = {}) {
  const compass = readPlotCompass(compassRaw)
  const turn = Math.max(0, Number(latestTurn) || 0, Number(compass.basedOnTurn) || 0)
  const lastMsg = compass.chatHistory.length > 0 ? compass.chatHistory[compass.chatHistory.length - 1] : null
  const lastMsgId = lastMsg ? str(lastMsg.id) : ''
  const focusHorizon = PLOT_COMPASS_HORIZONS.includes(focusedRoute?.horizon) ? focusedRoute.horizon : ''
  const focusRouteId = focusHorizon ? str(focusedRoute?.routeId).trim() : ''
  const focusKey = focusHorizon && focusRouteId ? `${focusHorizon}:${focusRouteId}` : ''
  const goal = activePlotCompassGoal(compass)
  const goalKey = goal ? `${goal.horizon}:${goal.text.slice(0, 32)}` : ''
  const pinnedKey = `${compass.pinned.shortTerm || ''},${compass.pinned.midTerm || ''},${compass.pinned.longTerm || ''}`
  const digestKey = str(compass.situationDigest).slice(0, 32)
  return `t:${turn}|m:${lastMsgId}|f:${focusKey}|g:${goalKey}|p:${pinnedKey}|d:${digestKey}`
}

export function activePlotCompassRoutes(compassRaw) {
  const compass = readPlotCompass(compassRaw)
  const pick = horizon => compass.pinned[horizon]
    ? compass[horizon].find(item => item.id === compass.pinned[horizon]) || null
    : null
  return {
    compass,
    shortTerm: pick('shortTerm'),
    midTerm: pick('midTerm'),
    longTerm: pick('longTerm')
  }
}

export function isPlotCompassEnabled(source) {
  if (!source || typeof source !== 'object') return false
  if (typeof source.enabled === 'boolean') return source.enabled
  return source?.backgroundTasks?.plotCompass === true
}

/**
 * 仅从当前已点亮的剧情罗盘路线中提取纯剧情语义片段用于世界书关键词扫描，
 * 不含任何系统引导语，防止指令词误触绿灯条目。
 */
export function plotCompassWorldbookScanText(source) {
  if (!source) return ''
  const compassRaw = source.compass ?? source.plotCompass ?? source
  if (Object.hasOwn(source, 'enabled') || Object.hasOwn(source, 'backgroundTasks')) {
    if (!isPlotCompassEnabled(source)) return ''
  }
  if (source.mode && !['story', 'script'].includes(source.mode)) return ''
  const { compass, shortTerm, midTerm, longTerm } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  if (!shortTerm && !midTerm && !longTerm && !compass.customDirective && !activeGoal) return ''
  const snippets = []
  if (activeGoal?.text) snippets.push(activeGoal.text)
  if (longTerm) {
    if (longTerm.title) snippets.push(longTerm.title)
    if (longTerm.tone) snippets.push(longTerm.tone)
    if (longTerm.diegeticOmen) snippets.push(longTerm.diegeticOmen)
  }
  if (midTerm) {
    if (midTerm.title) snippets.push(midTerm.title)
    if (midTerm.summary) snippets.push(midTerm.summary)
    if (midTerm.entryHook) snippets.push(midTerm.entryHook)
    if (midTerm.diegeticOmen) snippets.push(midTerm.diegeticOmen)
    const nextMilestone = (midTerm.milestones || []).find(step => !step.done)?.text
    if (nextMilestone) snippets.push(nextMilestone)
  }
  if (shortTerm) {
    if (shortTerm.title) snippets.push(shortTerm.title)
    if (shortTerm.summary) snippets.push(shortTerm.summary)
    if (shortTerm.sceneTrigger) snippets.push(shortTerm.sceneTrigger)
    const stage = (shortTerm.beats || []).find(step => !step.done)
    if (stage?.text) snippets.push(stage.text)
    if (stage?.friction) snippets.push(stage.friction)
  }
  if (compass.customDirective) snippets.push(compass.customDirective)
  return snippets.join('\n')
}

function isNativeFallbackWorldbookEntry(entry = {}) {
  const body = str(entry.content)
  const comment = str(entry.comment || entry.title)
  if (/^@@/m.test(body) || /\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT/.test(body + '\n' + comment)) return true
  if (/<%|%>/.test(body) || /<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b/i.test(body)) return true
  if (/\[(?:initvar|initialvariables|mvu[_ -](?!plot\]))/i.test(comment)) return true
  if (entry.constant === true && /\[mvu[_ -]plot\]/i.test(comment)) return true
  if (entry.mvu === true || /^\[?(?:mvu|变量更新)/i.test(comment)) return true
  return false
}

/**
 * 提取未触发、非常驻的静态/背景设定世界书条目作为暗线灵感种子。
 */
export function extractDormantWorldbookHooks(entries = [], context = {}, { limit = 8 } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const triggeredTitles = new Set()
  if (Array.isArray(context?.activatedWorldbookTitles)) {
    for (const title of context.activatedWorldbookTitles) {
      const name = str(title).trim()
      if (name) triggeredTitles.add(name.toLowerCase())
    }
  }
  const recall = object(context?.lastWorldBookRecall) || object(context?.preparedWorldBook)
  for (const item of Array.isArray(recall?.activated) ? recall.activated : []) {
    const name = str(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid).trim()
    if (name) triggeredTitles.add(name.toLowerCase())
  }
  const reads = object(context?.worldBookReads)
  for (const key of Object.keys(reads || {})) triggeredTitles.add(key.toLowerCase())

  const candidates = []
  for (const entry of entries) {
    if (!entry || entry.enabled === false || entry.constant === true || entry.channel === 'prefix' || entry.channel === 'tail') continue
    if (isNativeFallbackWorldbookEntry(entry)) continue
    const title = str(entry.title || entry.comment).trim()
    const keys = (Array.isArray(entry.primaryKeys) ? entry.primaryKeys : (Array.isArray(entry.keys) ? entry.keys : []))
      .map(k => str(k).trim())
      .filter(Boolean)
      .slice(0, 4)
    const content = str(entry.content).replace(/\s+/g, ' ').trim()
    if (!content || content.length < 15) continue
    if (title && triggeredTitles.has(title.toLowerCase())) continue
    candidates.push({
      title: title || keys[0] || '未命名设定',
      keys,
      snippet: content.length > 140 ? content.slice(0, 140) + '…' : content
    })
  }
  return candidates.slice(0, Math.max(1, limit))
}

const STRENGTH_HEADERS = Object.freeze({
  soft: '【剧情罗盘 · 软铺垫模式】以下为玩家选定的剧情潜流方向。仅通过环境感官、人物小动作、潜台词或自然风声悄悄埋线，严禁强行说教或跨越因果抢跑；若玩家本轮转向其他话题，完全顺应玩家输入：',
  guided: '【剧情罗盘 · 强牵引导演指令】以下为玩家明确锚定的主推剧情方向，优先级高于常规闲聊惯性。只要玩家本轮输入未与该路线正面违背，你必须在完整回应玩家行动的同时，顺着本局真实基调和角色鲜活本性，自然调动在场人物的欲望、私心、反应或现场意外，让【本轮推进目标】取得可感知的实质进展（多轮阶段按下方阶段节奏推进，不要一轮连跳多个阶段），并在段尾落向有戏感的张力钩子，禁止原地寒暄空转，也严禁让角色突然端起架子说教或讲大道理：',
  strict: '【剧情罗盘 · 硬性兑现裁定】以下为玩家锁定的强制剧情推进目标。除非主角处于无法行动的物理受限绝境或玩家本轮明确反向掀桌，本轮正文必须贴合本局基调正面引爆当前目标的核心看点并落下实质结果，严禁模糊敷衍、拖延至下一轮或用空洞说教替代真实交锋；多轮阶段每轮都要硬推一步，到预计轮数时必须兑现达成标志：'
})

const PACE_GUIDANCE = Object.freeze({
  foreshadow: '推进节奏〔只铺垫〕：本轮聚焦前兆氛围、微妙试探、感官细节与悬念蓄势，把情绪或局势拉到临界点，留白最终爆发。',
  natural: '推进节奏〔自然推进〕：顺应人物真实性格、本局基调与现场因果把当前看点扎实演活（多轮阶段按预计轮数逐轮推进，每轮一个回合的互动与反应），自然衔接后续走向，不跳步也不拖沓。',
  climax: '推进节奏〔尽快引爆〕：拉满戏剧张力与爽感，推动潜藏矛盾、关键人物或突发变故在本轮正面对撞，打出鲜明转折（多轮阶段可以压缩，但现场拉扯与看点照样要演活）！'
})

// 多轮阶段在正文里的逐轮节奏，跟随推进节奏设置。
const STAGE_RHYTHM = Object.freeze({
  foreshadow: '本轮只在当前阶段内蓄势与试探，让现场拉扯或变数浮出水面，不急于触达达成标志，更不要碰后续阶段。',
  natural: '本轮只演当前阶段内的一个回合：让现场变数或人物拉扯自然起戏（对方按自身真实性格、私心、口是心非或现场意外接招，把情绪张力、幽默反差或交锋感演活，不必为了显得深刻硬塞苦情代价），推进到下一个小转折即止；达成标志出现前不要收束本阶段，更不要在一轮内连跳后续阶段。',
  climax: '可以把当前阶段压缩到本轮内引爆完成，但现场的拉扯感、反差或变数必须在正文里真实演出来，不要连跳后续阶段。'
})

// 久拖加压门槛：阶段超出预计轮数才加压，旧版单句节拍沿用连续 2 轮。
function stallThreshold(step) {
  return Math.max(2, stageTurns(step))
}

function arcPhaseRoleLabel(index, total) {
  if (total <= 1 || index < 0) return ''
  if (index === total - 1) return '篇章收束高潮'
  if (total >= 3 && index === total - 2) return '核心抉择拐点'
  if (index === 0) return '入线铺垫'
  return '冲突升级'
}

function formatCompassStepChain(steps, { activeLabel = '本轮推进目标', phaseLabels = false } = {}) {
  const list = Array.isArray(steps) ? steps : []
  if (list.length === 0) return ''
  const nextIdx = list.findIndex(step => !step.done)
  return list.map((step, idx) => {
    const phase = phaseLabels ? arcPhaseRoleLabel(idx, list.length) : ''
    const prefix = phase ? `${phase}·` : ''
    const span = stageTurns(step) ? `〔约${stageTurns(step)}轮〕` : ''
    if (step.done) return `[✓ ${idx + 1}.${prefix}${step.text}]`
    if (idx === nextIdx) return `【▶ ${idx + 1}.${prefix}${step.text}${span}（${activeLabel}）】`
    return `[○ ${idx + 1}.${prefix}${step.text}${span}（后续留白）]`
  }).join(' → ')
}

/**
 * 为前台正文生成剧情罗盘导演/引导段落文本（未开启且无锚定路线、目标导向、小说参考技法与微调指令时返回空字符串）。严格隐藏远期终局剧透与参考小说书名/专有名词。
 */
export function plotCompassBodyText(compassRaw, { blueprint = null } = {}) {
  const { compass, shortTerm, midTerm, longTerm } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  const hasPinned = Boolean(shortTerm || midTerm || longTerm)
  const novelBodyGuide = blueprint ? buildNovelBodyGuidance(blueprint, compass.novelRef, { blindBox: compass.blindBox }) : ''
  if (!hasPinned && !compass.customDirective && !activeGoal && !novelBodyGuide) return ''

  const strength = normalizePlotCompassStrength(compass.strength)
  const lines = [
    STRENGTH_HEADERS[strength] || STRENGTH_HEADERS.guided,
    `- ${PACE_GUIDANCE[compass.pace] || PACE_GUIDANCE.natural}`
  ]

  if (activeGoal) {
    if (activeGoal.horizon === 'shortTerm') {
      const focusTag = !shortTerm
        ? ` ｜ 【▶ ${strength === 'strict' ? '本轮必达推进焦点' : '本轮推进目标'}：直接推动现场局势与人物互动朝此短期结果实质性收束】`
        : '（结合下方今期锚定节拍，在 2–5 轮内实质性收束兑现此结果）'
      lines.push(`- 🎯 玩家锁定目标导向〔短期 · 2–5轮内达成〕：${activeGoal.text}${focusTag}`)
    } else if (activeGoal.horizon === 'midTerm') {
      const focusTag = !shortTerm && !midTerm
        ? ` ｜ 【▶ ${strength === 'strict' ? '本轮入线必达切口' : '本轮推进目标'}：从当前现场切入并撬动通往该中期结果的关键契机】`
        : ''
      lines.push(`- 🎯 玩家锁定目标导向〔中期 · 5–20轮篇章结果〕：${activeGoal.text}${focusTag}（沿当前因果稳步铺垫并积累达成该中期目标所需的筹码与关系转向，严禁把局势写进背离该目标的方向；逐步推进，切勿脱离过程在一轮内硬跳终局）`)
    } else {
      lines.push(`- 🎯 玩家锁定目标导向〔长期 · 远期终局归宿〕：${activeGoal.text}（维持通向该远期目标结果的因果伏脉与人物演进航向，严禁制造不可逆阻断该目标的死局，同时严禁脱离当前阶段提前抢跑或跳向结局）`)
    }
  }

  if (shortTerm) {
    const beats = Array.isArray(shortTerm.beats) ? shortTerm.beats : []
    const nextIdx = beats.findIndex(step => !step.done)
    const stage = nextIdx >= 0 ? beats[nextIdx] : null
    const nextBeat = stage ? stage.text : shortTerm.summary
    // stalledTurns 自上一阶段达成后累计，正好是当前阶段已经演过的轮数。
    const stalled = compass.stalledTurns || 0
    const plannedTurns = stageTurns(stage)
    const stageTurn = stalled + 1
    const stageDue = plannedTurns > 0 && stageTurn >= plannedTurns
    const targetLabel = strength === 'strict'
      ? (plannedTurns > 0 && !stageDue ? '本轮必推阶段' : '本轮必达目标')
      : '本轮推进目标'
    const chain = formatCompassStepChain(beats, { activeLabel: targetLabel })
    const causalHint = shortTerm.causalBasis ? ` ｜ 因果锚点：${shortTerm.causalBasis}` : ''
    lines.push(`- 今期锚定路线「${shortTerm.title}」(routeTag="${shortTerm.tag}")：${chain || nextBeat}${causalHint}`)
    if (plannedTurns > 0) {
      const stageLine = [`  · 当前阶段「${stage.text}」：预计 ${plannedTurns} 轮，本轮为第 ${stageTurn} 轮`]
      if (stage.friction) stageLine.push(`阻力/变数：${stage.friction}`)
      if (stage.doneWhen) stageLine.push(`达成标志：${stage.doneWhen}`)
      lines.push(stageLine.join(' ｜ '))
      if (strength !== 'soft') {
        lines.push(`  · 阶段节奏：${STAGE_RHYTHM[compass.pace] || STAGE_RHYTHM.natural}`)
        if (stageDue && stalled < stallThreshold(stage) && compass.pace !== 'foreshadow') {
          const tail = nextIdx < beats.length - 1 ? '段尾停在下一阶段的入口' : '段尾留下这条路线收束后的新悬念'
          const due = stageTurn > plannedTurns ? '本轮已超出该阶段的预计轮数' : '本轮已到该阶段的预计轮数'
          lines.push(`  · ${due}：在完整回应玩家的同时让正文出现达成标志（可以付出代价，也可以用出人意料的方式达成），${tail}。`)
        }
      }
    }
    if (shortTerm.sceneTrigger && nextIdx >= 0) {
      lines.push(`  · 备选破冰参考（仅在玩家被动空转时参考，若当下现场有更贴切的自然切口直接顺势发挥）：${shortTerm.sceneTrigger}`)
    }
    if (strength !== 'soft' && nextIdx >= 0 && stalled >= stallThreshold(stage)) {
      const overdue = plannedTurns > 0 ? `已超出预计的 ${plannedTurns} 轮，连续 ${stalled} 轮未达成` : `已连续 ${stalled} 轮未达成`
      lines.push(`  · ⚠ 久拖破局加压：节拍「${nextBeat}」${overdue}！本轮严禁继续原地试探或重复气氛铺陈，必须由在场角色主动出招、外部声响/来人介入或局势变化直接促成该节拍的核心转折（玩家正沉浸于战斗、亲密或情感交流时改由场内角色主动出招，不要用外部打断强行切场）！`)
    }
  }

  if (midTerm) {
    const milestones = Array.isArray(midTerm.milestones) ? midTerm.milestones : []
    const nextIdx = milestones.findIndex(step => !step.done)
    const nextMilestone = nextIdx >= 0 ? milestones[nextIdx].text : midTerm.summary
    const roleTag = nextIdx >= 0 ? arcPhaseRoleLabel(nextIdx, milestones.length) : ''
    const phaseNote = roleTag ? `〔${roleTag}〕` : ''
    const omenHint = midTerm.diegeticOmen ? ` ｜ 世界内预兆风声（借传闻或环境自然透出，零剧透）：${midTerm.diegeticOmen}` : ''
    if (!shortTerm) {
      const entryFocus = midTerm.entryHook || nextMilestone
      const focusLabel = strength === 'strict' ? '本轮入线必达切口' : '本轮推进目标'
      lines.push(`- 中期锚定篇章「${midTerm.title}」(routeTag="${midTerm.tag}")：${midTerm.summary} ｜ 【▶ ${focusLabel}${phaseNote}：${entryFocus}】（逐步推进当前阶段，切勿在一轮内跳完后续章节里程碑）${omenHint}`)
    } else {
      lines.push(`- 中期篇章脉络「${midTerm.title}」(routeTag="${midTerm.tag}")：${midTerm.summary}${nextMilestone ? ` ｜ 当前阶段焦点${phaseNote}：${nextMilestone}（渐进埋线蓄势，勿提前抢跑后续章节节点）` : ''}${omenHint}`)
    }
  }

  if (longTerm) {
    const toneLine = longTerm.toneGuidance || (longTerm.tone ? `长线基调「${longTerm.tone}」` : longTerm.title)
    const omenHint = longTerm.diegeticOmen ? ` ｜ 远期世界回响（仅作细微感官呼应，零剧透）：${longTerm.diegeticOmen}` : ''
    lines.push(`- 长期暗流基调「${longTerm.title}」(routeTag="${longTerm.tag}"，仅维持伏脉氛围，严禁提前揭示或跳向结局)：${toneLine}${omenHint}`)
  }

  if (midTerm || shortTerm || activeGoal) {
    lines.push('- 目标锁定与手段开放：罗盘锁定的是「戏剧意图与关系/局势转折（What）」，而非死板的动作剧本（How）。具体采用何种肢体互动、对白锋芒或现场道具达成该推进，完全服从本轮玩家选定的演出方式与在场人物的即时反应，切勿无视当前站位生搬硬套字面表述。')
    lines.push('- 场外涟漪演绎许可：当玩家既往抉择或既定事件已在场外牵动上述路线因果时，可通过简短视角切镜、信使书信、不速之客或耳闻风声直接呈现场外局势推进，但不得越权替玩家做出尚未发生的主观抉择。')
    if (strength !== 'soft') {
      lines.push('- 沉浸场景例外：玩家正沉浸于战斗交锋、亲密互动或深度情感交流时，推进让位于场景本身——只在场景内部推进或暂缓当前阶段，不为赶进度强行切场、插入外部打断或替玩家收束场景。')
    }
  }

  if (novelBodyGuide) {
    lines.push(novelBodyGuide)
  }

  if (compass.customDirective) {
    lines.push(`- 玩家微调导演要求（在不违背现场事实前提下优先贯彻）：${compass.customDirective}`)
  }

  if (strength !== 'soft' && (shortTerm || midTerm || compass.customDirective || activeGoal || novelBodyGuide)) {
    lines.push('- 戏感优先与反说教：把罗盘当成助兴的剧本火药，而不是考纲任务——顺着本局真实氛围与角色活人感去写（该撩就撩、该逗就逗、该爽就爽、该翻车就翻车），严禁借推进剧情之名让角色突然开始说教、讲大道理、做心理辅导或强行价值升华。')
    lines.push('- 落笔前构思检核：在构思阶段（含思维链或 submit_story 的 think 参数）先敲定「玩家本轮输入 × 上述推进目标」最自然有戏的衔接点（由谁、借什么现场契机接招；贴合当前气氛与玩家已写定的动作/检定结果决定本轮走向；当前阶段本轮推到哪一步；段尾落在哪个让人想继续点下去的钩子），再动笔输出正文。')
  }

  return promptSection('plot_compass', lines.join('\n'))
}

export function plotCompassBodySection(chat, options = {}) {
  if (!chat || !['story', 'script'].includes(chat.mode || 'story') || !isPlotCompassEnabled(chat)) return null
  const text = plotCompassBodyText(chat.plotCompass, options)
  return text ? { kind: 'plot-compass', required: false, text } : null
}

/**
 * 为候选项生成任务提供路线角标与开放式意图引导段落（锁住方向角标，放开临场演出手段并保留即兴席位）。
 */
export function plotCompassCandidateText(compassRaw, { blueprint = null } = {}) {
  const { compass, shortTerm: pinnedShort, midTerm: pinnedMid, longTerm: pinnedLong } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  const novelCandidateGuide = blueprint ? buildNovelCandidateGuidance(blueprint, compass.novelRef) : ''
  if (compass.shortTerm.length === 0 && !pinnedMid && !activeGoal && !novelCandidateGuide) return ''

  const strength = normalizePlotCompassStrength(compass.strength)
  const lines = [
    'Plot Compass intent directions are available. Treat compass routes strictly as abstract DRAMATIC INTENT / OUTCOME GOALS—NEVER paraphrase or mechanically copy their wording! Invent fresh, vivid staging (`HOW`) rooted in the latest paragraph\'s exact posture, gaze, props, and emotional subtext, and attach matching short `routeTag` on `actors[].routeTags` / `featured[].routeTag` (`eventRouteTag` / `sceneRouteTag` when fitting):'
  ]
  if (activeGoal) {
    const scaleNote = activeGoal.horizon === 'shortTerm'
      ? 'Steer immediate choices so they actively push toward achieving this short-term outcome within 2–5 turns.'
      : activeGoal.horizon === 'midTerm'
        ? 'Ensure forward-moving choices build concrete leverage, clues, or relationship momentum toward this mid-term chapter outcome.'
        : 'Keep compass-aligned choices constructively aligned with the trajectory toward this long-term destiny without prematurely skipping arcs.'
    lines.push(`- [PLAYER GOAL ORIENTATION · ${activeGoal.horizon}]: Target outcome → "${activeGoal.text}". ${scaleNote}`)
  }
  if (pinnedShort) {
    const stage = (pinnedShort.beats || []).find(step => !step.done)
    const nextBeat = stage?.text || pinnedShort.summary
    const friction = stage?.friction ? ` | live friction in this stage: ${stage.friction}` : ''
    const mandate = strength === 'strict'
      ? 'Ensure the top 2 featured/actor choices directly trigger or confront this beat via contrasting live tactics (e.g. direct pressure vs. subtle baiting / NPC initiative)!'
      : 'Offer 1–2 distinct, creatively varied tactics that advance toward this intent (spanning different emotional or physical angles rather than repeating one literal action)!'
    const frictionNote = stage?.friction ? ' Let at least one of them work against or around that friction instead of skipping past it.' : ''
    lines.push(`- [PRIMARY PINNED INTENT] tag="${pinnedShort.tag}" (${pinnedShort.title}): target shift → ${nextBeat}${friction}. ${mandate}${frictionNote}`)
    const alternatives = compass.shortTerm.filter(item => item.id !== pinnedShort.id).slice(0, 2)
    for (const alt of alternatives) {
      const angle = alt.direction ? ` [${alt.direction}]` : ''
      lines.push(`- [Optional pivot tag] tag="${alt.tag}"${angle}: ${alt.title} (tag only if a natural choice pivots this way; do not force)`)
    }
  } else if (compass.shortTerm.length > 0) {
    lines.push('- Unpinned compass tags (invent organic choices from the latest scene first; attach a `routeTag` ONLY when an organic choice naturally aligns with one of these angles—do NOT force every route into the menu):')
    for (const route of compass.shortTerm.slice(0, compass.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES)) {
      const angle = route.direction ? ` [${route.direction}]` : ''
      lines.push(`  · tag="${route.tag}"${angle}: ${route.title}`)
    }
  }
  if (pinnedMid) {
    const hook = pinnedMid.entryHook || (pinnedMid.milestones || []).find(step => !step.done)?.text || pinnedMid.summary
    const omen = pinnedMid.diegeticOmen ? ` | Ambient in-world ripple (optional inspiration for event/scene): ${pinnedMid.diegeticOmen}` : ''
    lines.push(`- [Pinned Mid-Term Arc: ${pinnedMid.title}] tag="${pinnedMid.tag}": open entry thread "${hook}".${omen}`)
  } else if (pinnedLong?.diegeticOmen) {
    lines.push(`- [Long-Term In-World Omen] tag="${pinnedLong.tag}": ambient whisper "${pinnedLong.diegeticOmen}"`)
  }
  if (novelCandidateGuide) {
    lines.push(novelCandidateGuide)
  }
  lines.push('- Free-improvisation quota: Always keep at least 1–2 `actors` / `featured` choices completely UNTAGGED and unbound by any compass route—purely improvising on immediate character chemistry, micro-expressions, cheeky impulses, or unexpected scene details. NEVER generate preachy, therapy-speak, or passive "observe calmly / talk it out rationally" filler choices.')
  return promptSection('plot_compass_candidates', lines.join('\n'))
}

export function plotCompassCandidateSection(chat, options = {}) {
  if (!chat || !['story', 'script'].includes(chat.mode || 'story') || !isPlotCompassEnabled(chat)) return null
  const text = plotCompassCandidateText(chat.plotCompass, options)
  return text ? { kind: 'plot-compass', required: false, text } : null
}

/**
 * 后台现场姿态（posture）结算保鲜说明：保留本轮正文中已浮现的锚定路线线索与人物动向。
 */
export function plotCompassSettlementNote(source) {
  if (!source) return ''
  const compassRaw = source.compass ?? source.plotCompass ?? source
  if (Object.hasOwn(source, 'enabled') || Object.hasOwn(source, 'backgroundTasks')) {
    if (!isPlotCompassEnabled(source)) return ''
  }
  if (source.mode && !['story', 'script'].includes(source.mode)) return ''
  const { compass, shortTerm, midTerm } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  if (!shortTerm && !midTerm && !compass.customDirective && !activeGoal) return ''
  const focus = []
  if (activeGoal) {
    focus.push(`目标导向〔${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}〕：「${activeGoal.text}」`)
  }
  if (shortTerm) {
    const nextBeat = (shortTerm.beats || []).find(step => !step.done)?.text || shortTerm.summary
    focus.push(`近期路线「${shortTerm.title}」（当前节拍：${nextBeat}）`)
  }
  if (midTerm) {
    const nextMilestone = (midTerm.milestones || []).find(step => !step.done)?.text || midTerm.summary
    focus.push(`中期篇章「${midTerm.title}」（阶段焦点：${nextMilestone}）`)
  }
  if (compass.customDirective) {
    focus.push(`微调关注：${compass.customDirective}`)
  }
  return '玩家当前在剧情罗盘中锚定了以下推进方向：' + focus.join('；') + '。若本轮正文中已出现与之相关的现场线索、异响动静、人物意图变化或未决悬念，请在更新现场状态（posture）时优先保留这些细节，避免浓缩时遗漏（切勿把正文尚未发生的未来规划写进当前现场状态）。'
}

/**
 * 归卷压缩摘要保留说明：防止压缩丢失与锚定路线或目标导向相关的伏笔。
 */
export function plotCompassCompactionNote(source) {
  if (!source) return ''
  const compassRaw = source.compass ?? source.plotCompass ?? source
  if (Object.hasOwn(source, 'enabled') || Object.hasOwn(source, 'backgroundTasks')) {
    if (!isPlotCompassEnabled(source)) return ''
  }
  if (source.mode && !['story', 'script'].includes(source.mode)) return ''
  const { compass, shortTerm, midTerm, longTerm } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  if (!shortTerm && !midTerm && !longTerm && !activeGoal) return ''
  const items = []
  if (activeGoal) {
    items.push(`目标导向〔${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}〕：${activeGoal.text}`)
  }
  if (shortTerm) items.push(`近期锚定方向「${shortTerm.title}」：${shortTerm.summary}`)
  if (midTerm) items.push(`中期锚定篇章「${midTerm.title}」：${midTerm.summary}`)
  if (longTerm) items.push(`长期基调方向「${longTerm.title}」（${longTerm.tone || '远期伏脉'}）`)
  return '玩家当前在剧情罗盘中点亮了以下发展方向，压缩摘要时务必在 Foreshadowing and promises / Relationships 中完整保留与之相关的伏笔、约定与暗线线索（但只记录已发生的剧情事实，不要把未发生的规划当成既成事实写进摘要）：\n- ' + items.join('\n- ')
}

function buildGoalOrientationText(goal) {
  if (!goal?.enabled || !goal?.text) return ''
  const horizonLabel = PLOT_COMPASS_GOAL_HORIZON_LABELS[goal.horizon] || '短期'
  const horizonSpan = goal.horizon === 'shortTerm'
    ? 'shortTerm (短期目标 · 2–5 轮内达成)'
    : goal.horizon === 'midTerm'
      ? 'midTerm (中期目标 · 5–20 轮篇章结果)'
      : 'longTerm (长期目标 · 20+ 轮至终局结果)'

  const alignmentLines = goal.horizon === 'shortTerm'
    ? [
        '- `shortTerm` (Target Horizon — Direct Fulfillment): ALL 2–4 routes MUST resolve and fulfill this exact target outcome by their final beat (`beats[last]`) and `summary` within 2–5 turns, diverging ONLY in tactical approach, interpersonal angle, or risk/trade-off while respecting `<latest_scene_snapshot>`. (If `<recent_story>` shows the goal has already been achieved, focus `shortTerm` on consolidating and realizing its immediate payoff.)',
        '- `midTerm` (Downstream Continuation): ALL routes MUST treat the fulfillment of this short-term target outcome as their established causal starting point and build subsequent chapter arcs forward from it.',
        '- `longTerm` (Macro Continuation): ALL routes MUST project ultimate destinies forward on the premise that this short-term outcome succeeded.'
      ]
    : goal.horizon === 'midTerm'
      ? [
          '- `shortTerm` (Immediate Stepping Stones): ALL 2–4 routes MUST serve as 2–5 turn opening moves from `<latest_scene_snapshot>` (gathering leverage, breaking immediate blockers, or initiating the relationship/plot shift) that steer directly into achieving the mid-term target.',
          '- `midTerm` (Target Horizon — Chapter Culmination): ALL 2–4 routes MUST culminate in fulfilling this exact target outcome by their final milestone (`milestones[last]`) and `summary`, offering distinct chapter-scale paths/strategies to reach the SAME target result.',
          '- `longTerm` (Post-Goal Destiny): ALL routes MUST treat the fulfilled mid-term target outcome as an achieved `prerequisite` and extend macro-endings forward without undoing or contradicting it.'
        ]
      : [
          '- `shortTerm` (Opening Momentum): ALL 2–4 routes MUST initiate concrete causal momentum from `<latest_scene_snapshot>` toward the mid-term bridges needed for this long-term goal.',
          '- `midTerm` (Chapter Bridges): ALL 2–4 routes MUST act as chapter-scale stepping stones building the alliances, revelations, resources, or turning points required to reach this long-term target outcome.',
          '- `longTerm` (Target Horizon — Endgame Fulfillment): ALL 2–4 routes\' `vision` MUST achieve and realize this exact long-term target outcome (diverging ONLY in tone, cost, or specific realization form—NEVER offering endings that fail, invert, or abandon the goal).'
        ]

  return [
    `Active Goal-Oriented Mode: ENABLED`,
    `Target Horizon (${horizonLabel}): ${horizonSpan}`,
    `Locked Target Outcome (MUST STEER TOWARD & ACHIEVE): ${goal.text}`,
    'Mandatory Plot-Tree Convergence Rules:',
    ...alignmentLines,
    '- Strictly FORBID routes that abandon, oppose, fail, or drift away from the Locked Target Outcome. Differentiate routes via contrasting tactics/paths (`HOW`), NOT opposing destinations (`WHAT`).'
  ].join('\n')
}
function normalizeLedger(raw) {
  const src = object(raw) || {}
  const npcs = (Array.isArray(src.npcs) ? src.npcs : [])
    .filter(n => n && str(n.name).trim())
    .map(n => ({ name: str(n.name).trim(), relation: str(n.relation).trim(), condition: str(n.condition).trim() }))
  const items = (Array.isArray(src.items) ? src.items : [])
    .filter(i => i && str(i.name).trim())
    .map(i => ({ name: str(i.name).trim(), desc: str(i.desc).trim() }))
  return {
    location: str(src.location).trim(),
    npcs,
    items
  }
}

function extractVariablesSnapshot({ variables, chat } = {}) {
  const direct = object(variables)
  if (direct) {
    return object(direct.stat_data) || direct
  }
  const chatVars = object(chat?.variables)
  if (chatVars) {
    return object(chatVars.stat_data) || chatVars
  }
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg || msg.role !== 'assistant') continue
    const list = Array.isArray(msg.variables) ? msg.variables : []
    const entry = object(list[Math.max(0, Number(msg.swipeId) || 0)]) || object(msg.variables)
    if (entry) return object(entry.stat_data) || entry
  }
  return null
}

const PASSIVE_CONSTRAINT_RE = /囚禁|关押|软禁|挟持|被擒|捆绑|束缚|锁链|铁链|镣铐|手铐|重伤|昏迷|晕倒|濒死|动弹不得|瘫痪|无力反抗|受制|押解|监禁|restrained|bound|imprisoned|captive|unconscious|paralyzed|incapacitated|cornered/i

/**
 * 提取最新回合末尾定格、现场地点、姿态与被动受限信号，避免长文截断导致地点或约束失真。
 */
export function extractSceneFreezeSnapshot(input) {
  const messages = Array.isArray(input?.messages) ? input.messages : []
  let latestAssistant = null
  let latestUser = null
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg) continue
    const raw = str(msg.sourceText ?? msg.text).trim()
    if (!raw) continue
    if (!latestAssistant && msg.role === 'assistant') {
      latestAssistant = { turn: Number(msg.turn) || 0, text: raw }
    } else if (!latestUser && msg.role === 'user') {
      latestUser = { turn: Number(msg.turn) || 0, text: raw }
    }
    if (latestAssistant && latestUser) break
  }

  const posture = str(input?.posture).trim()
  const ledger = normalizeLedger(input?.ledger)
  const parts = []
  if (posture) parts.push(`当前现场姿态 / 处境（Posture）：\n${posture.slice(0, 600)}`)
  if (ledger.location) parts.push(`当前地点：${ledger.location}`)
  if (ledger.npcs.length > 0) {
    parts.push(`已知在场 / 关联人物：${ledger.npcs.slice(0, 8).map(n => `${n.name}${n.condition ? `（${n.condition}）` : ''}`).join('、')}`)
  }
  if (ledger.items.length > 0) {
    parts.push(`当前随身物品 / 关键线索：${ledger.items.slice(0, 8).map(i => i.name).join('、')}`)
  }
  if (latestUser) {
    const tailUser = latestUser.text.length > 220 ? '…' + latestUser.text.slice(-220) : latestUser.text
    parts.push(`玩家上一轮行动（第${latestUser.turn || '?'}轮）：${tailUser}`)
  }
  if (latestAssistant) {
    const tailAssistant = latestAssistant.text.length > 520 ? '…' + latestAssistant.text.slice(-520) : latestAssistant.text
    parts.push(`最新正文末尾定格（第${latestAssistant.turn || '?'}轮收尾状态）：\n${tailAssistant}`)
  }

  const probeSource = [
    posture,
    ledger.location,
    ledger.npcs.map(n => `${n.name} ${n.condition}`).join(' '),
    latestAssistant ? latestAssistant.text.slice(-600) : ''
  ].join('\n')
  const passiveConstraint = PASSIVE_CONSTRAINT_RE.test(probeSource)
  if (passiveConstraint) {
    parts.push('⚠ 处境约束提示：检测到主角当前处于受困 / 受制 / 重伤 / 昏迷或无法自由离场的被动局面，近期路线（shortTerm）必须围绕「被动承接 / 暗中观察拖延 / 外部变量破局」分化，禁止凭空生成自由离场路线！')
  }

  return {
    passiveConstraint,
    text: parts.join('\n\n')
  }
}

/**
 * 组装供剧情罗盘推演使用的紧凑高信噪比上下文素材。
 */
export function buildPlotCompassMaterial({
  chat,
  card,
  messages: explicitMessages,
  variables: explicitVariables,
  posture: explicitPosture,
  ledger: explicitLedger,
  guides: explicitGuides,
  compass: explicitCompass,
  worldbookEntries = [],
  constantWorldbookText = '',
  activatedWorldbookTitles = [],
  scriptWindow = null,
  novelContext = null,
  scope = 'all',
  guidance = '',
  includeRequest = true,
  fresh = false
}) {
  const compass = readPlotCompass(explicitCompass ?? chat?.plotCompass)
  const messages = Array.isArray(explicitMessages) ? explicitMessages : (Array.isArray(chat?.messages) ? chat.messages : [])
  const posture = explicitPosture !== undefined ? str(explicitPosture) : str(chat?.posture)
  const ledgerRaw = explicitLedger !== undefined ? explicitLedger : chat?.ledger
  const guidesRaw = explicitGuides !== undefined ? explicitGuides : chat?.guides
  const blocks = []

  const cardSummary = [
    card?.name ? `Character / Card Name: ${str(card.name)}` : '',
    card?.tags?.length ? `Card Tags: ${card.tags.join(', ')}` : '',
    card?.description ? `Description:\n${str(card.description).slice(0, 3500)}` : '',
    card?.personality ? `Personality:\n${str(card.personality).slice(0, 1500)}` : '',
    card?.scenario ? `Opening Scenario:\n${str(card.scenario).slice(0, 1500)}` : ''
  ].filter(Boolean).join('\n\n')
  if (cardSummary) blocks.push(promptSection('card_profile', cardSummary))

  if (constantWorldbookText) {
    blocks.push(promptSection('world_rules', str(constantWorldbookText).slice(0, 5000)))
  }

  const dormantHooks = extractDormantWorldbookHooks(worldbookEntries, {
    ...(chat || {}),
    activatedWorldbookTitles
  }, { limit: 8 })
  if (dormantHooks.length > 0) {
    const hookLines = dormantHooks.map((hook, index) =>
      `${index + 1}. [${hook.title}]${hook.keys.length ? ` (triggers: ${hook.keys.join(', ')})` : ''}: ${hook.snippet}`
    ).join('\n')
    blocks.push(promptSection('dormant_worldbook_hooks',
      'Untriggered lore entries hidden in this card\'s worldbook (turn 1–2 of the most fitting ones into mysterious Teaser Hooks without spoiling secret twists outright):\n' + hookLines))
  }

  const activeGoal = activePlotCompassGoal(compass)

  if (scriptWindow && Array.isArray(scriptWindow.chunks) && scriptWindow.chunks.length > 0) {
    const scriptText = scriptWindow.chunks.map(chunk => `[${chunk.id}]\n${str(chunk.text).slice(0, 1200)}`).join('\n\n')
    const scriptRule = activeGoal
      ? 'Player Goal-Oriented Mode is active: align ALL routes toward `<player_goal>` (adapt or override canonical script beats whenever they conflict with the player\'s locked target outcome)'
      : 'Offer BOTH canonical script-aligned routes (sourceHook="原著主线") AND 1–2 creative What-If divergence routes (sourceHook="IF偏离")'
    blocks.push(promptSection('script_context',
      `Bound Script Mode (cursor ${Math.min((scriptWindow.cursor || 0) + 1, scriptWindow.total || 1)} / ${scriptWindow.total || 1}). ${scriptRule}:\n` + scriptText))
  }

  const freezeSnapshot = extractSceneFreezeSnapshot({ messages, posture, ledger: ledgerRaw })
  if (freezeSnapshot.text) {
    blocks.push(promptSection('latest_scene_snapshot', freezeSnapshot.text))
  }

  const stateParts = []
  if (posture) stateParts.push(`Current Posture / Scene State:\n${posture.slice(0, 1200)}`)
  const vars = extractVariablesSnapshot({ variables: explicitVariables, chat })
  if (vars && Object.keys(vars).length > 0) {
    stateParts.push(`Current MVU Variables (stat_data):\n${JSON.stringify(vars).slice(0, 3500)}`)
  }
  const ledger = normalizeLedger(ledgerRaw)
  if (ledger.location || ledger.npcs.length || ledger.items.length) {
    stateParts.push(`Story Ledger Snapshot:\n${JSON.stringify({
      location: ledger.location,
      npcs: ledger.npcs.slice(0, 8),
      items: ledger.items.slice(0, 10)
    })}`)
  }
  const guides = (Array.isArray(guidesRaw) ? guidesRaw : []).map(g => str(typeof g === 'string' ? g : g?.text).trim()).filter(Boolean)
  if (guides.length > 0) {
    stateParts.push('Player Active Guides:\n' + guides.map((g, i) => `${i + 1}. ${g}`).join('\n'))
  }
  if (stateParts.length > 0) blocks.push(promptSection('settled_state', stateParts.join('\n\n')))

  const recentLines = []
  let charUsed = 0
  for (let i = messages.length - 1; i >= 0 && recentLines.length < 16; i--) {
    const msg = messages[i]
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
    const raw = str(msg.sourceText ?? msg.text).trim()
    if (!raw) continue
    const clipped = raw.length > 1500 ? raw.slice(0, 700) + '\n…[中间省略]…\n' + raw.slice(-700) : raw
    if (recentLines.length >= 4 && charUsed + clipped.length > 12000) break
    charUsed += clipped.length
    const prefix = msg.role === 'user' ? `[玩家 · 第${msg.turn || '?'}轮]` : `[正文 · 第${msg.turn || '?'}轮]`
    recentLines.unshift(`${prefix}\n${clipped}`)
  }
  if (recentLines.length > 0) {
    blocks.push(promptSection('recent_story', recentLines.join('\n\n')))
  }

  if (activeGoal) {
    blocks.push(promptSection('player_goal', buildGoalOrientationText(activeGoal)))
  }

  const novelRefNow = novelContext?.novelRef ?? compass.novelRef
  const novelSection = novelContext?.blueprint
    ? buildNovelReferenceSection({
        blueprint: novelContext.blueprint,
        novelRef: novelRefNow,
        maxRoutes: compass.maxRoutes,
        hasActiveGoal: Boolean(activeGoal),
        hasScriptWindow: Boolean(scriptWindow?.chunks?.length)
      })
    : ''
  if (novelSection) {
    blocks.push(novelSection)
  }

  if (!fresh && (compass.shortTerm.length || compass.midTerm.length || compass.longTerm.length || compass.customArchetypes.length)) {
    blocks.push(promptSection('existing_plot_compass', JSON.stringify({
      refreshScope: scope,
      ...(activeGoal ? { activeGoal } : {}),
      playerCustomArchetypes: compass.customArchetypes,
      previousPlayArchetypes: compass.playArchetypes,
      pinned: compass.pinned,
      shortTerm: compass.shortTerm,
      midTerm: compass.midTerm,
      longTerm: compass.longTerm
    })))
  }

  if (includeRequest) {
    const goalHorizonLabel = activeGoal ? (PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期') : ''
    const maxRoutes = compass.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES
    const minRoutes = Math.min(2, maxRoutes)
    const routeLimitLine = maxRoutes === 1
      ? 'Per-horizon route count limit: generate exactly 1 focused route for each requested horizon (do NOT exceed 1).'
      : `Per-horizon route count limit: generate ${minRoutes}–${maxRoutes} distinct routes per requested horizon (at most ${maxRoutes} routes per horizon; aim for up to ${maxRoutes} genuinely distinct directions).`
    const requestLines = [
      fresh
        ? (activeGoal
          ? 'This is a FRESH REBUILD explicitly requested by the player while `<player_goal>` is active: discard earlier routes and derive brand-new tactical paths from current story facts, worldbook hooks, and variables—ensuring EVERY new route across the plot tree steers toward and fulfills `<player_goal>`!'
          : 'This is a FRESH REBUILD explicitly requested by the player: no previous compass board is provided on purpose. Do NOT reconstruct, rename or echo any earlier route, ticked beat or pinned direction mentioned in the story text; derive brand-new diverging directions only from current story facts, play archetypes, worldbook hooks and variables.')
        : '',
      `Target refresh scope: "${scope}" (${scope === 'all'
        ? 'generate or evolve all 3 horizons: shortTerm, midTerm, longTerm'
        : activeGoal
          ? `focus fresh tactical routes on "${scope}" that steer toward <player_goal> while keeping the other two horizons consistent`
          : `focus fresh divergent routes on "${scope}" while keeping the other two horizons consistent`}).`,
      routeLimitLine,
      activeGoal
        ? `MANDATORY GOAL ORIENTATION [${goalHorizonLabel} · ${activeGoal.horizon}]: The entire generated plot tree MUST steer toward and achieve the player's target outcome — "${activeGoal.text}". Branch across different tactics/approaches/costs, NEVER across opposing outcomes that fail or abandon this goal!`
        : '',
      novelSection
        ? `Novel Reference Active (${novelRefNow?.mode === 'track_arc' ? 'TRACK_ARC' : 'ADAPT_STRUCTURE'}): weave <novel_reference_blueprint>'s conflict engines and frictionDesign into routes (especially \`shortTerm.beats[].friction\`) while strictly obeying <latest_scene_snapshot>${activeGoal ? ' and <player_goal>' : ''} and NEVER leaking source proper nouns.`
        : '',
      compass.customArchetypes.length > 0
        ? `Player-specified Play Archetypes (MUST honor and build routes around these): ${compass.customArchetypes.join('、')}`
        : 'Infer 1–3 accurate Play Archetypes from the card, worldbook, variables, and story tone.',
      guidance.trim() ? `Extra player inspiration request / guidance:\n${guidance.trim().slice(0, 800)}` : '',
      'FINAL TONE & FUN CHECK (MANDATORY): Match the actual vibe, humor, desires, and spice of `<card_profile>` and `<recent_story>`. Strictly reject preachiness, moral lessons, therapy-speak, forced tragic suffering, and boring "calmly observe / negotiate rationally" filler—make every single route carry a sharp, irresistible Playable Hook with bold flavor contrast. Call `plot_compass_submit` now.'
    ].filter(Boolean)
    blocks.push(promptSection('plot_compass_request', requestLines.join('\n\n')))
  }

  return blocks.join('\n\n')
}

export const PLOT_COMPASS_BRAINSTORM_SYSTEM = [
  'You are the Plot Compass Story Co-pilot (剧情罗盘鬼才编剧搭档) for an interactive story game.',
  'Your role is to brainstorm juicy, playable, genuinely fun plot directions, character sparks, bold twists, and pacing ideas WITH the player—strictly matching the true vibe, humor, desires, and appetite of `<card_profile>`, `<latest_scene_snapshot>`, `<settled_state>`, `<dormant_worldbook_hooks>`, and `<player_goal>` (when present).',
  'Anti-Preachiness & Fun Rules (HIGHEST PRIORITY):',
  '- NEVER preach, moralize, lecture, or pitch therapy-speak / life-lesson arcs (no "坦诚沟通化解心结", "学会放下执念", "在理性与责任间权衡成长").',
  '- NEVER pitch boring homework filler like "冷静观察收集线索" or "按兵不动等待时机". Every pitch must have a vivid Playable Hook (chemistry, provocation, awkward collision, cheeky exploit, face-slapping payoff, mischief, or thrilling escalation) matching THIS story\'s real flavor—do NOT force grim suffering or epic solemnity onto light, flirty, comedic, or wish-fulfillment games.',
  'Interaction Rules (Mode A - Safe Discussion First):',
  '1) DEFAULT TO DISCUSSION: By default, do NOT overwrite existing routes on the compass board. Reply directly in sharp, lively Simplified Chinese (or the story\'s language) with 2–3 contrasting, causally plausible, genuinely tempting dramatic angles, what makes each one fun/spicy/chaotic, and a brief nudge asking which vibe the player wants to push or commit.',
  '2) ONLY CALL `plot_compass_submit` WHEN EXPLICITLY REQUESTED: Call `plot_compass_submit` ONLY if the player clearly asks you in this turn to generate, rewrite, replace, or update compass routes (e.g. "按第2条生成今期路线" / "帮我重新生成中期方向" / "把这套思路落盘成新路线").',
  '3) SCOPED UPDATES & VIVID OPEN-INTENT BEATS: When calling `plot_compass_submit`, set `targetScope` accurately (`shortTerm`, `midTerm`, `longTerm`, or `all`) so unmentioned horizons stay untouched, and respect the configured per-horizon route count limit (default up to 4). Write each `shortTerm` beat as a vivid multi-turn stage (`text` = the punchy hook/state shift it reaches—never dry bureaucracy, `turns` 1–3, `friction` = the lively twist, push-pull, or complication matching this story\'s tone without forcing artificial suffering, `doneWhen` = the verifiable sign it is complete) and `milestones` as sharp chapter turns, never as rigid micro-actions. Never fabricate deus ex machina teleportation or break passive constraints.',
  '4) GOAL-ORIENTED CONVERGENCE: Whenever `<player_goal>` is active, both your brainstorming angles and any routes submitted via `plot_compass_submit` MUST steer toward and achieve the player\'s locked target outcome (differentiating by contrasting tactics/flavors rather than opposing endings), unless the player explicitly asks to change the goal.',
  '5) AFTER TOOL CALL: After `plot_compass_submit` succeeds, still reply with a brief natural-language confirmation summarizing what changed so the player can review it right in the chat.',
  '6) NOVEL REFERENCE ADAPTATION (When `<novel_reference_blueprint>` is present): Borrow the blueprint\'s conflict craft and `frictionDesign` to enrich this game\'s characters and worldbook hooks while strictly obeying `<latest_scene_snapshot>` and `<player_goal>`, NEVER leaking source proper nouns. You may call `novel_blueprint_inspect` to examine units before replying or calling `plot_compass_submit`.',
  '7) REAL-TIME FOLLOW-UP SUGGESTIONS: At the very end of every reply (after your visible response), append a `<brainstorm_suggestions>` block containing strictly valid JSON with 4 concrete, story-specific, enticing next-step prompts the player might click next: `<brainstorm_suggestions>{"suggestions":[{"label":"<1 emoji + 4–10字具体短签>","text":"<18–75字可直接发给你的下一句具体追问或落盘指令>"}]}</brainstorm_suggestions>`. Ground every suggestion in concrete characters, clues, temptations, or twists from this conversation and `<latest_scene_snapshot>` (never generic or preachy filler). Mix cranking up the fun/tension, probing a character\'s weak spot or counter-move, adding an outrageous twist, and turning a chosen direction into routes.'
].join('\n')

export const PLOT_COMPASS_SUGGESTIONS_SYSTEM = [
  'You are the real-time follow-up prompt predictor for the Plot Compass Brainstorm Co-pilot in an interactive story game.',
  'Predict 4 crisp, genuinely tempting, immediately clickable brainstorm prompts that the player is most likely to ask NEXT, strictly grounded in the concrete characters, places, props, clues, active routes, and latest brainstorm messages—matching this story\'s real vibe and humor with ZERO preachiness or dull "rational investigation" clichés.',
  'Write in the story\'s language (default Simplified Chinese).',
  'Diversity rules:',
  '- When `<brainstorm_conversation>` has a recent assistant reply: directly follow up on what the assistant just proposed — (1) crank up or combine the juiciest angle/options, (2) poke a specific character\'s sore spot, secret desire, jealousy, or unexpected counter-move, (3) throw in a cheeky/chaotic twist or awkward collision building on the discussion, (4) an actionable convergence prompt (e.g. turning a concrete discussed direction into shortTerm/midTerm routes).',
  '- When `<focused_route>` is present (and no/early conversation): tailor all 4 prompts directly to THAT route — (1) juicier push-pull or unexpected twist on its current stage, (2) a bold, mischievous, or high-chemistry escalation, (3) weaving in a dormant worldbook hook or mid-term payoff, (4) an alternate flavor/resolution angle (shameless bluff, teasing reversal, or instant face-slap) using concrete details.',
  '- When starting fresh global brainstorm: (1) pull in a specific unresolved secret or dormant worldbook hook (tease without spoiling outright), (2) a fun/spicy twist or third-party interruption rooted in `<latest_scene_snapshot>`, (3) poking a present character\'s real ego, hidden agenda, or fragile composure, (4) a bold breakout or mischief move leveraging the live scene or `<player_goal>`.',
  'Strict formatting rules:',
  '- Every `label` MUST start with 1 fitting emoji + space + 4–10 concise characters naming a concrete character, clue, option, or angle (FORBID generic clichés like "挖掘未触发暗线", "加一个冲突反转", "探讨角色真实动机", "设计破局契机").',
  '- Every `text` MUST be a concrete, natural first-person player message (18–75 characters) ready to send directly to the brainstorm co-pilot.',
  '- If `<avoid_previous_suggestions>` is provided, generate fresh, non-repeating angles.',
  '- Output ONLY a single valid JSON object with no extra commentary: {"suggestions":[{"label":"...","text":"..."}]}'
].join('\n')

function formatFocusedRouteForSuggestions(compass, focusedRoute) {
  const horizon = PLOT_COMPASS_HORIZONS.includes(focusedRoute?.horizon) ? focusedRoute.horizon : ''
  const routeId = horizon ? str(focusedRoute?.routeId).trim() : ''
  if (!horizon || !routeId) return ''
  const route = (compass[horizon] || []).find(item => item && item.id === routeId)
  if (!route) return ''
  const horizonLabel = PLOT_COMPASS_GOAL_HORIZON_LABELS[horizon] || horizon
  const lines = [
    `Focused Horizon: ${horizon} (${horizonLabel})`,
    `Route: ${route.tag ? `〔${route.tag}〕` : ''}${route.title}`,
    route.direction ? `Direction: ${route.direction}` : '',
    route.summary ? `Summary: ${route.summary}` : '',
    route.vision ? `Vision: ${route.vision}` : '',
    route.causalBasis ? `Causal Basis: ${route.causalBasis}` : ''
  ].filter(Boolean)
  const steps = horizon === 'shortTerm' ? route.beats : (horizon === 'midTerm' ? route.milestones : [])
  if (Array.isArray(steps) && steps.length > 0) {
    lines.push('Steps:')
    steps.forEach((step, idx) => {
      const mark = step.done ? '✓' : '○'
      const friction = step.friction ? ` | 阻力: ${step.friction}` : ''
      const doneWhen = step.doneWhen ? ` | 达成标志: ${step.doneWhen}` : ''
      lines.push(`  ${idx + 1}. [${mark}] ${step.text}${friction}${doneWhen}`)
    })
  }
  return lines.join('\n')
}

/**
 * 组装紧凑的高信噪比上下文，供轻量模型实时预测脑暴下一句快捷建议。
 */
export function buildPlotCompassSuggestionsPrompt({
  card,
  messages = [],
  posture = '',
  ledger = null,
  compass: explicitCompass,
  worldbookEntries = [],
  activatedWorldbookTitles = [],
  focusedRoute = null,
  previousLabels = []
} = {}) {
  const compass = readPlotCompass(explicitCompass)
  const blocks = []

  const cardLines = [
    card?.name ? `Card: ${str(card.name)}` : '',
    card?.description ? str(card.description).slice(0, 700) : ''
  ].filter(Boolean).join('\n')
  if (cardLines) blocks.push(promptSection('card_profile', cardLines))

  const freezeSnapshot = extractSceneFreezeSnapshot({ messages, posture, ledger })
  if (freezeSnapshot.text) {
    blocks.push(promptSection('latest_scene_snapshot', freezeSnapshot.text))
  }

  const recentLines = []
  let charUsed = 0
  for (let i = messages.length - 1; i >= 0 && recentLines.length < 6; i--) {
    const msg = messages[i]
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
    const raw = msg.role === 'assistant'
      ? extractStoryProseForGrounding(msg.sourceText ?? msg.text)
      : str(msg.sourceText ?? msg.text).trim()
    if (!raw) continue
    const clipped = raw.length > 650 ? raw.slice(0, 260) + '…' + raw.slice(-360) : raw
    if (recentLines.length >= 2 && charUsed + clipped.length > 2400) break
    charUsed += clipped.length
    recentLines.unshift(`[${msg.role === 'user' ? '玩家' : '正文'} · 第${msg.turn || '?'}轮]\n${clipped}`)
  }
  if (recentLines.length > 0) {
    blocks.push(promptSection('recent_story_tail', recentLines.join('\n\n')))
  }

  const dormantHooks = extractDormantWorldbookHooks(worldbookEntries, { activatedWorldbookTitles }, { limit: 4 })
  if (dormantHooks.length > 0) {
    const hookLines = dormantHooks.map((hook, idx) => `${idx + 1}. [${hook.title}]: ${hook.snippet}`).join('\n')
    blocks.push(promptSection('dormant_worldbook_hooks', hookLines))
  }

  const activeGoal = activePlotCompassGoal(compass)
  if (activeGoal) {
    const label = PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'
    blocks.push(promptSection('player_goal', `[${label}] ${activeGoal.text}`))
  }

  const boardLines = []
  if (compass.situationDigest) boardLines.push(`Situation Digest: ${compass.situationDigest}`)
  const { shortTerm: pinnedShort, midTerm: pinnedMid, longTerm: pinnedLong } = activePlotCompassRoutes(compass)
  if (pinnedShort) {
    const nextBeat = (pinnedShort.beats || []).find(s => !s.done)
    boardLines.push(`Pinned Short-Term: 〔${pinnedShort.tag}〕${pinnedShort.title}${nextBeat ? ` -> 当前阶段：${nextBeat.text}` : ''}`)
  }
  if (pinnedMid) boardLines.push(`Pinned Mid-Term: 〔${pinnedMid.tag}〕${pinnedMid.title}`)
  if (pinnedLong) boardLines.push(`Pinned Long-Term: 〔${pinnedLong.tag}〕${pinnedLong.title}`)
  if (!pinnedShort && compass.shortTerm.length > 0) {
    boardLines.push('Available Short-Term Routes: ' + compass.shortTerm.slice(0, 4).map(r => `〔${r.tag}〕${r.title}`).join('；'))
  }
  if (boardLines.length > 0) blocks.push(promptSection('compass_board', boardLines.join('\n')))

  const focusedText = formatFocusedRouteForSuggestions(compass, focusedRoute)
  if (focusedText) {
    blocks.push(promptSection('focused_route', focusedText))
  }

  const recentChat = compass.chatHistory.slice(-6)
  if (recentChat.length > 0) {
    const chatLines = recentChat.map((item, idx) => {
      const isLast = idx === recentChat.length - 1
      const limit = isLast ? 1600 : 420
      const clipped = item.text.length > limit ? item.text.slice(0, limit) + '…' : item.text
      return `[${item.role === 'user' ? '玩家' : '罗盘助手'}${item.scopeApplied ? ` · 已更新${item.scopeApplied}` : ''}]\n${clipped}`
    })
    blocks.push(promptSection('brainstorm_conversation', chatLines.join('\n\n')))
  }

  const avoid = (Array.isArray(previousLabels) ? previousLabels : []).map(v => str(v).trim()).filter(Boolean).slice(0, 8)
  if (avoid.length > 0) {
    blocks.push(promptSection('avoid_previous_suggestions', 'Generate fresh angles different from: ' + avoid.join(' / ')))
  }

  blocks.push('Return strictly JSON: {"suggestions":[{"label":"<emoji + 4-10字>","text":"<18-75字具体提问>"}]}')
  return blocks.filter(Boolean).join('\n\n')
}

export function buildPlotCompassBrainstormPrompt(params) {
  const { compass: explicitCompass, chat, message = '' } = params
  const compass = readPlotCompass(explicitCompass ?? chat?.plotCompass)
  const base = buildPlotCompassMaterial({
    ...params,
    compass,
    scope: 'chat',
    includeRequest: false
  })
  const historyLines = compass.chatHistory.map(item =>
    `[${item.role === 'user' ? '玩家' : '罗盘助手'}${item.scopeApplied ? ` · 已更新${item.scopeApplied}` : ''}]\n${item.text}`
  )
  const blocks = [base]
  if (historyLines.length > 0) {
    blocks.push(promptSection('brainstorm_conversation', historyLines.join('\n\n')))
  }
  const latestText = decodeLiteralUnicodeEscapes(str(message)).trim().slice(0, 800)
  if (latestText) {
    const maxRoutes = compass.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES
    const limitHint = maxRoutes === 1
      ? 'If calling `plot_compass_submit`, provide 1 route per updated horizon.'
      : `If calling \`plot_compass_submit\`, provide ${Math.min(2, maxRoutes)}–${maxRoutes} distinct routes per updated horizon (at most ${maxRoutes}).`
    blocks.push(promptSection('latest_brainstorm_message', `Player says now:\n${latestText}\n\nRespond as the Story Co-pilot (discuss ideas by default; call \`plot_compass_submit\` only if the player explicitly asks to generate/update routes now. ${limitHint})`))
  }
  return blocks.filter(Boolean).join('\n\n')
}

export const PLOT_COMPASS_PROGRESS_SYSTEM = [
  'You are a strict story-beat progress & premise-validity verifier for an interactive story.',
  'Given the recent story text, pending plot beats / milestones, and active routes:',
  '1) Identify ONLY the beats/milestones that have ALREADY concretely happened or been achieved in the assistant story prose (`completed`), AND quote a verbatim 6–30 character excerpt from the assistant prose (`evidence`) proving each completed step.',
  '2) Identify ONLY routes whose core premise or causal foundation has been IRREVERSIBLY INVALIDATED / bypassed by the player\'s actual actions or settled events (`lapsed`), e.g. the player left the city or openly attacked the ally that an infiltration route depended on.',
  'Rules:',
  '- DRAMATIC EQUIVALENCE: Beats and milestones describe dramatic outcomes or state shifts rather than rigid choreography. If the characters achieved the SAME core narrative shift, revelation, or relationship turn through a different creative tactic or phrasing in the assistant prose, mark it `completed` and quote the verbatim prose `evidence` proving that outcome occurred.',
  '- STAGE COMPLETION: Short-term beats are multi-turn stages. When a pending step lists a completion signal (达成标志), mark it `completed` only once the prose shows that signal or a dramatically equivalent result; a stage that has merely begun, been attempted, or is still being contested is NOT completed.',
  '- Player intentions, thoughts, OOC planning, or unfulfilled promises that have NOT actually played out in the assistant story prose do NOT count as `completed`.',
  '- Every item in `completed` MUST have concrete verbatim `evidence` copied directly from `<recent_story_turns>` assistant prose (NOT from `<thinking>`, variable updates, or user wishes). If you cannot find verbatim prose evidence, do NOT mark it completed.',
  '- Do NOT mark a route as `lapsed` merely because it has not happened yet or progresses slowly; mark `lapsed` ONLY when its core premise is now contradictory or impossible.',
  '- Output ONLY a single valid JSON object with no extra commentary: {"completed":[{"key":"<key>","evidence":"<verbatim prose excerpt>"}],"lapsed":[{"horizon":"shortTerm"|"midTerm","routeId":"<id>","reason":"<brief reason>"}]} (use [] when empty).'
].join('\n')

const GROUNDING_STRIP_BLOCK_RE = /<(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)\b[^>]*>[\s\S]*?<\/(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)>|<!--[\s\S]*?-->/gi
const BRAINSTORM_SUGGESTIONS_BLOCK_RE = /<brainstorm_suggestions\b[^>]*>([\s\S]*?)<\/brainstorm_suggestions>/gi
const BRAINSTORM_SUGGESTIONS_UNCLOSED_RE = /<brainstorm_suggestions\b[^>]*>[\s\S]*$/i
const BRAINSTORM_STRIP_TAG_RE = /<\/?(?:thinking|thought|konatan_planning|draft_notes|logic_check|UpdateVariable|JSONPatch|mvu_update|analysis|brainstorm_suggestions)\b[^>]*>/gi
const GROUNDING_NOISE_RE = /[\s\p{P}\p{S}]+/gu

function parseJsonValueLenient(raw) {
  if (raw && typeof raw === 'object') return raw
  let source = str(raw).trim()
  if (!source) return null
  if (source.startsWith('```')) {
    const nl = source.indexOf('\n')
    if (nl >= 0) source = source.slice(nl + 1)
    if (source.endsWith('```')) source = source.slice(0, -3)
    source = source.trim()
  }
  try {
    return JSON.parse(source)
  } catch {}
  const objStart = source.indexOf('{')
  const objEnd = source.lastIndexOf('}')
  const arrStart = source.indexOf('[')
  const arrEnd = source.lastIndexOf(']')
  const candidates = []
  if (objStart >= 0 && objEnd > objStart) candidates.push({ start: objStart, slice: source.slice(objStart, objEnd + 1) })
  if (arrStart >= 0 && arrEnd > arrStart) candidates.push({ start: arrStart, slice: source.slice(arrStart, arrEnd + 1) })
  candidates.sort((a, b) => a.start - b.start)
  for (const cand of candidates) {
    try {
      return JSON.parse(cand.slice)
    } catch {}
  }
  return null
}

/**
 * 从脑暴助手原始回复末尾的 `<brainstorm_suggestions>` 区块中提取实时预测建议。
 */
export function extractBrainstormSuggestionsFromReply(rawText, options = {}) {
  const source = str(rawText)
  if (!source) return []
  let lastInner = ''
  BRAINSTORM_SUGGESTIONS_BLOCK_RE.lastIndex = 0
  let match
  while ((match = BRAINSTORM_SUGGESTIONS_BLOCK_RE.exec(source)) !== null) {
    lastInner = match[1]
  }
  if (!lastInner) return []
  const parsed = parseJsonValueLenient(lastInner)
  return normalizeBrainstormSuggestions(parsed, options)
}

/**
 * 解析轻量实时建议预测模型返回的 JSON 建议列表（兼容思考标签、代码块与数组/对象结构）。
 */
export function parseBrainstormSuggestionsResponse(rawText, options = {}) {
  const source = str(rawText).trim()
  if (!source) return []
  const fromTag = extractBrainstormSuggestionsFromReply(source, options)
  if (fromTag.length > 0) return fromTag
  const stripped = source
    .replace(/<(?:thinking|thought|analysis)\b[^>]*>[\s\S]*?<\/(?:thinking|thought|analysis)>/gi, '\n')
    .trim()
  const parsed = parseJsonValueLenient(stripped)
  return normalizeBrainstormSuggestions(parsed, options)
}

export function extractStoryProseForGrounding(text) {
  return str(text)
    .replace(GROUNDING_STRIP_BLOCK_RE, ' ')
    .replace(/<[^>]{1,40}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 清理脑暴助手回复中的思维链、实时建议块与内部控制标签，同时保留 Markdown 段落、列表与换行结构。
 */
export function cleanBrainstormReplyText(text) {
  return str(text)
    .replace(/\r\n?/g, '\n')
    .replace(GROUNDING_STRIP_BLOCK_RE, '\n')
    .replace(BRAINSTORM_SUGGESTIONS_UNCLOSED_RE, '')
    .replace(BRAINSTORM_STRIP_TAG_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function collectAssistantProseForGrounding(messagesOrChat, { maxMessages = 4 } = {}) {
  const messages = Array.isArray(messagesOrChat)
    ? messagesOrChat
    : (Array.isArray(messagesOrChat?.messages) ? messagesOrChat.messages : [])
  const chunks = []
  for (let i = messages.length - 1; i >= 0 && chunks.length < maxMessages; i--) {
    const msg = messages[i]
    if (!msg || msg.role !== 'assistant') continue
    const cleaned = extractStoryProseForGrounding(msg.sourceText ?? msg.text)
    if (cleaned) chunks.unshift(cleaned)
  }
  return chunks.join('\n')
}

function normalizeGroundingStr(value) {
  return str(value).toLowerCase().replace(GROUNDING_NOISE_RE, '')
}

/**
 * 校验核验器给出的证据引句是否真实存在于剥离思维链与变量块后的助手正文中。
 */
export function verifyCompassEvidenceInText(proseText, evidence) {
  const normProse = normalizeGroundingStr(extractStoryProseForGrounding(proseText))
  const rawEvidence = str(evidence).trim()
  const normEvidence = normalizeGroundingStr(rawEvidence)
  if (!normProse || normEvidence.length < 4) return false
  if (normProse.includes(normEvidence)) return true
  const clauses = rawEvidence
    .split(/[\n\r，。！？；：、…—,.!?;:\-]+/)
    .map(part => normalizeGroundingStr(part))
    .filter(part => part.length >= 6)
  return clauses.length > 0 && clauses.some(clause => normProse.includes(clause))
}

export function collectPendingCompassSteps(compassRaw) {
  const compass = readPlotCompass(compassRaw)
  const pending = []
  for (const [horizon, stepField] of [['shortTerm', 'beats'], ['midTerm', 'milestones']]) {
    const pinnedId = compass.pinned[horizon]
    const ordered = [...compass[horizon]].sort((a, b) => Number(b.id === pinnedId) - Number(a.id === pinnedId))
    for (const route of ordered) {
      const steps = Array.isArray(route[stepField]) ? route[stepField] : []
      for (let idx = 0; idx < steps.length; idx++) {
        if (steps[idx]?.done) continue
        pending.push({
          key: `${horizon}:${route.id}:${idx}`,
          horizon,
          routeId: route.id,
          routeTitle: route.title,
          pinned: route.id === pinnedId,
          stepIndex: idx,
          text: steps[idx].text,
          ...(steps[idx].doneWhen ? { doneWhen: steps[idx].doneWhen } : {})
        })
      }
    }
  }
  return pending
}

export function collectTrackableCompassRoutes(compassRaw) {
  const compass = readPlotCompass(compassRaw)
  const routes = []
  for (const horizon of ['shortTerm', 'midTerm']) {
    const pinnedId = compass.pinned[horizon]
    for (const route of compass[horizon]) {
      routes.push({
        horizon,
        routeId: route.id,
        title: route.title,
        summary: route.summary,
        causalBasis: route.causalBasis || '',
        pinned: route.id === pinnedId
      })
    }
  }
  return routes
}

export function buildPlotCompassProgressPrompt(messagesOrChat, pendingSteps, { fromTurn = 0, compass = null } = {}) {
  const messages = Array.isArray(messagesOrChat)
    ? messagesOrChat
    : (Array.isArray(messagesOrChat?.messages) ? messagesOrChat.messages : [])
  const turnBlocks = []
  for (let i = messages.length - 1; i >= 0 && turnBlocks.length < 6; i--) {
    const msg = messages[i]
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
    const turn = Number(msg.turn) || 0
    if (fromTurn > 0 && turn > 0 && turn < fromTurn && turnBlocks.length >= 2) break
    const rawText = msg.role === 'assistant'
      ? extractStoryProseForGrounding(msg.sourceText ?? msg.text)
      : str(msg.sourceText ?? msg.text).trim()
    if (!rawText) continue
    const clipped = rawText.length > 2400 ? rawText.slice(0, 1200) + '\n…\n' + rawText.slice(-1200) : rawText
    turnBlocks.unshift(`[${msg.role === 'user' ? '玩家' : '正文'} · 第${turn || '?'}轮]\n${clipped}`)
  }
  const stepLines = pendingSteps.map(item =>
    `- key="${item.key}" (${item.horizon === 'shortTerm' ? '今期节拍' : '中期里程碑'} · 路线「${item.routeTitle}」${item.pinned ? ' [玩家当前点亮]' : ''}): ${item.text}${item.doneWhen ? ` ｜ 达成标志：${item.doneWhen}` : ''}`
  ).join('\n')

  const trackableRoutes = compass
    ? collectTrackableCompassRoutes(compass)
    : Array.from(new Map(pendingSteps.map(item => [`${item.horizon}:${item.routeId}`, {
        horizon: item.horizon,
        routeId: item.routeId,
        title: item.routeTitle,
        summary: '',
        causalBasis: '',
        pinned: item.pinned
      }])).values())
  const routeLines = trackableRoutes.map(r =>
    `- horizon="${r.horizon}" routeId="${r.routeId}"${r.pinned ? ' [玩家当前点亮]' : ''}: 「${r.title}」${r.causalBasis ? ` | 因果前提: ${r.causalBasis}` : (r.summary ? ` | 简述: ${r.summary}` : '')}`
  ).join('\n')

  const sections = [
    promptSection('recent_story_turns', turnBlocks.join('\n\n')),
    promptSection('pending_steps', stepLines)
  ]
  if (routeLines) sections.push(promptSection('active_routes', routeLines))
  sections.push('Return strictly JSON: {"completed":[{"key":"...","evidence":"verbatim prose excerpt"}],"lapsed":[{"horizon":"shortTerm","routeId":"...","reason":"..."}]}')
  return sections.join('\n\n')
}

export function parsePlotCompassProgressOutcome(rawText, validKeys, validRoutes = [], options = {}) {
  const parsed = parseJsonLenient(rawText)
  const list = Array.isArray(parsed.completed) ? parsed.completed : []
  const allowed = new Set(validKeys)
  const proseText = typeof options?.proseText === 'string' ? options.proseText : ''
  const hasProseToVerify = proseText.trim().length > 0
  const requireEvidence = options?.requireEvidence === true

  const completed = []
  const seenKeys = new Set()
  const rejectedCompleted = []

  for (const item of list) {
    const isObj = Boolean(item && typeof item === 'object' && !Array.isArray(item))
    const key = str(isObj ? (item.key ?? item.stepKey ?? item.id) : item).trim()
    if (!key || !allowed.has(key) || seenKeys.has(key)) continue
    const evidence = isObj ? str(item.evidence ?? item.quote ?? item.excerpt).trim() : ''

    if (hasProseToVerify && (isObj || requireEvidence)) {
      if (!evidence || !verifyCompassEvidenceInText(proseText, evidence)) {
        rejectedCompleted.push({ key, evidence, reason: evidence ? 'evidence_not_grounded_in_prose' : 'missing_evidence' })
        continue
      }
    }
    seenKeys.add(key)
    completed.push(key)
  }

  const routeMap = new Map()
  for (const r of validRoutes) {
    if (r?.horizon && r?.routeId) routeMap.set(`${r.horizon}:${r.routeId}`, r)
  }
  const lapsed = []
  const seenRoutes = new Set()
  const rawLapsed = Array.isArray(parsed.lapsed) ? parsed.lapsed : []
  for (const entry of rawLapsed) {
    const obj = object(entry)
    if (!obj) continue
    const horizon = obj.horizon === 'midTerm' ? 'midTerm' : (obj.horizon === 'shortTerm' ? 'shortTerm' : '')
    const routeId = str(obj.routeId || obj.id).trim()
    const key = `${horizon}:${routeId}`
    if (!horizon || !routeId || seenRoutes.has(key)) continue
    if (routeMap.size > 0 && !routeMap.has(key)) continue
    seenRoutes.add(key)
    lapsed.push({
      horizon,
      routeId,
      reason: cleanText(obj.reason || obj.note || '玩家行动已改写原定前提', { maxLength: 100 })
    })
  }
  return {
    completed,
    lapsed,
    ...(rejectedCompleted.length > 0 ? { rejectedCompleted } : {})
  }
}

export function parsePlotCompassProgressResponse(rawText, validKeys, options = {}) {
  return parsePlotCompassProgressOutcome(rawText, validKeys, [], options).completed
}

export function applyPlotCompassAutoProgress(previousRaw, completedOrOutcome, { turn = 0, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevCheckedTurn = Math.max(next.basedOnTurn || 0, next.lastCheckedTurn || 0)
  const completedList = Array.isArray(completedOrOutcome)
    ? completedOrOutcome
    : (Array.isArray(completedOrOutcome?.completed) ? completedOrOutcome.completed : [])
  const lapsedInput = Array.isArray(completedOrOutcome)
    ? []
    : (Array.isArray(completedOrOutcome?.lapsed) ? completedOrOutcome.lapsed : [])
  const keySet = new Set(completedList)
  let newlyCompletedCount = 0
  let pinnedShortTouched = false

  for (const [horizon, stepField] of [['shortTerm', 'beats'], ['midTerm', 'milestones']]) {
    for (const route of next[horizon]) {
      const steps = Array.isArray(route[stepField]) ? route[stepField] : []
      for (let idx = 0; idx < steps.length; idx++) {
        const key = `${horizon}:${route.id}:${idx}`
        if (keySet.has(key) && !steps[idx].done) {
          steps[idx] = { ...steps[idx], done: true }
          newlyCompletedCount++
          if (horizon === 'shortTerm' && next.pinned.shortTerm === route.id) pinnedShortTouched = true
        }
      }
    }
  }

  const lapsedRoutes = []
  let pinnedShortLapsed = false
  let lapsedPinnedShortTitle = ''
  let lapsedPinnedShortReason = ''
  const resolvedTurn = Math.max(0, Number(turn) || 0)

  for (const entry of lapsedInput) {
    const horizon = entry?.horizon === 'midTerm' ? 'midTerm' : (entry?.horizon === 'shortTerm' ? 'shortTerm' : '')
    const routeId = str(entry?.routeId).trim()
    if (!horizon || !routeId) continue
    const idx = next[horizon].findIndex(r => r.id === routeId)
    if (idx < 0) continue
    const [removed] = next[horizon].splice(idx, 1)
    const reasonText = cleanText(entry?.reason || '玩家行动已改写原定前提', { maxLength: 100 })
    const wasPinned = next.pinned[horizon] === routeId
    if (wasPinned) next.pinned[horizon] = null
    if (horizon === 'shortTerm' && wasPinned) {
      pinnedShortLapsed = true
      lapsedPinnedShortTitle = removed.title
      lapsedPinnedShortReason = reasonText
    }
    next.archived = [...next.archived, {
      horizon,
      title: removed.title,
      reason: `前提失效：${reasonText}`,
      turn: resolvedTurn
    }].slice(-MAX_ARCHIVED)
    lapsedRoutes.push({ horizon, routeId, title: removed.title, reason: reasonText, wasPinned })
  }

  next.lastCheckedTurn = Math.max(next.lastCheckedTurn || 0, resolvedTurn)
  const pinnedShortRoute = next.pinned.shortTerm
    ? next.shortTerm.find(r => r.id === next.pinned.shortTerm) || null
    : null
  const pinnedShortHasPending = Boolean(
    pinnedShortRoute &&
    Array.isArray(pinnedShortRoute.beats) &&
    pinnedShortRoute.beats.some(step => !step.done)
  )
  const prevStalled = next.stalledTurns || 0
  if (!pinnedShortRoute || !pinnedShortHasPending || pinnedShortTouched || pinnedShortLapsed) {
    next.stalledTurns = 0
  } else if (resolvedTurn > prevCheckedTurn) {
    next.stalledTurns = Math.min(99, prevStalled + 1)
  }
  if (newlyCompletedCount > 0 || lapsedRoutes.length > 0 || next.stalledTurns !== prevStalled) {
    next.updatedAt = now
  }

  const pinnedShortCompleted = Boolean(
    pinnedShortTouched &&
    pinnedShortRoute &&
    Array.isArray(pinnedShortRoute.beats) &&
    pinnedShortRoute.beats.length > 0 &&
    pinnedShortRoute.beats.every(step => step.done === true)
  )

  return {
    compass: next,
    newlyCompletedCount,
    newlyLapsedCount: lapsedRoutes.length,
    lapsedRoutes,
    pinnedShortCompleted,
    completedPinnedShortTitle: pinnedShortCompleted ? pinnedShortRoute.title : '',
    pinnedShortLapsed,
    lapsedPinnedShortTitle,
    lapsedPinnedShortReason
  }
}
