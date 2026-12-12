import { CHARACTER_LIBRARY_VERSION } from './character-library.js'
import { libraryPromptFields } from './library-prompts.js'
import { OUTFIT_FIELDS, needsOutfitMigration, normalizeOutfitParts } from './outfit-parts.js'
import { normalizeCharacterLoras } from './comfy-dynamic.js'
import { normalizeReferenceImage, normalizeConsistencyText } from './reference-images.js'
import { splitTags } from './prompt-text.js'

/** 人物库三类定义。continuity 默认不注入（它随剧情变）。 */
export const DEFINITION_KINDS = {
  characters: { label: '人物', fields: ['name', 'match', 'appearance', 'outfit', 'continuity'] },
  settings: { label: '场景', fields: ['name', 'match', 'layout', 'materials', 'lighting', 'continuity'] },
  props: { label: '物件', fields: ['name', 'match', 'appearance', 'continuity'] },
}
export const DEFAULT_OFF_FIELDS = new Set(['continuity'])

/**
 * 人物的"可见块"划分（借用 st-chatu8 的思路）：按看得见什么、什么视角、穿不穿，
 * 分别写。镜头切到哪一块就带哪一块，避免把全身细节全塞进一张近景。
 */
export const CHARACTER_TRAITS = [
  ['feature', '性格气质'], ['face', '五官外貌'], ['faceBack', '五官外貌背面'],
  ['bodySFW', '上半身SFW'], ['bodySFWBack', '上半身SFW背面'], ['lowerSFW', '下半身SFW'], ['lowerSFWBack', '下半身SFW背面'],
  ['bodyNSFW', '上半身NSFW'], ['bodyNSFWBack', '上半身NSFW背面'], ['lowerNSFW', '下半身NSFW'], ['lowerNSFWBack', '下半身NSFW背面'],
  ['negative', '负面'],
]
/** 旧版字段名 → 新版，读老数据时用。 */
const LEGACY_TRAITS = { fullSFW: 'lowerSFW', fullNSFW: 'lowerNSFW', faceBack: 'faceBack' }

/** 服装字段（新字段与旧通用库字段）统一由 outfit-parts.js 定义。 */

function referenceFields(raw) {
  const fields = {}
  if (raw && Object.hasOwn(raw, 'referenceImage')) fields.referenceImage = normalizeReferenceImage(raw.referenceImage)
  if (raw && Object.hasOwn(raw, 'consistencyText')) fields.consistencyText = normalizeConsistencyText(raw.consistencyText)
  return fields
}

export function normalizeOutfit(raw, index) {
  const merged = normalizeOutfitParts(raw ?? {})
  const item = {
    ...referenceFields(raw),
    ...libraryPromptFields(raw),
    id: String(raw?.id ?? `outfit-${index + 1}`),
    name: String(raw?.name ?? `通用服装 ${index + 1}`),
    enabled: raw?.enabled !== false,
    ...(raw?.nsfw === true ? { nsfw: true } : {}),
  }
  for (const key of OUTFIT_FIELDS) item[key] = String(merged[key] ?? '')
  return item
}

