import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createAssetGeneration} from '../tavern-plugin/lib/domain/asset-generation.js'

function fixture(t, statuses) {
  const packId = randomUUID(), clock = 1_800_000_000_000, removed = []
  const rows = statuses.map((status, index) => ({jobId:randomUUID(), groupId:randomUUID(), status,
    outcome:status === 'failed' ? 'unconfirmed' : 'received', target:{packId,kind:'background'}, references:[{}],
    createdAt:clock - 1000 + index, expiresAt:clock + 86_400_000}))
  const files = new Map([['asset-generation/jobs.json', structuredClone(Object.fromEntries(rows.map(job => [job.jobId,job]))) ]])
  let sent = 0
  const store = {readJson:async key => structuredClone(files.get(key)), updateJson:async (key, update) => files.set(key, structuredClone(await update(files.get(key)))),
    remove:async key => removed.push(key), readBytes:async () => null, writeBytes:async () => {}}
  const provider = {label:'test', status:async () => ({ready:true, model:'test', maxReferences:4}),
    generate:async () => { sent++; throw Object.assign(new Error('test refusal'), {requestMayHaveSucceeded:false}) }}
  const service = createAssetGeneration({store, now:() => clock, imageProvider:() => provider,
    getLibrary:() => ({getPackSnapshot:async () => ({revision:1, manifest:{assets:[]}})})})
  t.after(() => service.dispose())
  return {service, provider, rows, files, removed, sent:() => sent, prepare:(extra = {}) => service.prepare({target:{packId,kind:'background'}, expectedRevision:1, userPrompt:'forest', ...extra})}
}

test('unused plans have their own limit message and generation rechecks capacity for the entire batch', async t => {
  const f = fixture(t, Array(29).fill('candidate'))
  const plan = await f.prepare({count:3})
  await assert.rejects(f.prepare({count:4}), {code:'TOO_MANY_ACTIVE_JOBS'})
  for (let i = 1; i < 8; i++) await f.prepare()
  await assert.rejects(f.prepare(), {code:'TOO_MANY_GENERATION_PLANS', message:/15 分钟/})
  assert.equal((await f.prepare({preview:true})).preview, true)
  const result = await f.service.generate({planId:plan.planId, consentToken:plan.consentToken})
  assert.equal(result.jobs.length, 3)
})

test('the asset pictures and a plugin picture are not capped here: as many run at once as the image plugin is asked for', async t => {
  const f = fixture(t, [])
  const release = [], started = []
  f.provider.generate = () => { started.push(1); return new Promise((_, reject) => release.push(reject)) }
  const plans = []
  for (let i = 0; i < 6; i++) plans.push(await f.prepare({target:{packId:randomUUID(), kind:'background'}}))
  for (const plan of plans) await f.service.generate({planId:plan.planId, consentToken:plan.consentToken})
  const direct = Array.from({length:3}, () => f.service.image({prompt:'p', width:64, height:64}, f.provider).catch(() => {}))
  for (let i = 0; i < 50 && started.length < 9; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(started.length, 9, 'six asset pictures and three plugin pictures all reach the image plugin together')
  for (const reject of release) reject(Object.assign(new Error('stop'), {requestMayHaveSucceeded:false}))
  await Promise.all(direct)
})

test('dispose immediately rejects new queued calls and drains in-flight tasks', async t => {
  const packId = randomUUID(), clock = 1_800_000_000_000
  const files = new Map()
  let releaseGenerate
  let generateStarted = false
  const store = {
    readJson: async key => structuredClone(files.get(key)),
    updateJson: async (key, update) => files.set(key, structuredClone(await update(files.get(key)))),
    remove: async () => {},
    readBytes: async () => null,
    writeBytes: async () => {},
  }
  const provider = {
    label: 'test',
    status: async () => ({ ready: true, model: 'test', maxReferences: 4 }),
    generate: async (_prompt, _opts, signal) => {
      generateStarted = true
      await new Promise((resolve, reject) => {
        releaseGenerate = resolve
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
      throw Object.assign(new Error('stopped'), { requestMayHaveSucceeded: false })
    },
  }
  const service = createAssetGeneration({
    store,
    now: () => clock,
    imageProvider: () => provider,
    getLibrary: () => ({ getPackSnapshot: async () => ({ revision: 1, manifest: { assets: [] } }) }),
  })
  const plan = await service.prepare({ target: { packId, kind: 'background' }, expectedRevision: 1, userPrompt: 'forest' })
  await service.generate({ planId: plan.planId, consentToken: plan.consentToken })
  for (let i = 0; i < 20 && !generateStarted; i++) await new Promise(r => setTimeout(r, 5))
  assert.equal(generateStarted, true)

  const disposing = service.dispose()
  await assert.rejects(
    service.prepare({ target: { packId, kind: 'background' }, expectedRevision: 1, userPrompt: 'lake' }),
    { code: 'ASSET_UNAVAILABLE' },
  )
  releaseGenerate?.()
  await disposing
})
