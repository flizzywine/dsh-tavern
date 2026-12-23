import assert from 'node:assert/strict'
import { readFile, writeFile, appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const MiB = 1024 ** 2
const samples = {
  longSave: { rounds: 6, keys: ['rss', 'heapUsed', 'external', 'arrayBuffers'] },
  sessionSwitch: { rounds: 6, keys: ['rss', 'heapUsed', 'external', 'arrayBuffers'] },
  disconnect: { rounds: 5, keys: ['rss', 'heapUsed', 'external', 'arrayBuffers'] },
  attachmentSearch: { rounds: 4, keys: ['rss', 'heapUsed', 'external', 'arrayBuffers'] },
  images: { rounds: 4, keys: ['rss', 'heapUsed', 'external', 'arrayBuffers'] },
  browserPages: { rounds: 4, keys: ['browserRSS', 'rendererRSS'] }
}

// MiB or MiB/round. Columns are minimum absolute increase, minimum relative
// increase and hard ceiling. Noisy RSS thresholds leave more room than V8 heap.
const budgets = {
  longSave: {
    'peak.heapUsed': [20, .35, 115], 'peak.rss': [65, .35, 365],
    'gc.heapUsed': [10, .30, 60], 'growth.heapUsed': [1.5, .30, 3]
  },
  sessionSwitch: { 'peak.rss': [60, .35, 310], 'gc.heapUsed': [10, .30, 64] },
  disconnect: { 'gc.heapUsed': [5, .40, 22], 'growth.heapUsed': [1, .40, 2.5] },
  attachmentSearch: {
    'peak.rss': [64, .40, 420], 'peak.external': [45, .30, 205], 'peak.arrayBuffers': [40, .30, 195],
    'gc.arrayBuffers': [16, .40, 32]
  },
  images: {
    'peak.rss': [75, .40, 380], 'peak.external': [22, .35, 100],
    'peak.arrayBuffers': [20, .35, 85], 'gc.external': [12, .35, 50]
  },
  browserPages: {
    'peak.browserRSS': [150, .25, 1200], 'peak.rendererRSS': [105, .35, 850],
    'gc.browserRSS': [95, .30, 550], 'gc.rendererRSS': [75, .35, 240],
    'growth.browserRSS': [32, .50, 60],
    'page.pageGC': [14, .35, 75], 'page.pageBackingGC': [20, .40, 65]
  }
}

export function median(values) {
  assert.ok(values.length)
  const sorted = [...values].sort((left, right) => left - right)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

function growth(rounds, key) {
  const slopes = []
  for (let left = 0; left < rounds.length - 1; left++) {
    for (let right = left + 1; right < rounds.length; right++) {
      slopes.push((rounds[right].gc[key] - rounds[left].gc[key]) / (right - left))
    }
  }
  return median(slopes)
}

function validateNumber(value, label) {
  assert.ok(Number.isFinite(value) && value >= 0, 'Missing or invalid sample ' + label)
}

function summarizeRun(run, name, spec) {
  assert.equal(run?.name, name)
  assert.equal(run.rounds?.length, spec.rounds, 'Incomplete rounds for ' + name)
  validateNumber(run.durationMs, name + '.durationMs')
  const data = {}
  for (const key of spec.keys) {
    validateNumber(run.baseline?.[key], name + '.baseline.' + key)
    for (const round of [run.warmup, ...run.rounds]) {
      for (const phase of ['peak', 'settled', 'gc']) validateNumber(round?.[phase]?.[key], name + '.' + phase + '.' + key)
    }
    data['peak.' + key] = Math.max(...run.rounds.map(round => round.peak[key])) / MiB
    for (const phase of ['settled', 'gc']) data[phase + '.' + key] = run.rounds.at(-1)[phase][key] / MiB
    data['growth.' + key] = growth(run.rounds, key) / MiB
  }
  if (name === 'browserPages') {
    for (const key of ['pageSettled', 'pageGC', 'pageBackingGC']) {
      const values = run.rounds.map(round => round.details?.[key])
      values.forEach(value => validateNumber(value, name + '.' + key))
      data['page.' + key] = median(values) / MiB
    }
    for (const key of ['pageHeap', 'pageBacking', 'nodes']) {
      const values = run.rounds.map(round => round.peak?.[key])
      values.forEach(value => validateNumber(value, name + '.' + key))
      data['page.' + key] = Math.max(...values) / (key === 'nodes' ? 1 : MiB)
    }
  }
  return data
}

function summarize(report) {
  assert.equal(report?.schema, 1, 'Unsupported measurement schema')
  assert.equal(report.status, 'complete', report.error ?? 'Incomplete measurement')
  assert.match(report.revision, /^[\da-f]{40}$/)
  assert.ok(Number.isInteger(report.repeats) && report.repeats >= 3 && report.repeats <= 9, 'Require 3–9 isolated repeats')
  validateNumber(report.durationMs, 'durationMs')
  for (const key of ['platform', 'arch', 'kernel', 'node', 'host', 'image', 'browser']) {
    assert.ok(typeof report.environment?.[key] === 'string' && report.environment[key], 'Missing environment ' + key)
  }
  return Object.fromEntries(Object.entries(samples).map(([name, spec]) => {
    const runs = report.scenarios?.[name]
    assert.equal(runs?.length, report.repeats, 'Incomplete samples for ' + name)
    if (name === 'browserPages') assert.ok(runs.every(run => run.browser === report.environment.browser), 'Browser version changed')
    const summaries = runs.map(run => summarizeRun(run, name, spec))
    return [name, Object.fromEntries(Object.keys(summaries[0]).map(key => [key, summaries.map(summary => summary[key])]))]
  }))
}

export function evaluate(candidate, baseline, { allowControl = false } = {}) {
  const current = summarize(candidate)
  const reference = summarize(baseline)
  assert.deepEqual(candidate.environment, baseline.environment, 'Benchmark environments differ')
  assert.equal(candidate.repeats, baseline.repeats, 'Benchmark repeat counts differ')
  assert.equal(baseline.control, null, 'Control cannot be a baseline')
  if (!allowControl) assert.equal(candidate.control, null, 'Control requires an explicit opt-in')
  const metrics = []
  for (const [scenario, groups] of Object.entries(current)) {
    for (const [metric, values] of Object.entries(groups)) {
      const baseRuns = reference[scenario][metric]
      const base = median(baseRuns), value = median(values)
      const budget = budgets[scenario][metric]
      const alerts = []
      let allowance
      if (budget) {
        const [absolute, relative, ceiling] = budget
        const noise = 3 * median(baseRuns.map(sample => Math.abs(sample - base)))
        allowance = Math.max(absolute, Math.max(0, base) * relative, noise)
        if (value - base > allowance && values.filter(sample => sample - base > allowance).length >= 2) alerts.push('paired')
        if (value > ceiling && values.filter(sample => sample > ceiling).length >= 2) alerts.push('budget')
      }
      metrics.push({ scenario, metric, base, value, delta: value - base, budget, allowance, alerts, samples: values, baseSamples: baseRuns })
    }
  }
  return {
    schema: 1, status: metrics.some(row => row.alerts.length) ? 'regression' : 'passed',
    revision: candidate.revision, baseline: baseline.revision, environment: candidate.environment,
    durationMs: { candidate: candidate.durationMs, baseline: baseline.durationMs }, metrics
  }
}

export function markdown(result) {
  if (result.status === 'error') return '## Memory Benchmark — measurement error\n\n' +
    String(result.error).replaceAll(/[<>\x00-\x1f]/g, ' ').slice(0, 600) + '\n'
  const number = value => value.toFixed(1)
  const lines = [
    '## Memory Benchmark — ' + result.status,
    '',
    'Candidate `' + result.revision.slice(0, 12) + '` vs same-run baseline `' + result.baseline.slice(0, 12) + '`. ' +
      'Measurement time ' + (result.durationMs.candidate / 1000).toFixed(1) + ' s / ' + (result.durationMs.baseline / 1000).toFixed(1) + ' s.',
    '',
    '| Scenario | Metric | Baseline | Candidate | Δ | Δ limit | Ceiling | Alert |',
    '|---|---|---:|---:|---:|---:|---:|---|',
    ...result.metrics.filter(row => row.budget).map(row =>
      '| ' + [row.scenario, row.metric, number(row.base), number(row.value), number(row.delta),
        number(row.allowance), row.budget[2], row.alerts.join(', ') || '—'].join(' | ') + ' |'),
    '',
    'Values are MiB, except growth in MiB per round. Raw observations, including un-gated metrics, are in the run artifact.',
    ''
  ]
  return lines.join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2)
  const [candidate, baseline, output] = args.filter(arg => arg !== '--allow-control')
  assert.ok(candidate && baseline && output, 'Usage: compare.mjs CANDIDATE BASELINE VERDICT [--allow-control]')
  let verdict
  try {
    const inputs = await Promise.all([candidate, baseline].map(async path => JSON.parse(await readFile(path, 'utf8'))))
    verdict = evaluate(...inputs, { allowControl: args.includes('--allow-control') })
  } catch (error) {
    verdict = { schema: 1, status: 'error', error: error.message }
  }
  await writeFile(output, JSON.stringify(verdict, null, 2) + '\n')
  const summary = markdown(verdict)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary)
  if (verdict.status !== 'passed') {
    console.error('Memory Benchmark ' + verdict.status)
    process.exitCode = verdict.status === 'regression' ? 1 : 2
  }
}
