import * as zlib from 'node:zlib'
import { readFile, stat } from 'node:fs/promises'
import { CAST_EMOTIONS } from './cast-annotation.js'
import { readZipEntries } from './zip-entries.js'
import { zipEntryPath } from './zip-file.js'
import figureResolution from '../../packages/dsh-presentation-protocol/src/figure-resolution.cjs'

// The card's main character among its cast characters, by the shared figure resolver (its exact name, else an alias only
// one character has); null when none or several.
function mainCharacter(characters, mainName) {
  const found = figureResolution.resolveFigureName(characters.map((character, index) => ({ name: character.name, aliases: character.aliases || [], index })), String(mainName || ''))
  return found.status === 'resolved' ? characters[found.row.index] : null
}

// Character material carried by a card file (Wiki「设计：tavern-to-galgame」): Character Card V3
// `data.assets` in CHARX (`embeded://`), RisuAI PNG chunks (`chara-ext-asset_:N` → `__asset:N`),
// `data:` URIs in JSON, RisuAI's own `extensions.risuai.emotions`, and Tavern's `extensions.dsh_tavern.cast`.

export const MAX_CARD_ASSETS = 4096
export const MAX_CARD_ASSET_BYTES = 64 * 1024 * 1024
export const MAX_CARD_ASSETS_BYTES = 512 * 1024 * 1024
export const MAX_CARD_JSON_BYTES = 128 * 1024 * 1024
export const MAX_CARD_PNG_BYTES = 128 * 1024 * 1024

// Names card authors give expressions, mapped to SillyTavern's 28 emotions.
const EMOTION_WORDS = {
  joy: ['happy', 'happiness', 'smile', 'smiling', 'glad', 'cheerful', 'laugh', 'laughing', 'grin', '高兴', '快乐', '微笑', '笑', '喜悦', '愉快', '大笑'],
  sadness: ['sad', 'unhappy', 'cry', 'crying', 'tears', 'depressed', '伤心', '悲伤', '哭', '哭泣', '失落'],
  anger: ['angry', 'mad', 'furious', 'rage', '愤怒', '发怒', '怒'],
  annoyance: ['annoyed', 'irritated', 'pout', '不耐烦'],
  embarrassment: ['embarrassed', 'shy', 'blush', 'blushing', 'flustered', '脸红', '尴尬', '羞涩', '羞'],
  surprise: ['surprised', 'shocked', 'shock', 'astonished', '吃惊', '震惊'],
  fear: ['afraid', 'scared', 'frightened', 'terrified', '恐惧', '惊恐'],
  nervousness: ['nervous', 'anxious', 'worried', '不安', '焦虑'],
  neutral: ['default', 'normal', 'idle', 'calm', 'base', 'main', '默认', '普通', '正常', '无表情', '常态', '立绘'],
  love: ['loving', 'affection', 'affectionate', 'heart', '爱', '喜欢', '心动'],
  disgust: ['disgusted', 'gross', '厌恶', '恶心'],
  confusion: ['confused', 'puzzled', '疑惑', '迷惑'],
  curiosity: ['curious', 'interested'],
  excitement: ['excited', '激动'],
  pride: ['proud', 'smug', '骄傲', '自豪'],
  disappointment: ['disappointed'],
  relief: ['relieved', '松了口气'],
  remorse: ['sorry', 'guilty', 'apologetic', '后悔', '内疚', '愧疚'],
  gratitude: ['grateful', 'thankful', 'thanks', '感谢'],
  caring: ['gentle', 'kind', '温柔'],
  desire: ['lust', 'seductive', '诱惑'],
  amusement: ['amused', 'funny', '好笑'],
  admiration: ['admire', '崇拜'],
  approval: ['agree', '认同'],
  disapproval: ['disapprove', 'frown', '皱眉'],
  optimism: ['hopeful'],
  realization: ['恍然大悟']
}
// name → [slot, rank]: the emotion's own name or label ranks 0, then synonyms in listed order.
const EMOTION_INDEX = new Map()
for (const [slot, label] of Object.entries(CAST_EMOTIONS)) { EMOTION_INDEX.set(slot, [slot, 0]); EMOTION_INDEX.set(label, [slot, 0]) }
for (const [slot, words] of Object.entries(EMOTION_WORDS)) words.forEach((word, index) => { if (!EMOTION_INDEX.has(word)) EMOTION_INDEX.set(word, [slot, index + 1]) })

