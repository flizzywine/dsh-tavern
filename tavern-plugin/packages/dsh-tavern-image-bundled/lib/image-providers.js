import { readLimited } from './http/read-limited.js'
import { inflateRawSync } from 'node:zlib'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { combineStructuredPrompt } from './prompt-presets.js'
import { effectiveImageProvider, imageReferenceLimit, openaiCompatibleFormat, supportsImageReferences, supportsImageTaskResume } from './image-provider-capabilities.js'
export { effectiveImageProvider, supportsImageReferences, supportsImageTaskResume }

const DEFAULT_MAX = 32 * 1024 * 1024
const DEFAULT_TIMEOUT = 300_000
import { IMAGE_PROVIDERS, PROVIDER_DEFAULTS as PROVIDERS } from './provider-definitions.js'
export { IMAGE_PROVIDERS } from './provider-definitions.js'

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const openaiImageQualities = new Set(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
const openaiImageModeration = new Set(['auto', 'low'])
const secretValues = channel => [channel?.apiKey, channel?.password,
  channel?.authMode === 'basic' && (channel.username || channel.password) ? `${channel.username || ''}:${channel.password || ''}` : '',
].filter(Boolean).map(String)
function redact(text, channel) {
  let out = String(text ?? '').replace(/\r\n?|\n|\t/g, ' ')
  const secrets = secretValues(channel).flatMap(secret => [secret, encodeURIComponent(secret), Buffer.from(secret).toString('base64')])
  for (const secret of secrets) if (secret) out = out.split(secret).join('[redacted]')
  // Provider/network errors can echo signed URLs, URL userinfo or local file
  // names. None are needed to explain an API failure, and they must not reach
  // the job log/UI. Decode JSON slash escaping before removing entire URLs.
  out = out.replace(/\\\//g, '/')
    .replace(/data:[^\s,]+,[a-z\d+/=_\s-]+/gi, '[redacted-image]')
    .replace(/\b(?:https?|file)(?::\/\/|%3a%2f%2f)[^\s"'<>]+/gi, '[redacted-url]')
    .replace(/\b[a-z]:[\\/][^\r\n"'<>]*/gi, '[redacted-path]')
    .replace(/\\\\[^\r\n"'<>]+/g, '[redacted-path]')
    .replace(/(^|[\s("'])\/(?!\/)[^\r\n"'<>]+/g, '$1[redacted-path]')
  return out.slice(0, 500)
}
function validateBase(channel) {
  let url
  try { url = new URL(channel?.baseUrl || PROVIDERS[channel?.provider]?.[1]) } catch { throw new Error('生图渠道地址必须是完整的 HTTP(S) 地址') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('生图渠道地址必须是干净的 HTTP(S) 服务地址')
  return url.href.replace(/\/+$/, '')
}
function joinUrl(base, path) {
  if (/^https?:\/\//i.test(path) || String(path).startsWith('//')) throw new Error('接口路径必须是相对路径')
  return `${base.replace(/\/+$/, '')}/${String(path).replace(/^\/+/, '')}`
}
function checkedRemoteUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('服务返回了无效的图片地址') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('服务返回了不安全的图片地址')
  return url.href
}
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export const USER_AGENT = `dsh-tavern-image/${packageVersion}`

function authHeaders(channel, json = true) {
  const headers = json ? { 'content-type': 'application/json' } : {}
  if (channel.authMode === 'none') return headers
  if (channel.authMode === 'basic') {
    if (channel.username || channel.password) headers.authorization = `Basic ${Buffer.from(`${channel.username || ''}:${channel.password || ''}`).toString('base64')}`
    return headers
  }
  if (channel.apiKey) headers.authorization = `Bearer ${channel.apiKey}`
  return headers
}
function requestHeaders(channel, provider, json = true) {
  const headers = authHeaders(channel, json)
  headers['user-agent'] = USER_AGENT
  if (provider === 'gemini' && channel.authMode !== 'none' && channel.authMode !== 'basic' && channel.apiKey) {
    delete headers.authorization
    headers['x-goog-api-key'] = channel.apiKey
  }
  return headers
}
function bounded(value, min = 1, max = DEFAULT_MAX) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.floor(number))) : max
}
function clampedNumber(value, min, max, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback
}
function imageType(bytes, declared = '') {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif'
  if (declared && imageTypes.has(declared.toLowerCase().split(';')[0].trim())) throw new Error('服务返回的数据不是有效图片')
  throw new Error('服务没有返回受支持的图片格式')
}
function abortScope(signal, timeoutMs = DEFAULT_TIMEOUT) {
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('request timeout')), timeoutMs)
  timer.unref?.()
  return { signal: controller.signal, close() { clearTimeout(timer); signal?.removeEventListener('abort', abort) } }
}
async function fetchBytes(fetchImpl, url, init, max, signal, channel) {
  const response = await fetchImpl(url, { ...init, redirect: 'error', signal })
  if (!response.ok) {
    const raw = await readLimited(response, Math.min(max, 64 * 1024)).catch(() => Buffer.alloc(0))
    let message = raw.toString('utf8')
    try { const j = JSON.parse(message); message = j.error?.message || j.message || j.detail || message } catch {}
    throw new Error(`生图服务 HTTP ${response.status}${message ? `：${redact(message, channel)}` : ''}`)
  }
  const bytes = await readLimited(response, max)
  const type = imageType(bytes, response.headers?.get?.('content-type') || '')
  return { bytes, mediaType: type }
}
async function fetchJson(fetchImpl, url, init, limit, signal, channel, onMetadata) {
  const response = await fetchImpl(url, { ...init, redirect: 'error', signal })
  const bytes = await readLimited(response, limit)
  if (!response.ok) {
    let message = bytes.toString('utf8')
    try { const j = JSON.parse(message); message = j.error?.message || j.message || j.detail || message } catch {}
    throw new Error(`生图服务 HTTP ${response.status}${message ? `：${redact(message, channel)}` : ''}`)
  }
  let value
  try { value = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('生图服务返回了无效 JSON') }
  onMetadata?.(value)
  return value
}
export function combinedPrompt(request, channel) {
  const positive = String(request.positive ?? '').trim()
  const negative = request.negativePromptEnabled === false ? '' : String(request.negative ?? '').trim()
  const prompt = request.promptMode === 'structured' ? combineStructuredPrompt(positive, negative)
    : negative ? `${positive}\n\nAvoid: ${negative}` : positive
  if (!request.resolutionOverride || !channel) return prompt
  const provider = effectiveImageProvider(channel)
  const promptOnly = provider === 'gemini-chat' || provider === 'atlascloud' && option(channel, 'sizeMode', 'size') === 'none'
    || provider === 'openai' && request.references?.length && ['modelscopeAsync', 'siliconflowJson'].includes(openaiCompatibleFormat(channel))
  if (!promptOnly) return prompt
  const { width, height } = dims(request)
  return `${prompt}\n\nFrame the image for a ${width} × ${height} pixel canvas (width × height).`.trim()
}
function dims(request) {
  const width = bounded(request.width ?? 1024, 64, 8192), height = bounded(request.height ?? 1024, 64, 8192)
  return { width, height }
}
function option(channel, name, fallback) {
  const value = channel.options?.[name]
  return value === undefined || value === null || (typeof value === 'string' && !value.trim()) ? fallback : value
}
function findImage(value, max) {
  if (typeof value !== 'string' || !value) return null
  const data = value.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]+)$/i)
  if (data) return decodeBase64(data[2], max, data[1])
  const md = value.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i)
  if (md) return { url: md[1] }
  const embedded = value.match(/data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+/i)
  if (embedded) return findImage(embedded[0], max)
  if (/^https?:\/\//i.test(value)) return { url: value }
  if (/^[A-Za-z0-9+/\r\n]+={0,2}$/.test(value) && value.length > 100) return decodeBase64(value, max)
  return null
}
async function fetchRaw(fetchImpl, url, init, max, signal, channel) {
  const response = await fetchImpl(url, { ...init, redirect: 'error', signal })
  if (!response.ok) {
    const raw = await readLimited(response, Math.min(max, 64 * 1024)).catch(() => Buffer.alloc(0))
    throw new Error(`生图服务 HTTP ${response.status}${raw.length ? `：${redact(raw.toString('utf8'), channel)}` : ''}`)
  }
  return readLimited(response, max)
}
function decodeBase64(value, max, declared = '') {
  const clean = String(value).replace(/\s/g, '')
  if (clean.length > Math.ceil(max * 4 / 3) + 8 || (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean))) throw new Error('服务返回的图片编码无效或过大')
  const bytes = Buffer.from(clean, 'base64')
  if (!bytes.length || bytes.length > max) throw new Error('服务返回的图片超过允许大小')
  return { bytes, mediaType: imageType(bytes, declared) }
}
async function fromDataObject(data, fetchImpl, max, signal, channel) {
  const item = Array.isArray(data) ? data[0] : data
  if (!item) throw new Error('生图服务没有返回图片')
  for (const key of ['b64_json', 'base64', 'image', 'data']) {
    if (typeof item[key] === 'string' && item[key] && !/^https?:\/\//.test(item[key])) {
      if (item[key].startsWith('data:')) {
        const embedded = findImage(item[key], max)
        if (embedded?.bytes) return embedded
      }
      return decodeBase64(item[key], max, item.mime_type || item.mimeType || '')
    }
  }
  const url = item.url || item.image_url?.url || item.image_url
  if (typeof url === 'string' && url.startsWith('data:')) {
    const image = findImage(url, max)
    if (image?.bytes) return image
  }
  if (url) return fetchBytes(fetchImpl, checkedRemoteUrl(url), { method: 'GET', headers: {} }, max, signal, channel)
  throw new Error('生图服务没有返回可用图片数据')
}
function compatibleImageData(data) {
  return [data?.data, data?.images, data?.output].find(item => Array.isArray(item) ? item.length > 0 : item && typeof item === 'object')
}
function zipImage(bytes, max) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error('NovelAI 返回了无效 ZIP 图片')
  let eocd = -1
  for (let i = Math.max(0, bytes.length - 65557); i <= bytes.length - 22; i++) if (bytes.readUInt32LE(i) === 0x06054b50) eocd = i
  if (eocd < 0) throw new Error('NovelAI ZIP 缺少目录')
  const count = bytes.readUInt16LE(eocd + 10), offset = bytes.readUInt32LE(eocd + 16)
  let cursor = offset
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('NovelAI ZIP 目录无效')
    const method = bytes.readUInt16LE(cursor + 10), packed = bytes.readUInt32LE(cursor + 20), unpacked = bytes.readUInt32LE(cursor + 24)
    const nameLen = bytes.readUInt16LE(cursor + 28), extraLen = bytes.readUInt16LE(cursor + 30), commentLen = bytes.readUInt16LE(cursor + 32), local = bytes.readUInt32LE(cursor + 42)
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLen)
    if (/\.(png|jpe?g|webp|gif)$/i.test(name)) {
      if (unpacked > max || local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) throw new Error('NovelAI 图片超过允许大小或 ZIP 无效')
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
      if (start + packed > bytes.length) throw new Error('NovelAI ZIP 图片数据损坏')
      let output
      try { output = method === 0 ? bytes.subarray(start, start + packed) : method === 8 ? inflateRawSync(bytes.subarray(start, start + packed), { maxOutputLength: max }) : null } catch { throw new Error('NovelAI ZIP 图片无法解压') }
      if (!output) throw new Error('NovelAI ZIP 使用了不支持的压缩格式')
      if (output.length > max || (unpacked && output.length !== unpacked)) throw new Error('NovelAI ZIP 图片大小校验失败')
      const image = Buffer.from(output)
      return { bytes: image, mediaType: imageType(image) }
    }
    cursor += 46 + nameLen + extraLen + commentLen
  }
  throw new Error('NovelAI ZIP 中没有图片')
}
function endpointFromOption(channel, key, fallback) { return String(option(channel, key, fallback)) }

function imageExtension(mediaType) { return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[mediaType] }
function referenceFiles(references, max) {
  if (references === undefined) return []
  if (!Array.isArray(references)) throw new Error('参考图必须是数组')
  return references.map((reference, index) => {
    const label = `第 ${index + 1} 张参考图`
    if (!(reference?.data instanceof Uint8Array) || !reference.data.byteLength) throw new Error(`${label}缺少本地图片数据`)
    if (reference.data.byteLength > max) throw new Error(`${label}超过允许大小`)
    const mediaType = String(reference.mediaType ?? '').split(';')[0].trim().toLowerCase()
    if (!imageTypes.has(mediaType)) throw new Error(`${label}格式不受支持`)
    const bytes = Buffer.from(reference.data.buffer, reference.data.byteOffset, reference.data.byteLength)
    let detected
    try { detected = imageType(bytes) } catch { throw new Error(`${label}不是有效图片`) }
    if (detected !== mediaType) throw new Error(`${label}内容与声明的图片格式不符`)
    return { bytes, mediaType }
  })
}
function imageDataUrl(reference) { return `data:${reference.mediaType};base64,${reference.bytes.toString('base64')}` }

// 对话格式：有些中转站把 NovelAI 包成 chat/completions。它按固定的中文字段模板校验
// 用户消息、优先读 nai 对象里的值；每个采样器单列一个模型（nai-diffusion-4-5-full:k_euler）；
// 回复文字里带图片链接。移植自 Tavern 原生生图的 novelaiChatRequest。
export const novelaiChatPrompt = text => String(text || '').replace(/\s*,?\s*\n+\s*/g, ', ').trim()

async function generateNovelaiChat(ch, request, ctx) {
  const { base, fetchImpl, signal, max, jsonLimit } = ctx
  const { width, height } = requestedDims(ch, request)
  const tags = novelaiChatPrompt(request.positive), negative = novelaiChatPrompt(request.negative)
  const sampler = String(option(ch, 'sampler', 'k_euler_ancestral'))
  const size = width === height ? '方图' : width > height ? '横图' : '竖图'
  const scale = clampedNumber(request.cfg ?? option(ch, 'cfg', option(ch, 'scale', 5)), 0, 30, 5)
  const cfg = clampedNumber(option(ch, 'cfgRescale', 0), 0, 1, 0)
  const model = ch.model || PROVIDERS.novelai[2]
  const content = ['提示词:' + tags, '画师串:', '尺寸:' + size, '提示词引导值:' + scale, '缩放引导值:' + cfg, '负面提示词:' + negative, '采样器:' + sampler].join('\n')
  const payload = { model: model.includes(':') ? model : model + ':' + sampler, stream: false, messages: [{ role: 'user', content }],
    nai: { tag: tags, artist: '', size, scale, cfg, negative, sampler, noise_schedule: String(option(ch, 'noiseSchedule', 'karras')) } }
  // 只填了域名的地址，OpenAI 风格接口在 /v1 下。
  const path = new URL(base).pathname.replace(/\/+$/, '') ? '/chat/completions' : '/v1/chat/completions'
  const data = await fetchJson(fetchImpl, joinUrl(base, endpointFromOption(ch, 'generatePath', path)), { method: 'POST', headers: requestHeaders(ch, 'novelai'), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  const text = String(data.choices?.[0]?.message?.content ?? '')
  const link = text.match(/!\[[^\]]*\]\(((?:https?:\/\/|data:image\/[^;]+;base64,)[^\s)]+)\)/)?.[1] || text.match(/https?:\/\/[^\s)\]"'<>]+/)?.[0]
  const found = link ? findImage(link, max) : null
  if (found?.bytes) return found
  if (found?.url) return fetchBytes(fetchImpl, checkedRemoteUrl(found.url), { method: 'GET', headers: {} }, max, signal, ch)
  throw new Error(text.trim() ? '该接口没有返回图片链接：' + redact(text.trim().slice(0, 200), ch) : '该接口没有返回图片链接')
}

function parseCharCenter(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const grid = /^([a-e])\s*([1-5])$/i.exec(text)
  if (grid) return { x: { a: 0.1, b: 0.3, c: 0.5, d: 0.7, e: 0.9 }[grid[1].toLowerCase()], y: { 1: 0.1, 2: 0.3, 3: 0.5, 4: 0.7, 5: 0.9 }[grid[2]] }
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      const x = Number(Array.isArray(parsed) ? parsed[0] : parsed?.x ?? parsed?.X)
      const y = Number(Array.isArray(parsed) ? parsed[1] : parsed?.y ?? parsed?.Y)
      if (Number.isFinite(x) && Number.isFinite(y)) return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }
    } catch { /* use the pair parser below */ }
  }
  const pair = /^([-+]?[0-9.]+)\s*[,，\s]\s*([-+]?[0-9.]+)$/.exec(text)
  if (!pair) return null
  const x = Number(pair[1]), y = Number(pair[2])
  return Number.isFinite(x) && Number.isFinite(y) ? { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) } : null
}

