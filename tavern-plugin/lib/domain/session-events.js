import { producerSource } from './message-source.js'
import { isCompactionCheckpoint } from './compaction-checkpoint.js'
const arrayOwnerSession = new WeakMap()

// DSH rc.1 exposes immutable history through snapshotEvents(); older hosts
// expose events. Keep version differences here, without changing the Session.
export function sessionEvents(session) {
  if (!session) return []
  const list = typeof session.snapshotEvents === 'function'
    ? session.snapshotEvents()
    : (Array.isArray(session.events) ? session.events : [])
  if (Array.isArray(list) && typeof session === 'object') arrayOwnerSession.set(list, session)
  return list
}

const arraySeqCache = new WeakMap()
const arrayScanCache = new WeakMap()
const sessionScanCache = new WeakMap()

function isPrefixContinuation(events, state) {
  return state.cursor <= events.length
    && (state.cursor === 0 || (events[0] === state.firstEvent && events[state.cursor - 1] === state.lastEvent))
}

function createEmptyScanState() {
  return {
    cursor: 0,
    firstEvent: undefined,
    lastEvent: undefined,
    openTurn: null,
    openStep: null,
    compactionOpen: false,
    anyTurn: false,
    lastTurn: 0,
    lastTurnEnd: 0,
    lastTurnStartIndex: -1,
    lastTurnEndIndex: -1,
    lastStep: new Map(),
    turnStartIndexByTurn: new Map(),
    turnEndReasonByTurn: new Map(),
    turnEndList: [],
    hasTurn1Start: false,
    hasTurn1Step1Start: false,
    messageIds: new Set(),
    replacements: new Map(),
    compactionCompleted: new Set(),
    compactionReplaced: new Set(),
    compactionSummaries: [],
    hasCompactionCheckpoint: false,
    hasTemplateEdit: false,
    stablePrefixEvents: [],
    variableDirectoryById: new Map(),
    hasRequestHeader: false,
    latestWorldbookSkills: null,
    capabilityUpdatesByPrefix: new Map(),
    toolEvents: [],
    lastUpgradeMarker: null,
    eventTypes: new Set(),
    toolCallsByTurn: new Map()
  }
}

