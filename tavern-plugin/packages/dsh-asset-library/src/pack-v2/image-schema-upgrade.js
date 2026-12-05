import imageContract from '../shared/sprite-images.cjs'
import {readDocument, jsonBytes} from './validation.js'

// Image schema 1 (one picture per 差分: sprite.emotions keyed by 差分) is the special case of schema 2 (state image
// pools: sprite.images keyed by image, outfit.sprite.imagePools per 差分) where every pool holds one picture. The upgrade
// is that identity: each picture keeps its key as its image id and becomes the only member and default of its 差分's
// pool, so avatars, crops, anatomy, videos, mouths and chat records that name it still name it; a head shot of a 差分
// without a picture stays an avatar-only 差分. Idempotent; pure. The pack service applies it to every pack it stores
// (startup, import, every write), so stored packs have one image schema and copies between packs always fit.

export function upgradeSprite(sprite) {
  if (imageContract.spriteUsesImages(sprite)) return sprite
  const {emotions, ...rest} = sprite
  return {...rest, version:sprite.kind === 'layered-static-sprites' ? 3 : 2, images:emotions || {}}
}

// One outfit's pools: every picture of a declared 差分 is that 差分's pool; a picture marked missing stays in the table
// and the 差分 shows its fallback, as before.
function upgradeOutfit(figure, outfit, sprite) {
  const next = structuredClone(outfit), ids = (figure.emotions || []).map(row => row.id), pools = {}
  for (const [imageId, image] of Object.entries(imageContract.spriteImageTable(sprite) || {})) {
    if (ids.includes(imageId) && image?.render?.kind !== 'missing') pools[imageId] = {imageIds:[imageId], defaultImageId:imageId}
  }
  next.sprite.imagePools = pools
  // the 默认 a schema-1 outfit leaves implicit is the figure's first 差分; a default needs a picture
  const preferred = next.defaultEmotion ?? ids[0]
  next.defaultEmotion = pools[preferred] ? preferred : ids.find(id => pools[id]) ?? preferred
  if (next.fallbackEmotions) {
    next.fallbackEmotions = next.fallbackEmotions.filter(id => id !== next.defaultEmotion)
    if (!next.fallbackEmotions.length) delete next.fallbackEmotions
  }
  if (next.fallbackTo) {
    for (const id of Object.keys(next.fallbackTo)) if (!next.fallbackEmotions?.includes(id)) delete next.fallbackTo[id]
    if (!Object.keys(next.fallbackTo).length) delete next.fallbackTo
  }
  return next
}

const outfitNeedsPools = outfit => outfit.sprite && !outfit.sprite.imagePools

// figure + its pack's sprite document by manifest key → {figure, sprites:{manifestKey: upgraded document}}; unchanged when it
// already is schema 2.
export function upgradeFigureImages(figure, spriteOf) {
  if (figure.schemaVersion === 2 && !figure.outfits.some(outfitNeedsPools)) return {figure, sprites:{}}
  const upgraded = {}
  const outfits = figure.outfits.map(outfit => {
    if (!outfitNeedsPools(outfit)) return outfit
    const key = outfit.sprite.manifestKey, sprite = upgraded[key] ||= upgradeSprite(spriteOf(key))
    return upgradeOutfit(figure, outfit, sprite)
  })
  return {figure:{...figure, schemaVersion:2, outfits}, sprites:upgraded}
}

// {manifest, figures, sprites} of one pack → the same pack with image pools.
export function upgradePackImages({manifest, figures, sprites}) {
  const nextFigures = {}, nextSprites = {...sprites}
  for (const [id, figure] of Object.entries(figures)) {
    const result = upgradeFigureImages(figure, key => nextSprites[key])
    nextFigures[id] = result.figure; Object.assign(nextSprites, result.sprites)
  }
  return {manifest:{...manifest, schemaVersion:2}, figures:nextFigures, sprites:nextSprites}
}

