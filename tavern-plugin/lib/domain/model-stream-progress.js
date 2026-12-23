// Observe transport timing and honor explicit cancellation. Provider silence has
// no Tavern deadline: queued requests and hidden reasoning can exceed 90 seconds.
// Background tasks keep their own independent liveness policy.
export function createModelStreamProgress({signal, now = Date.now} = {}) {
  const startedAt = now()
  let lastProgressAt = startedAt, firstOutputAt = null, phase = 'admission', failure
  const pendingReads = new Set()
  function interrupt(error) {
    if (failure) return
    failure = error
    for (const reject of pendingReads) reject(error)
    pendingReads.clear()
  }
  const abort = () => interrupt(Object.assign(new Error('模型请求已停止，未完成内容保留。'), {code:'MODEL_STREAM_ABORTED', phase}))
  signal?.addEventListener('abort', abort, {once:true})
  if (signal?.aborted) abort()
  async function wait(promise) {
    // Racing every chunk against the same pending promise keeps the settled
    // races (and their chunks) reachable until the model stream ends.
    let rejectRead
    try {
      return await new Promise((resolve, reject) => {
        rejectRead = reject
        Promise.resolve(promise).then(resolve, reject)
        if (failure) reject(failure)
        else pendingReads.add(rejectRead)
      })
    } finally {
      pendingReads.delete(rejectRead)
    }
  }
  return {
    wait,
    provider() {phase = 'provider'; lastProgressAt = now()},
    chunk(chunk) {
      if ((['text-delta', 'reasoning-delta'].includes(chunk?.type) && chunk.text?.trim()) ||
        (chunk?.type === 'tool-call-delta' && chunk.argumentsDelta?.trim()) ||
        (chunk?.type === 'block-end' && (chunk.block?.text?.trim() || chunk.block?.type === 'tool-call'))) {
        firstOutputAt ??= now(); lastProgressAt = now()
      }
    },
    snapshot: () => ({phase, startedAt, firstOutputAt, lastProgressAt, idleTimeoutMs:null, interruption:failure?.code || null}),
    dispose() {signal?.removeEventListener('abort', abort)}
  }
}
