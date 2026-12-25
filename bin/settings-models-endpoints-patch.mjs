import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_MODELS_CATALOG_TIMEOUT_MS,
  SETTINGS_MODELS_PATCHED_VERSION,
  patchSettingsModelsSource,
} from '../tavern-plugin/lib/domain/settings-models-endpoints.js'

export {
  DEFAULT_MODELS_CATALOG_TIMEOUT_MS,
  SETTINGS_MODELS_PATCHED_VERSION,
  patchSettingsModelsSource,
}

/**
 * Patch the host's 设置 › 模型 client in place: true when written, false when already patched, null when this DSH's
 * provider card no longer has the shape (left untouched; the caller says so).
 */
export function patchSettingsModelsEndpoints(directory) {
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  if (manifest.name !== '@deepseek-ai/dsh-client-ui-settings-models') throw new Error('最近网址补丁仅适用于 dsh-client-ui-settings-models')
  const file = path.join(directory, 'lib', 'client.js')
  const result = patchSettingsModelsSource(readFileSync(file, 'utf8'))
  if (result.status === 'unmatched') return null
  if (result.status === 'patched') return false
  writeFileSync(file, result.text)
  return true
}