function advanceScanState(state, events) {
  for (let i = state.cursor; i < events.length; i++) {
    const event = events[i]
    if (!event || typeof event !== 'object') continue
    const type = event.type
    if (typeof type === 'string') state.eventTypes.add(type)
    if (type === 'turn/start') {
      const turn = event.data?.turn ?? null
      state.openTurn = turn
      state.openStep = null
      state.anyTurn = true
      state.lastTurnStartIndex = i
      const numeric = Number(turn)
      if (Number.isFinite(numeric)) {
        if (numeric > state.lastTurn) state.lastTurn = numeric
        state.turnStartIndexByTurn.set(numeric, i)
      }
      if (turn === 1) state.hasTurn1Start = true
    } else if (type === 'turn/end') {
      state.openTurn = null
      state.openStep = null
      state.lastTurnEndIndex = i
      const numeric = Number(event.data?.turn)
      const reasonKind = event.data?.reason?.kind || ''
      if (Number.isFinite(numeric)) {
        if (numeric > state.lastTurnEnd) state.lastTurnEnd = numeric
        state.turnEndReasonByTurn.set(numeric, reasonKind)
        state.turnEndList.push({ index: i, seq: event.seq, turn: numeric, reasonKind, event })
      }
    } else if (type === 'step/start') {
      const step = event.data?.step ?? null
      state.openStep = step
      const turn = event.data?.turn
      const numericStep = Number(step) || 0
      if (numericStep > (state.lastStep.get(turn) || 0)) state.lastStep.set(turn, numericStep)
      if (turn === 1 && step === 1) state.hasTurn1Step1Start = true
    } else if (type === 'step/end') {
      state.openStep = null
    } else if (type === 'compaction/start') {
      state.compactionOpen = true
    } else if (type === 'compaction/end') {
      state.compactionOpen = false
      if (!event.data?.error && event.data?.compactionId !== undefined) {
        state.compactionCompleted.add(event.data.compactionId)
      }
    } else if (type === 'session/end-seed') {
      state.compactionOpen = false
    } else if (type === 'compaction/summary') {
      if (event.data?.compactionId !== undefined) state.compactionSummaries.push(event.data.compactionId)
    } else if (type === 'dsh-tavern/session-upgrade-v1' && event.data?.version === 1) {
      state.lastUpgradeMarker = event
    } else if (type === 'request/header') {
      state.hasRequestHeader = true
    } else if (type === 'tool/call' || type === 'tool/result') {
      state.toolEvents.push({ index: i, openTurn: state.openTurn, event })
      const turn = event.data?.turn
      if (turn !== undefined && turn !== null) {
        let bucket = state.toolCallsByTurn.get(turn)
        if (!bucket) { bucket = []; state.toolCallsByTurn.set(turn, bucket) }
        bucket.push(event)
      }
    }
    if (type === 'assistant/message') {
      const id = event.data?.message?.id
      if (id !== undefined && id !== null) state.messageIds.add(id)
    } else if (type === 'user/message') {
      const id = event.data?.id
      if (id !== undefined && id !== null) {
        state.messageIds.add(id)
        if (typeof id === 'string') {
          if (id.startsWith('tavern-template-edit:')) state.hasTemplateEdit = true
          if (id.startsWith('tavern-session-prefix:')) state.stablePrefixEvents.push(event)
          if (id.startsWith('tavern-variable-directory:') && !state.variableDirectoryById.has(id)) {
            state.variableDirectoryById.set(id, event)
          }
        }
      }
      const source = event.data?.source
      if (source && typeof source === 'object') {
        if (source.worldbookSkills !== undefined) state.latestWorldbookSkills = source.worldbookSkills
        const capUpdate = source.trace?.foregroundCapabilityUpdate
        if (capUpdate && typeof capUpdate === 'object' && capUpdate.prefix !== undefined) {
          state.capabilityUpdatesByPrefix.set(capUpdate.prefix, capUpdate)
        }
      }
      if (!state.hasCompactionCheckpoint && isCompactionCheckpoint(event)) {
        state.hasCompactionCheckpoint = true
      }
      if (event.surfaceOp?.op === 'replace' && event.data?.source?.compactionId !== undefined) {
        state.compactionReplaced.add(event.data.source.compactionId)
      }
    }
    if (event.surfaceOp?.op === 'replace') {
      const id = event.data?.message?.id || event.data?.id
      let byId = state.replacements.get(type)
      if (!byId) { byId = new Map(); state.replacements.set(type, byId) }
      let list = byId.get(id)
      if (!list) { list = []; byId.set(id, list) }
      list.push(event)
    }
  }
  state.cursor = events.length
  if (events.length > 0) {
    state.firstEvent = events[0]
    state.lastEvent = events[events.length - 1]
  } else {
    state.firstEvent = undefined
    state.lastEvent = undefined
  }
  return state
}

/**
 * 增量扫描 Session 或事件数组的只追加状态，跨轮摊还 O(1)。
 * 严格校验前缀一致性，避免在数组被替换或测试手动修改时命中过期状态。
 */
export function sessionScanState(sessionOrEvents, providedEvents) {
  const isArrayInput = Array.isArray(sessionOrEvents)
  const events = isArrayInput ? sessionOrEvents : (providedEvents ?? sessionEvents(sessionOrEvents))
  if (!Array.isArray(events)) return createEmptyScanState()
  const owner = isArrayInput ? arrayOwnerSession.get(events) : (sessionOrEvents && typeof sessionOrEvents === 'object' ? sessionOrEvents : null)
  const useSessionCache = Boolean(owner)
  const store = useSessionCache ? sessionScanCache : arrayScanCache
  const key = useSessionCache ? owner : events
  let state = store.get(key)
  if (!state || !isPrefixContinuation(events, state)) {
    state = createEmptyScanState()
    store.set(key, state)
  }
  if (state.cursor < events.length) advanceScanState(state, events)
  return state
}

