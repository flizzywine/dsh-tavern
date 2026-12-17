import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { currentSessionIdOf } from '../core/sessions-compat.ts'

export interface DshTavernNativeApi {
  getCapabilities?: () => string
  getSafeAreaInsets?: () => string
  getImeState?: () => string
  setImeSyncEnabled?: (enabled: boolean) => void
  haptic?: (kind: string) => void
  finished?: (dedupeKey: string) => void
  setActiveSession?: (sessionId: string) => void
}

export interface NativeSafeAreaInsets {
  top?: number
  right?: number
  bottom?: number
  left?: number
  edgeToEdge?: boolean
}

function formatInsetPx(value: unknown): string {
  const n = typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0
  return n === 0 ? '0px' : `${n}px`
}

/** 将原生 APK 上报的安全区写入根 CSS 变量，确保新旧 Android WebView 一致避让状态栏、挖孔与导航栏且不与 env() 叠加。 */
export function applyNativeSafeAreaInsets(insets: NativeSafeAreaInsets | null | undefined): void {
  if (!insets || typeof document === 'undefined' || !document.documentElement) return
  const el = document.documentElement
  if (insets.edgeToEdge !== false) {
    el.dataset.dshNativeEdgeToEdge = '1'
  }
  const s = el.style
  s.setProperty('--dsha-safe-area-inset-top', formatInsetPx(insets.top))
  s.setProperty('--dsha-safe-area-inset-right', formatInsetPx(insets.right))
  s.setProperty('--dsha-safe-area-inset-bottom', formatInsetPx(insets.bottom))
  s.setProperty('--dsha-safe-area-inset-left', formatInsetPx(insets.left))
}

type NativeWindow = Window & {
  DshTavernNative?: DshTavernNativeApi
}

function getNativeBridge(): DshTavernNativeApi | undefined {
  return (window as NativeWindow).DshTavernNative
}

/** 触发原生马达分档触感；非原生 APK 环境安全空操作。 */
export function triggerNativeHaptic(kind: string): void {
  try {
    getNativeBridge()?.haptic?.(kind)
  } catch {
    // 忽略桥接异常
  }
}

/** 触发原生完成仪式（先轻后重双震 + 柔和完成音，原生侧 5s 去重）。 */
export function triggerNativeFinished(dedupeKey: string): void {
  try {
    getNativeBridge()?.finished?.(dedupeKey)
  } catch {
    // 忽略桥接异常
  }
}

/** 计算横向滚动容器的边缘渐隐状态：仅在确实有溢出内容被挡住的一侧渐隐。 */
export function computeHorizontalEdgeFade(scrollLeft: number, clientWidth: number, scrollWidth: number): '' | 'left' | 'right' | 'both' {
  if (scrollWidth <= clientWidth + 2) return ''
  const leftHidden = scrollLeft > 2
  const rightHidden = scrollLeft + clientWidth < scrollWidth - 2
  if (leftHidden && rightHidden) return 'both'
  if (leftHidden) return 'left'
  if (rightHidden) return 'right'
  return ''
}

function applyThermalDataset(throttled: boolean): void {
  document.documentElement.dataset.dshThermal = throttled ? 'light' : 'normal'
}

const HORIZONTAL_STRIP_SELECTOR = [
  '.dsh-tavern-dock-actions',
  '.dsh-tavern-script-buttons',
  '[data-mobile-nav="edge-strip"]',
  '[role="tablist"]',
].join(',')

function updateStripFade(el: HTMLElement): void {
  const mode = computeHorizontalEdgeFade(el.scrollLeft, el.clientWidth, el.scrollWidth)
  if (mode === '') {
    if (el.hasAttribute('data-dsh-edge-fade')) el.removeAttribute('data-dsh-edge-fade')
  } else if (el.getAttribute('data-dsh-edge-fade') !== mode) {
    el.setAttribute('data-dsh-edge-fade', mode)
  }
}

/**
 * 移动端原生 APK 桥接与增强效果：
 * 1. 同步温控降载态（data-dsh-thermal="light"）与当前活跃会话 ID；
 * 2. 在原生 APK 内为常用控件（按钮、开关、滑块刻度、侧栏抽屉）接入马达分档触感；
 * 3. 为移动端横向滚动条挂载动态边缘渐隐（仅在溢出侧渐隐）。
 */
