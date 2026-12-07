import { DIFFICULTY_LABELS, DIFFICULTY_TIERS, normalizeDifficulty, shiftDifficulty } from './dice-engine.js'
import { CONTEST_QUESTION_INSTRUCTIONS, heuristicAssessWithSkills, resolveContestCheckType } from './difficulty-judge.js'
import { MULTI_CHECK_QUESTION_INSTRUCTIONS } from './multi-check.js'
import {
  CAPABILITY_CRITERIA, DOMAIN_FALLBACKS, SKILL_CATEGORIES,
  capabilityScoreToTier, findMatchingSkill, probabilitiesToTier,
  resolveDomainChoice, resolveEffectiveCapability, tierToRuleBonus
} from './auto-profiler.js'

export const DAMPER_QUESTION_PREFIX = 'fd_'

const SENSITIVITY_THRESHOLDS = Object.freeze({ strict: 0.35, normal: 0.55, rare: 0.78 })
const DIFFICULTY_CRITERIA = Object.freeze({
  trivial: '极易：几乎没有阻碍，仅微小意外才可能出错',
  easy: '容易：有常规成功把握，稍加注意即可达成',
  moderate: '中等：成败参半，需要真正拼搏或运气',
  hard: '困难：逆境、强防备、高技巧或不利处境下的强行尝试',
  extreme: '极难：以弱胜强、几乎违背常理或严密防线下的冒险一搏'
})
const SHIFT_LABELS = Object.freeze({
  psychological_guard: '心理防线高企',
  intimacy_trust: '亲密信任减阻',
  arousal_or_tension: '张力高压'
})

const ACTION_ATTEMPT_CUE = /尝试|试图|试着|打算|伸手|举起|抬起|抬手|挥舞|挥动|挥剑|挥刀|冲向|冲上|冲入|冲出|扑向|扑过去|奔向|奔跑|走向|走近|走出|跑向|跑开|逃跑|摸向|掏出|拔出|拔剑|拔刀|推开|推倒|拉开|拉住|踢开|踹开|喊出|高喊|大喊|低声|开口|靠近|转身|拔腿|按下|启动|施法|施展|发动|凝聚|瞄准|架住|格挡|挡住|抵挡|躲开|躲避|闪避|潜入|潜行|跟踪|观察|查看|翻找|翻越|攀爬|爬上|跃起|跳上|跳跃|撬开|开锁|破解|询问|追问|质问|打听|交谈|谈判|劝说|说服|威胁|安抚|亲吻|抱住|攻击|进攻|反击|刺向|砍向|劈向|射击|开枪|挣脱|按住|夺取|抢夺/g
const NEGATION_PREFIX_CUE = /(?:没|没有|并未|未曾|不曾|不用|无需|不必|无须|从未|根本没|绝不|不去|不再|懒得|不打算|不准备)(?:去|再|曾|要|会)?\s*$/

/** 判断越权输入中是否包含未被否定修饰的合法动作尝试。 */
export function hasLegitimateActionAttempt(text) {
  const raw = String(text || '')
  if (!raw) return false
  ACTION_ATTEMPT_CUE.lastIndex = 0
  let match
  while ((match = ACTION_ATTEMPT_CUE.exec(raw)) !== null) {
    const clauseBefore = raw.slice(Math.max(0, match.index - 10), match.index).split(/[，,。！？!?；;\n]/).pop() || ''
    if (!NEGATION_PREFIX_CUE.test(clauseBefore)) return true
  }
  return false
}

export function resolveJudgeProtocol(status = {}) {
  const caps = status?.capabilities || {}
  return caps.choice && caps.score ? (status?.provider === 'gemini' ? 'gemini' : 'structured') : 'noul'
}

function hasUsableProfile(profile) {
  return Boolean(profile && typeof profile === 'object' && ((Array.isArray(profile.traits) && profile.traits.length > 0) || profile.characterName || profile.archetype))
}

function buildDomainCriteria(profile, allowHidden) {
  const criteria = {}
  for (const trait of (Array.isArray(profile?.traits) ? profile.traits : []).filter(item => item && item.name).slice(0, 10)) {
    const tier = Number(trait.tier) || 0
    const suffix = [`[${tier >= 0 ? '+' : ''}${tier}]`, trait.source ? `来源:${trait.source}` : '', trait.hidden && allowHidden ? '暗骰' : ''].filter(Boolean).join('·')
    criteria[String(trait.id || trait.name)] = `${trait.name}（画像特征${suffix}）`
  }
  for (const [key, meta] of Object.entries(DOMAIN_FALLBACKS)) {
    criteria[key] = `${meta.label}（通用能力域${meta.hidden && allowHidden ? '·暗骰' : ''}）`
  }
  return criteria
}

