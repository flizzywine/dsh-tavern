import { AsyncLocalStorage } from 'node:async_hooks'

export const GEMINI_THOUGHT_SIGNATURE_SENTINEL = 'skip_thought_signature_validator'
export const GEMINI_ALT_THOUGHT_SIGNATURE_SENTINEL = 'context_engineering_is_the_way_to_go'
export const GEMINI_THOUGHT_SIGNATURE_SENTINEL_BASE64 = Buffer.from(
  GEMINI_THOUGHT_SIGNATURE_SENTINEL,
  'utf8'
).toString('base64')

const ALT_SENTINEL_BASE64 = Buffer.from(
  GEMINI_ALT_THOUGHT_SIGNATURE_SENTINEL,
  'utf8'
).toString('base64')

const BASE64_SIGNATURE_RE = /^[A-Za-z0-9+/]+={0,2}$/
const AUTO_TOOL_ONLY_MODEL_RE = /^pg-/i
const GEMINI_MODEL_RE = /gemini/i

const directiveStorage = new AsyncLocalStorage()
const capturedSignatures = new Map()
const MAX_CAPTURED_SIGNATURES = 512
const fetchPatches = new WeakMap()
const llmAdapterPatches = new WeakMap()

export const TOOL_CALL_STREAM_IDLE_TIMEOUT_MS = 600_000

function str(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

export function isAutoToolOnlyModel(modelId) {
  return AUTO_TOOL_ONLY_MODEL_RE.test(str(modelId).trim())
}

export function isGeminiModelId(modelId) {
  return GEMINI_MODEL_RE.test(str(modelId))
}

export function toGeminiNativeSignature(signature) {
  const raw = str(signature).trim()
  if (!raw || raw === GEMINI_THOUGHT_SIGNATURE_SENTINEL) {
    return GEMINI_THOUGHT_SIGNATURE_SENTINEL_BASE64
  }
  if (raw === GEMINI_ALT_THOUGHT_SIGNATURE_SENTINEL) {
    return ALT_SENTINEL_BASE64
  }
  if (raw.length % 4 === 0 && BASE64_SIGNATURE_RE.test(raw)) {
    return raw
  }
  return Buffer.from(raw, 'utf8').toString('base64')
}

export function toOpenAICompatSignature(signature) {
  const raw = str(signature).trim()
  if (!raw || raw === GEMINI_THOUGHT_SIGNATURE_SENTINEL_BASE64) {
    return GEMINI_THOUGHT_SIGNATURE_SENTINEL
  }
  if (raw === ALT_SENTINEL_BASE64) {
    return GEMINI_ALT_THOUGHT_SIGNATURE_SENTINEL
  }
  return raw
}

export function rememberCapturedThoughtSignature(callId, signature) {
  const id = str(callId).trim()
  const sig = str(signature).trim()
  if (!id || !sig) return
  if (capturedSignatures.has(id)) capturedSignatures.delete(id)
  capturedSignatures.set(id, sig)
  while (capturedSignatures.size > MAX_CAPTURED_SIGNATURES) {
    const oldest = capturedSignatures.keys().next().value
    if (oldest === undefined) break
    capturedSignatures.delete(oldest)
  }
}

export function getCapturedThoughtSignature(callId) {
  const id = str(callId).trim()
  return id ? capturedSignatures.get(id) : undefined
}

function getHeaderValue(headers, targetName) {
  if (!headers) return ''
  const lower = targetName.toLowerCase()
  if (typeof headers.get === 'function') {
    return str(headers.get(targetName) || headers.get(lower))
  }
  if (Array.isArray(headers)) {
    const pair = headers.find(entry => Array.isArray(entry) && str(entry[0]).toLowerCase() === lower)
    return pair ? str(pair[1]) : ''
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === lower) return str(value)
    }
  }
  return ''
}

