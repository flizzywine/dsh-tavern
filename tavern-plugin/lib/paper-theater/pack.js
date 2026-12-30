import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeMedia, imageKind } from '../../packages/dsh-asset-library/lib/pack-v2/media.js'
import { openZip, writeZip } from '../../packages/dsh-asset-library/lib/zip.js'
import { validateShortId } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import {
  templates,
  effects,
  ART_LIST_TEMPLATES,
  FIXED_IMAGE_TEMPLATES,
  EFFECT_TEMPLATES,
  INTERACTIVE_TEMPLATES,
  skinOptions,
  EMBLEM_PRESETS,
  fieldBounds
} from './contract.js'

export const PAPER_PACK_FORMAT = 'dsh.paper-theater-pack/1'
export const PAPER_READING_FORMAT = 'dsh.paper-theater/1'
export const PAPER_PACK_EXT = '.dshpt'
export const PAPER_PACK_LIMITS = Object.freeze({
  maxArchiveBytes: 64 * 1024 * 1024,
  maxEntries: 256,
  maxPackJsonBytes: 128 * 1024,
  maxReadingJsonBytes: 512 * 1024,
  maxMediaBytes: 8 * 1024 * 1024,
  ratio: 200,
  maxScenes: 8,
  maxSceneTextBytes: 16 * 1024
})

const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])
const ALLOWED_PACK_KEYS = new Set([
  'format', 'id', 'name', 'description', 'version',
  'author', 'license', 'createdAt', 'entry', 'defaults', 'scenes', 'integrity'
])
const ALLOWED_SCENE_KEYS = new Set(['id', 'title', 'shortTitle', 'meta', 'text'])
const MEDIA_PATH_RE = /^(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp|riv)$/
const INTEGRITY_KEY_RE = /^(?:reading\.json|(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|riv))$/
const INTEGRITY_VAL_RE = /^sha256:[0-9a-f]{64}$/
const EXPORT_MEDIA_PATH_RE = /^(?:assets\/)?(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp|riv)$/
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const RIVE_MAGIC_HEX = '52495645'

const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const sha256Hex = buf => createHash('sha256').update(buf).digest('hex')
const check = (ok, message) => { if (!ok) throw new Error(message) }
const field = s => typeof s === 'string' && s.trim() === s && !!s && !/[【】｜|\r\n]/.test(s)
const accessible = (files, name) => typeof name === 'string' && MEDIA_PATH_RE.test(name) && files.has(name)

export function sanitizeLabels(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out = {}
  for (const k of ['header', 'sub', 'stamp', 'tape']) {
    if (typeof raw[k] === 'string' && raw[k].trim() && !/[\r\n]/.test(raw[k])) out[k] = raw[k].trim().slice(0, 48)
  }
  return Object.keys(out).length ? out : undefined
}

export function sanitizePins(raw) {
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
  check(data?.format === PAPER_READING_FORMAT && Array.isArray(data.items) && data.items.length, '阅读清单格式无效')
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
        check(Object.hasOwn(skinOptions(t), x.skin), '未知材质风格：' + x.skin)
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

export function slugifyPackId(raw, fallback = 'paper-pack') {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-_]+$/g, '')
    .slice(0, 64)
  if (!cleaned || RESERVED_IDS.has(cleaned) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleaned)) {
    const fb = String(fallback || 'paper-pack').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64)
    return fb && !RESERVED_IDS.has(fb) ? fb : 'paper-pack'
  }
  return cleaned
}

