import { readFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import * as mvuSettlementMod from '../../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { partitionMvuUpdateRules, selectMvuSettlementRules } from '../../tavern-plugin/lib/domain/play-world-book.js'
const {
  MVU_SUBMIT_UPDATE_TOOL,
  createMvuBackgroundTaskFrame,
  createMvuSettlementModule,
  projectMvuBackgroundRequest,
} = mvuSettlementMod
import { backgroundSystemPrompt, backgroundTaskPrompt } from '../../tavern-plugin/lib/domain/background-task-prompt.js'
import { CARD_SYSTEM_PROMPT_SECTION, cardSystemPromptText } from '../../tavern-plugin/lib/domain/card-system-prompt.js'
import { promptSection } from '../../tavern-plugin/lib/domain/prompt-section.js'
import { describeMvuLimits } from '../../tavern-plugin/lib/domain/mvu-limits.js'
import { generateSchema } from '../../tavern-plugin/lib/domain/mvu-schema.generated.js'
import { isMvuUpdateEntry } from '../../tavern-plugin/lib/domain/worldbook-mvu-entry.js'
import { activateWorldBook } from '../../tavern-plugin/lib/domain/worldbook-activation.js'
import { inspectWorldBookDocument } from '../../tavern-plugin/lib/domain/worldbook-resource.js'
import { estimateStoryTokens } from '../../tavern-plugin/lib/domain/story-compaction.js'
import {
  diffStatData,
  evaluateMvuVarAssertions,
  normalizeEvalLimits,
  stripMetaKeys,
} from './mvu-assertions.mjs'
import { applyMvuOperations, createLocalMvuRuntime } from './mvu-json-patch.mjs'

const BACKGROUND_ROLE_TEXT = "Handle Tavern settlement and choices. Use the latest authoritative state and follow each task's instructions."
const CARD_SYSTEM_SCOPE_TEXT = 'The card system prompt below applies only to choice text.'
const DEFAULT_CANDIDATE_PROMPT = '根据最新剧情提供 4 个玩家行动候选与 1 个场景推进建议。'

function detectBackgroundTaskCapabilities() {
  try {
    const taskFile = fileURLToPath(new URL('../../tavern-plugin/lib/background-agent-task.js', import.meta.url))
    const src = readFileSync(taskFile, 'utf8')
    return {
      stripsCardSystemForSettlement: /if\s*\(\s*state\.input\?\.task\s*===\s*['"]settlement['"]\s*\)\s*return\s*\[\s*\]/.test(src),
      filtersPriorSettlementInCandidate: src.includes('filterPriorSettlementFromCandidate') || src.includes('isSettlementRequestMessage'),
    }
  } catch {
    return { stripsCardSystemForSettlement: false, filtersPriorSettlementInCandidate: false }
  }
}

const BG_CAPABILITIES = detectBackgroundTaskCapabilities()

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

export function measureText(text) {
  const s = str(text)
  return {
    chars: s.length,
    estTokens: estimateStoryTokens(s),
  }
}

export function commonPrefixLength(left, right) {
  const a = str(left)
  const b = str(right)
  const limit = Math.min(a.length, b.length)
  let i = 0
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

function countDefaultFalseSchemaKeys(schema) {
  let count = 0
  function walk(node) {
    if (!isPlainObject(node)) return
    for (const key of ['extensible', 'recursiveExtensible', 'strictSet', 'required']) {
      if (node[key] === false) count++
    }
    if (isPlainObject(node.properties)) {
      for (const child of Object.values(node.properties)) walk(child)
    }
    if (isPlainObject(node.elementType)) walk(node.elementType)
  }
  walk(schema)
  return count
}

function countDuplicateSiblingLimits(limits) {
  if (!Array.isArray(limits) || limits.length < 2) return 0
  const groups = new Map()
  for (const limit of limits) {
    const { path: _p, segments: _s, ...rule } = limit
    const sig = JSON.stringify(rule)
    groups.set(sig, (groups.get(sig) || 0) + 1)
  }
  let redundant = 0
  for (const n of groups.values()) {
    if (n > 1) redundant += n - 1
  }
  return redundant
}

const RULE_EXTENSION_FIELDS = [
  ['displayIndex', 'display_index'],
  ['selectiveLogic', 'selective_logic'],
  ['vectorized', 'vectorized'],
  ['position', 'position'],
  ['depth', 'depth'],
  ['role', 'role'],
  ['useProbability', 'use_probability'],
  ['probabilityEnabled', 'use_probability'],
  ['probability', 'probability'],
  ['groupOverride', 'group_override'],
  ['groupWeight', 'group_weight'],
  ['useGroupScoring', 'use_group_scoring'],
  ['scanDepth', 'scan_depth'],
  ['matchWholeWords', 'match_whole_words'],
  ['excludeRecursion', 'exclude_recursion'],
  ['preventRecursion', 'prevent_recursion'],
  ['delayUntilRecursion', 'delay_until_recursion'],
  ['group', 'group'],
  ['sticky', 'sticky'],
  ['cooldown', 'cooldown'],
  ['delay', 'delay'],
  ['channel', 'tavern_channel'],
]

function toInspectableRuleEntry(item, index) {
  if (typeof item === 'string') {
    return {
      comment: `[mvu_update] rule-${index + 1}`,
      content: item,
      constant: true,
      enabled: true,
      keys: [],
      secondary_keys: [],
    }
  }
  const obj = isPlainObject(item) ? clone(item) : {}
  const extensions = isPlainObject(obj.extensions) ? obj.extensions : {}
  if (!str(obj.comment).trim() && !str(obj.name).trim()) {
    obj.comment = str(obj.title).trim() || `[mvu_update] rule-${index + 1}`
  }
  obj.content = str(obj.content)
  if (obj.enabled === false || obj.disable === true) obj.enabled = false
  if (!Array.isArray(obj.keys)) {
    obj.keys = Array.isArray(obj.primaryKeys) ? obj.primaryKeys : (Array.isArray(obj.key) ? obj.key : [])
  }
  if (!Array.isArray(obj.secondary_keys)) {
    obj.secondary_keys = Array.isArray(obj.secondaryKeys)
      ? obj.secondaryKeys
      : (Array.isArray(obj.keysecondary) ? obj.keysecondary : [])
  }
  if (obj.insertion_order === undefined && obj.order !== undefined) obj.insertion_order = obj.order
  if (obj.id === undefined && obj.uid !== undefined) obj.id = obj.uid
  if (obj.case_sensitive === undefined && !Object.hasOwn(extensions, 'case_sensitive') && obj.caseSensitive !== undefined) {
    obj.case_sensitive = obj.caseSensitive
  }
  let hasExtensionWrites = isPlainObject(obj.extensions)
  for (const [source, target] of RULE_EXTENSION_FIELDS) {
    if (obj[source] === undefined || Object.hasOwn(extensions, target) || Object.hasOwn(extensions, source)) continue
    if (target === 'use_probability' && Object.hasOwn(extensions, 'useProbability')) continue
    extensions[target] = obj[source]
    hasExtensionWrites = true
  }
  if (hasExtensionWrites) obj.extensions = extensions
  return obj
}

function normalizeRuleEntries(rawRules) {
  if (!Array.isArray(rawRules) || rawRules.length === 0) return []
  const prepared = rawRules.map(toInspectableRuleEntry)
  const inspected = inspectWorldBookDocument({ entries: prepared })
  return inspected.entries.map((entry, index) => {
    const raw = rawRules[index]
    // Preserve raw card/fixture object verbatim so omitted constant is not synthesized.
    const rawEntry = isPlainObject(raw?.rawEntry)
      ? clone(raw.rawEntry)
      : (isPlainObject(raw) ? clone(raw) : entry.rawEntry)
    return {
      ...entry,
      ref: str(raw?.ref || `mvu-rule-${index + 1}`),
      uid: raw?.uid ?? entry.sourceUid,
      rawEntry,
    }
  }).filter(entry => entry.content.trim() !== '')
}

async function parseFixtureFile(filePath) {
  const raw = await readFile(filePath, 'utf8')
  const ext = path.extname(filePath).toLowerCase()
  const data = ext === '.json' ? JSON.parse(raw) : parseYaml(raw)
  if (!isPlainObject(data)) throw new Error(`MVU 夹具必须是对象：${filePath}`)
  if (!Array.isArray(data.turns) || data.turns.length === 0) {
    throw new Error(`MVU 夹具缺少非空 turns 数组：${filePath}`)
  }
  const card = isPlainObject(data.card) ? data.card : {}
  const initialStatData = isPlainObject(data.initialStatData) ? data.initialStatData : {}
  const variableLimits = normalizeEvalLimits(card.mvuLimits, initialStatData)
  const cleanInitialStat = stripMetaKeys(initialStatData)
  const variableSchema = isPlainObject(card.variableSchema)
    ? clone(card.variableSchema)
    : generateSchema(clone(initialStatData))
  const ruleEntries = normalizeRuleEntries(card.mvuUpdateRules)
  return {
    id: str(data.id || path.basename(filePath, ext)),
    name: str(data.name || data.id || path.basename(filePath, ext)),
    description: str(data.description),
    tags: Array.isArray(data.tags) ? data.tags.map(str) : [],
    file: path.resolve(filePath),
    card: {
      name: str(card.name || data.name || 'Character'),
      description: str(card.description),
      systemPrompt: str(card.systemPrompt),
      postHistoryInstructions: str(card.postHistoryInstructions),
      constantWorldbook: str(card.constantWorldbook),
      variableSchema,
      variableLimits,
      mvuUpdateRules: ruleEntries,
    },
    initialStatData: cleanInitialStat,
    rawInitialStatData: clone(initialStatData),
    turns: data.turns.map((t, index) => ({
      turn: Number.isInteger(t?.turn) ? t.turn : index + 1,
      userInput: str(t?.userInput),
      storyText: str(t?.storyText),
      helperContext: Array.isArray(t?.helperContext) ? t.helperContext.map(str) : [],
      guides: Array.isArray(t?.guides) ? t.guides.map(str) : [],
      guidance: str(t?.guidance),
      candidateRequest: isPlainObject(t?.candidateRequest) ? t.candidateRequest : { text: DEFAULT_CANDIDATE_PROMPT },
      expectedPatch: Array.isArray(t?.expectedPatch) ? t.expectedPatch : null,
      expectedState: isPlainObject(t?.expectedState) ? t.expectedState : null,
      expect: isPlainObject(t?.expect) ? t.expect : {},
    })),
  }
}

/**
 * Load one or more MVU eval fixtures from file(s) or directory.
 */
export async function loadMvuFixtures(targetPaths = ['testsets/mvu']) {
  const inputs = Array.isArray(targetPaths) ? targetPaths : [targetPaths]
  const files = []
  for (const target of inputs) {
    const abs = path.resolve(target)
    const info = await stat(abs).catch(() => null)
    if (!info) throw new Error(`未找到 MVU 夹具路径：${abs}`)
    if (info.isDirectory()) {
      const entries = await readdir(abs, { withFileTypes: true })
      const matched = entries
        .filter(e => e.isFile() && /\.(?:json|ya?ml)$/i.test(e.name) && !e.name.startsWith('.'))
        .map(e => path.join(abs, e.name))
        .sort()
      files.push(...matched)
    } else {
      files.push(abs)
    }
  }
  if (!files.length) throw new Error(`未找到任何 MVU 夹具文件（.json/.yaml/.yml）`)
  const fixtures = []
  for (const file of files) fixtures.push(await parseFixtureFile(file))
  return fixtures
}

/**
 * Evaluate [mvu_update] rules for one turn: separates unconditional vs keyword-triggered
 * entries and runs real `activateWorldBook` to report which topical rules actually matched.
 */
export function evaluateMvuRuleActivation(ruleEntries, { historyMessages = [], userInput = '', storyText = '' } = {}) {
  const enabled = (ruleEntries || []).filter(entry => entry.enabled !== false && isMvuUpdateEntry(entry))
  const { constantEntries, conditionalEntries: keywordEntries } = partitionMvuUpdateRules(enabled)

  let triggeredKeywordEntries = []
  if (keywordEntries.length > 0) {
    const scanChat = {
      messages: [
        ...historyMessages,
        ...(userInput ? [{ role: 'user', text: userInput }] : []),
        ...(storyText ? [{ role: 'assistant', text: storyText }] : []),
      ],
    }
    const activated = activateWorldBook({
      worldBook: { view: { raw: { scan_depth: 2 } } },
      entries: keywordEntries,
      chat: scanChat,
      isCoolingDown: () => false,
    })
    triggeredKeywordEntries = activated.entries || []
  }

  const triggeredRefs = new Set(triggeredKeywordEntries.map(e => e.ref))
  const untriggeredKeywordEntries = keywordEntries.filter(e => !triggeredRefs.has(e.ref))

  return {
    enabledEntries: enabled,
    constantEntries,
    keywordEntries,
    triggeredKeywordEntries,
    untriggeredKeywordEntries,
    stats: {
      totalEnabled: enabled.length,
      constantCount: constantEntries.length,
      keywordCount: keywordEntries.length,
      triggeredKeywordCount: triggeredKeywordEntries.length,
      untriggeredKeywordCount: untriggeredKeywordEntries.length,
      triggeredKeywordTitles: triggeredKeywordEntries.map(e => e.title),
      constantText: measureText(constantEntries.map(e => e.content).join('\n\n')),
      triggeredKeywordText: measureText(triggeredKeywordEntries.map(e => e.content).join('\n\n')),
      untriggeredKeywordText: measureText(untriggeredKeywordEntries.map(e => e.content).join('\n\n')),
    },
  }
}

/**
 * Assemble real production background system prompt, settlement prompt, and candidate prompt for one turn.
 */
export function assembleMvuTurnPrompts(fixture, turnSpec, state = {}, options = {}) {
  const { card } = fixture
  const {
    currentVariables,
    historyMessages = [],
    stripCardSystem = BG_CAPABILITIES.stripsCardSystemForSettlement,
    onlyTriggeredKeywordRules = false,
  } = state

  // 1. Real shared background system prompt (mirrors background-agent-task.js lines 310-320)
  const stableSections = []
  if (card.description.trim()) {
    stableSections.push({ name: 'tavern:character-card', text: promptSection('character_card', card.description.trim()) })
  }
  const cardSystemSectionText = !stripCardSystem && card.systemPrompt.trim()
    ? promptSection('card_system_scope', CARD_SYSTEM_SCOPE_TEXT) + '\n\n' + cardSystemPromptText(card.systemPrompt.trim())
    : ''
  if (cardSystemSectionText) {
    stableSections.push({ name: CARD_SYSTEM_PROMPT_SECTION, text: cardSystemSectionText })
  }
  if (card.constantWorldbook.trim()) {
    stableSections.push({ name: 'tavern:constant-worldbook', text: promptSection('lorebook_constant', card.constantWorldbook.trim()) })
  }
  const systemPrompt = backgroundSystemPrompt({
    input: { task: 'settlement' },
    sections: stableSections,
    persona: promptSection('background_role', BACKGROUND_ROLE_TEXT),
    systemAppend: options.systemAppend,
  })

  // 2. Keep raw keyword statistics separate from the rules actually injected by play.
  const ruleEval = evaluateMvuRuleActivation(card.mvuUpdateRules, {
    historyMessages,
    userInput: turnSpec.userInput,
    storyText: turnSpec.storyText,
  })
  const variables = clone(currentVariables || { stat_data: fixture.initialStatData, schema: card.variableSchema })
  let injectedEntries
  if (onlyTriggeredKeywordRules) {
    injectedEntries = [...ruleEval.constantEntries, ...ruleEval.triggeredKeywordEntries]
  } else {
    const scanMessages = [
      ...historyMessages,
      ...(turnSpec.userInput ? [{ role: 'user', text: turnSpec.userInput }] : []),
      { role: 'assistant', text: turnSpec.storyText },
    ]
    const targetMsgId = scanMessages.length - 1
    injectedEntries = selectMvuSettlementRules(ruleEval.enabledEntries, {
      chat: { messages: scanMessages },
      target: { messageId: targetMsgId, message: scanMessages[targetMsgId], variables },
      worldBook: { view: { raw: { scan_depth: 2 } } },
      projection: { charName: card.name },
    })
  }
  const updateRules = injectedEntries.map(entry => entry.content)

  // 3. Real MVU settlement frame & request projection
  const frame = createMvuBackgroundTaskFrame({
    operationId: `${fixture.id}:turn-${turnSpec.turn}`,
    chatId: `eval-${fixture.id}`,
    branchId: 'main',
    basedOnRevision: turnSpec.turn,
    messageId: turnSpec.turn * 2,
    swipeId: 0,
    storyText: turnSpec.storyText,
    currentVariables: variables,
    variableSchema: variables.schema || card.variableSchema,
    variableLimits: card.variableLimits,
    updateRules,
    helperContext: turnSpec.helperContext,
    guides: turnSpec.guides,
    guidance: turnSpec.guidance,
  })
  const settlementRequest = projectMvuBackgroundRequest(frame)
  const settlementTaskPrompt = backgroundTaskPrompt({
    input: {
      task: 'settlement',
      messages: settlementRequest.messages,
      turnContext: settlementRequest.turnContext,
      system: settlementRequest.system,
    },
  })

  // 4. Real candidate task prompt sharing the same background context
  const candidateMessages = [
    ...(turnSpec.userInput ? [{ role: 'user', content: [{ type: 'text', text: turnSpec.userInput }] }] : []),
    { role: 'assistant', content: [{ type: 'text', text: turnSpec.storyText }] },
  ]
  const candidateTaskPrompt = backgroundTaskPrompt({
    input: {
      task: 'candidate',
      messages: candidateMessages,
      turnContext: '',
      system: '',
      candidateRequest: turnSpec.candidateRequest,
      postHistoryText: card.postHistoryInstructions,
    },
  })

  const effectiveSchema = typeof mvuSettlementMod.compactMvuSchema === 'function'
    ? mvuSettlementMod.compactMvuSchema(frame.authoritativeState.variableSchema || {})
    : (frame.authoritativeState.variableSchema || {})
  const schemaJson = JSON.stringify(effectiveSchema)
  const limitsText = describeMvuLimits(card.variableLimits)
  const snapshotJson = JSON.stringify({ stat_data: stripMetaKeys(variables.stat_data || {}) })
  const rulesText = updateRules.join('\n\n')
  const toolsJson = JSON.stringify(settlementRequest.tools)

  return {
    systemPrompt,
    cardSystemSectionText,
    frame,
    settlementRequest,
    settlementTaskPrompt,
    candidateTaskPrompt,
    ruleEval,
    injectedEntries,
    sections: {
      systemPrompt: measureText(systemPrompt),
      cardSystem: measureText(cardSystemSectionText),
      variableSchema: {
        ...measureText(schemaJson),
        defaultFalseKeys: countDefaultFalseSchemaKeys(effectiveSchema),
      },
      variableLimits: {
        ...measureText(limitsText),
        ruleCount: card.variableLimits.length,
        duplicateSiblingRules: countDuplicateSiblingLimits(card.variableLimits),
      },
      updateRules: {
        ...measureText(rulesText),
        injectedCount: updateRules.length,
        ...ruleEval.stats,
      },
      variableSnapshot: measureText(snapshotJson),
      storyText: measureText(turnSpec.storyText),
      settlementTaskPrompt: measureText(settlementTaskPrompt),
      tools: measureText(toolsJson),
      candidateTaskPrompt: measureText(candidateTaskPrompt),
      postHistory: measureText(card.postHistoryInstructions),
    },
  }
}

/**
 * Run zero-network offline structural & cache-prefix benchmark across fixtures.
 */
export function runOfflineBenchmark(fixtures, options = {}) {
  const startedAt = Date.now()
  const fixtureReports = []

  for (const fixture of fixtures) {
    let currentVariables = {
      stat_data: clone(fixture.initialStatData),
      schema: clone(fixture.card.variableSchema),
    }
    const historyMessages = []
    let persistentTranscript = ''
    let prevSettlementWire = ''
    const turnReports = []

    for (const turnSpec of fixture.turns) {
      const assembled = assembleMvuTurnPrompts(fixture, turnSpec, {
        currentVariables,
        historyMessages,
        ...(options.stripCardSystem !== undefined ? { stripCardSystem: options.stripCardSystem } : {}),
        onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules === true,
      }, options)

      const settlementBaseWire = assembled.systemPrompt + '\n' + JSON.stringify(assembled.settlementRequest.tools)
      const settlementWire = settlementBaseWire + '\n' + persistentTranscript + '\n[USER]\n' + assembled.settlementTaskPrompt
      const settlementStubReply = '[ASSISTANT]\n{"tool":"mvu_submit_update","operations":[]}'
      const candidateWire = BG_CAPABILITIES.filtersPriorSettlementInCandidate
        ? settlementBaseWire + '\n[USER]\n' + assembled.candidateTaskPrompt
        : settlementWire + '\n' + settlementStubReply + '\n[USER]\n' + assembled.candidateTaskPrompt

      const prevPrefixChars = prevSettlementWire ? commonPrefixLength(prevSettlementWire, settlementWire) : 0
      const prevPrefixText = prevSettlementWire ? settlementWire.slice(0, prevPrefixChars) : ''
      const s2cPrefixChars = commonPrefixLength(settlementWire, candidateWire)
      const s2cPrefixText = candidateWire.slice(0, s2cPrefixChars)

      const settlementTotal = measureText(settlementWire)
      const candidateTotal = measureText(candidateWire)

      turnReports.push({
        turn: turnSpec.turn,
        sections: assembled.sections,
        settlementTotal,
        candidateTotal,
        cache: {
          systemPrefixRatio: settlementTotal.chars > 0 ? Number((assembled.sections.systemPrompt.chars / settlementTotal.chars).toFixed(4)) : 0,
          consecutiveSettlementPrefixChars: prevPrefixChars,
          consecutiveSettlementPrefixTokens: prevPrefixChars > 0 ? estimateStoryTokens(prevPrefixText) : 0,
          consecutiveSettlementReuseRatio: prevSettlementWire && settlementTotal.chars > 0
            ? Number((prevPrefixChars / settlementTotal.chars).toFixed(4))
            : null,
          settlementToCandidatePrefixChars: s2cPrefixChars,
          settlementToCandidatePrefixTokens: estimateStoryTokens(s2cPrefixText),
          settlementToCandidateReuseRatio: candidateTotal.chars > 0
            ? Number((s2cPrefixChars / candidateTotal.chars).toFixed(4))
            : 0,
        },
      })

      prevSettlementWire = settlementWire
      persistentTranscript += (persistentTranscript ? '\n' : '') + '[USER]\n' + assembled.settlementTaskPrompt + '\n' + settlementStubReply
      if (turnSpec.userInput) historyMessages.push({ role: 'user', text: turnSpec.userInput })
      historyMessages.push({ role: 'assistant', text: turnSpec.storyText })

      // Advance stat_data for realistic multi-turn offline snapshots if expectedPatch/expectedState is given.
      if (turnSpec.expectedPatch) {
        const applied = applyMvuOperations(currentVariables.stat_data, turnSpec.expectedPatch, currentVariables.schema)
        currentVariables = {
          stat_data: applied.statData,
          schema: generateSchema(clone(applied.statData), currentVariables.schema),
        }
      } else if (turnSpec.expectedState) {
        currentVariables = {
          stat_data: clone(turnSpec.expectedState),
          schema: generateSchema(clone(turnSpec.expectedState), currentVariables.schema),
        }
      }
    }

    const avg = (arr) => arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0
    const sum = (arr) => arr.reduce((a, b) => a + b, 0)
    const consecutiveRatios = turnReports.map(t => t.cache.consecutiveSettlementReuseRatio).filter(v => v !== null)
    const s2cRatios = turnReports.map(t => t.cache.settlementToCandidateReuseRatio)

    fixtureReports.push({
      id: fixture.id,
      name: fixture.name,
      tags: fixture.tags,
      turnCount: turnReports.length,
      summary: {
        avgSettlementChars: avg(turnReports.map(t => t.settlementTotal.chars)),
        avgSettlementTokens: avg(turnReports.map(t => t.settlementTotal.estTokens)),
        totalSettlementTokens: sum(turnReports.map(t => t.settlementTotal.estTokens)),
        avgCandidateTokens: avg(turnReports.map(t => t.candidateTotal.estTokens)),
        cardSystemChars: turnReports[0]?.sections.cardSystem.chars || 0,
        cardSystemTokens: turnReports[0]?.sections.cardSystem.estTokens || 0,
        variableSchemaChars: avg(turnReports.map(t => t.sections.variableSchema.chars)),
        variableSchemaTokens: avg(turnReports.map(t => t.sections.variableSchema.estTokens)),
        schemaDefaultFalseKeys: turnReports[0]?.sections.variableSchema.defaultFalseKeys || 0,
        variableLimitsChars: turnReports[0]?.sections.variableLimits.chars || 0,
        variableLimitsTokens: turnReports[0]?.sections.variableLimits.estTokens || 0,
        variableLimitsRuleCount: turnReports[0]?.sections.variableLimits.ruleCount || 0,
        duplicateSiblingLimits: turnReports[0]?.sections.variableLimits.duplicateSiblingRules || 0,
        updateRulesChars: avg(turnReports.map(t => t.sections.updateRules.chars)),
        updateRulesTokens: avg(turnReports.map(t => t.sections.updateRules.estTokens)),
        mvuRulesTotal: turnReports[0]?.sections.updateRules.totalEnabled || 0,
        mvuRulesConstant: turnReports[0]?.sections.updateRules.constantCount || 0,
        mvuRulesKeyword: turnReports[0]?.sections.updateRules.keywordCount || 0,
        avgTriggeredKeywordRules: avg(turnReports.map(t => t.sections.updateRules.triggeredKeywordCount)),
        avgConsecutiveCacheReuseRatio: avg(consecutiveRatios),
        avgSettlementToCandidateReuseRatio: avg(s2cRatios),
      },
      turns: turnReports,
    })
  }

  const allSummaries = fixtureReports.map(f => f.summary)
  const avgAll = (key) => allSummaries.length
    ? Number((allSummaries.reduce((a, s) => a + (Number(s[key]) || 0), 0) / allSummaries.length).toFixed(2))
    : 0

  return {
    version: 1,
    mode: 'offline',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    options: {
      stripCardSystem: options.stripCardSystem === true,
      onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules === true,
    },
    fixtures: fixtureReports,
    summary: {
      fixtureCount: fixtureReports.length,
      totalTurns: fixtureReports.reduce((a, f) => a + f.turnCount, 0),
      avgSettlementTokens: avgAll('avgSettlementTokens'),
      avgCardSystemTokens: avgAll('cardSystemTokens'),
      avgSchemaTokens: avgAll('variableSchemaTokens'),
      avgLimitsTokens: avgAll('variableLimitsTokens'),
      avgUpdateRulesTokens: avgAll('updateRulesTokens'),
      avgConsecutiveCacheReuseRatio: Number((allSummaries.reduce((a, s) => a + s.avgConsecutiveCacheReuseRatio, 0) / (allSummaries.length || 1)).toFixed(4)),
    },
  }
}

/**
 * Create an OpenAI-compatible HTTP model adapter for live MVU settlement replay.
 * Drives the real tool-calling loop with `mvu_submit_update` and records exact token usage.
 */
export function createOpenAiSettlementModelAdapter({
  apiBase,
  apiKey,
  model,
  reasoningEffort = '',
  fetchImpl = fetch,
  maxSteps = 4,
} = {}) {
  const baseUrl = str(apiBase || process.env.DSH_EVAL_API_BASE || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const key = str(apiKey || process.env.DSH_EVAL_API_KEY || process.env.OPENAI_API_KEY)
  if (!model) throw new Error('live 模式需要指定 --model（或环境变量 MVU_EVAL_MODEL / OPENAI_MODEL）')
  if (!key) throw new Error('live 模式需要指定 --api-key（或环境变量 DSH_EVAL_API_KEY / OPENAI_API_KEY）')

  // Keep per-session conversation history to exercise real Prompt Caching across turns.
  const sessionHistories = new Map()

  return {
    async run(input) {
      const sessionKey = str(input.persistentSessionId || input.sessionId || 'default')
      const systemPrompt = str(input.systemPromptOverride || input.system)
      const userPrompt = backgroundTaskPrompt({
        input: {
          task: 'settlement',
          messages: input.messages,
          turnContext: input.turnContext,
          system: input.system,
        },
      })
      const tools = (input.tools || [MVU_SUBMIT_UPDATE_TOOL]).map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }))

      let history = sessionHistories.get(sessionKey)
      if (!history) {
        history = [{ role: 'system', content: systemPrompt }]
        sessionHistories.set(sessionKey, history)
      }
      history.push({ role: 'user', content: userPrompt })

      const usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, calls: 0 }
      let finalText = ''

      for (let step = 0; step < maxSteps; step++) {
        const body = {
          model,
          messages: history,
          tools,
          tool_choice: step === 0 ? { type: 'function', function: { name: MVU_SUBMIT_UPDATE_TOOL.name } } : 'auto',
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        }
        const response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify(body),
          signal: input.signal,
        })
        if (!response.ok) {
          const errText = await response.text().catch(() => '')
          throw new Error(`模型 API 返回 HTTP ${response.status}: ${errText.slice(0, 300)}`)
        }
        const json = await response.json()
        usage.calls++
        const u = json.usage || {}
        usage.inputTokens += Number(u.prompt_tokens ?? u.input_tokens ?? 0) || 0
        usage.cachedTokens += Number(u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.cached_tokens ?? 0) || 0
        usage.outputTokens += Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0

        const message = json.choices?.[0]?.message || {}
        finalText = str(message.content)
        const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
        history.push({
          role: 'assistant',
          content: message.content ?? null,
          ...(message.reasoning_content !== undefined ? { reasoning_content: message.reasoning_content } : {}),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        })

        if (!toolCalls.length) break
        for (const tc of toolCalls) {
          let parsedArgs = {}
          try {
            parsedArgs = typeof tc.function?.arguments === 'string'
              ? JSON.parse(tc.function.arguments || '{}')
              : (tc.function?.arguments || {})
          } catch {
            parsedArgs = {}
          }
          const toolResult = await input.onToolCall({
            name: tc.function?.name,
            arguments: parsedArgs,
          })
          history.push({
            role: 'tool',
            tool_call_id: tc.id || `call_${step}`,
            content: str(toolResult),
          })
        }
        if (typeof input.stopToolsWhen === 'function' && input.stopToolsWhen()) break
      }

      return { text: finalText, usage }
    },
  }
}