function emotionEntry(name) {
  const text = String(name || '').trim().toLowerCase()
  if (!text) return null
  const plain = text.replace(/\.[a-z0-9]+$/, '').replace(/[\s_\-.]*\d+$/, '').replace(/[\s_-]+/g, ' ').trim()
  return EMOTION_INDEX.get(plain) || EMOTION_INDEX.get(plain.replace(/ /g, '')) || null
}

/** One of the 28 emotion names for an expression's name, or null. */
export function emotionSlot(name) { return emotionEntry(name)?.[0] || null }

/** How close a name is to its emotion: lower is closer ('sad' beats 'crying' for sadness). */
export function emotionRank(name) { return emotionEntry(name)?.[1] ?? Infinity }

function extOf(value, fallback = 'bin') {
  const ext = String(value || '').trim().toLowerCase().replace(/^\./, '')
  return /^[a-z0-9]{1,10}$/.test(ext) && ext !== 'unknown' ? ext : fallback
}

function parsePngTextChunk(buffer, start, end, type, matchKeyword, maxInflatedBytes) {
  const separator = buffer.subarray(start, Math.min(start + 80, end)).indexOf(0)
  if (separator <= 0) return null
  const keyword = buffer.toString('latin1', start, start + separator)
  if (matchKeyword && !matchKeyword(keyword, type)) return null
  const pos = start + separator + 1
  if (type === 'tEXt') return { type, keyword, bytes: buffer.subarray(pos, end), utf8: false }
  if (type === 'zTXt') {
    if (pos >= end || buffer[pos] !== 0) return null
    try { return { type, keyword, bytes: zlib.inflateSync(buffer.subarray(pos + 1, end), { maxOutputLength: maxInflatedBytes }), utf8: false } }
    catch { return null }
  }
  if (type === 'iTXt') {
    if (pos + 2 > end) return null
    const compressionFlag = buffer[pos], compressionMethod = buffer[pos + 1]
    const langSep = buffer.subarray(pos + 2, end).indexOf(0)
    if (langSep < 0) return null
    const transStart = pos + 2 + langSep + 1
    const transSep = buffer.subarray(transStart, end).indexOf(0)
    if (transSep < 0) return null
    const textRaw = buffer.subarray(transStart + transSep + 1, end)
    if (compressionFlag === 0) return { type, keyword, bytes: textRaw, utf8: true }
    if (compressionFlag === 1 && compressionMethod === 0) {
      try { return { type, keyword, bytes: zlib.inflateSync(textRaw, { maxOutputLength: maxInflatedBytes }), utf8: true } }
      catch { return null }
    }
  }
  return null
}

function readPngTextChunks(buffer, { matchKeyword, maxInflatedBytes = MAX_CARD_JSON_BYTES, strict = false, errors = {} } = {}) {
  const found = []
  if (!isPng(buffer)) {
    if (strict) throw new Error(errors.invalid ?? '无法识别的角色卡 PNG')
    return found
  }
  let offset = 8
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8)
    const start = offset + 8, end = start + length
    if (end + 4 > buffer.length) {
      if (strict) throw new Error(errors.damaged ?? '人物卡 PNG 数据损坏')
      break
    }
    if (PNG_TEXT_TYPES.includes(type)) {
      const chunk = parsePngTextChunk(buffer, start, end, type, matchKeyword, maxInflatedBytes)
      if (chunk) found.push(chunk)
    }
    if (type === 'IEND') break
    offset = end + 4
  }
  return found
}