async function generateNovelai(channel, request, ctx) {
  const { base, fetchImpl, signal, max, channel: ch } = ctx
  if (option(ch, 'protocol', 'native') === 'chat') return generateNovelaiChat(ch, request, ctx)
  const { width, height } = requestedDims(ch, request)
  const positive = String(request.positive || ''), negative = String(request.negative || '')
  const novelaiModel = String(ch.model || PROVIDERS.novelai[2])
  const isNovelaiV5 = novelaiModel.includes('nai-diffusion-5')
  let novelaiSampler = String(option(ch, 'sampler', 'k_euler_ancestral'))
  if (isNovelaiV5 && novelaiSampler === 'ddim_v3') novelaiSampler = 'k_euler_ancestral'
  // 可选旋钮：只在你填了大于 0 的值时才写进请求，不填就跟以前完全一样。
  const extras = {}
  const uncondScale = clampedNumber(option(ch, 'uncondScale', 0), 0, 10, 0)
  if (uncondScale > 0) extras.uncond_scale = uncondScale
  const skipCfgAboveSigma = clampedNumber(option(ch, 'skipCfgAboveSigma', 0), 0, 1000, 0)
  if (skipCfgAboveSigma > 0 && !isNovelaiV5) extras.skip_cfg_above_sigma = skipCfgAboveSigma
  const charList = Array.isArray(request.characters) ? request.characters.filter(item => item && String(item.prompt ?? '').trim()).slice(0, 8) : []
  const centers = charList.map(item => parseCharCenter(item.centers))
  const useCoords = centers.length > 0 && centers.every(Boolean)
  const v4Prompt = { caption: { base_caption: positive, char_captions: [] }, use_coords: useCoords, use_order: true }
  const v4Negative = { caption: { base_caption: negative, char_captions: [] }, legacy_uc: false }
  charList.forEach((item, index) => {
    const center = centers[index]
    v4Prompt.caption.char_captions.push({ char_caption: String(item.prompt), centers: [center || {}] })
    v4Negative.caption.char_captions.push({ char_caption: String(item.uc ?? ''), centers: [center || {}] })
  })
  // 有些第三方站点把 variety_boost 当未知字段直接 422，选 'omit' 时整条字段都不发
  const varietyRaw = option(ch, 'varietyBoost', false)
  const omitVarietyBoost = varietyRaw === 'omit'
  const payload = { input: String(request.positive || ''), model: novelaiModel, action: 'generate', parameters: {
    width, height, seed: Number.isFinite(Number(request.seed)) ? Number(request.seed) : Math.floor(Math.random() * 2 ** 32),
    steps: bounded(request.steps ?? option(ch, 'steps', 28), 1, 100), scale: clampedNumber(request.cfg ?? option(ch, 'cfg', option(ch, 'scale', 5)), 0, 30, 5), n_samples: 1,
    cfg_rescale: clampedNumber(option(ch, 'cfgRescale', 0), 0, 1, 0),
    negative_prompt: negative, sampler: novelaiSampler, noise_schedule: option(ch, 'noiseSchedule', 'karras'),
    qualityToggle: option(ch, 'qualityToggle', true) !== false, ucPreset: request.negativePromptEnabled === false ? 4 : clampedNumber(option(ch, 'ucPreset', 3), 0, 4, 3),
    ...(omitVarietyBoost ? {} : { variety_boost: isNovelaiV5 ? false : varietyRaw === true }),
    sm: false, dynamic_thresholding: false, params_version: isNovelaiV5 ? 4 : 3,
    v4_prompt: v4Prompt,
    v4_negative_prompt: v4Negative,
    add_original_image: true, legacy: false, legacy_uc: false, controlnet_strength: 1,
    ...extras
  } }
  if (isNovelaiV5) {
    delete payload.parameters.noise_schedule
    delete payload.parameters.skip_cfg_above_sigma
    if (novelaiModel.includes('medium')) {
      delete payload.parameters.cfg_rescale
      payload.parameters.steps = 14
      payload.parameters.sampler = 'k_euler_ancestral'
    }
  }
  const bytes = await fetchRaw(fetchImpl, joinUrl(base, endpointFromOption(ch, 'generatePath', '/ai/generate-image')), { method: 'POST', headers: requestHeaders(ch, 'novelai'), body: JSON.stringify(payload) }, Math.min(max + 1024 * 1024, 129 * 1024 * 1024), signal, ch)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return zipImage(bytes, max)
  return { bytes, mediaType: imageType(bytes) }
}