function setHeaderValue(headers, targetName, nextValue) {
  if (!headers) return headers
  const lower = targetName.toLowerCase()
  if (typeof headers.set === 'function') {
    const cloned = new Headers(headers)
    if (nextValue === null || nextValue === '') cloned.delete(targetName)
    else cloned.set(targetName, nextValue)
    return cloned
  }
  if (Array.isArray(headers)) {
    const filtered = headers.filter(entry => !(Array.isArray(entry) && str(entry[0]).toLowerCase() === lower))
    if (nextValue !== null && nextValue !== '') filtered.push([targetName, nextValue])
    return filtered
  }
  if (typeof headers === 'object') {
    const copy = {}
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== lower) copy[key] = value
    }
    if (nextValue !== null && nextValue !== '') copy[targetName] = nextValue
    return copy
  }
  return headers
}

function stripAnthropicInterleavedThinkingHeader(headers) {
  const beta = getHeaderValue(headers, 'anthropic-beta')
  if (!beta || !/interleaved-thinking/i.test(beta)) return { headers, stripped: false }
  const parts = beta
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '' && !/^interleaved-thinking/i.test(item))
  return {
    headers: setHeaderValue(headers, 'anthropic-beta', parts.join(',')),
    stripped: true
  }
}

export function detectWireProtocol(body, url = '', headers = undefined) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const urlText = str(url)
  if (Array.isArray(body.contents)) return 'gemini-native'
  if (Array.isArray(body.input) && /\/responses(?:\?|$)/i.test(urlText)) return 'openai-responses'
  if (!Array.isArray(body.messages)) return null
  if (
    getHeaderValue(headers, 'anthropic-version') !== '' ||
    /\/v\d+\/messages(?:\?|$)/i.test(urlText) ||
    (Array.isArray(body.tools) && body.tools.some(tool => tool && typeof tool === 'object' && 'input_schema' in tool && !('function' in tool)))
  ) {
    return 'anthropic-messages'
  }
  return 'openai-completions'
}

function applyToolSchemaOverride(parameters, schemaSpec, includePropertyOrdering) {
  if (!parameters || typeof parameters !== 'object' || !schemaSpec) return parameters
  const orderedProps = {}
  const order = Array.isArray(schemaSpec.order) ? schemaSpec.order : Object.keys(schemaSpec.properties || {})
  for (const key of order) {
    if (schemaSpec.properties && Object.hasOwn(schemaSpec.properties, key)) {
      orderedProps[key] = schemaSpec.properties[key]
    }
  }
  for (const [key, value] of Object.entries(schemaSpec.properties || {})) {
    if (!Object.hasOwn(orderedProps, key)) orderedProps[key] = value
  }
  const next = {
    ...parameters,
    type: 'object',
    properties: orderedProps,
    required: Array.isArray(schemaSpec.required) ? [...schemaSpec.required] : []
  }
  if (includePropertyOrdering && order.length > 0) {
    next.propertyOrdering = [...order]
  } else {
    delete next.propertyOrdering
  }
  return next
}

export function createCapabilityQuirkStore() {
  const store = new Map()
  function keyOf(provider, model) {
    return `${str(provider).trim().toLowerCase()}::${str(model).trim().toLowerCase()}`
  }
  return Object.freeze({
    get(provider, model) {
      return store.get(keyOf(provider, model)) || {}
    },
    mark(provider, model, patch) {
      const key = keyOf(provider, model)
      const prev = store.get(key) || {}
      const next = { ...prev, ...patch }
      store.set(key, next)
      return next
    },
    clear() {
      store.clear()
    }
  })
}

export const defaultCapabilityQuirks = createCapabilityQuirkStore()

/**
 * 检测当前出站请求是否已启用渠道原生思考（未被剥离且未显式关闭），
 * 避免开启原生思考时再叠加 submit_story 工具内思考槽造成双倍思考。
 */
