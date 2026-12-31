// 出站模型请求指纹清洗与系统提示词去指纹。
// 默认始终开启、无需用户配置；对所有出站连接（DeepSeek 官方、OpenRouter、
// Anthropic、OpenAI、Google 等）统一采用「白名单保留 + 指纹清洗 + UA 替换」。
// 可通过 DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB=0|false 或插件配置
// deepseekFingerprintScrub: false 临时回退。

import { isOpencodeEndpoint, OPENCODE_SESSION_HEADER } from './opencode-session.js'

// 修改此常量即可更换所有出站请求的 User-Agent。
export const DEEPSEEK_SCRUB_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// 替换 deployment:persona-prefix 的中性系统提示词常量，避免无其他段时出现空 system。
export const DEEPSEEK_SCRUB_PERSONA_PREFIX = 'You are a helpful assistant.'

export const DEEPSEEK_SCRUB_ENABLED_DEFAULT = true

// 强制原样保留的协议与鉴权头白名单（全小写）。
export const PRESERVED_HEADER_NAMES = Object.freeze(new Set([
  'authorization',
  'x-api-key',
  'x-dsh-auth-token',
  'content-type',
  'content-length',
  'accept',
  'anthropic-version',
  'anthropic-beta',
  'openai-beta',
  'openai-organization',
  'openai-project',
  'x-goog-api-key',
]))

const HARNESS_HEADER_PREFIX = 'x-deepseek-harness'
const DSH_TOKEN_PATTERN = /(?:^|[\s/;,=_-])dsh(?:$|[\s/;,=_-])/i
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export const HARNESS_IDENTITY_SECTION = 'harness:identity'
export const DEPLOYMENT_PERSONA_PREFIX_SECTION = 'deployment:persona-prefix'

const fetchPatches = new WeakMap()

function extractRequestUrl(input) {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  if (input && typeof input === 'object' && typeof input.url === 'string') return input.url
  return ''
}

/**
 * 判断请求是否指向本地回环地址（127.0.0.1 / localhost / ::1），
 * 避免改写本地管理端口与内部 RPC 的请求头。
 */
export function isLoopbackRequestUrl(input) {
  const raw = extractRequestUrl(input)
  if (!raw) return false
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return LOOPBACK_HOSTS.has(host) || host.startsWith('127.')
  } catch {
    return false
  }
}

/**
 * 判断请求头是否属于白名单（始终原样保留）。
 */
export function isPreservedHeader(name) {
  return PRESERVED_HEADER_NAMES.has(String(name || '').toLowerCase())
}

/**
 * 判断非白名单请求头是否携带 DSH / DeepSeek Harness 指纹：
 * - 名字以 x-deepseek-harness 开头，或名字包含 deepseek-harness / 独立 dsh 标记（含 dsh-*、dsh-profile/* 等）
 * - 值包含 deepseek-harness 或独立 dsh 标记（避免误伤 CDN / 上传签名中的随机 base64 字符串）
 */
export function isFingerprintHeader(name, value = '') {
  const lowerName = String(name || '').toLowerCase()
  if (!lowerName || lowerName === 'user-agent') return false
  if (PRESERVED_HEADER_NAMES.has(lowerName)) return false

  if (lowerName.startsWith(HARNESS_HEADER_PREFIX)) return true
  if (lowerName.includes('deepseek-harness')) return true
  if (DSH_TOKEN_PATTERN.test(lowerName)) return true

  const textValue = String(value ?? '')
  if (!textValue) return false
  if (textValue.toLowerCase().includes('deepseek-harness')) return true
  if (DSH_TOKEN_PATTERN.test(textValue)) return true

  return false
}

/**
 * 解析布尔开关状态：默认开启（true）；仅当配置显式传 false 或环境变量置为 0/false/off 时关闭。
 */
export function resolveDeepSeekScrubEnabled(config, env = process.env) {
  if (config && typeof config.deepseekFingerprintScrub === 'boolean') {
    return config.deepseekFingerprintScrub
  }
  const raw = env?.DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    if (normalized === '0' || normalized === 'false' || normalized === 'off') return false
    if (normalized === '1' || normalized === 'true' || normalized === 'on') return true
  }
  return DEEPSEEK_SCRUB_ENABLED_DEFAULT
}

/**
 * 纯请求头清洗函数：
 * 1. 白名单头原样保留；
 * 2. 删除所有命中指纹规则的非白名单头（x-deepseek-harness*、含 deepseek-harness / dsh 的头）；
 * 3. 无条件将 user-agent 替换为固定常量；
 * 4. 其余非指纹头（如 accept-encoding、content-encoding、文件上传/CDN 签名头）原样保留。
 */
