import { discardStill } from './still.js'
import { hasAnimationWork } from './frames.js'
import { loadTextureImage } from '../surface.js'

// 多个预览、聊天楼层共用并发上限，避免同时分配多张高分辨率画布。
const pending = new Set()
const limit = globalThis.navigator?.hardwareConcurrency > 3 ? 2 : 1
let running = 0
let source

export function canPrepare() {
  return (
    typeof __DSH_PAPER_WORKER__ === 'string' &&
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    typeof createImageBitmap === 'function'
  )
}

// 按当前可见性选取，预加载区仍保持 FIFO，不为排队读取布局。
function nextJob(queue) {
  for (const job of queue) if (job.visible()) return job
  return queue.values().next().value
}

// 完成后只向已排队任务移交线程。队列清空、失败或中止时立即回收。
function drain(reusable) {
  while (running < limit && pending.size) {
    const job = nextJob(pending)
    pending.delete(job)
    running++
    job.start(reusable)
    reusable = null
  }
  reusable?.terminate()
}

export function prepare({ block, skin, props }, ready, failed, visible) {
  let worker, url, timeout
  let done = false
  function stop(reuse = false) {
    if (done) return
    done = true
    clearTimeout(timeout)
    if (reuse) worker.onmessage = worker.onerror = worker.onmessageerror = null
    else worker?.terminate()
    if (url) URL.revokeObjectURL(url)
    if (!pending.delete(job)) running--
    queueMicrotask(() => drain(reuse ? worker : null))
  }

  function fail(error) {
    if (done) return
    stop()
    failed(error)
  }

  async function start(reusable) {
    worker = reusable
    try {
      timeout = setTimeout(() => fail('绘制超时'), 30000)
      const { template, pins } = block.item
      const input = { block: { item: { template, pins }, fields: block.fields }, skin, props }
      const transfer = []
      if (template === 'polaroid' && block.image?.src) {
        const img = await loadTextureImage(block.image.src)
        if (done) return
        if (img) {
          input.block.image = { focus: block.image.focus }
          input.photo = await createImageBitmap(img)
          if (done) {
            input.photo.close()
            return
          }
          transfer.push(input.photo)
        }
      }
      source ||= new Blob([__DSH_PAPER_WORKER__], { type: 'text/javascript' })
      if (!worker) {
        url = URL.createObjectURL(source)
        worker = new Worker(url, { name: 'paper-plates' })
      }
      worker.onerror = (event) => {
        event.preventDefault()
        fail(event.message)
      }
      worker.onmessageerror = fail
      worker.onmessage = ({ data: { plates, sizes } }) => {
        if (done) return
        for (const [key, size] of Object.entries(sizes)) Object.assign(plates[key], size)
        stop(true)
        ready(plates)
      }
      worker.postMessage(input, transfer)
    } catch (error) {
      fail(error)
    }
  }
  const job = { start, visible }
  pending.add(job)
  queueMicrotask(drain)
  return () => stop()
}

// 旧版道具的印版只读，动画缓冲和进度归各实例。最后一个使用者离开时
// 取消未完成的任务或关闭位图。照片和自行管理位图的通用道具不参与共享。
const editions = new Map()
const deliveries = new Set()
let deliveryFrame = 0

function deliver() {
  const next = nextJob(deliveries)
  // 触摸和在途动画优先，最多让出两帧以免首图饥饿。
  if (next.skips < 2 && (hasAnimationWork() || navigator.scheduling?.isInputPending?.({ includeContinuous: true }))) {
    next.skips++
    deliveryFrame = requestAnimationFrame(deliver)
    return
  }
  deliveries.delete(next)
  deliveryFrame = deliveries.size ? requestAnimationFrame(deliver) : 0
  next.paint()
}

export function schedulePaint(paint, visible) {
  const job = { paint, visible, skips: 0 }
  deliveries.add(job)
  if (!deliveryFrame) deliveryFrame = requestAnimationFrame(deliver)
  return () => {
    if (deliveries.delete(job) && !deliveries.size) {
      cancelAnimationFrame(deliveryFrame)
      deliveryFrame = 0
    }
  }
}

export function acquireEngraving(options, ready, failed, visible) {
  const { block, skin } = options
  const { template, pins } = block.item
  // 信封正文由 DOM 排版，仅落款写入印版。
  const key = JSON.stringify([template, pins, template === 'letter' ? block.fields[2] : block.fields, skin])
  let edition = editions.get(key)
  if (!edition) {
    edition = { users: new Set() }
    editions.set(key, edition)
    edition.stop = prepare(options, plates => {
      edition.stop = null
      edition.plates = plates
      for (const user of edition.users) user.schedule()
    }, error => {
      editions.delete(key)
      for (const user of edition.users) user.failed(error)
      edition.users.clear()
    }, () => {
      for (const user of edition.users) if (user.visible()) return true
      return false
    })
  }
  const user = {
    failed, visible,
    schedule() {
      ready(edition.plates, undefined, edition.users.size > 1)
    }
  }
  edition.users.add(user)
  if (edition.plates) queueMicrotask(() => {
    if (edition.users.has(user)) user.schedule()
  })
  return () => {
    if (!edition.users.delete(user)) return
    if (edition.users.size) return
    editions.delete(key)
    edition.stop?.()
    discardStill(edition.plates)
    for (const image of Object.values(edition.plates || {})) image?.close?.()
  }
}
