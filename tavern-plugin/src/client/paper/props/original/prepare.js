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
