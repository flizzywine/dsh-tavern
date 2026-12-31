import { createEl, loadTextureImage, isReducedMotion } from '../surface.js'
import { engravings } from './engravings.js'
import { createFrames } from './frames.js'
import { acquireEngraving, canPrepare, prepare, schedulePaint } from './prepare.js'
import { mountComponent as archive } from './archive.js'
import { mountComponent as newspaper } from './newspaper.js'
import { mountComponent as scroll } from './scroll.js'
import { mountComponent as watch } from './watch.js'
import { mountComponent as tarot } from './tarot.js'
import { mountComponent as receipt } from './receipt.js'
import { hasPhoneTile, mountComponent as phone } from './phone.js'
import { mountComponent as vitals } from './vitals.js'

const universal = { archive, newspaper, scroll, watch, tarot, receipt, phone, vitals }

export function useOriginal(block) {
  const { template } = block.item
  return Object.hasOwn(universal, template) || Object.hasOwn(engravings, template)
}

function universalProps({ block, progress, readingMode, dark, plain }, width) {
  const { item, fields, props = {} } = block
  const labels = { ...item.labels }
  for (const key of ['header', 'stamp', 'seal', 'subtitle']) if (props[key]) labels[key] = props[key]
  if (props.sub || labels.sub) labels.subtitle = props.sub || labels.sub
  if (props.tape || labels.tape) labels.seal = props.tape || labels.tape
  const preset = props.skin || item.skin
  let state = {}
  try {
    state = JSON.parse(progress.get() || '{}')
  } catch {}
  const textures = block.image?.src
    ? (item.template === 'tarot'
      ? { body: block.image.src, face: block.image.src }
      : item.template === 'archive'
        ? { cover: block.image.src }
        : item.template === 'receipt'
          ? { body: block.image.src, paper: block.image.src }
          : item.template === 'newspaper' || item.template === 'scroll'
            ? { paper: block.image.src }
            : { body: block.image.src })
    : undefined
  return {
    fields: fields.map((text) => text.replaceAll('\\n', '\n')),
    skin: { preset, emblem: props.emblem || item.emblem, labels },
    ...(textures ? { textures } : {}),
    mode: readingMode,
    dark,
    plain,
    reducedMotion: isReducedMotion(),
    plateScale: plateScale(item.template, width),
    state,
  }
}

export function mountOriginal(container, options) {
  const { block } = options
  const { template } = block.item
  const root = createEl('div', {
    className: 'pt-unit pt-block pt-' + template,
    'data-paper-template': template,
    'data-paper-skin': block.props?.skin || block.item.skin || options.skin.key,
  })
  container.replaceChildren(root)
  const props = Object.hasOwn(universal, template) ? universalProps(options) : null
  return mountWhenVisible(root, { ...options, props })
}

// 预留各道具折叠时的纸面和操作区，未进入阅读区域时不分配印版。
const dimensions = {
  archive: [680, 362, 465, 60],
  newspaper: [680, 362, 400, 55],
  scroll: [680, 362, 280, 60],
  watch: [680, 362, 450, 60],
  tarot: [680, 362, 435, 60],
  receipt: [680, 362, 465, 65],
  phone: [444, 444, 822, 70],
  vitals: [680, 1140, 1180, 50],
  letter: [490, 720, 474, 76],
  ticket: [690, 1136, 672, 74],
  telegram: [566, 800, 660, 76],
  map: [1080, 0, 0, 68],
  diary: [720, 736, 590, 52],
  polaroid: [500, 800, 884, 46],
}

const nearby = new WeakMap()
// 外圈不分配显示画布，且同一宿主最多提前持有两份制版任务或结果。
const speculative = new Set()
const retained = new Set()
// 仅为快速回滚保留的显示画布合计不超过 4M 像素（RGBA 约 16 MiB）。
const retainedPixelLimit = 4 * 1024 * 1024
let retainedPixels = 0

