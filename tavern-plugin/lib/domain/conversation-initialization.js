import { applyOpeningCommand } from './opening-command.js'
import { ensureOpeningTurn, releaseOpeningTurn, sessionEvents, appendSessionEvent, sessionScanState, withSurfaceEditTurn } from './session-events.js'
import { nativeOpeningMessageId, nativeOpeningStages, openingFrame } from './native-opening.js'
import { cardOpeningChoices } from './card-openings.js'
import { isDisplayOnlyGreeting, openingMacroContext, projectOpeningGreeting } from './opening-greeting.js'
import { projectOpeningCommit } from './runtime-content-projection.js'
import { OFFICIAL_MVU_VERSION } from './official-mvu-assets.js'
import { createScriptContinuity } from './script-continuity.js'
import { conversationModelDefaults } from './conversation-models.js'
import { normalizeDisabledForegroundTools } from './foreground-tools.js'
import { normalizeConfiguredBackgroundTasks, normalizeDefaultPluginGameSettings, normalizePlayDefaults } from './tavern-settings.js'
import { createSessionOpeningChanges, openingIsIdle } from './session-opening.js'
import { playerPersonas, selectPlayerPersona } from './player-personas.js'

function str(value) { return value === undefined || value === null ? '' : String(value) }
function groupOfMode(mode) { return !mode || mode === 'story' || mode === 'script' ? 'play' : 'card' }

