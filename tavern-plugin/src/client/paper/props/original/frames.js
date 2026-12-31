// 预加载范围大于视口。离屏时保留待执行回调，回来后按原时间戳推进物理状态。
const clocks = new WeakMap()
const active = new Set()
const visibilityChecks = new Set()
function checkVisibility() {
  for (const check of visibilityChecks) check()
}
let observer
let frame = 0
let priority

function tick(time) {
  frame = 0
  const batch = [...active]
  if (priority && active.has(priority)) {
    batch.splice(batch.indexOf(priority), 1)
    batch.unshift(priority)
  }
  priority = null
  active.clear()
  for (const run of batch) {
    try {
      run(time)
    } catch (error) {
      // 单个道具异常不能中断其余道具的动画。
      queueMicrotask(() => { throw error })
    }
  }
}

export function hasAnimationWork() {
  return active.size > 0
}

export function createFrames(root, initiallyVisible = false) {
  const callbacks = new Map()
  let intersecting = initiallyVisible || typeof IntersectionObserver !== 'function'
  let visible = intersecting && !document.hidden
  let sequence = 0
  const listeners = new Set()
  function prioritize() { priority = run }
  root.addEventListener('pointerdown', prioritize, true)
  root.addEventListener('pointermove', prioritize, true)

  function sync() {
    if (visible && callbacks.size) {
      active.add(run)
      if (!frame) frame = requestAnimationFrame(tick)
    } else if (active.delete(run) && !active.size && frame) {
      cancelAnimationFrame(frame)
      frame = 0
    }
  }
  function run(time) {
    if (!visible) return
    for (const [id, callback] of [...callbacks]) {
      if (callbacks.delete(id)) callback(time)
    }
  }
  function refresh() {
    const value = intersecting && !document.hidden
    if (visible === value) return
    visible = value
    sync()
    for (const listener of listeners) listener(value)
  }
  if (!visibilityChecks.size) document.addEventListener('visibilitychange', checkVisibility)
  visibilityChecks.add(refresh)
  if (typeof IntersectionObserver === 'function') {
    observer ||= new IntersectionObserver(entries => {
      for (const entry of entries) clocks.get(entry.target)?.(entry.isIntersecting)
    })
    clocks.set(root, value => {
      intersecting = value
      refresh()
    })
    observer.observe(root)
  }
  return {
    maxPixels: navigator.deviceMemory <= 4 ? 2 * 1024 * 1024 : 4 * 1024 * 1024,
    prioritize,
    onVisibility(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get visible() { return visible },
    requestAnimationFrame(callback) {
      callbacks.set(++sequence, callback)
      sync()
      return sequence
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id)
      sync()
    },
    dispose() {
      root.removeEventListener('pointerdown', prioritize, true)
      root.removeEventListener('pointermove', prioritize, true)
      if (priority === run) priority = null
      visibilityChecks.delete(refresh)
      if (!visibilityChecks.size) document.removeEventListener('visibilitychange', checkVisibility)
      listeners.clear()
      visible = false
      callbacks.clear()
      sync()
      observer?.unobserve(root)
      clocks.delete(root)
    }
  }
}
