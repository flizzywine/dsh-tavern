import { randomUUID } from 'node:crypto'

// callHost limits requests to 256 KiB and replies to 4 MiB of serialized JSON.
// Keep incomplete transfers short-lived and bound to the originating game.
export function createTransport(tavern, keep) {
  const transfers = new Map()
  const limit = 128 * 1024 * 1024

  function start(gameId, direction, text = '') {
    if (transfers.size >= 8) throw new Error('传输过多，请稍后重试')
    const id = randomUUID()
    transfers.set(id, { gameId, direction, text })
    touch(id)
    return id
  }

  function touch(id) {
    const entry = transfers.get(id)
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => transfers.delete(id), 60000)
    entry.timer.unref()
  }

  function get(id, gameId, direction) {
    const entry = transfers.get(id)
    if (!entry || entry.gameId !== gameId || entry.direction !== direction) throw new Error('传输已过期，请重试')
    touch(id)
    return entry
  }

  keep(() => {
    for (const entry of transfers.values()) clearTimeout(entry.timer)
    transfers.clear()
  })
  keep(tavern.handle('paper-theater:upload', ({ gameId, id, chunk }) => {
    if (typeof chunk !== 'string' || !chunk) throw new Error('缺少传输内容')
    id ||= start(gameId, 'in')
    const entry = get(id, gameId, 'in')
    if (entry.text.length + chunk.length > limit) {
      transfers.delete(id)
      throw new Error('传输内容过大')
    }
    entry.text += chunk
    return { id }
  }))
  keep(tavern.handle('paper-theater:download', ({ gameId, id, offset }) => {
    const entry = get(id, gameId, 'out')
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= entry.text.length) throw new Error('无效偏移量')
    const chunk = entry.text.slice(offset, offset + 1024 * 1024)
    const done = offset + chunk.length === entry.text.length
    if (done) transfers.delete(id)
    return { chunk, done }
  }))

  return (name, handler) => tavern.handle(name, async ({ gameId, uploadId, ...args }) => {
    if (uploadId) {
      const entry = get(uploadId, gameId, 'in')
      transfers.delete(uploadId)
      args = JSON.parse(entry.text)
    }
    const result = await handler({ ...args, sessionId: gameId || args.sessionId })
    const text = JSON.stringify(result)
    if (!text || text.length <= 4 * 1024 * 1024) return result
    if (text.length > limit) throw new Error('返回内容过大')
    return { downloadId: start(gameId, 'out', text) }
  })
}
