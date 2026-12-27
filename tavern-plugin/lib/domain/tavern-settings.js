import { compactionPolicy, contextCompactionPolicy } from './auto-compaction.js'
import { normalizeBackgroundModel } from './background-model-selection.js'
import { applyCardPersonaChange, presentCardPersonas } from './card-personas.js'
import { applyModelPresetChange, applyModelPresetToDefaults, findModelPreset, readModelPresets } from './model-presets.js'
import { applyPlayerPersonaChange, playerPersonas } from './player-personas.js'
import { patchCandidateGuidanceShortcuts, readCandidateGuidanceShortcuts } from './candidate-guidance.js'
import { normalizeDisabledForegroundTools } from './foreground-tools.js'
import { DAMPER_PROVIDERS, validateNarrativeDamperConfig } from './narrative-damper.js'
import { decisionConfig, decisionConnections, DECISION_SLOTS } from './model-slots.js'
import {
  MAX_BACKGROUND_TASK_MIN_CHARS,
  MIN_BACKGROUND_TASK_MIN_CHARS,
  normalizeBackgroundTaskMinChars
} from './background-task-min-chars.js'

import { DEFAULT_PROVIDER_PARALLELISM, MAX_PROVIDER_PARALLELISM } from './provider-concurrency.js'
import {
  normalizeModelProviderRouting,
  normalizeProviderRoutingEntry,
  resolveModelProviderRouting,
} from './provider-routing.js'

export { resolveModelProviderRouting }

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** The parallel request cap of one model provider; unset providers use the default. */
export function providerParallelism(document, provider) {
  return object(object(document).providerParallelism)[provider] ?? DEFAULT_PROVIDER_PARALLELISM
}

export function normalizeDefaultPluginGameSettings(value) {
  const result = {}
  for (const [owner, fields] of Object.entries(object(value))) {
    if (!owner || owner.length > 200 || RESERVED_KEYS.has(owner) || !fields || typeof fields !== 'object' || Array.isArray(fields)) continue
    const normalized = {}
    for (const [key, item] of Object.entries(fields)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) || RESERVED_KEYS.has(key)) continue
      if (typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)) || (typeof item === 'string' && item.length <= 500)) {
        normalized[key] = item
      }
    }
    if (Object.keys(normalized).length > 0) result[owner] = normalized
  }
  return result
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

// A stored blank here is the user's choice and overrides the default; only
// resetting (deleting the key) restores it.
const BLANK_ALLOWED_PROMPTS = new Set(['system-append'])

// The single `storyToolCall` switch used to cover both directions; before that
// history had a switch of its own. Reads migrate in place: a merged save turns
// both on, and an old history-only save turns input on while output stays as it
// was. Explicit new fields always win over the retired ones.
export const STORY_TOOL_HISTORY_MODES = Object.freeze(['story', 'bodies', 'envelope'])

export function storyToolCallSettings(document) {
  const source = object(document)
  const merged = Object.hasOwn(source, 'storyToolCall') ? source.storyToolCall === true : null
  const history = Object.hasOwn(source, 'storyHistoryToolCall') ? source.storyHistoryToolCall === true : null
  return {
    input: Object.hasOwn(source, 'storyInputToolCall') ? source.storyInputToolCall === true : (history === null ? merged === true : history),
    output: Object.hasOwn(source, 'storyOutputToolCall') ? source.storyOutputToolCall === true : merged === true,
    thinking: source.storyToolThinking === true,
    historyMode: STORY_TOOL_HISTORY_MODES.includes(source.storyToolHistoryMode) ? source.storyToolHistoryMode : 'story'
  }
}

function promptOverride(document, name) {
  const value = object(document.promptOverrides)[name]
  return typeof value === 'string' && (value.trim() !== '' || BLANK_ALLOWED_PROMPTS.has(name)) ? value : null
}

// System prompt sets: the active set's content stays in the top-level
// promptOverrides/systemAppendEnabled fields (what every reader uses, and what
// older versions read); promptSets only stores names plus inactive sets' content.
const DEFAULT_PROMPT_SET = Object.freeze({ id: 'default', name: '默认方案' })

function promptSetName(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name === '' || name.length > 80) throw new Error('方案名称需为 1–80 字')
  return name
}


// Header shortcuts: { display, items }. The items are page ids — a Tavern tab
// (dsh-tavern:*), a plugin tab (tavern-plugin:*), the export menu (header:export)
// or any other id the right sidebar registers.
const HEADER_ITEM_LIMIT = 24
const HEADER_ITEM_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/
const HEADER_DISPLAYS = ['icon', 'icon-text']
// no 酒馆状态 button in the top bar by default; the owner adds pages in 顶栏设置.
export const DEFAULT_HEADER_ITEMS = Object.freeze({ display: 'icon-text', items: Object.freeze(['header:export']) })

export function headerItems(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效的顶栏设置')
  const display = value.display === undefined ? DEFAULT_HEADER_ITEMS.display : value.display
  if (!HEADER_DISPLAYS.includes(display)) throw new Error('无效的顶栏设置')
  const source = value.items === undefined ? [] : value.items
  if (!Array.isArray(source)) throw new Error('无效的顶栏设置')
  const items = []
  for (const item of source) {
    if (typeof item !== 'string' || !HEADER_ITEM_PATTERN.test(item)) throw new Error('无效的顶栏设置')
    if (!items.includes(item)) items.push(item)
  }
  return { display, items: items.slice(0, HEADER_ITEM_LIMIT) }
}

// Stored documents are read leniently: an older or hand-edited value falls back
// to the default instead of breaking every settings read.
export function readHeaderItems(value) {
  if (value === null || value === undefined) return { display: DEFAULT_HEADER_ITEMS.display, items: [...DEFAULT_HEADER_ITEMS.items] }
  try {
    return headerItems(value)
  } catch (_) {
    return { display: DEFAULT_HEADER_ITEMS.display, items: [...DEFAULT_HEADER_ITEMS.items] }
  }
}

