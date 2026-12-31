import { randomUUID } from 'node:crypto'
import { mergeJsonField } from '../domain/merge-json-field.js'
import { injectOpencodeSessionHeader, isOpencodeEndpoint, OPENCODE_SESSION_HEADER } from '../domain/opencode-session.js'
import { createReadVersions, saveToHost } from './read-versions.js'
import {
  parseRequestBody,
  readRawBody,
  requireSafeFilename,
  sanitizeFilename,
  sendJson,
  sendNoContent,
  sendText,
} from './storage.js'
import {
  OutboundUrlError,
  fetchWithSafeRedirects,
  resolveBooleanToggle,
} from './outbound-url.js'

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isForbiddenObjectKey(key) {
  return FORBIDDEN_OBJECT_KEYS.has(String(key))
}

const VALID_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/

const BLOCKED_CUSTOM_HEADERS = new Set([
  'host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade', 'content-length',
  'cookie', 'set-cookie', 'origin', 'x-csrf-token',
  'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded',
])

function sanitizeCustomHeaders(rawHeaders) {
  const out = Object.create(null)
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) return out
  for (const [key, rawValue] of Object.entries(rawHeaders)) {
    if (!Object.prototype.hasOwnProperty.call(rawHeaders, key)) continue
    if (isForbiddenObjectKey(key)) continue
    if (!VALID_HEADER_NAME_RE.test(key)) continue
    const lower = key.toLowerCase()
    if (BLOCKED_CUSTOM_HEADERS.has(lower) || lower.startsWith('x-dsh-')) continue
    if (rawValue === undefined || rawValue === null) continue
    const value = String(rawValue)
    if (/[\r\n]/.test(value)) continue
    out[key] = value
  }
  return out
}

const LOCAL_TOKENIZER_NAMES = new Set([
  'llama', 'nerdstash', 'nerdstash_v2', 'mistral', 'yi', 'gemma', 'jamba',
  'gpt2', 'claude', 'llama3', 'qwen2', 'command-r', 'command-a', 'nemo',
  'deepseek', 'openai',
])

const BUILTIN_DISCOVERED_EXTENSIONS = Object.freeze([
  { name: 'third-party/JS-Slash-Runner', type: 'global', display_name: 'JS-Slash-Runner (DSH Tavern Compat)', version: '4.14.0' },
  { name: 'third-party/ST-Prompt-Template', type: 'global', display_name: 'ST-Prompt-Template (DSH Tavern Compat)', version: '2.0.0' },
  { name: 'regex', type: 'system', display_name: 'Regex', version: '1.0.0' },
])

function estimateTokensAndChunks(text) {
  const input = String(text ?? '')
  if (!input) return { ids: [], count: 0, chunks: [] }
  // Split into CJK characters and word/punctuation chunks
  const chunks = input.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]|[^\s\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+|\s+/g) || []
  const ids = chunks.map(chunk => {
    let hash = 1
    for (let i = 0; i < chunk.length; i++) {
      hash = ((hash * 31) + chunk.charCodeAt(i)) & 0x7fffffff
    }
    return hash || 1
  })
  return { ids, count: ids.length, chunks }
}

function maskSecretValue(value) {
  const str = String(value || '')
  if (str.length <= 6) return '***'
  return `${str.slice(0, 3)}***${str.slice(-3)}`
}

function slugifyHandle(input) {
  return String(input || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'user'
}

function normalizeOpenAiBaseUrl(rawUrl) {
  let url = String(rawUrl || '').trim().replace(/\/+$/, '')
  if (!url) return ''
  if (url.endsWith('/chat/completions')) return url.slice(0, -'/chat/completions'.length)
  return url
}

function normalizeFallbackMessages(rawMessages) {
  if (!Array.isArray(rawMessages)) return []
  return rawMessages
    .filter(m => m && typeof m === 'object')
    .map(m => {
      const rawRole = String(m.role || 'user').toLowerCase()
      const role = ['system', 'user', 'assistant'].includes(rawRole) ? rawRole : 'user'
      let content = ''
      if (typeof m.content === 'string') {
        content = m.content
      } else if (Array.isArray(m.content)) {
        content = m.content
          .filter(part => part && part.type === 'text' && typeof part.text === 'string')
          .map(part => part.text)
          .join('\n')
      } else if (m.content !== undefined && m.content !== null) {
        content = String(m.content)
      }
      return { role, content }
    })
}

function stripHopByHopHeaders(headers) {
  const skip = new Set([
    'host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
    'te', 'trailers', 'transfer-encoding', 'upgrade', 'content-length', 'origin', 'referer',
    'x-dsh-tavern-session-id', 'x-dsh-session-id', 'x-csrf-token', 'cookie',
    'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-user',
  ])
  const out = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (!v) continue
    const lower = k.toLowerCase()
    if (skip.has(lower) || lower.startsWith('x-dsh-')) continue
    out[k] = Array.isArray(v) ? v.join(', ') : String(v)
  }
  return out
}

const STRIPPED_PROXY_RESPONSE_HEADERS = new Set([
  'transfer-encoding', 'content-encoding', 'connection', 'keep-alive', 'content-length',
  'set-cookie', 'set-cookie2',
  'access-control-allow-origin', 'access-control-allow-credentials',
  'content-security-policy', 'content-security-policy-report-only',
  'x-content-type-options', 'cache-control',
])

