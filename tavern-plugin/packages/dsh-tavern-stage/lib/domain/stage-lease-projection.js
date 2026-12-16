import {validateSceneSelection, validateShortId, validateAssetRef, assetEntryEnabled} from '../../../dsh-presentation-protocol/src/asset-packs.js'
import figureResolution from '../../../dsh-presentation-protocol/src/figure-resolution.cjs'
import {packsFigureRows, figureVoiceKey, figureVoiceLanguage} from '../card-stage.js'
import {standInKey} from './stage-stand-in.js'
import {selectFigureAvatar} from './asset-pack-presentation.js'
import {resolveCardAssetIds} from '../../../dsh-presentation-protocol/src/card-asset-refs.js'
import {foldAssetPackEntries, readAssetPackRecord} from './stage-asset-pack-director.js'
export {resolveCardAssetIds}

const figureRefKey = ref => ref.packId + '/' + ref.figureId

const LEASE_MAX_NAMES = 24

// Search and explicit picks need every version, including copies. Never lend another card's automatic pack.
export function leaseLibraryRows(packs) {
  const lendable = packs.filter(pack => pack?.manifest && !pack.automatic)
  const rows = packsFigureRows(lendable)
  const packOf = new Map(lendable.map(pack => [pack.manifest.id, pack]))
  // the row keeps its pack: the voice a lent figure speaks with is read from it (leaseVoice)
  return rows.map(row => ({...row, pack:packOf.get(row.ref.packId)}))
}

export function leaseBoundVoiceLanguage(figure, pack) {
  const voice = figure?.voice
  return figure?.enabled !== false && voice?.voice && voice.source !== null && pack?.manifest.voiceLibrary?.voices[voice.voice]
    ? figureVoiceLanguage(figure, pack) : null
}

// The voice a lent figure speaks with: the one its own pack binds it to (asset-pack-speech.js), or null when unvoiced.
export function leaseVoice(row, extension) {
  const {figure, pack, ref} = row
  const language = row.enabled === false ? null : leaseBoundVoiceLanguage(figure, pack)
  return language ? {voiceKey:figureVoiceKey(ref, figure, pack, extension), language, voiceId:figure.voice.voice} : null
}

function leaseCastFigure(rows, speaker) {
  const found = figureResolution.resolveFigureName(rows, {alias:speaker, name:speaker})
  return found.status === 'resolved' ? found : null
}

export function leaseCastVoiceLanguage(rows, packs, speaker) {
  const found = leaseCastFigure(rows, speaker)
  if (!found) return null
  const pack = packs.find(row => row.manifest.id === found.ref.packId)
  return leaseBoundVoiceLanguage(pack.figures[found.ref.figureId], pack)
}

// Only automatic matching prefers a card's own packs (not globally enabled packs). A conflict there needs a pick.
// Outside those bindings keep the natural library default: an installed source answers for its copies.
export function leaseNameResolver(rows, boundPackIds = []) {
  const bound = rows.filter(row => boundPackIds.includes(row.ref.packId))
  const listed = new Set(rows.map(row => figureRefKey(row.ref)))
  const natural = rows.filter(row => !row.sourceRefs?.some(ref => ref.figureId && figureRefKey(ref) !== figureRefKey(row.ref) && listed.has(figureRefKey(ref))))
  return name => {
    const query = {alias:name, name}
    const local = bound.length && figureResolution.resolveFigureName(bound, query)
    const found = !local || local.status === 'unknown' ? figureResolution.resolveFigureName(natural, query) : local
    return found.status === 'resolved' ? found.row : null
  }
}

export function leasePickedFigure(rows, ref) {
  return rows.find(row => row.enabled !== false && figureRefKey(row.ref) === figureRefKey(ref))
}

