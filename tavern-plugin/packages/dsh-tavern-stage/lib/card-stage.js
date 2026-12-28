import {directionStyles} from '../../../lib/domain/direction-styles.js'
import {figureCatalogue} from '../../../lib/domain/figure-catalogue.js'
import skinContract from '../../dsh-presentation-protocol/src/stage-skin.cjs'
import { assetEntryEnabled } from '../../dsh-presentation-protocol/src/asset-packs.js'
import { effectiveCardStage, cardStageSkin, cardStageSkinPackIds, effectiveNarrator } from '../../../lib/domain/card-stage-settings.js'
import { selectStageEntrance } from './domain/stage-entrance.js'
import { rawData } from '../../../lib/domain/card-preparation.js'
import { readCardAssetExtension, cardAssetExtensionView } from '../../../lib/domain/card-asset-bindings.js'
import { hasCardAssetBindings } from '../../../lib/card-asset-bindings.js'
import {
  BUBBLE_WORLDBOOK_COMMENT,
  LEGACY_BUBBLE_WORLDBOOK_COMMENTS,
  normalizeBubbleConfig,
  syncDialogueBubbleWorldbook,
} from '../../../lib/domain/dialogue-bubbles.js'
import { selectPackFigure } from './domain/asset-pack-presentation.js'
import { effectiveVoiceLanguage, figureBubbleMoods, voiceTranslates } from '../../../src/client/bubble-line.cjs'
import { assetPackDigest } from './domain/stage-asset-pack-catalogue.js'
import { collectSpriteDialogue } from '../../../lib/domain/layered-sprite-dialogue.js'
import { inspectWorldBookDocument, updateWorldBookDocument } from '../../../lib/domain/worldbook-resource.js'
// a character's one colour is its figure's 形象色 (the user's
// imageColor, else the autoColor sampled from its image); no palette, no collision avoidance, every consumer reads it.
// Readability is resolved on screen against the actual background (client figure-color-contrast.js), not here.

// the mini-preview palette of one skin option, read from the skin's own tokens (its
// default level's look, the panel `ui` over the textbox paint) - inert colours only, computed with the options list.
export function stageSkinPreview(document) {
  let look = document
  try { look = skinContract.stageSkinAppearance(document) || document } catch { look = document }
  const paint = {...look?.textbox?.paint, ...look?.ui}
  if (!paint.bg) return undefined
  const fg = paint.fg || paint.bg
  return {bg:paint.bg, fg, accent:paint.accent || look.textStyle?.emphasis || fg, border:paint.border || paint.fgMuted || fg}
}

