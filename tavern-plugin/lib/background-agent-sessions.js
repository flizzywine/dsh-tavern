import { appendSessionEvent, matchesEventType, sessionEvents } from './domain/session-events.js'
import { resumeGameConversation } from './domain/background-surface.js'
import { extractBackgroundCarryover, seedRotatedBackgroundSession, shouldRotateBackgroundSession } from './domain/background-session-rotation.js'
import { LEGACY_BACKGROUND_PROVIDER, STAGE_DIRECTOR_DESCRIPTOR, WRITING_PREPARATION_DESCRIPTOR, WRITING_PREPARATION_PROVIDER, subagentDescriptor } from './domain/background-descriptors.js'
import { randomUUID } from 'node:crypto'
import { maximumBackgroundTokens, traceError } from './background-agent-task.js'
import { createBackgroundRunLedger } from './background-run-ledger.js'
import { memberOf, pluginMember } from './domain/background-members.js'
import { applyAgentModelSelection } from './domain/session-model-selection.js'
import { BackgroundSessionStop } from './domain/background-progress.js'

const BACKGROUND_PROVIDER = 'dsh-tavern-background-tools-v4'
const STALE_BACKGROUND_PROVIDERS = new Set([
  LEGACY_BACKGROUND_PROVIDER,
  'dsh-tavern-background-tools-v1',
  'dsh-tavern-background-tools-v2',
  'dsh-tavern-background-tools-v3'
])

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function missingSession(error) {
  let current = error
  for (let depth = 0; current && depth < 5; depth++) {
    const code = str(current.code).trim().toUpperCase()
    if (code === 'ENOENT' || code === 'SESSION_NOT_FOUND') return true
    const message = str(current.message || current)
    if (/session\s+["'][^"']+["']\s+not found/i.test(message) || /会话[^\n]*不存在/.test(message)) return true
    current = current.cause
  }
  return false
}

function corruptedStoredSession(error) {
  let current = error
  for (let depth = 0; current && depth < 5; depth++) {
    const message = str(current.message || current)
    if (/stored session\s+["'][^"']+["']\s+failed validation/i.test(message)) return true
    if (/session event at seq\s+\d+/i.test(message)) return true
    current = current.cause
  }
  return false
}

function corruptedWritingToolLog(error) {
  return error?.name === 'SessionPersistenceCorruptionError' && error.cause?.name === 'SessionFormatError' &&
    /^(?:tool call id requires a nonempty string|format v4 tool\/result at seq \d+ requires toolCallId matching its tool source)$/.test(error.cause.message)
}

function hasInvalidWritingToolCall(session) {
  const events = sessionEvents(session)
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event.type === 'turn/start') return false
    if (event.type === 'assistant/message' && event.data?.message?.content?.some(
      block => block.type === 'tool-call' && (typeof block.id !== 'string' || !block.id.trim())
    )) return true
  }
  return false
}

export async function executeBackgroundCompaction(agent, signal) {
  const agentCtx = agent && agent.ctx
  const commands = agentCtx !== undefined && typeof agentCtx.get === 'function' ? agentCtx.get('commands') : undefined
  if (commands === undefined || typeof commands.execute !== 'function') {
    throw new Error('dsh-tavern: 当前 DSH 没有提供命令服务')
  }
  const execution = await commands.execute(agent, '/compact', [], signal)
  if (execution === undefined || execution.result === undefined) {
    throw new Error('dsh-tavern: 后台 Agent 没有提供 /compact 命令')
  }
  const result = execution.result
  if (result.kind !== 'success') {
    // The command result is intentionally generic; recover only this command's
    // persisted failure, never an earlier compaction attempt's diagnostic.
    const failure = execution.commandId && sessionEvents(agent.session).findLast(event =>
      event.type === 'compaction/end' && event.data?.sourceCommandId === execution.commandId && event.data?.error)
    throw new Error(str(result.text) || '后台压缩失败', failure ? { cause: new Error(str(failure.data.error)) } : undefined)
  }
  return { message: str(result.text) || '后台压缩完成' }
}

