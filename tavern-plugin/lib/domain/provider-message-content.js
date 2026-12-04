const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

export function sanitizeSurrogates(value) {
  if (typeof value !== 'string' || value.isWellFormed()) return value
  return value.replace(LONE_SURROGATE, '')
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function sanitizeNestedStrings(value, seen) {
  if (typeof value === 'string') return sanitizeSurrogates(value)
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  if (Array.isArray(value)) {
    seen.add(value)
    let copy = null
    for (let i = 0; i < value.length; i++) {
      const next = sanitizeNestedStrings(value[i], seen)
      if (next !== value[i]) {
        if (copy === null) copy = value.slice()
        copy[i] = next
      }
    }
    seen.delete(value)
    return copy ?? value
  }
  if (!isPlainObject(value)) return value
  seen.add(value)
  let copy = null
  for (const key of Object.keys(value)) {
    const next = sanitizeNestedStrings(value[key], seen)
    if (next !== value[key]) {
      if (copy === null) copy = { ...value }
      copy[key] = next
    }
  }
  seen.delete(value)
  return copy ?? value
}

export function sanitizeProviderSurrogates(request) {
  if (!request || typeof request !== 'object') return request
  const seen = new Set()
  const system = sanitizeNestedStrings(request.system, seen)
  const messages = sanitizeNestedStrings(request.messages, seen)
  const tools = sanitizeNestedStrings(request.tools, seen)
  if (system === request.system && messages === request.messages && tools === request.tools) return request
  const projected = { ...request }
  if (system !== request.system) projected.system = system
  if (messages !== request.messages) projected.messages = messages
  if (tools !== request.tools) projected.tools = tools
  return projected
}

// Internal surface markers and blank text carry no prompt content. Tool results
// keep their own protocol semantics, including results with an empty payload.
export function hasProviderContent(message) {
  if (!['system', 'user', 'assistant'].includes(message?.role) || !Array.isArray(message.content)) return true
  return message.content.some(block => block && (block.type !== 'text' || /\S/.test(String(block.text ?? ''))))
}

export function omitEmptyProviderContent(request) {
  const { messages, system } = request
  const blankMessages = Array.isArray(messages) && messages.some(message => !hasProviderContent(message))
  const blankSystem = typeof system === 'string' && !system.trim()
  if (!blankMessages && !blankSystem) return request
  const projected = { ...request }
  if (blankMessages) projected.messages = messages.filter(hasProviderContent)
  if (blankSystem) delete projected.system
  return projected
}
