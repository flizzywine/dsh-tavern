import { withHistoryReads } from './incremental-json-state.js'
import { createHash } from 'node:crypto'
import { createGameSaveBuilder, iterateSaveRevisions, sessionTitleOf } from './game-save.js'
import { compressSaveImage } from './save-image-compression.js'
import { normalizeResourcePath, resourceKind } from './file-resources.js'
import { computeSceneTarget } from './scene-illustration.js'
import { collectSaveWorldbookDigests } from './scene-worldbook.js'

const str = value => typeof value === 'string' ? value : (value == null ? '' : String(value))

// Attachment references inside saved JSON (scene image versions, images in messages).
function attachmentRefs(value, found = new Map(), skip = new Set()) {
  if (!value || typeof value !== 'object') return found
  if (typeof value.attachmentId === 'string' && typeof value.mediaType === 'string' && value.mediaType.startsWith('image/')) found.set(value.attachmentId, value)
  for (const [key, child] of Object.entries(value)) if (!skip.has(key) && child && typeof child === 'object') attachmentRefs(child, found, skip)
  return found
}

// A live game and its rollback points can use different versions of a resource.
// Compare the actual frozen document, not the library digest from before local edits.
function thinSnapshots(state, bundledResources, boundPath) {
  if (!bundledResources?.size) return state
  const book = state.openingWorldbookSnapshot
  const preset = state.runtimePresetSnapshot
  const bookPath = book?.source?.kind === 'standalone' && book.source.path
  const bookHash = bookPath && bundledResources.get(bookPath)
  const presetHash = state.runtimePresetPath && bundledResources.get(state.runtimePresetPath)
  const next = { ...state }
  const refs = {}
  if (bookHash && bookPath === boundPath && book.version === 1 && book.document &&
    createHash('sha256').update(JSON.stringify(book.document, null, 2) + '\n').digest('hex') === bookHash) {
    const { document, ...snapshot } = book
    refs.worldbook = { snapshot, hash: bookHash }
    delete next.openingWorldbookSnapshot
  }
  if (presetHash && preset?.presetPath === state.runtimePresetPath && preset.presetRevision === presetHash) {
    refs.preset = presetHash
    delete next.runtimePresetSnapshot
  }
  if (refs.worldbook || refs.preset) next.transferSnapshotRefs = refs
  return next
}