// A figure's 配音语言 (bubble-line.cjs: its own choice, else its voice's language, else 中文) → its primary language,
// the only part the dialogue rules compare.
export const figureVoiceLanguage = (figure, pack) => effectiveVoiceLanguage(figure?.voice?.language, pack?.manifest.voiceLibrary?.voices[figure?.voice?.voice]?.language).split('-')[0].toLowerCase()
// Every figure a card can resolve, enabled or not: the automatic figure writer checks speakers against these rows.
export const cardFigureRows = ({raw, snapshots, globalEnabledPackIds}) => figureCatalogue({snapshots, bindings:readCardAssetExtension(raw)?.assetBindings, globalEnabledPackIds})
// Every figure of the given packs, as if a card bound them all (a game lease lends from these, stage-lease-projection.js).
export const packsFigureRows = packs => figureCatalogue({snapshots:packs, bindings:{boundPackIds:packs.map(pack => pack.manifest.id)}})
// 自动选角's 选角助理 searches the card's text as pieces: its own fields, each world book entry, and the game's 人物档案.
export function cardLorePieces(raw, chat) {
  const data = rawData(raw) || {}, pieces = []
  for (const [key, label] of [['description', '卡描述'], ['personality', '性格'], ['scenario', '场景'], ['first_mes', '开场白'], ['mes_example', '对话示例']])
    for (const text of String(data[key] || '').split(/\n\s*\n/)) if (text.trim()) pieces.push({source:label, text:text.trim()})
  for (const entry of data.character_book?.entries || []) if (String(entry.content || '').trim())
    pieces.push({source:'世界书：' + (entry.comment || [].concat(entry.keys || []).join('、') || '条目'), text:String(entry.content).trim(), keys:[].concat(entry.keys || [])})
  for (const character of chat?.characterDesignDocument?.characters || [])
    pieces.push({source:'人物档案：' + character.name, text:JSON.stringify(character)})
  return pieces
}
// Dialogue text is projected from Card Preparation; no card-local media catalogue.
// services: getTts().listServices(); chooseService: the tts service's sync choice among them (getTts().chooseService) —
// the source's own serviceId, else the sole service of its provider; none = no voice-direction flag.
// globalNarrator: 旁白配音's global layer, getTts().reading().narrator; none = off. pointed: the figures 通用声音 and 旁白 point
// at ({general, narrator}, each {ref, pack, figure} read from tts.reading(), or null = the browser's default voice).
// A pack skin's bundle descriptor, the one the scene projection carries (asset-pack-presentation.js).
const skinResource = (pack, asset, ref) => {
  const hash = pack.manifest.bundles?.[asset.bundleKey]?.contentHash
  return hash ? {resource:{resource:true,kind:'bundle',ref:{...ref},revision:pack.revision,hash,bundleKey:asset.bundleKey,identity:`${ref.packId}:skins:${ref.assetId}:${hash}`}} : {}
}
// The skin the card's stage opens with (config.stage.skin) and the choice it comes from (cardStageSkin). packSnapshots: at
// least the packs cardStageSkinPackIds names.
// Initial open needs a skin before any director record or media projection exists.
// bundleKey/entry let the entry veil lease the skin's loader art alone, before the scene's skin bundle (gal-entry.js).
// resource: the bundle's descriptor, so the stage draws a newly chosen skin's art at once from the resource owner, not after
// the next projection (useStageConfigSkin).
export function cardStageSkinView(extension, engine, packSnapshots = []) {
  const chosen = cardStageSkin(extension, engine, packSnapshots.map(pack => pack.manifest))
  const selection = typeof chosen.skin === 'object' ? chosen.skin : null
  const ref = selection ? {packId:selection.packId,kind:'skins',assetId:selection.assetId} : null, pack = ref && packSnapshots.find(p => p.manifest.id === ref.packId)
  const asset = pack?.manifest.assets.find(a => a.kind === 'skins' && a.id === ref.assetId)
  const document = typeof chosen.skin === 'string' ? skinContract.BUILTIN_STAGE_SKINS[chosen.skin] : asset && pack.skins?.[ref.assetId]
  const skin = document ? {document:structuredClone(document),...(ref ? {ref,bundleKey:asset.bundleKey,entry:asset.entry,
    ...skinResource(pack,asset,ref)} : {builtin:true})} : {builtin:true,document:structuredClone(skinContract.BUILTIN_STAGE_SKINS.classic)}
  return {chosen, skin}
}
export function cardBubbleConfig(raw, engine, packSnapshots = [], globalEnabledPackIds = [], services = [], chooseService = () => undefined, globalNarrator = null, pointed = {}) {
  const extension = raw && hasCardAssetBindings(raw) ? readCardAssetExtension(raw) : null
  const stage = effectiveCardStage(extension, engine), {chosen, skin} = cardStageSkinView(extension, engine, packSnapshots)
  const dialogue = engine.dialogue, models = []
  const rows = figureCatalogue({snapshots:packSnapshots,bindings:extension?.assetBindings,globalEnabledPackIds}).filter(row => row.enabled)
  const figuresByAlias = new Map(rows.map(row => [row.actorKey, row]))
  const packsById = new Map(packSnapshots.map(pack => [pack.manifest.id, pack]))
  const characters = rows.map(row => {
    const {actorKey:alias,figure,ref} = row
    const value = {name:figure.name,guidance:figure.guidance,appearance:figure.appearance,aliases:figure.aliases || [],ref,recall:figure.recall}
    const pack = packsById.get(ref.packId)
    const voice = pack?.manifest.voiceLibrary?.voices[figure.voice?.voice]
    const source = voice && figure.voice?.source !== null ? voice.sources[figure.voice.source ?? voice.defaultSource] : null
    const voiceDirection = source?.provider === 'fish-audio' && chooseService(source, services)?.capabilities?.voiceDirections === true
    const outfits = figure?.enabled ? figure.outfits.filter(outfit => outfit.enabled && outfit.sprite && pack.sprites?.[outfit.sprite.manifestKey]) : []
    // Read-only catalogue keys, not legacy portrait-library bindings or asset aliases.
    const sprites = outfits.map(outfit => {
      const model = 'sprite_' + models.length
      models.push({id:model, spritePack:pack.sprites[outfit.sprite.manifestKey]})
      return {model, label:outfit.label || outfit.key}
    })
    // the cast only binds a figure; its voice data comes from that pack. the
    // figure's voice language is always projected (no 双语配音 switch); unknown means 中文.
    return {alias, ...value, voiceDirection, emotions:figure?.enabled ? figure.emotions : undefined,
      voice:stage.voice && figure?.enabled ? figure.voice?.source !== null ? figure.voice?.voice || '' : '' : '', voiceLang:figureVoiceLanguage(figure, pack),
      ...(sprites.length ? {portrait:sprites[0].model, outfitLabel:sprites[0].label, outfits:sprites.slice(1)} : {})}
  })
  // the one place bubbles are decided — the card's own switch; a card without stage
  // settings has no figures to show and writes plain text (no dialogue-format injection) until 「开启对话气泡」.
  const config = normalizeBubbleConfig({...dialogue, enabled:!!extension && stage.dialogue, characters,
    stage:{theme:typeof chosen.skin === 'string' ? chosen.skin : 'classic',enabled:!!extension && stage.stage,director:!!extension && stage.stage,music:stage.music,widgets:stage.widgets}})
  // These are resolved catalogue rows. Their normalized emotions need no speaker lookup.
  config.characters = config.characters.map(({avatar, moods, full, ...character}) => {
    const row = figuresByAlias.get(character.alias), {ref,figure} = row
    const pack = packsById.get(ref.packId)
    character.color = (figure.imageColor ?? figure.autoColor ?? '').toLowerCase()
    // Transcript portraits: the opening (first enabled) outfit at the top level; every other enabled outfit under
    // `outfits`, which a bubble wears when the round's stage state dresses the figure in it (getTranscriptOutfits).
    const media = (emotion, outfitKey) => {
      const selected = selectPackFigure(figure, pack?.sprites || {}, {emotion, outfitKey}), hash = selected.avatar
      return hash ? {resource:true, kind:'media', ref:{...ref}, alias:character.alias, revision:pack.revision,
        hash, outfitKey:selected.avatarOutfitKey, stateId:selected.avatarStateId, crop:selected.avatarCrop, identity:`${ref.packId}:figures:${ref.figureId}:${hash}`} : null
    }
    const opening = figure.outfits.find(outfit => outfit.enabled), bubbleMoods = figureBubbleMoods([], character.emotions)
    const outfitMedia = outfit => ({default:media(outfit?.defaultEmotion || figure.emotions?.[0]?.id, outfit?.key), moods:Object.fromEntries(bubbleMoods.map(mood => [mood.id, media(mood.id, outfit?.key)]))})
    const promptEmotionIds = (figure.emotions || []).map(row=>row.id)
    // 通用声音 speaks an enabled figure that has no voice binding (one set to 「不配音」, source null, stays silent).
    const general = stage.voice && figure.enabled && !figure.voice
    return {...character, ...(general ? {general:true} : {}), promptEmotionIds, defaultEmotion:figure.outfits.find(outfit=>outfit.enabled)?.defaultEmotion || figure.emotions?.[0]?.id || null, ref, aliases:figure.aliases || [], recall:figure.recall, voiceKey:figure?.voice?.voice ? figureVoiceKey(ref, figure, pack, extension) : null, avatarMedia:{...outfitMedia(opening), outfits:Object.fromEntries(figure.outfits.filter(outfit => outfit.enabled && outfit !== opening).map(outfit => [outfit.key, outfitMedia(outfit)]))},
      voiceLanguage:figureVoiceLanguage(figure, pack)}
  })
  config.stage.styles = directionStyles(packSnapshots, extension?.assetBindings.boundPackIds, globalEnabledPackIds)
  // defaultSkin = the card's skin now (cardStageSkin); cardSkin = the card's stored 「使用皮肤」 (CONFIG 本卡皮肤, null = none)
  // and skinFallback what the card shows without it (global default, else classic; its ↺ returns there).
  config.stage.defaultSkin = structuredClone(chosen.skin); config.stage.cardSkin = structuredClone(extension?.stage?.defaultSkin ?? null); config.stage.skinFallback = structuredClone(chosen.fallback);
  // the 音效 / 环境音 switches are part of the session settings like BGM, so switching
  // one in 舞台设置 changes the settings key and the open stage re-projects its audio at once (not on the next turn).
  config.stage.sfx = stage.sfx; config.stage.ambience = stage.ambience;
  // every option carries a small palette for the CONFIG skin select's mini preview, and a pack
  // skin its bundle descriptor, so the select warms the bundle while the player points at it (「切换皮肤需要一段时间」).
  config.stage.skinChoices = Object.values(skinContract.BUILTIN_STAGE_SKINS).map(document=>({value:document.id,label:document.label,preview:stageSkinPreview(document)}));
  // 本卡皮肤 offers the skins of the packs this card may use: bound (本卡开启) or globally enabled (a skin pack
  // such as 通用皮肤 is switched on globally with its lamp). A switched-off pack's skins, and skins switched off (关闭) in
  // their pack, are not offered.
  const skinPackIds = extension ? new Set([...extension.assetBindings.boundPackIds, ...globalEnabledPackIds]) : new Set()
  const skinRows = new Map()
  for (const packId of skinPackIds) {
    const pack = packSnapshots.find(row => row.manifest.id === packId)
    for (const asset of pack?.manifest.assets || []) {
      if (asset.kind !== 'skins' || !assetEntryEnabled(asset)) continue
      const document = pack.skins?.[asset.id], value = {packId,kind:'skins',assetId:asset.id}
      if (!document) continue
      const hash = pack.manifest.bundles?.[asset.bundleKey]?.contentHash
      const key = hash ? `${asset.id}:${hash}` : `${packId}:${asset.id}`
      const selected = stage.defaultSkin?.packId === packId && stage.defaultSkin.assetId === asset.id
      // Prefer the card's bound copy when choosing, but keep an already stored equivalent ref selected.
      if (!skinRows.has(key) || selected) skinRows.set(key, {value,label:document.label,preview:stageSkinPreview(document),...skinResource(pack,asset,value)})
    }
  }
  config.stage.skinChoices.push(...skinRows.values())
  config.stage.skin = skin
  config.stage.enabled = !!extension && stage.stage
  // the 入场演出 this card's stage opens with (stage-entrance.js), or null.
  config.stage.entrance = extension ? selectStageEntrance(extension, packSnapshots, engine) : null
  // enabled = this card's 角色配音 switch. Whether a line has a voice is each figure's own state: a card whose figures are all
  // unbound still speaks them with 通用声音, so the switch must not depend on any figure having a voice of its own.
  config.voice = {enabled:stage.voice}
  // Neither reaches the dialogue-format prompt (normalizeBubbleConfig keeps only voice.enabled).
  // 通用声音 / 旁白 speak as the figure they point at: its voice key (the cast's, so the clips are shared) and its 配音语言,
  // which decides 配音补译; neither reaches the prompt. 「不配音」 is silent; a figure gone has no key (silent, a 配音页 problem).
  const general = pointedVoice(pointed.general, extension)
  if (stage.voice && general) Object.assign(config.voice, {general:general.voiceKey, generalLanguage:general.language})
  // 旁白配音: present only while it speaks on this card (on, 配音 on, its voice not 不配音). It never changes config.voice,
  // so the dialogue-format prompt is the same with it on or off.
  const narrator = pointedVoice(pointed.narrator, extension)
  // wholeParagraph: 旁白 reads in another language, so each narration paragraph is translated whole (配音补译) and read from
  // its first page (bubble-line.cjs narrationVoiceKey); in 中文 it reads page by page.
  if (extension && stage.voice && effectiveNarrator(extension, globalNarrator).enabled && narrator) config.narrator = {...narrator, ...(voiceTranslates(narrator.language) ? {wholeParagraph:true} : {})}
  config.spriteDialogue = collectSpriteDialogue(config, models)
  return config
}