async function generateOpenai(channel, request, ctx, provider) {
  const { base, fetchImpl, signal, max, channel: ch, jsonLimit } = ctx
  const { width, height } = requestedDims(ch, request)
  const path = endpointFromOption(ch, 'generatePath', '/images/generations')
  const orientationSize = width > height * 1.15 ? '1536x1024' : height > width * 1.15 ? '1024x1536' : '1024x1024'
  const size = provider === 'seedream'
    ? request.resolutionOverride ? seedreamSize(ch.model, width, height) : option(ch, 'size', '2K')
    : request.exactSize === true ? orientationSize : option(ch, 'size', orientationSize)
  const editing = Boolean(request.references?.length)
  const model = ch.model || PROVIDERS[provider][2]
  const editFormat = provider === 'openai' ? openaiCompatibleFormat(ch) : ''
  if (ctx.resumeTaskId && editFormat === 'modelscopeAsync') return generateModelScope(ctx, path)
  const payload = { model: editing && provider === 'openai' ? String(option(ch, 'editModel', model)).trim() : model,
    prompt: combinedPrompt(request, ch), size, n: 1 }
  if (editFormat === 'modelscopeAsync') {
    const { prompt } = payload
    const body = editing
      ? { model: payload.model, prompt, image_url: referenceFiles(request.references, max).map(imageDataUrl) }
      : { model: payload.model, prompt, size }
    return generateModelScope(ctx, path, body)
  }
  if (editFormat === 'siliconflowJson') return generateSiliconFlow(ctx, path, payload, request, { width, height, editing })
  if (provider === 'openai') {
    const quality = openaiImageQualities.has(request.quality) ? request.quality : ch.options?.quality
    const moderation = ch.options?.moderation
    if (openaiImageQualities.has(quality)) payload.quality = quality
    if (openaiImageModeration.has(moderation)) payload.moderation = moderation
    if (payload.model.startsWith('gpt-image-')) {
      payload.output_format = request.background === 'transparent' ? 'png' : option(ch, 'outputFormat', 'png')
      if (request.background === 'transparent') payload.background = 'transparent'
    }
  }
  if (provider === 'grok') {
    delete payload.size
    if (request.resolutionOverride) payload.aspect_ratio = closestRatio(width, height)
  }
  if (editing) {
    const refs = referenceFiles(request.references, max)
    if (provider === 'grok') {
      if (refs.length !== 1) throw new Error('Grok Images 编辑接口一次只接受 1 张参考图')
      const edit = { model: payload.model, prompt: payload.prompt,
        ...(payload.aspect_ratio ? { aspect_ratio: payload.aspect_ratio } : {}),
        image: { url: imageDataUrl(refs[0]), type: 'image_url' } }
      const data = await fetchJson(fetchImpl, joinUrl(base, endpointFromOption(ch, 'editPath', '/images/edits')),
        { method: 'POST', headers: requestHeaders(ch, provider), body: JSON.stringify(edit) }, jsonLimit, signal, ch, ctx.onMetadata)
      return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, ch)
    }
    if (provider === 'seedream') {
      payload.image = refs.map(imageDataUrl)
      const data = await fetchJson(fetchImpl, joinUrl(base, path), { method: 'POST', headers: requestHeaders(ch, provider), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
      return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, ch)
    }
    const editPath = endpointFromOption(ch, 'editPath', '/images/edits')
    if (editFormat === 'jsonImageUrlArray') {
      const edit = { ...payload, size: request.resolutionOverride || option(ch, 'editSizeMode', 'auto') === 'selected' ? payload.size : 'auto',
        images: refs.map(ref => ({ image_url: imageDataUrl(ref) })), response_format: 'url' }
      const data = await fetchJson(fetchImpl, joinUrl(base, editPath),
        { method: 'POST', headers: requestHeaders(ch, provider), body: JSON.stringify(edit) }, jsonLimit, signal, ch, ctx.onMetadata)
      return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, ch)
    }
    const body = new FormData()
    body.append('model', payload.model)
    body.append('prompt', payload.prompt)
    body.append('size', payload.size)
    body.append('n', String(payload.n))
    for (const name of ['quality', 'moderation', 'output_format', 'background']) {
      if (payload[name]) body.append(name, String(payload[name]))
    }
    if (editFormat === 'formReferenceImages') {
      body.append('response_format', 'b64_json')
      body.append('reference_images', JSON.stringify(refs.map(ref => ref.bytes.toString('base64'))))
    } else {
      for (const [index, ref] of refs.entries()) body.append('image[]', new Blob([ref.bytes], { type: ref.mediaType }), `reference-${index + 1}.${imageExtension(ref.mediaType)}`)
    }
    const data = await fetchJson(fetchImpl, joinUrl(base, editPath),
      { method: 'POST', headers: requestHeaders(ch, provider, false), body }, jsonLimit, signal, ch, ctx.onMetadata)
    return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, ch)
  }
  const data = await fetchJson(fetchImpl, joinUrl(base, path), { method: 'POST', headers: requestHeaders(ch, provider), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, ch)
}

const siliconFlowQwenSizes = { '1:1': '1328x1328', '3:2': '1584x1056', '2:3': '1056x1584',
  '4:3': '1472x1140', '3:4': '1140x1472', '16:9': '1664x928', '9:16': '928x1664' }

async function generateSiliconFlow(ctx, path, { model, prompt }, request, { width, height, editing }) {
  const { base, fetchImpl, signal, max, channel, jsonLimit } = ctx
  const payload = { model, prompt }
  if (editing) {
    const limit = imageReferenceLimit(channel)
    if (request.references.length > limit) throw new Error(`当前硅基流动编辑模型最多支持 ${limit} 张参考图`)
    for (const [index, ref] of referenceFiles(request.references, max).entries()) {
      payload[index ? 'image' + (index + 1) : 'image'] = imageDataUrl(ref)
    }
  } else {
    const ratio = closestRatio(width, height, Object.keys(siliconFlowQwenSizes))
    const recommendedSize = model.startsWith('Qwen/Qwen-Image') ? siliconFlowQwenSizes[ratio] : `${width}x${height}`
    payload.image_size = request.exactSize === true ? `${width}x${height}` : option(channel, 'size', recommendedSize)
  }
  const data = await fetchJson(fetchImpl, joinUrl(base, path),
    { method: 'POST', headers: requestHeaders(channel, 'openai'), body: JSON.stringify(payload) }, jsonLimit, signal, channel, ctx.onMetadata)
  return fromDataObject(compatibleImageData(data), fetchImpl, max, signal, channel)
}

async function generateModelScope(ctx, generatePath, payload) {
  const { base, fetchImpl, signal, max, channel, jsonLimit } = ctx
  const taskPath = endpointFromOption(channel, 'taskPath', '/tasks/').replace(/\/?$/, '/')
  joinUrl(base, taskPath)
  let taskId = ctx.resumeTaskId
  if (!taskId) {
    const headers = { ...requestHeaders(channel, 'openai'), 'X-ModelScope-Async-Mode': 'true' }
    const result = await fetchJson(fetchImpl, joinUrl(base, generatePath),
      { method: 'POST', headers, body: JSON.stringify(payload) }, jsonLimit, signal, channel, ctx.onMetadata)
    taskId = result?.task_id
    if (!validTaskId(taskId)) throw new Error('魔搭 ModelScope 没有返回有效的平台任务编号')
    await ctx.onTask?.({ provider: 'openai', taskId })
  }
  const polling = abortScope(signal, bounded(option(channel, 'pollTimeoutMs', 300000), 1000, 600000))
  const pollUrl = joinUrl(base, taskPath + encodeURIComponent(taskId))
  const headers = { ...requestHeaders(channel, 'openai', false), 'X-ModelScope-Task-Type': 'image_generation' }
  try {
    for (;;) {
      const task = await fetchJson(fetchImpl, pollUrl, { method: 'GET', headers }, jsonLimit, polling.signal, channel, ctx.onMetadata)
      const status = String(task?.task_status || '').toUpperCase()
      if (['SUCCEED', 'SUCCEEDED'].includes(status)) {
        const output = task.output_images?.find?.(item => typeof item === 'string' && item)
        const result = findImage(output, max)
        if (result?.bytes) return result
        if (result?.url) return await fetchBytes(fetchImpl, checkedRemoteUrl(result.url), { method: 'GET', headers: {} }, max, polling.signal, channel)
        throw new Error('魔搭 ModelScope 任务完成但没有返回图片地址')
      }
      if (['FAILED', 'CANCELED', 'CANCELLED'].includes(status)) {
        throw Object.assign(new Error(redact(task.message || '魔搭 ModelScope 生图任务失败', channel)), { providerDefinitiveFailure: true })
      }
      if (!['PENDING', 'RUNNING', 'QUEUED'].includes(status)) throw new Error('魔搭 ModelScope 返回了未知任务状态')
      await wait(bounded(option(channel, 'pollIntervalMs', 5000), 1, 30000), polling.signal)
    }
  } catch (error) {
    if (polling.signal.aborted && !signal.aborted) throw new Error('魔搭 ModelScope 生图任务等待超时')
    throw error
  } finally { polling.close() }
}

