import { randomUUID } from 'node:crypto'

/**
 * 角色批量生成器：以卡片里的角色为原型，批量产出完整角色设定
 * （traits 正面/背面 × SFW/NSFW 分块 + 服装），支持任意年龄段与 NSFW。
 *
 * 纯函数，不依赖 LLM / 磁盘，方便单测。
 * 与 outfit-generator 的分工：那边管「给已有角色加衣服」，这边管「造角色 + 连带造衣服」。
 */

/** 角色的 traits 分块字段，顺序即提示词里的顺序。 */
export const TRAIT_BLOCKS = [
  ['feature', '角色特征（气质与画风，不写年龄）'],
  ['face', '正面五官：眼睛、鼻子、嘴唇、脸型、发型正面'],
  ['faceBack', '背面头部：后脑勺、发型背面、耳朵背面、颈后'],
  ['bodySFW', '有衣物时正面身体：身高、体型、肩、胸廓、手臂、腿型'],
  ['bodySFWBack', '有衣物时背面身体：背、肩胛骨、腰、臀、腿背面'],
  ['lowerSFW', '有衣物时下半身正面：腰线、胯、大腿、小腿、脚'],
  ['lowerSFWBack', '有衣物时下半身背面：臀、大腿后侧、小腿、脚踝'],
  ['bodyNSFW', '裸露时正面身体：胸部、锁骨、腹部、腰侧'],
  ['bodyNSFWBack', '裸露时背面身体：背部、脊柱线、腰窝、臀部'],
  ['lowerNSFW', '裸露时下半身正面：胯部、大腿、膝、小腿、脚'],
  ['lowerNSFWBack', '裸露时下半身背面：臀下缘、大腿后侧、膝窝、脚跟'],
  ['negative', '这个角色身上不该出现的东西（绝不写年龄、体型、发色等本体特征）'],
]

export const AGE_BANDS = ['child', 'teen', 'adult']

function textOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' ? value.trim() : ''
}

function listOf(value) {
  if (!value) return []
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean)
  return String(value).split(/[,，、]/).map(s => s.trim()).filter(Boolean)
}

/** 从模型输出里抠 JSON 数组，容忍围栏与废话。 */
function extractJsonList(text) {
  const raw = String(text ?? '')
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = []
  if (fenced) candidates.push(fenced[1])
  candidates.push(raw)
  const bracket = raw.indexOf('[')
  if (bracket >= 0) candidates.push(raw.slice(bracket))
  for (const candidate of candidates) {
    const trimmed = String(candidate).trim()
    if (!trimmed) continue
    try { return JSON.parse(trimmed) } catch {}
    const cut = Math.max(trimmed.lastIndexOf(']'), trimmed.lastIndexOf('}'))
    if (cut > 0) { try { return JSON.parse(trimmed.slice(0, cut + 1)) } catch {} }
  }
  return null
}

function normalizeTraits(raw) {
  const traits = {}
  for (const [key] of TRAIT_BLOCKS) traits[key] = textOf(raw?.[key])
  return traits
}

function normalizeOutfits(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  const seen = new Set()
  let hasDefault = false
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const name = textOf(item.name)
    if (!name || seen.has(name)) continue
    if (!textOf(item.upper) && !textOf(item.lower)) continue
    seen.add(name)
    const isDefault = item.default === true && !hasDefault
    if (isDefault) hasDefault = true
    out.push({
      id: 'o-' + randomUUID().slice(0, 8),
      name,
      upper: textOf(item.upper),
      lower: textOf(item.lower),
      shoes: textOf(item.shoes),
      upperBack: textOf(item.upperBack), lowerBack: textOf(item.lowerBack),
      accessory: textOf(item.accessory),
      full: textOf(item.full),
      back: textOf(item.back),
      negative: textOf(item.negative),
      nsfw: item.nsfw === true,
      enabled: true,
      default: isDefault,
    })
  }
  return out
}

/**
 * 把模型输出解析成角色数组。
 * 只保留结构完整的角色（有名字 + 至少一个 traits 块非空）。
 */
export function parseCharacters(text) {
  const parsed = extractJsonList(text)
  const list = Array.isArray(parsed) ? parsed
    : parsed && Array.isArray(parsed.characters) ? parsed.characters
      : parsed && typeof parsed === 'object' ? [parsed] : []

  const characters = []
  let dropped = 0
  const seen = new Set()
  for (const item of list) {
    if (!item || typeof item !== 'object') { dropped++; continue }
    const name = textOf(item.name)
    if (!name || name.length > 20 || seen.has(name)) { dropped++; continue }
    const traits = normalizeTraits(item.traits)
    const filled = TRAIT_BLOCKS.filter(([key]) => traits[key]).length
    if (!filled) { dropped++; continue }
    seen.add(name)
    const aliases = listOf(item.match)
    characters.push({
      id: 'card-' + randomUUID().slice(0, 12),
      enabled: true,
      name,
      match: aliases.length ? aliases.join(', ') : name,
      continuity: '',
      note: textOf(item.note),
      inject: {},
      cards: [],
      outfitRefs: [],
      traits,
      outfits: normalizeOutfits(item.outfits),
    })
  }
  return { characters, dropped }
}
