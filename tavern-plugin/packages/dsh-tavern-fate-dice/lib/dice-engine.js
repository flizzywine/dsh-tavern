import { randomInt } from 'node:crypto'

// 五档判定语义，扩展支持 2d6 / d10 / d20 / d100 四种检定骰制
export const DICE_RULES = Object.freeze(['2d6', 'd10', 'd20', 'd100'])
export const DIFFICULTY_TIERS = Object.freeze(['trivial', 'easy', 'moderate', 'hard', 'extreme'])
export const OUTCOME_TIERS = Object.freeze(['critical', 'success', 'costly', 'failure', 'fumble'])

export const DIFFICULTY_LABELS = Object.freeze({ trivial: '极易', easy: '容易', moderate: '中等', hard: '困难', extreme: '极难' })
export const OUTCOME_LABELS = Object.freeze({ critical: '大成功', success: '成功', costly: '代价成功', failure: '失败', fumble: '大失败' })
export const RULE_LABELS = Object.freeze({ '2d6': '2d6 叙事渐进', d10: '1d10 技能阶梯', d20: '1d20 经典阶梯', d100: '1d100 百分阈值' })

export const RULE_TARGETS = Object.freeze({
  '2d6': Object.freeze({ trivial: 5, easy: 6, moderate: 7, hard: 8, extreme: 10 }),
  d10: Object.freeze({ trivial: 3, easy: 5, moderate: 7, hard: 9, extreme: 11 }),
  d20: Object.freeze({ trivial: 5, easy: 10, moderate: 15, hard: 20, extreme: 25 }),
  d100: Object.freeze({ trivial: 95, easy: 80, moderate: 60, hard: 40, extreme: 20 })
})

export const SKILL_BUDGET_SPECS = Object.freeze({
  '2d6': Object.freeze({ min: -2, max: 4, defaultBonus: 1, perSkillBudget: 1 }),
  d10: Object.freeze({ min: -2, max: 10, defaultBonus: 2, perSkillBudget: 2 }),
  d20: Object.freeze({ min: -4, max: 20, defaultBonus: 3, perSkillBudget: 3 }),
  d100: Object.freeze({ min: -20, max: 100, defaultBonus: 15, perSkillBudget: 15 })
})

const SIDES_BY_RULE = Object.freeze({ '2d6': 6, d10: 10, d20: 20, d100: 100 })
const RIVAL_BONUS_BY_RULE = Object.freeze({
  '2d6': Object.freeze({ trivial: -2, easy: -1, moderate: 0, hard: 2, extreme: 4 }),
  d10: Object.freeze({ trivial: -2, easy: -1, moderate: 0, hard: 2, extreme: 4 }),
  d20: Object.freeze({ trivial: -3, easy: -1, moderate: 0, hard: 3, extreme: 6 }),
  d100: Object.freeze({ trivial: -15, easy: -8, moderate: 0, hard: 12, extreme: 25 })
})
const TAPE_SYMBOLS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧']
const EXPR_PATTERN = /^(\d{0,2})d(\d{1,4})(?:\s*([+-])\s*(\d{1,4}))?$/i

function toFinite(value, fallback = 0) {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, toFinite(value, 0)))
}

export function clampModifier(value) { return Math.trunc(clamp(value, -8, 8)) }
export function normalizeRule(rule) { return DICE_RULES.includes(rule) ? rule : '2d6' }
export function normalizeDifficulty(difficulty) { return DIFFICULTY_TIERS.includes(difficulty) ? difficulty : 'moderate' }
export function ruleSides(rule) { return SIDES_BY_RULE[normalizeRule(rule)] }

export function clampSkillBonus(value, rule = '2d6') {
  const spec = SKILL_BUDGET_SPECS[normalizeRule(rule)]
  return Math.trunc(clamp(value, spec.min, spec.max))
}

export function shiftDifficulty(difficulty, deltaSteps = 0) {
  const base = DIFFICULTY_TIERS.indexOf(normalizeDifficulty(difficulty))
  return DIFFICULTY_TIERS[Math.max(0, Math.min(DIFFICULTY_TIERS.length - 1, base + Math.trunc(toFinite(deltaSteps, 0))))]
}

function resolveTarget({ rule, difficulty, customTarget }) {
  const base = RULE_TARGETS[rule][difficulty]
  const custom = Number(customTarget)
  if (customTarget === null || customTarget === undefined || !Number.isFinite(custom)) return base
  return rule === 'd100' ? clamp(custom, 5, 99) : Math.max(1, Math.trunc(custom))
}

