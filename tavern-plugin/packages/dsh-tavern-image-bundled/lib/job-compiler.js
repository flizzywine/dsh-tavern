import { sizeFields } from './comfy-workflows.js'
import { applyModuleWorkflowValues } from './template-modules.js'
import { applyWorkflowLora, loraBindingKey, scanWorkflowLoras } from './comfy-lora.js'
import { activePromptBlocks } from './prompt-structure.js'
import { randomInt } from 'node:crypto'
import { effectiveImageProvider } from './image-provider-capabilities.js'
import { normalizeCharacterLoras, applyDynamicLoras } from './comfy-dynamic.js'
import { resolvePromptMode, effectivePromptPreset, promptBackendContext, promptConfigForTarget } from './prompt-presets.js'
import { comfyPromptMarkers, applyComfyPromptMarkers } from './comfy-inputs.js'
import { applyWeights, prepareImagePrompt, stripNegativeBlocks } from './prompt-assembly.js'
import { splitTags } from './prompt-text.js'
import { compileCharacterList, resolveNameTokenMatches, injectDefinitions } from './character-prompt.js'

// =====================================================================
// 编译工作流
// =====================================================================

function setBinding(prompt, items, value) {
  for (const item of items ?? []) {
    const node = prompt[item.node]
    if (node && Object.hasOwn(node.inputs, item.input) && !Array.isArray(node.inputs[item.input])) node.inputs[item.input] = value
  }
}

function hasSizeInputs(inputs) {
  return Number.isFinite(inputs?.width) && Number.isFinite(inputs?.height)
}

export function boundSizeInputs(prompt, bindings) {
  return sizeFields(bindings).filter(({ node, input }) => Number.isFinite(prompt[node]?.inputs?.[input]))
}

function applySize(prompt, size, workflowSizes, globalSizes, bindings, manual) {
  const bound = boundSizeInputs(prompt, bindings)
  if (manual && !bound.length) return null
  const pixels = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(String(size ?? '').trim())
  const preset = workflowSizes?.[size]
  let target = pixels ? { width: Number(pixels[1]), height: Number(pixels[2]) } : preset
  if (!target || !(target.width > 0 && target.height > 0)) {
    // 工作流里不同节点可能特意使用不同尺寸，默认生成时保留原图的分工。
    if (bound.length) {
      const saved = {}
      for (const { node, input, axis } of bound) saved[axis] ??= prompt[node].inputs[input]
      return hasSizeInputs(saved) ? saved : null
    }
    target = globalSizes?.[size]
  }
  if (!target) return null
  // 没有绑定时跳过放大、缩放、裁剪等节点，保留后处理的尺寸。
  if (bound.length) {
    for (const { node, input, axis } of bound) prompt[node].inputs[input] = target[axis]
    return target
  }
  const inputs = Object.values(prompt)
    .filter(node => hasSizeInputs(node?.inputs) && !/upscale|scale|resize|crop|pad/i.test(String(node.class_type ?? '')))
    .map(node => node.inputs)
  if (!inputs.length) return null
  for (const nodeInputs of inputs) {
    nodeInputs.width = target.width
    nodeInputs.height = target.height
  }
  return target
}

function drawingCharacters(params, config) {
  const characters = params.characters || []
  return config.negativePromptEnabled === false
    ? characters.map(item => ({ ...item, prompt: stripNegativeBlocks(item.prompt), uc: '' })) : characters
}

export function compileChannelJob({ params, config, definitions, channel = null, onStage = null }) {
  config = promptConfigForTarget(config, null, channel)
  const provider = channel ? effectiveImageProvider(channel) : effectiveImageProvider(config.imageBackend)
  const promptMode = resolvePromptMode(config, provider)
  const separator = ['natural', 'structured'].includes(promptMode) ? '\n\n' : params.drawImage && provider === 'sdwebui' ? ' BREAK ' : ', '
  const nativeNovelai = provider === 'novelai' && channel?.options?.protocol !== 'chat'
  const characters = params.drawImage ? drawingCharacters(params, config) : compileCharacterList(params.characters, definitions, config, promptMode, provider, { characterNegativePriority: nativeNovelai, names: params.names })
  // A drawing's people are part of its subject, ahead of the style; other character lists keep their place after it.
  const cast = params.drawImage && !nativeNovelai && provider !== 'sdwebui' ? characters.map(item => item.prompt) : []
  const prepared = prepareImagePrompt({ params: cast.length ? { ...params, cast } : params, config, definitions, channel, onStage }, injectDefinitions)
  if (!nativeNovelai && characters.length) {
    prepared.positive = [prepared.positive, ...(cast.length ? [] : characters.map(item => item.prompt))].filter(Boolean).join(separator)
    prepared.negative = [prepared.negative, ...characters.map(item => item.uc)].filter(Boolean).join(separator)
  }
  const dimensions = config.sizes?.[params.size]
  const pixels = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(String(params.size ?? ''))
  const size = pixels ? { width: Number(pixels[1]), height: Number(pixels[2]) } : dimensions || { width: 832, height: 1216 }
  if (![size.width, size.height].every(value => Number.isInteger(value) && value >= 64 && value <= 8192)) throw new Error('图片尺寸需在 64–8192 像素之间')
  return { ...prepared, negativePromptEnabled: config.negativePromptEnabled !== false, promptMode, characters: nativeNovelai ? characters : [], seed: Number.isSafeInteger(params.seed) && params.seed >= 0 ? params.seed : randomInt(0, 2 ** 32), size, loras: [] }
}

