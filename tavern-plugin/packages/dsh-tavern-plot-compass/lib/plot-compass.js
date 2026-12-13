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
export const PLOT_COMPASS_GOAL_HORIZON_LABELS = Object.freeze({ shortTerm: '短期', midTerm: '中期', longTerm: '长期' })
export const PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL = 100
export const PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH = 300
export const PLOT_COMPASS_MAX_GOAL_LENGTH = 1000
export const PLOT_COMPASS_MAX_GUIDANCE_LENGTH = Math.max(800, PLOT_COMPASS_MAX_GOAL_LENGTH + 400)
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

const str = value => (typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)))
const object = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null)
const copy = value => (value === undefined ? undefined : structuredClone(value))
const normalizePlotCompassPace = value => (PLOT_COMPASS_PACES.includes(value) ? value : 'natural')

export const promptSection = (tag, text) => (text === '' ? '' : `<${tag}>\n${text}\n</${tag}>`)
export const normalizePlotCompassStrength = value => (PLOT_COMPASS_STRENGTHS.includes(value) ? value : 'guided')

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

function normalizeBoundedInt(value, { min, max, emptyDefault }) {
  if (value === undefined || value === null || value === '' || value === false) return emptyDefault
  if (typeof value === 'boolean') return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= min ? Math.min(max, n) : null
}

function assertIntInRange(value, min, max, errorMessage) {
  if (typeof value === 'boolean' || value === null || (typeof value === 'string' && !value.trim())) {
    throw new Error(errorMessage)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error(errorMessage)
  return parsed
}

export function normalizePlotCompassAutoUpdateInterval(value) {
  return normalizeBoundedInt(value, { min: 0, max: PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL, emptyDefault: 0 })
}

export function normalizePlotCompassMaxRoutes(value) {
  return normalizeBoundedInt(value, { min: PLOT_COMPASS_MIN_MAX_ROUTES, max: PLOT_COMPASS_MAX_MAX_ROUTES, emptyDefault: PLOT_COMPASS_DEFAULT_MAX_ROUTES })
}

export function normalizePlotCompassAttachPreset(value) {
  if (value === undefined || value === null || value === '' || value === false || value === 'off') return 'off'
  if (value === true || value === 'game') return 'game'
  if (object(value)) {
    const presetPath = str(value.path).trim()
    if (presetPath) return { path: presetPath.slice(0, 300) }
  }
  return null
}

function cleanText(value, { card, chat, playerName, maxLength = 240 } = {}) {
  const userName = str(playerName || chat?.macroState?.userName).trim() || '你'
  const charName = str(card?.name).trim()
  const decoded = decodeLiteralUnicodeEscapes(str(value))
    .replace(/\{\{\s*(user|char)\s*\}\}/gi, (_match, name) => (String(name).toLowerCase() === 'user' ? userName : charName))
    .replace(/\s+/g, ' ')
    .trim()
  return maxLength > 0 && decoded.length > maxLength ? decoded.slice(0, maxLength).trim() : decoded
}

// 今期阶段的预计回合数（1–3）；旧版节拍没有这个字段时返回 0。
function stageTurns(step) {
  const n = Math.trunc(Number(object(step)?.turns))
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_STAGE_TURNS, n) : 0
}

function cleanSteps(rawSteps, options = {}, { stages = false } = {}) {
  const result = []
  const seen = new Set()
  for (const raw of Array.isArray(rawSteps) ? rawSteps : []) {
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
    const turns = stageTurns(item)
    const friction = cleanText(item?.friction, { ...options, maxLength: 100 })
    const doneWhen = cleanText(item?.doneWhen, { ...options, maxLength: 90 })
    result.push({ text, ...(turns ? { turns } : {}), ...(friction ? { friction } : {}), ...(doneWhen ? { doneWhen } : {}), done })
  }
  return result
}

function normalizeTag(rawTag, fallbackTitle, options = {}) {
  const cleaned = cleanText(rawTag, { ...options, maxLength: 10 }).replace(/^[【〔\[]+|[】〕\]]+$/g, '').trim()
  if (cleaned) return cleaned
  return cleanText(fallbackTitle, { ...options, maxLength: 6 }).replace(/[：:·—\-\s].*$/, '').trim() || '分支'
}

const normalizeCausalBasis = (item, options = {}) => cleanText(item.causalBasis || item.causal || item.premiseBasis, { ...options, maxLength: 100 })
const normalizeDiegeticOmen = (item, options = {}) => cleanText(item.diegeticOmen || item.worldWhisper || item.omen, { ...options, maxLength: 100 })

function commonRouteMeta(item, prefix, index, finalTitle, options) {
  const sourceHook = cleanText(item.sourceHook || item.hookSource, { ...options, maxLength: 16 })
  const novelTechnique = cleanText(item.novelTechnique || item.referenceTechnique, { ...options, maxLength: 96 })
  return {
    id: cleanText(item.id, { maxLength: 40 }) || `${prefix}-${index + 1}-${randomUUID().slice(0, 6)}`,
    tag: normalizeTag(item.tag || item.routeTag, finalTitle, options),
    title: finalTitle,
    ...(novelTechnique ? { novelTechnique } : {}),
    ...(sourceHook ? { sourceHook } : {})
  }
}

function normalizeShortRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const summary = cleanText(item.summary || item.description || item.premise, { ...options, maxLength: 180 })
  const beats = cleanSteps(item.beats || item.steps, options, { stages: true })
  if (!title && !summary && beats.length === 0) return null
  const finalTitle = title || (beats[0]?.text ? beats[0].text.slice(0, 18) : `近期方向 ${index + 1}`)
  const direction = cleanText(item.direction || item.angle, { ...options, maxLength: 32 })
  const causalBasis = normalizeCausalBasis(item, options)
  const sceneTrigger = cleanText(item.sceneTrigger || item.entryTrigger || item.catalyst, { ...options, maxLength: 90 })
  return {
    ...commonRouteMeta(item, 'st', index, finalTitle, options),
    ...(direction ? { direction } : {}),
    summary: summary || beats.map(b => b.text).join(' → '),
    ...(causalBasis ? { causalBasis } : {}),
    ...(sceneTrigger ? { sceneTrigger } : {}),
    beats: beats.length > 0 ? beats : [{ text: summary || finalTitle, done: false }]
  }
}

function normalizeMidRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const summary = cleanText(item.summary || item.conflict || item.description, { ...options, maxLength: 200 })
  const entryHook = cleanText(item.entryHook || item.trigger || item.entry, { ...options, maxLength: 120 })
  const milestones = cleanSteps(item.milestones || item.steps || item.beats, options)
  if (!title && !summary && milestones.length === 0) return null
  const finalTitle = title || `中期篇章 ${index + 1}`
  const direction = cleanText(item.direction || item.angle, { ...options, maxLength: 32 })
  const causalBasis = normalizeCausalBasis(item, options)
  const stakes = cleanText(item.stakes || item.payoffAndRisk, { ...options, maxLength: 140 })
  const diegeticOmen = normalizeDiegeticOmen(item, options)
  return {
    ...commonRouteMeta(item, 'mt', index, finalTitle, options),
    ...(direction ? { direction } : {}),
    summary: summary || entryHook || finalTitle,
    ...(causalBasis ? { causalBasis } : {}),
    ...(entryHook ? { entryHook } : {}),
    milestones: milestones.length > 0 ? milestones : [{ text: summary || finalTitle, done: false }],
    ...(stakes ? { stakes } : {}),
    ...(diegeticOmen ? { diegeticOmen } : {})
  }
}

function normalizeLongRoute(raw, index, options = {}) {
  const item = object(raw)
  if (!item) return null
  const title = cleanText(item.title || item.name, { ...options, maxLength: 40 })
  const vision = cleanText(item.vision || item.summary || item.ending || item.description, { ...options, maxLength: 220 })
  if (!title && !vision) return null
  const finalTitle = title || `远期终局 ${index + 1}`
  const tone = cleanText(item.tone || item.direction, { ...options, maxLength: 32 })
  const toneGuidance = cleanText(item.toneGuidance || item.antiSpoilerNote, { ...options, maxLength: 140 })
  const diegeticOmen = normalizeDiegeticOmen(item, options)
  const prerequisites = (Array.isArray(item.prerequisites) ? item.prerequisites : [])
    .map(entry => cleanText(typeof entry === 'string' ? entry : entry?.text, { ...options, maxLength: 90 }))
    .filter(Boolean)
    .slice(0, 3)
  return {
    ...commonRouteMeta(item, 'lt', index, finalTitle, options),
    ...(tone ? { tone } : {}),
    vision: vision || finalTitle,
    prerequisites,
    toneGuidance: toneGuidance || (tone ? `维持「${tone}」的长线叙事伏脉，渐进蓄力，不提前挑明终局结果` : ''),
    ...(diegeticOmen ? { diegeticOmen } : {})
  }
}

function mergeUniqueTags(primary, secondary, limit = MAX_ARCHETYPES) {
  const merged = [...primary]
  for (const tag of secondary) {
    if (merged.length >= limit) break
    if (!merged.some(existing => existing.toLowerCase() === tag.toLowerCase())) merged.push(tag)
  }
  return merged
}

export function normalizeArchetypeList(values, options = {}) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(values) ? values : []) {
    if (out.length >= MAX_ARCHETYPES) break
    const item = cleanText(raw, { ...options, maxLength: 20 })
    if (!item || seen.has(item.toLowerCase())) continue
    seen.add(item.toLowerCase())
    out.push(item)
  }
  return out
}

export function normalizePlotCompassGoalText(value, options = {}) {
  const maxLength = Number.isFinite(Number(options.maxLength)) && Number(options.maxLength) > 0
    ? Math.trunc(Number(options.maxLength))
    : MAX_GOAL_TEXT_LENGTH
  const cleaned = cleanText(value, { ...options, maxLength: 0 })
  const truncated = cleaned.length > maxLength
  const text = truncated ? cleaned.slice(0, maxLength).trim() : cleaned
  return {
    text,
    truncated,
    originalLength: cleaned.length,
    savedLength: text.length,
    maxLength,
    recommendedLength: PLOT_COMPASS_RECOMMENDED_GOAL_LENGTH
  }
}

export function normalizePlotCompassGoal(raw, options = {}) {
  const src = typeof raw === 'string' ? { text: raw, enabled: Boolean(raw.trim()) } : object(raw)
  if (!src) return { enabled: false, horizon: 'shortTerm', text: '' }
  const horizon = PLOT_COMPASS_HORIZONS.includes(src.horizon) ? src.horizon : 'shortTerm'
  const { text } = normalizePlotCompassGoalText(src.text, options)
  return { enabled: text ? (typeof src.enabled === 'boolean' ? src.enabled : true) : false, horizon, text }
}

export function activePlotCompassGoal(compassRaw) {
  const src = object(compassRaw)
  const goal = src && src.version === 1 && object(src.goal)
    ? normalizePlotCompassGoal(src.goal)
    : readPlotCompass(compassRaw).goal
  return goal?.enabled && goal?.text ? goal : null
}

