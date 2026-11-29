// Use accepted forward playback only; historical replay must not make a track stale.
// The recent rounds a track's starts are counted over; how many starts make it played too much is the 生成策略's (music.stale,
// auto-cast-priority.js AUTO_CAST_LEVELS; null: never).
export const musicFreshness = Object.freeze({ recentRounds: 12 })

export function musicIsStale({starts = 0} = {}, stale) {
  return stale !== null && starts >= stale
}

export const automaticMusicOrigin = 'dsh.auto-music'
export const automaticMusicCue = '这是后台生成完成的候选曲。若仍符合当前场景，且尚未开始播放，等到下一处适合换曲的段落再用 music.set；不要打断合适的当前曲或追补已经过去的场景。'

const trackKey = ref => JSON.stringify([ref.packId, ref.assetId])
export const isCardGeneratedMusic = (row, packId) => row.ref.packId === packId && row.asset.extensions?.[automaticMusicOrigin]?.generated === true

// Count attempts, not delivered tracks: an uncertain or failed response can still have cost money.
export const musicSpendWindow = Object.freeze({ms:24 * 60 * 60 * 1000, total:8, perCard:2})
export function reserveMusicAttempt(previous, cardPath, now) {
  const recent = (previous || []).filter(row => now - row.at < musicSpendWindow.ms)
  if (recent.length >= musicSpendWindow.total || recent.filter(row => row.cardPath === cardPath).length >= musicSpendWindow.perCard) return null
  return [...recent, {cardPath, at:now}]
}
export function recentMusicStarts(records) {
  const counts = new Map()
  const recent = records.slice(-musicFreshness.recentRounds)
  const carried = recent[0]?.baseline?.music
  let last = carried ? trackKey(carried) : null
  for (const record of recent) for (const {state} of record.entries) {
    const key = state.music ? trackKey(state.music) : null
    if (key && key !== last) counts.set(key, (counts.get(key) || 0) + 1)
    last = key
  }
  return ref => ({starts:counts.get(trackKey(ref)) || 0})
}

export function chooseAutomaticMusic({ suitable, usage, current, nearest, reason, stale, signature }) {
  const fallback = current ?? nearest ?? suitable[0] ?? null
  if (reason === 'signature') {
    const reusable = suitable.find(ref => signature.tracks.has(trackKey(ref)) && !musicIsStale(usage(ref), stale))
    return reusable ? {reuse:reusable} : {fallback, generate:signature.open > 0}
  }
  const reusable = suitable.find(ref => !musicIsStale(usage(ref), stale))
  if (reusable) return {reuse:reusable}
  const generate = reason === 'missing' ? suitable.length === 0
    : reason === 'overused' && suitable.length > 0
  return {fallback, generate}
}

export function musicSignature(music, packId, target) {
  const tracks = new Set(music.filter(row => isCardGeneratedMusic(row, packId)).map(row => trackKey(row.ref)))
  return {tracks, open:Math.max(0, target - tracks.size)}
}

const requestFields = {name:48, mood:80, style:120, tone:120, directorNote:240, variation:120}
export const automaticMusicTool = {
  name:'request_stage_music',
  description:'按自动 BGM 策略申请一首器乐（按次计费），供之后演出使用。例：夜巡只有一首合适旧曲、且已播太多：reason 用 overused，suitableTracks 填旧曲编号，keywords 填「夜巡」等新曲的出场线索。每轮最多一首。',
  parameters:{type:'object', additionalProperties:false, required:['reason','name','mood','style','tone','directorNote','keywords','suitableTracks'], properties:{
    reason:{type:'string', enum:['missing','overused','signature'], description:'signature：本卡标志场面，需继续用的本卡主题，且还有名额；有临时旧曲也可以申请。missing：缺合适旧曲。overused：合适旧曲都已过用。'},
    ...Object.fromEntries(Object.entries(requestFields).map(([key, maxLength]) => [key, {type:'string', minLength:1, maxLength}])),
    name:{type:'string', minLength:1, maxLength:48, description:'简洁中文曲名，不写用途、情绪标签或 AI 后缀。例：雨夜留声。'},
    keywords:{type:'array', description:'新曲将来在正文里出现什么词时可召回，不写用来判断复用的旧曲编号。', minItems:1, maxItems:6, items:{type:'string', minLength:1, maxLength:30}},
    suitableTracks:{type:'array', description:'照抄曲名后方括号里的编号，不写曲名。signature 只填贴合的「本卡生成」曲；missing/overused 填所有贴合的曲。没有则填 []。', items:{type:'string', minLength:1, maxLength:30}},
  }},
}

export function readAutomaticMusicRequest(args) {
  if (!args || typeof args !== 'object' || !automaticMusicTool.parameters.properties.reason.enum.includes(args.reason)) return null
  const valid = (value, max) => typeof value === 'string' && value.trim() && [...value].length <= max && !/[\p{Cc}]/u.test(value)
  if (!Array.isArray(args.keywords) || args.keywords.length < 1 || args.keywords.length > 6 || args.keywords.some(word => !valid(word,30))) return null
  if (!Array.isArray(args.suitableTracks) || args.suitableTracks.some(handle => !valid(handle,30))) return null
  const request = {reason:args.reason, keywords:[...new Set(args.keywords.map(word => word.trim()))], suitableTracks:[...new Set(args.suitableTracks.map(handle => handle.trim()))]}
  for (const [key,max] of Object.entries(requestFields)) {
    if (key === 'variation' && args[key] === undefined) continue
    if (!valid(args[key], max)) return null
    request[key] = args[key].trim()
  }
  return request
}

const normalize = text => text.normalize('NFKC').trim().replace(/\s+/g, ' ')
export function automaticMusicPrompt({ mood, style, tone, variation }) {
  return [
    'Compose original, loopable instrumental background music for a dialogue-driven scene. No singing, humming, speech, crowd voices, or sound effects. Keep dynamics controlled and make the loop transition unobtrusive.',
    `Mood: ${normalize(mood)}. Style: ${normalize(style)}. Story tone: ${normalize(tone)}.`,
    ...(variation ? [`Variation: ${normalize(variation)}.`] : []),
  ].join(' ')
}