// Conversation view tabs: { items }, the row below the title (对话 / 轨迹 /
// 完整上下文 / 画廊 / 精修对比). The host owns the chat view, so it is always
// kept first and cannot be removed; the rest are an ordered visible list.
export const VIEW_TAB_RESIDENT = 'chat'
export const DEFAULT_VIEW_TABS = Object.freeze({ items: Object.freeze(['chat', 'trajectory', 'dsh-tavern:gallery', 'dsh-tavern:polish']) })

export function viewTabs(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('无效的顶部标签设置')
  const source = value.items === undefined ? [] : value.items
  if (!Array.isArray(source)) throw new Error('无效的顶部标签设置')
  const items = []
  for (const item of source) {
    if (typeof item !== 'string' || !HEADER_ITEM_PATTERN.test(item)) throw new Error('无效的顶部标签设置')
    if (!items.includes(item)) items.push(item)
  }
  const resident = items.indexOf(VIEW_TAB_RESIDENT)
  if (resident > 0) items.splice(resident, 1)
  if (resident !== 0) items.unshift(VIEW_TAB_RESIDENT)
  return { items: items.slice(0, HEADER_ITEM_LIMIT) }
}

export function readViewTabs(value) {
  if (value === null || value === undefined) return { items: [...DEFAULT_VIEW_TABS.items] }
  try {
    return viewTabs(value)
  } catch (_) {
    return { items: [...DEFAULT_VIEW_TABS.items] }
  }
}

export function uniqueName(names, base) {
  const taken = new Set(names)
  if (!taken.has(base)) return base
  for (let index = 2; ; index += 1) if (!taken.has(base + ' (' + index + ')')) return base + ' (' + index + ')'
}

export function promptSetLibrary(document) {
  const source = Array.isArray(object(document).promptSets) ? document.promptSets : []
  const sets = []
  for (const item of source) {
    const entry = object(item)
    if (typeof entry.id !== 'string' || entry.id === '' || typeof entry.name !== 'string' || sets.some(set => set.id === entry.id)) continue
    sets.push(entry)
  }
  if (sets.length === 0) sets.push({ ...DEFAULT_PROMPT_SET })
  const activeId = sets.some(set => set.id === object(document).activePromptSetId) ? document.activePromptSetId : sets[0].id
  return { activeId, sets }
}

function storedPromptSetContent(value) {
  const overrides = {}
  for (const [name, text] of Object.entries(object(value))) if (typeof text === 'string' && text.length <= 100000) overrides[name] = text.trim()
  return overrides
}

function writeActivePromptContent(next, overrides, systemAppendEnabled) {
  if (Object.keys(overrides).length === 0) delete next.promptOverrides
  else next.promptOverrides = overrides
  next.systemAppendEnabled = systemAppendEnabled !== false
}

function applyPromptSetChange(next, change) {
  const { activeId, sets } = promptSetLibrary(next)
  const action = change.action
  const nameOf = id => sets.find(set => set.id === id)
  const names = sets.map(set => set.name)
  const newId = () => 'set-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  // Snapshot the live content into its entry before any switch.
  const stash = list => list.map(set => set.id === activeId ? { id: set.id, name: set.name, promptOverrides: storedPromptSetContent(next.promptOverrides), systemAppendEnabled: next.systemAppendEnabled !== false } : set)
  const activate = (list, id) => {
    const target = list.find(set => set.id === id)
    writeActivePromptContent(next, storedPromptSetContent(target.promptOverrides), target.systemAppendEnabled)
    next.promptSets = list.map(set => set.id === id ? { id: set.id, name: set.name } : set)
    next.activePromptSetId = id
  }
  if (action === 'select') {
    if (!nameOf(change.id)) throw new Error('系统提示词方案不存在')
    if (change.id !== activeId) activate(stash(sets), change.id)
    return
  }
  if (action === 'rename') {
    if (!nameOf(change.id)) throw new Error('系统提示词方案不存在')
    const name = uniqueName(names.filter((value, index) => sets[index].id !== change.id), promptSetName(change.name))
    next.promptSets = sets.map(set => set.id === change.id ? { ...set, name } : set)
    next.activePromptSetId = activeId
    return
  }
  if (action === 'delete') {
    if (!nameOf(change.id)) throw new Error('系统提示词方案不存在')
    if (sets.length === 1) throw new Error('至少保留一个方案')
    if (change.id === activeId) {
      // Deleting the set in use switches to the next remaining one first.
      const index = sets.findIndex(set => set.id === activeId)
      const fallback = sets[index + 1] || sets[index - 1]
      activate(stash(sets).filter(set => set.id !== activeId), fallback.id)
      return
    }
    next.promptSets = sets.filter(set => set.id !== change.id)
    next.activePromptSetId = activeId
    return
  }
  if (action === 'create' || action === 'duplicate' || action === 'add') {
    const id = newId()
    const name = uniqueName(names, promptSetName(change.name))
    let content
    if (action === 'duplicate') content = { promptOverrides: storedPromptSetContent(next.promptOverrides), systemAppendEnabled: next.systemAppendEnabled !== false }
    else if (action === 'add') content = { promptOverrides: storedPromptSetContent(change.promptOverrides), systemAppendEnabled: change.systemAppendEnabled !== false }
    else content = { promptOverrides: {}, systemAppendEnabled: true }
    activate([...stash(sets), { id, name, ...content }], id)
    return
  }
  throw new Error('未知的系统提示词方案操作')
}

export function presentPromptSets(document) {
  const { activeId, sets } = promptSetLibrary(document)
  return { activeId, sets: sets.map(set => ({ id: set.id, name: set.name, active: set.id === activeId })) }
}

export function normalizeBackgroundTasks(value) {
  const tasks = object(value)
  return { variables: tasks.variables !== false, foregroundCandidates: tasks.foregroundCandidates === true, preset: tasks.preset === true, worldbookScreening: false }
}


// User preferences no longer control MVU settlement; internal task masks still can.
export function normalizeConfiguredBackgroundTasks(value) {
  return normalizeBackgroundTasks({ ...object(value), variables: true })
}


