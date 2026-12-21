import test from 'node:test'
import assert from 'node:assert/strict'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { compactComfySchema } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/comfy-inputs.js'
import { applyDynamicLoras } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/comfy-dynamic.js'
import { patchWorkflowGraph, workflowRevision } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/workflow-graph.js'
import { generationMechanism } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/generation-mechanism.js'

const graph = {
  format: 'dsh-tavern-image-v1', name: '动态编辑', outputNode: '6', dynamicImages: true,
  nodeSchemas: {
    LoadImage: { inputs: { image: { type: 'COMBO', imageUpload: true } }, outputs: ['IMAGE', 'MASK'] },
    ImageScale: { inputs: { image: { type: 'IMAGE' }, width: { type: 'INT' } }, outputs: ['IMAGE'] },
    PrimitiveStringMultiline: { inputs: { value: { type: 'STRING' } }, outputs: ['STRING'] },
    Edit: compactComfySchema({ input: { required: { prompt: ['STRING'], images: ['COMFY_AUTOGROW_V3', { template: { input: { required: { image: ['IMAGE'] } }, names: ['image_1', 'image_2', 'image_3'] } }] } }, output: ['IMAGE'] }),
    SaveImage: { inputs: { images: { type: 'IMAGE' } }, outputs: [], outputNode: true },
  },
  prompt: {
    '1': { class_type: 'LoadImage', inputs: { image: 'old.png' } },
    '2': { class_type: 'ImageScale', inputs: { image: ['1', 0], width: 512 } },
    '3': { class_type: 'PrimitiveStringMultiline', inputs: { value: '%prompt' } },
    '4': { class_type: 'Edit', inputs: { prompt: ['3', 0], 'images.image_1': ['2', 0] } },
    '5': { class_type: 'RandomNoise', inputs: { noise_seed: 7 } },
    '6': { class_type: 'SaveImage', inputs: { images: ['4', 0] } },
  }, bindings: { positive: [{ node: '3', input: 'value' }], negative: [], referenceImages: [{ node: '1', input: 'image' }], seed: [{ node: '5', input: 'noise_seed' }], loras: [] },
}

function multipleImageGraph() {
  const result = structuredClone(graph)
  result.prompt['7'] = { class_type: 'LoadImage', inputs: { image: '' } }
  result.prompt['8'] = { class_type: 'ImageScale', inputs: { image: ['7', 0], width: 512 } }
  result.prompt['4'].inputs['images.image_2'] = ['8', 0]
  result.bindings.referenceImages.push({ node: '7', input: 'image' })
  return result
}

test('character LoRAs add lazy loaders without duplicating base or breaking MODEL/CLIP links', () => {
  const prompt = { root: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'model' } },
    sampler: { class_type: 'KSampler', inputs: { model: ['root', 0] } }, text: { class_type: 'CLIPTextEncode', inputs: { clip: ['root', 1] } },
    vae: { class_type: 'VAEDecode', inputs: { vae: ['root', 2] } } }
  const lora = { name: 'person.safetensors', strengthModel: 0.7, strengthClip: 0.6 }
  applyDynamicLoras(prompt, [lora, lora, { ...lora, name: 'coat.safetensors' }])
  assert.equal(Object.values(prompt).filter(node => node.class_type === 'LoraLoader').length, 2)
  const last = prompt.sampler.inputs.model[0]
  assert.equal(prompt[last].inputs.lora_name, 'coat.safetensors')
  assert.deepEqual(prompt.text.inputs.clip, [last, 1])
  assert.deepEqual(prompt.vae.inputs.vae, ['root', 2])
})

test('node editor rewires typed inputs; generation mechanisms preserve one seed for LoRA comparison', () => {
  const next = patchWorkflowGraph(graph, { connections: [{ node: '4', input: 'images.image_2', source: '2', output: 0 }] }, workflowRevision(graph))
  assert.deepEqual(next.prompt['4'].inputs['images.image_2'], ['2', 0])
  assert.throws(() => patchWorkflowGraph(graph, { connections: [{ node: '4', input: 'images.image_2', source: '3', output: 0 }] }, workflowRevision(graph)), /数据类型/)
  const workflow = { ...graph, id: 'test', prompt: { ...graph.prompt, lora: { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'a', strength_model: 1 } } } }
  const structure = { blocks: [{ kind: 'mechanism', title: '对照', mechanism: 'lora_sweep', workflowId: 'test', node: 'lora', weights: '0.4/0.2, 0.8/0.6', seed: 123 }] }
  const recipe = generationMechanism(structure, 'plugin', workflow, 9)
  assert.deepEqual(recipe.map(item => item.seed), [123, 123])
  assert.deepEqual(recipe.map(item => item.loraOverride.strengthModel), [0.4, 0.8])
})