// A figure's voice identity (the client's clip cache key): one formula for the cast and the figures 通用声音 / 旁白 point at.
export const figureVoiceKey = (ref, figure, pack, extension) => assetPackDigest({ref,voice:figure.voice,voiceSpec:pack?.manifest.voiceLibrary?.voices[figure.voice.voice],readings:extension?.readings || null})
// null = silent (「不配音」, or the figure is gone); none chosen = the browser's default voice in 中文.
function pointedVoice(row, extension) {
  if (!row) return {voiceKey:'browser:', language:'zh'}
  if (!row.figure?.voice || row.figure.voice.source === null || !row.pack?.manifest.voiceLibrary?.voices[row.figure.voice.voice]) return null
  return {voiceKey:figureVoiceKey(row.ref, row.figure, row.pack, extension), language:figureVoiceLanguage(row.figure, row.pack)}
}

// ZIP imports prepare the embedded book in memory before computing the commit proof.
// Reuse the existing ownership/placement rules; never acquire the pack or card gate here.
export async function syncPreparedCardBubbles(workspace, cardPath, engine, packSnapshots = [], globalEnabledPackIds = []) {
  if (!hasCardAssetBindings(workspace.raw)) return
  const source = {kind:'card', cardPath}
  const worldBooks = {
    binding:async () => ({source}),
    get:async () => {
      const document = structuredClone(workspace.raw)
      rawData(document).character_book ||= {name:'', entries:[]}
      return {source, view:inspectWorldBookDocument(document)}
    },
    update:async (_source, request) => {
      const document = structuredClone(workspace.raw)
      rawData(document).character_book ||= {name:'', entries:[]}
      workspace.raw = updateWorldBookDocument(document, request).document
    }
  }
  return syncDialogueBubbleWorldbook(worldBooks, cardPath, cardBubbleConfig(workspace.raw, engine, packSnapshots, globalEnabledPackIds))
}

