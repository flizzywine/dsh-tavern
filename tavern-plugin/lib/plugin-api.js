import { numberParagraphs } from './domain/stage-paragraphs.js'
import { createForegroundPluginResults } from './domain/foreground-plugin-results.js'
import { createHostBehaviorPolicies } from './domain/plugin-host-behavior.js'
import { createPluginCompactionPolicies } from './domain/plugin-compaction-policy.js'
import { createPluginHistoryPolicies } from './domain/plugin-history-policy.js'
import { MAX_PLUGIN_DATA } from './domain/plugin-data-store.js'
import { createHash } from 'node:crypto'
import { createPluginGameModes } from './domain/plugin-game-mode.js'
import { createGameModeAgents } from './domain/game-mode-agents.js'
import { createPluginTaskExecution, openPluginStoryRead, staleStoryVersion } from './domain/plugin-task-execution.js'
import { createBodyGenerationProviders, STCONTEXT_BODY_PROVIDER, stcontextDefaultMode } from './domain/body-generation-providers.js'
import { pluginMember, pluginMemberId, registerPluginMember } from './domain/background-members.js'
import { CUSTOM_EVENT, STORY_EVENTS } from './domain/story-events.js'
import { bounded, untilAborted } from './domain/plugin-callback.js'
import { createPluginImageCatalog } from './domain/plugin-image-catalog.js'
import { packPictureCopy } from './domain/image-character-appearance.js'
import path from 'node:path'
import { publicPluginMedia, pluginMediaSession } from './domain/plugin-media.js'
import { normalizeGameSettings, coerceSetting, settingValues, settingOverrides } from './domain/plugin-game-settings.js'
import { TAVERN_PLUGIN_API_VERSION } from './domain/plugin-manifest.js'
import { createWritingPreparation } from './domain/writing-preparation.js'
import { assertToolParameterKeys } from './domain/tool-schema-keys.js'
import { resolveMvuClassification, validateMvuClassification } from './domain/mvu-classification.js'
import { buildMvuDependencyGraph, compileMvuDerivedGraph, mergeDerivedAutoClassification } from './domain/mvu-derived-graph.js'
import { validateForegroundHidden, validateForegroundVisible } from './domain/mvu-foreground-visibility.js'
import { matchMvuVisibilityRule } from './domain/mvu-visibility.js'
import { pointerSegments } from './domain/mvu-write-gate.js'
import { matchWorldbookEntrySelector, normalizeWorldbookEntryPatch } from './domain/worldbook-gate.js'

import { VOICE_TEXT_INSTRUCTIONS } from './domain/dialogue-bubbles.js'

// The public `tavern` service for third-party DSH plugins (docs/plugin-api.md).
// Only additive changes are allowed here; internals are reached through `deps`, never exposed.
export { TAVERN_PLUGIN_API_VERSION }

const JAPANESE_STAGE_VOICE_INSTRUCTIONS = [
  VOICE_TEXT_INSTRUCTIONS,
  '- For Japanese voiceText, identify the original character by their full name in the cast. First silently confirm how the full name is pronounced in the original work. For a given name or nickname, write only that form in kana, keeping any honorific. Do not guess the reading of an isolated kanji.',
  '- Write natural spoken Japanese: choose forms of address (さん, くん, せんぱい, せんせい, etc.) to suit the character and relationship, not by reading Chinese titles like 同学 as kanji.',
].join('\n')

// The reading dictionary's own readings for names a voiced line may say; a model writing kana copies them instead of guessing.
const nameReadingInstruction = rows => '- Names as the reading dictionary reads them: ' + rows.map(row => row.form + ' = ' + row.reading).join('; ') +
  '. In voice text, write these names with exactly these readings; a given name or nickname takes its own part of the reading, keeping any honorific.'

const TRACKER = Symbol.for('cordis.tracker')
const SECTION_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/
const DSH_TOOL_NAME = /^[A-Za-z0-9_.:-]{1,120}$/
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const HANDLER_NAME = /^[a-z0-9][a-z0-9._:/-]{0,95}$/
const POOL_ENTRY_ID = /^[A-Za-z0-9._-]{1,64}$/
const CARD_EXTENSION = /^\.[a-z0-9][a-z0-9._-]{0,19}$/
const OWN_EVENT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const NATIVE_CARD_EXTENSIONS = new Set(['.png', '.json', '.charx', '.dshcard'])
const PLUGIN_STORY_EVENTS = STORY_EVENTS
const TOOL_MODES = ['play', 'card', 'story', 'script']
const TASK_PHASES = Object.freeze({ before: '结算前', parallel: '与结算同时', after: '结算后' })
const TIMELINE_KINDS = new Set(['rollback', 'undo-rollback', 'regenerate', 'edit', 'fork'])
const MAX_SECTION_TEXT = 8000, MAX_HANDLER_ARGS = 256 * 1024, MAX_HANDLER_RESULT = 4 * 1024 * 1024
const MAX_TOOL_RESULT = 20000, MAX_TOOL_CALLS_PER_SETTLEMENT = 8, MAX_WORLDBOOK_ENTRIES = 20, MAX_WORLDBOOK_ENTRY = 4000
const MAX_POOL_ENTRIES = 200, MAX_CAST_SOURCE_CHARACTERS = 50, POOL_TIMEOUT_MS = 5000, PLUGIN_TIMEOUT_MS = 30000
const REPLACEMENT_TIMEOUT_MS = 120000, MAX_MEMBER_SYSTEM = 20000, DAMPER_QUESTION_TIMEOUT_MS = 1500
const MAX_DAMPER_QUESTIONS_PER_PLUGIN = 6, MAX_DAMPER_QUESTIONS_TOTAL = 10, MAX_VARIABLES = 1024 * 1024
const MAX_EDIT_TEXT = 200000, MAX_GUIDANCE = 20000, MAX_HISTORY_TURNS = 50, MAX_TASK_TITLE = 40
const MAX_TURN_DATA_PAGE = 50
const MAX_TASK_DESCRIPTION = 500, MAX_CARD_OPERATIONS = 200, MAX_CARD_VALUE = 2 * 1024 * 1024
const MAX_PUBLISHED_STATE = 256 * 1024, MAX_PUBLISHED_ENTRIES = 2000, MAX_GALLERY_ITEMS = 2000
const MAX_GALLERY_IMAGE_BYTES = 32 * 1024 * 1024, MAX_PACK_FILES = 5000, MAX_EVENT_DATA = 8192
const MAX_OUTPUT = 65536, MAX_OWN_EVENTS = 60

const DECISION_CODE_MAP = {
  DAMPER_NO_KEY: 'TAVERN_PLUGIN_DECISION_NOT_CONFIGURED',
  DAMPER_INVALID_CONFIG: 'TAVERN_PLUGIN_DECISION_INVALID_CONFIG',
  DAMPER_UNSUPPORTED_QUESTION_TYPE: 'TAVERN_PLUGIN_DECISION_UNSUPPORTED_QUESTION_TYPE',
  DAMPER_SAFETY_BLOCKED: 'TAVERN_PLUGIN_DECISION_SAFETY_BLOCKED',
  DAMPER_AUTH_ERROR: 'TAVERN_PLUGIN_DECISION_AUTH_ERROR',
  DAMPER_RATE_LIMIT: 'TAVERN_PLUGIN_DECISION_RATE_LIMIT',
  DAMPER_TIMEOUT: 'TAVERN_PLUGIN_DECISION_TIMEOUT',
  DAMPER_ABORTED: 'TAVERN_PLUGIN_DECISION_ABORTED',
  DAMPER_INVALID_RESPONSE: 'TAVERN_PLUGIN_DECISION_INVALID_RESPONSE',
  DAMPER_INVALID_INPUT: 'TAVERN_PLUGIN_DECISION_INVALID_INPUT'
}

const fail = (message, code) => Object.assign(new Error(message), { code })
const isPlainObj = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const byOwnerName = (a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name)
const outputOwner = (plugin, name) => 'output:' + plugin + ':' + name
const taskKey = (owner, name) => owner + ':' + name
const formatModel = selection => selection?.provider && selection?.model
  ? { provider: String(selection.provider), model: String(selection.model), ...(selection.reasoningEffort ? { reasoningEffort: String(selection.reasoningEffort) } : {}) }
  : null

function callerOf(service) {
  const ctx = service?.ctx
  const fiber = ctx && (ctx[Symbol.for('cordis.shadow')] ? Object.getPrototypeOf(ctx) : ctx).fiber
  const name = String(fiber?.name || '').trim()
  if (!name || name === 'root') throw new Error('请在插件里通过 ctx.inject 取得 tavern 服务，并以 tavern.方法名() 的形式调用')
  return { fiber, name }
}

function heardOf(event, gameId, payload) {
  const heard = { event, gameId }
  if (Number.isSafeInteger(payload?.turn)) heard.turn = payload.turn
  for (const key of ['kind', 'task', 'plugin', 'member', 'status', 'from']) if (typeof payload?.[key] === 'string' && payload[key]) heard[key] = payload[key]
  if (payload?.data !== undefined) heard.data = structuredClone(payload.data)
  return heard
}

const owned = (service, register, label) => typeof service?.ctx?.effect === 'function' ? service.ctx.effect(register, label) : register()

function positiveTurn(value) {
  const turn = Number(value)
  if (!Number.isSafeInteger(turn) || turn < 1) throw new Error('turn 必须是正整数')
  return turn
}

function playerNameOf(value) {
  if (typeof value !== 'string' || value.length > 80) throw new TypeError('playerName 必须是不超过 80 字的字符串')
  return value.trim() || '你'
}

const textOrFunction = text => { if (typeof text !== 'string' && typeof text !== 'function') throw new TypeError('text 必须是字符串或函数') }
const sectionName = name => { if (typeof name !== 'string' || !SECTION_NAME.test(name)) throw new Error('name 只能用小写字母、数字、点、下划线和连字符') }
const contextTarget = target => { if (!['story', 'call'].includes(target)) throw new TypeError("target must be 'story' or 'call'"); return target }
const cardIdOf = card => { if (typeof card !== 'string' || !card.trim()) throw new TypeError('需要人物卡 id（listCards 返回的 id）'); return card.trim() }
const gameIdOf = value => { if (typeof value !== 'string' || value.trim() === '') throw new Error('gameId 必须是非空字符串'); return value }

function taskTitle(title, name) {
  if (title === undefined) return name
  if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TASK_TITLE) throw new Error('title 必须是 1–' + MAX_TASK_TITLE + ' 字')
  return title.trim()
}

const galleryItemId = (owner, id) => 'gallery:' + Buffer.from(JSON.stringify([owner, id]), 'utf8').toString('base64url')

function parseGalleryItemId(value) {
  const match = /^gallery:([A-Za-z0-9_-]+)$/.exec(String(value || ''))
  if (!match) return null
  try {
    const parsed = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'))
    return Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string'
      ? { owner: parsed[0], id: parsed[1] } : null
  } catch { return null }
}

function galleryImageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif'
  return ''
}

function boundedWithSignal(promise, label, signal, ms = PLUGIN_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let timer
    const finish = (cb, value) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); cb(value) }
    const abort = () => finish(reject, signal.reason || new Error(label + ' 已取消'))
    if (signal?.aborted) return abort()
    timer = setTimeout(() => finish(reject, new Error(label + ' 超过 ' + ms / 1000 + ' 秒未返回')), ms)
    signal?.addEventListener('abort', abort, { once: true })
    Promise.resolve(promise).then(v => finish(resolve, v), e => finish(reject, e))
  })
}

function linkedRecordChange({ packId, figureId, release, identity } = {}) {
  if (typeof packId !== 'string' || !packId || typeof figureId !== 'string' || !figureId) throw new TypeError('packId、figureId 必须是素材库人物的 ID')
  if (release !== undefined && typeof release !== 'boolean') throw new TypeError('release 必须是布尔值')
  if (identity !== undefined && (!identity || typeof identity.name !== 'string' || typeof identity.match !== 'string'
    || !Array.isArray(identity.outfits) || identity.outfits.some(name => typeof name !== 'string'))) throw new TypeError('人物资料格式无效')
  return { packId, figureId, ...(release ? { release: true } : {}), ...(identity ? { identity } : {}) }
}

