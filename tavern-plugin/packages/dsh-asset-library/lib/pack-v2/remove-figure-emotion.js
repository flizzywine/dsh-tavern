import {randomUUID} from 'node:crypto'
import imageContract from '../shared/sprite-images.cjs'
import {check} from '../asset-packs/common.js'
import {spriteResourcePaths} from '../asset-packs/sprite.js'
import {jsonBytes} from './validation.js'
import {trimAuthoringImages} from './image-closure.js'

export function trimMouthSets(sprite) {
  const entries = Object.values(imageContract.spriteImageTable(sprite))
  const sets = new Set(entries.map(entry => entry.mouthSet).filter(key => key !== undefined))
  if (sprite.mouthSets) for (const key of Object.keys(sprite.mouthSets)) if (!sets.has(key)) delete sprite.mouthSets[key]
  if (sprite.mouthSets && !Object.keys(sprite.mouthSets).length) delete sprite.mouthSets
  if (sprite.mouthAtlas && entries.every(entry => entry.mouthSet !== undefined)) delete sprite.mouthAtlas
}

// A custom declaration and all its figure-owned uses retire in the same publication.
export function removeFigureEmotion(manifest, files, before, figureId, emotionId) {
  const original = before.figures[figureId]
  check(original, '$.figureId', 'Figure missing', 'ASSET_UNAVAILABLE')
  check(original.emotions?.some(row => row.id === emotionId), '$.emotionId', 'Difference missing', 'ASSET_UNAVAILABLE')
  const figure = structuredClone(original), rewritten = new Map()
  figure.emotions = figure.emotions.filter(row => row.id !== emotionId)
  if (figure.voice?.emotionVariants) delete figure.voice.emotionVariants[emotionId]
  for (const outfit of figure.outfits) {
    if(outfit.defaultEmotion===emotionId) delete outfit.defaultEmotion
    // an image-pool default needs a picture: the first remaining 差分 that has one takes over, as the implicit default of a one-picture outfit
    if(figure.schemaVersion===2 && outfit.sprite?.imagePools && !outfit.sprite.imagePools[outfit.defaultEmotion ?? figure.emotions[0]?.id]) {
      const next=figure.emotions.find(row=>row.id!==emotionId && outfit.sprite.imagePools[row.id])?.id
      if(next) outfit.defaultEmotion=next
    }
    if(outfit.fallbackEmotions) outfit.fallbackEmotions=outfit.fallbackEmotions.filter(id=>id!==emotionId && id!==(outfit.defaultEmotion ?? figure.emotions[0]?.id))
    // a stand-in, a default prompt or a record of the retired 差分 goes with it.
    if(outfit.fallbackTo) { outfit.fallbackTo=Object.fromEntries(Object.entries(outfit.fallbackTo).filter(([id,use])=>use!==emotionId && outfit.fallbackEmotions?.includes(id))); if(!Object.keys(outfit.fallbackTo).length) delete outfit.fallbackTo }
    if(outfit.genPrompts) { for(const map of Object.values(outfit.genPrompts)) delete map[emotionId]; for(const kind of Object.keys(outfit.genPrompts)) if(!Object.keys(outfit.genPrompts[kind]).length) delete outfit.genPrompts[kind]; if(!Object.keys(outfit.genPrompts).length) delete outfit.genPrompts }
    if(outfit.genRecords) { outfit.genRecords=outfit.genRecords.filter(row=>row.emotionId!==emotionId); if(!outfit.genRecords.length) delete outfit.genRecords }
    // an image-pool outfit's heads belong to its images (below); the head shot of an avatar-only 差分 goes with it
    if (outfit.avatars && !(figure.schemaVersion === 2 && outfit.sprite && Object.hasOwn(imageContract.spriteImageTable(before.sprites[outfit.sprite.manifestKey]) || {}, emotionId))) delete outfit.avatars[emotionId]
    if (outfit.live2d?.emotionMap) delete outfit.live2d.emotionMap[emotionId]
    if (outfit.spine?.emotionMap) delete outfit.spine.emotionMap[emotionId]
    if (!outfit.sprite) continue
    if (figure.schemaVersion === 2) {
      // the 差分's pictures go with it, as a picture replaced or deleted goes (owner 11-28: no historical image roots)
      const pool = outfit.sprite.imagePools[emotionId]
      if (!pool) continue
      delete outfit.sprite.imagePools[emotionId]
      const key = outfit.sprite.manifestKey
      const inUse = id => [figure, ...Object.values(before.figures).filter(other => other.id !== figureId)].some(owner => owner.outfits.some(o => o.sprite?.manifestKey === key && Object.values(o.sprite.imagePools || {}).some(p => p.imageIds.includes(id))))
      const sprite = structuredClone(rewritten.get(key) ?? before.sprites[key])
      for (const id of pool.imageIds) if (!inUse(id)) {
        delete sprite.images[id]
        for (const field of ['avatarCrop','avatarCropAuto','anatomy']) if (outfit.sprite[field]) delete outfit.sprite[field][id]
        if (outfit.avatars) delete outfit.avatars[id]
      }
      if (outfit.avatars && !Object.keys(outfit.avatars).length) delete outfit.avatars
      trimMouthSets(sprite)
      rewritten.set(key, sprite)
      files.set(manifest.sprites[key], jsonBytes(sprite))
      const resources = new Set(spriteResourcePaths(sprite))
      outfit.sprite.assets = Object.fromEntries(Object.entries(outfit.sprite.assets).filter(([resource]) => resources.has(resource)))
      if (!Object.keys(outfit.sprite.imagePools).length) delete outfit.sprite
      continue
    }
    const oldKey = outfit.sprite.manifestKey
    if (!Object.hasOwn(before.sprites[oldKey].emotions, emotionId)) continue
    if (!rewritten.has(oldKey)) {
      const sprite = structuredClone(before.sprites[oldKey])
      delete sprite.emotions[emotionId]
      const entries = Object.values(sprite.emotions)
      if (!entries.length) rewritten.set(oldKey, null)
      else {
        trimMouthSets(sprite)
        // Other figures may share a manifest; never rewrite their vocabulary or renderer.
        const shared = Object.values(before.figures).some(other => other.id !== figureId && other.outfits.some(o => o.sprite?.manifestKey === oldKey))
        const key = shared ? 'sprite-' + randomUUID() : oldKey
        manifest.sprites[key] ||= 'sprites/' + key + '/manifest.json'
        files.set(manifest.sprites[key], jsonBytes(sprite))
        rewritten.set(oldKey, {key, resources:new Set(spriteResourcePaths(sprite))})
      }
    }
    const next = rewritten.get(oldKey)
    if (!next) { delete outfit.sprite; continue }
    outfit.sprite.manifestKey = next.key
    outfit.sprite.assets = Object.fromEntries(Object.entries(outfit.sprite.assets).filter(([resource]) => next.resources.has(resource)))
    for (const key of ['avatarCrop','avatarCropAuto','anatomy']) if (outfit.sprite[key]) delete outfit.sprite[key][emotionId]
  }
  files.set('figures/' + figureId + '.json', jsonBytes(figure))
  trimAuthoringImages(manifest, files, before.figures)
}
