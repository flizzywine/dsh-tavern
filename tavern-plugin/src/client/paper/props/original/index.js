import { createEl, loadTextureImage, isReducedMotion } from '../surface.js'
import { create as letter } from './letter.js'
import { create as ticket } from './ticket.js'
import { create as telegram } from './telegram.js'
import { create as map } from './map.js'
import { create as diary } from './diary.js'
import { create as polaroid } from './polaroid.js'
import { mountComponent as archive } from './archive.js'
import { mountComponent as newspaper } from './newspaper.js'
import { mountComponent as scroll } from './scroll.js'
import { mountComponent as watch } from './watch.js'
import { mountComponent as tarot } from './tarot.js'
import { mountComponent as receipt } from './receipt.js'
import { mountComponent as phone } from './phone.js'
import { mountComponent as vitals } from './vitals.js'

const engravings = { letter, ticket, telegram, map, diary, polaroid }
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

function mountUniversal(root, { block, progress, readingMode, dark, plain }) {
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
  return universal[item.template](root, {
    fields: fields.map((text) => text.replaceAll('\\n', '\n')),
    skin: { preset, emblem: props.emblem || item.emblem, labels },
    mode: readingMode,
    dark,
    plain,
    reducedMotion: isReducedMotion(),
    state,
    onStateChange: (value) => progress.set(JSON.stringify(value)),
  })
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
  if (Object.hasOwn(universal, template)) {
    const handle = mountUniversal(root, options)
    return { root, dispose: () => handle.dispose() }
  }
  const host = createEl('div')
  root.append(host)
  let instance,
    disposed = false
  const connect = (photo) => {
    if (disposed) return
    instance = engravings[template](host, { ...options, photo })
    instance.connectedCallback()
  }
  if (template === 'polaroid' && block.image?.src) {
    loadTextureImage(block.image.src).then(connect)
  } else connect()
  return {
    root,
    dispose() {
      disposed = true
      instance?.disconnectedCallback()
    },
  }
}
