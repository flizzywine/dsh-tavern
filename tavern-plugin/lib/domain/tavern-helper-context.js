import { createIndexedArrayApi } from './indexed-array.js'
import { freezeJson, createImmutableTurnFields } from './freeze-json.js'
import { cloneJsonLike } from './copy-json-tree.js'
const helperTurns = createImmutableTurnFields()
const helperIndex = createIndexedArrayApi({valid: row => Boolean(row && !row.stub)})
import { assertPluginJson } from './tavern-chat-plugin-data.js'
import { projectAgentContent, projectOpeningCommit } from './runtime-content-projection.js'
import { projectPluginReply } from './reply-presentation.js'
import { plainReplyProse, writeReplyProse } from './reply-prose.js'
import { hasUnloadedMessages } from './scoped-messages.js'
import { ensureMessageUid } from './message-uid.js'
import { trimChatCompactionForTurn } from './chat-compaction.js'
import { advanceStoryRevision } from './story-timeline.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value, memo = null, preserveImmutable = false) {
  return value === undefined ? undefined : cloneJsonLike(value, memo, preserveImmutable)
}

function selectedSwipe(message) {
  return boundedTavernSwipeId(message?.swipeId,
    Array.isArray(message && message.swipes) ? message.swipes.length : 0,
    Array.isArray(message && message.variables) ? message.variables.length : 0
  )
}

export function boundedTavernSwipeId(swipeId, swipeCount, variableCount) {
  return Math.max(0, Math.min(Math.max(swipeCount, variableCount, 1) - 1, Number(swipeId) || 0))
}

export function normalizeMessageId(messages, value) {
  const rawId = value === undefined || value === null || value === 'latest' ? -1 : Number(value)
  const messageId = rawId < 0 ? messages.length + rawId : rawId
  if (!Number.isInteger(messageId) || messageId < 0 || messageId >= messages.length) {
    throw new Error('消息楼层不存在: ' + str(value))
  }
  return messageId
}

export function hasMvuSnapshot(value) {
  return value?.stat_data !== undefined && value?.schema !== undefined
}

export function isHiddenMessageRow(message) {
  return message?.tavernHidden === true || message?.is_hidden === true || message?.hidden === true
}

export function isExcludedVariableRow(message, { includeHidden = false, includePlaceholder = false } = {}) {
  if (!message || message.stub === true || message.regenerationDiscarded === true) return true
  if (!includeHidden && isHiddenMessageRow(message)) return true
  if (!includePlaceholder && message.placeholder === true) return true
  return false
}

export function tavernMessageVariableSnapshot(message) {
  if (!Array.isArray(message?.variables)) return undefined
  const swipe = selectedSwipe(message)
  const variables = message.variables[swipe]
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) return undefined
  // A Helper-created player floor can hold MVU state. Other Helper floors
  // often carry private UI data unrelated to the game's variable snapshot.
  if (message.role === 'tavern-helper' && (message.tavernRole !== 'user' || !hasMvuSnapshot(variables))) return undefined
  return { swipe, variables }
}

export function hasTavernMvuBaseline(message) {
  return !isExcludedVariableRow(message) && hasMvuSnapshot(tavernMessageVariableSnapshot(message)?.variables)
}

export function latestTavernMessageVariableSnapshot(messages, { before, statData = false, settled = false, includeHidden = false, includePlaceholder = false } = {}) {
  const end = Math.min(before ?? Infinity, messages?.length ?? 0)
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]
    if (isExcludedVariableRow(message, { includeHidden, includePlaceholder })) continue
    if (settled && (message?.role !== 'assistant' || message.mvu?.pending === true ||
      ['error', 'partial', 'stale', 'pending'].includes(message.mvu?.receipt?.status))) continue
    const snapshot = tavernMessageVariableSnapshot(message)
    if (snapshot && (!statData || (snapshot.variables.stat_data && typeof snapshot.variables.stat_data === 'object'))) {
      return { ...snapshot, index, message }
    }
  }
  return undefined
}

/** Detached variables for Helper/script callers. */
export function lastTavernHelperVariables(messages, chatVariables, options) {
  const snapshot = latestTavernMessageVariableSnapshot(messages, options)
  if (snapshot) return clone(snapshot.variables)
  // A zero-message opening stores its MVU baseline in the existing chat scope.
  if (hasMvuSnapshot(chatVariables)) return clone(chatVariables)
  return undefined
}