/** 构造与叙事阻尼器单趟合并的检定附加题。 */
export function buildDamperJudgeQuestions({ profile = null, skills = [], protocol = 'gemini', allowHidden = true, autoProfile = false, multiCheckDecompose = false } = {}) {
  const skillList = (Array.isArray(skills) ? skills : []).filter(item => item && item.name)
  const profileMode = Boolean(autoProfile) || hasUsableProfile(profile)
  const questions = [{
    id: 'fd_needs_check', type: 'noul',
    instructions: '本轮玩家行动是否真的存在结果不确定性、阻力对抗或需要侦查才能发现的信息（而非纯日常寒暄、内省或必定成功的轻松动作）？'
  }]

  if (protocol === 'gemini') {
    questions.push({ id: 'fd_difficulty', type: 'choice', instructions: '结合当前场景的外部阻力，评估这次行动客观难度档位：', criteria: { ...DIFFICULTY_CRITERIA } })
    if (profileMode) {
      questions.push(
        { id: 'fd_capability', type: 'score', instructions: '根据角色人设、世界书设定、当前 MVU 状态与近期正文，评估受控角色在本次行动上的自身能力与状态档位：', criteria: [...CAPABILITY_CRITERIA] },
        { id: 'fd_domain', type: 'choice', instructions: '这次行动最贴合该角色的哪项画像能力或通用能力域？', criteria: buildDomainCriteria(profile, allowHidden) }
      )
    } else if (skillList.length >= 2) {
      const criteria = {}
      for (const item of skillList.slice(0, 24)) {
        criteria[item.id] = `${item.name}（${SKILL_CATEGORIES[item.category]?.label || '综合'}${item.hidden && allowHidden ? '·暗骰' : ''}）`
      }
      questions.push({ id: 'fd_skill', type: 'choice', instructions: '这项行动最贴合该角色的哪项技能？', criteria })
    }
  } else if (profileMode) {
    questions.push(
      { id: 'fd_hard', type: 'noul', instructions: '不受角色能力影响，这项尝试本身客观上是否属于困难或高风险行动？' },
      { id: 'fd_skilled', type: 'noul', instructions: '依据受控角色的人设、世界书位格与当前 MVU 状态，这件事是否正是其擅长领域？' },
      { id: 'fd_impaired', type: 'noul', instructions: '受控角色当前是否处于短板、伤病、虚弱、被束缚或明显不利状态，从而难以正常发挥？' }
    )
  } else {
    questions.push(
      { id: 'fd_hard', type: 'noul', instructions: '以普通角色能力衡量，这项尝试本身是否属于困难或高风险行动？' },
      { id: 'fd_hidden', type: 'noul', instructions: allowHidden ? '这项行动的核心是否在于察觉秘密、识破伪装或探测不该立刻知晓的真相（适合暗骰）？' : '这项行动是否需要暗中进行、避免被他人察觉？' }
    )
  }

  questions.push({ id: 'fd_contest', type: 'noul', instructions: CONTEST_QUESTION_INSTRUCTIONS })
  if (multiCheckDecompose) questions.push({ id: 'fd_multi_check', type: 'noul', instructions: MULTI_CHECK_QUESTION_INSTRUCTIONS })
  return questions
}

function isViolationTier(ruling) {
  const tier = String(ruling?.rulingTier || ruling?.ruling_tier || ruling?.tier || '')
  return tier === 'strip_delusion' || tier === 'block_delusion' || tier === 'violation'
}

function leverageToEdgeBonus(score) {
  const num = Number(score)
  return !Number.isFinite(num) ? 0 : num >= 2.4 ? 2 : num >= 1.6 ? 1 : num < 0.7 ? -1 : 0
}

