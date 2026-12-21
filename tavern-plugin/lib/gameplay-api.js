import { randomUUID, createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { selectCandidate } from './domain/candidate-selection.js'
import { selectSessionModel } from './domain/session-model-selection.js'
import { normalizeStyleReferenceInjection } from './domain/style-reference-recall.js'

// A transport facade over the production conversation and native Session services.
// No prompt construction, worldbook selection, settlement or model loop lives here.
export function createGameplayApi(deps) {
  const { controller, registry, llm, store, dispatch, chatForSession } = deps
  const locks = new Set()
  async function owned(sessionId) {
    if (typeof sessionId !== 'string' || !/^test-[a-f0-9-]{36}$/.test(sessionId)) throw new Error('需要测试 API 创建的独立会话')
    const owner = await store.readJson('automation/' + sessionId + '.json')
    if (!owner) throw new Error('测试会话不存在')
    return owner
  }
  async function resolveModelSelection(input) {
    if (!input?.provider || !input?.model) throw new Error('需要 provider 和 model')
    const resolved = await llm.resolveCallConfig(input)
    return {
      provider: resolved.provider,
      model: resolved.model,
      ...(resolved.reasoningEffort ? { reasoningEffort: resolved.reasoningEffort } : {}),
    }
  }
  async function resolveChat(args = {}) {
    const chatId = typeof args.chatId === 'string' ? args.chatId.trim() : ''
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : ''
    if (chatId && typeof deps.readChat === 'function') {
      const byId = await deps.readChat(chatId).catch(() => null)
      if (byId) return byId
    }
    if (sessionId) {
      const bySession = await chatForSession(sessionId).catch(() => null)
      if (bySession) return bySession
    }
    if (chatId) {
      const bySessionFallback = await chatForSession(chatId).catch(() => null)
      if (bySessionFallback) return bySessionFallback
    }
    throw new Error(`找不到指定对话：${chatId || sessionId || '(空)'}`)
  }
  async function call(method, args = {}) {
    if (method === 'capabilities') return { version: 1, transport: 'production-session', browserScriptRuntime: false }
    if (method === 'cards') return { cards: await deps.listCards() }
    if (method === 'create') {
      if (!['story', 'card'].includes(args.mode || 'story')) throw new Error('不支持的游戏模式')
      const cards = await deps.listCards()
      let cardPath = ''
      if (args.sourceCard) {
        if (typeof args.sourceCard !== 'string' || /[/\\]|^\./.test(args.sourceCard)) throw new Error('sourceCard 必须是文件名')
        cardPath = 'cards/' + args.sourceCard
        if (!cards.some(card => card.path === cardPath)) throw new Error('正式酒馆没有该人物卡')
      } else if (args.cardName) {
        const matches = cards.filter(card => card.name === args.cardName)
        if (matches.length !== 1) throw new Error('人物卡名称不存在或不唯一，请引用 sourceCard 文件名')
        cardPath = matches[0].path
      }
      if (!cardPath && args.mode !== 'card') throw new Error('需要正式人物卡文件名')
      // rc.1 selectModel also saves the global default. Reuse its native selection
      // controller below without that side effect; fail closed on hosts that
      // cannot create a Session. 0.2.2 selects through agent.model instead, so
      // the selection capability itself is checked once the Agent exists.
      const host = controller()
      if (!host || typeof host.create !== 'function') throw new Error('DSH 不支持独立会话模型选择')
      const selected = await resolveModelSelection(args.model)
      const backgroundModel = Object.hasOwn(args, 'backgroundModel')
        ? (args.backgroundModel === null ? null : await resolveModelSelection(args.backgroundModel))
        : undefined
      const skipBrowserScripts = args.skipBrowserScripts === true
      const hasSystemAppend = Object.hasOwn(args, 'systemAppend')
      const systemAppendValue = hasSystemAppend ? (args.systemAppend === null ? null : String(args.systemAppend ?? '')) : undefined
      const hasStyleReference = Object.hasOwn(args, 'styleReference')
      const hasStyleReferenceText = Object.hasOwn(args, 'styleReferenceText')
      const hasStyleReferenceInjection = Object.hasOwn(args, 'styleReferenceInjection')
      if (hasStyleReference && hasStyleReferenceText && args.styleReference !== null && args.styleReferenceText !== null) {
        throw new Error('styleReference 与 styleReferenceText 不能同时配置')
      }
      let styleReferenceInjectionValue = undefined
      if (hasStyleReferenceInjection) {
        if (args.styleReferenceInjection === null) styleReferenceInjectionValue = null
        else {
          const normalizedInj = normalizeStyleReferenceInjection(args.styleReferenceInjection)
          if (!normalizedInj) throw new Error('无效的 styleReferenceInjection：' + String(args.styleReferenceInjection) + '（支持：after, before, last）')
          styleReferenceInjectionValue = normalizedInj
        }
      }
      const hasAnyStyleRef = hasStyleReference || hasStyleReferenceText || hasStyleReferenceInjection
      let styleReferenceValue = undefined
      if (hasAnyStyleRef) {
        if (hasStyleReferenceText) {
          styleReferenceValue = args.styleReferenceText === null
            ? (styleReferenceInjectionValue ? { injection: styleReferenceInjectionValue } : null)
            : { text: String(args.styleReferenceText ?? ''), ...(styleReferenceInjectionValue ? { injection: styleReferenceInjectionValue } : {}) }
        } else if (hasStyleReference) {
          if (args.styleReference === null) {
            styleReferenceValue = styleReferenceInjectionValue ? { injection: styleReferenceInjectionValue } : null
          } else {
            const sourceStr = String(args.styleReference ?? '')
            styleReferenceValue = styleReferenceInjectionValue ? { source: sourceStr, injection: styleReferenceInjectionValue } : sourceStr
          }
        } else {
          styleReferenceValue = styleReferenceInjectionValue ? { injection: styleReferenceInjectionValue } : null
        }
      }
      const hasPolishModel = Object.hasOwn(args, 'polishModel')
      const polishModelValue = hasPolishModel
        ? (args.polishModel === null ? null : await resolveModelSelection(args.polishModel))
        : undefined
      const sessionId = 'test-' + randomUUID()
      await store.writeJson('automation/' + sessionId + '.json', {
        sessionId,
        createdAt: Date.now(),
        model: selected,
        ...(skipBrowserScripts ? { skipBrowserScripts: true } : {}),
        ...(hasSystemAppend ? { systemAppend: systemAppendValue } : {}),
        ...(hasAnyStyleRef ? { styleReference: styleReferenceValue } : {}),
        ...(hasPolishModel ? { polishModel: polishModelValue } : {}),
      })
      if (hasSystemAppend) deps.setSystemAppend?.(sessionId, systemAppendValue)
      if (hasAnyStyleRef) deps.setStyleReference?.(sessionId, styleReferenceValue)
      if (hasPolishModel) deps.setPolishModel?.(sessionId, polishModelValue)
      try {
        await host.create({ sessionId, cwd: path.join(deps.dataRoot, 'resources'), agentPreset: 'tavern' })
        await dispatch('preparePlayStart', {})
        await dispatch('startChat', {
          path: cardPath,
          sessionId,
          mode: args.mode || 'story',
          userName: args.userName || '',
          requestMode: 'dsh',
          ...(typeof args.openingId === 'string' && args.openingId.trim() ? { openingId: args.openingId.trim() } : {}),
          cardTask: args.mode === 'card' ? (cardPath ? 'edit' : 'create') : undefined,
        })
        if (Object.hasOwn(args, 'preset')) {
          await dispatch('applyConversationPreset', { sessionId, path: String(args.preset ?? '') })
        }
        if (backgroundModel !== undefined) {
          await dispatch('setConversationBackgroundModel', { sessionId, backgroundModel })
        }
        // An empty userName lets startChat take the owner's default player name, as a chat opened in the window does; a
        // fixed 你 made test chats play without the owner's player figure (it then sat in the roster as a stranger).
        // startChat applies the player's defaults; the test override must follow it.
        selectSessionModel({ agent: registry.get(sessionId), controller: host, selection: selected })
        let chat = await chatForSession(sessionId)
        const hadBrowserScripts = chat?.mode !== 'card' && await deps.requiresBrowser(chat)
        let mvuSkipped = false
        if (skipBrowserScripts && chat?.mvu?.enabled === true && typeof deps.disableMvu === 'function') {
          await deps.disableMvu(chat)
          chat = await chatForSession(sessionId)
          mvuSkipped = true
        }
        return {
          sessionId,
          chat,
          model: selected,
          ...(backgroundModel !== undefined ? { backgroundModel } : {}),
          requiresBrowser: !skipBrowserScripts && hadBrowserScripts,
          ...(hasSystemAppend ? { systemAppend: systemAppendValue } : {}),
          ...(hasAnyStyleRef ? { styleReference: styleReferenceValue } : {}),
          ...(hasPolishModel ? { polishModel: polishModelValue } : {}),
          ...(skipBrowserScripts ? { mvuSkipped, browserScriptsSkipped: hadBrowserScripts } : {}),
        }
      } catch (error) {
        // Keep the partially initialized identity recoverable in failure reports.
        return { sessionId, chat: await chatForSession(sessionId), error: String(error.message || error) }
      }
    }
    if (method === 'inspect') {
      const targetChat = await resolveChat(args)
      const sessionId = targetChat.sessionId
      const activity = (await dispatch('getSessionActivity', { sessionId }).catch(() => null))?.activity || null
      const running = registry.get(sessionId)?.phase?.kind === 'running'
      const result = {
        chatId: targetChat.id,
        sessionId,
        chat: targetChat,
        activity,
        running,
      }
      if (args.includeNative) {
        result.events = await deps.native(sessionId).catch(() => [])
      }
      if (args.includeRequests) {
        result.requests = await deps.requests(targetChat).catch(() => [])
      }
      if (args.includeBackground) {
        const bgRunsRes = await dispatch('getBackgroundRuns', { sessionId }).catch(() => null)
        const runs = Array.isArray(bgRunsRes?.runs) ? bgRunsRes.runs : []
        const turns = Array.isArray(bgRunsRes?.turns) ? bgRunsRes.turns : []
        const activeJobs = Array.isArray(bgRunsRes?.activeJobs) ? bgRunsRes.activeJobs : []
        const agentIds = new Set()
        if (typeof targetChat.backgroundSessionId === 'string' && targetChat.backgroundSessionId) agentIds.add(targetChat.backgroundSessionId)
        for (const run of runs) {
          if (typeof run?.agentSessionId === 'string' && run.agentSessionId) agentIds.add(run.agentSessionId)
        }
        const reqList = Array.isArray(result.requests) ? result.requests : await deps.requestIndex(targetChat).catch(() => [])
        for (const req of reqList) {
          if (req?.scope === 'background' && typeof req.sessionId === 'string' && req.sessionId && req.sessionId !== sessionId) {
            agentIds.add(req.sessionId)
          }
        }
        const agents = []
        for (const nativeSessionId of agentIds) {
          const events = await deps.native(nativeSessionId).catch(() => null)
          if (Array.isArray(events)) agents.push({ nativeSessionId, events })
        }
        result.background = { runs, turns, activeJobs, agents }
      }
      return result
    }
    if (method === 'fork') {
      const source = await resolveChat(args)
      const host = controller()
      if (!host || typeof host.create !== 'function') throw new Error('当前 DSH 版本不支持创建分叉会话')
      const hasMessageIndex = Number.isSafeInteger(args.messageIndex) && args.messageIndex >= 0
      const planArgs = hasMessageIndex
        ? {
            chatId: source.id,
            sessionId: source.sessionId,
            messageIndex: args.messageIndex,
            revision: args.revision ?? source._storageRevision,
            ...(typeof args.messageUid === 'string' && args.messageUid ? { messageUid: args.messageUid } : {}),
          }
        : {
            chatId: source.id,
            sessionId: source.sessionId,
            turn: Number(args.turn) || 0,
          }
      const plan = await dispatch('prepareConversationFork', planArgs)
      let targetSessionId = ''
      let forkCreated = false
      try {
        if (plan.storyDirect) {
          targetSessionId = randomUUID()
          await host.create({
            sessionId: targetSessionId,
            cwd: path.join(deps.dataRoot, 'resources'),
            agentPreset: 'tavern',
          })
        } else {
          if (typeof host.fork !== 'function') throw new Error('当前 DSH 版本不支持原生分叉')
          const forked = await host.fork({ sessionId: source.sessionId, atSeq: plan.atSeq })
          targetSessionId = typeof forked === 'string' ? forked : String(forked?.sessionId || '')
          if (!targetSessionId) throw new Error('原生分叉未返回新会话 ID')
        }
        const forkRes = await dispatch('forkChat', {
          chatId: source.id,
          sessionId: source.sessionId,
          targetSessionId,
          turn: plan.turn,
          sourceRevision: plan.sourceRevision,
          atSeq: plan.atSeq,
          messageIndex: plan.messageIndex,
          messageUid: plan.messageUid,
        })
        forkCreated = true
        const title = typeof args.title === 'string' ? args.title.trim() : ''
        let finalTitle = title
        if (title) {
          const renamed = await dispatch('renameConversation', { sessionId: targetSessionId, title })
          finalTitle = typeof renamed?.title === 'string' ? renamed.title : title
          try { await host.rename?.({ sessionId: targetSessionId, title: finalTitle }) } catch {}
        }
        const forkReceipt = forkRes?.fork || { chatId: '', sessionId: targetSessionId }
        return {
          fork: forkReceipt,
          chatId: forkReceipt.chatId || '',
          sessionId: targetSessionId,
          title: finalTitle,
          plan,
        }
      } catch (error) {
        if (targetSessionId && !forkCreated && typeof deps.archiveSession === 'function') {
          await deps.archiveSession(targetSessionId).catch(() => {})
        }
        throw error
      }
    }
    const owner = await owned(args.sessionId)
    const chat = await chatForSession(args.sessionId)
    if (method === 'native') {
      const id = args.nativeSessionId || args.sessionId
      if (id !== args.sessionId && id !== chat?.backgroundSessionId) {
        const inRequests = (await deps.requestIndex(chat)).some(request => request.sessionId === id)
        if (!inRequests) {
          const bg = await dispatch('getBackgroundRuns', { sessionId: args.sessionId }).catch(() => null)
          const inRuns = Array.isArray(bg?.runs) && bg.runs.some(run => run?.agentSessionId === id)
          if (!inRuns) throw new Error('该 Agent 不属于本次测试')
        }
      }
      return { events: await deps.native(id) }
    }
    if (method === 'state') {
      return {
        chat,
        activity: (await dispatch('getSessionActivity', args)).activity,
        running: registry.get(args.sessionId)?.phase?.kind === 'running',
      }
    }
    if (method === 'requests') return { requests: chat ? await deps.requests(chat) : [] }
    if (method === 'resources') {
      const result = {}
      for (const entry of await readdir(path.join(deps.dataRoot, 'resources'), { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue
        const file = path.join(entry.parentPath || entry.path, entry.name)
        const content = await readFile(file)
        result[path.relative(deps.dataRoot, file)] = { bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }
      }
      return { resources: result }
    }
    if (method === 'cancel') {
      if (registry.get(args.sessionId)) await controller().cancel({ sessionId: args.sessionId })
      if (chat) {
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy) await dispatch('stopBackground', { sessionId: args.sessionId, operationId: activity.operationId })
      }
      if (owner.image) {
        const { illustration } = await dispatch('sceneImageStatus', { sessionId: args.sessionId, turn: owner.image.turn })
        if (illustration.status === 'running' && illustration.requestId === owner.image.requestId) await dispatch('cancelSceneImage', { sessionId: args.sessionId, ...owner.image })
      }
      return { cancelled: true }
    }
    if (!chat) throw new Error('测试对话尚未初始化')
    if (method === 'config') {
      let nextModel = owner.model
      let nextOwner = { ...owner }
      let ownerChanged = false
      if (args.model !== undefined) {
        nextModel = await resolveModelSelection(args.model)
        nextOwner.model = nextModel
        ownerChanged = true
        selectSessionModel({ agent: registry.get(args.sessionId), controller: controller(), selection: nextModel })
      }
      if (Object.hasOwn(args, 'systemAppend')) {
        const val = args.systemAppend === null ? null : String(args.systemAppend ?? '')
        nextOwner.systemAppend = val
        ownerChanged = true
        deps.setSystemAppend?.(args.sessionId, val)
      }
      const hasCfgStyleRef = Object.hasOwn(args, 'styleReference')
      const hasCfgStyleText = Object.hasOwn(args, 'styleReferenceText')
      const hasCfgStyleInj = Object.hasOwn(args, 'styleReferenceInjection')
      if (hasCfgStyleRef && hasCfgStyleText && args.styleReference !== null && args.styleReferenceText !== null) {
        throw new Error('styleReference 与 styleReferenceText 不能同时配置')
      }
      if (hasCfgStyleRef || hasCfgStyleText || hasCfgStyleInj) {
        const prev = deps.getStyleReference ? deps.getStyleReference(args.sessionId) : nextOwner.styleReference
        const prevObj = prev && typeof prev === 'object' ? prev : (typeof prev === 'string' ? { source: prev } : {})
        let nextInjection = prevObj.injection
        if (hasCfgStyleInj) {
          if (args.styleReferenceInjection === null) nextInjection = undefined
          else {
            const normalizedInj = normalizeStyleReferenceInjection(args.styleReferenceInjection)
            if (!normalizedInj) throw new Error('无效的 styleReferenceInjection：' + String(args.styleReferenceInjection) + '（支持：after, before, last）')
            nextInjection = normalizedInj
          }
        }
        let val
        if (hasCfgStyleText) {
          val = args.styleReferenceText === null
            ? (nextInjection ? { injection: nextInjection } : null)
            : { text: String(args.styleReferenceText ?? ''), ...(nextInjection ? { injection: nextInjection } : {}) }
        } else if (hasCfgStyleRef) {
          if (args.styleReference === null) val = nextInjection ? { injection: nextInjection } : null
          else {
            const sourceStr = String(args.styleReference ?? '')
            val = nextInjection ? { source: sourceStr, injection: nextInjection } : sourceStr
          }
        } else {
          if (prevObj.text !== undefined) val = { text: prevObj.text, ...(nextInjection ? { injection: nextInjection } : {}) }
          else if (prevObj.source !== undefined) val = nextInjection ? { source: prevObj.source, injection: nextInjection } : prevObj.source
          else val = nextInjection ? { injection: nextInjection } : null
        }
        nextOwner.styleReference = val
        delete nextOwner.styleReferenceText
        ownerChanged = true
        deps.setStyleReference?.(args.sessionId, val)
      }
      if (Object.hasOwn(args, 'polishModel')) {
        const val = args.polishModel === null ? null : await resolveModelSelection(args.polishModel)
        nextOwner.polishModel = val
        ownerChanged = true
        deps.setPolishModel?.(args.sessionId, val)
      }
      if (ownerChanged) {
        await store.writeJson('automation/' + args.sessionId + '.json', nextOwner)
      }
      if (Object.hasOwn(args, 'backgroundModel')) {
        const backgroundModel = args.backgroundModel === null ? null : await resolveModelSelection(args.backgroundModel)
        await dispatch('setConversationBackgroundModel', { sessionId: args.sessionId, backgroundModel })
      }
      if (Object.hasOwn(args, 'preset')) {
        await dispatch('applyConversationPreset', { sessionId: args.sessionId, path: String(args.preset ?? '') })
      }
      if (typeof args.userName === 'string' && args.userName.trim()) {
        await dispatch('setPlayerName', { sessionId: args.sessionId, userName: args.userName.trim() })
      }
      const background = await dispatch('getConversationBackgroundModel', { sessionId: args.sessionId }).catch(() => null)
      const updatedChat = await chatForSession(args.sessionId)
      return {
        sessionId: args.sessionId,
        model: nextModel,
        backgroundModel: background?.backgroundModel ?? null,
        preset: updatedChat?.runtimePreset ?? null,
        userName: updatedChat?.playerName ?? '',
        systemAppend: deps.getSystemAppend ? deps.getSystemAppend(args.sessionId) : (nextOwner.systemAppend ?? null),
        styleReference: deps.getStyleReference ? deps.getStyleReference(args.sessionId) : (nextOwner.styleReference ?? null),
        polishModel: deps.getPolishModel ? deps.getPolishModel(args.sessionId) : (nextOwner.polishModel ?? null),
      }
    }
    if (method === 'imageStatus') {
      const last = chat.messages.findLast(message => message.role === 'assistant')
      const { illustration } = await dispatch('sceneImageStatus', { sessionId: args.sessionId, turn: Number(last?.turn || 1) })
      return { target: { key: illustration.key, turn: illustration.turn }, record: illustration }
    }
    if (locks.has(args.sessionId)) throw new Error('会话已有操作正在提交')
    locks.add(args.sessionId)
    try {
      if (method === 'send') {
        if (!owner.skipBrowserScripts && chat.mode !== 'card' && await deps.requiresBrowser(chat)) throw new Error('此卡需要正式浏览器脚本运行时，当前纯 API 尚未提供；没有发送输入')
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy || registry.get(args.sessionId)?.phase?.kind === 'running') throw new Error('上一轮尚未完成')
        const selection = args.inputFrom ? selectCandidate(chat.candidates, args.inputFrom, args.previousRequestId) : null
        const input = selection?.input ?? args.input
        if (typeof input !== 'string' || !input.trim() || input.length > 1000000) throw new Error('输入为空或过长')
        selectSessionModel({ agent: registry.get(args.sessionId), controller: controller(), selection: owner.model })
        await controller().prompt({ sessionId: args.sessionId, requestId: randomUUID(), content: [{ type: 'text', text: input }], mode: 'followup' }, new AbortController().signal)
        return { accepted: true, input, selection }
      }
      if (method === 'regen') {
        if (!owner.skipBrowserScripts && chat.mode !== 'card' && await deps.requiresBrowser(chat)) throw new Error('此卡需要正式浏览器脚本运行时，当前纯 API 尚未提供；没有重新生成')
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy || registry.get(args.sessionId)?.phase?.kind === 'running') throw new Error('上一轮尚未完成')
        selectSessionModel({ agent: registry.get(args.sessionId), controller: controller(), selection: owner.model })
        const runRegen = () => dispatch('regenBody', {
          sessionId: args.sessionId,
          ...(typeof args.guidance === 'string' && args.guidance.trim() ? { guidance: args.guidance } : {}),
          ...(args.fresh === true ? { fresh: true } : {}),
        })
        const result = typeof deps.runHeadless === 'function' ? await deps.runHeadless(runRegen) : await runRegen()
        return { accepted: true, sessionRunning: result?.sessionRunning ?? true }
      }
      if (method === 'rollback') {
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy || registry.get(args.sessionId)?.phase?.kind === 'running') throw new Error('上一轮尚未完成')
        const hasTurn = Number.isInteger(args.turn) && args.turn >= 0
        const runRollback = () => hasTurn
          ? dispatch('rollbackToTurn', { sessionId: args.sessionId, turn: args.turn })
          : dispatch('rollbackTurn', { sessionId: args.sessionId })
        const result = typeof deps.runHeadless === 'function' ? await deps.runHeadless(runRollback) : await runRollback()
        return { rolledBack: true, view: result?.view || null }
      }
      if (method === 'polish') {
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy || registry.get(args.sessionId)?.phase?.kind === 'running') throw new Error('上一轮尚未完成')
        const prevPolishModel = deps.getPolishModel ? deps.getPolishModel(args.sessionId) : undefined
        const hasTemporaryModel = args.model !== undefined
        let effectiveModel = prevPolishModel ?? owner.polishModel ?? null
        if (hasTemporaryModel) {
          effectiveModel = args.model === null ? null : await resolveModelSelection(args.model)
          deps.setPolishModel?.(args.sessionId, effectiveModel)
        }
        try {
          const beforeChat = await chatForSession(args.sessionId)
          const beforeLast = Array.isArray(beforeChat?.messages) ? beforeChat.messages.findLast(m => m && m.role === 'assistant' && !m.tavernHidden) : null
          const beforeText = String(beforeLast?.displayText || beforeLast?.text || beforeLast?.sourceText || '')
          const runPolish = () => dispatch('polishBody', {
            sessionId: args.sessionId,
            allowDisabled: true,
            ...(typeof args.guidance === 'string' && args.guidance.trim() ? { guidance: args.guidance.trim() } : {}),
            requestId: args.requestId || randomUUID(),
          })
          const result = typeof deps.runHeadless === 'function' ? await deps.runHeadless(runPolish) : await runPolish()
          const afterChat = await chatForSession(args.sessionId)
          const afterLast = Array.isArray(afterChat?.messages) ? afterChat.messages.findLast(m => m && m.role === 'assistant' && !m.tavernHidden) : null
          const afterText = String(afterLast?.displayText || afterLast?.text || afterLast?.sourceText || '')
          const comparisonRes = await dispatch('polishComparison', { sessionId: args.sessionId }).catch(() => null)
          return {
            polished: true,
            changed: afterText !== beforeText,
            turn: Number(afterLast?.turn ?? beforeLast?.turn ?? 0),
            model: effectiveModel || owner.model || null,
            beforeText,
            afterText,
            edits: Array.isArray(result?.edits) ? result.edits : [],
            guidance: result?.guidance || '',
            queued: Boolean(result?.queued),
            undoable: Boolean(comparisonRes?.comparison),
            comparison: comparisonRes?.comparison || null,
          }
        } finally {
          if (hasTemporaryModel) deps.setPolishModel?.(args.sessionId, prevPolishModel ?? null)
        }
      }
      if (method === 'undoPolish') {
        const activity = (await dispatch('getSessionActivity', args)).activity
        if (activity?.busy || registry.get(args.sessionId)?.phase?.kind === 'running') throw new Error('上一轮尚未完成')
        const runUndo = () => dispatch('undoPolish', { sessionId: args.sessionId })
        const result = typeof deps.runHeadless === 'function' ? await deps.runHeadless(runUndo) : await runUndo()
        return { undone: true, view: result?.view || null }
      }
      if (method === 'candidates') {
        const view = (await dispatch('getSession', args)).view
        return await dispatch('submitTask', { sessionId: args.sessionId, kind: 'candidate', requestId: args.requestId || randomUUID(), messageId: view.latestAssistantMessageId })
      }
      if (method === 'image') {
        const { target } = await call('imageStatus', args)
        const image = { ...target, requestId: args.requestId || randomUUID() }
        await store.writeJson('automation/' + args.sessionId + '.json', { ...owner, image })
        return await dispatch('generateSceneImage', { sessionId: args.sessionId, ...image })
      }
      throw new Error('未知游戏 API 方法')
    } finally { locks.delete(args.sessionId) }
  }
  return { call }
}
