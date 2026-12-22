import { readdir } from 'node:fs/promises'
import { limitConcurrency } from './concurrency.js'
import { comfyFieldKey, comfyPromptMarkers, comfyWorkflowFields, withComfyPromptMarkers } from './comfy-inputs.js'
import { workflowRevision } from './workflow-graph.js'
import { scanWorkflowLoras } from './comfy-lora.js'

// =====================================================================
// 工作流：导入（ComfyUI API JSON）与节点自动识别
// =====================================================================

/**
 * 从 ComfyUI 的 API 格式 JSON 里认出一张工作流的"可调参数"。
 * 正/负面靠"谁连到采样器的 positive / negative 输入"判断，这是唯一可靠的办法。
 */
export function detectWorkflow(nodes, nodeSchemas = {}) {
  const bind = { positive: [], negative: [], seed: [], batch: [], size: [], steps: [], cfg: [], model: [], loras: [], sampler: [] }
  const list = Object.entries(nodes ?? {}).map(([id, node]) => ({ id, node }))

  // 这个节点里「可以写提示词的那个输入」：值必须是字面量字符串（连线的值是数组，别碰）。
  // 各家的文本节点叫法不一样：CLIPTextEncode 的 text、String Literal 的 string、还有
  // Text (Multiline)、PrimitiveNode、CR Text 之类，所以先按常见输入名猜，再退而求其次。
  const textInputsOf = (node) => {
    const inp = node?.inputs ?? {}
    const type = String(node?.class_type ?? '')
    const title = String(node?._meta?.title ?? '')
    // Text composition nodes often contain a literal delimiter alongside links. Never
    // bind the delimiter; follow the second (content) branch to the editable prompt.
    if (/StringConcatenate/i.test(type)) return Object.hasOwn(inp, 'string_b') ? ['string_b'] : []
    // 只有节点类型或标题明确表示文本节点时才认它，避免把模型名、路径、模式等
    // 任意字符串输入误判成可编辑提示词。
    const recognizedType = /(?:text|prompt|primitive|stringliteral|multiline)/i.test(type)
    const recognizedTitle = /(?:text|prompt|提示词|正向|负面|反向)/i.test(title)
    const typed = nodeSchemas?.[type]?.inputs
    if (typed) return Object.keys(typed).filter(key => typed[key].type === 'STRING' &&
      (Array.isArray(inp[key]) || !typed[key].forceInput && typeof inp[key] === 'string'))
    if (!recognizedType && !recognizedTitle) return []
    const preferred = ['text', 'text_g', 'text_l', 'string', 'string_a', 'string_b', 'prompt', 'content', 'value', 'positive', 'negative']
    const found = preferred.filter(key => typeof inp[key] === 'string' || Array.isArray(inp[key]))
    if (found.length) return found
    // 自定义文本节点可能用其他字段名；仅允许文本类节点回退，并排除明显的非文本字段。
    for (const [key, value] of Object.entries(inp)) {
      if (typeof value !== 'string') continue
      if (/name|path|file|url|id|seed|sampler|scheduler|model|ckpt|vae|clip|lora|dtype|device|precision/i.test(key)) continue
      found.push(key)
      break
    }
    return found
  }

  // 顺着连线往回找「真正写字的那一格」。
  // 有些工作流的编码节点本身不写文本，文本来自上游节点，例如：
  //   KSampler → 正向编码（无额外质量词）→ 全局主体提示词（ComfyUI 核心多行文本）
  // 此时可直接写的目标是 Text (Multiline)，而不是中间那个 CLIPTextEncode。
  // 只认字面量字符串，最多回溯 8 跳，带环保护。
  const resolveTextTargets = (startId) => {
    const seen = new Set()
    const queue = [{ id: String(startId ?? ''), hop: 0 }]
    const targets = []
    while (queue.length) {
      const { id, hop } = queue.shift()
      if (!id || !nodes[id] || seen.has(id) || hop > 8) continue
      seen.add(id)
      // A zeroed conditioning node explicitly means no negative prompt text.
      if (/ConditioningZeroOut/i.test(String(nodes[id]?.class_type ?? ''))) continue
      const inp = nodes[id].inputs ?? {}
      const keys = textInputsOf(nodes[id])
      for (const key of keys) {
        const value = inp[key]
        if (typeof value === 'string') {
          targets.push({ node: id, input: key })
        } else if (Array.isArray(value) && value.length >= 2) {
          const target = String(value[0])
          if (nodes[target]) queue.push({ id: target, hop: hop + 1 })
        }
      }
      if (!keys.length && hop < 8) {
        const typed = nodeSchemas?.[nodes[id]?.class_type]?.inputs || {}
        const passthrough = Object.keys(typed).filter(key => ['STRING', 'CONDITIONING'].includes(typed[key].type))
        for (const key of new Set(['conditioning', 'positive', 'negative', ...passthrough])) {
          const value = inp[key]
          if (Array.isArray(value) && value.length >= 2 && nodes[String(value[0])]) queue.push({ id: String(value[0]), hop: hop + 1 })
        }
      }
    }
    return targets
  }

  // 采样器（各种 KSampler 变体）
  const samplerLinked = { positive: false, negative: false }
  const samplers = list.filter(x => /^KSampler/i.test(String(x.node?.class_type ?? '')) || ['positive', 'negative'].some(key => Array.isArray(x.node?.inputs?.[key])))
  for (const { id, node } of samplers) {
    const inp = node.inputs ?? {}
    // 正/负面：采样器的 positive / negative 指到的节点；若那个节点只是中转（它的文本来自
    // 上游的 Text (Multiline) 之类），就继续往回找，写进真正能接受文本的那一格。
    for (const [role, key] of [['positive', 'positive'], ['negative', 'negative']]) {
      const link = inp[key]
      const srcId = Array.isArray(link) ? String(link[0]) : (typeof link === 'string' ? link : '')
      if (srcId && nodes[srcId]) samplerLinked[role] = true
      const targets = srcId && nodes[srcId] ? resolveTextTargets(srcId) : []
      bind[role].push(...targets)
    }
    if (typeof inp.noise_seed === 'number') bind.seed.push({ node: id, input: 'noise_seed' })
    if (typeof inp.seed === 'number') bind.seed.push({ node: id, input: 'seed' })
    if (typeof inp.steps === 'number') bind.steps.push({ node: id, input: 'steps' })
    if (typeof inp.cfg === 'number') bind.cfg.push({ node: id, input: 'cfg' })
    if ('sampler_name' in inp || 'scheduler' in inp) bind.sampler.push({ node: id })
  }

  // 正/负面兜底：完全没有连线可循时，把整张图里的「文字格」找出来再分角色。
  // 先按节点标题判（"正向/正面/positive" vs "负面/反向/negative"），剩下的按
  // CLIPTextEncode 优先、再按出现顺序取前两个。这样 Text (Multiline)、String Literal
  // 这类非 CLIPTextEncode 的文本节点也能被认出来（见 issue：提示词位置无法选择）。
  if (!bind.positive.length || !bind.negative.length) {
    const taken = new Set([...bind.positive, ...bind.negative].map(x => String(x.node)))
    const slots = []
    for (const { id, node } of list) {
      if (taken.has(String(id))) continue
      const inputs = textInputsOf(node).filter(key => typeof node.inputs?.[key] === 'string')
      if (!inputs.length) continue
      const title = String(node?._meta?.title ?? '')
      const type = String(node?.class_type ?? '')
      const schema = nodeSchemas?.[type]
      if (schema && !schema.outputs?.some(output => ['STRING', 'CONDITIONING'].includes(output))
        && !/负面|反向|negative|正向|正面|positive/i.test(title)) continue
      for (const input of inputs) slots.push({
        id, input, type, rank: /CLIPTextEncode|TextEncode/i.test(type) ? 0 : 1,
        role: /负面|反向|negative/i.test(title) ? 'negative' : (/正向|正面|positive/i.test(title) ? 'positive' : ''),
      })
    }
    const titledNode = { positive: '', negative: '' }
    const needRole = {
      positive: !bind.positive.length && !samplerLinked.positive,
      negative: !bind.negative.length && !samplerLinked.negative,
    }
    for (const slot of slots) {
      const role = slot.role
      if (!role || !needRole[role]) continue
      if (!titledNode[role]) titledNode[role] = String(slot.id)
      if (titledNode[role] === String(slot.id)) bind[role].push({ node: slot.id, input: slot.input })
    }
    const groups = new Map()
    for (const slot of slots) {
      if (bind.positive.some(b => String(b.node) === String(slot.id)) || bind.negative.some(b => String(b.node) === String(slot.id))) continue
      const key = String(slot.id)
      if (!groups.has(key)) groups.set(key, { id: slot.id, rank: slot.rank, slots: [] })
      groups.get(key).slots.push(slot)
    }
    const rest = [...groups.values()].sort((a, b) => a.rank - b.rank)
    if (needRole.positive && !bind.positive.length && rest.length) bind.positive.push(...rest.shift().slots.map(({ id, input }) => ({ node: id, input })))
    if (needRole.negative && !bind.negative.length && rest.length) bind.negative.push(...rest[0].slots.map(({ id, input }) => ({ node: id, input })))
  }

  // 尺寸：EmptyLatentImage / 任何带 width+height 的节点
  const sizeNode = list.find(x => typeof x.node?.inputs?.width === 'number' && typeof x.node?.inputs?.height === 'number')
  if (sizeNode) bind.size.push({ node: sizeNode.id, input: 'width' })

  // batch
  const batchNode = list.find(x => 'batch_size' in (x.node?.inputs ?? {}))
  if (batchNode) bind.batch.push({ node: batchNode.id, input: 'batch_size' })

  // 底模
  for (const { id, node } of list) {
    const t = String(node?.class_type ?? '')
    const inp = node?.inputs ?? {}
    if (/CheckpointLoaderSimple|CheckpointLoader/i.test(t) && typeof inp.ckpt_name === 'string') bind.model.push({ node: id, input: 'ckpt_name' })
    else if (/UNETLoader/i.test(t) && typeof inp.unet_name === 'string') bind.model.push({ node: id, input: 'unet_name' })
    else if (/AnimaBoosterLoader/i.test(t) && typeof inp.model_name === 'string') bind.model.push({ node: id, input: 'model_name' })
  }

  bind.loras = scanWorkflowLoras(nodes)

  // 一张图里常有两个采样器（主采样 + 高清修复二次采样），它们各报一遍正负面，
  // 同一个目标就会被登记两次；去重，免得界面上出现两行一模一样的绑定。
  for (const key of Object.keys(bind)) {
    const seen = new Set()
    bind[key] = bind[key].filter((item) => {
      const sig = String(item?.node ?? '') + '|' + String(item?.input ?? '')
      if (seen.has(sig)) return false
      seen.add(sig)
      return true
    })
  }

  // 输出节点：SaveImage / PreviewImage 优先
  const out = list.find(x => /SaveImage|PreviewImage/i.test(String(x.node?.class_type ?? '')) || nodeSchemas?.[x.node?.class_type]?.outputNode && Object.values(nodeSchemas[x.node.class_type].inputs || {}).some(input => input.type === 'IMAGE'))
  return { bindings: bind, outputNode: out ? out.id : '' }
}