const zhipuSizes = { '1:1': '1280x1280', '3:2': '1568x1056', '2:3': '1056x1568', '4:3': '1472x1088',
  '3:4': '1088x1472', '16:9': '1728x960', '9:16': '960x1728' }

async function generateZhipu(channel, request, ctx) {
  const { base, fetchImpl, signal, max, jsonLimit } = ctx
  const { width, height } = dims(request)
  const nearest = closestRatio(width, height, Object.keys(zhipuSizes))
  const ratio = option(channel, 'aspectRatio', nearest)
  const validPixels = width % 32 === 0 && height % 32 === 0 && width * height <= 4194304
  const selectedSize = request.exactSize === true
    ? request.resolutionOverride && !validPixels ? zhipuSizes[nearest] : `${width}x${height}`
    : option(channel, 'size', zhipuSizes[ratio] || zhipuSizes['1:1'])
  const size = String(selectedSize).replace(/\s/g, '').replace(/[×*]/, 'x')
  const match = size.match(/^(\d{2,4})x(\d{2,4})$/i)
  if (!match || Number(match[1]) % 32 || Number(match[2]) % 32 || Number(match[1]) * Number(match[2]) > 4194304) {
    throw new Error('智谱 GLM-Image 尺寸的宽高须为 32 的倍数，且总像素数不能超过 4194304')
  }
  const payload = { model: channel.model || PROVIDERS.zhipu[2], prompt: combinedPrompt(request), size: size.toLowerCase(), quality: 'hd' }
  const data = await fetchJson(fetchImpl, joinUrl(base, endpointFromOption(channel, 'generatePath', '/images/generations')),
    { method: 'POST', headers: requestHeaders(channel, 'zhipu'), body: JSON.stringify(payload) }, jsonLimit, signal, channel, ctx.onMetadata)
  return fromDataObject(data.data, fetchImpl, max, signal, channel)
}

