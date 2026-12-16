// Right drawer local marker: `data-mobile-nav-right-open` on the frame.
//
// The phone push poses keyed on whole-tree relational selectors —
// `frame:has([data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]…)`
// for the centre/sidebar/hit poses, and `body:has(…)` over the same panel for
// the z band. Measured on a real long session (~11.8k nodes in the centre
// column): disabling just those groups took a marker flip from ~200-350ms to
// ~7-23ms. They also implement real behaviour (the centre really does push
// aside), so the fix is not to drop them — it is to carry the SAME signal on a
// local marker the CSS can match in constant time.
//
// Why a microtask observer and not the shared reconciler: the shared reconciler
// coalesces into a rAF, and the host commits the fullscreen panel then reads
// getAnimations({subtree:true}) in a layout effect to decide when to sync its
// own presentation (dsh-client-ui-sidebar-right SidebarRight.tsx). Deferring the
// marker to a rAF would let the dock pose — which still keys on the host's own
// attribute, see layout.css.ts — and the derived centre/sidebar poses land on
// different frames. A MutationObserver callback is a microtask: it runs after
// the commit and before the next style/layout/paint.
//
// Scope: attributes plus panel-shaped childList records. No bare childList —
// the right column hosts live conversations, so an unfiltered subtree observer
// would wake on every streamed token for a signal that only flips when a panel
// opens or closes. The childList half is not optional though: React sets a new
// panel's attributes BEFORE inserting it, so an attribute-only observer misses
// the first-ever mount of an already-open panel. Only records whose added or
// removed subtree contains a `[data-sidebar-right-panel]` re-sync.
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { installMobileEffect } from '../platform/breakpoints.ts'
import { getFrame } from '../platform/frame.ts'

/** The exact predicate the frame-level pose rules used before the marker
 *  existed. `[hidden] *` covers an ancestor-hidden panel too, so the marker
 *  means "a fullscreen right panel is really on screen" — not merely "some
 *  session still carries the open attribute". */
const VISIBLE_PANEL = '[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]:not([hidden], [hidden] *)'
/** Cheaper pre-filter for childList records: does this added/removed subtree
 *  contain a panel at all? */
const PANEL = '[data-sidebar-right-panel]'
/** The host's own right column container (AppFrame `data-rightbar-col`). The
 *  hidden session wrappers live inside it, so scoping the lookup here keeps the
 *  per-flip search off the conversation subtree. */
const RIGHT_COLUMN = '[data-rightbar-col]'
const MARKER = 'data-mobile-nav-right-open'
/** Attributes that can change the answer. `data-sidebar-right-opening` is
 *  deliberately absent: it marks the entry transition, not the state. */
const STATE_ATTRIBUTES = ['data-sidebar-right-open', 'data-sidebar-right-panel', 'hidden']

export function installRightDrawerMarker(ctx: ClientContext): void {
  installMobileEffect(ctx, 'dsh-web-mobile: right drawer marker', () => {
    const sync = (): void => {
      const frame = getFrame()
      if (frame === null) return
      const root = document.querySelector(RIGHT_COLUMN) ?? document
      const open = root.querySelector(VISIBLE_PANEL) !== null
      // Conditional writes: ensure() runs on unrelated mutation bursts too, and
      // a same-value setAttribute would still queue an attribute record.
      if (open) {
        if (!frame.hasAttribute(MARKER)) frame.setAttribute(MARKER, '')
      } else if (frame.hasAttribute(MARKER)) frame.removeAttribute(MARKER)
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          sync()
          return
        }
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node instanceof Element && (node.matches(PANEL) || node.querySelector(PANEL) !== null)) {
            sync()
            return
          }
        }
      }
    })
    observer.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: STATE_ATTRIBUTES,
    })
    // Re-arming (breakpoint flip, plugin reload) must not wait for the next
    // unrelated mutation: a panel already open keeps its pushed pose.
    sync()
    return () => {
      observer.disconnect()
      getFrame()?.removeAttribute(MARKER)
    }
  })
}