function readNestedStateValue(data, key, depth = 0) {
  if (!data || typeof data !== 'object' || depth > 3) return undefined
  if (data[key] !== undefined) { const num = Number(data[key]); return Number.isFinite(num) ? num : undefined }
  for (const [childKey, value] of Object.entries(data)) {
    if (childKey.startsWith('$') || !value || typeof value !== 'object') continue
    const found = readNestedStateValue(value, key, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

function readStateValue(data, key, { targetText = '' } = {}) {
  if (!data || typeof data !== 'object') return undefined
  const root = data.stat_data && typeof data.stat_data === 'object' ? data.stat_data : data
  if (root[key] !== undefined) { const num = Number(root[key]); return Number.isFinite(num) ? num : undefined }
  const candidates = []
  for (const [childKey, value] of Object.entries(root)) {
    if (childKey.startsWith('$') || !value || typeof value !== 'object') continue
    const found = readNestedStateValue(value, key, 1)
    if (found !== undefined) candidates.push({ name: childKey, value: found })
  }
  if (!candidates.length) return undefined
  if (candidates.length === 1) return candidates[0].value
  const text = String(targetText || '')
  if (!text) return undefined
  const matched = candidates.filter(item => item.name && text.includes(item.name)).sort((a, b) => b.name.length - a.name.length)
  if (!matched.length) return undefined
  if (matched.length === 1) return matched[0].value
  const topLen = matched[0].name.length
  const topMatches = matched.filter(item => item.name.length === topLen)
  return (topMatches.length === 1 && matched.every(item => matched[0].name.includes(item.name))) ? topMatches[0].value : undefined
}

function normalizeAnswers(raw) {
  if (!raw) return null
  if (!Array.isArray(raw)) return typeof raw === 'object' ? raw : null
  const map = {}
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || item.questionId || item.name || '')
    if (id) map[id] = item
  }
  return map
}

function readAnswerNum(answers, key, fields) {
  const entry = answers?.[key]
  if (entry === undefined || entry === null) return NaN
  if (typeof entry === 'number') return entry
  for (const f of fields) {
    if (entry[f] !== undefined && entry[f] !== null) { const n = Number(entry[f]); return Number.isFinite(n) ? n : NaN }
  }
  return NaN
}

const answerProbability = (answers, key) => readAnswerNum(answers, key, ['probability', 'score', 'value'])
const answerScore = (answers, key) => readAnswerNum(answers, key, ['score', 'value', 'probability'])
const firstFinite = (...values) => values.find(Number.isFinite) ?? NaN

function answerChoice(answers, key) {
  const entry = answers?.[key]
  if (entry === undefined || entry === null) return ''
  return typeof entry === 'string' ? entry : String(entry.choice ?? entry.value ?? entry.label ?? '')
}

function readCapabilitySignal(answers, rule) {
  const score = firstFinite(answerScore(answers, 'fd_capability'), answerScore(answers, 'character_capability'), answerScore(answers, 'fd_cap'))
  if (Number.isFinite(score)) {
    const tier = capabilityScoreToTier(score)
    return { tier, score, source: 'score', bonus: tierToRuleBonus(tier, rule) }
  }
  const skilled = firstFinite(answerProbability(answers, 'fd_skilled'), answerProbability(answers, 'character_skilled'))
  const impaired = firstFinite(answerProbability(answers, 'fd_impaired'), answerProbability(answers, 'character_impaired'))
  if (Number.isFinite(skilled) || Number.isFinite(impaired)) {
    const tier = probabilitiesToTier({ skilled: Number.isFinite(skilled) ? skilled : 0, impaired: Number.isFinite(impaired) ? impaired : 0 })
    return { tier, score: NaN, source: 'noul', bonus: tierToRuleBonus(tier, rule) }
  }
  return null
}

/** 合并裁定：从叙事阻尼器本轮上下文解析是否需要掷骰、技能、难度与双向联动修正。 */
export function resolveCheckFromDamperContext({
  damperContext = null, input = '', skills = [], profile = null,
  rule = '2d6', sensitivity = 'normal', allowHidden = true, damperLinkage = true
} = {}) {
  const context = damperContext && typeof damperContext === 'object' ? damperContext : {}
  const skillList = (Array.isArray(skills) ? skills : []).filter(item => item && item.name)
  const threshold = SENSITIVITY_THRESHOLDS[sensitivity] ?? SENSITIVITY_THRESHOLDS.normal
  const text = String(input || '')

  if (context.explicitSceneShift) {
    return { shouldRoll: false, reason: '场景切换过渡免检定', source: 'damper', damperSync: { skipped: 'scene-shift' } }
  }
  const ruling = context.ruling || {}
  const violated = isViolationTier(context.ruling) || isViolationTier(context)
  if (violated && !hasLegitimateActionAttempt(text)) {
    return {
      shouldRoll: false, reason: '叙事阻尼器已拦截越权设定宣告', source: 'damper',
      damperSync: { blockedByViolation: true, rulingTier: ruling.rulingTier || ruling.tier || 'strip_delusion' }
    }
  }

  const answers = normalizeAnswers(context.answers)
  const needProb = firstFinite(answerProbability(answers, 'fd_needs_check'), answerProbability(answers, 'needs_check'), answerProbability(answers, 'fd_check'))
  const fallback = heuristicAssessWithSkills(text, skillList, sensitivity, allowHidden, profile, rule)

  let shouldRoll, needProbability, difficulty, matchedSkill, hidden, baseCheck, category, reason
  if (!Number.isFinite(needProb)) {
    shouldRoll = fallback.shouldRoll; needProbability = fallback.needProbability
    difficulty = normalizeDifficulty(fallback.difficulty)
    matchedSkill = fallback.skillId && fallback.skillId !== 'general' ? findMatchingSkill(skillList, fallback.skillId) : null
    hidden = Boolean(allowHidden && fallback.hidden); baseCheck = fallback.check; category = fallback.category
    reason = `无阻尼器附加题答案，回退本地启发式：${fallback.reason}`
  } else {
    shouldRoll = needProb >= threshold; needProbability = Math.round(needProb * 100) / 100
    const choice = answerChoice(answers, 'fd_difficulty') || answerChoice(answers, 'difficulty_tier')
    if (choice) {
      difficulty = normalizeDifficulty(choice)
    } else {
      const hardProb = firstFinite(answerProbability(answers, 'fd_hard'), 0.5)
      difficulty = hardProb >= 0.82 ? 'extreme' : hardProb >= 0.62 ? 'hard' : hardProb <= 0.2 ? 'trivial' : hardProb <= 0.36 ? 'easy' : 'moderate'
    }
    const skillKey = answerChoice(answers, 'fd_domain') || answerChoice(answers, 'fd_skill') || answerChoice(answers, 'check_skill') || answerChoice(answers, 'skill')
    const hitSkill = skillKey ? findMatchingSkill(skillList, skillKey) : null
    matchedSkill = hitSkill && hitSkill.id !== 'general' ? hitSkill : null
    hidden = Boolean(allowHidden && (matchedSkill?.hidden || firstFinite(answerProbability(answers, 'fd_hidden'), 0) >= 0.65))
    baseCheck = matchedSkill?.name || fallback.check
    category = matchedSkill?.category || fallback.category || 'physical'
    reason = `叙事阻尼器合并裁定：触发概率 ${Math.round(needProb * 100)}%`
  }

  const domainKey = answerChoice(answers, 'fd_domain') || answerChoice(answers, 'fd_skill') || answerChoice(answers, 'check_skill') || ''
  let profileDomain = resolveDomainChoice(hasUsableProfile(profile) ? profile : null, domainKey)
  if (!profileDomain && !domainKey && fallback.profileDomain?.kind === 'trait' && hasUsableProfile(profile)) {
    profileDomain = resolveDomainChoice(profile, fallback.profileDomain.name)
  }
  if (profileDomain?.kind === 'trait') {
    matchedSkill = { id: profileDomain.trait.id, name: profileDomain.name, category: profileDomain.category, hidden: profileDomain.hidden, bonus: Number(profileDomain.trait.bonus) || 0 }
  } else if (!matchedSkill) {
    const guessed = findMatchingSkill(skillList, baseCheck)
    if (guessed.id !== 'general') matchedSkill = guessed
  }

  const capability = readCapabilitySignal(answers, rule)
  const check = (profileDomain?.kind === 'domain' ? profileDomain.name : '') || matchedSkill?.name || baseCheck || '行动'
  const skillId = profileDomain?.kind === 'trait' ? String(profileDomain.trait.id) : (profileDomain?.kind === 'domain' ? String(domainKey) : (matchedSkill?.id || 'general'))
  if (profileDomain) { category = profileDomain.category; if (allowHidden && profileDomain.hidden) hidden = true }
  const effectiveCap = resolveEffectiveCapability({ profileDomain, capability, fallbackSkillBonus: Number(matchedSkill?.bonus) || 0, rule })
  const skillBonus = effectiveCap.bonus

  const damperSync = {}
  let edgeBonus = 0
  if (damperLinkage !== false) {
    const leverageScore = Number(ruling.leverageScore ?? ruling.leverage_score ?? context.leverageScore ?? 0)
    edgeBonus = leverageToEdgeBonus(leverageScore)
    const snapshot = context.stateSnapshot?.data || context.stateSnapshot?.stat_data || context.stateSnapshot || null
    const guard = readStateValue(snapshot, 'psychological_guard', { targetText: text })
    const trust = readStateValue(snapshot, 'intimacy_trust', { targetText: text })
    const tension = readStateValue(snapshot, 'arousal_or_tension', { targetText: text })
    const shifts = []
    const socialOrInsight = category === 'social' || category === 'insight'
    let next = normalizeDifficulty(difficulty)
    const addShift = (source, value, delta, message) => { next = shiftDifficulty(next, delta); shifts.push({ source, value, delta, message }) }
    if (socialOrInsight && guard !== undefined && guard >= 75) addShift('psychological_guard', guard, 1, '心理防线高企：社交/洞察难度 +1 档')
    if (socialOrInsight && trust !== undefined && trust >= 70) addShift('intimacy_trust', trust, -1, '亲密信任充足：社交/洞察难度 -1 档')
    if ((category === 'physical' || category === 'social') && tension !== undefined && tension >= 75) addShift('arousal_or_tension', tension, 1, '张力/情欲高压：对抗类难度 +1 档')
    difficulty = next
    Object.assign(damperSync, {
      leverageScore: Number.isFinite(leverageScore) ? leverageScore : 0, edgeBonus, difficultyShifts: shifts,
      state: { psychological_guard: guard ?? null, intimacy_trust: trust ?? null, arousal_or_tension: tension ?? null }
    })
  } else {
    damperSync.skipped = 'damper-linkage-disabled'
  }

  if (violated) {
    difficulty = DIFFICULTY_TIERS[Math.max(DIFFICULTY_TIERS.indexOf(difficulty), DIFFICULTY_TIERS.indexOf('hard'))]
    damperSync.blockedByViolation = false; damperSync.violationEscalation = true; shouldRoll = true
    reason = '叙事阻尼器判定为越权结果宣告且存在动作尝试，难度已上调'
  }

  const domainOut = profileDomain ? { kind: profileDomain.kind, key: String(domainKey || profileDomain.name), name: profileDomain.name, tier: profileDomain.tier } : null
  if (hasUsableProfile(profile)) {
    damperSync.profile = {
      characterName: String(profile.characterName || ''), archetype: String(profile.archetype || '').slice(0, 140),
      capabilityTier: effectiveCap.tier, capabilitySource: effectiveCap.source, capabilityBonus: skillBonus,
      baseTraitTier: effectiveCap.baseTraitTier, baseTraitBonus: effectiveCap.baseTraitBonus, tempStateBonus: effectiveCap.tempStateBonus,
      domain: domainOut
    }
  }

  const resistanceFactors = []
  if (edgeBonus > 0) resistanceFactors.push({ label: '铺陈契机', delta: `+${edgeBonus}`, source: 'leverage' })
  else if (edgeBonus < 0) resistanceFactors.push({ label: '铺陈不足', delta: `${edgeBonus}`, source: 'leverage' })
  for (const shift of (damperSync.difficultyShifts || [])) {
    if (shift) resistanceFactors.push({ label: SHIFT_LABELS[shift.source] || '张力高压', delta: `${shift.delta > 0 ? '+' : ''}${shift.delta}档`, source: shift.source })
  }
  if (damperSync.violationEscalation) resistanceFactors.push({ label: '越权宣言升难', delta: '≥困难', source: 'violation' })

  const contestProb = firstFinite(answerProbability(answers, 'fd_contest'), answerProbability(answers, 'is_contest'))
  const multiCheckProb = firstFinite(answerProbability(answers, 'fd_multi_check'), answerProbability(answers, 'multi_check'))

  return {
    shouldRoll, needProbability, threshold,
    multiCheckProbability: Number.isFinite(multiCheckProb) ? Math.round(multiCheckProb * 100) / 100 : null,
    multiCheckNeeded: Number.isFinite(multiCheckProb) ? multiCheckProb >= 0.58 : false,
    check, checkType: resolveContestCheckType({ input: text, category, hidden, contestProb }),
    resistanceFactors, skillId, skillName: check, skillBonus,
    capabilityTier: effectiveCap.tier, capabilityScore: capability && Number.isFinite(capability.score) ? capability.score : null,
    capabilitySource: effectiveCap.source,
    capabilityBreakdown: { baseTraitTier: effectiveCap.baseTraitTier, baseTraitBonus: effectiveCap.baseTraitBonus, tempStateBonus: effectiveCap.tempStateBonus },
    profileDomain: domainOut, category, rule, difficulty, difficultyLabel: DIFFICULTY_LABELS[difficulty],
    edgeBonus, hidden, reason, source: 'damper', damperSync
  }
}