export function installNativeBridge(ctx: ClientContext): void {
  ctx.effect(() => {
    const cleanups: Array<() => void> = []
    const bridge = getNativeBridge()

    if (bridge !== undefined) {
      document.documentElement.dataset.dshNativeWebview = '1'
      cleanups.push(() => {
        delete document.documentElement.dataset.dshNativeWebview
      })
      // 1) 初始化硬件能力、温控状态与全面屏安全区
      try {
        const raw = bridge.getCapabilities?.()
        if (raw) {
          const caps = JSON.parse(raw) as { motorTier?: string; thermalThrottled?: boolean }
          if (typeof caps.motorTier === 'string' && caps.motorTier !== '') {
            document.documentElement.dataset.dshMotor = caps.motorTier
          }
          if (typeof caps.thermalThrottled === 'boolean') {
            applyThermalDataset(caps.thermalThrottled)
          }
        }
      } catch {
        // 忽略 JSON 解析异常
      }
      try {
        const rawInsets = bridge.getSafeAreaInsets?.()
        if (rawInsets) {
          applyNativeSafeAreaInsets(JSON.parse(rawInsets) as NativeSafeAreaInsets)
        }
      } catch {
        // 忽略安全区 JSON 解析异常
      }

      const onSafeArea = (event: Event): void => {
        const detail = (event as CustomEvent<NativeSafeAreaInsets>).detail
        if (detail) applyNativeSafeAreaInsets(detail)
      }
      window.addEventListener('dsh-tavern:safe-area', onSafeArea)
      cleanups.push(() => window.removeEventListener('dsh-tavern:safe-area', onSafeArea))

      const onThermal = (event: Event): void => {
        const detail = (event as CustomEvent<{ throttled?: boolean }>).detail
        if (detail && typeof detail.throttled === 'boolean') {
          applyThermalDataset(detail.throttled)
        }
      }
      window.addEventListener('dsh-tavern:thermal', onThermal)
      cleanups.push(() => window.removeEventListener('dsh-tavern:thermal', onThermal))

      // 2) 同步当前活跃会话 ID 给原生通知抑制器
      let lastSessionId = ''
      const syncSession = (): void => {
        try {
          const listState = (ctx.sessions as unknown as { list?: { getSnapshot?: () => unknown } })?.list?.getSnapshot?.()
          const sid = currentSessionIdOf(listState) ?? ''
          if (sid !== lastSessionId) {
            lastSessionId = sid
            bridge.setActiveSession?.(sid)
          }
        } catch {
          // 忽略宿主 sessions 差异
        }
      }
      syncSession()
      const sessionsList = (ctx.sessions as unknown as { list?: { subscribe?: (fn: () => void) => () => void } })?.list
      if (typeof sessionsList?.subscribe === 'function') {
        const unsub = sessionsList.subscribe(syncSession)
        if (typeof unsub === 'function') cleanups.push(unsub)
      }

      // 3) 轻量事件委托：给移动端常用控件接入马达分档触感
      const onClick = (event: MouseEvent): void => {
        const target = event.target instanceof Element ? event.target : null
        if (target === null) return
        if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return
        const interactive = target.closest('button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not([aria-disabled="true"]), [role="tab"]')
        if (interactive !== null) {
          triggerNativeHaptic('tap')
        }
      }
      const onChange = (event: Event): void => {
        const target = event.target instanceof Element ? event.target : null
        if (target === null) return
        if (target.matches('input[type="checkbox"], input[type="radio"], select') || target.closest('[role="switch"]')) {
          triggerNativeHaptic('toggle')
        }
      }
      const RANGE_HAPTIC_MIN_INTERVAL_MS = 65
      let lastRangeHapticAt = 0
      const onInput = (event: Event): void => {
        const target = event.target instanceof HTMLInputElement ? event.target : null
        if (target !== null && target.type === 'range') {
          const now = Date.now()
          if (now - lastRangeHapticAt >= RANGE_HAPTIC_MIN_INTERVAL_MS) {
            lastRangeHapticAt = now
            triggerNativeHaptic('detent')
          }
        }
      }
      document.addEventListener('click', onClick, true)
      document.addEventListener('change', onChange, true)
      document.addEventListener('input', onInput, true)
      cleanups.push(() => {
        document.removeEventListener('click', onClick, true)
        document.removeEventListener('change', onChange, true)
        document.removeEventListener('input', onInput, true)
      })

      // 4) 侧栏展开/收起过线触感
      const drawerObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'attributes' && r.attributeName === 'data-mobile-nav-drawer-open') {
            triggerNativeHaptic('threshold')
            break
          }
        }
      })
      if (document.body) {
        drawerObserver.observe(document.body, { attributes: true, attributeFilter: ['data-mobile-nav-drawer-open'] })
        cleanups.push(() => drawerObserver.disconnect())
      }
    }

    // 5) 横向滚动条动态边缘渐隐（原生 APK 与普通移动浏览器均可受益）
    const observedStrips = new Set<HTMLElement>()
    const resizeObs = typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target instanceof HTMLElement) updateStripFade(entry.target)
        }
      })
      : null

    const onStripScroll = (event: Event): void => {
      const target = event.target
      if (target instanceof HTMLElement && target.matches(HORIZONTAL_STRIP_SELECTOR)) {
        updateStripFade(target)
      }
    }
    document.addEventListener('scroll', onStripScroll, { capture: true, passive: true })
    cleanups.push(() => document.removeEventListener('scroll', onStripScroll, true))

    const bindStrip = (el: HTMLElement): void => {
      if (!el.isConnected) return
      updateStripFade(el)
      if (observedStrips.has(el)) return
      observedStrips.add(el)
      resizeObs?.observe(el)
    }

    const pruneStrips = (): void => {
      for (const el of observedStrips) {
        if (!el.isConnected) {
          observedStrips.delete(el)
          resizeObs?.unobserve(el)
        }
      }
    }

    const bindAllStrips = (): void => {
      pruneStrips()
      for (const el of document.querySelectorAll<HTMLElement>(HORIZONTAL_STRIP_SELECTOR)) {
        bindStrip(el)
      }
    }
    bindAllStrips()

    const pendingStrips = new Set<HTMLElement>()
    let scanTimer: number | null = null
    const scheduleStripFlush = (): void => {
      if (scanTimer !== null) return
      scanTimer = window.setTimeout(() => {
        scanTimer = null
        pruneStrips()
        if (pendingStrips.size > 0) {
          const batch = Array.from(pendingStrips)
          pendingStrips.clear()
          for (const el of batch) bindStrip(el)
        }
      }, 250)
    }
    const collectStripCandidates = (node: Node): boolean => {
      if (!(node instanceof HTMLElement)) return false
      let found = false
      if (node.matches(HORIZONTAL_STRIP_SELECTOR)) {
        pendingStrips.add(node)
        found = true
      }
      if (node.childElementCount > 0) {
        for (const child of node.querySelectorAll<HTMLElement>(HORIZONTAL_STRIP_SELECTOR)) {
          pendingStrips.add(child)
          found = true
        }
      }
      return found
    }
    const domObs = new MutationObserver((records) => {
      let shouldFlush = false
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i]
        const target = rec.target
        // 流式正文吐字全部发生在 [data-chat-flow] 内，不可能新增横向滚动条，直接跳过。
        if (target instanceof Element && target.closest('[data-chat-flow]') !== null) continue
        for (let j = 0; j < rec.addedNodes.length; j += 1) {
          if (collectStripCandidates(rec.addedNodes[j])) shouldFlush = true
        }
        if (!shouldFlush && rec.removedNodes.length > 0 && observedStrips.size > 0) {
          for (const el of observedStrips) {
            if (!el.isConnected) {
              shouldFlush = true
              break
            }
          }
        }
      }
      if (shouldFlush) scheduleStripFlush()
    })
    if (document.body) {
      domObs.observe(document.body, { childList: true, subtree: true })
    }
    cleanups.push(() => {
      domObs.disconnect()
      resizeObs?.disconnect()
      observedStrips.clear()
      pendingStrips.clear()
      if (scanTimer !== null) clearTimeout(scanTimer)
    })

    return () => {
      for (const stop of cleanups) stop()
    }
  }, 'dsh-web-mobile: native bridge & edge fade')
}
