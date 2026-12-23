const minutesPerDay = 24 * 60

function validMinutes(value) {
  return Number.isSafeInteger(value) && value >= 0
}

// 同组允许重叠。只有确认互不重叠的时段才分组相加。
export function minimumMinutes(phases) {
  let total = 0
  for (const phase of phases) {
    if (!Array.isArray(phase) || !phase.length || !phase.every(validMinutes)) {
      throw new RangeError('每段至少提供一个非负整数分钟数')
    }
    total += Math.max(...phase)
    if (!validMinutes(total)) throw new RangeError('耗时超出安全整数范围')
  }
  return total
}

function clockText(total) {
  const hour = Math.floor(total / 60) % 24
  return [hour, total % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function createClockController({ confirmedPhases = () => [] } = {}) {
  return {
    name: 'clock',
    classification: { codeOnly: ['/累计分钟'], coManaged: ['/最近估时'] },
    foregroundHidden: ['/最近估时', '/累计分钟'],
    tick(ctx) {
      // 分段重交会带回已通过的操作。只看本轮提交，不能从上轮存档推断是否报过。
      const writes = ctx.appliedOperations.filter(op => op.path === '/stat_data/最近估时')
      const [op] = writes
      const estimate = writes.length === 1 && op.op === 'replace' && validMinutes(op.value) ? op.value : 0
      const elapsed = Math.max(estimate, minimumMinutes(confirmedPhases(ctx)))
      const start = ctx.baseline.累计分钟
      if (!validMinutes(start) || !validMinutes(start + elapsed)) throw new RangeError('累计分钟无效')
      return { set: { '/累计分钟': start + elapsed } }
    },
    derived: {
      '/天数': {
        deps: ['/累计分钟'],
        compute: ({ get }) => 1 + Math.floor(get('/累计分钟') / minutesPerDay)
      },
      '/当前时间': {
        deps: ['/累计分钟'],
        compute: ({ get }) => clockText(get('/累计分钟'))
      }
    }
  }
}
