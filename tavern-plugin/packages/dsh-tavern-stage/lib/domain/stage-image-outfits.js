import {pluginAnchorInsertion} from '../../../../lib/domain/plugin-text-segments.js'
import {foldAssetPackEntries} from './stage-asset-pack-director.js'

// Use the picture's paragraph on the stage timeline. Older media carries only an anchor sentence.
export function stageImageOutfits(direction, anchor, para) {
  const paragraphs = direction.body?.paragraphs || (direction.displayUnits || []).map((unit, index) => ({para:index + 1, text:unit.text}))
  const at = paragraphs.find(unit => unit.para === para)?.para ?? paragraphs.find(unit => pluginAnchorInsertion(String(unit.text || ''), anchor) >= 0)?.para
    ?? paragraphs.at(-1)?.para ?? Infinity
  const checked = direction.record || direction.preview
  const state = checked ? foldAssetPackEntries(checked, at) : direction.baseline
  return Object.values(state?.actors || {}).filter(actor => actor.figure?.figureId && actor.outfitKey)
    .map(actor => ({packId:actor.figure.packId, figureId:actor.figure.figureId, outfitKey:actor.outfitKey}))
}
