import { injectOpencodeSessionHeader } from '../domain/opencode-session.js'

/**
 * Register the opencode.ai session header on pi-ai's per-request header waterfall.
 * DSH stamps the calling Agent Session id (`request.sessionId`) on loop-built model
 * calls, so foreground, background and one-shot sessions each carry their own id.
 */
export function registerOpencodeSessionHook(ctx) {
  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    const current = next()
    injectOpencodeSessionHeader(current, request?.baseURL, request?.sessionId)
    return current
  }, { global: true })
}
