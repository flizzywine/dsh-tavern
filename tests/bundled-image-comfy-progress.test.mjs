import assert from 'node:assert/strict'
import test from 'node:test'
import { createComfyProgress } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/comfy-progress.js'
import { installTavernBridge } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/tavern-bridge.js'
import { createMediaActions } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/media-actions.js'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'

test('ComfyUI progress shares a lazy connection, isolates prompt IDs, and discards terminal jobs', () => {
  const connections = []
  const tracker = createComfyProgress({ connect(url, headers) {
    const socket = new EventTarget()
    socket.close = () => { socket.closed = true }
    connections.push({ url, headers, socket })
    return socket
  } })
  const first = { comfyId: 'first', state: 'running', percent: 0 }
  const second = { comfyId: 'second', state: 'pending', percent: 0, controller: new AbortController() }
  const endpoint = 'https://comfy.example/base'
  assert.equal(connections.length, 0)
  const clientId = tracker.watch(endpoint, { authorization: 'Bearer key' }, first)
  assert.equal(tracker.watch(endpoint, {}, second), clientId)
  assert.equal(connections.length, 1)
  const { url, headers, socket } = connections[0]
  assert.equal(url.href, 'wss://comfy.example/base/ws?clientId=' + clientId)
  assert.deepEqual(headers, { authorization: 'Bearer key' })
  const progress = (id, value, max) => socket.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ type: 'progress', data: { prompt_id: id, value, max } })
  }))
  progress('unknown', 40, 40)
  progress('first', 11, 40)
  progress('first', 2, 40)
  progress('second', 2, 0)
  assert.deepEqual([first.percent, second.percent], [27, 0])
  progress('first', 40, 40)
  assert.equal(first.percent, 99)
  second.controller.abort()
  progress('second', 10, 40)
  assert.equal(second.percent, 0)
  first.state = 'done'
  tracker.sweep(endpoint, job => job.state !== 'done')
  assert.equal(socket.closed, true)
  tracker.dispose()
  assert.equal(tracker.watch(endpoint, {}, first), undefined)
})

test('a matching ComfyUI completion reads history immediately and an early hint falls back to polling', async t => {
  const workflow = { format: 'dsh-tavern-comfy-v1', name: 'progress fixture', outputNode: '5',
    prompt: { '1': { class_type: 'CLIPTextEncode', inputs: { text: 'a scene' } },
      '5': { class_type: 'SaveImage', inputs: { images: ['1', 0] } } },
    bindings: { positive: [{ node: '1', input: 'text' }] } }
  const fixture = await imagePluginFixture(t, { config: { imageBackend: 'comfyui', comfyMode: 'workflow',
    defaultWorkflow: 'ws', workflows: [{ id: 'ws', file: 'workflows/ws.json', label: workflow.name }] },
    files: { 'workflows/ws.json': workflow } })
  let socket
  const originalSocket = globalThis.WebSocket
  globalThis.WebSocket = class extends EventTarget { constructor() { super(); socket = this } close() {} }
  t.after(() => { globalThis.WebSocket = originalSocket })
  const message = (type, promptId, node) => socket.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ type, data: { prompt_id: promptId, node } }),
  }))
  let promptId, ready = false, hintDuringPost = false
  const calls = []
  globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(input)
    calls.push(pathname)
    if (pathname === '/prompt') {
      promptId = JSON.parse(init.body).prompt_id
      if (hintDuringPost) message('execution_success', promptId)
      return imageJson({ prompt_id: promptId })
    }
    if (pathname === '/history/' + promptId) return imageJson(ready ? {
      [promptId]: { status: { completed: true }, outputs: { 5: { images: [{ filename: 'out.png' }] } } },
    } : {})
    if (pathname === '/queue') {
      // The running item disappears just as the outstanding poll reads the queue.
      ready = true
      message('executing', promptId, null)
      message('execution_success', promptId)
      return imageJson({ queue_running: [], queue_pending: [] })
    }
    if (pathname === '/view') return new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
    throw new Error('unexpected request ' + pathname)
  }
  const runtime = await fixture.start()
  const submit = async turn => {
    const result = await runtime.request('jobs', { tag: 'a tree', sessionId: 'g', turn, textVersion: 'v1' })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    return result.body.id
  }
  const first = await submit(1)
  const before = calls.length
  message('execution_success', 'unrelated')
  message('executing', promptId, '5')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, before)
  assert.notEqual((await runtime.request('jobs?id=' + first)).body.job.state, 'uncertain')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(before), ['/history/' + promptId, '/queue', '/history/' + promptId, '/view'])
  assert.equal((await runtime.terminal(first)).state, 'done')

  hintDuringPost = true
  ready = false
  const secondStart = calls.length
  const second = await submit(2)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(secondStart), ['/prompt', '/history/' + promptId])
  const { jobs } = (await runtime.request('history')).body
  assert.equal(jobs.find(job => job.id === second).state, 'pending')
  ready = true
  assert.equal((await runtime.terminal(second)).state, 'done')
  assert.equal(calls.filter(path => path === '/prompt').length, 2)
  assert.equal(calls.filter(path => path === '/view').length, 2)
})

