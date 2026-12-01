import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { patchHideContinueSource } from '../tavern-plugin/lib/domain/hide-continue.js'

export { patchHideContinueSource }

/**
 * 隐藏对话输入框报错后的「继续生成」主按钮：true=本次写入，false=已打过，
 * null=这个 DSH 的输入框没有该形态（原样不动）。
 */
export function patchHideContinue(directory) {
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  if (manifest.name !== '@deepseek-ai/dsh-client-ui-conversation') throw new Error('「继续生成」补丁仅适用于 dsh-client-ui-conversation')
  const file = path.join(directory, 'lib', 'client.js')
  let before
  try { before = readFileSync(file, 'utf8') } catch { return null }
  const result = patchHideContinueSource(before)
  if (result.status === 'unmatched') return null
  if (result.status === 'patched') return false
  writeFileSync(file, result.text)
  return true
}
