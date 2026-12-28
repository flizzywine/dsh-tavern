const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Rewrites loopback media URLs (e.g. http://127.0.0.1:3088/api/dsh-tavern/...)
 * to same-origin relative paths when accessed from a remote mobile browser
 * (Pocket / LAN / tunnel) so media never leaks localhost addresses.
 */
export function resolveMediaUrl(rawUrl: string, currentOrigin?: string): string {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed
  if (trimmed.startsWith('/')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return trimmed
    const origin =
      currentOrigin || (typeof window !== 'undefined' && window.location ? window.location.origin : '')
    if (!origin) return trimmed
    const pageHost = new URL(origin).hostname.toLowerCase()
    if (LOOPBACK_HOSTS.has(pageHost)) return trimmed
    if (!/^https?:$/.test(parsed.protocol) || parsed.pathname.startsWith('//')) return trimmed
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    return trimmed
  }
}