function normalizeCardChunkBase64(bytes) {
  const utf8Text = bytes.toString('utf8').replace(/^\uFEFF/, '').trim()
  if (utf8Text.startsWith('{')) {
    try {
      const parsed = JSON.parse(utf8Text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return Buffer.from(utf8Text, 'utf8').toString('base64')
    } catch {}
  }
  const compact = bytes.toString('latin1').replace(/\s+/g, '')
  if (!compact) return null
  try {
    const raw = Buffer.from(compact, 'base64')
    const parsed = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return raw.toString('base64')
  } catch {}
  return null
}

function pngTextChunks(buffer) {
  const chunks = new Map()
  const parsed = readPngTextChunks(buffer, {
    matchKeyword: keyword => {
      const lower = keyword.toLowerCase()
      return lower === 'ccv3' || lower === 'chara' || lower.startsWith('chara-ext-asset_')
    }
  })
  for (const chunk of parsed) {
    const lower = chunk.keyword.toLowerCase()
    if (lower === 'ccv3' || lower === 'chara') {
      const normalized = normalizeCardChunkBase64(chunk.bytes)
      const value = normalized ? Buffer.from(normalized, 'latin1') : chunk.bytes
      if (normalized || !chunks.has(lower)) chunks.set(lower, value)
      if (chunk.keyword !== lower && (normalized || !chunks.has(chunk.keyword))) chunks.set(chunk.keyword, value)
    } else {
      chunks.set(chunk.keyword, chunk.bytes)
    }
  }
  return chunks
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => { let value = index; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1; return value >>> 0 })
const crc32 = typeof zlib.crc32 === 'function' ? data => zlib.crc32(data) : data => { let value = 0xffffffff; for (const byte of data) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8); return (value ^ 0xffffffff) >>> 0 }

export function isPng(bytes) { return Buffer.isBuffer(bytes) && bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a }

/** Import payloads scan all PNG text chunks (tEXt/zTXt/iTXt) and prefer ccv3 over chara. */
export function pngCardPayload(buffer, name, errors = {}, { rawBytes = false } = {}) {
  const matched = readPngTextChunks(buffer, {
    matchKeyword: keyword => { const lower = keyword.toLowerCase(); return lower === 'ccv3' || lower === 'chara' },
    strict: true,
    errors
  })
  let validCcv3 = null, validChara = null, fallbackCcv3 = null, fallbackChara = null
  for (const chunk of matched) {
    const lower = chunk.keyword.toLowerCase()
    const normalized = normalizeCardChunkBase64(chunk.bytes)
    const raw = normalized || chunk.bytes.toString(chunk.utf8 ? 'utf8' : 'latin1').replace(/\s+/g, '')
    if (!raw) continue
    if (lower === 'ccv3') {
      if (normalized) validCcv3 = normalized
      else fallbackCcv3 ??= raw
    } else {
      if (normalized) validChara = normalized
      else fallbackChara ??= raw
    }
  }
  const b64 = validCcv3 || validChara || fallbackCcv3 || fallbackChara
  if (!b64) throw new Error(errors.missing ?? 'PNG 中未找到角色卡数据（chara/ccv3 文本块）')
  return { kind: 'png', name, b64, ...(rawBytes ? { fileBytes: buffer } : { fileB64: buffer.toString('base64') }) }
}

export function cardPngBytes(payload) {
  return Buffer.isBuffer(payload.fileBytes) ? payload.fileBytes : Buffer.from(String(payload.fileB64 || ''), 'base64')
}

export async function readCardDocument(file, name) {
  const json = /\.json$/i.test(name)
  const limit = json ? MAX_CARD_JSON_BYTES : MAX_CARD_PNG_BYTES
  const tooLarge = () => new Error((json ? 'JSON' : 'PNG') + ' 人物卡超过 ' + limit / 1024 ** 2 + ' MiB')
  if ((await stat(file)).size > limit) throw tooLarge()
  const bytes = await readFile(file)
  if (bytes.length > limit) throw tooLarge()
  if (json) return { kind: 'text', name, text: bytes.toString('utf8').replace(/^\uFEFF/, '') }
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x504b0304) throw new Error('这是卡 ZIP，请用「导入卡 ZIP」打开')
  return pngCardPayload(bytes, name, {}, { rawBytes: true })
}

const PNG_TEXT_TYPES = ['tEXt', 'zTXt', 'iTXt']

/** A `tEXt` chunk holding `text` base64-encoded under `keyword`, the way card PNGs store cards. */
export function pngCardTextChunk(keyword, text) {
  const body = Buffer.concat([Buffer.from('tEXt'), Buffer.from(keyword + '\u0000', 'latin1'), Buffer.from(Buffer.from(text, 'utf8').toString('base64'), 'latin1')])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body), body.length + 4)
  return chunk
}