/** 按 seq 以 O(1) 读取单条事件：优先走宿主原生 session.eventAt(seq)，否则走增量 seq 索引缓存。 */
export function sessionEventAt(sessionOrEvents, seq) {
  const target = Number(seq)
  if (!Number.isSafeInteger(target) || target < 0 || !sessionOrEvents) return undefined
  if (!Array.isArray(sessionOrEvents) && typeof sessionOrEvents.eventAt === 'function') {
    return sessionOrEvents.eventAt(target)
  }
  const events = Array.isArray(sessionOrEvents) ? sessionOrEvents : sessionEvents(sessionOrEvents)
  if (!Array.isArray(events) || events.length === 0) return undefined
  const direct = events[target]
  if (direct && Number(direct.seq) === target) return direct
  let cache = arraySeqCache.get(events)
  if (!cache || !isPrefixContinuation(events, cache)) {
    cache = { cursor: 0, firstEvent: undefined, lastEvent: undefined, map: new Map() }
    arraySeqCache.set(events, cache)
  }
  if (cache.cursor < events.length) {
    for (let i = cache.cursor; i < events.length; i++) {
      const event = events[i]
      const eventSeq = Number(event?.seq)
      if (Number.isSafeInteger(eventSeq)) cache.map.set(eventSeq, event)
    }
    cache.cursor = events.length
    cache.firstEvent = events[0]
    cache.lastEvent = events[events.length - 1]
  }
  return cache.map.get(target)
}

/** 只按当前 surface.nodes 读取可见事件（O(S)），避免全量扫描整条轨迹（O(N)）。 */
export function sessionSurfaceEvents(session) {
  const nodes = session?.surface?.nodes
  if (!Array.isArray(nodes) || nodes.length === 0) return []
  const result = []
  for (let i = 0; i < nodes.length; i++) {
    const event = sessionEventAt(session, nodes[i])
    if (event) result.push(event)
  }
  return result
}

/** Identity of the last successful native history replacement. Fixed prompt
 * sections can opt to keep the epoch frozen throughout a native turn. */
export function completedCompactionEpoch(session, { beforeTurn = false } = {}) {
  if (!beforeTurn) {
    const state = sessionScanState(session)
    for (let i = state.compactionSummaries.length - 1; i >= 0; i--) {
      const id = state.compactionSummaries[i]
      if (state.compactionCompleted.has(id) && state.compactionReplaced.has(id)) return id || ''
    }
    return ''
  }
  const events = sessionEvents(session), start = events.findLastIndex(event => event.type === 'turn/start')
  if (start < 0) return completedCompactionEpoch(session, { beforeTurn: false })
  const completed = new Set()
  const replaced = new Set()
  const summaries = []
  for (let i = 0; i < start; i++) {
    const event = events[i]
    if (event.type === 'compaction/end' && !event.data?.error) completed.add(event.data.compactionId)
    else if (event.type === 'user/message' && event.surfaceOp?.op === 'replace') replaced.add(event.data?.source?.compactionId)
    else if (event.type === 'compaction/summary') summaries.push(event.data.compactionId)
  }
  for (let i = summaries.length - 1; i >= 0; i--) {
    const id = summaries[i]
    if (completed.has(id) && replaced.has(id)) return id || ''
  }
  return ''
}

// Released V4 rejects any surface event written outside an open turn, and the
// token meter rejects a step that starts before the previous one ended. Both the
// reserved head and the Agent's own step therefore have to agree on which turn
// and step is open, so read it from the log instead of assuming.
export function openTurnStep(events) {
  const state = sessionScanState(events)
  return { turn: state.openTurn, step: state.openStep }
}

