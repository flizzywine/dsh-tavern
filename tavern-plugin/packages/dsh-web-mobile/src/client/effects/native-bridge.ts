import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { currentSessionIdOf } from '../core/sessions-compat.ts'

export interface DshTavernNativeApi {
  getCapabilities?: () => string
  getSafeAreaInsets?: () => string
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

/** 抽屉开合触感与点击触感的同拍去重窗口（ms）。点会话到抽屉真正收起要等导航
 *  落地 + drawer-close 的 280ms 收场动画，都在这个窗口内；点开关按钮则是同帧落地。 */
const DRAWER_THRESHOLD_DEDUPE_MS = 1000

/** 一次触摸一拍：点击类触感（press/tap/toggle）之后，抽屉开合是这次点按的后续
 *  副作用，不再补第二记 threshold；只有没有点击触感的手势滑动才由抽屉标记变化
 *  触发过线触感。 */
export function shouldFireDrawerThreshold(lastInteractionHapticAt: number, now: number): boolean {
  return now - lastInteractionHapticAt >= DRAWER_THRESHOLD_DEDUPE_MS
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
      //    覆盖范围 2026-12 扩容：会话行是 [role="treeitem"]，之前完全没有触感；
      //    选项、菜单单选、链接、summary 也一并纳入。
      const PRESSABLE_SELECTOR = 'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"], [role="option"], [role="tab"], [role="treeitem"], a[href], summary'
      //    按下即给（dsh-go 的 Pressable 时机，pressable.dart:96-116）：
      //    手指落下的瞬间就有一记轻震，而不是等抬起。但可滚动容器里的行必须
      //    等到「确实是一次点按」——滑过去的行也震的话，一次滑动就是几十下马达。
      //    所以：不在可滚动祖先里的控件走 pointerdown 即时反馈，其余留给 click。
      // 2026-12：先问样式、再问布局。overflow 是 auto/scroll/overlay 的祖先才可能是
      // 滚动容器，别的一律不读布局——原来每一层都读 scrollHeight/clientHeight/
      // scrollWidth/clientWidth（6 层 = 24 次布局读），整棵树的首次布局被这次点按
      // 逼出来。样式读不触发布局，布局读只留给真正的滚动容器。
      //    一次触摸一拍：点击类触感记下时刻，抽屉标记变化触发的 threshold 在同拍
      //    窗口内让位（点会话 → 导航落地 → 收抽屉，点开关 → 开抽屉）。
      let lastInteractionHapticAt = -Infinity
      const fireInteractionHaptic = (kind: string): void => {
        lastInteractionHapticAt = performance.now()
        triggerNativeHaptic(kind)
      }
      const SCROLLABLE_ANCESTOR_LIMIT = 12
      const inScrollableAncestor = (target: Element): boolean => {
        let node: Element | null = target
        for (let depth = 0; depth < SCROLLABLE_ANCESTOR_LIMIT && node !== null; depth += 1) {
          const style = getComputedStyle(node)
          if (/auto|scroll|overlay/.test(style.overflowX + style.overflowY)) {
            if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) return true
          }
          node = node.parentElement
        }
        return false
      }
      let pressHapticFired = false
      let pressHapticAt = 0
      let pendingPressTimer = 0
      let pressOriginX = 0
      let pressOriginY = 0
      const PRESS_CLICK_WINDOW_MS = 1000
      const SCROLL_PRESS_DELAY_MS = 90
      const SCROLL_PRESS_SLOP_PX = 8
      const cancelPendingPress = (): void => {
        if (pendingPressTimer !== 0) {
          window.clearTimeout(pendingPressTimer)
          pendingPressTimer = 0
        }
      }
      const onPointerDown = (event: PointerEvent): void => {
        cancelPendingPress()
        pressHapticFired = false
        pressHapticAt = 0
        if (event.pointerType === 'mouse') return
        const target = event.target instanceof Element ? event.target : null
        if (target === null) return
        if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return
        const interactive = target.closest(PRESSABLE_SELECTOR)
        if (interactive === null) return
        if (inScrollableAncestor(interactive)) {
          pressOriginX = event.clientX
          pressOriginY = event.clientY
          pendingPressTimer = window.setTimeout(() => {
            pendingPressTimer = 0
            pressHapticFired = true
            pressHapticAt = performance.now()
            fireInteractionHaptic('press')
          }, SCROLL_PRESS_DELAY_MS)
          return
        }
        pressHapticFired = true
        pressHapticAt = performance.now()
        fireInteractionHaptic('press')
      }
      const onPointerMove = (event: PointerEvent): void => {
        if (pendingPressTimer === 0) return
        if (Math.hypot(event.clientX - pressOriginX, event.clientY - pressOriginY) > SCROLL_PRESS_SLOP_PX) {
          cancelPendingPress()
        }
      }
      const onPointerUp = (): void => {
        cancelPendingPress()
      }
      const onClick = (event: MouseEvent): void => {
        cancelPendingPress()
        // drawer-close 等桥接会把一次点击重放成 detail=0 的合成 click 来完成导航；
        // 那不是新的一次触摸，再给一记 tap 就是一次点按震两下。
        if (!event.isTrusted) return
        const target = event.target instanceof Element ? event.target : null
        if (target === null) return
        if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return
        const interactive = target.closest(PRESSABLE_SELECTOR)
        if (interactive !== null) {
          // 按下已经震过就不再补一记 —— 一次触摸一拍。
          if (pressHapticFired && performance.now() - pressHapticAt < PRESS_CLICK_WINDOW_MS) {
            pressHapticFired = false
            pressHapticAt = 0
            return
          }
          pressHapticFired = false
          pressHapticAt = 0
          fireInteractionHaptic('tap')
        }
      }
      const onPointerCancel = (): void => {
        cancelPendingPress()
        pressHapticFired = false
        pressHapticAt = 0
      }
      const onChange = (event: Event): void => {
        const target = event.target instanceof Element ? event.target : null
        if (target === null) return
        if (target.matches('input[type="checkbox"], input[type="radio"], select') || target.closest('[role="switch"]')) {
          fireInteractionHaptic('toggle')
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
      document.addEventListener('pointerdown', onPointerDown, true)
      document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
      document.addEventListener('pointerup', onPointerUp, true)
      document.addEventListener('pointercancel', onPointerCancel, true)
      document.addEventListener('click', onClick, true)
      document.addEventListener('change', onChange, true)
      document.addEventListener('input', onInput, true)
      cleanups.push(() => {
        cancelPendingPress()
        document.removeEventListener('pointerdown', onPointerDown, true)
        document.removeEventListener('pointermove', onPointerMove, true)
        document.removeEventListener('pointerup', onPointerUp, true)
        document.removeEventListener('pointercancel', onPointerCancel, true)
        document.removeEventListener('click', onClick, true)
        document.removeEventListener('change', onChange, true)
        document.removeEventListener('input', onInput, true)
      })

      // 4) 侧栏展开/收起过线触感
      const drawerObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'attributes' && r.attributeName === 'data-mobile-nav-drawer-open') {
            if (!shouldFireDrawerThreshold(lastInteractionHapticAt, performance.now())) return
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

    // 2026-12：横向滚动时 scroll 事件按帧级频率到达，每帧都要读 scrollLeft/
    // clientWidth/scrollWidth 三处几何。改成按帧合并：一次滑动只读一次。
    let stripFadeFrame = 0
    const pendingFadeStrips = new Set<HTMLElement>()
    const flushStripFade = (): void => {
      stripFadeFrame = 0
      for (const el of pendingFadeStrips) updateStripFade(el)
      pendingFadeStrips.clear()
    }
    const onStripScroll = (event: Event): void => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches(HORIZONTAL_STRIP_SELECTOR)) return
      pendingFadeStrips.add(target)
      if (stripFadeFrame !== 0) return
      stripFadeFrame = requestAnimationFrame(flushStripFade)
    }
    document.addEventListener('scroll', onStripScroll, { capture: true, passive: true })
    cleanups.push(() => {
      document.removeEventListener('scroll', onStripScroll, true)
      if (stripFadeFrame !== 0) {
        cancelAnimationFrame(stripFadeFrame)
        stripFadeFrame = 0
      }
    })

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