test('image edit and status reject invalid request bodies with a JSON client error', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  for (const route of ['image-edit', 'image-edit-status']) {
    for (const body of [null, [], { prompt: 'x'.repeat(96 * 1024) }]) {
      const result = await runtime.request(route, body)
      assert.equal(result.status, 400, `${route}: ${result.body.error}`)
      assert.equal(result.body.ok, false)
      assert.ok(result.body.error)
    }
  }
})

test('image edit route accepts two uploaded sources, submits dynamic nodes and reuses its completed result', async t => {
  const fixture = await imagePluginFixture(t, { config: { promptSystem: 'workbench', jpegOutput: true, imageBackend: 'comfyui', comfyMode: 'workflow', comfyUrl: 'http://localhost:8188', defaultWorkflow: 'edit', promptDefault: null, activePromptPreset: 'stage-edit', promptPresets: [{ id: 'stage-edit', name: '舞台编辑', independent: true, structure: { format: 'natural', purpose: 'edit', targets: [{ kind: 'workflow', id: 'edit' }], blocks: [{ kind: 'scene', title: '编辑指令', text: '' }] } }], workflows: [{ id: 'edit', file: 'workflows/edit.json' }] }, files: { 'workflows/edit.json': graph } })
  const runtime = await fixture.start(), submissions = [], uploads = []
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path === '/upload/image') { uploads.push(init.body); return imageJson({ name: 'upload-' + uploads.length + '.png', type: 'input' }) }
    if (path === '/prompt') { submissions.push(JSON.parse(init.body)); return imageJson({ prompt_id: 'edit-' + submissions.length }) }
    if (path.startsWith('/history/')) { const id = path.split('/').pop(); return imageJson({ [id]: { outputs: { '6': { images: [{ filename: 'result.png', subfolder: '', type: 'output' }] } }, status: { completed: true, status_str: 'success' } } }) }
    if (path === '/view') return new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
    return imageJson({ queue_running: [], queue_pending: [] })
  }
  const uploaded = await runtime.request('reference-image', { data: IMAGE_PNG.toString('base64'), mediaType: 'image/png', name: 'source.png' })
  const source = uploaded.body.referenceImage
  const edit = await runtime.request('image-edit', { workflowId: 'edit', sourceImages: [source, source], prompt: '把 image<1> 的背景换成 <image2> 的背景', requestId: 'two-images' })
  assert.equal(edit.status, 200, JSON.stringify(edit.body))
  assert.equal(uploads.length, 2)
  const sent = submissions[0].prompt
  assert.match(sent['3'].inputs.value, /<image1>/)
  assert.ok(sent['4'].inputs['images.image_2'])
  const job = await runtime.terminal(edit.body.jobId)
  assert.equal(job.state, 'done', job.error)
  const again = await runtime.request('image-edit', { workflowId: 'edit', jobId: job.id, prompt: '让 <image1> 的背景变为舞台', requestId: 'edit-result' })
  assert.equal(again.status, 200, JSON.stringify(again.body))
  assert.equal(submissions.length, 2)
  assert.equal(submissions[1].prompt['4'].inputs['images.image_2'], undefined)
  const saved = (await fixture.read('jobs-store.json'))[again.body.jobId]
  assert.equal(saved.comfyId, 'edit-2')
})

