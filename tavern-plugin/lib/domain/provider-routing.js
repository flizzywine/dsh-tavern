// Model-level upstream provider routing (e.g. NanoGPT / OpenRouter `provider: { only, allow_fallbacks }`).

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
export const MAX_ROUTING_PROVIDERS = 32
export const MAX_ROUTING_PROVIDER_ID_LENGTH = 120
const ROUTING_PROVIDER_ID_PATTERN = /^[^\s\x00-\x1f\x7f]{1,120}$/

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Normalize a list of upstream provider IDs (trimmed, deduplicated, order-preserving). */
export function normalizeRoutingOnlyList(value, { strict = false } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    if (strict) throw new Error('上游提供商列表必须是数组')
    return []
  }
  const result = []
  const seen = new Set()
  for (const raw of value) {
    if (typeof raw !== 'string') {
      if (strict) throw new Error('上游提供商标识必须是字符串')
      continue
    }
    const id = raw.trim()
    if (!id) continue
    if (!ROUTING_PROVIDER_ID_PATTERN.test(id)) {
      if (strict) throw new Error(`无效的上游提供商标识：${id.slice(0, 40)}`)
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
    if (result.length >= MAX_ROUTING_PROVIDERS) {
      if (strict && value.length > MAX_ROUTING_PROVIDERS) {
        throw new Error(`最多指定 ${MAX_ROUTING_PROVIDERS} 个上游提供商`)
      }
      break
    }
  }
  return result
}

/** Normalize a single `(provider, model)` routing entry. Returns `null` when empty/cleared. */
export function normalizeProviderRoutingEntry(value, { strict = false } = {}) {
  if (value === null || value === undefined) return null
  if (!isPlainObject(value)) {
    if (strict) throw new Error('无效的模型上游路由配置')
    return null
  }
  const only = normalizeRoutingOnlyList(value.only, { strict })
  if (only.length === 0) return null
  const rawFallbacks = Object.hasOwn(value, 'allowFallbacks')
    ? value.allowFallbacks
    : Object.hasOwn(value, 'allow_fallbacks')
      ? value.allow_fallbacks
      : false
  if (strict && rawFallbacks !== undefined && typeof rawFallbacks !== 'boolean') {
    throw new Error('允许回退设置必须是布尔值')
  }
  return {
    only,
    allowFallbacks: rawFallbacks === true,
  }
}

/** Normalize the stored `{ [provider]: { [model]: { only, allowFallbacks } } }` map leniently. */
export function normalizeModelProviderRouting(value) {
  const result = {}
  if (!isPlainObject(value)) return result
  for (const [provider, models] of Object.entries(value)) {
    if (typeof provider !== 'string' || !provider || provider.length > 200 || RESERVED_KEYS.has(provider) || !isPlainObject(models)) continue
    const normalizedModels = {}
    for (const [model, rawEntry] of Object.entries(models)) {
      if (typeof model !== 'string' || !model || model.length > 240 || RESERVED_KEYS.has(model)) continue
      const entry = normalizeProviderRoutingEntry(rawEntry)
      if (entry) normalizedModels[model] = entry
    }
    if (Object.keys(normalizedModels).length > 0) result[provider] = normalizedModels
  }
  return result
}

/** Resolve routing config for one `(provider, model)` from a settings document. */
export function resolveModelProviderRouting(document, provider, model) {
  if (typeof provider !== 'string' || !provider || RESERVED_KEYS.has(provider)) return null
  if (typeof model !== 'string' || !model || RESERVED_KEYS.has(model)) return null
  const byProvider = isPlainObject(document?.modelProviderRouting) ? document.modelProviderRouting[provider] : null
  if (!isPlainObject(byProvider) || !Object.hasOwn(byProvider, model)) return null
  return normalizeProviderRoutingEntry(byProvider[model])
}

/** Build the request body `provider` object (`{ only, allow_fallbacks }`) from a normalized routing entry. */
export function buildRoutingPayloadProvider(routing) {
  const entry = normalizeProviderRoutingEntry(routing)
  if (!entry) return null
  return {
    only: [...entry.only],
    allow_fallbacks: entry.allowFallbacks === true,
  }
}

/**
 * Inject `params.provider = { only, allow_fallbacks }` without clobbering existing explicit fields.
 * Compatible with both NanoGPT and OpenRouter request body routing syntax.
 */
export function applyProviderRoutingToPayload(params, routing) {
  if (!isPlainObject(params)) return params
  const payloadProvider = buildRoutingPayloadProvider(routing)
  if (!payloadProvider) return params
  const existing = isPlainObject(params.provider) ? params.provider : null
  const nextProvider = existing
    ? {
      ...existing,
      ...(existing.only !== undefined ? {} : { only: payloadProvider.only }),
      ...(existing.allow_fallbacks !== undefined ? {} : { allow_fallbacks: payloadProvider.allow_fallbacks }),
    }
    : payloadProvider
  return { ...params, provider: nextProvider }
}

