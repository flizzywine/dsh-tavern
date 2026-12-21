import { sceneTarget, projectedSceneText } from './scene-illustration.js'
import { sceneWorldbookBinding } from './scene-worldbook.js'
import { projectAgentContent } from './runtime-content-projection.js'

const storyTurnOf = message => Number(message?.turn || (message?.greeting ? 1 : 0))
const isPlay = chat => ['story', 'script'].includes(chat?.mode || 'story')

/**
 * Read-only turn material for the public plugin API. Uses the latest floors'
 * summaries and indexed scene targets, so a per-turn notification never reads
 * the complete history of a long save.
 */
// The latest floors answer every per-turn read (the latest turn, the stage's last ten).
export const RECENT_FLOORS = 32

export function createPluginTurnReader(deps) {
  // The latest floors' summaries, with `from` the absolute index of the first; the whole
  // summary list (`from` 0) only where storage cannot read the latest floors alone.
  async function resolveGame(sessionId, { whole = false } = {}) {
    const recent = !whole && deps.recentState ? await deps.recentState(sessionId, RECENT_FLOORS) : null
    const state = recent || await deps.sessionState(sessionId)
    if (!state || !isPlay(state)) return null
    return { chatId: state.id, sessionId: state.sessionId || sessionId, state, from: recent ? recent.messagesFrom : 0 }
  }

  function targetFrom(chat, turn) {
    if (!chat) return null
    try { return sceneTarget(chat, turn) } catch (error) {
      if (error.code === 'SCENE_TARGET_UNAVAILABLE') return null
      throw error
    }
  }

  async function currentTarget(sessionId, turn) { return targetFrom(await deps.sceneState(sessionId, [turn]), turn) }
  async function currentKey(sessionId, turn) { return (await currentTarget(sessionId, turn))?.key ?? null }

  // Historical projections share one indexed read instead of reopening the game per turn.
  async function currentTargets(sessionId, turnNumbers) {
    if (!turnNumbers.length) return new Map()
    const chat = await deps.sceneState(sessionId, turnNumbers)
    return new Map(turnNumbers.map(turn => [turn, targetFrom(chat, turn)]))
  }

  async function currentKeys(sessionId, turnNumbers) {
    return new Map(Array.from(await currentTargets(sessionId, turnNumbers), ([turn, target]) => [turn, target?.key ?? null]))
  }

  // A turn is readable once written: an earlier turn always, the latest one
  // once no settlement is pending or running for it. An edit or a rollback
  // leaves it 'idle': its text is final, no settlement is coming.
  async function material(sessionId, turn, { requireLatest = false, allowPending = false } = {}) {
    let game = await resolveGame(sessionId)
    if (!game) return null
    let messages = Array.isArray(game.state.messages) ? game.state.messages : []
    // An older turn than the latest floors hold: read the whole summary list for it.
    if (turn !== undefined && game.from > 0 && !messages.some(message => message?.role === 'assistant' && storyTurnOf(message) === turn)) {
      game = await resolveGame(sessionId, { whole: true })
      if (!game) return null
      messages = Array.isArray(game.state.messages) ? game.state.messages : []
    }
    let latest = -1
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index]?.role === 'assistant') { latest = index; break }
    }
    if (latest < 0) return null
    if (turn === undefined) turn = storyTurnOf(messages[latest])
    const local = messages.findIndex(message => message?.role === 'assistant' && storyTurnOf(message) === turn)
    if (local < 0 || (requireLatest && local !== latest)) return null
    const index = game.from + local
    const headerFields = ['settleStatus', 'macroState', 'cardPath', 'cardName']
    if (typeof deps.regexScripts === 'function') headerFields.push('mode', 'cardId', 'runtimePresetSnapshot', 'regexOverrides')
    const header = await deps.header(game.sessionId, headerFields)
    if (!header) return null
    if (!allowPending && local === latest && !messages[local].greeting && (!['done', 'failed', 'idle'].includes(header.settleStatus) || messages[local].mvu?.pending === true)) return null
    const target = await currentTarget(game.sessionId, turn)
    if (!target) return null
    const regexScripts = typeof deps.regexScripts === 'function' ? await deps.regexScripts(game.sessionId, header) : undefined
    return {
      chatId: game.chatId, sessionId: game.sessionId, turn, index, greeting: messages[local].greeting === true, key: target.key, sourceDigest: target.sourceDigest,
      source: target.source, text: projectedSceneText(target.source, header.macroState, regexScripts ? { regexScripts } : undefined),
      card: { path: String(header.cardPath || ''), name: String(header.cardName || '') }
    }
  }

  async function turnRow(turn) {
    const sliced = await deps.slice(turn.sessionId, [turn.index])
    return sliced ? sliced.chat?.messages?.[0]
      : ((await deps.fullChat(turn.sessionId))?.messages || []).find(message => message?.role === 'assistant' && storyTurnOf(message) === turn.turn)
  }

  async function readReceiptAction(turn, diagnosticId) {
    const row = await turnRow(turn)
    const receipt = row?.mvu?.receipt
    if (row?.role !== 'assistant' || storyTurnOf(row) !== turn.turn || row.mvu?.pending === true
      || receipt?.diagnosticId !== diagnosticId || !['updated', 'partial'].includes(receipt?.status)) return null
    const variables = row.variables?.[Math.max(0, Number(row.swipeId) || 0)]
    return row.playerAction && variables?.stat_data ? { action: row.playerAction, statData: variables.stat_data } : null
  }

  // Message variables of the shown version after settlement (MVU data under stat_data).
  async function readVariables(turn) {
    const row = await turnRow(turn)
    const value = row?.variables?.[Math.max(0, Number(row.swipeId) || 0)]
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? structuredClone(value) : null
  }

  async function readCardContext(turn) {
    const header = await deps.header(turn.sessionId, ['mode', 'cardPath', 'cardName', 'macroState', 'cardDefinitionSnapshot'])
    const card = header ? await deps.readChatCard(header).catch(() => null) : null
    const project = value => typeof value === 'string' && value.trim()
      ? projectAgentContent(value, { macroState: header?.macroState, charName: card?.name || header?.cardName }).agentText.trim() : ''
    const row = await turnRow(turn)
    const binding = row ? sceneWorldbookBinding({ messages: [row] }, { turn: turn.turn, sourceDigest: turn.sourceDigest }) : null
    const book = binding && deps.worldbooks ? await deps.worldbooks.read(binding) : null
    const lore = Array.isArray(book?.entries) ? book.entries.map(entry => ({
      title: entry.title, keys: [...(entry.keys || [])], constant: entry.constant === true, content: entry.text
    })) : []
    // imageStyle: the CG 画风 this card's pictures use, set by the card or its 自动素材 pack ({id, name, from}); null leaves the
    // image plugin's own choice.
    const imageStyle = header?.cardPath && deps.cardImageStyle ? await deps.cardImageStyle(header.cardPath).catch(() => null) : null
    return { description: project(card?.description), personality: project(card?.personality), scenario: project(card?.scenario), lore, imageStyle }
  }

  async function readTurnState(sessionId) {
    const game = await resolveGame(sessionId)
    if (!game) return null
    const messages = Array.isArray(game.state.messages) ? game.state.messages : []
    let latest = -1
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index]?.role === 'assistant') { latest = index; break }
    }
    if (latest < 0) return { sessionId: game.sessionId, turn: 0, key: null, greeting: false, settled: false }
    const latestMessage = messages[latest]
    const turn = storyTurnOf(latestMessage)
    const [header, key] = await Promise.all([
      deps.header(game.sessionId, ['settleStatus']),
      currentKey(game.sessionId, turn)
    ])
    if (!header || key === null) return { sessionId: game.sessionId, turn: 0, key: null, greeting: false, settled: false }
    const greeting = latestMessage.greeting === true
    const settled = greeting || (['done', 'failed', 'idle'].includes(header.settleStatus) && latestMessage.mvu?.pending !== true)
    return { sessionId: game.sessionId, turn, key, greeting, settled }
  }

  async function readHistory(sessionId, from, to) {
    const start = Math.max(1, Math.trunc(Number(from) || 1))
    const end = Math.trunc(Number(to) || 0)
    if (end < start) return []
    let game = await resolveGame(sessionId)
    if (!game) return []
    let messages = Array.isArray(game.state.messages) ? game.state.messages : []
    if (game.from > 0 && !messages.some(message => message?.role === 'assistant' && storyTurnOf(message) <= start)) {
      game = await resolveGame(sessionId, { whole: true })
      if (!game) return []
      messages = Array.isArray(game.state.messages) ? game.state.messages : []
    }
    const turns = []
    const seen = new Set()
    for (const message of messages) {
      if (message?.role !== 'assistant') continue
      const turn = storyTurnOf(message)
      if (turn >= start && turn <= end && !seen.has(turn)) {
        seen.add(turn)
        turns.push(turn)
      }
    }
    if (!turns.length) return []
    const headerFields = ['macroState']
    if (typeof deps.regexScripts === 'function') headerFields.push('mode', 'cardId', 'runtimePresetSnapshot', 'regexOverrides')
    const [header, chat] = await Promise.all([
      deps.header(game.sessionId, headerFields),
      deps.sceneState(game.sessionId, turns)
    ])
    if (!header || !chat) return []
    const regexScripts = typeof deps.regexScripts === 'function' ? await deps.regexScripts(game.sessionId, header) : undefined
    const options = regexScripts ? { regexScripts } : undefined
    const rows = []
    for (const turn of turns) {
      const target = targetFrom(chat, turn)
      if (!target) continue
      const text = projectedSceneText(target.source, header.macroState, options)
      if (text) rows.push({ turn, text })
    }
    return rows
  }

  return Object.freeze({
    resolveGame: async sessionId => {
      if (typeof deps.header === 'function') {
        const header = await deps.header(sessionId, ['mode'])
        if (!header || !isPlay(header)) return null
        return { chatId: header.id, sessionId: header.sessionId || sessionId }
      }
      const game = await resolveGame(sessionId)
      return game ? { chatId: game.chatId, sessionId: game.sessionId } : null
    },
    currentKey,
    currentKeys,
    currentTarget,
    currentTargets,
    readTurn: (sessionId, turn) => material(sessionId, turn),
    readHistory,
    readTurnState,
    readLatestSettledTurn: sessionId => material(sessionId, undefined, { requireLatest: true }),
    // The latest turn while its settlement is still to come (plugin tasks that run before it).
    readPendingTurn: sessionId => material(sessionId, undefined, { requireLatest: true, allowPending: true }),
    readCardContext,
    readReceiptAction,
    readVariables
  })
}
