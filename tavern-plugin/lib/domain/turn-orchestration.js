import { bodyGenerationFailure } from './body-generation-failure.js'
import { bindForegroundPluginResults } from './foreground-plugin-results.js'
import { closeBodyOperationAsTerminal, retireUncommittedBodyPlaceholders } from './story-timeline.js'
import { extractForegroundStoryChoices } from './candidate-generation.js'
import { stripStyleReferenceMarkup } from './style-reference-protocol.cjs'
import { createScopedMessages, isScopedMessages } from './scoped-messages.js'
import { promptSection } from './prompt-section.js'
import { captureChatHeader, chatStampPath } from './chat-persistence.js'
import { commitChatFields, rebaseChatChanges, sameChatMessageIdentity, sameChatMessageStory } from './chat-field-transaction.js'
import { validAnchor } from './round-anchor.js'
import { CARD_MEMORY_TOOLS } from '../../packages/dsh-tavern-card-memory/index.js'
import { inputAttachments } from './player-input-content.js'
import { lastUserMessageOf, presetMacroContext, resolveRuntimePresetMacros } from './runtime-presets.js'
import { composeTavernRegexScripts } from './card-extension-reading.js'
import { scriptPromptFrameInputs, consumeScriptPrompts } from './tavern-script-prompts.js'
import { projectBackgroundInput } from './runtime-content-projection.js'
import { lastTavernHelperVariables } from './tavern-helper-context.js'
import { normalizeResourcePath } from './file-resources.js'
import { applyJsonChangesShared, diffJson } from './json-mutation.js'
import { hasTavernCredit, withTavernCredit } from './card-credit.js'
import { projectPluginBody } from './st-contract-service.js'
import { STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, STORY_SUBMIT_TOOL_NAME, storyToolCallEnabled } from './story-tool-submission.js'
import { normalizeDisabledForegroundTools, WORKBENCH_LOREBOOK_TOOL, WORKBENCH_RUNTIME_TOOLS } from './foreground-tools.js'
import { playToolNames } from './play-request-policy.js'
import { panelUpdateForStory } from './mvu-panel-derived.js'
import { variableUpdateText } from './variable-update.js'
import { extractCardMvuVisibility } from './mvu-visibility.js'
import { buildGuideRequest } from './turn-guides.js'
import { replyProse } from './reply-prose.js'
import { captureBodyRegenerationSource, findBodyRegenerationFrame } from './body-regeneration-materials.js'
import { foregroundFrameText, frameUserInput } from './agent-input-frame.js'
import { nextPlainDamperState, readDamperStateSnapshot, summarizeDamperRulingOutcome } from './narrative-damper.js'
import { formatForegroundDebugDirective, parseDebugPrefix } from './debug-prefix.js'
import { readRowsAt } from './bounded-history.js'
import { normalizeForegroundToolResults } from './foreground-tool-results.js'
import { activeHistoryWorldbookEntries, mergeWorldbookHistoryEntries } from './worldbook-auto-injection.js'
import { isDeepStrictEqual } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import { canonicalJson } from '../../packages/dsh-presentation-protocol/src/asset-pack-json.js'

export const PROMPT_PROSE = Object.freeze({
  p001: 'A background agent settles variables after the story is submitted. Output only story prose: no `<UpdateVariable>`, JSON Patch or variable-update notes.',
  p002: 'No character card is selected yet. Briefly ask the user to choose one in the interface first.'
})

export const cordisToolNames = Object.freeze([
  'cordis_inspect',
  'cordis_inspect_list', 'cordis_inspect_query', 'cordis_inspect_self',
  'cordis_define', 'cordis_run', 'cordis_stop', 'cordis_undefine'
])

export const dshFileToolNames = Object.freeze(['read', 'write', 'edit', 'read_image', 'apply_patch'])

const RECENT_REGENERATION_FRAMES = 3
const FRAME_INSTRUCTION_KIND = Object.freeze({
  base: 'foreground.writing-rules', 'world-book': 'foreground.active-worldbook',
  'world-book-title-hints': 'foreground.worldbook-title-hints', 'variable-update': 'foreground.current-state',
  guide: 'foreground.guide', card: 'foreground.card-context',
  'card-instruction': 'foreground.writing-rules', script: 'foreground.script-reference'
})

const str = value => typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
const cardPathOf = chat => str(chat && (chat.cardPath || chat.cardId))
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
const isObj = value => value !== null && typeof value === 'object'
const object = value => isObj(value) && !Array.isArray(value) ? value : {}
const isPlayMode = mode => mode === 'story' || mode === 'script'
const usesOfficialMvu = chat => Boolean(chat?.mvu?.enabled === true && chat.mvu.owner === 'official')
const isDetachedRegen = chat => chat.regenInProgress === true && chat.regenRecovery?.candidateFrame?.kind === 'foreground'
const storageStamp = change => change.path[0] === '_storageRevision' || change.path[0] === 'updatedAt'
const changedPaths = changes => [...new Set(changes.map(c => c.path.slice(0, 2).join('.')))].join(', ')
const validMessageIndex = value => Number.isSafeInteger(value) && value >= 0
const matchesRequestUser = (row, requestId) => row?.role === 'user' && str(row.source?.rpcId).trim() === requestId
const requestUserIndex = (messages, requestId) => requestId ? messages.findLastIndex(row => matchesRequestUser(row, requestId)) : -1
const preparationConflict = (reason, details) => Object.assign(new Error('存档在准备正文期间发生冲突，本轮已停止'), { code: 'TAVERN_PREPARE_CONFLICT', conflict: { reason, ...details } })

function trimNumericMap(map, limit = 40) {
  const keys = Object.keys(map).map(Number).filter(Number.isFinite).sort((a, b) => b - a)
  for (const oldKey of keys.slice(limit)) delete map[String(oldKey)]
}

function commitFor(chat, turn) {
  const value = turn && isObj(chat.nativeCommits) ? chat.nativeCommits[String(turn)] : null
  return isObj(value) ? value : null
}

function commitForRequest(chat, requestId) {
  const target = str(requestId).trim()
  if (!target || !isObj(chat.nativeCommits)) return null
  return Object.values(chat.nativeCommits).find(v => isObj(v) && (str(v.requestId).trim() === target || (Array.isArray(v.additionalRequestIds) && v.additionalRequestIds.includes(target)))) || null
}

function rememberCommit(chat, turn, value, before, now) {
  if (!turn) return
  if (!isObj(chat.nativeCommits)) chat.nativeCommits = {}
  chat.nativeCommits[String(turn)] = { turn, committedAt: now(), ...value, ...(before !== undefined && before !== null ? { before } : {}) }
  trimNumericMap(chat.nativeCommits)
}

function stagedMap(chat) {
  if (!isObj(chat.pendingCardChanges) || Array.isArray(chat.pendingCardChanges)) chat.pendingCardChanges = {}
  return chat.pendingCardChanges
}

function rememberCardSave(chat, turn, value) {
  const nativeTurn = Math.max(0, Number(turn) || 0)
  if (!nativeTurn) return
  chat.lastCardSave = { turn: nativeTurn, path: str(value?.path), createsCard: value?.createsCard === true, changed: value?.changed === true }
}

function clearStaleStages(chat, turn) {
  const stages = stagedMap(chat)
  let changed = false
  for (const key of Object.keys(stages)) if (key !== String(turn)) { delete stages[key]; changed = true }
  return changed
}

function takeStage(chat, turn) {
  const stages = stagedMap(chat), stage = object(stages[String(turn)])
  delete stages[String(turn)]
  return stage
}

function mergeStage(previous, fields, rawOperations) {
  return {
    fields: { ...object(previous.fields), ...clone(object(fields)) },
    rawOperations: (Array.isArray(previous.rawOperations) ? clone(previous.rawOperations) : []).concat(Array.isArray(rawOperations) ? clone(rawOperations) : [])
  }
}

function rememberRuntimeInput(chat, turn, source, text) {
  if (!isObj(chat.runtimeInputs) || Array.isArray(chat.runtimeInputs)) chat.runtimeInputs = {}
  chat.runtimeInputs[String(turn)] = { source, text }
  trimNumericMap(chat.runtimeInputs)
}

function runtimeInputFor(chat, turn, source) {
  const value = chat.runtimeInputs?.[String(turn)]
  return isObj(value) && str(value.source) === source ? str(value.text) : null
}

const inputVariablesDigest = row => createHash('sha256').update(canonicalJson(clone(row?.variables ?? null), { admitted: true })).digest('hex')
const copyInputVariables = (target, row) => { if (Object.hasOwn(row, 'variables')) target.variables = clone(row.variables); else delete target.variables }
const inputVariablesChanged = (stage, row, baseline) => row && (stage?.inputVariablesDigest ? stage.inputVariablesDigest !== inputVariablesDigest(row) : !isDeepStrictEqual(row.variables, baseline?.variables))

function stageTemplateInput(chat, turn, source, projected, baselineDigest) {
  if (chat.promptTemplateInput && chat.promptTemplateInput.turn !== turn) restoreTemplateInput(chat)
  const before = chat.promptTemplateInput?.before || { variables: clone(chat.variables ?? null), initial: clone(chat.promptTemplateInitialVariables ?? null) }
  const inherited = chat.messages?.length ? undefined : lastTavernHelperVariables([], chat.variables)
  const message = inherited === undefined ? projected.message
    : { ...projected.message, variables: (projected.message.variables || [{}]).map(v => ({ ...inherited, ...v })) }
  const after = { variables: clone(projected.scopes.local ?? null), initial: clone(projected.scopes.initial ?? null) }
  chat.promptTemplateInput = { turn, source, message, before, after, inputVariablesDigest: baselineDigest }
  chat.variables = projected.scopes.local
  chat.promptTemplateInitialVariables = projected.scopes.initial
}

function undoTemplateValue(before, written, current) {
  if (isDeepStrictEqual(current, written)) return before
  if (isDeepStrictEqual(before, written) || !isObj(written) || !isObj(current) || Array.isArray(written) || Array.isArray(current)
    || (before !== undefined && (!isObj(before) || Array.isArray(before)))) return current
  const own = (obj, k) => obj && Object.hasOwn(obj, k) ? obj[k] : undefined
  const entries = []
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(written), ...Object.keys(current)])) {
    const value = undoTemplateValue(own(before, key), own(written, key), own(current, key))
    if (value !== undefined) entries.push([key, value])
  }
  return before === undefined && entries.length === 0 ? undefined : Object.fromEntries(entries)
}

function restoreTemplateInput(chat) {
  const { before, after } = chat.promptTemplateInput ?? {}
  if (before) {
    for (const [scope, field] of [['variables', 'variables'], ['initial', 'promptTemplateInitialVariables']]) {
      const value = after ? undoTemplateValue(before[scope] ?? undefined, after[scope] ?? undefined, chat[field]) : before[scope] ?? undefined
      if (value === undefined) delete chat[field]; else chat[field] = value
    }
  }
  delete chat.promptTemplateInput
}

function rememberedFrame(chat, operationId) {
  const frame = object(chat?.foregroundFrames)[str(operationId)]
  return isObj(frame) && frame.kind === 'foreground' ? clone(frame) : null
}

