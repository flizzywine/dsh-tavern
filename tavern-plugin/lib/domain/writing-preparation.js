import { untilAborted } from './plugin-callback.js'
import { writingMaterialText } from './writing-material-text.js'
import { stripWritingSystemReminders } from './writing-system-reminders.js'
import { pureWritingInjection, WRITING_SKILL_TOOL } from './pure-writing-request.js'
import { MAX_PLUGIN_TASK_TOOL_RESULT } from './plugin-task-execution.js'
import receipts from './writing-material-receipts.cjs'

const SOURCE_LIMITS = {
  worldbook: { read: 2800, label: '世界书' },
  memory: { read: 1600, label: '剧情记忆' },
  variables: { read: 5000, label: '当前变量' }
}

const TIMEOUT_MS = 120000
const NO_MATERIAL = '没有查到资料。'
const NO_VARIABLE_MATERIAL = '没有查到资料。当前变量中不存在匹配字段，请勿换词重复猜测。'
const ALREADY_IN_CONTEXT = '命中的世界书条目已在上下文中，可以直接沿用。'
const VARIABLES_ALREADY_READ = '命中的变量已在本轮查询结果中。'
const VARIABLE_QUERY_HEADER = '【变量查询结果】\n'
const VARIABLE_FACTS_HEADER = '【当前状态】\n'
const VARIABLE_IDENTIFIER = /\b(?:[\dA-Fa-f]{8}(?:-[\dA-Fa-f]{4}){3}-[\dA-Fa-f]{12}|[a-z][a-z\d]+(?:_[a-z\d]+)+|[a-z][a-z\d]+[A-Z][A-Za-z\d]*)\b/
const SETTLED_CHANGES_INSTRUCTIONS = '以下是宿主已经保存的上轮结果，可以直接作为事实依据。用 submit_variable_facts 交接其中会影响正文的变化，保留最新数值和单位，用对局语言合并成短句。'
const REPLY_CHANGES_INSTRUCTIONS = '以下是已保存的上轮结果，可以直接作为事实依据。在最终回复的 facts 中保留会影响正文的变化、最新数值和单位，用对局语言合并成短句。'
const NO_SETTLED_CHANGES_HINT = '上轮无变量变化；除非本轮剧情明确需要核对新数值或新状态，否则无需调用 read_variable_summary。'
const SKILL_HANDOFF_HINT = '如果玩家要求使用某个可用写作 Skill，或本轮正文明确适用，可以替正文 Agent 调用 load_writing_skill。宿主会交接工具实际读到的正文和参考文件，无需复述。玩家已显式加载的入口由宿主直接交接。'
const { tavernIsWritingInjection, tavernWritingReceiptSections, tavernFormatPlotWorldbookReceipt } = receipts

function worldbookInContext(messages) {
  const seen = new Set()
  for (const message of messages || []) {
    if (!tavernIsWritingInjection(message)) continue
    for (const block of message.content || []) {
      if (block?.type !== 'text' || typeof block.text !== 'string') continue
      for (const section of tavernWritingReceiptSections(block.text)) {
        if (section.kind === '世界书') seen.add(tavernFormatPlotWorldbookReceipt(section.text).trimEnd())
      }
    }
  }
  return seen
}

function hasHistoricalVariableFacts(messages) {
  for (const message of messages || []) {
    if (!tavernIsWritingInjection(message)) continue
    for (const block of message.content || []) {
      if (block?.type !== 'text' || typeof block.text !== 'string') continue
      if (tavernWritingReceiptSections(block.text).some(section => section.kind === '当前状态')) return true
    }
  }
  return false
}