async function generateGemini(channel, request, ctx) {
  const { base, fetchImpl, signal, max, channel: ch, jsonLimit } = ctx
  const model = ch.model || PROVIDERS.gemini[2]
  const { width, height } = dims(request)
  const ratio = request.exactSize === true ? closestRatio(width, height) : option(ch, 'aspectRatio', closestRatio(width, height))
  let imageSize = request.resolutionOverride ? sizeLabel(width, height)
    : option(ch, 'imageSize', option(ch, 'size', sizeLabel(width, height)))
  const sizePixels = String(imageSize).match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i)
  if (sizePixels) imageSize = sizeLabel(Number(sizePixels[1]), Number(sizePixels[2]))
  const refs = referenceFiles(request.references, max)
  const text = combinedPrompt(request)
  if (option(ch, 'googleApiMode', 'generateContent') === 'interactions') {
    const input = refs.length ? [
      ...refs.flatMap((ref, index) => [
        ...(refs.length > 1 ? [{ type: 'text', text: `图 ${index + 1} (Image ${index + 1}):` }] : []),
        { type: 'image', mime_type: ref.mediaType, data: ref.bytes.toString('base64') },
      ]), { type: 'text', text },
    ] : text
    const payload = { model, input, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: ratio, image_size: imageSize } }
    const endpoint = geminiInteractionsBase(base)
    const data = await fetchJson(fetchImpl, joinUrl(endpoint, endpointFromOption(ch, 'generatePath', '/interactions')),
      { method: 'POST', headers: requestHeaders(ch, 'gemini'), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
    const imageContent = Array.isArray(data?.steps) ? data.steps.flatMap(step =>
      step?.type === 'model_output' && Array.isArray(step.content) ? step.content.filter(item => item?.type === 'image') : []) : []
    const image = [data?.output_image, ...imageContent].find(item => typeof item?.data === 'string' && item.data)
    if (!image?.data) throw new Error('Gemini Interactions 没有返回图片内容')
    return decodeBase64(image.data, max, image.mime_type)
  }
  const parts = [...refs.map(ref => ({ inlineData: { mimeType: ref.mediaType, data: ref.bytes.toString('base64') } })), { text }]
  const payload = { contents: [{ parts }], generationConfig: {
    responseModalities: ['IMAGE'], responseFormat: { image: { aspectRatio: ratio, imageSize } }
  } }
  const data = await fetchJson(fetchImpl, joinUrl(base, `/models/${encodeURIComponent(model)}:generateContent`), { method: 'POST', headers: requestHeaders(ch, 'gemini'), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  const responseParts = data.candidates?.flatMap(candidate => candidate.content?.parts || []) || []
  for (const part of responseParts) if (part.inlineData?.data || part.inline_data?.data) {
    const blob = part.inlineData || part.inline_data
    return decodeBase64(blob.data, max, blob.mimeType || blob.mime_type || '')
  }
  throw new Error('Gemini 没有返回图片内容')
}
function geminiInteractionsBase(base) {
  if (base === PROVIDERS.gemini[1]) return 'https://generativelanguage.googleapis.com/v1beta'
  return base.replace(/\/interactions$/, '')
}
function closestRatio(w, h, ratios = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9']) {
  return ratios.reduce((best, ratio) => Math.abs(Math.log(w / h / ratio.split(':').map(Number).reduce((a, b) => a / b))) < Math.abs(Math.log(w / h / best.split(':').map(Number).reduce((a, b) => a / b))) ? ratio : best, ratios[0])
}
// Seedream validates pixel area by model generation. Scale to its supported area while preserving composition.
function seedreamSize(model, width, height) {
  const minPixels = /seedream-4-0(?:-|$)/i.test(model || '') ? 1280 * 720 : 2560 * 1440
  const ratio = Math.min(16, Math.max(1 / 16, width / height))
  const maxPixels = Math.min(4096 ** 2, 8192 ** 2 / Math.max(ratio, 1 / ratio))
  const area = Math.min(maxPixels, Math.max(minPixels, width * height))
  if (ratio === width / height && area === width * height) return `${width}x${height}`
  const round = area === maxPixels ? Math.floor : Math.ceil
  return `${round(Math.sqrt(area * ratio))}x${round(Math.sqrt(area / ratio))}`
}

function sizeLabel(w, h) { const pixels = w * h; return pixels > 7_000_000 ? '4K' : pixels > 2_000_000 ? '2K' : '1K' }
function requestedDims(channel, request) {
  let { width, height } = dims(request)
  // Tavern's stage assets need the size they ask for (sprite sheets are sliced by it).
  if (request.exactSize === true) return { width, height }
  // 宽高分开填：两个都填了就以它们为准（优先于下面的 size 文本）
  const rawWidth = Number(option(channel, 'sizeWidth', 0)), rawHeight = Number(option(channel, 'sizeHeight', 0))
  // explicitSize：调用方已经算好了尺寸（卡片工作台的三档画幅或自定义宽高）。
  // 这时渠道里那对「游玩默认宽高」只是兜底值，不能反过来盖掉请求。
  if (request.explicitSize !== true && Number.isFinite(rawWidth) && Number.isFinite(rawHeight) && rawWidth > 0 && rawHeight > 0) {
    width = bounded(rawWidth, 64, 8192); height = bounded(rawHeight, 64, 8192)
  } else {
    const rawSize = String(option(channel, 'size', '')).trim()
    const match = rawSize.match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i)
    if (match) { width = bounded(match[1], 64, 8192); height = bounded(match[2], 64, 8192) }
    else {
      const tier = rawSize.match(/^(1|1\.5|2|4)\s*k$/i)
      if (tier) width = height = Number(tier[1]) * 1024
    }
  }
  const ratio = String(option(channel, 'aspectRatio', '')).trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/)
  if (ratio) {
    const area = width * height, value = Number(ratio[1]) / Number(ratio[2])
    if (value > 0 && Number.isFinite(value)) {
      const unit = effectiveImageProvider(channel) === 'sdwebui' ? 8 : 64
      width = Math.max(64, Math.round(Math.sqrt(area * value) / unit) * unit)
      height = Math.max(64, Math.round(Math.sqrt(area / value) / unit) * unit)
    }
  }
  return { width, height }
}
async function generateGeminiChat(channel, request, ctx) {
  const { base, fetchImpl, signal, max, channel: ch, jsonLimit } = ctx
  const prompt = combinedPrompt(request, ch)
  const content = [...referenceFiles(request.references, max).map(ref => ({ type: 'image_url', image_url: { url: imageDataUrl(ref) } })), { type: 'text', text: prompt }]
  const payload = { model: ch.model || PROVIDERS['gemini-chat'][2], messages: [{ role: 'user', content: request.references?.length ? content : prompt }], n: 1 }
  const data = await fetchJson(fetchImpl, joinUrl(base, endpointFromOption(ch, 'generatePath', '/chat/completions')), { method: 'POST', headers: requestHeaders(ch, 'gemini-chat'), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  const message = data.choices?.[0]?.message || data
  const contents = [message.content, ...(Array.isArray(message.images) ? message.images.map(x => x.image_url?.url || x.url || x) : [])]
  for (const content of contents) {
    const parts = Array.isArray(content) ? content : [content]
    for (const part of parts) {
      const value = typeof part === 'string' ? part : (part.image_url?.url || part.url || part.text || part.image?.url || '')
      const found = findImage(value, max)
      if (found?.bytes) return found
      if (found?.url) return fetchBytes(fetchImpl, checkedRemoteUrl(found.url), { method: 'GET', headers: {} }, max, signal, ch)
    }
  }
  throw new Error('聊天兼容服务没有返回图片或图片地址')
}
async function generateQwen(channel, request, ctx) {
  const { base, fetchImpl, signal, max, channel: ch, jsonLimit } = ctx
  const { width, height } = dims(request)
  const legacyAsync = Boolean(ctx.resumeTaskId) || option(ch, 'apiMode', 'sync') === 'async'
  if (request.references?.length && legacyAsync) throw new Error('Qwen 旧版异步任务接口不支持参考图；请切换为同步 Qwen-Image 接口')
  const content = [...referenceFiles(request.references, max).map(ref => ({ image: imageDataUrl(ref) })), { text: String(request.positive || '') }]
  const payload = legacyAsync ? {
    model: ch.model || 'wanx-v1', input: { prompt: String(request.positive || '') }, parameters: { negative_prompt: String(request.negative || ''), size: `${width}*${height}`, n: 1 }
  } : {
    model: ch.model || PROVIDERS.qwen[2], input: { messages: [{ role: 'user', content }] }, parameters: {
      negative_prompt: String(request.negative || ''), size: `${width}*${height}`, n: 1,
      ...(Number.isFinite(Number(request.seed)) ? { seed: ((Math.trunc(Number(request.seed)) % 2147483648) + 2147483648) % 2147483648 } : {})
    }
  }
  const path = endpointFromOption(ch, 'generatePath', legacyAsync ? '/services/aigc/text2image/image-synthesis' : '/services/aigc/multimodal-generation/generation')
  const headers = requestHeaders(ch, 'qwen')
  if (legacyAsync) headers['X-DashScope-Async'] = 'enable'
  const response = ctx.resumeTaskId ? { output: { task_id: ctx.resumeTaskId } }
    : await fetchJson(fetchImpl, joinUrl(base, path), { method: 'POST', headers, body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  if (!legacyAsync) {
    const content = response.output?.choices?.[0]?.message?.content || []
    const image = content.find?.(part => part.image)?.image
    if (image) {
      const embedded = findImage(image, max)
      if (embedded?.bytes) return embedded
      return fetchBytes(fetchImpl, checkedRemoteUrl(embedded?.url || image), { method: 'GET', headers: {} }, max, signal, ch)
    }
    throw new Error(redact(response.message || response.code || 'Qwen-Image 没有返回图片', ch))
  }
  const taskId = response.output?.task_id
  if (!taskId) {
    const image = response.output?.choices?.[0]?.message?.content?.find?.(item => item.image)?.image
    if (image) return fetchBytes(fetchImpl, checkedRemoteUrl(image), { method: 'GET', headers: {} }, max, signal, ch)
    throw new Error(redact(response.message || response.code || 'DashScope 没有返回任务编号', ch))
  }
  await ctx.onTask?.({ provider: effectiveImageProvider(ch), taskId: String(taskId) })
  const pollPath = endpointFromOption(ch, 'taskPath', '/tasks/')
  const deadline = Date.now() + bounded(option(ch, 'pollTimeoutMs', 240000), 1000, 600000)
  while (Date.now() < deadline) {
    await wait(bounded(option(ch, 'pollIntervalMs', 1500), 1, 30_000), signal)
    const task = await fetchJson(fetchImpl, joinUrl(base, `${pollPath.replace(/\/?$/, '/')}${encodeURIComponent(taskId)}`), { method: 'GET', headers: requestHeaders(ch, 'qwen', false) }, jsonLimit, signal, ch, ctx.onMetadata)
    const output = task.output || task
    if (['SUCCEEDED', 'succeeded', 'done', 'completed'].includes(output.task_status || output.status)) {
      const urls = output.results?.map(item => item.url) || output.choices?.flatMap(choice => choice.message?.content?.map(part => part.image).filter(Boolean) || []) || []
      if (urls[0]) return fetchBytes(fetchImpl, checkedRemoteUrl(urls[0]), { method: 'GET', headers: {} }, max, signal, ch)
      throw new Error('DashScope 任务完成但没有返回图片地址')
    }
    if (['FAILED', 'failed', 'CANCELED', 'cancelled'].includes(output.task_status || output.status)) {
      const error = new Error(redact(task.message || output.message || 'DashScope 生图任务失败', ch))
      error.providerDefinitiveFailure = true
      throw error
    }
  }
  throw new Error('DashScope 生图任务等待超时')
}
// Atlas MCP: POST /model/generateImage → data.id → GET /model/prediction/{id}.
// Model parameters are top-level and model-specific; do not send OpenAI's n or
// a universal negative_prompt/seed. Flux uses size="W*H", Nano Banana aspect_ratio.
const ATLAS_SUCCESS = new Set(['completed', 'succeeded', 'success'])
const ATLAS_FAILURE = new Set(['failed', 'canceled', 'cancelled', 'error', 'timeout'])
const ATLAS_PENDING = new Set(['created', 'starting', 'queued', 'processing', 'pending', 'running'])
const atlasStatus = task => String(task?.status || '').toLowerCase()
const validTaskId = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && /^[\w-]+$/.test(value)

async function fetchAtlasJson(ctx, path, init) {
  const { base, fetchImpl, signal, jsonLimit, channel } = ctx
  const response = await fetchImpl(joinUrl(base, path), { ...init, redirect: 'error', signal })
  const bytes = await readLimited(response, jsonLimit)
  let data
  try { data = JSON.parse(bytes.toString('utf8')) } catch {
    throw new Error(`atlas cloud ${response.ok ? '返回了无效 JSON' : 'HTTP ' + response.status}`)
  }
  const task = data?.data || data
  const code = Number(data?.code)
  const failed = ATLAS_FAILURE.has(atlasStatus(task))
  if (!response.ok || failed || (Number.isFinite(code) && code !== 0 && (code < 200 || code >= 300))) {
    const detail = task?.error?.message || task?.error || data?.error?.message || data?.error || data?.message || data?.msg || task?.message || '请求失败'
    const error = new Error(`atlas cloud${response.ok ? '' : ' HTTP ' + response.status}：${redact(typeof detail === 'string' ? detail : JSON.stringify(detail), channel)}`)
    // Polling may return HTTP 5xx together with a definitive failed task. Conversely,
    // a polling 401/404 does not prove a previously accepted paid task has failed.
    error.providerDefinitiveFailure = failed || (init.method === 'POST' && code >= 400 && code < 500)
    throw error
  }
  ctx.onMetadata?.(data)
  return task
}

// Official upload contract: multipart POST /model/uploadMedia, field `file`,
// response data.download_url (official skill) or top-level url (docs examples).
// Seedream/GPT Image multi-image endpoints accept these URLs in top-level
// `images` on /model/generateImage:
// https://github.com/AtlasCloudAI/atlas-cloud-skills/blob/main/atlas-cloud/references/upload.md
// https://www.atlascloud.ai/docs/upload-files
// https://www.atlascloud.ai/docs/more-models/bytedance/seedream-v5.0-pro-edit/generateImage
// No model allowlist, automatic model switch, reference selection or truncation:
// the caller supplies only this picture's references, in prompt-number order.
function atlasReferenceFiles(references, max) {
  return Array.from(references ?? [], (reference, index) => {
    const label = `第 ${index + 1} 张参考图`
    if (!(reference?.data instanceof Uint8Array) || !reference.data.byteLength) throw new Error(`${label}缺少本地图片数据`)
    if (reference.data.byteLength > max) throw new Error(`${label}超过允许大小`)
    const mediaType = String(reference.mediaType ?? '').split(';')[0].trim().toLowerCase()
    if (!imageTypes.has(mediaType)) throw new Error(`${label}格式不受支持`)
    const bytes = Buffer.from(reference.data.buffer, reference.data.byteOffset, reference.data.byteLength)
    let detected
    try { detected = imageType(bytes) } catch { throw new Error(`${label}不是有效图片`) }
    if (detected !== mediaType) throw new Error(`${label}内容与声明的图片格式不符`)
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[mediaType]
    // `name`, local paths and other caller metadata are deliberately never sent.
    return { bytes, mediaType, name: `reference-${index + 1}.${extension}` }
  })
}

async function uploadAtlasReferences(references, ctx) {
  // Validate every image before uploading any, rather than drawing with a
  // successful subset when a later reference is invalid or fails to upload.
  const files = atlasReferenceFiles(references, ctx.max)
  const urls = []
  for (const [index, file] of files.entries()) {
    ctx.signal.throwIfAborted()
    try {
      const body = new FormData()
      body.append('file', new Blob([file.bytes], { type: file.mediaType }), file.name)
      const uploaded = await fetchAtlasJson({ ...ctx, fetchImpl: ctx.uploadFetch }, '/model/uploadMedia', {
        method: 'POST', headers: requestHeaders(ctx.channel, 'atlascloud', false), body,
      })
      const url = uploaded?.download_url || uploaded?.url
      if (typeof url !== 'string' || !url.trim()) throw new Error('未返回参考图下载地址')
      urls.push(checkedRemoteUrl(url))
    } catch (error) {
      throw new Error(`第 ${index + 1} 张参考图上传失败：${redact(error?.message || '上传请求失败', ctx.channel)}`)
    }
  }
  return urls
}

async function generateAtlascloud(channel, request, ctx) {
  const { fetchImpl, signal, max, channel: ch } = ctx
  let task
  if (ctx.resumeTaskId) task = { id: ctx.resumeTaskId, status: 'created' }
  else {
    const payload = { model: ch.model || PROVIDERS.atlascloud[2], prompt: combinedPrompt(request, ch) }
    const { width, height } = dims(request)
    const sizeMode = option(ch, 'sizeMode', 'size')
    if (sizeMode === 'size') {
      const pixels = `${width}*${height}`
      const sizeText = request.exactSize === true ? pixels : String(option(ch, 'size', pixels)).trim()
      const size = sizeText.match(/^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i)
      if (!size || Number(size[1]) <= 0 || Number(size[2]) <= 0) throw new Error('atlas cloud 尺寸请填写宽×高，例如 1024x1536')
      payload.size = sizeText
    } else if (sizeMode === 'aspect_ratio') {
      const ratio = closestRatio(width, height)
      payload.aspect_ratio = request.exactSize === true ? ratio : String(option(ch, 'aspectRatio', ratio)).trim()
    } else if (sizeMode !== 'none') throw new Error('atlas cloud 尺寸参数模式无效')
    // Resolve the endpoint and construct the request before the tracked POST.
    // Reference uploads use uploadFetch, so they never mark a paid submission.
    const path = endpointFromOption(ch, 'generatePath', '/model/generateImage')
    joinUrl(ctx.base, path)
    if (request.references?.length) payload.images = await uploadAtlasReferences(request.references, ctx)
    const init = { method: 'POST', headers: requestHeaders(ch, 'atlascloud'), body: JSON.stringify(payload) }
    task = await fetchAtlasJson(ctx, path, init)
  }
  const taskId = task?.id
  if (taskId !== undefined && !validTaskId(taskId)) throw new Error('atlas cloud 返回了无效的平台任务编号')
  if (taskId) await ctx.onTask?.({ provider: effectiveImageProvider(ch), taskId })
  const deadline = Date.now() + bounded(option(ch, 'pollTimeoutMs', 240000), 1000, 600000)
  const pollPath = endpointFromOption(ch, 'taskPath', '/model/prediction/')
  while (true) {
    const status = atlasStatus(task)
    if (ATLAS_SUCCESS.has(status)) {
      const outputs = task.outputs ?? task.output
      const output = Array.isArray(outputs) ? outputs[0] : outputs
      const image = findImage(output, max)
      if (image?.bytes) return image
      if (image?.url) return fetchBytes(fetchImpl, checkedRemoteUrl(image.url), { method: 'GET', headers: {} }, max, signal, ch)
      if (output && typeof output === 'object') return fromDataObject({ ...output, url: output.url || output.download_url }, fetchImpl, max, signal, ch)
      const error = new Error('atlas cloud 任务完成但没有返回图片地址' + (task.has_nsfw_contents?.some?.(Boolean) ? '（平台内容过滤）' : ''))
      error.providerDefinitiveFailure = true
      throw error
    }
    if (!taskId) throw new Error('atlas cloud 没有返回平台任务编号')
    if (status && !ATLAS_PENDING.has(status)) throw new Error('atlas cloud 返回了未知任务状态：' + redact(status, ch))
    if (Date.now() >= deadline) throw new Error('atlas cloud 生图任务等待超时')
    await wait(bounded(option(ch, 'pollIntervalMs', 2000), 1, 30_000), signal)
    task = await fetchAtlasJson(ctx, `${pollPath.replace(/\/?$/, '/')}${encodeURIComponent(taskId)}`, {
      method: 'GET', headers: requestHeaders(ch, 'atlascloud', false),
    })
  }
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason || new Error('请求已取消'))
    const timer = setTimeout(done, ms)
    function done() { signal.removeEventListener('abort', abort); resolve() }
    function abort() { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason || new Error('请求已取消')) }
    signal.addEventListener('abort', abort, { once: true })
  })
}
// ── Anima (latent.moe) ─────────────────────────────────────────────────────
// The Cloudflare front of latent.moe resets Node fetch connections, so this adapter never
// touches fetchImpl: submit, poll and download are each one curl child process, and the
// body/response travel through files because Windows argv quoting eats inline JSON.
const ANIMA_SUCCESS = new Set(['succeeded', 'success', 'completed', 'done'])
const ANIMA_FAILURE = new Set(['failed', 'error', 'cancelled', 'canceled', 'timeout'])
const ANIMA_SAMPLERS = ['euler', 'res_multistep', 'er_sde']
const ANIMA_SCHEDULERS = ['sgm_uniform', 'beta', 'beta57', 'linear_quadratic']
const ANIMA_RESOLUTIONS = ['square', 'portrait', 'landscape']

