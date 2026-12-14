import {validateSceneSelection, validateShortId, validateAssetRef, assetEntryEnabled} from '../../../dsh-presentation-protocol/src/asset-packs.js'
import figureResolution from '../../../dsh-presentation-protocol/src/figure-resolution.cjs'
import {packsFigureRows, figureVoiceKey, figureVoiceLanguage} from '../card-stage.js'
import {standInKey} from './stage-stand-in.js'
import {selectFigureAvatar} from './asset-pack-presentation.js'
import {resolveCardAssetIds} from '../../../dsh-presentation-protocol/src/card-asset-refs.js'
export {resolveCardAssetIds}

const figureRefKey = ref => ref.packId + '/' + ref.figureId

const LEASE_MAX_NAMES = 24

// The library rows a lease lends from: every enabled figure of the installed packs no automatic writer owns (never another
// card's person). A listed source hides its copies only for search and name lookup, never an exact pick.
export function leaseLibraryRows(packs) {
  const lendable = packs.filter(pack => pack?.manifest && !pack.automatic)
  const rows = packsFigureRows(lendable)
  const listed = new Set(rows.map(row => figureRefKey(row.ref)))
  const packOf = new Map(lendable.map(pack => [pack.manifest.id, pack]))
  // the row keeps its pack: the voice a lent figure speaks with is read from it (leaseVoice)
  return rows.map(row => ({...row, pack:packOf.get(row.ref.packId),
    shadowed:row.sourceRefs?.some(ref => ref.figureId && figureRefKey(ref) !== figureRefKey(row.ref) && listed.has(figureRefKey(ref)))}))
}

export function leaseBoundVoiceLanguage(figure, pack) {
  const voice = figure?.voice
  return figure?.enabled !== false && voice?.voice && voice.source !== null && pack?.manifest.voiceLibrary?.voices[voice.voice]
    ? figureVoiceLanguage(figure, pack) : null
}

export function leaseCastVoiceLanguage(rows, packs, speaker) {
  const found = figureResolution.resolveFigureName(rows, {alias:speaker, name:speaker})
  if (found.status !== 'resolved') return null
  const pack = packs.find(row => row.manifest.id === found.ref.packId)
  return leaseBoundVoiceLanguage(found.row.figure, pack)
}

// The voice a lent figure speaks with: the one its own pack binds it to (the stage's one voice path, asset-pack-speech.js
// lent voices), or null = not voiced (no binding, or 「不配音」). {voiceKey, language, voiceId}: the client's clip cache key and 配音语言.
export function leaseVoice(row, extension) {
  const {figure, pack, ref} = row
  const language = row.enabled === false ? null : leaseBoundVoiceLanguage(figure, pack)
  return language ? {voiceKey:figureVoiceKey(ref, figure, pack, extension), language, voiceId:figure.voice.voice} : null
}

export function leaseNamedFigure(rows, name) {
  const found = figureResolution.resolveFigureName(rows.filter(row => !row.shadowed), {alias:name, name})
  return found.status === 'resolved' ? leasePickedFigure(rows, found.ref) ?? null : null
}

export function leasePickedFigure(rows, ref) {
  return rows.find(row => row.enabled !== false && figureRefKey(row.ref) === figureRefKey(ref))
}

// Explicit picks are identities, not hints. Only unpicked names consult the card or the library by name.
export function leaseLentFigures(castRows, libraryRows, names, figures = {}) {
  const lent = []
  for (const name of names) {
    if (Object.hasOwn(figures, name)) {
      const picked = leasePickedFigure(libraryRows, figures[name])
      if (picked) lent.push([name, picked.ref])
      continue
    }
    if (figureResolution.resolveFigureName(castRows, {alias:name, name}).status !== 'unknown') continue
    const found = leaseNamedFigure(libraryRows, name)
    if (found) lent.push([name, found.ref])
  }
  return lent
}

const LEASE_SEARCH_LIMIT = 8
const searchText = value => String(value ?? '').normalize('NFKC').toLowerCase().trim()
// 人物联想: the library figures a lease can lend (leaseLibraryRows) whose name or an alias contains the query, best first
// (a name before an alias; each the whole text, then its start, then anywhere), at most limit. Each: {figure: its ref, name,
// alias (the alias that matched, when not the name), pack (its pack's name), face: {src, crop} (its head shot as a library
// thumbnail, crop in fractions of the image) or null}.
export function searchLeaseFigures(rows, query, limit = LEASE_SEARCH_LIMIT) {
  const needle = searchText(query)
  if (!needle) return []
  const found = []
  for (const row of rows) {
    if (row.enabled === false || row.shadowed) continue
    let best = null
    for (const [index, label] of [row.name, ...(row.aliases || [])].entries()) {
      const text = searchText(label)
      const place = !text ? -1 : text === needle ? 0 : text.startsWith(needle) ? 1 : text.includes(needle) ? 2 : -1
      const rank = place < 0 ? Infinity : (index ? 3 : 0) + place
      if (rank < (best?.rank ?? Infinity)) best = {rank, label}
    }
    if (best) found.push({row, ...best})
  }
  found.sort((a, b) => a.rank - b.rank || (a.row.name < b.row.name ? -1 : a.row.name > b.row.name ? 1 : 0))
  return found.slice(0, limit).map(({row, label}) => {
    const avatar = selectFigureAvatar(row.figure, row.pack?.sprites)
    return {figure:{packId:row.ref.packId, figureId:row.ref.figureId}, name:row.name, alias:label === row.name ? null : label, pack:row.packName,
      face:avatar?.hash ? {src:'/api/dsh-asset-library/v2/thumbnail?v=2&size=512&packId=' + encodeURIComponent(row.ref.packId) + '&hash=' + encodeURIComponent(avatar.hash), crop:avatar.crop || null} : null}
  })
}

