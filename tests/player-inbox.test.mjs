import assert from 'node:assert/strict'
import test from 'node:test'
import { registerTurnLifecycleHooks } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'

const insert = { target: 'next-turn', inserted: [{ source: { kind: 'user' } }] }
const remove = { target: 'next-turn', removedCount: 1, inserted: [], outcome: 'canceled' }

function harness(flush, mode = 'story') {
  const handlers = new Map()
  const headerReads = []
  registerTurnLifecycleHooks({
    ctx: { on: (name, fn) => handlers.set(name, fn) },
    backgroundAgentRunner: { owns: id => id === 'background' },
    chatHeaderForSession: async id => {
      headerReads.push(id)
      return mode && { mode }
    },
    sessionStore: { flush },
  })
  const session = { id: 'player' }
  return {
    session, headerReads,
    created: agent => handlers.get('agent/created')({ agent }),
    splice: (data, target = session) => handlers.get('session/event')(target, { type: 'agent/inbox/spliced', data }),
  }
}

test('排队、改文和删除分别刷新宿主会话，同步转插话只刷新最终状态', async () => {
  const flushed = []
  const { session, splice } = harness(target => flushed.push(target))
  await splice(insert)
  await splice({ ...remove, inserted: insert.inserted })
  await splice(remove)
  assert.deepEqual(flushed, [session, session, session])
  const moving = splice(remove)
  splice({ ...insert, target: 'next-step' })
  assert.equal(flushed.length, 3, '先让宿主记录同一操作的两个事件')
  await moving
  assert.equal(flushed.length, 4)
})

test('一个会话正在写盘时，后续变更和其他会话均能触发新的刷新', async () => {
  const flushed = []
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const { session, splice } = harness(target => {
    flushed.push(target)
    if (flushed.length === 1) {
      started.resolve()
      return pending.promise
    }
  }, 'script')
  const first = splice(insert)
  await started.promise
  const other = { id: 'other' }
  await Promise.all([splice(remove), splice(insert, other)])
  pending.resolve()
  await first
  assert.deepEqual(flushed, [session, session, other])
})

test('失败上报给宿主，下一次变更仍能刷新', async () => {
  let attempts = 0
  const { splice } = harness(() => { if (++attempts === 1) throw Error('write failed') })
  await assert.rejects(splice(insert), /write failed/)
  await splice(remove)
  assert.equal(attempts, 2)
})

test('不干预正常入轮、插件消息、后台任务、非游玩会话或无收件箱的旧宿主', async () => {
  const unexpected = () => assert.fail('unexpected flush')
  const { session, created, splice } = harness(unexpected)
  await splice({ target: 'next-turn', removedCount: 1, inserted: [] })
  await splice({ target: 'next-step', inserted: [{ source: { kind: 'plugin' } }] })
  await splice(insert, { id: 'background' })
  await harness(unexpected, 'card').splice(insert)
  await harness(unexpected, null).splice(insert)
  const legacy = { session, cancel() {} }
  const original = legacy.cancel
  await created(legacy)
  assert.equal(legacy.cancel, original)
})

test('新游玩会话排队不再读档，释放时保留队列，主动取消照常处理', async () => {
  const { session, created, headerReads, splice } = harness(async () => {})
  const agent = { session, inbox: { hasPending: false }, cancel: (_, options) => options }
  await created(agent)
  await splice(insert)
  await splice(remove)
  assert.deepEqual(headerReads, ['player'])
  await splice(insert, { id: 'player' })
  assert.deepEqual(headerReads, ['player', 'player'], '重建的会话即使同名也要重新确认')
  assert.deepEqual(agent.cancel({ kind: 'disposed' }), { keepInbox: true })
  assert.equal(agent.cancel({ kind: 'user' }), undefined)
})