export function tavernPromptMessageVariables(chat) {
  return lastTavernHelperVariables(chat?.promptTemplateInput?.message ? [chat.promptTemplateInput.message] : chat?.messages, chat?.variables)
}

// Keep the current, selected pre-target swipes (including saved player input
// variables). The checkpoint only supplies data a partial projection lacks.
export function bodyRegenerationVariableSource(chat, assistantIndex, beforeChat, inputIndex) {
  const messages = chat.messages.slice(0, assistantIndex)
  if (!hasUnloadedMessages(messages)) return { ...chat, messages }
  const input = inputIndex >= 0 ? chat.messages[inputIndex] : null
  const prior = (beforeChat?.messages || []).slice(0, input ? inputIndex : assistantIndex)
  return { ...chat, messages: input ? [...prior, input] : prior }
}

/** How many trailing Helper floors keep full bodies on a cold getSession. */
export const HELPER_MESSAGE_COLD_WINDOW = 48
export const STORY_OPENING_WINDOW = 10
export const HELPER_MESSAGE_FIELDS = Object.freeze([
  'role', 'tavernRole', 'tavernHidden', 'name', 'turn', 'greeting', 'swipeId',
  'swipes', 'projectionText', 'sourceText', 'text', 'variables', 'tavernPluginData'
])

function tavernHelperRole(source) {
  return source.role === 'tavern-helper'
    ? (['system', 'assistant', 'user'].includes(source.tavernRole) ? source.tavernRole : 'assistant')
    : (['system', 'user'].includes(source.role) ? source.role : 'assistant')
}

/** Project one Chat floor into the synchronous Tavern Helper message shape. */
export function projectTavernHelperMessage(source, messageId, options = {}) {
  const swipeId = selectedSwipe(source)
  const swipes = Array.isArray(source.swipes) && source.swipes.length > 0
    ? source.swipes.map(str)
    : [str(source.projectionText ?? source.sourceText ?? source.text)]
  const immutable = options.immutable === true
  const memo = immutable ? (options.memo || null) : null
  const variables = Array.isArray(source.variables) ? clone(source.variables, memo, immutable) : []
  const activeVariables = options.omitActiveVariables === true
    ? {}
    : (immutable ? (variables[swipeId] || {}) : clone(variables[swipeId] || {}))
  const projected = {
    pluginData: clone(source.tavernPluginData || {}, memo, immutable),
    message_id: messageId,
    role: tavernHelperRole(source),
    message: swipes[swipeId] ?? swipes[0] ?? '',
    swipe_id: swipeId,
    swipes,
    swipes_data: variables,
    variables: activeVariables
  }
  if (source.role === 'tavern-helper') {
    projected.is_hidden = source.tavernHidden === true
    if (str(source.name) !== '') projected.name = str(source.name)
  }
  return projected
}

/** Cold-start placeholder: keeps dense ids without cloning large variables. */
export function projectTavernHelperMessageSkeleton(source, messageId) {
  const swipeId = selectedSwipe(source)
  const projected = {
    pluginData: {},
    message_id: messageId,
    role: tavernHelperRole(source),
    message: '',
    swipe_id: swipeId,
    swipes: [''],
    swipes_data: [],
    variables: {},
    stub: true
  }
  if (source.role === 'tavern-helper') {
    projected.is_hidden = source.tavernHidden === true
    if (str(source.name) !== '') projected.name = str(source.name)
  }
  return projected
}

function rememberAssistantTurn(turnMessageIds, source, messageId, role) {
  if (role !== 'assistant') return
  const turn = Math.max(0, Number(source.turn) || (source.greeting === true ? 1 : 0))
  if (turn > 0) turnMessageIds[String(turn)] = messageId
}

function extractXiaobaixTasks(chat) {
  if (!chat || typeof chat !== 'object') return undefined
  const extensionSources = [
    chat.cardDefinitionSnapshot?.extensions,
    chat.cardDefinitionSnapshot?.data?.extensions,
    chat.cardDefinitionSnapshot?.raw?.data?.extensions,
    chat.cardDefinitionSnapshot?.raw?.extensions,
    chat.card?.data?.extensions,
    chat.card?.extensions,
    chat.extensions
  ]
  for (let i = 0; i < extensionSources.length; i++) {
    const ext = extensionSources[i]
    if (ext && typeof ext === 'object' && ext['xiaobaix-tasks'] !== undefined) {
      return ext['xiaobaix-tasks']
    }
  }
  const otherLists = [
    chat.cardDefinitionSnapshot?.otherExtensions,
    chat.cardDefinitionSnapshot?.raw?.otherExtensions,
    chat.card?.otherExtensions
  ]
  for (let i = 0; i < otherLists.length; i++) {
    const list = otherLists[i]
    if (!Array.isArray(list)) continue
    for (let j = 0; j < list.length; j++) {
      const entry = list[j]
      if (!entry || typeof entry !== 'object' || str(entry.name) !== 'xiaobaix-tasks') continue
      if (typeof entry.text === 'string' && entry.text.trim() !== '') {
        try { return JSON.parse(entry.text) } catch { return undefined }
      }
    }
  }
  return undefined
}