function isNaturalCrit(rule, faces, raw) {
  if (rule === '2d6') return faces.length === 2 && faces[0] === 6 && faces[1] === 6
  return rule === 'd100' ? raw <= 5 : raw === SIDES_BY_RULE[rule]
}

function isNaturalFumble(rule, faces, raw) {
  if (rule === '2d6') return faces.length === 2 && faces[0] === 1 && faces[1] === 1
  return rule === 'd100' ? raw >= 96 : raw === 1
}

function drawRuleDice(rule, draw = randomInt) {
  if (rule === '2d6') return [draw(1, 7), draw(1, 7)]
  return [draw(1, SIDES_BY_RULE[rule] + 1)]
}

/** 纯函数裁定：不投骰，只把骰面 + 技能加值 + 情景修正 + 难度换算成五档结果。 */
export function evaluateOutcome({ rule, dice, skillBonus = 0, modifier = 0, difficulty = 'moderate', customTarget = null } = {}) {
  const activeRule = normalizeRule(rule)
  const tierDifficulty = normalizeDifficulty(difficulty)
  const faces = Array.isArray(dice) ? dice.map(n => Math.trunc(toFinite(n, 1))) : []
  const rawTotal = faces.reduce((sum, n) => sum + n, 0)
  const skill = clampSkillBonus(skillBonus, activeRule)
  const mod = clampModifier(modifier)
  let target = resolveTarget({ rule: activeRule, difficulty: tierDifficulty, customTarget })
  let total = rawTotal + skill + mod
  let tier = 'failure'

  if (activeRule === 'd100') {
    target = clamp(target + skill + mod * 5, 5, 99)
    total = rawTotal
    if (rawTotal <= 5) tier = 'critical'
    else if (rawTotal >= 96) tier = 'fumble'
    else if (rawTotal <= target) tier = 'success'
    else if (rawTotal <= Math.min(95, target + 10)) tier = 'costly'
  } else if (activeRule === 'd10' || activeRule === 'd20') {
    const sides = SIDES_BY_RULE[activeRule]
    const naturalMax = rawTotal === sides, naturalOne = rawTotal === 1
    if (activeRule === 'd20' && naturalMax) tier = 'critical'
    else if (activeRule === 'd20' && naturalOne) tier = 'fumble'
    else if ((naturalMax && total >= target - 2) || total >= target + Math.ceil(sides * 0.25)) tier = 'critical'
    else if (activeRule === 'd10' && naturalOne && total < target) tier = 'fumble'
    else if (total >= target) tier = 'success'
    else if (total >= target - 2) tier = 'costly'
  } else {
    const shift = target - 7
    if (isNaturalCrit('2d6', faces, rawTotal) || total >= 12 + Math.max(0, shift)) tier = 'critical'
    else if (isNaturalFumble('2d6', faces, rawTotal) || total <= 3 + Math.min(0, shift)) tier = 'fumble'
    else if (total >= 10 + shift) tier = 'success'
    else if (total >= 7 + shift) tier = 'costly'
  }

  return {
    rule: activeRule, difficulty: tierDifficulty, dice: faces, rawTotal, total, target, tier,
    skillBonus: skill, modifier: mod, modifierEffect: activeRule === 'd100' ? mod * 5 : mod
  }
}

/** 实力碾压免掷骰判断（Take-0）。 */
export function canAutoSucceed({ rule = '2d6', skillBonus = 0, modifier = 0, difficulty = 'moderate', customTarget = null, checkType = 'normal', allowAutoSuccess = true } = {}) {
  if (!allowAutoSuccess || checkType === 'contest') return false
  const tierDifficulty = normalizeDifficulty(difficulty)
  if (tierDifficulty !== 'trivial' && tierDifficulty !== 'easy') return false
  const activeRule = normalizeRule(rule)
  const skill = clampSkillBonus(skillBonus, activeRule)
  const mod = clampModifier(modifier)
  const target = resolveTarget({ rule: activeRule, difficulty: tierDifficulty, customTarget })
  if (activeRule === 'd100') return clamp(target + skill + mod * 5, 5, 99) >= 96 && skill + mod * 5 >= 10
  return (activeRule === '2d6' ? 2 : 1) + skill + mod >= target
}

