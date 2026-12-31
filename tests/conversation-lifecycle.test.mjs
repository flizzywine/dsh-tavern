import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { createConversationAttemptStore, createConversationHostAdapter, createConversationLifecycleModule, createConversationPrewarmModule, createPlayWorkspaceResolver, formatSessionCreateError } from '../tavern-plugin/src/client/runtime/conversation-lifecycle.js'

test('workspace protection keeps the rejected path and explains how to recover', () => {
  const cause = { rpcError: { code: 'workspace/installation-directory', details: { path: 'C:/DSH/cards' } } }
  const error = formatSessionCreateError(cause)
  assert.match(error.message, /安装目录外/)
  assert.ok(error.message.endsWith(cause.rpcError.details.path))
  assert.equal(error.cause, cause)
  const other = new Error('workspace unavailable')
  assert.equal(formatSessionCreateError(other), other)
})

function attemptStorage() {
  const values = new Map()
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
  return { values, storage }
}

function harness(overrides = {}) {
  const calls = []
  const adapters = {
    archiveCurrent: async function () { calls.push('archive') },
    resolveWorkspace: async function (request) { calls.push('resolve:' + request.kind); return 'workspace-1' },
    connectWorkspace: async function (workspaceId) { calls.push('connect:' + workspaceId); return 'session-1' },
    waitForSession: async function (sessionId) { calls.push('wait:' + sessionId) },
    ensurePreset: async function (sessionId) { calls.push('preset:' + sessionId) },
    createChat: async function (request, sessionId) { calls.push('chat:' + request.targetMode + ':' + sessionId) },
    rememberPending: function (pending) { calls.push('remember:' + pending.sessionId) },
    finishOpen: async function (pending) { calls.push('open:' + pending.sessionId) }
  }
  return { calls, module: createConversationLifecycleModule(Object.assign(adapters, overrides)) }
}

test('数据迁移并留下目录联接后，新游戏使用实际目录的工作区', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-workspace-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data')
  const movedData = path.join(root, 'moved-data')
  const resources = path.join(dataRoot, 'resources')
  await mkdir(resources, { recursive: true })

  const oldWorkspace = { id: 'old-workspace', path: await realpath(resources) }
  const workspaces = new Map([[oldWorkspace.id, oldWorkspace]])
  const registry = {
    get: id => workspaces.get(id),
    async resolveByPath(directory) {
      const canonical = await realpath(directory)
      return [...workspaces.values()].find(workspace => workspace.path === canonical)
    }
  }
  const resourcesRpc = createResourceHandlers({ ctx: { get: () => registry }, dataRoot })
  const resolveWorkspace = createPlayWorkspaceResolver({
    currentWorkspaceId: () => oldWorkspace.id,
    resourceRoot: workspaceId => resourcesRpc.getResourceWorkspace({ workspaceId }),
    async createWorkspace({ path: directory }) {
      const workspace = { id: 'new-workspace', path: await realpath(directory) }
      workspaces.set(workspace.id, workspace)
      return { workspaceId: workspace.id }
    }
  })
  assert.equal(await resolveWorkspace(), oldWorkspace.id)
  assert.equal(workspaces.size, 1)
  await rename(dataRoot, movedData)
  await symlink(movedData, dataRoot, process.platform === 'win32' ? 'junction' : 'dir')

  const { module } = harness({
    resolveWorkspace,
    async connectWorkspace(id) {
      const workspace = workspaces.get(id)
      assert.equal(workspace.path, await realpath(workspace.path), 'host attaches only to the canonical workspace')
      assert.equal(id, 'new-workspace')
      return 'session-1'
    }
  })
  const request = { kind: 'play', targetMode: 'story', card: { path: 'card' } }
  assert.equal((await module.start(request)).sessionId, 'session-1')
  assert.equal(await resolveWorkspace(), 'new-workspace')
  assert.equal(workspaces.get(oldWorkspace.id), oldWorkspace)
})

