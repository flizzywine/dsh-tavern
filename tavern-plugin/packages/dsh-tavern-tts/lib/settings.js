import {FISH_CLOUD_CONCURRENCY, FISH_CLOUD_URL, FISH_DEFAULT_MODEL, FISH_MODELS, fishModel, isFishCloud} from './providers/fish-models.js'
import z from '@deepseek-ai/schemastery'
import { providerConfig, providerKind, credentialRef, PROVIDER_ID, PROVIDER_KINDS } from './providers/params.js'
import { MUSIC_ADAPTERS, isMusicKind } from './music.js'
import { createOpenAICompatibleAdapter } from './providers/openai-compatible.js'
import { createFishDiscovery } from './providers/fish-discovery.js'
import {rankCastVoices} from './voice-search.js'
import recommendedFishVoices from './shared/fish-recommended.json' with {type:'json'}
import { createAzureAdapter, azureVoices } from './providers/azure.js'
import { createQwenAdapter, qwenModelInstructions, qwenVoices, QWEN_MODELS } from './providers/qwen.js'
import { createFishAudioAdapter } from './providers/fish-audio.js'
import { createRealtimeVoiceJournal } from './providers/fish-realtime.js'
import { join } from 'node:path'
import { createVoicePilot, maxAudioBytes } from './providers/fish-voice-design.js'
import { createVolcengineAdapter } from './providers/volcengine.js'
import { createMinimaxAdapter, MINIMAX_MODELS } from './providers/minimax.js'
import { hash, canonical, fail, failSaying, voicePreset, describeTtsError, describeTtsFailure, wav, durationMs } from './core.js'
import { boundedFetch } from './providers/fetch.js'
import { createModelValidation } from './model-validation.js'
import { endpointHistory } from './endpoint-history.js'

// 台词朗读: 通用声音 and 旁白 each point at one figure of the asset library ({packId, figureId}: they speak with that figure's
// voice; null = the browser's default voice) and 旁白配音's global switch (off by default). Schemastery drops null defaults, so
// readingOf fills them.
const Reading = z.object({ general: z.object({ figure: z.any() }), narrator: z.object({ enabled: z.boolean().default(false), figure: z.any() }) })
export const Settings = z.object({ enabled: z.boolean().default(true), providers: z.array(z.any()).default([]), voices: z.array(z.any()).default([]),
  reading: Reading,
  cacheMaxGB: z.number().min(0.1).max(100).default(1).description('\u7f13\u5b58\u4e0a\u9650\uff08GB\uff09'),
  cacheMaxAgeDays: z.natural().min(1).max(3650).default(30).description('\u7f13\u5b58\u4fdd\u7559\u5929\u6570'),
})
// The service kinds whose model is each figure's choice (its voice source's `model`) since 语音后端 keeps only the connection.
const MODEL_MOVED = ['fish-audio', 'minimax']
// A 自定义协议 service made from the old 方舟 Agent Plan preset and still aimed at it (moveAgentPlanServices). One edited
// to another address or path is the owner's own protocol now and stays.
const agentPlanPreset = p => p.kind === 'openai-compatible' && p.config.preset === 'volc-agent-plan' && p.config.url === 'https://openspeech.bytedance.com' && p.config.speechPath === '/api/v3/plan/tts/unidirectional'
// Its voice params as volcengine's: the voice is the speaker; the OpenAI speed multiplier (1 = normal) becomes the speech
// rate (0 = normal, 100 = twice as fast, -50 = half). Model and style instructions have no volcengine counterpart.
export function agentPlanParams(params = {}) {
  return {...(params.voice !== undefined ? {speaker:params.voice} : {}),
    ...(params.speed !== undefined ? {speechRate:Math.min(100, Math.max(-50, Math.round((Number(params.speed) - 1) * 100)))} : {})}
}
// The one place a service's default model is chosen: a figure's source that names no model speaks with it. The service's
// 默认模型 (config.defaultModel) while the service lists it, else the first listed (`models` lists the adapter's own
// fallback first: the Fish cloud's free model, a server's first, Qwen's and MiniMax's default). An empty list (a server not
// asked yet) takes the named default as is, or none (the adapter decides). Being part of a line's identity, it keeps lines
// cached under an explicitly named model reachable once the source follows the default instead.
// The one service that speaks a portable official Fish voice (a voice id with no serviceId): the first saved Fish service on the
// official endpoint, as the 语音后端 lists them. The voice services catalog marks it (`portable`) and the resolver uses it, so the page
// shows the service that synthesizes. Other services on the same address take no part.
export const portableFishId = providers => providers.find(p => p.kind === 'fish-audio' && isFishCloud(p.config))?.id
export function serviceDefaultModel(p, models) {
  const id = p.config?.defaultModel
  return id && (!models.length || models.some(m => m.id === id)) ? id : models[0]?.id
}
export function validateSettings(value) {
  if (typeof value.enabled !== 'boolean') fail('INVALID_INPUT')
  if (!Number.isFinite(value.cacheMaxGB) || value.cacheMaxGB < 0.1 || value.cacheMaxGB > 100 || !Number.isInteger(value.cacheMaxAgeDays) || value.cacheMaxAgeDays < 1 || value.cacheMaxAgeDays > 3650) fail('INVALID_INPUT')
  const seen = new Set()
  for (const p of value.providers) {
    if (!PROVIDER_ID.test(p.id) || seen.has(p.id)) fail('INVALID_INPUT')
    seen.add(p.id); providerKind(p.kind); providerConfig(p.kind, p.config)
    if (Object.keys(p).some(k => !['id','kind','label','config'].includes(k))) fail('INVALID_INPUT')
    const normalized = providerConfig(p.kind, p.config)
    // A Fish or MiniMax service saved before the model moved to the figure still carries config.model until the one-time
    // migration (legacyServiceModels → dropLegacyServiceModels) runs; the plugin must load that config to run it.
    const legacy = MODEL_MOVED.includes(p.kind) && typeof p.config?.model === 'string'
    const saved = legacy ? Object.fromEntries(Object.entries(p.config).filter(([key]) => key !== 'model')) : p.config
    // An OpenAI-compatible service saved before 自定义语音服务 ({url, speechPath, modelsPath, voicesPath}) reads as the
    // OpenAI preset until the one-time upgradeHttpServices writes it out in full.
    if (p.kind === 'openai-compatible' && p.config?.preset === undefined) continue
    if (canonical(normalized) !== canonical(saved)) fail('INVALID_INPUT')
  }
  const voices = value.voices || []
  if (!Array.isArray(voices) || voices.length > 256 || new Set(voices.map(v => voicePreset(v).id)).size !== voices.length) fail('INVALID_INPUT')
  // the dictionary lives in reading presets (readings.json), not settings.
  if (Object.hasOwn(value,'readings') || Object.hasOwn(value,'dictionaryPath')) fail('UNKNOWN_FIELD')
  return value
}
export function readingOf(settings) {
  const r = settings.reading || {}
  return { general: { figure: r.general?.figure ?? null }, narrator: { enabled: r.narrator?.enabled === true, figure: r.narrator?.figure ?? null } }
}
const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
// 通用声音 / 旁白's figure: null, or a figure of an installed pack (whether it exists is the speaker's to find out).
function figureRef(v) {
  if (v === null) return null
  const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)
  if (plainObject(v) && Object.keys(v).sort().join() === 'figureId,packId' && uuid(v.packId) && typeof v.figureId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v.figureId)) return {packId:v.packId, figureId:v.figureId}
  fail('INVALID_READING_VOICE')
}
// Validated once here, on write; a bad patch is a repairable INVALID_READING_VOICE.
export function patchReading(current, patch) {
  const next = readingOf({ reading: current })
  if (!plainObject(patch) || Object.keys(patch).some(k => !['general','narrator'].includes(k))) fail('INVALID_READING_VOICE')
  if (patch.general !== undefined) {
    if (!plainObject(patch.general) || Object.keys(patch.general).some(k => k !== 'figure')) fail('INVALID_READING_VOICE')
    if (Object.hasOwn(patch.general,'figure')) next.general.figure = figureRef(patch.general.figure)
  }
  if (patch.narrator !== undefined) {
    const n = patch.narrator
    if (!plainObject(n) || Object.keys(n).some(k => !['enabled','figure'].includes(k))) fail('INVALID_READING_VOICE')
    if (n.enabled !== undefined) { if (typeof n.enabled !== 'boolean') fail('INVALID_READING_VOICE'); next.narrator.enabled = n.enabled }
    if (Object.hasOwn(n,'figure')) next.narrator.figure = figureRef(n.figure)
  }
  return next
}
// Pure migration primitive. No files, credentials, or automatic startup writes.
// 浏览器朗读 is always in the voice services catalog: the device's own voices, free, nothing to set up.
export const BROWSER_VOICE_SERVICE = Object.freeze({id:'browser', kind:'browser', label:'浏览器朗读', state:'ready', billing:'free', sources:Object.freeze(['preset']), voiceList:'browser', voice:Object.freeze(['voice']), models:Object.freeze([])})
export function importProviders(document) {
  if (document?.version !== 1 || !Array.isArray(document.providers)) fail('API_INCOMPATIBLE')
  return validateSettings({ enabled:true, providers: document.providers.map(p => ({ id:p.id, kind:p.kind, label:String(p.label || p.id).slice(0,160), config:providerConfig(p.kind,p.config) })), cacheMaxGB:1, cacheMaxAgeDays:30 })
}