/**
 * Deterministic dry-run model adapter: submits each turn's `expectedPatch` (if any) through
 * the real `mvu_submit_update` tool call and records estimated token usage.
 */
export function createDryRunSettlementModelAdapter(fixtureMap) {
  return {
    async run(input) {
      const [fixtureId, turnTag] = str(input.operationId).split(':turn-')
      const turnNum = Number(turnTag?.split(':run-')[0])
      const fixture = fixtureMap.get(fixtureId)
      const turnSpec = fixture?.turns.find(t => t.turn === turnNum)
      const operations = (turnSpec?.expectedPatch || []).map(op => ({
        op: op.op,
        path: op.path.startsWith('/stat_data/') ? op.path : '/stat_data' + (op.path.startsWith('/') ? op.path : '/' + op.path),
        ...(Object.hasOwn(op, 'value') ? { valueJson: JSON.stringify(op.value) } : {}),
        ...(Object.hasOwn(op, 'from') ? { from: op.from.startsWith('/stat_data/') ? op.from : '/stat_data' + op.from } : {}),
      }))
      await input.onToolCall({
        name: MVU_SUBMIT_UPDATE_TOOL.name,
        arguments: { operations },
      })
      const estIn = estimateStoryTokens(str(input.system) + str(input.turnContext))
      const estOut = estimateStoryTokens(JSON.stringify(operations))
      return {
        text: '',
        usage: { inputTokens: estIn, cachedTokens: Math.floor(estIn * 0.6), outputTokens: estOut, calls: 1 },
      }
    },
  }
}

