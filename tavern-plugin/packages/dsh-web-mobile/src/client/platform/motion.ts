// Platform layer: the reduced-motion probe every effect shares.
//
// Until 2026-12 each effect asked matchMedia('(prefers-reduced-motion: reduce)')
// on its own, so the in-app 「减少动态」 toggle never reached the mobile shell:
// the host writes <html data-dsh-motion="reduced"> (src/client/gal-stage.js:80-81)
// and exposes window.__dshTavernMotion, but the shell only ever looked at the
// OS preference. The stylesheet honours both sources (the media query plus
// :root[data-dsh-motion="reduced"] twins in styles/base.css.ts); this helper is
// the JS half of the same rule, so a toggle in the app now also quiets the
// drawer, the panel exit and the chat-jump cue.

/**
 * True when the OS asks for reduced motion OR the app's own toggle is on.
 * Safe to call outside a browser (returns false).
 */
export function isReducedMotion(): boolean {
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    if (root !== null && root.getAttribute('data-dsh-motion') === 'reduced') return true
  }
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * The OS preference as a live MediaQueryList, for callers that react to a
 * change (chat-jump stops its smooth scroll when motion is reduced). The
 * in-app toggle is polled through isReducedMotion() instead — it arrives as an
 * attribute write, not a media query change.
 */
export function reducedMotionQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia('(prefers-reduced-motion: reduce)')
}
