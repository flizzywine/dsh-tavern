import { effectivePromptPreset, GALGAME_STYLE_PRESETS, STORY_AGENT_PROMPT_PRESET, listRegisteredPromptPresets } from './prompt-presets.js'
import { composeStoryPreset } from './story-prompt.js'

/** Template selection and routing are shared by story, card, stage and image editing. */
export const usesWorldbook = config => config?.promptSystem === 'worldbook'

export function plannerExtraFor(config, preset = effectivePromptPreset(config)) {
  return usesWorldbook(config) ? config.plannerExtra : preset?.plannerExtra ?? config.plannerExtra
}

export function selectStoryConfig(config, workflows, { keepTarget = config.storyImageTargetOverride === true } = {}) {
  const route = selectGenerationConfig(config, workflows, { keepTarget })
  if (usesWorldbook(config)) return route
  const preset = effectivePromptPreset(route.config)
  const resolvedPromptTemplate = composeStoryPreset(preset, config.storyPromptOverrides, config.promptMode)
  const styleId = resolvedPromptTemplate?.independent ? undefined : resolvedPromptTemplate?.styleId
  if (styleId === undefined && !config.storyPromptOverrides) return route
  return { ...route, config: { ...route.config, promptSelectionResolved: true, resolvedPromptTemplate,
    ...(styleId !== undefined ? { activePreset: styleId } : {}) } }
}

const eligibleFor = (template, purpose) => template?.enabled !== false && template?.structure?.blocks?.length
  && (!template.structure.purpose || template.structure.purpose === 'both' || template.structure.purpose === purpose)

export function generationTemplates(config, purpose = 'generate') {
  const fallback = config.promptDefault?.structure ? [{ ...config.promptDefault, id: '__default__' }] : []
  return [...fallback, ...(config.promptPresets || []), STORY_AGENT_PROMPT_PRESET, ...GALGAME_STYLE_PRESETS, ...listRegisteredPromptPresets()]
    .filter(item => eligibleFor(item, purpose))
}

export function selectGenerationConfig(config, workflows = [], { templateId, purpose = 'generate', keepTarget = false } = {}) {
  if (usesWorldbook(config)) return { config, template: null, workflow: null }
  if (config.promptSelectionResolved && !templateId) return { config, template: config.promptSelectionTemplate || null, workflow: null }
  const preset = effectivePromptPreset(config)
  // A selected plugin style is a complete selection; don't silently replace it with the modular default.
  if (!templateId && preset?.registered && !preset.structure) {
    return { config: { ...config, promptSelectionResolved: true, promptSelectionTemplate: null }, template: null, workflow: null }
  }
  const available = generationTemplates(config, purpose)
  const requestedId = templateId || config.activePromptPreset || '__default__'
  const requested = available.find(item => item.id === requestedId)
  if (templateId && !requested) throw new Error('这个模板不存在、已停用或不适用于本次生图')
  // Only the default and saved templates can be implicit fallbacks.
  const selected = requested || available.find(item => item.id === '__default__' || config.promptPresets?.includes(item))
  if (!selected) return { config, template: null, workflow: null }
  const next = { ...config, promptSelectionResolved: true, promptSelectionTemplate: { id: selected.id, name: selected.name },
    activePromptPreset: selected.id === '__default__' ? '' : selected.id }
  if (keepTarget) return { config: next, template: next.promptSelectionTemplate, workflow: null }
  const targets = selected.structure.targets || []
  const target = targets.find(item => item.kind === (config.imageBackend === 'comfyui' ? 'workflow' : 'channel')
    && item.id === (config.imageBackend === 'comfyui' ? config.defaultWorkflow : config.activeImageChannel)) || targets[0]
  let workflow = null
  if (target?.kind === 'workflow') {
    workflow = workflows.find(item => item.id === target.id && !item.error && item.enabled !== false)
    if (!workflow) throw new Error('模板「' + selected.name + '」绑定的工作流不可用')
    Object.assign(next, { imageBackend: 'comfyui', comfyMode: 'workflow', defaultWorkflow: workflow.id })
  } else if (target?.kind === 'channel') {
    const channel = config.imageChannels?.find(item => item.id === target.id)
    if (!channel) throw new Error('模板「' + selected.name + '」绑定的渠道已移除')
    Object.assign(next, { imageBackend: channel.provider, activeImageChannel: channel.id })
  }
  return { config: next, template: { id: selected.id, name: selected.name }, workflow, target }
}