// A borrowed stage is a read-only presentation, never a director record or a cast update.
// names: every name the lease shows (seats, actors, speakers); a name the card's cast does not know is lent from the library
// (libraryRows(): leaseLibraryRows of the installed packs), shown as a stand-in (stage-stand-in.js) keyed by the name: its
// figure and face, and the voice its pack binds it to (leaseVoice, null when none). → {characters, avatars (a face for each name that has a figure), lent:[{name, alias, color, ref, voice}], scene}.
export async function projectStageLease({consumer, actors = [], names = [], figures = {}, libraryRows = async () => [], scene, openingScene = null, live2d = true, spine = true}) {
  const {presentation, allowedPackIds} = consumer
  const castRows = await presentation.figureRows()
  const wanted = [...new Set([...names, ...actors.map(actor => actor.name)].filter(name => typeof name === 'string' && name.trim()))].slice(0, LEASE_MAX_NAMES)
  const picked = name => Object.hasOwn(figures, name)
  const issues = []
  const unknown = wanted.filter(name => picked(name) || figureResolution.resolveFigureName(castRows, {alias:name, name}).status === 'unknown')
  const library = unknown.length ? await libraryRows() : []
  const lent = unknown.length ? leaseLentFigures(castRows, library, unknown, figures) : []
  const roster = Object.fromEntries(lent.map(([name, ref]) => [standInKey(name), {figure:ref, standIn:name}]))
  const rows = lent.length ? await presentation.figureRows(roster) : castRows
  const lentAlias = new Map(lent.map(([name]) => [name, standInKey(name)]))
  for (const name of wanted) if (picked(name) && !lentAlias.has(name)) issues.push({name, kind:'figure'})
  const characterOf = async (name, options) => {
    const alias = lentAlias.get(name)
    if (alias) return presentation.character(alias, {...options, actor:roster[alias], figureRows:rows})
    if (picked(name)) return null
    const found = figureResolution.resolveFigureName(castRows, {alias:name, name})
    return found.status === 'resolved' ? presentation.character(found.actorKey, {...options, figureRows:rows}) : null
  }
  const characters = [], seen = new Set()
  for (const actor of actors.slice(0, 4)) {
    const character = await characterOf(actor.name, {emotion:actor.emotion, live2d, spine})
    if (!character || seen.has(character.alias)) continue
    if (picked(actor.name) && character.form === 'avatar' && character.diagnostics?.includes('stage-form-unavailable')) {
      issues.push({name:actor.name, kind:'image'})
    }
    seen.add(character.alias)
    characters.push(await presentation.materialize(character, {descriptors:true}))
  }
  const avatars = []
  for (const name of lent.map(([name]) => name)) {
    const character = await characterOf(name, {live2d:false, spine:false})
    if (character) avatars.push(await presentation.materialize(character, {stage:false, portrait:true, descriptors:true}))
  }
  const selected = scene === undefined ? openingScene : scene
  if (scene !== undefined && scene !== null) validateSceneSelection(scene)
  // Check before presentation.scene can resolve anything, including an explicit plugin mapping.
  const permitted = selected?.background && allowedPackIds.includes(selected.background.packId) ? selected : null
  const projected = await presentation.scene({scene:permitted}, {snap:true, descriptors:true, performanceAllowed:false})
  // a lent figure's image colour, as a card's own character carries it (card-stage.js: imageColor, else autoColor)
  const seats = lent.map(([name, ref]) => {
    const row = leasePickedFigure(library, ref)
    const voice = leaseVoice(row, presentation.extension), binding = row.figure.voice
    if (picked(name) && binding?.voice && binding.source !== null && !voice) issues.push({name, kind:'voice'})
    return {name, alias:lentAlias.get(name), color:(row.figure.imageColor ?? row.figure.autoColor ?? '').toLowerCase(),
      ref:{packId:ref.packId, figureId:ref.figureId}, voice}
  })
  return {characters, avatars, lent:seats, ...(issues.length ? {issues} : {}), scene:projected}
}

// stage.borrow normalizes both forms to the same scene selection before publishing the lease.
export function resolveLeaseBackgrounds(assets, backgrounds) {
  const selections = backgrounds.map((value, index) => {
    if (value === null || value === '') return null
    const path = index === 0 ? 'scene.background' : `scene.lines[${index - 1}].background`
    return typeof value === 'string' ? validateShortId(value.trim(), path) : validateSceneSelection(value, path)
  })
  const {found} = resolveCardAssetIds(assets, 'backgrounds', selections.filter(value => typeof value === 'string'))
  return selections.map(value => {
    if (value === null) return null
    if (typeof value === 'string' && Object.hasOwn(found, value)) return {background:found[value], timeOfDay:null}
    if (typeof value === 'object') {
      const {packId, assetId} = value.background
      const pack = assets.boundPackIds.includes(packId) && assets.snapshots.find(pack => pack.manifest.id === packId)
      if (pack && pack.manifest.assets.some(asset => asset.kind === 'backgrounds' && asset.id === assetId && assetEntryEnabled(asset))) return value
    }
    const id = typeof value === 'string' ? value : value.background.assetId
    throw Object.assign(new Error('本卡的素材包里没有背景「' + id + '」'), {code:'STAGE_BORROW_INVALID'})
  })
}
