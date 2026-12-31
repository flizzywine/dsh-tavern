import { tarotFace } from '../../tarot-deck.js'
import { loadTextureImage } from '../surface.js'
import { discardStill } from './still.js'
import { hasAnimationWork } from './frames.js'
import { canUsePrints, loadPrintEntry, matchPrintEntry } from './prints.js'

// 限制同时解码的预制图任务数，避免首屏同时并发解码过多位图引起峰值抖动。
const pending = new Set()
const limit = 3
let running = 0

export function canPrepare() {
  return canUsePrints()
}

// 按当前可见性选取，预加载区仍保持 FIFO，不为排队读取布局。
function nextJob(queue) {
  for (const job of queue) if (job.visible()) return job
  return queue.values().next().value
}

function drain() {
  while (running < limit && pending.size) {
    const job = nextJob(pending)
    pending.delete(job)
    running++
    job.start()
  }
}

// 只为原配材质选用随包插画。作者换图或换肤时仍走原来的渲染路径。
export function artworkKey({ block, props }) {
  if (props?.plain) return ''
  const { template } = block.item
  // 塔罗的自选图只属于牌背，牌面由正文牌名独立决定。
  if (template === 'tarot') return tarotFace(block.fields?.[0])
  if (block.image?.src || Object.values(props?.textures || {}).some(Boolean)) return ''
  const preset = props?.skin?.preset || block.props?.skin || block.item.skin
  switch (template) {
    case 'watch':
      if (props?.skin?.emblem && props.skin.emblem !== 'compass' || props?.skin?.labels?.seal) return ''
      return !preset || preset === '古旧黄铜' ? 'watch' : ''
    case 'scroll': return !preset || preset === '羊皮古卷' || preset === 'parchment' ? 'scroll' : ''
    case 'map': return !preset || preset === 'antique-vellum' ? 'map' : ''
    case 'diary': return !preset || preset === 'vintage-cream' ? 'diary' : ''
    case 'letter': return !preset || preset === 'vintage-cream' ? 'seal' : ''
    default: return ''
  }
}

async function loadArtwork(key) {
  if (!key || typeof __DSH_ART_PREFIX__ !== 'string') return null
  if (key.startsWith('tarot-')) {
    // 只持有本张牌，避免逐张浏览后全副牌常驻全局纹理缓存。
    const face = new Image()
    face.src = __DSH_ART_PREFIX__ + 'art-' + key + '.webp'
    return face.decode().then(() => face, () => null)
  }
  const load = name => loadTextureImage(__DSH_ART_PREFIX__ + 'art-' + name + '.webp')
  if (key !== 'watch') return load(key)
  const [lid, dial] = await Promise.all([load('watch'), load('dial')])
  return lid && dial ? { lid, dial } : null
}

export function prepare(options, ready, failed, visible) {
  const { block, skin, props, part } = options
  let abortController
  let done = false

  function stop() {
    if (done) return
    done = true
    abortController?.abort()
    abortController = null
    if (!pending.delete(job)) running--
    queueMicrotask(drain)
  }

  async function start() {
    try {
      const artwork = await loadArtwork(artworkKey(options))
      if (done) return
      const printEntry = artwork && block.item.template === 'watch' ? null : matchPrintEntry({ block, skin, props, part })
      if (!printEntry) {
        stop()
        ready(null, artwork)
        return
      }
      abortController = new AbortController()
      try {
        const plates = await loadPrintEntry(printEntry, abortController.signal)
        if (done) {
          if (plates) for (const image of Object.values(plates)) image?.close?.()
          return
        }
        stop()
        ready(plates, artwork)
      } catch {
        if (done) return
        // 离线或资源不可达时静默交回组件主线程降档绘制，不出现白屏。
        stop()
        ready(null, artwork)
      }
    } catch (error) {
      if (done) return
      stop()
      failed?.(error)
    }
  }

  const job = { start, visible }
  pending.add(job)
  queueMicrotask(drain)
  return () => stop()
}

// 无字预制底图只读，动画缓冲和进度归各实例。最后一个使用者离开时
// 取消未完成的请求或立即 close() 释放 ImageBitmap 显存/内存。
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
  const { block, skin, part, scale } = options
  const { template } = block.item
  // 所有 6 个版画道具底图均已无字化，同模板/分部下跨剧情 100% 共享同一份预制 ImageBitmap。
  const key = JSON.stringify([template, part || 'full', scale || 1.25, artworkKey(options)])
  let edition = editions.get(key)
  if (!edition) {
    edition = { users: new Set() }
    editions.set(key, edition)
    edition.stop = prepare(options, (plates, artwork) => {
      edition.artwork = artwork
      edition.stop = null
      edition.plates = plates
      edition.ready = true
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
      ready(edition.plates, undefined, edition.users.size > 1, edition.artwork)
    }
  }
  edition.users.add(user)
  if (edition.ready) queueMicrotask(() => {
    if (edition.users.has(user)) user.schedule()
  })
  return () => {
    if (!edition.users.delete(user)) return
    if (edition.users.size) return
    editions.delete(key)
    edition.stop?.()
    discardStill(edition.plates)
    if (edition.plates) for (const image of Object.values(edition.plates)) image?.close?.()
  }
}