const LEASE_SEARCH_LIMIT = 8
const searchText = figureResolution.normalizeCatalogueText
// 0 the whole text, 1 its start, 2 anywhere, -1 not at all
const matchPlace = (text, needle) => !text ? -1 : text === needle ? 0 : text.startsWith(needle) ? 1 : text.includes(needle) ? 2 : -1
// 人物联想: the library figures a lease can lend (leaseLibraryRows) whose name or an alias contains the query, best first:
// the whole text, then its start, then anywhere (whether the name or an alias matched); within that, the figures in prefer
// (refs, the card's and the player's recent ones, earlier first), then a name before an alias; at most limit. Each: {figure:
// its ref, name, alias (the alias that matched, when not the name), pack (its pack's name), face: {src, crop} (its head shot
// as a library thumbnail, crop in fractions of the image) or null}.
export function searchLeaseFigures(rows, query, {prefer = [], limit = LEASE_SEARCH_LIMIT} = {}) {
  const needle = searchText(query)
  if (!needle) return []
  const preferred = new Map()
  for (const ref of prefer) if (!preferred.has(figureRefKey(ref))) preferred.set(figureRefKey(ref), preferred.size)
  const found = []
  for (const row of rows) {
    if (row.enabled === false) continue
    const labels = [row.name, ...(row.aliases || [])]
    const hits = labels.map((text, index) => [matchPlace(searchText(text), needle), index]).filter(([at]) => at >= 0)
    if (!hits.length) continue
    // the name shows whenever it matches; an alias only when the name does not (the best of them)
    const shown = hits[0][1] === 0 ? hits[0] : hits.reduce((best, hit) => hit[0] < best[0] ? hit : best)
    found.push({row, place:Math.min(...hits.map(([at]) => at)), label:labels[shown[1]], byAlias:shown[1] > 0, order:preferred.get(figureRefKey(row.ref)) ?? Infinity})
  }
  found.sort((a, b) => a.place - b.place || a.order - b.order || Number(a.byAlias) - Number(b.byAlias) || (a.row.name < b.row.name ? -1 : a.row.name > b.row.name ? 1 : 0))
  return found.slice(0, limit).map(hit => {
    const {row, label} = hit
    const avatar = selectFigureAvatar(row.figure, row.pack?.sprites)
    return {figure:{packId:row.ref.packId, figureId:row.ref.figureId}, name:row.name, alias:label === row.name ? null : label, pack:row.packName,
      face:avatar?.hash ? {src:'/api/dsh-asset-library/v2/thumbnail?v=2&size=512&packId=' + encodeURIComponent(row.ref.packId) + '&hash=' + encodeURIComponent(avatar.hash), crop:avatar.crop || null} : null}
  })
}

