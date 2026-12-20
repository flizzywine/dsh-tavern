import { AsyncLocalStorage } from 'node:async_hooks'
import { bounded, untilAborted } from './plugin-callback.js'
import { pluginMember, pluginMemberId, pluginMemberPrefix } from './background-members.js'
import { assertToolParameterKeys } from './tool-schema-keys.js'
import { HISTORY_RECALL_TOOL, renderHistoryRecall } from './history-recall.js'
import { VARIABLE_READ_TOOL, renderVariableRead } from './read-variables.js'

const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/
export const MAX_PLUGIN_TASK_TOOL_RESULT = 20000
const MAX_TASK_PROMPT = 100000
const MAX_TASK_TOOLS = 32
const MAX_TOOL_CALLS_PER_TASK = 16
const TASK_TIMEOUT_MS = 600000
const SETTLEMENT_TASK_TIMEOUT_MS = 300000
const MANUAL_TASK_TIMEOUT_MS = 600000
const MAX_TASK_INPUT = 4000
const MAX_VERSION_WATCHES = 2000
const TASK_HISTORY_TOOL = {
  ...HISTORY_RECALL_TOOL,
  description: '查阅本局已完成的正文。知道轮次时用 turn，radius 设为 0 只读这一轮。只记得线索时用 query 搜索人物、地点或事件。turn 和 query 二选一。'
}
function taskKey(owner, name) { return owner + ':' + name }

