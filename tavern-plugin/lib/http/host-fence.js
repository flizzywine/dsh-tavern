// Opaque card frames are cross-site even for local resources; only Host is shared here.
// Besides loopback, the Connection's configured trustedHosts qualify (exact host:port, or
// a port-less host on any port), so a trusted Serve/HTTPS entry reaches the same public
// assets. This is the official DNS-rebinding fence, never authentication.
export function isTrustedHostRequest(req, trustedHosts = [], bindHost) {
  const url = parseFenceAuthority(req.headers.host)
  if (url === undefined) return false
  if (url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)) return true
  if (typeof bindHost === 'string' && bindHost) {
    const bare = bindHost.includes('%') ? bindHost.slice(0, bindHost.indexOf('%')) : bindHost
    const bindUrl = parseFenceAuthority(bare.includes(':') && !bare.startsWith('[') ? `[${bare}]` : bare)
    if (bindUrl !== undefined && bindUrl.hostname === url.hostname) return true
  }
  return Array.isArray(trustedHosts) && trustedHosts.some(entry => {
    const trusted = parseFenceAuthority(entry)
    if (trusted === undefined || trusted.hostname !== url.hostname) return false
    return !/:\d+$/.test(entry) || trusted.port === url.port
  })
}

// DSH 0.2.0-0.2.2 expose connection.requestRejection(req).
// DSH 0.2.3+ enforces route `auth` in WebServer (passing the admitted `peer` to
// handlers) and splits credential checks into the `connection.authentication`
// service, so calling `connection.admit(req)` on a Cordis proxy without injecting
// `connection.authentication` throws.
export function connectionRequestRejection(connection, req, { peer, ctx } = {}) {
  if (peer !== undefined) {
    if (peer?.signal?.aborted) return 401
    const auth = ctx?.get?.('connection:authentication') ?? ctx?.get?.('connection.authentication')
    if (auth && typeof auth.authenticate === 'function') {
      if (typeof connection?.isTrustedRequest === 'function' && !connection.isTrustedRequest(req)) return 403
      const admission = auth.authenticate(req)
      return admission && 'rejection' in admission ? admission.rejection : undefined
    }
    return undefined
  }
  if (!connection) return 503
  if (typeof connection.requestRejection === 'function') return connection.requestRejection(req)
  const auth = ctx?.get?.('connection:authentication') ?? ctx?.get?.('connection.authentication')
  if (auth && typeof auth.authenticate === 'function') {
    if (typeof connection.isTrustedRequest === 'function' && !connection.isTrustedRequest(req)) return 403
    const admission = auth.authenticate(req)
    return admission && 'rejection' in admission ? admission.rejection : undefined
  }
  if (typeof connection.admit === 'function') {
    const admission = connection.admit(req)
    return admission && 'rejection' in admission ? admission.rejection : undefined
  }
  return 503
}

function parseFenceAuthority(value) {
  if (typeof value !== 'string') return undefined
  let url
  try { url = new URL('http://' + value) } catch { return undefined }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return undefined
  return url
}
