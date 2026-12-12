import assert from 'node:assert/strict'
import { stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { imagePluginFixture, IMAGE_PLUGIN_SOURCE, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'

const endpoint = 'http://comfy.example.test'
const settings = { imageBackend: 'comfyui', comfyUrl: endpoint, queryThrottleMs: 0 }
const ids = [1, 2, 3].map(i => '10000000-0000-4000-8000-00000000000' + i)

test('boot distinguishes a reserved ComfyUI ID from a possibly submitted job', { timeout: 15000 }, async t => {
  const makeJob = (id, fields) => ({ id, createdAt: 1, backend: 'comfyui', state: 'pending', ...fields })
  const fixture = await imagePluginFixture(t, { config: settings, files: { 'jobs-store.json': {
    [ids[0]]: makeJob(ids[0], { comfyId: ids[0], comfyEndpoint: endpoint, submissionTracked: true, requestStarted: false }),
    [ids[1]]: makeJob(ids[1], { requestStarted: true }),
  } } })
  globalThis.fetch = async () => assert.fail('Recovery must not contact ComfyUI for jobs without a submitted ID')
  const runtime = await fixture.start()
  assert.equal((await runtime.request('jobs?id=' + ids[0])).body.job.state, 'failed')
  assert.equal((await runtime.request('jobs?id=' + ids[1])).body.job.state, 'uncertain')
})

test('unchanged concurrent polls share one ComfyUI queue read and leave history on disk untouched', { timeout: 15000 }, async t => {
  const pending = Object.fromEntries(ids.map(id => [id, { id, state: 'pending', backend: 'comfyui', comfyEndpoint: endpoint,
    comfyId: id, createdAt: 1, mediaType: 'image/png', requestMayHaveSucceeded: false }]))
  const fixture = await imagePluginFixture(t, { config: settings, files: { 'jobs-store.json': pending } })
  const disk = join(fixture.pluginRoot, 'jobs-store.json')
  const before = await stat(disk)
  let historyReads = 0, queueReads = 0
  let releaseQueue
  const allHistoryRead = new Promise(resolve => { releaseQueue = resolve })
  globalThis.fetch = async input => {
    const path = new URL(input).pathname
    if (path.startsWith('/history/')) {
      if (++historyReads === ids.length) releaseQueue()
      return imageJson({})
    }
    assert.equal(path, '/queue')
    queueReads++
    await allHistoryRead
    await delay(10)
    return imageJson({ queue_running: [], queue_pending: ids.map(id => [0, id]) })
  }
  const runtime = await fixture.start()
  for (const result of await Promise.all(ids.map(id => runtime.request('jobs?id=' + id)))) {
    assert.equal(result.body.job.state, 'pending')
  }
  assert.equal(queueReads, 1)
  assert.equal((await stat(disk)).mtimeMs, before.mtimeMs)
})

test('reload interrupts a pending ComfyUI read and resumes the saved ID without a new submission', { timeout: 20000 }, async t => {
  const id = ids[0]
  const job = { id, state: 'pending', backend: 'comfyui', comfyEndpoint: endpoint, comfyId: id,
    requestStarted: true, submissionTracked: true, outputNode: '5', createdAt: 1 }
  const fixture = await imagePluginFixture(t, { config: settings, files: { 'jobs-store.json': { [id]: job } } })
  const runtime = await fixture.start()
  let started
  const reading = new Promise(resolve => { started = resolve })
  const calls = []
  globalThis.fetch = async (input, { signal }) => {
    const path = new URL(input).pathname
    calls.push(path)
    if (calls.length === 1) {
      started()
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    }
    if (path === '/view') return new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
    return imageJson({ [id]: { status: { completed: true }, outputs: { 5: { images: [{ filename: 'out.png' }] } } } })
  }
  const first = runtime.request('jobs?id=' + id)
  await reading
  await runtime.close()
  assert.equal((await first).body.job.state, 'pending')
  const restarted = await fixture.start()
  assert.equal((await restarted.request('jobs?id=' + id)).body.job.state, 'done')
  assert.deepEqual(calls, ['/history/' + id, '/history/' + id, '/view'])
})

test('a ComfyUI retry after a black output persists the new ID before submitting', { timeout: 15000 }, async t => {
  const require = createRequire(new URL('package.json', IMAGE_PLUGIN_SOURCE))
  const png = require('./lib/vendor/pngjs/lib/png-sync.js')
  const rgba = Buffer.alloc(256 * 256 * 4)
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255
  const black = png.write({ width: 256, height: 256, data: rgba })
  const workflow = {
    format: 'dsh-tavern-comfy-v1', name: 'Retry fixture', outputNode: '5',
    prompt: {
      '1': { class_type: 'CLIPTextEncode', inputs: { text: 'a scene' } },
      '5': { class_type: 'SaveImage', inputs: { images: ['1', 0] } },
    },
    bindings: { positive: [{ node: '1', input: 'text' }] },
  }
  const fixture = await imagePluginFixture(t, { config: { ...settings, comfyMode: 'workflow',
    defaultWorkflow: 'retry', workflows: [{ id: 'retry', file: 'workflows/retry.json' }] },
  files: { 'workflows/retry.json': workflow } })
  const submitted = []
  globalThis.fetch = async (input, init) => {
    const path = new URL(input).pathname
    if (path === '/prompt') {
      const id = JSON.parse(init.body).prompt_id
      const match = Object.values(await fixture.read('jobs-store.json')).find(job => job.comfyId === id)
      assert.equal(match?.requestStarted, true)
      assert.equal(match?.submissionTracked, true)
      submitted.push(id)
      return imageJson({ prompt_id: id })
    }
    const recent = submitted.at(-1)
    if (path === '/history/' + recent) return imageJson({
      [recent]: { status: { completed: true }, outputs: { 5: { images: [{ filename: 'out.png' }] } } },
    })
    assert.equal(path, '/view')
    return new Response(submitted.length === 1 ? black : IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
  }
  const runtime = await fixture.start()
  const created = await runtime.request('jobs', { tag: 'a quiet station' })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const job = await runtime.terminal(created.body.id)
  assert.equal(job.state, 'done', job.error)
  assert.equal(new Set(submitted).size, 2)
  assert.equal(submitted.length, 2)
})