/** The raw text chunks (tEXt/zTXt/iTXt, length and CRC included) of a PNG, in order. */
export function pngRawTextChunks(png) {
  const found = []
  if (!isPng(png)) return found
  let offset = 8
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8), end = offset + 12 + length
    if (end > png.length || type === 'IEND') break
    if (PNG_TEXT_TYPES.includes(type)) found.push(png.subarray(offset, end))
    offset = end
  }
  return found
}

/** `png`'s pixels with its own text chunks dropped and `chunks` (raw chunk buffers) put before IEND. */
export function pngWithTextChunks(png, chunks) {
  if (!isPng(png)) throw new Error('卡面不是有效的 PNG')
  const parts = [png.subarray(0, 8)]
  let offset = 8
  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8), end = offset + 12 + length
    if (end > png.length) throw new Error('卡面 PNG 损坏')
    if (type === 'IEND') return Buffer.concat([...parts, ...chunks, png.subarray(offset, end)])
    if (!PNG_TEXT_TYPES.includes(type)) parts.push(png.subarray(offset, end))
    offset = end
  }
  throw new Error('卡面 PNG 缺少结束块')
}

/** A PNG cover carrying the card as a `ccv3` text chunk, its other text chunks dropped. */
export function pngWithCard(png, cardText) {
  return pngWithTextChunks(png, [pngCardTextChunk('ccv3', cardText)])
}

function decodeCardText(text) {
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object') throw new Error('人物卡数据不是 JSON 对象')
  return value
}

/**
 * The card JSON and a resolver for its asset URIs, from an import payload
 * ({ kind: 'charx' | 'png' | 'text', fileBytes?, fileB64?, b64?, text? }).
 */