/** Owns initialization, repeat-entry and opening recovery; never generates a model turn. */
export function createConversationInitialization(options) {
  const { cards, chats, snapshots, native, presets, settings, emptyCardWorkspace, present, timeline } = options
  if (!timeline || typeof timeline.apply !== 'function') throw new Error('Conversation Initialization 缺少 Story Timeline')
  const trace = options.trace || { stage: (_name, run) => run() }
  const id = options.id
  const now = options.now || Date.now
  const logger = options.logger || console
  const scriptContinuity = createScriptContinuity()
  const pending = new Map()

  function serialize(sessionId, work) {
    const key = typeof sessionId === 'string' ? sessionId : ''
    if (!key) return work()
    const previous = pending.get(key) || Promise.resolve()
    const operation = previous.catch(function () {}).then(work)
    pending.set(key, operation)
    return operation.finally(function () { if (pending.get(key) === operation) pending.delete(key) })
  }

  const opening = createSessionOpeningChanges({ chats, cards, snapshots, native, scriptContinuity, serialize, beforePlayerNameEdit: options.beforePlayerNameEdit })

  function newChat(card, mode) {
    const chatMode = mode === 'card' ? 'card' : (mode === 'script' ? 'script' : 'story')
    const hasCard = card !== null && card !== undefined && str(card.path) !== ''
    const chat = {
      id: id('chat'),
      cardPath: hasCard ? card.path : '',
      cardName: hasCard ? card.name : '卡片工作台',
      mode: chatMode,
      requestMode: 'dsh',
      scriptState: chatMode === 'script' ? { cursor: 0, recalledChunkIds: [], prepared: null, lastReference: null, totalChunks: 0, title: '', scriptVersion: 0 } : null,
      workspace: chatMode === 'card' ? emptyCardWorkspace() : null,
      messages: [],
      posture: '',
      ledger: null,
      sessionId: '',
      guides: [],
      bypassPlanId: '',
      runtimePresetSnapshot: null,
      cardContextSnapshot: '',
      cardContextSnapshotVersion: 0,
      webSearchEnabled: false,
      whiteGloveEnabled: false,
      backgroundModelSelection: null,
      macroState: { userName: '你', local: {}, global: {} },
      settleStatus: 'idle',
      settleError: null,
      lastSettle: null,
      foregroundError: null,
      preparedWorldBookContext: '',
      preparedWorldBook: null,
      nativeCommits: {},
      suppressedDshTurns: [],
      regeneratedDshTurns: {},
      pendingCardChanges: {},
      createdAt: now(),
      updatedAt: now()
    }
    return timeline.apply({ chat, intent: { kind: 'ensure' } }).chat
  }

  async function playPresetSnapshot() {
    const prepared = typeof presets.claimPreparedFullSnapshot === 'function'
      ? await presets.claimPreparedFullSnapshot()
      : undefined
    return prepared === undefined ? await presets.fullSnapshot() : prepared
  }

  async function initialize({ cardPath, sessionId, mode, openingId, userName, requestMode, preparation, cardTask, playerPersonaId, importDraft = false }) {
    if (requestMode === 'sillytavern') throw new Error('silly 模式已停用')
    const requestedMode = mode === 'card' || mode === 'revision' || mode === 'extract' ? 'card' : (mode === 'script' ? 'script' : (mode === 'story' ? 'story' : null))
    const withoutCard = str(cardPath) === '' && requestedMode === 'card'
    // These inputs only depend on the requested path, not on one another. Starting
    // them together matters on mobile storage, where serial reads dominate creation.
    const cardRead = withoutCard ? Promise.resolve(null) : trace.stage('card', () => cards.read(cardPath))
    // Extension discovery reads the same workspace. Let the card read finish any
    // legacy migration first instead of racing a second migration of the same file.
    const extensionsRead = requestedMode === 'card' ? Promise.resolve(null)
      : cardRead.then(() => trace.stage('extensions', () => cards.extensions(cardPath)))
    const [currentSettings, card, cardDefaults, script, openingExtensions] = await Promise.all([
      trace.stage('settings', () => settings()),
      cardRead,
      !withoutCard && typeof cards.startDefaults === 'function'
        ? trace.stage('cardDefaults', () => cards.startDefaults(cardPath).catch(() => null)) : Promise.resolve(null),
      withoutCard ? Promise.resolve(undefined) : trace.stage('script', () => cards.script(cardPath)),
      extensionsRead
    ])
    if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
    let defaults = normalizePlayDefaults(currentSettings.defaultPlaySettings)
    // A DSH card may suggest a preset and a few settings for its new games; the player's global defaults fill the rest.
    if (cardDefaults?.settings) defaults = normalizePlayDefaults({ ...defaults, ...cardDefaults.settings, backgroundTasks: { ...defaults.backgroundTasks, ...(cardDefaults.settings.backgroundTasks || {}) } })
    // 游玩模式内部仍是 story/script 两类：人物卡已绑定剧本时必须走剧本（script）。
    const hasScript = script !== undefined && Array.isArray(script.chunks) && script.chunks.length > 0
    let chatMode = requestedMode
    if (chatMode === null || mode === 'play') chatMode = hasScript ? 'script' : 'story'
    if (chatMode === 'script' && !hasScript) throw new Error('该人物卡尚未绑定剧本文件，请先在卡片模式绑定剧本')
    if (chatMode === 'story' && hasScript) chatMode = 'script'
    if (typeof sessionId === 'string' && sessionId !== '') {
      const current = await trace.stage('session', () => chats.resolve(sessionId))
      if (current?.requestMode === 'sillytavern') throw new Error('silly 模式已停用')
      // 同一大模式（游玩/卡片）内复用当前会话；旧的自由故事会话不会被强行切换成剧本。
      if (current !== undefined && current.cardPath === str(cardPath) && groupOfMode(current.mode) === groupOfMode(chatMode)) {
        return await trace.stage('reopen', async () => {
          if (groupOfMode(current.mode) === 'play') await snapshots.ensure(current, card)
          return await recover(sessionId, current)
        })
      }
    }
    const scriptStart = groupOfMode(chatMode) === 'play' ? preparation?.startCommand?.scriptStart : undefined
    if (scriptStart?.mode === 'story') chatMode = 'story'
    if (scriptStart?.chunk !== undefined && (!hasScript || scriptStart.chunk > script.chunks.length)) {
      throw new Error('开局剧本块不存在，请重新选择起点')
    }
    const openingUserName = groupOfMode(chatMode) === 'play' ? preparation?.startCommand?.userName : undefined
    const playerPersona = groupOfMode(chatMode) !== 'play' || importDraft ? null
      : preparation?.playerPersona !== undefined ? preparation.playerPersona
      : selectPlayerPersona(playerPersonas(currentSettings), card?.path || cardPath, playerPersonaId)
    const macroState = { userName: playerPersona?.name || str(openingUserName ?? userName).trim().slice(0, 80) || defaults.playerName, local: {}, global: {} }
    const runtimePresetSnapshot = groupOfMode(chatMode) !== 'play' ? null
      : cardDefaults?.presetPath ? await trace.stage('preset', () => presets.fullSnapshot(cardDefaults.presetPath).catch(() => playPresetSnapshot())) : await trace.stage('preset', () => playPresetSnapshot())
    // Card workbenches have no greeting and skip opening extensions.
    const openingChoices = chatMode === 'card' ? [] : cardOpeningChoices(card)
    const usesMvu = chatMode !== 'card' && (
      (Array.isArray(openingExtensions && openingExtensions.mvuResources) && openingExtensions.mvuResources.some(function (item) { return item.enabled !== false }))
      || openingChoices.some(function (choice) { return /<(?:initvar|json_?patch)>|_\.(?:set|insert|assign|remove|unset|delete|add)\(/i.test(choice.text) })
    )
    if (preparation?.openingMessages && groupOfMode(chatMode) === 'play') {
      for (const choice of openingChoices) {
        const preparedText = preparation.openingMessages[choice.id];
        if (typeof preparedText === 'string') choice.text = preparedText;
      }
    }
    const greeting = projectOpeningGreeting({ card, choices: openingChoices, openingId: chatMode === 'card' ? '' : str(openingId),
      macroState, playerPersona, extensions: openingExtensions, preset: runtimePresetSnapshot, usesMvu,
      keepGreeting: preparation?.startCommand?.keepGreeting, timestamp: now() })
    // connectWorkspace 返回时，Agent 注册偶尔仍在异步完成。先等到原生会话可写，
    // 再落盘 Tavern 对话，避免失败时留下只有映射、没有原生开场白的半初始化记录。
    const openingTarget = typeof sessionId === 'string' && sessionId !== '' ? await trace.stage('waitSession', () => native.wait(sessionId)) : undefined
    const chat = newChat(card, chatMode || 'story')
    if (typeof sessionId === 'string') chat.sessionId = sessionId
    if (chatMode === 'card' && typeof cardTask === 'string' && cardTask) {
      chat.task = cardTask
      await options.workbenchTaskForChat?.(chat)
    }
    if (chat.mode === 'story') chat.scriptOptOut = scriptStart?.mode === 'story'
    chat.bypassPlanId = runtimePresetSnapshot && runtimePresetSnapshot.planId || ''
    chat.runtimePresetSnapshot = runtimePresetSnapshot
    chat.runtimePresetPath = str(runtimePresetSnapshot && runtimePresetSnapshot.presetPath)
    chat.macroState = greeting.macroState
    if (playerPersona) chat.playerPersona = structuredClone(playerPersona)
    if (groupOfMode(chatMode) === 'play' && (importDraft || playerPersonaId != null)) chat.playerPersonaOverride = true
    // Card-bound card sessions, including the edit task, keep the card Agent persona
    // and receive the foreground card + constant-worldbook snapshot, refreshed when the card or lorebook changes.
    // Play sessions keep no world book copy: they read the library, so an edit to
    // the book or the card takes effect in games that are already running.
    // Sessions created by the retired edit experiment keep their cardEditContext.
    if (chatMode === 'card' && card !== null) chat.cardReferenceContext = { version: 1 }
    chat.webSearchEnabled = groupOfMode(chat.mode) === 'play' && defaults.webSearchEnabled
    chat.whiteGloveEnabled = groupOfMode(chat.mode) === 'play' && defaults.whiteGloveEnabled
    if (groupOfMode(chat.mode) === 'play') {
      chat.candidateTabs = defaults.candidateTabs
    }
    chat.conversationFeaturesVersion = 1
    if (groupOfMode(chat.mode) === 'play') Object.assign(chat, conversationModelDefaults(currentSettings))
    else chat.backgroundModelSelection = null
    chat.disabledWritingSkills = groupOfMode(chat.mode) === 'play' ? [...(currentSettings.defaultDisabledWritingSkills || [])] : []
    chat.disabledForegroundTools = groupOfMode(chat.mode) === 'play' ? normalizeDisabledForegroundTools(currentSettings.defaultDisabledForegroundTools) : []
    chat.backgroundConfigVersion = 1
    chat.backgroundTasks = normalizeConfiguredBackgroundTasks(groupOfMode(chat.mode) === 'play' ? defaults.backgroundTasks : {})
    chat.mvu = usesMvu ? {
      enabled: true,
      owner: 'official',
      runtime: 'magvarupdate',
      upstreamCommit: OFFICIAL_MVU_VERSION.commit,
      diagnostics: [],
      openingInitialization: {
        version: 2,
        status: 'pending'
      }
    } : { enabled: false }
    // The opening draft already projected this book; rebuilding the prefix from
    // that projection avoids a second read and inspect of the same document.
    // New games keep no copy: they follow the library, so an edit takes effect.
    const preparedBook = preparation && groupOfMode(chatMode) === 'play'
      ? (preparation.worldbook || null)
      : undefined
    await trace.stage('snapshot', () => snapshots.prepare(chat, card, preparedBook))
    chat.openingText = greeting.nativeText
    chat.presentationWarnings = greeting.warnings
    if (chat.mode === 'script') {
      chat.scriptState = scriptContinuity.startAligned(script, greeting.row?.text ?? '',
        scriptStart?.chunk !== undefined ? scriptStart.chunk - 1 : card.script_start)
      chat.scriptState = scriptContinuity.transition({ script, state: chat.scriptState,
        event: { kind: 'set-chunk-size', chunkSize: currentSettings.scriptChunkSize || 500 } }).state
    }
    if (greeting.row) chat.messages.push(greeting.row)
    if (preparation && groupOfMode(chatMode) === 'play') {
      chat.variables = structuredClone(preparation.variables || {});
      const opening = chat.messages.find(message => message.greeting);
      if (usesMvu && !opening && preparation.messageVariables?.stat_data !== undefined && preparation.messageVariables?.schema !== undefined) {
        Object.assign(chat.variables, structuredClone(preparation.messageVariables));
        chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: now() };
      }
      if (usesMvu && opening) {
        if (preparation.openingVariables) {
          opening.variables = openingChoices.map(choice => structuredClone(preparation.openingVariables[choice.id] || {}));
        }
        const built = value => value && typeof value === 'object' && !Array.isArray(value) && value.stat_data !== undefined && value.schema !== undefined;
        // No frame built the chosen floor before the start (a stage opening page): official MVU builds it in the game
        // from <initvar>, and the start's values are laid over that build once (tavern-script-host-adapter.js).
        const chosen = preparation.openingVariables?.[opening.openingId];
        if (preparation.startVariables && !built(chosen)) chat.mvu.openingStartVariables = structuredClone(preparation.startVariables);
        else if (preparation.messageVariables) opening.variables[opening.swipeId || 0] = structuredClone(preparation.messageVariables);
        // Preserve completion only when every opening carries real MVU data.
        if (opening.variables.length && opening.variables.every(built)) {
          chat.mvu.openingInitialization = { version: 2, status: 'complete', completedAt: Date.now() };
        }
      }
    }
    if (preparation && groupOfMode(chatMode) === 'play') {
      // Chat data a wizard saved before the first turn belongs to the new game.
      const opening = chat.messages.find(message => message.greeting)
      if (opening && preparation.openingPluginData) opening.tavernPluginData = structuredClone(preparation.openingPluginData)
      if (opening && preparation.messageVariables && !usesMvu) {
        if (!Array.isArray(opening.variables)) opening.variables = []
        opening.variables[opening.swipeId || 0] = structuredClone(preparation.messageVariables)
      }
      if (preparation.chatPluginMetadata) chat.tavernPluginMetadata = structuredClone(preparation.chatPluginMetadata)
      if (Array.isArray(preparation.tavernScriptPrompts) && preparation.tavernScriptPrompts.length) {
        chat.tavernScriptPrompts = structuredClone(preparation.tavernScriptPrompts)
      }
      // Floors created while the game did not exist yet keep their order behind the
      // greeting; the start command's system floor is applied after them.
      for (const row of preparation.preparedMessages || []) chat.messages.push(structuredClone(row))
      // The opening floor does not exist yet — the host sends it right after the
      // game is created — so keep what a wizard wrote for it until then.
      if (preparation.openingMessageVariables && Object.keys(preparation.openingMessageVariables).length) {
        chat.pendingOpeningMessageVariables = structuredClone(preparation.openingMessageVariables)
      }
    }
    // (values waiting for MVU's first build are not written into the setting floor's baseline either)
    // a game its player set up before it began (游戏准备, a stage opening page) is not a never-played chat, even before
    // the player's first message (the stage's card pages read it as saved)
    if (preparation?.startCommand && groupOfMode(chatMode) === 'play') chat.openingPrepared = true
    if (preparation && groupOfMode(chatMode) === 'play') applyOpeningCommand(chat, preparation.startCommand, chat.mvu?.openingStartVariables ? {} : preparation.messageVariables, now)
    delete chat.sceneOpeningWorldbook
    const hasSession = typeof sessionId === 'string' && sessionId !== ''
    if (importDraft) {
      chat.messages = []
      chat.openingText = ''
      delete chat.sceneOpeningWorldbook
      return chat
    }
    // The workbench default follows the foreground default unless set on its own.
    const group = groupOfMode(chat.mode)
    const defaultModel = group === 'play' ? currentSettings.defaultForegroundModel
      : group === 'card' ? currentSettings.defaultWorkbenchModel || currentSettings.defaultForegroundModel : null
    if (openingTarget && defaultModel) {
      try { await trace.stage('selectModel', () => native.selectModel(openingTarget, defaultModel)) }
      catch (error) {
        if (error?.code !== 'NO_ADAPTER') throw error
        // This Tavern default still points to a removed host provider. Creating
        // the opening needs no model call, so keep the host's session selection.
        logger.warn('dsh-tavern: 新对话跳过已不可用的默认模型渠道', { sessionId, provider: defaultModel.provider })
      }
    }
    await trace.stage('publish', () => chats.publish(chat))
    // Only the branch that actually created and published a playable chat
    // reaches here. Reopen, import draft, workbench and preview paths returned
    // earlier, so registration never relies on message counts or page state.
    if (hasSession && groupOfMode(chat.mode) === 'play') {
      try {
        options.onChatCreated?.({ sessionId: chat.sessionId || sessionId, chatId: chat.id })
      } catch (error) {
        logger.warn('dsh-tavern: 登记新聊天生命周期信号失败', error)
      }
    }
    if (group === 'play' && options.pluginDataStore?.updateSettings) {
      const defaultPluginValues = normalizeDefaultPluginGameSettings(currentSettings.defaultPluginGameSettings)
      if (Object.keys(defaultPluginValues).length > 0) {
        await options.pluginDataStore.updateSettings(chat.id, s => {
          for (const [owner, vals] of Object.entries(defaultPluginValues)) {
            if (!s.values[owner]) s.values[owner] = { ...vals }
          }
        })
      }
    }
    if (hasSession) await trace.stage('nativeAppend', () => appendNativeOpening(sessionId, chat, card, openingTarget))
    // Match the client's first getSession resource contract. The startChat view
    // can then seed Helper iframes without a second RPC just for resource handles.
    const view = await trace.stage('present', () => present(chat, card, preparedBook === undefined
      ? { deferResources: true } : { worldBook: preparedBook, freshSnapshot: true, deferResources: true }))
    return view
  }


  function openingText(chat, card) {
    if ((chat.mode || 'story') === 'card') return ''
    if (typeof chat.openingText === 'string') return chat.openingText
    const greeting = Array.isArray(chat.messages) ? chat.messages.find(message => message && message.greeting === true && typeof message.text === 'string') : undefined
    if (greeting !== undefined) return greeting.text
    const projection = projectOpeningCommit(card.first_mes, openingMacroContext(card, chat.macroState || {}, chat.playerPersona))
    Object.assign(chat.macroState || (chat.macroState = {}), projection.macroState)
    return projection.sessionText
  }

  function openingId(chat) { return nativeOpeningMessageId(chat.id) }

  function openingMessageIndex(events, chat, text, recovering) {
    const messageId = openingId(chat)
    let messageIndex = events.findIndex(event => event.type === 'assistant/message' && event.data?.message?.id === messageId)
    if (messageIndex < 0 && recovering) {
      // Old versions used random UUIDs. Recognize only the exact standalone
      // opening envelope; never infer ownership from ordinary conversation text.
      messageIndex = events.findIndex((event, index) => {
        const message = event.data?.message
        return event.type === 'assistant/message' && event.data.turn === 1 && event.data.step === 1
          && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(str(message?.id)) && message.role === 'assistant'
          && message.source?.kind === 'model' && message.content?.length === 1 && message.content[0].type === 'text' && message.content[0].text === text
          && events[index + 1]?.type === 'step/end' && events[index + 1]?.data.turn === 1
          && events[index + 2]?.type === 'turn/end' && events[index + 2]?.data.turn === 1
      })
    }
    return messageIndex
  }

  function appendOpeningEvents(session, chat, text, recovering, agent) {
    // DSH adds a seed boundary on restore; it is not part of the opening turn.
    const openingEvents = () => sessionEvents(session).filter(event => event.type !== 'session/end-seed')
    const messageId = openingId(chat)
    const stages = nativeOpeningStages(chat.id, text)
    // Older starts closed the reserved turn after discarding a UI-only greeting.
    // Restore its anchor using the host's existing edit-turn protocol.
    const prior = openingEvents()
    const frame = openingFrame(prior)
    if (frame < 0 || sessionScanState(session).compactionOpen) return false
    if (frame === 4 && recovering && isDisplayOnlyGreeting(chat.messages?.[0], text)
      && !prior.some(event => event.type === 'assistant/message' && event.data?.message?.id === messageId)) {
      const [type, { message }, intent] = stages[0]
      withSurfaceEditTurn(session, agent, (turn, step) => appendSessionEvent(session, type, { turn, step, message }, intent))
      return true
    }
    // The reserved opening turn/step was opened with the system head on V3+;
    // a legacy archive without that head opens it here, before the greeting.
    ensureOpeningTurn(session)
    const events = openingEvents()
    const messageIndex = openingMessageIndex(events, chat, text, recovering)
    const start = messageIndex >= 0 ? messageIndex : events.length
    let missingIndex = stages.length
    for (let index = 0; index < stages.length; index++) {
      const [type, data] = stages[index]
      const existing = events[start + index]
      if (existing) {
        if (existing.type !== type || existing.data?.turn !== 1 || (data.step !== undefined && existing.data.step !== 1)) throw new Error('开场白事件不完整且已被其他操作推进，拒绝重复写入')
        continue
      }
      if (missingIndex === stages.length) missingIndex = index
    }
    if (missingIndex === stages.length) return true
    const state = sessionScanState(session)
    // A new greeting or its step/end may only be written while turn 1 step 1 is
    // open; a missing turn/end may only be written after that step has closed.
    // A closed step or an out-of-order step must stay untouched: appending to it
    // makes the host token meter reject the whole archive.
    if (missingIndex < 2) {
      if (state.openTurn !== 1 || state.openStep !== 1) return false
    } else if (state.openTurn !== 1 || state.openStep !== null) return false
    for (let index = missingIndex; index < stages.length; index++) {
      const [type, data, intent] = stages[index]
      if (intent) appendSessionEvent(session, type, data, intent)
      else appendSessionEvent(session, type, data)
    }
    return true
  }

  async function appendNativeOpening(sessionId, chat, card, readyTarget, recovering = false) {
    let text = null
    let target = readyTarget
    const marked = chat.nativeOpeningAppended === true
    if (marked) {
      if (!recovering) return
      // A restored chat can carry the chat's nativeOpeningAppended marker without
      // the DSH session's opening event. Trusting the marker alone leaves the
      // restored session blank in DSH, which renders the landing hero instead of
      // the story view. Re-prove the event exists before skipping the repair.
      target ??= await native.wait(sessionId)
      const events = sessionEvents(target.session).filter(event => event.type !== 'session/end-seed')
      const messageId = openingId(chat)
      if (events.some(event => event.type === 'assistant/message' && event.data?.message?.id === messageId)) return
      text = openingText(chat, card)
      if (text === '') return
      if (openingMessageIndex(events, chat, text, true) >= 0) return
      // Only repair a genuinely empty original track (or its still-open turn-1
      // frame). A rotated or already populated session owns its own turns;
      // writing a turn-1 opening after later events would corrupt the log.
      const isStablePrefix = event => event.type === 'user/message' && String(event.data?.id || '').startsWith('tavern-session-prefix:')
      const hasMessages = events.some(event => (event.type === 'assistant/message' || event.type === 'user/message') && !isStablePrefix(event))
      const hasLaterTurn = events.some(event => ['turn/start', 'turn/end', 'step/start'].includes(event.type) && Number(event.data?.turn) > 1)
      const turn1Closed = events.some(event => event.type === 'turn/end' && Number(event.data?.turn) === 1)
      if (hasMessages || hasLaterTurn || turn1Closed) return
    }
    if (text === null) text = openingText(chat, card)
    target ??= await native.wait(sessionId)
    const { session, agent } = target
    const canWritePrefix = () => {
      const frame = openingFrame(sessionEvents(session))
      return frame >= 0 && frame <= 2 && agent?.phase?.kind !== 'running' && !sessionScanState(session).compactionOpen
    }
    const events = sessionEvents(session)
    const frame = openingFrame(events)
    if (!canWritePrefix() && !(frame >= 3 && agent?.phase?.kind !== 'running' &&
      (openingMessageIndex(events, chat, text, recovering) >= 0
        || (frame === 4 && recovering && isDisplayOnlyGreeting(chat.messages?.[0], text))))) return
    if (marked) logger.warn('dsh-tavern: 恢复会话缺少原生开场白，补写开场事件', { sessionId })

    if (canWritePrefix() && groupOfMode(chat.mode) === 'play' && chat.requestMode !== 'sillytavern') {
      const prefix = await trace.stage('nativeSnapshot', () => snapshots.ensure(chat, card))
      if (!canWritePrefix()) return
      await trace.stage('nativePrefix', () => native.ensurePrefix(session, prefix, Number(chat.cardContextRevision) || 0, canWritePrefix))
      await trace.stage('nativeFlush', () => native.flush(target.session))
    }
    if (groupOfMode(chat.mode) === 'card') {
      const prefix = await trace.stage('nativeSnapshot', () => snapshots.ensure(chat, card))
      if (!canWritePrefix()) return
      await trace.stage('nativePrefix', () => native.ensurePrefix(session, prefix, undefined, canWritePrefix))
      // A card-edit session mirrors the play session's prefix (prompt cache); the plain
      // workbench needs no scripted exchange: its role comes from the system prompt.
      if (chat.cardEditContext?.version === 1 && canWritePrefix()) {
        await trace.stage('nativeCardWorkspace', () => native.ensureCardWorkspace(session, chat, canWritePrefix))
      }
      await trace.stage('nativeFlush', () => native.flush(target.session))
    }
    if (agent?.phase?.kind === 'running') return
    let appended = true
    if (text !== '') {
      if (target.agent === undefined) logger.warn('dsh-tavern: Agent 尚未注册，直接使用已绑定 Session 写入开场白', { sessionId })
      appended = appendOpeningEvents(target.session, chat, text, recovering, target.agent)
      if (appended) {
        if (target.agent?.phase?.kind === 'idle') target.agent.phase.lastTurn = Math.max(Number(target.agent.phase.lastTurn) || 0, 1)
        await trace.stage('nativeFlush', () => native.flush(target.session))
      }
    } else {
      if (!canWritePrefix()) return
      // No greeting fills the reserved opening turn, so close it here and publish it as
      // used: the Agent numbers its next turn from the turn it can read, so it continues
      // after the reserved one instead of colliding with a turn left open.
      releaseOpeningTurn(target.session, target.agent)
      await trace.stage('nativeFlush', () => native.flush(target.session))
    }
    if (!appended) {
      logger.warn('dsh-tavern: 开场白事件顺序不完整，跳过补写', { sessionId })
      return
    }
    await publishNativeOpening(chat)
  }

  async function publishNativeOpening(chat) {
    if (chat.nativeOpeningAppended === true) return
    // Publish the marker in memory only after durable save succeeds. This is one
    // header field, not another whole-Chat clone/diff on a phone. Legacy adapters
    // retain their original full-write recovery contract.
    if (typeof chats.writeHeader === 'function') {
      const saved = await trace.stage('nativeMarker', () => chats.writeHeader(chat))
      chat.nativeOpeningAppended = true
      if (Number.isSafeInteger(saved?._storageRevision)) chat._storageRevision = saved._storageRevision
      if (Number.isFinite(saved?.updatedAt)) chat.updatedAt = saved.updatedAt
      return
    }
    const draft = Object.assign({}, chat, { nativeOpeningAppended: true })
    const saved = await trace.stage('nativeMarker', () => chats.write(draft, { source: 'opening.native-append' }))
    const committed = saved && typeof saved === 'object' ? saved : draft
    for (const field of Object.keys(chat)) if (!Object.hasOwn(committed, field)) delete chat[field]
    Object.assign(chat, committed)
  }

  async function recover(sessionId, chat, checkStored = false) {
    chat ??= await chats.resolve(sessionId)
    if (chat === undefined) return null
    const card = (chat.mode || 'story') === 'card' && str(chat.cardPath) === '' ? null : await cards.readChat(chat)
    if (checkStored && native.hasLive && !native.hasLive(sessionId) && groupOfMode(chat.mode) === 'play') {
      // The client checks an opening-only save before selecting it. Only the
      // stored writer can still extend its original turn at this point.
      if (chat.sessionId === sessionId && chat.requestMode === 'dsh' && chat.messages?.length === 1 && chat.messages[0].greeting === true
        && typeof chat.openingText === 'string' && chat.openingText !== '') {
        if (await native.recoverStoredOpening(sessionId, chat.id, chat.openingText)) await publishNativeOpening(chat)
      }
      return await present(chat, card)
    }
    if (card && ['story', 'script'].includes(chat.mode) && chat.requestMode === 'dsh' && chat.messages.length === 0
      && chat.openingText === '' && !chat.openingPrepared && typeof chats.update === 'function') {
      const choices = cardOpeningChoices(card)
      // A previously selected blank alternate had no persisted choice id.
      // Its empty save is indistinguishable from a discarded chooser.
      if (choices.length && choices.every(choice => choice.text.trim() !== '')) {
        const extensions = await cards.extensions(chat.cardPath, chat)
        const greeting = projectOpeningGreeting({ card, choices, macroState: chat.macroState, playerPersona: chat.playerPersona, extensions,
          preset: chat.runtimePresetSnapshot, presetOverrides: chat.regexOverrides?.preset,
          usesMvu: chat.mvu?.enabled === true, timestamp: chat.createdAt || now() })
        if (isDisplayOnlyGreeting(greeting.row, greeting.nativeText)) {
          const target = await native.wait(sessionId)
          if (openingIsIdle(target, chat.id)) {
            chat = await chats.update(chat.id, current => {
              if (current.messages.length !== 0 || current.openingText !== '' || !openingIsIdle(target, current.id)) return
              current.messages.push(greeting.row)
              current.openingText = greeting.nativeText
              current.nativeOpeningAppended = false
              current.presentationWarnings = greeting.warnings
              return current
            }, { source: 'opening.restore-display', touchUpdatedAt: false }) || chat
          }
        }
      }
    }
    await appendNativeOpening(sessionId, chat, card, undefined, true)
    const synced = await opening.recover(chat)
    return await present(synced, card)
  }

  return Object.freeze({
    start: input => serialize(input.sessionId, () => initialize(input)),
    prepareImport: input => serialize(input.sessionId, () => initialize({ ...input, mode: 'play', requestMode: 'dsh', importDraft: true })),
    ensureOpening: sessionId => serialize(sessionId, () => recover(sessionId, undefined, true)),
    switchOpening: opening.switchOpening,
    setPlayerName: opening.setPlayerName,
    setPlayerPersona: opening.setPlayerPersona,
    syncPlayerPersona: opening.syncPlayerPersona,
    openingRequest: opening.request
  })
}
