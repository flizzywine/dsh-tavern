import { createMvuSettlementTransactions, mutationIsCurrent } from './mvu-settlement-transactions.js'
import { admitMvuWrite } from './mvu-write-gate.js'
import { applyRegexOverrides } from './regex-manager.js'
import { templateStateFields } from './template-window-reader.js'
import { createScopedMessages } from './scoped-messages.js'
import { diffJson } from './json-mutation.js'
import { commitChatFields, rebaseChatChanges, sameChatMessageIdentity, sameChatMessageStory } from './chat-field-transaction.js'
import { applyOpeningVariables } from './opening-setup.js'
import { createFullPromptTemplateSync } from './full-prompt-template-sync.js'
import { createJsonValueProjectionCache } from './immutable-json-projection.js'
import { mobileScaled } from './mobile-runtime.js'
import { resourceSaveSummary, observeResourceSave } from './resource-save-summary.js'
import { projectFullPromptTemplateState, applyFullPromptTemplateState, validateFullPromptTemplateSave, expandFullPromptTemplatePatch } from './full-prompt-template-state.js'
import { mutateScriptPrompts } from './tavern-script-prompts.js'
import { exportSillyTavernWorldBook, inspectWorldBookDocument, updateWorldBookDocument } from './worldbook-resource.js'
import { worldbookContentDigest } from './worldbook-version.js'
import { cardContentDigest } from './play-card-snapshots.js'
import { isDeepStrictEqual } from 'node:util'
import { applyChatPluginData, validateChatPluginRequest, assertPluginJson } from './tavern-chat-plugin-data.js'
import {
  appendTavernHelperMessages,
  lastTavernHelperVariables,
  normalizeMessageId,
  projectTavernHelperContext,
  projectTavernHelperMessage,
  replaceTavernHelperMessages,
  replaceTavernHelperVariables
} from './tavern-helper-context.js'
import {
  patchTavernHelperWorldbookEntries,
  projectTavernHelperWorldbook,
  replaceTavernHelperWorldbookOperations,
  tavernHelperWorldbookChanges,
  tavernHelperWorldbookVersion
} from './tavern-helper-worldbook.js'

// The fast template patch lost its revision race to another write: worth retrying.
const TEMPLATE_PATCH_CONFLICT = Symbol('template patch conflict')