export const emptyBrainstormSuggestions = () => ({ items: [], contextKey: '', updatedAt: 0 })

export function normalizeBrainstormSuggestions(rawItems, options = {}) {
  const list = Array.isArray(rawItems)
    ? rawItems
    : (Array.isArray(rawItems?.suggestions) ? rawItems.suggestions : (Array.isArray(rawItems?.items) ? rawItems.items : []))
  const out = []
  const seenLabels = new Set()
  const seenTexts = new Set()
  const fallbackLabel = text => (text.length > 16 ? text.slice(0, 15).trim() + '…' : text)
  for (const raw of list) {
    if (out.length >= MAX_BRAINSTORM_SUGGESTIONS) break
    let label = ''
    let text = ''
    if (typeof raw === 'string') {
      text = cleanText(raw, { ...options, maxLength: 200 })
      label = fallbackLabel(text)
    } else {
      const item = object(raw)
      if (!item) continue
      label = cleanText(item.label || item.title || item.short || '', { ...options, maxLength: 28 })
      text = cleanText(item.text || item.prompt || item.message || item.content || '', { ...options, maxLength: 200 })
      if (!label && text) label = fallbackLabel(text)
      if (!text && label) text = label
    }
    if (!label || !text) continue
    const lk = label.toLowerCase()
    const tk = text.toLowerCase()
    if (seenLabels.has(lk) || seenTexts.has(tk)) continue
    seenLabels.add(lk)
    seenTexts.add(tk)
    out.push({ label, text })
  }
  return out
}

export function normalizeBrainstormSuggestionsState(raw, options = {}) {
  const src = object(raw)
  if (!src) return emptyBrainstormSuggestions()
  const items = normalizeBrainstormSuggestions(src.items ?? src.suggestions, options)
  return {
    items,
    contextKey: items.length > 0 ? str(src.contextKey).trim().slice(0, 260) : '',
    updatedAt: items.length > 0 ? Math.max(0, Number(src.updatedAt) || 0) : 0
  }
}

export function emptyPlotCompass() {
  return {
    version: 1, updatedAt: 0, basedOnTurn: 0, lastCheckedTurn: 0, stalledTurns: 0,
    autoUpdateInterval: 0, maxRoutes: PLOT_COMPASS_DEFAULT_MAX_ROUTES,
    strength: 'guided', pace: 'natural', blindBox: false, attachPreset: 'off', customDirective: '',
    goal: { enabled: false, horizon: 'shortTerm', text: '' },
    novelRef: emptyNovelRef(),
    playArchetypes: [], customArchetypes: [], situationDigest: '',
    shortTerm: [], midTerm: [], longTerm: [],
    pinned: { shortTerm: null, midTerm: null, longTerm: null },
    archived: [], chatHistory: [], brainstormSuggestions: emptyBrainstormSuggestions()
  }
}

function normalizeCompassChatEntry(raw, index = 0) {
  const row = object(raw)
  const role = row?.role === 'assistant' ? 'assistant' : (row?.role === 'user' ? 'user' : '')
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
  const normList = (arr, fn) => (Array.isArray(arr) ? arr : []).map((item, i) => fn(item, i)).filter(Boolean).slice(0, maxRoutes)
  const shortTerm = normList(src.shortTerm, normalizeShortRoute)
  const midTerm = normList(src.midTerm, normalizeMidRoute)
  const longTerm = normList(src.longTerm, normalizeLongRoute)
  const rawPinned = object(src.pinned) || {}
  const resolvePin = (list, id) => {
    const target = str(id).trim()
    return target && list.some(item => item.id === target) ? target : null
  }
  const archived = (Array.isArray(src.archived) ? src.archived : []).map(entry => {
    const row = object(entry)
    if (!row) return null
    const title = cleanText(row.title, { maxLength: 40 })
    const reason = cleanText(row.reason, { maxLength: 140 })
    return title || reason ? {
      horizon: PLOT_COMPASS_HORIZONS.includes(row.horizon) ? row.horizon : 'shortTerm',
      title: title || '旧路线',
      reason,
      turn: Math.max(0, Number(row.turn) || 0)
    } : null
  }).filter(Boolean).slice(-MAX_ARCHIVED)
  const chatHistory = (Array.isArray(src.chatHistory) ? src.chatHistory : [])
    .map((entry, idx) => normalizeCompassChatEntry(entry, idx)).filter(Boolean).slice(-MAX_COMPASS_CHAT_MESSAGES)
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
    shortTerm, midTerm, longTerm,
    pinned: { shortTerm: pinnedShort, midTerm: resolvePin(midTerm, rawPinned.midTerm), longTerm: resolvePin(longTerm, rawPinned.longTerm) },
    archived, chatHistory,
    brainstormSuggestions: normalizeBrainstormSuggestionsState(src.brainstormSuggestions)
  }
}

function parseJsonValueLenient(raw, { objectOnly = false } = {}) {
  if (raw && typeof raw === 'object') {
    if (!objectOnly) return raw
    return Array.isArray(raw) ? {} : raw
  }
  let source = str(raw).trim()
  if (!source) return objectOnly ? {} : null
  if (source.startsWith('```')) {
    const nl = source.indexOf('\n')
    if (nl >= 0) source = source.slice(nl + 1)
    if (source.endsWith('```')) source = source.slice(0, -3)
    source = source.trim()
  }
  const accept = v => (!objectOnly || Boolean(object(v)))
  try {
    const parsed = JSON.parse(source)
    if (accept(parsed)) return parsed
  } catch {}
  const candidates = []
  const objStart = source.indexOf('{')
  const objEnd = source.lastIndexOf('}')
  if (objStart >= 0 && objEnd > objStart) candidates.push({ start: objStart, slice: source.slice(objStart, objEnd + 1) })
  if (!objectOnly) {
    const arrStart = source.indexOf('[')
    const arrEnd = source.lastIndexOf(']')
    if (arrStart >= 0 && arrEnd > arrStart) candidates.push({ start: arrStart, slice: source.slice(arrStart, arrEnd + 1) })
  }
  candidates.sort((a, b) => a.start - b.start)
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand.slice)
      if (accept(parsed)) return parsed
    } catch {}
  }
  return objectOnly ? {} : null
}

const parseJsonLenient = raw => parseJsonValueLenient(raw, { objectOnly: true })

const sProp = description => (description ? { type: 'string', description } : { type: 'string' })
const sReq = description => (description ? { type: 'string', minLength: 1, description } : { type: 'string', minLength: 1 })
const objSchema = (properties, required, description) => ({
  type: 'object', additionalProperties: false,
  ...(description ? { description } : {}),
  properties,
  ...(required ? { required } : {})
})

// 中期里程碑：一句有戏感的篇章级转折。
const STEP_ITEM_SCHEMA = Object.freeze(objSchema({
  text: sReq('12-26字的篇章转折短语（写活核心戏眼、关系翻盘或局面爆点，严禁写成空洞公文或说教总结，也不写死单一微操动作）'),
  done: { type: 'boolean' }
}, ['text']))

// 今期节拍：一轮演不完的推进阶段，带预计轮数、现场拉扯/变数与达成标志。
const SHORT_STAGE_SCHEMA = Object.freeze(objSchema({
  text: sReq('12-30字的阶段戏眼：本阶段要演出的关系拉扯、情绪爆点、打脸翻盘或局面转折（具体鲜活、让人想点开看，严禁写成“理性沟通/化解心结”类说教公文，也不锁死单个肢体动作）'),
  turns: {
    type: 'integer', minimum: 1, maximum: MAX_STAGE_TURNS,
    description: '本阶段预计占用的正文轮数（1-3），同一路线各阶段相加约 2-5 轮。干净利落的反转/打脸/爆点用 1；撩拨拉扯、闹剧升级、试探交锋、追逐或越界升温用 2-3'
  },
  friction: sReq('15-45字的现场变数或拉扯点：让本阶段一轮演不完、更有戏看或更上头的活因素（如对方嘴硬心软的反撩、醋意上头、差点被熟人撞破、离谱乌龙越描越黑、对手自作聪明挖坑、信息差或倒计时；须贴合本局真实基调，严禁为显得深刻硬塞苦情代价或说教挫折）'),
  doneWhen: sReq('12-35字的达成标志：正文出现什么可验证的结果才算本阶段完成（用于自动打勾；阶段开始、尝试或口头承诺都不算）'),
  done: { type: 'boolean' }
}, ['text', 'turns', 'friction', 'doneWhen']))

