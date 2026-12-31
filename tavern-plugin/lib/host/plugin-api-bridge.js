import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { foregroundRequestContext } from '../domain/agent-input-frame.js'
import { readVerifiedStorySummaries } from '../domain/chat-compaction.js'
import { cardGameMode, composeTavernRegexScripts } from '../domain/card-extension-reading.js'
import {
  CHARACTER_DESIGN_READ_TOOL,
  CHARACTER_DESIGN_REUSE_TOOL,
  CHARACTER_DESIGN_SAVE_TOOL,
  projectCharacterDesignDocument,
} from '../domain/character-design-document.js'
import { normalizeResourcePath } from '../domain/file-resources.js'
import { QUERY_LOREBOOK_TOOL, USE_SKILL_TOOL, WORLDBOOK_ACCESS_TOOLS, WORKBENCH_LOREBOOK_TOOL } from '../domain/foreground-tools.js'
import { restoreGameModeForeground } from '../domain/game-mode-foreground.js'
import { createGameModeModelText } from '../domain/game-mode-model-text.js'
import { HISTORY_RECALL_TOOL } from '../domain/history-recall.js'
import {
  figurePackPictures,
  findFigureImageCharacter,
  imageCharacterExtension,
  imageCharacterFromFigure,
} from '../domain/image-character-appearance.js'
import { MODEL_REQUEST_KEEP_BYTES, MODEL_REQUEST_KEEP_TURNS } from '../domain/model-request-log.js'
import { isMessageHidden } from '../domain/message-visibility.js'
import { createPluginVariableWriter } from '../domain/plugin-variables.js'
import { VARIABLE_READ_TOOL, readVariables } from '../domain/read-variables.js'
import { runtimeHealthReport } from '../domain/runtime-health.js'
import { projectedSceneText } from '../domain/scene-illustration.js'
import { scriptForState } from '../domain/script-layout.js'
import { sessionStablePrefixSections, withCurrentWorldbook } from '../domain/session-stable-prefix.js'
import { assistantResultForTurn } from '../domain/session-turn-result.js'
import { STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, STORY_SUBMIT_TOOL_NAME } from '../domain/story-tool-submission.js'
import { STYLE_REFERENCE_TOOL_NAME } from '../domain/style-reference-protocol.cjs'
import { resolveTurnGuides } from '../domain/turn-guides.js'
import { DISABLED_FILE, loaderOrigin, runningUserPlugins } from '../domain/user-plugins.js'
import { createWritingPreparationSources } from '../domain/writing-preparation-sources.js'
import { createFigurePictures } from '../image-character-pictures.js'
import { createFigureRecords } from '../image-character-records.js'
import { modTools } from '../mod-tools.js'
import { createTavernPluginApi } from '../plugin-api.js'
import { PLUGIN_REGENERATION_TARGET } from '../rpc/play.js'

