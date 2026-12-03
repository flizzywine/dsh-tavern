import path from 'node:path'
import { open } from 'node:fs/promises'
import {openZipFile} from './zip-file.js'
import {inspectManagedArchive} from './dsh-card-managed-import.js'
import { validPackId } from './asset-packs.js'
import { pluginManifestProblem } from './plugin-manifest.js'
import { cardCoverAsset, MAX_CARD_ASSET_BYTES, MAX_CARD_ASSETS_BYTES, MAX_CARD_ASSETS, MAX_CARD_JSON_BYTES } from './card-assets.js'
import { MAX_SHARED_PRESET_BYTES } from './preset-reading.js'
import { readCardTextAssets } from './card-text-assets.js'
import { readCardStoryGraphFromArchive } from './card-story-graph.js'

// Card archives read from disk (zip-file.js): a DSH card (.dshcard, Wiki「设计：dsh-card-format」),
// the Galgame fork's card bundle (dsh-tavern-card-bundle.json), or a plain CHARX.

const RESERVED = new Set(['icon', 'emotion', 'background', 'user_icon', 'other'])
// 2: an update package (dsh.json `base`), whose packs may leave out files the importer already has (card-files.js).
export const DSH_CARD_FORMAT_VERSION = 2

function invalid(message) { return Object.assign(new Error(message), { code: 'TAVERN_CARD_ARCHIVE_INVALID' }) }

// The upload endpoint also accepts a native card ZIP with a generic filename.
export async function cardArchiveExtension(file) {
  const handle = await open(file, 'r')
  const signature = Buffer.alloc(4)
  try { await handle.read(signature, 0, signature.length, 0) }
  finally { await handle.close() }
  if (signature.readUInt32LE() !== 0x04034b50) return ''
  const zip = await openZipFile(file, { label: '人物卡 ZIP', allowEncrypted: true })
  try {
    if (!zip.entries.has('card.json')) return ''
    return zip.entries.has('dsh.json') ? '.dshcard' : '.charx'
  } finally { await zip.close() }
}

async function readJson(zip, entryPath, label, limit = 8 * 1024 * 1024) {
  const entry = zip.entries.get(entryPath)
  if (!entry) throw invalid(label + '缺少 ' + entryPath)
  if (entry.size > limit) throw invalid(entryPath + ' 超过 ' + limit / 1024 ** 2 + ' MiB')
  try { return JSON.parse((await zip.readBuffer(entry, limit)).toString('utf8')) }
  catch (error) { throw error?.code === 'TAVERN_ZIP_INVALID' ? error : invalid(entryPath + ' 不是有效的 JSON') }
}

