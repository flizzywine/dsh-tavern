import assert from 'node:assert/strict'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { attachmentSearch, disconnect, images, longSave, sessionSwitch } from './workloads.mjs'

const workloads = { longSave, sessionSwitch, disconnect, attachmentSearch, images, browserPages: async (...args) => (await import('./browser.mjs')).browserPages(...args) }
const [name, output, control] = process.argv.slice(2)
assert.ok(Object.hasOwn(workloads, name) && output && global.gc, 'Run through scripts/memory-benchmark.mjs')
const root = await mkdtemp(join(tmpdir(), 'dsh-memory-benchmark-'))
const started = performance.now()
const nodeMemory = () => {
  const { heapUsed, external, arrayBuffers, rss } = process.memoryUsage()
  return { heapUsed, external, arrayBuffers, rss }
}
const browser = name === 'browserPages'
const collect = async memory => {
  if (!browser) { global.gc(); global.gc() }
  return memory()
}

let peak
function record(row) {
  for (const [key, value] of Object.entries(row)) {
    assert.ok(Number.isFinite(value) && value >= 0, 'Invalid sample for ' + key)
    peak[key] = Math.max(peak[key] ?? 0, value)
  }
}

let workload
try {
  workload = await workloads[name](root, () => record(nodeMemory()), control === 'retain-candidates')
  const memory = workload.memory ?? nodeMemory
  async function run(index) {
    peak = {}
    let pending, sampleError
    const sample = () => {
      pending ??= Promise.resolve().then(memory).then(record).catch(error => { sampleError = error })
        .finally(() => { pending = undefined })
      return pending
    }
    await sample()
    const timer = setInterval(sample, browser ? 90 : 8)
    let details
    try {
      details = await workload.run(index, async values => {
        record(values)
        const active = await memory()
        assert.ok(active.rendererRSS > 0, 'Missing RSS for the active Chromium renderer')
        record(active)
      })
      await sample()
    } finally { clearInterval(timer); await pending }
    if (sampleError) throw sampleError
    await pause(browser ? 400 : 100)
    const settled = await memory()
    const gc = await collect(memory)
    return { peak, settled, gc, ...(details && { details }) }
  }
  const warmup = await run(0)
  const baseline = warmup.gc
  const rounds = []
  for (let index = 1; index <= workload.rounds; index++) rounds.push(await run(index))
  await writeFile(output, JSON.stringify({ name, baseline, warmup, rounds,
    ...(workload.version && { browser: workload.version }), durationMs: Math.round(performance.now() - started) }))
} finally {
  try { await workload?.close() } finally { await rm(root, { recursive: true, force: true }) }
}