/** Project authoritative Chat state into the synchronous Tavern Helper read API. */
export function projectTavernHelperContext(chat, options = {}) {
  const sources = Array.isArray(chat && chat.messages) ? chat.messages : []
  const previousMessages = Array.isArray(options.previousMessages) ? options.previousMessages : null
  const dirtyIndices = options.dirtyIndices instanceof Set ? options.dirtyIndices : null
  const skeletonUntil = Number.isSafeInteger(options.skeletonUntil) ? Math.max(0, options.skeletonUntil) : 0
  const dirty = dirtyIndices ? new Set(dirtyIndices) : null
  if (dirty && previousMessages) {
    const previousCount = previousMessages.length
    const nextCount = sources.length
    for (let index = Math.min(previousCount, nextCount); index < nextCount; index++) dirty.add(index)
  }
  let messages = []
  let turnMessageIds = {}
  const tailAppend = previousMessages && Number.isSafeInteger(options.layoutFrom)
    && options.layoutFrom >= previousMessages.length && sources.length > previousMessages.length
  const indexedReuse = options.indexed && (options.layoutChanged === false || tailAppend) && dirty && options.previousContext
    && helperIndex.info(previousMessages)?.complete && (previousMessages.length === sources.length || tailAppend)
    && options.previousContext.chatId === str(chat.id)
    && options.previousContext.lifecycleRevision === Math.max(0,Number(chat.tavernHelperLifecycleRevision)||0)
  const omitActiveVariables = options.omitActiveVariables === true
  const immutable = options.indexed === true
  const memo = immutable ? new WeakMap() : null
  if (indexedReuse) {
    const turns = []
    messages = helperIndex.update(previousMessages,[...dirty].sort((a,b)=>a-b).map(id => {
      const source = sources[id]
      const projected = freezeJson(projectTavernHelperMessage(source,id,{omitActiveVariables,immutable,memo}))
      if (id >= previousMessages.length) {
        const mapping = {}
        rememberAssistantTurn(mapping, source, id, projected.role)
        turns.push(...Object.entries(mapping))
      }
      return [id,projected]
    }), sources.length)
    turnMessageIds = options.previousContext.turnMessageIds
    if (turns.length) turnMessageIds = helperTurns.update(turnMessageIds, turns)
  }
  for (let index = 0; !indexedReuse && index < sources.length; index++) {
    const source = sources[index]
    if (!source || typeof source !== 'object') continue
    const messageId = messages.length
    if (messageId !== index) {
      // Sparse/invalid floors break dirty reuse; finish with a full project.
      return projectTavernHelperContext(chat, { skeletonUntil, omitActiveVariables })
    }
    let projected
    if (dirty && previousMessages && !dirty.has(index) && previousMessages[index] && previousMessages[index].message_id === index && previousMessages[index].stub !== true) {
      projected = previousMessages[index]
    } else if (index < skeletonUntil) {
      projected = projectTavernHelperMessageSkeleton(source, messageId)
    } else {
      projected = projectTavernHelperMessage(source, messageId, { omitActiveVariables, immutable, memo })
    }
    messages.push(projected)
    rememberAssistantTurn(turnMessageIds, source, messageId, projected.role)
  }
  if (options.indexed && !indexedReuse) {
    messages = helperIndex.from(messages.map(freezeJson))
    turnMessageIds = helperTurns.from(turnMessageIds)
  }
  const result = {
    version: 1,
    chatId: str(chat && chat.id),
    scriptPrompts: clone(chat && chat.tavernScriptPrompts || []),
    chatMetadata: clone(chat && chat.tavernPluginMetadata || {}),
    mvuEnabled: chat?.mvu?.enabled === true,
    // The background agent submits official MVU updates; card-side MVU must not parse again.
    mvuSettlement: chat?.mvu?.enabled === true && chat.mvu.owner === 'official' ? 'host' : 'script',
    stateRevision: Math.max(0, Number(chat && chat._storageRevision) || 0),
    lifecycleRevision: Math.max(0, Number(chat && chat.tavernHelperLifecycleRevision) || 0),
    messages,
    turnMessageIds,
    chatVariables: clone(chat && chat.variables && typeof chat.variables === 'object' ? chat.variables : {}),
    scriptVariables: clone(chat && chat.tavernHelperScriptVariables && typeof chat.tavernHelperScriptVariables === 'object' ? chat.tavernHelperScriptVariables : {})
  }
  if (chat?.sessionId) result.hostWorldbookBridge = true
  if (chat?.chatWorldbook !== undefined) result.chatWorldbook = chat.chatWorldbook ? str(chat.chatWorldbook) : null
  const xiaobaixTasks = extractXiaobaixTasks(chat)
  if (xiaobaixTasks !== undefined) result.xiaobaixTasks = clone(xiaobaixTasks)
  if (skeletonUntil > 0 && messages.length > skeletonUntil) {
    result.messagesPending = { from: 0, to: skeletonUntil - 1 }
  }
  return result
}