function packPrefix(value, label) {
  const prefix = String(value || '').replace(/\/*$/, '/')
  const normalized = path.posix.normalize(prefix)
  if (!normalized.startsWith('assets/') || normalized.split('/').length !== 3 || normalized !== prefix) throw invalid(label + '的素材包路径应为 assets/<包名>/：' + value)
  const name = normalized.split('/')[1]
  if (RESERVED.has(name) || name.startsWith('x_')) throw invalid('素材包不能叫 ' + name + '（这是 CCv3 素材类型的保留名）')
  return normalized
}

/** Every embeded:// path a card's own asset lists point at. */
function referencedPaths(card) {
  const data = card && typeof card.data === 'object' && card.data ? card.data : card || {}
  const uris = []
  for (const asset of Array.isArray(data.assets) ? data.assets : []) uris.push(asset && asset.uri)
  for (const entry of Array.isArray(data.extensions?.risuai?.emotions) ? data.extensions.risuai.emotions : []) uris.push(Array.isArray(entry) ? entry[1] : null)
  for (const character of Array.isArray(data.extensions?.dsh_tavern?.cast?.characters) ? data.extensions.dsh_tavern.cast.characters : []) {
    uris.push(character && character.avatar, ...Object.values(character && character.sprites || {}),
      ...(Array.isArray(character?.voiceReferences) ? character.voiceReferences.map(clip => clip && clip.audio) : []))
  }
  return [...new Set(uris.filter(uri => typeof uri === 'string' && uri.startsWith('embeded://')).map(uri => uri.slice('embeded://'.length)))]
}

/**
 * What an archive holds: { kind, card, packs: [{ prefix, id, contentHash, format, title, credits }],
 * dependencies: [{ id, title, contentHash }] (bound packs the archive does not carry), plugins, info, resolve(uri),
 * base: { version } for an update package (its packs may leave out files the importer already has) }.
 * Previews only need the cover. Callers validating metadata can skip the card's assets entirely.
 */
export async function readCardArchive(zip, { assets = 'all' } = {}) {
  let kind, card, packs = [], dependencies = [], plugins = [], info = null, defaults = null, managed = null, base = null
  let textAssets, storyGraph
  if (zip.entries.has('dsh.json')) {
    kind = 'dshcard'
    const manifest = await readJson(zip, 'dsh.json', 'DSH 人物卡')
    if (manifest.format !== 'dshcard') throw invalid('dsh.json 的 format 不是 dshcard')
    if (!Number.isInteger(manifest.formatVersion) || manifest.formatVersion > DSH_CARD_FORMAT_VERSION) throw invalid('这张 DSH 人物卡的格式版本较新（' + manifest.formatVersion + '），请先更新 Tavern')
    if (manifest.formatVersion >= 2) {
      if (!manifest.base || typeof manifest.base !== 'object') throw invalid('dsh.json 缺少更新包的 base')
      base = { version: String(manifest.base.version || '').slice(0, 40) }
    }
    if (manifest.lock) managed = await inspectManagedArchive(zip.file)
    card = await readJson(zip, 'card.json', 'DSH 人物卡', MAX_CARD_JSON_BYTES)
    info = { version: String(manifest.card?.version || '').slice(0, 40), title: String(manifest.card?.title || '').slice(0, 120), author: String(manifest.card?.author || '').slice(0, 120),
      tavernApi: Number(manifest.requires?.tavernApi) || null }
    for (const pack of Array.isArray(manifest.packs) ? manifest.packs : []) {
      const prefix = packPrefix(pack.path, '素材包 ' + (pack.title || pack.id))
      if (!validPackId(pack.id)) throw invalid('素材包 id 无效：' + pack.id)
      packs.push({ prefix, id: pack.id, contentHash: pack.contentHash || undefined, format: pack.format || '', title: pack.title || '',
        credits: (Array.isArray(pack.credits) ? pack.credits : []).filter(file => typeof file === 'string' && file.startsWith(prefix)).map(file => file.slice(prefix.length)) })
    }
    for (const dependency of Array.isArray(manifest.dependencies) ? manifest.dependencies : []) {
      if (!validPackId(dependency?.id)) throw invalid('依赖的素材包 id 无效：' + dependency?.id)
      dependencies.push({ id: dependency.id, title: String(dependency.title || '').slice(0, 120), contentHash: /^[0-9a-f]{64}$/.test(dependency.contentHash) ? dependency.contentHash : null })
    }
    plugins = (Array.isArray(manifest.plugins) ? manifest.plugins : []).map(plugin => ({ name: String(plugin?.name || ''), path: String(plugin?.path || ''), purpose: String(plugin?.purpose || '') }))
    // Preflight before the caller persists cards, packs, or import fingerprints.
    // stage() checks again when extracting, but a late rejection leaves a partial import.
    for (const plugin of plugins) {
      const prefix = plugin.path.replace(/\/*$/, '/')
      const folder = prefix.split('/')[1] || ''
      if (!prefix.startsWith('plugins/') || prefix.split('/').length !== 3 || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folder)) throw invalid('插件路径应为 plugins/<文件夹>/（小写字母、数字、点、下划线、连字符）：' + plugin.path)
      const pkg = await readJson(zip, prefix + 'package.json', '插件 ' + folder)
      const problem = pluginManifestProblem(pkg)
      if (problem) throw invalid('插件 ' + folder + ' 的 ' + problem)
    }
    defaults = await startDefaults(zip, manifest.defaults)
    textAssets = await readCardTextAssets(zip, manifest.textAssets, { readText: assets === 'all' })
    storyGraph = await readCardStoryGraphFromArchive(zip, manifest.storyGraph, { readFiles: assets === 'all' })
    if (manifest.defaults?.stage === true) card = declareStage(card, packs.map(pack => pack.id))
  } else if (zip.entries.has('dsh-tavern-card-bundle.json')) {
    // The Galgame fork's bundle: card/card.json, packs/<id>/, a cover beside the card.
    kind = 'bundle'
    const bundle = await readJson(zip, 'dsh-tavern-card-bundle.json', '卡包')
    if (bundle.format !== 'dsh-tavern-card-bundle') throw invalid('不认识的卡包格式：' + bundle.format)
    card = await readJson(zip, 'card/card.json', '卡包', MAX_CARD_JSON_BYTES)
    for (const dependency of Array.isArray(bundle.dependencies) ? bundle.dependencies : []) {
      if (!validPackId(dependency.packId)) throw invalid('素材包 id 无效：' + dependency.packId)
      const prefix = 'packs/' + dependency.packId + '/'
      const manifest = zip.entries.has(prefix + 'manifest.json') ? await readJson(zip, prefix + 'manifest.json', '素材包') : {}
      if (dependency.embedded === false && !zip.entries.has(prefix + 'manifest.json')) continue
      packs.push({ prefix, id: dependency.packId, contentHash: dependency.contentHash || undefined, format: manifest.format || '', title: manifest.name || '',
        credits: Array.isArray(manifest.credits) ? manifest.credits.filter(file => typeof file === 'string') : [] })
    }
    const cover = bundle.cover && typeof bundle.cover.path === 'string' ? bundle.cover.path : ''
    const data = card.data && typeof card.data === 'object' ? card.data : card
    if (cover && zip.entries.has(cover) && !(Array.isArray(data.assets) && data.assets.some(asset => asset && asset.type === 'icon' && asset.name === 'main'))) {
      data.assets = [{ type: 'icon', uri: 'embeded://' + cover, name: 'main', ext: path.posix.extname(cover).slice(1) || 'png' }, ...(Array.isArray(data.assets) ? data.assets : [])]
    }
  } else {
    kind = 'charx'
    card = await readJson(zip, 'card.json', 'CHARX', MAX_CARD_JSON_BYTES)
  }
  if (!card || typeof card !== 'object') throw invalid('人物卡数据不是 JSON 对象')
  const files = new Map()
  const data = card.data || card
  const cover = cardCoverAsset(data.assets)?.uri
  const paths = assets === 'all' ? referencedPaths(card) : assets === 'cover' && typeof cover === 'string' && cover.startsWith('embeded://') ? [cover.slice('embeded://'.length)] : []
  if (paths.length > MAX_CARD_ASSETS) throw invalid('人物卡素材超过 ' + MAX_CARD_ASSETS + ' 个')
  let totalBytes = 0
  for (const file of paths) {
    const entry = zip.entries.get(file)
    if (!entry || entry.size > MAX_CARD_ASSET_BYTES) continue
    totalBytes += entry.size
    if (totalBytes > MAX_CARD_ASSETS_BYTES) throw invalid('人物卡内嵌素材超过 512 MiB')
    files.set(file, await zip.readBuffer(entry, MAX_CARD_ASSET_BYTES))
  }
  const resolve = uri => {
    if (typeof uri !== 'string') return undefined
    if (uri.startsWith('embeded://')) return files.get(uri.slice('embeded://'.length))
    const match = /^data:[^,]*;base64,(.*)$/s.exec(uri)
    return match ? Buffer.from(match[1], 'base64') : undefined
  }
  return { kind, card, packs, dependencies, plugins, info, defaults, resolve, ...(textAssets ? {textAssets} : {}), ...(storyGraph !== undefined ? {storyGraph} : {}), ...(managed ? {managed} : {}), ...(base ? {base} : {}) }
}

/**
 * dsh.json `defaults.stage: true`: this card uses the stage. It becomes the card's own declaration (extensions.dsh_tavern
 * stage.enabled, card-stage-settings.js: 本卡开启 of 对话气泡 and 舞台模式), so its games have them with the global
 * switches off; an ordinary card never declares it. A card without the extension gets one that binds the package's packs.
 */
function declareStage(card, packIds) {
  const next = JSON.parse(JSON.stringify(card))
  const data = next && typeof next.data === 'object' && next.data ? next.data : next
  data.extensions = data.extensions && typeof data.extensions === 'object' ? data.extensions : {}
  const own = data.extensions.dsh_tavern && typeof data.extensions.dsh_tavern === 'object'
    ? data.extensions.dsh_tavern : { schemaVersion: 1, assetBindings: { boundPackIds: packIds } }
  const { dialogue: _dialogue, stage: _stage, ...stage } = own.stage && typeof own.stage === 'object' ? own.stage : {}
  own.stage = { ...stage, enabled: true }
  data.extensions.dsh_tavern = own
  return next
}

/**
 * What a new game of this card starts with (dsh.json `defaults`): a preset carried in the card
 * and a few game settings the author knows best. The player's own choices (model, name) never come from a card.
 */
async function startDefaults(zip, value) {
  if (!value || typeof value !== 'object') return null
  const result = {}
  // "presets/x.json", or { path, title } to give the preset a readable name in the library.
  const preset = typeof value.preset === 'string' ? { path: value.preset } : value.preset && typeof value.preset === 'object' ? value.preset : null
  if (preset && typeof preset.path === 'string' && preset.path) {
    const file = path.posix.normalize(preset.path)
    if (!/^presets\/[^/]+\.json$/i.test(file) || !zip.entries.has(file)) throw invalid('dsh.json 的 defaults.preset 应指向包内 presets/ 下的 JSON 预设：' + preset.path)
    const title = typeof preset.title === 'string' ? preset.title.replace(/[\\/:*?"<>|\r\n]/g, ' ').trim().slice(0, 80) : ''
    result.preset = { name: (title || file.slice('presets/'.length).replace(/\.json$/i, '')) + '.json', text: (await zip.readBuffer(zip.entries.get(file), MAX_SHARED_PRESET_BYTES)).toString('utf8') }
  }
  const settings = startSettings(value.settings)
  if (settings) result.settings = settings
  // The card asks for its stage: shown in its games without the player turning it on.
  if (value.stage === true) result.stage = true
  return Object.keys(result).length ? result : null
}

/** The game settings a card may suggest; anything else is ignored. */
export function startSettings(value) {
  if (!value || typeof value !== 'object') return null
  const result = {}
  if (value.statusBarPlacement === 'sidebar' || value.statusBarPlacement === 'body') result.statusBarPlacement = value.statusBarPlacement
  const tasks = value.backgroundTasks && typeof value.backgroundTasks === 'object' ? value.backgroundTasks : null
  if (tasks) {
    const picked = {}
    if (typeof tasks.variables === 'boolean') picked.variables = tasks.variables
    if (Object.keys(picked).length) result.backgroundTasks = picked
  }
  if (typeof value.webSearch === 'boolean') result.webSearchEnabled = value.webSearch
  return Object.keys(result).length ? result : null
}