function str(v) {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

const pluginStoryTurn = message => Number(message?.turn || (message?.greeting ? 1 : 0))
const pluginSource = message => str(message?.projectionText ?? message?.sourceText ?? message?.text)

export function createPluginApiBridge({
  ctx,
  llm,
  dataRoot,
  tavernVersion,
  profileData,
  fileResources,
  agentRegistry,
  sessionStore,
  foregroundSessionHost,
  withForegroundTaskAgent,
  sessionPatch,
  sessionSignals,
  storyEvents,
  workflow,
  scriptLibrary,
  scriptContinuity,
  readScript,
  replyStreamRewriters,
  stageRuntime,
  cardStageExtension,
  cardPreparation,
  cardPlugins,
  cardProjectionRevision,
  readCardWorkspace,
  readLatestCard,
  readChatCard,
  readCardExtensions,
  updateCard,
  listCards,
  castAssets,
  castView,
  castCardOf,
  readCast,
  castAssetsChanged,
  cardPacksOf,
  assetPacks,
  speakLine,
  speechBridge,
  voiceService,
  assetGeneration,
  tavernSkills,
  playSkillsFor,
  addPluginSkillRoot,
  playWorldbooks,
  worldBooks,
  worldbookRecallLog,
  presetLibrary,
  regexManager,
  displayRuntimeStore,
  modelRequestLog,
  requestPerformance,
  runtimeLogs,
  historyRecall,
  historyRecallChat,
  chatForSession,
  readOnlyChatForSession,
  chatHeaderForSession,
  chatSliceForSession,
  sessionStateForSession,
  readChat,
  patchChat,
  boundedHistory,
  normalizeChat,
  groupOfMode,
  playCardSnapshots,
  contextPlanner,
  mvuWriteGateFor,
  mvuForegroundPolicyFor,
  readReplyPrefix,
  pluginTurnRegexScripts,
  pluginMedia,
  pluginData,
  pluginDataStore,
  pluginTurns,
  backgroundAgentRunner,
  backgroundModelSelection,
  backgroundConfigForSession,
  backgroundTools,
  modelSelection,
  tavernModelCatalog,
  readTavernSettings,
  updateTavernSettings,
  writingPreparationBindingPath,
  characterDesignDocuments,
  removeCharacterDesignEntry,
  requireDamperSettings,
  taskStateReader,
  exportConversation,
  exportGameSave,
  getBackgroundTasks,
  getCandidateGenerator,
  getCandidateContextReader,
  getCandidateWorldbookPreparation,
  getNarrativeDamper,
  getStartPluginTask,
  getStoryContext,
  getReconcileStory,
  getRollbackToTurn,
  getBodyEditor,
  getDispatchMethod,
  getResolveChatRuntimePreset,
  getControlledToolNames,
  getSetPlayerName,
  getListTavernSessions,
  getGuideQueue,
  setGuideQueue,
  editGuideQueue,
  resolveDirectorGuideSection,
  notifyPluginTimeline,
}) {
  async function readPluginCard(sessionId) {
    const header = await chatHeaderForSession(sessionId, ['cardPath', 'cardName', 'cardDefinitionSnapshot'])
    return header ? await readChatCard(header) : null
  }

  async function readPluginHistory(sessionId, first, last, { publishedOnly = false } = {}) {
    if (last < first) return []
    const state = await sessionStateForSession(sessionId)
    const rows = Array.isArray(state?.messages) ? state.messages : []
    let latest = 0
    for (const row of rows) if (row?.role === 'assistant') latest = Math.max(latest, pluginStoryTurn(row))
    // The latest turn joins once its settlement is over, like getTurn.
    const cap = publishedOnly ? last : (await pluginTurns.readLatestSettledTurn(sessionId))?.turn ?? latest - 1
    const picks = []
    rows.forEach((row, index) => {
      const turn = row?.role === 'assistant' ? pluginStoryTurn(row) : 0
      if (turn < first || turn > Math.min(last, cap)) return
      let input = -1
      if (!publishedOnly) {
        for (let back = index - 1; back >= 0 && rows[back]?.role !== 'assistant'; back--) if (rows[back]?.role === 'user') { input = back; break }
      }
      picks.push({ turn, index, input })
    })
    if (!picks.length) return []
    const indices = [...new Set(picks.flatMap(pick => pick.input >= 0 ? [pick.input, pick.index] : [pick.index]))]
    const selected = await chatSliceForSession(sessionId, indices, ['macroState', 'mode', 'cardPath', 'cardId', 'runtimePresetSnapshot', 'regexOverrides'])
    const fallbackChat = selected?.chat?.messages ? null : await chatForSession(sessionId)
    const header = selected?.chat || fallbackChat
    const byIndex = selected?.chat?.messages ? new Map(indices.map((index, at) => [index, selected.chat.messages[at]]))
      : new Map((fallbackChat?.messages || []).map((row, index) => [index, row]))
    const macroState = header?.macroState
    const regexScripts = header ? await pluginTurnRegexScripts(sessionId, header) : []
    return picks.flatMap(pick => {
      const row = byIndex.get(pick.index)
      if (publishedOnly && (row?.role !== 'assistant' || pluginStoryTurn(row) !== pick.turn || isMessageHidden(row)
        || row.stub || row.placeholder || row.incomplete || row.regenerationDiscarded)) return []
      const source = pluginSource(row)
      const text = projectedSceneText(source, macroState, { regexScripts })
      if (publishedOnly) return text ? [{ turn: pick.turn, text }] : []
      return [{
        turn: pick.turn,
        input: pick.input >= 0 ? str(byIndex.get(pick.input)?.sourceText ?? byIndex.get(pick.input)?.text) : '',
        text,
        rawText: source,
      }]
    })
  }

  const writePluginVariables = createPluginVariableWriter({
    readState: sessionStateForSession,
    readSlice: chatSliceForSession,
    activity: state => getBackgroundTasks().activity(state),
    generating: sessionId => agentRegistry.get(sessionId)?.phase?.kind === 'running',
    currentKey: (sessionId, turn) => pluginTurns.currentKey(sessionId, turn),
    patch: patchChat,
    gate: async sessionId => mvuWriteGateFor(await chatHeaderForSession(sessionId, ['mode', 'cardPath', 'cardDefinitionSnapshot', 'mvu'])),
  })

  // A plugin's one-off task: a fresh background Session, never the resident one settlement uses.
  // A member with a prefix of its own (`system`): that prefix, and the prompt as the task's one
  // message; the plugin hands it whatever story it needs.
  async function runPluginTask({
    gameId, owner, prompt, taskContext, fromUser, tools, call, signal, member = '', system,
    selection: customSelection, temperature, maxToolCalls, stopToolsWhen, acceptWithoutText,
    includeIntermediateText, inheritWebSearch, taskInfo, onProgress, validateResult, id = '', rewindTo, rewindFormatVersion,
    resolvePersistentSessionId, onPersistentSessionReady, writingPreparation,
    continueOwnConversation, ephemeralTurn, conversationOpening, preset, idleTimeoutMs,
    actor, checkpoint, opening, compactionPrompt, onText,
  }) {
    const selection = customSelection || (writingPreparation ? modelSelection(gameId) : backgroundModelSelection(await backgroundConfigForSession(gameId)))
    if (!selection) throw new Error(writingPreparation ? '这局没有可用的前台模型' : '这局没有可用的后台模型')
    const ownSystem = writingPreparation?.system ?? system
    // A self-contained task only needs the chat for a missing turn number.
    const chat = ownSystem === undefined || taskInfo?.turn == null ? await getStoryContext()({ sessionId: gameId }) : null
    const recent = ownSystem !== undefined ? [] : (chat?.messages || []).filter(message => message && !message.greeting && ['user', 'assistant'].includes(message.role)).slice(-2)
      .map(message => ({ role: message.role, content: [{ type: 'text', text: pluginSource(message).slice(-2400) }] }))
    const own = ownSystem !== undefined
      ? { ownPrefix: true, system: ownSystem, taskText: prompt, ...((opening || taskContext) ? { taskContext: opening || taskContext } : {}), ...(fromUser ? { fromUser: true } : {}), messages: [] }
      : { system: prompt, messages: recent }
    if (writingPreparation) {
      const file = writingPreparationBindingPath(gameId)
      let boundId = ''
      resolvePersistentSessionId = async () => {
        boundId = str((await profileData.readJson(file))?.sessionId)
        return boundId
      }
      onPersistentSessionReady = async sessionId => {
        if (boundId !== sessionId) await profileData.writeJson(file, { sessionId })
      }
    }
    return await backgroundAgentRunner.run({
      task: 'plugin',
      pluginName: id ? owner + '/' + id : owner,
      ...(taskInfo?.name ? { pluginTask: taskInfo.name, title: taskInfo.title } : {}),
      ...(includeIntermediateText === true ? { includeIntermediateText: true } : {}),
      ...(inheritWebSearch === true ? { inheritWebSearch: true } : {}),
      writingPreparation,
      member,
      persistent: Boolean(member || writingPreparation || actor),
      actor,
      checkpoint,
      compactionPrompt,
      onText,
      sessionId: gameId,
      selection,
      ownModel: Boolean(customSelection),
      signal,
      rewindTo,
      rewindFormatVersion,
      resolvePersistentSessionId,
      onPersistentSessionReady,
      continueOwnConversation,
      ...(ephemeralTurn === true ? { ephemeralTurn: true } : {}),
      conversationOpening,
      onProgress,
      validateResult,
      turn: Number(taskInfo?.turn ?? chat?.messages?.at(-1)?.turn) || 0,
      ...own,
      tools,
      maxToolCalls: Number.isSafeInteger(Number(maxToolCalls)) ? Math.max(1, Math.min(32, Number(maxToolCalls))) : 16,
      ...(typeof temperature === 'number' && Number.isFinite(temperature) ? { temperature } : {}),
      ...(typeof stopToolsWhen === 'function' ? { stopToolsWhen } : {}),
      ...(typeof acceptWithoutText === 'function' ? { acceptWithoutText } : acceptWithoutText === true ? { acceptWithoutText: () => true } : {}),
      ...(preset !== undefined ? { preset } : {}),
      ...(Number.isFinite(Number(idleTimeoutMs)) && Number(idleTimeoutMs) > 0 ? { idleTimeoutMs: Number(idleTimeoutMs) } : {}),
      onToolCall: request => call(request.name, typeof request.arguments === 'string' ? JSON.parse(request.arguments || '{}') : request.arguments),
    })
  }

  const resolveGalleryContext = async sessionId => {
    const id = str(sessionId)
    if (!id) return null
    const header = await chatHeaderForSession(id, ['cardPath'])
    return header ? { sessionId: id, cardPath: str(header.cardPath) } : null
  }

  const gameForegroundQueues = new Map()
  let figureRecords = null
  const figurePictures = createFigurePictures(() => ctx.get('assetLibrary'))

  const pluginApi = createTavernPluginApi({
    gameModeModelText: createGameModeModelText({ llm }),
    ctx,
    get modHost() { return ctx.get('tavernManagedModules') },
    scriptLibrary,
    toolInstructions: true,
    async readForegroundToolScope(sessionId) {
      if (backgroundAgentRunner.owns(sessionId)) return null
      const chat = await chatHeaderForSession(sessionId, ['id', 'mode', 'timeline.branchId', 'regenRecovery.discarded.assistant.turn'])
      if (!chat || groupOfMode(chat.mode || 'story') !== 'play') return null
      return { chatId: chat.id, branchId: chat.timeline?.branchId, replacingTurn: chat.regenRecovery?.discarded?.assistant?.turn }
    },
    // A new turn sees the plugin manager's switch as soon as it is written,
    // even when the host has not disposed the old plugin fiber yet.
    writingPluginEnabled: folder => !existsSync(path.join(dataRoot, 'plugins', folder, DISABLED_FILE)),
    writingPreparationDefaultForGame: async sessionId => {
      const chat = await chatHeaderForSession(sessionId, ['mode', 'whiteGloveEnabled']).catch(() => null)
      if (chat && groupOfMode(chat.mode) !== 'play') return false
      if (typeof chat?.whiteGloveEnabled === 'boolean') return chat.whiteGloveEnabled
      const settings = await readTavernSettings()
      return settings.defaultPlaySettings?.whiteGloveEnabled === true
    },
    writingSources: createWritingPreparationSources({
      tavernSkills,
      playSkillsFor,
      chatForSession,
      historyRecall,
      mvuForegroundPolicyFor,
      worldbookForChat: async chat => playWorldbooks.read(chat, await readChatCard(chat)),
    }),
    replyStreamRewriters,
    logger: console,
    stageVoiceLanguage: (cardPath, speaker) => stageRuntime.assets.leaseVoiceLanguage(cardPath, speaker),
    // With voices off nothing is spoken, so there is nothing to read.
    voiceNameReadings: async (names, language) => (await voiceService()?.nameReadings({names, language})) ?? [],
    resolveStageFigures: (names, cardPath) => stageRuntime.assets.resolveLeaseFigures(names, cardPath),
    // The asset packs a card plays with: its own and the ones every card uses.
    async cardAssetPacks(cardPath) {
      const own = (await cardStageExtension(cardPath))?.assetBindings.boundPackIds || []
      const global = ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || []
      return [...new Set([...own, ...global])]
    },
    // A 人物库 came or went: figures shown from its records read again.
    // Back: what was stored whole while it was away moves into the records (image-character-records.js foldWhole).
    imageLibrariesChanged() {
      const library = ctx.get('assetLibrary')
      library?.figureRecordsChanged?.({}).then(() => figureRecords?.foldWhole(library)).catch(error => console.warn('dsh-tavern: 素材库人物刷新失败', str(error?.message || error)))
    },
    writingFigureRecords: () => figureRecords?.writing() === true,
    // A figure's 设定图 and borrowed 立绘, which 配图 reads by a record's link from the pack, their one store (ADR 0012).
    figurePictures: figures => figurePictures.list(figures),
    readFigurePicture: input => figurePictures.read(input),
    async imagePackCharacters(packIds, selections, includeReferences) {
      const library = ctx.get('assetLibrary')
      if (!library) return []
      const packs = await Promise.all(packIds.map(packId => library.getPackSnapshot({ packId, readOnly: true })))
      return (await Promise.all(packs.filter(Boolean).flatMap(pack => Object.values(pack.figures)
        .filter(figure => figure.enabled !== false)
        .map(async figure => {
          const character = imageCharacterFromFigure(figure, pack.manifest.id)
          const id = `pack:${pack.manifest.id}:${figure.id}`
          const selection = selections?.find(item => item.characterId === id)
          if (selections && !selection) return null
          const outfits = figure.outfits.filter(outfit => outfit.enabled !== false)
          const outfit = selection && (selection.outfitId ? outfits.find(item => item.key === selection.outfitId) : outfits[0])
          const hash = includeReferences && outfit && figurePackPictures(pack, figure).outfits[outfit.key]?.hash
          const reference = hash ? await library.readMedia({ packId: pack.manifest.id, expectedRevision: pack.revision, hash }) : null
          return {
            ...character,
            id,
            consistencyText: figure.description,
            outfits: character.outfits.filter(item => outfits.some(o => o.key === item.id)),
            ...(outfit && { outfitId: outfit.key }),
            ...(reference && { reference: { data: Buffer.from(reference.bytes).toString('base64'), mediaType: reference.descriptor.mime, name: character.name + ' · ' + outfit.label } }),
          }
        })))).filter(Boolean)
    },
    // A save of 人物库 records linked to figures (ADR 0011: the record is the figure's identity, so only a link that ends writes
    // the pack, giving the figure its identity back in the same save). Then the library reads the changed figures again.
    saveLinkedRecords: (changes, receipt, save) => figureRecords.saveLinked(ctx.get('assetLibrary'), changes, receipt, save),
    storyEvents,
    workflow,
    // A plugin's settings changed in a game: its page side re-reads them (tavernUi.watchGameSettings).
    settingsChanged: (gameId, plugin) => sessionSignals.publish(gameId, { kind: 'plugin-settings', version: plugin + ':' + Date.now() + ':' + Math.random().toString(36).slice(2) }),
    // A plugin published new state for its page side (tavernUi.watchState re-reads it).
    publishState: (gameId, plugin, name) => sessionSignals.publish(gameId, { kind: 'plugin-state:' + plugin + ':' + name, version: Date.now() + ':' + Math.random().toString(36).slice(2) }),
    reservedToolNames: [
      ...backgroundTools,
      HISTORY_RECALL_TOOL,
      VARIABLE_READ_TOOL,
      CHARACTER_DESIGN_READ_TOOL,
      CHARACTER_DESIGN_SAVE_TOOL,
      CHARACTER_DESIGN_REUSE_TOOL,
    ].map(tool => tool?.name).concat([
      'posture_submit', 'ledger_submit', STYLE_REFERENCE_TOOL_NAME,
      STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME,
      'character_design_finish', 'worldbook_search', QUERY_LOREBOOK_TOOL, USE_SKILL_TOOL,
      ...WORLDBOOK_ACCESS_TOOLS.filter(name => name !== 'read'), WORKBENCH_LOREBOOK_TOOL,
      'web_search', 'web_fetch', 'skill',
    ]).filter(Boolean),
    media: pluginMedia,
    data: pluginData,
    projectGameForeground(gameId, projection) {
      const prior = gameForegroundQueues.get(gameId) || Promise.resolve()
      const work = prior.catch(() => {}).then(async () => {
        const chat = await chatHeaderForSession(gameId, [])
        const latest = chat && await pluginData.readMode(chat.id)
        if (!latest || latest.revision !== projection.revision) return
        if (!sessionPatch.serverReady) throw new Error('玩法前台记录需要会话兼容模块，请重启酒馆后重试')
        await restoreGameModeForeground(foregroundSessionHost, gameId, projection)
      })
      gameForegroundQueues.set(gameId, work)
      void work.finally(() => { if (gameForegroundQueues.get(gameId) === work) gameForegroundQueues.delete(gameId) }).catch(() => {})
      return work
    },
    pluginData: pluginDataStore,
    generationPresets: {
      list: presetLibrary.listForGeneration,
      read: presetLibrary.readForGeneration,
      async currentId(sessionId) {
        const chat = await chatHeaderForSession(sessionId, ['runtimePresetSnapshot.presetPath'])
        return chat?.runtimePresetSnapshot?.presetPath
      },
    },
    ...pluginTurns,
    async readReceiptVisibility(turn) {
      const chat = await chatHeaderForSession(turn.sessionId, ['cardPath', 'cardId', 'cardDefinitionSnapshot', 'mvuVisibility', 'mvu.visibility'])
      if (!chat || chat.cardPath !== turn.card.path) throw new Error('Receipt card changed')
      const extensions = await readCardExtensions(chat.cardPath || chat.cardId, chat)
      if (!extensions) throw new Error('Receipt card unavailable')
      return extensions.mvuVisibility ?? chat.mvuVisibility ?? chat.mvu?.visibility ?? null
    },
    readReplyPrefix,
    async readStreamingTurn(sessionId) {
      const [header, latest] = await Promise.all([
        chatHeaderForSession(sessionId, ['regenInProgress']),
        pluginTurns.readTurnState(sessionId),
      ])
      if (!latest) return 0
      const running = agentRegistry.get(sessionId)?.phase?.kind === 'running' || header?.regenInProgress === true
      if (!running) return 0
      if (header?.regenInProgress === true && latest.turn > 0) return latest.turn
      return latest.turn + 1
    },
    resolveGalleryContext,
    backgroundModel: async sessionId => backgroundModelSelection(await backgroundConfigForSession(sessionId)),
    modelCatalog: tavernModelCatalog,
    foregroundModel: async sessionId => {
      const id = str(sessionId)
      if (!id) return null
      if (agentRegistry.get(id)?.session) return modelSelection(id)
      try { return await withForegroundTaskAgent(id, () => modelSelection(id)) }
      catch { return modelSelection(id) }
    },
    async readPlayMaterial(sessionId) {
      const chat = await chatForSession(str(sessionId))
      if (!chat) return null
      const cardPath = str(chat.cardPath || chat.cardId)
      const card = await readChatCard(chat).catch(() => null)
      let worldbookEntries = []
      let constantWorldbookText = ''
      try {
        const bound = card ? await playWorldbooks.read(chat, card) : null
        worldbookEntries = Array.isArray(bound?.view?.entries)
          ? bound.view.entries.map(entry => ({
              title: str(entry?.title || entry?.comment).trim(),
              keys: Array.isArray(entry?.primaryKeys) ? entry.primaryKeys : (Array.isArray(entry?.keys) ? entry.keys : []),
              constant: entry?.constant === true,
              enabled: entry?.enabled !== false,
              channel: entry?.channel,
              content: str(entry?.content),
            }))
          : []
        constantWorldbookText = str((await getCandidateWorldbookPreparation()?.get(str(chat.sessionId)))?.context || '')
      } catch {}
      const activatedTitles = new Set()
      for (const item of Array.isArray(chat?.lastWorldBookRecall?.activated) ? chat.lastWorldBookRecall.activated : []) {
        const title = str(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid).trim()
        if (title) activatedTitles.add(title)
      }
      for (const item of Array.isArray(chat?.preparedWorldBook?.activated) ? chat.preparedWorldBook.activated : []) {
        const title = str(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid).trim()
        if (title) activatedTitles.add(title)
      }
      if (chat?.worldBookReads && typeof chat.worldBookReads === 'object') {
        for (const key of Object.keys(chat.worldBookReads)) activatedTitles.add(str(key).trim())
      }
      let scriptWindow = null
      if ((chat.mode || 'story') === 'script' && cardPath) {
        try {
          const rawScript = await readScript(cardPath)
          const script = scriptForState(rawScript, chat.scriptState)
          if (script && Array.isArray(script.chunks) && script.chunks.length > 0) {
            scriptWindow = scriptContinuity.inspect({ script, state: chat.scriptState, request: { kind: 'choice' } })
          }
        } catch {}
      }
      const playGuides = await resolveTurnGuides({
        stage: 'read-material',
        chat,
        guideSections: pluginApi?.guideSections,
      }).catch(() => ({ texts: Array.isArray(chat.guides) ? chat.guides.map(g => str(g?.text ?? g).trim()).filter(Boolean) : [] }))
      return {
        posture: '',
        guides: playGuides.texts,
        ledger: null,
        constantWorldbookText,
        worldbookEntries,
        activatedWorldbookTitles: Array.from(activatedTitles).filter(Boolean),
        scriptWindow,
      }
    },
    decisionJudge: {
      status: (owner,gameId) => getNarrativeDamper().judgeStatus(owner,gameId),
      judge: (input,owner) => getNarrativeDamper().judge(input,owner),
    },
    narrativeDamper: {
      turnContextForPlugin: (...a) => getNarrativeDamper().turnContextForPlugin(...a),
      applyDiceOutcomeShift: (...a) => getNarrativeDamper().applyDiceOutcomeShift(...a),
    },
    // 内置插件 dsh-tavern-narrative-damper 的面板在这里读写阻尼器设置；设置页本身不在宿主设置里。
    damperSettings: {
      read: options => requireDamperSettings().read(options),
      update: patch => requireDamperSettings().update(patch),
      updateGameConfig: (chatId, input) => requireDamperSettings().updateGameConfig(chatId, input),
      setKey: input => requireDamperSettings().setKey(input),
      test: config => requireDamperSettings().test(config),
    },
    readTavernSettings,
    updateTavernSettings,
    async presetCatalog(sessionId) {
      const cat = await presetLibrary.catalog()
      const presets = (Array.isArray(cat?.presets) ? cat.presets : [])
        .filter(item => item && item.valid === true && item.recognized === true)
        .map(item => ({
          path: str(item.path),
          title: str(item.title || item.path),
          phaseCounts: item.phaseCounts && typeof item.phaseCounts === 'object'
            ? {
                front: Number(item.phaseCounts.front) || 0,
                middle: Number(item.phaseCounts.middle) || 0,
                back: Number(item.phaseCounts.back) || 0,
              }
            : { front: 0, middle: 0, back: 0 },
        }))
      let gamePresetPath = ''
      let gamePresetTitle = ''
      if (sessionId) {
        const chat = await chatForSession(str(sessionId))
        const snap = chat ? await getResolveChatRuntimePreset()(chat).catch(() => null) : null
        gamePresetPath = str(snap?.presetPath || chat?.runtimePresetPath)
        gamePresetTitle = str(snap?.presetTitle || '')
        if (gamePresetPath && !gamePresetTitle) {
          const found = presets.find(item => item.path === gamePresetPath)
          if (found) gamePresetTitle = found.title
        }
      }
      return { presets, gamePresetPath, gamePresetTitle }
    },
    readDefaultPlayerName: async () => (await readTavernSettings()).defaultPlaySettings.playerName,
    readPlayerName: async sessionId => (await chatHeaderForSession(sessionId, ['macroState']))?.macroState?.userName,
    writeDefaultPlayerName: async playerName => (await updateTavernSettings({ defaultPlaySettings: { playerName } })).defaultPlaySettings.playerName,
    writePlayerName: (...args) => getSetPlayerName()(...args),
    readCard: readPluginCard,
    readCharacterDesign: async (sessionId, input) => {
      const chat = await chatForSession(sessionId)
      if (!chat) throw Object.assign(new Error('这一局不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return JSON.parse(await characterDesignDocuments.execute(chat.id, { name: CHARACTER_DESIGN_READ_TOOL.name, arguments: input || {} }))
    },
    readCharacterDesigns: async sessionId => projectCharacterDesignDocument((await chatForSession(sessionId))?.characterDesignDocument),
    saveCharacterDesign: async (sessionId, input) => {
      const chat = await chatForSession(sessionId)
      if (!chat) throw Object.assign(new Error('这一局不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return JSON.parse(await characterDesignDocuments.execute(chat.id, { name: CHARACTER_DESIGN_SAVE_TOOL.name, arguments: input }))
    },
    removeCharacterDesign: removeCharacterDesignEntry,
    listCards,
    listGames: async ({ includeWorkbench = false } = {}) => (await getListTavernSessions()())
      .filter(row => includeWorkbench ? (groupOfMode(row?.mode) === 'play' || str(row?.mode) === 'card') : groupOfMode(row?.mode) === 'play')
      .map(row => ({
        gameId: str(row.sessionId),
        chatId: str(row.id),
        title: str(row.title),
        card: str(row.cardPath),
        cardName: str(row.cardName),
        mode: str(row.mode || 'story'),
        updatedAt: Number(row.updatedAt) || 0,
        createdAt: Number(row.createdAt) || 0,
      })),
    exportGameMarkdown: async (sessionId, title) => await exportConversation('', sessionId, title),
    exportGameSave: async (sessionId, options = {}) => await exportGameSave(sessionId, { images: options.images !== false, format: 'buffer' }),
    readTranscript: async (sessionId, from, to) => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const messages = Array.isArray(full.messages) ? full.messages : []
      const turnOf = []
      let inferred = 1
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]
        if (msg?.role === 'user') inferred += 1
        if (msg?.role === 'assistant') turnOf[i] = Math.max(1, Number(msg.turn) || (msg.greeting === true ? 1 : inferred))
      }
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role !== 'user') continue
        let assigned = Number(messages[i].turn) || 0
        if (!assigned) {
          for (let j = i + 1; j < messages.length; j++) {
            if (messages[j]?.role === 'assistant') { assigned = turnOf[j] || 0; break }
          }
        }
        turnOf[i] = assigned
      }
      const rows = []
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]
        if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
        const turn = turnOf[i] || 0
        if (from !== undefined && turn > 0 && turn < from) continue
        if (to !== undefined && turn > to) continue
        rows.push({
          index: i,
          turn,
          role: msg.role,
          greeting: msg.greeting === true,
          text: str(msg.text),
          sourceText: str(msg.sourceText ?? msg.text),
          ...(Object.prototype.hasOwnProperty.call(msg, 'projectionText') ? { projectionText: str(msg.projectionText) } : {}),
          ...(msg.variables && typeof msg.variables === 'object' ? { variables: msg.variables } : {}),
          createdAt: Number(msg.createdAt) || 0,
        })
      }
      return { gameId: str(full.sessionId), chatId: str(full.id), rows }
    },
    getTimeline: async sessionId => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const messages = Array.isArray(full.messages) ? full.messages : []
      const turns = []
      let inferred = 1
      for (const msg of messages) {
        if (msg?.role === 'user') inferred += 1
        if (msg?.role !== 'assistant') continue
        const turn = Math.max(1, Number(msg.turn) || (msg.greeting === true ? 1 : inferred))
        const rawSwipes = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [str(msg.sourceText ?? msg.text)]
        const swipeId = Math.max(0, Math.min(rawSwipes.length - 1, Number(msg.swipeId) || 0))
        turns.push({
          turn,
          greeting: msg.greeting === true,
          swipeId,
          swipeCount: rawSwipes.length,
          swipes: rawSwipes.map((item, index) => ({
            index,
            current: index === swipeId,
            length: str(typeof item === 'string' ? item : item?.text).length,
          })),
        })
      }
      return {
        gameId: str(full.sessionId),
        chatId: str(full.id),
        branchId: str(full.timeline?.branchId),
        revision: Number(full.timeline?.revision) || 0,
        turns,
      }
    },
    readModelRequests: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      const index = await modelRequestLog.list(chat.id)
      const availableTurns = [...new Set(index.map(item => Number(item?.turn) || 0).filter(n => n > 0))].sort((a, b) => a - b)
      const ev = await modelRequestLog.evidence(chat.id, turn)
      return {
        chatId: chat.id,
        availableTurns,
        keepTurns: MODEL_REQUEST_KEEP_TURNS,
        keepBytes: MODEL_REQUEST_KEEP_BYTES,
        requests: ev.requests || [],
      }
    },
    readWorldbookRecall: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      return await worldbookRecallLog.read(chat, turn)
    },
    readGameSnapshot: async sessionId => {
      const full = await chatHeaderForSession(sessionId, [
        'id', 'sessionId', 'cardPath', 'cardName', 'cardContextSnapshot', 'cardContextSnapshotVersion',
        'runtimePresetPath', 'runtimePresetSnapshot', 'regexOverrides', 'macroState',
      ])
      if (!full) return null
      const snapshot = str(full.cardContextSnapshot)
      return {
        gameId: str(full.sessionId),
        chatId: str(full.id),
        card: str(full.cardPath),
        cardName: str(full.cardName),
        cardSnapshotVersion: Math.max(0, Number(full.cardContextSnapshotVersion) || 0),
        cardSnapshotDigest: snapshot === '' ? '' : createHash('sha256').update(snapshot).digest('hex').slice(0, 16),
        presetPath: str(full.runtimePresetPath),
        presetSnapshot: full.runtimePresetSnapshot ?? null,
        regexOverrides: full.regexOverrides ?? null,
        macroState: full.macroState ?? null,
      }
    },
    readRegexComposition: async sessionId => {
      const full = await chatHeaderForSession(sessionId, [
        'id', 'sessionId', 'cardPath', 'cardId', 'cardDefinitionSnapshot', 'runtimePresetSnapshot', 'regexOverrides',
      ])
      if (!full) return null
      const extensions = await readCardExtensions(full.cardPath || full.cardId, full)
      const scripts = composeTavernRegexScripts(extensions, full.runtimePresetSnapshot?.regexScripts, full.regexOverrides?.preset)
      return { gameId: str(full.sessionId), scripts }
    },
    readRegexLibrary: async () => {
      const state = await regexManager.read('')
      return { revision: str(state?.revision), global: Array.isArray(state?.global) ? state.global : [] }
    },
    readDisplayRuntime: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      const recent = await displayRuntimeStore.recent(chat.id)
      const availableTurns = Object.keys(recent || {}).map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
      if (turn !== undefined) return { turn, capture: recent?.[String(turn)] ?? null, availableTurns }
      return { availableTurns, turns: recent || {} }
    },
    readRuntimeHealth: () => runtimeHealthReport({ version: tavernVersion, performance: requestPerformance, logs: runtimeLogs }),
    validateCard: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const { validateCardFile } = await import('../domain/card-validation.js')
      return await validateCardFile({ path: cardPath, readText: fileResources.readText, cardChecks: modTools.filter(tool => tool.checkCard).map(tool => tool.checkCard) })
    },
    worldBooks: {
      list: async () => await worldBooks.catalog(),
      binding: async cardPath => await worldBooks.binding(cardPath),
      read: async locator => {
        const record = await worldBooks.get(locator)
        return record ? {
          source: record.source,
          name: str(record.view?.displayName),
          revision: record.revision ?? null,
          globalEnabled: Boolean(record.globalEnabled),
          entries: Array.isArray(record.view?.entries) ? record.view.entries.map(({ rawEntry: _raw, ...entry }) => entry) : [],
        } : null
      },
      update: async (locator, request, expectedRevision) => {
        if (expectedRevision !== undefined && expectedRevision !== null) {
          const current = await worldBooks.revision(locator)
          if (current !== expectedRevision) {
            throw Object.assign(new Error('世界书版本已变化，请重新读取后再修改'), { code: 'TAVERN_PLUGIN_REVISION_CONFLICT', revision: current })
          }
        }
        const result = await worldBooks.update(locator, request)
        return {
          source: result.source,
          name: str(result.view?.displayName),
          revision: result.revision ?? (await worldBooks.revision(locator).catch(() => null)),
          entryCount: Number(result.view?.entryCount) || 0,
        }
      },
    },
    sendPlayerInput: async (sessionId, text) => {
      const requestId = randomUUID()
      await ctx.get('sessionController').prompt({ sessionId, requestId, content: [{ type: 'text', text }], mode: 'followup' }, new AbortController().signal)
      return { requestId }
    },
    rollbackToTurn: async (sessionId, turn) => {
      await getReconcileStory()(sessionId)
      const view = await getRollbackToTurn()(sessionId, '', turn)
      notifyPluginTimeline(sessionId, 'rollback', { turn: view?.rolledBackTo?.latest ?? turn })
      return { turn: view?.rolledBackTo?.latest ?? turn }
    },
    readCardRaw: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      const workspace = await readCardWorkspace(cardPath)
      return workspace === undefined ? null : cardPreparation.present({ card: workspace, as: 'raw' })
    },
    updateCardRaw: async (card, operations, owner, options = {}) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const changed = (await updateCard(cardPath, {}, { ts: Date.now(), summary: '插件 ' + owner + ' 修改' }, operations, options)).changed === true
      return { changed, revision: await cardProjectionRevision(cardPath) }
    },
    // Plugins writing a card's cast and packs: the same store and checks as the player's stage page.
    editCast: async (card, change) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      await change(castAssets, cardPath)
      await castAssetsChanged(cardPath)
    },
    saveCardPack: async (card, { id, format, title, files }) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const { pack } = await assetPacks.importFiles(files, { id, format, title })
      const current = (await castAssets.read(cardPath)).packs || []
      await castAssets.bindPacks(cardPath, current.filter(item => item.id !== pack.id).concat([{ id: pack.id, contentHash: pack.contentHash, format: pack.format, title: pack.title, name: '' }]))
      await castAssetsChanged(cardPath)
      return { id: pack.id, contentHash: pack.contentHash }
    },
    removeCardPack: async (card, id) => {
      const cardPath = normalizeResourcePath(card, 'card')
      const current = (await castAssets.read(cardPath)).packs || []
      if (!current.some(item => item.id === id)) return false
      await castAssets.bindPacks(cardPath, current.filter(item => item.id !== id))
      await castAssetsChanged(cardPath)
      return true
    },
    cardRevision: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return await cardProjectionRevision(cardPath)
    },
    // Tavern decides where its own tools show; a plugin may only scope the tools it registered.
    isControlledTool: name => getControlledToolNames().has(name),
    getGuideQueue,
    setGuideQueue,
    editGuideQueue,
    resolveDirectorGuideSection,
    skills: tavernSkills,
    addSkillRoot: addPluginSkillRoot,
    registerWorldbookStrategy: playWorldbooks.registerStrategy,
    readCardImage: async sessionId => {
      const header = await chatHeaderForSession(sessionId, ['cardPath'])
      const cardPath = str(header?.cardPath)
      if (!cardPath || !await fileResources.hasCardImage(cardPath).catch(() => false)) return null
      return { url: '/api/dsh-tavern/card-image?path=' + encodeURIComponent(cardPath), mediaType: 'image/png' }
    },
    readHistory: readPluginHistory,
    readCast,
    readRequestContext: async (sessionId, turn) => foregroundRequestContext(await chatHeaderForSession(sessionId, ['foregroundFrames', 'timeline']), turn),
    async readStorySettingPrefix(sessionId) {
      const window = await boundedHistory.forSession(sessionId, { lastAssistant: true, messageFields: ['role', 'turn'] })
      const chat = window ? normalizeChat(window.chat) : await chatForSession(sessionId)
      if (!chat || !['story', 'script'].includes(chat.mode || 'story')) return ''
      const card = chat.cardPath || chat.cardDefinitionSnapshot ? await readChatCard(chat).catch(() => null) : null
      const saved = playCardSnapshots.settled(chat)
      const prefix = saved ?? (card ? (await contextPlanner.plan({ purpose: 'play-card-snapshot', chat, card })).text : '')
      const fixed = sessionStablePrefixSections(null, prefix).filter(section =>
        ['tavern:character-card', 'tavern:player-persona', 'tavern:card-system-prompt'].includes(section.name))
      const worldbook = card || chat.openingWorldbookSnapshot ? await playWorldbooks.projectPrefix(chat, card, { restore: false }) : null
      return withCurrentWorldbook(fixed, worldbook?.prefixContext).map(section => section.text).join('\n\n')
    },
    listCardPacks: sessionId => cardPacksOf(sessionId),
    runningUserPlugins,
    loaderOrigin: fiber => loaderOrigin(ctx.get('loader'), fiber),
    cardScope: () => cardPlugins.scope(),
    cardPathOf: async sessionId => str((await chatHeaderForSession(str(sessionId), ['cardPath']))?.cardPath) || null,
    cardGameModeOf: async sessionId => {
      const cardPath = str((await chatHeaderForSession(str(sessionId), ['cardPath']))?.cardPath)
      return cardPath ? cardGameMode((await readLatestCard(cardPath))?.extensions) : ''
    },
    readCardPackFile: async (sessionId, packId, file) => {
      const pack = (await cardPacksOf(sessionId)).find(item => item.id === packId)
      const found = pack ? await assetPacks.file(pack.id, pack.contentHash, file) : undefined
      if (!found) throw Object.assign(new Error('素材包里没有这个文件：' + file), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return { data: await readFile(found.path), mediaType: found.mediaType, size: found.size }
    },
    synthesizeSpeech: (sessionId, line) => speakLine(sessionId, line),
    speechProvidersChanged: () => speechBridge.sync(),
    generateImage: (input, source) => assetGeneration.image(input, source),
    readCastAssets: async sessionId => {
      const card = await castCardOf(sessionId)
      return {
        player: card.player,
        card: { name: card.name, imageUrl: '/api/dsh-tavern/card-image?path=' + encodeURIComponent(card.path) },
        characters: await castView(sessionId, card.path, await castAssets.read(card.path)),
      }
    },
    readActivity: async sessionId => {
      const chat = await taskStateReader.forSession(sessionId)
      const activity = chat ? getBackgroundTasks().activity(chat) : null
      return {
        generating: agentRegistry.get(str(sessionId))?.phase?.kind === 'running',
        settling: !!activity && (activity.busy === true || activity.phase === 'pending'),
      }
    },
    writeVariables: writePluginVariables,
    editText: async (material, text, options) => {
      await getBodyEditor().replaceText(material.sessionId, text, { polish: options?.polish === true })
      notifyPluginTimeline(material.sessionId, 'edit', { settled: true })
    },
    regenerateLatest: async (sessionId, guidance, target) => {
      const { view } = await getDispatchMethod()('regenBody', { sessionId, guidance, [PLUGIN_REGENERATION_TARGET]: target })
      return view?.aborted ? { aborted: true } : view.pluginRegeneration
    },
    generateCandidates: async ({ gameId, guidance = '', count = 3, transient = true, signal } = {}) => {
      const candidateGenerator = getCandidateGenerator()
      if (transient !== false) {
        return await candidateGenerator.generateTransient({ sessionId: gameId, guidance, count, signal })
      }
      signal?.throwIfAborted()
      const chat = await getCandidateContextReader().forSession(gameId)
      const latestMessage = chat?.messages?.findLast(message => message?.role === 'assistant')
      const session = sessionStore.get(gameId) || agentRegistry.get(gameId)?.session
      const turn = Number(latestMessage?.turn) || 0
      const messageId = str(assistantResultForTurn(session, turn)?.event?.data?.message?.id || latestMessage?.id)
      const result = await candidateGenerator.generate({ sessionId: gameId, messageId, guidance })
      const choices = Array.isArray(result?.choices) ? result.choices : []
      return {
        ok: true,
        candidates: choices.slice(0, count).map(choice => ({
          text: str(choice?.text).trim(),
          ...(choice?.routeTag ? { label: str(choice.routeTag).trim() } : {}),
          ...(choice?.type ? { type: choice.type } : {}),
          ...(choice?.actor ? { actor: choice.actor } : {}),
          ...(choice?.routeTag ? { routeTag: choice.routeTag } : {}),
        })).filter(item => item.text !== ''),
        mode: chat?.mode || 'story',
        ...(result?.traceSessionId ? { traceSessionId: result.traceSessionId } : {}),
        transient: false,
      }
    },
    runTask: runPluginTask,
    getTaskContext: async ({ gameId, sessionId, selection } = {}) => {
      const targetId = str(sessionId)
      if (!targetId) return null
      const session = sessionStore.get(targetId) || agentRegistry.get(targetId)?.session || null
      const meter = ctx.get?.('tokenMeter')
      let pressure = null
      if (session && typeof meter?.contextPressure === 'function') {
        try { pressure = meter.contextPressure(session) } catch { pressure = null }
      }
      let usedTokens = Number(pressure?.projectedTokens ?? pressure?.pressureTokens)
      let contextWindow = Number(pressure?.contextWindow)
      if (!(Number.isFinite(usedTokens) && usedTokens >= 0) && typeof modelRequestLog?.latestForSession === 'function') {
        const chat = gameId ? await chatHeaderForSession(gameId, ['id']).catch(() => null) : null
        const latest = await modelRequestLog.latestForSession(targetId, '', chat?.id, { scope: 'background', summaryOnly: true }).catch(() => null)
        const recorded = Number(latest?.cacheDiff?.usage?.totalInputTokens)
        if (Number.isFinite(recorded) && recorded >= 0) usedTokens = recorded
      }
      if (selection?.provider && selection?.model && typeof llm?.resolveModelInfo === 'function') {
        const info = await Promise.resolve(llm.resolveModelInfo(selection.provider, selection.model)).catch(() => null)
        const modelWindow = Number(info?.context?.contextWindow)
        if (Number.isFinite(modelWindow) && modelWindow > 0) contextWindow = modelWindow
      }
      if (!(Number.isFinite(usedTokens) && usedTokens >= 0 && Number.isFinite(contextWindow) && contextWindow > 0)) return null
      return {
        usedTokens: Math.round(usedTokens),
        contextWindow: Math.round(contextWindow),
        percent: Math.min(100, Math.max(0, Math.round((usedTokens / contextWindow) * 100)))
      }
    },
    compactTaskSession: async ({ gameId, sessionId, selection, signal } = {}) => {
      const targetId = str(sessionId)
      if (!targetId) throw new Error('没有可压缩的子代理会话')
      const result = await backgroundAgentRunner.compact({
        sessionId: targetId,
        parentSessionId: str(gameId),
        ...(selection?.provider && selection?.model ? { selection } : {}),
        signal,
      })
      return {
        compacted: Boolean(result),
        message: result ? '压缩完成' : '没有可压缩的历史',
      }
    },
    async readStoryRevision(sessionId) {
      const chat = await chatHeaderForSession(sessionId, ['id', '_storageRevision', 'timeline.branchId'])
      return Number.isSafeInteger(chat?._storageRevision) ? JSON.stringify([chat.id, chat.timeline?.branchId, chat._storageRevision]) : null
    },
    readPublishedHistory: (sessionId, throughTurn) => readPluginHistory(sessionId, 1, throughTurn, { publishedOnly: true }),
    recallHistory: input => historyRecall.recall(input),
    async readStorySummaries(sessionId, throughTurn) {
      const header = await chatHeaderForSession(sessionId, ['compaction'])
      if (!throughTurn || !header?.compaction?.volumes?.some(volume => volume.sourceRange)) return []
      return readVerifiedStorySummaries(await readOnlyChatForSession(sessionId), throughTurn)
    },
    async readTaskVariables(sessionId, args) {
      return readVariables(await readOnlyChatForSession(sessionId), args, { settledOnly: true })
    },
    async recallTaskHistory(sessionId, args, scope, throughTurn) {
      const chat = await historyRecallChat(sessionId)
      return historyRecall.recall({ ...args, chat, scope, audience: 'background', throughTurn })
    },
    startManualTask: ({ gameId, key, input }) => getStartPluginTask()(gameId, key, input),
    publish: sessionId => sessionSignals.publish(sessionId, { kind: 'plugin-media', version: String(Date.now()) + ':' + Math.random().toString(36).slice(2) }),
  })

  // A figure's name, 触发词 and outfit names: in its 配图 人物库 record, the one place (image-character-records.js, ADR 0011).
  figureRecords = createFigureRecords({
    api: pluginApi,
    recordFile: path.join(dataRoot, 'plugins', 'dsh-tavern-image', 'definitions.json'),
    log: text => console.warn('dsh-tavern: ' + text),
  })

  // A pack leaving this library (export, copy) takes its figures' 配图 外貌 and 参考图 along as dsh.image-character; the
  // asset library asks here, the figure records (image-character-records.js) move it back into a record where the pack lands.
  const figureImageExtras = {
    async forFigures({ packId, figureIds }) {
      const extras = {}
      for (const figureId of figureIds) {
        const state = await findFigureImageCharacter(pluginApi, { packId, figureId })
        if (state.status === 'unavailable') return {}
        const extension = state.status === 'linked' && imageCharacterExtension(state.character)
        if (extension) extras[figureId] = extension
      }
      return extras
    },
    // the bytes of a 参考图 an extension above names that the pack does not hold (one uploaded in the 配图 人物库)
    async media({ packId, figureId, media }) {
      const { providerId, character } = await findFigureImageCharacter(pluginApi, { packId, figureId })
      const referenceImage = [character.referenceImage, ...character.outfits.map(outfit => outfit.characterOutfitImage)].find(image => image?.id === media)
      const { data } = await pluginApi.imageCharacters('readReferenceImage', { providerId, referenceImage })
      return { bytes: data }
    },
    // an update confirmed with 「用导入的外貌」 for these figures (asset library applyImport adoptLooks), before it is written
    adopt(input) { figureRecords.adopt(input) },
  }

  return {
    pluginApi,
    figureRecords,
    figureImageExtras,
    resolveGalleryContext,
    readPluginCard,
    readPluginHistory,
    runPluginTask,
  }
}
