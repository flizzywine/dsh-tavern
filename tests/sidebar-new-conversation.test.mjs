import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import { readFileSync } from 'node:fs'
import { sourceFunction } from './fixtures/source-function.mjs'
import { createConversationPrewarmModule } from '../tavern-plugin/src/client/runtime/conversation-lifecycle.js'

const source = readFileSync(new URL('../tavern-plugin/src/client/features/sidebar.js', import.meta.url), 'utf8')
function fixture({ failCreate = false, failSend = false, prewarm, current = 'session-a', workspaceId = 'workspace-a' } = {}) {
  let transition = false
  const events = [], errors = [], busy = [], pickerChanges = [], rpcCalls = []
  const context = vm.createContext({
    uiMode: 'play', openingPicker: { openings: [], preparationId: 'preview-old' }, current, workspaceId,
    openingPerformance: { begin: () => ({ measure: (_name, run) => run(), finish() {} }) },
    playStartInProgress: { current: false },
    playPrewarmRef: { current: prewarm || { claim: async () => '' } },
    call: async (method, args) => { rpcCalls.push([method, args]); return {} },
    tavernSessionTransition: {
      begin() { transition = true; events.push('begin') },
      end() { assert.equal(transition, true); transition = false; events.push('end') }
    },
    conversationLifecycle: { async start() {
      assert.equal(transition, true)
      events.push('open')
      if (failCreate) throw new Error('create failed')
      return { sessionId: 'new-game' }
    } },
    props: { async executeSlash(line, sessionId) {
      assert.equal(transition, false, 'scripts must start before the first foreground waits for them')
      assert.equal(sessionId, 'new-game')
      events.push('send')
      if (failSend) throw new Error('send failed')
    } },
    substituteTavernIdentityMacros: text => text,
    // The first send reads the new chat's player name from the live view; without it the
    // start fails before sending at all, which is not what this fixture is about.
    liveTavernView: { getSnapshot: () => ({ view: { playerName: 'Player' } }) },
    setBusy: value => busy.push(value), setError: error => errors.push(error),
    setOpeningPicker(value) { pickerChanges.push(value) },
    window: { localStorage: { setItem() {} } }, console: { info() {}, warn() {} }
  })
  vm.runInContext(sourceFunction(source, 'newConversation'), context)
  return {
    start: text => context.newConversation({ name: 'Fixture' }, 'story', 'primary', 'Player', text),
    startFrom: (from, text) => context.newConversation({ name: 'Fixture' }, 'story', 'primary', 'Player', text, from),
    events, errors, busy, pickerChanges, rpcCalls,
    setOwner(sessionId, nextWorkspaceId) { context.current = sessionId; context.workspaceId = nextWorkspaceId }
  }
}

test('greeting and no-greeting starts release the same transition before an optional first send', async () => {
  for (const message of ['', 'Continue.']) {
    const h = fixture()
    await h.start(message)
    assert.deepEqual(h.events, ['begin', 'open', 'end', ...(message ? ['send'] : [])])
    assert.deepEqual(h.busy, [true, false])
  }
})

test('failed creation and failed first send both release the transition exactly once', async () => {
  for (const options of [{ failCreate: true }, { failSend: true }]) {
    const h = fixture(options)
    await assert.rejects(h.start('Continue.'), options.failCreate ? /create failed/ : /send failed/)
    assert.deepEqual(h.events, ['begin', 'open', 'end', ...(options.failSend ? ['send'] : [])])
    assert.deepEqual(h.busy, [true, false])
    assert.ok(h.errors.at(-1).includes(options.failCreate ? 'create failed' : 'send failed'))
  }
})

test('预热成功后切换会话时丢弃旧结果，不开始新局', async () => {
  let resolveWorkspace
  const prewarm = createConversationPrewarmModule({
    resolveWorkspace: () => new Promise(resolve => { resolveWorkspace = resolve })
  })
  const h = fixture({ prewarm })
  const pending = prewarm.begin({ key: '', sessionId: 'session-a', workspaceId: 'workspace-a' })
  await Promise.resolve()
  resolveWorkspace('workspace-a')
  await pending
  h.setOwner('session-b', 'workspace-b')
  await h.start('')
  assert.equal(h.events.includes('open'), false)
  assert.ok(h.errors.at(-1).includes('重新打开开局预览'))
  assert.ok(h.pickerChanges.includes(null))
  assert.ok(h.rpcCalls.some(([method, args]) => method === 'releaseOpeningPreparation' && args.id === 'preview-old'))
})

test('预热 403 后清空会话时丢弃旧结果，不使用默认工作区', async () => {
  const prewarm = createConversationPrewarmModule({
    async resolveWorkspace() { throw Object.assign(new Error('forbidden'), { code: 403 }) }
  })
  const h = fixture({ prewarm })
  const pending = prewarm.begin({ key: '', sessionId: 'session-a', workspaceId: 'workspace-a' })
  pending.catch(() => {})
  h.setOwner('', '')
  await h.start('')
  assert.equal(h.events.includes('open'), false)
  assert.ok(h.errors.at(-1).includes('重新打开开局预览'))
  assert.ok(h.pickerChanges.includes(null))
  assert.ok(h.rpcCalls.some(([method, args]) => method === 'releaseOpeningPreparation' && args.id === 'preview-old'))
})

