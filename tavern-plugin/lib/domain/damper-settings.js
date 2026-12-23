import {decisionConnections} from './model-slots.js'
import { DAMPER_PROVIDERS, DAMPER_KEY_REFS, judgeCapabilitiesForProtocol, damperEndpointUrl, validateNarrativeDamperConfig, normalizeDamperGameOverride, applyDamperGameOverride, DAMPER_GAME_OVERRIDE_KEYS } from './narrative-damper.js'

// 这一局的开关存在它自己的插件数据里（随存档导出、分叉一起走），键名与命运之骰、剧情罗盘相同。
export const DAMPER_GAME_DATA_OWNER = 'dsh-tavern-narrative-damper'

const splitGameValues = values => {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('叙事阻尼器本局设置无效')
  const own = {}, shared = {}
  for (const [key, value] of Object.entries(values)) (DAMPER_GAME_OVERRIDE_KEYS.includes(key) ? own : shared)[key] = value
  return { own, shared }
}

/**
 * 宿主的决策模型设置管理连接和默认值，各插件独立选用。兼容旧 RPC 与插件接口，
 * 读写密钥和测试连接都走同一个宿主服务。
 *
 * 密钥只回 `{ configured, source, keyName }`：明文在宿主安全存储里，设置文件与
 * 任何返回给浏览器的结构都不含它。
 *
 * 「启用」按对局记忆：`readGame` / `updateGame` 读写某一局自己的覆盖值，没有记录过的
 * 对局跟随全局 `enabled`；模型连接和其余裁定参数仍然全档共享。
 */
export function createDamperSettings({ readTavernSettings, updateTavernSettings, damper, pluginData = null, chatIdOfSession = null,
  gameDataOwner = DAMPER_GAME_DATA_OWNER, str = value => String(value ?? '') } = {}) {
  if (typeof readTavernSettings !== 'function') throw new TypeError('叙事阻尼器设置需要 readTavernSettings')
  if (typeof updateTavernSettings !== 'function') throw new TypeError('叙事阻尼器设置需要 updateTavernSettings')

  // 没有安全存储（或服务未就绪）时如实回答「没配置」，不伪造一个已配置的状态。
  async function settingsView(config, provider = config.provider, keyName = config.keyName) {
    const credential = damper
      ? await damper.credentialStatus(provider, keyName)
      : { configured: false, source: null, keyName }
    return {
      config,
      providers: DAMPER_PROVIDERS,
      credential,
      endpointUrl: damperEndpointUrl(config)
    }
  }

  async function readGame(chatId) {
    if (!pluginData || !str(chatId)) return null
    const record = await pluginData.readGame({ chatId: str(chatId), owner: gameDataOwner }).catch(() => null)
    const values = normalizeDamperGameOverride(record?.config)
    return Object.keys(values).length ? values : null
  }

  async function writeGamePatch(chatId, own, reset, shared = {}) {
    if (!pluginData || !str(chatId)) throw new Error('叙事阻尼器服务未就绪')
    // 先检查本局开关，再由全局设置服务校验并更新共享参数，避免无效补丁只写入一半。
    if (!reset && Object.values(own).some(value => typeof value !== 'boolean')) throw new Error('本局开关须为布尔值')
    if (Object.keys(shared).length) await updateTavernSettings({ narrativeDamper: shared })
    if (!reset && !Object.keys(own).length) return readGame(chatId)
    const next = reset ? null : { ...await readGame(chatId), ...own }
    await pluginData.saveGame({ chatId: str(chatId), owner: gameDataOwner, data: next ? { config: next } : null })
    return next
  }

  async function updateGame(chatId, { values, reset = false } = {}) {
    return writeGamePatch(chatId, reset ? {} : splitGameValues(values).own, reset)
  }

  async function gameView(chatId) {
    const values = await readGame(chatId)
    const global = (await readTavernSettings()).narrativeDamper
    return { config: applyDamperGameOverride(global, values), game: { values, defaultEnabled: global?.enabled === true } }
  }

  return Object.freeze({
    readGame, updateGame,

    // 带 chatId 时返回这一局生效的配置，以及它自己的覆盖值（没有则为 null）。
    async read({catalog,usage,chatId} = {}) {
      const settings = await readTavernSettings()
      if (!catalog && !usage) {
        if (!chatId) return settingsView(settings.narrativeDamper)
        const view = await gameView(chatId)
        return { ...await settingsView(view.config), game: view.game }
      }
      const selections = settings.modModels?.['dsh.core'] || {}
      if (usage) {
        const {provider,model} = settings.narrativeDamper
        const connections = Object.values(decisionConnections(settings)).filter(damperEndpointUrl).map(({provider,model}) => ({provider,model}))
        return {config:{provider,model},connections,providers:DAMPER_PROVIDERS,selections}
      }
      const view = await settingsView(settings.narrativeDamper)
      const connections = await Promise.all(Object.values(decisionConnections(settings)).map(async route => {
        const {credential,endpointUrl} = await settingsView(route)
        return {...route,credential,endpointUrl}
      }))
      const providers = Object.fromEntries(Object.entries(DAMPER_PROVIDERS).map(([id,preset]) =>
        [id,{...preset,capabilities:judgeCapabilitiesForProtocol(preset.protocol)}]))
      return {...view,providers,connections}
    },

    async update(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('叙事阻尼器设置补丁无效')
      const updated = await updateTavernSettings({ narrativeDamper: patch })
      return settingsView(updated.narrativeDamper)
    },

    // 只改这一局：开关落到对局数据，其余字段照旧写全局；返回这一局生效的完整视图。
    async updateGameConfig(chatId, { values = {}, reset = false } = {}) {
      const { own, shared } = splitGameValues(values)
      const saved = await writeGamePatch(chatId, own, reset, shared)
      const view = await gameView(chatId)
      return { ...await settingsView(view.config), game: view.game, saved }
    },

    async setKey({ provider, value } = {}) {
      if (!damper) throw new Error('叙事阻尼器服务未就绪')
      const id = str(provider)
      const next = value === undefined ? null : value
      if (!Object.hasOwn(DAMPER_KEY_REFS, id)) throw new Error('决策模型提供方无效')
      if (next !== null && (typeof next !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(next))) {
        throw new Error('API Key 须为不含空格或中文的可见 ASCII 字符')
      }
      // 环境变量引用是一种「键名」设置：保存键名、清掉同 provider 下已存的明文，两者不会互相盖住。
      let settings = await readTavernSettings()
      if (next !== null && await damper.isReference(next)) {
        settings = await updateTavernSettings({decisionConnection:{provider:id,keyName:next}})
        await damper.setKey(id, null)
      } else {
        await damper.setKey(id, next)
      }
      const config = settings.narrativeDamper
      return settingsView(config,id,decisionConnections(settings)[id]?.keyName || '')
    },

    async test(config) {
      if (!damper) throw new Error('叙事阻尼器服务未就绪')
      const draft = config === undefined ? undefined : validateNarrativeDamperConfig(config)
      return damper.test(draft)
    }
  })
}