export function createWritingPreparation({ allowed, runAgent, readSources, defaultEnabled }) {
  const entries = new Map()

  function register(owner, { prepare, settingsForGame } = {}) {
    if (typeof prepare !== 'function') throw new TypeError('writingPreparation 需要 prepare 函数')
    if (settingsForGame !== undefined && typeof settingsForGame !== 'function') throw new TypeError('settingsForGame 必须是函数')
    if (entries.has(owner)) throw new Error('插件已注册白手套 Agent')
    const entry = { owner, prepare, settingsForGame, lifetime: new AbortController() }
    entries.set(owner, entry)
    return () => {
      if (entries.get(owner) !== entry) return
      entries.delete(owner)
      entry.lifetime.abort(new Error('白手套 Agent 插件已停用'))
    }
  }

  async function forGame(gameId) {
    if (!entries.size) return null
    let fallbackEnabled
    const applicable = []
    for (const entry of entries.values()) {
      if (!await allowed(entry.owner, gameId)) continue
      const settings = await entry.settingsForGame?.(gameId)
      const enabled = typeof settings?.enabled === 'boolean'
        ? settings.enabled
        : (fallbackEnabled ??= typeof defaultEnabled === 'function'
          ? await defaultEnabled(gameId) === true
          : defaultEnabled !== false)
      if (enabled && !entry.lifetime.signal.aborted) {
        applicable.push({ ...entry, selection: settings?.selection, keepSubmitStory: settings?.keepSubmitStory === true })
      }
    }
    if (applicable.length > 1) throw new Error('本局有多个白手套 Agent 插件，请只启用一个')
    return applicable[0] ?? null
  }

  async function prepare(entry, { gameId, frame, chat, context, skillInvocations = [], foregroundSelection, signal }) {
    const done = new AbortController()
    const requestSignal = AbortSignal.any([done.signal, entry.lifetime.signal, AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])])
    const toolResults = []
    const automatic = pureWritingInjection(frame, frame.source?.worldBook?.automaticContext)
    const currentWorldbook = worldbookInContext(automatic ? [automatic] : [])
    const historicalWorldbook = worldbookInContext(context.messages)
    const hasHistoricalVariables = hasHistoricalVariableFacts(context.messages)
    const worldbookSeen = new Set([...historicalWorldbook, ...currentWorldbook])
    const compactHandoffs = new Map()
    const variablesSeen = new Set()
    const titleHints = stripWritingSystemReminders(frame.context?.worldbookTitleHints || '')
    const queryContext = {
      ...context,
      ...(automatic ? { automaticWorldbook: { ...automatic, id: frame.frameId + ':auto-worldbook' } } : {}),
      ...(titleHints.trim() ? { worldbookTitleHints: {
        id: frame.frameId + ':worldbook-title-hints',
        role: 'user',
        content: [{ type: 'text', text: titleHints }],
        source: { kind: 'plugin:dsh-tavern-pure-writer', form: 'worldbook-title-hints' }
      } } : {})
    }
    let submitted
    let variableEvidence = false
    const skills = new Map()
    let pendingReads = 0
    let completedReads = 0
    let variableFacts = ''
    const sourceReaders = readSources({ gameId, frame, chat, signal: requestSignal })
    const listSkills = async () => {
      requestSignal.throwIfAborted()
      return await sourceReaders.listSkills?.() ?? []
    }

    function rememberSkill(resource) {
      requestSignal.throwIfAborted()
      if (!resource?.text.trim()) return NO_MATERIAL
      const { name, resource: path, text: body } = resource
      const key = name + '/' + path
      if (!skills.has(key)) {
        const text = ('【写作 Skill · ' + key + '】\n' + body).slice(0, MAX_PLUGIN_TASK_TOOL_RESULT)
        skills.set(key, { name, path, text })
      }
      return skills.get(key).text
    }

    async function readSkill(args) {
      requestSignal.throwIfAborted()
      if (submitted) throw new Error('本轮已提交 inject')
      pendingReads++
      try { return rememberSkill(await sourceReaders.skill(args ?? {})) }
      finally { pendingReads-- }
    }

    async function read(kind, args) {
      requestSignal.throwIfAborted()
      if (submitted) throw new Error('本轮已提交 inject')
      pendingReads++
      try {
        const limits = SOURCE_LIMITS[kind]
        const rows = await sourceReaders[kind](args ?? {})
        requestSignal.throwIfAborted()
        const variables = kind === 'variables'
        const material = rows.slice(0, 8).flatMap(row => {
          let text = writingMaterialText(row.text).slice(0, limits.read)
          if (variables) {
            text = text.split('\n').filter(line => {
              if (!line || variablesSeen.has(line)) return false
              variablesSeen.add(line)
              return true
            }).join('\n')
          }
          const title = writingMaterialText(row.title).slice(0, 120)
          return text ? [{ title, text: '【' + limits.label + (title ? ' · ' + title : '') + '】\n' + text, repeatOnLookup: row.repeatOnLookup }] : []
        })
        if (!material.length) {
          if (!variables) return NO_MATERIAL
          if (rows.length) return VARIABLES_ALREADY_READ
          const fallback = await sourceReaders.variableScopeFallback?.(args ?? {})
          if (fallback?.length) {
            const fallbackText = fallback.map(row => {
              const lines = writingMaterialText(row.text).slice(0, limits.read).split('\n').filter(line => {
                if (!line || variablesSeen.has(line)) return false
                variablesSeen.add(line)
                return true
              }).join('\n')
              const title = writingMaterialText(row.title).slice(0, 120)
              return lines ? '【' + limits.label + (title ? ' · ' + title : '') + '】\n' + lines : ''
            }).filter(Boolean).join('\n\n')
            if (fallbackText) {
              variableEvidence = true
              return VARIABLE_QUERY_HEADER + '未找到精确字段，以下为该对象当前已有变量（不要再猜测其他字段）：\n' + fallbackText
            }
          }
          const hints = await sourceReaders.variableFieldHints?.(args ?? {})
          if (hints?.length) {
            return VARIABLE_QUERY_HEADER + '没有查到匹配变量。相关可用字段：' + hints.join('；') + '。不要猜测不存在的字段。'
          }
          return NO_VARIABLE_MATERIAL
        }
        if (kind !== 'worldbook') {
          const text = material.map(row => row.text).join('\n\n')
          if (!variables) {
            // Keep full memory receipts for foreground handoff; return compact receipt to white-glove.
            if (context.preparation) {
              const titles = material.map(row => row.title || '记忆').join('、')
              const compact = `已检索并准备交接给前台（${titles}，共 ${material.length} 条，程序将自动交接）。`
              compactHandoffs.set(compact, text)
              return compact
            }
            return text
          }
          variableEvidence = true
          return VARIABLE_QUERY_HEADER + text
        }
        const found = material.flatMap(({ title, text, repeatOnLookup }) => {
          const entry = tavernFormatPlotWorldbookReceipt(text)
          if (repeatOnLookup) return [{ title, entry }]
          const key = entry.trimEnd()
          if (worldbookSeen.has(key)) return []
          worldbookSeen.add(key)
          return [{ title, entry }]
        })
        if (!found.length) return ALREADY_IN_CONTEXT
        const fullText = found.map(row => row.entry).join('\n\n')
        if (context.preparation) {
          const titles = found.map(row => row.title || '条目').join('、')
          const compact = `已查到并准备交接给前台的世界书：${titles}（共 ${found.length} 条，正文由程序自动交接，无需复述或重查）。`
          compactHandoffs.set(compact, fullText)
          return compact
        }
        return fullText
      } finally {
        pendingReads--
        completedReads++
      }
    }

    function collectToolText() {
      return untilAborted(Promise.all(toolResults), requestSignal).then(results => {
        const material = results.filter(result => result.ok && result.text !== NO_MATERIAL && result.text !== NO_VARIABLE_MATERIAL
          && result.text !== ALREADY_IN_CONTEXT && result.text !== VARIABLES_ALREADY_READ && !result.text.startsWith(VARIABLE_QUERY_HEADER))
          .map(result => compactHandoffs.get(result.text) ?? result.text).filter(Boolean)
        if (variableFacts) material.push(variableFacts)
        return material.join('\n\n')
      })
    }

    function submitVariableFacts({ facts } = {}) {
      requestSignal.throwIfAborted()
      if (submitted || variableFacts) throw new Error('本轮已交接资料')
      if (!variableEvidence) throw new Error('请先查询本轮相关的变量')
      if (!Array.isArray(facts) || !facts.length || facts.length > 4
        || facts.some(fact => typeof fact !== 'string' || fact.length > 200 || VARIABLE_IDENTIFIER.test(fact) || /[`\n\r]/.test(fact))) {
        throw new Error('请提交一至四条简短的剧情事实，使用角色名和对局语言')
      }
      const sentences = [...new Set(facts.map(writingMaterialText))]
      if (sentences.some(sentence => !sentence)) throw new Error('剧情事实需要包含自然语言')
      variableFacts = VARIABLE_FACTS_HEADER + sentences.join('\n')
      return { accepted: true }
    }

    function inject(args = {}) {
      requestSignal.throwIfAborted()
      if (submitted) throw new Error('本轮已提交 inject')
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) throw new Error('inject 不接收参数')
      submitted = collectToolText()
      return submitted.then(() => ({ accepted: true }))
    }

    try {
      requestSignal.throwIfAborted()
      for (const name of new Set(skillInvocations)) rememberSkill(await sourceReaders.explicitSkill?.(name))
      const invokedSkills = [...skills.values()]
      await untilAborted(Promise.resolve().then(() => entry.prepare({
        gameId, turn: frame.turn, signal: requestSignal,
        listSkills,
        readSkill,
        findWorldbook: args => read('worldbook', args),
        recallMemory: args => read('memory', args),
        readVariables: args => read('variables', args),
        submitVariableFacts,
        inject,
        runAgent: async task => {
          requestSignal.throwIfAborted()
          const selection = task.selection ?? entry.selection ?? foregroundSelection
          const fromReply = task.variableFactsFromReply === true
          const changes = typeof task.prompt === 'string' && task.prompt.trim() && Array.isArray(task.tools)
            && (fromReply || task.tools.some(tool => tool?.name === 'submit_variable_facts'))
            ? await sourceReaders.settledChanges?.() : null
          requestSignal.throwIfAborted()
          if (changes) variableEvidence = true
          const skipUnchangedVariables = Boolean(fromReply && context.preparation && chat?.mvu?.enabled === true && !changes && hasHistoricalVariables)
          let tools = skipUnchangedVariables
            ? (task.tools || []).filter(tool => tool?.name !== 'read_variable_summary')
            : task.tools
          const offersSkill = tools?.some(tool => tool?.name === WRITING_SKILL_TOOL) === true
          const canLoadSkill = offersSkill && (await listSkills()).length > 0
          if (offersSkill && !canLoadSkill) tools = tools.filter(tool => tool?.name !== WRITING_SKILL_TOOL)
          const instructions = fromReply ? REPLY_CHANGES_INSTRUCTIONS : SETTLED_CHANGES_INSTRUCTIONS
          let prompt = task.prompt
          if (changes) prompt += '\n\n' + instructions + '\n' + changes
          else if (skipUnchangedVariables && typeof prompt === 'string') prompt += '\n\n' + NO_SETTLED_CHANGES_HINT
          if (canLoadSkill && typeof prompt === 'string') prompt += '\n\n' + SKILL_HANDOFF_HINT
          let finalReply = ''
          const agentContext = { ...queryContext, invokedSkills, ...(fromReply ? { receiveVariableReply: text => { finalReply = text } } : {}) }
          const originalStop = typeof task.stopToolsWhen === 'function' ? task.stopToolsWhen : null
          const stopToolsWhen = fromReply && context.preparation
            ? () => Boolean(originalStop?.()) || (completedReads > 0 && pendingReads === 0 && !variableEvidence && !skills.size)
            : originalStop
          const result = await runAgent(entry.owner, { ...task, tools, prompt, ...(stopToolsWhen ? { stopToolsWhen } : {}), gameId, selection, signal: requestSignal }, agentContext, (name, result) => {
            // Keep call order for concurrent tools and reuse the exact model-facing receipt.
            if (!submitted && name !== 'inject' && name !== WRITING_SKILL_TOOL && name !== 'submit_variable_facts') toolResults.push(result)
          })
          requestSignal.throwIfAborted()
          if (finalReply && variableEvidence && !submitted && !variableFacts) {
            try {
              const value = JSON.parse(finalReply)
              if (value?.facts?.length) submitVariableFacts(value)
            } catch { /* The final reply is optional; keep the verified lookup receipts. */ }
          }
          return result
        }
      })), requestSignal)
      requestSignal.throwIfAborted()
      return { material: await (submitted ?? collectToolText()), skills: [...skills.values()] }
    } finally {
      done.abort()
    }
  }

  const has = owner => entries.has(owner)
  const hasAny = () => entries.size > 0

  return { register, forGame, prepare, has, hasAny }
}
