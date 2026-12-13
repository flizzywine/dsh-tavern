import { projectAgentContent } from './runtime-content-projection.js'
import { historyScanDepth } from './worldbook-activation.js'
import { isMvuCodeEntry, isMvuUpdateEntry, isWorldBookTemplateEntry, projectWorldBookTemplates } from './worldbook-recall.js'
import { withPluginWorldbookEntries } from './plugin-worldbook.js'
import { inspectWorldBookDocument } from './worldbook-resource.js'
import { hasTavernHelperVariableMacro } from './tavern-helper-variable-macros.js'
import { projectMvuNpcRegistration } from './mvu-npc-registration.js'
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
    const seen = new Set()
    const enabledRules = gatedEntries.filter(entry => {
      if (entry.enabled === false || isMvuCodeEntry(entry) || !isMvuUpdateEntry(entry)) return false
      const content = entry.content?.trim()
      if (!content || seen.has(content)) return false
      seen.add(content)
      return true
    })
    const options = { charName: card?.name, macroState: chat.macroState }
    const entries = projectMvuNpcRegistration(enabledRules, { chat, target, projection: options })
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
