import {validateSceneSelection, assetEntryEnabled} from '../../../dsh-presentation-protocol/src/asset-packs.js'
import {cardAssetExtensionView} from '../../../../lib/domain/card-asset-bindings.js'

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
// ({raw, snapshots}); kind: 'backgrounds' or 'music'. Returns {found: {[id]: asset ref}, missing: [id]}.
export function resolveCardAssetIds(assets, kind, ids) {
  const bound = cardAssetExtensionView(assets.raw)?.assetBindings?.boundPackIds || []
  const packs = bound.map(packId => assets.snapshots.find(pack => pack.manifest.id === packId)).filter(Boolean)
  const found = {}, missing = []
  for (const id of [...new Set(ids)]) {
    const pack = packs.find(pack => pack.manifest.assets.some(asset => asset.kind === kind && asset.id === id && assetEntryEnabled(asset)))
    if (pack) found[id] = {packId:pack.manifest.id, kind, assetId:id}
    else missing.push(id)
  }
  return {found, missing}
}

// stage.borrow's backgrounds (lease-borrow.cjs): each id as the scene selection a lease shows.
export function resolveLeaseBackgrounds(assets, ids) {
  const {found, missing} = resolveCardAssetIds(assets, 'backgrounds', ids)
  return {backgrounds:Object.fromEntries(Object.entries(found).map(([id, background]) => [id, {background, timeOfDay:null}])), missing}
}
