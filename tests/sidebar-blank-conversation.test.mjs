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

function deleteFixture({ archive, prepareDeleteChats, deleteChats, askConfirm } = {}) {
  const calls = []
  const rpcCalls = []
  const refreshCalls = []
  const errors = []
  const confirms = []
  const notices = []
  let openSessionId = 'session-open'
  const ctx = vm.createContext({
    current: 'session-open',
    activeHistory: [],
    archivedHistory: [],
    archivedSessions: new Set(),
    selectedChats: [],
    get selectedChatSet() { return new Set(this.selectedChats) },
    busy: false,
    setMenuSession() {}, setBusy() {}, setDeleteNotice: message => notices.push(message),
    setError: message => errors.push(message),
    setSelectedChats: ids => { ctx.selectedChats = ids },
    tavernMainSessionId: () => openSessionId,
    askConfirm: async (message, options) => {
      confirms.push({ message, options })
      return askConfirm ? await askConfirm(message, options) : true
    },
    rpc: async (method, args) => {
      calls.push([method])
      rpcCalls.push({ method, args })
      if (method === 'prepareDeleteChats' && prepareDeleteChats) {
        const overridden = await prepareDeleteChats(args)
        if (overridden) return overridden
      }
      if (method === 'deleteChats' && deleteChats) {
        const overridden = await deleteChats(args.chatIds, id => { openSessionId = id }, args)
        if (overridden) return overridden
      }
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
    refresh: async (...args) => { refreshCalls.push(args) },
  })
  // deleteTavernChats and the removal marks it keeps, shared by every deletion path
  vm.runInContext(source.slice(source.indexOf('const ARCHIVE_CONCURRENCY'), source.indexOf('function tavernCardPathKey')), ctx)
  vm.runInContext(deletionHandlers, ctx)
  return { ctx, calls, rpcCalls, refreshCalls, errors, confirms, notices }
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

test('删除请求携带 targets，并在 workspace/session-active 重试后遇 binding-mismatch 时保留存档、切到新会话并刷新列表', async () => {
  const activeError = () => Object.assign(new Error('Session has active work'), {
    name: 'WorkspaceArchiveError',
    rpcError: { code: 'workspace/session-active' },
  })
  const fixture = deleteFixture({
    archive(_id, options) { if (!options?.stopActivity) throw activeError() },
    deleteChats(chatIds) {
      return {
        results: chatIds.map(chatId => ({
          chatId,
          ok: false,
          reason: 'binding-mismatch',
          currentSessionId: 'session-rebound',
          error: '对话前台会话已变更，已取消删除',
        })),
      }
    },
  })
  fixture.ctx.activeHistory = [currentItem, nextItem]
  await fixture.ctx.deleteConversation(currentItem, '运行中换绑存档')
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.rpcCalls)), [
    {
      method: 'prepareDeleteChats',
      args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-open' }] },
    },
    {
      method: 'deleteChats',
      args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-open' }] },
    },
  ])
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.calls)), [
    ['prepareDeleteChats'],
    ['archive', 'session-open'],
    ['archive', 'session-open', { stopActivity: true }],
    ['deleteChats'],
    ['clear'],
    ['open', 'session-rebound'],
  ])
  assert.equal(vm.runInContext("tavernChatRemovals.getSnapshot().has('chat-1')", fixture.ctx), false)
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.refreshCalls)), [[['sessions']]])
  assert.equal(fixture.errors.at(-1), '对话前台会话已变更，已取消删除')
})

