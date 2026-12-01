import {usesOfficialFish, activeSourceId} from './shared/voice-schema.js'

export function sourceProvider(voice, binding) {
  const sourceId = activeSourceId(voice, binding)
  return sourceId === null ? null : voice.sources[sourceId].provider
}
// A portable official Fish voice (no serviceId) speaks through the service the settings name for it (`portable`; settings.js
// portableFishId, which the page's catalog marks too); other services of the kind take no part, whatever their address.
export function chooseService(source, services) {
  const compatible = services.filter(s => s.kind === source.provider)
  if (usesOfficialFish(source)) return compatible.find(s => s.portable)
  return source.serviceId ? compatible.find(s => s.id === source.serviceId) : compatible.length === 1 ? compatible[0] : undefined
}
// every 配音来源 can be chosen before it is set up. The chosen source then
// reports what it still lacks and stays silent; nothing falls back to another source. VOICE_UNSET: no voice picked yet
// (the figure's own setting to finish), never SERVICE_REQUIRED (the 语音后端's).
export function sourceUnsetIssue(source) {
  const missing = source.kind === 'reference-list' ? !source.references.length && 'MISSING_REFERENCE'
    : source.kind === 'voice-id' ? source.voiceId === undefined && 'VOICE_UNSET'
    : source.voiceName === undefined && 'VOICE_UNSET'
  return missing ? {effective:null,issues:[{code:missing}]} : null
}
// Trusted, already validated pack data. This projection never mutates the binding.
export function resolveVoiceSpec({voice, binding, mood = 'default', emotions = [], defaults = {}}) {
  const sourceId = activeSourceId(voice, binding)
  if (sourceId === null) return {effective:null,issues:[]}
  const source = voice.sources[sourceId]
  const unset = sourceUnsetIssue(source)
  if (unset) return unset
  const selectedEmotion=voice.emotions?.[emotions.find(row=>row.id===mood)?.voiceEmotion];
  const variantId = binding.emotionVariants?.[mood] ?? binding.variant ?? 'normal'
  const params = {...defaults,...voice.variants?.normal?.tuning?.[sourceId],...voice.variants?.[variantId]?.tuning?.[sourceId],...selectedEmotion?.tuning?.[sourceId]}
  const references = source.kind === 'reference-list' ? source.references : undefined
  const kind = references ? 'reference' : source.provider
  if (source.kind === 'voice-id') params.referenceId = source.voiceId
  if (source.kind === 'preset') params[source.provider === 'azure' ? 'voiceName' : source.provider === 'volcengine' ? 'speaker' : 'voice'] = source.voiceName
  // the figure's model choice (any source kind); absent = the service's default model.
  if (source.model) params.model = source.model
  // Emotion variants have already selected a single style/instruction. The adapter must not apply legacy maps again.
  const voiceData = {schemaVersion:1,id:'voice',enabled:true,label:voice.name,kind,languages:[binding.language || voice.language],params,
    ...(references ? {references:references.map(r => ({sha256:r.media,transcript:r.text,language:r.language}))} : {})}
  return {effective:{sourceId,provider:source.provider,variantId,language:voiceData.languages[0],voice:voiceData},issues:[]}
}
export function describeVoiceCapabilities(service) {
  return service ? {id:service.id,provider:service.kind,revision:service.revision,...structuredClone(service.capabilities)} : null
}
