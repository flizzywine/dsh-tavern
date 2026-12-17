import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'

const source = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

function loadClient() {
  let descriptor
  const sandbox = { window: { __ModuleLoader__: { load(value) { descriptor = value } } }, console }
  vm.runInNewContext(source, sandbox)
  return descriptor.factory(function () { return {} })
}

const client = loadClient()

function host2020() {
  const rows = {
    'session-main': { id: 'session-main', blank: false, retainedBy: Object.freeze(Object.assign(Object.create(null), { mainView: 1 })) },
    'session-blank': { id: 'session-blank', blank: true, retainedBy: Object.freeze(Object.create(null)) },
  }
  const bindings = new Map()
  const retained = []
  const retainedOptions = []
  const opened = []
  let cleared = 0
  return {
    opened,
    rows,
    retained,
    retainedOptions,
    get cleared() { return cleared },
    sessions: {
      list: {
        getSnapshot() {
          return { phase: 'ready', ids: Object.keys(rows), byId: rows, projectionsBySession: {} }
        },
      },
      binding(id) { return bindings.get(id) },
      scope(id) { return { id } },
      create() { return Promise.resolve({ ok: true, value: { sessionId: 'session-created' } }) },
      fork() { return Promise.resolve({ ok: true, value: { sessionId: 'session-forked' } }) },
      retain(target, options) {
        retained.push([target, options && options.source])
        retainedOptions.push(options ? { source: options.source, facets: options.facets ? { ...options.facets } : undefined } : options)
        if (rows[target] === undefined) throw new Error('sessions.retain: unknown session ' + target)
        bindings.set(target, { sessionId: target, session: {} })
        return { sessionId: target, release() { bindings.delete(target) } }
      },
      subagentAddress() { return undefined },
    },
    uiWorkspace: {
      openSession(id) { opened.push(id) },
      clearMain() { cleared += 1 },
    },
  }
}

test('uiWorkspace 缺失时 open() 退化为 retain，未知会话错误冒泡给 recovery 判定', async function () {
  const host = host2020()
  const compat = client.createSessionCompat(host.sessions, null)
  await compat.open('session-blank')
  assert.deepEqual(host.retained, [['session-blank', 'tavern']])
  assert.deepEqual(host.retainedOptions[0]?.facets, { conversation: true })
  assert.equal(compat.binding('session-blank').sessionId, 'session-blank')
  // 0.2.0 的 sessions.retain 对未列清单 id 抛错；recovery 的 isUnknownSession 据此走 wait 重试。
  // open() 现在会先尝试刷新基线再打开，所以错误以 rejection 形式出现。
  await assert.rejects(function () { return compat.open('session-ghost') }, /sessions\.retain: unknown session session-ghost/)
  assert.equal(host.retained.length, 2)
})

test('切换前先 retain 上一个主会话，热返回窗口内不销毁事件流', async function (t) {
  const host = host2020()
  const compat = client.createSessionCompat(host.sessions, host.uiWorkspace)
  t.after(function () { compat.disposeRecentRetention() })
  await compat.open('session-blank')
  assert.deepEqual(host.retained, [['session-main', 'tavern:recent']])
  assert.deepEqual(host.retainedOptions[0]?.facets, { conversation: true })
  assert.deepEqual(host.opened, ['session-blank'])
  assert.equal(host.sessions.binding('session-main').sessionId, 'session-main')
  compat.disposeRecentRetention()
  assert.equal(host.sessions.binding('session-main'), undefined, '保留期结束后释放原生引用')
})

// 真实故障：点「开始新游戏」→ create() 只写入 placeholder 行，scope 尚未 retain。
// 旧适配器只读 scope，wait() 必然 8 秒超时（session-110820bb-... 即此路径）。
test('sessionListAdapters：新建但未 retain 的会话立即就绪（修复列表同步超时）', async function (t) {
  const host = host2020()
  // 模拟 create 之后：会话已进列表，但没有 scope。
  host.rows['session-fresh'] = {
    id: 'session-fresh', blank: true, updatedAt: 1,
    retainedBy: Object.freeze(Object.create(null)),
  }
  const compat = client.createSessionCompat(host.sessions, host.uiWorkspace)
  t.after(function () { compat.disposeRecentRetention() })
  const adapters = client.sessionListAdapters(compat)
  const recovery = client.createSessionListRecoveryModule(adapters)

  assert.ok(adapters.summary('session-fresh'), 'placeholder 行应可读')
  assert.equal(adapters.binding('session-fresh').id, 'session-fresh', '未 retain 时 binding 以列表行兜底')
  assert.equal(recovery.ready('session-fresh'), true)
  await recovery.wait('session-fresh')

  // 真正打开时才 materialize scope，并保留真实 binding 语义。
  await recovery.open('session-fresh')
  assert.deepEqual(host.opened, ['session-fresh'])
  assert.equal(typeof compat.binding('session-fresh'), 'undefined', '未 retain 时真 binding 仍为空')
})

