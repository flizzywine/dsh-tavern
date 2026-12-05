import { numberParagraphs } from './domain/stage-paragraphs.js'
import { createHostBehaviorPolicies } from './domain/plugin-host-behavior.js'
import { MAX_PLUGIN_DATA } from './domain/plugin-data-store.js'
import { createHash } from 'node:crypto'
import { createPluginGameModes } from './domain/plugin-game-mode.js'
import { createGameModeAgents } from './domain/game-mode-agents.js'
import { createPluginTaskExecution } from './domain/plugin-task-execution.js'
import { createBodyGenerationProviders, STCONTEXT_BODY_PROVIDER, stcontextDefaultMode } from './domain/body-generation-providers.js'
import { pluginMember, pluginMemberId, registerPluginMember } from './domain/background-members.js'
import { CUSTOM_EVENT, STORY_EVENTS } from './domain/story-events.js'
import { bounded, untilAborted } from './domain/plugin-callback.js'
import { createPluginImageCatalog } from './domain/plugin-image-catalog.js'
import { packPictureCopy } from './domain/image-character-appearance.js'
import path from 'node:path'
import { publicPluginMedia, pluginMediaSession } from './domain/plugin-media.js'
import { normalizeGameSettings, coerceSetting, settingValues } from './domain/plugin-game-settings.js'
import { TAVERN_PLUGIN_API_VERSION } from './domain/plugin-manifest.js'
import { createWritingPreparation } from './domain/writing-preparation.js'
import { assertToolParameterKeys } from './domain/tool-schema-keys.js'

// The public `tavern` service for third-party DSH plugins (docs/plugin-api.md).
// Only additive changes are allowed here: published plugins depend on every
// name and field. Internals are reached through `deps`, never exposed.
export { TAVERN_PLUGIN_API_VERSION }
const TRACKER = Symbol.for('cordis.tracker')
const SECTION_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const MAX_SECTION_TEXT = 8000
const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/
const HANDLER_NAME = /^[a-z0-9][a-z0-9._:/-]{0,95}$/
const MAX_HANDLER_ARGS = 256 * 1024
const MAX_HANDLER_RESULT = 4 * 1024 * 1024
const MAX_TOOL_RESULT = 20000
const MAX_TOOL_CALLS_PER_SETTLEMENT = 8
const MAX_WORLDBOOK_ENTRIES = 20
const MAX_WORLDBOOK_ENTRY = 4000
const MAX_POOL_ENTRIES = 200
const MAX_CAST_SOURCE_CHARACTERS = 50
// Read on every send, settlement and world book search: a slow plugin must not hold the game up.
const POOL_TIMEOUT_MS = 5000
const POOL_ENTRY_ID = /^[A-Za-z0-9._-]{1,64}$/
const PLUGIN_TIMEOUT_MS = 30000
const REPLACEMENT_TIMEOUT_MS = 120000
const MAX_MEMBER_SYSTEM = 20000
// 叙事阻尼器附加题：插件在宿主裁定前补问的题目，随阻尼器同一趟请求送出
const DAMPER_QUESTION_TIMEOUT_MS = 1500
const MAX_DAMPER_QUESTIONS_PER_PLUGIN = 6
const MAX_DAMPER_QUESTIONS_TOTAL = 10
const MAX_VARIABLES = 1024 * 1024
const MAX_EDIT_TEXT = 200000
// A regeneration's guidance (the 修改意见 of the 重新生成 panel), sent along with the turn's request.
const MAX_GUIDANCE = 20000
const MAX_HISTORY_TURNS = 50
const MAX_TASK_TITLE = 40
const MAX_TASK_DESCRIPTION = 500
const MAX_CARD_OPERATIONS = 200
const MAX_CARD_VALUE = 2 * 1024 * 1024
const TOOL_MODES = ['play', 'card', 'story', 'script']
const TASK_PHASES = Object.freeze({ before: '结算前', parallel: '与结算同时', after: '结算后' })
const MAX_PUBLISHED_STATE = 256 * 1024
const MAX_PUBLISHED_ENTRIES = 2000
const MAX_GALLERY_ITEMS = 2000
const MAX_GALLERY_IMAGE_BYTES = 32 * 1024 * 1024
const MAX_PACK_FILES = 5000
// Card files Tavern reads itself; a plugin importer never takes these.
const NATIVE_CARD_EXTENSIONS = new Set(['.png', '.json', '.charx', '.dshcard'])
const CARD_EXTENSION = /^\.[a-z0-9][a-z0-9._-]{0,19}$/

// Story moments plugins may follow (domain/story-events.js), and plugins' own (`<plugin>:<name>`).
const PLUGIN_STORY_EVENTS = STORY_EVENTS
const OWN_EVENT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
const MAX_EVENT_DATA = 8192
const MAX_OUTPUT = 65536
// Outputs live in plugin data beside the plugin's own records, under their own owner key.
const outputOwner = (plugin, name) => 'output:' + plugin + ':' + name
// A plugin's own moments per game in 10 s: two plugins answering each other cannot spin forever.
const MAX_OWN_EVENTS = 60

function callerOf(service) {
  const ctx = service && service.ctx
  const fiber = ctx && (ctx[Symbol.for('cordis.shadow')] ? Object.getPrototypeOf(ctx) : ctx).fiber
  const name = String(fiber && fiber.name || '').trim()
  if (!name || name === 'root') throw new Error('请在插件里通过 ctx.inject 取得 tavern 服务，并以 tavern.方法名() 的形式调用')
  return { fiber, name }
}

/** Register through the caller's Cordis fiber so plugin unload disposes it. */
// What a plugin hears of a story moment: the game, and the moment's plain fields.
function heardOf(event, gameId, payload) {
  const heard = { event, gameId }
  if (Number.isSafeInteger(payload?.turn)) heard.turn = payload.turn
  for (const key of ['kind', 'task', 'plugin', 'member', 'status', 'from']) if (typeof payload?.[key] === 'string' && payload[key]) heard[key] = payload[key]
  if (payload?.data !== undefined) heard.data = structuredClone(payload.data)
  return heard
}

function owned(service, register, label) {
  const ctx = service && service.ctx
  return ctx && typeof ctx.effect === 'function' ? ctx.effect(register, label) : register()
}

function positiveTurn(value) {
  const turn = Number(value)
  if (!Number.isSafeInteger(turn) || turn < 1) throw new Error('turn 必须是正整数')
  return turn
}

function playerNameOf(value) {
  if (typeof value !== 'string' || value.length > 80) throw new TypeError('playerName 必须是不超过 80 字的字符串')
  return value.trim() || '你'
}

function textOrFunction(text) {
  if (typeof text !== 'string' && typeof text !== 'function') throw new TypeError('text 必须是字符串或函数')
}

function sectionName(name) {
  if (typeof name !== 'string' || !SECTION_NAME.test(name)) throw new Error('name 只能用小写字母、数字、点、下划线和连字符')
}

function contextTarget(target) {
  if (!['story', 'call'].includes(target)) throw new TypeError("target must be 'story' or 'call'")
  return target
}

function taskKey(owner, name) { return owner + ':' + name }

function galleryItemId(owner, id) {
  return 'gallery:' + Buffer.from(JSON.stringify([owner, id]), 'utf8').toString('base64url')
}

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

function taskTitle(title, name) {
  if (title === undefined) return name
  if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TASK_TITLE) throw new Error('title 必须是 1–' + MAX_TASK_TITLE + ' 字')
  return title.trim()
}

function gameIdOf(value) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error('gameId 必须是非空字符串')
  return value
}

function boundedWithSignal(promise, label, signal, ms = PLUGIN_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let timer
    const finish = (callback, value) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      callback(value)
    }
    const abort = () => finish(reject, signal.reason || new Error(label + ' 已取消'))
    if (signal?.aborted) return abort()
    timer = setTimeout(() => finish(reject, new Error(label + ' 超过 ' + ms / 1000 + ' 秒未返回')), ms)
    signal?.addEventListener('abort', abort, { once: true })
    Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error))
  })
}

// A saved record of the image library that is linked to an asset-library figure: the figure's name, 触发词 and outfit
// names are the record's own (ADR 0011), so a change needs no write to the figure; release: the record's link to the
// figure ends (deleted or relinked) and the figure takes its identity back first.
function linkedRecordChange({ packId, figureId, release, identity } = {}) {
  if (typeof packId !== 'string' || !packId || typeof figureId !== 'string' || !figureId) throw new TypeError('packId、figureId 必须是素材库人物的 ID')
  if (release !== undefined && typeof release !== 'boolean') throw new TypeError('release 必须是布尔值')
  if (identity !== undefined && (!identity || typeof identity.name !== 'string' || typeof identity.match !== 'string'
    || !Array.isArray(identity.outfits) || identity.outfits.some(name => typeof name !== 'string'))) throw new TypeError('人物资料格式无效')
  return { packId, figureId, ...(release ? { release: true } : {}), ...(identity ? { identity } : {}) }
}

