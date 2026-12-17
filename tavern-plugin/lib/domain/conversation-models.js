import { configuredChatBackgroundModel, normalizeBackgroundModel } from './background-model-selection.js'

// Each play game owns its whole model set, as DSH keeps each session's story model: a new game copies the
// defaults once, and a later change of the defaults only reaches games started after it (owner, 12-16).
// `modelSetVersion: 1` marks a game whose slot and background models no longer read the defaults.
export function conversationModelDefaults(settings) {
  return {
    modelSetVersion: 1,
    modModels: structuredClone(settings.modModels || {}),
    backgroundModelSelection: normalizeBackgroundModel(settings.defaultBackgroundModel)
  }
}

// An older game keeps the models it was using: its own choices, else the defaults it followed then.
export function adoptConversationModels(chat, settings = {}) {
  if (chat.modelSetVersion === 1) return chat
  const modModels = structuredClone(settings.modModels || {})
  for (const [modId, slots] of Object.entries(chat.modModels || {})) {
    for (const [slotId, selection] of Object.entries(slots || {})) {
      // A game's null used to mean "follow the default".
      if (selection) (modModels[modId] ||= {})[slotId] = structuredClone(selection)
    }
  }
  const next = { ...chat, modelSetVersion: 1, modModels, backgroundModelSelection: configuredChatBackgroundModel(chat, settings) }
  delete next.backgroundModelRevision
  return next
}