test('批量删除遇 binding-mismatch 保留失败项、切到新会话并刷新；prepareDeleteChats mismatch 不归档但收集 reboundSessions', async () => {
  // 1) deleteChats 返回 binding-mismatch（另一项正常删除）
  const batchDeleteMismatch = deleteFixture({
    deleteChats(chatIds) {
      return {
        results: chatIds.map(chatId => chatId === 'chat-1'
          ? { chatId, ok: false, reason: 'binding-mismatch', currentSessionId: 'session-rebound', error: '对话前台会话已变更，已取消删除' }
          : { chatId, ok: true }),
      }
    },
  })
  batchDeleteMismatch.ctx.activeHistory = [currentItem, nextItem]
  batchDeleteMismatch.ctx.selectedChats = [currentItem.chatId, nextItem.chatId]
  await batchDeleteMismatch.ctx.deleteSelectedConversations([currentItem, nextItem])
  assert.deepEqual(JSON.parse(JSON.stringify(batchDeleteMismatch.rpcCalls)), [
    {
      method: 'prepareDeleteChats',
      args: {
        chatIds: ['chat-1', 'chat-2'],
        targets: [
          { chatId: 'chat-1', sessionId: 'session-open' },
          { chatId: 'chat-2', sessionId: 'session-next' },
        ],
      },
    },
    {
      method: 'deleteChats',
      args: {
        chatIds: ['chat-1', 'chat-2'],
        targets: [
          { chatId: 'chat-1', sessionId: 'session-open' },
          { chatId: 'chat-2', sessionId: 'session-next' },
        ],
      },
    },
  ])
  assert.deepEqual(JSON.parse(JSON.stringify(batchDeleteMismatch.calls)), [
    ['prepareDeleteChats'],
    ['archive', 'session-open'],
    ['archive', 'session-next'],
    ['deleteChats'],
    ['discard browser resources', 'session-next'],
    ['clear'],
    ['open', 'session-rebound'],
  ])
  assert.deepEqual(Array.from(batchDeleteMismatch.ctx.selectedChats), ['chat-1'])
  assert.deepEqual(JSON.parse(JSON.stringify(batchDeleteMismatch.refreshCalls)), [[['sessions']]])
  assert.match(batchDeleteMismatch.errors.at(-1), /测试卡：对话前台会话已变更，已取消删除/)

  // 2) prepareDeleteChats 返回 binding-mismatch：不调用 archiveSession / deleteChats，但收集 reboundSessions 并刷新
  const prepareMismatch = deleteFixture({
    prepareDeleteChats(args) {
      return {
        results: args.chatIds.map(chatId => ({
          chatId,
          ok: false,
          reason: 'binding-mismatch',
          currentSessionId: 'session-rebound',
          error: '对话前台会话已变更，已取消删除',
        })),
      }
    },
  })
  prepareMismatch.ctx.activeHistory = [currentItem, nextItem]
  prepareMismatch.ctx.selectedChats = [currentItem.chatId]
  const preparedOutcome = await prepareMismatch.ctx.archiveAndDeleteTavernChats([currentItem], prepareMismatch.ctx.props.archiveSession, prepareMismatch.ctx.rpc)
  assert.deepEqual(JSON.parse(JSON.stringify(preparedOutcome.reboundSessions)), { 'session-open': 'session-rebound' })
  assert.deepEqual(JSON.parse(JSON.stringify(preparedOutcome.unavailableSessionIds)), [])
  assert.deepEqual(JSON.parse(JSON.stringify(prepareMismatch.calls)), [['prepareDeleteChats']])
  await prepareMismatch.ctx.deleteSelectedConversations([currentItem])
  assert.deepEqual(Array.from(prepareMismatch.ctx.selectedChats), ['chat-1'])
  assert.deepEqual(JSON.parse(JSON.stringify(prepareMismatch.refreshCalls)), [[['sessions']]])
  assert.match(prepareMismatch.errors.at(-1), /对话前台会话已变更，已取消删除/)

  // 3) 若新会话已在同一批不可用列表中，或命中原型属性，则不误切入
  const reboundUnavailable = deleteFixture()
  reboundUnavailable.ctx.activeHistory = [currentItem, nextItem]
  await reboundUnavailable.ctx.leaveUnavailableConversation(['session-open', 'session-rebound'], true, { 'session-open': 'session-rebound' })
  assert.deepEqual(JSON.parse(JSON.stringify(reboundUnavailable.calls)), [['clear'], ['open', 'session-next']])

  const protoGuard = deleteFixture()
  protoGuard.ctx.activeHistory = [{ sessionId: 'toString', chatId: 'chat-proto', cardName: '原型卡' }, nextItem]
  protoGuard.ctx.current = 'toString'
  protoGuard.ctx.tavernMainSessionId = () => 'toString'
  await protoGuard.ctx.leaveUnavailableConversation(['toString'], true, {})
  assert.deepEqual(JSON.parse(JSON.stringify(protoGuard.calls)), [['clear'], ['open', 'session-next']])
})