// latent.moe 只放 curl 通过：Cloudflare 会重置 Node fetch 的连接，所以这里永远是子进程。
// 系统自带的那只优先（证书库跟系统走，Cloudflare 前置最稳），都没有时交给 PATH 解析，
// 因此下面的候选里最后一项是不带路径的 curl —— Windows 侧 libuv 会自动补 .exe。
const CURL_CANDIDATES = process.platform === 'win32'
  ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe'), 'curl']
  : ['/usr/bin/curl', '/usr/local/bin/curl', 'curl']

function curlExecutable() {
  return CURL_CANDIDATES.find(candidate => existsSync(candidate)) ?? 'curl'
}

function animaHeaders(channel, json = false) {
  const headers = [`user-agent: ${USER_AGENT}`]
  if (channel?.authMode !== 'none' && channel?.apiKey) {
    if (/[\r\n]/.test(channel.apiKey)) throw new Error('Anima API Key 格式无效')
    headers.push(`authorization: Bearer ${channel.apiKey}`)
  }
  if (json) headers.push('content-type: application/json')
  return headers
}

/** Run one curl child process. Aborting the scope kills it; no shell, no quoting, no argv JSON. */
function runCurl(argv, { timeoutMs = 180_000, signal, headers } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new Error('已取消')); return }
    const child = spawn(curlExecutable(), ['--disable', '-sS', '--max-time', String(Math.max(5, Math.round(timeoutMs / 1000) - 5)), '-H', '@-', ...argv], { windowsHide: true })
    let stdout = '', stderr = '', settled = false
    const settle = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      if (error) reject(error)
      else resolve(value)
    }
    const stop = () => { try { child.kill() } catch {} }
    const onAbort = () => { stop(); settle(signal?.reason instanceof Error ? signal.reason : new Error('已取消')) }
    const timer = setTimeout(() => { stop(); settle(new Error(`curl 超过 ${Math.round(timeoutMs / 1000)} 秒没有返回`)) }, timeoutMs)
    signal?.addEventListener?.('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.stdin.on('error', () => {})
    child.stdin.end(headers.join('\n') + '\n')
    child.on('error', error => settle(new Error('无法调用 curl（Windows 10 及以上、macOS 与主流 Linux 都自带；缺失时请先安装）：' + (error?.message || error))))
    child.on('close', code => settle(null, { code, stdout, stderr }))
  })
}

