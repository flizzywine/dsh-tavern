import { decodeMedia, imageKind } from '../../packages/dsh-asset-library/lib/pack-v2/media.js'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  templates,
  effects,
  SCENES,
  ART_LIST_TEMPLATES,
  FIXED_IMAGE_TEMPLATES,
  EFFECT_TEMPLATES,
  INTERACTIVE_TEMPLATES,
  skinOptions,
  EMBLEM_PRESETS,
  fieldBounds,
  compileReading,
  applyItemEdits,
  customGroup
} from './contract.js'
import { validateShortId } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import { assetContent } from '../../packages/dsh-presentation-protocol/src/asset-variant-content.js'
import {
  PAPER_PACK_FORMAT,
  PAPER_PACK_LIMITS,
  PAPER_READING_FORMAT,
  readingGroup,
  sanitizeLabels,
  sanitizePins,
  slugifyPackId,
  validatePackMeta,
  packPaperTheaterArchive,
  unpackPaperTheaterArchive
} from './pack.js'
import { createPaperWidgetStore } from './widget-store.js'
import { auditWidgetHtml, buildWidgetTexturePrompt, WIDGET_EMBLEM_PRESETS } from './widget-prompt.js'
import { createPrintsPackManager } from './prints-pack.js'

export { readingGroup }

const hash = text => createHash('sha256').update(text).digest('hex')
const local = file => readFile(new URL(file, import.meta.url))
const harborManifest = JSON.parse(await local('reading.json'))
const basicManifest = JSON.parse(await local('basic.json'))
const filename = card => 'paper-theater/' + hash(card) + '.json'
const field = s => typeof s === 'string' && s.trim() === s && !!s && !/[【】｜|\r\n]/.test(s)
const check = (ok, message) => { if (!ok) throw new Error(message) }
const MAX_PENDING_IMPORTS = 8
const PENDING_IMPORT_TTL_MS = 15 * 60 * 1000
const MEDIA_KEY_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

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
const BASIC_DESC = '便签、照片、档案袋、报纸、卷轴、怀表、塔罗牌、小票、手机聊天、体征监护仪和排版组件。'