test('旧系统路径的工作区记录不阻断开新局，回退使用酒馆资源工作区', async () => {
  const dataRoot = 'C:\\Users\\demo\\.dsh-tavern\\profile-data\\tavern\\data'
  const staleWorkspace = {
    id: 'android-workspace',
    path: '/data/data/io.github.flizzywine.dshtavern.bionic/files/t/home/.dsh-tavern/profile-data/tavern/data/resources'
  }
  const workspaces = new Map([[staleWorkspace.id, staleWorkspace]])
  const registry = {
    get: id => workspaces.get(id),
    async resolveByPath(directory) {
      if (directory === staleWorkspace.path) {
        throw new TypeError(`Workspace path is not fully qualified: '${directory}'`)
      }
      return { id: 'existing-workspace', path: directory }
    }
  }
  const resourcesRpc = createResourceHandlers({ ctx: { get: () => registry }, dataRoot })
  assert.deepEqual(await resourcesRpc.getResourceWorkspace({ workspaceId: staleWorkspace.id }), { path: dataRoot + '/resources' })
  assert.deepEqual(await resourcesRpc.getResourceWorkspace({ workspaceId: 'missing-workspace' }), { path: dataRoot + '/resources' })
  assert.deepEqual(await resourcesRpc.getResourceWorkspace(), { path: dataRoot + '/resources' })

  const resolveWorkspace = createPlayWorkspaceResolver({
    currentWorkspaceId: () => staleWorkspace.id,
    resourceRoot: workspaceId => resourcesRpc.getResourceWorkspace({ workspaceId }),
    async createWorkspace({ path: directory }) {
      const workspace = { id: 'resources-workspace', path: directory }
      workspaces.set(workspace.id, workspace)
      return { workspaceId: workspace.id }
    }
  })
  const { calls, module } = harness({ resolveWorkspace })
  const started = await module.start({ kind: 'play', targetMode: 'story', card: { path: 'card' } })
  assert.equal(started.sessionId, 'session-1')
  assert.ok(calls.includes('connect:resources-workspace'))
  assert.equal(workspaces.get('resources-workspace').path, dataRoot + '/resources')
})

test('工作区查询失败时解析器保留原始错误，不再用空 id 重试', async () => {
  const seen = []
  const resolveWorkspace = createPlayWorkspaceResolver({
    currentWorkspaceId: () => 'stale-workspace',
    async resourceRoot(workspaceId) {
      seen.push(workspaceId)
      throw Object.assign(new Error('forbidden'), { status: 403 })
    },
    async createWorkspace({ path: directory }) {
      seen.push('create:' + directory)
      return { workspaceId: 'resources-workspace' }
    }
  })
  await assert.rejects(() => resolveWorkspace(), /forbidden/)
  assert.deepEqual(seen, ['stale-workspace'])
})

test('工作区路径已删除时回退默认资源目录', async () => {
  const dataRoot = 'C:\\Users\\demo\\.dsh-tavern\\profile-data\\tavern\\data'
  const workspace = { id: 'deleted-workspace', path: 'C:\\Users\\demo\\deleted\\resources' }
  const registry = {
    get: id => id === workspace.id ? workspace : undefined,
    async findByMainDirectory() { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }
  }
  const resourcesRpc = createResourceHandlers({ ctx: { get: () => registry }, dataRoot })
  assert.deepEqual(await resourcesRpc.getResourceWorkspace({ workspaceId: workspace.id }), { path: dataRoot + '/resources' })
  const resolvedRegistry = {
    get: id => id === workspace.id ? workspace : undefined,
    async resolveByPath() { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }
  }
  const resolvedRpc = createResourceHandlers({ ctx: { get: () => resolvedRegistry }, dataRoot })
  assert.deepEqual(await resolvedRpc.getResourceWorkspace({ workspaceId: workspace.id }), { path: dataRoot + '/resources' })
})

test('工作区权限错误不回退默认资源目录', async () => {
  const dataRoot = 'C:\\Users\\demo\\.dsh-tavern\\profile-data\\tavern\\data'
  const workspace = { id: 'protected-workspace', path: 'C:\\Users\\demo\\protected\\resources' }
  const registry = {
    get: id => id === workspace.id ? workspace : undefined,
    async findByMainDirectory() { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }) }
  }
  const resourcesRpc = createResourceHandlers({ ctx: { get: () => registry }, dataRoot })
  await assert.rejects(() => resourcesRpc.getResourceWorkspace({ workspaceId: workspace.id }), error => error.code === 'EACCES')
  const resolvedRegistry = {
    get: id => id === workspace.id ? workspace : undefined,
    async resolveByPath() { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }) }
  }
  const resolvedRpc = createResourceHandlers({ ctx: { get: () => resolvedRegistry }, dataRoot })
  await assert.rejects(() => resolvedRpc.getResourceWorkspace({ workspaceId: workspace.id }), error => error.code === 'EACCES')
})