export function normalizePlayDefaults(value, legacyCandidateTabs) {
  const input = object(value)
  return { playerName: typeof input.playerName === 'string' ? input.playerName.trim().slice(0, 80) || '你' : '你',
    statusBarPlacement: input.statusBarPlacement === 'body' ? 'body' : 'sidebar',
    candidateTabs: typeof input.candidateTabs === 'boolean' ? input.candidateTabs : legacyCandidateTabs === true,
    backgroundTasks: normalizeConfiguredBackgroundTasks(input.backgroundTasks),
    webSearchEnabled: input.webSearchEnabled === true,
    whiteGloveEnabled: input.whiteGloveEnabled === true }
}

function readPlayDefaults(document) {
  const defaults = object(document?.defaultPlaySettings)
  // A previous build moved the old name into a persona with this migration ID.
  const items = document?.playerPersonas?.items
  const oldName = !Object.hasOwn(defaults, 'playerName') && Array.isArray(items)
    ? items.find(item => item?.id === 'legacy:default-name' && item.description === '')?.name : undefined
  return normalizePlayDefaults(oldName ? { ...defaults, playerName: oldName } : defaults, document?.candidateTabs)
}

export function conversationUsesExpandedCandidates(chat, legacyCandidateTabs) {
  return typeof chat?.candidateTabs === 'boolean' ? chat.candidateTabs : legacyCandidateTabs === true
}

export function conversationUsesStoryOutputToolCall(chat, globalEnabled) {
  return typeof chat?.storyOutputToolCall === 'boolean' ? chat.storyOutputToolCall : globalEnabled === true
}

export function conversationUsesWhiteGlove(chat, defaultEnabled) {
  return typeof chat?.whiteGloveEnabled === 'boolean' ? chat.whiteGloveEnabled : defaultEnabled === true
}

