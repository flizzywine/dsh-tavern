import { createHash } from 'node:crypto'
import { plannerTemperatureOf } from './planner-options.js'

// Preview plans are short-lived and only reusable with identical planner inputs.
export async function runPlannerTrial({
  request, drawing, promptPlanCache, trial, cfg, provider, model, plannerEffort, sessionId, signal, revision,
}) {
  const {
    plannerStrategy, system, plannerInput, nativeBackend, plannerMode, readsChinese, plannerConfig,
    planningGenerationMode, scoped, template, plannerInputs, entryTrace, storyAssets, toolPlanning,
    readImagePlans, mountInBody, want, entryMatches, sceneTerms, plannerScenario, plannerBlocks, plannerMaterials,
  } = request
  const { runDrawingPlanner, acceptDrawing, compileDrawing, toolErrors } = drawing
  const cacheKey = createHash('sha256').update(JSON.stringify([
    provider, model, plannerEffort, cfg.plannerTemperature, plannerStrategy, system, plannerInput,
    storyAssets && sessionId, drawing.nativePlanner,
    nativeBackend, plannerMode, readsChinese, plannerConfig.traitMode, planningGenerationMode,
    scoped.characters, revision, template?.id, template?.name, plannerInputs.values, entryTrace.decisions,
    trial.usage, trial.styleId, storyAssets?.styles, storyAssets && cfg.promptEntries, request.worldbook,
  ])).digest('hex')
  const cached = promptPlanCache.get(cacheKey)
  if (!trial.forceFresh && cached && Date.now() - cached.at < 300000) return { ...structuredClone(cached.result), cached: true }
  const drawings = []
  const result = await runDrawingPlanner({ provider, model, reasoningEffort: plannerEffort, system, text: plannerInput,
    onDrawImage: toolPlanning ? input => acceptDrawing(input, plan => drawings.push(plan)) : undefined, sessionId: sessionId || 'dsh-image-workbench',
    temperature: plannerTemperatureOf(cfg.plannerTemperature), signal })
  if (result.failure) throw new Error(result.failure)
  const textPlans = drawings.length || (storyAssets && trial.agent) ? [] : readImagePlans(result.text).filter(image => !toolPlanning || (!image.subjectsError && mountInBody(image.mount)))
  const plans = drawings.length ? await Promise.all(drawings.slice(0, want).map(async plan => {
    const style = storyAssets?.knownStyle(plan.call.styleId)
    return { ...await compileDrawing(plan, scoped), ...(style && { styleId: style.id, styleName: style.name }) }
  })) : textPlans.slice(0, want).map(({ title, mount, prompts, negative, characters, size, subjects, subjectsError }) =>
    ({ title, mount, prompts, ...(negative ? { negative } : {}), characters, size, subjects, subjectsError }))
  if (!plans.length) throw new Error(toolErrors[0] || '模型没有返回可用的规划结果')
  const output = { plans, entryMatches, sceneTerms, entryTrace, cached: false, ...(result.requests && { agentRequests: result.requests }),
    ...(request.worldbook && { worldbook: request.worldbook }),
    assembly: { template: template?.name || '', scenario: plannerScenario.decision, usage: trial.usage, inputs: plannerInputs.values,
      modules: plannerBlocks.map(block => ({ title: block.title, kind: block.kind })),
      materials: plannerMaterials.selected.map(({ references, ...item }) => ({ ...item, referenceCount: references.length })),
      contextChars: system.length + plannerInput.length } }
  if (!toolErrors.length && !plans.some(plan => plan.untranslated?.length)) promptPlanCache.set(cacheKey, { at: Date.now(), result: structuredClone(output) })
  while (promptPlanCache.size > 16) promptPlanCache.delete(promptPlanCache.keys().next().value)
  return output
}
