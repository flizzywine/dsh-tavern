import { helperGenerationHistory, validateHelperGenerateConfig } from '../domain/helper-generation-prompts.js'
import { defaultOrderedRawConfig, generateHelper, generateHelperCompletion, generateHelperRaw, rawCardContextNeeded, rawWorldContextNeeded } from '../domain/helper-generation.js'
import { sanitizeRuntimeDiagnostics } from '../domain/mvu-diagnostics.js'
import { hasMvuVisibilityRules, maskMvuStatDataForDisplay, maskMvuStatDataForEditor, matchMvuVisibilityRule, restoreHiddenMvuStatData } from '../domain/mvu-visibility.js'
import { panelDerivedNodes } from '../domain/mvu-panel-derived.js'
import { buildMvuForegroundPolicy } from '../domain/mvu-foreground-visibility.js'
import { hydrateTavernHelperMessages } from '../domain/tavern-helper-context.js'
import { recordVariableUpdate } from '../domain/variable-update.js'
import { estimateWorldBookTokens } from '../domain/worldbook-activation.js'
import { randomUUID } from 'node:crypto'

// Prompt template and Tavern Helper script runtime requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createTemplateHandlers(deps) {
  const { agentRegistry, autoChoices, callModel, chatForSession, chatHeaderForSession, chatPersistence, commands, ctx, fullTemplateRuntime,
    helperGenerationPreset, helperGenerationTasks, helperHistoryAccess, messageVisibility, notifyPluginTimeline, openingPreparation, pagesInFront,
    projectOpeningWindow, readCardExtensions, readChatCard, readOpeningWindow, readPromptTemplateGlobalVariables, readSessionMap, sessionViews,
    str, tavernScriptHostAdapter, updateChat, worldBooks } = deps
  // Writes the variables of a floor or the chat for a page script or the variable panel. source is set by the RPC, and
  // only the panel's write records an audited variable edit.
  async function writeHelperVariables(args, source) {
    let incomingVariables = args && args.variables
    let variableUpdate = source === 'panel' ? args && args.variableUpdate : undefined
    let panelEdit, visibility
    // Non-transaction writes (player MVU editor or display frame scripts) must not overwrite
    // hidden attributes with masked placeholders or tamper with locked values.
    if (!args?.eventId && incomingVariables && typeof incomingVariables === 'object' && incomingVariables.stat_data && typeof incomingVariables.stat_data === 'object' && !Array.isArray(incomingVariables.stat_data)) {
      const panel = source === 'panel' && args.option?.type === 'message'
      const fields = ['id', 'cardPath', 'cardId', 'cardDefinitionSnapshot', 'regexOverrides']
      if (panel) fields.push('_storageRevision', 'mvuVisibility', 'mvu')
      const headerChat = typeof chatHeaderForSession === 'function'
        ? await chatHeaderForSession(args?.sessionId, fields)
        : await chatForSession(args?.sessionId)
      const extensions = headerChat?.cardPath || (panel && (headerChat?.cardId || headerChat?.cardDefinitionSnapshot))
        ? await readCardExtensions(headerChat.cardPath || headerChat.cardId, headerChat) : null
      visibility = extensions?.mvuVisibility
      if (panel) {
        if (!headerChat || !variableUpdate?.before) return { updated: false, stale: true }
        const controllers = await deps.mvuControllersFor?.(args.sessionId)
        const nodes = panelDerivedNodes(controllers)
        visibility ??= deps.sessionVisibility?.(headerChat) ?? headerChat.mvuVisibility ?? headerChat.mvu?.visibility
        const policy = buildMvuForegroundPolicy({ controllers, mvuVisibility: visibility, classification: extensions?.mvuClassification })
        panelEdit = { nodes, before: variableUpdate.before, afterTurn: variableUpdate.afterTurn, chatId: headerChat.id, revision: headerChat._storageRevision, visibility, policy }
      }
      if (!panelEdit && hasMvuVisibilityRules(visibility)) {
        const currentChat = headerChat && Array.isArray(headerChat.messages) ? headerChat : await chatForSession(args?.sessionId)
        let authStatData = null
        const opt = args.option && typeof args.option === 'object' ? args.option : { type: 'message' }
        if (opt.type === 'chat') {
          authStatData = currentChat?.variables?.stat_data || null
        } else if (!opt.type || opt.type === 'message') {
          const messages = Array.isArray(currentChat?.messages) ? currentChat.messages : []
          const rawId = Number(opt.message_id)
          const msgId = Number.isInteger(rawId) ? (rawId < 0 ? messages.length + rawId : rawId) : messages.length - 1
          const msg = messages[msgId]
          const swipeId = Math.max(0, Number(opt.swipe_id ?? msg?.swipeId) || 0)
          authStatData = msg?.variables?.[swipeId]?.stat_data || null
        }
        if (authStatData && typeof authStatData === 'object' && !Array.isArray(authStatData)) {
          const restored = restoreHiddenMvuStatData(incomingVariables.stat_data, authStatData, visibility, { lockHidden: Boolean(variableUpdate) })
          incomingVariables = { ...incomingVariables, stat_data: restored }
          if (variableUpdate && typeof variableUpdate === 'object') {
            variableUpdate = { ...variableUpdate, before: authStatData }
          }
        }
      }
    }
    if (source === 'panel' && (!args?.option?.type || args.option.type === 'message') && !panelEdit) return { updated: false, stale: true }
    const result = await tavernScriptHostAdapter.updateVariables(args && args.sessionId, args && args.option, incomingVariables, args && args.expectedLifecycleRevision, args && args.eventId, args && args.contextBaseline, source, panelEdit)
    if (panelEdit) {
      if (!result?.updated || result.stale) return { updated: false, stale: true }
      const after = result.variables.stat_data
      const clamped = result.clamped.filter(({ path }) =>
        !matchMvuVisibilityRule(visibility, path, panelEdit.before) && !matchMvuVisibilityRule(visibility, path, after))
      return { updated: true, variables: { stat_data: maskMvuStatDataForEditor(after, visibility) },
        ...(hasMvuVisibilityRules(visibility) ? { displayData: maskMvuStatDataForDisplay(after, visibility) } : {}),
        clamped: clamped.map(({ path }) => ({ path })) }
    }
    // The variable panel's edits, saved as the gate corrected them (a clamp limit).
    if (variableUpdate && !result?.stale) {
      await recordVariableUpdate({ chatForSession, updateChat }, args.sessionId, variableUpdate, result?.variables?.stat_data ?? incomingVariables?.stat_data)
        .catch(error => console.warn('dsh-tavern: 记录变量更新失败:', error?.message || error))
    }
    return result
  }
  const handlers = {
    async generateTavernHelper(args, method) {
      return await helperGenerationTasks.run(args?.sessionId, args?.config?.generation_id, async signal => {
        const chat = await chatForSession(args?.sessionId)
        if (!chat) throw new Error('找不到当前游戏')
        signal.throwIfAborted()
        const backgroundCall = opts => callModel({ ...opts, background: true, signal })
        if (method === 'generateTavernHelperRaw' && args.completion) return { text: await generateHelperCompletion(args.completion, { callModel: backgroundCall, sessionId: chat.sessionId }) }
        const context = { callModel: backgroundCall, resolveHelperModel: deps.resolveHelperModel, sessionId: chat.sessionId, history: helperGenerationHistory(chat), signal,
          loadWorldbookTemplates: async () => {
            const [globalVariables, { settings }] = await Promise.all([
              readPromptTemplateGlobalVariables(), tavernScriptHostAdapter.readGlobalPromptTemplateSettings()
            ])
            return { runtime: fullTemplateRuntime.forReadOnlyProjection(chat.sessionId), globalVariables, settings }
          } }
        // generateRaw without an order is Tavern Helper's default-order request: build it like generate.
        const defaultOrder = method === 'generateTavernHelperRaw' ? defaultOrderedRawConfig(args.config) : null
        if (method === 'generateTavernHelperRaw' && !defaultOrder) {
          const card = rawCardContextNeeded(args.config) ? await readChatCard(chat) : undefined
          const worldBook = rawWorldContextNeeded(args.config) ? await worldBooks.bound(chat.cardPath, card, chat) : undefined
          const extensions = worldBook ? await readCardExtensions?.(chat.cardPath, chat) : undefined
          signal.throwIfAborted()
          return { text: await generateHelperRaw(args.config, { ...context, chat, card, worldBook, extensions, presetRegexScripts: chat.runtimePresetSnapshot?.regexScripts }) }
        }
        const config = defaultOrder || args.config
        validateHelperGenerateConfig(config)
        const card = await readChatCard(chat)
        const [presetSnapshot, worldBook, extensions] = await Promise.all([
          helperGenerationPreset(config.preset_name, chat.runtimePresetSnapshot || null),
          worldBooks.bound(chat.cardPath, card, chat),
          readCardExtensions(chat.cardPath, chat)
        ])
        signal.throwIfAborted()
        return { text: await generateHelper(config, { ...context, chat, card, worldBook, presetSnapshot, extensions,
          presetRegexScripts: chat.runtimePresetSnapshot?.regexScripts || [], characterVariables: extensions?.variables || {} }) }
      }, args?.generationToken)
    },
    async stopTavernHelperGeneration(args) {
      return { stopped: helperGenerationTasks.stop(args?.sessionId, args?.generationId, { generationToken: args?.generationToken, pending: args?.pending }) }
    },
    async stopAllTavernHelperGeneration(args) {
      return { stopped: true, generationIds: helperGenerationTasks.stopAll(args?.sessionId, args?.pendingGenerations) }
    },
    async getTavernHelperContext(args) {
      if (!args?.eventId && args?.openingWindow === 1) {
        if (typeof sessionViews?.openingHelperContext === 'function') {
          const contextWindow = await sessionViews.openingHelperContext(args.sessionId)
          if (contextWindow) return { contextWindow }
        } else {
          const window = await readOpeningWindow(args.sessionId)
          if (window) {
            const projected = await projectOpeningWindow(window)
            return { contextWindow: {historyWindow:projected.historyWindow,tavernHelper:projected.tavernHelper} }
          }
        }
      }
      const context = args?.eventId
        ? await tavernScriptHostAdapter.transactionContext(args.sessionId, args.eventId)
        : await tavernScriptHostAdapter.context(args && args.sessionId, undefined, '', undefined, { includeCharacter: true })
      if (!args?.eventId && context && typeof readCardExtensions === 'function') {
        try {
          const chat = typeof chatHeaderForSession === 'function'
            ? await chatHeaderForSession(args?.sessionId, ['id', 'cardPath', 'cardId', 'cardDefinitionSnapshot', 'regexOverrides'])
            : await chatForSession(args?.sessionId)
          if (chat?.cardPath) {
            const extensions = await readCardExtensions(chat.cardPath, chat)
            if (extensions) {
              context.regexScripts = {
                global: Array.isArray(extensions.globalRegexScripts) ? extensions.globalRegexScripts : (context.regexScripts?.global || []),
                preset: Array.isArray(context.regexScripts?.preset) ? context.regexScripts.preset : [],
                character: Array.isArray(extensions.characterRegexScripts) ? extensions.characterRegexScripts : (context.regexScripts?.character || [])
              }
            }
          }
        } catch {}
      }
      return { context }
    },
    async updateTavernHelperPrompts(args) {
      return await tavernScriptHostAdapter.updatePrompts(args && args.sessionId, args && args.operation, args && args.expectedLifecycleRevision, args && args.eventId)
    },
    // A page's script bridge: it writes as a script (the write gate refuses it the rule-owned paths).
    async updateTavernHelperVariables(args) {
      return await writeHelperVariables({ ...args, variableUpdate: undefined }, 'script')
    },
    // The variable panel only (not in the page bridge's allowed methods): it writes as the player, audited as panel.
    async updateMvuPanelVariables(args) {
      return await writeHelperVariables(args, 'panel')
    },
    async updateTavernHelperMessages(args) {
      return await tavernScriptHostAdapter.updateMessages(args && args.sessionId, args && args.messages, args && args.expectedLifecycleRevision, args && args.eventId)
    },
    async createTavernHelperMessages(args) {
      return await tavernScriptHostAdapter.createMessages(args?.sessionId, args?.messages, args?.option, args?.expectedLifecycleRevision, args?.eventId,
        { operationId: args?.operationId, dispatch: args?.dispatchCreatedMessages === true })
    },
    async deleteTavernHelperMessages(args) {
      return await tavernScriptHostAdapter.deleteMessages(args?.sessionId, args?.messageIds, args?.expectedLifecycleRevision, args?.eventId)
    },
    async createTavernHelperWorldbook(args) {
      return await tavernScriptHostAdapter.createWorldbook(
        args?.sessionId,
        args?.name,
        args?.entries,
        args?.expectedLifecycleRevision,
        args?.eventId,
        { overwrite: args?.overwrite === true }
      )
    },
    async rebindTavernHelperWorldbooks(args) {
      return await tavernScriptHostAdapter.rebindWorldbooks(args?.sessionId, args?.binding, args?.expectedLifecycleRevision, args?.eventId)
    },
    // Old pages must not create a second executor or receive server work.
    async releaseFullTemplateRuntime(args) {
      return { released: false }
    },
    async heartbeatFullTemplateRuntime(args) {
      return { active: false, executor: 'server' }
    },
    async claimFullTemplateWork(args) {
      return { event: null, executor: 'server' }
    },
    async startFullTemplateWork(args) {
      return { started: false }
    },
    async completeFullTemplateWork(args) {
      return { completed: false }
    },
    async executeTemplateHostCommand(args, method, serverTemplate) {
      if (!serverTemplate) throw new Error('模板命令仅由服务端执行器调用')
      const text = str(args.text)
      const send = /^\/send\s+([\s\S]+?)\|\s*\/trigger(?:\s+await=(?:true|false))?\s*$/i.exec(text)
      if (send || /^\/trigger(?:\s+await=(?:true|false))?\s*$/i.test(text)) {
        await ctx.get('sessionController').prompt({ sessionId: args.sessionId, requestId: randomUUID(),
          content: send ? [{ type: 'text', text: send[1].trim() }] : [], mode: 'followup' }, new AbortController().signal)
        return { pipe: '' }
      }
      if (/^\/setinput(?:\s|$)/.test(text)) throw new Error('服务端模板不能操作网页输入框，请使用 /send … | /trigger')
      const visibilityMatch = /^\s*\/(hide|unhide)(?:\s+([\s\S]*))?$/i.exec(text)
      if (visibilityMatch && messageVisibility) {
        autoChoices?.cancel?.(args.sessionId)
        const result = await messageVisibility.setHiddenRange({
          sessionId: args.sessionId,
          rawInput: str(visibilityMatch[2]).trim(),
          hidden: visibilityMatch[1].toLowerCase() === 'hide',
        })
        if (result.changedCount > 0) notifyPluginTimeline?.(args.sessionId, 'edit', { settled: true })
        return { pipe: str(result.text) }
      }
      const agent = agentRegistry.get(args.sessionId)
      if (!agent || !commands) throw new Error('当前会话没有可用的命令执行器')
      const result = await commands.execute(agent, text, [])
      if (!result || result.result?.kind === 'error') throw new Error(result?.result?.text || '未注册的模板命令')
      return { pipe: str(result.result?.text) }
    },
    async getFullTemplateWorldbook(args) {
      if (args.sessionId?.startsWith('opening:')) return openingPreparation.readTemplateWorldbook(args.sessionId.slice(8), args.name)
      return await tavernScriptHostAdapter.getWorldbook(args.sessionId, args.name, true)
    },
    async replaceFullTemplateWorldbook(args) {
      return await tavernScriptHostAdapter.replaceWorldbook(args.sessionId, args.name, args.entries, args.expectedEntries, true)
    },
    async executeFullTemplateCommand(args) {
      return await fullTemplateRuntime.forSession(args.sessionId).command(args.text)
    },
    async countFullTemplateTokens(args) {
      return { tokens: estimateWorldBookTokens(args.text), estimator: 'unicode-estimate' }
    },
    async getGlobalPromptTemplateSettings(args) {
      return await tavernScriptHostAdapter.readGlobalPromptTemplateSettings()
    },
    async saveGlobalPromptTemplateSettings(args) {
      return await tavernScriptHostAdapter.saveGlobalPromptTemplateSettings(args.settings, args.expectedSettings)
    },
    async getFullPromptTemplateState(args) {
      if (args.sessionId?.startsWith('opening:')) return openingPreparation.templateState(args.sessionId.slice(8)); return await tavernScriptHostAdapter.readFullPromptTemplateState(args && args.sessionId, args?.cursor, args?.openingWindow === 1)
    },
    async getPromptTemplateHistory(args, method, serverTemplate) {
      if (!serverTemplate) throw new Error('Template history is server-only')
      return await helperHistoryAccess.read(args.token,args.messageId,args.messageId)
    },
    async saveFullPromptTemplateGlobals(args, method, serverTemplate) {
      if (!serverTemplate) throw new Error('提示词模板已迁移到服务端，请刷新页面'); if (args.sessionId?.startsWith('opening:')) return openingPreparation.saveTemplateGlobals(args.sessionId.slice(8), args.variables); return await tavernScriptHostAdapter.saveFullPromptTemplateGlobals(args && args.sessionId, args && args.variables, args && args.expectedVariables)
    },
    async saveFullPromptTemplateSettings(args) {
      if (args.sessionId?.startsWith('opening:')) return openingPreparation.saveTemplateSettings(args.sessionId.slice(8), args.settings); return await tavernScriptHostAdapter.saveFullPromptTemplateSettings(args && args.sessionId, args && args.settings, args && args.expectedSettings)
    },
    async saveFullPromptTemplateState(args, method, serverTemplate) {
      if (!serverTemplate) throw new Error('提示词模板已迁移到服务端，请刷新页面'); if (args.sessionId?.startsWith('opening:')) return openingPreparation.saveTemplateState(args.sessionId.slice(8), args.state); return await tavernScriptHostAdapter.saveFullPromptTemplateState(args && args.sessionId, args && args.state)
    },
    async saveTavernChatData(args) {
      return await tavernScriptHostAdapter.saveChatData(args && args.sessionId, args && args.request, args?.historyWindowVersion)
    },
    async syncTavernCustomMacros(args) {
      return await tavernScriptHostAdapter.syncCustomMacros(args && args.sessionId, args && args.macros)
    },
    async saveTavernExtensionSettings(args) {
      return await tavernScriptHostAdapter.saveExtensionSettings(args && args.sessionId, args && args.settings, args && args.expectedSettings)
    },
    async loadTavernWorldInfo(args) {
      return await tavernScriptHostAdapter.loadWorldInfo(args && args.sessionId, args && args.name)
    },
    async saveTavernWorldInfo(args) {
      return await tavernScriptHostAdapter.saveWorldInfo(args && args.sessionId, args && args.name, args && args.worldInfo, args && args.expectedWorldInfo, args && args.expectedSnapshot)
    },
    async getTavernHelperWorldbook(args) {
      return await tavernScriptHostAdapter.getWorldbook(args && args.sessionId, args && args.name, false, args && args.knownVersion)
    },
    async patchTavernHelperWorldbook(args) {
      return await tavernScriptHostAdapter.patchWorldbook(args && args.sessionId, args && args.name, args && args.patch)
    },
    async replaceTavernHelperWorldbook(args) {
      return await tavernScriptHostAdapter.replaceWorldbook(args && args.sessionId, args && args.name, args && args.entries, args && args.expectedEntries)
    },
    async claimTavernScriptWork(args) {
      const sessionId = String(args?.sessionId || '')
      const runtimeId = String(args?.runtimeId || '')
      const isServer = runtimeId.startsWith('server-')
      // A visible desktop page runs its game's card scripts; a mobile page or
      // hidden tab stays lazy and only wakes the server runtime when this game
      // actually has active/pending script or MVU work (avoiding cold-boot idle
      // spin when merely browsing history).
      const serverScripts = deps.serverScripts
      if (serverScripts && args?.foreground === true && !isServer) {
        if (args?.pageActive === true) {
          pagesInFront.set(sessionId, (deps.now || Date.now)())
        } else if (!deps.pageInFront?.(sessionId)) {
          const needed = deps.tavernScriptDispatch?.status?.(sessionId)?.busy === true
            || await Promise.resolve(deps.serverScriptsNeeded?.(sessionId)).catch(() => false)
          if (!deps.pageInFront?.(sessionId)) {
            const delegated = !needed || serverScripts.demand(sessionId, args?.pageVisible === true ? { priority: 1 } : undefined)
            // A script can claim an event while the host is checking the save.
            // Leave an in-flight event with its current owner.
            if (delegated && deps.tavernScriptDispatch?.status?.(sessionId)?.busy !== true && typeof args?.pageVisible === 'boolean') {
              tavernScriptHostAdapter.releaseRuntime(sessionId, runtimeId)
              return { active: false, ready: false, event: null, ...(args.pageVisible ? { serverManaged: true } : {}) }
            }
          }
        }
      }
      const claimed = await tavernScriptHostAdapter.claimWork(args && args.sessionId, args && args.runtimeId, args && args.ready, args && args.initializationError, args && args.contextBaseline)
      if (claimed?.event && isServer) {
        deps.serverScripts?.touch?.(sessionId)
        console.log('dsh-tavern: 服务端卡脚本运行时领取事件', claimed.event.name, claimed.event.id)
      }
      return claimed
    },
    async startTavernScriptWork(args) {
      return tavernScriptHostAdapter.startWork(args && args.sessionId, args && args.eventId, args && args.leaseToken, args && args.runtimeId)
    },
    async getTavernScriptWorkState(args) {
      return tavernScriptHostAdapter.workState(args && args.sessionId, args && args.eventId, args && args.leaseToken, args && args.runtimeId, args && args.keepAlive)
    },
    async heartbeatTavernScriptRuntime(args) {
      return tavernScriptHostAdapter.heartbeatRuntime(args && args.sessionId, args && args.runtimeId, args && args.ready, args && args.initializationError)
    },
    async completeTavernHelperEvent(args) {
      return { completed: tavernScriptHostAdapter.completeEvent(args && args.sessionId, args && args.eventId, args && args.args, args && args.runtimeId, args && args.leaseToken, args && args.error, sanitizeRuntimeDiagnostics(args && args.diagnostics)) }
    },
    async releaseTavernHelperRuntime(args) {
      return { released: tavernScriptHostAdapter.releaseRuntime(args && args.sessionId, args && args.runtimeId) }
    },
    async getFullTemplateRuntimeInfo(args) {
      throw new Error('提示词模板已迁移到服务端，请刷新页面');
    },
    async hydrateTavernHelperMessages(args) {
      const sessionId = args && args.sessionId
      const chatId = (await readSessionMap())[sessionId]
      if (args?.chatId && args.chatId !== chatId) throw new Error('聊天已切换，请重新读取历史')
      const selected = chatId && await chatPersistence.readHelperContext(chatId, {from:args?.from,to:args?.to,revision:args?.revision})
      if (selected && selected.chat.sessionId === sessionId && selected.chat.backgroundConfigVersion === 1 && selected.chat.conversationFeaturesVersion === 1) {
        const payload = {from:selected.from,to:selected.to,messages:selected.context.messages}
        sessionViews.acceptHelperMessages(sessionId,chatId,selected.chat._storageRevision,payload)
        return payload
      }
      const chat = await chatForSession(sessionId)
      if (!chat) throw new Error('请先打开游玩会话')
      return hydrateTavernHelperMessages(chat, args && args.from, args && args.to)
    },
  }
  handlers.generateTavernHelperRaw = handlers.generateTavernHelper
  return handlers
}