function variableConflict() {
  return Object.assign(new Error('变量写入目标或字段已变化，请重新读取后重试'), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
}

function messageConflict() {
  return Object.assign(new Error('消息写入目标或字段已变化，请重新读取后重试'), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
}

function helperMessageChanges(before, chat) {
  const changes = diffJson(before.header, { macroState: chat.macroState, mvu: chat.mvu })
  for (const [index, { displayRuntime: _beforeCapture, ...original }] of before.rows) {
    const { displayRuntime: _afterCapture, ...current } = chat.messages[index]
    for (const change of diffJson(original, current)) changes.push({ ...change, path: ['messages', index, ...change.path] })
  }
  return changes
}

function variableMutationFields(type) {
  return ['id', 'sessionId', '_storageRevision', 'tavernHelperLifecycleRevision', 'mode', 'cardPath', 'cardContextRevision', 'mvu', 'timeline.branchId',
    ...(type === 'chat' ? ['variables', 'macroState'] : type === 'script' ? ['tavernHelperScriptVariables'] : [])]
}

function variableChanges(target, before, current) {
  const prefix = target.type === 'message' ? ['messages', target.messageId] : []
  const fields = target.type === 'script' ? ['tavernHelperScriptVariables'] : target.type === 'chat' ? ['variables', 'macroState'] : ['variables']
  return fields.flatMap(field => diffJson(before[field], current[field]).map(change => ({
    ...change, path: [...prefix, field, ...change.path]
  })))
}

function sameVariableMessage(before, current, index) {
  if (!before || !current || before.role !== current.role
    || (before.swipeId ?? 0) !== (current.swipeId ?? 0)) return false
  const requestId = str(before.source?.rpcId).trim()
  // Preparation may project the body text of the same durable user input.
  if (before.role === 'user' && before.placeholder === true && requestId
    && requestId === current.source?.rpcId && before.sourceText === current.sourceText) {
    return !before.messageUid || before.messageUid === current.messageUid
  }
  return sameChatMessageIdentity(before, current, index)
    && ['id', 'turn', 'greeting', 'text', 'sourceText', 'projectionText', 'swipes', 'source', 'nativeAnchor']
    .every(field => isDeepStrictEqual(before[field], current[field]))
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isOfficialMvuData(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && value.stat_data !== undefined && value.schema !== undefined
}

// Official MVU's first build of the opening state (from <initvar>: the greeting floor, the start's setting floor after
// it, or the chat scope of a blank opening) takes the start's chosen values over it, once
// (conversation-initialization.js openingStartVariables). true when this write was that build.
function layOpeningStartValues(chat, updated) {
  const values = chat.mvu?.openingStartVariables
  if (!values) return false
  const floor = updated.type === 'message' ? chat.messages?.[updated.messageId] : null
  if (floor) {
    const index = floor.swipeId || 0
    if (!Array.isArray(floor.variables) || !isOfficialMvuData(floor.variables[index])) return false
    floor.variables[index] = applyOpeningVariables(floor.variables[index], values)
  } else if (updated.type === 'chat' && isOfficialMvuData(chat.variables)) chat.variables = applyOpeningVariables(chat.variables, values)
  else return false
  delete chat.mvu.openingStartVariables
  return true
}

function worldbookEntries(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && value.entries !== null && typeof value.entries === 'object' && !Array.isArray(value.entries)
    ? value.entries : null
}

// A script's save carries the whole document, so a concurrent library edit or a
// book auto-swap used to fail the entire write. Merge entry by entry instead:
// only an entry both sides changed is a real conflict.
function mergeWorldbookWrite(expected, current, desired) {
  const base = worldbookEntries(expected)
  const latest = worldbookEntries(current)
  const wanted = worldbookEntries(desired)
  if (!base || !latest || !wanted) return null
  const merged = { ...structuredClone(desired), entries: {} }
  for (const [id, entry] of Object.entries(latest)) merged.entries[id] = structuredClone(entry)
  for (const id of new Set([...Object.keys(base), ...Object.keys(latest), ...Object.keys(wanted)])) {
    const before = base[id], now = latest[id], want = wanted[id]
    if (isDeepStrictEqual(before, want)) continue
    if (isDeepStrictEqual(before, now)) {
      if (want === undefined) delete merged.entries[id]
      else merged.entries[id] = structuredClone(want)
      continue
    }
    if (!isDeepStrictEqual(now, want)) return null
  }
  return merged
}

/**
 * Translate the Tavern-shaped host API exposed to card scripts into mutations
 * of dsh-tavern's authoritative chat and worldbook state.
 */
export function createTavernScriptHostAdapter(options = {}) {
  const syncTemplateState = createFullPromptTemplateSync()
  const templateCharacters = createJsonValueProjectionCache({ capacity: mobileScaled(8, 2), maxBytes: mobileScaled(64, 16) * 1024 * 1024 })
  const mutationTails = new Map()
  const messageCreations = new Map()
  // A library book reaches the game's view of it a little after a write. Until the game's
  // save moves past the revision the write started from, reads and writes start from what was written.
  const writtenWorldbooks = new Map()
  const settlement = createMvuSettlementTransactions({
    resolveChat, resolveSettlementBase: options.resolveSettlementBase,
    resolveChatSlice: options.resolveChatSlice, resolveChangedChatSlice: options.resolveChangedChatSlice,
    scriptDispatch: options.scriptDispatch, diagnostics: options.diagnostics, context,
    readGlobalVariables: () => options.globalVariables.read()
  })
  const { ensureRows, fullContext, mutationChat, result: transactionResult } = settlement
  // The regex a saved reply's text was projected with; Helper rewrites reuse it (reply-prose.js).
  const replyProjection = async chat => ({ regexScripts: options.replyRegexScripts ? await options.replyRegexScripts(chat) : [] })
  function assertDependencies() {
    for (const name of ['resolveChat', 'writeChat', 'readCard', 'worldBooks', 'scriptDispatch']) {
      if (!options[name]) throw new Error('Tavern Script Host Adapter 缺少依赖: ' + name)
    }
  }
  assertDependencies()

  async function assertScriptEnabled(chat) {
    if (typeof options.isPlayChat === 'function' && !options.isPlayChat(chat)) throw new Error('当前会话没有绑定游玩对话')
    if (chat?.mvu?.enabled === true) return
    if (typeof options.hasScripts !== 'function' || !await options.hasScripts(chat)) throw new Error('当前人物卡没有启用脚本运行时')
  }

  async function staleMutation(chat) {
    return { updated: false, stale: true, context: await fullContext(chat) }
  }

  async function resolveChat(sessionId) {
    const chat = await options.resolveChat(str(sessionId))
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    return chat
  }

  async function updatePrompts(sessionId, operation, expectedLifecycleRevision, eventId) {
    return serializeMutation('script-prompts:' + sessionId, async function () {
      const chat = await mutationChat(sessionId, eventId)
      await assertScriptEnabled(chat)
      if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
      if (!mutateScriptPrompts(chat, operation)) {
        // An unchanged prompt needs no receipt. Replacing the executing context
        // here would discard the draft's event ID and its injected MVU command.
        if (settlement.has(str(sessionId))) return { updated: false, transactional: true }
        return { updated: false, context: await fullContext(chat) }
      }
      const transactional = await transactionResult(sessionId, { type: 'prompts' }, false, eventId)
      if (transactional !== null) return transactional
      let saved
      if (options.patchChat && Number.isSafeInteger(chat._storageRevision) && chat._storageRevision > 0) {
        saved = await options.patchChat(chat.id, chat._storageRevision, [
          { op: 'set', path: ['tavernScriptPrompts'], value: chat.tavernScriptPrompts }
        ], { source: 'tavern-helper.prompts' })
      }
      // A concurrent write must use the existing three-way merge, never retry
      // this stale replacement against a newer revision.
      if (!saved) await options.writeChat(chat, { source: 'tavern-helper.prompts' })
      else {
        chat._storageRevision = saved._storageRevision
        chat.updatedAt = saved.updatedAt
      }
      return { updated: true, context: await fullContext(chat) }
    })
  }

  // source is the interface's, never the caller's: the page's script bridge writes as script, the variable panel as panel.
  async function updateVariables(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, source = 'script') {
    const admitted = {}
    const result = await serializeMutation('variables:' + sessionId, () => updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, true, source, admitted))
    // What was saved when the gate brought values back into their limits, so the writer shows the saved values.
    return admitted.clamped?.length && result?.updated ? { ...result, variables: admitted.variables, clamped: admitted.clamped } : result
  }

  async function variableMutationSlice(sessionId, option, expectedLifecycleRevision, eventId, baseline) {
    settlement.assertEvent(sessionId, eventId)
    if (!baseline || !options.patchChat || !options.resolveChatSlice || settlement.has(str(sessionId))
      || !['message','chat','script'].includes(option?.type)) return null
    const fields = variableMutationFields(option.type)
    let selected = await options.resolveChatSlice(str(sessionId), [], fields)
    const matches = value => value?.denseMessages && value.chat.id === baseline.chatId
      && value.chat._storageRevision === baseline.stateRevision
      && (value.chat.tavernHelperLifecycleRevision || 0) === baseline.lifecycleRevision
      && mutationIsCurrent(value.chat, expectedLifecycleRevision) && value.chat.mvu?.enabled === true
    if (!matches(selected)) return null
    let messageId
    if (option.type === 'message') {
      const raw = option.message_id === undefined || option.message_id === null || option.message_id === 'latest' ? -1 : Number(option.message_id)
      messageId = raw < 0 ? selected.messageCount + raw : raw
      if (!Number.isInteger(messageId) || messageId < 0 || messageId >= selected.messageCount) return null
      const count = selected.messageCount
      selected = await options.resolveChatSlice(str(sessionId), [messageId], fields)
      if (!matches(selected) || selected.messageCount !== count || !selected.chat.messages?.[0]) return null
    }
    if (settlement.has(str(sessionId))) return null
    selected.chat.messages = createScopedMessages(selected.messageCount, messageId === undefined ? [] : [[messageId,selected.chat.messages[0]]])
    return { chat:selected.chat, messageId }
  }

  async function updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, allowSlice = true, source = 'script', admitted = {}) {
    const scoped = allowSlice ? await variableMutationSlice(sessionId, option, expectedLifecycleRevision, eventId, contextBaseline) : null
    // Global/card variables live outside Chat history. Validate the same
    // lifecycle and script permissions from the header, without decoding messages.
    let resourceHeader
    if (['global','character'].includes(option?.type) && !settlement.has(str(sessionId))) {
      settlement.assertEvent(sessionId, eventId)
      resourceHeader = await options.resolveChatSlice?.(str(sessionId), [], 'settlement')
    }
    const chat = scoped?.chat || resourceHeader?.chat || await mutationChat(sessionId, eventId)
    await assertScriptEnabled(chat)
    if (scoped && settlement.has(str(sessionId))) return updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, false, source, admitted)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(resourceHeader ? await resolveChat(sessionId) : chat)
    if (option && option.type === 'global') {
      if (!options.globalVariables || typeof options.globalVariables.save !== 'function') throw new Error('全局变量存储未连接')
      const transactional = await settlement.updateGlobals(sessionId, variables)
      if (transactional) return transactional
      const saved = await options.globalVariables.save(variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : {})
      return { updated: true, target: { type: 'global' }, globalVariables: structuredClone(saved) }
    }
    if (option && option.type === 'character') {
      if (!options.characterVariables || typeof options.characterVariables.save !== 'function') throw new Error('人物卡变量存储未连接')
      if (settlement.has(sessionId)) throw new Error('MVU 结算事务不能修改跨对话的人物卡变量')
      const saved = await serializeMutation('card-variables:' + str(chat.cardPath), function () {
        return options.characterVariables.save(chat.cardPath, variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : {}, str(sessionId))
      })
      return { updated: true, target: { type: 'character' }, characterVariables: structuredClone(saved) }
    }
    const canPatch = options.patchChat && Number.isSafeInteger(chat._storageRevision) && chat._storageRevision > 0
      && !settlement.has(str(sessionId))
    const messageId = canPatch && option?.type === 'message' ? scoped?.messageId ?? normalizeMessageId(chat.messages ?? [], option.message_id) : undefined
    const row = messageId === undefined ? null : chat.messages[messageId]
    // Helper mutates the swipe array and script variable map in place.
    const before = !canPatch ? null : row ? { ...row, variables: Array.isArray(row.variables) ? row.variables.slice() : row.variables } : {
      variables: chat.variables, macroState: chat.macroState,
      tavernHelperScriptVariables: chat.tavernHelperScriptVariables && { ...chat.tavernHelperScriptVariables }
    }
    const baseRevision = chat._storageRevision
    const compact = canPatch && contextBaseline?.chatId === chat.id
      && contextBaseline.stateRevision === baseRevision
      && contextBaseline.lifecycleRevision === (chat.tavernHelperLifecycleRevision || 0)
      && (scoped || (chat.messages || []).every(message => message && typeof message === 'object'))
    if (!option?.type || option.type === 'message') await settlement.touchMessage(sessionId, option?.message_id, eventId)
    if (canPatch && settlement.has(str(sessionId))) return updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, false, source, admitted)
    // A write outside a settlement passes the write gate whole (a settlement's own writes are checked by its audit).
    if (!settlement.has(str(sessionId))) {
      variables = await admitHostVariables(chat, option, variables, source, undefined, admitted)
      admitted.variables = variables
    }
    const updated = replaceTavernHelperVariables(chat, { option, variables })
    const startApplied = layOpeningStartValues(chat, updated)
    // A blank opening has no floor: official MVU initializes it in the chat scope.
    const beforeOpening = chat.mvu?.openingInitialization
    const initializedChat = updated.type === 'chat' && !chat.messages?.length
      && chat.mvu?.owner === 'official' && isOfficialMvuData(chat.variables)
      && beforeOpening?.status !== 'complete'
    if (initializedChat) chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: Date.now() }
    const transactional = await transactionResult(sessionId, updated, false, eventId)
    if (transactional !== null) return transactional
    try {
      if (canPatch) {
        const changes = variableChanges(updated, before, row ?? chat)
        const openingChange = initializedChat
          ? [{ op: 'set', path: ['mvu', 'openingInitialization'], value: chat.mvu.openingInitialization }] : []
        // the start's values were laid over MVU's first build (layOpeningStartValues): they are not laid twice
        const startChange = startApplied ? [{ op: 'delete', path: ['mvu', 'openingStartVariables'] }] : []
        const metadata = {
          source: 'tavern-helper.variables',
          assertCurrent: () => {
            settlement.assertEvent(sessionId, eventId)
            if (settlement.has(str(sessionId))) throw variableConflict()
          }
        }
        const receipt = await commitChatFields(options.patchChat, chat.id, metadata, async attempt => {
          if (attempt === 0) return { revision: baseRevision, changes: changes.concat(openingChange, startChange) }
          metadata.assertCurrent()
          const indices = messageId === undefined ? [] : [messageId]
          const selected = await options.resolveChatSlice?.(str(sessionId), indices, variableMutationFields(updated.type))
          const latest = selected?.denseMessages ? selected.chat : await resolveChat(sessionId)
          if (latest.id !== chat.id || latest.sessionId !== chat.sessionId || latest.cardPath !== chat.cardPath
            || latest.cardContextRevision !== chat.cardContextRevision || latest.mode !== chat.mode
            || latest.timeline?.branchId !== chat.timeline?.branchId
            || !mutationIsCurrent(latest, chat.tavernHelperLifecycleRevision ?? 0)) throw variableConflict()
          let target = latest
          if (messageId !== undefined) {
            target = latest.messages[selected?.denseMessages ? 0 : messageId]
            if (!sameVariableMessage(before, target, messageId)) throw variableConflict()
          }
          const pending = rebaseChatChanges(changes, variableChanges(updated, before, target))
          if (!pending) throw variableConflict()
          const latestOpening = latest.mvu?.openingInitialization
          if (initializedChat && latestOpening?.status !== 'complete') {
            if (latest.mvu?.owner !== 'official' || !isDeepStrictEqual(latestOpening, beforeOpening)) throw variableConflict()
            pending.push(...openingChange)
          }
          if (latest.mvu?.openingStartVariables) pending.push(...startChange)
          return { revision: latest._storageRevision, changes: pending }
        })
        if (!receipt) throw variableConflict()
        // A compact receipt cannot account for fields written by someone else.
        if (receipt.rebased) return { updated: true, target: updated, context: await fullContext(await resolveChat(sessionId)) }
        const { messages: _messages, ...header } = receipt.saved
        Object.assign(chat, header)
        if (row) row.variables = JSON.parse(JSON.stringify(row.variables))
      } else await options.writeChat(chat, { source: 'tavern-helper.variables' })
    }
    catch (error) {
      if (error && error.code === 'DSH_TAVERN_CHAT_CONFLICT') {
        const latest = await options.resolveChat(str(sessionId))
        if (latest !== undefined && !mutationIsCurrent(latest, expectedLifecycleRevision)) return staleMutation(latest)
      }
      throw error
    }
    if (compact) {
      // Project only the affected floor, never the complete history. Keep the
      // selected swipe semantics of the full compatibility projection.
      const changes = updated.type === 'message'
        ? { messageId: updated.messageId, message: { ...projectTavernHelperContext({ messages: [chat.messages[updated.messageId]] }).messages[0], message_id: updated.messageId } }
        : updated.type === 'chat' ? { chatVariables: structuredClone(chat.variables || {}) }
          : { scriptVariables: structuredClone(chat.tavernHelperScriptVariables || {}) }
      return { updated: true, target: updated, contextDelta: {
        version: 1, chatId: chat.id, lifecycleRevision: chat.tavernHelperLifecycleRevision || 0,
        baseRevision, stateRevision: chat._storageRevision, ...changes
      } }
    }
    return { updated: true, target: updated, context: await fullContext(chat) }
  }

  // The variables a message or chat write replaces, the gate's source for it (a script on the opening floor before the
  // first story turn writes the opening), and the variables to save; a broken write throws and is logged for the panel.
  function variablesBefore(chat, option) {
    if (option?.type === 'chat') return option.localMutation === undefined ? chat.variables : undefined
    if (option?.type && option.type !== 'message') return undefined
    const messages = chat.messages ?? []
    const message = messages[normalizeMessageId(messages, option?.message_id)]
    const swipe = Object.hasOwn(option || {}, 'swipe_id') ? Math.max(0, Number(option.swipe_id) || 0) : Math.max(0, Number(message?.swipeId) || 0)
    return Array.isArray(message?.variables) ? message.variables[swipe] : undefined
  }
  async function admitHostVariables(chat, option, variables, source, before = variablesBefore(chat, option), admitted = {}) {
    if (!variables?.stat_data || (option?.type && !['message','chat'].includes(option.type)) || option?.localMutation !== undefined) return variables
    const gate = await options.variableGate?.(chat)
    if (!gate) return variables
    const from = source === 'script' && (chat.messages?.length ?? 0) <= 1 ? 'opening' : source
    try {
      const checked = admitMvuWrite(gate, { source: from, before, after: variables })
      if (checked.clamped.length) {
        admitted.clamped = [...(admitted.clamped || []), ...checked.clamped]
        await options.diagnostics?.record(chat.sessionId, { stage: 'variable-write-clamped', source: from, clamped: checked.clamped })
      }
      return checked.variables
    } catch (error) {
      if (error?.code === 'DSH_MVU_WRITE_REJECTED') await options.diagnostics?.record(chat.sessionId, { stage: 'variable-write-rejected', source: from, failures: error.failures })
      throw error
    }
  }

  async function updateMessages(sessionId, messages, expectedLifecycleRevision, eventId) {
    const chat = await mutationChat(sessionId, eventId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    let patches = await settlement.prepareMessages(sessionId, messages, eventId)
    // data / swipes_data replace a floor's variables: each one passes the write gate like a variables write.
    if (!settlement.has(str(sessionId)) && Array.isArray(patches)) patches = await Promise.all(patches.map(async patch => {
      if (!patch || typeof patch !== 'object') return patch
      const messageId = normalizeMessageId(chat.messages || [], patch.message_id)
      const row = chat.messages?.[messageId]
      const next = { ...patch }
      if (Object.hasOwn(patch, 'data')) next.data = await admitHostVariables(chat, { type: 'message', message_id: messageId, ...(Object.hasOwn(patch, 'swipe_id') ? { swipe_id: patch.swipe_id } : {}) }, patch.data, 'script')
      if (Array.isArray(patch.swipes_data)) next.swipes_data = await Promise.all(patch.swipes_data.map((value, index) => admitHostVariables(chat, { type: 'message' }, value, 'script', Array.isArray(row?.variables) ? row.variables[index] : undefined)))
      return next
    }))
    const canPatch = options.patchChat && Number.isSafeInteger(chat._storageRevision) && chat._storageRevision > 0
      && !settlement.has(str(sessionId))
    let before
    if (canPatch) {
      const rows = new Map()
      for (const patch of Array.isArray(patches) ? patches : []) {
        if (!patch || typeof patch !== 'object') continue
        const index = normalizeMessageId(chat.messages || [], patch.message_id)
        if (!rows.has(index)) rows.set(index, structuredClone(chat.messages[index]))
      }
      before = { rows, header: structuredClone({ macroState: chat.macroState, mvu: chat.mvu }) }
    }
    const updated = replaceTavernHelperMessages(chat, patches, await replyProjection(chat))
    // (MVU's opening build writes the floor's swipes_data through here)
    for (const { messageId } of updated) if (layOpeningStartValues(chat, { type: 'message', messageId })) break
    if (!settlement.isVariableEdit(sessionId) && chat.mvu && chat.mvu.owner === 'official') {
      const opening = Array.isArray(chat.messages) ? chat.messages[0] : null
      const snapshots = opening && Array.isArray(opening.variables) ? opening.variables : []
      if (snapshots.length > 0 && snapshots.every(isOfficialMvuData)) {
        chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: Date.now() }
      }
    }
    const transactional = await transactionResult(sessionId, updated, true, eventId)
    if (transactional !== null) return transactional
    let saved
    try {
      saved = before ? await saveHelperMessageChanges(sessionId, chat, before, eventId)
        : await options.writeChat(chat, { source: 'tavern-helper.messages' })
    }
    catch (error) {
      if (error && error.code === 'DSH_TAVERN_CHAT_CONFLICT') {
        const latest = await options.resolveChat(str(sessionId))
        if (latest !== undefined && !mutationIsCurrent(latest, expectedLifecycleRevision)) return staleMutation(latest)
      }
      throw error
    }
    return { updated: true, targets: updated, context: await fullContext(saved || chat) }
  }

  async function saveHelperMessageChanges(sessionId, chat, before, eventId) {
    const changes = helperMessageChanges(before, chat)
    const resetCaptures = [...before.rows].filter(([index, original]) => {
      const next = chat.messages[index]
      return !sameChatMessageStory(original, next) || (original.displayRuntime !== undefined && next.displayRuntime === undefined)
    }).map(([index]) => index)
    const metadata = { source: 'tavern-helper.messages', assertCurrent() {
      settlement.assertEvent(sessionId, eventId)
      if (settlement.has(str(sessionId))) throw messageConflict()
    } }
    const captureDeletes = rowAt => resetCaptures.filter(index => {
      const row = rowAt(index)
      return row.displayRuntime !== undefined && sameChatMessageStory(before.rows.get(index), row)
    })
      .map(index => ({ op: 'delete', path: ['messages', index, 'displayRuntime'] }))
    const receipt = await commitChatFields(options.patchChat, chat.id, metadata, async attempt => {
      if (attempt === 0) return { revision: chat._storageRevision, changes: changes.concat(captureDeletes(index => before.rows.get(index))) }
      const latest = await resolveChat(sessionId)
      metadata.assertCurrent()
      if (latest.id !== chat.id || latest.sessionId !== chat.sessionId || latest.cardPath !== chat.cardPath
        || latest.cardContextRevision !== chat.cardContextRevision || latest.mode !== chat.mode
        || latest.timeline?.branchId !== chat.timeline?.branchId
        || !mutationIsCurrent(latest, chat.tavernHelperLifecycleRevision ?? 0)) throw messageConflict()
      for (const [index, original] of before.rows) {
        const current = latest.messages[index]
        if (!sameChatMessageIdentity(original, current, index)
          || (!sameChatMessageStory(original, current) && !sameChatMessageStory(chat.messages[index], current))) throw messageConflict()
      }
      const pending = rebaseChatChanges(changes, helperMessageChanges(before, latest))
      if (!pending) throw messageConflict()
      return { revision: latest._storageRevision, changes: pending.concat(captureDeletes(index => latest.messages[index])) }
    })
    if (!receipt) throw messageConflict()
    if (receipt.rebased) return resolveChat(sessionId)
    const { messages: _messages, ...header } = receipt.saved
    return Object.assign(chat, header)
  }

  function assertCanCreateMessages(sessionId, eventId) {
    settlement.assertEvent(sessionId, eventId)
    if (settlement.has(str(sessionId))) throw new Error('MVU 结算事务不能创建额外聊天楼层')
  }

  async function saveCreatedMessages(chat, sessionId, messages, option, eventId) {
    const assertCurrent = () => assertCanCreateMessages(sessionId, eventId)
    const metadata = { source: 'tavern-helper.messages.create', assertCurrent }
    const lifecycle = chat.tavernHelperLifecycleRevision ?? 0
    if (options.updateChat) {
      let targets
      const saved = await options.updateChat(chat.id, current => {
        assertCurrent()
        if (current.sessionId !== chat.sessionId) throw new Error('聊天绑定已变化，消息未保存')
        if (!mutationIsCurrent(current, lifecycle) || current.timeline?.branchId !== chat.timeline?.branchId) return
        targets = appendTavernHelperMessages(current, messages, option)
        return targets.length ? current : undefined
      }, metadata)
      if (!saved) throw new Error('聊天已不存在，消息未保存')
      return targets ? { saved, targets } : staleMutation(saved)
    }
    assertCurrent()
    const next = { ...chat, messages: [...(chat.messages || [])] }
    const targets = appendTavernHelperMessages(next, messages, option)
    if (!targets.length) return { saved: chat, targets }
    try { return { saved: await options.writeChat(next, metadata) || next, targets } }
    catch (error) {
      if (error?.code === 'DSH_TAVERN_CHAT_CONFLICT') {
        const latest = await options.resolveChat(str(sessionId))
        if (latest && !mutationIsCurrent(latest, lifecycle)) return staleMutation(latest)
      }
      throw error
    }
  }

  async function createMessages(sessionId, messages, option, expectedLifecycleRevision, eventId, completion = {}) {
    assertCanCreateMessages(sessionId, eventId)
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    const operationId = str(completion.operationId)
    const key = operationId && operationId.length <= 128
      ? JSON.stringify([sessionId, chat.id, chat.tavernHelperLifecycleRevision ?? 0, operationId]) : ''
    const attempt = (key && messageCreations.get(key)) || { nextEvent: 0 }
    if (attempt.pending) return await attempt.pending
    if (key) messageCreations.set(key, attempt)
    attempt.pending = (async () => {
      let saved = chat
      let result
      try {
        // Keep each append and its publication together. MESSAGE_SENT callbacks
        // stay outside the queue so they can append another Helper message.
        await serializeMutation('script-message-create:' + sessionId, async () => {
          if (!attempt.targets) {
            const appended = await saveCreatedMessages(chat, sessionId, messages, option, eventId)
            if (appended.stale) { result = appended; return }
            saved = appended.saved
            attempt.targets = appended.targets
            attempt.userMessageIds = attempt.targets.map(target => target.messageId)
              .filter(id => saved.messages[id]?.tavernRole === 'user')
          }
          result = { updated: attempt.targets.length > 0, targets: attempt.targets, userMessageIds: attempt.userMessageIds }
          if (!attempt.published && result.updated) {
            await options.publishCreatedMessages?.(saved, result.targets)
            attempt.published = true
          }
        })
        if (result.stale) return result
        if (completion.dispatch === true && saved.mvu?.enabled === true && saved.mvu.owner === 'official') {
          while (attempt.nextEvent < result.userMessageIds.length) {
            saved = await resolveChat(sessionId)
            if (saved.id !== chat.id || !mutationIsCurrent(saved, expectedLifecycleRevision)) return staleMutation(saved)
            const messageId = result.userMessageIds[attempt.nextEvent]
            const event = await dispatchEvent({ sessionId, name: 'MESSAGE_SENT', args: [messageId], chat: saved })
            if (!event.handled) throw new Error(event.error || '人物卡运行时暂时无法处理发送事件')
            attempt.nextEvent++
          }
          if (result.userMessageIds.length) saved = await resolveChat(sessionId)
        }
      } catch (error) {
        if (!result) throw error
        return { ...result, completionError: '消息已保存，发送事件未完成：' + str(error?.message || error) }
      }
      return { ...result, context: await fullContext(saved) }
    })()
    try { return await attempt.pending }
    finally {
      attempt.pending = null
      if (key && !attempt.targets) messageCreations.delete(key)
      // Keep bounded receipts so retrying an interrupted call resumes after the append.
      if (messageCreations.size > 256) {
        for (const [id, receipt] of messageCreations) {
          if (!receipt.pending) messageCreations.delete(id)
          if (messageCreations.size <= 256) break
        }
      }
    }
  }

  async function worldbookRecord(sessionId, requestedName, template = false, suppliedChat, readOnly = false) {
    const transaction = settlement.worldbookDraft(sessionId)
    const draft = transaction?.draft
    const selected = readOnly && !suppliedChat && !draft && await options.resolveChatSlice?.(sessionId, [], 'settlement')
    const chat = suppliedChat || draft || selected?.chat || await resolveChat(sessionId)
    if (template) assertTemplateChat(chat); else await assertScriptEnabled(chat)
    const card = await options.readCard(chat)
    const record = await options.worldBooks.bound(chat.cardPath, card, chat)
    if (record === null) throw new Error('当前人物卡没有绑定世界书')
    const name = str(requestedName).trim()
    if (name !== '' && name !== 'current' && name !== str(record.view.displayName)) {
      throw new Error('当前兼容层只能访问人物卡绑定的世界书: ' + name)
    }
    // A settlement transaction reads its own draft; the written-book cache only holds committed writes.
    const written = transaction ? undefined : writtenWorldbooks.get(str(sessionId))
    if (written === undefined) return { chat, record, transaction, sessionId }
    // The storage counter says nothing about the book: a library edit or a card
    // update rewrites the file without touching the chat. Compare the content itself.
    if (written.key === worldbookKey(record) && written.version === scriptWorldbookVersion(record)) return { chat, record: written.record, transaction, sessionId }
    writtenWorldbooks.delete(str(sessionId))
    return { chat, record, transaction, sessionId }
  }

  async function serializeMutation(scope, work) {
    const key = str(scope)
    const previous = mutationTails.get(key) || Promise.resolve()
    const current = previous.catch(function () {}).then(work)
    mutationTails.set(key, current)
    try { return await current }
    finally { if (mutationTails.get(key) === current) mutationTails.delete(key) }
  }

  // The book's own entries as scripts see them; plugin entries the game adds per turn are not part of it.
  function scriptWorldbookVersion(record) {
    return tavernHelperWorldbookVersion(projectTavernHelperWorldbook({ entries: record.view.entries.filter(entry => !entry.plugin) }).entries)
  }

  async function getWorldbook(sessionId, name, template = false, knownVersion) {
    const resolved = await worldbookRecord(sessionId, name, template, undefined, true)
    const version = scriptWorldbookVersion(resolved.record)
    const worldbook = projectTavernHelperWorldbook(resolved.record.view)
    // A script that already holds this version keeps its copy; a large book is not sent again.
    if (knownVersion !== undefined && knownVersion === version) return { worldbook: { name: worldbook.name, version, unchanged: true } }
    return { worldbook: { ...worldbook, version } }
  }

  async function writeWorldbook(sessionId, name, template, requestedFrom) {
    const initial = await worldbookRecord(sessionId, name, template)
    return await serializeMutation(worldbookKey(initial.record), async function () {
      const resolved = await worldbookRecord(sessionId, name, template)
      if (worldbookKey(resolved.record) !== worldbookKey(initial.record)) throw new Error('世界书绑定已变化，请重新读取后重试')
      const before = projectTavernHelperWorldbook(resolved.record.view).entries
      const entries = requestedFrom(before, scriptWorldbookVersion(resolved.record))
      const operations = replaceTavernHelperWorldbookOperations(resolved.record.view, entries)
      const transaction = settlement.worldbookDraft(sessionId)
      if (transaction && !resolved.record.localChatId && operations.length > 0) throw new Error('MVU 结算事务不能修改跨存储的世界书')
      const updated = operations.length === 0
        ? resolved.record
        : await observeResourceSave(resourceSaveSummary('worldbook', resolved.record.localChatId ? 'session' : resolved.record.source.kind === 'card' ? 'card' : 'worldbook', before, entries), () => updateBoundWorldbook(resolved, { operations }), summary => options.recordResourceSave?.(sessionId, summary))
      // A saved book comes back without the plugin entries the game adds on top; keep them as a read shows them.
      const plugins = updated === resolved.record ? [] : resolved.record.view.entries.filter(entry => entry.plugin)
      const version = scriptWorldbookVersion(updated)
      const revision = Number(resolved.chat?._storageRevision)
      if (!transaction && operations.length > 0 && Number.isFinite(revision)) writtenWorldbooks.set(str(sessionId), { key: worldbookKey(updated), revision, version: scriptWorldbookVersion(updated), record: { ...updated, view: { ...updated.view, entries: [...updated.view.entries, ...plugins] } } })
      return { updated: operations.length > 0, before, version, worldbook: projectTavernHelperWorldbook({ ...updated.view, entries: [...updated.view.entries, ...plugins] }) }
    })
  }

  async function replaceWorldbook(sessionId, name, entries, expectedEntries, template = false) {
    const result = await writeWorldbook(sessionId, name, template, function (before) {
      if (expectedEntries !== undefined && JSON.stringify(before) !== JSON.stringify(expectedEntries)) throw new Error('世界书已被其他操作修改，请重新读取后重试')
      return entries
    })
    return { updated: result.updated, worldbook: result.worldbook }
  }

  /** Write only the changed entries; the version read earlier stands in for the whole expected book. */
  async function patchWorldbook(sessionId, name, patch, template = false) {
    const result = await writeWorldbook(sessionId, name, template, function (before, version) {
      if (version !== str(patch && patch.version)) throw new Error('世界书已被其他操作修改，请重新读取后重试')
      return patchTavernHelperWorldbookEntries(before, patch)
    })
    const after = result.worldbook.entries
    return { updated: result.updated, worldbook: { name: result.worldbook.name, version: result.version, ...tavernHelperWorldbookChanges(result.before, after) } }
  }

  async function updateBoundWorldbook(resolved, request, nativeDocument) {
    if (!resolved.record.localChatId) {
      // A game playing its own copy of the card reads the book from that copy, but the
      // write goes to the library card. The change is computed against what the script
      // read, so both must be the same book; afterwards the game adopts its own write.
      const pinned = resolved.record.source.kind === 'card' && resolved.chat.mode !== 'card' && !!resolved.chat.cardDefinitionSnapshot
      if (pinned && scriptWorldbookVersion(await options.worldBooks.bound(resolved.chat.cardPath, undefined, resolved.chat)) !== scriptWorldbookVersion(resolved.record)) {
        throw new Error('人物卡的世界书已在别处修改，本局还在用旧版：请先在本局更新人物卡再试')
      }
      const updated = nativeDocument === undefined
        ? await options.worldBooks.update(resolved.record.source, request)
        : await options.worldBooks.replaceNative(resolved.record.source, nativeDocument)
      if (pinned) {
        const snapshot = resolved.chat.cardDefinitionSnapshot, current = resolved.chat.cardContentDigest === cardContentDigest(snapshot)
        snapshot.character_book = structuredClone((await options.readLibraryCard(resolved.chat.cardPath)).character_book)
        if (current) resolved.chat.cardContentDigest = cardContentDigest(snapshot)
        await options.writeChat(resolved.chat, { source: 'tavern-helper.card-worldbook' })
      }
      return updated
    }
    if (nativeDocument !== undefined) {
      if (!nativeDocument || typeof nativeDocument !== 'object' || !nativeDocument.entries ||
          typeof nativeDocument.entries !== 'object' || Array.isArray(nativeDocument.entries)) throw new Error('原生世界书需要 entries 对象')
      for (const [key, entry] of Object.entries(nativeDocument.entries)) {
        if (!entry || !Number.isSafeInteger(entry.uid) || entry.uid < 0 || String(entry.uid) !== key) throw new Error('世界书条目编号无效或重复')
      }
    }
    const document = nativeDocument === undefined
      ? updateWorldBookDocument(resolved.record.document, request).document
      : structuredClone(nativeDocument)
    // Reuse native worldbook validation before publishing the chat-local version.
    const view = inspectWorldBookDocument(document)
    replaceTavernHelperWorldbookOperations(view, projectTavernHelperWorldbook(view).entries)
    const transaction = resolved.transaction
    // Legacy chats have no opening snapshot; first merged-book write makes a private copy.
    const snapshot = {
      ...(resolved.chat.openingWorldbookSnapshot || { version: 1, source: structuredClone(resolved.record.source) }), document
    }
    // Pin the library version this write started from. Automatic refresh must not
    // treat the script's own entry as a library edit and undo it next turn.
    if (snapshot.libraryDigest === undefined) {
      snapshot.libraryDigest = worldbookContentDigest({ source: resolved.record.source, document: resolved.record.document })
    }
    if (transaction) {
      settlement.writeWorldbookDraft(resolved.sessionId, transaction, snapshot)
    } else {
      resolved.chat.openingWorldbookSnapshot = snapshot
      await options.writeChat(resolved.chat, { source: 'tavern-helper.local-worldbook' })
    }
    return { ...resolved.record, document, view }
  }

  async function exportBoundWorldbook(record) {
    return record.document ? exportSillyTavernWorldBook(record.document)
      : (await options.worldBooks.export(record.source)).document
  }

  function worldbookKey(record) {
    if (record.localChatId) return 'chat:' + record.localChatId
    return record.source.kind === 'card' ? 'card:' + record.source.cardPath : 'standalone:' + record.source.path
  }

  async function loadWorldInfo(sessionId, name) {
    const resolved = await worldbookRecord(sessionId, name, false, undefined, true)
    return { worldInfo: await exportBoundWorldbook(resolved.record) }
  }

  async function saveWorldInfo(sessionId, name, worldInfo, expectedWorldInfo) {
    if (!expectedWorldInfo) throw new Error('保存前请先读取世界书')
    const initial = await worldbookRecord(sessionId, name)
    return await serializeMutation(worldbookKey(initial.record), async function () {
      const resolved = await worldbookRecord(sessionId, name)
      if (worldbookKey(resolved.record) !== worldbookKey(initial.record)) throw new Error('世界书绑定已变化，请重新读取后重试')
      const current = await exportBoundWorldbook(resolved.record)
      // The caller only wants its own edits written; an entry both sides rewrote must not be silently overwritten.
      const merged = isDeepStrictEqual(current, expectedWorldInfo) ? worldInfo : mergeWorldbookWrite(expectedWorldInfo, current, worldInfo)
      if (!merged) throw new Error('世界书已被其他操作修改，请重新读取后重试')
      const transaction = settlement.worldbookDraft(sessionId)
      if (transaction && !resolved.record.localChatId) throw new Error('MVU 结算事务不能修改跨存储的世界书')
      const updated = await observeResourceSave(resourceSaveSummary('worldbook', resolved.record.localChatId ? 'session' : resolved.record.source.kind === 'card' ? 'card' : 'worldbook', current.entries, merged.entries, true), () => updateBoundWorldbook(resolved, {}, merged), summary => options.recordResourceSave?.(sessionId, summary))
      return { updated: true, worldbook: projectTavernHelperWorldbook(updated.view), worldInfo: await exportBoundWorldbook(updated) }
    })
  }

  async function saveChatData(sessionId, request) {
    const revisions = validateChatPluginRequest(request)
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (chat.id !== request.chatId) throw new Error('聊天已切换，插件数据未保存')
    if (!options.readChatRevision || !options.updateChat) throw new Error('插件聊天存储未连接')
    if (settlement.has(str(sessionId))) throw new Error('临时 MVU 结算期间不能保存聊天插件数据，请稍后重试')
    const baselines = new Map(await Promise.all(revisions.map(async revision => [revision, await options.readChatRevision(chat.id, revision)])))
    const saved = await options.updateChat(chat.id, async function (latest) {
      await assertScriptEnabled(latest)
      if (latest.sessionId && str(latest.sessionId) !== str(sessionId)) throw new Error('聊天绑定已变化，插件数据未保存')
      if (settlement.has(str(sessionId))) throw new Error('临时 MVU 结算期间不能保存聊天插件数据，请稍后重试')
      return applyChatPluginData(latest, baselines, request)
    }, { source: 'tavern-helper.chat-plugin-data' })
    if (!saved) throw new Error('聊天已不存在，插件数据未保存')
    return { updated: true, context: await fullContext(saved) }
  }

  function assertTemplateChat(chat) {
    if (!chat || !['story', 'script'].includes(chat.mode) || (typeof options.isPlayChat === 'function' && !options.isPlayChat(chat))) throw new Error('当前会话没有绑定游玩对话')
  }

  async function readFullPromptTemplateState(sessionId, cursor, windowed = false) {
    // A long history is read as a window of its latest floors. Templates refresh before
    // every entry; while the save has not moved, only the header is read again.
    const priorWindow = windowed ? syncTemplateState.windowFor(cursor) : undefined
    const head = priorWindow && priorWindow.requestedFrom === options.resolveTemplateWindow?.requestedFrom?.(sessionId)
      ? await options.resolveChatMetadataSlice?.(sessionId) : undefined
    const steady = Boolean(head?.denseMessages && syncTemplateState.matches(cursor, head.chat))
    const window = windowed && !steady ? await options.resolveTemplateWindow?.(sessionId) : undefined
    const selected = steady ? head : !window && await (options.resolveChatMetadataSlice?.(sessionId) ?? options.resolveChatSlice?.(sessionId,[]))
    const reuse=selected?.denseMessages && syncTemplateState.matches(cursor,selected.chat)
    const reader = syncTemplateState.reader(cursor)
    let changed = !reuse && selected?.denseMessages && reader?.chatId === selected.chat.id
      && reader.sessionId === selected.chat.sessionId
      && reader.lifecycle === (selected.chat.tavernHelperLifecycleRevision || 0)
      ? await options.resolveChangedChatSlice?.(sessionId, reader.revision, templateStateFields) : undefined
    if (!changed?.denseMessages || changed.chat.id !== reader?.chatId
      || changed.chat.sessionId !== reader?.sessionId
      || (changed.chat.tavernHelperLifecycleRevision || 0) !== reader?.lifecycle) changed = undefined
    const template = !window && !reuse && !changed ? await options.resolveTemplateChat?.(sessionId) : undefined
    const chat = window?.chat || (reuse ? selected.chat : changed ? changed.chat : template?.chat || await resolveChat(sessionId))
    assertTemplateChat(chat)
    const card = await options.readCard(chat)
    let templateBook
    if (options.worldBooks.templateSnapshot) templateBook = await options.worldBooks.templateSnapshot(chat.cardPath, card, chat)
    else {
      const record = await options.worldBooks.bound(chat.cardPath, card, chat)
      const book = record ? await exportBoundWorldbook(record) : null
      const worldName = str(record?.view?.displayName)
      templateBook = { worldName, worldbooks: worldName && book ? { [worldName]: book } : {} }
    }
    const { worldName, worldbooks } = templateBook
    const extensionSettings = options.fullExtensionSettings ? await options.fullExtensionSettings.read() : {}
    extensionSettings.variables = { ...extensionSettings.variables, global: options.globalVariables ? await options.globalVariables.read() : {} }
    if (!Array.isArray(extensionSettings.regex)) extensionSettings.regex = []
    const characters = templateCharacters(JSON.stringify([chat.cardPath, worldName]), card, source => {
      return [{ ...source, data: { ...source, extensions: { ...source.extensions, ...(worldName ? { world: worldName } : {}) } } }]
    })
    const snapshot = {
      capabilities: {statePatch:1},
      state: projectFullPromptTemplateState(chat, template?.helper),
      environment: { characters, name1: str(chat.macroState?.userName) || '你', name2: str(card.name),
        this_chid: '0', extension_settings: extensionSettings,
        world_names: worldName ? [worldName] : [], selected_world_info: [],
        worldbooks,
        dsh: { settling: settlement.has(str(sessionId)) || ['pending', 'running'].includes(chat.settleStatus), cardPath: chat.cardPath, model: options.modelFor ? await options.modelFor(chat) : chat.model?.model || chat.model || '', regexScripts: [...applyRegexOverrides(await options.presetRegexScripts?.(chat) || [], chat.regexOverrides && chat.regexOverrides.preset, 'preset'), ...applyRegexOverrides(card.extensions?.regex_scripts || [], chat.regexOverrides && chat.regexOverrides.card, 'card')] } }
    }
    if (window) return syncTemplateState.window(snapshot, cursor, { ...window.historyWindow, requestedFrom: window.requestedFrom })
    if (steady) return syncTemplateState.windowUnchanged(snapshot, cursor) || await readFullPromptTemplateState(sessionId, undefined, true)
    if (changed) {
      const indices = [...changed.indices]
      if (chat.promptTemplateInput?.message) indices.push(changed.messageCount)
      return syncTemplateState.selected(snapshot,cursor,indices,changed.messageCount+(chat.promptTemplateInput?.message?1:0),changed.baseRevision)
        || await readFullPromptTemplateState(sessionId)
    }
    if (!reuse) return syncTemplateState(snapshot,cursor)
    // A concurrent reader may have consumed the same cursor while resources loaded.
    return syncTemplateState.unchanged(snapshot,cursor,selected.messageCount+(chat.promptTemplateInput?.message?1:0))
      || await readFullPromptTemplateState(sessionId)
  }

  async function saveFullPromptTemplateGlobals(sessionId, variables, expectedVariables) {
    assertTemplateChat(await resourcePermissionChat(sessionId))
    if (!expectedVariables || typeof expectedVariables !== 'object' || Array.isArray(expectedVariables)) throw new Error('缺少全局变量读取版本')
    if (!options.globalVariables) throw new Error('全局变量存储未连接')
    const saved = await options.globalVariables.save(variables, expectedVariables)
    return { updated: true, variables: saved }
  }

  async function readGlobalPromptTemplateSettings() {
    if (!options.fullExtensionSettings) throw new Error('完整模板设置存储未连接')
    return { settings: (await options.fullExtensionSettings.read()).EjsTemplate }
  }

  async function saveFullPromptTemplateSettings(sessionId, settings, expectedSettings) {
    assertTemplateChat(await resourcePermissionChat(sessionId))
    return saveGlobalPromptTemplateSettings(settings, expectedSettings)
  }

  async function saveGlobalPromptTemplateSettings(settings, expectedSettings) {
    assertPluginJson(settings, '模板设置')
    if (expectedSettings !== undefined) assertPluginJson(expectedSettings, '模板设置读取版本')
    if (!options.fullExtensionSettings) throw new Error('完整模板设置存储未连接')
    const current = await options.fullExtensionSettings.read()
    const base = { ...current }
    if (expectedSettings === undefined) delete base.EjsTemplate
    else base.EjsTemplate = expectedSettings
    const saved = await options.fullExtensionSettings.save({ ...current, EjsTemplate: settings }, base)
    return { updated: true, settings: saved.EjsTemplate }
  }

  // Common variable/display writes keep their native row indices and exact revision.
  // Stale versions and body/swipe edits retain the full three-way merge below.
  async function saveTemplatePatch(sessionId, request) {
    if(!options.resolveChatSlice || !options.patchChat || !Array.isArray(request?.changes))return undefined
    const allowed=['variables','variables_initialized','is_ejs_processed','template_display','template_rendered']
    if(request.changes.some(c=>!Array.isArray(c.path) || !(c.path[0]==='chat_metadata' || c.path[0]==='chat' && Number.isSafeInteger(c.path[1]) && c.path[1]>=0 && allowed.includes(c.path[2]))))return undefined
    const indices=[...new Set(request.changes.filter(c=>c.path[0]==='chat').map(c=>c.path[1]))].sort((a,b)=>a-b)
    const head=await options.resolveChatSlice(sessionId,[])
    if(!head?.denseMessages)return undefined
    const revision=head.chat._storageRevision, stale=revision!==request.stateRevision
    // A reader behind the latest revision merges only the floors it edits plus the
    // floors changed since its read, against those floors as they were then. The
    // receipt then carries every change since its read, as a complete merge would.
    const changed=stale ? await options.resolveChangedIndices?.(sessionId,request.stateRevision) : {indices:[],revision}
    if(!changed || changed.revision!==revision)return undefined
    const virtual=head.chat.promptTemplateInput?.message ? head.messageCount : -1
    const lengthConflict=async()=>{
      // The complete merge refuses a reader whose history length differs; say so
      // without reading the whole history first.
      const read=await options.resolveChatSliceAt?.(sessionId,request.stateRevision,[])
      const length=chat=>chat.messageCount+(chat.chat.promptTemplateInput?.message?1:0)
      if(!read || read.chat._storageRevision!==request.stateRevision || length(read)===length(head))return false
      const error=new Error('聊天楼层已变化，模板存档未保存')
      error.code='PROMPT_TEMPLATE_STATE_CONFLICT'
      throw error
    }
    if(indices.some(i=>i>=head.messageCount && i!==virtual) || changed.indices.some(i=>i>=head.messageCount)){
      if(stale)await lengthConflict()
      return undefined
    }
    const storedIndices=[...new Set([...indices.filter(i=>i<head.messageCount),...changed.indices])].sort((a,b)=>a-b)
    const selected=storedIndices.length ? await options.resolveChatSlice(sessionId,storedIndices) : head
    if(!selected?.denseMessages || selected.chat._storageRevision!==revision)return undefined
    const before=stale ? await options.resolveChatSliceAt?.(sessionId,request.stateRevision,storedIndices) : selected
    if(!before?.denseMessages || before.chat._storageRevision!==request.stateRevision)return undefined
    if(stale && before.messageCount!==head.messageCount){
      await lengthConflict()
      return undefined
    }
    const projectedIndices=[...storedIndices,...(virtual>=0?[virtual]:[])]
    const baseline=before.chat, latest=selected.chat
    assertTemplateChat(latest)
    if(settlement.has(str(sessionId)))throw new Error('MVU 结算进行中，模板存档不能覆盖结算事务')
    const compact={...request,changes:request.changes.map(c=>c.path[0]==='chat'?{...c,path:['chat',projectedIndices.indexOf(c.path[1]),...c.path.slice(2)]}:c)}
    const expanded=expandFullPromptTemplatePatch(baseline,compact)
    const next=applyFullPromptTemplateState(latest,baseline,expanded,await replyProjection(latest))
    // No body rewrites on this path: native message history needs no resynchronization.
    const changes=diffJson(latest,next).map(c=>c.path[0]==='messages'?{...c,path:['messages',storedIndices[c.path[1]],...c.path.slice(2)]}:c)
    const saved=await options.patchChat(latest.id,revision,changes,{source:'prompt-template.state',returnProjection:['id','_storageRevision'],assertCurrent:()=>{if(settlement.has(str(sessionId)))throw new Error('MVU 结算进行中，模板存档不能覆盖结算事务')}})
    if(!saved)return TEMPLATE_PATCH_CONFLICT
    const receipt=diffJson(expanded,{...projectFullPromptTemplateState(next),stateRevision:saved._storageRevision})
    return {updated:true,statePatch:receipt.map(c=>c.path[0]==='chat'?{...c,path:['chat',projectedIndices[c.path[1]],...c.path.slice(2)]}:c)}
  }

  async function saveFullPromptTemplateState(sessionId, request) {
    // A background write landing between the fast path's read and its patch only moves the
    // revision: the fast path merges from the reader's revision, so retry it before falling
    // back to the complete merge, which reads the whole history.
    for(let attempt=0;attempt<3;attempt++){
      const fast=await saveTemplatePatch(sessionId,request)
      if(fast!==TEMPLATE_PATCH_CONFLICT){if(fast)return fast;break}
    }
    const patch = Array.isArray(request?.changes)
    if (!patch) validateFullPromptTemplateSave(request)
    let chat = await resourcePermissionChat(sessionId)
    assertTemplateChat(chat)
    if (!options.readChatRevision || !options.updateChat) throw new Error('模板原生存储未连接')
    if (settlement.has(str(sessionId))) throw new Error('MVU 结算进行中，模板存档不能覆盖结算事务')
    const chatId = chat.id
    const projection = await replyProjection(chat)
    // 尽早释放整档引用（旧存储回退时 chat 可能带完整 messages），避免与 baseline/latest/next 同时驻留堆上。
    chat = null
    let baseline = await options.readChatRevision(chatId, request.stateRevision)
    let baseState = baseline ? projectFullPromptTemplateState(baseline) : null
    const baselineMeta = baseline ? { id: baseline.id, sessionId: baseline.sessionId, tavernHelperLifecycleRevision: baseline.tavernHelperLifecycleRevision || 0 } : null
    baseline = null
    if (patch) request = expandFullPromptTemplatePatch(baselineMeta, request, baseState)
    const saved = await options.updateChat(chatId, async latest => {
      assertTemplateChat(latest)
      if (settlement.has(str(sessionId))) throw new Error('MVU 结算进行中，模板存档不能覆盖结算事务')
      if (str(latest.sessionId) !== str(sessionId)) throw new Error('模板聊天已切换')
      const next = applyFullPromptTemplateState(latest, baselineMeta, request, projection, { baseState })
      return options.prepareTemplateHistory ? await options.prepareTemplateHistory(latest, next) : next
    }, { source: 'prompt-template.state' })
    baseState = null
    if (!saved) throw new Error('模板聊天已不存在')
    await options.synchronizeTemplateHistory?.(saved)
    const state = projectFullPromptTemplateState(saved)
    return patch ? {updated:true,statePatch:diffJson(request,state)} : {updated:true,state}
  }

  async function resourcePermissionChat(sessionId) {
    return (await options.resolveChatSlice?.(str(sessionId), [], 'settlement'))?.chat || await resolveChat(sessionId)
  }

  async function saveExtensionSettings(sessionId, settings, expectedSettings) {
    await assertScriptEnabled(await resourcePermissionChat(sessionId))
    if (!options.extensionSettings) throw new Error('插件设置存储未连接')
    const extensionSettings = await observeResourceSave(resourceSaveSummary('regex', 'global', expectedSettings?.regex, settings?.regex, true), () => options.extensionSettings.save(settings, expectedSettings), summary => options.recordResourceSave?.(sessionId, summary))
    if (typeof options.extensionSettingsChanged === 'function') await options.extensionSettingsChanged(str(sessionId))
    return { updated: true, extensionSettings }
  }

  async function context(sessionId, chatValue, transientUserText = '', indices) {
    const selected = !chatValue && !transientUserText && !indices ? await options.resolveHelperContext?.(sessionId) : undefined
    const chat = chatValue || selected?.chat || await resolveChat(sessionId)
    await ensureRows(chat, transientUserText ? undefined : indices)
    const draft = { ...chat, messages: chat.messages || [] }
    const userText = str(transientUserText).trim()
    if (userText !== '') {
      const previousVariables = lastTavernHelperVariables(draft.messages)
      const message = { role: 'user', text: userText, swipeId: 0, swipes: [userText], variables: [] }
      if (previousVariables !== undefined) message.variables = [structuredClone(previousVariables)]
      draft.messages = draft.messages.concat(message)
    }
    const projected = selected?.context || projectTavernHelperContext(indices ? { ...draft, messages: [] } : draft)
    if (indices) {
      projected.messages = indices.map(i => projectTavernHelperMessage(draft.messages[i], i))
      // An indexed dispatch is allowed only when floor identity/turn mapping
      // did not change. Keep the browser's already complete turn index.
      delete projected.turnMessageIds
    }
    if (options.globalVariables && typeof options.globalVariables.read === 'function') {
      projected.globalVariables = await options.globalVariables.read()
    }
    try {
      const resolved = await worldbookRecord(sessionId, 'current', false, chat)
      projected.worldbook = projectTavernHelperWorldbook(resolved.record.view)
    } catch {}
    return projected
  }

  async function dispatchEvent(input = {}) {
    // `recent`: the browser keeps its history lease, so send the recent window
    // instead of projecting every floor into the event.
    const recent = !input.context && input.recent === true ? await options.resolveHelperWindow?.(input.sessionId) : undefined
    const eventContext = input.context || (recent ? { contextWindow: recent } : await context(input.sessionId, input.chat, input.transientUserText))
    // Context preparation can await I/O before MVU has queued its dispatch.
    // Respect that reservation just as dispatch respects an executing event.
    if (settlement.has(str(input.sessionId))) return { handled: false, busy: true, args: structuredClone(input.args || []) }
    return await options.scriptDispatch.dispatch(input.sessionId, input.name, input.args, eventContext)
  }

  return Object.freeze({
    context,
    dispatchEvent,
    settleMvuUpdate: settlement.settle,
    // A widget's edit runs the official executor; its result passes the write gate as widget before the draft commits.
    // A value past a clamp limit cannot be brought back in the executor's result: it is refused like any other break.
    editMvuVariables: async input => {
      const gate = await options.variableGate?.(await resolveChat(input.sessionId))
      return settlement.settle({ ...input, variableEdit: true, durable: false, preserveForeground: true, compactResult: true, baselineVariables: undefined,
        validate: gate ? async ({ before, after }) => {
          const checked = gate.check({ source: 'widget', before, after })
          return { failures: [...checked.failures, ...checked.clamped.map(row => ({ path: row.path, rule: 'range', value: row.from, message: row.path + ' 超出卡写的范围（应为 ' + JSON.stringify(row.to) + ' 以内）' }))] }
        } : undefined })
    },
    updatePrompts,
    updateVariables,
    updateMessages,
    createMessages,
    getWorldbook,
    replaceWorldbook,
    patchWorldbook,
    readFullPromptTemplateState,
    saveFullPromptTemplateState,
    saveFullPromptTemplateSettings,
    readGlobalPromptTemplateSettings,
    saveGlobalPromptTemplateSettings,
    saveFullPromptTemplateGlobals,
    saveExtensionSettings,
    saveChatData,
    loadWorldInfo,
    saveWorldInfo,
    claimWork: function (sessionId, runtimeId, ready, initializationError, baseline) { return options.scriptDispatch.claimWithContext ? options.scriptDispatch.claimWithContext(sessionId, runtimeId, ready, initializationError, baseline) : options.scriptDispatch.claim(sessionId, runtimeId, ready, initializationError) },
    transactionContext: settlement.context,
    startWork: function (sessionId, eventId, leaseToken, runtimeId) { return options.scriptDispatch.start(sessionId, eventId, leaseToken, runtimeId) },
    workState: function (sessionId, eventId, leaseToken, runtimeId, keepAlive) { return options.scriptDispatch.workState(sessionId, eventId, leaseToken, runtimeId, keepAlive) },
    heartbeatRuntime: function (sessionId, runtimeId, ready, initializationError) { return { active: options.scriptDispatch.touch(sessionId, runtimeId, ready, initializationError) } },
    completeEvent: function (sessionId, eventId, args, runtimeId, leaseToken, error, diagnostics) { return options.scriptDispatch.complete(sessionId, eventId, args, runtimeId, leaseToken, error, diagnostics) },
    releaseRuntime: function (sessionId, runtimeId) { return options.scriptDispatch.dispose(sessionId, runtimeId) }
  })
}
