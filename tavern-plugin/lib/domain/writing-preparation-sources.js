import { lastRoundVariableChanges, lastRoundVariableValues } from './foreground-variable-changes.js'
import { hasForegroundHiddenRules, isPathHiddenFromForeground } from './mvu-foreground-visibility.js'
import { canonicalTavernSkillName, tavernSkillBody } from './tavern-skills.js'
import { normalizeDisabledForegroundTools, USE_SKILL_TOOL } from './foreground-tools.js'
import { classifyWorldbookEntry } from './worldbook-entry-classification.js'
import { isCustomWorldbookEntry, isMvuCodeEntry, isMvuUpdateEntry } from './worldbook-recall.js'
import { writingMaterialText } from './writing-material-text.js'

const BROWSE_LIMIT = 6
const WORLDBOOK_LIMIT = 3
const VARIABLE_VALUE_LIMIT = 400
const VARIABLE_NAME_FIELDS = ['name', 'displayName', '姓名', '名字', '名称']
const PLOT_TITLE = /^\s*(?:\d+[a-z]?[_ .\t-]*)?\[mvu[_ -]plot\]/i

const normalize = value => String(value ?? '').toLocaleLowerCase()
const wordsOf = query => normalize(query).match(/[\p{L}\p{N}_-]+/gu) || []

const publicVariable = (name, parent) => !/^(?:\$|__|constructor$|prototype$|schemaVersion$)/.test(name)
  && !(name === 'meta' && parent && Object.hasOwn(parent, 'schemaVersion'))
const variableRecordNames = record => VARIABLE_NAME_FIELDS.flatMap(key =>
  record && Object.hasOwn(record, key) && typeof record[key] === 'string' ? [record[key]] : [])

function* variableFacts(names, value, aliases = [], title = names[0], field = names.at(-1), foregroundPolicy = null, rootStatData = null) {
  if (names.length && hasForegroundHiddenRules(foregroundPolicy) && isPathHiddenFromForeground(foregroundPolicy, names, rootStatData)) return
  if (Array.isArray(value) && value.length) {
    for (const [index, item] of value.entries()) {
      yield* variableFacts([...names, '第 ' + (index + 1) + ' 项'], item, aliases, title, field, foregroundPolicy, rootStatData)
    }
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    const recordNames = [...aliases, ...variableRecordNames(value)]
    for (const [key, item] of Object.entries(value)) {
      if (!publicVariable(key, value)) continue
      yield* variableFacts([...names, key], item, recordNames, title ?? key, key, foregroundPolicy, rootStatData)
    }
  } else {
    yield { names, field, value, aliases, title }
  }
}

function* changedVariableFacts(changes, snapshot, foregroundPolicy = null) {
  for (const { names, value } of changes) {
    if (hasForegroundHiddenRules(foregroundPolicy) && isPathHiddenFromForeground(foregroundPolicy, names, snapshot)) continue
    let parent = snapshot
    const aliases = []
    const visible = names.every(key => {
      if (!publicVariable(key, parent)) return false
      aliases.push(...variableRecordNames(parent))
      parent = parent?.[key]
      return true
    })
    if (visible) yield* variableFacts(names, value, aliases, '上轮变量变化', names.at(-1), foregroundPolicy, snapshot)
  }
}

function describeVariable({ names, value }) {
  const labels = names.map(writingMaterialText)
  if (!labels.length || !labels.every(Boolean)) return ''
  const label = labels.join('的')
  if (value === undefined) return label + '已移除。'
  if (value === null) return label + '暂无记录。'
  if (Array.isArray(value)) return label + '目前没有内容。'
  const text = typeof value === 'boolean' ? (value ? '是' : '否') : writingMaterialText(value).replace(/\s*\n\s*/g, ' ')
  if (text.length > VARIABLE_VALUE_LIMIT) return label + '为 ' + text.slice(0, VARIABLE_VALUE_LIMIT) + '…'
  return text ? label + '为 ' + text + (/[。！？.!?]$/.test(text) ? '' : '。') : ''
}

function matchingVariableFacts(facts, words) {
  let best = Math.min(words.length, 2)
  let matches = []
  for (const fact of facts) {
    const field = normalize(fact.field)
    const value = normalize(fact.value)
    // A path or character name can narrow a query, but should not expand a whole record.
    if (!words.some(word => field.includes(word) || value.includes(word))) continue
    const scope = [...fact.names.slice(0, -1), ...fact.aliases].map(normalize)
    const score = words.filter(word => field.includes(word) || value.includes(word) || scope.some(part => part.includes(word))).length
    if (score < best) continue
    if (score > best) {
      best = score
      matches = []
    }
    matches.push(fact)
  }
  const rows = new Map()
  const seen = new Set()
  for (const fact of matches) {
    const text = describeVariable(fact)
    if (!text || seen.has(text)) continue
    seen.add(text)
    const lines = rows.get(fact.title) || []
    lines.push(text)
    rows.set(fact.title, lines)
    if (seen.size === BROWSE_LIMIT) break
  }
  return [...rows].map(([title, lines]) => ({ title, text: lines.join('\n') }))
}

