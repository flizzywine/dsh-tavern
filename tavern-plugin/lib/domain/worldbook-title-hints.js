import { activateWorldBook, estimateWorldBookTokens, promptOrder } from './worldbook-activation.js'
import { isStaticWorldbookSkillEntry } from './worldbook-entry-classification.js'
import { isWorldbookPromptSkillEntry } from './worldbook-skill-entries.js'
import { worldbookEntryTitle } from './worldbook-entry-title.js'
import { promptSection } from './prompt-section.js'
import { toolResultsOf } from './tool-result-message.js'
import { lorebookQueryAction } from './foreground-tools.js'
import { readLorebookReceipt } from './worldbook-files.js'

const RECENT_STORY_ROUNDS = 10
const TITLE_HINT_TOKEN_BUDGET = 256
const TITLE_HINT_LABEL = '可能用到的世界书条目：'

function parseJson(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return null }
}

/** Recent successful model-visible lookups with their latest turn.
 * 优先读权威 Chat 持久化记录，老存档回退扫描原生 session.surface；跳过已压缩轮次之前的数据。 */
export function recentWorldbookLookupTurns(session, messages, { chat = null, maxRounds = RECENT_STORY_ROUNDS } = {}) {
  const paths = new Map(), ids = new Map()
  const record = (map, key, turn) => {
    if (typeof key !== 'string' || !key) return
    const t = Number.isSafeInteger(turn) ? turn : 0
    if (!map.has(key) || t > map.get(key)) map.set(key, t)
  }
  const limit = Number.isSafeInteger(maxRounds) && maxRounds > 0 ? maxRounds : RECENT_STORY_ROUNDS
  const compactedThrough = chat?.compaction?.version === 1 && Number.isSafeInteger(chat.compaction.throughTurn)
    ? chat.compaction.throughTurn
    : 0
  const recentAssistantTurns = []
  if (Array.isArray(messages)) {
    for (let i = messages.length - 1; i >= 0 && recentAssistantTurns.length < limit; i--) {
      const message = messages[i]
      if (message?.role !== 'assistant' || message.placeholder === true || message.greeting === true || message.regenerationDiscarded === true) continue
      if (Number.isSafeInteger(message.turn) && message.turn > compactedThrough) recentAssistantTurns.push(message.turn)
    }
  }
  const latestTurn = recentAssistantTurns[0] ?? 0
  let collectedFromChat = false

  if (Array.isArray(chat?.worldBookLookups) && chat.worldBookLookups.length > 0) {
    collectedFromChat = true
    for (const entry of chat.worldBookLookups.slice(-limit)) {
      const entryTurn = Number.isSafeInteger(entry?.turn) ? entry.turn : latestTurn
      if (compactedThrough > 0 && entryTurn > 0 && entryTurn <= compactedThrough) continue
      for (const p of Array.isArray(entry?.paths) ? entry.paths : []) record(paths, p, entryTurn)
      for (const id of Array.isArray(entry?.ids) ? entry.ids : []) record(ids, id, entryTurn)
    }
  }
  if (!collectedFromChat && Array.isArray(messages)) {
    let seenReplies = 0
    for (let i = messages.length - 1; i >= 0 && seenReplies < limit; i--) {
      const message = messages[i]
      if (message?.role !== 'assistant' || message.placeholder === true || message.greeting === true || message.regenerationDiscarded === true) continue
      seenReplies += 1
      const msgTurn = Number.isSafeInteger(message.turn) ? message.turn : 0
      if (compactedThrough > 0 && msgTurn > 0 && msgTurn <= compactedThrough) continue
      if (message.worldbookLookups && typeof message.worldbookLookups === 'object') {
        collectedFromChat = true
        for (const p of Array.isArray(message.worldbookLookups.paths) ? message.worldbookLookups.paths : []) record(paths, p, msgTurn)
        for (const id of Array.isArray(message.worldbookLookups.ids) ? message.worldbookLookups.ids : []) record(ids, id, msgTurn)
      }
    }
  }
  if (collectedFromChat) return { paths, ids }
  if (!session?.surface?.nodes || typeof session.eventAt !== 'function') return { paths, ids }
  const turns = new Set(recentAssistantTurns)
  if (!turns.size) return { paths, ids }

  const oldest = Math.min(...turns), results = new Map()
  const nodes = session.surface.nodes
  for (let i = nodes.length - 1; i >= 0; i--) {
    const event = session.eventAt(nodes[i])
    if (!['assistant/message', 'tool/result'].includes(event?.type)) continue
    const { turn, message, error, meta } = event.data || {}
    if (turn < oldest) break
    if (!turns.has(turn)) continue
    if (event.type === 'tool/result' && !error) {
      for (const result of toolResultsOf(message)) {
        if (!result.isError) results.set(turn + ':' + result.toolCallId, { content: result.content, meta })
      }
    }
    if (event.type !== 'assistant/message' || message?.source?.kind !== 'model') continue
    for (const call of message.content || []) {
      if (call?.type !== 'tool-call') continue
      const action = lorebookQueryAction(call.name, parseJson(call.arguments))
      if (call.name !== 'read' && action !== 'read' && action !== 'search') continue
      const result = results.get(turn + ':' + call.id)
      if (!result) continue
      const body = result.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n')
      if (!body.trim()) continue
      if (call.name === 'read') {
        const file = parseJson(call.arguments)?.file_path
        record(paths, file, turn)
      } else if (action === 'read') {
        const receipt = readLorebookReceipt(body, result.meta)
        if (receipt) record(ids, receipt.id, turn)
      } else if (Array.isArray(result.meta?.lorebookGrepIds)) {
        for (const id of result.meta.lorebookGrepIds) record(ids, id, turn)
      } else {
        const matches = parseJson(body)?.matches
        if (!Array.isArray(matches)) continue
        for (const match of matches) {
          // The generated heading is line 1. A title by itself carries no lore.
          if (match?.line > 2 && typeof match.path === 'string' && typeof match.text === 'string' && match.text.trim()) record(paths, match.path, turn)
        }
      }
    }
  }
  return { paths, ids }
}

