import { createSqliteMedia } from './plugin-media-sqlite.js'
import { createHash, randomUUID } from 'node:crypto'
import { registerWeakMemoryTrimmer } from './memory-budget.js'

// Media that third-party plugins attach to a game turn. Tavern only stores and
// shows them; each item is bound to one story text version (scene target key).
const hash = value => createHash('sha256').update(String(value)).digest('hex')
const KIND = /^(?:image|video|audio|[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63})$/
const STATUSES = new Set(['pending', 'ready', 'failed'])
const DEFAULT_MAX_ITEMS = 50000
const MAX_INDEX_CACHE_CHATS = 4
const MAX_DATA_BYTES = 64 * 1024
const MAX_ISSUED_PER_TURN = 20
const MAX_TEXT = 500
const MAX_PROMPT = 12000
// Earlier pictures of one illustration kept when its attachment is replaced (redraws), newest last.
const MAX_HISTORY = 8
const ACTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/

function invalid(message) { return Object.assign(new Error(message), { code: 'TAVERN_PLUGIN_INVALID' }) }

function attachmentRef(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.attachmentId !== 'string' || value.attachmentId === '') throw invalid('attachment 必须是 DSH attachments 服务返回的引用')
  if (typeof value.mediaType === 'string') {
    if (!/^image\//.test(value.mediaType)) throw invalid('attachment.mediaType 不是图片类型')
    return { attachmentId: value.attachmentId, mediaType: value.mediaType, bytes: Number(value.bytes) || 0, width: Number(value.width) || 0, height: Number(value.height) || 0, ...(typeof value.name === 'string' ? { name: value.name } : {}) }
  }
  if (typeof value.name !== 'string') throw invalid('attachment 缺少 name 或 mediaType')
  return { attachmentId: value.attachmentId, name: value.name, bytes: Number(value.bytes) || 0 }
}

function optionalText(value, field) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw invalid(field + ' 必须是字符串')
  if (value.length > MAX_TEXT) throw invalid(field + ' 不能超过 ' + MAX_TEXT + ' 个字符')
  return value
}

function pluginData(value) {
  if (value === undefined) return undefined
  let encoded
  try { encoded = JSON.stringify(value) } catch { throw invalid('data 必须能序列化为 JSON') }
  if (encoded === undefined) return undefined
  if (Buffer.byteLength(encoded) > MAX_DATA_BYTES) throw invalid('data 不能超过 64 KB')
  return JSON.parse(encoded)
}

function progressOf(value) {
  if (value === undefined || value === null) return null
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0 || number > 1) throw invalid('progress 必须在 0 到 1 之间')
  return number
}

// Work under way on an item that may still show its current picture (e.g. a redraw).
function activityOf(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('activity 必须是对象或 null')
  const label = optionalText(value.label, 'activity.label')
  if (!label.trim() || label.length > 40) throw invalid('activity.label 需要 1–40 个字符')
  return { label, progress: progressOf(value.progress), cancellable: value.cancellable === true }
}

// Extra buttons a plugin offers on its item; Tavern passes the click back to the plugin's illustrator.
function actionsOf(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 4) throw invalid('actions 最多 4 个')
  return value.map(action => {
    if (!action || typeof action.id !== 'string' || !ACTION_ID.test(action.id)) throw invalid('actions[].id 只能用小写字母、数字和连字符')
    const label = optionalText(action.label, 'actions[].label')
    if (!label.trim() || label.length > 20) throw invalid('actions[].label 需要 1–20 个字符')
    // Asked before the click goes to the plugin, e.g. when it may charge again.
    const confirm = optionalText(action.confirm, 'actions[].confirm')
    return { id: action.id, label, ...(confirm.trim() ? { confirm } : {}) }
  })
}

function promptOf(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw invalid('prompt 必须是字符串')
  if (value.length > MAX_PROMPT) throw invalid('prompt 不能超过 ' + MAX_PROMPT + ' 个字符')
  return value
}

