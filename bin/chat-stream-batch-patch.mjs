import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { patchSessionStreamBatchSource } from '../tavern-plugin/lib/domain/chat-stream-batch.js'

export { patchSessionStreamBatchSource }

export function patchChatStreamBatch(directory) {
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  if (manifest.name !== '@deepseek-ai/dsh-api-session-controller') throw new Error('流式分片合并补丁仅适用于 dsh-api-session-controller')
  const file = path.join(directory, 'lib', 'client.js')
  let before
  try { before = readFileSync(file, 'utf8') } catch { return null }
  const result = patchSessionStreamBatchSource(before)
  if (result.status === 'unmatched') return null
  if (result.status === 'patched') return false
  writeFileSync(file, result.text)
  return true
}