/** 纯函数交锋对抗裁定：我方与对手各掷一轮，按净差值 z 决定压制、拼平或反击。 */
export function evaluateContestOutcome({ rule, dice, rivalDice, skillBonus = 0, modifier = 0, difficulty = 'moderate', rivalBonus = null } = {}) {
  const activeRule = normalizeRule(rule)
  const tierDifficulty = normalizeDifficulty(difficulty)
  const allyFaces = Array.isArray(dice) ? dice.map(n => Math.trunc(toFinite(n, 1))) : []
  const rivalFaces = Array.isArray(rivalDice) ? rivalDice.map(n => Math.trunc(toFinite(n, 1))) : []
  const allyRaw = allyFaces.reduce((s, n) => s + n, 0)
  const rivalRaw = rivalFaces.reduce((s, n) => s + n, 0)
  const skill = clampSkillBonus(skillBonus, activeRule)
  const mod = clampModifier(modifier)
  const hasExplicit = rivalBonus !== null && rivalBonus !== undefined && rivalBonus !== '' && Number.isFinite(Number(rivalBonus))
  const rBonus = hasExplicit ? Math.trunc(Number(rivalBonus)) : (RIVAL_BONUS_BY_RULE[activeRule][tierDifficulty] ?? 0)

  let allyTotal, rivalTotal, margin
  if (activeRule === 'd100') {
    allyTotal = allyRaw; rivalTotal = rivalRaw
    margin = (clamp(50 + skill + mod * 5, 10, 95) - allyRaw) - (clamp(50 + rBonus, 10, 95) - rivalRaw)
  } else {
    allyTotal = allyRaw + skill + mod; rivalTotal = rivalRaw + rBonus; margin = allyTotal - rivalTotal
  }

  const bigLead = activeRule === 'd100' ? 25 : (activeRule === 'd20' ? 7 : 4)
  let tier = 'failure'
  if ((isNaturalCrit(activeRule, allyFaces, allyRaw) && margin >= 0) || margin >= bigLead) tier = 'critical'
  else if (margin > 0) tier = 'success'
  else if (margin === 0) tier = 'costly'
  else if ((isNaturalFumble(activeRule, allyFaces, allyRaw) && margin < 0) || (isNaturalCrit(activeRule, rivalFaces, rivalRaw) && margin < 0) || margin <= -bigLead) tier = 'fumble'

  return {
    rule: activeRule, difficulty: tierDifficulty, dice: allyFaces, rawTotal: allyRaw, total: allyTotal, target: rivalTotal, tier,
    skillBonus: skill, modifier: mod, modifierEffect: activeRule === 'd100' ? mod * 5 : mod,
    rivalDice: rivalFaces, rivalRawTotal: rivalRaw, rivalBonus: rBonus, rivalTotal, margin, counterAttack: margin < 0
  }
}

/** 执行一次密码学级真随机检定掷骰（支持实力碾压免骰与交锋双边对抗）。 */
export function rollCheck(options = {}, draw = randomInt) {
  const rule = normalizeRule(options.rule)
  const difficulty = normalizeDifficulty(options.difficulty)
  const rawName = (typeof options.skillName === 'string' && options.skillName.trim()) || (typeof options.check === 'string' && options.check.trim()) || ''
  const skillName = rawName ? rawName.replace(/检定$/, '').slice(0, 16) || '行动' : '行动'
  const skillId = typeof options.skillId === 'string' && options.skillId.trim() ? options.skillId.trim() : 'general'
  const skillBonus = clampSkillBonus(options.skillBonus, rule)
  const modifier = clampModifier(options.modifier)
  const customTarget = options.customTarget === null || options.customTarget === undefined ? null : Number(options.customTarget)
  const hidden = Boolean(options.hidden)
  const checkType = options.checkType === 'contest' && !hidden ? 'contest' : 'normal'
  const attempt = typeof options.attempt === 'string' ? options.attempt.trim().slice(0, 200) : ''
  const reason = typeof options.reason === 'string' ? options.reason.trim().slice(0, 200) : ''
  const stakes = typeof options.stakes === 'string' ? options.stakes.trim().slice(0, 200) : ''
  const base = {
    rule, sides: ruleSides(rule), check: skillName, skillId, skillName, skillBonus, modifier,
    totalModifier: skillBonus + modifier, difficulty, difficultyLabel: DIFFICULTY_LABELS[difficulty],
    attempt, reason, stakes, rolledAt: Date.now()
  }

  if (!options.forceRoll && canAutoSucceed({ rule, skillBonus, modifier, difficulty, customTarget, checkType, allowAutoSuccess: options.allowAutoSuccess !== false })) {
    const target = resolveTarget({ rule, difficulty, customTarget })
    const floorTotal = rule === 'd100' ? clamp(target + skillBonus + modifier * 5, 5, 99) : ((rule === '2d6' ? 2 : 1) + skillBonus + modifier)
    return {
      ...base, checkType: 'auto', autoSuccess: true, modifierEffect: rule === 'd100' ? modifier * 5 : modifier,
      dice: [], rawTotal: 0, total: floorTotal, target, tier: 'success', tierLabel: '稳妥达成', hidden: false,
      reason: reason ? `${reason}（能力稳压 · 免骰直通）` : '角色能力稳压当前阻力，直接达成无需掷骰'
    }
  }

  if (checkType === 'contest') {
    const allyDice = drawRuleDice(rule, draw), rivalDice = drawRuleDice(rule, draw)
    const ev = evaluateContestOutcome({ rule, dice: allyDice, rivalDice, skillBonus, modifier, difficulty, rivalBonus: options.rivalBonus })
    const rivalName = typeof options.rivalName === 'string' && options.rivalName.trim() ? options.rivalName.trim().slice(0, 20) : '对手'
    return {
      ...base, checkType: 'contest', modifierEffect: ev.modifierEffect, dice: allyDice, rawTotal: ev.rawTotal,
      total: ev.total, target: ev.rivalTotal, tier: ev.tier, tierLabel: OUTCOME_LABELS[ev.tier], hidden: false,
      contest: { rivalName, rivalDice, rivalRawTotal: ev.rivalRawTotal, rivalBonus: ev.rivalBonus, rivalTotal: ev.rivalTotal, margin: ev.margin, counterAttack: ev.counterAttack }
    }
  }

  const dice = drawRuleDice(rule, draw)
  const ev = evaluateOutcome({ rule, dice, skillBonus, modifier, difficulty, customTarget })
  return {
    ...base, checkType: 'normal', modifierEffect: ev.modifierEffect, dice, rawTotal: ev.rawTotal,
    total: ev.total, target: ev.target, tier: ev.tier, tierLabel: OUTCOME_LABELS[ev.tier], hidden
  }
}

