import { decodeMedia, imageKind } from '../../packages/dsh-asset-library/lib/pack-v2/media.js'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  templates,
  effects,
  SCENES,
  ART_LIST_TEMPLATES,
  FIXED_IMAGE_TEMPLATES,
  EFFECT_TEMPLATES,
  INTERACTIVE_TEMPLATES,
  SKIN_PRESETS,
  EMBLEM_PRESETS,
  fieldBounds,
  compileReading,
  applyItemEdits,
  customGroup
} from './contract.js'
import { validateShortId } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import { assetContent } from '../../packages/dsh-presentation-protocol/src/asset-variant-content.js'

const hash = text => createHash('sha256').update(text).digest('hex')
const local = file => readFile(new URL(file, import.meta.url))
const harborManifest = JSON.parse(await local('reading.json'))
const basicManifest = JSON.parse(await local('basic.json'))
const filename = card => 'paper-theater/' + hash(card) + '.json'
const field = s => typeof s === 'string' && s.trim() === s && !!s && !/[【】｜|\r\n]/.test(s)
const check = (ok, message) => { if (!ok) throw new Error(message) }
const accessible = (files, name) => typeof name === 'string' && /^(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp|riv)$/.test(name) && files.has(name)

const DEFAULT_SELECTED = [
  'harbor/coast-etch',
  'harbor/lighthouse-night',
  'harbor/wax-letter',
  'harbor/postcard',
  'harbor/ferry-ticket',
  'harbor/secret-telegram',
  'harbor/antique-map',
  'harbor/private-diary',
  'harbor/coast-heading',
  'harbor/initial',
  'harbor/bird-note',
  'paper/chapter-rule'
]

const HARBOR_DESC = '海岸版画、灯塔夜景、火漆信封、明信片、船票、密电、航海图、手记、章首与旁注。'
const BASIC_DESC = '适合大多数故事的便签、老照片、引文和章节分隔线。'

function sanitizeLabels(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out = {}
  for (const k of ['header', 'sub', 'stamp', 'tape']) {
    if (typeof raw[k] === 'string' && raw[k].trim() && !/[\r\n]/.test(raw[k])) out[k] = raw[k].trim().slice(0, 48)
  }
  return Object.keys(out).length ? out : undefined
}

function sanitizePins(raw) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  for (const pin of raw.slice(0, 16)) {
    if (!pin || typeof pin !== 'object') continue
    const name = typeof pin.name === 'string' ? pin.name.trim() : ''
    if (!name || !Number.isFinite(pin.x) || !Number.isFinite(pin.y)) continue
    if (pin.x < 0 || pin.x > 1 || pin.y < 0 || pin.y > 1) continue
    out.push({ name: name.slice(0, 32), x: pin.x, y: pin.y })
  }
  return out.length ? out : undefined
}

