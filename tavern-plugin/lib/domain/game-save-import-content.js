import { sceneSaveKeyMap } from './scene-save.js'
import { rebindImportedStage } from './stage-import-rebind.js'
import { checkpointCompletionRevisions } from './story-checkpoint-revisions.js'

export function assertSaveState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.messages)) throw new Error('存档包已损坏：存档内容不完整')
}

export function assertImportableSave(save) {
  assertSaveState(save.chat)
  if (!['story', 'script'].includes(save.chat.mode || 'story')) throw new Error('存档包不是游玩对话')
  const world = save.world
  if (world != null && (!world || typeof world !== 'object' || Array.isArray(world) ||
    !(world.position === null || Number.isSafeInteger(world.position) && world.position >= 0 && world.position < save.chat.messages.length) ||
    !Number.isSafeInteger(world.swipe) || world.swipe < 0 ||
    !(world.messageUid === null || typeof world.messageUid === 'string' && world.messageUid.length > 0) ||
    !world.world || typeof world.world !== 'object' || Array.isArray(world.world) ||
    !world.world.variables || typeof world.world.variables !== 'object' || Array.isArray(world.world.variables))) {
    throw new Error('存档包已损坏：世界状态不完整')
  }
  const events = save.session?.events
  if (!Array.isArray(events) || !events.some(event => event?.type === 'turn/end')) throw new Error('存档包已损坏：缺少模型会话记录')
  if (events.some((event, index) => event?.seq !== index)) throw new Error('存档包已损坏：模型会话记录不连续')
}


/** Per-import identity, attachment and history revision mapping; never mutates source states. */
export function createGameSaveImportContent(save, {
  chatId, sessionId, cardPath, replacedRefs, pluginKeys = new Map(),
  keyMap = sceneSaveKeyMap([save.chat], chatId, { pluginKeys })
}) {
  const sourceChatId = String(save.chat.id), sourceSessionId = String(save.session.header?.id || save.chat.sessionId)
  // All slot keys are SHA-256 hex. Avoid scanning a multi-MB state once per slot.
  const renameSlots = hex => {
    if (hex.length === 64) return keyMap.get(hex) ?? hex
    // Adjacent keys or a hex prefix are possible in paths and plugin strings.
    for (const [from, to] of keyMap) if (hex.includes(from)) hex = hex.replaceAll(from, to)
    return hex
  }
  const rename = text => {
    let out = text
    if (out.includes(sourceChatId)) out = out.split(sourceChatId).join(chatId)
    if (out.includes(sourceSessionId)) out = out.split(sourceSessionId).join(sessionId)
    return keyMap.size && out.length >= 64 ? out.replace(/[a-f0-9]{64,}/g, renameSlots) : out
  }
  // Imported values are already JSON. Copy containers, including renamed keys,
  // and scan repeated large strings only once across rollback revisions.
  const strings = new Map()
  let cachedChars = 0
  const renameJson = value => {
    if (typeof value === 'string') {
      if (value.length < 1024) return rename(value)
      if (strings.has(value)) return strings.get(value)
      const result = rename(value)
      if (cachedChars + value.length <= 32 * 1024 * 1024) {
        strings.set(value, result)
        cachedChars += value.length
      }
      return result
    }
    if (Array.isArray(value)) return value.map(renameJson)
    if (!value || typeof value !== 'object') return value
    if (typeof value.attachmentId === 'string' && replacedRefs.has(value.attachmentId)) {
      return JSON.parse(rename(JSON.stringify({ ...value, ...replacedRefs.get(value.attachmentId) })))
    }
    const result = {}
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue
      const name = rename(key), child = renameJson(value[key])
      if (name === '__proto__') Object.defineProperty(result, name, { value: child, writable: true, enumerable: true, configurable: true })
      else result[name] = child
    }
    return result
  }
  const background = { role: 'background', lifetime: 'chat', status: 'needs-session', sessionId: '', boundary: null }
  const revisionMap = new Map()
  let latestRevision = 0
  const warnings = []
  const prepare = (state, revision) => {
    const next = renameJson(state)
    next.id = chatId; next.sessionId = sessionId; next.cardPath = cardPath
    // Background agents, candidates and undo points name the source install's sessions.
    for (const key of ['forkedFrom', 'regenRecovery', 'regenInProgress', 'rollbackUndo', 'backgroundHistoryIds', 'candidateAgent',
      'retiredForegroundSessionIds', 'retiredForegroundOwner', 'contextCompaction']) delete next[key]
    if (['pending', 'running', 'waiting-runtime'].includes(next.settleStatus)) next.settleStatus = 'idle'
    const scrub = value => {
      if (Array.isArray(value)) { value.forEach(scrub); return }
      if (!value || typeof value !== 'object') return
      for (const key of ['traceSessionId', 'traceSessionIds', 'startedSessionId']) delete value[key]
      Object.values(value).forEach(scrub)
    }
    scrub(next)
    // Operations belong to the original sessions. Keep their settled fork target
    // on the checkpoint itself, falling back to the foreground completion.
    const checkpoints = []
    // A completion may point at this very state. Import owns the new chat and
    // writes one revision at a time, so the state being prepared is next.
    const sourceRevision = revision ?? state._storageRevision
    const forkRevision = target => {
      return target === sourceRevision ? latestRevision + 1 : revisionMap.get(target)
    }
    for (const checkpoint of next.timeline?.checkpoints || []) {
      const beforeRevision = revisionMap.get(Number(checkpoint.beforeRevision))
      if (beforeRevision === undefined) continue
      const afterRevision = checkpointCompletionRevisions(next.timeline, checkpoint).map(forkRevision).find(value => value !== undefined)
      const mapped = { ...checkpoint, beforeRevision }
      if (afterRevision === undefined) delete mapped.afterRevision
      else mapped.afterRevision = afterRevision
      if (mapped.participants) mapped.participants = { background }
      checkpoints.push(mapped)
    }
    next.timeline = { ...(next.timeline || {}), checkpoints, participants: { background }, operations: {} }
    // 卡上下文快照是缓存：读的时候 play-card-snapshots.ensure() 会按当前卡重新生成。
    // 一局状态文档里它一家占了 86%（实测 23.3 KB / 27 KB），导进来纯属白写。
    next.cardContextSnapshot = ''
    next.cardContextSnapshotVersion = 0
    delete next.cardContextConstants
    next._storageRevision = latestRevision
    // The stage's records are bound to the round by digests of the old ids: bind them to this game.
    const location = revision == null ? '当前进度' : `历史修订 ${revision}`
    return rebindImportedStage(state, next, (index, label) => warnings.push(`${location}，第 ${index + 1} 条消息：已跳过无法绑定的${label}。`))
  }

  function recordRevision(sourceRevision, storedRevision) {
    latestRevision = storedRevision
    revisionMap.set(sourceRevision, storedRevision)
  }
  return Object.freeze({ prepare, rename, renameJson, recordRevision, pluginKeys, warnings })
}