async function animaScratch() {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-anima-'))
  return { dir, dispose: () => rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

const animaPick = (value, allowed, fallback) => typeof value === 'string' && allowed.includes(value) ? value : fallback

function animaResolution(channel, width, height, exactSize) {
  const fixed = String(option(channel, 'resolution', 'auto')).toLowerCase()
  if (!exactSize && ANIMA_RESOLUTIONS.includes(fixed)) return fixed
  const w = Number(width), h = Number(height)
  if (!(w > 0) || !(h > 0)) return 'portrait'
  if (w > h * 1.15) return 'landscape'
  if (h > w * 1.15) return 'portrait'
  return 'square'
}

/**
 * Anima 的权重只有 `(tag:1.2)` 一种写法。人物库和素材表是按 NovelAI 攒的，
 * 所以这里做的是**转写**：`{tag}`/`{{tag}}`/`{{{tag}}}`（约 1.05/1.1/1.15）与 `1.5::tag::`
 * 转成 `(tag:倍率)`；`[[tag]]` 降权幅度太小，只留裸词；不带倍率的 `(tag)` 只是分组语法，拆平。
 * 负面词另一套：`negativePrompt` 不吃权重，`weights: false` 时只留词。
 * 画师名里的 `\(` 是名字本身（`@cloneko \(zelmeledf2\)`），原样保留。
 */
function animaPromptText(value, { weights = true } = {}) {
  const held = []
  const hold = text => '\u0005' + (held.push(text) - 1) + '\u0006'
  const isHeld = word => /^\u0005\d+\u0006$/.test(word)
  const splitWords = body => String(body).split(/[,|]/).map(word => word.trim()).filter(Boolean)
  let out = String(value ?? '')
  // 字面括号属于画师名，先藏起来，避免被当成分组语法拆掉。
  out = out.replace(/\\\(/g, '\u0001').replace(/\\\)/g, '\u0002')
  if (weights) {
    // 已经是目标写法的 (tag:1.2) 原样保留。
    out = out.replace(/\(\s*([^():]*?)\s*:\s*(-?\d+(?:\.\d+)?)\s*\)/g, (_match, word, weight) => hold('(' + word.trim() + ':' + weight + ')'))
    // 倍率 1 等于没加权，留裸词更省 token。
    const wrap = (word, weight) => (isHeld(word) || Number(weight) === 1 ? word : hold('(' + word + ':' + weight + ')'))
    // NovelAI 数字倍率：1.5::a, b:: → (a:1.5), (b:1.5)
    out = out.replace(/(\d+(?:\.\d+)?)::((?:(?!::)[\s\S])*?)::/g, (_match, weight, body) => splitWords(body).map(word => wrap(word, weight)).join(', '))
    // NovelAI 花括号：层数决定倍率。
    out = out.replace(/\{+([^{}]*?)\}+/g, (match, body) => {
      const depth = Math.max(1, Math.min(3, Math.min(/^\{+/.exec(match)[0].length, /\}+$/.exec(match)[0].length)))
      const weight = depth === 1 ? '1.05' : depth === 2 ? '1.1' : '1.15'
      return splitWords(body).map(word => wrap(word, weight)).join(', ')
    })
  }
  // NovelAI 方括号是降权，幅度太小，只留词。
  out = out.replace(/\[+([^\[\]]*?)\]+/g, '$1')
  // 剩下不带倍率的括号是分组语法，Anima 不认，逐层拆平；负面词里的 `(tag:1.4)` 顺带丢掉倍率。
  for (let round = 0; round < 6 && /\([^()]*\)/.test(out); round++) {
    out = out.replace(/\(([^()]*)\)/g, (_match, body) => String(body).replace(/\s*:\s*-?\d+(?:\.\d+)?\s*$/, ''))
  }
  out = out.replace(/[{}]/g, '').replace(/[\[\]]/g, '').replace(/[\r\n]+/g, ', ')
  out = out.split(',').map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ')
  return out.replace(/\u0005(\d+)\u0006/g, (_match, index) => held[Number(index)] ?? '')
    .replace(/\u0001/g, '\\(').replace(/\u0002/g, '\\)')
}

export function animaPromptFields(channel, request) {
  // Caller negative wins; the channel can carry its own default negative for requests without one.
  return { prompt: animaPromptText(request.positive),
    negativePrompt: request.negativePromptEnabled === false ? '' : animaPromptText(request.negative || option(channel, 'negative', ''), { weights: false }) }
}

function animaPayload(channel, request) {
  const { width, height } = dims(request)
  const { prompt, negativePrompt } = animaPromptFields(channel, request)
  const payload = {
    prompt,
    resolution: animaResolution(channel, width, height, request.exactSize === true),
    steps: clampedNumber(request.steps ?? option(channel, 'steps', 8), 1, 12, 8),
    sampler: animaPick(option(channel, 'sampler', 'euler'), ANIMA_SAMPLERS, 'euler'),
    scheduler: animaPick(option(channel, 'scheduler', 'sgm_uniform'), ANIMA_SCHEDULERS, 'sgm_uniform'),
  }
  if (negativePrompt) payload.negativePrompt = negativePrompt
  if (Number.isSafeInteger(request.seed) && request.seed >= 0) payload.seed = request.seed
  return payload
}

// Platform ids are stored in the job record and must survive `validTaskId` ([\w-] only),
// so they are hex-encoded on the way in and decoded on the way out.
const encodeAnimaTaskId = value => Buffer.from(String(value ?? ''), 'utf8').toString('hex')
function decodeAnimaTaskId(value) {
  try {
    const text = Buffer.from(String(value ?? ''), 'hex').toString('utf8')
    return text || String(value ?? '')
  } catch {
    return String(value ?? '')
  }
}

async function animaRequest(channel, ctx, { path, method = 'GET', body, timeoutMs = 60_000, billable = false, headers = [] }) {
  const scratch = await animaScratch()
  try {
    const outPath = join(scratch.dir, 'response.bin')
    // Only idempotent GETs are retried: a retried POST could create a second paid task.
    const retry = method === 'GET' ? ['--retry', '2', '--retry-delay', '2', '--retry-all-errors'] : []
    const argv = [...retry, joinUrl(ctx.base, path), ...headers, '-o', outPath, '-w', '%{http_code}']
    if (method !== 'GET') argv.unshift('-X', method)
    let bodyPath = ''
    if (body !== undefined) {
      bodyPath = join(scratch.dir, 'body.json')
      await writeFile(bodyPath, JSON.stringify(body), 'utf8')
      argv.push('--data-binary', '@' + bodyPath)
    }
    const { code, stdout, stderr } = await runCurl(argv, { timeoutMs, signal: ctx.signal, headers: animaHeaders(channel, Boolean(body)) })
    const status = Number(String(stdout).trim()) || 0
    // A paid submission counts from the moment the request leaves, not from its response.
    if (billable) ctx.noteSubmission?.(status || null)
    if (code !== 0) {
      const detail = (stderr || '').trim().slice(0, 300)
      const error = new Error(`anima 请求失败：curl 退出码 ${code}${detail ? `，${detail}` : ''}`)
      error.providerDefinitiveFailure = false
      throw error
    }
    const raw = await readFile(outPath, 'utf8').catch(() => '')
    let data = null
    try { data = JSON.parse(raw) } catch { data = null }
    return { status, data, raw }
  } finally {
    await scratch.dispose()
  }
}

function animaError(status, data, raw, channel) {
  const detail = data?.error?.message || data?.error || data?.message || data?.msg || raw.slice(0, 300) || '无返回内容'
  const error = new Error(`anima HTTP ${status}：${redact(typeof detail === 'string' ? detail : JSON.stringify(detail), channel)}`)
  // A 4xx rejection proves no paid task was created; 5xx and timeouts do not.
  error.providerDefinitiveFailure = status >= 400 && status < 500
  return error
}

async function animaSubmit(channel, request, ctx) {
  await ctx.onGenerationSubmit?.()
  ctx.signal.throwIfAborted()
  // Marked before the request leaves: a killed curl or a lost response still counts as
  // "may have succeeded" and never turns into an automatic second submission.
  ctx.noteSubmission?.(null)
  const path = endpointFromOption(channel, 'generatePath', '/api/generate')
  // Idempotency-Key 让平台在同一个请求被重复投递时只建一个任务（官方流程里也有这个头）。
  const idempotency = ['-H', `idempotency-key: dsh-${randomBytes(8).toString('hex')}`]
  const { status, data, raw } = await animaRequest(channel, ctx, { path, method: 'POST', body: animaPayload(channel, request), timeoutMs: 180_000, billable: true, headers: idempotency })
  if (status < 200 || status >= 300) throw animaError(status, data, raw, channel)
  if (!data || typeof data.id !== 'string' || !data.id) throw new Error('anima 没有返回任务编号：' + raw.slice(0, 300))
  return data
}

async function animaWait(channel, jobId, ctx) {
  const interval = bounded(option(channel, 'pollIntervalMs', 4000), 500, 30_000)
  const deadline = Date.now() + bounded(option(channel, 'pollTimeoutMs', 240_000), 1000, 600_000)
  const path = endpointFromOption(channel, 'taskPath', '/api/generate/')
  while (true) {
    ctx.signal.throwIfAborted()
    const { status, data, raw } = await animaRequest(channel, ctx, {
      path: `${path.replace(/\/?$/, '/')}${encodeURIComponent(jobId)}`, timeoutMs: 60_000,
    })
    if (status < 200 || status >= 300) throw animaError(status, data, raw, channel)
    if (!data) throw new Error('anima 查询返回了无效 JSON')
    const state = String(data.status || '').toLowerCase()
    if (ANIMA_SUCCESS.has(state)) return data
    if (ANIMA_FAILURE.has(state)) {
      const detail = data.errorCode || data.error?.message || data.error || state
      const error = new Error('anima 任务失败：' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300))
      error.providerDefinitiveFailure = true
      throw error
    }
    // An unknown state is treated as still running: a new intermediate state must not look
    // like a failure and trigger a second paid submission.
    if (Date.now() >= deadline) {
      throw new Error(`anima 任务 ${jobId} 等待超时（当前 ${state || '未知'}，队列 ${data.queuePosition ?? '?'}）；`
        + '平台可能仍在生成，作业里保留了任务号，稍后重新查询即可，不要重新提交')
    }
    await wait(interval, ctx.signal)
  }
}

async function animaDownload(channel, ctx, artworkId) {
  const scratch = await animaScratch()
  try {
    const outPath = join(scratch.dir, 'image.bin')
    const path = `/api/media/${encodeURIComponent(artworkId)}?size=${encodeURIComponent(String(option(channel, 'mediaSize', 'original')))}`
    const { code, stderr } = await runCurl(['--retry', '2', '--retry-delay', '2', '--retry-all-errors',
      joinUrl(ctx.base, path), '-o', outPath], { timeoutMs: 120_000, signal: ctx.signal, headers: animaHeaders(channel) })
    if (code !== 0) throw new Error(`anima 取图失败：curl 退出码 ${code}${(stderr || '').trim() ? `，${stderr.trim().slice(0, 200)}` : ''}`)
    const bytes = await readFile(outPath)
    if (!bytes.length) throw new Error('anima 取图为空')
    if (bytes.length > ctx.max) throw new Error('anima 返回的图片超过允许大小')
    return { bytes, mediaType: imageType(bytes) }
  } finally {
    await scratch.dispose()
  }
}

async function generateAnima(channel, request, ctx) {
  if (request.references?.length) throw new Error('anima 渠道不支持参考图；请改用文生图，或换支持参考图的渠道')
  let job
  if (ctx.resumeTaskId) {
    job = { id: decodeAnimaTaskId(ctx.resumeTaskId) }
  } else {
    job = await animaSubmit(channel, request, ctx)
    if (job.seed !== undefined) ctx.onMetadata?.({ seed: job.seed })
  }
  const taskId = encodeAnimaTaskId(job.id)
  await ctx.onTask?.({ provider: 'anima', taskId })
  const done = await animaWait(channel, job.id, ctx)
  const artworkId = done.artworkId || done.artwork?.id || done.image?.id
  if (!artworkId) throw new Error('anima 任务完成但没有返回作品编号')
  if (done.seed !== undefined) ctx.onMetadata?.({ seed: done.seed })
  return animaDownload(channel, ctx, artworkId)
}

/** Probe only the free task-status endpoint through curl; never submits a billable job. */
export async function testAnimaChannel(channel, { signal } = {}) {
  const base = validateBase(channel)
  const path = endpointFromOption(channel, 'testPath', '/api/generate/status')
  const scratch = await animaScratch()
  try {
    const outPath = join(scratch.dir, 'status.json')
    const { code, stdout, stderr } = await runCurl([joinUrl(base, path), '-o', outPath, '-w', '%{http_code}'], { timeoutMs: 15_000, signal, headers: animaHeaders(channel) })
    if (code !== 0) return { ok: false, status: 'configured', message: redact(`curl 退出码 ${code}${(stderr || '').trim() ? `：${stderr.trim().slice(0, 200)}` : ''}`, channel) }
    const status = Number(String(stdout).trim()) || 0
    const raw = await readFile(outPath, 'utf8').catch(() => '')
    let parsed = null
    try { parsed = JSON.parse(raw) } catch { parsed = null }
    if (status === 401 || status === 403) return { ok: false, status: 'reachable', message: '服务已响应 ' + status + '；请检查 API Key' }
    if (!parsed) return { ok: false, status: 'reachable', message: `服务已响应 HTTP ${status}，但返回内容不是有效 JSON。` }
    return { ok: true, status: 'reachable', message: '任务状态接口正常；实际生图仍需要可用额度和在线 worker。' }
  } catch (error) {
    if (signal?.aborted) throw error
    return { ok: false, status: 'configured', message: redact(error?.message || '连接失败', channel) }
  } finally {
    await scratch.dispose()
  }
}

async function generateSdwebui(channel, request, ctx) {
  const { base, fetchImpl, signal, max, channel: ch, jsonLimit } = ctx
  const { width, height } = requestedDims(ch, request)
  const payload = { prompt: String(request.positive || ''), negative_prompt: String(request.negative || ''), width, height,
    steps: bounded(request.steps ?? option(ch, 'steps', 20), 1, 200), cfg_scale: clampedNumber(request.cfg ?? option(ch, 'cfg', 7), 0, 50, 7), seed: Number.isFinite(Number(request.seed)) ? Number(request.seed) : -1, sampler_name: option(ch, 'sampler', 'Euler a'), batch_size: 1 }
  const refs = referenceFiles(request.references, max)
  if (refs.length > 1) throw new Error('SD WebUI img2img 一次只支持 1 张参考图；请改用支持多图参考的协议或减少所选参考图')
  const path = refs.length ? endpointFromOption(ch, 'editPath', '/sdapi/v1/img2img') : endpointFromOption(ch, 'generatePath', '/sdapi/v1/txt2img')
  if (refs.length) payload.init_images = refs.map(ref => ref.bytes.toString('base64'))
  const data = await fetchJson(fetchImpl, joinUrl(base, path), { method: 'POST', headers: requestHeaders(ch, 'sdwebui'), body: JSON.stringify(payload) }, jsonLimit, signal, ch, ctx.onMetadata)
  if (!Array.isArray(data.images) || !data.images[0]) throw new Error('SD WebUI 没有返回图片')
  return decodeBase64(String(data.images[0]).replace(/^data:image\/[^;]+;base64,/i, ''), max)
}

/**
 * request.references?: Array<{ data: Uint8Array | Buffer, mediaType: string, name?: string }>
 * request.exactSize / background ('transparent') / quality: Tavern stage-asset requests; they win
 * over the channel's own size and quality options.
 * Callers load local bytes; no path/URL fetching happens here. Array order is
 * the image-number order used by the prompt.
 * onGenerationSubmit is awaited immediately before the first billable POST for
 * every protocol. Atlas uploads and task resumption never invoke the hook.
 */
/** Only provider-reported generation metadata, never a fabricated client seed. */
export function reportedImageSeed(data) {
  if (!data || typeof data !== 'object') return undefined
  let info = data.info
  if (typeof info === 'string' && info.length < 100000) { try { info = JSON.parse(info) } catch { info = null } }
  const first = Array.isArray(data.data) ? data.data[0] : data.data
  const values = [data.seed, first?.seed, data.output?.seed, data.output?.results?.[0]?.seed, data.result?.seed,
    data.parameters?.seed, info?.seed, info?.all_seeds?.[0]]
  for (const value of values) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) continue
    const seed = Number(value)
    if (Number.isSafeInteger(seed) && seed >= 0) return seed
  }
}