test('开局预览预热不登记默认工作区，取消后也不创建', async () => {
  const created = []
  const resolveWorkspace = createPlayWorkspaceResolver({
    currentWorkspaceId: () => '',
    async resourceRoot() { return { path: '/tavern/data/resources' } },
    async createWorkspace({ path: directory }) {
      created.push(directory)
      return { workspaceId: 'resources-workspace' }
    }
  })
  const prewarm = createConversationPrewarmModule({
    resolveWorkspace: request => resolveWorkspace(request, { allowCreate: false })
  })
  const pending = prewarm.begin({ key: 'card' })
  prewarm.cancel()
  await pending
  assert.deepEqual(created, [])
  assert.equal(await prewarm.claim('card'), '')
  assert.equal(await resolveWorkspace(), 'resources-workspace')
  assert.deepEqual(created, ['/tavern/data/resources'])
})

test('预热按开始时的 workspaceId 解析，不跟随之后切换的当前工作区', async () => {
  const seen = []
  let currentWorkspaceId = 'workspace-a'
  const resolveWorkspace = createPlayWorkspaceResolver({
    currentWorkspaceId: () => currentWorkspaceId,
    async resourceRoot(id) { seen.push(id); return { workspaceId: id } },
    async createWorkspace() { throw new Error('must not create during prewarm') }
  })
  const prewarm = createConversationPrewarmModule({
    resolveWorkspace: request => resolveWorkspace(request, { allowCreate: false, workspaceId: request.workspaceId })
  })
  const pending = prewarm.begin({ key: 'card', sessionId: 'session-a', workspaceId: 'workspace-a' })
  currentWorkspaceId = 'workspace-b'
  assert.equal(await pending, 'workspace-a')
  assert.deepEqual(seen, ['workspace-a'])
  assert.equal(await prewarm.claim('card', { sessionId: 'session-a', workspaceId: 'workspace-a' }), 'workspace-a')
})

test('预热归属变化时丢弃旧结果，避免沿用旧工作区', async () => {
  const prewarm = createConversationPrewarmModule({
    async resolveWorkspace() { return 'workspace-a' }
  })
  await prewarm.begin({ key: 'card', sessionId: 'session-a', workspaceId: 'workspace-a' })
  await assert.rejects(
    () => prewarm.claim('card', { sessionId: 'session-b', workspaceId: 'workspace-b' }),
    error => error.code === 'TAVERN_PREWARM_OWNER_CHANGED'
  )
  assert.equal(await prewarm.claim('card', { sessionId: 'session-a', workspaceId: 'workspace-a' }), '')
})

test('预热 403 后清空会话时丢弃旧结果，不落到默认目录', async () => {
  const prewarm = createConversationPrewarmModule({
    async resolveWorkspace() { throw Object.assign(new Error('forbidden'), { code: 403 }) }
  })
  const pending = prewarm.begin({ key: 'card', sessionId: 'session-a', workspaceId: 'workspace-a' })
  pending.catch(() => {})
  await assert.rejects(
    () => prewarm.claim('card', { sessionId: '', workspaceId: '' }),
    error => error.code === 'TAVERN_PREWARM_OWNER_CHANGED'
  )
})

for (const failed of [false, true]) test(`预热等待期间归属变化后丢弃${failed ? '错误' : '旧工作区'}`, async () => {
  let currentOwner = { sessionId: 'session-a', workspaceId: 'workspace-a' }
  let finishWorkspace
  const prewarm = createConversationPrewarmModule({
    currentOwner: () => currentOwner,
    resolveWorkspace: () => new Promise((resolve, reject) => {
      finishWorkspace = failed ? () => reject(new Error('forbidden')) : () => resolve('workspace-a')
    })
  })
  const pending = prewarm.begin({ key: 'card', sessionId: 'session-a', workspaceId: 'workspace-a' })
  await Promise.resolve()
  const claiming = prewarm.claim('card', { sessionId: 'session-a', workspaceId: 'workspace-a' })
  await Promise.resolve()
  currentOwner = { sessionId: 'session-b', workspaceId: 'workspace-b' }
  finishWorkspace()
  await assert.rejects(() => claiming, error => error.code === 'TAVERN_PREWARM_OWNER_CHANGED')
  if (failed) await assert.rejects(pending, /forbidden/)
  else await pending
})

