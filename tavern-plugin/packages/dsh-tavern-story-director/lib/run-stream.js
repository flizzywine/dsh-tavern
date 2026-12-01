const interval = 100

function clip(text, limit) {
  return typeof text === 'string' ? text.slice(0, limit) : ''
}

// Coalesce native frames into snapshots. A slow publish can delay the next
// snapshot, but never queues an unbounded number of obsolete snapshots.
export function createRunStream(initial, publish) {
  const state = { ...initial, text: '', reasoning: '' }
  const blocks = new Map()
  let attempt
  let timer
  let writing
  let dirty = false
  let closed = false

  function schedule() {
    if (closed || timer || writing || !dirty) return
    timer = setTimeout(() => {
      timer = undefined
      dirty = false
      writing = publish({ ...state }).catch(() => {}).finally(() => {
        writing = undefined
        schedule()
      })
    }, interval)
    timer.unref?.()
  }

  function update(patch) {
    if (closed) return
    Object.assign(state, patch)
    dirty = true
    schedule()
  }

  function onProgress(event) {
    if (closed) return
    if (event.type === 'session') {
      const { provider, model } = event.selection ?? {}
      update({ traceSessionId: event.traceSessionId, model: { provider, model } })
      return
    }
    const { frame } = event
    if (frame?.type === 'start') {
      attempt = frame.attemptId
      return
    }
    if (frame?.type !== 'chunk' || frame.attemptId !== attempt || !frame.chunk) return
    const { type, index, text, block, name } = frame.chunk
    if (type === 'tool-call-delta' || (type === 'block-end' && block?.type === 'tool-call')) {
      const tool = name || block?.name
      if (tool === 'tavern_recall_history' && state.toolStatus !== '查阅剧情正文') update({ toolStatus: '查阅剧情正文' })
      if (tool === 'set_guide' && !state.toolStatus) update({ toolStatus: '调用 set_guide' })
      if (tool === 'get_character_design') update({ toolStatus: '查阅人物档案与世界书' })
      if (tool === 'save_character_design') update({ toolStatus: '保存人物档案' })
      if (tool === 'remove_character_design') update({ toolStatus: '删除人物档案' })
      return
    }
    const kind = type === 'block-end' ? block?.type
      : type === 'text-delta' ? 'text' : type === 'reasoning-delta' ? 'reasoning' : ''
    if (kind !== 'text' && kind !== 'reasoning') return
    const key = attempt + ':' + index
    const limit = kind === 'text' ? 1600 : 2400
    const value = type === 'block-end' ? clip(block.text, limit) : clip((blocks.get(key)?.text || '') + clip(text, limit), limit)
    blocks.set(key, { kind, text: value })
    update({ [kind]: clip([...blocks.values()].filter(item => item.kind === kind).map(item => item.text).join('\n\n'), limit) })
  }

  update({})
  return {
    update, onProgress,
    summary() {
      return {
        ...(state.reasoning ? { reasoning: state.reasoning } : {}),
        ...(state.model?.model ? { model: state.model } : {})
      }
    },
    async close() {
      closed = true
      clearTimeout(timer)
      await writing
      await publish(null).catch(() => {})
    }
  }
}
