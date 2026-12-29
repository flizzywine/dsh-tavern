import { bodyGenerationFailure, bodyGenerationError } from './body-generation-failure.js'
import { createHash, randomUUID } from 'node:crypto'
import { buildBodyRegenerationMaterials, findBodyRegenerationFrame } from './body-regeneration-materials.js'
import { activeStoryTurn, STORY_GENERATE_TOOL_NAME } from './story-tool-submission.js'
import { untilAborted } from './plugin-callback.js'
import { inputEventForTurn } from './session-turn-input.js'
import { inputAttachments } from './player-input-content.js'
import { unansweredTailIndex } from './rollback-surface.js'
import { bodyGenerationWorldbookResults } from './body-generation-worldbook.js'
import { frameUserInput } from './agent-input-frame.js'
import { HOST_BODY_ROUTE, STCONTEXT_BODY_PROVIDER, stcontextDefaultMode } from './body-generation-providers.js'
import { restoreDiscardedRegeneration } from './regeneration-discard.js'

export const BODY_GENERATION_PROMPT = [
  '<output_method>',
  '本轮由你为正文插件备料，正文由插件生成并提交。插件会收到已注入的世界书正文和本轮已完成的世界书查询结果。',
  '先判断玩家这一步的结果是否受世界书设定约束，例如进出地点、使用物品或参与仪式。若缺少会影响结果的设定，用本轮可用的世界书工具查阅相关原文。只找到标题或候选时，继续读取原文。等查询结果返回后，再调用生成工具。',
  '前几轮的查询结果只供前台定位。如果正文仍需要其中的设定，而本轮没有注入相关原文，本轮要重新查阅。',
  '已有资料足够或本轮无关时，可以直接生成。工具未开放或查找后仍没有相关资料时，用已有材料生成。',
  '备料完成后调用 tavern_generate_body（参数为 {}）。你不写正文，也不调用 submit_story（历史中的调用只是旧正文的记录）。成功后本轮结束，不要转述或补充回复。调用失败就停下，不换用其他生成方式，也不重试。',
  '</output_method>'
].join('\n')
const routeMismatch = Symbol('body-generation-route-mismatch')
const error = (message, stage) => Object.assign(new Error(message), {
  code: 'TAVERN_PLUGIN_BODY_GENERATION_FAILED', ...(stage ? { stage, [routeMismatch]: stage === 'route' } : {}) })
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
// History prose is the player's to edit while the provider runs. Everything
// else in the frozen materials (input, card, worldbook, requirements) must match.
function materialsFingerprint(materials) {
  const { digest: _digest, history: _history, modelHistory: _modelHistory, ...stable } = materials || {}
  return digest(stable)
}

function configuredBodyGeneration(settings) {
  return { mode: settings?.storyGenerationMode ?? 'host',
    provider: settings?.storyGenerationProvider ?? '',
    hostRegex: settings?.storyPluginOutputRegex === true }
}

function frozenBodyGeneration(chat, turn) {
  const candidate = chat?.regenInProgress && chat.regenRecovery?.candidateFrame
  if (candidate?.kind === 'foreground') return candidate.source?.bodyGeneration ?? HOST_BODY_ROUTE
  const frames = Object.values(chat?.foregroundFrames || {})
  const frame = turn ? frames.findLast(item => Number(item.turn) === Number(turn)) : frames.findLast(item =>
    chat?.timeline?.operations?.[item.operationId]?.status === 'running')
  return frame?.source?.bodyGeneration
}