export function detectNativeThinkingEnabled(body, protocol) {
  if (!body || typeof body !== 'object') return false
  if (protocol === 'gemini-native') {
    const tc = body.generationConfig?.thinkingConfig
    if (!tc || typeof tc !== 'object') return false
    if (tc.thinkingBudget === 0 || tc.includeThoughts === false) return false
    const level = str(tc.thinkingLevel).trim().toUpperCase()
    if (level === 'NONE' || level === 'OFF') return false
    return tc.includeThoughts === true || (typeof tc.thinkingBudget === 'number' && tc.thinkingBudget !== 0) || level !== ''
  }
  if (protocol === 'anthropic-messages') {
    return Boolean(body.thinking && typeof body.thinking === 'object' && body.thinking.type !== 'disabled')
  }
  if (protocol === 'openai-completions' || protocol === 'openai-responses') {
    const effort = str(body.reasoning_effort).trim().toLowerCase()
    if (effort && effort !== 'none' && effort !== 'off') return true
    if (body.reasoning && typeof body.reasoning === 'object') {
      const nestedEffort = str(body.reasoning.effort).trim().toLowerCase()
      if (nestedEffort && nestedEffort !== 'none' && nestedEffort !== 'off') return true
      if (typeof body.reasoning.max_tokens === 'number' && body.reasoning.max_tokens > 0) return true
    }
    if (body.enable_thinking === true) return true
  }
  return false
}

/**
 * Transform a parsed outbound LLM request JSON object according to a Tavern tool protocol directive.
 */
