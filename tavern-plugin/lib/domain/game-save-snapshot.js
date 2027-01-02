import { createHash } from 'node:crypto'

// Keep the comparison value small while retaining the existing serialization semantics.
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const revision = chat => Number.isSafeInteger(chat?._storageRevision) ? chat._storageRevision : fingerprint(chat)

// Recheck the same JSON representation one event at a time. Session
// persistence exposes plain records, and a single log can span many MiB.
function sessionFingerprint(session) {
  if (!Array.isArray(session?.events) || session.toJSON || session.events.toJSON) return fingerprint(session)
  const hash = createHash('sha256').update('{')
  let separator = ''
  for (const key of Object.keys(session)) {
    if (key === 'events') {
      hash.update(separator + '"events":[')
      for (let i = 0; i < session.events.length; i++) {
        if (i) hash.update(',')
        hash.update(JSON.stringify(session.events[i]) ?? 'null')
      }
      hash.update(']')
    } else {
      const json = JSON.stringify(session[key])
      if (json === undefined) continue
      hash.update(separator + JSON.stringify(key) + ':' + json)
    }
    separator = ','
  }
  return hash.update('}').digest('hex')
}

/**
 * Exporting a save only requires a play chat with no live work mutating it right now.
 * Unlike forking, persisted leftovers from interrupted rounds (a trailing user message,
 * or stale regenInProgress / settleStatus / pending timeline operations) must not block
 * exporting a save or a transfer bundle.
 */
export function assertGameSaveExportable(chat, options = {}) {
  if (!chat) throw new Error('找不到要导出的对话')
  const mode = typeof chat.mode === 'string' && chat.mode ? chat.mode : 'story'
  if (!['story', 'script'].includes(mode)) throw new Error('只有游玩对话可以导出存档')
  if (options.agentRunning === true) throw new Error('当前正文仍在生成，请等待完成后再导出')
  if (options.settlementRunning === true) throw new Error('当前轮次正在状态结算，请等待完成后再导出')
  return true
}

/** Read native history before Chat, then verify both after collecting dependencies.
 * Export may run alongside play, but only a stable snapshot can be returned. */
export function createGameSaveSnapshot({ readChat, readSession, readWorldSnapshot, assertIdle }) {
  return async function capture(chatId, sessionId, collect) {
    const session = await readSession(sessionId)
    // Compress exactly the bytes used for the initial consistency check.
    const sessionBytes = Buffer.from(JSON.stringify(session))
    const nativeVersion = createHash('sha256').update(sessionBytes).digest('hex')
    const chat = await readChat(chatId)
    if (!chat || chat.sessionId !== sessionId) throw new Error('导出目标已变化，请重新打开游戏后重试')
    assertIdle(chat)
    const chatVersion = revision(chat)
    const world = readWorldSnapshot ? await readWorldSnapshot(chatId) : null
    const worldVersion = value => value ? value.chatRevision + ':' + value.worldRevision : ''
    const result = await collect({ chat, session, world, sessionBytes })
    const currentSession = await readSession(sessionId)
    const current = await readChat(chatId)
    const currentWorld = readWorldSnapshot ? await readWorldSnapshot(chatId) : null
    if (!current || current.sessionId !== sessionId || revision(current) !== chatVersion || sessionFingerprint(currentSession) !== nativeVersion || worldVersion(currentWorld) !== worldVersion(world)) {
      throw new Error('导出期间游戏发生变化，请等待当前操作完成后重新导出')
    }
    assertIdle(current)
    return result
  }
}
