import { createForegroundWorldbook } from '../domain/foreground-worldbook.js'
import { createPlayWorldBook } from '../domain/play-world-book.js'
import { completedCompactionEpoch } from '../domain/session-events.js'
import { scriptPromptScanText } from '../domain/tavern-script-prompts.js'
import { createWorldbookFiles } from '../domain/worldbook-files.js'
import { appendWorldbookSkillChanges, latestWorldbookSkillSnapshot, worldbookSkillSnapshot } from '../domain/worldbook-skill-changes.js'
import { installWorldbookSkillRead, nativeWorldbookReadAvailable } from '../domain/worldbook-skill-read.js'
import { resolveWorldbookSkillChat } from '../domain/worldbook-skill-scope.js'
import { createWorldbookStrategies } from '../domain/worldbook-strategies.js'
import { recentWorldbookLookupTurns } from '../domain/worldbook-title-hints.js'
import { extractTurnWorldbookReadEntries } from '../domain/worldbook-auto-injection.js'
import { projectVirtualWorldbookPrefix } from '../domain/worldbook-virtual-state.js'
import { extractWorldbookSkills } from '../domain/worldbook-skill-entries.js'
import { registerWorldbookFileTools } from '../tools/worldbook-files.js'
import { QUERY_LOREBOOK_TOOL } from '../domain/foreground-tools.js'