test('stage uses the same ComfyUI image upload, dynamic graph and persistent job result', async t => {
  let provider
  const fixture = await imagePluginFixture(t, {
    tavern: { apiVersion: 5, attach() {}, promptSection() {}, onTurnSettled() {}, list: async () => [], imageProvider(value) { provider = value; return () => {} } },
    config: { promptSystem: 'workbench', jpegOutput: true, imageBackend: 'comfyui', comfyMode: 'workflow', comfyUrl: 'http://localhost:8188', defaultWorkflow: 'edit', promptDefault: null, activePromptPreset: 'stage-edit', promptPresets: [{ id: 'stage-edit', name: '舞台编辑', independent: true, structure: { format: 'natural', purpose: 'edit', targets: [{ kind: 'workflow', id: 'edit' }], blocks: [{ kind: 'scene', title: '编辑指令', text: '' }] } }], workflows: [{ id: 'edit', file: 'workflows/edit.json' }] }, files: { 'workflows/edit.json': graph },
  })
  const runtime = await fixture.start(), submitted = []
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path === '/upload/image') return imageJson({ name: 'stage-source.png', type: 'input' })
    if (path === '/prompt') { submitted.push(JSON.parse(init.body).prompt); return imageJson({ prompt_id: 'stage-edit' }) }
    if (path.startsWith('/history/')) return imageJson({ 'stage-edit': { outputs: { '6': { images: [{ filename: 'stage.png', type: 'output', subfolder: '' }] } }, status: { completed: true, status_str: 'success' } } })
    if (path === '/view') return new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
    return imageJson({ queue_running: [], queue_pending: [] })
  }
  await runtime.request('state')
  for (let index = 0; index < 100 && !provider; index++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(provider, fixture.logs.join('\n'))
  assert.equal(provider.status().maxReferences, 3)
  assert.ok(provider.models().some(item => item.id === 'template:stage-edit'))
  const result = await provider.generate({ prompt: '给 <image1> 增加舞台灯光', background: 'transparent', references: [{ data: IMAGE_PNG, mediaType: 'image/png' }], modelId: 'template:stage-edit' })
  assert.deepEqual(Buffer.from(result.data), IMAGE_PNG)
  assert.match(submitted[0]['3'].inputs.value, /舞台灯光/)
})

test('selecting an online editor sends the same reference to its chosen channel even with a different active template', async t => {
  const fixture = await imagePluginFixture(t, { config: {
    promptSystem: 'workbench', imageBackend: 'comfyui', activePromptPreset: 'local-editor',
    promptPresets: [{ id: 'local-editor', name: '本地模板', structure: { purpose: 'edit', format: 'natural',
      targets: [{ kind: 'workflow', id: 'missing' }], blocks: [{ kind: 'scene', title: '编辑指令', text: '' }] } }],
    imageChannels: [
      { id: 'image-edit-channel', provider: 'openai', name: '指定图生图渠道', baseUrl: 'https://editor.example/v1', model: 'gpt-image-1', authMode: 'none' },
      { id: 'another-editor', provider: 'openai', name: '不同重画渠道', baseUrl: 'https://redraw.example/v1', model: 'gpt-image-1', authMode: 'none' },
      { id: 'text-only', provider: 'zhipu', name: '只支持文生图', baseUrl: 'https://text.example/api/paas/v4', model: 'glm-image', authMode: 'none' },
    ],
  } })
  const runtime = await fixture.start(), sent = []
  globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), init })
    return imageJson({ data: [{ b64_json: IMAGE_PNG.toString('base64') }] })
  }
  const uploaded = await runtime.request('reference-image', { data: IMAGE_PNG.toString('base64'), mediaType: 'image/png', name: 'source.png' })
  const sourceImages = [uploaded.body.referenceImage]
  const rejected = await runtime.request('image-edit', { channelId: 'text-only', sourceImages, prompt: '更换背景' })
  assert.equal(rejected.status, 400)
  assert.match(rejected.body.error, /不支持图生图/)
  assert.equal(sent.length, 0)
  const edited = await runtime.request('image-edit', { channelId: 'image-edit-channel', sourceImages, prompt: '把背景换成蓝色', requestId: 'selected-channel' })
  assert.equal(edited.status, 200, JSON.stringify(edited.body))
  assert.equal((await runtime.terminal(edited.body.jobId)).state, 'done')
  assert.equal(sent[0].url, 'https://editor.example/v1/images/edits')
  assert.match(sent[0].init.body.get('prompt'), /把背景换成蓝色/)
  assert.ok(sent[0].init.body.get('image[]') instanceof Blob)
  const redrawn = await runtime.request('redraw', { jobId: edited.body.jobId, channelId: 'another-editor',
    prompt: '把背景换成绿墙', generationMode: 'reference' })
  assert.equal(redrawn.status, 200, JSON.stringify(redrawn.body))
  assert.equal((await runtime.terminal(redrawn.body.jobId)).state, 'done')
  assert.equal(sent[1].url, 'https://redraw.example/v1/images/edits')
  assert.match(sent[1].init.body.get('prompt'), /把背景换成绿墙/)
  assert.ok(sent[1].init.body.get('image[]') instanceof Blob)
})

