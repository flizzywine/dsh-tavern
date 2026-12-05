export function limitConcurrency(limit) {
  const waiting = []
  let active = 0
  function startNext() {
    if (active >= limit || !waiting.length) return
    const { work, resolve, reject } = waiting.shift()
    active++
    Promise.resolve().then(work).then(resolve, reject).finally(() => {
      active--
      startNext()
    })
  }
  return work => new Promise((resolve, reject) => {
    waiting.push({ work, resolve, reject })
    startNext()
  })
}