test('removeTavernCardChats 返回 failedCount 与 reboundSessions，事件与 card-actions 正确转发并在英文文案下报错', async () => {
  const events = []
  const errors = []
  const notices = []
  const ctx = vm.createContext({
    window: { dispatchEvent: event => events.push({ type: event.type, detail: event.detail }) },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail } },
    tavernSessionRetention: { discard() {} },
    globalThis: {
      __dshTavernT(key, vars) {
        if (key === 'cardList.9082f574') return 'Deleted '
        if (key === 'common.6ee50f2d') return ' chats'
        if (key === 'cardList.54c3b94d') return ', ' + vars.p0 + ' could not be removed'
        return undefined
      },
    },
    isMissingSessionArchiveError: () => false,
    rpc: async (method, args) => {
      if (method === 'deleteCard') return { deleted: true }
      if (method === 'prepareDeleteChats') return { results: args.chatIds.map(chatId => ({ chatId, ok: true })) }
      if (method === 'deleteChats') {
        return {
          results: args.chatIds.map(chatId => ({
            chatId,
            ok: false,
            reason: 'binding-mismatch',
            currentSessionId: 'session-rebound',
            error: 'rebound',
          })),
        }
      }
      return { ok: true }
    },
  })
  const cardListSliceEnd = source.indexOf('function useCardBatchDeletion')
  vm.runInContext(
    ['const ARCHIVE_CONCURRENCY', 'removeTavernCardChats', 'announceTavernSessionsUnavailable']
      .map(marker => marker.startsWith('const ')
        ? source.slice(source.indexOf(marker), source.indexOf('function tavernCardPathKey'))
        : sourceFunction(source, marker))
      .concat(source.slice(source.indexOf('function tavernCardPathKey'), source.indexOf('async function askTavernCardChatRemoval')))
      .join('\n'),
    ctx
  )
  void cardListSliceEnd
  const chats = [{ chatId: 'chat-1', sessionId: 'session-old', cardPath: 'cards/a.json', cardName: '卡A' }]
  const removed = await ctx.removeTavernCardChats(chats, [{ path: 'cards/a.json', ok: true }], async () => {})
  assert.equal(removed.failedCount, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(removed.reboundSessions)), { 'session-old': 'session-rebound' })
  assert.equal(removed.notice, 'Deleted 0 chats, 1 could not be removed')

  ctx.announceTavernSessionsUnavailable(['session-old'], removed.reboundSessions)
  ctx.announceTavernSessionsUnavailable(['session-old'], {})
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { type: 'dsh-tavern-sessions-unavailable', detail: { sessionIds: ['session-old'], reboundSessions: { 'session-old': 'session-rebound' } } },
    { type: 'dsh-tavern-sessions-unavailable', detail: { sessionIds: ['session-old'] } },
  ])

  const cardActionsCode = await (await import('node:fs/promises')).readFile(new URL('../tavern-plugin/src/client/card-actions.js', import.meta.url), 'utf8')
  const actionCtx = vm.createContext({
    useTavernConfirm: () => async () => true,
    askTavernCardChatRemoval: async () => chats,
    removeTavernCardChats: ctx.removeTavernCardChats,
    announceTavernSessionsUnavailable: ctx.announceTavernSessionsUnavailable,
    notifyTavernDataChanged: () => {},
    rpc: ctx.rpc,
  })
  vm.runInContext(cardActionsCode, actionCtx)
  events.length = 0
  const actions = actionCtx.useTavernCardActions({
    busy: false,
    setBusy() {},
    refresh: async () => {},
    onError: msg => errors.push(msg),
    onNotice: msg => notices.push(msg),
    archiveSession: async () => {},
  })
  await actions.remove({ path: 'cards/a.json', name: '卡A' })
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { type: 'dsh-tavern-sessions-unavailable', detail: { sessionIds: ['session-old'], reboundSessions: { 'session-old': 'session-rebound' } } },
  ])
  assert.equal(errors.at(-1), 'Deleted 0 chats, 1 could not be removed')
  assert.deepEqual(notices, [])
})
