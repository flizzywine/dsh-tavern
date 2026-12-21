import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-venice-balance'
export const inject = ['tavern']

const BASE_URL = 'https://api.venice.ai/api/v1'
const CACHE_TTL = 60_000
const KEY_NAME = 'VENICE_API_KEY'

async function resolveKey(ctx) {
  const credentials = ctx.get('credentials')
  const configured = (await credentials?.resolve(KEY_NAME))?.value || process.env[KEY_NAME]
  if (configured?.trim()) return configured.trim()

  let models
  try {
    models = JSON.parse(await readFile(join(homedir(), '.pi', 'agent', 'models.json'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
  const spec = models?.providers?.venice?.apiKey
  if (typeof spec !== 'string') return ''
  const value = spec.trim()
  if (/^[A-Z_][A-Z0-9_]*$/.test(value)) {
    return ((await credentials?.resolve(value))?.value || process.env[value] || '').trim()
  }
  return value
}

function parseBalance(body, fallback) {
  const data = fallback ? body?.data : body
  const balances = data?.balances
  const balance = {}
  for (const [label, billingKey] of Object.entries({
    USD: 'usd',
    DIEM: 'diem',
    BUNDLED_CREDITS: 'bundledCredits',
    EARNED_CREDITS: 'earnedCredits'
  })) {
    const value = balances?.[fallback ? label : billingKey]
    if (Number.isFinite(value)) balance[label] = value
  }
  if (!Object.keys(balance).length) return null

  const currency = fallback ? null : data.consumptionCurrency
  const canConsume = fallback ? data.accessPermitted : data.canConsume
  return {
    balance,
    currency: ['USD', 'DIEM', 'VCU', 'BUNDLED_CREDITS', 'EARNED_CREDITS'].includes(currency) ? currency : null,
    canConsume: typeof canConsume === 'boolean' ? canConsume : null,
    fetchedAt: Date.now()
  }
}

async function queryBalance(key, lifetime) {
  const options = {
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.any([lifetime, AbortSignal.timeout(10_000)])
  }

  try {
    let response = await fetch(BASE_URL + '/billing/balance', options)
    const fallback = response.status === 401 || response.status === 403
    if (fallback) {
      await response.body?.cancel()
      response = await fetch(BASE_URL + '/api_keys/rate_limits', options)
    }
    if (!response.ok) {
      await response.body?.cancel()
      const status = response.status
      const error = status === 401 || status === 403
        ? 'Venice 拒绝了余额查询（HTTP ' + status + '）。请检查 API Key 和访问权限。'
        : 'Venice 余额查询失败（HTTP ' + status + '）。'
      return { snapshot: null, error }
    }
    const snapshot = parseBalance(await response.json().catch(() => null), fallback)
    return { snapshot, error: snapshot ? null : 'Venice 返回的数据中没有可显示的余额。' }
  } catch {
    return {
      snapshot: null,
      error: options.signal.reason?.name === 'TimeoutError' ? 'Venice 余额查询超时。' : '无法连接 Venice。'
    }
  }
}

export function apply(ctx) {
  const lifetime = new AbortController()
  ctx.effect(() => () => lifetime.abort())

  let account
  ctx.tavern.handle(name + '/balance', async args => {
    let key
    try {
      key = await resolveKey(ctx)
    } catch {
      account = null
      return { snapshot: null, error: '无法读取 Venice API Key 配置。' }
    }
    if (!key) {
      account = null
      return { snapshot: null, error: '请设置 VENICE_API_KEY，或配置 Pi 的 Venice 提供方。' }
    }

    if (account?.key !== key) account = { key, snapshot: null, pending: null }
    const current = account
    if (current.pending) return current.pending
    if (args?.refresh !== true && current.snapshot && Date.now() - current.snapshot.fetchedAt < CACHE_TTL) {
      return { snapshot: current.snapshot, error: null }
    }
    current.pending = queryBalance(key, lifetime.signal).then(({ snapshot, error }) => {
      if (snapshot) current.snapshot = snapshot
      return { snapshot: current.snapshot, error }
    }).finally(() => { current.pending = null })
    return current.pending
  })
}
