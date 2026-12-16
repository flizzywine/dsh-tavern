import {createHash} from 'node:crypto'
import {automaticBackgroundOrigin as origin, automaticBackgroundKey, automaticBackgroundScene} from './domain/auto-background.js'

const digest = value => createHash('sha256').update(value).digest('hex')

// 自动背景: one director request → at most one picture, drawn through the image plugin's entry (images: {prompt, generate,
// finish}: assetGeneration's automatic prompt, picture and 16:9 PNG), written to the card's 自动素材 pack. What keeps it from
// drawing too much: the director asks once a round; a card draws one background at a time (a request while one is drawing is
// dropped, the director may ask again next round); a place is drawn once per card, kept in a receipt, so a background the
// player deleted is not drawn again.
export function createAutomaticBackground({library, images, store, warn, now = Date.now}) {
  const drawing = new Map(), receiptPath = 'auto-background/installed.json'
  async function produce(input, key, receipt) {
    const service = library()
    if (!service) return null
    const target = await service.cardAutomaticPack({path:input.cardPath, create:false})
    const pack = target && await service.getPackSnapshot({packId:target.packId})
    const existing = pack?.manifest.assets.find(asset => asset.kind === 'backgrounds' && asset.extensions?.[origin]?.key === key)
    if (existing) return {packId:target.packId, kind:'backgrounds', assetId:existing.id}
    if ((await store.readJson(receiptPath))?.[receipt]) return null
    const {prompt, output, promptPreset, usage} = await images.prompt({kind:'background', userPrompt:automaticBackgroundScene(input), cardPath:input.cardPath})
    const [width, height] = output.size.split('x').map(Number), at = now()
    const reply = await images.generate({prompt, width, height, background:output.background, promptPreset, usage})
    const bytes = await images.finish(reply.data)
    const ref = await installAutomaticBackground(service, {...input, key, bytes, model:reply.model ?? reply.cost?.model ?? null})
    if (ref) await store.updateJson(receiptPath, records => ({...records, [receipt]:{...ref, at, ms:now() - at, ...(reply.cost ? {cost:reply.cost} : {})}}))
    return ref
  }
  // input: {cardPath, name, place, keywords, directorNote, suitable}; suitable: an installed background that already answers it.
  return input => {
    if (input.suitable) return {reuse:input.suitable, completion:Promise.resolve(null)}
    if (drawing.has(input.cardPath)) return {busy:true, completion:drawing.get(input.cardPath).then(() => null)}
    const key = automaticBackgroundKey(input.name), receipt = digest(JSON.stringify([input.cardPath, key]))
    const completion = produce(input, key, receipt).catch(error => {
      warn?.(error.message)
      return null
    }).finally(() => drawing.delete(input.cardPath))
    drawing.set(input.cardPath, completion)
    return {completion}
  }
}

export async function installAutomaticBackground(library, {cardPath, name, place, keywords, directorNote, key, bytes, model}) {
  const target = await library.cardAutomaticPack({path:cardPath, create:true})
  if (!target) return null
  const {packId} = target
  const pack = await library.getPackSnapshot({packId}), manifest = pack.manifest
  const existing = manifest.assets.find(asset => asset.kind === 'backgrounds' && asset.extensions?.[origin]?.key === key)
  if (existing) return {packId, kind:'backgrounds', assetId:existing.id}
  const media = digest(bytes), id = 'ab' + digest(key).slice(0, 24)
  const asset = {kind:'backgrounds', id, name, enabled:true, recall:{mode:'keyword', keywords}, directorNote, media,
    extensions:{[origin]:{generated:true, key, place, ...(model ? {model} : {})}}}
  await library.patchPack({packId, expectedRevision:pack.revision,
    fileUpdates:new Map([[`media/${media}.png`, bytes]]),
    patch:{assets:[...manifest.assets, asset], blobs:{...manifest.blobs, [media]:{ext:'png', mime:'image/png', size:bytes.length}}}})
  return {packId, kind:'backgrounds', assetId:id}
}