/** Window rows travel with absolute floor IDs and an immutable history capability. */
export function projectTavernHelperWindow(helper, { from, revision, messageCount }, issueHistory) {
  return {
    ...helper, stateRevision: revision,
    messages: helper.messages.map((row, index) => ({ ...row, message_id: from + index })),
    turnMessageIds: Object.fromEntries(Object.entries(helper.turnMessageIds).map(([turn, index]) => [turn, from + index])),
    historyAccess: issueHistory({ chatId: helper.chatId, revision, messageCount })
  }
}

/** Complete one immutable cold projection only with its entire advertised range. */
export function completeTavernHelperContext(context, payload) {
  const pending = context?.messagesPending, source = context?.messages
  if (!pending || !Array.isArray(source) || !Array.isArray(payload?.messages)
    || payload.from !== pending.from || payload.to !== pending.to
    || payload.messages.length !== pending.to - pending.from + 1) return null
  const entries = []
  for (let offset = 0; offset < payload.messages.length; offset++) {
    const row = payload.messages[offset], id = pending.from + offset
    if (!row || row.message_id !== id || row.stub || id < 0 || id >= source.length) return null
    entries.push([id, freezeJson(clone(row))])
  }
  const messages = helperIndex.update(helperIndex.info(source) ? source : helperIndex.from(source.map(freezeJson)), entries, source.length)
  if (!helperMessagesComplete(messages)) return null
  const {messagesPending, ...previous} = context
  return {...previous, messages}
}

/** Replace stub floors with full projections for a closed index range. */
export function hydrateTavernHelperMessages(chat, from, to) {
  const sources = Array.isArray(chat && chat.messages) ? chat.messages : []
  const start = Math.max(0, Number(from) || 0)
  const end = Math.min(sources.length - 1, Number.isSafeInteger(Number(to)) ? Number(to) : sources.length - 1)
  const messages = []
  for (let index = start; index <= end; index++) {
    const source = sources[index]
    if (!source || typeof source !== 'object') throw new Error('消息楼层不存在: ' + index)
    messages.push(projectTavernHelperMessage(source, index))
  }
  return { from: start, to: end, messages }
}

/** Append Helper-owned floors without turning plugin records into story rounds. */
export function appendTavernHelperMessages(chat, values, option = {}) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const settings = option && typeof option === 'object' && !Array.isArray(option) ? option : {}
  if (settings.insert_before !== undefined && settings.insert_before !== 'end') {
    throw new Error('DSH 的 createChatMessages 只支持追加到末尾')
  }
  if (settings.refresh !== undefined && !['none', 'affected', 'all'].includes(settings.refresh)) {
    throw new Error('createChatMessages refresh 参数无效')
  }
  const messages = (Array.isArray(values) ? values : []).map(value => {
    if (!value || typeof value !== 'object') throw new TypeError('createChatMessages 消息必须是对象')
    const role = str(value.role)
    if (!['system', 'assistant', 'user'].includes(role)) throw new TypeError('createChatMessages role 无效: ' + role)
    const text = str(value.message)
    const message = {
      role: 'tavern-helper',
      tavernRole: role,
      tavernHidden: value.is_hidden === true,
      tavernHelperCreated: true,
      ...plainReplyProse(text),
      swipeId: 0,
      swipes: [text],
      variables: [clone(value.data && typeof value.data === 'object' && !Array.isArray(value.data) ? value.data : {})]
    }
    if (str(value.name) !== '') message.name = str(value.name)
    return message
  })
  if (!Array.isArray(chat.messages)) chat.messages = []
  const start = chat.messages.length
  for (const message of messages) chat.messages.push(message)
  return messages.map((_, index) => ({ messageId: start + index }))
}

