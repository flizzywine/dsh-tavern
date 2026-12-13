import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  PLOT_COMPASS_DEFAULT_MAX_ROUTES,
  normalizePlotCompassAttachPreset,
  normalizePlotCompassGoalText,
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

const str = value => (typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value)))
const unwrapData = raw => (raw && typeof raw === 'object' && raw.data !== undefined ? raw.data : raw)
const isPlainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value))

function formatModelMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map(msg => ({
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    content: typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : msg.content
  }))
}

async function consumeLlmStream(stream, signal, { textDeltaOnly = false } = {}) {
  let out = ''
  for await (const chunk of stream) {
    signal?.throwIfAborted()
    if (!textDeltaOnly && typeof chunk === 'string') {
      out += chunk
    } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      throw new Error(chunk.reason?.failure?.message || '模型调用失败')
    } else if (!textDeltaOnly && chunk?.type === 'error') {
      throw new Error(str(chunk?.error?.message || chunk?.message || chunk?.error) || '模型调用失败')
    } else if (textDeltaOnly) {
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') out += chunk.text
    } else if (typeof chunk?.text === 'string') {
      out += chunk.text
    } else if (typeof chunk?.delta === 'string') {
      out += chunk.delta
    }
  }
  return out.trim()
}

function normalizeGlobalDefaults(raw) {
  const src = isPlainObject(raw) ? raw : {}
  const interval = Number.isSafeInteger(Number(src.autoUpdateInterval))
    ? Math.max(0, Math.min(100, Number(src.autoUpdateInterval)))
    : 0
  return {
    version: 1,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : false,
    strength: normalizePlotCompassStrength(src.strength),
    autoUpdateInterval: interval,
    maxRoutes: normalizePlotCompassMaxRoutes(src.maxRoutes) ?? PLOT_COMPASS_DEFAULT_MAX_ROUTES,
    attachPreset: normalizePlotCompassAttachPreset(src.attachPreset) || 'off',
    modelSelection: normalizePlotCompassModel(src.modelSelection) || 'background',
    idleTimeoutSec: normalizePlotCompassIdleTimeoutSec(src.idleTimeoutSec) || PLOT_COMPASS_DEFAULT_IDLE_TIMEOUT_SEC,
    novelBlueprints: normalizeNovelBlueprints(src.novelBlueprints)
  }
}

