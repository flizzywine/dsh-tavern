import { replyBody } from './round-body.js'
import { worldBookDisplayName } from './worldbook-resource.js'
import { planTranscriptWindow, repairCardFloorTurns } from './transcript-row-plan.js'
import { createInputFieldsProjection } from './input-fields-projection.js'
import { createScopedMessages } from './scoped-messages.js'
import { createSessionStateView, settlementTurn } from './chat-session-state.js'
import { rescueHistoryNotice } from './chat-history-rescue.js'
import { createIncrementalReplyView } from './incremental-reply-view.js'
import { sessionOpeningDescriptor } from './session-opening.js'
import { composeTavernRegexScripts } from './card-extension-reading.js'
import { applyRegexOverrides } from './regex-manager.js'
import { TAVERN_COMPATIBILITY_CAPABILITIES } from './tavern-compatibility-diagnostics.js'
import { assistantResultForTurn } from './session-turn-result.js'
import { forkTurnsByMessageId as forkTargetsFromSession, forkTurnsByMessageIdFromChat } from './conversation-fork-targets.js'
import { projectTavernHelperContext, projectTavernHelperWindow, HELPER_MESSAGE_COLD_WINDOW } from './tavern-helper-context.js'
import { projectTavernHelperWorldbook } from './tavern-helper-worldbook.js'
import { projectTavernHelperScripts, hasTavernScriptRuntime } from './tavern-helper-scripts.js'
import { OFFICIAL_MVU_VERSION } from './official-mvu-assets.js'
import { projectRuntimeReply } from './runtime-content-projection.js'
import { userInputEditsOf } from './input-floor.js'
import { inputEventForTurn, inputKind, isFailedTurnEnd, isNewTurnInput } from './session-turn-input.js'
import { sessionEvents } from './session-events.js'
import { normalizeAvatarUrl } from './avatar-macros.js'

// Read inputs for the status/body/Helper projection, not director or playback archives.
// Keep authored Helper plugin data and variables intact; scripts consume those verbatim.
export const sessionViewMessageFields = Object.freeze([
  'id', 'messageUid', 'role', 'turn', 'greeting', 'name', 'tavernRole', 'tavernHidden',
  'sourceText', 'projectionText', 'text', 'displayText', 'displayMode', 'projectionVersion', 'projectionWarnings',
  // Sidebar origin uses frame receipts, not the external DOM/console capture.
  'displayRuntime.frames',
  'stagePageVersion', 'openingChoiceId', 'openingSelectionRevision', 'voiceBackfill', 'swipeId', 'swipes', 'variables', 'tavernPluginData', 'mvu', 'mvuBaseline.swipeId', 'narrativeDamper', 'damperState',
  'polished', 'polishedFrom',
  'native', 'nativeAnchor', 'inputTurn', 'placeholder', 'bodyEdit', 'bodyRegenerationProcessed', 'bodyHostRegexApplied', 'bodyPluginProjection', 'importSource', 'templateHistoryEdit', 'templateInputSource'
])