test('当前会话没有所属工作区时不把列表第一项当默认工作区', () => {
  const host = createConversationHostAdapter({})
  const snapshot = {
    items: [
      { workspaceId: 'android-workspace', path: '/data/data/old/resources', sessionIds: [] },
      { workspaceId: 'windows-workspace', path: 'C:\\Users\\demo\\.dsh-tavern\\profile-data\\tavern\\data\\resources', sessionIds: ['session-windows'] }
    ]
  }
  assert.equal(host.workspaceId(snapshot, 'session-unknown'), '')
  assert.equal(host.workspaceId(snapshot, 'session-windows'), 'windows-workspace')
})

test('开场事件已写入后的刷新重试直接恢复 Chat，不重复选择已锁定 preset', async () => {
  const { storage } = attemptStorage()
  const events = []
  let presetCalls = 0
  let chatCalls = 0
  const request = { kind: 'play', targetMode: 'story', card: { path: 'card' }, openingId: 'primary', userName: '你' }
  const adapters = {
    ensurePreset: async function (sessionId) {
      presetCalls += 1
      events.push('preset:' + sessionId)
      if (presetCalls > 1) throw new Error('agent-preset/locked: This session has already started')
    },
    createChat: async function (_request, sessionId) {
      chatCalls += 1
      events.push('chat:' + sessionId)
      if (chatCalls === 1) throw new Error('开场事件已提交，Chat 标记写入失败')
    }
  }
  const first = harness({ ...adapters, attempts: createConversationAttemptStore(storage) })
  const reloaded = harness({ ...adapters, attempts: createConversationAttemptStore(storage) })

  await assert.rejects(first.module.start(request), /Chat 标记写入失败/)
  const recovered = await reloaded.module.start(request)

  assert.equal(recovered.sessionId, 'session-1')
  assert.equal(presetCalls, 1)
  assert.equal(chatCalls, 2)
  assert.deepEqual(events, ['preset:session-1', 'chat:session-1', 'chat:session-1'])
})

test('旧版失败记录没有 presetReady 时，模式锁定直接进入 Chat 恢复', async () => {
  const { values, storage } = attemptStorage()
  const request = { kind: 'play', targetMode: 'story', card: { path: 'card' }, openingId: 'primary', userName: '你' }
  const key = JSON.stringify([request.kind, request.targetMode, request.card.path, request.openingId, request.userName, request.requestMode, request.task, request.pending])
  const legacy = createConversationAttemptStore(storage)
  legacy.set(key, { sessionId: 'session-1', initialized: false })
  const calls = []
  const { module } = harness({
    attempts: createConversationAttemptStore(storage),
    ensurePreset: async function () { throw new Error('This session has already started') },
    createChat: async function (_request, sessionId) { calls.push('recover:' + sessionId) }
  })

  const recovered = await module.start(request)

  assert.equal(recovered.sessionId, 'session-1')
  assert.deepEqual(calls, ['recover:session-1'])
  assert.equal(values.size, 0)
})

test('刷新页面后可复用失败 Session，打开失败不重复初始化，成功后下次新建', async () => {
  const { values, storage } = attemptStorage()
  const request = { kind: 'play', targetMode: 'story', card: { path: 'card' }, preparationId: 'preview-1' }
  const first = harness({ attempts: createConversationAttemptStore(storage), finishOpen: async () => { throw new Error('打开失败') } })
  await assert.rejects(first.module.start(request), /打开失败/)
  assert.equal(values.size, 1)
  const second = harness({ attempts: createConversationAttemptStore(storage) })
  await second.module.start({ ...request, preparationId: 'preview-2' })
  assert.equal(second.calls.some(item => item.startsWith('connect:') || item.startsWith('chat:')), false)
  assert.equal(values.size, 0)
  await second.module.start(request)
  assert.equal(second.calls.filter(item => item.startsWith('connect:')).length, 1)
})

