// Gate a real write at a chosen point without relying on timing or delays.
export function pauseWorldbookWrite() {
  const entered = Promise.withResolvers()
  const resumed = Promise.withResolvers()
  return {
    entered: entered.promise,
    resume: resumed.resolve,
    async pause() {
      entered.resolve()
      await resumed.promise
    },
  }
}

export function failWorldbookPromotion(promote, file, phase) {
  let armed = false
  function fail() {
    armed = false
    throw Object.assign(new Error('injected worldbook file promotion failure'), { code: 'EIO' })
  }
  return {
    arm() { armed = true },
    async promoteFile(from, to) {
      const failThisWrite = armed && to === file
      if (failThisWrite && phase === 'before') fail()
      await promote(from, to)
      if (failThisWrite && phase === 'after') fail()
    },
  }
}
