import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parseDebugPrefix } from './debug-prefix.js'

const stale = () => new Error('行动前的剧情或变量已变化，请刷新后重新确认')
const version = chat => chat && JSON.stringify([chat.id, chat.cardPath, chat.timeline?.branchId, chat.timeline?.revision, chat.tavernHelperLifecycleRevision || 0])
const actionInput = ({ text, message = '', actionOffset }) => {
  if (actionOffset !== undefined) return (message.slice(0, actionOffset) + text + message.slice(actionOffset)).trim()
  return message ? text + '\n\n' + message : text
}
const receipt = action => ({ ok: true, requestId: action.requestId, text: actionInput(action), data: structuredClone(action.data) })

// Only a live admission can associate a native request with a validated action.
// The committed reply, never a parsed player/model message, owns its replay data.
export function createPlayerActions({ read, readHeader = read, prepare, prompt, timeout = 600000 }) {
  const pending = new Map()
  function submit({ sessionId, plugin, name, payload, requestId, message = '', actionOffset }) {
    if (![sessionId, plugin, name, requestId].every(s => typeof s === 'string' && s.trim() && s.length <= 256)) throw new Error('行动缺少有效的游戏、插件、名称或请求号')
    if (typeof message !== 'string' || message.length > 65536) throw new Error('附带的玩家回应无效或过长')
    const inline = actionOffset !== undefined
    if (inline && (!Number.isInteger(actionOffset) || actionOffset < 0 || actionOffset > message.length)) throw new Error('待发行动的插入位置无效')
    if (!inline) message = message.trim()
    const encoded = JSON.stringify(inline ? [plugin, name, payload, message, actionOffset]
      : message ? [plugin, name, payload, message] : [plugin, name, payload])
    if (encoded.length > 65536) throw new Error('行动参数过长')
    const digest = createHash('sha256').update(encoded).digest('hex')
    const active = pending.get(sessionId)
    if (active) {
      if (active.requestId === requestId && active.digest === digest) return active.promise
      throw new Error('本局已有行动正在提交，请等待结果')
    }
    const job = { requestId, digest, nativeId: 'player-action:' + randomUUID() }
    pending.set(sessionId, job)
    job.promise = run().finally(() => pending.delete(sessionId))
    return job.promise

    async function run() {
      const before = await read(sessionId, requestId)
      if (!before) throw new Error('游戏不存在')
      const prior = before.messages.findLast(m => m.role === 'assistant' && m.playerAction?.requestId === requestId)?.playerAction
      if (prior) {
        if (prior.digest !== digest) throw new Error('此行动请求号已经用于其他内容')
        return receipt(prior)
      }
      job.version = version(before)
      const { result, variables, current } = await prepare({ gameId: sessionId, owner: plugin, name, payload, requestId })
      const text = result?.text?.trim(), promptText = result?.prompt?.trim()
      if (!text || !promptText || parseDebugPrefix(text).active || result.data === undefined) throw new Error('插件返回了无效的行动结果')
      const saved = JSON.stringify({ owner: plugin, name, requestId, digest, text, prompt: promptText, data: result.data,
        ...(message ? { message } : {}), ...(inline ? { actionOffset } : {}) })
      if (saved.length > 131072) throw new Error('行动结果过长')
      job.action = JSON.parse(saved)
      job.variables = variables
      job.current = current
      if (!current() || job.version !== version(await readHeader(sessionId))) throw stale()
      // SessionController acknowledges enqueue only. Complete after the chat write.
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => job.fail(new Error('行动确认超时，请用同一请求号重试')), timeout)
        job.fail = error => { clearTimeout(timer); reject(error) }
        job.done = () => { clearTimeout(timer); resolve(receipt(job.action)) }
        Promise.resolve().then(() => prompt(sessionId, job.nativeId, actionInput(job.action))).catch(job.fail)
      })
    }
  }

  function actionFor(input, chat, previousVariables, committing = false) {
    if (typeof input.requestId !== 'string' || !input.requestId.startsWith('player-action:')) return null
    const job = pending.get(input.sessionId)
    if (job && job.nativeId === input.requestId && !committing) job.turn = input.turn
    if (!job?.action || job.nativeId !== input.requestId || !job.current() || actionInput(job.action) !== input.userText?.trim()
      || input.incomplete || input.adopt || job.version !== version(chat)
      || (committing && job.variables && !isDeepStrictEqual(job.variables.stat_data, previousVariables?.stat_data))) throw stale()
    return structuredClone(job.action)
  }

  function finish(input, error) {
    const job = pending.get(input.sessionId)
    if (!job || !(job.nativeId === input.requestId || (!input.requestId && job.turn && job.turn === input.turn && error))) return
    if (error) job.fail(error)
    else job.done()
  }
  return { submit, actionFor, finish }
}
