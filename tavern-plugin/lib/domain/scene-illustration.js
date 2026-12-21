import { createHash } from 'node:crypto'
import { stripHtmlMarkup } from './html-strip.js'
import { projectAgentContent } from './runtime-content-projection.js'
import { ScenePrefixHash } from './scene-prefix-hash.js'
import { validMessageUid } from './message-uid.js'

// A reply's scene target: the key media of that reply is bound to (plugin pictures, the
// stage), so it follows the text version shown and a rewound or rewritten branch.
// (Pictures Tavern itself once drew are no longer kept; image plugins draw them now.)
const hash = value => createHash('sha256').update(value).digest('hex')

export function sceneTarget(chat, turn) {
  turn = Number(turn)
  if (!Number.isSafeInteger(turn) || turn < 1) throw new Error('正文轮次不合法')
  if (!chat || !['story', 'script'].includes(chat.mode || 'story')) throw new Error('请先打开游玩对话')
  if(chat.sceneTargets){
    if(chat.sceneTargets[turn])return {...chat.sceneTargets[turn]}
    throw Object.assign(new Error('这段正文已不存在'),{code:'SCENE_TARGET_UNAVAILABLE'})
  }
  return computeSceneTarget(chat, turn)
}

/** The key from the chat itself, ignoring any precomputed sceneTargets (they embed the chat id). */
/** The digest a reply's scene key uses for its text (computeSceneTarget). */
export function sceneSourceDigest(text) {
  return hash(String(text ?? ''))
}

// Incremental SHA-256 prefix cursor per messages array: turns O(T^2 * L) loops of
// computeSceneTarget(chat, 1..T) into O(T * L) while staying safe under in-place mutations.
const scenePrefixCursorCache = new WeakMap()

function getScenePrefixHash(chatId, messages, index) {
  let byChatId = scenePrefixCursorCache.get(messages)
  if (!byChatId) { byChatId = new Map(); scenePrefixCursorCache.set(messages, byChatId) }
  let entry = byChatId.get(chatId)
  if (!entry) {
    entry = {
      hasher: new ScenePrefixHash().update('[' + JSON.stringify(chatId === undefined ? null : chatId) + ',['),
      count: 0,
      snapshots: []
    }
    if (byChatId.size >= 4) byChatId.delete(byChatId.keys().next().value)
    byChatId.set(chatId, entry)
  }
  // Verify cached prefix rows match (guards against in-place mutation of messages).
  let valid = entry.count <= index
  if (valid) {
    for (let i = 0; i < entry.count; i++) {
      const m = messages[i], s = entry.snapshots[i]
      if (!s || m !== s.ref || m?.role !== s.role || m?.turn !== s.turn || (m?.sourceText ?? m?.text) !== s.text) {
        valid = false
        break
      }
    }
  }
  if (!valid) {
    // Non-monotonic index or mutated earlier row: reset cursor cleanly.
    const fresh = new ScenePrefixHash().update('[' + JSON.stringify(chatId === undefined ? null : chatId) + ',[')
    const snaps = []
    for (let i = 0; i < index; i++) {
      const item = messages[i]
      const text = item?.sourceText ?? item?.text
      fresh.update((i > 0 ? ',' : '') + JSON.stringify([item?.role, item?.turn, text]))
      snaps.push({ ref: item, role: item?.role, turn: item?.turn, text })
    }
    entry.hasher = fresh
    entry.count = index
    entry.snapshots = snaps
    return entry.hasher
  }
  for (let i = entry.count; i < index; i++) {
    const item = messages[i]
    const text = item?.sourceText ?? item?.text
    entry.hasher.update((i > 0 ? ',' : '') + JSON.stringify([item?.role, item?.turn, text]))
    entry.snapshots.push({ ref: item, role: item?.role, turn: item?.turn, text })
  }
  entry.count = index
  return entry.hasher
}

export function computeSceneTarget(chat, turn) {
  turn = Number(turn)
  const messages = chat.messages || []
  const index = messages.findIndex(message => message?.role === 'assistant' && Number(message.turn || (message.greeting ? 1 : 0)) === Number(turn))
  if (index < 0) throw Object.assign(new Error('这段正文已不存在'), { code: 'SCENE_TARGET_UNAVAILABLE' })
  const message = messages[index]
  const swipeId = Math.max(0, Number(message.swipeId) || 0)
  const source = String(message.swipes?.[swipeId] ?? message.sourceText ?? message.text ?? '')
  // 自动精修 rewords a reply without changing its scene: it keeps the original text's digest.
  const sourceDigest = message.polishedFrom || hash(source)
  // A prefix digest distinguishes rolled-back/replaced story branches, while
  // appending later rounds or changing variable metadata does not invalidate art.
  const hasher = getScenePrefixHash(chat.id, messages, index)
  const suffix = '],' + JSON.stringify([index, turn, swipeId, sourceDigest]).slice(1)
  const key = hasher.digest(suffix)
  return { key, turn: Number(turn), swipeId, sourceDigest, source, ...(validMessageUid(message.messageUid) ? { messageUid: message.messageUid } : {}) }
}

export function projectedSceneText(source, macroState, options = {}) {
  const regexScripts = Array.isArray(options?.regexScripts) ? options.regexScripts : undefined
  const projected = projectAgentContent(source, { macroState, ...(regexScripts ? { regexScripts } : {}) })
  const text = regexScripts ? projected.displayText : projected.agentText
  return stripHtmlMarkup(text).trim()
}

/** Read-only access to old scene pictures; never writes story messages or game state. */