// 仅投影已知字段；reading.json 中的相对路径不会直接变成 URL 或宿主文件路径。
export function readingGroup(data, id, name, files, url, desc = '') {
  check(data?.format === 'dsh.paper-theater/1' && Array.isArray(data.items) && data.items.length, '阅读清单格式无效')
  const images = new Map(), ids = new Set(), words = new Set()
  for (const image of data.images || []) {
    validateShortId(image.id)
    check(!images.has(image.id) && field(image.name) && image.alt?.trim() && Number.isInteger(image.width) && image.width > 0 &&
      Number.isInteger(image.height) && image.height > 0 && accessible(files, image.path) && !image.path.endsWith('.riv'), '插画缺失或格式错误：' + image.id)
    const aliases = image.aliases || []
    check(Array.isArray(aliases) && aliases.every(field), '画面别名无效')
    const focus = image.focus || [0.5, 0.5]
    check(Array.isArray(focus) && focus.length === 2 && focus.every(n => Number.isFinite(n) && n >= 0 && n <= 1), '焦点无效')
    images.set(image.id, { id: image.id, name: image.name, aliases, alt: image.alt, width: image.width, height: image.height, focus, src: url(image.path) })
  }
  const lookup = key => {
    check(images.has(key), '找不到图片：' + key)
    return images.get(key)
  }
  const items = data.items.map(x => {
    validateShortId(x.id)
    const t = x.template
    check(!ids.has(x.id) && Object.hasOwn(templates, t) && x.name?.trim(), '重复 ID 或无效模板：' + x.id)
    ids.add(x.id)
    const item = { id: x.id, group: id, key: id + '/' + x.id, template: t, name: x.name }
    if (t === 'dropcap') return item
    const aliases = x.aliases ?? []
    const bounds = fieldBounds(t)
    check(Array.isArray(aliases) && Array.isArray(x.sample) && x.sample.length >= bounds.min && x.sample.length <= bounds.max && x.sample.every(field), '示例字段错误：' + x.id)
    for (const word of [x.trigger, ...aliases]) {
      check(field(word) && !words.has(word), '无效或重复触发词：' + word)
      words.add(word)
    }
    check(!x.note || typeof x.note === 'string' && !/[\r\n]/.test(x.note), '使用说明须为单行')
    Object.assign(item, { trigger: x.trigger, aliases, sample: x.sample, note: x.note || '' })
    if (INTERACTIVE_TEMPLATES.includes(t)) {
      if (x.skin) {
        check(Object.hasOwn(SKIN_PRESETS, x.skin), '未知材质风格：' + x.skin)
        item.skin = x.skin
      }
      if (x.emblem) {
        check(Object.hasOwn(EMBLEM_PRESETS, x.emblem), '未知徽章：' + x.emblem)
        item.emblem = x.emblem
      }
      const labels = sanitizeLabels(x.labels)
      if (labels) item.labels = labels
      const pins = sanitizePins(x.pins)
      if (pins) item.pins = pins
    }
    if (ART_LIST_TEMPLATES.includes(t)) {
      const names = new Set()
      item.art = x.art.map(lookup)
      item.artIds = [...x.art]
      for (const image of item.art) for (const label of [image.name, ...image.aliases]) {
        check(!names.has(label), '画面名冲突：' + label)
        names.add(label)
      }
      check(names.has(x.sample[0]), '示例画面不存在：' + x.id)
    } else if (x.image && FIXED_IMAGE_TEMPLATES.includes(t)) {
      item.image = lookup(x.image)
      item.imageId = x.image
    }
    if (['float-start', 'float-end'].includes(x.placement)) item.placement = x.placement
    if (t === 'divider') item.ornament = x.ornament === 'wave' ? 'wave' : x.ornament === 'star' ? 'star' : 'line'
    if (x.effect) {
      check(EFFECT_TEMPLATES.includes(t) && Object.hasOwn(effects, x.effect), '未知画面动效')
      item.effect = x.effect
      if (x.effect === 'rive') {
        check(accessible(files, x.rive) && x.rive.endsWith('.riv'), '缺少 Rive 文件')
        item.rive = url(x.rive)
        if (field(x.stateMachine)) item.stateMachine = x.stateMachine
      }
    }
    return item
  })
  return { id, name, desc, items }
}

function collectArtMap(manifests, registerBuiltin) {
  const artMap = new Map()
  for (const manifest of manifests) {
    for (const img of manifest.images || []) {
      if (artMap.has(img.id)) continue
      artMap.set(img.id, {
        id: img.id,
        name: img.name,
        aliases: img.aliases || [],
        alt: img.alt,
        width: img.width,
        height: img.height,
        focus: img.focus || [0.5, 0.5],
        src: registerBuiltin(img.path)
      })
    }
  }
  return artMap
}

