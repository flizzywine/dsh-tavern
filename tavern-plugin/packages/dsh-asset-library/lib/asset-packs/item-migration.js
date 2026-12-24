import assetTags from '../shared/asset-tags.cjs'
import audioCategories from '../shared/audio-categories.cjs'

export function normalizeEntryTags(entry) {
  if(entry.kind === 'sfx') {
    // The former generic tag writer wrapped stored CatIDs in singleton arrays.
    if(Array.isArray(entry.category)&&entry.category.length===1&&Object.hasOwn(audioCategories,entry.category[0]))return {...entry,category:entry.category[0]}
    return entry
  }
  if(entry.category===undefined || entry.kind === 'ambience' && Object.hasOwn(audioCategories, entry.category))return entry
  const category=assetTags.normalize(entry.category)
  return JSON.stringify(category)===JSON.stringify(entry.category)?entry:{...entry,category}
}
// Called only at import/write boundaries, never while reading a stored pack.
export function normalizePackTags(manifest) {
  let changed = false
  const assets = manifest.assets.map(asset => {
    const next = normalizeEntryTags(asset)
    if (next !== asset) changed = true
    return next
  })
  return normalizeEntryTags(changed ? {...manifest, assets} : manifest)
}
