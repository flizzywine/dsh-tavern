import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { publicAddress } from '../../packages/dsh-asset-library/lib/pack-catalogue/network.js'
import { verifyPublicHostname } from '../http/public-hostname.js'

const METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
])

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export class OutboundUrlError extends Error {
  constructor(message, status = 403, code = 'OUTBOUND_URL_BLOCKED') {
    super(message)
    this.name = 'OutboundUrlError'
    this.status = status
    this.code = code
  }
}

export function isEnvFlagEnabled(value) {
  if (typeof value !== 'string') return false
  const normalized = value.trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on'
}

export function resolveBooleanToggle(option, envName, fallback = false) {
  if (typeof option === 'function') {
    const value = option()
    if (typeof value === 'boolean') return value
  } else if (typeof option === 'boolean') {
    return option
  }
  if (envName && process.env[envName] !== undefined) {
    return isEnvFlagEnabled(process.env[envName])
  }
  return fallback
}

function canonicalizeIpv6(address) {
  try {
    return new URL(`http://[${address}]`).hostname.slice(1, -1).toLowerCase()
  } catch {
    return String(address || '').toLowerCase()
  }
}

/**
 * Unwrap IPv4-mapped IPv6 addresses (e.g. `::ffff:127.0.0.1` or canonical `::ffff:7f00:1`)
 * into dotted IPv4 so IPv4 rules cannot be bypassed via IPv6 notation.
 */
export function normalizeIpAddress(rawAddress) {
  const trimmed = String(rawAddress || '').trim().replace(/^\[|\]$/g, '')
  const zoneIdx = trimmed.indexOf('%')
  const address = zoneIdx >= 0 ? trimmed.slice(0, zoneIdx) : trimmed
  const family = isIP(address)
  if (family === 4) return { address, family: 4 }
  if (family !== 6) return { address, family: 0 }

  const canonical = canonicalizeIpv6(address)
  const dottedMatch = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(canonical)
  if (dottedMatch && isIP(dottedMatch[1]) === 4) {
    return { address: dottedMatch[1], family: 4 }
  }
  const hexMatch = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(canonical)
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16)
    const lo = parseInt(hexMatch[2], 16)
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
    return { address: ipv4, family: 4 }
  }
  return { address: canonical, family: 6 }
}

/**
 * Cloud metadata & link-local addresses — ALWAYS blocked, even when local/LAN toggles are enabled.
 */
export function isLinkLocalOrMetadataAddress(rawAddress) {
  const { address, family } = normalizeIpAddress(rawAddress)
  if (family === 4) {
    const [a, b] = address.split('.').map(Number)
    if (a === 169 && b === 254) return true
    if (a === 0) return true
    if (address === '100.100.100.200') return true
    return false
  }
  if (family === 6) {
    if (address === '::') return true
    // IPv6 link-local fe80::/10 (fe80..febf)
    if (/^fe[89ab][0-9a-f]:/i.test(address)) return true
    return false
  }
  return false
}

export function isLoopbackAddress(rawAddress) {
  const { address, family } = normalizeIpAddress(rawAddress)
  if (family === 4) {
    const [a] = address.split('.').map(Number)
    return a === 127
  }
  if (family === 6) {
    return address === '::1'
  }
  return false
}

export function isPrivateLanAddress(rawAddress) {
  const { address, family } = normalizeIpAddress(rawAddress)
  if (family === 4) {
    const [a, b] = address.split('.').map(Number)
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  }
  if (family === 6) {
    // IPv6 ULA fc00::/7 (fc00..fdff)
    return /^f[cd][0-9a-f]{2}:/i.test(address)
  }
  return false
}

function isAddressAllowed(rawAddress, { allowLoopback = false, allowPrivate = false } = {}) {
  if (isLinkLocalOrMetadataAddress(rawAddress)) return false
  const { address, family } = normalizeIpAddress(rawAddress)
  if (family === 0) return false
  if (publicAddress(address)) return true
  if (allowLoopback && isLoopbackAddress(address)) return true
  if (allowPrivate && isPrivateLanAddress(address)) return true
  return false
}

