import type { ReconcilerTask } from '../core/reconciler-core.ts'
import {
  clampTranslation,
  dismissOpacity,
  dismissProgress,
  dismissScale,
  doubleTapTarget,
  identityZoom,
  MIN_SCALE,
  pinchFactor,
  shouldDismissDrag,
  stepInertia,
  zoomAround,
} from '../core/image-zoom-core.ts'
import type { Point, ZoomState } from '../core/image-zoom-core.ts'
import { createFrameClock } from '../core/raf-scheduler.ts'
import { isReducedMotion } from '../platform/motion.ts'

/**
 * Image lightbox zoom (dsh-client-ui-primitives ImageLightbox).
 *
 * Background: the host lightbox (a body-portal div[role=dialog][aria-modal]
 * whose stage holds an img + a close button) ships no zoom at all, while the
 * page-level touch-action in layout.css.ts grants pinch-zoom to the document.
 * So a two-finger gesture over the image used to zoom the whole WebView. This
 * effect gives the IMAGE its own transform and keeps the browser gesture out
 * of the lightbox layer:
 *  - the dialog root carries data-mobile-nav="image-lightbox" while open;
 *  - only the img gets translate3d(x,y,0) scale(s) (never zoom:, never the
 *    standalone scale property), with transform-origin 50% 50%;
 *  - pointer events, gesturestart and touchmove are attached to the dialog
 *    root ONLY. Never document: cdp-zoom-probe A5 dispatches gesturestart on
 *    document and the #45 contract requires it not to be prevented; a
 *    document-level listener here would turn that probe red and kill page
 *    pinch on every other surface.
 * The math lives in core/image-zoom-core.ts (DOM-free, unit-tested); this
 * module owns listeners and the transform string only.
 *
 * Lifecycle: a ReconcilerTask (scopes ['*']) so the full-tree observer wakes
 * it when the portal mounts/unmounts and when the mobile breakpoint
 * deactivates. Everything it creates lives in this factory closure, so the
 * dispose() path strips every listener, attribute and inline style with no
 * module-level state left behind. A host generation that changes the portal
 * shape simply stops being detected (lazy deactivation) instead of throwing.
 */
