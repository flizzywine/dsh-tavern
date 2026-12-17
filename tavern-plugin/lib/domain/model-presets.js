import { normalizeBackgroundModel } from './background-model-selection.js'

// A model preset is a saved combination of some uses' models. Applying one writes those uses into the
// current game's own model set and into the defaults new games copy (conversation-models.js); nothing
// reads a preset at any other time, and no "active preset" is stored.
const CORE_USES = Object.freeze({
  'core/foreground': 'defaultForegroundModel',
  'core/background': 'defaultBackgroundModel',
  'core/workbench': 'defaultWorkbenchModel',
  'core/compaction': 'defaultCompactionModel',
  'core/polish': 'polishModel'
})
const MOD_USE = /^([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+)\/([a-zA-Z][a-zA-Z0-9_-]{0,63})$/
const MAX_PRESETS = 50

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

// `core/<use>` names a Tavern default; `<modId>/<slotId>` a registered model slot.
export function modelUse(key) {
  if (Object.hasOwn(CORE_USES, key)) return { field: CORE_USES[key] }
  const match = MOD_USE.exec(key)
  if (!match || ['constructor', 'prototype', '__proto__'].includes(match[2])) return null
  return { modId: match[1], slotId: match[2] }
}

// null keeps a use's own fallback (a background that follows the story model); the foreground has none.
function presetSelection(key, value) {
  if (value === null) {
    if (key === 'core/foreground') throw new Error('前台模型不能设为跟随')
    return null
  }
  const model = normalizeBackgroundModel(value)
  if (!model) throw new Error('模型预设里的模型配置无效')
  // 模型默认 on a slot's effort menu overrides the slot's declared effort (model-slots.js).
  if (!modelUse(key).field && value.reasoningEffort === null) model.reasoningEffort = null
  return model
}

export function normalizeModelPresetModels(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('模型预设无效')
  const models = {}
  for (const [key, selection] of Object.entries(value)) {
    if (!modelUse(key)) throw new Error('模型预设里有未知用途：' + key)
    models[key] = presetSelection(key, selection)
  }
  return models
}

export function readModelPresets(document) {
  const list = object(document).modelPresets
  return Array.isArray(list) ? structuredClone(list) : []
}

export function applyModelPresetChange(next, change) {
  const presets = readModelPresets(next)
  if (change.action === 'delete') {
    next.modelPresets = presets.filter(preset => preset.id !== change.id)
    return
  }
  if (change.action !== 'save') throw new Error('未知的模型预设操作')
  const name = typeof change.name === 'string' ? change.name.trim() : ''
  if (name === '' || name.length > 40) throw new Error('模型预设名称为 1 到 40 个字')
  const models = normalizeModelPresetModels(change.models)
  if (change.id === undefined) {
    if (presets.length >= MAX_PRESETS) throw new Error('模型预设最多 ' + MAX_PRESETS + ' 个')
    next.modelPresets = [...presets, { id: globalThis.crypto.randomUUID(), name, models }]
    return
  }
  const at = presets.findIndex(preset => preset.id === change.id)
  if (at < 0) throw new Error('模型预设不存在')
  presets[at] = { id: change.id, name, models }
  next.modelPresets = presets
}

export function findModelPreset(document, id) {
  const preset = readModelPresets(document).find(row => row.id === id)
  if (!preset) throw new Error('模型预设不存在')
  return preset
}

// The defaults new games copy.
export function applyModelPresetToDefaults(next, preset) {
  for (const [key, selection] of Object.entries(preset.models)) {
    const use = modelUse(key)
    if (use.field) next[use.field] = structuredClone(selection)
    else next.modModels = { ...object(next.modModels), [use.modId]: { ...object(next.modModels?.[use.modId]), [use.slotId]: structuredClone(selection) } }
  }
}

// A game's own model set; its story model lives in the DSH session and is returned for the caller to select.
export function applyModelPresetToConversation(chat, preset) {
  const next = { ...chat, modModels: structuredClone(object(chat.modModels)) }
  let foreground = null
  for (const [key, selection] of Object.entries(preset.models)) {
    const use = modelUse(key)
    if (key === 'core/foreground') foreground = structuredClone(selection)
    else if (key === 'core/background') next.backgroundModelSelection = structuredClone(selection)
    else if (!use.field) next.modModels[use.modId] = { ...object(next.modModels[use.modId]), [use.slotId]: structuredClone(selection) }
  }
  return { chat: next, foreground }
}

// Every model a preset names, for one availability check before anything is written.
export function modelPresetSelections(preset) {
  return Object.entries(preset.models).filter(([, selection]) => selection !== null)
    .map(([key, selection]) => ({ key, use: modelUse(key), selection }))
}