export function enhanceToolProtocolPayload(body, { url = '', headers = undefined, directive = null, quirks = defaultCapabilityQuirks } = {}) {
  if (!directive || !body || typeof body !== 'object') {
    return { body, headers, changed: false, applied: {} }
  }
  const protocol = detectWireProtocol(body, url, headers)
  if (!protocol) return { body, headers, changed: false, applied: {} }

  const modelId = str(body.model || directive.model)
  const providerId = str(directive.provider)
  const quirk = quirks ? quirks.get(providerId, modelId) : {}
  const forceWanted = directive.forceToolChoice === true && !isAutoToolOnlyModel(modelId) && !quirk.noForcedToolChoice
  const allowed = Array.isArray(directive.allowedToolNames)
    ? directive.allowedToolNames.map(name => str(name).trim()).filter(Boolean)
    : []
  const signaturesByCallId = directive.signaturesByCallId && typeof directive.signaturesByCallId === 'object'
    ? directive.signaturesByCallId
    : {}

  // Copy-on-write shallow clone of top-level body: avoids multi-MB structuredClone of
  // conversation history/images on every LLM request while never mutating caller's body.
  const nextBody = { ...body }
  let toolsCloned = false
  const ensureMutableTools = () => {
    if (!toolsCloned && Array.isArray(nextBody.tools)) {
      nextBody.tools = structuredClone(nextBody.tools)
      toolsCloned = true
    }
  }
  let nextHeaders = headers
  let changed = false
  const applied = { protocol }

  // Determine whether Anthropic forced tool_choice strips native thinking and thus needs tool-level think slot.
  let anthropicThinkingStripped = false
  if (protocol === 'anthropic-messages' && forceWanted) {
    if (nextBody.thinking && nextBody.thinking.type !== 'disabled') {
      delete nextBody.thinking
      anthropicThinkingStripped = true
      changed = true
      applied.strippedAnthropicThinking = true
    }
    const strippedHeader = stripAnthropicInterleavedThinkingHeader(nextHeaders)
    if (strippedHeader.stripped) {
      nextHeaders = strippedHeader.headers
      changed = true
      applied.strippedAnthropicThinkingHeader = true
    }
  }

  const hasNativeThinking = detectNativeThinkingEnabled(nextBody, protocol)

  // Resolve per-tool schema overrides (e.g. promoting or omitting think slot on `submit_story`).
  const resolveSchemaSpec = typeof directive.resolveToolSchema === 'function'
    ? name => directive.resolveToolSchema(name, { protocol, modelId, providerId, anthropicThinkingStripped, hasNativeThinking, forceToolChoice: forceWanted })
    : name => directive.toolSchemas?.[name] || null

  if (protocol === 'gemini-native') {
    if (Array.isArray(nextBody.tools)) {
      for (let gIdx = 0; gIdx < nextBody.tools.length; gIdx++) {
        const group = nextBody.tools[gIdx]
        if (!Array.isArray(group?.functionDeclarations)) continue
        for (let dIdx = 0; dIdx < group.functionDeclarations.length; dIdx++) {
          const decl = group.functionDeclarations[dIdx]
          const spec = resolveSchemaSpec(decl?.name)
          if (!spec) continue
          if (decl.parametersJsonSchema || decl.parameters) {
            ensureMutableTools()
            const targetDecl = nextBody.tools[gIdx].functionDeclarations[dIdx]
            if (targetDecl.parametersJsonSchema) {
              targetDecl.parametersJsonSchema = applyToolSchemaOverride(targetDecl.parametersJsonSchema, spec, true)
              changed = true
            } else if (targetDecl.parameters) {
              targetDecl.parameters = applyToolSchemaOverride(targetDecl.parameters, spec, true)
              changed = true
            }
          }
        }
      }
    }
    if (forceWanted) {
      // Keep every field the adapter already put here. pi-ai sets
      // `streamFunctionCallArguments` beside the mode so Vertex streams the tool
      // arguments; replacing the object would silently fall back to one whole
      // argument object per call.
      const existingConfig = nextBody.toolConfig && typeof nextBody.toolConfig === 'object' ? nextBody.toolConfig : {}
      const existingCalling = existingConfig.functionCallingConfig && typeof existingConfig.functionCallingConfig === 'object'
        ? existingConfig.functionCallingConfig
        : {}
      nextBody.toolConfig = {
        ...existingConfig,
        functionCallingConfig: {
          ...existingCalling,
          mode: 'ANY',
          ...(allowed.length > 0 ? { allowedFunctionNames: allowed } : {})
        }
      }
      changed = true
      applied.forcedToolChoice = 'gemini-any'
    }
    if (directive.injectThoughtSignatures !== false && Array.isArray(nextBody.contents)) {
      let contentsCloned = false
      for (let cIdx = 0; cIdx < nextBody.contents.length; cIdx++) {
        const content = nextBody.contents[cIdx]
        if (content?.role !== 'model' || !Array.isArray(content.parts)) continue
        let firstFnIdx = -1, anySigned = false
        for (let pIdx = 0; pIdx < content.parts.length; pIdx++) {
          const part = content.parts[pIdx]
          if (part && typeof part === 'object' && part.functionCall) {
            if (firstFnIdx < 0) firstFnIdx = pIdx
            if (typeof part.thoughtSignature === 'string' && part.thoughtSignature.length > 0) { anySigned = true; break }
          }
        }
        if (firstFnIdx >= 0 && !anySigned) {
          if (!contentsCloned) { nextBody.contents = nextBody.contents.slice(); contentsCloned = true }
          const nextParts = content.parts.slice()
          const first = { ...nextParts[firstFnIdx] }
          const callId = str(first.functionCall?.id)
          const mapped = (callId && signaturesByCallId[callId]) || getCapturedThoughtSignature(callId)
          first.thoughtSignature = toGeminiNativeSignature(mapped)
          nextParts[firstFnIdx] = first
          nextBody.contents[cIdx] = { ...content, parts: nextParts }
          changed = true
          applied.injectedThoughtSignature = true
        }
      }
    }
    return { body: changed ? nextBody : body, headers: nextHeaders, changed, applied }
  }

  if (protocol === 'anthropic-messages') {
    if (Array.isArray(nextBody.tools)) {
      for (let tIdx = 0; tIdx < nextBody.tools.length; tIdx++) {
        const tool = nextBody.tools[tIdx]
        const spec = resolveSchemaSpec(tool?.name)
        if (!spec || !tool.input_schema) continue
        ensureMutableTools()
        nextBody.tools[tIdx].input_schema = applyToolSchemaOverride(nextBody.tools[tIdx].input_schema, spec, false)
        changed = true
      }
    }
    if (forceWanted && Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
      nextBody.tool_choice = allowed.length === 1
        ? { type: 'tool', name: allowed[0] }
        : { type: 'any' }
      changed = true
      applied.forcedToolChoice = allowed.length === 1 ? 'anthropic-tool' : 'anthropic-any'
    }
    return { body: changed ? nextBody : body, headers: nextHeaders, changed, applied }
  }

  if (protocol === 'openai-responses') {
    if (Array.isArray(nextBody.tools)) {
      for (let tIdx = 0; tIdx < nextBody.tools.length; tIdx++) {
        const tool = nextBody.tools[tIdx]
        const name = tool?.name || tool?.function?.name
        const spec = resolveSchemaSpec(name)
        if (!spec || !tool.parameters) continue
        ensureMutableTools()
        nextBody.tools[tIdx].parameters = applyToolSchemaOverride(nextBody.tools[tIdx].parameters, spec, false)
        changed = true
      }
    }
    if (forceWanted && Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
      nextBody.tool_choice = allowed.length === 1 && !quirk.noNamedToolChoice
        ? { type: 'function', name: allowed[0] }
        : 'required'
      changed = true
      applied.forcedToolChoice = typeof nextBody.tool_choice === 'object' ? 'responses-named' : 'responses-required'
    }
    return { body: changed ? nextBody : body, headers: nextHeaders, changed, applied }
  }

  // protocol === 'openai-completions'
  const geminiTarget = isGeminiModelId(modelId)
  if (Array.isArray(nextBody.tools)) {
    for (let tIdx = 0; tIdx < nextBody.tools.length; tIdx++) {
      const tool = nextBody.tools[tIdx]
      const fn = tool?.function
      if (!fn || typeof fn !== 'object') continue
      const spec = resolveSchemaSpec(fn.name)
      if (!spec || !fn.parameters) continue
      ensureMutableTools()
      const targetFn = nextBody.tools[tIdx].function
      const allowOrdering = geminiTarget && targetFn.strict !== true
      targetFn.parameters = applyToolSchemaOverride(targetFn.parameters, spec, allowOrdering)
      changed = true
    }
  }

  if (forceWanted && Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
    if (allowed.length === 1 && !quirk.noNamedToolChoice) {
      nextBody.tool_choice = { type: 'function', function: { name: allowed[0] } }
      applied.forcedToolChoice = 'openai-named'
    } else {
      nextBody.tool_choice = 'required'
      applied.forcedToolChoice = 'openai-required'
    }
    changed = true
  }

  if (directive.injectThoughtSignatures !== false && geminiTarget && !quirk.noExtraContent && Array.isArray(nextBody.messages)) {
    let messagesCloned = false
    for (let mIdx = 0; mIdx < nextBody.messages.length; mIdx++) {
      const msg = nextBody.messages[mIdx]
      if (msg?.role !== 'assistant' || !Array.isArray(msg.tool_calls) || msg.tool_calls.length === 0) continue
      const anySigned = msg.tool_calls.some(tc => {
        const google = tc?.extra_content?.google
        return Boolean(google && (google.thought_signature || google.thoughtSignature))
      })
      if (!anySigned) {
        if (!messagesCloned) { nextBody.messages = nextBody.messages.slice(); messagesCloned = true }
        const nextCalls = msg.tool_calls.slice()
        const first = { ...nextCalls[0] }
        const callId = str(first?.id)
        const mapped = (callId && signaturesByCallId[callId]) || getCapturedThoughtSignature(callId)
        const sig = toOpenAICompatSignature(mapped)
        first.extra_content = {
          ...(first.extra_content && typeof first.extra_content === 'object' ? first.extra_content : {}),
          google: {
            ...(first.extra_content?.google && typeof first.extra_content.google === 'object' ? first.extra_content.google : {}),
            thought_signature: sig
          }
        }
        nextCalls[0] = first
        nextBody.messages[mIdx] = { ...msg, tool_calls: nextCalls }
        changed = true
        applied.injectedExtraContent = true
      }
    }
  }

  return { body: changed ? nextBody : body, headers: nextHeaders, changed, applied }
}