function forget(parked) {
  if (retained.delete(parked)) retainedPixels -= parked.pixels
}
let proximity, horizon

// 按容器实际物理宽度分档，避免在窄屏或 1x 屏幕上盲目分配 2x/3x 大印版。
function plateScale(template, cssWidth) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = cssWidth || dimensions[template]?.[0] || 490
  if (template === 'letter') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 720 * 4) / 4))
  if (template === 'ticket') return Math.min(1.5, Math.max(1.125, Math.ceil((w * dpr) / 1024 * 8) / 8))
  if (template === 'telegram') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 800 * 4) / 4))
  if (template === 'diary') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 736 * 4) / 4))
  if (template === 'polaroid') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 640 * 4) / 4))
  if (template === 'map') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 1440 * 4) / 4))
  if (template === 'tarot') return Math.min(1.125, Math.max(0.85, Math.ceil((w * 0.52 * dpr) / 640 * 8) / 8))
  if (template === 'archive') return Math.min(1.25, Math.max(1, Math.ceil((w * dpr) / 760 * 4) / 4))
  if (template === 'receipt') return Math.min(1.5, Math.max(1, Math.ceil((w * dpr) / 640 * 4) / 4))
  if (template === 'watch') return Math.min(1.75, Math.max(1.25, Math.ceil((w * dpr) / 400 * 4) / 4))
  return undefined
}

