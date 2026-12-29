import { projectAgentContent, projectAgentMessageText } from './runtime-content-projection.js'
import { historyScanDepth, matchesWorldBookKeywords, worldBookSettings } from './worldbook-activation.js'
import { extractMvuStoryText } from './mvu-background-settlement.js'
import { isCustomWorldbookEntry, isMvuCodeEntry, isMvuUpdateEntry, isWorldBookTemplateEntry, projectWorldBookTemplates } from './worldbook-recall.js'
import { withPluginWorldbookEntries } from './plugin-worldbook.js'
import { inspectWorldBookDocument } from './worldbook-resource.js'
import { hasTavernHelperVariableMacro } from './tavern-helper-variable-macros.js'
import { isExcludedVariableRow } from './tavern-helper-context.js'
import { mvuRuleTextKey, renderMvuNpcRegistrations, selectMvuNpcRegistrations } from './mvu-npc-registration.js'
import { isIdentityOnlyEntry, withIdentityNames } from './worldbook-entry-classification.js'
import { cardWritesTo, deliveredBubbleEntries, unmarkedBubbleTitle } from './dialogue-bubbles.js'
import { currentVariableSnapshot } from './read-variables.js'
import { projectWorldbookEntriesWithGates } from './worldbook-gate.js'

// An entry that only names the player or the card reads as plain text with this game's names: constants stay in the
// fixed prefix, non-constants enter static auto-injection and static files, and a rename refreshes them on the next request.
function withGameNames(record, chat, card) {
  const entries = record?.view?.entries
  if (!entries?.some(isIdentityOnlyEntry)) return record
  const names = { user: chat?.macroState?.userName || '你', char: String(card?.name ?? chat?.cardName ?? '') }
  return { ...record, view: { ...record.view, entries: entries.map(entry => isIdentityOnlyEntry(entry) ? withIdentityNames(entry, names) : entry) } }
}

// 对话气泡 entries: the ones the game delivers as text (deliveredBubbleEntries), by this card's 对话气泡.
async function withDeliveredBubbles(record, chat, cardBubbles, worldBooks) {
  const entries = record?.view?.entries
  const unmarked = entries?.some(unmarkedBubbleTitle)
  if (!unmarked && !entries?.some(entry => entry.rawEntry?.extensions?.dsh_tavern_helper_extra?.forkDialogueBubbles)) return record
  const inCardBook = unmarked ? await bubbleBookOf(record, chat, worldBooks) : () => false
  return { ...record, view: { ...record.view, entries: deliveredBubbleEntries(entries, chat?.cardPath, await cardBubbles(chat?.cardPath), inCardBook) } }
}

// Whether an entry of the game's book sits in a book the 对话气泡 setting writes to (dialogue-bubbles.js cardWritesTo):
// the library's merged read names each entry's book. A game's own copy of the book (openingWorldbookSnapshot) keeps
// no such origin, so none of its entries counts as one.
async function bubbleBookOf(record, chat, worldBooks) {
  if (!chat?.cardPath || chat.openingWorldbookSnapshot?.version === 1) return () => false
  const binding = await worldBooks.binding(chat.cardPath)
  const origin = entry => record.mergedSources
    ? record.mergedSources.find(book => book.entries.some(item => String(item.uid) === String(entry.sourceUid)))?.source
    : record.source
  return entry => { const source = origin(entry); return !!source && cardWritesTo(source, binding, chat.cardPath) }
}

const LOCATION_KEY_RE = /地点|位置|场所|场景|区域|所在|location|place|scene|area/i
const PRESENCE_FLAG_RE = /在场|同行|present|in_?scene/i
const ROSTER_CONTAINER_RE = /同伴|角色|人物|npc|队伍|成员|characters?|companions?|party|roster|members?/i
const GLOBAL_SCOPE_RE = /世界|环境|全局|当前|场景|主角|玩家|自己|world|env|global|current|scene|player|protagonist|hero|self|mc/i