/** 多检定档位短板聚合。 */
export function aggregateRollTier(rolls) {
  const list = (Array.isArray(rolls) ? rolls : []).filter(item => item && typeof item === 'object' && item.tier)
  if (!list.length) return 'success'
  if (list.length === 1) return list[0].tier
  for (const tier of ['fumble', 'failure', 'costly', 'critical']) {
    if (list.some(r => r.tier === tier)) return tier
  }
  return 'success'
}

/** 生成一轮「宿命序列」预掷密码学真骰带。 */
export function generateFateTape({ rule = '2d6', count = 6, startIndex = 1 } = {}, draw = randomInt) {
  const activeRule = normalizeRule(rule)
  const start = clamp(Math.trunc(Number(startIndex) || 1), 1, TAPE_SYMBOLS.length)
  const size = clamp(Math.trunc(Number(count) || 6), 1, TAPE_SYMBOLS.length - start + 1)
  const slots = Array.from({ length: size }, (_, i) => {
    const slotIndex = start + i
    const dice = drawRuleDice(activeRule, draw)
    return { index: slotIndex, symbol: TAPE_SYMBOLS[slotIndex - 1], dice, rawTotal: dice.reduce((s, n) => s + n, 0) }
  })
  return { rule: activeRule, sides: ruleSides(activeRule), startIndex: start, slots, createdAt: Date.now() }
}

/** 从模型输出正文中提取全部宿命序列使用标记，严格校验从 startIndex 开始顺位连续取用。 */
export function parseAllTapeUsagesFromText(text, tape, { maxCount = 6 } = {}) {
  const raw = String(text || '')
  if (!raw || !tape || !Array.isArray(tape.slots) || !tape.slots.length) return []
  const matches = [...raw.matchAll(/<!--\s*fate-dice-tape:\s*([^>]+?)\s*-->/gi)]
  if (!matches.length) return []

  let expectedIndex = Math.max(1, Math.trunc(Number(tape.startIndex ?? tape.slots[0]?.index) || 1))
  const limit = clamp(Math.trunc(Number(maxCount) || tape.slots.length), 1, tape.slots.length)
  const rolls = []
  for (const match of matches) {
    if (rolls.length >= limit) break
    const body = String(match[1] || '')
    const slotMatch = /([①②③④⑤⑥⑦⑧]|\d+)/.exec(body)
    if (!slotMatch) break
    const slot = tape.slots.find(s => s.symbol === slotMatch[1] || String(s.index) === slotMatch[1])
    if (!slot || slot.index !== expectedIndex) break
    expectedIndex += 1

    const checkMatch = /check=([^|;,\s]+)/i.exec(body)
    const diffMatch = /diff=(trivial|easy|moderate|hard|extreme)/i.exec(body)
    const modMatch = /mod=(-?\d+)/i.exec(body)
    const difficulty = normalizeDifficulty(diffMatch ? diffMatch[1] : 'moderate')
    const skillBonus = clampSkillBonus(modMatch ? Number(modMatch[1]) : 0, tape.rule)
    const ev = evaluateOutcome({ rule: tape.rule, dice: slot.dice, skillBonus, modifier: 0, difficulty })
    const checkName = (checkMatch ? checkMatch[1] : '宿命检定').replace(/检定$/, '').slice(0, 16) || '宿命'
    rolls.push({
      rule: tape.rule, sides: tape.sides, checkType: 'tape', sourceKind: 'tape', tapeSlot: slot.symbol,
      check: checkName, skillId: 'tape', skillName: checkName, skillBonus, modifier: 0, totalModifier: skillBonus,
      modifierEffect: ev.modifierEffect, dice: slot.dice, rawTotal: ev.rawTotal, total: ev.total, target: ev.target,
      tier: ev.tier, tierLabel: OUTCOME_LABELS[ev.tier], difficulty, difficultyLabel: DIFFICULTY_LABELS[difficulty],
      hidden: false, attempt: '', reason: `宿命序列 ${slot.symbol} 顺位取骰`, stakes: '', rolledAt: (tape.createdAt || Date.now()) + rolls.length
    })
  }
  return rolls
}

