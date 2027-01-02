import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from './fixtures/client-vm.mjs'
import { sourceFunction } from './fixtures/source-function.mjs'
const source = await readClientSource()

function blankFixture(options = {}) {
  const calls = []
  const errors = []
  const ctx = vm.createContext({
    workspaceId: options.workspaceId ?? 'workspace-play',
    playWorkspaceIdRef: { current: options.prewarmWorkspaceId ?? '' },
    props: {
      conversationHost: {
        connectWorkspace: options.create
          ? id => options.create(id, calls)
          : async id => { calls.push(['connect', id]); return 'blank-session' },
      },
      sessions: { clear() { calls.push(['clear']) } },
    },
    openSessionWhenReady: async id => { calls.push(['open', id]) },
    setError: message => { errors.push(message) },
  })
  vm.runInContext(sourceFunction(source, 'openBlankConversation'), ctx)
  return { ctx, calls, errors }
}

const deletionHandlers = ['changeConversationArchive', 'leaveUnavailableConversation', 'removeChat', 'deleteConversation',
  'archiveSelectedConversations', 'deleteSelectedConversations'].map(name => sourceFunction(source, name)).join('\n')

function deleteFixture({ archive, deleteChats, askConfirm } = {}) {
  const calls = []
  const errors = []
  const confirms = []
  let openSessionId = 'session-open'
  const ctx = vm.createContext({
    current: 'session-open',
    activeHistory: [],
    archivedHistory: [],
    archivedSessions: new Set(),
    selectedChats: [],
    get selectedChatSet() { return new Set(this.selectedChats) },
    busy: false,
    setMenuSession() {}, setBusy() {}, setDeleteNotice() {},
    setError: message => errors.push(message),
    setSelectedChats: ids => { ctx.selectedChats = ids },
    tavernMainSessionId: () => openSessionId,
    askConfirm: async (message, options) => {
      confirms.push({ message, options })
      return askConfirm ? await askConfirm(message, options) : true
    },
    rpc: async (method, args) => {
      calls.push([method])
      if (method === 'deleteChats' && deleteChats) await deleteChats(args.chatIds, id => { openSessionId = id })
      return { results: args.chatIds.map(chatId => ({ chatId, ok: true })) }
    },
    props: {
      archiveSession: async (id, options) => {
        calls.push(options !== undefined ? ['archive', id, options] : ['archive', id])
        await archive?.(id, options)
      },
      sessions: { clear() { calls.push(['clear']) } },
    },
    isMissingSessionArchiveError: () => false,
    openSessionWhenReady: async id => { calls.push(['open', id]) },
    openBlankConversation: async () => { calls.push(['blank']) },
    openPicker: () => { calls.push(['picker']) },
    tavernSessionRetention: { discard(id) { calls.push(['discard browser resources', id]) } },
    refresh: async () => {},
  })
  // deleteTavernChats and the removal marks it keeps, shared by every deletion path
  vm.runInContext(source.slice(source.indexOf('const ARCHIVE_CONCURRENCY'), source.indexOf('function tavernCardPathKey')), ctx)
  vm.runInContext(deletionHandlers, ctx)
  return { ctx, calls, errors, confirms }
}

const currentItem = { sessionId: 'session-open', chatId: 'chat-1', cardName: '测试卡' }
const nextItem = { sessionId: 'session-next', chatId: 'chat-2', cardName: '另一张卡' }

test('删掉当前仅剩的对话时回到空白会话，而不是只清空主视图', async () => {
  const { ctx, calls } = deleteFixture()
  await ctx.deleteConversation(currentItem, '测试对话')
  assert.deepEqual(calls, [['prepareDeleteChats'], ['archive', 'session-open'], ['deleteChats'], ['discard browser resources', 'session-open'], ['clear'], ['blank'], ['picker']])
})

test('归档当前对话后切到仍在历史中的对话', async () => {
  const { ctx, calls } = deleteFixture()
  ctx.activeHistory = [currentItem, nextItem]
  await ctx.changeConversationArchive(currentItem, true)
  assert.deepEqual(calls, [['archive', 'session-open'], ['clear'], ['open', 'session-next']])
})

test('批量归档部分失败时，当前对话继续显示，失败项可重试', async () => {
  const { ctx, calls, errors } = deleteFixture({ archive(id) { if (id === currentItem.sessionId) throw new Error('归档失败') } })
  ctx.activeHistory = [currentItem, nextItem]
  ctx.selectedChats = [currentItem.chatId, nextItem.chatId]
  await ctx.archiveSelectedConversations(true)
  assert.deepEqual(calls, [['archive', 'session-open'], ['archive', 'session-next']])
  assert.deepEqual(Array.from(ctx.selectedChats), [currentItem.chatId])
  assert.match(errors.at(-1), /测试卡：归档失败/)
})

test('批量删除时归档失败的对话仍可作为下一局', async () => {
  const { ctx, calls, errors } = deleteFixture({ archive(id) { if (id === nextItem.sessionId) throw new Error('归档失败') } })
  const items = [currentItem, nextItem]
  ctx.activeHistory = items
  ctx.selectedChats = items.map(item => item.chatId)
  await ctx.deleteSelectedConversations(items)
  assert.deepEqual(calls, [['prepareDeleteChats'], ['archive', 'session-open'], ['archive', 'session-next'], ['deleteChats'], ['discard browser resources', 'session-open'], ['clear'], ['open', 'session-next']])
  assert.deepEqual(Array.from(ctx.selectedChats), [nextItem.chatId])
  assert.match(errors.at(-1), /另一张卡：归档失败/)
})

