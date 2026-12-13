import {
  applyNanoGptHeaderFallback,
  applyProviderRoutingToPayload,
  buildRoutingPayloadProvider,
} from '../domain/provider-routing.js'
import { isPiAiRequestPayloadPatchActive } from '../domain/pi-ai-request-payload.js'

/**
 * Register model-level upstream provider routing hooks on `llm-pi-ai`:
 * - `llm-pi-ai/request-payload`: injects `routing` (OpenUncensored) or `provider` (NanoGPT / OpenRouter).
 * - `llm-pi-ai/request-headers`: fallback for NanoGPT when the payload patch is inactive and 1 provider is selected.
 */
export function registerProviderRoutingHooks(ctx, {
  getRouting,
  isPayloadPatchActive = isPiAiRequestPayloadPatchActive,
}) {
  ctx.on('llm-pi-ai/request-payload', (request, _params, next) => {
    const current = next()
    const routing = getRouting(request?.provider, request?.model)
    if (!routing) return current
    if (/^https:\/\/api\.openuncensored\.com(?:\/|$)/i.test(request.baseURL)) {
      // Model pins supersede the old service-wide routing, not unrelated request fields.
      return { ...current, routing: { ...current.routing, ...buildRoutingPayloadProvider(routing) } }
    }
    return applyProviderRoutingToPayload(current, routing)
  }, { global: true })

  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    const current = next()
    if (isPayloadPatchActive()) return current
    const routing = getRouting(request?.provider, request?.model)
    if (routing) applyNanoGptHeaderFallback(current, routing, request?.baseURL)
    return current
  }, { global: true })
}
