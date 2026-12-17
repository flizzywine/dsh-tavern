/** Dispatched on `document` right after viewport-meta publishes
 *  `--dsha-mobile-visible-vh`. The publish waits for the keyboard to settle
 *  (two equal frames), so it lands after the last resize event; effects that lay
 *  out against the variable re-measure on this instead of racing it (2026-11-03). */
export const VISIBLE_BAND_EVENT = 'dsh-mobile-visible-band'

/** Dispatched on `window` by the native Android bridge when the IME settles. */
export const NATIVE_IME_EVENT = 'dsh-tavern:ime'

export interface NativeImeState {
  height: number
  target: number
  animating: boolean
  restSafeBottom: number
}

type NativeImeWindow = Window & {
  __dshNativeImeState?: Partial<NativeImeState>
}

/** Read the latest native APK IME state, if the bridge has published one. */
export function readNativeImeState(): NativeImeState | null {
  const raw = (window as NativeImeWindow).__dshNativeImeState
  if (!raw || typeof raw !== 'object') return null
  const height = typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 0 ? raw.height : 0
  const target = typeof raw.target === 'number' && Number.isFinite(raw.target) && raw.target > 0 ? raw.target : 0
  const restSafeBottom = typeof raw.restSafeBottom === 'number' && Number.isFinite(raw.restSafeBottom) && raw.restSafeBottom > 0 ? raw.restSafeBottom : 0
  return {
    height,
    target,
    animating: Boolean(raw.animating),
    restSafeBottom,
  }
}

/** Whether the native Android IME animation is currently running. */
export function isNativeImeAnimating(): boolean {
  return readNativeImeState()?.animating === true
}

/** Visible band height (CSS px), combining `innerHeight`, `visualViewport`,
 *  and the settled native Android IME height without double-subtracting. */
export function effectiveVisibleHeight(): number {
  const inner = window.innerHeight
  const vv = window.visualViewport?.height ?? inner
  const ime = readNativeImeState()
  const nativeVisible = ime !== null && !ime.animating && ime.height > 0
    ? Math.max(1, inner - ime.height)
    : inner
  return Math.max(1, Math.min(inner, vv, nativeVisible))
}
