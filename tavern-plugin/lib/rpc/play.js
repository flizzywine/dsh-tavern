import { BACKGROUND_TASK_CATALOG, describeTasks } from '../domain/background-tasks.js'
import { STORY_EVENTS } from '../domain/story-events.js'
import { buildRunTree } from '../domain/background-run-tree.js'
import { listMembers } from '../domain/background-members.js'
import { setAllFailedErrorVisibility, setFailedErrorVisibility } from '../domain/failed-error-visibility.js'
import { sessionEvents } from '../domain/session-events.js'
import { rollbackAvailability } from '../domain/rollback-surface.js'
import { applyPolishEdits, composePolishEdits } from '../domain/polish-review.js'
import { readSessionAttachmentContent } from '../tools/attachments.js'
import { turnRepairFileForPreview } from '../domain/turn-repair-inputs.js'
import { randomUUID } from 'node:crypto'

export const PLUGIN_REGENERATION_TARGET = Symbol('plugin regeneration target')

// In-game play, turn editing, compaction and background settlement requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createPlayHandlers(deps) {
  const { agentCompaction, agentRegistry, autoChoices, backgroundAgentRunner, backgroundCatalog, storyEvents, workflow, pluginApi, bodyEditor, branchOrigin, polishPrereview, polishRecords, polishReviewer, cardUpdates,
    candidateGenerator, candidateTasks, chatForSession, compactionAbort, conversationBackgroundSettings, conversationGuides, ctx,
    messageDeletion, messageVisibility, notifyPluginTimeline,
    pluginSettlementProgress, readBackgroundSuppression, readTavernSettings,
    reconcileStory, reconcileWhenIdle, regenBody, removeCharacterDesign, requestPerformance, retrySettlement,
    rollbackTurn, rollbackToTurn, runtimeGeneration, sessionActivity, sessionOperation, sessionSignals,
    sessionStateForSession, sessionStore, sessionView, sessionViews, setPlayerName, setPlayerPersona, stopBackground, str, syncBoundPlayerPersona,
    templateHistoryFrom, turnOrchestrator, undoRollbackTurn, updateChat, view, withCompactionSession, withForegroundTaskAgent } = deps
  // 发送键只认宿主的运行状态。重新生成要先把存档读出来、挑出要替换的正文、拼好这一轮的
  // 提示词，模型请求才开始；那段准备时间里按键还是「发送」，看着像没点上，而面板上的
  // 「正在重新生成正文…」早就出现了。请求一进门就把会话报成运行中（页面照宿主自己的
  // 事件渲染停止键），结束——成功或失败——再交还给宿主，宿主随后的状态事件照常覆盖它。
  // 同时到达的请求只由最先开始、最后结束的那一次发事件。
  const regeneratingRuns = new Map()
  function announceRegenerating(sessionId, active) {
    if (sessionId === '' || typeof ctx?.emit !== 'function') return
    const before = regeneratingRuns.get(sessionId) || 0
    const after = Math.max(0, before + (active === true ? 1 : -1))
    if (after === before) return
    if (after === 0) regeneratingRuns.delete(sessionId)
    else regeneratingRuns.set(sessionId, after)
    if (before !== 0 && after !== 0) return
    if (after === 0 && agentRegistry?.get?.(sessionId)?.phase?.kind === 'running') return
    try { ctx.emit('api-session/status', sessionId, after > 0) }
    catch (error) { console.warn('dsh-tavern: 重新生成的运行状态没有送到页面', str(error?.message || error)) }
  }
  // A phone switching to a game sends the same sync three or four times in the same
  // second (page mount, tab focus, pending-task wake-up), and each one used to walk the
  // same save again — hundreds of milliseconds, once nearly three seconds. Identical
  // calls in flight share one run; the newer duplicates only wait for its result. A
  // different kind/requestId is a different question and still runs on its own.
  const syncRuns = new Map()
  function runSessionSync(sessionId, args) {
    const key = JSON.stringify([sessionId, str(args && args.kind), str(args && args.requestId)])
    const running = syncRuns.get(key)
    if (running !== undefined) return running
    const work = (async () => {
      const sync = await requestPerformance.stage('candidateSync', () => candidateTasks.sync(sessionId, { requestId: args && args.requestId, kind: args && args.kind }))
      requestPerformance.state({ foregroundRunning: agentRegistry.get(sessionId)?.phase?.kind === 'running', backgroundBusy: sync.activity?.busy, backgroundRole: sync.activity?.role })
      return { sync }
    })().finally(() => { if (syncRuns.get(key) === work) syncRuns.delete(key) })
    syncRuns.set(key, work)
    return work
  }
  return {
    async submitPlayerAction(args) {
      return deps.playerActions.submit(args)
    },
    async appendPlayerInput(args) {
      return await turnOrchestrator.appendUser({ sessionId: str(args?.sessionId), requestId: str(args?.requestId),
        userText: str(args?.text ?? args?.userText), userContent: args?.userContent })
    },
    // For tools: send a player input as the page does; the turn runs like any other.
    async sendPlayerInput(args) {
      const sessionId = str(args?.sessionId), text = str(args?.text).trim()
      if (!sessionId || !text) throw new Error('缺少会话或输入内容')
      const requestId = randomUUID()
      await ctx.get('sessionController').prompt({ sessionId, requestId, content: [{ type: 'text', text }], mode: 'followup' }, new AbortController().signal)
      return { requestId }
    },
    // Retry an interrupted/failed trailing user message: roll back the incomplete tail and re-send the same input.
    async retryIncompleteTurn(args) {
      const sessionId = str(args?.sessionId)
      if (!sessionId) throw new Error('缺少会话')
      await reconcileStory(sessionId)
      const chat = await chatForSession(sessionId)
      const messages = Array.isArray(chat?.messages) ? chat.messages : []
      let tailUser = null
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]
        if (!m) continue
        if (m.role === 'assistant' && m.placeholder === true) continue
        if (m.role === 'user') tailUser = m
        break
      }
      const text = str(tailUser?.sourceText ?? tailUser?.text).trim()
      if (!text) throw new Error('没有可重试的未完成输入')
      await rollbackTurn(sessionId, args?.chatId, null)
      notifyPluginTimeline(sessionId, 'rollback', { turn: null })
      const requestId = randomUUID()
      await ctx.get('sessionController').prompt({ sessionId, requestId, content: [{ type: 'text', text }], mode: 'followup' }, new AbortController().signal)
      return { requestId }
    },
    async getBackgroundSuppressedTurns(args) {
      const id = str(args && args.sessionId)
      if (!id.startsWith('background-')) return { turns: [] }
      return readBackgroundSuppression(id)
    },
    // A legacy save's manual synchronization, or the retry after an automatic reload failed.
    async applyUpdatedCard(args) {
      const sessionId = str(args && args.sessionId)
      return { view: await cardUpdates.applyManual(sessionId, args && args.digest) }
    },
    async getSession(args) {
      const sessionId = str(args?.sessionId)
      const windowed = args?.viewSync === 1 && args.openingWindow === 1 && args.fullView !== true && args.historyFrom !== 0
      if (!windowed) await reconcileWhenIdle(sessionId, { once: true })
      // A branch forked by an older Tavern is a conversation, not a subagent: without the
      // repair the page's history read fails and the composer stays read-only.
      await branchOrigin?.ensure?.(sessionId)
      await syncBoundPlayerPersona?.(sessionId)
      void backgroundCatalog(sessionId)
      if(args?.fullView === true)templateHistoryFrom.set(args.sessionId,0)
      else if(Number.isSafeInteger(args?.historyFrom) && args.historyFrom >= 0)templateHistoryFrom.set(args.sessionId,args.historyFrom)
      const response = await sessionViews.response(args || {})
      if (windowed) void reconcileWhenIdle(sessionId, { once: true, background: true }).catch(error => {
        console.warn('dsh-tavern: 后台核对存档失败：' + str(error?.message || error))
      })
      // 空视图以前是无声的：页面以为读完了，玩家看到的是「没有可重新生成的正文」。
      // 增量同步返回 { viewCursor, viewDelta }（无 view 字段），只有 view === null 才是真正的空视图。
      if (response && response.view === null) console.warn('[dsh-tavern.view] 空视图 sessionId=' + str(args && args.sessionId) + ' reason=' + (response.emptyReason || 'unknown'))
      return response
    },
    async getStoryTranscript(args) {
      return sessionViews.response({ ...(args || {}), storyTranscript: 1 })
    },
    async readSessionAttachment(args) {
      const sessionId = str(args && args.sessionId).trim()
      if (!sessionId) throw new Error('缺少会话 ID')
      const chat = await chatForSession(sessionId)
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session || null
      return await readSessionAttachmentContent({
        chat,
        session,
        attachments: () => (typeof ctx?.get === 'function' ? ctx.get('attachments') : null),
        attachmentId: args?.attachmentId,
        recoverableFile: turnRepairFileForPreview(chat, sessionId, args?.attachmentId),
        name: args?.name,
        path: args?.path,
        offset: args?.offset,
        limit: args?.limit
      })
    },
    async designCharacter() {
      throw new Error('人物设计已整合进侧边导演，请在侧边导演中使用「人物设计」。')
    },
    async removeCharacterDesign(args) {
      if (typeof removeCharacterDesign !== 'function') throw new Error('当前版本不支持删除人物档案')
      return await removeCharacterDesign(args?.sessionId, args?.name)
    },
    async runCompaction(args) {
      const id = str(args && args.sessionId), chat = await chatForSession(id)
      if (chat && ['story', 'script'].includes(chat.mode)) return { result: await deps.autoCompaction.run(id, { manual: true, signal: compactionAbort.signal }) }
      const result = await withCompactionSession(id, async agent => (await agentCompaction(agent)).compactNow(agent, compactionAbort.signal))
      return { result: { status: 'completed', foreground: { status: 'succeeded', message: result ? '压缩完成' : '没有可压缩的历史' }, background: { status: 'skipped' } } }
    },
    async rotateForegroundSession(args) {
      if (typeof deps.rotateForegroundSession !== 'function') throw new Error('当前运行时未启用前台会话换轨')
      return await deps.rotateForegroundSession(str(args?.sessionId), {
        ...(args?.purgeOld === false ? { purgeOld: false } : {})
      })
    },
    async dismissCompactionWarning(args) {
      const chat = await sessionStateForSession(str(args && args.sessionId))
      if (chat?.contextCompaction?.warning) await updateChat(chat.id, current => {
        current.contextCompaction = { ...current.contextCompaction, warning: '' }
        return current
      }, { source: 'compaction.dismiss' })
      return { dismissed: true }
    },
    async compactionStatus(args) {
      return { state: (await sessionStateForSession(args && args.sessionId))?.contextCompaction || null }
    },
    async syncSession(args) {
      return await runSessionSync(str(args?.sessionId), args)
    },
    async submitTask(args) {
      // A manual request supersedes the automatic one still waiting for this game.
      autoChoices.cancel(args && args.sessionId)
      if (str(args && args.kind) !== 'candidate') throw new Error('暂不支持的持久任务类型: ' + str(args && args.kind))
      return { sync: await candidateTasks.submit(args) }
    },
    async getSessionActivity(args) {
      const agent = agentRegistry.get(str(args && args.sessionId))
      return { activity: await sessionActivity(args && args.sessionId), runtimeGeneration, liveSession: Boolean(agent && agent.session) }
    },
    async getBackgroundOperation(args) {
      return { operation: await sessionOperation(args && args.sessionId, args && args.operationId) }
    },
    async setPlayerName(args) {
      return { playerName: await setPlayerName(args && args.sessionId, args && args.userName) }
    },
    async setPlayerPersona(args) {
      return await setPlayerPersona(args?.sessionId, args?.id, args?.userName)
    },
    async getChoices(args) {
      return { candidates: await candidateGenerator.find({ sessionId: args && args.sessionId, messageId: args && args.messageId, latest: args && args.latest === true }) }
    },
    async startChoices(args) {
      return await candidateTasks.startLegacy(args)
    },
    async saveGuideLibrary(args) {
      return { item: await conversationGuides.save(args?.sessionId, args?.name) }
    },
    async loadGuideLibrary(args) {
      return { guides: await conversationGuides.load(args?.sessionId, args?.id) }
    },
    async addGuide(args) {
      return { guides: await conversationGuides.add(args?.sessionId, args?.text) }
    },
    async deleteGuide(args) {
      return { guides: await conversationGuides.remove(args?.sessionId, args) }
    },
    async deleteMessages(args) {
      autoChoices.cancel(args && args.sessionId)
      const storyDirect = Array.isArray(args?.items) && args.items.length > 0 && args.items.every(item => Number.isSafeInteger(item?.messageIndex))
      // Story-index operations already name the authoritative Chat row. Reconcile
      // must not adopt or repair native history and move their revision first.
      if (reconcileStory && !storyDirect) await reconcileStory(args && args.sessionId)
      const result = await messageDeletion.remove(args || {})
      notifyPluginTimeline(args && args.sessionId, 'edit', { settled: true })
      return { view: result.view, deletedCount: result.deletedCount }
    },
    async setMessageHidden(args) {
      autoChoices.cancel(args && args.sessionId)
      const result = await messageVisibility.setHidden(args || {})
      if (result.changed) notifyPluginTimeline(args && args.sessionId, 'edit', { settled: true })
      return {
        view: result.view,
        hidden: result.hidden,
        changed: result.changed,
        messageIndex: result.messageIndex,
        messageUid: result.messageUid,
        revision: result.revision
      }
    },
    async setMessagesHiddenRange(args) {
      autoChoices.cancel(args && args.sessionId)
      const result = await messageVisibility.setHiddenRange({
        sessionId: args && args.sessionId,
        rawInput: str(args && args.rawInput),
        hidden: args?.hidden !== false,
      })
      if (result.changedCount > 0) notifyPluginTimeline(args && args.sessionId, 'edit', { settled: true })
      return {
        view: result.view,
        hidden: result.hidden,
        matchedCount: result.matchedCount,
        changedCount: result.changedCount,
        indices: result.indices,
        start: result.start,
        end: result.end,
        revision: result.revision,
        text: result.text,
      }
    },
    async getBodyEdit(args) {
      // Editing or regenerating the reply drops its waiting automatic candidates.
      autoChoices.cancel(args && args.sessionId)
      // A queued edit the turn's end could not replay yet (settlement still running)
      // lands here, so opening the editor never shows text that is about to change.
      if (!(await bodyEditor.isBusy(args && args.sessionId))) await bodyEditor.flushQueued(args && args.sessionId)
      return { edit: args?.role === 'user' ? await bodyEditor.readUser(args && args.sessionId, args) : await bodyEditor.read(args && args.sessionId, args) }
    },
    async saveBodyEdit(args) {
      autoChoices.cancel(args && args.sessionId)
      // Reconciliation adopts unfinished rounds: while a turn owns the session it
      // must wait, exactly like the save itself (which is queued behind it).
      if (!Number.isSafeInteger(args?.messageIndex) && !(await bodyEditor.isBusy(args && args.sessionId))) await reconcileStory(args && args.sessionId)
      if (args?.role === 'user') {
        const saved = await bodyEditor.saveUser(args && args.sessionId, args)
        // The turn this input belongs to is still running: the edit is held and
        // applied when it ends, so the page keeps the old text for now.
        if (saved && saved.queued === true) return { view: null, queued: true, queuedCount: saved.queuedCount }
        if (saved && saved.detached === true) {
          // The failed turn is not in the model surface; withdraw it and give
          // the edited text back to the composer instead of rewriting history.
          const view = await rollbackTurn(args.sessionId, args.chatId, null)
          notifyPluginTimeline(args.sessionId, 'rollback', { turn: args.turn })
          return { view, composerText: saved.text }
        }
        notifyPluginTimeline(args.sessionId, 'edit', { settled: true })
        return { view: saved }
      }
      const view = await bodyEditor.save(args && args.sessionId, args)
      if (view && view.queued === true) return { view: null, queued: true, queuedCount: view.queuedCount }
      notifyPluginTimeline(args && args.sessionId, 'edit', { settled: true })
      return { view }
    },
    // 精修: apply the review of the latest reply (the background pre-review when it read this
    // text, a review now otherwise); with guidance, a second edit then follows only the guidance.
    // Both land as one body edit; the record keeps the original for the comparison and its undo.
    async polishBody(args) {
      if (args?.allowDisabled !== true && !(await readTavernSettings()).polishEnabled) throw new Error('请先在酒馆设置的「开局默认 → 功能」中开启精修')
      const sessionId = str(args?.sessionId), guidance = str(args?.guidance).trim(), started = Date.now()
      return withForegroundTaskAgent(sessionId, async () => {
        await reconcileStory(sessionId)
        const edit = await bodyEditor.read(sessionId)
        const texts = edit.parts.filter(part => part.kind === 'text').map(part => part.text)
        polishPrereview.settle(sessionId, texts)
        const review = await polishPrereview.take(sessionId, texts) || await polishReviewer.review(sessionId, texts)
        const chosen = review.edits.filter(item => item.status === 'ok')
        if (review.fallback) return { edits: review.edits, guidance: review.fallback, view: null }
        const reviewed = chosen.length ? applyPolishEdits(texts, chosen) : texts
        let guided = [], polished = reviewed, edits = review.edits
        if (guidance) {
          const followed = await polishReviewer.guide(sessionId, reviewed, guidance)
          if (followed.fallback && !chosen.length) return { edits: [], guidance: followed.fallback, view: null }
          guided = followed.edits.filter(item => item.status === 'ok')
          if (guided.length) polished = applyPolishEdits(reviewed, guided)
          edits = [...review.edits, ...followed.edits]
        }
        if (!chosen.length && !guided.length) return { edits, guidance: '', view: null }
        const recorded = guided.length ? composePolishEdits(texts.join('\n\n'), chosen, guided) : chosen
        const view = await bodyEditor.save(sessionId, { token: edit.token, texts: polished }, { polished: true, async onSaved() {
          // This also runs after a queued edit finally applies.
          polishPrereview.settle(sessionId, polished)
          notifyPluginTimeline(sessionId, 'edit', { settled: true })
          await polishRecords.save(sessionId, edit.turn, { original: texts, edits: recorded,
            seconds: Math.round((Date.now() - started) / 1000), requestId: str(args?.requestId).slice(0, 128) })
            .catch(error => console.warn('dsh-tavern: 精修记录保存失败', error))
        } })
        if (view?.queued) return { edits, view: null, queued: true }
        return { edits, view }
      })
    },
    async polishProgress(args) {
      return { progress: polishReviewer.progress(str(args?.sessionId)) }
    },
    async polishComparison(args) {
      const settings = await readTavernSettings()
      return { comparison: await polishRecords.latest(str(args?.sessionId)), prereview: settings.polishPrereview === true, polishModel: settings.polishModel || null }
    },
    // Undo the latest 精修, from the 精修对比 page: only while its turn still shows the polished text.
    async undoPolish(args) {
      const sessionId = str(args?.sessionId)
      await reconcileStory(sessionId)
      const record = await polishRecords.current(sessionId)
      if (!record) throw new Error('这轮正文在精修后又改过了，无法撤销')
      const edit = await bodyEditor.read(sessionId)
      if (Number(edit.turn) !== Number(record.turn)) throw new Error('精修的那一轮已经不是最后一轮，无法撤销')
      const view = await bodyEditor.save(sessionId, { token: edit.token, texts: record.original })
      notifyPluginTimeline(sessionId, 'edit', { settled: true })
      return { view }
    },
    async regenBody(args) {
      const sessionId = str(args?.sessionId)
      announceRegenerating(sessionId, true)
      try {
        if (await pluginApi?.gameModes?.active(args?.sessionId)) throw new Error('请使用玩法面板回退后重新行动')
        autoChoices.cancel(sessionId)
        await requestPerformance.stage('regen.reconcile', () => reconcileStory(sessionId))
        polishPrereview.cancel(sessionId)
        // fresh：长按发送键 1 秒的直接重生成，跳过「正文被改过就带着它改写」的判断，
        // 这一轮从头重新采样；正文编辑面板与指导面板的重新生成不传这个标记。
        const expectedReply = args?.[PLUGIN_REGENERATION_TARGET]
        const view = await regenBody(args && args.chatId, args && args.guidance, sessionId, {
          fresh: args?.fresh === true, ...(expectedReply ? { expectedReply } : {})
        })
        if (!view?.aborted) void polishPrereview.start(sessionId).catch(() => {})
        return agentRegistry?.get?.(sessionId)?.phase?.kind === 'running' ? { view, sessionRunning: true } : { view }
      } finally {
        announceRegenerating(sessionId, false)
      }
    },
    async setAllFailedErrorVisibility(args) {
      const sessionId = str(args && args.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat) throw new Error('请先打开游玩会话')
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
      if (!session) throw new Error('会话尚未就绪，请刷新后重试')
      const events = sessionEvents(session)
      let changedCount = 0
      await updateChat(chat.id, current => {
        const result = setAllFailedErrorVisibility(current, events, args.hidden, args.turns)
        changedCount = result.changedCount
        return changedCount ? result.chat : undefined
      }, { source: 'ui.error-visibility.batch' })
      return { view: await sessionView(sessionId), changedCount }
    },
    async setFailedErrorVisibility(args) {
      const sessionId = str(args && args.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat) throw new Error('请先打开游玩会话')
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
      if (!session) throw new Error('会话尚未就绪，请刷新后重试')
      const events = sessionEvents(session)
      await updateChat(chat.id, current => setFailedErrorVisibility(current, events, args.turn, args.hidden), { source: 'ui.error-visibility' })
      return { view: await sessionView(sessionId) }
    },
    async undoRollbackTurn(args) {
      if (await pluginApi?.gameModes?.active(args?.sessionId)) throw new Error('请使用玩法面板的撤销回退')
      const view = await undoRollbackTurn(args && args.sessionId, args && args.chatId)
      notifyPluginTimeline(args && args.sessionId, 'undo-rollback', { settled: true })
      return { view }
    },
    // Diagnostics and tests: does the save agree with what the model sees? Read-only.
    async storyAlignment(args) {
      return { alignment: await reconcileStory(args && args.sessionId) }
    },
    async clearLatestReply(args) {
      const sessionId = str(args?.sessionId)
      if (!sessionId) throw new Error('缺少会话')
      if (agentRegistry.get(sessionId)?.phase?.kind === 'running' || (await sessionActivity(sessionId))?.busy) {
        throw new Error('请等待当前生成或后台处理完成后再清除未完成回复')
      }
      await reconcileStory(sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat) throw new Error('请先打开游玩会话')
      if (args?.chatId && args.chatId !== chat.id) throw new Error('会话已切换，请刷新后重试')
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
      const { clearIncompleteReplyTarget: target } = rollbackAvailability(chat, { events: sessionEvents(session), nodes: session?.surface?.nodes })
      const expected = args?.expectedTarget
      if (expected !== undefined && (!target || target.kind !== expected?.kind || target.turn !== expected?.turn ||
        target.messageUid !== expected?.messageUid)) {
        throw new Error('清理目标已经变化，请刷新后重试')
      }
      if (!target) throw new Error('当前没有可清除的未完成回复')
      if (target.kind === 'failed-tail') {
        const view = await rollbackTurn(sessionId, chat.id, target.turn, { failedTailOnly: true })
        notifyPluginTimeline(sessionId, 'rollback', { turn: target.turn })
        return { view, deletedCount: 0, cleared: true }
      }
      const result = await messageDeletion.remove({ sessionId, items: [
        { role: 'assistant', messageIndex: chat.messages.length - 1, revision: Number(chat._storageRevision) || 0 }
      ] })
      notifyPluginTimeline(sessionId, 'edit', { settled: true })
      return { view: result.view, deletedCount: result.deletedCount }
    },
    async switchReplyVersion(args) {
      const sessionId = str(args && args.sessionId)
      if (!sessionId) throw new Error('缺少会话')
      if (await pluginApi?.gameModes?.active(sessionId)) throw new Error('当前玩法模式不支持切换正文版本')
      autoChoices.cancel(sessionId)
      await reconcileStory(sessionId)
      const view = await deps.switchReplyVersion(sessionId, {
        chatId: args?.chatId,
        swipeId: args?.swipeId,
        turn: args?.turn,
        messageUid: args?.messageUid
      })
      return { view }
    },
    async rollbackTurn(args) {
      if (await pluginApi?.gameModes?.active(args?.sessionId)) throw new Error('请使用玩法面板的回退一步')
      await reconcileStory(args && args.sessionId)
      const view = await rollbackTurn(args && args.sessionId, args && args.chatId, args && args.expectedTurn)
      notifyPluginTimeline(args && args.sessionId, 'rollback', { turn: args && args.expectedTurn })
      return { view }
    },
    async rollbackToTurn(args) {
      if (await pluginApi?.gameModes?.active(args?.sessionId)) throw new Error('请使用玩法面板回退节点')
      await reconcileStory(args && args.sessionId)
      const view = await rollbackToTurn(args?.sessionId, args?.chatId, args?.turn, args?.messageUid)
      notifyPluginTimeline(args && args.sessionId, 'rollback', { turn: view?.rolledBackTo?.latest })
      return { view }
    },
    async getBackgroundProgress(args) {
      return { progress: backgroundAgentRunner.progress(args && args.sessionId) || pluginSettlementProgress.snapshot(args && args.sessionId) }
    },
    async getBackgroundRuns(args) {
      const registered = (workflow?.catalog?.() || BACKGROUND_TASK_CATALOG)
        .filter(item => item.task !== 'ledger')
      const names = Object.fromEntries(registered.map(item => [item.task, item.name]))
      const runs = backgroundAgentRunner.runs(args && args.sessionId)
        .filter(run => run.task !== 'ledger')
        .map(run => ({ ...run, name: names[run.task] || run.task }))
      const catalog = describeTasks([...registered, ...(pluginApi?.taskCatalog?.() || [])], workflow?.table() || [], event => STORY_EVENTS[event] || event)
      const moments = storyEvents?.history(args && args.sessionId) || []
      const jobRuns = workflow?.runs(args && args.sessionId) || []
      const turns = buildRunTree({ moments, jobRuns, runs, catalog })
      const activeJobs = jobRuns.filter(run => run.task && run.status === 'running').length
      return { runs, turns, catalog, activeJobs, members: listMembers(), moments, locks: backgroundAgentRunner.locks(args && args.sessionId) }
    },
    async stopBackground(args) {
      return { view: await stopBackground(args && args.sessionId, args && args.operationId) }
    },
    async retrySettlement(args) {
      return { view: await retrySettlement(args && args.sessionId, args && args.turn, args && args.guidance) }
    },
    async retryMvuSettlement(args) {
      return { view: await retrySettlement(args && args.sessionId, args && args.turn, args && args.guidance) }
    },
    async interruptTurn(args, method, serverTemplate, authority) {
      if (await deps.pluginBodyGeneration?.cancelRegeneration(args?.sessionId)) return { view: await deps.sessionView(args.sessionId) }
      const { chatForSession, interruptTurn, notifyPluginTimeline, pluginApi, reconcileStory, storyEvents } = deps
        await reconcileStory(args && args.sessionId)
        const view = await interruptTurn(args && args.sessionId, args && args.chatId)
        // The stopped reply's staging goes with it: a withdrawn turn's director (and its plugin tasks) would only be
        // discarded as stale; a body that committed first keeps its text and is read with heuristic staging. MVU
        // settlement and the choices are left alone (the committed round's state; the choices have their own 停止).
        const stopped = await chatForSession(args && args.sessionId)
        if (stopped) {
          // Only the stopped turn's work (its latest body) follows it, e.g. the stage director; the previous turn's
          // choices and 精修 keep running.
          const turn = Object.values(stopped.timeline?.operations || {}).findLast(op => op?.kind === 'body')?.turn
          storyEvents.emit('turn-interrupted', { sessionId: stopped.sessionId, turn, withdrawn: view.withdrawn === true })
          if (view.withdrawn) pluginApi.stopTasks(stopped.sessionId)
        }
        if (view.withdrawn) notifyPluginTimeline(args && args.sessionId, 'rollback', { turn: null })
        return { view }
    },
    async stopChoices(args, method, serverTemplate, authority) {
      const { backgroundAgentRunner, backgroundTasks, candidateTasks, autoChoices, str } = deps
        autoChoices.cancel(args && args.sessionId)
        const stopped = await candidateTasks.cancel({ sessionId: args && args.sessionId, taskId: args && args.taskId })
        if (stopped.operationId) {
          backgroundAgentRunner.cancel(str(args && args.sessionId), { task: 'candidate' })
          await backgroundTasks.recover({ id: stopped.chatId }, { operationId: stopped.operationId })
        }
        return { sync: stopped.sync }
    },
  }
}
