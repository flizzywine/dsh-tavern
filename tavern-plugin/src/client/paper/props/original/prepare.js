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

function drain() {
  while (running < limit && pending.size) {
    const job = pending.values().next().value
    pending.delete(job)
    running++
    job.start()
  }
}

export function prepare({ block, skin, props }, ready, failed) {
  let worker, url, timeout
  let done = false
  function stop() {
    if (done) return
    done = true
    clearTimeout(timeout)
    worker?.terminate()
    if (url) URL.revokeObjectURL(url)
    if (!pending.delete(job)) running--
    queueMicrotask(drain)
  }

  function fail(error) {
    if (done) return
    stop()
    failed(error)
  }

  async function start() {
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
      url = URL.createObjectURL(source)
      worker = new Worker(url, { name: 'paper-' + template })
      worker.onerror = (event) => {
        event.preventDefault()
        fail(event.message)
      }
      worker.onmessageerror = fail
      worker.onmessage = ({ data: { plates, sizes } }) => {
        if (done) return
        for (const [key, size] of Object.entries(sizes)) Object.assign(plates[key], size)
        stop()
        ready(plates)
      }
      worker.postMessage(input, transfer)
    } catch (error) {
      fail(error)
    }
  }
  const job = { start }
  pending.add(job)
  queueMicrotask(drain)
  return stop
}

// 旧版道具的印版只读，动画缓冲和进度归各实例。最后一个使用者离开时
// 取消未完成的任务或关闭位图。照片和自行管理位图的通用道具不参与共享。
const editions = new Map()
const deliveries = new Set()
let deliveryFrame = 0

function deliver() {
  const next = deliveries.values().next().value
  deliveries.delete(next)
  deliveryFrame = deliveries.size ? requestAnimationFrame(deliver) : 0
  next()
}

export function acquireEngraving(options, ready, failed) {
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
    })
  }
  const connect = () => ready(edition.plates)
  const user = {
    failed,
    schedule() {
      // 同一印版可能同时唤醒多张卡，每帧只合成一张首图。
      deliveries.add(connect)
      if (!deliveryFrame) deliveryFrame = requestAnimationFrame(deliver)
    }
  }
  edition.users.add(user)
  if (edition.plates) user.schedule()
  return () => {
    if (!edition.users.delete(user)) return
    if (deliveries.delete(connect) && !deliveries.size) {
      cancelAnimationFrame(deliveryFrame)
      deliveryFrame = 0
    }
    if (edition.users.size) return
    editions.delete(key)
    edition.stop?.()
    for (const image of Object.values(edition.plates || {})) image?.close?.()
  }
}
