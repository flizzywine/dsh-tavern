import { createEl, loadTextureImage, isReducedMotion } from '../surface.js'
import { engravings } from './engravings.js'
import { createFrames } from './frames.js'
import { acquireEngraving, canPrepare, prepare } from './prepare.js'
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
const retained = new Set()
let proximity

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
  let instance, cancel, images, releaseTimer, localRequest, relinquish, frames

  function connect(prepared, photo) {
    if (disposed) return
    if (props) {
      root.replaceChildren()
      instance = universal[template](root, {
        ...props,
        prepared,
        onStateChange(value) {
          props.state = value
          progress.set(JSON.stringify(value))
        },
      })
    } else {
      const host = createEl('div')
      frames = createFrames(root)
      if (!relinquish) images = prepared
      instance = engravings[template](host, { ...options, prepared, photo, frames })
      root.replaceChildren(host)
      instance.connectedCallback()
    }
    root.removeAttribute('aria-busy')
    cancel = null
  }

  function release() {
    localRequest = null
    cancel?.()
    cancel = null
    instance?.dispose?.()
    instance?.disconnectedCallback?.()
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

  function show() {
    retained.delete(unload)
    clearTimeout(releaseTimer)
    if (instance || cancel || localRequest) return
    if (template === 'phone' && hasPhoneTile(props.skin)) {
      connect()
      return
    }
    if (!canPrepare()) {
      fallback()
      return
    }
    root.setAttribute('aria-busy', 'true')
    placeholder.textContent = '正在绘制' + (block.item.name || '道具') + '…'
    if (!props && template !== 'polaroid') {
      relinquish = acquireEngraving(options, connect, fallback)
      cancel = relinquish
    } else cancel = prepare(options, connect, fallback)
  }

  function unload() {
    retained.delete(unload)
    clearTimeout(releaseTimer)
    if (!instance) return
    placeholder.style.height = Math.max(0, root.offsetHeight - bar) + 'px'
    placeholder.style.aspectRatio = ''
    release()
    root.replaceChildren(placeholder)
  }

  function visibility(visible) {
    if (visible) show()
    else if (cancel || (localRequest && !instance)) {
      release()
      root.removeAttribute('aria-busy')
    } else if (instance) {
      // 短暂回滚保留状态，但快速滑动时限制整个阅读器的离屏画布数。
      retained.add(unload)
      if (retained.size > 2) retained.values().next().value()
      clearTimeout(releaseTimer)
      releaseTimer = setTimeout(unload, 5000)
    }
  }

  if (typeof IntersectionObserver === 'function') {
    proximity ||= new IntersectionObserver(entries => {
      for (const entry of entries) nearby.get(entry.target)?.(entry.isIntersecting)
    }, { rootMargin: '350px 0px' })
    nearby.set(root, visibility)
    proximity.observe(root)
  } else show()
  return {
    root,
    // 雾港印版的颜色由纸张决定，阅读主题只改变外层 CSS。
    themeIndependent: !props,
    dispose() {
      disposed = true
      proximity?.unobserve(root)
      nearby.delete(root)
      retained.delete(unload)
      clearTimeout(releaseTimer)
      release()
    },
  }
}
