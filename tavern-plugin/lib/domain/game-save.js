import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { copyJsonTree } from './copy-json-tree.js'
import { openZipFile } from './zip-file.js'
import { createZipWriter, readZipEntries, writeZipEntries } from './zip-entries.js'
import { checkpointCompletionRevisions } from './story-checkpoint-revisions.js'

// A game save package carries one game to another install: the save with the history its
// rollback and regeneration need, the native session, the card it was started from and,
// optionally, its scene images. Importing always creates a new game.
export const GAME_SAVE_FORMAT = 'dsh-tavern-save'
export const GAME_SAVE_FORMAT_VERSION = 2
const MAX_REVISIONS = 400
// Saves carry whole histories and every scene image, so they get more room than other archives.
// The compatibility RPCs still carry a save as a single Base64 string.
export const GAME_SAVE_LIMITS = { maxArchiveBytes: 256 * 1024 * 1024, maxExpandedBytes: 1024 * 1024 * 1024 }
const SIZE_PARTS = [['对话与回退历史', /^(chat|nodes|session)\//], ['图片', /^(scene|plugins)\/attachments\//], ['角色卡与世界书', /^(card|script|scene\/worldbooks)\//]]
const sha = value => createHash('sha256').update(value).digest('hex')
const safeSegment = value => String(value).replace(/[^a-zA-Z0-9_.-]/g, '_')

function checkpointRevisions(state) {
  const revisions = []
  for (const checkpoint of state?.timeline?.checkpoints || []) {
    revisions.push(Number(checkpoint?.beforeRevision), ...checkpointCompletionRevisions(state.timeline, checkpoint))
  }
  return revisions
}

/** Walk rollback and completed story prefixes with only revision IDs in the queue. */
export async function* iterateSaveRevisions(chat, readRevision) {
  const visited = new Set([chat._storageRevision])
  const pending = new Set(checkpointRevisions(chat))
  let found = 0
  for (const revision of pending) {
    if (!Number.isSafeInteger(revision) || revision < 0 || visited.has(revision)) continue
    visited.add(revision)
    let state
    try { state = await readRevision(chat.id, revision) }
    catch (error) {
      // History older than the kept window may have been cleaned up.
      if (error?.code === 'DSH_TAVERN_REVISION_NOT_FOUND') continue
      throw error
    }
    if (!state || state._storageRevision !== revision) continue
    if (++found > MAX_REVISIONS) throw new Error('这局的回退历史过长，暂不能导出')
    for (const next of checkpointRevisions(state)) if (!visited.has(next)) pending.add(next)
    yield { revision, state }
  }
}

export async function collectSaveRevisions(chat, readRevision) {
  const revisions = []
  for await (const item of iterateSaveRevisions(chat, readRevision)) revisions.push(item)
  return revisions.sort((a, b) => a.revision - b.revision)
}

// Revisions repeat almost everything: the card and worldbook snapshots, and every message but the
// last few. Format 2 stores each JSON subtree of at least NODE_MIN_CHARS once, by content hash,
// so a long history costs about one copy of the game instead of one per rollback point.
// Format 1 only shared whole top-level values ($dshSaveBlob); its packages still read.
const NODE_MIN_CHARS = 1024
const NODE_PACK_CHARS = 8 * 1024 * 1024

// Returns the packed JSON text of value, built bottom-up so each level is serialized once.
function packValue(value, nodes, root = false) {
  let json
  if (Array.isArray(value)) json = '[' + value.map(item => packValue(item, nodes) ?? 'null').join(',') + ']'
  else if (value && typeof value === 'object' && typeof value.toJSON !== 'function') {
    const parts = []
    for (const [key, item] of Object.entries(value)) {
      const packed = root && key === 'messages' && Array.isArray(item) && nodes.messages
        ? nodes.messages(item) : packValue(item, nodes)
      if (packed !== undefined) parts.push(JSON.stringify(key) + ':' + packed)
    }
    json = '{' + parts.join(',') + '}'
  } else if (typeof value === 'string' && value.length >= NODE_MIN_CHARS) {
    // The active swipe and message body often carry identical text. Format 2
    // readers already resolve primitive JSON nodes as well as containers.
    if (value === nodes.lastString) return nodes.lastRef
    nodes.lastString = value
    nodes.lastRef = packNode(JSON.stringify(value), nodes)
    return nodes.lastRef
  } else return JSON.stringify(value)
  return root ? json : packNode(json, nodes)
}

function packNode(json, nodes) {
  if (json.length < NODE_MIN_CHARS) return json
  const id = sha(json)
  nodes.set(id, json)
  return '{"$dshSaveNode":"' + id + '"}'
}

function unpackValue(value, store) {
  if (Array.isArray(value)) return value.map(item => unpackValue(item, store))
  if (!value || typeof value !== 'object') return value
  const keys = Object.keys(value)
  if (keys.length === 1 && typeof value.$dshSaveNode === 'string') return unpackValue(parseStored(store.nodes, value.$dshSaveNode, store), store)
  if (keys.length === 1 && typeof value.$dshSaveBlob === 'string') return parseStored(store.blobs, value.$dshSaveBlob)
  const result = {}
  for (const key of keys) result[key] = unpackValue(value[key], store)
  return result
}

function parseStored(map, id, store) {
  if (!map.has(id)) throw new Error('存档包缺少数据块：' + id.slice(0, 12))
  // Packed nodes are immutable templates. unpackValue creates fresh containers
  // on each visit, sharing only primitive values such as long message strings.
  const entry = map.get(id)
  if (!Buffer.isBuffer(entry)) return entry.value
  try {
    const value = JSON.parse(entry.toString('utf8'))
    // Bound the template cache even when the package contains mostly unique nodes.
    if (store && entry.length <= store.remainingCacheBytes) {
      store.remainingCacheBytes -= entry.length
      map.set(id, { value })
    }
    return value
  } catch { throw new Error('存档包已损坏：数据块无法读取') }
}

// One node per line ("<sha256> <json>"; serialized JSON has no raw newlines), a few MB per file.
function* nodeFiles(nodes, start = 0, limit = NODE_PACK_CHARS) {
  let lines = [], size = 0, index = start
  function flush() {
    const content = Buffer.allocUnsafe(size - 1)
    let at = 0
    for (const [id, json] of lines) {
      if (at) content[at++] = 10
      at += content.write(id, at, 'ascii')
      content[at++] = 32
      at += content.write(json, at)
    }
    lines = []
    size = 0
    return { path: 'nodes/' + index++ + '.txt', content }
  }
  for (const pair of nodes) {
    const bytes = Buffer.byteLength(pair[1]) + 66
    if (size && size + bytes > limit) yield flush()
    lines.push(pair)
    size += bytes
  }
  if (size) yield flush()
}

/**
 * input: { chat, world?: {position, swipe, messageUid, world}, revisions: [{revision, state}], session: {header, inheritedEventCount, events},
 *   card: {path, payload?, archive?} (a JSON/PNG import payload and optional native DSHCARD bytes), script?: {path, text}, scene?: {files: [{path, content}], worldbooks: [{digest, content}],
 *   attachments: [{attachmentId, mediaType, data}]}, plugins?: {data, media, attachments: [{attachmentId, mediaType?, name?, data}]},
 *   tavernVersion, exportedAt }
 */
export function buildGameSave(input, limits = GAME_SAVE_LIMITS) {
  const nodes = new Map()
  const entries = [{ path: 'chat/current.json', content: packValue(input.chat, nodes, true) }]
  if (input.world) entries.push({ path: 'chat/world.json', content: packValue(input.world, nodes, true) })
  for (const { revision, state } of input.revisions) entries.push({ path: revisionPath(revision), content: packValue(state, nodes, true) })
  entries.push(...saveResources(input), ...nodeFiles(nodes))
  entries.unshift(saveManifest(input.chat, input, input.revisions.map(item => item.revision)))
  const totals = new Map()
  for (const entry of entries) countSize(totals, entry.path, Buffer.byteLength(entry.content))
  return writeZipEntries(entries, { readable: true, label: '存档包', ...limits, oversized: () => describeSize(totals) })
}

const revisionPath = revision => 'chat/revisions/' + revision + '.json'

// Keep key order as well as values: a different JSON encoding must never
// inherit the previous revision's content hash.
function sameJson(left, right) {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(left), other = Object.keys(right)
  return keys.length === other.length && keys.every((key, i) => key === other[i] && sameJson(left[key], right[key]))
}

// Many media formats are already compressed. Sample three regions before
// spending a full deflate pass on a large opaque attachment.
function shouldCompress(path, data) {
  if (data.length < 256 * 1024 || !path.endsWith('.bin')) return true
  const size = 4096
  const sample = Buffer.concat([data.subarray(0, size), data.subarray(data.length >>> 1, (data.length >>> 1) + size), data.subarray(-size)])
  return deflateRawSync(sample, { level: 1 }).length < sample.length
}

/** Reuse unchanged packed messages from one revision, never the full history. */
export function createGameSaveBuilder(chat, limits = GAME_SAVE_LIMITS, sink) {
  const chunks = [], totals = new Map(), seen = new Set(), pending = new Map(), revisions = []
  const zip = createZipWriter(sink ?? (parts => { for (const part of parts) chunks.push(part) }), {
    label: '存档包', deferLarge: true, shouldCompress, ...limits, oversized: () => describeSize(totals),
    onEntry: (entry, bytes) => countSize(totals, entry, bytes),
  })
  const baseline = []
  const nodes = {
    messages(messages) {
      const packed = messages.map((message, index) => {
        const known = baseline[index]
        if (known && sameJson(known.message, message)) return known.packed
        const text = packValue(message, nodes) ?? 'null'
        baseline[index] = { message: copyJsonTree(message), packed: text }
        return text
      })
      baseline.length = messages.length
      return packNode('[' + packed.join(',') + ']', nodes)
    },
    set(id, json) {
      if (seen.has(id)) return
      seen.add(id)
      pending.set(id, json)
    },
  }
  let nextPack = 0
  async function addState(path, state) {
    await zip.addEntry(path, packValue(state, nodes, true))
    for (const file of nodeFiles(pending, nextPack, 1024 * 1024)) {
      await zip.addEntry(file.path, file.content)
      nextPack++
    }
    pending.clear()
  }
  return {
    async addCurrent(state, session, sessionBytes) {
      await addState('chat/current.json', state)
      if (session) await zip.addEntry('session/foreground.json', sessionBytes ?? JSON.stringify(session))
    },
    async addAttachment(group, index, { data, ...metadata }) {
      await zip.addEntry(group + '/attachments/' + index + '.bin', data)
      return metadata
    },
    async addRevision(revision, state) {
      await addState(revisionPath(revision), state)
      revisions.push(revision)
    },
    async finalize(input) {
      // Optional and additive, understood by readers that restore detached world state.
      if (input.world) await addState('chat/world.json', input.world)
      for (const file of saveResources(input)) await zip.addEntry(file.path, file.content)
      await zip.addEntry('manifest.json', saveManifest(chat, input, revisions.sort((a, b) => a - b)).content)
      const { bytes } = await zip.finalize()
      return sink ? { bytes } : Buffer.concat(chunks, bytes)
    },
  }
}

function* saveResources(input) {
  const json = (path, value) => ({ path, content: JSON.stringify(value) })
  if (input.session) yield json('session/foreground.json', input.session)
  if (input.card?.payload) yield json('card/payload.json', input.card.payload)
  if (input.card?.archive) yield { path: 'card/card.dshcard', content: input.card.archive }
  if (input.script) yield json('script/script.json', input.script)
  const scene = input.scene
  if (scene) {
    for (const file of scene.files) yield { path: 'scene/files/' + safeSegment(file.path), content: file.content }
    for (const book of scene.worldbooks) yield { path: 'scene/worldbooks/' + safeSegment(book.digest) + '.json', content: book.content }
    for (const [index, attachment] of scene.attachments.entries()) if (attachment.data) yield { path: 'scene/attachments/' + index + '.bin', content: attachment.data }
    yield json('scene/attachments.json', scene.attachments.map((attachment, index) => ({ attachmentId: attachment.attachmentId, mediaType: attachment.mediaType, file: 'scene/attachments/' + index + '.bin' })))
  }
  // Plugin data and media stay with the files they point at.
  const plugins = input.plugins
  if (plugins) {
    yield json('plugins/data.json', plugins.data ?? null)
    yield json('plugins/media.json', plugins.media ?? null)
    for (const [index, attachment] of plugins.attachments.entries()) if (attachment.data) yield { path: 'plugins/attachments/' + index + '.bin', content: attachment.data }
    yield json('plugins/attachments.json', plugins.attachments.map((attachment, index) => ({ attachmentId: attachment.attachmentId,
      ...(attachment.mediaType ? { mediaType: attachment.mediaType } : {}), ...(attachment.name ? { name: attachment.name } : {}), file: 'plugins/attachments/' + index + '.bin' })))
  }
}

function saveManifest(chat, input, revisions) {
  const assistantTurns = (chat.messages || []).filter(message => message?.role === 'assistant').length
  const scene = input.scene
  return { path: 'manifest.json', content: JSON.stringify({
    format: GAME_SAVE_FORMAT, formatVersion: GAME_SAVE_FORMAT_VERSION, tavernVersion: input.tavernVersion, exportedAt: input.exportedAt,
    source: { chatId: chat.id, sessionId: chat.sessionId, cardPath: chat.cardPath, cardName: chat.cardName, title: chat.title || '', mode: chat.mode || 'story', turns: assistantTurns },
    contents: { revisions, card: Boolean(input.card?.payload || input.card?.archive), script: Boolean(input.script), sceneImages: Boolean(scene), attachments: scene ? scene.attachments.length : 0, plugins: Boolean(input.plugins) }
  }, null, 2) }
}

function countSize(totals, path, bytes) {
  const part = SIZE_PARTS.find(([, pattern]) => pattern.test(path))?.[0] || '其他'
  totals.set(part, (totals.get(part) || 0) + bytes)
}

function describeSize(totals) {
  return '（' + [...totals].sort((a, b) => b[1] - a[1]).map(([part, bytes]) => part + ' ' + (bytes / 1048576).toFixed(1) + ' MB').join('，') + '）'
}

/** Parse and validate a package; returns the same shape buildGameSave takes, with states unpacked. */
export function readGameSave(buffer, options) {
  const { readRevisions, ...save } = openGameSave(buffer, options)
  return { ...save, revisions: [...readRevisions()] }
}

/** Replay the packed history without retaining expanded states between passes. */
export function openGameSave(buffer, { tavernVersion, limits = GAME_SAVE_LIMITS } = {}) {
  return decodeGameSave(readZipEntries(buffer, { label: '存档包', ...limits }), tavernVersion)
}

// For uploads keep binary attachments on disk until their turn to be
// restored. No zip handle escapes the import, even on preflight failure.
export async function withGameSaveFile(file, tavernVersion, restore) {
  const zip = await openZipFile(file, { label: '存档包', ...GAME_SAVE_LIMITS, maxEntries: 10000 })
  try {
    const files = new Map()
    const store = createNodeStore()
    const attachment = /^(scene|plugins)\/attachments\/\d+\.bin$/
    const isStreamedPack = entry => entry.path.startsWith('nodes/') && entry.size > 1024 * 1024
    // Only the sequential preflight loop borrows this input buffer.
    let capacity = 0
    for (const entry of zip.entries.values()) {
      if (attachment.test(entry.path) || isStreamedPack(entry) || entry.method !== 8) continue
      if (Math.max(entry.size, entry.compressedSize) <= 8 * 1024 ** 2) capacity = Math.max(capacity, entry.compressedSize)
    }
    const scratch = Buffer.allocUnsafe(capacity)
    for (const [path, entry] of zip.entries) {
      if (attachment.test(path)) {
        files.set(path, () => zip.readBuffer(entry, GAME_SAVE_LIMITS.maxExpandedBytes))
        continue
      }
      if (isStreamedPack(entry)) {
        await indexNodeStream(store, await zip.stream(entry))
        continue
      }
      const data = await zip.readBuffer(entry, GAME_SAVE_LIMITS.maxExpandedBytes, scratch)
      if (path.startsWith('nodes/')) indexNodes(store, data, true)
      else files.set(path, data)
    }
    return await restore(decodeGameSave(files, tavernVersion, store))
  } finally { await zip.close() }
}

function createNodeStore() {
  return { blobs: new Map(), nodes: new Map(), remainingCacheBytes: 32 * 1024 * 1024 }
}

// Old writers produced multi-MiB packs. Keep only a partial line while
// inflating them, including when an individual message spans many chunks.
async function indexNodeStream(store, stream) {
  let pieces = []
  for await (const chunk of stream) {
    let start = 0
    if (pieces.length) {
      const end = chunk.indexOf(10)
      if (end < 0) { pieces.push(chunk); continue }
      pieces.push(chunk.subarray(0, end))
      indexNodes(store, Buffer.concat(pieces), true)
      pieces = []
      start = end + 1
    }
    const next = chunk.lastIndexOf(10) + 1
    if (next > start) indexNodes(store, chunk.subarray(start, next), true)
    if (next < chunk.length) pieces.push(chunk.subarray(next))
  }
  if (pieces.length) indexNodes(store, Buffer.concat(pieces), true)
}

function indexNodes(store, data, eager = false) {
  let start = 0
  while (start < data.length) {
    const newline = data.indexOf(10, start)
    const end = newline < 0 ? data.length : newline
    if (end > start) {
      const id = data.toString('utf8', start, Math.min(start + 64, end))
      const entry = data.subarray(start + 65, end)
      store.nodes.set(id, entry)
      // Release each file before inflating the next one when it fits the
      // template cache. Beyond the budget retain only packed byte slices.
      if (eager && entry.length <= store.remainingCacheBytes) parseStored(store.nodes, id, store)
    }
    start = end + 1
  }
}

function decodeGameSave(files, tavernVersion, store = createNodeStore()) {
  const text = path => { const data = files.get(path); if (!data) throw new Error('存档包缺少 ' + path); return data.toString('utf8') }
  const parse = (value, path) => { try { return JSON.parse(value) } catch { throw new Error('存档包已损坏：' + path + ' 无法读取') } }
  const manifest = parse(text('manifest.json'), 'manifest.json')
  if (manifest?.format !== GAME_SAVE_FORMAT) throw new Error('这不是 DSH Tavern 存档包')
  if (!Number.isSafeInteger(manifest.formatVersion) || manifest.formatVersion > GAME_SAVE_FORMAT_VERSION) throw new Error('存档包格式（第 ' + manifest.formatVersion + ' 版）比当前酒馆支持的新，请先更新酒馆再导入')
  if (tavernVersion && newerVersion(manifest.tavernVersion, tavernVersion)) throw new Error('存档由更新版本的酒馆（' + manifest.tavernVersion + '）导出，当前是 ' + tavernVersion + '，请先更新酒馆再导入')
  for (const [path, data] of files) {
    if (path.startsWith('blobs/')) store.blobs.set(path.slice(6, -5), data)
    else if (path.startsWith('nodes/')) indexNodes(store, data)
  }
  const state = path => unpackValue(parse(text(path), path), store)
  function* readRevisions() {
    for (const revision of manifest.contents.revisions) yield { revision, state: state('chat/revisions/' + revision + '.json') }
  }
  let scene = null
  if (manifest.contents.sceneImages) {
    scene = {
      files: [...files].filter(([path]) => path.startsWith('scene/files/')).map(([path, data]) => ({ path: path.slice('scene/files/'.length), content: data })),
      worldbooks: [...files].filter(([path]) => path.startsWith('scene/worldbooks/')).map(([path, data]) => ({ digest: path.slice('scene/worldbooks/'.length, -5), content: data })),
      attachments: JSON.parse(text('scene/attachments.json')).map(item => ({ attachmentId: item.attachmentId, mediaType: item.mediaType, data: files.get(item.file) }))
    }
  }
  // Packages from before plugin data was saved simply have none.
  const plugins = manifest.contents.plugins && files.has('plugins/attachments.json') ? {
    data: parse(text('plugins/data.json'), 'plugins/data.json'),
    media: parse(text('plugins/media.json'), 'plugins/media.json'),
    attachments: parse(text('plugins/attachments.json'), 'plugins/attachments.json').map(item => ({ attachmentId: item.attachmentId, mediaType: item.mediaType, name: item.name, data: files.get(item.file) }))
  } : null
  const save = {
    manifest, plugins,
    chat: state('chat/current.json'),
    world: files.has('chat/world.json') ? state('chat/world.json') : null,
    readRevisions,
    session: parse(text('session/foreground.json'), 'session/foreground.json'),
    card: files.has('card/payload.json') || files.has('card/card.dshcard') ? { path: manifest.source.cardPath,
      ...(files.has('card/payload.json') ? { payload: JSON.parse(text('card/payload.json')) } : {}),
      ...(files.has('card/card.dshcard') ? { archive: files.get('card/card.dshcard') } : {}) } : null,
    script: files.has('script/script.json') ? JSON.parse(text('script/script.json')) : null,
    scene
  }
  // Only the history roots are read again. The other entries are owned by
  // the parsed save or by the packed node store.
  for (const path of files.keys()) if (!path.startsWith('chat/revisions/')) files.delete(path)
  return save
}

function newerVersion(left, right) {
  const parts = value => String(value || '').split(/[.-]/).map(part => Number.parseInt(part, 10) || 0)
  const a = parts(left), b = parts(right)
  for (let index = 0; index < Math.max(a.length, b.length); index++) if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) > (b[index] || 0)
  return false
}

/** Last native title shared by save export naming and imported game naming. */
export function sessionTitleOf(events) {
  const title = [...(events || [])].reverse().find(event => event?.type === 'session/title')?.data?.title
  return title == null ? '' : String(title).trim()
}