export function createPaperTheater({ store, cardFor, library, bindings }) {
  const mediaPath = (card, digest) => 'paper-theater/media/' + hash(card) + '/' + digest

  async function processMedia(entry, before, template, pending) {
    const out = {}
    for (const key of ['cover', 'animation']) {
      const file = entry[key]
      if (!file) continue
      const animation = key === 'animation'
      check(
        animation
          ? EFFECT_TEMPLATES.includes(template)
          : ART_LIST_TEMPLATES.includes(template) || FIXED_IMAGE_TEMPLATES.includes(template),
        '模板不支持该素材'
      )
      if (!file.upload) {
        check(before?.[key] && file.digest === before[key].digest, '素材已过期，请重新选择')
        out[key] = before[key]
      } else {
        const bytes = Buffer.from(file.upload, 'base64')
        check(bytes.length > 8 && bytes.length <= 8 * 1024 ** 2, '单个文件须在 8 MiB 以内')
        const digest = hash(bytes)
        if (animation) {
          check(bytes.subarray(0, 4).toString('hex') === '52495645', '请选择 Rive 动画文件')
          out.animation = { digest, mime: 'application/octet-stream' }
        } else {
          const ext = imageKind(bytes)
          check(ext, '仅支持 PNG、JPEG 和 WebP')
          const { width, height } = await decodeMedia(bytes, { ext, size: bytes.length })
          out.cover = { digest, mime: 'image/' + ext, width, height }
        }
        pending.set(digest, bytes)
      }
    }
    return out
  }

  function validateArtIds(artIds, artMap) {
    check(Array.isArray(artIds), '可选画面列表无效')
    const seenNames = new Set(), out = []
    for (const artId of artIds) {
      check(artMap.has(artId), '找不到画面：' + artId)
      const img = artMap.get(artId)
      if (out.includes(artId)) continue
      for (const label of [img.name, ...(img.aliases || [])]) {
        check(!seenNames.has(label), '画面名冲突：' + label)
        seenNames.add(label)
      }
      out.push(artId)
    }
    return out
  }

  async function saveCustom(entries, previous, baseItems, artMap, pending) {
    const ids = new Set()
    const custom = []
    for (const x of entries) {
      validateShortId(x.id)
      const templateKey = x.template || baseItems.find(i => i.id === x.base)?.template
      const source = baseItems.find(i => (x.base ? i.id === x.base : i.template === templateKey) && i.trigger)
      const bounds = fieldBounds(source.template)
      check(source && !ids.has(x.id) && field(x.name) && field(x.trigger) &&
        Array.isArray(x.sample) && x.sample.length >= bounds.min && x.sample.length <= bounds.max && x.sample.every(field) &&
        typeof x.note === 'string' && !/[\r\n]/.test(x.note), '请检查名称、触发词和示例内容')
      ids.add(x.id)
      const before = previous.find(item => item.id === x.id)
      const inputAliases = Array.isArray(x.aliases) ? x.aliases : (before?.aliases || [])
      check(inputAliases.every(field), '别名格式无效')
      const keptTrigger = before?.trigger && before.trigger !== x.trigger ? before.trigger : null
      const aliases = [...new Set([...inputAliases, keptTrigger])].filter(a => a && a !== x.trigger)
      const item = {
        id: x.id,
        base: source.id,
        template: source.template,
        name: x.name,
        trigger: x.trigger,
        sample: [...x.sample],
        note: x.note,
        aliases
      }
      if (INTERACTIVE_TEMPLATES.includes(source.template)) {
        if (x.skin && Object.hasOwn(SKIN_PRESETS, x.skin)) item.skin = x.skin
        else if (before?.skin && Object.hasOwn(SKIN_PRESETS, before.skin)) item.skin = before.skin
        if (x.emblem && Object.hasOwn(EMBLEM_PRESETS, x.emblem)) item.emblem = x.emblem
        else if (before?.emblem && Object.hasOwn(EMBLEM_PRESETS, before.emblem)) item.emblem = before.emblem
        const labels = sanitizeLabels(x.labels ?? before?.labels)
        if (labels) item.labels = labels
        const pins = sanitizePins(x.pins ?? before?.pins)
        if (pins) item.pins = pins
      }
      if (['block', 'float-start', 'float-end'].includes(x.placement)) item.placement = x.placement
      if (source.template === 'divider' && ['line', 'star', 'wave'].includes(x.ornament)) item.ornament = x.ornament
      const media = await processMedia(x, before, source.template, pending)
      Object.assign(item, media)
      if (!item.cover && ART_LIST_TEMPLATES.includes(source.template)) {
        const artIds = x.artIds?.length ? validateArtIds(x.artIds, artMap) : (source.artIds || [])
        item.artIds = artIds
        const artList = artIds.map(id => artMap.get(id)).filter(Boolean)
        check(artList.length && artList.some(a => a.name === x.sample[0] || a.aliases?.includes(x.sample[0])), '请选择已有画面或上传插画')
      } else if (!item.cover && FIXED_IMAGE_TEMPLATES.includes(source.template) && typeof x.imageId === 'string') {
        check(!x.imageId || artMap.has(x.imageId), '找不到图片：' + x.imageId)
        item.imageId = x.imageId
      }
      if (item.animation && field(x.stateMachine)) item.stateMachine = x.stateMachine
      else if (x.effect && Object.hasOwn(effects, x.effect) && EFFECT_TEMPLATES.includes(source.template) && (x.effect !== 'rive' || item.animation)) {
        item.effect = x.effect
      }
      custom.push(item)
    }
    return custom
  }

  async function saveEdits(rawEdits, previousEdits, editableItems, artMap, pending) {
    if (!rawEdits || typeof rawEdits !== 'object') return {}
    const byKey = new Map(editableItems.map(item => [item.key, item]))
    const edits = {}
    for (const [itemKey, x] of Object.entries(rawEdits)) {
      if (!x || typeof x !== 'object') continue
      const source = byKey.get(itemKey)
      check(source && source.template !== 'dropcap', '无法编辑该组件：' + itemKey)
      const before = previousEdits?.[itemKey]
      const edit = {}
      const name = typeof x.name === 'string' ? x.name : source.name
      const trigger = typeof x.trigger === 'string' ? x.trigger : source.trigger
      const sample = Array.isArray(x.sample) ? x.sample : source.sample
      const note = typeof x.note === 'string' ? x.note : source.note
      const bounds = fieldBounds(source.template)
      check(field(name) && field(trigger) &&
        Array.isArray(sample) && sample.length >= bounds.min && sample.length <= bounds.max && sample.every(field) &&
        typeof note === 'string' && !/[\r\n]/.test(note), '请检查名称、触发词和示例内容')
      edit.name = name
      edit.trigger = trigger
      edit.sample = [...sample]
      edit.note = note
      if (INTERACTIVE_TEMPLATES.includes(source.template)) {
        if (x.skin && Object.hasOwn(SKIN_PRESETS, x.skin)) edit.skin = x.skin
        else if (before?.skin && Object.hasOwn(SKIN_PRESETS, before.skin)) edit.skin = before.skin
        if (x.emblem && Object.hasOwn(EMBLEM_PRESETS, x.emblem)) edit.emblem = x.emblem
        else if (before?.emblem && Object.hasOwn(EMBLEM_PRESETS, before.emblem)) edit.emblem = before.emblem
        const labels = sanitizeLabels(x.labels ?? before?.labels)
        if (labels) edit.labels = labels
        const pins = sanitizePins(x.pins ?? before?.pins)
        if (pins) edit.pins = pins
      }
      const inputAliases = Array.isArray(x.aliases) ? x.aliases : (before?.aliases || source.aliases || [])
      check(inputAliases.every(field), '别名格式无效')
      const oldTriggers = [source.trigger !== trigger ? source.trigger : null, before?.trigger && before.trigger !== trigger ? before.trigger : null]
      edit.aliases = [...new Set([...inputAliases, ...oldTriggers])].filter(a => a && a !== trigger)
      const media = await processMedia(x, before, source.template, pending)
      Object.assign(edit, media)
      if (!edit.cover && ART_LIST_TEMPLATES.includes(source.template) && Array.isArray(x.artIds) && x.artIds.length) {
        edit.artIds = validateArtIds(x.artIds, artMap)
        const artList = edit.artIds.map(id => artMap.get(id)).filter(Boolean)
        check(artList.some(a => a.name === edit.sample[0] || a.aliases?.includes(edit.sample[0])), '示例画面不在已选画面中')
      } else if (!edit.cover && FIXED_IMAGE_TEMPLATES.includes(source.template) && typeof x.imageId === 'string') {
        check(!x.imageId || artMap.has(x.imageId), '找不到图片：' + x.imageId)
        edit.imageId = x.imageId
      }
      if (edit.animation && field(x.stateMachine)) edit.stateMachine = x.stateMachine
      else if (x.effect && Object.hasOwn(effects, x.effect) && EFFECT_TEMPLATES.includes(source.template) && (x.effect !== 'rive' || edit.animation || source.rive)) {
        edit.effect = x.effect
      }
      edits[itemKey] = edit
    }
    return edits
  }

  async function catalog(card, sessionId, saved) {
    const resources = new Map(), issues = []
    function register(group, revision, file, read) {
      const key = hash(JSON.stringify([card, group, revision, file]))
      resources.set(key, read)
      return '/api/dsh-tavern/paper-media?sessionId=' + encodeURIComponent(sessionId) + '&key=' + key
    }
    const builtImage = file => register('builtin', 1, file, async () => ({ bytes: await local(file), mime: 'image/webp' }))
    const artMap = collectArtMap([harborManifest, basicManifest], builtImage)
    const harbor = readingGroup(harborManifest, 'harbor', '雾港手记', new Set(harborManifest.images.map(i => i.path)), builtImage, HARBOR_DESC)
    const paper = readingGroup(basicManifest, 'paper', '基础组件', new Set(basicManifest.images.map(i => i.path)), builtImage, BASIC_DESC)
    const baseItems = [...harbor.items, ...paper.items]

    const resolveCustom = file => register('custom', 1, file.digest, async () => {
      const bytes = await store.readBytes(mediaPath(card, file.digest))
      return bytes && { bytes, mime: file.mime }
    })

    const externalGroups = []
    const service = library()
    if (service) {
      for (const packId of await bindings(card)) {
        const pack = await service.getPackSnapshot({ packId, readOnly: true }).catch(() => null)
        if (!pack) continue
        for (const asset of pack.manifest.assets) {
          if (asset.kind !== 'other' || !asset.enabled) continue
          const { entry, bundleKey } = assetContent(asset)
          if (entry !== 'reading.json') continue
          const prefix = 'bundles/' + bundleKey + '/', id = packId + '/' + asset.id
          const files = new Map(pack.manifest.files.filter(f => f.path.startsWith(prefix)).map(f => [f.path.slice(prefix.length), f]))
          const read = file => service.readOtherFile({ packId, bundleKey, file, expectedRevision: pack.revision })
          try {
            check(files.get(entry)?.size <= 512 * 1024, '清单缺失或超过 512 KiB')
            const data = JSON.parse(Buffer.from((await read(entry)).bytes).toString('utf8'))
            if (!data?.format?.startsWith('dsh.paper-theater/')) continue
            externalGroups.push(readingGroup(data, id, asset.name, files, file => register(id, pack.revision, file, () => read(file)), asset.description || ''))
          } catch (error) {
            issues.push(asset.name + ' · ' + error.message)
          }
        }
      }
    }

    const custom = saved?.custom || []
    const edits = saved?.edits || {}
    const rawEditable = [harbor, paper, ...externalGroups]
    const editedGroups = applyItemEdits(rawEditable, edits, artMap, resolveCustom)
    const customGrp = customGroup(baseItems, artMap, custom, resolveCustom)
    const groups = [editedGroups[0], editedGroups[1], customGrp, ...editedGroups.slice(2)]

    const choice = saved || { enabled: false, selected: DEFAULT_SELECTED, off: [], overrides: {}, revision: 0 }
    const view = {
      card,
      art: [...artMap.values()],
      scenes: SCENES,
      custom,
      edits,
      groups,
      issues,
      revision: choice.revision || 0,
      enabled: Boolean(choice.enabled),
      selected: Array.isArray(choice.selected) ? choice.selected : DEFAULT_SELECTED,
      off: Array.isArray(choice.off) ? choice.off : [],
      overrides: choice.overrides || {}
    }
    return { view, resources, rawEditable, baseItems, artMap }
  }

  async function read(sessionId) {
    const card = sessionId && await cardFor(sessionId)
    check(card, '请先选择人物卡')
    return catalog(card, sessionId, await store.readJson(filename(card)))
  }

  async function request(args) {
    const { sessionId, op } = args
    const { view, rawEditable, baseItems, artMap } = await read(sessionId)
    if (op === 'read') return view
    check(op === 'save' && view.card === args.card && typeof args.enabled === 'boolean', '人物卡已改变')
    check(args.revision === view.revision && Array.isArray(args.selected) && Array.isArray(args.off), '设置已变更，请重新打开')
    const pending = new Map()
    const custom = await saveCustom(args.custom ?? view.custom, view.custom, baseItems, artMap, pending)
    const editableItems = rawEditable.flatMap(g => g.items)
    const edits = await saveEdits(args.edits ?? view.edits, view.edits, editableItems, artMap, pending)
    check(JSON.stringify({ custom, edits }).length <= 1024 * 1024, '本卡清单过大')
    const editedGroups = applyItemEdits(rawEditable, edits, artMap, () => null)
    const customGrp = customGroup(baseItems, artMap, custom, () => null)
    const groups = [editedGroups[0], editedGroups[1], customGrp, ...editedGroups.slice(2)]
    const items = groups.flatMap(g => g.items)
    const selected = new Set(args.selected), off = new Set(args.off)
    const overrides = {}
    for (const item of items) {
      const effect = args.overrides?.[item.key]
      if (effect && Object.hasOwn(effects, effect) && (effect !== 'rive' || item.rive) && EFFECT_TEMPLATES.includes(item.template)) {
        overrides[item.key] = effect
      }
    }
    const next = {
      custom,
      edits,
      enabled: args.enabled,
      selected: items.filter(i => selected.has(i.key)).map(i => i.key),
      off: groups.filter(g => off.has(g.id)).map(g => g.id),
      overrides,
      revision: view.revision + 1
    }
    const { conflicts } = compileReading({ ...view, ...next, groups })
    check(!conflicts.length, '触发词重复，请只选择一项：' + conflicts.join('、'))
    for (const [digest, bytes] of pending) await store.writeBytes(mediaPath(view.card, digest), bytes)
    await store.updateJson(filename(view.card), current => {
      check((current?.revision || 0) === args.revision && args.revision === view.revision, '设置已在别处修改，请重新打开')
      return next
    })
    const fresh = (await catalog(view.card, sessionId, next)).view
    return { revision: next.revision, view: fresh }
  }

  async function append(assembly, card) {
    if (!card) return
    try {
      const saved = await store.readJson(filename(card))
      if (saved?.enabled) publish(assembly, compileReading((await catalog(card, '', saved)).view).prompt)
    } catch (error) {
      console.warn('纸上剧场本轮未加载', error.code || 'INVALID_CATALOG')
    }
  }

  function publish(assembly, text) {
    if (text) assembly.sections = [...(assembly.sections || []), { name: 'tavern:paper-theater', text, interpolate: false }]
  }

  async function previewPage() {
    const [css, script] = await Promise.all([
      local('../client-assets/paper.css').then(buf => buf.toString('utf8')),
      local('./preview-bundle.js').then(buf => buf.toString('utf8'))
    ])
    const safeCss = css.replace(/<\/style/gi, '<\\/style')
    const safeScript = script.replace(/<\/script/gi, '<\\/script')
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}' + safeCss + '</style>'
      + '</head><body><div id="root"></div><script>' + safeScript + '</script></body></html>'
  }

  return {
    request,
    append,
    previewPage,
    async media(sessionId, key) {
      const { resources } = await read(sessionId)
      return resources.get(key)?.()
    }
  }
}