/**
 * Run online replay benchmark: strips foreground generation and drives real MVU settlement
 * with each fixture's fixed storyText across `--runs N`, recording real usage, latency, and accuracy.
 */
export async function runLiveBenchmark(fixtures, options = {}) {
  const startedAt = Date.now()
  const runsCount = Math.max(1, Math.floor(Number(options.runs) || 1))
  const fixtureMap = new Map(fixtures.map(f => [f.id, f]))

  let baseAdapter = options.modelAdapter
  if (!baseAdapter) {
    if (options.dryRun) {
      baseAdapter = createDryRunSettlementModelAdapter(fixtureMap)
    } else {
      baseAdapter = createOpenAiSettlementModelAdapter({
        apiBase: options.apiBase,
        apiKey: options.apiKey,
        model: options.model,
        reasoningEffort: options.reasoning,
        fetchImpl: options.fetchImpl,
      })
    }
  }

  const fixtureReports = []

  for (const fixture of fixtures) {
    const runReports = []

    for (let runIdx = 1; runIdx <= runsCount; runIdx++) {
      let currentVariables = {
        stat_data: clone(fixture.initialStatData),
        schema: clone(fixture.card.variableSchema),
      }
      const historyMessages = []
      const turnResults = []
      let lastUsage = null
      let lastSystemPrompt = ''

      const wrappedModel = {
        async run(callInput) {
          const res = await baseAdapter.run({
            ...callInput,
            systemPromptOverride: lastSystemPrompt,
            fixture,
            runIndex: runIdx,
          })
          lastUsage = res?.usage || null
          return res
        },
      }
      const runtime = createLocalMvuRuntime()
      const settlement = createMvuSettlementModule({
        model: wrappedModel,
        runtime,
        maxAttempts: options.maxAttempts || 3,
      })

      for (const turnSpec of fixture.turns) {
        const turnStart = Date.now()
        lastUsage = null
        const assembled = assembleMvuTurnPrompts(fixture, turnSpec, {
          currentVariables,
          historyMessages,
          ...(options.stripCardSystem !== undefined ? { stripCardSystem: options.stripCardSystem } : {}),
          onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules === true,
        }, options)
        lastSystemPrompt = assembled.systemPrompt

        const beforeStat = clone(currentVariables.stat_data)
        const injectedRules = assembled.injectedEntries.map(e => e.content)

        let settled = null
        let errorMessage = ''
        try {
          settled = await settlement.settleVariables({
            operationId: `${fixture.id}:turn-${turnSpec.turn}:run-${runIdx}`,
            chatId: `eval-${fixture.id}-run-${runIdx}`,
            branchId: 'main',
            basedOnRevision: turnSpec.turn,
            sessionId: `eval-${fixture.id}-run-${runIdx}`,
            persistentSessionId: `eval-bg-${fixture.id}-run-${runIdx}`,
            turn: turnSpec.turn,
            messageId: turnSpec.turn * 2,
            swipeId: 0,
            storyText: turnSpec.storyText,
            currentVariables,
            variableSchema: currentVariables.schema,
            variableLimits: fixture.card.variableLimits,
            updateRules: injectedRules,
            helperContext: turnSpec.helperContext,
            guides: turnSpec.guides,
            guidance: turnSpec.guidance,
            charName: fixture.card.name,
            selection: {
              provider: str(options.provider || 'eval'),
              model: str(options.model || (options.dryRun ? 'dry-run' : 'mock')),
              ...(options.reasoning ? { reasoningEffort: options.reasoning } : {}),
            },
          })
        } catch (err) {
          errorMessage = str(err?.message || err)
        }

        const durationMs = Date.now() - turnStart
        const nextVariables = settled?.variables || currentVariables
        const afterStat = stripMetaKeys(nextVariables.stat_data || {})
        const diff = diffStatData(beforeStat, afterStat)

        const assertions = evaluateMvuVarAssertions(turnSpec.expect?.vars, {
          before: beforeStat,
          after: afterStat,
          schema: nextVariables.schema || fixture.card.variableSchema,
          limits: fixture.card.variableLimits,
          extraForbidPaths: Array.isArray(turnSpec.expect?.forbidPaths) ? turnSpec.expect.forbidPaths : [],
          validateLimits: turnSpec.expect?.validateLimits !== false && fixture.card.variableLimits.length > 0,
          validateSchema: turnSpec.expect?.validateSchema !== false,
        })
        const passed = !errorMessage && assertions.every(a => a.passed)

        turnResults.push({
          turn: turnSpec.turn,
          passed,
          receiptStatus: settled?.receipt?.status || 'error',
          error: errorMessage || null,
          durationMs,
          usage: {
            inputTokens: Number(lastUsage?.inputTokens ?? 0) || 0,
            cachedTokens: Number(lastUsage?.cachedTokens ?? 0) || 0,
            outputTokens: Number(lastUsage?.outputTokens ?? 0) || 0,
            calls: Number(lastUsage?.calls ?? 1) || 0,
          },
          diff,
          assertions,
        })

        currentVariables = nextVariables
        if (turnSpec.userInput) historyMessages.push({ role: 'user', text: turnSpec.userInput })
        historyMessages.push({ role: 'assistant', text: turnSpec.storyText })
      }

      runReports.push({
        run: runIdx,
        passed: turnResults.every(t => t.passed),
        passedTurns: turnResults.filter(t => t.passed).length,
        totalTurns: turnResults.length,
        finalStatData: stripMetaKeys(currentVariables.stat_data),
        turns: turnResults,
      })
    }

    const allTurns = runReports.flatMap(r => r.turns)
    const totalInput = allTurns.reduce((a, t) => a + t.usage.inputTokens, 0)
    const totalCached = allTurns.reduce((a, t) => a + t.usage.cachedTokens, 0)
    const totalOutput = allTurns.reduce((a, t) => a + t.usage.outputTokens, 0)
    const totalDuration = allTurns.reduce((a, t) => a + t.durationMs, 0)
    const passedTurns = allTurns.filter(t => t.passed).length
    const passedRuns = runReports.filter(r => r.passed).length

    // Stability rate: fraction of runs producing the modal final state
    const stateCounts = new Map()
    for (const r of runReports) {
      const key = JSON.stringify(r.finalStatData)
      stateCounts.set(key, (stateCounts.get(key) || 0) + 1)
    }
    const maxConsistent = Math.max(0, ...stateCounts.values())
    const stabilityRate = runReports.length > 0 ? Number((maxConsistent / runReports.length).toFixed(4)) : 0

    fixtureReports.push({
      id: fixture.id,
      name: fixture.name,
      tags: fixture.tags,
      runsCount,
      turnCount: fixture.turns.length,
      summary: {
        turnPassRate: allTurns.length ? Number((passedTurns / allTurns.length).toFixed(4)) : 0,
        runPassRate: runReports.length ? Number((passedRuns / runReports.length).toFixed(4)) : 0,
        stabilityRate,
        passedTurns,
        totalTurns: allTurns.length,
        inputTokens: totalInput,
        cachedTokens: totalCached,
        cacheHitRate: totalInput > 0 ? Number((totalCached / totalInput).toFixed(4)) : 0,
        outputTokens: totalOutput,
        avgTurnDurationMs: allTurns.length ? Number((totalDuration / allTurns.length).toFixed(1)) : 0,
      },
      runs: runReports,
    })
  }

  const totalInput = fixtureReports.reduce((a, f) => a + f.summary.inputTokens, 0)
  const totalCached = fixtureReports.reduce((a, f) => a + f.summary.cachedTokens, 0)
  const totalOutput = fixtureReports.reduce((a, f) => a + f.summary.outputTokens, 0)
  const totalPassedTurns = fixtureReports.reduce((a, f) => a + f.summary.passedTurns, 0)
  const totalAllTurns = fixtureReports.reduce((a, f) => a + f.summary.totalTurns, 0)

  return {
    version: 1,
    mode: 'live',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    model: str(options.model || (options.dryRun ? 'dry-run' : 'mock')),
    reasoning: str(options.reasoning || ''),
    runs: runsCount,
    dryRun: Boolean(options.dryRun),
    options: {
      stripCardSystem: options.stripCardSystem === true,
      onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules === true,
    },
    fixtures: fixtureReports,
    summary: {
      fixtureCount: fixtureReports.length,
      turnPassRate: totalAllTurns ? Number((totalPassedTurns / totalAllTurns).toFixed(4)) : 0,
      stabilityRate: fixtureReports.length
        ? Number((fixtureReports.reduce((a, f) => a + f.summary.stabilityRate, 0) / fixtureReports.length).toFixed(4))
        : 0,
      inputTokens: totalInput,
      cachedTokens: totalCached,
      cacheHitRate: totalInput > 0 ? Number((totalCached / totalInput).toFixed(4)) : 0,
      outputTokens: totalOutput,
      avgTurnDurationMs: fixtureReports.length
        ? Number((fixtureReports.reduce((a, f) => a + f.summary.avgTurnDurationMs, 0) / fixtureReports.length).toFixed(1))
        : 0,
    },
  }
}

