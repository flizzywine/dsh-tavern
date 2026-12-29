import { PHONE_DRAWER_FRACTION, PHONE_DRAWER_QUERY } from '../platform/breakpoints.ts'
import { getDrawer, getRightDrawer } from '../platform/frame.ts'

/** Only the moving boxes receive pointer-rate styles. Progress on the frame
 * would invalidate inherited style across the entire conversation tree. */
const CLOSING = 'data-mobile-drawer-closing'
const DURATION = '--mobile-drawer-duration'
const DOCKED = '[data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]'

export function drawerProgress(width: number, dx: number, start: number, side: 1 | -1): number {
  const value = start + dx / width
  return side === 1 ? Math.max(0, Math.min(1, value)) : Math.min(0, Math.max(-1, value)) + 0
}

export function beginPhoneDrawerFollow(frame: HTMLElement, side: 1 | -1, rtl: boolean) {
  const center = side === 1 ? frame.querySelector<HTMLElement>(':scope > [class*="_centerCol"]') : null
  const left = side === 1 ? getDrawer() : null
  const right = side === -1 ? getRightDrawer() : null
  const panes = left ? [left] : Array.from(right?.querySelectorAll<HTMLElement>(DOCKED) ?? [])
  const direction = rtl ? -1 : 1
  const width = 100 * PHONE_DRAWER_FRACTION
  frame.style.setProperty(DURATION, '0s')
  frame.dataset.mobileDrawerDrag = ''
  return {
    frame,
    move(progress: number): void {
      if (center !== null) {
        // 8c317ed: radius is a CSS state SNAP (drag=0, open=20px). An animated
        // radius cannot be composited and repaints the whole conversation card
        // every frame, so do NOT write it inline here — transform only.
        // 2026-12: the scaleY arm is gone for the same reason. A changing scale
        // makes the compositor re-rasterize the whole subtree each frame; the
        // translation alone stays on the compositor and keeps the text sharp.
        center.style.transform = `translateX(${direction * width * progress}vw)`
      }
      const offset = side === 1 ? `${direction * (progress - 1) * 100}%` : `${direction * (1 + progress) * 100}%`
      for (const pane of panes) pane.style.setProperty('transform', `translateX(${offset})`, 'important')
    },
    release(): void {
      void frame.getBoundingClientRect()
      frame.style.removeProperty(DURATION)
      delete frame.dataset.mobileDrawerDrag
      center?.style.removeProperty('transform')
      for (const pane of panes) pane.style.removeProperty('transform')
    },
  }
}

export function holdPhoneDrawerClosed(frame: HTMLElement): void {
  if (window.matchMedia(PHONE_DRAWER_QUERY).matches) frame.setAttribute(CLOSING, '')
}

/** The host layout store can commit React after toggleSidebar returns. Keep
 * the final pose until its DOM marker changes, or release if the flip fails. */
export function finishPhoneDrawerClose(frame: HTMLElement, release: () => void): (() => void) | undefined {
  const done = (): void => {
    frame.removeAttribute(CLOSING)
    release()
  }
  if (frame.hasAttribute('data-sidebar-collapsed') || !frame.hasAttribute(CLOSING)) {
    done()
    return
  }
  const finish = (): void => {
    observer.disconnect()
    window.clearTimeout(timeout)
    done()
  }
  const observer = new MutationObserver(() => {
    if (frame.hasAttribute('data-sidebar-collapsed')) finish()
  })
  observer.observe(frame, { attributes: true, attributeFilter: ['data-sidebar-collapsed'] })
  const timeout = window.setTimeout(finish, 1000)
  return finish
}
