// opencode.ai 网关的会话头：给发往该域名的模型请求补 x-opencode-session。
// 取值直接复用 DSH 的 Agent Session id：同一条 DSH 会话内稳定，前后台各自不同。

export const OPENCODE_SESSION_HEADER = 'x-opencode-session'

/** True only for opencode.ai and its subdomains. */
export function isOpencodeEndpoint(rawUrl) {
  const raw = rawUrl instanceof URL ? rawUrl.href : String(rawUrl ?? '').trim()
  if (!raw) return false
  let url
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  const hostname = url.hostname.toLowerCase()
  const bare = hostname.replace(/\.$/, '')
  return bare === 'opencode.ai' || bare.endsWith('.opencode.ai')
}

/**
 * Attach `x-opencode-session` for one request when the target is opencode.ai and a
 * session id is available. Accepts a Fetch `Headers` or a plain header object.
 * An existing header value always wins; returns whether the header was added.
 */
export function injectOpencodeSessionHeader(headers, baseURL, sessionId) {
  if (!headers || typeof headers !== 'object') return false
  if (!isOpencodeEndpoint(baseURL)) return false
  const value = String(sessionId ?? '').trim()
  if (!value || !/^[\x21-\x7E]+$/.test(value)) return false
  if (typeof headers.has === 'function') {
    if (headers.has(OPENCODE_SESSION_HEADER) || typeof headers.set !== 'function') return false
    headers.set(OPENCODE_SESSION_HEADER, value)
    return true
  }
  const keys = Object.keys(headers)
  if (keys.some(key => key.toLowerCase() === OPENCODE_SESSION_HEADER)) return false
  headers[OPENCODE_SESSION_HEADER] = value
  return true
}