test('预热失败时保留原始错误，不开始新局', async () => {
  const prewarm = createConversationPrewarmModule({
    async resolveWorkspace() { throw Object.assign(new Error('forbidden'), { code: 403 }) }
  })
  const h = fixture({ prewarm })
  const pending = prewarm.begin({ key: '', sessionId: 'session-a', workspaceId: 'workspace-a' })
  pending.catch(() => {})
  await h.start('')
  assert.equal(h.events.includes('open'), false)
  assert.ok(h.errors.at(-1).includes('forbidden'))
  await h.start('')
  assert.equal(h.events.includes('open'), false)
  assert.ok(h.errors.at(-1).includes('forbidden'))
})

test('并行确认等待同一项预热，只启动一次新局', async () => {
  let resolveWorkspace
  const prewarm = createConversationPrewarmModule({
    resolveWorkspace: () => new Promise(resolve => { resolveWorkspace = resolve })
  })
  const h = fixture({ prewarm })
  prewarm.begin({ key: '', sessionId: 'session-a', workspaceId: 'workspace-a' })
  const first = h.start('')
  await h.start('')
  assert.deepEqual(h.events, ['begin'])
  resolveWorkspace('workspace-a')
  await first
  assert.deepEqual(h.events, ['begin', 'open', 'end'])
})

test('from 开局归属变化时同时释放舞台与侧栏旧预览的准备页', async () => {
  const prewarm = createConversationPrewarmModule({
    async resolveWorkspace() { return 'workspace-a' }
  })
  const h = fixture({ prewarm })
  await prewarm.begin({ key: '', sessionId: 'session-a', workspaceId: 'workspace-a' })
  h.setOwner('session-b', 'workspace-b')
  await assert.rejects(() => h.startFrom({ preparationId: 'from-stage' }, ''), /重新打开开局预览/)
  const released = h.rpcCalls
    .filter(([method]) => method === 'releaseOpeningPreparation')
    .map(([, args]) => args.id)
    .sort()
  assert.deepEqual(released, ['from-stage', 'preview-old'])
})

test('正常侧栏重开游玩会话也调用 ensureOpening，即使宿主 blank 为 false 且预览有消息', async () => {
  const calls = []
  const context = vm.createContext({
    AbortController, savedOpenRef: { current: null }, sidebarStartupHandled: false,
    summaries: { 's1': { blank: false } },
    isPlayMode: mode => mode === 'story',
    openSessionWhenReady: async id => { calls.push(['open', id]) },
    call: async (method, args) => { calls.push([method, args.sessionId]) },
    liveTavernView: { invalidate() {} }
  })
  vm.runInContext(sourceFunction(source, 'openSavedConversation'), context)
  await context.openSavedConversation({ sessionId: 's1', mode: 'story', preview: { messageCount: 1 } })
  assert.deepEqual(calls, [['ensureOpening', 's1'], ['open', 's1'], ['ensureOpening', 's1']])
})

test('opening recovery failing before selection does not prevent a normal history open', async () => {
  const calls = []
  const context = vm.createContext({
    AbortController, savedOpenRef: { current: null }, sidebarStartupHandled: false,
    summaries: { s1: { blank: false } },
    isPlayMode: mode => mode === 'story',
    openSessionWhenReady: async id => { calls.push(['open', id]) },
    call: async method => { calls.push([method]); throw new Error('opening RPC unavailable') },
  })
  vm.runInContext(sourceFunction(source, 'openSavedConversation'), context)
  await assert.rejects(context.openSavedConversation({ sessionId: 's1', mode: 'story', preview: { messageCount: 1 } }),
    /opening RPC unavailable/)
  assert.deepEqual(calls, [['ensureOpening'], ['open', 's1']])
})

test('a slow opening recovery cannot replace a more recently selected history item', async () => {
  let release
  const opened = []
  const context = vm.createContext({
    AbortController, savedOpenRef: { current: null }, sidebarStartupHandled: false,
    summaries: {}, isPlayMode: () => true,
    async openSessionWhenReady(id, signal) { signal.throwIfAborted(); opened.push(id) },
    call: (_method, { sessionId }) => sessionId === 's1' ? new Promise(resolve => { release = resolve }) : Promise.resolve(),
    liveTavernView: { invalidate() {} }
  })
  vm.runInContext(sourceFunction(source, 'openSavedConversation'), context)
  const first = context.openSavedConversation({ sessionId: 's1', mode: 'story', preview: { messageCount: 1 } })
  await context.openSavedConversation({ sessionId: 's2', mode: 'story', preview: { messageCount: 1 } })
  release()
  await assert.rejects(first, { name: 'AbortError' })
  assert.deepEqual(opened, ['s2'])
})
