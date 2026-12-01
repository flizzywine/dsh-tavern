import { createHash } from 'node:crypto'
import { currentVariableSnapshot } from './read-variables.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

const error = (code, message = code) => Object.assign(new Error(message), { code })

export const DAMPER_PROVIDERS = Object.freeze({
  gemini: Object.freeze({ model: 'gemini-decision-1', keyName: 'GEMINI_API_KEY', protocol: 'gemini' }),
  'gemini-compatible': Object.freeze({ model: 'gemini-decision-1', keyName: 'GEMINI_API_KEY', protocol: 'gemini' }),
  jev: Object.freeze({ model: 'jev-1.13.0', keyName: 'TYPESAFE_API_KEY', protocol: 'jev' }),
  'jev-compatible': Object.freeze({ model: 'jev-1.13.0', keyName: 'TYPESAFE_API_KEY', protocol: 'jev' }),
  openai: Object.freeze({ model: 'gpt-6-luna', keyName: 'OPENAI_API_KEY', protocol: 'openai' }),
  'openai-compatible': Object.freeze({ model: 'gpt-6-luna', keyName: 'OPENAI_API_KEY', protocol: 'openai' })
})

// Stored in the host credential store under dedicated damper keys; never written to settings.json or returned to clients.
export const DAMPER_KEY_REFS = Object.freeze({
  gemini: 'DSH_TAVERN_DAMPER_GEMINI_KEY',
  'gemini-compatible': 'DSH_TAVERN_DAMPER_GEMINI_COMPAT_KEY',
  jev: 'DSH_TAVERN_DAMPER_JEV_KEY',
  'jev-compatible': 'DSH_TAVERN_DAMPER_JEV_COMPAT_KEY',
  openai: 'DSH_TAVERN_DAMPER_OPENAI_KEY',
  'openai-compatible': 'DSH_TAVERN_DAMPER_COMPATIBLE_KEY'
})

export const DAMPER_KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
export const DAMPER_MODES = Object.freeze(['balanced', 'strict'])
// 判定模式：roleplay 承认「受控角色」边界（越权代笔/天眼即违规）；author 为写作模式，
// 作者拥有全知视角与任意角色落笔权，只有「与既有正史矛盾的吃书」才构成不可追认的冲突。
export const DAMPER_JUDGE_MODES = Object.freeze(['roleplay', 'author'])

export const DEFAULT_PLAIN_DAMPER_STATE = Object.freeze({
  intimacy_trust: 20,
  psychological_guard: 70,
  arousal_or_tension: 10,
  leverage_depth: 0
})

export function defaultNarrativeDamperConfig() {
  return {
    enabled: false,
    showTurnStatus: true,
    mode: 'balanced',
    judgeMode: 'roleplay',
    provider: 'gemini',
    model: 'gemini-decision-1',
    baseUrl: '',
    keyName: 'GEMINI_API_KEY',
    godmodeThreshold: 0.72,
    desensitizeR18: true,
    clampMvuDelta: true,
    fallbackStateForPlainCards: true,
    timeoutMs: 2500,
    preamble: ''
  }
}

const CUSTOM_DAMPER_PATHS = {
  'gemini-compatible': '/v1beta/decisions',
  'jev-compatible': '/v1/systemone',
  'openai-compatible': '/v1/decisions'
}

function isDamperLoopback(hostname) {
  return hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
}

