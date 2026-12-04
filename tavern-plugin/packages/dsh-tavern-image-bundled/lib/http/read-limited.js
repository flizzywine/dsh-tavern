export async function readLimited(response, limit) {
  const size = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(size) && size > limit) {
    await response.body?.cancel?.().catch(() => {})
    throw new Error('服务响应超过允许大小')
  }
  const reader = response.body?.getReader?.()
  if (reader) {
    const parts = []; let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > limit) { await reader.cancel().catch(() => {}); throw new Error('服务响应超过允许大小') }
        parts.push(Buffer.from(value))
      }
    } finally { reader.releaseLock?.() }
    return Buffer.concat(parts, total)
  }
  const data = Buffer.from(await response.arrayBuffer())
  if (data.length > limit) throw new Error('服务响应超过允许大小')
  return data
}
