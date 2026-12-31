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
  const { template, skin, emblem, labels } = block.item
  if (Object.hasOwn(universal, template)) return true
  if (!Object.hasOwn(engravings, template)) return false
  // 自定义底图与其他版式继续读取旧版换皮配置。
  if (block.image && template !== 'polaroid') return false
  const props = block.props || {}
  const defaults = {
    letter: ['tern', '私人信笺'],
    ticket: ['anchor', '雾港轮渡公司'],
    telegram: ['star', '雾港电报局'],
    map: ['compass', '雾港航海图'],
    diary: ['compass', '私人手记'],
    polaroid: ['star', 'INSTANT FILM'],
  }
  const [badge, title] = defaults[template]
  const customTitle = (props.header || labels?.header || title) !== title
  return (
    (props.skin || skin || 'vintage-cream') === (template === 'map' ? 'antique-vellum' : 'vintage-cream') &&
    (props.emblem || emblem || badge) === badge &&
    (!customTitle || ['ticket', 'telegram', 'diary', 'map'].includes(template)) &&
    !props.accent
  )
}

function universalProps({ block, progress, readingMode, dark, plain }) {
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
  return {
    fields: fields.map((text) => text.replaceAll('\\n', '\n')),
    skin: { preset, emblem: props.emblem || item.emblem, labels },
    mode: readingMode,
    dark,
    plain,
    reducedMotion: isReducedMotion(),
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
  let initialWidth, lastHeight, edition, inView = true, near = false, staged
  const visible = () => frames?.visible ?? inView
  let instance, cancel, images, releaseTimer, localRequest, relinquish, frames

  function connect(prepared, photo, shared = false) {
    if (disposed) return
    frames ??= createFrames(root, inView)
    if (props) {
      root.replaceChildren()
      instance = universal[template](root, {
        ...props,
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
      let surface
      if (prepared && !progress.get()) {
        for (const parked of retained) {
          surface = parked.take(prepared)
          if (surface) break
        }
      }
      instance = engravings[template](host, { ...options, prepared, photo, frames, surface, initialWidth, shared })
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
        if (localRequest === request) connect(null, img)
      })
    } else connect()
  }

  function fallback(error) {
    speculative.delete(root)
    cancel = null
    if (error) console.warn('纸上剧场后台绘制不可用', template, error)
    root.removeAttribute('aria-busy')
    if (props) {
      connect()
      return
    }
    placeholder.replaceChildren(
      createEl('button', {
        type: 'button',
        text: '点击加载' + (block.item.name || '道具'),
        onClick: loadLocally,
      }),
    )
  }

  // 外圈仅允许后台制版。进入内圈才参加首帧调度、分配显示画布与绑定事件。
  function stage(plates, photo, shared) {
    const releasePlates = relinquish || (() => {
      for (const plate of Object.values(plates)) plate?.close?.()
    })
    staged = () => {
      staged = null
      const unschedule = schedulePaint(() => connect(plates, photo, shared), visible)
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
    if (!canPrepare()) {
      if (near) fallback()
      return
    }
    root.setAttribute('aria-busy', 'true')
    placeholder.textContent = '正在绘制' + (block.item.name || '道具') + '…'
    frames ??= createFrames(root, inView)
    if (!props && template !== 'polaroid') {
      relinquish = acquireEngraving(options, stage, fallback, visible)
      cancel = relinquish
    } else {
      cancel = prepare(options, stage, error => {
        if (near) fallback(error)
        else release()
      }, visible)
    }
  }

  const parked = {
    take(prepared) {
      if (edition !== prepared || !instance?.restCanvas) return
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
