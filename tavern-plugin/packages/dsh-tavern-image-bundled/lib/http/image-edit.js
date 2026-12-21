import { supportsImageReferences } from '../image-provider-capabilities.js'
import { selectGenerationConfig, usesWorldbook } from '../generation-selection.js'
import { normalizeReferenceImage } from '../reference-images.js'
import { normalizePromptUsage } from '../prompt-structure.js'

export async function submitImageEdit(input, { key, config, usable, inputCapacity, startJob, getJob, referenceFromJob, bindEdit, jobSource }) {
  let editConfig = config, workflow = null
  const explicitTarget = Boolean(input.channelId || input.workflowId && !input.templateId)
  if (explicitTarget && !usesWorldbook(config)) editConfig = { ...config, activePromptPreset: '', promptDefault: null, promptSelectionResolved: true }
  if (input.channelId) {
    const channel = config.imageChannels.find(item => item.id === input.channelId)
    if (!channel || !supportsImageReferences(channel)) throw new Error('所选渠道不可用或不支持图生图')
    editConfig = { ...editConfig, imageBackend: channel.provider, activeImageChannel: channel.id }
  } else if (!explicitTarget && !usesWorldbook(config)) {
    const selected = selectGenerationConfig(config, usable(), { templateId: input.templateId, purpose: 'edit' })
    editConfig = selected.config; workflow = selected.workflow
  }
  if (!input.channelId && !workflow && (editConfig.imageBackend === 'comfyui' || input.workflowId)) {
    const candidates = usable().filter(item => inputCapacity(item) > 0)
    workflow = input.workflowId ? candidates.find(item => item.id === input.workflowId) : candidates.find(item => item.id === editConfig.defaultWorkflow) || candidates[0]
    if (!workflow) throw new Error('所选方案没有可用的图片输入，请在模板中绑定图生图接口')
    editConfig = { ...editConfig, imageBackend: 'comfyui', comfyMode: 'workflow', defaultWorkflow: workflow.id }
  }
  const sourceImages = []
  if (input.jobId) sourceImages.push(await referenceFromJob(input.jobId))
  for (const value of input.sourceImages || []) {
    const image = normalizeReferenceImage(value)
    if (!image) throw new Error('请重新添加输入图片')
    sourceImages.push(image)
  }
  if (!sourceImages.length) throw new Error('请添加至少一张输入图片')
  const parentId = input.jobId || input.parentJobId
  const parentJob = parentId ? getJob(String(parentId)) : null
  if (parentId && (!parentJob?.file || parentJob.state !== 'done' || parentJob.trashedAt)) throw new Error('原图已不可用，请重新选择')
  if (parentJob && !parentJob.referenceImageId) await referenceFromJob(parentJob.id)
  if (parentJob && !sourceImages.some(image => image.id === parentJob.referenceImageId)) {
    throw new Error('原图与输入图片不匹配，请重新打开改图')
  }
  if (input.mediaContext && !bindEdit) throw new Error('当前版本无法关联正文插图')
  const editContext = input.mediaContext && parentJob ? await bindEdit(input.mediaContext, parentJob) : undefined
  const tag = String(input.prompt || '').trim() || '保持原图内容，按所选编辑方案处理。'
  if (tag.length > 16000) throw new Error('请填写编辑指令（最多 16000 字）')
  return startJob({
    tag, rawTag: tag, sourceImages, templateId: input.templateId, imagePurpose: 'edit', generationMode: 'reference',
    promptUsage: normalizePromptUsage(input.usage, 'plugin'), size: '__workflow__', key,
    sessionId: parentJob?.gameId, turn: parentJob?.turn, textVersion: parentJob?.textVersion,
  }, {
    forceWorkflow: workflow, keepImageTarget: explicitTarget, jobConfig: editConfig, label: '图片编辑',
    parentJob, editContext, cardRequest: parentJob && jobSource(parentJob) === 'card',
  })
}