export function parseTapeUsageFromText(text, tape) {
  const all = parseAllTapeUsagesFromText(text, tape)
  return all.length ? all[all.length - 1] : null
}

/** 解析并投掷自由骰子表达式（如 "2d6+3"、"d20-1"、"1d100"）。 */
export function rollExpression(expression, draw = randomInt) {
  const match = String(expression || '').trim().match(EXPR_PATTERN)
  if (!match) throw new Error('骰子表达式无效，请写成如 2d6+1、1d20、d100 的形式')
  const count = clamp(match[1] ? Number(match[1]) : 1, 1, 20)
  const sides = clamp(Number(match[2]), 2, 1000)
  const bonus = match[4] ? (match[3] === '-' ? -1 : 1) * Number(match[4]) : 0
  const dice = Array.from({ length: count }, () => draw(1, sides + 1))
  return {
    expression: `${count}d${sides}${bonus === 0 ? '' : (bonus > 0 ? '+' + bonus : String(bonus))}`,
    count, sides, dice, bonus, total: dice.reduce((acc, n) => acc + n, 0) + bonus, rolledAt: Date.now()
  }
}

function readPath(obj, pathStr) {
  let current = obj
  for (const part of String(pathStr || '').split(/[./]+/).filter(Boolean)) {
    if (!current || typeof current !== 'object') return undefined
    current = current[part]
  }
  return current
}

function flattenNumbers(node, out = [], prefix = '', depth = 0) {
  if (!node || typeof node !== 'object' || depth > 4) return out
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue
    const nextPath = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ key: k, path: nextPath, value: v })
    else if (v && typeof v === 'object' && !Array.isArray(v)) flattenNumbers(v, out, nextPath, depth + 1)
  }
  return out
}

export function extractVariableModifier(variables, formulaText = '') {
  const root = variables?.stat_data || variables
  const spec = String(formulaText || '').trim()
  if (!root || typeof root !== 'object' || !spec) return { modifier: 0, matched: [] }
  const tokens = spec.split(/[,，;\n]+/).map(s => s.trim()).filter(Boolean).slice(0, 6)
  if (!tokens.length) return { modifier: 0, matched: [] }

  const flat = flattenNumbers(root)
  const matched = []
  let rawSum = 0
  for (const token of tokens) {
    let entry = null
    if (token.includes('/') || token.includes('.')) {
      const val = readPath(root, token)
      if (typeof val === 'number' && Number.isFinite(val)) entry = { label: token.split(/[/.]+/).filter(Boolean).pop() || token, value: val }
    } else {
      const hit = flat.find(item => item.key === token || item.key.includes(token))
      if (hit) entry = { label: hit.key, value: hit.value }
    }
    if (!entry) continue
    const rawBonus = entry.value >= 25 ? Math.round((entry.value - 50) / 15) : (entry.value >= 9 ? Math.floor((entry.value - 10) / 2) : Math.trunc(entry.value))
    const bonus = Math.max(-3, Math.min(4, rawBonus))
    rawSum += bonus
    matched.push({ label: entry.label, raw: entry.value, bonus })
  }
  return { modifier: clampModifier(Math.max(-5, Math.min(5, rawSum))), matched }
}

export function readVariablePath(variables, pathStr) {
  const root = variables?.stat_data || variables
  return root && typeof root === 'object' ? readPath(root, pathStr) : undefined
}