/** Apply one explicit Helper variable write without exposing Chat internals. */
export function replaceTavernHelperVariables(chat, request = {}) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const option = request.option && typeof request.option === 'object' ? request.option : {}
  const value = clone(request.variables && typeof request.variables === 'object' ? request.variables : {})
  if (option.type === 'chat') {
    if (option.localMutation !== undefined) {
      const mutation = option.localMutation
      assertPluginJson(mutation, '聊天变量操作')
      if (typeof mutation.key !== 'string' || !mutation.key || mutation.key === '__proto__'
        || Object.keys(mutation).some(key => !['key', 'value', 'remove'].includes(key))
        || (mutation.remove !== true && !Object.hasOwn(mutation, 'value'))) throw new Error('聊天变量操作无效')
      const next = clone(chat.variables || {})
      if (mutation.remove === true) delete next[mutation.key]
      else Object.defineProperty(next, mutation.key, { value: clone(mutation.value), enumerable: true, writable: true, configurable: true })
      chat.variables = next
    } else chat.variables = value
    const customPlayerName = typeof chat.variables?.playerName === 'string' ? chat.variables.playerName.trim().slice(0, 80) : ''
    if (customPlayerName) {
      if (!chat.macroState || typeof chat.macroState !== 'object') chat.macroState = { userName: customPlayerName, local: {}, global: {} }
      else if (chat.macroState.userName !== customPlayerName) chat.macroState = { ...chat.macroState, userName: customPlayerName }
    }
    return { type: 'chat' }
  }
  if (option.type === 'script') {
    const scriptId = str(option.script_id).trim()
    if (scriptId === '') throw new Error('脚本变量缺少 script_id')
    if (!chat.tavernHelperScriptVariables || typeof chat.tavernHelperScriptVariables !== 'object') chat.tavernHelperScriptVariables = {}
    chat.tavernHelperScriptVariables[scriptId] = value
    return { type: 'script', scriptId }
  }
  if (option.type !== 'message') throw new Error('只支持 message、chat 或 script 变量')
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const messageId = normalizeMessageId(messages, option.message_id)
  const message = messages[messageId]
  const swipeId = Object.prototype.hasOwnProperty.call(option, 'swipe_id')
    ? Math.max(0, Number(option.swipe_id) || 0)
    : selectedSwipe(message)
  if (!Array.isArray(message.variables)) message.variables = []
  message.variables[swipeId] = value
  return { type: 'message', messageId, swipeId }
}

/**
 * Apply the subset of setChatMessages used by card UI and greeting-index scripts.
 * regexScripts are the ones the round was saved with, so a rewritten or switched
 * swipe reaches the model context as a fresh round would (reply-prose.js).
 */
export function replaceTavernHelperMessages(chat, patches, { regexScripts = [] } = {}) {
  if (!chat || typeof chat !== 'object') throw new Error('聊天不存在')
  const messages = Array.isArray(chat.messages) ? chat.messages : []
  const updated = []
  for (const patch of Array.isArray(patches) ? patches : []) {
    if (!patch || typeof patch !== 'object') continue
    const messageId = normalizeMessageId(messages, patch.message_id)
    const message = messages[messageId]
    const count = Math.max(
      Array.isArray(message.swipes) ? message.swipes.length : 0,
      Array.isArray(message.variables) ? message.variables.length : 0,
      1
    )
    const previousSwipeId = selectedSwipe(message)
    const swipeId = Object.prototype.hasOwnProperty.call(patch, 'swipe_id')
      ? Math.max(0, Math.min(count - 1, Number(patch.swipe_id) || 0))
      : previousSwipeId
    const writesText = Object.prototype.hasOwnProperty.call(patch, 'message')
    if (writesText) {
      const text = str(patch.message)
      if (!Array.isArray(message.swipes)) message.swipes = [str(message.projectionText ?? message.sourceText ?? message.text)]
      while (message.swipes.length < count) message.swipes.push('')
      message.swipes[swipeId] = text
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'data')) {
      if (!Array.isArray(message.variables)) message.variables = []
      message.variables[swipeId] = clone(patch.data && typeof patch.data === 'object' ? patch.data : {})
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'swipes_data')) {
      const values = Array.isArray(patch.swipes_data) ? patch.swipes_data : []
      message.variables = values.map(function (value) {
        return clone(value && typeof value === 'object' ? value : {})
      })
    }
    message.swipeId = swipeId
    // MVU initialization writes swipes_data only. Never replace an already
    // rendered message with raw swipe text or replay stateful macros for it.
    if ((writesText || swipeId !== previousSwipeId) && Array.isArray(message.swipes) && message.swipes[swipeId] !== undefined) {
      const sourceText = message.swipes[swipeId]
      const project = message.greeting ? projectOpeningCommit : projectAgentContent
      const identity = { charName: chat.cardName, macroState: chat.macroState, regexScripts }
      const projection = message.bodyRegenerationProcessed === true
        ? projectPluginReply(sourceText, { ...identity, hostRegex: message.bodyHostRegexApplied === true })
        : project(sourceText, { ...identity, regexPlacement: 2, isEdit: false, depth: 0 })
      writeReplyProse(message, sourceText, projection)
      delete message.displayRuntime
      if (message.bodyRegenerationProcessed !== true) chat.macroState = projection.macroState
    }
    updated.push({ messageId, swipeId })
  }
  return updated
}

