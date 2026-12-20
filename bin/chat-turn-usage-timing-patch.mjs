import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { patchTurnUsageTimingChatSource } from '../tavern-plugin/lib/domain/chat-turn-usage-timing.js'

export { patchTurnUsageTimingChatSource }

export function patchChatTurnUsageTiming(directory) {
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  if (manifest.name !== '@deepseek-ai/dsh-client-ui-chat') throw new Error('本轮用量计时补丁仅适用于 dsh-client-ui-chat')
  const file = path.join(directory, 'lib', 'client.js')
  let before
  try { before = readFileSync(file, 'utf8') } catch { return null }
  const result = patchTurnUsageTimingChatSource(before)
  if (result.status === 'unmatched') return null
  if (result.status === 'patched') return false
  writeFileSync(file, result.text)
  return true
}
