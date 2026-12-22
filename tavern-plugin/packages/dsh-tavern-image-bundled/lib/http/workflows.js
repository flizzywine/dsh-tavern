import { loraBindingKey, loraOrderPairs, scanWorkflowLoras } from '../comfy-lora.js'
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { patchWorkflowGraph, workflowRevision } from '../workflow-graph.js'
import {
  compactComfySchema, comfyWorkflowFields, comfyPromptMarkers, withComfyPromptMarkers,
  validateComfyTextBindings,
} from '../comfy-inputs.js'
import { validateComfyImageBindings } from '../comfy-reference-images.js'
import { deleteWorkflow } from '../workflow-delete.js'
import { splitTags } from '../prompt-text.js'
import { completeWorkflowBindings, applyWorkflowMapping, workflowMapping, detectWorkflow, normalizeWorkflow, scanWorkflows } from '../comfy-workflows.js'
import { boundSizeInputs, compileJob } from '../job-compiler.js'
import { errText } from '../diagnostics.js'

export function createWorkflowRoutes({
  files, config, defaultUrl, logger, getWorkflows, getDefinitions, loadAllWorkflows, usable,
  withWorkflowWrite, comfyHeaders, saveConfig, startJob, getJob, consoleJob, consoleState, sendJson,
}) {
  const { root: ROOT, workflows: WORKFLOW_DIR, readJson, writeJsonAtomic, writeJsonSafe } = files
  const comfySchemas = new Map()
  async function discoverComfyNodes(workflow) {
    const base = String(config.comfyUrl || defaultUrl).replace(/\/+$/, '')
    const types = [...new Set(Object.values(workflow.prompt).map(node => node.class_type).filter(type => typeof type === 'string'))]
    const schemas = Object.create(null)
    const unavailable = []
    const signal = AbortSignal.timeout(6000)
    let cursor = 0
    await Promise.all(Array.from({ length: Math.min(6, types.length) }, async () => {
      while (cursor < types.length) {
        const type = types[cursor++]
        const key = JSON.stringify([base, type])
        const cached = comfySchemas.get(key)
        if (cached && Date.now() - cached.at < 300000) { schemas[type] = cached.schema; continue }
        if (signal.aborted) { unavailable.push(type); continue }
        try {
          const response = await fetch(base + '/object_info/' + encodeURIComponent(type), { headers: comfyHeaders(config), signal })
          if (!response.ok) throw new Error('ComfyUI 未返回节点定义')
          const result = await response.json()
          const schema = compactComfySchema(result?.[type])
          if (!schema) throw new Error('ComfyUI 节点定义缺失')
          schemas[type] = schema
          comfySchemas.set(key, { at: Date.now(), schema })
          while (comfySchemas.size > 256) comfySchemas.delete(comfySchemas.keys().next().value)
        } catch { unavailable.push(type) }
      }
    }))
    return { schemas, unavailable }
  }

  async function graph(body) {
    const file = String(body?.file ?? '').replace(/^workflows[\\/]/, '')
    if (!file || /[\\/]/.test(file) || !/\.json$/i.test(file) || file.includes('..')) throw new Error('工作流文件名不正确')
    const path = join(WORKFLOW_DIR, file)
    return withWorkflowWrite(path, async () => {
      let raw = await readJson(path, null)
      if (!raw?.prompt) throw new Error('找不到可编辑的 API 工作流')
      if (body.patch !== undefined) {
        raw = patchWorkflowGraph(raw, body.patch, body.revision)
        await writeJsonSafe(path, raw, join(ROOT, 'backups'))
        config.workflows = await scanWorkflows(WORKFLOW_DIR, config)
        await loadAllWorkflows()
      }
      return { ok: true, workflow: raw, revision: workflowRevision(raw), fields: comfyWorkflowFields(raw) }
    })
  }

  return {
    graph,
    async 'comfy-test'({ body, response }) {
      const base = String(body?.url || config.comfyUrl || defaultUrl).replace(/\/+$/, '')
      const started = Date.now()
      try {
        const headers = comfyHeaders({ comfyAuthMode: body?.authMode ?? config.comfyAuthMode, comfyAuthToken: body?.authToken ?? config.comfyAuthToken, comfyAuthUser: body?.authUser ?? config.comfyAuthUser, comfyAuthPass: body?.authPass ?? config.comfyAuthPass })
        let info = null, status = 0
        try {
          const res = await fetch(base + '/system_stats', { headers, signal: AbortSignal.timeout(8000) })
          status = res.status
          if (res.ok) info = await res.json()
        } catch (error) { return sendJson(response, 200, { ok: false, url: base, ms: Date.now() - started, error: '连不上：' + errText(error).slice(0, 120) }) }
        const okRes = Boolean(info)
        return sendJson(response, 200, {
          ok: okRes, url: base, ms: Date.now() - started, version: String(info?.system?.comfyui_version ?? info?.system?.comfy_version ?? ''),
          device: String(info?.devices?.[0]?.name ?? ''), vram: info?.devices?.[0]?.vram_total ? Math.round(info.devices[0].vram_total / 1024 / 1024 / 1024) + 'GB' : '',
          status, error: okRes ? '' : (status === 401 || status === 403 ? '鉴权失败（HTTP ' + status + '）—— 检查服务鉴权设置' : '连不上（ComfyUI 没开，或地址不对）HTTP ' + status),
        })
      } catch (error) { return sendJson(response, 200, { ok: false, url: base, ms: Date.now() - started, error: errText(error) }) }
    },

    'workflow-values': ({ body, ok, fail, runJson }) => runJson(async () => {
      const file = String(body?.file ?? '').replace(/^.*[\\\\/]/, '')
      if (!file) return fail(400, '缺少文件名')
      const path = join(ROOT, 'workflows', file)
      await withWorkflowWrite(path, async () => {
        const raw = await readJson(path, null)
        if (!raw) return fail(404, '找不到这张工作流')
        if (body.revision && body.revision !== workflowRevision(raw)) throw new Error('工作流已变化，请重新打开后再编辑')
        const prompt = raw.prompt ?? {}
        const b = withComfyPromptMarkers({ ...raw, bindings: completeWorkflowBindings(raw) }).bindings
        const readValue = (key, fallbackInput) => { const it = (b[key] ?? [])[0]; return it ? prompt[it.node]?.inputs?.[it.input || fallbackInput] : undefined }
        const sizeInputs = boundSizeInputs(prompt, b.size)
        const dimensions = {}
        for (const { node, input, axis } of sizeInputs) dimensions[axis] ??= prompt[node].inputs[input]
        const values = {
          positive: String(readValue('positive', 'text') ?? ''), negative: String(readValue('negative', 'text') ?? ''),
          width: dimensions.width, height: dimensions.height,
          steps: readValue('steps', 'steps'), cfg: readValue('cfg', 'cfg') ?? readValue('guidance', 'guidance'),
          model: String(readValue('model', 'ckpt_name') ?? ''),
        }
        if (body?.values && typeof body.values === 'object') {
          const v = body.values, done = [], markers = comfyPromptMarkers(prompt)
          const setIn = (key, fallbackInput, value) => {
            let updated = false
            for (const item of b[key] || []) {
              const inputs = prompt[item.node]?.inputs
              const input = item.input || fallbackInput
              if (!Object.hasOwn(inputs || {}, input) || typeof inputs[input] !== typeof value) continue
              inputs[input] = value
              updated = true
            }
            return updated
          }
          if (!markers.positive.length && typeof v.positive === 'string' && setIn('positive', 'text', v.positive)) done.push('正面')
          if (!markers.negative.length && typeof v.negative === 'string' && setIn('negative', 'text', v.negative)) done.push('负面')
          const width = Math.round(Number(v.width)), height = Math.round(Number(v.height))
          const validWidth = Number.isFinite(width) && width > 0, validHeight = Number.isFinite(height) && height > 0
          if (sizeInputs.some(({ axis }) => axis === 'width' ? validWidth : validHeight)) {
            for (const { node, input, axis } of sizeInputs) {
              if (axis === 'width' && validWidth) prompt[node].inputs[input] = width
              if (axis === 'height' && validHeight) prompt[node].inputs[input] = height
            }
            done.push('尺寸')
          }
          if (Number.isFinite(Number(v.steps)) && setIn('steps', 'steps', Math.round(Number(v.steps)))) done.push('步数')
          if (Number.isFinite(Number(v.cfg))) {
            const cfg = setIn('cfg', 'cfg', Number(v.cfg))
            const guidance = setIn('guidance', 'guidance', Number(v.cfg))
            if (cfg || guidance) done.push('CFG')
          }
          if (typeof v.model === 'string' && v.model.trim() && setIn('model', 'ckpt_name', v.model)) done.push('底模')
          if (!done.length) return ok({ changed: done, values, revision: workflowRevision(raw) })
          await writeJsonSafe(path, raw, join(ROOT, 'backups'))
          logger.info?.('dsh-tavern-image: 改了工作流《' + (raw.name ?? file) + '》的 ' + done.join('、'))
          config.workflows = await scanWorkflows(WORKFLOW_DIR, config)
          await loadAllWorkflows()
          return ok({ changed: done, values, revision: workflowRevision(raw), mapping: workflowMapping({ ...raw, bindings: b }, comfyWorkflowFields(raw)) })
        }
        ok({ values })
      })
    }),

    'workflow-test': ({ body, ok, fail, runJson }) => runJson(async () => {
      const file = String(body?.file ?? ''), id = String(body?.id ?? '')
      const wf = getWorkflows().find(w => (file && String(w.file).endsWith(file)) || (id && String(w.id) === id))
      if (!wf) return fail(404, '找不到这张工作流')
      if (wf.error) return fail(400, '这张工作流不可用：' + wf.error)
      if (config.comfyMode === 'simple') { config.comfyMode = 'workflow'; config.defaultWorkflow = wf.id; await saveConfig(config) }
      const prompt = String(body?.prompt ?? '').trim() || '1girl, solo, upper body, simple background, looking at viewer, best quality'
      const job = await startJob({ tag: prompt, rawTag: prompt, size: String(body?.size || '方图'), model: String(wf.id) }, { label: '试跑：' + (wf.label || wf.id), forceWorkflow: wf })
      logger.info?.('dsh-tavern-image: 试跑《' + (wf.label || wf.id) + '》→ ' + job.id.slice(0, 8))
      ok({ jobId: job.id, job: consoleJob(getJob(job.id)), workflow: String(wf.label || wf.id) })
    }),

    'workflow-import': ({ body, ok, fail, runJson }) => runJson(async () => {
      let src = body?.workflow
      if (typeof src === 'string') { try { src = JSON.parse(src) } catch { return fail(400, '不是合法的 JSON') } }
      const name = String(body?.name ?? '').trim().slice(0, 80)
      const fallbackName = String(body?.filename ?? '').replace(/\.json$/i, '').trim().slice(0, 80)
      const norm = normalizeWorkflow(src, fallbackName || undefined)
      if (!norm) return fail(400, '没找到 ComfyUI 节点（需要 API 格式的 JSON）')
      norm.name = name || norm.name.trim().slice(0, 80) || '导入的工作流'
      if (Object.values(norm.prompt).some(node => !norm.nodeSchemas?.[node.class_type])) {
        const { schemas } = await discoverComfyNodes(norm)
        norm.nodeSchemas = { ...norm.nodeSchemas, ...schemas }
        if (!src.bindings) {
          const detected = detectWorkflow(norm.prompt, norm.nodeSchemas)
          norm.bindings = detected.bindings; norm.outputNode = detected.outputNode || norm.outputNode
        }
      }
      const outputs = Object.entries(norm.prompt).filter(([, node]) => /SaveImage|PreviewImage/i.test(String(node.class_type))
        || norm.nodeSchemas?.[node.class_type]?.outputNode && Object.values(norm.nodeSchemas[node.class_type].inputs || {}).some(input => input.type === 'IMAGE'))
        .map(([id, node]) => ({ id, label: node._meta?.title || node.class_type }))
      if (norm.outputNode && norm.prompt[norm.outputNode] && !outputs.some(item => item.id === norm.outputNode)) {
        outputs.push({ id: norm.outputNode, label: norm.prompt[norm.outputNode].class_type })
      }
      if (src.bindings) norm.bindings = completeWorkflowBindings(norm)
      if (body.preview === true) {
        const mapping = workflowMapping(norm, comfyWorkflowFields(norm))
        return ok({ name: norm.name, nodes: Object.keys(norm.prompt).length, bindings: mapping.bindings,
          outputs, outputNode: norm.outputNode, mapping, hasImageInput: mapping.hasImageInput })
      }
      if (body.mapping) applyWorkflowMapping(norm, body.mapping)
      if (body.outputNode !== undefined && body.outputNode !== norm.outputNode) {
        if (!outputs.some(item => item.id === String(body.outputNode))) throw new Error('请选择可用的图片输出节点')
        norm.outputNode = String(body.outputNode)
      }
      const file = await withWorkflowWrite(WORKFLOW_DIR, async () => {
        const files = new Set([...(await readdir(WORKFLOW_DIR)), ...config.workflows.map(item => String(item.file ?? '').split(/[\\/]/).at(-1))].map(item => item.toLowerCase()))
        const ids = new Set(config.workflows.map(item => String(item.id).toLowerCase()))
        const labels = new Set(config.workflows.map(item => String(item.label || item.id).toLowerCase()))
        const stem = norm.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 60).replace(/\.{2,}|\.$/g, '_')
        let id, file, label
        for (let number = 1; ; number++) {
          const suffix = number === 1 ? '' : ' (' + number + ')'
          id = stem + suffix + '.tavern-comfy-v1'; file = id + '.json'; label = norm.name + suffix
          if (!files.has(file.toLowerCase()) && !ids.has(id.toLowerCase()) && !labels.has(label.toLowerCase())) break
        }
        norm.name = label
        await writeJsonAtomic(join(WORKFLOW_DIR, file), norm)
        const relative = 'workflows/' + file
        config.workflows = await scanWorkflows(WORKFLOW_DIR, { ...config, workflows: [...config.workflows, { id, label, file: relative }] })
        await loadAllWorkflows()
        const workflows = getWorkflows()
        const imported = workflows.find(item => item.file === relative && !item.error)
        if (imported && !workflows.some(item => item.id === config.defaultWorkflow && !item.error && item.enabled)) config.defaultWorkflow = imported.id
        config.comfyMode = 'workflow'
        await saveConfig(config)
        return file
      })
      logger.info?.('dsh-tavern-image: 已导入工作流《' + norm.name + '》节点 ' + Object.keys(norm.prompt).length + ' 个')
      const marked = withComfyPromptMarkers(norm).bindings
      ok({ name: norm.name, file, nodes: Object.keys(norm.prompt).length,
        bindings: Object.fromEntries(['positive', 'negative', 'seed', 'size', 'steps', 'cfg', 'model', 'loras'].map(k => [k, (k === 'positive' || k === 'negative' ? marked : norm.bindings)[k]?.length ?? 0])) })
    }),

    'workflow-series': ({ body, ok, fail, runJson }) => runJson(async () => {
      const workflow = usable().find(item => item.id === body?.workflowId)
      if (!workflow) throw new Error('所选工作流不可用')
      const tag = String(body?.tag ?? '').trim().slice(0, 8000), seed = Number(body?.seed), requestId = String(body?.requestId ?? ''), weights = body?.weights
      if (!tag || !/^[a-f0-9]{32}$/.test(requestId) || !Number.isSafeInteger(seed) || seed < 0) throw new Error('请填写提示词及有效种子')
      if (!Array.isArray(weights) || !weights.length || weights.length > 8 || weights.some(w => !Array.isArray(w) || w.length !== 2 || w.some(v => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 10))) {
        throw new Error('输入 1–8 组 LoRA 权重，每个权重在 -10 到 10 之间')
      }
      const key = String(body?.lora ?? '')
      const binding = scanWorkflowLoras(workflow.prompt, workflow.bindings.loras).find(item => loraBindingKey(item) === key)
      if (!binding) throw new Error('所选 LoRA 槽位已不存在')
      if (!workflow.bindings.seed?.length) throw new Error('请先为这个工作流绑定种子输入')
      if (comfyWorkflowFields(workflow).some(field => field.image)) throw new Error('这组对照目前使用文生图，请选不依赖参考图的工作流')
      const cfg = { ...config, imageBackend: 'comfyui', comfyMode: 'workflow' }
      const seriesId = createHash('sha256').update(JSON.stringify([requestId, workflow.id, key, tag, seed, weights])).digest('hex')
      const planned = weights.map(([strengthModel, strengthClip], index) => ({ tag, seed, generationMode: 'text', key: 'lora-series:' + seriesId + ':' + index, loraOverride: { node: binding.node, slot: binding.slot, strengthModel, strengthClip } }))
      const definitions = getDefinitions()
      for (const params of planned) compileJob({ workflow, params, config: cfg, definitions })
      const result = []
      for (const [index, params] of planned.entries()) {
        try {
          const job = await startJob(params, { forceWorkflow: workflow, jobConfig: cfg, label: 'LoRA 对照 ' + (index + 1) + ' · ' + weights[index].join('/') })
          result.push(job)
          if (['failed', 'uncertain', 'cancelled'].includes(job.state)) break
        } catch (error) { return ok({ jobs: result, error: errText(error) }) }
      }
      ok({ jobs: result })
    }),

    'workflow-bindings': ({ body, ok, fail, runJson }) => runJson(async () => {
      const file = String(body?.file ?? '')
      if (!file) return fail(400, '缺少文件名')
      const path = join(ROOT, 'workflows', file.replace(/^.*[\\/]/, ''))
      await withWorkflowWrite(path, async () => {
        const raw = await readJson(path, null)
        if (!raw?.prompt) return fail(404, '找不到这张工作流')
        if (body.revision && body.revision !== workflowRevision(raw)) throw new Error('工作流已变化，请重新打开后再编辑')
        let discovery
        if (body.refreshNodes === true) {
          const { schemas, unavailable } = await discoverComfyNodes(raw)
          discovery = { recognized: Object.keys(schemas).length, unavailable }
          if (discovery.recognized) {
            raw.nodeSchemas = { ...raw.nodeSchemas, ...schemas }
            const detected = detectWorkflow(raw.prompt, raw.nodeSchemas)
            raw.bindings = completeWorkflowBindings(raw, detected.bindings)
            if (!raw.outputNode) raw.outputNode = detected.outputNode
          }
        }
        if (body?.patch && typeof body.patch === 'object') {
          if (Array.isArray(body.patch.textFields)) {
            validateComfyTextBindings(raw, body.patch.textFields, '提示词位置')
            for (const field of body.patch.textFields) {
              if (typeof field.text !== 'string' || field.text.length > 100000) throw new Error('节点文字超过可保存长度')
              raw.prompt[field.node].inputs[field.input] = field.text
            }
          }
          const patchBindings = body.patch.bindings && typeof body.patch.bindings === 'object' ? body.patch.bindings : null
          if (patchBindings) {
            raw.bindings ??= {}
            for (const key of ['positive', 'negative', 'seed', 'batch', 'size', 'steps', 'cfg', 'guidance', 'model', 'referenceImages']) {
              if (!Array.isArray(patchBindings[key])) continue
              raw.bindings[key] = key === 'referenceImages' ? validateComfyImageBindings(raw, patchBindings[key])
                : ['positive', 'negative'].includes(key) ? validateComfyTextBindings(raw, patchBindings[key], key)
                : patchBindings[key].filter(x => x && x.node !== undefined).map(x => ({ node: String(x.node), input: String(x.input ?? 'text') }))
            }
          }
          raw.bindings ??= {}
          if (body.patch.mapping) {
            raw.bindings = completeWorkflowBindings(raw)
            applyWorkflowMapping(raw, body.patch.mapping)
          }
          raw.bindings.loras = scanWorkflowLoras(raw.prompt, raw.bindings.loras)
          const swaps = body.patch.loraSwaps ?? (body.patch.loraSwap ? [body.patch.loraSwap] : [])
          const pairs = loraOrderPairs(raw.prompt, raw.bindings.loras)
          if (!Array.isArray(swaps) || swaps.length > pairs.length) throw new Error('LoRA 排序范围无效')
          for (const swap of swaps) {
            const pair = Array.isArray(swap) && swap.length === 2 && pairs.find(([a, b]) => (a === swap[0] && b === swap[1]) || (b === swap[0] && a === swap[1]))
            if (!pair) throw new Error('只能交换同一 LoRA 堆或直接相连且兼容的节点')
            const [first, second] = pair.map(k => raw.bindings.loras.find(binding => loraBindingKey(binding) === k))
            for (const k of ['name', 'strengthModel', 'strengthClip', 'enabled']) [first[k], second[k]] = [second[k], first[k]]
          }
          if (Array.isArray(body.patch.loras)) {
            const map = new Map(body.patch.loras.map(x => [loraBindingKey(x), x]))
            for (const lora of raw.bindings?.loras ?? []) {
              const p = map.get(loraBindingKey(lora))
              if (!p) continue
              if (typeof p.enabled === 'boolean') lora.enabled = p.enabled
              if (typeof p.name === 'string') lora.name = p.name
              if (Number.isFinite(Number(p.strengthModel))) lora.strengthModel = Number(p.strengthModel)
              if (Number.isFinite(Number(p.strengthClip))) lora.strengthClip = Number(p.strengthClip)
            }
          }
        }
        if (body.patch || discovery?.recognized) {
          if (body.patch?.textFields && raw.bindings?.referenceImages?.length) validateComfyImageBindings(raw, raw.bindings.referenceImages)
          await writeJsonAtomic(path, raw)
          await loadAllWorkflows()
        }
        const workflow = withComfyPromptMarkers({ ...raw, bindings: completeWorkflowBindings(raw) })
        workflow.bindings.loras = scanWorkflowLoras(raw.prompt, raw.bindings?.loras)
        const fields = comfyWorkflowFields(raw)
        ok({ workflow, revision: workflowRevision(raw), fields, mapping: workflowMapping(workflow, fields), discovery, loraOrderPairs: loraOrderPairs(raw.prompt, workflow.bindings.loras) })
      })
    }),

    async 'loras-available'({ ok }) {
      try {
        const base = String(config.comfyUrl || defaultUrl).replace(/\/+$/, '')
        const r = await fetch(base + '/object_info/LoraLoader', { headers: comfyHeaders(config) }).then(x => x.json()).catch(() => null)
        const names = r?.LoraLoader?.input?.required?.lora_name?.[0] ?? []
        return ok({ loras: Array.isArray(names) ? names : [] })
      } catch (error) { return ok({ loras: [], error: errText(error) }) }
    },

    async 'workflow'({ body, ok, fail }) {
      const id = String(body?.id ?? '')
      const target = config.workflows.find(item => String(item.id) === id)
      if (!target) return fail(404, '没有这个工作流条目')
      if (body.label !== undefined) target.label = String(body.label)
      if (body.match !== undefined) target.match = Array.isArray(body.match) ? body.match.map(String) : splitTags(String(body.match))
      if (body.sizes !== undefined) target.sizes = body.sizes && typeof body.sizes === 'object' ? body.sizes : null
      if (body.enabled !== undefined) target.enabled = Boolean(body.enabled)
      if (body.remove === true) {
        const result = await deleteWorkflow({
          config, id, workflowsDir: WORKFLOW_DIR, saveConfig: () => saveConfig(config),
          reload: async () => {
            config.workflows = await scanWorkflows(WORKFLOW_DIR, config)
            await loadAllWorkflows()
            const workflows = getWorkflows()
            if (!workflows.some(wf => wf.id === config.defaultWorkflow && !wf.error && wf.enabled)) config.defaultWorkflow = workflows.find(wf => !wf.error && wf.enabled)?.id ?? ''
          },
        })
        return result.status !== 200 ? fail(result.status, result.error) : ok({ state: await consoleState() })
      }
      await saveConfig(config)
      await loadAllWorkflows()
      return ok({ state: await consoleState() })
    },
  }
}