test('从宿主原生会话栏切离仍在后台生成的会话时自动补挂 tavern:recent', async function (t) {
  const host = host2020()
  const listeners = new Set()
  host.rows['session-main'] = {
    id: 'session-main', blank: false, running: true,
    retainedBy: Object.freeze(Object.assign(Object.create(null), { mainView: 1 }))
  }
  host.sessions.list.subscribe = function (listener) {
    listeners.add(listener)
    return function () { listeners.delete(listener) }
  }
  const compat = client.createSessionCompat(host.sessions, host.uiWorkspace)
  t.after(function () { compat.disposeRecentRetention() })

  // 模拟玩家从宿主原生侧栏直接切换到 session-blank（不经过 compat.open）
  host.rows['session-main'] = {
    id: 'session-main', blank: false, running: true,
    retainedBy: Object.freeze(Object.create(null))
  }
  host.rows['session-blank'] = {
    id: 'session-blank', blank: true, running: false,
    retainedBy: Object.freeze(Object.assign(Object.create(null), { mainView: 1 }))
  }
  for (const listener of listeners) listener()

  assert.deepEqual(host.retained, [['session-main', 'tavern:recent']], '后台生成中的会话切走后应自动保活事件流')
})

// 真实故障：点旧存档时宿主列表基线尚未返回，replaceMain 的 retain 同步抛
// 「sessions.retain: unknown session」。recovery 的 refresh 是 single-flight，
// 轮询拉不回新基线，8 秒后必然超时。open() 因此先补拉一次基线再打开。

test('已移除或标记 removed 的会话不会被 tavern:recent 继续保活，且列表移除时立即释放句柄', async function (t) {
  const host = host2020()
  const listeners = new Set()
  const released = []
  const sessionSnapshots = {
    'session-main': { running: false, removed: false },
    'session-blank': { running: false, removed: false },
  }
  host.sessions.list.subscribe = function (listener) {
    listeners.add(listener)
    return function () { listeners.delete(listener) }
  }
  const origRetain = host.sessions.retain
  host.sessions.retain = function (target, options) {
    const handle = origRetain(target, options)
    const binding = host.sessions.binding(target)
    if (binding) {
      binding.session = { getSnapshot: () => sessionSnapshots[target] || { running: false, removed: false } }
    }
    return {
      sessionId: target,
      release() {
        released.push(target)
        handle.release()
      }
    }
  }
  const compat = client.createSessionCompat(host.sessions, host.uiWorkspace)
  t.after(function () { compat.disposeRecentRetention() })

  // 先切换到 session-blank，session-main 进入 tavern:recent 保活。
  await compat.open('session-blank')
  assert.deepEqual(host.retained, [['session-main', 'tavern:recent']])
  assert.deepEqual(host.retainedOptions[0]?.facets, { conversation: true })

  // 宿主广播 api-session/removed：session-main 从列表移出并标记 removed = true。
  sessionSnapshots['session-main'] = { running: false, removed: true }
  delete host.rows['session-main']
  for (const listener of listeners) listener()

  assert.deepEqual(released, ['session-main'], '会话移出列表或 removed 后应立即释放 tavern:recent 引用')
  assert.equal(host.sessions.binding('session-main'), undefined)

  // 再次尝试 hold 已标记 removed 的会话也不会被重新 retain。
  host.rows['session-main'] = {
    id: 'session-main', blank: false,
    retainedBy: Object.freeze(Object.create(null)),
  }
  const origBinding = host.sessions.binding
  host.sessions.binding = id => id === 'session-main'
    ? { sessionId: id, session: { getSnapshot: () => ({ running: false, removed: true }) } }
    : origBinding(id)
  compat.holdRecent('session-main')
  assert.equal(host.retained.length, 1, '已标记 removed 的会话不应再次被 retain')
})

test('status-panel、tavern-presentation 与 story-transcript-list 均使用 tavernMainSessionId 读取当前会话', async () => {
  const { readFile } = await import('node:fs/promises')
  const files = [
    '../tavern-plugin/src/client/status-panel.js',
    '../tavern-plugin/src/client/tavern-presentation.js',
    '../tavern-plugin/src/client/features/story-transcript-list.js',
  ]
  for (const rel of files) {
    const source = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.match(source, /tavernMainSessionId\(/, `${rel} 应通过 tavernMainSessionId 解析主会话`)
  }
})