export function installWorldbookHost(ctx, {
  directory, worldBooks, readChat, readHeader = readChat, readChatCard, getAgent, flushSession, getBackground,
  projectCapabilities, templates, poolEntries, worldbookGates, onWorldbookGateError, cardBubbles, pluginScanTexts, readRegexScripts = () => [], resolveWorldbookBudget, logger = console
}) {
  const { playWorldBook, worldBookScanDepth, mvuUpdateRules } = createPlayWorldBook({
    worldBooks, readChatCard, poolEntries, worldbookGates, onWorldbookGateError, cardBubbles, readOnlyTemplateRuntime: templates.readOnlyRuntime,
    globalVariables: templates.globalVariables
  })
  const project = createForegroundWorldbook({
    async bound(_cardPath, card, chat, { purpose, userText }) {
      const book = await playWorldBook(chat, card)
      return purpose === 'generation' ? projectCapabilities(chat, book, { userText }) : book
    },
    runtime: templates.runtime,
    globalVariables: templates.globalVariables,
    templateSettings: templates.settings,
    async scanText(chat) {
      const extras = await pluginScanTexts({ gameId: chat.sessionId }).catch(() => [])
      return [scriptPromptScanText(chat), ...extras].filter(Boolean).join('\n')
    },
    readRegexScripts, resolveWorldbookBudget
  })
  ctx.effect(() => () => project.dispose())
  const strategies = createWorldbookStrategies({ nativeSkills: project })
  const bindingFor = (agent, read = readChat) => resolveWorldbookSkillChat(agent, { background: getBackground(), readChat: read })
  const files = createWorldbookFiles({
    directory,
    collection: {},
    report: ({ removed, kept, skipped }) => {
      if (removed.length || skipped.length) logger.info(`dsh-tavern: 世界书资料目录回收：删除 ${removed.length} 个，保留 ${kept} 个` + (skipped.length ? `，占用中留到下次 ${skipped.length} 个（${skipped.map(item => item.name + ' ' + item.code).join('；')}）` : ''))
    },
    warn: error => logger.warn('dsh-tavern: 世界书资料目录回收:', String(error?.message ?? error ?? '')),
    resourcesAvailable(scope) {
      const tools = ctx.get('tools')
      return Boolean(tools?.get(QUERY_LOREBOOK_TOOL, scope)) || nativeWorldbookReadAvailable(tools, scope)
    },
    async load(agent) {
      const binding = await bindingFor(agent)
      if (!binding) return null
      const { chat } = binding
      try {
        const card = await readChatCard(chat)
        const regexScripts = await Promise.resolve(readRegexScripts(chat)).catch(() => [])
        return { ...binding, card, worldBook: await playWorldBook(chat, card), regexScripts }
      } catch (error) {
        logger.warn('dsh-tavern: 本局世界书文件不可用:', String(error?.message ?? error ?? ''))
        return null
      }
    }
  })

  files.collectSoon()
  ctx.effect(() => () => files.stop())
  const tools = ctx.get('tools')
  if (tools !== undefined) registerWorldbookFileTools(tools, files)
  installWorldbookSkillRead(ctx, files, {
    async virtualOnly(agent) {
      // Background read stays limited to worldbook files even after its lease ends.
      return getBackground().owns(agent?.session?.id) || Boolean(await bindingFor(agent, readHeader))
    }
  })
  const persistedSnapshots = new WeakMap()
  ctx.on('session/event', (session, event) => {
    const snapshot = worldbookSkillSnapshot(event)
    if (snapshot) persistedSnapshots.set(session, snapshot)
  })
  // Observe source changes before each step. Tools also revalidate each access.
  ctx.on('agent/pre-step', async (payload, next) => {
    const { agent, signal } = payload
    await files.refresh(agent, { signal })
    const snapshot = files.changeSnapshot(agent)
    if (snapshot) {
      const session = agent.session
      if (!persistedSnapshots.has(session)) persistedSnapshots.set(session, latestWorldbookSkillSnapshot(session))
      const persisted = persistedSnapshots.get(session)
      if ((snapshot.entries.length || persisted) && appendWorldbookSkillChanges(payload, snapshot, persisted)) await flushSession(session)
    }
    return next()
  }, { prepend: true })

  async function projectForeground(input) {
    const agent = input.purpose === 'history-import' ? null : getAgent(input.chat.sessionId)
    const lookupTurns = recentWorldbookLookupTurns(agent?.session, input.chat.messages, { chat: input.chat })
    const recentLookupTurns = files.lookupTurnsFor(agent, lookupTurns)
    return strategies.project({ ...input, worldbookEpoch: completedCompactionEpoch(agent?.session),
      recentlyReadRefs: Object.keys(recentLookupTurns), recentLookupTurns })
  }

  function extractTurnReadEntries(session, turn) {
    const agent = session?.id ? getAgent(session.id) : null
    if (!agent) return []
    return extractTurnWorldbookReadEntries(session, turn, query => files.entryForLookup(agent, query), {
      epoch: completedCompactionEpoch(session)
    })
  }

  async function projectPrefix(chat, card, { foreground = false, ...options } = {}) {
    let book
    try {
      book = await playWorldBook(chat, card)
      if (foreground) book = await projectCapabilities(chat, book)
    } catch (error) {
      logger.warn('dsh-tavern: 动态世界书读取失败，已跳过:', String(error?.message ?? error ?? ''))
      return { context: '', refs: [], diagnostics: [{ kind: 'worldbook-template', code: 'worldbook-read-failed' }] }
    }
    if (!book?.view) return { context: '', refs: [], diagnostics: [] }
    const regexScripts = await Promise.resolve(readRegexScripts(chat)).catch(() => [])
    const charName = typeof card?.name === 'string' ? card.name : (chat?.cardName || '')
    return projectVirtualWorldbookPrefix(book, chat, { ...options, regexScripts, charName })
  }

  async function skillsFor(sessionId, state = null) {
    if (!sessionId && !state) return []
    const chat = state?.cardPath ? state : (sessionId ? await readChat(sessionId) : null)
    if (!chat) return []
    try {
      const card = await readChatCard(chat)
      const book = await playWorldBook(chat, card)
      if (!book?.view) return []
      const userName = chat?.macroState?.userName || '你'
      const charName = typeof card?.name === 'string' ? card.name : (chat?.cardName || '')
      return extractWorldbookSkills(book, { userName, charName })
    } catch (error) {
      logger.warn('dsh-tavern: 读取世界书内置 Skill 失败，已跳过:', String(error?.message ?? error ?? ''))
      return []
    }
  }

  return {
    read: playWorldBook, scanDepth: worldBookScanDepth, mvuRules: mvuUpdateRules,
    projectForeground, projectPrefix, extractTurnReadEntries, registerStrategy: strategies.register, files, skillsFor
  }
}