// The optional fields every lease scene may add (StageScene.look, .sfx, and background.blur), checked once here: the RPC is the trust
// boundary. assets: the asset runtime's snapshot ({boundPackIds, snapshots}); scene: the lease's background selection, which may
// carry blur (0..1, how soft the background is drawn); look: {packId, assetId} of a mood look of the card's own packs, or null;
// sfx: {packId, assetId, key} of a sound effect of the card's own packs, or null. Anything else is refused with the same code a
// borrow's missing background has (STAGE_BORROW_INVALID). → {scene (selection without blur), blur, look: asset ref | null, sfx:
// {ref, key} | null}.
const LEASE_KEY_MAX = 120
const leaseInvalid = message => Object.assign(new Error(message), {code:'STAGE_BORROW_INVALID'})
function leaseCardAsset(assets, kind, value, label, extra = []) {
  const allowed = ['packId', 'assetId', 'kind', ...extra]
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw leaseInvalid(label + ' 只能写 ' + allowed.filter(key => key !== 'kind').join('、') + '（kind 可省略，写了必须是 ' + kind + '）')
  if (value.kind !== undefined && value.kind !== kind) throw leaseInvalid(label + ' 必须是 ' + kind + ' 类素材')
  const ref = validateAssetRef({packId:value.packId, kind, assetId:value.assetId}, label, kind)
  const pack = assets.boundPackIds.includes(ref.packId) && assets.snapshots.find(pack => pack.manifest.id === ref.packId)
  const asset = pack && pack.manifest.assets.find(asset => asset.kind === kind && asset.id === ref.assetId && assetEntryEnabled(asset))
  if (!asset) throw leaseInvalid('本卡的素材包里没有' + (kind === 'looks' ? '滤镜' : '音效') + '「' + ref.assetId + '」')
  return {ref, asset}
}
// actorsArea: {from?, to?, top?, scale?, wideScale?, narrow?}: from, to (given together) are the stage's horizontal stretch (fractions of its
// width, from < to, at least 0.1 wide) the actors stand evenly spread in. On a narrow (phone, <= 640px) stage top (the head line, 0..0.9 of
// the stage's height) and scale (1..3, how large the cast is drawn) place them lower and larger, and narrow: 'hidden' draws no actors at all.
// On a wide stage wideScale (0.3..1) draws the cast that much smaller, feet staying where they stood.
const AREA_KEYS = ['from', 'to', 'top', 'scale', 'wideScale', 'narrow']
function leaseArea(value) {
  const within = (key, min, max) => value[key] === undefined || typeof value[key] === 'number' && value[key] >= min && value[key] <= max
  const stretch = value && typeof value === 'object' && !Array.isArray(value) && (value.from === undefined && value.to === undefined
    || typeof value.from === 'number' && typeof value.to === 'number' && value.from >= 0 && value.to <= 1 && value.to - value.from >= 0.1)
  if (!stretch || Object.keys(value).some(key => !AREA_KEYS.includes(key)) || !within('top', 0, 0.9) || !within('scale', 1, 3) || !within('wideScale', 0.3, 1)
    || value.narrow !== undefined && value.narrow !== 'hidden') throw leaseInvalid("actorsArea 要写成 {from?, to?, top?, scale?, wideScale?, narrow?}：from、to 要一起给，是 0 到 1 的横向范围（至少宽 0.1）；top 是 0 到 0.9，scale 是 1 到 3（只在窄屏生效）；wideScale 是 0.3 到 1（只在宽屏生效）；narrow 只能是 'hidden'（窄屏不站人物）")
  return {...value}
}
// marks: the lease's lines that carry 数据删除 marks (StageScene lines[].marks), sent as [{line, text, marks: [{quote, kind?}]}]:
// each quote is words of its own line's text as written (1..40 characters, as the director's redact quote), kind bar or glitch
// (absent: the card's default). A quote its line does not hold is refused here, once, as every other field of the lease.
const LEASE_MARK_KINDS = ['bar', 'glitch'], LEASE_MARKS_PER_LINE = 16
function leaseMarks(value) {
  if (!Array.isArray(value) || value.length > 512) throw leaseInvalid('lines[].marks 的台词太多')
  for (const row of value) {
    const at = 'lines[' + JSON.stringify(String(row?.line)) + '].marks'
    if (!row || typeof row.line !== 'string' || typeof row.text !== 'string' || !Array.isArray(row.marks) || !row.marks.length || row.marks.length > LEASE_MARKS_PER_LINE)
      throw leaseInvalid(at + ' 要写成 1 到 ' + LEASE_MARKS_PER_LINE + ' 个 {quote, kind?}')
    for (const mark of row.marks) {
      if (!mark || typeof mark !== 'object' || Array.isArray(mark) || Object.keys(mark).some(key => key !== 'quote' && key !== 'kind')) throw leaseInvalid(at + ' 的每一项只能写 quote 和 kind')
      if (typeof mark.quote !== 'string' || !mark.quote.length || mark.quote.length > 40) throw leaseInvalid(at + ' 的 quote 必须是 1 到 40 个字')
      if (!row.text.includes(mark.quote)) throw leaseInvalid(at + ' 的 quote「' + mark.quote + '」不在这句台词里：要逐字照抄这句 text 里的一段')
      if (mark.kind !== undefined && !LEASE_MARK_KINDS.includes(mark.kind)) throw leaseInvalid(at + ' 的 kind 只能是 bar 或 glitch（不写用本卡的默认样式）')
    }
  }
}
export function leaseExtras(assets, {scene, look, sfx, actorsArea, marks}) {
  if (marks !== undefined) leaseMarks(marks)
  let selection = scene, blur = 0
  if (scene && typeof scene === 'object' && Object.hasOwn(scene, 'blur')) {
    ({blur, ...selection} = scene)
    if (typeof blur !== 'number' || !(blur >= 0 && blur <= 1)) throw leaseInvalid('background.blur 必须是 0 到 1 的数字')
  }
  let lookRef = null, sfxRef = null
  if (look != null) {
    const found = leaseCardAsset(assets, 'looks', look, 'look')
    if (found.asset.layer !== 'mood') throw leaseInvalid('滤镜「' + found.ref.assetId + '」不是 mood 层的滤镜，舞台借用只套 mood 层')
    lookRef = found.ref
  }
  if (sfx != null) {
    const {ref} = leaseCardAsset(assets, 'sfx', sfx, 'sfx', ['key'])
    if (typeof sfx.key !== 'string' || !sfx.key.trim() || sfx.key.length > LEASE_KEY_MAX || /[\u0000-\u001f\u007f]/u.test(sfx.key)) throw leaseInvalid('sfx.key 必须是 1 到 ' + LEASE_KEY_MAX + ' 个字的文字')
    sfxRef = {ref, key:sfx.key}
  }
  return {scene:selection, blur, look:lookRef, sfx:sfxRef, area:actorsArea == null ? null : leaseArea(actorsArea)}
}