export function makeComfyRecipe(workflow, compiled, frozen) {
  if (frozen) return { ...frozen, graph: compiled.prompt }
  const markers = comfyPromptMarkers(workflow.prompt)
  return {
    graph: compiled.prompt, seed: compiled.seed, size: compiled.size, loras: compiled.loras, outputNode: workflow.outputNode,
    template: markers.positive.length || markers.negative.length ? workflow.prompt : null,
    positive: markers.positive.length ? [] : workflow.bindings.positive,
    negative: markers.negative.length ? [] : workflow.bindings.negative,
  }
}

export function applyFrozenComfyRecipe(compiled, recipe, weightMode) {
  const graph = structuredClone(recipe.graph)
  const negative = compiled.promptMode === 'structured' ? compiled.negative : applyWeights(compiled.negative, weightMode)
  setBinding(graph, recipe.positive, compiled.positive)
  setBinding(graph, recipe.negative, negative)
  if (recipe.template) applyComfyPromptMarkers(graph, recipe.template, compiled.positive, negative, compiled.negativePromptEnabled)
  return { ...compiled, prompt: graph, seed: recipe.seed, size: recipe.size ?? compiled.size, loras: recipe.loras ?? compiled.loras }
}

// Read only the text fields from trusted local ComfyUI output. Never use image metadata as source code.
function comfyGraphFromPng(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null
  let graph = null
  for (let offset = 8; offset + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(offset)
    const end = offset + 12 + length
    if (end > buffer.length || length > 64 * 1024 * 1024) return null
    if (length >= 7 && length < 1024 * 1024 && buffer.toString('ascii', offset + 4, offset + 8) === 'tEXt' && buffer.toString('ascii', offset + 8, offset + 15) === 'prompt\0') {
      try { graph = JSON.parse(buffer.toString('utf8', offset + 15, end - 4)) } catch { return null }
      break
    }
    offset = end
  }
  return graph && typeof graph === 'object' && !Array.isArray(graph) ? graph : null
}

export function recoverComfyImageMetadata(buffer) {
  const graph = comfyGraphFromPng(buffer)
  if (!graph) return null
  const samplers = Object.values(graph).filter(node => node?.class_type === 'KSampler' && Number.isSafeInteger(node.inputs?.seed))
  if (samplers.length !== 1) return null
  const sample = samplers[0].inputs
  const text = link => Array.isArray(link) && graph[link[0]]?.class_type === 'CLIPTextEncode' ? graph[link[0]].inputs?.text : ''
  const positive = text(sample.positive)
  return typeof positive === 'string' && positive ? { positive, negative: String(text(sample.negative) ?? ''), seed: sample.seed } : null
}

