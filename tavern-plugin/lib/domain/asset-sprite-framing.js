// Explicit sprite framing spec and prompt validation.
const SPRITE_CANVAS = Object.freeze({ width: 1024, height: 1536 })
const SPRITE_FRAMING_TOLERANCE = 0.02
export const SPRITE_DEFAULT_FRAMING_SENTENCE = 'The figure fills about 95% of the canvas height: the hair top and ornaments about 3% below the top edge, the soles about 2% above the bottom edge, nothing cropped.'
const invalid = message => Object.assign(new Error(message), { code: 'INVALID_ARGUMENT' })
const percent = ratio => Math.round(ratio * 100)

export function spriteFramingSpec(framing) {
  if (!framing || typeof framing !== 'object' || Array.isArray(framing) || Object.keys(framing).some(key => !['headTop', 'feet'].includes(key))) throw invalid('framing is {headTop, feet} in pixels of the 1024x1536 sprite canvas')
  const { headTop, feet } = framing, H = SPRITE_CANVAS.height
  if (![headTop, feet].every(Number.isInteger) || headTop < 0 || feet <= headTop || feet > H) throw invalid(`framing needs integer pixels 0 <= headTop < feet <= ${H}`)
  return { headTop, feet, canvas: [SPRITE_CANVAS.width, H], heightRatio: (feet - headTop) / H, topRatio: headTop / H, bottomRatio: (H - feet) / H, tolerancePx: SPRITE_FRAMING_TOLERANCE * H }
}
export function spriteFramingSentence(spec) {
  return `The figure fills about ${percent(spec.heightRatio)}% of the canvas height: the hair top and ornaments about ${percent(spec.topRatio)}% below the top edge (y≈${spec.headTop} of ${spec.canvas[1]} px), the soles about ${percent(spec.bottomRatio)}% above the bottom edge (y≈${spec.feet} px), nothing cropped.`
}
export function assertFramingAgreesWithNotes(spec, notes = '') {
  const percents = [spec.heightRatio, spec.topRatio, spec.bottomRatio].map(r => r * 100)
  const pixels = [spec.headTop, spec.feet, spec.feet - spec.headTop, ...spec.canvas]
  const conflicts = []
  for (const match of notes.matchAll(/(\d+(?:\.\d+)?)\s*(%|％|px\b|像素)/gi)) {
    const value = Number(match[1]), allowed = match[2] === '%' || match[2] === '％' ? percents.some(p => Math.abs(p - value) <= 1) : pixels.some(p => Math.abs(p - value) <= 2)
    if (!allowed) conflicts.push(match[0])
  }
  for (const match of notes.matchAll(/\by\s*[=≈~:：]\s*(\d+(?:\.\d+)?)/gi)) if (!pixels.some(p => Math.abs(p - Number(match[1])) <= 2)) conflicts.push(match[0])
  if (conflicts.length) throw Object.assign(new Error(`The notes state framing numbers (${conflicts.join(', ')}) that differ from framing {headTop:${spec.headTop}, feet:${spec.feet}}. Keep framing numbers only in framing and remove them from the notes.`), { code: 'INVALID_ARGUMENT' })
}