test('重画沿用源渠道，多段改写、改图续查和正文采用在重启后仍可用', async t => {
  const ids = ['first', 'second']
  const config = {
    imageBackend: 'openai', activeImageChannel: 'second', promptSystem: 'workbench', promptMode: 'natural', activePromptPreset: 'use-second',
    imageChannels: ids.map(id => ({ id, provider: 'openai', name: id, baseUrl: 'https://' + id + '.example/v1', model: 'gpt-image-1', authMode: 'none' })),
    promptPresets: ids.map(id => ({ id: 'use-' + id, name: id, structure: { format: 'natural',
      targets: [{ kind: 'channel', id }], blocks: [{ kind: 'scene', title: '场景', text: '' }] } })),
  }
  const revised = 'Rain at the station.\nKeep the blue coat.'
  const llm = { async *stream() { yield { type: 'text-delta', text: revised } } }
  let textVersion = 'v1'
  const item = { id: 'media', kind: 'dsh-tavern-image/image', status: 'ready', turn: 1, textVersion }
  const tavern = {
    apiVersion: 8, onTurnSettled() {}, promptSection() {}, attach() {},
    list: async () => [item], getTurn: async () => ({ textVersion, text: '车站下雨了。' }),
    update: async (id, changes) => { assert.equal(id, item.id); Object.assign(item, changes) },
  }
  const fixture = await imagePluginFixture(t, { config, llm, tavern })
  const sent = []
  globalThis.fetch = async url => {
    sent.push(String(url))
    return imageJson({ data: [{ b64_json: IMAGE_PNG.toString('base64') }] })
  }
  const runtime = await fixture.start()
  const prompt = 'A traveller waits for a train.'
  const original = await runtime.request('jobs', { tag: prompt, templateId: 'use-first', generationMode: 'text', sessionId: 'game', turn: 1, textVersion })
  const jobId = original.body.id
  assert.equal((await runtime.terminal(jobId)).state, 'done')
  item.data = { jobId }
  const rewrite = await runtime.request('improve-prompt', { jobId, prompt, instruction: 'Add rain.' })
  assert.equal(rewrite.body.prompt, revised)
  const redraw = await runtime.request('redraw', { jobId, prompt: revised })
  assert.equal((await runtime.terminal(redraw.body.jobId)).state, 'done')
  assert.deepEqual(sent, Array(2).fill('https://first.example/v1/images/generations'))

  const imported = await runtime.request('reference-image', { jobId })
  assert.ok(imported.body.referenceImage?.id, imported.body.error)
  const mediaContext = { gameId: 'game', turn: 1, textVersion, mediaId: item.id, jobId }
  const requestId = 'edit-rain'
  const edit = { requestId, parentJobId: jobId, mediaContext, prompt: 'Add an umbrella.', channelId: 'second', sourceImages: [imported.body.referenceImage] }
  const submitted = await runtime.request('image-edit', edit)
  assert.equal(submitted.status, 200, submitted.body.error)
  const resultId = submitted.body.jobId
  assert.equal((await runtime.terminal(resultId)).state, 'done')
  await runtime.close()
  const restarted = await fixture.start()
  const recovered = await restarted.request('image-edit-status', { requestId })
  assert.equal(recovered.body.job?.id, resultId, recovered.body.error)
  assert.equal((await restarted.request('image-edit', edit)).body.jobId, resultId)
  assert.equal(sent.length, 3)
  const history = await restarted.request('history?view=versions&id=' + resultId)
  assert.deepEqual(history.body.versions.map(row => row.id), [jobId, redraw.body.jobId, resultId])
  const adopt = { ...mediaContext, operation: 'adopt', resultId }
  textVersion = 'v2'
  const stale = await restarted.request('media-action', adopt)
  assert.match(stale.body.error, /正文版本已变化/)
  assert.equal(item.data.jobId, jobId)
  textVersion = 'v1'
  const adopted = await restarted.request('media-action', adopt)
  assert.equal(adopted.body.state, 'ready', adopted.body.error)
  assert.equal(item.data.jobId, resultId)
  assert.equal(item.attachment.attachmentId, 'test-attachment')
})

