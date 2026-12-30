export function motionPreference() {
  if (document.documentElement.dataset.dshMotion === 'reduced') return { matches: true }
  return window.matchMedia('(prefers-reduced-motion: reduce)')
}