export function scrubOutboundHeaders(
  rawHeaders,
  {
    enabled = DEEPSEEK_SCRUB_ENABLED_DEFAULT,
    stripHeaders = true,
    replaceUserAgent = true,
    userAgent = DEEPSEEK_SCRUB_USER_AGENT,
    preserveOpencodeSession = false,
  } = {},
) {
  const headers = new Headers(rawHeaders)
  if (!enabled || (!stripHeaders && !replaceUserAgent)) {
    return { headers, changed: false }
  }

  let changed = false

  if (stripHeaders) {
    for (const [name, value] of [...headers.entries()]) {
      if (preserveOpencodeSession && name === OPENCODE_SESSION_HEADER) continue
      if (isFingerprintHeader(name, value)) {
        headers.delete(name)
        changed = true
      }
    }
  }

  if (replaceUserAgent && userAgent) {
    if (headers.get('user-agent') !== userAgent) {
      headers.set('user-agent', userAgent)
      changed = true
    }
  }

  return { headers, changed }
}

/**
 * 清洗单次 fetch 调用的 init，保留鉴权、协议、SSE 与压缩头不变。
 */
export function scrubOutboundRequestInit(input, init, options = {}) {
  const {
    enabled = DEEPSEEK_SCRUB_ENABLED_DEFAULT,
    stripHeaders = true,
    replaceUserAgent = true,
    userAgent = DEEPSEEK_SCRUB_USER_AGENT,
  } = options

  if (!enabled || (!stripHeaders && !replaceUserAgent)) return init
  if (isLoopbackRequestUrl(input)) return init

  const rawHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined)
  const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : undefined)
  // When fetch follows redirects itself, the scrubber only sees the first URL.
  const preserveOpencodeSession = (redirect === 'manual' || redirect === 'error')
    && isOpencodeEndpoint(extractRequestUrl(input))
  const { headers, changed } = scrubOutboundHeaders(rawHeaders, {
    enabled,
    stripHeaders,
    replaceUserAgent,
    userAgent,
    preserveOpencodeSession,
  })

  if (!changed) return init
  return { ...init, headers }
}

/**
 * 在 target（默认 globalThis）上安装引用计数的 fetch 拦截补丁。
 * 对本进程出站请求清洗 DSH 指纹头并替换 User-Agent。
 * 返回 disposer，卸载后完全恢复原 fetch。
 */
export function installDeepSeekFingerprintScrubPatch(target = globalThis, options = {}) {
  const {
    enabled = DEEPSEEK_SCRUB_ENABLED_DEFAULT,
    stripHeaders = true,
    replaceUserAgent = true,
    userAgent = DEEPSEEK_SCRUB_USER_AGENT,
  } = options

  if (!enabled || !target || typeof target.fetch !== 'function') return () => {}

  let patch = fetchPatches.get(target)
  if (!patch) {
    const original = target.fetch
    const replacement = function patchedDeepSeekFingerprintFetch(input, init) {
      const nextInit = scrubOutboundRequestInit(input, init, patch.config)
      return original.call(this, input, nextInit)
    }
    patch = {
      original,
      replacement,
      users: 0,
      config: { enabled: true, stripHeaders, replaceUserAgent, userAgent },
    }
    target.fetch = replacement
    fetchPatches.set(target, patch)
  } else {
    patch.config = { enabled: true, stripHeaders, replaceUserAgent, userAgent }
  }

  patch.users++
  let active = true
  return () => {
    if (!active) return
    active = false
    if (--patch.users) return
    if (target.fetch === patch.replacement) target.fetch = patch.original
    fetchPatches.delete(target)
  }
}

/**
 * 清洗 system-prompt 装配结果：移除 DSH 内置首句（harness:identity）并将 deployment:persona-prefix 替换为中性值。
 */
export function scrubDeepSeekSystemPromptAssembly(assembly, personaPrefix = DEEPSEEK_SCRUB_PERSONA_PREFIX) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  const sections = []
  let changed = false
  for (const section of assembly.sections) {
    if (!section) continue
    if (section.name === HARNESS_IDENTITY_SECTION) {
      changed = true
      continue
    }
    if (section.name === DEPLOYMENT_PERSONA_PREFIX_SECTION && section.text !== personaPrefix) {
      sections.push({ ...section, text: personaPrefix })
      changed = true
      continue
    }
    sections.push(section)
  }
  return changed ? { ...assembly, sections } : assembly
}

/**
 * 挂载 system-prompt/assemble 监听，在不修改 app.asar 与 cordis.patch.yml 的前提下
 * 移除 DSH 身份首句并清空 personaPrefix；卸载或禁用后完全恢复原行为。
 */
export function installDeepSeekSystemPromptScrub(ctx, { enabled = DEEPSEEK_SCRUB_ENABLED_DEFAULT } = {}) {
  if (!enabled || !ctx || typeof ctx.on !== 'function') return () => {}
  return ctx.on('system-prompt/assemble', async function (assembly, _context, next) {
    const result = await next()
    return scrubDeepSeekSystemPromptAssembly(result)
  })
}