/** Normalize the writable fields of an item; `base` supplies values a patch leaves out. */
function itemFields(input, base = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('item 必须是对象')
  const has = key => Object.hasOwn(input, key)
  const kind = has('kind') ? input.kind : base.kind
  if (typeof kind !== 'string' || !KIND.test(kind)) throw invalid('kind 必须是 image、video、audio 或 <插件名>/<类型>')
  const status = has('status') ? input.status : base.status || 'ready'
  if (!STATUSES.has(status)) throw invalid('status 必须是 pending、ready 或 failed')
  const attachment = has('attachment') ? attachmentRef(input.attachment) : base.attachment || null
  if (status === 'ready' && ['image', 'video', 'audio'].includes(kind) && !attachment) throw invalid('ready 状态的 ' + kind + ' 必须带 attachment')
  if (kind === 'image' && attachment && !attachment.mediaType) throw invalid('image 必须使用图片附件')
  const fields = {
    kind, status, attachment,
    progress: has('progress') ? progressOf(input.progress) : base.progress ?? null,
    anchor: has('anchor') ? optionalText(input.anchor, 'anchor').trim() : base.anchor || '',
    caption: has('caption') ? optionalText(input.caption, 'caption') : base.caption || '',
    error: has('error') ? optionalText(input.error, 'error') : base.error || '',
    activity: has('activity') ? activityOf(input.activity) : base.activity ?? null,
    actions: has('actions') ? actionsOf(input.actions) : base.actions || [],
    prompt: has('prompt') ? promptOf(input.prompt) : base.prompt || ''
  }
  const point = has('anchorPoint') ? input.anchorPoint : has('anchor') && fields.anchor !== base.anchor ? null : base.anchorPoint
  if (point == null && base.anchorPoint) fields.anchorPoint = null
  if (point != null) {
    if (typeof point !== 'object' || Array.isArray(point)) throw invalid('anchorPoint 必须是对象')
    if (!Number.isSafeInteger(point.para) || point.para < 0) throw invalid('anchorPoint 需要有效段号')
    if (point.para === 0) {
      const part = point.part === undefined ? 0 : point.part
      const end = point.end === undefined ? 0 : point.end
      if (!Number.isSafeInteger(part) || part < 0 || end !== 0) throw invalid('anchorPoint 开头锚点需要有效的正文位置')
      fields.anchorPoint = { para: 0, part, end: 0 }
    } else {
      fields.anchorPoint = { para: point.para }
      if (point.part !== undefined || point.end !== undefined) {
        if (!Number.isSafeInteger(point.part) || point.part < 0 || !Number.isSafeInteger(point.end) || point.end < 1) throw invalid('anchorPoint 需要有效的正文位置')
        Object.assign(fields.anchorPoint, { part: point.part, end: point.end })
      }
    }
  }
  const data = has('data') ? pluginData(input.data) : base.data
  if (data !== undefined) fields.data = data
  return fields
}

// Item ids carry their game so update/remove need no global index.
export function pluginMediaId(sessionId, unique) {
  return Buffer.from(String(sessionId), 'utf8').toString('base64url') + '.' + unique
}

export function pluginMediaSession(itemId) {
  const match = /^([A-Za-z0-9_-]+)\.[A-Za-z0-9-]+$/.exec(String(itemId || ''))
  if (!match) return ''
  try { return Buffer.from(match[1], 'base64url').toString('utf8') } catch { return '' }
}

export function publicPluginMedia(item, current) {
  return {
    id: item.id, owner: item.owner, turn: item.turn, textVersion: item.key,
    ...(item.streaming === true ? { streaming: true } : {}),
    kind: item.kind, status: item.status,
    progress: item.progress, anchor: item.anchor, ...(item.anchorPoint && { anchorPoint: { ...item.anchorPoint } }), caption: item.caption, error: item.error,
    attachment: item.attachment ? { ...item.attachment } : null,
    activity: item.activity ? { ...item.activity } : null, actions: (item.actions || []).map(action => ({ ...action })), prompt: item.prompt || '',
    history: (item.history || []).map(entry => ({ caption: entry.caption, prompt: entry.prompt, createdAt: entry.createdAt, ...(entry.data !== undefined ? { data: structuredClone(entry.data) } : {}) })),
    ...(item.data !== undefined ? { data: structuredClone(item.data) } : {}),
    createdAt: item.createdAt, updatedAt: item.updatedAt,
    ...(current === undefined ? {} : { current })
  }
}

// The pictures a removal takes away, for the owning plugin (tavern.onMediaRemoved): the whole
// item (`version` omitted), its current picture (`'current'`) or one earlier version (index).
export function removedPictures(item, version) {
  const picture = entry => ({ caption: entry.caption || '', prompt: entry.prompt || '', createdAt: entry.createdAt, ...(entry.data !== undefined ? { data: structuredClone(entry.data) } : {}) })
  const current = picture({ ...item, createdAt: item.updatedAt || item.createdAt })
  const history = item.history || []
  if (version === undefined) return [...history.map(picture), current]
  if (version === 'current' || version === null || Number(version) === history.length) return [current]
  return history[Number(version)] ? [picture(history[Number(version)])] : []
}