export function createPluginBodyGeneration({ chatForSession, routeChatForSession = chatForSession, readRevision, updateChat, settings, providers,
  isBackground = () => false, isWorldbookPath = () => false, regenerateWithProvider, writingPreparationFor }) {
  const tasks = new Map(), regenerations = new Map()
  const foregroundRoutes = new WeakMap()
  async function nextRoute(gameId, reason, signal, select = false) {
    signal?.throwIfAborted()
    const current = await settings()
    const configured = configuredBodyGeneration(current)
    const control = await providers.controlRoute?.(gameId)
    signal?.throwIfAborted()
    if (control) return { ...configured, ...control }

    const mode = stcontextDefaultMode(current)
    if (mode === 'host') {
      if (!configured.mode.startsWith('plugin-')) return configured
      const provider = await providers.require(configured.provider, gameId).catch(() => null)
      signal?.throwIfAborted()
      if (!provider) return HOST_BODY_ROUTE
      const enabled = select ? await providers.enabledForGame(provider, gameId, signal) : undefined
      signal?.throwIfAborted()
      if (enabled === false) return HOST_BODY_ROUTE
      return enabled === true ? { ...configured, registration: provider.registration } : configured
    }
    // STcontext's prepare callback validates the selected preset and model without generating.
    // Keep the same snapshot for the operation once this route has been selected.
    const snapshot = await providers.prepare(STCONTEXT_BODY_PROVIDER, { gameId, reason, signal }).catch(() => null)
    signal?.throwIfAborted()
    return snapshot ? { ...configured, mode, provider: STCONTEXT_BODY_PROVIDER, snapshot } : HOST_BODY_ROUTE
  }
  async function route(sessionId, turn, { select = false, signal } = {}) {
    const chat = await routeChatForSession(sessionId)
    if (!chat || !['story', 'script'].includes(chat.mode || 'story') || await writingPreparationFor?.(sessionId)) {
      signal?.throwIfAborted()
      return { mode: 'host', provider: '' }
    }
    signal?.throwIfAborted()
    // A fresh send can follow a failed operation whose frame is still present.
    // A native regeneration already has the route chosen by its owning attempt.
    return ((!select || chat.regenInProgress) ? frozenBodyGeneration(chat, turn) : undefined)
      ?? nextRoute(sessionId, 'normal', signal, select)
  }
  async function materialsFor(chat, turn) {
    const frame = findBodyRegenerationFrame(chat, turn)
    const op = chat.timeline?.operations?.[frame?.operationId]
    if (!frame || !op || op.status !== 'running' || frame.branchId !== chat.timeline?.branchId
      || frame.basedOnRevision !== chat.timeline?.revision) throw error('本轮正文生成操作已过期')
    const beforeChat = await readRevision(chat.id, op.beforeRevision)
    return buildBodyRegenerationMaterials({ chat, beforeChat, turn, operationId: op.id, kind: 'generate',
      targetInput: { raw: frameUserInput(frame).sourceText } })
  }
  async function generate(session, signal) {
    const turn = activeStoryTurn(session)
    const chat = await chatForSession(session.id)
    // The prompt contract and visibleTools both gate on route(sessionId), which
    // reads the frame of the running operation. Looking the frame up by turn
    // here can disagree after a crashed turn left an older operation running:
    // the model is then told to call a tool that reports itself disabled.
    const selected = await route(session.id)
    if (!turn || !['story', 'script'].includes(chat?.mode || 'story') || !selected.mode?.startsWith('plugin-')) throw error('当前回合未启用插件正文生成', 'route')
    if (inputAttachments(inputEventForTurn(session, turn)?.data?.content).length) throw error('插件正文生成目前只支持文本输入，请移除本轮附件或切换为宿主生成')
    let materials = await materialsFor(chat, turn)
    const operationId = materials.target.operationId
    const key = chat.id + ':' + operationId
    const existing = chat.timeline.operations[operationId].bodyGeneration
    if (existing?.status === 'ready' && (existing.stableMaterialsDigest
      ? existing.stableMaterialsDigest === materialsFingerprint(materials)
      : existing.materialsDigest === materials.digest)) {
      signal.throwIfAborted()
      await providers.require(selected.provider, session.id)
      return existing.receipt
    }
    signal.throwIfAborted()
    if (tasks.has(key)) return untilAborted(tasks.get(key), signal)
    if (existing) throw bodyGenerationError(existing.failure ? { failure: existing.failure } : existing.error || '上次插件生成未完成；请重新生成本轮，避免重复请求模型')
    const toolResults = bodyGenerationWorldbookResults(session, turn, isWorldbookPath)
    const validate = async current => {
      signal.throwIfAborted()
      if (activeStoryTurn(session) !== turn) throw error('生成期间本轮输入、历史或状态已变化')
      const latest = await materialsFor(current, turn)
      if (materialsFingerprint(latest) !== materialsFingerprint(materials)) throw error('生成期间本轮输入、历史或状态已变化')
      materials = latest
    }
    const run = async () => {
      await updateChat(chat.id, async current => {
        await validate(current)
        if (current.timeline.operations[operationId].bodyGeneration) throw error('本轮插件生成已启动')
        // Freeze the lookup supplement with the original frame before the paid
        // request. Receipt validation, restarts and regeneration reuse it even
        // after the native tool messages have been folded or removed.
        const frame = findBodyRegenerationFrame(current, turn)
        frame.source = { ...frame.source, bodyGenerationToolResults: toolResults }
        materials = await materialsFor(current, turn)
        current.timeline.operations[operationId].bodyGeneration = { status: 'running', materialsDigest: materials.digest, stableMaterialsDigest: materialsFingerprint(materials), provider: selected.provider }
        return current
      }, { source: 'foreground.plugin-generation-start' })
      try {
        const snapshot = selected.snapshot || await providers.prepare(selected.provider, { gameId: session.id, reason: 'normal', signal, registration: selected.registration })
        await updateChat(chat.id, async current => {
          await validate(current)
          current.timeline.operations[operationId].bodyGeneration.snapshot = snapshot
          return current
        }, { source: 'foreground.plugin-generation-config' })
        const result = await providers.generate(selected.provider, { materials, snapshot, signal })
        const receipt = { version: 1, operationId, text: result.text, digest: digest(result.text) }
        await updateChat(chat.id, async current => {
          await validate(current)
          const provider = await providers.require(selected.provider, session.id)
          if (provider.registration !== snapshot.registration) throw error('正文生成插件已更换，请重新生成')
          signal.throwIfAborted()
          current.timeline.operations[operationId].bodyGeneration = {
            status: 'ready', materialsDigest: materials.digest, stableMaterialsDigest: materialsFingerprint(materials), provider: selected.provider, receipt,
            ...(result.regexScripts !== undefined ? { regexScripts: result.regexScripts } : {}),
            ...(result.projectionWarning ? { projectionWarning: result.projectionWarning } : {}),
          }
          return current
        }, { source: 'foreground.plugin-generation-ready' })
        signal.throwIfAborted()
        return receipt
      } catch (cause) {
        await updateChat(chat.id, current => {
          const operation = current.timeline?.operations?.[operationId]
          if (operation?.status !== 'running' || !['running', ...(signal.aborted ? ['ready'] : [])].includes(operation.bodyGeneration?.status)) return undefined
          operation.bodyGeneration = { ...operation.bodyGeneration, status: 'failed', error: bodyGenerationFailure(cause).message, failure: bodyGenerationFailure(cause) }
          return current
        }, { source: 'foreground.plugin-generation-failed' })
        throw cause
      }
    }
    const pending = Promise.resolve().then(run)
    tasks.set(key, pending)
    try { return await pending } finally { tasks.delete(key) }
  }
  return {
    route,
    select(sessionId, signal) {
      if (!signal) return route(sessionId, undefined, { select: true })
      // DSH shares the turn signal across system assembly, pre-step and model retries.
      let attempt = foregroundRoutes.get(signal)
      if (!attempt || attempt.sessionId !== sessionId) {
        attempt = { sessionId, route: route(sessionId, undefined, { select: true, signal }) }
        foregroundRoutes.set(signal, attempt)
      }
      return attempt.route
    },
    async foregroundToolAvailable(sessionId) {
      const selected = await route(sessionId).catch(() => null)
      return selected?.mode === 'plugin-tool-call'
        && Boolean(await providers.require(selected.provider, sessionId).catch(() => null))
    },
    async prepare(sessionId, { selected, signal } = {}) {
      selected ??= await route(sessionId)
      if (!selected.mode?.startsWith('plugin-') || selected.snapshot) return selected
      const { registration, ...rest } = selected
      return { ...rest, snapshot: await providers.prepare(selected.provider, { gameId: sessionId, reason: 'normal', signal, registration }) }
    },
    async direct(session, signal) {
      if (!session || isBackground(session.id)) return null
      const selected = await route(session.id, activeStoryTurn(session))
      if (selected.mode !== 'plugin-direct') return null
      signal?.throwIfAborted()
      // Dispatch the host tool locally through the native loop; no foreground model request.
      return (async function * () {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: randomUUID(), name: STORY_GENERATE_TOOL_NAME, arguments: '{}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      })()
    },
    async validateResult(session, turn, result) {
      const selected = await route(session.id, turn)
      if (!selected.mode?.startsWith('plugin-')) return
      await providers.require(selected.provider, session.id)
      const chat = await chatForSession(session.id)
      const frame = findBodyRegenerationFrame(chat, turn)
      const stored = chat?.timeline?.operations?.[frame?.operationId]?.bodyGeneration
      if (!result?.pluginBodyGeneration || stored?.status !== 'ready' || stored.receipt.text.trim() !== result.text
        || stored.receipt.operationId !== result.operationId) throw bodyGenerationError(stored?.failure || result?.failure ? { failure: stored?.failure || result.failure } : stored?.error || result?.generationError || '本轮未通过正文生成插件成功提交，请重新生成')
      const latest = await materialsFor(chat, turn)
      if (stored.stableMaterialsDigest ? materialsFingerprint(latest) !== stored.stableMaterialsDigest
        : latest.digest !== stored.materialsDigest) throw error('插件正文对应的材料已过期')
    },
    tool: {
      name: STORY_GENERATE_TOOL_NAME,
      description: '仅在本局启用插件生成时调用，由已选插件生成并提交本轮完整正文。需要补查世界书时，等相关查询完成后再调用。无需参数；成功后结束本轮。未启用时不要调用，应直接撰写正文。',
      parameters: {},
      output: { schema: { type: 'string' }, render(_args, value) { return [{ type: 'text', text: value }] } },
      isConcurrencySafe() { return false },
      async execute(args, exec) {
        const session = exec?.agent?.session
        if (!session?.id || isBackground(session.id)) throw error('正文生成工具只用于前台游玩回合')
        if (args && Object.keys(args).length) throw error('正文生成工具不接受参数')
        if (typeof exec.concludeTurn !== 'function') throw error('当前 DSH 不支持工具结束回合，请更新 DSH')
        exec.signal.throwIfAborted()
        try {
          const receipt = await generate(session, exec.signal)
          exec.signal.throwIfAborted()
          exec.concludeTurn()
          return JSON.stringify(receipt)
        } catch (cause) {
          if (exec.signal.aborted) throw cause
          const failure = bodyGenerationFailure(cause)
          // A route mismatch is decided before any paid request. Hosts that
          // overwrite the tool list still expose this tool when plugin generation
          // is off; ending the turn here would leave an empty reply. Report a
          // real tool error instead so the model can still write the prose.
          if (cause?.[routeMismatch]) {
            throw bodyGenerationError({ ...failure,
              message: `${failure.message}；请直接撰写本轮正文，不要调用 ${STORY_GENERATE_TOOL_NAME}` }, 'route')
          }
          // A paid failure is terminal: a typed receipt stops the loop without
          // letting the model silently retry the request; turn-stopping rejects
          // the receipt as a body.
          exec.concludeTurn()
          return JSON.stringify({ version: 1, status: 'failed', message: failure.message, failure })
        }
      }
    },
    async regenerate(gameId, guidance = '', expectedReply) {
      if (regenerations.has(gameId)) throw error('正文正在重新生成')
      const controller = new AbortController(), task = { controller, pending: null, committed: false }
      const { signal } = controller
      const pending = Promise.resolve().then(async () => {
        const writing = await writingPreparationFor?.(gameId)
        signal.throwIfAborted()
        if (writing) return null
        const selected = await nextRoute(gameId, 'regenerate', signal, true)
        signal.throwIfAborted()
        if (!selected.mode?.startsWith('plugin-')) return null
        // A withdrawn reply is still the retry target. Check for an unanswered
        // player row after including the saved target in the in-memory view.
        const chat = await chatForSession(gameId)
        signal.throwIfAborted()
        if (unansweredTailIndex(restoreDiscardedRegeneration(chat)) >= 0) return null
        const provider = await providers.require(selected.provider, gameId)
        signal.throwIfAborted()
        if (selected.registration && selected.registration !== provider.registration) throw error('正文生成插件已更换，请重新生成')
        return regenerateWithProvider({ gameId, signal, ...(expectedReply ? { expectedReply } : {}),
          onPhase: phase => { if (phase === 'committed') task.committed = true },
          providerId: selected.provider, hostRegex: selected.hostRegex,
          prepare: input => selected.snapshot ?? providers.prepare(selected.provider, { ...input, registration: selected.registration }),
          guidance,
          validateProvider: async () => {
            if (await providers.require(selected.provider, gameId) !== provider) throw error('正文生成插件已更换，请重新生成')
          },
          generate: async ({ materials, signal, snapshot }) => {
            try { return await providers.generate(selected.provider, { materials, signal, snapshot }) }
            catch (cause) { throw bodyGenerationError(cause) }
          } })
      })
      task.pending = pending
      regenerations.set(gameId, task)
      try {
        return await pending
      } catch (cause) {
        if (!task.committed && signal.aborted && cause === signal.reason) return { aborted: true }
        if (expectedReply && ['TAVERN_PLUGIN_STALE_VERSION', 'TAVERN_PLUGIN_TURN_UNAVAILABLE', 'TAVERN_PLUGIN_BUSY'].includes(cause?.code)) throw cause
        throw bodyGenerationError(cause, 'regenerate')
      } finally {
        if (regenerations.get(gameId) === task) regenerations.delete(gameId)
      }
    },
    async cancelRegeneration(gameId) {
      const task = regenerations.get(gameId)
      if (!task) return false
      if (task.committed) return true
      task.controller.abort(error('用户已取消重新生成'))
      await task.pending.catch(() => {})
      return true
    }
  }
}