export function safeDownloadName(name, fallbackId = 'paper-pack') {
  const base = String(name || '')
    .replace(/\.dshpt$/i, '')
    .replace(/[\\/:*?"<>|\r\n\x00-\x1f]+/g, '_')
    .trim()
    .slice(0, 64)
  return (base || slugifyPackId(fallbackId)) + PAPER_PACK_EXT
}

function parseStrictUtf8Json(bytes, label) {
  let text
  try {
    text = utf8Decoder.decode(bytes)
  } catch {
    throw new Error(label + ' 不是有效的 UTF-8 文本')
  }
  try {
    const parsed = JSON.parse(text)
    check(parsed && typeof parsed === 'object' && !Array.isArray(parsed), label + ' 必须是 JSON 对象')
    return parsed
  } catch (error) {
    throw new Error(label + ' JSON 解析失败：' + (error?.message || error))
  }
}

export function validatePackMeta(raw, readingData) {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), 'pack.json 必须是 JSON 对象')
  for (const key of Object.keys(raw)) {
    check(ALLOWED_PACK_KEYS.has(key), 'pack.json 包含未知字段：' + key)
  }
  check(raw.format === PAPER_PACK_FORMAT, 'pack.json format 必须为 ' + PAPER_PACK_FORMAT)
  validateShortId(raw.id, 'pack.json id')
  check(!RESERVED_IDS.has(raw.id), 'pack.json id 不能为保留字')
  check(typeof raw.name === 'string' && raw.name.trim().length > 0 && raw.name.length <= 64 && !/[\r\n]/.test(raw.name), 'pack.json name 须为 1~64 字符的单行文本')

  const out = {
    format: PAPER_PACK_FORMAT,
    id: raw.id,
    name: raw.name.trim()
  }

  if (raw.description !== undefined) {
    check(typeof raw.description === 'string' && raw.description.length <= 512, 'pack.json description 超长或类型错误')
    if (raw.description) out.description = raw.description
  }
  if (raw.version !== undefined) {
    check(typeof raw.version === 'string' && raw.version.trim().length > 0 && raw.version.length <= 32, 'pack.json version 须为 1~32 字符')
    out.version = raw.version.trim()
  }
  if (raw.author !== undefined) {
    check(typeof raw.author === 'string' && raw.author.length <= 256, 'pack.json author 超长或类型错误')
    if (raw.author.trim()) out.author = raw.author.trim()
  }
  if (raw.license !== undefined) {
    check(typeof raw.license === 'string' && raw.license.length <= 256, 'pack.json license 超长或类型错误')
    if (raw.license.trim()) out.license = raw.license.trim()
  }
  if (raw.createdAt !== undefined) {
    check(typeof raw.createdAt === 'string' && raw.createdAt.length <= 64, 'pack.json createdAt 格式无效')
    out.createdAt = raw.createdAt
  }
  if (raw.entry !== undefined) {
    check(raw.entry === 'reading.json', 'pack.json entry 必须为 reading.json')
    out.entry = 'reading.json'
  } else {
    out.entry = 'reading.json'
  }

  const validItemIds = readingData && Array.isArray(readingData.items)
    ? new Set(readingData.items.map(i => i?.id).filter(Boolean))
    : null

  if (raw.defaults !== undefined) {
    check(raw.defaults && typeof raw.defaults === 'object' && !Array.isArray(raw.defaults), 'pack.json defaults 必须是对象')
    for (const k of Object.keys(raw.defaults)) check(k === 'selected', 'pack.json defaults 包含未知字段：' + k)
    if (raw.defaults.selected !== undefined) {
      check(Array.isArray(raw.defaults.selected), 'pack.json defaults.selected 必须是数组')
      const seen = new Set()
      const selected = []
      for (const itemId of raw.defaults.selected) {
        validateShortId(itemId, 'pack.json defaults.selected')
        check(!seen.has(itemId), 'pack.json defaults.selected 包含重复 ID：' + itemId)
        if (validItemIds) check(validItemIds.has(itemId), 'pack.json defaults.selected 引用了不存在的条目：' + itemId)
        seen.add(itemId)
        selected.push(itemId)
      }
      out.defaults = { selected }
    }
  }

  if (raw.scenes !== undefined) {
    check(Array.isArray(raw.scenes) && raw.scenes.length <= PAPER_PACK_LIMITS.maxScenes, 'pack.json scenes 最多 ' + PAPER_PACK_LIMITS.maxScenes + ' 段')
    const sceneIds = new Set()
    out.scenes = raw.scenes.map(scene => {
      check(scene && typeof scene === 'object' && !Array.isArray(scene), 'pack.json scenes 项必须是对象')
      for (const k of Object.keys(scene)) check(ALLOWED_SCENE_KEYS.has(k), 'pack.json scenes 包含未知字段：' + k)
      validateShortId(scene.id, 'pack.json scenes[].id')
      check(!sceneIds.has(scene.id), 'pack.json scenes 包含重复 ID：' + scene.id)
      sceneIds.add(scene.id)
      check(typeof scene.title === 'string' && scene.title.trim().length > 0 && scene.title.length <= 128 && !/[\r\n]/.test(scene.title), 'pack.json scenes[].title 无效')
      check(typeof scene.text === 'string' && scene.text.length > 0 && scene.text.length <= PAPER_PACK_LIMITS.maxSceneTextBytes && Buffer.byteLength(scene.text, 'utf8') <= PAPER_PACK_LIMITS.maxSceneTextBytes, 'pack.json scenes[].text 超出 16 KiB 或为空')
      const normalized = { id: scene.id, title: scene.title.trim(), text: scene.text }
      if (scene.shortTitle !== undefined) {
        check(typeof scene.shortTitle === 'string' && scene.shortTitle.length <= 64, 'pack.json scenes[].shortTitle 无效')
        if (scene.shortTitle.trim()) normalized.shortTitle = scene.shortTitle.trim()
      }
      if (scene.meta !== undefined) {
        check(typeof scene.meta === 'string' && scene.meta.length <= 128, 'pack.json scenes[].meta 无效')
        if (scene.meta.trim()) normalized.meta = scene.meta.trim()
      }
      return normalized
    })
  }

  if (raw.integrity !== undefined) {
    check(raw.integrity && typeof raw.integrity === 'object' && !Array.isArray(raw.integrity), 'pack.json integrity 必须是对象')
    const integrity = {}
    for (const [k, v] of Object.entries(raw.integrity)) {
      check(INTEGRITY_KEY_RE.test(k), 'pack.json integrity 包含非法路径：' + k)
      check(typeof v === 'string' && INTEGRITY_VAL_RE.test(v), 'pack.json integrity 摘要格式无效：' + k)
      integrity[k] = v
    }
    out.integrity = integrity
  }

  return out
}

