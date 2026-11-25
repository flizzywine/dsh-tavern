import {validateSceneSelection, validateShortId, assetEntryEnabled} from '../../../dsh-presentation-protocol/src/asset-packs.js'

// A borrowed stage is a read-only presentation, never a director record or a cast update.
export async function projectStageLease({consumer, actors = [], scene, openingScene = null, live2d = true, spine = true}) {
  const {presentation, allowedPackIds} = consumer
  const rows = await presentation.figureRows()
  const characters = [], seen = new Set()
  for (const actor of actors.slice(0, 4)) {
    const found = await presentation.resolveName(actor.name)
    if (found.status !== 'resolved' || seen.has(found.actorKey)) continue
    seen.add(found.actorKey)
    const character = await presentation.character(found.actorKey, {emotion:actor.emotion, figureRows:rows, live2d, spine})
    characters.push(await presentation.materialize(character, {descriptors:true}))
  }
  const selected = scene === undefined ? openingScene : scene
  if (scene !== undefined && scene !== null) validateSceneSelection(scene)
  // Check before presentation.scene can resolve anything, including an explicit plugin mapping.
  const permitted = selected?.background && allowedPackIds.includes(selected.background.packId) ? selected : null
  const projected = await presentation.scene({scene:permitted}, {snap:true, descriptors:true, performanceAllowed:false})
  return {characters, scene:projected}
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
