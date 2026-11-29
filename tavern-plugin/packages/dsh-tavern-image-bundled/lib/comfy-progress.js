import { randomUUID } from 'node:crypto'

// WebSocket completion is a hint to read HTTP history. Progress is per node.
export function createComfyProgress({ connect = (url, headers) => new WebSocket(url, { headers }), onComplete } = {}) {
  let current = null
  let disposed = false

  function close() {
    const previous = current
    current = null
    if (!previous) return
    clearTimeout(previous.timeout)
    try { previous.socket?.close() } catch {}
  }

  function sweep(endpoint, isActive) {
    if (!current) return
    if (endpoint !== current.endpoint) { close(); return }
    for (const [id, { job }] of current.jobs) {
      if (!isActive(job) || job.comfyId !== id || job.controller?.signal.aborted) current.jobs.delete(id)
    }
    if (!current.jobs.size) close()
  }

  function flushCompletion(job) {
    const entry = current?.jobs.get(job.comfyId)
    if (!entry?.completed || entry.job !== job || job.submitting) return
    current.jobs.delete(job.comfyId)
    if (!job.controller?.signal.aborted && ['pending', 'running'].includes(job.state)) onComplete?.(job, job.comfyId)
  }

  function watch(endpoint, headers, job) {
    if (disposed || !endpoint || !job.comfyId) return undefined
    if (current?.endpoint !== endpoint) {
      close()
      const clientId = randomUUID()
      const connection = { endpoint, clientId, jobs: new Map(), socket: null }
      current = connection
      try {
        const url = new URL(endpoint + '/ws')
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        url.searchParams.set('clientId', clientId)
        const socket = connect(url, headers)
        connection.socket = socket
        connection.timeout = setTimeout(() => { try { socket.close() } catch {} }, 5000)
        connection.timeout.unref?.()
        const clearConnectTimeout = () => clearTimeout(connection.timeout)
        socket.addEventListener('open', clearConnectTimeout)
        socket.addEventListener('close', clearConnectTimeout)
        socket.addEventListener('error', clearConnectTimeout)
        socket.addEventListener('message', ({ data }) => {
          if (current !== connection || typeof data !== 'string' || data.length > 4096) return
          let event
          try { event = JSON.parse(data) } catch { return }
          const { prompt_id: id, value, max, node } = event?.data ?? {}
          const entry = connection.jobs.get(id)
          const target = entry?.job
          if (!target || id !== target.comfyId || target.controller?.signal.aborted || !['pending', 'running'].includes(target.state)) return
          if (event.type === 'execution_success' || (event.type === 'executing' && node === null)) {
            entry.completed = true
            flushCompletion(target)
            return
          }
          if (event.type !== 'progress') return
          if (!Number.isFinite(value) || !Number.isFinite(max) || value <= 0 || max <= 0 || value > max) return
          target.percent = Math.max(target.percent || 0, Math.min(99, Math.floor(100 * value / max)))
        })
      } catch { /* A proxy or old runtime can lack WebSocket support. */ }
    }
    current.jobs.set(job.comfyId, { job })
    return current.clientId
  }

  function confirm(job, promptId) {
    // Older ComfyUI servers can replace the caller's provisional prompt ID.
    if (!current || current.jobs.get(job.comfyId)?.job !== job || promptId === job.comfyId) return
    current.jobs.delete(job.comfyId)
    current.jobs.set(promptId, { job })
  }

  return { watch, confirm, flushCompletion, sweep, get active() { return current !== null }, dispose() { disposed = true; close() } }
}