export function buildPlotCompassSubmitTool(maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES, { includeNovelCursorUpdate = false } = {}) {
  const limit = normalizePlotCompassMaxRoutes(maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  const minItems = Math.min(2, limit)
  const countDesc = limit === 1 ? '1 条' : (limit === 2 ? '2 条' : `最多 ${limit} 条（建议 ${Math.max(2, limit - 1)}-${limit} 条）`)
  const novelTechProp = sProp('可选：若本路线化用了参考小说骨架，用10-35字简述借用的叙事手法或冲突结构（不含剧透与原著专有名词）')
  const cursorProp = includeNovelCursorUpdate ? {
    novelCursorUpdate: objSchema({
      nextCursorUnit: { type: 'integer', minimum: 0, description: '更新后的当前游标单元下标（0-based）' },
      markAdaptedUnits: { type: 'array', items: { type: 'integer', minimum: 0 }, description: '本轮起已演完或正在消化的单元下标列表' },
      markSkippedUnits: { type: 'array', items: { type: 'integer', minimum: 0 }, description: '因玩家偏离而跳过的单元下标列表' },
      graftNote: sProp('15-80字简述本次游标推进或偏离嫁接理由')
    }, undefined, '仅在顺轨改编模式（track_arc）需要推进、跳过或重新嫁接小说游标时填写')
  } : {}
  return Object.freeze({
    name: PLOT_COMPASS_SUBMIT_TOOL_NAME,
    description: '提交今期（2-5轮）、中期（5-20轮）、长期（20+轮）的多路线剧情灵感规划。必须贴合当前人物卡与正文的真实基调、尺度、幽默感或爽点，给出情绪体验与玩法口味反差鲜明、让人手痒想玩的分支；严禁说教、心理辅导腔、强行三观升华或“冷静观察/理性协商”类无聊凑数。若上下文包含 <player_goal> 目标导向，整棵剧情树的所有分支路线必须殊途同归导向达成玩家设定的目标结果。',
    parameters: Object.freeze(objSchema({
      playArchetypes: {
        type: 'array', minItems: 1, maxItems: 4, items: { type: 'string', minLength: 1 },
        description: '识别出的 1-3 个贴合本局真实气质的游玩母题（如：情感拉扯、修罗场、搞笑整活、爽文打脸、恶役乐子、越界失控、悬疑暗算、副本探索、经营养成、高自由沙盒）'
      },
      situationDigest: sReq('一句话点出当前最有意思的张力焦点、微妙局势或待引爆的看点（不超过120字，不说教）'),
      shortTerm: {
        type: 'array', minItems, maxItems: limit,
        description: `今期规划（未来 2-5 轮）：${countDesc}情绪口味与玩法切口反差鲜明的近期路线（每条都要有让人想点开玩的鲜活戏眼，禁“冷静观察/理性沟通”凑数；每条由 2-3 个多轮推进阶段组成，阶段轮数相加约 2-5 轮）`,
        items: objSchema({
          id: sProp(),
          tag: sReq('2-6字有戏感的路线短签（将直接作为下一轮候选项角标，如：贴脸开大、顺水推舟、拱火吃瓜、反客为主、抓包修罗、将错就错）'),
          title: sReq('让人一看就想点的鲜活路线标题（忌公文/说教腔）'),
          direction: sProp('路线趣味/戏剧口味（如：直球上头、缺德拱火、尴尬修罗、爽快反杀、顺手薅羊毛）'),
          summary: sReq('一句话写活这条线的核心看点、反差或爽点（拒绝干巴巴的公文概括，也不锁死逐动作微操）'),
          causalBasis: sProp('现场引火点（一句话说明眼前哪句话、哪点私心或哪件东西让这出戏顺理成章开演，禁止无铺垫瞬移，也不要写成学术论证）'),
          sceneTrigger: sProp('备选破冰参考（12-35字）：仅当玩家被动空转时可供借用的一句鲜活引子或人物反应，不限制临场发挥'),
          beats: { type: 'array', minItems: 1, maxItems: 3, description: '2-3 个多轮推进阶段：每个阶段是一轮演不完的拉扯、升级或交锋周期，不是单个动作清单', items: SHORT_STAGE_SCHEMA },
          novelTechnique: novelTechProp,
          sourceHook: sProp('灵感来源标签（如：伏笔回收、世界书暗线、数值临界、原著主线、IF偏离、小说化用、顺轨改编）')
        }, ['tag', 'title', 'summary', 'beats'])
      },
      midTerm: {
        type: 'array', minItems, maxItems: limit,
        description: `中期规划（未来 5-20 轮）：${countDesc}风格反差鲜明的平行篇章弧（大胆升级、意外歪楼、欲望/乐子驱动支线或世界书暗线）`,
        items: objSchema({
          id: sProp(), tag: sReq(), title: sReq(), direction: sProp(), summary: sReq(),
          causalBasis: sProp('触发这个篇章的眼前秘密、人物私欲、执念或局势引子'),
          entryHook: sProp('开放式入线诱因（15-38字）：戳哪根软肋、顺哪条好奇心或借哪场意外就能自然拐进这个篇章'),
          milestones: { type: 'array', minItems: 1, maxItems: 4, items: STEP_ITEM_SCHEMA },
          stakes: sProp('看点回报与可能失控/翻车惹出的乐子或代价（贴合本局基调，不强塞苦情说教）'),
          diegeticOmen: sProp('无剧透的世界内自然细节或风声（贴合本局世界观，如未读消息、偷听到的八卦、反常眼神、奇怪传闻，供正文自然透出）'),
          novelTechnique: novelTechProp, sourceHook: sProp()
        }, ['tag', 'title', 'summary', 'milestones'])
      },
      longTerm: {
        type: 'array', minItems, maxItems: limit,
        description: `长期规划（20+ 轮至远期）：${countDesc}反差鲜明的远期走向或新常态蓝图（日常/恋爱/喜剧/沙盒卡写令人上头的关系蜕变或疯狂新日常，切忌强行拔高成拯救世界或悲情说教史诗）`,
        items: objSchema({
          id: sProp(), tag: sReq(), title: sReq(),
          tone: sProp('远期口味基调（贴合本局题材，如：全员修罗、共犯失控、爽快掀桌、鸡飞狗跳、暗中操盘、另立新规）'),
          vision: sReq('有吸引力的远期关系格局、疯批新常态或世界终局假想（严禁说教升华）'),
          prerequisites: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string', minLength: 1 } },
          toneGuidance: sProp('无剧透的前台氛围与戏感提示（仅供正文把握暗流气质，不暴露结局、不写说教口号）'),
          diegeticOmen: sProp('无剧透的远期征象或细微世界回响（贴合本局世界观），不提前剧透结局'),
          novelTechnique: novelTechProp, sourceHook: sProp()
        }, ['tag', 'title', 'vision'])
      },
      divergedNote: sProp('若此前点亮的路线因玩家实际行动已偏离分流，简述分流原因（无则留空）'),
      ...cursorProp
    }, ['playArchetypes', 'situationDigest', 'shortTerm', 'midTerm', 'longTerm']))
  })
}

export const PLOT_COMPASS_SUBMIT_TOOL = buildPlotCompassSubmitTool(PLOT_COMPASS_DEFAULT_MAX_ROUTES)

export function buildPlotCompassChatSubmitTool(maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES, options = {}) {
  const baseTool = buildPlotCompassSubmitTool(maxRoutes, options)
  return Object.freeze({
    name: PLOT_COMPASS_SUBMIT_TOOL_NAME,
    description: '仅当玩家明确要求生成、修改、重推或替换剧情路线时调用此工具；支持通过 targetScope 指定只刷新某一个时间层级（如 shortTerm / midTerm / longTerm）或 all。',
    parameters: Object.freeze(objSchema({
      targetScope: {
        type: 'string', enum: ['shortTerm', 'midTerm', 'longTerm', 'all'],
        description: '本次要更新的时间层级。只改动某一层时选对应层级，未选中的层级会完整保留玩家已有路线。'
      },
      ...baseTool.parameters.properties
    }, ['targetScope']))
  })
}

export const PLOT_COMPASS_CHAT_SUBMIT_TOOL = buildPlotCompassChatSubmitTool(PLOT_COMPASS_DEFAULT_MAX_ROUTES)

export function parsePlotCompassSubmission(rawArgs, { scope = 'all', card, chat, playerName, maxRoutes = PLOT_COMPASS_DEFAULT_MAX_ROUTES } = {}) {
  const isEmptyInput = rawArgs === undefined || rawArgs === null || (typeof rawArgs === 'string' && !rawArgs.trim())
  const parsedValue = isEmptyInput ? {} : parseJsonValueLenient(rawArgs, { objectOnly: false })
  if (!isEmptyInput && !object(parsedValue)) {
    throw new Error(`${PLOT_COMPASS_SUBMIT_TOOL_NAME} 字段校验失败：工具参数不是有效 JSON 对象`)
  }
  const payload = object(parsedValue) || {}
  const opts = { card, chat, playerName }
  const limit = normalizePlotCompassMaxRoutes(maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  const minRequired = Math.min(2, limit)
  const rawTargetScope = payload.targetScope
  const hasTargetScope = rawTargetScope !== undefined && rawTargetScope !== null && str(rawTargetScope).trim() !== ''
  const requestedTarget = PLOT_COMPASS_SCOPES.includes(rawTargetScope) ? rawTargetScope : ''
  const effectiveScope = scope === 'chat' ? (requestedTarget || 'all') : (PLOT_COMPASS_SCOPES.includes(scope) ? scope : 'all')

  const norm = (arr, fn) => (Array.isArray(arr) ? arr : []).map((item, i) => fn(item, i, opts)).filter(Boolean).slice(0, limit)
  const shortTerm = norm(payload.shortTerm, normalizeShortRoute)
  const midTerm = norm(payload.midTerm, normalizeMidRoute)
  const longTerm = norm(payload.longTerm, normalizeLongRoute)

  const issues = []
  if (scope === 'chat' && hasTargetScope && !requestedTarget) {
    issues.push(`targetScope 无效（收到 "${str(rawTargetScope).trim().slice(0, 32)}"，应为 shortTerm / midTerm / longTerm / all）`)
  }
  const missingScopes = []
  for (const [key, list, label] of [
    ['shortTerm', shortTerm, '今期规划（shortTerm）'],
    ['midTerm', midTerm, '中期规划（midTerm）'],
    ['longTerm', longTerm, '长期规划（longTerm）']
  ]) {
    if ((effectiveScope === 'all' || effectiveScope === key) && list.length < minRequired) {
      const rawField = payload[key]
      if (rawField === undefined || rawField === null) {
        missingScopes.push(`${label}缺少 ${key} 字段`)
      } else if (!Array.isArray(rawField)) {
        missingScopes.push(`${label}的 ${key} 字段应为数组`)
      } else if (rawField.length === 0) {
        missingScopes.push(`${label}的 ${key} 路线为空（至少需要 ${minRequired} 条）`)
      } else {
        missingScopes.push(`${label}的 ${key} 有效路线不足（当前 ${list.length} 条，至少需要 ${minRequired} 条，请检查路线必填字段）`)
      }
    }
  }
  if (missingScopes.length > 0 && scope === 'chat' && !hasTargetScope) {
    issues.push('缺少 targetScope 字段（未指定时默认按 all 校验全部层级）')
  }
  issues.push(...missingScopes)
  if (issues.length > 0) {
    throw new Error(`${PLOT_COMPASS_SUBMIT_TOOL_NAME} 字段校验失败：${issues.join('；')}`)
  }

  return {
    targetScope: effectiveScope,
    playArchetypes: normalizeArchetypeList(payload.playArchetypes, opts),
    situationDigest: cleanText(payload.situationDigest, { ...opts, maxLength: 240 }),
    shortTerm, midTerm, longTerm,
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
  if (fresh) {
    next.pinned = { shortTerm: null, midTerm: null, longTerm: null }
    next.stalledTurns = 0
  }
  if (submitted.situationDigest) next.situationDigest = submitted.situationDigest
  if (submitted.playArchetypes?.length) {
    next.playArchetypes = mergeUniqueTags(prev.customArchetypes, submitted.playArchetypes)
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
    if (!prevPinnedId) return
    // 优先按保留 id 匹配；若模型重生成了 id，则按同标签或同标题对齐。
    const matched = incoming.find(item => item.id === prevPinnedId)
      || (prevPinnedRoute && incoming.find(item => item.title === prevPinnedRoute.title || item.tag === prevPinnedRoute.tag))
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
        next.archived = [...next.archived, { horizon, title: prevPinnedRoute.title, reason: submitted.divergedNote, turn: next.basedOnTurn }].slice(-MAX_ARCHIVED)
      }
    }
  }

  for (const h of scope === 'all' ? PLOT_COMPASS_HORIZONS : (PLOT_COMPASS_HORIZONS.includes(scope) ? [scope] : [])) {
    updateHorizon(h)
  }
  if (submitted.novelCursorUpdate && next.novelRef?.enabled && next.novelRef?.mode === 'track_arc') {
    next.novelRef = applyNovelCursorUpdate(next.novelRef, submitted.novelCursorUpdate, novelTotalUnits)
  }
  return readPlotCompass(next)
}

function mutatePin(previousRaw, { horizon, routeId, exact = false, now = Date.now() } = {}) {
  if (!PLOT_COMPASS_HORIZONS.includes(horizon)) throw new Error('无效的规划层级：' + str(horizon))
  const next = readPlotCompass(previousRaw)
  const target = str(routeId).trim()
  const prevShort = next.pinned.shortTerm
  if (!target) {
    next.pinned[horizon] = null
  } else if (next[horizon].some(item => item.id === target)) {
    next.pinned[horizon] = exact ? target : (next.pinned[horizon] === target ? null : target)
  } else if (!exact) {
    throw new Error('未找到对应的剧情路线，请刷新面板后重试')
  }
  if (horizon === 'shortTerm' && (!exact || next.pinned.shortTerm !== prevShort)) next.stalledTurns = 0
  next.updatedAt = now
  return next
}

export const applyPlotCompassPin = (previousRaw, opts = {}) => mutatePin(previousRaw, { ...opts, exact: false })
export const setPlotCompassPin = (previousRaw, opts = {}) => mutatePin(previousRaw, { ...opts, exact: true })

export function applyPlotCompassStepToggle(previousRaw, { horizon, routeId, stepIndex, now = Date.now() } = {}) {
  if (!['shortTerm', 'midTerm'].includes(horizon)) throw new Error('只有今期和中期路线包含可勾选节点')
  const next = readPlotCompass(previousRaw)
  const route = next[horizon].find(item => item.id === str(routeId))
  if (!route) throw new Error('未找到对应的剧情路线')
  const steps = Array.isArray(route[horizon === 'shortTerm' ? 'beats' : 'milestones']) ? route[horizon === 'shortTerm' ? 'beats' : 'milestones'] : []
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
  next.playArchetypes = mergeUniqueTags(cleaned, next.playArchetypes)
  next.updatedAt = now
  return next
}

export function applyPlotCompassGoal(previousRaw, { text, horizon, enabled, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevGoal = next.goal || { enabled: false, horizon: 'shortTerm', text: '' }
  let nextHorizon = prevGoal.horizon
  if (horizon !== undefined) {
    if (!PLOT_COMPASS_HORIZONS.includes(horizon)) throw new Error('无效的目标跨度选项：' + str(horizon))
    nextHorizon = horizon
  }
  const nextText = text !== undefined ? normalizePlotCompassGoalText(text).text : prevGoal.text
  if (!nextText && enabled === true) throw new Error('请先输入目标内容后再开启目标导向')
  next.goal = {
    enabled: !nextText ? false : (enabled !== undefined ? Boolean(enabled) : (text !== undefined ? true : prevGoal.enabled)),
    horizon: nextHorizon,
    text: nextText
  }
  next.updatedAt = now
  return next
}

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
  if (blindBox !== undefined) next.blindBox = Boolean(blindBox)
  if (attachPreset !== undefined) {
    const normalizedPreset = normalizePlotCompassAttachPreset(attachPreset)
    if (!normalizedPreset) throw new Error('无效的附加预设配置')
    next.attachPreset = normalizedPreset
  }
  if (customDirective !== undefined) next.customDirective = cleanText(customDirective, { maxLength: MAX_CUSTOM_DIRECTIVE_LENGTH })
  if (autoUpdateInterval !== undefined) {
    next.autoUpdateInterval = assertIntInRange(autoUpdateInterval, 0, PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL, `自动更新间隔须为 0–${PLOT_COMPASS_MAX_AUTO_UPDATE_INTERVAL} 的整数（0 表示关闭）`)
  }
  if (maxRoutes !== undefined) {
    next.maxRoutes = assertIntInRange(maxRoutes, PLOT_COMPASS_MIN_MAX_ROUTES, PLOT_COMPASS_MAX_MAX_ROUTES, `剧情规划条目上限须为 ${PLOT_COMPASS_MIN_MAX_ROUTES}–${PLOT_COMPASS_MAX_MAX_ROUTES} 的整数`)
    next = readPlotCompass(next)
  }
  if (goal !== undefined) {
    next = applyPlotCompassGoal(next, { ...(typeof goal === 'string' ? { text: goal } : (object(goal) || { text: '', enabled: false })), now })
  }
  next.updatedAt = now
  return next
}

export function applyPlotCompassNovelRef(previousRaw, patch = {}, { totalUnits = 0, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevRef = next.novelRef || emptyNovelRef()
  const src = object(patch) || {}
  const mode = src.mode !== undefined
    ? (NOVEL_REF_MODES.includes(src.mode) ? src.mode : (() => { throw new Error('无效的小说参考模式：' + str(src.mode)) })())
    : prevRef.mode
  const weight = src.weight !== undefined
    ? (NOVEL_REF_WEIGHTS.includes(src.weight) ? src.weight : (() => { throw new Error('无效的小说参考比重：' + str(src.weight)) })())
    : prevRef.weight

  const blueprintId = src.blueprintId !== undefined ? cleanText(src.blueprintId, { maxLength: 64 }) : prevRef.blueprintId
  const shouldReset = (src.blueprintId !== undefined && blueprintId !== prevRef.blueprintId) || src.resetProgress === true
  let cursorUnit = shouldReset ? 0 : prevRef.cursorUnit
  if (src.cursorUnit !== undefined) {
    cursorUnit = assertIntInRange(src.cursorUnit, 0, Number.MAX_SAFE_INTEGER, '参考游标单元序号须为非负整数')
  }
  if (totalUnits > 0) cursorUnit = Math.max(0, Math.min(totalUnits - 1, cursorUnit))
  if (!blueprintId && src.enabled === true) throw new Error('请先从全局骨架库选择一本参考小说后再开启')

  next.novelRef = normalizeNovelRef({
    enabled: !blueprintId ? false : (src.enabled !== undefined ? Boolean(src.enabled) : prevRef.enabled),
    blueprintId, mode, weight, cursorUnit,
    adaptedUnits: shouldReset ? [] : [...prevRef.adaptedUnits],
    skippedUnits: shouldReset ? [] : [...prevRef.skippedUnits],
    graftNote: shouldReset ? '' : prevRef.graftNote
  })
  next.updatedAt = now
  return next
}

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

export function clearPlotCompassChat(previousRaw, { now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  next.chatHistory = []
  next.brainstormSuggestions = emptyBrainstormSuggestions()
  next.updatedAt = now
  return next
}

export function buildBrainstormSuggestionContextKey(compassRaw, { latestTurn = 0, focusedRoute = null } = {}) {
  const compass = readPlotCompass(compassRaw)
  const turn = Math.max(0, Number(latestTurn) || 0, Number(compass.basedOnTurn) || 0)
  const lastMsgId = compass.chatHistory.length > 0 ? str(compass.chatHistory[compass.chatHistory.length - 1]?.id) : ''
  const focusHorizon = PLOT_COMPASS_HORIZONS.includes(focusedRoute?.horizon) ? focusedRoute.horizon : ''
  const focusRouteId = focusHorizon ? str(focusedRoute?.routeId).trim() : ''
  const focusKey = focusHorizon && focusRouteId ? `${focusHorizon}:${focusRouteId}` : ''
  const goal = activePlotCompassGoal(compass)
  const goalKey = goal ? `${goal.horizon}:${goal.text.slice(0, 32)}` : ''
  const pinnedKey = `${compass.pinned.shortTerm || ''},${compass.pinned.midTerm || ''},${compass.pinned.longTerm || ''}`
  return `t:${turn}|m:${lastMsgId}|f:${focusKey}|g:${goalKey}|p:${pinnedKey}|d:${str(compass.situationDigest).slice(0, 32)}`
}

export function activePlotCompassRoutes(compassRaw) {
  const compass = readPlotCompass(compassRaw)
  const pick = horizon => (compass.pinned[horizon] ? compass[horizon].find(item => item.id === compass.pinned[horizon]) || null : null)
  return { compass, shortTerm: pick('shortTerm'), midTerm: pick('midTerm'), longTerm: pick('longTerm') }
}

export function isPlotCompassEnabled(source) {
  if (!source || typeof source !== 'object') return false
  return typeof source.enabled === 'boolean' ? source.enabled : source?.backgroundTasks?.plotCompass === true
}

function resolveEnabledSource(source) {
  if (!source) return null
  if ((Object.hasOwn(source, 'enabled') || Object.hasOwn(source, 'backgroundTasks')) && !isPlotCompassEnabled(source)) return null
  if (source.mode && !['story', 'script'].includes(source.mode)) return null
  const active = activePlotCompassRoutes(source.compass ?? source.plotCompass ?? source)
  return { ...active, activeGoal: activePlotCompassGoal(active.compass) }
}

/**
 * 仅从当前已点亮的剧情罗盘路线中提取纯剧情语义片段用于世界书关键词扫描，不含系统引导语。
 */
export function plotCompassWorldbookScanText(source) {
  const ctx = resolveEnabledSource(source)
  if (!ctx) return ''
  const { compass, shortTerm, midTerm, longTerm, activeGoal } = ctx
  if (!shortTerm && !midTerm && !longTerm && !compass.customDirective && !activeGoal) return ''
  const nextMid = (midTerm?.milestones || []).find(step => !step.done)?.text
  const nextStage = (shortTerm?.beats || []).find(step => !step.done)
  return [
    activeGoal?.text,
    longTerm?.title, longTerm?.tone, longTerm?.diegeticOmen,
    midTerm?.title, midTerm?.summary, midTerm?.entryHook, midTerm?.diegeticOmen, nextMid,
    shortTerm?.title, shortTerm?.summary, shortTerm?.sceneTrigger, nextStage?.text, nextStage?.friction,
    compass.customDirective
  ].filter(Boolean).join('\n')
}

function isNativeFallbackWorldbookEntry(entry = {}) {
  const body = str(entry.content)
  const comment = str(entry.comment || entry.title)
  return /^@@/m.test(body)
    || /\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT/.test(body + '\n' + comment)
    || /<%|%>/.test(body)
    || /<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b/i.test(body)
    || /\[(?:initvar|initialvariables|mvu[_ -](?!plot\]))/i.test(comment)
    || (entry.constant === true && /\[mvu[_ -]plot\]/i.test(comment))
    || entry.mvu === true
    || /^\[?(?:mvu|变量更新)/i.test(comment)
}

export function extractDormantWorldbookHooks(entries = [], context = {}, { limit = 8 } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const triggeredTitles = new Set()
  const addTitle = v => { const n = str(v).trim(); if (n) triggeredTitles.add(n.toLowerCase()) }
  if (Array.isArray(context?.activatedWorldbookTitles)) context.activatedWorldbookTitles.forEach(addTitle)
  const recall = object(context?.lastWorldBookRecall) || object(context?.preparedWorldBook)
  for (const item of Array.isArray(recall?.activated) ? recall.activated : []) {
    addTitle(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid)
  }
  for (const key of Object.keys(object(context?.worldBookReads) || {})) triggeredTitles.add(key.toLowerCase())

  const candidates = []
  for (const entry of entries) {
    if (!entry || entry.enabled === false || entry.constant === true || entry.channel === 'prefix' || entry.channel === 'tail') continue
    if (isNativeFallbackWorldbookEntry(entry)) continue
    const title = str(entry.title || entry.comment).trim()
    const keys = (Array.isArray(entry.primaryKeys) ? entry.primaryKeys : (Array.isArray(entry.keys) ? entry.keys : []))
      .map(k => str(k).trim()).filter(Boolean).slice(0, 4)
    const content = str(entry.content).replace(/\{\{\s*[!?~#/>]*\s*\/\/[^{}]*\}\}/g, '').replace(/\s+/g, ' ').trim()
    if (!content || content.length < 15 || (title && triggeredTitles.has(title.toLowerCase()))) continue
    candidates.push({ title: title || keys[0] || '未命名设定', keys, snippet: content.length > 140 ? content.slice(0, 140) + '…' : content })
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

const STAGE_RHYTHM = Object.freeze({
  foreshadow: '本轮只在当前阶段内蓄势与试探，让现场拉扯或变数浮出水面，不急于触达达成标志，更不要碰后续阶段。',
  natural: '本轮只演当前阶段内的一个回合：让现场变数或人物拉扯自然起戏（对方按自身真实性格、私心、口是心非或现场意外接招，把情绪张力、幽默反差或交锋感演活，不必为了显得深刻硬塞苦情代价），推进到下一个小转折即止；达成标志出现前不要收束本阶段，更不要在一轮内连跳后续阶段。',
  climax: '可以把当前阶段压缩到本轮内引爆完成，但现场的拉扯感、反差或变数必须在正文里真实演出来，不要连跳后续阶段。'
})

const stallThreshold = step => Math.max(2, stageTurns(step))

function arcPhaseRoleLabel(index, total) {
  if (total <= 1 || index < 0) return ''
  if (index === total - 1) return '篇章收束高潮'
  if (total >= 3 && index === total - 2) return '核心抉择拐点'
  return index === 0 ? '入线铺垫' : '冲突升级'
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

export function plotCompassBodyText(compassRaw, { blueprint = null } = {}) {
  const { compass, shortTerm, midTerm, longTerm } = activePlotCompassRoutes(compassRaw)
  const activeGoal = activePlotCompassGoal(compass)
  const novelBodyGuide = blueprint ? buildNovelBodyGuidance(blueprint, compass.novelRef, { blindBox: compass.blindBox }) : ''
  if (!shortTerm && !midTerm && !longTerm && !compass.customDirective && !activeGoal && !novelBodyGuide) return ''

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
    const stalled = compass.stalledTurns || 0
    const plannedTurns = stageTurns(stage)
    const stageTurn = stalled + 1
    const stageDue = plannedTurns > 0 && stageTurn >= plannedTurns
    const targetLabel = strength === 'strict' ? (plannedTurns > 0 && !stageDue ? '本轮必推阶段' : '本轮必达目标') : '本轮推进目标'
    const chain = formatCompassStepChain(beats, { activeLabel: targetLabel })
    lines.push(`- 今期锚定路线「${shortTerm.title}」(routeTag="${shortTerm.tag}")：${chain || nextBeat}${shortTerm.causalBasis ? ` ｜ 因果锚点：${shortTerm.causalBasis}` : ''}`)
    if (plannedTurns > 0) {
      lines.push([
        `  · 当前阶段「${stage.text}」：预计 ${plannedTurns} 轮，本轮为第 ${stageTurn} 轮`,
        stage.friction ? `阻力/变数：${stage.friction}` : '',
        stage.doneWhen ? `达成标志：${stage.doneWhen}` : ''
      ].filter(Boolean).join(' ｜ '))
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
      lines.push(`- 中期锚定篇章「${midTerm.title}」(routeTag="${midTerm.tag}")：${midTerm.summary} ｜ 【▶ ${strength === 'strict' ? '本轮入线必达切口' : '本轮推进目标'}${phaseNote}：${midTerm.entryHook || nextMilestone}】（逐步推进当前阶段，切勿在一轮内跳完后续章节里程碑）${omenHint}`)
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
    lines.push(
      '- 目标锁定与手段开放：罗盘锁定的是「戏剧意图与关系/局势转折（What）」，而非死板的动作剧本（How）。具体采用何种肢体互动、对白锋芒或现场道具达成该推进，完全服从本轮玩家选定的演出方式与在场人物的即时反应，切勿无视当前站位生搬硬套字面表述。',
      '- 场外涟漪演绎许可：当玩家既往抉择或既定事件已在场外牵动上述路线因果时，可通过简短视角切镜、信使书信、不速之客或耳闻风声直接呈现场外局势推进，但不得越权替玩家做出尚未发生的主观抉择。'
    )
    if (strength !== 'soft') {
      lines.push('- 沉浸场景例外：玩家正沉浸于战斗交锋、亲密互动或深度情感交流时，推进让位于场景本身——只在场景内部推进或暂缓当前阶段，不为赶进度强行切场、插入外部打断或替玩家收束场景。')
    }
  }
  if (novelBodyGuide) lines.push(novelBodyGuide)
  if (compass.customDirective) lines.push(`- 玩家微调导演要求（在不违背现场事实前提下优先贯彻）：${compass.customDirective}`)
  if (strength !== 'soft' && (shortTerm || midTerm || compass.customDirective || activeGoal || novelBodyGuide)) {
    lines.push(
      '- 戏感优先与反说教：把罗盘当成助兴的剧本火药，而不是考纲任务——顺着本局真实氛围与角色活人感去写（该撩就撩、该逗就逗、该爽就爽、该翻车就翻车），严禁借推进剧情之名让角色突然开始说教、讲大道理、做心理辅导或强行价值升华。',
      '- 落笔前构思检核：在构思阶段（含思维链或 submit_story 的 think 参数）先敲定「玩家本轮输入 × 上述推进目标」最自然有戏的衔接点（由谁、借什么现场契机接招；贴合当前气氛与玩家已写定的动作/检定结果决定本轮走向；当前阶段本轮推到哪一步；段尾落在哪个让人想继续点下去的钩子），再动笔输出正文。'
    )
  }
  return promptSection('plot_compass', lines.join('\n'))
}

function makeCompassSection(chat, render, options = {}) {
  if (!chat || !['story', 'script'].includes(chat.mode || 'story') || !isPlotCompassEnabled(chat)) return null
  const text = render(chat.plotCompass, options)
  return text ? { kind: 'plot-compass', required: false, text } : null
}

export const plotCompassBodySection = (chat, options = {}) => makeCompassSection(chat, plotCompassBodyText, options)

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
    const friction = stage?.friction ? ` | live friction in this stage: ${stage.friction}` : ''
    const mandate = strength === 'strict'
      ? 'Ensure the top 2 featured/actor choices directly trigger or confront this beat via contrasting live tactics (e.g. direct pressure vs. subtle baiting / NPC initiative)!'
      : 'Offer 1–2 distinct, creatively varied tactics that advance toward this intent (spanning different emotional or physical angles rather than repeating one literal action)!'
    lines.push(`- [PRIMARY PINNED INTENT] tag="${pinnedShort.tag}" (${pinnedShort.title}): target shift → ${stage?.text || pinnedShort.summary}${friction}. ${mandate}${stage?.friction ? ' Let at least one of them work against or around that friction instead of skipping past it.' : ''}`)
    for (const alt of compass.shortTerm.filter(item => item.id !== pinnedShort.id).slice(0, 2)) {
      lines.push(`- [Optional pivot tag] tag="${alt.tag}"${alt.direction ? ` [${alt.direction}]` : ''}: ${alt.title} (tag only if a natural choice pivots this way; do not force)`)
    }
  } else if (compass.shortTerm.length > 0) {
    lines.push('- Unpinned compass tags (invent organic choices from the latest scene first; attach a `routeTag` ONLY when an organic choice naturally aligns with one of these angles—do NOT force every route into the menu):')
    for (const route of compass.shortTerm.slice(0, compass.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES)) {
      lines.push(`  · tag="${route.tag}"${route.direction ? ` [${route.direction}]` : ''}: ${route.title}`)
    }
  }
  if (pinnedMid) {
    const hook = pinnedMid.entryHook || (pinnedMid.milestones || []).find(step => !step.done)?.text || pinnedMid.summary
    const omen = pinnedMid.diegeticOmen ? ` | Ambient in-world ripple (optional inspiration for event/scene): ${pinnedMid.diegeticOmen}` : ''
    lines.push(`- [Pinned Mid-Term Arc: ${pinnedMid.title}] tag="${pinnedMid.tag}": open entry thread "${hook}".${omen}`)
  } else if (pinnedLong?.diegeticOmen) {
    lines.push(`- [Long-Term In-World Omen] tag="${pinnedLong.tag}": ambient whisper "${pinnedLong.diegeticOmen}"`)
  }
  if (novelCandidateGuide) lines.push(novelCandidateGuide)
  lines.push('- Free-improvisation quota: Always keep at least 1–2 `actors` / `featured` choices completely UNTAGGED and unbound by any compass route—purely improvising on immediate character chemistry, micro-expressions, cheeky impulses, or unexpected scene details. NEVER generate preachy, therapy-speak, or passive "observe calmly / talk it out rationally" filler choices.')
  return promptSection('plot_compass_candidates', lines.join('\n'))
}

export const plotCompassCandidateSection = (chat, options = {}) => makeCompassSection(chat, plotCompassCandidateText, options)

export function plotCompassSettlementNote(source) {
  const ctx = resolveEnabledSource(source)
  if (!ctx) return ''
  const { compass, shortTerm, midTerm, activeGoal } = ctx
  if (!shortTerm && !midTerm && !compass.customDirective && !activeGoal) return ''
  const focus = [
    activeGoal ? `目标导向〔${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}〕：「${activeGoal.text}」` : '',
    shortTerm ? `近期路线「${shortTerm.title}」（当前节拍：${(shortTerm.beats || []).find(step => !step.done)?.text || shortTerm.summary}）` : '',
    midTerm ? `中期篇章「${midTerm.title}」（阶段焦点：${(midTerm.milestones || []).find(step => !step.done)?.text || midTerm.summary}）` : '',
    compass.customDirective ? `微调关注：${compass.customDirective}` : ''
  ].filter(Boolean)
  return '玩家当前在剧情罗盘中锚定了以下推进方向：' + focus.join('；') + '。若本轮正文中已出现与之相关的现场线索、异响动静、人物意图变化或未决悬念，请在更新现场状态（posture）时优先保留这些细节，避免浓缩时遗漏（切勿把正文尚未发生的未来规划写进当前现场状态）。'
}

export function plotCompassCompactionNote(source) {
  const ctx = resolveEnabledSource(source)
  if (!ctx) return ''
  const { shortTerm, midTerm, longTerm, activeGoal } = ctx
  if (!shortTerm && !midTerm && !longTerm && !activeGoal) return ''
  const items = [
    activeGoal ? `目标导向〔${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}〕：${activeGoal.text}` : '',
    shortTerm ? `近期锚定方向「${shortTerm.title}」：${shortTerm.summary}` : '',
    midTerm ? `中期锚定篇章「${midTerm.title}」：${midTerm.summary}` : '',
    longTerm ? `长期基调方向「${longTerm.title}」（${longTerm.tone || '远期伏脉'}）` : ''
  ].filter(Boolean)
  return '玩家当前在剧情罗盘中点亮了以下发展方向，压缩摘要时务必在 Foreshadowing and promises / Relationships 中完整保留与之相关的伏笔、约定与暗线线索（但只记录已发生的剧情事实，不要把未发生的规划当成既成事实写进摘要）：\n- ' + items.join('\n- ')
}

const GOAL_HORIZON_RULES = Object.freeze({
  shortTerm: {
    span: 'shortTerm (短期目标 · 2–5 轮内达成)',
    lines: [
      '- `shortTerm` (Target Horizon — Direct Fulfillment): ALL 2–4 routes MUST resolve and fulfill this exact target outcome by their final beat (`beats[last]`) and `summary` within 2–5 turns, diverging ONLY in tactical approach, interpersonal angle, or risk/trade-off while respecting `<latest_scene_snapshot>`. (If `<recent_story>` shows the goal has already been achieved, focus `shortTerm` on consolidating and realizing its immediate payoff.)',
      '- `midTerm` (Downstream Continuation): ALL routes MUST treat the fulfillment of this short-term target outcome as their established causal starting point and build subsequent chapter arcs forward from it.',
      '- `longTerm` (Macro Continuation): ALL routes MUST project ultimate destinies forward on the premise that this short-term outcome succeeded.'
    ]
  },
  midTerm: {
    span: 'midTerm (中期目标 · 5–20 轮篇章结果)',
    lines: [
      '- `shortTerm` (Immediate Stepping Stones): ALL 2–4 routes MUST serve as 2–5 turn opening moves from `<latest_scene_snapshot>` (gathering leverage, breaking immediate blockers, or initiating the relationship/plot shift) that steer directly into achieving the mid-term target.',
      '- `midTerm` (Target Horizon — Chapter Culmination): ALL 2–4 routes MUST culminate in fulfilling this exact target outcome by their final milestone (`milestones[last]`) and `summary`, offering distinct chapter-scale paths/strategies to reach the SAME target result.',
      '- `longTerm` (Post-Goal Destiny): ALL routes MUST treat the fulfilled mid-term target outcome as an achieved `prerequisite` and extend macro-endings forward without undoing or contradicting it.'
    ]
  },
  longTerm: {
    span: 'longTerm (长期目标 · 20+ 轮至终局结果)',
    lines: [
      '- `shortTerm` (Opening Momentum): ALL 2–4 routes MUST initiate concrete causal momentum from `<latest_scene_snapshot>` toward the mid-term bridges needed for this long-term goal.',
      '- `midTerm` (Chapter Bridges): ALL 2–4 routes MUST act as chapter-scale stepping stones building the alliances, revelations, resources, or turning points required to reach this long-term target outcome.',
      '- `longTerm` (Target Horizon — Endgame Fulfillment): ALL 2–4 routes\' `vision` MUST achieve and realize this exact long-term target outcome (diverging ONLY in tone, cost, or specific realization form—NEVER offering endings that fail, invert, or abandon the goal).'
    ]
  }
})

function buildGoalOrientationText(goal) {
  if (!goal?.enabled || !goal?.text) return ''
  const cfg = GOAL_HORIZON_RULES[goal.horizon] || GOAL_HORIZON_RULES.longTerm
  return [
    'Active Goal-Oriented Mode: ENABLED',
    `Target Horizon (${PLOT_COMPASS_GOAL_HORIZON_LABELS[goal.horizon] || '短期'}): ${cfg.span}`,
    `Locked Target Outcome (MUST STEER TOWARD & ACHIEVE): ${goal.text}`,
    'Mandatory Plot-Tree Convergence Rules:',
    ...cfg.lines,
    '- Strictly FORBID routes that abandon, oppose, fail, or drift away from the Locked Target Outcome. Differentiate routes via contrasting tactics/paths (`HOW`), NOT opposing destinations (`WHAT`).'
  ].join('\n')
}

function normalizeLedger(raw) {
  const src = object(raw) || {}
  return {
    location: str(src.location).trim(),
    npcs: (Array.isArray(src.npcs) ? src.npcs : []).filter(n => n && str(n.name).trim())
      .map(n => ({ name: str(n.name).trim(), relation: str(n.relation).trim(), condition: str(n.condition).trim() })),
    items: (Array.isArray(src.items) ? src.items : []).filter(i => i && str(i.name).trim())
      .map(i => ({ name: str(i.name).trim(), desc: str(i.desc).trim() }))
  }
}

function extractVariablesSnapshot({ variables, chat } = {}) {
  for (const candidate of [object(variables), object(chat?.variables)]) {
    if (candidate) return object(candidate.stat_data) || candidate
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

export function extractSceneFreezeSnapshot(input) {
  const messages = Array.isArray(input?.messages) ? input.messages : []
  let latestAssistant = null
  let latestUser = null
  for (let i = messages.length - 1; i >= 0 && (!latestAssistant || !latestUser); i--) {
    const msg = messages[i]
    const raw = msg ? str(msg.sourceText ?? msg.text).trim() : ''
    if (!raw) continue
    if (!latestAssistant && msg.role === 'assistant') latestAssistant = { turn: Number(msg.turn) || 0, text: raw }
    else if (!latestUser && msg.role === 'user') latestUser = { turn: Number(msg.turn) || 0, text: raw }
  }

  const posture = str(input?.posture).trim()
  const ledger = normalizeLedger(input?.ledger)
  const parts = []
  if (posture) parts.push(`当前现场姿态 / 处境（Posture）：\n${posture.slice(0, 600)}`)
  if (ledger.location) parts.push(`当前地点：${ledger.location}`)
  if (ledger.npcs.length > 0) parts.push(`已知在场 / 关联人物：${ledger.npcs.slice(0, 8).map(n => `${n.name}${n.condition ? `（${n.condition}）` : ''}`).join('、')}`)
  if (ledger.items.length > 0) parts.push(`当前随身物品 / 关键线索：${ledger.items.slice(0, 8).map(i => i.name).join('、')}`)
  if (latestUser) parts.push(`玩家上一轮行动（第${latestUser.turn || '?'}轮）：${latestUser.text.length > 220 ? '…' + latestUser.text.slice(-220) : latestUser.text}`)
  if (latestAssistant) parts.push(`最新正文末尾定格（第${latestAssistant.turn || '?'}轮收尾状态）：\n${latestAssistant.text.length > 520 ? '…' + latestAssistant.text.slice(-520) : latestAssistant.text}`)

  const probeSource = [posture, ledger.location, ledger.npcs.map(n => `${n.name} ${n.condition}`).join(' '), latestAssistant ? latestAssistant.text.slice(-600) : ''].join('\n')
  const passiveConstraint = PASSIVE_CONSTRAINT_RE.test(probeSource)
  if (passiveConstraint) {
    parts.push('⚠ 处境约束提示：检测到主角当前处于受困 / 受制 / 重伤 / 昏迷或无法自由离场的被动局面，近期路线（shortTerm）必须围绕「被动承接 / 暗中观察拖延 / 外部变量破局」分化，禁止凭空生成自由离场路线！')
  }
  return { passiveConstraint, text: parts.join('\n\n') }
}

function collectRecentTurnBlocks(messages, { maxCount, minCount = 2, maxChars = Infinity, maxItemChars, headChars, tailChars, ellipsis, fromTurn = 0, groundAssistant = false }) {
  const blocks = []
  let charUsed = 0
  for (let i = messages.length - 1; i >= 0 && blocks.length < maxCount; i--) {
    const msg = messages[i]
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
    const turn = Number(msg.turn) || 0
    if (fromTurn > 0 && turn > 0 && turn < fromTurn && blocks.length >= minCount) break
    const raw = groundAssistant && msg.role === 'assistant'
      ? extractStoryProseForGrounding(msg.sourceText ?? msg.text)
      : str(msg.sourceText ?? msg.text).trim()
    if (!raw) continue
    const clipped = raw.length > maxItemChars ? raw.slice(0, headChars) + ellipsis + raw.slice(-tailChars) : raw
    if (blocks.length >= minCount && charUsed + clipped.length > maxChars) break
    charUsed += clipped.length
    blocks.unshift(`[${msg.role === 'user' ? '玩家' : '正文'} · 第${turn || '?'}轮]\n${clipped}`)
  }
  return blocks
}

export function buildPlotCompassMaterial({
  chat, card, messages: explicitMessages, variables: explicitVariables, posture: explicitPosture,
  ledger: explicitLedger, guides: explicitGuides, compass: explicitCompass,
  worldbookEntries = [], constantWorldbookText = '', activatedWorldbookTitles = [],
  scriptWindow = null, novelContext = null, scope = 'all', guidance = '', includeRequest = true, fresh = false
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
  if (constantWorldbookText) blocks.push(promptSection('world_rules', str(constantWorldbookText).slice(0, 5000)))

  const dormantHooks = extractDormantWorldbookHooks(worldbookEntries, { ...(chat || {}), activatedWorldbookTitles }, { limit: 8 })
  if (dormantHooks.length > 0) {
    blocks.push(promptSection('dormant_worldbook_hooks',
      'Untriggered lore entries hidden in this card\'s worldbook (turn 1–2 of the most fitting ones into mysterious Teaser Hooks without spoiling secret twists outright):\n' +
      dormantHooks.map((h, i) => `${i + 1}. [${h.title}]${h.keys.length ? ` (triggers: ${h.keys.join(', ')})` : ''}: ${h.snippet}`).join('\n')))
  }

  const activeGoal = activePlotCompassGoal(compass)
  if (scriptWindow?.chunks?.length > 0) {
    const scriptText = scriptWindow.chunks.map(chunk => `[${chunk.id}]\n${str(chunk.text).slice(0, 1200)}`).join('\n\n')
    const scriptRule = activeGoal
      ? 'Player Goal-Oriented Mode is active: align ALL routes toward `<player_goal>` (adapt or override canonical script beats whenever they conflict with the player\'s locked target outcome)'
      : 'Offer BOTH canonical script-aligned routes (sourceHook="原著主线") AND 1–2 creative What-If divergence routes (sourceHook="IF偏离")'
    blocks.push(promptSection('script_context', `Bound Script Mode (cursor ${Math.min((scriptWindow.cursor || 0) + 1, scriptWindow.total || 1)} / ${scriptWindow.total || 1}). ${scriptRule}:\n` + scriptText))
  }

  const freezeSnapshot = extractSceneFreezeSnapshot({ messages, posture, ledger: ledgerRaw })
  if (freezeSnapshot.text) blocks.push(promptSection('latest_scene_snapshot', freezeSnapshot.text))

  const vars = extractVariablesSnapshot({ variables: explicitVariables, chat })
  const ledger = normalizeLedger(ledgerRaw)
  const guides = (Array.isArray(guidesRaw) ? guidesRaw : []).map(g => str(typeof g === 'string' ? g : g?.text).trim()).filter(Boolean)
  const stateParts = [
    posture ? `Current Posture / Scene State:\n${posture.slice(0, 1200)}` : '',
    vars && Object.keys(vars).length > 0 ? `Current MVU Variables (stat_data):\n${JSON.stringify(vars).slice(0, 3500)}` : '',
    ledger.location || ledger.npcs.length || ledger.items.length
      ? `Story Ledger Snapshot:\n${JSON.stringify({ location: ledger.location, npcs: ledger.npcs.slice(0, 8), items: ledger.items.slice(0, 10) })}` : '',
    guides.length > 0 ? 'Player Active Guides:\n' + guides.map((g, i) => `${i + 1}. ${g}`).join('\n') : ''
  ].filter(Boolean)
  if (stateParts.length > 0) blocks.push(promptSection('settled_state', stateParts.join('\n\n')))

  const recentLines = collectRecentTurnBlocks(messages, {
    maxCount: 16, minCount: 4, maxChars: 12000, maxItemChars: 1500, headChars: 700, tailChars: 700, ellipsis: '\n…[中间省略]…\n'
  })
  if (recentLines.length > 0) blocks.push(promptSection('recent_story', recentLines.join('\n\n')))
  if (activeGoal) blocks.push(promptSection('player_goal', buildGoalOrientationText(activeGoal)))

  const novelRefNow = novelContext?.novelRef ?? compass.novelRef
  const novelSection = novelContext?.blueprint
    ? buildNovelReferenceSection({
      blueprint: novelContext.blueprint, novelRef: novelRefNow, maxRoutes: compass.maxRoutes,
      hasActiveGoal: Boolean(activeGoal), hasScriptWindow: Boolean(scriptWindow?.chunks?.length)
    }) : ''
  if (novelSection) blocks.push(novelSection)

  if (!fresh && (compass.shortTerm.length || compass.midTerm.length || compass.longTerm.length || compass.customArchetypes.length)) {
    blocks.push(promptSection('existing_plot_compass', JSON.stringify({
      refreshScope: scope, ...(activeGoal ? { activeGoal } : {}),
      playerCustomArchetypes: compass.customArchetypes, previousPlayArchetypes: compass.playArchetypes,
      pinned: compass.pinned, shortTerm: compass.shortTerm, midTerm: compass.midTerm, longTerm: compass.longTerm
    })))
  }

  if (includeRequest) {
    const maxRoutes = compass.maxRoutes || PLOT_COMPASS_DEFAULT_MAX_ROUTES
    const routeLimitLine = maxRoutes === 1
      ? 'Per-horizon route count limit: generate exactly 1 focused route for each requested horizon (do NOT exceed 1).'
      : `Per-horizon route count limit: generate ${Math.min(2, maxRoutes)}–${maxRoutes} distinct routes per requested horizon (at most ${maxRoutes} routes per horizon; aim for up to ${maxRoutes} genuinely distinct directions).`
    blocks.push(promptSection('plot_compass_request', [
      fresh ? (activeGoal
        ? 'This is a FRESH REBUILD explicitly requested by the player while `<player_goal>` is active: discard earlier routes and derive brand-new tactical paths from current story facts, worldbook hooks, and variables—ensuring EVERY new route across the plot tree steers toward and fulfills `<player_goal>`!'
        : 'This is a FRESH REBUILD explicitly requested by the player: no previous compass board is provided on purpose. Do NOT reconstruct, rename or echo any earlier route, ticked beat or pinned direction mentioned in the story text; derive brand-new diverging directions only from current story facts, play archetypes, worldbook hooks and variables.') : '',
      `Target refresh scope: "${scope}" (${scope === 'all'
        ? 'generate or evolve all 3 horizons: shortTerm, midTerm, longTerm'
        : (activeGoal ? `focus fresh tactical routes on "${scope}" that steer toward <player_goal> while keeping the other two horizons consistent` : `focus fresh divergent routes on "${scope}" while keeping the other two horizons consistent`)}).`,
      routeLimitLine,
      activeGoal ? `MANDATORY GOAL ORIENTATION [${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'} · ${activeGoal.horizon}]: The entire generated plot tree MUST steer toward and achieve the player's target outcome — "${activeGoal.text}". Branch across different tactics/approaches/costs, NEVER across opposing outcomes that fail or abandon this goal!` : '',
      novelSection ? `Novel Reference Active (${novelRefNow?.mode === 'track_arc' ? 'TRACK_ARC' : 'ADAPT_STRUCTURE'}): weave <novel_reference_blueprint>'s conflict engines and frictionDesign into routes (especially \`shortTerm.beats[].friction\`) while strictly obeying <latest_scene_snapshot>${activeGoal ? ' and <player_goal>' : ''} and NEVER leaking source proper nouns.` : '',
      compass.customArchetypes.length > 0
        ? `Player-specified Play Archetypes (MUST honor and build routes around these): ${compass.customArchetypes.join('、')}`
        : 'Infer 1–3 accurate Play Archetypes from the card, worldbook, variables, and story tone.',
      guidance.trim() ? `Extra player inspiration request / guidance:\n${guidance.trim().slice(0, PLOT_COMPASS_MAX_GUIDANCE_LENGTH)}` : '',
      'FINAL TONE & FUN CHECK (MANDATORY): Match the actual vibe, humor, desires, and spice of `<card_profile>` and `<recent_story>`. Strictly reject preachiness, moral lessons, therapy-speak, forced tragic suffering, and boring "calmly observe / negotiate rationally" filler—make every single route carry a sharp, irresistible Playable Hook with bold flavor contrast. Call `plot_compass_submit` now.'
    ].filter(Boolean).join('\n\n')))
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
  const route = horizon && routeId ? (compass[horizon] || []).find(item => item && item.id === routeId) : null
  if (!route) return ''
  const lines = [
    `Focused Horizon: ${horizon} (${PLOT_COMPASS_GOAL_HORIZON_LABELS[horizon] || horizon})`,
    `Route: ${route.tag ? `〔${route.tag}〕` : ''}${route.title}`,
    route.direction ? `Direction: ${route.direction}` : '',
    route.summary ? `Summary: ${route.summary}` : '',
    route.vision ? `Vision: ${route.vision}` : '',
    route.causalBasis ? `Causal Basis: ${route.causalBasis}` : ''
  ].filter(Boolean)
  const steps = horizon === 'shortTerm' ? route.beats : (horizon === 'midTerm' ? route.milestones : [])
  if (Array.isArray(steps) && steps.length > 0) {
    lines.push('Steps:', ...steps.map((step, idx) =>
      `  ${idx + 1}. [${step.done ? '✓' : '○'}] ${step.text}${step.friction ? ` | 阻力: ${step.friction}` : ''}${step.doneWhen ? ` | 达成标志: ${step.doneWhen}` : ''}`))
  }
  return lines.join('\n')
}

export function buildPlotCompassSuggestionsPrompt({
  card, messages = [], posture = '', ledger = null, compass: explicitCompass,
  worldbookEntries = [], activatedWorldbookTitles = [], focusedRoute = null, previousLabels = []
} = {}) {
  const compass = readPlotCompass(explicitCompass)
  const blocks = []
  const cardLines = [card?.name ? `Card: ${str(card.name)}` : '', card?.description ? str(card.description).slice(0, 700) : ''].filter(Boolean).join('\n')
  if (cardLines) blocks.push(promptSection('card_profile', cardLines))
  const freezeSnapshot = extractSceneFreezeSnapshot({ messages, posture, ledger })
  if (freezeSnapshot.text) blocks.push(promptSection('latest_scene_snapshot', freezeSnapshot.text))

  const recentLines = collectRecentTurnBlocks(messages, {
    maxCount: 6, minCount: 2, maxChars: 2400, maxItemChars: 650, headChars: 260, tailChars: 360, ellipsis: '…', groundAssistant: true
  })
  if (recentLines.length > 0) blocks.push(promptSection('recent_story_tail', recentLines.join('\n\n')))

  const dormantHooks = extractDormantWorldbookHooks(worldbookEntries, { activatedWorldbookTitles }, { limit: 4 })
  if (dormantHooks.length > 0) {
    blocks.push(promptSection('dormant_worldbook_hooks', dormantHooks.map((h, i) => `${i + 1}. [${h.title}]: ${h.snippet}`).join('\n')))
  }
  const activeGoal = activePlotCompassGoal(compass)
  if (activeGoal) blocks.push(promptSection('player_goal', `[${PLOT_COMPASS_GOAL_HORIZON_LABELS[activeGoal.horizon] || '短期'}] ${activeGoal.text}`))

  const { shortTerm: pinnedShort, midTerm: pinnedMid, longTerm: pinnedLong } = activePlotCompassRoutes(compass)
  const boardLines = [
    compass.situationDigest ? `Situation Digest: ${compass.situationDigest}` : '',
    pinnedShort ? `Pinned Short-Term: 〔${pinnedShort.tag}〕${pinnedShort.title}${(pinnedShort.beats || []).find(s => !s.done) ? ` -> 当前阶段：${(pinnedShort.beats || []).find(s => !s.done).text}` : ''}` : '',
    pinnedMid ? `Pinned Mid-Term: 〔${pinnedMid.tag}〕${pinnedMid.title}` : '',
    pinnedLong ? `Pinned Long-Term: 〔${pinnedLong.tag}〕${pinnedLong.title}` : '',
    !pinnedShort && compass.shortTerm.length > 0 ? 'Available Short-Term Routes: ' + compass.shortTerm.slice(0, 4).map(r => `〔${r.tag}〕${r.title}`).join('；') : ''
  ].filter(Boolean)
  if (boardLines.length > 0) blocks.push(promptSection('compass_board', boardLines.join('\n')))

  const focusedText = formatFocusedRouteForSuggestions(compass, focusedRoute)
  if (focusedText) blocks.push(promptSection('focused_route', focusedText))

  const recentChat = compass.chatHistory.slice(-6)
  if (recentChat.length > 0) {
    blocks.push(promptSection('brainstorm_conversation', recentChat.map((item, idx) => {
      const limit = idx === recentChat.length - 1 ? 1600 : 420
      const clipped = item.text.length > limit ? item.text.slice(0, limit) + '…' : item.text
      return `[${item.role === 'user' ? '玩家' : '罗盘助手'}${item.scopeApplied ? ` · 已更新${item.scopeApplied}` : ''}]\n${clipped}`
    }).join('\n\n')))
  }
  const avoid = (Array.isArray(previousLabels) ? previousLabels : []).map(v => str(v).trim()).filter(Boolean).slice(0, 8)
  if (avoid.length > 0) blocks.push(promptSection('avoid_previous_suggestions', 'Generate fresh angles different from: ' + avoid.join(' / ')))
  blocks.push('Return strictly JSON: {"suggestions":[{"label":"<emoji + 4-10字>","text":"<18-75字具体提问>"}]}')
  return blocks.filter(Boolean).join('\n\n')
}

export function buildPlotCompassBrainstormPrompt(params) {
  const { compass: explicitCompass, chat, message = '' } = params
  const compass = readPlotCompass(explicitCompass ?? chat?.plotCompass)
  const blocks = [buildPlotCompassMaterial({ ...params, compass, scope: 'chat', includeRequest: false })]
  if (compass.chatHistory.length > 0) {
    blocks.push(promptSection('brainstorm_conversation', compass.chatHistory.map(item =>
      `[${item.role === 'user' ? '玩家' : '罗盘助手'}${item.scopeApplied ? ` · 已更新${item.scopeApplied}` : ''}]\n${item.text}`
    ).join('\n\n')))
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

export function extractBrainstormSuggestionsFromReply(rawText, options = {}) {
  const source = str(rawText)
  if (!source) return []
  let lastInner = ''
  BRAINSTORM_SUGGESTIONS_BLOCK_RE.lastIndex = 0
  let match
  while ((match = BRAINSTORM_SUGGESTIONS_BLOCK_RE.exec(source)) !== null) lastInner = match[1]
  return lastInner ? normalizeBrainstormSuggestions(parseJsonValueLenient(lastInner), options) : []
}

export function parseBrainstormSuggestionsResponse(rawText, options = {}) {
  const source = str(rawText).trim()
  if (!source) return []
  const fromTag = extractBrainstormSuggestionsFromReply(source, options)
  if (fromTag.length > 0) return fromTag
  const stripped = source.replace(/<(?:thinking|thought|analysis)\b[^>]*>[\s\S]*?<\/(?:thinking|thought|analysis)>/gi, '\n').trim()
  return normalizeBrainstormSuggestions(parseJsonValueLenient(stripped), options)
}

export const extractStoryProseForGrounding = text =>
  str(text).replace(GROUNDING_STRIP_BLOCK_RE, ' ').replace(/<[^>]{1,40}>/g, ' ').replace(/\s+/g, ' ').trim()

export const cleanBrainstormReplyText = text =>
  str(text).replace(/\r\n?/g, '\n').replace(GROUNDING_STRIP_BLOCK_RE, '\n')
    .replace(BRAINSTORM_SUGGESTIONS_UNCLOSED_RE, '').replace(BRAINSTORM_STRIP_TAG_RE, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

export function collectAssistantProseForGrounding(messagesOrChat, { maxMessages = 4 } = {}) {
  const messages = Array.isArray(messagesOrChat) ? messagesOrChat : (Array.isArray(messagesOrChat?.messages) ? messagesOrChat.messages : [])
  const chunks = []
  for (let i = messages.length - 1; i >= 0 && chunks.length < maxMessages; i--) {
    const msg = messages[i]
    if (!msg || msg.role !== 'assistant') continue
    const cleaned = extractStoryProseForGrounding(msg.sourceText ?? msg.text)
    if (cleaned) chunks.unshift(cleaned)
  }
  return chunks.join('\n')
}

const normalizeGroundingStr = value => str(value).toLowerCase().replace(GROUNDING_NOISE_RE, '')

export function verifyCompassEvidenceInText(proseText, evidence) {
  const normProse = normalizeGroundingStr(extractStoryProseForGrounding(proseText))
  const rawEvidence = str(evidence).trim()
  const normEvidence = normalizeGroundingStr(rawEvidence)
  if (!normProse || normEvidence.length < 4) return false
  if (normProse.includes(normEvidence)) return true
  const clauses = rawEvidence.split(/[\n\r，。！？；：、…—,.!?;:\-]+/).map(normalizeGroundingStr).filter(p => p.length >= 6)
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
      steps.forEach((step, idx) => {
        if (step?.done) return
        pending.push({
          key: `${horizon}:${route.id}:${idx}`, horizon, routeId: route.id, routeTitle: route.title,
          pinned: route.id === pinnedId, stepIndex: idx, text: step.text,
          ...(step.doneWhen ? { doneWhen: step.doneWhen } : {})
        })
      })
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
      routes.push({ horizon, routeId: route.id, title: route.title, summary: route.summary, causalBasis: route.causalBasis || '', pinned: route.id === pinnedId })
    }
  }
  return routes
}

export function buildPlotCompassProgressPrompt(messagesOrChat, pendingSteps, { fromTurn = 0, compass = null } = {}) {
  const messages = Array.isArray(messagesOrChat) ? messagesOrChat : (Array.isArray(messagesOrChat?.messages) ? messagesOrChat.messages : [])
  const turnBlocks = collectRecentTurnBlocks(messages, {
    maxCount: 6, minCount: 2, maxItemChars: 2400, headChars: 1200, tailChars: 1200, ellipsis: '\n…\n', fromTurn, groundAssistant: true
  })
  const stepLines = pendingSteps.map(item =>
    `- key="${item.key}" (${item.horizon === 'shortTerm' ? '今期节拍' : '中期里程碑'} · 路线「${item.routeTitle}」${item.pinned ? ' [玩家当前点亮]' : ''}): ${item.text}${item.doneWhen ? ` ｜ 达成标志：${item.doneWhen}` : ''}`
  ).join('\n')
  const trackableRoutes = compass
    ? collectTrackableCompassRoutes(compass)
    : Array.from(new Map(pendingSteps.map(item => [`${item.horizon}:${item.routeId}`, {
      horizon: item.horizon, routeId: item.routeId, title: item.routeTitle, summary: '', causalBasis: '', pinned: item.pinned
    }])).values())
  const routeLines = trackableRoutes.map(r =>
    `- horizon="${r.horizon}" routeId="${r.routeId}"${r.pinned ? ' [玩家当前点亮]' : ''}: 「${r.title}」${r.causalBasis ? ` | 因果前提: ${r.causalBasis}` : (r.summary ? ` | 简述: ${r.summary}` : '')}`
  ).join('\n')
  return [
    promptSection('recent_story_turns', turnBlocks.join('\n\n')),
    promptSection('pending_steps', stepLines),
    routeLines ? promptSection('active_routes', routeLines) : '',
    'Return strictly JSON: {"completed":[{"key":"...","evidence":"verbatim prose excerpt"}],"lapsed":[{"horizon":"shortTerm","routeId":"...","reason":"..."}]}'
  ].filter(Boolean).join('\n\n')
}

export function parsePlotCompassProgressOutcome(rawText, validKeys, validRoutes = [], options = {}) {
  const parsed = parseJsonLenient(rawText)
  const allowed = new Set(validKeys)
  const proseText = typeof options?.proseText === 'string' ? options.proseText : ''
  const hasProseToVerify = proseText.trim().length > 0
  const requireEvidence = options?.requireEvidence === true

  const completed = []
  const seenKeys = new Set()
  const rejectedCompleted = []
  for (const item of Array.isArray(parsed.completed) ? parsed.completed : []) {
    const isObj = Boolean(object(item))
    const key = str(isObj ? (item.key ?? item.stepKey ?? item.id) : item).trim()
    if (!key || !allowed.has(key) || seenKeys.has(key)) continue
    const evidence = isObj ? str(item.evidence ?? item.quote ?? item.excerpt).trim() : ''
    if (hasProseToVerify && (isObj || requireEvidence) && (!evidence || !verifyCompassEvidenceInText(proseText, evidence))) {
      rejectedCompleted.push({ key, evidence, reason: evidence ? 'evidence_not_grounded_in_prose' : 'missing_evidence' })
      continue
    }
    seenKeys.add(key)
    completed.push(key)
  }

  const routeKeys = new Set(validRoutes.filter(r => r?.horizon && r?.routeId).map(r => `${r.horizon}:${r.routeId}`))
  const lapsed = []
  const seenRoutes = new Set()
  for (const entry of Array.isArray(parsed.lapsed) ? parsed.lapsed : []) {
    const obj = object(entry)
    const horizon = obj?.horizon === 'midTerm' ? 'midTerm' : (obj?.horizon === 'shortTerm' ? 'shortTerm' : '')
    const routeId = str(obj?.routeId || obj?.id).trim()
    const key = `${horizon}:${routeId}`
    if (!horizon || !routeId || seenRoutes.has(key) || (routeKeys.size > 0 && !routeKeys.has(key))) continue
    seenRoutes.add(key)
    lapsed.push({ horizon, routeId, reason: cleanText(obj.reason || obj.note || '玩家行动已改写原定前提', { maxLength: 100 }) })
  }
  return { completed, lapsed, ...(rejectedCompleted.length > 0 ? { rejectedCompleted } : {}) }
}

export const parsePlotCompassProgressResponse = (rawText, validKeys, options = {}) =>
  parsePlotCompassProgressOutcome(rawText, validKeys, [], options).completed

export function applyPlotCompassAutoProgress(previousRaw, completedOrOutcome, { turn = 0, now = Date.now() } = {}) {
  const next = readPlotCompass(previousRaw)
  const prevCheckedTurn = Math.max(next.basedOnTurn || 0, next.lastCheckedTurn || 0)
  const completedList = Array.isArray(completedOrOutcome) ? completedOrOutcome : (Array.isArray(completedOrOutcome?.completed) ? completedOrOutcome.completed : [])
  const lapsedInput = Array.isArray(completedOrOutcome) ? [] : (Array.isArray(completedOrOutcome?.lapsed) ? completedOrOutcome.lapsed : [])
  const keySet = new Set(completedList)
  let newlyCompletedCount = 0
  let pinnedShortTouched = false

  for (const [horizon, stepField] of [['shortTerm', 'beats'], ['midTerm', 'milestones']]) {
    for (const route of next[horizon]) {
      const steps = Array.isArray(route[stepField]) ? route[stepField] : []
      steps.forEach((step, idx) => {
        if (!keySet.has(`${horizon}:${route.id}:${idx}`) || step.done) return
        steps[idx] = { ...step, done: true }
        newlyCompletedCount++
        if (horizon === 'shortTerm' && next.pinned.shortTerm === route.id) pinnedShortTouched = true
      })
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
    const idx = horizon && routeId ? next[horizon].findIndex(r => r.id === routeId) : -1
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
    next.archived = [...next.archived, { horizon, title: removed.title, reason: `前提失效：${reasonText}`, turn: resolvedTurn }].slice(-MAX_ARCHIVED)
    lapsedRoutes.push({ horizon, routeId, title: removed.title, reason: reasonText, wasPinned })
  }

  next.lastCheckedTurn = Math.max(next.lastCheckedTurn || 0, resolvedTurn)
  const pinnedShortRoute = next.pinned.shortTerm ? next.shortTerm.find(r => r.id === next.pinned.shortTerm) || null : null
  const pinnedShortHasPending = Boolean(pinnedShortRoute?.beats?.some(step => !step.done))
  const prevStalled = next.stalledTurns || 0
  if (!pinnedShortRoute || !pinnedShortHasPending || pinnedShortTouched || pinnedShortLapsed) next.stalledTurns = 0
  else if (resolvedTurn > prevCheckedTurn) next.stalledTurns = Math.min(99, prevStalled + 1)
  if (newlyCompletedCount > 0 || lapsedRoutes.length > 0 || next.stalledTurns !== prevStalled) next.updatedAt = now

  const pinnedShortCompleted = Boolean(pinnedShortTouched && pinnedShortRoute?.beats?.length > 0 && pinnedShortRoute.beats.every(step => step.done === true))
  return {
    compass: next, newlyCompletedCount, newlyLapsedCount: lapsedRoutes.length, lapsedRoutes,
    pinnedShortCompleted, completedPinnedShortTitle: pinnedShortCompleted ? pinnedShortRoute.title : '',
    pinnedShortLapsed, lapsedPinnedShortTitle, lapsedPinnedShortReason
  }
}