export async function generateImage(channel, request = {}, { signal, fetchImpl = globalThis.fetch, maxImageBytes = DEFAULT_MAX, onTask, onGenerationSubmit, resumeTaskId } = {}) {
  let scope
  let sentGeneration = false
  let generationStatus = null
  let generationSubmitNotified = false
  try {
    if (!channel || !PROVIDERS[channel.provider]) throw new Error('不支持的生图渠道')
    const provider = effectiveImageProvider(channel)
    if (typeof fetchImpl !== 'function') throw new Error('当前环境没有可用的网络请求功能')
    if (channel.provider === 'custom' && !String(channel.baseUrl || '').trim()) throw new Error('请填写自定义渠道地址')
    if (channel.provider === 'custom' && !String(channel.model || '').trim() && !resumeTaskId) throw new Error('请填写自定义渠道模型')
    const base = validateBase(channel), max = bounded(maxImageBytes, 1024, 128 * 1024 * 1024)
    const jsonLimit = Math.min(192 * 1024 * 1024, max * 2 + 1024 * 1024)
    if (resumeTaskId !== undefined && (!supportsImageTaskResume(channel) || !validTaskId(resumeTaskId))) throw new Error('无效的平台任务编号')
    // A recovered task needs no local image files. Never upload or POST again.
    if (!resumeTaskId) {
      const references = request?.references
      if (references !== undefined && !Array.isArray(references)) throw new Error('参考图必须是数组')
      if (references?.length && !supportsImageReferences(channel)) throw new Error('当前接口协议不支持参考图，已停止请求，没有发送文字生图任务')
    }
    sentGeneration = Boolean(resumeTaskId)
    generationStatus = resumeTaskId ? 200 : null
    scope = abortScope(signal, bounded(channel.options?.timeoutMs, 1000, 600_000))
    const uploadFetch = (url, init) => {
      scope.signal.throwIfAborted()
      return fetchImpl(url, init)
    }
    const trackedFetch = async (url, init = {}) => {
      scope.signal.throwIfAborted()
      const generation = String(init.method ?? 'GET').toUpperCase() === 'POST'
      if (generation && !resumeTaskId && !generationSubmitNotified) {
        await onGenerationSubmit?.()
        generationSubmitNotified = true
        scope.signal.throwIfAborted()
      }
      if (generation) sentGeneration = true
      const response = await fetchImpl(url, init)
      if (generation) generationStatus = response.status
      return response
    }
    let seed, usage
    // Adapters that talk to the platform through something other than fetchImpl (Anima spawns
    // curl) report submission through this hook, so a lost response is still recorded as
    // "may have succeeded" instead of looking like an unsubmitted job.
    const noteSubmission = status => {
      sentGeneration = true
      if (status !== undefined) generationStatus = Number.isFinite(Number(status)) ? Number(status) : null
    }
    const ctx = { base, fetchImpl: trackedFetch, uploadFetch, signal: scope.signal, max, jsonLimit, channel, onTask, onGenerationSubmit, resumeTaskId, noteSubmission,
      onMetadata: value => {
        const reported = reportedImageSeed(value); if (reported !== undefined) seed = reported
        if (value?.usage && typeof value.usage === 'object' && !Array.isArray(value.usage)) usage = structuredClone(value.usage)
      } }
    const result = provider === 'novelai' ? await generateNovelai(channel, request, ctx)
      : ['openai', 'grok', 'seedream'].includes(provider) ? await generateOpenai(channel, request, ctx, provider)
      : provider === 'zhipu' ? await generateZhipu(channel, request, ctx)
      : provider === 'gemini' ? await generateGemini(channel, request, ctx)
      : provider === 'gemini-chat' ? await generateGeminiChat(channel, request, ctx)
      : provider === 'qwen' ? await generateQwen(channel, request, ctx)
      : provider === 'atlascloud' ? await generateAtlascloud(channel, request, ctx)
      : provider === 'anima' ? await generateAnima(channel, request, ctx)
      : await generateSdwebui(channel, request, ctx)
    return { ...result, ...(seed === undefined ? {} : { seed }), ...(usage ? { usage } : {}) }
  } catch (error) {
    const message = scope?.signal.aborted && !signal?.aborted ? '生图请求超时' : redact(error?.message || '生图请求失败', channel)
    const failure = new Error(message)
    failure.submissionNotStarted = !sentGeneration
    // Upload POSTs do not count as generation. A lost generation POST response
    // or a later download error does not prove that the paid generation failed.
    failure.requestMayHaveSucceeded = error?.providerDefinitiveFailure !== true && sentGeneration && (generationStatus === null || generationStatus >= 500 || generationStatus < 400)
    throw failure
  } finally { scope?.close() }
}

export async function testImageChannel(channel, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (!channel || !PROVIDERS[channel.provider]) throw new Error('不支持的生图渠道')
  const provider = effectiveImageProvider(channel)
  // Anima is reachable only through curl, so its probe must not go through fetchImpl.
  if (provider === 'anima') return testAnimaChannel(channel, { signal })
  const resolvedBase = validateBase(channel)
  const base = provider === 'gemini' && option(channel, 'googleApiMode', 'generateContent') === 'interactions'
    ? geminiInteractionsBase(resolvedBase) : resolvedBase
  const safePaths = { novelai: '/user/subscription', openai: '/models', grok: '/models', 'gemini-chat': '/models', gemini: '/models',
    zhipu: '/models', atlascloud: '/model/history?no=1&size=1', sdwebui: '/sdapi/v1/sd-models' }
  const chatNovelai = provider === 'novelai' && option(channel, 'protocol', 'native') === 'chat'
  const safePath = chatNovelai ? (new URL(base).pathname.replace(/\/+$/, '') ? '/models' : '/v1/models') : safePaths[provider]
  const path = safePath && endpointFromOption(channel, 'testPath', safePath)
  if (!path) return { ok: true, status: 'configured', message: '地址和渠道参数已配置；此服务没有可安全探测的无计费接口。' }
  const scope = abortScope(signal, 8000)
  try {
    const headers = requestHeaders(channel, provider)
    const response = await fetchImpl(joinUrl(base, path), { method: 'GET', headers, redirect: 'error', signal: scope.signal })
    if (!response.ok) return { ok: false, status: 'reachable', message: `服务已响应 HTTP ${response.status}` }
    const bytes = await readLimited(response, 2 * 1024 * 1024)
    let parsed = null; try { parsed = JSON.parse(bytes.toString('utf8')) } catch {}
    if (!parsed) return { ok: false, status: 'reachable', message: '服务已响应，但返回内容不是有效 JSON。' }
    if (provider === 'atlascloud') {
      if ((parsed.code !== undefined && ![0, 200].includes(Number(parsed.code))) || !Array.isArray(parsed.data?.items)) {
        return { ok: false, status: 'reachable', message: redact(parsed.message || parsed.msg || '任务查询未返回有效结果；请检查 API 根地址、密钥及查询权限。', channel) }
      }
      // The public model catalogue alone cannot verify a key. Probe authenticated
      // history first (no generation/billing), then use the catalogue for suggestions.
      let models = []
      try {
        const catalogue = await fetchJson(fetchImpl, joinUrl(base, '/models'), { method: 'GET', headers: { 'user-agent': USER_AGENT } }, 2 * 1024 * 1024, scope.signal, channel)
        if (Array.isArray(catalogue?.data)) models = [...new Set(catalogue.data.filter(item => item?.type === 'Image' && item.display_console !== false
          && item.tags?.some?.(tag => String(tag).toUpperCase().replaceAll('_', '-') === 'TEXT-TO-IMAGE'))
          .map(item => item.model).filter(model => typeof model === 'string' && model.trim()))]
      } catch (error) { if (signal?.aborted) throw error }
      return { ok: true, status: 'reachable', message: '鉴权与任务查询正常；实际生图仍需模型权限和可用额度。', ...(models.length ? { models: models.slice(0, 200) } : {}) }
    }
    const models = provider === 'sdwebui'
      ? (Array.isArray(parsed) ? parsed.map(x => x && typeof x === 'object' ? x.model_name : null).filter(Boolean) : [])
      : (Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed?.models) ? parsed.models : []).map(x => x && typeof x === 'object' ? x.id || x.name : null).filter(Boolean)
    return { ok: true, status: 'reachable', message: '连接正常。', ...(models.length ? { models: models.slice(0, 200) } : {}) }
  } catch (error) {
    if (signal?.aborted) throw error
    return { ok: false, status: 'configured', message: redact(error.message || '连接失败', channel) }
  } finally { scope.close() }
}