export function normalizeCharacter(raw, index) {
  const item = {
    ...referenceFields(raw),
    ...libraryPromptFields(raw),
    comfyLoras: normalizeCharacterLoras(raw?.comfyLoras),
    id: String(raw?.id ?? `characters-${index + 1}`),
    enabled: raw?.enabled !== false,
    name: String(raw?.name ?? ''),
    match: Array.isArray(raw?.match) ? raw.match.join(', ') : String(raw?.match ?? ''),
    // 形态线索：同一角色的这个形态在画面里的标志（如 fox ears, fox tail, 狐耳），用来自动选形态。
    formCues: Array.isArray(raw?.formCues) ? raw.formCues.join(', ') : String(raw?.formCues ?? ''),
    continuity: String(raw?.continuity ?? ''),
    note: String(raw?.note ?? ''),
    // 分组：只用于人物库列表的分组排序和搜索，不参与关键词触发、宏解析或提示词。
    group: String(raw?.group ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40),
    inject: raw?.inject && typeof raw.inject === 'object' ? { ...raw.inject } : {},
    // 绑定到哪些卡（空 = 所有卡都能用）；可复用的通用服装 id
    cards: Array.isArray(raw?.cards) ? raw.cards.map(String) : splitTags(raw?.cards),
    outfitRefs: Array.isArray(raw?.outfitRefs) ? raw.outfitRefs.map(String) : splitTags(raw?.outfitRefs),
    ...(raw?.figureId ? { figureId: String(raw.figureId) } : {}),
    ...(raw?.figurePackId ? { figurePackId: String(raw.figurePackId) } : {}),
  }
  const traits = raw?.traits && typeof raw.traits === 'object' ? { ...raw.traits } : {}
  // 兼容最老的单字段写法
  if (!traits.face && raw?.appearance) traits.face = String(raw.appearance)
  for (const [oldKey, newKey] of Object.entries(LEGACY_TRAITS)) {
    if (traits[oldKey] && !traits[newKey]) traits[newKey] = traits[oldKey]
  }
  item.traits = {}
  for (const [key] of CHARACTER_TRAITS) item.traits[key] = String(traits[key] ?? '')
  const outfits = Array.isArray(raw?.outfits) ? raw.outfits.slice() : []
  if (!outfits.length && raw?.outfit) outfits.push({ id: 'o1', name: '常服', body: String(raw.outfit), default: true })
  item.outfits = outfits.map((outfit, j) => {
    // 与通用服装库同一套字段：旧 body/bodyBack/fullBack 只做读入兼容（body→upper、fullBack/bodyBack→back）。
    const parts = normalizeOutfitParts(outfit)
    return {
      ...referenceFields(outfit),
      ...libraryPromptFields(outfit),
      ...(Object.hasOwn(outfit ?? {}, 'characterOutfitImage') ? {
        characterOutfitImage: normalizeReferenceImage(outfit.characterOutfitImage),
      } : {}),
      id: String(outfit?.id ?? `outfit-${index + 1}-${j + 1}`),
      name: String(outfit?.name ?? `服装 ${j + 1}`),
      upper: String(parts.upper ?? ''),
      upperBack: String(outfit?.upperBack ?? ''), lowerBack: String(outfit?.lowerBack ?? ''),
      lower: String(outfit?.lower ?? ''),
      shoes: String(outfit?.shoes ?? ''),
      // 角色服装的老字段 bodyBack 以前被当成配饰（旧版就是 accessory ?? bodyBack），保持这个读法，
      // 背面只认 back / fullBack，免得老的配饰升级后跑到背面去。
      accessory: String(outfit?.accessory ?? outfit?.bodyBack ?? ''),
      full: String(outfit?.full ?? ''),
      back: String(outfit?.back ?? outfit?.fullBack ?? ''),
      negative: String(outfit?.negative ?? ''),
      enabled: outfit?.enabled !== false,
      default: outfit?.default === true,
      ...(outfit?.nsfw === true ? { nsfw: true } : {}),
    }
  })
  return item
}

export function normalizeDefinition(kind, raw, index) {
  if (kind === 'characters') return normalizeCharacter(raw, index)
  const item = { id: String(raw?.id ?? `${kind}-${index + 1}`), enabled: raw?.enabled !== false }
  for (const field of DEFINITION_KINDS[kind].fields) {
    const value = raw?.[field]
    item[field] = typeof value === 'string' ? value : (Array.isArray(value) ? value.join(', ') : '')
  }
  item.inject = raw?.inject && typeof raw.inject === 'object' ? { ...raw.inject } : {}
  return item
}

/** 旧版通用服装库只有 body/full/bodyBack/fullBack；人物条目里的旧字段同理。 */
export function definitionsNeedOutfitMigration(raw) {
  if (!raw || typeof raw !== 'object') return false
  const list = (value) => Array.isArray(value) ? value : []
  if (list(raw.outfits).some(outfit => needsOutfitMigration(outfit, { shared: true }))) return true
  return list(raw.characters).some(character => list(character?.outfits).some(outfit => needsOutfitMigration(outfit)))
}

export function normalizeDefinitions(raw) {
  const source = raw ?? {}
  return {
    version: CHARACTER_LIBRARY_VERSION,
    characters: (source.characters ?? []).map((item, i) => normalizeDefinition('characters', item, i)),
    settings: (source.settings ?? []).map((item, i) => normalizeDefinition('settings', item, i)),
    props: (source.props ?? []).map((item, i) => normalizeDefinition('props', item, i)),
    outfits: (source.outfits ?? []).map((item, i) => normalizeOutfit(item, i)),
  }
}

/** 完全空的角色（没名字、没外貌、没任何字段）不能入库 —— 曾经因为解析失败写进过两个空白条目。 */
export function isEmptyCharacter(character) {
  if (!character || typeof character !== 'object') return true
  if (String(character.name ?? '').trim()) return false
  if (String(character.traits?.face ?? '').trim()) return false
  return !Object.values(character.traits ?? {}).some(v => String(v ?? '').trim())
}
