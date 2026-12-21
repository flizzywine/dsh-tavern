import { isDeepStrictEqual } from 'node:util'
import { mergeJsonField } from './merge-json-field.js'

const settingsPath = 'tavern-extension-settings.json'
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

function settingsObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('插件设置必须是 JSON 对象')
  return JSON.parse(JSON.stringify(value))
}

/** Profile-owned plugin namespaces, separate from DSH settings and chat history. */
export function createTavernExtensionSettings(profileData) {
  const project = settingsObject
  const writable = settingsObject
  async function read() {
    // ProfileDataStore parses a fresh JSON object on each read; it is already detached.
    const value = await profileData.readJson(settingsPath) ?? {}
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('插件设置必须是 JSON 对象')
    return value
  }

  async function save(settings, expectedSettings, { mergeFields = false, commit, isCommitted } = {}) {
    const next = writable(settings)
    const base = writable(expectedSettings)
    const changed = [...new Set([...Object.keys(base), ...Object.keys(next)])].filter(key =>
      own(base, key) !== own(next, key) || !isDeepStrictEqual(base[key], next[key]))
    const saved = await profileData.updateJson(settingsPath, current => {
      const merged = writable(current ?? {})
      for (const key of changed) {
        const unchanged = own(merged, key) === own(base, key) && isDeepStrictEqual(merged[key], base[key])
        const alreadySaved = own(merged, key) === own(next, key) && isDeepStrictEqual(merged[key], next[key])
        const edit = mergeFields && own(base, key) && own(merged, key) && own(next, key)
          ? mergeJsonField(base[key], merged[key], next[key]) : null
        if (!unchanged && !alreadySaved && !edit?.ok) throw new Error('插件设置已被其他窗口修改，请重新加载后重试: ' + key)
        if (own(next, key)) Object.defineProperty(merged, key, { value: edit?.ok ? edit.value : next[key], enumerable: true, configurable: true, writable: true })
        else delete merged[key]
      }
      if(isDeepStrictEqual(merged,current ?? {}))return undefined
      return merged
    }, { commit, isCommitted, cacheResult: false })
    return project(saved ?? {})
  }

  return Object.freeze({ read, save, version: () => profileData.version(settingsPath) })
}