export function applyTavernSettingsPatch(current, patch) {
  const document = object(current)
  const next = {...document}
  const input = object(patch)
  if (Object.hasOwn(input, 'scriptChunkSize')) {
    if (!Number.isSafeInteger(input.scriptChunkSize) || input.scriptChunkSize < 100 || input.scriptChunkSize > 10000) throw new Error('每轮推进字数须为 100–10000 的整数')
    next.scriptChunkSize = input.scriptChunkSize
  }
  delete next.webAccess // Retired Tavern search settings never affect the host.
  // The old stage's settings: the stage now has its own engine settings, and 对话气泡 / 舞台模式 are each card's.
  for (const key of ['stageToggles', 'stageDimensions', 'stageActionCaps', 'stageSkin', 'castPresentation']) delete next[key]

  if (Object.hasOwn(input, 'defaultPlaySettings')) {
    const patch = object(input.defaultPlaySettings)
    if (Object.hasOwn(patch, 'webSearchEnabled') && typeof patch.webSearchEnabled !== 'boolean') throw new Error('默认开关必须为布尔值')
    if (Object.hasOwn(patch, 'whiteGloveEnabled') && typeof patch.whiteGloveEnabled !== 'boolean') throw new Error('默认开关必须为布尔值')
    if (Object.hasOwn(patch, 'playerName') && (typeof patch.playerName !== 'string' || patch.playerName.length > 80)) throw new Error('玩家称呼最多 80 字')
    if (Object.hasOwn(patch, 'statusBarPlacement') && !['body', 'sidebar'].includes(patch.statusBarPlacement)) throw new Error('状态栏位置无效')
    for (const key of ['foregroundCandidates', 'preset']) if (Object.hasOwn(object(patch.backgroundTasks), key) && typeof patch.backgroundTasks[key] !== 'boolean') throw new Error('默认结算开关必须为布尔值')
    if (Object.hasOwn(patch, 'candidateTabs') && typeof patch.candidateTabs !== 'boolean') throw new Error('无效的候选项数量设置')
    const current = readPlayDefaults(next)
    next.defaultPlaySettings = normalizePlayDefaults({ ...current, ...patch, backgroundTasks: { ...current.backgroundTasks, ...object(patch.backgroundTasks) } })
  }
  if (Object.hasOwn(input, 'defaultWritingSkill')) {
    const { name, enabled } = object(input.defaultWritingSkill)
    if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || typeof enabled !== 'boolean') throw new Error('无效的写作 Skill 配置')
    const disabled = Array.isArray(next.defaultDisabledWritingSkills) ? next.defaultDisabledWritingSkills : []
    next.defaultDisabledWritingSkills = enabled ? disabled.filter(value => value !== name) : [...new Set([...disabled, name])]
  }
  if (Object.hasOwn(input, 'defaultDisabledWritingSkills')) {
    if (!Array.isArray(input.defaultDisabledWritingSkills) || input.defaultDisabledWritingSkills.some(name => typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))) throw new Error('无效的写作 Skill 配置')
    next.defaultDisabledWritingSkills = [...new Set(input.defaultDisabledWritingSkills)]
  }
  if (Object.hasOwn(input, 'defaultDisabledForegroundTools')) {
    if (!Array.isArray(input.defaultDisabledForegroundTools)) throw new Error('前台工具默认配置无效')
    next.defaultDisabledForegroundTools = normalizeDisabledForegroundTools(input.defaultDisabledForegroundTools)
  }
  if (Object.hasOwn(input, 'defaultPluginGameSettings')) {
    if (input.defaultPluginGameSettings !== null && (typeof input.defaultPluginGameSettings !== 'object' || Array.isArray(input.defaultPluginGameSettings))) throw new Error('默认插件本局设置无效')
    next.defaultPluginGameSettings = normalizeDefaultPluginGameSettings(input.defaultPluginGameSettings)
  }
  // polishModel: 精修's own model for every game; null follows each game's story model.
  for (const name of ['defaultForegroundModel', 'defaultBackgroundModel', 'defaultWorkbenchModel', 'defaultCompactionModel', 'polishModel']) {
    if (!Object.hasOwn(input, name)) continue
    const selection = normalizeBackgroundModel(input[name])
    if (input[name] !== null && !selection) throw new Error('默认模型配置无效')
    next[name] = selection
  }
  if (Object.hasOwn(input, 'modModelSelection')) {
    const {modId,slotId,selection}=object(input.modModelSelection)
    if(typeof modId!=='string' || !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(modId) || typeof slotId!=='string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(slotId) || ['constructor','prototype','__proto__'].includes(slotId))throw new Error('无效的模组模型槽')
    const model=normalizeBackgroundModel(selection)
    if(selection!==null && !model)throw new Error('无效的模组模型配置')
    // 模型默认 chosen on the effort menu is kept as null: it overrides a slot's declared initial effort (model-slots.js).
    if(model && selection.reasoningEffort===null)model.reasoningEffort=null
    next.modModels={...object(next.modModels),[modId]:{...object(next.modModels?.[modId]),[slotId]:model}}
  }
  if (Object.hasOwn(input, 'modelPreset')) applyModelPresetChange(next, object(input.modelPreset))
  // Applying a preset writes its uses into the defaults new games copy; the caller writes the open game.
  if (Object.hasOwn(input, 'applyModelPreset')) applyModelPresetToDefaults(next, findModelPreset(next, input.applyModelPreset))
  // opt-in global automatic candidates, stored beside dismissal preferences.
  
  if (Object.hasOwn(input, 'candidateAutoGenerate')) {
    if (typeof input.candidateAutoGenerate !== 'boolean') throw new Error('无效的自动生成候选项设置')
    next.candidateAutoGenerate = input.candidateAutoGenerate
  }
  // Keep the legacy preference for saves that predate per-game candidate counts.
  if (Object.hasOwn(input, 'candidateTabs')) {
    if (typeof input.candidateTabs !== 'boolean') throw new Error('无效的候选项数量设置')
    next.candidateTabs = input.candidateTabs
  }
  if (Object.hasOwn(input, 'candidateGuidanceShortcuts')) {
    next.candidateGuidanceShortcuts = patchCandidateGuidanceShortcuts(object(next.candidateGuidanceShortcuts), input.candidateGuidanceShortcuts)
  }
  const debugKeys = ['debugViewEnabled', 'showPlayProcess', 'hideContextAndReasoning'].filter(key => Object.hasOwn(input, key))
  if (debugKeys.length) {
    if (debugKeys.some(key => typeof input[key] !== 'boolean')) throw new Error('无效的调试视图设置')
    next.debugViewEnabled = readDebugViewEnabled(input)
    delete next.showPlayProcess
    delete next.hideContextAndReasoning
  }
  if (Object.hasOwn(input, 'polishEnabled')) {
    if (typeof input.polishEnabled !== 'boolean') throw new Error('无效的精修设置')
    next.polishEnabled = input.polishEnabled
  }
  if (Object.hasOwn(input, 'polishPrereview')) {
    if (typeof input.polishPrereview !== 'boolean') throw new Error('无效的自动精修设置')
    next.polishPrereview = input.polishPrereview
  }
  if (Object.hasOwn(input, 'candidatePickMode')) {
    if (!['fill', 'send'].includes(input.candidatePickMode)) throw new Error('无效的候选项点击方式')
    next.candidatePickMode = input.candidatePickMode
  }
  if (Object.hasOwn(input, 'candidateDismissMode')) {
    if (!['after-fill', 'after-send'].includes(input.candidateDismissMode)) throw new Error('无效的候选项收起方式')
    next.candidateDismissMode = input.candidateDismissMode
  }
  if (Object.hasOwn(input, 'storyGenerationMode')) {
    if (!['host', 'plugin-direct', 'plugin-tool-call'].includes(input.storyGenerationMode)) throw new Error('正文生成方式无效')
    next.storyGenerationMode = input.storyGenerationMode
  }
  if (Object.hasOwn(input, 'storyGenerationProvider')) {
    if (typeof input.storyGenerationProvider !== 'string' || input.storyGenerationProvider.length > 240) throw new Error('正文生成插件标识无效')
    next.storyGenerationProvider = input.storyGenerationProvider
  }
  if (Object.hasOwn(input, 'storyPluginOutputRegex')) {
    if (typeof input.storyPluginOutputRegex !== 'boolean') throw new Error('插件正文宿主正则设置无效')
    next.storyPluginOutputRegex = input.storyPluginOutputRegex
  }
  if (Object.hasOwn(input, 'antigravityDisableCompaction')) {
    if (typeof input.antigravityDisableCompaction !== 'boolean') throw new Error('Antigravity 压缩阈值设置无效')
    next.antigravityDisableCompaction = input.antigravityDisableCompaction
  }
  if (next.storyGenerationMode?.startsWith('plugin-') && !next.storyGenerationProvider?.trim()) throw new Error('请先选择正文生成插件')
  // Two independent directions: input replays the history that is sent to the
  // model, output turns this turn's body into a submission call. Legacy switches
  // are folded into the pair and then dropped, so a later patch to one side can
  // never fall back to a stale merged value.
  if (Object.hasOwn(input, 'storyToolCall') || Object.hasOwn(input, 'storyHistoryToolCall') ||
      Object.hasOwn(input, 'storyInputToolCall') || Object.hasOwn(input, 'storyOutputToolCall')) {
    const current = storyToolCallSettings(next)
    let inputToolCall = current.input
    let outputToolCall = current.output
    if (Object.hasOwn(input, 'storyToolCall')) {
      if (typeof input.storyToolCall !== 'boolean') throw new Error('正文走工具调用设置必须是布尔值')
      inputToolCall = input.storyToolCall
      outputToolCall = input.storyToolCall
    }
    if (Object.hasOwn(input, 'storyHistoryToolCall')) {
      if (typeof input.storyHistoryToolCall !== 'boolean') throw new Error('历史正文走工具调用设置必须是布尔值')
      inputToolCall = input.storyHistoryToolCall
    }
    if (Object.hasOwn(input, 'storyInputToolCall')) {
      if (typeof input.storyInputToolCall !== 'boolean') throw new Error('输入走工具调用设置必须是布尔值')
      inputToolCall = input.storyInputToolCall
    }
    if (Object.hasOwn(input, 'storyOutputToolCall')) {
      if (typeof input.storyOutputToolCall !== 'boolean') throw new Error('输出走工具调用设置必须是布尔值')
      outputToolCall = input.storyOutputToolCall
    }
    next.storyInputToolCall = inputToolCall
    next.storyOutputToolCall = outputToolCall
    delete next.storyToolCall
    delete next.storyHistoryToolCall
  }
  if (Object.hasOwn(input, 'storyToolThinking')) {
    if (typeof input.storyToolThinking !== 'boolean') throw new Error('工具内思考槽设置必须是布尔值')
    next.storyToolThinking = input.storyToolThinking
  }
  if (Object.hasOwn(input, 'storyToolHistoryMode')) {
    if (!STORY_TOOL_HISTORY_MODES.includes(input.storyToolHistoryMode)) throw new Error('无效的工具回放结构设置')
    next.storyToolHistoryMode = input.storyToolHistoryMode
  }
  // One provider per patch: { providerParallelism: { provider: 'id', limit: 1..16 } }.
  if (Object.hasOwn(input, 'providerParallelism')) {
    const { provider, limit } = object(input.providerParallelism)
    if (typeof provider !== 'string' || !provider || provider.length > 200 || RESERVED_KEYS.has(provider)) throw new Error('无效的模型服务')
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PROVIDER_PARALLELISM) throw new Error('最大并行数必须是 1 到 ' + MAX_PROVIDER_PARALLELISM + ' 的整数')
    next.providerParallelism = { ...object(next.providerParallelism), [provider]: limit }
  }
  // One (provider, model) per patch:
  // { modelProviderRouting: { provider: 'id', model: 'model-id', only: ['creekside'], allowFallbacks: false } }
  // Passing empty `only` or `routing: null` clears that model's routing override.
  if (Object.hasOwn(input, 'modelProviderRouting')) {
    const change = object(input.modelProviderRouting)
    const provider = change.provider
    const model = change.model
    if (typeof provider !== 'string' || !provider || provider.length > 200 || RESERVED_KEYS.has(provider)) throw new Error('无效的模型服务')
    if (typeof model !== 'string' || !model || model.length > 240 || RESERVED_KEYS.has(model)) throw new Error('无效的模型标识')
    const rawEntry = Object.hasOwn(change, 'routing')
      ? change.routing
      : { only: change.only, allowFallbacks: change.allowFallbacks }
    const entry = normalizeProviderRoutingEntry(rawEntry, { strict: true })
    const all = normalizeModelProviderRouting(next.modelProviderRouting)
    const byProvider = { ...object(all[provider]) }
    if (entry === null) {
      delete byProvider[model]
    } else {
      byProvider[model] = entry
    }
    if (Object.keys(byProvider).length === 0) delete all[provider]
    else all[provider] = byProvider
    if (Object.keys(all).length === 0) delete next.modelProviderRouting
    else next.modelProviderRouting = all
  }
  if (Object.hasOwn(input, 'retryOnFailure')) {
    if (typeof input.retryOnFailure !== 'boolean') throw new Error('自动重试设置必须是布尔值')
    next.retryOnFailure = input.retryOnFailure
  }
  if (Object.hasOwn(input, 'allowCdnFakeIp')) {
    if (typeof input.allowCdnFakeIp !== 'boolean') throw new Error('CDN Fake-IP 兼容设置必须是布尔值')
    next.allowCdnFakeIp = input.allowCdnFakeIp
  }
  // ST 兼容层安全开关：默认关闭；按需在设置或环境变量中放行本地代理、私网模型端点或明文密钥读取。
  if (Object.hasOwn(input, 'stCompatAllowLocalProxy')) {
    if (typeof input.stCompatAllowLocalProxy !== 'boolean') throw new Error('ST 兼容层本地代理开关必须是布尔值')
    next.stCompatAllowLocalProxy = input.stCompatAllowLocalProxy
  }
  if (Object.hasOwn(input, 'stCompatAllowPrivateCompletions')) {
    if (typeof input.stCompatAllowPrivateCompletions !== 'boolean') throw new Error('ST 兼容层私网模型端点开关必须是布尔值')
    next.stCompatAllowPrivateCompletions = input.stCompatAllowPrivateCompletions
  }
  if (Object.hasOwn(input, 'stCompatAllowKeysExposure')) {
    if (typeof input.stCompatAllowKeysExposure !== 'boolean') throw new Error('ST 兼容层明文密钥读取开关必须是布尔值')
    next.stCompatAllowKeysExposure = input.stCompatAllowKeysExposure
  }
  // 长按发送键 2 秒直接重新生成本轮正文；默认关闭，避免误触改写正文。
  if (Object.hasOwn(input, 'longPressSendRegenerate')) {
    if (typeof input.longPressSendRegenerate !== 'boolean') throw new Error('长按发送键重新生成设置必须是布尔值')
    next.longPressSendRegenerate = input.longPressSendRegenerate
  }
  // 设置 › 高级 › 关闭回车键发送消息：默认关闭（按回车发送）；打开后按回车只换行，点击发送键或 Ctrl/Cmd+Enter 发送。
  if (Object.hasOwn(input, 'disableEnterSend')) {
    if (typeof input.disableEnterSend !== 'boolean') throw new Error('关闭回车键发送消息设置必须是布尔值')
    next.disableEnterSend = input.disableEnterSend
  }
  // 设置 › 高级 › 新存档使用单文件格式：只决定新存档用 Format 3（SQLite）还是 Format 2。
  if (Object.hasOwn(input, 'experimentalSqliteStorage')) {
    if (typeof input.experimentalSqliteStorage !== 'boolean') throw new Error('单文件存档设置必须是布尔值')
    next.experimentalSqliteStorage = input.experimentalSqliteStorage
  }
  if (Object.hasOwn(input, 'autoOpenStatusPanel')) {
    if (typeof input.autoOpenStatusPanel !== 'boolean') throw new Error('自动打开酒馆状态面板设置必须是布尔值')
    next.autoOpenStatusPanel = input.autoOpenStatusPanel
  }
  // 设置 › 高级 › 对话按最新回复排序：默认按创建时间固定排列，打开后最近活动的对话排到最前。
  if (Object.hasOwn(input, 'recentReplyFirst')) {
    if (typeof input.recentReplyFirst !== 'boolean') throw new Error('对话排序设置必须是布尔值')
    next.recentReplyFirst = input.recentReplyFirst
  }
  // 设置 › 高级 › 只在流式输出时显示思维链：思考行在生成期间自动展开，本次思考写完就收起，
  // 不改宿主「工作步骤展示」的档位（宿主补丁见 domain/chat-reasoning-fold.js）。
  if (Object.hasOwn(input, 'reasoningStreamOnly')) {
    if (typeof input.reasoningStreamOnly !== 'boolean') throw new Error('思维链显示设置必须是布尔值')
    next.reasoningStreamOnly = input.reasoningStreamOnly
  }
  // 设置 › 高级 › 清除历史正文工具调用痕迹：默认关闭；开启后发给模型时非破坏式剥离已完成历史轮次中的前台辅助工具调用与结果。
  if (Object.hasOwn(input, 'cleanHistoryToolTraces')) {
    if (typeof input.cleanHistoryToolTraces !== 'boolean') throw new Error('清除历史正文工具调用痕迹设置必须是布尔值')
    next.cleanHistoryToolTraces = input.cleanHistoryToolTraces
  }
  // 设置 › 高级 › 后台任务最小字数限制：默认关闭；开启后正文字数须大于设定值（默认 50）才继续自动后台任务。
  if (Object.hasOwn(input, 'backgroundTaskMinCharsEnabled')) {
    if (typeof input.backgroundTaskMinCharsEnabled !== 'boolean') throw new Error('后台任务最小字数限制设置必须是布尔值')
    next.backgroundTaskMinCharsEnabled = input.backgroundTaskMinCharsEnabled
  }
  if (Object.hasOwn(input, 'backgroundTaskMinChars')) {
    if (!Number.isSafeInteger(input.backgroundTaskMinChars) || input.backgroundTaskMinChars < MIN_BACKGROUND_TASK_MIN_CHARS || input.backgroundTaskMinChars > MAX_BACKGROUND_TASK_MIN_CHARS) {
      throw new Error(`后台任务触发最小字数须为 ${MIN_BACKGROUND_TASK_MIN_CHARS}–${MAX_BACKGROUND_TASK_MIN_CHARS} 的整数`)
    }
    next.backgroundTaskMinChars = input.backgroundTaskMinChars
  }
  if (Object.hasOwn(input, 'headerItems')) {
    // null restores the shipped top bar.
    if (input.headerItems === null) delete next.headerItems
    else next.headerItems = headerItems(input.headerItems)
  }
  if (Object.hasOwn(input, 'viewTabs')) {
    // null restores the shipped tab row (all five tabs, 对话 first).
    if (input.viewTabs === null) delete next.viewTabs
    else next.viewTabs = viewTabs(input.viewTabs)
  }
  if (Object.hasOwn(input, 'contextCompaction')) {
    const supplied = object(input.contextCompaction)
    const current = contextCompactionPolicy(next.contextCompaction)
    const changedAt = Math.max(Date.now(), Number(current.foreground.revision) + 1, Number(current.background.revision) + 1)
    const nested = Object.hasOwn(supplied, 'foreground') || Object.hasOwn(supplied, 'background')
    if (!nested) {
      const legacy = compactionPolicy(supplied)
      next.contextCompaction = {
        foreground: { ...legacy, revision: changedAt },
        background: { mode: legacy.mode, rounds: legacy.rounds, percent: legacy.percent, revision: changedAt },
      }
    } else {
      const side = (name, value) => {
        if (value === undefined) return current[name]
        const normalized = name === 'foreground'
          ? compactionPolicy(value)
          : (() => {
            const item = compactionPolicy({ ...object(value), retainRounds: compactionPolicy({}).retainRounds })
            return { mode: item.mode, rounds: item.rounds, percent: item.percent, revision: item.revision }
          })()
        const { revision: ignored, ...fields } = normalized
        const { revision: _currentRevision, ...currentFields } = current[name]
        return JSON.stringify(fields) === JSON.stringify(currentFields)
          ? current[name]
          : { ...fields, revision: changedAt }
      }
      next.contextCompaction = {
        foreground: side('foreground', supplied.foreground),
        background: side('background', supplied.background),
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(input, 'backgroundTasks')) {
    next.backgroundTasks = normalizeConfiguredBackgroundTasks({ ...normalizeBackgroundTasks(next.backgroundTasks), ...object(input.backgroundTasks) })
  }
  if (input.sillyModeEnabled === true || input.compatibilityMode === true) throw new Error('silly 模式已停用')
  delete next.sillyModeEnabled
  delete next.compatibilityMode
  if (Object.hasOwn(input, 'promptSet')) applyPromptSetChange(next, object(input.promptSet))
  if (Object.hasOwn(input, 'cardPersona')) applyCardPersonaChange(next, object(input.cardPersona))
  if (Object.hasOwn(input, 'playerPersona')) {
    if (!Object.hasOwn(object(next.defaultPlaySettings), 'playerName')) {
      const { playerName } = readPlayDefaults(next)
      if (playerName !== '你') next.defaultPlaySettings = { ...next.defaultPlaySettings, playerName }
    }
    applyPlayerPersonaChange(next, object(input.playerPersona))
  }
  if (Object.hasOwn(input, 'systemAppendEnabled')) next.systemAppendEnabled = input.systemAppendEnabled === true
  if (Object.prototype.hasOwnProperty.call(input, 'webSearchEnabled')) next.webSearchEnabled = input.webSearchEnabled === true
  if (Object.prototype.hasOwnProperty.call(input, 'backgroundModel')) {
    next.backgroundModelRevision = (Number.isSafeInteger(next.backgroundModelRevision) ? next.backgroundModelRevision : 0) + 1
    if (input.backgroundModel === null) delete next.backgroundModel
    else {
      const backgroundModel = normalizeBackgroundModel(input.backgroundModel)
      if (backgroundModel === null) throw new Error('后台模型配置无效')
      next.backgroundModel = backgroundModel
    }
  }
  const legacyStory = Object.prototype.hasOwnProperty.call(input, 'storyPrompt') ? { name: 'story', text: input.storyPrompt } : null
  const promptChange = Object.prototype.hasOwnProperty.call(input, 'systemPrompt') ? object(input.systemPrompt) : legacyStory
  if (promptChange !== null) {
    const name = typeof promptChange.name === 'string' ? promptChange.name : ''
    if (name === '') throw new Error('系统提示词名称不能为空')
    const overrides = Object.assign({}, object(next.promptOverrides))
    if (promptChange.text === null) {
      delete overrides[name]
    } else {
      if (typeof promptChange.text !== 'string' || (promptChange.text.trim() === '' && !BLANK_ALLOWED_PROMPTS.has(name))) throw new Error('系统提示词不能为空')
      if (promptChange.text.length > 100000) throw new Error('系统提示词不能超过 100000 字符')
      overrides[name] = promptChange.text.trim()
    }
    if (Object.keys(overrides).length === 0) delete next.promptOverrides
    else next.promptOverrides = overrides
  }
  if (Object.prototype.hasOwnProperty.call(input, 'systemPrompts')) {
    const values = object(input.systemPrompts)
    const overrides = Object.assign({}, object(next.promptOverrides))
    for (const [name, value] of Object.entries(values)) {
      if (typeof value !== 'string' || (value.trim() === '' && !BLANK_ALLOWED_PROMPTS.has(name))) throw new Error('系统提示词不能为空: ' + name)
      if (value.length > 100000) throw new Error('系统提示词不能超过 100000 字符: ' + name)
      overrides[name] = value.trim()
    }
    if (Object.keys(overrides).length === 0) delete next.promptOverrides
    else next.promptOverrides = overrides
  }
  if (Array.isArray(input.resetSystemPrompts)) {
    const overrides = Object.assign({}, object(next.promptOverrides))
    for (const name of input.resetSystemPrompts) delete overrides[name]
    if (Object.keys(overrides).length === 0) delete next.promptOverrides
    else next.promptOverrides = overrides
  } else if (input.resetSystemPrompts === true) delete next.promptOverrides
  const slot = input.modModelSelection
  const decision = slot?.modId === 'dsh.core' && DECISION_SLOTS.some(row => row.id === slot.slotId)
  if (Object.hasOwn(input,'narrativeDamper') || Object.hasOwn(input,'decisionConnection') || decision) {
    const patch = Object.hasOwn(input,'narrativeDamper') ? input.narrativeDamper : {}
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('叙事阻尼器设置无效')
    const routes = {...decisionConnections(document)}
    const base = decisionConfig(document)
    const selections = {...next.modModels?.['dsh.core']}
    const selection = ({provider,model}) => ({provider,model})
    const saveConnection = value => {
      const {provider,model,keyName,baseUrl} = value
      routes[provider] = {provider,model,keyName,baseUrl}
      for (const {id} of DECISION_SLOTS) if (selections[id]?.provider === provider) selections[id] = {provider,model}
    }
    selections.decision ||= selection(base)
    if (Object.hasOwn(input,'decisionConnection')) {
      const connection = input.decisionConnection
      if (!Object.hasOwn(DAMPER_PROVIDERS,connection?.provider)) throw new Error('决策模型提供方无效')
      saveConnection(validateNarrativeDamperConfig({...routes[connection.provider],...connection}))
    }
    // The legacy connection editor changes the default, never an explicit use override.
    const {provider,model,keyName,baseUrl,...options} = validateNarrativeDamperConfig({
      ...base,...(patch.provider && patch.provider !== base.provider ? {model:DAMPER_PROVIDERS[patch.provider]?.model,keyName:'',baseUrl:''} : {}),...patch
    })
    if (['provider','model','keyName','baseUrl'].some(key=>Object.hasOwn(patch,key))) {
      saveConnection({provider,model,keyName,baseUrl})
      selections.decision = {provider,model}
    }
    if (decision && slot.selection) {
      const chosen = routes[slot.selection.provider]
      if (!chosen || chosen.model !== slot.selection.model) throw new Error('请先在模型页配置该决策模型')
      selections[slot.slotId] = selection(chosen)
    }
    next.narrativeDamper = options
    next.decisionConnections = routes
    next.modModels = {...next.modModels,'dsh.core':selections}
  }
  return next
}

function readDebugViewEnabled(document) {
  const { debugViewEnabled, showPlayProcess, hideContextAndReasoning } = object(document)
  if (typeof debugViewEnabled === 'boolean') return debugViewEnabled
  if (showPlayProcess === true || hideContextAndReasoning === false) return true
  // Honor an explicit legacy opt-out, and keep the default debug view for profiles without a display preference.
  return showPlayProcess !== false && hideContextAndReasoning !== true
}

export function presentTavernSettings(document, defaults) {
  const prompts = Object.keys(object(defaults)).map(function (name) {
    const custom = promptOverride(object(document), name)
    return { name, text: custom === null ? String(defaults[name] || '') : custom, customized: custom !== null }
  })
  const story = prompts.find(function (item) { return item.name === 'story' }) || { text: '', customized: false }
  const storyToolCalls = storyToolCallSettings(document)
  const debugViewEnabled = readDebugViewEnabled(document)
  const personas = playerPersonas(document)
  return {
    defaultPlaySettings: readPlayDefaults(document),
    scriptChunkSize: Number.isSafeInteger(object(document).scriptChunkSize) && document.scriptChunkSize >= 100 && document.scriptChunkSize <= 10000 ? document.scriptChunkSize : 500,
    defaultDisabledWritingSkills: Array.isArray(object(document).defaultDisabledWritingSkills) ? object(document).defaultDisabledWritingSkills.filter(name => typeof name === 'string') : [],
    defaultDisabledForegroundTools: normalizeDisabledForegroundTools(object(document).defaultDisabledForegroundTools),
    defaultPluginGameSettings: normalizeDefaultPluginGameSettings(object(document).defaultPluginGameSettings),
    modModels: structuredClone(object(document).modModels || {}),
    modelPresets: readModelPresets(document),
    defaultForegroundModel: normalizeBackgroundModel(object(document).defaultForegroundModel),
    defaultBackgroundModel: normalizeBackgroundModel(object(document).defaultBackgroundModel),
    polishModel: normalizeBackgroundModel(object(document).polishModel),
    defaultWorkbenchModel: normalizeBackgroundModel(object(document).defaultWorkbenchModel),
    defaultCompactionModel: normalizeBackgroundModel(object(document).defaultCompactionModel),
    contextCompaction: contextCompactionPolicy(object(document).contextCompaction),
    debugViewEnabled,
    showPlayProcess: debugViewEnabled,
    hideContextAndReasoning: !debugViewEnabled,
    headerItems: readHeaderItems(object(document).headerItems),
    viewTabs: readViewTabs(object(document).viewTabs),
    candidatePickMode: document?.candidatePickMode === 'send' ? 'send' : 'fill',
    candidateDismissMode: object(document).candidateDismissMode === 'after-fill' ? 'after-fill' : 'after-send',
    // existing profiles stay manual until explicitly enabled.
    
    candidateAutoGenerate: object(document).candidateAutoGenerate === true,
    // Older games without a saved count keep their original five-choice default.
    candidateTabs: object(document).candidateTabs === true,
    candidateGuidanceShortcuts: readCandidateGuidanceShortcuts(document?.candidateGuidanceShortcuts),
    polishEnabled: document?.polishEnabled === true,
    polishPrereview: document?.polishEnabled === true && document?.polishPrereview === true,
    storyGenerationMode: ['plugin-direct', 'plugin-tool-call'].includes(document?.storyGenerationMode) ? document.storyGenerationMode : 'host',
    storyGenerationProvider: typeof document?.storyGenerationProvider === 'string' ? document.storyGenerationProvider : '',
    storyPluginOutputRegex: document?.storyPluginOutputRegex === true,
    storyInputToolCall: storyToolCalls.input,
    storyOutputToolCall: storyToolCalls.output,
    storyToolThinking: storyToolCalls.thinking,
    storyToolHistoryMode: storyToolCalls.historyMode,
    providerParallelism: { ...object(object(document).providerParallelism) },
    modelProviderRouting: normalizeModelProviderRouting(object(document).modelProviderRouting),
    // A failed model request is resent once by default (tavern-retry-limiter); off means
    // the turn ends right there and the reply is only remade when the player asks.
    retryOnFailure: object(document).retryOnFailure !== false,
    allowCdnFakeIp: object(document).allowCdnFakeIp !== false,
    stCompatAllowLocalProxy: object(document).stCompatAllowLocalProxy === true,
    stCompatAllowPrivateCompletions: object(document).stCompatAllowPrivateCompletions === true,
    stCompatAllowKeysExposure: object(document).stCompatAllowKeysExposure === true,
    // 长按 1 秒发送键直接重新生成正文；默认关闭。
    longPressSendRegenerate: object(document).longPressSendRegenerate === true,
    // 设置 › 高级 › 关闭回车键发送消息：默认关闭。
    disableEnterSend: object(document).disableEnterSend === true,
    antigravityDisableCompaction: object(document).antigravityDisableCompaction !== false,
    experimentalSqliteStorage: object(document).experimentalSqliteStorage !== false,
    // Only the latest floors run a card's HTML interface; 0 renders every floor.
    autoOpenStatusPanel: object(document).autoOpenStatusPanel !== false,
    // 设置 › 高级 › 对话按最新回复排序：默认关闭，左侧对话按创建时间固定排列。
    recentReplyFirst: object(document).recentReplyFirst === true,
    // 设置 › 高级 › 只在流式输出时显示思维链：默认打开——思考内容在生成时铺开、写完即收起。
    reasoningStreamOnly: object(document).reasoningStreamOnly !== false,
    // 设置 › 高级 › 清除历史正文工具调用痕迹：默认关闭。
    cleanHistoryToolTraces: object(document).cleanHistoryToolTraces === true,
    // 设置 › 高级 › 后台任务最小字数限制：默认关闭，默认字数阈值 50。
    backgroundTaskMinCharsEnabled: object(document).backgroundTaskMinCharsEnabled === true,
    backgroundTaskMinChars: normalizeBackgroundTaskMinChars(object(document).backgroundTaskMinChars),
    // Library edits reach a running game on its next turn; only an explicit
    // reload still refreshes the card definition, initvars and MVU state.
    webSearchEnabled: object(document).webSearchEnabled === true,
    systemAppendEnabled: object(document).systemAppendEnabled !== false,
    backgroundModel: normalizeBackgroundModel(object(document).backgroundModel),
    backgroundTasks: normalizeConfiguredBackgroundTasks(object(document).backgroundTasks),
    // Card rendering uses a fixed trusted policy; legacy preferences are no longer applied.
    trustedCardMode: true,
    systemPrompts: prompts,
    promptSets: presentPromptSets(object(document)),
    cardPersonas: presentCardPersonas(object(document)),
    playerPersonas: personas,
    narrativeDamper: decisionConfig(object(document)),
    decisionConnections: decisionConnections(object(document)),
    storyPrompt: story.text,
    storyPromptCustomized: story.customized
  }
}

export function resolveSystemPrompt(document, name, fallback) {
  const custom = promptOverride(object(document), name)
  if (custom !== null) return custom
  return fallback(name)
}
