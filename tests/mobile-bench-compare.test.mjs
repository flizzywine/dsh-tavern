import assert from 'node:assert/strict'
import test from 'node:test'
import { compareMobileBenchPairs, confirmedMobileBenchAlerts, formatMobileBenchComparison } from '../scripts/mobile-bench-compare.mjs'

function sample(value) {
  return { fcpMs: value, tbtMs: value, maxLongTaskMs: value, scrollP95Ms: value, peakHeapMb: value }
}

function pair(before, after) {
  return { baseline: sample(before), candidate: sample(after) }
}

test('an isolated slow or fast sample does not decide the match', () => {
  const results = compareMobileBenchPairs([pair(100, 105), pair(800, 800), pair(50, 140)], 4)
  assert.ok(results.every(metric => metric.ratio === 1.05 && !metric.alert))
})

test('repeatable slowdowns cross the existing 1.20 ratio while the boundary remains strict', () => {
  assert.ok(compareMobileBenchPairs([pair(200, 240)], 4).every(metric => !metric.alert))
  const results = compareMobileBenchPairs([pair(200, 255), pair(500, 650), pair(100, 95)], 4)
  assert.ok(results.every(metric => metric.ratio === 1.275 && metric.alert))
  assert.match(formatMobileBenchComparison(results), /1\.275 ⚠️/)
})

test('zero blocking is comparable and incomplete samples fail the benchmark', () => {
  assert.ok(compareMobileBenchPairs([pair(0, 0)], 4).every(metric => metric.ratio === 1 && !metric.alert))
  assert.ok(compareMobileBenchPairs([pair(0, 50)], 4).every(metric => metric.ratio === Infinity && metric.alert))
  assert.throws(() => compareMobileBenchPairs([pair(100, null)], 4), /Invalid mobile benchmark/)
})

test('only threshold breaches seen again for the same metric are confirmed', () => {
  const first = compareMobileBenchPairs([pair(100, 130)], 4)
  const repeat = compareMobileBenchPairs([{
    baseline: sample(100),
    candidate: { ...sample(100), tbtMs: 125 },
  }], 4)
  assert.deepEqual(confirmedMobileBenchAlerts(first, repeat).map(({ name }) => name), ['Submit to Settled Reply TBT'])
  assert.deepEqual(confirmedMobileBenchAlerts(repeat, compareMobileBenchPairs([pair(100, 100)], 4)), [])
})