// Production opening windows are read-only projections (frozen message rows and array).
// Share this builder with tests so fixtures exercise the same immutability contract.
export function openingWindowReadOptions({ limit, from, requirePartial } = {}) {
  return {
    ...(limit !== undefined ? { limit } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(requirePartial !== undefined ? { requirePartial } : {}),
    messageFields: sessionViewMessageFields,
    readOnly: true
  }
}

const NO_STAGE = Object.freeze({dialogue: false, stage: false})

/** Own projection caches and field assembly for full, dirty, cached and bounded views. */
export function createSessionViewProjection({
  readChanges, scheduleTemplateSync, warmCandidates, requestPerformance, readTavernSettings, readScript,
  scriptContinuity, groupOfMode, tavernExtensionSettings, readCardExtensions, tavernRemoteAssets,
  liveCardUpdate, activityOf, cardUpdateStatus, agentRegistry, str, sessionResources, worldBooks,
  sessionDebugEvidence, cardViewOf, readCardImageProjection, projectPhoneChat,
  readPromptTemplateGlobalVariables, sessionStore, readChatCard, workspaceViewOf, helperHistoryAccess,
  readLiveCardStage = async () => null, stageReadScope = () => false, readStageChat,
  readCardStageMode = async () => NO_STAGE, readCardResourceVersions = async () => null,
  readSettingsVersion = async () => '', readGlobalVariablesVersion = async () => '',
  readChatModel = null,
  hasCardImage = async () => false
}) {
  const inputFieldsProjection = createInputFieldsProjection()
  const incrementalReplyView = createIncrementalReplyView({ readChanges })
  const mvuVisibilityByCardPath = new Map()
  async function projectReplyImages(cardPath, display) {
    const project = cardPath && await readCardImageProjection?.(cardPath)
    return project ? { ...display, projections: project(display.projections), statusViews: project(display.statusViews) } : display
  }
  // These files supply the story view's settings, regex, Helper config and
  // global variables. Their versions can be read without materializing floors.
  async function storyVersion(chat) {
    const stageMode = chat.cardPath && chat.mode !== 'card' ? readCardStageMode(chat.cardPath) : NO_STAGE
    return JSON.stringify(await Promise.all([
      readCardResourceVersions(chat), readSettingsVersion(), tavernExtensionSettings.version?.(),
      readGlobalVariablesVersion(), stageMode
    ]))
  }
  function rememberCardMvuVisibility(cardPath, visibility) {
    const key = str(cardPath)
    if (!key) return
    if (visibility && typeof visibility === 'object' && Object.keys(visibility).length) mvuVisibilityByCardPath.set(key, visibility)
    else mvuVisibilityByCardPath.delete(key)
  }
  function visibilityOf(chat) {
    return mvuVisibilityByCardPath.get(str(chat?.cardPath)) || chat?.mvuVisibility || chat?.mvu?.visibility || null
  }
  const replyExtensionsPending = new Map()
  async function replyExtensions(chat, settings) {
    const rev = Number.isSafeInteger(chat._storageRevision) ? chat._storageRevision
      : (Number.isSafeInteger(chat.windowRevision) ? chat.windowRevision : -1)
    const key = rev >= 0 ? JSON.stringify([
      str(chat.cardPath), str(chat.id), rev, Number(chat.cardContextRevision) || 0,
      chat.cardDefinitionSnapshot ? 1 : 0, chat.regexOverrides || null, settings || null
    ]) : ''
    if (key) {
      const inflight = replyExtensionsPending.get(key)
      if (inflight) return inflight
    }
    const work = (async () => {
      const extensions = await requestPerformance.stage('cardExtensions', () => readCardExtensions(chat.cardPath, chat, settings)) || {regexScripts:[],helperScripts:[]}
      rememberCardMvuVisibility(chat.cardPath, extensions.mvuVisibility)
      const pinned = await requestPerformance.stage('remoteAssets', () => tavernRemoteAssets.pinExtensions(extensions))
      return {...extensions, helperScripts:pinned.helperScripts, regexScripts:pinned.regexScripts,
        remoteAssetDiagnostics:pinned.diagnostics, remoteAssetPins:pinned.pins}
    })()
    if (!key) return work
    replyExtensionsPending.set(key, work)
    try { return await work }
    finally { if (replyExtensionsPending.get(key) === work) replyExtensionsPending.delete(key) }
  }
  function compactStoryReplyProjection(projection) {
    const result = {...projection}
    // Story rows render text/parts; the structured editable body belongs to the
    // assistant editor and duplicates the complete reply a third time.
    delete result.body
    const parts = result.parts
    if (Array.isArray(parts) && parts.length === 1 && parts[0]?.kind === 'markdown'
      && result.mode !== 'html' && result.mode !== 'rich'
      && String(parts[0].text || '') === String(result.text || '')) {
      // Without parts, projectionPartsOf uses the mode and renders a single block.
      // A sidebar status panel can leave Markdown parts in an HTML-mode projection.
      delete result.parts
    } else if (Array.isArray(parts) && parts.length > 0
      && parts.map(part => part?.kind === 'markdown' ? String(part?.text || '')
        : part?.kind === 'html' ? String(part?.content ?? part?.html ?? '') : '').join('') === String(result.text || '')) {
      // Explicit parts preserve block boundaries and kinds without a second text.
      delete result.text
    }
    return result
  }
  async function resolveSessionAvatars(chat, card) {
    const userAvatar = normalizeAvatarUrl(chat?.playerPersona?.avatarUrl || chat?.playerPersona?.avatar || '')
    const cardPath = str(card?.path || chat?.cardPath)
    const characterAvatar = cardPath && await hasCardImage(cardPath).catch(() => false)
      ? '/api/dsh-tavern/card-image?path=' + encodeURIComponent(cardPath)
      : ''
    return { userAvatar, characterAvatar }
  }
  async function replyDisplayForChat(chat, card, persisted, extensions, { storyTranscript = false, avatars = null } = {}) {
    if (!['story','script'].includes(chat.mode || 'story')) return {projections:replyProjectionsOf(chat),presentation:null,latestSourceBacked:false}
    extensions ||= await replyExtensions(chat)
    // Authored live EJS may inspect arbitrary history; only that consumer requests the full view.
    if (stageReadScope(chat) && liveCardUpdate.needsHistory(chat,extensions)) chat = await readStageChat(chat.sessionId)
    const preset = groupOfMode(chat.mode) === 'play' ? chat.runtimePresetSnapshot : null
    const presetRegexScripts = Array.isArray(preset?.regexScripts) ? preset.regexScripts : []
    const resolvedAvatars = avatars || await resolveSessionAvatars(chat, card)
    let display = await requestPerformance.stage('historyProjection', () => incrementalReplyView.project(persisted ? chat : {...chat,_storageRevision:undefined}, {
      charName:chat.cardName, macroState:chat.macroState,
      userAvatar:resolvedAvatars.userAvatar, charAvatar:resolvedAvatars.characterAvatar,
      regexScripts:composeTavernRegexScripts(extensions,presetRegexScripts,chat.regexOverrides&&chat.regexOverrides.preset), placement:2, isMarkdown:true, isEdit:false, depth:0
    }, {charName:chat.cardName,macroState:chat.macroState,userAvatar:resolvedAvatars.userAvatar,charAvatar:resolvedAvatars.characterAvatar,regexScripts:extensions.regexScripts}, {shared:true}))
    display = await liveCardUpdate.project(chat,card,display,{charName:chat.cardName,macroState:chat.macroState,regexScripts:extensions.regexScripts})
    display.projections = withLegacyPresentationProjection(chat,display.projections).map(projection => {
      if (storyTranscript) return compactStoryReplyProjection(projection)
      return projection.body ? projection : {...projection, body:replyBody(projection,chat)}
    })
    return await projectReplyImages(chat.cardPath, display)
  }
  function streamingDamperOutcomeOf(chat) {
    if (chat?.regenInProgress !== true) return null
    const outcome = chat.regenRecovery?.candidateFrame?.source?.narrativeDamperOutcome ?? chat.regenRecovery?.damperOutcome
    return outcome && typeof outcome === 'object' ? structuredClone(outcome) : null
  }
  function isPlayChat(chat) {
    return ['story', 'script'].includes(chat?.mode || 'story')
  }
  function streamingRegenerationFields(chat) {
    const regen = chat?.regenInProgress === true
    if (regen) {
      const uid = typeof chat.regenRecovery?.targetMessageUid === 'string' && chat.regenRecovery.targetMessageUid !== ''
        ? chat.regenRecovery.targetMessageUid : null
      const storyTurn = chat.regenRecovery?.unansweredTail === true
        && Number.isSafeInteger(Number(chat.regenRecovery?.storyTurn)) && Number(chat.regenRecovery.storyTurn) > 0
        ? Number(chat.regenRecovery.storyTurn) : null
      return {
        storageRevision: Number(chat?._storageRevision ?? chat?.windowRevision) || 0,
        streamingMessageUid: uid,
        streamingStoryTurn: storyTurn,
        streamingDamperOutcome: streamingDamperOutcomeOf(chat)
      }
    }
    // 普通新回合准备阶段在尾部写入 placeholder 占位行时同步暴露 streamingMessageUid，
    // 让前端流式定位与重生成统一由 Chat UID 驱动，不再依赖原生 turn 映射。
    const tail = isPlayChat(chat) && Array.isArray(chat?.messages) ? chat.messages.at(-1) : null
    const normalStreaming = Boolean(tail && tail.role === 'assistant' && tail.placeholder === true && tail.regenerationDiscarded !== true)
    const normalUid = normalStreaming && typeof tail.messageUid === 'string' && tail.messageUid !== '' ? tail.messageUid : null
    const normalStoryTurn = normalStreaming && Number.isSafeInteger(Number(tail.turn)) && Number(tail.turn) > 0 ? Number(tail.turn) : null
    return {
      storageRevision: Number(chat?._storageRevision ?? chat?.windowRevision) || 0,
      streamingMessageUid: normalUid,
      streamingStoryTurn: normalStoryTurn,
      streamingDamperOutcome: null
    }
  }
  async function view(chat, card, persistedProjection = false, options = {}) {
    const resourceRevision = options.resourceRevision ?? chat._storageRevision
    const deferResources = options.deferResources === true && chat.mode !== 'card'
      && Number.isSafeInteger(resourceRevision) && !!chat.cardDefinitionSnapshot
      && chat.openingWorldbookSnapshot?.version === 1
    const mode = chat.mode || 'story'
    const isStoryOrScript = mode === 'story' || mode === 'script'
    if (!options.openingWindow) scheduleTemplateSync(chat)
    else void warmCandidates(chat.sessionId)
    const [stageMode, runtimeSettings, extensionSettings, script] = await Promise.all([
      isStoryOrScript && str(chat.cardPath) !== ''
        ? requestPerformance.stage('cardStageMode', () => readCardStageMode(chat.cardPath)) : NO_STAGE,
      requestPerformance.stage('settings', () => readTavernSettings()),
      isStoryOrScript ? tavernExtensionSettings.read() : {},
      mode === 'script' ? readScript(chat.cardPath) : undefined
    ])
    let scriptProgress = null
    if (mode === 'script' && script !== undefined && Array.isArray(script.chunks)) {
      scriptProgress = scriptContinuity.inspect({ script: script, state: chat.scriptState, request: { kind: 'progress' } })
    }
    const activePresetSnapshot = groupOfMode(chat.mode) === 'play' && chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object'
      ? chat.runtimePresetSnapshot
      : null
    const storyTranscriptRead = options.storyTranscript === true
    // A disabled stage has no stage HTML to project. In particular, do not reread and
    // parse the whole card merely to discover markup that cannot be displayed.
    const [cardExtensions, cardStage] = await Promise.all([
      isStoryOrScript ? replyExtensions(chat, extensionSettings) : { regexScripts: [], helperScripts: [] },
      (stageMode.dialogue === true || stageMode.stage === true) && str(chat.cardPath) !== ''
        ? requestPerformance.stage('cardStage', () => readLiveCardStage(chat.cardPath)) : null
    ])
    const activity = activityOf(chat)
    const { debugTurns, latestAssistantTurn: latestStoryTurn, latestAssistantMessageId, latestReplyVersion, displayRoundOrder, polishedTurns, autoPolishedTurns } = latestTurnFields(chat, !storyTranscriptRead)
    const forkTurnsByMessageId = storyTranscriptRead ? {} : forkTurnsForChat(chat)
    const {inputSources,inputTemplateDisplays}=inputFieldsProjection.project(persistedProjection ? chat : {...chat,_storageRevision:undefined}, options.inputChanges)
    const openingHost = sessionOpeningDescriptor(chat, card)
    const hasCharacterRegex = Array.isArray(cardExtensions.characterRegexScripts)
      && cardExtensions.characterRegexScripts.some(item => item && item.enabled !== false)
    const stCompatNeeded = chat.requestMode === 'sillytavern'
      || hasTavernScriptRuntime(chat, cardExtensions.helperScripts, cardExtensions)
      || hasCharacterRegex
    const helperEnabled = openingHost !== null || hasTavernScriptRuntime(chat, cardExtensions.helperScripts, cardExtensions) || (cardStage !== null && cardStage.html !== '')
    const cardResourceAccess = (deferResources || helperEnabled) && card && Number.isSafeInteger(resourceRevision)
      ? sessionResources?.issue(chat.id, resourceRevision, 'card') : undefined
    const helperRuntime = helperEnabled
      ? projectTavernHelperScripts(cardExtensions.helperScripts, chat.tavernHelperScriptVariables)
      : { scripts: [], diagnostics: [] }
    helperRuntime.diagnostics.push(...(Array.isArray(cardExtensions.remoteAssetDiagnostics) ? cardExtensions.remoteAssetDiagnostics : []))
    const messageCount = Array.isArray(chat.messages) ? chat.messages.length : 0
    const skeletonUntil = options.skeletonUntil === true
      ? Math.max(0, messageCount - HELPER_MESSAGE_COLD_WINDOW)
      : (Number.isSafeInteger(options.skeletonUntil) ? Math.max(0, options.skeletonUntil) : 0)
    const sessionAvatars = await resolveSessionAvatars(chat, card)
  const [replyDisplay, cardUpdate, helperWorldbook, helperContext, cardView, globalVariables] = await Promise.all([
      isStoryOrScript
        ? replyDisplayForChat(chat, card, persistedProjection, cardExtensions, { storyTranscript: storyTranscriptRead, avatars: sessionAvatars })
        : { projections: replyProjectionsOf(chat), presentation: null, latestSourceBacked: false },
      isStoryOrScript && chat.requestMode !== 'sillytavern'
        ? cardUpdateStatus(chat, { card, fresh: options.freshSnapshot === true, busy: activity.busy || ['pending', 'running', 'waiting-runtime'].includes(chat.settleStatus)
          || (!storyTranscriptRead && agentRegistry.get(chat.sessionId)?.phase?.kind === 'running'), settings: runtimeSettings })
        : { available: false },
      (async () => {
        if (!helperEnabled || str(chat.cardPath) === '') return null
        try {
          if (deferResources) {
            const document = chat.openingWorldbookSnapshot.document
            return document === null ? null : {
              name: worldBookDisplayName(document), resourceAccess: sessionResources.issue(chat.id, resourceRevision, 'worldbook')
            }
          }
          if (options.worldBook !== undefined) {
            // The start path already holds this projection; re-resolving the same
            // document here would copy and inspect it again for nothing.
            return options.worldBook === null ? null : projectTavernHelperWorldbook(options.worldBook.view)
          }
          const record = await worldBooks.bound(chat.cardPath, card, chat)
          return record !== null ? projectTavernHelperWorldbook(record.view) : null
        } catch (error) {
          helperRuntime.diagnostics.push({ scriptId: '', name: '世界书', status: 'unavailable', message: str(error && error.message || error) })
          return null
        }
      })(),
      helperEnabled
        ? requestPerformance.stage('helperMessagesProjection', () => projectTavernHelperContext(chat, { skeletonUntil, indexed: true }))
        : null,
      deferResources
        ? { path: str(card.path || chat.cardPath), name: card.name, tags: card.tags || [] }
        : cardViewOf(card, chat, groupOfMode(chat.mode) === 'play' ? 'session-card' : 'view'),
      helperEnabled ? readPromptTemplateGlobalVariables() : null
    ])
    const liveHelperContext = helperContext && cardExtensions.xiaobaixTasks !== undefined && helperContext.xiaobaixTasks === undefined
      ? { ...helperContext, xiaobaixTasks: structuredClone(cardExtensions.xiaobaixTasks) }
      : helperContext
    // Story history has its own read path. It must stay renderable while the native
    // session is cold and must never fold the native event log just to choose rows.
    const storyTranscript = options.storyTranscript === true
    const playChat = isPlayChat(chat)
    const rollbackEvidence = (storyTranscript || playChat) ? null : sessionDebugEvidence(chat.sessionId, true)
    const rollbackFields = storyTranscript ? {} : rollbackViewFields(chat, rollbackEvidence, options.inputChanges)
    const transcriptPlan = (storyTranscript || playChat)
      ? { transcriptTurns: null, transcriptFrom: null }
      : await requestPerformance.stage('transcriptRowPlan', async () => transcriptPlanFields(chat, rollbackEvidence, rollbackFields.replacingDshTurns, rollbackFields.keptInputTurns))
    const reasoningRegexScripts = isStoryOrScript
      ? composeTavernRegexScripts(cardExtensions, activePresetSnapshot?.regexScripts || [], chat.regexOverrides && chat.regexOverrides.preset)
        .filter(script => script && script.enabled !== false && script.disabled !== true && Array.isArray(script.placement) && script.placement.map(Number).includes(6))
      : []
    return {
      chatId: chat.id,
      
      contextCompaction: chat.contextCompaction || null,
      mode: chat.mode || 'story',
      requestMode: chat.requestMode === 'sillytavern' ? 'sillytavern' : 'dsh',
      playerName: str(chat.macroState && chat.macroState.userName).trim() || '你',
      playerPersona: chat.playerPersona || null,
      bypassPlan: null,
      runtimePreset: activePresetSnapshot === null ? null : { id: activePresetSnapshot.presetPath, name: activePresetSnapshot.presetName },
      card: cardView,
      ...(deferResources ? { cardResourceAccess } : {}),
      // The workbench card a tool wrote during a native turn; plugins tell a saved card
      // from a plain question by its turn. Null for play chats.
      cardSave: cardSaveViewOf(chat),
      cardUpdate,
      // The automatic card reload, shown until the next turn.
      cardAutoReload: chat.cardAutoReload && Number(chat.cardAutoReload.turn) === latestStoryTurn ? { at: chat.cardAutoReload.at } : null,
      statusBarPlacement: runtimeSettings.defaultPlaySettings?.statusBarPlacement === 'body' ? 'body' : 'sidebar',
      guides: Array.isArray(chat.guides) ? chat.guides : [],
      debugTurns,
      // Stable round ids in save-floor order. Clients derive display ordinals and
      // distances from this list; no saved turn or native mapping is rewritten.
      displayRoundOrder,
      latestAssistantMessageId,
      latestReplyVersion,
      forkTurnsByMessageId,
      latestAssistantTurn: latestStoryTurn,
      // While a body is being replaced, stream text belongs to the story row
      // named by the save, never to the temporary native turn.
      ...streamingRegenerationFields(chat),
      inputSources,
      inputTemplateDisplays,
      userInputEdits: userInputEditsOf(chat),
      editableUserInputTurns: storyTranscriptRead ? [] : editableUserInputTurnsForChat(chat),
      latestCommittedUserTurn: latestCommittedUserTurnForChat(chat),
      failedUserInputTurns: storyTranscriptRead ? [] : failedUserInputTurnsForChat(chat),
      ...rollbackFields,
      ...transcriptPlan,
      presentation: null,
      replyProjections: replyDisplay.projections,
      // tavernStatusView duplicated tavernStatusViews[0] in every read; clients use the list.
      tavernStatusViews: replyDisplay.statusViews || [],
      cardStage,
      stage: {dialogue: stageMode.dialogue === true, stage: stageMode.stage === true, isStageCard: stageMode.isStageCard === true},
      mvuVisibility: cardExtensions.mvuVisibility || null,
      mvuReceipts: mvuReceiptsOf(chat),
      // Replies whose text is a 精修 (manual or automatic), by turn, for the small mark under them;
      // automatic ones (body.polish, they keep polishedFrom) are told apart in its title.
      polishedTurns,
      autoPolishedTurns,
      tavernHelper: liveHelperContext ? { ...liveHelperContext, stCompat: stCompatNeeded, chatCompletionModel: str(typeof readChatModel === 'function' ? readChatModel(chat.sessionId) : ((sessionStore?.get?.(chat.sessionId) || agentRegistry?.get?.(chat.sessionId)?.session)?.requestHeader?.()?.config?.model || chat.model?.model || (typeof chat.model === 'string' ? chat.model : ''))), mvuVisibility: cardExtensions.mvuVisibility || null, frameStorageScope: { cardPath: chat.cardPath, sessionId: chat.sessionId }, playerName: str(chat.macroState?.userName).trim() || '你', userAvatar: sessionAvatars.userAvatar, characterAvatar: sessionAvatars.characterAvatar, characterName: str(card?.name || chat.cardName), character: {name:str(card?.name || chat.cardName), path:str(chat.cardPath), ...(sessionAvatars.characterAvatar ? { avatarUrl: sessionAvatars.characterAvatar } : {})}, characterResourceAccess: cardResourceAccess, characterScriptAccess: cardResourceAccess && sessionResources.issue(chat.id, resourceRevision, 'card-script-trees'), openingHost, worldbook: helperWorldbook, globalVariables, characterVariables: cardExtensions.variables || {}, compatibilityCapabilities: TAVERN_COMPATIBILITY_CAPABILITIES, extensionSettings, regexScripts: { global: cardExtensions.globalRegexScripts || [], preset: applyRegexOverrides(activePresetSnapshot?.regexScripts || [], chat.regexOverrides && chat.regexOverrides.preset, 'preset'), character: cardExtensions.characterRegexScripts || [] } } : null,
      tavernMvuRuntime: chat.mvu && chat.mvu.enabled === true ? {
        owner: chat.mvu.owner === 'official' ? 'official' : 'legacy',
        commit: OFFICIAL_MVU_VERSION.commit,
        assetUrl: OFFICIAL_MVU_VERSION.assetUrl
      } : null,
      tavernHelperScripts: helperRuntime.scripts,
      tavernHelperScriptDiagnostics: helperRuntime.diagnostics,
      tavernRemoteAssetPins: Array.isArray(cardExtensions.remoteAssetPins) ? cardExtensions.remoteAssetPins : [],
      tavernHelperWorldbook: helperWorldbook,
      reasoningRegexScripts,
      tavernRuntimePolicy: { trustedCardMode: runtimeSettings.trustedCardMode !== false, frameSizing: cardExtensions.frameSizing, stCompat: stCompatNeeded },
      presentationWarnings: (Array.isArray(chat.presentationWarnings) ? chat.presentationWarnings : []).concat(
        chat.importHistory?.rescue ? [rescueHistoryNotice(chat.importHistory.rescue)] : [],
        chat.importHistory?.contextPreparation?.status === 'trimmed'
          ? ['导入记录较长：已保留开头和最近完整轮次，中间 ' + chat.importHistory.contextPreparation.droppedRounds + ' 轮暂不随模型请求发送，历史正文仍可召回。'] : []),
      worldBookError: chat.worldBookError || null,
      foregroundError: chat.foregroundError || null,
      lastWorldBookRecall: chat.lastWorldBookRecall || null,
      // A body replacement under way. The story read carries no row plan, and the page
      // still has to take the old reply away until the new body lands.
      regenInProgress: chat.regenInProgress === true,
      activity,
      settleStatus: activity.busy ? 'running' : (activity.phase === 'failed' && activity.role === 'settlement' ? 'error' : 'done'),
      settleError: activity.reason === 'interrupted' ? '后台结算已中断，请重试结算。' : (chat.settleError || null),
      settlementTurn: settlementTurn(chat),
      scriptProgress: scriptProgress,
      updatedAt: chat.updatedAt || 0
    }
  }
  // Derived from the newest messages; every projection (full or incremental) recomputes them,
  // so plugin actions never target a turn from an earlier view.
  function latestTurnFields(chat, includeNative = true) {
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    const displayRoundOrder = [], polishedTurns = [], autoPolishedTurns = []
    for (const message of messages) {
      if (!message || message.role !== 'assistant') continue
      if (message.polished || message.polishedFrom) polishedTurns.push(Number(message.turn) || 0)
      if (message.polishedFrom) autoPolishedTurns.push(Number(message.turn) || 0)
      const turn = Math.max(0, Number(message.turn) || (message.greeting === true ? 1 : 0))
      if (turn > 0) displayRoundOrder.push(turn)
    }
    let latestAssistantRow = null
    const debugTurns = []
    for (let index = messages.length - 1; index >= 0 && debugTurns.length < 12; index--) {
      const message = messages[index]
      if (!message || message.role !== 'assistant') continue
      const turn = Math.max(0, Number(message.turn) || (message.greeting === true ? 1 : 0))
      if (turn === 0) continue
      if (latestAssistantRow === null) latestAssistantRow = message
      const source = (str(message.sourceText) || str(message.text)).replace(/\s+/g, ' ').trim()
      debugTurns.push({ turn, preview: source.slice(0, 90), chars: source.length })
    }
    const latestAssistantTurn = Number(debugTurns[0]?.turn) || 0
    const latestReplyVersion = latestAssistantRow && latestAssistantRow === messages.at(-1)
      && latestAssistantRow.greeting !== true && latestAssistantRow.placeholder !== true
      && Array.isArray(latestAssistantRow.swipes) && latestAssistantRow.swipes.length > 1
      ? {
        turn: latestAssistantTurn,
        messageUid: str(latestAssistantRow.messageUid || ''),
        swipeId: Math.max(0, Math.min(latestAssistantRow.swipes.length - 1, Number(latestAssistantRow.swipeId) || 0)),
        count: latestAssistantRow.swipes.length
      }
      : null
    if (isPlayChat(chat)) {
      const latestAssistantMessageId = str(latestAssistantRow?.messageUid || latestAssistantRow?.id)
      return { debugTurns, latestAssistantTurn, latestAssistantMessageId, latestReplyVersion, displayRoundOrder, polishedTurns, autoPolishedTurns }
    }
    const liveSession = includeNative ? sessionStore.get(str(chat.sessionId)) || agentRegistry.get(str(chat.sessionId))?.session : null
    const latestAssistant = includeNative && latestAssistantTurn > 0 ? assistantResultForTurn(liveSession, latestAssistantTurn) : null
    return { debugTurns, latestAssistantTurn, latestAssistantMessageId: str(latestAssistant?.event?.data?.message?.id), latestReplyVersion, displayRoundOrder, polishedTurns, autoPolishedTurns }
  }
  function replyProjectionsOf(chat) {
    const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
    const projections = []
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]
      if (!message || message.role !== 'assistant') continue
      const displayText = Object.prototype.hasOwnProperty.call(message, 'displayText') ? str(message.displayText) : str(message.text)
      const mode = str(message.displayMode) || 'markdown'
      if (displayText === str(message.text) && mode !== 'html' && mode !== 'rich') continue
      const turn = Math.max(0, Number(message.turn) || (message.greeting === true ? 1 : 0))
      if (turn === 0) continue
      projections.push({
        version: Math.max(1, Number(message.projectionVersion) || 1),
        turn,
        text: displayText,
        mode,
        warnings: Array.isArray(message.projectionWarnings) ? message.projectionWarnings : []
      })
    }
    return projections
  }
  function withLegacyPresentationProjection(chat, projections) {
    const legacy = chat && chat.presentation
    if (!legacy || typeof legacy !== 'object' || str(legacy.html) === '') return Array.isArray(projections) ? projections : []
    const result = Array.isArray(projections) ? projections.slice() : []
    const turn = Math.max(1, Number(legacy.turn) || (legacy.source === 'opening' ? 1 : 0))
    if (result.some(function (projection) { return Number(projection.turn) === turn })) return result
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    let target = null
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (!message || message.role !== 'assistant' || Object.prototype.hasOwnProperty.call(message, 'sourceText')) continue
      const messageTurn = Math.max(0, Number(message.turn) || (message.greeting === true ? 1 : 0))
      if (messageTurn === turn || (turn > 1 && target === null)) target = message
      if (messageTurn === turn) break
    }
    if (target === null) return result
    const projected = projectRuntimeReply(str(target.text) + '\n\n' + str(legacy.html))
    result.push({
      version: 2,
      turn,
      text: projected.displayText,
      mode: projected.displayMode,
      parts: projected.displayParts,
      warnings: ['旧会话兼容：正文与历史人物卡界面已在原消息位置合并显示。'].concat(projected.warnings)
    })
    return result.sort(function (left, right) { return Number(left.turn) - Number(right.turn) })
  }
  async function scriptPreviewOf(chat) {
    if ((chat.mode || 'story') !== 'script') return null
    const script = await readScript(chat.cardPath)
    if (script === undefined || !Array.isArray(script.chunks)) return null
    return scriptContinuity.inspect({ script: script, state: chat.scriptState, request: { kind: 'preview' } })
  }
  const sessionStateView = createSessionStateView({
    sharedReceipts: true, sharedMappings: true, chatBackedPlay: true,
    activity: chat => activityOf(chat),
    evidence: sessionId => sessionDebugEvidence(sessionId, true),
    foregroundRunning: sessionId => agentRegistry.get(sessionId)?.phase?.kind === 'running',
    visibility: visibilityOf
  })
  function mvuReceiptsOf(chat, changes) { return sessionStateView.receipts(chat, changes) }
  function rollbackViewFields(chat, evidence, changes) { return sessionStateView.rollback(chat, evidence, changes) }
  // 游玩模式直接基于权威 Chat.messages 派生；card 模式沿用原生会话事件。
  function forkTurnsForChat(chat) {
    if (isPlayChat(chat)) return forkTurnsByMessageIdFromChat(chat)
    const session = sessionStore.get(str(chat?.sessionId)) || agentRegistry.get(str(chat?.sessionId))?.session
    return forkTargetsFromSession(session, chat?.regeneratedDshTurns)
  }
  // The newest player input that actually committed a Chat message. Failed or
  // withdrawn turns keep only an append node in the transcript, so they must not
  // offer in-place editing (their input is recovered with 「撤回这条输入」).
  function latestCommittedUserTurnForChat(chat) {
    const messages = Array.isArray(chat?.messages) ? chat.messages : []
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (!message || message.role !== 'user' || message.greeting === true) continue
      const reply = messages[index + 1]
      const turn = Number(reply?.native?.turn) || Number(reply?.nativeAnchor?.turn) || Number(message.bodyEdit?.turn) || 0
      if (turn > 0) return turn
    }
    return 0
  }
  // The newest failed turn whose input has not been superseded by a new player
  // message. Its surface is left in place until the player retries, withdraws or
  // sends a new message, so the input stays available for an in-place edit.
  function failedUserInputTurnsForChat(chat) {
    if (isPlayChat(chat)) {
      const messages = Array.isArray(chat?.messages) ? chat.messages : []
      const tail = messages.at(-1)
      if (tail?.role === 'user' && tail.greeting !== true && tail.placeholder === true) {
        const turn = Number(tail.turn) || 0
        return turn > 0 ? [turn] : []
      }
      const errorTurn = Number(chat?.foregroundError?.turn) || 0
      if (errorTurn > 0 && !(Array.isArray(chat.suppressedDshTurns) && chat.suppressedDshTurns.map(Number).includes(errorTurn))) {
        const lastAssistant = messages.findLast(m => m?.role === 'assistant' && m.greeting !== true && m.placeholder !== true)
        if (!(Number(lastAssistant?.turn) >= errorTurn)) return [errorTurn]
      }
      return []
    }
    const session = sessionStore.get(str(chat?.sessionId)) || agentRegistry.get(str(chat?.sessionId))?.session
    if (!session) return []
    const events = sessionEvents(session)
    let failed = 0
    let endSeq = 0
    for (const event of events) {
      if (event.type !== 'turn/end' || !isFailedTurnEnd(event.data?.reason?.kind)) continue
      const turn = Number(event.data?.turn) || 0
      if (turn <= failed) continue
      failed = turn
      endSeq = Number(event.seq) || 0
    }
    if (!failed) return []
    if (events.some(event => isNewTurnInput(event) && Number(event.seq) > endSeq)) return []
    const input = inputEventForTurn(session, failed)
    return input && inputKind(input.data) === 'player' ? [failed] : []
  }
  // Player inputs the page may edit: only those still on the model surface. A
  // failed or withdrawn turn is removed from the surface while its append node
  // stays in the transcript, so it must not offer in-place editing.
  function editableUserInputTurnsForChat(chat) {
    if (isPlayChat(chat)) {
      const messages = Array.isArray(chat?.messages) ? chat.messages : []
      const turns = new Set()
      for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index]
        if (!message || message.role !== 'user' || message.greeting === true || message.placeholder === true) continue
        const reply = messages[index + 1]
        const turn = Number(reply?.native?.turn) || Number(reply?.nativeAnchor?.turn) || Number(message.nativeAnchor?.turn) || Number(message.bodyEdit?.turn) || Number(message.turn) || 0
        if (turn > 0) turns.add(turn)
      }
      return [...turns].sort((left, right) => left - right)
    }
    const session = sessionStore.get(str(chat?.sessionId)) || agentRegistry.get(str(chat?.sessionId))?.session
    if (!session || !Array.isArray(session.surface?.nodes)) return []
    const events = sessionEvents(session)
    const bySeq = new Map(events.map(event => [Number(event.seq), event]))
    const turnOf = new Map()
    let current = 0
    for (const event of events) {
      if (event.type === 'turn/start') current = Number(event.data?.turn) || 0
      turnOf.set(Number(event.seq), current)
    }
    const turns = new Set()
    for (const seq of session.surface.nodes) {
      const event = bySeq.get(Number(seq))
      if (!event || event.type !== 'user/message' || inputKind(event.data) !== 'player') continue
      turns.add(turnOf.get(Number(seq)) || 0)
      let cursor = event
      for (let guard = 0; guard < 32; guard += 1) {
        const op = cursor.surfaceOp
        if (!op || op.op !== 'replace') break
        const original = bySeq.get(Number(op.startSeq))
        if (!original) break
        turns.add(turnOf.get(Number(op.startSeq)) || 0)
        cursor = original
      }
    }
    return [...turns].filter(turn => turn > 0).sort((left, right) => left - right)
  }
  // The row plan (Wiki「设计：transcript-row-plan」) over what the view holds — the
  // window of floors, or the whole short history — and the log since its first round, as
  // turn-keyed exceptions. The page shows exactly the rows it plans. The log grows every
  // turn without a save change, so every projection, cached or not, plans again; the cost
  // follows the view's floors, never the length of the game.
  function transcriptPlanFields(chat, evidence, replacing, keepInput) {
    // 游玩模式主聊天区已完全由 Tavern Story Transcript 接管，下线 transcript-row-plan。
    if (isPlayChat(chat)) return { transcriptTurns: null, transcriptFrom: null }
    const messages = (chat.mode || 'story') === 'card' ? repairCardFloorTurns(chat.messages, chat.nativeCommits) : chat.messages
    if (!evidence?.loaded || !messages || !Number.isSafeInteger(messages.length)) return { transcriptTurns: null, transcriptFrom: null }
    const floors = new Array(messages.length)
    for (let index = 0; index < messages.length; index++) floors[index] = messages[index]
    const plan = planTranscriptWindow({ messages: floors, events: evidence.events, partial: chat.windowRevision !== undefined,
      regeneration: { replacing, inProgress: chat.regenInProgress === true }, keepInput })
    return { transcriptTurns: plan.turns, transcriptFrom: plan.from }
  }
  async function volatileSessionViewFields(chat, activity, changes) {
    const fields = sessionStateView.volatile(chat, activity, changes)
    const settings = await readTavernSettings()
    return { ...fields, ...streamingRegenerationFields(chat),
      statusBarPlacement: settings.defaultPlaySettings?.statusBarPlacement === 'body' ? 'body' : 'sidebar',
      forkTurnsByMessageId: forkTurnsForChat(chat), userInputEdits: userInputEditsOf(chat), editableUserInputTurns: editableUserInputTurnsForChat(chat), latestCommittedUserTurn: latestCommittedUserTurnForChat(chat), failedUserInputTurns: failedUserInputTurnsForChat(chat),
      cardSave: cardSaveViewOf(chat),
      ...(isPlayChat(chat)
        ? { transcriptTurns: null, transcriptFrom: null }
        : transcriptPlanFields(chat, sessionDebugEvidence(chat.sessionId), fields.replacingDshTurns, fields.keptInputTurns)) }
  }

  // The card the workbench wrote in a native turn, as a plain read-only fact.
  function cardSaveViewOf(chat) {
    const save = chat && chat.lastCardSave
    if (save === null || typeof save !== 'object') return null
    const turn = Math.max(0, Number(save.turn) || 0)
    const path = str(save.path)
    if (turn === 0 || path === '') return null
    return { turn: turn, path: path, createsCard: save.createsCard === true, changed: save.changed === true }
  }

  async function projectCachedSessionView(chat, previous, activity) {
    const mode = chat.mode || 'story'
    const reused = Object.assign({}, previous, await volatileSessionViewFields(chat, activity, {baseRevision:chat._storageRevision,indices:[],layoutChanged:false}))
    if (mode === 'script') reused.scriptProgress = await scriptProgressOf(chat)
    return reused
  }
  // The volatile fields reset it; every partial projection of a script game recomputes it.
  async function scriptProgressOf(chat) {
    return await requestPerformance.stage('scriptProgress', async () => {
      const script = await readScript(chat.cardPath)
      return script !== undefined && Array.isArray(script.chunks)
        ? scriptContinuity.inspect({ script: script, state: chat.scriptState, request: { kind: 'progress' } })
        : null
    })
  }
  async function projectDirtySessionView(chat, previous, dirtyMessageIndices, activity, {baseRevision,layoutChanged,layoutFrom,changedHeaderFields,runtimeInputChanges} = {}) {
    const mode = chat.mode || 'story'
    const isStoryOrScript = mode === 'story' || mode === 'script'
    const previousMessages = previous.tavernHelper?.messages || []
    const changes = {baseRevision:baseRevision ?? previous.tavernHelper?.stateRevision,indices:[...dirtyMessageIndices],layoutChanged,changedHeaderFields}
    const [card, volatileFields, scriptProgress, cardExtensionsResult] = await Promise.all([
      readChatCard(chat),
      volatileSessionViewFields(chat, activity, changes),
      mode === 'script' ? scriptProgressOf(chat) : undefined,
      isStoryOrScript ? Promise.resolve().then(() => readCardExtensions(chat.cardPath, chat)).catch(() => null) : null
    ])
    const next = Object.assign({}, previous, volatileFields, {
      playerName: str(chat.macroState?.userName).trim() || '你',
      playerPersona: chat.playerPersona || null,
      guides: Array.isArray(chat.guides) ? chat.guides : [],
      ...latestTurnFields(chat)
    })
    // The banner lasts until the next turn: recompute it from the new latest turn.
    next.cardAutoReload = chat.cardAutoReload && Number(chat.cardAutoReload.turn) === next.latestAssistantTurn ? { at: chat.cardAutoReload.at } : null
    if (mode === 'script') next.scriptProgress = scriptProgress
    Object.assign(next,inputFieldsProjection.project(chat,{baseRevision:changes.baseRevision,indices:dirtyMessageIndices,changedHeaderFields,runtimeInputChanges}))
    if (previous.tavernHelper) {
      const cardResourceAccess = card && Number.isSafeInteger(chat._storageRevision)
        ? sessionResources?.issue(chat.id, chat._storageRevision, 'card') : previous.tavernHelper.characterResourceAccess
      if (previous.cardResourceAccess) next.cardResourceAccess = cardResourceAccess
      const helperCore = await requestPerformance.stage('helperMessagesProjection', () => projectTavernHelperContext(chat, {
        previousMessages, previousContext:previous.tavernHelper, indexed:true, layoutChanged, layoutFrom,
        dirtyIndices: dirtyMessageIndices
      }))
      const sessionAvatars = await resolveSessionAvatars(chat, card)
      next.tavernHelper = Object.assign({}, previous.tavernHelper, helperCore, {
        playerName: next.playerName,
        userAvatar: sessionAvatars.userAvatar,
        characterAvatar: sessionAvatars.characterAvatar,
        openingHost: sessionOpeningDescriptor(chat, card),
        characterResourceAccess: cardResourceAccess,
        characterScriptAccess: cardResourceAccess && sessionResources.issue(chat.id, cardResourceAccess.revision, 'card-script-trees'),
        worldbook: previous.tavernHelper.worldbook,
        globalVariables: previous.tavernHelper.globalVariables,
        characterVariables: previous.tavernHelper.characterVariables,
        compatibilityCapabilities: previous.tavernHelper.compatibilityCapabilities,
        extensionSettings: previous.tavernHelper.extensionSettings,
        regexScripts: {
          global: previous.tavernHelper.regexScripts?.global || [],
          preset: applyRegexOverrides(previous.tavernHelper.regexScripts?.preset || [], chat.regexOverrides && chat.regexOverrides.preset, 'preset'),
          character: applyRegexOverrides(previous.tavernHelper.regexScripts?.character || [], chat.regexOverrides && chat.regexOverrides.card, 'card')
        }
      })
      delete next.tavernHelper.messagesPending
    } else next.tavernHelper = null
    if (isStoryOrScript) {
      const cardExtensions = cardExtensionsResult || { regexScripts: [], helperScripts: [] }
      if (next.tavernHelper && cardExtensions.xiaobaixTasks !== undefined) {
        next.tavernHelper.xiaobaixTasks = structuredClone(cardExtensions.xiaobaixTasks)
      }
      const activePresetSnapshot = groupOfMode(chat.mode) === 'play' && chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object'
        ? chat.runtimePresetSnapshot : null
      next.runtimePreset = activePresetSnapshot === null ? null : { id: activePresetSnapshot.presetPath, name: activePresetSnapshot.presetName }
      const presetRegexScripts = Array.isArray(activePresetSnapshot && activePresetSnapshot.regexScripts) ? activePresetSnapshot.regexScripts : []
      const activeRegexScripts = composeTavernRegexScripts(cardExtensions, presetRegexScripts, chat.regexOverrides && chat.regexOverrides.preset)
      next.reasoningRegexScripts = activeRegexScripts.filter(script => script && script.enabled !== false && script.disabled !== true && Array.isArray(script.placement) && script.placement.map(Number).includes(6))
      // Rebuild the helper-visible regex list from fresh sources so resetting a
      // conversation override cannot leave the previous (overridden) copy behind.
      if (next.tavernHelper) next.tavernHelper.regexScripts = {
        global: cardExtensions.globalRegexScripts || [],
        preset: applyRegexOverrides(presetRegexScripts, chat.regexOverrides && chat.regexOverrides.preset, 'preset'),
        character: cardExtensions.characterRegexScripts || []
      }
      const dirtyAvatars = await resolveSessionAvatars(chat, card)
      let replyDisplay = await requestPerformance.stage('historyProjection', () => incrementalReplyView.project(chat, {
        charName: chat.cardName, macroState: chat.macroState,
        userAvatar: dirtyAvatars.userAvatar, charAvatar: dirtyAvatars.characterAvatar,
        regexScripts: activeRegexScripts,
        placement: 2, isMarkdown: true, isEdit: false, depth: 0
      }, { charName: chat.cardName, macroState: chat.macroState, userAvatar: dirtyAvatars.userAvatar, charAvatar: dirtyAvatars.characterAvatar, regexScripts: cardExtensions.regexScripts }, {shared:true}))
      const helperMessages = next.tavernHelper?.messages || []
      const renderChat = {...chat,messages:createScopedMessages(chat.messages.length,[],index=>{const message=chat.messages[index];return message.variables ? message : {...message,variables:helperMessages[index]?.swipes_data || []}})}
      replyDisplay = await liveCardUpdate.project(renderChat, card, replyDisplay, {charName:chat.cardName,macroState:chat.macroState,regexScripts:cardExtensions.regexScripts})
      replyDisplay.projections = withLegacyPresentationProjection(chat, replyDisplay.projections)
      const projected = await projectReplyImages(chat.cardPath, replyDisplay)
      next.replyProjections = projected.projections
      next.tavernStatusViews = projected.statusViews || []
    } else {
      next.reasoningRegexScripts = []
    }
    return next
  }
  async function projectFullSessionView(chat, { windowHelperMessages = false, inputChanges, deferResources } = {}) {
    const mode = chat.mode || 'story', isCard = mode === 'card'
    let card = null, cardReadError = null
    try { card = await requestPerformance.stage('readCard', () => readChatCard(chat)) }
    catch (error) {
      if (!isCard) throw error
      cardReadError = '人物卡暂时无法读取，请在工作台校验并修复：' + chat.cardPath
      card = { name: chat.cardName || chat.cardPath }
    }
    const result = await requestPerformance.stage('projectView', () => view(chat, card, true, {
      skeletonUntil: windowHelperMessages === true, inputChanges, deferResources
    }))
    if (cardReadError) result.cardReadError = cardReadError
    if (isCard) result.workspace = workspaceViewOf(chat)
    if (mode === 'script') result.scriptPreview = await requestPerformance.stage('scriptPreview', () => scriptPreviewOf(chat))
    return result
  }
  async function projectOpeningWindow(window, options = {}) {
    // Disable revision caches for this partial input. It must never replace a
    // full history projection or be used as an editable Chat baseline.
    // The undo point still compares against the window's real revision.
    const chat={...window.chat,_storageRevision:undefined,windowRevision:window.revision}
    const card=await readChatCard(chat)
    const result=await view(chat,card,false,{openingWindow:true,storyTranscript:options.storyTranscript===true,deferResources:options.deferResources,resourceRevision:window.revision})
    result.historyWindow={onDemand:true,from:window.from,to:window.to,messageCount:window.messageCount,revision:window.revision}
    if (window.storyTranscript) result.storyTranscript=window.storyTranscript
    if(result.tavernHelper){
      const helper=result.tavernHelper
      // Transport only loaded rows; the client adapts absolute ids at the
      // legacy synchronous Helper boundary without sending N placeholders.
      result.tavernHelper = projectTavernHelperWindow(helper, window, helperHistoryAccess.issue)
    }
    return result
  }

  async function projectOpeningHelperContext(window) {
    const chat = { ...window.chat, _storageRevision: undefined, windowRevision: window.revision }
    const resourceRevision = window.revision
    const mode = chat.mode || 'story'
    const isStoryOrScript = mode === 'story' || mode === 'script'
    const [card, stageMode, extensionSettings] = await Promise.all([
      readChatCard(chat),
      isStoryOrScript && str(chat.cardPath) !== ''
        ? requestPerformance.stage('cardStageMode', () => readCardStageMode(chat.cardPath)) : NO_STAGE,
      isStoryOrScript ? tavernExtensionSettings.read() : {}
    ])
    const [cardExtensions, cardStage] = await Promise.all([
      isStoryOrScript ? replyExtensions(chat, extensionSettings) : { regexScripts: [], helperScripts: [] },
      (stageMode.dialogue === true || stageMode.stage === true) && str(chat.cardPath) !== ''
        ? requestPerformance.stage('cardStage', () => readLiveCardStage(chat.cardPath)) : null
    ])
    const openingHost = sessionOpeningDescriptor(chat, card)
    const hasCharacterRegex = Array.isArray(cardExtensions.characterRegexScripts)
      && cardExtensions.characterRegexScripts.some(item => item && item.enabled !== false)
    const stCompatNeeded = chat.requestMode === 'sillytavern'
      || hasTavernScriptRuntime(chat, cardExtensions.helperScripts, cardExtensions)
      || hasCharacterRegex
    const helperEnabled = openingHost !== null || hasTavernScriptRuntime(chat, cardExtensions.helperScripts, cardExtensions) || (cardStage !== null && cardStage.html !== '')
    const historyWindow = { onDemand: true, from: window.from, to: window.to, messageCount: window.messageCount, revision: window.revision }
    if (!helperEnabled) return { historyWindow, tavernHelper: null }
    const cardResourceAccess = card && Number.isSafeInteger(resourceRevision)
      ? sessionResources?.issue(chat.id, resourceRevision, 'card') : undefined
    const [helperWorldbook, helperCore, globalVariables] = await Promise.all([
      (async () => {
        if (str(chat.cardPath) === '') return null
        try {
          const record = await worldBooks.bound(chat.cardPath, card, chat)
          return record !== null ? projectTavernHelperWorldbook(record.view) : null
        } catch (_error) {
          return null
        }
      })(),
      requestPerformance.stage('helperMessagesProjection', () => projectTavernHelperContext(chat, { skeletonUntil: 0, indexed: true })),
      readPromptTemplateGlobalVariables()
    ])
    const activePresetSnapshot = groupOfMode(chat.mode) === 'play' && chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object'
      ? chat.runtimePresetSnapshot : null
    const helper = {
      ...helperCore,
      stCompat: stCompatNeeded,
      chatCompletionModel: str(typeof readChatModel === 'function' ? readChatModel(chat.sessionId) : ((sessionStore?.get?.(chat.sessionId) || agentRegistry?.get?.(chat.sessionId)?.session)?.requestHeader?.()?.config?.model || chat.model?.model || (typeof chat.model === 'string' ? chat.model : ''))),
      mvuVisibility: cardExtensions.mvuVisibility || null,
      frameStorageScope: { cardPath: chat.cardPath, sessionId: chat.sessionId },
      playerName: str(chat.macroState?.userName).trim() || '你',
      characterName: str(card?.name || chat.cardName),
      character: { name: str(card?.name || chat.cardName), path: str(chat.cardPath) },
      characterResourceAccess: cardResourceAccess,
      characterScriptAccess: cardResourceAccess && sessionResources.issue(chat.id, resourceRevision, 'card-script-trees'),
      openingHost,
      worldbook: helperWorldbook,
      globalVariables,
      characterVariables: cardExtensions.variables || {},
      compatibilityCapabilities: TAVERN_COMPATIBILITY_CAPABILITIES,
      extensionSettings,
      regexScripts: {
        global: cardExtensions.globalRegexScripts || [],
        preset: applyRegexOverrides(activePresetSnapshot?.regexScripts || [], chat.regexOverrides && chat.regexOverrides.preset, 'preset'),
        character: cardExtensions.characterRegexScripts || []
      }
    }
    return {
      historyWindow,
      tavernHelper: projectTavernHelperWindow(helper, window, helperHistoryAccess.issue)
    }
  }

  return Object.freeze({ view, replyDisplay: replyDisplayForChat, status: chat => sessionStateView.status(chat), visibility: visibilityOf, stats: () => incrementalReplyView.stats(),
    project: Object.freeze({ full: projectFullSessionView, cached: projectCachedSessionView, dirty: projectDirtySessionView, opening: projectOpeningWindow,
      openingHelper: projectOpeningHelperContext,
      story: (window, options = {}) => projectOpeningWindow(window, { ...options, storyTranscript: true }), storyVersion }) })
}
