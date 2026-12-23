export const MOBILE_BENCH_ALERT_RATIO = 1.20;

export function mobileBenchMetrics(cpuRate) {
  return [
    ['fcpMs', `Mobile Web FCP (${cpuRate}x CPU)`, 'ms'],
    ['tbtMs', 'Submit to Settled Reply TBT', 'ms'],
    ['maxLongTaskMs', 'Submit to Settled Reply Max Long Task', 'ms'],
    ['scrollP95Ms', 'Mobile Scroll Frame Time P95', 'ms'],
    ['peakHeapMb', 'JS Heap Used Peak', 'MB'],
  ];
}

export function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function compareMobileBenchPairs(pairs, cpuRate) {
  if (!pairs.length) throw new Error('Missing mobile benchmark pairs');
  return mobileBenchMetrics(cpuRate).map(([key, name, unit]) => {
    const values = pairs.map(({ baseline, candidate }) => {
      const before = baseline[key];
      const after = candidate[key];
      if (![before, after].every((value) => Number.isFinite(value) && value >= 0)) {
        throw new Error(`Invalid mobile benchmark measurement for ${name}`);
      }
      return { before, after, ratio: before === after ? 1 : after / before };
    });
    const ratio = median(values.map((value) => value.ratio).sort((a, b) => a - b));
    return { name, unit, values, ratio, alert: ratio > MOBILE_BENCH_ALERT_RATIO };
  });
}

export function confirmedMobileBenchAlerts(initial, repeat) {
  const initialAlerts = new Set(initial.filter(({ alert }) => alert).map(({ name }) => name));
  return repeat.filter(({ name, alert }) => initialAlerts.has(name) && alert);
}

export function formatMobileBenchComparison(metrics) {
  const render = (value) => Number.isFinite(value) ? Number(value.toFixed(3)) : '∞';
  const rows = metrics.map(({ name, unit, values, ratio, alert }) =>
    `| ${name} (${unit}) | ${values.map(({ before }) => render(before)).join(' / ')} | ` +
    `${values.map(({ after }) => render(after)).join(' / ')} | ${render(ratio)}${alert ? ' ⚠️' : ''} |`);
  return [
    `Median of matched candidate/baseline ratios. Alert above ${MOBILE_BENCH_ALERT_RATIO.toFixed(2)}×.`,
    '',
    '| Metric | Baseline samples | Candidate samples | Median paired ratio |',
    '|---|---:|---:|---:|',
    ...rows,
    '',
  ].join('\n');
}
