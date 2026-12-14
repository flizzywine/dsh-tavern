import {createHash} from 'node:crypto'
import {automaticMusicPrompt, chooseAutomaticMusic, reserveMusicAttempt, automaticMusicOrigin as provenance} from './domain/auto-music.js'

const digest = value => createHash('sha256').update(value).digest('hex')
// The pack blob a generated track is stored as, by the type the music service delivered it in.
const AUDIO_TYPES = Object.freeze({'audio/mpeg':'mp3', 'audio/mp3':'mp3', 'audio/ogg':'ogg', 'audio/wav':'wav', 'audio/x-wav':'wav', 'audio/flac':'flac', 'audio/mp4':'m4a'})
const PACK_MIME = Object.freeze({mp3:'audio/mpeg', ogg:'audio/ogg', wav:'audio/wav', flac:'audio/flac', m4a:'audio/mp4'})

// generation() → the 'musicGeneration' service (dsh-tavern-tts music.js): generate({prompt, signal}) → {bytes, mimeType, model} | null.

export function createAutomaticMusic({library, generation, store, warn, clock = Date.now}) {
  const inFlight = new Map(), receiptPath = 'auto-music/installed.json'
  async function prepare(input, prompt, key, selection) {
    const service = library(), generator = generation()
    if (!service || !generator || input.signal?.aborted) return {...selection, generate:false}
    const target = await service.cardAutomaticPack({path:input.cardPath, create:false})
    const pack = target && await service.getPackSnapshot({packId:target.packId})
    const existing = pack?.manifest.assets.find(asset => asset.kind === 'music' && asset.extensions?.[provenance]?.prompt === prompt)
    if (existing) return {reuse:{packId:target.packId, kind:'music', assetId:existing.id}}
    // Keep the receipt after removal from the editable pack.
    if ((await store.readJson(receiptPath))?.[key]) return {...selection, generate:false, duplicate:true}
    let reserved = false
    await store.updateJson('auto-music/attempts.json', attempts => {
      const next = reserveMusicAttempt(attempts, input.cardPath, clock())
      reserved = next !== null
      return next ?? undefined
    })
    if (!reserved) return {...selection, generate:false, limited:true}
    const completion = (async () => {
      const audio = await generator.generate({prompt, signal:input.signal})
      if (!audio || input.signal?.aborted) return null
      const ref = await installAutomaticMusic(service, {...input, prompt, audio})
      if (ref) await store.updateJson(receiptPath, records => ({...records, [key]:ref}))
      return ref
    })().catch(error => {
      warn?.(error.message)
      return null
    })
    return {...selection, completion}
  }
  return async input => {
    const selection = chooseAutomaticMusic(input)
    if (!selection.generate) return selection
    const prompt = automaticMusicPrompt(input), key = digest(JSON.stringify([input.cardPath, prompt]))
    const active = inFlight.get(input.cardPath)
    if (active) return active.key === key ? active.pending : {...selection, generate:false, busy:true}
    // The card is free again by the time a caller sees the request settle: a caller that awaits the completion (or a result
    // without one) can ask for the next track at once.
    const release = () => inFlight.delete(input.cardPath)
    const pending = prepare(input, prompt, key, selection).then(result => {
      if (!result.completion) {
        release()
        return result
      }
      return {...result, completion:result.completion.finally(release)}
    }, error => {
      release()
      throw error
    })
    inFlight.set(input.cardPath, {key, pending})
    return pending
  }
}

export async function installAutomaticMusic(library, {cardPath, name, mood, keywords, directorNote, prompt, audio}) {
  const target = await library.cardAutomaticPack({path:cardPath, create:true})
  if (!target) return null
  const {packId} = target
  const pack = await library.getPackSnapshot({packId})
  const manifest = pack.manifest
  const existing = manifest.assets.find(asset => asset.kind === 'music' && asset.extensions?.[provenance]?.prompt === prompt)
  if (existing) return {packId, kind:'music', assetId:existing.id}

  const ext = AUDIO_TYPES[String(audio.mimeType).split(';')[0].trim().toLowerCase()]
  if (!ext) throw new Error(`Automatic music arrived as an unsupported audio type: ${audio.mimeType}`)
  const media = digest(audio.bytes), id = 'ai-' + digest(prompt).slice(0, 24)
  const content = {media, ...(audio.loopStart === undefined ? {} : {loopStart:audio.loopStart, loopEnd:audio.loopEnd})}
  const asset = {kind:'music', id, name, enabled:true, recall:{mode:'keyword', keywords}, directorNote,
    variants:{default:'main', entries:[{id:'main', name, content}]},
    extensions:{[provenance]:{generated:true, ...(audio.model ? {model:audio.model} : {}), mood, prompt}}}
  await library.patchPack({packId, expectedRevision:pack.revision,
    fileUpdates:new Map([[`media/${media}.${ext}`, audio.bytes]]),
    patch:{assets:[...manifest.assets, asset], blobs:{...manifest.blobs, [media]:{ext, mime:PACK_MIME[ext], size:audio.bytes.length}}}})
  const readBack = await library.getPackSnapshot({packId})
  if (!readBack.manifest.assets.some(row => row.kind === 'music' && row.id === id && row.variants.entries[0].content.media === media)) {
    throw new Error('Automatic music installation could not be read back')
  }
  return {packId, kind:'music', assetId:id}
}
