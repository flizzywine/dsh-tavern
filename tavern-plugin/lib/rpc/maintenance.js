import { resolveChatBackgroundModel } from '../domain/background-model-selection.js'
import { redactMvuLoadError, sanitizeModuleFailure, sanitizeMvuLoadDiagnostic } from '../domain/mvu-diagnostics.js'
import { saveSessionIds } from '../domain/save-upgrade.js'
import { exportSessionDiagnostics } from '../domain/session-diagnostics.js'
import { resolveTavernDataRoot } from '../domain/tavern-data.js'
import { isTavernAgentSession } from '../domain/tavern-agent-scope.js'
import { requestDesktopQuit } from '../../packages/dsh-tavern/lib/quit.mjs'
import path from 'node:path'
import { contextCompactionPolicy } from '../domain/auto-compaction.js'

// Save upgrade, host patch, app update and diagnostics requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createMaintenanceHandlers(deps) {
  const { TAVERN_PACKAGE_VERSION, agentRegistry, applicationUpdater, attachPlayChatDebug, detachPlayChat,
    getLinkedPlayChatState, setLinkedPlayChatGuideQueue,
    backgroundAgentRunner, chatForSession, chatHeaderForSession, compatibilityDiagnostics, ctx,
    displayRuntimeCaptures, exportTavernLogs, hostCompatibility, llm, modelRequestLog, modelSelection,
    mvuDiagnostics, offlineUpdateUploads, pluginApi, preparedSaveSessions, readChat, readChatCard, readSessionMap,
    readTavernSettings, saveUpgrade, sessionPatch, sessionStateForSession, sessionStore, str,
    worldbookRecallLog } = deps
  let storageConversion = null
  const latestContextInFlight = new Map()
  async function convertStorage(format, options) {
    if (storageConversion) throw new Error('存档格式转换正在进行，请等它完成')
    storageConversion = deps.chatJournalStore.convertStorage(format, options)
    try { return await storageConversion } finally { storageConversion = null }
  }
  async function saveChatId(args) {
    const sessionId = str(args?.sessionId)
    const links = sessionId && await readSessionMap()
    if (!links || !Object.hasOwn(links, sessionId) || !links[sessionId]) throw new Error('找不到当前存档')
    return links[sessionId]
  }
  const handlers = {
    async convertConversationStorage(args) {
      const format = args?.format
      if (format !== 2 && format !== 3) throw new Error('目标存档格式只能是 2 或 3')
      return await convertStorage(format)
    },
    async convertSaveToSingleFile(args) {
      const chatId = await saveChatId(args)
      const result = await convertStorage(3, { chatId, assertCanConvert: chat => deps.assertSaveIdle(chat, '转换') })
      if (result.failed.length) throw new Error(result.failed[0].error)
      return result
    },
    async getSaveUpgrade(args) {
      const chatId = await saveChatId(args)
      const status = await saveUpgrade.status(chatId)
      if (status.phase !== 'completed') return status
      const format = await deps.chatJournalStore.storageFormat(chatId)
      return { ...status, suggestSingleFile: format === 1 || format === 2 }
    },
    async upgradeSave(args) {
      return saveUpgrade.start(await saveChatId(args))
    },
    async exportSessionDiagnostics(args) {
      const chatId = str(args?.chatId) || (await readSessionMap())[str(args?.sessionId)]
      const chat = chatId && await readChat(chatId)
      if (!chat) throw new Error('找不到这局存档')
      const report = await exportSessionDiagnostics({
        sessionsRoot: path.join(path.dirname(resolveTavernDataRoot()), 'sessions'),
        sessionIds: saveSessionIds(chat),
        errorOf: id => preparedSaveSessions.get(id)?.error,
        tavernVersion: TAVERN_PACKAGE_VERSION,
        chat,
      })
      return { filename: '酒馆诊断-' + chat.id.slice(0, 8) + '.json', text: JSON.stringify(report) }
    },
    async getHostCompatibility(args) {
      return { compatibility: hostCompatibility }
    },
    async getSessionPatchStatus(args) {
      return { patch: sessionPatch.view() }
    },
    async getSessionPatchClient(args) {
      return sessionPatch.serverReady
        ? { source: sessionPatch.clientSource }
        : { source: '', skipped: sessionPatch.status === 'skipped', reason: sessionPatch.reason }
    },
    async confirmSessionPatch(args) {
      sessionPatch.confirmClient(args || {})
      return { patch: sessionPatch.view() }
    },
    async getUpdateStatus(args) {
      return { status: await applicationUpdater.status() }
    },
    async setUpdateSource(args) {
      return { status: await applicationUpdater.setUpdateSource(args?.source) }
    },
    async checkUpdate(args) {
      return { status: await applicationUpdater.check(args?.source ? { source: args.source } : undefined) }
    },
    async startUpdate(args) {
      return { status: await applicationUpdater.start(args?.source ? { source: args.source } : undefined) }
    },
    async inspectOfflineUpdate(args) {
      if (!offlineUpdateUploads) throw new Error('离线升级上传服务未就绪')
      const uploadId = str(args?.uploadId)
      const taken = await offlineUpdateUploads.take(uploadId)
      try {
        const inspection = await applicationUpdater.inspectOffline(taken.file)
        return { uploadId, inspection }
      } catch (error) {
        await taken.remove().catch(() => {})
        throw error
      }
    },
    async startOfflineUpdate(args) {
      if (!offlineUpdateUploads) throw new Error('离线升级上传服务未就绪')
      const uploadId = str(args?.uploadId)
      const taken = await offlineUpdateUploads.take(uploadId)
      try {
        return { status: await applicationUpdater.startOffline(taken.file, { cleanupArchive: true }) }
      } catch (error) {
        await taken.remove().catch(() => {})
        throw error
      }
    },
    async cancelUpdate(args) {
      return { status: await applicationUpdater.cancel() }
    },
    async restartDesktopUpdate(args) {
      const status = await applicationUpdater.status()
      if (!status.awaitingDesktopExit) throw new Error('新版尚未准备好，或当前更新已结束。')
      if (!process.versions.electron || !process.send || process.ppid <= 1) {
        throw new Error('请在官方 DeepSeek Harness 中重启应用。')
      }
      const closesApp = await requestDesktopQuit({ pid: process.ppid, executable: process.execPath })
      return { status, closesApp }
    },
    async getTavernTrajectoryPolicy(args) {
      const sessionId = str(args?.sessionId)
      const game = sessionId ? await chatHeaderForSession(sessionId, []) : null
      const hideSystemReminders = Boolean(game) || await isTavernAgentSession(sessionId, {
        isGame: async id => id !== sessionId && Boolean(await chatHeaderForSession(id, [])),
        isBackground: id => backgroundAgentRunner.owns(id),
        readHeader: async id => {
          const live = sessionStore.get(id) || agentRegistry.get(id)?.session
          if (live) return live.header
          const query = ctx.get('sessionQuery')
          if (typeof query?.inspectSession === 'function') {
            return query.inspectSession(id, session => session.header).catch(() => null)
          }
          const snapshot = await query?.readSession(id).catch(() => null)
          return snapshot?.session
        }
      })
      const hideSkillContext = ['story', 'script'].includes(game?.mode)
        && Boolean(await pluginApi?.writingPreparation?.forGame(sessionId))
      return { hideSystemReminders, ...(hideSkillContext ? { hideSkillContext } : {}),
        ...(!game && hideSystemReminders ? { hideEmptySkillCatalog: true } : {}) }
    },
    async getLatestRequestContext(args) {
      const sessionId = str(args?.sessionId)
      const requestedScope = args?.scope === 'background' || args?.scope === 'foreground' ? args.scope : ''
      const knownId = str(args?.knownId)
      const knownStatus = str(args?.knownStatus)
      const includeMeta = args?.includeMeta === true
      const summaryOnly = args?.summaryOnly === true
      const hasMeta = args?.hasMeta === true
      const dedupeKey = JSON.stringify([sessionId, requestedScope, knownId, knownStatus, includeMeta, summaryOnly, hasMeta])
      const existing = latestContextInFlight.get(dedupeKey)
      if (existing) return existing
      const work = (async () => {
        const background = backgroundAgentRunner.requestContext(sessionId)
        const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
        // 仅读取定位 chatId、判断会话模式/后台绑定与解析后台模型所需的 6 个极窄头字段，避免每次刷新上下文面板都全历史扫描 sessionSummaries。
        const requestContextHeaderFields = ['id', 'mode', 'modelSetVersion', 'backgroundModelRevision', 'backgroundModelSelection', 'timeline.participants.background.sessionId']
        const readContextChat = typeof chatHeaderForSession === 'function'
          ? id => chatHeaderForSession(id, requestContextHeaderFields)
          : sessionStateForSession
        // A forked game has a parentSession too, but its requests are filed under its own chat.
        const own = background ? undefined : await readContextChat(sessionId)
        const chat = own || await readContextChat(background?.parentSessionId || session?.header?.parentSession || sessionId)
        const effectiveScope = background ? 'background' : (requestedScope || 'foreground')
        const latestOptions = {
          ...(knownStatus ? { knownStatus } : {}),
          ...(summaryOnly ? { summaryOnly: true } : {}),
          ...(background ? {} : (own || requestedScope ? { scope: effectiveScope } : {}))
        }
        const record = await modelRequestLog.latestForSession(sessionId, knownId, chat?.id, Object.keys(latestOptions).length ? latestOptions : undefined)
        if (record?.unchanged && (!includeMeta || hasMeta)) return { record }

        const settings = typeof readTavernSettings === 'function' ? await readTavernSettings().catch(() => null) : null
        const contextCompaction = settings?.contextCompaction ? contextCompactionPolicy(settings.contextCompaction) : null
        const compactionPolicy = contextCompaction
          ? (effectiveScope === 'background' ? contextCompaction.background : contextCompaction.foreground)
          : null
        const backgroundBound = Boolean(chat?.timeline?.participants?.background?.sessionId)
        const compactionEnabled = !['story', 'script'].includes(chat?.mode)
          || !contextCompaction
          || !(contextCompaction.foreground?.mode === 'off'
            && (contextCompaction.background?.mode === 'off' || !backgroundBound))
        const reqProvider = record && !record.unchanged ? (record.provider || record.request?.provider) : ''
        const reqModel = record && !record.unchanged ? (record.model || record.request?.model) : ''
        let route = (reqProvider && reqModel)
          ? { provider: reqProvider, model: reqModel }
          : null
        if (!route && typeof modelSelection === 'function') {
          const fgSelection = modelSelection(sessionId)
          route = effectiveScope === 'background'
            ? resolveChatBackgroundModel(chat, fgSelection, settings)
            : fgSelection
        }
        const modelResolver = llm || ctx?.llm
        let contextWindow = null
        if (route?.provider && route?.model && typeof modelResolver?.resolveModelInfo === 'function') {
          const info = await Promise.resolve(modelResolver.resolveModelInfo(route.provider, route.model)).catch(() => null)
          const cw = Number(info?.context?.contextWindow)
          if (Number.isFinite(cw) && cw > 0) contextWindow = cw
        }
        if (summaryOnly) {
          return {
            record,
            meta: {
              scope: effectiveScope,
              contextWindow,
              compactionPolicy,
              compactionEnabled,
              summaryOnly: true
            }
          }
        }
        const entries = chat?.id && typeof modelRequestLog?.list === 'function'
          ? await modelRequestLog.list(chat.id).catch(() => [])
          : []
        const hasBackground = record?.scope === 'background' || entries.some(item => item.scope === 'background')
        const recentSeries = chat?.id && typeof modelRequestLog?.recentSeries === 'function'
          ? await modelRequestLog.recentSeries(chat.id, {
            scope: effectiveScope,
            sessionId: effectiveScope === 'background' && !background ? '' : sessionId,
            limit: 12,
            entries
          }).catch(() => [])
          : []
        return {
          record,
          meta: {
            scope: effectiveScope,
            contextWindow,
            compactionPolicy,
            compactionEnabled,
            hasBackground,
            recentSeries
          }
        }
      })().finally(() => { if (latestContextInFlight.get(dedupeKey) === work) latestContextInFlight.delete(dedupeKey) })
      latestContextInFlight.set(dedupeKey, work)
      return work
    },
    async exportTavernLogs(args) {
      if (args?.delivery === 'url' && deps.transferExports) {
        const exported = await exportTavernLogs(args && args.sessionId, { format: 'buffer' })
        const buffer = Buffer.isBuffer(exported?.buffer) ? exported.buffer : Buffer.from(str(exported?.base64), 'base64')
        const stored = await deps.transferExports.put(buffer, exported.filename)
        return {
          filename: exported.filename,
          downloadUrl: '/api/dsh-tavern/transfer-export/' + encodeURIComponent(exported.filename) + '?token=' + stored.token,
          bytes: stored.bytes
        }
      }
      return await exportTavernLogs(args && args.sessionId)
    },
    async recordTavernCompatibilityCalls(args) {
      const chat = await chatHeaderForSession(str(args && args.sessionId), [])
      if (!chat) throw new Error('当前 Session 没有绑定 Tavern 对话')
      await compatibilityDiagnostics.record(chat.sessionId, args && args.runtimeId, args && args.calls)
      return { recorded: true }
    },
    async recordMvuRuntimeDiagnostic(args) {
      const chat = await chatHeaderForSession(str(args && args.sessionId), [])
      if (!chat) throw new Error('当前 Session 没有绑定 Tavern 对话')
      const diagnostic = args && args.diagnostic || {}
      if (diagnostic.kind === 'mvu-load') {
        const detail = sanitizeMvuLoadDiagnostic(diagnostic)
        if (!detail) return { recorded: false }
        try { await mvuDiagnostics.record(chat.sessionId, { stage: 'mvu-load', diagnostic: detail }) }
        catch { return { recorded: false } }
        return { recorded: true }
      }
      await mvuDiagnostics.record(chat.sessionId, { stage: 'script-runtime', diagnostic: { level: diagnostic.level === 'error' ? 'error' : 'warn', scriptId: str(diagnostic.scriptId).slice(0, 200), message: redactMvuLoadError(diagnostic.message, 4000), ...(sanitizeModuleFailure(diagnostic.moduleFailure) ? { moduleFailure: sanitizeModuleFailure(diagnostic.moduleFailure) } : {}) } })
      return { recorded: true }
    },
    async getWorldBookRecallLog(args) {
      const chat = await chatForSession(args && args.sessionId)
      if (!chat) throw new Error('对话不存在')
      return await worldbookRecallLog.read(chat, args && args.turn)
    },
    async getPlayChatDebugTarget(args) {
      const sourceChat = await chatForSession(args && args.sessionId)
      if (sourceChat === undefined || ((sourceChat.mode || 'story') !== 'story' && (sourceChat.mode || 'story') !== 'script')) throw new Error('当前对话不是游玩对话')
      const card = await readChatCard(sourceChat)
      return { card: { path: sourceChat.cardPath, name: card.name }, chatId: sourceChat.id }
    },
    async attachPlayChatDebug(args) {
      const reference = await attachPlayChatDebug(args && args.targetSessionId, args && args.sourceSessionId, args && args.turn, { replace: true, title: args && args.title })
      const state = typeof getLinkedPlayChatState === 'function' ? await getLinkedPlayChatState(args && args.targetSessionId) : null
      return { reference, ...(state || {}) }
    },
    async detachPlayChat(args) {
      return await detachPlayChat(args && args.targetSessionId)
    },
    async getLinkedPlayChat(args) {
      return await getLinkedPlayChatState(args && args.sessionId)
    },
    async setLinkedPlayChatGuideQueue(args) {
      return await setLinkedPlayChatGuideQueue(args && args.sessionId, args && args.items, { expectedUsed: args && args.expectedUsed })
    },
    async captureDisplayRuntime(args) {
      return await displayRuntimeCaptures.capture(args && args.sessionId, args && args.turn, args && args.partIndex, args && args.runtime)
    },
    async getDeploymentActivity(args, method, serverTemplate, authority) {
      const { agentRegistry, backgroundAgentRunner, backgroundTasks, deploymentActivity, deploymentWork, autoChoices, listTavernSessions, pluginSettlementProgress, taskStateReader } = deps
        const work = [], sessions = await listTavernSessions(), chats = []
        for (const { sessionId } of sessions) chats.push(await taskStateReader.forSession(sessionId))
        // No awaits from the live-owner snapshot through the hand-off return boundary.
        for (const [index, { sessionId }] of sessions.entries()) {
          const chat = chats[index], background = chat ? backgroundTasks.activity(chat) : null
          work.push(deploymentActivity({
            foreground: agentRegistry.get(sessionId)?.phase?.kind === 'running' || chat?.regenInProgress,
            background, director: background?.director,
            progress: backgroundAgentRunner.progress(sessionId) || pluginSettlementProgress.snapshot(sessionId),
            choices: autoChoices.isPending(sessionId)
          }))
        }
        work.push(deploymentActivity({
          // Each game's background work is checked above, from its own save; voice and the coordinator report through deploymentWork.
          foreground: agentRegistry.list().some(agent => agent.phase.kind !== 'idle')
        }))
        // Work other modules registered (the stage director): each reports what deploymentActivity reads.
        for (const report of deploymentWork) work.push(deploymentActivity(report()))
        const reasons = [...new Set(work.flatMap(item => item.reasons))]
        if (storageConversion) reasons.push('正在升级或转回存档格式')
        return { work: { version: 1, busy: reasons.length > 0, reasons } }
    },
  }
  return handlers
}
