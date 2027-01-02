// Background tasks keep their own silence bound; the foreground stream has none (upstream 23b87dfa0).
export const BACKGROUND_IDLE_MS = 300000

export class BackgroundSessionStop extends Error {
  constructor() {
    super('后台会话已停止')
    this.name = 'AbortError'
  }
}

/** Model liveness is measured from actual output, never UI heartbeats. */
export function createBackgroundProgress({idleMs=BACKGROUND_IDLE_MS, now=Date.now, onCancel=()=>{}}={}) {
  const effectiveIdleMs=Number.isFinite(Number(idleMs)) && Number(idleMs)>0 ? Number(idleMs) : BACKGROUND_IDLE_MS
  const controller=new AbortController(), startedAt=now()
  let phase='preparing', lastProgressAt=startedAt, firstProgressAt=0, timer, attempt, closed=false, failure
  let attempts=0, frameCount=0, validChunkCount=0, emptyChunkCount=0, textChars=0, reasoningChars=0, toolCallDeltaChars=0, lastChunkType=''
  let reject
  const interrupted=new Promise((_,no)=>{reject=no}); interrupted.catch(()=>{})
  function diagnostics() {
    const ts=now()
    return {
      phase, startedAt, firstProgressAt, lastProgressAt,
      elapsedMs:Math.max(0,ts-startedAt),
      idleMs:Math.max(0,ts-lastProgressAt),
      idleTimeoutMs:effectiveIdleMs,
      attempts, frameCount, validChunkCount, emptyChunkCount,
      textChars, reasoningChars, toolCallDeltaChars, lastChunkType
    }
  }
  function stop(error) {
    if(closed || failure) return
    failure=error; clearTimeout(timer); controller.abort(error)
    reject(error)
    try { onCancel() } catch { /* The caller still receives the interruption. */ }
  }
  function arm() {
    clearTimeout(timer)
    if(closed || failure || phase!=='model') return
    timer=setTimeout(()=>stop(Object.assign(new Error('后台模型连续 '+Math.ceil(effectiveIdleMs/1000)+' 秒没有有效输出，已停止等待。已生成的正文保留，请检查 API 或切换模型后重试。'),{code:'BACKGROUND_MODEL_IDLE_TIMEOUT',diagnostics:diagnostics()})),Math.max(0,lastProgressAt+effectiveIdleMs-now()))
    timer.unref?.()
  }
  return {
    signal:controller.signal,
    frame(frame) {
      if(closed || failure) return
      if(frame.type==='start') {attempt=frame.attemptId;attempts++;if(phase!=='model') lastProgressAt=now();phase='model';arm();return}
      if(frame.attemptId!==attempt) return
      if(frame.type==='end') {phase='tool';clearTimeout(timer);return}
      const c=frame.chunk
      if(frame.type==='chunk' && c) {
        frameCount++
        if(typeof c.type==='string') lastChunkType=c.type
        let valid=false
        if(c.type==='text-delta' && typeof c.text==='string') {
          if(c.text.trim()) { valid=true; textChars+=c.text.length } else emptyChunkCount++
        } else if(c.type==='reasoning-delta' && typeof c.text==='string') {
          if(c.text.trim()) { valid=true; reasoningChars+=c.text.length } else emptyChunkCount++
        } else if(c.type==='tool-call-delta' && typeof c.argumentsDelta==='string') {
          if(c.argumentsDelta.trim()) { valid=true; toolCallDeltaChars+=c.argumentsDelta.length } else emptyChunkCount++
        } else if(c.type==='block-end' && (c.block?.text?.trim() || c.block?.type==='tool-call')) {
          valid=true
        }
        if(valid) {
          validChunkCount++
          const ts=now()
          if(!firstProgressAt) firstProgressAt=ts
          lastProgressAt=ts
          arm()
        }
      }
    },
    snapshot:()=>({phase,startedAt,lastProgressAt,idleTimeoutMs:effectiveIdleMs,diagnostics:diagnostics()}),
    wait:promise=>Promise.race([promise,interrupted]),
    cancel:()=>stop(Object.assign(new Error('后台任务已停止；已生成的正文保留，可重新结算。'),{code:'BACKGROUND_CANCELLED'})),
    dispose(){closed=true;clearTimeout(timer)}
  }
}
