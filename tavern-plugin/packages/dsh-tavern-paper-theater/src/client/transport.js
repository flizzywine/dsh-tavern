export async function callHost(ui, name, { sessionId: gameId, ...payload }) {
  const text = JSON.stringify(payload)
  let uploadId
  if (text.length > 240 * 1024) {
    // Each character of already serialized JSON can expand to two on the wire.
    const size = 120 * 1024
    for (let i = 0; i < text.length; i += size) {
      const part = await ui.callHost('paper-theater:upload', { gameId, id: uploadId, chunk: text.slice(i, i + size) })
      uploadId = part.id
    }
  }
  const reply = await ui.callHost(name, uploadId ? { gameId, uploadId } : { ...payload, gameId })
  if (!reply?.downloadId) return reply
  let json = ''
  for (;;) {
    const part = await ui.callHost('paper-theater:download', { gameId, id: reply.downloadId, offset: json.length })
    json += part.chunk
    if (part.done) return JSON.parse(json)
  }
}