function mountWhenVisible(root, options) {
  const { block, props, progress } = options
  const { template } = block.item
  const [width, x, y, bar] = dimensions[template]
  const placeholder = createEl('div', {
    className: 'pt-loading-prop',
    style: {
      maxWidth: width + 'px',
      aspectRatio: x ? x + '/' + y : '',
      height: x ? '' : 'clamp(305px, calc(58cqw + 115px), 750px)',
      margin: 'auto',
      marginBottom: bar + 'px',
      display: 'grid',
      placeItems: 'center',
    },
  })
  root.append(placeholder)
  let disposed = false
  let initialWidth, lastHeight, edition, inView = true, near = false, staged, activeScale, activePart
  const visible = () => frames?.visible ?? inView
  let instance, cancel, images, releaseTimer, localRequest, relinquish, frames
  const extraParts = new Map()

  function releaseExtraPart(part) {
    const request = extraParts.get(part)
    if (!request) return
    extraParts.delete(part)
    request.stop()
  }

  function releaseAllExtraParts() {
    for (const request of extraParts.values()) request.stop()
    extraParts.clear()
  }

  function requestPart(part, onReady, onFailed) {
    if (disposed) return
    // 按下预取和松手展开可能等同一张图，交付时执行最后一次操作。
    const pending = extraParts.get(part)
    if (pending) {
      pending.onReady = onReady
      pending.onFailed = onFailed
      return
    }
    const request = { onReady, onFailed }
    const fail = error => {
      if (extraParts.get(part) !== request) return
      releaseExtraPart(part)
      request.onFailed?.(error)
    }
    request.stop = acquireEngraving({ ...options, part, scale: activeScale }, plates => {
      if (disposed || extraParts.get(part) !== request) return
      if (!plates) return fail()
      request.onReady(plates)
    }, fail, () => true)
    extraParts.set(part, request)
  }

  function connect(prepared, photo, shared = false, artwork) {
    if (disposed) return
    frames ??= createFrames(root, inView)
    if (props) {
      root.replaceChildren()
      instance = universal[template](root, {
        ...props,
        artwork,
        frames,
        prepared,
        onStateChange(value) {
          props.state = value
          progress.set(JSON.stringify(value))
        },
      })
    } else {
      const host = createEl('div')
      if (!relinquish) images = prepared
      // 同一批印版的静止画布可直接移交。只移交像素，不转移 DOM 控件、监听器与阅读进度。
      edition = prepared
      const restKey = template === 'ticket'
        ? JSON.stringify([block.fields?.slice(0, 3), options.skin?.header, options.skin?.sub, options.skin?.stamp])
        : ''
      let surface
      if (prepared && !progress.get()) {
        for (const parked of retained) {
          surface = parked.take(prepared, restKey)
          if (surface) break
        }
      }
      const partHooks = template === 'letter' || template === 'map'
        ? { part: activePart, scale: activeScale, requestPart, releasePart: releaseExtraPart }
        : { scale: activeScale }
      instance = engravings[template](host, { ...options, ...partHooks, prepared, photo, artwork, frames, surface, initialWidth, shared })
      root.replaceChildren(host)
      instance.connectedCallback()
    }
    root.removeAttribute('aria-busy')
    cancel = null
  }

  function release(keepCanvas = false) {
    speculative.delete(root)
    staged = null
    edition = null
    localRequest = null
    cancel?.()
    cancel = null
    instance?.dispose?.()
    instance?.disconnectedCallback?.(keepCanvas)
    frames?.dispose()
    frames = null
    releaseAllExtraParts()
    relinquish?.()
    relinquish = null
    instance = null
    if (images) {
      for (const image of Object.values(images)) image?.close?.()
      images = null
    }
  }

  function loadLocally() {
    if (localRequest) return
    if (template === 'polaroid' && block.image?.src) {
      const request = (localRequest = loadTextureImage(block.image.src))
      request.then((img) => {
        if (localRequest === request && !disposed) connect(null, img)
      })
    } else connect()
  }

  function fallback(error) {
    speculative.delete(root)
    cancel = null
    if (error) console.warn('纸上剧场预制图不可用，回退到本地绘制', template, error)
    root.removeAttribute('aria-busy')
    loadLocally()
  }

  // 外圈仅允许预制图加载。进入内圈才参加首帧调度、分配显示画布与绑定事件。
  function stage(plates, photo, shared, artwork) {
    const releasePlates = relinquish || (() => {
      if (plates) for (const plate of Object.values(plates)) plate?.close?.()
    })
    staged = () => {
      staged = null
      const unschedule = schedulePaint(() => connect(plates, photo, shared, artwork), visible)
      cancel = () => {
        unschedule()
        releasePlates()
      }
    }
    cancel = releasePlates
    if (near) staged()
  }

  function show() {
    forget(parked)
    clearTimeout(releaseTimer)
    if (near && staged) return staged()
    if (instance || cancel || localRequest) return
    if (template === 'phone' && hasPhoneTile(props.skin)) {
      if (near) cancel = schedulePaint(() => connect(), visible)
      return
    }
    activeScale = plateScale(template, initialWidth || root.getBoundingClientRect?.().width || width)
    if (!canPrepare()) {
      if (near) {
        if (props) props.plateScale = activeScale
        cancel = schedulePaint(() => loadLocally(), visible)
      }
      return
    }
    root.setAttribute('aria-busy', 'true')
    placeholder.textContent = '正在绘制' + (block.item.name || '道具') + '…'
    frames ??= createFrames(root, inView)
    if (!props) {
      activePart = template === 'letter'
        ? (progress.get() === 'read' ? 'open' : 'closed')
        : template === 'map'
          ? (progress.get() ? 'full' : 'cover')
          : undefined
      if (template === 'polaroid' && block.image?.src) {
        const photoReq = loadTextureImage(block.image.src)
        relinquish = acquireEngraving({ ...options, part: activePart, scale: activeScale }, (plates, _, shared) => {
          photoReq.then(img => {
            if (!disposed) stage(plates, img, shared)
          })
        }, fallback, visible)
      } else {
        relinquish = acquireEngraving({ ...options, part: activePart, scale: activeScale }, stage, fallback, visible)
      }
      cancel = relinquish
    } else {
      props.plateScale = activeScale
      cancel = prepare(options, (plates, artwork) => stage(plates, null, false, artwork), error => {
        if (near) fallback(error)
        else release()
      }, visible)
    }
  }

  const parked = {
    take(prepared, key = '') {
      const ownKey = template === 'ticket'
        ? JSON.stringify([block.fields?.slice(0, 3), options.skin?.header, options.skin?.sub, options.skin?.stamp])
        : ''
      if (edition !== prepared || ownKey !== key || !instance?.restCanvas) return
      const canvas = instance.restCanvas()
      if (!canvas) return
      unload(true)
      return canvas
    },
    unload,
  }

  function unload(keepCanvas = false) {
    forget(parked)
    clearTimeout(releaseTimer)
    if (!instance) return
    const height = keepCanvas && lastHeight ? Math.round(lastHeight) : root.offsetHeight
    placeholder.style.height = Math.max(0, height - bar) + 'px'
    placeholder.style.aspectRatio = ''
    release(keepCanvas)
    root.replaceChildren(placeholder)
  }

  function visibility(entry) {
    inView = entry.boundingClientRect.bottom > 0 && entry.boundingClientRect.top < innerHeight
    initialWidth = Math.min(width, entry.boundingClientRect.width)
    lastHeight = entry.boundingClientRect.height
    // 两个观察器的首次通知顺序不固定，初始离屏不代表刚离开内圈。
    if (!near && !entry.isIntersecting) return
    near = entry.isIntersecting
    if (near) {
      speculative.delete(root)
      show()
    } else if (cancel || (localRequest && !instance)) {
      release()
      root.removeAttribute('aria-busy')
    } else if (instance) {
      // 短暂回滚保留状态，但快速滑动时限制整个阅读器的离屏画布数。
      forget(parked)
      parked.pixels = 0
      const display = root.firstElementChild?.shadowRoot || root
      for (const canvas of display.querySelectorAll('canvas')) parked.pixels += canvas.width * canvas.height
      retained.add(parked)
      retainedPixels += parked.pixels
      clearTimeout(releaseTimer)
      releaseTimer = setTimeout(unload, 5000)
    }
  }

  if (typeof IntersectionObserver === 'function') {
    proximity ||= new IntersectionObserver(entries => {
      for (const entry of entries) nearby.get(entry.target)?.visibility(entry)
      // 回滚时先让同批重新入场的实例退出回收队列，避免刚回到屏幕就被淘汰。
      while (retained.size > 2 || retainedPixels > retainedPixelLimit) retained.values().next().value.unload()
    }, { rootMargin: '350px 0px' })
    horizon ||= new IntersectionObserver(entries => {
      // 同一批内外圈通知顺序不固定。可见项先取得线程，下一帧再试加载。
      const entering = []
      for (const entry of entries) {
        const target = nearby.get(entry.target)
        if (!target) continue
        target.latest = entry
        if (entry.isIntersecting) entering.push(entry)
        else target.prefetch(entry)
      }
      if (entering.length) requestAnimationFrame(() => {
        for (const entry of entering) {
          const target = nearby.get(entry.target)
          if (target?.latest === entry) target.prefetch(entry)
        }
      })
    }, { rootMargin: '1200px 0px' })
    function prefetch(entry) {
      if (near || instance || disposed) return
      inView = false
      if (entry.isIntersecting) {
        if (speculative.size >= 2) return
        show()
        if (cancel) speculative.add(root)
      } else if (cancel) {
        release()
        root.removeAttribute('aria-busy')
      }
    }
    nearby.set(root, { visibility, prefetch })
    horizon.observe(root)
    proximity.observe(root)
  } else {
    near = true
    show()
  }
  return {
    root,
    // 雾港印版的颜色由纸张决定，阅读主题只改变外层 CSS。
    themeIndependent: !props,
    dispose() {
      disposed = true
      horizon?.unobserve(root)
      proximity?.unobserve(root)
      nearby.delete(root)
      forget(parked)
      clearTimeout(releaseTimer)
      release()
    },
  }
}