/** 把外部 JSON 规范成插件的工作流格式。接受 ComfyUI API JSON、已带 bindings 的、或裸节点表。 */
export function normalizeWorkflow(raw, fallbackName) {
  if (!raw || typeof raw !== 'object') return null
  // 已经是插件的格式
  if (raw.bindings && raw.prompt) {
    return {
      format: 'dsh-tavern-image-v1',
      name: String(raw.name ?? fallbackName ?? '导入的工作流'),
      prompt: raw.prompt,
      ...(Array.isArray(raw.manualBindings) ? { manualBindings: raw.manualBindings } : {}),
      outputNode: String(raw.outputNode ?? ''),
      nodeSchemas: raw.nodeSchemas,
      ...(typeof raw.dynamicImages === 'boolean' ? { dynamicImages: raw.dynamicImages } : {}),
      ...(raw.graphPositions ? { graphPositions: raw.graphPositions } : {}),
      bindings: { ...raw.bindings, loras: scanWorkflowLoras(raw.prompt, raw.bindings.loras) },
      digest: String(raw.digest ?? ''),
    }
  }
  // ComfyUI API JSON：{ "3": {...}, "4": {...} } 或 { prompt: {...} }
  const nodes = raw.prompt && typeof raw.prompt === 'object' ? raw.prompt : (raw.workflow && typeof raw.workflow === 'object' ? raw.workflow : raw)
  const realNodes = {}
  for (const [id, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object') continue
    if (typeof node.class_type !== 'string') continue
    realNodes[id] = node
  }
  if (!Object.keys(realNodes).length) return null
  const { bindings, outputNode } = detectWorkflow(realNodes, raw.nodeSchemas)
  return {
    format: 'dsh-tavern-image-v1',
    name: String(raw.name ?? fallbackName ?? '导入的工作流'),
    prompt: realNodes,
    nodeSchemas: raw.nodeSchemas,
    outputNode,
    bindings,
    digest: '',
  }
}

// Older workflows bind both dimensions by node. Custom nodes may expose each axis separately.
export function sizeFields(bindings) {
  if (!Array.isArray(bindings)) return []
  return bindings.flatMap(item => item.axis ? [item] : ['width', 'height'].map(axis => ({ node: String(item.node), input: axis, axis })))
}

const mappingRoles = ['positive', 'negative', 'seed', 'steps', 'cfg', 'guidance', 'model', 'width', 'height']

// The editor and compiler must see the same defaults for older files with partial bindings.
export function completeWorkflowBindings(raw, detected = detectWorkflow(raw.prompt, raw.nodeSchemas).bindings) {
  const bindings = { ...raw.bindings }
  const reserved = new Set()
  for (const role of raw.manualBindings || []) {
    const items = role === 'size' ? sizeFields(bindings.size) : bindings[role]
    if (Array.isArray(items)) for (const item of items) reserved.add(comfyFieldKey(item))
  }
  for (const [role, items] of Object.entries(detected)) {
    if (bindings[role]?.length || raw.manualBindings?.includes(role)) continue
    bindings[role] = items.filter(item => !reserved.has(comfyFieldKey(item)))
  }
  return bindings
}

export function workflowMapping(raw, fields) {
  const bindings = { ...raw.bindings }
  const targets = sizeFields(bindings.size)
  const markers = comfyPromptMarkers(raw.prompt)
  for (const role of ['positive', 'negative']) if (markers[role].length) bindings[role] = markers[role]
  const options = []
  for (const field of fields) {
    if (!field.editable || field.image) continue
    const value = raw.prompt[field.node].inputs[field.input]
    if (!['string', 'number'].includes(typeof value)) continue
    options.push({ node: field.node, input: field.input, title: field.title, classType: field.classType,
      numeric: typeof value === 'number', preview: String(value).slice(0, 56).replace(/\s+/g, ' ') })
  }
  const outputs = Object.entries(raw.prompt)
    .filter(([id, node]) => id === raw.outputNode || raw.nodeSchemas?.[node.class_type]?.outputNode !== false
      || /SaveImage|PreviewImage/i.test(node.class_type))
    .map(([id, node]) => ({ id, label: node._meta?.title || node.class_type }))
  return { options, outputs, markers, hasImageInput: fields.some(field => field.image),
    bindings: { ...bindings, ...Object.fromEntries(['width', 'height'].map(axis =>
      [axis, targets.filter(item => item.axis === axis).map(({ node, input }) => ({ node, input }))])) } }
}

export function applyWorkflowMapping(raw, patch) {
  const mapping = workflowMapping(raw, comfyWorkflowFields(raw))
  const options = new Map(mapping.options.map(field => [comfyFieldKey(field), field]))
  const manual = new Set(raw.manualBindings || [])
  const assigned = new Map()
  for (const role of mappingRoles) {
    const changed = Object.hasOwn(patch, role)
    const items = changed ? patch[role] : mapping.bindings[role] || []
    if (!Array.isArray(items)) throw new Error('映射必须为字段列表')
    if (changed && mapping.markers[role]?.length) throw new Error('请先在节点图中移除对应的提示词占位符')
    const selected = []
    for (const item of items) {
      const key = comfyFieldKey(item)
      const field = options.get(key)
      const previous = assigned.get(key)
      if (previous && (changed || Object.hasOwn(patch, previous))) throw new Error('字段重复映射：' + item.node + '.' + item.input)
      assigned.set(key, role)
      if (!changed) continue
      const numeric = !['positive', 'negative', 'model'].includes(role)
      if (!field || field.numeric !== numeric) throw new Error('请选择类型匹配的上游字段，不能覆盖节点连线')
      selected.push({ node: field.node, input: field.input })
    }
    if (!changed) continue
    mapping.bindings[role] = selected
    if (role === 'width' || role === 'height') continue
    raw.bindings[role] = selected
    manual.add(role)
  }
  if (patch.width || patch.height) {
    raw.bindings.size = ['width', 'height'].flatMap(axis => mapping.bindings[axis].map(item => ({ ...item, axis })))
    manual.add('size')
  }
  if (patch.outputNode !== undefined) {
    if (!mapping.outputs.some(item => item.id === patch.outputNode)) throw new Error('请选择存在的图片输出节点')
    raw.outputNode = String(patch.outputNode)
  }
  if (!mapping.bindings.positive?.length && !mapping.hasImageInput) throw new Error('请映射正面提示词或使用带图片输入的工作流')
  raw.manualBindings = [...manual]
}

function workflowSummary(raw) {
  const nodes = Object.values(raw?.prompt ?? {})
  const pick = (types, keys) => {
    for (const node of nodes) {
      if (!types.includes(node.class_type)) continue
      for (const key of keys) if (typeof node.inputs?.[key] === 'string') return node.inputs[key]
    }
    return ''
  }
  const dimensions = {}
  for (const { node, input, axis } of sizeFields(raw.bindings.size)) dimensions[axis] ??= raw.prompt[node]?.inputs?.[input]
  const peek = arr => {
    const it = Array.isArray(arr) ? arr[0] : null
    return it ? String(raw?.prompt?.[it.node]?.inputs?.[it.input || 'text'] ?? '').replace(/\s+/g, ' ').slice(0, 60) : ''
  }
  return {
    positivePeek: peek(raw?.bindings?.positive), negativePeek: peek(raw?.bindings?.negative),
    model: peek(raw.bindings.model) || pick(['UNETLoader', 'CheckpointLoaderSimple', 'AnimaBoosterLoader'], ['unet_name', 'ckpt_name', 'model_name']),
    clip: pick(['CLIPLoader', 'DualCLIPLoader'], ['clip_name', 'clip_name1']),
    loras: nodes.filter(node => node.class_type === 'LoraLoader').map(node => node.inputs?.lora_name).filter(Boolean),
    base: dimensions.width && dimensions.height ? `${dimensions.width}x${dimensions.height}` : '',
    nodeCount: nodes.length,
  }
}

/** 挑工作流：先看锁定 / 默认，再按外部传来的 model 匹配 id / label / match。 */
export function pickWorkflow(workflows, config, model) {
  const key = String(model ?? '').trim()
  if (!config.lockWorkflow && key) {
    for (const wf of workflows) {
      if (wf.id === key || wf.label === key || (wf.match ?? []).includes(key)) return wf
    }
  }
  return workflows.find(wf => wf.id === config.defaultWorkflow)
    ?? workflows.find(wf => !wf.error)
    ?? workflows[0]
    ?? null
}

/** 扫描 workflows/ 目录，把配置里没有的文件补成条目（配置里的既有条目优先）。 */
export async function scanWorkflows(directory, config) {
  const configured = Array.isArray(config.workflows) ? config.workflows : []
  const byFile = new Map()
  for (const item of configured) if (item?.file) byFile.set(String(item.file).replace(/\\/g, '/'), item)
  const files = await readdir(directory).catch(() => [])
  const merged = []
  for (const file of files.filter(item => item.toLowerCase().endsWith('.json')).sort()) {
    const rel = `workflows/${file}`
    const existing = byFile.get(rel) ?? byFile.get(file)
    merged.push(existing
      ? { ...existing, file: rel }
      : { id: file.replace(/\.json$/i, ''), label: file.replace(/\.json$/i, ''), file: rel, match: [], sizes: null })
  }
  const seen = new Set(merged.map(entry => entry.file))
  for (const item of configured) {
    if (!item?.file) continue
    const rel = String(item.file).replace(/\\/g, '/')
    if (seen.has(rel)) continue
    seen.add(rel)
    merged.push({ ...item, file: rel, missing: true })
  }
  return merged
}

async function loadWorkflow(entry, readWorkflow) {
  const metadata = {
    id: String(entry.id), label: entry.label || entry.id, file: String(entry.file),
    match: Array.isArray(entry.match) ? entry.match : [], sizes: entry.sizes ?? null, enabled: entry.enabled !== false,
  }
  try {
    let raw = await readWorkflow(metadata.file)
    if (!raw) throw new Error('文件不存在')
    if (!['dsh-tavern-image-v1', 'dsh-tavern-comfy-v1'].includes(raw.format)) throw new Error('不是 dsh-tavern-image-v1 格式')
    if (!raw.prompt || !raw.outputNode || !raw.prompt[raw.outputNode]) throw new Error('缺少 prompt 或 outputNode')
    // 补全 bindings：老格式的工作流只绑了正负面，尺寸/步数/CFG/底模/LoRA 都要能读能改。
    // 用自动识别补齐缺的那几类，已有的不动（尊重手工设置）。
    try {
      raw.bindings = completeWorkflowBindings(raw)
    } catch { /* 补不了就算了，用原来的 */ }
    raw = withComfyPromptMarkers(raw)
    if (!(raw.bindings?.positive ?? []).length && !comfyWorkflowFields(raw).some(field => field.image)) throw new Error('没有提示词映射或图片输入，无法生成图片')
    return {
      ...metadata, prompt: raw.prompt, manualBindings: raw.manualBindings, nodeSchemas: raw.nodeSchemas, dynamicImages: raw.dynamicImages,
      bindings: raw.bindings ?? {}, outputNode: raw.outputNode, digest: raw.digest ?? '',
      summary: workflowSummary(raw), revision: workflowRevision(raw), error: null,
    }
  } catch (error) {
    return { ...metadata, error: error?.message ?? String(error) }
  }
}

// Keep the configured order (including failed files) so the default stays deterministic.
export function loadWorkflows(entries, readWorkflow) {
  const read = limitConcurrency(8)
  return Promise.all(entries.map(entry => read(() => loadWorkflow(entry, readWorkflow))))
}