function fmtDelta(baseVal, targetVal, { suffix = '', isPercent = false, digits = 1 } = {}) {
  const b = Number(baseVal) || 0
  const t = Number(targetVal) || 0
  const diff = t - b
  if (isPercent) {
    const bPct = (b * 100).toFixed(digits)
    const tPct = (t * 100).toFixed(digits)
    const dPct = (diff * 100).toFixed(digits)
    return `${bPct}% → ${tPct}% (${diff >= 0 ? '+' : ''}${dPct}pp)`
  }
  const pct = b !== 0 ? ` (${diff >= 0 ? '+' : ''}${((diff / b) * 100).toFixed(1)}%)` : ''
  const bStr = Number.isInteger(b) ? String(b) : b.toFixed(digits)
  const tStr = Number.isInteger(t) ? String(t) : t.toFixed(digits)
  const dStr = Number.isInteger(diff) ? String(diff) : diff.toFixed(digits)
  return `${bStr}${suffix} → ${tStr}${suffix} (${diff >= 0 ? '+' : ''}${dStr}${suffix}${pct})`
}

/**
 * Compare two MVU benchmark JSON reports (offline or live) and render a Markdown A/B table.
 */
export function compareBenchmarkReports(baseline, target, { baselineLabel = 'Baseline', targetLabel = 'Target' } = {}) {
  if (!baseline || !target) throw new Error('compare 需要有效的 baseline 与 target 报告')
  if (baseline.mode !== target.mode) {
    throw new Error(`报告模式不一致：baseline=${baseline.mode}，target=${target.mode}`)
  }
  const baseById = new Map((baseline.fixtures || []).map(f => [f.id, f]))
  const targetById = new Map((target.fixtures || []).map(f => [f.id, f]))
  const ids = [...new Set([...baseById.keys(), ...targetById.keys()])]
  const lines = []

  if (baseline.mode === 'offline') {
    lines.push(`# MVU 离线结构 Benchmark A/B 对比（${baselineLabel} vs ${targetLabel}）`, '')
    lines.push('| 夹具 | 单轮 Settlement Tokens (est) | `<card_system>` Tokens | Schema Tokens | Limits Tokens | UpdateRules Tokens | 连续轮次前缀复用率 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const id of ids) {
      const b = baseById.get(id)?.summary
      const t = targetById.get(id)?.summary
      if (!b || !t) {
        lines.push(`| ${id} | ${b ? '仅 Baseline' : '仅 Target'} | - | - | - | - | - |`)
        continue
      }
      lines.push(`| ${id} | ${fmtDelta(b.avgSettlementTokens, t.avgSettlementTokens)} | ${fmtDelta(b.cardSystemTokens, t.cardSystemTokens)} | ${fmtDelta(b.variableSchemaTokens, t.variableSchemaTokens)} | ${fmtDelta(b.variableLimitsTokens, t.variableLimitsTokens)} | ${fmtDelta(b.updateRulesTokens, t.updateRulesTokens)} | ${fmtDelta(b.avgConsecutiveCacheReuseRatio, t.avgConsecutiveCacheReuseRatio, { isPercent: true })} |`)
    }
    lines.push(`| **合计均值** | ${fmtDelta(baseline.summary.avgSettlementTokens, target.summary.avgSettlementTokens)} | ${fmtDelta(baseline.summary.avgCardSystemTokens, target.summary.avgCardSystemTokens)} | ${fmtDelta(baseline.summary.avgSchemaTokens, target.summary.avgSchemaTokens)} | ${fmtDelta(baseline.summary.avgLimitsTokens, target.summary.avgLimitsTokens)} | ${fmtDelta(baseline.summary.avgUpdateRulesTokens, target.summary.avgUpdateRulesTokens)} | ${fmtDelta(baseline.summary.avgConsecutiveCacheReuseRatio, target.summary.avgConsecutiveCacheReuseRatio, { isPercent: true })} |`)
  } else {
    lines.push(`# MVU 在线回放评测 A/B 对比（${baselineLabel} vs ${targetLabel}）`, '')
    lines.push(`- Baseline 模型: \`${baseline.model || '-'}\` (runs=${baseline.runs || 1})`)
    lines.push(`- Target 模型: \`${target.model || '-'}\` (runs=${target.runs || 1})`, '')
    lines.push('| 夹具 | 轮次通过率 | 稳定率 | Input Tokens | Cached Tokens (命中率) | Output Tokens | 平均耗时 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const id of ids) {
      const b = baseById.get(id)?.summary
      const t = targetById.get(id)?.summary
      if (!b || !t) {
        lines.push(`| ${id} | ${b ? '仅 Baseline' : '仅 Target'} | - | - | - | - | - |`)
        continue
      }
      lines.push(`| ${id} | ${fmtDelta(b.turnPassRate, t.turnPassRate, { isPercent: true })} | ${fmtDelta(b.stabilityRate, t.stabilityRate, { isPercent: true })} | ${fmtDelta(b.inputTokens, t.inputTokens)} | ${fmtDelta(b.cachedTokens, t.cachedTokens)} (${(b.cacheHitRate * 100).toFixed(1)}%→${(t.cacheHitRate * 100).toFixed(1)}%) | ${fmtDelta(b.outputTokens, t.outputTokens)} | ${fmtDelta(b.avgTurnDurationMs, t.avgTurnDurationMs, { suffix: 'ms' })} |`)
    }
    lines.push(`| **总计** | ${fmtDelta(baseline.summary.turnPassRate, target.summary.turnPassRate, { isPercent: true })} | ${fmtDelta(baseline.summary.stabilityRate, target.summary.stabilityRate, { isPercent: true })} | ${fmtDelta(baseline.summary.inputTokens, target.summary.inputTokens)} | ${fmtDelta(baseline.summary.cachedTokens, target.summary.cachedTokens)} (${(baseline.summary.cacheHitRate * 100).toFixed(1)}%→${(target.summary.cacheHitRate * 100).toFixed(1)}%) | ${fmtDelta(baseline.summary.outputTokens, target.summary.outputTokens)} | ${fmtDelta(baseline.summary.avgTurnDurationMs, target.summary.avgTurnDurationMs, { suffix: 'ms' })} |`)
  }

  return lines.join('\n') + '\n'
}

