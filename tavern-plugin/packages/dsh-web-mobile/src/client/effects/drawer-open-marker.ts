import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { installMobileEffect } from '../platform/breakpoints.ts'
import { getFrame } from '../platform/frame.ts'

// Drawer-open marker: `data-mobile-nav-drawer-open` on the body, mirroring the
// frame's own `data-sidebar-collapsed` state. The four P0 z-band gates used to
// be whole-tree `body:has([frame]:not([collapsed]))` selectors; on a long
// conversation (~11.8k nodes) that walk dominated the marker flip. A direct
// body attribute is a constant-time match with the same signal.
//
// Why a microtask observer and not the shared reconciler: the reconciler
// coalesces into a rAF, but the host reads styles synchronously in its layout
// effect. A rAF marker would land a frame late, leaving the z band wrong for a
// whole paint; a MutationObserver callback is a microtask — after the commit,
// before the next style/layout/paint.
//
// Scope is deliberately tiny: only the frame's `data-sidebar-collapsed`
// attribute on `documentElement` with `subtree: true`. No childList, no other
// attribute keys — this mirrors the one boolean that decides the marker and
// does not add a new performance landmine (cf. right-drawer-marker.ts, which
// needs childList because React sets attributes before inserting a panel).
const MARKER = 'data-mobile-nav-drawer-open'
const COLLAPSED = 'data-sidebar-collapsed'

export function installDrawerOpenMarker(ctx: ClientContext): void {
  installMobileEffect(ctx, 'dsh-web-mobile: drawer open marker', () => {
    const sync = (): void => {
      const frame = getFrame()
      if (frame === null) return
      const body = document.body
      if (body === undefined || body === null) return
      const open = !frame.hasAttribute(COLLAPSED)
      // Conditional writes: a same-value setAttribute still queues an attribute
      // record, which would re-enter this observer on every unrelated flip.
      if (open) {
        if (!body.hasAttribute(MARKER)) body.setAttribute(MARKER, '')
      } else if (body.hasAttribute(MARKER)) body.removeAttribute(MARKER)
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        // Only the current frame's collapsed flip matters. This also handles a
        // host frame replacement: stale records target the old node, and a
        // flip on the new node is a record against the re-resolved getFrame().
        if (record.target === getFrame()) {
          sync()
          return
        }
      }
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [COLLAPSED],
      subtree: true,
    })
    // Re-arm with an already-open drawer must not wait for the next flip.
    sync()
    return () => {
      observer.disconnect()
      document.body?.removeAttribute(MARKER)
    }
  })
}