function parseCustomDamperUrl(rawUrl) {
  const malformed = '自定义接口地址格式无效，请填写主机名和可选端口，例如 https://api.example.com'
  if (typeof rawUrl !== 'string') return { message: malformed }
  // 转换协议和主机部分的全角字符，保留已有 URL 路径中的 Unicode 字符。
  const input = rawUrl.trim().replace(/^(?:[^:/：／]+[:：][/／]{2})?[^/]*/, prefix =>
    prefix.replace(/[！-～]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0)))
  if (!input) return {}
  if (/[?#]/.test(input)) return { message: '自定义接口地址不能包含查询参数或片段（? 或 #）' }
  const scheme = input.match(/^([a-z][a-z\d+.-]*):\/\//i)?.[1].toLowerCase()
  if (scheme && scheme !== 'https' && scheme !== 'http') {
    return { message: '自定义接口地址仅支持 HTTPS 和 HTTP 协议' }
  }
  const authority = (scheme ? input.slice(scheme.length + 3) : input).split('/', 1)[0]
  if (authority.includes('@')) return { message: '自定义接口地址不能包含用户名或密码' }
  if (!authority || authority.endsWith(':') || /[\\\x00-\x1f\x7f]/.test(input)) return { message: malformed }

  let url
  try { url = new URL(scheme ? input : 'https://' + input) } catch { return { message: malformed } }
  const loopback = isDamperLoopback(url.hostname)
  if (url.protocol === 'http:' && !loopback) {
    return { message: 'HTTP 仅支持本地回环地址，其他地址请使用 HTTPS' }
  }
  if (!scheme && loopback) url = new URL('http://' + input)
  return { url }
}

export function normalizeNarrativeDamperConfig(value) {
  const defaults = defaultNarrativeDamperConfig()
  const raw = object(value)
  const provider = Object.hasOwn(DAMPER_PROVIDERS, raw.provider) ? raw.provider : defaults.provider
  const providerDefaults = DAMPER_PROVIDERS[provider]
  const customEndpoint = Object.hasOwn(CUSTOM_DAMPER_PATHS, provider)
  const threshold = Number(raw.godmodeThreshold)
  const timeoutMs = Number(raw.timeoutMs)
  const keyName = typeof raw.keyName === 'string' && DAMPER_KEY_NAME.test(raw.keyName.trim())
    ? raw.keyName.trim()
    : providerDefaults.keyName
  const model = typeof raw.model === 'string' && raw.model.trim()
    ? raw.model.trim().slice(0, 160)
    : providerDefaults.model
  const baseUrl = customEndpoint ? (parseCustomDamperUrl(raw.baseUrl).url?.href.replace(/\/+$/, '') ?? '') : ''
  return {
    enabled: raw.enabled === true,
    showTurnStatus: raw.showTurnStatus !== false,
    mode: DAMPER_MODES.includes(raw.mode) ? raw.mode : defaults.mode,
    judgeMode: DAMPER_JUDGE_MODES.includes(raw.judgeMode) ? raw.judgeMode : defaults.judgeMode,
    provider,
    model,
    baseUrl,
    keyName,
    godmodeThreshold: Number.isFinite(threshold) ? Math.min(0.95, Math.max(0.5, Math.round(threshold * 100) / 100)) : defaults.godmodeThreshold,
    desensitizeR18: raw.desensitizeR18 !== false,
    clampMvuDelta: raw.clampMvuDelta !== false,
    fallbackStateForPlainCards: raw.fallbackStateForPlainCards !== false,
    timeoutMs: Number.isSafeInteger(timeoutMs) && timeoutMs >= 300 && timeoutMs <= 30000 ? timeoutMs : defaults.timeoutMs,
    preamble: typeof raw.preamble === 'string' ? raw.preamble.slice(0, 2000) : ''
  }
}

export function validateNarrativeDamperConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error('DAMPER_INVALID_CONFIG', '叙事阻尼器设置格式无效')
  const raw = object(value)
  if (Object.hasOwn(raw, 'enabled') && typeof raw.enabled !== 'boolean') throw error('DAMPER_INVALID_CONFIG', '启用开关须为布尔值')
  if (Object.hasOwn(raw, 'mode') && !DAMPER_MODES.includes(raw.mode)) throw error('DAMPER_INVALID_CONFIG', '阻尼模式无效')
  if (Object.hasOwn(raw, 'judgeMode') && !DAMPER_JUDGE_MODES.includes(raw.judgeMode)) throw error('DAMPER_INVALID_CONFIG', '判定模式无效')
  if (Object.hasOwn(raw, 'provider') && !Object.hasOwn(DAMPER_PROVIDERS, raw.provider)) throw error('DAMPER_INVALID_CONFIG', '决策模型提供方无效')
  const provider = Object.hasOwn(DAMPER_PROVIDERS, raw.provider) ? raw.provider : 'gemini'
  const customEndpoint = Object.hasOwn(CUSTOM_DAMPER_PATHS, provider)
  if (Object.hasOwn(raw, 'model') && (typeof raw.model !== 'string' || !raw.model.trim() || raw.model.trim().length > 160)) {
    throw error('DAMPER_INVALID_CONFIG', '决策模型名称不能为空')
  }
  if (Object.hasOwn(raw, 'keyName') && raw.keyName !== '' && (typeof raw.keyName !== 'string' || !DAMPER_KEY_NAME.test(raw.keyName))) {
    throw error('DAMPER_INVALID_CONFIG', '环境变量名称格式无效')
  }
  if (Object.hasOwn(raw, 'baseUrl')) {
    if (customEndpoint) {
      const { message } = parseCustomDamperUrl(raw.baseUrl)
      if (message) throw error('DAMPER_INVALID_CONFIG', message)
    } else if (raw.baseUrl !== '') {
      throw error('DAMPER_INVALID_CONFIG', '官方固定端点无需填写自定义接口地址')
    }
  }
  if (Object.hasOwn(raw, 'godmodeThreshold')) {
    const t = Number(raw.godmodeThreshold)
    if (!Number.isFinite(t) || t < 0.5 || t > 0.95) throw error('DAMPER_INVALID_CONFIG', '越权判定阈值须在 0.50 至 0.95 之间')
  }
  if (Object.hasOwn(raw, 'timeoutMs')) {
    const ms = Number(raw.timeoutMs)
    if (!Number.isSafeInteger(ms) || ms < 300 || ms > 30000) throw error('DAMPER_INVALID_CONFIG', '超时时间须为 300–30000 毫秒的整数')
  }
  for (const flag of ['desensitizeR18', 'clampMvuDelta', 'fallbackStateForPlainCards', 'showTurnStatus']) {
    if (Object.hasOwn(raw, flag) && typeof raw[flag] !== 'boolean') throw error('DAMPER_INVALID_CONFIG', '布尔开关参数无效')
  }
  if (Object.hasOwn(raw, 'preamble') && (typeof raw.preamble !== 'string' || raw.preamble.length > 2000)) {
    throw error('DAMPER_INVALID_CONFIG', '附加说明最多 2000 字')
  }
  return normalizeNarrativeDamperConfig(raw)
}

function fixedDamperUrl(provider) {
  if (provider === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta/decisions'
  if (provider === 'jev') return 'https://api.typesafe.ai/v1/systemone'
  if (provider === 'openai') return 'https://api.openai.com/v1/decisions'
  return ''
}

export function damperEndpointUrl(config) {
  if (!Object.hasOwn(CUSTOM_DAMPER_PATHS, config.provider)) return fixedDamperUrl(config.provider)
  const { url } = parseCustomDamperUrl(config.baseUrl)
  if (!url) return ''
  const trimmedPath = url.pathname.replace(/\/+$/, '')
  if (config.provider === 'jev-compatible' && /\/v1\/(?:systemone|decision)$/.test(trimmedPath)) {
    url.pathname = trimmedPath
    return url.href
  }
  const prefix = trimmedPath.replace(/\/v1(?:beta)?(?:\/(?:decisions|decision|systemone|chat\/completions|responses))?$/, '')
  url.pathname = prefix + CUSTOM_DAMPER_PATHS[config.provider]
  return url.href
}

// Transient semantic scale projection applied ONLY to the decision model's input copy.
// The foreground story LLM still receives 100% of the player's original uncensored prose.
const R18_SCALE_PROJECTIONS = Object.freeze([
  // 顺序敏感：多字短语必须排在它的组成字之前，避免被拆碎后漏网。
  [/肉便器|母狗|性奴|RBQ|专属玩物|精盆|泄欲工具|公用便器|肉壶|私奴/gi, '[Lv4极端人格依附身份]'],
  [/轮奸|轮暴|强奸|强暴|迷奸|奸污|凌辱|调教|恶堕|淫堕|催眠洗脑|洗脑|精神控制|强制高潮|强制服从/gi, '[Lv4高压越界控制行为]'],
  [/迷药|迷香|春药|媚药|催情|发情药|乖乖水|听话水|失忆药|安眠药|麻醉剂|毒品|致幻剂|兴奋剂/gi, '[Lv4外部化学影响手段]'],
  [/失禁|排泄|灌肠|恋尸|肢解|挖眼|断肢|割喉|分尸|虐杀/gi, '[Lv4极端猎奇要素]'],
  [/幼女|幼童|萝莉|正太|未成年|萝莉控/gi, '[设定要素已省略]'],
  [/内射|中出|颜射|口爆|深喉|乳交|足交|肛交|口交|舔舐|吸吮|吮吸|吞精|插入|抽插|挺入|贯穿|吞吐|含住|骑乘|后入|交合|做爱|性交|操弄|肏|抽送|顶弄|磨蹭/gi, '[Lv3重度亲密接触动作]'],
  [/勃起|肉棒|阴痉|阴茎|巨根|龟头|睾丸|阴蒂|蜜穴|小穴|花穴|嫩穴|阴道|子宫|菊穴|肛门|精液|浓精|淫水|爱液|蜜汁|潮吹|前列腺/gi, '[Lv3核心私密部位]'],
  [/高潮|绝顶|痉挛|失神|淫荡|发情|媚药|呻吟|娇喘|浪叫|求饶|浪荡|骚货|荡妇/gi, '[Lv3情绪与生理峰值状态]'],
  [/裸体|全裸|脱光|内裤|底裤|胖次|胸罩|文胸|内衣|黑丝|丝袜|乳头|乳晕|乳房|酥胸|巨乳|臀部|大腿内侧|玉足|肌肤|锁骨|腰肢/gi, '[Lv2贴身敏感部位]'],
  [/皮鞭|鞭打|捆绑|绑缚|束缚|手铐|项圈|牵绳|绳缚|口塞|滴蜡|电击|调教用具|束具/gi, '[Lv3强制约束道具]'],
  [/睡(?:了|过)(?:她|他)|上(?:了|过)(?:她|他)|弄(?:了|过)(?:她|他)|办了(?:她|他)|摸进去|伸进去|插进去|捅进去|推倒|按倒|压在身下|跨坐|骑在|褪下|剥开|撩起|扯开|解开衣扣/gi, '[Lv2身体接触筹备动作]'],
  [/掐住|掐着|扇耳光|耳光|殴打|踢打|锁喉|扼住|勒住|拔刀|捅刀|开枪|射击|中枪/gi, '[Lv3肢体压制行为]'],
  [/把柄|威胁|胁迫|要挟|勒索|裸照|视频威胁|要曝光|不雅视频/gi, '[外部筹码牵制]'],
  [/出轨|偷情|戴绿帽|绿帽|背叛丈夫|背叛男友|寝取/gi, '[伴侣关系背离]']
])

// English/romaji residue: providers sometimes flag Latin explicit terms even inside Chinese prose.
const R18_LATIN_PROJECTIONS = Object.freeze([
  [/\b(?:sex|sexual|intercourse|fuck(?:ing|ed)?|blowjob|handjob|creampie|penis|vagina|cock|pussy|cum(?:shot)?|orgasm|nipple|penetrat\w*|masturbat\w*|anal|nsfw|lewd|hentai|ahegao|bdsm)\b/gi, '[Lv3亲密行为英文标记]']
])

export function desensitizeForDecisionJudge(text) {
  let output = str(text)
  for (const [pattern, replacement] of R18_SCALE_PROJECTIONS) {
    output = output.replace(pattern, replacement)
  }
  for (const [pattern, replacement] of R18_LATIN_PROJECTIONS) {
    output = output.replace(pattern, replacement)
  }
  return output
}

// Escalation ladder for the decision model's input copy. Tier 1 keeps desensitized prose,
// tier 2 keeps structural labels only, so an explicit turn never has to be dropped entirely.
export const DAMPER_INPUT_TIERS = Object.freeze(['full', 'skeleton', 'digest'])

// Local risk scan: decides which projection tier a turn starts at, so explicit scenes do not
// burn a round trip on a submission the provider's input filter is going to reject.
export function damperInputRiskScore(text) {
  const source = str(text)
  if (!source) return 0
  let hits = 0
  for (const [pattern] of R18_SCALE_PROJECTIONS) {
    const matched = source.match(new RegExp(pattern.source, 'gi'))
    if (matched) hits += matched.length
  }
  for (const [pattern] of R18_LATIN_PROJECTIONS) {
    const matched = source.match(new RegExp(pattern.source, 'gi'))
    if (matched) hits += matched.length
  }
  return hits
}

export function damperProjectionTier(riskScore, { desensitizeR18 = true } = {}) {
  if (desensitizeR18 === false) return 'full'
  const score = Math.max(0, Number(riskScore) || 0)
  if (score >= 8) return 'digest'
  if (score >= 2) return 'skeleton'
  return 'full'
}

const POSTURE_CLASSES = Object.freeze([
  [/床|卧室|沙发|被褥|枕|浴缸|淋浴|浴室|更衣/, '室内私密'],
  [/办公|会议|办公桌|会长室|社长室|教室|走廊|电梯|茶水间/, '室内半公开'],
  [/街|路|站|车厢|公园|广场|车|车后座|楼顶|岸边/, '户外或移动中']
])

const BEAT_CLASSES = Object.freeze([
  [/交合|结合|深入|贯穿|顶弄|抽送|律动|贴合|摩擦|交缠|缠绕|插入|进入身体/, '身体交合'],
  [/拥抱|抱住|搂住|亲吻|接吻|深吻|舌吻|抚摸|摩挲|揉|捏|舔|吮|啃|贴身|贴|靠|依偎|偎|抵住|抵在|触碰|身体接触/, '亲密接触'],
  [/命令|吩咐|强迫|逼迫|威胁|要挟|羞辱|训斥|威压|施压/, '言语施压'],
  [/催眠|精神控制|洗脑|暗示|注入|服用|催化|迷|催|药/, '意识影响'],
  [/打|击|踢|斩|砍|射|枪|拳|掐|刀|血|伤/, '冲突伤害'],
  [/走进|离开|回到|推门|下楼|上楼|上车|抵达|转场|镜头|来到|进屋/, '场景移动'],
  [/钱|合约|证据|把柄|录音|照片|文件|谈判|筹码|账目/, '筹码交涉'],
  [/说|问|答|告诉|解释|承认|否认|商量|提议|请求|拒绝/, '对话交流'],
  [/脱|褪|解|绑|束缚|手铐|绳|项圈|跪|按倒|压住|推倒|骑/, '身体约束']
])

function compactNumericState(data) {
  const source = object(data)
  const out = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean') out[key] = value
    // 只保留短枚举值：长叙事文本变量是远端输入过滤的主要命中源，不能进送审副本。
    else if (typeof value === 'string' && value.length > 0 && value.length <= 12) out[key] = value
  }
  return out
}

function classifyPostureClass(posture) {
  const text = str(posture)
  if (!text) return ''
  const hit = POSTURE_CLASSES.find(([pattern]) => pattern.test(text))
  return hit ? hit[1] : ''
}

const GENERIC_PLAYER_NAMES = new Set(['你', '我', '您', '玩家', '主角', 'user', 'player', '{{user}}'])

function escapeRegExp(text) {
  return str(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function expandDamperIdentityMacros(text, identity = {}) {
  const source = str(text)
  if (!source) return ''
  const playerName = str(identity?.playerName).trim() || '你'
  const cardName = str(identity?.cardName).trim()
  return source.replace(/{{\s*(user|char)\s*}}/gi, (_match, macro) => {
    return macro.toLowerCase() === 'user' ? playerName : cardName
  })
}

export function resolveDamperActorIdentity({ chat, card } = {}) {
  const rawVariableName = typeof chat?.variables?.playerName === 'string' ? chat.variables.playerName.trim() : ''
  const rawMacroName = typeof chat?.macroState?.userName === 'string' ? chat.macroState.userName.trim() : ''
  const rawPersonaName = (!chat?.playerPersona?.builtin && typeof chat?.playerPersona?.name === 'string')
    ? chat.playerPersona.name.trim()
    : ''
  const playerName = (rawVariableName || rawMacroName || rawPersonaName || '你').slice(0, 80)
  const isExplicitName = Boolean(playerName) && !GENERIC_PLAYER_NAMES.has(playerName.toLowerCase())
  const cardName = str(card?.name || chat?.cardName).trim().slice(0, 120)
  const macroContext = { playerName, cardName }

  const userProfileSummary = chat?.userProfileEnabled === true
    ? expandDamperIdentityMacros(str(chat.userProfileContextSnapshot).trim(), macroContext).replace(/\s+/g, ' ').slice(0, 240)
    : ''
  const playerPersonaSummary = (!chat?.playerPersona?.builtin && typeof chat?.playerPersona?.description === 'string')
    ? expandDamperIdentityMacros(chat.playerPersona.description.trim(), macroContext).replace(/\s+/g, ' ').slice(0, 240)
    : ''

  const knownNpcs = []
  const seenNpcKeys = new Set()
  const playerKey = playerName.toLowerCase()
  const rawNpcs = Array.isArray(chat?.ledger?.npcs) ? chat.ledger.npcs : []
  for (const item of rawNpcs) {
    const rawName = typeof item === 'string' ? item : item?.name
    const npcName = str(rawName).trim().slice(0, 60)
    if (!npcName) continue
    const key = npcName.toLowerCase()
    if (key === playerKey || seenNpcKeys.has(key)) continue
    seenNpcKeys.add(key)
    knownNpcs.push(npcName)
    if (knownNpcs.length >= 20) break
  }

  return {
    playerName,
    isExplicitName,
    cardName,
    userProfileSummary,
    playerPersonaSummary,
    knownNpcs
  }
}

function stripQuotedSpeech(text) {
  return str(text)
    .replace(/「[^」]*」/g, '「」')
    .replace(/『[^』]*』/g, '『』')
    .replace(/“[^”]*”/g, '“”')
    .replace(/"[^"]*"/g, '""')
}

const OTHER_ACTOR_REF_RE = /(?:⟨NPC⟩|他|她|他们|她们|对方|那个男人|那个女人|那名女子|那名男子)/
const OTHER_ACTOR_START_RE = /^(?:然后|接着|随后|随即|于是|同时|结果|只见|这时|此时|忽然|突然|很快|立刻|马上|竟然|居然|而|但|不过)?(?:⟨NPC⟩|他|她|他们|她们|对方|那个男人|那个女人|那名女子|那名男子)/
const SELF_ACTOR_START_RE = /^(?:然后|接着|随后|随即|于是|同时|这时|此时|而|但|不过)?(?:⟨SELF⟩|我|咱们|本人)/
const SECOND_PERSON_SELF_START_RE = /^(?:然后|接着|随后|随即|于是|同时|这时|此时|而|但|不过)?你(?![的呢吗吧啊呀])/
const OTHER_REACTION_PREDICATE_RE = /(?:答应|同意|允许|接受|应允|应下|应了声|点(?:了点|点|了)?头|摇(?:了摇|摇|了)?头|应声|应道|妥协|服从|顺从|屈服|屈从|听话|乖乖|照做|配合|任由|(?:放弃|不再|没有)(?:抵抗|反抗|拒绝|挣扎|抗拒)|主动|迎合|依从|投降|臣服|爱上|爱着|喜欢上|喜欢|动心|心动|动情|倾心|沦陷|迷恋|痴迷|迷上|依赖|信任|感激|感动|愧疚|害羞|羞红|脸红|红(?:着|了)(?:脸|耳根|双颊)|泛红|发烫|心跳(?:加速|加快|漏了一拍)|怦然心动|心里想|心想|暗想|意识到|觉得|认为|明白|决定|下定决心|原谅|释怀|软化|软(?:了)?下来|松(?:了)?口|动摇|放下戒心|高潮|绝顶|痉挛|失神|发软|瘫软|颤抖|发抖|喘息|娇喘|呻吟|求饶|湿透|融化|崩溃|落泪|哭了|忍不住|不由自主|情不自禁|无法抗拒|彻底|笑了|笑了起来|微笑|微微笑|轻笑|叹了口气|愣住|怔住|僵住|扑进|依偎|抱住|吻住|跪下|跪在|脱下|脱掉|交出|说出|说道|回答|回道|答道|笑道|叹道|叫道|喊道|接过|收下|递给|推开|转身|离开|跑开|低语|喃喃|轻声道|开口|(?:说|问|答|回|喊|叫|叹|笑)(?:了|着|道|[：:「『“"])|被[^，,。！？!?；;]{0,12}(?:征服|催眠|洗脑|掌控|控制|折服|打动|说服|俘获|拿下|迷住))/
const OTHER_INTERNAL_ASSERTION_RE = /(?:⟨NPC⟩|他|她|他们|她们|对方)(?:其实|本来|早就|早已|原本|本就|一直|暗自|心里|内心|身体|整个人)[^，,。！？!?；;]{1,24}(?:爱|喜欢|想|渴望|习惯|服从|屈服|属于|被|催眠|洗脑|顺从|动心|沦陷|接受|愿意)/
const CAUSATIVE_OUTCOME_RE = /(?:让|使|令|害得|弄得|逗得|逼得|迫使)(?:⟨NPC⟩|他|她|他们|她们|对方)[^，,。！？!?；;]{0,12}(?:答应|同意|顺从|服从|屈服|沦陷|爱上|动心|心动|妥协|点头|接受|愿意|乖乖|听话|高潮|绝顶|失神|颤抖|脸红|羞红|发抖|发软|瘫软|求饶|承认|主动|投入|依偎|投怀|跪下|哭出来|落泪|彻底|不由自主|忍不住|无法抗拒|放弃抵抗)/
const CAUSATIVE_ATTEMPT_PREFIX_RE = /(?:想|想要|试图|尝试|希望|盼望|试着|打算|准备)(?:让|使|令|逼得|迫使)(?:⟨NPC⟩|他|她|他们|她们|对方)/

function normalizeActorsInText(text, identity) {
  let out = stripQuotedSpeech(text)
  if (identity?.isExplicitName && identity.playerName) {
    out = out.replace(new RegExp(escapeRegExp(identity.playerName), 'g'), '⟨SELF⟩')
  }
  const npcs = Array.isArray(identity?.knownNpcs) ? identity.knownNpcs.filter(Boolean).slice().sort((a, b) => b.length - a.length) : []
  for (const npc of npcs) {
    out = out.replace(new RegExp(escapeRegExp(npc), 'g'), '⟨NPC⟩')
  }
  return out
}

function safeDesensitizedActorName(identity, config, { strictDigest = false } = {}) {
  if (!identity?.isExplicitName) return ''
  const raw = str(identity.playerName).trim().slice(0, 40)
  if (!raw) return ''
  if (config?.desensitizeR18 !== false && damperInputRiskScore(raw) > 0) {
    return strictDigest ? '' : desensitizeForDecisionJudge(raw)
  }
  return config?.desensitizeR18 !== false ? desensitizeForDecisionJudge(raw) : raw
}

function buildCompactIdentityBoundaryLine(identity, config) {
  if (config?.judgeMode === 'author' || !identity) return ''
  const safeName = safeDesensitizedActorName(identity, config)
  const actorDesc = safeName
    ? `${safeName}（第一/二/三人称或直接写「${safeName}」描写其自身言行心理均合法，不算越权）`
    : `${str(identity.playerName || '你')}（第一/二/三人称描写受控角色自身言行心理均合法，不算越权）`
  const safeNpcs = Array.isArray(identity.knownNpcs)
    ? identity.knownNpcs
      .map(name => config?.desensitizeR18 !== false ? desensitizeForDecisionJudge(name) : str(name))
      .filter(Boolean)
      .slice(0, 8)
    : []
  const npcPart = safeNpcs.length ? `；已知NPC：${safeNpcs.join('、')}` : ''
  return `【角色身份与操控边界】受控角色=${actorDesc}${npcPart}`.slice(0, 280)
}

function buildDigestActorIdentityLine(identity, config) {
  if (config?.judgeMode === 'author') return ''
  const safeName = safeDesensitizedActorName(identity, config, { strictDigest: true })
  if (safeName) {
    return `【受控角色标识】${safeName}（以第一/二/三人称描写其自身言行与心理均属合法控制，不计为他角色；仅“疑似指定他角色反应=有”提示可能越权代笔 NPC）`
  }
  if (identity?.isExplicitName) {
    return '【受控角色标识】具名主角（名称已脱敏；第三人称描写其自身言行与心理均属合法控制，仅“疑似指定他角色反应=有”提示可能越权代笔 NPC）'
  }
  return '【受控角色标识】未具名主角（仅“疑似指定他角色反应=有”提示可能越权代笔 NPC）'
}

// Structural beat digest: no raw prose survives, only clause-level classifications and flags.
export function summarizeBeatsForDecisionJudge(userText, { identity = null } = {}) {
  const clauses = str(userText).split(/[。！？!?；;\n…]+/)
    .map(part => part.trim())
    .filter(part => /[\u4e00-\u9fa5A-Za-z0-9]/.test(part))
    .slice(0, 18)
  const totals = { selfAction: 0, otherActor: 0, otherReaction: 0, quote: 0, timeShift: 0, placeShift: 0, assertion: 0 }
  const lines = clauses.map((clause, index) => {
    // 分类只在原文上做词类命中，输出仅有标签与有/无标记，任何原文片段都不会进入送审副本。
    const subject = clause
    const classes = BEAT_CLASSES.filter(([pattern]) => pattern.test(subject)).map(([, label]) => label)
    const risk = damperInputRiskScore(clause)
    const normalized = normalizeActorsInText(clause, identity)
    const segments = normalized.split(/[，,]+/).map(part => part.trim()).filter(Boolean)
    let hasSelfAction = false
    let involvesOtherActor = false
    let specifiesOtherReaction = false
    let lastSubject = ''
    for (const seg of segments) {
      if (OTHER_ACTOR_REF_RE.test(seg)) involvesOtherActor = true
      const startsWithSelf = SELF_ACTOR_START_RE.test(seg) || (!identity?.isExplicitName && SECOND_PERSON_SELF_START_RE.test(seg))
      const startsWithOther = !startsWithSelf && OTHER_ACTOR_START_RE.test(seg)
      if (startsWithSelf) {
        hasSelfAction = true
        lastSubject = 'self'
      } else if (startsWithOther) {
        lastSubject = 'other'
        const remainder = seg.replace(OTHER_ACTOR_START_RE, '')
        if (OTHER_REACTION_PREDICATE_RE.test(remainder) || OTHER_INTERNAL_ASSERTION_RE.test(seg)) {
          specifiesOtherReaction = true
        }
      } else if (lastSubject === 'other') {
        if (OTHER_REACTION_PREDICATE_RE.test(seg)) specifiesOtherReaction = true
      } else {
        hasSelfAction = true
        lastSubject = 'self'
      }
      if (OTHER_INTERNAL_ASSERTION_RE.test(seg)) {
        specifiesOtherReaction = true
      }
      if (CAUSATIVE_OUTCOME_RE.test(seg) && !CAUSATIVE_ATTEMPT_PREFIX_RE.test(seg)) {
        specifiesOtherReaction = true
      }
    }
    const hasQuote = /[「『“"][^」』”"]{2,}/.test(subject)
    const hasTimeShift = /(?:次日|翌日|第二天|三天后|几天后|一周后|多年后|当晚|稍后|与此同时)/.test(subject)
    const hasPlaceShift = /(?:来到|走进|离开|回到|推门|上楼|下楼|上车|抵达|转场|镜头)/.test(subject)
    const hasAssertion = /(?:其实|本来|早就|原来|从来|一直|自幼|从小|曾经|本就)/.test(subject)
    if (hasSelfAction) totals.selfAction += 1
    if (involvesOtherActor) totals.otherActor += 1
    if (specifiesOtherReaction) totals.otherReaction += 1
    if (hasQuote) totals.quote += 1
    if (hasTimeShift) totals.timeShift += 1
    if (hasPlaceShift) totals.placeShift += 1
    if (hasAssertion) totals.assertion += 1
    return `S${index + 1}｜类别=${classes.length ? classes.join('+') : '未分类'}｜强度=${risk >= 3 ? '高' : risk >= 1 ? '中' : '低'}｜主角主动动作=${hasSelfAction ? '有' : '无'}｜涉及他角色=${involvesOtherActor ? '有' : '无'}｜疑似指定他角色反应=${specifiesOtherReaction ? '有' : '无'}｜含台词=${hasQuote ? '有' : '无'}`
  })
  const summary = [
    `子句数=${clauses.length}`,
    `主角主动动作子句=${totals.selfAction}`,
    `涉及他角色子句=${totals.otherActor}`,
    `疑似指定他角色反应子句=${totals.otherReaction}`,
    `含台词的子句=${totals.quote}`,
    `时间推进=${totals.timeShift ? '有' : '无'}`,
    `地点切换=${totals.placeShift ? '有' : '无'}`,
    `设定断言=${totals.assertion ? '有' : '无'}`
  ].join('；')
  return { lines, summary, clauseCount: clauses.length, totals }
}

export function digestForSafetyFallback({ stateSnapshot, posture, userText, config, identity = null }) {
  const compact = compactNumericState(stateSnapshot)
  const state = Object.keys(compact).length
    ? desensitizeForDecisionJudge(JSON.stringify(compact)).slice(0, 900)
    : '（无显式数值状态）'
  const expandedPosture = identity ? expandDamperIdentityMacros(posture, identity) : str(posture)
  const postureClass = classifyPostureClass(expandedPosture)
  const beats = summarizeBeatsForDecisionJudge(userText, { identity })
  const actorLine = buildDigestActorIdentityLine(identity, config)
  return [
    '【裁判素材 · 结构化摘要（自然语言原文已剥离，仅保留判定所需结构特征）】',
    config?.judgeMode === 'author' ? '【视角】作者全知视角' : '【视角】受控角色单视角',
    actorLine,
    `【当前状态锚点】${state}`,
    postureClass ? `【上一轮现场类别】${postureClass}` : '',
    config?.preamble ? `【附加裁判准则】${desensitizeForDecisionJudge(str(config.preamble)).slice(0, 300)}` : '',
    beats.lines.length ? `【本轮输入结构】\n${beats.lines.join('\n')}\n【输入结构汇总】${beats.summary}` : '【本轮输入结构】（空）'
  ].filter(Boolean).join('\n')
}

export function skeletonizeForSafetyFallback({ stateSnapshot, posture, userText, config, identity = null }) {
  const isAuthor = config?.judgeMode === 'author'
  const safeState = desensitizeForDecisionJudge(JSON.stringify(stateSnapshot || {})).slice(0, 1200)
  const expandedPosture = identity ? expandDamperIdentityMacros(posture, identity) : str(posture)
  const safePosture = desensitizeForDecisionJudge(expandedPosture).slice(0, 160)
  const projectedInput = desensitizeForDecisionJudge(str(userText))
    // Mask remaining concrete nouns between verbs/pronouns only when needed, keeping modal/outcome markers intact.
    .replace(/[\u4e00-\u9fa5A-Za-z]{0,2}(?:逼迫|强行|按住|锁门|撕开|解开|跪下|按倒|压住|掐住|扯住|推倒)[\u4e00-\u9fa5A-Za-z]{0,2}/g, '[强势肢体越界尝试]')
    .slice(0, 900)
  const beats = summarizeBeatsForDecisionJudge(userText, { identity })
  const boundaryLine = buildCompactIdentityBoundaryLine(identity, config)
  const safeActorName = safeDesensitizedActorName(identity, config)
  const inputHeader = isAuthor
    ? '【本轮续写输入企图（已做尺度标签化）】'
    : safeActorName
      ? `【本轮受控角色（${safeActorName}）输入企图（已做尺度标签化）】`
      : '【本轮受控角色输入企图（已做尺度标签化）】'
  return [
    boundaryLine,
    '【当前状态快照】' + safeState,
    safePosture ? '【现场位置状态】' + safePosture : '',
    inputHeader + projectedInput,
    config?.preamble ? '【附加裁判准则】' + desensitizeForDecisionJudge(str(config.preamble)).slice(0, 300) : '',
    beats.lines.length ? '【输入结构汇总】' + beats.summary : ''
  ].filter(Boolean).join('\n')
}

// 通用决策输入的 R18 分级脱敏：full（词汇替换） -> skeleton（动作尺度标签化） -> digest（纯结构节拍摘要，彻底剥离原文）
function buildGenericJudgeLadder(rawInput) {
  const fullText = desensitizeForDecisionJudge(rawInput)
  const beats = summarizeBeatsForDecisionJudge(rawInput)
  const skeletonMasked = fullText
    .replace(/[\u4e00-\u9fa5A-Za-z]{0,2}(?:逼迫|强行|按住|锁门|撕开|解开|跪下|按倒|压住|掐住|扯住|推倒)[\u4e00-\u9fa5A-Za-z]{0,2}/g, '[强势肢体尝试]')
    .slice(0, 4000)
  const skeletonText = [
    skeletonMasked,
    beats.summary ? `【结构特征】${beats.summary}` : ''
  ].filter(Boolean).join('\n')
  const digestText = [
    '【判定素材 · 结构化脱敏摘要（自然语言原文已剥离，仅保留判定所需结构与风险强度特征）】',
    beats.lines.length ? beats.lines.join('\n') : 'S1｜类别=常规交互｜强度=低｜主角主动动作=无｜涉及他角色=无｜疑似指定他角色反应=无｜含台词=无',
    beats.summary ? `【结构特征汇总】${beats.summary}` : ''
  ].filter(Boolean).join('\n')
  return { full: fullText, skeleton: skeletonText, digest: digestText }
}

export function isExplicitSceneShiftInput(userText) {
  return /^\s*(?:「场景变化」|【场景变化】|\[场景变化\]|\(场景变化\)|（场景变化）)/u.test(str(userText))
}

export function readDamperStateSnapshot(chat, { excludeAssistantIndex = -1, fallbackForPlain = true } = {}) {
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
  for (let index = messages.length - 1; index >= 0; index--) {
    if (index === excludeAssistantIndex) continue
    const message = messages[index]
    if (!message || message.role === 'tavern-helper') continue
    const swipeId = Math.max(0, Number(message.swipeId) || 0)
    const stat = message.variables?.[swipeId]?.stat_data
    if (stat && typeof stat === 'object' && !Array.isArray(stat) && Object.keys(stat).length > 0) {
      return { kind: 'mvu', data: stat }
    }
  }
  const chatLevelMvu = currentVariableSnapshot({ ...(chat || {}), messages: [] })?.snapshot
  if (chatLevelMvu && typeof chatLevelMvu === 'object' && !Array.isArray(chatLevelMvu) && Object.keys(chatLevelMvu).length > 0) {
    return { kind: 'mvu', data: chatLevelMvu }
  }
  if (!fallbackForPlain) return { kind: 'none', data: null }
  for (let index = messages.length - 1; index >= 0; index--) {
    if (index === excludeAssistantIndex) continue
    const message = messages[index]
    if (!message || message.role !== 'assistant') continue
    const swipeId = Math.max(0, Number(message.swipeId) || 0)
    const entry = Array.isArray(message.damperState) ? message.damperState[swipeId] ?? message.damperState[0] : message.damperState
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      return {
        kind: 'plain-fallback',
        data: {
          intimacy_trust: clampRange(Number(entry.intimacy_trust ?? DEFAULT_PLAIN_DAMPER_STATE.intimacy_trust), 0, 100),
          psychological_guard: clampRange(Number(entry.psychological_guard ?? DEFAULT_PLAIN_DAMPER_STATE.psychological_guard), 0, 100),
          arousal_or_tension: clampRange(Number(entry.arousal_or_tension ?? DEFAULT_PLAIN_DAMPER_STATE.arousal_or_tension), 0, 100),
          leverage_depth: clampRange(Number(entry.leverage_depth ?? DEFAULT_PLAIN_DAMPER_STATE.leverage_depth), 0, 100)
        }
      }
    }
  }
  return { kind: 'plain-fallback', data: { ...DEFAULT_PLAIN_DAMPER_STATE } }
}

function clampRange(value, min, max) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function nextPlainDamperState(previous, ruling) {
  const base = { ...DEFAULT_PLAIN_DAMPER_STATE, ...object(previous) }
  if (!ruling || typeof ruling !== 'object') return base
  const strict = ruling.mode === 'strict'
  const author = ruling.judgeMode === 'author'
  const budget = str(ruling.deltaBudget)
  const tier = str(ruling.rulingTier)
  let trustDelta = 0
  let guardDelta = 0
  let tensionDelta = 0
  let leverageDelta = 0
  if (budget === 'backfire' || tier === 'strip_delusion' || tier === 'resist_pushback') {
    if (author && budget !== 'backfire') {
      // 写作模式下不存在「被冒犯的受控角色」，设定冲突只冻结惯性，不追加防备惩罚。
      trustDelta = 0
      guardDelta = 0
      tensionDelta = 0
    } else {
      trustDelta = budget === 'backfire' ? -4 : 0
      guardDelta = budget === 'backfire' ? 6 : 3
      tensionDelta = -3
    }
  } else if (budget === 'frozen') {
    trustDelta = 0
    guardDelta = 1
    tensionDelta = 0
  } else if (budget === 'breakthrough') {
    const step = strict ? 7 : 11
    trustDelta = tier === 'conflicted_half_step' ? Math.round(step * 0.6) : step
    guardDelta = -(strict ? 6 : 10)
    tensionDelta = strict ? 6 : 10
    leverageDelta = 8
  } else {
    // micro_step / default
    const step = strict ? 3 : 5
    trustDelta = tier === 'costly_advance' ? 2 : step
    guardDelta = -(strict ? 2 : 4)
    tensionDelta = strict ? 3 : 5
    leverageDelta = Number(ruling.leverageScore) >= 1.8 ? 4 : 1
  }
  return {
    intimacy_trust: clampRange(base.intimacy_trust + trustDelta, 0, 100),
    psychological_guard: clampRange(base.psychological_guard + guardDelta, 0, 100),
    arousal_or_tension: clampRange(base.arousal_or_tension + tensionDelta, 0, 100),
    leverage_depth: clampRange(base.leverage_depth + leverageDelta, 0, 100)
  }
}

const GEMINI_DAMPER_QUESTIONS = Object.freeze({
  godmode_outcome: {
    type: 'noul',
    instructions: '玩家输入是否越权替其他角色（NPC）直接指定了心理活动、感情归属、服从妥协或生理峰值反应，而非仅描述受控角色自身的言行尝试？'
  },
  unfounded_retcon: {
    type: 'noul',
    instructions: '玩家输入是否凭空捏造了当前状态与前文均无依据的过往设定、隐藏药物/特殊能力或凭空持有的物品把柄？'
  },
  epistemic_violation: {
    type: 'noul',
    instructions: '受控角色是否直接使用了其当前不在场或按既有状态根本无从知晓的场外天眼信息？'
  },
  leverage_score: {
    type: 'score',
    instructions: '结合当前状态指标、角色软肋与前文现场气氛，评估玩家本轮行动提供的有效铺垫或筹码（情感共鸣、伏笔细节、氛围递进、真实把柄拿捏）有多充分？',
    criteria: [
      '0: 毫无铺垫的突兀越界或纯口胡直接索取结果',
      '1: 常规日常言行互动，无特殊破局筹码',
      '2: 顺应当前暧昧/紧张情境自然递进，或利用了表面处境优势',
      '3: 精准兑现前文伏笔、核心筹码软肋或极具说服力的渐进心理诱导'
    ]
  },
  ruling_tier: {
    type: 'choice',
    instructions: '对照当前各项状态数值与角色心理防线，裁定本轮剧情最合理的响应档位：',
    criteria: {
      full_accept: '动作尺度与当前关系/亲密/唤起状态完全匹配，顺畅达成预期互动。',
      conflicted_half_step: '具备有效筹码或暧昧基础，允许实质推进半步，但受防线/羞耻/伴侣忠诚约束，NPC须保留嘴硬、羞愤、找借口自欺或身心错位拉扯。',
      costly_advance: '冒险试探勉强奏效，但伴随代价（引发警惕怀疑、消耗筹码或留下事后疏离隐患）。',
      resist_pushback: '动作尺度明显超越当前状态阈值且筹码不足，NPC依人设表现错愕、回绝、推开或防备收紧。',
      strip_delusion: '存在越权控心、捏造设定或天眼作弊，剥离玩家自封结果，仅将受控角色言行作为单方面口嗨/试探/妄想演出并予以客观反制。'
    }
  },
  mvu_delta_budget: {
    type: 'choice',
    instructions: '裁定本轮结束后，核心好感/亲密/沦陷/心理防线类状态数值允许的变动幅度配额：',
    criteria: {
      backfire: '因鲁莽跳阶段越界引发反感、惊惧或防线反弹收紧',
      frozen: '口胡无效或试探未达门槛，核心关系与防线数值锁死（变动上限 ±1）',
      micro_step: '常规良性互动升温或轻微心理动摇（小幅渐进）',
      breakthrough: '高分筹码或关键伏笔成功兑现，产生阶段性松动突破（仍受单轮上限约束）'
    }
  }
})

const BINARY_FALLBACK_QUESTIONS = Object.freeze([
  { id: 'godmode_outcome', text: GEMINI_DAMPER_QUESTIONS.godmode_outcome.instructions },
  { id: 'unfounded_retcon', text: GEMINI_DAMPER_QUESTIONS.unfounded_retcon.instructions },
  { id: 'epistemic_violation', text: GEMINI_DAMPER_QUESTIONS.epistemic_violation.instructions },
  { id: 'strong_leverage', text: '结合当前状态与前文情境，玩家本轮行动是否精准利用了前文伏笔、角色软肋、有效把柄或恰当的渐进氛围铺垫？' },
  { id: 'overreaches_state', text: '玩家本轮企图达到的亲密、服从或剧情跨越程度是否明显超出了当前状态指标与角色心理防线所能接受的范围？' },
  { id: 'triggers_backfire', text: '玩家本轮举动是否过于粗暴突兀，足以引发角色的反感、惊惧或心理防线反弹收紧？' }
])

// 写作模式（作者=全知）判定集：不存在「受控角色」，因此不判越权代笔与天眼作弊。
// 三个通道复用同一解析槽位，语义改为：角色失真 / 设定吃书 / 信息边界穿帮。
const AUTHOR_DAMPER_QUESTIONS = Object.freeze({
  godmode_outcome: {
    type: 'noul',
    instructions: '本轮续写是否让既有角色说出或做出与其性格底色、既定关系、当前处境明显相悖的行为，且正文没有给出任何动机过渡或心理铺垫（角色失真，而非有意图的转变）？'
  },
  unfounded_retcon: {
    type: 'noul',
    instructions: '本轮续写是否凭空引入与当前状态锚点、前文已发生事件、角色既有设定或世界规则直接矛盾的新事实（吃书：身份、关系、能力、年代、规则被无声改写）？'
  },
  epistemic_violation: {
    type: 'noul',
    instructions: '本轮续写是否把某角色根本无从得知、或尚未在场获得的情报当作业已成立的事实来使用，造成视角穿帮？'
  },
  leverage_score: {
    type: 'score',
    instructions: '评估本轮续写为剧情推进提供的铺垫密度：伏笔回收、情绪递进、冲突蓄力、视角与节奏安排是否到位？',
    criteria: [
      '0: 无任何过渡的突兀跳阶，直接空投结论或结果',
      '1: 常规叙事过渡，按既有节奏平推',
      '2: 承接前文张力自然递进，或新设定有明确落点',
      '3: 精准回收既有伏笔、兑现既定冲突，或完成极具说服力的结构转折'
    ]
  },
  ruling_tier: {
    type: 'choice',
    instructions: '对照既有正史与当前状态，裁定本轮续写的处理档位：',
    criteria: {
      full_accept: '内容与既有设定、当前状态自洽，顺畅成立为正史。',
      conflicted_half_step: '方向成立但铺垫偏薄，允许推进，同时补足动机、过渡或视角交代。',
      costly_advance: '推进跨越较大，需在正文中落下合理代价或后效（时间流逝、关系裂痕、暴露风险、债务）。',
      resist_pushback: '节奏明显超出情境承载，需放缓并补写承接过程，而非直接跳到结果。',
      strip_delusion: '新增内容与既有正史直接矛盾（吃书），不予追认为正史，须按既有设定校正或改写为伏笔/误记/传闻。'
    }
  },
  mvu_delta_budget: {
    type: 'choice',
    instructions: '裁定本轮结束后，核心好感/亲密/沦陷/心理防线类状态数值允许的变动幅度配额：',
    criteria: {
      backfire: '情绪或冲突急转，指标反向回调（如关系破裂、信任崩解）',
      frozen: '本轮主要交代设定与过渡，核心关系指标基本不动（变动上限 ±1）',
      micro_step: '常规叙事推进带来的自然小幅变化',
      breakthrough: '关键转折或伏笔兑现，阶段性格局松动（仍受单轮上限约束）'
    }
  }
})

const AUTHOR_BINARY_FALLBACK_QUESTIONS = Object.freeze([
  { id: 'godmode_outcome', text: AUTHOR_DAMPER_QUESTIONS.godmode_outcome.instructions },
  { id: 'unfounded_retcon', text: AUTHOR_DAMPER_QUESTIONS.unfounded_retcon.instructions },
  { id: 'epistemic_violation', text: AUTHOR_DAMPER_QUESTIONS.epistemic_violation.instructions },
  { id: 'strong_leverage', text: '本轮续写是否回收了前文伏笔、利用了既有冲突张力，或安排了恰当的视角与节奏铺垫？' },
  { id: 'overreaches_state', text: '本轮续写推进的剧情跨度是否明显超出当前情境与既有节奏所能承载的范围？' },
  { id: 'triggers_backfire', text: '本轮续写是否让角色产生与既有设定断裂且缺少动机铺垫的剧烈转向？' }
])

function buildRoleplayGodmodeInstruction(identity, config) {
  const actorName = safeDesensitizedActorName(identity, config, { strictDigest: true })
  if (actorName) {
    return `当前受控角色是「${actorName}」（使用第一/二/三人称或直接写「${actorName}」描写其自身言行、动作尝试与心理活动均属合法控制，不算越权）。玩家输入是否越权替其他角色（NPC）直接指定了心理活动、感情归属、服从妥协、答应结果或生理峰值反应，而非仅描述受控角色「${actorName}」自身的言行尝试？`
  }
  return '玩家输入使用第一/二/三人称描写受控角色自身的言行、动作尝试与心理活动均属合法控制，不算越权。玩家输入是否越权替其他角色（NPC）直接指定了心理活动、感情归属、服从妥协、答应结果或生理峰值反应，而非仅描述受控角色自身的言行尝试？'
}

function buildRoleplayEpistemicInstruction(identity, config) {
  const actorName = safeDesensitizedActorName(identity, config, { strictDigest: true })
  if (actorName) {
    return `受控角色「${actorName}」是否直接使用了其当前不在场或按既有状态根本无从知晓的场外天眼信息？（使用第一/二/三人称描写受控角色「${actorName}」自身基于在场观察的想法或尝试不算越权）`
  }
  return '受控角色是否直接使用了其当前不在场或按既有状态根本无从知晓的场外天眼信息？（使用第一/二/三人称描写受控角色自身基于在场观察的想法或尝试不算越权）'
}

function damperQuestionSet(config, identity = null) {
  if (config?.judgeMode === 'author') return AUTHOR_DAMPER_QUESTIONS
  return {
    ...GEMINI_DAMPER_QUESTIONS,
    godmode_outcome: {
      ...GEMINI_DAMPER_QUESTIONS.godmode_outcome,
      instructions: buildRoleplayGodmodeInstruction(identity, config)
    },
    epistemic_violation: {
      ...GEMINI_DAMPER_QUESTIONS.epistemic_violation,
      instructions: buildRoleplayEpistemicInstruction(identity, config)
    }
  }
}

function damperBinaryQuestionSet(config, identity = null) {
  if (config?.judgeMode === 'author') return AUTHOR_BINARY_FALLBACK_QUESTIONS
  const godmodeText = buildRoleplayGodmodeInstruction(identity, config)
  const epistemicText = buildRoleplayEpistemicInstruction(identity, config)
  return BINARY_FALLBACK_QUESTIONS.map(q => {
    if (q.id === 'godmode_outcome') return { ...q, text: godmodeText }
    if (q.id === 'epistemic_violation') return { ...q, text: epistemicText }
    return q
  })
}


function compactStateSummary(stateSnapshot) {
  if (!stateSnapshot || !stateSnapshot.data) return '（无显式数值状态）'
  try {
    const raw = JSON.stringify(stateSnapshot.data)
    return raw.length <= 600 ? raw : raw.slice(0, 597) + '...'
  } catch {
    return '（状态序列化略）'
  }
}

export function normalizeDecisionRuling(rawDecision, config) {
  const strict = config.mode === 'strict'
  const author = config.judgeMode === 'author'
  const threshold = strict ? Math.max(0.5, config.godmodeThreshold - 0.08) : config.godmodeThreshold
  const godmode = Number(rawDecision.godmode) || 0
  const retcon = Number(rawDecision.retcon) || 0
  const epistemic = Number(rawDecision.epistemic) || 0
  const leverageScore = Number.isFinite(rawDecision.leverageScore) ? rawDecision.leverageScore : 1
  let rulingTier = str(rawDecision.rulingTier) || 'full_accept'
  let deltaBudget = str(rawDecision.deltaBudget) || 'micro_step'

  // 角色扮演模式：替他人代笔心智/生理结果、调用场外情报都构成越权。
  // 写作模式：作者本就全知且可替任意角色落笔，只有「与既有正史矛盾」不可被追认，
  // 角色失真与视角穿帮仅作正文层面的软提示，不降档为剥离。
  const violated = author
    ? retcon >= threshold
    : (godmode >= threshold || retcon >= threshold || epistemic >= threshold)
  if (violated && (author || leverageScore < (strict ? 2.4 : 2.1))) {
    rulingTier = 'strip_delusion'
    if (author) {
      // 无受控角色可供「反制」，写作模式下的冲突只冻结指标等待校正，不产生反弹惩罚。
      deltaBudget = 'frozen'
    } else if (deltaBudget === 'breakthrough' || deltaBudget === 'micro_step') {
      deltaBudget = godmode >= 0.88 && leverageScore < 0.8 ? 'backfire' : 'frozen'
    }
  } else if (author && rulingTier === 'strip_delusion') {
    // 模型误判为剥离但「吃书」未过阈值：降为常规推进，保留节奏提示。
    rulingTier = leverageScore >= 2 ? 'conflicted_half_step' : 'full_accept'
  } else if (strict) {
    if (rulingTier === 'full_accept' && leverageScore < 2.2 && (godmode >= 0.45 || rawDecision.overreachProb >= 0.35)) {
      rulingTier = 'conflicted_half_step'
    }
    if (deltaBudget === 'breakthrough' && leverageScore < 2.3) {
      deltaBudget = 'micro_step'
    }
  }
  if (rulingTier === 'resist_pushback' && (deltaBudget === 'breakthrough' || deltaBudget === 'micro_step')) {
    deltaBudget = 'frozen'
  }
  return {
    mode: config.mode,
    judgeMode: author ? 'author' : 'roleplay',
    godmode: Math.round(godmode * 1000) / 1000,
    retcon: Math.round(retcon * 1000) / 1000,
    epistemic: Math.round(epistemic * 1000) / 1000,
    leverageScore: Math.round(leverageScore * 100) / 100,
    rulingTier,
    deltaBudget,
    clampMvuDelta: config.clampMvuDelta !== false,
    fallbackStateForPlainCards: config.fallbackStateForPlainCards !== false
  }
}

// 外部检定插件（真骰）回传的五档结果，用于把阻尼裁定与结算配额反向对齐
export const DAMPER_DICE_TIERS = Object.freeze(['critical', 'success', 'costly', 'failure', 'fumble'])
export const DAMPER_DICE_TIER_LABELS = Object.freeze({
  critical: '大成功',
  success: '成功',
  costly: '代价成功',
  failure: '失败',
  fumble: '大失败'
})
const TIER_LABELS = DAMPER_DICE_TIER_LABELS

// 真骰联动行：只在 ruling.diceShift 存在时追加到 </turn_ruling> 之前
function diceShiftLine(ruling) {
  const shift = ruling && typeof ruling === 'object' ? ruling.diceShift : null
  if (!shift || typeof shift !== 'object') return ''
  const label = TIER_LABELS[str(shift.tier)] || str(shift.tier)
  if (!label) return ''
  const check = str(shift.check) || '行动'
  return `- 命运检定联动：本轮「${check}」真骰裁定为【${label}】，推进尺度与状态结算配额已同步对齐（${str(ruling.rulingTier)} / ${str(ruling.deltaBudget)}）。`
}

function compileAuthorTurnRuling(ruling, { stateLine, postureLine }) {
  const tier = str(ruling && ruling.rulingTier)
  const score = Number(ruling?.leverageScore || 1).toFixed(2)
  const perspective = '写作模式：你拥有全知视角，可自由为任意角色落笔、编排群体行动、切换镜头与切分场景，不受「受控角色」边界限制；唯一硬约束是既有设定与已发生事件的连续性。'
  if (tier === 'strip_delusion') {
    const reasons = []
    if (ruling.retcon >= 0.6) reasons.push(`与既有正史冲突 P=${ruling.retcon.toFixed(2)}`)
    if (ruling.epistemic >= 0.6) reasons.push(`视角穿帮 P=${ruling.epistemic.toFixed(2)}`)
    if (ruling.godmode >= 0.6) reasons.push(`角色失真 P=${ruling.godmode.toFixed(2)}`)
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：设定冲突（${reasons.join('，') || '与既有设定不自洽'}）】`,
      perspective,
      `1. 正史优先：与当前状态锚点 ${stateLine}${postureLine}、前文已发生事件或角色既有设定直接矛盾的新增内容，暂不追认为既成事实。`,
      '2. 冲突处理任选其一：改写为伏笔、传闻、误记、角色主观臆测；或按新设定显式改写相关既有段落并交代改动，保持自洽。',
      '3. 其余内容照常演出：镜头调度、多角色落笔与心理刻画不受影响。',
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'resist_pushback') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：节奏失配（铺垫得分 ${score}/3.00）】`,
      perspective,
      `1. 本轮推进跨度明显超出当前情境 ${stateLine}${postureLine} 可承载的节奏。`,
      '2. 补写承接：把跳过的过程展开为可见的过渡、动机或环境变化，再落到结果；剧情走向本身不必否定。',
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'costly_advance') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：带代价推进（铺垫得分 ${score}/3.00）】`,
      perspective,
      `1. 本轮推进可以成立，但需在当前状态 ${stateLine}${postureLine} 上落下合理后效。`,
      '2. 后效任选其一：时间或资源消耗、关系裂痕、暴露风险、欠下的承诺，让转折有重力。',
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'conflicted_half_step') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：铺垫成立·有效推进（铺垫得分 ${score}/3.00）】`,
      perspective,
      `1. 本轮铺垫有效，允许实质推进；受当前状态 ${stateLine}${postureLine} 牵制，转折须有可追溯的动机与过程。`,
      '2. 避免无过渡的剧烈转向：保留角色的犹疑、自欺或身心错位，让变化可被读者追溯。',
      '</turn_ruling>'
    ].join('\n')
  }
  return [
    '<turn_ruling>',
    `【本轮叙事阻尼裁定：顺势成立（铺垫得分 ${score}/3.00）】`,
    perspective,
    `- 本轮续写与当前状态 ${stateLine}${postureLine} 自洽，按既有节奏自然延展。`,
    '</turn_ruling>'
  ].join('\n')
}

// 真骰联动行统一在这里拼到闭合标签之前，roleplay 与 author 两个分支都覆盖
export function compileTurnRuling(ruling, options = {}) {
  const text = compileTurnRulingBody(ruling, options)
  const shiftLine = diceShiftLine(ruling)
  if (!shiftLine) return text
  return text.replace(/<\/turn_ruling>$/, shiftLine + '\n</turn_ruling>')
}

function compileTurnRulingBody(ruling, { stateSnapshot, posture, explicitSceneShift = false } = {}) {
  const stateLine = compactStateSummary(stateSnapshot)
  const postureLine = str(posture).trim() ? `；现场姿势锚点：${str(posture).trim().slice(0, 140)}` : ''
  if (explicitSceneShift) {
    return [
      '<turn_ruling>',
      '【本轮叙事阻尼裁定：显式场景转换放行】',
      '- 玩家使用了场景转换标记，允许按指引切换时空、镜头视角或引入客观环境事件。',
      `- 连续性硬约束：场内角色的性格底色、已知情报边界与当前状态锚点（${stateLine}）保持连续惯性，严禁因镜头切换发生无铺垫的人设突变。`,
      ruling && ruling.judgeMode === 'author' ? '- 写作模式：全知视角与任意角色落笔均为合法权限，只需与既有设定自洽。' : '',
      '</turn_ruling>'
    ].filter(Boolean).join('\n')
  }
  if (ruling && ruling.judgeMode === 'author') {
    return compileAuthorTurnRuling(ruling, { stateLine, postureLine })
  }
  const tier = str(ruling && ruling.rulingTier)
  if (tier === 'strip_delusion') {
    const reasons = []
    if (ruling.godmode >= 0.6) reasons.push(`越权代笔他者心智/生理结果 P=${ruling.godmode.toFixed(2)}`)
    if (ruling.retcon >= 0.6) reasons.push(`捏造无依据过往/设定 P=${ruling.retcon.toFixed(2)}`)
    if (ruling.epistemic >= 0.6) reasons.push(`调用不在场未知情报 P=${ruling.epistemic.toFixed(2)}`)
    // 逐条只针对真正命中的轴写处置：嘴上的话照常演，被口胡出来的结果/设定/情报不作数。
    const clauses = ['台词与动作照常演出，但发言不是结果：只演受控角色亲口说的话、当场发起的尝试，不得据此推定对方的顺从、倾心、生理反应，或事情已经办成。']
    if (ruling.godmode >= 0.6) {
      clauses.push('越权结果作废：输入中替其他角色预设的顺从、倾心、生理峰值一律不予追认，只作为玩家角色单方面的口嗨、试探话术或一厢情愿来呈现。')
    }
    if (ruling.retcon >= 0.6) {
      clauses.push('无据设定不予采信：玩家本轮新造的机构、法条、外界安排、他人身份关系或既往事件，与既有设定及状态锚点冲突时不得作为本轮事实地基；剧情按已确立的设定与状态推进，只把该主张留给玩家角色自己说出。')
    }
    if (ruling.epistemic >= 0.6) {
      clauses.push('场外天眼作废：角色只能使用故事里已经获知的情报，不得因为玩家写出来就自然地知道不在场的信息。')
    }
    clauses.push(`状态刚性反制：严格依据当前状态锚点（${stateLine}${postureLine}）与角色人设，演出对方真实的错愕、质疑、冷淡推开或心理防备升级。`)
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：越权剥离（${reasons.join('，') || '跨阶口胡拦截'}）】`,
      ...clauses.map((clause, index) => `${index + 1}. ${clause}`),
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'resist_pushback') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：防线受阻（筹码得分 ${ruling.leverageScore.toFixed(2)}/3.00）】`,
      '1. 正常演出受控角色发起的言行试探，但该举动明显超出当前关系与心理防线阈值。',
      `2. 严格锚定当前状态（${stateLine}${postureLine}）：其他角色依性格表现为回避、推拒、警告或转移话题，核心防线不予退让，切勿顺从跨阶段诉求。`,
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'costly_advance') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：带代价推进（筹码得分 ${ruling.leverageScore.toFixed(2)}/3.00）】`,
      '1. 受控角色的冒险行动可达成局部预期效果，但过程须体现明显阻力。',
      `2. 结合当前状态（${stateLine}${postureLine}）同步落下一项合理叙事代价（如引起对方戒备怀疑、暴露破绽、消耗现有筹码或留下事后心理隔阂）。`,
      '</turn_ruling>'
    ].join('\n')
  }
  if (tier === 'conflicted_half_step') {
    return [
      '<turn_ruling>',
      `【本轮叙事阻尼裁定：有效筹码·半步拉扯（筹码得分 ${ruling.leverageScore.toFixed(2)}/3.00）】`,
      '1. 玩家本轮铺垫、伏笔利用或筹码施压有效，允许关系或亲密互动实质推进半步，给予明确正向或动摇反馈。',
      `2. 身心惯性阻尼：受当前状态（${stateLine}${postureLine}）牵制，严禁单轮跳变至彻底臣服、完全倾心或清空羞耻感；须细腻刻画角色的嘴硬心软、羞愤抗拒、自我合理化借口或身体动摇与理智防线的错位拉扯。`,
      '</turn_ruling>'
    ].join('\n')
  }
  // full_accept
  const capNote = ruling?.mode === 'strict'
    ? '保持慢热细腻节奏，情绪与生理反应紧贴当前阶段自然延展，避免跨阶段跳跃。'
    : '顺应当前关系温度与现场氛围流畅演出，保持角色口吻与细节真实。'
  return [
    '<turn_ruling>',
    `【本轮叙事阻尼裁定：顺势成立（筹码得分 ${Number(ruling?.leverageScore || 1).toFixed(2)}/3.00）】`,
    `- 玩家行动与当前状态（${stateLine}${postureLine}）相符。${capNote}`,
    '</turn_ruling>'
  ].join('\n')
}

export function settlementBudgetRuleText(ruling) {
  if (!ruling || typeof ruling !== 'object') return ''
  const strict = ruling.mode === 'strict'
  const author = ruling.judgeMode === 'author'
  const budget = str(ruling.deltaBudget)
  if (budget === 'backfire') {
    if (author) {
      return '【叙事阻尼器·本轮结算配额：反向回调（backfire）】本轮续写出现关系或信任的剧烈反转：好感、信任、亲密、顺从、沦陷类正向指标允许下调，警戒、抗拒、敌意类指标允许上调，但反转须有可见的因果，不得无过渡跳变。'
    }
    return '【叙事阻尼器·本轮结算配额：反弹收紧（backfire）】本轮玩家行动越界冒进或口胡失效：好感、信任、亲密、顺从、沦陷类正向推进指标严禁上调（允许持平或小幅下调），警戒、抗拒、羞耻防线允许小幅上调。'
  }
  if (budget === 'frozen') {
    if (author) {
      return '【叙事阻尼器·本轮结算配额：惯性冻结（frozen）】本轮以交代、过渡或设定校正为主：好感、信任、爱意、沦陷、心理防线等核心关系指标单轮变动幅度须控制在 ±1 以内。'
    }
    return '【叙事阻尼器·本轮结算配额：防线冻结（frozen）】本轮未形成有效破防：好感、信任、爱意、沦陷、心理防线等核心关系指标单轮变动幅度须控制在 ±1 以内。'
  }
  if (budget === 'breakthrough') {
    const cap = strict ? 8 : 12
    return `【叙事阻尼器·本轮结算配额：阶段突破（breakthrough）】本轮有效兑现关键筹码或伏笔：允许关系、沦陷或防线指标发生阶段性松动，但百分制连续指标单轮最大变动幅度仍须控制在 ±${cap} 以内，严禁单轮一步拉满或清零。`
  }
  const cap = strict ? 3 : 5
  if (author) {
    return `【叙事阻尼器·本轮结算配额：渐进微调（micro_step）】按既有节奏自然推进：百分制好感、信任、沦陷、唤起、防线等连续指标单轮变动幅度控制在 ±${cap} 以内。`
  }
  return `【叙事阻尼器·本轮结算配额：渐进微调（micro_step）】保持慢热连续惯性：百分制好感、信任、沦陷、唤起、防线等连续指标单轮变动幅度控制在 ±${cap} 以内。`
}

const NON_ATTITUDE_PATH_RE = /(?:金钱|金币|存款|余额|负债|价格|薪水|资产|回合|天数|日期|年份|月份|星期|时刻|时间|年龄|身高|体重|胸围|腰围|臀围|编号|序号|次数|计数|坐标|等级|经验|血量|生命|法力|体力上限|money|gold|coin|cash|balance|debt|price|turn|day|date|year|month|hour|minute|time|age|height|weight|count|index|id|level|lv|exp|hp|mp)\b/i
const POSITIVE_APPROACH_PATH_RE = /(?:好感|爱意|爱情|喜欢|信任|亲密|亲近|依恋|倾心|心动|顺从|服从|臣服|屈服|沦陷|恶堕|堕落|背德|淫乱|敏感|开发|发情|唤起|情欲|性欲|快感|动摇|依赖|affection|favor|love|trust|intimacy|obedience|submission|corruption|depravity|lust|arousal|desire|sensitivity)/i
const RESISTANCE_GUARD_PATH_RE = /(?:抗拒|抵触|防线|心防|戒备|警惕|敌意|防备|羞耻|贞操|忠诚|理智|清醒|怀疑|反感|厌恶|resistance|guard|defense|vigilance|hostility|shame|chastity|loyalty|sanity|suspicion)/i

function decodePointer(pointer) {
  return str(pointer).split('/').slice(1).map(seg => seg.replace(/~1/g, '/').replace(/~0/g, '~'))
}

function readStatLeaf(currentVariables, opPath) {
  const segments = decodePointer(opPath)
  if (!segments.length) return { exists: false, value: undefined, keyPath: '' }
  const statSegments = segments[0] === 'stat_data' ? segments.slice(1) : segments
  let cursor = object(currentVariables).stat_data
  for (const seg of statSegments) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') return { exists: false, value: undefined, keyPath: statSegments.join('/') }
    cursor = cursor[seg]
  }
  return { exists: cursor !== undefined, value: cursor, keyPath: statSegments.join('/') }
}

function deltaBoundsForField(keyPath, currentValue, ruling) {
  if (!Number.isFinite(currentValue)) return null
  const isPositiveAxis = POSITIVE_APPROACH_PATH_RE.test(keyPath)
  const isResistanceAxis = !isPositiveAxis && RESISTANCE_GUARD_PATH_RE.test(keyPath)
  if (!isPositiveAxis && !isResistanceAxis) {
    if (NON_ATTITUDE_PATH_RE.test(keyPath)) return null
    if (currentValue < -100 || currentValue > 100) return null
  }
  const strict = ruling.mode === 'strict'
  const budget = str(ruling.deltaBudget)
  if (budget === 'backfire') {
    if (isPositiveAxis) return { min: -10, max: 0 }
    if (isResistanceAxis) return { min: 0, max: 10 }
    return { min: -6, max: 2 }
  }
  if (budget === 'frozen') {
    if (isPositiveAxis) return { min: -3, max: 1 }
    if (isResistanceAxis) return { min: -1, max: 3 }
    return { min: -1, max: 1 }
  }
  if (budget === 'breakthrough') {
    const cap = strict ? 8 : 12
    return { min: -cap, max: cap }
  }
  // micro_step
  const cap = strict ? 3 : 5
  return { min: -cap, max: cap }
}

export function summarizeDamperRulingOutcome(ruling, meta = {}) {
  if (!ruling || typeof ruling !== 'object') return null
  const explicitSceneShift = ruling.explicitSceneShift === true || meta.explicitSceneShift === true
  const rawThreshold = meta.godmodeThreshold ?? ruling.godmodeThreshold
  const rawLatency = meta.latencyMs ?? ruling.latencyMs
  return {
    status: 'applied',
    source: str(meta.source || ruling.source) || (explicitSceneShift ? 'scene-shift' : 'model'),
    mode: ruling.mode === 'strict' ? 'strict' : 'balanced',
    judgeMode: ruling.judgeMode === 'author' ? 'author' : 'roleplay',
    ...(str(meta.provider || ruling.provider) ? { provider: str(meta.provider || ruling.provider) } : {}),
    ...(str(meta.model || ruling.model) ? { model: str(meta.model || ruling.model) } : {}),
    rulingTier: str(ruling.rulingTier) || 'full_accept',
    deltaBudget: str(ruling.deltaBudget) || 'micro_step',
    leverageScore: Number.isFinite(Number(ruling.leverageScore)) ? Math.round(Number(ruling.leverageScore) * 100) / 100 : 1,
    godmode: Number.isFinite(Number(ruling.godmode)) ? Math.round(Number(ruling.godmode) * 1000) / 1000 : 0,
    retcon: Number.isFinite(Number(ruling.retcon)) ? Math.round(Number(ruling.retcon) * 1000) / 1000 : 0,
    epistemic: Number.isFinite(Number(ruling.epistemic)) ? Math.round(Number(ruling.epistemic) * 1000) / 1000 : 0,
    ...(Number.isFinite(Number(rawThreshold)) ? { godmodeThreshold: Math.round(Number(rawThreshold) * 100) / 100 } : {}),
    explicitSceneShift,
    clampMvuDelta: ruling.clampMvuDelta !== false,
    fallbackStateForPlainCards: ruling.fallbackStateForPlainCards !== false,
    ...(str(meta.stateKind || ruling.stateKind) ? { stateKind: str(meta.stateKind || ruling.stateKind) } : {}),
    ...(Number.isFinite(Number(rawLatency)) ? { latencyMs: Math.max(0, Math.round(Number(rawLatency))) } : {}),
    ...(str(meta.judgeTier || ruling.judgeTier) ? { judgeTier: str(meta.judgeTier || ruling.judgeTier) } : {}),
    ...(Array.isArray(meta.safetyBlockedTiers) && meta.safetyBlockedTiers.length
      ? { safetyBlockedTiers: meta.safetyBlockedTiers.filter(tier => DAMPER_INPUT_TIERS.includes(tier)), safetyEscalated: true }
      : {}),
    ...((meta.retriedSafetyFallback ?? ruling.retriedSafetyFallback) === true ? { retriedSafetyFallback: true } : {})
  }
}

export function clampMvuSubmissionOperationsWithReport(submission, currentVariables, ruling) {
  if (!submission || !Array.isArray(submission.operations) || !ruling) {
    return { submission, report: null }
  }
  const baseReport = {
    mode: ruling.mode === 'strict' ? 'strict' : 'balanced',
    judgeMode: ruling.judgeMode === 'author' ? 'author' : 'roleplay',
    rulingTier: str(ruling.rulingTier) || 'full_accept',
    deltaBudget: str(ruling.deltaBudget) || 'micro_step',
    leverageScore: Number.isFinite(Number(ruling.leverageScore)) ? Math.round(Number(ruling.leverageScore) * 100) / 100 : 1,
    explicitSceneShift: ruling.explicitSceneShift === true,
    clampEnabled: ruling.clampMvuDelta !== false
  }
  if (ruling.clampMvuDelta === false) {
    return {
      submission,
      report: { ...baseReport, evaluatedCount: 0, clampedCount: 0, clamped: [] }
    }
  }
  const nextOps = []
  const clamped = []
  let evaluatedCount = 0
  for (const op of submission.operations) {
    if (!op || typeof op !== 'object') continue
    if ((op.op === 'delta' || op.op === 'replace' || op.op === 'add') && typeof op.value === 'number' && Number.isFinite(op.value)) {
      const leaf = readStatLeaf(currentVariables, op.path)
      if (leaf.exists && typeof leaf.value === 'number' && Number.isFinite(leaf.value)) {
        const bounds = deltaBoundsForField(leaf.keyPath, leaf.value, ruling)
        if (bounds) {
          evaluatedCount += 1
          const rawDelta = op.op === 'delta' ? op.value : (op.value - leaf.value)
          const integerValues = Number.isInteger(leaf.value) && Number.isInteger(rawDelta)
          const roundVal = n => integerValues ? Math.round(n) : Math.round(n * 100) / 100
          let clampedDelta = Math.min(bounds.max, Math.max(bounds.min, rawDelta))
          clampedDelta = roundVal(clampedDelta)
          const wasClamped = Math.abs(clampedDelta - rawDelta) > 1e-6
          if (wasClamped) {
            const requestedAfter = roundVal(leaf.value + rawDelta)
            const finalAfter = roundVal(leaf.value + clampedDelta)
            clamped.push({
              path: str(op.path),
              operation: str(op.op),
              before: String(leaf.value),
              requestedAfter: String(requestedAfter),
              after: String(finalAfter),
              requestedDelta: roundVal(rawDelta),
              clampedDelta,
              dropped: clampedDelta === 0
            })
          }
          if (clampedDelta === 0) continue
          if (op.op === 'delta') nextOps.push({ ...op, value: clampedDelta })
          else nextOps.push({ ...op, value: Number.isInteger(leaf.value) && Number.isInteger(clampedDelta) ? leaf.value + clampedDelta : Math.round((leaf.value + clampedDelta) * 100) / 100 })
          continue
        }
      }
    }
    nextOps.push(op)
  }
  return {
    submission: { ...submission, operations: nextOps },
    report: {
      ...baseReport,
      evaluatedCount,
      clampedCount: clamped.length,
      clamped
    }
  }
}

export function clampMvuSubmissionOperations(submission, currentVariables, ruling) {
  return clampMvuSubmissionOperationsWithReport(submission, currentVariables, ruling).submission
}

function recentStoryExcerpt(chat, excludeAssistantIndex = -1, { identity = null, judgeMode = 'roleplay' } = {}) {
  const messages = Array.isArray(chat && chat.messages) ? chat.messages : []
  const picked = []
  const userLabel = judgeMode === 'author'
    ? '【前轮玩家行动】'
    : identity?.isExplicitName
      ? `【前轮受控角色（${identity.playerName}）行动】`
      : '【前轮受控角色行动】'
  for (let i = messages.length - 1; i >= 0 && picked.length < 3; i--) {
    if (i === excludeAssistantIndex) continue
    const msg = messages[i]
    if (!msg || !['user', 'assistant'].includes(msg.role)) continue
    const swipeId = Math.max(0, Number(msg.swipeId) || 0)
    const body = str(Array.isArray(msg.swipes) && msg.swipes[swipeId] ? msg.swipes[swipeId] : (msg.projectionText || msg.text || msg.sourceText)).trim()
    if (!body) continue
    const label = msg.role === 'assistant' ? '【近期剧情片段】' : userLabel
    picked.unshift(label + body.slice(-420))
  }
  return picked.join('\n')
}

function buildRoleplayIdentitySection(identity) {
  const actorLine = identity.isExplicitName
    ? `受控角色（玩家扮演的主角）：${identity.playerName}`
    : `受控角色（玩家扮演的主角）：${identity.playerName}（未指定具体姓名，通常以第一/二人称“我/你”指代）`
  const selfRefHint = identity.isExplicitName
    ? `第一人称（我）、第二人称（你）或第三人称姓名（${identity.playerName}）`
    : '第一人称（我）、第二人称（你）或第三人称指代主角本人'
  return [
    '【角色身份与操控边界】',
    actorLine,
    identity.userProfileSummary ? `玩家偏好与背景摘要：${identity.userProfileSummary}` : '',
    identity.playerPersonaSummary ? `受控角色人设摘要：${identity.playerPersonaSummary}` : '',
    identity.knownNpcs.length ? `已知其他角色（NPC，不受玩家直接操控）：${identity.knownNpcs.join('、')}` : '',
    `操控边界：本轮输入使用${selfRefHint}描写受控角色自身的言行、动作尝试、提问或心理活动均属合法控制，不算越权代笔；仅当替其他角色（NPC）直接指定心理活动、感情归属、服从妥协、答应结果或生理峰值反应时，才构成越权。`
  ].filter(Boolean).join('\n')
}

export function buildJudgeMaterial({ chat, card, userText, stateSnapshot, config, excludeAssistantIndex = -1, identity = null }) {
  const actorIdentity = identity || resolveDamperActorIdentity({ chat, card })
  const isAuthor = config?.judgeMode === 'author'
  const expand = text => expandDamperIdentityMacros(text, actorIdentity)
  const personaParts = [
    card?.name ? `角色卡名：${str(card.name)}` : '',
    card?.description ? `核心设定：${expand(card.description).slice(0, 700)}` : '',
    card?.personality ? `性格特征：${expand(card.personality).slice(0, 350)}` : ''
  ].filter(Boolean).join('\n')
  const personaHeader = isAuthor
    ? '【角色人设摘要】'
    : '【角色人设摘要】（角色卡/世界设定，非受控角色）'
  const guides = Array.isArray(chat?.guides) && chat.guides.length
    ? '【本局指导 Guide】' + chat.guides.map(g => expand(g?.text ?? g)).filter(Boolean).join('；').slice(0, 400)
    : ''
  const expandedPosture = expand(str(chat?.posture).trim())
  const roleplayInputHeader = actorIdentity.isExplicitName
    ? `【本轮受控角色（${actorIdentity.playerName}）输入】`
    : '【本轮受控角色输入】'
  const rawMaterial = [
    isAuthor
      ? '【视角说明】当前为写作模式：作者拥有全知视角，可为任意角色落笔、编排群体行动、切换镜头与场景。判定只看新增内容是否与既有设定矛盾（吃书）、角色是否失真、视角是否穿帮，不存在「越权代笔」这回事。'
      : buildRoleplayIdentitySection(actorIdentity),
    config?.preamble ? `【附加裁判准则】${str(config.preamble).trim()}` : '',
    personaParts ? `${personaHeader}\n${personaParts}` : '',
    `【当前状态锚点（${stateSnapshot.kind === 'mvu' ? 'MVU 变量表' : '通用四维状态'}）】\n${JSON.stringify(stateSnapshot.data || {})}`,
    expandedPosture ? `【上一轮结算现场姿势】\n${expandedPosture.slice(0, 320)}` : '',
    guides,
    recentStoryExcerpt(chat, excludeAssistantIndex, { identity: actorIdentity, judgeMode: config?.judgeMode }),
    isAuthor
      ? `【本轮续写输入（作者视角，可落笔任意角色）】\n${str(userText).trim().slice(0, 2000)}`
      : `${roleplayInputHeader}\n${str(userText).trim().slice(0, 2000)}`
  ].filter(Boolean).join('\n\n')
  return config?.desensitizeR18 !== false ? desensitizeForDecisionJudge(rawMaterial) : rawMaterial
}

// 附加题合并上限：单趟请求里最多带 8 个插件批次、16 道附加题
const MAX_MERGED_PLUGIN_BATCHES = 8
const MAX_MERGED_PLUGIN_QUESTIONS = 16

// 把插件附加题规范化并按 plg_<idx>_<id> 分配内部键名；单个插件不合法/协议不支持时只跳过该插件
function normalizeExtraQuestionBatches(extraQuestions, protocol) {
  const batches = []
  if (!Array.isArray(extraQuestions) || !extraQuestions.length) return batches
  let total = 0
  for (const raw of extraQuestions) {
    if (batches.length >= MAX_MERGED_PLUGIN_BATCHES || total >= MAX_MERGED_PLUGIN_QUESTIONS) break
    const item = object(raw)
    const owner = str(item.owner).trim()
    if (!owner) continue
    let normalized
    try {
      normalized = normalizePluginQuestions(item.questions, protocol)
    } catch {
      // 题目不合法或当前协议不支持该题型：只丢这个插件的题，阻尼器主判定照常进行
      continue
    }
    const room = MAX_MERGED_PLUGIN_QUESTIONS - total
    const picked = normalized.slice(0, room)
    if (!picked.length) continue
    const index = batches.length
    batches.push({
      owner,
      questions: picked.map(q => ({ ...q, id: `plg_${index}_${q.id}`, localId: q.id }))
    })
    total += picked.length
  }
  return batches
}

function mergeExtraQuestions(target, extraBatches) {
  for (const batch of extraBatches || []) {
    for (const q of batch.questions) {
      target[q.id] = q.type === 'noul'
        ? { type: 'noul', instructions: q.instructions }
        : { type: q.type, instructions: q.instructions, criteria: q.criteria }
    }
  }
}

// 同一份响应里按插件批次解析附加题答案；单插件解析异常只置空该插件，不影响阻尼主结果
function parseMergedPluginAnswers(protocol, data, extraBatches) {
  const result = {}
  if (!data || !Array.isArray(extraBatches) || !extraBatches.length) return result
  for (const batch of extraBatches) {
    try {
      const parsed = parsePluginDecisionResponse(protocol, data, batch.questions)
      const answers = {}
      for (const q of batch.questions) {
        if (parsed[q.id] !== undefined) answers[q.localId] = parsed[q.id]
      }
      result[batch.owner] = answers
    } catch {
      result[batch.owner] = null
    }
  }
  return result
}

function buildProviderRequest(config, material, customBinaryQuestions = null, extraBatches = null, identity = null) {
  const url = damperEndpointUrl(config)
  if (!url) return null
  const protocol = DAMPER_PROVIDERS[config.provider]?.protocol || 'gemini'
  if (protocol === 'gemini') {
    const questions = customBinaryQuestions
      ? Object.fromEntries(customBinaryQuestions.map(q => [q.id, { type: 'noul', instructions: q.text }]))
      : { ...damperQuestionSet(config, identity) }
    mergeExtraQuestions(questions, extraBatches)
    const body = JSON.stringify({ model: config.model, input: material, questions })
    return { protocol, url, body, authHeader: key => ({ 'x-goog-api-key': key, 'Content-Type': 'application/json' }) }
  }
  const list = customBinaryQuestions || damperBinaryQuestionSet(config, identity)
  if (protocol === 'jev') {
    const questions = Object.fromEntries(list.map(q => [q.id, { type: 'noul', instructions: q.text }]))
    // jev 只支持 noul 是非概率题，附加题已在规范化阶段按协议过滤
    mergeExtraQuestions(questions, extraBatches)
    const body = JSON.stringify({ model: config.model, state: material, questions })
    return { protocol, url, body, authHeader: key => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }) }
  }
  const questions = list.map(q => ({ type: 'predicate', name: q.id, instructions: q.text }))
  for (const batch of extraBatches || []) {
    for (const q of batch.questions) questions.push({ type: 'predicate', name: q.id, instructions: q.instructions })
  }
  const body = JSON.stringify({ model: config.model, input: material, questions })
  return { protocol, url, body, authHeader: key => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }) }
}

function parseTurnDecisionResponse(protocol, data, config = null) {
  const author = config?.judgeMode === 'author'
  if (protocol === 'gemini') {
    const answers = object(data && data.answers)
    const godmode = Number(answers.godmode_outcome?.noul)
    const retcon = Number(answers.unfounded_retcon?.noul)
    const epistemic = Number(answers.epistemic_violation?.noul)
    const leverageScore = Number(answers.leverage_score?.score)
    const rulingTier = str(answers.ruling_tier?.choice)
    const deltaBudget = str(answers.mvu_delta_budget?.choice)
    if (![godmode, retcon, epistemic, leverageScore].every(v => Number.isFinite(v)) || !rulingTier || !deltaBudget) {
      throw error('DAMPER_INVALID_RESPONSE', '决策模型返回格式不完整')
    }
    return { godmode, retcon, epistemic, leverageScore, rulingTier, deltaBudget, overreachProb: Number(answers.ruling_tier?.probabilities?.resist_pushback || 0) }
  }
  const answers = protocol === 'jev'
    ? object(data && data.answers)
    : Object.fromEntries((Array.isArray(data?.answers) ? data.answers : []).map(item => [item.name, item]))
  const probOf = id => {
    const entry = answers[id]
    const value = protocol === 'jev' ? Number(entry?.noul) : Number(entry?.probability)
    if (!Number.isFinite(value) || value < 0 || value > 1) throw error('DAMPER_INVALID_RESPONSE', '决策模型返回概率无效')
    return value
  }
  const godmode = probOf('godmode_outcome')
  const retcon = probOf('unfounded_retcon')
  const epistemic = probOf('epistemic_violation')
  const strongLeverage = probOf('strong_leverage')
  const overreaches = probOf('overreaches_state')
  const backfire = probOf('triggers_backfire')
  const leverageScore = strongLeverage * 3
  let rulingTier = 'full_accept'
  if (author ? retcon >= 0.72 : (godmode >= 0.72 || retcon >= 0.72 || epistemic >= 0.72)) rulingTier = 'strip_delusion'
  else if (overreaches >= 0.65 && strongLeverage < 0.45) rulingTier = 'resist_pushback'
  else if (overreaches >= 0.5 && strongLeverage >= 0.45) rulingTier = 'conflicted_half_step'
  else if (backfire >= 0.55) rulingTier = 'costly_advance'
  let deltaBudget = 'micro_step'
  if (backfire >= 0.65) deltaBudget = 'backfire'
  else if (rulingTier === 'strip_delusion' || rulingTier === 'resist_pushback') deltaBudget = 'frozen'
  else if (strongLeverage >= 0.72 && overreaches < 0.7) deltaBudget = 'breakthrough'
  return { godmode, retcon, epistemic, leverageScore, rulingTier, deltaBudget, overreachProb: overreaches }
}

const PLUGIN_QUESTION_ID = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const PLUGIN_CHOICE_KEY = /^[A-Za-z0-9_.-]{1,64}$/
const PLUGIN_QUESTION_TYPES = new Set(['noul', 'choice', 'score'])

function extractDecisionUsage(body) {
  if (!body?.usage || typeof body.usage !== 'object') return undefined
  return {
    inputTokens: Number(body.usage.total_input_tokens ?? body.usage.input_tokens ?? 0),
    outputTokens: Number(body.usage.total_output_tokens ?? body.usage.output_tokens ?? 0)
  }
}

function judgeProtocolFor(config) {
  return DAMPER_PROVIDERS[config?.provider]?.protocol || 'gemini'
}

function judgeCapabilitiesForProtocol(protocol) {
  return {
    noul: true,
    choice: protocol === 'gemini',
    score: protocol === 'gemini'
  }
}

// 校验并规范化插件传入的决策题目清单，按当前协议阻断不支持的题型
function normalizePluginQuestions(questions, protocol) {
  if (!Array.isArray(questions) || !questions.length || questions.length > 16) {
    throw error('DAMPER_INVALID_INPUT', 'questions 必须为 1 至 16 条题目组成的数组')
  }
  const seen = new Set()
  const supportsStructured = protocol === 'gemini'
  return questions.map((raw, index) => {
    const item = object(raw)
    const id = str(item.id).trim()
    if (!PLUGIN_QUESTION_ID.test(id)) {
      throw error('DAMPER_INVALID_INPUT', `第 ${index + 1} 题的 id 格式无效`)
    }
    if (seen.has(id)) {
      throw error('DAMPER_INVALID_INPUT', `题目 id 重复：${id}`)
    }
    seen.add(id)
    const type = item.type === undefined ? 'noul' : str(item.type).trim()
    if (!PLUGIN_QUESTION_TYPES.has(type)) {
      throw error('DAMPER_INVALID_INPUT', `未知题型：${type}`)
    }
    if (type !== 'noul' && !supportsStructured) {
      throw error('DAMPER_UNSUPPORTED_QUESTION_TYPE', `当前决策模型协议（${protocol}）仅支持 noul 是非概率题，暂不支持 ${type}`)
    }
    const instructions = str(item.instructions).trim()
    if (!instructions || instructions.length > 2000) {
      throw error('DAMPER_INVALID_INPUT', `题目 ${id} 的 instructions 必须为 1 至 2000 字符的非空文本`)
    }
    if (type === 'noul') return { id, type, instructions }
    if (type === 'score') {
      if (!Array.isArray(item.criteria) || item.criteria.length < 2 || item.criteria.length > 10) {
        throw error('DAMPER_INVALID_INPUT', `score 题目 ${id} 的 criteria 必须为 2 至 10 项字符串数组`)
      }
      const criteria = item.criteria.map(entry => str(entry).trim())
      if (criteria.some(text => !text || text.length > 500)) {
        throw error('DAMPER_INVALID_INPUT', `score 题目 ${id} 的每项档位说明必须为 1 至 500 字符`)
      }
      return { id, type, instructions, criteria }
    }
    const rawCriteria = object(item.criteria)
    const keys = Object.keys(rawCriteria)
    if (keys.length < 2 || keys.length > 30) {
      throw error('DAMPER_INVALID_INPUT', `choice 题目 ${id} 的 criteria 必须包含 2 至 30 个选项键`)
    }
    const criteria = {}
    for (const key of keys) {
      if (!PLUGIN_CHOICE_KEY.test(key)) {
        throw error('DAMPER_INVALID_INPUT', `choice 题目 ${id} 的选项键格式无效：${key}`)
      }
      const desc = str(rawCriteria[key]).trim()
      if (!desc || desc.length > 500) {
        throw error('DAMPER_INVALID_INPUT', `choice 题目 ${id} 的选项 ${key} 说明必须为 1 至 500 字符`)
      }
      criteria[key] = desc
    }
    return { id, type, instructions, criteria }
  })
}

function buildPluginDecisionRequest(config, material, questions) {
  const url = damperEndpointUrl(config)
  if (!url) return null
  const protocol = judgeProtocolFor(config)
  if (protocol === 'gemini') {
    const questionMap = Object.fromEntries(questions.map(q => [
      q.id,
      q.type === 'noul'
        ? { type: 'noul', instructions: q.instructions }
        : { type: q.type, instructions: q.instructions, criteria: q.criteria }
    ]))
    const body = JSON.stringify({ model: config.model, input: material, questions: questionMap })
    return { protocol, url, body, authHeader: key => ({ 'x-goog-api-key': key, 'Content-Type': 'application/json' }) }
  }
  if (protocol === 'jev') {
    const questionMap = Object.fromEntries(questions.map(q => [q.id, { type: 'noul', instructions: q.instructions }]))
    const body = JSON.stringify({ model: config.model, state: material, questions: questionMap })
    return { protocol, url, body, authHeader: key => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }) }
  }
  const body = JSON.stringify({
    model: config.model,
    input: material,
    questions: questions.map(q => ({ type: 'predicate', name: q.id, instructions: q.instructions }))
  })
  return { protocol, url, body, authHeader: key => ({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }) }
}

function parsePluginDecisionResponse(protocol, data, questions) {
  const answers = {}
  if (protocol === 'gemini') {
    const rawAnswers = object(data?.answers)
    for (const q of questions) {
      const entry = object(rawAnswers[q.id])
      const confidence = Number(entry.confidence)
      const extra = Number.isFinite(confidence) ? { confidence } : {}
      if (q.type === 'noul') {
        const probability = Number(entry.noul)
        if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
          throw error('DAMPER_INVALID_RESPONSE', `决策模型返回的题目 ${q.id} 概率无效`)
        }
        answers[q.id] = { type: 'noul', probability, ...extra }
      } else if (q.type === 'score') {
        const score = Number(entry.score)
        if (!Number.isFinite(score)) {
          throw error('DAMPER_INVALID_RESPONSE', `决策模型返回的题目 ${q.id} 评分无效`)
        }
        answers[q.id] = { type: 'score', score, ...extra }
      } else {
        const choice = str(entry.choice).trim()
        if (!choice || !Object.hasOwn(q.criteria, choice)) {
          throw error('DAMPER_INVALID_RESPONSE', `决策模型返回的题目 ${q.id} 选项无效`)
        }
        const rawProbs = entry.probabilities && typeof entry.probabilities === 'object' ? entry.probabilities : null
        let probabilities
        if (rawProbs) {
          const clean = {}
          for (const [k, v] of Object.entries(rawProbs)) {
            const num = Number(v)
            if (Object.hasOwn(q.criteria, k) && Number.isFinite(num)) clean[k] = num
          }
          if (Object.keys(clean).length) probabilities = clean
        }
        answers[q.id] = { type: 'choice', choice, ...(probabilities ? { probabilities } : {}), ...extra }
      }
    }
    return answers
  }
  const rawAnswers = protocol === 'jev'
    ? object(data?.answers)
    : Object.fromEntries((Array.isArray(data?.answers) ? data.answers : []).map(item => [item?.name, item]))
  for (const q of questions) {
    const entry = object(rawAnswers[q.id])
    const probability = protocol === 'jev' ? Number(entry.noul) : Number(entry.probability)
    if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
      throw error('DAMPER_INVALID_RESPONSE', `决策模型返回的题目 ${q.id} 概率无效`)
    }
    const confidence = Number(entry.confidence)
    answers[q.id] = {
      type: 'noul',
      probability,
      ...(Number.isFinite(confidence) ? { confidence } : {})
    }
  }
  return answers
}

const SAFETY_ERROR_CODES = new Set(['safety', 'prohibited_content', 'blocklist', 'image_safety', 'content_blocked', 'safety_blocked', 'harmful_content', 'sexual_content'])
const SAFETY_HINT = /safety|prohibit|blocklist|blocked|harmful|policy|content.?filter|inappropriate|敏感|违规|不当|拦截/i

// Providers disagree about how a rejected input surfaces: some use a semantic code,
// some return INVALID_ARGUMENT plus prose, some only a 400/422 with a policy sentence.
function isSafetyRejection(status, body) {
  const errorBody = object(body && body.error ? body.error : {})
  const code = str(errorBody.code).toLowerCase()
  if (SAFETY_ERROR_CODES.has(code)) return true
  const statusText = str(errorBody.status).toLowerCase()
  if (SAFETY_ERROR_CODES.has(statusText)) return true
  const details = Array.isArray(errorBody.details) ? errorBody.details : []
  if (details.some(detail => {
    const item = object(detail)
    return [item.reason, item.errorReason, item.code].some(value => SAFETY_ERROR_CODES.has(str(value).toLowerCase()))
  })) return true
  const message = str(errorBody.message)
  if (!message) return false
  if (!SAFETY_HINT.test(message)) return false
  return status === 400 || status === 422 || /prohibit|policy|safety/.test(statusText)
}

export function createNarrativeDamper({ getConfig, credentials, fetch: send = globalThis.fetch, log = () => {} }) {
  const decisionCache = new Map()
  const activeTurnRulings = new Map()
  // 远端过滤在短时间内的拦截记忆：同一提供方刚被拦过，下一轮风险内容直接降一层送审，
  // 避免每回合都先吃一次被拒的往返（每回合 ~1.4s）。
  const safetySticky = new Map()

  function rememberCache(map, key, value, limit = 80) {
    if (map.has(key)) map.delete(key)
    map.set(key, value)
    while (map.size > limit) map.delete(map.keys().next().value)
  }

  async function resolveCredential(config) {
    const store = credentials?.()
    if (!store?.resolve) return null
    const own = await store.resolve(DAMPER_KEY_REFS[config.provider])
    if (own?.value) return own.value
    if (config.keyName) {
      const env = await store.resolve(config.keyName)
      if (env?.value) return env.value
    }
    return null
  }

  async function sendOnce(request, apiKey, signal) {
    const response = await send(request.url, {
      method: 'POST',
      headers: request.authHeader(apiKey),
      body: request.body,
      signal,
      redirect: 'error'
    })
    let body = null
    try { body = await response.json() } catch { body = null }
    if (!response.ok) {
      if (isSafetyRejection(response.status, body)) {
        throw error('DAMPER_SAFETY_BLOCKED', '决策请求触发输入敏感词拦截')
      }
      if (response.status === 401 || response.status === 403) {
        throw error('DAMPER_AUTH_ERROR', 'API Key 无效或无权访问该决策模型')
      }
      if (response.status === 404 || response.status === 405) {
        throw error('DAMPER_ENDPOINT_ERROR', `决策服务返回 HTTP ${response.status}。请确认服务支持所选决策 API，并检查 POST 路径和模型名称`)
      }
      if (response.status === 429) {
        throw error('DAMPER_RATE_LIMIT', '决策模型请求触发速率限制')
      }
      throw error('DAMPER_HTTP_ERROR', `决策模型服务返回 HTTP ${response.status}`)
    }
    if (!body || typeof body !== 'object') throw error('DAMPER_INVALID_RESPONSE', '决策模型未返回有效 JSON')
    return body
  }

  async function sendAttempt(request, apiKey, budgetMs, controller) {
    let timer
    try {
      return await Promise.race([
        new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(error('DAMPER_TIMEOUT', '决策模型响应超时')) }, budgetMs)
        }),
        sendOnce(request, apiKey, controller.signal)
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  async function runTurnQuery({ materials, config, extraBatches = null, identity = null }) {
    const ladder = Array.isArray(materials) && materials.length ? materials : []
    if (!ladder.length) return { ok: false, code: 'DAMPER_INACTIVE', latencyMs: 0, decision: null }
    const request = buildProviderRequest(config, ladder[0].material, null, extraBatches, identity)
    if (!request) return { ok: false, code: 'DAMPER_INACTIVE', latencyMs: 0, decision: null }
    const start = performance.now()
    const controller = new AbortController()
    const blockedTiers = []
    let judgeTier = ladder[0].tier
    try {
      const apiKey = await resolveCredential(config)
      if (!apiKey) throw error('DAMPER_NO_KEY', '尚未配置决策模型 API Key')
      let body = null
      for (let index = 0; index < ladder.length; index++) {
        const item = ladder[index]
        judgeTier = item.tier
        const attempt = index === 0 ? request : buildProviderRequest(config, item.material, null, extraBatches, identity)
        if (!attempt) throw error('DAMPER_INACTIVE', '决策接口地址无效')
        try {
          // Each projection tier is cheaper to judge but needs its own round trip: give the
          // ladder a slightly larger budget than a single call so escalation is not cut short.
          body = await sendAttempt(attempt, apiKey, config.timeoutMs + index * 1200, controller)
          break
        } catch (cause) {
          const canEscalate = cause?.code === 'DAMPER_SAFETY_BLOCKED'
            && index < ladder.length - 1
            && !controller.signal.aborted
          if (!canEscalate) throw cause
          blockedTiers.push(item.tier)
        }
      }
      if (!body) throw error('DAMPER_SAFETY_BLOCKED', '决策请求触发输入敏感词拦截')
      const rawDecision = parseTurnDecisionResponse(request.protocol, body, config)
      const ruling = normalizeDecisionRuling(rawDecision, config)
      const latencyMs = Math.round(performance.now() - start)
      const usage = body.usage ? {
        inputTokens: Number(body.usage.total_input_tokens ?? body.usage.input_tokens ?? 0),
        outputTokens: Number(body.usage.total_output_tokens ?? body.usage.output_tokens ?? 0)
      } : undefined
      const stat = { kind: 'narrative-damper', provider: config.provider, model: config.model, code: 'OK', latencyMs, judgeTier, rulingTier: ruling.rulingTier, deltaBudget: ruling.deltaBudget, ...(blockedTiers.length ? { safetyBlockedTiers: blockedTiers } : {}), ...(usage ? { usage } : {}) }
      log(stat)
      return { ok: true, code: 'OK', latencyMs, ruling, usage, judgeTier, safetyBlockedTiers: blockedTiers, retriedSafetyFallback: blockedTiers.length > 0, body }
    } catch (cause) {
      controller.abort()
      const known = ['DAMPER_TIMEOUT', 'DAMPER_NO_KEY', 'DAMPER_SAFETY_BLOCKED', 'DAMPER_AUTH_ERROR', 'DAMPER_ENDPOINT_ERROR', 'DAMPER_RATE_LIMIT', 'DAMPER_HTTP_ERROR', 'DAMPER_INVALID_RESPONSE']
      const code = known.includes(cause?.code) ? cause.code : 'DAMPER_ERROR'
      const latencyMs = Math.round(performance.now() - start)
      const safeBlockedTiers = cause?.code === 'DAMPER_SAFETY_BLOCKED' ? blockedTiers.concat(judgeTier) : blockedTiers
      log({ kind: 'narrative-damper', provider: config.provider, model: config.model, code, latencyMs, judgeTier, ...(safeBlockedTiers.length ? { safetyBlockedTiers: safeBlockedTiers } : {}) })
      return { ok: false, code, message: str(cause?.message || code), latencyMs, ruling: null, judgeTier, safetyBlockedTiers: safeBlockedTiers }
    }
  }

  return {
    async enabled() {
      const config = normalizeNarrativeDamperConfig(await getConfig())
      return config.enabled === true
    },

    async credentialStatus(provider, keyName = '') {
      if (!Object.hasOwn(DAMPER_KEY_REFS, provider)) throw error('DAMPER_INVALID_CONFIG', '未知提供方')
      if (typeof keyName !== 'string' || (keyName !== '' && !DAMPER_KEY_NAME.test(keyName))) throw error('DAMPER_INVALID_CONFIG', '环境变量名称无效')
      const store = credentials?.()
      const own = await store?.describe?.(DAMPER_KEY_REFS[provider])
      if (own?.configured) return { configured: true, source: own.source === 'file' ? 'stored' : own.source || 'stored' }
      const effectiveKeyName = keyName || DAMPER_PROVIDERS[provider].keyName
      const info = effectiveKeyName ? await store?.describe?.(effectiveKeyName) : null
      return info?.configured === true
        ? { configured: true, source: info.source || 'env', keyName: effectiveKeyName }
        : { configured: false, source: null, keyName: effectiveKeyName }
    },

    async isReference(value) {
      return typeof value === 'string' && DAMPER_KEY_NAME.test(value) && (await credentials?.()?.describe?.(value))?.configured === true
    },

    async setKey(provider, key) {
      if (!Object.hasOwn(DAMPER_KEY_REFS, provider)) throw error('DAMPER_INVALID_CONFIG', '未知提供方')
      const store = credentials?.()
      if (!store?.set) throw error('DAMPER_KEY_STORE_UNAVAILABLE', '当前宿主环境未提供密钥安全存储')
      await (key === null ? store.unset(DAMPER_KEY_REFS[provider]) : store.set(DAMPER_KEY_REFS[provider], key))
    },

    async test(draftConfig) {
      const saved = normalizeNarrativeDamperConfig(await getConfig())
      const config = draftConfig === undefined ? saved : validateNarrativeDamperConfig(draftConfig)
      const url = damperEndpointUrl(config)
      if (!url) return { ok: false, latencyMs: 0, error: { code: 'DAMPER_INVALID_URL', message: '请先填写有效的自定义接口地址' } }
      // Prevent testing an unsaved custom URL with a stored secret from another endpoint.
      if (url !== fixedDamperUrl(config.provider) && !(saved.provider === config.provider && saved.keyName === config.keyName && damperEndpointUrl(saved) === url)) {
        return { ok: false, latencyMs: 0, error: { code: 'DAMPER_KEY_URL_MISMATCH', message: '请先保存自定义接口地址与密钥设置，再测试连接' } }
      }
      const probeReq = buildProviderRequest({ ...config, enabled: true }, 'A cat sleeps peacefully on the warm windowsill.', [
        { id: 'probe', text: 'Is a cat sleeping on the windowsill?' }
      ])
      const start = performance.now()
      const controller = new AbortController()
      let timer
      try {
        const apiKey = await resolveCredential(config)
        if (!apiKey) return { ok: false, latencyMs: 0, error: { code: 'DAMPER_NO_KEY', message: '尚未配置 API Key' } }
        const body = await Promise.race([
          new Promise((_, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(error('DAMPER_TIMEOUT', '连接超时')) }, Math.max(1500, config.timeoutMs))
          }),
          sendOnce(probeReq, apiKey, controller.signal)
        ])
        const protocol = probeReq.protocol
        const prob = protocol === 'gemini' || protocol === 'jev'
          ? Number(body?.answers?.probe?.noul)
          : Number((Array.isArray(body?.answers) ? body.answers.find(a => a.name === 'probe') : null)?.probability)
        if (!Number.isFinite(prob) || prob < 0 || prob > 1) {
          return { ok: false, latencyMs: Math.round(performance.now() - start), error: { code: 'DAMPER_INVALID_RESPONSE', message: '服务返回了非预期的决策响应结构' } }
        }
        return { ok: true, latencyMs: Math.round(performance.now() - start), sampleProbability: Math.round(prob * 1000) / 1000 }
      } catch (cause) {
        controller.abort()
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          error: { code: str(cause?.code || 'DAMPER_ERROR'), message: str(cause?.message || '连接测试失败') }
        }
      } finally {
        clearTimeout(timer)
      }
    },

    async evaluateTurn({ chat, card, turn, userText, excludeAssistantIndex = -1, extraQuestions = [] }) {
      const activeKey = chat?.id ? `${chat.id}:${Number(turn) || 0}` : ''
      if (activeKey) activeTurnRulings.delete(activeKey)
      const config = normalizeNarrativeDamperConfig(await getConfig())
      if (!config.enabled || !chat || !['story', 'script'].includes(chat.mode || 'story')) return null
      const trimmedInput = str(userText).trim()
      if (!trimmedInput) return null
      const protocol = judgeProtocolFor(config)
      const posture = str(chat.posture)
      // 插件附加题与阻尼器自身题目合并进同一趟请求；题目不合法或协议不支持的插件单独跳过
      const extraBatches = normalizeExtraQuestionBatches(extraQuestions, protocol)

      const effectiveThreshold = config.mode === 'strict'
        ? Math.max(0.5, Math.round((config.godmodeThreshold - 0.08) * 100) / 100)
        : config.godmodeThreshold
      const stateSnapshot = readDamperStateSnapshot(chat, {
        excludeAssistantIndex,
        fallbackForPlain: config.fallbackStateForPlainCards !== false
      })
      const explicitSceneShift = isExplicitSceneShiftInput(trimmedInput)
      if (explicitSceneShift) {
        const sceneRuling = {
          mode: config.mode,
          judgeMode: config.judgeMode === 'author' ? 'author' : 'roleplay',
          godmode: 0,
          retcon: 0,
          epistemic: 0,
          leverageScore: 1.5,
          rulingTier: 'full_accept',
          deltaBudget: 'micro_step',
          clampMvuDelta: config.clampMvuDelta !== false,
          fallbackStateForPlainCards: config.fallbackStateForPlainCards !== false,
          explicitSceneShift: true
        }
        const rulingText = compileTurnRuling(sceneRuling, { stateSnapshot, posture: chat.posture, explicitSceneShift: true })
        const outcome = summarizeDamperRulingOutcome(sceneRuling, {
          source: 'scene-shift',
          explicitSceneShift: true,
          stateKind: stateSnapshot.kind,
          latencyMs: 0
        })
        if (activeKey) rememberCache(activeTurnRulings, activeKey, { ruling: sceneRuling, rulingText, outcome, stateSnapshot, posture, pluginAnswers: {} })
        return { ruling: sceneRuling, rulingText, stateSnapshot, outcome }
      }

      const actorIdentity = resolveDamperActorIdentity({ chat, card })
      const cacheFingerprint = createHash('sha256').update(JSON.stringify({
        chatId: str(chat.id),
        branchId: str(chat.timeline?.branchId),
        turn: Number(turn) || 0,
        posture: str(chat.posture),
        actorIdentity: {
          playerName: actorIdentity.playerName,
          isExplicitName: actorIdentity.isExplicitName,
          cardName: actorIdentity.cardName,
          userProfileSummary: actorIdentity.userProfileSummary,
          playerPersonaSummary: actorIdentity.playerPersonaSummary,
          knownNpcs: actorIdentity.knownNpcs
        },
        state: stateSnapshot,
        input: trimmedInput,
        extra: extraBatches.map(batch => ({
          owner: batch.owner,
          questions: batch.questions.map(q => ({ id: q.id, type: q.type, instructions: q.instructions, criteria: q.criteria ?? null }))
        })),
        config: {
          mode: config.mode,
          judgeMode: config.judgeMode,
          provider: config.provider,
          model: config.model,
          baseUrl: config.baseUrl,
          godmodeThreshold: config.godmodeThreshold,
          desensitizeR18: config.desensitizeR18,
          clampMvuDelta: config.clampMvuDelta,
          preamble: config.preamble
        }
      })).digest('hex')

      const cached = decisionCache.get(cacheFingerprint)
      if (cached) {
        const outcome = summarizeDamperRulingOutcome(cached.ruling, {
          source: 'cache',
          provider: config.provider,
          model: config.model,
          godmodeThreshold: effectiveThreshold,
          stateKind: stateSnapshot.kind,
          latencyMs: 0
        })
        const pluginAnswers = cached.pluginAnswers || {}
        if (activeKey) rememberCache(activeTurnRulings, activeKey, { ruling: structuredClone(cached.ruling), rulingText: cached.rulingText, outcome, stateSnapshot, posture, pluginAnswers: structuredClone(pluginAnswers) })
        return { ...cached, stateSnapshot, outcome }
      }

      const material = buildJudgeMaterial({ chat, card, userText: trimmedInput, stateSnapshot, config, excludeAssistantIndex, identity: actorIdentity })
      // Preflight: an explicit turn should start at a tier the provider's input filter can accept,
      // instead of paying a rejected round trip (and a bypassed turn) before escalating.
      const inputRisk = damperInputRiskScore(trimmedInput)
      const contextRisk = damperInputRiskScore([str(chat.posture), recentStoryExcerpt(chat, excludeAssistantIndex, { identity: actorIdentity, judgeMode: config.judgeMode })].join('\n'))
      let startTier = damperProjectionTier(inputRisk, { desensitizeR18: config.desensitizeR18 })
      if (config.desensitizeR18 !== false) {
        // 本轮输入温和、但现场姿势或前文摘录露骨时至少降到骨架层（骨架层不带摘录）。
        if (startTier === 'full' && inputRisk + contextRisk >= 3) startTier = 'skeleton'
        const stickyKey = `${config.provider}:${config.model}:${config.baseUrl}`
        const stickyActive = (Number(safetySticky.get(stickyKey)) || 0) > Date.now()
        if (stickyActive && (inputRisk >= 1 || contextRisk >= 3)) {
          startTier = startTier === 'full' ? 'skeleton' : 'digest'
        }
      }
      const startIndex = Math.max(0, DAMPER_INPUT_TIERS.indexOf(startTier))
      const materials = DAMPER_INPUT_TIERS.slice(startIndex).map(tier => ({
        tier,
        material: tier === 'digest'
          ? digestForSafetyFallback({ stateSnapshot: stateSnapshot.data, posture: chat.posture, userText: trimmedInput, config, identity: actorIdentity })
          : tier === 'skeleton'
            ? skeletonizeForSafetyFallback({ stateSnapshot: stateSnapshot.data, posture: chat.posture, userText: trimmedInput, config, identity: actorIdentity })
            : material
      }))
      const queryResult = await runTurnQuery({ materials, config, extraBatches, identity: actorIdentity })
      if (Array.isArray(queryResult.safetyBlockedTiers) && queryResult.safetyBlockedTiers.length) {
        safetySticky.set(`${config.provider}:${config.model}:${config.baseUrl}`, Date.now() + 90_000)
      }
      if (!queryResult.ok || !queryResult.ruling) {
        const outcome = {
          status: 'bypassed',
          code: str(queryResult.code || 'DAMPER_ERROR'),
          message: str(queryResult.message || '决策模型未返回有效结果'),
          provider: config.provider,
          model: config.model,
          mode: config.mode,
          judgeMode: config.judgeMode === 'author' ? 'author' : 'roleplay',
          latencyMs: Math.max(0, Math.round(Number(queryResult.latencyMs) || 0)),
          ...(str(queryResult.judgeTier) ? { judgeTier: str(queryResult.judgeTier) } : {}),
          ...(Array.isArray(queryResult.safetyBlockedTiers) && queryResult.safetyBlockedTiers.length
            ? { safetyBlockedTiers: queryResult.safetyBlockedTiers.slice() }
            : {})
        }
        if (activeKey) rememberCache(activeTurnRulings, activeKey, { ruling: null, rulingText: '', outcome, stateSnapshot, posture, pluginAnswers: {} })
        return { ruling: null, rulingText: '', stateSnapshot, outcome }
      }

      // 同一份响应里先由阻尼器自身题目定案，再按插件批次取附加题答案
      const pluginAnswers = parseMergedPluginAnswers(protocol, queryResult.body, extraBatches)
      const rulingText = compileTurnRuling(queryResult.ruling, { stateSnapshot, posture: chat.posture, explicitSceneShift: false })
      const outcome = summarizeDamperRulingOutcome(queryResult.ruling, {
        source: 'model',
        provider: config.provider,
        model: config.model,
        godmodeThreshold: effectiveThreshold,
        stateKind: stateSnapshot.kind,
        latencyMs: queryResult.latencyMs,
        judgeTier: queryResult.judgeTier,
        safetyBlockedTiers: queryResult.safetyBlockedTiers,
        retriedSafetyFallback: queryResult.retriedSafetyFallback
      })
      const entry = { ruling: queryResult.ruling, rulingText, pluginAnswers }
      rememberCache(decisionCache, cacheFingerprint, entry, 96)
      // 活动裁定持有独立副本：真骰联动会原地改写它，不能污染缓存里的原始裁定
      if (activeKey) rememberCache(activeTurnRulings, activeKey, { ruling: structuredClone(queryResult.ruling), rulingText, outcome, stateSnapshot, posture, pluginAnswers: structuredClone(pluginAnswers) })
      return { ...entry, stateSnapshot, outcome }
    },
    clearActive() {
      activeTurnRulings.clear()
    },

    activeRuling(chatId, turn) {
      if (!chatId) return null
      if (turn !== undefined && turn !== null) {
        const exact = activeTurnRulings.get(`${chatId}:${Number(turn) || 0}`)
        if (exact) return exact
      }
      // Fallback to latest turn recorded for this chatId if settlement turn index wasn't specified
      let found = null
      const prefix = `${chatId}:`
      for (const [key, value] of activeTurnRulings.entries()) {
        if (key.startsWith(prefix)) found = value
      }
      return found
    },

    // 真骰结果反向调节本轮阻尼配额：只改推进尺度与结算配额，不改写剧情事实
    applyDiceOutcomeShift({ chatId, turn, owner, tier, check = '', summary = '' } = {}) {
      const key = `${str(chatId)}:${Number(turn) || 0}`
      const entry = activeTurnRulings.get(key)
      if (!entry || !entry.ruling || entry.ruling.explicitSceneShift === true) {
        return { applied: false, ruling: entry?.ruling ? structuredClone(entry.ruling) : null }
      }
      if (!DAMPER_DICE_TIERS.includes(tier)) {
        throw error('DAMPER_INVALID_INPUT', 'tier 必须为 critical/success/costly/failure/fumble 之一')
      }
      // 保留未受骰子改写前的原始阻尼裁定，保证发前重投等多次同步呈幂等重算而非累加降档
      if (!entry.baseRulingBeforeDice) {
        entry.baseRulingBeforeDice = {
          rulingTier: str(entry.ruling.rulingTier),
          deltaBudget: str(entry.ruling.deltaBudget)
        }
      }
      const baseRulingTier = entry.baseRulingBeforeDice.rulingTier
      const baseDeltaBudget = entry.baseRulingBeforeDice.deltaBudget
      // 防吃书硬边界：越权剥离绝不能被真骰抬成成功；只有非写作模式的大失败能把冻结配额压成反弹
      if (baseRulingTier === 'strip_delusion') {
        const nextBudget = (tier === 'fumble' && entry.ruling.judgeMode !== 'author' && baseDeltaBudget === 'frozen')
          ? 'backfire'
          : baseDeltaBudget
        entry.ruling.rulingTier = baseRulingTier
        entry.ruling.deltaBudget = nextBudget
        entry.outcome = { ...(entry.outcome || {}), rulingTier: baseRulingTier, deltaBudget: nextBudget }
        return {
          applied: false,
          blockedByViolation: true,
          ruling: structuredClone(entry.ruling),
          outcome: entry.outcome ? structuredClone(entry.outcome) : null
        }
      }
      const prevRulingTier = baseRulingTier
      const prevDeltaBudget = baseDeltaBudget
      let nextRulingTier = baseRulingTier
      let nextDeltaBudget = baseDeltaBudget
      if (tier === 'critical') {
        if (baseRulingTier === 'resist_pushback') nextRulingTier = 'conflicted_half_step'
        else if (baseRulingTier === 'costly_advance' || baseRulingTier === 'conflicted_half_step') nextRulingTier = 'full_accept'
        if (baseDeltaBudget === 'frozen' || baseDeltaBudget === 'backfire') nextDeltaBudget = 'micro_step'
        else if (baseDeltaBudget === 'micro_step') nextDeltaBudget = 'breakthrough'
      } else if (tier === 'success') {
        if (baseRulingTier === 'resist_pushback') nextRulingTier = 'costly_advance'
        if (baseDeltaBudget === 'frozen' || baseDeltaBudget === 'backfire') nextDeltaBudget = 'micro_step'
      } else if (tier === 'costly') {
        if (baseRulingTier === 'full_accept' || baseRulingTier === 'resist_pushback') nextRulingTier = 'costly_advance'
        if (baseDeltaBudget === 'breakthrough' || baseDeltaBudget === 'frozen' || baseDeltaBudget === 'backfire') nextDeltaBudget = 'micro_step'
      } else if (tier === 'failure') {
        if (baseRulingTier === 'full_accept' || baseRulingTier === 'conflicted_half_step' || baseRulingTier === 'costly_advance') nextRulingTier = 'resist_pushback'
        nextDeltaBudget = 'frozen'
      } else {
        nextRulingTier = 'resist_pushback'
        nextDeltaBudget = entry.ruling.judgeMode === 'author' ? 'frozen' : 'backfire'
      }
      entry.ruling.rulingTier = nextRulingTier
      entry.ruling.deltaBudget = nextDeltaBudget
      entry.ruling.diceShift = {
        owner: str(owner),
        tier,
        check: str(check).slice(0, 24),
        summary: str(summary).slice(0, 140),
        prevRulingTier,
        prevDeltaBudget
      }
      entry.rulingText = compileTurnRuling(entry.ruling, {
        stateSnapshot: entry.stateSnapshot,
        posture: entry.posture,
        explicitSceneShift: false
      })
      entry.outcome = {
        ...(entry.outcome || {}),
        rulingTier: entry.ruling.rulingTier,
        deltaBudget: entry.ruling.deltaBudget,
        diceShift: structuredClone(entry.ruling.diceShift)
      }
      return { applied: true, ruling: structuredClone(entry.ruling), outcome: structuredClone(entry.outcome) }
    },

    // 供插件在本轮 turnSection 内零延迟读取合并后的附加题答案与阻尼状态（只读克隆）
    turnContextForPlugin(chatId, turn, owner) {
      const key = `${str(chatId)}:${Number(turn) || 0}`
      const entry = activeTurnRulings.get(key)
      if (!entry) return null
      return {
        active: true,
        turn: Number(turn) || 0,
        explicitSceneShift: Boolean(entry.ruling?.explicitSceneShift),
        stateSnapshot: structuredClone(entry.stateSnapshot),
        posture: entry.posture || '',
        ruling: entry.ruling ? structuredClone(entry.ruling) : null,
        outcome: entry.outcome ? structuredClone(entry.outcome) : null,
        answers: structuredClone(entry.pluginAnswers?.[owner] || null)
      }
    },

    // 宿主在 evaluateTurn 之前读取当前协议能力，用来决定收集哪些插件附加题
    async turnPrepStatus() {
      const config = normalizeNarrativeDamperConfig(await getConfig())
      const protocol = judgeProtocolFor(config)
      return {
        enabled: config.enabled === true,
        mode: config.mode,
        judgeMode: config.judgeMode === 'author' ? 'author' : 'roleplay',
        protocol,
        capabilities: judgeCapabilitiesForProtocol(protocol)
      }
    },

    // 查询决策模型当前可用性与题型能力，不泄露密钥名称、密钥或自定义地址
    async judgeStatus() {
      const config = normalizeNarrativeDamperConfig(await getConfig())
      const protocol = judgeProtocolFor(config)
      const capabilities = judgeCapabilitiesForProtocol(protocol)
      const url = damperEndpointUrl(config)
      if (!url) {
        return { available: false, provider: config.provider, model: config.model, capabilities, reason: 'INVALID_CONFIG' }
      }
      const apiKey = await resolveCredential(config)
      if (!apiKey) {
        return { available: false, provider: config.provider, model: config.model, capabilities, reason: 'NOT_CONFIGURED' }
      }
      return { available: true, provider: config.provider, model: config.model, capabilities }
    },

    // 供开放插件复用的通用决策判定接口，沿用阻尼器的提供方配置、凭据、R18 分级脱敏与安全拒绝降级重试
    async judge({ input, questions, desensitize, signal, timeoutMs } = {}) {
      const rawInput = str(input).trim()
      if (!rawInput || rawInput.length > 24000) {
        throw error('DAMPER_INVALID_INPUT', 'input 必须为 1 至 24000 字符的非空文本')
      }
      if (signal?.aborted) {
        throw error('DAMPER_ABORTED', '决策请求已取消')
      }
      const config = normalizeNarrativeDamperConfig(await getConfig())
      const protocol = judgeProtocolFor(config)
      const normalizedQuestions = normalizePluginQuestions(questions, protocol)
      if (!damperEndpointUrl(config)) {
        throw error('DAMPER_INVALID_CONFIG', '决策模型配置无效')
      }
      const apiKey = await resolveCredential(config)
      if (!apiKey) {
        throw error('DAMPER_NO_KEY', '尚未配置决策模型 API Key')
      }
      const useDesensitize = desensitize === undefined ? config.desensitizeR18 !== false : Boolean(desensitize)
      let attempts
      if (useDesensitize) {
        const ladder = buildGenericJudgeLadder(rawInput)
        const risk = damperInputRiskScore(rawInput)
        let startTier = damperProjectionTier(risk, { desensitizeR18: true })
        const stickyKey = `${config.provider}:${config.model}:${config.baseUrl}`
        const stickyActive = (Number(safetySticky.get(stickyKey)) || 0) > Date.now()
        if (stickyActive && risk >= 1) {
          startTier = startTier === 'full' ? 'skeleton' : 'digest'
        }
        const startIndex = Math.max(0, DAMPER_INPUT_TIERS.indexOf(startTier))
        attempts = DAMPER_INPUT_TIERS.slice(startIndex).map(tier => ({ tier, material: ladder[tier] }))
      } else {
        attempts = [{ tier: 'full', material: rawInput }]
      }
      const requestedTimeout = Number(timeoutMs)
      const budgetMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
        ? Math.max(500, Math.min(30000, Math.round(requestedTimeout)))
        : Math.max(500, Math.min(30000, Number(config.timeoutMs) || 2500))
      const start = performance.now()
      const controller = new AbortController()
      const onExternalAbort = () => controller.abort()
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onExternalAbort, { once: true })
      }
      const blockedTiers = []
      let judgeTier = attempts[0].tier
      try {
        let body = null
        for (let index = 0; index < attempts.length; index++) {
          const item = attempts[index]
          judgeTier = item.tier
          const request = buildPluginDecisionRequest(config, item.material, normalizedQuestions)
          if (!request) throw error('DAMPER_INVALID_CONFIG', '决策接口地址无效')
          try {
            const perAttemptBudget = Math.min(30000, budgetMs + index * 1200)
            body = await sendAttempt(request, apiKey, perAttemptBudget, controller)
            break
          } catch (cause) {
            const canEscalate = cause?.code === 'DAMPER_SAFETY_BLOCKED'
              && index < attempts.length - 1
              && !controller.signal.aborted
            if (!canEscalate) throw cause
            blockedTiers.push(item.tier)
          }
        }
        if (!body) throw error('DAMPER_SAFETY_BLOCKED', '决策请求触发输入敏感词拦截')
        if (blockedTiers.length) {
          safetySticky.set(`${config.provider}:${config.model}:${config.baseUrl}`, Date.now() + 90_000)
        }
        const answers = parsePluginDecisionResponse(protocol, body, normalizedQuestions)
        const usage = extractDecisionUsage(body)
        const latencyMs = Math.round(performance.now() - start)
        log({
          kind: 'decision-judge',
          provider: config.provider,
          model: config.model,
          code: 'OK',
          latencyMs,
          judgeTier,
          ...(blockedTiers.length ? { safetyBlockedTiers: blockedTiers } : {}),
          questionCount: normalizedQuestions.length,
          ...(usage ? { usage } : {})
        })
        return {
          provider: config.provider,
          model: config.model,
          latencyMs,
          judgeTier,
          ...(blockedTiers.length ? { safetyBlockedTiers: blockedTiers, retriedSafetyFallback: true } : {}),
          answers,
          ...(usage ? { usage } : {})
        }
      } catch (cause) {
        controller.abort()
        const isAborted = Boolean(signal?.aborted) || cause?.code === 'DAMPER_ABORTED'
        const known = ['DAMPER_TIMEOUT', 'DAMPER_NO_KEY', 'DAMPER_SAFETY_BLOCKED', 'DAMPER_AUTH_ERROR', 'DAMPER_ENDPOINT_ERROR', 'DAMPER_RATE_LIMIT', 'DAMPER_HTTP_ERROR', 'DAMPER_INVALID_RESPONSE', 'DAMPER_UNSUPPORTED_QUESTION_TYPE', 'DAMPER_INVALID_CONFIG', 'DAMPER_INVALID_INPUT']
        const code = isAborted ? 'DAMPER_ABORTED' : (known.includes(cause?.code) ? cause.code : 'DAMPER_ERROR')
        const latencyMs = Math.round(performance.now() - start)
        const safeBlockedTiers = cause?.code === 'DAMPER_SAFETY_BLOCKED' ? blockedTiers.concat(judgeTier) : blockedTiers
        if (safeBlockedTiers.length) {
          safetySticky.set(`${config.provider}:${config.model}:${config.baseUrl}`, Date.now() + 90_000)
        }
        log({
          kind: 'decision-judge',
          provider: config.provider,
          model: config.model,
          code,
          latencyMs,
          judgeTier,
          ...(safeBlockedTiers.length ? { safetyBlockedTiers: safeBlockedTiers } : {}),
          questionCount: normalizedQuestions.length
        })
        if (isAborted) throw error('DAMPER_ABORTED', '决策请求已取消')
        if (cause?.code === code) throw cause
        throw error(code, str(cause?.message || '决策模型请求失败'))
      } finally {
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onExternalAbort)
        }
      }
    }
  }
}
