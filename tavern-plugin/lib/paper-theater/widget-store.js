// 纸上剧场全局自定义物理互动小组件存储与版本历史管理。
import { createHash, randomBytes } from 'node:crypto'
import { decodeMedia, imageKind } from '../../packages/dsh-asset-library/lib/pack-v2/media.js'
import { validateShortId } from '../../packages/dsh-presentation-protocol/src/asset-packs.js'
import {
  auditWidgetHtml,
  MAX_WIDGET_HTML_BYTES,
  normalizeSkinPresets,
  normalizeTextureSlots,
  normalizeWidgetLabels,
  WIDGET_EMBLEM_PRESETS
} from './widget-prompt.js'

const INDEX_PATH = 'paper-theater/widgets/index.json'
const ITEM_PATH = id => `paper-theater/widgets/items/${id}.json`
const MEDIA_PATH = digest => `paper-theater/widgets/media/${digest}`
const DIGEST_RE = /^[0-9a-f]{64}$/
const SLOT_KEY_RE = /^[a-zA-Z0-9_-]{1,32}$/
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])
const DEFAULT_MAX_VERSIONS = 12

const sha256 = data => createHash('sha256').update(data).digest('hex')
const check = (ok, message) => { if (!ok) throw new Error(message) }
const validField = s => typeof s === 'string' && s.trim() === s && !!s && !/[【】｜|\r\n]/.test(s)

function slugifyId(name) {
  const ascii = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  const rand = randomBytes(3).toString('hex')
  const base = ascii && /^[a-z0-9]/.test(ascii) ? ascii : 'widget'
  return `${base}-${rand}`.slice(0, 64)
}

function summarize(item) {
  return {
    id: item.id,
    name: item.name,
    trigger: item.trigger,
    aliases: item.aliases || [],
    note: item.note || '',
    morph: item.morph || item.name,
    fieldNames: item.fieldNames || [],
    minFields: item.minFields || 1,
    sample: item.sample || [],
    skinPresets: item.skinPresets || [],
    defaultSkin: item.defaultSkin || '',
    defaultEmblem: item.defaultEmblem || 'none',
    textureSlotCount: (item.textureSlots || []).length,
    hasHtml: Boolean(item.html && item.html.trim()),
    version: item.version || 1,
    versionCount: (item.versions || []).length,
    updatedAt: item.updatedAt || item.createdAt || 0,
    createdAt: item.createdAt || 0,
    auditOk: Boolean(item.auditOk)
  }
}

