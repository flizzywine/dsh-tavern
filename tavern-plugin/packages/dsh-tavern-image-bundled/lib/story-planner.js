import { normalizeDrawStrategy } from './draw-strategy.js'
import { MAX_NATIVE_DRAW_BATCH } from './story-image-agent.js'
import { createHash } from 'node:crypto'
import { activeChannel } from './image-channels.js'
import { generationTemplates, selectGenerationConfig, usesWorldbook } from './generation-selection.js'
import { parsePlannerDecision, runPlanner } from './planner.js'
import { applyCharacterSnapshot, boundCharacterSnapshot, mergeCharacterUpdates } from './character-history.js'
import { withCardStyle } from './prompt-presets.js'
import { createShotQueue } from './shot-queue.js'
import { createPlannerStream } from './planner-stream.js'
import { taskLogText } from './task-registry.js'
import { normName, splitTags } from './prompt-text.js'
import { imageAnchorText } from './scene-context.js'
import { pickWorkflow } from './comfy-workflows.js'
import { plannerTemperatureOf, validateInstructionText } from './planner-options.js'
import { createPlannerRequestBuilder } from './planner-request.js'
import { createDrawingPlanner } from './drawing-planner.js'
import { runPlannerTrial } from './planner-trial.js'
import { errText } from './diagnostics.js'

