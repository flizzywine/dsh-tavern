import { createHash, randomUUID } from 'node:crypto'
import { assertPluginJson } from './tavern-chat-plugin-data.js'
import { gameModeForegroundId } from './game-mode-foreground.js'

const clone = value => structuredClone(value)
const keyPattern = /^[a-z][a-z0-9._-]{0,63}$/
function json(value) {
  assertPluginJson({ value })
  if (Buffer.byteLength(JSON.stringify(value)) > 8 * 1024 * 1024) throw new Error('玩法快照超过 8 MB')
  return clone(value)
}

// The lines a committed node added for the stage director: the projection's `lines` (the stage lease's StageScene lines,
// ids stable) whose id the node it left did not show. Each {speaker?, text, emotion?}; narration has no speaker.
export function gameNodeLines(before, after) {
  const known = new Set((Array.isArray(before?.lines) ? before.lines : []).map(line => line?.id))
  const word = value => typeof value === 'string' && value.trim() ? value.trim() : ''
  return (Array.isArray(after?.lines) ? after.lines : []).filter(line => line && word(line.text) && !known.has(line.id))
    .map(line => ({ ...(word(line.speaker) ? { speaker: word(line.speaker) } : {}), text: line.text, ...(word(line.emotion) ? { emotion: word(line.emotion) } : {}) }))
}

// Undo points follow turns, the axis the rest of the host is built on. A game says where its turn ends:
// advance returns turnEnd: false while the turn goes on (a member's line, a move inside a battle), and
// that step replaces the turn's progress instead of adding an undo point. A turn without a model call is
// still a turn; it only exists in this document and never reaches a model's context.
export const UNDO_TURNS = 30, MAX_FRAMES = UNDO_TURNS + 1

// Games saved before turns were recorded made every action a turn and kept every node.
function numberTurns(doc) {
  doc.frames.forEach((frame, index) => { frame.turn ??= index + 1 })
}
// The oldest kept node carries what it read from the nodes dropped before it: the director record shown, each agent's
// and member conversation's last checkpoint.
function mergeFrameCheckpoints(frames, cursor, field) {
  const merged = {}
  for (let index = 0; index <= cursor; index++) Object.assign(merged, frames[index][field])
  return merged
}
function standaloneFrame(frames, index) {
  const frame = { ...frames[index] }
  for (let previous = index; previous >= 0; previous--) {
    if (frames[previous].stage) { frame.stage = frames[previous].stage; break }
  }
  for (const field of ['agentCheckpoints', 'conversationCheckpoints']) {
    const merged = mergeFrameCheckpoints(frames, index, field)
    if (Object.keys(merged).length) frame[field] = merged
  }
  return frame
}
function findHandoffStartFrame(doc) {
  if (!doc?.handoff || !Array.isArray(doc.frames) || doc.frames.length < 1) return null
  if (doc.handoff.frameId) return doc.frames.find(frame => frame.id === doc.handoff.frameId) ?? null
  return doc.frames[0].turn > 1 ? null : doc.frames[0]
}
// Keep the current turn, the UNDO_TURNS before it and the undone turns after it that still fit.
function fitWindow(doc) {
  const first = Math.max(0, doc.cursor - UNDO_TURNS)
  if (first) {
    if (doc.handoff && (!Object.hasOwn(doc.handoff, 'initialState') || doc.handoff.initialState === undefined)) {
      const start = findHandoffStartFrame(doc)
      if (start && Object.hasOwn(start, 'state') && start.state !== undefined) {
        doc.handoff.initialState = clone(start.state)
      }
    }
    doc.frames = [standaloneFrame(doc.frames, first), ...doc.frames.slice(first + 1)]
  }
  doc.cursor -= first
  doc.frames.length = Math.min(doc.frames.length, MAX_FRAMES)
}
// A step either continues the open turn at the cursor or starts the next one; either way the future goes. A continued
// turn keeps what its earlier steps recorded (checkpoints, the director record shown) under the newer step's.
function commitStep(doc, frame, turnEnd) {
  const current = doc.frames[doc.cursor]
  doc.frames.length = doc.cursor + 1
  if (current?.open) {
    const carried = { turn: current.turn, ...(current.stage ? { stage: current.stage } : {}) }
    for (const field of ['agentCheckpoints', 'conversationCheckpoints']) {
      const merged = { ...current[field], ...frame[field] }
      if (Object.keys(merged).length) carried[field] = merged
    }
    frame = { ...frame, ...carried }
    doc.frames[doc.cursor] = frame
  } else {
    frame = { ...frame, turn: (current?.turn ?? 0) + 1 }
    doc.frames.push(frame)
    doc.cursor++
  }
  if (!turnEnd) frame.open = true
}

function fail(message, code) {
  return Object.assign(new Error(message), { code })
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(value).sort()
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}'
}

