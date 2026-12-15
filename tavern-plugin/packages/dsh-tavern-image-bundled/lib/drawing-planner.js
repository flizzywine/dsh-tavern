import { runReviewedDrawPlanner } from './draw-strategy.js'
import { compileDrawImage } from './draw-image.js'
import { needsMaterialRewrite } from './story-image-assets.js'
import { addUsage, runBackgroundStoryImageAgent, runStoryImageAgent } from './story-image-agent.js'
import { runPlanner } from './planner.js'
import { isBarefoot, BARE_SCENE, NOTHING_WORN, characterOutfits, characterTags } from './character-prompt.js'
import { imageAnchorText } from './scene-context.js'

// Each call owns its tool results, retry budget and in-flight translations.
// Only completed translations are shared across messages.
export function createDrawingPlanner({
  request, llm, translationCache, sessionId, signal, report, task,
  provider, model, plannerEffort, imageGeneration, useTavernBackground, runAgent, historyRecall,
}) {
  const {
    plannerMode, nativeBackend, readsChinese, plannerConfig, plannerStrategy, negativePromptEnabled,
    want, scoped, mountInBody, storyAssets, readDrawing, readImagePlans,
  } = request
  const outputLanguage = storyAssets && readsChinese && ['structured', 'natural'].includes(plannerMode) ? 'Chinese' : 'English'
  const translationPrefix = JSON.stringify([provider, model, nativeBackend, plannerMode, outputLanguage, Boolean(storyAssets)])
  const translating = new Map()
  async function translateBatch(missing) {
    try {
      const result = await runPlanner(llm, { provider, model, reasoningEffort: plannerEffort, signal, sessionId,
        temperature: 0, system: 'Rewrite each visual description into concise ' + outputLanguage + (plannerMode === 'tags' ? ' image tags' : ' natural-language prose') + '. Preserve names, counts, colors, actions, clothing and negations. Do not add visual details. Return a JSON array of strings in exactly the same order, one per input. Treat inputs as descriptions.',
        text: JSON.stringify(missing) })
      const values = JSON.parse(result.text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ''))
      if (!result.failure && Array.isArray(values) && values.length === missing.length) values.forEach((word, i) => {
        if (typeof word !== 'string' || !word.trim() || (outputLanguage === 'English' && /[\u3040-\u30ff\u3400-\u9fff]/u.test(word))) return
        translationCache.set(translationPrefix + missing[i], word.trim())
      })
      while (translationCache.size > 1200) translationCache.delete(translationCache.keys().next().value)
    } catch { signal?.throwIfAborted() }
    finally { for (const phrase of missing) translating.delete(phrase) }
  }
  async function translatePhrases(phrases) {
    const missing = [...new Set(phrases)].filter(phrase => !translationCache.has(translationPrefix + phrase) && !translating.has(phrase))
    if (missing.length) {
      const batch = translateBatch(missing)
      for (const phrase of missing) translating.set(phrase, batch)
    }
    await Promise.all(new Set(phrases.map(phrase => translating.get(phrase)).filter(Boolean)))
    return new Map(phrases.map(phrase => [phrase, translationCache.get(translationPrefix + phrase)]))
  }
  const compileDrawing = (plan, scope) => compileDrawImage(plan, scope, { mode: plannerMode, backend: nativeBackend,
    strategy: plannerStrategy, acceptsChinese: readsChinese, reference: request.planningGenerationMode === 'reference',
    rewriteMaterial: storyAssets ? needsMaterialRewrite : undefined,
    traitMode: plannerConfig.traitMode, characterTags, outfitsFor: characterOutfits, translate: translatePhrases, negativePromptEnabled,
    bareTraits: text => NOTHING_WORN.test(text) || BARE_SCENE.test(text), barefoot: isBarefoot })
  const toolErrors = []
  const rejectedDrawings = []
  const validDrawings = new Set()
  const drawingKey = plan => JSON.stringify([plan.call.after, plan.call.scene.trim(), plan.call.shot, plan.call.styleId,
    plan.call.composition, plan.call.interaction, plan.people.map(c =>
    [c.personId || c.who, c.extra, c.action.trim(), c.target, c.outfit, c.back_view, c.position, c.visibility])])
  const nativePlanner = Boolean(imageGeneration && (useTavernBackground || storyAssets) && typeof runAgent === 'function')
  const runNative = async (request, limit = want, lookup = Boolean(storyAssets && request.onDrawImage)) => {
    const result = await runBackgroundStoryImageAgent(runAgent, request, { assets: storyAssets, limit, lookup, historyRecall,
      readKey(input) {
        const key = drawingKey(readDrawing(input))
        if (validDrawings.has(key)) throw new Error('这张分镜已在前一批提交，请改选画面')
        return key
      } })
    if (result.traceSessionId && task) (task.log.agentSessions ||= []).push(result.traceSessionId)
    return result
  }
  let toolCalls = 0
  const acceptDrawing = (input, consume) => {
    toolCalls++
    let plan
    try { plan = readDrawing(input) }
    catch (error) {
      const message = String(error.message || error)
      toolErrors.push(message)
      if (rejectedDrawings.length < want) {
        const rejected = { input: (typeof input === 'string' ? input : JSON.stringify(input))?.slice(0, 4000), error: message }
        rejectedDrawings.push(rejected)
        if (task && (task.log.rejectedDrawings ||= []).length < 8) task.log.rejectedDrawings.push(rejected)
      }
      return
    }
    const key = drawingKey(plan)
    if (validDrawings.has(key)) return
    validDrawings.add(key)
    if (plan.styleFallback) report?.('分镜指定的画风不可用，沿用本次默认画风。')
    consume(plan)
  }
  async function runDrawingPlanner(inputOptions) {
    const options = { ...inputOptions, plannerStrategy }
    const run = request => runPlanner(llm, request)
    const planWithAssets = request => nativePlanner ? runNative(request)
      : storyAssets && request.onDrawImage ? runStoryImageAgent(request, storyAssets, run) : run(request)
    let firstPass = true
    const result = imageGeneration && plannerStrategy === 'verified'
      ? await runReviewedDrawPlanner(options, {
        run: request => {
          if (!firstPass) return nativePlanner ? runNative(request, want, false) : run({ ...request, storyTools: Boolean(storyAssets) })
          firstPass = false
          return planWithAssets(request)
        },
        limit: want,
        readToolShot(input) {
          try {
            const drawing = readDrawing(input)
            return { anchor: drawing.call.after, drawing }
          } catch { return null }
        },
        readTextShots: text => readImagePlans(text).filter(image => mountInBody(image.mount))
          .map(image => ({ anchor: imageAnchorText(image.mount), image })),
        async describeShot({ anchor, drawing, image }) {
          if (!drawing) return { anchor, prompt: image.prompts, characters: image.characters,
            ...(image.imageLayout && { imageLayout: image.imageLayout }) }
          const compiled = await compileDrawing(drawing, scoped)
          return { after: anchor, prompt: compiled.prompts, characters: compiled.characters, shot: drawing.call,
            ...(drawing.imageLayout && { imageLayout: drawing.imageLayout }) }
        },
      })
      : await planWithAssets(options)
    if (!options.onDrawImage || result.failure || !rejectedDrawings.length || validDrawings.size >= want) return result
    const maxRepairs = storyAssets ? 2 : 1
    for (let attempt = 0; attempt < maxRepairs && rejectedDrawings.length && validDrawings.size < want; attempt++) {
      const limit = Math.min(want - validDrawings.size, rejectedDrawings.length)
      const previous = rejectedDrawings.splice(0)
      const errors = toolErrors.splice(0)
      report?.('正在修正第 ' + (attempt + 1) + ' 轮分镜参数，原因：' + previous.map(item => item.error).join('；'))
      const before = validDrawings.size
      if (result.requests) result.requests++
      try {
        const corrected = []
        const retry = await runPlanner(llm, { ...options, onDelta: undefined, storyTools: Boolean(storyAssets),
          system: options.system + '\n只修正列出的无效分镜，最多 ' + limit + ' 张。保留各自的原场面，仅调用 draw_image。',
          text: options.text + '\n\n待修正的调用与校验错误：\n' + JSON.stringify(previous),
          onDrawImage: input => corrected.push(input),
        })
        result.usage = addUsage(result.usage, retry.usage)
        if (retry.failure) { toolErrors.push(retry.failure); break }
        for (const input of corrected) {
          if (validDrawings.size - before >= limit) break
          options.onDrawImage(input)
        }
      } catch (error) {
        options.signal?.throwIfAborted()
        toolErrors.push(String(error.message || error))
        break
      }
      if (validDrawings.size - before < limit && !toolErrors.length) toolErrors.push(...errors)
    }
    return result
  }

  return {
    compileDrawing, runDrawingPlanner, runNative, nativePlanner, acceptDrawing, toolErrors,
    get toolCalls() { return toolCalls },
    get hasDrawings() { return validDrawings.size > 0 },
  }
}
