import { join } from 'node:path'
import { credentialRef } from './providers/params.js'
import { createMusicGeneration } from './music.js'
import { installSettingsSection, settingsSectionProvider } from './shared/native-settings.js'
export { Config } from './settings-config.js'
import { createModelEndpoints } from './model-endpoints.js'
import { createReadingPresetStore } from './reading-presets.js'
import { createTts } from './service.js'
import { createCache } from './cache.js'
import { createSampleCache } from './sample-cache.js'
import { Settings, validateSettings, createServiceSettings, readingOf, patchReading, agentPlanParams } from './settings.js'
import { registerRoutes, registerEnabledRoute } from './routes.js'
import { fail, hash, id, canonical } from './core.js'
export const name = 'dsh-tavern-tts'
export function apply(ctx, config = {}) {
  const settingsReady = Promise.resolve(true)
  let ready = true
  const entry = Settings(config.settings || {})
  let source = () => entry, generation = 0
  // named reading presets, one active; synthesis reads the active one.
  const readings = createReadingPresetStore({file:config.dataDir ? join(config.dataDir,'readings.json') : undefined})
  const cacheLimits = value => ({maxBytes:value.cacheMaxGB * 1024 ** 3, maxAgeDays:value.cacheMaxAgeDays})
  const cache = createCache({dataDir:config.dataDir,...cacheLimits(entry),onBoot:row => ctx.logger.info('TAVERN_BOOT %s',JSON.stringify(row))})
  const tts = createTts({ profileId:config.profileId, dataDir:config.dataDir,
    cache, reading:() => readingOf(source()), globalReadings:() => readings.activeEntries(),
    // One line per spoken line in the host log (stdout, like [dsh-tavern.phone-directory]; ctx.logger info is not kept
    // there): where its wait went, step by step (ms from the request to each step; see service.js synthesize).
    onTiming:row => console.info('[dsh-tts.timing]',JSON.stringify(row)) })
  // 'readingChanged' fires once per real change, whether written through setReading or edited in the settings document.
  let lastReading = canonical(readingOf(source()))
  function syncReading() {
    const next = canonical(readingOf(source()))
    if (next !== lastReading) { lastReading = next; tts.readingChanged() }
  }
  const samples = config.dataDir ? createSampleCache({dataDir:config.dataDir}) : undefined
  // Pilot files and its cumulative budget follow the host's stable plugin data directory.
  const modelEndpoints = createModelEndpoints({ credentials: () => ctx.get('credentials'), settings: () => ctx.get('settings'), llm: () => ctx.get('llm') })
  const services = createServiceSettings({ tts, samples, localModels:url => ctx.get('localSpeechModels')?.list(url), pilotBudgetRoot:config.dataDir, get:() => source(), changed:() => tts.servicesChanged(), credentials:() => ctx.get('credentials'), warn:message => ctx.logger.warn(message),
    replace: async value => { const settings = settingsSectionProvider(ctx, 'tts'); if (!settings) fail('SETTINGS_UNAVAILABLE'); await settings.replace('tts',validateSettings(value),settings.describe().find(row => row.ns === 'tts')?.revision) },
  })
  // 音乐生成 (music.js): the saved music services, their keys from the host's credentials.
  ctx.provide('musicGeneration', createMusicGeneration({providers:() => source().providers,
    key:async p => (await ctx.get('credentials')?.resolve(credentialRef(p.id, 'key')))?.value}))
  // The one write of tts.reading (the 配音 page through ttsControl, the stage's one-time migration on the host).
  tts.setReading = async patch => {
    const next = patchReading(source().reading, patch)
    const settings = settingsSectionProvider(ctx, 'tts'); if (!settings) fail('SETTINGS_UNAVAILABLE')
    await settings.replace('tts',validateSettings({...source(),reading:next}),settings.describe().find(row => row.ns === 'tts')?.revision); syncReading()
    return readingOf(source())
  }
  Object.assign(tts, { listVoiceServices:services.voiceServices, warmCastVoices:services.warmCastVoices, searchCastVoices:services.searchCastVoices, listRecommendedFishVoices:services.listRecommendedFishVoices, saveService:services.save, deleteService:services.delete, testService:services.test, importVoicePresets:services.importVoicePresets,
    legacyServiceModels:services.legacyServiceModels, dropLegacyServiceModels:services.dropLegacyServiceModels,
    agentPlanServices:services.agentPlanServices, moveAgentPlanServices:services.moveAgentPlanServices, agentPlanParams })
  // Status is stale-while-revalidate: concurrent panels share one bounded probe per provider.
  const statuses = new Map()
  tts.subscribe(event => {
    if (event.serviceId) { statuses.get(event.serviceId)?.abort?.abort(); statuses.delete(event.serviceId) }
    if (event.type === 'disposed') { for (const entry of statuses.values()) entry.abort?.abort(); statuses.clear() }
    if (event.type === 'synthesisFailed') ctx.logger.warn(`[tts synthesis] ${event.code}`)
  })
  function runningStatus(list) {
    return list.map(s => {
      let entry = statuses.get(s.id)
      if (!entry) { entry = {status:{state:'checking'},until:0,pending:false}; statuses.set(s.id,entry) }
      if (!entry.pending && entry.until <= Date.now()) {
        entry.pending = true
        const abort = new AbortController(); entry.abort = abort
        let timer
        const timeout = new Promise((_,reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error('TIMEOUT')) },4000); timer.unref?.() })
        void Promise.race([tts.health({serviceId:s.id,signal:abort.signal}).then(r => r[0] || {}),timeout]).then(h => {
          const voices = Array.isArray(h.voices) ? h.voices : undefined
          entry.status = {state:typeof h.state === 'string' ? h.state.slice(0,40) : 'ready', ...(h.sleeping ? {sleeping:true} : {}), ...(voices ? {voiceCount:voices.filter(v => v?.state === 'ready').length,voiceTotal:voices.length} : {}),
            ...(/^[A-Z_]+$/.test(h.error || '') ? {error:h.error} : {})}
        },() => { entry.status = {state:'offline'} }).finally(() => { clearTimeout(timer); entry.pending = false; entry.until = Date.now() + 10000 })
      }
      return {...s,status:entry.status}
    })
  }
  async function providerVoices({serviceId} = {}) {
    if (source().providers.some(p => p.id === serviceId)) return services.voices({id:serviceId})
    const items = await tts.listProviderCatalog({serviceId:id(serviceId)})
    return {status:'ok', source:'live', models:[], voices:items.filter(v => !v.preset).map(v => ({id:v.id, label:v.label || v.id, languages:v.languages || [], engine:v.engine, revision:v.revision, state:v.state,
      ...(v.modelSetId ? {modelSetId:v.modelSetId} : {}), ...(v.modelVersion ? {modelVersion:v.modelVersion} : {}), ...(v.params ? {params:v.params} : {})}))}
  }
  const enabledListeners = new Set()
  let unprovide, removing = Promise.resolve(), disposed = false
  // Activity belongs to the plugin, not the optional synthesis service. Disabled
  // still reports in-flight provider work and the last successful synthesis.
  ctx.provide('ttsActivity', Object.freeze({read() {
    if (disposed || !ready) fail('PLUGIN_UNAVAILABLE')
    return {enabled:source().enabled, ...tts.activity()}
  }}))
  async function syncEnabled() {
    const enabled = ready && source().enabled
    tts.setEnabled(enabled)
    if (!enabled && unprovide) {
      const stop = unprovide; unprovide = undefined; removing = stop()
    }
    for (const fn of enabledListeners) fn(enabled)
    await removing
    if (!disposed && enabled && !unprovide) unprovide = ctx.provide('tts',tts)
  }
  async function changed() {
    const mine = ++generation, value = source(); validateSettings(value)
    await syncEnabled(); services.sync(); syncReading()
    await cache.configure(cacheLimits(value), {lazy:true})
  }
  // the separate 字母词 list (settings
  // tts.pronunciationDictionary) is gone — one 发音字典. Rows a user added there move once into the active reading preset
  // (language inferred like any new entry); an empty row has no reading to move. Then the key is dropped.
  let migrating = null
  async function migratePronunciations(settings) {
    await null // after installSection returns
    if (!Object.hasOwn(source(),'pronunciationDictionary')) return
    const rows = Array.isArray(source().pronunciationDictionary) ? source().pronunciationDictionary : []
    for (const row of rows) {
      const forms = typeof row?.term === 'string' ? row.term.trim() : '', reading = typeof row?.spoken === 'string' ? row.spoken.trim() : ''
      if (!forms || !reading) continue
      const preset = await readings.get({})
      try { await readings.edit({id:preset.id, expectedRevision:preset.revision, op:'add', entry:{forms, reading}}) }
      catch (error) { ctx.logger.warn('[tts] 字母词「' + forms + '」没有并入发音字典：' + (error.code || error.message)) }
    }
    const { pronunciationDictionary, ...rest } = source()
    await settings.replace('tts',validateSettings(rest),settings.describe().find(row => row.ns === 'tts')?.revision)
  }
  ctx.inject(['settings'], child => {
    const settings = settingsSectionProvider(ctx, 'tts')
    installSettingsSection(ctx,child.get('settings'),'tts',Settings,entry,{
      setSource:fn => { source = fn; void settingsReady.then(ok => { if (ok) migrating ??= migratePronunciations(settings).then(() => services.upgradeHttpServices()).catch(error => ctx.logger.warn(error)) }) },
      onChange:() => { void changed().catch(error => ctx.logger.warn(error)) }, validate:validateSettings,
    })
  })
  services.sync()
  void syncEnabled()
  void settingsReady.then(async ok => { ready = ok; if (ok) await changed() }).catch(error => ctx.logger.warn(error))
  const enabledState = Object.freeze({ get:() => ready && source().enabled, subscribe(fn) { enabledListeners.add(fn); return () => enabledListeners.delete(fn) } })
  registerEnabledRoute(ctx, enabledState)
  ctx.provide('ttsEnabledState', enabledState)
  const control=async (method,args = {}) => {
    switch (method) {
      case 'getEnabled': return {enabled:ready && source().enabled}
      case 'setEnabled': {
        if (typeof args.enabled !== 'boolean') fail('INVALID_INPUT')
        const settings = settingsSectionProvider(ctx, 'tts'); if (!settings) fail('SETTINGS_UNAVAILABLE')
        await settings.replace('tts',validateSettings({...source(),enabled:args.enabled}),settings.describe().find(row => row.ns === 'tts')?.revision); await syncEnabled()
        return {enabled:source().enabled}
      }
      case 'reading': return readingOf(source())
      case 'setReading': return tts.setReading(args)
      case 'capabilities': return tts.capabilities()
      case 'settings': return { ...source(), providers:await services.list() }
      case 'services': return { configured:await services.list(), running:runningStatus(await tts.listServices()) }
      case 'voiceServices': return services.voiceServices()
      case 'providerKinds': return services.kinds()
      case 'listRecommendedFishVoices': return services.listRecommendedFishVoices(args)
      case 'validateFishVoice': return services.validateFishVoice(args)
      case 'searchFishVoices': return services.searchFishVoices(args)
      case 'searchPresetVoices': return services.searchPresetVoices(args)
      case 'fishSample': return services.fishSample(args)
      case 'voicePilot': return services.voicePilot(args)
      case 'voiceSynth': return services.voiceSynth(args)
      case 'voiceSynthExport': return services.voiceSynthExport(args)
      case 'credentialNames': return services.credentialNames()
      case 'voiceModelStatus': return services.voiceModelStatus(args)
      case 'validateVoiceModel': return services.validateVoiceModel(args)
      case 'listOnlinePresetVoices': return services.listOnlinePresetVoices(args)
      case 'probeService': return services.probe(args)
      case 'providerVoices': return providerVoices(args)
      // discovery controls share the same unbilled, provider-owned listing.
      case 'listModels': { const result = await providerVoices(args); return {...result,voices:undefined} }
      case 'listVoices': { const result = await providerVoices(args); return {...result,models:undefined} }
      case 'saveService': return services.save(args)
      case 'deleteService': return services.delete(args)
      case 'useEndpoint': return services.useEndpoint(args)
      case 'addEndpoint': return services.addEndpoint(args)
      case 'renameEndpoint': return services.renameEndpoint(args)
      case 'forgetEndpoint': return services.forgetEndpoint(args)
      case 'clearEndpoints': return services.clearEndpoints(args)
      // 设置 › 模型's 最近用过的网址 (model-endpoints.js): list · use · forget · clear
      case 'modelEndpoints': if (!['list','use','forget','clear'].includes(args.op)) fail('INVALID_INPUT'); return modelEndpoints[args.op](args)
      // how many figures speak with a service (the registered usage sources); asked before deleting one in use.
      case 'serviceUsage': return {count:(await tts.inspectUsage(id(args.id))).reduce((n,u) => n + u.count,0)}
      case 'testService': return services.test(args)
      case 'voicePresets': return services.listVoicePresets().map(preset => ({preset,revision:hash(preset)}))
      case 'saveVoicePreset': return services.saveVoicePreset(args)
      case 'deleteVoicePreset': return services.deleteVoicePreset(args)
      case 'importVoicePresets': return services.importVoicePresets(args)
      case 'voices': return tts.listServiceVoices()
      case 'catalog': return tts.listProviderCatalog(args)
      case 'health': return tts.health(args)
      case 'cache': return tts.cacheSnapshot()
      case 'clearCache': return tts.clearCache(args)
      case 'deleteCacheEntry': return tts.deleteCacheEntry(args)
      case 'saveCacheSettings': {
        const value = validateSettings({...source(),cacheMaxGB:args.cacheMaxGB,cacheMaxAgeDays:args.cacheMaxAgeDays})
        const settings = settingsSectionProvider(ctx, 'tts'); if (!settings) fail('SETTINGS_UNAVAILABLE')
        await settings.replace('tts',value,settings.describe().find(row => row.ns === 'tts')?.revision)
        await cache.configure(cacheLimits(source())); return tts.cacheStats()
      }
      case 'readingPresets': return readings.list()
      case 'readingPreset': return readings.get(args)
      case 'editReading': return readings.edit(args)
      case 'mergeReadings': return readings.merge(args)
      case 'createReadingPreset': return readings.create(args)
      case 'renameReadingPreset': return readings.rename(args)
      case 'deleteReadingPreset': return readings.remove(args)
      case 'setActiveReadingPreset': return readings.setActive(args)
      case 'exportReadingPreset': return readings.exportPreset(args)
      case 'importReadingPreset': return readings.importPreset(args)

      default: fail('UNKNOWN_METHOD')
    }
  }
  ctx.provide('ttsControl',Object.freeze({call:control}))
  const root = '/api/dsh-tts/v1'
  // The browser address of an audio ticket; the HTTP root is the plugin's alone.
  tts.audioUrl = ticket => root + '/audio?ticket=' + encodeURIComponent(ticket)
  registerRoutes(ctx,root,control, ticket => tts.redeemAudioTicket(ticket), tts.jobs, samples)
  ctx.effect(() => async () => { disposed = true; generation++; enabledListeners.clear(); services.dispose(); await tts.dispose() })
}
