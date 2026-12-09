import { TAVERN_SETTINGS_PATH } from '../profile-data-store.js'
import { prompt as promptFile, SYSTEM_PROMPT_NAMES } from '../prompt-catalog.js'
import { copyJsonTree } from './copy-json-tree.js'
import { applyTavernSettingsPatch, presentTavernSettings, resolveSystemPrompt } from './tavern-settings.js'

const PROMPT_DEFAULTS_TTL_MS = 500

export async function createTavernSettingsRuntime({ profileData, llm }) {
  const readVersion = typeof profileData.version === 'function'
    ? () => profileData.version(TAVERN_SETTINGS_PATH)
    : async () => ''
  let tavernSettingsDocument = await profileData.readJson(TAVERN_SETTINGS_PATH)
  let cachedVersion = await readVersion()
  let cachedDefaults = null
  let cachedDefaultsAt = 0
  let cachedPresented = null
  let cachedPresentedVersion = null
  let cachedPresentedDefaults = null

  function promptDefaults(force = false) {
    const now = Date.now()
    if (!force && cachedDefaults && (now - cachedDefaultsAt) < PROMPT_DEFAULTS_TTL_MS) {
      return cachedDefaults
    }
    const next = Object.fromEntries(SYSTEM_PROMPT_NAMES.map(function (name) { return [name, promptFile(name)] }))
    if (cachedDefaults && SYSTEM_PROMPT_NAMES.every(name => cachedDefaults[name] === next[name])) {
      cachedDefaultsAt = now
      return cachedDefaults
    }
    cachedDefaults = next
    cachedDefaultsAt = now
    return cachedDefaults
  }
  async function readTavernSettings() {
    const ver = await readVersion()
    const defaults = promptDefaults()
    if (cachedPresented && ver && ver === cachedPresentedVersion && defaults === cachedPresentedDefaults) {
      return copyJsonTree(cachedPresented)
    }
    const raw = await readRawTavernSettings(ver)
    const presented = presentTavernSettings(raw, defaults)
    if (ver) {
      cachedPresented = copyJsonTree(presented)
      cachedPresentedVersion = ver
      cachedPresentedDefaults = defaults
    }
    return presented
  }
  // Import dedupe needs the stored overrides; the presented settings drop them for inactive sets.
  async function readRawTavernSettings(knownVersion) {
    const ver = knownVersion !== undefined ? knownVersion : await readVersion()
    if (ver && ver === cachedVersion && tavernSettingsDocument !== undefined) {
      return copyJsonTree(tavernSettingsDocument)
    }
    tavernSettingsDocument = await profileData.readJson(TAVERN_SETTINGS_PATH)
    cachedVersion = ver || await readVersion()
    return copyJsonTree(tavernSettingsDocument)
  }

  async function updateTavernSettings(patch, { beforeWrite } = {}) {
    if (patch && (Object.hasOwn(patch, 'backgroundModel') || Object.hasOwn(patch, 'backgroundTasks') || Object.hasOwn(patch, 'webSearchEnabled'))) throw new Error('后台配置已移至顶栏的本局设置')
    for (const name of ['defaultForegroundModel', 'defaultBackgroundModel', 'defaultWorkbenchModel', 'defaultCompactionModel']) {
      if (patch?.[name] != null) await llm.resolveCallConfig(patch[name])
    }
    cachedPresented = null
    cachedVersion = null
    tavernSettingsDocument = await profileData.updateJson(TAVERN_SETTINGS_PATH, async function (current) {
      const next = applyTavernSettingsPatch(current, patch)
      await beforeWrite?.(current)
      return next
    })
    const ver = await readVersion()
    cachedVersion = ver
    const defaults = promptDefaults(true)
    const presented = presentTavernSettings(tavernSettingsDocument, defaults)
    if (ver) {
      cachedPresented = copyJsonTree(presented)
      cachedPresentedVersion = ver
      cachedPresentedDefaults = defaults
    }
    return presented
  }
  function runtimePrompt(name) {
    if (name === 'system-append' && tavernSettingsDocument?.systemAppendEnabled === false) return ''
    return resolveSystemPrompt(tavernSettingsDocument, name, promptFile)
  }

  return { readTavernSettings, readRawTavernSettings, updateTavernSettings, runtimePrompt,
    snapshot: () => tavernSettingsDocument }
}