function classifyHttp400Downgrade(errorText, applied) {
  const text = str(errorText)
  if (applied.injectedExtraContent && /extra_content|thought_signature|thoughtSignature|extra inputs|unknown field|unrecognized field/i.test(text)) {
    return { noExtraContent: true }
  }
  if (
    (applied.forcedToolChoice === 'openai-named' || applied.forcedToolChoice === 'responses-named') &&
    /tool_choice|function|named|not supported|invalid_request|invalid_value/i.test(text)
  ) {
    return { noNamedToolChoice: true }
  }
  if (
    applied.forcedToolChoice &&
    /tool_choice|toolConfig|functionCallingConfig|function_calling_config|allowedFunctionNames|allowed_function_names|thinking|auto/i.test(text)
  ) {
    return { noForcedToolChoice: true }
  }
  return null
}

function withSystemRole(body) {
  return {
    ...body,
    messages: body.messages.map(message => message?.role === 'developer' ? { ...message, role: 'system' } : message)
  }
}

async function rejectsDeveloperRole(response) {
  if (response.status !== 400) return false
  let errorText
  try {
    errorText = await response.clone().text()
  } catch {
    return false
  }
  if (
    /\b(?:unsupported|invalid|unknown|unrecognized)\s+(?:message\s+)?role\s*[:=]?\s*["'`\\]*developer\b/i.test(errorText) ||
    /(?:\brole\s*[:=]?\s*["'`\\]*developer["'`\\]*|\bdeveloper["'`\\]*\s+role)\s+(?:is\s+)?(?:not supported|not allowed|unsupported|invalid)\b/i.test(errorText) ||
    /\bdeveloper\b["'`\\]*\s+is not one of\s*\[[^\]]*\bsystem\b/i.test(errorText)
  ) return true
  const allowedRoles = /\bonly\s+(?:messages?\s+with\s+)?([^.!?\n]{1,100}?)\broles?\s+(?:are\s+)?(?:supported|allowed)\b/i.exec(errorText)?.[1] ??
    /\bInput tag 'developer' found using 'role' does not match any of the expected tags:\s*((?:'[\w-]+'\s*,\s*)*'[\w-]+')/i.exec(errorText)?.[1]
  return Boolean(allowedRoles && /\bsystem\b/i.test(allowedRoles) && /\buser\b/i.test(allowedRoles) &&
    /\bassistant\b/i.test(allowedRoles) && !/\bdeveloper\b/i.test(allowedRoles))
}

function inspectOpenAISseStreamForSignatures(response) {
  const contentType = getHeaderValue(response?.headers, 'content-type')
  if (!/text\/event-stream/i.test(contentType) || !response?.body || typeof response.body.tee !== 'function') {
    return response
  }
  let consumerStream
  let tapStream
  try {
    ;[consumerStream, tapStream] = response.body.tee()
  } catch {
    return response
  }

  ;(async () => {
    const reader = tapStream.getReader()
    const decoder = new TextDecoder()
    const idsByIndex = new Map()
    let pending = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        pending += decoder.decode(value, { stream: true })
        let cursor = 0
        let newlineIndex
        while ((newlineIndex = pending.indexOf('\n', cursor)) >= 0) {
          const line = pending.slice(cursor, newlineIndex).trim()
          cursor = newlineIndex + 1
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload || payload === '[DONE]' || !payload.includes('tool_calls')) continue
          try {
            const parsed = JSON.parse(payload)
            const toolCalls = parsed?.choices?.[0]?.delta?.tool_calls
            if (!Array.isArray(toolCalls)) continue
            for (const tc of toolCalls) {
              const idx = Number.isInteger(tc?.index) ? tc.index : 0
              if (typeof tc?.id === 'string' && tc.id !== '') idsByIndex.set(idx, tc.id)
              const sig = tc?.extra_content?.google?.thought_signature || tc?.extra_content?.google?.thoughtSignature
              const callId = (typeof tc?.id === 'string' && tc.id) || idsByIndex.get(idx)
              if (callId && typeof sig === 'string' && sig !== '') {
                rememberCapturedThoughtSignature(callId, sig)
              }
            }
          } catch {}
        }
        if (cursor > 0) pending = pending.slice(cursor)
      }
    } catch {} finally {
      try { reader.releaseLock() } catch {}
    }
  })()

  return new Response(consumerStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  })
}

