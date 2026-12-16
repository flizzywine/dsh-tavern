// Idle drawer prewarm (spec 2026-11-28-drawer-prewarm-design).
//
// The FIRST open of either drawer stalls the main thread for ~1–1.5s because the
// host mounts a large subtree on demand; every later open is smooth. Both sides
// RETAIN their tree after a close (measured on a real DSH page: the left list
// column is already in the DOM but grows and keeps the mount body once expanded;
// the right dock is absent entirely — 0 panes, 26 → 74 nodes — and keeps them
// after closing). So one invisible open→close during idle turns the first REAL
// open into a warm one.
//
// The two sides do not share a cause and are deliberately not assumed to: the
// left side is a first-expand layout/style cost on an existing tree, the right
// side is a genuine first mount. Each goes through its own host entry point and
// each is verified separately by frame sampling.
//
// This is a pure optimization — behaviourally identical to not having it. Every
// step is fail-open, and any user interaction abandons the rest and restores the
// closed state.
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { PHONE_DRAWER_QUERY, installMobileEffect } from '../platform/breakpoints.ts'
import { getFrame, getRightDrawer } from '../platform/frame.ts'

/** Idle budget before the first step: long enough that first paint and any boot
 * animation are done, short enough that an early opener still gets a warm tree.
 * Must exceed the host's own open transition (280ms) so a prewarm open that the
 * user interrupts is closable, not left half-animated. */
const IDLE_DELAY_MS = 1200

/** Upper bound on how long the host gets to mount the right dock after we ask.
 * A one-shot deadline, not a poll. */
const MOUNT_WAIT_MS = 1500

/** Input that means "the user is here": any of them abandons the prewarm. */
const USER_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const

function leftDrawerOpen(): boolean {
  const frame = getFrame()
  return frame !== null && !frame.hasAttribute('data-sidebar-collapsed')
}

function rightDrawerOpen(): boolean {
  return getRightDrawer()?.hasAttribute('data-sidebar-right-open') === true
}

/** A foreign modal owning the screen means "don't touch the layout". The drawer's
 * OWN dialog is excluded: in drawer mode the sidebar renders one inside its own
 * column, so a bare [aria-modal] probe reads true the whole time it is open. */
function foreignModalOpen(): boolean {
  const modals = document.querySelectorAll('[aria-modal="true"]')
  if (modals.length === 0) return false
  const drawer = getFrame()?.querySelector('[class*="_sidebarCol"]') ?? null
  for (const modal of modals) if (drawer === null || !drawer.contains(modal)) return true
  return false
}

/**
 * @param filesToggle - the host right-sidebar toggle, injected by the
 *   composition root. It is a TOGGLE, not an opener: calling it once while the
 *   dock is closed mounts it, calling it again closes it. This is the same
 *   function the swipe layer receives (components/open-files-panel.ts resolves
 *   the host's own expand/collapse control and clicks it), so the prewarm drives
 *   the real host entry point rather than a plugin imitation.
 */
export function installDrawerPrewarm(ctx: ClientContext, filesToggle: () => boolean): void {
  installMobileEffect(ctx, 'dsh-web-mobile: drawer prewarm', () => {
    // At most one prewarm per armed instance. The flag lives in this closure, so
    // a breakpoint flip away and back arms a fresh instance — the host's retained
    // tree makes that second pass a no-op.
    let done = false
    let idleTimer: number | undefined
    let mountTimer: number | undefined
    const disposers: Array<() => void> = []

    const clearTimers = (): void => {
      if (idleTimer !== undefined) window.clearTimeout(idleTimer)
      if (mountTimer !== undefined) window.clearTimeout(mountTimer)
      idleTimer = undefined
      mountTimer = undefined
    }

    const detach = (): void => {
      for (const off of disposers.splice(0)) off()
    }

    /** Suppress the prewarm's own paint. The open/close really does run, so the
     * drawer would otherwise slide in and out in front of the user — the spec's
     * "must be invisible" requirement. The marker makes layout.css.ts drop the
     * transition and both box transforms for the duration, and because the host
     * still commits the same state the mount work is unchanged.
     * Set in run(), NOT at install time: the idle wait is 1.2s and cloaking the
     * whole window would silently disable the drawer's animation for any real
     * open that happens during it. Cleared on every exit path. */
    const uncloak = (): void => {
      delete document.documentElement.dataset.mobileDrawerPrewarm
    }

    /** Give up and restore a clean closed state. Best-effort by design: fighting
     * the user is worse than leaving a warm tree. */
    const abandon = (): void => {
      if (done) return
      done = true
      clearTimers()
      detach()
      if (leftDrawerOpen()) ctx.layout.toggleSidebar()
      if (rightDrawerOpen()) filesToggle()
      uncloak()
    }

    for (const type of USER_EVENTS) {
      const handler = (): void => abandon()
      window.addEventListener(type, handler, { capture: true, passive: true })
      disposers.push(() => window.removeEventListener(type, handler, true))
    }

    /** Left: the same entry point a real open uses, then the same close. Two
     * frames between them — the host commits the open asynchronously, and closing
     * in the same task would cancel the very mount being paid for. */
    const prewarmLeft = (): void => {
      ctx.layout.toggleSidebar()
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (done) return
          if (leftDrawerOpen()) ctx.layout.toggleSidebar()
          prewarmRight()
        })
      })
    }

    /** Right: the dock is absent until asked for, so wait for its marker instead
     * of guessing a delay. An entry that never becomes usable (hero / empty
     * session phases may not render it) means skip — not an error. */
    const prewarmRight = (): void => {
      if (done || !filesToggle()) {
        done = true
        detach()
        uncloak()
        return
      }
      const settle = (): void => {
        mountTimer = undefined
        if (done) return
        if (rightDrawerOpen()) filesToggle()
        done = true
        detach()
        uncloak()
      }
      const observer = new MutationObserver(() => {
        if (!rightDrawerOpen()) return
        observer.disconnect()
        // Close on the next task: the open commit is what we wanted; closing
        // before it lands would unmount the tree we just mounted.
        mountTimer = window.setTimeout(settle, 0)
      })
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-sidebar-right-open'] })
      disposers.push(() => observer.disconnect())
      mountTimer = window.setTimeout(settle, MOUNT_WAIT_MS)
    }

    const run = (): void => {
      idleTimer = undefined
      if (done) return
      // Re-check the live conditions at the moment of truth, not at arm time: the
      // user may have opened a panel or a sheet during the idle wait.
      if (!window.matchMedia(PHONE_DRAWER_QUERY).matches || foreignModalOpen() || leftDrawerOpen() || rightDrawerOpen()) {
        done = true
        detach()
        uncloak()
        return
      }
      document.documentElement.dataset.mobileDrawerPrewarm = ''
      prewarmLeft()
    }

    idleTimer = window.setTimeout(run, IDLE_DELAY_MS)

    return () => {
      done = true
      clearTimers()
      detach()
      uncloak()
    }
  }, PHONE_DRAWER_QUERY)
}
