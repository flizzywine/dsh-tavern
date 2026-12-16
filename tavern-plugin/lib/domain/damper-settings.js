import {decisionConnections} from './model-slots.js'
import { DAMPER_PROVIDERS, DAMPER_KEY_REFS, judgeCapabilitiesForProtocol, damperEndpointUrl, validateNarrativeDamperConfig } from './narrative-damper.js'

/**
 * 宿主的决策模型设置管理连接和默认值，各插件独立选用。兼容旧 RPC 与插件接口，
 * 读写密钥和测试连接都走同一个宿主服务。
 *
 * 密钥只回 `{ configured, source, keyName }`：明文在宿主安全存储里，设置文件与
 * 任何返回给浏览器的结构都不含它。
 */
export function createDamperSettings({ readTavernSettings, updateTavernSettings, damper, str = value => String(value ?? '') } = {}) {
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

  return Object.freeze({
    async read({catalog,usage} = {}) {
      const settings = await readTavernSettings()
      if (!catalog && !usage) return settingsView(settings.narrativeDamper)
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
