import { bounded } from './plugin-callback.js'
import { types } from 'node:util'

function normalize(result) {
  if (result == null) return null
  const proto = typeof result === 'object' && !Array.isArray(result) && !types.isProxy(result)
    ? Object.getPrototypeOf(result) : undefined
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError('historyPolicy 需要返回 { rounds?, includeSummary? }')
  }
  if (Object.prototype.toString.call(result) !== '[object Object]') {
    throw new TypeError('historyPolicy 需要返回 { rounds?, includeSummary? }')
  }
  const keys = Reflect.ownKeys(result).filter(key => Object.prototype.propertyIsEnumerable.call(result, key))
  if (keys.some(key => key !== 'rounds' && key !== 'includeSummary')) {
    throw new TypeError('historyPolicy 需要返回 { rounds?, includeSummary? }')
  }
  if (keys.length === 0) return null
  const roundsValue = keys.includes('rounds') ? result.rounds : undefined
  const summaryValue = keys.includes('includeSummary') ? result.includeSummary : undefined
  if (roundsValue === undefined && summaryValue === undefined) return null
  const rounds = roundsValue ?? null
  if (rounds !== null && (!Number.isSafeInteger(rounds) || rounds < 0)) throw new TypeError('无效的上下文历史策略')
  if (summaryValue !== undefined && typeof summaryValue !== 'boolean') throw new TypeError('无效的上下文历史策略')
  return { rounds, includeSummary: summaryValue !== false }
}

export function createPluginHistoryPolicies({ allowed, report }) {
  const entries = new Map()
  return {
    get registered() { return entries.size > 0 },
    register(owner, { resolve } = {}) {
      if (typeof resolve !== 'function') throw new TypeError('historyPolicy 需要提供 resolve 函数')
      if (entries.has(owner)) throw new Error('插件已注册上下文历史策略')
      const entry = { resolve }
      entries.set(owner, entry)
      return () => { if (entries.get(owner) === entry) entries.delete(owner) }
    },
    async forGame(gameId, { turn, mode, trigger } = {}) {
      if (!gameId) return null
      const eligible = owner => bounded(Promise.resolve().then(() => allowed(owner, gameId)), '上下文历史策略授权', 500).catch(() => false)
      const context = Object.freeze({ gameId, turn, mode, trigger })
      const results = await Promise.all([...entries].map(async ([owner, entry]) => {
        if (!(await eligible(owner)) || entries.get(owner) !== entry) return null
        try {
          const policy = await bounded(Promise.resolve().then(async () => normalize(await entry.resolve(context))), '上下文历史策略', 500)
          return policy ? { owner, entry, policy } : null
        } catch (error) {
          return { owner, entry, error, failed: true }
        }
      }))
      // Wait for all callbacks before checking authority again. A plugin removed
      // while another callback was pending cannot cause a conflict or a fallback.
      const authorized = await Promise.all(results.map(result => result && entries.get(result.owner) === result.entry && eligible(result.owner)))
      let selected
      let fallback = false
      for (const [index, result] of results.entries()) {
        if (!authorized[index] || entries.get(result.owner) !== result.entry) continue
        if (result.failed) {
          report(gameId, result.owner, '上下文历史策略', result.error)
          fallback = true
        } else if (selected) {
          fallback = true
        } else {
          selected = result.policy
        }
      }
      return fallback ? null : selected ?? null
    },
  }
}