function digestJson(value) {
  return 'sha256:' + createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function normalizeStringList(value, label) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw fail(label + ' 必须为字符串数组', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
  const seen = new Set()
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim() || item.length > 256) {
      throw fail(label + ' 只能包含 1-256 字符的非空字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
    }
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

function normalizeHandoffConfig(handoff) {
  if (handoff === undefined || handoff === null) return null
  if (typeof handoff !== 'object' || Array.isArray(handoff)) throw new Error('玩法 handoff 必须为对象')
  if (!Number.isSafeInteger(handoff.contractVersion) || handoff.contractVersion < 1) {
    throw new Error('玩法 handoff 需要正整数 contractVersion')
  }
  if (typeof handoff.initialize !== 'function') throw new Error('玩法 handoff 需要 initialize 函数')
  if (handoff.supports !== undefined && typeof handoff.supports !== 'function') {
    throw new Error('玩法 handoff.supports 必须为函数')
  }
  if (handoff.deferAutoStart !== undefined && typeof handoff.deferAutoStart !== 'boolean') {
    throw new Error('玩法 handoff.deferAutoStart 必须为布尔值')
  }
  return {
    contractVersion: handoff.contractVersion,
    supports: handoff.supports || null,
    initialize: handoff.initialize,
    deferAutoStart: handoff.deferAutoStart === true,
  }
}

function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw fail('snapshot 必须为 JSON 对象', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
  }
  const copy = json(snapshot)
  if (typeof copy.snapshotDigest !== 'string' || !copy.snapshotDigest.trim() || copy.snapshotDigest.length > 256) {
    throw fail('snapshot.snapshotDigest 必须为非空字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
  }
  if (copy.schemaVersion !== undefined && (!Number.isSafeInteger(copy.schemaVersion) || copy.schemaVersion < 1)) {
    throw fail('snapshot.schemaVersion 必须为正整数', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
  }
  return copy
}

function normalizeRequestId(requestId) {
  if (requestId === undefined || requestId === null) return null
  if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 256) {
    throw fail('requestId 必须为 1-256 字符的非空字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
  }
  return requestId.trim()
}

function engineInfo(provider) {
  return { pluginId: provider.owner, gameMode: provider.name, version: provider.version }
}

function adapterInfo(provider) {
  return provider.handoff ? { contractVersion: provider.handoff.contractVersion } : null
}

function handoffProofFromDoc(doc, verifiedStateDigest) {
  const h = doc.handoff
  return {
    accepted: true,
    gameModeKey: doc.key,
    engine: { pluginId: h.pluginId, gameMode: h.gameMode, version: h.version },
    adapter: { contractVersion: h.contractVersion },
    snapshotDigest: h.snapshotDigest,
    stateDigest: verifiedStateDigest,
    revision: h.revision,
    currentRevision: doc.revision,
    slotIds: [...(h.slotIds || [])],
    unsupportedFields: [...(h.unsupportedFields || [])],
  }
}

function linkSignal(controller, externalSignal) {
  if (!externalSignal) return () => {}
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason || new Error('玩法交接已取消'))
    return () => {}
  }
  const onAbort = () => controller.abort(externalSignal.reason || new Error('玩法交接已取消'))
  externalSignal.addEventListener('abort', onAbort, { once: true })
  return () => externalSignal.removeEventListener('abort', onAbort)
}

// One durable document is the transaction: cursor, snapshots and accepted actions.
// Agents are disposable executors; only the state returned by advance is authoritative.
// A game that declares `director: true` has its committed nodes directed by the stage director (the one the stage registers
// with director({run, view})): the node's new lines are its round, the record (frame.stage) rides on the node, so rewinds,
// branches, saves and copies take it with the game; the next node continues from the last node before it that has one.
export function createPluginGameModes({ read, write, allowed, runAgent, modelText, foreground, cardGameModeOf = null, isCardScoped = null, changed = () => {}, timeoutMs = 600000 }) {
  const providers = new Map(), running = new Map(), preparations = new Map(), autoStartHolds = new Map()
  // director: {run({gameId, key, frameId, lines, previous, signal}) → record | null, view(record) → JSON}; directing: the
  // director at work per game (one: a newer node, a seek or the game's plugin leaving stops it). commits: per game, the
  // writes that must not interleave (a node commit and a director's record landing on an earlier node).
  let director = null
  const directing = new Map(), commits = new Map()
  function stopDirecting(gameId, reason = '玩法节点已变化') {
    directing.get(gameId)?.abort(new Error(reason))
    directing.delete(gameId)
  }
  function serial(gameId, work) {
    const next = (commits.get(gameId) || Promise.resolve()).catch(() => {}).then(work)
    commits.set(gameId, next)
    void next.finally(() => { if (commits.get(gameId) === next) commits.delete(gameId) }).catch(() => {})
    return next
  }
  const shownStage = doc => doc.frames.slice(0, doc.cursor + 1).findLast(frame => frame.stage)?.stage ?? null
  function direct(gameId, doc, frameId, lines) {
    const at = doc.frames.findIndex(frame => frame.id === frameId)
    // a node continuing an open turn already carries the record its earlier steps were shown with
    const previous = doc.frames.slice(0, at + 1).findLast(frame => frame.stage)?.stage ?? null
    const controller = new AbortController(), signal = controller.signal, own = director
    directing.set(gameId, controller)
    void Promise.resolve().then(() => own.run({ gameId, key: doc.key, frameId, lines: clone(lines), previous: previous && clone(previous), signal }))
      .then(record => !record || signal.aborted || director !== own ? undefined : serial(gameId, async () => {
        const current = await read(gameId)
        const frame = current?.frames.find(row => row.id === frameId)
        // finished before the game moved on: the record is still that node's (a node cut off by a newer commit is gone)
        if (!frame) return
        frame.stage = json(record)
        if (Buffer.byteLength(JSON.stringify(current)) > 64 * 1024 * 1024) return
        // The record is the node's presentation, not a move: the revision (the player's next action) stays.
        await write(gameId, current.revision, current)
        changed(gameId)
      }))
      // The director's own failure is the stage's to report; the committed node stays and shows the record before it.
      .catch(() => {})
      .finally(() => { if (directing.get(gameId) === controller) directing.delete(gameId) })
  }
  function cancelPreparation(gameId) {
    const entry = preparations.get(gameId)
    if (!entry) return
    preparations.delete(gameId)
    entry.controller.abort(new Error('玩法预计算已取消'))
    changed(gameId)
  }
  function register(owner, input) {
    if (!keyPattern.test(input?.name) || !Number.isSafeInteger(input?.version) || input.version < 1) throw new Error('玩法需要 name 和正整数 version')
    for (const name of ['create', 'advance', 'project']) if (typeof input[name] !== 'function') throw new Error('玩法需要 ' + name)
    if (input.director !== undefined && typeof input.director !== 'boolean') throw new Error('玩法的 director 只能是 true 或 false')
    const handoff = normalizeHandoffConfig(input.handoff)
    const key = owner + ':' + input.name
    if (providers.has(key)) throw new Error('玩法已注册：' + key)
    const provider = { ...input, handoff, owner, key }
    providers.set(key, provider)
    return () => {
      providers.delete(key)
      for (const [gameId, entry] of preparations) if (entry.key === key) cancelPreparation(gameId)
      for (const run of running.values()) if (run.key === key) run.controller.abort(new Error('玩法插件已卸载'))
      for (const gameId of [...directing.keys()]) void read(gameId).then(doc => { if (doc?.key === key) stopDirecting(gameId, '玩法插件已卸载') }, () => {})
    }
  }
  async function providerFor(gameId, key, version) {
    const provider = providers.get(key)
    if (!provider) throw new Error('玩法插件未加载，请恢复原插件')
    await allowed(provider.owner, gameId)
    if (version !== undefined && version !== provider.version) throw new Error('玩法存档版本不兼容，请恢复对应版本插件')
    return provider
  }
  async function foregroundText(provider, data) {
    const text = await provider.foreground({ data: clone(data) })
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('玩法前台正文无效')
    return text
  }
  function modelFor(gameId, key, signal) {
    return request => {
      signal.throwIfAborted()
      return modelText({ ...request, gameId, key, signal })
    }
  }
  const activeActors = new Map()
  function actorDraft(gameId, provider, doc, signal) {
    const pending = new WeakMap(), checkpoints = new Map()
    const checkpointFor = id => checkpoints.get(id) ?? doc.frames.slice(0, doc.cursor + 1)
      .findLast(frame => Object.hasOwn(frame.agentCheckpoints ?? {}, id))?.agentCheckpoints[id]
    async function agent({ id, member, system, prompt, conversation, onText }) {
      signal.throwIfAborted()
      if (!keyPattern.test(id) || typeof system !== 'string' || !system.trim() || typeof prompt !== 'string') throw new Error('Agent 需要 id、system、prompt')
      if (system.length + prompt.length > 200000) throw new Error('Agent 上下文超过限制')
      if (member !== undefined && !keyPattern.test(member)) throw new Error('Agent 成员名称无效')
      const task = { gameId, owner: provider.owner, id, member, system, prompt, signal }
      if (conversation === undefined) return runAgent(task)
      const { title, chapter, opening, compactionPrompt, selection } = conversation ?? {}
      const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max
      if (member !== undefined || !validText(title, 120) || !validText(chapter, 120)
        || (opening !== undefined && !validText(opening, 20000))
        || (compactionPrompt !== undefined && !validText(compactionPrompt, 20000))
        || (onText !== undefined && typeof onText !== 'function')
        || (selection !== undefined && (!validText(selection?.provider, 256) || !validText(selection?.model, 256)
          || selection.reasoningEffort !== undefined && !validText(selection.reasoningEffort, 256)))) {
        throw new Error('玩法连续会话参数无效')
      }
      const actorKey = gameId + ':' + id
      if (activeActors.has(actorKey)) throw new Error('同一玩法角色不能同时行动')
      const base = checkpointFor(id)
      const checkpoint = base?.gameId === gameId ? base : undefined
      activeActors.set(actorKey, true)
      try {
        const { traceSessionId, traceBoundary, ...result } = await runAgent({ ...task, selection, compactionPrompt, onText,
          actor: { key: provider.key + ':' + id, title }, checkpoint,
          opening: checkpoint?.chapter === chapter ? undefined : opening })
        signal.throwIfAborted()
        if (!traceSessionId || !Number.isSafeInteger(traceBoundary)) throw new Error('玩法角色会话没有保存边界')
        pending.set(result, { id, base, next: { gameId, chapter, traceSessionId, traceBoundary } })
        return result
      } finally { activeActors.delete(actorKey) }
    }
    function accept(result, prepared) {
      signal.throwIfAborted()
      const turn = pending.get(result) ?? prepared?.pending.get(result)
      const base = turn && checkpointFor(turn.id)
      if (!turn || base?.traceSessionId !== turn.base?.traceSessionId || base?.traceBoundary !== turn.base?.traceBoundary) {
        throw new Error('玩法角色回复不属于当前历史')
      }
      checkpoints.set(turn.id, turn.next)
      pending.delete(result)
      prepared?.pending.delete(result)
    }
    return { agent, accept, pending, checkpoints }
  }
  async function prepare(gameId, revision) {
    const doc = await read(gameId)
    if (!doc || doc.revision !== revision) return
    const provider = await providerFor(gameId, doc.key, doc.version)
    if (!provider.prepare || running.has(gameId) || preparations.get(gameId)?.revision >= revision) return
    // The permission check above can yield to a commit. Do not warm a node the game has left.
    const current = await read(gameId)
    if (current?.revision !== revision || providers.get(doc.key) !== provider || running.has(gameId) || preparations.get(gameId)?.revision >= revision) return
    const state = clone(current.frames[current.cursor].state)
    cancelPreparation(gameId)
    const controller = new AbortController(), signal = controller.signal
    const draft = actorDraft(gameId, provider, current, signal)
    const entry = { key: doc.key, revision, controller, draft }
    preparations.set(gameId, entry)
    const timer = setTimeout(() => controller.abort(new Error('玩法预计算超时')), timeoutMs)
    const cancelled = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    entry.result = Promise.race([Promise.resolve().then(() => {
      signal.throwIfAborted()
      return provider.prepare({ gameId, state, signal, agent: draft.agent, modelText: modelFor(gameId, doc.key, signal) })
    }), cancelled]).then(value => ({ value }), error => ({ error })).finally(() => clearTimeout(timer))
    changed(gameId)
  }
  async function view(gameId) {
    const doc = await read(gameId)
    if (!doc) return null
    const provider = await providerFor(gameId, doc.key, doc.version)
    const publicView = json(await provider.project({ state: clone(doc.frames[doc.cursor].state) }))
    const hasForeground = typeof foreground === 'function' && typeof provider.foreground === 'function'
    const text = hasForeground ? await foregroundText(provider, publicView) : null
    if (hasForeground && !running.has(gameId)) {
      await foreground(gameId, { key: doc.key, revision: doc.revision, text })
    }
    const run = running.get(gameId), preparation = preparations.get(gameId)
    const progress = run?.revision === doc.revision && !run.controller.signal.aborted ? run.progress : null
    // stage: what the director's record shown at this node says to the page (director.view), for a game that declares one.
    const stage = provider.director === true && director ? shownStage(doc) : null
    // The page host joins these accepted role conversations to this game's native
    // child catalog. Keep prompts, replies and checkpoint boundaries in storage.
    const actorTraceIds = new Set()
    for (const checkpoint of Object.values(mergeFrameCheckpoints(doc.frames, doc.cursor, 'agentCheckpoints'))) {
      if (checkpoint?.gameId === gameId && typeof checkpoint.traceSessionId === 'string' && checkpoint.traceSessionId) actorTraceIds.add(checkpoint.traceSessionId)
    }
    return { key: doc.key, revision: doc.revision, cursor: doc.cursor, length: doc.frames.length,
      turn: doc.frames[doc.cursor].turn ?? doc.cursor + 1, turnOpen: doc.frames[doc.cursor].open === true,

      foreground: hasForeground, foregroundMessageId: hasForeground ? gameModeForegroundId(doc.key, text) : null,
      ...(stage ? { stage: json(director.view(clone(stage))) } : {}),
      ...(actorTraceIds.size ? { actorTraceIds: [...actorTraceIds] } : {}),
      // This flag makes the work cancellable without revealing if or when a secret decision arrived.
      busy: Boolean(run), preparing: preparation?.revision === doc.revision,
      data: publicView, ...(progress != null ? { progress: clone(progress) } : {}) }
  }
  async function execute(gameId, request) {
    if (running.has(gameId)) throw new Error('玩法正在运行')
    const controller = new AbortController(), signal = controller.signal
    const run = { controller, key: request.key }
    running.set(gameId, run)
    const timer = setTimeout(() => controller.abort(new Error('玩法操作超时')), timeoutMs)
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    let active = true, progressTimer = null, candidate = null, adopted = null
    const prepared = async () => {
      signal.throwIfAborted()
      if (!candidate) return undefined
      if (!adopted) {
        adopted = candidate
        preparations.delete(gameId)
      }
      const result = await adopted.result
      signal.throwIfAborted()
      if (Object.hasOwn(result, 'error')) throw result.error
      return result.value
    }
    const work = async () => {
      const previous = await read(gameId)
      if (previous && request.actionId && previous.frames.some(frame => frame.actionId === request.actionId)) return
      if (previous && request.revision !== previous.revision) throw new Error('玩法状态已变化，请刷新后重试')
      if (!previous && request.op !== 'create') throw new Error('请先创建玩法')
      if (previous && request.op === 'create') throw new Error('本局已有玩法')
      const provider = await providerFor(gameId, previous?.key || request.key, previous?.version)
      run.key = provider.key
      const doc = previous ? clone(previous) : { key: provider.key, version: provider.version, revision: 0, cursor: -1, frames: [] }
      numberTurns(doc)
      let replaced = null
      const preparation = preparations.get(gameId)
      if (request.op === 'advance' && preparation?.revision === doc.revision) candidate = preparation
      if (request.op === 'seek') {
        if (!Number.isSafeInteger(request.cursor) || !doc.frames[request.cursor]) throw new Error('无效的玩法节点')
        doc.cursor = request.cursor
      } else {
        if (!['create', 'advance'].includes(request.op)) throw new Error('未知玩法操作')
        run.revision = doc.revision
        // The node the action leaves, as the page saw it: the director takes only the lines the new node adds.
        if (provider.director === true && director) run.before = previous ? json(await provider.project({ state: clone(previous.frames[previous.cursor].state) })) : null
        const publishProgress = request.op === 'advance' ? value => {
          if (!active || signal.aborted) return
          run.progress = json(value)
          if (progressTimer === null) progressTimer = setTimeout(() => {
            progressTimer = null
            if (active && !signal.aborted) changed(gameId, 'progress')
          }, 80)
        } : undefined
        const { agent, accept, checkpoints } = actorDraft(gameId, provider, doc, signal)
        run.conversations = { doc, checkpoints: new Map(), talking: new Set() }
        const context = { gameId, signal, publishProgress, prepared, modelText: modelFor(gameId, run.key, signal),
          agent: request => {
            if (!active) throw new Error('玩法操作已结束')
            return agent(request)
          },
          acceptAgent: result => {
            if (!active) throw new Error('玩法操作已结束')
            accept(result, adopted?.draft)
          } }
        const result = await provider[request.op]({ ...context, state: previous ? clone(doc.frames[doc.cursor].state) : null,
          input: json(request.input ?? null) })
        signal.throwIfAborted()
        const state = json(result.state), events = json(result.events ?? [])
        if (!Array.isArray(events)) throw new Error('events 必须为数组')
        if (result.turnEnd !== undefined && typeof result.turnEnd !== 'boolean') throw new Error('turnEnd 只能是 true 或 false')
        // a step inside an open turn replaces its node: a director record landing on the replaced node moves to the new one
        if (doc.frames[doc.cursor]?.open) replaced = doc.frames[doc.cursor].id
        commitStep(doc, { id: randomUUID(), actionId: request.actionId || randomUUID(), state, events,
          ...(checkpoints.size ? { agentCheckpoints: Object.fromEntries(checkpoints) } : {}),
          ...(run.conversations.checkpoints.size ? { conversationCheckpoints: Object.fromEntries(run.conversations.checkpoints) } : {}) },
        result.turnEnd !== false)
        // only an action trims the window: a seek keeps the turns ahead of it to undo back to (an older, longer save too)
        fitWindow(doc)
      }
      // Validate the public projection before committing, so a broken result never becomes current.
      const projected = json(await provider.project({ state: clone(doc.frames[doc.cursor].state) }))
      if (typeof foreground === 'function' && typeof provider.foreground === 'function') await foregroundText(provider, projected)
      await providerFor(gameId, doc.key, doc.version)
      signal.throwIfAborted()
      doc.revision++
      const acted = request.op === 'create' || request.op === 'advance', moved = acted || request.op === 'seek'
      const lines = acted && provider.director === true && director ? gameNodeLines(run.before, projected) : []
      await serial(gameId, async () => {
        // A director's record that landed on a node while this action ran stays on it.
        const stored = previous && await read(gameId)
        const records = new Map((stored?.frames || []).filter(frame => frame.stage).map(frame => [frame.id, frame.stage]))
        for (const frame of doc.frames) if (!frame.stage && records.has(frame.id)) frame.stage = records.get(frame.id)
        if (replaced && records.has(replaced)) doc.frames[doc.cursor].stage = records.get(replaced)
        if (Buffer.byteLength(JSON.stringify(doc)) > 64 * 1024 * 1024) throw new Error('玩法存档超过 64 MB')
        await write(gameId, previous?.revision ?? null, doc)
      })
      // A new node or a seek stops the director still at work on the node left (stage-state.md); a save stays on the node.
      if (moved) stopDirecting(gameId)
      if (lines.length) direct(gameId, doc, doc.frames[doc.cursor].id, lines)
      cancelPreparation(gameId)
      changed(gameId)
    }
    try { await Promise.race([work(), aborted]) }
    finally {
      active = false; run.conversations = null; clearTimeout(timer); clearTimeout(progressTimer)
      adopted?.controller.abort(new Error('玩法操作已结束'))
      if (running.get(gameId) === run) running.delete(gameId)
      changed(gameId)
    }
    return view(gameId)
  }
  // A member conversation (tavern.runTask history 'conversation') held while an action is being
  // produced belongs to that action: it continues from where the node the action starts at left
  // it, and only the committed node records how far it got. Seeking back and failed actions
  // therefore take the conversation back with the game. Null outside create/advance.
  function conversation(gameId, member) {
    const run = running.get(gameId), own = run?.conversations
    if (!own) return null
    if (own.talking.has(member)) throw new Error('同一成员的连续对话不能同时进行')
    own.talking.add(member)
    // The turn at the cursor may still be open: its earlier steps count, as the turn's own.
    const checkpoint = own.checkpoints.get(member) ?? own.doc.frames.slice(0, own.doc.cursor + 1)
      .findLast(frame => Object.hasOwn(frame.conversationCheckpoints ?? {}, member))?.conversationCheckpoints[member]
    return {
      checkpoint: checkpoint ? clone(checkpoint) : null,
      record({ traceSessionId, traceBoundary }) {
        if (typeof traceSessionId !== 'string' || !traceSessionId || !Number.isSafeInteger(traceBoundary)) throw new Error('连续对话没有保存边界')
        if (run.conversations === own) own.checkpoints.set(member, { traceSessionId, traceBoundary })
      },
      release() { own.talking.delete(member) }
    }
  }
  // The stage registers its director here (one at a time); the returned function takes it away and stops its work.
  function useDirector(value) {
    if (typeof value?.run !== 'function' || typeof value.view !== 'function') throw new Error('舞台导演需要 run 和 view')
    director = value
    return () => {
      if (director !== value) return
      director = null
      for (const gameId of [...directing.keys()]) stopDirecting(gameId, '舞台导演已卸载')
    }
  }
  // The director record the game shows now (its node's, else the last earlier node's), for the stage lease; null when the
  // game does not declare a director or none has finished yet.
  async function stageRecord(gameId) {
    const doc = await read(gameId)
    return doc && providers.get(doc.key)?.director === true ? clone(shownStage(doc)) : null
  }
  async function resolveTargetProvider(gameId, gameModeKey) {
    if (gameModeKey !== undefined && gameModeKey !== null && gameModeKey !== '') {
      if (typeof gameModeKey !== 'string') throw fail('gameModeKey 必须为字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
      const provider = providers.get(gameModeKey)
      if (!provider) return { provider: null, reason: 'NO_GAME_MODE', gameModeKey, engine: null }
      try { await allowed(provider.owner, gameId) }
      catch { return { provider: null, reason: 'PLUGIN_DISABLED', gameModeKey, engine: engineInfo(provider) } }
      return { provider, reason: null, gameModeKey: provider.key, engine: engineInfo(provider) }
    }
    const cardKey = typeof cardGameModeOf === 'function' ? String(await cardGameModeOf(gameId) || '') : ''
    if (cardKey) {
      const provider = providers.get(cardKey)
      if (!provider) return { provider: null, reason: 'NO_GAME_MODE', gameModeKey: cardKey, engine: null }
      try { await allowed(provider.owner, gameId) }
      catch { return { provider: null, reason: 'PLUGIN_DISABLED', gameModeKey: cardKey, engine: engineInfo(provider) } }
      return { provider, reason: null, gameModeKey: provider.key, engine: engineInfo(provider) }
    }
    const allowedProviders = []
    for (const p of providers.values()) {
      try { await allowed(p.owner, gameId); allowedProviders.push(p) } catch {}
    }
    const handoffProviders = allowedProviders.filter(p => Boolean(p.handoff))
    if (handoffProviders.length === 1) {
      const provider = handoffProviders[0]
      return { provider, reason: null, gameModeKey: provider.key, engine: engineInfo(provider) }
    }
    if (handoffProviders.length > 1) {
      if (typeof isCardScoped === 'function') {
        const scoped = []
        for (const p of handoffProviders) {
          if (await isCardScoped(p.owner)) scoped.push(p)
        }
        if (scoped.length === 1) {
          const provider = scoped[0]
          return { provider, reason: null, gameModeKey: provider.key, engine: engineInfo(provider) }
        }
      }
      return { provider: null, reason: 'AMBIGUOUS_TARGET', gameModeKey: null, engine: null }
    }
    if (allowedProviders.length > 0) {
      const provider = allowedProviders[0]
      return { provider, reason: null, gameModeKey: provider.key, engine: engineInfo(provider) }
    }
    return { provider: null, reason: 'NO_GAME_MODE', gameModeKey: null, engine: null }
  }

  async function checkSupports(provider, { gameId, snapshot, signal }) {
    if (!provider.handoff.supports) return { supported: true, reason: null }
    const controller = new AbortController()
    const unlink = linkSignal(controller, signal)
    const timer = setTimeout(() => controller.abort(new Error('玩法交接探测超时')), Math.min(timeoutMs, 30000))
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }))
    try {
      const raw = await Promise.race([
        Promise.resolve().then(() => provider.handoff.supports({
          gameId,
          snapshot: snapshot === undefined || snapshot === null ? null : json(snapshot),
          signal: controller.signal,
        })),
        aborted,
      ])
      controller.signal.throwIfAborted()
      if (typeof raw === 'boolean') return { supported: raw, reason: raw ? null : 'REJECTED_BY_ADAPTER' }
      if (raw && typeof raw === 'object' && typeof raw.supported === 'boolean') {
        return { supported: raw.supported, reason: raw.supported ? null : (typeof raw.reason === 'string' && raw.reason ? raw.reason : 'REJECTED_BY_ADAPTER') }
      }
      return { supported: false, reason: 'INVALID_SUPPORTS_RESULT' }
    } finally {
      clearTimeout(timer)
      unlink()
    }
  }

  async function resolveHandoff(gameId, { gameModeKey, contractVersion, snapshot, signal } = {}) {
    signal?.throwIfAborted()
    if (contractVersion !== undefined && (!Number.isSafeInteger(contractVersion) || contractVersion < 1)) {
      throw fail('contractVersion 必须为正整数', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
    }
    const snapshotCopy = snapshot === undefined || snapshot === null ? null : json(snapshot)
    const target = await resolveTargetProvider(gameId, gameModeKey)
    if (!target.provider) {
      return { supported: false, reason: target.reason, gameModeKey: target.gameModeKey, engine: target.engine, adapter: null }
    }
    const provider = target.provider
    if (!provider.handoff) {
      return { supported: false, reason: 'HANDOFF_UNSUPPORTED', gameModeKey: provider.key, engine: engineInfo(provider), adapter: null }
    }
    if (contractVersion !== undefined && provider.handoff.contractVersion !== contractVersion) {
      return { supported: false, reason: 'CONTRACT_VERSION_MISMATCH', gameModeKey: provider.key, engine: engineInfo(provider), adapter: adapterInfo(provider) }
    }
    try {
      const check = await checkSupports(provider, { gameId, snapshot: snapshotCopy, signal })
      if (!check.supported) {
        return { supported: false, reason: check.reason, gameModeKey: provider.key, engine: engineInfo(provider), adapter: adapterInfo(provider) }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      return { supported: false, reason: String(error?.message || 'ADAPTER_ERROR'), gameModeKey: provider.key, engine: engineInfo(provider), adapter: adapterInfo(provider) }
    }
    return {
      supported: true,
      reason: null,
      gameModeKey: provider.key,
      engine: engineInfo(provider),
      adapter: adapterInfo(provider),
    }
  }

  function verifyDocReadback(doc, { gameModeKey, snapshotDigest } = {}) {
    if (!doc || !doc.handoff) throw fail('本局没有已提交的玩法交接记录', 'TAVERN_GAME_MODE_HANDOFF_NOT_FOUND')
    if (gameModeKey && doc.key !== gameModeKey) {
      throw fail('交接记录的玩法标识与请求不匹配', 'TAVERN_GAME_MODE_HANDOFF_MISMATCH')
    }
    if (snapshotDigest && doc.handoff.snapshotDigest !== snapshotDigest) {
      throw fail('交接记录的 snapshotDigest 与请求不匹配', 'TAVERN_GAME_MODE_HANDOFF_MISMATCH')
    }
    if (!Array.isArray(doc.frames) || doc.frames.length < 1) {
      throw fail('交接记录缺少初始状态帧', 'TAVERN_GAME_MODE_HANDOFF_MISMATCH')
    }
    // Older turns leave the undo window, so verify the start frame when still present and fall back to the persisted handoff anchor once pruned.
    const start = findHandoffStartFrame(doc)
    const hasPersistedAnchor = Object.hasOwn(doc.handoff, 'initialState') && doc.handoff.initialState !== undefined
    if (!start && !hasPersistedAnchor) {
      throw fail('交接起始节点已超出可回退范围，无法再核对', 'TAVERN_GAME_MODE_HANDOFF_NOT_FOUND')
    }
    let computedStateDigest = null
    if (start) {
      computedStateDigest = digestJson(start.state)
      if (computedStateDigest !== doc.handoff.stateDigest) {
        throw fail('已持久化状态摘要与交接记录不一致', 'TAVERN_GAME_MODE_HANDOFF_MISMATCH')
      }
    }
    if (hasPersistedAnchor) {
      const anchorDigest = digestJson(doc.handoff.initialState)
      if (anchorDigest !== doc.handoff.stateDigest) {
        throw fail('已持久化状态摘要与交接记录不一致', 'TAVERN_GAME_MODE_HANDOFF_MISMATCH')
      }
      computedStateDigest ??= anchorDigest
    }
    return handoffProofFromDoc(doc, computedStateDigest)
  }

  async function initializeHandoff(gameId, callerOwner, { gameModeKey, contractVersion, snapshot, requestId, signal } = {}) {
    signal?.throwIfAborted()
    if (contractVersion !== undefined && (!Number.isSafeInteger(contractVersion) || contractVersion < 1)) {
      throw fail('contractVersion 必须为正整数', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
    }
    const snapshotCopy = normalizeSnapshot(snapshot)
    const normalizedRequestId = normalizeRequestId(requestId)
    const target = await resolveTargetProvider(gameId, gameModeKey)
    if (!target.provider) {
      throw fail('目标玩法不可用：' + target.reason, 'TAVERN_GAME_MODE_HANDOFF_UNAVAILABLE')
    }
    const provider = target.provider
    if (!provider.handoff) {
      throw fail('目标玩法未声明支持 handoff：' + provider.key, 'TAVERN_GAME_MODE_HANDOFF_UNSUPPORTED')
    }
    if (contractVersion !== undefined && provider.handoff.contractVersion !== contractVersion) {
      throw fail('目标玩法 handoff 契约版本不兼容', 'TAVERN_GAME_MODE_HANDOFF_VERSION_MISMATCH')
    }
    if (running.has(gameId)) throw fail('玩法正在运行', 'TAVERN_GAME_MODE_BUSY')

    const controller = new AbortController(), runSignal = controller.signal
    const unlink = linkSignal(controller, signal)
    const run = { controller, key: provider.key }
    running.set(gameId, run)
    const timer = setTimeout(() => controller.abort(new Error('玩法操作超时')), timeoutMs)
    const aborted = new Promise((_, reject) => runSignal.addEventListener('abort', () => reject(runSignal.reason), { once: true }))
    let active = true
    let committedProof = null

    const work = async () => {
      const previous = await read(gameId)
      if (previous) {
        if (!previous.handoff) {
          throw fail('本局已有玩法状态，不能由外部交接重新初始化', 'TAVERN_GAME_MODE_HANDOFF_CONFLICT')
        }
        if (previous.key !== provider.key) {
          throw fail('本局已由其他玩法初始化', 'TAVERN_GAME_MODE_HANDOFF_CONFLICT')
        }
        if (previous.handoff.snapshotDigest !== snapshotCopy.snapshotDigest) {
          throw fail('本局已由不同起始快照初始化', 'TAVERN_GAME_MODE_HANDOFF_CONFLICT')
        }
        if (normalizedRequestId && previous.handoff.requestId && previous.handoff.requestId !== normalizedRequestId) {
          throw fail('requestId 与已提交交接不匹配', 'TAVERN_GAME_MODE_HANDOFF_CONFLICT')
        }
        await providerFor(gameId, previous.key, previous.version)
        committedProof = verifyDocReadback(previous, { gameModeKey: provider.key, snapshotDigest: snapshotCopy.snapshotDigest })
        return
      }

      const check = await checkSupports(provider, { gameId, snapshot: snapshotCopy, signal: runSignal })
      if (!check.supported) {
        throw fail('目标玩法拒绝接收此起始快照：' + check.reason, 'TAVERN_GAME_MODE_HANDOFF_UNSUPPORTED')
      }

      await providerFor(gameId, provider.key, provider.version)
      const doc = { key: provider.key, version: provider.version, revision: 0, cursor: -1, frames: [] }
      run.conversations = { doc, checkpoints: new Map(), talking: new Set() }
      const context = {
        gameId,
        signal: runSignal,
        agent: async ({ id, member, system, prompt }) => {
          if (!active) throw new Error('玩法操作已结束')
          runSignal.throwIfAborted()
          if (!keyPattern.test(id) || typeof system !== 'string' || !system.trim() || typeof prompt !== 'string') throw new Error('Agent 需要 id、system、prompt')
          if (system.length + prompt.length > 200000) throw new Error('Agent 上下文超过限制')
          if (member !== undefined && !keyPattern.test(member)) throw new Error('Agent 成员名称无效')
          return runAgent({ gameId, owner: provider.owner, id, member, system, prompt, signal: runSignal })
        },
      }
      const result = await provider.handoff.initialize({ ...context, snapshot: clone(snapshotCopy) })
      runSignal.throwIfAborted()
      if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.hasOwn(result, 'state')) {
        throw fail('handoff.initialize 必须返回包含 state 的对象', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
      }
      const state = json(result.state)
      const events = json(result.events ?? [])
      if (!Array.isArray(events)) throw new Error('events 必须为数组')
      const slotIds = normalizeStringList(result.slotIds, 'slotIds')
      const unsupportedFields = normalizeStringList(result.unsupportedFields, 'unsupportedFields')
      const stateDigest = digestJson(state)

      const frameId = randomUUID()
      doc.frames.push({
        id: frameId,
        actionId: normalizedRequestId || randomUUID(),
        turn: 1,
        state,
        events,
        ...(run.conversations.checkpoints.size ? { conversationCheckpoints: Object.fromEntries(run.conversations.checkpoints) } : {}),
      })
      doc.cursor = 0
      doc.revision = 1
      doc.handoff = {
        pluginId: provider.owner,
        gameMode: provider.name,
        version: provider.version,
        contractVersion: provider.handoff.contractVersion,
        requestId: normalizedRequestId,
        frameId,
        snapshotDigest: snapshotCopy.snapshotDigest,
        stateDigest,
        initialState: clone(state),
        revision: doc.revision,
        slotIds,
        unsupportedFields,
        caller: callerOwner,
      }

      // Validate the public projection before committing, so a broken result never becomes current.
      const projected = json(await provider.project({ state: clone(state) }))
      if (typeof foreground === 'function' && typeof provider.foreground === 'function') await foregroundText(provider, projected)
      await providerFor(gameId, doc.key, doc.version)
      runSignal.throwIfAborted()
      if (Buffer.byteLength(JSON.stringify(doc)) > 64 * 1024 * 1024) throw new Error('玩法存档超过 64 MB')
      await write(gameId, null, doc)
      autoStartHolds.delete(gameId)
      // The start node is directed like a created one.
      const lines = provider.director === true && director ? gameNodeLines(null, projected) : []
      if (lines.length) direct(gameId, doc, frameId, lines)
      changed(gameId)
      committedProof = handoffProofFromDoc(doc, stateDigest)
    }

    try { await Promise.race([work(), aborted]) }
    finally {
      active = false
      run.conversations = null
      clearTimeout(timer)
      unlink()
      if (running.get(gameId) === run) running.delete(gameId)
      changed(gameId)
    }
    return committedProof
  }

  async function readbackHandoff(gameId, { gameModeKey, snapshotDigest, signal } = {}) {
    signal?.throwIfAborted()
    if (gameModeKey !== undefined && gameModeKey !== null && typeof gameModeKey !== 'string') {
      throw fail('gameModeKey 必须为字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
    }
    if (snapshotDigest !== undefined && snapshotDigest !== null && typeof snapshotDigest !== 'string') {
      throw fail('snapshotDigest 必须为字符串', 'TAVERN_GAME_MODE_HANDOFF_INVALID')
    }
    const doc = await read(gameId)
    const proof = verifyDocReadback(doc, { gameModeKey: gameModeKey || undefined, snapshotDigest: snapshotDigest || undefined })
    await providerFor(gameId, doc.key, doc.version)
    signal?.throwIfAborted()
    return proof
  }

  function reserveAutoStart(owner, gameId) {
    let holds = autoStartHolds.get(gameId)
    if (!holds) { holds = new Set(); autoStartHolds.set(gameId, holds) }
    const token = { owner }
    holds.add(token)
    changed(gameId)
    return () => {
      const current = autoStartHolds.get(gameId)
      if (!current || !current.delete(token)) return
      if (current.size === 0) autoStartHolds.delete(gameId)
      changed(gameId)
    }
  }

  function autoStartSuppressed(gameId, startKey) {
    if (running.has(gameId)) return true
    if (autoStartHolds.get(gameId)?.size > 0) return true
    if (startKey && providers.get(startKey)?.handoff?.deferAutoStart === true) return true
    return false
  }

  return { register, view, prepare, execute, conversation, director: useDirector, stageRecord,
    resolveHandoff, initializeHandoff, readbackHandoff, reserveAutoStart, autoStartSuppressed,
    busy: gameId => running.has(gameId),
    active: async gameId => Boolean(await read(gameId)),
    stop(gameId) {
      cancelPreparation(gameId)
      running.get(gameId)?.controller.abort(new Error('玩家已停止玩法'))
    },
    async list(gameId) {
      const result = []
      for (const p of providers.values()) {
        try {
          await allowed(p.owner, gameId)
          result.push({
            key: p.key,
            title: p.title || p.name,
            version: p.version,
            ...(p.handoff ? { handoff: { contractVersion: p.handoff.contractVersion, deferAutoStart: p.handoff.deferAutoStart } } : {}),
          })
        } catch {}
      }
      return result
    } }
}
