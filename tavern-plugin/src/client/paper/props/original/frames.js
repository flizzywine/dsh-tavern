// 预加载范围大于视口。离屏时保留待执行回调，回来后按原时间戳推进物理状态。
const clocks = new WeakMap()
const active = new Set()
let observer
let frame = 0

function tick(time) {
  frame = 0
  const batch = [...active]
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
  let visible = initiallyVisible || typeof IntersectionObserver !== 'function'
  let sequence = 0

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
  if (typeof IntersectionObserver === 'function') {
    observer ||= new IntersectionObserver(entries => {
      for (const entry of entries) clocks.get(entry.target)?.(entry.isIntersecting)
    })
    clocks.set(root, value => {
      visible = value
      sync()
    })
    observer.observe(root)
  }
  return {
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
      visible = false
      callbacks.clear()
      sync()
      observer?.unobserve(root)
      clocks.delete(root)
    }
  }
}
