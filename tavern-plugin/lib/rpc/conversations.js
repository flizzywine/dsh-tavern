import { open } from 'node:fs/promises'

async function stageSave(exportGameSave, args, store) {
  const staging = await store.stage()
  try {
    const handle = await open(staging.file, 'wx')
    let exported
    try {
      const sink = async parts => {
        // A large central directory can exceed the platform's writev limit.
        for (let i = 0; i < parts.length; i += 256) {
          const batch = parts.slice(i, i + 256)
          const { bytesWritten } = await handle.writev(batch)
          const expected = batch.reduce((sum, part) => sum + part.length, 0)
          if (bytesWritten < expected) await handle.writeFile(Buffer.concat(batch, expected).subarray(bytesWritten))
        }
      }
      exported = await exportGameSave(args.sessionId, { images: args.images !== false, format: 'buffer', sink })
    } finally { await handle.close() }
    const stored = exported.buffer || exported.base64
      ? await store.put(exported.buffer ?? Buffer.from(exported.base64, 'base64'), exported.filename)
      : await store.putFile(staging.file, exported.filename)
    return { exported, stored }
  } finally { await staging.cleanup() }
}

// Save list, rename, delete, fork, import and export requests.
// `deps` carries the services ../index.js builds; dispatchMethod routes by method name.
export function createConversationHandlers(deps) {
  const { appendStoryRounds, chatForSession, chatHistoryImporter, conversationForks, deleteChat, deleteChats,
    exportConversation, exportGameSave, importChatHistoryText, importGameSave, listTavernSessions,
    readTavernSettings, sessionInventory, str, updateChat } = deps
  return {
    async listSessions(args) {
      const settings = await readTavernSettings()
      return { sessions: (await listTavernSessions()).filter(chat => chat.requestMode !== 'sillytavern'), capabilities: { trustedCardMode: settings.trustedCardMode !== false } }
    },
    async loadSessionPreviews(args) {
      const chatIds = Array.isArray(args?.chatIds) ? args.chatIds.map(str).filter(Boolean) : []
      return await deps.conversationRegistry.backfillPreviews(chatIds, { limit: Number(args?.limit) || 60 })
    },
    async renameConversation(args) {
      const chat = await chatForSession(args && args.sessionId)
      if (!chat) throw new Error('当前会话没有绑定 Tavern 对话')
      const title = str(args && args.title)
      const saved = await updateChat(chat.id, current => ({ ...current, title }), { source: 'conversation.rename' })
      // Renaming must not report success while the sidebar still has an old title.
      // The normal updateChat summary sync is best effort; retry it strictly here.
      await deps.conversationRegistry.sync(saved)
      return { title: saved.title }
    },
    async setConversationFavorite(args) {
      const chat = await chatForSession(args && args.sessionId)
      if (!chat) throw new Error('当前会话没有绑定 Tavern 对话')
      const favorite = Boolean(args && args.favorite)
      const saved = await updateChat(chat.id, current => {
        const next = { ...current }
        if (favorite) next.favorite = true
        else delete next.favorite
        return next
      }, { source: 'conversation.favorite', metadataOnly: true, touchUpdatedAt: false })
      await deps.conversationRegistry.sync(saved, { metadataOnly: true })
      return { favorite: Boolean(saved.favorite) }
    },
    async markConversationOpened(args) {
      return await deps.conversationRegistry.touch(args && args.sessionId, Date.now())
    },
    // Names of games by id, for plugin pages that list several games (tavernUi.getGames).
    async gameTitles(args) {
      const ids = [...new Set((Array.isArray(args?.gameIds) ? args.gameIds : []).map(str).filter(Boolean))].slice(0, 500)
      const games = {}
      if (!ids.length) return { games }
      const bySession = new Map()
      if (typeof listTavernSessions === 'function') {
        const sessions = await listTavernSessions().catch(() => null)
        if (Array.isArray(sessions)) {
          for (const entry of sessions) {
            if (entry && entry.sessionId) bySession.set(str(entry.sessionId), entry)
          }
        }
      }
      const missing = []
      for (const id of ids) {
        const hit = bySession.get(id)
        if (hit) games[id] = { title: str(hit.title), cardName: str(hit.cardName), cardPath: str(hit.cardPath) }
        else missing.push(id)
      }
      for (let i = 0; i < missing.length; i += 16) {
        const batch = missing.slice(i, i + 16)
        const results = await Promise.all(batch.map(id => chatForSession(id).catch(() => undefined)))
        for (let j = 0; j < batch.length; j++) {
          const chat = results[j]
          if (chat) games[batch[j]] = { title: str(chat.title), cardName: str(chat.cardName), cardPath: str(chat.cardPath) }
        }
      }
      return { games }
    },
    async prepareDeleteChats(args) {
      return await deleteChats(args && args.chatIds, true)
    },
    async deleteChats(args) {
      return await deleteChats(args && args.chatIds)
    },
    async deleteChat(args) {
      return await deleteChat(args && args.chatId)
    },
    async prepareConversationFork(args) {
      return await conversationForks.prepare(args ?? {})
    },
    async forkChat(args) {
      return { fork: await conversationForks.forkChat(args ?? {}) }
    },
    async forkCardWorkbench(args) {
      return { fork: await conversationForks.forkWorkbench(args ?? {}) }
    },
    async getSessionInventory(args) {
      return await sessionInventory.read()
    },
    async exportConversation(args) {
      return await exportConversation(args && args.chatId, args && args.sessionId, args && args.title, args && args.format)
    },
    async importGameSave(args) {
      if (!args?.uploadId) return await importGameSave(args)
      const upload = await deps.uploads.take(args.uploadId)
      try { return await importGameSave(args, { file: upload.file }) }
      finally { await upload.remove() }
    },
    async exportGameSave(args) {
      if (args?.delivery === 'url' && deps.transferExports) {
        const { exported, stored } = await stageSave(exportGameSave, args, deps.transferExports)
        return {
          filename: exported.filename,
          downloadUrl: '/api/dsh-tavern/transfer-export/' + encodeURIComponent(exported.filename) + '?token=' + stored.token,
          bytes: stored.bytes,
          revisions: exported.revisions,
          images: exported.images
        }
      }
      return await exportGameSave(args && args.sessionId, { images: args && args.images !== false })
    },
    async previewChatImport(args) {
      return await chatHistoryImporter.preview(args || {})
    },
    async importChatHistoryText(args) {
      return await importChatHistoryText(args || {})
    },
    async appendStoryRounds(args) {
      return await appendStoryRounds(args || {})
    },
    async rescueChatHistory(args) {
      return await chatHistoryImporter.rescue(args || {})
    },
    async importChatHistory(args) {
      return await chatHistoryImporter.import(args || {})
    },
  }
}
