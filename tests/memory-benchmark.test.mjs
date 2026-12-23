import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluate, markdown, median } from '../scripts/memory-benchmark/compare.mjs'

const MiB = 1024 ** 2
const scenarioRounds = { longSave: 6, sessionSwitch: 6, disconnect: 5, attachmentSearch: 4, images: 4, browserPages: 4 }
function report() {
  return {
    schema: 1, status: 'complete', revision: 'a'.repeat(40), repeats: 3, control: null, durationMs: 25,
    environment: { platform: 'linux', arch: 'x64', kernel: 'test', node: 'test', host: 'test', image: 'test', browser: 'test' },
    scenarios: Object.fromEntries(Object.entries(scenarioRounds).map(([name, count]) => {
      const browser = name === 'browserPages'
      const bytes = Object.fromEntries((browser ? ['browserRSS', 'rendererRSS'] : ['rss', 'heapUsed', 'external', 'arrayBuffers'])
        .map(key => [key, 8 * MiB]))
      const round = () => ({
        peak: { ...bytes, ...(browser && { pageHeap: 8 * MiB, pageBacking: 2 * MiB, nodes: 100 }) },
        settled: { ...bytes }, gc: { ...bytes },
        ...(browser && { details: { pageSettled: 8 * MiB, pageGC: 6 * MiB, pageBackingGC: 2 * MiB } })
      })
      const run = () => ({ name, durationMs: 1, baseline: { ...bytes }, warmup: round(),
        rounds: Array.from({ length: count }, round), ...(browser && { browser: 'test' }) })
      return [name, Array.from({ length: 3 }, run)]
    }))
  }
}

function set(testReport, scenario, phase, metric, samples) {
  testReport.scenarios[scenario].forEach((run, index) => {
    for (const round of run.rounds) round[phase][metric] = samples[index] * MiB
  })
}

test('a single outlier and small paired changes do not raise an alert', () => {
  assert.equal(median([7, 1, 5, 3]), 4)
  const baseline = report(), candidate = report()
  set(baseline, 'browserPages', 'peak', 'browserRSS', [450, 450, 460])
  set(candidate, 'browserPages', 'peak', 'browserRSS', [450, 470, 910])
  set(candidate, 'disconnect', 'gc', 'heapUsed', [11, 11, 11])
  const verdict = evaluate(candidate, baseline)
  assert.equal(verdict.status, 'passed')
  assert.match(markdown(verdict), /same-run baseline/)
})

test('a repeatable Buffer increase is detected even when JS heap stays stable', () => {
  const baseline = report(), candidate = report()
  set(baseline, 'attachmentSearch', 'peak', 'external', [105, 99, 102])
  set(candidate, 'attachmentSearch', 'peak', 'external', [161, 165, 110])
  const verdict = evaluate(candidate, baseline)
  assert.equal(verdict.status, 'regression')
  const row = verdict.metrics.find(row => row.scenario === 'attachmentSearch' && row.metric === 'peak.external')
  assert.deepEqual(row.alerts, ['paired'])
  assert.equal(row.delta, 59)
})

test('hard budgets catch drift above a similarly high paired baseline', () => {
  const baseline = report(), candidate = report()
  set(baseline, 'disconnect', 'gc', 'heapUsed', [21, 21, 21])
  set(candidate, 'disconnect', 'gc', 'heapUsed', [24, 23, 24])
  const verdict = evaluate(candidate, baseline)
  assert.equal(verdict.status, 'regression')
  assert.deepEqual(verdict.metrics.find(row => row.scenario === 'disconnect' && row.metric === 'gc.heapUsed').alerts, ['budget'])
})

test('growth uses the median of per-round slopes', () => {
  const baseline = report(), candidate = report()
  for (const run of candidate.scenarios.disconnect) {
    run.rounds.forEach((round, index) => { round.gc.heapUsed = [8, 11, 14, 17, 19][index] * MiB })
  }
  const verdict = evaluate(candidate, baseline)
  const row = verdict.metrics.find(row => row.scenario === 'disconnect' && row.metric === 'growth.heapUsed')
  assert.ok(row.value > 2.5)
  assert.deepEqual(row.alerts, ['paired', 'budget'])
})

test('partial and invalid results, mismatched environments and unapproved controls fail visibly', () => {
  const baseline = report()
  const invalid = [
    row => { row.status = 'error'; row.error = 'fixture crash' },
    row => { delete row.scenarios.browserPages },
    row => { row.scenarios.images[1].rounds.pop() },
    row => { delete row.scenarios.attachmentSearch[0].rounds[0].peak.arrayBuffers },
    row => { row.environment.browser = 'mismatch' },
    row => { row.control = 'retain-candidates' }
  ]
  for (const change of invalid) {
    const row = report()
    change(row)
    assert.throws(() => evaluate(row, baseline))
  }
  const control = report()
  control.control = 'retain-candidates'
  assert.equal(evaluate(control, baseline, { allowControl: true }).status, 'passed')
  assert.throws(() => evaluate(baseline, control, { allowControl: true }))
})
