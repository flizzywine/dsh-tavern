import { assetEntryEnabled } from './asset-packs.js'

// The first bound pack with an enabled entry wins; scope is defined by the caller's snapshot.
export function resolveCardAssetIds({boundPackIds, snapshots}, kind, ids) {
  const packs = boundPackIds.map(packId => snapshots.find(pack => pack.manifest.id === packId)).filter(Boolean)
  const found = {}, missing = []
  for (const id of new Set(ids)) {
    const pack = packs.find(pack => pack.manifest.assets.some(asset => asset.kind === kind && asset.id === id && assetEntryEnabled(asset)))
    if (pack) found[id] = {packId:pack.manifest.id, kind, assetId:id}
    else missing.push(id)
  }
  return {found, missing}
}