function collectReferencedMedia(reading) {
  const refs = new Set()
  const imageById = new Map()
  for (const img of reading.images || []) imageById.set(img.id, img)
  for (const item of reading.items || []) {
    if (Array.isArray(item.art)) {
      for (const artId of item.art) {
        const img = imageById.get(artId)
        if (img?.path) refs.add(img.path)
      }
    }
    if (item.image) {
      const img = imageById.get(item.image)
      if (img?.path) refs.add(img.path)
    }
    if (item.effect === 'rive' && item.rive) refs.add(item.rive)
  }
  return refs
}

async function validateMediaBuffers(reading, mediaBuffers) {
  const imageById = new Map()
  for (const img of reading.images || []) imageById.set(img.id, img)
  const usedPaths = collectReferencedMedia(reading)
  const validatedImages = new Set()
  const validatedRives = new Set()

  for (const img of reading.images || []) {
    if (!usedPaths.has(img.path) || validatedImages.has(img.path)) continue
    const bytes = mediaBuffers.get(img.path)
    check(bytes && bytes.length > 8 && bytes.length <= PAPER_PACK_LIMITS.maxMediaBytes, '图片缺失或超出 8 MiB：' + img.path)
    const ext = imageKind(bytes)
    check(ext, '仅支持 PNG、JPEG 和 WebP 图片：' + img.path)
    const decoded = await decodeMedia(bytes, { ext, size: bytes.length })
    check(
      decoded.width === img.width && decoded.height === img.height,
      `图片尺寸与清单不符：${img.path}（声明 ${img.width}×${img.height}，实际 ${decoded.width}×${decoded.height}）`
    )
    validatedImages.add(img.path)
  }

  for (const item of reading.items || []) {
    if (item.effect === 'rive' && item.rive && !validatedRives.has(item.rive)) {
      const bytes = mediaBuffers.get(item.rive)
      check(bytes && bytes.length > 8 && bytes.length <= PAPER_PACK_LIMITS.maxMediaBytes, 'Rive 文件缺失或超出 8 MiB：' + item.rive)
      check(bytes.subarray(0, 4).toString('hex') === RIVE_MAGIC_HEX, '无效的 Rive 动画文件：' + item.rive)
      validatedRives.add(item.rive)
    }
  }
}

