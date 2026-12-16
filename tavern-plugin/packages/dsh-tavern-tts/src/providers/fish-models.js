// Provider-owned verified billing data. Unknown identifiers are never classified as free.
export const FISH_DEFAULT_MODEL = 's3-pro-free'
export const FISH_MODELS = Object.freeze([
  {id:'s3-pro-free',label:'S3 Pro Free',billing:'free',voiceDirections:true},
  {id:'s3-pro',label:'S3 Pro',billing:'paid',voiceDirections:true},
  {id:'s2.1-pro-free',label:'S2.1 Pro Free（已由 S3 Pro Free 替代）',billing:'free',voiceDirections:true},
  {id:'s2.1-pro',label:'S2.1 Pro',billing:'paid'},
  // `label` names the model alone (the paid-preview dialog says it); `hint` follows it in settings.
  {id:'drama-3',label:'Drama 3',hint:'支持方括号内自然语言指示',billing:'paid',voiceDirections:true},
])
// Lines the Fish cloud synthesizes at once for one service: its free tier takes up to five; three keep a margin for a
// shared key and still let the stage's lookahead outpace reading.
export const FISH_CLOUD_CONCURRENCY = 3
export const FISH_CLOUD_URL = 'https://api.fish.audio'
export const isFishCloud = config => (config?.url || FISH_CLOUD_URL).replace(/\/+$/, '') === FISH_CLOUD_URL
// The saved Fish service that stands for the local Drama 3 worker (语音后端「本地 Drama3」). Its Base URL can be switched to the
// cloud and back (ops tts drama3), so a copy that has its own worker finds it by this id, not by the address it holds now.
export const DRAMA3_LOCAL_SERVICE_ID = 'fish-local'
export const fishModel = id => FISH_MODELS.find(model => model.id === id) || {id,label:id,billing:'unknown'}
const pricesPerMillionBytes = { 's3-pro':15, 's3-pro-free':0, 's2.1-pro':15, 's2-pro':15, s1:15, 's2.1-pro-free':0, 'drama-3':50 }
export const fishPricePerMillionBytes = (id, now = Date.now()) => id === 'drama-3' && now < Date.parse('2026-12-01T08:00:00Z') ? 10 : pricesPerMillionBytes[id]
export function fishModelId(value = FISH_DEFAULT_MODEL) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value)) throw new Error('Invalid Fish model identifier')
  return value
}
