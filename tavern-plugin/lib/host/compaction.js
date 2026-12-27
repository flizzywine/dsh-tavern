import { randomUUID } from 'node:crypto'
import { resolveAgentCompaction } from '../agent-compaction.js'
import { contextCompactionPolicy, createAutoCompaction, installCompactionPolicy } from '../domain/auto-compaction.js'
import { boundedCompaction, summarizeNativeCompaction } from '../domain/bounded-compaction.js'
import { compactBackgroundIfNeeded, measureBackgroundBudget } from '../domain/background-compaction.js'
import { TIMELINE_MEMBERS, participantOf } from '../domain/background-members.js'
import { chatHistoryFullyRetained, compactChatHistory, measureChatContextPressure } from '../domain/chat-compaction.js'
import { compactionFailureMessage } from '../domain/compaction-failure.js'
import { warnCompactionPressureOnce } from '../domain/compaction-pressure-guard.js'
import { wholeTurnCompactionRange } from '../domain/context-turns.js'
import { compactForegroundIfNeeded } from '../domain/foreground-compaction.js'
import { isPreviewHost } from '../domain/host-compatibility.js'
import { sessionEvents } from '../domain/session-events.js'
import { RETAINED_ROUNDS_WINDOW_SHARE, STORY_VOLUMES_WINDOW_SHARE, estimateStoryTokens } from '../domain/story-compaction.js'
import { compactWholeTurnsNow } from '../domain/whole-turn-maintenance.js'
import { withHostAgent } from './sessions.js'