function variableScopeFieldHints(facts, words) {
  if (!words.length) return []
  const byScope = new Map()
  for (const fact of facts) {
    const scope = [...fact.names.slice(0, -1), ...fact.aliases]
    const matched = scope.find(part => {
      const normalized = normalize(part)
      return normalized && words.some(word => normalized.includes(word))
    })
    if (!matched) continue
    const field = writingMaterialText(fact.field)
    if (!field) continue
    const fields = byScope.get(matched) || new Set()
    if (fields.size < 8) fields.add(field)
    byScope.set(matched, fields)
    if (byScope.size >= 4) break
  }
  return [...byScope].map(([scope, fields]) => `${writingMaterialText(scope)}（${[...fields].join('、')}）`)
}

function variableScopeFallbackFacts(facts, words) {
  if (words.length < 2) return []
  const rows = new Map()
  const seen = new Set()
  for (const fact of facts) {
    // Only fall back on specific inner scopes (e.g. a character record), never top-level namespaces.
    const innerScope = [...fact.names.slice(1, -1), ...fact.aliases].map(normalize)
    if (!innerScope.length || !words.some(word => innerScope.some(part => part.includes(word)))) continue
    const text = describeVariable(fact)
    if (!text || seen.has(text)) continue
    seen.add(text)
    const lines = rows.get(fact.title) || []
    lines.push(text)
    rows.set(fact.title, lines)
    if (seen.size === 4) break
  }
  return [...rows].map(([title, lines]) => ({ title, text: lines.join('\n') }))
}

function ranked(rows, query, fields, limit = BROWSE_LIMIT) {
  const words = [...new Set(wordsOf(query))]
  if (!words.length) return rows.slice(0, limit)
  const scored = rows.map(row => {
    const [title, text] = fields(row).map(normalize)
    let matchedWords = 0
    let score = 0
    for (const word of words) {
      const inTitle = title.includes(word)
      const inText = text.includes(word)
      if (inTitle || inText) {
        matchedWords++
        score += (inTitle ? 4 : 0) + (inText ? 1 : 0)
      }
    }
    return { row, matchedWords, score }
  }).filter(item => item.score > 0)
  if (!scored.length) return []
  const maxMatched = scored.reduce((best, item) => Math.max(best, item.matchedWords), 0)
  return scored
    .filter(item => maxMatched <= 1 || item.matchedWords === maxMatched)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(item => item.row)
}