// What a game's director record (the end of the record its game shows now, plugin-game-mode.js stageRecord) gives a lease where the
// card leaves it out (stage-lease.md §10): scene (its background and time of day; null: none), look (its mood look), actors (every
// actor's state: the outfit a card's own figure wears on this stage) and, when the card gives no actors (cast), the director's
// cast in its order. Read-only: the lease never writes it. Assets since removed or disabled degrade in projection, as history does.
export function leaseDirector(record, cast) {
  const state = foldAssetPackEntries(readAssetPackRecord(record))
  return {scene:state.scene || null, look:state.lighting?.mood || null, actors:state.actors || {}, cast:cast ? [...state.cast] : null}
}

// A borrowed stage is a read-only presentation, never a director record or a cast update.
// figures: {[name]: {packId, figureId, outfitKey?}}, the library figure picked for a name and the outfit it wears.
// names: every name the lease shows (seats, actors, speakers); a name the card's cast does not know is lent from the library
// (libraryRows(): leaseLibraryRows of the installed packs), shown as a stand-in (stage-stand-in.js) keyed by the name: its
// figure and face, and the voice its pack binds it to (leaseVoice, null when none). → {characters, avatars (a face for each name that has a figure), lent:[{name, alias, color, ref, voice, emotions}], scene}.
// lent[].emotions: the figure's labelled 差分 ({id, label, words?}), the speaker's own vocabulary a line's emotion word resolves
// against (figure and voice mood alike), as a card character's bubble emotions are.
// blur, look, sfx: the lease's optional fields as leaseExtras returns them (look: the mood look put on this scene, sfx: {ref, key}).
// The result's sfx is the track to ring ({key, url, identity, ref, volume?, gainDb?, loudness?}) or null (also while the card's own
// 音效 setting is off); scene.blur is the background's softness.
// director: leaseDirector's reading of the game's record, or null: its actors' outfits are worn by the card's own figures, and
// its cast (when given) stands first; the result's cast lists the aliases of the director's cast that are shown.
export async function projectStageLease({consumer, actors = [], names = [], figures, libraryRows = async () => [], scene, openingScene = null, director = null, live2d = true, spine = true, blur = 0, look = null, sfx = null, area = null}) {
  const {presentation, allowedPackIds} = consumer
  const castRows = await presentation.figureRows()
  const wanted = [...new Set([...names, ...actors.map(actor => actor.name)].filter(name => typeof name === 'string' && name.trim()))].slice(0, LEASE_MAX_NAMES)
  const picked = name => Boolean(figures && Object.hasOwn(figures, name) && figures[name])
  // a name with no pick is looked up in the library: the one enabled figure whose name or alias is exactly that
  // (resolveFigureName); several, or none, is no figure (the seat keeps its stand-in). A lease with a figures map (a game's
  // seats) looks every such name up there, a name the card's cast also knows (a globally enabled pack's figure) too: its
  // seats never fall back to the card's cast. Without the map a name the card's cast knows is the card's own.
  const byName = wanted.filter(name => !picked(name) && (figures || !leaseCastFigure(castRows, name)))
  const library = byName.length || figures && Object.keys(figures).length ? await libraryRows() : []
  const resolveName = byName.length && leaseNameResolver(library, presentation.extension?.assetBindings?.boundPackIds)
  const issues = []
  const lent = wanted.flatMap(name => {
    const ref = picked(name) && figures[name]
    const row = ref ? leasePickedFigure(library, ref) : byName.includes(name) ? resolveName(name) : null
    if (ref && !row) issues.push({name, kind:'figure'})
    return row ? [[name, row, !ref]] : []
  })
  // a picked outfit (figures[name].outfitKey) is worn as a director's cast change would; the figure's default without one
  const roster = Object.fromEntries(lent.map(([name, row]) => [standInKey(name), {figure:row.ref, standIn:name,
    ...(figures?.[name]?.outfitKey === undefined ? {} : {outfitKey:figures[name].outfitKey})}]))
  const staged = director?.actors || {}
  const rows = lent.length || director ? await presentation.figureRows({...staged, ...roster}) : castRows
  const lentAlias = new Map(lent.map(([name]) => [name, standInKey(name)]))
  const characterOf = async (name, options) => {
    const alias = lentAlias.get(name)
    if (alias) return presentation.character(alias, {...options, actor:roster[alias], figureRows:rows})
    if (figures) return null
    const found = leaseCastFigure(castRows, name)
    return found ? presentation.character(found.actorKey, {...options, actor:staged[found.actorKey], figureRows:rows}) : null
  }
  // actors: every figure the lease may stand, each with its emotion - a game's whole table (lease-scene.cjs leaseTable), so a
  // change of speaker needs no new projection; who stands at once is the stage's choice among them
  const characters = [], seen = new Set(), cast = []
  for (const alias of director?.cast || []) {
    if (!staged[alias] || cast.length >= LEASE_MAX_NAMES) continue
    const character = await presentation.character(alias, {actor:staged[alias], live2d, spine, figureRows:rows})
    if (!character?.ref || seen.has(character.alias)) continue
    seen.add(character.alias)
    cast.push(character.alias)
    characters.push(await presentation.materialize(character, {descriptors:true}))
  }
  for (const actor of actors.slice(0, LEASE_MAX_NAMES)) {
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
  // the look rides as the scene's mood layer: a mood look replaces the mood layer, as the director's own does (no director state here)
  const projected = await presentation.scene({scene:permitted, ...(look ? {lighting:{mood:look}} : {})}, {snap:true, descriptors:true, performanceAllowed:false})
  const track = sfx ? (await presentation.audio(null, [{op:'sfx', value:sfx.ref}], {descriptors:true})).sfx[0] : null
  // a lent figure's image colour, as a card's own character carries it (card-stage.js: imageColor, else autoColor)
  const seats = lent.map(([name, row, byName]) => {
    const voice = leaseVoice(row, presentation.extension)
    const binding = row.figure?.voice
    if (!byName && binding?.voice && binding.source !== null && !voice) issues.push({name, kind:'voice'})
    return {name, alias:lentAlias.get(name), ...(byName ? {byName:true} : {}), pack:row.packName,
      color:(row.figure?.imageColor ?? row.figure?.autoColor ?? '').toLowerCase(), ref:{packId:row.ref.packId, figureId:row.ref.figureId}, voice,
      emotions:(row.figure?.emotions || []).filter(emotion => emotion.label !== undefined).map(({id, label, words}) => ({id, label, ...(words ? {words} : {})}))}
  })
  return {characters, avatars, lent:seats, ...(issues.length ? {issues} : {}),
    scene:blur ? {...projected, blur} : projected, sfx:track ? {...track, key:sfx.key} : null, ...(area ? {area} : {}), ...(director?.cast ? {cast} : {})}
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