export function createBackgroundAgentSessions(options, task) {
  if (options === null || typeof options !== 'object' || options.agents === undefined) throw new Error('缺少 DSH Agent 运行环境')
  const agents = options.agents
  const compactAgent = typeof options.compactAgent === 'function' ? options.compactAgent : null
  const setupAgent = typeof options.setupAgent === 'function' ? options.setupAgent : null
  const agentPreset = str(options.agentPreset)
  const makeId = typeof options.id === 'function' ? options.id : function () { return 'background-' + randomUUID() }
  const abandonedSessions = new Set()
  // Game member logs closed after a stop or timeout, until their handle has let go of them.
  const closingSessions = new Map()
  const activeSessions = new Set()
  const inFlightExecutions = new Set()
  const stoppingCounts = new Map()
  const requestContexts = new Map()
  const requestSessions = new Map()
  const residentHandles = new Map()
  // Children already listed in their parent's subagent catalog, checked once per process.
  const catalogued = new Map()

  function isStopping(id) {
    return id !== '' && (stoppingCounts.get(id) || 0) > 0
  }

  function stopAbortError() {
    return new BackgroundSessionStop()
  }

  function finishClosing(id, entry) {
    if (!entry.pending) {
      entry.pending = Promise.resolve().then(entry.dispose).then(() => {
        closingSessions.delete(id)
      }, error => {
        entry.pending = null
        throw error
      })
    }
    return entry.pending
  }

  function trackClosing(id, parentSessionId, dispose) {
    const entry = closingSessions.get(id) || { parentSessionId, dispose, pending: null }
    closingSessions.set(id, entry)
    return finishClosing(id, entry)
  }

  function closeHandle(id, parentSessionId, handle) {
    return trackClosing(id, parentSessionId, () => handle.dispose())
  }

  function closeDetachedHandle(id, parentSessionId, handle) {
    return trackClosing(id, parentSessionId, async () => {
      try { await options.flushSession?.(handle.agent.session) }
      catch (error) { console.warn('dsh-tavern: 关闭前刷新后台会话失败', id, error) }
      await handle.dispose()
    })
  }
  /**
   * List the worker in its game's subagent catalog, as DSH's own subagent runtime does when it
   * creates a child: the session header counts and lists children from these parent events.
   */
  function catalogChild(parent, child, descriptor) {
    const id = str(child?.header?.id)
    if (!id || catalogued.has(id) || typeof parent?.session?.append !== 'function') return
    catalogued.set(id, { id, parentSession: str(parent.id), createdAt: child.header.createdAt })
    try {
      if (sessionEvents(parent.session).some(event => matchesEventType(event, 'subagent/catalog') && event.data?.childId === id)) return
      appendSessionEvent(parent.session, 'subagent/catalog', { version: 0, childId: id, childCreatedAt: Math.max(0, Math.floor(Number(child.header.createdAt) || now())), mode: descriptor.mode, label: descriptor.label })
      options.onCreated?.(id, str(parent.id))
    } catch (error) {
      catalogued.delete(id)
      console.warn('dsh-tavern: 后台 Agent 未能登记到会话的子智能体列表', error?.message || error)
    }
  }
  function cataloguedChildrenOf(parentIds) {
    return [...catalogued.values()].filter(header => parentIds.has(header.parentSession) && !parentIds.has(header.id))
  }

  function forgetNativeChildren(ids) {
    for (const [id, header] of catalogued) {
      if (ids.has(id) || ids.has(header.parentSession)) catalogued.delete(id)
    }
  }
  const residentSessionByParent = new Map()
  // One-shot tasks that continue one conversation over several runs (the streaming director's
  // windows of one round). The caller closes it; nothing is resumed after a restart.
  const conversations = new Map()
  const runs = createBackgroundRunLedger({ now: options.now })
  const queues = new Map()
  const queueParents = new Map()
  const preparing = new Map()
  // Tasks that run beside the game's background work (the stage director): a game-wide cancel and the
  // game's progress leave them alone; only a cancel naming the task stops them.
  const parallelTasks = new Set(options.parallelTasks || [])

  const now = typeof options.now === 'function' ? options.now : Date.now
  const idleMs = Number.isSafeInteger(options.residentIdleMs) && options.residentIdleMs > 0 ? options.residentIdleMs : 5 * 60 * 1000
  const maxResidents = Number.isSafeInteger(options.maxResidentSessions) && options.maxResidentSessions > 0 ? options.maxResidentSessions : 8
  const rotationOptions = {
    ...(options.maxBackgroundSessionEvents !== undefined ? { maxEvents: options.maxBackgroundSessionEvents } : {}),
    ...(options.compactBackgroundRotationEvents !== undefined ? { compactThreshold: options.compactBackgroundRotationEvents } : {}),
    ...(options.rotationCarryoverMaxMessages !== undefined ? { maxMessages: options.rotationCarryoverMaxMessages } : {})
  }
  const releasing = new Map()
  let reapTimer, reaping, stopped = false

  function scheduleReap() {
    clearTimeout(reapTimer)
    if (stopped || reaping) return
    const time = now()
    const delays = [...residentHandles.entries()].filter(([id, item]) => !activeSessions.has(id) && !queues.has(item.queueKey) && !releasing.has(id))
      .map(([, item]) => Math.max(0, (item.retryAt || 0) - time, residentHandles.size > maxResidents ? 0 : item.lastUsedAt + idleMs - time))
    if (!delays.length) return
    reapTimer = setTimeout(() => { void reapIdle().catch(error => console.warn('dsh-tavern: 空闲后台回收失败', error)) }, Math.min(...delays))
    reapTimer.unref?.()
  }

  function stopSharedWork(state) {
    state.sharedRequest = null
    state.sharedAnchor = null
    if (state.sharedWork) state.progress?.cancel()
  }

  async function releaseResident(id, resident, { forceDispose = false } = {}) {
    if (releasing.has(id)) {
      await releasing.get(id)
      if (!forceDispose || residentHandles.get(id) !== resident) return
    }
    const pending = Promise.resolve().then(async () => {
      try {
        stopSharedWork(resident.state)
        if (resident.state.sharedWork) await resident.state.sharedWork.catch(() => {})
        if (typeof options.flushSession === 'function') {
          try { await options.flushSession(resident.handle.agent.session) }
          catch (flushError) {
            if (!forceDispose) throw flushError
            console.warn('dsh-tavern: 停止后台 Agent 前刷新会话失败，继续释放句柄', id, flushError)
          }
        }
        await resident.handle.dispose()
        if (residentHandles.get(id) === resident) {
          residentHandles.delete(id)
          requestSessions.delete(id)
          requestContexts.delete(id)
        }
      } catch (error) {
        // Keep ownership on failed durability/teardown and retry later, not in a hot loop.
        resident.retryAt = now() + 60000
        console.warn('dsh-tavern: 释放空闲后台 Agent 失败', id, error)
      }
    })
    releasing.set(id, pending)
    try { await pending } finally { if (releasing.get(id) === pending) releasing.delete(id) }
  }

  function reapIdle() {
    if (reaping) return reaping
    clearTimeout(reapTimer)
    reaping = (async () => {
      const candidates = [...residentHandles.entries()].sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
      for (const [id, resident] of candidates) {
        if (stopped || queues.has(resident.queueKey) || activeSessions.has(id)) continue
        await enqueue(resident.queueKey, resident.parentSessionId, async () => {
          if (stopped || residentHandles.get(id) !== resident || activeSessions.has(id) || (resident.retryAt || 0) > now()) return
          const superseded = residentSessionByParent.get(resident.key) !== id
          if (superseded || residentHandles.size > maxResidents || now() - resident.lastUsedAt >= idleMs) await releaseResident(id, resident)
        })
      }
    })().finally(() => { reaping = null; scheduleReap() })
    return reaping
  }

  // The resident member a persistent task runs on (background-members.js): the plugin member it
  // names, else its built-in one, else 书记.
  function memberFor(input) {
    if (input.writingPreparation) return 'writing-preparation'
    if (input.actor) return 'game-mode:' + input.actor.key
    return (pluginMember(input.member) && input.member) || memberOf(input.task) || 'background'
  }

  // One queue per member: its tasks share one Session, so they run one at a time.
  function queueKey(input) {
    return memberQueueKey(str(input.sessionId), memberFor(input))
  }

  const memberQueueKey = (parent, member) => member === 'background' ? parent : JSON.stringify([parent, member])

  function residentKey(input) {
    return JSON.stringify([str(input.sessionId), memberFor(input)])
  }

  async function retireDisplacedSession(id, parentId, { notify = true } = {}) {
    if (!id || !parentId) return
    abandonedSessions.add(id)
    try { await options.retirement?.retire(id, parentId) }
    catch (retireError) { console.warn('dsh-tavern: 替代退休旧后台会话状态保存失败', id, retireError) }
    if (notify) {
      options.onRetired?.(id, parentId)
      void options.retirement?.prune?.(parentId)?.catch?.(() => {})
    }
  }

  async function releaseSuperseded(key) {
    for (const [id, resident] of residentHandles) {
      if (resident.key !== key || residentSessionByParent.get(key) === id || activeSessions.has(id)) continue
      if ((resident.retryAt || 0) <= now()) {
        await releaseResident(id, resident)
        if (abandonedSessions.has(id)) {
          options.onRetired?.(id, resident.parentSessionId)
          void options.retirement?.prune?.(resident.parentSessionId)?.catch?.(() => {})
        }
      }
    }
  }

  function descriptorFor(input, persistent) {
    if (input.writingPreparation) return WRITING_PREPARATION_DESCRIPTOR
    if (input.actor) return subagentDescriptor({ mode: 'continuable', provider: 'dsh-tavern-plugin-member-v1', label: input.actor.title })
    const member = persistent ? pluginMember(input.member) : null
    if (member) return subagentDescriptor({ mode: 'continuable', provider: 'dsh-tavern-plugin-member-v1', label: '插件成员：' + member.name })
    if (input.task === 'polish') return subagentDescriptor({ mode: 'continuable', provider: 'dsh-tavern-polish', label: '正文精修', agentProvider: input.selection.provider, agentModel: input.selection.model, persona: '只审读正文，通过精修工具逐处提交修改。' })
    if (input.task === 'stage-director') return STAGE_DIRECTOR_DESCRIPTOR
    if (input.task === 'character-design') return subagentDescriptor({ mode: 'one-shot', provider: LEGACY_BACKGROUND_PROVIDER, label: '人物设计' })
    if (input.task === 'plugin') return subagentDescriptor({ mode: 'one-shot', provider: LEGACY_BACKGROUND_PROVIDER, label: str(input.title).slice(0, 60) || ('插件任务' + (input.pluginName ? '：' + String(input.pluginName).slice(0, 60) : '')) })
    if (!persistent) return subagentDescriptor({ mode: 'one-shot', provider: LEGACY_BACKGROUND_PROVIDER, label: '候选研究' })
    return subagentDescriptor({
      mode: 'continuable',
      provider: BACKGROUND_PROVIDER,
      label: '酒馆后台 Agent',
      agentProvider: input.selection.provider,
      agentModel: input.selection.model,
      persona: '共享剧情背景，承担世界书召回、状态结算与候选生成。'
    })
  }

  async function execute(input) {
    const parentSessionId = str(input.sessionId)
    if (isStopping(parentSessionId)) throw stopAbortError()
    const stopController = new AbortController()
    let resolveFlight
    const flight = {
      parentSessionId,
      traceSessionId: '',
      created: [],
      controller: stopController,
      done: new Promise(resolve => { resolveFlight = resolve })
    }
    inFlightExecutions.add(flight)
    const stopSignal = input.signal ? AbortSignal.any([input.signal, stopController.signal]) : stopController.signal
    try {
      // Resolve after the queue admits this task, then keep that selection fixed
      // through every step of the task, even if the game setting changes meanwhile.
      if (options.resolveModelSelection) {
        input = { ...input, selection: await options.resolveModelSelection(input) }
      }
      input.runRecord?.start(input.selection)
      const parent = agents.get(input.sessionId)
      if (parent === undefined || parent.session === undefined) throw new Error('无法创建后台 Agent：前台会话不可用')
      if (typeof options.prepareSharedContext === 'function') {
        const controller = new AbortController()
        const signal = AbortSignal.any([stopSignal, controller.signal])
        preparing.set(controller, input)
        try {
          await options.prepareSharedContext({ ...input, signal })
          signal.throwIfAborted()
        } catch (error) {
          signal.throwIfAborted()
          console.warn('dsh-tavern: 共享后台准备失败', error?.message || error)
        } finally { preparing.delete(controller) }
      }
      const runtimeInput = Object.assign({}, input)
      // Read capabilities are an optional part of the task contract: a task without them runs as before.
      const readCapability = await task.resolveReadCapability?.(input) ?? null
      runtimeInput.worldbookSkillsEnabled = !['stage-director', 'polish'].includes(input.task) && input.ownPrefix !== true && Boolean(await options.resolveWorldbookSkills?.(input))
      // The game's web search setting, unless the task rules it out (style reference, worldbook
      // filter: paid, slow, and what they look for is not on the open web).
      const inheritSearch = input.task === 'plugin' && input.inheritWebSearch === true
      if (options.resolveWebSearch && input.task !== 'polish' && (input.ownPrefix !== true || inheritSearch) && input.webSearchEnabled !== false) {
        runtimeInput.webSearchEnabled = await options.resolveWebSearch(input)
      } else if (input.ownPrefix === true) {
        runtimeInput.webSearchEnabled = false
      }
      const persistent = input.persistent === true
      const startOver = input.newSession === true || input.startOverAfterRewindFailure === true
      const requestedSessionId = startOver ? '' : str(persistent && typeof input.resolvePersistentSessionId === 'function'
        ? await input.resolvePersistentSessionId() : input.persistentSessionId)
      // Only game-mode member conversations supply both a conversation and a V4 node boundary.
      const gameConversation = input.task === 'plugin' && input.continueOwnConversation && input.rewindFormatVersion === 4 && Number.isSafeInteger(input.rewindTo)
      const key = residentKey(input)
      // Only 书记's Session is bound in the save and may need a fresh one after a rewind.
      const needsSession = persistent && memberFor(input) === 'background' && typeof options.needsNewBackgroundSession === 'function'
        && await options.needsNewBackgroundSession(input.sessionId)
      const residentSessionId = startOver || needsSession && requestedSessionId === '' ? '' : str(residentSessionByParent.get(key))
      let traceSessionId = requestedSessionId || (persistent ? residentSessionId : '') || makeId()
      const abandoned = abandonedSessions.has(traceSessionId) || Boolean(await options.retirement?.isRetired(traceSessionId))
      if (abandoned) traceSessionId = makeId()
      flight.traceSessionId = traceSessionId
      const descriptor = descriptorFor(input, persistent)
      const parentDepth = Number(parent.session.header && parent.session.header.delegationDepth)
      const requestedMaxTokens = Number(input.maxTokens)
      const maxTokens = Number.isSafeInteger(requestedMaxTokens) && requestedMaxTokens > 0
        ? requestedMaxTokens
        : maximumBackgroundTokens(input.selection)
      const agentOptions = {
        provider: input.selection.provider,
        model: input.selection.model,
        ...(maxTokens === undefined ? {} : { maxTokens }),
        ...(input.selection.reasoningEffort === undefined ? {} : { reasoningEffort: input.selection.reasoningEffort })
      }
      const conversation = !persistent ? conversations.get(input.conversation) : undefined
      if (input.conversation !== undefined && !persistent && conversation === undefined) throw new Error('后台对话已结束')
      if (conversation && !conversation.parentSessionId) conversation.parentSessionId = parentSessionId
      if (conversation?.handle) {
        traceSessionId = conversation.traceSessionId
        flight.traceSessionId = traceSessionId
      }
      if (stopController.signal.aborted || isStopping(parentSessionId) || isStopping(traceSessionId)) throw stopAbortError()
      if (activeSessions.has(traceSessionId)) throw new Error('后台 Agent 正在执行任务')
      let resident = persistent ? residentHandles.get(traceSessionId) : conversation?.handle ? conversation : undefined
      if (resident !== undefined && persistent && resident.key !== key) {
        throw new Error('同一个常驻后台 Agent 不能绑定到不同前台会话或任务类型')
      }
      let handle = resident && resident.handle
      let state = resident && resident.state
      let rebuilt = false
      if (handle === undefined) {
        state = { input: runtimeInput, ctx: null, readCapability }
        try {
          if (!abandoned && (requestedSessionId !== '' || (persistent && residentSessionId !== ''))) {
            if (typeof agents.resume !== 'function') throw new Error('当前 DSH 不支持恢复持久后台 Agent')
            const closing = closingSessions.get(traceSessionId)
            if (closing) await finishClosing(traceSessionId, closing)
            try {
              handle = await agents.resume({
                resumeSessionId: traceSessionId,
                agentOptions,
                setup: task.setup(state, descriptor, false)
              })
            } catch (error) {
              const corrupted = corruptedStoredSession(error) || (input.writingPreparation && corruptedWritingToolLog(error))
              if (!missingSession(error) && !corrupted) throw error
              if (corrupted) {
                const corruptedId = traceSessionId
                abandonedSessions.add(corruptedId)
                if (residentSessionByParent.get(key) === corruptedId) residentSessionByParent.delete(key)
                if (persistent && !gameConversation) await retireDisplacedSession(corruptedId, parentSessionId)
                console.warn(`dsh-tavern: 持久后台会话 ${corruptedId} 校验失败，已放弃并自动重建：${str(error.message || error)}`)
              }
              handle = undefined
              traceSessionId = makeId()
              flight.traceSessionId = traceSessionId
            }
            if (handle !== undefined) {
              const session = handle.agent.session
              const savedDescriptor = sessionEvents(session).find(event => matchesEventType(event, 'subagent/descriptor'))?.data
              const savedParent = session.header?.parentSession
              if (savedParent && savedParent !== parent.id || savedDescriptor &&
                (savedDescriptor.provider === 'dsh-tavern-image'
                  || (savedDescriptor.provider === 'dsh-tavern-polish') !== (input.task === 'polish')
                  || (savedDescriptor.provider === WRITING_PREPARATION_PROVIDER) !== Boolean(input.writingPreparation))) {
                await closeHandle(traceSessionId, parentSessionId, handle)
                throw new Error('持久后台 Agent 的父会话或任务类型不匹配，未创建替代会话')
              }
              if (savedDescriptor && STALE_BACKGROUND_PROVIDERS.has(savedDescriptor.provider)) {
                const staleId = traceSessionId
                await closeHandle(staleId, parentSessionId, handle)
                handle = undefined
                if (residentSessionByParent.get(key) === staleId) residentSessionByParent.delete(key)
                if (persistent && !gameConversation) await retireDisplacedSession(staleId, parentSessionId)
                traceSessionId = makeId()
                flight.traceSessionId = traceSessionId
              }
            }
          }
          if (handle === undefined) {
            if (stopController.signal.aborted || isStopping(parentSessionId) || isStopping(traceSessionId)) throw stopAbortError()
            // A game node naming a log this profile does not have (an imported save, a log retired before
            // stopping kept it) starts the member over instead of locking the game.
            rebuilt = gameConversation
            // A resumed handle may already have run setup before being discarded.
            // Tool registrations and their cache belong to that handle's context.
            state = { input: runtimeInput, ctx: null, readCapability }
            const meta = {
              parentSession: parent.id,
              origin: 'subagent',
              delegationDepth: Number.isSafeInteger(parentDepth) && parentDepth >= 0 ? parentDepth + 1 : 1,
              ...(agentPreset === '' ? {} : { agentPreset })
            }
            const cwd = str(parent.session.header && parent.session.header.cwd)
            if (cwd !== '') meta.cwd = cwd
            handle = await agents.create({
              sessionId: traceSessionId,
              meta,
              agentOptions,
              setup: task.setup(state, descriptor, false)
            })
            flight.created.push(handle.agent.session.header)
            // Publish identity before the first model turn, including failed starts.
            appendSessionEvent(handle.agent.session, 'subagent/descriptor', descriptor)
          }
        } catch (error) {
          const wrapped = traceError(error, traceSessionId, input.task)
          if (handle === undefined) {
            wrapped.attemptedTraceSessionId = traceSessionId
            wrapped.traceSessionId = ''
          }
          throw wrapped
        }
        catalogChild(parent, handle.agent.session, descriptor)
        if (conversation) Object.assign(conversation, { handle, state, traceSessionId, parentSessionId })
        if (persistent) {
          const previousResidentId = residentSessionByParent.get(key)
          resident = { handle, state, parentSessionId, key, queueKey: queueKey(input), lastUsedAt: now() }
          residentHandles.set(traceSessionId, resident)
          residentSessionByParent.set(key, traceSessionId)
          if (!gameConversation && previousResidentId && previousResidentId !== traceSessionId && !activeSessions.has(previousResidentId)) {
            await retireDisplacedSession(previousResidentId, parentSessionId, { notify: !residentHandles.has(previousResidentId) })
          }
        }
      }
      // A failed preparation can leave the assistant call in the trace before DSH rejects its receipt.
      // Keep that trace for diagnosis, but never resume its tool batch or send it back to a provider.
      if (persistent && input.writingPreparation && !startOver && hasInvalidWritingToolCall(handle.agent.session)) {
        abandonedSessions.add(traceSessionId)
        residentHandles.delete(traceSessionId)
        if (residentSessionByParent.get(key) === traceSessionId) residentSessionByParent.delete(key)
        requestContexts.delete(traceSessionId)
        requestSessions.delete(traceSessionId)
        try { await closeHandle(traceSessionId, parentSessionId, handle) }
        catch (error) { console.warn('dsh-tavern: 无法释放有无效工具调用的白手套会话', traceSessionId, error?.message || error) }
        await retireDisplacedSession(traceSessionId, parentSessionId)
        return await execute({ ...input, newSession: true })
      }
      let taskInput = input
      // Restore before rotation so carryover comes from the selected branch.
      if (rebuilt) {
        if (input.rewindTo >= 0) console.warn('dsh-tavern: 玩法成员对话记录在本机不可用，从头开始', input.member, input.rewindTo)
        taskInput = { ...input, rewindTo: undefined }
      } else if (gameConversation && input.rewindTo >= 0) {
        resumeGameConversation(handle.agent.session, input.rewindTo, handle.agent)
        taskInput = { ...input, rewindTo: undefined }
      }
      // 常驻后台轨迹过长或已完成压缩且累积过多旧事件时，物理换轨到全新短 Session，
      // 迁移当前模型可见的有效 Surface 并退休释放旧句柄，避免单条 JSONL 无限增长。
      if (persistent && !startOver && !conversation && input.undoLastTask !== true
        && handle?.agent?.session && shouldRotateBackgroundSession(handle.agent.session, rotationOptions)) {
        const oldTraceSessionId = traceSessionId
        const oldHandle = handle
        const oldSession = oldHandle.agent.session
        const nextTraceSessionId = makeId()
        const nextState = { input: runtimeInput, ctx: null, readCapability }
        let nextHandle
        try {
          const carryover = extractBackgroundCarryover(oldSession, {
            boundary: taskInput.rewindTo,
            formatVersion: input.rewindFormatVersion || 4,
            ...(rotationOptions.maxMessages !== undefined ? { maxMessages: rotationOptions.maxMessages } : {})
          })
          const meta = {
            parentSession: parent.id,
            origin: 'subagent',
            delegationDepth: Number.isSafeInteger(parentDepth) && parentDepth >= 0 ? parentDepth + 1 : 1,
            ...(agentPreset === '' ? {} : { agentPreset })
          }
          const cwd = str(parent.session.header && parent.session.header.cwd)
          if (cwd !== '') meta.cwd = cwd
          nextHandle = await agents.create({
            sessionId: nextTraceSessionId,
            meta,
            agentOptions,
            setup: task.setup(nextState, descriptor, false)
          })
          flight.created.push(nextHandle.agent.session.header)
          appendSessionEvent(nextHandle.agent.session, 'subagent/descriptor', descriptor)
          seedRotatedBackgroundSession(nextHandle.agent.session, nextHandle.agent, carryover)
          catalogChild(parent, nextHandle.agent.session, descriptor)
          const nextResident = { handle: nextHandle, state: nextState, parentSessionId, key, queueKey: queueKey(input), lastUsedAt: now() }
          residentHandles.set(nextTraceSessionId, nextResident)
          residentSessionByParent.set(key, nextTraceSessionId)
          if (gameConversation) {
            // A save or undo node can still name this log. Close its handle without retiring the log.
            await releaseResident(oldTraceSessionId, resident)
          } else {
            abandonedSessions.add(oldTraceSessionId)
            residentHandles.delete(oldTraceSessionId)
            requestContexts.delete(oldTraceSessionId)
            requestSessions.delete(oldTraceSessionId)
            try { await options.retirement?.retire(oldTraceSessionId, parentSessionId) }
            catch (retireError) { console.warn('dsh-tavern: 换轨退休旧后台会话状态保存失败', oldTraceSessionId, retireError) }
            void closeDetachedHandle(oldTraceSessionId, parentSessionId, oldHandle).then(() => {
              options.onRetired?.(oldTraceSessionId, parentSessionId)
              return options.retirement?.prune?.(parentSessionId)
            }).catch(error => console.warn('dsh-tavern: 换轨释放旧后台会话失败', oldTraceSessionId, error))
          }
          handle = nextHandle
          state = nextState
          traceSessionId = nextTraceSessionId
          flight.traceSessionId = traceSessionId
          resident = nextResident
          if (input.rewindTo !== undefined) taskInput = { ...input, rewindTo: undefined }
        } catch (rotationError) {
          console.warn('dsh-tavern: 后台会话换轨失败，继续使用原会话', oldTraceSessionId, rotationError?.message || rotationError)
          if (nextHandle) {
            try { await closeHandle(nextTraceSessionId, parentSessionId, nextHandle) }
            catch (error) { console.warn('dsh-tavern: 无法释放换轨失败的后台会话', nextTraceSessionId, error) }
          }
        }
      }
      if ((state.readCapability?.key ?? null) !== (readCapability?.key ?? null)) {
        state.sharedRequest = null
        state.sharedAnchor = null
        for (const dispose of (state.stableToolDisposers || []).slice().reverse()) await dispose()
        state.stableToolDisposers = null
        state.readCapability = readCapability
      }
      state.input = runtimeInput
      if (state.modelSelection) state.modelSelection.current = { ...input.selection }
      // 0.2.2 installModelSelection no longer reads the caller's mutable selection:
      // it only adds the switch notice. A reused resident Agent keeps its old
      // model/selection event otherwise, so record the new one before its next step.
      applyAgentModelSelection(handle?.agent, input.selection)
      state.refreshConfiguredTools?.()
      activeSessions.add(traceSessionId)
      requestSessions.set(traceSessionId, handle.agent.session)
      requestContexts.set(traceSessionId, {
        scope: 'background',
        worldbookSkillsEnabled: runtimeInput.worldbookSkillsEnabled,
        webSearchEnabled: !['stage-director', 'polish'].includes(input.task) && runtimeInput.webSearchEnabled === true,
        parentSessionId,
        selection: { ...input.selection },
        maxTokens,
        ...(input.actor ? { gameModeActor: true, compactionPrompt: input.compactionPrompt } : {}),
        operationId: str(input.operationId),
        ...(input.contextPolicy ? { contextPolicy: input.contextPolicy } : {}),
        ...(input.writingPreparation ? { writingPreparation: input.writingPreparation } : {}),
        ...(input.frozenBackground ? { frozenBackground: { policy: input.frozenBackground.policy, historical: input.frozenBackground.historical, binding: input.frozenBackground.binding } } : {}),
        task: str(input.task) || 'background',
        // Dev diagnostics: the streaming director window this request stages (request log).
        ...(input.window ? { window: { first: input.window.first, through: input.window.through } } : {}),
        turn: Math.max(0, Number(input.turn) || 0)
      })
      input.runRecord?.bind(traceSessionId)
      try {
        if (stopController.signal.aborted || isStopping(parentSessionId) || isStopping(traceSessionId)) throw stopAbortError()
        const result = await task.execute({ agent: handle.agent, state, traceSessionId, persistent }, {
          ...taskInput,
          signal: stopSignal,
          async onSharedContextUnavailable() {
            // Anchor resolution can revoke an optional binding after setup froze its tools.
            state.sharedRequest = null
            state.sharedAnchor = null
            if (!state.readCapability) return
            for (const dispose of (state.stableToolDisposers || []).slice().reverse()) await dispose()
            state.stableToolDisposers = null
            state.readCapability = null
            state.refreshConfiguredTools?.()
          }
        })
        stopController.signal.throwIfAborted()
        if (state.sharedRequest && !state.abandoned && !stopSignal.aborted) {
          try {
            await task.checkReadCapability?.(state)
            input.capture.anchor = structuredClone(state.sharedRequest.anchor)
          } catch { /* Revocation suppresses readiness, not the completed normal task. */ }
        }
        return result
      } catch (error) {
        // Discarding all task history equals starting a new session. Some hosts
        // (an unpatched DSH) cannot replace surface messages; never strand every
        // later task on that. The old session is retired, not reused.
        if (error?.code !== 'BACKGROUND_REWIND_FAILED' || input.rewindTo !== -1 || !persistent || startOver) throw error
        console.warn('dsh-tavern: 后台历史无法回退，改用新的后台会话', traceSessionId, error.cause || error)
        state.abandoned = true
      } finally {
        activeSessions.delete(traceSessionId)
        if (state.abandoned && gameConversation) {
          // Stopped or timed out: game nodes still name this log, so it is closed, not retired; the next
          // action resumes it from disk and cuts it back to its node.
          residentHandles.delete(traceSessionId)
          if (residentSessionByParent.get(key) === traceSessionId) residentSessionByParent.delete(key)
          requestContexts.delete(traceSessionId); requestSessions.delete(traceSessionId)
          void closeDetachedHandle(traceSessionId, parentSessionId, handle)
            .catch(error => console.warn('dsh-tavern: 玩法成员对话释放失败', traceSessionId, error))
        } else if (state.abandoned) {
          // Never reuse a provider consumer that may ignore cancellation.
          abandonedSessions.add(traceSessionId)
          try { if (persistent) await options.retirement?.retire(traceSessionId, parentSessionId) }
          catch (error) { console.warn('dsh-tavern: 后台会话退休状态保存失败', traceSessionId, error) }
          residentHandles.delete(traceSessionId)
          if (residentSessionByParent.get(key) === traceSessionId) residentSessionByParent.delete(key)
          requestContexts.delete(traceSessionId); requestSessions.delete(traceSessionId)
          if (conversation?.handle === handle) Object.assign(conversation, { handle: undefined, state: undefined })
          void closeDetachedHandle(traceSessionId, parentSessionId, handle).then(() => {
            if (persistent) {
              options.onRetired?.(traceSessionId, parentSessionId)
              return options.retirement?.prune?.(parentSessionId)
            }
          }).catch(error => console.warn('dsh-tavern: 退休后台会话释放失败', traceSessionId, error))
        } else if (conversation && !conversation.closed) {
          // The next run of this conversation continues the same native session.
        } else if (!persistent) {
          requestContexts.delete(traceSessionId)
          requestSessions.delete(traceSessionId)
          await closeHandle(traceSessionId, parentSessionId, handle)
        } else { resident.lastUsedAt = now(); await releaseSuperseded(key) }
      }
      return await execute({ ...input, persistentSessionId: '', resolvePersistentSessionId: undefined, startOverAfterRewindFailure: true })
    } finally {
      inFlightExecutions.delete(flight)
      resolveFlight()
    }
  }

  function enqueue(key, parent, work) {
    const previous = queues.get(key) || Promise.resolve()
    const current = previous.catch(function () {}).then(work)
    queues.set(key, current)
    queueParents.set(key, parent)
    return current.finally(function () {
      if (queues.get(key) === current) { queues.delete(key); queueParents.delete(key) }
      scheduleReap()
    })
  }

  function run(input) {
    if (stopped) return Promise.reject(new Error('后台 Agent 管理器已关闭'))
    if (isStopping(str(input.sessionId))) return Promise.reject(stopAbortError())
    const record = runs.begin({ ...input, member: input.persistent === true ? memberFor(input) : '' })
    input = { ...input, runRecord: record, capture: {} }
    const work = input.persistent !== true ? execute(input) : enqueue(queueKey(input), str(input.sessionId), () => {
      if (stopped) throw new Error('后台 Agent 管理器已关闭')
      return execute(input)
    })
    // Every run's end is announced (任务完成), so other work can follow it.
    const finished = status => options.onRunFinished?.({ sessionId: str(input.sessionId), task: str(input.task), plugin: str(input.pluginName),
      member: input.persistent === true ? memberFor(input) : '', turn: Math.max(0, Number(input.turn) || 0), status,
      ...(status === 'completed' && input.capture.anchor ? { data: { sharedContext: { anchor: input.capture.anchor } } } : {}) })
    function complete(result) {
      record.finish()
      finished('completed')
      return result
    }
    function fail(error) {
      const aborted = input.signal?.aborted === true
      const cancelled = aborted || error?.name === 'AbortError'
      const reason = input.validateResult && aborted ? input.signal.reason : error
      record.fail(reason, cancelled)
      finished(cancelled ? 'cancelled' : 'failed')
      throw reason
    }
    // `work` includes session cleanup. Commit one decision for both the event and
    // the returned result, since event listeners can change the state themselves.
    const finalize = input.validateResult ? async result => {
      try {
        input.signal?.throwIfAborted()
        await input.validateResult()
        input.signal?.throwIfAborted()
      } catch (error) { return fail(error) }
      return complete(result)
    } : complete
    return work.then(finalize, fail)
  }

  // The resident background session's queue drained, and the anchor of its last captured shared request (or null).
  const idle = sessionId => (queues.get(str(sessionId)) || Promise.resolve()).catch(() => {})
  function sharedAnchor(sessionId) {
    const id = residentSessionByParent.get(JSON.stringify([str(sessionId), 'background']))
    const anchor = !releasing.has(id) && residentHandles.get(id)?.state?.sharedRequest?.anchor
    return anchor ? structuredClone(anchor) : null
  }
  async function runSharedTask({ sessionId, anchor, instruction, signal }) {
    if (typeof instruction !== 'string' || !instruction.trim()) throw new TypeError('instruction 必须是非空字符串')
    return enqueue(str(sessionId), str(sessionId), async () => {
      signal?.throwIfAborted()
      if (stopped) throw new Error('后台 Agent 管理器已关闭')
      if (isStopping(str(sessionId))) throw stopAbortError()
      if (options.allowRun && !await options.allowRun({ sessionId, anchor })) {
        throw Object.assign(new Error('本局插件已关闭后台智能体'), { code: 'TAVERN_BACKGROUND_DISABLED' })
      }
      const id = residentSessionByParent.get(JSON.stringify([str(sessionId), 'background']))
      if (isStopping(str(id))) throw stopAbortError()
      const resident = residentHandles.get(id)
      const state = resident?.state
      if (state) await task.checkReadCapability?.(state)
      const saved = !releasing.has(id) && state?.sharedRequest?.anchor
      if (!saved || !anchor || saved.branchId !== anchor.branchId || saved.turn !== anchor.turn || saved.textVersion !== anchor.textVersion) {
        throw Object.assign(new Error('没有与正文锚点匹配的共享后台请求快照'), { code: 'TAVERN_SHARED_SNAPSHOT_UNAVAILABLE' })
      }
      activeSessions.add(id)
      try {
        state.sharedWork = task.runSharedTask(state, { instruction, signal })
        return await state.sharedWork
      } finally {
        state.sharedWork = null
        activeSessions.delete(id)
        resident.lastUsedAt = now()
      }
    })
  }

  // An opaque token for run({conversation}); close() releases the native session once idle.
  function conversation() {
    const entry = { closed: false }
    const token = Object.freeze({ close: () => closeConversation(token, entry) })
    conversations.set(token, entry)
    return token
  }

  async function closeConversation(token, entry) {
    if (entry.closed) {
      const closing = closingSessions.get(entry.traceSessionId)
      if (closing) await finishClosing(entry.traceSessionId, closing)
      return
    }
    conversations.delete(token)
    entry.closed = true
    if (!entry.handle || activeSessions.has(entry.traceSessionId)) return
    const handle = entry.handle
    entry.handle = undefined
    requestContexts.delete(entry.traceSessionId)
    requestSessions.delete(entry.traceSessionId)
    await closeHandle(entry.traceSessionId, entry.parentSessionId, handle)
  }

  function owns(sessionId) {
    const id = str(sessionId)
    return activeSessions.has(id) || residentHandles.has(id)
  }

  function requestContext(sessionId) {
    return requestContexts.get(str(sessionId)) || null
  }

  function requestSession(sessionId) {
    return requestSessions.get(str(sessionId)) || null
  }

  async function compact(input = {}) {
    const sessionId = str(input.sessionId)
    if (sessionId === '') throw new Error('缺少后台 Session ID')
    if (compactAgent === null) throw new Error('当前 DSH 没有提供后台压缩能力')
    const resident = residentHandles.get(sessionId)
    // Joint game maintenance names the parent even for a cold clerk. Standalone
    // commands share the resident queue but keep their own model routing.
    const parentSessionId = str(input.parentSessionId)
    const explicitSelection = input.selection && str(input.selection.provider) && str(input.selection.model)
      ? { provider: str(input.selection.provider), model: str(input.selection.model) }
      : null
    const owner = resident?.parentSessionId || parentSessionId
    const run = () => compactSession(sessionId, parentSessionId, input.signal, explicitSelection)
    return owner ? enqueue(resident?.queueKey || owner, owner, run) : run()
  }

  async function compactSession(sessionId, parentSessionId, signal = new AbortController().signal, explicitSelection = null) {
    if (stopped) throw new Error('后台 Agent 管理器已关闭')
    if (isStopping(sessionId) || isStopping(parentSessionId)) throw stopAbortError()
    signal.throwIfAborted()
    if (activeSessions.has(sessionId)) throw new Error('后台 Agent 正在执行任务，请等待完成后再压缩')
    const stopController = new AbortController()
    const effectiveSignal = AbortSignal.any([signal, stopController.signal])
    let resolveFlight
    const flight = {
      parentSessionId,
      traceSessionId: sessionId,
      controller: stopController,
      done: new Promise(resolve => { resolveFlight = resolve })
    }
    inFlightExecutions.add(flight)
    let handle = null
    let resident
    // Claim the id before resuming a cold session.
    activeSessions.add(sessionId)
    try {
      if (abandonedSessions.has(sessionId) || await options.retirement?.isRetired(sessionId)) throw new Error('后台会话已退休，请重试压缩')
      if (releasing.has(sessionId)) await releasing.get(sessionId)
      if (effectiveSignal.aborted || isStopping(sessionId) || isStopping(parentSessionId)) throw stopAbortError()
      resident = residentHandles.get(sessionId)
      let agent = resident?.handle?.agent || agents.get(sessionId)
      if (!agent) {
        if (typeof agents.resume !== 'function') throw new Error('当前 DSH 不支持恢复后台 Agent 进行压缩')
        handle = await agents.resume({ resumeSessionId: sessionId, ...(setupAgent === null ? {} : { setup: setupAgent }) })
        agent = handle.agent
      }
      effectiveSignal.throwIfAborted()
      if (typeof agent.whenIdle === 'function') await agent.whenIdle()
      if (!explicitSelection && (!parentSessionId || !options.resolveModelSelection)) return await compactAgent(agent, effectiveSignal)
      // Native /compact reads the previous request header. Bind the parent's current
      // choice only while this queued command runs, not to the resident's next turn.
      const previous = requestContexts.get(sessionId)
      const selection = explicitSelection || await options.resolveModelSelection({ sessionId: parentSessionId, task: 'compaction' })
      if (!selection) throw new Error('未找到可用的后台压缩模型')
      requestContexts.set(sessionId, { scope: 'background', task: 'compaction', parentSessionId: parentSessionId || sessionId, selection })
      try { return await compactAgent(agent, effectiveSignal) }
      finally {
        if (previous) requestContexts.set(sessionId, previous)
        else requestContexts.delete(sessionId)
      }
    } finally {
      try {
        if (handle !== null) await closeHandle(sessionId, parentSessionId, handle)
      } finally {
        activeSessions.delete(sessionId)
        inFlightExecutions.delete(flight)
        resolveFlight()
        if (resident) { resident.lastUsedAt = now(); await releaseSuperseded(resident.key) }
        scheduleReap()
      }
    }
  }

  async function dispose() {
    stopped = true
    for (const controller of preparing.keys()) controller.abort()
    for (const flight of inFlightExecutions) flight.controller.abort(stopAbortError())
    clearTimeout(reapTimer)
    if (reaping) await reaping
    await Promise.allSettled([...releasing.values()])
    const closures = await Promise.allSettled([...closingSessions].map(([id, entry]) => finishClosing(id, entry)))
    const residents = Array.from(residentHandles.values()).concat([...conversations.values()].filter(entry => entry.handle))
    for (const resident of residents) stopSharedWork(resident.state)
    await Promise.allSettled(residents.map(resident => resident.state.sharedWork))
    conversations.clear()
    residentHandles.clear()
    residentSessionByParent.clear()
    activeSessions.clear()
    requestContexts.clear()
    requestSessions.clear()
    const settled = await Promise.allSettled(residents.map(function (resident) { return resident.handle.dispose() }))
    const failures = [...closures, ...settled].filter(result => result.status === 'rejected').map(result => result.reason)
    if (failures.length > 0) throw new AggregateError(failures, '常驻后台 Agent 释放失败')
  }

  // `task`: only that task's runs (停止选项 stops the choices, an interrupted turn its director);
  // without it every run of the game but the parallel tasks'.
  function cancel(parentSessionId, input = {}) {
    let count = 0
    for (const [controller, pending] of preparing) {
      if (pending.sessionId !== parentSessionId || (input.task ? pending.task !== input.task : parallelTasks.has(pending.task))) continue
      controller.abort(); count++
    }
    for (const [id, resident] of residentHandles) {
      const context = requestContexts.get(id)
      if (context?.parentSessionId !== parentSessionId || (input.task ? context.task !== input.task : parallelTasks.has(context.task))) continue
      resident.state.sharedRequest = null
      resident.state.sharedAnchor = null
    }
    for (const sessionId of activeSessions) {
      const context = requestContexts.get(sessionId)
      if (context?.parentSessionId !== parentSessionId || (input.task ? context.task !== input.task : parallelTasks.has(context.task))) continue
      const agent = residentHandles.get(sessionId)?.handle?.agent || agents.get(sessionId)
      const progress=residentHandles.get(sessionId)?.state.progress
      if (progress) { progress.cancel(); count++ }
      else if (typeof agent?.cancel === 'function') { agent.cancel({ kind: 'user' }); count++ }
    }
    return count
  }

  function progress(parentSessionId) {
    for(const id of activeSessions) if(requestContexts.get(id)?.parentSessionId===parentSessionId && !parallelTasks.has(requestContexts.get(id)?.task)) {
      const snapshot=residentHandles.get(id)?.state.progress?.snapshot()
      if(snapshot) return {...snapshot,task:requestContexts.get(id).task}
    }
    return null
  }

  // A deleted game must not keep resident agents that would write its sessions back to disk.
  async function releaseFor(parentSessionId) {
    const parent = str(parentSessionId)
    const keys = new Set([parent])
    for (const [key, owner] of queueParents) if (owner === parent) keys.add(key)
    for (const resident of residentHandles.values()) {
      if (resident.parentSessionId !== parent) continue
      // A shared stream holds this queue until cancelled. Only teardown waits its turn.
      stopSharedWork(resident.state)
      keys.add(resident.queueKey)
    }
    for (const key of residentSessionByParent.keys()) {
      const [owner, member] = JSON.parse(key)
      if (owner === parent) keys.add(memberQueueKey(parent, member))
    }
    await Promise.all([...keys].map(key => enqueue(key, parent, async () => {
      for (const [id, resident] of residentHandles) {
        if (resident.parentSessionId === parent && resident.queueKey === key) await releaseResident(id, resident)
      }
      // Idle reaping preserves continuation identity. Explicit release forgets
      // it, including residents that were already evicted before this call.
      for (const [residentKey, id] of residentSessionByParent) {
        const [owner, member] = JSON.parse(residentKey)
        if (owner === parent && memberQueueKey(parent, member) === key && !residentHandles.has(id)) residentSessionByParent.delete(residentKey)
      }
    })))
    runs.forget(parent)
  }

  // Release held background/subagent handles for DSH `workspace/session-stop`
  // (`deleteSession` before reserving write locks, and `archiveSession(..., { stopActivity: true })`).
  // Unlike `releaseFor`, this preserves continuation identity (`residentSessionByParent`) and run history
  // so an archived-and-unarchived session can resume cleanly without losing game state.
  async function releaseSessions(sessionIds, { holdUntil, onLateChildren } = {}) {
    const ids = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).map(str).filter(Boolean))]
    if (!ids.length) return
    const targetSet = new Set(ids)
    const stoppedFlights = new Set()
    for (const id of ids) stoppingCounts.set(id, (stoppingCounts.get(id) || 0) + 1)
    try {
      const matchesParentOrChild = (childId, parentId) =>
        (childId !== '' && targetSet.has(childId)) || (parentId !== '' && targetSet.has(parentId))

      function cancelMatchingNow() {
        const flightWaits = []
        const stoppingChildren = new Set()
        for (const [controller, pending] of preparing) {
          if (targetSet.has(str(pending.sessionId))) controller.abort(stopAbortError())
        }
        for (const flight of inFlightExecutions) {
          if (!matchesParentOrChild(flight.traceSessionId, flight.parentSessionId)) continue
          stoppedFlights.add(flight)
          stoppingChildren.add(flight.traceSessionId)
          flight.controller.abort(stopAbortError())
          flightWaits.push(flight.done)
        }
        for (const [id, resident] of residentHandles) {
          if (!matchesParentOrChild(id, resident.parentSessionId)) continue
          stopSharedWork(resident.state)
        }
        const conversationCloses = []
        for (const [token, entry] of conversations) {
          if (!matchesParentOrChild(str(entry.traceSessionId), str(entry.parentSessionId))) continue
          if (entry.state) stopSharedWork(entry.state)
          conversationCloses.push(closeConversation(token, entry).catch(error => {
            console.warn('dsh-tavern: 停止后台对话句柄失败', entry.traceSessionId, error)
          }))
        }
        for (const sessionId of activeSessions) {
          const resident = residentHandles.get(sessionId)
          const parentId = str(resident?.parentSessionId || requestContexts.get(sessionId)?.parentSessionId)
          if (!matchesParentOrChild(sessionId, parentId)) continue
          // The flight's stop signal cancels the task and gives it a chance
          // to restore its last completed turn before the handle is released.
          if (stoppingChildren.has(sessionId) && resident?.state.progress) continue
          const agent = resident?.handle?.agent || agents.get(sessionId)
          const progress = resident?.state?.progress
          if (progress) progress.cancel()
          else if (typeof agent?.cancel === 'function') agent.cancel({ kind: 'user' })
        }
        return { flightWaits, conversationCloses }
      }

      const firstPass = cancelMatchingNow()
      const queueEntries = new Map()
      for (const id of ids) if (queues.has(id)) queueEntries.set(id, id)
      for (const [key, owner] of queueParents) if (targetSet.has(owner)) queueEntries.set(key, owner)
      for (const [id, resident] of residentHandles) {
        if (matchesParentOrChild(id, resident.parentSessionId)) {
          queueEntries.set(resident.queueKey, resident.parentSessionId)
        }
      }

      await Promise.all([
        holdUntil,
        Promise.allSettled(firstPass.flightWaits),
        Promise.allSettled(firstPass.conversationCloses),
        ...[...queueEntries.entries()].map(([key, owner]) => enqueue(key, owner, async () => {
          for (const [id, resident] of [...residentHandles.entries()]) {
            if (resident.queueKey === key && matchesParentOrChild(id, resident.parentSessionId)) {
              await releaseResident(id, resident, { forceDispose: true })
            }
          }
        }))
      ])

      // Second sweep catches any handle materialized while the first pass was draining.
      const secondPass = cancelMatchingNow()
      const remainingResidents = [...residentHandles.entries()].filter(([id, resident]) => matchesParentOrChild(id, resident.parentSessionId))
      if (secondPass.flightWaits.length || secondPass.conversationCloses.length || remainingResidents.length) {
        await Promise.all([
          Promise.allSettled(secondPass.flightWaits),
          Promise.allSettled(secondPass.conversationCloses),
          ...remainingResidents.map(([id, resident]) => {
            return releaseResident(id, resident, { forceDispose: true })
          })
        ])
      }

      const pendingTeardown = [...closingSessions].filter(([id, entry]) => matchesParentOrChild(id, entry.parentSessionId))
      const results = await Promise.allSettled(pendingTeardown.map(([id, entry]) => finishClosing(id, entry)))
      const failures = results.filter(result => result.status === 'rejected').map(result => result.reason)
      if ([...residentHandles].some(([id, resident]) => matchesParentOrChild(id, resident.parentSessionId))) {
        failures.push(new Error('后台 Agent 仍持有已停止的会话'))
      }
      // The host took its deletion snapshot before asking us to stop. Report
      // native children created by flights that were still running at that point.
      const lateChildren = [...stoppedFlights].flatMap(flight => flight.created || [])
        .filter(header => targetSet.has(header?.parentSession) && !targetSet.has(header.id))
      if (lateChildren.length) await onLateChildren?.(lateChildren)
      if (failures.length) throw new AggregateError(failures, '释放已停止会话的后台句柄失败')
    } finally {
      for (const id of ids) {
        const next = (stoppingCounts.get(id) || 1) - 1
        if (next > 0) stoppingCounts.set(id, next)
        else stoppingCounts.delete(id)
      }
    }
  }
  return Object.freeze({ progress, runs: gameId => runs.list(gameId), discardRun: target => runs.discard(target), noteLock: event => runs.lock(event), locks: gameId => runs.locks(gameId), run, runSharedTask, idle, sharedAnchor, conversation, owns, requestContext, activeRequestContext: id => activeSessions.has(str(id)) ? requestContext(id) : null, requestSession, compact, cancel, reapIdle, dispose, releaseFor, releaseSessions, cataloguedChildrenOf, forgetNativeChildren })
}