test('当前对话已归档但删除请求失败时，切到下一局并显示失败原因', async () => {
  const { ctx, calls, errors } = deleteFixture({ deleteChats() { throw new Error('删除超时') } })
  ctx.activeHistory = [currentItem, nextItem]
  await ctx.deleteConversation(currentItem, '测试对话')
  assert.deepEqual(calls, [['prepareDeleteChats'], ['archive', 'session-open'], ['deleteChats'], ['clear'], ['open', 'session-next']])
  assert.equal(errors.at(-1), '删除超时')
})

test('删除期间已切到其他对话时，保留当前主视图', async () => {
  const { ctx, calls } = deleteFixture({ deleteChats(_, switchTo) { switchTo(nextItem.sessionId) } })
  ctx.activeHistory = [currentItem, nextItem]
  await ctx.deleteConversation(currentItem, '测试对话')
  assert.deepEqual(calls, [['prepareDeleteChats'], ['archive', 'session-open'], ['deleteChats'], ['discard browser resources', 'session-open']])
})

test('归档运行中会话遇 workspace/session-active 弹出确认框：取消保持运行不归档，确认带 stopActivity:true 归档', async () => {
  const activeError = () => Object.assign(new Error('Session has active work'), {
    name: 'WorkspaceArchiveError',
    rpcError: { code: 'workspace/session-active' },
  })

  // 1) 单局归档取消
  const singleCancel = deleteFixture({
    askConfirm: async () => false,
    archive(_id, options) { if (!options?.stopActivity) throw activeError() },
  })
  singleCancel.ctx.activeHistory = [currentItem, nextItem]
  await singleCancel.ctx.changeConversationArchive(currentItem, true)
  assert.equal(singleCancel.confirms.length, 1)
  assert.match(singleCancel.confirms[0].message, /运行中的任务/)
  assert.match(singleCancel.confirms[0].message, /仅归档/)
  assert.match(singleCancel.confirms[0].message, /完整保留/)
  assert.deepEqual(singleCancel.calls, [['archive', 'session-open']])
  assert.deepEqual(singleCancel.errors.filter(Boolean), [])

  // 2) 单局归档确认
  const singleConfirm = deleteFixture({
    askConfirm: async () => true,
    archive(_id, options) { if (!options?.stopActivity) throw activeError() },
  })
  singleConfirm.ctx.activeHistory = [currentItem, nextItem]
  await singleConfirm.ctx.changeConversationArchive(currentItem, true)
  assert.equal(singleConfirm.confirms.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(singleConfirm.calls)), [
    ['archive', 'session-open'],
    ['archive', 'session-open', { stopActivity: true }],
    ['clear'],
    ['open', 'session-next'],
  ])
  assert.deepEqual(singleConfirm.errors.filter(Boolean), [])

  // 3) 批量归档：非活跃成功，活跃项取消时保留选中且不报错
  const batchCancel = deleteFixture({
    askConfirm: async () => false,
    archive(id, options) { if (id === currentItem.sessionId && !options?.stopActivity) throw activeError() },
  })
  batchCancel.ctx.activeHistory = [currentItem, nextItem]
  batchCancel.ctx.selectedChats = [currentItem.chatId, nextItem.chatId]
  await batchCancel.ctx.archiveSelectedConversations(true)
  assert.equal(batchCancel.confirms.length, 1)
  assert.deepEqual(batchCancel.calls, [['archive', 'session-open'], ['archive', 'session-next']])
  assert.deepEqual(Array.from(batchCancel.ctx.selectedChats), [currentItem.chatId])
  assert.deepEqual(batchCancel.errors.filter(Boolean), [])

  // 4) 批量归档：确认后对活跃项带 stopActivity: true 重试
  const batchConfirm = deleteFixture({
    askConfirm: async () => true,
    archive(id, options) { if (id === currentItem.sessionId && !options?.stopActivity) throw activeError() },
  })
  batchConfirm.ctx.activeHistory = [currentItem, nextItem]
  batchConfirm.ctx.selectedChats = [currentItem.chatId, nextItem.chatId]
  await batchConfirm.ctx.archiveSelectedConversations(true)
  assert.equal(batchConfirm.confirms.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(batchConfirm.calls)), [
    ['archive', 'session-open'],
    ['archive', 'session-next'],
    ['archive', 'session-open', { stopActivity: true }],
    ['clear'],
    ['blank'],
  ])
  assert.deepEqual(Array.from(batchConfirm.ctx.selectedChats), [])
  assert.deepEqual(batchConfirm.errors.filter(Boolean), [])

  // 5) 删除确认后归档遇 WorkspaceArchiveError(workspace/session-active) 自动带 stopActivity: true 重试
  const deleteActiveRetry = deleteFixture({
    archive(_id, options) { if (!options?.stopActivity) throw activeError() },
  })
  await deleteActiveRetry.ctx.deleteConversation(currentItem, '运行中存档')
  assert.deepEqual(JSON.parse(JSON.stringify(deleteActiveRetry.calls)), [
    ['prepareDeleteChats'],
    ['archive', 'session-open'],
    ['archive', 'session-open', { stopActivity: true }],
    ['deleteChats'],
    ['discard browser resources', 'session-open'],
    ['clear'],
    ['blank'],
    ['picker'],
  ])
  assert.deepEqual(deleteActiveRetry.errors.filter(Boolean), [])
})
