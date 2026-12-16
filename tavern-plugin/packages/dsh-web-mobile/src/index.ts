/**
 * dsh-web-mobile, node half.
 * Installs transparent gzip/brotli compression for large JSON responses
 * (long-session history can be megabytes on mobile).
 */
import { installResponseCompression } from './compress.ts'

export interface HostContext {
  effect(install: () => unknown, label?: string): unknown
}

export const name = 'dsh-web-mobile'

export function apply(ctx: HostContext): void {
  ctx.effect(() => installResponseCompression(), 'dsh-web-mobile: response compression')
}