test('stage supplies one or two references to a multi-input workflow', async t => {
  let provider, uploads = 0
  const fixture = await imagePluginFixture(t, {
    tavern: { apiVersion: 5, attach() {}, promptSection() {}, onTurnSettled() {}, list: async () => [], imageProvider(value) { provider = value; return () => {} } },
    config: { promptSystem: 'workbench', imageBackend: 'comfyui', comfyMode: 'workflow', comfyUrl: 'http://localhost:8188',
      defaultWorkflow: 'edit', promptDefault: null, activePromptPreset: 'stage-edit',
      promptPresets: [{ id: 'stage-edit', name: '舞台编辑', independent: true, structure: { format: 'natural', purpose: 'edit', targets: [{ kind: 'workflow', id: 'edit' }], blocks: [{ kind: 'scene', title: '编辑指令', text: '' }] } }],
      workflows: [{ id: 'edit', file: 'workflows/edit.json' }] }, files: { 'workflows/edit.json': multipleImageGraph() },
  })
  const runtime = await fixture.start(), submitted = []
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path === '/upload/image') return imageJson({ name: 'stage-' + (++uploads) + '.png', type: 'input' })
    if (path === '/prompt') { submitted.push(JSON.parse(init.body).prompt); return imageJson({ prompt_id: 'stage-multi' }) }
    if (path.startsWith('/history/')) return imageJson({ 'stage-multi': { outputs: { '6': { images: [{ filename: 'stage.png', type: 'output' }] } }, status: { completed: true, status_str: 'success' } } })
    if (path === '/view') return new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
    return imageJson({ queue_running: [], queue_pending: [] })
  }
  await runtime.request('state')
  for (let index = 0; index < 100 && !provider; index++) await new Promise(resolve => setTimeout(resolve, 10))
  const ref = { data: IMAGE_PNG, mediaType: 'image/png' }
  await provider.generate({ prompt: '舞台灯光', references: [ref], modelId: 'template:stage-edit' })
  assert.equal(submitted[0]['4'].inputs['images.image_2'], undefined)
  assert.equal(submitted[0]['1'].inputs.image, 'stage-1.png')
  await provider.generate({ prompt: '变换舞台', references: [ref, ref], modelId: 'template:stage-edit' })
  assert.equal(submitted[1]['1'].inputs.image, 'stage-2.png')
  assert.equal(submitted[1]['7'].inputs.image, 'stage-3.png')
  assert.deepEqual(submitted[1]['4'].inputs['images.image_2'], ['8', 0])
})

test('template mechanisms execute through the previewed prompt pipeline with bounded per-image seeds', async t => {
  const textGraph = structuredClone(graph)
  textGraph.dynamicImages = false
  textGraph.bindings.referenceImages = []
  delete textGraph.prompt['1']; delete textGraph.prompt['2']; delete textGraph.prompt['4'].inputs['images.image_1']
  const fixture = await imagePluginFixture(t, { config: { imageBackend: 'comfyui', comfyMode: 'workflow', comfyUrl: 'http://localhost:8188', defaultWorkflow: 'text', workflows: [{ id: 'text', file: 'workflows/text.json' }] }, files: { 'workflows/text.json': textGraph } })
  const runtime = await fixture.start(), submitted = []
  globalThis.fetch = async (url, init = {}) => {
    if (new URL(url).pathname === '/prompt') { submitted.push(JSON.parse(init.body).prompt); return imageJson({ prompt_id: 'mechanism-' + submitted.length }) }
    return imageJson({ queue_running: [], queue_pending: [] })
  }
  const input = { text: '舞台背景', target: { kind: 'workflow', id: 'text' }, generationMode: 'text', usage: 'plugin',
    template: { name: '机制', independent: true, structure: { format: 'natural', blocks: [{ kind: 'scene', title: '场景', text: '' }, { kind: 'mechanism', title: '种子对照', mechanism: 'seed_series', count: 2, seed: 123 }] } } }
  const preview = await runtime.request('prompt-preview', input)
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const result = await runtime.request('prompt-tryout', { ...input, token: preview.body.result.token, requestId: 'a'.repeat(32), runMechanism: true })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.equal(result.body.jobs.length, 2)
  assert.deepEqual(submitted.map(prompt => prompt['5'].inputs.noise_seed), [123, 124])
})
