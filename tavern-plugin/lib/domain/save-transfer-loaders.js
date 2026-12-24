import { randomUUID } from 'node:crypto'
import { lstat, rm } from 'node:fs/promises'
import path from 'node:path'
import { waitForWritableSession } from './agent-readiness.js'
import { plainReplyProse } from './reply-prose.js'
import { appendSessionEvent, sessionEvents } from './session-events.js'
import { ensureSessionStablePrefix } from './session-stable-prefix.js'

function str(v) {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

export function createSaveTransferLoaders({
  ctx,
  dataRoot,
  tavernVersion,
  runtimeGeneration,
  hostCompatibility,
  sessionPatch,
  uid,
  sleep,
  agentRegistry,
  agentDefaultModel,
  sessionStore,
  profileData,
  fileResources,
  stablePrefixStorage,
  sceneWorldbookArchive,
  cardPreparation,
  cardArchives,
  readCard,
  readChatCard,
  readCardExtensions,
  deleteCard,
  worldBooks,
  presetLibrary,
  importPreset,
  runtimePresets,
  promptDocuments,
  prepareTextImport,
  readTavernSettings,
  updateTavernSettings,
  tavernRemoteAssets,
  mvuDiagnostics,
  compatibilityDiagnostics,
  apiDiagnostics,
  displayRuntimeStore,
  performanceDiagnostics,
  requestPerformance,
  runtimeLogs,
  applicationUpdater,
  fullTemplateRuntime,
  gameFootprint,
  chatPersistence,
  readChat,
  readChatRevision,
  chatForSession,
  rawWriteChat,
  updateChat,
  conversationRegistry,
  adoptConversationConfiguration,
  settlementJobs,
  importDrafts,
  tavernPresetSetup,
  getPluginApi,
  getPlayWorldbooks,
  getContextPlanner,
  getConversationInitialization,
  getSessionProjection,
  getBackgroundAgentRunner,
  getWithCompactionSession,
}) {
  let settingsTransferPromise = null
  const loadSettingsTransfer = () => (settingsTransferPromise ??= import('./settings-transfer.js').then(({ createSettingsTransfer }) => createSettingsTransfer({
    importPreset,
    presetLibrary,
    readTavernSettings,
    updateTavernSettings,
    prepareTextImport,
    promptDocuments,
  })))
  const exportSettingsBundle = async (...args) => (await loadSettingsTransfer()).exportSettingsBundle(...args)
  const importSettingsBundle = async (...args) => (await loadSettingsTransfer()).importSettingsBundle(...args)

  async function exportConversation(chatId, sessionId, title, format = 'markdown') {
    const chat = str(chatId) === '' ? await chatForSession(str(sessionId)) : await readChat(str(chatId))
    if (chat === undefined) throw new Error('当前 Session 没有绑定 Tavern 对话')
    const full = (await readChat(chat.id)) || chat
    if (format === 'jsonl') {
      const { createConversationStJsonlExport } = await import('./conversation-st-export.js')
      const exported = createConversationStJsonlExport(full, { title: str(title) })
      if (exported.messageCount === 0) throw new Error('暂无可导出的对话')
      return { filename: exported.filename, text: exported.text }
    }
    const { createConversationMarkdownExport } = await import('./conversation-text-export.js')
    const exported = createConversationMarkdownExport(full, { title: str(title), images: new Map() })
    if (exported.messageCount === 0) throw new Error('暂无可导出的对话')
    return { filename: exported.filename, text: exported.text }
  }

  let exportGameSavePromise = null
  const exportGameSave = async (...args) => {
    const fn = await (exportGameSavePromise ??= Promise.all([
      import('./game-save-snapshot.js'),
      import('./game-save-export.js'),
    ]).then(([{ assertGameSaveExportable, createGameSaveSnapshot }, { createGameSaveExporter }]) => {
      const gameSaveSnapshot = createGameSaveSnapshot({
        readChat,
        readWorldSnapshot: chatPersistence.readWorldSnapshot,
        assertIdle: chat => assertGameSaveExportable(chat, {
          agentRunning: agentRegistry.get(chat.sessionId)?.phase?.kind === 'running',
          settlementRunning: Boolean(settlementJobs.pending(chat.id)),
        }),
        readSession: async sessionId => {
          const live = sessionStore.get(sessionId)
          if (live) await sessionStore.flush(live)
          const handle = await ctx.get('sessionPersistence').open(sessionId, 'read')
          try { return { header: handle.header, inheritedEventCount: handle.inheritedEventCount, events: (await handle.read(0)).events } }
          finally { await handle.close() }
        },
      })
      return createGameSaveExporter({
        chatForSession,
        gameSaveSnapshot,
        readChatRevision,
        fileResources,
        gameFootprint,
        sceneWorldbookArchive,
        getAttachments: () => ctx.get('attachments'),
        exportPluginData: chatId => getPluginApi().exportGame(chatId),
        // 没有绑定世界书的局只能靠自己那份快照，所以只有卡确实绑着世界书时才允许省略。
        boundWorldbookPath: async cardPath => (await worldBooks.bound(cardPath))?.source?.path,
        hydratePreset: presetLibrary.snapshotDocuments.hydrate,
        tavernVersion,
      })
    }))
    return await fn(...args)
  }

  async function detachSessionWorkspace(sessionId, cwd) {
    const registry = ctx.get('workspaceRegistry')
    const workspace = registry?.resolveBySession?.(sessionId) ?? (await registry?.resolveByPath?.(cwd))
    return await workspace?.detachSession?.(sessionId)
  }

  // Older backends have no deletion reservation. Capture the identity of
  // the directory only if it was absent before the successful create.
  async function legacyCreationProof(sessionId, cwd) {
    const persistence = ctx.get('sessionPersistence')
    if (!persistence?.locate || typeof persistence.reserveDeletion === 'function') return
    let dir
    try {
      dir = path.dirname(persistence.locate({ id: sessionId, cwd }).path)
      if (!path.isAbsolute(dir) || path.basename(dir) !== sessionId) return
      await lstat(dir)
    } catch (error) {
      if (!dir || error.code !== 'ENOENT') return
      return async () => {
        const stat = await lstat(dir, { bigint: true }).catch(() => null)
        if (stat?.isDirectory() && stat.ino) return { dir, dev: stat.dev, ino: stat.ino }
      }
    }
  }

  async function removePersistedSession(sessionId, cwd, ownership) {
    const persistence = ctx.get('sessionPersistence')
    if (!persistence) return
    if (typeof persistence.reserveDeletion === 'function') {
      // A busy writer or a refused reservation is authoritative, including on JSONL.
      const reservation = await persistence.reserveDeletion(sessionId)
      try { await reservation.delete() }
      catch (error) {
        try { await reservation.release?.() } catch {}
        throw error
      }
      return
    }
    if (!ownership) return
    const located = persistence.locate?.({ id: sessionId, cwd })
    if (!located?.path) return
    const dir = path.dirname(located.path)
    if (dir !== ownership.dir) return
    const stat = await lstat(dir, { bigint: true })
    if (!stat.isDirectory() || stat.dev !== ownership.dev || stat.ino !== ownership.ino) return
    await rm(dir, { recursive: true, force: true })
  }

  let importGameSavePromise = null
  const importGameSave = async (...args) => {
    const fn = await (importGameSavePromise ??= Promise.all([
      import('./game-save-import.js'),
      import('./game-save-resources.js'),
    ]).then(([{ createGameSaveImporter }, { createGameSaveResources }]) => createGameSaveImporter({
      tavernVersion,
      dataRoot,
      readCard,
      prepareGameSaveResources: createGameSaveResources({ resources: fileResources, cardPreparation, cardArchives, removeMigrationCard: deleteCard }),
      getAttachments: () => ctx.get('attachments'),
      newChatId: () => uid('chat'),
      rawWriteChat,
      conversationRegistry,
      profileData,
      sceneWorldbookArchive,
      adoptConfiguration: adoptConversationConfiguration,
      // 导出时可以不带预设快照（同包已带预设），导入时按这局记下的预设重新冻结一份：
      // 目标机刚装回来的就是它，渲染路径照旧只读快照。
      restorePresetSnapshot: async function (chat) {
        if (!chat || chat.runtimePresetSnapshot !== undefined) return chat
        const presetPath = str(chat.runtimePresetPath)
        if (presetPath === '') return chat
        try {
          const snapshot = await runtimePresets.fullSnapshot(presetPath)
          if (snapshot) return { ...chat, runtimePresetSnapshot: snapshot }
        } catch (error) {
          // 这局记下的预设没跟着来（或被改名）：宁可改用当前预设，也不要让正文在无预设下渲染。
          try {
            const fallback = await runtimePresets.fullSnapshot()
            console.warn('dsh-tavern: 存档的预设「' + presetPath + '」不可用（' + str(error?.message || error) + '），改按当前预设渲染')
            if (fallback) return { ...chat, runtimePresetSnapshot: fallback, runtimePresetPath: str(fallback.presetPath) || presetPath }
          } catch (fallbackError) {
            console.warn('dsh-tavern: 导入的存档缺少预设快照，按当前预设重建失败：' + str(fallbackError?.message || fallbackError))
          }
          return chat
        }
        return chat
      },
      pluginApi: { importGame: input => getPluginApi().importGame(input) },
      sessions: {
        create: async ({ sessionId, events, cwd, preset, onCreated }) => {
          const selection = agentDefaultModel?.currentSelection?.() || {}
          const agents = ctx.get('agents')
          const sessionData = ctx.get('sessionData')
          const proof = await legacyCreationProof(sessionId, cwd)
          if (typeof sessionData?.create === 'function' && typeof agents?.createFromData === 'function') {
            const data = await sessionData.create(
              sessionId,
              { cwd, isSeeded: true, agentPreset: preset },
              { seed: events, inheritedEventCount: events.length }
            )
            // 0.3 requires explicit create mode to append the inherited session/end-seed marker.
            let options
            try {
              options = {
                mode: 'create',
                agentOptions: { provider: selection.provider, model: selection.model },
                setup: tavernPresetSetup(preset),
              }
            } catch (error) {
              try {
                await data.close()
                onCreated(await proof?.())
              } catch { /* an unclosed writer must not be removed */ }
              throw error
            }
            // Host takes ownership of `data` on entry to `createFromData` and closes it on failure.
            try {
              const handle = await agents.createFromData(data, options)
              onCreated(await proof?.())
              return handle
            } catch (error) {
              // On startup failure only a host reservation can prove the writer was released.
              if (typeof ctx.get('sessionPersistence')?.reserveDeletion === 'function') onCreated()
              throw error
            }
          }
          const handle = await agents.create({
            sessionId,
            seed: events,
            inheritedEventCount: events.length,
            meta: { cwd, isSeeded: true, agentPreset: preset },
            agentOptions: { provider: selection.provider, model: selection.model },
            setup: tavernPresetSetup(preset),
          })
          onCreated(await proof?.())
          return handle
        },
        flush: session => sessionStore.flush(session),
        attach: async (sessionId, cwd) => (await ctx.get('workspaceRegistry')?.resolveByPath(cwd))?.attachSession(sessionId),
        detach: detachSessionWorkspace,
        remove: removePersistedSession,
      },
    })))
    return await fn(...args)
  }

  let chatHistoryImporterPromise = null
  const loadChatHistoryImporter = () => (chatHistoryImporterPromise ??= import('./chat-history-import-service.js').then(({ createChatHistoryImportService }) => createChatHistoryImportService({
    projectWorldBookTemplates: (...args) => getPlayWorldbooks().projectPrefix(...args),
    projectForegroundWorldbook: (...args) => getPlayWorldbooks().projectForeground(...args),
    drafts: {
      hold: function (sessionId, chat) { importDrafts.set(str(sessionId), chat) },
      // The worker was initialized from the draft; the published Chat starts a fresh one.
      clear: function (sessionId) { importDrafts.delete(str(sessionId)); fullTemplateRuntime.cancel(str(sessionId)) },
    },
    planner: getContextPlanner(),
    initialization: getConversationInitialization(),
    cards: { read: readCard },
    worldBooks,
    store: profileData,
    chats: { resolve: chatForSession, publish: conversationRegistry.publish, read: readChat, readRevision: readChatRevision, write: rawWriteChat },
    native: {
      wait: sessionId => waitForWritableSession({ registry: agentRegistry, sessions: sessionStore, sessionId, sleep }),
      ensurePrefix: (session, text) => ensureSessionStablePrefix(session, text, stablePrefixStorage),
      flush: session => sessionStore.flush(session),
    },
  })))
  const chatHistoryImporter = {
    preview: async input => (await loadChatHistoryImporter()).preview(input),
    import: async input => (await loadChatHistoryImporter()).import(input),
    rescue: async input => (await loadChatHistoryImporter()).rescue(input),
  }

  // The same import as 「导入聊天记录」, for tools: the page creates the new Session through the
  // host, here the server creates it (as importGameSave does) and imports into it.
  async function importChatHistoryText(args) {
    if (typeof args?.text !== 'string' || !args.text.trim()) throw new Error('缺少聊天记录内容')
    const cardPath = str(args.cardPath)
    if (!await readCard(cardPath).catch(() => undefined)) throw new Error('找不到人物卡：' + cardPath)
    const sessionId = 'session-' + randomUUID()
    const cwd = path.join(dataRoot, 'resources')
    const selection = agentDefaultModel?.currentSelection?.() || {}
    const handle = await ctx.get('agents').create({
      sessionId,
      meta: { cwd, agentPreset: 'tavern' },
      agentOptions: { provider: selection.provider, model: selection.model },
      setup: tavernPresetSetup(),
    })
    let published = false
    try {
      const workspace = await ctx.get('workspaceRegistry')?.resolveByPath(cwd)
      if (workspace) await workspace.attachSession(sessionId)
      const imported = await chatHistoryImporter.import({
        operationId: randomUUID(),
        sessionId,
        cardPath,
        text: args.text,
        fileName: str(args.fileName) || 'import.jsonl',
        textOnly: args.textOnly === true,
        ...(args.userName ? { userName: str(args.userName) } : {}),
        // 迁移包导入把内容指纹交给 plan，省掉导入完成后再整档读写的补写；没有它时行为不变。
        ...(args.saveHash ? { saveHash: str(args.saveHash), saveFormat: str(args.saveFormat) } : {}),
      })
      published = true
      const chat = await chatForSession(sessionId).catch(() => null)
      return { ...imported, ...(chat?.id ? { chatId: str(chat.id) } : {}), ...(chat?.title ? { title: str(chat.title) } : {}) }
    } finally {
      await handle.dispose()
      if (!published) {
        try { await detachSessionWorkspace(sessionId, cwd) } catch {}
        try { await removePersistedSession(sessionId, cwd) } catch {}
      }
    }
  }

  // For long-run tests: append finished rounds to a game
  // as if they had been played, without a model, so the same story can be compacted again later.
  async function appendStoryRounds(args) {
    const sessionId = str(args?.sessionId)
    const rounds = Array.isArray(args?.rounds) ? args.rounds.filter(round => str(round?.assistant).trim()) : []
    const chat = await chatForSession(sessionId)
    if (!chat || !rounds.length) throw new Error('缺少对话或要追加的轮次')
    const appended = await getWithCompactionSession()(sessionId, async agent => {
      if (agent.phase?.kind === 'running') throw new Error('这一局正在生成，请稍后再追加')
      const session = agent.session
      const now = Date.now()
      let turn = Math.max(0, ...sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn))
      const messages = []
      for (const round of rounds) {
        turn++
        const user = str(round.user).trim() || '继续'
        const body = str(round.assistant)
        appendSessionEvent(session, 'turn/start', { turn })
        appendSessionEvent(session, 'step/start', { turn, step: 1 })
        appendSessionEvent(session, 'user/message', { id: `tavern-appended:${turn}:user`, role: 'user', content: [{ type: 'text', text: user }], source: { kind: 'user' } }, { surfaceOp: 'append' })
        const input = sessionEvents(session).at(-1).seq
        appendSessionEvent(session, 'assistant/message', {
          turn,
          step: 1,
          message: {
            id: `tavern-appended:${turn}:body`,
            role: 'assistant',
            content: [{ type: 'text', text: body }],
            source: { kind: 'model', provider: 'dsh-tavern', model: 'appended-rounds' },
          },
        }, { surfaceOp: 'append' })
        // The anchor ties the saved round to its native events, so reconcile does not rewrite it.
        const nativeAnchor = { turn, input, reply: sessionEvents(session).at(-1).seq }
        appendSessionEvent(session, 'step/end', { turn, step: 1 })
        appendSessionEvent(session, 'turn/end', { turn, reason: { kind: 'completed' } })
        messages.push({ role: 'user', text: user, ts: now }, {
          role: 'assistant',
          turn,
          ...plainReplyProse(body),
          ts: now,
          native: true,
          swipeId: 0,
          swipes: [body],
          nativeAnchor,
        })
      }
      await sessionStore.flush(session)
      return { messages, lastTurn: turn }
    })
    // Write the save only after the native rounds are flushed and released, so the reconcile
    // that follows a save write reads them instead of a stale Session.
    await updateChat(chat.id, current => { current.messages = [...(current.messages || []), ...appended.messages]; return current }, { source: 'test.append-rounds' })
    return { appended: rounds.length, lastTurn: appended.lastTurn }
  }

  let exportTavernLogsPromise = null
  const exportTavernLogs = async (...args) => {
    const fn = await (exportTavernLogsPromise ??= import('./tavern-log-export.js').then(({ createTavernLogExporter }) => createTavernLogExporter({
      chatForSession,
      sessionStore,
      agentRegistry,
      backgroundParentSessionId: sessionId => getBackgroundAgentRunner().requestContext(sessionId)?.parentSessionId,
      getPersistence: () => ctx.get('sessionPersistence'),
      getSessionQuery: () => ctx.get('sessionQuery'),
      getAttachments: () => ctx.get('attachments'),
      readChatCard,
      readCardExtensions,
      worldBooks,
      tavernRemoteAssets,
      mvuDiagnostics,
      compatibilityDiagnostics,
      apiDiagnostics,
      displayRuntimeStore,
      performanceDiagnostics,
      requestPerformance,
      sessionProjection: getSessionProjection(),
      applicationUpdater,
      fullTemplateRuntime,
      readRuntime: () => ({ hostCompatibility, sessionPatch: sessionPatch.view(), generation: runtimeGeneration }),
      runtimeLogs,
    })))
    return await fn(...args)
  }

  return {
    exportSettingsBundle,
    importSettingsBundle,
    exportConversation,
    exportGameSave,
    importGameSave,
    chatHistoryImporter,
    importChatHistoryText,
    appendStoryRounds,
    exportTavernLogs,
  }
}