// committed figure edits refresh every dependent card's managed writer entry.
// Serialize notifications (not pack writes); each task reads the latest figure and card data.
export function watchFigureBubbleBooks({service, listCards, readWorkspace, sync, onError, packSettings}) {
  let active = true, pending = Promise.resolve()
  const globals = () => packSettings?.read().values.globalEnabledPackIds || []
  function enqueue(packId) {
    pending = pending.then(async () => {
      for (const path of await listCards()) {
        if (!active) return
        try {
          const raw = (await readWorkspace(path))?.raw
          if (!active) return
          if (!raw || !hasCardAssetBindings(raw)) continue
          const bindings = readCardAssetExtension(raw).assetBindings
          if (!packId || bindings.boundPackIds.includes(packId) || globals().includes(packId)) await sync(path)
        } catch (error) { onError(error, path) }
      }
    }).catch(error => onError(error))
  }
  const stop = service.subscribe(event => {if (event.figures?.length) enqueue(event.packId)})
  // global pack changes affect all opted-in cards, not just explicit bindings.
  const stopSettings = packSettings?.subscribe(() => enqueue())
  return {drain:() => pending, dispose() {active = false; stop(); stopSettings?.()}}
}

const PROJECTION_CACHE_LIMIT = 32
const SYNC_CACHE_LIMIT = 128

