import { fillPromptInputs } from '../prompt-materials.js'
import { matchPromptEntries } from '../prompt-entries.js'
import { activePromptBlocks, normalizePromptUsage } from '../prompt-structure.js'
import { randomInt } from 'node:crypto'
import { selectStoryConfig, usesWorldbook } from '../generation-selection.js'
import { generationMechanism } from '../generation-mechanism.js'
import { normalizePromptPresets, effectivePromptPreset, promptConfigForTarget, resolveStylePreset } from '../prompt-presets.js'
import { applyComfyReferenceImages } from '../comfy-reference-images.js'
import { taskLogText } from '../task-registry.js'
import { normalizeReferenceImage } from '../reference-images.js'
import { pickWorkflow } from '../comfy-workflows.js'

export function createPromptPreview({
  config, generationModes, usable, referenceCapability, styleWorkflow, workflowAcceptsReferences,
  startJob, createJob, beginTask, finishTask, planMessage, storyCardConfig, readBody,
}) {
  return async function preview({ action, request, response, ok, needMethod, needPanelJson, runJson }) {
    if (!needMethod('POST') || !needPanelJson('请从 DSH Tavern 生图面板试拼提示词')) return
    return runJson(async () => {
      const input = await readBody(request, 384 * 1024)
      const tag = String(input?.text ?? '').trim().slice(0, 8000)
      if (!tag) throw new Error('请先填写测试场景')
      const target = input.target, base = { ...config }
      let workflow = null
      if (target?.kind === 'channel') {
        const channel = config.imageChannels.find(item => item.id === target.id)
        if (!channel) throw new Error('这个生图渠道已不存在')
        Object.assign(base, { activeImageChannel: channel.id, imageBackend: channel.provider })
      } else if (target?.kind === 'workflow') {
        workflow = usable().find(item => item.id === target.id)
        if (!workflow) throw new Error('这个工作流当前不可用')
        base.imageBackend = 'comfyui'
      }
      const sessionId = String(input.sessionId ?? '')
      let draft = { ...base }
      let independent = false
      if (input.template !== undefined) {
        const [template] = normalizePromptPresets(input.template ? [{ ...input.template, id: 'prompt-preview', enabled: true }] : [])
        independent = template?.independent === true
        if (!independent && template?.styleId !== undefined) draft.activePreset = template.styleId
        if (template?.structure) Object.assign(draft, { promptSystem: 'workbench', promptSelectionResolved: true })
        else if (template?.plannerExtra !== undefined) draft.plannerExtra = template.plannerExtra
        Object.assign(draft, { promptPresets: template ? [template] : [], activePromptPreset: template?.id ?? '', promptDefault: null })
      } else if (input.storyTarget === true) {
        const selected = selectStoryConfig(draft, usable(), target ? { keepTarget: true } : undefined)
        workflow = selected.workflow || workflow
        draft = input.tryoutStyle ? selected.config : await storyCardConfig(selected.config, { sessionId, workflow })
      }
      const source = input.source
      if (source && typeof source === 'object') {
        const activeStyle = (Array.isArray(draft.stylePresets) ? draft.stylePresets : []).find(item => String(item.id) === String(draft.activePreset) && item.enabled !== false)
        const artist = String(source.artist ?? '').slice(0, 4000), negative = String(source.artistNegative ?? '').slice(0, 2000), position = source.position === 'suffix' ? 'suffix' : 'prefix'
        if (activeStyle) draft.stylePresets = draft.stylePresets.map(item => item === activeStyle ? { ...item, artist, negative, position } : item)
        else Object.assign(draft, { activePreset: '', styleArtists: artist, styleNegative: negative })
        draft.promptManualPositive = String(source.positive ?? '').slice(0, 4000)
        draft.promptManualNegative = String(source.negative ?? '').slice(0, 4000)
      }
      const usage = normalizePromptUsage(input.usage, 'story')
      const tryoutStyle = input.tryoutStyle ? resolveStylePreset(draft, input.tryoutStyle, usage) : undefined
      if (input.tryoutStyle && !tryoutStyle) throw new Error('所选画风已不存在')
      const sourceImage = input.sourceImage == null ? null : normalizeReferenceImage(input.sourceImage)
      if (input.sourceImage != null && !sourceImage) throw new Error('参考图无效，请重新选择图片')
      if (sourceImage) {
        if (draft.imageBackend === 'comfyui') {
          const selected = workflow || styleWorkflow(draft)
          if (!selected || !workflowAcceptsReferences(selected)) throw new Error('当前工作流没有可用的参考图输入，请切换工作流或配置图片映射')
          applyComfyReferenceImages(selected, ['reference-1.png'])
        } else if (!referenceCapability(draft)) throw new Error('当前生图渠道不支持参考图，请切换渠道或移除图片')
      }
      const generationMode = sourceImage ? 'reference' : input.generationMode ?? draft.generationMode ?? 'text'
      if (action === 'prompt-plan') {
        if (!generationModes.includes(generationMode)) throw new Error('生图模式无效')
        const trial = { config: { ...draft, generationMode }, workflow, sourceImageCount: sourceImage ? 1 : 0,
          agent: input.agent !== false, styleId: tryoutStyle?.id, usage,
          inputs: input.inputs, subjects: input.subjects, forceFresh: input.forceFresh === true }
        const controller = new AbortController()
        const abort = () => controller.abort(new Error('提示词生成已取消'))
        response.once?.('close', abort)
        try { ok(await planMessage({ text: tag, count: 1, manual: true, sessionId, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]), trial })) }
        finally { response.removeListener?.('close', abort) }
        return
      }
      const params = { tag, drawImage: input.drawImage === true, negative: String(input.negative || '').slice(0, 8000), generationMode, ...(sourceImage && { sourceImages: [sourceImage] }), promptUsage: input.usage, inputs: input.inputs,
        promptSubjects: input.subjects, subjects: input.subjects ? undefined : input.referenceSubjects, characters: input.characters, size: input.size, explicitSize: Boolean(input.size), tryoutStyle }
      if (action === 'prompt-tryout') {
        if (typeof input.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token)) throw new Error('请先更新试写结果')
        if (typeof input.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(input.requestId)) throw new Error('试出图请求无效')
        const selectedWorkflow = workflow || (draft.imageBackend === 'comfyui' ? pickWorkflow(usable(), draft, '') : null)
        const recipe = input.runMechanism === true ? generationMechanism(effectivePromptPreset(draft)?.structure, params.promptUsage, selectedWorkflow, randomInt(0, 2 ** 32)) : [{}]
        if (input.runMechanism === true && (await createJob(params, { forceWorkflow: workflow, jobConfig: draft, preview: true })).token !== input.token) {
          throw new Error('生图配置已变化，请更新预览后再执行机制')
        }
        const generated = []
        let error = ''
        const task = beginTask('生图', input.runMechanism ? '工作台生成机制' : '提示词试出图')
        task.log = { promptSource: usesWorldbook(draft) ? 'worldbook' : 'workbench', editablePrompt: taskLogText(tag) }
        try {
          for (let index = 0; index < recipe.length; index++) {
            try {
              const job = await startJob({ ...params, ...recipe[index], key: 'prompt-tryout:' + input.requestId + (input.runMechanism ? ':' + index : '') }, {
                forceWorkflow: workflow, jobConfig: draft, signal: task.controller.signal,
                label: input.runMechanism ? '生成机制 ' + (index + 1) + '/' + recipe.length : '提示词试出图',
                ...(input.runMechanism ? {} : { previewToken: input.token }),
              })
              generated.push(job); task.jobIds.push(job.id)
              if (['failed', 'uncertain', 'cancelled'].includes(job.state)) { finishTask(task, job.error || '渠道没有返回可用的图片'); break }
            } catch (failure) { if (!generated.length) throw failure; error = failure.message; break }
          }
          finishTask(task, error)
        } catch (failure) { finishTask(task, failure); throw failure }
        return ok({ job: generated[0], jobs: generated, ...(error ? { error } : {}) })
      }
      const compile = (jobConfig, includeTryoutStyle = true) => createJob(includeTryoutStyle ? params : { ...params, tryoutStyle: undefined }, { forceWorkflow: workflow, jobConfig, preview: true })
      const result = await compile(draft)
      const comparisons = {
        saved: base,
        plain: { ...draft, promptPresets: [], activePromptPreset: '', promptDefault: null, promptMode: result.promptMode,
          ...(independent ? { activePreset: '', stylePresets: [], artistSets: [], styleArtists: '', styleNegative: '', promptManualPositive: '', promptManualNegative: '' } : {}) },
        style: { ...draft, activePreset: '', omitLinkedStyles: true, stylePresets: [], artistSets: [], styleArtists: '', styleNegative: '' },
        extra: { ...draft, promptManualPositive: '', promptManualNegative: '' },
      }
      const comparison = Object.hasOwn(comparisons, input.compare)
        ? await compile(comparisons[input.compare], input.compare !== 'style' && !(input.compare === 'plain' && independent)) : null
      const attachEntries = (targetObj, jobConfig) => {
        const template = effectivePromptPreset(promptConfigForTarget(jobConfig, workflow ?? styleWorkflow(jobConfig)))
        const filled = fillPromptInputs(template?.structure, input.inputs)
        targetObj.entryTrace = matchPromptEntries(jobConfig.promptEntries, activePromptBlocks(filled.structure, normalizePromptUsage(input.usage, 'story')).filter(block => !result.assembly.scenario || !block.modes?.length || block.modes.includes(result.assembly.scenario.id)), filled.render(tag), { explain: true })
        targetObj.entryMatches = targetObj.entryTrace.matches
      }
      attachEntries(result, draft)
      if (comparison) attachEntries(comparison, comparisons[input.compare])
      ok({ result, comparison })
    })
  }
}