test('刷新后遇到失效的启动记录时只新建一次，第二次失败会清掉记录', async () => {
  for (const blockingError of [
    { code: 'TAVERN_SESSION_NOT_LISTED', message: 'DSH 会话已不在宿主列表中。' },
    { message: '无法写入 DSH 会话开场白: session-stale' }
  ]) {
    const { values, storage } = attemptStorage()
    const request = { kind: 'play', targetMode: 'story', card: { path: 'card' }, preparedSessionId: 'session-stale' }
    const first = harness({
      attempts: createConversationAttemptStore(storage),
      async createChat() { throw new Error('旧版留下的失败记录') }
    })
    await assert.rejects(first.module.start(request), /旧版留下的失败记录/)

    const waited = []
    const reloaded = harness({
      attempts: createConversationAttemptStore(storage),
      async waitForSession(sessionId) {
        waited.push(sessionId)
        if (blockingError.code) throw Object.assign(new Error(blockingError.message), { code: blockingError.code })
      },
      async createChat(_request, sessionId) {
        if (sessionId === 'session-stale') throw new Error(blockingError.message)
      }
    })
    const retried = reloaded.module.start(request)
    assert.equal(reloaded.module.start(request), retried)
    if (blockingError.code) await assert.rejects(retried, /已清除本次启动记录/)
    else assert.equal((await retried).sessionId, 'session-1')
    assert.deepEqual(waited, ['session-stale', 'session-1'])
    assert.equal(values.size, 0)
    assert.equal(reloaded.calls.filter(call => call.startsWith('connect:')).length, 1)
  }
})

test('connectWorkspace 显式传入 agentPreset: tavern，并在 preset 失效时补充预设名与修复提示', async () => {
  const createCalls = []
  const host = createConversationHostAdapter({
    sessions: {
      async create(opts) {
        createCalls.push(opts)
        return 'session-tavern'
      }
    }
  })
  assert.equal(await host.connectWorkspace('ws-1'), 'session-tavern')
  assert.deepEqual(createCalls, [{ workspaceId: 'ws-1', agentPreset: 'tavern' }])

  const reason = 'command-goal (@deepseek-ai/dsh-command-goal): waiting for goals\ntool-executor-ptc (@deepseek-ai/dsh-tool-executor-ptc): waiting for ptcRuntime'
  const invalidHost = createConversationHostAdapter({
    sessions: {
      async create() {
        throw Object.assign(new Error(`session create failed: agent-preset/invalid: ${reason}`), {
          name: 'SessionCreateError',
          rpcError: { code: 'agent-preset/invalid', message: reason, data: { agentPreset: 'ops-ptc', reason } }
        })
      }
    }
  })

  await assert.rejects(invalidHost.connectWorkspace('ws-1'), error => {
    assert.match(error.message, /agent-preset\/invalid/)
    assert.match(error.message, /失效预设：ops-ptc/)
    assert.match(error.message, /profiles\/tavern\/cordis\.patch\.yml/)
    assert.match(error.message, /agent-preset-registry\.selectedDefault/)
    assert.equal(error.agentPreset, 'ops-ptc')
    return true
  })

  const { module } = harness({ connectWorkspace: id => invalidHost.connectWorkspace(id) })
  await assert.rejects(module.start({ kind: 'play', targetMode: 'story', card: { path: 'card' } }), error => {
    assert.equal(error.message.match(/profiles\/tavern\/cordis\.patch\.yml/g)?.length, 1)
    assert.match(error.message, /失效预设：ops-ptc/)
    return true
  })
})

test('formatSessionCreateError 识别 agent-preset/not-found 并保持非 preset 错误与重复格式化安全', () => {
  const notFound = formatSessionCreateError(new Error('session create failed: agent-preset/not-found: Unknown agent preset: missing-preset'))
  assert.match(notFound.message, /失效预设：missing-preset/)
  assert.match(notFound.message, /profiles\/tavern\/cordis\.patch\.yml/)
  assert.equal(formatSessionCreateError(notFound), notFound)

  const other = new Error('network timeout')
  assert.equal(formatSessionCreateError(other), other)
})