function stableKey(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return '[' + value.map(item => stableKey(item)).join(',') + ']'
  const entries = []
  for (const key of Object.keys(value).sort()) {
    const item = value[key]
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue
    entries.push(JSON.stringify(key) + ':' + stableKey(item))
  }
  return '{' + entries.join(',') + '}'
}

const isFrozenPackSnapshot = pack =>
  Boolean(pack) &&
  Object.isFrozen(pack.manifest) &&
  (!pack.figures || Object.isFrozen(pack.figures)) &&
  (!pack.sprites || Object.isFrozen(pack.sprites)) &&
  (!pack.skins || Object.isFrozen(pack.skins))

const packIdentityTuple = pack =>
  pack ? [pack.revision, pack.manifest, pack.figures, pack.sprites, pack.skins] : [null]

function projectionInputSignature(cardPath, extension, engine, globalIds, services, reading) {
  return stableKey({
    cardPath: String(cardPath || ''),
    extension: !extension ? null : {
      boundPackIds: extension.assetBindings?.boundPackIds || [],
      modConfigPackId: extension.modConfigPackId ?? null,
      readings: extension.readings ?? null,
      stage: {
        enabled: extension.stage?.enabled ?? null,
        dialogue: extension.stage?.dialogue ?? null,
        stage: extension.stage?.stage ?? null,
        widgets: extension.stage?.widgets ?? null,
        voice: extension.stage?.switches?.voice ?? null,
        defaultSkin: extension.stage?.defaultSkin ?? null,
        defaultEntrance: extension.stage?.defaultEntrance ?? null,
        narrator: extension.stage?.narrator?.enabled ?? null,
      },
    },
    engine: {
      stageToggles: engine?.stageToggles ?? null,
      dialogue: engine?.dialogue ?? null,
      dialogueTheme: engine?.dialogueTheme ?? null,
      dialogueThemes: engine?.dialogueThemes ?? null,
    },
    globalIds: globalIds || [],
    services: services || [],
    reading: {
      general: reading?.general ?? null,
      narrator: reading?.narrator ?? null,
    },
  })
}

function syncInputSignature(cardPath, extension, engine, globalIds, services) {
  const stage = effectiveCardStage(extension, engine)
  return stableKey({
    cardPath: String(cardPath || ''),
    hasBindings: Boolean(extension),
    boundPackIds: extension?.assetBindings?.boundPackIds || [],
    readings: extension?.readings ?? null,
    globalIds: globalIds || [],
    dialogue: Boolean(extension && stage.dialogue),
    voice: Boolean(stage.voice),
    engineDialogue: engine?.dialogue ?? null,
    services: services || [],
  })
}