function panelHint(frame) {
  return frame.contributions?.find(item => item.source?.sectionKind === 'variable-update')
}

function samePanelSnapshot(left, right) {
  return isDeepStrictEqual(left.messages, right.messages) && isDeepStrictEqual(left.variableUpdate, right.variableUpdate) &&
    isDeepStrictEqual(left.promptTemplateInput, right.promptTemplateInput) && isDeepStrictEqual(left.mvuVisibility, right.mvuVisibility)
}

function refreshPanelHint(frame, hint, update) {
  const text = update ? variableUpdateText(update) : ''
  if (text === hint.text) return false
  if (text) hint.text = text
  else frame.contributions = frame.contributions.filter(item => item !== hint)
  frame.context[hint.slot] = foregroundFrameText({ contributions: frame.contributions.filter(item => item.slot === hint.slot) })
  return true
}

function compactArchivedFrame(frame) {
  if (!isObj(frame?.source) || (!Object.hasOwn(frame.source, 'regenerationState') && !Object.hasOwn(frame.source, 'regenerationMaterials'))) return frame
  const { regenerationState: _s, regenerationMaterials: _m, ...source } = frame.source
  return { ...frame, source }
}

function rememberFrame(chat, frame) {
  if (!isObj(chat.foregroundFrames) || Array.isArray(chat.foregroundFrames)) chat.foregroundFrames = {}
  delete chat.foregroundFrames[frame.operationId]
  chat.foregroundFrames[frame.operationId] = clone(frame)
  const ids = Object.keys(chat.foregroundFrames)
  for (const id of ids.slice(0, Math.max(0, ids.length - 40))) delete chat.foregroundFrames[id]
  const kept = Object.keys(chat.foregroundFrames)
  for (const id of kept.slice(0, Math.max(0, kept.length - RECENT_REGENERATION_FRAMES))) chat.foregroundFrames[id] = compactArchivedFrame(chat.foregroundFrames[id])
}

function presetMiddleInstructions(snapshot) {
  const entries = Array.isArray(snapshot?.middle?.entries) ? snapshot.middle.entries : []
  return entries.map((entry, index) => ({
    kind: 'foreground.writing-rules', text: str(entry?.content), required: false,
    source: { stage: 'runtime-preset', phase: 'middle', role: str(entry?.role) || 'system', entryId: str(entry?.id || entry?.entryKey), index }
  }))
}

export function foregroundFrameInputs(plan, sourceText, projectedText, presetSnapshot, chat, pluginSections = []) {
  const inputs = [{ kind: 'foreground.user-input', sourceText, projectedText, source: { stage: 'player-input' } }]
  const sections = Array.isArray(plan?.sections) && plan.sections.length ? plan.sections : [{ kind: 'legacy-plan-text', required: true, text: str(plan?.text) }]
  const plugins = Array.isArray(pluginSections) ? pluginSections : []
  const pluginInput = s => ({
    kind: s.worldbook ? 'foreground.active-worldbook' : 'foreground.current-state', text: str(s.text), required: false,
    source: { stage: 'plugin', plugin: str(s.owner), name: str(s.name), ...(s.writingReference ? { writingReference: true } : {}) }
  })
  for (const s of plugins.filter(i => i.position === 'before')) inputs.push(pluginInput(s))
  for (const [index, s] of sections.entries()) {
    const sectionKind = str(s?.kind)
    inputs.push({
      kind: FRAME_INSTRUCTION_KIND[sectionKind] || (sectionKind === 'legacy-plan-text' ? 'foreground.writing-rules' : 'foreground.unsupported'),
      text: str(s?.text), ...(s?.entries ? { entries: s.entries } : {}), required: s?.required === true,
      source: { stage: 'context-plan', sectionKind, index }
    })
  }
  for (const s of plugins.filter(i => i.position !== 'before' && i.position !== 'last')) inputs.push(pluginInput(s))
  if (usesOfficialMvu(chat)) {
    inputs.push({ kind: 'foreground.writing-rules', text: promptSection('variable_ownership', PROMPT_PROSE.p001), required: true, source: { stage: 'mvu-background-owner' } })
  }
  const tail = inputs.concat(presetMiddleInstructions(presetSnapshot), scriptPromptFrameInputs(chat))
  for (const s of plugins.filter(i => i.position === 'last')) tail.push(pluginInput(s))
  const debugPrefix = parseDebugPrefix(sourceText)
  if (debugPrefix.active) {
    tail.push({
      kind: 'foreground.guide',
      text: formatForegroundDebugDirective(debugPrefix.instruction, { forceBypass: debugPrefix.forceBypass }),
      required: true,
      source: { stage: 'debug-directive', ...(debugPrefix.forceBypass ? { mode: 'force', forceBypass: true } : {}) }
    })
  }
  return tail
}

function frameSource(chat, card, operation) {
  const worldBook = object(chat?.preparedWorldBook), preset = object(chat?.runtimePresetSnapshot)
  return {
    card: { path: cardPathOf(chat), name: str(card?.name), revision: card?.revision === undefined ? null : clone(card.revision) },
    worldBook: {
      branchId: str(worldBook.branchId) || null,
      revision: Number.isSafeInteger(Number(worldBook.revision)) ? Number(worldBook.revision) : null,
      refs: Array.isArray(worldBook.refs) ? clone(worldBook.refs) : [],
      diagnostics: Array.isArray(worldBook.diagnostics) ? clone(worldBook.diagnostics) : []
    },
    state: clone(operation.basedOn),
    preset: { id: str(preset.id) || null, digest: str(preset.digest) || null }
  }
}