/** Recent successful model-visible lookups. 优先读权威 Chat 持久化记录，老存档回退扫描原生 session.surface。 */
export function recentWorldbookLookups(session, messages, options = {}) {
  const { paths, ids } = recentWorldbookLookupTurns(session, messages, options)
  return { paths: new Set(paths.keys()), ids: new Set(ids.keys()) }
}

/** Advisory only: reuse keyword/history/secondary-key matching without recording
 * reads or restricting the searchable file set. Body token budgets do not apply
 * to titles. Runtime preprocessing has already established visibility. */
export function worldbookTitleHints(input) {
  const entries = (input.worldBook?.view?.entries || []).filter(entry => !isWorldbookPromptSkillEntry(entry) && isStaticWorldbookSkillEntry(entry))
  const recentRefs = new Set(input.recentlyReadRefs)
  const matched = activateWorldBook({ ...input, entries, isCoolingDown: entry => recentRefs.has(entry.ref), ignoreBudget: true })
  return formatWorldbookTitleHints(promptOrder(matched.entries))
}

export function formatWorldbookTitleHints(entries) {
  const seen = new Set()
  const shown = []
  let remaining = TITLE_HINT_TOKEN_BUDGET - estimateWorldBookTokens(promptSection('lorebook_title_hints', TITLE_HINT_LABEL))
  for (const entry of entries) {
    const title = [...worldbookEntryTitle(entry)].slice(0, 80).join('')
    if (seen.has(title)) continue
    const cost = estimateWorldBookTokens((shown.length ? '、' : '') + title)
    if (cost > remaining) continue
    shown.push(title)
    seen.add(title)
    remaining -= cost
    if (remaining === 0) break
  }
  return shown.length ? promptSection('lorebook_title_hints', TITLE_HINT_LABEL + shown.join('、')) : ''
}
