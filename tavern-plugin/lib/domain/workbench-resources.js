import { createPlayChatDebugReference, readPlayChatDebugTurn } from './play-chat-debug.js'
import { createResourceWorkspaceProjection } from './resource-workspace-projection.js'

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

export function mountedPlayChats(chat) {
  const items = chat?.workspace?.mountedResources
  return Array.isArray(items) ? items.filter(item => item && item.kind === 'play-chat') : []
}

export function linkedPlayChatReference(chat) {
  return mountedPlayChats(chat)[0] || null
}

export function createWorkbenchResources({ root, listCards, fileResources, readChat, chatForSession, writeChat }) {
  const resourceWorkspaceProjection = createResourceWorkspaceProjection({ root })

  async function resourceBindingProjection() {
    const cards = await listCards()
    return await Promise.all(cards.map(async function (card) {
      return {
        card: { path: card.path, name: card.name },
        script: card.script === null ? null : { path: card.script.path },
        worldbook: await fileResources.worldBookBindingForCard(card.path)
      }
    }))
  }
  async function resourceDiagnosticProjection(chat) {
    const references = mountedPlayChats(chat)
    return await Promise.all(references.map(async function (reference) {
      try {
        const sourceChat = await readChat(reference.chatId)
        if (sourceChat === undefined) return { ref: reference.path, chatId: reference.chatId, turn: reference.turn, status: 'missing' }
        const overview = readPlayChatDebugTurn(chat, sourceChat, reference, { turn: reference.turn, layer: 'overview', limit: 6000 })
        return { ref: overview.ref, chatId: overview.chatId, turn: overview.turn, status: 'available', overview: overview.text,
          sourceUpdatedAt: Math.max(0, Number(reference.sourceUpdatedAt) || 0), cardSnapshotVersion: overview.cardSnapshotVersion, cardSnapshotDigest: overview.cardSnapshotDigest }
      } catch (error) {
        return { ref: str(reference && reference.path), chatId: str(reference && reference.chatId), turn: Math.max(0, Number(reference && reference.turn) || 0),
          status: 'unavailable', error: str(error && error.message || error).slice(0, 1000) }
      }
    }))
  }
  async function publishResourceWorkspace(sessionId, chat) {
    if (!chat || (chat.mode || 'story') !== 'card') return null
    return await resourceWorkspaceProjection.publish({
      sessionId,
      context: {
        chatId: str(chat.id), mode: 'card',
        card: str(chat.cardPath) === '' ? null : { path: str(chat.cardPath), name: str(chat.cardName) },
        // Only linked play records are session resources; files are addressed by path.
        playChats: mountedPlayChats(chat)
      },
      bindings: await resourceBindingProjection(),
      diagnostics: await resourceDiagnosticProjection(chat)
    })
  }

  async function attachPlayChatDebug(targetSessionId, sourceSessionId, turn, options = {}) {
    const targetId = str(targetSessionId)
    const editorChat = await chatForSession(targetId)
    const sourceChat = await chatForSession(str(sourceSessionId))
    if (editorChat === undefined) throw new Error('卡片工作台对话不存在')
    if (sourceChat === undefined) throw new Error('游玩对话不存在')
    const reference = createPlayChatDebugReference(editorChat, sourceChat, turn, { title: options?.title })
    if (!editorChat.workspace || typeof editorChat.workspace !== 'object') editorChat.workspace = {}
    const mounted = Array.isArray(editorChat.workspace.mountedResources) ? editorChat.workspace.mountedResources : []
    // Single linked play chat per card workbench.
    editorChat.workspace.mountedResources = mounted.filter(function (item) {
      return !item || item.kind !== 'play-chat'
    }).concat([reference])
    await writeChat(editorChat, { source: 'play-chat.attach' })
    await publishResourceWorkspace(targetId, editorChat)
    return reference
  }

  async function detachPlayChat(targetSessionId) {
    const targetId = str(targetSessionId)
    const editorChat = await chatForSession(targetId)
    if (editorChat === undefined) throw new Error('卡片工作台对话不存在')
    if (!editorChat.workspace || typeof editorChat.workspace !== 'object') editorChat.workspace = {}
    const mounted = Array.isArray(editorChat.workspace.mountedResources) ? editorChat.workspace.mountedResources : []
    const next = mounted.filter(item => !item || item.kind !== 'play-chat')
    const removed = next.length !== mounted.length
    if (removed) {
      editorChat.workspace.mountedResources = next
      await writeChat(editorChat, { source: 'play-chat.detach' })
      await publishResourceWorkspace(targetId, editorChat)
    }
    return { detached: removed }
  }

  return { publishResourceWorkspace, attachPlayChatDebug, detachPlayChat }
}