export function createPluginMedia({ store, onMediaChange, onChatRemoved, now = Date.now, id = randomUUID, dataRoot, maxItems = DEFAULT_MAX_ITEMS }) {
  const itemLimit = maxItems === Infinity || (Number.isSafeInteger(maxItems) && maxItems > 0) ? maxItems : DEFAULT_MAX_ITEMS
  const pathFor = chatId => 'plugin-media/' + hash(chatId) + '.json'
  const empty = () => ({ version: 1, items: [], issued: {} })
  const sql = dataRoot && createSqliteMedia(dataRoot, store, pathFor)
  // Small LRU of parsed + indexed chats so large (>1 MiB) media files do not re-read/parse
  // disk on every turn query or image fetch after skipping profile-data-store's JSON cache.
  const indexCache = new Map()
  const writeSeq = new Map()
  // Ephemeral streaming media keyed by sessionId; never persisted to disk.
  const streamingBySession = new Map()
  const MAX_STREAMING_PER_SESSION = 50
  registerWeakMemoryTrimmer(indexCache, cache => cache.clear())

  function normalizeState(value) {
    return value && value.version === 1 && Array.isArray(value.items) ? value : empty()
  }
  function buildIndex(version, value) {
    const byId = new Map()
    const byTurn = new Map()
    for (const item of value.items) {
      byId.set(item.id, item)
      let bucket = byTurn.get(item.turn)
      if (!bucket) { bucket = []; byTurn.set(item.turn, bucket) }
      bucket.push(item)
    }
    const turns = [...byTurn.keys()].sort((a, b) => a - b)
    return { version, value, byId, byTurn, turns }
  }
  function rememberIndex(chatId, entry) {
    if (!entry.version) { indexCache.delete(chatId); return }
    indexCache.delete(chatId)
    while (indexCache.size >= MAX_INDEX_CACHE_CHATS) {
      const oldest = indexCache.keys().next().value
      if (oldest === undefined) break
      indexCache.delete(oldest)
    }
    indexCache.set(chatId, entry)
  }
  async function readIndex(chatId) {
    const filePath = pathFor(chatId)
    if (typeof store.version === 'function') {
      const currentVersion = await store.version(filePath)
      const cached = indexCache.get(chatId)
      if (cached && cached.version === currentVersion) {
        indexCache.delete(chatId)
        indexCache.set(chatId, cached)
        return cached
      }
      const value = normalizeState(await store.readJson(filePath))
      const afterVersion = await store.version(filePath)
      const entry = buildIndex(afterVersion, value)
      if (afterVersion && afterVersion === currentVersion) rememberIndex(chatId, entry)
      else indexCache.delete(chatId)
      return entry
    }
    return buildIndex('', normalizeState(await store.readJson(filePath)))
  }
  async function read(chatId, scope) {
    if (sql) return sql.read(chatId, scope)
    return (await readIndex(chatId)).value
  }
  async function update(chatId, change, scope) {
    if (sql) return sql.update(chatId, change, scope)
    const filePath = pathFor(chatId)
    const seq = (writeSeq.get(chatId) || 0) + 1
    writeSeq.set(chatId, seq)
    indexCache.delete(chatId)
    let result
    let updatedValue
    try {
      const stored = await store.updateJson(filePath, current => {
        const value = normalizeState(current)
        result = change(value)
        updatedValue = value
        return value
      }, { compact: true })
      const finalValue = stored && stored.version === 1 && Array.isArray(stored.items) ? stored : updatedValue
      if (typeof store.version === 'function' && writeSeq.get(chatId) === seq && finalValue) {
        const ver = await store.version(filePath)
        if (ver && writeSeq.get(chatId) === seq) rememberIndex(chatId, buildIndex(ver, finalValue))
      }
    } finally {
      if (writeSeq.get(chatId) === seq) writeSeq.delete(chatId)
    }
    return result
  }
  // Versions known to be recorded, so repeated reads of a turn touch no file.
  const issuedKnown = new Set()
  /** Remember a text version handed to plugins, so a late attach can still target it. */
  async function issue(chatId, turn, key) {
    const known = chatId + '\u0000' + turn + '\u0000' + key
    if (issuedKnown.has(known)) return
    const current = await read(chatId, { skipItems: true, issueTurn: turn })
    if (!(current.issued[turn] || []).includes(key)) {
      await update(chatId, value => {
        const keys = (value.issued[turn] || []).filter(item => item !== key)
        value.issued[turn] = [...keys, key].slice(-MAX_ISSUED_PER_TURN)
      }, { skipItems: true, issueTurn: turn })
    }
    if (issuedKnown.size >= 5000) issuedKnown.clear()
    issuedKnown.add(known)
  }
  function notify(chatId, id, record) {
    // Only committed transitions reach observers. A notification failure cannot undo a write.
    try {
      onMediaChange?.({ chatId, sessionId: pluginMediaSession(id), id, kind: record?.kind, status: record?.status })
    } catch {}
  }
  async function attach({ chatId, sessionId, owner, turn, key, currentKey, item }) {
    const fields = itemFields(item)
    const result = await update(chatId, (value, count = value.items.length) => {
      if (key !== currentKey && !(value.issued[turn] || []).includes(key)) throw Object.assign(new Error('textVersion 不属于这一轮正文'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
      if (count >= itemLimit) throw invalid('这一局的插件媒体已达上限（' + itemLimit + ' 项）')
      const at = now()
      const record = { id: pluginMediaId(sessionId, id()), owner, turn, key, ...fields, createdAt: at, updatedAt: at }
      value.items.push(record)
      return record
    }, { skipItems: true, issueTurn: turn, countItems: Number.isFinite(itemLimit) })
    notify(chatId, result.id, result)
    return result
  }
  async function patch({ chatId, owner, itemId, changes }) {
    const result = await update(chatId, value => {
      const index = value.items.findIndex(item => item.id === itemId && item.owner === owner)
      if (index < 0) throw Object.assign(new Error('媒体项不存在或不属于本插件'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const blocked = ['id', 'owner', 'turn', 'textVersion', 'key'].find(key => Object.hasOwn(changes || {}, key))
      if (blocked) throw invalid(blocked + ' 不能修改')
      const previous = value.items[index]
      const next = { ...previous, ...itemFields(changes, previous), updatedAt: now() }
      // A new picture replacing an image keeps the old one as an earlier version.
      if (previous.attachment?.mediaType && next.attachment?.attachmentId !== previous.attachment.attachmentId) {
        next.history = [...(previous.history || []), { attachment: previous.attachment, caption: previous.caption || '', prompt: previous.prompt || '', ...(previous.data !== undefined ? { data: structuredClone(previous.data) } : {}), createdAt: previous.updatedAt || previous.createdAt }].slice(-MAX_HISTORY)
      }
      value.items[index] = next
      return next
    }, { itemId })
    notify(chatId, itemId, result)
    return result
  }
  async function remove({ chatId, owner, itemId }) {
    const result = await update(chatId, value => {
      const before = value.items.length
      value.items = value.items.filter(item => !(item.id === itemId && item.owner === owner))
      return value.items.length !== before
    }, { itemId })
    if (result) notify(chatId, itemId)
    return result
  }
  /** The player removes one picture of an item: an earlier version, or the current one (the latest
   * earlier version takes its place; with none left the item goes). Returns the item, or null when removed. */
  async function removeVersion({ chatId, itemId, version }) {
    const result = await update(chatId, value => {
      const index = value.items.findIndex(item => item.id === itemId)
      if (index < 0) throw Object.assign(new Error('媒体项不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const item = value.items[index], history = [...(item.history || [])]
      if (version === undefined || version === null || Number(version) === history.length) {
        const last = history.pop()
        if (!last) { value.items.splice(index, 1); return null }
        value.items[index] = { ...item, attachment: last.attachment, caption: last.caption, prompt: last.prompt, ...(last.data !== undefined ? { data: last.data } : {}), history, updatedAt: now() }
      } else {
        const at = Number(version)
        if (!Number.isInteger(at) || at < 0 || at >= history.length) throw invalid('版本不存在')
        history.splice(at, 1)
        value.items[index] = { ...item, history, updatedAt: now() }
      }
      return value.items[index]
    }, { itemId })
    if (!result) notify(chatId, itemId)
    return result
  }
  async function list({ chatId, owner, turn }) {
    if (sql) return sql.list(chatId, { owner, turn })
    const index = await readIndex(chatId)
    const source = turn === undefined ? index.value.items : (index.byTurn.get(turn) || [])
    const matched = owner === undefined ? source : source.filter(item => item.owner === owner)
    return matched.map(item => structuredClone(item))
  }
  async function find(chatId, itemId) {
    if (typeof itemId !== 'string' || !itemId) return null
    if (sql) return (await sql.list(chatId, { itemId }))[0] || null
    const item = (await readIndex(chatId)).byId.get(itemId)
    return item ? structuredClone(item) : null
  }
  /** Carry a fork's visible media: items whose version maps into the new game get new ids there. */
  async function copyForFork({ sourceChatId, targetChatId, targetSessionId, keyMap }) {
    return importInto({ source: await read(sourceChatId), targetChatId, targetSessionId, keyMap })
  }
  /** One game's items, for a save package; null when there are none. */
  async function snapshot(chatId) {
    const value = await read(chatId)
    return value.items.length ? structuredClone(value) : null
  }
  /** Items of a fork or a save package whose version maps into the new game (keyMap: 'turn\0key' → key).
   * attachment, when given, replaces each item's file reference (a save package stores files anew). */
  async function importInto({ source, targetChatId, targetSessionId, keyMap, attachment = ref => ref }) {
    const items = (source && Array.isArray(source.items) ? source.items : []).flatMap(item => {
      const key = keyMap.get(item.turn + '\u0000' + item.key)
      if (!key) return []
      const ref = item.attachment ? attachment(item.attachment) : null
      if (item.attachment && !ref) return []
      // Earlier versions whose file did not come along are dropped.
      const history = (item.history || []).flatMap(entry => { const earlier = attachment(entry.attachment); return earlier ? [{ ...structuredClone(entry), attachment: { ...earlier } }] : [] })
      return [{ ...structuredClone(item), id: pluginMediaId(targetSessionId, id()), key, attachment: ref ? { ...ref } : null, ...(item.history ? { history } : {}) }]
    })
    if (!items.length) return 0
    await update(targetChatId, value => {
      value.items = items
      for (const item of items) value.issued[item.turn] = [item.key]
    }, { skipItems: true, replace: true })
    return items.length
  }
  /** Rebind currently visible items to new text versions after an edit (keyMap: 'turn\0oldKey' → newKey). */
  async function rebindKeys({ chatId, keyMap }) {
    if (!(keyMap instanceof Map) || !keyMap.size) return 0
    const existingTurns = new Set(await turns(chatId))
    if (!existingTurns.size) return 0
    const active = new Map()
    for (const [entry, nextKey] of keyMap) {
      if (typeof entry !== 'string' || typeof nextKey !== 'string' || !nextKey) continue
      const sep = entry.indexOf('\u0000')
      if (sep <= 0) continue
      const turn = Number(entry.slice(0, sep))
      const oldKey = entry.slice(sep + 1)
      if (!existingTurns.has(turn) || !oldKey || oldKey === nextKey) continue
      active.set(entry, nextKey)
    }
    if (!active.size) return 0
    const rememberIssued = entries => {
      for (const [turn, nextKey] of entries) {
        const known = chatId + '\u0000' + turn + '\u0000' + nextKey
        if (issuedKnown.size >= 5000) issuedKnown.clear()
        issuedKnown.add(known)
      }
    }
    if (sql) {
      const { moved, issued } = await sql.rebindKeys(chatId, active, MAX_ISSUED_PER_TURN)
      if (issued.length) rememberIssued(issued)
      return moved
    }
    const reboundIssued = []
    const moved = await update(chatId, value => {
      let count = 0
      for (const item of value.items) {
        const nextKey = active.get(item.turn + '\u0000' + item.key)
        if (!nextKey || nextKey === item.key) continue
        item.key = nextKey
        count += 1
        const keys = (value.issued[item.turn] || []).filter(entry => entry !== nextKey)
        value.issued[item.turn] = [...keys, nextKey].slice(-MAX_ISSUED_PER_TURN)
        reboundIssued.push([item.turn, nextKey])
      }
      return count
    })
    if (reboundIssued.length) rememberIssued(reboundIssued)
    return moved
  }
  /** Turns of a game that hold any plugin media, for building a fork's key map. */
  async function turns(chatId) {
    if (sql) return sql.turns(chatId)
    return [...(await readIndex(chatId)).turns]
  }
  async function removeChat(chatId) {
    indexCache.delete(chatId)
    writeSeq.delete(chatId)
    if (sql) await sql.remove(chatId)
    else await store.remove(pathFor(chatId))
    try { onChatRemoved?.(chatId) } catch {}
    for (const known of issuedKnown) if (known.startsWith(chatId + '\u0000')) issuedKnown.delete(known)
  }
  function publishStreaming({ sessionId, owner, turn, item, itemId }) {
    const key = String(sessionId || '')
    if (!key) throw invalid('sessionId 不能为空')
    if (!Number.isSafeInteger(turn) || turn < 1) throw invalid('turn 必须是正整数')
    const current = streamingBySession.get(key) || []
    // Prune stale streaming entries from the same owner on earlier turns.
    const next = current.filter(entry => !(entry.owner === owner && entry.turn < turn))
    const existingIndex = itemId !== undefined
      ? next.findIndex(entry => entry.id === itemId && entry.owner === owner && entry.turn === turn)
      : -1
    const at = now()
    if (existingIndex >= 0) {
      const previous = next[existingIndex]
      const updated = { ...previous, ...itemFields(item, previous), updatedAt: at }
      next[existingIndex] = updated
      streamingBySession.set(key, next)
      return structuredClone(updated)
    }
    const fields = itemFields(item)
    if (next.length >= MAX_STREAMING_PER_SESSION) throw invalid('本轮流式插件媒体已达上限（' + MAX_STREAMING_PER_SESSION + ' 项）')
    const recordId = itemId !== undefined ? String(itemId) : 'stream:' + pluginMediaId(key, id())
    const record = { id: recordId, owner, turn, key: null, streaming: true, ...fields, createdAt: at, updatedAt: at }
    next.push(record)
    streamingBySession.set(key, next)
    return structuredClone(record)
  }
  function clearStreaming({ sessionId, owner, turn, itemId, fromTurn } = {}) {
    const key = String(sessionId || '')
    const current = streamingBySession.get(key)
    if (!current || !current.length) return 0
    const kept = current.filter(entry => {
      if (owner !== undefined && entry.owner !== owner) return true
      if (itemId !== undefined) return entry.id !== itemId
      if (fromTurn !== undefined) return entry.turn < fromTurn
      if (turn !== undefined) return entry.turn !== turn
      return false
    })
    const removed = current.length - kept.length
    if (!kept.length) streamingBySession.delete(key)
    else if (removed > 0) streamingBySession.set(key, kept)
    return removed
  }
  function listStreaming({ sessionId, owner, turn } = {}) {
    const current = streamingBySession.get(String(sessionId || ''))
    if (!current || !current.length) return []
    return current
      .filter(entry => (owner === undefined || entry.owner === owner) && (turn === undefined || entry.turn === turn))
      .map(entry => structuredClone(entry))
  }
  function streamingTurns(sessionId) {
    const current = streamingBySession.get(String(sessionId || ''))
    if (!current || !current.length) return []
    return [...new Set(current.map(entry => entry.turn))].sort((a, b) => a - b)
  }
  return Object.freeze({ issue, attach, patch, remove, removeVersion, list, find, copyForFork, snapshot, importInto, rebindKeys, turns, removeChat, pathFor, publishStreaming, clearStreaming, listStreaming, streamingTurns })
}

const FILE_MEDIA_TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac'
}

/** Served type of a stored file. Only playable media is served inline; anything else downloads. */
export function pluginFileMediaType(name) {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(String(name || ''))?.[1]?.toLowerCase()
  return FILE_MEDIA_TYPES[extension] || 'application/octet-stream'
}

/** Parse a single `bytes=` range; null means serve the whole file. */
export function pluginMediaRange(header, length) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim())
  if (!match || length <= 0 || (match[1] === '' && match[2] === '')) return null
  let start, end
  if (match[1] === '') { start = Math.max(0, length - Number(match[2])); end = length - 1 }
  else { start = Number(match[1]); end = match[2] === '' ? length - 1 : Math.min(length - 1, Number(match[2])) }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= length) return { invalid: true }
  return { start, end }
}

/** Yield only [start, end] of a chunked byte stream. */
export async function * slicePluginMediaStream(chunks, start, end) {
  let offset = 0
  for await (const chunk of chunks) {
    const from = Math.max(0, start - offset), to = Math.min(chunk.length, end - offset + 1)
    if (from < to) yield chunk.subarray(from, to)
    offset += chunk.length
    if (offset > end) return
  }
}