// Convert a pack back to one-picture documents for regrouping. A pack whose every
// pool is exactly what upgradePackImages makes (one picture per 差分, keyed by the 差分) → its one-picture documents, which
// any write upgrades back unchanged (manifest and figures keep schemaVersion 2); null for a pack with candidate pools or images of their own identity.
export function oneImageView({manifest, figures, sprites}) {
  if (manifest.schemaVersion !== 2) return {manifest, figures, sprites}
  const viewFigures = {}, viewSprites = {...sprites}, viewed = new Set()
  for (const [id, figure] of Object.entries(figures)) {
    const ids = (figure.emotions || []).map(row => row.id)
    const outfits = []
    for (const outfit of figure.outfits) {
      if (!outfit.sprite) { outfits.push(outfit); continue }
      const sprite = sprites[outfit.sprite.manifestKey], table = imageContract.spriteImageTable(sprite) || {}
      const pooled = Object.keys(table).filter(key => ids.includes(key) && table[key]?.render?.kind !== 'missing')
      const pools = outfit.sprite.imagePools || {}
      if (Object.keys(pools).length !== pooled.length || !pooled.every(key => pools[key]?.imageIds.length === 1 && pools[key].imageIds[0] === key && pools[key].defaultImageId === key)) return null
      const {imagePools, ...binding} = outfit.sprite
      outfits.push({...outfit, sprite:binding})
      if (!viewed.has(outfit.sprite.manifestKey)) {
        viewed.add(outfit.sprite.manifestKey)
        const {images, ...rest} = sprite
        viewSprites[outfit.sprite.manifestKey] = {...rest, version:sprite.kind === 'layered-static-sprites' ? 2 : 1, emotions:images}
      }
    }
    viewFigures[id] = figure.outfits.some(outfit => outfit.sprite) ? {...figure, outfits} : figure
  }
  // the documents read per 差分; the pack keeps its schema (a write upgrades them back: upgradeWrittenImages)
  return {manifest, figures:viewFigures, sprites:viewSprites}
}

// The same pack as one-picture documents throughout (schema 1), for regrouping 差分 into candidate pools (applyStateImageMapping).
export function onePicturePack(pack) {
  const view = oneImageView(pack)
  if (!view) return null
  return {...pack, manifest:{...view.manifest, schemaVersion:1}, figures:Object.fromEntries(Object.entries(view.figures).map(([id, figure]) => [id, {...figure, schemaVersion:1}])), sprites:view.sprites}
}

// The documents a pack write is about to store (files: path → bytes, or a stored file for untouched entries), upgraded in
// place. Returns the paths it rewrote (empty: the write already was schema 2).
export function upgradeWrittenImages(manifest, files, before) {
  const document = (path, fallback) => Buffer.isBuffer(files.get(path)) ? readDocument(files.get(path)) : fallback
  const changed = []
  if (manifest.schemaVersion !== 2) { manifest.schemaVersion = 2; changed.push('manifest.json') }
  const written = {}, spriteOf = key => written[key] ?? document(manifest.sprites[key], before?.sprites?.[key])
  const write = (key, sprite) => { written[key] = sprite; files.set(manifest.sprites[key], jsonBytes(sprite)); changed.push(manifest.sprites[key]) }
  for (const id of manifest.figures) {
    const path = 'figures/' + id + '.json', figure = document(path, before?.figures?.[id])
    // a one-picture sprite document written alone into a pooled outfit (a tool rewrote its pictures per 差分) re-pools that outfit
    const rewritten = figure.outfits.some(outfit => outfit.sprite?.imagePools && !imageContract.spriteUsesImages(spriteOf(outfit.sprite.manifestKey)))
    const source = rewritten ? {...figure, outfits:figure.outfits.map(outfit => {
      if (!outfit.sprite?.imagePools || imageContract.spriteUsesImages(spriteOf(outfit.sprite.manifestKey))) return outfit
      const {imagePools, ...binding} = outfit.sprite
      return {...outfit, sprite:binding}
    })} : figure
    const result = upgradeFigureImages(source, spriteOf)
    if (result.figure !== figure) { files.set(path, jsonBytes(result.figure)); changed.push(path) }
    for (const [key, sprite] of Object.entries(result.sprites)) if (!written[key]) write(key, sprite)
  }
  return changed
}