export function cardAssetSource(payload) {
  const kind = payload && payload.kind
  if (kind === 'charx') {
    const entries = readZipEntries(Buffer.from(String(payload.fileB64 || ''), 'base64'), { label: 'CHARX' })
    const json = entries.get('card.json')
    if (!json) throw new Error('CHARX 里没有 card.json')
    return { card: decodeCardText(json.toString('utf8')), resolve: uri => uri.startsWith('embeded://') ? entries.get(uri.slice('embeded://'.length)) : dataUri(uri), entries }
  }
  if (kind === 'png') {
    const chunks = pngTextChunks(cardPngBytes(payload))
    const cardText = chunks.get('ccv3')?.toString('utf8') || chunks.get('chara')?.toString('utf8') || payload.b64 || ''
    const trimmed = cardText.replace(/^\uFEFF/, '').trim()
    const card = trimmed
      ? decodeCardText(trimmed.startsWith('{') ? trimmed : Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8'))
      : null
    return { card, resolve: uri => {
      if (uri.startsWith('__asset:')) { const value = chunks.get('chara-ext-asset_:' + uri.slice(8)) ?? chunks.get('chara-ext-asset_' + uri.slice(8)); return value ? Buffer.from(value.toString('latin1'), 'base64') : undefined }
      return dataUri(uri)
    } }
  }
  if (kind === 'text') return { card: decodeCardText(String(payload.text || '')), resolve: dataUri }
  return { card: null, resolve: () => undefined }
}

function dataUri(uri) {
  const match = /^data:[^,]*;base64,(.*)$/s.exec(String(uri))
  return match ? Buffer.from(match[1], 'base64') : undefined
}

export function cardCoverAsset(assets) {
  const icons = (Array.isArray(assets) ? assets : []).filter(asset => asset?.type === 'icon' && typeof asset.uri === 'string' && asset.uri !== 'ccdefault:')
  return icons.find(asset => asset.name === 'main') || icons[0]
}

/**
 * What a card brings along: the main character's expressions, backgrounds, a non-PNG cover,
 * Tavern's own cast entry, and everything else kept as-is so it can be exported again.
 */
export function collectCardAssets(card, resolve) {
  const data = card && typeof card.data === 'object' && card.data ? card.data : card || {}
  const result = { emotions: [], backgrounds: [], cover: null, extras: [], cast: [], skipped: 0 }
  const resolved = new Map()
  let totalBytes = 0
  const read = uri => {
    if (typeof uri !== 'string') return undefined
    if (resolved.has(uri)) return resolved.get(uri)
    const bytes = resolve(uri)
    if (!bytes?.length || bytes.length > MAX_CARD_ASSET_BYTES) return undefined
    if (resolved.size >= MAX_CARD_ASSETS) throw new Error('人物卡素材超过 ' + MAX_CARD_ASSETS + ' 个，导入已停止，请减少素材后重试')
    totalBytes += bytes.length
    if (totalBytes > MAX_CARD_ASSETS_BYTES) throw new Error('人物卡内嵌素材超过 512 MiB')
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    resolved.set(uri, buffer)
    return buffer
  }
  const cover = cardCoverAsset(data.assets)
  for (const asset of Array.isArray(data.assets) ? data.assets : []) {
    if (!asset || typeof asset.uri !== 'string' || asset.uri === 'ccdefault:') continue
    const type = String(asset.type || 'other'), name = String(asset.name || '').slice(0, 100), ext = extOf(asset.ext)
    const bytes = read(asset.uri)
    if (!bytes) { if (!/^https?:/i.test(asset.uri)) result.skipped += 1; continue }
    if (type === 'emotion' || type === 'expression') result.emotions.push({ name, ext, bytes })
    else if (type === 'background') result.backgrounds.push({ name, ext, bytes })
    else if (asset === cover) result.cover = { ext, bytes }
    else result.extras.push({ type, name, ext, bytes, ...(asset.uri.startsWith('embeded://') ? { uri: asset.uri } : {}) })
  }
  // RisuAI writes expressions here when exporting v2 cards.
  const risu = data.extensions && data.extensions.risuai
  for (const entry of Array.isArray(risu && risu.emotions) ? risu.emotions : []) {
    if (!Array.isArray(entry) || result.emotions.some(item => item.name === String(entry[0]))) continue
    const bytes = read(String(entry[1] || ''))
    if (bytes) result.emotions.push({ name: String(entry[0] || '').slice(0, 100), ext: 'png', bytes })
    else result.skipped += 1
  }
  const own = data.extensions && data.extensions.dsh_tavern && data.extensions.dsh_tavern.cast
  for (const character of Array.isArray(own && own.characters) ? own.characters : []) {
    if (!character || typeof character.name !== 'string') continue
    const sprites = {}
    for (const [slot, uri] of Object.entries(character.sprites || {})) {
      const bytes = Object.hasOwn(CAST_EMOTIONS, slot) && read(uri)
      if (bytes) sprites[slot] = bytes
      else result.skipped += 1
    }
    const avatar = character.avatar ? read(character.avatar) : null
    if (character.avatar && !avatar) result.skipped += 1
    // Reference clips ({ audio, text }, cast-presentation.md 22/N): checked once as the card's material is stored (cast-assets.js).
    const voiceReferences = []
    for (const clip of Array.isArray(character.voiceReferences) ? character.voiceReferences : []) {
      const audio = clip && read(clip.audio)
      if (audio) voiceReferences.push({ audio, text: clip.text })
      else result.skipped += 1
    }
    result.cast.push({ name: character.name, aliases: Array.isArray(character.aliases) ? character.aliases.filter(alias => typeof alias === 'string') : [],
      avatar: avatar || null, sprites,
      voices: character.voices && typeof character.voices === 'object' ? Object.fromEntries(Object.entries(character.voices).filter(([, voice]) => typeof voice === 'string')) : {},
      ...(voiceReferences.length ? { voiceReferences } : {}),
      ...(character.voiceSource && typeof character.voiceSource === 'object' ? { voiceSource: character.voiceSource } : {}),
      ...(typeof character.voiceLanguage === 'string' ? { voiceLanguage: character.voiceLanguage } : {}) })
  }
  return result
}

// resting first: a library figure's first emotion is its default.
const EMOTION_ORDER = ['neutral', ...Object.keys(CAST_EMOTIONS).filter(slot => slot !== 'neutral')]
const emotionRows = (sprites, labels = {}) => EMOTION_ORDER.filter(slot => sprites[slot]).map(slot => ({ emotion: slot, label: labels[slot] || CAST_EMOTIONS[slot], bytes: sprites[slot] }))

/**
 * What of a card's collected material goes to the asset library (a card without packs of its own): the cast, the main
 * character's expressions (the closest name per emotion, as cast-assets.js picks them, labelled with the card's own name
 * for it) and the backgrounds. The rest (a non-PNG cover, kept extras, expressions no emotion name matches) stays with the
 * card. Null material when none.
 */
export function cardLibraryMaterial(collected, mainName) {
  const characters = collected.cast.map(character => ({ ...character, sprites: { ...character.sprites } }))
  let main = mainCharacter(characters, mainName)
  const emotions = [], labels = {}
  const ordered = collected.emotions.map((emotion, index) => ({ emotion, index })).sort((left, right) => emotionRank(left.emotion.name) - emotionRank(right.emotion.name) || left.index - right.index).map(item => item.emotion)
  for (const emotion of ordered) {
    const slot = emotionSlot(emotion.name)
    if (!slot) { emotions.push(emotion); continue }
    if (!main) characters.unshift(main = { name: mainName, aliases: [], avatar: null, sprites: {}, voices: {} })
    if (!main.sprites[slot]) main.sprites[slot] = emotion.bytes
    else if (!main.sprites[slot].equals(emotion.bytes)) { emotions.push(emotion); continue }
    labels[slot] ??= emotion.name
  }
  const used = characters.filter(character => Object.keys(character.sprites).length || character.avatar || character.voiceReferences?.length || character.voiceSource?.provider)
  // Keep assets that do not have a place in the library for native card export.
  const rest = { emotions: [], backgrounds: [], cover: collected.cover, extras: [...collected.extras, ...emotions.map(({ name, ext, bytes }) => ({ type: 'emotion', name, ext, bytes }))], cast: [], skipped: collected.skipped }
  if (!used.length && !collected.backgrounds.length) return { material: null, rest: collected }
  return { rest, material: { characters: used.map(character => ({ ...character, sprites: emotionRows(character.sprites, character === main ? labels : {}) })), backgrounds: collected.backgrounds.map(({ name, bytes }) => ({ name, bytes })) } }
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'])

/**
 * Embedded material for DSHCARD, using the CCv3 asset list and Tavern's cast extension.
 * `resolveFileUri` can point to a file the native archive already carries in a pack.
 */
export function buildEmbeddedCardContents({ document, manifest, characterName, readFile, resolveFileUri = () => null }) {
  const card = structuredClone(document)
  const data = card.data = card.data && typeof card.data === 'object' ? card.data : {}
  card.spec = 'chara_card_v3'
  card.spec_version = '3.0'
  if (!Array.isArray(data.group_only_greetings)) data.group_only_greetings = []
  const files = [], paths = new Map(), used = new Set()
  function place(type, file, name, originalUri) {
    if (!file) return null
    const existing = resolveFileUri(file)
    const originalPath = originalUri?.startsWith('embeded://') ? originalUri.slice('embeded://'.length) : ''
    const preferred = originalPath.startsWith('assets/') && zipEntryPath(originalPath) === originalPath ? originalPath : ''
    if (existing && !preferred) return existing
    const key = type + '\u0000' + file + '\u0000' + preferred
    if (paths.has(key)) return paths.get(key)
    const bytes = readFile(file)
    if (!bytes) return null
    const ext = extOf(file.split('.').pop())
    const kind = IMAGE_EXTENSIONS.has(ext) ? 'image' : /^(mp3|wav|ogg|flac|aac|m4a)$/.test(ext) ? 'audio' : 'other'
    const safeType = String(type).replace(/[^a-z0-9_-]/gi, '_') || 'other'
    let base = String(name || 'asset').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'asset', path = 'assets/' + safeType + '/' + kind + '/' + base + '.' + ext
    if (preferred && !used.has(preferred)) path = preferred
    for (let index = 1; used.has(path); index++) path = 'assets/' + safeType + '/' + kind + '/' + base + '_' + index + '.' + ext
    used.add(path)
    files.push({ path, content: Buffer.from(bytes) })
    const uri = 'embeded://' + path
    paths.set(key, uri)
    return uri
  }
  const assets = (Array.isArray(data.assets) ? data.assets : []).filter(asset => asset && /^https?:/i.test(String(asset.uri)))
  const characters = manifest.characters || []
  const main = mainCharacter(characters, characterName)
  if (main && main.avatar) {
    assets.push({ type: 'icon', uri: place('icon', main.avatar, 'main'), name: 'main', ext: extOf(main.avatar.split('.').pop()) })
  } else assets.push({ type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' })
  for (const [slot, file] of Object.entries(main ? main.sprites || {} : {})) {
    const uri = place('emotion', file, slot)
    if (uri) assets.push({ type: 'emotion', uri, name: main.emotionNames?.[slot] || slot, ext: extOf(file.split('.').pop()) })
  }
  ;(manifest.backgrounds || []).forEach((background, index) => {
    const uri = place('background', background.file, index === 0 ? 'main' : background.name)
    if (uri) assets.push({ type: 'background', uri, name: index === 0 ? 'main' : background.name || 'background_' + index, ext: extOf(background.file.split('.').pop()) })
  })
  for (const extra of manifest.extras || []) {
    const uri = place(extra.type, extra.file, extra.name, extra.uri)
    if (uri) assets.push({ type: extra.type, uri, name: extra.name, ext: extra.ext })
  }
  data.assets = assets
  const cast = characters.map(character => ({
    name: character.name, aliases: character.aliases || [],
    avatar: character.avatar ? place('x_dsh_cast', character.avatar, character.name + '_avatar') : null,
    sprites: Object.fromEntries(Object.entries(character.sprites || {}).map(([slot, file]) => [slot, character === main ? place('emotion', file, slot) : place('x_dsh_cast', file, character.name + '_' + slot)]).filter(([, uri]) => uri)),
    voices: character.voices || {},
    ...(character.voiceReferences?.length ? { voiceReferences: character.voiceReferences
      .map((clip, index) => ({ audio: place('x_dsh_cast', clip.file, character.name + '_voice_' + (index + 1)), text: clip.text })).filter(clip => clip.audio) } : {}),
    ...(character.voiceSource ? { voiceSource: character.voiceSource } : {}),
    ...(character.voiceLanguage ? { voiceLanguage: character.voiceLanguage } : {})
  }))
  data.extensions = { ...(data.extensions && typeof data.extensions === 'object' ? data.extensions : {}) }
  data.extensions.dsh_tavern = { ...(data.extensions.dsh_tavern && typeof data.extensions.dsh_tavern === 'object' ? data.extensions.dsh_tavern : {}) }
  if (cast.length) data.extensions.dsh_tavern.cast = { version: 1, characters: cast }
  else delete data.extensions.dsh_tavern.cast
  if (!Object.keys(data.extensions.dsh_tavern).length) delete data.extensions.dsh_tavern
  if (files.length > MAX_CARD_ASSETS) throw new Error('人物卡素材超过 ' + MAX_CARD_ASSETS + ' 个，无法完整导出')
  return { card, files }
}

/**
 * A card read from an archive (CHARX, DSH card, card bundle) as what Tavern stores for a card:
 * a PNG (its PNG cover with the card inside) or, with any other cover, plain JSON; plus its material.
 */
export function cardImportFromCard({ card, resolve, name }) {
  const collected = collectCardAssets(card, resolve)
  const text = JSON.stringify(card)
  const base = String(name || '人物卡').replace(/\.(charx|dshcard|zip)$/i, '') || '人物卡'
  if (collected.cover && isPng(collected.cover.bytes)) {
    const png = pngWithCard(collected.cover.bytes, text)
    return { payload: { kind: 'png', name: base + '.png', b64: Buffer.from(text, 'utf8').toString('base64'), fileB64: png.toString('base64') }, collected: { ...collected, cover: null } }
  }
  return { payload: { kind: 'text', name: base + '.json', text }, collected }
}

/** A card import with the material it carries; a CHARX sent whole is read like an archive. */
export function cardImport(payload) {
  if (payload?.kind === 'png' && !payload.b64) {
    const extracted = pngCardPayload(cardPngBytes(payload), payload.name, {}, { rawBytes: Buffer.isBuffer(payload.fileBytes) })
    payload = { ...payload, b64: extracted.b64 }
  }
  const source = cardAssetSource(payload)
  if (payload?.kind !== 'charx') return { payload, collected: source.card ? collectCardAssets(source.card, source.resolve) : null }
  return cardImportFromCard({ card: source.card, resolve: source.resolve, name: payload.name })
}