function embeddedBubbleDigest(raw) {
  const data = raw ? rawData(raw) : null
  if (!data || typeof data !== 'object') return null
  const book = data.character_book
  if (!book || typeof book !== 'object') return 'none'
  const entries = Array.isArray(book.entries)
    ? book.entries
    : book.entries && typeof book.entries === 'object'
      ? Object.values(book.entries)
      : []
  const relevant = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const extra = entry.extensions?.dsh_tavern_helper_extra
    if (
      extra?.forkDialogueBubbles ||
      entry.comment === BUBBLE_WORLDBOOK_COMMENT ||
      LEGACY_BUBBLE_WORLDBOOK_COMMENTS.includes(entry.comment)
    ) {
      relevant.push(entry)
    }
  }
  return stableKey(relevant)
}

async function inspectSyncWorldBooks(worldBooks, cardPath, raw) {
  if (!worldBooks || typeof worldBooks.binding !== 'function') return { verifiable: false }
  const cardData = raw ? rawData(raw) : undefined
  const binding = await worldBooks.binding(cardPath, { card: cardData })
  const books = binding?.kind === 'multiple' ? (binding.books || []) : binding?.source ? [binding] : []
  if (books.some(book => book.available === false)) {
    throw new Error('绑定的世界书不可用，未保存设置；请恢复绑定后重试')
  }
  const rawItems = books.length ? books : [{ source: { kind: 'card', cardPath }, generation: binding?.generation }]
  const hasRevisionApi = typeof worldBooks.revision === 'function'
  const seenKeys = new Set()
  const tokens = []
  for (const item of rawItems) {
    const source = item.source || item
    const key = source.kind === 'card'
      ? (source.cardPath === cardPath ? 'card' : 'card:' + source.cardPath)
      : 'standalone:' + source.path
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    const generation = item.generation ?? (books.length <= 1 ? binding?.generation : undefined)
    const hasGen =
      (typeof generation === 'string' && generation.length > 0) ||
      (typeof generation === 'number' && Number.isFinite(generation))
    if (key === 'card') {
      if (!hasRevisionApi && !hasGen) return { verifiable: false }
      const digest = embeddedBubbleDigest(raw)
      if (digest === null) return { verifiable: false }
      tokens.push([key, hasGen ? String(generation) : '', digest])
    } else if (hasRevisionApi) {
      const rev = await worldBooks.revision(source)
      if (typeof rev !== 'string' || !rev) return { verifiable: false }
      tokens.push([key, 'rev:' + rev])
    } else if (hasGen) {
      tokens.push([key, 'gen:' + String(generation)])
    } else {
      return { verifiable: false }
    }
  }
  return { verifiable: true, booksKey: stableKey(tokens) }
}