// provider failures in plain words; adapters never put bodies, URLs or keys in messages.
const PLAIN_ERRORS = {FISH_AUTH_FAILED:'服务要求鉴权，请填写或检查 API Key 与访问权限',FISH_BILLING_REQUIRED:'Fish Audio 额度或余额不足',FISH_RATE_LIMITED:'Fish Audio 请求太频繁，稍后再试',FISH_REQUEST_FAILED:'Fish Audio 请求失败',
  CREDENTIALS_REQUIRED:'缺少 API Key',SERVICE_OFFLINE:'连不上服务',TIMEOUT:'请求超时',ABORTED:'已取消'}
export function plainError(error) {
  const message = String(error?.message || '')
  if (error?.code?.startsWith('MINIMAX_')) return message
  if (error?.code === 'PROVIDER_AUTH_FAILED') return describeTtsError(error.code)
  if (PLAIN_ERRORS[error?.code]) return PLAIN_ERRORS[error.code]
  if (/[\u3400-\u9fff]/.test(message)) return error?.detail ? describeTtsFailure(error.code,error.detail) : message.slice(0,300)
  return PLAIN_ERRORS[message] || '请求失败'
}
// \changed\: called when the voice services catalog changes (a service saved, removed or checked).
export function createServiceSettings({ tts, get, replace, credentials, localModels = () => undefined, fetch, warn, samples, pilotBudgetRoot, changed = () => {} }) {
  const voicePilot = createVoicePilot({fetch, budgetRoot:pilotBudgetRoot})
  // Fish owns its free-only retry policy; do not wrap it in generic retries.
  const fish = createFishAudioAdapter({fetch}), discovery = createFishDiscovery({fetch})
  fetch = boundedFetch(fetch)
  const adapters = { 'fish-audio':fish, 'openai-compatible':createOpenAICompatibleAdapter({fetch}), qwen:createQwenAdapter({fetch,warn}), azure:createAzureAdapter({fetch}), volcengine:createVolcengineAdapter({fetch}), minimax:createMinimaxAdapter({fetch}) }
  const musicAdapters = Object.fromEntries(Object.entries(MUSIC_ADAPTERS).map(([kind, create]) => [kind, create({fetch})]))
  const registrations = new Map(), validation = createModelValidation(), credentialEpochs = new Map()
  // 云端通话's temporary voices (fish-realtime.js): titled with this installation's tag, remembered until deleted; a start
  // that finds some left over (a crash mid-call) removes them once the Fish cloud service is registered.
  const realtimeTag = 'dsh-call-' + hash([pilotBudgetRoot || '']).slice(0, 8) + '-'
  const realtimeVoices = pilotBudgetRoot ? createRealtimeVoiceJournal(join(pilotBudgetRoot, 'realtime-voices.json')) : null
  let realtimeSwept = false
  const sweepRealtimeVoices = p => {
    if (realtimeSwept || !realtimeVoices) return
    realtimeSwept = true
    void realtimeVoices.pending().then(async titles => {
      if (!titles.length) return
      const cloud = await fishCloud(p)
      if (!cloud.secret.key) return
      await fish.sweepVoices(cloud.provider, cloud.secret, realtimeTag)
      await realtimeVoices.remove(titles)
    }).catch(error => warn?.('dsh-tavern-tts: leftover call voices not removed (' + (error?.code || 'error') + ')'))
  }
  // 云端通话 runs on the Fish cloud whatever a Fish service points at now: a service switched to a local Drama 3 worker
  // (最近用过的连接, ops tts drama3) uses the cloud pair it last worked with; none leaves the key unset.
  async function fishCloud(p) {
    const provider = {...p, config:{...p.config, url:FISH_CLOUD_URL}}
    if (isFishCloud(p.config)) return {provider, secret:await secrets(p)}
    const entry = (await recent(p).list()).find(row => isFishCloud({url:row.url}))
    return {provider, secret:entry ? {key:(await recent(p).take(entry.id)).key} : {}}
  }
  const modelIdentity = (p, model, voiceName) => ({serviceId:p.id,revision:hash([p,credentialEpochs.get(p.id) || 0]),model:model || (p.kind === 'qwen' ? 'qwen3-tts-flash' : ''),voiceName})
  let chain = Promise.resolve(), voiceSource, voiceRevision
  const serial = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p }
  // a saved service credential takes precedence over the optional Fish env key.
  const envKey = p => p?.kind === 'fish-audio' && isFishCloud(p.config) ? process.env.FISH_AUDIO_API_KEY : undefined
  async function secrets(p) {
    const result = {}, c = credentials()
    for (const f of providerKind(p.kind).fields.filter(f => f.secret)) {
      result[f.key] = (await c?.resolve(credentialRef(p.id,f.key)))?.value || envKey(p)
    }
    return result
  }
  async function describeSecret(p, f) {
    const state = await credentials()?.describe(credentialRef(p.id,f.key)) || {configured:false,writable:false}
    return !state.configured && envKey(p) ? {...state,configured:true,source:'env'} : state
  }
  // A service with an unset secret cannot speak (a Fish server too, wherever it runs); only 自定义协议 says itself
  // whether its requests carry the key.
  async function missingKey(p) {
    if (p.kind === 'openai-compatible') return false
    return (await Promise.all(providerKind(p.kind).fields.filter(f => f.secret).map(f => describeSecret(p,f)))).some(s => !s.configured)
  }
  const record = id => { const p = get().providers.find(p => p.id === id); if (!p) fail('SERVICE_OFFLINE'); return p }
  // 最近用过的连接 (endpoint-history.js): a service with a Base URL keeps the {网址, API Key} pairs it connected with.
  const urlKind = kind => providerKind(kind).fields.some(f => f.key === 'url')
  const recent = p => endpointHistory(credentials, credentialRef(p.id, 'recent'))
  // a self-hosted Fish server's own declaration (/v1/info capabilities.localSynthesis), read whenever it answers: a server
  // that was not up when its service registered is declared by its first working connection. Unread stays undeclared.
  const readDeclaration = async (p, secret, capabilities) => {
    const info = await fish.info(p, secret)
    capabilities.localSynthesis = info.capabilities.localSynthesis === true
  }
  // a successful check of a saved service records the pair it used (written only when it is not already the latest).
  const noteWorking = (p, result, secret, capabilities) => { if (!['connected','reachable'].includes(result.status)) return
    return Promise.all([capabilities && selfHosted(p) && readDeclaration(p, secret, capabilities).catch(() => {}),
      urlKind(p.kind) && serial(() => recent(p).remember({url:p.config.url, key:secret?.key || ''})).catch(error => warn?.('dsh-tavern-tts: recent connection not recorded (' + (error?.code || 'error') + ')'))]) }
  // service setup flow.
  // Last connection check per saved service, kept in memory for this activation only.
  const checks = new Map(), onlineLists = new Map(), FAILED_READ_RETRY_MS = 3000
  // Opening a picker never waits for credentials or a remote catalogue.
  function onlineList(provider, p) {
    // MiniMax has no voice list of its own here: its voices are the account's (/v1/get_voice), read in the background.
    const builtin = provider === 'azure' ? {voices:azureVoices(),models:[],source:'builtin'} : provider === 'minimax' ? {voices:[],models:structuredClone(MINIMAX_MODELS),source:'none'} : {voices:qwenVoices(),models:structuredClone(QWEN_MODELS),source:'builtin'}
    if (!p) return {provider,status:'ok',...builtin}
    const key = hash([p,credentialEpochs.get(p.id) || 0])
    let entry = onlineLists.get(p.id)
    if (!entry || entry.key !== key) { entry = {key,value:builtin,at:0,refreshing:false}; onlineLists.set(p.id,entry) }
    if (!entry.refreshing && Date.now() - entry.at > 300000) {
      entry.refreshing = (async () => {
        // Azure, Qwen and MiniMax catalogues are cloud APIs: without a key the builtin list stands and nothing is requested.
        let failed = false
        try {
          const secret = await draftSecrets(provider,p.id)
          if (secret.key) { entry.value = await baseVoices(p,secret); entry.message = undefined }
          else if (provider === 'minimax') { failed = true; entry.message = 'MiniMax 缺少 API Key，没有读到账号下的音色；请到语音后端填写后重试。' }
        } catch (error) { failed = true; entry.message = plainError(error) + (entry.value.voices.length ? '；已保留上次读到的音色，请在语音后端检查连接后重试。' : '；没有读到音色，请在语音后端检查连接后重试。') }
        // a failed read is asked again a few seconds later (an open or 重试), not kept for five minutes
        finally { entry.at = Date.now() - (failed ? 300000 - FAILED_READ_RETRY_MS : 0); entry.refreshing = false }
      })()
    }
    return {provider,status:'ok',...structuredClone(entry.value),refreshing:!!entry.refreshing,...(entry.message ? {message:entry.message} : {})}
  }
  const authFailed = error => [error?.code, error?.category, error?.message].some(c => typeof c === 'string' && /_AUTH_FAILED$|^(CREDENTIALS_INVALID|UNAUTHORIZED)$/.test(c))
  // A self-hosted Fish server (a local worker) is not a cloud account. It has no key to get wrong: if it answers 401 its own
  // token differs from the one saved on this row, and if it does not answer at all it is not running.
  const selfHosted = p => p.kind === 'fish-audio' && !isFishCloud(p.config)
  const SELF_HOSTED_WORDS = {rejected:'服务拒绝了这次访问：它设置了访问令牌，这一行保存的与它不符', offline:'没有连上服务，它可能还没有启动'}
  // The one place a failed check becomes a status: invalid-key (a cloud service refused the key) · rejected (a self-hosted
  // server refused) · offline (nothing answered) · error (anything else). The words of a self-hosted row never mention a key.
  function checkOutcome(p, result) {
    if (result.status !== 'error') return {status:result.status, message:result.message}
    const status = authFailed(result.error) ? selfHosted(p) ? 'rejected' : 'invalid-key' : result.error?.code === 'SERVICE_OFFLINE' ? 'offline' : 'error'
    return {status, message:selfHosted(p) && SELF_HOSTED_WORDS[status] || result.message}
  }
  // A failed connection is a moment's observation, not a property of the service: the backend may have been loading (or
  // restarted by DSH itself) when it was made. A self-hosted server starts and stops by itself, so every check of it expires
  // (the open page asks again); a cloud service's failure expires, its success and refused key stay until its config changes.
  const OFFLINE_CHECK_MS = 15000, SELF_HOSTED_CHECK_MS = 60000
  const checkExpiry = (p, c) => selfHosted(p) ? SELF_HOSTED_CHECK_MS : ['error','offline'].includes(c.status) ? OFFLINE_CHECK_MS : Infinity
  const checkOf = (p, revision) => { const c = checks.get(p.id); return c?.revision === revision && Date.now() - c.at <= checkExpiry(p, c) ? c : null }
  const remember = (p, result) => { const {status, message} = checkOutcome(p, result); checks.set(p.id, { revision:hash(p), status, ...(message ? {message} : {}), voiceCount:result.voices.length, at:Date.now() }); changed() }
  // Every kind with an API Key field needs one to connect; only 自定义协议 says itself whether its requests carry it.
  const keyRequired = kind => kind !== 'openai-compatible' && providerKind(kind).fields.some(f => f.secret)
  // Typed secrets win; otherwise reuse the stored credential (or the optional Fish env key) of the same saved service. A
  // service not saved yet has only what was typed: its form shows an empty key, so 测试 (probe) says it is missing, as 添加 does.
  // Never returned.
  async function draftSecrets(kind, id, given = {}, config) {
    const result = {}, c = credentials()
    for (const f of providerKind(kind).fields.filter(f => f.secret)) {
      const typed = given?.[f.key]
      if (typed !== undefined && (typeof typed !== 'string' || typed.length > 4096 || /[\r\n]/.test(typed))) fail('INVALID_INPUT')
      const saved = get().providers.find(p => p.id === id && p.kind === kind)
      // A changed endpoint must never inherit another server's stored or environment key.
      const sameEndpoint = saved && (!config || (saved.config.url || '') === (config.url || ''))
      const value = typed !== undefined ? typed : sameEndpoint ? (await c?.resolve(credentialRef(id,f.key)))?.value || envKey(saved) : undefined
      result[f.key] = value
    }
    return result
  }
  async function baseVoices(p, secret) {
    const a = adapters[p.kind]
    if (a.voices) return a.voices(p, secret)
    if (p.kind === 'azure') return { voices:(await a.catalog(p, secret)).items, models:[], source:'live' }
    if (p.kind === 'volcengine') return { voices:(await a.catalog(p, secret)).items, models:[], source:'builtin' }
    return { voices:[], models:[], source:'manual' }
  }
  // an explicit 测试连接 makes one real, minimal request. Free where the provider has
  // one (Azure voices/list, Qwen and Fish model listings, OpenAI-compatible list or /v1/models);
  // Volcengine, and OpenAI-compatible endpoints without any list route, synthesize a single character.
  async function check(p, secret) {
    // A music service (music.js) checks by listing the models it can generate with.
    if (isMusicKind(p.kind)) {
      const listed = {voices:[], models:[], source:'none'}
      if (!secret?.key) return {status:'credentials-required', ...listed}
      try {
        const models = await musicAdapters[p.kind].models(p, secret)
        return {...listed, status:models.length ? 'connected' : 'rejected', models}
      } catch (error) { return {...listed, status:error.status === 401 || error.status === 403 ? 'invalid-key' : error.status ? 'rejected' : 'offline'} }
    }
    const a = adapters[p.kind]
    if (!secret) {
      let listed = { voices:[], models:[], source:'none' }
      if (!['azure','minimax'].includes(p.kind)) try { listed = await baseVoices(p, {}) } catch {}
      return { status:'credentials-required', message:'缺少 API Key', ...listed }
    }
    try {
      if (p.kind === 'qwen' && !secret.key) await a.probe(p, secret)
      if (['azure','qwen','minimax'].includes(p.kind)) return { status:'connected', ...await baseVoices(p, secret) }
      if (p.kind === 'openai-compatible') {
        const listed = await baseVoices(p, secret)
        return listed.source === 'live' ? { status:'connected', ...listed } : { ...await a.verify(p, secret), ...listed }
      }
      if (p.kind === 'volcengine') return { ...await a.verify(p, secret), ...await baseVoices(p, secret) }
      if (selfHosted(p)) {
        const listed = await baseVoices(p, secret)
        const {state, loaded, resourceBlocked, capabilities} = listed
        const message = state === 'paused' ? '语音模型已暂停，暂时不能合成' :
          state === 'error' ? '语音模型报告故障，暂时不能合成' :
          resourceBlocked ? '系统资源不足，暂时不能合成' :
          state === 'loading' ? '语音模型正在加载，稍后再试' :
          loaded === false && state !== 'sleeping' && !capabilities.idleUnloadMs ? '服务已启动，但语音模型尚未加载，暂时不能合成' : null
        return { ...listed, status:message ? 'not-ready' : 'connected', ...(message ? {message} : {}) }
      }
      if (a.probe) await a.probe(p, secret); else await a.catalog(p, secret)
      return { status:'connected', ...await baseVoices(p, secret) }
    } catch (error) {
      return { status:'error', message:plainError(error), voices:[], models:[], source:'none', error }
    }
  }
  // What a figure picks for a source of this service (its kind's `voice` declaration) and the models it picks from, the
  // adapter's fallback first; a server that does not answer its model list lists none (a figure keeps its own pick).
  // `defaultModel`: the one a source naming none speaks with; `defaultModelMissing`: the service's 默认模型 is not listed.
  async function serviceModels(p) {
    const kind = providerKind(p.kind), custom = p.kind === 'fish-audio' && !isFishCloud(p.config)
    const models = !kind.voice.includes('model') ? [] : p.kind === 'qwen' ? QWEN_MODELS.map(m => ({id:m.id,label:m.label})) : p.kind === 'minimax' ? MINIMAX_MODELS.map(m => ({id:m.id,label:m.label}))
      : p.kind !== 'fish-audio' ? []
      : custom ? localModels(p.config.url) ?? await secrets(p).then(secret => adapters[p.kind].info(p, secret)).then(i => i.models.map(m => ({id:m.id,label:m.label})), () => [])
      : [...FISH_MODELS].sort((a,b) => (b.id === FISH_DEFAULT_MODEL) - (a.id === FISH_DEFAULT_MODEL)).map(m => ({id:m.id,label:m.label}))
    const defaultModel = serviceDefaultModel(p, models)
    return {models, ...(defaultModel ? {defaultModel} : {}), ...(p.config?.defaultModel && defaultModel !== p.config.defaultModel ? {defaultModelMissing:true} : {})}
  }
  // the models a service is known to list without asking it (a Fish server's own list is asked: none known here).
  const listedModels = p => p.kind === 'fish-audio' ? isFishCloud(p.config) ? FISH_MODELS : [] : p.kind === 'qwen' ? QWEN_MODELS : p.kind === 'minimax' ? MINIMAX_MODELS : []
  const fishLists = new Map(), fishKnown = new Map()
  function knownFishVoices(p) {
    const key = hash([p,credentialEpochs.get(p?.id) || 0])
    if (!fishKnown.has(key)) fishKnown.set(key,new Map())
    return fishKnown.get(key)
  }
  function fishCatalogue({language,serviceId,selectedVoiceId} = {}) {
    const lang = ['zh','ja','en'].includes(language) ? language : ''
    const p = get().providers.find(p => p.kind === 'fish-audio' && (!serviceId || p.id === serviceId))
    const fallback = p && !isFishCloud(p.config) ? [] : recommendedFishVoices.filter(v => !lang || v.languages.includes(lang))
    const key = p ? hash([p,credentialEpochs.get(p.id) || 0,lang]) : lang
    let entry = fishLists.get(key)
    if (!entry) { entry = {voices:fallback,known:knownFishVoices(p),at:0,refreshing:false}; fishLists.set(key,entry) }
    if (p && !entry.refreshing && Date.now() - entry.at > 300000) {
      entry.refreshing = true
      void (async () => {
        try {
          const secret = isFishCloud(p.config) ? await draftSecrets('fish-audio',p.id) : await secrets(p)
          if (!secret) { entry.voices = fallback; return }
          try {
            const privateLibrary = !isFishCloud(p.config) && (await fish.info(p,secret)).capabilities.voiceLibrary
            if (!isFishCloud(p.config) && !privateLibrary) return
            const voices = await discovery.catalogue(p,secret,{language:lang,privateLibrary})
            if (!voices.length) fail('VOICE_NOT_FOUND')
            entry.voices = voices
          } catch {
            // Metadata lookups are free; a failed catalogue must not trigger synthesis.
            entry.voices = await Promise.all(fallback.map(async v => {
              try { return await discovery.validate(p,secret,{voiceId:v.voiceId}) } catch { return v }
            }))
          }
          for (const v of entry.voices) entry.known.set(v.voiceId,v)
          if (selectedVoiceId && !entry.known.has(selectedVoiceId)) {
            try { entry.known.set(selectedVoiceId,await discovery.validate(p,secret,{voiceId:selectedVoiceId})) } catch {}
          }
        } finally { entry.at = Date.now(); entry.refreshing = false }
      })().catch(() => { entry.voices = fallback })
    }
    const voices = [...entry.voices]
    if (selectedVoiceId && !voices.some(v => v.voiceId === selectedVoiceId)) {
      voices.unshift(entry.known.get(selectedVoiceId) || fallback.find(v => v.voiceId === selectedVoiceId) || {voiceId:selectedVoiceId,name:selectedVoiceId,languages:[]})
    }
    return {voices:structuredClone(voices),refreshing:entry.refreshing}
  }
  // Both commands measure the very same adapter response. Neither caches or plays the line.
  async function voiceSynth({serviceId, params, text}, exportAudio = false) {
    const p = record(serviceId), a = adapters[p.kind]
    if (!a || typeof text !== 'string' || !text.trim() || text.length > 200 || !params || typeof params !== 'object') fail('INVALID_INPUT')
    if (exportAudio && p.kind !== 'fish-audio') fail('INVALID_PROVIDER')
    const model = params.model ?? serviceDefaultModel(p, listedModels(p))
    const started = Date.now()
    let sent
    const audio = wav(await a.synthesize(p, await secrets(p), {text, params:{...params, ...(model ? {model} : {})}, signal:AbortSignal.timeout(120000),
      ...(exportAudio ? {singleAttempt:true, onRequest:details => { sent = details }} : {})}))
    let peak = 0
    for (let at = audio.length - (audio.length % 2) - 2; at >= 44; at -= 2) peak = Math.max(peak, Math.abs(audio.readInt16LE(at)))
    const metrics = {serviceId, kind:p.kind, ...(model ? {model} : {}), durationMs:durationMs(audio), bytes:audio.length, peak:+(peak / 32768).toFixed(4), elapsedMs:Date.now() - started}
    if (!exportAudio) return metrics
    if (audio.length > maxAudioBytes) fail('AUDIO_TOO_LARGE')
    const local = !isFishCloud(p.config) && ['localhost','127.0.0.1','[::1]'].includes(new URL(p.config.url).hostname)
    return {...metrics, ...sent, voiceId:params.referenceId, estimatedCostUsd:local ? 0 : sent.estimatedCostUsd,
      accounting:local ? 'local-free' : sent.estimatedCostUsd === null ? 'unknown' : 'public-price-not-invoice', audioBase64:audio.toString('base64')}
  }
  const api = {
    voicePilot(args) {
      const p = record(args.serviceId)
      return voicePilot(args, p, async () => (await secrets(p)).key)
    },
    voiceSynth,
    // Separate method so an older host refuses export instead of charging for a metrics-only call.
    voiceSynthExport({serviceId, voiceId, model, text}) {
      return voiceSynth({serviceId, params:{referenceId:voiceId, model}, text}, true)
    },
    // Read-only names for the CLI. Host records are listed by key only; each saved Fish service is asked by its canonical
    // credential ref through describe alone. `present` is the host's configured flag, never a value or a successful lookup.
    async credentialNames() {
      const c = credentials()
      if (typeof c?.listRecords !== 'function' || typeof c?.describe !== 'function') fail('CREDENTIALS_UNAVAILABLE')
      try {
        const records = (await c.listRecords()).map(r => { const i = r.key.indexOf('/'); return {serviceId:null, scope:r.key.slice(0,i), key:r.key.slice(i+1), present:true} })
        const fish = []
        for (const p of get().providers.filter(p => p.kind === 'fish-audio')) for (const f of providerKind(p.kind).fields.filter(f => f.secret)) {
          const ref = credentialRef(p.id,f.key)
          fish.push({serviceId:p.id, scope:null, key:ref, present:(await c.describe(ref))?.configured === true})
        }
        return {records, fish}
      } catch { fail('CREDENTIALS_UNAVAILABLE') }
    },
    kinds() { return structuredClone(PROVIDER_KINDS) },
    async warmCastVoices(scope) {
      if (!get().enabled) return
      await Promise.all(get().providers.filter(p => p.kind === 'fish-audio').map(async p => {
        if (scope === 'local-only' && registrations.get(p.id)?.capabilities.localSynthesis !== true || await missingKey(p)) return
        for (const language of ['zh','en']) fishCatalogue({serviceId:p.id,language})
      }))
    },
    async searchCastVoices(profile) {
      if (!get().enabled) return {services:[], candidates:[]}
      const catalogs = await Promise.all(get().providers.map(async p => {
        const local = registrations.get(p.id)?.capabilities.localSynthesis === true
        if (!['fish-audio','volcengine','qwen','azure','minimax'].includes(p.kind) || profile.scope === 'local-only' && !local) return null
        try {
          const check = checkOf(p,hash(p))
          if (await missingKey(p) || check && !['connected','reachable'].includes(check.status)) return null
          // These pickers return their local snapshot; any refresh runs outside settlement.
          const items = p.kind === 'fish-audio' ? fishCatalogue({serviceId:p.id,language:profile.language}).voices
            : (await api.listOnlinePresetVoices({provider:p.kind,serviceId:p.id})).voices
          return {id:p.id, rows:items.map(item => ({item,local,service:p.id,provider:p.kind}))}
        } catch { return null }
      }))
      const usable = catalogs.filter(Boolean)
      return {services:usable.map(c => c.id), candidates:rankCastVoices(usable.flatMap(c => c.rows),profile)}
    },
    listRecommendedFishVoices:fishCatalogue,
    async validateFishVoice(input) {
      const p = record(input.serviceId); if (p.kind !== 'fish-audio') fail('INVALID_INPUT')
      const voice = await discovery.validate(p,await secrets(p),input)
      knownFishVoices(p).set(voice.voiceId,voice)
      return voice
    },
    async searchFishVoices(input) {
      const p = record(input.serviceId); if (p.kind !== 'fish-audio') fail('INVALID_INPUT')
      const secret = await secrets(p)
      const privateLibrary = !isFishCloud(p.config) && (await fish.info(p,secret).catch(() => null))?.capabilities.voiceLibrary === true
      const result = await discovery.search(p,secret,input,privateLibrary)
      for (const voice of result.voices) knownFishVoices(p).set(voice.voiceId,voice)
      return result
    },
    // only a sample this service's discovery listed (catalogue, search, ID lookup)
    // is fetched into the same-origin sample cache → {url, loudness} for the preview bus.
    async fishSample({serviceId,voiceId}) {
      const p = record(serviceId), voice = p.kind === 'fish-audio' && knownFishVoices(p).get(voiceId)
      if (!voice?.sampleUrl) fail('SAMPLE_UNAVAILABLE')
      const clip = await samples.clip({provider:'fish-audio',voiceId,url:voice.sampleUrl})
      return {url:'/api/dsh-tts/v1/sample?key=' + clip.key,loudness:clip.loudness}
    },
    async searchPresetVoices({serviceId,query = '',language = '',page = 1} = {}) {
      if (typeof query !== 'string' || query.length > 256 || typeof language !== 'string' || !Number.isSafeInteger(page) || page < 1) fail('INVALID_INPUT')
      const p = record(serviceId)
      const args = {provider:p.kind,serviceId}
      let listing = await api.listOnlinePresetVoices(args)
      if (listing.refreshing && p.kind !== 'qwen') {
        await onlineLists.get(p.id)?.refreshing
        listing = await api.listOnlinePresetVoices(args)
      }
      if (!listing.voices.length && listing.message) fail('SERVICE_OFFLINE')
      const normalize = text => String(text || '').normalize('NFKC').toLowerCase().trim()
      const primary = text => text.toLowerCase().split('-')[0]
      const needle = normalize(query), lang = primary(language)
      const matches = listing.voices.filter(v => (!lang || !v.languages?.length || v.languages.some(l => primary(l) === lang)) &&
        (!needle || [v.id,v.label,v.description,...(v.styles || [])].some(text => normalize(text).includes(needle))))
      const pageSize = 20, offset = (page - 1) * pageSize
      return {voices:matches.slice(offset,offset + pageSize),page,pageSize,total:matches.length,hasMore:offset + pageSize < matches.length}
    },
    async listOnlinePresetVoices({provider,serviceId}) {
      if (!['qwen','azure','volcengine','minimax'].includes(provider)) fail('INVALID_INPUT')
      const configured = get().providers.filter(p => p.kind === provider)
      if (!serviceId && configured.length > 1) fail('SERVICE_REQUIRED')
      const p = serviceId ? record(serviceId) : configured[0]
      if (p && p.kind !== provider) fail('INVALID_INPUT')
      if (provider === 'volcengine') return {provider,status:'ok',voices:(await adapters[provider].catalog(p)).items,models:[],source:'builtin'}
      return onlineList(provider,p)
    },
    async probe(input = {}) {
      let p
      try {
        p = { id:input.id || 'draft', kind:input.kind, config:providerConfig(input.kind, input.config) }
      } catch (e) { return { status:'invalid', message:e.message, voices:[], models:[], source:'none' } }
      const typed = Object.values(input.secrets || {}).some(Boolean)
      const savedAtStart = get().providers.find(s => s.id === input.id)
      const capabilities = savedAtStart?.kind === p.kind && canonical(savedAtStart.config) === canonical(p.config) ? registrations.get(input.id)?.capabilities : undefined
      const secret = await draftSecrets(p.kind, input.id, input.secrets || {}, p.config)
      // The form's 测试 follows the rule of 添加 (save): with no key there is no request and no 可用.
      if (keyRequired(p.kind) && !secret.key) return { status:'credentials-required', message:'请填写 API Key', voices:[], models:[], source:'none' }
      const { error, ...result } = await check(p, secret)
      const saved = get().providers.find(s => s.id === input.id)
      if (saved && saved.kind === p.kind && canonical(saved.config) === canonical(p.config) && !typed) { await noteWorking(saved, result, secret, capabilities); remember(saved, {...result, error}) }
      return result
    },
    async voices({ id }) {
      const p = record(id), secret = await draftSecrets(p.kind, p.id)
      if (!secret?.key && ['azure','minimax'].includes(p.kind)) return { status:'credentials-required', voices:[], models:[], source:'none' }
      try { return { status:'ok', ...await baseVoices(p, secret || {}) } }
      catch (e) { return { status:'error', message:String(e?.message || e).slice(0,300), voices:[], models:[], source:'none' } }
    },
    voiceModelStatus(input = {}) {
      const p = get().providers.find(p => p.id === input.serviceId)
      const kind = p?.kind || input.provider
      const modelInstructions = kind === 'qwen' ? qwenModelInstructions(input.model || 'qwen3-tts-flash') : null
      return {...api.validateVoiceModel(input), modelInstructions}
    },
    validateVoiceModel({serviceId,provider,model,voiceName} = {}) {
      const candidates = get().providers.filter(p => serviceId ? p.id === serviceId : p.kind === provider)
      if (candidates.length !== 1 || provider && candidates[0].kind !== provider) return {issues:[]}
      return validation.get(modelIdentity(candidates[0], model, voiceName))
    },
    listVoicePresets() { return structuredClone(get().voices || []) },
    saveVoicePreset({preset, expectedRevision}) { return serial(async () => {
      const next = voicePreset(preset), voices = api.listVoicePresets(), old = voices.find(v => v.id === next.id)
      if (!old && (await tts.listServiceVoices()).some(v => v.id === next.id)) fail('REVISION_CONFLICT')
      if (old ? expectedRevision !== hash(old) : expectedRevision != null) fail('REVISION_CONFLICT')
      await replace(validateSettings({...get(), voices:[...voices.filter(v => v.id !== next.id), next]})); api.sync()
      const {issues} = api.validateVoiceModel({serviceId:next.providerId,provider:next.kind,model:next.params?.model,voiceName:next.params?.voice})
      return {preset:next, revision:hash(next), ...(issues.length ? {issues} : {})}
    }) },
    deleteVoicePreset({id, expectedRevision}) { return serial(async () => {
      const voices = api.listVoicePresets(), old = voices.find(v => v.id === id)
      if (!old || hash(old) !== expectedRevision) fail('REVISION_CONFLICT')
      await replace({...get(), voices:voices.filter(v => v.id !== id)}); api.sync(); return {deleted:true}
    }) },
    // One-time move of the Fish / MiniMax model to the figure (语音后端 keeps only the connection): the services whose saved
    // config still names a model, read once by the stage's migration (it writes the model into the figure sources that
    // speak through them), then dropped from the saved config. Nothing reads a service model otherwise.
    legacyServiceModels() { return get().providers.filter(p => MODEL_MOVED.includes(p.kind) && typeof p.config?.model === 'string' && p.config.model).map(p => ({serviceId:p.id, kind:p.kind, model:p.config.model})) },
    dropLegacyServiceModels() { return serial(async () => {
      const value = get(), providers = value.providers.map(p => MODEL_MOVED.includes(p.kind) && p.config && 'model' in p.config ? {...p, config:Object.fromEntries(Object.entries(p.config).filter(([key]) => key !== 'model'))} : p)
      if (canonical(providers) === canonical(value.providers)) return {dropped:0}
      await replace(validateSettings({...value, providers})); api.sync()
      return {dropped:providers.filter((p, i) => p !== value.providers[i]).length}
    }) },
    // One-time move of 方舟 Agent Plan from a 自定义协议 preset to 火山引擎's own 接入方式: the services saved from that preset
    // and still pointing at its address, read once by the stage's migration (it moves the figure sources speaking through them
    // to volcengine), then rewritten as volcengine with the same id, label and stored key (the credential ref is the id's).
    agentPlanServices() { return get().providers.filter(agentPlanPreset).map(p => ({serviceId:p.id})) },
    moveAgentPlanServices() { return serial(async () => {
      const value = get(), moving = new Set(value.providers.filter(agentPlanPreset).map(p => p.id))
      if (!moving.size) return {moved:0}
      const providers = value.providers.map(p => moving.has(p.id) ? {id:p.id, kind:'volcengine', label:p.label, config:providerConfig('volcengine',{access:'agent-plan'})} : p)
      // a saved voice preset of such a service speaks the same speaker through volcengine (its speed as speech rate).
      const voices = (value.voices || []).map(v => v.kind === 'openai-compatible' && moving.has(v.providerId) ? {...v, kind:'volcengine', params:agentPlanParams(v.params)} : v)
      await replace(validateSettings({...value, providers, voices})); for (const id of moving) checks.delete(id); api.sync(); changed()
      return {moved:moving.size}
    }) },
    // One-time: services saved before 自定义语音服务 are written out as their full connection (the OpenAI preset's values
    // with their own address and paths); nothing else changes.
    upgradeHttpServices() { return serial(async () => {
      const value = get(), providers = value.providers.map(p => p.kind === 'openai-compatible' && p.config?.preset === undefined ? {...p, config:providerConfig(p.kind, p.config)} : p)
      const upgraded = providers.filter((p, i) => p !== value.providers[i]).length
      if (upgraded) { await replace(validateSettings({...value, providers})); api.sync() }
      return {upgraded}
    }) },
    importVoicePresets({presets}) { return serial(async () => {
      if (!Array.isArray(presets) || presets.length > 256) fail('INVALID_INPUT')
      const incoming = presets.map(voicePreset), voices = api.listVoicePresets(), result = {added:[], unchanged:[], conflicts:[]}
      if (new Set(incoming.map(v => v.id)).size !== incoming.length) fail('INVALID_INPUT')
      const existing = await tts.exportVoicePresets(incoming.map(v => v.id))
      for (const next of incoming) {
        const old = existing.find(v => v.id === next.id)
        if (old) result[canonical(old) === canonical(next) ? 'unchanged' : 'conflicts'].push(next.id)
        else { voices.push(next); result.added.push(next.id) }
      }
      if (result.added.length) { await replace(validateSettings({...get(), voices})); api.sync() }
      return result
    }) },
    sync() {
      const voices = (get().voices || []).map(voicePreset), revision = hash(voices)
      if (revision !== voiceRevision) {
        const input = {owner:'dsh-tavern-tts',sourceId:'voice-presets',revision,voices,bindings:{}}
        if (voiceSource) voiceSource.replace(input,voiceRevision); else voiceSource = tts.registerVoiceSource(input)
        voiceRevision = revision
      }
      // each provider's revision is hashed once per sync and reused for registration.
      const wanted = new Map(get().providers.map(p => [p.id,{p,revision:hash(p)}]))
      for (const [id, e] of registrations) if (e.revision !== wanted.get(id)?.revision) { e.dispose(); registrations.delete(id) }
      for (const {p, revision} of wanted.values()) {
        if (registrations.has(p.id) || !adapters[p.kind]) continue
        const adapter = adapters[p.kind]
        // Official speakers now select their model resource at synthesis time.
        // A Fish service's 手机通话 (config.calls) says where calls run, not how a line sounds: a line's identity leaves it out.
        const {calls, ...voiced} = p.config
        const audioRevision = p.kind === 'volcengine' ? hash([revision, 'v3-official-speaker-resource']) : calls === undefined ? revision : hash({...p, config:voiced})
        const customFish = p.kind === 'fish-audio' && !isFishCloud(p.config)
        // A Fish service's models (the cloud's known list, a server's discovered one): each figure picks its own (its
        // source's `model`); `speaking` is what one of them costs and can do, the first listed when none is picked.
        let fishModels = customFish ? [] : structuredClone(FISH_MODELS)
        const speaking = model => {
          const found = model ? fishModels.find(m => m.id === model) : fishModels.find(m => m.id === FISH_DEFAULT_MODEL) || fishModels[0]
          // Until a server has answered, a named model takes directions as the known model does: the spoken text (and the
          // cached line it names) must not depend on whether the server was asked yet.
          const m = found || (model ? {id:model,label:model,billing:customFish ? 'unknown' : fishModel(model).billing,voiceDirections:fishModel(model).voiceDirections} : null)
          return m ? {model:m.id,modelLabel:m.label,billing:m.billing || 'unknown',paid:m.billing !== 'free',voiceDirections:m.voiceDirections === true} : {billing:'unknown',paid:true,voiceDirections:false}
        }
        // 配音来源 (Provider.capabilities.voiceSources): what the protocol always serves (its kind's declaration); a Fish
        // service adds voice IDs in discover, once its own server answers that it serves a voice library.
        const voiceSources = [...providerKind(p.kind).voiceSources]
        const voiceList = p.kind === 'fish-audio' ? customFish ? 'provider' : 'fish-recommended' : p.kind === 'openai-compatible' ? 'provider' : 'preset'
        const port = { id:p.id, kind:p.kind, label:p.label || providerKind(p.kind).label, revision:audioRevision, endpoint:p.config.url || p.kind + ':' + (p.config.region || p.config.appId), capabilities:{ voiceSources, voiceList, referenceInput:p.kind === 'fish-audio' ? ['bytes-v1','bytes-list-v1'] : [], paid:providerKind(p.kind).paid, ...(p.kind === 'fish-audio' ? {voiceKinds:['fish-audio','reference'],referenceLimits:{count:null,totalBytes:null,formats:['wav','mp3']},billing:customFish ? 'unknown' : 'paid',prepareVoice:false,stream:{sampleRate:44100},...(customFish ? {} : {concurrency:FISH_CLOUD_CONCURRENCY})} : {}), ...(p.kind === 'qwen' ? {serviceVoiceEngines:['qwen']} : {}), ...(p.kind === 'minimax' ? {billing:'paid'} : {}) },
          ...(p.kind === 'fish-audio' ? {speaking} : {}),
          // the model a source that names none speaks with (undefined: the adapter's own fallback); Fish asks its current list.
          defaultModel: () => serviceDefaultModel(p, p.kind === 'fish-audio' ? fishModels : listedModels(p)),
          ...(p.kind === 'fish-audio' ? {portable: () => portableFishId(get().providers) === p.id} : {}),
          validateModel: (model, voiceName) => api.validateVoiceModel({serviceId:p.id,model,voiceName}),
          // 云端通话: a Fish service set to 手机通话 = Fish 云端通话 runs Fish Realtime sessions (Tts.realtime) on the cloud; the key
          // stays in this provider.
          ...(p.kind === 'fish-audio' && calls === 'realtime' ? {realtime:async spec => { const cloud = await fishCloud(p); return adapter.realtime(cloud.provider, cloud.secret, {...spec, title:realtimeTag + Date.now().toString(36), journal:realtimeVoices}) }} : {}),
          // A custom Fish server takes the server's own `/v1/hold` lease when it advertises one.
          ...(customFish ? {hold:async () => adapter.hold(p, await secrets(p))} : {}),
          ...(customFish ? {info:async () => adapter.info(p, await secrets(p), true)} : {}),
          ...(p.kind === 'fish-audio' ? {
            discover: async () => {
              // the server's answer (asked once per URL and key); unanswered keeps the last one and fails no request that asked.
              const library = await secrets(p).then(secret => adapter.voiceLibrary(p, secret)).catch(() => null)
              if (library !== null) port.capabilities.voiceSources = [...providerKind(p.kind).voiceSources, ...(library ? ['voice-id'] : [])]
              if (!customFish) return
              const info = await adapter.info(p, await secrets(p))
              fishModels = info.models.map(m => ({...m,voiceDirections:m.voiceDirections ?? info.capabilities.voiceDirections}))
              // the service as a whole: free when every model it serves is (a figure's own model still decides per line).
              const billings = new Set(fishModels.map(m => m.billing || 'unknown'))
              Object.assign(port.capabilities, {localSynthesis:info.capabilities.localSynthesis === true,prepareVoice:info.capabilities.prepareVoice, billing:billings.size === 1 ? [...billings][0] : billings.has('paid') ? 'paid' : 'unknown',
                ...(info.capabilities.concurrency ? {concurrency:info.capabilities.concurrency} : {}),...(info.capabilities.loadTimeoutMs !== undefined ? {loadTimeoutMs:info.capabilities.loadTimeoutMs} : {})})
            },
          } : {}),
          ...(customFish ? {
            prewarm: async (spec, options) => adapter.prewarm(p, await secrets(p), {...spec, signal:options.signal}),
          } : {}),
          health: async () => await missingKey(p) ? {state:'credentials-required'} : {state:'configured', probed:false},
          catalog: async () => (await adapter.catalog(p, await secrets(p))).items,
          synthesize: async (spec, options) => {
            const identity = modelIdentity(p, spec.params?.model, spec.params?.voice)
            try {
              const secret = await secrets(p), audio = await adapter.synthesize(p, secret, { ...spec, signal:options.signal, ...(options.onPcm ? {onPcm:options.onPcm} : {}) })
              if (!options.signal?.aborted) validation.record(identity, null)
              // a line spoken is a working connection too (a local server that starts on demand is rarely up for a check)
              void noteWorking(p, {status:'connected'}, secret, port.capabilities)
              return audio
            } catch (error) {
              if (!options.signal?.aborted) validation.record(identity, error)
              throw error
            }
          },
        }
        const dispose = tts.registerProvider('dsh-tavern-tts', port)
        registrations.set(p.id, {revision,dispose,capabilities:port.capabilities})
        if (customFish) void secrets(p).then(secret => readDeclaration(p, secret, port.capabilities)).catch(() => {})
        if (p.kind === 'fish-audio') sweepRealtimeVoices(p)
      }
    },
    // The configured voice services catalog (ttsControl `voiceServices`, Tts.listVoiceServices): every saved service,
    // every other plugin's provider that reports its 配音来源, and 浏览器朗读, without keys, URLs or config. Each service's
    // `sources` / `voiceList` are its registered provider's answer (Provider.capabilities.voiceSources / voiceList, see
    // tts.d.ts): the provider is asked (discover) and caches it per service config. `state` is the last connection check.
    async voiceServices() {
      const reported = new Map((await tts.providerVoiceSources()).map(r => [r.id,r]))
      const services = await Promise.all(get().providers.filter(p => !isMusicKind(p.kind)).map(async p => {
        const kind = providerKind(p.kind), revision = hash(p), check = checkOf(p, revision)
        const fish = p.kind === 'fish-audio', custom = fish && !isFishCloud(p.config) || p.kind === 'openai-compatible'
        const keyless = await missingKey(p)
        const state = keyless || check?.status === 'credentials-required' ? 'needs-key' : !check ? 'configured' : ['connected','reachable'].includes(check.status) ? 'ready' : check.status === 'invalid-key' ? 'invalid-key' : check.status === 'rejected' ? 'rejected' : check.status === 'offline' && selfHosted(p) ? 'stopped' : 'offline'
        const own = reported.get(p.id); reported.delete(p.id)
        return {id:p.id, kind:p.kind, label:p.label || kind.label, state, billing:custom ? 'unknown' : kind.paid ? 'paid' : 'free',
          sources:own?.sources || [], voiceList:own?.voiceList || 'provider', voice:[...kind.voice], ...(p.id === portableFishId(get().providers) ? {portable:true} : {}), ...await serviceModels(p)}
      }))
      // Another plugin's provider: listed with what it reports; one that reports no 配音来源 is not a voice service here.
      const plugins = [...reported.values()].filter(r => r.owner !== 'dsh-tavern-tts' && r.sources.length).map(r => ({id:r.id, kind:r.kind, label:r.label,
        state:'configured', billing:r.billing, sources:r.sources, voiceList:r.voiceList || 'provider', voice:[], models:[]}))
      return {services:[...services, ...plugins, structuredClone(BROWSER_VOICE_SERVICE)], kinds:Object.fromEntries([...PROVIDER_KINDS.map(k => [k.kind,k.label]), ['browser',BROWSER_VOICE_SERVICE.label]])}
    },
    async list() { return Promise.all(get().providers.map(async p => { const revision = hash(p); return { ...structuredClone(p), ...await serviceModels(p), localSynthesis:registrations.get(p.id)?.capabilities.localSynthesis === true, category:selfHosted(p) || p.kind === 'openai-compatible' ? 'custom' : 'builtin', selfHosted:selfHosted(p), ...(isMusicKind(p.kind) ? {music:true} : {}), revision, ...(checkOf(p, revision) ? {check:{...checkOf(p, revision)}} : {}), secrets:Object.fromEntries(await Promise.all(providerKind(p.kind).fields.filter(f => f.secret).map(async f => [f.key, await describeSecret(p,f)]))),
      ...(urlKind(p.kind) ? {recent:await recent(p).list({url:p.config.url, key:(await secrets(p)).key})} : {})} })) },
    // 最近用过的连接: picking a recorded pair saves it as the service's Base URL and API Key together (the one save path), then
    // it is the latest. Every other field stays. Answers the saved row, like save.
    async useEndpoint({ id, entry, expectedRevision }) {
      const p = record(id); if (!urlKind(p.kind)) fail('INVALID_INPUT')
      const pair = await recent(p).take(entry)
      await api.save({id:p.id, kind:p.kind, label:p.label, config:{...p.config, url:pair.url}, secrets:{key:pair.key}, expectedRevision})
      await serial(() => recent(p).remember(pair)); changed()
      return (await api.list()).find(s => s.id === id)
    },
    // 添加一组: the saved {Base URL, API Key} of service `from` (itself when absent) joins this service's list under `label`,
    // without switching to it; the key goes from one credential to the other and never through the page.
    async addEndpoint({ id, from = id, label }) {
      const p = record(id), source = record(from)
      if (!urlKind(p.kind) || !urlKind(source.kind) || !source.config.url) fail('INVALID_INPUT')
      const pair = {url:source.config.url, key:(await secrets(source)).key || '', label}
      await serial(() => recent(p).remember(pair)); changed()
      return {recent:await recent(p).list({url:p.config.url, key:(await secrets(p)).key})}
    },
    async renameEndpoint({ id, entry, label }) { const p = record(id); await serial(() => recent(p).rename(entry, label)); changed(); return {recent:await recent(p).list()} },
    async forgetEndpoint({ id, entry }) { const p = record(id); await serial(() => recent(p).forget(entry)); changed(); return {recent:await recent(p).list()} },
    async clearEndpoints({ id }) { const p = record(id); await serial(() => recent(p).clear()); changed(); return {recent:[]} },
    save(input) { return serial(async () => {
      const before = get(), old = before.providers.find(p => p.id === input.id)
      if (old && (input.expectedRevision !== hash(old) || old.kind !== input.kind)) fail('REVISION_CONFLICT')
      if (!PROVIDER_ID.test(input.id)) fail('INVALID_INPUT')
      // Each step that can refuse says which step and what to change: the connection's own check names the field.
      let config
      try { config = providerConfig(input.kind,input.config) } catch (error) { failSaying('SERVICE_CONFIG_INVALID', '没有保存：' + error.message) }
      const next = { id:input.id, kind:input.kind, label:String(input.label || input.id).slice(0,160), config }
      const fields = providerKind(next.kind).fields.filter(f => f.secret), writes = [], c = credentials()
      if (old && old.config.url !== next.config.url && fields.some(f => !Object.hasOwn(input.secrets || {},f.key))) fail('INVALID_INPUT')
      if (Object.keys(input.secrets || {}).some(k => !fields.some(f => f.key === k))) fail('INVALID_INPUT')
      for (const f of fields) if (input.secrets?.[f.key] !== undefined) {
        const value = input.secrets[f.key], ref = credentialRef(next.id,f.key)
        if (!c && value === '') continue
        if (typeof value !== 'string' || value.length > 4096 || /[\r\n]/.test(value)) failSaying('API_KEY_INVALID', '没有保存：API Key 只能是一行，不超过 4096 个字符')
        if (!c) fail('CREDENTIALS_WRITE_FAILED')
        let state, previous
        try { state = await c.describe(ref); previous = (await c.resolve(ref))?.value } catch { fail('CREDENTIALS_WRITE_FAILED') }
        if (state?.writable === false) fail('CREDENTIALS_READ_ONLY')
        writes.push({ref,value,previous})
      }
      const applied = [], undo = async code => {
        let failed = false
        for (const w of applied.reverse()) try { if (w.previous) await c.set(w.ref,w.previous); else await c.unset(w.ref) } catch { failed = true }
        fail(failed ? 'ROLLBACK_FAILED' : code)
      }
      try { for (const w of writes) { applied.push(w); if (w.value) await c.set(w.ref,w.value); else await c.unset(w.ref) } } catch { await undo('CREDENTIALS_WRITE_FAILED') }
      try { await replace({ ...before, providers:[...before.providers.filter(p => p.id !== next.id), next] }) } catch { await undo('SETTINGS_WRITE_FAILED') }
      if (writes.length) { checks.delete(next.id); credentialEpochs.set(next.id,(credentialEpochs.get(next.id) || 0) + 1) }
      // Saved from here on: registering the service for synthesis and telling listeners are not the save, and a fault in
      // them is logged, not reported as a failed save (the row is there when the page reads it).
      try { api.sync(); changed() } catch (error) { warn?.('dsh-tavern-tts: saved service ' + next.id + ' not registered (' + (error?.code || error?.name || 'error') + ')') }
      return (await api.list()).find(p => p.id === next.id)
    }) },
    delete({ id, expectedRevision, force }) { return serial(async () => {
      const p = record(id); if (expectedRevision !== hash(p)) fail('REVISION_CONFLICT')
      if (!force && (await tts.inspectUsage(id)).some(u => u.unknown || u.count > 0)) fail('SERVICE_IN_USE')
      await replace({ ...get(), providers:get().providers.filter(p => p.id !== id) }); checks.delete(id); credentialEpochs.set(id,(credentialEpochs.get(id) || 0) + 1); api.sync(); changed()
      // Existing shared credential refs may still serve Tavern; phase 5 decides removal.
      return { deleted:true, credentialsRetained:true }
    }) },
    // the outcome is data, never a thrown error, so the provider's problem reaches the
    // form in plain words instead of the control route's generic REQUEST_FAILED.
    async test({id}) {
      const p = record(id), a = adapters[p.kind]; if (!a) fail('SERVICE_OFFLINE')
      const capabilities = registrations.get(p.id)?.capabilities
      const secret = await draftSecrets(p.kind, p.id), { error, ...result } = await check(p, secret)
      await noteWorking(p, result, secret, capabilities); remember(p, {...result, error})
      const ok = ['connected','reachable'].includes(result.status)
      return {ok, status:result.status, ...(result.message ? {message:result.message} : {}), voiceCount:result.voices.length, reachable:ok || result.status === 'not-ready',
        synthesisTested:result.synthesisTested === true, credentialScope:p.kind === 'qwen' ? 'models' : ['volcengine','openai-compatible'].includes(p.kind) && result.synthesisTested ? 'synthesis' : 'catalog'}
    },
    dispose() { validation.clear(); credentialEpochs.clear(); onlineLists.clear(); voiceSource?.dispose(); voiceSource = undefined; voiceRevision = undefined; for (const e of registrations.values()) e.dispose(); registrations.clear() },
  }
  return api
}