export function createImageLightboxZoomTask(): ReconcilerTask {
  let root: HTMLElement | null = null
  let image: HTMLImageElement | null = null
  let zoom: ZoomState = identityZoom()
  const pointers = new Map<number, Point>()
  let pan: {
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
    startedOnImage: boolean
  } | null = null
  let pinch: {
    startSpan: Point
    startMid: Point
    startZoom: ZoomState
    anchor: Point
  } | null = null
  let lastTap: { at: number; x: number; y: number } | null = null
  let transitionTimer = 0
  let dismissTimer = 0
  let inertiaFrame = 0
  const inertiaClock = createFrameClock()
  let inertiaVx = 0
  let inertiaVy = 0
  let samples: Array<{ t: number; x: number; y: number }> = []
  let dismissDrag: {
    pointerId: number
    dx: number
    dy: number
    crossed: boolean
  } | null = null

  const SAMPLES_WINDOW_MS = 60
  const ZOOM_EASE = 'transform 220ms cubic-bezier(.32, .72, 0, 1)'

  const triggerHaptic = (kind: string): void => {
    try {
      (window as Window & { DshTavernNative?: { haptic?: (k: string) => void } }).DshTavernNative?.haptic?.(kind)
    } catch {
      // 忽略桥接异常
    }
  }

  const pushSample = (t: number, x: number, y: number): void => {
    samples.push({ t, x, y })
    const cutoff = t - SAMPLES_WINDOW_MS
    while (samples.length > 2 && samples[0]!.t < cutoff) samples.shift()
  }

  const sampleVelocity = (now: number): Point => {
    if (samples.length < 2) return { x: 0, y: 0 }
    const cutoff = now - SAMPLES_WINDOW_MS
    let first = samples[0]!
    for (let i = 0; i < samples.length; i += 1) {
      if (samples[i]!.t >= cutoff) {
        first = samples[i]!
        break
      }
    }
    const last = samples[samples.length - 1]!
    const dt = last.t - first.t
    if (dt <= 0) return { x: 0, y: 0 }
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt }
  }

  const clearTransition = (): void => {
    if (transitionTimer !== 0) {
      window.clearTimeout(transitionTimer)
      transitionTimer = 0
    }
    if (image !== null) {
      image.removeEventListener('transitionend', onTransitionEnd)
      image.style.transition = ''
    }
    if (root !== null) root.style.transition = ''
  }

  const clearDismissTimer = (): void => {
    if (dismissTimer !== 0) {
      window.clearTimeout(dismissTimer)
      dismissTimer = 0
    }
  }

  const stopInertia = (): void => {
    if (inertiaFrame !== 0) {
      cancelAnimationFrame(inertiaFrame)
      inertiaFrame = 0
    }
    inertiaClock.reset()
    inertiaVx = 0
    inertiaVy = 0
  }

  const onTransitionEnd = (event: TransitionEvent): void => {
    if (event.target === image && event.propertyName === 'transform') clearTransition()
  }

  const animateTransformOnce = (durationMs: number, easing: string): void => {
    if (image === null) return
    clearTransition()
    image.style.transition = `transform ${durationMs}ms ${easing}`
    image.addEventListener('transitionend', onTransitionEnd)
    transitionTimer = window.setTimeout(clearTransition, durationMs + 40)
  }

  const requestClose = (): void => {
    if (root === null) return
    const closeBtn = root.querySelector<HTMLButtonElement>('button[aria-label], button')
    if (closeBtn !== null) {
      closeBtn.click()
      return
    }
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }

  const runInertiaStep = (now: number): void => {
    inertiaFrame = 0
    if (image === null || zoom.scale <= MIN_SCALE) return
    const { dt } = inertiaClock.step(now)
    const step = stepInertia(zoom, inertiaVx, inertiaVy, dt > 0 ? dt : 16, viewport())
    zoom = step.state
    inertiaVx = step.vx
    inertiaVy = step.vy
    paint()
    if (!step.done) inertiaFrame = requestAnimationFrame(runInertiaStep)
  }

  const startInertia = (vx: number, vy: number): void => {
    stopInertia()
    if (isReducedMotion() || zoom.scale <= MIN_SCALE || Math.hypot(vx, vy) <= 0.12) return
    inertiaVx = vx
    inertiaVy = vy
    inertiaClock.step(performance.now())
    inertiaFrame = requestAnimationFrame(runInertiaStep)
  }

  const viewport = (): { width: number; height: number } => ({
    width: window.innerWidth,
    height: window.innerHeight,
  })

  /** The portal root this effect recognises: a body child dialog whose stage
   *  holds the preview image as a direct child. Settings and other modals are
   *  direct body children too, hence the img shape test rather than "first". */
  const findLightbox = (): { root: HTMLElement; image: HTMLImageElement } | null => {
    for (const candidate of document.body.querySelectorAll(':scope > [role="dialog"][aria-modal="true"]')) {
      if (!(candidate instanceof HTMLElement)) continue
      const found = candidate.querySelector(':scope > :first-child > img')
      if (found instanceof HTMLImageElement) return { root: candidate, image: found }
    }
    return null
  }

  const clearImage = (): void => {
    if (image === null) return
    image.removeEventListener('transitionend', onTransitionEnd)
    image.style.transform = ''
    image.style.transformOrigin = ''
    image.style.transition = ''
    image.style.willChange = ''
    image = null
  }

  const detach = (): void => {
    stopInertia()
    clearTransition()
    clearDismissTimer()
    if (root !== null) {
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerup', onPointerUp)
      root.removeEventListener('pointercancel', onPointerCancel)
      root.removeEventListener('gesturestart', onGestureStart)
      root.removeEventListener('touchmove', onTouchMove)
      root.style.opacity = ''
      root.style.transition = ''
      if (root.getAttribute('data-mobile-nav') === 'image-lightbox') {
        root.removeAttribute('data-mobile-nav')
      }
    }
    clearImage()
    pointers.clear()
    samples = []
    dismissDrag = null
    pan = null
    pinch = null
    lastTap = null
    zoom = identityZoom()
    root = null
  }

  /** untransformed image centre in viewport coordinates (the transform's
   *  scale is about the centre, so only the translate has to be undone). */
  const baseCentre = (): Point => {
    if (image === null) return { x: 0, y: 0 }
    const rect = image.getBoundingClientRect()
    return { x: rect.left + rect.width / 2 - zoom.x, y: rect.top + rect.height / 2 - zoom.y }
  }

  const paint = (): void => {
    if (image === null) return
    image.style.transform = 'translate3d(' + zoom.x + 'px, ' + zoom.y + 'px, 0) scale(' + zoom.scale + ')'
  }

  const startPinch = (): void => {
    const points = [...pointers.values()]
    const first = points[0]
    const second = points[1]
    if (first === undefined || second === undefined) return
    const startMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
    const centre = baseCentre()
    pinch = {
      startSpan: { x: second.x - first.x, y: second.y - first.y },
      startMid,
      startZoom: { ...zoom },
      anchor: { x: startMid.x - centre.x, y: startMid.y - centre.y },
    }
    pan = null
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') return
    stopInertia()
    clearTransition()
    clearDismissTimer()
    if (root !== null && dismissDrag === null) root.style.opacity = ''
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size >= 2) {
      dismissDrag = null
      if (root !== null) root.style.opacity = ''
      startPinch()
      return
    }
    samples = [{ t: event.timeStamp, x: event.clientX, y: event.clientY }]
    dismissDrag = null
    pan = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: zoom.x,
      originY: zoom.y,
      moved: false,
      startedOnImage: event.target === image,
    }
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!pointers.has(event.pointerId)) return
    const point = { x: event.clientX, y: event.clientY }
    pointers.set(event.pointerId, point)
    if (pointers.size >= 2) {
      if (pinch === null) {
        dismissDrag = null
        if (root !== null) root.style.opacity = ''
        startPinch()
        return
      }
      const points = [...pointers.values()]
      const first = points[0]
      const second = points[1]
      if (first === undefined || second === undefined) return
      const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
      const factor = pinchFactor(pinch.startSpan, { x: second.x - first.x, y: second.y - first.y })
      const scaled = zoomAround(pinch.startZoom, factor, pinch.anchor)
      zoom = clampTranslation(
        {
          scale: scaled.scale,
          x: scaled.x + (mid.x - pinch.startMid.x),
          y: scaled.y + (mid.y - pinch.startMid.y),
        },
        viewport(),
      )
      paint()
      return
    }
    if (pan === null || pan.pointerId !== event.pointerId || !pan.startedOnImage) return
    const dx = point.x - pan.startX
    const dy = point.y - pan.startY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) pan.moved = true
    pushSample(event.timeStamp, point.x, point.y)
    if (zoom.scale <= MIN_SCALE) {
      if (dismissDrag === null && Math.hypot(dx, dy) > 8 && dy > 0 && dy > Math.abs(dx) * 1.2) {
        dismissDrag = { pointerId: event.pointerId, dx, dy, crossed: false }
      }
      if (dismissDrag !== null && dismissDrag.pointerId === event.pointerId && image !== null && root !== null) {
        dismissDrag.dx = dx
        dismissDrag.dy = dy
        const vh = viewport().height
        const p = dismissProgress(dy, vh)
        image.style.transform = `translate3d(${dx * 0.35}px, ${dy}px, 0) scale(${dismissScale(p)})`
        root.style.opacity = String(dismissOpacity(p))
        const vel = sampleVelocity(event.timeStamp)
        if (!dismissDrag.crossed && shouldDismissDrag(dy, vel.y, vh)) {
          dismissDrag.crossed = true
          triggerHaptic('threshold')
        }
      }
      return
    }
    zoom = clampTranslation({ scale: zoom.scale, x: pan.originX + dx, y: pan.originY + dy }, viewport())
    paint()
  }

  const onPointerUp = (event: PointerEvent): void => {
    if (!pointers.delete(event.pointerId)) return
    if (pointers.size >= 2) {
      startPinch()
      return
    }
    if (pointers.size === 1) {
      // One finger lifted first: the remaining finger keeps panning from the
      // current zoom instead of jumping back to its pre-pinch origin.
      const remaining = [...pointers.entries()][0]
      pinch = null
      pan = null
      dismissDrag = null
      if (remaining !== undefined) {
        const [id, point] = remaining
        pan = {
          pointerId: id,
          startX: point.x,
          startY: point.y,
          originX: zoom.x,
          originY: zoom.y,
          moved: true,
          startedOnImage: true,
        }
      }
      return
    }
    const activeDismiss = dismissDrag
    dismissDrag = null
    if (activeDismiss !== null && activeDismiss.pointerId === event.pointerId) {
      pan = null
      pinch = null
      lastTap = null
      const vel = sampleVelocity(event.timeStamp)
      const vh = viewport().height
      samples = []
      if (shouldDismissDrag(activeDismiss.dy, vel.y, vh)) {
        if (!isReducedMotion() && image !== null && root !== null) {
          image.style.transition = 'transform 150ms cubic-bezier(.4, 0, 1, 1)'
          root.style.transition = 'opacity 150ms cubic-bezier(.4, 0, 1, 1)'
          image.style.transform = `translate3d(${activeDismiss.dx * 0.35}px, ${Math.max(vh * 0.38, activeDismiss.dy + 120)}px, 0) scale(0.84)`
          root.style.opacity = '0'
          dismissTimer = window.setTimeout(() => {
            dismissTimer = 0
            requestClose()
          }, 150)
        } else {
          requestClose()
        }
        return
      }
      if (!isReducedMotion() && image !== null && root !== null) {
        animateTransformOnce(200, 'cubic-bezier(.32, .72, 0, 1)')
        root.style.transition = 'opacity 200ms cubic-bezier(.32, .72, 0, 1)'
        root.style.opacity = ''
      } else if (root !== null) {
        root.style.opacity = ''
      }
      zoom = identityZoom()
      paint()
      return
    }
    const tap = pan
    pan = null
    pinch = null
    const vel = sampleVelocity(event.timeStamp)
    samples = []
    if (tap === null || tap.pointerId !== event.pointerId || !tap.startedOnImage) {
      lastTap = null
      return
    }
    if (tap.moved) {
      lastTap = null
      if (zoom.scale > MIN_SCALE) startInertia(vel.x, vel.y)
      return
    }
    const at = Date.now()
    if (
      lastTap !== null
      && at - lastTap.at <= 320
      && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 28
    ) {
      zoom = clampTranslation(doubleTapTarget(zoom), viewport())
      lastTap = null
      if (!isReducedMotion()) animateTransformOnce(220, 'cubic-bezier(.32, .72, 0, 1)')
      paint()
      return
    }
    lastTap = { at, x: event.clientX, y: event.clientY }
  }

  const onPointerCancel = (event: PointerEvent): void => {
    pointers.delete(event.pointerId)
    if (pointers.size < 2) pinch = null
    if (pointers.size === 0) {
      if (dismissDrag !== null) {
        dismissDrag = null
        if (root !== null) root.style.opacity = ''
        zoom = identityZoom()
        paint()
      }
      samples = []
      pan = null
      lastTap = null
    }
  }

  // iOS gesture events bubble from the touched element; keeping this on the
  // dialog root stops the WebView's own pinch but leaves every other surface
  // (and the document-level #45 contract) untouched.
  const onGestureStart = (event: Event): void => {
    event.preventDefault()
  }

  // Pointer-events belt and braces: some WebViews still deliver TouchEvents
  // first. Two touches on the lightbox are always the image pinch, never a
  // page pinch, so the fallback cancels the default only then.
  const onTouchMove = (event: TouchEvent): void => {
    if (event.touches.length > 1) event.preventDefault()
  }

  const attach = (nextRoot: HTMLElement, nextImage: HTMLImageElement): void => {
    root = nextRoot
    image = nextImage
    zoom = identityZoom()
    pointers.clear()
    pan = null
    pinch = null
    lastTap = null
    root.setAttribute('data-mobile-nav', 'image-lightbox')
    image.style.transformOrigin = '50% 50%'
    image.style.willChange = 'transform'
    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('pointermove', onPointerMove)
    root.addEventListener('pointerup', onPointerUp)
    root.addEventListener('pointercancel', onPointerCancel)
    root.addEventListener('gesturestart', onGestureStart)
    root.addEventListener('touchmove', onTouchMove, { passive: false })
  }

  return {
    name: 'image-lightbox-zoom',
    scopes: ['*'],
    ensure: () => {
      const found = findLightbox()
      if (found === null) {
        detach()
        return
      }
      if (root === found.root) {
        if (image !== found.image) {
          clearImage()
          image = found.image
          zoom = identityZoom()
          image.style.transformOrigin = '50% 50%'
          image.style.willChange = 'transform'
        }
        return
      }
      detach()
      attach(found.root, found.image)
    },
    dispose: () => {
      detach()
    },
  }
}
