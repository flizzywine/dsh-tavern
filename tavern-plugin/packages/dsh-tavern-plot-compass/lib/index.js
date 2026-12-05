import { readFileSync } from 'node:fs'
import {
  PLOT_COMPASS_DEFAULT_MAX_ROUTES,
  normalizePlotCompassAttachPreset,
  normalizePlotCompassMaxRoutes,
  normalizePlotCompassStrength,
  plotCompassBodyText,
  plotCompassCandidateText,
  plotCompassCompactionNote,
  plotCompassSettlementNote,
  plotCompassWorldbookScanText,
  readPlotCompass
} from './plot-compass.js'
import { normalizeNovelBlueprints } from './novel-reference.js'
import {
  PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC,
  createPlotCompassService,
  extractSectionsFallback,
  historyToMessages,
  latestTurnFromHistory,
  normalizeGameRecord,
  normalizePlotCompassIdleTimeoutSec,
  normalizePlotCompassModel
} from './plot-compass-service.js'

export const name = 'dsh-tavern-plot-compass'
export const inject = ['tavern']
export const PLUGIN_VERSION = '1.0.0'

const DEFAULT_PROMPT_URL = new URL('../prompts/plot-compass.md', import.meta.url)

function loadDefaultPrompt() {
  try {
    return readFileSync(DEFAULT_PROMPT_URL, 'utf8')
  } catch {
    return '<plot_compass_planner>\nYou are the Plot Compass & Narrative Architect. Call `plot_compass_submit` with shortTerm, midTerm, and longTerm routes.\n</plot_compass_planner>'
  }
}

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function normalizeGlobalDefaults(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const interval = Number.isSafeInteger(Number(src.autoUpdateInterval))
    ? Math.max(0, Math.min(100, Number(src.autoUpdateInterval)))
    : 0
  const maxRoutes = normalizePlotCompassMaxRoutes(src.maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES
  return {
    version: 1,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : false,
    strength: normalizePlotCompassStrength(src.strength),
    autoUpdateInterval: interval,
    maxRoutes,
    attachPreset: normalizePlotCompassAttachPreset(src.attachPreset) || 'off',
    modelSelection: normalizePlotCompassModel(src.modelSelection) || 'background',
    idleTimeoutSec: normalizePlotCompassIdleTimeoutSec(src.idleTimeoutSec) || PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC,
    novelBlueprints: normalizeNovelBlueprints(src.novelBlueprints)
  }
}

export function apply(ctx, options = {}) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern !== 'object') return

  // Cordis 把 apply 的返回值当 effect 处理：只能是清理函数或空值。顺手把各家注册返回的
  // disposer 收起来，插件被停用/重载时一起撤掉，而不是留一堆指向已卸载插件的处理函数。
  const disposers = []
  const keep = value => {
    if (typeof value === 'function') disposers.push(value)
    return value
  }

  let runtimeLlm = options?.llm || null
  if (!runtimeLlm && typeof ctx?.inject === 'function') {
    try {
      ctx.inject(['llm'], scoped => {
        runtimeLlm = scoped?.llm || null
        return () => { runtimeLlm = null }
      })
    } catch {}
  }

  const plannerPrompt = typeof options?.prompt === 'string' ? options.prompt : loadDefaultPrompt()
  const gameLocks = new Map()
  const gameCache = new Map()
  const knownGameIds = new Set()
  const publishSeqByGame = new Map()
  const publishLockByGame = new Map()
  let globalCache = null
  let globalReadInflight = null
  let globalWriteLock = Promise.resolve()
  let hasExplicitGlobalModel = false

  function serializeGame(gameId, work) {
    const id = str(gameId)
    const run = (gameLocks.get(id) || Promise.resolve()).then(work, work)
    gameLocks.set(id, run.catch(() => {}))
    return run
  }

  function serializeGlobal(work) {
    const run = globalWriteLock.then(work, work)
    globalWriteLock = run.catch(() => {})
    return run
  }

  async function readDefaults() {
    if (globalCache) return globalCache
    if (globalReadInflight) return globalReadInflight
    globalReadInflight = (async () => {
      let raw = null
      let readable = false
      try {
        if (typeof tavern.readPluginData === 'function') {
          raw = await tavern.readPluginData()
          readable = true
        } else {
          readable = true
        }
      } catch {
        raw = null
        readable = false
      }
      const payload = raw && typeof raw === 'object' && raw.data !== undefined ? raw.data : raw
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && normalizePlotCompassModel(payload.modelSelection)) {
        hasExplicitGlobalModel = true
      }
      const normalized = normalizeGlobalDefaults(payload)
      if (readable) globalCache = normalized
      return normalized
    })().finally(() => {
      globalReadInflight = null
    })
    return globalReadInflight
  }

  function broadcastAllKnown(exceptId = '') {
    const skip = str(exceptId)
    for (const gid of knownGameIds) {
      if (gid && gid !== skip) void publishCompassState(gid)
    }
  }

  async function updateDefaults(updater, { broadcastExcept = '', broadcastAll = false } = {}) {
    let modelChanged = false
    const next = await serializeGlobal(async () => {
      const prev = await readDefaults()
      const patch = typeof updater === 'function' ? await updater(structuredClone(prev)) : updater
      if (!patch || typeof patch !== 'object') return prev
      if (patch.modelSelection !== undefined && normalizePlotCompassModel(patch.modelSelection)) {
        hasExplicitGlobalModel = true
        modelChanged = true
      }
      if (patch.idleTimeoutSec !== undefined && normalizePlotCompassIdleTimeoutSec(patch.idleTimeoutSec)) {
        modelChanged = true
      }
      const updated = normalizeGlobalDefaults({ ...prev, ...patch })
      globalCache = updated
      try {
        if (typeof tavern.savePluginData === 'function') await tavern.savePluginData({ data: updated })
      } catch {}
      return updated
    })
    if (modelChanged || broadcastAll) {
      broadcastAllKnown(broadcastExcept)
    }
    return next
  }

  async function saveDefaults(patch = {}, { broadcastExcept = '' } = {}) {
    return await updateDefaults(patch, { broadcastExcept })
  }

  async function saveGlobalModel(model, gameId) {
    const id = str(gameId)
    if (id) knownGameIds.add(id)
    const saved = await saveDefaults({ modelSelection: model })
    return saved.modelSelection
  }

  async function saveGlobalIdleTimeoutSec(idleTimeoutSec, gameId) {
    const id = str(gameId)
    if (id) knownGameIds.add(id)
    const saved = await saveDefaults({ idleTimeoutSec })
    return saved.idleTimeoutSec
  }

  const blueprintStore = {
    async list() {
      return structuredClone((await readDefaults()).novelBlueprints || [])
    },
    async get(blueprintId) {
      const id = str(blueprintId).trim()
      if (!id) return null
      const list = (await readDefaults()).novelBlueprints || []
      const found = list.find(item => item.id === id)
      return found ? structuredClone(found) : null
    },
    async upsert(blueprint) {
      let savedBlueprint = blueprint
      const saved = await updateDefaults(prev => {
        const list = normalizeNovelBlueprints([
          blueprint,
          ...(prev.novelBlueprints || []).filter(item => item.id !== blueprint.id)
        ])
        savedBlueprint = list.find(item => item.id === blueprint.id) || blueprint
        return { novelBlueprints: list }
      })
      return structuredClone(saved.novelBlueprints.find(item => item.id === blueprint.id) || savedBlueprint)
    },
    async remove(blueprintId) {
      const id = str(blueprintId).trim()
      if (!id) return false
      let removed = false
      await updateDefaults(prev => {
        const nextList = (prev.novelBlueprints || []).filter(item => {
          if (item.id === id) {
            removed = true
            return false
          }
          return true
        })
        return removed ? { novelBlueprints: nextList } : null
      })
      return removed
    }
  }

  async function readGameView(gameId) {
    const id = str(gameId)
    if (!id) return normalizeGameRecord(null, await readDefaults())
    knownGameIds.add(id)
    if (gameCache.has(id)) return gameCache.get(id)
    const defaults = await readDefaults()
    let raw = null
    try {
      if (typeof tavern.readGameData === 'function') raw = await tavern.readGameData({ gameId: id })
    } catch {
      raw = null
    }
    const payload = raw && typeof raw === 'object' && raw.data !== undefined ? raw.data : raw
    const legacyModel = !hasExplicitGlobalModel && payload && typeof payload === 'object' && !Array.isArray(payload)
      ? normalizePlotCompassModel(payload.modelSelection)
      : null
    const record = normalizeGameRecord(payload, defaults)
    gameCache.set(id, record)
    if (legacyModel && legacyModel !== 'background') {
      await saveDefaults({ modelSelection: legacyModel }, { broadcastExcept: id })
    }
    return record
  }

  async function readGame(gameId) {
    return structuredClone(await readGameView(gameId))
  }

  async function updateGame(gameId, mutator) {
    const id = str(gameId)
    return serializeGame(id, async () => {
      const defaults = await readDefaults()
      gameCache.delete(id)
      const current = await readGame(id)
      const draft = structuredClone(current)
      const mutated = await mutator(draft)
      if (mutated === undefined) return current
      const next = normalizeGameRecord(mutated, defaults)
      if (typeof tavern.saveGameData === 'function') {
        await tavern.saveGameData({ gameId: id, data: next })
      }
      gameCache.set(id, next)
      if (next.enabled !== current.enabled || next.compass.autoUpdateInterval !== current.compass.autoUpdateInterval || next.compass.maxRoutes !== current.compass.maxRoutes) {
        try { await tavern.notifyGameSettings?.({ gameId: id }) } catch {}
      }
      return structuredClone(next)
    })
  }

  async function latestTurnOf(gameId) {
    try {
      const state = await tavern.getTurnState?.({ gameId })
      return Math.max(0, Number(state?.turn) || 0)
    } catch {
      return 0
    }
  }

  async function publishChatStream(gameId, stream) {
    const id = str(gameId)
    if (!id || typeof tavern.publishState !== 'function') return
    try {
      await tavern.publishState({
        gameId: id,
        name: 'chat-stream',
        data: stream && typeof stream === 'object' ? stream : null
      })
    } catch {}
  }

  async function publishCompassState(gameId) {
    const id = str(gameId)
    if (!id || typeof tavern.publishState !== 'function') return
    const seq = (publishSeqByGame.get(id) || 0) + 1
    publishSeqByGame.set(id, seq)
    const run = (publishLockByGame.get(id) || Promise.resolve()).then(async () => {
      if (publishSeqByGame.get(id) !== seq) return
      const [record, turn] = await Promise.all([readGame(id), latestTurnOf(id)])
      if (publishSeqByGame.get(id) !== seq) return
      const defaults = await readDefaults()
      if (publishSeqByGame.get(id) !== seq) return
      const fullData = service.viewState(record, id, turn, defaults.modelSelection, {
        novelBlueprints: defaults.novelBlueprints,
        idleTimeoutSec: defaults.idleTimeoutSec
      })
      try {
        await tavern.publishState({
          gameId: id,
          name: 'compass',
          data: fullData
        })
      } catch (error) {
        // 状态载荷过大（例如参考小说骨架较多）时，回退发送不含骨架详情的精简状态，确保失败原因与任务态必达前端。
        try { console.warn('dsh-tavern-plot-compass: 推送状态失败，尝试精简回退:', str(error?.message || error)) } catch {}
        try {
          if (publishSeqByGame.get(id) !== seq) return
          const compactData = {
            enabled: fullData.enabled,
            modelSelection: fullData.modelSelection,
            idleTimeoutSec: fullData.idleTimeoutSec,
            plotCompassTask: fullData.plotCompassTask,
            debugLogs: Array.isArray(fullData.debugLogs) ? fullData.debugLogs.slice(0, 2) : [],
            novelBlueprintTask: fullData.novelBlueprintTask,
            latestAssistantTurn: fullData.latestAssistantTurn,
            scriptLibraryAvailable: fullData.scriptLibraryAvailable
          }
          await tavern.publishState({
            gameId: id,
            name: 'compass',
            data: compactData
          })
        } catch (fallbackError) {
          try { console.warn('dsh-tavern-plot-compass: 精简状态推送仍失败:', str(fallbackError?.message || fallbackError)) } catch {}
        }
      }
    }).catch(error => {
      try { console.warn('dsh-tavern-plot-compass: 状态广播异常:', str(error?.message || error)) } catch {}
    })
    publishLockByGame.set(id, run)
    return run
  }

  const hasScriptRead = typeof tavern.listScriptSources === 'function'
    && typeof tavern.getScriptSourceInfo === 'function'
    && typeof tavern.readScriptRange === 'function'

  const scriptLibrary = {
    available: hasScriptRead,
    listSources: async () => hasScriptRead ? await tavern.listScriptSources() : [],
    getInfo: async path => hasScriptRead ? await tavern.getScriptSourceInfo({ path }) : null,
    readRange: async ({ path, start = 0, count = 8 } = {}) =>
      hasScriptRead ? await tavern.readScriptRange({ path, start, count }) : null,
    search: async ({ path, query = '', limit = 6, selection = 'candidates' } = {}) =>
      typeof tavern.searchScriptSource === 'function'
        ? await tavern.searchScriptSource({ path, query, limit, selection })
        : null
  }

  async function resolveModel(gameId, record) {
    const defaults = await readDefaults()
    const spec = normalizePlotCompassModel(defaults?.modelSelection)
      || normalizePlotCompassModel(record?.modelSelection)
      || 'background'
    if (typeof spec === 'object') return spec
    if (spec === 'foreground' && typeof tavern.foregroundModel === 'function') {
      try {
        const fg = await tavern.foregroundModel({ gameId })
        if (fg?.provider && fg?.model) return fg
      } catch {}
    }
    if (typeof tavern.backgroundModel === 'function') {
      try {
        const bg = await tavern.backgroundModel({ gameId })
        if (bg?.provider && bg?.model) return bg
      } catch {}
    }
    return null
  }

  const contextReader = {
    latestTurn: latestTurnOf,
    async recentMessages(gameId, count = 6) {
      const turn = await latestTurnOf(gameId)
      if (turn <= 0) return []
      const from = Math.max(1, turn - Math.max(1, count) + 1)
      const [turns, turnSnap] = await Promise.all([
        tavern.getHistory?.({ gameId, from, to: turn }).catch(() => []) ?? [],
        tavern.getTurn?.({ gameId, turn }).catch(() => null) ?? null
      ])
      return historyToMessages(turns, turnSnap)
    },
    async load(gameId) {
      const turn = await latestTurnOf(gameId)
      const from = Math.max(1, turn - 7)
      const [card, playerName, turns, turnSnap, reqContext, cardContext, playMaterial] = await Promise.all([
        tavern.getCard?.({ gameId }).catch(() => null),
        tavern.getPlayerName?.({ gameId }).catch(() => '你'),
        turn > 0 ? tavern.getHistory?.({ gameId, from, to: turn }).catch(() => []) : [],
        turn > 0 ? tavern.getTurn?.({ gameId, turn }).catch(() => null) : null,
        turn > 0 ? tavern.getRequestContext?.({ gameId, turn }).catch(() => null) : null,
        turn > 0 ? tavern.getCardContext?.({ gameId, turn }).catch(() => null) : null,
        typeof tavern.getPlayMaterial === 'function' ? tavern.getPlayMaterial({ gameId }).catch(() => null) : null
      ])
      const messages = historyToMessages(turns, turnSnap)
      const fallbackSections = extractSectionsFallback(reqContext)
      const loreList = Array.isArray(cardContext?.lore) ? cardContext.lore : []
      const worldbookEntries = Array.isArray(playMaterial?.worldbookEntries)
        ? playMaterial.worldbookEntries
        : loreList.map(entry => ({
            title: entry.title,
            keys: entry.keys || [],
            constant: entry.constant === true,
            content: entry.content
          }))
      const constantWorldbookText = typeof playMaterial?.constantWorldbookText === 'string'
        ? playMaterial.constantWorldbookText
        : loreList.filter(entry => entry?.constant === true).map(entry => `[${entry.title || '设定'}]\n${entry.content}`).join('\n\n')
      const posture = typeof playMaterial?.posture === 'string' ? playMaterial.posture : fallbackSections.posture
      const guides = Array.isArray(playMaterial?.guides) ? playMaterial.guides : fallbackSections.guides
      const scriptWindow = playMaterial?.scriptWindow || (fallbackSections.scriptText
        ? { cursor: 0, total: 1, chunks: [{ id: 'current', text: fallbackSections.scriptText }] }
        : null)

      return {
        card: card || { name: '角色' },
        playerName: str(playerName).trim() || '你',
        messages,
        variables: turnSnap?.variables || null,
        posture,
        ledger: playMaterial?.ledger || null,
        guides,
        worldbookEntries,
        constantWorldbookText,
        activatedWorldbookTitles: Array.isArray(playMaterial?.activatedWorldbookTitles) ? playMaterial.activatedWorldbookTitles : [],
        scriptWindow,
        basedOnTurn: latestTurnFromHistory(turns, { turn })
      }
    }
  }

  async function runAgent({ gameId, selection, preset, idleTimeoutMs, temperature, signal, system, prompt, tools, maxToolCalls, stopToolsWhen, acceptWithoutText, onToolCall, onProgress }) {
    if (typeof tavern.runTask !== 'function') {
      throw new Error('当前宿主不支持插件后台任务 runTask')
    }
    const wrappedTools = (Array.isArray(tools) ? tools : []).map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      execute: async args => {
        if (typeof onToolCall === 'function') {
          return await onToolCall({ name: tool.name, arguments: args })
        }
        return JSON.stringify({ ok: true })
      }
    }))
    return await tavern.runTask({
      gameId,
      prompt,
      system,
      selection,
      ...(preset !== undefined ? { preset } : {}),
      ...(Number.isFinite(Number(idleTimeoutMs)) && Number(idleTimeoutMs) > 0 ? { idleTimeoutMs: Number(idleTimeoutMs) } : {}),
      temperature,
      maxToolCalls,
      stopToolsWhen,
      acceptWithoutText,
      tools: wrappedTools,
      signal,
      ...(typeof onProgress === 'function' ? { onProgress } : {})
    })
  }

  async function callModel({ gameId, selection, temperature = 0.1, maxTokens = 512, system, messages, signal }) {
    if (runtimeLlm && typeof runtimeLlm.prepareCall === 'function') {
      const cfg = { provider: selection.provider, model: selection.model }
      if (selection.reasoningEffort) cfg.reasoningEffort = selection.reasoningEffort
      if (typeof temperature === 'number' && selection.provider !== 'openai-codex') cfg.temperature = temperature
      if (typeof maxTokens === 'number') cfg.maxTokens = maxTokens
      const prepared = await runtimeLlm.prepareCall(cfg, signal)
      const formattedMessages = (Array.isArray(messages) ? messages : []).map(msg => ({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : msg.content
      }))
      const optionsObj = { ...prepared.config, system, messages: formattedMessages, ...(signal ? { signal } : {}) }
      let text = ''
      for await (const chunk of prepared.stream(optionsObj)) {
        signal?.throwIfAborted()
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          throw new Error(chunk.reason?.failure?.message || '模型调用失败')
        }
      }
      return text.trim()
    }
    if (runtimeLlm && typeof runtimeLlm.stream === 'function') {
      const formattedMessages = (Array.isArray(messages) ? messages : []).map(msg => ({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : msg.content
      }))
      const streamed = await runtimeLlm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
        system,
        temperature,
        maxTokens,
        messages: formattedMessages
      })
      if (typeof streamed === 'string') return streamed.trim()
      let out = ''
      if (streamed && typeof streamed[Symbol.asyncIterator] === 'function') {
        for await (const chunk of streamed) {
          signal?.throwIfAborted()
          if (typeof chunk === 'string') out += chunk
          else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
            throw new Error(chunk.reason?.failure?.message || '模型调用失败')
          } else if (chunk?.type === 'error') {
            throw new Error(str(chunk?.error?.message || chunk?.message || chunk?.error) || '模型调用失败')
          } else if (typeof chunk?.text === 'string') out += chunk.text
          else if (typeof chunk?.delta === 'string') out += chunk.delta
        }
      } else if (typeof streamed?.text === 'string') {
        out = streamed.text
      }
      return out.trim()
    }
    if (typeof tavern.runTask === 'function') {
      const userPrompt = (Array.isArray(messages) ? messages : []).map(m => str(m.content)).join('\n\n')
      const res = await tavern.runTask({ gameId, system, prompt: userPrompt, selection, temperature, signal })
      return str(res?.text).trim()
    }
    throw new Error('没有可用的语言模型服务')
  }

  const service = createPlotCompassService({
    store: {
      readGame,
      updateGame,
      readModel: async () => (await readDefaults()).modelSelection,
      saveModel: saveGlobalModel,
      readIdleTimeoutSec: async () => (await readDefaults()).idleTimeoutSec,
      saveIdleTimeoutSec: saveGlobalIdleTimeoutSec
    },
    contextReader,
    promptText: () => plannerPrompt,
    resolveModel,
    runAgent,
    callModel,
    blueprintStore,
    scriptLibrary,
    onGlobalChange: () => { broadcastAllKnown() },
    onStatus: gameId => { void publishCompassState(gameId) },
    onChatStream: (gameId, stream) => { void publishChatStream(gameId, stream) }
  })

  async function resolveBlueprintForCompass(compass) {
    const ref = compass?.novelRef
    if (!ref?.enabled || !ref?.blueprintId) return null
    const defaults = await readDefaults()
    const list = Array.isArray(defaults?.novelBlueprints) ? defaults.novelBlueprints : []
    return list.find(item => item && item.id === ref.blueprintId) || null
  }

  // ── 提示词与世界书扩展点 ──────────────────────────────────────────
  if (typeof tavern.turnSection === 'function') {
    let supportsLastPosition = false
    try {
      keep(tavern.turnSection({
        name: 'plot-compass-director',
        position: 'last',
        target: 'story',
        async text({ gameId } = {}) {
          if (!gameId) return ''
          const record = await readGameView(gameId)
          if (!record.enabled) return ''
          const compass = readPlotCompass(record.compass)
          if (compass.strength === 'soft') return ''
          const blueprint = await resolveBlueprintForCompass(compass)
          return plotCompassBodyText(compass, { blueprint })
        }
      }))
      supportsLastPosition = true
    } catch {
      supportsLastPosition = false
    }

    keep(tavern.turnSection({
      name: 'plot-compass',
      position: 'after',
      target: 'story',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        if (!record.enabled) return ''
        const compass = readPlotCompass(record.compass)
        if (supportsLastPosition && compass.strength !== 'soft') return ''
        const blueprint = await resolveBlueprintForCompass(compass)
        return plotCompassBodyText(compass, { blueprint })
      }
    }))
  }

  if (typeof tavern.settlementSection === 'function') {
    keep(tavern.settlementSection({
      name: 'plot-compass',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        if (!record.enabled) return ''
        return plotCompassSettlementNote(record)
      }
    }))
  }

  if (typeof tavern.candidateSection === 'function') {
    keep(tavern.candidateSection({
      name: 'plot-compass',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        if (!record.enabled) return ''
        const compass = readPlotCompass(record.compass)
        const blueprint = await resolveBlueprintForCompass(compass)
        return plotCompassCandidateText(compass, { blueprint })
      }
    }))
  }

  if (typeof tavern.compactionSection === 'function') {
    keep(tavern.compactionSection({
      name: 'plot-compass',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        if (!record.enabled) return ''
        return plotCompassCompactionNote(record)
      }
    }))
  }

  if (typeof tavern.worldbookScanText === 'function') {
    keep(tavern.worldbookScanText({
      name: 'plot-compass',
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        if (!record.enabled) return ''
        return plotCompassWorldbookScanText(record)
      }
    }))
  }

  // ── 回合结算、压缩与生命周期监听 ───────────────────────────────────
  if (typeof tavern.onTurnSettled === 'function') {
    keep(tavern.onTurnSettled(async ({ gameId, turn } = {}) => {
      if (!gameId) return
      await service.onTurnSettled({ gameId, turn })
    }))
  }

  if (typeof tavern.on === 'function') {
    try {
      keep(tavern.on('context-compacted', async ({ gameId } = {}) => {
        if (!gameId) return
        await service.autoEvolveAfterCompaction(gameId)
      }))
    } catch {}
  }

  if (typeof tavern.onTimelineChanged === 'function') {
    keep(tavern.onTimelineChanged(({ gameId } = {}) => {
      if (!gameId) return
      gameCache.delete(str(gameId))
      void publishCompassState(gameId)
    }))
  }

  if (typeof tavern.onGameRemoved === 'function') {
    keep(tavern.onGameRemoved(({ gameId } = {}) => {
      if (!gameId) return
      const id = str(gameId)
      service.clearMemory(id)
      gameCache.delete(id)
      gameLocks.delete(id)
      knownGameIds.delete(id)
      publishSeqByGame.delete(id)
      publishLockByGame.delete(id)
    }))
  }

  // ── 浏览器侧 RPC 处理 ─────────────────────────────────────────────
  function handle(rpcName, fn) {
    if (typeof tavern.handle === 'function') keep(tavern.handle(rpcName, fn))
  }

  handle('plot-compass:state', async ({ gameId } = {}) => {
    if (!gameId) return { ok: false, error: '缺少 gameId' }
    const [record, turn] = await Promise.all([readGame(gameId), latestTurnOf(gameId)])
    const defaults = await readDefaults()
    return {
      ok: true,
      ...service.viewState(record, gameId, turn, defaults.modelSelection, {
        novelBlueprints: defaults.novelBlueprints,
        idleTimeoutSec: defaults.idleTimeoutSec
      })
    }
  })

  handle('plot-compass:set-enabled', async ({ gameId, enabled } = {}) => {
    const result = await service.setEnabled({ gameId, enabled })
    return { ok: true, ...result }
  })

  handle('plot-compass:set-model', async ({ gameId, model } = {}) => {
    const result = await service.setModel({ gameId, model })
    return { ok: true, ...result }
  })

  handle('plot-compass:set-timeout', async ({ gameId, idleTimeoutSec } = {}) => {
    const result = await service.setIdleTimeout({ gameId, idleTimeoutSec })
    return { ok: true, ...result }
  })

  handle('plot-compass:debug-logs', async ({ gameId } = {}) => {
    if (!gameId) return { ok: false, error: '缺少 gameId' }
    const result = await service.getDebugLogs({ gameId })
    return { ok: true, ...result }
  })

  handle('plot-compass:clear-debug-logs', async ({ gameId } = {}) => {
    if (!gameId) return { ok: false, error: '缺少 gameId' }
    const result = await service.clearDebugLogs({ gameId })
    return { ok: true, ...result }
  })

  handle('plot-compass:generate', async ({ gameId, scope, guidance, wait, fresh } = {}) => {
    const result = await service.generate({ gameId, scope, guidance, wait: wait === true, fresh: fresh === true })
    return { ok: true, ...result }
  })

  handle('plot-compass:cancel', async ({ gameId } = {}) => {
    const result = await service.cancel({ gameId })
    return { ok: true, ...result }
  })

  handle('plot-compass:dismiss-error', async ({ gameId, kind } = {}) => {
    const result = await service.dismissError({ gameId, kind })
    return { ok: true, ...result }
  })

  handle('plot-compass:chat', async ({ gameId, message, focusedRoute, wait } = {}) => {
    const result = await service.chat({ gameId, message, focusedRoute: focusedRoute || null, wait: wait === true })
    return { ok: true, ...result }
  })

  handle('plot-compass:suggest-brainstorm', async ({ gameId, focusedRoute, force } = {}) => {
    const result = await service.predictBrainstormSuggestions({
      gameId,
      focusedRoute: focusedRoute || null,
      force: force === true
    })
    return { ok: true, ...result }
  })

  handle('plot-compass:clear-chat', async ({ gameId } = {}) => {
    const plotCompass = await service.clearChat({ gameId })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:pin', async ({ gameId, horizon, routeId, exact } = {}) => {
    const plotCompass = await service.pin({ gameId, horizon, routeId, exact: exact === true })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:toggle-step', async ({ gameId, horizon, routeId, stepIndex } = {}) => {
    const plotCompass = await service.toggleStep({ gameId, horizon, routeId, stepIndex })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:set-archetypes', async ({ gameId, archetypes } = {}) => {
    const plotCompass = await service.setArchetypes({ gameId, archetypes })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:set-goal', async ({ gameId, text, horizon, enabled } = {}) => {
    const plotCompass = await service.setGoal({ gameId, text, horizon, enabled })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:set-preferences', async ({ gameId, strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal } = {}) => {
    const plotCompass = await service.setPreferences({ gameId, strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:preset-catalog', async ({ gameId } = {}) => {
    if (typeof tavern.listPresets !== 'function') {
      return { ok: true, presets: [], gamePresetPath: '', gamePresetTitle: '' }
    }
    try {
      const cat = await tavern.listPresets({ gameId })
      return {
        ok: true,
        presets: Array.isArray(cat?.presets) ? cat.presets : [],
        gamePresetPath: str(cat?.gamePresetPath),
        gamePresetTitle: str(cat?.gamePresetTitle)
      }
    } catch {
      return { ok: true, presets: [], gamePresetPath: '', gamePresetTitle: '' }
    }
  })

  handle('plot-compass:list-script-sources', async () => {
    const res = await service.listScriptSources()
    return { ok: true, ...res }
  })

  handle('plot-compass:analyze-novel', async ({ gameId, sourceKind, sourcePath, title, text, startChunk, batchChunks, maxBatches, force, wait, bindToGame } = {}) => {
    const res = await service.analyzeNovel({
      gameId,
      sourceKind,
      sourcePath,
      title,
      text,
      startChunk,
      batchChunks,
      maxBatches,
      force: force === true,
      wait: wait === true,
      bindToGame: bindToGame === true
    })
    return { ok: true, ...res }
  })

  handle('plot-compass:continue-novel', async ({ gameId, blueprintId, batchChunks, maxBatches, wait } = {}) => {
    const res = await service.continueNovel({
      gameId,
      blueprintId,
      batchChunks,
      maxBatches,
      wait: wait === true
    })
    return { ok: true, ...res }
  })

  handle('plot-compass:cancel-novel', async () => {
    const res = await service.cancelNovel()
    return { ok: true, ...res }
  })

  handle('plot-compass:delete-novel', async ({ blueprintId } = {}) => {
    const res = await service.deleteNovel({ blueprintId })
    return { ok: true, ...res }
  })

  handle('plot-compass:set-novel-ref', async ({ gameId, enabled, blueprintId, mode, weight, cursorUnit, resetProgress } = {}) => {
    const plotCompass = await service.setNovelRef({
      gameId,
      enabled,
      blueprintId,
      mode,
      weight,
      cursorUnit,
      resetProgress: resetProgress === true
    })
    return { ok: true, plotCompass }
  })

  handle('plot-compass:set-defaults', async (patch = {}) => {
    const defaults = await saveDefaults(patch)
    return { ok: true, defaults }
  })

  handle('plot-compass:model-catalog', async () => {
    if (!runtimeLlm || typeof runtimeLlm.listProviders !== 'function' || typeof runtimeLlm.listModels !== 'function') {
      return { ok: true, modelCatalog: [] }
    }
    const providers = runtimeLlm.listProviders()
    const groups = await Promise.all(providers.map(async provider => {
      try {
        const models = await runtimeLlm.listModels(provider.id)
        return {
          provider: provider.id,
          providerName: provider.name || provider.id,
          models: (Array.isArray(models) ? models : [])
            .filter(m => !Array.isArray(m.inputModalities) || m.inputModalities.includes('text'))
            .map(m => ({ id: m.id, name: m.name || m.id }))
        }
      } catch {
        return { provider: provider.id, providerName: provider.name || provider.id, models: [] }
      }
    }))
    return { ok: true, modelCatalog: groups.filter(g => g.models.length > 0) }
  })

  handle('plot-compass:model-reasoning', async ({ provider, model } = {}) => {
    if (!provider || !model || !runtimeLlm) return { ok: true, reasoning: null }
    try {
      const info = typeof runtimeLlm.resolveModelInfo === 'function'
        ? await Promise.resolve(runtimeLlm.resolveModelInfo(provider, model))
        : null
      const efforts = Array.isArray(info?.reasoning?.efforts)
        ? info.reasoning.efforts
        : (Array.isArray(info?.reasoningEfforts)
          ? info.reasoningEfforts
          : (Array.isArray(info?.capabilities?.reasoningEfforts) ? info.capabilities.reasoningEfforts : []))
      return {
        ok: true,
        reasoning: efforts.length
          ? { efforts: efforts.map(e => typeof e === 'string' ? { id: e, name: e } : { id: e.id, name: e.name || e.id }) }
          : null
      }
    } catch {
      return { ok: true, reasoning: null }
    }
  })

  return () => {
    for (const dispose of disposers.splice(0)) {
      try { dispose() } catch {}
    }
  }
}

export default { name, inject, apply }