function isShortToken(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120
}

function hasExplicitPresenceFlag(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  for (const [key, value] of Object.entries(obj)) {
    if (!key.startsWith('$') && PRESENCE_FLAG_RE.test(key) && value === true) return true
  }
  return false
}

function collectLocationStrings(obj, out, depth = 0) {
  if (depth > 3 || !obj || typeof obj !== 'object' || Array.isArray(obj)) return
  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith('$')) continue
    if (LOCATION_KEY_RE.test(key)) {
      if (isShortToken(value)) out.push(value.trim())
      else if (Array.isArray(value)) {
        for (const item of value) if (isShortToken(item)) out.push(item.trim())
      } else if (value && typeof value === 'object') {
        collectLocationStrings(value, out, depth + 1)
      }
    }
  }
}

function collectLocationPresenceTokens(node, parentKey = '', depth = 0, out = [], scope = 'global') {
  if (depth > 6 || node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    if (scope === 'global') {
      for (const item of node) {
        if (isShortToken(item)) out.push(item.trim())
      }
    }
    return out
  }
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('$')) continue

    if (scope === 'roster') {
      if (value && typeof value === 'object' && !Array.isArray(value) && hasExplicitPresenceFlag(value)) {
        out.push(key)
        collectLocationStrings(value, out)
      }
      continue
    }

    if (PRESENCE_FLAG_RE.test(key)) {
      if (value === true && parentKey && !parentKey.startsWith('$')) {
        out.push(parentKey)
      } else if (isShortToken(value)) {
        out.push(value.trim())
      } else if (Array.isArray(value)) {
        for (const item of value) if (isShortToken(item)) out.push(item.trim())
      }
      continue
    }

    if (ROSTER_CONTAINER_RE.test(key)) {
      if (Array.isArray(value)) {
        for (const item of value) if (isShortToken(item)) out.push(item.trim())
      } else if (value && typeof value === 'object') {
        collectLocationPresenceTokens(value, key, depth + 1, out, 'roster')
      }
      continue
    }

    if (scope === 'global' && LOCATION_KEY_RE.test(key)) {
      if (isShortToken(value)) {
        out.push(value.trim())
      } else if (Array.isArray(value)) {
        for (const item of value) if (isShortToken(item)) out.push(item.trim())
      } else if (value && typeof value === 'object') {
        collectLocationStrings(value, out)
      }
      continue
    }

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nextScope = scope === 'global' && GLOBAL_SCOPE_RE.test(key) ? 'global' : 'other'
      if (nextScope === 'global') {
        collectLocationPresenceTokens(value, key, depth + 1, out, 'global')
      } else if (hasExplicitPresenceFlag(value)) {
        out.push(key)
        collectLocationStrings(value, out)
      } else if (scope === 'global' && depth === 0 && key === '剧情' && Object.hasOwn(value, '当前地点') && isShortToken(value.当前地点)) {
        out.push(value.当前地点.trim())
      }
    }
  }
  return out
}

function isConditionalMvuUpdateEntry(entry) {
  if (entry?.gateControlled === true && entry?.constant === true) return false
  const explicitNonConstant = entry?.rawEntry && typeof entry.rawEntry === 'object'
    ? entry.rawEntry.constant === false
    : entry?.constant === false
  if (!explicitNonConstant) return false
  return Array.isArray(entry?.primaryKeys) && entry.primaryKeys.some(key => String(key || '').trim() !== '')
}

export function partitionMvuUpdateRules(entries) {
  const constantEntries = []
  const conditionalEntries = []
  for (const entry of entries) {
    if (isConditionalMvuUpdateEntry(entry)) conditionalEntries.push(entry)
    else constantEntries.push(entry)
  }
  return { constantEntries, conditionalEntries }
}

