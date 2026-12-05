import figureScale from '../../packages/dsh-presentation-protocol/src/figure-scale.cjs'
import {figureHeadReference} from '../../packages/dsh-asset-library/lib/asset-packs/figure.js'
import spriteEmotions from '../../shared/sprite-emotions.cjs'
import imageContract from '../../shared/sprite-images.cjs'
import mouthPolicy from '../../shared/figure-mouth.cjs'
import {figureSingleImage,figureDefaultEmotion,matchBubbleMood} from '../../packages/dsh-asset-library/lib/asset-packs/figure-emotions.js'
import packAvatar from './pack-avatar.cjs'

const {selectFigureAvatar, packAppearance, packSpriteCrop, packCropHead} = packAvatar

// the figure editor's 差分 order (asset-pack-figure-ui.js figureEditorEmotions): calm, the built-in
// moods, then the figure's own emotions.
export function figureEmotionOrder(figure, outfit) {return [...new Set([figureDefaultEmotion(figure,outfit),...(figure?.emotions || []).map(row=>row.id)].filter(Boolean))];}
// `live2d` false: the machine has no Cubism Core; the display falls down the ladder (never written to the record).
// `spine` false: likewise without the (non-redistributable) Spine runtime.
export function selectPackFigure(figure, sprites, {outfitKey, emotion, imageSelection, appearance = figure?.appearance || 'live2d', live2d = true, spine = true} = {}) {
  const diagnostics = []
  if (!figure?.enabled) return {form:null, outfit:null, diagnostics:['figure-unavailable']}
  const requested = figure.outfits.find(outfit => outfit.key === outfitKey && outfit.enabled)
  // retired costumes degrade only in projection; the recorded request stays intact.
  const outfit = requested || figure.outfits.find(outfit => outfit.enabled)
  if (!outfit) return {form:null, outfit:null, diagnostics:[figure.outfits.length ? 'outfit-unavailable' : 'voice-only']}
  const selected = outfit.key
  if (outfitKey !== undefined && !requested) diagnostics.push('outfit-fallback')
  emotion = figureSingleImage(figure) || matchBubbleMood(emotion,figure.emotions || [])?.id || emotion || figureDefaultEmotion(figure,outfit)
  // the cast choice is retained; only this projection falls down the shared appearance ladder.
  const {form, missing} = packAppearance(outfit, appearance, live2d, spine)
  if (missing.length) diagnostics.push('stage-form-unavailable')
  if (!live2d && outfit.live2d && missing.includes('live2d')) diagnostics.push('live2d-core-missing')
  if (!spine && outfit.spine && missing.includes('spine')) diagnostics.push('spine-runtime-missing')
  const manifest = outfit.sprite ? sprites[outfit.sprite.manifestKey] : null
  // a missing calm never drops the figure; the display fallback is reported, never written.
  const order = figureEmotionOrder(figure,outfit), pools = outfit.sprite?.imagePools
  const imageId = pools ? imageContract.stateImageId(outfit,emotion,imageSelection) : null
  const image = imageId ? spriteEmotions.spriteEmotionState(manifest,imageId) : null
  const shown = !pools ? null : imageSelection?.imageId || pools[emotion] ? emotion : pools[outfit.fallbackTo?.[emotion]] ? outfit.fallbackTo[emotion] : pools[outfit.defaultEmotion] ? outfit.defaultEmotion : null
  const own = !!image && shown === emotion
  const resolved = pools
    ? {requestedEmotion:emotion,resolvedEmotion:image ? shown : null,state:image,missing:!own,intentionalFallback:!own && !!image && emotion !== outfit.defaultEmotion && !!outfit.fallbackEmotions?.includes(emotion),
      reason:own ? 'own' : image ? 'missing-emotion' : 'missing-sprite',fallback:own ? null : image ? 'first-emotion' : 'avatar'}
    : spriteEmotions.resolveSpriteDisplay(manifest, emotion, order,outfit.fallbackEmotions,outfit.fallbackTo)
  // The default and calm may both be missing. Use another image from this outfit, but never replace a recorded image ID.
  if (!resolved.state && !(pools && imageSelection?.imageId)) {
    const available = pools ? Object.keys(pools) : spriteEmotions.spriteEmotionEntries(manifest).map(([id]) => id)
    for (const id of [...new Set([...order, ...available])]) {
      const state = spriteEmotions.spriteEmotionState(manifest, pools ? pools[id]?.defaultImageId : id)
      if (!state) continue
      Object.assign(resolved, {state, resolvedEmotion:id, reason:'missing-emotion', fallback:'first-emotion'})
      break
    }
  }
  // 缺图时用 — a model without this 差分 shows its stand-in before the default.
  const standIn = outfit.fallbackTo?.[emotion]
  // The stage's missing-image notice names what was asked for and what stood in (only when that happened).
  const label = id => figure.emotions?.find(row => row.id === id)?.label || id
  const spriteResolution = resolved.missing && form === 'sprite' ? {...resolved, labels:{figure:figure.name || '', [resolved.requestedEmotion]:label(resolved.requestedEmotion),
    ...(resolved.resolvedEmotion ? {[resolved.resolvedEmotion]:label(resolved.resolvedEmotion)} : {})}} : resolved
  const state = spriteResolution.state
  const avatar = selectFigureAvatar(figure, sprites, {outfitKey:selected, emotion, imageSelection})
  if (figure.heightCm === undefined && form !== 'avatar') diagnostics.push('height-defaulted')
  return {outfitKey:selected, outfit, appearance, form, missing, manifest, state, spriteResolution,
    mouthPolicy:mouthPolicy.resolveFigureMouth(figure, selected, resolved.resolvedEmotion || emotion, imageId || undefined), avatar:avatar?.hash || null, avatarCrop:avatar?.crop || null,
    avatarStateId:avatar?.stateId || null, avatarOutfitKey:avatar?.outfitKey || null, ...(avatar?.avatarSource ? {avatarSource:avatar.avatarSource} : {}),
    live2dEmotion:outfit.live2d?.emotionMap?.[emotion] || standIn && outfit.live2d?.emotionMap?.[standIn] || outfit.live2d?.emotionMap?.[figureDefaultEmotion(figure,outfit)] || null,
    // shyness blushes with the model's own ParamCheek - the
    // emotion system's rule, whatever expression the outfit maps (or none); never a manpu.
    ...(form === 'live2d' && emotion === 'shy' ? {live2dBlush:true} : {}), heightCm:figure.heightCm ?? null, heightBasis:figure.heightBasis || 'standing', elevationCm:figure.elevationCm || 0,
    ...(form === 'spine' ? {spineEmotion:outfit.spine.emotionMap?.[emotion] || standIn && outfit.spine.emotionMap?.[standIn] || outfit.spine.emotionMap?.[figureDefaultEmotion(figure,outfit)] || null} : {}),
    // old packs and uncalibrated outfits still produce JSON-safe replay frames.
    anatomy:figureScale.packHeadRelativeAnatomy((form === 'live2d' ? outfit.live2d?.anatomy : form === 'spine' ? outfit.spine.anatomy : form === 'sprite' ? outfit.sprite?.anatomy?.[state?.id] : null) ?? null, figureHeadReference(figure)),
    // the shown picture's head (its crop), for the stage's head-normalised size.
    head:form === 'sprite' && packSpriteCrop(outfit, state?.id) ? packCropHead(packSpriteCrop(outfit, state?.id)) : null,
    face:form === 'sprite' ? packFaceSpan(outfit, state?.id) : null, diagnostics}
}
// Where across the picture the face is - [left, right] canvas fractions of the crop that frames it: the shown state's own,
// else the outfit's, else any of its other states' (one outfit's pictures share the canvas and the pose). The stage looks
// for the head's centre only there, so a hammer head or a scythe blade beside the head at the same height is not taken
// for it (scene-math galCentredAnatomy). null when nothing in the outfit was framed.
function packFaceSpan(outfit, stateId) {
  const crop = packSpriteCrop(outfit, stateId) || Object.values(outfit.sprite?.avatarCrop || {})[0] || Object.values(outfit.sprite?.avatarCropAuto || {})[0]
  return crop ? [crop.x, crop.x + crop.w] : null
}