export function parseOutboundUrl(rawUrl) {
  let url
  try {
    url = new URL(String(rawUrl || '').trim())
  } catch {
    throw new OutboundUrlError('Invalid target URL', 400, 'INVALID_URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundUrlError('Invalid target URL protocol: only http:// and https:// are allowed', 400, 'INVALID_PROTOCOL')
  }
  if (url.username || url.password) {
    throw new OutboundUrlError('Target URL must not contain credentials (userinfo)', 400, 'URL_USERINFO_FORBIDDEN')
  }
  return url
}

/**
 * Validate an outbound URL against protocol, userinfo, cloud-metadata, and layered network policy.
 * Reuses `verifyPublicHostname` for Clash/TUN Fake-IP compatibility on public HTTPS domains.
 */
export async function verifyOutboundUrl(rawUrl, {
  allowLoopback = false,
  allowPrivate = false,
  allowCdnFakeIp,
  dnsLookup = lookup,
  resolvePublicDns,
} = {}) {
  const url = parseOutboundUrl(rawUrl)
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const bareDomain = hostname.replace(/\.$/, '')

  if (METADATA_HOSTNAMES.has(bareDomain)) {
    throw new OutboundUrlError('Cloud metadata hostnames are blocked', 403, 'METADATA_BLOCKED')
  }

  const family = isIP(hostname)
  let addresses
  if (family) {
    addresses = [{ address: hostname, family }]
  } else {
    try {
      addresses = await dnsLookup(hostname, { all: true, verbatim: true })
    } catch (err) {
      throw new OutboundUrlError(`DNS resolution failed for ${hostname}: ${err?.message || err}`, 502, 'DNS_FAILED')
    }
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new OutboundUrlError(`No DNS records found for ${hostname}`, 502, 'DNS_EMPTY')
  }

  for (const entry of addresses) {
    if (isLinkLocalOrMetadataAddress(entry.address)) {
      throw new OutboundUrlError('Cloud metadata and link-local addresses are blocked', 403, 'METADATA_BLOCKED')
    }
  }

  if (addresses.every(entry => isAddressAllowed(entry.address, { allowLoopback, allowPrivate }))) {
    return url
  }

  // Fallback to repository's verifyPublicHostname for Clash/TUN Fake-IP HTTPS domains.
  if (!family && url.protocol === 'https:') {
    const fakeIpAllowed = typeof allowCdnFakeIp === 'function'
      ? allowCdnFakeIp()
      : (typeof allowCdnFakeIp === 'boolean' ? allowCdnFakeIp : undefined)
    try {
      await verifyPublicHostname(url.href, async () => addresses, fakeIpAllowed, resolvePublicDns)
      return url
    } catch (err) {
      const status = Number(err?.status) || 403
      throw new OutboundUrlError(
        err?.message || 'Target network address is not allowed',
        status,
        status === 502 ? 'PUBLIC_DNS_FAILED' : 'PRIVATE_ADDRESS_BLOCKED',
      )
    }
  }

  throw new OutboundUrlError('Target network address is not allowed by outbound policy', 403, 'PRIVATE_ADDRESS_BLOCKED')
}

function stripCrossOriginHeaders(headers, originBoundHeaders) {
  if (!headers || typeof headers !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') continue
    if (originBoundHeaders.includes(lower)) continue
    out[k] = v
  }
  return out
}

function stripBodyHeaders(headers) {
  if (!headers || typeof headers !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (lower === 'content-type' || lower === 'content-length') continue
    out[k] = v
  }
  return out
}

/**
 * Execute an outbound fetch with manual redirect handling, per-hop URL/IP validation,
 * cross-protocol redirect blocking, cross-origin credential stripping, and timeout support.
 */
export async function fetchWithSafeRedirects(rawUrl, {
  method = 'GET',
  headers = {},
  body,
  signal,
  timeoutMs = 30_000,
  clearTimeoutOnResponse = true,
  maxRedirects = 5,
  fetchImpl = globalThis.fetch,
  policy = {},
  originBoundHeaders = [],
} = {}) {
  const controller = new AbortController()
  let timedOut = false
  let timer = null

  const onExternalAbort = () => {
    controller.abort(signal?.reason)
  }
  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason)
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(Object.assign(new Error('Outbound request timed out'), { name: 'TimeoutError' }))
    }, timeoutMs)
    timer.unref?.()
  }

  const cleanupTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
  const cleanupAll = () => {
    cleanupTimer()
    if (signal) signal.removeEventListener('abort', onExternalAbort)
  }

  try {
    let currentUrl = await verifyOutboundUrl(rawUrl, policy)
    let currentMethod = String(method || 'GET').toUpperCase()
    let currentHeaders = { ...(headers || {}) }
    let currentBody = body

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await fetchImpl(currentUrl.href, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        redirect: 'manual',
        signal: controller.signal,
      })

      if (!REDIRECT_STATUSES.has(response.status)) {
        if (clearTimeoutOnResponse) cleanupTimer()
        return {
          response,
          finalUrl: currentUrl.href,
          controller,
          isTimedOut: () => timedOut,
          cleanup: cleanupAll,
        }
      }

      await response.body?.cancel?.().catch(() => {})
      const location = response.headers?.get?.('location')
      if (!location) {
        throw new OutboundUrlError('Redirect response missing Location header', 502, 'INVALID_REDIRECT')
      }
      if (hop >= maxRedirects) {
        throw new OutboundUrlError(`Too many redirects (max ${maxRedirects})`, 502, 'TOO_MANY_REDIRECTS')
      }

      let nextUrl
      try {
        nextUrl = new URL(location, currentUrl)
      } catch {
        throw new OutboundUrlError('Invalid redirect Location URL', 502, 'INVALID_REDIRECT')
      }
      if (nextUrl.protocol !== currentUrl.protocol) {
        throw new OutboundUrlError(
          `Cross-protocol redirect blocked (${currentUrl.protocol} -> ${nextUrl.protocol})`,
          403,
          'CROSS_PROTOCOL_REDIRECT',
        )
      }

      const verifiedNext = await verifyOutboundUrl(nextUrl.href, policy)
      if (verifiedNext.origin !== currentUrl.origin) {
        currentHeaders = stripCrossOriginHeaders(currentHeaders, originBoundHeaders)
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET'
        currentBody = undefined
        currentHeaders = stripBodyHeaders(currentHeaders)
      }
      currentUrl = verifiedNext
    }

    throw new OutboundUrlError(`Too many redirects (max ${maxRedirects})`, 502, 'TOO_MANY_REDIRECTS')
  } catch (err) {
    cleanupAll()
    if (timedOut) {
      throw new OutboundUrlError('Outbound request timed out', 504, 'TIMEOUT')
    }
    throw err
  }
}
