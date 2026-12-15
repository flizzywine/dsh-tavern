// Neutral circular silhouette placeholder SVG data URI (URL-encoded, no quotes/spaces/hashes).
// Safe inside HTML src="...", JS strings, CSS url(...), and slash-command arguments without 404.
export const DEFAULT_USER_AVATAR_URL =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2232%22%20fill%3D%22%23d8dee9%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2224%22%20r%3D%2211%22%20fill%3D%22%238896ab%22%2F%3E%3Cpath%20d%3D%22M14%2054c2-11%2010-16%2018-16s16%205%2018%2016%22%20fill%3D%22%238896ab%22%2F%3E%3C%2Fsvg%3E'

export const DEFAULT_CHAR_AVATAR_URL = DEFAULT_USER_AVATAR_URL

export const AVATAR_MACRO_RE = /\{\{\s*(userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*\}\}/gi

const SCRIPT_BLOCK_RE = /(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/script\s*>)/gi

export function normalizeAvatarUrl(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === 'none' || trimmed.includes('{{')) return ''
  if (/^(?:\/|https?:\/\/|data:|blob:)/i.test(trimmed)) return trimmed
  return ''
}

export function resolveUserAvatarUrl(options = {}) {
  const candidates = [
    options?.userAvatarPath,
    options?.userAvatar,
    options?.user_avatar,
    options?.macroState?.userAvatar,
    options?.playerPersona?.avatarUrl,
    options?.playerPersona?.avatar
  ]
  for (const candidate of candidates) {
    const valid = normalizeAvatarUrl(candidate)
    if (valid) return valid
  }
  return DEFAULT_USER_AVATAR_URL
}

export function resolveCharAvatarUrl(options = {}) {
  const candidates = [
    options?.charAvatarPath,
    options?.charAvatar,
    options?.characterAvatar,
    options?.char_avatar,
    options?.macroState?.charAvatar,
    options?.character?.avatarUrl,
    options?.character?.imageUrl,
    options?.character?.avatar
  ]
  for (const candidate of candidates) {
    const valid = normalizeAvatarUrl(candidate)
    if (valid) return valid
  }
  return DEFAULT_CHAR_AVATAR_URL
}

/**
 * Replace avatar path macros outside <script> blocks so static HTML like
 * <img src="{{userAvatarPath}}"> never fires a 404 request, while script code
 * that checks `SillyTavern.substituteParams('{{userAvatarPath}}') !== '{{userAvatarPath}}'`
 * keeps its literal comparison intact.
 */
export function replaceDisplayAvatarMacros(source, options = {}) {
  const text = source === undefined || source === null ? '' : String(source)
  AVATAR_MACRO_RE.lastIndex = 0
  if (!AVATAR_MACRO_RE.test(text)) return text
  AVATAR_MACRO_RE.lastIndex = 0
  const userUrl = resolveUserAvatarUrl(options)
  const charUrl = resolveCharAvatarUrl(options)
  const replaceSegment = segment => segment.replace(AVATAR_MACRO_RE, (_, name) => {
    const lower = name.toLowerCase()
    return (lower === 'useravatarpath' || lower === 'user_avatar') ? userUrl : charUrl
  })
  if (!/<script\b/i.test(text)) return replaceSegment(text)
  let result = ''
  let offset = 0
  for (const match of text.matchAll(SCRIPT_BLOCK_RE)) {
    const [block, open, body, close] = match
    result += replaceSegment(text.slice(offset, match.index) + open) + body + close
    offset = match.index + block.length
  }
  return result + replaceSegment(text.slice(offset))
}