test('the bridge writes progress only for the pending image and keeps the ready transition', { timeout: 5000 }, async t => {
  const updates = []
  const notices = []
  const job = { state: 'running', percent: 27 }
  const text = '她推开了木门，屋里的灯亮了起来。'
  const tavern = {
    apiVersion: 5, promptSection() {}, onTurnSettled() {}, list: async () => [],
    getTurn: async () => ({ textVersion: 'v1', text }),
    publishState: async ({ data }) => {
      if (data) await new Promise(setImmediate)
      notices.push(data?.turns[1]?.text ?? null)
    },
    attach: async () => ({ id: 'media-1' }),
    async update(id, patch) {
      updates.push({ id, patch })
      if (patch.progress === 0.27) Object.assign(job, { state: 'done', percent: 100, file: 'image.png' })
    },
  }
  const bridge = installTavernBridge({
    tavern, attachments: { saveImage: async () => ({ attachmentId: 'a1' }) },
    getConfig: () => ({}), readFileAsBytes: async () => new Uint8Array([1]),
    engine: {
      getJob: () => job,
      planMessage: async ({ onPlan }) => {
        const item = { jobId: 'job-1', regex: text, caption: '进门' }
        onPlan(item)
        return { plans: [item] }
      },
    },
  })
  t.after(() => bridge.dispose())
  await bridge.attachTurn({ gameId: 'g', turn: 1, textVersion: 'v1', text })
  assert.deepEqual(notices, ['正在整理画面…', null])
  assert.deepEqual(updates.map(({ id, patch }) => [id, patch.status, patch.progress]), [
    ['media-1', undefined, 0.27], ['media-1', 'ready', 1],
  ])
})

test('retrying a save failure reuses the generated image without starting a new job', async t => {
  const item = { id: 'media-1', kind: 'dsh-tavern-image/image', turn: 1, textVersion: 'v1',
    status: 'failed', data: { jobId: 'job-1' } }
  const job = { id: 'job-1', state: 'done', file: 'image.png', mediaType: 'image/png', params: { rawTag: '原提示词' } }
  let submitted = 0, saved = 0
  const actions = createMediaActions({
    tavern: { getTurn: async () => ({ textVersion: 'v1' }), list: async () => [item],
      update: async (_id, patch) => Object.assign(item, patch) },
    attachments: { saveImage: async () => { saved++; return { id: 'attachment-1' } } },
    getJob: async () => job, readFileAsBytes: async () => new Uint8Array([1]),
    startReplacement: async () => { submitted++; return { jobId: 'new-job' } },
  })
  t.after(() => actions.dispose())
  const result = await actions.handle({ operation: 'retry', gameId: 'g', turn: 1,
    textVersion: 'v1', mediaId: 'media-1', jobId: 'job-1' })
  assert.equal(result.jobId, 'job-1')
  for (let i = 0; i < 100 && item.status !== 'ready'; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(item.status, 'ready')
  assert.equal(item.attachment.id, 'attachment-1')
  assert.equal(saved, 1)
  assert.equal(submitted, 0, '保存重试不能再次发起生图')
})