export async function packPaperTheaterArchive({ meta, reading, mediaFiles = new Map() }) {
  check(reading && typeof reading === 'object', '缺少 reading 清单')
  const fileMap = new Map()
  let totalMediaBytes = 0
  for (const [rawPath, rawBytes] of mediaFiles.entries()) {
    check(typeof rawPath === 'string' && EXPORT_MEDIA_PATH_RE.test(rawPath), '非法媒体路径：' + rawPath)
    const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes)
    check(buf.length > 8 && buf.length <= PAPER_PACK_LIMITS.maxMediaBytes, '媒体文件须在 8 B ~ 8 MiB 之间：' + rawPath)
    totalMediaBytes += buf.length
    check(totalMediaBytes <= PAPER_PACK_LIMITS.maxArchiveBytes, '素材包总大小超出 64 MiB 上限')
    fileMap.set(rawPath, buf)
  }

  const fileNames = new Set(fileMap.keys())
  readingGroup(reading, slugifyPackId(meta?.id || meta?.name), String(meta?.name || '素材包'), fileNames, p => p, meta?.description || '')

  const readingBytes = Buffer.from(JSON.stringify(reading, null, 2), 'utf8')
  check(readingBytes.length <= PAPER_PACK_LIMITS.maxReadingJsonBytes, 'reading.json 超过 512 KiB 上限')

  const integrity = { 'reading.json': 'sha256:' + sha256Hex(readingBytes) }
  for (const [path, buf] of [...fileMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    integrity[path] = 'sha256:' + sha256Hex(buf)
  }

  const packMeta = validatePackMeta({
    format: PAPER_PACK_FORMAT,
    id: slugifyPackId(meta?.id || meta?.name),
    name: String(meta?.name || '纸上剧场素材包').trim().slice(0, 64),
    ...(meta?.description ? { description: String(meta.description).slice(0, 512) } : {}),
    ...(meta?.version ? { version: String(meta.version).slice(0, 32) } : {}),
    ...(meta?.author ? { author: String(meta.author).slice(0, 256) } : {}),
    ...(meta?.license ? { license: String(meta.license).slice(0, 256) } : {}),
    createdAt: meta?.createdAt || new Date().toISOString(),
    entry: 'reading.json',
    ...(meta?.defaults ? { defaults: meta.defaults } : {}),
    ...(Array.isArray(meta?.scenes) && meta.scenes.length ? { scenes: meta.scenes } : {}),
    integrity
  }, reading)

  const packBytes = Buffer.from(JSON.stringify(packMeta, null, 2), 'utf8')
  check(packBytes.length <= PAPER_PACK_LIMITS.maxPackJsonBytes, 'pack.json 超过 128 KiB 上限')

  const entries = [
    { path: 'pack.json', data: packBytes },
    { path: 'reading.json', data: readingBytes },
    ...[...fileMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([p, buf]) => ({ path: p, data: buf }))
  ]
  check(entries.length <= PAPER_PACK_LIMITS.maxEntries, '素材包文件数超过 ' + PAPER_PACK_LIMITS.maxEntries + ' 个上限')

  const dir = await mkdtemp(join(tmpdir(), 'dshpt-pack-'))
  try {
    const outPath = join(dir, 'pack.dshpt')
    await writeZip(outPath, entries)
    const bytes = await readFile(outPath)
    check(bytes.length <= PAPER_PACK_LIMITS.maxArchiveBytes, '打包后的素材包超过 64 MiB 上限')
    return {
      bytes,
      filename: safeDownloadName(packMeta.name, packMeta.id),
      meta: packMeta,
      reading
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function unpackPaperTheaterArchive({ bytes, filePath, filename = '' }) {
  let tmpDir = null
  let workPath = filePath
  let archiveSize = 0
  try {
    if (bytes !== undefined) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
      check(buf.length > 0 && buf.length <= PAPER_PACK_LIMITS.maxArchiveBytes, '素材包文件须在 64 MiB 以内')
      archiveSize = buf.length
      if (!buf.subarray(0, 4).equals(ZIP_MAGIC)) {
        let isJson = false
        try { isJson = utf8Decoder.decode(buf).trimStart().startsWith('{') } catch { isJson = false }
        if (isJson) return await unpackBareReadingJson(buf, filename)
        throw new Error('不支持的文件格式，请选择 .dshpt 素材包')
      }
      tmpDir = await mkdtemp(join(tmpdir(), 'dshpt-unpack-'))
      workPath = join(tmpDir, 'input.dshpt')
      await writeFile(workPath, buf)
    } else if (filePath) {
      const raw = await readFile(filePath)
      check(raw.length > 0 && raw.length <= PAPER_PACK_LIMITS.maxArchiveBytes, '素材包文件须在 64 MiB 以内')
      archiveSize = raw.length
      if (!raw.subarray(0, 4).equals(ZIP_MAGIC)) {
        let isJson = false
        try { isJson = utf8Decoder.decode(raw).trimStart().startsWith('{') } catch { isJson = false }
        if (isJson) return await unpackBareReadingJson(raw, filename)
        throw new Error('不支持的文件格式，请选择 .dshpt 素材包')
      }
      workPath = filePath
    } else {
      throw new Error('缺少待导入的素材包数据')
    }

    const zip = await openZip(workPath, {
      entries: PAPER_PACK_LIMITS.maxEntries,
      entrySize: PAPER_PACK_LIMITS.maxMediaBytes,
      totalSize: PAPER_PACK_LIMITS.maxArchiveBytes,
      ratio: PAPER_PACK_LIMITS.ratio
    })

    const fileEntries = new Map()
    for (const entry of zip.entries) {
      if (entry.directory) continue
      const p = entry.path
      check(
        p === 'pack.json' || p === 'reading.json' || MEDIA_PATH_RE.test(p),
        '素材包包含不允许的文件：' + p
      )
      fileEntries.set(p, entry)
    }

    const packEntry = fileEntries.get('pack.json')
    const readingEntry = fileEntries.get('reading.json')
    check(packEntry && readingEntry, '素材包缺少 pack.json 或 reading.json')
    check(packEntry.size <= PAPER_PACK_LIMITS.maxPackJsonBytes, 'pack.json 超过 128 KiB 上限')
    check(readingEntry.size <= PAPER_PACK_LIMITS.maxReadingJsonBytes, 'reading.json 超过 512 KiB 上限')

    const packBytes = await zip.read(packEntry)
    const readingBytes = await zip.read(readingEntry)
    const reading = parseStrictUtf8Json(readingBytes, 'reading.json')
    const packMeta = validatePackMeta(parseStrictUtf8Json(packBytes, 'pack.json'), reading)

    const mediaBuffers = new Map()
    for (const [p, entry] of fileEntries.entries()) {
      if (p === 'pack.json' || p === 'reading.json') continue
      check(entry.size > 8 && entry.size <= PAPER_PACK_LIMITS.maxMediaBytes, '媒体文件须在 8 B ~ 8 MiB 之间：' + p)
      mediaBuffers.set(p, await zip.read(entry))
    }

    if (packMeta.integrity) {
      if (packMeta.integrity['reading.json']) {
        check(
          packMeta.integrity['reading.json'] === 'sha256:' + sha256Hex(readingBytes),
          'reading.json 完整性校验失败（哈希不匹配）'
        )
      }
      for (const [p, expected] of Object.entries(packMeta.integrity)) {
        if (p === 'reading.json') continue
        const buf = mediaBuffers.get(p)
        check(buf, '完整性清单中的文件缺失：' + p)
        check(expected === 'sha256:' + sha256Hex(buf), '文件完整性校验失败：' + p)
      }
    }

    const fileNameSet = new Set(mediaBuffers.keys())
    const group = readingGroup(reading, packMeta.id, packMeta.name, fileNameSet, p => p, packMeta.description || '')
    await validateMediaBuffers(reading, mediaBuffers)

    const referenced = collectReferencedMedia(reading)
    const warnings = []
    const bundleFiles = new Map([
      ['pack.json', Buffer.from(JSON.stringify(packMeta, null, 2), 'utf8')],
      ['reading.json', Buffer.from(JSON.stringify(reading, null, 2), 'utf8')]
    ])
    for (const [p, buf] of mediaBuffers.entries()) {
      if (referenced.has(p)) {
        bundleFiles.set(p, buf)
      } else {
        warnings.push('已跳过未被清单引用的多余文件：' + p)
      }
    }

    return buildUnpackResult(packMeta, reading, group, bundleFiles, warnings, archiveSize)
  } finally {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true })
  }
}