/** Detect whether a route baseURL targets NanoGPT (`nano-gpt.com` or its subdomains). */
export function isNanoGptBaseUrl(baseURL) {
  if (typeof baseURL !== 'string') return false
  const trimmed = baseURL.trim()
  if (!trimmed) return false
  try {
    const host = new URL(trimmed).hostname.toLowerCase()
    return host === 'nano-gpt.com' || host.endsWith('.nano-gpt.com')
  } catch {
    return /(?:^|\/|\.)nano-gpt\.com(?:[/:]|$)/i.test(trimmed)
  }
}

/**
 * Fallback header injection for NanoGPT when the `request-payload` patch is inactive:
 * sets `X-Provider: only[0]` when targeting NanoGPT and exactly 1 upstream provider is selected.
 */
export function applyNanoGptHeaderFallback(headers, routing, baseURL) {
  if (!headers || typeof headers.set !== 'function' || typeof headers.has !== 'function') return false
  if (!isNanoGptBaseUrl(baseURL)) return false
  const entry = normalizeProviderRoutingEntry(routing)
  if (!entry || entry.only.length !== 1) return false
  if (headers.has('x-provider')) return false
  headers.set('X-Provider', entry.only[0])
  return true
}

/** Parse and project NanoGPT `GET /api/models/:canonicalId/providers` into a concise list for the UI. */
export function parseNanoGptProvidersResponse(data) {
  const source = isPlainObject(data) ? data : {}
  const rawProviders = Array.isArray(source.providers) ? source.providers : []
  const providers = []
  for (const raw of rawProviders) {
    if (!isPlainObject(raw)) continue
    const provider = typeof raw.provider === 'string' ? raw.provider.trim() : ''
    if (!provider) continue
    const pricingSrc = isPlainObject(raw.pricing)
      ? raw.pricing
      : isPlainObject(raw.effectivePricing?.effective_price)
        ? raw.effectivePricing.effective_price
        : {}
    const quantizationRaw = typeof raw.quantization === 'string' ? raw.quantization.trim() : ''
    const quantization = quantizationRaw && quantizationRaw.toLowerCase() !== 'unknown' ? quantizationRaw : null
    const uptimePct = finiteNumberOrNull(raw.uptime?.uptimePct ?? raw.uptimePct)
    const tps = finiteNumberOrNull(raw.tps)
    const ttftMs = finiteNumberOrNull(raw.ttftMs)
    const cacheReadRate = finiteNumberOrNull(raw.cacheReadRate ?? raw.cacheReadRate24h)
    providers.push({
      provider,
      displayName: typeof raw.displayName === 'string' && raw.displayName.trim() ? raw.displayName.trim() : provider,
      available: raw.available !== false,
      supportsPromptCaching: raw.supportsPromptCaching === true || raw.features?.promptCaching === true,
      pricing: {
        inputPer1kTokens: finiteNumberOrNull(pricingSrc.inputPer1kTokens),
        outputPer1kTokens: finiteNumberOrNull(pricingSrc.outputPer1kTokens),
        cacheReadInputPer1kTokens: finiteNumberOrNull(pricingSrc.cacheReadInputPer1kTokens),
      },
      quantization,
      uptimePct,
      tps,
      ttftMs,
      cacheReadRate,
      maxInputTokens: finiteNumberOrNull(raw.maxInputTokens),
      maxOutputTokens: finiteNumberOrNull(raw.maxOutputTokens),
      privacy: typeof raw.privacy?.classification === 'string' && raw.privacy.classification ? raw.privacy.classification : null,
      region: typeof raw.region?.label === 'string' && raw.region.label
        ? raw.region.label
        : (typeof raw.region?.code === 'string' && raw.region.code ? raw.region.code : null),
    })
  }
  providers.sort((left, right) => {
    if (left.available !== right.available) return left.available ? -1 : 1
    if (left.supportsPromptCaching !== right.supportsPromptCaching) return left.supportsPromptCaching ? -1 : 1
    const leftCache = left.cacheReadRate ?? -1
    const rightCache = right.cacheReadRate ?? -1
    if (leftCache !== rightCache) return rightCache - leftCache
    const leftUptime = left.uptimePct ?? -1
    const rightUptime = right.uptimePct ?? -1
    if (leftUptime !== rightUptime) return rightUptime - leftUptime
    return 0
  })
  return {
    canonicalId: typeof source.canonicalId === 'string' ? source.canonicalId : '',
    displayName: typeof source.displayName === 'string' ? source.displayName : '',
    supportsProviderSelection: source.supportsProviderSelection !== false,
    providers,
  }
}