export function deleteTavernHelperMessages(chat, messageIds) {
  const messages = Array.isArray(chat?.messages) ? chat.messages : []
  if (!messages.length || !Array.isArray(messageIds) || !messageIds.length) {
    return { deleted: [], worldSelection: null }
  }
  const removed = new Set()
  for (const raw of messageIds) {
    const num = Number(raw)
    if (!Number.isInteger(num)) continue
    const id = num < 0 ? messages.length + num : num
    if (id >= 0 && id < messages.length) removed.add(id)
  }
  if (!removed.size) return { deleted: [], worldSelection: null }
  if (chat.timeline?.schemaVersion === 1 && [...removed].some(index => ['user', 'assistant'].includes(messages[index]?.role))) {
    // A Helper-only floor still advances the Helper lifecycle, while deleting
    // a story floor also invalidates background work prepared from that story.
    chat.timeline = { ...chat.timeline }
    advanceStoryRevision(chat.timeline)
  }

  // Preserve the active MVU world when structural deletion removes the floor holding it.
  let activeWorld = { position: null, swipe: 0, messageUid: null, world: { variables: {}, ...(chat.posture !== undefined ? { posture: chat.posture } : {}) } }
  for (let pos = messages.length - 1; pos >= 0; pos -= 1) {
    const row = messages[pos]
    const swipe = Math.max(0, Number(row?.swipeId) || 0)
    const vars = row?.variables?.[swipe]
    if (vars && typeof vars === 'object' && !Array.isArray(vars)) {
      activeWorld = {
        position: pos,
        swipe,
        messageUid: str(row.messageUid) || null,
        world: clone({ variables: vars, ...(chat.posture !== undefined ? { posture: chat.posture } : {}) })
      }
      break
    }
  }
  const selectedWorld = activeWorld.position === null
    ? clone(activeWorld)
    : {
      position: removed.has(activeWorld.position)
        ? null
        : activeWorld.position - [...removed].filter(index => index < activeWorld.position).length,
      swipe: activeWorld.swipe,
      messageUid: activeWorld.messageUid ?? null,
      world: clone(activeWorld.world)
    }
  const worldSelection = { old: activeWorld, selected: selectedWorld, preserveWorld: true }

  for (let index = 0; index < messages.length; index += 1) ensureMessageUid(messages[index], index)
  if (chat.candidates && typeof chat.candidates === 'object') {
    const candidateId = str(chat.candidates.messageId)
    if (candidateId !== '' && [...removed].some(i => str(messages[i]?.id) === candidateId || str(messages[i]?.messageUid) === candidateId)) {
      chat.candidates = null
    }
  }
  chat.messages = messages.filter((_, index) => !removed.has(index))
  if (chat.compaction) {
    const trimmed = trimChatCompactionForTurn(chat.compaction, null, chat.messages)
    if (trimmed) chat.compaction = trimmed
    else delete chat.compaction
  }
  chat.tavernHelperLifecycleRevision = Math.max(0, Number(chat.tavernHelperLifecycleRevision) || 0) + 1
  return { deleted: [...removed].sort((a, b) => a - b), worldSelection }
}

// Indexed production projections have a cached completeness aggregate.
export function helperMessagesComplete(messages) {
  if (!Array.isArray(messages)) return false
  return helperIndex.info(messages)?.complete ?? !hasUnloadedMessages(messages, 0)
}