async function unpackBareReadingJson(buf, filename) {
  check(buf.length <= PAPER_PACK_LIMITS.maxReadingJsonBytes, 'reading.json 超过 512 KiB 上限')
  const reading = parseStrictUtf8Json(buf, 'reading.json')
  check(reading.format === PAPER_READING_FORMAT, '阅读清单 format 必须为 ' + PAPER_READING_FORMAT)
  const hasImages = Array.isArray(reading.images) && reading.images.length > 0
  const hasRive = Array.isArray(reading.items) && reading.items.some(i => i?.effect === 'rive' || i?.rive)
  check(!hasImages && !hasRive, '包含图片或动画的素材包请使用 .dshpt 格式')

  const baseName = String(filename || 'reading')
    .replace(/\.(json|dshpt)$/i, '')
    .trim()
    .slice(0, 64) || '导入的阅读清单'
  const readingBytes = Buffer.from(JSON.stringify(reading, null, 2), 'utf8')
  const packMeta = validatePackMeta({
    format: PAPER_PACK_FORMAT,
    id: slugifyPackId(baseName, 'reading-import'),
    name: baseName,
    entry: 'reading.json',
    integrity: { 'reading.json': 'sha256:' + sha256Hex(readingBytes) }
  }, reading)

  const group = readingGroup(reading, packMeta.id, packMeta.name, new Set(), p => p, '')
  const bundleFiles = new Map([
    ['pack.json', Buffer.from(JSON.stringify(packMeta, null, 2), 'utf8')],
    ['reading.json', readingBytes]
  ])
  return buildUnpackResult(packMeta, reading, group, bundleFiles, ['已从裸 reading.json 转换为纯文字素材包'], buf.length)
}

function buildUnpackResult(packMeta, reading, group, bundleFiles, warnings, archiveSize) {
  let images = 0
  let animations = 0
  for (const p of bundleFiles.keys()) {
    if (p === 'pack.json' || p === 'reading.json') continue
    if (p.endsWith('.riv')) animations++
    else images++
  }
  const items = group.items.map(item => ({
    id: item.id,
    name: item.name,
    template: item.template,
    category: templates[item.template]?.[0] || '',
    trigger: item.trigger || '',
    aliases: item.aliases || [],
    note: item.note || ''
  }))
  return {
    meta: packMeta,
    reading,
    bundleFiles,
    warnings,
    items,
    stats: {
      items: items.length,
      images,
      animations,
      bytes: archiveSize,
      files: bundleFiles.size
    }
  }
}