export function createPaperWidgetStore({ store }) {
  async function readIndex() {
    const raw = await store.readJson(INDEX_PATH).catch(() => null)
    if (!raw || !Array.isArray(raw.items)) return { version: 1, items: [] }
    return raw
  }

  async function writeIndex(items) {
    await store.writeJson(INDEX_PATH, { version: 1, items })
  }

  async function list() {
    const index = await readIndex()
    return [...index.items].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }

  async function get(id) {
    validateShortId(id, '小组件 ID')
    check(!RESERVED_IDS.has(id), '非法的小组件 ID')
    const data = await store.readJson(ITEM_PATH(id)).catch(() => null)
    return data && data.id === id ? data : null
  }

  async function listAllFull() {
    const summaries = await list()
    const out = []
    for (const s of summaries) {
      if (!s?.id || RESERVED_IDS.has(s.id)) continue
      try {
        const full = await get(s.id)
        if (full && typeof full.html === 'string' && full.html.trim()) out.push(full)
      } catch (error) {
        console.warn('纸上剧场：读取小组件失败，已跳过', s.id, error?.message || error)
      }
    }
    return out
  }

  async function readMedia(digest) {
    if (typeof digest !== 'string' || !DIGEST_RE.test(digest)) return null
    return await store.readBytes(MEDIA_PATH(digest)).catch(() => null)
  }

  async function save(input, { summary = '保存更新', maxVersions = DEFAULT_MAX_VERSIONS } = {}) {
    check(input && typeof input === 'object', '小组件数据无效')
    const now = Date.now()
    const rawId = typeof input.id === 'string' ? input.id.trim() : ''
    const id = rawId || slugifyId(input.name)
    validateShortId(id, '小组件 ID')
    check(!RESERVED_IDS.has(id), '小组件 ID 不能为保留字')

    const existing = await get(id)
    const name = String(input.name ?? existing?.name ?? '').trim()
    const trigger = String(input.trigger ?? existing?.trigger ?? name.slice(0, 12)).trim()
    check(validField(name), '请填写合法的小组件名称（不含【】、竖线或换行）')
    check(validField(trigger), '请填写合法的触发词（不含【】、竖线或换行）')

    const aliasesRaw = Array.isArray(input.aliases) ? input.aliases : (existing?.aliases || [])
    const aliases = [...new Set(aliasesRaw.map(a => String(a ?? '').trim()).filter(a => a && a !== trigger))]
    check(aliases.every(validField), '别名格式无效（不能包含【】、竖线或换行）')

    const note = String(input.note ?? existing?.note ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
    const morph = String(input.morph ?? existing?.morph ?? name).replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
    const interaction = String(input.interaction ?? existing?.interaction ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240)
    const sampleTheme = String(input.sampleTheme ?? existing?.sampleTheme ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
    const extraRequirements = String(input.extraRequirements ?? existing?.extraRequirements ?? '').trim().slice(0, 2000)

    const fieldNamesRaw = Array.isArray(input.fieldNames) ? input.fieldNames : (existing?.fieldNames || [])
    const fieldNames = fieldNamesRaw.map(f => String(f ?? '').trim()).filter(Boolean)
    check(fieldNames.length >= 1 && fieldNames.length <= 6 && fieldNames.every(validField), '字段名须为 1~6 个非空合法文本')

    const minFieldsRaw = input.minFields !== undefined ? Number(input.minFields) : (existing?.minFields || fieldNames.length)
    const minFields = Math.max(1, Math.min(fieldNames.length, Number.isInteger(minFieldsRaw) ? minFieldsRaw : fieldNames.length))

    const sampleRaw = Array.isArray(input.sample) ? input.sample : (existing?.sample || [])
    const sample = sampleRaw.map(s => String(s ?? '').trim())
    while (sample.length > minFields && !sample[sample.length - 1]) sample.pop()
    check(sample.length >= minFields && sample.length <= fieldNames.length && sample.every(validField),
      `示例值数量须在 ${minFields}~${fieldNames.length} 个之间且不含【】、竖线或换行`)

    const skinPresets = normalizeSkinPresets(input.skinPresets ?? existing?.skinPresets)
    check(skinPresets.length >= 1 && skinPresets.length <= 12, '材质预设须在 1~12 套之间')
    const rawDefaultSkin = String(input.defaultSkin ?? existing?.defaultSkin ?? skinPresets[0].key).trim()
    const defaultSkin = skinPresets.some(p => p.key === rawDefaultSkin)
      ? rawDefaultSkin
      : (skinPresets.find(p => p.label === rawDefaultSkin)?.key || skinPresets[0].key)

    const rawEmblem = String(input.defaultEmblem ?? existing?.defaultEmblem ?? 'none').trim()
    const defaultEmblem = Object.hasOwn(WIDGET_EMBLEM_PRESETS, rawEmblem) ? rawEmblem : 'none'
    const labels = normalizeWidgetLabels(input.labels ?? existing?.labels)

    // 处理纹理槽位及图片上传
    const slotsInput = input.textureSlots !== undefined ? input.textureSlots : (existing?.textureSlots || [])
    const normalizedSlots = normalizeTextureSlots(slotsInput)
    const prevSlotMap = new Map((existing?.textureSlots || []).map(s => [s.key, s]))
    const pendingMedia = new Map()
    const textureSlots = []
    for (const slot of normalizedSlots) {
      check(SLOT_KEY_RE.test(slot.key), '纹理槽位键名无效：' + slot.key)
      const savedSlot = {
        key: slot.key,
        label: slot.label,
        description: slot.description || ''
      }
      if (typeof slot.upload === 'string' && slot.upload.trim()) {
        const rawB64 = slot.upload.replace(/^data:image\/[a-zA-Z+.-]+;base64,/, '')
        const bytes = Buffer.from(rawB64, 'base64')
        check(bytes.length > 8 && bytes.length <= 8 * 1024 ** 2, '纹理图片须在 8 MiB 以内')
        const ext = imageKind(bytes)
        check(ext === 'png' || ext === 'jpeg' || ext === 'webp', '纹理图片仅支持 PNG、JPEG 和 WebP')
        const { width, height } = await decodeMedia(bytes, { ext, size: bytes.length })
        const digest = sha256(bytes)
        pendingMedia.set(digest, bytes)
        savedSlot.media = { digest, mime: 'image/' + ext, width, height }
      } else if (!slot.clearMedia) {
        const prev = prevSlotMap.get(slot.key)
        if (slot.media && DIGEST_RE.test(slot.media.digest) && prev?.media?.digest === slot.media.digest) {
          savedSlot.media = prev.media
        } else if (prev?.media && DIGEST_RE.test(prev.media.digest) && input.textureSlots === undefined) {
          savedSlot.media = prev.media
        } else if (prev?.media && DIGEST_RE.test(prev.media.digest) && slot.media?.digest === prev.media.digest) {
          savedSlot.media = prev.media
        }
      }
      textureSlots.push(savedSlot)
    }

    const html = input.html !== undefined ? String(input.html ?? '') : (existing?.html || '')
    const htmlBytes = Buffer.byteLength(html, 'utf8')
    check(htmlBytes <= MAX_WIDGET_HTML_BYTES, '小组件 HTML 体积超过 1 MiB 上限')

    const audit = auditWidgetHtml(html, { name, trigger, fieldNames, minFields, skinPresets, textureSlots })
    const prevVersions = Array.isArray(existing?.versions) ? existing.versions : []
    const htmlChanged = !existing || html !== existing.html
    let version = existing?.version || 1
    let versions = [...prevVersions]
    if (htmlChanged && html.trim()) {
      version = existing ? (existing.version || 1) + 1 : 1
      versions.push({
        version,
        createdAt: now,
        summary: String(summary || '保存更新').replace(/[\r\n]+/g, ' ').trim().slice(0, 80),
        html
      })
      if (versions.length > maxVersions) {
        versions = versions.slice(versions.length - maxVersions)
      }
    } else if (!existing) {
      version = 1
    }

    for (const [digest, bytes] of pendingMedia) {
      await store.writeBytes(MEDIA_PATH(digest), bytes)
    }

    const record = {
      id,
      name,
      trigger,
      aliases,
      note,
      morph,
      interaction,
      fieldNames,
      minFields,
      sample,
      skinPresets,
      defaultSkin,
      defaultEmblem,
      labels,
      textureSlots,
      sampleTheme,
      extraRequirements,
      html,
      version,
      versions,
      auditOk: audit.ok,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    }

    await store.writeJson(ITEM_PATH(id), record)
    const index = await readIndex()
    const nextSummary = summarize(record)
    const nextItems = index.items.filter(item => item.id !== id)
    nextItems.push(nextSummary)
    await writeIndex(nextItems)

    return { widget: record, summary: nextSummary, audit }
  }

  async function restoreVersion(id, targetVersion) {
    const existing = await get(id)
    check(existing, '找不到小组件：' + id)
    const num = Number(targetVersion)
    const found = (existing.versions || []).find(v => v.version === num)
    check(found, '找不到版本 v' + targetVersion)
    return await save({ ...existing, html: found.html }, { summary: `回退自 v${num}` })
  }

  async function remove(id) {
    validateShortId(id, '小组件 ID')
    check(!RESERVED_IDS.has(id), '非法的小组件 ID')
    await store.remove(ITEM_PATH(id)).catch(() => {})
    const index = await readIndex()
    const nextItems = index.items.filter(item => item.id !== id)
    await writeIndex(nextItems)
    return { removed: true, id }
  }

  return { list, get, listAllFull, save, restoreVersion, remove, readMedia }
}