export function createProxyCompletionsHandler({
  storage,
  fetchImpl = globalThis.fetch,
  fallbackGenerate,
  getModelCatalog,
  countTokens,
  listAllWorldNames,
  listSessions,
  host,
  dataMaidTokenTtlMs = 10 * 60 * 1000,
  dataMaidTokenMaxEntries = 100,
  allowLocalProxy,
  allowPrivateCompletions,
  allowKeysExposure,
  allowCdnFakeIp,
  dnsLookup,
  resolvePublicDns,
  proxyTimeoutMs = 30_000,
  completionsStatusTimeoutMs = 30_000,
  completionsGenerateTimeoutMs = 60_000,
}) {
  const SETTINGS_FILE = 'settings.json'
  const settingsVersions = createReadVersions()
  const SECRETS_FILE = 'secrets.json'
  const STATS_FILE = 'stats.json'
  const USER_FILE = 'user.json'
  const dataMaidTokens = new Map()

  function pruneDataMaidTokens(now = Date.now()) {
    for (const [key, entry] of dataMaidTokens) {
      if (!entry || now - entry.createdAt >= dataMaidTokenTtlMs) {
        dataMaidTokens.delete(key)
      }
    }
    while (dataMaidTokens.size > dataMaidTokenMaxEntries) {
      const oldestKey = dataMaidTokens.keys().next().value
      if (oldestKey === undefined) break
      dataMaidTokens.delete(oldestKey)
    }
  }

  async function readUserProfile() {
    return await storage.readJson(USER_FILE, {
      handle: 'default-user',
      name: 'local',
      avatar: '',
      admin: true,
      enabled: true,
    })
  }

  function isLocalProxyAllowed() {
    return resolveBooleanToggle(allowLocalProxy, 'DSH_TAVERN_ST_COMPAT_ALLOW_LOCAL_PROXY', false)
  }

  function isPrivateCompletionsAllowed() {
    return resolveBooleanToggle(allowPrivateCompletions, 'DSH_TAVERN_ST_COMPAT_ALLOW_PRIVATE_COMPLETIONS', false)
  }

  function isKeysExposureAllowed() {
    return resolveBooleanToggle(allowKeysExposure, 'DSH_TAVERN_ST_COMPAT_ALLOW_KEYS_EXPOSURE', false)
  }

  async function resolveSecretKey(keyName) {
    if (!keyName || isForbiddenObjectKey(keyName)) return ''
    const secrets = await storage.readJson(SECRETS_FILE, {})
    if (!secrets || typeof secrets !== 'object' || !Object.prototype.hasOwnProperty.call(secrets, keyName)) return ''
    const entry = secrets[keyName]
    if (typeof entry === 'string') return entry
    if (Array.isArray(entry)) {
      const active = entry.find(item => item && item.active) || entry[0]
      return active?.value || ''
    }
    return ''
  }

  async function isSameOriginAsSavedEndpoint(rawTargetUrl) {
    let targetOrigin
    try {
      const parsed = new URL(rawTargetUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
      targetOrigin = parsed.origin
    } catch {
      return false
    }
    const settings = await storage.readJson(SETTINGS_FILE, {})
    if (!settings || typeof settings !== 'object') return false
    const candidates = [
      settings.oai_settings?.custom_url,
      settings.oai_settings?.reverse_proxy,
      settings.oai_settings?.api_url,
      settings.custom_url,
      settings.reverse_proxy,
      settings.api_url,
      settings.api_server,
    ]
    if (Array.isArray(settings.oai_settings?.proxies)) {
      for (const item of settings.oai_settings.proxies) candidates.push(item?.url)
    }
    if (Array.isArray(settings.proxies)) {
      for (const item of settings.proxies) candidates.push(item?.url)
    }
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue
      try {
        const parsed = new URL(candidate.trim())
        if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === targetOrigin) {
          return true
        }
      } catch {
        // ignore invalid saved endpoint
      }
    }
    return false
  }

  async function handleCore(req, res, pathname, urlObj) {
    if (pathname === '/api/ping') {
      sendNoContent(res)
      return true
    }
    if (pathname === '/csrf-token') {
      sendJson(res, 200, { token: 'dsh-tavern' })
      return true
    }
    if (pathname === '/version') {
      sendJson(res, 200, {
        pkgVersion: '1.19.1',
        gitBranch: 'release',
        commitHash: 'dsh-tavern-compat',
        isLatest: true,
        agent: 'DSH Tavern Virtual Backend',
      })
      return true
    }
    if (pathname === '/login') {
      res.writeHead(302, { Location: '/' })
      res.end()
      return true
    }
    if (pathname === '/callback' || pathname.startsWith('/callback/')) {
      const qs = urlObj.search || ''
      res.writeHead(302, { Location: `/${qs}` })
      res.end()
      return true
    }
    return false
  }

  async function handleCorsProxy(req, res, pathname, urlObj) {
    if (!pathname.startsWith('/proxy/')) return false
    let targetRaw = pathname.slice('/proxy/'.length)
    try {
      targetRaw = decodeURIComponent(targetRaw)
    } catch {
      // keep raw
    }
    if (urlObj.search) {
      targetRaw += (targetRaw.includes('?') ? '&' : '?') + urlObj.search.slice(1)
    }
    const headers = stripHopByHopHeaders(req.headers)
    const hasBody = !['GET', 'HEAD'].includes(req.method)
    const body = hasBody ? await readRawBody(req) : undefined
    const controller = new AbortController()
    const onClose = () => {
      if (!res.writableEnded) controller.abort()
    }
    res.on?.('close', onClose)
    let fetched = null
    try {
      const allowLocal = isLocalProxyAllowed()
      fetched = await fetchWithSafeRedirects(targetRaw, {
        method: req.method,
        headers,
        body: hasBody && body && body.length ? body : undefined,
        signal: controller.signal,
        timeoutMs: proxyTimeoutMs,
        clearTimeoutOnResponse: true,
        fetchImpl,
        policy: {
          allowLoopback: allowLocal,
          allowPrivate: allowLocal,
          allowCdnFakeIp,
          dnsLookup,
          resolvePublicDns,
        },
      })
      const upstream = fetched.response
      const respHeaders = {}
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase()
        if (STRIPPED_PROXY_RESPONSE_HEADERS.has(lower)) return
        respHeaders[key] = value
      })
      respHeaders['Cache-Control'] = 'no-store'
      respHeaders['X-Content-Type-Options'] = 'nosniff'
      respHeaders['Content-Security-Policy'] = 'sandbox'
      res.writeHead(upstream.status, respHeaders)
      if (upstream.body && typeof upstream.body.getReader === 'function') {
        const reader = upstream.body.getReader()
        try {
          while (true) {
            if (res.destroyed || res.writableEnded) {
              if (!res.writableEnded) controller.abort()
              await reader.cancel().catch(() => {})
              break
            }
            const { done, value } = await reader.read()
            if (done) break
            if (res.destroyed || res.writableEnded) {
              if (!res.writableEnded) controller.abort()
              await reader.cancel().catch(() => {})
              break
            }
            res.write(Buffer.from(value))
          }
        } finally {
          reader.releaseLock()
        }
        if (!res.writableEnded) res.end()
      } else {
        const buf = Buffer.from(await upstream.arrayBuffer())
        if (!res.writableEnded) res.end(buf)
      }
    } catch (err) {
      if (res.headersSent || res.writableEnded) {
        if (!res.writableEnded) res.end()
        return true
      }
      if (err instanceof OutboundUrlError) {
        sendJson(res, err.status, { ok: false, error: err.message, code: err.code })
        return true
      }
      sendJson(res, 502, { ok: false, error: `Proxy fetch failed: ${err?.message || err}` })
    } finally {
      fetched?.cleanup?.()
      if (typeof res.off === 'function') res.off('close', onClose)
      else res.removeListener?.('close', onClose)
    }
    return true
  }

  async function handleChatCompletions(req, res, pathname, { sessionId }) {
    if (!pathname.startsWith('/api/backends/chat-completions/')) return false
    const action = pathname.slice('/api/backends/chat-completions/'.length)
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    if (action === 'status') {
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      const customUrl = normalizeOpenAiBaseUrl(body.custom_url || body.reverse_proxy || body.api_url)
      if (customUrl) {
        let apiKey = String(body.api_key || body.custom_api_key || '').trim()
        if (!apiKey && await isSameOriginAsSavedEndpoint(customUrl)) {
          apiKey = String(await resolveSecretKey('api_key_custom') || '').trim()
        }
        const headers = { Accept: 'application/json' }
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`
        injectOpencodeSessionHeader(headers, customUrl, sessionId)
        const controller = new AbortController()
        const onClose = () => {
          if (!res.writableEnded) controller.abort()
        }
        res.on?.('close', onClose)
        let fetched = null
        try {
          fetched = await fetchWithSafeRedirects(`${customUrl}/models`, {
            method: 'GET',
            headers,
            signal: controller.signal,
            timeoutMs: completionsStatusTimeoutMs,
            clearTimeoutOnResponse: false,
            fetchImpl,
            originBoundHeaders: isOpencodeEndpoint(customUrl) ? [OPENCODE_SESSION_HEADER] : [],
            policy: {
              allowLoopback: true,
              allowPrivate: isPrivateCompletionsAllowed(),
              allowCdnFakeIp,
              dnsLookup,
              resolvePublicDns,
            },
          })
          const upstream = fetched.response
          const text = await upstream.text()
          let data
          try { data = JSON.parse(text) } catch { data = { raw: text } }
          sendJson(res, upstream.status, data)
        } catch (err) {
          if (res.headersSent || res.writableEnded) {
            if (!res.writableEnded) res.end()
            return true
          }
          if (err instanceof OutboundUrlError) {
            sendJson(res, err.status, { ok: false, error: err.message, code: err.code })
            return true
          }
          sendJson(res, 502, { ok: false, error: `Upstream status failed: ${err?.message || err}` })
        } finally {
          fetched?.cleanup?.()
          if (typeof res.off === 'function') res.off('close', onClose)
          else res.removeListener?.('close', onClose)
        }
        return true
      }

      const catalog = typeof getModelCatalog === 'function' ? await getModelCatalog(sessionId).catch(() => []) : []
      const models = Array.isArray(catalog)
        ? catalog.map(m => (typeof m === 'string' ? { id: m, object: 'model' } : { id: m.id || m.name || 'dsh-default', object: 'model', ...m }))
        : [{ id: 'dsh-default', object: 'model' }]
      sendJson(res, 200, { object: 'list', data: models.length ? models : [{ id: 'dsh-default', object: 'model' }] })
      return true
    }

    if (action === 'generate') {
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      const customUrl = normalizeOpenAiBaseUrl(body.custom_url || body.reverse_proxy || body.api_url)
      const wantStream = Boolean(body.stream)

      if (customUrl) {
        let apiKey = String(
          body.api_key ||
          body.custom_api_key ||
          (String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '')) ||
          '',
        ).trim()
        if (!apiKey && await isSameOriginAsSavedEndpoint(customUrl)) {
          apiKey = String(
            await resolveSecretKey('api_key_custom') ||
            await resolveSecretKey('api_key_openai') ||
            '',
          ).trim()
        }

        const forwardBody = {
          model: body.model || 'gpt-4o-mini',
          messages: Array.isArray(body.messages) ? body.messages : [],
          stream: wantStream,
        }
        for (const k of ['temperature', 'top_p', 'max_tokens', 'max_completion_tokens', 'stop', 'presence_penalty', 'frequency_penalty', 'logit_bias', 'tools', 'tool_choice', 'response_format', 'seed', 'n']) {
          if (body[k] !== undefined) forwardBody[k] = body[k]
        }

        const headers = {
          'Content-Type': 'application/json',
          Accept: wantStream ? 'text/event-stream' : 'application/json',
        }
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`
        if (body.custom_headers && typeof body.custom_headers === 'object') {
          const safeHeaders = sanitizeCustomHeaders(body.custom_headers)
          for (const [k, v] of Object.entries(safeHeaders)) {
            headers[k] = v
          }
        }
        injectOpencodeSessionHeader(headers, customUrl, sessionId)

        const controller = new AbortController()
        const onClose = () => {
          if (!res.writableEnded) controller.abort()
        }
        res.on?.('close', onClose)
        let fetched = null
        try {
          fetched = await fetchWithSafeRedirects(`${customUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(forwardBody),
            signal: controller.signal,
            timeoutMs: completionsGenerateTimeoutMs,
            clearTimeoutOnResponse: true,
            fetchImpl,
            originBoundHeaders: isOpencodeEndpoint(customUrl) ? [OPENCODE_SESSION_HEADER] : [],
            policy: {
              allowLoopback: true,
              allowPrivate: isPrivateCompletionsAllowed(),
              allowCdnFakeIp,
              dnsLookup,
              resolvePublicDns,
            },
          })
          const upstream = fetched.response
          const upstreamCt = String(upstream.headers.get('content-type') || '')
          if (wantStream || upstreamCt.includes('text/event-stream')) {
            res.writeHead(upstream.status, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            })
            if (upstream.body && typeof upstream.body.getReader === 'function') {
              const reader = upstream.body.getReader()
              try {
                while (true) {
                  if (res.destroyed || res.writableEnded) {
                    if (!res.writableEnded) controller.abort()
                    await reader.cancel().catch(() => {})
                    break
                  }
                  const { done, value } = await reader.read()
                  if (done) break
                  if (res.destroyed || res.writableEnded) {
                    if (!res.writableEnded) controller.abort()
                    await reader.cancel().catch(() => {})
                    break
                  }
                  res.write(Buffer.from(value))
                }
              } finally {
                reader.releaseLock()
              }
            } else {
              const buf = Buffer.from(await upstream.arrayBuffer())
              if (!res.destroyed && !res.writableEnded) res.write(buf)
            }
            if (!res.writableEnded) res.end()
            return true
          }

          const text = await upstream.text()
          res.writeHead(upstream.status, {
            'Content-Type': upstreamCt || 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(text)
          return true
        } catch (err) {
          if (res.headersSent || res.writableEnded) {
            if (!res.writableEnded) res.end()
            return true
          }
          if (err instanceof OutboundUrlError) {
            sendJson(res, err.status, { error: { message: err.message, code: err.code } })
            return true
          }
          sendJson(res, 502, { error: { message: `Upstream chat-completions failed: ${err?.message || err}` } })
          return true
        } finally {
          fetched?.cleanup?.()
          if (typeof res.off === 'function') res.off('close', onClose)
          else res.removeListener?.('close', onClose)
        }
      }

      // Fallback to DSH current model
      if (typeof fallbackGenerate === 'function') {
        try {
          const structuredMessages = normalizeFallbackMessages(body.messages)
          const result = await fallbackGenerate({
            messages: structuredMessages,
            model: body.model,
            stream: wantStream,
            body,
            sessionId,
          })
          const content = typeof result === 'string'
            ? result
            : String(result?.text ?? result?.content ?? result?.choices?.[0]?.message?.content ?? '')
          const modelName = String(result?.model || body.model || 'dsh-current-model')
          const id = `chatcmpl-${randomUUID()}`
          const created = Math.floor(Date.now() / 1000)

          if (wantStream) {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              Connection: 'keep-alive',
            })
            const chunk1 = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: modelName,
              choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
            }
            const chunk2 = {
              id,
              object: 'chat.completion.chunk',
              created,
              model: modelName,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            }
            res.write(`data: ${JSON.stringify(chunk1)}\n\n`)
            res.write(`data: ${JSON.stringify(chunk2)}\n\n`)
            res.write('data: [DONE]\n\n')
            res.end()
            return true
          }

          sendJson(res, 200, {
            id,
            object: 'chat.completion',
            created,
            model: modelName,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: 0,
              completion_tokens: estimateTokensAndChunks(content).count,
              total_tokens: estimateTokensAndChunks(content).count,
            },
          })
          return true
        } catch (err) {
          if (res.headersSent || res.writableEnded) {
            if (!res.writableEnded) res.end()
            return true
          }
          sendJson(res, 502, { error: { message: `DSH fallback generation failed: ${err?.message || err}` } })
          return true
        }
      }

      sendJson(res, 503, { error: { message: 'No custom_url provided and DSH fallback generator is unavailable' } })
      return true
    }

    if (action === 'bias') {
      const parsed = await parseRequestBody(req)
      const list = Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed.data?.bias) ? parsed.data.bias : [])
      const out = {}
      for (const item of list) {
        if (!item || !item.text) continue
        const { ids } = estimateTokensAndChunks(item.text)
        for (const id of ids) out[String(id)] = Number(item.value || 0)
      }
      sendJson(res, 200, out)
      return true
    }

    if (action === 'process') {
      const parsed = await parseRequestBody(req)
      const messages = Array.isArray(parsed.data?.messages) ? parsed.data.messages : []
      const merged = []
      for (const msg of messages) {
        if (!msg || typeof msg !== 'object') continue
        const prev = merged.at(-1)
        if (prev && prev.role === msg.role && typeof prev.content === 'string' && typeof msg.content === 'string') {
          prev.content = `${prev.content}\n\n${msg.content}`
        } else {
          merged.push({ ...msg })
        }
      }
      sendJson(res, 200, { messages: merged })
      return true
    }

    if (action.startsWith('multimodal-models/')) {
      sendJson(res, 200, { data: [] })
      return true
    }

    return false
  }

  async function handleTokenizers(req, res, pathname) {
    if (!pathname.startsWith('/api/tokenizers/')) return false
    const rest = pathname.slice('/api/tokenizers/'.length)
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    if (rest === 'openai/count') {
      const parsed = await parseRequestBody(req)
      const messages = Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed.data?.messages) ? parsed.data.messages : [])
      const joined = messages.map(m => typeof m === 'string' ? m : String(m?.content || '')).join('\n')
      let count
      if (typeof countTokens === 'function') {
        count = await Promise.resolve(countTokens(joined)).catch(() => null)
      }
      if (!Number.isFinite(count)) {
        count = estimateTokensAndChunks(joined).count + (messages.length * 4)
      }
      sendJson(res, 200, { token_count: count, count })
      return true
    }

    const match = /^([a-z0-9_-]+)\/(encode|decode)$/i.exec(rest)
    if (!match || !LOCAL_TOKENIZER_NAMES.has(match[1].toLowerCase())) {
      return false
    }
    const op = match[2].toLowerCase()
    const parsed = await parseRequestBody(req)
    const body = parsed.data || {}

    if (op === 'encode') {
      const text = String(body.text ?? '')
      const est = estimateTokensAndChunks(text)
      let count = est.count
      if (typeof countTokens === 'function') {
        const hostCount = await Promise.resolve(countTokens(text)).catch(() => null)
        if (Number.isFinite(hostCount)) count = hostCount
      }
      sendJson(res, 200, { ids: est.ids, count, chunks: est.chunks })
      return true
    }

    if (op === 'decode') {
      const ids = Array.isArray(body.ids) ? body.ids : []
      sendJson(res, 200, { text: ids.map(String).join(' ') })
      return true
    }

    return false
  }

  async function handleUsers(req, res, pathname) {
    if (!pathname.startsWith('/api/users/')) return false
    const action = pathname.slice('/api/users/'.length)

    if (action === 'me') {
      const profile = await readUserProfile()
      sendJson(res, 200, profile)
      return true
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return true
    }

    switch (action) {
      case 'list':
      case 'get': {
        const profile = await readUserProfile()
        sendJson(res, 200, [profile])
        return true
      }
      case 'login': {
        const profile = await readUserProfile()
        sendJson(res, 200, { handle: profile.handle })
        return true
      }
      case 'logout':
      case 'change-password':
      case 'enable':
      case 'promote':
      case 'reset-step1':
      case 'reset-step2': {
        sendNoContent(res)
        return true
      }
      case 'recover-step1':
      case 'recover-step2': {
        sendJson(res, 200, { ok: true })
        return true
      }
      case 'change-name': {
        const parsed = await parseRequestBody(req)
        const name = String(parsed.data?.name || '').trim()
        if (!name) { sendJson(res, 400, { ok: false, error: 'Missing name' }); return true }
        const updated = await storage.updateJson(USER_FILE, { handle: 'default-user', name: 'local', avatar: '', admin: true, enabled: true }, cur => ({
          ...cur,
          name,
        }))
        sendJson(res, 200, updated)
        return true
      }
      case 'change-avatar': {
        const parsed = await parseRequestBody(req)
        const avatar = String(parsed.data?.avatar || '')
        const updated = await storage.updateJson(USER_FILE, { handle: 'default-user', name: 'local', avatar: '', admin: true, enabled: true }, cur => ({
          ...cur,
          avatar,
        }))
        sendJson(res, 200, updated)
        return true
      }
      case 'reset-settings': {
        await storage.writeJson(SETTINGS_FILE, {})
        sendNoContent(res)
        return true
      }
      case 'backup': {
        sendJson(res, 200, { ok: true, message: 'Local single-user mode backup stub' })
        return true
      }
      case 'slugify': {
        const parsed = await parseRequestBody(req)
        const handle = slugifyHandle(parsed.data?.name || parsed.data?.handle || '')
        sendJson(res, 200, { handle })
        return true
      }
      case 'disable':
      case 'demote':
      case 'create':
      case 'delete': {
        sendJson(res, 400, { ok: false, error: 'Multi-user management is disabled in DSH Tavern single-user mode' })
        return true
      }
      default:
        return false
    }
  }

  async function readSettings(sessionId) {
    return await storage.readLockedJson(SETTINGS_FILE, {}, async settings => {
      if (host && sessionId) settings.extension_settings = await host.readExtensionSettings(sessionId)
      return settings
    })
  }

  function withoutBindingProjection(settings) {
    if (!host?.readCharacterWorldbooks) return settings
    const { _dshCharacterWorldbooks, ...copy } = settings
    if (copy.world_info_settings?.world_info && typeof copy.world_info_settings.world_info === 'object'
      && !Array.isArray(copy.world_info_settings.world_info)) {
      const { charLore, ...worldInfo } = copy.world_info_settings.world_info
      const { world_info, ...worldSettings } = copy.world_info_settings
      if (Object.keys(worldInfo).length) worldSettings.world_info = worldInfo
      if (Object.keys(worldSettings).length) copy.world_info_settings = worldSettings
      else delete copy.world_info_settings
    }
    return copy
  }

  async function saveSettings(sessionId, incoming, restore = false, windowVersion) {
    const { _dshReadVersion: source, ...fields } = incoming
    const submitted = withoutBindingProjection(fields)
    const continuing = settingsVersions.isContinuation(sessionId, SETTINGS_FILE, windowVersion, source)
    const version = continuing || source === undefined ? windowVersion : source
    const profile = Boolean(host && sessionId)
    // Legacy unbound clients never received a version in their settings JSON.
    // Keep their direct replacement semantics until they send a read header.
    if (!profile && version === undefined) {
      await storage.writeJson(SETTINGS_FILE, submitted)
      return { scope: 'compat', _dshReadVersion: settingsVersions.remember(sessionId, SETTINGS_FILE, submitted) }
    }
    const base = withoutBindingProjection(version === undefined ? {} : settingsVersions.lookup(sessionId, SETTINGS_FILE, version))
    const next = { ...base, ...submitted }
    const local = { ...submitted }
    const original = { ...base }
    if (profile) {
      delete local.extension_settings
      delete original.extension_settings
    }

    let savedExtensions
    async function saveExtensions(commit, isCommitted) {
      if (!profile || !Object.hasOwn(submitted, 'extension_settings')) return commit?.()
      const extensions = submitted.extension_settings
      if (!extensions || typeof extensions !== 'object' || Array.isArray(extensions)) {
        throw Object.assign(new Error('插件设置必须是 JSON 对象'), { status: 400 })
      }
      const expected = restore ? await host.readExtensionSettings(sessionId) : base.extension_settings ?? {}
      next.extension_settings = { ...expected, ...extensions }
      savedExtensions = await saveToHost(() => host.saveExtensionSettings(
        sessionId, next.extension_settings, expected, { restore, commit, isCommitted },
      ))
    }

    if (Object.keys(local).length || restore) {
      await storage.updateJson(SETTINGS_FILE, {}, current => {
        const merged = restore ? { ok: true, value: local }
          : mergeJsonField(original, current, { ...original, ...local })
        if (!merged.ok) throw Object.assign(new Error('设置已被其他窗口修改，请重新读取后重试'), { status: 409 })
        if (profile && Object.hasOwn(current, 'extension_settings')) merged.value.extension_settings = current.extension_settings
        return merged.value
      }, { commit: saveExtensions })
    } else {
      await storage.readLockedJson(SETTINGS_FILE, {}, () => saveExtensions())
    }
    await Promise.resolve().then(() => savedExtensions?.notify?.()).catch(() => {})
    // Do not advance this writer to values merged from a different window.
    const scope = profile && Object.hasOwn(submitted, 'extension_settings') ? 'host' : 'compat'
    return { scope, _dshReadVersion: settingsVersions.remember(sessionId, SETTINGS_FILE, next, { source }) }
  }

  async function handleSettingsAndPresets(req, res, pathname, { sessionId }) {
    if (pathname.startsWith('/api/settings/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/settings/'.length)
      switch (action) {
        case 'get': {
          const settings = await readSettings(sessionId)
          const binding = host?.readCharacterWorldbooks && sessionId
            ? await host.readCharacterWorldbooks(sessionId) : null
          const version = settingsVersions.remember(sessionId, SETTINGS_FILE, binding
            ? { ...settings, _dshCharacterWorldbooks: binding } : settings, { reuse: true })
          if (binding) {
            const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
            const current = object(settings.world_info_settings)
            const charLore = binding.additional.length ? [{ name: binding.key, extraBooks: binding.additional }] : []
            settings.world_info_settings = { ...current, world_info: { ...object(current.world_info), charLore } }
            const { target, ...projection } = binding
            settings._dshCharacterWorldbooks = projection
          }
          if (host && sessionId) settings._dshReadVersion = version
          const worldNames = typeof listAllWorldNames === 'function'
            ? await listAllWorldNames(sessionId)
            : []
          const themes = (await storage.listFiles('themes')).map(f => f.replace(/\.json$/i, ''))
          const quickReplies = (await storage.listFiles('quickReplies')).map(f => f.replace(/\.json$/i, ''))
          sendJson(res, 200, {
            settings: JSON.stringify(settings),
            world_names: worldNames,
            themes,
            quick_replies: quickReplies,
            openai_settings: [],
            novelai_settings: [],
            koboldai_settings: [],
            textgenerationwebui_presets: [],
            proxies: [],
          }, { 'X-DSH-Read-Version': version })
          return true
        }
        case 'save': {
          const parsed = await parseRequestBody(req)
          const incoming = parsed.data && typeof parsed.data === 'object' ? parsed.data : {}
          if (host?.saveCharacterWorldbooks && Object.hasOwn(incoming, '_dshBindCharacterWorldbooks')) {
            const { _dshBindCharacterWorldbooks: binding, _dshReadVersion: version, ...other } = incoming
            if (!sessionId || !binding || Object.keys(other).length) {
              throw Object.assign(new Error('世界书绑定必须单独保存并绑定会话'), { status: 400 })
            }
            const base = settingsVersions.lookup(sessionId, SETTINGS_FILE, version)
            const next = await host.saveCharacterWorldbooks(sessionId, binding.key, binding.additional, base._dshCharacterWorldbooks)
            sendJson(res, 200, { result: 'ok', scope: 'host', binding: next })
            return true
          }
          const saved = await saveSettings(sessionId, incoming, false, req.headers?.['x-dsh-read-version'])
          sendJson(res, 200, { result: 'ok', ...saved }, saved._dshReadVersion ? { 'X-DSH-Read-Version': saved._dshReadVersion } : {})
          return true
        }
        case 'get-snapshots': {
          const files = await storage.listFiles('settingsSnapshots')
          if (host && sessionId) files.push(...await storage.listFiles('profileSettingsSnapshots'))
          sendJson(res, 200, { snapshots: files })
          return true
        }
        case 'make-snapshot': {
          const current = await readSettings(sessionId)
          const profile = host && sessionId
          const name = `${profile ? 'profile-' : ''}settings-${Date.now()}.json`
          await storage.writeBinary(profile ? 'profileSettingsSnapshots' : 'settingsSnapshots', name, Buffer.from(JSON.stringify(current, null, 2), 'utf8'))
          sendJson(res, 200, { ok: true, name })
          return true
        }
        case 'load-snapshot':
        case 'restore-snapshot': {
          const parsed = await parseRequestBody(req)
          const name = requireSafeFilename(parsed.data?.name, 'snapshot name')
          const profile = name.startsWith('profile-')
          if (profile && (!host || !sessionId)) throw Object.assign(new Error('需要绑定会话才能访问插件设置快照'), { status: 403 })
          if (profile && action === 'load-snapshot') await host.readExtensionSettings(sessionId)
          const buf = await storage.readBinary(profile ? 'profileSettingsSnapshots' : 'settingsSnapshots', name)
          if (!buf) { sendJson(res, 404, { ok: false, error: 'Snapshot not found' }); return true }
          const snapshot = JSON.parse(buf.toString('utf8'))
          if (action === 'load-snapshot') sendJson(res, 200, snapshot)
          else {
            const saved = await saveSettings(profile ? sessionId : '', snapshot, true)
            sendJson(res, 200, { ok: true, ...saved })
          }
          return true
        }
        default:
          return false
      }
    }

    if (pathname.startsWith('/api/presets/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/presets/'.length)
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      const apiId = sanitizeFilename(body.apiId || 'openai', 'openai')
      if (action === 'save') {
        const name = sanitizeFilename(body.name || 'default', 'default')
        await storage.writeBinary('presets', `${apiId}/${name}.json`, Buffer.from(JSON.stringify(body.preset ?? body, null, 2), 'utf8'))
        sendJson(res, 200, { name })
        return true
      }
      if (action === 'delete') {
        const name = requireSafeFilename(body.name, 'preset name')
        await storage.deleteBinary('presets', `${apiId}/${name}.json`)
        sendJson(res, 200, { ok: true })
        return true
      }
      if (action === 'restore') {
        sendJson(res, 200, { isDefault: true, preset: {} })
        return true
      }
      return false
    }

    if (pathname.startsWith('/api/quick-replies/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/quick-replies/'.length)
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      if (action === 'save') {
        const name = sanitizeFilename(body.name || 'default', 'default')
        await storage.writeBinary('quickReplies', `${name}.json`, Buffer.from(JSON.stringify(body, null, 2), 'utf8'))
        sendJson(res, 200, { ok: true, name })
        return true
      }
      if (action === 'delete') {
        const name = requireSafeFilename(body.name, 'quick-reply name')
        await storage.deleteBinary('quickReplies', `${name}.json`)
        sendJson(res, 200, { ok: true })
        return true
      }
      return false
    }

    if (pathname.startsWith('/api/themes/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/themes/'.length)
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      if (action === 'save') {
        const name = sanitizeFilename(body.name || 'default', 'default')
        await storage.writeBinary('themes', `${name}.json`, Buffer.from(JSON.stringify(body, null, 2), 'utf8'))
        sendJson(res, 200, { ok: true, name })
        return true
      }
      if (action === 'delete') {
        const name = requireSafeFilename(body.name, 'theme name')
        await storage.deleteBinary('themes', `${name}.json`)
        sendJson(res, 200, { ok: true })
        return true
      }
      return false
    }

    if (pathname === '/api/moving-ui/save') {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      const name = sanitizeFilename(body.name || 'default', 'default')
      await storage.writeBinary('movingUi', `${name}.json`, Buffer.from(JSON.stringify(body, null, 2), 'utf8'))
      sendJson(res, 200, { ok: true, name })
      return true
    }

    return false
  }

  async function handleSecrets(req, res, pathname) {
    if (!pathname.startsWith('/api/secrets/')) return false
    if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
    const action = pathname.slice('/api/secrets/'.length)
    const parsed = await parseRequestBody(req)
    const body = parsed.data || {}

    switch (action) {
      case 'settings': {
        sendJson(res, 200, { allowKeysExposure: isKeysExposureAllowed() })
        return true
      }
      case 'write': {
        const key = String(body.key || '').trim()
        const value = String(body.value ?? '')
        if (!key) { sendJson(res, 400, { ok: false, error: 'Missing secret key' }); return true }
        if (isForbiddenObjectKey(key)) { sendJson(res, 400, { ok: false, error: 'Invalid secret key' }); return true }
        const id = String(body.id || randomUUID())
        const label = String(body.label || 'Default')
        await storage.updateJson(SECRETS_FILE, {}, secrets => {
          const list = Object.prototype.hasOwnProperty.call(secrets, key) && Array.isArray(secrets[key]) ? secrets[key] : []
          for (const item of list) item.active = false
          list.push({ id, label, value, active: true })
          secrets[key] = list
          return secrets
        })
        sendJson(res, 200, { id })
        return true
      }
      case 'read': {
        const secrets = await storage.readJson(SECRETS_FILE, {})
        const state = {}
        for (const [key, entries] of Object.entries(secrets || {})) {
          if (isForbiddenObjectKey(key)) continue
          const list = Array.isArray(entries) ? entries : [{ id: key, label: 'Default', value: String(entries), active: true }]
          state[key] = list.map(e => ({
            id: e.id,
            label: e.label || 'Default',
            value: maskSecretValue(e.value),
            active: Boolean(e.active),
          }))
        }
        sendJson(res, 200, state)
        return true
      }
      case 'view': {
        if (!isKeysExposureAllowed()) {
          sendJson(res, 403, { ok: false, error: 'Secret key exposure is disabled' })
          return true
        }
        const secrets = await storage.readJson(SECRETS_FILE, {})
        const safe = {}
        for (const [key, entries] of Object.entries(secrets || {})) {
          if (isForbiddenObjectKey(key)) continue
          safe[key] = entries
        }
        sendJson(res, 200, safe)
        return true
      }
      case 'find': {
        if (!isKeysExposureAllowed()) {
          sendJson(res, 403, { ok: false, error: 'Secret key exposure is disabled' })
          return true
        }
        const key = String(body.key || '').trim()
        if (isForbiddenObjectKey(key)) { sendJson(res, 400, { ok: false, error: 'Invalid secret key' }); return true }
        const id = body.id ? String(body.id) : ''
        const secrets = await storage.readJson(SECRETS_FILE, {})
        const entries = Object.prototype.hasOwnProperty.call(secrets, key) && Array.isArray(secrets[key]) ? secrets[key] : []
        const found = id ? entries.find(e => e.id === id) : (entries.find(e => e.active) || entries[0])
        sendJson(res, 200, { value: found?.value ?? '' })
        return true
      }
      case 'delete': {
        const key = String(body.key || '').trim()
        if (key && isForbiddenObjectKey(key)) { sendJson(res, 400, { ok: false, error: 'Invalid secret key' }); return true }
        const id = body.id ? String(body.id) : ''
        await storage.updateJson(SECRETS_FILE, {}, secrets => {
          if (!key || !Object.prototype.hasOwnProperty.call(secrets, key)) return secrets
          if (!id) {
            delete secrets[key]
          } else if (Array.isArray(secrets[key])) {
            secrets[key] = secrets[key].filter(e => e.id !== id)
            if (!secrets[key].length) delete secrets[key]
          }
          return secrets
        })
        sendNoContent(res)
        return true
      }
      case 'rotate': {
        const key = String(body.key || '').trim()
        if (key && isForbiddenObjectKey(key)) { sendJson(res, 400, { ok: false, error: 'Invalid secret key' }); return true }
        const id = String(body.id || '')
        await storage.updateJson(SECRETS_FILE, {}, secrets => {
          if (Object.prototype.hasOwnProperty.call(secrets, key) && Array.isArray(secrets[key])) {
            for (const item of secrets[key]) item.active = (item.id === id)
          }
          return secrets
        })
        sendNoContent(res)
        return true
      }
      case 'rename': {
        const key = String(body.key || '').trim()
        if (key && isForbiddenObjectKey(key)) { sendJson(res, 400, { ok: false, error: 'Invalid secret key' }); return true }
        const id = String(body.id || '')
        const label = String(body.label || '')
        await storage.updateJson(SECRETS_FILE, {}, secrets => {
          if (Object.prototype.hasOwnProperty.call(secrets, key) && Array.isArray(secrets[key])) {
            const item = secrets[key].find(e => e.id === id)
            if (item) item.label = label
          }
          return secrets
        })
        sendNoContent(res)
        return true
      }
      default:
        return false
    }
  }

  async function handleBackupsStatsExtensionsMisc(req, res, pathname, urlObj) {
    if (pathname.startsWith('/api/backups/chat/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/backups/chat/'.length)
      const parsed = await parseRequestBody(req)
      const body = parsed.data || {}
      if (action === 'get') {
        const files = await storage.listFiles('backups')
        const list = []
        for (const f of files) {
          const info = await storage.statFile('backups', f)
          list.push({ name: f, size: info?.size || 0, date: info?.mtimeMs || 0 })
        }
        sendJson(res, 200, { backups: list })
        return true
      }
      if (action === 'delete') {
        const name = requireSafeFilename(body.name || body.file, 'backup name')
        await storage.deleteBinary('backups', name)
        sendJson(res, 200, { ok: true })
        return true
      }
      if (action === 'download') {
        const name = requireSafeFilename(body.name || body.file, 'backup name')
        const buf = await storage.readBinary('backups', name)
        if (!buf) { sendJson(res, 404, { ok: false, error: 'Backup not found' }); return true }
        sendText(res, 200, buf.toString('utf8'))
        return true
      }
      return false
    }

    if (pathname.startsWith('/api/stats/')) {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      const action = pathname.slice('/api/stats/'.length)
      if (action === 'get') {
        const stats = await storage.readJson(STATS_FILE, { timestamps: {}, stats: {} })
        sendJson(res, 200, stats)
        return true
      }
      if (action === 'recreate') {
        const sessions = typeof listSessions === 'function' ? await listSessions().catch(() => []) : []
        const stats = { timestamps: {}, stats: {} }
        for (const s of sessions || []) {
          const key = s.cardName ? `${s.cardName}.png` : (s.cardPath || 'default')
          stats.stats[key] = stats.stats[key] || { total_gen_time: 0, user_msg_count: 0, non_user_msg_count: 0 }
          stats.stats[key].non_user_msg_count += Number(s.messageCount || 0)
        }
        await storage.writeJson(STATS_FILE, stats)
        sendJson(res, 200, stats)
        return true
      }
      if (action === 'update') {
        const parsed = await parseRequestBody(req)
        const updated = await storage.updateJson(STATS_FILE, { timestamps: {}, stats: {} }, cur => ({
          ...cur,
          ...(parsed.data || {}),
        }))
        sendJson(res, 200, updated)
        return true
      }
      return false
    }

    if (pathname.startsWith('/api/extensions/')) {
      const action = pathname.slice('/api/extensions/'.length)
      if (action === 'discover' && req.method === 'GET') {
        sendJson(res, 200, BUILTIN_DISCOVERED_EXTENSIONS)
        return true
      }
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      if (action === 'install') {
        sendJson(res, 501, { ok: false, unsupported: true, message: 'Extension installation is managed by DSH Tavern host' })
        return true
      }
      if (action === 'update') {
        sendJson(res, 200, { isUpToDate: true, shortCommitHash: 'dsh-compat' })
        return true
      }
      if (action === 'branches') {
        sendJson(res, 200, { branches: ['main'], currentBranch: 'main' })
        return true
      }
      if (action === 'version') {
        sendJson(res, 200, { currentBranchName: 'main', currentCommitHash: 'dsh-compat', isUpToDate: true })
        return true
      }
      if (action === 'switch' || action === 'move' || action === 'delete') {
        sendJson(res, 200, { ok: true, noop: true })
        return true
      }
      return false
    }

    if (pathname.startsWith('/api/data-maid/')) {
      const action = pathname.slice('/api/data-maid/'.length)
      if (action === 'report' && req.method === 'POST') {
        const now = Date.now()
        const token = randomUUID()
        dataMaidTokens.set(token, { createdAt: now, items: [] })
        pruneDataMaidTokens(now)
        sendJson(res, 200, { token, report: [] })
        return true
      }
      if (action === 'finalize' && req.method === 'POST') {
        const parsed = await parseRequestBody(req)
        dataMaidTokens.delete(String(parsed.data?.token || ''))
        sendNoContent(res)
        return true
      }
      if (action === 'view' && req.method === 'GET') {
        pruneDataMaidTokens()
        const token = urlObj.searchParams.get('token')
        if (!token || !dataMaidTokens.has(token)) { sendJson(res, 404, { ok: false, error: 'Invalid token' }); return true }
        sendJson(res, 404, { ok: false, error: 'File not found' })
        return true
      }
      if (action === 'delete' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, deleted: 0 })
        return true
      }
      return false
    }

    if (pathname === '/api/content/importURL' || pathname === '/api/content/importUUID') {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false, error: 'Method Not Allowed' }); return true }
      sendJson(res, 501, { ok: false, unsupported: true, error: 'Remote content import requires explicit DSH card import flow' })
      return true
    }

    return false
  }

  async function handle(req, res, pathname, urlObj, context) {
    if (await handleCore(req, res, pathname, urlObj)) return true
    if (await handleCorsProxy(req, res, pathname, urlObj)) return true
    if (await handleChatCompletions(req, res, pathname, context)) return true
    if (await handleTokenizers(req, res, pathname)) return true
    if (await handleUsers(req, res, pathname)) return true
    if (await handleSettingsAndPresets(req, res, pathname, context)) return true
    if (await handleSecrets(req, res, pathname)) return true
    if (await handleBackupsStatsExtensionsMisc(req, res, pathname, urlObj)) return true
    return false
  }

  return Object.freeze({ handle })
}
