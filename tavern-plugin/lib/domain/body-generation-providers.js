import { copyPluginRegexScripts } from './st-contract-service.js'
import { bodyGenerationError } from './body-generation-failure.js'
import { randomUUID } from 'node:crypto'
import { untilAborted } from './plugin-callback.js'
import { publicBodyMaterials } from './body-generation-materials.js'

export const STCONTEXT_BODY_PROVIDER = 'dsh-tavern-STcontext:st-context'
export const HOST_BODY_ROUTE = Object.freeze({ mode: 'host', provider: '', hostRegex: false })

export function stcontextDefaultMode(settings) {
  if (!settings?.storyGenerationProvider) return 'plugin-direct'
  return settings.storyGenerationProvider === STCONTEXT_BODY_PROVIDER ? settings.storyGenerationMode ?? 'host' : 'host'
}

function jsonConfig(value) {
  if (value === undefined) return null
  const json = JSON.stringify(value)
  if (json === undefined || Buffer.byteLength(json) > 2 * 1024 * 1024) throw new Error('生成器配置必须是最多 2 MB 的 JSON')
  return JSON.parse(json)
}
export function createBodyGenerationProviders({ allowed, isGlobal = () => true, report = () => {}, timeoutMs = 600000, eligibilityTimeoutMs = 250 }) {
  const providers = new Map(), running = new Set()
  async function requireProvider(id, gameId) {
    const provider = providers.get(id)
    if (!provider || !await allowed(provider.owner, gameId) || providers.get(id) !== provider) throw new Error('正文生成插件不可用，请检查插件和正文生成设置')
    return provider
  }
  async function invoke(provider, gameId, signal, callback, { deadlineMs = timeoutMs, timeoutError } = {}) {
    signal?.throwIfAborted()
    const controller = new AbortController(), task = { provider, gameId, controller }
    const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])])
    const timer = setTimeout(() => controller.abort(timeoutError ?? Object.assign(new Error('插件正文生成超时'), { code: 'TAVERN_PLUGIN_BODY_TIMEOUT' })), deadlineMs)
    running.add(task)
    try {
      const value = await untilAborted(Promise.resolve().then(async () => {
        combined.throwIfAborted()
        if (providers.get(provider.id) !== provider) throw new Error('正文生成插件已更换')
        const result = await callback(combined)
        combined.throwIfAborted()
        if (await requireProvider(provider.id, gameId) !== provider) throw new Error('正文生成插件已更换')
        return result
      }), combined)
      combined.throwIfAborted()
      return value
    } finally { clearTimeout(timer); running.delete(task); controller.abort() }
  }
  return {
    register(owner, entry) {
      const id = owner + ':' + entry.name
      if (providers.has(id)) throw new Error('正文生成器已注册：' + id)
      const provider = { ...entry, owner, id, registration: randomUUID() }
      providers.set(id, provider)
      return () => {
        if (providers.get(id) === provider) providers.delete(id)
        for (const task of running) if (task.provider === provider) task.controller.abort(new Error('正文生成插件已卸载'))
      }
    },
    async list(gameId) {
      const result = []
      for (const { id, owner, name, title } of providers.values()) {
        if (!gameId || await Promise.resolve().then(() => allowed(owner, gameId)).catch(() => false)) result.push({ id, owner, name, title })
      }
      return result
    },
    require: requireProvider,
    async enabledForGame(provider, gameId, signal) {
      if (typeof provider.enabledForGame !== 'function') return undefined
      const timeoutError = new Error('回调超时')
      try {
        if (!await isGlobal(provider.owner)) return undefined
        if (await requireProvider(provider.id, gameId) !== provider) return false
        const start = performance.now()
        const value = await invoke(provider, gameId, signal, async callbackSignal => {
          try { return await provider.enabledForGame(Object.freeze({ gameId, signal: callbackSignal })) }
          catch (cause) {
            if (!callbackSignal.aborted) report(gameId, provider.owner, 'bodyGenerator.enabledForGame', new Error('回调抛出异常'))
            throw cause
          }
        }, { deadlineMs: eligibilityTimeoutMs, timeoutError })
        signal?.throwIfAborted()
        if (performance.now() - start >= eligibilityTimeoutMs) throw timeoutError
        return value === true
      } catch (cause) {
        signal?.throwIfAborted()
        if (cause === timeoutError) report(gameId, provider.owner, 'bodyGenerator.enabledForGame', timeoutError)
        return false
      }
    },
    async controlRoute(gameId) {
      const matches = []
      for (const provider of providers.values()) {
        if (provider.controlInput === true && await Promise.resolve().then(() => allowed(provider.owner, gameId)).catch(() => false)) matches.push(provider)
      }
      if (matches.length > 1) throw new Error('多个插件同时接管对话输入，请只启用一个控制插件')
      return matches.length ? { mode: 'plugin-direct', provider: matches[0].id } : null
    },
    async prepare(id, { gameId, reason, signal, registration }) {
      const provider = await requireProvider(id, gameId)
      if (registration && registration !== provider.registration) throw new Error('正文生成插件已更换，请重新生成')
      let config
      try { config = await invoke(provider, gameId, signal, signal => provider.prepare?.({ gameId, reason, signal })) }
      catch (cause) { throw bodyGenerationError(cause, 'prepare') }
      return { config: jsonConfig(config), registration: provider.registration }
    },
    async generate(id, { materials, snapshot, signal }) {
      const provider = await requireProvider(id, materials.gameId)
      if (snapshot?.registration && snapshot.registration !== provider.registration) throw new Error('正文生成插件已更换，请重新生成')
      const result = await invoke(provider, materials.gameId, signal, signal => provider.generate({
        materials: publicBodyMaterials(materials), config: structuredClone(snapshot?.config ?? null), signal,
      }))
      const text = result?.text
      if (typeof text !== 'string' || !text.trim() || text.length > 200000) throw new Error('插件必须返回 { text }，正文非空且最多 200000 字符')
      try {
        return result.regexScripts === undefined ? { text } : { text, regexScripts: copyPluginRegexScripts(result.regexScripts) }
      } catch {
        return { text, projectionWarning: '插件正则规则无效或超限' }
      }
    },
    stop(gameId) {
      let stopped = false
      for (const task of running) if (task.gameId === gameId) { stopped = true; task.controller.abort(new Error('正文生成已取消')) }
      return stopped
    },
  }
}