export function createCardStage({cardStorage, getEngine, getAssetLibrary = () => null, getGlobalEnabledPackIds = () => [], getTts = () => null, measure = (_name,run) => run()}) {
  const workspace = cardStorage.readWorkspace
  const projectionCache = new Map()
  const syncStatesByWorldBooks = new WeakMap()
  const syncQueuesByWorldBooks = new WeakMap()
  const packEpochs = new Map()
  const seenPackRefs = new Map()
  let subscribedService = null
  let stopServiceSub = null
  let serviceEpoch = 0
  let wildcardPackEpoch = 0

  function trackService(service) {
    if (service === subscribedService) return typeof service?.subscribe === 'function'
    try { stopServiceSub?.() } catch {}
    stopServiceSub = null
    subscribedService = null
    serviceEpoch++
    if (typeof service?.subscribe !== 'function') return false
    try {
      stopServiceSub = service.subscribe(event => {
        if (event?.packId) packEpochs.set(event.packId, (packEpochs.get(event.packId) || 0) + 1)
        else wildcardPackEpoch++
      })
      subscribedService = service
      return true
    } catch {
      return false
    }
  }

  function observePackRef(pack) {
    const id = pack?.manifest?.id
    if (!id) return
    const prev = seenPackRefs.get(id)
    if (prev && (prev.manifest !== pack.manifest || prev.figures !== pack.figures)) {
      packEpochs.set(id, (packEpochs.get(id) || 0) + 1)
    }
    seenPackRefs.set(id, { manifest: pack.manifest, figures: pack.figures })
  }

  function getSyncMap(worldBooks) {
    let map = syncStatesByWorldBooks.get(worldBooks)
    if (!map) {
      map = new Map()
      syncStatesByWorldBooks.set(worldBooks, map)
    }
    return map
  }

  function withCardSyncLock(worldBooks, cardPath, fn) {
    if (!worldBooks || typeof worldBooks !== 'object') return fn()
    let queues = syncQueuesByWorldBooks.get(worldBooks)
    if (!queues) {
      queues = new Map()
      syncQueuesByWorldBooks.set(worldBooks, queues)
    }
    const key = String(cardPath || '')
    const prev = queues.get(key) || Promise.resolve()
    const next = prev.catch(() => {}).then(fn)
    queues.set(key, next)
    const cleanup = () => {
      if (queues.get(key) === next) queues.delete(key)
    }
    next.then(cleanup, cleanup)
    return next
  }

  async function snapshotFromOpened(cardPath, opened, {requireAvailable = false} = {}) {
    const raw = opened?.raw || null
    const extension = raw && hasCardAssetBindings(raw) ? cardAssetExtensionView(raw) : null
    const service = getAssetLibrary(), packs = []
    trackService(service)
    const globalIds = getGlobalEnabledPackIds()
    const packIds = [...new Set([...(extension?.assetBindings.boundPackIds || []), ...globalIds])]
    // Queue the scope together: serial awaits rejoin the busy publication gate once per pack.
    const reads = await measure('bubbles.packs', () => Promise.allSettled(packIds.map(packId => service?.getPackSnapshot({packId}))))
    function assertAvailable() {
      // Missing packs project away; actual read failures must still prevent freezing a broken read.
      for (const result of reads) {
        if (result.status === 'rejected') throw result.reason
      }
    }
    if (requireAvailable) assertAvailable()
    const allFulfilled = reads.every(result => result.status === 'fulfilled')
    for (const result of reads) {
      if (result.status === 'fulfilled' && result.value) {
        observePackRef(result.value)
        packs.push(result.value)
      }
    }
    const services = await measure('bubbles.voiceServices', () => getTts()?.listServices()) || []
    // 通用声音 / 旁白: the figures tts.reading() points at, from any installed pack (already read when the card uses it).
    const reading = getTts()?.reading(), pointAt = async ref => {
      if (!ref) return null
      const pack = packs.find(row => row.manifest.id === ref.packId) || await service?.getPackSnapshot({packId:ref.packId})
      if (pack) observePackRef(pack)
      return {ref, pack, figure:pack?.figures[ref.figureId]}
    }
    const pointed = {general:await pointAt(reading?.general.figure), narrator:await pointAt(reading?.narrator.figure)}
    const engine = getEngine()
    const cacheable =
      allFulfilled &&
      reads.every(result => !result.value || isFrozenPackSnapshot(result.value)) &&
      (!pointed.general?.pack || isFrozenPackSnapshot(pointed.general.pack)) &&
      (!pointed.narrator?.pack || isFrozenPackSnapshot(pointed.narrator.pack))

    if (cacheable) {
      const inputKey = projectionInputSignature(cardPath, extension, engine, globalIds, services, reading)
      const parts = [
        ...reads.flatMap(result => packIdentityTuple(result.value)),
        ...packIdentityTuple(pointed.general?.pack),
        ...packIdentityTuple(pointed.narrator?.pack),
      ]
      const cached = projectionCache.get(inputKey)
      if (cached && cached.parts.length === parts.length && cached.parts.every((part, i) => part === parts[i])) {
        projectionCache.delete(inputKey)
        projectionCache.set(inputKey, cached)
        const config = structuredClone(cached.config)
        return {config, allFulfilled, requireAvailable() { assertAvailable(); return config }}
      }
      const projected = await measure('bubbles.project', () =>
        cardBubbleConfig(raw, engine, packs, globalIds, services, (source, list) => getTts()?.chooseService(source, list), reading?.narrator, pointed),
      )
      projectionCache.delete(inputKey)
      projectionCache.set(inputKey, {parts, config:structuredClone(projected)})
      while (projectionCache.size > PROJECTION_CACHE_LIMIT) {
        projectionCache.delete(projectionCache.keys().next().value)
      }
      return {config:projected, allFulfilled, requireAvailable() { assertAvailable(); return projected }}
    }

    const config = await measure('bubbles.project', () =>
      cardBubbleConfig(raw, engine, packs, globalIds, services, (source, list) => getTts()?.chooseService(source, list), reading?.narrator, pointed),
    )
    // One request may also preview a prompt. Reuse its catalogue, but retain strict admission failures.
    return {config, allFulfilled, requireAvailable() { assertAvailable(); return config }}
  }

  const bubbles = {
    async read(cardPath, options) { return (await bubbles.snapshot(cardPath, options)).config },
    async snapshot(cardPath, options = {}) {
      const opened = cardPath ? await measure('bubbles.workspace', () => workspace(cardPath)) : null
      const {config, requireAvailable} = await snapshotFromOpened(cardPath, opened, options)
      return {config, requireAvailable}
    },
    async sync(worldBooks, cardPath) {
      return withCardSyncLock(worldBooks, cardPath, async () => {
        const service = getAssetLibrary()
        const hasPackSub = trackService(service)
        const opened = cardPath ? await measure('bubbles.workspace', () => workspace(cardPath)) : null
        const raw = opened?.raw || null
        const extension = raw && hasCardAssetBindings(raw) ? cardAssetExtensionView(raw) : null
        const engine = getEngine()
        const globalIds = getGlobalEnabledPackIds()
        const services = (await measure('bubbles.voiceServices', () => getTts()?.listServices())) || []
        const packIds = [...new Set([...(extension?.assetBindings?.boundPackIds || []), ...globalIds])]
        const preServiceEpoch = serviceEpoch
        const preWildcardEpoch = wildcardPackEpoch
        const prePackEpochs = packIds.map(id => [id, packEpochs.get(id) || 0])
        const inputKey = syncInputSignature(cardPath, extension, engine, globalIds, services)
        const syncMap = worldBooks && typeof worldBooks === 'object' ? getSyncMap(worldBooks) : null
        const cached = syncMap?.get(cardPath)

        if (
          hasPackSub &&
          cached &&
          cached.inputKey === inputKey &&
          cached.serviceEpoch === preServiceEpoch &&
          cached.wildcardEpoch === preWildcardEpoch &&
          cached.packEpochs.length === prePackEpochs.length &&
          cached.packEpochs.every(([id, ep], i) => prePackEpochs[i][0] === id && prePackEpochs[i][1] === ep)
        ) {
          const booksCheck = await inspectSyncWorldBooks(worldBooks, cardPath, raw)
          if (booksCheck.verifiable && booksCheck.booksKey === cached.booksKey) {
            syncMap.delete(cardPath)
            syncMap.set(cardPath, cached)
            return {source:cached.source, name:cached.name, changed:false, removed:0, updated:0}
          }
        }

        const {config, allFulfilled} = await snapshotFromOpened(cardPath, opened)
        let result
        try {
          result = await syncDialogueBubbleWorldbook(worldBooks, cardPath, config)
        } catch (error) {
          syncMap?.delete(cardPath)
          throw error
        }

        if (
          syncMap &&
          hasPackSub &&
          allFulfilled &&
          serviceEpoch === preServiceEpoch &&
          wildcardPackEpoch === preWildcardEpoch &&
          prePackEpochs.every(([id, ep]) => (packEpochs.get(id) || 0) === ep)
        ) {
          const postRaw = result.changed && cardPath ? (await workspace(cardPath))?.raw || null : raw
          const postBooks = await inspectSyncWorldBooks(worldBooks, cardPath, postRaw).catch(() => ({verifiable:false}))
          if (postBooks.verifiable) {
            syncMap.delete(cardPath)
            syncMap.set(cardPath, {
              inputKey,
              serviceEpoch:preServiceEpoch,
              wildcardEpoch:preWildcardEpoch,
              packEpochs:prePackEpochs,
              booksKey:postBooks.booksKey,
              source:result.source,
              name:result.name,
            })
            while (syncMap.size > SYNC_CACHE_LIMIT) {
              syncMap.delete(syncMap.keys().next().value)
            }
          } else {
            syncMap.delete(cardPath)
          }
        } else {
          syncMap?.delete(cardPath)
        }
        return result
      })
    }
  }
  // The card's stage skin alone (the bubble config's stage.skin), from the packs its choice names: the mods resolve their
  // options against it on every stage request, which must not project the whole bubble config.
  async function skin(cardPath) {
    const raw = cardPath ? (await workspace(cardPath))?.raw : null
    const extension = raw && hasCardAssetBindings(raw) ? cardAssetExtensionView(raw) : null, engine = getEngine(), service = getAssetLibrary()
    const reads = await Promise.allSettled(cardStageSkinPackIds(extension, engine, getGlobalEnabledPackIds()).map(packId => service?.getPackSnapshot({packId})))
    return cardStageSkinView(extension, engine, reads.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value)).skin
  }
  return {bubbles, skin}
}
