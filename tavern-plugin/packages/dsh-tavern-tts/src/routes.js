import { describeTtsError } from './core.js'
import { isSameOriginRequest } from './shared/request-origin.js'

// Connection owns login-cookie authentication for the shared /api carrier.
// Keep a stricter same-origin check here, including read-only sensitive actions.
export function sameOrigin(request) {
  // Connection's Fetch bridge deliberately uses http://dsh.internal, preserving Host.
  const host = request.headers.get('host') || new URL(request.url).host
  return isSameOriginRequest({ host, origin: request.headers.get('origin'), fetchSite: request.headers.get('sec-fetch-site') })
}
export function json(value, status = 200) { return Response.json(value, { status, headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'} }) }
// control requests carry whole reading presets on import (up to
// READING_ENTRY_LIMIT rows), so they get a larger, explicit bound; synthesis requests keep the small one.
export const BODY_LIMIT = 65536, CONTROL_BODY_LIMIT = 8 * 1024 ** 2
export async function body(request, limit = BODY_LIMIT) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw Object.assign(new Error(), {code:'INVALID_INPUT'})
  const reader = request.body?.getReader(); let size = 0; const chunks = []
  if (!reader) return {}
  try {
    while (true) { const {done,value} = await reader.read(); if (done) break; size += value.length; if (size > limit) throw Object.assign(new Error('BODY_TOO_LARGE'), {code:'BODY_TOO_LARGE'}); chunks.push(Buffer.from(value)) }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally { await reader.cancel().catch(() => {}) }
}
export function registerRoutes(ctx, prefix, dispatch, audio, jobs, samples) {
  ctx.inject(['connection'], child => {
    const connection = child.get('connection')
    child.effect(() => connection.fetch.register({ path:prefix + '/control', methods:['POST'], requestBody:'streaming', fetch:request => handleControl(request, dispatch, ctx.logger) }))
    if (jobs) {
      child.effect(() => connection.fetch.register({ path:prefix + '/synthesis', methods:['POST'], requestBody:'streaming', fetch:request => handleSynthesis(request,jobs) }))
      child.effect(() => connection.fetch.register({ path:prefix + '/synthesis/status', methods:['GET','DELETE'], requestBody:'buffered', fetch:request => handleSynthesis(request,jobs) }))
    }
    if (audio) child.effect(() => connection.fetch.register({ path:prefix + '/audio', methods:['GET'], requestBody:'buffered', fetch:async request => {
      if (!sameOrigin(request)) return json({error:'FORBIDDEN'},403)
      try { const bytes = await audio(new URL(request.url).searchParams.get('ticket')); return new Response(bytes,{headers:{'Content-Type':'audio/wav','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}}) }
      catch { return json({error:'AUDIO_GONE'},410) }
    } }))
    // an official provider sample already in the host's sample cache (fishSample
    // control); this route only reads the cache, it never downloads.
    if (samples) child.effect(() => connection.fetch.register({ path:prefix + '/sample', methods:['GET'], requestBody:'buffered', fetch:request => handleSample(request,samples) }))
  })
}
export async function handleSample(request, samples) {
  if (!sameOrigin(request)) return json({error:'FORBIDDEN'},403)
  try { const {bytes,mime} = await samples.read(new URL(request.url).searchParams.get('key')); return new Response(bytes,{headers:{'Content-Type':mime,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'}}) }
  catch { return json({error:'SAMPLE_UNAVAILABLE'},404) }
}
export async function handleSynthesis(request, jobs) {
  if (!sameOrigin(request)) return json({error:'FORBIDDEN'},403)
  // DSH 0.1.5 has one authenticated browser administrator, not user accounts.
  const principal = 'dsh-browser', query = new URL(request.url).searchParams, requestId = query.get('requestId')
  try {
    if (request.method === 'GET') return json(query.get('wait') === '1' ? await jobs.wait(requestId,principal,request.signal,{stream:query.get('stream') === '1'}) : jobs.poll(requestId,principal))
    if (request.method === 'DELETE') return json(jobs.cancel(requestId,principal))
    const input = await body(request)
    return json(jobs.submit(input.input,{principal,scope:input.scope,priority:input.priority}),202)
  } catch (e) { const code = /^[A-Z_]+$/.test(e.code || '') ? e.code : 'INVALID_INPUT'; return json({error:code,message:describeTtsError(code)},code === 'FORBIDDEN' ? 403 : code === 'JOB_GONE' ? 410 : 400) }
}
// The control methods dispatched by src/index.js control(); a request naming anything else is logged as '-'.
export const CONTROL_METHODS = new Set(['getEnabled','setEnabled','reading','setReading','capabilities','settings','services','voiceServices','providerKinds','listRecommendedFishVoices','validateFishVoice','searchFishVoices','searchPresetVoices','fishSample','voicePilot','voiceSynth','voiceSynthExport','credentialNames','voiceModelStatus','validateVoiceModel','listOnlinePresetVoices','probeService','providerVoices','listModels','listVoices','saveService','deleteService','useEndpoint','addEndpoint','renameEndpoint','forgetEndpoint','clearEndpoints','modelEndpoints','serviceUsage','testService','voicePresets','saveVoicePreset','deleteVoicePreset','importVoicePresets','voices','catalog','health','cache','clearCache','deleteCacheEntry','saveCacheSettings','readingPresets','readingPreset','editReading','mergeReadings','createReadingPreset','renameReadingPreset','deleteReadingPreset','setActiveReadingPreset','exportReadingPreset','importReadingPreset'])
const LOGGED_NAMES = new Set(['Error','TypeError','SyntaxError','RangeError'])
// The 语音后端 page's own steps, named in the sentence of a failure that has none of its own: 「配音请求失败…检查服务状态」
// is about speaking a line and sent the player to the wrong place.
const CONTROL_STEPS = {saveService:'保存语音服务', deleteService:'删除语音服务', probeService:'测试连接', testService:'测试连接', useEndpoint:'切换网址',
  addEndpoint:'记下网址', renameEndpoint:'改网址名称', forgetEndpoint:'删除网址记录', clearEndpoints:'清空网址记录', setEnabled:'开关语音', saveCacheSettings:'保存缓存设置',
  saveVoicePreset:'保存声音', deleteVoicePreset:'删除声音', importVoicePresets:'导入声音', setReading:'保存朗读设置'}
export async function handleControl(request, dispatch, logger = console) {
  if (!sameOrigin(request)) return json({error:'FORBIDDEN'},403)
  let method
  try { const input = await body(request, CONTROL_BODY_LIMIT); method = input.method; return json(await dispatch(input.method, input.args || {})) }
  catch (e) {
    const code = /^[A-Z_]+$/.test(e.code || '') ? e.code : 'REQUEST_FAILED', text = describeTtsError(code)
    const step = typeof method === 'string' && Object.hasOwn(CONTROL_STEPS, method) ? CONTROL_STEPS[method] : null
    // Trusted identifiers only, never e.message: JSON.parse and provider errors can echo request text or keys.
    // An unknown code's text echoes the code itself, so the log uses the generic text instead; an unexpected error also
    // logs where it was thrown (file:line, no data), so a player's log names the step.
    const message = text.includes(code) ? describeTtsError('-') : text
    const at = code === 'REQUEST_FAILED' && String(e?.stack || '').split('\n').slice(1).map(line => line.match(/([\w.-]+\.m?js):(\d+)/)).find(Boolean)
    logger.warn('[tts control] method=%s code=%s name=%s message=%s%s', typeof method === 'string' && CONTROL_METHODS.has(method) ? method : '-', code, LOGGED_NAMES.has(e.name) ? e.name : '-', message, at ? ' at=' + at[1] + ':' + at[2] : '')
    // A step's failure without a sentence of its own names the step and the code; an unexpected fault also where it happened.
    const said = typeof e.userMessage === 'string' ? e.userMessage : !step || !text.includes(code) ? text
      : '「' + step + '」没有完成（' + code + (at ? '，' + at[1] + ':' + at[2] : '') + '）。' + (code === 'REQUEST_FAILED' ? '这是 DSH 自己的错误，请把这句话发给开发者。' : '')
    return json({error:code,message:said},400)
  }
}

// Management stays available when the consumer service is disabled. Connection
// authenticates this same-origin stream just like the control endpoints.
// A comment line every 30 s keeps the otherwise silent stream from being cut as idle.
export function registerEnabledRoute(ctx, state) {
  ctx.inject(['connection'], child => {
    const streams = new Set()
    child.effect(() => () => { for (const close of streams) close() })
    child.effect(() => child.get('connection').fetch.register({
      path:'/api/dsh-tts/v1/enabled', methods:['GET'], requestBody:'buffered',
      fetch(request) {
        if (!sameOrigin(request)) return json({error:'FORBIDDEN'},403)
        let close
        const stream = new ReadableStream({
          start(controller) {
            const send = enabled => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({enabled}) + '\n\n'))
            const unsubscribe = state.subscribe(send)
            const heartbeat = setInterval(() => controller.enqueue(new TextEncoder().encode(':\n\n')),30e3)
            close = (end = true) => {
              if (!streams.delete(close)) return
              clearInterval(heartbeat); unsubscribe(); request.signal.removeEventListener('abort',close); if (end) controller.close()
            }
            streams.add(close); request.signal.addEventListener('abort',close,{once:true})
            if (request.signal.aborted) close(); else send(state.get())
          },
          cancel() { close(false) },
        })
        return new Response(stream,{headers:{'Content-Type':'text/event-stream','Cache-Control':'private, no-store'}})
      },
    }))
  })
}
