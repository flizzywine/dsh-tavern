// Custom endpoints use one explicitly selected wire protocol. Keep this list
// closed: channel settings never contain executable request templates.
export const IMAGE_API_PROTOCOLS = Object.freeze([
  'openai', 'gemini', 'gemini-chat', 'atlascloud', 'seedream', 'grok', 'qwen', 'zhipu', 'sdwebui', 'novelai', 'anima',
])

const openaiEditFormats = new Set(['multipart', 'jsonImageUrlArray', 'formReferenceImages', 'siliconflowJson', 'modelscopeAsync'])

export function openaiCompatibleFormat(channel) {
  const selected = channel?.options?.editFormat
  if (openaiEditFormats.has(selected)) return selected
  try {
    const url = new URL(channel?.baseUrl)
    if (url.protocol === 'https:' && !url.port && url.pathname.replace(/\/$/, '') === '/v1') {
      if (['api.siliconflow.cn', 'api.siliconflow.com'].includes(url.hostname)) return 'siliconflowJson'
      if (url.hostname === 'api-inference.modelscope.cn') return 'modelscopeAsync'
    }
  } catch {}
  return 'multipart'
}

const referenceProtocols = new Set([
  'openai', 'gemini', 'gemini-chat', 'dsh-agy', 'atlascloud', 'seedream', 'grok', 'qwen', 'sdwebui',
])
// Anima (latent.moe) job ids are resumable: the adapter stores the platform job id in the
// job record, so a timeout is re-queried with the same id instead of resubmitting.
const resumableProtocols = new Set(['atlascloud', 'qwen', 'anima'])

export function effectiveImageProvider(channel) {
  const provider = typeof channel === 'string' ? channel : channel?.provider
  if (provider !== 'custom') return provider
  const protocol = typeof channel === 'object' && channel
    ? String(channel.options?.apiProtocol || 'openai').trim()
    : 'openai'
  if (!IMAGE_API_PROTOCOLS.includes(protocol)) throw new Error('自定义渠道的接口协议不受支持')
  return protocol
}

export function supportsImageReferences(channel) {
  const provider = effectiveImageProvider(channel)
  if (provider === 'qwen' && typeof channel === 'object' && channel?.options?.apiMode === 'async') return false
  if (provider === 'openai' && openaiCompatibleFormat(channel) === 'siliconflowJson') {
    return String(channel.options?.editModel || channel.model || '').trim() !== 'Qwen/Qwen-Image'
  }
  return referenceProtocols.has(provider)
}

/** How many reference pictures one request of this channel takes (0 = none). */
export function imageReferenceLimit(channel) {
  if (!supportsImageReferences(channel)) return 0
  const provider = effectiveImageProvider(channel)
  if (provider === 'openai' && openaiCompatibleFormat(channel) === 'siliconflowJson') {
    return String(channel.options?.editModel || channel.model || '').trim() === 'Qwen/Qwen-Image-Edit-2509' ? 3 : 1
  }
  return provider === 'grok' || provider === 'sdwebui' ? 1 : 4
}

export function supportsImageTaskResume(channel) {
  const provider = effectiveImageProvider(channel)
  return resumableProtocols.has(provider) || (provider === 'openai' && openaiCompatibleFormat(channel) === 'modelscopeAsync')
}

/** Only advertise alpha support when the endpoint and model are known. */
export function imageTransparency(channel) {
  if (effectiveImageProvider(channel) !== 'openai' || !channel?.model) return undefined
  try { if (new URL(channel.baseUrl || 'https://api.openai.com/v1').origin !== 'https://api.openai.com') return undefined } catch { return undefined }
  return String(channel.model).startsWith('gpt-image-')
}