export function createGameSaveExporter({ chatForSession, gameSaveSnapshot, readChatRevision,
  fileResources, gameFootprint, sceneWorldbookArchive, getAttachments, exportPluginData,
  requirePluginData = false, tavernVersion, boundWorldbookPath = async () => '', hydratePreset, warn = console.warn }) {
  function exportGameSave(sessionId, options = {}) {
    // Include the live read so the history walk can reuse immutable message
    // blocks already decoded for the current state. Live heads are never cached.
    return withHistoryReads(() => capture(sessionId, options))
  }
  async function capture(sessionId, options) {
    const header = await chatForSession(str(sessionId))
    if (!header) throw new Error('当前 Session 没有绑定 Tavern 对话')
    return await gameSaveSnapshot(header.id, header.sessionId, async ({ chat, session, world: worldSnapshot, sessionBytes }) => {
      const boundPath = options.bundledResources?.size ? await boundWorldbookPath(str(chat.cardPath)).catch(() => '') : ''
      const forExport = async value => {
        const next = thinSnapshots(value, options.bundledResources, value.cardPath === chat.cardPath ? boundPath : '')
        const preset = next.runtimePresetSnapshot
        if (!hydratePreset || !preset?.presetSnapshotRef) return next
        // The source install's document pool is not part of the transfer.
        return { ...next, runtimePresetSnapshot: await hydratePreset(preset) }
      }
      const save = createGameSaveBuilder(chat, undefined, options.sink)
      const digests = options.images !== false ? new Set() : null
      if (digests) collectSaveWorldbookDigests(chat, digests)
      await save.addCurrent(await forExport(chat), session, sessionBytes)
      let revisions = 0
      for await (const { revision, state } of iterateSaveRevisions(chat, readChatRevision)) {
        const exported = await forExport(state)
        if (digests) collectSaveWorldbookDigests(exported, digests)
        await save.addRevision(revision, exported)
        revisions++
      }
      let script = null
      if ((chat.mode || 'story') === 'script') {
        const scriptPath = await fileResources.scriptForCard(chat.cardPath)
        const text = scriptPath ? await fileResources.readText(normalizeResourcePath(scriptPath, resourceKind(scriptPath))) : undefined
        if (text !== undefined) script = { path: scriptPath, text }
      }
      let scene = null
      const media = attachmentRefs(session.events)
      if (digests) {
        const files = await gameFootprint.readSceneFiles(chat.id)
        for (const file of files) attachmentRefs(JSON.parse(file.content.toString('utf8')), media, new Set(['deletedVersions']))
        const worldbooks = await sceneWorldbookArchive.exportSaveDigests(digests)
        scene = { files, worldbooks, attachments: [] }
      }
      const attachments = []
      for (const ref of media.values()) {
        let attachment
        try {
          const image = await getAttachments().readImage(ref)
          attachment = await compressSaveImage({ attachmentId: ref.attachmentId, mediaType: ref.mediaType, data: Buffer.from(image.data) })
          await new Promise(resolve => setImmediate(resolve))
        }
        catch { continue } // Keep the dangling reference if the image is missing.
        attachments.push(await save.addAttachment('scene', attachments.length, attachment))
      }
      if (scene) scene.attachments = attachments
      else if (attachments.length) scene = { files: [], worldbooks: [], attachments }
      const plugins = await pluginSaveContents(chat, save)
      const world = worldSnapshot ? { position: worldSnapshot.position, swipe: worldSnapshot.swipe,
        messageUid: worldSnapshot.messageUid, world: worldSnapshot.world } : null
      const buffer = await save.finalize({ world, script, scene, plugins, tavernVersion, exportedAt: Date.now() })
      const name = (sessionTitleOf(session.events) || str(chat.title) || str(chat.cardName) || 'game').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60)
      const filename = name + '.dshsave'
      if (options.sink) return { filename, bytes: buffer.bytes, revisions, images: attachments.length }
      if (options.format === 'buffer') return { filename, buffer, bytes: buffer.length, revisions, images: attachments.length }
      return { filename, base64: buffer.toString('base64'), bytes: buffer.length, revisions, images: attachments.length }
    })
  }
  // Plugin data and media of the story line shown now, with the files the media point at.
  async function pluginSaveContents(chat, save) {
    let state = null
    try { state = await exportPluginData(chat.id) } catch (error) {
      if (requirePluginData) throw error
      warn('dsh-tavern: 读取插件数据失败，存档不含插件数据:', str(error?.message || error))
    }
    if (!state) return null
    const shown = new Set()
    for (const message of chat.messages || []) {
      if (message?.role !== 'assistant') continue
      const turn = Number(message.turn || (message.greeting ? 1 : 0))
      try { shown.add(turn + '\u0000' + computeSceneTarget(chat, turn).key) } catch {}
    }
    const media = state.media ? { ...state.media, items: state.media.items.filter(item => shown.has(item.turn + '\u0000' + item.key)) } : null
    const attachments = [], seen = new Set(), store = getAttachments()
    for (const ref of (media?.items || []).flatMap(item => [item.attachment, ...(item.history || []).map(entry => entry.attachment)])) {
      if (!ref || seen.has(ref.attachmentId) || !store) continue
      seen.add(ref.attachmentId)
      let data
      try {
        if (ref.mediaType) data = Buffer.from((await store.readImage(ref)).data)
        else {
          const chunks = []
          for await (const chunk of store.readFileStream(ref)) chunks.push(Buffer.from(chunk))
          data = Buffer.concat(chunks)
        }
      } catch { continue }
      attachments.push(await save.addAttachment('plugins', attachments.length, {
        attachmentId: ref.attachmentId, mediaType: ref.mediaType, name: ref.name, data
      }))
    }
    return { data: state.data, media, attachments }
  }
  return exportGameSave
}
