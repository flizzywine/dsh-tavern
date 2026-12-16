// One-time move of the Fish / MiniMax model from 配音后端 to the figure (配音后端 keeps only the connection; each figure's
// source picks its own `model`). When the saved TTS settings still give such a service a model (tts.legacyServiceModels),
// every source of that kind that speaks through that service — by the same choice synthesis makes (tts.chooseService) —
// and has no model of its own takes it; then the model leaves the service (tts.dropLegacyServiceModels). Every figure keeps
// the voice and model it spoke with, and once the field is gone this does nothing. Runs when the asset library and TTS are both up.
export async function migrateServiceSourceModels({library, tts}) {
  const legacy = tts.legacyServiceModels?.() || []
  if (!legacy.length) return null
  const models = new Map(legacy.map(row => [row.serviceId, row])), services = await tts.listServices()
  let packs = 0, sources = 0
  for (const pack of await library.listPacks()) {
    const voices = pack.manifest?.voiceLibrary?.voices
    if (!voices) continue
    const voiceLibrary = structuredClone(pack.manifest.voiceLibrary)
    let changed = 0
    for (const voice of Object.values(voiceLibrary.voices)) for (const source of Object.values(voice.sources || {})) {
      if (source.model) continue
      const row = models.get(tts.chooseService(source, services)?.id)
      if (row?.kind === source.provider) { source.model = row.model; changed++ }
    }
    if (!changed) continue
    await library.patchPack({packId:pack.manifest.id, expectedRevision:pack.revision, patch:{voiceLibrary}})
    packs++; sources += changed
  }
  const {dropped} = await tts.dropLegacyServiceModels()
  return {packs, sources, services:dropped}
}

// One-time move of 方舟 Agent Plan from a 自定义协议 preset to 火山引擎's own 接入方式. Each figure source that speaks through
// such a service (tts.agentPlanServices; the same choice synthesis makes, tts.chooseService) becomes a volcengine source of
// the same speaker and service id: no model (volcengine has none), its tuning in volcengine's terms (tts.agentPlanParams).
// Then the services themselves move (tts.moveAgentPlanServices; same id, label and stored key). Sources first: an interrupted
// run finds the services still to move and finishes; a source already moved is not touched again.
export async function migrateAgentPlanSources({library, tts}) {
  const moving = new Set((tts.agentPlanServices?.() || []).map(row => row.serviceId))
  if (!moving.size) return null
  const services = await tts.listServices()
  let packs = 0, sources = 0
  for (const pack of await library.listPacks()) {
    const voices = pack.manifest?.voiceLibrary?.voices
    if (!voices) continue
    const voiceLibrary = structuredClone(pack.manifest.voiceLibrary)
    let changed = 0
    for (const voice of Object.values(voiceLibrary.voices)) for (const [sourceId, source] of Object.entries(voice.sources || {})) {
      if (source.provider !== 'openai-compatible' || !moving.has(tts.chooseService(source, services)?.id)) continue
      source.provider = 'volcengine'; delete source.model
      for (const holder of [...Object.values(voice.variants || {}), ...Object.values(voice.emotions || {})]) {
        if (holder?.tuning?.[sourceId]) holder.tuning[sourceId] = tts.agentPlanParams(holder.tuning[sourceId])
      }
      changed++
    }
    if (!changed) continue
    await library.patchPack({packId:pack.manifest.id, expectedRevision:pack.revision, patch:{voiceLibrary}})
    packs++; sources += changed
  }
  const {moved} = await tts.moveAgentPlanServices()
  return {packs, sources, services:moved}
}