export function createWritingPreparationSources({ tavernSkills, playSkillsFor, chatForSession, worldbookForChat, historyRecall, mvuForegroundPolicyFor }) {
  return ({ gameId, frame, chat, signal }) => {
    let catalog, history, worldbook, policyPromise
    const readForegroundPolicy = current => policyPromise ??= typeof mvuForegroundPolicyFor === 'function'
      ? mvuForegroundPolicyFor(current || chat, gameId).catch(() => null)
      : Promise.resolve(null)
    const applicableSkills = () => catalog ??= Promise.resolve(playSkillsFor?.(gameId, chat)).then(rows => rows || [])
    const modelSkillTool = !normalizeDisabledForegroundTools(chat?.disabledForegroundTools).includes(USE_SKILL_TOOL)
    const modelSkills = async () => modelSkillTool ? (await applicableSkills()).filter(skill => skill.modelInvocable).slice(0, 100) : []
    async function readSkill({ name, reference }, permission, allowed) {
      const canonical = canonicalTavernSkillName(name)
      if (!allowed.some(skill => skill.name === canonical && skill[permission])) return null
      const skill = await tavernSkills.read(canonical)
      if (!skill?.agents.includes('foreground') || !skill[permission]) return null
      const resource = reference === undefined ? 'SKILL.md' : reference
      let text
      try {
        text = reference === undefined ? tavernSkillBody(skill.content) : await tavernSkills.readReference(skill.name, reference)
      } catch (error) {
        if (error?.code === 'ENOENT') throw new Error('Skill 参考文件不存在')
        throw error
      }
      return { name: skill.name, resource, text }
    }
    const readHistory = () => history ??= chatForSession(gameId).then(current => {
      if (!current) throw new Error('找不到本局写作上下文')
      const target = current.regenRecovery?.candidateFrame && current.regenRecovery
      const cutoff = target ? current.messages.findIndex(row => row?.role === 'assistant' &&
        (target.targetMessageUid ? row.messageUid === target.targetMessageUid : Number(row.turn) === Number(target.storyTurn))) : -1
      const rows = cutoff < 0 ? current.messages : current.messages.slice(0, cutoff)
      const settled = rows.findLastIndex(row => row?.role === 'assistant' && String(row.text ?? '').trim())
      return { ...current, messages: rows.slice(0, settled + 1) }
    })
    const context = frame.source?.regenerationMaterials
    const memoryScope = {}
    return {
      listSkills: async () => {
        signal.throwIfAborted()
        return (await modelSkills()).map(({ name, description }) => ({ name, description }))
      },
      explicitSkill: async name => readSkill({ name }, 'userInvocable', await applicableSkills()),
      skill: async args => {
        const result = await readSkill(args, 'modelInvocable', await modelSkills())
        if (!result) throw new Error('当前写作 Skill 不可用')
        return result
      },
      worldbook: async ({ query }) => {
        if (!wordsOf(query).length) throw new Error('世界书检索需要当前场景的关键词')
        worldbook ??= readHistory().then(worldbookForChat)
        const rendered = new Map((context?.worldbookEntries || []).map(row => [row.ref, row.text]))
        const rows = ((await worldbook)?.view?.entries || []).flatMap(entry => {
          if (entry.enabled === false || isMvuUpdateEntry(entry) || isMvuCodeEntry(entry) || isCustomWorldbookEntry(entry)) return []
          const classification = classifyWorldbookEntry(entry)
          const inPrefix = classification.kind === 'static-constant' && context?.worldbookPrefix?.includes(entry.content)
          const title = entry.title || entry.comment
          const repeatOnLookup = inPrefix && PLOT_TITLE.test(title)
          if (inPrefix && !repeatOnLookup) return []
          const text = repeatOnLookup ? entry.content : (rendered.get(entry.ref) ?? (classification.dynamic ? '' : entry.content))
          return text?.trim() ? [{
            id: entry.ref, title, keys: [...(entry.primaryKeys || entry.keys || []), ...(entry.secondaryKeys || [])], text,
            ...(repeatOnLookup ? { repeatOnLookup: true } : {})
          }] : []
        })
        return ranked(rows, query, row => [[row.title, ...row.keys].join(' '), row.text], WORLDBOOK_LIMIT).map(({ keys, ...row }) => row)
      },
      memory: async ({ query, turn }) => {
        const saved = await readHistory()
        const result = historyRecall.recall({ chat: saved, query: String(query ?? '').slice(0, 200), turn,
          limit: 4, radius: 0, scope: memoryScope, audience: 'background' })
        return [
          ...result.matches.map(row => ({ id: row.turn + ':excerpt', title: '第 ' + row.turn + ' 轮', text: row.excerpt })),
          ...result.rounds.map(row => ({ id: row.turn + ':full', title: '第 ' + row.turn + ' 轮', text: row.messages.map(message => message.text).join('\n') }))
        ]
      },
      settledChanges: async () => {
        if (chat && chat.mvu?.enabled !== true) return null
        const current = await readHistory()
        if (current.regenInProgress) return null
        const policy = await readForegroundPolicy(current)
        return lastRoundVariableChanges(current, policy)
      },
      variables: async ({ query }) => {
        const words = [...new Set(wordsOf(query))]
        if (!words.length) return []
        const state = context?.generationState
        const structured = state?.messageVariables?.stat_data || state?.variables?.stat_data || state?.variables
        const current = await readHistory()
        const policy = await readForegroundPolicy(current)
        const changes = current.regenInProgress ? [] : lastRoundVariableValues(current, policy)
        return matchingVariableFacts([
          ...changedVariableFacts(changes, structured, policy),
          ...variableFacts([], structured || {}, [], undefined, undefined, policy, structured)
        ], words)
      },
      variableFieldHints: async ({ query }) => {
        const words = [...new Set(wordsOf(query))]
        if (!words.length) return []
        const state = context?.generationState
        const structured = state?.messageVariables?.stat_data || state?.variables?.stat_data || state?.variables
        if (!structured || typeof structured !== 'object') return []
        const policy = await readForegroundPolicy(chat)
        return variableScopeFieldHints([...variableFacts([], structured, [], undefined, undefined, policy, structured)], words)
      },
      variableScopeFallback: async ({ query }) => {
        const words = [...new Set(wordsOf(query))]
        if (words.length < 2) return []
        const state = context?.generationState
        const structured = state?.messageVariables?.stat_data || state?.variables?.stat_data || state?.variables
        if (!structured || typeof structured !== 'object') return []
        const policy = await readForegroundPolicy(chat)
        return variableScopeFallbackFacts([...variableFacts([], structured, [], undefined, undefined, policy, structured)], words)
      }
    }
  }
}