function mediaKeyFromSrc(src) {
  if (typeof src !== 'string' || !src.includes('/api/dsh-tavern/paper-media?')) return ''
  try {
    return new URL(src, 'http://localhost').searchParams.get('key') || ''
  } catch {
    return ''
  }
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

export function createPaperTheater({ store, cardFor, library, ensureLibrary, bindings, bindPack, getAssetGeneration, printsFetch, printsSources }) {
  const mediaPath = (card, digest) => 'paper-theater/media/' + hash(card) + '/' + digest
  const widgetStore = createPaperWidgetStore({ store })
  const printsPack = createPrintsPackManager({
    store,
    readBundled: name => local('prints/' + name).catch(() => null),
    ...(typeof printsFetch === 'function' ? { fetchImpl: printsFetch } : {}),
    ...(Array.isArray(printsSources) ? { sources: printsSources } : {})
  })
  const pendingImports = new Map()

  async function generateWidgetTexture({ prompt, width = 768, height = 768, background = 'opaque', slotKey = 'body' } = {}) {
    const gen = typeof getAssetGeneration === 'function' ? getAssetGeneration() : null
    check(gen && typeof gen.image === 'function', '当前环境未配置生图渠道，请先安装并启用配图插件')
    const w = Number.isInteger(Number(width)) ? Math.max(256, Math.min(2048, Number(width))) : 768
    const h = Number.isInteger(Number(height)) ? Math.max(256, Math.min(2048, Number(height))) : 768
    const bg = ['auto', 'opaque', 'transparent'].includes(background) ? background : 'opaque'
    const result = await gen.image({ prompt: buildWidgetTexturePrompt(prompt, bg), width: w, height: h, background: bg, promptPreset: 'no-style' })
    const bytes = Buffer.from(result.data)
    const mime = String(result.mediaType || 'image/png')
    const base64 = bytes.toString('base64')
    return {
      slotKey: String(slotKey || 'body'),
      mime,
      width: w,
      height: h,
      base64,
      dataUrl: `data:${mime};base64,${base64}`
    }
  }

  async function widgetTextureDataUrls(widget) {
    const out = {}
    for (const slot of widget?.textureSlots || []) {
      const digest = slot?.media?.digest
      if (!digest) continue
      const bytes = await widgetStore.readMedia(digest)
      if (!bytes) continue
      const mime = slot.media.mime || 'image/png'
      out[slot.key] = `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
    }
    return out
  }

  function sweepPendingImports() {
    const now = Date.now()
    for (const [id, entry] of pendingImports.entries()) {
      if (entry.expiresAt <= now) pendingImports.delete(id)
    }
  }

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
        if (x.skin && Object.hasOwn(skinOptions(source.template), x.skin)) item.skin = x.skin
        else if (before?.skin && Object.hasOwn(skinOptions(source.template), before.skin)) item.skin = before.skin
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
      const bounds = fieldBounds(source.template, source)
      check(field(name) && field(trigger) &&
        Array.isArray(sample) && sample.length >= bounds.min && sample.length <= bounds.max && sample.every(field) &&
        typeof note === 'string' && !/[\r\n]/.test(note), '请检查名称、触发词和示例内容')
      edit.name = name
      edit.trigger = trigger
      edit.sample = [...sample]
      edit.note = note
      if (source.template === 'widget') {
        const skinPresets = Array.isArray(source.skinPresets) ? source.skinPresets : []
        const skinCandidate = x.skin || before?.skin
        if (typeof skinCandidate === 'string' && (!skinPresets.length || skinPresets.some(p => p.key === skinCandidate || p.label === skinCandidate))) {
          edit.skin = skinCandidate
        }
        const emblemCandidate = x.emblem || before?.emblem
        if (typeof emblemCandidate === 'string' && Object.hasOwn(WIDGET_EMBLEM_PRESETS, emblemCandidate)) {
          edit.emblem = emblemCandidate
        }
        const labels = sanitizeLabels(x.labels ?? before?.labels)
        if (labels) edit.labels = labels
      } else if (INTERACTIVE_TEMPLATES.includes(source.template)) {
        if (x.skin && Object.hasOwn(skinOptions(source.template), x.skin)) edit.skin = x.skin
        else if (before?.skin && Object.hasOwn(skinOptions(source.template), before.skin)) edit.skin = before.skin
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
    const extraScenes = []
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
            check(files.get(entry)?.size <= PAPER_PACK_LIMITS.maxReadingJsonBytes, '清单缺失或超过 512 KiB')
            const data = JSON.parse(Buffer.from((await read(entry)).bytes).toString('utf8'))
            if (!data?.format?.startsWith('dsh.paper-theater/')) continue
            const group = readingGroup(data, id, asset.name, files, file => register(id, pack.revision, file, () => read(file)), asset.description || '')
            if (files.has('pack.json') && files.get('pack.json').size <= PAPER_PACK_LIMITS.maxPackJsonBytes) {
              try {
                const rawMeta = JSON.parse(Buffer.from((await read('pack.json')).bytes).toString('utf8'))
                if (rawMeta?.format === PAPER_PACK_FORMAT) {
                  const packMeta = validatePackMeta(rawMeta, data)
                  group.packMeta = {
                    id: packMeta.id,
                    name: packMeta.name,
                    ...(packMeta.description ? { description: packMeta.description } : {}),
                    ...(packMeta.version ? { version: packMeta.version } : {}),
                    ...(packMeta.author ? { author: packMeta.author } : {}),
                    ...(packMeta.license ? { license: packMeta.license } : {}),
                    ...(packMeta.defaults ? { defaults: packMeta.defaults } : {}),
                    ...(packMeta.scenes ? { scenes: packMeta.scenes } : {})
                  }
                  if (Array.isArray(packMeta.scenes)) {
                    for (const sc of packMeta.scenes) {
                      extraScenes.push({
                        id: id + ':' + sc.id,
                        title: sc.title,
                        shortTitle: sc.shortTitle || sc.title,
                        meta: sc.meta || packMeta.name,
                        text: sc.text
                      })
                    }
                  }
                }
              } catch {
                // pack.json 无效时不阻塞阅读组加载。
              }
            }
            externalGroups.push(group)
          } catch (error) {
            issues.push(asset.name + ' · ' + error.message)
          }
        }
      }
    }

    const studioWidgets = await widgetStore.listAllFull()
    const studioGroup = {
      id: 'studio',
      name: '小组件工坊',
      desc: '全局自定义物理互动小组件，可在任意人物卡中启用。',
      studio: true,
      items: studioWidgets.map(w => {
        const textures = {}
        const textureSlots = (w.textureSlots || []).map(slot => {
          const out = { key: slot.key, label: slot.label, description: slot.description || '' }
          if (slot.media?.digest) {
            const url = register('widget', w.version || 1, slot.media.digest, async () => {
              const bytes = await widgetStore.readMedia(slot.media.digest)
              return bytes && { bytes, mime: slot.media.mime || 'image/png' }
            })
            textures[slot.key] = url
            out.media = slot.media
            out.url = url
          }
          return out
        })
        return {
          id: w.id,
          group: 'studio',
          key: 'studio/' + w.id,
          template: 'widget',
          widgetId: w.id,
          widgetVersion: w.version || 1,
          name: w.name,
          trigger: w.trigger,
          aliases: w.aliases || [],
          note: w.note || '',
          sample: [...(w.sample || [])],
          fieldNames: [...(w.fieldNames || [])],
          minFields: w.minFields || 1,
          skinPresets: Array.isArray(w.skinPresets) ? w.skinPresets.map(p => ({ ...p })) : [],
          skin: w.defaultSkin || w.skinPresets?.[0]?.key || '',
          emblem: w.defaultEmblem || 'none',
          labels: w.labels ? { ...w.labels } : {},
          textureSlots,
          textures,
          studio: true
        }
      })
    }

    const custom = saved?.custom || []
    const edits = saved?.edits || {}
    const hasStudio = studioGroup.items.length > 0
    const rawEditable = hasStudio
      ? [harbor, paper, studioGroup, ...externalGroups]
      : [harbor, paper, ...externalGroups]
    const editedGroups = applyItemEdits(rawEditable, edits, artMap, resolveCustom)
    const customGrp = customGroup(baseItems, artMap, custom, resolveCustom)
    const groups = hasStudio
      ? [editedGroups[0], editedGroups[1], customGrp, editedGroups[2], ...editedGroups.slice(3)]
      : [editedGroups[0], editedGroups[1], customGrp, ...editedGroups.slice(2)]

    const choice = saved || { enabled: false, selected: DEFAULT_SELECTED, off: [], overrides: {}, revision: 0 }
    const view = {
      card,
      art: [...artMap.values()],
      scenes: extraScenes.length ? [...SCENES, ...extraScenes] : SCENES,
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

  async function findExistingPaperPack(packMetaId) {
    const service = library()
    if (!service || typeof service.listPacks !== 'function') return null
    let packs
    try {
      packs = await service.listPacks()
    } catch {
      return null
    }
    for (const pack of packs || []) {
      if (!pack?.manifest?.assets || !pack.manifest.id) continue
      for (const asset of pack.manifest.assets) {
        if (asset.kind !== 'other') continue
        const { entry, bundleKey } = assetContent(asset)
        if (entry !== 'reading.json') continue
        const prefix = 'bundles/' + bundleKey + '/'
        const hasPackJson = pack.manifest.files?.some(f => f.path === prefix + 'pack.json' && f.size <= PAPER_PACK_LIMITS.maxPackJsonBytes)
        if (hasPackJson && typeof service.readOtherFile === 'function') {
          try {
            const raw = await service.readOtherFile({
              packId: pack.manifest.id,
              bundleKey,
              file: 'pack.json',
              expectedRevision: pack.revision
            })
            const parsed = JSON.parse(Buffer.from(raw.bytes).toString('utf8'))
            if (parsed?.format === PAPER_PACK_FORMAT && parsed.id === packMetaId) {
              return {
                packId: pack.manifest.id,
                packName: pack.manifest.name,
                assetId: asset.id,
                bundleKey,
                revision: pack.revision,
                version: parsed.version || ''
              }
            }
          } catch {
            // 忽略单个损坏包的 pack.json，继续扫描。
          }
        } else if (asset.id === packMetaId) {
          return {
            packId: pack.manifest.id,
            packName: pack.manifest.name,
            assetId: asset.id,
            bundleKey,
            revision: pack.revision,
            version: ''
          }
        }
      }
    }
    return null
  }

  function computeConflicts(incomingItems, view, excludeGroupId = '') {
    const activeWords = new Map()
    const selectedSet = new Set(view.selected || [])
    const offSet = new Set(view.off || [])
    for (const group of view.groups || []) {
      if (excludeGroupId && group.id === excludeGroupId) continue
      if (offSet.has(group.id)) continue
      for (const item of group.items || []) {
        if (item.template === 'dropcap' || !selectedSet.has(item.key)) continue
        for (const word of [item.trigger, ...(item.aliases || [])]) {
          if (word && !activeWords.has(word)) {
            activeWords.set(word, { itemKey: item.key, itemName: item.name, groupName: group.name })
          }
        }
      }
    }
    const conflicts = []
    for (const item of incomingItems || []) {
      if (item.template === 'dropcap') continue
      for (const word of [item.trigger, ...(item.aliases || [])]) {
        const hit = activeWords.get(word)
        if (hit) {
          conflicts.push({
            word,
            incomingItemId: item.id,
            incomingItemName: item.name,
            existingItemKey: hit.itemKey,
            existingItemName: hit.itemName,
            existingGroupName: hit.groupName
          })
        }
      }
    }
    return conflicts
  }

  async function exportPack({ sessionId, scope = 'group', groupId, meta = {} }) {
    const { view, resources } = await read(sessionId)
    let sourceGroup = null
    let collected = []
    if (scope === 'selected') {
      const selectedSet = new Set(view.selected || [])
      const offSet = new Set(view.off || [])
      for (const group of view.groups || []) {
        if (offSet.has(group.id)) continue
        const picked = (group.items || []).filter(i => selectedSet.has(i.key))
        const hasChapter = picked.some(i => i.template === 'chapter')
        for (const item of picked) {
          if (item.template === 'dropcap' && !hasChapter) continue
          collected.push({ group, item })
        }
      }
      check(collected.length > 0, '当前没有可导出的已选组件')
    } else {
      sourceGroup = (view.groups || []).find(g => g.id === groupId)
      check(sourceGroup, '找不到要导出的组件包')
      collected = (sourceGroup.items || []).map(item => ({ group: sourceGroup, item }))
      check(collected.length > 0, '该组件包为空，没有可导出的组件')
    }

    const mediaFiles = new Map()
    const pathByHash = new Map()
    const usedMediaPaths = new Set()
    const imageByDigest = new Map()
    const images = []
    const usedImageIds = new Set()
    const usedItemIds = new Set()
    const usedWords = new Set()
    const selectedSet = new Set(view.selected || [])

    function uniqueId(base, used, fallback) {
      let candidate = slugifyPackId(base, fallback)
      if (!used.has(candidate)) { used.add(candidate); return candidate }
      for (let i = 2; i < 1000; i++) {
        const suffix = '-' + i
        const trimmed = candidate.slice(0, Math.max(1, 64 - suffix.length)) + suffix
        if (!used.has(trimmed)) { used.add(trimmed); return trimmed }
      }
      throw new Error('ID 冲突过多：' + base)
    }

    async function readMediaBytes(src) {
      const key = mediaKeyFromSrc(src)
      check(key && resources.has(key), '找不到要导出的媒体资源')
      const loaded = await resources.get(key)()
      check(loaded?.bytes, '无法读取媒体资源')
      return { bytes: Buffer.isBuffer(loaded.bytes) ? loaded.bytes : Buffer.from(loaded.bytes), mime: loaded.mime || '' }
    }

    async function addMedia(bytes, hintName, ext) {
      const digest = hash(bytes)
      if (pathByHash.has(digest)) return pathByHash.get(digest)
      let base = slugifyPackId(hintName, 'asset')
      let rel = `assets/${base}.${ext}`
      let idx = 2
      while (usedMediaPaths.has(rel)) {
        rel = `assets/${base.slice(0, 56)}-${idx++}.${ext}`
      }
      usedMediaPaths.add(rel)
      pathByHash.set(digest, rel)
      mediaFiles.set(rel, bytes)
      return rel
    }

    async function registerImage(imgObj, overrideName = '') {
      const loaded = await readMediaBytes(imgObj.src)
      const detectedExt = imageKind(loaded.bytes) || MEDIA_KEY_EXT[loaded.mime] || 'webp'
      const imgDigest = hash(loaded.bytes)
      const targetName = overrideName || imgObj.name || '画面'
      const cacheKey = imgDigest + '\n' + targetName
      if (imageByDigest.has(cacheKey)) return imageByDigest.get(cacheKey)

      const decoded = await decodeMedia(loaded.bytes, { ext: detectedExt, size: loaded.bytes.length })
      const rel = await addMedia(loaded.bytes, imgObj.id || targetName, detectedExt === 'jpeg' ? 'jpg' : detectedExt)
      const imgId = uniqueId(imgObj.id || targetName, usedImageIds, 'img')
      const rawAliases = Array.isArray(imgObj.aliases) ? imgObj.aliases.filter(a => field(a) && a !== targetName) : []
      const entry = {
        id: imgId,
        name: targetName,
        ...(rawAliases.length ? { aliases: [...new Set(rawAliases)] } : {}),
        path: rel,
        alt: (typeof imgObj.alt === 'string' && imgObj.alt.trim()) ? imgObj.alt.trim() : targetName,
        width: decoded.width,
        height: decoded.height,
        ...(Array.isArray(imgObj.focus) && imgObj.focus.length === 2 ? { focus: imgObj.focus } : {})
      }
      images.push(entry)
      imageByDigest.set(cacheKey, imgId)
      return imgId
    }

    const items = []
    const defaultSelectedIds = []
    for (const { group, item } of collected) {
      const groupPrefix = slugifyPackId(group.id, 'grp')
      const itemId = usedItemIds.has(item.id)
        ? uniqueId(groupPrefix + '-' + item.id, usedItemIds, 'item')
        : uniqueId(item.id, usedItemIds, 'item')
      if (selectedSet.has(item.key)) defaultSelectedIds.push(itemId)

      if (item.template === 'dropcap') {
        items.push({ id: itemId, name: item.name, template: 'dropcap' })
        continue
      }

      check(field(item.trigger), '组件触发词无效：' + item.name)
      check(!usedWords.has(item.trigger), '导出触发词重复，请先在管理页调整冲突触发词：' + item.trigger)
      usedWords.add(item.trigger)

      const safeAliases = []
      for (const alias of item.aliases || []) {
        if (!field(alias) || alias === item.trigger || usedWords.has(alias)) continue
        usedWords.add(alias)
        safeAliases.push(alias)
      }

      const out = {
        id: itemId,
        name: item.name,
        template: item.template,
        trigger: item.trigger,
        ...(safeAliases.length ? { aliases: safeAliases } : {}),
        ...(item.note ? { note: item.note } : {}),
        sample: [...item.sample]
      }

      if (INTERACTIVE_TEMPLATES.includes(item.template)) {
        if (item.skin && Object.hasOwn(skinOptions(item.template), item.skin)) out.skin = item.skin
        if (item.emblem && Object.hasOwn(EMBLEM_PRESETS, item.emblem)) out.emblem = item.emblem
        const labels = sanitizeLabels(item.labels)
        if (labels) out.labels = labels
        const pins = sanitizePins(item.pins)
        if (pins) out.pins = pins
      }

      if (ART_LIST_TEMPLATES.includes(item.template)) {
        if (item.art?.length) {
          const artIds = []
          const seenArtNames = new Set()
          for (const imgObj of item.art) {
            const imgId = await registerImage(imgObj)
            const registered = images.find(i => i.id === imgId)
            const imgNames = [registered.name, ...(registered.aliases || [])]
            if (imgNames.some(n => seenArtNames.has(n))) continue
            imgNames.forEach(n => seenArtNames.add(n))
            artIds.push(imgId)
          }
          check(artIds.length > 0, '插画组件缺少可用画面：' + item.name)
          out.art = artIds
          if (!seenArtNames.has(out.sample[0])) {
            const firstImg = images.find(i => i.id === artIds[0])
            out.sample[0] = firstImg.name
          }
        } else if (item.image) {
          const overrideName = field(item.sample?.[0]) ? item.sample[0] : item.name
          const imgId = await registerImage(item.image, overrideName)
          out.art = [imgId]
          out.sample[0] = overrideName
        } else {
          throw new Error('插画组件缺少可用画面：' + item.name)
        }
      } else if (FIXED_IMAGE_TEMPLATES.includes(item.template) && item.image) {
        out.image = await registerImage(item.image)
      }

      if (['float-start', 'float-end'].includes(item.placement)) out.placement = item.placement
      if (item.template === 'divider' && ['line', 'star', 'wave'].includes(item.ornament)) out.ornament = item.ornament

      const effectiveEffect = view.overrides?.[item.key] || item.effect
      if (EFFECT_TEMPLATES.includes(item.template) && effectiveEffect && Object.hasOwn(effects, effectiveEffect)) {
        if (effectiveEffect === 'rive' && item.rive) {
          const loaded = await readMediaBytes(item.rive)
          const rel = await addMedia(loaded.bytes, itemId + '-anim', 'riv')
          out.effect = 'rive'
          out.rive = rel
          if (field(item.stateMachine)) out.stateMachine = item.stateMachine
        } else if (effectiveEffect !== 'rive') {
          out.effect = effectiveEffect
        }
      }

      items.push(out)
    }

    const reading = { format: PAPER_READING_FORMAT, ...(images.length ? { images } : {}), items }
    const inherited = sourceGroup?.packMeta || {}
    const defaultId = scope === 'selected'
      ? slugifyPackId(meta.id || 'paper-selected', 'paper-selected')
      : slugifyPackId(meta.id || inherited.id || sourceGroup.id, 'paper-pack')
    const defaultName = scope === 'selected'
      ? String(meta.name || '已选纸上剧场组件').trim()
      : String(meta.name || inherited.name || sourceGroup.name || '纸上剧场素材包').trim()

    const packMeta = {
      id: defaultId,
      name: defaultName.slice(0, 64),
      description: String(meta.description ?? inherited.description ?? sourceGroup?.desc ?? '').slice(0, 512),
      version: String(meta.version || inherited.version || '1.0.0').slice(0, 32),
      ...(meta.author || inherited.author ? { author: String(meta.author || inherited.author).slice(0, 256) } : {}),
      ...(meta.license || inherited.license ? { license: String(meta.license || inherited.license).slice(0, 256) } : {}),
      ...(defaultSelectedIds.length ? { defaults: { selected: defaultSelectedIds } } : {}),
      ...(Array.isArray(inherited.scenes) && inherited.scenes.length ? { scenes: inherited.scenes } : {})
    }

    return packPaperTheaterArchive({ meta: packMeta, reading, mediaFiles })
  }

  async function inspectPack({ sessionId, bytes, filePath, filename: inputName = '' }) {
    sweepPendingImports()
    const { view } = await read(sessionId)
    const unpacked = await unpackPaperTheaterArchive({ bytes, filePath, filename: inputName })
    const existingPack = await findExistingPaperPack(unpacked.meta.id)
    const excludeGroupId = existingPack ? existingPack.packId + '/' + existingPack.assetId : ''
    const conflicts = computeConflicts(unpacked.items, view, excludeGroupId)

    while (pendingImports.size >= MAX_PENDING_IMPORTS) {
      const oldestKey = pendingImports.keys().next().value
      if (!oldestKey) break
      pendingImports.delete(oldestKey)
    }

    const importId = randomUUID()
    pendingImports.set(importId, {
      card: view.card,
      expiresAt: Date.now() + PENDING_IMPORT_TTL_MS,
      unpacked,
      existingPack
    })

    return {
      importId,
      card: view.card,
      pack: unpacked.meta,
      stats: unpacked.stats,
      items: unpacked.items,
      scenes: unpacked.meta.scenes || [],
      conflicts,
      existingPack,
      warnings: unpacked.warnings
    }
  }

  async function request(args) {
    const { sessionId, op } = args

    // 全局小组件库 RPC（不强制要求当前会话已绑定人物卡）
    if (op === 'widgetList') {
      const widgets = await widgetStore.list()
      const gen = typeof getAssetGeneration === 'function' ? getAssetGeneration() : null
      return { widgets, imageReady: Boolean(gen && typeof gen.image === 'function') }
    }
    if (op === 'widgetGet') {
      const widget = await widgetStore.get(args.id)
      check(widget, '找不到小组件：' + args.id)
      const audit = auditWidgetHtml(widget.html || '', widget)
      const textures = await widgetTextureDataUrls(widget)
      return { widget, audit, textures }
    }
    if (op === 'widgetSave') {
      const result = await widgetStore.save(args.widget, { summary: args.summary || '工坊保存' })
      const textures = await widgetTextureDataUrls(result.widget)
      return { ...result, textures }
    }
    if (op === 'widgetRestoreVersion') {
      const result = await widgetStore.restoreVersion(args.id, args.targetVersion)
      const textures = await widgetTextureDataUrls(result.widget)
      return { ...result, textures }
    }
    if (op === 'widgetDelete') {
      return await widgetStore.remove(args.id)
    }
    if (op === 'widgetRuntimeHtml') {
      const widget = await widgetStore.get(args.id)
      check(widget, '找不到小组件：' + args.id)
      return {
        id: widget.id,
        version: widget.version || 1,
        html: widget.html || '',
        skinPresets: widget.skinPresets || [],
        textureSlots: widget.textureSlots || [],
        labels: widget.labels || {}
      }
    }
    if (op === 'widgetImageStatus') {
      const gen = typeof getAssetGeneration === 'function' ? getAssetGeneration() : null
      return { ready: Boolean(gen && typeof gen.image === 'function'), reason: gen ? '' : '请先安装并启用配图插件' }
    }
    if (op === 'widgetGenerateTexture') {
      return await generateWidgetTexture(args)
    }
    if (op === 'printsStatus') {
      return await printsPack.status()
    }
    if (op === 'downloadPrints') {
      return await printsPack.startDownload()
    }
    if (op === 'clearPrints') {
      return await printsPack.clear()
    }

    const { view, rawEditable, baseItems, artMap } = await read(sessionId)
    if (op === 'read') return view
    if (op === 'cancelImport') {
      sweepPendingImports()
      const pending = pendingImports.get(args.importId)
      if (pending && pending.card === view.card) pendingImports.delete(args.importId)
      return { ok: true }
    }
    if (op === 'applyImport') {
      sweepPendingImports()
      check(view.card === args.card, '人物卡已改变')
      const pending = pendingImports.get(args.importId)
      check(pending && pending.card === view.card, '导入预览已过期，请重新选择文件')
      const mode = ['install', 'update', 'keep-both'].includes(args.mode) ? args.mode : 'install'
      const service = library() || (ensureLibrary ? await ensureLibrary() : null)
      check(service, '素材库服务未就绪，请先启用舞台或素材库')

      const { unpacked, existingPack } = pending
      const meta = unpacked.meta
      let installedPackId = ''
      let assetId = ''
      let bundleKey = ''

      const makeOtherAsset = (id, bKey) => ({
        kind: 'other',
        id,
        name: meta.name,
        enabled: true,
        recall: { mode: 'constant', keywords: [] },
        directorNote: '',
        bundleKey: bKey,
        entry: 'reading.json',
        ...(meta.description ? { description: meta.description } : {}),
        ...(meta.author ? { author: meta.author } : {}),
        ...(meta.license ? { license: meta.license } : {})
      })

      const fileUpdates = new Map()
      const targetSnapshot = mode === 'update' && existingPack
        ? await service.getPackSnapshot({ packId: existingPack.packId }).catch(() => null)
        : null

      if (mode === 'update' && targetSnapshot && existingPack) {
        installedPackId = existingPack.packId
        assetId = existingPack.assetId
        bundleKey = existingPack.bundleKey
        const prefix = 'bundles/' + bundleKey + '/'
        const nextAssets = targetSnapshot.manifest.assets.map(a =>
          a.kind === 'other' && a.id === assetId ? makeOtherAsset(assetId, bundleKey) : a
        )
        const nextBundles = {
          ...targetSnapshot.manifest.bundles,
          [bundleKey]: { kind: 'other', entry: 'reading.json', contentHash: '0'.repeat(64) }
        }
        for (const oldFile of targetSnapshot.manifest.files || []) {
          if (oldFile.path.startsWith(prefix)) {
            const rel = oldFile.path.slice(prefix.length)
            if (!unpacked.bundleFiles.has(rel)) fileUpdates.set(oldFile.path, null)
          }
        }
        for (const [rel, buf] of unpacked.bundleFiles.entries()) {
          fileUpdates.set(prefix + rel, buf)
        }
        const patch = { assets: nextAssets, bundles: nextBundles }
        if (meta.description) patch.description = meta.description
        if (meta.author) patch.author = meta.author
        if (meta.license) patch.license = meta.license
        await service.patchPack({
          packId: installedPackId,
          expectedRevision: targetSnapshot.revision,
          patch,
          fileUpdates
        })
      } else {
        assetId = slugifyPackId(meta.id, 'paper-pack')
        bundleKey = assetId
        const prefix = 'bundles/' + bundleKey + '/'
        for (const [rel, buf] of unpacked.bundleFiles.entries()) {
          fileUpdates.set(prefix + rel, buf)
        }
        const created = await service.createPack({
          name: meta.name,
          ...(meta.description ? { description: meta.description } : {}),
          expectedRevision: null
        })
        installedPackId = created.snapshot.manifest.id
        const patch = {
          assets: [makeOtherAsset(assetId, bundleKey)],
          bundles: { [bundleKey]: { kind: 'other', entry: 'reading.json', contentHash: '0'.repeat(64) } }
        }
        if (meta.author) patch.author = meta.author
        if (meta.license) patch.license = meta.license
        try {
          await service.patchPack({
            packId: installedPackId,
            expectedRevision: created.snapshot.revision,
            patch,
            fileUpdates
          })
        } catch (error) {
          await service.removePack({ packId: installedPackId, expectedRevision: created.snapshot.revision }).catch(() => {})
          throw error
        }
      }

      let bound = false
      if (args.bindToCard !== false && bindPack) {
        await bindPack(view.card, installedPackId)
        bound = true
      }

      const groupId = installedPackId + '/' + assetId
      const skippedConflicts = []
      const shouldSelect = args.selectNew !== false && bound

      if (shouldSelect) {
        const currentSaved = await store.readJson(filename(view.card))
        const reloaded = (await catalog(view.card, sessionId, currentSaved)).view
        const newGroup = reloaded.groups.find(g => g.id === groupId)
        if (newGroup) {
          const baseSelected = new Set(reloaded.selected || [])
          const offSet = new Set(reloaded.off || [])
          const usedWords = new Set()
          for (const g of reloaded.groups) {
            if (g.id === groupId || offSet.has(g.id)) continue
            for (const it of g.items || []) {
              if (it.template === 'dropcap' || !baseSelected.has(it.key)) continue
              for (const w of [it.trigger, ...(it.aliases || [])]) if (w) usedWords.add(w)
            }
          }
          const wantIds = meta.defaults?.selected?.length ? new Set(meta.defaults.selected) : null
          let changed = false
          for (const it of newGroup.items || []) {
            if (wantIds && !wantIds.has(it.id)) continue
            if (baseSelected.has(it.key)) continue
            if (it.template === 'dropcap') {
              baseSelected.add(it.key)
              changed = true
              continue
            }
            const words = [it.trigger, ...(it.aliases || [])].filter(Boolean)
            const hit = words.find(w => usedWords.has(w))
            if (hit) {
              skippedConflicts.push({ word: hit, itemId: it.id, itemName: it.name })
              continue
            }
            words.forEach(w => usedWords.add(w))
            baseSelected.add(it.key)
            changed = true
          }
          if (changed) {
            await store.updateJson(filename(view.card), cur => {
              const base = cur || {
                custom: [],
                edits: {},
                enabled: false,
                selected: DEFAULT_SELECTED,
                off: [],
                overrides: {},
                revision: 0
              }
              return {
                ...base,
                selected: [...baseSelected],
                revision: (base.revision || 0) + 1
              }
            })
          }
        }
      }

      pendingImports.delete(args.importId)
      const freshSaved = await store.readJson(filename(view.card))
      const freshView = (await catalog(view.card, sessionId, freshSaved)).view
      return {
        packId: installedPackId,
        groupId,
        revision: freshView.revision,
        view: freshView,
        bound,
        skippedConflicts,
        mode: mode === 'update' && targetSnapshot ? 'update' : (mode === 'keep-both' ? 'keep-both' : 'install')
      }
    }
    check(op === 'save' && view.card === args.card && typeof args.enabled === 'boolean', '人物卡已改变')
    check(args.revision === view.revision && Array.isArray(args.selected) && Array.isArray(args.off), '设置已变更，请重新打开')
    const pending = new Map()
    const custom = await saveCustom(args.custom ?? view.custom, view.custom, baseItems, artMap, pending)
    const editableItems = rawEditable.flatMap(g => g.items)
    const edits = await saveEdits(args.edits ?? view.edits, view.edits, editableItems, artMap, pending)
    check(JSON.stringify({ custom, edits }).length <= 1024 * 1024, '本卡清单过大')
    const editedGroups = applyItemEdits(rawEditable, edits, artMap, () => null)
    const customGrp = customGroup(baseItems, artMap, custom, () => null)
    const hasStudio = editedGroups[2]?.id === 'studio'
    const groups = hasStudio
      ? [editedGroups[0], editedGroups[1], customGrp, editedGroups[2], ...editedGroups.slice(3)]
      : [editedGroups[0], editedGroups[1], customGrp, ...editedGroups.slice(2)]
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
      + '<style>html,body{margin:0;padding:0;background:transparent;overflow-x:hidden;overflow-y:auto}' + safeCss + '</style>'
      + '</head><body><div id="root"></div><script>' + safeScript + '</script></body></html>'
  }

  return {
    request,
    append,
    previewPage,
    exportPack,
    inspectPack,
    widgetStore,
    printsPack,
    generateWidgetTexture,
    async print(name) {
      return await printsPack.readPrint(name)
    },
    async media(sessionId, key) {
      const { resources } = await read(sessionId)
      return resources.get(key)?.()
    }
  }
}