export function formatOfflineBenchmarkSummary(report) {
  const lines = [
    `=== MVU 离线结构 Benchmark（${report.summary.fixtureCount} 组夹具，${report.summary.totalTurns} 轮，耗时 ${report.durationMs}ms） ===`,
    '',
    '| 夹具 | 轮数 | Settlement (chars / est.tok) | Candidate (est.tok) | card_system (tok) | Schema (tok / false键) | Limits (tok / 条数 / 同构冗余) | [mvu_update] (常驻+关键词 / 均触发) | 连续前缀复用率 | S→C 复用率 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]
  for (const f of report.fixtures) {
    const s = f.summary
    lines.push(`| ${f.id} | ${f.turnCount} | ${Math.round(s.avgSettlementChars)} / ${Math.round(s.avgSettlementTokens)} | ${Math.round(s.avgCandidateTokens)} | ${s.cardSystemTokens} | ${Math.round(s.variableSchemaTokens)} / ${s.schemaDefaultFalseKeys} | ${s.variableLimitsTokens} / ${s.variableLimitsRuleCount} / ${s.duplicateSiblingLimits} | ${s.mvuRulesConstant}+${s.mvuRulesKeyword} / ${s.avgTriggeredKeywordRules} | ${(s.avgConsecutiveCacheReuseRatio * 100).toFixed(1)}% | ${(s.avgSettlementToCandidateReuseRatio * 100).toFixed(1)}% |`)
  }
  lines.push('')
  lines.push(`总计均值: Settlement=${Math.round(report.summary.avgSettlementTokens)} tok | card_system=${Math.round(report.summary.avgCardSystemTokens)} tok | Schema=${Math.round(report.summary.avgSchemaTokens)} tok | Limits=${Math.round(report.summary.avgLimitsTokens)} tok | UpdateRules=${Math.round(report.summary.avgUpdateRulesTokens)} tok | 连续前缀复用率=${(report.summary.avgConsecutiveCacheReuseRatio * 100).toFixed(1)}%`)
  return lines.join('\n')
}

export function formatLiveBenchmarkSummary(report) {
  const lines = [
    `=== MVU 在线回放评测（模型: ${report.model}${report.reasoning ? ` / reasoning=${report.reasoning}` : ''}，runs=${report.runs}，耗时 ${report.durationMs}ms） ===`,
    '',
    '| 夹具 | 轮次通过率 | 整局通过率 | 稳定率 | Input Tokens | Cached Tokens (命中率) | Output Tokens | 平均耗时 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]
  for (const f of report.fixtures) {
    const s = f.summary
    lines.push(`| ${f.id} | ${(s.turnPassRate * 100).toFixed(1)}% (${s.passedTurns}/${s.totalTurns}) | ${(s.runPassRate * 100).toFixed(1)}% | ${(s.stabilityRate * 100).toFixed(1)}% | ${s.inputTokens} | ${s.cachedTokens} (${(s.cacheHitRate * 100).toFixed(1)}%) | ${s.outputTokens} | ${s.avgTurnDurationMs}ms |`)
  }
  lines.push('')
  lines.push(`总计: 通过率=${(report.summary.turnPassRate * 100).toFixed(1)}% | 稳定率=${(report.summary.stabilityRate * 100).toFixed(1)}% | Input=${report.summary.inputTokens} | Cached=${report.summary.cachedTokens} (${(report.summary.cacheHitRate * 100).toFixed(1)}%) | Output=${report.summary.outputTokens} | 均耗时=${report.summary.avgTurnDurationMs}ms`)
  return lines.join('\n')
}