export function apply(ctx, options = {}) {
  const tavern = ctx?.tavern
  if (!tavern || typeof tavern !== 'object') return

  // 收集注册返回的 disposer，插件停用/重载时统一清理。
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
      let readable = true
      try {
        if (typeof tavern.readPluginData === 'function') raw = await tavern.readPluginData()
      } catch {
        raw = null
        readable = false
      }
      const payload = unwrapData(raw)
      if (isPlainObject(payload) && normalizePlotCompassModel(payload.modelSelection)) {
        hasExplicitGlobalModel = true
      }
      const normalized = normalizeGlobalDefaults(payload)
      if (readable) globalCache = normalized
      return normalized
    })().finally(() => { globalReadInflight = null })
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
    if (modelChanged || broadcastAll) broadcastAllKnown(broadcastExcept)
    return next
  }

  const saveDefaults = (patch = {}, opts = {}) => updateDefaults(patch, opts)

  async function saveGlobalSetting(key, value, gameId) {
    const id = str(gameId)
    if (id) knownGameIds.add(id)
    return (await saveDefaults({ [key]: value }))[key]
  }

  const blueprintStore = {
    list: async () => structuredClone((await readDefaults()).novelBlueprints || []),
    async get(blueprintId) {
      const id = str(blueprintId).trim()
      if (!id) return null
      const found = ((await readDefaults()).novelBlueprints || []).find(item => item.id === id)
      return found ? structuredClone(found) : null
    },
    async upsert(blueprint) {
      let savedBlueprint = blueprint
      const saved = await updateDefaults(prev => {
        const list = normalizeNovelBlueprints([blueprint, ...(prev.novelBlueprints || []).filter(item => item.id !== blueprint.id)])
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
        const nextList = (prev.novelBlueprints || []).filter(item => (item.id === id ? (removed = true, false) : true))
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
    } catch {}
    const payload = unwrapData(raw)
    const legacyModel = !hasExplicitGlobalModel && isPlainObject(payload) ? normalizePlotCompassModel(payload.modelSelection) : null
    const record = normalizeGameRecord(payload, defaults)
    gameCache.set(id, record)
    if (legacyModel && legacyModel !== 'background') {
      await saveDefaults({ modelSelection: legacyModel }, { broadcastExcept: id })
    }
    return record
  }

  const readGame = async gameId => structuredClone(await readGameView(gameId))

  async function updateGame(gameId, mutator) {
    const id = str(gameId)
    return serializeGame(id, async () => {
      const defaults = await readDefaults()
      gameCache.delete(id)
      const current = await readGame(id)
      const mutated = await mutator(structuredClone(current))
      if (mutated === undefined) return current
      const next = normalizeGameRecord(mutated, defaults)
      if (typeof tavern.saveGameData === 'function') await tavern.saveGameData({ gameId: id, data: next })
      gameCache.set(id, next)
      if (next.enabled !== current.enabled
        || next.compass.autoUpdateInterval !== current.compass.autoUpdateInterval
        || next.compass.maxRoutes !== current.compass.maxRoutes) {
        try { await tavern.notifyGameSettings?.({ gameId: id }) } catch {}
      }
      return structuredClone(next)
    })
  }

  async function latestTurnOf(gameId) {
    try { return Math.max(0, Number((await tavern.getTurnState?.({ gameId }))?.turn) || 0) } catch { return 0 }
  }

  async function publishChatStream(gameId, stream) {
    const id = str(gameId)
    if (!id || typeof tavern.publishState !== 'function') return
    try {
      await tavern.publishState({ gameId: id, name: 'chat-stream', data: stream && typeof stream === 'object' ? stream : null })
    } catch {}
  }

  async function buildStateSnapshot(gameId) {
    const [record, turn] = await Promise.all([readGame(gameId), latestTurnOf(gameId)])
    const defaults = await readDefaults()
    return service.viewState(record, gameId, turn, defaults.modelSelection, {
      novelBlueprints: defaults.novelBlueprints,
      idleTimeoutSec: defaults.idleTimeoutSec
    })
  }

  async function publishCompassState(gameId) {
    const id = str(gameId)
    if (!id || typeof tavern.publishState !== 'function') return
    const seq = (publishSeqByGame.get(id) || 0) + 1
    publishSeqByGame.set(id, seq)
    const run = (publishLockByGame.get(id) || Promise.resolve()).then(async () => {
      if (publishSeqByGame.get(id) !== seq) return
      const fullData = await buildStateSnapshot(id)
      if (publishSeqByGame.get(id) !== seq) return
      try {
        await tavern.publishState({ gameId: id, name: 'compass', data: fullData })
      } catch (error) {
        // 状态载荷过大时回退发送精简状态，确保失败原因与任务态必达前端。
        try { console.warn('dsh-tavern-plot-compass: 推送状态失败，尝试精简回退:', str(error?.message || error)) } catch {}
        try {
          if (publishSeqByGame.get(id) !== seq) return
          await tavern.publishState({
            gameId: id,
            name: 'compass',
            data: {
              enabled: fullData.enabled,
              modelSelection: fullData.modelSelection,
              idleTimeoutSec: fullData.idleTimeoutSec,
              plotCompassTask: fullData.plotCompassTask,
              debugLogs: Array.isArray(fullData.debugLogs) ? fullData.debugLogs.slice(0, 2) : [],
              novelBlueprintTask: fullData.novelBlueprintTask,
              latestAssistantTurn: fullData.latestAssistantTurn,
              scriptLibraryAvailable: fullData.scriptLibraryAvailable
            }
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
    listSources: async () => (hasScriptRead ? await tavern.listScriptSources() : []),
    getInfo: async path => (hasScriptRead ? await tavern.getScriptSourceInfo({ path }) : null),
    readRange: async ({ path, start = 0, count = 8 } = {}) =>
      (hasScriptRead ? await tavern.readScriptRange({ path, start, count }) : null),
    search: async ({ path, query = '', limit = 6, selection = 'candidates' } = {}) =>
      (typeof tavern.searchScriptSource === 'function'
        ? await tavern.searchScriptSource({ path, query, limit, selection })
        : null)
  }

  async function resolveModel(gameId, record) {
    const defaults = await readDefaults()
    const spec = normalizePlotCompassModel(defaults?.modelSelection)
      || normalizePlotCompassModel(record?.modelSelection)
      || 'background'
    if (typeof spec === 'object') return spec
    for (const fn of spec === 'foreground' ? [tavern.foregroundModel, tavern.backgroundModel] : [tavern.backgroundModel]) {
      if (typeof fn !== 'function') continue
      try {
        const picked = await fn.call(tavern, { gameId })
        if (picked?.provider && picked?.model) return picked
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
      const fallbackSections = extractSectionsFallback(reqContext)
      const loreList = Array.isArray(cardContext?.lore) ? cardContext.lore : []
      return {
        card: card || { name: '角色' },
        playerName: str(playerName).trim() || '你',
        messages: historyToMessages(turns, turnSnap),
        variables: turnSnap?.variables || null,
        posture: typeof playMaterial?.posture === 'string' ? playMaterial.posture : fallbackSections.posture,
        ledger: playMaterial?.ledger || null,
        guides: Array.isArray(playMaterial?.guides) ? playMaterial.guides : fallbackSections.guides,
        worldbookEntries: Array.isArray(playMaterial?.worldbookEntries)
          ? playMaterial.worldbookEntries
          : loreList.map(e => ({ title: e.title, keys: e.keys || [], constant: e.constant === true, content: e.content })),
        constantWorldbookText: typeof playMaterial?.constantWorldbookText === 'string'
          ? playMaterial.constantWorldbookText
          : loreList.filter(e => e?.constant === true).map(e => `[${e.title || '设定'}]\n${e.content}`).join('\n\n'),
        activatedWorldbookTitles: Array.isArray(playMaterial?.activatedWorldbookTitles) ? playMaterial.activatedWorldbookTitles : [],
        scriptWindow: playMaterial?.scriptWindow || (fallbackSections.scriptText
          ? { cursor: 0, total: 1, chunks: [{ id: 'current', text: fallbackSections.scriptText }] }
          : null),
        basedOnTurn: latestTurnFromHistory(turns, { turn })
      }
    }
  }

  async function runAgent({ gameId, selection, preset, idleTimeoutMs, temperature, signal, system, prompt, tools, maxToolCalls, stopToolsWhen, acceptWithoutText, onToolCall, onProgress }) {
    if (typeof tavern.runTask !== 'function') throw new Error('当前宿主不支持插件后台任务 runTask')
    const wrappedTools = (Array.isArray(tools) ? tools : []).map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      execute: async args => (typeof onToolCall === 'function'
        ? await onToolCall({ name: tool.name, arguments: args })
        : JSON.stringify({ ok: true }))
    }))
    return await tavern.runTask({
      gameId, prompt, system, selection, temperature, maxToolCalls, stopToolsWhen, acceptWithoutText,
      tools: wrappedTools, signal,
      ...(preset !== undefined ? { preset } : {}),
      ...(Number.isFinite(Number(idleTimeoutMs)) && Number(idleTimeoutMs) > 0 ? { idleTimeoutMs: Number(idleTimeoutMs) } : {}),
      ...(typeof onProgress === 'function' ? { onProgress } : {})
    })
  }

  async function callModel({ gameId, selection, preset, temperature = 0.1, maxTokens = 512, system, messages, signal }) {
    const rawGameId = str(gameId)
    const scopedSessionId = rawGameId ? `dsh-plot-compass:${rawGameId}` : `dsh-plot-compass:${randomUUID()}`
    // 开启附加预设时优先走 tavern.runTask，确保与推演/脑暴/拆书一致经过宿主三段预设构建与宏解析。
    if (preset !== undefined && typeof tavern.runTask === 'function') {
      const userPrompt = (Array.isArray(messages) ? messages : []).map(m => str(m.content)).join('\n\n')
      return str((await tavern.runTask({
        gameId, system, prompt: userPrompt, selection, temperature, signal, preset
      }))?.text).trim()
    }
    if (runtimeLlm && typeof runtimeLlm.prepareCall === 'function') {
      const cfg = {
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
        ...(typeof temperature === 'number' && selection.provider !== 'openai-codex' ? { temperature } : {}),
        ...(typeof maxTokens === 'number' ? { maxTokens } : {})
      }
      const prepared = await runtimeLlm.prepareCall(cfg, signal)
      const optionsObj = { ...prepared.config, sessionId: scopedSessionId, system, messages: formatModelMessages(messages), ...(signal ? { signal } : {}) }
      return await consumeLlmStream(prepared.stream(optionsObj), signal, { textDeltaOnly: true })
    }
    if (runtimeLlm && typeof runtimeLlm.stream === 'function') {
      const streamed = await runtimeLlm.stream({
        sessionId: scopedSessionId,
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
        system, temperature, maxTokens,
        ...(signal ? { signal } : {}),
        messages: formatModelMessages(messages)
      })
      if (typeof streamed === 'string') return streamed.trim()
      if (streamed && typeof streamed[Symbol.asyncIterator] === 'function') {
        return await consumeLlmStream(streamed, signal)
      }
      return str(streamed?.text).trim()
    }
    if (typeof tavern.runTask === 'function') {
      const userPrompt = (Array.isArray(messages) ? messages : []).map(m => str(m.content)).join('\n\n')
      return str((await tavern.runTask({
        gameId, system, prompt: userPrompt, selection, temperature, signal,
        ...(preset !== undefined ? { preset } : {})
      }))?.text).trim()
    }
    throw new Error('没有可用的语言模型服务')
  }

  const service = createPlotCompassService({
    store: {
      readGame,
      updateGame,
      readModel: async () => (await readDefaults()).modelSelection,
      saveModel: (model, gameId) => saveGlobalSetting('modelSelection', model, gameId),
      readIdleTimeoutSec: async () => (await readDefaults()).idleTimeoutSec,
      saveIdleTimeoutSec: (sec, gameId) => saveGlobalSetting('idleTimeoutSec', sec, gameId)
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
    const list = (await readDefaults())?.novelBlueprints
    return Array.isArray(list) ? (list.find(item => item && item.id === ref.blueprintId) || null) : null
  }

  // ── 提示词与世界书扩展点 ──────────────────────────────────────────
  function registerEnabledSection(registerFn, config, render) {
    if (typeof registerFn !== 'function') return false
    keep(registerFn.call(tavern, {
      ...config,
      async text({ gameId } = {}) {
        if (!gameId) return ''
        const record = await readGameView(gameId)
        return record.enabled ? await render(record) : ''
      }
    }))
    return true
  }

  if (typeof tavern.turnSection === 'function') {
    let supportsLastPosition = false
    try {
      supportsLastPosition = registerEnabledSection(
        tavern.turnSection,
        { name: 'plot-compass-director', position: 'last', target: 'story' },
        async record => {
          const compass = readPlotCompass(record.compass)
          if (compass.strength === 'soft') return ''
          return plotCompassBodyText(compass, { blueprint: await resolveBlueprintForCompass(compass) })
        }
      )
    } catch {
      supportsLastPosition = false
    }
    registerEnabledSection(
      tavern.turnSection,
      { name: 'plot-compass', position: 'after', target: 'story' },
      async record => {
        const compass = readPlotCompass(record.compass)
        if (supportsLastPosition && compass.strength !== 'soft') return ''
        return plotCompassBodyText(compass, { blueprint: await resolveBlueprintForCompass(compass) })
      }
    )
  }

  registerEnabledSection(tavern.settlementSection, { name: 'plot-compass' }, record => plotCompassSettlementNote(record))
  registerEnabledSection(tavern.candidateSection, { name: 'plot-compass' }, async record => {
    const compass = readPlotCompass(record.compass)
    return plotCompassCandidateText(compass, { blueprint: await resolveBlueprintForCompass(compass) })
  })
  registerEnabledSection(tavern.compactionSection, { name: 'plot-compass' }, record => plotCompassCompactionNote(record))
  registerEnabledSection(tavern.worldbookScanText, { name: 'plot-compass' }, record => plotCompassWorldbookScanText(record))

  // ── 回合结算、压缩与生命周期监听 ───────────────────────────────────
  if (typeof tavern.onTurnSettled === 'function') {
    keep(tavern.onTurnSettled(async ({ gameId, turn } = {}) => { if (gameId) await service.onTurnSettled({ gameId, turn }) }))
  }
  if (typeof tavern.on === 'function') {
    try {
      keep(tavern.on('context-compacted', async ({ gameId } = {}) => { if (gameId) await service.autoEvolveAfterCompaction(gameId) }))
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
  const handle = (rpcName, fn) => {
    if (typeof tavern.handle === 'function') keep(tavern.handle(rpcName, fn))
  }
  const handleSpread = (rpcName, fn) => handle(rpcName, async (args = {}) => ({ ok: true, ...(await fn(args)) }))
  const handleCompass = (rpcName, fn) => handle(rpcName, async (args = {}) => ({ ok: true, plotCompass: await fn(args) }))
  const handleWithGameId = (rpcName, fn) => handle(rpcName, async (args = {}) => (
    args.gameId ? { ok: true, ...(await fn(args)) } : { ok: false, error: '缺少 gameId' }
  ))

  handleWithGameId('plot-compass:state', ({ gameId }) => buildStateSnapshot(gameId))
  handleSpread('plot-compass:set-enabled', ({ gameId, enabled }) => service.setEnabled({ gameId, enabled }))
  handleSpread('plot-compass:set-model', ({ gameId, model }) => service.setModel({ gameId, model }))
  handleSpread('plot-compass:set-timeout', ({ gameId, idleTimeoutSec }) => service.setIdleTimeout({ gameId, idleTimeoutSec }))
  handleWithGameId('plot-compass:debug-logs', ({ gameId }) => service.getDebugLogs({ gameId }))
  handleWithGameId('plot-compass:clear-debug-logs', ({ gameId }) => service.clearDebugLogs({ gameId }))
  handleSpread('plot-compass:generate', ({ gameId, scope, guidance, wait, fresh }) =>
    service.generate({ gameId, scope, guidance, wait: wait === true, fresh: fresh === true }))
  handleSpread('plot-compass:cancel', ({ gameId }) => service.cancel({ gameId }))
  handleSpread('plot-compass:dismiss-error', ({ gameId, kind }) => service.dismissError({ gameId, kind }))
  handleSpread('plot-compass:chat', ({ gameId, message, focusedRoute, wait }) =>
    service.chat({ gameId, message, focusedRoute: focusedRoute || null, wait: wait === true }))
  handleSpread('plot-compass:suggest-brainstorm', ({ gameId, focusedRoute, force }) =>
    service.predictBrainstormSuggestions({ gameId, focusedRoute: focusedRoute || null, force: force === true }))
  handleCompass('plot-compass:clear-chat', ({ gameId }) => service.clearChat({ gameId }))
  handleCompass('plot-compass:pin', ({ gameId, horizon, routeId, exact }) =>
    service.pin({ gameId, horizon, routeId, exact: exact === true }))
  handleCompass('plot-compass:toggle-step', ({ gameId, horizon, routeId, stepIndex }) =>
    service.toggleStep({ gameId, horizon, routeId, stepIndex }))
  handleCompass('plot-compass:set-archetypes', ({ gameId, archetypes }) => service.setArchetypes({ gameId, archetypes }))
  const goalTruncationPayload = text => {
    if (text === undefined) return {}
    const meta = normalizePlotCompassGoalText(text)
    return meta.truncated
      ? { truncated: true, originalLength: meta.originalLength, savedLength: meta.savedLength, maxLength: meta.maxLength }
      : { truncated: false }
  }
  handle('plot-compass:set-goal', async ({ gameId, text, horizon, enabled } = {}) => ({
    ok: true,
    plotCompass: await service.setGoal({ gameId, text, horizon, enabled }),
    ...goalTruncationPayload(text)
  }))
  handle('plot-compass:set-preferences', async ({ gameId, strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal } = {}) => {
    const goalText = goal === undefined ? undefined : (typeof goal === 'string' ? goal : (isPlainObject(goal) ? goal.text : undefined))
    return {
      ok: true,
      plotCompass: await service.setPreferences({ gameId, strength, pace, blindBox, attachPreset, customDirective, autoUpdateInterval, maxRoutes, goal }),
      ...(goal !== undefined ? goalTruncationPayload(goalText) : {})
    }
  })
  handleSpread('plot-compass:list-script-sources', () => service.listScriptSources())
  handleSpread('plot-compass:analyze-novel', ({ gameId, sourceKind, sourcePath, title, text, startChunk, batchChunks, maxBatches, force, wait, bindToGame }) =>
    service.analyzeNovel({
      gameId, sourceKind, sourcePath, title, text, startChunk, batchChunks, maxBatches,
      force: force === true, wait: wait === true, bindToGame: bindToGame === true
    }))
  handleSpread('plot-compass:continue-novel', ({ gameId, blueprintId, batchChunks, maxBatches, wait }) =>
    service.continueNovel({ gameId, blueprintId, batchChunks, maxBatches, wait: wait === true }))
  handleSpread('plot-compass:cancel-novel', () => service.cancelNovel())
  handleSpread('plot-compass:delete-novel', ({ blueprintId }) => service.deleteNovel({ blueprintId }))
  handleCompass('plot-compass:set-novel-ref', ({ gameId, enabled, blueprintId, mode, weight, cursorUnit, resetProgress }) =>
    service.setNovelRef({ gameId, enabled, blueprintId, mode, weight, cursorUnit, resetProgress: resetProgress === true }))
  handle('plot-compass:set-defaults', async (patch = {}) => ({ ok: true, defaults: await saveDefaults(patch) }))

  handle('plot-compass:preset-catalog', async ({ gameId } = {}) => {
    const empty = { ok: true, presets: [], gamePresetPath: '', gamePresetTitle: '' }
    if (typeof tavern.listPresets !== 'function') return empty
    try {
      const cat = await tavern.listPresets({ gameId })
      return {
        ok: true,
        presets: Array.isArray(cat?.presets) ? cat.presets : [],
        gamePresetPath: str(cat?.gamePresetPath),
        gamePresetTitle: str(cat?.gamePresetTitle)
      }
    } catch {
      return empty
    }
  })

  handle('plot-compass:model-catalog', async () => {
    if (!runtimeLlm || typeof runtimeLlm.listProviders !== 'function' || typeof runtimeLlm.listModels !== 'function') {
      return { ok: true, modelCatalog: [] }
    }
    const groups = await Promise.all(runtimeLlm.listProviders().map(async provider => {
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
          ? { efforts: efforts.map(e => (typeof e === 'string' ? { id: e, name: e } : { id: e.id, name: e.name || e.id })) }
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