export function compileJob({ workflow, params, config, definitions, onStage = null }) {
  config = promptConfigForTarget(config, workflow)
  const prompt = structuredClone(workflow.prompt)
  const markers = comfyPromptMarkers(workflow.prompt)
  const promptConfig = markers.negative.length ? { ...config, negativeMode: 'plugin' } : config
  const promptMode = resolvePromptMode(config, promptBackendContext(config, workflow))
  const characters = params.drawImage ? drawingCharacters(params, config) : compileCharacterList(params.characters, definitions, config, promptMode, 'comfyui', { names: params.names })
  // A drawing's people are part of its subject, ahead of the style (see compileChannelJob).
  const cast = params.drawImage ? characters.map(item => item.prompt) : []
  const prepared = prepareImagePrompt({ workflow, params: cast.length ? { ...params, cast } : params, config: promptConfig, definitions, onStage }, injectDefinitions)
  const positive = [prepared.positive, ...(cast.length ? [] : characters.map(item => item.prompt))].filter(Boolean).join(['natural', 'structured'].includes(promptMode) ? '\n\n' : ', ')
  const negative = promptMode === 'structured'
    ? [prepared.negative, ...characters.map(item => item.uc)].filter(Boolean).join('\n\n')
    : [...new Set([prepared.negative, ...characters.map(item => item.uc)].flatMap(value => String(value || '').split(',').map(part => part.trim())).filter(Boolean))].join(', ')
  const { hits } = prepared

  if (!markers.positive.length) setBinding(prompt, workflow.bindings.positive, positive)
  if (!markers.negative.length && workflow.bindings.negative?.length) setBinding(prompt, workflow.bindings.negative, promptMode === 'structured' ? negative : applyWeights(negative, config.weightMode))

  applyComfyPromptMarkers(prompt, workflow.prompt, positive, promptMode === 'structured' ? negative : applyWeights(negative, config.weightMode), config.negativePromptEnabled)

  const seed = Number.isSafeInteger(params.seed) && params.seed >= 0 ? params.seed : Number.isSafeInteger(workflow.fixedSeed) && workflow.fixedSeed >= 0
    ? workflow.fixedSeed
    : randomInt(0, 2 ** 47)
  if (workflow.bindings.seed?.length) setBinding(prompt, workflow.bindings.seed, seed)

  for (const node of Object.values(prompt)) {
    if (Object.hasOwn(node.inputs ?? {}, 'batch_size') && typeof node.inputs.batch_size === 'number') node.inputs.batch_size = 1
  }

  const bindings = scanWorkflowLoras(prompt, workflow.bindings.loras ?? [])
  const loraBindings = new Map(bindings.map(lora => [loraBindingKey(lora), lora]))
  const templateLoras = []
  for (const block of activePromptBlocks(effectivePromptPreset(config)?.structure, params.promptUsage)) {
    if (block.kind !== 'lora' || block.workflowId !== workflow.id) continue
    if (block.node === '__auto__') { templateLoras.push({ ...block, node: '', name: block.text, enabled: true }); continue }
    const key = loraBindingKey(block)
    if (!loraBindings.has(key)) throw new Error('LoRA 模块「' + block.title + '」找不到可编辑的加载槽位')
    loraBindings.set(key, { ...loraBindings.get(key), ...block, name: block.text, enabled: true })
  }
  if (params.loraOverride) {
    const key = loraBindingKey(params.loraOverride)
    if (!loraBindings.has(key)) throw new Error('连续生图指定的 LoRA 槽位已不存在')
    loraBindings.set(key, { ...loraBindings.get(key), ...params.loraOverride, enabled: true })
  }
  const loraApplied = [...loraBindings.values()].map(binding => applyWorkflowLora(prompt, binding)).filter(Boolean)
  const selectedIds = new Set([...(params.libraryCharacterIds || []), ...[...(params.subjects || []), ...(params.promptSubjects || [])].map(item => item?.characterId).filter(Boolean)])
  const enabledCharacters = (definitions?.characters || []).filter(person => person && person.enabled !== false)
  const rawMatchedNames = new Set(resolveNameTokenMatches(params.rawTag || params.tag || '', enabledCharacters.flatMap(person => [person.name, person.promptLabel, ...splitTags(person.match)])).map(match => match.lower))
  const characterLoras = enabledCharacters.filter(person => (
    selectedIds.has(person.id) || hits.includes(person.name) ||
    Boolean(person.name && rawMatchedNames.has(String(person.name).trim().toLowerCase()))
  ))
    .flatMap(person => normalizeCharacterLoras(person.comfyLoras).filter(item => item.workflowId === workflow.id))
  loraApplied.push(...applyDynamicLoras(prompt, [...templateLoras, ...characterLoras]))

  if (config.overrideSteps || params.moduleParameters?.steps !== undefined) {
    if (params.steps !== undefined && params.steps !== '') setBinding(prompt, workflow.bindings.steps, Number(params.steps))
  }
  if (config.overrideSteps || params.moduleParameters?.cfg !== undefined) {
    // cfg 在有些工作流里绑成 guidance
    const cfgValue = Number(params.cfg)
    if (params.cfg !== undefined && params.cfg !== '' && Number.isFinite(cfgValue)) {
      if ((workflow.bindings.guidance ?? []).length) setBinding(prompt, workflow.bindings.guidance, cfgValue)
      if ((workflow.bindings.cfg ?? []).length) setBinding(prompt, workflow.bindings.cfg, cfgValue)
    }
  }

  const size = applySize(prompt, params.size, workflow.sizes, config.sizes, workflow.bindings?.size, workflow.manualBindings?.includes('size'))
  const protectedInputs = new Set()
  for (const role of ['positive', 'negative', 'seed', 'steps', 'cfg', 'guidance']) for (const binding of [...(workflow.bindings[role] || []), ...(markers[role] || [])]) {
    protectedInputs.add(String(binding.node) + ':' + String(binding.input))
  }
  for (const { node, input } of sizeFields(workflow.bindings.size)) protectedInputs.add(node + ':' + input)
  for (const item of params.moduleWorkflowValues || []) if (protectedInputs.has(item.node + ':' + item.input)) throw new Error('模块节点参数与生成映射冲突：' + item.node + '.' + item.input + '；请使用正负提示词或生成参数设置')
  const finalPrompt = applyModuleWorkflowValues({ prompt }, params.moduleWorkflowValues).prompt
  return { prompt: finalPrompt, seed, positive, negative, negativePromptEnabled: config.negativePromptEnabled !== false, promptMode, size, hits, workflowId: workflow.id, loras: loraApplied, ...(prepared.promptAssembly ? { promptAssembly: prepared.promptAssembly } : {}) }
}