function buildMvuUpdateScanText({ chat, target, projection }) {
  const parts = []
  if (target?.message) {
    const projected = projectAgentMessageText(target.message, projection)
    const story = extractMvuStoryText(projected, { allowEmpty: true }) || projected
    if (story && story.trim()) parts.push(story.trim())
  }
  if (Array.isArray(chat?.messages) && Number.isInteger(target?.messageId) && target.messageId > 0) {
    const userMessage = chat.messages.slice(0, target.messageId).findLast(
      message => message?.role === 'user' && !isExcludedVariableRow(message)
    )
    if (userMessage) {
      const userText = projectAgentMessageText(userMessage, projection)
      if (userText && userText.trim()) parts.push(userText.trim())
    }
  }
  const statData = target?.variables?.stat_data
  if (statData && typeof statData === 'object') {
    const stateTokens = [...new Set(collectLocationPresenceTokens(statData))]
    if (stateTokens.length) parts.push(stateTokens.join(' '))
  }
  return parts.join('\n')
}

/**
 * Keep all constant (or keyless) [mvu_update] entries unconditionally first to protect
 * Prompt Cache prefix stability; trigger explicit constant === false entries with keys
 * only when matched against current story, player input, and location/presence state.
 */
export function filterMvuUpdateRuleEntries(entries, { chat, target, worldBook, projection, settings = worldBookSettings(worldBook) } = {}) {
  const list = Array.isArray(entries) ? entries : []
  const { constantEntries, conditionalEntries } = partitionMvuUpdateRules(list)
  if (conditionalEntries.length === 0) return list
  // Without a target turn or during an explicit manual variable retry, keep all rules as a safety net.
  if (!target || target?.message?.mvu?.variableRetry === true) {
    return [...constantEntries, ...conditionalEntries]
  }
  const scanText = buildMvuUpdateScanText({ chat, target, projection })
  if (!scanText) return [...constantEntries, ...conditionalEntries]
  // The roster selector already considered names, identities, the previous turn and its fallback.
  const triggered = conditionalEntries.filter(entry => entry.mvuNpcRegistration?.selected || matchesWorldBookKeywords(entry, scanText, settings))
  return [...constantEntries, ...triggered]
}

/** Select the rules for both play and evaluation, before any template execution. */
export function selectMvuSettlementRules(entries, { chat = {}, target, worldBook, projection } = {}) {
  const isGatePromotedCustom = entry => isCustomWorldbookEntry(entry) && entry.gateControlled === true && entry.enabled === true && entry.constant === true
  const enabled = entries.filter(entry =>
    entry.enabled !== false && !isMvuCodeEntry(entry) && (isMvuUpdateEntry(entry) || isGatePromotedCustom(entry)) && entry.content?.trim())
  const context = { chat, target, projection, settings: worldBookSettings(worldBook) }
  const active = filterMvuUpdateRuleEntries(selectMvuNpcRegistrations(enabled, context), context)
  // Preserve the first active rule's position, even when a later copy supplies the NPC profile.
  const unique = new Map()
  for (const entry of active) {
    const key = mvuRuleTextKey(entry.content)
    const first = unique.get(key)
    if (!first) unique.set(key, entry)
    else if (entry.mvuNpcRegistration && !first.mvuNpcRegistration) {
      unique.set(key, { ...first, mvuNpcRegistration: entry.mvuNpcRegistration })
    }
  }
  return renderMvuNpcRegistrations([...unique.values()])
}