export function runWithToolProtocolDirective(directive, fn) {
  return directiveStorage.run(directive || null, fn)
}

export function currentToolProtocolDirective() {
  return directiveStorage.getStore() || null
}

/**
 * Install a ref-counted AsyncLocalStorage-scoped global fetch wrapper.
 * Tool directives apply only within `runWithToolProtocolDirective`. Role
 * compatibility also covers Chat Completions calls made without a directive.
 */
export function installToolProtocolFetchPatch(target = globalThis, { quirks = defaultCapabilityQuirks } = {}) {
  if (!target || typeof target.fetch !== 'function') return () => {}
  let patch = fetchPatches.get(target)
  if (!patch) {
    const original = target.fetch
    const replacement = async function patchedToolProtocolFetch(input, init) {
      const directive = directiveStorage.getStore()
      if (!init || typeof init.body !== 'string') {
        return original.call(this, input, init)
      }
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : str(input?.url)
      const chatCompletions = /\/chat\/completions\/?$/i.test(url.split(/[?#]/, 1)[0])
      const mayUseDeveloperRole = chatCompletions && init.body.includes('"developer"')
      if (!directive && !mayUseDeveloperRole) return original.call(this, input, init)
      const method = str(init.method || (input && typeof input === 'object' ? input.method : 'GET')).toUpperCase()
      if (method !== 'POST') return original.call(this, input, init)

      let parsedBody
      try {
        parsedBody = JSON.parse(init.body)
      } catch {
        return original.call(this, input, init)
      }

      const hasDeveloperRole = mayUseDeveloperRole && Array.isArray(parsedBody?.messages) &&
        parsedBody.messages.some(message => message?.role === 'developer')
      const systemRoleEndpoint = /^https:\/\/(?:api-inference\.modelscope\.cn|api\.siliconflow\.(?:cn|com))(?::443)?\/v1\/chat\/completions\/?(?:[?#]|$)/i.test(url)
      let useSystemRole = hasDeveloperRole && systemRoleEndpoint
      const send = async (requestInit, body) => {
        if (!useSystemRole) {
          const response = await original.call(this, input, requestInit)
          if (!hasDeveloperRole || !(await rejectsDeveloperRole(response))) return response
          useSystemRole = true
          void response.body?.cancel().catch(() => {})
        }
        const systemRoleInit = { ...requestInit, body: JSON.stringify(withSystemRole(body)) }
        return original.call(this, input, systemRoleInit)
      }
      if (!directive) return send(init, parsedBody)

      let currentAttempt = enhanceToolProtocolPayload(parsedBody, {
        url,
        headers: init.headers,
        directive,
        quirks: patch.quirks
      })

      if (!currentAttempt.changed) {
        const res = await send(init, parsedBody)
        return isGeminiModelId(parsedBody?.model || directive.model) ? inspectOpenAISseStreamForSignatures(res) : res
      }

      const modelId = str(parsedBody?.model || directive.model)
      const providerId = str(directive.provider)

      for (let attempt = 0; attempt < 3; attempt++) {
        const nextInit = {
          ...init,
          headers: currentAttempt.headers,
          body: JSON.stringify(currentAttempt.body)
        }
        const response = await send(nextInit, currentAttempt.body)
        if (response.status !== 400 || !currentAttempt.changed || attempt === 2) {
          return isGeminiModelId(modelId) && currentAttempt.applied.protocol === 'openai-completions'
            ? inspectOpenAISseStreamForSignatures(response)
            : response
        }
        let errorText = ''
        try {
          errorText = await response.text()
        } catch {
          return response
        }
        const downgrade = classifyHttp400Downgrade(errorText, currentAttempt.applied)
        if (!downgrade) {
          return new Response(errorText, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          })
        }
        patch.quirks.mark(providerId, modelId, downgrade)
        currentAttempt = enhanceToolProtocolPayload(parsedBody, {
          url,
          headers: init.headers,
          directive,
          quirks: patch.quirks
        })
      }
      return original.call(this, input, init)
    }
    patch = { original, replacement, quirks, users: 0 }
    target.fetch = replacement
    fetchPatches.set(target, patch)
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

function raisedIdleTimeout(current, minTimeoutMs) {
  return typeof current === 'number' && Number.isFinite(current) && current < minTimeoutMs
    ? minTimeoutMs
    : current
}

function attachLlmAdapterPatches(adapter, minTimeoutMs) {
  if (!adapter || typeof adapter !== 'object') return () => {}
  const hasModelOf = typeof adapter.modelOf === 'function'
  const hasProfileOf = typeof adapter.profileOf === 'function'
  const hasGenerate = typeof adapter.generate === 'function'
  if (!hasModelOf && !hasProfileOf && !hasGenerate) return () => {}

  let state = llmAdapterPatches.get(adapter)
  if (!state) {
    state = {
      floors: new Set(),
      minTimeoutMs: 0,
      modelOf: null,
      profileOf: null,
      generate: null
    }
    if (hasModelOf) {
      const original = adapter.modelOf
      const replacement = function patchedChatCompletionsModelOf(...args) {
        const model = original.apply(this, args)
        if (model?.api !== 'openai-completions' || model.compat?.supportsDeveloperRole != null) return model
        // Keep pi-ai's detection on its known developer-role endpoints. OpenAI compatibility alone is insufficient.
        const origin = URL.parse(model.baseUrl)?.origin
        if (origin === 'https://api.openai.com' || origin === 'https://openrouter.ai') return model
        return { ...model, compat: { ...model.compat, supportsDeveloperRole: false } }
      }
      adapter.modelOf = replacement
      state.modelOf = { original, replacement }
    }
    if (hasProfileOf) {
      const original = adapter.profileOf
      const replacement = function patchedToolCallProfileOf(...args) {
        const profile = original.apply(this, args)
        const directive = directiveStorage.getStore()
        if (directive?.storyOutputToolCall === true && profile && typeof profile === 'object') {
          const nextTimeout = raisedIdleTimeout(profile.streamIdleTimeoutMs, state.minTimeoutMs)
          if (nextTimeout !== profile.streamIdleTimeoutMs) {
            return { ...profile, streamIdleTimeoutMs: nextTimeout }
          }
        }
        return profile
      }
      adapter.profileOf = replacement
      state.profileOf = { original, replacement }
    }
    if (hasGenerate) {
      const original = adapter.generate
      const replacement = function patchedToolCallGenerate(options, connection, ...rest) {
        const directive = directiveStorage.getStore()
        if (directive?.storyOutputToolCall === true && connection && typeof connection === 'object') {
          const nextTimeout = raisedIdleTimeout(connection.streamIdleTimeoutMs, state.minTimeoutMs)
          if (nextTimeout !== connection.streamIdleTimeoutMs) {
            return original.call(this, options, { ...connection, streamIdleTimeoutMs: nextTimeout }, ...rest)
          }
        }
        return original.call(this, options, connection, ...rest)
      }
      adapter.generate = replacement
      state.generate = { original, replacement }
    }
    llmAdapterPatches.set(adapter, state)
  }

  const token = { minTimeoutMs }
  state.floors.add(token)
  state.minTimeoutMs = Math.max(state.minTimeoutMs, minTimeoutMs)

  let active = true
  return () => {
    if (!active) return
    active = false
    state.floors.delete(token)
    if (state.floors.size > 0) {
      let maxFloor = 0
      for (const entry of state.floors) {
        if (entry.minTimeoutMs > maxFloor) maxFloor = entry.minTimeoutMs
      }
      state.minTimeoutMs = maxFloor
      return
    }
    if (state.modelOf && adapter.modelOf === state.modelOf.replacement) {
      adapter.modelOf = state.modelOf.original
    }
    if (state.profileOf && adapter.profileOf === state.profileOf.replacement) {
      adapter.profileOf = state.profileOf.original
    }
    if (state.generate && adapter.generate === state.generate.replacement) {
      adapter.generate = state.generate.original
    }
    llmAdapterPatches.delete(adapter)
  }
}

/**
 * 在 pi-ai 序列化前为 Chat Completions 渠道设置角色兼容默认值，
 * 并在「输出走工具调用」时为宿主 LLM 适配器提高流式静默超时下限。
 */
export function installLlmAdapterPatches(ctx, { minTimeoutMs = TOOL_CALL_STREAM_IDLE_TIMEOUT_MS } = {}) {
  const attached = new Map()
  let active = true

  function sync() {
    if (!active) return
    const adapters = ctx?.llm?.adapters
    if (!(adapters instanceof Map)) return
    for (const registration of adapters.values()) {
      const adapter = registration?.adapter
      if (!adapter || attached.has(adapter)) continue
      attached.set(adapter, attachLlmAdapterPatches(adapter, minTimeoutMs))
    }
  }

  sync()
  const off = typeof ctx?.on === 'function'
    ? ctx.on('llm/adapters-updated', sync, { global: true })
    : null

  return () => {
    if (!active) return
    active = false
    if (typeof off === 'function') off()
    for (const restore of attached.values()) restore()
    attached.clear()
  }
}