export function createTavernPluginApi(deps) {
  const workbenchTaskEntries = new Map()
  const guideSources = new Map()
  const settledHandlers = new Set()
  const removedHandlers = new Set()
  const mediaRemovedHandlers = new Set()
  // Host-only: Tavern's own readers of a finished plugin picture (the stage's CG sync); plugins never see this.
  const pictureObservers = new Set()
  const timelineHandlers = new Set()
  const castHandlers = new Set()
  const cardHandlers = new Set()
  const cardImporters = new Map()
  // Each plugin's own game settings (one declaration per plugin) and who listens for changes.
  const gameSettingDefs = new Map()
  const settingHandlers = new Set()
  const speechProviders = new Map()
  const imageProviders = new Map()
  const pricingProviders = new Map()
  const galleryProviders = new Map()
  const mvuSettlementProviders = new Map()
  // 插件注册的阻尼器附加题：{ owner, name, questions }
  const damperQuestionProviders = new Map()
  // Host-only: whoever prepares what a picture needs (the stage's 自动素材), behind tavern.beforeImagePlan /
  // beforeImageGenerate (null: nothing to wait for).
  let imageGateProvider = null
  // Runtime name -> 'host' | 'tavern' | 'conflict', as the Cordis loader attributes each caller's fiber
  // (deps.loaderOrigin). A plugin a host/profile entry loaded is global; only Tavern guards load card plugins.
  const loaderOrigins = new Map()
  function ownerOf(service) {
    const { fiber, name } = callerOf(service)
    const origin = deps.loaderOrigin?.(fiber)
    if (origin) {
      const seen = loaderOrigins.get(name)
      loaderOrigins.set(name, seen && seen !== origin ? 'conflict' : origin)
    }
    return name
  }
  const capabilities = Object.freeze({ settlementTasksOnReply: 1, turnParagraphs: 1, gameMode: 1, hostBehavior: 1, controlInput: 1, workbenchTask: 1, workbenchModeTab: 1, mvuSettlementProvider: 1, worldbookStrategy: 1, worldbookStaticSelection: 1, worldbookStrategyControl: 1, galleryProvider: 1, pricingProvider: 1, imageModels: 1, imageLibrary: 1, bodyGeneration: 1, bodyProjection: 1, stContractService: 1, guideSource: 1,
    ...(deps.scriptLibrary ? { scriptLibrary: 1, scriptLibraryRead: 1 } : {}),
    ...(deps.toolInstructions ? { toolInstructions: 1 } : {}),
    ...(deps.recallTaskHistory ? { taskHistoryRecall: 1 } : {}),
    ...(deps.writingSources ? { writingPreparation: 8 } : {}),
    ...(deps.readTavernSettings && deps.updateTavernSettings ? { bodyGenerationDefaults: 1 } : {}),
    ...(deps.generationPresets ? { generationPresets: 1 } : {}),
    ...(deps.regenerateLatest ? { regenerateTurn: 1 } : {}),
    ...(deps.decisionJudge ? { decisionJudge: 1 } : {}),
    ...(deps.damperSettings ? { damperSettings: 1 } : {}),
    ...(deps.readCharacterDesign && deps.saveCharacterDesign && deps.removeCharacterDesign ? { characterDesignTools: 1 } : {}),
    ...(deps.narrativeDamper ? { narrativeDamper: 1 } : {}) })
  // 叙事阻尼器设置的宿主实现（lib/domain/damper-settings.js）；缺失时如实报「不支持」，不假装成功。
  function requireDamperSettings() {
    if (!deps.damperSettings) {
      throw Object.assign(new Error('当前版本不支持叙事阻尼器设置接口'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    }
    return deps.damperSettings
  }
  // Allocated only when a plugin declares a read capability.
  let readDeclarations
  let readEpoch = 0
  const staleRead = () => Object.assign(new Error('Read capability was revoked'), { code: 'TAVERN_PLUGIN_READ_REVOKED' })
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
    const key = owner + ':' + name
    const entry = readDeclarations?.get(key)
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
      const result = await reader({ sessionId: binding.sessionId, anchor: structuredClone(binding.anchor),
        args: structuredClone(args), signal, scope: structuredClone(binding.scope) })
      if (!current()) throw staleRead()
      signal?.throwIfAborted()
      return result
    }
    return Object.freeze({ generation: String(epoch), sources: Object.freeze([...readers.keys()].sort()),
      readHistory: context => execute(readHistory, context),
      readSource: context => {
        const args = context?.args
        const reader = readers.get(args?.sourceId)
        if (!reader) throw new Error('Source is not authorized')
        if (Object.keys(args).some(key => !['sourceId', 'turn', 'para'].includes(key)) ||
          !Number.isSafeInteger(args.turn) || args.turn < 1 || args.turn > binding.anchor.turn ||
          (args.para !== undefined && (!Number.isSafeInteger(args.para) || args.para < 0 ||
            args.turn === binding.anchor.turn && binding.anchor.para !== undefined && args.para > binding.anchor.para))) {
          throw new Error('Query exceeds the bound anchor or contains unsupported fields')
        }
        return execute(reader, context)
      } })
  }
  const sections = new Map()
  const turnSections = new Map()
  const settlementSections = new Map()
  const settlementTools = new Map()
  const worldbookSources = new Map()
  const worldbookPools = new Map()
  const worldbookScanSections = new Map()
  const castSources = new Map()
  const handlers = new Map()
  const candidateSections = new Map()
  const compactionSections = new Map()
  const replacements = { settlement: new Map(), ledger: new Map() }
  const ledgerRuns = new Map()  // gameId → AbortController of a running ledger replacement
  const settlementTasks = new Map()
  const ownEvents = new Map()
  const manualTasks = new Map()
  // Task-table jobs plugins declared (tavern.job), by workflow id.
  const jobs = new Map()
  const toolScopes = new Map()
  const toolSkillGates = new Map()
  const toolNetworks = new Map()
  const reservedToolNames = new Set(deps.reservedToolNames || [])
  const notified = new Set()
  // The latest state each plugin published for its page side, per game and name (memory only).
  const publishedStates = new Map()
  const log = deps.logger || console
  const gameModes = createPluginGameModes({
    read: async gameId => {
      if (typeof gameId !== 'string' || !gameId) return null
      const game = await deps.resolveGame(gameId)
      return game ? deps.data.readMode(game.chatId) : null
    },
    write: async (gameId, revision, doc) => deps.data.writeMode((await requireGame(gameId)).chatId, revision, doc),
    allowed: async (owner, gameId) => {
      await requireGame(gameId)
      await guardScope(owner, { gameId })
      if ((await choicesFor(gameId)).disabled.has(owner)) throw new Error('本局已停用玩法插件')
    },
    runAgent: createGameModeAgents({ data: deps.data, resolveGame: requireGame, runTask: input => deps.runTask(input) }),
    foreground: deps.projectGameForeground,
    changed: gameId => deps.publishState?.(gameId, '@tavern', 'game-mode'),
  })

  const taskExecution = createPluginTaskExecution({
    runTask: deps.runTask, currentKey: deps.currentKey, data: deps.data,
    turnState, recallTaskHistory: deps.recallTaskHistory, readTaskVariables: deps.readTaskVariables,
    readLatestSettledTurn: deps.readLatestSettledTurn, readPendingTurn: deps.readPendingTurn,
    requireGame, choicesFor, snapshotOf, recordError, reservedToolNames, settlementTasks, manualTasks, workflow: deps.workflow,
  })
  const { runSettlementTasks, hasSettlementTasks, manualTaskFor, runManualTask, stopTasks, runningTask, checkVersions } = taskExecution
  const bodyGenerators = createBodyGenerationProviders({ allowed: async (owner, gameId) => {
    await guardScope(owner, { gameId })
    return !(await choicesFor(gameId)).disabled.has(owner)
  } })

  /** Log a plugin failure; Tavern carries on with its own behaviour. */
  function recordError(_gameId, owner, stage, error) {
    const message = String(error?.message || error).slice(0, 500)
    log.warn?.('dsh-tavern: 插件 ' + owner + ' 在「' + stage + '」出错: ' + message)
  }

  const imageCatalog = createPluginImageCatalog({ imageProviders, reportError: recordError, librariesChanged: () => deps.imageLibrariesChanged?.(),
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
      if (!game || game.sessionId !== gameId) throw Object.assign(new Error('会话不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      context.gameId = gameId
      context.card = game.cardPath || await deps.cardPathOf?.(gameId) || ''
    }
    if (input.card !== undefined) {
      const card = cardIdOf(input.card)
      if (context.gameId && context.card !== card) throw new Error('card 与 gameId 不匹配')
      context.card = card
    }
    // A card plugin must select its own card even for a global catalog query.
    await guardScope(ownerOf(caller), { ...context, card: context.card || '' })
    return context
  }

  /**
   * Which plugins take part in a game. Installed plugins take part in every game (players
   * switch them off globally, not per game); a card's own plugins only in that card's games.
   * Per-game switches, replacement choices and task order saved by older versions are ignored.
   */
  async function choicesFor(gameId) {
    const game = gameId ? await deps.resolveGame(String(gameId)).catch(() => null) : null
    const { elsewhere, own } = await cardPluginsFor(game)
    return { game, disabled: new Set(elsewhere), elsewhere, own, replacements: {}, disabledTasks: new Set(), taskOrder: [] }
  }

  /** Card plugins (card-plugins.js): those of another card than this game's, and this card's own. */
  async function cardPluginsFor(game) {
    const identities = [...(deps.runningUserPlugins?.values() || [])]
    const needsScope = identities.some(identity => identity?.origin !== 'global')
    if (!needsScope) return { elsewhere: new Set(), own: new Set() }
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

  function runtimeIdentity(owner) {
    return [...(deps.runningUserPlugins?.values() || [])].find(identity => identity.runtimeName === owner)
  }

  async function accessScope(owner) {
    const identity = runtimeIdentity(owner)
    if (identity?.origin === 'global') return null
    if (!identity && loaderOrigins.get(owner) === 'host') return null
    const scopes = deps.cardScope ? await deps.cardScope().catch(() => null) : null
    const scope = scopes?.get(owner)
    if (identity?.origin === 'card' && scope) return scope
    recordError(null, owner, '访问范围', new Error('运行身份未登记或卡内插件缺少有效 scope，拒绝访问'))
    return { cards: [] }
  }

  /** Only a trusted global identity grants unrestricted access. */
  async function guardScope(owner, input) {
    const scope = await accessScope(owner)
    if (!scope) return
    const refuse = () => { throw Object.assign(new Error('卡内插件 ' + owner + ' 只能用于它所在的人物卡'), { code: 'TAVERN_PLUGIN_SCOPE' }) }
    if (!scope.cards.length) refuse()
    if (input.card !== undefined && !scope.cards.includes(String(input.card))) refuse()
    if (input.gameId !== undefined && (typeof input.gameId !== 'string' || !scope.cards.includes(await deps.cardPathOf?.(input.gameId).catch(() => null)))) refuse()
  }

  function dispatch(handlers, payload, label, disabled) {
    for (const entry of Array.from(handlers)) {
      if (disabled?.has(entry.owner)) continue
      Promise.resolve().then(() => entry.handler(structuredClone(payload))).catch(error => recordError(payload.gameId, entry.owner, label, error))
    }
  }

  async function readableTurn(gameId, turn, caller) {
    const id = gameIdOf(gameId)
    const at = positiveTurn(turn)
    return (await deps.readTurn(id, at)) ?? (caller ? taskExecution.pendingReply(id, at, () => ownerOf(caller)) : null)
  }

  async function requireTurn(gameId, turn, caller) {
    const material = await readableTurn(gameId, turn, caller)
    if (!material) throw Object.assign(new Error('这一轮不存在或还没写完'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
    return material
  }

  async function snapshotOf(material) {
    const variables = deps.readVariables ? await deps.readVariables(material).catch(() => null) : null
    return {
      gameId: material.sessionId, turn: material.turn, textVersion: material.key, greeting: material.greeting === true,
      text: material.text, rawText: material.source,
      paragraphs: numberParagraphs(material.text),
      // assetPacks: the asset packs this card plays with, so a plugin can keep to the figures of this card's packs.
      card: { id: material.card.path, name: material.card.name, ...(deps.cardAssetPacks ? { assetPacks: await deps.cardAssetPacks(material.card.path) } : {}) },
      variables: variables ?? null
    }
  }

  /** The latest settled turn, shown in textVersion, of a game where this plugin is on. */
  async function writableTurn(owner, gameId, turn, textVersion, label) {
    const material = await requireTurn(gameId, turn)
    if ((await choicesFor(material.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
    if (typeof textVersion !== 'string' || textVersion !== material.key) throw Object.assign(new Error(label + ' 的 textVersion 不是这一轮当前显示的正文版本'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
    const latest = await deps.readLatestSettledTurn(material.sessionId)
    if (!latest || latest.turn !== material.turn) throw Object.assign(new Error(label + ' 只能用于最新一轮，且要等这一轮写完、后台结算结束'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
    return material
  }

  const turnStateRuns = new Map()

  /** Where a game stands now: its latest written turn, and whether a reply or settlement is under way. */
  async function turnState(gameId) {
    const id = gameIdOf(gameId)
    const inflight = turnStateRuns.get(id)
    if (inflight !== undefined) return structuredClone(await inflight)
    const work = (async () => {
      if (typeof deps.readTurnState === 'function') {
        const summary = await deps.readTurnState(id)
        if (!summary) throw Object.assign(new Error('这一局不存在或不是游玩对话'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
        const activity = deps.readActivity ? await deps.readActivity(summary.sessionId) : null
        const generating = activity?.generating === true, settling = activity?.settling === true
        return {
          gameId: summary.sessionId, turn: summary.turn, textVersion: summary.key, greeting: summary.greeting === true,
          generating, settling, busy: generating || settling, settled: summary.settled === true
        }
      }
      const game = await requireGame(id)
      const [latest, settled, activity] = await Promise.all([deps.readPendingTurn(game.sessionId), deps.readLatestSettledTurn(game.sessionId),
        deps.readActivity ? deps.readActivity(game.sessionId) : null])
      const generating = activity?.generating === true, settling = activity?.settling === true
      return {
        gameId: game.sessionId, turn: latest?.turn ?? 0, textVersion: latest?.key ?? null, greeting: latest?.greeting === true,
        generating, settling, busy: generating || settling,
        settled: !!latest && !!settled && settled.turn === latest.turn && settled.key === latest.key
      }
    })().finally(() => { if (turnStateRuns.get(id) === work) turnStateRuns.delete(id) })
    turnStateRuns.set(id, work)
    return structuredClone(await work)
  }

  function cardIdOf(card) {
    if (typeof card !== 'string' || !card.trim()) throw new TypeError('需要人物卡 id（listCards 返回的 id）')
    return card.trim()
  }

  async function requireGame(gameId) {
    const game = await deps.resolveGame(gameIdOf(gameId))
    if (!game) throw Object.assign(new Error('这一局不存在或不是游玩对话'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    return game
  }

  async function locateItem(itemId) {
    const sessionId = pluginMediaSession(itemId)
    const game = sessionId ? await deps.resolveGame(sessionId) : null
    if (!game) throw Object.assign(new Error('媒体项不存在或不属于本插件'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    return game
  }

  async function changed(gameId) {
    try { deps.publish(gameId) } catch {}
  }

  /** One registry entry per (plugin, name), removed when the plugin unloads. */
  function register(registry, key, entry, label, duplicate, changed = () => {}) {
    return owned(this, () => {
      if (registry.has(key)) throw new Error(duplicate)
      registry.set(key, entry); changed()
      return () => { if (registry.get(key) === entry) { registry.delete(key); changed() } }
    }, label)
  }

  function workbenchToolNames(names) {
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !name.trim() || name.trim() !== name)) {
      throw new TypeError('tools 必须是工具名称数组')
    }
    return new Set(names)
  }

  function workbenchModeTab(owner, modeTab, defaultOrder) {
    if (modeTab === undefined || modeTab === null) return null
    if (typeof modeTab !== 'object' || Array.isArray(modeTab)) throw new TypeError('modeTab 必须是对象')
    const label = typeof modeTab.label === 'string' ? modeTab.label.trim() : ''
    if (!label || label.length > 12) throw new TypeError('modeTab.label 必须是 1–12 字的字符串')
    const newLabel = modeTab.newLabel === undefined
      ? '＋ 新建' + label + '对话'
      : (typeof modeTab.newLabel === 'string' ? modeTab.newLabel.trim() : '')
    if (!newLabel || newLabel.length > 40) throw new TypeError('modeTab.newLabel 必须是 1–40 字的字符串')
    const historyLabel = modeTab.historyLabel === undefined
      ? label + '历史'
      : (typeof modeTab.historyLabel === 'string' ? modeTab.historyLabel.trim() : '')
    if (!historyLabel || historyLabel.length > 20) throw new TypeError('modeTab.historyLabel 必须是 1–20 字的字符串')
    const emptyNoun = modeTab.emptyNoun === undefined
      ? label + '对话'
      : (typeof modeTab.emptyNoun === 'string' ? modeTab.emptyNoun.trim() : '')
    if (!emptyNoun || emptyNoun.length > 20) throw new TypeError('modeTab.emptyNoun 必须是 1–20 字的字符串')
    const tabOrder = modeTab.order === undefined ? defaultOrder : modeTab.order
    if (!Number.isFinite(tabOrder)) throw new TypeError('modeTab.order 必须是有限数值')
    let panelId = ''
    if (modeTab.panelId !== undefined && modeTab.panelId !== null && modeTab.panelId !== '') {
      if (typeof modeTab.panelId !== 'string' || !SECTION_NAME.test(modeTab.panelId)) {
        throw new TypeError('modeTab.panelId 只能用小写字母、数字、点、下划线和连字符')
      }
      panelId = modeTab.panelId
    }
    return Object.freeze({
      label,
      newLabel,
      historyLabel,
      emptyNoun,
      order: tabOrder,
      ...(panelId ? { panelId, panelTabId: 'tavern-plugin:' + owner + ':' + panelId } : {})
    })
  }

  const workbenchTasks = {
    async list() {
      const entries = await Promise.all([...workbenchTaskEntries].map(async ([task, entry]) => {
        const { owner, label, description, order, modeTab } = entry
        if (await accessScope(owner) || workbenchTaskEntries.get(task) !== entry) return null
        return { task, label, description, order, ...(modeTab ? { modeTab } : {}) }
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
      const context = {
        gameId: chat.sessionId,
        chat: { mode: chat.mode, cardPath, task },
        card: cardPath ? { path: cardPath, name: chat.cardName } : null,
        resources: chat.workspace?.mountedResources || []
      }
      async function value(field, tools) {
        try {
          const source = entry[field]
          const input = tools === undefined ? context : { ...context, tools }
          const result = typeof source === 'function' ? await bounded(source(structuredClone(input)), '工作台任务 ' + field) : source
          if (field === 'tools') return workbenchToolNames(result)
          if (typeof result !== 'string') throw new TypeError(field + ' 必须返回字符串')
          return result.slice(0, MAX_SECTION_TEXT)
        } catch (error) {
          recordError(chat.sessionId, entry.owner, '工作台任务 ' + field, error)
          throw error
        }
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
    const entries = Array.from(registry.values()).filter(entry => !disabled?.has(entry.owner) && (entry.target || 'story') === (context.target || 'story')).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
    const collected = await Promise.all(entries.map(async entry => {
      const started = onTiming ? Date.now() : 0
      let text
      try {
        text = typeof entry.text === 'function'
          ? await bounded(entry.text({ ...structuredClone(context), ...(signal ? { signal } : {}) }), label)
          : entry.text
      }
      catch (error) { recordError(context.gameId, entry.owner, label, error); return null }
      finally { if (onTiming) onTiming({ owner: entry.owner, name: entry.name, durationMs: Date.now() - started }) }
      if (typeof text !== 'string' || !text.trim()) return null
      return { name: 'tavern-plugin:' + entry.owner + ':' + entry.name, owner: entry.owner,
        ...(entry.position === 'before' || entry.position === 'last' ? { position: entry.position } : {}),
        ...(entry.writingReference ? { writingReference: true } : {}),
        text: entry.unbounded ? text.trim() : text.trim().slice(0, MAX_SECTION_TEXT) }
    }))
    return collected.filter(Boolean)
  }

  // 宿主在阻尼器裁定前收集插件附加题：本局已关闭的插件与越权卡内插件都不参与
  async function collectDamperQuestions(input = {}) {
    const gameId = input.gameId === undefined || input.gameId === null ? '' : String(input.gameId)
    const { disabled, elsewhere } = gameId
      ? await choicesFor(gameId).catch(() => ({ disabled: new Set(), elsewhere: new Set() }))
      : { disabled: new Set(), elsewhere: new Set() }
    const context = {
      gameId: gameId || null,
      turn: Number(input.turn) || 0,
      input: String(input.input ?? '').slice(0, 4000),
      protocol: String(input.protocol || ''),
      capabilities: {
        noul: Boolean(input.capabilities?.noul),
        choice: Boolean(input.capabilities?.choice),
        score: Boolean(input.capabilities?.score)
      },
      stateSnapshot: input.stateSnapshot === undefined ? null : structuredClone(input.stateSnapshot),
      posture: String(input.posture ?? '').slice(0, 400)
    }
    const entries = Array.from(damperQuestionProviders.values())
      .filter(entry => !disabled.has(entry.owner) && !elsewhere.has(entry.owner))
      .sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
    const collected = []
    let total = 0
    for (const entry of entries) {
      if (total >= MAX_DAMPER_QUESTIONS_TOTAL) break
      let questions
      try {
        questions = await bounded(Promise.resolve().then(() => entry.questions(structuredClone(context))),
          '阻尼器附加题 ' + entry.name, DAMPER_QUESTION_TIMEOUT_MS)
      } catch (error) {
        recordError(gameId || null, entry.owner, '阻尼器附加题', error)
        continue
      }
      if (!Array.isArray(questions) || !questions.length) continue
      const room = Math.min(MAX_DAMPER_QUESTIONS_PER_PLUGIN, MAX_DAMPER_QUESTIONS_TOTAL - total)
      const picked = questions.filter(question => question !== null && typeof question === 'object').slice(0, room)
      if (!picked.length) continue
      total += picked.length
      collected.push({ owner: entry.owner, questions: picked.map(question => structuredClone(question)) })
    }
    return collected
  }

  const hostBehavior = createHostBehaviorPolicies({ allowed: async (owner, gameId) => {
    await guardScope(owner, { gameId })
    return !(await choicesFor(gameId)).disabled.has(owner)
  } })
  const writingPreparation = createWritingPreparation({
    allowed: async (owner, gameId) => {
      const folder = runtimeIdentity(owner)?.folder
      if (folder && deps.writingPluginEnabled?.(folder) === false) return false
      const { game, disabled } = await choicesFor(gameId)
      if (!game || disabled.has(owner)) return false
      const scope = await accessScope(owner)
      return !scope || scope.cards.includes(await deps.cardPathOf?.(gameId))
    },
    runAgent: (owner, input, writingPreparation, onToolResult) => taskExecution.runAgent(owner, input, { writingPreparation, onToolResult }),
    readSources: deps.writingSources
  })
  const service = {
    writingPreparation(input) {
      if (!capabilities.writingPreparation) throw new Error('当前宿主没有白手套 Agent 接口')
      const owner = ownerOf(this)
      return owned(this, () => writingPreparation.register(owner, input), 'tavern.writingPreparation()')
    },
    readCapability({ name, ...definition } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      const initial = readDefinition(definition)
      const key = owner + ':' + name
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
      return Object.freeze({ revoke, update(next) {
        if (readDeclarations?.get(key) !== entry) throw staleRead()
        const value = readDefinition(next)
        Object.assign(entry, value, { epoch: ++readEpoch })
      } })
    },
    hostBehavior(input) {
      const owner = ownerOf(this)
      return owned(this, () => hostBehavior.register(owner, input), 'tavern.hostBehavior()')
    },
    gameMode(input) {
      const owner = ownerOf(this)
      return owned(this, () => gameModes.register(owner, input), 'tavern.gameMode()')
    },
    ctx: deps.ctx,
    apiVersion: TAVERN_PLUGIN_API_VERSION,
    // Managed modules opt in; ordinary plugins keep their existing API and card scope.
    get modHostApi() {return deps.modHost?.apiVersion ?? null},
    registerMod(manifest, implementation) {
      const owner = ownerOf(this)
      const ctx = this.ctx
      // Stage can arrive after card plugins and can be stopped independently.
      // Bind to each service lifetime, owned by the calling plugin's fiber.
      if (typeof ctx?.inject === 'function') return owned(this, () => {
        const binding = ctx.inject(['tavernManagedModules'], child => {
          child.effect(() => child.get('tavernManagedModules').register(owner, manifest, implementation), 'tavern managed mod binding')
        })
        return () => binding.dispose()
      }, 'tavern.registerMod()')
      const host=deps.modHost
      if (!host) throw new Error('Managed module host is not enabled')
      return owned(this, () => host.register(owner, manifest, implementation), 'tavern.registerMod()')
    },
    capabilities,

    mvuSettlementProvider({ name, settle } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof settle !== 'function') throw new TypeError('settle 必须是函数')
      const entry = { owner, name, settle }
      return register.call(this, mvuSettlementProviders, owner + '\u0000' + name, entry,
        'tavern.mvuSettlementProvider()', 'MVU 提供器 ' + name + ' 已注册')
    },

    registerGalleryProvider({ list, read, remove } = {}) {
      const owner = ownerOf(this)
      if (typeof list !== 'function' || typeof read !== 'function' || typeof remove !== 'function') {
        throw new TypeError('list、read、remove 都必须是函数')
      }
      return owned(this, () => {
        if (galleryProviders.has(owner)) throw new Error('本插件已经注册了画廊来源')
        const entry = { owner, list, read, remove, active: true }
        galleryProviders.set(owner, entry)
        return () => { entry.active = false; if (galleryProviders.get(owner) === entry) galleryProviders.delete(owner) }
      }, 'tavern.registerGalleryProvider()')
    },

    onTurnSettled(handler) {
      if (typeof handler !== 'function') throw new TypeError('onTurnSettled 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { settledHandlers.add(entry); return () => settledHandlers.delete(entry) }, 'tavern.onTurnSettled()')
    },

    // 正文流式润色：注册一个改写器后，故事正文的 token 流会在写出前按段落过一遍这里。
    // plan(buffer, {eof}) 给出可以切走的字符数（null = 继续等）；rewrite(text, context) 返回改写后的文字。
    // 只在纯文本正文流生效；tool 提交的正文仍走结算后的 editTurn。
    replyRewriter({ plan, rewrite } = {}) {
      const owner = ownerOf(this)
      if (typeof plan !== 'function' || typeof rewrite !== 'function') throw new TypeError('replyRewriter 需要 plan 与 rewrite 两个函数')
      if (!deps.replyStreamRewriters) throw new Error('宿主没有正文流式改写能力，请更新酒馆本体')
      return owned(this, () => deps.replyStreamRewriters.register(owner, { plan, rewrite }), 'tavern.replyRewriter()')
    },

    // The image plugin's gates (its optional host hooks): it plans a committed reply once beforeImagePlan returns, and draws a
    // picture once beforeImageGenerate does, skipping it on {skip, reason}. Tavern releases a turn once its new people are
    // written (their 人物库 records exist, with their 外貌), and a picture once each of its people linked to a pack figure
    // without a 参考图 has one: their 人设图 is drawn first; at once when nothing is being prepared. The answer's
    // `outfits` ({[characterId]: outfitId}) names the outfit the stage has each linked person wear at the anchor paragraph (a record's
    // outfit ids are its figure's outfit keys): the stage is the one authority on what a person wears now.
    async beforeImagePlan({ gameId, turn, signal } = {}) {
      if (typeof gameId !== 'string' || !gameId || !Number.isSafeInteger(turn)) throw new TypeError('beforeImagePlan 需要 gameId 与整数 turn')
      if (!imageGateProvider) return
      await imageGateProvider.beforePlan({ gameId, turn, signal })
    },
    async imagePackCharacters({ gameId, turn, anchor, para, subjects, includeReferences = true } = {}) {
      if (!deps.imagePackCharacters) return []
      const owner = ownerOf(this)
      await guardScope(owner, { gameId })
      const material = await requireTurn(gameId, turn, this)
      const packIds = await deps.cardAssetPacks(material.card.path)
      const worn = subjects && imageGateProvider ? await imageGateProvider.wearing({ gameId, turn, anchor, ...(para ? { para } : {}) }) : []
      return deps.imagePackCharacters(packIds, subjects?.map(subject => ({
        ...subject, outfitId: subject.outfitId || worn.find(row => subject.characterId === `pack:${row.packId}:${row.figureId}`)?.outfitKey,
      })), includeReferences === true)
    },
    // The pictures of asset-library figures, read where they live (the pack), for records linked to them
    // (figurePackId, figureId): [{packId, figureId, identity, outfits: {[outfit id]: {picture, borrowed}}}], each picture
    // a reference descriptor {id: sha256, mediaType, byteLength, name}. `identity` is the person's 人设图; an outfit's
    // picture is its 服装设定图, or (borrowed) the resting 立绘 it lends when the record has no picture of its own.
    // readFigurePicture({packId, figureId, id}) → {data: Uint8Array, mediaType}.
    async figurePictures({ figures } = {}) {
      if (!deps.figurePictures) return []
      if (!Array.isArray(figures)) throw new TypeError('figurePictures 需要 figures 数组')
      return deps.figurePictures(figures)
    },
    async readFigurePicture({ packId, figureId, id } = {}) {
      if (!deps.readFigurePicture) throw Object.assign(new Error('素材库未启用'), { code: 'NOT_FOUND' })
      return deps.readFigurePicture({ packId, figureId, id })
    },
    async beforeImageGenerate({ gameId, turn, anchor, para, subjects, signal } = {}) {
      if (typeof gameId !== 'string' || !gameId || !Array.isArray(subjects) || subjects.length > 16) throw new TypeError('beforeImageGenerate 需要 gameId 与最多 16 个 subjects')
      if (!imageGateProvider) return {}
      const ids = [...new Set(subjects.map(subject => subject?.characterId).filter(id => typeof id === 'string' && id))]
      const libraries = ids.length ? await imageCatalog.recordLibraries({}) : []
      const records = (await Promise.all(ids.flatMap(characterId => libraries.map(({ providerId }) => imageCatalog.record('getCharacter', {}, { providerId, characterId })
        .then(found => found.character, error => { if (error.code === 'NOT_FOUND') return null; throw error }))))).filter(Boolean)
      const linked = records.filter(record => record.figureId && record.figurePackId)
      const worn = linked.length && Number.isSafeInteger(turn) ? await imageGateProvider.wearing({ gameId, turn, anchor, ...(para ? { para } : {}) }) : []
      const outfits = Object.fromEntries(linked.flatMap(record => {
        const row = worn.find(item => item.packId === record.figurePackId && item.figureId === record.figureId)
        return row && record.outfits?.some(outfit => outfit.id === row.outfitKey) ? [[record.id, row.outfitKey]] : []
      }))
      const answer = Object.keys(outfits).length ? { outfits } : {}
      const drawn = deps.figurePictures && linked.length ? await deps.figurePictures(linked.map(record => ({ packId: record.figurePackId, figureId: record.figureId }))) : []
      const figures = linked.filter(record => (!record.referenceImage || packPictureCopy(record.referenceImage, record.name))
        && !drawn.some(row => row.identity && row.packId === record.figurePackId && row.figureId === record.figureId))
        .map(record => ({ packId: record.figurePackId, figureId: record.figureId, name: record.name }))
      if (!figures.length) return answer
      const { unavailable } = await imageGateProvider.awaitReferences({ gameId, figures: figures.map(({ packId, figureId }) => ({ packId, figureId })), signal })
      const missing = figures.filter(figure => unavailable.some(ref => ref.packId === figure.packId && ref.figureId === figure.figureId))
      return missing.length ? { skip: true, reason: '「' + missing.map(figure => figure.name).join('、') + '」的人设图没有画出来，有他们的图这次没有出' } : answer
    },

    // A moment of the event table, Tavern's (玩家发送, 正文开始, 正文写完, 本轮结算完, 回合作废,
    // 剧情回退或改写, 任务完成) or a plugin's own ('<plugin>:<name>', see emit): the handler is
    // listed there as this plugin's and hears { event, gameId, ... } in the games that have it on.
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
        const heard = heardOf(event, gameId, payload)
        try { await bounded(handler(heard), 'tavern.on(' + event + ')') }
        catch (error) { recordError(gameId, owner, '剧情事件 ' + (PLUGIN_STORY_EVENTS[event] || event), error) }
      }), 'tavern.on()')
    },

    // A task of the task table, declared like Tavern's own: the moments that start it (`on`),
    // or the plugin tasks it runs after (`needs`: '<plugin>:<task>' — once they all finished
    // the same turn), when it runs (`if`, given what started it) and its `run`. What `run`
    // returns is its output for that turn: tasks that need it hear it as needs['<plugin>:<task>'].
    // It is listed on the 后台任务 page; `member` names the plugin member it works through
    // (runTask with that member), `description` what it does and `condition` its `if` in words.
    job({ name, title, description, condition, on, needs, member, if: when, run } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !OWN_EVENT_NAME.test(name)) throw new Error('任务名只能用小写字母、数字、点、下划线和连字符，最多 64 个字符')
      const events = on === undefined ? [] : (Array.isArray(on) ? on : [on])
      if (events.some(event => !Object.hasOwn(PLUGIN_STORY_EVENTS, event) && !CUSTOM_EVENT.test(String(event)))) {
        throw new Error('on 只能是 ' + Object.keys(PLUGIN_STORY_EVENTS).join('、') + '，或别的插件的事件「插件名:事件名」')
      }
      const after = needs === undefined ? [] : (Array.isArray(needs) ? needs : [needs])
      if (after.some(need => !CUSTOM_EVENT.test(String(need)))) throw new Error('needs 写成「插件名:任务名」')
      if (events.length === 0 && after.length === 0) throw new Error('tavern.job() 需要 on 或 needs')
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
        const stop = deps.workflow.job({ id, task: id, name: '插件「' + owner + '」' + entry.title, condition: String(condition || ''),
          on: events, needs: entry.needs.map(need => 'plugin:' + need),
          // A failing condition is this plugin's error, and the task does not run.
          if: async (payload, event) => {
            if ((await choicesFor(payload.gameId)).disabled.has(owner)) return false
            try { return !when || Boolean(await when(heard(payload, event))) }
            catch (error) { recordError(payload.gameId, owner, '任务 ' + entry.title, error); return false }
          },
          // A failing run is recorded as this plugin's error and leaves no output.
          run: async (payload, event) => {
            try { return await bounded(run(heard(payload, event)), 'tavern.job(' + name + ')') }
            catch (error) { recordError(payload.gameId, owner, '任务 ' + entry.title, error); throw error }
          } })
        jobs.set(id, entry)
        return () => { stop(); if (jobs.get(id) === entry) jobs.delete(id) }
      }, 'tavern.job()')
    },

    // Announce a moment of this plugin, '<this plugin>:<name>': others follow it with tavern.on and
    // hear { event, gameId, from, data }. Data is small (≤ 8 KB JSON): ids and flags; what they
    // point at is read through readOutput.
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

    onGameRemoved(handler) {
      if (typeof handler !== 'function') throw new TypeError('onGameRemoved 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { removedHandlers.add(entry); return () => removedHandlers.delete(entry) }, 'tavern.onGameRemoved()')
    },

    // The player removed pictures this plugin attached (第 5 版): drop the plugin's own copies.
    onMediaRemoved(handler) {
      if (typeof handler !== 'function') throw new TypeError('onMediaRemoved 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { mediaRemovedHandlers.add(entry); return () => mediaRemovedHandlers.delete(entry) }, 'tavern.onMediaRemoved()')
    },

    onTimelineChanged(handler) {
      if (typeof handler !== 'function') throw new TypeError('onTimelineChanged 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { timelineHandlers.add(entry); return () => timelineHandlers.delete(entry) }, 'tavern.onTimelineChanged()')
    },

    // Who says each quoted line and how they feel (Wiki「设计：cast-presentation」), annotated by settlement.
    onCastAnnotated(handler) {
      if (typeof handler !== 'function') throw new TypeError('onCastAnnotated 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { castHandlers.add(entry); return () => castHandlers.delete(entry) }, 'tavern.onCastAnnotated()')
    },

    async getCast({ gameId, turn } = {}) {
      const game = await requireGame(gameId)
      return (await deps.readCast?.(game.sessionId, positiveTurn(turn))) ?? null
    },

    // The card's characters with their avatar and expression sprites, as URLs a page can show.
    async getCastAssets({ gameId } = {}) {
      const game = await requireGame(gameId)
      return (await deps.readCastAssets?.(game.sessionId)) ?? null
    },

    // Characters a plugin offers to this game's cast: avatars and expression sprites it keeps itself
    // (a DSH card's packs, say). The player's own assets win; what the player lacks is filled from these.
    castAssetSource({ name, characters } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof characters !== 'function') throw new TypeError('characters 必须是函数')
      return register.call(this, castSources, owner + '\u0000' + name, { owner, name, characters }, 'tavern.castAssetSource()', '角色素材来源 ' + name + ' 已注册')
    },

    // The asset packs this game's card carries (DSH cards): opaque data the plugin reading their
    // `format` interprets. Files are read by path, or loaded in the page from `baseUrl + path`.
    async listCardPacks({ gameId } = {}) {
      const game = await requireGame(gameId)
      return structuredClone((await deps.listCardPacks?.(game.sessionId)) || [])
    },

    async readCardPackFile({ gameId, pack, path } = {}) {
      const game = await requireGame(gameId)
      if (typeof pack !== 'string' || typeof path !== 'string' || !path) throw new TypeError('readCardPackFile 需要 pack 和 path')
      if (!deps.readCardPackFile) throw Object.assign(new Error('当前版本不支持素材包'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return await deps.readCardPackFile(game.sessionId, pack, path)
    },

    // A speech channel of the plugin's own: it joins the voice service as provider 'tavern-plugin:<owner>:<id>'
    // (its voices are the catalogue, version its revision). recognize alone offers speech recognition only.
    speechProvider({ id, label, description = '', voices = [], defaultVoice = '', version = '', synthesize, recognize } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (typeof synthesize !== 'function' && typeof recognize !== 'function') throw new TypeError('speechProvider requires synthesize or recognize')
      if (synthesize !== undefined && typeof synthesize !== 'function' || recognize !== undefined && typeof recognize !== 'function') throw new TypeError('speechProvider capabilities must be functions')
      if (!Array.isArray(voices) || voices.some(voice => typeof voice !== 'string')) throw new TypeError('voices 必须是文本数组')
      if (typeof version !== 'string' || version.length > 40) throw new TypeError('version 必须是不超过 40 字的字符串')
      const key = owner + '/' + id
      const entry = { id: key, owner, label: label.trim(), description: String(description).slice(0, 300), voices: voices.slice(0, 200), defaultVoice: String(defaultVoice || ''), version,
        ...(synthesize ? {synthesize: input => bounded(synthesize(input), '配音渠道 ' + key, REPLACEMENT_TIMEOUT_MS).catch(error => { recordError(null, owner, '配音', error); throw error })} : {}),
        ...(recognize ? {recognize: input => bounded(recognize(input), 'Recognition ' + key, REPLACEMENT_TIMEOUT_MS)} : {}) }
      return register.call(this, speechProviders, key, entry, 'tavern.speechProvider()', '配音渠道 ' + id + ' 已注册', () => deps.speechProvidersChanged?.())
    },

    // Picture generation Tavern itself asks for (stage asset packs). Tavern keeps no image channels:
    // status() → { ready, reason?, model?, maxReferences } describes the plugin's current channel;
    // generate({ prompt, references: [{ data, mediaType }], width, height, background, quality, signal })
    // → { data, mediaType }. A thrown error with requestMayHaveSucceeded === false says nothing was billed.
    // presets(): optional read-only list of the style presets generate({ promptPreset }) accepts (the selected one `active`).
    // registerPreset(definition) → undo: optional; Tavern registers the styles a card or a pack carries (随卡 / 随包) with it.
    imageProvider({ id, label, status, generate, models, presets, registerPreset } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (typeof status !== 'function') throw new TypeError('imageProvider 需要 status 函数')
      if (typeof generate !== 'function') throw new TypeError('imageProvider 需要 generate 函数')
      if (models !== undefined && typeof models !== 'function') throw new TypeError('models 必须是函数')
      if (presets !== undefined && typeof presets !== 'function') throw new TypeError('presets 必须是函数')
      if (registerPreset !== undefined && typeof registerPreset !== 'function') throw new TypeError('registerPreset 必须是函数')
      const key = owner + '/' + id
      const entry = { id: key, owner, label: label.trim(), models, presets, registerPreset,
        status: async (input = {}) => {
          const value = await bounded(Promise.resolve().then(() => status({ ...input })), '生图渠道 ' + key, POOL_TIMEOUT_MS)
          const maxReferences = Number.isSafeInteger(value?.maxReferences) && value.maxReferences > 0 ? value.maxReferences : 0
          return { ready: value?.ready === true, reason: String(value?.reason || '').slice(0, 200), model: String(value?.model || '').slice(0, 100), maxReferences }
        },
        generate: input => Promise.resolve().then(() => generate(input)).catch(error => { recordError(null, owner, '生图', error); throw error }) }
      return register.call(this, imageProviders, key, entry, 'tavern.imageProvider()', '生图渠道 ' + id + ' 已注册')
    },

    // Draw one picture on the channel the image plugin offers (tavern.imageProvider), the one Tavern's asset pictures use:
    // { prompt, width, height, background?, quality?, references?: [{ data, mediaType }] (PNG/JPEG/WebP, ≤ 8 MiB each),
    // signal? } → { data, mediaType, provider?, model?, cost: { usd, estimated, model, usage } } (cost from the usage the
    // channel returned, else estimated from the request; usd is null for a model without a listed price). Shares their limit of four in flight. Errors carry code NOT_CONFIGURED /
    // UNSUPPORTED_CHANNEL / INVALID_ARGUMENT / BUSY / GENERATION_FAILED; mayHaveCharged === true when a request went out.
    async generateImage(input = {}) {
      if (!deps.generateImage) throw Object.assign(new Error('当前版本不支持生图'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const context = await imageContext(this, input)
      const source = await imageCatalog.select(context, input)
      return await deps.generateImage(input, source)
    },

    async listImageModels(input = {}) {
      return imageCatalog.listModels(await imageContext(this, input))
    },

    registerImageLibrary(input = {}) {
      const owner = ownerOf(this)
      return owned(this, () => imageCatalog.registerLibrary(owner, input), 'tavern.registerImageLibrary()')
    },

    writingFigureRecords() { return deps.writingFigureRecords?.() === true },

    // An image library saving records linked to asset-library figures (name, 触发词, outfit names, or a link that ends):
    // the library reads those figures again, and a link that ends gives the figure its identity back in the same save.
    async saveLinkedRecords({ changes, receipt } = {}, save) {
      const owner = ownerOf(this)
      if (deps.cardScope && (await deps.cardScope().catch(() => null))?.get(owner)) throw Object.assign(new Error('卡内插件不能修改素材库人物'), { code: 'TAVERN_PLUGIN_SCOPE' })
      if (!Array.isArray(changes) || !changes.length || typeof save !== 'function') throw new TypeError('需要人物修改及保存回调')
      const edits = changes.map(linkedRecordChange)
      const keys = new Set(edits.map(({ packId, figureId }) => JSON.stringify([packId, figureId])))
      if (keys.size !== edits.length) throw new TypeError('同一素材库人物只能修改一次')
      if (!deps.saveLinkedRecords) throw Object.assign(new Error('素材库未启用'), { code: 'NOT_CONFIGURED' })
      return await deps.saveLinkedRecords(edits, receipt, save)
    },

    async listImageCharacters(input = {}) {
      return imageCatalog.list('characters', await imageContext(this, input), input)
    },

    async listImageOutfits(input = {}) {
      return imageCatalog.list('outfits', await imageContext(this, input), input)
    },

    // What the session's model costs, for the presentation's getModelPricing (one per plugin; the first registered answers):
    // quote({ provider, model, reasoningEffort? }) → { available: true, rates: { input, output, cacheRead, cacheWrite } }
    // in USD per million tokens, or { available: false, reason }.
    pricingProvider({ quote } = {}) {
      const owner = ownerOf(this)
      if (typeof quote !== 'function') throw new TypeError('pricingProvider 需要 quote 函数')
      const entry = { owner, quote: selection => bounded(Promise.resolve().then(() => quote(structuredClone(selection))), '价格提供方 ' + owner).catch(error => { recordError(null, owner, '价格', error); throw error }) }
      return register.call(this, pricingProviders, owner, entry, 'tavern.pricingProvider()', '插件 ' + owner + ' 已提供价格')
    },

    // Say a line in its voice through the voice service: { url, mediaType }, or null when there is no voice service,
    // the voice is the browser's own, or narration is off.
    async synthesizeSpeech({ gameId, speaker, text, emotion, narration } = {}) {
      const game = await requireGame(gameId)
      if (typeof text !== 'string' || !text.trim()) throw new TypeError('text 必须是非空字符串')
      const result = await deps.synthesizeSpeech?.(game.sessionId, { speaker: typeof speaker === 'string' ? speaker : '', text, emotion: typeof emotion === 'string' ? emotion : 'neutral', narration: narration === true })
      return result && result.url ? { url: result.url, mediaType: result.mediaType } : null
    },

    async saveTurnData({ gameId, turn, textVersion, data } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(gameId)
      const at = positiveTurn(turn)
      const key = await deps.currentKey(game.sessionId, at)
      if (!key) throw Object.assign(new Error('这一轮不存在'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
      if (textVersion !== undefined && textVersion !== key) throw Object.assign(new Error('textVersion 不是这一轮当前显示的正文版本'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
      if (data === undefined) throw new TypeError('data 不能省略；要清除这一轮的数据请传 null')
      await deps.data.saveTurn({ chatId: game.chatId, owner, turn: at, key, data })
      return { turn: at, textVersion: key }
    },

    async readTurnData({ gameId, turn } = {}) {
      const owner = ownerOf(this)
      const game = await deps.resolveGame(gameIdOf(gameId))
      if (!game) return null
      const keys = new Map()
      for (const record of await deps.data.turnsUpTo({ chatId: game.chatId, owner, turn: positiveTurn(turn) })) {
        if (!keys.has(record.turn)) keys.set(record.turn, await deps.currentKey(game.sessionId, record.turn))
        if (keys.get(record.turn) === record.key) return { turn: record.turn, textVersion: record.key, data: structuredClone(record.data) }
      }
      return null
    },

    // A named output of this plugin for a turn, which every plugin may read (readOutput): what an
    // event points at, such as a map's 信号强度 for a phone. Kept per turn and text version like
    // turn data, so a rollback or a regenerated reply drops it.
    async publishOutput({ gameId, turn, name, value } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !OWN_EVENT_NAME.test(name)) throw new Error('产出名只能用小写字母、数字、点、下划线和连字符，最多 64 个字符')
      const game = await requireGame(gameId)
      const at = positiveTurn(turn)
      const key = await deps.currentKey(game.sessionId, at)
      if (!key) throw Object.assign(new Error('这一轮不存在'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
      if (value === undefined) throw new TypeError('value 不能省略；要清除请传 null')
      if (JSON.stringify(value).length > MAX_OUTPUT) throw new Error('产出最多 64 KB')
      await deps.data.saveTurn({ chatId: game.chatId, owner: outputOwner(owner, name), turn: at, key, data: value })
      return { turn: at, textVersion: key }
    },

    // Another plugin's (or this one's) output: the latest one at or before `turn` (the latest of
    // all without it) whose turn still shows the text it was made for; null when there is none.
    async readOutput({ gameId, turn, plugin, name } = {}) {
      if (typeof plugin !== 'string' || !plugin || typeof name !== 'string' || !name) throw new TypeError('readOutput 需要 plugin 和 name')
      const game = await deps.resolveGame(gameIdOf(gameId))
      if (!game) return null
      const keys = new Map()
      for (const record of await deps.data.turnsUpTo({ chatId: game.chatId, owner: outputOwner(plugin, name), turn: turn === undefined ? Number.MAX_SAFE_INTEGER : positiveTurn(turn) })) {
        if (!keys.has(record.turn)) keys.set(record.turn, await deps.currentKey(game.sessionId, record.turn))
        if (keys.get(record.turn) === record.key) return { plugin, name, turn: record.turn, textVersion: record.key, value: structuredClone(record.data) }
      }
      return null
    },

    async saveGameData({ gameId, data } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(gameId)
      if (data === undefined) throw new TypeError('data 不能省略；要清除请传 null')
      await deps.data.saveGame({ chatId: game.chatId, owner, data })
    },

    async readGameData({ gameId } = {}) {
      const owner = ownerOf(this)
      const game = await deps.resolveGame(gameIdOf(gameId))
      return game ? deps.data.readGame({ chatId: game.chatId, owner }) : null
    },

    // The plugin's own data, not tied to a game: kept outside its folder, so updates keep it.
    async savePluginData({ data } = {}) {
      const owner = ownerOf(this)
      if (!deps.pluginData) throw new Error('当前 Tavern 不支持插件数据')
      await deps.pluginData.save(owner, data)
    },
    ...(deps.pluginData?.update ? { async updatePluginData(update) {
      const owner = ownerOf(this)
      if (typeof update !== 'function') throw new TypeError('updatePluginData 需要更新函数')
      return await deps.pluginData.update(owner, update)
    } } : {}),

    getPluginDataLimits() { return { maxBytes: MAX_PLUGIN_DATA } },
    async readPluginData() {
      const owner = ownerOf(this)
      return deps.pluginData ? deps.pluginData.read(owner) : null
    },

    async listGenerationPresets() {
      ownerOf(this)
      if (!deps.generationPresets) throw new Error('当前 Tavern 不支持共享预设')
      return deps.generationPresets.list()
    },

    async readGenerationPreset({ id, gameId } = {}) {
      ownerOf(this)
      if (!deps.generationPresets) throw new Error('当前 Tavern 不支持共享预设')
      if (id === undefined) {
        const game = await requireGame(gameId)
        id = await deps.generationPresets.currentId(game.sessionId)
        if (!id) throw new Error('本局未绑定宿主预设，请在本局应用一个预设或选择指定预设')
      }
      if (typeof id !== 'string' || id.trim() === '') throw new TypeError('共享预设标识无效')
      return deps.generationPresets.read(id)
    },

    // Options of this plugin in each game's settings: Tavern draws them in 本局设置 and keeps the values with the game.
    gameSettings(input) {
      const owner = ownerOf(this)
      const entry = { owner, ...normalizeGameSettings(input) }
      return register.call(this, gameSettingDefs, owner, entry, 'tavern.gameSettings()', '插件 ' + owner + ' 已声明过本局配置项')
    },

    async notifyGameSettings({ gameId } = {}) {
      const owner = ownerOf(this)
      if (!gameSettingDefs.has(owner)) return
      const game = await requireGame(gameId)
      await guardScope(owner, { gameId: game.sessionId })
      deps.settingsChanged?.(game.sessionId, owner)
    },

    // The values in effect in one game: what the player chose, the declared default elsewhere.
    async getGameSettings({ gameId } = {}) {
      const owner = ownerOf(this)
      const entry = gameSettingDefs.get(owner)
      if (!entry) return {}
      const game = await requireGame(gameId)
      return settingValues(entry, (await deps.data.readSettings(game.chatId)).values[owner])
    },

    // Called with { gameId, values } after the player changes this plugin's settings in a game.
    onGameSettingsChanged(handler) {
      if (typeof handler !== 'function') throw new TypeError('onGameSettingsChanged 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { settingHandlers.add(entry); return () => settingHandlers.delete(entry) }, 'tavern.onGameSettingsChanged()')
    },

    numberParagraphs,

    async getTurn({ gameId, turn } = {}) {
      const material = await readableTurn(gameId, turn, this)
      if (!material) return null
      await deps.media.issue(material.chatId, material.turn, material.key)
      return await snapshotOf(material)
    },

    async getTurnState({ gameId } = {}) {
      return await turnState(gameId)
    },

    // New-game default and the current game's {{user}} identity are separate values.
    async getDefaultPlayerName() {
      return String(await deps.readDefaultPlayerName() || '').trim() || '你'
    },

    async getPlayerName({ gameId } = {}) {
      const game = await requireGame(gameId)
      return String(await deps.readPlayerName(game.sessionId) || '').trim() || '你'
    },

    async setDefaultPlayerName({ playerName } = {}) {
      const owner = ownerOf(this)
      const name = playerNameOf(playerName)
      const scope = await accessScope(owner)
      if (scope) throw Object.assign(new Error('卡内插件不能修改全局默认玩家称呼'), { code: 'TAVERN_PLUGIN_SCOPE' })
      return await deps.writeDefaultPlayerName(name)
    },

    async setPlayerName({ gameId, playerName } = {}) {
      const game = await requireGame(gameId)
      const name = playerNameOf(playerName)
      const activity = await deps.readActivity?.(game.sessionId)
      if (activity?.generating || activity?.settling) throw Object.assign(new Error('请等待正文生成和后台结算完成后再修改玩家称呼'), { code: 'TAVERN_PLUGIN_BUSY' })
      return await deps.writePlayerName(game.sessionId, name)
    },

    // The plugin's latest state for its own page side (tavernUi.watchState): kept in memory, replaced on each call.
    async publishState({ gameId, name, data } = {}) {
      const owner = ownerOf(this)
      const id = gameIdOf(gameId)
      const game = (await deps.resolveGame?.(id)) || (await deps.resolveGalleryContext?.(id))
      if (!game) throw Object.assign(new Error('这一局不存在或不是酒馆对话'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      if (await accessScope(owner)) {
        if (!game.chatId) throw Object.assign(new Error('卡内插件只能在游玩对话中发布状态'), { code: 'TAVERN_PLUGIN_SCOPE' })
      }
      sectionName(name)
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      const json = data === undefined ? 'null' : JSON.stringify(data)
      if (json === undefined || json.length > MAX_PUBLISHED_STATE) throw new Error('data 必须是不超过 256 KB 的 JSON 值')
      const key = game.sessionId + '\u0000' + owner + '\u0000' + name
      publishedStates.delete(key)
      publishedStates.set(key, JSON.parse(json))
      if (publishedStates.size > MAX_PUBLISHED_ENTRIES) publishedStates.delete(publishedStates.keys().next().value)
      try { deps.publishState?.(game.sessionId, owner, name) } catch {}
    },

    // An AbortSignal that aborts once this turn's textVersion is no longer the shown one
    // (rollback, regenerate, edit, the game removed). Already aborted when it is not current now.
    async versionSignal({ gameId, turn, textVersion } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(gameId)
      const at = positiveTurn(turn)
      if (typeof textVersion !== 'string' || !textVersion) throw new TypeError('textVersion 必须是 onTurnSettled 或 getTurn 给出的值')
      if (await deps.currentKey(game.sessionId, at) !== textVersion) return taskExecution.staleSignal()
      const watch = taskExecution.watchVersion(game.sessionId, at, textVersion, owner)
      // A plugin that unloads lets go of its watches.
      owned(this, () => () => watch.release(), 'tavern.versionSignal()')
      return watch.controller.signal
    },

    async getCardContext({ gameId, turn } = {}) {
      return await deps.readCardContext(await requireTurn(gameId, turn, this))
    },

    // Reuse the play-card and current constant worldbook projection as reference material.
    async getStorySettingPrefix({ gameId } = {}) {
      const game = await requireGame(gameId)
      return (await deps.readStorySettingPrefix?.(game.sessionId)) ?? ''
    },

    // The context Tavern's own story request used for this turn: the player input and each section, read-only.
    async getRequestContext({ gameId, turn } = {}) {
      const game = await requireGame(gameId)
      return structuredClone((await deps.readRequestContext?.(game.sessionId, positiveTurn(turn))) ?? null)
    },

    // The game's character card as Tavern plays it, read-only.
    async getCard({ gameId } = {}) {
      const game = await requireGame(gameId)
      const card = await deps.readCard(game.sessionId)
      if (!card) return null
      const { path: _where, ...data } = structuredClone(card)
      return data
    },

    async getGameCardId({ gameId } = {}) {
      const game = await requireGame(gameId)
      return (await deps.cardPathOf?.(game.sessionId)) ?? null
    },

    // The picture of the game's character card, as a URL a page can show.
    async getCardImage({ gameId } = {}) {
      const game = await requireGame(gameId)
      return (await deps.readCardImage?.(game.sessionId)) ?? null
    },

    // Read this game's character design archive and matching worldbook entries (index when name is omitted).
    async readCharacterDesign({ gameId, name } = {}) {
      const game = await requireGame(gameId)
      if (name !== undefined && (typeof name !== 'string' || name.length > 200)) throw new TypeError('name 必须是不超过 200 字的文本')
      if (typeof deps.readCharacterDesign !== 'function') throw Object.assign(new Error('当前版本不支持人物档案与世界书查询接口'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const query = typeof name === 'string' && name.trim() ? { name: name.trim() } : {}
      const result = await deps.readCharacterDesign(game.sessionId, query)
      if (result?.ok !== true) throw new Error(String(result?.error || '人物档案读取失败'))
      return structuredClone(result)
    },

    // This game's character design archive (人物设计档案): the one text and pictures share.
    async getCharacterDesigns({ gameId } = {}) {
      const game = await requireGame(gameId)
      return structuredClone(await deps.readCharacterDesigns(game.sessionId))
    },

    // Create or update one person in the archive:
    // all five fields are required, and the game's worldbook entry for them follows.
    async saveCharacterDesign({ gameId, name, aliases, identity, personality, appearance, speechStyle, narrativeRole } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(gameId)
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      if (aliases !== undefined && (!Array.isArray(aliases) || aliases.some(alias => typeof alias !== 'string'))) throw new TypeError('aliases 必须是文本数组')
      const result = await deps.saveCharacterDesign(game.sessionId, { name, ...(aliases ? { aliases } : {}), identity, personality, appearance, speechStyle, narrativeRole })
      if (result?.ok !== true) throw new Error(String(result?.error || '人物设计保存失败'))
      return { name: result.name, created: Boolean(result.created), ...(result.worldbook ? { worldbook: structuredClone(result.worldbook) } : {}) }
    },

    // Remove one archived character and its untouched generated worldbook entry for this game.
    async removeCharacterDesign({ gameId, name } = {}) {
      const owner = ownerOf(this)
      const game = await requireGame(gameId)
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new TypeError('name 必须是非空且不超过 200 字的文本')
      if (typeof deps.removeCharacterDesign !== 'function') throw Object.assign(new Error('当前版本不支持人物档案删除接口'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const result = await deps.removeCharacterDesign(game.sessionId, name.trim())
      return { name: String(result?.name || name.trim()), worldbookRemoved: Boolean(result?.worldbookRemoved), worldbookEdited: Boolean(result?.worldbookEdited) }
    },

    // Every character card in the library, read-only. `id` is what card-taking methods accept.
    async listCards() {
      const scope = await accessScope(ownerOf(this))
      return (await deps.listCards()).filter(card => !scope || scope.cards.includes(card.path)).map(card => ({
        id: card.path, name: card.name, fileName: String(card.path).split('/').pop(),
        imageUrl: card.hasImage ? '/api/dsh-tavern/card-image?path=' + encodeURIComponent(card.path) : '',
        script: card.script ? { title: card.script.title } : null,
        group: card.group || '', starred: Boolean(card.starred), error: card.readError || ''
      }))
    },

    async listScriptSources() {
      if (await accessScope(ownerOf(this))) throw Object.assign(new Error('剧本库仅向全局插件开放'), { code: 'TAVERN_PLUGIN_SCOPE' })
      return await deps.scriptLibrary.listSourceTitles()
    },

    // 读取预设库中可用预设及当前对局正在使用的预设摘要（只读，仅向全局插件开放）。
    async listPresets({ gameId } = {}) {
      if (await accessScope(ownerOf(this))) throw Object.assign(new Error('预设库仅向全局插件开放'), { code: 'TAVERN_PLUGIN_SCOPE' })
      if (typeof deps.presetCatalog !== 'function') {
        return { presets: [], gamePresetPath: '', gamePresetTitle: '' }
      }
      const sessionId = gameId !== undefined && gameId !== '' ? (await requireGame(gameId)).sessionId : ''
      return structuredClone(await deps.presetCatalog(sessionId))
    },

    async searchScriptSource({ path, query = '', limit = 8, selection = 'candidates' } = {}) {
      if (await accessScope(ownerOf(this))) throw Object.assign(new Error('剧本库仅向全局插件开放'), { code: 'TAVERN_PLUGIN_SCOPE' })
      if (typeof path !== 'string' || !path) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      if (typeof query !== 'string' || query.length > 2000) throw new TypeError('query 需要是不超过 2000 字的文本')
      if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new RangeError('limit 必须是 1–12 的整数')
      if (selection !== 'candidates' && selection !== 'best-match') throw new TypeError('selection 必须是 candidates 或 best-match')
      return await deps.scriptLibrary.searchSource({ path, query, limit, selection })
    },

    async getScriptSourceInfo({ path } = {}) {
      if (await accessScope(ownerOf(this))) throw Object.assign(new Error('剧本库仅向全局插件开放'), { code: 'TAVERN_PLUGIN_SCOPE' })
      if (!deps.scriptLibrary?.inspectSource) throw Object.assign(new Error('当前版本不支持剧本库信息读取'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      if (typeof path !== 'string' || !path) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      return await deps.scriptLibrary.inspectSource({ path })
    },

    async readScriptRange({ path, start = 0, count = 8 } = {}) {
      if (await accessScope(ownerOf(this))) throw Object.assign(new Error('剧本库仅向全局插件开放'), { code: 'TAVERN_PLUGIN_SCOPE' })
      if (!deps.scriptLibrary?.readSourceRange) throw Object.assign(new Error('当前版本不支持剧本库顺序读取'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      if (typeof path !== 'string' || !path) throw new TypeError('path 需要使用 listScriptSources 返回的路径')
      if (!Number.isInteger(start) || start < 0) throw new RangeError('start 必须是不小于 0 的整数')
      if (!Number.isInteger(count) || count < 1 || count > 20) throw new RangeError('count 必须是 1–20 的整数')
      return await deps.scriptLibrary.readSourceRange({ path, start, count })
    },

    // A card's full JSON as Tavern plays it (its working copy), read-only.
    async readCardRaw({ card } = {}) {
      const raw = await deps.readCardRaw(cardIdOf(card))
      if (!raw) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return structuredClone(raw)
    },

    // Change a card's working copy with JSON Pointer set/delete. The imported original is kept,
    // so the player can still restore it in Tavern.
    async updateCardRaw({ card, operations, expectedRevision } = {}) {
      const owner = ownerOf(this)
      const id = cardIdOf(card)
      if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) throw new TypeError('expectedRevision 必须是 cardRevision 返回的数字')
      if (!Array.isArray(operations) || !operations.length || operations.length > MAX_CARD_OPERATIONS) throw new TypeError('operations 需要 1–' + MAX_CARD_OPERATIONS + ' 项')
      const plain = operations.map((operation, index) => {
        const label = 'operations[' + index + ']'
        if (!operation || typeof operation !== 'object' || !['set', 'delete'].includes(operation.op)) throw new TypeError(label + '.op 必须是 set 或 delete')
        if (typeof operation.path !== 'string' || !operation.path.startsWith('/')) throw new TypeError(label + '.path 必须是以 / 开头的 JSON Pointer')
        if (operation.op === 'delete') return { op: 'delete', path: operation.path }
        if (operation.value === undefined) throw new TypeError(label + '.value 不能省略')
        const json = JSON.stringify(operation.value)
        if (json === undefined || json.length > MAX_CARD_VALUE) throw new TypeError(label + '.value 必须是不超过 2 MB 的 JSON 值')
        return { op: 'set', path: operation.path, value: JSON.parse(json) }
      })
      try {
        const result = await deps.updateCardRaw(id, plain, owner, expectedRevision === undefined ? {} : { expectedRevision })
        return typeof result === 'object' && result ? { changed: result.changed === true, revision: result.revision } : { changed: result === true }
      } catch (error) {
        if (error?.code === 'REVISION_CONFLICT') error.code = 'TAVERN_PLUGIN_REVISION_CONFLICT'
        throw error
      }
    },

    // The card's working-copy revision: a number that grows with every change (0 before the first).
    async cardRevision({ card } = {}) {
      return await deps.cardRevision(cardIdOf(card))
    },

    // Called with { card, revision } after a card's working copy changed (an edit, a restore, a plugin).
    onCardChanged(handler) {
      if (typeof handler !== 'function') throw new TypeError('onCardChanged 需要一个函数')
      const entry = { owner: ownerOf(this), handler }
      return owned(this, () => { cardHandlers.add(entry); return () => cardHandlers.delete(entry) }, 'tavern.onCardChanged()')
    },

    // A card's cast (avatars, expression sprites, voices), written as the player's stage page does.
    async setCastImage({ card, name, slot, data } = {}) {
      if (!(data instanceof Uint8Array)) throw new TypeError('data 必须是 Uint8Array 或 Buffer')
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setImage({ cardPath, name, slot, bytes: Buffer.from(data) }))
    },

    async removeCastImage({ card, name, slot } = {}) {
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.removeImage({ cardPath, name, slot }))
    },

    async setCastCharacter({ card, name, rename, aliases } = {}) {
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setCharacter({ cardPath, name, rename, aliases }))
    },

    async setCastVoice({ card, name, provider, voice } = {}) {
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.setVoice({ cardPath, name, provider, voice }))
    },

    async removeCastCharacter({ card, name } = {}) {
      await deps.editCast(cardIdOf(card), (cast, cardPath) => cast.removeCharacter({ cardPath, name }))
    },

    // Store an asset pack (files by path) and attach it to the card, replacing a pack with the same id.
    async saveCardPack({ card, id, format = '', title = '', files } = {}) {
      const id_ = cardIdOf(card)
      if (!Array.isArray(files) || !files.length || files.length > MAX_PACK_FILES) throw new TypeError('files 需要 1–' + MAX_PACK_FILES + ' 个 { path, data }')
      if (typeof format !== 'string' || typeof title !== 'string') throw new TypeError('format、title 必须是字符串')
      return await deps.saveCardPack(id_, { id, format, title, files: files.map(file => ({ path: file?.path, data: file?.data })) })
    },

    async removeCardPack({ card, id } = {}) {
      return await deps.removeCardPack(cardIdOf(card), String(id || ''))
    },

    // Import card files of a format Tavern does not read: convert hands back the card (and its files).
    cardImporter({ id, label, extensions, convert, imported } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 30) throw new Error('label 必须是 1–30 字')
      if (!Array.isArray(extensions) || !extensions.length || extensions.length > 10) throw new TypeError('extensions 需要 1–10 个扩展名')
      const list = extensions.map(item => String(item || '').toLowerCase())
      for (const item of list) {
        if (!CARD_EXTENSION.test(item)) throw new Error('扩展名要写成 .xxx 的形式：' + item)
        if (NATIVE_CARD_EXTENSIONS.has(item)) throw new Error(item + ' 由 Tavern 自己导入，插件不能接管')
        const taken = Array.from(cardImporters.values()).find(entry => entry.extensions.includes(item))
        if (taken) throw new Error(item + ' 已由插件 ' + taken.owner + ' 导入')
      }
      if (typeof convert !== 'function') throw new TypeError('cardImporter 需要 convert 函数')
      if (imported !== undefined && typeof imported !== 'function') throw new TypeError('imported 必须是函数')
      const entry = { owner, id, label: label.trim(), extensions: [...new Set(list)], convert, imported }
      return register.call(this, cardImporters, owner + '/' + id, entry, 'tavern.cardImporter()', '导入器 ' + id + ' 已注册')
    },

    workbenchTask({ id, label, description = '', order = 100, intro = '', inherit = {}, system = '', tools, modeTab } = {}) {
      const owner = ownerOf(this)
      sectionName(id)
      if (typeof label !== 'string' || !label.trim()) throw new TypeError('label 必须是非空字符串')
      if (typeof description !== 'string') throw new TypeError('description 必须是字符串')
      if (!Number.isFinite(order)) throw new TypeError('order 必须是有限数值')
      textOrFunction(intro); textOrFunction(system)
      if (!inherit || typeof inherit !== 'object' || Array.isArray(inherit)) throw new TypeError('inherit 必须是对象')
      const sources = { persona: true, cardReference: true, workspace: true, memory: true }
      for (const [key, enabled] of Object.entries(inherit)) {
        if (!Object.hasOwn(sources, key) || typeof enabled !== 'boolean') throw new TypeError('无效的 inherit 设置：' + key)
        sources[key] = enabled
      }
      const names = tools === undefined || typeof tools === 'function' ? tools : workbenchToolNames(tools)
      const normalizedModeTab = workbenchModeTab(owner, modeTab, order)
      const key = owner + '/' + id
      return register.call(this, workbenchTaskEntries, key, {
        owner, id, label: label.trim(), description: description.trim(), order, intro,
        inherit: Object.freeze(sources), system, tools: names, modeTab: normalizedModeTab
      }, 'tavern.workbenchTask()', '工作台任务 ' + key + ' 已注册')
    },

    // Where a tool this plugin registered with DSH shows: in play, in the card workbench, or both.
    // Tavern's own tools are not affected.
    toolNetwork({ name, capability = 'search' } = {}) {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(name) || reservedToolNames.has(name) || name === 'web_fetch' || deps.isControlledTool?.(name)) throw new TypeError('toolNetwork 只能声明插件自己的工具')
      if (!['search', 'fetch'].includes(capability)) throw new TypeError('capability 只能是 search 或 fetch')
      return register.call(this, toolNetworks, name, { owner: ownerOf(this), capability }, 'tavern.toolNetwork()', '工具 ' + name + ' 的联网能力已被声明')
    },

    toolModes({ name, modes, instruction } = {}) {
      if (typeof name !== 'string' || !name || (deps.isControlledTool && deps.isControlledTool(name))) throw new TypeError('toolModes 只能设置插件自己注册的工具')
      if (!Array.isArray(modes) || !modes.length || modes.some(mode => !TOOL_MODES.includes(mode))) throw new TypeError('modes 只能包含 play、card、story 或 script')
      if (instruction !== undefined) textOrFunction(instruction)
      return register.call(this, toolScopes, name, { owner: ownerOf(this), name, modes: [...new Set(modes)], text: instruction }, 'tavern.toolModes()', '工具 ' + name + ' 的可见范围已被设置')
    },

    // A task-only tool stays out of the request until one of these Skills is loaded in the
    // session, like Tavern's own skill-gated tools. Independent of toolModes.
    toolSkills({ name, skills } = {}) {
      if (typeof name !== 'string' || !name || (deps.isControlledTool && deps.isControlledTool(name))) throw new TypeError('toolSkills 只能设置插件自己注册的工具')
      if (!Array.isArray(skills) || !skills.length || skills.some(skill => typeof skill !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill) || skill.length > 64)) throw new TypeError('skills 需要至少一个 Skill 名称（小写字母、数字和连字符）')
      return register.call(this, toolSkillGates, name, { owner: ownerOf(this), skills: [...new Set(skills)] }, 'tavern.toolSkills()', '工具 ' + name + ' 的解锁 Skill 已被设置')
    },

    // Unified plugin tool registration: binds the DSH tool definition + `when` predicate
    // together with Tavern's mode/instruction/skill/network declarations under the
    // calling plugin's lifecycle so unloading cleans up everything at once.
    registerTool({ name, description, parameters, output, execute, timeoutMs, modes, instruction, skills, network, when } = {}) {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(name) || reservedToolNames.has(name) || name === 'web_fetch' || deps.isControlledTool?.(name)) {
        throw new TypeError('registerTool 只能注册插件自己的工具')
      }
      if (typeof execute !== 'function') throw new TypeError('execute 必须是函数')
      if (when !== undefined && typeof when !== 'function') throw new TypeError('when 必须是函数')
      if (instruction !== undefined && modes === undefined) throw new TypeError('声明 instruction 时必须同时提供 modes')
      if (modes !== undefined && (!Array.isArray(modes) || !modes.length || modes.some(mode => !TOOL_MODES.includes(mode)))) {
        throw new TypeError('modes 只能包含 play、card、story 或 script')
      }
      if (instruction !== undefined) textOrFunction(instruction)
      if (skills !== undefined && (!Array.isArray(skills) || !skills.length || skills.some(skill => typeof skill !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill) || skill.length > 64))) {
        throw new TypeError('skills 需要至少一个 Skill 名称（小写字母、数字和连字符）')
      }
      if (network !== undefined && !['search', 'fetch'].includes(network)) {
        throw new TypeError('network 只能是 search 或 fetch')
      }
      const owner = ownerOf(this)
      const toolOutput = output || {
        schema: { type: 'string' },
        render: (_args, text) => [{ type: 'text', text: String(text || '') }]
      }
      const definition = {
        name,
        ...(description !== undefined ? { description } : {}),
        ...(parameters !== undefined ? { parameters } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        output: toolOutput,
        execute
      }
      const toolOptions = when ? { when } : undefined
      const hostCtx = deps.ctx
      const directTools = deps.tools || this.ctx?.tools

      return owned(this, () => {
        const disposers = []
        const rollback = () => {
          while (disposers.length) {
            try { disposers.pop()() } catch {}
          }
        }
        try {
          if (modes !== undefined) {
            if (toolScopes.has(name)) throw new Error('工具 ' + name + ' 的可见范围已被设置')
            toolScopes.set(name, { owner, name, modes: [...new Set(modes)], text: instruction, ...(when ? { when } : {}) })
            disposers.push(() => { toolScopes.delete(name) })
          }
          if (skills !== undefined) {
            if (toolSkillGates.has(name)) throw new Error('工具 ' + name + ' 的解锁 Skill 已被设置')
            toolSkillGates.set(name, { owner, skills: [...new Set(skills)] })
            disposers.push(() => { toolSkillGates.delete(name) })
          }
          if (network !== undefined) {
            if (toolNetworks.has(name)) throw new Error('工具 ' + name + ' 的联网能力已被声明')
            toolNetworks.set(name, { owner, capability: network })
            disposers.push(() => { toolNetworks.delete(name) })
          }
          if (deps.tools && typeof deps.tools.register === 'function') {
            const offTool = deps.tools.register(definition, toolOptions)
            if (typeof offTool === 'function') disposers.push(offTool)
          } else if (typeof hostCtx?.inject === 'function') {
            const fork = hostCtx.inject(['tools'], scoped => {
              if (!scoped?.tools || typeof scoped.tools.register !== 'function') return
              const offTool = scoped.tools.register(definition, toolOptions)
              if (typeof scoped.effect === 'function' && typeof offTool === 'function') {
                scoped.effect(() => offTool)
              }
            })
            disposers.push(() => { fork?.dispose?.() })
          } else if (directTools && typeof directTools.register === 'function') {
            const offTool = directTools.register(definition, toolOptions)
            if (typeof offTool === 'function') disposers.push(offTool)
          }
        } catch (err) {
          rollback()
          throw err
        }
        return rollback
      }, 'tavern.registerTool()')
    },

    // A directory of the plugin's own skills (<dir>/<name>/SKILL.md), read-only, after Tavern's built-in ones.
    skillSource({ dir, role = 'card' } = {}) {
      const owner = ownerOf(this)
      if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new TypeError('dir 必须是绝对路径（例如 fileURLToPath(new URL(\'./skills\', import.meta.url))）')
      if (!['card', 'background'].includes(role)) throw new Error("role 只能是 'card' 或 'background'")
      if (typeof deps.addSkillRoot !== 'function') throw new Error('当前版本不支持插件 Skill')
      return owned(this, () => {
        let dispose = deps.addSkillRoot({ owner, dir: path.resolve(dir), role })
        // A card's own plugin lives in that card's games: its skills would reach every game, so they are not added.
        void accessScope(owner).then(scope => {
          if (scope) { dispose(); dispose = () => {}; recordError(null, owner, 'Skill 来源', new Error('卡内插件不能添加 Skill')) }
        }, () => {})
        return () => dispose()
      }, 'tavern.skillSource()')
    },

    // Skills: Tavern's built-in ones read-only, the player's own ones writable.
    async listSkills() {
      return (await deps.skills.list()).map(skill => ({ name: skill.name, source: skill.source, description: skill.description || '' }))
    },

    async readSkill({ name } = {}) {
      const skill = await deps.skills.read(name)
      if (!skill) return null
      return { name: skill.name, source: skill.source, description: skill.description || '', content: skill.content, references: await deps.skills.referenceFiles(skill.name) }
    },

    // Create or replace one of the player's skills; references are the complete references/*.md set.
    async saveSkill({ name, description, body, references, overwrite = false } = {}) {
      for (const [key, value] of [['name', name], ['description', description], ['body', body]]) if (typeof value !== 'string' || !value.trim()) throw new TypeError('saveSkill 需要 ' + key)
      if (references !== undefined && !Array.isArray(references)) throw new TypeError('references 必须是数组')
      const saved = await deps.skills.write({ name, description, body, ...(references ? { references: references.map(ref => ({ path: ref?.path, content: ref?.content })) } : {}), overwrite: overwrite === true })
      return { name: saved.name, overwritten: saved.overwritten }
    },

    async removeSkill({ name } = {}) {
      const skill = await deps.skills.read(name)
      if (!skill) throw Object.assign(new Error('Skill 不存在：' + name), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      if (skill.source !== 'user') throw new Error(skill.source === 'plugin' ? '只能删除玩家自己的 Skill，插件自带的 Skill 不能删除' : '只能删除玩家自己的 Skill，内置 Skill 不能删除')
      await deps.skills.remove(skill.name)
    },

    // Settled turns from..to (at most 50), each with the player's input and the shown text.
    async getHistory({ gameId, from, to } = {}) {
      const game = await requireGame(gameId)
      const first = positiveTurn(from), last = to === undefined ? first + MAX_HISTORY_TURNS - 1 : positiveTurn(to)
      if (last < first) throw new Error('to 不能小于 from')
      return await deps.readHistory(game.sessionId, first, Math.min(last, first + MAX_HISTORY_TURNS - 1))
    },

    // Replace the variables of the latest turn's shown version (after its settlement).
    async setVariables({ gameId, turn, textVersion, variables } = {}) {
      const owner = ownerOf(this)
      const material = await writableTurn(owner, gameId, turn, textVersion, 'setVariables')
      if (variables === null || typeof variables !== 'object' || Array.isArray(variables)) throw new TypeError('variables 必须是对象')
      const json = JSON.stringify(variables)
      if (json.length > MAX_VARIABLES) throw new Error('variables 不能超过 1 MB')
      const taskOperation = taskExecution.writeGuard(owner, material)
      taskOperation()
      await deps.writeVariables(material, JSON.parse(json), { taskOperation })
      await changed(material.sessionId)
      return { turn: material.turn, textVersion: material.key }
    },

    // Replace the latest turn's text; HTML blocks in it must stay as they are. Plugins then get onTurnSettled again.
    // With `polish: true`, keep the original scene digest (body.polish) so existing illustrations stay bound.
    async editTurn({ gameId, turn, textVersion, text, polish = false } = {}) {
      const owner = ownerOf(this)
      const material = await writableTurn(owner, gameId, turn, textVersion, 'editTurn')
      if (typeof text !== 'string' || !text.trim()) throw new TypeError('text 必须是非空字符串')
      if (text.length > MAX_EDIT_TEXT) throw new Error('text 太长')
      await (polish === true ? deps.editText(material, text, { polish: true }) : deps.editText(material, text))
      return await snapshotOf(await requireTurn(material.sessionId, material.turn))
    },

    // The player's 重新生成 of the latest turn, asked for by a plugin. Tavern runs the button's own regeneration and builds
    // the request from this game's preset, world book, card and history; the plugin only gives the guidance (the 修改意见
    // of the 重新生成 panel). Resolves once the new body is committed. Settlement need not have finished: like the
    // button, the regeneration stops it.
    async regenerateTurn({ gameId, turn, textVersion, guidance = '' } = {}) {
      const owner = ownerOf(this)
      if (!deps.regenerateLatest) throw Object.assign(new Error('当前版本不支持插件重新生成正文'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const game = await requireGame(gameId)
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      const wanted = positiveTurn(turn)
      if (typeof guidance !== 'string') throw new TypeError('guidance 必须是字符串')
      const text = guidance.trim()
      if (text.length > MAX_GUIDANCE) throw new Error('guidance 不能超过 ' + MAX_GUIDANCE + ' 字')
      const before = await turnState(game.sessionId)
      if (before.turn !== wanted || before.greeting) throw Object.assign(new Error('regenerateTurn 只能用于最新一轮正文'), { code: 'TAVERN_PLUGIN_TURN_UNAVAILABLE' })
      if (typeof textVersion !== 'string' || textVersion !== before.textVersion) throw Object.assign(new Error('regenerateTurn 的 textVersion 不是这一轮当前显示的正文版本'), { code: 'TAVERN_PLUGIN_STALE_VERSION' })
      if (before.generating) throw Object.assign(new Error('前台正在写正文，写完再重新生成'), { code: 'TAVERN_PLUGIN_BUSY' })
      const result = await deps.regenerateLatest(game.sessionId, text, { turn: wanted, textVersion })
      if (result.aborted) throw Object.assign(new Error('重新生成已停止'), { code: 'TAVERN_PLUGIN_ABORTED' })
      return { turn: result.turn, textVersion: result.textVersion }
    },

    // A task of this game in a background session: a fresh one-off by default; with `member`, the
    // resident session of that member of this plugin (tavern.member), queued behind its other tasks.
    async runTask(input = {}) {
      const owner = ownerOf(this)
      const { taskName, title, turn } = input
      if (taskName === undefined) return await taskExecution.runAgent(owner, input)
      sectionName(taskName)
      const taskInfo = { name: taskName, title: taskTitle(title, taskName),
        ...(Number.isSafeInteger(turn) && turn >= 0 ? { turn } : {}) }
      return await taskExecution.runAgent(owner, input, { taskInfo })
    },

    // Host-invoked current-turn generation; plugins return processed prose, never write the save.
    bodyGenerator({ name, title, prepare, generate, controlInput = false } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof generate !== 'function') throw new TypeError('generate 需要一个函数')
      if (prepare !== undefined && typeof prepare !== 'function') throw new TypeError('prepare 需要一个函数')
      return owned(this, () => bodyGenerators.register(owner, { name, title: taskTitle(title, name), prepare, generate, controlInput: controlInput === true }), 'tavern.bodyGenerator()')
    },

    async bodyGenerationDefaults({ name, mode, hostRegex } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (!capabilities.bodyGenerationDefaults) throw new Error('当前版本不支持正文生成默认设置')
      if (await accessScope(owner)) throw new Error('只有全局插件可以设置默认正文生成器')
      const id = owner + ':' + name
      if (!(await bodyGenerators.list()).some(provider => provider.id === id)) throw new Error('请先注册正文生成器')

      const pluginModes = ['plugin-direct', 'plugin-tool-call']
      const isStcontext = id === STCONTEXT_BODY_PROVIDER
      const selectedMode = settings => {
        if (isStcontext) return stcontextDefaultMode(settings)
        return settings?.storyGenerationProvider === id && pluginModes.includes(settings.storyGenerationMode) ? settings.storyGenerationMode : 'host'
      }
      const present = settings => ({ mode: selectedMode(settings), hostRegex: settings?.storyPluginOutputRegex === true })
      if (mode === undefined && hostRegex === undefined) return present(await deps.readTavernSettings())
      if (mode !== undefined && mode !== 'host' && !pluginModes.includes(mode)) throw new Error('正文生成方式无效')
      if (hostRegex !== undefined && (typeof hostRegex !== 'boolean' || mode === 'host')) throw new Error('插件正文宿主正则设置无效')

      const patch = {}
      if (mode !== undefined) {
        patch.storyGenerationMode = mode
        patch.storyGenerationProvider = mode === 'host' && !isStcontext ? '' : id
      }
      if (hostRegex !== undefined) patch.storyPluginOutputRegex = hostRegex
      return present(await deps.updateTavernSettings(patch, { beforeWrite(current) {
        if ((mode === undefined || mode === 'host') && selectedMode(current) === 'host') {
          throw new Error('当前默认生成器已更改，请重新打开插件页')
        }
      } }))
    },

    // A resident background Agent of this plugin: one per game, its own Session and prompt cache.
    // Tasks given `member: name` run in it one at a time, beside Tavern's own members.
    // A resident member of this plugin: one Session per game. With `system` it has a prefix of
    // its own: that system prompt and `tools` (as in runTask) only, the same for every task, so
    // each runTask({ member }) is one message to it and brings no tools of its own. Without
    // `system` it shares Tavern's background prefix (card, world book), as before.
    member({ name, title, system, tools } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      const label = taskTitle(title, name)
      if (system !== undefined && (typeof system !== 'string' || !system.trim() || system.length > MAX_MEMBER_SYSTEM)) throw new Error('system 必须是 1–' + MAX_MEMBER_SYSTEM + ' 字的系统提示词')
      if (tools !== undefined && system === undefined) throw new Error('成员要有自己的工具，先给它 system')
      const checked = system === undefined ? undefined : taskExecution.checkTools(tools || [])
      return owned(this, () => registerPluginMember({ owner, name, title: label, system: system?.trim(), tools: checked }), 'tavern.member()')
    },

    // A task of this plugin runs before, alongside, or after Tavern's settlement.
    // runOnReply also runs the parallel task for a committed reply without settlement.
    settlementTask({ name, title, phase = 'after', runOnReply = false, member, run } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (!Object.hasOwn(TASK_PHASES, phase)) throw new Error("phase 只能是 'before'、'parallel' 或 'after'")
      if (typeof runOnReply !== 'boolean' || (runOnReply && phase !== 'parallel')) throw new Error('runOnReply 只能用于并行结算任务')
      if (typeof run !== 'function') throw new TypeError('run 必须是函数')
      if (member !== undefined) sectionName(member)
      const entry = { owner, name, title: taskTitle(title, name), phase, runOnReply, member, run }
      return register.call(this, settlementTasks, taskKey(owner, name), entry, 'tavern.settlementTask()', '结算任务 ' + name + ' 已注册')
    },

    // A task the player starts by hand (a button in the game), or the plugin through startTask.
    manualTask({ name, title, description = '', input, member, run } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof description !== 'string' || description.length > MAX_TASK_DESCRIPTION) throw new Error('description 最多 ' + MAX_TASK_DESCRIPTION + ' 字')
      if (input !== undefined && (!input || typeof input !== 'object' || typeof input.label !== 'string' || !input.label.trim())) throw new Error('input 要写成 { label, placeholder? }')
      if (typeof run !== 'function') throw new TypeError('run 必须是函数')
      const ask = input ? { label: input.label.trim().slice(0, 200), placeholder: typeof input.placeholder === 'string' ? input.placeholder.slice(0, 500) : '' } : null
      if (member !== undefined) sectionName(member)
      const entry = { owner, name, title: taskTitle(title, name), description: description.trim(), input: ask, member, run }
      return register.call(this, manualTasks, taskKey(owner, name), entry, 'tavern.manualTask()', '手动任务 ' + name + ' 已注册')
    },

    // Start one of this plugin's manual tasks, as if the player pressed its button.
    async startTask({ gameId, name, input } = {}) {
      const owner = ownerOf(this)
      await requireGame(gameId)
      return await deps.startManualTask({ gameId, key: taskKey(owner, String(name)), input })
    },

    async backgroundModel({ gameId } = {}) {
      const selection = await deps.backgroundModel(gameIdOf(gameId))
      if (!selection || !selection.provider || !selection.model) return null
      return {
        provider: String(selection.provider),
        model: String(selection.model),
        ...(selection.reasoningEffort ? { reasoningEffort: String(selection.reasoningEffort) } : {})
      }
    },

    // The same text-model catalog that Tavern offers for its own background tasks.
    async taskModels({ gameId } = {}) {
      const game = await requireGame(gameId)
      const [catalog, background] = await Promise.all([
        deps.modelCatalog(),
        deps.backgroundModel(game.sessionId)
      ])
      return { catalog, background }
    },

    // 当前对局正在使用的前台对话模型（供插件遵循「跟随前台」选项）。
    async foregroundModel({ gameId } = {}) {
      const game = await requireGame(gameId)
      const selection = await deps.foregroundModel?.(game.sessionId)
      if (!selection || !selection.provider || !selection.model) return null
      return {
        provider: String(selection.provider),
        model: String(selection.model),
        ...(selection.reasoningEffort ? { reasoningEffort: String(selection.reasoningEffort) } : {})
      }
    },

    // 读取当前对局的现场态势、指南、台账、世界书常量/全量条目及剧本窗口快照（只读）。
    async getPlayMaterial({ gameId } = {}) {
      const game = await requireGame(gameId)
      return structuredClone((await deps.readPlayMaterial?.(game.sessionId)) ?? null)
    },

    // 查询决策判定模型的当前可用性与支持的题型，不暴露密钥、键名或地址
    async decisionJudgeStatus() {
      ownerOf(this)
      if (!deps.decisionJudge?.status) {
        return {
          available: false,
          provider: '',
          model: '',
          capabilities: { noul: false, choice: false, score: false },
          reason: 'UNAVAILABLE'
        }
      }
      const status = await deps.decisionJudge.status()
      return {
        available: Boolean(status?.available),
        provider: String(status?.provider || ''),
        model: String(status?.model || ''),
        capabilities: {
          noul: Boolean(status?.capabilities?.noul),
          choice: Boolean(status?.capabilities?.choice),
          score: Boolean(status?.capabilities?.score)
        },
        ...(status?.reason ? { reason: String(status.reason) } : {})
      }
    },

    // 复用宿主决策判定模型对输入文本执行结构化概率/分值/档位判定
    async judgeDecision({ gameId, input, questions, desensitize, signal, timeoutMs } = {}) {
      const owner = ownerOf(this)
      if (!deps.decisionJudge?.judge) {
        throw Object.assign(new Error('当前版本不支持决策判定能力'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      }
      if (gameId !== undefined) {
        const game = await requireGame(gameId)
        await guardScope(owner, { gameId: game.sessionId })
        if ((await choicesFor(game.sessionId)).disabled.has(owner)) {
          throw new Error('玩家在本局关闭了插件 ' + owner)
        }
      } else {
        // 卡内插件必须指定所属人物卡的 gameId，全局与宿主插件可省略
        await guardScope(owner, { gameId: '' })
      }
      if (typeof input !== 'string' || !input.trim() || input.trim().length > 24000) {
        throw Object.assign(new Error('input 必须为 1 至 24000 字符的非空字符串'), { code: 'TAVERN_PLUGIN_DECISION_INVALID_INPUT' })
      }
      if (!Array.isArray(questions) || !questions.length || questions.length > 16) {
        throw Object.assign(new Error('questions 必须为 1 至 16 条题目组成的数组'), { code: 'TAVERN_PLUGIN_DECISION_INVALID_INPUT' })
      }
      if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean')) {
        throw Object.assign(new Error('signal 必须是 AbortSignal 对象'), { code: 'TAVERN_PLUGIN_DECISION_INVALID_INPUT' })
      }
      let boundedTimeoutMs
      if (timeoutMs !== undefined) {
        const num = Number(timeoutMs)
        if (!Number.isFinite(num) || num <= 0) {
          throw Object.assign(new Error('timeoutMs 必须为正数'), { code: 'TAVERN_PLUGIN_DECISION_INVALID_INPUT' })
        }
        boundedTimeoutMs = Math.max(500, Math.min(PLUGIN_TIMEOUT_MS, Math.round(num)))
      }
      try {
        return await deps.decisionJudge.judge({
          input,
          questions,
          ...(desensitize !== undefined ? { desensitize: Boolean(desensitize) } : {}),
          ...(signal ? { signal } : {}),
          ...(boundedTimeoutMs !== undefined ? { timeoutMs: boundedTimeoutMs } : {})
        })
      } catch (cause) {
        const codeMap = {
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
        const mapped = codeMap[cause?.code] || 'TAVERN_PLUGIN_DECISION_FAILED'
        const message = String(cause?.message || '决策判定请求失败')
        throw Object.assign(new Error(message), { code: mapped })
      }
    },

    // 叙事阻尼器的全局设置：面板在内置插件 dsh-tavern-narrative-damper 里，读写走宿主同一份实现。
    // 密钥只回 {configured, source, keyName}；明文留在宿主安全存储，设置文件与返回值都不含它。
    async readDamperSettings() {
      ownerOf(this)
      return requireDamperSettings().read()
    },

    // 保存阻尼器设置补丁（服务端照旧校验，非法字段抛 DAMPER_INVALID_CONFIG）
    async updateDamperSettings({ patch } = {}) {
      ownerOf(this)
      return requireDamperSettings().update(patch)
    },

    // 保存或清除决策模型密钥。value 为 null 清除；传环境变量名时保存键名引用并清掉已存明文。
    async setDamperKey({ provider, value } = {}) {
      ownerOf(this)
      return requireDamperSettings().setKey({ provider, value })
    },

    // 用给定（或当前）设置真发一次决策请求，返回 {ok, latencyMs, sampleProbability | error}
    async testDamperConnection({ config } = {}) {
      ownerOf(this)
      return requireDamperSettings().test(config)
    },

    // 注册阻尼器附加题：宿主在裁定前调用，题目随阻尼器同一趟请求送出
    damperTurnQuestions({ name, questions } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof questions !== 'function') throw new TypeError('questions 必须是函数')
      const entry = { owner, name, questions }
      return register.call(this, damperQuestionProviders, owner + '\u0000' + name, entry,
        'tavern.damperTurnQuestions()', '阻尼器附加题 ' + name + ' 已注册')
    },

    // 读取本轮阻尼状态与合并后的附加题答案（只读克隆）
    async getDamperTurnContext({ gameId, turn } = {}) {
      const owner = ownerOf(this)
      if (!deps.narrativeDamper?.turnContextForPlugin) {
        throw Object.assign(new Error('当前版本不支持叙事阻尼器上下文'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      }
      const game = await requireGame(gameId)
      await guardScope(owner, { gameId: game.sessionId })
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      return deps.narrativeDamper.turnContextForPlugin(game.chatId, turn, owner)
    },

    // 把真骰结果回传给阻尼器，同步本轮推进尺度与结算配额
    async applyDamperDiceShift({ gameId, turn, tier, check, summary } = {}) {
      const owner = ownerOf(this)
      if (!deps.narrativeDamper?.applyDiceOutcomeShift) {
        throw Object.assign(new Error('当前版本不支持叙事阻尼器联动'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      }
      const game = await requireGame(gameId)
      await guardScope(owner, { gameId: game.sessionId })
      if ((await choicesFor(game.sessionId)).disabled.has(owner)) throw new Error('玩家在本局关闭了插件 ' + owner)
      return deps.narrativeDamper.applyDiceOutcomeShift({ chatId: game.chatId, turn, owner, tier, check, summary })
    },

    async attach({ gameId, turn, textVersion, item } = {}) {
      const owner = ownerOf(this)
      const material = await requireTurn(gameId, turn, this)
      if (typeof textVersion !== 'string' || textVersion === '') throw new Error('textVersion 必须是 onTurnSettled 或 getTurn 给出的值')
      const record = await deps.media.attach({ chatId: material.chatId, sessionId: material.sessionId, owner, turn: material.turn, key: textVersion, currentKey: material.key, item })
      await changed(material.sessionId)
      pictureReady(material.sessionId, record)
      return { id: record.id }
    },

    async update(itemId, changes) {
      const owner = ownerOf(this)
      const { chatId, sessionId } = await locateItem(itemId)
      const record = await deps.media.patch({ chatId, owner, itemId, changes })
      await changed(sessionId)
      pictureReady(sessionId, record)
      return publicPluginMedia(record)
    },

    // `version` (第 5 版) removes one picture: 'current' (the latest earlier version takes its
    // place) or an index into `history`; the item goes with its last picture.
    async remove(itemId, { version } = {}) {
      const owner = ownerOf(this)
      const located = await locateItem(itemId).catch(() => null)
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
      const owner = ownerOf(this)
      const chat = await deps.resolveGame(gameIdOf(gameId))
      if (!chat) return []
      const items = await deps.media.list({ chatId: chat.chatId, owner, turn: turn === undefined ? undefined : positiveTurn(turn) })
      const currentKeys = new Map()
      for (const turnNumber of new Set(items.map(item => item.turn))) currentKeys.set(turnNumber, await deps.currentKey(chat.sessionId, turnNumber))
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

    guideSource({ name, text } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text)
      return register.call(this, guideSources, owner + '\u0000' + name, { owner, name, text }, 'tavern.guideSource()', 'Guide 来源 ' + name + ' 已注册')
    },

    settlementSection({ name, text } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text)
      return register.call(this, settlementSections, owner + '\u0000' + name, { owner, name, text }, 'tavern.settlementSection()', '结算说明段落 ' + name + ' 已注册')
    },

    candidateSection({ name, text } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text)
      return register.call(this, candidateSections, owner + '\u0000' + name, { owner, name, text }, 'tavern.candidateSection()', '候选说明段落 ' + name + ' 已注册')
    },

    compactionSection({ name, text } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text)
      return register.call(this, compactionSections, owner + '\u0000' + name, { owner, name, text }, 'tavern.compactionSection()', '压缩说明段落 ' + name + ' 已注册')
    },

    settlementTool({ name, description, parameters, enabledFor, execute } = {}) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !TOOL_NAME.test(name)) throw new Error('工具名只能用小写字母、数字和下划线，以字母开头，3–48 个字符')
      if (reservedToolNames.has(name)) throw new Error('工具名 ' + name + ' 是 Tavern 自己的工具，请换一个名字')
      if (typeof description !== 'string' || !description.trim() || description.length > 2000) throw new Error('description 必须是 1–2000 字的说明')
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || parameters.type !== 'object') throw new Error('parameters 必须是 type 为 object 的 JSON Schema')
      assertToolParameterKeys(name, parameters)
      if (enabledFor !== undefined && typeof enabledFor !== 'function') throw new TypeError('enabledFor 必须是函数')
      if (typeof execute !== 'function') throw new TypeError('execute 必须是函数')
      const entry = { owner, name, enabledFor, tool: Object.freeze({ name, description: description.trim(), parameters: structuredClone(parameters), countsTowardLimit: false }), execute }
      return register.call(this, settlementTools, name, entry, 'tavern.settlementTool()', '结算工具 ' + name + ' 已被注册')
    },

    replaceSettlement({ settle } = {}) {
      const owner = ownerOf(this)
      if (typeof settle !== 'function') throw new TypeError('settle 必须是函数')
      return register.call(this, replacements.settlement, owner, { owner, settle }, 'tavern.replaceSettlement()', '本插件已经注册了结算替换')
    },

    // Take over the player's manual ledger consolidation (第 6 版); Tavern still applies the delta.
    replaceLedger({ consolidate } = {}) {
      const owner = ownerOf(this)
      if (typeof consolidate !== 'function') throw new TypeError('consolidate 必须是函数')
      return register.call(this, replacements.ledger, owner, { owner, consolidate }, 'tavern.replaceLedger()', '本插件已经注册了台账整理替换')
    },

    // Browser halves call their own host half through tavernUi.callHost(name, args).
    handle(name, handler) {
      const owner = ownerOf(this)
      if (typeof name !== 'string' || !HANDLER_NAME.test(name)) throw new Error('handle 的 name 只能用小写字母、数字和 . _ : / -，最多 96 个字符')
      if (typeof handler !== 'function') throw new TypeError('handle 需要一个函数')
      return register.call(this, handlers, name, { owner, handler }, 'tavern.handle()', '处理函数 ' + name + ' 已被注册，请在名字前加上插件名')
    },

    // Select references only; Tavern retains source ownership, rendering and mandatory entries.
    worldbookStrategy({ name, label, description = '', enabled = false, select } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof select !== 'function') throw new TypeError('select 必须是函数')
      if (typeof enabled !== 'boolean' && typeof enabled !== 'function') throw new TypeError('enabled 必须是布尔值或函数')
      if (!deps.registerWorldbookStrategy) throw new Error('世界书策略服务不可用')
      const id = 'plugin-' + createHash('sha256').update(owner).digest('hex').slice(0, 16) + '-' + name
      return owned(this, () => {
        let active = true
        async function available(gameId) {
          if (!active || !gameId) return false
          const choices = await choicesFor(gameId)
          return active && Boolean(choices.game) && !choices.disabled.has(owner)
        }
        async function shouldUse(input) {
          const gameId = input.chat?.sessionId
          try {
            input.signal?.throwIfAborted()
            if (enabled === false || !await available(gameId)) return false
            await guardScope(owner, { gameId })
            if (!active) return false
            input.signal?.throwIfAborted()
            if (enabled === true) return true
            const request = enabled({ gameId })
            const result = await bounded(input.signal ? untilAborted(request, input.signal) : request, '世界书策略启用条件 ' + name, POOL_TIMEOUT_MS)
            input.signal?.throwIfAborted()
            if (typeof result !== 'boolean') throw new TypeError('enabled 必须返回布尔值')
            return active && result
          } catch (error) {
            input.signal?.throwIfAborted()
            recordError(gameId, owner, '世界书策略启用条件 ' + name, error)
            return false
          }
        }
        async function selectForGame(input, { entries, history, scanText }) {
          const gameId = input.chat?.sessionId
          try {
            input.signal?.throwIfAborted()
            if (!await available(gameId)) return null
            await guardScope(owner, { gameId })
            if (!active) return null
            input.signal?.throwIfAborted()
            const candidates = entries.map(({ ref, sourceUid, sourcePath, title, content, constant, primaryKeys, secondaryKeys, order, position, depth, role, coolingDown }) =>
              ({ ref, sourceUid, sourcePath, title, content, constant, primaryKeys, secondaryKeys, order, position, depth, role, coolingDown }))
            const request = select(structuredClone({ gameId, userText: input.userText || '', purpose: 'generation', history, scanText, entries: candidates }))
            const result = await bounded(input.signal ? untilAborted(request, input.signal) : request, '世界书策略 ' + name, POOL_TIMEOUT_MS)
            input.signal?.throwIfAborted()
            if (!await available(gameId)) return null
            await guardScope(owner, { gameId })
            if (!active) return null
            input.signal?.throwIfAborted()
            const refs = Array.isArray(result) ? [...result] : null
            if (!refs || refs.some(ref => typeof ref !== 'string')) throw new Error('select 必须返回条目 ref 数组')
            const allowed = new Set(entries.map(entry => entry.ref))
            if (refs.some(ref => !allowed.has(ref))) throw new Error('select 返回了不可用的条目 ref')
            return [...new Set(refs)]
          } catch (error) {
            input.signal?.throwIfAborted()
            recordError(gameId, owner, '世界书策略 ' + name, error)
            return null
          }
        }
        const dispose = deps.registerWorldbookStrategy({ id, label, description, shouldUse, select: selectForGame })
        return () => { active = false; dispose() }
      }, 'tavern.worldbookStrategy()')
    },

    worldbookSource({ name, entries, target = 'story' } = {}) {
      const owner = ownerOf(this)
      sectionName(name); contextTarget(target)
      if (typeof entries !== 'function') throw new TypeError('entries 必须是函数')
      return register.call(this, worldbookSources, owner + '\u0000' + target + '\u0000' + name, { owner, name, entries, target }, 'tavern.worldbookSource()', '世界书来源 ' + name + ' 已注册')
    },

    // Entries joining this game's world book pool: Tavern's own recall decides what reaches a request.
    worldbookEntries({ name, entries } = {}) {
      const owner = ownerOf(this)
      sectionName(name)
      if (typeof entries !== 'function') throw new TypeError('entries 必须是函数')
      return register.call(this, worldbookPools, owner + '\u0000' + name, { owner, name, entries }, 'tavern.worldbookEntries()', '世界书条目来源 ' + name + ' 已注册')
    },

    // 插件可提供追加到前台世界书关键词召回扫描串的补充文本。
    worldbookScanText({ name, text } = {}) {
      const owner = ownerOf(this)
      sectionName(name); textOrFunction(text)
      return register.call(this, worldbookScanSections, owner + '\u0000' + name, { owner, name, text }, 'tavern.worldbookScanText()', '世界书扫描文本 ' + name + ' 已注册')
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

  /** A browser half calling a host handler; JSON in, JSON out. */
  async function callHandler(name, args) {
    const entry = handlers.get(String(name || ''))
    if (!entry) throw Object.assign(new Error('没有名为 ' + name + ' 的插件处理函数（插件未加载，或宿主侧没有调用 tavern.handle 注册）'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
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

  /** Called by Tavern after a turn's settlement finished (or failed). */
  async function turnSettled(sessionId) {
    if (settledHandlers.size === 0) return
    const material = await deps.readLatestSettledTurn(sessionId)
    if (!material) return
    const id = material.chatId + '\u0000' + material.key
    if (notified.has(id)) return
    notified.add(id)
    if (notified.size > 2000) notified.delete(notified.values().next().value)
    await deps.media.issue(material.chatId, material.turn, material.key)
    dispatch(settledHandlers, { ...(await snapshotOf(material)), settledAt: Date.now() }, 'onTurnSettled', (await choicesFor(material.sessionId)).disabled)
  }

  /** Called by Tavern after settlement saved a turn's dialogue annotation. */
  function castAnnotated(gameId, annotation) {
    if (!gameId || castHandlers.size === 0) return
    void choicesFor(gameId).then(({ disabled }) => dispatch(castHandlers, { gameId, ...annotation }, 'onCastAnnotated', disabled))
  }

  /** Seam: the state a plugin last published for a game (null when none, or the plugin is off there). */
  async function pluginState(gameId, owner, name) {
    const key = String(gameId) + '\u0000' + String(owner) + '\u0000' + String(name)
    if (!publishedStates.has(key) || (await choicesFor(gameId)).disabled.has(String(owner))) return null
    return structuredClone(publishedStates.get(key))
  }

  /** Called by Tavern after a card's working copy changed; a card plugin hears only about its own card. */
  async function cardChanged(cardPath, revision) {
    if (cardHandlers.size === 0) return
    const elsewhere = new Set()
    for (const { owner } of cardHandlers) {
      const scope = await accessScope(owner)
      if (scope && !scope.cards.includes(cardPath)) elsewhere.add(owner)
    }
    dispatch(cardHandlers, { card: cardPath, revision }, 'onCardChanged', elsewhere)
  }

  /** Seam: the importer for a file name, by extension; a card's own plugins never import other cards. */
  async function cardImporterFor(name) {
    const extension = (/\.[^./\\]+$/.exec(String(name || '').toLowerCase()) || [''])[0]
    if (!extension || NATIVE_CARD_EXTENSIONS.has(extension)) return null
    for (const entry of cardImporters.values()) {
      if (entry.extensions.includes(extension) && !await accessScope(entry.owner)) return { owner: entry.owner, id: entry.id, label: entry.label }
    }
    return null
  }

  /** Seam: run the importer for `name` on the file's bytes; the card and its files, checked. */
  async function convertCard(name, data) {
    const found = await cardImporterFor(name)
    const entry = found && cardImporters.get(found.owner + '/' + found.id)
    if (!entry) throw Object.assign(new Error('没有能导入这种文件的插件'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    let value
    try { value = await bounded(entry.convert({ name: String(name), data }), '导入器 ' + entry.label, REPLACEMENT_TIMEOUT_MS) }
    catch (error) { recordError(null, entry.owner, '导入人物卡', error); throw new Error('插件「' + entry.label + '」没能导入这个文件：' + String(error?.message || error)) }
    const fail = message => { throw new Error('插件「' + entry.label + '」交回的人物卡不合格：' + message) }
    if (!value || typeof value !== 'object' || !value.card || typeof value.card !== 'object' || Array.isArray(value.card)) fail('card 必须是人物卡 JSON 对象')
    const files = new Map()
    for (const [path, bytes] of Object.entries(value.files && typeof value.files === 'object' ? value.files : {})) {
      if (!(bytes instanceof Uint8Array)) fail('files 里的 ' + path + ' 必须是 Uint8Array 或 Buffer')
      files.set(path, Buffer.from(bytes))
    }
    const packs = value.packs === undefined ? [] : value.packs
    if (!Array.isArray(packs) || packs.length > 20) fail('packs 最多 20 个')
    return { owner: entry.owner, label: entry.label, card: structuredClone(value.card), files,
      packs: packs.map(pack => ({ id: pack?.id, format: String(pack?.format || ''), title: String(pack?.title || ''), files: Array.isArray(pack?.files) ? pack.files.map(file => ({ path: file?.path, data: file?.data })) : [] })),
      imported: entry.imported }
  }

  /** Seam: tell the importing plugin where its card went; its failure never undoes the import. */
  async function cardImported(converted, card) {
    if (typeof converted.imported !== 'function') return
    try { await bounded(converted.imported({ card }), '导入器收尾') }
    catch (error) { recordError(null, converted.owner, '导入人物卡收尾', error) }
  }

  /** A plugin item now shows a finished picture: Tavern's observers hear it (once per picture is theirs to decide). */
  function pictureReady(gameId, record) {
    if (record.status !== 'ready' || !String(record.attachment?.mediaType || '').startsWith('image/')) return
    const item = publicPluginMedia(record)
    for (const observer of Array.from(pictureObservers)) {
      Promise.resolve().then(() => observer({ gameId, item })).catch(error => recordError(gameId, record.owner, '同步插图', error))
    }
  }
  function onPictureReady(observer) {
    pictureObservers.add(observer)
    return () => pictureObservers.delete(observer)
  }
  /** Host-only: the stage answers tavern.beforeImagePlan / beforeImageGenerate ({beforePlan, awaitReferences, wearing}). */
  function imageGates(provider) {
    imageGateProvider = provider
    return () => { if (imageGateProvider === provider) imageGateProvider = null }
  }

  /** Called by Tavern after the player removed pictures of a plugin's media item; only its owner hears. */
  function mediaRemoved(gameId, item, pictures, itemRemoved) {
    if (!gameId || !item?.owner || !pictures?.length) return
    const owners = new Set([...mediaRemovedHandlers].filter(entry => entry.owner !== item.owner).map(entry => entry.owner))
    dispatch(mediaRemovedHandlers, { gameId, itemId: item.id, kind: item.kind, turn: item.turn, textVersion: item.key, itemRemoved: itemRemoved === true, pictures }, 'onMediaRemoved', owners)
  }

  function gameRemoved(gameId) {
    if (!gameId) return
    gameModes.stop(gameId)
    for (const key of Array.from(publishedStates.keys())) if (key.startsWith(gameId + '\u0000')) publishedStates.delete(key)
    void checkVersions(gameId, { all: true })
    dispatch(removedHandlers, { gameId }, 'onGameRemoved')
  }

  const TIMELINE_KINDS = new Set(['rollback', 'undo-rollback', 'regenerate', 'edit', 'fork'])
  /** Called by Tavern after the story line of a game changed; the change is informational. */
  function timelineChanged(gameId, change = {}) {
    if (!gameId || !TIMELINE_KINDS.has(change.kind)) return
    if (change.kind !== 'fork') void checkVersions(gameId).catch(() => {})
    if (timelineHandlers.size === 0) return
    const turn = Number(change.turn)
    const known = Number.isSafeInteger(turn) && turn > 0
    void Promise.all([choicesFor(gameId), known ? deps.currentKey(gameId, turn).catch(() => null) : null]).then(([{ disabled }, textVersion]) => dispatch(timelineHandlers, {
      gameId, kind: change.kind, ...(known ? { turn } : {}), ...(textVersion ? { textVersion } : {}),
      ...(change.fromGameId ? { fromGameId: String(change.fromGameId) } : {}) }, 'onTimelineChanged', disabled))
  }

  /** Called by Tavern when a game is forked: carry the visible plugin data and media. */
  async function gameForked({ sourceChatId, targetChatId, targetSessionId, keyMap }) {
    const copied = { data: 0, media: 0 }
    try { copied.data = await deps.data.copyForFork({ sourceChatId, targetChatId, keyMap }) }
    catch (error) { log.warn?.('dsh-tavern: 分叉时复制插件数据失败: ' + String(error?.message || error)) }
    try { copied.media = await deps.media.copyForFork({ sourceChatId, targetChatId, targetSessionId, keyMap }) }
    catch (error) { log.warn?.('dsh-tavern: 分叉时复制插件媒体失败: ' + String(error?.message || error)) }
    return copied
  }

  /** Plugin data and media of one game, for a save package; null when there is nothing. */
  async function exportGame(chatId) {
    const [data, media] = await Promise.all([deps.data.snapshot(chatId), deps.media.snapshot(chatId)])
    return data || media ? { data, media } : null
  }

  /** A save package's plugin data and media into the imported game; a failure never undoes the import. */
  async function importGame({ targetChatId, targetSessionId, keyMap, data, media, attachment }) {
    const imported = { data: 0, media: 0 }
    try { if (data) imported.data = await deps.data.importInto({ source: data, targetChatId, keyMap }) }
    catch (error) { log.warn?.('dsh-tavern: 导入存档时恢复插件数据失败: ' + String(error?.message || error)) }
    try { if (media) imported.media = await deps.media.importInto({ source: media, targetChatId, targetSessionId, keyMap, attachment }) }
    catch (error) { log.warn?.('dsh-tavern: 导入存档时恢复插件媒体失败: ' + String(error?.message || error)) }
    return imported
  }

  /**
   * The plugin replacing a stage in this game, or null for Tavern's own. One candidate
   * applies by itself; several apply only when the player chose one (none otherwise).
   */
  async function replacementFor(stage, gameId) {
    const registry = replacements[stage]
    if (!registry || registry.size === 0) return null
    const { disabled, replacements: chosen } = await choicesFor(gameId)
    const candidates = Array.from(registry.values()).filter(entry => !disabled.has(entry.owner))
    if (Object.hasOwn(chosen, stage)) return candidates.find(entry => entry.owner === chosen[stage]) || null
    return candidates.length === 1 ? candidates[0] : null
  }

  /**
   * Seam: run the settlement replacement, if any. Returns the validated result, or null
   * so Tavern settles by itself (no replacement, or it failed: recorded for the panel).
   */
  async function replaceSettlement(input) {
    const entry = await replacementFor('settlement', input.gameId)
    if (!entry) return null
    const signal = input.signal || new AbortController().signal
    const finish = input.onStart?.(entry.owner)
    try {
      signal.throwIfAborted()
      const fields = structuredClone({ gameId: input.gameId, turn: input.turn, text: input.text, posture: input.posture, tasks: input.tasks })
      const value = await bounded(untilAborted(entry.settle({ ...fields, signal }), signal), '结算替换', REPLACEMENT_TIMEOUT_MS)
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('settle 必须返回对象')
      const posture = value.posture === undefined || value.posture === null ? '' : value.posture
      if (typeof posture !== 'string') throw new Error('posture 必须是字符串')
      if (input.tasks.posture && !posture.trim()) throw new Error('本局开启了姿势结算，settle 必须返回非空的 posture')
      if (posture.length > 8000) throw new Error('posture 不能超过 8000 字')
      return { owner: entry.owner, posture: posture.trim() }
    } catch (error) {
      // The player stopped the settlement: stop, do not fall back to Tavern's own.
      if (signal.aborted) throw signal.reason
      recordError(input.gameId, entry.owner, '结算替换（已改用 Tavern 自己的结算）', error)
      return null
    } finally {
      finish?.()
    }
  }

  /**
   * Seam: run the ledger replacement, if any. Returns { owner, delta } for Tavern to apply,
   * or null so Tavern consolidates by itself (no replacement, it declined, or it failed).
   * `apply(delta)` validates without saving and throws on a bad delta.
   */
  async function replaceLedger(input) {
    const entry = await replacementFor('ledger', input.gameId)
    if (!entry) return null
    const controller = new AbortController()
    ledgerRuns.set(input.gameId, controller)
    const finish = input.onStart?.(entry.owner)
    try {
      const fields = structuredClone({ gameId: input.gameId, from: input.from, through: input.through, text: input.text, ledger: input.ledger, rules: input.rules, tool: input.tool })
      const value = await bounded(untilAborted(entry.consolidate({ ...fields, signal: controller.signal }), controller.signal), '台账整理替换', REPLACEMENT_TIMEOUT_MS)
      if (value === null) return null
      if (!value || typeof value !== 'object' || Array.isArray(value) || !value.delta || typeof value.delta !== 'object' || Array.isArray(value.delta)) throw new Error('consolidate 必须返回 { delta } 或 null')
      input.apply(value.delta)
      return { owner: entry.owner, delta: structuredClone(value.delta) }
    } catch (error) {
      // The player stopped the background: stop, do not fall back to Tavern's own.
      if (controller.signal.aborted) throw controller.signal.reason
      recordError(input.gameId, entry.owner, '台账整理替换（已改用 Tavern 自己的整理）', error)
      return null
    } finally {
      if (ledgerRuns.get(input.gameId) === controller) ledgerRuns.delete(input.gameId)
      finish?.()
    }
  }

  function stopAllTasks(gameId) {
    const ledger = ledgerRuns.get(gameId)
    ledger?.abort(new Error('玩家停止了台账整理'))
    const body = bodyGenerators.stop(gameId)
    return stopTasks(gameId) || Boolean(ledger) || body
  }

  /** A game's manual plugin tasks and the options plugins add to its settings. */
  async function presentedGameSettings(entry, gameId, stored) {
    const values = settingValues(entry, stored)
    if (!entry.present) return values
    try {
      const view = await entry.present({ gameId, values })
      return Object.fromEntries(entry.fields.filter(field => view && Object.hasOwn(view, field.key))
        .map(field => [field.key, coerceSetting(field, view[field.key]) ?? values[field.key]]))
    } catch (error) {
      recordError(gameId, entry.owner, '本局配置项', error)
      return {}
    }
  }

  async function notifyGameSettingHandlers(entry, gameId, values) {
    const handlers = Array.from(settingHandlers).filter(item => item.owner === entry.owner)
    if (entry.present) {
      await Promise.all(handlers.map(async item => {
        try { await item.handler({ gameId, values: structuredClone(values) }) }
        catch (error) { recordError(gameId, entry.owner, '本局配置项', error) }
      }))
    } else dispatch(handlers, { gameId, values }, '本局配置项')
    deps.settingsChanged?.(gameId, entry.owner)
  }

  async function gamePlugins(gameId) {
    const choices = await choicesFor(gameId)
    const { game, disabled } = choices
    if (!game) return null
    const tasks = {
      manual: Array.from(manualTasks.values()).filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
        .map(entry => ({ key: taskKey(entry.owner, entry.name), plugin: entry.owner, title: entry.title, description: entry.description, input: entry.input })),
      running: runningTask(game.sessionId)
    }
    const stored = deps.data?.readSettings ? (await deps.data.readSettings(game.chatId).catch(() => null))?.values || {} : {}
    const definitions = Array.from(gameSettingDefs.values()).filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.owner.localeCompare(b.owner))
    const settings = await Promise.all(definitions.map(async entry => {
      const values = await presentedGameSettings(entry, game.sessionId, stored[entry.owner])
      const fields = entry.fields.filter(field => Object.hasOwn(values, field.key))
      return fields.length ? { plugin: entry.owner, title: entry.title || entry.owner, card: choices.own.has(entry.owner), fields: structuredClone(fields), values } : null
    }))
    return { tasks, settings: settings.filter(Boolean) }
  }

  /** Change one option a plugin added to this game's settings. */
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
    await deps.data.updateSettings(game.chatId, settings => { settings.values[entry.owner] = { ...settings.values[entry.owner], [field.key]: value } })
    const values = before ? { [field.key]: value } : settingValues(entry, (await deps.data.readSettings(game.chatId)).values[entry.owner])
    await notifyGameSettingHandlers(entry, game.sessionId, values)
    return gamePlugins(gameId)
  }

  /** Restore a game's plugin settings from saved default template values (card-owned plugins reset to declared defaults). */
  async function resetGamePluginSettings(gameId, defaultValues = {}) {
    const { game, disabled } = await choicesFor(gameId)
    if (!game) throw new Error('这一局不存在或不是游玩对话')
    if (!deps.data?.updateSettings) return gamePlugins(gameId)
    const activeDefs = Array.from(gameSettingDefs.values()).filter(entry => !disabled.has(entry.owner))
    const stored = (await deps.data.readSettings(game.chatId).catch(() => null))?.values || {}
    const visibleKeys = new Map(await Promise.all(activeDefs.filter(entry => entry.present).map(async entry => [
      entry.owner, Object.keys(await presentedGameSettings(entry, game.sessionId, stored[entry.owner]))
    ])))
    const applied = new Map()
    await deps.data.updateSettings(game.chatId, settings => {
      const nextValues = {}
      for (const [owner, vals] of Object.entries(defaultValues || {})) {
        if (vals && typeof vals === 'object' && !Array.isArray(vals)) nextValues[owner] = { ...vals }
      }
      for (const entry of activeDefs) {
        const source = entry.card ? {} : (defaultValues?.[entry.owner] || {})
        const values = settingValues(entry, source)
        const keys = visibleKeys.get(entry.owner)
        if (keys) {
          const restored = Object.fromEntries(keys.map(key => [key, values[key]]))
          nextValues[entry.owner] = { ...settings.values[entry.owner], ...restored }
          if (keys.length) applied.set(entry, restored)
        } else {
          nextValues[entry.owner] = values
          applied.set(entry, values)
        }
      }
      settings.values = nextValues
    })
    for (const [entry, values] of applied) await notifyGameSettingHandlers(entry, game.sessionId, values)
    return gamePlugins(gameId)
  }

  /** One plugin's settings in a game, for its page side; null when it declared none. */
  async function pluginGameSettings(gameId, owner) {
    const entry = gameSettingDefs.get(String(owner))
    if (!entry) return null
    const { game, disabled } = await choicesFor(gameId)
    if (!game || disabled.has(entry.owner)) return null
    const values = await presentedGameSettings(entry, game.sessionId, (await deps.data.readSettings(game.chatId)).values[entry.owner])
    return Object.keys(values).length ? values : null
  }

  /** Turns that hold plugin data or media, so a fork computes versions only for them. */
  async function forkTurns(chatId) {
    const turns = await Promise.all([deps.data.turns(chatId).catch(() => []), deps.media.turns(chatId).catch(() => [])])
    return [...new Set(turns.flat())].sort((a, b) => a - b)
  }

  // Global and host-owned entries are never confined to a card. Avoid scanning
  // card-plugin bindings or reading the chat when every candidate is global/host.
  function ownerNeedsCardScope(owner) {
    const identity = runtimeIdentity(owner)
    if (identity?.origin === 'global') return false
    if (!identity && loaderOrigins.get(owner) === 'host') return false
    return true
  }

  async function disabledForEntries(gameId, entries) {
    if (!entries.length || !entries.some(entry => ownerNeedsCardScope(entry.owner))) return new Set()
    return (await choicesFor(gameId)).disabled
  }

  /** Plugin sections for the foreground story prompt, in a stable order. */
  async function promptSections({ gameId, turn, target = 'story', subject, onTiming }) {
    const candidates = Array.from(sections.values()).filter(entry => (entry.target || 'story') === (target || 'story'))
    if (!candidates.length) return []
    const disabled = await disabledForEntries(gameId, candidates)
    const context = { gameId, turn, ...(target === 'story' ? {} : {target, subject}) }
    return (await collectSections(sections, context, '提示词段落', disabled, undefined, onTiming)).map(({ name, text }) => ({ name, text }))
  }

  async function guideSections(gameId, { beforeBody, waitForGuide = beforeBody, signal, turn, storyTurn } = {}) {
    if (!guideSources.size || !gameId) return []
    const { game, disabled } = await choicesFor(gameId)
    if (!game) return []
    const context = {
      gameId,
      ...(beforeBody ? { beforeBody: true, waitForGuide } : {}),
      ...(Number.isSafeInteger(turn) ? { turn } : {}),
      ...(Number.isSafeInteger(storyTurn) ? { storyTurn } : {})
    }
    const guides = await collectSections(guideSources, context, 'Guide 来源', disabled, signal)
    return guides.filter(guide => !/<%|%>|(?:^|\n)\s*@@|@INJECT|\[(?:GENERATE:|RENDER:)/i.test(guide.text))
      .map(guide => ({ ...guide, text: guide.text.slice(0, 2000) }))
  }

  /** Seam: per-turn context for the story request, computed once while the turn is prepared. */
  async function turnContext({ gameId, turn, input, target = 'story', subject, signal, storyTurn }) {
    const sectionCandidates = Array.from(turnSections.values()).filter(entry => (entry.target || 'story') === (target || 'story'))
    const sourceCandidates = Array.from(worldbookSources.values()).filter(entry => entry.target === target)
    if (!sectionCandidates.length && !sourceCandidates.length) return []
    const context = { gameId, turn, input: String(input || ''), ...(target === 'story' ? {} : {target, subject}) }
    const disabled = await disabledForEntries(gameId, [...sectionCandidates, ...sourceCandidates])
    const result = await collectSections(turnSections, Number.isSafeInteger(storyTurn) ? { ...context, storyTurn } : context,
      '本轮上下文段落', disabled, signal)
    const activeSources = sourceCandidates.filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
    const sourceSections = await Promise.all(activeSources.map(async source => {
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

  /** Seam: plugin entries for a game's world book pool, validated, in a stable order. Each read asks the plugins again. */
  // The pool is read several times a turn: report each source's problem once until it changes.
  const poolReports = new Map()
  function reportPool(gameId, pool, stage, error) {
    const key = gameId + '\u0000' + pool.owner + '\u0000' + pool.name
    const message = error ? String(error?.message || error) : ''
    if (poolReports.get(key) === message) return
    if (message) poolReports.set(key, message); else poolReports.delete(key)
    if (poolReports.size > 1000) poolReports.delete(poolReports.keys().next().value)
    if (error) recordError(gameId, pool.owner, stage, error)
  }

  async function worldbookPoolEntries({ gameId, turn }) {
    if (!worldbookPools.size) return []
    const pools = Array.from(worldbookPools.values())
    const disabled = await disabledForEntries(gameId, pools)
    const result = []
    for (const pool of pools.filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))) {
      const stage = '世界书条目 ' + pool.name
      let entries
      try { entries = await bounded(pool.entries(structuredClone({ gameId, turn })), stage, POOL_TIMEOUT_MS) }
      catch (error) { reportPool(gameId, pool, stage, error); continue }
      if (!Array.isArray(entries)) { reportPool(gameId, pool, stage, entries == null ? null : new Error('entries 要返回数组')); continue }
      const seen = new Set(), problems = []
      for (const entry of entries.slice(0, MAX_POOL_ENTRIES)) {
        const id = typeof entry?.id === 'string' ? entry.id : ''
        const content = typeof entry?.content === 'string' ? entry.content.trim() : ''
        if (!POOL_ENTRY_ID.test(id) || seen.has(id)) { problems.push('条目 id 缺失、格式不对或重复：' + String(id).slice(0, 64)); continue }
        seen.add(id)
        if (!content) continue
        if (content.length > MAX_WORLDBOOK_ENTRY) { problems.push('条目 ' + id + ' 超过 ' + MAX_WORLDBOOK_ENTRY + ' 字'); continue }
        // The template runtime only knows the bound books; a plugin entry is plain text.
        if (/<%[=_-]?[\s\S]*?%>/.test(content)) { problems.push('条目 ' + id + ' 含 EJS 模板，插件条目不支持'); continue }
        const keys = list => (Array.isArray(list) ? list : []).filter(key => typeof key === 'string' && key.trim()).slice(0, 50).map(key => key.trim().slice(0, 200))
        result.push({ owner: pool.owner, source: pool.name, id, content,
          title: typeof entry.title === 'string' ? entry.title.trim().slice(0, 200) : '',
          keys: keys(entry.keys), secondaryKeys: keys(entry.secondaryKeys),
          constant: entry.constant === true, force: entry.force === true })
      }
      if (entries.length > MAX_POOL_ENTRIES) problems.push('每个来源最多 ' + MAX_POOL_ENTRIES + ' 条，多出的已忽略')
      reportPool(gameId, pool, stage, problems.length ? new Error(problems.slice(0, 3).join('；')) : null)
    }
    return result
  }

  /** Seam: notes plugins add to the background candidate task. */
  const candidate = Object.freeze({
    async sections({ gameId, turn }) {
      const entries = Array.from(candidateSections.values())
      if (!entries.length) return []
      return collectSections(candidateSections, { gameId, turn }, '候选说明段落', await disabledForEntries(gameId, entries))
    }
  })

  /** Seam: notes plugins add to a story game's summary instruction. */
  async function compactionNotes({ gameId }) {
    const entries = Array.from(compactionSections.values())
    if (!entries.length) return []
    return collectSections(compactionSections, { gameId }, '压缩说明段落', await disabledForEntries(gameId, entries))
  }

  /** Seam: extra scan text strings plugins contribute to foreground worldbook recall. */
  async function worldbookScanTexts({ gameId }) {
    const { disabled } = await choicesFor(gameId).catch(() => ({ disabled: new Set() }))
    const items = await collectSections(worldbookScanSections, { gameId }, '世界书扫描文本', disabled)
    return items.map(item => item.text).filter(Boolean)
  }

  /** Seam: the characters plugins offer to a game's cast, checked; a failing source is skipped. */
  async function castAssetSources({ gameId }) {
    const { disabled } = await choicesFor(gameId).catch(() => ({ disabled: new Set() }))
    const url = value => typeof value === 'string' && value.length <= 4096 && /^(\/|https?:\/\/|data:image\/)/.test(value) ? value : ''
    const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : ''
    const pictures = map => Object.fromEntries(Object.entries(map && typeof map === 'object' ? map : {}).slice(0, 64)
      .map(([emotion, value]) => [text(emotion, 40), url(value)]).filter(([emotion, value]) => emotion && value))
    const result = []
    const entries = Array.from(castSources.values()).filter(entry => !disabled.has(entry.owner)).sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
    for (const entry of entries) {
      let list
      try { list = await bounded(entry.characters({ gameId }), '角色素材来源 ' + entry.name) }
      catch (error) { recordError(gameId, entry.owner, '角色素材来源 ' + entry.name, error); continue }
      for (const item of Array.isArray(list) ? list.slice(0, MAX_CAST_SOURCE_CHARACTERS) : []) {
        const name = text(item?.name, 60)
        if (!name) continue
        result.push({ name, aliases: (Array.isArray(item.aliases) ? item.aliases : []).map(alias => text(alias, 60)).filter(Boolean).slice(0, 20),
          avatarUrl: url(item.avatarUrl), avatars: pictures(item.avatars), sprites: pictures(item.sprites), plugin: entry.owner })
      }
    }
    return result
  }

  async function settlementToolEnabled(entry, context, disabled) {
    if (disabled.has(entry.owner)) return false
    if (!entry.enabledFor) return true
    try {
      return await bounded(entry.enabledFor(context), '结算工具开关 ' + entry.name) === true
    } catch (error) {
      recordError(context.gameId, entry.owner, '结算工具开关 ' + entry.name, error)
      return false
    }
  }

  /** Seam: what the background settlement task offers the model on behalf of plugins. */
  const settlement = Object.freeze({
    /** Tool definitions, in a stable order: they sit in the cached request prefix. */
    tools() { return Array.from(settlementTools.values()).sort((a, b) => a.name.localeCompare(b.name)).map(entry => entry.tool) },
    has(name) { return settlementTools.has(name) },
    /** This game's plugin tools, split by whether the player has their plugin on. */
    async toolNames({ gameId, turn }) {
      const { disabled } = await choicesFor(gameId)
      const names = Array.from(settlementTools.values()).sort((a, b) => a.name.localeCompare(b.name))
      const enabled = await Promise.all(names.map(entry => settlementToolEnabled(entry, { gameId, turn }, disabled)))
      return { available: names.filter((_, index) => enabled[index]).map(entry => entry.name), unavailable: names.filter((_, index) => !enabled[index]).map(entry => entry.name) }
    },
    // Sections see the turn being settled: its text is not readable through getTurn until settlement ends.
    async sections({ gameId, turn }) {
      const pending = deps.readPendingTurn ? await deps.readPendingTurn(gameId).catch(() => null) : null
      const current = pending && pending.turn === turn ? { text: pending.text, textVersion: pending.key } : {}
      return collectSections(settlementSections, { gameId, turn, ...current }, '结算说明段落', (await choicesFor(gameId)).disabled)
    },
    /** One settlement run's dispatcher: bounded calls, errors returned to the model, never thrown. */
    calls({ gameId, turn }) {
      let count = 0
      return async function call(name, args) {
        const entry = settlementTools.get(name)
        if (!entry) return JSON.stringify({ ok: false, retryable: false, error: '插件工具 ' + name + ' 已不可用' })
        try {
          const { disabled } = await choicesFor(gameId)
          if (disabled.has(entry.owner)) return JSON.stringify({ ok: false, retryable: false, error: '插件 ' + entry.owner + ' 不在本局生效，不要调用它的工具；以结算任务里列出的可用插件工具为准' })
          if (!await settlementToolEnabled(entry, { gameId, turn }, disabled) || settlementTools.get(name) !== entry) {
            return JSON.stringify({ ok: false, retryable: false, error: '插件工具 ' + name + ' 当前未启用' })
          }
          if (++count > MAX_TOOL_CALLS_PER_SETTLEMENT) return JSON.stringify({ ok: false, retryable: false, error: '本轮插件工具调用次数已达上限，请继续完成结算' })
          const value = await bounded(entry.execute({ gameId, turn, arguments: structuredClone(args ?? {}) }), '插件工具 ' + name)
          const text = typeof value === 'string' ? value : JSON.stringify(value ?? { ok: true })
          return text.slice(0, MAX_TOOL_RESULT)
        } catch (error) {
          recordError(gameId, entry.owner, '结算工具 ' + name, error)
          return JSON.stringify({ ok: false, retryable: false, error: '插件工具执行失败：' + String(error?.message || error).slice(0, 500) })
        }
      }
    }
  })

  /** Seam: where a plugin-registered DSH tool may show; null when its plugin set nothing. */
  function toolModesFor(name) {
    const entry = toolScopes.get(name)
    return entry ? entry.modes.slice() : null
  }

  async function playPluginToolNames(gameId, mode, { agent, session } = {}) {
    const declared = [...toolScopes.values()].filter(entry => entry.modes.includes('play') || entry.modes.includes(mode))
    if (!declared.length) return new Set()
    const { game, disabled } = await choicesFor(gameId)
    if (!game) return new Set()
    const active = []
    const scope = agent || { session: session || { id: String(gameId) } }
    for (const entry of declared) {
      if (disabled.has(entry.owner)) continue
      if (typeof entry.when === 'function') {
        const controller = new AbortController()
        const ok = await Promise.resolve().then(() => entry.when({ agent: scope, signal: controller.signal })).catch(() => false)
        if (!ok) continue
      }
      active.push(entry.name)
    }
    return new Set(active)
  }

  async function toolInstructionSections(gameId, names) {
    const entries = names.flatMap(name => {
      const entry = toolScopes.get(name)
      return entry?.text === undefined ? [] : [[name, entry]]
    })
    if (!entries.length) return []
    const { disabled } = await choicesFor(gameId)
    return (await collectSections(new Map(entries), { gameId }, '工具说明', disabled)).map(({ name, text }) => ({ name, text }))
  }

  /** Seam: the Skills that unlock a plugin-registered DSH tool; null when it is always offered. */
  function toolSkillsFor(name) {
    const entry = toolSkillGates.get(name)
    return entry ? entry.skills.slice() : null
  }

  async function mvuProvider(input = {}) {
    const gameId = gameIdOf(input.gameId)
    const material = deps.readPendingTurn ? await deps.readPendingTurn(gameId).catch(() => null) : null
    if (!material || material.turn !== Number(input.turn) || typeof material.key !== 'string') return null
    const choices = await choicesFor(gameId)
    const entries = Array.from(mvuSettlementProviders.values()).filter(entry => choices.own.has(entry.owner))
      .sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name))
    if (entries.length !== 1) {
      if (entries.length > 1) recordError(gameId, entries.map(entry => entry.owner).join(', '), 'mvuSettlementProvider', new Error('多个卡内提供器候选，拒绝随机接管'))
      return null
    }
    const entry = entries[0]
    const { signal, ...payload } = input
    let result
    try {
      signal?.throwIfAborted()
      result = await boundedWithSignal(Promise.resolve().then(() => entry.settle({ ...structuredClone(payload), textVersion: material.key, ...(signal ? { signal } : {}) })),
        'MVU 提供器 ' + entry.owner, signal)
    } catch (error) {
      recordError(gameId, entry.owner, 'mvuSettlementProvider', error)
      throw error
    }
    // A callback may finish after unload, a card switch, or the canonical text changes.
    if (mvuSettlementProviders.get(entry.owner + '\u0000' + entry.name) !== entry) return null
    const latest = await choicesFor(gameId)
    if (!latest.own.has(entry.owner) || latest.disabled.has(entry.owner)) return null
    const current = await deps.readPendingTurn?.(gameId).catch(() => null)
    if (!current || current.turn !== material.turn || current.key !== material.key) return null
    if (result === null || result === false) return null
    if (!result || typeof result !== 'object' || !Array.isArray(result.operations)) {
      throw new Error('MVU 提供器必须返回 { operations } 或 null')
    }
    return { owner: entry.owner, operations: structuredClone(result.operations) }
  }

  async function mvuProviderActive({ gameId, owner } = {}) {
    const choices = await choicesFor(gameId)
    const entries = Array.from(mvuSettlementProviders.values()).filter(entry => choices.own.has(entry.owner))
    return entries.length === 1 && entries[0].owner === owner && !choices.disabled.has(owner)
  }

  function mvuProviderRegistered(owner) {
    return typeof owner === 'string' && Array.from(mvuSettlementProviders.values()).some(entry => entry.owner === owner)
  }

  /** Plugins' settlement and manual tasks, for the 后台任务 page's 任务目录. */
  function taskCatalog() {
    const item = (entry, kind) => ({
      task: 'plugin:' + entry.owner + ':' + entry.name, name: entry.title, plugin: entry.owner,
      member: entry.member ? pluginMemberId(entry.owner, entry.member) : '', lane: entry.member ? 'resident' : 'ephemeral',
      does: kind === 'manual' ? (entry.description || '插件的手动任务。') : '插件的结算任务，每轮' + TASK_PHASES[entry.phase] + '运行。',
      trigger: kind === 'manual' ? '玩家点插件的按钮，或插件自己启动。' : entry.runOnReply ? '每轮正文定稿后，与变量结算并行。' : '每轮变量结算' + (entry.phase === 'parallel' ? '时' : entry.phase === 'before' ? '前' : '后') + '。',
      lock: kind === 'manual'
    })
    // A job's start line comes from its declaration (describeTasks), so it brings none.
    const job = entry => ({ task: entry.id, name: entry.title, plugin: entry.owner,
      member: entry.member ? pluginMemberId(entry.owner, entry.member) : '', lane: entry.member ? 'resident' : 'ephemeral',
      does: entry.description || '插件声明的任务。', manual: '', needs: entry.needs.map(need => 'plugin:' + need), lock: false })
    return [...Array.from(settlementTasks.values(), entry => item(entry, 'settlement')), ...Array.from(manualTasks.values(), entry => item(entry, 'manual')), ...Array.from(jobs.values(), job)]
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
        if (!entry.active || !(await galleryProvidersFor(sessionId)).includes(entry)) continue
        for (const item of listed.slice(0, MAX_GALLERY_ITEMS - items.length)) {
          items.push({ id: galleryItemId(entry.owner, item.id), provider: entry.owner,
            caption: typeof item.caption === 'string' ? item.caption.slice(0, 500) : '',
            createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0,
            updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : 0 })
        }
        if (items.length >= MAX_GALLERY_ITEMS) break
      } catch (error) { recordError(sessionId, entry.owner, '画廊列表', error) }
    }
    return items
  }

  async function readGalleryProviderImage(sessionId, itemId) {
    const decoded = parseGalleryItemId(itemId)
    const entry = (await galleryProvidersFor(sessionId)).find(item => item.owner === decoded?.owner)
    if (!entry || !decoded) throw Object.assign(new Error('画廊图片不存在或不可用'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    const listed = await providerItems(entry, sessionId)
    if (!listed.some(item => item.id === decoded.id) || !entry.active || !(await galleryProvidersFor(sessionId)).includes(entry)) {
      throw Object.assign(new Error('画廊图片不存在或不可用'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    }
    const result = await bounded(Promise.resolve().then(() => entry.read({ sessionId, id: decoded.id })), '画廊图片 ' + entry.owner, PLUGIN_TIMEOUT_MS)
    if (!entry.active || !(await galleryProvidersFor(sessionId)).includes(entry)) throw Object.assign(new Error('画廊来源已卸载或不可用'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    const data = Buffer.isBuffer(result) ? result : result?.data
    if (!(Buffer.isBuffer(data) || data instanceof Uint8Array) || data.byteLength < 8 || data.byteLength > MAX_GALLERY_IMAGE_BYTES) {
      throw new Error('画廊图片字节无效或超过 32 MB')
    }
    const bytes = Buffer.from(data)
    const actual = galleryImageType(bytes)
    if (!actual || (result?.mediaType && result.mediaType !== actual)) throw new Error('画廊图片必须是有效的 PNG、JPEG、WebP 或 GIF')
    return { data: bytes, mediaType: actual, length: bytes.length }
  }

  async function removeGalleryProviderItems(sessionId, ids) {
    const providers = await galleryProvidersFor(sessionId)
    const results = []
    const groups = new Map()
    for (const itemId of ids) {
      const decoded = parseGalleryItemId(itemId)
      const entry = decoded && providers.find(item => item.owner === decoded.owner)
      if (!entry) { results.push({ versionId: String(itemId), ok: false, error: '图片不存在或来源不可用' }); continue }
      const group = groups.get(entry) || []
      group.push({ itemId: String(itemId), id: decoded.id })
      groups.set(entry, group)
    }
    for (const [entry, group] of groups) {
      try {
        const listed = await providerItems(entry, sessionId)
        const available = new Set(listed.map(item => item.id))
        for (const item of group) {
          try {
            if (!available.has(item.id) || !entry.active || !(await galleryProvidersFor(sessionId)).includes(entry)) throw new Error('图片不存在或来源不可用')
            const result = await bounded(Promise.resolve().then(() => entry.remove({ sessionId, id: item.id })), '删除画廊图片 ' + entry.owner, PLUGIN_TIMEOUT_MS)
            if (!entry.active || !(await galleryProvidersFor(sessionId)).includes(entry)) throw new Error('画廊来源已卸载或不可用')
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
    const order = new Map(ids.map((id, index) => [String(id), index]))
    return results.sort((a, b) => (order.get(a.versionId) ?? 0) - (order.get(b.versionId) ?? 0))
  }

  return Object.freeze({ resolveReadCapability, hostBehavior, writingPreparation, gameModes, bodyGenerators, taskCatalog, workbenchTasks, service, mvuProvider, mvuProviderActive, mvuProviderRegistered, capabilities, toolModesFor, playPluginToolNames, toolInstructionSections, toolSkillsFor, toolNetworkFor: name => toolNetworks.get(name)?.capability, callHandler, turnState, exportGame, importGame, turnSettled, castAnnotated, castAssetSources, gameRemoved, mediaRemoved, onPictureReady, imageGates, collectDamperQuestions,
    listGalleryProviderItems, readGalleryProviderImage, removeGalleryProviderItems,
    // The asset library's access to the 配图 人物库 records (registerImageLibrary schema 4); outside any card.
    imageCharacters: (op, input) => imageCatalog.record(op, {}, input),
    imageCharacterLibraries: () => imageCatalog.recordLibraries({}),
    listImageLibrary: (kind, input) => imageCatalog.list(kind, {}, input),
    builtinPromptSection({name,target,text,unbounded = false}, ctx = deps.ctx) {
      return register.call({ctx},sections,'dsh-tavern\u0000'+target+'\u0000'+name,
        {owner:'dsh-tavern',name,target,text,unbounded},'tavern builtin prompt section','Duplicate built-in prompt section')
    },
    speechProviders: (capability = 'synthesize') => Array.from(speechProviders.values()).filter(entry => typeof entry[capability] === 'function'), imageProviders: () => Array.from(imageProviders.values()), pricingProviders: () => Array.from(pricingProviders.values()), timelineChanged, checkVersions, pluginState, cardChanged, cardImporterFor, convertCard, cardImported, gameForked, forkTurns, promptSections, turnContext, guideSections, worldbookPoolEntries, worldbookScanTexts, settlement, candidate, compactionNotes, replaceSettlement, replaceLedger,
    runSettlementTasks, hasSettlementTasks, manualTaskFor, runManualTask, stopTasks: stopAllTasks, runningTask, gamePlugins, setGamePlugin, resetGamePluginSettings, pluginGameSettings })
}
