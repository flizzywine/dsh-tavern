import { computeSceneTarget } from './scene-illustration.js'
import { sceneSlotKeys } from './scene-slots.js'

/** The scene module owns all picture keys, including extra slots and retained history. */
export function sceneSaveKeyMap(states, targetChatId, { result = new Map(), indexedChat, pluginKeys } = {}) {
  for (const state of states) {
    // A target depends on its prefix and selected swipe. Reuse the already
    // indexed current branch until the first difference, including user rows.
    let shared = indexedChat && state.id === indexedChat.id
    for (const [index, message] of (state.messages || []).entries()) {
      if (shared) {
        const known = indexedChat.messages[index]
        shared = index < indexedChat.messages.length && message?.role === known?.role &&
          message?.turn === known?.turn && message?.greeting === known?.greeting &&
          (message?.sourceText ?? message?.text) === (known?.sourceText ?? known?.text) &&
          message?.polishedFrom === known?.polishedFrom && message?.swipeId === known?.swipeId &&
          message?.swipes?.[Math.max(0, Number(message?.swipeId) || 0)] === known?.swipes?.[Math.max(0, Number(known?.swipeId) || 0)]
        if (shared) continue
      }
      if (message?.role !== 'assistant') continue
      const turn = Number(message.turn || (message.greeting ? 1 : 0))
      let oldKey, newKey
      try {
        oldKey = computeSceneTarget(state, turn).key
        newKey = computeSceneTarget({ ...state, id: targetChatId }, turn).key
      } catch { continue } // Non-story messages have no illustration target.
      pluginKeys?.set(turn + '\u0000' + oldKey, newKey)
      const oldSlots = sceneSlotKeys([oldKey]), newSlots = sceneSlotKeys([newKey])
      oldSlots.forEach((key, index) => result.set(key, newSlots[index]))
    }
  }
  return result
}