export function createStoryPlanner({
  config, deps, logger, diag, planStore, getDefinitions, beginTask, finishTask, addClientReport,
  usable, backgroundModel, plannerEffortFor, cardContextRaw, usableOnCard, startJob, findJob,
  currentCard, scopeCharacters, lendFigurePictures, worldbooks, defaultStoryAgentWorldbook,
  preparePromptPipeline, styleWorkflow, referenceCapability, effectiveConfiguredProvider,
}) {
  let lastPlannerContext = null
  const buildPlannerRequest = createPlannerRequestBuilder({
    deps, currentCard, scopeCharacters, lendFigurePictures, worldbooks, defaultStoryAgentWorldbook,
    preparePromptPipeline, styleWorkflow, referenceCapability, effectiveConfiguredProvider,
  })

  async function previousReplyTail({ gameId, turn, body, signal, previousText }) {
    const at = Number(turn)
    if (!gameId || !Number.isSafeInteger(at) || at <= 1 || typeof deps.tavern?.getTurn !== 'function') return ''
    const flat = value => String(value ?? '').replace(/<[^>]{1,80}>/g, ' ').replace(/\s+/g, ' ').trim()
    const own = flat(body)
    const readText = async previous => {
      if (previous === at - 1 && previousText !== undefined) {
        const text = await previousText
        if (typeof text === 'string') return text
      }
      return (await deps.tavern.getTurn({ gameId, turn: previous }))?.text
    }
    // Share one latency budget across the lookup, including any empty turns.
    const deadline = Date.now() + 350
    const timeout = Symbol('previous turn timeout')
    for (let previous = at - 1; previous >= Math.max(1, at - 3); previous--) {
      signal?.throwIfAborted()
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      let timer
      try {
        const prior = await Promise.race([
          readText(previous),
          new Promise(resolve => { timer = setTimeout(() => resolve(timeout), remaining) }),
        ])
        if (prior === timeout) break
        const text = flat(prior)
        if (text && text !== own) return Array.from(text).slice(-500).join('')
      } catch {
        break
      } finally { clearTimeout(timer) }
    }
    return ''
  }

  function autoImageRoute({ probe = false } = {}) {
    const available = usable()
    const isReady = ({ config: selected, workflow }) => {
      if (selected.imageBackend !== 'comfyui' && selected.imageBackend) return Boolean(activeChannel(selected))
      return selected.comfyMode !== 'simple' && Boolean(workflow || pickWorkflow(available, selected))
    }
    const candidates = config.randomPromptTemplates && !usesWorldbook(config)
      ? generationTemplates(config).filter(item => !config.randomTemplateIds?.length || config.randomTemplateIds.includes(item.id))
      : [null]
    const routes = []
    for (const template of candidates) {
      try {
        const selected = selectGenerationConfig(config, available, { templateId: template?.id, keepTarget: config.storyImageTargetOverride === true })
        if (!isReady(selected)) continue
        if (probe) return selected
        routes.push(selected)
      } catch { /* A removed route is not eligible for automatic planning. */ }
    }
    return routes.length ? routes[Math.floor(Math.random() * routes.length)] : null
  }

  const translationCache = new Map()
  const promptPlanCache = new Map()
  async function planMessage(options) {
    if (options.trial) return runPlanMessage(options)
    const task = beginTask('规划', options.imageGeneration === false ? '角色视觉历史更新' : '正文配图')
    const parent = options.signal
    const abort = () => task.controller.abort(parent.reason)
    try {
      parent?.addEventListener('abort', abort, { once: true })
      if (parent?.aborted) abort()
      task.controller.signal.throwIfAborted()
      const result = await runPlanMessage({ ...options, signal: task.controller.signal }, task)
      finishTask(task, result.error)
      return result
    } catch (error) {
      finishTask(task, error)
      throw error
    } finally {
      parent?.removeEventListener('abort', abort)
      if (task.traceId) diag.end(task.traceId)
    }
  }

  async function runPlanMessage({ text, paragraphs, messageId, turn, textVersion, count, sessionId, manual, force, smartSelection, imageGeneration = true, characterUpdates = false, historySnapshot, previousText, signal, onPlan, reserveMount, releaseMount, report, reusePlan, instruction = '', trial = null, automaticTurn = false, useTavernBackground = false, runAgent }, task) {
    if (!config.imageEnabled) throw new Error('生图插件已关闭')
    let cfg = trial?.config ?? config
    if (!trial && imageGeneration) {
      if (!automaticTurn || manual || force || instruction) cfg = selectGenerationConfig(cfg, usable(), { keepTarget: cfg.storyImageTargetOverride === true }).config
      else {
        const selected = autoImageRoute()
        if (selected) cfg = selected.config
        else imageGeneration = false
      }
      // A card (or its 自动素材 pack) with its own CG 画风: this card's pictures paint in it; only the style part changes.
      const cardStyle = imageGeneration ? (await cardContextRaw(sessionId, turn))?.imageStyle : null
      if (cardStyle?.id) cfg = withCardStyle(cfg, cardStyle.id, { workflow: cfg.imageBackend === 'comfyui' ? styleWorkflow(cfg) : null })
    }
    if (useTavernBackground) cfg = { ...cfg, plannerProvider: '', plannerModel: '', plannerEffort: '' }
    signal?.throwIfAborted()
    instruction = validateInstructionText(instruction, true)
    if (instruction) { manual = true; force = true; smartSelection = false; characterUpdates = false; reusePlan = false }
    if (cfg.plannerEnabled === false && !manual && !characterUpdates) throw new Error('请在配图设置的「配图时机」中选择「自动配图」')
    if (!deps.llm) throw new Error('当前 DSH 没有 llm 服务，无法做生图规划')
    let body = String(text ?? '').trim()
    if (!body) throw new Error('正文是空的')
    const needsIdentityContext = (imageGeneration || characterUpdates)
      && /[她他]|\b(?:she|her|he|him|his|they|them|their)\b/i.test(body)
    const [fallback, priorTail] = await Promise.all([
      backgroundModel(sessionId),
      needsIdentityContext ? previousReplyTail({ gameId: sessionId, turn, body, signal, previousText }) : '',
    ])
    signal?.throwIfAborted()
    const provider = cfg.plannerProvider || fallback?.provider || ''
    const model = cfg.plannerModel || fallback?.model || ''
    if (task) Object.assign(task.log, { provider, model, turn: Number(turn) || null,
      ...(useTavernBackground && { plannerSource: manual ? 'tavern-manual-background' : 'tavern-settlement' }),
      strategy: normalizeDrawStrategy(cfg.plannerStrategy), promptSource: usesWorldbook(cfg) ? 'worldbook' : 'workbench',
      imageProvider: effectiveConfiguredProvider(cfg) })
    const plannerEffort = useTavernBackground ? fallback?.reasoningEffort : plannerEffortFor(fallback)
    if (!provider || !model) throw new Error(useTavernBackground ? '这局酒馆没有可用的后台模型'
      : '规划用的模型没定：Tavern 设置里的「默认后台模型」是空的，或者在本插件设置里单独指定一个')
    const definitions = getDefinitions()
    const request = await buildPlannerRequest({
      cfg, trial, body, count, paragraphs, manual, force, smartSelection, imageGeneration, characterUpdates,
      sessionId, turn, historySnapshot, signal, instruction, priorTail, needsIdentityContext, definitions,
    })
    const {
      plannerWorkflow, drawBackend, system, plannerInput, plannerMode, plannerStrategy,
      planningGenerationMode, plannerContext, plannerRoster, card,
      timelineDefinitions, packCharacters, scoped, agentLayout, agentLayoutKey, storyResolution, smart,
      smartRequested, toolPlanning, want, storyAssets, readImagePlans, template, templateKey,
    } = request
    report?.('规划模型 ' + model + '，生图渠道 ' + (plannerWorkflow?.label || drawBackend) + '，提示词格式 ' + plannerMode + '。')
    const drawingPlanner = createDrawingPlanner({
      request, llm: deps.llm, translationCache, sessionId, signal, report, task,
      provider, model, plannerEffort, imageGeneration, useTavernBackground, runAgent,
    })
    if (trial) return runPlannerTrial({
      request, drawing: drawingPlanner, promptPlanCache, trial, cfg, provider, model, plannerEffort, sessionId, signal,
      revision: definitions.revision,
    })
    body = request.body
    let visualSnapshot = request.visualSnapshot
    const { compileDrawing, runDrawingPlanner, runNative, nativePlanner, acceptDrawing, toolErrors } = drawingPlanner
    // 规划调用了、但人物库补不上外貌的角色：插件只能写个名字，长相每张都会不一样。
    // 以前这件事完全静默；现在收集起来，配图完成时提示用户。
    const unmatchedCharacters = new Map()
    const noteMacro = entry => {
      if (!entry || (entry.result !== 'not-found' && entry.result !== 'ambiguous')) return
      let parsed = null
      try { parsed = JSON.parse('{' + String(entry.macro ?? '') + '}') } catch { return }
      // 服装宏（upperBody: visible/hidden）找不到不算人物问题。
      const parts = [parsed?.upperBody, parsed?.lowerBody, parsed?.body].map(v => String(v ?? '').toLowerCase())
      if (!parsed?.angle && !parts.some(v => v === 'sfw' || v === 'nsfw')) return
      const asked = String(entry.asked ?? '').trim()
      if (asked && !unmatchedCharacters.has(asked.toLowerCase())) unmatchedCharacters.set(asked.toLowerCase(), { asked, ambiguous: entry.result === 'ambiguous' })
    }
    const missingMounts = new Set()
    const heldBack = []
    const wordingWarnings = []
    const characterWarnings = () => {
      return [...unmatchedCharacters.values()].slice(0, 4).map(({ asked, ambiguous }) => {
        if (ambiguous) return '「' + asked + '」在人物库里对上了不止一个人，没有补外貌；把其中一位的英文触发名改得更具体'
        const elsewhere = (timelineDefinitions.characters ?? []).find(c => c && c.enabled !== false && !usableOnCard(c, card)
          && [c.id, c.name, ...splitTags(c.match)].some(alias => normName(alias) && normName(alias) === normName(asked)))
        if (elsewhere?.figurePackId && Array.isArray(card?.assetPacks) && !card.assetPacks.includes(elsewhere.figurePackId)) return '「' + (elsewhere.name || asked) + '」是素材库人物，这张卡没用到她所在的素材包，这次没用上她的外貌；在这张卡的舞台设置里启用那个素材包即可'
        if (elsewhere) return '「' + (elsewhere.name || asked) + '」在人物库里绑定的是别的卡，这次没用上她的外貌；在人物库里给她勾上这张卡即可'
        return '「' + asked + '」不在人物库里，长相每张会不一样；把她加进人物库能固定外貌'
      }).concat(missingMounts.size ? ['有 ' + missingMounts.size + ' 张图的挂载句无法精确匹配，没有画（例如「' + [...missingMounts][0] + '」）；确认正文与挂载句一致后可重试'] : [], heldBack, wordingWarnings)
    }
    const plannerSystemKey = createHash('sha256').update(JSON.stringify([usesWorldbook(cfg), system,
      ...(storyAssets ? [cfg.promptEntries, storyAssets.styles] : [])])).digest('hex')
    const planSettings = {
      generationMode: planningGenerationMode, promptMode: plannerMode, plannerStrategy,
      ...(agentLayout && { agentLayout, agentLayoutKey }), ...(storyResolution && { storyResolution }), templateKey, plannerSystemKey,
    }
    const contextBoundary = system.indexOf('\n\n<本轮上下文>\n')
    lastPlannerContext = {
      ...plannerContext.diagnostics, at: Date.now(), turn: Number(turn) || null,
      messageId: String(messageId ?? ''), backend: effectiveConfiguredProvider(cfg),
      staticChars: contextBoundary < 0 ? system.length : contextBoundary,
      dynamicChars: contextBoundary < 0 ? 0 : system.length - contextBoundary,
      bodyChars: body.length,
    }
    const traceId = imageGeneration ? diag.begin({ kind: 'planMessage', messageId: String(messageId ?? ''), turn: Number(turn) || null, textVersion: String(textVersion ?? ''), manual: Boolean(manual), force: Boolean(force), smart, characterUpdates: Boolean(characterUpdates), reusePlan: Boolean(reusePlan) }) : null
    if (traceId) {
      task.traceId = traceId
      const T = diag.text
      diag.record(traceId, 'planner-input', { body: T(body), card: card?.name ?? null, historySnapshotTurn: historySnapshot?.turn ?? null, config: { promptMode: config.promptMode, traitMode: config.traitMode, negativeMode: config.negativeMode, injectWeight: config.injectWeight, weightMode: config.weightMode, imageBackend: config.imageBackend, defaultWorkflow: config.defaultWorkflow, imageSize: config.imageSize, sizes: config.sizes, activePromptPreset: config.activePromptPreset, artistPosition: config.artistPosition } })
      diag.record(traceId, 'planner-context', { diagnostics: plannerContext.diagnostics, scopedCharacterIds: scoped.characters.map(c => String(c.id ?? '')), roster: T(plannerRoster()), rosterIndex: T(plannerContext.rosterIndex) })
      diag.record(traceId, 'planner-request', { layer: 'llm.stream arguments (not provider HTTP body)', provider, model, reasoningEffort: plannerEffort ?? null, temperature: plannerTemperatureOf(config.plannerTemperature), maxTokens: 12000, system: T(system), user: T(plannerInput) })
    }

    task.label = imageGeneration ? '正文配图 · ' + want + ' 张' : '角色视觉历史更新'
    Object.assign(task.log, { promptMode: plannerMode, template: template?.name || null, generationMode: planningGenerationMode,
      plannerFormat: toolPlanning ? 'draw_image' : 'xml', imageLayout: agentLayout ? 'agent' : 'default',
      ...(imageGeneration && { requestedCount: want }) })
    const started = Date.now()
    logger.info?.('dsh-tavern-image: 开始规划（' + provider + '/' + model + (cfg.plannerProvider ? '，插件指定' : '，跟随 Tavern 后台模型') + '，固定上下文 ' + lastPlannerContext.staticChars + ' 字，动态上下文 ' + lastPlannerContext.dynamicChars + ' 字）')
    const stream = createPlannerStream({ smart, characterUpdates, toolPlanning })
    let submissionStopped = false
    let historyWarning = ''
    let storyApplied = !characterUpdates
    const applyStoryBlock = source => {
      const parsedStory = parsePlannerDecision(source)
      if (!parsedStory.characterUpdatesPresent) return false
      storyApplied = true
      if (!parsedStory.characterUpdatesValid) {
        historyWarning = '角色更新 JSON 无法解析；本轮沿用之前的外貌快照'
        visualSnapshot = { ...visualSnapshot, warning: historyWarning }
      } else {
        try {
          const merged = mergeCharacterUpdates(visualSnapshot, scoped, parsedStory.characterUpdates, { turn, textVersion, at: Date.now() })
          visualSnapshot = boundCharacterSnapshot({ ...merged.snapshot, gameId: String(sessionId ?? ''), turn: Number(turn) || 0, textVersion: String(textVersion ?? '') })
        } catch (error) {
          historyWarning = String(error?.message ?? error)
          visualSnapshot = { ...visualSnapshot, warning: historyWarning }
          try { visualSnapshot = boundCharacterSnapshot({ ...visualSnapshot, gameId: String(sessionId ?? ''), turn: Number(turn) || 0, textVersion: String(textVersion ?? '') }) } catch {}
        }
        const updated = applyCharacterSnapshot(getDefinitions(), visualSnapshot)
        scoped.characters = [...scopeCharacters(updated.characters, card), ...packCharacters]
      }
      return true
    }
    const queue = createShotQueue({
      request, stream, task, diag, traceId,
      feedback: { unmatchedCharacters, noteMacro, heldBack, wordingWarnings, missingMounts },
      sessionId, messageId, turn, textVersion, manual, onPlan, reserveMount, releaseMount, report,
      deps, getDefinitions, scopeCharacters, compileDrawing, startJob, findJob,
      getSnapshot: () => visualSnapshot,
      canSubmit: () => imageGeneration && !submissionStopped && stream.canDraw,
    })
    const { plans, mountWarnings, submitImages, submitDrawing } = queue
    const waitingForHistory = []
    let result = { text: '', usage: null, failure: null }
    let failure = null
    try {
      const cached = reusePlan && !smart && !characterUpdates && messageId
        ? planStore.reusable(messageId, planSettings, want, toolPlanning) : null
      if (cached) {
        task.log.reusedPlan = true
        submitImages(cached)
      } else result = await runDrawingPlanner({
        sessionId: sessionId || 'dsh-image-workbench', provider, model, reasoningEffort: plannerEffort,
        system, text: plannerInput, temperature: plannerTemperatureOf(config.plannerTemperature),
        signal, agentLayout, report,
        onDrawImage: toolPlanning ? input => acceptDrawing(input, drawing => {
          if (storyApplied) submitDrawing(drawing)
          else waitingForHistory.push(drawing)
        }) : undefined,
        onDelta: delta => {
          if (!stream.append(delta)) return
          if (!storyApplied && !applyStoryBlock(stream.text)) return
          if (toolPlanning) {
            waitingForHistory.splice(0).forEach(submitDrawing)
            return
          }
          const blocks = stream.takeImages()
          if (blocks) submitImages(readImagePlans(blocks))
        },
      })
    } catch (error) { failure = error; submissionStopped = true }
    const plannerOutput = result.text || stream.text
    Object.assign(task.log, { plannerOutput: taskLogText(plannerOutput), toolCalls: drawingPlanner.toolCalls, ...(result.requests && { planningRequests: result.requests }), usage: result.usage ?? null })
    if (traceId) diag.record(traceId, 'planner-response', { raw: diag.text(plannerOutput), streamedChars: stream.text.length, resultTextChars: String(result.text ?? '').length, usage: result.usage ?? null, failure: result.failure ?? null, error: failure ? errText(failure) : null, complete: !failure && !result.failure })
    const parsed = parsePlannerDecision(plannerOutput)
    if (characterUpdates && !storyApplied) {
      if (parsed.characterUpdatesPresent) applyStoryBlock(plannerOutput)
      else {
        storyApplied = true
        historyWarning = '规划结果缺少角色更新块；本轮沿用之前的外貌快照'
        visualSnapshot = { ...visualSnapshot, warning: historyWarning }
      }
    }
    waitingForHistory.splice(0).forEach(submitDrawing)
    heldBack.push(...toolErrors)
    const skipReason = plannerOutput.replace(/<character_updates>[\s\S]*?<\/character_updates>/gi, '').trim()
    const hasLegacyImage = /<image\b/i.test(plannerOutput)
    const canUseLegacyImages = toolPlanning && !drawingPlanner.hasDrawings && !queue.hasShots && !failure && !result.failure && parsed.decision !== 'skip'
    const plannedImages = !toolPlanning || canUseLegacyImages ? readImagePlans(plannerOutput) : []
    let skipped = Boolean(toolPlanning && smartRequested && !drawingPlanner.toolCalls && !queue.hasShots && !failure && !result.failure && !hasLegacyImage && skipReason)
    if (smart) {
      failure ||= stream.validate(plannerOutput, parsed, plannedImages)
      if (failure || result.failure) submissionStopped = true
      else if (parsed.decision === 'skip') skipped = true
      else submitImages(plannedImages)
    } else if (imageGeneration && !toolPlanning) submitImages(plannedImages)
    else if (canUseLegacyImages && plannedImages.length) {
      task.log.adoptedPlannerFormat = 'xml'
      submitImages(plannedImages.filter(image => { if (image.subjectsError) heldBack.push(image.subjectsError); return !image.subjectsError }))
    }
    await queue.flush()
    const supplementTools = toolPlanning && task.log.adoptedPlannerFormat !== 'xml'
    const nativeSupplement = nativePlanner && supplementTools
    const supplementLimit = nativeSupplement ? Math.ceil(want / MAX_NATIVE_DRAW_BATCH) : 1
    for (let batch = 0; batch < supplementLimit && imageGeneration && !skipped && plans.length && plans.length < want
      && !failure && !result.failure && !submissionStopped && !queue.submitError && !queue.mountError && !signal.aborted; batch++) {
      const previousCount = plans.length
      const needed = want - plans.length
      const existing = plans.map(({ after, mount, title, prompts }) => ({ after, mount, title, prompts }))
      const calls = []
      try {
        const supplementOptions = {
          provider, model, reasoningEffort: plannerEffort, sessionId: sessionId || 'dsh-image-workbench',
          signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]), agentLayout, plannerStrategy, storyTools: Boolean(storyAssets),
          temperature: plannerTemperatureOf(config.plannerTemperature),
          system: system + '\n\n【补足本轮分镜】已有 ' + plans.length + ' 张，仅补 ' + needed + ' 张。'
            + '前面的张数和输出格式以本段为准。参考已有分镜的挂载段，优先选择能留出正文间隔的其他段落。画面应有不同动作、景别或叙事作用，继续遵守前面的画面规则。只写正文有依据的画面。'
            + (supplementTools ? '只调用 draw_image。' : '只输出包含完整 <image> 块的 <images>，不要写新的 decision 或角色更新。'),
          text: plannerInput + '\n\n已提交的分镜（仅用于去重）：\n' + JSON.stringify(nativeSupplement
            ? existing.map(({ after, title }) => ({ after, title: String(title || '').slice(0, 180) })) : existing),
          onDrawImage: supplementTools ? input => calls.push(input) : undefined,
        }
        const supplement = nativeSupplement ? await runNative(supplementOptions, needed, false)
          : await runPlanner(deps.llm, supplementOptions)
        if (!supplement.failure) {
          for (const input of calls) acceptDrawing(input, submitDrawing)
          if (!calls.length || !queue.full) {
            const extra = readImagePlans(supplement.text).filter(image => !image.subjectsError
              && (!supplementTools || !existing.some(shot => imageAnchorText(shot.mount) === imageAnchorText(image.mount))))
            if (extra.length) submitImages(extra)
          }
        } else heldBack.push(supplement.failure)
      } catch (error) {
        if (!signal.aborted) heldBack.push(String(error?.message ?? error))
      }
      await queue.flush()
      task.log.supplemented = true
      if (plans.length === previousCount) break
    }
    const shortfall = imageGeneration && !skipped && plans.length < want
    if (shortfall && plans.length) heldBack.push('本轮计划 ' + want + ' 张，实际提交 ' + plans.length + ' 张')
    Object.assign(task.log, { skipped, toolCalls: drawingPlanner.toolCalls, ...(imageGeneration && { plannedCount: plans.length }),
      warnings: [...heldBack, ...wordingWarnings].slice(0, 12) })
    failure ||= queue.submitError || (result.failure ? new Error(result.failure) : null)
    if (signal.aborted) throw signal.reason || new Error('规划被取消')
    if (imageGeneration && !skipped && !plans.length && queue.mountError) failure ||= queue.mountError
    if (imageGeneration && !skipped && !plans.length && missingMounts.size) failure ||= new Error('规划给的挂载句在正文里都找不到（例如「' + [...missingMounts][0] + '」），没有画图；可以重新配图')
    if (imageGeneration && !skipped && !plans.length) failure ||= new Error(heldBack[0] || (toolPlanning && !hasLegacyImage
      ? '规划模型没有调用 draw_image。请检查规划模型是否支持工具调用。' : '模型没有返回可用的 <image> 块'))
    if (smart && parsed.decision === 'draw' && !plans.length) failure ||= new Error('选择配图后没有返回可用的 <image> 块')
    if (traceId) {
      diag.record(traceId, 'planner-finished', { plans: plans.map(p => ({ jobId: p.jobId, status: p.status })), skipped, error: failure ? String(failure?.message ?? failure) : null })
    }
    logger.info?.('dsh-tavern-image: 规划用了 ' + ((Date.now() - started) / 1000).toFixed(1) + 's，已提交 ' + plans.length + ' 张'
      + (result.usage ? '（token ' + result.usage.inputTokens + '+' + result.usage.outputTokens + '）' : ''))

    const characterSnapshot = characterUpdates ? visualSnapshot : null
    const plan = {
      messageId: String(messageId ?? ''), turn, partial: Boolean(shortfall || heldBack.length || missingMounts.size),
      ...(imageGeneration && { requestedCount: want }), ...planSettings, at: Date.now(), plans, skipped,
      reason: toolPlanning && skipped ? skipReason : parsed.reason, characterSnapshot, historyWarning,
      ...(mountWarnings.length && { mountWarnings }), raw: plans.length ? '' : String(plannerOutput).slice(0, 4000), card: card?.name ?? null,
    }
    const warnings = characterWarnings()
    if (warnings.length) plan.characterWarnings = warnings
    if (failure) plan.error = String(failure?.message ?? failure)
    if (messageId) planStore.set(messageId, plan)
    try { addClientReport({ at: Date.now(), stage: 'host-plans-store', data: { id: String(messageId).slice(0, 14), plans: plan.plans ? plan.plans.length : 0, mapSize: planStore.size } }) } catch {}
    return plan
  }

  return { planMessage, autoImageRoute, get lastContext() { return lastPlannerContext } }
}
