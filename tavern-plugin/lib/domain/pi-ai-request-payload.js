// Controlled lightweight patch for @deepseek-ai/dsh-llm-pi-ai:
// Adds a single `llm-pi-ai/request-payload` waterfall hook in PiAiAdapter.streamWithSnapshot()
// and passes it through to pi-ai's native `options.onPayload` without modifying pi-ai itself.

export const PI_AI_REQUEST_PAYLOAD_MARKER = '/* dsh-tavern:pi-ai-request-payload */'
export const PI_AI_REQUEST_PAYLOAD_ACTIVE_SYMBOL = Symbol.for('dsh-tavern.pi-ai-request-payload-patch')

/** Whether the runtime adapter loaded in this process has the `request-payload` patch active. */
export function isPiAiRequestPayloadPatchActive() {
  return globalThis[PI_AI_REQUEST_PAYLOAD_ACTIVE_SYMBOL] === true
}

function replaceOnce(text, from, to) {
  const first = text.indexOf(from)
  if (first < 0 || text.indexOf(from, first + from.length) >= 0) return null
  return text.slice(0, first) + to + text.slice(first + from.length)
}

/**
 * Patch `@deepseek-ai/dsh-llm-pi-ai/lib/index.js` source to expose `llm-pi-ai/request-payload`
 * via `options.onPayload`. Returns `{ status: 'applied' | 'patched' | 'unmatched', text }`.
 */
export function patchPiAiRequestPayloadSource(source) {
  const original = String(source)
  if (original.includes(PI_AI_REQUEST_PAYLOAD_MARKER)) {
    return { status: 'patched', text: original }
  }
  const prepareFrom = 'prepareHeaders: (request, headers) => ctx.waterfall("llm-pi-ai/request-headers", request, headers, () => headers),'
  const prepareTo = [
    prepareFrom,
    `\t\tpreparePayload: (globalThis[Symbol.for("dsh-tavern.pi-ai-request-payload-patch")] = true, (request, params) => ctx.waterfall("llm-pi-ai/request-payload", request, params, () => params)),`,
  ].join('\n')

  const streamFrom = 'headers: requestHeaders(profile.headers, options, model.baseUrl, this.config.prepareHeaders)'
  const streamTo = [
    `${streamFrom},`,
    `\t\t\t\t\t${PI_AI_REQUEST_PAYLOAD_MARKER}`,
    `\t\t\t\t\t...this.config.preparePayload === void 0 ? {} : { onPayload: (params) => this.config.preparePayload(Object.freeze({ provider: options.provider, model: options.model, baseURL: model.baseUrl, ...options.sessionId === void 0 ? {} : { sessionId: options.sessionId }, ...options.purpose === void 0 ? {} : { purpose: options.purpose } }), params) }`,
  ].join('\n')

  let patched = replaceOnce(original, prepareFrom, prepareTo)
  if (patched === null) return { status: 'unmatched', text: original }
  patched = replaceOnce(patched, streamFrom, streamTo)
  if (patched === null) return { status: 'unmatched', text: original }
  return { status: 'applied', text: patched }
}