// The world book a game plays with, as the background and recall read it. cardBubbles(cardPath): the card's
// 对话气泡, 'on' | 'off' | null (card-stage-settings.js cardBubbleChoice).
export function createPlayWorldBook({ worldBooks, readChatCard, poolEntries = async () => [], worldbookGates = async () => [], onWorldbookGateError, readOnlyTemplateRuntime, globalVariables = async () => ({}), cardBubbles = async () => null }) {
  async function applyGates(entries, { chat, card, stage, statData }) {
    if (!Array.isArray(entries) || !entries.length || typeof worldbookGates !== 'function') {
      return { entries, changed: false }
    }
    const gates = await worldbookGates(chat?.sessionId || '')
    if (!Array.isArray(gates) || !gates.length) return { entries, changed: false }
    return await projectWorldbookEntriesWithGates({
      entries,
      gates,
      context: { gameId: chat?.sessionId || '', chat, card, stage, statData },
      onError: onWorldbookGateError
    })
  }
  async function mvuUpdateRules(chat, card, target) {
    const worldBook = await worldBooks.bound(chat.cardPath, card, chat)
    const cardEntries = card?.character_book?.entries && typeof card.character_book.entries === 'object'
      ? inspectWorldBookDocument(card.character_book).entries.map(entry => ({ ...entry, ref: 'card-mvu:' + entry.ref, sourceUid: 'card-mvu:' + entry.sourceUid }))
      : []
    // A standalone binding can replace the embedded book in bound(). Settlement
    // still needs the card's own rules, once each when the book is also bound.
    const combinedEntries = [...cardEntries, ...(worldBook?.view?.entries || [])]
    const statData = target?.variables?.stat_data ?? currentVariableSnapshot(chat).snapshot ?? null
    const { entries: gatedEntries } = await applyGates(combinedEntries, { chat, card, stage: 'settlement', statData })
    const options = { charName: card?.name, macroState: chat.macroState }
    const entries = selectMvuSettlementRules(gatedEntries, {
      chat, target, worldBook, projection: options
    })
    if (!entries.some(entry => isWorldBookTemplateEntry(entry) || hasTavernHelperVariableMacro(entry.content))) {
      return entries.map(entry => projectAgentContent(entry.content, options).agentText).filter(Boolean)
    }
    // Render only settlement rules in a read-only projection. Never run ordinary
    // worldbook controllers again or send failed templates to the model as code.
    const projected = await projectWorldBookTemplates({ worldBook, selectedEntries: entries,
      mvuUpdateOnly: true, includeConstants: true, runtime: await readOnlyTemplateRuntime(chat.sessionId),
      globalVariables: await globalVariables(), chat, card, messageVariables: target?.variables })
    if (projected.diagnostics.length) throw new Error('MVU 更新规则模板执行失败：' + projected.diagnostics.map(item => item.ref + ' (' + item.code + ')').join('、'))
    return projected.renderedEntries.map(entry => entry.text)
  }
  // An unreadable book has no known depth: callers then use the complete read.
  async function worldBookScanDepth(chat) {
    try { return historyScanDepth(await worldBooks.bound(chat.cardPath, await readChatCard(chat), chat)) }
    catch { return Infinity }
  }
  // What recall, world book search and screening read: the bound book plus plugin entries (tavern.worldbookEntries).
  async function playWorldBook(chat, card) {
    const record = await worldBooks.bound(chat.cardPath, card, chat)
    const played = await withDeliveredBubbles(record, chat, cardBubbles, worldBooks)
    let result
    if (!chat?.sessionId) {
      result = withGameNames(played, chat, card)
    } else {
      const turn = Number(chat.messages?.findLast(message => message?.role === 'assistant')?.turn) || 0
      result = withGameNames(withPluginWorldbookEntries(played, await poolEntries({ gameId: chat.sessionId, turn })), chat, card)
    }
    if (!result?.view?.entries?.length) return result
    const statData = currentVariableSnapshot(chat).snapshot ?? null
    const { entries: gatedEntries, changed } = await applyGates(result.view.entries, { chat, card, stage: 'foreground', statData })
    if (!changed) return result
    return {
      ...result,
      view: {
        ...result.view,
        entries: gatedEntries,
        enabledCount: gatedEntries.filter(entry => entry.enabled !== false).length
      }
    }
  }

  return { playWorldBook, worldBookScanDepth, mvuUpdateRules }
}