// The reserved system head is a surface node, and released V4 rejects a surface
// event written before any turn opened. The opening turn therefore opens before
// the head and stays open until the greeting closes it. A turn the host already
// opened (system-prompt assembly) is used as-is: never nest a second one.
export function ensureOpeningTurn(session) {
  if (!session || typeof session.append !== 'function') return
  const state = sessionScanState(session)
  // A host step is already open (system-prompt assembly): its turn is the right
  // place for the reserved head, and nesting another one is invalid. A reserved
  // turn that lost only its step/start is still ours to finish.
  if (state.openTurn !== null && !(state.openTurn === 1 && state.openStep === null)) return
  if (!state.hasTurn1Start) appendSessionEvent(session, 'turn/start', { turn: 1 })
  if (!sessionScanState(session).hasTurn1Step1Start) appendSessionEvent(session, 'step/start', { turn: 1, step: 1 })
}

// A session whose reserved opening turn never receives a greeting must still
// close it: the Agent opens its own first turn, and an open reserved turn makes
// that write collide. Closing it lets the Agent continue at the next turn.
export function closeOpeningTurn(session) {
  if (!session || typeof session.append !== 'function') return
  const state = sessionScanState(session)
  if (state.openTurn !== 1 || state.openStep !== 1) return
  appendSessionEvent(session, 'step/end', { turn: 1, step: 1 })
  appendSessionEvent(session, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
}

// Close a reserved opening turn that no greeting will ever fill, and publish it
// as already used: the Agent numbers its next turn from the turn it can read, so
// it continues after the reserved one instead of colliding with it.
export function releaseOpeningTurn(session, agent) {
  closeOpeningTurn(session)
  if (agent && agent.phase && agent.phase.kind === 'idle'
    && sessionScanState(session).hasTurn1Start) {
    agent.phase.lastTurn = Math.max(Number(agent.phase.lastTurn) || 0, 1)
  }
}

// Surface edits are appended to an append-only log, so released V4 reads them at
// the tail: a replacement written while the previous turn already ended fails
// requireStep ("assistant/message does not match an open turn and step") and the
// whole archive stops loading. Give such an edit its own turn, and publish it as
// used so the Agent's next turn continues after it.
// Turns Tavern opened for its own writes (withSurfaceEditTurn, a surface mutation's edit
// step), per session: not the player's.
const surfaceEditTurns = new WeakMap()
const reservingTurns = new WeakSet()

// Released V4 refuses a turn that opens or closes while a between-turns compaction is
// still summarizing ("turn/start crosses an open compaction"), and the live Session
// does not: the write succeeds and the next resume finds the whole log unreadable. A
// compaction a restart cut short is closed by the session/end-seed the next resume
// writes. Tavern therefore opens no turn of its own until the compaction has ended.
export function compactionOpen(events) {
  return sessionScanState(events).compactionOpen
}

export const COMPACTION_OPEN_MESSAGE = '上下文正在压缩，请等压缩完成后再试'

/** Note a turn Tavern opens only to carry its own write; call before its turn/start. */
export function markSurfaceEditTurn(session, turn) {
  const marked = surfaceEditTurns.get(session) || new Set()
  surfaceEditTurns.set(session, new Set([...marked, Number(turn)].slice(-16)))
}

/** Whether this turn of the session only carries a Tavern edit (no player message, no model reply). */
export function isSurfaceEditTurn(session, turn) {
  return Boolean(session && surfaceEditTurns.get(session)?.has(Number(turn)))
}

export function isReservingStoryTurns(session) {
  return reservingTurns.has(session)
}

// A story fork replays multiple saved replies in one edit turn. New player
// turns use native numbers as story IDs, so reserve the inherited range with
// empty boundaries. DSH's persisted log requires consecutive native turns.
export function canFinishReservationTurn(events) {
  const list = Array.isArray(events) ? events : []
  const state = sessionScanState(list)
  if (state.compactionOpen) return false
  if (state.openTurn === null) return state.lastTurnStartIndex <= state.lastTurnEndIndex
  if (state.openStep !== null) return false
  const openTurn = Number(state.openTurn)
  let open = false
  for (const event of list) {
    const turn = Number(event?.data?.turn)
    if (event?.type === 'turn/start' && turn === openTurn) { open = true; continue }
    if (!open) continue
    if (event?.type === 'turn/end' && turn === openTurn) { open = false; continue }
    if (['step/start', 'step/end', 'assistant/message', 'user/message', 'tool/call', 'tool/result'].includes(event?.type)) return false
  }
  return open
}

export function reserveStoryTurns(session, lastStoryTurn, agent) {
  const initial = sessionScanState(session)
  if (initial.openTurn !== null) {
    if (!canFinishReservationTurn(sessionEvents(session))) return
    // A previous reservation wrote turn/start and stopped before turn/end.
    // Close that empty boundary before reserving the remaining turns.
    appendSessionEvent(session, 'turn/end', { turn: initial.openTurn, reason: { kind: 'completed' } })
  }
  const lastNativeTurn = sessionScanState(session).lastTurnEnd
  if (lastNativeTurn >= lastStoryTurn) return
  reservingTurns.add(session)
  try {
    for (let turn = lastNativeTurn + 1; turn <= lastStoryTurn; turn++) {
      appendSessionEvent(session, 'turn/start', { turn })
      appendSessionEvent(session, 'turn/end', { turn, reason: { kind: 'completed' } })
    }
  } finally {
    reservingTurns.delete(session)
  }
  if (agent?.phase?.kind === 'idle') {
    agent.phase.lastTurn = Math.max(Number(agent.phase.lastTurn) || 0, lastStoryTurn)
  }
}

export function withSurfaceEditTurn(session, agent, write) {
  const state = sessionScanState(session)
  const opened = state.openTurn === null || state.openStep === null
  let turn = state.openTurn
  let step = state.openStep
  if (opened) {
    if (state.compactionOpen) throw new Error(COMPACTION_OPEN_MESSAGE)
    turn = state.lastTurn + 1
    step = 1
    markSurfaceEditTurn(session, turn)
    appendSessionEvent(session, 'turn/start', { turn })
    appendSessionEvent(session, 'step/start', { turn, step })
  }
  try {
    return write(turn, step)
  } finally {
    if (opened) {
      appendSessionEvent(session, 'step/end', { turn, step })
      appendSessionEvent(session, 'turn/end', { turn, reason: { kind: 'completed' } })
      if (agent && agent.phase && agent.phase.kind === 'idle') {
        agent.phase.lastTurn = Math.max(Number(agent.phase.lastTurn) || 0, turn)
      }
    }
  }
}

function cloneScanState(source) {
  const replacements = new Map()
  for (const [type, byId] of source.replacements) {
    const copiedById = new Map()
    for (const [id, list] of byId) copiedById.set(id, list.slice())
    replacements.set(type, copiedById)
  }
  const toolCallsByTurn = new Map()
  for (const [turn, list] of source.toolCallsByTurn) toolCallsByTurn.set(turn, list.slice())
  return {
    cursor: source.cursor,
    firstEvent: source.firstEvent,
    lastEvent: source.lastEvent,
    openTurn: source.openTurn,
    openStep: source.openStep,
    compactionOpen: source.compactionOpen,
    anyTurn: source.anyTurn,
    lastTurn: source.lastTurn,
    lastTurnEnd: source.lastTurnEnd,
    lastTurnStartIndex: source.lastTurnStartIndex,
    lastTurnEndIndex: source.lastTurnEndIndex,
    lastStep: new Map(source.lastStep),
    turnStartIndexByTurn: new Map(source.turnStartIndexByTurn),
    turnEndReasonByTurn: new Map(source.turnEndReasonByTurn),
    turnEndList: source.turnEndList.slice(),
    hasTurn1Start: source.hasTurn1Start,
    hasTurn1Step1Start: source.hasTurn1Step1Start,
    messageIds: new Set(source.messageIds),
    replacements,
    compactionCompleted: new Set(source.compactionCompleted),
    compactionReplaced: new Set(source.compactionReplaced),
    compactionSummaries: source.compactionSummaries.slice(),
    hasCompactionCheckpoint: source.hasCompactionCheckpoint,
    hasTemplateEdit: source.hasTemplateEdit,
    stablePrefixEvents: source.stablePrefixEvents.slice(),
    variableDirectoryById: new Map(source.variableDirectoryById),
    hasRequestHeader: source.hasRequestHeader,
    latestWorldbookSkills: source.latestWorldbookSkills,
    capabilityUpdatesByPrefix: new Map(source.capabilityUpdatesByPrefix),
    toolEvents: source.toolEvents.slice(),
    lastUpgradeMarker: source.lastUpgradeMarker,
    eventTypes: new Set(source.eventTypes),
    toolCallsByTurn
  }
}

/**
 * 构造隔离的 detached Session 预演副本，用于编辑/回退写入前的宿主校验。
 * 对真实 DSH Session 跳过全量 structuredClone 与逐事件 fromRestore 重放，
 * 浅拷贝已冻结的 log 引用数组与 O(S) 的 SurfaceManager 状态，并继承增量扫描缓存。
 * 遇到未知结构或测试替身时自动回退到原生 fromRestore。
 */
export function createDetachedSessionPreview(session) {
  if (!session) return null
  const sm = session.surfaceManager
  const srcState = sm?._state
  if (Array.isArray(session.log) && sm && srcState && Array.isArray(srcState.nodes)
    && srcState.projectedMessages instanceof Map && srcState.projections instanceof Set
    && (session.log.length === 0 || Object.isFrozen(session.log[0]))) {
    // 先触发原 SurfaceManager 消化待处理的 delta，保证 _state 与 _lastProcessedSeq 最新。
    void session.surface?.nodes
    const baseSeq = Number(sm.baseSeq) || 0
    const expectedLast = session.log.length === 0 ? (baseSeq === 0 ? -1 : baseSeq - 1) : baseSeq + session.log.length - 1
    if (sm._lastProcessedSeq === expectedLast) {
      const log = session.log.slice()
      const previewSm = Object.create(Object.getPrototypeOf(sm))
      previewSm.log = log
      previewSm.baseSeq = sm.baseSeq
      previewSm.projections = Array.isArray(sm.projections) ? sm.projections.slice() : sm.projections
      previewSm._state = {
        nodes: srcState.nodes.slice(),
        replaceGeneration: srcState.replaceGeneration,
        contentGeneration: srcState.contentGeneration,
        projectedMessages: new Map(srcState.projectedMessages),
        projections: new Set(srcState.projections)
      }
      previewSm._lastProcessedSeq = sm._lastProcessedSeq
      previewSm._pendingPlan = undefined

      const preview = Object.create(Object.getPrototypeOf(session))
      preview.log = log
      preview.batchPublication = undefined
      preview.surfaceManager = previewSm
      preview.header = session.header
      preview.inheritedEventCount = session.inheritedEventCount
      preview.firstLiveSeq = session.firstLiveSeq
      preview.firstLifecycleSeq = session.firstLifecycleSeq
      preview.eventsSnapshot = undefined
      preview.headerFold = session.headerFold
      preview.headerFoldSeq = session.headerFoldSeq
      preview.contextFold = session.contextFold
      preview.contextFoldSeq = session.contextFoldSeq
      preview.toolHistoryProjection = session.toolHistoryProjection
      preview.toolHistorySeq = session.toolHistorySeq
      preview.derived = []
      preview.derivedNodes = 0
      preview.derivedGeneration = -1
      if (session.data && typeof session.data === 'object') {
        // Keep a separate array from preview.log because Session.append pushes to this.log and calls this.data.append.
        const dataEvents = log.slice()
        let eventsSnapshot
        const previewData = {
          header: session.header,
          inheritedEventCount: session.data.inheritedEventCount ?? session.inheritedEventCount ?? 0,
          events: dataEvents,
          writable: true,
          get service() { return session.data.service },
          get seq() { return dataEvents.length },
          get isEmpty() { return dataEvents.length === 0 },
          eventAt(seq) { return dataEvents[seq] },
          snapshotEvents(fromSeq = 0, toSeqExclusive = dataEvents.length) {
            if (fromSeq === 0 && toSeqExclusive === dataEvents.length) {
              eventsSnapshot ??= Object.freeze([...dataEvents])
              return eventsSnapshot
            }
            return Object.freeze(dataEvents.slice(fromSeq, toSeqExclusive))
          },
          readEvents(fromSeq = 0, toSeqExclusive = dataEvents.length) {
            return Promise.resolve(previewData.snapshotEvents(fromSeq, toSeqExclusive))
          },
          readonlyView() { return previewData },
          getState(key) { return previewData.service?.getState?.(previewData, key) },
          getStates(keys) { return previewData.service?.getStates?.(previewData, keys) },
          append(events) {
            for (const event of events) dataEvents.push(event)
            eventsSnapshot = undefined
          },
          flush() { return Promise.resolve() },
          close() { return Promise.resolve() },
        }
        preview.data = previewData
      }

      const cachedScan = sessionScanCache.get(session)
      if (cachedScan && isPrefixContinuation(log, cachedScan)) {
        sessionScanCache.set(preview, cloneScanState(cachedScan))
      }
      return preview
    }
  }
  if (typeof session.constructor?.fromRestore !== 'function') return null
  return session.constructor.fromRestore(
    session.id,
    structuredClone(sessionEvents(session)),
    structuredClone(session.header),
    session.inheritedEventCount,
    'detached'
  )
}

// V3 compaction pins only surface node zero. Reserve the host's empty system
// slot before Tavern seeds, so the first real Agent step fills that same slot.
// Existing surfaces are never reordered or rewritten.
export function ensureSessionSystemHead(session) {
  if (!(session?.header?.version >= 3) || session.surface.nodes.length > 0) return
  ensureOpeningTurn(session)
  appendSessionEvent(session, 'system/message', { turn: 1, step: 1, message: {
    id: 'tavern-system-head:' + session.id, role: 'system', content: [],
    source: producerSource('@deepseek-ai/dsh-system-prompt', undefined, 'system')
  } }, { surfaceOp: 'append' })
}

// Normalize only new writes at the host boundary. Existing events, seqs and
// provenance stay untouched; V3 migrations remain owned by DSH.
export function sessionEventData(session, type, data) {
  return session?.header?.version >= 3 && type === 'assistant/message' && data.stream === undefined
    ? { ...data, stream: [] } : data
}

export function appendSessionEvent(session, type, data, intent) {
  if (session?.header?.version >= 3) {
    if (intent) {
      intent = { ...intent }
      const op = intent.surfaceOp
      if (op && typeof op === 'object' && op.op === 'replace' && 'start' in op) {
        intent.surfaceOp = { op: 'replace', startSeq: op.start, endSeq: op.end }
      }
      if (type === 'assistant/message' && intent.surfaceOp === 'append') delete intent.sourceEventSeqs
    }
  }
  data = sessionEventData(session, type, data)
  try {
    return intent === undefined ? session.append(type, data) : session.append(type, data, intent)
  } catch (error) {
    // DSH 0.2.2 起 session.append 只接受 KNOWN_SESSION_EVENT_TYPES 里的 core 类型，
    // 插件自己的记录要走 session.commitPluginRecord，而且类型必须以 `plugin:` 开头。
    // 0.2.1 不会抛这个错，所以这里只在新宿主上生效，旧宿主的行为一个字都没变。
    if (typeof session.commitPluginRecord === 'function' && /only accepts known core event types/.test(String(error?.message))) {
      return session.commitPluginRecord('plugin:' + type, data)
    }
    throw error
  }
}

// 插件记录在 0.2.2 上带 `plugin:` 前缀写进去；读的时候两种名字都要认，
// 否则升级后读不到自己以前写的记录。
export function matchesEventType(event, type) {
  return event?.type === type || event?.type === 'plugin:' + type
}

export function surfaceReplacementRange(op) {
  return { start: op.startSeq ?? op.start, end: op.endSeq ?? op.end }
}
