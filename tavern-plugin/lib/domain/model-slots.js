import {normalizeNarrativeDamperConfig} from './narrative-damper.js'

import {DECISION_SLOTS} from './decision-slots.js'
export {DECISION_SLOTS}
export const CORE_MODEL_MANIFESTS = [{id:'dsh.core',name:'酒馆',modelSlots:DECISION_SLOTS}]

// Older profiles kept the single connection in the damper. Project it until first edit.
export function decisionConnections(settings) {
  if (settings.decisionConnections) return settings.decisionConnections
  const {provider,model,keyName,baseUrl} = normalizeNarrativeDamperConfig({...settings.narrativeDamper,...settings.modModels?.['dsh.core']?.decision})
  return {[provider]:{provider,model,keyName,baseUrl}}
}

// A game with its own model set picks the connection by its own choice (conversation-models.js).
export function decisionConfig(settings, slotId = 'decision', chat = {}) {
  const routes = decisionConnections(settings)
  const slots = chat.modelSetVersion === 1 ? chat.modModels?.['dsh.core'] : settings.modModels?.['dsh.core']
  const selected = slots?.[slotId] || slots?.decision
  const route = selected ? routes[selected.provider] : Object.values(routes)[0]
  return normalizeNarrativeDamperConfig({...settings.narrativeDamper,...route})
}

// Model choices are configuration, never capability or prompt-cache switches.
export function modelSlotRows(manifests, enabledIds) {
  const enabled = new Set(enabledIds)
  return manifests.filter(manifest => enabled.has(manifest.id)).flatMap(manifest =>
    (manifest.modelSlots || []).map(slot => ({ ...slot, modId: manifest.id, modName: manifest.name })))
}

export function resolveModelSlot({ slot, modId, chat = {}, settings = {}, foreground = null, defaultModel = null, scoringConfig = null }) {
  if (slot.kind === 'decision') return decisionConfig(settings, slot.id, chat)
  // A game with its own model set (conversation-models.js) never reads the defaults: a slot it has no model
  // for follows the game's own background and story models.
  const owned = chat.modelSetVersion === 1
  const own = owned ? chat.modModels?.[modId]?.[slot.id] || null
    : chat.modModels?.[modId]?.[slot.id] || settings.modModels?.[modId]?.[slot.id]
  if (slot.kind === 'scoring') return { ...structuredClone(scoringConfig), ...structuredClone(own || defaultModel || {}) }
  const background = slot.fallback === 'background'
    ? chat.backgroundModelSelection || (owned ? null : settings.defaultBackgroundModel) : null
  const selection = own || background || foreground || settings.defaultForegroundModel || defaultModel
  if (!selection) return null
  // A slot's declared `reasoning` is its initial effort (the phone call: off); only an effort chosen
  // for this slot itself overrides it - not the foreground or background model's effort it falls back to. A stored
  // `reasoningEffort: null` is an explicit 模型默认: no effort is sent.
  const chosen = { ...structuredClone(selection), ...(slot.reasoning && !(own && Object.hasOwn(own, 'reasoningEffort')) ? { reasoningEffort: slot.reasoning } : {}) }
  if (chosen.reasoningEffort === null) delete chosen.reasoningEffort
  return chosen
}

// The slot's default effort applies only where the chosen model offers it (a model without reasoning levels rejects
// any effort); otherwise the selection resolves as if the slot declared none. `efforts(selection)` lists the offers.
export async function resolveModelSlotOffered(input, efforts) {
  const chosen = resolveModelSlot(input)
  if (!chosen || !input.slot.reasoning || chosen.reasoningEffort !== input.slot.reasoning) return chosen
  if ((await efforts(chosen))?.some(row => row.id === input.slot.reasoning)) return chosen
  return resolveModelSlot({ ...input, slot: { ...input.slot, reasoning: undefined } })
}

// The caller backs up once and persists through the existing settings owners.
// Existing slot values (including an explicit null) always win over legacy data.
export function migrateModelSlots(settings, legacySelections) {
  const next = structuredClone(settings)
  next.modModels ||= {}
  for (const { modId, slotId, selection } of legacySelections) {
    if (!selection || typeof selection !== 'object') continue
    next.modModels[modId] ||= {}
    if (!Object.hasOwn(next.modModels[modId], slotId)) next.modModels[modId][slotId] = structuredClone(selection)
  }
  return next
}
