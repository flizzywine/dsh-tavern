import { compactionPolicy } from './auto-compaction.js'
import { bounded } from './plugin-callback.js'

function normalize(result) {
  if (result == null) return null
  if (typeof result !== 'object' || Array.isArray(result) || Object.keys(result).some(key => !['foreground', 'background'].includes(key))) {
    throw new TypeError('compactionPolicy 需要返回 { foreground?, background? }')
  }
  const policy = {}
  for (const side of ['foreground', 'background']) {
    const value = result[side]
    if (value === undefined) continue
    const fields = { off: [], manual: [], rounds: ['rounds'], percent: ['percent'] }
    const keys = Object.hasOwn(fields, value?.mode) ? fields[value.mode] : null
    if (!keys || Object.keys(value).some(key => key !== 'mode' && !keys.includes(key))
      || keys.some(key => !Number.isInteger(value[key]))) throw new TypeError('无效的上下文压缩策略')
    const checked = compactionPolicy({ ...value, mode: value.mode === 'off' ? 'manual' : value.mode })
    policy[side] = { mode: value.mode, ...Object.fromEntries(keys.map(key => [key, checked[key]])) }
  }
  return Object.keys(policy).length ? policy : null
}

export function createPluginCompactionPolicies({ allowed, report }) {
  const entries = new Map()
  return {
    get registered() { return entries.size > 0 },
    register(owner, { resolve } = {}) {
      if (typeof resolve !== 'function') throw new TypeError('compactionPolicy 需要提供 resolve 函数')
      if (entries.has(owner)) throw new Error('插件已注册上下文压缩策略')
      const entry = { resolve }
      entries.set(owner, entry)
      return () => { if (entries.get(owner) === entry) entries.delete(owner) }
    },
    async forGame(gameId) {
      if (!gameId) return null
      let selected
      const eligible = owner => bounded(Promise.resolve().then(() => allowed(owner, gameId)), '上下文压缩策略授权', 500).catch(() => false)
      for (const [owner, entry] of [...entries]) {
        if (entries.get(owner) !== entry || !(await eligible(owner)) || entries.get(owner) !== entry) continue
        try {
          const policy = await bounded(Promise.resolve().then(async () => normalize(await entry.resolve({ gameId }))), '上下文压缩策略', 500)
          if (!policy || entries.get(owner) !== entry) continue
          if (selected) return null
          selected = { owner, entry, policy }
        } catch (error) {
          report(gameId, owner, '上下文压缩策略', error)
          return null
        }
      }
      return selected && await eligible(selected.owner) && entries.get(selected.owner) === selected.entry ? selected.policy : null
    },
  }
}