export function staleStoryVersion() {
  return Object.assign(new Error('这一轮的正文版本已不是当前显示的版本'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
}

export async function openPluginStoryRead({ sessionId, turn, textVersion, turnState, readStoryRevision }) {
  if (!Number.isSafeInteger(turn) || turn < 0 ||
      (turn === 0 ? textVersion !== null : typeof textVersion !== 'string' || !textVersion)) {
    throw new TypeError('需要 getTurnState 返回的 turn 和 textVersion')
  }
  const revision = await readStoryRevision(sessionId)
  if (revision === null) throw staleStoryVersion()
  const current = await turnState(sessionId, { fresh: true })
  async function check() {
    if (await readStoryRevision(sessionId) !== revision) throw staleStoryVersion()
  }
  if (current.turn !== turn || current.textVersion !== textVersion) throw staleStoryVersion()
  await check()
  return { revision, throughTurn: current.settled ? turn : Math.max(0, turn - 1), check }
}

/** Own task runs, cancellation, version watches and write authority. Registrations stay with the plugin API. */
export function createPluginTaskExecution({ runTask, currentKey, readLatestSettledTurn, readPendingTurn, data, turnState, recallTaskHistory, readTaskVariables,
  readPublishedHistory, readStoryRevision, recallHistory,
  requireGame, choicesFor, snapshotOf, recordError, reservedToolNames, settlementTasks, manualTasks, workflow, gameModeConversation }) {
  const taskRuns = new Map(), phasesRan = new Set(), versionWatches = new Set()
  const taskContext = new AsyncLocalStorage()
  const staleVersion = staleStoryVersion

  /** A watch on (game, turn, textVersion): its controller aborts when that version is no longer current. */
  function watchVersion(gameId, turn, textVersion, owner) {
    const watch = { gameId, turn, textVersion, owner, controller: new AbortController() }
    versionWatches.add(watch)
    watch.controller.signal.addEventListener('abort', () => versionWatches.delete(watch), { once: true })
    if (versionWatches.size > MAX_VERSION_WATCHES) versionWatches.delete(versionWatches.values().next().value)
    return { ...watch, release: () => versionWatches.delete(watch) }
  }

  /** Abort the watches of a game whose text version is no longer the shown one (or all of them). */
  async function checkVersions(gameId, { all = false } = {}) {
    const watches = Array.from(versionWatches).filter(watch => watch.gameId === gameId)
    const keys = new Map()
    for (const watch of watches) {
      if (!all) {
        if (!keys.has(watch.turn)) keys.set(watch.turn, await currentKey(gameId, watch.turn).catch(() => undefined))
        const key = keys.get(watch.turn)
        if (key === undefined || key === watch.textVersion) continue
      }
      watch.controller.abort(staleVersion())
    }
  }

  // A one-off task in a fresh background session of this game: same background model,
  // card background and world book as Tavern's own tasks, never Tavern's resident session.
  // A plugin's tool definitions, checked: name → tool.
  function checkTools(tools) {
    if (!Array.isArray(tools) || tools.length > MAX_TASK_TOOLS) throw new Error(`tools 最多 ${MAX_TASK_TOOLS} 个`)
    const byName = new Map()
    for (const tool of tools) {
      if (!tool || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) throw new Error('工具名只能用小写字母、数字和下划线，以字母开头，3–48 个字符')
      if (reservedToolNames.has(tool.name) || byName.has(tool.name)) throw new Error('工具名 ' + tool.name + ' 已被占用')
      if (typeof tool.description !== 'string' || !tool.description.trim()) throw new Error('工具 ' + tool.name + ' 需要 description')
      if (!tool.parameters || typeof tool.parameters !== 'object' || tool.parameters.type !== 'object') throw new Error('工具 ' + tool.name + ' 的 parameters 必须是 type 为 object 的 JSON Schema')
      assertToolParameterKeys(tool.name, tool.parameters)
      if (typeof tool.execute !== 'function') throw new TypeError('工具 ' + tool.name + ' 需要 execute 函数')
      byName.set(tool.name, tool)
    }
    return byName
  }

  async function taskReadTools(sessionId, anchor, signal, variableRead) {
    if (typeof recallTaskHistory !== 'function') throw new Error('当前 Tavern 不支持任务历史召回')
    if (!Number.isSafeInteger(anchor?.turn) || anchor.turn < 0 ||
        (anchor.turn === 0 ? anchor.textVersion !== null : typeof anchor.textVersion !== 'string' || !anchor.textVersion)) {
      throw new TypeError('historyRecall 需要 getTurnState 返回的 turn 和 textVersion')
    }
    const { turn, textVersion, source } = anchor
    if (source !== undefined && source !== 'published') throw new TypeError('historyRecall.source 必须为 published')
    const published = source === 'published'
    if (published && !readPublishedHistory) throw new Error('当前 Tavern 不支持已发表正文召回')
    const story = published ? await openPluginStoryRead({ sessionId, turn, textVersion, turnState, readStoryRevision }) : null
    async function checkAnchor() {
      const current = await turnState(sessionId)
      signal?.throwIfAborted()
      if (current.turn !== turn || current.textVersion !== textVersion) throw staleVersion()
      return current
    }
    const current = published ? null : await checkAnchor()
    const throughTurn = story?.throughTurn ?? (current.settled ? turn : Math.max(0, turn - 1))
    const check = story ? story.check : checkAnchor
    const scope = {}
    let publishedChat
    const historyTool = {
      ...TASK_HISTORY_TOOL,
      ...(published ? { description: '检索本局已发表正文。query 至少有一个关键词原词出现在正文中才命中。已知轮次时用 turn 和 radius 查阅。query 和 turn 二选一。' } : {}),
      async execute(args) {
        if (typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !Object.hasOwn(TASK_HISTORY_TOOL.parameters.properties, key))) {
          throw new TypeError('历史召回只接受 query、turn、radius、limit')
        }
        if (published) {
          await check()
          signal?.throwIfAborted()
        }
        if (args.turn !== undefined && (!Number.isSafeInteger(args.turn) || args.turn < 1 || args.turn > throughTurn)) {
          return renderHistoryRecall({ notice: throughTurn ? `目前可查阅第 1 至第 ${throughTurn} 轮。` : '还没有已完成的正文。' }, { referenceOnly: true })
        }
        let result
        if (published) {
          publishedChat ??= readPublishedHistory(sessionId, throughTurn).then(rows => ({
            id: sessionId, messages: rows.map(({ turn, text }) => ({ role: 'assistant', turn, text }))
          }))
          result = recallHistory({ ...args, chat: await publishedChat, scope, audience: 'background', publishedOnly: true })
        } else {
          await check()
          result = await recallTaskHistory(sessionId, args, scope, throughTurn)
        }
        await check()
        signal?.throwIfAborted()
        return renderHistoryRecall(result, { referenceOnly: true, literalKeywords: published })
      }
    }
    const tools = [historyTool]
    if (variableRead && typeof readTaskVariables === 'function') tools.push({
      ...VARIABLE_READ_TOOL,
      async execute(args) {
        if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !Object.hasOwn(VARIABLE_READ_TOOL.parameters.properties, key))) {
          throw new TypeError('变量查询只接受 action、path、query、cursor、limit')
        }
        await check()
        const report = await readTaskVariables(sessionId, args)
        await check()
        return renderVariableRead(report, { showTurn: true })
      }
    })
    return { tools, checkResult: story?.check }
  }

  async function runTaskAs(owner, { gameId, prompt, context, fromUser, tools = [], signal, member, selection, system, temperature, maxToolCalls,
    stopToolsWhen, acceptWithoutText, includeIntermediateText, inheritWebSearch, onProgress, history, opening, ephemeral, historyRecall, variableRead, preset, idleTimeoutMs } = {},
  { writingPreparation, onToolResult, taskInfo } = {}) {
    const game = await requireGame(gameId)
    // A member of this plugin only (tavern.member): its resident Session, its queue.
    const memberId = member === undefined ? '' : pluginMemberId(owner, String(member))
    if (member !== undefined && !pluginMember(memberId)) throw new Error('插件 ' + owner + ' 没有注册成员 ' + member)
    if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
    if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('prompt 必须是非空字符串')
    if (prompt.length > MAX_TASK_PROMPT) throw new Error('prompt 不能超过 ' + MAX_TASK_PROMPT + ' 字')
    if (context !== undefined && typeof context !== 'string') throw new TypeError('context 必须是字符串')
    if (context && context.length > MAX_TASK_PROMPT) throw new Error('context 不能超过 ' + MAX_TASK_PROMPT + ' 字')
    if (fromUser !== undefined && typeof fromUser !== 'boolean') throw new TypeError('fromUser 必须是布尔值')
    if (system !== undefined && typeof system !== 'string') throw new TypeError('system 必须是字符串')
    if (onProgress !== undefined && typeof onProgress !== 'function') throw new TypeError('onProgress 必须是函数')
    let normalizedIdleTimeoutMs
    if (idleTimeoutMs !== undefined) {
      const parsedIdle = Number(idleTimeoutMs)
      if (!Number.isFinite(parsedIdle) || parsedIdle <= 0) throw new TypeError('idleTimeoutMs 必须是正数')
      normalizedIdleTimeoutMs = Math.max(1000, Math.min(TASK_TIMEOUT_MS, Math.round(parsedIdle)))
    }
    let normalizedPreset
    if (preset !== undefined) {
      if (preset === 'off' || preset === false) normalizedPreset = 'off'
      else if (preset === 'game' || preset === true) normalizedPreset = 'game'
      else if (preset && typeof preset === 'object' && !Array.isArray(preset) && typeof preset.path === 'string' && preset.path.trim()) {
        normalizedPreset = { path: preset.path.trim() }
      } else {
        throw new TypeError('preset 必须是 "off"、"game" 或 { path }')
      }
    }
    // A member with a prefix of its own answers with its own tools: they sit in that prefix, so
    // a task brings none (the prefix stays the same for every task, and cached).
    const prefix = memberId ? pluginMemberPrefix(memberId) : null
    if (historyRecall?.source === 'published' && (memberId || history !== undefined || opening !== undefined || ephemeral === true)) {
      throw Object.assign(new Error('已发表正文召回只支持独立临时任务，请直接提供 system 并省略 member 与会话历史参数'), { code: 'TAVERN_PLUGIN_INVALID' })
    }
    if (history !== undefined && (!['current-task', 'conversation'].includes(history) || !memberId || (!prefix && system === undefined))) {
      throw new Error('保留会话历史需要有独立系统提示词的插件成员')
    }
    if (opening !== undefined && (history !== 'conversation' || typeof opening !== 'function')) {
      throw new TypeError('opening 需要使用 history: conversation 并提供读取开局背景的函数')
    }
    if (ephemeral !== undefined && typeof ephemeral !== 'boolean') {
      throw new TypeError('ephemeral 必须是布尔值')
    }
    if (ephemeral && history !== 'conversation') {
      throw new Error('ephemeral 需要配合 history: conversation 使用')
    }
    if (prefix && tools.length) throw new Error('成员 ' + member + ' 有自己的系统提示词和工具，任务里不能再传 tools')
    if (prefix && system !== undefined) throw new Error('成员 ' + member + ' 已有自己的系统提示词，任务里不能覆盖 system')
    const systemPrompt = prefix ? prefix.system : system
    const byName = prefix ? new Map(prefix.tools) : checkTools(tools)
    let recallTool, checkResult
    if (variableRead !== undefined && typeof variableRead !== 'boolean') throw new TypeError('variableRead 必须是布尔值')
    if (variableRead && historyRecall === undefined) throw new Error('variableRead 需要 historyRecall 的正文版本')
    if (historyRecall !== undefined) {
      if (systemPrompt === undefined || writingPreparation) throw new Error('historyRecall 需要独立系统提示词的插件任务')
      const { tools: readTools, checkResult: check } = await taskReadTools(game.sessionId, historyRecall, signal, variableRead)
      checkResult = check
      recallTool = readTools[0]
      for (const tool of readTools) {
        if (byName.has(tool.name)) throw new Error('工具名 ' + tool.name + ' 已被占用')
        byName.set(tool.name, tool)
      }
    }
    const callLimit = Number.isSafeInteger(Number(maxToolCalls)) ? Math.max(1, Math.min(32, Number(maxToolCalls))) : MAX_TOOL_CALLS_PER_TASK
    let calls = 0
    const executeTool = async (name, args) => {
      const tool = byName.get(name)
      if (!tool) return { text: JSON.stringify({ ok: false, error: '没有这个工具：' + name }) }
      if (++calls > callLimit) return { text: JSON.stringify({ ok: false, error: '工具调用次数已达上限，请直接给出结果' }) }
      try {
        const value = await bounded(tool.execute(structuredClone(args ?? {})), '插件工具 ' + name)
        const text = typeof value === 'string' ? value : JSON.stringify(value ?? { ok: true })
        return { ok: true, text: tool === recallTool ? text : text.slice(0, MAX_PLUGIN_TASK_TOOL_RESULT) }
      } catch (error) {
        recordError(game.sessionId, owner, '后台任务工具 ' + name, error)
        return { text: JSON.stringify({ ok: false, error: String(error?.message || error).slice(0, 500) }) }
      }
    }
    const call = (name, args) => {
      const result = executeTool(name, args)
      onToolResult?.(name, result)
      return result.then(({ text }) => text)
    }
    // Inside a game-mode action the conversation follows the game's nodes, not the game as a whole.
    const node = history === 'conversation' ? gameModeConversation?.(game.sessionId, memberId) ?? null : null
    try {
      const modelOverride = selection && typeof selection === 'object' && selection.provider && selection.model
        ? {
            provider: String(selection.provider),
            model: String(selection.model),
            ...(selection.reasoningEffort ? { reasoningEffort: String(selection.reasoningEffort) } : {})
          }
        : undefined
      const result = await bounded(runTask({
        gameId: game.sessionId,
        owner,
        prompt: prompt.trim(),
        ...(context && context.trim() ? { taskContext: context.trim() } : {}),
        ...(fromUser ? { fromUser: true } : {}),
        tools: Array.from(byName.values()).map(tool => ({ name: tool.name, description: tool.description.trim(), parameters: structuredClone(tool.parameters) })),
        call,
        signal,
        member: memberId,
        ...(checkResult ? { validateResult: checkResult } : {}),
        ...(history !== undefined ? {
          ...(history === 'current-task' ? { rewindTo: -1, rewindFormatVersion: 4 } : {
            continueOwnConversation: true,
            ...(ephemeral ? { ephemeralTurn: true } : {}),
            ...(opening ? { conversationOpening: async () => {
              signal?.throwIfAborted()
              const initial = await opening()
              signal?.throwIfAborted()
              if (typeof initial?.prefix !== 'string' || (initial.context !== undefined && typeof initial.context !== 'string')) {
                throw new TypeError('opening 必须返回 prefix 文本和可选的 context 文本')
              }
              return { prefix: initial.prefix, context: initial.context }
            } } : {})
          }),
          ...(node ? {
            rewindTo: node.checkpoint?.traceBoundary ?? -1, rewindFormatVersion: 4,
            resolvePersistentSessionId: () => node.checkpoint?.traceSessionId ?? ''
          } : {
            resolvePersistentSessionId: () => data.readModeAgent(game.chatId, game.sessionId, memberId),
            onPersistentSessionReady: sessionId => data.writeModeAgent(game.chatId, game.sessionId, memberId, sessionId)
          })
        } : {}),
        ...(onProgress ? { onProgress(event) {
          // Published recall can only release model text after the final version check.
          if (signal?.aborted || (checkResult && event.type !== 'session')) return
          void Promise.resolve().then(async () => {
            if (checkResult) await checkResult()
            if (!signal?.aborted) return onProgress(structuredClone(event))
          }).catch(error => recordError(game.sessionId, owner, '后台任务进度', error))
        } } : {}),
        ...(taskInfo ? { taskInfo } : {}),
        ...(includeIntermediateText === true ? { includeIntermediateText: true } : {}),
        ...(inheritWebSearch === true ? { inheritWebSearch: true } : {}),
        ...(writingPreparation ? { writingPreparation } : {}),
        ...(systemPrompt !== undefined ? { system: systemPrompt } : {}),
        ...(modelOverride ? { selection: modelOverride } : {}),
        ...(typeof temperature === 'number' && Number.isFinite(temperature) ? { temperature } : {}),
        ...(Number.isSafeInteger(Number(maxToolCalls)) ? { maxToolCalls: callLimit } : {}),
        ...(typeof stopToolsWhen === 'function' ? { stopToolsWhen } : {}),
        ...(typeof acceptWithoutText === 'function' ? { acceptWithoutText } : acceptWithoutText === true ? { acceptWithoutText: () => true } : {}),
        ...(normalizedPreset !== undefined ? { preset: normalizedPreset } : {}),
        ...(normalizedIdleTimeoutMs !== undefined ? { idleTimeoutMs: normalizedIdleTimeoutMs } : {})
      }), '后台任务', TASK_TIMEOUT_MS)
      if (checkResult) {
        await checkResult()
        signal?.throwIfAborted()
      }
      node?.record(result)
      return {
        text: String(result?.text || ''),
        ...(includeIntermediateText === true && result?.intermediateText ? { intermediateText: result.intermediateText } : {}),
        ...(result?.traceSessionId ? { traceSessionId: String(result.traceSessionId) } : {})
      }
    } catch (error) {
      if (!signal?.aborted) recordError(game.sessionId, owner, '后台任务', error)
      throw error
    } finally { node?.release() }
  }

  /** One plugin task under Tavern's watch: bounded, stoppable, its failure recorded for the panel. */
  async function executeTask(entry, kind, context, signal, onStart, operationId, event = 'reply-committed') {
    const controller = new AbortController()
    // A settlement task also stops once its text version is replaced (rollback, regenerate, edit).
    const version = kind === 'settlement' && context.textVersion ? watchVersion(context.gameId, context.turn, context.textVersion, entry.owner) : null
    const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : []), ...(version ? [version.controller.signal] : [])])
    const run = { plugin: entry.owner, task: entry.name, title: entry.title, kind, startedAt: Date.now(), controller }
    taskRuns.set(context.gameId, run)
    const finish = onStart?.(entry.owner + ' · ' + entry.title)
    const stage = (kind === 'manual' ? '手动任务 ' : '结算任务 ') + entry.title
    const timeline = kind === 'settlement' ? workflow?.track?.({
      id: 'plugin:' + entry.owner + ':' + entry.name, name: entry.title, gameId: context.gameId, turn: context.turn, event
    }) : null
    // A task registered on a member runs there unless the call names another.
    const runAgent = (input = {}) => runTaskAs(entry.owner, {
      ...(entry.member ? { member: entry.member } : {}), ...input, gameId: context.gameId,
      signal: input.signal ? AbortSignal.any([combined, input.signal]) : combined
    }, { taskInfo: { name: entry.name, title: entry.title, turn: context.turn } })
    try {
      combined.throwIfAborted()
      const scope = { owner: entry.owner, gameId: context.gameId, turn: context.turn, textVersion: context.textVersion, phase: context.phase, runOnReply: entry.runOnReply, run, signal: combined, operationId }
      const work = taskContext.run(scope, () => entry.run({ ...structuredClone(context), signal: combined, runAgent,
        ...(timeline && { report: timeline.report }) }))
      await bounded(untilAborted(work, combined), stage,
        kind === 'manual' ? MANUAL_TASK_TIMEOUT_MS : SETTLEMENT_TASK_TIMEOUT_MS)
      timeline?.end('completed')
      return true
    } catch (error) {
      timeline?.end(combined.aborted ? 'cancelled' : 'failed', combined.aborted ? undefined : error)
      if (!combined.aborted) recordError(context.gameId, entry.owner, stage, error)
      return false
    } finally {
      // A finished, failed or stopped task: whatever it left running is stopped too.
      controller.abort()
      if (version) version.release()
      if (taskRuns.get(context.gameId) === run) taskRuns.delete(context.gameId)
      finish?.()
    }
  }

  function orderedTasks(phase, choices) {
    const rank = key => { const at = choices.taskOrder.indexOf(key); return at < 0 ? Infinity : at }
    return Array.from(settlementTasks.values()).filter(entry => entry.phase === phase && !choices.disabled.has(entry.owner))
      .sort((a, b) => rank(taskKey(a.owner, a.name)) - rank(taskKey(b.owner, b.name)) || a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
  }

  function enabledTasks(phase, choices, replyOnly) {
    return orderedTasks(phase, choices).filter(entry => (!replyOnly || entry.runOnReply)
      && !choices.disabledTasks.has(taskKey(entry.owner, entry.name)))
  }

  async function hasSettlementTasks(gameId, phase, { replyOnly = false } = {}) {
    if (![...settlementTasks.values()].some(entry => entry.phase === phase && (!replyOnly || entry.runOnReply))) return false
    const choices = await choicesFor(gameId)
    return Boolean(choices.game) && enabledTasks(phase, choices, replyOnly).length > 0
  }

  function markRun(id) {
    phasesRan.add(id)
    if (phasesRan.size > 2000) phasesRan.delete(phasesRan.values().next().value)
  }

  /**
   * Seam: run a game's settlement tasks of one phase, once per text version, one after another.
   * `around(work)` lets Tavern wrap the run (only called when there is something to run).
   */
  async function runSettlementTasks({ gameId, phase, signal, onStart, around, event, replyOnly = false }) {
    if (!settlementTasks.size) return
    const choices = await choicesFor(gameId)
    const tasks = enabledTasks(phase, choices, replyOnly)
    if (!tasks.length) return
    // Before and parallel tasks can read the committed reply while settlement is pending.
    const read = () => phase === 'after' ? readLatestSettledTurn(gameId) : readPendingTurn(gameId)
    const material = await read()
    if (!material || material.greeting) return
    const versionKey = material.chatId + '\u0000' + material.key
    const id = (replyOnly ? 'reply' : phase) + '\u0000' + versionKey
    if (phasesRan.has(id)) return
    markRun(id)
    let started = false
    const work = async operationId => {
      started = true
      for (const entry of tasks) {
        if (signal?.aborted) return
        // Read again for each task: an earlier one may have changed the variables.
        const current = await read()
        if (!current || current.key !== material.key) return
        const taskId = 'reply-task\u0000' + taskKey(entry.owner, entry.name) + '\u0000' + versionKey
        const snapshot = await snapshotOf(current)
        if (signal?.aborted) return
        if (settlementTasks.get(taskKey(entry.owner, entry.name)) !== entry) continue
        if (entry.runOnReply) {
          if (phasesRan.has(taskId)) continue
          markRun(taskId)
        }
        await executeTask(entry, 'settlement', { ...snapshot, phase }, signal, onStart, operationId, event)
      }
    }
    try { await (around ? around(work) : work()) }
    catch (error) {
      if (!started) phasesRan.delete(id)
      throw error
    }
  }

  /** The manual task `key` as the player may start it in this game; throws when it can't run. */
  async function manualTaskFor(gameId, key, input) {
    const entry = manualTasks.get(String(key || ''))
    if (!entry) throw Object.assign(new Error('没有这个插件任务（插件未加载，或没有用 tavern.manualTask 注册）'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    if ((await choicesFor(gameId)).disabled.has(entry.owner)) throw new Error('玩家在本局关闭了插件 ' + entry.owner)
    if (input !== undefined && input !== null && typeof input !== 'string') throw new TypeError('input 必须是字符串')
    if (typeof input === 'string' && input.length > MAX_TASK_INPUT) throw new Error('input 不能超过 ' + MAX_TASK_INPUT + ' 字')
    if (taskRuns.has(gameId)) throw new Error('插件任务「' + taskRuns.get(gameId).title + '」正在运行，请等它完成')
    return entry
  }

  /** Seam: run a manual task Tavern has admitted (see manualTaskFor); resolves true when it succeeded. */
  async function runManualTask({ gameId, key, input, signal, onStart, operationId }) {
    const entry = await manualTaskFor(gameId, key, input)
    const material = await readLatestSettledTurn(gameId)
    const context = material ? await snapshotOf(material) : { gameId, turn: null, textVersion: null, text: '', rawText: '', card: null, variables: null }
    return executeTask(entry, 'manual', { ...context, input: typeof input === 'string' ? input.trim() : '' }, signal, onStart, operationId)
  }

  function stopTasks(gameId) {
    const run = taskRuns.get(gameId)
    if (!run) return false
    run.controller.abort(new Error('玩家停止了插件任务'))
    return true
  }

  function runningTask(gameId) {
    const run = taskRuns.get(gameId)
    return run ? { plugin: run.plugin, task: run.task, title: run.title, kind: run.kind, startedAt: run.startedAt } : null
  }


  // The task can finish planning before settlement commits. Its renderer callbacks
  // can still address this committed reply by the same turn and text version.
  async function pendingReply(gameId, turn, callerOwner) {
    const task = taskContext.getStore()
    if (!task?.runOnReply || task.gameId !== gameId || task.turn !== turn || task.owner !== callerOwner()) return null
    const material = await readPendingTurn(gameId)
    return material?.turn === turn && material.key === task.textVersion ? material : null
  }

  function writeGuard(owner, material) {
    const task = taskContext.getStore()
    // Keep the captured task's identity, but check its authority again at write time.
    return () => {
      if (!task) return null
      if (task.owner !== owner || task.gameId !== material.sessionId || task.textVersion !== material.key
        || task.phase !== 'after' && task.phase !== undefined || task.signal.aborted || taskRuns.get(task.gameId) !== task.run || !task.operationId) {
        throw Object.assign(new Error('插件任务已结束或不属于这一轮'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
      }
      return task.operationId
    }
  }
  return Object.freeze({ checkTools, runAgent: runTaskAs, runSettlementTasks, hasSettlementTasks, manualTaskFor, runManualTask, stopTasks, runningTask,
    orderedTasks, watchVersion, checkVersions, pendingReply, staleSignal: () => AbortSignal.abort(staleVersion()), writeGuard })
}
