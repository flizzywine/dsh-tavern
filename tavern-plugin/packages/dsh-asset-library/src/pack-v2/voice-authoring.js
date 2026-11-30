import {randomUUID} from 'node:crypto'
import {mkdir,open,rename} from 'node:fs/promises'
import path from 'node:path'
import {checkedPath} from './storage.js'
import replacement from '../shared/replace-file.cjs'
import {check,validateUuid,validateShortId} from '../asset-packs/common.js'
import {validateVoiceBinding,voiceReferences} from '../shared/voice-schema.js'
import {jsonBytes,readDocument} from './validation.js'

// A changed voice cannot retain pointers into a different voice's options.
export function retainVoiceEmotionPointers(figure,manifest) {
  const options=manifest.voiceLibrary?.voices[figure.voice?.voice]?.emotions || {};
  for(const row of figure.emotions || [])if(row.voiceEmotion && !Object.hasOwn(options,row.voiceEmotion))delete row.voiceEmotion;
}

// Removing voices from a pack's library also removes the reference audio only they used (nothing else in the pack — an
// asset or another voice — refers to it). The one cleanup for a voice delete and for an automatic write's undo.
export function dropVoices(manifest, files, voiceIds) {
  const library = manifest.voiceLibrary, media = new Set()
  for (const id of voiceIds) {
    for (const ref of voiceReferences(library.voices[id])) media.add(ref.media)
    delete library.voices[id]
  }
  const used = new Set()
  const visit = value => {
    if (typeof value === 'string' && media.has(value)) used.add(value)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(manifest.assets); visit(library)
  for (const hash of media) if (!used.has(hash) && manifest.blobs[hash]) {
    files.delete(`media/${hash}.${manifest.blobs[hash].ext}`)
    delete manifest.blobs[hash]
  }
}

// The pack owner's root gate serializes template index CAS with pack publication.
// Blobs are immutable; publish the index last. Deleting a template never deletes pack data.
export function createVoiceAuthoring({assetRoot,storage,run,load,edit,cas,limits}) {
  const root = path.join(assetRoot,'voice-templates')
  async function write(relative,bytes) {
    const target = await checkedPath(root,relative), temp = await checkedPath(root,relative + '.' + randomUUID() + '.tmp')
    await mkdir(path.dirname(target),{recursive:true})
    const file = await open(temp,'wx')
    try { await file.writeFile(bytes); await file.sync() } finally { await file.close() }
    await replacement.replaceFile(temp,target,{rename})
  }
  async function index() { const bytes = await storage.read('voice-templates/index.json'); return bytes ? readDocument(bytes) : {version:1,templates:{}} }
  async function publish(value) {
    const bytes = jsonBytes(value)
    check(bytes.length <= limits.entrySize,'$.templates','Template index budget exceeded','LIMIT_EXCEEDED')
    await write('index.json',bytes)
  }
  const publicTemplate = item => { const {blobs,...result} = item; return structuredClone(result) }
  function templateCas(item,revision) { check((item?.revision ?? null) === revision,'$.expectedRevision','Template revision changed','REVISION_CONFLICT') }
  function variantEdit(input,remove) {
    validateShortId(input.voiceId,'$.voiceId'); validateShortId(input.variantId,'$.variantId')
    return edit(input,async (manifest,files) => {
      const voice = manifest.voiceLibrary?.voices[input.voiceId]
      check(voice,'$.voiceId','Voice missing','VOICE_NOT_FOUND')
      const users = [...files].filter(([p]) => p.startsWith('figures/')).map(([,b]) => readDocument(b)).filter(f => f.voice?.voice === input.voiceId)
      check(!users.some(f => f.id !== input.figureId) || input.confirmShared === true,'$.confirmShared','Confirm shared voice users','SHARED_VOICE_CONFIRMATION_REQUIRED')
      if (remove) {
        check(Object.hasOwn(voice.variants || {},input.variantId),'$.variantId','Variant missing','VOICE_NOT_FOUND')
        check(!users.some(f => f.voice.variant === input.variantId || Object.values(f.voice.emotionVariants || {}).includes(input.variantId)),'$.variantId','Variant is in use','VOICE_VARIANT_IN_USE')
        delete voice.variants[input.variantId]
      } else (voice.variants ||= {})[input.variantId] = structuredClone(input.variant)
      return {affectedFigures:users.map(f => ({id:f.id,name:f.name}))}
    })
  }
  // A stored voice (a template, a legacy reading voice, or another pack's voice) becomes a new voice of the pack, assigned
  // to the figure with its binding; its reference clips are copied into the pack. `item(index)` → {voiceSpec, binding,
  // blobs: {hash: descriptor}, read(relative)} (the bytes of 'media/<hash>.<ext>' where the voice is kept).
  // ownName: the copy is named after the figure it now belongs to (a reading voice kept the name of the voice it was copied from).
  function assignStored(input, item, missing, ownName = false) {
    return edit(input,async (manifest,files) => {
      const stored = await item(await index())
      check(stored,missing[0],missing[1],'VOICE_NOT_FOUND')
      check(manifest.figures.includes(input.figureId),'$.figureId','Figure missing','ASSET_UNAVAILABLE')
      const voiceId = 'v-' + randomUUID(), voiceSpec = structuredClone(stored.voiceSpec)
      for (const hash of new Set(voiceReferences(voiceSpec).map(r => r.media))) {
        const descriptor = stored.blobs[hash]
        check(descriptor,'$.media','Missing reference','MISSING_REFERENCE')
        const relative = 'media/' + hash + '.' + descriptor.ext
        if (manifest.blobs[hash]) check(manifest.blobs[hash].ext === descriptor.ext && manifest.blobs[hash].size === descriptor.size,'$.media','Blob conflict','INVALID_INPUT')
        // Reuse installed bytes; new copies receive their write-time identity in sealPack.
        if (!files.has(relative)) {
          const bytes = await (stored.read ? stored.read(relative) : storage.read('voice-templates/' + relative))
          check(bytes,'$.media','Missing reference','MISSING_REFERENCE')
          files.set(relative,bytes)
        }
        manifest.blobs[hash] = structuredClone(descriptor)
      }
      ;(manifest.voiceLibrary ||= {version:1,voices:{}}).voices[voiceId] = voiceSpec
      const name = 'figures/' + input.figureId + '.json', figure = readDocument(files.get(name))
      if (ownName) voiceSpec.name = figure.name
      figure.voice = {...structuredClone(stored.binding),voice:voiceId}; retainVoiceEmotionPointers(figure,manifest); files.set(name,jsonBytes(figure))
      return {voiceId}
    })
  }
  return {
    // One-time (dsh-tavern-stage reading-voice-migration.js): 通用声音 / 旁白's voices kept here before they became pointers
    // at figures (tts.reading general / narrator .figure). Listed, each own voice assigned to a figure, then dropped.
    legacyReadingVoices() { return run([],async () => Object.values((await index()).readings || {}).map(item => structuredClone(item.link ? {id:item.id,link:item.link} : {id:item.id,voiceSpec:item.voiceSpec,binding:item.binding}))) },
    assignLegacyReadingVoice(input) { return assignStored(input,data => data.readings?.[input.readingId]?.voiceSpec && data.readings[input.readingId],['$.readingId','Reading voice missing'],true) },
    dropLegacyReadingVoices() {
      return run([],async () => {
        const data = await index(), dropped = Object.keys(data.readings || {}).length
        if (!data.readings && !data.readingMedia) return {dropped:0}
        delete data.readings; delete data.readingMedia; await publish(data); return {dropped}
      })
    },
    savePackVoiceVariant:input => variantEdit(input,false),
    deletePackVoiceVariant:input => variantEdit(input,true),
    listVoiceTemplates() { return run([],async () => ({templates:Object.values((await index()).templates).map(publicTemplate)})) },
    // Host-only: a template can authorize only the reference clips copied with it.
    readVoiceTemplateMedia({templateId, expectedRevision, hash}) {
      return run([],async () => {
        const item = (await index()).templates[templateId]
        check(item,'$.templateId','Template missing','VOICE_NOT_FOUND'); templateCas(item,expectedRevision)
        const descriptor = item.blobs[hash]
        check(descriptor,'$.hash','Missing reference','MISSING_REFERENCE')
        const bytes = await storage.read('voice-templates/media/' + hash + '.' + descriptor.ext)
        check(bytes,'$.hash','Missing reference','MISSING_REFERENCE')
        return {bytes,descriptor:structuredClone(descriptor)}
      })
    },
    saveVoiceTemplate(input) {
      const templateId = input.templateId ?? randomUUID(); validateUuid(templateId); validateUuid(input.packId); validateShortId(input.voiceId,'$.voiceId')
      return run([input.packId],async () => {
        const data = await index(); templateCas(data.templates[templateId],input.expectedRevision)
        const pack = await load(input.packId); cas(pack,input.packRevision)
        const voice = pack?.manifest.voiceLibrary?.voices[input.voiceId]
        check(voice,'$.voiceId','Voice missing','VOICE_NOT_FOUND')
        const voiceSpec = structuredClone(voice), binding = structuredClone(input.binding ?? {voice:input.voiceId})
        check(binding.voice === input.voiceId,'$.binding.voice')
        validateVoiceBinding(binding,pack.manifest.voiceLibrary)
        const blobs = {}; let total = 0
        for (const hash of new Set(voiceReferences(voiceSpec).map(r => r.media))) {
          const descriptor = pack.manifest.blobs[hash], bytes = descriptor && pack.files.get('media/' + hash + '.' + descriptor.ext)
          check(bytes,'$.media','Missing reference','MISSING_REFERENCE')
          total += bytes.length; check(total <= limits.totalSize,'$.media','Template budget exceeded','LIMIT_EXCEEDED')
          const relative = 'media/' + hash + '.' + descriptor.ext
          // Installed blobs were verified at ingress; immutable template copies share that identity.
          if (!await storage.exists('voice-templates/' + relative)) await write(relative,bytes)
          blobs[hash] = structuredClone(descriptor)
        }
        const item = {templateId,revision:randomUUID(),name:voiceSpec.name,voiceSpec,binding,blobs}
        data.templates[templateId] = item; await publish(data)
        return publicTemplate(item)
      })
    },
    deleteVoiceTemplate(input) {
      validateUuid(input.templateId)
      return run([],async () => {
        const data = await index(), item = data.templates[input.templateId]
        check(item,'$.templateId','Template missing','VOICE_NOT_FOUND'); templateCas(item,input.expectedRevision)
        delete data.templates[input.templateId]; await publish(data); return {deleted:true}
      })
    },
    assignVoiceTemplate(input) {
      validateUuid(input.templateId)
      return assignStored(input,data => { const item = data.templates[input.templateId]; if (item) templateCas(item,input.templateRevision); return item },['$.templateId','Template missing'])
    },
    // 声音 page › 已有声音 › 使用 on another pack's voice: a copy of it (reference audio included) becomes this pack's voice
    // for the figure. A pointer never crosses packs.
    assignPackVoiceCopy(input) {
      validateUuid(input.sourcePackId); validateShortId(input.voiceId,'$.voiceId')
      return assignStored(input,async () => {
        const source = await load(input.sourcePackId), voiceSpec = source?.manifest.voiceLibrary?.voices[input.voiceId]
        return voiceSpec && {voiceSpec,binding:{voice:input.voiceId},blobs:source.manifest.blobs,read:relative => source.files.get(relative)}
      },['$.voiceId','Voice missing'])
    },
    // ⋯ › 删除声音…: the voice leaves the pack, the figures that spoke with it go back to the 通用声音 (no voice), and the
    // reference audio only it used goes too. → {affectedFigures}
    deletePackVoice(input) {
      validateShortId(input.voiceId,'$.voiceId')
      return edit(input,async (manifest,files) => {
        check(manifest.voiceLibrary?.voices[input.voiceId],'$.voiceId','Voice missing','VOICE_NOT_FOUND')
        const affected = []
        for (const id of manifest.figures) {
          const name = 'figures/' + id + '.json', figure = readDocument(files.get(name))
          if (figure.voice?.voice !== input.voiceId) continue
          // a figure with 配音 off stays silent on the 通用声音 ({source:null}).
          if (figure.voice.source === null) figure.voice = {source:null}; else delete figure.voice
          retainVoiceEmotionPointers(figure,manifest); files.set(name,jsonBytes(figure)); affected.push({id,name:figure.name})
        }
        dropVoices(manifest,files,[input.voiceId])
        return {affectedFigures:affected}
      })
    },
  }
}
