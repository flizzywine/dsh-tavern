import {validateSceneSelection, validateShortId, assetEntryEnabled} from '../../../dsh-presentation-protocol/src/asset-packs.js'
import figureResolution from '../../../dsh-presentation-protocol/src/figure-resolution.cjs'
import {packsFigureRows, figureVoiceKey, figureVoiceLanguage} from '../card-stage.js'
import {standInKey} from './stage-stand-in.js'

const figureRefKey = ref => ref.packId + '/' + ref.figureId

const LEASE_MAX_NAMES = 24

// The library rows a lease lends from: every enabled figure of the installed packs no automatic writer owns (never another
// card's person), less the copies of a figure also listed (a copy is the same person as its source: the source answers).
export function leaseLibraryRows(packs) {
  const lendable = packs.filter(pack => pack?.manifest && !pack.automatic)
  const rows = packsFigureRows(lendable)
  const listed = new Set(rows.map(row => figureRefKey(row.ref)))
  const packOf = new Map(lendable.map(pack => [pack.manifest.id, pack]))
  // the row keeps its pack: the voice a lent figure speaks with is read from it (leaseVoice)
  return rows.filter(row => !(row.sourceRefs || []).some(ref => ref.figureId && figureRefKey(ref) !== figureRefKey(row.ref) && listed.has(figureRefKey(ref)))).map(row => ({...row, pack:packOf.get(row.ref.packId)}))
}

// The voice a lent figure speaks with: the one its own pack binds it to (the stage's one voice path, asset-pack-speech.js
// lent voices), or null = not voiced (no binding, or 「不配音」). {voiceKey, language, voiceId}: the client's clip cache key and 配音语言.
export function leaseVoice(row, extension) {
  const {figure, pack, ref} = row, voice = figure?.voice
  if (row.enabled === false || !voice?.voice || voice.source === null || !pack?.manifest.voiceLibrary?.voices[voice.voice]) return null
  return {voiceKey:figureVoiceKey(ref, figure, pack, extension), language:figureVoiceLanguage(figure, pack), voiceId:voice.voice}
}

// The names a lease shows that the card's own cast does not know (the shared resolver answers 'unknown'), each resolved over
// the library rows by the same resolver: exact name or alias, one figure only. → [[name, ref]].
export function leaseLentFigures(castRows, libraryRows, names) {
  const lent = []
  for (const name of names) {
    if (figureResolution.resolveFigureName(castRows, {alias:name, name}).status !== 'unknown') continue
    const found = figureResolution.resolveFigureName(libraryRows, {alias:name, name})
    if (found.status === 'resolved') lent.push([name, found.ref])
  }
  return lent
}

// A borrowed stage is a read-only presentation, never a director record or a cast update.
// names: every name the lease shows (seats, actors, speakers); a name the card's cast does not know is lent from the library
// (libraryRows(): leaseLibraryRows of the installed packs), shown as a stand-in (stage-stand-in.js) keyed by the name: its
// figure and face, and the voice its pack binds it to (leaseVoice, null when none). → {characters, avatars (a face for each name that has a figure), lent:[{name, alias, color, ref, voice}], scene}.
export async function projectStageLease({consumer, actors = [], names = [], libraryRows = async () => [], scene, openingScene = null, live2d = true, spine = true}) {
  const {presentation, allowedPackIds} = consumer
  const castRows = await presentation.figureRows()
  const wanted = [...new Set([...names, ...actors.map(actor => actor.name)].filter(name => typeof name === 'string' && name.trim()))].slice(0, LEASE_MAX_NAMES)
  const unknown = wanted.filter(name => figureResolution.resolveFigureName(castRows, {alias:name, name}).status === 'unknown')
  const library = unknown.length ? await libraryRows() : []
  const lent = unknown.length ? leaseLentFigures(castRows, library, unknown) : []
  const roster = Object.fromEntries(lent.map(([name, ref]) => [standInKey(name), {figure:ref, standIn:name}]))
  const rows = lent.length ? await presentation.figureRows(roster) : castRows
  const lentAlias = new Map(lent.map(([name]) => [name, standInKey(name)]))
  const characterOf = async (name, options) => {
    const alias = lentAlias.get(name)
    if (alias) return presentation.character(alias, {...options, actor:roster[alias], figureRows:rows})
    const found = figureResolution.resolveFigureName(castRows, {alias:name, name})
    return found.status === 'resolved' ? presentation.character(found.actorKey, {...options, figureRows:rows}) : null
  }
  const characters = [], seen = new Set()
  for (const actor of actors.slice(0, 4)) {
    const character = await characterOf(actor.name, {emotion:actor.emotion, live2d, spine})
    if (!character || seen.has(character.alias)) continue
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
  const colorOf = ref => { const figure = library.find(row => figureRefKey(row.ref) === figureRefKey(ref))?.figure; return (figure?.imageColor ?? figure?.autoColor ?? '').toLowerCase() }
  const voiceOf = ref => { const row = library.find(row => figureRefKey(row.ref) === figureRefKey(ref)); return row ? leaseVoice(row, presentation.extension) : null }
  return {characters, avatars, lent:lent.map(([name, ref]) => ({name, alias:lentAlias.get(name), color:colorOf(ref), ref:{packId:ref.packId, figureId:ref.figureId}, voice:voiceOf(ref)})), scene:projected}
}

// A card's own entries by the id its author gave them, as a card page finds them (card-page-assets.js): the first of the
// card's bound packs, in binding order, holding an enabled entry of that kind and id. assets: the asset runtime's snapshot
// ({boundPackIds, snapshots}); kind: 'backgrounds' or 'music'. Returns {found: {[id]: asset ref}, missing: [id]}.
export function resolveCardAssetIds(assets, kind, ids) {
  const packs = assets.boundPackIds.map(packId => assets.snapshots.find(pack => pack.manifest.id === packId)).filter(Boolean)
  const found = {}, missing = []
  for (const id of [...new Set(ids)]) {
    const pack = packs.find(pack => pack.manifest.assets.some(asset => asset.kind === kind && asset.id === id && assetEntryEnabled(asset)))
    if (pack) found[id] = {packId:pack.manifest.id, kind, assetId:id}
    else missing.push(id)
  }
  return {found, missing}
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
