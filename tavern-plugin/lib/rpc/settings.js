import { normalizeBackgroundModel, readBackgroundModelReasoning } from '../domain/background-model-selection.js'
import { SYSTEM_PROMPT_NAMES } from '../prompt-catalog.js'
import { normalizeDisabledForegroundTools } from '../domain/foreground-tools.js'
import { canonicalTavernSkillName } from '../domain/tavern-skills.js'
import { conversationUsesExpandedCandidates, conversationUsesStoryOutputToolCall, normalizeConfiguredBackgroundTasks } from '../domain/tavern-settings.js'
import { createDamperSettings } from '../domain/damper-settings.js'
import { applyModelPresetToConversation, findModelPreset, modelPresetSelections, normalizeModelPresetModels } from '../domain/model-presets.js'
import {
  discoverVertexProject,
  normalizeVertexProject,
  vertexLocationFromBaseUrl,
  vertexProjectFromBaseUrl,
} from '../domain/pi-ai-vertex-stream.js'
import { parseNanoGptProvidersResponse } from '../domain/provider-routing.js'

// Tavern settings, system prompts and background model requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createSettingsHandlers(deps) {
  const { agentRegistry, autoChoices, chatForSession, chatHeaderForSession, conversationBackgroundSettings, groupOfMode,
    llm, presentSystemPrompts, readTavernSettings,
    sessionActivity, str, syncBoundPlayerPersona, tavernModelCatalog, updateChat, updateTavernSettings } = deps
  // 叙事阻尼器的设置实现只有一份（../domain/damper-settings.js）：内置插件面板也走它。
  // 按调用时构造：只测其他设置的调用方不必带上这组依赖，缺依赖也在真正调用时才报错。
  let damperSettings = deps.damperSettings || null
  const damperSettingsOf = () => damperSettings || (damperSettings = createDamperSettings({
    readTavernSettings, updateTavernSettings, damper: deps.narrativeDamper, str
  }))
  let tavernSettingsPending = null
  function antigravityDiagnostics(settings) {
    if (typeof deps.inspectAntigravityConfig !== 'function') return { status: 'unavailable', installed: false }
    try {
      return deps.inspectAntigravityConfig(settings)
    } catch {
      return { status: 'failed', installed: false }
    }
  }
  // A saved preset names only models that resolve now; on apply, a slot whose module is off is still
  // written (it is only a stored choice) and the rest are checked again.
  async function checkPresetModels(models, requireSlots) {
    const rows = requireSlots ? [] : await deps.slotDeclarations()
    for (const { use, selection } of modelPresetSelections({ models })) {
      if (use.field) await llm.resolveCallConfig(selection)
      else if (requireSlots || rows.some(row => row.modId === use.modId && row.id === use.slotId)) {
        await deps.checkSlotSelection({ modId: use.modId, slotId: use.slotId, selection })
      }
    }
  }
  const handlers = {
    async getPlayerPersonas() {
      return { playerPersonas: (await readTavernSettings()).playerPersonas }
    },
    async managePlayerPersona(args) {
      const { action, id, name, description, cardPath, sessionId } = args || {}
      const { playerPersonas } = await updateTavernSettings({ playerPersona: { action, id, name, description, cardPath } })
      await syncBoundPlayerPersona?.(sessionId)
      return { playerPersonas }
    },
    async getConversationBackgroundModel(args) {
      return conversationBackgroundSettings.read(args?.sessionId)
    },
    async setConversationBackgroundModel(args) {
      return conversationBackgroundSettings.save(args)
    },
    async getBackgroundModelReasoning(args) {
      return { reasoning: await readBackgroundModelReasoning(llm, args) }
    },
    async getDisplayPreferences(args) {
      const settings = await readTavernSettings()
      return {
        debugViewEnabled: settings.debugViewEnabled,
        showPlayProcess: settings.showPlayProcess,
        polishEnabled: settings.polishEnabled,
        showDamperStatus: settings.narrativeDamper?.showTurnStatus !== false,
        hideContextAndReasoning: settings.hideContextAndReasoning,
        headerItems: settings.headerItems,
        viewTabs: settings.viewTabs
      }
    },
    async getCandidatePreferences() {
      const settings = await readTavernSettings()
      return {
        candidatePickMode: settings.candidatePickMode,
        candidateDismissMode: settings.candidateDismissMode,
        candidateAutoGenerate: settings.candidateAutoGenerate,
        candidateTabs: settings.candidateTabs === true
      }
    },

    async getCandidateGuidanceShortcuts() {
      const settings = await readTavernSettings()
      return { shortcuts: settings.candidateGuidanceShortcuts }
    },
    async saveCandidateGuidanceShortcuts(args) {
      const settings = await updateTavernSettings({ candidateGuidanceShortcuts: args })
      return { shortcuts: settings.candidateGuidanceShortcuts }
    },

    async getTavernSettings(args) {
      const { scoringCatalog, readTavernSettings, slotDeclarations, tavernModelCatalog } = deps
      // Several surfaces read this at mount and the saved-settings event fans out to
      // four listeners at once; one shared read answers all of them.
      if (tavernSettingsPending === null) {
        tavernSettingsPending = (async () => {
          const settings = await readTavernSettings()
          return {
            bodyGenerationProviders: await deps.pluginApi?.bodyGenerators?.list(),
            settings,
            modModelSlots: await slotDeclarations(),
            scoringCatalog: scoringCatalog(),
            // decision models are picked among the saved decision connections
            decisionCatalog: Object.values(settings.decisionConnections || {}).map(({ provider, model }) => ({ provider, model })),
            modelCatalog: await tavernModelCatalog(),
            ...(typeof deps.providerBaseUrls === 'function'
              ? { providerBaseUrls: deps.providerBaseUrls() }
              : {}),
            antigravityDiagnostics: antigravityDiagnostics(settings),
          }
        })()
        tavernSettingsPending.then(() => { tavernSettingsPending = null }, () => { tavernSettingsPending = null })
      }
      // Each caller gets its own tree: a response must never alias a shared read.
      return structuredClone(await tavernSettingsPending)
    },
    // Model pickers only need the catalog; asking for the whole settings document
    // made each picker's mount read settings, slots and prompt files for nothing.
    // The standalone composer uses the same per-session DSH selection as the native editor.
    async getStoryModel(args) {
      const selection = deps.modelSelection(str(args?.sessionId), false)
      return { selection: selection && { provider: selection.provider, model: selection.model } }
    },
    async setStoryModel(args) {
      const sessionId = str(args?.sessionId)
      const chat = sessionId && await chatHeaderForSession(sessionId, ['mode'])
      if (!chat || groupOfMode(chat.mode) !== 'play') throw Error('请先打开游玩会话')
      const provider = str(args?.provider), model = str(args?.model)
      const catalog = await tavernModelCatalog()
      if (!catalog.some(group => group.provider === provider && group.models.some(row => row.id === model))) {
        throw Error('模型不可用，请刷新模型目录')
      }
      const selection = { provider, model }
      await llm.resolveCallConfig(selection)
      await deps.selectStoryModel(sessionId, selection)
      deps.modelSelectionChanged()
      return { selection }
    },
    async getTavernModelCatalog() {
      return { modelCatalog: await deps.tavernModelCatalog() }
    },
    async updateTavernSettings(args) {
      const { checkSlotSelection, autoChoices, modelSelectionChanged, updateTavernSettings } = deps

        if(args?.patch?.modModelSelection) {
          const {modId,slotId,selection}=args.patch.modModelSelection
          await checkSlotSelection({modId,slotId,selection})
        }
        const settings = await updateTavernSettings(args && args.patch)
        if(args?.patch?.modModelSelection)modelSelectionChanged()
        if (!settings.candidateAutoGenerate) autoChoices.cancelAll()
        if (args?.patch && Object.hasOwn(args.patch, 'antigravityDisableCompaction')) {
          deps.syncAntigravityConfig?.(settings)
          deps.notifyAntigravityConfigChanged?.()
        }
        return {
          settings,
          antigravityDiagnostics: antigravityDiagnostics(settings),
        }

    },
    async saveModelPreset(args) {
      const models = normalizeModelPresetModels(args?.models)
      await checkPresetModels(models, true)
      const id = args?.id === undefined ? {} : { id: str(args.id) }
      return { settings: await updateTavernSettings({ modelPreset: { action: 'save', ...id, name: args?.name, models } }) }
    },
    async deleteModelPreset(args) {
      return { settings: await updateTavernSettings({ modelPreset: { action: 'delete', id: str(args?.id) } }) }
    },
    // Applying is the only moment a preset matters: its uses go into the open game's own models and into
    // the defaults new games copy. Other games keep theirs (conversation-models.js). `sessionId` is whatever
    // the window shows behind 设置; only a play game takes the models, and `game` names it (null: defaults only).
    async applyModelPreset(args) {
      const preset = findModelPreset(await readTavernSettings(), str(args?.id))
      await checkPresetModels(preset.models, false)
      const sessionId = str(args?.sessionId)
      const chat = sessionId === '' ? null : await chatForSession(sessionId)
      const game = chat && groupOfMode(chat.mode) === 'play' ? { name: str(chat.cardName) || str(chat.title) } : null
      if (game) {
        let foreground = null
        await updateChat(chat.id, current => {
          const applied = applyModelPresetToConversation(current, preset)
          foreground = applied.foreground
          return applied.chat
        }, { source: 'settings.apply-model-preset' })
        if (foreground) await deps.selectStoryModel(sessionId, foreground)
      }
      const settings = await updateTavernSettings({ applyModelPreset: preset.id })
      deps.modelSelectionChanged()
      return { settings, game }
    },
    async applyAntigravityConfig(args) {
      const settings = await deps.readTavernSettings()
      deps.applyAntigravityRecommendedConfig?.(settings, args)
      deps.notifyAntigravityConfigChanged?.()
      return {
        settings,
        antigravityDiagnostics: antigravityDiagnostics(settings),
      }
    },
    async getSystemPrompts(args) {
      return { systemPrompts: presentSystemPrompts(await readTavernSettings()) }
    },
    async updateSystemPrompt(args) {
      const name = str(args && args.name)
      if (!SYSTEM_PROMPT_NAMES.includes(name)) throw new Error('未知系统提示词: ' + name)
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ systemPrompt: { name, text: args && args.text } })) }
    },
    async resetSystemPrompts(args) {
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ resetSystemPrompts: SYSTEM_PROMPT_NAMES })) }
    },
    async getCardPersonas(args) {
      return { cardPersonas: (await readTavernSettings()).cardPersonas }
    },
    async manageCardPersona(args) {
      const action = str(args && args.action)
      if (!['select', 'create', 'duplicate', 'rename', 'delete', 'save', 'restore'].includes(action)) throw new Error('未知的性格操作')
      return { cardPersonas: (await updateTavernSettings({ cardPersona: { action, id: args.id, name: args.name, text: args.text } })).cardPersonas }
    },
    async manageSystemPromptSet(args) {
      const action = str(args && args.action)
      if (!['create', 'duplicate', 'select', 'rename', 'delete'].includes(action)) throw new Error('未知的系统提示词方案操作')
      return { systemPrompts: presentSystemPrompts(await updateTavernSettings({ promptSet: { action, id: args.id, name: args.name } })) }
    },
    // Prices come from a plugin (tavern.pricingProvider); Tavern itself keeps no price tables.
    async getSessionBilling({ sessionId }) {
      const chat = await chatHeaderForSession(sessionId)
      if (!chat) return null
      const [provider] = deps.pluginApi.pricingProviders()
      return deps.modelRequestLog.sessionBilling(chat.id, sessionId, selection => provider?.quote(selection))
    },
    async getModelPricing(args) {
      const { modelSelection, pluginApi } = deps
      const [provider] = pluginApi.pricingProviders()
      if (!provider) return { available: false, reason: '没有插件提供模型价格' }
      return await provider.quote(modelSelection(args && args.sessionId))
    },
    async saveConversationSettingsAsDefaultTemplate(args) {
      const sessionId = str(args?.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      const currentSettings = await readTavernSettings()
      const warnings = []
      const tasks = normalizeConfiguredBackgroundTasks(chat.backgroundTasks)
      const backgroundModel = normalizeBackgroundModel(chat.backgroundModelSelection)
      let includeBackgroundModel = true
      if (backgroundModel !== null && typeof llm?.resolveCallConfig === 'function') {
        try { await llm.resolveCallConfig(backgroundModel) } catch {
          includeBackgroundModel = false
          warnings.push('本局后台模型当前不可用，未更新默认后台模型')
        }
      }
      const disabledForegroundTools = normalizeDisabledForegroundTools(chat.disabledForegroundTools)
      const disabledWritingSkills = (Array.isArray(chat.disabledWritingSkills) ? chat.disabledWritingSkills : [])
        .map(canonicalTavernSkillName)
        .filter(name => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
      const defaultPluginGameSettings = { ...(currentSettings.defaultPluginGameSettings || {}) }
      const gamePlugins = await deps.pluginApi?.gamePlugins?.(sessionId).catch(() => null)
      for (const entry of gamePlugins?.settings || []) {
        if (!entry.card && entry.plugin && entry.values) defaultPluginGameSettings[entry.plugin] = { ...entry.values }
      }
      const presetPath = str(chat.runtimePresetSnapshot?.presetPath || chat.runtimePresetPath)
      if (deps.presetLibrary) {
        if (presetPath === '') {
          await deps.presetLibrary.select('')
        } else {
          const preset = await deps.presetLibrary.read(presetPath).catch(() => undefined)
          if (preset && preset.valid === true && preset.recognized === true) await deps.presetLibrary.select(presetPath)
          else warnings.push('本局预设源文件不可用，未更新默认预设')
        }
      }
      const patch = {
        defaultPlaySettings: {
          backgroundTasks: { foregroundCandidates: tasks.foregroundCandidates === true, preset: tasks.preset === true },
          candidateTabs: conversationUsesExpandedCandidates(chat, currentSettings.candidateTabs),
          webSearchEnabled: chat.webSearchEnabled === true
        },
        storyOutputToolCall: conversationUsesStoryOutputToolCall(chat, currentSettings.storyOutputToolCall),
        defaultDisabledForegroundTools: disabledForegroundTools,
        defaultDisabledWritingSkills: disabledWritingSkills,
        defaultPluginGameSettings,
        ...(includeBackgroundModel ? { defaultBackgroundModel: backgroundModel } : {})
      }
      const settings = await updateTavernSettings(patch)
      return { saved: true, warnings, settings }
    },
    async restoreConversationSettingsFromDefaultTemplate(args) {
      const sessionId = str(args?.sessionId)
      const chat = await chatForSession(sessionId)
      if (!chat || groupOfMode(chat.mode) !== 'play') throw new Error('请先打开游玩会话')
      if ((await sessionActivity?.(sessionId))?.busy || agentRegistry?.get(sessionId)?.phase?.kind === 'running') {
        throw new Error('请等待当前生成和后台任务完成后再恢复默认模板')
      }
      const settings = await readTavernSettings()
      const defaults = settings.defaultPlaySettings
      const warnings = []
      let presetSnapshot = null
      if (deps.presetLibrary && deps.runtimePresets) {
        const presetCatalog = await deps.presetLibrary.catalog()
        const defaultPresetPath = str(presetCatalog?.activePresetPath)
        if (defaultPresetPath !== '') {
          try { presetSnapshot = await deps.runtimePresets.fullSnapshot(defaultPresetPath) } catch {
            presetSnapshot = null
            warnings.push('默认预设不可用，已切换为不使用酒馆预设')
          }
        }
      }
      await updateChat(chat.id, current => {
        if ((current.messages || []).length !== (chat.messages || []).length) throw new Error('当前游戏已变化，请刷新后重试')
        current.runtimePresetSnapshot = presetSnapshot
        current.runtimePresetPath = str(presetSnapshot?.presetPath)
        current.backgroundConfigVersion = 1
        current.conversationFeaturesVersion = 1
        current.backgroundModelSelection = normalizeBackgroundModel(settings.defaultBackgroundModel)
        current.backgroundTasks = normalizeConfiguredBackgroundTasks(defaults.backgroundTasks)
        current.candidateTabs = defaults.candidateTabs
        current.webSearchEnabled = defaults.webSearchEnabled === true
        delete current.storyOutputToolCall
        current.disabledForegroundTools = normalizeDisabledForegroundTools(settings.defaultDisabledForegroundTools)
        current.disabledWritingSkills = [...(settings.defaultDisabledWritingSkills || [])]
        return current
      }, { source: 'settings.restore-default-template' })
      deps.invalidateTavernSkills?.()
      await deps.pluginApi?.resetGamePluginSettings?.(sessionId, settings.defaultPluginGameSettings || {})
      return { restored: true, warnings }
    },
    async getNarrativeDamperSettings(args) {
      return damperSettingsOf().read({catalog:args?.catalog === true,usage:args?.usage === true})
    },
    async updateNarrativeDamperSettings(args) {
      return damperSettingsOf().update(args?.patch)
    },
    async setNarrativeDamperKey(args) {
      return damperSettingsOf().setKey({ provider: args?.provider, value: args?.value })
    },
    async testNarrativeDamperConnection(args = {}) {
      return damperSettingsOf().test(args?.config)
    },
    async resolveVertexConfig(args = {}) {
      const baseUrl = typeof args?.baseUrl === 'string' ? args.baseUrl.trim() : ''
      const location = vertexLocationFromBaseUrl(baseUrl)
      let project = vertexProjectFromBaseUrl(baseUrl)
      if (!project) {
        const env = deps.vertexEnv || process.env
        for (const value of [env.GOOGLE_CLOUD_PROJECT, env.GCLOUD_PROJECT]) {
          const parsed = normalizeVertexProject(value)
          if (parsed) { project = parsed; break }
        }
      }
      if (!project) {
        const keyRef = typeof args?.keyRef === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(args.keyRef)
          ? args.keyRef
          : 'GOOGLE_VERTEX_API_KEY'
        let apiKey = typeof args?.apiKey === 'string' ? args.apiKey.trim() : ''
        if (!apiKey && typeof deps.resolveCredentialValue === 'function') {
          try {
            const resolved = await deps.resolveCredentialValue(keyRef)
            if (typeof resolved === 'string' && resolved.trim()) apiKey = resolved.trim()
          } catch {}
        }
        if (!apiKey) {
          const env = deps.vertexEnv || process.env
          for (const name of [keyRef, 'GOOGLE_VERTEX_API_KEY', 'GOOGLE_CLOUD_API_KEY', 'GOOGLE_API_KEY']) {
            const value = typeof env[name] === 'string' ? env[name].trim() : ''
            if (value) { apiKey = value; break }
          }
        }
        if (apiKey) {
          const discover = deps.discoverVertexProject || discoverVertexProject
          project = await discover({ apiKey })
        }
      }
      return { project: project || null, location: location || null }
    },
    async listNanoGptModelProviders(args = {}) {
      const modelId = typeof args?.modelId === 'string' ? args.modelId.trim() : ''
      if (!modelId || modelId.length > 240) throw new Error('模型标识无效')
      const origin = typeof deps.nanoGptApiOrigin === 'string' && deps.nanoGptApiOrigin.trim()
        ? deps.nanoGptApiOrigin.trim().replace(/\/+$/, '')
        : 'https://nano-gpt.com'
      const url = `${origin}/api/models/${encodeURIComponent(modelId)}/providers`
      const fetchFn = deps.fetchImpl || globalThis.fetch
      if (typeof fetchFn !== 'function') throw new Error('当前运行环境不支持网络请求')
      const timeoutMs = Number.isFinite(deps.nanoGptTimeoutMs) && deps.nanoGptTimeoutMs > 0 ? deps.nanoGptTimeoutMs : 10000
      let response
      try {
        response = await fetchFn(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          throw new Error('拉取 NanoGPT 上游提供商列表超时，请稍后重试')
        }
        throw new Error(`拉取 NanoGPT 上游提供商列表失败：${error?.message || error}`)
      }
      if (!response.ok) {
        if (response.status === 404) throw new Error(`NanoGPT 未找到模型「${modelId}」的上游提供商列表`)
        throw new Error(`拉取 NanoGPT 上游提供商列表失败（HTTP ${response.status}）`)
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error('NanoGPT 返回了无法解析的上游提供商数据')
      }
      return parseNanoGptProvidersResponse(payload)
    },
  }
  handlers.getConversationBackgroundConfig = handlers.getConversationBackgroundModel
  handlers.setConversationBackgroundConfig = handlers.setConversationBackgroundModel
  return handlers
}