function str(v) {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

export function installTavernCompaction(ctx, {
  agentRegistry,
  hostCompatibility,
  modelSelection,
  foregroundSessionHost,
  wholeReads,
  readTavernSettings,
  runtimePrompt,
  chatForSession,
  chatHeaderForSession,
  sessionStateForSession,
  taskStateReader,
  chatPersistence,
  updateChat,
  updateChatHeader,
  sessionSignals,
  storyEvents,
  backgroundTasks,
  backgroundAgentRunner,
  getPluginApi,
  queueSettlement,
}) {
  const preview = isPreviewHost(hostCompatibility)
  const compactionTimers = new Map()
  const compactionAbort = new AbortController()
  const overflowingCompactions = new Set()
  const pendingCompactionMessages = new WeakMap()
  const checkedCompactionPressure = new WeakSet()
  const compactionDisposers = new Set()
  const storyBackgroundSessions = new Map()
  const collectedCompactionEngines = new FinalizationRegistry(dispose => compactionDisposers.delete(dispose))

  ctx.effect(() => () => {
    compactionAbort.abort()
    for (const timer of compactionTimers.values()) clearTimeout(timer)
    for (const dispose of compactionDisposers) {
      collectedCompactionEngines.unregister(dispose)
      dispose()
    }
    compactionDisposers.clear()
  })

  const agentCompaction = agent => resolveAgentCompaction(ctx, agent)
  function withCompactionSession(id, work) {
    return withHostAgent(foregroundSessionHost, id, work)
  }

  // Rounds kept verbatim after a story summary, bounded by a share of the model window.
  async function storyRetention({ sessionId, provider, model, signal }) {
    // Provider-confirmed overflow must shrink as far as possible; it keeps no extra rounds.
    const rounds = overflowingCompactions.has(sessionId) ? 0 : contextCompactionPolicy((await readTavernSettings()).contextCompaction).foreground.retainRounds
    const info = provider && model ? await Promise.resolve(ctx.llm.resolveModelInfo?.(provider, model, signal)).catch(() => undefined) : undefined
    const window = info?.context?.contextWindow
    const meter = ctx.get('tokenMeter')
    return {
      rounds,
      budget: Number.isFinite(window) && window > 0 ? Math.floor(window * RETAINED_ROUNDS_WINDOW_SHARE) : Infinity,
      // An unknown window still merges old volumes eventually rather than letting them grow without end.
      // DSH_TAVERN_STORY_VOLUME_BUDGET (tokens) overrides it, to test the merge on a large-window model.
      volumeBudget: Number(process.env.DSH_TAVERN_STORY_VOLUME_BUDGET) > 0 ? Number(process.env.DSH_TAVERN_STORY_VOLUME_BUDGET)
        : Number.isFinite(window) && window > 0 ? Math.floor(window * STORY_VOLUMES_WINDOW_SHARE) : 30000,
      estimate: text => {
        const story = estimateStoryTokens(text)
        const native = meter?.estimateMessage ? Number(meter.estimateMessage({ role: 'user', content: [{ type: 'text', text }] })) || 0 : 0
        return Math.max(native, story)
      },
    }
  }

  // The next model can be selected before another request header exists. A cold
  // game needs its own Agent for the same selection projection the composer uses.
  function withStoryAgent(sessionId, agent, work) {
    return agent ? work(agent) : withCompactionSession(sessionId, work)
  }

  async function measureChatForegroundPressure({ agent, signal, pendingMessages = [] }) {
    const session = agent.session
    const targetSessionId = session.id
    const selection = modelSelection(targetSessionId)
    const info = selection
      ? await Promise.resolve(ctx.llm.resolveModelInfo?.(selection.provider, selection.model, signal)).catch(() => undefined)
      : undefined
    const modelWindow = Number(info?.context?.contextWindow) || 0
    if (!(modelWindow > 0)) return null
    const chat = await wholeReads.allow('计算权威上下文压力', () => chatForSession(targetSessionId))
    if (!chat || !['story', 'script'].includes(chat.mode)) return null
    const meter = ctx.get('tokenMeter')
    return measureChatContextPressure({
      chat,
      session,
      pendingMessages,
      estimateMessage: meter?.estimateMessage ? message => meter.estimateMessage(message) : null,
      modelWindow,
    })
  }

  async function streamCompactionText(selection, messages, signal, sessionId) {
    let closedText = ''
    let deltaText = ''
    const rawSessionId = str(sessionId)
    const compactionSessionId = rawSessionId ? `tavern-compaction:${rawSessionId}` : `tavern-compaction:${randomUUID()}`
    const request = {
      sessionId: compactionSessionId,
      provider: selection.provider,
      model: selection.model,
      purpose: 'compaction',
      signal,
      ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      messages,
    }
    const stream = input => ctx.llm.stream(input)
    const events = preview && messages.at(-1)?.id === 'tavern-compaction:directive'
      ? boundedCompaction(ctx, request, stream) : stream(request)
    for await (const event of events) {
      if (event?.type === 'block-end' && event.block?.type === 'text') closedText += event.block.text
      else if (event?.type === 'text-delta' && typeof event.text === 'string') deltaText += event.text
      if (event?.type === 'finish' && event.reason?.kind !== 'stop') {
        throw new Error('剧情压缩未完成：' + (event.reason?.failure?.message || event.reason?.kind))
      }
    }
    return (closedText || deltaText).trim()
  }

  function compactChatForeground(sessionId, { agent, signal, retainRoundsOverride } = {}) {
    return withStoryAgent(sessionId, agent, target => compactStory(target.session, signal, retainRoundsOverride))
  }

  async function compactStory(session, signal, retainRoundsOverride) {
    const sessionId = session.id
    const chat = await wholeReads.allow('剧情上下文压缩', () => chatForSession(sessionId))
    if (!chat || !['story', 'script'].includes(chat.mode)) return null
    const foreground = modelSelection(sessionId)
    const retention = await storyRetention({ sessionId, provider: foreground?.provider, model: foreground?.model, signal })
    const retainRounds = Number.isInteger(retainRoundsOverride) ? retainRoundsOverride : retention.rounds
    if (retainRounds > 0 && chatHistoryFullyRetained({ chat, session, retainRounds, budget: retention.budget, estimate: retention.estimate })) {
      return { changed: false, compaction: chat.compaction || null, message: `最近 ${retainRounds} 轮剧情保留原文，暂无更早的历史需要压缩` }
    }
    const selection = (await readTavernSettings()).defaultCompactionModel || foreground
    if (!selection?.provider || !selection?.model) throw new Error('未找到可用的剧情压缩模型')
    const notes = await getPluginApi()?.compactionNotes?.({ gameId: str(sessionId) }).catch(() => []) || []
    const result = await compactChatHistory({
      chat,
      session,
      retainRounds,
      retainBudget: retention.budget,
      volumeBudget: retention.volumeBudget,
      estimate: retention.estimate,
      baseInstruction: runtimePrompt('story-compaction'),
      notes,
      streamSummary: messages => streamCompactionText(selection, messages, signal, sessionId),
      mergeVolumes: mergeSpec => streamCompactionText(selection, [{ id: 'tavern-story-volume-merge', role: 'user', content: [{ type: 'text', text: mergeSpec.prompt }] }], signal, sessionId),
    })
    if (result.changed && result.compaction) {
      await updateChat(chat.id, current => {
        if (preview) signal?.throwIfAborted()
        if (result.compaction.throughMessageUid && Array.isArray(current.messages)) {
          const cutIdx = current.messages.findLastIndex(row => row?.role === 'assistant' && Number(row.turn) === Number(result.compaction.throughTurn))
          if (cutIdx >= 0 && !current.messages[cutIdx].messageUid) {
            current.messages[cutIdx].messageUid = result.compaction.throughMessageUid
          }
        }
        current.compaction = result.compaction
        return current
      }, { source: 'compaction.chat' })
    }
    return result
  }

  const autoCompaction = createAutoCompaction({
    readChat: chatForSession,
    readState: sessionStateForSession,
    readMetadata: taskStateReader.forSession,
    readMetadataById: id => chatPersistence.readSlice(id, [], ['id', 'sessionId', 'mode', 'contextCompaction', 'compaction']).then(selected => selected?.chat),
    updateChat,
    onState: (_id, chat) => {
      const sessionId = String(chat?.sessionId || '')
      if (sessionId) sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'compaction:' + Date.now() })
    },
    onForegroundCompacted: sessionId => { if (sessionId) storyEvents.emit('context-compacted', { sessionId }) },
    policy: async () => (await readTavernSettings()).contextCompaction,
    activity: chat => backgroundTasks.activity(chat),
    exclusive: backgroundTasks.exclusive,
    settle: chatId => queueSettlement(chatId),
    pressure: (agent, signal, pendingMessages, sessionId) => withStoryAgent(sessionId, agent,
      target => measureChatForegroundPressure({ agent: target, signal, pendingMessages })),
    checkpoint: async id => {
      if (backgroundAgentRunner.owns(id)) return withCompactionSession(id, agent => agent.session.seq)
      const head = await chatHeaderForSession(id, ['mode', 'compaction.updatedAt'])
      if (head && ['story', 'script'].includes(head.mode)) return Number(head.compaction?.updatedAt || 0)
      return withCompactionSession(id, agent => agent.session.seq)
    },
    recover: async (id, before) => {
      if (!backgroundAgentRunner.owns(id)) {
        const head = await chatHeaderForSession(id, ['mode', 'compaction.updatedAt'])
        if (head && ['story', 'script'].includes(head.mode)) {
          return Number(head.compaction?.updatedAt || 0) > Number(before || 0) ? 'succeeded' : 'unknown'
        }
      }
      return withCompactionSession(id, agent => {
        const events = sessionEvents(agent.session).filter(event => event.seq >= before)
        const summary = events.find(event => event.type === 'compaction/summary')
        const completed = summary && events.some(event => event.type === 'compaction/end' && event.data?.compactionId === summary.data.compactionId && !event.data?.error)
        const replaced = summary && events.some(event => event.type === 'user/message' && event.surfaceOp?.op === 'replace' && event.data?.source?.compactionId === summary.data.compactionId)
        return completed && replaced ? 'succeeded' : 'unknown'
      })
    },
    markBackground: (id, target, member = 'background') => updateChat(id, chat => {
      const participant = chat.timeline?.participants?.[member]
      if (participant?.sessionId === target) { participant.requiresNewSessionOnRewind = true; participant.compactionPlannedAt = Date.now() }
      return chat
    }, { source: 'compaction.background' }),
    async compact(id, side, options, signal, parentSessionId) {
      if (side === 'background') return backgroundAgentRunner.compact({ sessionId: id, parentSessionId, signal })
      return compactChatForeground(id, { agent: options.agent, signal })
    },
  })

  async function recordStoryBackgroundCompaction(sessionId, parentSessionId = '') {
    const parent = parentSessionId || storyBackgroundSessions.get(sessionId) || ''
    if (!parent) return
    await autoCompaction.recordBackground(parent).catch(() => {})
  }

  function queueAutoCompaction(sessionId) {
    if (!autoCompaction || compactionAbort.signal.aborted || compactionTimers.has(sessionId)) return
    const timer = setTimeout(async () => {
      compactionTimers.delete(sessionId)
      const agent = agentRegistry.get(sessionId)
      if (!agent || agent.phase?.kind === 'running') return
      try { await autoCompaction.run(sessionId, { agent, signal: compactionAbort.signal }) }
      catch (error) { if (!compactionAbort.signal.aborted) console.warn('dsh-tavern: 自动压缩暂未执行:', str(error.message || error)) }
    }, 50)
    timer.unref?.()
    compactionTimers.set(sessionId, timer)
  }

  async function storyBackgroundMember(background, sessionId) {
    if (!background || !background.parentSessionId) return ''
    const chat = await chatHeaderForSession(background.parentSessionId, ['mode', 'timeline']).catch(() => null)
    if (!chat || !['story', 'script'].includes(chat.mode)) return ''
    const member = TIMELINE_MEMBERS.find(item => chat.timeline?.participants?.[item]?.sessionId === sessionId) || ''
    if (member) storyBackgroundSessions.set(sessionId, background.parentSessionId)
    return member
  }

  async function configureAgentCompaction(agent) {
    const engine = await agentCompaction(agent)
    const dispose = installCompactionPolicy(engine, async (target, trigger, signal, fallback, forced) => {
      if (trigger !== 'context-overflow') return compactionPolicyFor(target, trigger, signal, fallback, forced)
      overflowingCompactions.add(target.session.id)
      try { return await compactionPolicyFor(target, trigger, signal, fallback, forced) }
      finally { overflowingCompactions.delete(target.session.id) }
    }, {
      summarize: preview ? async (owner, native, input, target, signal) => {
        const id = target.session.id
        const background = backgroundAgentRunner.owns(id)
        const chat = background ? null : await chatHeaderForSession(id, ['mode'])
        if (background || chat?.mode === 'card') {
          return summarizeNativeCompaction(owner, native, input, target, signal)
        }
        return native.call(owner, input, target, signal)
      } : undefined,
      compactNow: async (native, target, signal, sourceCommandId) => {
        const ownsBackground = backgroundAgentRunner.owns(target.session.id)
        const chat = ownsBackground ? null : await sessionStateForSession(target.session.id)
        if (chat && ['story', 'script'].includes(chat.mode)) {
          const settingsPolicy = contextCompactionPolicy((await readTavernSettings()).contextCompaction)
          if (settingsPolicy.foreground.mode === 'off' && settingsPolicy.background.mode === 'off') {
            throw new Error('上下文压缩已关闭，请先在设置中开启')
          }
          return autoCompaction.run(target.session.id, { manual: true, agent: target, signal })
        }
        let backgroundParentSessionId = ''
        if (ownsBackground) {
          const background = backgroundAgentRunner.requestContext(target.session.id)
          const member = await storyBackgroundMember(background, target.session.id)
            || (storyBackgroundSessions.has(target.session.id) ? 'background' : '')
          if (member) {
            backgroundParentSessionId = background?.parentSessionId || storyBackgroundSessions.get(target.session.id) || ''
            if (contextCompactionPolicy((await readTavernSettings()).contextCompaction).background.mode === 'off') {
              throw new Error('后台上下文压缩已关闭，请先在设置中开启')
            }
          }
        }
        const result = ownsBackground || chat?.mode === 'card'
          ? await compactWholeTurnsNow(engine, native, target, signal, sourceCommandId) : await native.call(engine, target, signal, sourceCommandId)
        if (result && backgroundParentSessionId) await recordStoryBackgroundCompaction(target.session.id, backgroundParentSessionId)
        return result
      },
      compactPressure: async (native, target, proposedHeader, signal, modelSwitch, ...rest) => {
        // 堵住 DSH 宿主切换模型时绕过 compactIfNeeded 直接调用 compactPressure 报错 MODEL_SWITCH_COMPACTION_FAILED 的缺口：
        // 前台 story/script 的模型请求历史由权威 Chat 投影构建，不再以膨胀的原生 session.surface 判定压力。
        let backgroundParentSessionId = ''
        if (!backgroundAgentRunner.owns(target.session.id)) {
          const chat = await chatHeaderForSession(target.session.id, ['mode'])
          if (chat && ['story', 'script'].includes(chat.mode)) return null
        } else {
          const background = backgroundAgentRunner.requestContext(target.session.id)
          const member = await storyBackgroundMember(background, target.session.id)
            || (storyBackgroundSessions.has(target.session.id) ? 'background' : '')
          if (member) {
            backgroundParentSessionId = background?.parentSessionId || storyBackgroundSessions.get(target.session.id) || ''
            if (contextCompactionPolicy((await readTavernSettings()).contextCompaction).background.mode === 'off') return null
          }
        }
        const result = await native.call(engine, target, proposedHeader, signal, modelSwitch, ...rest)
        if (result && backgroundParentSessionId) await recordStoryBackgroundCompaction(target.session.id, backgroundParentSessionId)
        return result
      },
      selectRegion: async (target, range) => {
        if (backgroundAgentRunner.owns(target.session.id)) return wholeTurnCompactionRange(target.session, range.start, range.end)
        const chat = await sessionStateForSession(target.session.id)
        return chat && ['story', 'script', 'card'].includes(chat.mode)
          ? wholeTurnCompactionRange(target.session, range.start, range.end) : range
      },
      beforeRegion: compactionRegionGuard,
    })

    async function compactionPolicyFor(target, trigger, signal, fallback, forced) {
      // Our early pre-step and the host hook share one pressure attempt. Overflow
      // recovery remains independent and retains the host request retry budget.
      if (trigger === 'pressure' && pendingCompactionMessages.has(target)) {
        if (checkedCompactionPressure.has(target)) return null
        checkedCompactionPressure.add(target)
      }
      const background = backgroundAgentRunner.requestContext(target.session.id)
      if (background) {
        if (background.gameModeActor && !background.compactionPrompt) return null
        const member = await storyBackgroundMember(background, target.session.id)
        if (!member) {
          // Members outside the story timeline keep the host's native compaction policy,
          // including the legacy manual-policy gate for automatic background compaction.
          const backgroundMode = contextCompactionPolicy((await readTavernSettings()).contextCompaction).background.mode
          const automatic = !['manual', 'off'].includes(backgroundMode)
          return compactBackgroundIfNeeded({
            trigger,
            forced,
            native: fallback,
            automatic,
            pressure: () => measureBackgroundBudget({
              agent: target,
              background,
              signal,
              llm: ctx.llm,
              meter: ctx.get('tokenMeter'),
              logger: ctx.logger,
              pending: pendingCompactionMessages.get(target) || [],
            }),
          })
        }
        const policy = contextCompactionPolicy((await readTavernSettings()).contextCompaction)
        const backgroundPolicy = policy.background
        if (backgroundPolicy.mode === 'off') return null
        const result = await compactBackgroundIfNeeded({
          trigger,
          forced,
          native: fallback,
          mode: backgroundPolicy.mode,
          percent: backgroundPolicy.percent,
          pressure: () => measureBackgroundBudget({
            agent: target,
            background,
            signal,
            llm: ctx.llm,
            meter: ctx.get('tokenMeter'),
            logger: ctx.logger,
            pending: pendingCompactionMessages.get(target) || [],
          }),
        })
        if (result) await recordStoryBackgroundCompaction(target.session.id, background.parentSessionId)
        return result
      }
      const chat = await chatHeaderForSession(target.session.id, ['mode'])
      if (!chat || !['story', 'script'].includes(chat.mode)) return fallback()
      // DSH 0.4 preview foreground overflow is owned by the terminal request hook.
      // Only it can turn a committed Chat checkpoint into a body retry.
      if (preview && trigger === 'context-overflow') return null
      const foregroundPolicy = contextCompactionPolicy((await readTavernSettings()).contextCompaction).foreground
      if (foregroundPolicy.mode === 'off') return null
      const pendingMessages = pendingCompactionMessages.get(target) || []
      const forcedChatCompact = () => compactChatForeground(target.session.id, { agent: target, signal, retainRoundsOverride: 0 })
      return compactForegroundIfNeeded({
        trigger,
        automatic: foregroundPolicy.mode !== 'manual',
        // 前台游玩模式不再回落到改写原生 session.surface 的 compactNativePlayIfNeeded
        native: async () => (trigger === 'context-overflow' ? forcedChatCompact() : null),
        forced: forcedChatCompact,
        pressure: () => measureChatForegroundPressure({ agent: target, signal, pendingMessages }),
        record: () => autoCompaction.recordForeground(target.session.id),
        scheduled: () => autoCompaction.run(target.session.id, { agent: target, signal, pendingMessages }),
      })
    }

    async function compactionRegionGuard(target) {
      const background = backgroundAgentRunner.requestContext(target.session.id)
      if (!background || background.gameModeActor) return
      const chat = await chatHeaderForSession(background.parentSessionId, [])
      if (!chat) throw new Error('后台压缩找不到所属对话')
      // The Session belongs to its task's member (书记 for a task without a timeline member).
      const member = TIMELINE_MEMBERS.includes(participantOf(background.task)) ? participantOf(background.task) : 'background'
      await updateChat(chat.id, current => {
        const participant = current.timeline?.participants?.[member]
        if (participant?.sessionId !== target.session.id) throw new Error('后台会话已变更，取消旧会话压缩')
        participant.requiresNewSessionOnRewind = true
        participant.compactionPlannedAt = Date.now()
        return current
      }, { source: 'compaction.background' })
    }

    if (dispose) {
      compactionDisposers.add(dispose)
      collectedCompactionEngines.register(engine, dispose, dispose)
    }
    return engine
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const id = payload.agent.session.id
    const background = backgroundAgentRunner.requestContext(id)
    const chat = background ? null : await chatHeaderForSession(id, ['contextCompaction'])
    // old frames stay model-visible until a whole-turn compaction consumes them.
    // ephemeral director corrections must not acquire/prune a story compaction surface.
    if (background?.task === 'stage-director') return next()
    if (chat?.mode === 'card') {
      await configureAgentCompaction(payload.agent)
      return next()
    }
    if (background || (chat && ['story', 'script'].includes(chat.mode))) {
      const engine = await configureAgentCompaction(payload.agent)
      pendingCompactionMessages.set(payload.agent, payload.messages || [])
      try {
        try { await engine.compactIfNeeded(payload.agent, 'pressure', payload.signal) }
        catch (error) {
          payload.signal.throwIfAborted()
          // Match native pressure behavior: warn, then let the request proceed.
          // A provider-confirmed overflow still has its own bounded recovery.
          const warning = compactionFailureMessage(error)
          warnCompactionPressureOnce(payload.agent.session, ctx.logger, error)
          if (chat) await updateChatHeader(chat.id, ['contextCompaction'], header => {
            header.contextCompaction = { ...header.contextCompaction, warning }
            return header
          }, { source: 'compaction.pressure-failed' })
        }
        return await next()
      } finally {
        pendingCompactionMessages.delete(payload.agent)
        checkedCompactionPressure.delete(payload.agent)
      }
    }
    return next()
  }, { prepend: true })

  ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle') queueAutoCompaction(agent.session.id) })

  return {
    autoCompaction,
    compactionAbort,
    agentCompaction,
    withCompactionSession,
    storyRetention,
    compactChatForeground,
    configureAgentCompaction,
    queueAutoCompaction,
  }
}
