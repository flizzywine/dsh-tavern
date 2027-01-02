import path from 'node:path'
import { readFile, rm, stat } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { sceneSaveKeyMap } from './scene-save.js'
import { collectSaveReferences } from './scene-worldbook.js'
import { GAME_SAVE_LIMITS, openGameSave, withGameSaveFile, sessionTitleOf } from './game-save.js'
import { assertImportableSave, assertSaveState, createGameSaveImportContent } from './game-save-import-content.js'
import { withNewChatImport, beginRelaxedSync, endRelaxedSync, relaxedSyncPending } from './conversation-page-store.js'
const str = value => value == null ? '' : String(value)

/** Own import admission, publication and compensating cleanup. A game is published only after all restores succeed. */
export function createGameSaveImporter({ tavernVersion, dataRoot, readCard, prepareGameSaveResources, getAttachments,
  rawWriteChat, conversationRegistry, sessions, profileData, sceneWorldbookArchive, pluginApi,
  restorePresetSnapshot = async chat => chat, adoptConfiguration = chat => chat,
  newChatId = () => 'chat-' + randomUUID(), newSessionId = () => 'session-' + randomUUID() }) {
  const importingGameSaves = new Set()
  async function importGameSave(args, { file, archive, restoreSnapshots } = {}) {
    if (!file && !archive && (typeof args?.fileB64 !== 'string' || !args.fileB64)) throw new Error('请选择 .dshsave 存档文件')
    const size = file ? (await stat(file)).size : 0
    if (size > GAME_SAVE_LIMITS.maxArchiveBytes) {
      throw new Error('存档文件超过 ' + GAME_SAVE_LIMITS.maxArchiveBytes / 1024 ** 2 + ' MiB')
    }
    // Small archives are faster to inflate in one pass than to open hundreds
    // of tiny revision streams. Larger uploads must not hold all media in RAM.
    if (size > 32 * 1024 * 1024) return withGameSaveFile(file, tavernVersion, save => restoreGame(save, args, restoreSnapshots))
    const bytes = file ? await readFile(file) : archive ?? Buffer.from(args.fileB64, 'base64')
    return restoreGame(openGameSave(bytes, { tavernVersion }), args, restoreSnapshots)
  }
  async function restoreGame(save, args, restoreSnapshots) {
    assertImportableSave(save)
    if (!save.card?.archive && !save.card?.payload && !save.chat.cardDefinitionSnapshot && !await readCard(str(save.chat.cardPath)).catch(() => undefined)) throw new Error('存档包里没有人物卡，本机也没有这张卡，无法导入')
    const sourceChatId = str(save.chat.id), sourceSessionId = str(save.session.header?.id || save.chat.sessionId)
    if (!/^[a-zA-Z0-9_-]+$/.test(sourceChatId) || !/^[a-zA-Z0-9_-]+$/.test(sourceSessionId)) throw new Error('存档包里的游戏编号无效')
    if (importingGameSaves.has(sourceChatId)) throw new Error('这份存档正在导入，请稍候')
    importingGameSaves.add(sourceChatId)
    // 一局存档要写几千个不可变块：慢的时候得知道慢在哪个阶段，超过 1 秒才记一次。
    const startedAt = Date.now()
    const stageMs = {}
    let stageFrom = startedAt
    const markStage = stage => { stageMs[stage] = Date.now() - stageFrom; stageFrom = Date.now() }
    let importedResources
    try {
      const chatId = newChatId(), sessionId = newSessionId()
      const latestOnly = args?.latestOnly === true
      const restore = async state => {
        if (!state.transferSnapshotRefs) return
        if (!restoreSnapshots) throw new Error('这份存档引用了迁移包中的共享快照，请直接导入原 .dshtransfer 文件')
        await restoreSnapshots(state, state.transferSnapshotRefs)
        delete state.transferSnapshotRefs
      }
      // Validate before installing resources. Earlier revisions can refer to picture
      // keys from later branches, so index all keys before rewriting the first state.
      await restore(save.chat)
      const pluginKeys = new Map()
      const keyMap = sceneSaveKeyMap([save.chat], chatId, { pluginKeys })
      const references = collectSaveReferences([save.chat])
      for (const { state } of save.readRevisions()) {
        assertSaveState(state)
        if (!latestOnly) await restore(state)
        sceneSaveKeyMap([state], chatId, { result: keyMap, indexedChat: save.chat })
        collectSaveReferences([state], references)
        await setImmediate()
      }
      markStage('historyIndex')
      // 1. Reuse matching resources; isolate conflicting cards and scripts.
      importedResources = await prepareGameSaveResources(save)
      markStage('resources')
      const { cardPath } = importedResources
      // 2. Images: store each picture here, then point every reference at the stored copy.
      const replacedRefs = new Map()
      for (const attachment of save.scene?.attachments || []) {
        if (!attachment.data) continue
        const data = typeof attachment.data === 'function' ? await attachment.data() : attachment.data
        try { replacedRefs.set(attachment.attachmentId, await getAttachments().saveImage({ data, mediaType: attachment.mediaType, name: 'imported-save' })) }
        catch { /* An unreadable picture stays a dangling reference, like a deleted file. */ }
      }
      const content = createGameSaveImportContent(save, { chatId, sessionId, cardPath, replacedRefs, keyMap, pluginKeys })
      const { prepare, rename, renameJson } = content
      let written = false, sessionCreated = false, ownership, saved
      const cwd = path.join(dataRoot, 'resources')
      // 一局存档要盖上千个目录，逐目录 fsync 在手机上就是几十秒。导入期间攒着，
      // 让这局可见之前一次性落盘；崩在中间只会留下用户看不见的半成品。
      beginRelaxedSync()
      let relaxed = true
      const settleDurability = async function () {
        if (!relaxed) return
        relaxed = false
        await endRelaxedSync()
      }
      try {
        await withNewChatImport(path.join(dataRoot, 'chats', chatId), async () => {
          // A save that came without its preset snapshot re-freezes it from the preset it points
          // at: the bundle installed that preset just before these games.
          // 只要最新进度时这些存档点不写：一局 7 份快照就是 7 倍写盘，还带来几千个块。
          for (const { revision, state } of latestOnly ? [] : save.readRevisions()) {
            await restore(state)
            const historyState = await rawWriteChat(adoptConfiguration(await restorePresetSnapshot(prepare(state, revision))), { source: 'game-save.import.history' })
            written = true
            content.recordRevision(revision, historyState._storageRevision)
          }
          markStage('revisions')
          if (latestOnly) stageMs.skippedRevisions = save.manifest.contents.revisions.length
          // An older save enters with this install's configuration adopted, so no later
          // reader migrates (and re-revisions) the game after it is published.
          const current = adoptConfiguration(await restorePresetSnapshot(prepare(save.chat)))
          current.title = (sessionTitleOf(save.session.events) || str(save.chat.title) || str(save.chat.cardName) || '游戏') + '（导入）'
          current.lastOpenedAt = Date.now()
          current.importedSave = { sourceChatId, exportedAt: save.manifest.exportedAt, tavernVersion: save.manifest.tavernVersion }
          saved = await rawWriteChat(current, { source: 'game-save.import',
            ...(save.world ? { worldSelection: { selected: renameJson(save.world) } } : {}) })
          written = true
        })
        markStage('current')
        // 5. Native session: same events and sequence numbers under the new id and this install's cwd.
        const events = renameJson(save.session.events)
        const newDirectory = await sessions.prepare?.(sessionId, cwd)
        let handle
        try {
          handle = await sessions.create({
            sessionId, events, cwd, preset: str(save.session.header?.agentPreset) || 'tavern',
            onSeeded: () => { sessionCreated = true },
          })
        } catch (error) { throw new Error('存档包已损坏：模型会话记录无法恢复（' + str(error?.message || error).slice(0, 200) + '）') }
        sessionCreated = true
        try {
          ownership = await sessions.capture?.(newDirectory)
          await sessions.flush(handle.agent.session)
        } finally {
          try { await handle.dispose() } catch (error) {
            sessionCreated = false
            throw error
          }
        }
        await sessions.attach(sessionId, cwd)
        markStage('session')
        // 6. Scene image records under the new chat.
        if (save.scene) {
          for (const file of save.scene.files) await profileData.writeBytes('scene-images/' + createHash('sha256').update(chatId).digest('hex') + '/' + rename(file.path),
            Buffer.from(JSON.stringify(renameJson(JSON.parse(file.content.toString('utf8'))))))
          await sceneWorldbookArchive.importForSave(chatId, references, save.scene.worldbooks)
        }
        markStage('scene')
        // 7. Plugin data and media, re-keyed to the new game's text versions; their content is the plugins' own.
        if (save.plugins) {
          const files = new Map(), store = getAttachments()
          for (const attachment of save.plugins.attachments) {
            if (!attachment.data || !store) continue
            const data = typeof attachment.data === 'function' ? await attachment.data() : attachment.data
            try {
              files.set(attachment.attachmentId, attachment.mediaType
                ? await store.saveImage({ data, mediaType: attachment.mediaType, name: 'imported-save' })
                : await store.saveFile({ data, name: attachment.name || 'file' }))
            } catch { /* The item that needs it is left out. */ }
          }
          await pluginApi.importGame({ targetChatId: chatId, targetSessionId: sessionId, keyMap: content.pluginKeys, data: save.plugins.data, media: save.plugins.media,
            attachment: ref => files.has(ref.attachmentId) ? { ...ref, ...files.get(ref.attachmentId) } : null })
        }
        markStage('plugins')
        stageMs.directories = relaxedSyncPending()
        await settleDurability()
        await conversationRegistry.publish(saved)
        markStage('publish')
      } catch (error) {
        await settleDurability().catch(() => {})
        if (sessionCreated) {
          try {
            if (await sessions.remove(sessionId, cwd, ownership) !== false) await sessions.detach(sessionId, cwd)
          } catch {}
        }
        if (written) try { await conversationRegistry.remove(chatId) } catch {}
        try { await sceneWorldbookArchive.forgetChat(chatId) } catch {}
        try { await rm(path.join(dataRoot, 'scene-images', createHash('sha256').update(chatId).digest('hex')), { recursive: true, force: true }) } catch {}
        throw error
      }
      const elapsed = Date.now() - startedAt
      if (process.env.DSH_TAVERN_FSYNC_COUNT === '1') console.log('TAVERN-FSYNC', JSON.stringify(Object.assign({ elapsed }, globalThis.__tavernFsync || {})))
      console.log('TAVERN-STORE-STATS', JSON.stringify(globalThis.__tavernStoreStats||{}))
      console.log('TAVERN-COUNTS', JSON.stringify(globalThis.__c||{}))
      if (elapsed >= 1000) {
        console.log('dsh-tavern: 导入存档「' + str(saved.title) + '」用时 ' + elapsed + ' ms（' +
          Object.entries(stageMs).map(function (row) { return row[0] + ' ' + row[1] }).join(' / ') + '）')
      }
      return { chatId, sessionId, cardPath, title: saved.title, revisions: save.manifest.contents.revisions.length, images: replacedRefs.size, warnings: content.warnings, stageMs: elapsed >= 300 ? stageMs : undefined }
    } catch (error) {
      try { await importedResources?.rollback() } catch {}
      throw error
    } finally { importingGameSaves.delete(sourceChatId) }
  }
  return importGameSave
}
