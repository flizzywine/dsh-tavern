import { isDeepStrictEqual } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { acknowledgeCommittedWrite } from './commit-recovery.js'
import { assertNativeWorldbook, mergeWorldbookWrite, nativeWorldbookChange, worldbookSourceKey, worldbookWriteIntent, worldbookWriteKey } from './worldbook-write.js'
import { createMvuSettlementTransactions, mutationIsCurrent } from './mvu-settlement-transactions.js'
import { admitMvuWrite } from './mvu-write-gate.js'
import { currentMvuPanelFloor, derivePanelEdit, pendingPanelUpdate, restorePanelSnapshots } from './mvu-panel-derived.js'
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
import { rebindCompatibilitySnapshot } from './compatibility-worldbook-snapshot.js'
import { cardContentDigest } from './play-card-snapshots.js'
import { applyChatPluginData, validateChatPluginRequest, assertPluginJson } from './tavern-chat-plugin-data.js'
import { advanceStoryRevision } from './story-timeline.js'
import {
  appendTavernHelperMessages,
  boundedTavernSwipeId,
  deleteTavernHelperMessages,
  lastTavernHelperVariables,
  normalizeMessageId,
  projectTavernHelperContext,
  projectTavernHelperMessage,
  projectTavernHelperWindow,
  STORY_OPENING_WINDOW,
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

const TEMPLATE_PATCH_CONFLICT = Symbol('template patch conflict')
const TEMPLATE_PATCH_FIELDS = new Set(['variables', 'variables_initialized', 'is_ejs_processed', 'template_display', 'template_rendered'])
const VARIABLE_MSG_IDENTITY_FIELDS = ['id', 'turn', 'greeting', 'text', 'sourceText', 'projectionText', 'swipes', 'source', 'nativeAnchor']

const isPlainObj = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const plainOrEmpty = value => (isPlainObj(value) ? value : {})
const str = value => (typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)))
const chatConflict = message => Object.assign(new Error(message), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
const variableConflict = () => chatConflict('变量写入目标或字段已变化，请重新读取后重试')
const messageConflict = () => chatConflict('消息写入目标或字段已变化，请重新读取后重试')
const isOfficialMvuData = value => isPlainObj(value) && value.stat_data !== undefined && value.schema !== undefined
const worldbookScope = record => (record.localChatId ? 'session' : record.source.kind === 'card' ? 'card' : 'worldbook')
const compatibilityWorldbookPrefix = 'worldbooks/st-world-info-'
const worldInfoIdentityDigest = value => createHash('sha256').update(value).digest('hex').slice(0, 24)
const compatibilityWorldbookOwner = cardPath => compatibilityWorldbookPrefix + worldInfoIdentityDigest(cardPath) + '-'
const remapPathIndex = (changes, root, mapIndex) =>
  changes.map(c => (c.path[0] === root ? { ...c, path: [root, mapIndex(c.path[1]), ...c.path.slice(2)] } : c))

function sameChatScope(latest, chat) {
  return latest.id === chat.id && latest.sessionId === chat.sessionId && latest.cardPath === chat.cardPath
    && latest.cardContextRevision === chat.cardContextRevision && latest.mode === chat.mode
    && latest.timeline?.branchId === chat.timeline?.branchId
    && mutationIsCurrent(latest, chat.tavernHelperLifecycleRevision ?? 0)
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
  return [
    'id', 'sessionId', '_storageRevision', 'tavernHelperLifecycleRevision', 'mode', 'cardPath', 'cardContextRevision', 'mvu', 'timeline.branchId',
    ...(type === 'chat' ? ['variables', 'macroState'] : type === 'script' ? ['tavernHelperScriptVariables'] : [])
  ]
}

const windowedVariableMutationFields = ['cardDefinitionSnapshot', 'card', 'extensions', 'regexOverrides']
const variableWindowFields = [
  'id', 'sessionId', 'cardPath', '_storageRevision', 'tavernHelperLifecycleRevision', 'tavernScriptPrompts',
  'tavernPluginMetadata', 'mvu.enabled', 'mvu.owner', 'variables', 'tavernHelperScriptVariables',
  'macroState.userName', 'chatWorldbook',
  ...['cardDefinitionSnapshot', 'cardDefinitionSnapshot.data', 'cardDefinitionSnapshot.raw.data',
    'cardDefinitionSnapshot.raw', 'card.data', 'card'].map(path => path + '.extensions.xiaobaix-tasks'),
  'extensions.xiaobaix-tasks'
]

function variableChanges(target, before, current) {
  const prefix = target.type === 'message' ? ['messages', target.messageId] : []
  const fields = target.type === 'script' ? ['tavernHelperScriptVariables'] : target.type === 'chat' ? ['variables', 'macroState'] : ['variables']
  return fields.flatMap(field => diffJson(before[field], current[field]).map(c => ({ ...c, path: [...prefix, field, ...c.path] })))
}

function sameVariableMessage(before, current, index) {
  if (!before || !current || before.role !== current.role || (before.swipeId ?? 0) !== (current.swipeId ?? 0)) return false
  const requestId = str(before.source?.rpcId).trim()
  if (before.role === 'user' && before.placeholder === true && requestId
    && requestId === current.source?.rpcId && before.sourceText === current.sourceText) {
    return !before.messageUid || before.messageUid === current.messageUid
  }
  return sameChatMessageIdentity(before, current, index)
    && VARIABLE_MSG_IDENTITY_FIELDS.every(field => isDeepStrictEqual(before[field], current[field]))
}

// Official MVU's first opening-state build absorbs openingStartVariables once.
function layOpeningStartValues(chat, updated) {
  const values = chat.mvu?.openingStartVariables
  if (!values) return false
  const floor = updated.type === 'message' ? chat.messages?.[updated.messageId] : null
  if (floor) {
    const index = floor.swipeId || 0
    if (!Array.isArray(floor.variables) || !isOfficialMvuData(floor.variables[index])) return false
    floor.variables[index] = applyOpeningVariables(floor.variables[index], values)
  } else if (updated.type === 'chat' && isOfficialMvuData(chat.variables)) {
    chat.variables = applyOpeningVariables(chat.variables, values)
  } else return false
  delete chat.mvu.openingStartVariables
  return true
}

/**
 * Translate the Tavern-shaped host API exposed to card scripts into mutations
 * of dsh-tavern's authoritative chat and worldbook state.
 */
export function createTavernScriptHostAdapter(options = {}) {
  for (const name of ['resolveChat', 'writeChat', 'readCard', 'worldBooks', 'scriptDispatch']) {
    if (!options[name]) throw new Error('Tavern Script Host Adapter 缺少依赖: ' + name)
  }

  const syncTemplateState = createFullPromptTemplateSync()
  const templateCharacters = createJsonValueProjectionCache({ capacity: mobileScaled(2, 1), maxBytes: mobileScaled(4, 2) * 1024 * 1024 })
  const mutationTails = new Map()
  const messageCreations = new Map()
  const writtenWorldbooks = new Map()
  // Named compatibility books imported/created in this host runtime are
  // addressable through SillyTavern's loadWorldInfo/saveWorldInfo without
  // treating every arbitrary library path as a compatible target.
  const compatNamedWorldbooks = new Map()

  const settlement = createMvuSettlementTransactions({
    resolveChat, resolveSettlementBase: options.resolveSettlementBase,
    resolveChatSlice: options.resolveChatSlice, resolveChangedChatSlice: options.resolveChangedChatSlice,
    scriptDispatch: options.scriptDispatch, diagnostics: options.diagnostics, context,
    issueHistory: options.issueHelperHistoryAccess,
    readGlobalVariables: () => options.globalVariables.read()
  })
  const { ensureRows, fullContext, mutationChat, result: transactionResult } = settlement
  const replyProjection = async chat => ({ regexScripts: options.replyRegexScripts ? await options.replyRegexScripts(chat) : [] })
  const canPatchChat = (chat, sessionId) =>
    Boolean(options.patchChat && Number.isSafeInteger(chat._storageRevision) && chat._storageRevision > 0 && !settlement.has(str(sessionId)))
  const recordSave = (sessionId, summary, work) =>
    observeResourceSave(summary, work, s => options.recordResourceSave?.(sessionId, s))
  const patchMetadata = (source, sessionId, eventId, makeConflict) => ({
    source,
    returnProjection: ['id', '_storageRevision', 'updatedAt'],
    assertCurrent() {
      settlement.assertEvent(sessionId, eventId)
      if (settlement.has(str(sessionId))) throw makeConflict()
    }
  })

  async function assertScriptEnabled(chat) {
    if (typeof options.isPlayChat === 'function' && !options.isPlayChat(chat)) throw new Error('当前会话没有绑定游玩对话')
    if (chat?.mvu?.enabled === true) return
    if (typeof options.hasScripts !== 'function' || !await options.hasScripts(chat)) throw new Error('当前人物卡没有启用脚本运行时')
  }

  function assertTemplateChat(chat) {
    if (!chat || !['story', 'script'].includes(chat.mode) || (typeof options.isPlayChat === 'function' && !options.isPlayChat(chat))) {
      throw new Error('当前会话没有绑定游玩对话')
    }
  }

  function assertTemplateUnlocked(sessionId) {
    if (settlement.has(str(sessionId))) throw new Error('MVU 结算进行中，模板存档不能覆盖结算事务')
  }

  const staleMutation = async chat => ({ updated: false, stale: true, context: await fullContext(chat) })

  async function resolveChat(sessionId) {
    const chat = await options.resolveChat(str(sessionId))
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    return chat
  }

  async function resourcePermissionChat(sessionId) {
    return (await options.resolveChatSlice?.(str(sessionId), [], 'settlement'))?.chat || await resolveChat(sessionId)
  }

  async function serializeMutation(scope, work) {
    const key = str(scope)
    const previous = mutationTails.get(key) || Promise.resolve()
    const current = previous.catch(() => {}).then(work)
    mutationTails.set(key, current)
    try { return await current }
    finally { if (mutationTails.get(key) === current) mutationTails.delete(key) }
  }

  async function withConflictFallback(sessionId, expectedLifecycleRevision, work, stale = staleMutation, readCurrent = options.resolveChat) {
    try { return { ok: true, value: await work() } }
    catch (error) {
      if (error?.code === 'DSH_TAVERN_CHAT_CONFLICT') {
        const latest = await readCurrent(str(sessionId))
        if (latest !== undefined && !mutationIsCurrent(latest, expectedLifecycleRevision)) {
          return { ok: false, stale: await stale(latest) }
        }
      }
      throw error
    }
  }

  async function updatePrompts(sessionId, operation, expectedLifecycleRevision, eventId) {
    return serializeMutation('chat:' + sessionId, async () => {
      const chat = await mutationChat(sessionId, eventId)
      await assertScriptEnabled(chat)
      if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
      if (!mutateScriptPrompts(chat, operation)) {
        if (settlement.has(str(sessionId))) return { updated: false, transactional: true }
        return { updated: false, context: await fullContext(chat) }
      }
      const transactional = await transactionResult(sessionId, { type: 'prompts' }, false, eventId)
      if (transactional !== null) return transactional
      const written = await withConflictFallback(sessionId, expectedLifecycleRevision, async () => {
        const saved = options.patchChat && Number.isSafeInteger(chat._storageRevision) && chat._storageRevision > 0
          ? await options.patchChat(chat.id, chat._storageRevision, [
            { op: 'set', path: ['tavernScriptPrompts'], value: chat.tavernScriptPrompts }
          ], { source: 'tavern-helper.prompts', returnProjection: ['id', '_storageRevision', 'updatedAt'] })
          : null
        if (!saved) await options.writeChat(chat, { source: 'tavern-helper.prompts' })
        else { chat._storageRevision = saved._storageRevision; chat.updatedAt = saved.updatedAt }
        return chat
      })
      if (!written.ok) return written.stale
      return { updated: true, context: await fullContext(chat) }
    })
  }

  async function updateVariables(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, source = 'script', panelEdit) {
    const admitted = { panelEdit: source === 'panel' ? panelEdit : undefined }
    const result = await serializeMutation('chat:' + sessionId, () =>
      updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, !admitted.panelEdit, source, admitted)
    )
    if (admitted.panelEdit) return result
    return admitted.clamped?.length && result?.updated ? { ...result, variables: admitted.variables, clamped: admitted.clamped } : result
  }

  async function variableMutationSlice(sessionId, option, expectedLifecycleRevision, eventId, baseline) {
    settlement.assertEvent(sessionId, eventId)
    if (!baseline || !options.patchChat || !options.resolveChatSlice || settlement.has(str(sessionId))
      || !['message', 'chat', 'script'].includes(option?.type)) return null
    const windowed = baseline.historyWindowVersion === 1 && options.resolveVariableWindow
    const fields = variableMutationFields(option.type).concat(windowed || baseline.displayFrameVersion === 1 ? windowedVariableMutationFields : [])
    let selected = await options.resolveChatSlice(str(sessionId), [], fields)
    const matches = value => value?.denseMessages && (windowed || (value.chat.id === baseline.chatId
      && (baseline.displayFrameVersion === 1 || value.chat._storageRevision === baseline.stateRevision)
      && (value.chat.tavernHelperLifecycleRevision || 0) === baseline.lifecycleRevision
      && mutationIsCurrent(value.chat, expectedLifecycleRevision) && value.chat.mvu?.enabled === true))
    if (!matches(selected)) return null
    if (windowed && (!mutationIsCurrent(selected.chat, expectedLifecycleRevision) || selected.chat.id !== baseline.chatId)) {
      return { chat: selected.chat }
    }
    let messageId
    if (option.type === 'message') {
      const raw = option.message_id === undefined || option.message_id === null || option.message_id === 'latest' ? -1 : Number(option.message_id)
      messageId = raw < 0 ? selected.messageCount + raw : raw
      if (!Number.isInteger(messageId) || messageId < 0 || messageId >= selected.messageCount) return null
      const { messageCount, chat: header } = selected
      selected = await options.resolveChatSlice(str(sessionId), [messageId], fields)
      if (!matches(selected) || selected.messageCount !== messageCount || !selected.chat.messages?.[0]
        || !sameChatScope(selected.chat, header) || selected.chat._storageRevision !== header._storageRevision) return null
    }
    if (settlement.has(str(sessionId))) return null
    selected.chat.messages = createScopedMessages(selected.messageCount, messageId === undefined ? [] : [[messageId, selected.chat.messages[0]]])
    return { chat: selected.chat, messageId }
  }

  async function updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, allowSlice = true, source = 'script', admitted = {}) {
    const issueHistory = contextBaseline?.historyWindowVersion === 1 ? options.issueHelperHistoryAccess : undefined
    const displayFrame = contextBaseline?.displayFrameVersion === 1
    const matchesScope = chat => mutationIsCurrent(chat, expectedLifecycleRevision)
      && (!(issueHistory || displayFrame) || contextBaseline.chatId === chat.id)
      && (!displayFrame || contextBaseline.lifecycleRevision === (chat.tavernHelperLifecycleRevision || 0))
    const variableContext = async current => {
      if (issueHistory && !displayFrame && !settlement.has(str(sessionId))) {
        const window = await options.resolveVariableWindow?.(str(sessionId), STORY_OPENING_WINDOW, variableWindowFields)
        if (window) {
          const { chat, from, to, messageCount, revision } = window
          const historyWindow = { onDemand: true, from, to, messageCount, revision }
          const helper = { ...projectTavernHelperContext(chat), ...characterResources(chat) }
          if (chat.macroState?.userName) helper.playerName = chat.macroState.userName
          return { contextWindow: { historyWindow, tavernHelper: projectTavernHelperWindow(helper, historyWindow, issueHistory) } }
        }
        // An unsupported or replaced save must be reloaded before using old floors.
        if (!current || scoped || resourceHeader) current = await resolveChat(sessionId)
      }
      // The display protocol can apply a single delta, or a complete compatible
      // snapshot when a write starts from a different storage revision.
      if (displayFrame && scoped && current) current = await resolveChat(sessionId)
      const context = await fullContext(current ?? await resolveChat(sessionId))
      if (displayFrame && issueHistory) {
        context.historyAccess = issueHistory({ chatId: context.chatId, revision: context.stateRevision, messageCount: context.messages.length })
      }
      return { context }
    }
    const stale = async current => ({ updated: false, stale: true, ...(displayFrame ? {} : await variableContext(current)) })
    const scoped = allowSlice ? await variableMutationSlice(sessionId, option, expectedLifecycleRevision, eventId, contextBaseline) : null
    let resourceHeader
    if (['global', 'character'].includes(option?.type) && !settlement.has(str(sessionId))) {
      settlement.assertEvent(sessionId, eventId)
      resourceHeader = await options.resolveChatSlice?.(str(sessionId), [], 'settlement')
    }
    const chat = scoped?.chat || resourceHeader?.chat || await mutationChat(sessionId, eventId)
    await assertScriptEnabled(chat)
    const panelFloor = admitted.panelEdit && currentMvuPanelFloor(chat)
    if (admitted.panelEdit) {
      const panel = admitted.panelEdit
      if (settlement.has(str(sessionId)) || option.localMutation !== undefined || chat.id !== panel.chatId ||
        (panel.revision !== undefined && chat._storageRevision !== panel.revision) ||
        !panelFloor || panelFloor.messageId !== option.message_id || panelFloor.swipeId !== option.swipe_id ||
        panelFloor.turn !== panel.afterTurn) {
        return { updated: false, stale: true }
      }
      // Header reads have no floors. Restore both snapshots from the same authoritative swipe.
      const stat_data = restorePanelSnapshots(panel, panelFloor.statData, variables.stat_data)
      if (!isDeepStrictEqual(panelFloor.statData, panel.before)) return { updated: false, stale: true }
      variables = { ...panelFloor.variables, stat_data }
    }
    if (scoped && settlement.has(str(sessionId))) {
      return updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, false, source, admitted)
    }
    if (!matchesScope(chat)) {
      return stale(resourceHeader && !issueHistory ? await resolveChat(sessionId) : chat)
    }
    if (option?.type === 'global') {
      if (typeof options.globalVariables?.save !== 'function') throw new Error('全局变量存储未连接')
      const transactional = await settlement.updateGlobals(sessionId, variables)
      if (transactional) return transactional
      const saved = await options.globalVariables.save(plainOrEmpty(variables))
      return { updated: true, target: { type: 'global' }, globalVariables: structuredClone(saved) }
    }
    if (option?.type === 'character') {
      if (typeof options.characterVariables?.save !== 'function') throw new Error('人物卡变量存储未连接')
      if (settlement.has(str(sessionId))) throw new Error('MVU 结算事务不能修改跨对话的人物卡变量')
      const saved = await serializeMutation('card-variables:' + str(chat.cardPath), () =>
        options.characterVariables.save(chat.cardPath, plainOrEmpty(variables), str(sessionId))
      )
      return { updated: true, target: { type: 'character' }, characterVariables: structuredClone(saved) }
    }
    const canPatch = canPatchChat(chat, sessionId)
    const baseRevision = chat._storageRevision
    const olderFrame = displayFrame && option?.type === 'message' && contextBaseline.stateRevision !== baseRevision
    let messageId
    if (canPatch && option?.type === 'message') {
      try { messageId = scoped?.messageId ?? normalizeMessageId(chat.messages ?? [], option.message_id) }
      catch (error) {
        if (olderFrame) return stale(chat)
        throw error
      }
    }
    const row = messageId === undefined ? null : chat.messages[messageId]
    if (olderFrame) {
      // The replacement contains a whole snapshot. Only apply it to an unchanged target swipe.
      const revision = contextBaseline.stateRevision
      if (!Number.isSafeInteger(revision) || revision < 0 || revision >= baseRevision || !row) return stale(chat)
      const slice = await options.resolveChatSliceAt?.(str(sessionId), revision, [messageId], variableMutationFields('message'))
      const original = slice?.denseMessages ? slice.chat : await options.readChatRevision?.(chat.id, revision).catch(error => {
        if (error?.code !== 'DSH_TAVERN_REVISION_NOT_FOUND') throw error
      })
      const prior = original?.messages[slice?.denseMessages ? 0 : messageId]
      const priorCount = slice?.denseMessages ? slice.messageCount : original?.messages.length
      const swipe = Object.hasOwn(option, 'swipe_id') ? Math.max(0, Number(option.swipe_id) || 0)
        : boundedTavernSwipeId(row.swipeId, row.swipes?.length || 0, row.variables?.length || 0)
      const relative = option.message_id == null || option.message_id === 'latest' || Number(option.message_id) < 0
      if (!original || original._storageRevision !== revision || !sameChatScope(original, chat)
        || (relative && priorCount !== chat.messages.length) || !sameVariableMessage(prior, row, messageId)
        || !isDeepStrictEqual(prior.variables?.[swipe], row.variables?.[swipe])) return stale(chat)
    }
    const before = !canPatch ? null : row
      ? { ...row, variables: Array.isArray(row.variables) ? row.variables.slice() : row.variables }
      : { variables: chat.variables, macroState: chat.macroState, tavernHelperScriptVariables: chat.tavernHelperScriptVariables && { ...chat.tavernHelperScriptVariables } }
    const compact = canPatch && contextBaseline?.chatId === chat.id
      && contextBaseline.stateRevision === baseRevision
      && contextBaseline.lifecycleRevision === (chat.tavernHelperLifecycleRevision || 0)
      && (scoped || (chat.messages || []).every(m => m && typeof m === 'object'))
    if (!option?.type || option.type === 'message') await settlement.touchMessage(sessionId, option?.message_id, eventId)
    if (canPatch && settlement.has(str(sessionId))) {
      return updateVariablesNow(sessionId, option, variables, expectedLifecycleRevision, eventId, contextBaseline, false, source, admitted)
    }
    if (!settlement.has(str(sessionId))) {
      variables = await admitHostVariables(chat, option, variables, source, undefined, admitted)
      admitted.variables = variables
    }
    const updated = replaceTavernHelperVariables(chat, { option, variables })
    const startApplied = layOpeningStartValues(chat, updated)
    // Commit the pending prompt in the same revision as its floor, before another editor can save.
    const previousUpdate = chat.variableUpdate
    if (admitted.panelEdit) {
      variables = variablesBefore(chat, option)
      const next = pendingPanelUpdate(previousUpdate, panelFloor, admitted.panelEdit, variables.stat_data)
      if (next) chat.variableUpdate = next
      else delete chat.variableUpdate
    }
    const beforeOpening = chat.mvu?.openingInitialization
    const initializedChat = updated.type === 'chat' && !chat.messages?.length
      && chat.mvu?.owner === 'official' && isOfficialMvuData(chat.variables)
      && beforeOpening?.status !== 'complete'
    if (initializedChat) chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: Date.now() }
    const transactional = await transactionResult(sessionId, updated, false, eventId)
    if (transactional !== null) return transactional
    const outcome = await withConflictFallback(sessionId, expectedLifecycleRevision, async () => {
      if (!canPatch) { await options.writeChat(chat, { source: 'tavern-helper.variables' }); return null }
      const changes = variableChanges(updated, before, row ?? chat)
      if (admitted.panelEdit && !isDeepStrictEqual(previousUpdate, chat.variableUpdate)) {
        changes.push(chat.variableUpdate ? { op: 'set', path: ['variableUpdate'], value: chat.variableUpdate }
          : { op: 'delete', path: ['variableUpdate'] })
      }
      const openingChange = initializedChat ? [{ op: 'set', path: ['mvu', 'openingInitialization'], value: chat.mvu.openingInitialization }] : []
      const startChange = startApplied ? [{ op: 'delete', path: ['mvu', 'openingStartVariables'] }] : []
      const metadata = patchMetadata('tavern-helper.variables', sessionId, eventId, variableConflict)
      const receipt = await commitChatFields(options.patchChat, chat.id, metadata, async attempt => {
        if (attempt === 0) return { revision: baseRevision, changes: changes.concat(openingChange, startChange) }
        metadata.assertCurrent()
        // A concurrent edit may have changed a read-only dependency of a panel calculation.
        if (admitted.panelEdit) throw variableConflict()
        const selected = await options.resolveChatSlice?.(str(sessionId), messageId === undefined ? [] : [messageId], variableMutationFields(updated.type))
        const latest = selected?.denseMessages ? selected.chat : await resolveChat(sessionId)
        if (!sameChatScope(latest, chat)) throw variableConflict()
        const target = messageId === undefined ? latest : latest.messages[selected?.denseMessages ? 0 : messageId]
        if (messageId !== undefined && !sameVariableMessage(before, target, messageId)) throw variableConflict()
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
      if (receipt.rebased) return { updated: true, target: updated, ...await variableContext() }
      const { messages: _messages, ...header } = receipt.saved
      Object.assign(chat, header)
      if (row) row.variables = JSON.parse(JSON.stringify(row.variables))
      return null
    }, stale, issueHistory || displayFrame ? async id =>
      (await options.resolveChatSlice?.(id, [], variableMutationFields(option?.type)))?.chat ?? await options.resolveChat(id) : undefined)
    if (!outcome.ok) return outcome.stale
    if (outcome.value) return outcome.value
    if (admitted.panelEdit) return { updated: true, variables, clamped: admitted.clamped || [] }
    if (compact) {
      const historyAccess = issueHistory?.({ chatId: chat.id, revision: chat._storageRevision, messageCount: chat.messages?.length || 0 })
      const changes = updated.type === 'message'
        ? { messageId: updated.messageId, message: { ...projectTavernHelperContext({ messages: [chat.messages[updated.messageId]] }).messages[0], message_id: updated.messageId } }
        : updated.type === 'chat' ? { chatVariables: structuredClone(chat.variables || {}) }
          : { scriptVariables: structuredClone(chat.tavernHelperScriptVariables || {}) }
      return {
        updated: true, target: updated,
        contextDelta: { version: 1, chatId: chat.id, lifecycleRevision: chat.tavernHelperLifecycleRevision || 0,
          baseRevision, stateRevision: chat._storageRevision, ...(historyAccess ? { historyAccess } : {}), ...changes }
      }
    }
    return { updated: true, target: updated, ...await variableContext(chat) }
  }

  function variablesBefore(chat, option) {
    if (option?.type === 'chat') return option.localMutation === undefined ? chat.variables : undefined
    if (option?.type && option.type !== 'message') return undefined
    const messages = chat.messages ?? []
    const message = messages[normalizeMessageId(messages, option?.message_id)]
    const swipe = Object.hasOwn(option || {}, 'swipe_id') ? Math.max(0, Number(option.swipe_id) || 0) : Math.max(0, Number(message?.swipeId) || 0)
    return Array.isArray(message?.variables) ? message.variables[swipe] : undefined
  }

  async function admitHostVariables(chat, option, variables, source, before = variablesBefore(chat, option), admitted = {}) {
    if (!variables?.stat_data || (option?.type && !['message', 'chat'].includes(option.type)) || option?.localMutation !== undefined) return variables
    const gate = await options.variableGate?.(chat)
    if (!gate && !admitted.panelEdit?.nodes.length) return variables
    const from = source === 'script' && (chat.messages?.length ?? 0) <= 1 ? 'opening' : source
    try {
      let checked = admitMvuWrite(gate, { source: from, before, after: variables })
      if (admitted.panelEdit?.nodes.length) checked = derivePanelEdit(admitted.panelEdit.nodes, gate, before, checked)
      if (checked.clamped.length) {
        admitted.clamped = [...(admitted.clamped || []), ...checked.clamped]
        await options.diagnostics?.record(chat.sessionId, { stage: 'variable-write-clamped', source: from, clamped: checked.clamped })
      }
      return checked.variables
    } catch (error) {
      if (error?.code === 'DSH_MVU_WRITE_REJECTED') {
        await options.diagnostics?.record(chat.sessionId, { stage: 'variable-write-rejected', source: from, failures: error.failures })
        if (admitted.panelEdit?.visibility) throw new Error('变量未保存，请检查卡片的取值范围。')
      }
      throw error
    }
  }

  async function updateMessages(sessionId, messages, expectedLifecycleRevision, eventId) {
    return serializeMutation('chat:' + sessionId, () =>
      updateMessagesNow(sessionId, messages, expectedLifecycleRevision, eventId)
    )
  }

  async function updateMessagesNow(sessionId, messages, expectedLifecycleRevision, eventId) {
    const chat = await mutationChat(sessionId, eventId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    let patches = await settlement.prepareMessages(sessionId, messages, eventId)
    if (!settlement.has(str(sessionId)) && Array.isArray(patches)) {
      patches = await Promise.all(patches.map(async patch => {
        if (!patch || typeof patch !== 'object') return patch
        const messageId = normalizeMessageId(chat.messages || [], patch.message_id)
        const row = chat.messages?.[messageId]
        const next = { ...patch }
        if (Object.hasOwn(patch, 'data')) {
          next.data = await admitHostVariables(chat, { type: 'message', message_id: messageId, ...(Object.hasOwn(patch, 'swipe_id') ? { swipe_id: patch.swipe_id } : {}) }, patch.data, 'script')
        }
        if (Array.isArray(patch.swipes_data)) {
          next.swipes_data = await Promise.all(patch.swipes_data.map((value, i) => admitHostVariables(chat, { type: 'message' }, value, 'script', Array.isArray(row?.variables) ? row.variables[i] : undefined)))
        }
        return next
      }))
    }
    const patchable = canPatchChat(chat, sessionId)
    const rows = new Map()
    for (const patch of Array.isArray(patches) ? patches : []) {
      if (!patch || typeof patch !== 'object') continue
      const index = normalizeMessageId(chat.messages || [], patch.message_id)
      if (!rows.has(index)) rows.set(index, structuredClone(chat.messages[index]))
    }
    const before = { rows, header: patchable ? structuredClone({ macroState: chat.macroState, mvu: chat.mvu }) : null }
    const updated = replaceTavernHelperMessages(chat, patches, await replyProjection(chat))
    for (const { messageId } of updated) if (layOpeningStartValues(chat, { type: 'message', messageId })) break
    if (!settlement.isVariableEdit(sessionId) && chat.mvu?.owner === 'official') {
      const snapshots = Array.isArray(chat.messages?.[0]?.variables) ? chat.messages[0].variables : []
      if (snapshots.length > 0 && snapshots.every(isOfficialMvuData)) {
        chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: Date.now() }
      }
    }
    const transactional = await transactionResult(sessionId, updated, true, eventId)
    if (transactional !== null) return transactional
    if (!patchable && [...rows].some(([index, original]) => !sameChatMessageStory(original, chat.messages[index]))) advanceStoryRevision(chat.timeline)
    const outcome = await withConflictFallback(sessionId, expectedLifecycleRevision, () =>
      patchable ? saveHelperMessageChanges(sessionId, chat, before, eventId) : options.writeChat(chat, { source: 'tavern-helper.messages' })
    )
    if (!outcome.ok) return outcome.stale
    return { updated: true, targets: updated, context: await fullContext(outcome.value || chat) }
  }

  async function saveHelperMessageChanges(sessionId, chat, before, eventId) {
    const advance = (base, pending) => {
      if (!pending.some(({ path }) => path[0] === 'messages' && ['text', 'sourceText', 'swipes', 'swipeId'].includes(path[2]))) return pending
      const timeline = { ...base.timeline }
      advanceStoryRevision(timeline)
      return pending.concat(diffJson(base.timeline || {}, timeline).map(change => ({ ...change, path: ['timeline', ...change.path] })))
    }
    const changes = helperMessageChanges(before, chat)
    const resetCaptures = [...before.rows]
      .filter(([i, original]) => !sameChatMessageStory(original, chat.messages[i]) || (original.displayRuntime !== undefined && chat.messages[i].displayRuntime === undefined))
      .map(([i]) => i)
    const metadata = patchMetadata('tavern-helper.messages', sessionId, eventId, messageConflict)
    const captureDeletes = rowAt => resetCaptures
      .filter(i => { const row = rowAt(i); return row.displayRuntime !== undefined && sameChatMessageStory(before.rows.get(i), row) })
      .map(i => ({ op: 'delete', path: ['messages', i, 'displayRuntime'] }))
    const receipt = await commitChatFields(options.patchChat, chat.id, metadata, async attempt => {
      if (attempt === 0) return { revision: chat._storageRevision, changes: advance(chat, changes).concat(captureDeletes(i => before.rows.get(i))) }
      const latest = await resolveChat(sessionId)
      metadata.assertCurrent()
      if (!sameChatScope(latest, chat)) throw messageConflict()
      for (const [i, original] of before.rows) {
        const current = latest.messages[i]
        if (!sameChatMessageIdentity(original, current, i) || (!sameChatMessageStory(original, current) && !sameChatMessageStory(chat.messages[i], current))) {
          throw messageConflict()
        }
      }
      const pending = rebaseChatChanges(changes, helperMessageChanges(before, latest))
      if (!pending) throw messageConflict()
      return { revision: latest._storageRevision, changes: advance(latest, pending).concat(captureDeletes(i => latest.messages[i])) }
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
    const outcome = await withConflictFallback(sessionId, lifecycle, async () => ({ saved: await options.writeChat(next, metadata) || next, targets }))
    return outcome.ok ? outcome.value : outcome.stale
  }

  async function createMessages(sessionId, messages, option, expectedLifecycleRevision, eventId, completion = {}) {
    assertCanCreateMessages(sessionId, eventId)
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    const operationId = str(completion.operationId)
    const key = operationId && operationId.length <= 128 ? JSON.stringify([sessionId, chat.id, chat.tavernHelperLifecycleRevision ?? 0, operationId]) : ''
    const attempt = (key && messageCreations.get(key)) || { nextEvent: 0 }
    if (attempt.pending) return await attempt.pending
    if (key) messageCreations.set(key, attempt)
    attempt.pending = (async () => {
      let saved = chat, result
      try {
        await serializeMutation('chat:' + sessionId, async () => {
          if (!attempt.targets) {
            const appended = await saveCreatedMessages(chat, sessionId, messages, option, eventId)
            if (appended.stale) { result = appended; return }
            saved = appended.saved
            attempt.targets = appended.targets
            attempt.userMessageIds = attempt.targets.map(t => t.messageId).filter(id => saved.messages[id]?.tavernRole === 'user')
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
            const event = await dispatchEvent({ sessionId, name: 'MESSAGE_SENT', args: [result.userMessageIds[attempt.nextEvent]], chat: saved })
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
      if (messageCreations.size > 256) {
        for (const [id, receipt] of messageCreations) {
          if (!receipt.pending) messageCreations.delete(id)
          if (messageCreations.size <= 256) break
        }
      }
    }
  }

  async function deleteMessages(sessionId, messageIds, expectedLifecycleRevision, eventId) {
    assertCanCreateMessages(sessionId, eventId)
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    let saved = chat, deleted = [], staleResult = null
    await serializeMutation('chat:' + sessionId, async () => {
      const assertCurrent = () => assertCanCreateMessages(sessionId, eventId)
      const lifecycle = chat.tavernHelperLifecycleRevision ?? 0
      const metadata = { source: 'tavern-helper.messages.delete', assertCurrent }
      if (options.updateChat) {
        let outcome = null
        const updated = await options.updateChat(chat.id, current => {
          assertCurrent()
          if (current.sessionId !== chat.sessionId) throw new Error('聊天绑定已变化，消息未删除')
          if (!mutationIsCurrent(current, lifecycle) || current.timeline?.branchId !== chat.timeline?.branchId) return
          outcome = deleteTavernHelperMessages(current, messageIds)
          if (outcome.worldSelection) metadata.worldSelection = outcome.worldSelection
          return outcome.deleted.length ? current : undefined
        }, metadata)
        if (!updated) throw new Error('聊天已不存在，消息未删除')
        if (!outcome) { staleResult = staleMutation(updated); return }
        saved = updated
        deleted = outcome.deleted
        return
      }
      assertCurrent()
      const next = { ...chat, messages: [...(chat.messages || [])] }
      const outcome = deleteTavernHelperMessages(next, messageIds)
      if (outcome.worldSelection) metadata.worldSelection = outcome.worldSelection
      if (!outcome.deleted.length) { saved = chat; deleted = []; return }
      const written = await withConflictFallback(sessionId, lifecycle, async () => await options.writeChat(next, metadata) || next)
      if (!written.ok) { staleResult = written.stale; return }
      saved = written.value
      deleted = outcome.deleted
    })
    if (staleResult) return staleResult
    return { updated: deleted.length > 0, deleted, context: await fullContext(saved) }
  }

  function scriptWorldbookVersion(record) {
    const { entries } = projectTavernHelperWorldbook({ entries: record.view.entries.filter(e => !e.plugin) })
    return tavernHelperWorldbookVersion(entries, [worldbookWriteKey(record), record.generation])
  }

  async function worldbookRecord(sessionId, requestedName, { template = false, suppliedChat, readOnly = false, allowNamedAuxiliary = false } = {}) {
    const transaction = settlement.worldbookDraft(sessionId)
    const draft = transaction?.draft
    const selected = readOnly && !suppliedChat && !draft && await options.resolveChatSlice?.(sessionId, [], 'settlement')
    const chat = suppliedChat || draft || selected?.chat || await resolveChat(sessionId)
    if (template) assertTemplateChat(chat); else await assertScriptEnabled(chat)
    const name = str(requestedName).trim()
    const named = !template && name && name !== "current" && await namedCompatibilityWorldbook(chat, name)
    if (named) return { chat, record: named, transaction, sessionId, named: true }
    const card = await options.readCard(chat)
    const record = await options.worldBooks.bound(chat.cardPath, card, chat)
    if (record === null) throw Object.assign(new Error('当前人物卡没有绑定世界书'), { code: 'WORLDBOOK_NOT_BOUND' })
    if (name !== '' && name !== 'current' && name !== str(record.view.displayName)) {
      // The merged name still selects the full book. A named auxiliary
      // has its own version and must bypass the merged write cache.
      if (allowNamedAuxiliary && !template && !chat.chatWorldbookSource && chat.openingWorldbookSnapshot?.version !== 1 && options.worldBooks.get) {
        const { binding } = await currentWorldbookBinding(chat, card)
        const source = binding?.kind === 'multiple' ? uniqueBoundWorldbookSource(binding, name) : undefined
        if (source?.kind === 'standalone' || source?.kind === 'card') {
          const auxiliary = await options.worldBooks.get(source, { includeGeneration: true })
          return { chat, record: auxiliary, transaction, sessionId, named: true }
        }
      }
      throw Object.assign(new Error('当前兼容层只能访问人物卡绑定的世界书: ' + name), { code: 'WORLDBOOK_NOT_BOUND' })
    }
    const written = transaction ? undefined : writtenWorldbooks.get(str(sessionId))
    if (written !== undefined) {
      if (written.key === worldbookWriteKey(record) && written.version === scriptWorldbookVersion(record)) {
        return { chat, record: written.record, transaction, sessionId }
      }
      writtenWorldbooks.delete(str(sessionId))
    }
    return { chat, record, transaction, sessionId }
  }

  async function mutateBoundWorldbook(sessionId, resolve, prepare, afterNamedWrite) {
    const initial = await resolve()
    const key = worldbookWriteKey(initial.record)
    const pinned = isPinnedWorldbook(initial)
    return serializeMutation(key, async () => {
      let resolved, change
      async function prepareLatest(current) {
        resolved = await resolve()
        if (worldbookWriteKey(resolved.record) !== key || !sameChatScope(resolved.chat, initial.chat)
          || resolved.record.generation !== initial.record.generation || isPinnedWorldbook(resolved) !== pinned) {
          throw new Error('世界书绑定已变化，请重新读取后重试')
        }
        if (pinned && scriptWorldbookVersion(current) !== scriptWorldbookVersion(resolved.record)) {
          throw new Error('人物卡的世界书已在别处修改，本局还在用旧版：请先在本局更新人物卡再试')
        }
        change = await prepare(resolved, current ?? resolved.record)
        if (change?.document === undefined) return
        if (resolved.transaction && !resolved.record.localChatId) throw new Error('MVU 结算事务不能修改跨存储的世界书')
        return change
      }

      const updated = await recordSave(sessionId, () => change?.summary, async () => {
        if (initial.record.localChatId) {
          const local = await prepareLatest()
          return local ? await saveLocalWorldbook(resolved, local.document) : resolved.record
        }
        const afterWrite = pinned ? characterBook => syncPinnedWorldbook(resolved, characterBook)
          : afterNamedWrite && initial.record.source.kind === 'standalone' && !initial.full
            ? document => afterNamedWrite(resolved, document) : undefined
        return await options.worldBooks.mutate(initial.record.source, prepareLatest, { afterWrite })
      })
      return { resolved, updated, changed: change?.document !== undefined }
    })
  }

  async function getWorldbook(sessionId, name, template = false, knownVersion) {
    const resolved = await worldbookRecord(sessionId, name, { template, readOnly: true, allowNamedAuxiliary: true })
    const version = scriptWorldbookVersion(resolved.record)
    const worldbook = projectTavernHelperWorldbook(resolved.record.view)
    if (knownVersion !== undefined && knownVersion === version) return { worldbook: { name: worldbook.name, version, unchanged: true }, ...(resolved.named ? { named: true } : {}) }
    return { worldbook: { ...worldbook, version }, ...(resolved.named ? { named: true } : {}) }
  }

  async function writeWorldbook(sessionId, name, template, requestedFrom) {
    let before
    const { resolved, updated, changed } = await mutateBoundWorldbook(sessionId, () => worldbookRecord(sessionId, name, { template, allowNamedAuxiliary: true }), (latest, current) => {
      // Keep plugin projections in the read contract, but apply the actual
      // operations to the current document read by the resource queue.
      before = projectTavernHelperWorldbook(latest.record.view).entries
      const entries = requestedFrom(before, scriptWorldbookVersion(latest.record))
      const operations = replaceTavernHelperWorldbookOperations(latest.record.view, entries)
      if (!operations.length) return
      return {
        ...updateWorldBookDocument(current.document, { operations }),
        summary: resourceSaveSummary('worldbook', worldbookScope(latest.record), before, entries),
      }
    })
    const plugins = resolved.record.view.entries.filter(entry => entry.plugin)
    const version = scriptWorldbookVersion(updated)
    const revision = Number(resolved.chat?._storageRevision)
    const mergedView = changed ? { ...updated.view, entries: [...updated.view.entries, ...plugins] } : resolved.record.view
    if (!resolved.transaction && !resolved.named && changed && Number.isFinite(revision)) {
      writtenWorldbooks.set(str(sessionId), { key: worldbookWriteKey(updated), revision, version, record: { ...updated, view: mergedView } })
    }
    return { updated: changed, before, version, worldbook: projectTavernHelperWorldbook(mergedView) }
  }

  async function replaceWorldbook(sessionId, name, entries, expectedEntries, template = false) {
    const result = await writeWorldbook(sessionId, name, template, before => {
      if (expectedEntries !== undefined && JSON.stringify(before) !== JSON.stringify(expectedEntries)) throw new Error('世界书已被其他操作修改，请重新读取后重试')
      return entries
    })
    return { updated: result.updated, worldbook: result.worldbook }
  }

  async function patchWorldbook(sessionId, name, patch, template = false) {
    const result = await writeWorldbook(sessionId, name, template, (before, version) => {
      if (version !== str(patch?.version)) throw new Error('世界书已被其他操作修改，请重新读取后重试')
      return patchTavernHelperWorldbookEntries(before, patch)
    })
    return {
      updated: result.updated,
      worldbook: { name: result.worldbook.name, version: result.version, ...tavernHelperWorldbookChanges(result.before, result.worldbook.entries) }
    }
  }

  function isPinnedWorldbook(resolved) {
    return !resolved.record.localChatId && resolved.record.source.kind === 'card'
      && resolved.record.source.cardPath === resolved.chat.cardPath
      && resolved.chat.mode !== 'card' && Boolean(resolved.chat.cardDefinitionSnapshot)
  }

  async function commitWorldbookChat(resolved, fields, source) {
    const chat = { ...resolved.chat, ...fields }
    const saved = await acknowledgeCommittedWrite(async () => {
      if (canPatchChat(chat, resolved.sessionId)) {
        const changes = Object.entries(fields).map(([key, value]) => ({ op: 'set', path: [key], value }))
        const result = await options.patchChat(chat.id, chat._storageRevision, changes, { source, returnProjection: ['_storageRevision'] })
        return result && { ...chat, ...result }
      }
      return await options.writeChat(chat, { source })
    }, async () => {
      // Summary/publish work can fail after the chat's durable commit.
      const latest = await resolveChat(resolved.sessionId).catch(() => undefined)
      if (!latest || !sameChatScope(latest, chat)
        || (canPatchChat(chat, resolved.sessionId) && !(latest._storageRevision > chat._storageRevision))
        || !Object.keys(fields).every(key => isDeepStrictEqual(latest[key], fields[key]))) return
      return latest
    })
    if (!saved) throw Object.assign(new Error('宿主未保存本局世界书，请重新读取后重试'), { status: 409 })
    resolved.savedWorldbookChat = saved
    resolved.chat = saved
  }

  async function syncPinnedWorldbook(resolved, characterBook) {
    const snapshot = resolved.chat.cardDefinitionSnapshot
    const next = { ...snapshot, character_book: structuredClone(characterBook) }
    const fields = { cardDefinitionSnapshot: next }
    if (resolved.chat.cardContentDigest === cardContentDigest(snapshot)) fields.cardContentDigest = cardContentDigest(next)
    await commitWorldbookChat(resolved, fields, 'tavern-helper.card-worldbook')
  }

  async function saveLocalWorldbook(resolved, document) {
    const view = inspectWorldBookDocument(document)
    replaceTavernHelperWorldbookOperations(view, projectTavernHelperWorldbook(view).entries)
    const snapshot = { ...(resolved.chat.openingWorldbookSnapshot || { version: 1, source: structuredClone(resolved.record.source) }), document }
    if (snapshot.libraryDigest === undefined) {
      snapshot.libraryDigest = worldbookContentDigest({ source: resolved.record.source, document: resolved.record.document })
    }
    if (resolved.transaction) settlement.writeWorldbookDraft(resolved.sessionId, resolved.transaction, snapshot)
    else await commitWorldbookChat(resolved, { openingWorldbookSnapshot: snapshot }, 'tavern-helper.local-worldbook')
    return { ...resolved.record, generation: undefined, document, view }
  }

  function isCompatibilityWorldInfo(record) {
    return !record.localChatId && record.source?.path?.startsWith(compatibilityWorldbookPrefix)
  }

  async function exportBoundWorldbook(record) {
    if (record.document && isCompatibilityWorldInfo(record)) {
      // Workshop compares the host's persisted raw document to its own cache.
      // The name on disk gives this library resource its display name.
      const { name, ...wire } = record.document
      return wire
    }
    return record.document ? exportSillyTavernWorldBook(record.document) : (await options.worldBooks.export(record.source)).document
  }

  function worldbookBindingBooks(binding) {
    if (!binding || binding.available === false) return []
    if (binding.kind === 'multiple') return Array.isArray(binding.books)
      ? binding.books.filter(book => book && book.available !== false && book.source)
      : []
    return binding.source ? [binding] : []
  }

  function worldbookBindingIdentity(chat, binding) {
    return JSON.stringify({
      chatWorldbook: str(chat?.chatWorldbook).trim() || null,
      chatSource: worldbookSourceKey(chat?.chatWorldbookSource) || null,
      sources: worldbookBindingBooks(binding).map(book => worldbookSourceKey(book.source)).sort(),
    })
  }

  function boundWorldbookSourcesByName(binding, name) {
    const sources = new Map()
    for (const book of worldbookBindingBooks(binding)) {
      if (str(book.name).trim() !== name) continue
      const key = worldbookSourceKey(book.source)
      if (key && !sources.has(key)) sources.set(key, book.source)
    }
    return sources
  }

  function uniqueBoundWorldbookSource(binding, name) {
    const sources = boundWorldbookSourcesByName(binding, name)
    if (sources.size > 1) throw new Error('世界书名称不唯一: ' + name)
    return sources.values().next().value
  }

  async function currentWorldbookBinding(chat, suppliedCard) {
    const card = suppliedCard ?? await options.readCard(chat)
    const binding = typeof options.worldBooks.binding === 'function'
      ? await options.worldBooks.binding(chat.cardPath, { card }).catch(() => null)
      : null
    return { card, binding, identity: worldbookBindingIdentity(chat, binding) }
  }

  async function compatibilityBindingForChat(chat) {
    const { card, binding, identity } = await currentWorldbookBinding(chat)
    const books = worldbookBindingBooks(binding)
    return {
      card, books,
      projection: {
        key: str(chat.cardPath).replace(/\.[^/.]+$/u, ''),
        primary: books[0]?.name ?? null,
        additional: books.slice(1).map(book => book.name),
        target: JSON.stringify([chat.id, chat.cardPath, card?.id, chat.tavernHelperLifecycleRevision ?? 0,
          chat.timeline?.branchId, identity, binding?.compatibilityRevision,
          books.map(book => [worldbookSourceKey(book.source), book.name])]),
      },
    }
  }

  async function readCharacterWorldbooks(sessionId) {
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    return (await compatibilityBindingForChat(chat)).projection
  }

  async function saveCharacterWorldbooks(sessionId, key, names, expected) {
    const conflict = () => Object.assign(new Error('人物卡或世界书绑定已变化，请重新读取后重试'), { status: 409 })
    if (!expected || key !== expected.key) throw conflict()
    if (!Array.isArray(names) || names.length > 128 || names.some(name => typeof name !== 'string' || !name.trim() || name !== name.trim())
      || new Set(names).size !== names.length) {
      throw Object.assign(new Error('辅助世界书名称无效或重复'), { status: 400 })
    }
    return await serializeMutation('compat-character-worldbooks', async () => {
      const chat = await resolveChat(sessionId)
      await assertScriptEnabled(chat)
      assertTemplateUnlocked(sessionId)
      const { card, books, projection } = await compatibilityBindingForChat(chat)
      if (projection.target !== expected.target) throw conflict()
      if (isDeepStrictEqual(names, projection.additional)) return projection
      const primary = books[0]
      if (!primary || names.includes(primary.name)) throw Object.assign(new Error('请先绑定主世界书，辅助绑定不能替换主书'), { status: 409 })
      const catalog = await listAllWorldbooks()
      const sources = names.map(name => {
        const existing = books.slice(1).filter(book => book.name === name)
        const candidates = existing.length ? existing : catalog.filter(book => (book.name || book.displayName) === name
          && (!book.path?.startsWith(compatibilityWorldbookPrefix) || book.path.startsWith(compatibilityWorldbookOwner(chat.cardPath))))
        if (candidates.length !== 1) throw Object.assign(new Error('找不到唯一的辅助世界书：' + name), { status: 409 })
        return locatorOfBook(candidates[0])
      })
      const previousAux = books.slice(1).map(book => book.source)
      const desiredKeys = new Set(sources.map(worldbookSourceKey))
      const previousKeys = new Set(previousAux.map(worldbookSourceKey))
      const removed = previousAux.filter(source => !desiredKeys.has(worldbookSourceKey(source)))
      const added = await Promise.all(sources.filter(source => !previousKeys.has(worldbookSourceKey(source))).map(source => options.worldBooks.get(source)))
      const { openingWorldbookSnapshot: snapshot, ...live } = chat
      const pinned = snapshot?.version === 1
      const before = pinned ? await options.worldBooks.bound(chat.cardPath, card, live) : null
      const revision = randomUUID()
      const assertUnchanged = async () => {
        const latest = await resolveChat(sessionId)
        if (!sameChatScope(latest, chat) || latest._storageRevision !== chat._storageRevision) throw conflict()
        assertTemplateUnlocked(sessionId)
      }
      await options.worldBooks.setBindings(chat.cardPath, [primary.source, ...sources], {
        revision, chatId: pinned ? chat.id : undefined,
        async validate() {
          await assertUnchanged()
          if ((await compatibilityBindingForChat(chat)).projection.target !== expected.target) throw conflict()
        },
        async commit() {
          await assertUnchanged()
          if (!pinned) return
          const after = await options.worldBooks.previewBindings(chat.cardPath, card, live, [primary.source, ...sources])
          const next = rebindCompatibilitySnapshot(snapshot, before, after, removed, added, revision)
          const fields = await options.prepareCompatibilityBinding(chat, card, next)
          await assertUnchanged()
          await commitWorldbookChat({ chat, sessionId }, fields, 'tavern-helper.character-worldbooks')
        },
      })
      writtenWorldbooks.delete(str(sessionId))
      return { key, primary: primary.name, additional: names }
    })
  }

  async function createCompatibilityWorldInfo(sessionId, name, document) {
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    assertNativeWorldbook(document)
    return await serializeMutation('worldbook-create:' + name, async () => {
      if (findWorldbookByName(await listAllWorldbooks(), name)) {
        throw Object.assign(new Error('目标世界书已存在，请重新读取'), { status: 409 })
      }
      const path = ownedCompatibilityWorldbook(chat, name).path
      await options.worldBooks.import({ name: path.slice('worldbooks/'.length), text: JSON.stringify({ ...document, name }) })
      return await loadWorldInfo(sessionId, name)
    })
  }

  async function syncNamedAuxiliary(resolved, document) {
    const { sessionId, chat, record } = resolved
    const source = record.source
    const snapshot = chat.openingWorldbookSnapshot
    const key = worldbookSourceKey(source)
    if (!snapshot?.compatibilityRevision
      || !snapshot.mergedSources?.some(book => worldbookSourceKey(book.source) === key)
      || !source.path?.startsWith(compatibilityWorldbookOwner(chat.cardPath))) return
    assertTemplateUnlocked(sessionId)
    const latest = await resolveChat(sessionId)
    if (!sameChatScope(latest, chat) || latest._storageRevision !== chat._storageRevision) throw chatConflict('本局世界书已变化，请重新读取后重试')
    const { card } = await currentWorldbookBinding(chat)
    const live = { ...chat, openingWorldbookSnapshot: undefined }
    const after = await options.worldBooks.bound(chat.cardPath, card, live)
    const next = rebindCompatibilitySnapshot(snapshot, null, after, [source], [{
      source, document, view: inspectWorldBookDocument(document),
    }], snapshot.compatibilityRevision, true)
    const fields = await options.prepareCompatibilityBinding(chat, card, next)
    await commitWorldbookChat(resolved, fields, 'tavern-helper.auxiliary-worldbook-edit')
  }

  function ownedCompatibilityWorldbook(chat, name) {
    return { kind: 'standalone', path: compatibilityWorldbookOwner(str(chat.cardPath)) + worldInfoIdentityDigest(name) + '.json' }
  }

  function worldInfoLogicalName(requestedName, document, record) {
    const name = str(requestedName).trim()
    if (name && name !== 'current') return name
    return str(document?.name || record?.view?.displayName || '').trim()
  }

  function stWorldbookSnapshot(chat, record, document, bindingIdentity, logicalName) {
    return {
      chatId: str(chat.id),
      lifecycleRevision: Math.max(0, Number(chat.tavernHelperLifecycleRevision) || 0),
      name: logicalName,
      worldbookName: str(document?.name || record?.view?.displayName || logicalName),
      resourceKey: worldbookWriteKey(record),
      sourceGeneration: record.generation,
      source: structuredClone(record.source),
      binding: bindingIdentity,
      version: worldbookContentDigest({ source: record.source, document }),
      baseline: structuredClone(document?.entries || {}),
    }
  }

  async function namedCompatibilityWorldbook(chat, name) {
    if (!options.worldBooks.get) return null
    if (chat.chatWorldbook === name && chat.chatWorldbookSource) {
      return await options.worldBooks.get(chat.chatWorldbookSource, { includeGeneration: true })
    }
    const tracked = compatNamedWorldbooks.get(name)
    if (tracked) return await options.worldBooks.get(tracked, { includeGeneration: true })
    const owned = await options.worldBooks.get(ownedCompatibilityWorldbook(chat, name), { includeGeneration: true }).catch(() => null)
    if (owned?.view?.displayName === name) return owned
    if (!chat.chatWorldbookSource || chat.openingWorldbookSnapshot?.version === 1) return null
    const { binding } = await currentWorldbookBinding(chat)
    const source = uniqueBoundWorldbookSource(binding, name)
    return source ? await options.worldBooks.get(source, { includeGeneration: true }) : null
  }

  async function resolveStWorldInfoRecord(sessionId, name, readOnly = true) {
    const key = str(name).trim()
    let originalError = Object.assign(new Error('当前兼容层只能访问人物卡绑定的世界书: ' + key), { code: 'WORLDBOOK_NOT_BOUND' })
    let directNamed = false
    if (key && key !== 'current') {
      const peekChat = await resolveChat(sessionId)
      if (peekChat.openingWorldbookSnapshot?.version !== 1) {
        const peekCard = await options.readCard(peekChat)
        const peekBinding = typeof options.worldBooks.binding === 'function'
          ? await options.worldBooks.binding(peekChat.cardPath, { card: peekCard }).catch(() => null)
          : null
        if (peekBinding?.kind === 'multiple') {
          directNamed = worldbookBindingBooks(peekBinding).some(book => str(book.name).trim() === key)
        }
      }
    }
    if (!directNamed) {
      try {
        const resolved = await worldbookRecord(sessionId, name, { readOnly })
        const binding = await currentWorldbookBinding(resolved.chat)
        const document = await exportBoundWorldbook(resolved.record)
        return {
          ...resolved,
          bindingIdentity: binding.identity,
          logicalName: worldInfoLogicalName(name, document, resolved.record),
          exported: document,
          full: !resolved.named,
        }
      } catch (error) {
        originalError = error
        if (!key || key === 'current' || (error?.code !== 'WORLDBOOK_NOT_BOUND' && !/只能访问人物卡绑定的世界书/.test(str(error?.message)))) throw error
      }
    }

    // A multi-book binding has a joined displayName, so a named book still has
    // to resolve to its own source. The same path serves a host-created
    // compatibility book while never accepting a path from the client.
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    const { binding } = await currentWorldbookBinding(chat)
    const sameNamed = (await listAllWorldbooks()).filter(book =>
      str(book?.name || book?.displayName).trim() === key)
    if (sameNamed.length > 1) throw new Error('世界书名称不唯一，请重新绑定或重新读取后再保存: ' + key)
    const candidates = boundWorldbookSourcesByName(binding, key)
    const tracked = compatNamedWorldbooks.get(key)
    const trackedKey = worldbookSourceKey(tracked)
    if (trackedKey && !candidates.has(trackedKey)) candidates.set(trackedKey, tracked)
    if (candidates.size === 0) throw originalError
    if (candidates.size > 1) throw new Error('世界书名称不唯一，请重新绑定或重新读取后再保存: ' + key)
    const source = candidates.values().next().value
    const loaded = typeof options.worldBooks.get === 'function'
      ? await options.worldBooks.get(source, { includeGeneration: true }).catch(() => null)
      : null
    if (!loaded?.source || !loaded?.view) throw originalError
    const record = loaded
    const document = await exportBoundWorldbook(record)
    return {
      chat,
      record,
      transaction: undefined,
      sessionId,
      bindingIdentity: worldbookBindingIdentity(chat, binding),
      logicalName: worldInfoLogicalName(name, document, record),
      exported: document,
      full: false,
    }
  }

  function assertStWorldInfoSnapshot(expectedSnapshot, resolved, expectedWorldInfo) {
    if (expectedSnapshot === undefined) return
    if (!isPlainObj(expectedSnapshot)) throw new Error('世界书读取快照无效，请重新读取后重试')
    if (str(expectedSnapshot.chatId) !== str(resolved.chat.id)) {
      throw new Error('聊天已切换，世界书快照已过期，请重新读取后重试')
    }
    if (Number(expectedSnapshot.lifecycleRevision || 0) !== Math.max(0, Number(resolved.chat.tavernHelperLifecycleRevision) || 0)) {
      throw new Error('聊天历史版本已变化，世界书快照已过期，请重新读取后重试')
    }
    if (str(expectedSnapshot.name) !== resolved.logicalName) {
      throw new Error('世界书名称已变化，请重新读取后重试')
    }
    if (str(expectedSnapshot.resourceKey) !== worldbookWriteKey(resolved.record)
      || (expectedSnapshot.source !== undefined && worldbookSourceKey(expectedSnapshot.source) !== worldbookSourceKey(resolved.record.source))
      || (expectedSnapshot.sourceGeneration !== undefined && expectedSnapshot.sourceGeneration !== resolved.record.generation)
      || str(expectedSnapshot.binding) !== resolved.bindingIdentity) {
      throw new Error('世界书绑定或存储资源已变化，请重新读取后重试')
    }
    if (expectedSnapshot.baseline !== undefined
      && !isDeepStrictEqual(expectedSnapshot.baseline, expectedWorldInfo?.entries)) {
      throw new Error('世界书读取快照与基线不一致，请重新读取后重试')
    }
    if (expectedSnapshot.version !== undefined
      && str(expectedSnapshot.version) !== worldbookContentDigest({ source: resolved.record.source, document: expectedWorldInfo })) {
      throw new Error('世界书读取版本与基线不一致，请重新读取后重试')
    }
  }

  async function loadWorldInfo(sessionId, name) {
    const resolved = await resolveStWorldInfoRecord(sessionId, name)
    return {
      worldInfo: resolved.exported,
      snapshot: stWorldbookSnapshot(resolved.chat, resolved.record, resolved.exported, resolved.bindingIdentity, resolved.logicalName),
    }
  }

  const ST_POSITION_CODE = Object.freeze({
    before_character_definition: 0,
    after_character_definition: 1,
    before_author_note: 2,
    after_author_note: 3,
    at_depth: 4,
    before_example_messages: 5,
    after_example_messages: 6,
  })
  const ST_ROLE_CODE = Object.freeze({ system: 0, user: 1, assistant: 2 })
  const ST_LOGIC_CODE = Object.freeze({ and_any: 0, not_all: 1, not_any: 2, and_all: 3 })

  function helperEntriesToStWorldbook(bookName, entries) {
    const out = {}
    const list = Array.isArray(entries) ? entries : []
    list.forEach((raw, index) => {
      const e = raw && typeof raw === 'object' ? raw : {}
      const uid = Number.isInteger(Number(e.uid)) ? Number(e.uid) : index
      const posType = str(e.position?.type || 'after_character_definition')
      const roleName = str(e.position?.role || 'system')
      const logicName = str(e.strategy?.keys_secondary?.logic || 'and_any')
      const keys = Array.isArray(e.strategy?.keys)
        ? e.strategy.keys.map(v => str(v)).filter(Boolean)
        : (Array.isArray(e.key) ? e.key.map(v => str(v)).filter(Boolean) : [])
      const secondaryKeys = Array.isArray(e.strategy?.keys_secondary?.keys)
        ? e.strategy.keys_secondary.keys.map(v => str(v)).filter(Boolean)
        : (Array.isArray(e.keysecondary) ? e.keysecondary.map(v => str(v)).filter(Boolean) : [])
      out[String(uid)] = {
        uid,
        key: keys,
        keysecondary: secondaryKeys,
        comment: str(e.name ?? e.comment ?? ''),
        content: str(e.content ?? ''),
        constant: e.strategy?.type === 'constant' || e.constant === true,
        vectorized: e.strategy?.type === 'vectorized' || e.vectorized === true,
        selective: e.strategy?.type !== 'constant',
        selectiveLogic: ST_LOGIC_CODE[logicName] ?? 0,
        order: Number.isFinite(Number(e.position?.order ?? e.order)) ? Number(e.position?.order ?? e.order) : 100,
        position: ST_POSITION_CODE[posType] ?? 1,
        disable: e.enabled === false || e.disable === true,
        excludeRecursion: Boolean(e.recursion?.prevent_incoming ?? e.excludeRecursion),
        preventRecursion: Boolean(e.recursion?.prevent_outgoing ?? e.preventRecursion),
        delayUntilRecursion: e.recursion?.delay_until ?? e.delayUntilRecursion ?? false,
        probability: Number.isFinite(Number(e.probability)) ? Number(e.probability) : 100,
        useProbability: true,
        depth: Number.isFinite(Number(e.position?.depth ?? e.depth)) ? Number(e.position?.depth ?? e.depth) : 4,
        role: ST_ROLE_CODE[roleName] ?? 0,
        sticky: e.effect?.sticky ?? e.sticky ?? 0,
        cooldown: e.effect?.cooldown ?? e.cooldown ?? 0,
        delay: e.effect?.delay ?? e.delay ?? 0,
        scanDepth: e.strategy?.scan_depth === 'same_as_global' ? null : (e.strategy?.scan_depth ?? null),
      }
    })
    return { name: str(bookName).trim() || 'Untitled', entries: out }
  }

  async function listAllWorldbooks() {
    if (typeof options.worldBooks?.catalog === 'function') {
      const res = await options.worldBooks.catalog()
      return [
        ...(Array.isArray(res?.standalone) ? res.standalone : []),
        ...(Array.isArray(res?.embedded) ? res.embedded : []),
      ]
    }
    if (typeof options.worldBooks?.list === 'function') {
      const res = await options.worldBooks.list()
      return Array.isArray(res) ? res : []
    }
    return []
  }

  function findWorldbookByName(allBooks, name) {
    const target = str(name).trim()
    if (!target) return null
    return allBooks.find(b => str(b?.name).trim() === target || str(b?.displayName).trim() === target)
      || allBooks.find(b => str(b?.path).trim() === target || str(b?.cardPath).trim() === target)
      || null
  }

  function locatorOfBook(book) {
    if (!book) return null
    if (book.source) return book.source
    if (book.kind === 'embedded' || book.kind === 'card') {
      return { kind: 'card', cardPath: book.cardPath || book.path }
    }
    return book.path ? { kind: 'standalone', path: book.path } : null
  }

  async function createWorldbook(sessionId, name, entries, expectedLifecycleRevision, eventId, opts = {}) {
    settlement.assertEvent(sessionId, eventId)
    if (settlement.has(str(sessionId))) throw new Error('MVU 结算事务不能创建世界书')
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    const bookName = str(name).trim()
    if (!bookName) throw new Error('世界书名称不能为空')
    if (typeof options.worldBooks?.import !== 'function') throw new Error('当前宿主不支持创建世界书')

    const stDoc = helperEntriesToStWorldbook(bookName, entries)
    return await serializeMutation("worldbook-create:" + bookName, async () => {
      const latest = await resolveChat(sessionId)
      if (latest.id !== chat.id || !mutationIsCurrent(latest, expectedLifecycleRevision)) return staleMutation(latest)
      settlement.assertEvent(sessionId, eventId)
      const allBooks = await listAllWorldbooks()
      const existing = findWorldbookByName(allBooks, bookName)
      if (existing) {
        if (!opts?.overwrite) {
          return { created: false, existed: true, name: str(existing.name || existing.displayName || bookName).trim(), path: existing.path || null }
        }
        const locator = locatorOfBook(existing)
        if (locator && typeof options.worldBooks.replaceNative === 'function') {
          await options.worldBooks.replaceNative(locator, stDoc)
          compatNamedWorldbooks.set(bookName, locator)
          writtenWorldbooks.delete(str(sessionId))
          return { created: true, updated: true, name: str(existing.name || existing.displayName || bookName).trim(), path: existing.path || null }
        }
      }
      const imported = await options.worldBooks.import({
        name: bookName.endsWith('.json') ? bookName : `${bookName}.json`,
        text: JSON.stringify(stDoc, null, 2),
      })
      if (imported?.path) compatNamedWorldbooks.set(bookName, { kind: 'standalone', path: imported.path })
      writtenWorldbooks.delete(str(sessionId))
      return {
        created: true,
        updated: true,
        name: str(imported?.name || bookName).trim(),
        path: imported?.path || null,
      }
    })
  }

  async function rebindWorldbooks(sessionId, binding, expectedLifecycleRevision, eventId) {
    settlement.assertEvent(sessionId, eventId)
    if (settlement.has(str(sessionId))) throw new Error('MVU 结算事务不能重绑世界书')
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (!mutationIsCurrent(chat, expectedLifecycleRevision)) return staleMutation(chat)
    if (!chat.cardPath) throw new Error('当前对话未绑定人物卡，无法重绑世界书')

    const allBooks = await listAllWorldbooks()
    const card = await options.readCard(chat)
    const embeddedName = str(card?.character_book?.name || card?.name).trim()

    if (binding?.mode === 'chat') {
      const nextChatBookName = typeof binding.chatWorldbook === 'string' ? binding.chatWorldbook.trim() : ''
      const matches = allBooks.filter(book => [book.name, book.displayName, book.path, book.cardPath].some(value => str(value).trim() === nextChatBookName))
      const trackedSource = compatNamedWorldbooks.get(nextChatBookName)
      if (nextChatBookName && !trackedSource && matches.length > 1) throw new Error("世界书名称不唯一: " + nextChatBookName)
      const source = nextChatBookName ? trackedSource || locatorOfBook(matches[0]) : null
      if (nextChatBookName && !source) throw new Error("找不到要绑定的聊天世界书: " + nextChatBookName)
      const matchedChatName = source ? str(matches[0]?.name || matches[0]?.displayName || nextChatBookName).trim() : null

      const saved = await serializeMutation("chat:" + sessionId, async () => {
        const latest = await resolveChat(sessionId)
        if (latest.id !== chat.id || !mutationIsCurrent(latest, expectedLifecycleRevision)) return null
        const next = { ...latest, chatWorldbook: matchedChatName, chatWorldbookSource: source }
        const result = await options.writeChat(next, { source: "tavern-helper.chat-worldbook" })
        writtenWorldbooks.delete(str(sessionId))
        return result || next
      })
      if (!saved) return staleMutation(await resolveChat(sessionId))

      const refreshedCard = await options.readCard(saved)
      const record = await options.worldBooks.bound(saved.cardPath, refreshedCard, saved)
      const projected = record ? projectTavernHelperWorldbook(record.view) : null
      return {
        updated: true,
        chatWorldbook: matchedChatName,
        worldbook: projected,
        context: await fullContext(saved)
      }
    }

    if (!options.worldBooks?.setBindings) throw new Error('当前宿主不支持重绑多本世界书')
    const primary = typeof binding?.primary === 'string' ? binding.primary.trim() : ''
    const additional = Array.isArray(binding?.additional)
      ? binding.additional.map(v => str(v).trim()).filter(Boolean)
      : []
    const requestedNames = [...new Set([primary, ...additional].filter(Boolean))]

    const locators = []
    const matchedNames = []
    if (requestedNames.length) {
      for (const name of requestedNames) {
        const hit = findWorldbookByName(allBooks, name)
        if (hit) {
          locators.push(hit.kind === 'embedded' || hit.kind === 'card'
            ? { kind: 'card', cardPath: hit.cardPath || hit.path }
            : (hit.path || hit.source))
          matchedNames.push(str(hit.name || hit.displayName || name).trim())
        } else if (card?.character_book && (name === embeddedName || name === chat.cardPath)) {
          locators.push({ kind: 'card', cardPath: chat.cardPath })
          matchedNames.push(embeddedName || name)
        } else {
          throw new Error('找不到要绑定的世界书: ' + name)
        }
      }
    }

    await serializeMutation('chat:' + sessionId, async () => {
      await options.worldBooks.setBindings(chat.cardPath, locators)
      writtenWorldbooks.delete(str(sessionId))
    })

    const refreshedCard = await options.readCard(chat)
    const record = await options.worldBooks.bound(chat.cardPath, refreshedCard, chat)
    const projected = record ? projectTavernHelperWorldbook(record.view) : null
    return {
      updated: true,
      binding: { primary: matchedNames[0] || null, additional: matchedNames.slice(1) },
      worldbook: projected,
      context: await fullContext(chat)
    }
  }

  async function saveWorldInfo(sessionId, name, worldInfo, expectedWorldInfo, expectedSnapshot, lastSubmitted) {
    if (!expectedWorldInfo) throw new Error('保存前请先读取世界书')
    assertNativeWorldbook(worldInfo)
    const intended = worldbookWriteIntent(worldInfo, expectedWorldInfo, lastSubmitted)
    const { resolved, updated, changed } = await mutateBoundWorldbook(sessionId, () => resolveStWorldInfoRecord(sessionId, name, false), async (latest, current) => {
      assertStWorldInfoSnapshot(expectedSnapshot, latest, expectedWorldInfo)
      const document = await exportBoundWorldbook(current)
      const merged = mergeWorldbookWrite(expectedWorldInfo, document, intended)
      if (isDeepStrictEqual(document, merged)) return
      if (isCompatibilityWorldInfo(current)) merged.name = current.document.name
      const change = current.localChatId ? { document: merged } : nativeWorldbookChange(current, merged)
      return {
        ...change,
        summary: resourceSaveSummary('worldbook', worldbookScope(latest.record), expectedWorldInfo.entries, intended.entries, true),
      }
    }, syncNamedAuxiliary)
    if (changed) writtenWorldbooks.delete(str(sessionId))
    const finalDocument = await exportBoundWorldbook(updated)
    const result = {
      updated: true,
      changed,
      ...(resolved.savedWorldbookChat && { snapshotSynced: true, storageRevision: resolved.savedWorldbookChat._storageRevision }),
      worldInfo: finalDocument,
      snapshot: stWorldbookSnapshot(
        resolved.chat,
        updated,
        finalDocument,
        resolved.bindingIdentity,
        worldInfoLogicalName(name, finalDocument, updated),
      ),
    }
    // Named books in a multi-book binding have their own resource receipt.
    if (resolved.full) result.worldbook = projectTavernHelperWorldbook((changed ? updated : resolved.record).view)
    return result
  }

  async function saveChatData(sessionId, request, historyWindowVersion) {
    const revisions = validateChatPluginRequest(request)
    const assertNotSettling = () => { if (settlement.has(str(sessionId))) throw new Error('临时 MVU 结算期间不能保存聊天插件数据，请稍后重试') }
    if (historyWindowVersion === 1 && request.messages.length === 1 && !request.metadata && !request.variableUpdates?.length
      && options.resolveChatSlice && options.resolveChatSliceAt && options.patchChat && options.issueHelperHistoryAccess) {
      const [target] = request.messages
      const { message_id: id, stateRevision } = target
      const fields = variableMutationFields('message').concat(windowedVariableMutationFields)
      assertNotSettling()
      for (let attempt = 0; attempt < 3; attempt++) {
        const selected = await options.resolveChatSlice(str(sessionId), [id], fields)
        if (!selected?.denseMessages) break
        const { chat: latest, messageCount } = selected
        await assertScriptEnabled(latest)
        if (latest.id !== request.chatId || latest.sessionId !== str(sessionId)
          || (latest.tavernHelperLifecycleRevision || 0) !== request.lifecycleRevision) throw new Error('聊天已切换或历史版本已变化，插件数据未保存')
        const revision = latest._storageRevision
        assertNotSettling()
        const baseline = revision === stateRevision ? selected : await options.resolveChatSliceAt(str(sessionId), stateRevision, [id],
          ['id', 'sessionId', '_storageRevision', 'tavernHelperLifecycleRevision'])
        // The same merge as full saves, with just the target row at compact index 0.
        const next = applyChatPluginData(latest, new Map([[stateRevision, baseline?.chat]]),
          {...request, messages: [{...target, message_id: 0}]})
        const changes = diffJson(latest.messages[0].tavernPluginData, next.messages[0].tavernPluginData)
          .map(change => ({...change, path: ['messages', id, 'tavernPluginData', ...change.path]}))
        const saved = await options.patchChat(latest.id, revision, changes, {
          source: 'tavern-helper.chat-plugin-data',
          returnProjection: ['id', '_storageRevision'],
          assertCurrent: assertNotSettling
        })
        if (!saved) continue
        return { updated: true, contextDelta: {
          version: 1, chatId: latest.id, lifecycleRevision: request.lifecycleRevision,
          baseRevision: revision, stateRevision: saved._storageRevision, messageId: id,
          historyAccess: options.issueHelperHistoryAccess({chatId: latest.id, revision: saved._storageRevision, messageCount}),
          message: projectTavernHelperMessage(next.messages[0], id)
        } }
      }
    }
    const chat = await resolveChat(sessionId)
    await assertScriptEnabled(chat)
    if (chat.id !== request.chatId) throw new Error('聊天已切换，插件数据未保存')
    if (!options.readChatRevision || !options.updateChat) throw new Error('插件聊天存储未连接')
    assertNotSettling()
    const baselines = new Map(await Promise.all(revisions.map(async rev => [rev, await options.readChatRevision(chat.id, rev)])))
    const saved = await options.updateChat(chat.id, async latest => {
      await assertScriptEnabled(latest)
      if (latest.sessionId && str(latest.sessionId) !== str(sessionId)) throw new Error('聊天绑定已变化，插件数据未保存')
      assertNotSettling()
      return applyChatPluginData(latest, baselines, request)
    }, { source: 'tavern-helper.chat-plugin-data' })
    if (!saved) throw new Error('聊天已不存在，插件数据未保存')
    return { updated: true, context: await fullContext(saved) }
  }

  async function readFullPromptTemplateState(sessionId, cursor, windowed = false) {
    const priorWindow = windowed ? syncTemplateState.windowFor(cursor) : undefined
    const head = priorWindow && priorWindow.requestedFrom === options.resolveTemplateWindow?.requestedFrom?.(sessionId)
      ? await options.resolveChatMetadataSlice?.(sessionId) : undefined
    const steady = Boolean(head?.denseMessages && syncTemplateState.matches(cursor, head.chat))
    const window = windowed && !steady ? await options.resolveTemplateWindow?.(sessionId) : undefined
    const selected = steady ? head : !window && await (options.resolveChatMetadataSlice?.(sessionId) ?? options.resolveChatSlice?.(sessionId, []))
    const reuse = selected?.denseMessages && syncTemplateState.matches(cursor, selected.chat)
    const reader = syncTemplateState.reader(cursor)
    const matchesReader = slice => slice?.denseMessages && slice.chat.id === reader?.chatId
      && slice.chat.sessionId === reader?.sessionId && (slice.chat.tavernHelperLifecycleRevision || 0) === reader?.lifecycle
    let changed = !reuse && matchesReader(selected)
      ? await options.resolveChangedChatSlice?.(sessionId, reader.revision, templateStateFields) : undefined
    if (!matchesReader(changed)) changed = undefined
    const template = !window && !reuse && !changed ? await options.resolveTemplateChat?.(sessionId) : undefined
    const chat = window?.chat || (reuse ? selected.chat : changed ? changed.chat : template?.chat || await resolveChat(sessionId))
    assertTemplateChat(chat)
    const card = await options.readCard(chat)
    const templateBook = options.worldBooks.templateSnapshot
      ? await options.worldBooks.templateSnapshot(chat.cardPath, card, chat)
      : await (async () => {
        const record = await options.worldBooks.bound(chat.cardPath, card, chat)
        const book = record ? await exportBoundWorldbook(record) : null
        const worldName = str(record?.view?.displayName)
        return { worldName, worldbooks: worldName && book ? { [worldName]: book } : {} }
      })()
    const { worldName, worldbooks } = templateBook
    const extensionSettings = options.fullExtensionSettings ? await options.fullExtensionSettings.read() : {}
    extensionSettings.variables = { ...extensionSettings.variables, global: options.globalVariables ? await options.globalVariables.read() : {} }
    if (!Array.isArray(extensionSettings.regex)) extensionSettings.regex = []
    const characters = templateCharacters(JSON.stringify([chat.cardPath, worldName]), card, source => [
      { ...source, data: { ...source, extensions: { ...source.extensions, ...(worldName ? { world: worldName } : {}) } } }
    ])
    const snapshot = {
      capabilities: { statePatch: 1 },
      state: projectFullPromptTemplateState(chat, template?.helper),
      environment: {
        characters, name1: str(chat.macroState?.userName) || '你', name2: str(card.name),
        this_chid: '0', extension_settings: extensionSettings,
        world_names: worldName ? [worldName] : [], selected_world_info: [], worldbooks,
        dsh: {
          settling: settlement.has(str(sessionId)) || ['pending', 'running'].includes(chat.settleStatus),
          cardPath: chat.cardPath,
          model: options.modelFor ? await options.modelFor(chat) : chat.model?.model || chat.model || '',
          regexScripts: [
            ...applyRegexOverrides(await options.presetRegexScripts?.(chat) || [], chat.regexOverrides?.preset, 'preset'),
            ...applyRegexOverrides(card.extensions?.regex_scripts || [], chat.regexOverrides?.card, 'card')
          ]
        }
      }
    }
    if (window) return syncTemplateState.window(snapshot, cursor, { ...window.historyWindow, requestedFrom: window.requestedFrom })
    if (steady) return syncTemplateState.windowUnchanged(snapshot, cursor) || await readFullPromptTemplateState(sessionId, undefined, true)
    const virtual = chat.promptTemplateInput?.message ? 1 : 0
    if (changed) {
      const indices = virtual ? [...changed.indices, changed.messageCount] : [...changed.indices]
      return syncTemplateState.selected(snapshot, cursor, indices, changed.messageCount + virtual, changed.baseRevision) || await readFullPromptTemplateState(sessionId)
    }
    if (!reuse) return syncTemplateState(snapshot, cursor)
    return syncTemplateState.unchanged(snapshot, cursor, selected.messageCount + virtual) || await readFullPromptTemplateState(sessionId)
  }

  async function saveFullPromptTemplateGlobals(sessionId, variables, expectedVariables) {
    assertTemplateChat(await resourcePermissionChat(sessionId))
    if (!isPlainObj(expectedVariables)) throw new Error('缺少全局变量读取版本')
    if (!options.globalVariables) throw new Error('全局变量存储未连接')
    return { updated: true, variables: await options.globalVariables.save(variables, expectedVariables) }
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

  async function saveTemplatePatch(sessionId, request) {
    if (!options.resolveChatSlice || !options.patchChat || !Array.isArray(request?.changes)) return undefined
    if (request.changes.some(c => !Array.isArray(c.path) || !(c.path[0] === 'chat_metadata' || (c.path[0] === 'chat' && Number.isSafeInteger(c.path[1]) && c.path[1] >= 0 && TEMPLATE_PATCH_FIELDS.has(c.path[2]))))) {
      return undefined
    }
    const indices = [...new Set(request.changes.filter(c => c.path[0] === 'chat').map(c => c.path[1]))].sort((a, b) => a - b)
    const head = await options.resolveChatSlice(sessionId, [])
    if (!head?.denseMessages) return undefined
    const revision = head.chat._storageRevision, stale = revision !== request.stateRevision
    const changed = stale ? await options.resolveChangedIndices?.(sessionId, request.stateRevision) : { indices: [], revision }
    if (!changed || changed.revision !== revision) return undefined
    const virtual = head.chat.promptTemplateInput?.message ? head.messageCount : -1
    const lengthConflict = async () => {
      const read = await options.resolveChatSliceAt?.(sessionId, request.stateRevision, [])
      const len = slice => slice.messageCount + (slice.chat.promptTemplateInput?.message ? 1 : 0)
      if (!read || read.chat._storageRevision !== request.stateRevision || len(read) === len(head)) return false
      throw Object.assign(new Error('聊天楼层已变化，模板存档未保存'), { code: 'PROMPT_TEMPLATE_STATE_CONFLICT' })
    }
    if (indices.some(i => i >= head.messageCount && i !== virtual) || changed.indices.some(i => i >= head.messageCount)) {
      if (stale) await lengthConflict()
      return undefined
    }
    const storedIndices = [...new Set([...indices.filter(i => i < head.messageCount), ...changed.indices])].sort((a, b) => a - b)
    const selected = storedIndices.length ? await options.resolveChatSlice(sessionId, storedIndices) : head
    if (!selected?.denseMessages || selected.chat._storageRevision !== revision) return undefined
    const before = stale ? await options.resolveChatSliceAt?.(sessionId, request.stateRevision, storedIndices) : selected
    if (!before?.denseMessages || before.chat._storageRevision !== request.stateRevision) return undefined
    if (stale && before.messageCount !== head.messageCount) { await lengthConflict(); return undefined }
    const projectedIndices = virtual >= 0 ? [...storedIndices, virtual] : storedIndices
    const baseline = before.chat, latest = selected.chat
    assertTemplateChat(latest)
    assertTemplateUnlocked(sessionId)
    const compact = { ...request, changes: remapPathIndex(request.changes, 'chat', i => projectedIndices.indexOf(i)) }
    const expanded = expandFullPromptTemplatePatch(baseline, compact)
    const next = applyFullPromptTemplateState(latest, baseline, expanded, await replyProjection(latest))
    const changes = remapPathIndex(diffJson(latest, next), 'messages', i => storedIndices[i])
    const saved = await options.patchChat(latest.id, revision, changes, {
      source: 'prompt-template.state',
      returnProjection: ['id', '_storageRevision'],
      assertCurrent: () => assertTemplateUnlocked(sessionId)
    })
    if (!saved) return TEMPLATE_PATCH_CONFLICT
    const receipt = diffJson(expanded, { ...projectFullPromptTemplateState(next), stateRevision: saved._storageRevision })
    return { updated: true, statePatch: remapPathIndex(receipt, 'chat', i => projectedIndices[i]) }
  }

  async function saveFullPromptTemplateState(sessionId, request) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const fast = await saveTemplatePatch(sessionId, request)
      if (fast !== TEMPLATE_PATCH_CONFLICT) { if (fast) return fast; break }
    }
    const patch = Array.isArray(request?.changes)
    if (!patch) validateFullPromptTemplateSave(request)
    let chat = await resourcePermissionChat(sessionId)
    assertTemplateChat(chat)
    if (!options.readChatRevision || !options.updateChat) throw new Error('模板原生存储未连接')
    assertTemplateUnlocked(sessionId)
    const chatId = chat.id, projection = await replyProjection(chat)
    chat = null
    let baseline = await options.readChatRevision(chatId, request.stateRevision)
    let baseState = baseline ? projectFullPromptTemplateState(baseline) : null
    const baselineMeta = baseline ? { id: baseline.id, sessionId: baseline.sessionId, tavernHelperLifecycleRevision: baseline.tavernHelperLifecycleRevision || 0 } : null
    baseline = null
    if (patch) request = expandFullPromptTemplatePatch(baselineMeta, request, baseState)
    const saved = await options.updateChat(chatId, async latest => {
      assertTemplateChat(latest)
      assertTemplateUnlocked(sessionId)
      if (str(latest.sessionId) !== str(sessionId)) throw new Error('模板聊天已切换')
      const next = applyFullPromptTemplateState(latest, baselineMeta, request, projection, { baseState })
      return options.prepareTemplateHistory ? await options.prepareTemplateHistory(latest, next) : next
    }, { source: 'prompt-template.state' })
    baseState = null
    if (!saved) throw new Error('模板聊天已不存在')
    await options.synchronizeTemplateHistory?.(saved)
    const state = projectFullPromptTemplateState(saved)
    return patch ? { updated: true, statePatch: diffJson(request, state) } : { updated: true, state }
  }

  async function readExtensionSettings(sessionId) {
    await assertScriptEnabled(await resourcePermissionChat(sessionId))
    if (!options.extensionSettings) throw new Error('插件设置存储未连接')
    return options.extensionSettings.read()
  }

  async function saveExtensionSettings(sessionId, settings, expectedSettings, compatibility) {
    await assertScriptEnabled(await resourcePermissionChat(sessionId))
    if (!options.extensionSettings) throw new Error('插件设置存储未连接')
    const summary = resourceSaveSummary('regex', 'global', expectedSettings?.regex, settings?.regex, true)
    const notify = () => options.extensionSettingsChanged?.(str(sessionId))
    const extensionSettings = await recordSave(sessionId, summary, () => options.extensionSettings.save(settings, expectedSettings, {
      mergeFields: Boolean(compatibility && !compatibility.restore),
      commit: compatibility && (compatibility.commit ?? (() => {})),
      isCommitted: compatibility?.isCommitted,
    }))
    if (compatibility) return { updated: true, extensionSettings, notify }
    await notify()
    return { updated: true, extensionSettings }
  }

  async function syncCustomMacros(sessionId, macros) {
    const sanitized = Object.create(null)
    if (macros && typeof macros === 'object' && !Array.isArray(macros)) {
      for (const [k, v] of Object.entries(macros)) {
        const key = str(k).trim().toLowerCase()
        if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue
        if (v === undefined || v === null) continue
        sanitized[key] = str(v)
      }
    }
    const nextCustom = Object.assign({}, sanitized)
    return await serializeMutation('chat:' + str(sessionId), async () => {
      const chat = await resolveChat(sessionId)
      const currentMacroState = chat.macroState && typeof chat.macroState === 'object'
        ? chat.macroState
        : { userName: '你', local: {}, global: {} }
      chat.macroState = {
        ...currentMacroState,
        custom: nextCustom
      }
      if (typeof options.writeChat === 'function') {
        await options.writeChat(chat, { source: 'tavern-helper.custom-macros' })
      }
      return { updated: true, macros: nextCustom }
    })
  }

  function characterResources(chat) {
    if (!chat.cardPath || !Number.isSafeInteger(chat._storageRevision) || !options.issueCharacterResource) return {}
    return {
      characterResourceAccess: options.issueCharacterResource(chat, 'card'),
      characterScriptAccess: options.issueCharacterResource(chat, 'card-script-trees')
    }
  }

  async function context(sessionId, chatValue, transientUserText = '', indices, contextOptions = {}) {
    const selected = !chatValue && !transientUserText && !indices ? await options.resolveHelperContext?.(sessionId) : undefined
    const chat = chatValue || selected?.chat || await resolveChat(sessionId)
    await ensureRows(chat, transientUserText ? undefined : indices)
    const draft = { ...chat, messages: chat.messages || [] }
    const userText = str(transientUserText).trim()
    if (userText !== '') {
      const previousVariables = lastTavernHelperVariables(draft.messages)
      draft.messages = draft.messages.concat({
        role: 'user', text: userText, swipeId: 0, swipes: [userText],
        variables: previousVariables === undefined ? [] : [structuredClone(previousVariables)]
      })
    }
    const projected = selected?.context || projectTavernHelperContext(indices ? { ...draft, messages: [] } : draft)
    Object.assign(projected, characterResources(chat))
    if (indices) {
      projected.messages = indices.map(i => projectTavernHelperMessage(draft.messages[i], i))
      delete projected.turnMessageIds
    }
    if (typeof options.globalVariables?.read === 'function') projected.globalVariables = await options.globalVariables.read()
    if (chat.chatWorldbook !== undefined) projected.chatWorldbook = chat.chatWorldbook || null
    if (options.worldBooks && (typeof options.worldBooks.import === 'function' || typeof options.worldBooks.setBindings === 'function')) {
      projected.hostWorldbookBridge = true
    }
    if (contextOptions?.includeCharacter === true) {
      try {
        const card = await options.readCard(chat)
        if (card && typeof card === 'object') {
          const clonedCard = structuredClone(card)
          if (!clonedCard.path && chat.cardPath) clonedCard.path = str(chat.cardPath)
          if (!clonedCard.avatar && clonedCard.path) clonedCard.avatar = clonedCard.path
          projected.character = clonedCard
          projected.characterName = str(clonedCard.name || chat.cardName || '')
          projected.characterResourceAccess = null
          if (projected.characterScriptAccess && clonedCard.extensions) {
            delete clonedCard.extensions.TavernHelper_scripts
            if (clonedCard.extensions.tavern_helper) delete clonedCard.extensions.tavern_helper.scripts
          }
          const presetRegexes = typeof options.presetRegexScripts === 'function'
            ? applyRegexOverrides(await options.presetRegexScripts(chat) || [], chat.regexOverrides?.preset, 'preset')
            : []
          const characterRegexes = applyRegexOverrides(clonedCard.extensions?.regex_scripts || [], chat.regexOverrides?.card, 'card')
          const globalRegexes = Array.isArray(projected.regexScripts?.global) ? projected.regexScripts.global : []
          projected.regexScripts = { global: globalRegexes, preset: presetRegexes, character: characterRegexes }
        }
      } catch {}
    }
    try {
      const resolved = await worldbookRecord(sessionId, 'current', { suppliedChat: chat })
      projected.worldbook = projectTavernHelperWorldbook(resolved.record.view)
    } catch {}
    return projected
  }

  async function dispatchEvent(input = {}) {
    const recent = !input.context && input.recent === true ? await options.resolveHelperWindow?.(input.sessionId) : undefined
    const eventContext = input.context || (recent ? { contextWindow: recent } : await context(input.sessionId, input.chat, input.transientUserText))
    if (settlement.has(str(input.sessionId))) return { handled: false, busy: true, args: structuredClone(input.args || []) }
    return await options.scriptDispatch.dispatch(input.sessionId, input.name, input.args, eventContext)
  }

  const sd = options.scriptDispatch
  const chatCreatedSignals = new Map()
  let chatCreatedSequence = 0

  function kickChatCreated(sessionId) {
    const id = str(sessionId)
    const signal = chatCreatedSignals.get(id)
    if (!signal || signal.inFlight || signal.state === "executing" || signal.state === "completed") return
    let task
    try {
      task = sd.dispatch(id, "CHAT_CREATED", [], null, { eventId: signal.eventId, queueWhenUnavailable: true })
    } catch (error) {
      signal.state = "pending"
      return
    }
    signal.inFlight = task
    Promise.resolve(task).then(function (result) {
      if (signal.inFlight === task) signal.inFlight = null
      if (chatCreatedSignals.get(id) !== signal) return
      if (result && result.handled) {
        signal.state = "completed"
      } else if (result && (result.phase === "executing" || result.executionLost)) {
        // It was actually started. Never run card creation side effects again
        // merely because the receipt or runtime disappeared.
        signal.state = "executing"
      } else {
        // Unavailable, busy, initialization-failed or an unclaimed offer are
        // safe to retry under the same stable creation event identity.
        signal.state = "pending"
      }
    }, function () {
      if (signal.inFlight === task) signal.inFlight = null
      if (chatCreatedSignals.get(id) === signal && signal.state !== "completed") signal.state = "pending"
    })
  }

  function registerChatCreated(sessionId, chatId) {
    const id = str(sessionId), chat = str(chatId)
    if (!id || !chat) return null
    const existing = chatCreatedSignals.get(id)
    if (existing && existing.chatId === chat) return existing.eventId
    if (existing) {
      // A replacement chat discards an unstarted creation offer. A started
      // event is deliberately kept executing (never replayed for the new chat).
      try { sd.cancel?.(id, existing.eventId) } catch (_) {}
    }
    const signal = { eventId: "chat-created:" + chat + ":" + (++chatCreatedSequence), chatId: chat, state: "pending", inFlight: null }
    chatCreatedSignals.set(id, signal)
    kickChatCreated(id)
    return signal.eventId
  }

  function chatCreatedState(sessionId) {
    const signal = chatCreatedSignals.get(str(sessionId))
    return signal ? { eventId: signal.eventId, chatId: signal.chatId, state: signal.state } : null
  }

  async function pruneChatCreated(sessionId) {
    const id = str(sessionId), signal = chatCreatedSignals.get(id)
    if (!signal) return
    let chat
    try { chat = await resolveChat(id) } catch (_) { chat = undefined }
    if (!chat || str(chat.id) !== signal.chatId) {
      try { sd.cancel?.(id, signal.eventId) } catch (_) {}
      if (chatCreatedSignals.get(id) === signal) chatCreatedSignals.delete(id)
    }
  }

  async function claimScriptWork(sessionId, runtimeId, ready, initError, baseline) {
    await pruneChatCreated(sessionId)
    kickChatCreated(sessionId)
    const result = sd.claimWithContext
      ? await sd.claimWithContext(sessionId, runtimeId, ready, initError, baseline)
      : sd.claim(sessionId, runtimeId, ready, initError)
    const signal = chatCreatedSignals.get(str(sessionId))
    if (signal && result && result.event && result.event.id === signal.eventId) signal.state = "offered"
    return result
  }

  function startScriptWork(sessionId, eventId, leaseToken, runtimeId) {
    const result = sd.start(sessionId, eventId, leaseToken, runtimeId)
    const signal = chatCreatedSignals.get(str(sessionId))
    if (signal && result && result.started && str(eventId) === signal.eventId) signal.state = "executing"
    return result
  }

  function completeScriptEvent(sessionId, eventId, args, runtimeId, leaseToken, error, diagnostics) {
    const completed = sd.complete(sessionId, eventId, args, runtimeId, leaseToken, error, diagnostics)
    const signal = chatCreatedSignals.get(str(sessionId))
    if (signal && completed === true && str(eventId) === signal.eventId) signal.state = "completed"
    return completed
  }

  return Object.freeze({
    context,
    dispatchEvent,
    registerChatCreated,
    chatCreatedState,
    settleMvuUpdate: settlement.settle,
    editMvuVariables: async input => {
      const gate = await options.variableGate?.(await resolveChat(input.sessionId))
      return settlement.settle({
        ...input, variableEdit: true, durable: false, preserveForeground: true, compactResult: true, baselineVariables: undefined,
        validate: gate ? async ({ before, after }) => {
          const checked = gate.check({ source: 'widget', before, after })
          return {
            failures: [
              ...checked.failures,
              ...checked.clamped.map(row => ({ path: row.path, rule: 'range', value: row.from, message: `${row.path} 超出卡写的范围（应为 ${JSON.stringify(row.to)} 以内）` }))
            ]
          }
        } : undefined
      })
    },
    updatePrompts, updateVariables, updateMessages, createMessages, deleteMessages,
    getWorldbook, replaceWorldbook, patchWorldbook, createWorldbook, rebindWorldbooks,
    readFullPromptTemplateState, saveFullPromptTemplateState,
    saveFullPromptTemplateSettings, readGlobalPromptTemplateSettings, saveGlobalPromptTemplateSettings,
    saveFullPromptTemplateGlobals, readExtensionSettings, saveExtensionSettings, saveChatData, syncCustomMacros,
    readCharacterWorldbooks, saveCharacterWorldbooks, createCompatibilityWorldInfo,
    loadWorldInfo, saveWorldInfo,
    transactionContext: settlement.context,
    claimWork: claimScriptWork,
    startWork: startScriptWork,
    workState: (sessionId, eventId, leaseToken, runtimeId, keepAlive) => sd.workState(sessionId, eventId, leaseToken, runtimeId, keepAlive),
    heartbeatRuntime: (sessionId, runtimeId, ready, initError) => ({ active: sd.touch(sessionId, runtimeId, ready, initError) }),
    completeEvent: completeScriptEvent,
    releaseRuntime: (sessionId, runtimeId) => sd.dispose(sessionId, runtimeId)
  })
}
