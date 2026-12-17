// reusable binary judge. Providers receive only the serialized preview body.
import {check, shape, assertJson} from '../../packages/dsh-presentation-protocol/src/asset-pack-json.js'

import {selectJudgeRecall} from './stage-judge-recall.js'
import {judgeCapabilitiesForProtocol, DAMPER_PROVIDERS, DAMPER_KEY_REFS, DAMPER_KEY_NAME, buildPluginDecisionRequest, createDecisionClient, extractDecisionUsage, answerMapOf, damperEndpointUrl, fixedDamperUrl} from './narrative-damper.js'

export const JUDGE_PROVIDERS = DAMPER_PROVIDERS
export const JUDGE_KEY_REFS = DAMPER_KEY_REFS
export const JUDGE_KEY_NAME = DAMPER_KEY_NAME
export const JUDGE_RELEVANCE_THRESHOLD = 0.6
export const defaultJudgeConfig = () => ({enabled:true,provider:'unset',model:'',baseUrl:'',keyName:'',threshold:JUDGE_RELEVANCE_THRESHOLD,capPerKind:8,mediaPerKind:16,timeoutMs:1500,preamble:''})
export const judgeEnabled = config => !!config?.enabled && config.provider !== 'unset'
export function validateJudgeConfig(value) {
  assertJson(value)
  shape(value,Object.keys(defaultJudgeConfig()),[], '$.judge')
  const config = {...defaultJudgeConfig(),...value}
  const preset = JUDGE_PROVIDERS[value.provider]
  if (preset) {
    if (!Object.hasOwn(value,'model')) config.model = preset.model
    if (!Object.hasOwn(value,'keyName')) config.keyName = preset.keyName
  }
  check(typeof config.enabled === 'boolean','$.judge.enabled')
  check(['unset','decision',...Object.keys(JUDGE_PROVIDERS)].includes(config.provider),'$.judge.provider')
  for (const key of ['model','baseUrl','keyName','preamble']) check(typeof config[key] === 'string','$.judge.' + key)
  const shared = config.provider === 'unset' || config.provider === 'decision'
  check(shared || config.model.trim().length > 0,'$.judge.model')
  check(config.keyName === '' && shared || /^[A-Za-z_][A-Za-z0-9_]*$/.test(config.keyName),'$.judge.keyName')
  check(Number.isFinite(config.threshold) && config.threshold >= 0 && config.threshold <= 1,'$.judge.threshold')
  check(Number.isSafeInteger(config.capPerKind) && config.capPerKind >= 0 && config.capPerKind <= 300,'$.judge.capPerKind')
  check(Number.isSafeInteger(config.mediaPerKind) && config.mediaPerKind >= 1 && config.mediaPerKind <= 100,'$.judge.mediaPerKind')
  check(Number.isSafeInteger(config.timeoutMs) && config.timeoutMs >= 1 && config.timeoutMs <= 120000,'$.judge.timeoutMs')
  if (config.provider.endsWith('-compatible')) {
    let url
    try {url = new URL(config.baseUrl)} catch {}
    const loopback = url && (url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(url.hostname))
    check(url && (url.protocol === 'https:' || url.protocol === 'http:' && loopback) && !url.username && !url.password && !url.search && !url.hash,'$.judge.baseUrl')
  } else check(config.baseUrl === '', '$.judge.baseUrl')
  return config
}
// The old engine document only controls stage participation and recall policy.
export function stageJudgeConfig(stage,decision) {
  if (stage.provider === 'unset') return stage
  const {provider,model,baseUrl,keyName} = decision
  const timeoutMs = stage.timeoutMs === defaultJudgeConfig().timeoutMs ? JUDGE_PROVIDERS[provider].stageTimeoutMs ?? stage.timeoutMs : stage.timeoutMs
  return {...stage,provider,model,baseUrl,keyName,timeoutMs}
}
// Stage identifiers can exceed the Gemini question key limit of 64 ASCII characters.
const questionKey = (config,q,index) => JUDGE_PROVIDERS[config.provider].protocol === 'gemini' ? `q${index}` : q.id
function prepareRequests(config, {material, questions}) {
  if (!judgeEnabled(config) || !questions.length) return []
  if (!damperEndpointUrl(config)) return []
  const requests = []
  const {maxQuestions = 300,maxInputTokens} = JUDGE_PROVIDERS[config.provider]
  // UTF-8 bytes bound text token usage conservatively without a provider tokenizer.
  const budget = !maxInputTokens ? Infinity : maxInputTokens - (Array.isArray(material)
    ? material.reduce((sum,block) => sum + (block.type === 'text' ? Buffer.byteLength(block.text) : 512),0)
    : Buffer.byteLength(material))
  for (let i = 0; i < questions.length;) {
    const batch = []
    let remaining = budget
    while (i < questions.length && batch.length < maxQuestions) {
      const size = Buffer.byteLength(questions[i].text) + 32
      if (batch.length && size > remaining) break
      remaining -= size
      batch.push(questions[i++])
    }
    const request = buildPluginDecisionRequest(config,material,batch.map((q,index) => ({
      id:questionKey(config,q,index),type:'noul',instructions:q.text
    })))
    requests.push({...request,batch})
  }
  return requests
}
export function judgeRequests(config,input) {
  return prepareRequests(config,input).map(({url,body}) => ({method:'POST',url,contentType:'application/json',body,bytes:Buffer.byteLength(body,'utf8')}))
}
const error = code => Object.assign(new Error(code),{code})
// Published reference prices, not account billing; custom models/routes can have different rates.
function costEstimate(config,usage) {
  if (config.provider === 'gemini') return usage.input_tokens * 0.1 / 1e6
  if (config.provider === 'jev') return usage.input_tokens * 0.042 / 1e6
  if (config.model !== 'gpt-6-luna') return null
  const cached = usage.input_tokens_details?.cached_tokens || 0, writes = usage.input_tokens_details?.cache_write_tokens || 0
  const long = usage.input_tokens > 272000
  return ((Math.max(0,usage.input_tokens-cached-writes)*0.1 + cached*0.01 + writes*0.125)*(long ? 2 : 1) + usage.output_tokens*0.5*(long ? 1.5 : 1)) / 1e6
}
async function mediaReview(input,scores,config,prepareMedia,apiKey,signal,transport) {
  const candidates = input.questions.filter(q => q.media)
  if (!candidates.length) return null
  const selected = selectJudgeRecall(candidates,scores,{threshold:0,capPerKind:config.mediaPerKind})
  // Unreviewed media must not outrank a rejected finalist. Non-media retain their text scores.
  for (const q of candidates) scores.delete(q.id)
  const finalists = candidates.filter(q => selected.has(q.id))
  const blocks = [], pending = new Map()
  let cursor = 0
  async function worker() {
    while (cursor < finalists.length) {
      signal.throwIfAborted()
      const index = cursor++, {media} = finalists[index]
      const key = media.kind + ':' + media.sha256
      if (!pending.has(key)) pending.set(key,prepareMedia(media,apiKey,signal,config.provider === 'gemini-compatible'))
      blocks[index] = await pending.get(key)
    }
  }
  const before = performance.now()
  try {
    await Promise.all(Array.from({length:Math.min(8,finalists.length)},worker))
  } finally {
    transport.push({phase:'prepare',totalMs:performance.now()-before})
  }
  const material = [{type:'text',text:input.material}]
  const questions = finalists.map((q,index) => {
    const label = `[A${String(index+1).padStart(3,'0')}]`
    material.push({type:'text',text:`${label} ${q.caption}`},blocks[index])
    return {id:q.id,text:`Does asset ${label} fit this turn's story?`}
  })
  return {material,questions}
}
export function createEngineJudge({getConfig,prepareMedia,resolveConfig,credentials,fetch:send = globalThis.fetch,log = () => {}}) {
  const client = createDecisionClient({credentials,fetch:send})
  async function execute(input, config) {
    const requests = prepareRequests(config,input), start = performance.now()
    if (!requests.length) return {probabilities:null,code:'JUDGE_INACTIVE',latencyMs:0}
    const controller = new AbortController(), usage = {input_tokens:0,output_tokens:0}
    let timer, hasUsage = false, costEstimateUSD = 0, knownCost = true
    const transport = []
    const timeout = Promise.withResolvers()
    function arm(ms) {
      clearTimeout(timer)
      timer = setTimeout(() => {controller.abort();timeout.reject(error('JUDGE_TIMEOUT'))},ms)
    }
    arm(config.timeoutMs)
    const stats = code => ({kind:'engine-judge',provider:config.provider,model:config.model,count:input.questions.length,latencyMs:Math.round(performance.now()-start),code,transport,
      ...(hasUsage ? {usage:{...usage},costEstimateUSD:knownCost ? costEstimateUSD : null} : {})})
    try {
      const probabilities = await Promise.race([
        timeout.promise,
        (async () => {
          const apiKey = await client.resolveCredential(config)
          if (!apiKey) throw error('JUDGE_NO_KEY')
          async function run(requests,phase) {
            const batches = await Promise.all(requests.map(async request => {
              if (controller.signal.aborted) throw error('JUDGE_TIMEOUT')
              const sentAt = performance.now(), {protocol} = request
              let headersMs, headers
              const data = await client.sendOnce(request,apiKey,controller.signal,value => {
                headersMs = performance.now() - sentAt
                headers = value
              })
              const serverTimings = Object.fromEntries([...(headers?.get('server-timing') || '').matchAll(/([a-zA-Z0-9_-]+);dur=([\d.]+)/g)].map(match=>[match[1],Number(match[2])]))
              transport.push({phase,headersMs,totalMs:performance.now()-sentAt,modelOnlyMs:serverTimings.model ?? serverTimings.inference ?? null})
              if (data.usage) {
                hasUsage = true
                const tokens = extractDecisionUsage(data)
                const counts = {...data.usage,input_tokens:tokens.inputTokens,output_tokens:tokens.outputTokens}
                for (const key of ['input_tokens','output_tokens']) if (Number.isFinite(counts[key]) && counts[key] >= 0) usage[key] += counts[key]
                for (const {modality,tokens} of counts.input_tokens_by_modality || []) {
                  const rows = usage.input_tokens_by_modality ??= []
                  const row = rows.find(item => item.modality === modality)
                  if (row) row.tokens += tokens
                  else rows.push({modality,tokens})
                }
                const cost = costEstimate(config,counts)
                if (cost !== null && Number.isFinite(cost) && cost >= 0) costEstimateUSD += cost
                else knownCost = false
              }
              const {batch} = request
              const noul = protocol !== 'openai'
              const answers = answerMapOf(protocol,data)
              return batch.map((q,i) => {
                const answer = answers?.[questionKey(config,q,i)], probability = noul ? answer?.noul : answer?.probability
                if (answer?.type !== (noul ? 'noul' : 'predicate') || !Number.isFinite(probability) || probability < 0 || probability > 1) throw error('JUDGE_INVALID_RESPONSE')
                return [q.id,probability]
              })
            }))
            return new Map(batches.flat())
          }
          const scores = await run(requests,'text')
          const route = JUDGE_PROVIDERS[config.provider]
          if (!judgeCapabilitiesForProtocol(route.protocol).media) return scores
          // Cold transcodes and Files uploads have their own bounded window. Both decision
          // calls still share the original inference budget; an explicit custom deadline stays absolute.
          const remaining = config.timeoutMs - (performance.now()-start)
          if (remaining <= 0) throw error('JUDGE_TIMEOUT')
          const separatePreparation = config.timeoutMs === route.stageTimeoutMs
          if (separatePreparation) arm(60000)
          const review = await mediaReview(input,scores,config,prepareMedia,apiKey,controller.signal,transport)
          if (!review) return scores
          if (separatePreparation) arm(remaining)
          const reviewed = await run(prepareRequests(config,review),'media')
          for (const [id,probability] of reviewed) scores.set(id,probability)
          return scores
        })(),
      ])
      const result = stats('OK'); log(result)
      return {...result,probabilities}
    } catch (cause) {
      controller.abort()
      // Never expose provider bodies, transport errors, or credential values.
      const code = cause.code === 'DAMPER_INVALID_RESPONSE' ? 'JUDGE_INVALID_RESPONSE' : cause.code?.startsWith('DAMPER_') ? 'JUDGE_HTTP_ERROR' : cause.code
      const result = stats(['JUDGE_TIMEOUT','JUDGE_NO_KEY','JUDGE_HTTP_ERROR','JUDGE_INVALID_RESPONSE'].includes(code) ? code : 'JUDGE_ERROR')
      log(result)
      return {...result,probabilities:null}
    } finally {clearTimeout(timer)}
  }
  const config = resolveConfig || getConfig
  return {
    config,
    enabled:() => judgeEnabled(getConfig()),
    preview:(input,config = getConfig()) => ({id:'judge',title:'决策模型',requests:judgeRequests(config,input)}),
    async judge(input,snapshot) {return (await execute(input,snapshot ?? await config())).probabilities},
    async evaluate(input) {
      const result = await execute(input,await config())
      return {...result,probabilities:result.probabilities ? Object.fromEntries(result.probabilities) : null}
    },
    credentialStatus:client.credentialStatus, isReference:client.isReference, setKey:client.setKey,
    async test(config) {
      const saved = resolveConfig ? await resolveConfig() : getConfig()
      config ??= saved
      if (!JUDGE_PROVIDERS[config.provider]) return {ok:false,latencyMs:0,error:{code:'JUDGE_INACTIVE'}}
      const url = damperEndpointUrl(config)
      // Testing a draft must not retarget a stored credential to a new server.
      if (url !== fixedDamperUrl(JUDGE_PROVIDERS[config.provider]?.protocol) && !(saved.keyName === config.keyName && saved.provider === config.provider && damperEndpointUrl(saved) === url)) {
        return {ok:false,latencyMs:0,error:{code:'JUDGE_KEY_URL_MISMATCH',message:'请先保存此服务地址与密钥名称，再测试连接。'}}
      }
      const result = await execute({material:'A cat sleeps.',questions:[{id:'test',text:'Is a cat sleeping?'}]}, {...config,enabled:true})
      return {ok:result.probabilities !== null,latencyMs:result.latencyMs,...(result.probabilities === null ? {error:{code:result.code,message:result.code}} : {})}
    },
  }
}