export function createTurnOrchestrator(options) {
  if (!isObj(options)) throw new Error('缺少回合编排依赖')
  const { store, planner, scripts, cards, workspace, timeline, frameBuilder } = options
  if (!frameBuilder || typeof frameBuilder.build !== 'function') throw new Error('缺少 ForegroundFrameBuilder')
  const now = typeof options.now === 'function' ? options.now : Date.now
  const renderMacros = typeof options.renderMacros === 'function' ? options.renderMacros : null
  const resolvePresetRegexScripts = typeof options.resolvePresetRegexScripts === 'function'
    ? options.resolvePresetRegexScripts
    : async chat => Array.isArray(chat.runtimePresetSnapshot?.regexScripts) ? chat.runtimePresetSnapshot.regexScripts : []
  const projectReply = typeof options.projectReply === 'function' ? options.projectReply : text => ({ bodyText: str(text), presentationHtml: '', warnings: [] })
  const projectWorldBookTemplates = typeof options.projectWorldBookTemplates === 'function' ? options.projectWorldBookTemplates : async () => ({ context: '', refs: [], diagnostics: [] })
  const resolvePreset = typeof options.resolvePreset === 'function' ? options.resolvePreset : async chat => chat?.runtimePresetSnapshot ?? null
  const shellToolName = options.shellToolName === 'pwsh' ? 'pwsh' : 'bash'
  const contextForSession = typeof store.storyContextForSession === 'function' ? store.storyContextForSession : store.chatForSession

  const makePendingUserRow = (userText, requestId, attachments) => ({
    role: 'user', text: userText, sourceText: userText, ts: now(), native: true, placeholder: true,
    source: { kind: 'user', rpcId: requestId }, ...(attachments.length ? { inputAttachments: attachments } : {})
  })
  const runningBodyOp = (chat, turn) => Object.values(timeline.inspect({ chat }).operations).find(i => i.kind === 'body' && i.status === 'running' && Number(i.turn) === turn)

  function commitMessageRow(draft, index, message) {
    const matches = row => row?.placeholder === true && row.role === message.role && (message.role !== 'assistant' || Number(row.turn) === Number(message.turn))
    let target = validMessageIndex(index) && index < draft.messages.length && matches(draft.messages[index]) ? index : -1
    if (target < 0) target = draft.messages.findLastIndex(matches)
    if (target >= 0) draft.messages[target] = message
    else draft.messages.push(message)
  }

  function commitUserMessageRow(draft, placeholder, message) {
    const requestId = str(message.source?.rpcId).trim()
    if (requestId) {
      const existing = draft.messages.findLastIndex(row => matchesRequestUser(row, requestId))
      if (existing >= 0) { draft.messages[existing] = message; return }
    }
    const assistantIndex = placeholder?.assistantIndex
    if (!validMessageIndex(placeholder?.userIndex) && validMessageIndex(assistantIndex) && assistantIndex < draft.messages.length && draft.messages[assistantIndex]?.placeholder === true) {
      draft.messages.splice(assistantIndex, 0, message)
      return
    }
    commitMessageRow(draft, placeholder?.userIndex, message)
  }

  async function appendUser(input) {
    const sessionId = str(input?.sessionId).trim(), requestId = str(input?.requestId).trim()
    const userText = str(input && (input.userText !== undefined ? input.userText : input.text)).trim()
    const attachments = inputAttachments(input?.userContent)
    if (!sessionId || !requestId || (!userText && !attachments.length)) throw new Error('玩家输入缺少会话、请求号或内容')
    const assertSameDuplicate = row => { if (str(row.sourceText ?? row.text).trim() !== userText) throw new Error('同一请求号的玩家输入内容不一致') }

    if (typeof store.readChatSlice === 'function' && typeof store.patchChat === 'function') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const meta = await store.readChatSlice(sessionId, [], ['id', 'mode', '_storageRevision'])
        if (!meta) throw new Error('当前会话没有绑定人物卡')
        const mode = meta.chat.mode || 'story'
        if (!isPlayMode(mode)) return { saved: false, mode }
        if (!meta.denseMessages || !Number.isSafeInteger(meta.messageCount) || !Number.isSafeInteger(meta.chat._storageRevision)) break
        const count = meta.messageCount, tailStart = Math.max(0, count - 16)
        const tailIndices = Array.from({ length: count - tailStart }, (_, i) => tailStart + i)
        const tail = tailIndices.length ? await store.readChatSlice(sessionId, tailIndices, ['id', 'mode', '_storageRevision']) : meta
        if (!tail?.denseMessages || tail.chat.id !== meta.chat.id || tail.chat._storageRevision !== meta.chat._storageRevision || tail.messageCount !== count) continue
        const tailRows = tailIndices.length ? tail.chat.messages : []
        const existingOffset = tailRows.findLastIndex(row => matchesRequestUser(row, requestId))
        if (existingOffset >= 0) {
          assertSameDuplicate(tailRows[existingOffset])
          return { saved: true, mode, requestId, messageIndex: tailStart + existingOffset, duplicate: true }
        }
        const patched = await store.patchChat(meta.chat.id, meta.chat._storageRevision, [
          { op: 'splice', path: ['messages'], index: count, deleteCount: 0, items: [makePendingUserRow(userText, requestId, attachments)] }
        ], { source: 'player.input', requestId, returnProjection: ['id', '_storageRevision', 'updatedAt'] })
        if (patched) return { saved: true, mode, requestId, messageIndex: count, duplicate: false }
      }
    }
    const chat = await store.chatForSession(sessionId)
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    const mode = chat.mode || 'story'
    if (!isPlayMode(mode)) return { saved: false, mode }
    let result = null
    await store.updateChat(chat.id, current => {
      const messages = Array.isArray(current.messages) ? current.messages : []
      const existing = messages.findLastIndex(row => matchesRequestUser(row, requestId))
      if (existing >= 0) { assertSameDuplicate(messages[existing]); result = { saved: true, mode, requestId, messageIndex: existing, duplicate: true }; return undefined }
      const messageIndex = messages.length
      messages.push(makePendingUserRow(userText, requestId, attachments))
      current.messages = messages
      result = { saved: true, mode, requestId, messageIndex, duplicate: false }
      return current
    }, { source: 'player.input', requestId })
    if (!result) throw new Error('玩家输入保存未完成')
    return result
  }

  async function prepare(input) {
    const preview = input.preview === true
    let chat = (preview ? input.regenerationChat : undefined) ?? await contextForSession(input.sessionId)
    if (chat === undefined) return { ready: false, mode: 'unbound', cardName: '', text: promptSection('tavern_state', PROMPT_PROSE.p002) }
    if (preview) {
      chat = structuredClone(isScopedMessages(chat.messages) ? { ...chat, messages: Array.from(chat.messages) } : chat)
      if (Object.hasOwn(input, 'runtimePresetSnapshot')) chat.runtimePresetSnapshot = clone(input.runtimePresetSnapshot)
      else input = { ...input, runtimePresetSnapshot: await resolvePreset(chat, { preview: true }) }
    }
    if (!preview && isDetachedRegen(chat)) {
      const frame = clone(chat.regenRecovery.candidateFrame)
      return { ready: true, mode: chat.mode || 'story', cardName: str(chat.cardName), userText: str(frame.userInput?.projectedText), frame }
    }
    let preparationBase = captureChatHeader(chat)
    async function savePreparation(metadata) {
      if (preview) return
      if (store.writeChatHeader) preparationBase = await store.writeChatHeader(chat, preparationBase, metadata)
      else { await store.writeChat(chat, metadata); preparationBase = captureChatHeader(chat) }
    }
    async function syncPlaceholderDamper(assistantIndex, outcome) {
      if (preview || !outcome || !Number.isInteger(assistantIndex) || assistantIndex < 0) return
      const matches = existing => Array.isArray(existing) && existing.length === 1 && JSON.stringify(existing[0]) === JSON.stringify(outcome)
      if (typeof store.readChatSlice === 'function' && typeof store.patchChat === 'function') {
        const head = await store.readChatSlice(input.sessionId, [assistantIndex], ['id', '_storageRevision']).catch(() => null)
        const row = head?.denseMessages ? head.chat?.messages?.[0] : head?.chat?.messages?.[assistantIndex]
        if (head?.chat?.id === chat.id && row?.placeholder === true && !matches(row.narrativeDamper)) {
          await store.patchChat(chat.id, head.chat._storageRevision, [{ op: 'set', path: ['messages', assistantIndex, 'narrativeDamper'], value: [clone(outcome)] }], { source: 'foreground.prepare-damper', returnProjection: ['id', '_storageRevision'] }).catch(() => false)
        }
      } else if (typeof store.updateChat === 'function') {
        await store.updateChat(chat.id, current => {
          const row = current.messages?.[assistantIndex]
          if (row?.placeholder !== true || matches(row.narrativeDamper)) return undefined
          const next = clone(current)
          next.messages[assistantIndex].narrativeDamper = [clone(outcome)]
          return next
        }, { source: 'foreground.prepare-damper' }).catch(() => null)
      }
    }
    async function saveStoryPreparation(refreshFrame) {
      if (preview) return
      const operation = foregroundOperation && chat.timeline?.operations?.[foregroundOperation.operationId]
      if (!operation) return savePreparation({ source: 'foreground.prepare' })
      if (operation.placeholder) {
        const result = await savePreparation({ source: 'foreground.prepare' })
        await syncPlaceholderDamper(operation.placeholder.assistantIndex, preparedDamperOutcome)
        return result
      }
      const attachments = inputAttachments(input.userContent), withUser = userText !== '' || attachments.length > 0
      const savedUserIndex = withUser ? requestUserIndex(chat.messages, requestId) : -1
      const savedUser = savedUserIndex >= 0 ? chat.messages[savedUserIndex] : null
      const userFields = {
        role: 'user', text: runtimeUserText, sourceText: userText, ts: savedUser?.ts ?? now(), native: true,
        ...(attachments.length ? { inputAttachments: attachments } : {}),
        ...(requestId ? { source: { kind: 'user', rpcId: requestId } } : {})
      }
      const template = chat.promptTemplateInput?.turn === turn ? chat.promptTemplateInput : null
      if (template) Object.assign(userFields, clone(template.message), { templateInputSource: userText })
      userFields.placeholder = true; userFields.native = true
      const user = { ...savedUser, ...userFields }
      const assistant = {
        role: 'assistant', text: '', sourceText: '', displayText: '', displayMode: 'html', ts: now(), native: true, turn, placeholder: true,
        ...(preparedDamperOutcome ? { narrativeDamper: [clone(preparedDamperOutcome)] } : {})
      }
      const rows = savedUser ? [assistant] : withUser ? [user, assistant] : [assistant]
      let selected = store.readChatSlice ? await store.readChatSlice(input.sessionId, [], ['id', '_storageRevision']) : null
      if (selected?.denseMessages && store.patchChat && Number.isSafeInteger(selected.messageCount)) {
        const baseline = preparationBase, revision = Number(baseline?._storageRevision), count = chat.messages.length
        if (!Number.isSafeInteger(revision)) throw preparationConflict('invalid-base-revision')
        const conflict = (reason, details) => preparationConflict(reason, { ...details, writers: store.writersSince?.(chat.id, revision) })
        operation.placeholder = { userIndex: savedUserIndex >= 0 ? savedUserIndex : withUser ? count : null, assistantIndex: count + rows.length - 1 }
        const { messages: _m, ...headerShallow } = chat
        const prepared = diffJson(baseline, headerShallow).filter(c => !storageStamp(c))
        let refreshedFrame
        const receipt = await commitChatFields(store.patchChat, chat.id, { source: 'foreground.prepare', returnProjection: ['id', '_storageRevision', 'updatedAt'] }, async attempt => {
          if (attempt > 0) selected = await store.readChatSlice(input.sessionId, [])
          if (!selected?.denseMessages || selected.chat.id !== chat.id || selected.messageCount !== count) throw conflict('message-layout-changed', { revision, count, currentCount: selected?.messageCount })
          const currentRevision = selected.chat._storageRevision, versions = { revision, currentRevision }
          let latestUser = savedUser, changes = [...prepared], refreshNeeded = false
          const changedRows = new Map()
          refreshedFrame = undefined
          if (currentRevision !== revision) {
            if (attempt === 0) {
              selected = await store.readChatSlice(input.sessionId, [])
              if (!selected?.denseMessages || selected.chat.id !== chat.id || selected.messageCount !== count) throw conflict('message-layout-changed', { revision, count, currentCount: selected?.messageCount })
              if (selected.chat._storageRevision !== currentRevision) return undefined
            }
            const concurrent = diffJson(baseline, captureChatHeader(selected.chat)).filter(c => !chatStampPath(c.path))
            if (concurrent.some(({ path }) => path[0] === 'timeline' && (path.length === 1 || path[1] === 'branchId' || path[1] === 'revision'))) throw conflict('timeline-moved', versions)
            refreshNeeded = concurrent.some(c => c.path[0] !== 'rollbackUndo')
            changes = rebaseChatChanges(prepared, concurrent)
            if (!changes) throw conflict('overlapping-header-changes', { ...versions, fields: changedPaths(concurrent) })
            const changed = await store.readChangedSlice?.(chat.id, revision)
            if (!changed?.denseMessages) throw conflict('missing-change-history', versions)
            if (changed.layoutChanged || changed.messageCount !== count) throw conflict('message-layout-changed', { ...versions, count, currentCount: changed.messageCount })
            if (changed.chat._storageRevision !== currentRevision) return undefined
            const unloaded = changed.indices.filter(i => !chat.messages[i])
            const historical = unloaded.length && store.readWindow ? await readRowsAt(store.readWindow, chat.id, revision, unloaded) : null
            const historicalRows = new Map(unloaded.map((index, offset) => [index, historical?.chat.messages[offset]]))
            for (const [offset, index] of changed.indices.entries()) {
              const before = chat.messages[index] ?? historicalRows.get(index), after = changed.chat.messages[offset]
              if (!before || !after) throw conflict('missing-message', { ...versions, index })
              if (!sameChatMessageIdentity(before, after, index) || !sameChatMessageStory(before, after)) throw conflict('message-changed', { ...versions, index })
              changedRows.set(index, after)
              // A floor can be hidden without touching its variables.
              if (chat.variableUpdate?.changes?.length || !isDeepStrictEqual(before.variables, after.variables)) refreshNeeded = true
              if (index === savedUserIndex) latestUser = after
            }
          }
          const nextUser = { ...latestUser, ...userFields }
          if (inputVariablesChanged(template, latestUser, savedUser)) {
            copyInputVariables(nextUser, latestUser)
            if (template) {
              const staged = { ...template.message }
              copyInputVariables(staged, latestUser)
              changes.push(...diffJson(template.message, staged).map(c => ({ ...c, path: ['promptTemplateInput', 'message', ...c.path] })))
            }
          }
          if (template && withUser) changes.push({ op: 'set', path: ['timeline', 'operations', foregroundOperation.operationId, 'placeholder', 'inputVariablesDigest'], value: inputVariablesDigest(nextUser) })
          if (refreshNeeded) {
            if (savedUser) changedRows.set(savedUserIndex, nextUser)
            const latest = applyJsonChangesShared(captureChatHeader(selected.chat), changes)
            latest.messages = createScopedMessages(count, changedRows, i => chat.messages[i])
            refreshedFrame = await refreshFrame(latest)
            if (refreshedFrame) changes.push({ op: 'set', path: ['foregroundFrames', foregroundOperation.operationId], value: refreshedFrame })
          }
          if (savedUser) changes.push(...diffJson(latestUser, nextUser).map(c => ({ ...c, path: ['messages', savedUserIndex, ...c.path] })))
          changes.push({ op: 'splice', path: ['messages'], index: count, deleteCount: 0, items: rows })
          return { revision: currentRevision, changes }
        })
        if (!receipt) throw conflict('revision-retries-exhausted', { revision, currentRevision: selected?.chat._storageRevision })
        return refreshedFrame
      }
      operation.placeholder = { userIndex: savedUserIndex >= 0 ? savedUserIndex : withUser ? chat.messages.length : null, assistantIndex: chat.messages.length + rows.length - 1 }
      if (template && withUser) {
        if (inputVariablesChanged(template, savedUser, savedUser)) { copyInputVariables(user, savedUser); copyInputVariables(template.message, savedUser) }
        operation.placeholder.inputVariablesDigest = inputVariablesDigest(user)
      }
      if (savedUser) chat.messages[savedUserIndex] = user
      chat.messages.push(...rows)
      await store.writeChat(chat, { source: 'foreground.prepare' })
    }

    const turn = Math.max(0, Number(input.turn) || 0), requestId = str(input.requestId).trim(), userText = str(input.userText).trim()
    const requestCommit = commitForRequest(chat, requestId)
    if (requestCommit !== null) return { ready: false, duplicate: true, committedTurn: Math.max(0, Number(requestCommit.turn) || 0), mode: chat.mode || 'story', cardName: str(chat.cardName) }
    const action = preview ? input.replayAction : options.playerActions?.actionFor(input, chat)
    const debugPrefix = parseDebugPrefix(userText)
    let runtimeUserText = userText, reusedRuntimeInput = false, foregroundOperation = null, preparedDamperOutcome = null
    const mode = chat.mode || 'story'
    if (isPlayMode(mode) && debugPrefix.active) runtimeUserText = debugPrefix.instruction
    const currentUpdate = (state, sourceCard) => panelUpdateForStory(state, async () => {
      if (options.mvuPanelRulesFor) return options.mvuPanelRulesFor(state, input.sessionId)
      const policy = await options.mvuForegroundPolicyFor?.(state, input.sessionId)
      const extensions = await store.readCardExtensions?.(cardPathOf(state), state)
      const visibility = extensions?.mvuVisibility ?? state.mvuVisibility ?? state.mvu?.visibility ??
        extractCardMvuVisibility(sourceCard ?? await store.readCard(cardPathOf(state), state))
      return { policy, visibility }
    })
    async function retryPanelFrame(cached) {
      const { operationId, basedOn } = foregroundOperation
      for (let attempt = 0; attempt < 3; attempt++) {
        const reload = attempt > 0 || chatChanged
        const state = reload ? await contextForSession(input.sessionId) : chat
        const frame = reload ? rememberedFrame(state, operationId) : cached
        if (!frame || state?.id !== chat.id || state.timeline?.branchId !== basedOn.branchId ||
          state.timeline.revision !== basedOn.revision || state.timeline.operations?.[operationId]?.status !== 'running') {
          throw preparationConflict('timeline-changed-during-retry')
        }
        let revision = state._storageRevision
        const hint = panelHint(frame)
        if (hint && refreshPanelHint(frame, hint, await currentUpdate(state))) {
          let saved
          if (store.patchChat && Number.isSafeInteger(revision)) {
            saved = await store.patchChat(state.id, revision, [
              { op: 'set', path: ['foregroundFrames', operationId], value: frame }
            ], { source: 'foreground.prepare', returnProjection: ['id', '_storageRevision'] })
          } else {
            // An update that declines to write can still return the current Chat.
            let applied = false
            saved = await store.updateChat(state.id, current => {
              applied = current._storageRevision === revision && (Number.isSafeInteger(revision) || samePanelSnapshot(current, state))
              if (!applied) return undefined
              current.foregroundFrames[operationId] = frame
              return current
            }, { source: 'foreground.prepare' })
            if (!applied) continue
          }
          if (!saved) continue
          revision = saved._storageRevision
        }
        // Even an unchanged hint can become stale while its visibility rules are loading.
        const selected = Number.isSafeInteger(revision) && await store.readChatSlice?.(input.sessionId, [], ['id', '_storageRevision'])
        const head = selected?.chat ?? await contextForSession(input.sessionId)
        if (head?.id === state.id && head._storageRevision === revision &&
          (Number.isSafeInteger(revision) || samePanelSnapshot(head, state))) return frame
      }
      throw preparationConflict('revision-retries-exhausted')
    }
    if (!preview && isPlayMode(mode) && requestId && (userText || inputAttachments(input.userContent).length)) {
      if (!chat.messages.some(row => matchesRequestUser(row, requestId))) {
        await appendUser({ sessionId: input.sessionId, requestId, userText, userContent: input.userContent })
        chat = await contextForSession(input.sessionId)
        preparationBase = captureChatHeader(chat)
      }
    }
    let chatChanged = clearStaleStages(chat, turn)
    if (chat.foregroundError !== null && chat.foregroundError !== undefined) { chat.foregroundError = null; chatChanged = true }

    if (isPlayMode(mode)) {
      const { messages: _m, foregroundFrames: _f, cardDefinitionSnapshot: _c, worldBookVirtualState: _w, openingWorldbookSnapshot: _o, ...timelineChat } = chat
      const begun = timeline.apply({ chat: { ...timelineChat, messages: [] }, intent: { kind: 'body.begin', turn, userText } })
      chat = { ...chat, ...begun.chat, messages: chat.messages }
      foregroundOperation = begun.value
      const cachedFrame = preview ? null : rememberedFrame(chat, foregroundOperation.operationId)
      if (cachedFrame !== null) {
        if (chatChanged) await savePreparation({ source: 'foreground.prepare' })
        const activeDamper = typeof options.activeDamperRuling === 'function' ? options.activeDamperRuling(chat.id, turn) : null
        const resolvedOutcome = activeDamper?.outcome || (activeDamper?.ruling ? summarizeDamperRulingOutcome(activeDamper.ruling) : null)
        const operation = chat.timeline?.operations?.[foregroundOperation.operationId]
        if (resolvedOutcome && operation?.placeholder && JSON.stringify(resolvedOutcome) !== JSON.stringify(cachedFrame.source?.narrativeDamperOutcome ?? null)) {
          await syncPlaceholderDamper(operation.placeholder.assistantIndex, resolvedOutcome)
        }
        const frame = panelHint(cachedFrame) ? await retryPanelFrame(cachedFrame) : cachedFrame
        return { ready: true, mode, cardName: str(chat.cardName), userText: frameUserInput(frame).projectedText, frame }
      }
      chatChanged = true
      const cachedRuntimeInput = runtimeInputFor(chat, turn, userText)
      if (cachedRuntimeInput !== null) { runtimeUserText = cachedRuntimeInput; reusedRuntimeInput = true }
      else if (renderMacros !== null && runtimeUserText.includes('{{')) runtimeUserText = renderMacros(runtimeUserText, chat, input.turnMacros)
    }

    const cardPath = cardPathOf(chat)
    if (isPlayMode(mode) && cardPath === '') throw new Error('当前游玩缺少人物卡绑定，无法继续本轮。请先恢复人物卡或救援存档。')
    const card = cardPath === '' ? null : mode === 'card' ? { name: chat.cardName } : await store.readCard(cardPath, chat)
    if (cardPath !== '' && card === undefined) throw new Error('人物卡不存在: ' + cardPath)

    if (isPlayMode(mode) && !reusedRuntimeInput) {
      const extensions = Object.hasOwn(input, 'cardExtensions') ? clone(input.cardExtensions) : (typeof store.readCardExtensions === 'function' ? await store.readCardExtensions(cardPath, chat) : null)
      const regexScripts = composeTavernRegexScripts(extensions, await resolvePresetRegexScripts(chat), chat.regexOverrides?.preset)
      const promptOnly = regexScripts.filter(s => s?.promptOnly === true)
      const identity = { charName: card?.name || chat.cardName || '', macroState: chat.macroState }
      runtimeUserText = projectBackgroundInput(runtimeUserText, regexScripts.filter(s => s?.promptOnly !== true), 1, identity).text
      if (typeof options.projectUserTemplate === 'function' && runtimeUserText !== '') {
        const baselineDigest = inputVariablesDigest(chat.messages[requestUserIndex(chat.messages, requestId)])
        const projected = await options.projectUserTemplate({ chat, card, turn, text: runtimeUserText, preview })
        runtimeUserText = projected.message.text
        stageTemplateInput(chat, turn, userText, projected, baselineDigest)
      }
      const prompted = projectBackgroundInput(runtimeUserText, promptOnly, 1, identity)
      if (prompted.changed) runtimeUserText = renderMacros !== null && prompted.text.includes('{{') ? renderMacros(prompted.text, chat, input.turnMacros) : prompted.text
      rememberRuntimeInput(chat, turn, userText, runtimeUserText)
      chatChanged = true
      if (chat.promptTemplateInput?.turn === turn && typeof options.projectForegroundWorldbook !== 'function') await savePreparation({ source: 'prompt-template.input' })
    }

    let scriptReference = null
    if (mode === 'script') {
      const script = await store.readScript(cardPath)
      if (!script || !Array.isArray(script.chunks) || !script.chunks.length) throw new Error('剧本文件不存在，请重新为人物卡导入剧本')
      const scriptTurn = Number.isSafeInteger(input.storyTurn) ? input.storyTurn : turn
      const committed = commitFor(chat, scriptTurn)
      const hinted = isObj(input.priorScriptReference) && (input.priorScriptReference.ended === true || str(input.priorScriptReference.chunkId) !== '')
        ? input.priorScriptReference : null
      const rewindReference = hinted || (preview === true && committed?.scriptReference ? committed.scriptReference : null)
      if (rewindReference) {
        chat.scriptState = scripts.transition({ script, state: chat.scriptState, event: { kind: 'restore', revision: null, reference: rewindReference } }).state
        chatChanged = true
      }
      if (preview === true && rewindReference === null) {
        const frozen = findBodyRegenerationFrame(chat, scriptTurn)?.source?.regenerationState?.scriptState
        const prepared = frozen?.prepared
        const expectedText = str(input.scriptUserText).trim() || runtimeUserText
        const expectedCursor = prepared && prepared.ended !== true
          ? (Number.isInteger(prepared.cursorAfter) ? prepared.cursorAfter : (Number(prepared.cursorBefore) || 0) + 1)
          : frozen?.cursor
        if (prepared && prepared.ended !== true && Number(prepared.nativeTurn) === scriptTurn
          && str(prepared.userText).trim() === expectedText
          && Number.isSafeInteger(Number(frozen.cursor))
          && Number(expectedCursor) === Number(chat.scriptState?.cursor)) {
          chat.scriptState = clone(frozen)
          chatChanged = true
        }
      }
      const existing = chat.scriptState?.prepared
      if (existing !== null && existing !== undefined && Number(existing.nativeTurn) !== scriptTurn) {
        chat.scriptState = scripts.transition({ script, state: chat.scriptState, event: { kind: 'restore', revision: null, reference: existing } }).state
        chatChanged = true
      }
      const prior = rewindReference ? null : committed
      if (prior?.scriptReference) scriptReference = prior.scriptReference
      else {
        const prepared = scripts.transition({ script, state: chat.scriptState, event: { kind: 'prepare', userText: str(input.scriptUserText).trim() || runtimeUserText, nativeTurn: scriptTurn } })
        chat.scriptState = prepared.state; scriptReference = prepared.reference; chatChanged = chatChanged || prepared.changed
      }
    }

    if (mode === 'card') {
      const state = object(chat.workspace)
      chat.workspace = state
      const prepared = (Array.isArray(state.sourcePaths) ? state.sourcePaths : state.sourceIds || []).length > 0 ? await workspace.prepare(chat, turn) : null
      const plan = await planner.plan({ purpose: 'card', sourcePrepared: prepared })
      await store.writeChat(chat, { source: 'card.prepare' })
      return { ready: true, mode, cardName: card === null ? (str(state.draft?.name) || '卡片工作台') : card.name, text: plan.text }
    }

    let foregroundWorldBook = null
    if (typeof options.projectForegroundWorldbook === 'function') {
      await savePreparation({ source: 'foreground.prepare-worldbook' })
      foregroundWorldBook = await options.projectForegroundWorldbook({ chat, card, turn, userText: runtimeUserText, turnMacros: input.turnMacros, requestKey: foregroundOperation.operationId, signal: input.signal })
      const screenedFrom = Number(preparationBase?._storageRevision)
      if (!preview) { chat = await contextForSession(input.sessionId); if (chat) preparationBase = captureChatHeader(chat) }
      const current = chat && timeline.inspect({ chat })
      if (!current || current.branchId !== foregroundOperation.basedOn.branchId || current.revision !== foregroundOperation.basedOn.revision || current.operations[foregroundOperation.operationId]?.status !== 'running') {
        throw preparationConflict('timeline-changed-during-worldbook', { writers: chat ? store.writersSince?.(chat.id, screenedFrom) : [] })
      }
      const stage = chat.promptTemplateInput, row = chat.messages[requestUserIndex(chat.messages, requestId)]
      if (stage?.turn === turn && inputVariablesChanged(stage, row, row)) copyInputVariables(stage.message, row)
    }
    const templateWorldBook = foregroundWorldBook || await projectWorldBookTemplates({ chat, card, turn, userText: runtimeUserText })
    const scriptWorldBook = !foregroundWorldBook && typeof options.projectScriptPromptWorldbook === 'function' ? await options.projectScriptPromptWorldbook({ chat, card, turn }) : null
    const worldBookContext = foregroundWorldBook ? str(foregroundWorldBook.context) : [str(scriptWorldBook?.context).trim(), templateWorldBook?.dynamicConstants ? '' : str(templateWorldBook?.context).trim()].filter(Boolean).join('\n\n')
    if (foregroundWorldBook) {
      if (foregroundWorldBook.randomState) chat.worldBookRandomState = foregroundWorldBook.randomState
      if (foregroundWorldBook.virtualState) chat.worldBookVirtualState = foregroundWorldBook.virtualState
      if (foregroundWorldBook.reads) chat.worldBookReads = foregroundWorldBook.reads
      chat.preparedWorldBookContext = worldBookContext
      chat.preparedWorldBook = { ...foregroundWorldBook.activation, branchId: foregroundOperation.basedOn.branchId, revision: foregroundOperation.basedOn.revision }
      chat.lastWorldBookRecall = clone(chat.preparedWorldBook)
      chat.worldBookError = foregroundWorldBook.error
    }

    const plannedUserName = chat.macroState?.userName, storyTurn = Number.isSafeInteger(input.storyTurn) ? input.storyTurn : turn
    const planBody = (state, waitForGuide, variableUpdate) => {
      const templateMacros = templateWorldBook?.macroState
      const macroState = templateMacros && state.macroState?.userName !== plannedUserName ? { ...templateMacros, userName: state.macroState?.userName } : templateMacros
      return planner.plan({
        purpose: 'body', card, chat: macroState ? { ...state, macroState } : state, userText: runtimeUserText, rawUserText: userText, turnMacros: input.turnMacros,
        sessionId: input.sessionId, nativeTurn: turn, scriptReference, variableUpdate,
        guideRequest: buildGuideRequest({ stage: 'body', turn, storyTurn, beforeBody: !preview, waitForGuide, signal: input.signal }),
        worldBookContext, worldBookTitleHints: foregroundWorldBook?.titleHints
      })
    }
    const panelUpdate = isPlayMode(mode) ? await currentUpdate(chat, card) : null
    const plan = await planBody(chat, true, panelUpdate)
    const pluginSections = Object.hasOwn(input, 'pluginSections') && Array.isArray(input.pluginSections)
      ? clone(input.pluginSections)
      : (typeof options.pluginTurnContext === 'function' ? await options.pluginTurnContext({ gameId: input.sessionId, turn, input: userText, signal: input.signal }).catch(() => []) : [])
    if (action) pluginSections.push({ owner: action.owner, name: action.name, position: 'last', text: action.prompt })
    const capabilityUpdate = foregroundWorldBook && typeof options.foregroundCapabilityUpdate === 'function' ? await options.foregroundCapabilityUpdate({ chat, userText: runtimeUserText }) : null
    const source = frameSource(chat, card, foregroundOperation)
    if (debugPrefix.active) {
      source.debugDirective = debugPrefix.forceBypass
        ? { instruction: debugPrefix.instruction, mode: 'force', forceBypass: true }
        : { instruction: debugPrefix.instruction }
    }
    if (capabilityUpdate?.record) source.foregroundCapabilityUpdate = capabilityUpdate.record
    if (typeof options.prepareBodyGeneration === 'function') {
      source.bodyGeneration = await options.prepareBodyGeneration(input.sessionId, { selected: input.bodyGeneration, signal: input.signal })
    } else if (input.bodyGeneration || typeof options.bodyGeneration === 'function') {
      source.bodyGeneration = input.bodyGeneration ?? await options.bodyGeneration(input.sessionId)
    }
    if (typeof options.activeDamperRuling === 'function') {
      const activeDamper = options.activeDamperRuling(chat.id, turn)
      if (activeDamper?.ruling) source.narrativeDamper = clone(activeDamper.ruling)
      const resolvedOutcome = activeDamper?.outcome || (activeDamper?.ruling ? summarizeDamperRulingOutcome(activeDamper.ruling) : null)
      if (resolvedOutcome) { source.narrativeDamperOutcome = clone(resolvedOutcome); preparedDamperOutcome = clone(resolvedOutcome) }
    }
    source.worldBook.scriptPromptRefs = Array.isArray(scriptWorldBook?.refs) ? clone(scriptWorldBook.refs) : []
    if (typeof scriptWorldBook?.recordReads === 'function') chat.worldBookReads = scriptWorldBook.recordReads(chat.worldBookReads)
    source.worldBook.templateRefs = Array.isArray(templateWorldBook?.refs) ? clone(templateWorldBook.refs) : []
    if (foregroundWorldBook?.automaticContext) source.worldBook.automaticContext = foregroundWorldBook.automaticContext
    if (Array.isArray(foregroundWorldBook?.automaticEntries) && foregroundWorldBook.automaticEntries.length > 0) {
      source.worldBook.automaticEntries = clone(foregroundWorldBook.automaticEntries)
    }
    if (foregroundWorldBook?.virtualState) {
      const refs = foregroundWorldBook.changedVirtualRefs || [], entries = foregroundWorldBook.virtualState.entries
      source.worldBook.virtualWorldbook = {
        scope: foregroundWorldBook.virtualState.scope,
        texts: Object.fromEntries(refs.map(ref => [ref, entries[ref]?.contextText ?? entries[ref]?.text])),
        entries: Object.fromEntries(refs.map(ref => [ref, entries[ref]?.renderHash]))
      }
    }
    if (foregroundWorldBook?.variableConstantRefs?.length) source.worldBook.variableConstantRefs = foregroundWorldBook.variableConstantRefs
    source.worldBook.templateDiagnostics = Array.isArray(templateWorldBook?.diagnostics) ? clone(templateWorldBook.diagnostics) : []

    const regeneration = (state, systemPromptText) => captureBodyRegenerationSource({ chat: state, card, worldbookPrefix: foregroundWorldBook?.prefixContext ?? templateWorldBook?.prefixContext, systemPromptText })
    const preparedState = regeneration(chat, plan.systemPromptText)
    if (input.regenerationChat) preparedState.regenerationMaterials.targetBefore = true
    const buildFrame = (state, contextPlan, regenerationState) => frameBuilder.build({
      chatId: state.id, branchId: foregroundOperation.basedOn.branchId, basedOnRevision: foregroundOperation.basedOn.revision,
      operationId: foregroundOperation.operationId, turn,
      inputs: foregroundFrameInputs(contextPlan, userText, runtimeUserText,
        Object.hasOwn(input, 'runtimePresetSnapshot') ? input.runtimePresetSnapshot : resolveRuntimePresetMacros(state.runtimePresetSnapshot, {
          ...presetMacroContext(state, card), messages: state.messages, lastUserMessage: lastUserMessageOf(state, userText), ...input.turnMacros
        }).snapshot, state, pluginSections),
      source: { ...source, card: { ...source.card, systemPromptText: contextPlan.systemPromptText }, ...regenerationState }
    })
    let frame = buildFrame(chat, plan, preparedState)
    if (!preview && foregroundWorldBook?.log && typeof options.recordWorldbookRecall === 'function') {
      let receipt
      try { receipt = { recallLog: await options.recordWorldbookRecall({ chat, frame, log: foregroundWorldBook.log }) } }
      catch (error) { receipt = { recallLogError: String(error?.message || error) } }
      Object.assign(source.worldBook, receipt)
      frame = buildFrame(chat, plan, preparedState)
    }
    const { tavernScriptPrompts } = chat
    consumeScriptPrompts(chat)
    rememberFrame(chat, frame)
    if (isPlayMode(mode)) {
      frame = await saveStoryPreparation(async latest => {
        if (tavernScriptPrompts !== undefined) latest.tavernScriptPrompts = tavernScriptPrompts
        const current = regeneration(latest, plan.systemPromptText)
        const latestUpdate = await currentUpdate(latest, card)
        if (isDeepStrictEqual(latestUpdate, panelUpdate)
          && isDeepStrictEqual(current.regenerationMaterials.generationState, preparedState.regenerationMaterials.generationState)
          && isDeepStrictEqual(latest.macroState?.userName, plannedUserName)
          && isDeepStrictEqual(current.regenerationState.tavernHelperScriptVariables, preparedState.regenerationState.tavernHelperScriptVariables)) return undefined
        const refreshed = await planBody(latest, false, latestUpdate)
        return buildFrame(latest, refreshed, regeneration(latest, refreshed.systemPromptText))
      }) || frame
    } else await savePreparation({ source: 'foreground.prepare' })
    return { ready: true, mode, cardName: card.name, userText: runtimeUserText, frame }
  }

  async function saveChanges(input) {
    const chat = await store.chatForSession(input.sessionId)
    if (!chat || chat.mode !== 'card') throw new Error('人物卡只能在卡片模式中修改')
    const cardPath = cardPathOf(chat), fields = object(input.fields), rawOperations = Array.isArray(input.rawOperations) ? input.rawOperations : []
    if (!Object.keys(fields).length && !rawOperations.length) throw new Error('没有提供需要修改的字段')
    const target = str(input.path).trim() === '' ? '' : normalizeResourcePath(str(input.path).trim(), 'card')
    async function updateWithCredit(path) {
      const change = await store.updateCard(path, fields, { ts: now(), summary: '卡片 Agent 直接保存' }, rawOperations)
      if (change.changed && !hasTavernCredit(change.card?.creator_notes)) {
        await store.updateCard(path, { creator_notes: withTavernCredit(change.card?.creator_notes) }, { ts: now(), summary: '标注 DSH Tavern 合著' }, [])
      }
      return change
    }
    if (target !== '' && target !== cardPath) {
      const other = await updateWithCredit(target)
      return { saved: true, mode: 'card', path: target, changed: other.changed, createsCard: false, changedFields: other.changedFields || [] }
    }
    let result
    if (!cardPath) {
      if (rawOperations.length) throw new Error('新人物卡创建前不能修改 raw，请先创建人物卡')
      const state = object(chat.workspace)
      const change = cards.update({ kind: 'draft', card: object(state.draft), player: state.player, patch: fields })
      const next = { ...state, draft: change.card, player: change.player }
      const created = await store.createCard(chat, next)
      chat.workspace = { ...next, done: true }; chat.cardPath = created.path; chat.cardName = created.card.name
      result = { changed: true, changedFields: change.changedFields }
    } else {
      result = await updateWithCredit(cardPath)
      chat.cardName = result.card.name
    }
    if (chat.pendingCardChanges) delete chat.pendingCardChanges[String(input.turn)]
    rememberCardSave(chat, input.turn, { path: chat.cardPath, createsCard: !cardPath, changed: result.changed })
    await store.writeChat(chat, { source: 'card.save' })
    return { saved: true, mode: 'card', changed: result.changed, createsCard: !cardPath, changedFields: result.changedFields || [] }
  }

  async function stageChanges(input) {
    const chat = await store.chatForSession(input.sessionId)
    if (chat === undefined) throw new Error('当前会话没有绑定人物卡')
    const mode = chat.mode || 'story'
    if (mode !== 'card') throw new Error('人物卡只能在卡片模式中修改')
    const turn = Math.max(0, Number(input.turn) || 0)
    if (!turn) throw new Error('无法确定当前回合')
    clearStaleStages(chat, turn)
    const stages = stagedMap(chat), combined = mergeStage(object(stages[String(turn)]), input.fields, input.rawOperations)
    if (!Object.keys(combined.fields).length && !combined.rawOperations.length) throw new Error('没有提供需要修改的字段')
    let preview
    const cardPath = cardPathOf(chat)
    if (cardPath === '') {
      if (combined.rawOperations.length) throw new Error('新人物卡创建前不能修改 raw，请先创建人物卡')
      const state = object(chat.workspace)
      preview = cards.update({ kind: 'draft', card: object(state.draft), player: state.player, patch: combined.fields })
      if (preview.player !== str(state.player).trim() && !preview.changedFields.includes('player')) preview.changedFields.push('player')
      cards.create({ kind: 'draft', draft: preview.card, player: preview.player, sourcePaths: state.sourcePaths || state.sourceIds || [] })
    } else {
      const card = await store.readCard(cardPath, chat)
      if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
      preview = cards.update({ kind: 'card', card, patch: combined.fields, rawOperations: combined.rawOperations })
    }
    stages[String(turn)] = combined
    await store.writeChat(chat, { source: 'card.stage' })
    return { staged: true, mode, changed: preview.changed, createsCard: cardPath === '', changedFields: preview.changedFields }
  }

  async function finalize(input) {
    let result
    try { result = await persistFinalized(input) }
    catch (error) { options.playerActions?.finish(input, error); throw error }
    options.playerActions?.finish(input, result.saved && result.reply ? null : new Error('行动未提交，请重试'))
    if (result.saved && result.reply) await options.recordSpeakerColors?.(input.sessionId, result.reply.projectionText)
    return result
  }

  async function persistFinalized(input) {
    const scoped = input.additionalUserInputs?.length ? null : await finalizeAppend(input)
    if (scoped !== null) return scoped
    const chat = await store.chatForSession(input.sessionId)
    if (chat === undefined) return { saved: false, reason: 'unbound' }
    if (!isPlayMode(chat.mode || 'story') || typeof store.updateChat !== 'function') {
      return finalizeSnapshot(input, chat, (value, metadata) => store.writeChat(value, metadata))
    }
    const expectedTimeline = { branchId: chat.timeline?.branchId, revision: chat.timeline?.revision }
    const metadata = { source: 'foreground.commit' }
    let result = { saved: false, reason: 'unbound' }
    await store.updateChat(chat.id, async current => {
      let next
      result = await finalizeSnapshot(input, current, async (value, details) => { next = value; Object.assign(metadata, details) }, expectedTimeline)
      return next
    }, metadata)
    return result
  }

  async function finalizeAppend(input) {
    if (typeof store.readChatSlice !== 'function' || typeof store.patchChat !== 'function') return null
    let expectedTimeline
    for (let attempt = 0; attempt < 3; attempt++) {
      const selected = await store.readChatSlice(input.sessionId, []), before = selected?.chat
      if (!before || !selected.denseMessages || !isPlayMode(before.mode || 'story') || before.timeline?.schemaVersion !== 1
        || !Array.isArray(before.timeline.checkpoints)
        || Object.values(before.timeline.operations || {}).some(op => op?.kind === 'body' && op.status === 'foreground-completed')) return null
      const revision = before._storageRevision, count = selected.messageCount
      expectedTimeline ??= { branchId: before.timeline.branchId, revision: before.timeline.revision }
      let stale = false
      async function readRows(indices) {
        const rows = await store.readChatSlice(input.sessionId, indices, ['id', '_storageRevision'])
        if (!rows?.denseMessages || rows.chat.id !== before.id || rows.chat._storageRevision !== revision) { stale = true; return [] }
        return rows.chat.messages
      }
      async function* recentRows() {
        for (let end = count, size = 8; end > 0; end -= size, size = Math.min(size * 8, 512)) {
          const start = Math.max(0, end - size)
          const rows = await readRows(Array.from({ length: end - start }, (_, i) => start + i))
          if (stale) return
          yield { start, rows }
        }
      }
      let requestRow
      let checkedRequest = false
      const history = {
        userMessage: async index => (await readRows([index]))[0],
        requestUser: async requestId => {
          if (!checkedRequest) {
            checkedRequest = true
            for await (const { start, rows } of recentRows()) {
              const offset = rows.findLastIndex(row => matchesRequestUser(row, requestId))
              if (offset >= 0) { requestRow = { index: start + offset, row: rows[offset] }; break }
            }
          }
          return requestRow
        },
        previousVariables: async () => {
          for await (const { rows } of recentRows()) {
            const found = lastTavernHelperVariables(rows)
            if (found !== undefined) return found
          }
        },
        damperSnapshot: async excludeIndex => {
          let plain
          for await (const { start, rows } of recentRows()) {
            const state = readDamperStateSnapshot({ messages: rows }, { excludeAssistantIndex: excludeIndex - start, defaultForPlain: false })
            if (state.kind === 'mvu') return state
            if (state.kind === 'plain-fallback') plain ??= state
          }
          const header = readDamperStateSnapshot(before)
          return header.kind === 'mvu' ? header : plain ?? header
        }
      }
      let next, metadata
      const result = await finalizeSnapshot(input, { ...captureChatHeader(before), messages: [] }, async (value, details) => { next = value; metadata = details }, expectedTimeline, history)
      if (stale) continue
      if (next === undefined) return result
      const { messages, ...head } = next
      const changes = diffJson({ ...before, messages: [] }, { ...head, messages: [] }).filter(c => !storageStamp(c))
      if (changes.some(c => c.path[0] === 'messages' || c.path[0] === 'id')) return null
      const placeholder = before.timeline?.operations?.[metadata?.operationId]?.placeholder
      if (placeholder) {
        const withUser = validMessageIndex(placeholder.userIndex)
        if (!validMessageIndex(placeholder.assistantIndex) || messages.length !== (withUser ? 2 : 1)) return null
        if (withUser) changes.push({ op: 'set', path: ['messages', placeholder.userIndex], value: messages[0] })
        changes.push({ op: 'set', path: ['messages', placeholder.assistantIndex], value: messages[messages.length - 1] })
      } else if (messages.length) {
        let items = messages
        const inputRequestId = messages[0]?.role === 'user' ? str(messages[0].source?.rpcId).trim() : ''
        if (inputRequestId) {
          const existing = await history.requestUser(inputRequestId)
          if (stale) continue
          if (existing) {
            changes.push({ op: 'set', path: ['messages', existing.index], value: messages[0] })
            items = messages.slice(1)
          }
        }
        if (items.length) changes.push({ op: 'splice', path: ['messages'], index: count, deleteCount: 0, items })
      }
      if (await store.patchChat(before.id, revision, changes, { ...metadata, returnProjection: ['id', '_storageRevision'] })) return result
    }
    return null
  }

  async function finalizeSnapshot(input, chat, writeChat, expectedTimeline, history) {
    const turn = Math.max(0, Number(input.turn) || 0)
    if (isDetachedRegen(chat)) return { saved: false, detached: true, mode: chat.mode || 'story', changed: false }
    const requestId = str(input.requestId).trim(), requestCommit = commitForRequest(chat, requestId)
    if (requestCommit !== null) return { saved: true, duplicate: true, committedTurn: Math.max(0, Number(requestCommit.turn) || 0), mode: chat.mode || 'story', changed: requestCommit.changed === true }
    const prior = commitFor(chat, turn)
    if (prior !== null) return { saved: true, duplicate: true, mode: chat.mode || 'story', changed: prior.changed === true }
    if (expectedTimeline && (chat.timeline?.branchId !== expectedTimeline.branchId || Number(chat.timeline?.revision || 0) < Number(expectedTimeline.revision || 0))) {
      throw new Error('正文生成期间剧情状态已变化，本轮结果已作废')
    }
    const userText = str(input.userText).trim(), attachments = inputAttachments(input.userContent), mode = chat.mode || 'story'
    const seenRequests = new Set(requestId ? [requestId] : [])
    const additionalUsers = (input.additionalUserInputs || []).flatMap(message => {
      const rpcId = str(message.source?.rpcId).trim()
      if (rpcId && (seenRequests.has(rpcId) || commitForRequest(chat, rpcId))) return []
      if (rpcId) seenRequests.add(rpcId)
      const content = Array.isArray(message.content) ? message.content : []
      const text = content.filter(block => block?.type === 'text').map(block => str(block.text)).join('\n').trim()
      const files = inputAttachments(content)
      if (!text && !files.length) return []
      return [{
        role: 'user', text, native: true, inputTurn: turn, ts: now(),
        ...(rpcId ? { source: { kind: 'user', rpcId } } : { id: message.id }),
        ...(files.length ? { inputAttachments: files } : {})
      }]
    })
    const rawAssistantText = str(input.assistantText).trim()
    const frame = Object.values(chat.foregroundFrames || {}).findLast(i => Number(i.turn) === turn)
    const pluginBody = input.pluginBodyGeneration === true || frame?.source?.bodyGeneration?.mode?.startsWith('plugin-')
    const hostRegex = pluginBody && frame?.source?.bodyGeneration?.hostRegex === true
    const generated = pluginBody ? chat.timeline?.operations?.[frame?.operationId]?.bodyGeneration : null
    if (pluginBody && (generated?.status !== 'ready' || generated.receipt?.text?.trim() !== rawAssistantText)) throw new Error('本轮未取得有效的插件正文，不能保存或自动补记')

    const extractedForegroundChoices = mode === 'story'
      ? await (options.extractForegroundChoices || extractForegroundStoryChoices)(stripStyleReferenceMarkup(rawAssistantText), { card: { name: chat.cardName }, chat })
      : { proseText: rawAssistantText, choices: null, hadTag: false }
    const sourceText = str(extractedForegroundChoices.proseText).trim()
    let assistantText = sourceText, previousMvuVariables, operation, currentUser, preserveInputVariables = false
    let reply = { sourceText, projectionText: sourceText, sessionText: sourceText, displayText: sourceText, displayMode: 'markdown', displayParts: [{ kind: 'markdown', text: sourceText }], warnings: [] }

    if (isPlayMode(mode)) {
      operation = runningBodyOp(chat, turn)
      const placeholder = chat.timeline?.operations?.[operation?.id]?.placeholder, userIndex = placeholder?.userIndex
      const template = chat.promptTemplateInput?.turn === turn ? chat.promptTemplateInput : null
      if (validMessageIndex(userIndex) || requestId) {
        const row = validMessageIndex(userIndex)
          ? history ? await history.userMessage(userIndex) : chat.messages[userIndex]
          : history ? (await history.requestUser(requestId))?.row : chat.messages[requestUserIndex(chat.messages, requestId)]
        if (row?.role === 'user' && row.placeholder === true && (!requestId || row.source?.rpcId === requestId)) currentUser = row
      }
      preserveInputVariables = Boolean(currentUser && (placeholder?.inputVariablesDigest ? inputVariablesDigest(currentUser) !== placeholder.inputVariablesDigest : Array.isArray(currentUser.variables)))
      if (!pluginBody && renderMacros !== null && assistantText.includes('{{')) assistantText = renderMacros(assistantText, chat)
      previousMvuVariables = preserveInputVariables ? lastTavernHelperVariables([currentUser], undefined, { includePlaceholder: true })
        : template ? lastTavernHelperVariables([template.message], undefined, { includePlaceholder: true })
        : history ? await history.previousVariables() ?? lastTavernHelperVariables([], chat.variables) : lastTavernHelperVariables(chat.messages, chat.variables)
      const extensions = typeof store.readCardExtensions === 'function' ? await store.readCardExtensions(cardPathOf(chat), chat) : null
      const regexScripts = composeTavernRegexScripts(extensions, await resolvePresetRegexScripts(chat), chat.regexOverrides?.preset)
      const identity = { charName: chat.cardName, macroState: chat.macroState }
      reply = pluginBody
        ? await projectPluginBody(sourceText, { ...identity, hostRegex, regexScripts, pluginRegexScripts: generated?.regexScripts, projectionWarning: generated?.projectionWarning })
        : projectReply(sourceText, { ...identity, projectionText: assistantText, regexScripts, placement: 2, isEdit: false, depth: 0 })
      assistantText = str(reply.sessionText).trim()
    }
    if (assistantText === '') throw new Error('本轮最终回复为空，无法保存酒馆状态')
    const stage = takeStage(chat, turn)
    const savedThisTurn = Number(chat.lastCardSave?.turn) === turn ? chat.lastCardSave : null
    const savedChanged = savedThisTurn !== null && (savedThisTurn.changed === true || savedThisTurn.createsCard === true)
    const cardPath = cardPathOf(chat)

    if (mode === 'card') {
      let changed = savedChanged, created = null
      if (cardPath === '') {
        const state = object(chat.workspace), hasCardChanges = Object.keys(object(stage.fields)).length > 0
        if (hasCardChanges) {
          const draftChange = cards.update({ kind: 'draft', card: object(state.draft), player: state.player, patch: stage.fields })
          state.draft = draftChange.card; state.player = draftChange.player; chat.workspace = state
          changed = draftChange.changed || changed
        }
        created = hasCardChanges ? await store.createCard(chat, state) : null
        if (created !== null) { chat.cardPath = created.path; chat.cardName = created.card.name; state.done = true; changed = true }
        chat.cardName = created === null ? (str(state.draft?.name) || '卡片工作台') : created.card.name
      } else if (Object.keys(object(stage.fields)).length > 0 || (Array.isArray(stage.rawOperations) && stage.rawOperations.length > 0)) {
        const result = await store.updateCard(cardPath, object(stage.fields), { ts: now(), instruction: userText, summary: '通过卡片模式设定对话更新人物卡' }, Array.isArray(stage.rawOperations) ? stage.rawOperations : [])
        changed = result.changed || changed
        chat.cardName = result.card.name
      }
      workspace.commit(chat, turn)
      // Card rounds are rows of the native chat too: the row plan anchors each
      // round by its DSH turn, so a floor saved without one is treated as drift
      // and the newest native turn is hidden once the stream ends.
      if (userText !== '' || attachments.length) chat.messages.push({
        role: 'user', text: userText, ts: now(), native: true, turn,
        ...(requestId ? { source: { kind: 'user', rpcId: requestId } } : {}),
        ...(attachments.length ? { inputAttachments: attachments } : {})
      })
      chat.messages.push({ role: 'assistant', text: assistantText, ts: now(), native: true, turn, changed })
      chat.foregroundError = null
      rememberCommit(chat, turn, { mode, userText, requestId, changed }, null, now)
      await writeChat(chat, { source: 'card.commit' })
      return { saved: true, mode, changed, chatId: chat.id, cardName: chat.cardName, ...(cardPath === '' ? { createdCard: created === null ? null : { path: created.path, name: created.card.name } } : {}) }
    }

    const action = options.playerActions?.actionFor(input, chat, previousMvuVariables, true)
    if (operation === undefined && input.adopt === true) {
      const begun = timeline.apply({ chat, intent: { kind: 'body.begin', turn, userText } })
      chat = begun.chat; operation = chat.timeline.operations[begun.value.operationId]
    }
    if (operation === undefined) throw new Error('找不到本轮正文 operation，请重新生成本轮正文')
    const liveOperation = chat.timeline?.operations?.[operation.id], placeholder = liveOperation?.placeholder || null
    if (liveOperation) delete liveOperation.placeholder
    const before = {
      ledger: null,
      preparedWorldBookContext: str(chat.preparedWorldBookContext),
      preparedWorldBook: clone(chat.preparedWorldBook === undefined ? null : chat.preparedWorldBook)
    }
    let scriptReference = null, playScript = null
    if (mode === 'script') {
      playScript = await store.readScript(cardPathOf(chat))
      if (!playScript || !Array.isArray(playScript.chunks) || !playScript.chunks.length) throw new Error('剧本文件不存在，请重新为人物卡导入剧本')
    }
    const adopted = input.adopt === true
    const activeDamperEntry = !adopted && typeof options.activeDamperRuling === 'function' ? options.activeDamperRuling(chat.id, turn) : null
    const latestDamperFrameSource = !adopted ? Object.values(chat.foregroundFrames || {}).filter(i => i?.kind === 'foreground' && Number(i.turn) === Number(turn)).at(-1)?.source || null : null
    const persistedDamper = activeDamperEntry?.ruling || latestDamperFrameSource?.narrativeDamper || null
    const excludeAssistantIndex = validMessageIndex(placeholder?.assistantIndex) ? placeholder.assistantIndex : -1
    const priorScopedDamper = history && persistedDamper && persistedDamper.fallbackStateForPlainCards !== false && !usesOfficialMvu(chat)
      ? await history.damperSnapshot(excludeAssistantIndex)
      : null
    const completed = timeline.complete({
      chat, operationId: operation.id, basedOn: operation.basedOn, outcome: { status: 'success' },
      apply(draft) {
        if (mode === 'script') {
          const committed = scripts.transition({ script: playScript, state: draft.scriptState, event: { kind: 'commit', userText: input.projectedUserText ?? userText, nativeTurn: turn } })
          draft.scriptState = committed.state; scriptReference = committed.reference; before.scriptRevision = committed.revision
        }
        if (userText !== '' || attachments.length) {
          const savedAttachments = attachments.length ? attachments : currentUser?.inputAttachments
          const userMessage = {
            role: 'user', text: userText, ts: now(), native: true,
            ...(additionalUsers.length ? { inputTurn: turn } : {}),
            ...(requestId ? { source: { kind: 'user', rpcId: requestId } } : {}),
            ...(savedAttachments?.length ? { inputAttachments: clone(savedAttachments) } : {})
          }
          if (previousMvuVariables !== undefined) Object.assign(userMessage, { swipeId: 0, swipes: [userText], variables: [clone(previousMvuVariables)] })
          if (draft.promptTemplateInput?.turn === turn) Object.assign(userMessage, clone(draft.promptTemplateInput.message), { templateInputSource: userText })
          if (preserveInputVariables) copyInputVariables(userMessage, currentUser)
          if (currentUser?.messageUid) userMessage.messageUid = currentUser.messageUid
          if (draft.pendingOpeningMessageVariables) {
            const saved = clone(draft.pendingOpeningMessageVariables)
            const base = isObj(userMessage.variables?.[0]) ? clone(userMessage.variables[0]) : {}
            const merged = { ...base, ...saved, ...(base.stat_data || saved.stat_data ? { stat_data: { ...(base.stat_data || {}), ...(saved.stat_data || {}) } } : {}) }
            Object.assign(userMessage, { swipeId: 0, swipes: [userText], variables: [merged] })
            delete draft.pendingOpeningMessageVariables
          }
          if (action) userMessage.playerActionId = action.requestId
          commitUserMessageRow(draft, placeholder, userMessage)
        }
        delete draft.promptTemplateInput
        const persistedToolResults = !adopted ? normalizeForegroundToolResults(input.foregroundToolResults) : []
        const pluginResults = !adopted && !input.incomplete ? bindForegroundPluginResults(input.pluginResults, chat) : []
        const persistedWorldbookEntries = !adopted
          ? mergeWorldbookHistoryEntries(
              frame?.source?.worldBook?.automaticEntries,
              input.worldbookReadEntries,
              activeHistoryWorldbookEntries(draft)
            )
          : []
        const assistantMessage = {
          ...(action ? { playerAction: action } : {}),
          role: 'assistant', ...replyProse(reply.sourceText, { ...reply, sessionText: assistantText }), displayMode: 'html',
          messageUid: randomUUID(),
          ...(adopted ? {} : { stagePageVersion: 2 }), ts: now(), native: true, turn,
          ...(pluginBody ? { bodyRegenerationProcessed: true } : {}),
          ...(hostRegex ? { bodyHostRegexApplied: true } : {}),
          ...(generated?.regexScripts !== undefined || generated?.projectionWarning ? { bodyPluginProjection: true } : {}),
          ...(persistedToolResults.length > 0 ? { foregroundToolResults: persistedToolResults } : {}),
          ...(pluginResults.length > 0 ? { toolSettlementResults: pluginResults } : {}),
          ...(persistedWorldbookEntries.length > 0 ? { worldbookEntries: persistedWorldbookEntries } : {}),
          ...(input.incomplete === true ? { incomplete: true, incompleteReason: str(input.incompleteReason) || '这次生成被中断，保留了已生成的部分正文' } : {}),
          ...(validAnchor(input.nativeAnchor) && input.nativeAnchor.turn === turn ? { nativeAnchor: { ...input.nativeAnchor } } : {})
        }
        let persistedDamperOutcome = activeDamperEntry?.outcome || latestDamperFrameSource?.narrativeDamperOutcome || (persistedDamper ? summarizeDamperRulingOutcome(persistedDamper) : null)
        if (usesOfficialMvu(draft)) Object.assign(assistantMessage, {
          swipeId: 0, swipes: [str(reply.projectionText)], variables: [clone(previousMvuVariables || {})],
          mvu: adopted ? { pending: false, modified: false, diagnostics: [{ message: '这一轮补记自模型上下文，当时的变量变化未结算' }], events: [] }
            : { pending: true, modified: false, diagnostics: [], events: [] }
        })
        else if (!adopted && persistedDamper && persistedDamper.fallbackStateForPlainCards !== false) {
          const draftState = readDamperStateSnapshot(draft, { excludeAssistantIndex: history ? -1 : excludeAssistantIndex })
          const priorPlain = draftState.kind === 'mvu' ? draftState : priorScopedDamper ?? draftState
          if (priorPlain.kind === 'plain-fallback') {
            const nextPlain = nextPlainDamperState(priorPlain.data, persistedDamper)
            assistantMessage.damperState = [nextPlain]
            if (persistedDamperOutcome) persistedDamperOutcome = { ...clone(persistedDamperOutcome), plainState: { before: clone(priorPlain.data), after: clone(nextPlain) } }
          }
        }
        if (!adopted && persistedDamperOutcome) assistantMessage.narrativeDamper = [clone(persistedDamperOutcome)]
        commitMessageRow(draft, placeholder?.assistantIndex, assistantMessage)
        if (additionalUsers.length) {
          // Replace provisional rows left by old clients at the admitted position.
          const stale = new Set(additionalUsers.map(row => row.source?.rpcId).filter(Boolean))
          draft.messages = draft.messages.filter(row => !(row.placeholder && row.role === 'user' && stale.has(row.source?.rpcId)))
          draft.messages.splice(draft.messages.indexOf(assistantMessage), 0, ...additionalUsers)
        }
        if (!adopted) { draft.settleStatus = 'pending'; draft.settleError = null }
        draft.foregroundError = null
        draft.presentationWarnings = Array.isArray(reply.warnings) ? clone(reply.warnings) : []
        const coordinates = additionalUsers.length
          ? { messageIndex: draft.messages.indexOf(assistantMessage), additionalRequestIds: additionalUsers.map(row => row.source?.rpcId).filter(Boolean) }
          : placeholder ? { messageIndex: placeholder.assistantIndex, userIndex: placeholder.userIndex } : {}
        rememberCommit(draft, turn, { mode, userText, requestId, scriptReference, ...coordinates }, before, now)
      }
    })
    chat = completed.chat
    if (completed.value.status !== 'committed') throw new Error('正文生成期间剧情状态已变化，本轮结果已作废')
    if (input.adopt !== true) {
      const messageId = str(input.replyMessageId)
      if (extractedForegroundChoices.choices && messageId !== '') {
        chat.candidates = {
          messageId, choices: extractedForegroundChoices.choices, generatedAt: now(), script: undefined,
          requestId: requestId ? 'fg-choices-' + requestId : 'fg-choices-' + turn, operationId: operation.id,
          traceSessionId: str(input.sessionId), traceSessionIds: str(input.sessionId) ? [str(input.sessionId)] : [],
          traceMode: 'one-shot', basedOn: { branchId: chat.timeline.branchId, revision: chat.timeline.revision }
        }
      } else if (chat.candidates) delete chat.candidates
    }
    await writeChat(chat, { source: 'foreground.commit', operationId: operation.id })
    return { saved: true, mode, changed: false, chatId: chat.id, cardName: chat.cardName, reply, candidates: chat.candidates || null }
  }

  async function recordFailure(input) {
    options.playerActions?.finish(input, new Error(input.message || '正文生成失败，行动未提交'))
    const target = await store.chatForSession(input.sessionId)
    if (target === undefined || isDetachedRegen(target)) return false
    const turn = Math.max(0, Number(input.turn) || 0)
    if (target.foregroundError && Number(target.foregroundError.turn) === turn) return false
    const failureRecord = {
      turn, requestId: str(input.requestId).trim(), code: str(input.code).trim() || 'foreground-failed',
      message: str(input.message).trim() || '前台正文生成失败，请重新生成本轮正文。',
      ...(input.failure ? { failure: bodyGenerationFailure(input.failure) } : {}), at: now()
    }
    const applyFailure = chat => {
      if (isDetachedRegen(chat) || (chat.foregroundError && Number(chat.foregroundError.turn) === turn)) return undefined
      chat.foregroundError = failureRecord
      if (isPlayMode(chat.mode || 'story')) {
        const op = runningBodyOp(chat, turn)
        if (op !== undefined) {
          chat = timeline.complete({ chat, operationId: op.id, basedOn: op.basedOn, outcome: { status: 'failed' } }).chat
          retireUncommittedBodyPlaceholders(chat, [op])
        }
      }
      return chat
    }
    if (typeof store.updateChat === 'function') {
      let recorded = false
      await store.updateChat(target.id, current => { const next = applyFailure(current); if (!next) return undefined; recorded = true; return next }, { source: 'foreground.failure' })
      return recorded
    }
    const next = applyFailure(target)
    if (!next) return false
    await store.writeChat(next, { source: 'foreground.failure' })
    return true
  }

  async function discard(input) {
    options.playerActions?.finish(input, new Error('正文生成已停止，行动未提交'))
    const target = await store.chatForSession(input.sessionId)
    if (target === undefined || isDetachedRegen(target)) return false
    const turn = Math.max(0, Number(input.turn) || 0)
    let changed = false
    await store.updateChat(target.id, async chat => {
      const stages = stagedMap(chat)
      if (Object.hasOwn(stages, String(turn))) { delete stages[String(turn)]; changed = true }
      const mode = chat.mode || 'story'
      if (mode === 'script' && chat.scriptState?.prepared && Number(chat.scriptState.prepared.nativeTurn) === turn) {
        const script = await store.readScript(cardPathOf(chat))
        if (script && Array.isArray(script.chunks)) {
          chat.scriptState = scripts.transition({ script, state: chat.scriptState, event: { kind: 'restore', revision: null, reference: chat.scriptState.prepared } }).state
          changed = true
        }
      }
      if (chat.promptTemplateInput?.turn === turn) { restoreTemplateInput(chat); changed = true }
      if (mode === 'card' && chat.workspace?.prepared && Number(chat.workspace.prepared.nativeTurn) === turn) { chat.workspace.prepared = null; changed = true }
      if (isPlayMode(mode)) {
        const ops = Object.values(timeline.inspect({ chat }).operations)
        const running = ops.filter(i => i.kind === 'body' && i.status === 'running' && Number(i.turn) <= turn)
        if (running.length) {
          for (const op of running) {
            if (Number(op.turn) === turn) chat = timeline.complete({ chat, operationId: op.id, basedOn: op.basedOn, outcome: { status: 'failed' } }).chat
            else closeBodyOperationAsTerminal(chat.timeline?.operations?.[op.id], { now, fallbackStatus: 'cancelled', interruptError: '清理未完成回合时已中止旧的正文操作' })
          }
          retireUncommittedBodyPlaceholders(chat, running)
          changed = true
        } else {
          const failedOp = ops.find(i => i.kind === 'body' && i.status === 'failed' && Number(i.turn) === turn)
          if (retireUncommittedBodyPlaceholders(chat, failedOp ? [failedOp] : [])) changed = true
        }
      }
      return changed ? chat : undefined
    }, { source: 'foreground.discard' })
    return changed
  }

  async function foregroundTools(sessionId, bodyGeneration) {
    const chat = store.headerForSession
      ? await store.headerForSession(sessionId, ['mode', 'cardPath', 'usedModTools', 'webSearchEnabled', 'storyOutputToolCall', 'disabledForegroundTools', 'backgroundTasks'])
      : await (store.stateForSession || store.chatForSession)(sessionId)
    if (!chat) return { visible: [], callable: [] }
    const mode = chat.mode || 'story', bodyMode = (bodyGeneration ?? await options.bodyGeneration?.(sessionId))?.mode, pluginGeneration = bodyMode?.startsWith('plugin-')
    const outputToolCall = !pluginGeneration && (await options.storyToolCall?.(chat)) === true
    const inputToolCall = (await options.storyInputToolCall?.()) === true
    const storyTools = storyToolCallEnabled(chat, outputToolCall || inputToolCall) ? [STORY_SUBMIT_TOOL_NAME] : []
    const provider = typeof options.providerForSession === 'function' ? await options.providerForSession(sessionId) : ''
    if (storyToolCallEnabled(chat, inputToolCall) && ((await options.historyLayout?.()) === 'envelope' || provider === 'antigravity')) {
      storyTools.push(STORY_CONTEXT_TOOL_NAME)
    }
    if (pluginGeneration && isPlayMode(mode)) storyTools.push(STORY_GENERATE_TOOL_NAME)
    if (mode === 'card') {
      const names = [...CARD_MEMORY_TOOLS, 'web_search', 'web_fetch', shellToolName, ...dshFileToolNames, 'skill', 'tavern_read_skill_reference', 'tavern_read_skill', 'tavern_save_skill', ...cordisToolNames, 'tavern_json', 'tavern_apply_mvu', 'tavern_read_play_chat', ...WORKBENCH_RUNTIME_TOOLS, 'tavern_style_reference', 'tavern_set_card_cover']
      return { visible: names, callable: names }
    }
    const modTools = [], replayOnly = new Set(), cardOffer = await options.cardOffer?.(chat)
    for (const tool of options.modTools || []) {
      const from = cardOffer?.(tool) ?? null
      const offered = from === 'card' || (from === null && await options.modEnabled?.(tool.modId, chat.cardPath) === true)
      if (offered || (chat.usedModTools || []).includes(tool.name)) modTools.push(tool.name)
      if (!offered) replayOnly.add(tool.name)
    }
    const foregroundPolicy = isPlayMode(mode) && typeof options.mvuForegroundPolicyFor === 'function'
      ? await options.mvuForegroundPolicyFor(chat, sessionId).catch(() => null)
      : null
    const hideVariableDirectory = foregroundPolicy?.hideDirectory === true
    const names = playToolNames({ mode, webSearchEnabled: chat.webSearchEnabled, modTools, storyTools, hideVariableDirectory })
    const disabled = new Set(normalizeDisabledForegroundTools(chat.disabledForegroundTools))
    if (bodyMode === 'plugin-direct') disabled.delete(STORY_GENERATE_TOOL_NAME)
    if (bodyMode === 'plugin-tool-call' && disabled.has(STORY_GENERATE_TOOL_NAME)) throw new Error('已选择插件生成正文，但本局禁用了正文生成工具')
    const visible = names.filter(name => !disabled.has(name))
    return { visible, callable: visible.filter(name => !replayOnly.has(name)) }
  }

  async function modeFor(sessionId) {
    const chat = store.headerForSession ? await store.headerForSession(sessionId, ['mode']) : await (store.stateForSession || store.chatForSession)(sessionId)
    return chat ? (chat.mode || 'story') : null
  }

  return Object.freeze({
    appendUser, prepare, preview: input => prepare({ ...(input || {}), preview: true }),
    saveChanges, stageChanges, finalize, recordFailure, discard,
    visibleTools: async (sessionId, bodyGeneration) => (await foregroundTools(sessionId, bodyGeneration)).visible,
    callableTools: async sessionId => (await foregroundTools(sessionId)).callable,
    modeFor
  })
}