export function createTavernPluginApi(deps) {
  const workbenchTaskEntries = new Map(), guideSources = new Map(), cardImporters = new Map()
  const cardImportTransforms = new Map()
  const gameSettingDefs = new Map(), speechProviders = new Map(), imageProviders = new Map()
  const playerActions = new Map()
  const pricingProviders = new Map(), mvuSettlementProviders = new Map(), mvuControllers = new Map()
  const galleryProviders = new Map()
  const damperQuestionProviders = new Map(), loaderOrigins = new Map()
  const settledHandlers = new Set(), removedHandlers = new Set(), mediaRemovedHandlers = new Set()
  const pictureObservers = new Set(), timelineHandlers = new Set(), castHandlers = new Set()
  const cardHandlers = new Set(), settingHandlers = new Set()
  const sections = new Map(), turnSections = new Map(), settlementSections = new Map(), settlementTools = new Map()
  const worldbookSources = new Map(), worldbookPools = new Map(), worldbookScanSections = new Map(), worldbookGates = new Map(), castSources = new Map()
  let worldbookGateSeq = 0
  const handlers = new Map(), candidateSections = new Map(), compactionSections = new Map()
  const replacements = { settlement: new Map() }
  const settlementTasks = new Map(), ownEvents = new Map(), manualTasks = new Map()
  const jobs = new Map(), toolScopes = new Map(), toolSkillGates = new Map(), toolNetworks = new Map(), dynamicTools = new Map()
  let disposeInvokeTool = null
  const reservedToolNames = new Set(deps.reservedToolNames || []), notified = new Set(), pendingToolInlineCards = new Map()
  const publishedStates = new Map(), turnStateRuns = new Map(), poolReports = new Map()
  const log = deps.logger || console
  const foregroundPluginResults = deps.readForegroundToolScope && createForegroundPluginResults({
    async readScope(gameId, owner) {
      if (!await allowedInGame(owner, gameId)) return null
      return deps.readForegroundToolScope(gameId)
    },
    report: (owner, error) => log.warn?.('dsh-tavern: 插件工具结算结果无效', owner, error.message),
  })
  let imageGateProvider = null, readDeclarations, readEpoch = 0

  function ownerOf(service) {
    const { fiber, name } = callerOf(service)
    const origin = deps.loaderOrigin?.(fiber)
    if (origin) {
      const seen = loaderOrigins.get(name)
      loaderOrigins.set(name, seen && seen !== origin ? 'conflict' : origin)
    }
    return name
  }

  const capabilities = Object.freeze({
    settlementTasksOnReply: 1, settlementToolRequired: 1, turnParagraphs: 1, gameMode: 1, gameModeAgentConversation: 1, gameModeHandoff: 1, hostBehavior: 1, controlInput: 1,
    workbenchTask: 1, workbenchModeTab: 1, mvuSettlementProvider: 1, mvuController: 1, playerAction: 1, worldbookStrategy: 1, compactionPolicy: 1, historyPolicy: 1,
    worldbookStaticSelection: 1, worldbookStrategyControl: 1, worldbookStrategyMaxEntries: 1, worldbookGate: 1, dynamicTools: 1, galleryProvider: 1, pricingProvider: 1,
    imageModels: 1, imageLibrary: 1, bodyGeneration: 1, bodyGenerationEnabledForGame: 1, bodyProjection: 1, stContractService: 1, guideSource: 1,
    ...(deps.scriptLibrary ? { scriptLibrary: 1, scriptLibraryRead: 1 } : {}),
    ...(deps.toolInstructions ? { toolInstructions: 1 } : {}),
    ...(foregroundPluginResults ? { toolSettlementResults: 1 } : {}),
    ...(deps.recallTaskHistory ? { taskHistoryRecall: 1 } : {}),
    ...(deps.readPublishedHistory && deps.readStoryRevision ? { taskPublishedHistoryRecall: 1 } : {}),
    ...(deps.currentTarget && deps.currentTargets && deps.readStoryRevision ? { turnDataPage: 1 } : {}),
    ...(deps.readStorySummaries && deps.readStoryRevision ? { storySummaries: 1 } : {}),
    ...(deps.writingSources ? { writingPreparation: 8 } : {}),
    ...(deps.readTavernSettings && deps.updateTavernSettings ? { bodyGenerationDefaults: 1 } : {}),
    ...(deps.generationPresets ? { generationPresets: 1 } : {}),
    ...(deps.regenerateLatest ? { regenerateTurn: 1 } : {}),
    ...(deps.generateCandidates ? { generateCandidates: 1 } : {}),
    ...(deps.decisionJudge ? { decisionJudge: 1 } : {}),
    ...(deps.damperSettings ? { damperSettings: 1 } : {}),
    ...(typeof deps.damperSettings?.read === 'function' && typeof deps.damperSettings.updateGameConfig === 'function' ? { damperGameConfig: 1 } : {}),
    ...(deps.readCharacterDesign && deps.saveCharacterDesign && deps.removeCharacterDesign ? { characterDesignTools: 1 } : {}),
    ...(deps.narrativeDamper ? { narrativeDamper: 1 } : {}),
    ...(deps.worldBooks ? { worldbookEntryControl: 1 } : {}),
    ...(typeof deps.worldBooks?.read === 'function' ? { boundWorldbookEntries: 1 } : {}),
    ...(deps.readReplyPrefix ? { replyPrefix: 1 } : {}),
    streamingMedia: 1
  })

  function requireDamperSettings(game = false) {
    if (!deps.damperSettings || (game && !capabilities.damperGameConfig)) throw fail('当前版本不支持叙事阻尼器设置接口', 'TAVERN_PLUGIN_NOT_FOUND')
    return deps.damperSettings
  }

  const staleRead = () => fail('Read capability was revoked', 'TAVERN_PLUGIN_READ_REVOKED')

  function readDefinition({ sources, authorize } = {}) {
    if (!Array.isArray(sources) || typeof authorize !== 'function') throw new TypeError('sources and authorize are required')
    const readers = new Map()
    for (const { name, readRaw } of sources) {
      sectionName(name)
      if (readers.has(name) || typeof readRaw !== 'function') throw new TypeError('Unique source names and readRaw functions are required')
      readers.set(name, readRaw)
    }
    return { readers, authorize }
  }

  async function resolveReadCapability({ owner, name, sessionId, consumer, anchor, scope, readHistory }) {
    const key = owner + ':' + name, entry = readDeclarations?.get(key)
    if (!entry) return null
    const epoch = entry.epoch
    const current = () => readDeclarations?.get(key) === entry && entry.epoch === epoch
    await guardScope(owner, { gameId: sessionId })
    const binding = structuredClone({ sessionId, consumer, anchor, scope })
    if (!await entry.authorize(structuredClone(binding)) || !current()) return null
    if (typeof readHistory !== 'function') throw new TypeError('readHistory is required')
    const readers = new Map([...entry.readers].map(([local, reader]) => [owner + ':' + name + ':' + local, reader]))
    const execute = async (reader, { args, signal } = {}) => {
      if (!current()) throw staleRead()
      signal?.throwIfAborted()
      const result = await reader({ sessionId: binding.sessionId, anchor: structuredClone(binding.anchor), args: structuredClone(args), signal, scope: structuredClone(binding.scope) })
      if (!current()) throw staleRead()
      signal?.throwIfAborted()
      return result
    }
    return Object.freeze({
      generation: String(epoch),
      sources: Object.freeze([...readers.keys()].sort()),
      readHistory: context => execute(readHistory, context),
      readSource: context => {
        const args = context?.args, reader = readers.get(args?.sourceId)
        if (!reader) throw new Error('Source is not authorized')
        if (Object.keys(args).some(k => !['sourceId', 'turn', 'para'].includes(k))
          || !Number.isSafeInteger(args.turn) || args.turn < 1 || args.turn > binding.anchor.turn
          || (args.para !== undefined && (!Number.isSafeInteger(args.para) || args.para < 0
            || (args.turn === binding.anchor.turn && binding.anchor.para !== undefined && args.para > binding.anchor.para)))) {
          throw new Error('Query exceeds the bound anchor or contains unsupported fields')
        }
        return execute(reader, context)
      }
    })
  }

  const allowedInGame = async (owner, gameId) => {
    await guardScope(owner, { gameId })
    return !(await choicesFor(gameId)).disabled.has(owner)
  }

  const gameModes = createPluginGameModes({
    read: async gameId => {
      if (typeof gameId !== 'string' || !gameId) return null
      const game = await deps.resolveGame(gameId)
      return game ? deps.data.readMode(game.chatId) : null
    },
    write: async (gameId, revision, doc) => deps.data.writeMode((await requireGame(gameId)).chatId, revision, doc),
    allowed: async (owner, gameId) => {
      await requireGame(gameId)
      if (!await allowedInGame(owner, gameId)) throw new Error('本局已停用玩法插件')
    },
    runAgent: createGameModeAgents({ data: deps.data, resolveGame: requireGame, runTask: input => deps.runTask(input) }),
    modelText: deps.gameModeModelText,
    foreground: deps.projectGameForeground,
    cardGameModeOf: deps.cardGameModeOf,
    isCardScoped: async owner => Boolean(await accessScope(owner)),
    // The signal stream coalesces by kind. A progress tick must leave the last node change observable.
    changed: (gameId, change) => deps.publishState?.(gameId, '@tavern', change === 'progress' ? 'game-mode-progress' : 'game-mode')
  })

  const taskExecution = createPluginTaskExecution({
    runTask: deps.runTask, currentKey: deps.currentKey, data: deps.data,
    turnState, recallTaskHistory: deps.recallTaskHistory, readTaskVariables: deps.readTaskVariables,
    readPublishedHistory: deps.readPublishedHistory, readStoryRevision: deps.readStoryRevision, recallHistory: deps.recallHistory,
    readLatestSettledTurn: deps.readLatestSettledTurn, readPendingTurn: deps.readPendingTurn,
    requireGame, choicesFor, snapshotOf, recordError, reservedToolNames, settlementTasks, manualTasks, workflow: deps.workflow,
    gameModeConversation: gameModes.conversation
  })
  const { runSettlementTasks, hasSettlementTasks, manualTaskFor, runManualTask, stopTasks, runningTask, checkVersions } = taskExecution
  const bodyGenerators = createBodyGenerationProviders({ allowed: allowedInGame, isGlobal: async owner => !await accessScope(owner), report: recordError })
  const hostBehavior = createHostBehaviorPolicies({ allowed: allowedInGame })
  const compactionPolicies = createPluginCompactionPolicies({
    allowed: async (owner, gameId) => Boolean(await deps.resolveGame(gameId)) && allowedInGame(owner, gameId),
    report: recordError,
  })
  const historyPolicies = createPluginHistoryPolicies({
    allowed: async (owner, gameId) => Boolean(await deps.resolveGame(gameId)) && allowedInGame(owner, gameId),
    report: recordError,
  })
  const writingPreparation = createWritingPreparation({
    allowed: async (owner, gameId) => {
      const folder = runtimeIdentity(owner)?.folder
      if (folder && deps.writingPluginEnabled?.(folder) === false) return false
      const { game, disabled } = await choicesFor(gameId)
      if (!game || disabled.has(owner)) return false
      const scope = await accessScope(owner)
      return !scope || scope.cards.includes(await deps.cardPathOf?.(gameId))
    },
    defaultEnabled: async gameId => await deps.writingPreparationDefaultForGame?.(gameId) === true,
    runAgent: (owner, input, wp, onToolResult) => taskExecution.runAgent(owner, input, { writingPreparation: wp, onToolResult }),
    readSources: deps.writingSources
  })

  function recordError(_gameId, owner, stage, error) {
    log.warn?.('dsh-tavern: 插件 ' + owner + ' 在「' + stage + '」出错: ' + String(error?.message || error).slice(0, 500))
  }

  const imageCatalog = createPluginImageCatalog({
    imageProviders, reportError: recordError, librariesChanged: () => deps.imageLibrariesChanged?.(),
    available: async (owner, context) => {
      const scope = await accessScope(owner)
      return !scope || Boolean(context.card && scope.cards.includes(context.card))
    }
  })

  async function imageContext(caller, input) {
    const context = {}
    if (input.gameId !== undefined) {
      const gameId = gameIdOf(input.gameId)
      const game = deps.resolveGalleryContext ? await deps.resolveGalleryContext(gameId) : await requireGame(gameId)
      if (!game || game.sessionId !== gameId) throw fail('会话不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      context.gameId = gameId
      context.card = game.cardPath || await deps.cardPathOf?.(gameId) || ''
    }
    if (input.card !== undefined) {
      const card = cardIdOf(input.card)
      if (context.gameId && context.card !== card) throw new Error('card 与 gameId 不匹配')
      context.card = card
    }
    await guardScope(ownerOf(caller), { ...context, card: context.card || '' })
    return context
  }

  async function choicesFor(gameId) {
    const game = gameId ? await deps.resolveGame(String(gameId)).catch(() => null) : null
    const { elsewhere, own } = await cardPluginsFor(game)
    return { game, disabled: new Set(elsewhere), elsewhere, own, replacements: {}, disabledTasks: new Set(), taskOrder: [] }
  }

  async function cardPluginsFor(game) {
    const identities = [...(deps.runningUserPlugins?.values() || [])]
    if (!identities.some(identity => identity?.origin !== 'global')) return { elsewhere: new Set(), own: new Set() }
    const [cardPath, scopes] = await Promise.all([
      game && deps.cardPathOf ? deps.cardPathOf(game.sessionId).catch(() => null) : null,
      deps.cardScope ? deps.cardScope().catch(() => null) : null
    ])
    const elsewhere = new Set(), own = new Set()
    for (const identity of identities) {
      if (identity?.origin === 'global') continue
      const owner = identity.runtimeName
      const scope = identity?.origin === 'card' && scopes?.get(owner) ? scopes.get(owner)
        : (recordError(null, owner, '访问范围', new Error('运行身份未登记或卡内插件缺少有效 scope，拒绝访问')), { cards: [] })
      ;(scope.cards.includes(cardPath) ? own : elsewhere).add(owner)
    }
    return { elsewhere, own }
  }

  const runtimeIdentity = owner => [...(deps.runningUserPlugins?.values() || [])].find(identity => identity.runtimeName === owner)

  async function accessScope(owner) {
    const identity = runtimeIdentity(owner)
    if (identity?.origin === 'global' || (!identity && loaderOrigins.get(owner) === 'host')) return null
    const scope = (deps.cardScope ? await deps.cardScope().catch(() => null) : null)?.get(owner)
    if (identity?.origin === 'card' && scope) return scope
    recordError(null, owner, '访问范围', new Error('运行身份未登记或卡内插件缺少有效 scope，拒绝访问'))
    return { cards: [] }
  }

  async function guardScope(owner, input) {
    const scope = await accessScope(owner)
    if (!scope) return
    const refuse = () => { throw fail('卡内插件 ' + owner + ' 只能用于它所在的人物卡', 'TAVERN_PLUGIN_SCOPE') }
    if (!scope.cards.length) refuse()
    if (input.card !== undefined && !scope.cards.includes(String(input.card))) refuse()
    if (input.gameId !== undefined && (typeof input.gameId !== 'string' || !scope.cards.includes(await deps.cardPathOf?.(input.gameId).catch(() => null)))) refuse()
  }

  async function requireGlobal(self, message) {
    if (await accessScope(ownerOf(self))) throw fail(message, 'TAVERN_PLUGIN_SCOPE')
  }

  function dispatch(set, payload, label, disabled) {
    for (const entry of Array.from(set)) {
      if (disabled?.has(entry.owner)) continue
      Promise.resolve().then(() => entry.handler(structuredClone(payload))).catch(error => recordError(payload.gameId, entry.owner, label, error))
    }
  }

  async function readableTurn(gameId, turn, caller) {
    const id = gameIdOf(gameId), at = positiveTurn(turn)
    return (await deps.readTurn(id, at)) ?? (caller ? taskExecution.pendingReply(id, at, () => ownerOf(caller)) : null)
  }

  async function requireTurn(gameId, turn, caller) {
    const material = await readableTurn(gameId, turn, caller)
    if (!material) throw fail('这一轮不存在或还没写完', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
    return material
  }

  async function snapshotOf(material) {
    const variables = deps.readVariables ? await deps.readVariables(material).catch(() => null) : null
    return {
      gameId: material.sessionId, turn: material.turn, textVersion: material.key, greeting: material.greeting === true,
      text: material.text, rawText: material.source, paragraphs: numberParagraphs(material.text),
      card: { id: material.card.path, name: material.card.name, ...(deps.cardAssetPacks ? { assetPacks: await deps.cardAssetPacks(material.card.path) } : {}) },
      variables: variables ?? null
    }
  }

  async function writableTurn(owner, gameId, turn, textVersion, label) {
    const material = await requireTurn(gameId, turn)
    if ((await choicesFor(material.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
    if (typeof textVersion !== 'string' || textVersion !== material.key) throw fail(label + ' 的 textVersion 不是这一轮当前显示的正文版本', 'TAVERN_PLUGIN_STALE_VERSION')
    const latest = await deps.readLatestSettledTurn(material.sessionId)
    if (!latest || latest.turn !== material.turn) throw fail(label + ' 只能用于最新一轮，且要等这一轮写完、后台结算结束', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
    return material
  }

  async function requireEnabledGame(owner, gameId) {
    const game = await requireGame(gameId)
    await guardScope(owner, { gameId: game.sessionId })
    if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
    return game
  }

  async function readLatestTurnRecord(gameId, owner, maxTurn, { matchFloor = false } = {}) {
    const game = await deps.resolveGame(gameIdOf(gameId))
    if (!game) return null
    const targets = new Map()
    for (const record of await deps.data.turnsUpTo({ chatId: game.chatId, owner, turn: maxTurn })) {
      if (!targets.has(record.turn)) {
        const target = matchFloor && deps.currentTarget ? await deps.currentTarget(game.sessionId, record.turn)
          : { key: await deps.currentKey(game.sessionId, record.turn) }
        targets.set(record.turn, target)
      }
      const target = targets.get(record.turn)
      if (target && target.key === record.key && (!matchFloor || !record.messageUid || target.messageUid === record.messageUid)) return record
    }
    return null
  }

  async function turnState(gameId, { fresh = false } = {}) {
    const id = gameIdOf(gameId)
    const inflight = turnStateRuns.get(id)
    if (!fresh && inflight !== undefined) return structuredClone(await inflight)
    const work = (async () => {
      if (typeof deps.readTurnState === 'function') {
        const summary = await deps.readTurnState(id)
        if (!summary) throw fail('这一局不存在或不是游玩对话', 'TAVERN_PLUGIN_NOT_FOUND')
        const activity = deps.readActivity ? await deps.readActivity(summary.sessionId) : null
        const generating = activity?.generating === true, settling = activity?.settling === true
        return { gameId: summary.sessionId, turn: summary.turn, textVersion: summary.key, greeting: summary.greeting === true, generating, settling, busy: generating || settling, settled: summary.settled === true }
      }
      const game = await requireGame(id)
      const [latest, settled, activity] = await Promise.all([deps.readPendingTurn(game.sessionId), deps.readLatestSettledTurn(game.sessionId), deps.readActivity ? deps.readActivity(game.sessionId) : null])
      const generating = activity?.generating === true, settling = activity?.settling === true
      return {
        gameId: game.sessionId, turn: latest?.turn ?? 0, textVersion: latest?.key ?? null, greeting: latest?.greeting === true,
        generating, settling, busy: generating || settling,
        settled: !!latest && !!settled && settled.turn === latest.turn && settled.key === latest.key
      }
    })().finally(() => { if (turnStateRuns.get(id) === work) turnStateRuns.delete(id) })
    if (!fresh) turnStateRuns.set(id, work)
    return structuredClone(await work)
  }

  async function requireGame(gameId) {
    const game = await deps.resolveGame(gameIdOf(gameId))
    if (!game) throw fail('这一局不存在或不是游玩对话', 'TAVERN_PLUGIN_NOT_FOUND')
    return game
  }

  async function stageVoiceLanguage({ gameId, speaker, figure } = {}) {
    const name = typeof speaker === 'string' ? speaker.trim() : ''
    if (!name || name.length > 40) throw new TypeError('发言者必须是 1–40 字的名字')
    if (figure != null && (typeof figure.packId !== 'string' || !figure.packId || figure.packId.length > 64 ||
      typeof figure.figureId !== 'string' || !figure.figureId || figure.figureId.length > 128)) throw new TypeError('需要有效的人物引用')
    const game = await requireGame(gameId)
    const cardPath = await deps.cardPathOf?.(game.sessionId)
    return cardPath ? (await deps.stageVoiceLanguage?.(cardPath, {speaker:name, figure})) ?? null : null
  }

  async function locateItem(itemId) {
    const sessionId = pluginMediaSession(itemId)
    const game = sessionId ? await deps.resolveGame(sessionId) : null
    if (!game) throw fail('媒体项不存在或不属于本插件', 'TAVERN_PLUGIN_NOT_FOUND')
    return game
  }

  const changed = async gameId => { try { deps.publish(gameId) } catch {} }

  function register(registry, key, entry, label, duplicate, onChange = () => {}) {
    return owned(this, () => {
      if (registry.has(key)) throw new Error(duplicate)
      registry.set(key, entry); onChange()
      return () => { if (registry.get(key) === entry) { registry.delete(key); onChange() } }
    }, label)
  }

  function registerListener(self, set, name, handler) {
    if (typeof handler !== 'function') throw new TypeError(name + ' 需要一个函数')
    const entry = { owner: ownerOf(self), handler }
    return owned(self, () => { set.add(entry); return () => set.delete(entry) }, 'tavern.' + name + '()')
  }

  function registerTextSection(self, registry, method, dupPrefix, { name, text, requestOnly } = {}) {
    const owner = ownerOf(self)
    sectionName(name); textOrFunction(text)
    return register.call(self, registry, owner + '\u0000' + name,
      { owner, name, text, ...(method === 'candidateSection' && requestOnly === true ? { requestOnly: true } : {}) },
      'tavern.' + method + '()', dupPrefix + ' ' + name + ' 已注册')
  }

  function assertToolModesList(modes) {
    if (!Array.isArray(modes) || !modes.length || modes.some(mode => !TOOL_MODES.includes(mode))) throw new TypeError('modes 只能包含 play、card、story 或 script')
  }

  function assertToolSkillsList(skills) {
    if (!Array.isArray(skills) || !skills.length || skills.some(skill => typeof skill !== 'string' || !SKILL_NAME.test(skill) || skill.length > 64)) {
      throw new TypeError('skills 需要至少一个 Skill 名称（小写字母、数字和连字符）')
    }
  }

  function workbenchToolNames(names) {
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !name.trim() || name.trim() !== name)) throw new TypeError('tools 必须是工具名称数组')
    return new Set(names)
  }

  function workbenchModeTab(owner, modeTab, defaultOrder) {
    if (modeTab === undefined || modeTab === null) return null
    if (!isPlainObj(modeTab)) throw new TypeError('modeTab 必须是对象')
    const fieldStr = (key, max, fallback) => {
      const value = modeTab[key] === undefined && fallback !== undefined ? fallback : (typeof modeTab[key] === 'string' ? modeTab[key].trim() : '')
      if (!value || value.length > max) throw new TypeError(`modeTab.${key} 必须是 1–${max} 字的字符串`)
      return value
    }
    const label = fieldStr('label', 12)
    const newLabel = fieldStr('newLabel', 40, '＋ 新建' + label + '对话')
    const historyLabel = fieldStr('historyLabel', 20, label + '历史')
    const emptyNoun = fieldStr('emptyNoun', 20, label + '对话')
    const tabOrder = modeTab.order === undefined ? defaultOrder : modeTab.order
    if (!Number.isFinite(tabOrder)) throw new TypeError('modeTab.order 必须是有限数值')
    let panelId = ''
    if (modeTab.panelId !== undefined && modeTab.panelId !== null && modeTab.panelId !== '') {
      if (typeof modeTab.panelId !== 'string' || !SECTION_NAME.test(modeTab.panelId)) throw new TypeError('modeTab.panelId 只能用小写字母、数字、点、下划线和连字符')
      panelId = modeTab.panelId
    }
    return Object.freeze({ label, newLabel, historyLabel, emptyNoun, order: tabOrder, ...(panelId ? { panelId, panelTabId: 'tavern-plugin:' + owner + ':' + panelId } : {}) })
  }

  const workbenchTasks = {
    async list() {
      const entries = await Promise.all([...workbenchTaskEntries].map(async ([task, entry]) => {
        if (await accessScope(entry.owner) || workbenchTaskEntries.get(task) !== entry) return null
        return { task, label: entry.label, description: entry.description, order: entry.order, ...(entry.modeTab ? { modeTab: entry.modeTab } : {}) }
      }))
      return entries.filter(Boolean).sort((a, b) => a.order - b.order || a.task.localeCompare(b.task))
    },
    async forChat(chat) {
      const task = chat?.task
      if (chat?.mode !== 'card' || typeof task !== 'string' || !task.includes('/')) return null
      const entry = workbenchTaskEntries.get(task)
      if (!entry || await accessScope(entry.owner) || workbenchTaskEntries.get(task) !== entry) {
        throw new Error('工作台任务不可用：' + task + '。请检查提供此任务的插件是否已加载。')
      }
      const cardPath = chat.cardPath || ''
      const context = { gameId: chat.sessionId, chat: { mode: chat.mode, cardPath, task }, card: cardPath ? { path: cardPath, name: chat.cardName } : null, resources: chat.workspace?.mountedResources || [] }
      async function value(field, tools) {
        try {
          const source = entry[field]
          const result = typeof source === 'function' ? await bounded(source(structuredClone(tools === undefined ? context : { ...context, tools })), '工作台任务 ' + field) : source
          if (field === 'tools') return workbenchToolNames(result)
          if (typeof result !== 'string') throw new TypeError(field + ' 必须返回字符串')
          return result.slice(0, MAX_SECTION_TEXT)
        } catch (error) { recordError(chat.sessionId, entry.owner, '工作台任务 ' + field, error); throw error }
      }
      return {
        inherit: entry.inherit,
        intro: () => value('intro'),
        tools: typeof entry.tools === 'function' ? schemas => value('tools', schemas) : () => entry.tools,
        async system(schemas) {
          const text = (await value('system', schemas)).trim()
          return text ? { name: 'tavern-plugin:' + entry.owner + ':workbench-task:' + entry.id, text, interpolate: false } : null
        }
      }
    }
  }

  async function collectSections(registry, context, label, disabled, signal, onTiming) {
    const entries = Array.from(registry.values()).filter(e => !disabled?.has(e.owner) && (e.target || 'story') === (context.target || 'story')).sort(byOwnerName)
    const collected = await Promise.all(entries.map(async entry => {
      const started = onTiming ? Date.now() : 0
      let text
      try {
        text = typeof entry.text === 'function' ? await bounded(entry.text({ ...structuredClone(context), ...(signal ? { signal } : {}) }), label) : entry.text
      } catch (error) { recordError(context.gameId, entry.owner, label, error); return null }
      finally { if (onTiming) onTiming({ owner: entry.owner, name: entry.name, durationMs: Date.now() - started }) }
      if (typeof text !== 'string' || !text.trim()) return null
      return {
        name: 'tavern-plugin:' + entry.owner + ':' + entry.name, owner: entry.owner,
        ...(entry.position === 'before' || entry.position === 'last' ? { position: entry.position } : {}),
        ...(entry.writingReference ? { writingReference: true } : {}),
        ...(entry.requestOnly ? { requestOnly: true } : {}),
        text: entry.unbounded ? text.trim() : text.trim().slice(0, MAX_SECTION_TEXT)
      }
    }))
    return collected.filter(Boolean)
  }

  async function collectDamperQuestions(input = {}) {
    const gameId = input.gameId === undefined || input.gameId === null ? '' : String(input.gameId)
    const { disabled, elsewhere } = gameId ? await choicesFor(gameId).catch(() => ({ disabled: new Set(), elsewhere: new Set() })) : { disabled: new Set(), elsewhere: new Set() }
    const context = {
      gameId: gameId || null, turn: Number(input.turn) || 0, input: String(input.input ?? '').slice(0, 4000),
      protocol: String(input.protocol || ''),
      capabilities: { noul: Boolean(input.capabilities?.noul), choice: Boolean(input.capabilities?.choice), score: Boolean(input.capabilities?.score) },
      stateSnapshot: input.stateSnapshot === undefined ? null : structuredClone(input.stateSnapshot),
      posture: String(input.posture ?? '').slice(0, 400)
    }
    const entries = Array.from(damperQuestionProviders.values()).filter(e => !disabled.has(e.owner) && !elsewhere.has(e.owner)).sort(byOwnerName)
    const collected = []
    let total = 0
    for (const entry of entries) {
      if (total >= MAX_DAMPER_QUESTIONS_TOTAL) break
      let questions
      try { questions = await bounded(Promise.resolve().then(() => entry.questions(structuredClone(context))), '阻尼器附加题 ' + entry.name, DAMPER_QUESTION_TIMEOUT_MS) }
      catch (error) { recordError(gameId || null, entry.owner, '阻尼器附加题', error); continue }
      if (!Array.isArray(questions) || !questions.length) continue
      const picked = questions.filter(q => q !== null && typeof q === 'object').slice(0, Math.min(MAX_DAMPER_QUESTIONS_PER_PLUGIN, MAX_DAMPER_QUESTIONS_TOTAL - total))
      if (!picked.length) continue
      total += picked.length
      collected.push({ owner: entry.owner, questions: picked.map(q => structuredClone(q)) })
    }
    return collected
  }

  function summarizeWorldbookEntry(entry, source, revision) {
    return {
      uid: entry.uid ?? entry.sourceUid,
      sourceUid: entry.sourceUid,
      ref: entry.ref,
      title: entry.title,
      comment: entry.comment,
      enabled: entry.enabled !== false,
      constant: entry.constant === true,
      content: entry.content,
      primaryKeys: Array.isArray(entry.primaryKeys) ? [...entry.primaryKeys] : [],
      secondaryKeys: Array.isArray(entry.secondaryKeys) ? [...entry.secondaryKeys] : [],
      order: entry.order,
      position: entry.position,
      depth: entry.depth,
      role: entry.role,
      source: structuredClone(source),
      ...(revision !== undefined ? { revision } : {})
    }
  }

  function assertWorldbookSelector(selector) {
    if (typeof selector === 'number' && Number.isFinite(selector)) return
    if (typeof selector === 'string' && selector.trim()) return
    if (isPlainObj(selector) && Object.keys(selector).length > 0) return
    throw new TypeError('selector 必须是条目 uid、标题或匹配对象')
  }

  async function resolveBoundWorldbooksForGame(caller, rawGameId, { allowCreateCardBook = false } = {}) {
    const owner = ownerOf(caller)
    const id = gameIdOf(isPlainObj(rawGameId) ? rawGameId.gameId : rawGameId)
    const game = await requireEnabledGame(owner, id)
    if (typeof deps.worldBooks?.read !== 'function') throw fail('当前版本不支持读写世界书', 'TAVERN_PLUGIN_NOT_FOUND')
    const cardPath = game.cardPath || (typeof deps.cardPathOf === 'function' ? await deps.cardPathOf(game.sessionId) : '') || ''
    if (!cardPath) throw fail('当前对局未绑定人物卡，无法访问绑定世界书', 'TAVERN_PLUGIN_NOT_FOUND')

    let locators = []
    if (typeof deps.worldBooks.binding === 'function') {
      const bound = await deps.worldBooks.binding(cardPath)
      if (!bound || bound.kind === 'none') {
        if (allowCreateCardBook) return { game, books: [], fallbackCardLocator: { kind: 'card', cardPath } }
        throw fail('当前对局没有绑定的世界书', 'TAVERN_PLUGIN_NOT_FOUND')
      }
      if (bound.kind === 'multiple') {
        locators = (Array.isArray(bound.books) ? bound.books : [])
          .filter(book => book && book.available !== false && book.source)
          .map(book => book.source)
      } else if (bound.available !== false && bound.source) {
        locators = [bound.source]
      }
      if (!locators.length) {
        if (allowCreateCardBook) return { game, books: [], fallbackCardLocator: { kind: 'card', cardPath } }
        throw fail('当前对局绑定的世界书不可用', 'TAVERN_PLUGIN_NOT_FOUND')
      }
    } else {
      locators = [{ kind: 'card', cardPath }]
    }

    const books = []
    for (const locator of locators) {
      const record = await deps.worldBooks.read(locator)
      if (record) books.push({ locator, record })
    }
    if (!books.length) {
      if (allowCreateCardBook) return { game, books: [], fallbackCardLocator: { kind: 'card', cardPath } }
      throw fail('当前对局绑定的世界书不可用', 'TAVERN_PLUGIN_NOT_FOUND')
    }
    return { game, books, fallbackCardLocator: { kind: 'card', cardPath } }
  }

  async function listBoundWorldbookEntries(caller, gameId) {
    const { books } = await resolveBoundWorldbooksForGame(caller, gameId)
    const entries = []
    for (const { locator, record } of books) {
      const source = record.source || locator
      for (const entry of Array.isArray(record.entries) ? record.entries : []) {
        entries.push(summarizeWorldbookEntry(entry, source, record.revision))
      }
    }
    return structuredClone(entries)
  }

  async function updateBoundWorldbookEntry(caller, gameId, selector, patch) {
    assertWorldbookSelector(selector)
    const normalizedPatch = normalizeWorldbookEntryPatch(patch)
    if (typeof deps.worldBooks?.update !== 'function') throw fail('当前版本不支持修改世界书', 'TAVERN_PLUGIN_NOT_FOUND')
    const { books } = await resolveBoundWorldbooksForGame(caller, gameId)
    let matchedBook = null
    let matchedEntry = null
    for (const book of books) {
      const entries = Array.isArray(book.record.entries) ? book.record.entries : []
      const found = entries.find(entry => matchWorldbookEntrySelector(entry, selector))
      if (found) {
        matchedBook = book
        matchedEntry = found
        break
      }
    }
    if (!matchedBook || !matchedEntry) {
      const label = typeof selector === 'object' ? JSON.stringify(selector) : String(selector)
      throw fail('找不到匹配的世界书条目：' + label, 'TAVERN_PLUGIN_NOT_FOUND')
    }
    const expectedRevision = matchedBook.record.revision !== undefined ? matchedBook.record.revision : undefined
    const updated = await deps.worldBooks.update(
      matchedBook.locator,
      { operations: [{ op: 'update', ref: matchedEntry.ref, patch: normalizedPatch }] },
      expectedRevision
    )
    const freshRecord = await deps.worldBooks.read(matchedBook.locator).catch(() => null)
    const freshEntry = (Array.isArray(freshRecord?.entries) ? freshRecord.entries : []).find(item => item.ref === matchedEntry.ref)
      || { ...matchedEntry, ...normalizedPatch, ...(normalizedPatch.comment !== undefined ? { title: normalizedPatch.comment || matchedEntry.title } : {}) }
    const source = updated?.source || freshRecord?.source || matchedBook.record.source || matchedBook.locator
    const revision = updated?.revision ?? freshRecord?.revision ?? null
    return structuredClone(summarizeWorldbookEntry(freshEntry, source, revision))
  }

  async function setBoundWorldbookEntryEnabled(caller, gameId, selector, enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('enabled 必须是布尔值')
    return await updateBoundWorldbookEntry(caller, gameId, selector, { enabled })
  }

  async function addBoundWorldbookEntry(caller, gameId, entry, options = {}) {
    const normalizedEntry = normalizeWorldbookEntryPatch(entry)
    if (!normalizedEntry.content || !normalizedEntry.content.trim()) {
      throw new TypeError('新增世界书条目必须提供非空 content')
    }
    if (typeof deps.worldBooks?.update !== 'function') throw fail('当前版本不支持修改世界书', 'TAVERN_PLUGIN_NOT_FOUND')
    const { books, fallbackCardLocator } = await resolveBoundWorldbooksForGame(caller, gameId, { allowCreateCardBook: true })
    const requestedPath = typeof options?.path === 'string' ? options.path.trim() : ''
    let target = null
    if (requestedPath) {
      target = books.find(book => (book.locator.cardPath || book.locator.path) === requestedPath) || null
      if (!target) throw fail('当前对局未绑定指定世界书：' + requestedPath, 'TAVERN_PLUGIN_NOT_FOUND')
    } else {
      target = books[0] || { locator: fallbackCardLocator, record: null }
    }
    const defaults = {
      enabled: true,
      constant: false,
      selective: false,
      primaryKeys: [],
      secondaryKeys: [],
      order: 100,
      ...normalizedEntry,
    }
    const expectedRevision = target.record?.revision !== undefined ? target.record.revision : undefined
    const updated = await deps.worldBooks.update(
      target.locator,
      { operations: [{ op: 'add', entry: defaults }] },
      expectedRevision
    )
    const refreshed = await deps.worldBooks.read(target.locator)
    const entries = Array.isArray(refreshed?.entries) ? refreshed.entries : []
    const added = entries.at(-1)
    const source = updated?.source || target.locator
    return added
      ? structuredClone(summarizeWorldbookEntry(added, source, updated?.revision))
      : structuredClone({ comment: defaults.comment || '', content: defaults.content, source, revision: updated?.revision })
  }

  async function deleteBoundWorldbookEntry(caller, gameId, selector) {
    assertWorldbookSelector(selector)
    if (typeof deps.worldBooks?.update !== 'function') throw fail('当前版本不支持修改世界书', 'TAVERN_PLUGIN_NOT_FOUND')
    const { books } = await resolveBoundWorldbooksForGame(caller, gameId)
    let matchedBook = null
    let matchedEntry = null
    for (const book of books) {
      const entries = Array.isArray(book.record.entries) ? book.record.entries : []
      const found = entries.find(entry => matchWorldbookEntrySelector(entry, selector))
      if (found) {
        matchedBook = book
        matchedEntry = found
        break
      }
    }
    if (!matchedBook || !matchedEntry) {
      const label = typeof selector === 'object' ? JSON.stringify(selector) : String(selector)
      throw fail('找不到匹配的世界书条目：' + label, 'TAVERN_PLUGIN_NOT_FOUND')
    }
    const expectedRevision = matchedBook.record.revision !== undefined ? matchedBook.record.revision : undefined
    const updated = await deps.worldBooks.update(
      matchedBook.locator,
      { operations: [{ op: 'delete', ref: matchedEntry.ref }] },
      expectedRevision
    )
    return structuredClone({
      deleted: true,
      ref: matchedEntry.ref,
      comment: matchedEntry.comment || matchedEntry.title || '',
      source: updated?.source || matchedBook.locator,
      revision: updated?.revision ?? null,
    })
  }

  const service = {
    ctx: deps.ctx,
    apiVersion: TAVERN_PLUGIN_API_VERSION,
    get modHostApi() { return deps.modHost?.apiVersion ?? null },
    capabilities,
    numberParagraphs,

    writingPreparation(input) {
      if (!capabilities.writingPreparation) throw new Error('当前宿主没有白手套 Agent 接口')
      const owner = ownerOf(this)
      return owned(this, () => writingPreparation.register(owner, input), 'tavern.writingPreparation()')
    },

    readCapability({ name, ...definition } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      const initial = readDefinition(definition), key = owner + ':' + name
      let entry
      const revoke = owned(this, () => {
        readDeclarations ??= new Map()
        if (readDeclarations.has(key)) throw new Error('Read capability already registered')
        entry = { ...initial, epoch: ++readEpoch }
        readDeclarations.set(key, entry)
        return () => {
          if (readDeclarations?.get(key) !== entry) return
          readDeclarations.delete(key)
          if (!readDeclarations.size) readDeclarations = undefined
        }
      }, 'tavern.readCapability()')
      return Object.freeze({
        revoke,
        update(next) {
          if (readDeclarations?.get(key) !== entry) throw staleRead()
          Object.assign(entry, readDefinition(next), { epoch: ++readEpoch })
        }
      })
    },

    hostBehavior(input) { const owner = ownerOf(this); return owned(this, () => hostBehavior.register(owner, input), 'tavern.hostBehavior()') },
    compactionPolicy(input) {
      const owner = ownerOf(this)
      return owned(this, () => compactionPolicies.register(owner, input), 'tavern.compactionPolicy()')
    },
    historyPolicy(input) {
      const owner = ownerOf(this)
      return owned(this, () => historyPolicies.register(owner, input), 'tavern.historyPolicy()')
    },
    registerPlayerAction({ name, prepare, receiptPaths } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !/^[a-z][a-z0-9._-]{0,63}$/.test(name) || typeof prepare !== 'function') throw new TypeError('行动需要有效的 name 和 prepare')
      if (receiptPaths !== undefined && typeof receiptPaths !== 'function') throw new TypeError('receiptPaths 必须是函数')
      return register.call(this, playerActions, owner + '\u0000' + name, { owner, prepare, receiptPaths }, 'tavern.registerPlayerAction()', '行动已注册')
    },
    gameMode(input) { const owner = ownerOf(this); return owned(this, () => gameModes.register(owner, input), 'tavern.gameMode()') },

    get gameModeHandoff() {
      const caller = this
      return Object.freeze({
        async resolve(input = {}) {
          const owner = ownerOf(caller)
          const gameId = gameIdOf(input?.gameId)
          await guardScope(owner, { gameId })
          await requireGame(gameId)
          return await gameModes.resolveHandoff(gameId, input)
        },
        async initialize(input = {}) {
          const owner = ownerOf(caller)
          const gameId = gameIdOf(input?.gameId)
          await guardScope(owner, { gameId })
          await requireGame(gameId)
          if ((await turnState(gameId)).busy) throw fail('请先停止或等待正文与后台任务结束', 'TAVERN_GAME_MODE_BUSY')
          return await gameModes.initializeHandoff(gameId, owner, input)
        },
        async readback(input = {}) {
          const owner = ownerOf(caller)
          const gameId = gameIdOf(input?.gameId)
          await guardScope(owner, { gameId })
          await requireGame(gameId)
          return await gameModes.readbackHandoff(gameId, input)
        },
        reserve(input = {}) {
          const owner = ownerOf(caller)
          const gameId = gameIdOf(input?.gameId)
          return owned(caller, () => gameModes.reserveAutoStart(owner, gameId), 'tavern.gameModeHandoff.reserve()')
        }
      })
    },

    registerMod(manifest, implementation) {
      const owner = ownerOf(this), ctx = this.ctx
      if (typeof ctx?.inject === 'function') return owned(this, () => {
        const binding = ctx.inject(['tavernManagedModules'], child => {
          child.effect(() => child.get('tavernManagedModules').register(owner, manifest, implementation), 'tavern managed mod binding')
        })
        return () => binding.dispose()
      }, 'tavern.registerMod()')
      if (!deps.modHost) throw new Error('Managed module host is not enabled')
      return owned(this, () => deps.modHost.register(owner, manifest, implementation), 'tavern.registerMod()')
    },

    mvuSettlementProvider({ name, settle } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof settle !== 'function') throw new TypeError('settle 必须是函数')
      return register.call(this, mvuSettlementProviders, owner + '\u0000' + name, { owner, name, settle }, 'tavern.mvuSettlementProvider()', 'MVU 提供器 ' + name + ' 已注册')
    },

    registerMvuController({
      name = 'default',
      classification,
      derived,
      modulate,
      tick,
      derive,
      foregroundHidden,
      foregroundVisible,
      hideCodeUpdatesFromForeground,
      hideAllUpdatesFromForeground,
      foregroundVariableUpdates,
      hideDirectoryFromForeground,
      foregroundVariableDirectory
    } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (
        classification === undefined
        && derived === undefined
        && modulate === undefined
        && tick === undefined
        && derive === undefined
        && foregroundHidden === undefined
        && foregroundVisible === undefined
        && hideCodeUpdatesFromForeground === undefined
        && hideAllUpdatesFromForeground === undefined
        && foregroundVariableUpdates === undefined
        && hideDirectoryFromForeground === undefined
        && foregroundVariableDirectory === undefined
      ) {
        throw new TypeError('registerMvuController 至少需要提供 classification、derived、modulate、tick、derive、foregroundHidden、foregroundVisible、hideCodeUpdatesFromForeground、hideAllUpdatesFromForeground 或 hideDirectoryFromForeground 之一')
      }
      let normalizedClassification = null
      if (classification !== undefined && classification !== null) {
        const checked = validateMvuClassification(classification, 'registerMvuController(' + name + ').classification')
        if (checked.errors.length) throw new TypeError(checked.errors[0].path + ': ' + checked.errors[0].message)
        normalizedClassification = checked.normalized
      }
      let derivedGraph = null
      if (derived !== undefined && derived !== null) {
        derivedGraph = compileMvuDerivedGraph(derived, { owner, name, classification: normalizedClassification })
        normalizedClassification = mergeDerivedAutoClassification(normalizedClassification, derivedGraph)
      }
      let normalizedForegroundHidden = null
      if (foregroundHidden !== undefined && foregroundHidden !== null) {
        const checkedHidden = validateForegroundHidden(foregroundHidden, 'registerMvuController(' + name + ').foregroundHidden')
        if (checkedHidden.errors.length) throw new TypeError(checkedHidden.errors[0].path + ': ' + checkedHidden.errors[0].message)
        normalizedForegroundHidden = checkedHidden.normalized
      }
      let normalizedForegroundVisible = null
      if (foregroundVisible !== undefined && foregroundVisible !== null) {
        const checkedVisible = validateForegroundVisible(foregroundVisible, 'registerMvuController(' + name + ').foregroundVisible')
        if (checkedVisible.errors.length) throw new TypeError(checkedVisible.errors[0].path + ': ' + checkedVisible.errors[0].message)
        normalizedForegroundVisible = checkedVisible.normalized
      }
      if (hideCodeUpdatesFromForeground !== undefined && typeof hideCodeUpdatesFromForeground !== 'boolean') {
        throw new TypeError('hideCodeUpdatesFromForeground 必须是布尔值')
      }
      if (hideAllUpdatesFromForeground !== undefined && typeof hideAllUpdatesFromForeground !== 'boolean') {
        throw new TypeError('hideAllUpdatesFromForeground 必须是布尔值')
      }
      if (foregroundVariableUpdates !== undefined && typeof foregroundVariableUpdates !== 'boolean') {
        throw new TypeError('foregroundVariableUpdates 必须是布尔值')
      }
      const resolvedHideAllUpdates = typeof hideAllUpdatesFromForeground === 'boolean'
        ? hideAllUpdatesFromForeground
        : (typeof foregroundVariableUpdates === 'boolean' ? !foregroundVariableUpdates : undefined)
      if (hideDirectoryFromForeground !== undefined && typeof hideDirectoryFromForeground !== 'boolean') {
        throw new TypeError('hideDirectoryFromForeground 必须是布尔值')
      }
      if (foregroundVariableDirectory !== undefined && typeof foregroundVariableDirectory !== 'boolean') {
        throw new TypeError('foregroundVariableDirectory 必须是布尔值')
      }
      const resolvedHideDirectory = typeof hideDirectoryFromForeground === 'boolean'
        ? hideDirectoryFromForeground
        : (typeof foregroundVariableDirectory === 'boolean' ? !foregroundVariableDirectory : undefined)
      if (modulate !== undefined && typeof modulate !== 'function') throw new TypeError('modulate 必须是函数')
      if (tick !== undefined && typeof tick !== 'function') throw new TypeError('tick 必须是函数')
      if (derive !== undefined && typeof derive !== 'function') throw new TypeError('derive 必须是函数')
      return register.call(
        this,
        mvuControllers,
        owner + '\u0000' + name,
        {
          owner,
          name,
          classification: normalizedClassification,
          derived: derived || null,
          derivedGraph,
          foregroundHidden: normalizedForegroundHidden,
          foregroundVisible: normalizedForegroundVisible,
          hideCodeUpdatesFromForeground: typeof hideCodeUpdatesFromForeground === 'boolean' ? hideCodeUpdatesFromForeground : undefined,
          hideAllUpdatesFromForeground: resolvedHideAllUpdates,
          hideDirectoryFromForeground: resolvedHideDirectory,
          modulate: modulate || null,
          tick: tick || null,
          derive: derive || null
        },
        'tavern.registerMvuController()',
        'MVU 控制器 ' + name + ' 已注册'
      )
    },

    registerGalleryProvider({ list, read, remove } = {}) {
      const owner = ownerOf(this)
      if (typeof list !== 'function' || typeof read !== 'function' || typeof remove !== 'function') throw new TypeError('list、read、remove 都必须是函数')
      return owned(this, () => {
        if (galleryProviders.has(owner)) throw new Error('本插件已经注册了画廊来源')
        const entry = { owner, list, read, remove, active: true }
        galleryProviders.set(owner, entry)
        return () => { entry.active = false; if (galleryProviders.get(owner) === entry) galleryProviders.delete(owner) }
      }, 'tavern.registerGalleryProvider()')
    },

    onTurnSettled(handler) { return registerListener(this, settledHandlers, 'onTurnSettled', handler) },
    onGameRemoved(handler) { return registerListener(this, removedHandlers, 'onGameRemoved', handler) },
    onMediaRemoved(handler) { return registerListener(this, mediaRemovedHandlers, 'onMediaRemoved', handler) },
    onTimelineChanged(handler) { return registerListener(this, timelineHandlers, 'onTimelineChanged', handler) },
    onCastAnnotated(handler) { return registerListener(this, castHandlers, 'onCastAnnotated', handler) },
    onGameSettingsChanged(handler) { return registerListener(this, settingHandlers, 'onGameSettingsChanged', handler) },
    onCardChanged(handler) { return registerListener(this, cardHandlers, 'onCardChanged', handler) },

    replyRewriter({ plan, rewrite } = {}) {
      const owner = ownerOf(this)
      if (typeof plan !== 'function' || typeof rewrite !== 'function') throw new TypeError('replyRewriter 需要 plan 与 rewrite 两个函数')
      if (!deps.replyStreamRewriters) throw new Error('宿主没有正文流式改写能力，请更新酒馆本体')
      return owned(this, () => deps.replyStreamRewriters.register(owner, { plan, rewrite }), 'tavern.replyRewriter()')
    },

    async beforeImagePlan({ gameId, turn, signal } = {}) {
      if (typeof gameId !== 'string' || !gameId || !Number.isSafeInteger(turn)) throw new TypeError('beforeImagePlan 需要 gameId 与整数 turn')
      if (imageGateProvider) await imageGateProvider.beforePlan({ gameId, turn, signal })
    },

    async imagePackCharacters({ gameId, turn, anchor, para, subjects, includeReferences = true } = {}) {
      if (!deps.imagePackCharacters) return []
      await guardScope(ownerOf(this), { gameId })
      const material = await requireTurn(gameId, turn, this)
      const packIds = await deps.cardAssetPacks(material.card.path)
      const worn = subjects && imageGateProvider ? await imageGateProvider.wearing({ gameId, turn, anchor, ...(para ? { para } : {}) }) : []
      return deps.imagePackCharacters(packIds, subjects?.map(subject => ({
        ...subject, outfitId: subject.outfitId || worn.find(row => subject.characterId === `pack:${row.packId}:${row.figureId}`)?.outfitKey
      })), includeReferences === true)
    },

    async figurePictures({ figures } = {}) {
      if (!deps.figurePictures) return []
      if (!Array.isArray(figures)) throw new TypeError('figurePictures 需要 figures 数组')
      return deps.figurePictures(figures)
    },

    async readFigurePicture({ packId, figureId, id } = {}) {
      if (!deps.readFigurePicture) throw fail('素材库未启用', 'NOT_FOUND')
      return deps.readFigurePicture({ packId, figureId, id })
    },

    async beforeImageGenerate({ gameId, turn, anchor, para, subjects, signal } = {}) {
      if (typeof gameId !== 'string' || !gameId || !Array.isArray(subjects) || subjects.length > 16) throw new TypeError('beforeImageGenerate 需要 gameId 与最多 16 个 subjects')
      if (!imageGateProvider) return {}
      const ids = [...new Set(subjects.map(s => s?.characterId).filter(id => typeof id === 'string' && id))]
      const libraries = ids.length ? await imageCatalog.recordLibraries({}) : []
      const records = (await Promise.all(ids.flatMap(characterId => libraries.map(({ providerId }) => imageCatalog.record('getCharacter', {}, { providerId, characterId })
        .then(found => found.character, error => { if (error.code === 'NOT_FOUND') return null; throw error }))))).filter(Boolean)
      const linked = records.filter(r => r.figureId && r.figurePackId)
      const worn = linked.length && Number.isSafeInteger(turn) ? await imageGateProvider.wearing({ gameId, turn, anchor, ...(para ? { para } : {}) }) : []
      const outfits = Object.fromEntries(linked.flatMap(record => {
        const row = worn.find(item => item.packId === record.figurePackId && item.figureId === record.figureId)
        return row && record.outfits?.some(o => o.id === row.outfitKey) ? [[record.id, row.outfitKey]] : []
      }))
      const answer = Object.keys(outfits).length ? { outfits } : {}
      const drawn = deps.figurePictures && linked.length ? await deps.figurePictures(linked.map(r => ({ packId: r.figurePackId, figureId: r.figureId }))) : []
      const figures = linked.filter(r => (!r.referenceImage || packPictureCopy(r.referenceImage, r.name))
        && !drawn.some(row => row.identity && row.packId === r.figurePackId && row.figureId === r.figureId))
        .map(r => ({ packId: r.figurePackId, figureId: r.figureId, name: r.name }))
      if (!figures.length) return answer
      const { unavailable } = await imageGateProvider.awaitReferences({ gameId, figures: figures.map(({ packId, figureId }) => ({ packId, figureId })), signal })
      const missing = figures.filter(f => unavailable.some(ref => ref.packId === f.packId && ref.figureId === f.figureId))
      return missing.length ? { skip: true, reason: '「' + missing.map(f => f.name).join('、') + '」的人设图没有画出来，有他们的图这次没有出' } : answer
    },

    on(event, handler) {
      const owner = ownerOf(this)
      if (!Object.hasOwn(PLUGIN_STORY_EVENTS, event) && !CUSTOM_EVENT.test(String(event))) {
        throw new Error('event 只能是 ' + Object.keys(PLUGIN_STORY_EVENTS).join('、') + '，或别的插件的事件「插件名:事件名」')
      }
      if (typeof handler !== 'function') throw new TypeError('tavern.on() 需要一个函数')
      if (!deps.storyEvents) throw new Error('当前酒馆不支持剧情事件')
      return owned(this, () => deps.storyEvents.on(event, '插件「' + owner + '」', async payload => {
        const gameId = String(payload?.sessionId || payload?.latest?.sessionId || '')
        if (!gameId || (await choicesFor(gameId)).disabled.has(owner)) return
        try { await bounded(handler(heardOf(event, gameId, payload)), 'tavern.on(' + event + ')') }
        catch (error) { recordError(gameId, owner, '剧情事件 ' + (PLUGIN_STORY_EVENTS[event] || event), error) }
      }), 'tavern.on()')
    },

    job({ name, title, description, condition, on, needs, member, if: when, run } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !OWN_EVENT_NAME.test(name)) throw new Error('任务名只能用小写字母、数字、点、下划线和连字符，最多 64 个字符')
      const events = on === undefined ? [] : (Array.isArray(on) ? on : [on])
      if (events.some(ev => !Object.hasOwn(PLUGIN_STORY_EVENTS, ev) && !CUSTOM_EVENT.test(String(ev)))) {
        throw new Error('on 只能是 ' + Object.keys(PLUGIN_STORY_EVENTS).join('、') + '，或别的插件的事件「插件名:事件名」')
      }
      const after = needs === undefined ? [] : (Array.isArray(needs) ? needs : [needs])
      if (after.some(need => !CUSTOM_EVENT.test(String(need)))) throw new Error('needs 写成「插件名:任务名」')
      if (!events.length && !after.length) throw new Error('tavern.job() 需要 on 或 needs')
      if (typeof run !== 'function') throw new TypeError('tavern.job() 需要 run 函数')
      if (when !== undefined && typeof when !== 'function') throw new TypeError('tavern.job() 的 if 必须是函数')
      if (member !== undefined && !pluginMember(pluginMemberId(owner, member))) throw new Error('成员 ' + member + ' 还没有用 tavern.member() 注册')
      if (!deps.workflow) throw new Error('当前酒馆不支持任务表')
      const id = 'plugin:' + owner + ':' + name
      const entry = { id, owner, name, title: String(title || name), description: String(description || ''), member: member === undefined ? '' : String(member), needs: after.map(String) }
      const heard = (payload, event) => {
        const value = heardOf(event, payload.gameId, payload)
        if (payload.needs) value.needs = Object.fromEntries(Object.entries(payload.needs).map(([need, output]) => [need.replace(/^plugin:/, ''), structuredClone(output)]))
        return value
      }
      return owned(this, () => {
        const stop = deps.workflow.job({
          id, task: id, name: '插件「' + owner + '」' + entry.title, condition: String(condition || ''),
          on: events, needs: entry.needs.map(need => 'plugin:' + need),
          if: async (payload, event) => {
            if ((await choicesFor(payload.gameId)).disabled.has(owner)) return false
            try { return !when || Boolean(await when(heard(payload, event))) }
            catch (error) { recordError(payload.gameId, owner, '任务 ' + entry.title, error); return false }
          },
          run: async (payload, event) => {
            try { return await bounded(run(heard(payload, event)), 'tavern.job(' + name + ')') }
            catch (error) { recordError(payload.gameId, owner, '任务 ' + entry.title, error); throw error }
          }
        })
        jobs.set(id, entry)
        return () => { stop(); if (jobs.get(id) === entry) jobs.delete(id) }
      }, 'tavern.job()')
    },

    async emit(name, { gameId, data } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !OWN_EVENT_NAME.test(name)) throw new Error('事件名只能用小写字母、数字、点、下划线和连字符，最多 64 个字符')
      const event = owner + ':' + name
      if (!CUSTOM_EVENT.test(event)) throw new Error('插件名 ' + owner + ' 不能用作事件前缀')
      const game = await requireGame(gameId)
      if (data !== undefined && JSON.stringify(data).length > MAX_EVENT_DATA) throw new Error('data 最多 8 KB')
      const now = Date.now(), recent = (ownEvents.get(game.sessionId) || []).filter(at => now - at < 10000)
      if (recent.length >= MAX_OWN_EVENTS) throw new Error('这一局 10 秒内插件事件太多，已暂停发出')
      ownEvents.set(game.sessionId, [...recent, now])
      if (!deps.storyEvents) throw new Error('当前酒馆不支持剧情事件')
      deps.storyEvents.emit(event, { sessionId: game.sessionId, from: owner, ...(data === undefined ? {} : { data: structuredClone(data) }) })
    },

    async getCast({ gameId, turn } = {}) { return (await deps.readCast?.((await requireGame(gameId)).sessionId, positiveTurn(turn))) ?? null },
    async getCastAssets({ gameId } = {}) { return (await deps.readCastAssets?.((await requireGame(gameId)).sessionId)) ?? null },

    castAssetSource({ name, characters } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof characters !== 'function') throw new TypeError('characters 必须是函数')
      return register.call(this, castSources, owner + '\u0000' + name, { owner, name, characters }, 'tavern.castAssetSource()', '角色素材来源 ' + name + ' 已注册')
    },

    async listCardPacks({ gameId } = {}) { return structuredClone((await deps.listCardPacks?.((await requireGame(gameId)).sessionId)) || []) },

    async readCardPackFile({ gameId, pack, path: filePath } = {}) {
      const game = await requireGame(gameId)
      if (typeof pack !== 'string' || typeof filePath !== 'string' || !filePath) throw new TypeError('readCardPackFile 需要 pack 和 path')
      if (!deps.readCardPackFile) throw fail('当前版本不支持素材包', 'TAVERN_PLUGIN_NOT_FOUND')
      return await deps.readCardPackFile(game.sessionId, pack, filePath)
    },

    speechProvider({ id, label, description = '', voices = [], defaultVoice = '', version = '', synthesize, recognize } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (typeof synthesize !== 'function' && typeof recognize !== 'function') throw new TypeError('speechProvider requires synthesize or recognize')
      if ((synthesize !== undefined && typeof synthesize !== 'function') || (recognize !== undefined && typeof recognize !== 'function')) throw new TypeError('speechProvider capabilities must be functions')
      if (!Array.isArray(voices) || voices.some(v => typeof v !== 'string')) throw new TypeError('voices 必须是文本数组')
      if (typeof version !== 'string' || version.length > 40) throw new TypeError('version 必须是不超过 40 字的字符串')
      const key = owner + '/' + id
      const entry = {
        id: key, owner, label: label.trim(), description: String(description).slice(0, 300), voices: voices.slice(0, 200), defaultVoice: String(defaultVoice || ''), version,
        ...(synthesize ? { synthesize: input => bounded(synthesize(input), '配音渠道 ' + key, REPLACEMENT_TIMEOUT_MS).catch(error => { recordError(null, owner, '配音', error); throw error }) } : {}),
        ...(recognize ? { recognize: input => bounded(recognize(input), 'Recognition ' + key, REPLACEMENT_TIMEOUT_MS) } : {})
      }
      return register.call(this, speechProviders, key, entry, 'tavern.speechProvider()', '配音渠道 ' + id + ' 已注册', () => deps.speechProvidersChanged?.())
    },

    imageProvider({ id, label, status, generate, models, presets, registerPreset } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (typeof status !== 'function') throw new TypeError('imageProvider 需要 status 函数')
      if (typeof generate !== 'function') throw new TypeError('imageProvider 需要 generate 函数')
      for (const [k, fn] of [['models', models], ['presets', presets], ['registerPreset', registerPreset]]) if (fn !== undefined && typeof fn !== 'function') throw new TypeError(k + ' 必须是函数')
      const key = owner + '/' + id
      const entry = {
        id: key, owner, label: label.trim(), models, presets, registerPreset,
        status: async (input = {}) => {
          const value = await bounded(Promise.resolve().then(() => status({ ...input })), '生图渠道 ' + key, POOL_TIMEOUT_MS)
          return { ready: value?.ready === true, reason: String(value?.reason || '').slice(0, 200), model: String(value?.model || '').slice(0, 100), maxReferences: Number.isSafeInteger(value?.maxReferences) && value.maxReferences > 0 ? value.maxReferences : 0 }
        },
        generate: input => Promise.resolve().then(() => generate(input)).catch(error => { recordError(null, owner, '生图', error); throw error })
      }
      return register.call(this, imageProviders, key, entry, 'tavern.imageProvider()', '生图渠道 ' + id + ' 已注册')
    },

    async generateImage(input = {}) {
      if (!deps.generateImage) throw fail('当前版本不支持生图', 'TAVERN_PLUGIN_NOT_FOUND')
      const context = await imageContext(this, input)
      return await deps.generateImage(input, await imageCatalog.select(context, input))
    },

    async listImageModels(input = {}) { return imageCatalog.listModels(await imageContext(this, input)) },
    registerImageLibrary(input = {}) { const owner = ownerOf(this); return owned(this, () => imageCatalog.registerLibrary(owner, input), 'tavern.registerImageLibrary()') },
    writingFigureRecords() { return deps.writingFigureRecords?.() === true },

    async saveLinkedRecords({ changes, receipt } = {}, save) {
      const owner = ownerOf(this)
      if (deps.cardScope && (await deps.cardScope().catch(() => null))?.get(owner)) throw fail('卡内插件不能修改素材库人物', 'TAVERN_PLUGIN_SCOPE')
      if (!Array.isArray(changes) || !changes.length || typeof save !== 'function') throw new TypeError('需要人物修改及保存回调')
      const edits = changes.map(linkedRecordChange)
      if (new Set(edits.map(({ packId, figureId }) => JSON.stringify([packId, figureId]))).size !== edits.length) throw new TypeError('同一素材库人物只能修改一次')
      if (!deps.saveLinkedRecords) throw fail('素材库未启用', 'NOT_CONFIGURED')
      return await deps.saveLinkedRecords(edits, receipt, save)
    },

    async listImageCharacters(input = {}) { return imageCatalog.list('characters', await imageContext(this, input), input) },
    async listImageOutfits(input = {}) { return imageCatalog.list('outfits', await imageContext(this, input), input) },

    pricingProvider({ quote } = {}) {
      const owner = ownerOf(this)
      if (typeof quote !== 'function') throw new TypeError('pricingProvider 需要 quote 函数')
      const entry = { owner, quote: selection => bounded(Promise.resolve().then(() => quote(structuredClone(selection))), '价格提供方 ' + owner).catch(error => { recordError(null, owner, '价格', error); throw error }) }
      return register.call(this, pricingProviders, owner, entry, 'tavern.pricingProvider()', '插件 ' + owner + ' 已提供价格')
    },

    async synthesizeSpeech({ gameId, speaker, text, emotion, narration } = {}) {
      const game = await requireGame(gameId)
      if (typeof text !== 'string' || !text.trim()) throw new TypeError('text 必须是非空字符串')
      const result = await deps.synthesizeSpeech?.(game.sessionId, { speaker: typeof speaker === 'string' ? speaker : '', text, emotion: typeof emotion === 'string' ? emotion : 'neutral', narration: narration === true })
      return result?.url ? { url: result.url, mediaType: result.mediaType } : null
    },

    async saveTurnData({ gameId, turn, textVersion, data } = {}) {
      const owner = ownerOf(this), game = await requireGame(gameId), at = positiveTurn(turn)
      const target = deps.currentTarget ? await deps.currentTarget(game.sessionId, at)
        : { key: await deps.currentKey(game.sessionId, at) }
      const key = target?.key
      if (!key) throw fail('这一轮不存在', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
      if (textVersion !== undefined && textVersion !== key) throw fail('textVersion 不是这一轮当前显示的正文版本', 'TAVERN_PLUGIN_STALE_VERSION')
      if (data === undefined) throw new TypeError('data 不能省略；要清除这一轮的数据请传 null')
      await deps.data.saveTurn({ chatId: game.chatId, owner, turn: at, key, messageUid: target.messageUid, data })
      return { turn: at, textVersion: key }
    },

    async readTurnData({ gameId, turn } = {}) {
      const record = await readLatestTurnRecord(gameId, ownerOf(this), positiveTurn(turn), { matchFloor: true })
      return record ? { turn: record.turn, textVersion: record.key, data: structuredClone(record.data) } : null
    },

    async listTurnData({ gameId, turn, textVersion, from = 1, to = turn, limit = 20, cursor } = {}) {
      const owner = ownerOf(this), game = await requireEnabledGame(owner, gameId)
      const first = positiveTurn(from), last = to === 0 && turn === 0 ? 0 : positiveTurn(to)
      if (last !== 0 && last < first) throw new RangeError('to 不能小于 from')
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_TURN_DATA_PAGE) throw new RangeError('limit 必须是 1 至 50 的整数')
      const story = await openPluginStoryRead({ sessionId: game.sessionId, turn, textVersion, turnState, readStoryRevision: deps.readStoryRevision })
      const version = createHash('sha256').update(JSON.stringify([owner, game.sessionId, story.revision, turn, textVersion, first, last])).digest('hex')
      if (cursor !== undefined && (cursor?.version !== version || !Number.isSafeInteger(cursor?.before) || cursor.before <= first || cursor.before > last)) {
        throw staleStoryVersion()
      }
      const ceiling = Math.min(last, story.throughTurn, cursor === undefined ? last : cursor.before - 1)
      const records = ceiling >= first ? (await deps.data.turnsUpTo({ chatId: game.chatId, owner, turn: ceiling })).filter(record => record.turn >= first) : []
      const targets = await deps.currentTargets(game.sessionId, [...new Set(records.map(record => record.turn))])
      const selected = []
      let nextCursor = null
      for (const record of records) {
        const target = targets.get(record.turn)
        if (!record.messageUid || target?.messageUid !== record.messageUid || target.key !== record.key) continue
        if (selected.length === limit) {
          nextCursor = { version, before: selected.at(-1).turn }
          break
        }
        targets.delete(record.turn)
        selected.push({ turn: record.turn, textVersion: record.key, data: structuredClone(record.data) })
      }
      await story.check()
      return { records: selected, nextCursor }
    },

    async publishOutput({ gameId, turn, name, textVersion, value } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !OWN_EVENT_NAME.test(name)) throw new Error('产出名只能用小写字母、数字、点、下划线和连字符，最多 64 个字符')
      const game = await requireGame(gameId), at = positiveTurn(turn)
      const key = await deps.currentKey(game.sessionId, at)
      if (!key) throw fail('这一轮不存在', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
      if (textVersion !== undefined && key !== textVersion) throw fail('产出的正文版本已变化', 'TAVERN_PLUGIN_STALE_VERSION')
      if (value === undefined) throw new TypeError('value 不能省略；要清除请传 null')
      if (JSON.stringify(value).length > MAX_OUTPUT) throw new Error('产出最多 64 KB')
      await deps.data.saveTurn({ chatId: game.chatId, owner: outputOwner(owner, name), turn: at, key, data: value })
      return { turn: at, textVersion: key }
    },

    async readOutput({ gameId, turn, plugin, name } = {}) {
      if (typeof plugin !== 'string' || !plugin || typeof name !== 'string' || !name) throw new TypeError('readOutput 需要 plugin 和 name')
      const record = await readLatestTurnRecord(gameId, outputOwner(plugin, name), turn === undefined ? Number.MAX_SAFE_INTEGER : positiveTurn(turn))
      return record ? { plugin, name, turn: record.turn, textVersion: record.key, value: structuredClone(record.data) } : null
    },

    async saveGameData({ gameId, data } = {}) {
      const owner = ownerOf(this), game = await requireGame(gameId)
      if (data === undefined) throw new TypeError('data 不能省略；要清除请传 null')
      await deps.data.saveGame({ chatId: game.chatId, owner, data })
    },

    async readGameData({ gameId } = {}) {
      const owner = ownerOf(this), game = await deps.resolveGame(gameIdOf(gameId))
      if (!game) return writingPreparation.has(owner) ? { enabled: false } : null
      const saved = await deps.data.readGame({ chatId: game.chatId, owner })
      if (saved !== null) return saved
      if (writingPreparation.has(owner)) {
        const defaultOn = await deps.writingPreparationDefaultForGame?.(game.sessionId)
        return { enabled: defaultOn === true }
      }
      return null
    },

    async getGuideQueue({ gameId } = {}) {
      const game = await requireGame(gameId)
      if (typeof deps.getGuideQueue !== 'function') throw new Error('当前 Tavern 不支持共享 Guide 队列')
      return await deps.getGuideQueue(game.sessionId)
    },

    // The bundled director can carry its observed queue and abort signal to the save.
    async setGuideQueue({ gameId, items, expectedUsed } = {}, directorGuard) {
      const game = await requireGame(gameId)
      if (typeof deps.setGuideQueue !== 'function') throw new Error('当前 Tavern 不支持共享 Guide 队列')
      const guard = directorGuard && ownerOf(this) === 'dsh-tavern-story-director' ? directorGuard : undefined
      return await deps.setGuideQueue(game.sessionId, items, { expectedUsed, ...guard })
    },

    async editGuideQueue({ gameId, turn, textVersion, action, position, text, items } = {}, directorGuard) {
      const game = await requireGame(gameId)
      if (typeof deps.editGuideQueue !== 'function') throw new Error('当前 Tavern 不支持按操作编辑共享 Guide 队列')
      const anchor = turn === undefined && textVersion === undefined ? undefined : { turn, textVersion }
      const guard = directorGuard && ownerOf(this) === 'dsh-tavern-story-director' ? directorGuard : undefined
      return await deps.editGuideQueue(game.sessionId, { action, position, text, items }, anchor, guard)
    },

    async savePluginData({ data } = {}) {
      const owner = ownerOf(this)
      if (!deps.pluginData) throw new Error('当前 Tavern 不支持插件数据')
      await deps.pluginData.save(owner, data)
    },
    ...(deps.pluginData?.update ? {
      async updatePluginData(update) {
        const owner = ownerOf(this)
        if (typeof update !== 'function') throw new TypeError('updatePluginData 需要更新函数')
        return await deps.pluginData.update(owner, update)
      }
    } : {}),
    getPluginDataLimits() { return { maxBytes: MAX_PLUGIN_DATA } },
    async readPluginData() { const owner = ownerOf(this); return deps.pluginData ? deps.pluginData.read(owner) : null },

    async listGenerationPresets() {
      ownerOf(this)
      if (!deps.generationPresets) throw new Error('当前 Tavern 不支持共享预设')
      return deps.generationPresets.list()
    },

    async readGenerationPreset({ id, gameId } = {}) {
      ownerOf(this)
      if (!deps.generationPresets) throw new Error('当前 Tavern 不支持共享预设')
      if (id === undefined) {
        id = await deps.generationPresets.currentId((await requireGame(gameId)).sessionId)
        if (!id) throw new Error('本局未绑定宿主预设，请在本局应用一个预设或选择指定预设')
      }
      if (typeof id !== 'string' || id.trim() === '') throw new TypeError('共享预设标识无效')
      return deps.generationPresets.read(id)
    },

    gameSettings(input) {
      const owner = ownerOf(this)
      return register.call(this, gameSettingDefs, owner, { owner, ...normalizeGameSettings(input) }, 'tavern.gameSettings()', '插件 ' + owner + ' 已声明过本局配置项')
    },

    async notifyGameSettings({ gameId } = {}) {
      const owner = ownerOf(this)
      if (!gameSettingDefs.has(owner)) return
      const game = await requireGame(gameId)
      await guardScope(owner, { gameId: game.sessionId })
      deps.settingsChanged?.(game.sessionId, owner)
    },

    async getGameSettings({ gameId, raw = false } = {}) {
      const owner = ownerOf(this), entry = gameSettingDefs.get(owner)
      if (!entry) return {}
      const stored = (await deps.data.readSettings((await requireGame(gameId)).chatId)).values[owner]
      return raw === true ? settingOverrides(entry, stored) : settingValues(entry, stored)
    },

    async getTurn({ gameId, turn } = {}) {
      const material = await readableTurn(gameId, turn, this)
      if (!material) return null
      await deps.media.issue(material.chatId, material.turn, material.key)
      return await snapshotOf(material)
    },

    async getTurnState({ gameId } = {}) { return await turnState(gameId) },
    async getReplyPrefix({ gameId, turn } = {}) {
      const game = await requireGame(gameId)
      const at = turn === undefined ? undefined : positiveTurn(turn)
      return String((await deps.readReplyPrefix?.(game.sessionId, at)) ?? '')
    },
    async getDefaultPlayerName() { return String(await deps.readDefaultPlayerName() || '').trim() || '你' },
    async getPlayerName({ gameId } = {}) { return String(await deps.readPlayerName((await requireGame(gameId)).sessionId) || '').trim() || '你' },

    async setDefaultPlayerName({ playerName } = {}) {
      const name = playerNameOf(playerName)
      await requireGlobal(this, '卡内插件不能修改全局默认玩家称呼')
      return await deps.writeDefaultPlayerName(name)
    },

    async setPlayerName({ gameId, playerName } = {}) {
      const game = await requireGame(gameId), name = playerNameOf(playerName)
      const activity = await deps.readActivity?.(game.sessionId)
      if (activity?.generating || activity?.settling) throw fail('请等待正文生成和后台结算完成后再修改玩家称呼', 'TAVERN_PLUGIN_BUSY')
      return await deps.writePlayerName(game.sessionId, name)
    },

    async publishState({ gameId, name, data } = {}) {
      const owner = ownerOf(this), id = gameIdOf(gameId)
      const game = (await deps.resolveGame?.(id)) || (await deps.resolveGalleryContext?.(id))
      if (!game) throw fail('这一局不存在或不是酒馆对话', 'TAVERN_PLUGIN_NOT_FOUND')
      if (await accessScope(owner) && !game.chatId) throw fail('卡内插件只能在游玩对话中发布状态', 'TAVERN_PLUGIN_SCOPE')
      sectionName(name)
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      const json = data === undefined ? 'null' : JSON.stringify(data)
      if (json === undefined || json.length > MAX_PUBLISHED_STATE) throw new Error('data 必须是不超过 256 KB 的 JSON 值')
      const key = game.sessionId + '\u0000' + owner + '\u0000' + name
      publishedStates.delete(key); publishedStates.set(key, JSON.parse(json))
      if (publishedStates.size > MAX_PUBLISHED_ENTRIES) publishedStates.delete(publishedStates.keys().next().value)
      try { deps.publishState?.(game.sessionId, owner, name) } catch {}
    },

    async versionSignal({ gameId, turn, textVersion } = {}) {
      const owner = ownerOf(this), game = await requireGame(gameId), at = positiveTurn(turn)
      if (typeof textVersion !== 'string' || !textVersion) throw new TypeError('textVersion 必须是 onTurnSettled 或 getTurn 给出的值')
      if (await deps.currentKey(game.sessionId, at) !== textVersion) return taskExecution.staleSignal()
      const watch = taskExecution.watchVersion(game.sessionId, at, textVersion, owner)
      owned(this, () => () => watch.release(), 'tavern.versionSignal()')
      return watch.controller.signal
    },

    async getCardContext({ gameId, turn } = {}) { return await deps.readCardContext(await requireTurn(gameId, turn, this)) },
    async getStorySettingPrefix({ gameId } = {}) { return (await deps.readStorySettingPrefix?.((await requireGame(gameId)).sessionId)) ?? '' },
    async getRequestContext({ gameId, turn } = {}) { return structuredClone((await deps.readRequestContext?.((await requireGame(gameId)).sessionId, positiveTurn(turn))) ?? null) },

    // Name-only figure references, using the same installed catalogue as a game stage lease.
    async resolveStageFigures({gameId, names} = {}) {
      if (!Array.isArray(names) || names.length > 24 || names.some(name => typeof name !== 'string' || !name.trim() || name.length > 40)) {
        throw new TypeError('最多可查找 24 个人物，每个名字须为 1–40 字')
      }
      const game = await requireGame(gameId)
      const cardPath = await deps.cardPathOf?.(game.sessionId)
      return (await deps.resolveStageFigures?.(names.map(name => name.trim()), cardPath)) ?? names.map(() => null)
    },

    // The stage lease's own voice language, without a voice handle or the generic fallback.
    async getStageVoiceLanguage(options) { return stageVoiceLanguage(options) },

    // `names`: the people the line may name (a game's whole table); the reading dictionary's entries for them join the rules.
    async getStageVoicePrompt({ names, ...options } = {}) {
      if (names !== undefined && (!Array.isArray(names) || names.length > 24 || names.some(name => typeof name !== 'string' || !name.trim() || name.length > 40))) {
        throw new TypeError('names 最多 24 个名字，每个须为 1–40 字')
      }
      const language = await stageVoiceLanguage(options)
      if (language === null) return null
      const rules = language === 'ja' ? JAPANESE_STAGE_VOICE_INSTRUCTIONS : VOICE_TEXT_INSTRUCTIONS
      const readings = names?.length ? await deps.voiceNameReadings(names.map(name => name.trim()), language) : []
      return { language, instructions: readings.length ? rules + '\n' + nameReadingInstruction(readings) : rules }
    },

    async getCard({ gameId } = {}) {
      const card = await deps.readCard((await requireGame(gameId)).sessionId)
      if (!card) return null
      const { path: _where, ...data } = structuredClone(card)
      return data
    },

    async getGameCardId({ gameId } = {}) { return (await deps.cardPathOf?.((await requireGame(gameId)).sessionId)) ?? null },
    async getCardImage({ gameId } = {}) { return (await deps.readCardImage?.((await requireGame(gameId)).sessionId)) ?? null },

    async readCharacterDesign({ gameId, name } = {}) {
      const game = await requireGame(gameId)
      if (name !== undefined && (typeof name !== 'string' || name.length > 200)) throw new TypeError('name 必须是不超过 200 字的文本')
      if (typeof deps.readCharacterDesign !== 'function') throw fail('当前版本不支持人物档案与世界书查询接口', 'TAVERN_PLUGIN_NOT_FOUND')
      const result = await deps.readCharacterDesign(game.sessionId, typeof name === 'string' && name.trim() ? { name: name.trim() } : {})
      if (result?.ok !== true) throw new Error(String(result?.error || '人物档案读取失败'))
      return structuredClone(result)
    },

    async getCharacterDesigns({ gameId } = {}) { return structuredClone(await deps.readCharacterDesigns((await requireGame(gameId)).sessionId)) },

    async saveCharacterDesign({ gameId, name, aliases, identity, personality, appearance, speechStyle, narrativeRole } = {}) {
      const game = await requireEnabledGame(ownerOf(this), gameId)
      if (aliases !== undefined && (!Array.isArray(aliases) || aliases.some(a => typeof a !== 'string'))) throw new TypeError('aliases 必须是文本数组')
      const result = await deps.saveCharacterDesign(game.sessionId, { name, ...(aliases ? { aliases } : {}), identity, personality, appearance, speechStyle, narrativeRole })
      if (result?.ok !== true) throw new Error(String(result?.error || '人物设计保存失败'))
      return { name: result.name, created: Boolean(result.created), ...(result.worldbook ? { worldbook: structuredClone(result.worldbook) } : {}) }
    },

    async removeCharacterDesign({ gameId, name } = {}) {
      const game = await requireEnabledGame(ownerOf(this), gameId)
      if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new TypeError('name 必须是非空且不超过 200 字的文本')
      if (typeof deps.removeCharacterDesign !== 'function') throw fail('当前版本不支持人物档案删除接口', 'TAVERN_PLUGIN_NOT_FOUND')
      const result = await deps.removeCharacterDesign(game.sessionId, name.trim())
      return { name: String(result?.name || name.trim()), worldbookRemoved: Boolean(result?.worldbookRemoved), worldbookEdited: Boolean(result?.worldbookEdited) }
    },

    async listCards() {
      const scope = await accessScope(ownerOf(this))
      return (await deps.listCards()).filter(c => !scope || scope.cards.includes(c.path)).map(card => ({
        id: card.path, name: card.name, fileName: String(card.path).split('/').pop(),
        imageUrl: card.hasImage ? '/api/dsh-tavern/card-image?path=' + encodeURIComponent(card.path) : '',
        script: card.script ? { title: card.script.title } : null,
        group: card.group || '', starred: Boolean(card.starred), error: card.readError || ''
      }))
    },

    async listGames({ includeWorkbench = false } = {}) {
      if (typeof deps.listGames !== 'function') throw fail('当前版本不支持列出游玩局', 'TAVERN_PLUGIN_NOT_FOUND')
      if (typeof includeWorkbench !== 'boolean') throw new TypeError('includeWorkbench 必须是布尔值')
      const scope = await accessScope(ownerOf(this))
      return (await deps.listGames({ includeWorkbench }))
        .filter(game => !scope || (game.card && scope.cards.includes(game.card)))
        .map(game => structuredClone(game))
    },

    async exportGameMarkdown({ gameId, title } = {}) {
      if (typeof deps.exportGameMarkdown !== 'function') throw fail('当前版本不支持导出对话 Markdown', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      if (title !== undefined && typeof title !== 'string') throw new TypeError('title 必须是字符串')
      return structuredClone(await deps.exportGameMarkdown(game.sessionId, title))
    },

    async exportGameSave({ gameId, images = true } = {}) {
      await requireGlobal(this, '导出完整存档仅向全局插件开放')
      if (typeof deps.exportGameSave !== 'function') throw fail('当前版本不支持导出完整存档', 'TAVERN_PLUGIN_NOT_FOUND')
      if (typeof images !== 'boolean') throw new TypeError('images 必须是布尔值')
      const game = await requireGame(gameId)
      const exported = await deps.exportGameSave(game.sessionId, { images })
      return {
        filename: String(exported.filename || 'game.dshsave'),
        buffer: Buffer.from(exported.buffer),
        bytes: Number(exported.bytes) || exported.buffer.length,
        revisions: Number(exported.revisions) || 0,
        images: Number(exported.images) || 0,
      }
    },

    async readTranscript({ gameId, from, to } = {}) {
      if (typeof deps.readTranscript !== 'function') throw fail('当前版本不支持读取原始对话记录', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const first = from === undefined ? 1 : positiveTurn(from)
      const last = to === undefined ? first + 99 : positiveTurn(to)
      if (last < first) throw new Error('to 不能小于 from')
      const result = await deps.readTranscript(game.sessionId, first, Math.min(last, first + 99))
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async getTimeline({ gameId } = {}) {
      if (typeof deps.getTimeline !== 'function') throw fail('当前版本不支持读取时间线版本信息', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const result = await deps.getTimeline(game.sessionId)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readModelRequests({ gameId, turn } = {}) {
      if (typeof deps.readModelRequests !== 'function') throw fail('当前版本不支持读取模型请求日志', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const wanted = turn === undefined ? undefined : positiveTurn(turn)
      const result = await deps.readModelRequests(game.sessionId, wanted)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readWorldbookRecall({ gameId, turn } = {}) {
      if (typeof deps.readWorldbookRecall !== 'function') throw fail('当前版本不支持读取世界书召回日志', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const wanted = turn === undefined ? undefined : positiveTurn(turn)
      const result = await deps.readWorldbookRecall(game.sessionId, wanted)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readGameSnapshot({ gameId } = {}) {
      if (typeof deps.readGameSnapshot !== 'function') throw fail('当前版本不支持读取本局快照', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const result = await deps.readGameSnapshot(game.sessionId)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readRegexComposition({ gameId } = {}) {
      if (typeof deps.readRegexComposition !== 'function') throw fail('当前版本不支持读取组合正则', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const result = await deps.readRegexComposition(game.sessionId)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readRegexLibrary() {
      await requireGlobal(this, '全局正则库仅向全局插件开放')
      if (typeof deps.readRegexLibrary !== 'function') throw fail('当前版本不支持读取全局正则库', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(await deps.readRegexLibrary())
    },

    async readDisplayRuntime({ gameId, turn } = {}) {
      if (typeof deps.readDisplayRuntime !== 'function') throw fail('当前版本不支持读取前端显示运行捕获', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireGame(gameId)
      const wanted = turn === undefined ? undefined : positiveTurn(turn)
      const result = await deps.readDisplayRuntime(game.sessionId, wanted)
      if (!result) throw fail('这一局不存在', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(result)
    },

    async readRuntimeHealth() {
      await requireGlobal(this, '运行健康报告仅向全局插件开放')
      if (typeof deps.readRuntimeHealth !== 'function') throw fail('当前版本不支持读取运行健康报告', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(await deps.readRuntimeHealth())
    },

    async validateCard({ card } = {}) {
      if (typeof deps.validateCard !== 'function') throw fail('当前版本不支持校验人物卡', 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(await deps.validateCard(cardIdOf(card)))
    },

    async listWorldbooks() {
      if (typeof deps.worldBooks?.list !== 'function') throw fail('当前版本不支持读取世界书目录', 'TAVERN_PLUGIN_NOT_FOUND')
      const scope = await accessScope(ownerOf(this))
      const catalog = await deps.worldBooks.list()
      const standalone = scope ? [] : (Array.isArray(catalog?.standalone) ? catalog.standalone : [])
      const embedded = (Array.isArray(catalog?.embedded) ? catalog.embedded : [])
        .filter(book => !scope || (book.cardPath && scope.cards.includes(book.cardPath)))
      return structuredClone([...standalone, ...embedded])
    },

    async readWorldbook({ path: bookPath, card } = {}) {
      if (typeof deps.worldBooks?.read !== 'function') throw fail('当前版本不支持读取世界书', 'TAVERN_PLUGIN_NOT_FOUND')
      const cardRef = typeof card === 'string' && card.trim() ? card.trim() : ''
      const rawPath = typeof bookPath === 'string' && bookPath.trim() ? bookPath.trim() : ''
      if (!cardRef && !rawPath) throw new TypeError('需要提供 path（世界书路径）或 card（人物卡 id）')
      if (cardRef || rawPath.startsWith('cards/')) {
        const targetCard = cardRef || rawPath
        await guardScope(ownerOf(this), { card: targetCard })
        const record = await deps.worldBooks.read({ kind: 'card', cardPath: targetCard })
        if (!record) throw fail('世界书不存在：' + targetCard, 'TAVERN_PLUGIN_NOT_FOUND')
        return structuredClone(record)
      }
      await requireGlobal(this, '独立世界书仅向全局插件开放')
      const record = await deps.worldBooks.read({ kind: 'standalone', path: rawPath })
      if (!record) throw fail('世界书不存在：' + rawPath, 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(record)
    },

    async updateWorldbook({ path: bookPath, card, operations, name, description, expectedRevision } = {}) {
      if (typeof deps.worldBooks?.update !== 'function') throw fail('当前版本不支持修改世界书', 'TAVERN_PLUGIN_NOT_FOUND')
      const cardRef = typeof card === 'string' && card.trim() ? card.trim() : ''
      const rawPath = typeof bookPath === 'string' && bookPath.trim() ? bookPath.trim() : ''
      if (!cardRef && !rawPath) throw new TypeError('需要提供 path（世界书路径）或 card（人物卡 id）')
      if (operations !== undefined && (!Array.isArray(operations) || operations.length > MAX_CARD_OPERATIONS)) {
        throw new TypeError('operations 必须是最多 ' + MAX_CARD_OPERATIONS + ' 项的数组')
      }
      if (name !== undefined && typeof name !== 'string') throw new TypeError('name 必须是字符串')
      if (description !== undefined && typeof description !== 'string') throw new TypeError('description 必须是字符串')
      if ((!Array.isArray(operations) || !operations.length) && name === undefined && description === undefined) {
        throw new TypeError('需要提供至少一项 operations，或提供 name / description')
      }
      const request = {
        ...(Array.isArray(operations) ? { operations: structuredClone(operations) } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
      }
      if (cardRef || rawPath.startsWith('cards/')) {
        const targetCard = cardRef || rawPath
        await guardScope(ownerOf(this), { card: targetCard })
        return structuredClone(await deps.worldBooks.update({ kind: 'card', cardPath: targetCard }, request, expectedRevision))
      }
      await requireGlobal(this, '独立世界书仅向全局插件开放')
      return structuredClone(await deps.worldBooks.update({ kind: 'standalone', path: rawPath }, request, expectedRevision))
    },

    async listScriptSources() {
      await requireGlobal(this, '剧本库仅向全局插件开放')
      return await deps.scriptLibrary.listSourceTitles()
    },

    async listPresets({ gameId } = {}) {
      await requireGlobal(this, '预设库仅向全局插件开放')
      if (typeof deps.presetCatalog !== 'function') return { presets: [], gamePresetPath: '', gamePresetTitle: '' }
      const sessionId = gameId !== undefined && gameId !== '' ? (await requireGame(gameId)).sessionId : ''
      return structuredClone(await deps.presetCatalog(sessionId))
    },

    async searchScriptSource({ path: filePath, query = '', limit = 8, selection = 'candidates' } = {}) {
      await requireGlobal(this, '剧本库仅向全局插件开放')
      if (typeof filePath !== 'string' || !filePath) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      if (typeof query !== 'string' || query.length > 2000) throw new TypeError('query 需要是不超过 2000 字的文本')
      if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new RangeError('limit 必须是 1–12 的整数')
      if (selection !== 'candidates' && selection !== 'best-match') throw new TypeError('selection 必须是 candidates 或 best-match')
      return await deps.scriptLibrary.searchSource({ path: filePath, query, limit, selection })
    },

    async getScriptSourceInfo({ path: filePath } = {}) {
      await requireGlobal(this, '剧本库仅向全局插件开放')
      if (!deps.scriptLibrary?.inspectSource) throw fail('当前版本不支持剧本库信息读取', 'TAVERN_PLUGIN_NOT_FOUND')
      if (typeof filePath !== 'string' || !filePath) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      return await deps.scriptLibrary.inspectSource({ path: filePath })
    },

    async readScriptRange({ path: filePath, start = 0, count = 8 } = {}) {
      await requireGlobal(this, '剧本库仅向全局插件开放')
      if (!deps.scriptLibrary?.readSourceRange) throw fail('当前版本不支持剧本库顺序读取', 'TAVERN_PLUGIN_NOT_FOUND')
      if (typeof filePath !== 'string' || !filePath) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      if (!Number.isInteger(start) || start < 0) throw new RangeError('start 必须是不小于 0 的整数')
      if (!Number.isInteger(count) || count < 1 || count > 20) throw new RangeError('count 必须是 1–20 的整数')
      return await deps.scriptLibrary.readSourceRange({ path: filePath, start, count })
    },

    async readCardRaw({ card } = {}) {
      const raw = await deps.readCardRaw(cardIdOf(card))
      if (!raw) throw fail('人物卡不存在：' + card, 'TAVERN_PLUGIN_NOT_FOUND')
      return structuredClone(raw)
    },

    async updateCardRaw({ card, operations, expectedRevision } = {}) {
      const owner = ownerOf(this), id = cardIdOf(card)
      if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) throw new TypeError('expectedRevision 必须是 cardRevision 返回的数字')
      if (!Array.isArray(operations) || !operations.length || operations.length > MAX_CARD_OPERATIONS) throw new TypeError('operations 需要 1–' + MAX_CARD_OPERATIONS + ' 项')
      const plain = operations.map((op, index) => {
        const label = 'operations[' + index + ']'
        if (!op || typeof op !== 'object' || !['set', 'delete'].includes(op.op)) throw new TypeError(label + '.op 必须是 set 或 delete')
        if (typeof op.path !== 'string' || !op.path.startsWith('/')) throw new TypeError(label + '.path 必须是以 / 开头的 JSON Pointer')
        if (op.op === 'delete') return { op: 'delete', path: op.path }
        if (op.value === undefined) throw new TypeError(label + '.value 不能省略')
        const json = JSON.stringify(op.value)
        if (json === undefined || json.length > MAX_CARD_VALUE) throw new TypeError(label + '.value 必须是不超过 2 MB 的 JSON 值')
        return { op: 'set', path: op.path, value: JSON.parse(json) }
      })
      try {
        const result = await deps.updateCardRaw(id, plain, owner, expectedRevision === undefined ? {} : { expectedRevision })
        return typeof result === 'object' && result ? { changed: result.changed === true, revision: result.revision } : { changed: result === true }
      } catch (error) {
        if (error?.code === 'REVISION_CONFLICT') error.code = 'TAVERN_PLUGIN_REVISION_CONFLICT'
        throw error
      }
    },

    async cardRevision({ card } = {}) { return await deps.cardRevision(cardIdOf(card)) },

    async setCastImage({ card, name, slot, data } = {}) {
      if (!(data instanceof Uint8Array)) throw new TypeError('data 必须是 Uint8Array 或 Buffer')
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setImage({ cardPath, name, slot, bytes: Buffer.from(data) }))
    },
    async removeCastImage({ card, name, slot } = {}) { await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.removeImage({ cardPath, name, slot })) },
    async setCastCharacter({ card, name, rename, aliases } = {}) { await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setCharacter({ cardPath, name, rename, aliases })) },
    async setCastVoice({ card, name, provider, voice } = {}) { await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setVoice({ cardPath, name, provider, voice })) },
    async removeCastCharacter({ card, name } = {}) { await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.removeCharacter({ cardPath, name })) },

    async saveCardPack({ card, id, format = '', title = '', files } = {}) {
      const cardPath = cardIdOf(card)
      if (!Array.isArray(files) || !files.length || files.length > MAX_PACK_FILES) throw new TypeError('files 需要 1–' + MAX_PACK_FILES + ' 个 { path, data }')
      if (typeof format !== 'string' || typeof title !== 'string') throw new TypeError('format、title 必须是字符串')
      return await deps.saveCardPack(cardPath, { id, format, title, files: files.map(f => ({ path: f?.path, data: f?.data })) })
    },
    async removeCardPack({ card, id } = {}) { return await deps.removeCardPack(cardIdOf(card), String(id || '')) },

    beforeCardImport({ id, transform } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof transform !== 'function') throw new TypeError('beforeCardImport 需要 transform 函数')
      const key = owner + '/' + id
      return register.call(this, cardImportTransforms, key, { owner, transform }, 'tavern.beforeCardImport()', '导入前处理 ' + key + ' 已注册')
    },

    cardImporter({ id, label, extensions, convert, imported } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (!Array.isArray(extensions) || !extensions.length || extensions.length > 10) throw new TypeError('extensions 需要 1–10 个扩展名')
      const list = extensions.map(item => String(item || '').toLowerCase())
      for (const item of list) {
        if (!CARD_EXTENSION.test(item)) throw new Error('扩展名要写成 .xxx 的形式：' + item)
        if (NATIVE_CARD_EXTENSIONS.has(item)) throw new Error(item + ' 由 Tavern 自己导入，插件不能接管')
        const taken = Array.from(cardImporters.values()).find(e => e.extensions.includes(item))
        if (taken) throw new Error(item + ' 已由插件 ' + taken.owner + ' 导入')
      }
      if (typeof convert !== 'function') throw new TypeError('cardImporter 需要 convert 函数')
      if (imported !== undefined && typeof imported !== 'function') throw new TypeError('imported 必须是函数')
      return register.call(this, cardImporters, owner + '/' + id, { owner, id, label: label.trim(), extensions: [...new Set(list)], convert, imported }, 'tavern.cardImporter()', '导入器 ' + id + ' 已注册')
    },

    workbenchTask({ id, label, description = '', order = 100, intro = '', inherit = {}, system = '', tools, modeTab } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim()) throw new TypeError('label 必须是非空字符串')
      if (typeof description !== 'string') throw new TypeError('description 必须是字符串')
      if (!Number.isFinite(order)) throw new TypeError('order 必须是有限数值')
      textOrFunction(intro); textOrFunction(system)
      if (!isPlainObj(inherit)) throw new TypeError('inherit 必须是对象')
      const sources = { persona: true, cardReference: true, workspace: true, memory: true }
      for (const [k, enabled] of Object.entries(inherit)) {
        if (!Object.hasOwn(sources, k) || typeof enabled !== 'boolean') throw new TypeError('无效的 inherit 设置：' + k)
        sources[k] = enabled
      }
      const key = owner + '/' + id
      return register.call(this, workbenchTaskEntries, key, {
        owner, id, label: label.trim(), description: description.trim(), order, intro,
        inherit: Object.freeze(sources), system,
        tools: tools === undefined || typeof tools === 'function' ? tools : workbenchToolNames(tools),
        modeTab: workbenchModeTab(owner, modeTab, order)
      }, 'tavern.workbenchTask()', '工作台任务 ' + key + ' 已注册')
    },

    toolNetwork({ name, capability = 'search' } = {}) {
      if (typeof name !== 'string' || !DSH_TOOL_NAME.test(name) || reservedToolNames.has(name) || name === 'web_fetch' || deps.isControlledTool?.(name)) throw new TypeError('toolNetwork 只能声明插件自己的工具')
      if (!['search', 'fetch'].includes(capability)) throw new TypeError('capability 只能是 search 或 fetch')
      return register.call(this, toolNetworks, name, { owner: ownerOf(this), capability }, 'tavern.toolNetwork()', '工具 ' + name + ' 的联网能力已被声明')
    },

    toolModes({ name, modes, instruction } = {}) {
      if (typeof name !== 'string' || !name || deps.isControlledTool?.(name)) throw new TypeError('toolModes 只能设置插件自己注册的工具')
      assertToolModesList(modes)
      if (instruction !== undefined) textOrFunction(instruction)
      return register.call(this, toolScopes, name, { owner: ownerOf(this), name, modes: [...new Set(modes)], text: instruction }, 'tavern.toolModes()', '工具 ' + name + ' 的可见范围已被设置')
    },

    toolSkills({ name, skills } = {}) {
      if (typeof name !== 'string' || !name || deps.isControlledTool?.(name)) throw new TypeError('toolSkills 只能设置插件自己注册的工具')
      assertToolSkillsList(skills)
      return register.call(this, toolSkillGates, name, { owner: ownerOf(this), skills: [...new Set(skills)] }, 'tavern.toolSkills()', '工具 ' + name + ' 的解锁 Skill 已被设置')
    },

    registerTool({ name, description, parameters, output, execute, timeoutMs, modes, instruction, skills, network, when, settlementResult } = {}) {
      if (typeof name !== 'string' || !DSH_TOOL_NAME.test(name) || reservedToolNames.has(name) || name === 'web_fetch' || deps.isControlledTool?.(name)) throw new TypeError('registerTool 只能注册插件自己的工具')
      if (typeof execute !== 'function') throw new TypeError('execute 必须是函数')
      if (settlementResult !== undefined && typeof settlementResult !== 'function') throw new TypeError('settlementResult 必须是函数')
      if (when !== undefined && typeof when !== 'function') throw new TypeError('when 必须是函数')
      if (instruction !== undefined && modes === undefined) throw new TypeError('声明 instruction 时必须同时提供 modes')
      if (modes !== undefined) assertToolModesList(modes)
      if (instruction !== undefined) textOrFunction(instruction)
      if (skills !== undefined) assertToolSkillsList(skills)
      if (network !== undefined && !['search', 'fetch'].includes(network)) throw new TypeError('network 只能是 search 或 fetch')
      const owner = ownerOf(this)
      const wrappedExecute = async (args, execCtx) => {
        const capture = settlementResult && await foregroundPluginResults?.begin(execCtx, owner, settlementResult)
        if (settlementResult) execCtx?.signal?.throwIfAborted?.()
        const result = await execute(args, capture ? { ...execCtx, foreground: capture.context } : execCtx)
        const gameId = execCtx?.gameId || execCtx?.agent?.session?.id
        const output = await extractToolInlineCards(owner, gameId, result)
        capture?.complete()
        return output
      }
      const definition = {
        name, ...(description !== undefined ? { description } : {}), ...(parameters !== undefined ? { parameters } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        output: output || { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text: String(text || '') }] },
        execute: wrappedExecute
      }
      const toolOptions = when ? { when } : undefined
      const directTools = deps.tools || this.ctx?.tools
      return owned(this, () => {
        const disposers = []
        const rollback = () => { while (disposers.length) try { disposers.pop()() } catch {} }
        const bind = (map, value, dup) => { if (map.has(name)) throw new Error(dup); map.set(name, value); disposers.push(() => map.delete(name)) }
        try {
          if (modes !== undefined) bind(toolScopes, { owner, name, modes: [...new Set(modes)], text: instruction, ...(when ? { when } : {}) }, '工具 ' + name + ' 的可见范围已被设置')
          if (skills !== undefined) bind(toolSkillGates, { owner, skills: [...new Set(skills)] }, '工具 ' + name + ' 的解锁 Skill 已被设置')
          if (network !== undefined) bind(toolNetworks, { owner, capability: network }, '工具 ' + name + ' 的联网能力已被声明')
          if (typeof deps.tools?.register === 'function') {
            const off = deps.tools.register(definition, toolOptions)
            if (typeof off === 'function') disposers.push(off)
          } else if (typeof deps.ctx?.inject === 'function') {
            const fork = deps.ctx.inject(['tools'], scoped => {
              if (typeof scoped?.tools?.register !== 'function') return
              const off = scoped.tools.register(definition, toolOptions)
              if (typeof scoped.effect === 'function' && typeof off === 'function') scoped.effect(() => off)
            })
            disposers.push(() => fork?.dispose?.())
          } else if (typeof directTools?.register === 'function') {
            const off = directTools.register(definition, toolOptions)
            if (typeof off === 'function') disposers.push(off)
          }
        } catch (err) { rollback(); throw err }
        return rollback
      }, 'tavern.registerTool()')
    },

    registerDynamicTool({ name, description, when, execute } = {}) {
      if (typeof name !== 'string' || !name.trim() || name.length > 64) throw new TypeError('registerDynamicTool 需要有效的模块名 name')
      if (typeof execute !== 'function') throw new TypeError('execute 必须是函数')
      if (when !== undefined && typeof when !== 'function') throw new TypeError('when 必须是函数')
      const owner = ownerOf(this)
      const modName = name.trim()
      const key = owner + '\u0000' + modName
      const directTools = deps.tools || this.ctx?.tools

      async function entriesForGame(gameId) {
        if (!dynamicTools.size) return []
        const choices = await choicesFor(gameId)
        return Array.from(dynamicTools.values()).filter(entry => !choices.disabled.has(entry.owner))
      }

      function ensureBuiltinInvokeTool() {
        if (disposeInvokeTool) return
        const toolName = 'invoke_tool'
        const whenFn = async ({ agent, signal } = {}) => {
          if (signal?.aborted) return false
          const gameId = agent?.session?.id
          if (!gameId) return false
          const active = await entriesForGame(gameId)
          if (!active.length) return false
          for (const entry of active) {
            if (!entry.when) return true
            try {
              if (await entry.when({ gameId, agent, signal })) return true
            } catch {}
          }
          return false
        }
        const definition = {
          name: toolName,
          description: '万能工具分发器（全游戏统一入口）：用于调用当前场景已激活的非常驻工具模块（[dynamic_tool]），传入 module 名称与 params 参数对象。',
          parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['module'],
            properties: {
              module: { type: 'string', description: '当前场景已激活的非常驻工具模块名（见上下文 [dynamic_tool] 说明）' },
              params: { type: 'object', description: '传给该模块的参数对象' }
            }
          },
          timeoutMs: 600000,
          output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text: String(text || '') }] },
          async execute(args = {}, execCtx = {}) {
            const gameId = String(execCtx?.agent?.session?.id || '').trim()
            if (!gameId) throw new Error('无法定位当前对局')
            const requested = String(args.module || '').trim()
            const active = await entriesForGame(gameId)
            const target = active.find(entry => entry.name === requested)
            if (!target) {
              const available = active.map(entry => entry.name).join('、') || '无'
              return `当前对局未找到模块「${requested || '空'}」（当前可用模块：${available}）。`
            }
            if (target.when) {
              const allowed = await target.when({ gameId, agent: execCtx?.agent, signal: execCtx?.signal })
              if (!allowed) return `模块「${requested}」当前未满足触发条件，暂不可用。`
            }
            const params = args.params && typeof args.params === 'object' ? args.params : {}
            const result = await target.execute(params, { ...execCtx, gameId })
            const unwrapped = await extractToolInlineCards(target.owner, gameId, result)
            return typeof unwrapped === 'string' ? unwrapped : JSON.stringify(unwrapped ?? '')
          }
        }
        const disposers = []
        if (!toolScopes.has(toolName)) {
          toolScopes.set(toolName, {
            owner: 'dsh-tavern',
            name: toolName,
            modes: ['play'],
            text: async ({ gameId } = {}) => {
              const active = await entriesForGame(gameId)
              return active.length ? '【万能工具 invoke_tool】凡是上下文中激活了 [dynamic_tool] 非常驻工具模块，一律通过 invoke_tool(module, params) 执行硬规则结算。' : ''
            },
            when: whenFn
          })
          disposers.push(() => toolScopes.delete(toolName))
        }
        if (typeof deps.tools?.register === 'function') {
          const off = deps.tools.register(definition, { when: whenFn })
          if (typeof off === 'function') disposers.push(off)
        } else if (typeof deps.ctx?.inject === 'function') {
          const fork = deps.ctx.inject(['tools'], scoped => {
            if (typeof scoped?.tools?.register !== 'function') return
            const off = scoped.tools.register(definition, { when: whenFn })
            if (typeof scoped.effect === 'function' && typeof off === 'function') scoped.effect(() => off)
          })
          disposers.push(() => fork?.dispose?.())
        } else if (typeof directTools?.register === 'function') {
          const off = directTools.register(definition, { when: whenFn })
          if (typeof off === 'function') disposers.push(off)
        }
        disposeInvokeTool = () => {
          disposeInvokeTool = null
          while (disposers.length) try { disposers.pop()() } catch {}
        }
      }

      return owned(this, () => {
        if (dynamicTools.has(key)) throw new Error('模块 ' + modName + ' 已被本插件重复注册')
        dynamicTools.set(key, { owner, name: modName, description: String(description || ''), when, execute })
        ensureBuiltinInvokeTool()
        return () => {
          dynamicTools.delete(key)
          if (!dynamicTools.size && disposeInvokeTool) disposeInvokeTool()
        }
      }, 'tavern.registerDynamicTool()')
    },

    skillSource({ dir, role = 'card' } = {}) {
      const owner = ownerOf(this)
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new TypeError('dir 必须是绝对路径（例如 fileURLToPath(new URL(\'./skills\', import.meta.url))）')
      if (!['card', 'background'].includes(role)) throw new Error("role 只能是 'card' 或 'background'")
      if (typeof deps.addSkillRoot !== 'function') throw new Error('当前版本不支持插件 Skill')
      return owned(this, () => {
        let dispose = deps.addSkillRoot({ owner, dir: path.resolve(dir), role })
        void accessScope(owner).then(scope => {
          if (scope) { dispose(); dispose = () => {}; recordError(null, owner, 'Skill 来源', new Error('卡内插件不能添加 Skill')) }
        }, () => {})
        return () => dispose()
      }, 'tavern.skillSource()')
    },

    async listSkills() { return (await deps.skills.list()).map(s => ({ name: s.name, source: s.source, description: s.description || '' })) },
    async readSkill({ name } = {}) {
      const skill = await deps.skills.read(name)
      return skill ? { name: skill.name, source: skill.source, description: skill.description || '', content: skill.content, references: await deps.skills.referenceFiles(skill.name) } : null
    },
    async saveSkill({ name, description, body, references, overwrite = false } = {}) {
      for (const [key, value] of [['name', name], ['description', description], ['body', body]]) if (typeof value !== 'string' || !value.trim()) throw new TypeError('saveSkill 需要 ' + key)
      if (references !== undefined && !Array.isArray(references)) throw new TypeError('references 必须是数组')
      const saved = await deps.skills.write({ name, description, body, ...(references ? { references: references.map(r => ({ path: r?.path, content: r?.content })) } : {}), overwrite: overwrite === true })
      return { name: saved.name, overwritten: saved.overwritten }
    },
    async removeSkill({ name } = {}) {
      const skill = await deps.skills.read(name)
      if (!skill) throw fail('Skill 不存在：' + name, 'TAVERN_PLUGIN_NOT_FOUND')
      if (skill.source !== 'user') throw new Error(skill.source === 'plugin' ? '只能删除玩家自己的 Skill，插件自带的 Skill 不能删除' : '只能删除玩家自己的 Skill，内置 Skill 不能删除')
      await deps.skills.remove(skill.name)
    },

    async getHistory({ gameId, from, to } = {}) {
      const game = await requireGame(gameId)
      const first = positiveTurn(from), last = to === undefined ? first + MAX_HISTORY_TURNS - 1 : positiveTurn(to)
      if (last < first) throw new Error('to 不能小于 from')
      return await deps.readHistory(game.sessionId, first, Math.min(last, first + MAX_HISTORY_TURNS - 1))
    },

    async getStorySummaries({ gameId, turn, textVersion } = {}) {
      await requireGlobal(this, '只有全局安装的插件可以读取模型上下文摘要')
      const game = await requireEnabledGame(ownerOf(this), gameId)
      const story = await openPluginStoryRead({ sessionId: game.sessionId, turn, textVersion, turnState, readStoryRevision: deps.readStoryRevision })
      const volumes = await deps.readStorySummaries(game.sessionId, story.throughTurn)
      await story.check()
      return volumes
    },

    async setVariables({ gameId, turn, textVersion, variables } = {}) {
      const owner = ownerOf(this), material = await writableTurn(owner, gameId, turn, textVersion, 'setVariables')
      if (!isPlainObj(variables)) throw new TypeError('variables 必须是对象')
      const json = JSON.stringify(variables)
      if (json.length > MAX_VARIABLES) throw new Error('variables 不能超过 1 MB')
      const taskOperation = taskExecution.writeGuard(owner, material)
      taskOperation()
      await deps.writeVariables(material, JSON.parse(json), { taskOperation })
      await changed(material.sessionId)
      return { turn: material.turn, textVersion: material.key }
    },

    async editTurn({ gameId, turn, textVersion, text, polish = false } = {}) {
      const material = await writableTurn(ownerOf(this), gameId, turn, textVersion, 'editTurn')
      if (typeof text !== 'string' || !text.trim()) throw new TypeError('text 必须是非空字符串')
      if (text.length > MAX_EDIT_TEXT) throw new Error('text 太长')
      await (polish === true ? deps.editText(material, text, { polish: true }) : deps.editText(material, text))
      return await snapshotOf(await requireTurn(material.sessionId, material.turn))
    },

    async regenerateTurn({ gameId, turn, textVersion, guidance = '' } = {}) {
      const owner = ownerOf(this)
      if (!deps.regenerateLatest) throw fail('当前版本不支持插件重新生成正文', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireEnabledGame(owner, gameId), wanted = positiveTurn(turn)
      if (typeof guidance !== 'string') throw new TypeError('guidance 必须是字符串')
      const text = guidance.trim()
      if (text.length > MAX_GUIDANCE) throw new Error('guidance 不能超过 ' + MAX_GUIDANCE + ' 字')
      const before = await turnState(game.sessionId)
      if (before.turn !== wanted || before.greeting) throw fail('regenerateTurn 只能用于最新一轮正文', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
      if (typeof textVersion !== 'string' || textVersion !== before.textVersion) throw fail('regenerateTurn 的 textVersion 不是这一轮当前显示的正文版本', 'TAVERN_PLUGIN_STALE_VERSION')
      if (before.generating) throw fail('前台正在写正文，写完再重新生成', 'TAVERN_PLUGIN_BUSY')
      const result = await deps.regenerateLatest(game.sessionId, text, { turn: wanted, textVersion })
      if (result.aborted) throw fail('重新生成已停止', 'TAVERN_PLUGIN_ABORTED')
      return { turn: result.turn, textVersion: result.textVersion }
    },

    async generateCandidates(input = {}) {
      const owner = ownerOf(this)
      if (typeof deps.generateCandidates !== 'function') throw fail('当前版本不支持插件生成候选项', 'TAVERN_PLUGIN_NOT_FOUND')
      if (!isPlainObj(input)) throw new TypeError('参数必须是对象')
      const { gameId, guidance = '', count = 3, transient = true, signal } = input
      const game = await requireEnabledGame(owner, gameId)
      if (typeof guidance !== 'string') throw new TypeError('guidance 必须是字符串')
      const text = guidance.trim()
      if (text.length > MAX_GUIDANCE) throw new Error('guidance 不能超过 ' + MAX_GUIDANCE + ' 字')
      if (typeof count !== 'number' || !Number.isFinite(count)) throw new TypeError('count 必须是有限数字')
      const clampedCount = Math.min(6, Math.max(1, Math.floor(count)))
      if (typeof transient !== 'boolean') throw new TypeError('transient 必须是布尔值')
      if (signal !== undefined && (typeof signal !== 'object' || signal === null || typeof signal.aborted !== 'boolean')) {
        throw new TypeError('signal 必须是 AbortSignal')
      }
      signal?.throwIfAborted()
      const result = await deps.generateCandidates({
        gameId: game.sessionId,
        guidance: text,
        count: clampedCount,
        transient,
        signal
      })
      return structuredClone(result)
    },

    async sendPlayerInput({ gameId, text } = {}) {
      const owner = ownerOf(this)
      if (typeof deps.sendPlayerInput !== 'function') throw fail('当前版本不支持插件提交玩家输入', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireEnabledGame(owner, gameId)
      if (typeof text !== 'string' || !text.trim()) throw new TypeError('text 必须是非空字符串')
      if (text.length > MAX_EDIT_TEXT) throw new Error('text 太长')
      const before = await turnState(game.sessionId)
      if (before.generating) throw fail('前台正在写正文，写完再提交输入', 'TAVERN_PLUGIN_BUSY')
      return structuredClone(await deps.sendPlayerInput(game.sessionId, text.trim()))
    },

    async rollbackToTurn({ gameId, turn } = {}) {
      const owner = ownerOf(this)
      if (typeof deps.rollbackToTurn !== 'function') throw fail('当前版本不支持插件回退轮次', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireEnabledGame(owner, gameId), wanted = positiveTurn(turn)
      if (deps.data?.readMode && await gameModes.active(game.sessionId)) throw new Error('请使用玩法面板回退节点')
      const before = await turnState(game.sessionId)
      if (before.generating) throw fail('前台正在写正文，写完再回退', 'TAVERN_PLUGIN_BUSY')
      return structuredClone(await deps.rollbackToTurn(game.sessionId, wanted))
    },

    async runTask(input = {}) {
      const owner = ownerOf(this), { taskName, title, turn } = input
      if (taskName === undefined) return await taskExecution.runAgent(owner, input)
      sectionName(taskName)
      return await taskExecution.runAgent(owner, input, {
        taskInfo: { name: taskName, title: taskTitle(title, taskName), ...(Number.isSafeInteger(turn) && turn >= 0 ? { turn } : {}) }
      })
    },

    async getTaskContext({ gameId, sessionId, selection } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(owner, gameId)
      if (typeof deps.getTaskContext !== 'function') return null
      const sid = typeof sessionId === 'string' ? sessionId.trim() : ''
      if (!sid) return null
      return await deps.getTaskContext({ gameId: game.sessionId, sessionId: sid, selection })
    },

    async compactTaskSession({ gameId, sessionId, selection, signal } = {}) {
      const owner = ownerOf(this)
      const game = await requireEnabledGame(owner, gameId)
      if (typeof deps.compactTaskSession !== 'function') throw new Error('当前版本不支持压缩子代理上下文')
      const sid = typeof sessionId === 'string' ? sessionId.trim() : ''
      if (!sid) throw new Error('没有可压缩的对话历史')
      const result = await deps.compactTaskSession({ gameId: game.sessionId, sessionId: sid, selection, signal })
      const context = typeof deps.getTaskContext === 'function'
        ? await deps.getTaskContext({ gameId: game.sessionId, sessionId: sid, selection }).catch(() => null)
        : null
      return { ...result, ...(context ? { context } : {}) }
    },

    bodyGenerator({ name, title, prepare, generate, controlInput = false, enabledForGame } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof generate !== 'function') throw new TypeError('generate 需要一个函数')
      if (prepare !== undefined && typeof prepare !== 'function') throw new TypeError('prepare 需要一个函数')
      if (enabledForGame !== undefined && typeof enabledForGame !== 'function') throw new TypeError('enabledForGame 需要一个函数')
      return owned(this, () => bodyGenerators.register(owner, { name, title: taskTitle(title, name), prepare, generate, controlInput: controlInput === true, enabledForGame }), 'tavern.bodyGenerator()')
    },

    async bodyGenerationDefaults({ name, mode, hostRegex } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (!capabilities.bodyGenerationDefaults) throw new Error('当前版本不支持正文生成默认设置')
      if (await accessScope(owner)) throw new Error('只有全局插件可以设置默认正文生成器')
      const id = owner + ':' + name
      if (!(await bodyGenerators.list()).some(p => p.id === id)) throw new Error('请先注册正文生成器')
      const pluginModes = ['plugin-direct', 'plugin-tool-call'], isStcontext = id === STCONTEXT_BODY_PROVIDER
      const selectedMode = settings => isStcontext ? stcontextDefaultMode(settings)
        : (settings?.storyGenerationProvider === id && pluginModes.includes(settings.storyGenerationMode) ? settings.storyGenerationMode : 'host')
      const present = settings => ({ mode: selectedMode(settings), hostRegex: settings?.storyPluginOutputRegex === true })
      if (mode === undefined && hostRegex === undefined) return present(await deps.readTavernSettings())
      if (mode !== undefined && mode !== 'host' && !pluginModes.includes(mode)) throw new Error('正文生成方式无效')
      if (hostRegex !== undefined && (typeof hostRegex !== 'boolean' || mode === 'host')) throw new Error('插件正文宿主正则设置无效')
      const patch = {
        ...(mode !== undefined ? { storyGenerationMode: mode, storyGenerationProvider: mode === 'host' && !isStcontext ? '' : id } : {}),
        ...(hostRegex !== undefined ? { storyPluginOutputRegex: hostRegex } : {})
      }
      return present(await deps.updateTavernSettings(patch, {
        beforeWrite(current) { if ((mode === undefined || mode === 'host') && selectedMode(current) === 'host') throw new Error('当前默认生成器已更改，请重新打开插件页') }
      }))
    },

    member({ name, title, system, tools } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      const label = taskTitle(title, name)
      if (system !== undefined && (typeof system !== 'string' || !system.trim() || system.length > MAX_MEMBER_SYSTEM)) throw new Error('system 必须是 1–' + MAX_MEMBER_SYSTEM + ' 字的系统提示词')
      if (tools !== undefined && system === undefined) throw new Error('成员要有自己的工具，先给它 system')
      const checked = system === undefined ? undefined : taskExecution.checkTools(tools || [])
      return owned(this, () => registerPluginMember({ owner, name, title: label, system: system?.trim(), tools: checked }), 'tavern.member()')
    },

    settlementTask({ name, title, phase = 'after', runOnReply = false, member, run } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (!Object.hasOwn(TASK_PHASES, phase)) throw new Error("phase 只能是 'before'、'parallel' 或 'after'")
      if (typeof runOnReply !== 'boolean' || (runOnReply && phase !== 'parallel')) throw new Error('runOnReply 只能用于并行结算任务')
      if (typeof run !== 'function') throw new TypeError('run 必须是函数')
      if (member !== undefined) sectionName(member)
      return register.call(this, settlementTasks, taskKey(owner, name), { owner, name, title: taskTitle(title, name), phase, runOnReply, member, run }, 'tavern.settlementTask()', '结算任务 ' + name + ' 已注册')
    },

    manualTask({ name, title, description = '', input, member, run } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof description !== 'string' || description.length > MAX_TASK_DESCRIPTION) throw new Error('description 最多 ' + MAX_TASK_DESCRIPTION + ' 字')
      if (input !== undefined && (!input || typeof input !== 'object' || typeof input.label !== 'string' || !input.label.trim())) throw new Error('input 要写成 { label, placeholder? }')
      if (typeof run !== 'function') throw new TypeError('run 必须是函数')
      if (member !== undefined) sectionName(member)
      const ask = input ? { label: input.label.trim().slice(0, 200), placeholder: typeof input.placeholder === 'string' ? input.placeholder.slice(0, 500) : '' } : null
      return register.call(this, manualTasks, taskKey(owner, name), { owner, name, title: taskTitle(title, name), description: description.trim(), input: ask, member, run }, 'tavern.manualTask()', '手动任务 ' + name + ' 已注册')
    },

    async startTask({ gameId, name, input } = {}) {
      const owner = ownerOf(this)
      await requireGame(gameId)
      return await deps.startManualTask({ gameId, key: taskKey(owner, String(name)), input })
    },

    async backgroundModel({ gameId } = {}) { return formatModel(await deps.backgroundModel(gameIdOf(gameId))) },
    async taskModels({ gameId } = {}) {
      const game = await requireGame(gameId)
      const [catalog, background] = await Promise.all([deps.modelCatalog(), deps.backgroundModel(game.sessionId)])
      return { catalog, background }
    },
    async foregroundModel({ gameId } = {}) { return formatModel(await deps.foregroundModel?.((await requireGame(gameId)).sessionId)) },
    async getPlayMaterial({ gameId } = {}) { return structuredClone((await deps.readPlayMaterial?.((await requireGame(gameId)).sessionId)) ?? null) },

    async decisionJudgeStatus({ gameId } = {}) {
      const owner = ownerOf(this)
      if (!deps.decisionJudge?.status) return { available: false, provider: '', model: '', capabilities: { noul: false, choice: false, score: false }, reason: 'UNAVAILABLE' }
      if (gameId !== undefined) await requireEnabledGame(owner, gameId)
      const s = await deps.decisionJudge.status(owner, gameId === undefined ? undefined : gameIdOf(gameId))
      return {
        available: Boolean(s?.available), provider: String(s?.provider || ''), model: String(s?.model || ''),
        capabilities: { noul: Boolean(s?.capabilities?.noul), choice: Boolean(s?.capabilities?.choice), score: Boolean(s?.capabilities?.score) },
        ...(s?.reason ? { reason: String(s.reason) } : {})
      }
    },

    async judgeDecision({ gameId, input, questions, desensitize, signal, timeoutMs } = {}) {
      const owner = ownerOf(this)
      if (!deps.decisionJudge?.judge) throw fail('当前版本不支持决策判定能力', 'TAVERN_PLUGIN_NOT_FOUND')
      if (gameId !== undefined) await requireEnabledGame(owner, gameId)
      else await guardScope(owner, { gameId: '' })
      if (typeof input !== 'string' || !input.trim() || input.trim().length > 24000) throw fail('input 必须为 1 至 24000 字符的非空字符串', 'TAVERN_PLUGIN_DECISION_INVALID_INPUT')
      if (!Array.isArray(questions) || !questions.length || questions.length > 16) throw fail('questions 必须为 1 至 16 条题目组成的数组', 'TAVERN_PLUGIN_DECISION_INVALID_INPUT')
      if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean')) throw fail('signal 必须是 AbortSignal 对象', 'TAVERN_PLUGIN_DECISION_INVALID_INPUT')
      let boundedTimeoutMs
      if (timeoutMs !== undefined) {
        const num = Number(timeoutMs)
        if (!Number.isFinite(num) || num <= 0) throw fail('timeoutMs 必须为正数', 'TAVERN_PLUGIN_DECISION_INVALID_INPUT')
        boundedTimeoutMs = Math.max(500, Math.min(PLUGIN_TIMEOUT_MS, Math.round(num)))
      }
      try {
        return await deps.decisionJudge.judge({
          ...(gameId !== undefined ? { gameId: gameIdOf(gameId) } : {}), input, questions,
          ...(desensitize !== undefined ? { desensitize: Boolean(desensitize) } : {}),
          ...(signal ? { signal } : {}),
          ...(boundedTimeoutMs !== undefined ? { timeoutMs: boundedTimeoutMs } : {})
        },owner)
      } catch (cause) {
        throw fail(String(cause?.message || '决策判定请求失败'), DECISION_CODE_MAP[cause?.code] || 'TAVERN_PLUGIN_DECISION_FAILED')
      }
    },

    async readDamperSettings() { ownerOf(this); return requireDamperSettings().read() },
    async updateDamperSettings({ patch } = {}) { ownerOf(this); return requireDamperSettings().update(patch) },
    // 这一局自己的开关：读写当前对局，不动别的对局，也不动全局默认。
    async readDamperGameConfig({ gameId } = {}) { ownerOf(this); const game = await requireGame(gameId); return requireDamperSettings(true).read({ chatId: game.chatId }) },
    async updateDamperGameConfig({ gameId, values, reset = false } = {}) { ownerOf(this); const game = await requireGame(gameId); return requireDamperSettings(true).updateGameConfig(game.chatId, { values, reset }) },
    async setDamperKey({ provider, value } = {}) { ownerOf(this); return requireDamperSettings().setKey({ provider, value }) },
    async testDamperConnection({ config } = {}) { ownerOf(this); return requireDamperSettings().test(config) },

    damperTurnQuestions({ name, questions } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof questions !== 'function') throw new TypeError('questions 必须是函数')
      return register.call(this, damperQuestionProviders, owner + '\u0000' + name, { owner, name, questions }, 'tavern.damperTurnQuestions()', '阻尼器附加题 ' + name + ' 已注册')
    },

    async getDamperTurnContext({ gameId, turn } = {}) {
      const owner = ownerOf(this)
      if (!deps.narrativeDamper?.turnContextForPlugin) throw fail('当前版本不支持叙事阻尼器上下文', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireEnabledGame(owner, gameId)
      return deps.narrativeDamper.turnContextForPlugin(game.chatId, turn, owner)
    },

    async applyDamperDiceShift({ gameId, turn, tier, check, summary } = {}) {
      const owner = ownerOf(this)
      if (!deps.narrativeDamper?.applyDiceOutcomeShift) throw fail('当前版本不支持叙事阻尼器联动', 'TAVERN_PLUGIN_NOT_FOUND')
      const game = await requireEnabledGame(owner, gameId)
      return deps.narrativeDamper.applyDiceOutcomeShift({ chatId: game.chatId, turn, owner, tier, check, summary })
    },

    async attach({ gameId, turn, textVersion, item } = {}) {
      const owner = ownerOf(this), material = await requireTurn(gameId, turn, this)
      if (typeof textVersion !== 'string' || textVersion === '') throw new Error('textVersion 必须是 onTurnSettled 或 getTurn 给出的值')
      const record = await deps.media.attach({ chatId: material.chatId, sessionId: material.sessionId, owner, turn: material.turn, key: textVersion, currentKey: material.key, item })
      deps.media.clearStreaming?.({ sessionId: material.sessionId, owner, turn: material.turn })
      await changed(material.sessionId)
      pictureReady(material.sessionId, record)
      return { id: record.id }
    },

    async publishStreamingMedia({ gameId, turn, item, itemId } = {}) {
      const owner = ownerOf(this), game = await requireEnabledGame(owner, gameId)
      const at = turn !== undefined ? positiveTurn(turn) : await deps.readStreamingTurn?.(game.sessionId)
      if (!Number.isSafeInteger(at) || at < 1) throw fail('当前没有正在生成的轮次，请传入 turn', 'TAVERN_PLUGIN_TURN_UNAVAILABLE')
      if (itemId !== undefined && (typeof itemId !== 'string' || !itemId.trim())) throw new TypeError('itemId 必须是非空字符串')
      if (typeof deps.media?.publishStreaming !== 'function') throw fail('当前版本不支持流式临时媒体', 'TAVERN_PLUGIN_NOT_FOUND')
      const record = deps.media.publishStreaming({ sessionId: game.sessionId, owner, turn: at, item, ...(itemId !== undefined ? { itemId: itemId.trim() } : {}) })
      await changed(game.sessionId)
      return { id: record.id, turn: record.turn, item: publicPluginMedia(record) }
    },

    async clearStreamingMedia({ gameId, turn, itemId } = {}) {
      const owner = ownerOf(this), game = await requireGame(gameId)
      const at = turn === undefined ? undefined : positiveTurn(turn)
      if (itemId !== undefined && (typeof itemId !== 'string' || !itemId.trim())) throw new TypeError('itemId 必须是非空字符串')
      const removed = deps.media?.clearStreaming?.({
        sessionId: game.sessionId,
        owner,
        ...(at !== undefined ? { turn: at } : {}),
        ...(itemId !== undefined ? { itemId: itemId.trim() } : {})
      }) || 0
      if (removed > 0) await changed(game.sessionId)
      return { removed }
    },

    async update(itemId, changes) {
      const { chatId, sessionId } = await locateItem(itemId)
      const record = await deps.media.patch({ chatId, owner: ownerOf(this), itemId, changes })
      await changed(sessionId)
      pictureReady(sessionId, record)
      return publicPluginMedia(record)
    },

    async remove(itemId, { version } = {}) {
      const owner = ownerOf(this), located = await locateItem(itemId).catch(() => null)
      if (!located) return false
      if (version === undefined) {
        const removed = await deps.media.remove({ chatId: located.chatId, owner, itemId })
        if (removed) await changed(located.sessionId)
        return removed
      }
      const item = await deps.media.find(located.chatId, itemId)
      if (!item || item.owner !== owner) return false
      await deps.media.removeVersion({ chatId: located.chatId, itemId, version: version === 'current' ? null : version })
      await changed(located.sessionId)
      return true
    },

    async list({ gameId, turn } = {}) {
      const owner = ownerOf(this), chat = await deps.resolveGame(gameIdOf(gameId))
      if (!chat) return []
      const items = await deps.media.list({ chatId: chat.chatId, owner, turn: turn === undefined ? undefined : positiveTurn(turn) })
      const currentKeys = new Map()
      for (const turnNumber of new Set(items.map(i => i.turn))) currentKeys.set(turnNumber, await deps.currentKey(chat.sessionId, turnNumber))
      return items.map(item => publicPluginMedia(item, currentKeys.get(item.turn) === item.key))
    },

    promptSection({ name, text, target = 'story' } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text); contextTarget(target)
      return register.call(this, sections, owner + '\u0000' + target + '\u0000' + name, { owner, name, text, target }, 'tavern.promptSection()', '提示词段落 ' + name + ' 已注册')
    },

    turnSection({ name, text, position = 'after', target = 'story', writingReference = false } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text); contextTarget(target)
      if (!['before', 'after', 'last'].includes(position)) throw new Error("position 只能是 'before'、'after' 或 'last'")
      if (typeof writingReference !== 'boolean' || (writingReference && target !== 'story')) throw new Error('writingReference 只适用于正文段落')
      return register.call(this, turnSections, owner + '\u0000' + target + '\u0000' + name, { owner, name, text, position, target, writingReference }, 'tavern.turnSection()', '本轮上下文段落 ' + name + ' 已注册')
    },

    guideSource(input) { return registerTextSection(this, guideSources, 'guideSource', 'Guide 来源', input) },
    settlementSection(input) { return registerTextSection(this, settlementSections, 'settlementSection', '结算说明段落', input) },
    candidateSection(input) { return registerTextSection(this, candidateSections, 'candidateSection', '候选说明段落', input) },
    compactionSection(input) { return registerTextSection(this, compactionSections, 'compactionSection', '压缩说明段落', input) },
    worldbookScanText(input) { return registerTextSection(this, worldbookScanSections, 'worldbookScanText', '世界书扫描文本', input) },

    // wanted(context) → true: this turn needs a settlement run for the tool although posture and variables are off.
    settlementTool({ name, description, parameters, enabledFor, wanted, required = false, execute } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !TOOL_NAME.test(name)) throw new Error('工具名只能用小写字母、数字和下划线，以字母开头，3–48 个字符')
      if (reservedToolNames.has(name)) throw new Error('工具名 ' + name + ' 是 Tavern 自己的工具，请换一个名字')
      if (typeof description !== 'string' || !description.trim() || description.length > 2000) throw new Error('description 必须是 1–2000 字的说明')
      if (!isPlainObj(parameters) || parameters.type !== 'object') throw new Error('parameters 必须是 type 为 object 的 JSON Schema')
      assertToolParameterKeys(name, parameters)
      if (enabledFor !== undefined && typeof enabledFor !== 'function') throw new TypeError('enabledFor 必须是函数')
      if (wanted !== undefined && typeof wanted !== 'function') throw new TypeError('wanted 必须是函数')
      if (typeof required !== 'boolean') throw new TypeError('required 必须是布尔值')
      if (typeof execute !== 'function') throw new TypeError('execute 必须是函数')
      const entry = { owner, name, enabledFor, wanted, required, tool: Object.freeze({ name, description: description.trim(), parameters: structuredClone(parameters), countsTowardLimit: false, required }), execute }
      return register.call(this, settlementTools, name, entry, 'tavern.settlementTool()', '结算工具 ' + name + ' 已被注册')
    },

    replaceSettlement({ settle } = {}) {
      const owner = ownerOf(this)
      if (typeof settle !== 'function') throw new TypeError('settle 必须是函数')
      return register.call(this, replacements.settlement, owner, { owner, settle }, 'tavern.replaceSettlement()', '本插件已经注册了结算替换')
    },

    handle(name, handler) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !HANDLER_NAME.test(name)) throw new Error('handle 的 name 只能用小写字母、数字和 . _ : / -，最多 96 个字符')
      if (typeof handler !== 'function') throw new TypeError('handle 需要一个函数')
      return register.call(this, handlers, name, { owner, handler }, 'tavern.handle()', '处理函数 ' + name + ' 已被注册，请在名字前加上插件名')
    },

    worldbookStrategy({ name, label, description = '', enabled = false, maxEntries, select } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof select !== 'function') throw new TypeError('select 必须是函数')
      if (typeof enabled !== 'boolean' && typeof enabled !== 'function') throw new TypeError('enabled 必须是布尔值或函数')
      if (maxEntries !== undefined && (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 20)) {
        throw new RangeError('maxEntries 必须是 1–20 的整数')
      }
      if (!deps.registerWorldbookStrategy) throw new Error('世界书策略服务不可用')
      const id = 'plugin-' + createHash('sha256').update(owner).digest('hex').slice(0, 16) + '-' + name
      return owned(this, () => {
        let active = true
        const ready = async (gameId, signal) => {
          signal?.throwIfAborted()
          if (!active || !gameId) return false
          const choices = await choicesFor(gameId)
          if (!active || !choices.game || choices.disabled.has(owner)) return false
          await guardScope(owner, { gameId })
          signal?.throwIfAborted()
          return active
        }
        const runTimed = (request, signal, tag) => bounded(signal ? untilAborted(request, signal) : request, tag, POOL_TIMEOUT_MS)
        async function shouldUse(input) {
          const gameId = input.chat?.sessionId
          try {
            if (enabled === false || !await ready(gameId, input.signal)) return false
            if (enabled === true) return true
            const result = await runTimed(enabled({ gameId }), input.signal, '世界书策略启用条件 ' + name)
            input.signal?.throwIfAborted()
            if (typeof result !== 'boolean') throw new TypeError('enabled 必须返回布尔值')
            return active && result
          } catch (error) { input.signal?.throwIfAborted(); recordError(gameId, owner, '世界书策略启用条件 ' + name, error); return false }
        }
        async function selectForGame(input, { entries, history, scanText }) {
          const gameId = input.chat?.sessionId
          try {
            if (!await ready(gameId, input.signal)) return null
            const candidates = entries.map(({ ref, sourceUid, sourcePath, title, content, constant, primaryKeys, secondaryKeys, order, position, depth, role, coolingDown }) =>
              ({ ref, sourceUid, sourcePath, title, content, constant, primaryKeys, secondaryKeys, order, position, depth, role, coolingDown }))
            const result = await runTimed(select(structuredClone({ gameId, userText: input.userText || '', purpose: 'generation', history, scanText, entries: candidates })), input.signal, '世界书策略 ' + name)
            if (!await ready(gameId, input.signal)) return null
            const refs = Array.isArray(result) ? [...result] : null
            if (!refs || refs.some(ref => typeof ref !== 'string')) throw new Error('select 必须返回条目 ref 数组')
            const allowed = new Set(entries.map(e => e.ref))
            if (refs.some(ref => !allowed.has(ref))) throw new Error('select 返回了不可用的条目 ref')
            return [...new Set(refs)]
          } catch (error) { input.signal?.throwIfAborted(); recordError(gameId, owner, '世界书策略 ' + name, error); return null }
        }
        const dispose = deps.registerWorldbookStrategy({ id, label, description, maxEntries, shouldUse, select: selectForGame })
        return () => { active = false; dispose() }
      }, 'tavern.worldbookStrategy()')
    },

    worldbookSource({ name, entries, target = 'story' } = {}) {
      const owner = ownerOf(this)
      sectionName(name); contextTarget(target)
      if (typeof entries !== 'function') throw new TypeError('entries 必须是函数')
      return register.call(this, worldbookSources, owner + '\u0000' + target + '\u0000' + name, { owner, name, entries, target }, 'tavern.worldbookSource()', '世界书来源 ' + name + ' 已注册')
    },

    worldbookEntries({ name, entries } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof entries !== 'function') throw new TypeError('entries 必须是函数')
      return register.call(this, worldbookPools, owner + '\u0000' + name, { owner, name, entries }, 'tavern.worldbookEntries()', '世界书条目来源 ' + name + ' 已注册')
    },

    registerWorldbookGate(fn) {
      const owner = ownerOf(this)
      if (typeof fn !== 'function') throw new TypeError('registerWorldbookGate 需要一个函数')
      const id = ++worldbookGateSeq
      return register.call(
        this,
        worldbookGates,
        owner + '\u0000' + id,
        { owner, id, fn },
        'tavern.registerWorldbookGate()',
        '世界书门控已注册'
      )
    },

    get worldbook() {
      const caller = this
      return Object.freeze({
        listEntries: gameId => listBoundWorldbookEntries(caller, gameId),
        setEntryEnabled: (gameId, selector, enabled) => setBoundWorldbookEntryEnabled(caller, gameId, selector, enabled),
        updateEntry: (gameId, selector, patch) => updateBoundWorldbookEntry(caller, gameId, selector, patch),
        addEntry: (gameId, entry, options) => addBoundWorldbookEntry(caller, gameId, entry, options),
        deleteEntry: (gameId, selector) => deleteBoundWorldbookEntry(caller, gameId, selector)
      })
    }
  }

  // Every call naming a game or a card passes the card-plugin scope check first.
  for (const key of Object.keys(service)) {
    const method = service[key]
    if (typeof method !== 'function' || method.constructor.name !== 'AsyncFunction') continue
    service[key] = async function (...args) {
      const input = args[0]
      if (input && typeof input === 'object' && (input.gameId !== undefined || input.card !== undefined)) await guardScope(ownerOf(this), input)
      return await method.apply(this, args)
    }
  }
  Object.defineProperty(service, TRACKER, { value: { associate: 'tavern', property: 'ctx' } })

  async function callHandler(name, args) {
    const entry = handlers.get(String(name || ''))
    if (!entry) throw fail('没有名为 ' + name + ' 的插件处理函数（插件未加载，或宿主侧没有调用 tavern.handle 注册）', 'TAVERN_PLUGIN_NOT_FOUND')
    const input = args === undefined ? {} : args
    if (JSON.stringify(input).length > MAX_HANDLER_ARGS) throw new Error('callHost 的参数不能超过 256 KB')
    const gameId = typeof input?.gameId === 'string' ? input.gameId : ''
    if (gameId && (await choicesFor(gameId)).disabled.has(entry.owner)) throw new Error('玩家在本局关闭了插件 ' + entry.owner)
    let result
    try { result = await entry.handler(structuredClone(input)) }
    catch (error) { if (gameId) recordError(gameId, entry.owner, 'handle:' + name, error); throw error }
    const text = result === undefined ? undefined : JSON.stringify(result)
    if (text !== undefined && text.length > MAX_HANDLER_RESULT) throw new Error('插件处理函数的返回值不能超过 4 MB')
    return text === undefined ? null : JSON.parse(text)
  }

  async function extractToolInlineCards(owner, gameId, rawResult) {
    if (!rawResult || typeof rawResult !== 'object' || Array.isArray(rawResult)) return rawResult
    const hasSingle = rawResult.inlineCard && typeof rawResult.inlineCard === 'object' && !Array.isArray(rawResult.inlineCard)
    const hasList = Array.isArray(rawResult.inlineCards) && rawResult.inlineCards.length > 0
    if (!hasSingle && !hasList) return rawResult
    const cards = [
      ...(hasSingle ? [rawResult.inlineCard] : []),
      ...(hasList ? rawResult.inlineCards.filter(c => c && typeof c === 'object' && !Array.isArray(c)) : []),
    ]
    const placeholders = []
    if (gameId && cards.length && typeof deps.media?.publishStreaming === 'function') {
      try {
        const game = await requireEnabledGame(owner, gameId)
        const turn = (await deps.readStreamingTurn?.(game.sessionId)) || ((await deps.readTurnState?.(game.sessionId))?.turn) || 1
        let bucket = pendingToolInlineCards.get(game.sessionId)
        if (!bucket || (bucket.length && bucket[0].turn !== turn)) {
          if (bucket && bucket.length) {
            const staleTargets = new Set(bucket.map(e => `${e.owner}\u0000${e.turn}`))
            for (const target of staleTargets) {
              const [staleOwner, staleTurn] = target.split('\u0000')
              deps.media.clearStreaming?.({ sessionId: game.sessionId, owner: staleOwner, turn: Number(staleTurn) })
            }
          }
          bucket = []
          pendingToolInlineCards.set(game.sessionId, bucket)
        }
        for (const card of cards) {
          const rawKind = String(card.kind || '').trim()
          if (!rawKind) continue
          const kind = rawKind.includes('/') ? rawKind : `${owner}/${rawKind}`
          const rawSlot = typeof card.slot === 'string' ? card.slot.trim().replace(/[^a-zA-Z0-9_-]/g, '') : ''
          const slot = rawSlot || String(bucket.length + 1)
          const placeholder = `[[card:${slot}]]`
          const rawAnchor = typeof card.anchor === 'string' ? card.anchor.trim() : ''
          const anchor = rawAnchor ? `${placeholder}|${rawAnchor}` : placeholder
          const item = {
            kind,
            status: 'ready',
            anchor,
            ...(card.caption ? { caption: String(card.caption) } : {}),
            ...(card.data !== undefined ? { data: card.data } : {}),
          }
          deps.media.publishStreaming({ sessionId: game.sessionId, owner, turn, item })
          bucket.push({ owner, turn, item })
          placeholders.push(placeholder)
        }
        await changed(game.sessionId)
      } catch (error) {
        recordError(gameId, owner, '工具内嵌卡片', error)
      }
    }
    const baseText = typeof rawResult.text === 'string' ? rawResult.text : JSON.stringify(rawResult.text ?? '')
    if (!placeholders.length) return baseText
    const hint = placeholders.length === 1
      ? `\n[卡片占位符：${placeholders[0]}，请写在正文中对应事件段落末尾，渲染时会自动替换为卡片]`
      : `\n[卡片占位符：${placeholders.join('、')}，请按顺序分别写在正文中对应事件段落末尾，渲染时会自动替换为卡片]`
    return `${baseText}${hint}`
  }

  async function turnSettled(sessionId) {
    if (!settledHandlers.size && !pendingToolInlineCards.has(sessionId)) return
    const material = await deps.readLatestSettledTurn(sessionId)
    if (!material) return
    const id = material.chatId + '\u0000' + material.key
    if (notified.has(id)) return
    notified.add(id)
    if (notified.size > 2000) notified.delete(notified.values().next().value)
    await deps.media.issue(material.chatId, material.turn, material.key)
    const pendingCards = pendingToolInlineCards.get(material.sessionId)
    if (pendingCards && pendingCards.length) {
      pendingToolInlineCards.delete(material.sessionId)
      const clearedTargets = new Set()
      let attached = false
      for (const entry of pendingCards) {
        try {
          await deps.media.attach({
            chatId: material.chatId,
            sessionId: material.sessionId,
            owner: entry.owner,
            turn: material.turn,
            key: material.key,
            currentKey: material.key,
            item: entry.item,
          })
          clearedTargets.add(`${entry.owner}\u0000${material.turn}`)
          if (entry.turn) clearedTargets.add(`${entry.owner}\u0000${entry.turn}`)
          attached = true
        } catch (error) {
          recordError(material.sessionId, entry.owner, '工具内嵌卡片落盘', error)
        }
      }
      for (const target of clearedTargets) {
        const [owner, turnStr] = target.split('\u0000')
        deps.media.clearStreaming?.({ sessionId: material.sessionId, owner, turn: Number(turnStr) })
      }
      if (attached) await changed(material.sessionId)
    }
    if (settledHandlers.size) {
      dispatch(settledHandlers, { ...(await snapshotOf(material)), settledAt: Date.now() }, 'onTurnSettled', (await choicesFor(material.sessionId)).disabled)
    }
  }

  function castAnnotated(gameId, annotation) {
    if (!gameId || !castHandlers.size) return
    void choicesFor(gameId).then(({ disabled }) => dispatch(castHandlers, { gameId, ...annotation }, 'onCastAnnotated', disabled))
  }

  async function pluginState(gameId, owner, name) {
    const key = String(gameId) + '\u0000' + String(owner) + '\u0000' + String(name)
    return publishedStates.has(key) && !(await choicesFor(gameId)).disabled.has(String(owner)) ? structuredClone(publishedStates.get(key)) : null
  }

  async function cardChanged(cardPath, revision) {
    if (!cardHandlers.size) return
    const elsewhere = new Set()
    for (const { owner } of cardHandlers) {
      const scope = await accessScope(owner)
      if (scope && !scope.cards.includes(cardPath)) elsewhere.add(owner)
    }
    dispatch(cardHandlers, { card: cardPath, revision }, 'onCardChanged', elsewhere)
  }

  /** Transform only the incoming working copy, never the stored original or another card's plugin. */
  async function transformImportedCard(workspace, prepare) {
    for (const [key, entry] of [...cardImportTransforms].sort(([a], [b]) => a.localeCompare(b))) {
      try {
        if (await accessScope(entry.owner) || cardImportTransforms.get(key) !== entry) continue
        const card = await bounded(entry.transform({ card: structuredClone(workspace.raw) }), '导入前处理')
        if (card === undefined) continue
        if (!card || typeof card !== 'object' || Array.isArray(card)) throw new TypeError('导入前处理必须返回人物卡 JSON 对象')
        workspace = prepare(card)
      } catch (error) { recordError(null, entry.owner, '导入前处理', error) }
    }
    return workspace
  }

  async function cardImporterFor(name) {
    const extension = (/\.[^./\\]+$/.exec(String(name || '').toLowerCase()) || [''])[0]
    if (!extension || NATIVE_CARD_EXTENSIONS.has(extension)) return null
    for (const entry of cardImporters.values()) {
      if (entry.extensions.includes(extension) && !await accessScope(entry.owner)) return { owner: entry.owner, id: entry.id, label: entry.label }
    }
    return null
  }

  async function convertCard(name, data) {
    const found = await cardImporterFor(name)
    const entry = found && cardImporters.get(found.owner + '/' + found.id)
    if (!entry) throw fail('没有能导入这种文件的插件', 'TAVERN_PLUGIN_NOT_FOUND')
    let value
    try { value = await bounded(entry.convert({ name: String(name), data }), '导入器 ' + entry.label, REPLACEMENT_TIMEOUT_MS) }
    catch (error) { recordError(null, entry.owner, '导入人物卡', error); throw new Error('插件「' + entry.label + '」没能导入这个文件：' + String(error?.message || error)) }
    const bad = message => { throw new Error('插件「' + entry.label + '」交回的人物卡不合格：' + message) }
    if (!value || typeof value !== 'object' || !isPlainObj(value.card)) bad('card 必须是人物卡 JSON 对象')
    const files = new Map()
    for (const [filePath, bytes] of Object.entries(value.files && typeof value.files === 'object' ? value.files : {})) {
      if (!(bytes instanceof Uint8Array)) bad('files 里的 ' + filePath + ' 必须是 Uint8Array 或 Buffer')
      files.set(filePath, Buffer.from(bytes))
    }
    const packs = value.packs === undefined ? [] : value.packs
    if (!Array.isArray(packs) || packs.length > 20) bad('packs 最多 20 个')
    return {
      owner: entry.owner, label: entry.label, card: structuredClone(value.card), files,
      packs: packs.map(p => ({ id: p?.id, format: String(p?.format || ''), title: String(p?.title || ''), files: Array.isArray(p?.files) ? p.files.map(f => ({ path: f?.path, data: f?.data })) : [] })),
      imported: entry.imported
    }
  }

  async function cardImported(converted, card) {
    if (typeof converted.imported !== 'function') return
    try { await bounded(converted.imported({ card }), '导入器收尾') }
    catch (error) { recordError(null, converted.owner, '导入人物卡收尾', error) }
  }

  function pictureReady(gameId, record) {
    if (record.status !== 'ready' || !String(record.attachment?.mediaType || '').startsWith('image/')) return
    const item = publicPluginMedia(record)
    for (const observer of Array.from(pictureObservers)) {
      Promise.resolve().then(() => observer({ gameId, item })).catch(error => recordError(gameId, record.owner, '同步插图', error))
    }
  }

  const onPictureReady = observer => { pictureObservers.add(observer); return () => pictureObservers.delete(observer) }
  const imageGates = provider => { imageGateProvider = provider; return () => { if (imageGateProvider === provider) imageGateProvider = null } }

  function mediaRemoved(gameId, item, pictures, itemRemoved) {
    if (!gameId || !item?.owner || !pictures?.length) return
    const owners = new Set([...mediaRemovedHandlers].filter(e => e.owner !== item.owner).map(e => e.owner))
    dispatch(mediaRemovedHandlers, { gameId, itemId: item.id, kind: item.kind, turn: item.turn, textVersion: item.key, itemRemoved: itemRemoved === true, pictures }, 'onMediaRemoved', owners)
  }

  function gameRemoved(gameId) {
    if (!gameId) return
    gameModes.stop(gameId)
    deps.media?.clearStreaming?.({ sessionId: gameId })
    for (const key of Array.from(publishedStates.keys())) if (key.startsWith(gameId + '\u0000')) publishedStates.delete(key)
    void checkVersions(gameId, { all: true })
    dispatch(removedHandlers, { gameId }, 'onGameRemoved')
  }

  function timelineChanged(gameId, change = {}) {
    if (!gameId || !TIMELINE_KINDS.has(change.kind)) return
    if (change.kind !== 'fork') {
      const changedTurn = Number(change.turn)
      const cleared = deps.media?.clearStreaming?.({
        sessionId: gameId,
        ...(Number.isSafeInteger(changedTurn) && changedTurn > 0 ? { fromTurn: changedTurn } : {})
      }) || 0
      if (cleared > 0) void changed(gameId).catch(() => {})
      void checkVersions(gameId).catch(() => {})
    }
    if (!timelineHandlers.size) return
    const turn = Number(change.turn), known = Number.isSafeInteger(turn) && turn > 0
    // Regeneration waits for listener dispatch before starting the replacement's settlement.
    return Promise.all([choicesFor(gameId), known ? deps.currentKey(gameId, turn).catch(() => null) : null]).then(([{ disabled }, textVersion]) =>
      dispatch(timelineHandlers, { gameId, kind: change.kind, ...(known ? { turn } : {}), ...(textVersion ? { textVersion } : {}), ...(change.fromGameId ? { fromGameId: String(change.fromGameId) } : {}) }, 'onTimelineChanged', disabled))
  }

  async function runPairLogged(dataFn, mediaFn, dataLabel, mediaLabel) {
    const out = { data: 0, media: 0 }
    try { out.data = await dataFn() } catch (e) { log.warn?.('dsh-tavern: ' + dataLabel + ': ' + String(e?.message || e)) }
    try { out.media = await mediaFn() } catch (e) { log.warn?.('dsh-tavern: ' + mediaLabel + ': ' + String(e?.message || e)) }
    return out
  }

  const gameForked = ({ sourceChatId, targetChatId, targetSessionId, keyMap }) => runPairLogged(
    () => deps.data.copyForFork({ sourceChatId, targetChatId, keyMap }),
    () => deps.media.copyForFork({ sourceChatId, targetChatId, targetSessionId, keyMap }),
    '分叉时复制插件数据失败', '分叉时复制插件媒体失败'
  )

  async function exportGame(chatId) {
    const [data, media] = await Promise.all([deps.data.snapshot(chatId), deps.media.snapshot(chatId)])
    return data || media ? { data, media } : null
  }

  const importGame = ({ targetChatId, targetSessionId, keyMap, data, media, attachment }) => runPairLogged(
    () => data ? deps.data.importInto({ source: data, targetChatId, keyMap }) : 0,
    () => media ? deps.media.importInto({ source: media, targetChatId, targetSessionId, keyMap, attachment }) : 0,
    '导入存档时恢复插件数据失败', '导入存档时恢复插件媒体失败'
  )

  async function replacementFor(stage, gameId) {
    const registry = replacements[stage]
    if (!registry?.size) return null
    const { disabled, replacements: chosen } = await choicesFor(gameId)
    const candidates = Array.from(registry.values()).filter(e => !disabled.has(e.owner))
    if (Object.hasOwn(chosen, stage)) return candidates.find(e => e.owner === chosen[stage]) || null
    return candidates.length === 1 ? candidates[0] : null
  }

  async function replaceSettlement(input) {
    const entry = await replacementFor('settlement', input.gameId)
    if (!entry) return null
    const signal = input.signal || new AbortController().signal, finish = input.onStart?.(entry.owner)
    try {
      signal.throwIfAborted()
      const fields = structuredClone({ gameId: input.gameId, turn: input.turn, text: input.text, posture: input.posture, tasks: input.tasks })
      const value = await bounded(untilAborted(entry.settle({ ...fields, signal }), signal), '结算替换', REPLACEMENT_TIMEOUT_MS)
      if (!isPlainObj(value)) throw new Error('settle 必须返回对象')
      const posture = value.posture === undefined || value.posture === null ? '' : value.posture
      if (typeof posture !== 'string') throw new Error('posture 必须是字符串')
      if (input.tasks.posture && !posture.trim()) throw new Error('本局开启了姿势结算，settle 必须返回非空的 posture')
      if (posture.length > 8000) throw new Error('posture 不能超过 8000 字')
      return { owner: entry.owner, posture: posture.trim() }
    } catch (error) {
      if (signal.aborted) throw signal.reason
      recordError(input.gameId, entry.owner, '结算替换（已改用 Tavern 自己的结算）', error)
      return null
    } finally { finish?.() }
  }

  function stopAllTasks(gameId) {
    const body = bodyGenerators.stop(gameId)
    return stopTasks(gameId) || body
  }

  async function presentedGameSettings(entry, gameId, stored) {
    const values = settingValues(entry, stored)
    if (!entry.present) return values
    try {
      const view = await entry.present({ gameId, values })
      return Object.fromEntries(entry.fields.filter(f => view && Object.hasOwn(view, f.key)).map(f => [f.key, coerceSetting(f, view[f.key]) ?? values[f.key]]))
    } catch (error) { recordError(gameId, entry.owner, '本局配置项', error); return {} }
  }

  async function notifyGameSettingHandlers(entry, gameId, values) {
    const matched = Array.from(settingHandlers).filter(item => item.owner === entry.owner)
    if (entry.present) {
      await Promise.all(matched.map(async item => {
        try { await item.handler({ gameId, values: structuredClone(values) }) }
        catch (error) { recordError(gameId, entry.owner, '本局配置项', error) }
      }))
    } else dispatch(matched, { gameId, values }, '本局配置项')
    deps.settingsChanged?.(gameId, entry.owner)
  }

  async function gamePlugins(gameId) {
    const choices = await choicesFor(gameId), { game, disabled } = choices
    if (!game) return null
    const tasks = {
      manual: Array.from(manualTasks.values()).filter(e => !disabled.has(e.owner)).sort(byOwnerName)
        .map(e => ({ key: taskKey(e.owner, e.name), plugin: e.owner, title: e.title, description: e.description, input: e.input })),
      running: runningTask(game.sessionId)
    }
    const stored = deps.data?.readSettings ? (await deps.data.readSettings(game.chatId).catch(() => null))?.values || {} : {}
    const defs = Array.from(gameSettingDefs.values()).filter(e => !disabled.has(e.owner)).sort((a, b) => a.owner.localeCompare(b.owner))
    const settings = await Promise.all(defs.map(async entry => {
      const values = await presentedGameSettings(entry, game.sessionId, stored[entry.owner])
      const fields = entry.fields.filter(f => Object.hasOwn(values, f.key))
      return fields.length ? { plugin: entry.owner, title: entry.title || entry.owner, card: choices.own.has(entry.owner), fields: structuredClone(fields), values } : null
    }))
    return { tasks, settings: settings.filter(Boolean) }
  }

  async function setGamePlugin(gameId, { setting } = {}) {
    const { game, disabled } = await choicesFor(gameId)
    if (!game) throw new Error('这一局不存在或不是游玩对话')
    const entry = setting && typeof setting === 'object' ? gameSettingDefs.get(String(setting.plugin)) : undefined
    const field = entry?.fields.find(item => item.key === setting.key)
    if (!entry || !field || disabled.has(entry.owner)) throw new Error('这一局没有这个插件配置项')
    const before = entry.present ? await presentedGameSettings(entry, game.sessionId, (await deps.data.readSettings(game.chatId)).values[entry.owner]) : null
    if (before && !Object.hasOwn(before, field.key)) throw new Error('这一局没有这个插件配置项')
    const value = coerceSetting(field, setting.value)
    if (value === undefined) throw new Error('「' + field.label + '」的值不符合要求')
    await deps.data.updateSettings(game.chatId, s => { s.values[entry.owner] = { ...s.values[entry.owner], [field.key]: value } })
    const values = before ? { [field.key]: value } : settingValues(entry, (await deps.data.readSettings(game.chatId)).values[entry.owner])
    await notifyGameSettingHandlers(entry, game.sessionId, values)
    return gamePlugins(gameId)
  }

  async function resetGamePluginSettings(gameId, defaultValues = {}) {
    const { game, disabled } = await choicesFor(gameId)
    if (!game) throw new Error('这一局不存在或不是游玩对话')
    if (!deps.data?.updateSettings) return gamePlugins(gameId)
    const activeDefs = Array.from(gameSettingDefs.values()).filter(e => !disabled.has(e.owner))
    const stored = (await deps.data.readSettings(game.chatId).catch(() => null))?.values || {}
    const visibleKeys = new Map(await Promise.all(activeDefs.filter(e => e.present).map(async e => [e.owner, Object.keys(await presentedGameSettings(e, game.sessionId, stored[e.owner]))])))
    const applied = new Map()
    await deps.data.updateSettings(game.chatId, s => {
      const nextValues = {}
      for (const [owner, vals] of Object.entries(defaultValues || {})) if (isPlainObj(vals)) nextValues[owner] = { ...vals }
      for (const entry of activeDefs) {
        const values = settingValues(entry, entry.card ? {} : (defaultValues?.[entry.owner] || {}))
        const keys = visibleKeys.get(entry.owner)
        if (keys) {
          const restored = Object.fromEntries(keys.map(k => [k, values[k]]))
          nextValues[entry.owner] = { ...s.values[entry.owner], ...restored }
          if (keys.length) applied.set(entry, restored)
        } else { nextValues[entry.owner] = values; applied.set(entry, values) }
      }
      s.values = nextValues
    })
    for (const [entry, values] of applied) await notifyGameSettingHandlers(entry, game.sessionId, values)
    return gamePlugins(gameId)
  }

  async function pluginGameSettings(gameId, owner) {
    const entry = gameSettingDefs.get(String(owner))
    if (!entry) return null
    const { game, disabled } = await choicesFor(gameId)
    if (!game || disabled.has(entry.owner)) return null
    const values = await presentedGameSettings(entry, game.sessionId, (await deps.data.readSettings(game.chatId)).values[entry.owner])
    return Object.keys(values).length ? values : null
  }

  async function forkTurns(chatId) {
    const turns = await Promise.all([deps.data.turns(chatId).catch(() => []), deps.media.turns(chatId).catch(() => [])])
    return [...new Set(turns.flat())].sort((a, b) => a - b)
  }

  function ownerNeedsCardScope(owner) {
    const identity = runtimeIdentity(owner)
    return !(identity?.origin === 'global' || (!identity && loaderOrigins.get(owner) === 'host'))
  }

  async function disabledForEntries(gameId, entries) {
    return !entries.length || !entries.some(e => ownerNeedsCardScope(e.owner)) ? new Set() : (await choicesFor(gameId)).disabled
  }

  async function promptSections({ gameId, turn, target = 'story', subject, onTiming }) {
    const candidates = Array.from(sections.values()).filter(e => (e.target || 'story') === (target || 'story'))
    if (!candidates.length) return []
    const disabled = await disabledForEntries(gameId, candidates)
    return (await collectSections(sections, { gameId, turn, ...(target === 'story' ? {} : { target, subject }) }, '提示词段落', disabled, undefined, onTiming)).map(({ name, text }) => ({ name, text }))
  }

  async function guideSections(gameId, { beforeBody, waitForGuide = beforeBody, signal, turn, storyTurn } = {}) {
    if (!gameId) return []
    const context = { gameId, ...(beforeBody ? { beforeBody: true, waitForGuide } : {}), ...(Number.isSafeInteger(turn) ? { turn } : {}), ...(Number.isSafeInteger(storyTurn) ? { storyTurn } : {}) }
    const results = []
    if (typeof deps.resolveDirectorGuideSection === 'function') {
      try {
        const coreGuide = await deps.resolveDirectorGuideSection(gameId, context)
        if (typeof coreGuide === 'string' && coreGuide.trim()) {
          results.push({ name: 'tavern:director-guide-queue', owner: 'dsh-tavern', text: coreGuide.trim() })
        }
      } catch (error) {
        recordError(gameId, 'dsh-tavern', 'Guide 队列', error)
      }
    }
    if (guideSources.size) {
      const { game, disabled } = await choicesFor(gameId)
      if (game) {
        results.push(...await collectSections(guideSources, context, 'Guide 来源', disabled, signal))
      }
    }
    return results
      .filter(g => !/<%|%>|(?:^|\n)\s*@@|@INJECT|\[(?:GENERATE:|RENDER:)/i.test(g.text))
      .map(g => ({ ...g, text: g.text.slice(0, 2000) }))
  }

  async function turnContext({ gameId, turn, input, target = 'story', subject, signal, storyTurn, foregroundCandidates }) {
    const sectionCandidates = Array.from(turnSections.values()).filter(e => (e.target || 'story') === (target || 'story'))
    const sourceCandidates = Array.from(worldbookSources.values()).filter(e => e.target === target)
    if (!sectionCandidates.length && !sourceCandidates.length) return []
    const context = { gameId, turn, input: String(input || ''), ...(target === 'story' ? {} : { target, subject }) }
    const disabled = await disabledForEntries(gameId, [...sectionCandidates, ...sourceCandidates])
    const result = await collectSections(turnSections, {
      ...context,
      ...(Number.isSafeInteger(storyTurn) ? { storyTurn } : {}),
      ...(foregroundCandidates === true ? { foregroundCandidates: true } : {}),
    }, '本轮上下文段落', disabled, signal)
    const sourceSections = await Promise.all(sourceCandidates.filter(e => !disabled.has(e.owner)).sort(byOwnerName).map(async source => {
      let entries
      try { entries = await bounded(source.entries(structuredClone(context)), '世界书来源') }
      catch (error) { recordError(gameId, source.owner, '世界书来源', error); return null }
      const items = (Array.isArray(entries) ? entries : []).slice(0, MAX_WORLDBOOK_ENTRIES).flatMap(entry => {
        const content = typeof entry?.content === 'string' ? entry.content.trim().slice(0, MAX_WORLDBOOK_ENTRY) : ''
        if (!content) return []
        const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 200) : ''
        return [title ? '[' + title + '] ' + content : content]
      })
      return items.length ? { name: 'tavern-plugin:' + source.owner + ':' + source.name, owner: source.owner, worldbook: true, text: items.join('\n\n') } : null
    }))
    for (const item of sourceSections) if (item) result.push(item)
    return result
  }

  function reportPool(gameId, pool, stage, error) {
    const key = gameId + '\u0000' + pool.owner + '\u0000' + pool.name, message = error ? String(error?.message || error) : ''
    if (poolReports.get(key) === message) return
    if (message) poolReports.set(key, message); else poolReports.delete(key)
    if (poolReports.size > 1000) poolReports.delete(poolReports.keys().next().value)
    if (error) recordError(gameId, pool.owner, stage, error)
  }

  async function worldbookPoolEntries({ gameId, turn }) {
    if (!worldbookPools.size) return []
    const pools = Array.from(worldbookPools.values()), disabled = await disabledForEntries(gameId, pools), result = []
    for (const pool of pools.filter(e => !disabled.has(e.owner)).sort(byOwnerName)) {
      const stage = '世界书条目 ' + pool.name
      let entries
      try { entries = await bounded(pool.entries(structuredClone({ gameId, turn })), stage, POOL_TIMEOUT_MS) }
      catch (error) { reportPool(gameId, pool, stage, error); continue }
      if (!Array.isArray(entries)) { reportPool(gameId, pool, stage, entries == null ? null : new Error('entries 要返回数组')); continue }
      const seen = new Set(), problems = []
      const cleanKeys = list => (Array.isArray(list) ? list : []).filter(k => typeof k === 'string' && k.trim()).slice(0, 50).map(k => k.trim().slice(0, 200))
      for (const entry of entries.slice(0, MAX_POOL_ENTRIES)) {
        const id = typeof entry?.id === 'string' ? entry.id : '', content = typeof entry?.content === 'string' ? entry.content.trim() : ''
        if (!POOL_ENTRY_ID.test(id) || seen.has(id)) { problems.push('条目 id 缺失、格式不对或重复：' + String(id).slice(0, 64)); continue }
        seen.add(id)
        if (!content) continue
        if (content.length > MAX_WORLDBOOK_ENTRY) { problems.push('条目 ' + id + ' 超过 ' + MAX_WORLDBOOK_ENTRY + ' 字'); continue }
        if (/<%[=_-]?[\s\S]*?%>/.test(content)) { problems.push('条目 ' + id + ' 含 EJS 模板，插件条目不支持'); continue }
        result.push({
          owner: pool.owner, source: pool.name, id, content,
          title: typeof entry.title === 'string' ? entry.title.trim().slice(0, 200) : '',
          keys: cleanKeys(entry.keys), secondaryKeys: cleanKeys(entry.secondaryKeys),
          constant: entry.constant === true, force: entry.force === true
        })
      }
      if (entries.length > MAX_POOL_ENTRIES) problems.push('每个来源最多 ' + MAX_POOL_ENTRIES + ' 条，多出的已忽略')
      reportPool(gameId, pool, stage, problems.length ? new Error(problems.slice(0, 3).join('；')) : null)
    }
    return result
  }

  const candidate = Object.freeze({
    async sections({ gameId, turn, source, settledReply = null }) {
      const registry = source === 'background' ? candidateSections
        : new Map([...candidateSections].filter(([, entry]) => !entry.requestOnly))
      const entries = Array.from(registry.values())
      return entries.length ? collectSections(registry, { gameId, turn, source, settledReply },
        '候选说明段落', await disabledForEntries(gameId, entries)) : []
    }
  })

  async function compactionNotes({ gameId }) {
    const entries = Array.from(compactionSections.values())
    return entries.length ? collectSections(compactionSections, { gameId }, '压缩说明段落', await disabledForEntries(gameId, entries)) : []
  }

  async function worldbookScanTexts({ gameId }) {
    const { disabled } = await choicesFor(gameId).catch(() => ({ disabled: new Set() }))
    return (await collectSections(worldbookScanSections, { gameId }, '世界书扫描文本', disabled)).map(i => i.text).filter(Boolean)
  }

  async function castAssetSources({ gameId }) {
    const { disabled } = await choicesFor(gameId).catch(() => ({ disabled: new Set() }))
    const url = v => typeof v === 'string' && v.length <= 4096 && /^(\/|https?:\/\/|data:image\/)/.test(v) ? v : ''
    const text = (v, max) => typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : ''
    const pictures = map => Object.fromEntries(Object.entries(map && typeof map === 'object' ? map : {}).slice(0, 64).map(([e, v]) => [text(e, 40), url(v)]).filter(([e, v]) => e && v))
    const result = []
    for (const entry of Array.from(castSources.values()).filter(e => !disabled.has(e.owner)).sort(byOwnerName)) {
      let list
      try { list = await bounded(entry.characters({ gameId }), '角色素材来源 ' + entry.name) }
      catch (error) { recordError(gameId, entry.owner, '角色素材来源 ' + entry.name, error); continue }
      for (const item of Array.isArray(list) ? list.slice(0, MAX_CAST_SOURCE_CHARACTERS) : []) {
        const name = text(item?.name, 60)
        if (!name) continue
        result.push({ name, aliases: (Array.isArray(item.aliases) ? item.aliases : []).map(a => text(a, 60)).filter(Boolean).slice(0, 20), avatarUrl: url(item.avatarUrl), avatars: pictures(item.avatars), sprites: pictures(item.sprites), plugin: entry.owner })
      }
    }
    return result
  }

  // Whether a tool of this game's list is switched on this turn (its plugin is in effect: settlementToolsFor).
  async function settlementToolEnabled(entry, context) {
    if (!entry.enabledFor) return true
    try { return await bounded(entry.enabledFor(context), '结算工具开关 ' + entry.name) === true }
    catch (error) { recordError(context.gameId, entry.owner, '结算工具开关 ' + entry.name, error); return false }
  }

  // Card plugins' tools exist only in their own games; stable order keeps the request prefix cacheable.
  async function settlementToolsFor(gameId) {
    const { disabled } = await choicesFor(gameId)
    return Array.from(settlementTools.values()).filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.name.localeCompare(b.name))
  }
  const settlement = Object.freeze({
    async tools({ gameId, turn }) {
      const entries = await settlementToolsFor(gameId)
      const enabled = await Promise.all(entries.map(entry => settlementToolEnabled(entry, { gameId, turn })))
      return entries.filter((_, i) => enabled[i]).map(entry => entry.tool)
    },
    async wanted({ gameId, turn }) {
      for (const entry of await settlementToolsFor(gameId)) {
        if (!entry.wanted) continue
        try { if (await bounded(entry.wanted({ gameId, turn }), '结算工具需求 ' + entry.name) === true && await settlementToolEnabled(entry, { gameId, turn })) return true }
        catch (error) { recordError(gameId, entry.owner, '结算工具需求 ' + entry.name, error) }
      }
      return false
    },
    async sections({ gameId, turn }) {
      const pending = deps.readPendingTurn ? await deps.readPendingTurn(gameId).catch(() => null) : null
      const current = pending && pending.turn === turn ? { text: pending.text, textVersion: pending.key } : {}
      return collectSections(settlementSections, { gameId, turn, ...current }, '结算说明段落', (await choicesFor(gameId)).disabled)
    },
    calls({ gameId, turn }) {
      let count = 0
      const toolErr = message => JSON.stringify({ ok: false, retryable: false, error: message })
      return async function call(name, args) {
        const entry = settlementTools.get(name)
        if (!entry) return toolErr('插件工具 ' + name + ' 已不可用')
        try {
          const { disabled } = await choicesFor(gameId)
          if (disabled.has(entry.owner)) return toolErr('插件 ' + entry.owner + ' 不在本局生效，不要调用它的工具；以结算任务里列出的可用插件工具为准')
          if (!await settlementToolEnabled(entry, { gameId, turn }) || settlementTools.get(name) !== entry) return toolErr('插件工具 ' + name + ' 当前未启用')
          if (++count > MAX_TOOL_CALLS_PER_SETTLEMENT) return toolErr('本轮插件工具调用次数已达上限，请继续完成结算')
          const value = await bounded(entry.execute({ gameId, turn, arguments: structuredClone(args ?? {}) }), '插件工具 ' + name)
          return (typeof value === 'string' ? value : JSON.stringify(value ?? { ok: true })).slice(0, MAX_TOOL_RESULT)
        } catch (error) {
          recordError(gameId, entry.owner, '结算工具 ' + name, error)
          return toolErr('插件工具执行失败：' + String(error?.message || error).slice(0, 500))
        }
      }
    }
  })

  const toolModesFor = name => toolScopes.get(name)?.modes.slice() ?? null
  const toolSkillsFor = name => toolSkillGates.get(name)?.skills.slice() ?? null

  async function playPluginToolNames(gameId, mode, { agent, session } = {}) {
    const declared = [...toolScopes.values()].filter(e => e.modes.includes('play') || e.modes.includes(mode))
    if (!declared.length) return new Set()
    const { game, disabled } = await choicesFor(gameId)
    if (!game) return new Set()
    const active = [], scope = agent || { session: session || { id: String(gameId) } }
    for (const entry of declared) {
      if (disabled.has(entry.owner)) continue
      if (typeof entry.when === 'function') {
        const ok = await Promise.resolve().then(() => entry.when({ agent: scope, signal: new AbortController().signal })).catch(() => false)
        if (!ok) continue
      }
      active.push(entry.name)
    }
    return new Set(active)
  }

  async function toolInstructionSections(gameId, names) {
    const entries = names.flatMap(name => { const e = toolScopes.get(name); return e?.text === undefined ? [] : [[name, e]] })
    return entries.length ? (await collectSections(new Map(entries), { gameId }, '工具说明', (await choicesFor(gameId)).disabled)).map(({ name, text }) => ({ name, text })) : []
  }

  async function mvuProvider(input = {}) {
    const gameId = gameIdOf(input.gameId)
    const material = deps.readPendingTurn ? await deps.readPendingTurn(gameId).catch(() => null) : null
    if (!material || material.turn !== Number(input.turn) || typeof material.key !== 'string') return null
    const choices = await choicesFor(gameId)
    const entries = Array.from(mvuSettlementProviders.values()).filter(e => choices.own.has(e.owner)).sort(byOwnerName)
    if (entries.length !== 1) {
      if (entries.length > 1) recordError(gameId, entries.map(e => e.owner).join(', '), 'mvuSettlementProvider', new Error('多个卡内提供器候选，拒绝随机接管'))
      return null
    }
    const entry = entries[0], { signal, ...payload } = input
    let result
    try {
      signal?.throwIfAborted()
      result = await boundedWithSignal(Promise.resolve().then(() => entry.settle({ ...structuredClone(payload), textVersion: material.key, ...(signal ? { signal } : {}) })), 'MVU 提供器 ' + entry.owner, signal)
    } catch (error) { recordError(gameId, entry.owner, 'mvuSettlementProvider', error); throw error }
    if (mvuSettlementProviders.get(entry.owner + '\u0000' + entry.name) !== entry) return null
    const latest = await choicesFor(gameId)
    if (!latest.own.has(entry.owner) || latest.disabled.has(entry.owner)) return null
    const current = await deps.readPendingTurn?.(gameId).catch(() => null)
    if (!current || current.turn !== material.turn || current.key !== material.key) return null
    if (result === null || result === false) return null
    if (!result || typeof result !== 'object' || !Array.isArray(result.operations)) throw new Error('MVU 提供器必须返回 { operations } 或 null')
    return { owner: entry.owner, operations: structuredClone(result.operations) }
  }

  async function mvuProviderActive({ gameId, owner } = {}) {
    const choices = await choicesFor(gameId)
    const entries = Array.from(mvuSettlementProviders.values()).filter(e => choices.own.has(e.owner))
    return entries.length === 1 && entries[0].owner === owner && !choices.disabled.has(owner)
  }

  const mvuProviderRegistered = owner => typeof owner === 'string' && Array.from(mvuSettlementProviders.values()).some(e => e.owner === owner)

  async function preparePlayerAction({ gameId, owner, name, payload, requestId }) {
    const key = owner + '\u0000' + name
    const entry = playerActions.get(key)
    if (!entry) throw new Error('行动未注册或已卸载')
    await requireEnabledGame(owner, gameId)
    const { turn, textVersion, busy, settled } = await turnState(gameId)
    if (busy || (turn && !settled)) throw new Error('请等待正文和结算完成')
    if (payload?.turn !== turn || (payload.textVersion || null) !== (textVersion || null)) throw new Error('行动版本已变化，请刷新后重新确认')
    const material = turn ? await requireTurn(gameId, turn) : null
    if (material && material.key !== textVersion) throw new Error('行动版本已变化')
    const variables = material ? await deps.readVariables(material) : null
    const state = { turn, textVersion, variables: structuredClone(variables) }
    const result = await bounded(entry.prepare({ gameId, requestId, payload: structuredClone(payload), state }), '玩家行动 ' + name)
    return { result, variables, current: () => playerActions.get(key) === entry }
  }

  async function variableReceiptAction({ gameId, turn, diagnosticId, owners }) {
    if (!Number.isSafeInteger(turn) || turn < 1 || typeof diagnosticId !== 'string' || !diagnosticId ||
      !Array.isArray(owners) || !owners.some(owner => typeof owner === 'string')) return null
    const { own } = await choicesFor(gameId)
    if (!owners.some(owner => own.has(owner))) return null
    const material = await readableTurn(gameId, turn)
    if (!material) return null
    const saved = await deps.readReceiptAction(material, diagnosticId)
    if (!saved || !own.has(saved.action.owner) || !owners.includes(saved.action.owner)) return null
    const { owner, name, data } = saved.action
    const key = owner + '\u0000' + name
    const entry = playerActions.get(key)
    if (!entry?.receiptPaths) return null
    const visibility = await deps.readReceiptVisibility(material)
    const paths = entry.receiptPaths({ data: structuredClone(data) })
    if (typeof paths?.then === 'function') { Promise.resolve(paths).catch(() => {}); return null }
    if (!Array.isArray(paths) || paths.length > 64) return null
    const values = {}
    for (const pointer of paths) {
      if (typeof pointer !== 'string' || !pointer.startsWith('/stat_data/') || pointer.length > 1024 ||
        /~(?![01])/.test(pointer) || matchMvuVisibilityRule(visibility, pointer, null)) continue
      const segments = pointerSegments(pointer).slice(1)
      if (segments.some(segment => !segment || segment.startsWith('$'))) continue
      const value = segments.reduce((node, segment) => node && typeof node === 'object' &&
        Object.hasOwn(node, segment) ? node[segment] : undefined, saved.statData)
      if (value === null || typeof value === 'boolean' || Number.isFinite(value) ||
        (typeof value === 'string' && value.length <= 4096)) values[pointer] = value
    }
    if (playerActions.get(key) !== entry || !Object.keys(values).length) return null
    return { owner, name, values }
  }

  async function mvuControllersFor(gameId) {
    if (!mvuControllers.size) return []
    const choices = await choicesFor(gameId)
    return Array.from(mvuControllers.values())
      .filter(e => !choices.disabled.has(e.owner))
      .sort(byOwnerName)
      .map(e => ({
        owner: e.owner,
        name: e.name,
        classification: e.classification ? structuredClone(e.classification) : null,
        derived: e.derived || null,
        derivedGraph: e.derivedGraph || null,
        foregroundHidden: Array.isArray(e.foregroundHidden) ? [...e.foregroundHidden] : null,
        foregroundVisible: Array.isArray(e.foregroundVisible) ? [...e.foregroundVisible] : null,
        ...(typeof e.hideCodeUpdatesFromForeground === 'boolean' ? { hideCodeUpdatesFromForeground: e.hideCodeUpdatesFromForeground } : {}),
        ...(typeof e.hideAllUpdatesFromForeground === 'boolean' ? { hideAllUpdatesFromForeground: e.hideAllUpdatesFromForeground } : {}),
        ...(typeof e.hideDirectoryFromForeground === 'boolean' ? { hideDirectoryFromForeground: e.hideDirectoryFromForeground } : {}),
        modulate: e.modulate,
        tick: e.tick,
        derive: e.derive
      }))
  }

  async function getMvuDependencyGraph(gameId, { card = null, inlineState = null, externalClassification = null } = {}) {
    const controllers = await mvuControllersFor(gameId)
    const classification = resolveMvuClassification({
      card,
      inlineState,
      externalClassification,
      pluginClassification: controllers.map(item => item?.classification).filter(Boolean)
    })
    return buildMvuDependencyGraph(controllers, { classification })
  }

  async function worldbookGatesFor(gameId) {
    if (!worldbookGates.size) return []
    const choices = await choicesFor(gameId)
    return Array.from(worldbookGates.values())
      .filter(e => !choices.disabled.has(e.owner))
      .sort((a, b) => a.owner.localeCompare(b.owner) || a.id - b.id)
      .map(e => ({ owner: e.owner, id: e.id, fn: e.fn }))
  }

  function recordWorldbookGateError(gameId, owner, error) {
    recordError(gameId || null, owner || 'unknown', '世界书门控', error)
  }

  function taskCatalog() {
    const item = (entry, kind) => ({
      task: 'plugin:' + entry.owner + ':' + entry.name, name: entry.title, plugin: entry.owner,
      member: entry.member ? pluginMemberId(entry.owner, entry.member) : '', lane: entry.member ? 'resident' : 'ephemeral',
      does: kind === 'manual' ? (entry.description || '插件的手动任务。') : '插件的结算任务，每轮' + TASK_PHASES[entry.phase] + '运行。',
      trigger: kind === 'manual' ? '玩家点插件的按钮，或插件自己启动。' : entry.runOnReply ? '每轮正文定稿后，与变量结算并行。' : '每轮变量结算' + (entry.phase === 'parallel' ? '时' : entry.phase === 'before' ? '前' : '后') + '。',
      lock: kind === 'manual'
    })
    const jobItem = entry => ({
      task: entry.id, name: entry.title, plugin: entry.owner,
      member: entry.member ? pluginMemberId(entry.owner, entry.member) : '', lane: entry.member ? 'resident' : 'ephemeral',
      does: entry.description || '插件声明的任务。', manual: '', needs: entry.needs.map(n => 'plugin:' + n), lock: false
    })
    return [...Array.from(settlementTasks.values(), e => item(e, 'settlement')), ...Array.from(manualTasks.values(), e => item(e, 'manual')), ...Array.from(jobs.values(), jobItem)]
      .sort((a, b) => a.plugin.localeCompare(b.plugin) || a.task.localeCompare(b.task))
  }

  async function galleryProvidersFor(sessionId) {
    const gameId = gameIdOf(sessionId)
    const context = await deps.resolveGalleryContext?.(gameId).catch(() => null)
    if (!context || context.sessionId !== gameId) return []
    const available = []
    for (const entry of galleryProviders.values()) {
      if (!entry.active) continue
      const scope = await accessScope(entry.owner)
      if (!scope || scope.cards.includes(context.cardPath)) available.push(entry)
    }
    return available
  }

  const galleryStillAvailable = async (entry, sessionId) => entry.active && (await galleryProvidersFor(sessionId)).includes(entry)

  async function providerItems(entry, sessionId) {
    const listed = await bounded(Promise.resolve().then(() => entry.list({ sessionId })), '画廊来源 ' + entry.owner, PLUGIN_TIMEOUT_MS)
    if (!Array.isArray(listed)) throw new Error('list 必须返回数组')
    return listed.slice(0, MAX_GALLERY_ITEMS).filter(item => item && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 256)
  }

  async function listGalleryProviderItems(sessionId) {
    const items = []
    for (const entry of await galleryProvidersFor(sessionId)) {
      try {
        const listed = await providerItems(entry, sessionId)
        if (!await galleryStillAvailable(entry, sessionId)) continue
        for (const item of listed.slice(0, MAX_GALLERY_ITEMS - items.length)) {
          items.push({
            id: galleryItemId(entry.owner, item.id), provider: entry.owner,
            caption: typeof item.caption === 'string' ? item.caption.slice(0, 500) : '',
            createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0,
            updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : 0
          })
        }
        if (items.length >= MAX_GALLERY_ITEMS) break
      } catch (error) { recordError(sessionId, entry.owner, '画廊列表', error) }
    }
    return items
  }

  async function readGalleryProviderImage(sessionId, itemId) {
    const decoded = parseGalleryItemId(itemId)
    const entry = (await galleryProvidersFor(sessionId)).find(i => i.owner === decoded?.owner)
    if (!entry || !decoded) throw fail('画廊图片不存在或不可用', 'TAVERN_PLUGIN_NOT_FOUND')
    const listed = await providerItems(entry, sessionId)
    if (!listed.some(i => i.id === decoded.id) || !await galleryStillAvailable(entry, sessionId)) throw fail('画廊图片不存在或不可用', 'TAVERN_PLUGIN_NOT_FOUND')
    const result = await bounded(Promise.resolve().then(() => entry.read({ sessionId, id: decoded.id })), '画廊图片 ' + entry.owner, PLUGIN_TIMEOUT_MS)
    if (!await galleryStillAvailable(entry, sessionId)) throw fail('画廊来源已卸载或不可用', 'TAVERN_PLUGIN_NOT_FOUND')
    const data = Buffer.isBuffer(result) ? result : result?.data
    if (!(Buffer.isBuffer(data) || data instanceof Uint8Array) || data.byteLength < 8 || data.byteLength > MAX_GALLERY_IMAGE_BYTES) throw new Error('画廊图片字节无效或超过 32 MB')
    const bytes = Buffer.from(data), actual = galleryImageType(bytes)
    if (!actual || (result?.mediaType && result.mediaType !== actual)) throw new Error('画廊图片必须是有效的 PNG、JPEG、WebP 或 GIF')
    return { data: bytes, mediaType: actual, length: bytes.length }
  }

  async function removeGalleryProviderItems(sessionId, ids) {
    const providers = await galleryProvidersFor(sessionId), results = [], groups = new Map()
    for (const itemId of ids) {
      const decoded = parseGalleryItemId(itemId)
      const entry = decoded && providers.find(i => i.owner === decoded.owner)
      if (!entry) { results.push({ versionId: String(itemId), ok: false, error: '图片不存在或来源不可用' }); continue }
      const group = groups.get(entry) || []
      group.push({ itemId: String(itemId), id: decoded.id })
      groups.set(entry, group)
    }
    for (const [entry, group] of groups) {
      try {
        const available = new Set((await providerItems(entry, sessionId)).map(i => i.id))
        for (const item of group) {
          try {
            if (!available.has(item.id) || !await galleryStillAvailable(entry, sessionId)) throw new Error('图片不存在或来源不可用')
            const result = await bounded(Promise.resolve().then(() => entry.remove({ sessionId, id: item.id })), '删除画廊图片 ' + entry.owner, PLUGIN_TIMEOUT_MS)
            if (!await galleryStillAvailable(entry, sessionId)) throw new Error('画廊来源已卸载或不可用')
            if (result !== true) throw new Error('来源未删除该图片')
            available.delete(item.id)
            results.push({ versionId: item.itemId, ok: true })
          } catch (error) {
            recordError(sessionId, entry.owner, '删除画廊图片', error)
            results.push({ versionId: item.itemId, ok: false, error: String(error?.message || error).slice(0, 200) })
          }
        }
      } catch (error) {
        recordError(sessionId, entry.owner, '画廊列表', error)
        for (const item of group) results.push({ versionId: item.itemId, ok: false, error: '画廊来源暂不可用' })
      }
    }
    const order = new Map(ids.map((id, i) => [String(id), i]))
    return results.sort((a, b) => (order.get(a.versionId) ?? 0) - (order.get(b.versionId) ?? 0))
  }

  return Object.freeze({
    resolveReadCapability, hostBehavior, writingPreparation, gameModes, bodyGenerators, taskCatalog, workbenchTasks, service,
    mvuProvider, mvuProviderActive, mvuProviderRegistered, preparePlayerAction, variableReceiptAction, mvuControllersFor, getMvuDependencyGraph, worldbookGatesFor, recordWorldbookGateError, capabilities, toolModesFor, playPluginToolNames,
    toolInstructionSections, toolSkillsFor, toolNetworkFor: name => toolNetworks.get(name)?.capability, foregroundPluginResults,
    callHandler, turnState, exportGame, importGame, turnSettled, castAnnotated, castAssetSources,
    gameRemoved, mediaRemoved, onPictureReady, imageGates, collectDamperQuestions,
    // A plugin is in use in a game while it runs (a guarded user plugin, or one the host loaded that has called in)
    // and the game's card does not leave it out.
    async pluginInGame(owner, gameId) { return Boolean(runtimeIdentity(owner) || loaderOrigins.has(owner)) && !(await choicesFor(gameId)).disabled.has(owner) },
    listGalleryProviderItems, readGalleryProviderImage, removeGalleryProviderItems,
    imageCharacters: (op, input) => imageCatalog.record(op, {}, input),
    imageCharacterLibraries: () => imageCatalog.recordLibraries({}),
    listImageLibrary: (kind, input) => imageCatalog.list(kind, {}, input),
    builtinPromptSection({ name, target, text, unbounded = false }, ctx = deps.ctx) {
      return register.call({ ctx }, sections, 'dsh-tavern\u0000' + target + '\u0000' + name,
        { owner: 'dsh-tavern', name, target, text, unbounded }, 'tavern builtin prompt section', 'Duplicate built-in prompt section')
    },
    speechProviders: (capability = 'synthesize') => Array.from(speechProviders.values()).filter(e => typeof e[capability] === 'function'),
    imageProviders: () => Array.from(imageProviders.values()),
    pricingProviders: () => Array.from(pricingProviders.values()),
    timelineChanged, checkVersions, pluginState, cardChanged, cardImporterFor, convertCard, cardImported,
    transformImportedCard,
    gameForked, forkTurns, promptSections, turnContext, guideSections, worldbookPoolEntries, worldbookScanTexts,
    settlement, candidate, compactionNotes, compactionPolicies, historyPolicies, replaceSettlement,
    runSettlementTasks, hasSettlementTasks, manualTaskFor, runManualTask, stopTasks: stopAllTasks, runningTask,
    gamePlugins, setGamePlugin, resetGamePluginSettings, pluginGameSettings
  })
}
