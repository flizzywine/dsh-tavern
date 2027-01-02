import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

async function mountSidebar(t, { initialHistory, archived, recentReplyFirst = false, autoOpenStatusPanel = true, current = '', backfillPreviews = () => ({}), viewport, native = false, interactiveSessions = false, missingNativeSession, activeArchiveSessionIds = [], extraSessions = [], rebindOnDelete = null } = {}) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', ...(viewport ? { viewport } : {}) })
  page.setDefaultTimeout(5000)
  const errors = [], deleteCalls = [], favoriteCalls = []
  let listSessionCalls = 0
  let finishDeletion = null
  async function releaseDeletion() {
    while (!finishDeletion) await new Promise(resolve => setTimeout(resolve, 20))
    const finish = finishDeletion
    finishDeletion = null
    finish()
  }
  page.on('pageerror', error => errors.push(error.message))
  let history = initialHistory
  function updatePreviews(previews) {
    history = history.map(item => previews[item.chatId] ? { ...item, preview: previews[item.chatId] } : item)
  }
  await page.route('http://tavern.test/**', route => {
    const url = route.request().url()
    if (!url.includes('/api/dsh-tavern/')) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const method = new URL(url).pathname.split('/').at(-1)
    if (method === 'getTavernSettings') return route.fulfill({ json: { ok: true, settings: { recentReplyFirst, autoOpenStatusPanel } } })
    if (method === 'listSessions') { listSessionCalls += 1; return route.fulfill({ json: { ok: true, sessions: history } }) }
    if (method === 'loadSessionPreviews') {
      const previews = backfillPreviews(route.request().postDataJSON().chatIds)
      updatePreviews(previews)
      return route.fulfill({ json: { ok: true, previews } })
    }
    if (method === 'setConversationFavorite') {
      const { _sessionPatchPage, ...args } = route.request().postDataJSON()
      favoriteCalls.push(args)
      history = history.map(item => {
        if (item.sessionId !== args.sessionId) return item
        const next = { ...item }
        if (args.favorite) next.favorite = true
        else delete next.favorite
        return next
      })
      return route.fulfill({ json: { ok: true, favorite: Boolean(args.favorite) } })
    }
    if (method === 'prepareDeleteChats' || method === 'deleteChats') {
      const { _sessionPatchPage, ...args } = route.request().postDataJSON()
      deleteCalls.push({ method, args })
      const results = args.chatIds.map(chatId => ({ chatId, ok: true }))
      if (method === 'prepareDeleteChats') return route.fulfill({ json: { ok: true, results } })
      // Removing a long save takes a while; the archive step has already happened by now.
      return new Promise(resolve => { finishDeletion = resolve }).then(() => {
        const finalResults = args.chatIds.map(chatId => {
          const reboundTo = rebindOnDelete && rebindOnDelete[chatId]
          if (reboundTo) {
            return { chatId, ok: false, reason: 'binding-mismatch', currentSessionId: reboundTo, error: '对话前台会话已变更，已取消删除' }
          }
          return { chatId, ok: true }
        })
        const deletedIds = new Set(finalResults.filter(item => item.ok).map(item => item.chatId))
        history = history
          .filter(item => !deletedIds.has(item.chatId))
          .map(item => {
            const reboundTo = rebindOnDelete && rebindOnDelete[item.chatId]
            return reboundTo ? { ...item, sessionId: reboundTo } : item
          })
        return route.fulfill({ json: { ok: true, results: finalResults } })
      })
    }
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('http://tavern.test/')
  if (native) await page.evaluate(() => {
    window.DshTavernNative = {}
    document.querySelector('main').setAttribute('data-mobile-nav', 'frame')
    document.querySelector('main').setAttribute('data-sidebar-drawer', '')
    document.querySelector('main').setAttribute('data-sidebar-collapsed', '')
    // Android posts a trusted MessageEvent with no source and a transferred port.
    const bridge = new MessageChannel()
    const add = window.addEventListener.bind(window)
    window.addEventListener = (type, listener, options) => {
      if (type === 'message') bridge.port1.addEventListener(type, listener, options)
      return add(type, listener, options)
    }
    bridge.port1.start()
    window.attachDrawer = () => {
      const channel = new MessageChannel()
      window.events = []
      window.sendDrawer = data => channel.port1.postMessage(JSON.stringify(data))
      channel.port1.onmessage = e => events.push(JSON.parse(e.data))
      bridge.port2.postMessage('dsh-native-drawer-v1', [channel.port2])
    }
  })
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: 'window.__ModuleLoader__={load(d){window.client=d.factory(name=>modules[name]||{});}};' })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(({ archived, current, initialHistory, interactiveSessions, missingNativeSession, activeArchiveSessionIds, extraSessions }) => {
    const slots = {}, listeners = new Set(), sessionListeners = new Set()
    const byId = interactiveSessions
      ? Object.fromEntries([
        ...initialHistory.map(item => [item.sessionId, { id: item.sessionId, blank: false, title: item.title || item.cardName || '' }]),
        ...extraSessions.map(item => [item.id, { blank: false, title: '', ...item }]),
      ])
      : {}
    let sessionState = { current, byId }
    function setCurrentSession(nextId) {
      sessionState = { ...sessionState, current: nextId }
      for (const listener of sessionListeners) listener()
    }
    const toggleCalls = []
    const workspaceCalls = []
    const activeSet = new Set(activeArchiveSessionIds || [])
    window.__sidebarTestState = {
      get current() { return sessionState.current },
      get toggleCalls() { return toggleCalls.slice() },
      get workspaceCalls() { return workspaceCalls.slice() },
    }
    const uiWorkspace = interactiveSessions ? {
      openSession(id) { window.__sidebarTestState.togglesAtOpen = toggleCalls.length; setCurrentSession(id) },
      clearMain() { setCurrentSession('') },
      main: { getSnapshot: () => ({ sessionId: sessionState.current || null }) },
    } : undefined
    const previewEvents = new Set()
    window.emitPreviewChange = () => { for (const notify of previewEvents) notify() }
    let workspace = { items: [], archivedSessionIds: archived }
    function setArchived(archivedSessionIds) {
      workspace = { ...workspace, archivedSessionIds }
      for (const listener of listeners) listener()
    }
    const React = modules.react
    const ctx = {
      inject() { return { dispose() {} } },
      get(name) { return name === 'uiWorkspace' ? uiWorkspace : undefined },
      provide() {},
      effect(run, label) { return label === 'dsh-tavern: Tavern workspace browser' ? run() : () => {} },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.name] = component; return () => {} } },
      sessions: {
        list: {
          getSnapshot: () => sessionState,
          subscribe(listener) { sessionListeners.add(listener); return () => sessionListeners.delete(listener) },
        },
        refresh: async () => {},
        binding: () => null,
      },
      layout: { toggleSidebar() { toggleCalls.push('toggle') } },
      workspaces: {
        async archiveSession(id, options) {
          workspaceCalls.push(options !== undefined ? ['archiveSession', id, options] : ['archiveSession', id])
          if (id === missingNativeSession) throw Object.assign(new Error('原生会话已删除'), { rpcError: { code: 'session/not-found' } })
          if (activeSet.has(id) && !options?.stopActivity) {
            throw Object.assign(new Error('Session has active work'), {
              name: 'WorkspaceArchiveError',
              rpcError: { code: 'workspace/session-active' },
            })
          }
          setArchived([...new Set([...workspace.archivedSessionIds, id])])
        },
        async unarchiveSession(id) { setArchived(workspace.archivedSessionIds.filter(item => item !== id)) },
      },
      tavernSessionSignals: { subscribe(sessionId, kind, notify) {
        if (sessionId !== current || kind !== 'conversation-preview') return () => {}
        previewEvents.add(notify)
        return () => previewEvents.delete(notify)
      } },
    }
    window.client.apply(ctx)
    const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener) }
    const subscribeSessions = listener => { sessionListeners.add(listener); return () => sessionListeners.delete(listener) }
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(slots['sidebar.workspaces'], {
      wide: true,
      useSessions: select => select(interactiveSessions ? React.useSyncExternalStore(subscribeSessions, () => sessionState) : sessionState),
      useWorkspaces: select => select(React.useSyncExternalStore(subscribe, () => workspace)),
      renderSlot: () => null,
    }))
  }, { archived, current, initialHistory, interactiveSessions, missingNativeSession, activeArchiveSessionIds, extraSessions })
  return { page, errors, deleteCalls, favoriteCalls, releaseDeletion, updatePreviews, getListSessionCalls: () => listSessionCalls }
}

async function chooseHistoryStatus(page, manager, status) {
  await manager.getByRole('button', { name: /^按状态筛选：/ }).click()
  await page.getByRole('menu', { name: '按状态筛选' }).getByRole('menuitemradio', { name: status, exact: true }).click()
}

async function chooseManagerAction(page, row, action) {
  await row.getByRole('button', { name: /^对话操作：/ }).click()
  await page.getByRole('menu', { name: /^对话操作：/ }).getByRole('menuitem', { name: action, exact: true }).click()
}

test('桌面新开游玩优先聚焦搜索，Esc 先退出输入或菜单，再关闭选卡并还原焦点', async t => {
  const { page, errors } = await mountSidebar(t, {
    archived: [], current: 'active',
    initialHistory: [{ sessionId: 'active', chatId: 'chat-active', mode: 'story', cardName: '测试卡', title: '存档' }],
  })
  const open = page.locator('.dsh-tavern-side-new')
  const dialog = page.getByRole('dialog', { name: '选择人物卡开始游玩' })
  const search = dialog.getByRole('searchbox')
  await open.click()
  await search.waitFor()
  assert.ok(await search.evaluate(input => document.activeElement === input))
  await search.fill('莉莉')
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
  assert.equal(await search.inputValue(), '莉莉')
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  const menu = dialog.getByRole('button', { name: '导入存档', exact: true })
  await menu.click()
  await page.keyboard.press('Escape')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  assert.ok(await menu.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await open.evaluate(el => document.activeElement === el))
  assert.deepEqual(errors, [])
})

test('桌面历史就地搜标题、卡名和回复，分组、滚动和焦点独立于搜索结果', async t => {
  const story = (id, cardName, title, text = '') => ({
    sessionId: id, chatId: 'chat-' + id, mode: 'story', cardName, cardPath: cardName + '.png', title,
    preview: { replyText: text, turnCount: 1, messageCount: 2 },
  })
  const initialHistory = [
    story('main', '甲卡', '河边', '夜里有月光'),
    story('other', '乙卡', '旅途', '树荫下'),
    story('archive', '乙卡', '旧档', '旧时的月光'),
    ...Array.from({ length: 70 }, (_, i) => story('more' + i, 'Group ' + i, 'Entry ' + i)),
  ]
  const { page, errors } = await mountSidebar(t, { initialHistory, archived: ['archive'] })
  for (const file of ['tavern', 'theme', 'panels']) {
    await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/' + file + '.css', import.meta.url), 'utf8') })
  }
  await page.addStyleTag({ content: 'main { width: 240px; height:480px; }' })
  await page.evaluate(() => document.body.classList.add('dsh-tavern-shell-active'))
  const list = page.locator('.dsh-tavern-side-list')
  const heads = list.locator('.dsh-tavern-history-group-toggle')
  const head = name => heads.filter({ hasText: name })
  const rows = list.locator('.dsh-tavern-side-row')
  const button = page.getByRole('button', { name: '搜索对话', exact: true })
  const search = page.getByRole('searchbox', { name: '搜索对话' })
  const state = () => list.evaluate(el => [el.scrollTop, localStorage.getItem('dsh-tavern-history-groups')])
  await head('甲卡').click()
  assert.equal(await head('甲卡').getAttribute('aria-expanded'), 'true')
  await list.evaluate(el => { el.scrollTop = 300 })
  const saved = await state()
  assert.ok(saved[0] > 0)
  await button.click()
  assert.equal(await search.evaluate(el => el === document.activeElement), true)
  await search.dispatchEvent('compositionstart')
  await search.fill('拼音')
  assert.ok(await heads.count() > 70)
  await search.fill('月光')
  await search.dispatchEvent('compositionend')
  await head('已归档').waitFor()
  assert.deepEqual(await rows.evaluateAll(els => els.map(e => e.dataset.nativeSession)), ['main', 'archive'])
  assert.equal((await state())[0], 0)
  await head('甲卡').click()
  assert.equal(await head('甲卡').getAttribute('aria-expanded'), 'false')
  assert.equal((await state())[1], saved[1])
  await search.fill('乙卡')
  assert.deepEqual(await rows.evaluateAll(els => els.map(e => e.dataset.nativeSession)), ['other', 'archive'])
  await search.fill('eNtRy')
  assert.equal(await rows.count(), 24)
  await rows.last().scrollIntoViewIfNeeded()
  await rows.nth(24).waitFor()
  assert.ok(await rows.count() < 70)
  await search.fill('不存在')
  const empty = list.getByRole('status')
  await empty.waitFor()
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
  assert.equal(await search.inputValue(), '不存在')
  await empty.getByRole('button').click()
  assert.equal(await search.inputValue(), '')
  assert.deepEqual(await state(), saved)
  await search.fill('旅途')
  assert.equal(await rows.count(), 1)
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await search.press('Escape')
  await search.waitFor({ state: 'detached' })
  assert.equal(await button.evaluate(el => el === document.activeElement), true)
  assert.equal(await head('甲卡').getAttribute('aria-expanded'), 'true')
  assert.equal(await head('已归档').getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await state(), saved)
  await button.click()
  await search.fill('不存在')
  await page.setViewportSize({ width: 1023, height: 900 })
  await search.waitFor({ state: 'detached' })
  assert.equal(await button.count(), 0)
  assert.equal(await rows.count(), 1)
  await page.setViewportSize({ width: 1280, height: 900 })
  await button.waitFor()
  assert.equal(await search.count(), 0)
  assert.deepEqual(errors, [])
})

test('侧栏归档可恢复，点击管理直接打开宽屏页批量删除', async t => {
  const { page, errors, deleteCalls, releaseDeletion } = await mountSidebar(t, {
    archived: ['archived'],
    initialHistory: [
      { sessionId: 'active', chatId: 'chat-active', mode: 'story', cardName: '测试卡', title: '普通存档' },
      { sessionId: 'archived', chatId: 'chat-archived', mode: 'story', cardName: '测试卡', title: '旧归档',
        preview: { floorNo: 1, messageCount: 1, openingText: '旧存档的开场。' } },
    ],
  })
  const row = title => page.locator('.dsh-tavern-side-row').filter({ hasText: title })
  const rowAction = name => page.getByRole('menu', { name: '对话操作' }).getByRole('menuitem', { name, exact: true })
  const menu = async title => {
    const target = row(title)
    await target.hover()
    await target.getByRole('button', { name: '对话操作' }).click()
  }
  const archiveToggle = page.locator('.dsh-tavern-side-list').getByRole('button', { name: /^已归档/ })
  await page.getByRole('button', { name: /^测试卡/ }).click()
  await row('普通存档').waitFor()
  assert.equal(await page.locator('.dsh-tavern-history-group-toggle').last().getAttribute('title'), '已归档')
  assert.equal(await archiveToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await row('旧归档').count(), 0)
  await archiveToggle.click()
  await row('旧归档').waitFor()

  const manage = page.locator('.dsh-tavern-history-heading').getByRole('button', { name: '管理', exact: true })
  const manager = page.getByRole('dialog', { name: '会话管理' })
  const headingActions = page.locator('.dsh-tavern-history-heading').getByRole('button')
  assert.deepEqual(await headingActions.evaluateAll(nodes => nodes.map(el => el.getAttribute('aria-label') || el.textContent)), ['搜索对话', '管理'])
  await manage.click()
  await manager.waitFor()
  const activeCard = manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: '普通存档' })
  const batchActions = manager.locator('.dsh-tavern-history-manager-foot')
  assert.equal(await batchActions.count(), 0)
  assert.equal(await activeCard.getByRole('button').count(), 1)
  await chooseManagerAction(page, activeCard, '归档')
  await chooseHistoryStatus(page, manager, '已归档')
  await chooseManagerAction(page, activeCard, '恢复')
  assert.deepEqual(deleteCalls, [])
  await activeCard.waitFor({ state: 'detached' })
  await row('普通存档').waitFor()
  const archivedCard = manager.locator('.dsh-tavern-history-manager-row')
  const selectArchived = archivedCard.getByRole('checkbox', { name: '选择对话：旧归档' })
  await archivedCard.locator('.dsh-tavern-history-manager-preview').click()
  assert.equal(await selectArchived.isChecked(), true)
  assert.equal(await manager.getByRole('button', { name: '彻底删除（1）', exact: true }).isEnabled(), true)
  await archivedCard.getByText('旧归档', { exact: true }).click()
  assert.equal(await selectArchived.isChecked(), false)
  await batchActions.waitFor({ state: 'detached' })

  await archivedCard.getByRole('button', { name: '对话操作：旧归档' }).click()
  const actions = page.getByRole('menu', { name: '对话操作：旧归档' })
  assert.deepEqual(await actions.getByRole('menuitem').allTextContents(), ['打开', '重命名', '收藏', '恢复', '彻底删除'])
  await page.keyboard.press('Escape')
  await actions.waitFor({ state: 'detached' })
  assert.equal(await manager.isVisible(), true)
  await chooseManagerAction(page, archivedCard, '重命名')
  const titleEditor = archivedCard.getByRole('textbox', { name: '对话标题' })
  await titleEditor.click()
  assert.equal(await selectArchived.isChecked(), false)
  await titleEditor.press('Escape')
  await chooseManagerAction(page, archivedCard, '彻底删除')
  const confirmation = page.getByRole('dialog', { name: '确认操作' })
  await confirmation.getByText('彻底删除对话“旧归档”？', { exact: true }).waitFor()
  await confirmation.getByText('将永久删除所选对话的酒馆存档、插件数据和媒体。', { exact: false }).waitFor()
  assert.equal(await selectArchived.isChecked(), false)
  await confirmation.getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(deleteCalls, [])
  await selectArchived.check()
  await manager.getByRole('button', { name: '关闭', exact: true }).click()
  await manager.waitFor({ state: 'detached' })
  await manage.click()
  await selectArchived.waitFor()
  assert.equal(await selectArchived.isChecked(), false)

  await selectArchived.check()
  await manager.getByRole('button', { name: '彻底删除（1）', exact: true }).click()
  await page.getByRole('dialog', { name: '确认操作' }).getByRole('button', { name: '彻底删除', exact: true }).click()
  await row('旧归档').waitFor({ state: 'detached' })
  await archiveToggle.waitFor({ state: 'detached' })
  await row('普通存档').waitFor()
  assert.equal(await page.locator('.dsh-tavern-side-row').count(), 1)
  await releaseDeletion()
  await manager.getByRole('status').filter({ hasText: '已删除 1 个' }).waitFor()
  await page.keyboard.press('Escape')
  await manager.waitFor({ state: 'detached' })

  // 彻底删除先归档再删记录：删除还没完成时，这条不能出现在「已归档」里给人点「恢复到历史」。
  await menu('普通存档')
  await rowAction('彻底删除').click()
  await page.getByRole('dialog').getByRole('button', { name: '彻底删除', exact: true }).click()
  await row('普通存档').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.dsh-tavern-side-row').count(), 0)
  assert.equal(await archiveToggle.count(), 0)
  await releaseDeletion()
  assert.deepEqual(deleteCalls, [
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-archived'], targets: [{ chatId: 'chat-archived', sessionId: 'archived' }] } },
    { method: 'deleteChats', args: { chatIds: ['chat-archived'], targets: [{ chatId: 'chat-archived', sessionId: 'archived' }] } },
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-active'], targets: [{ chatId: 'chat-active', sessionId: 'active' }] } },
    { method: 'deleteChats', args: { chatIds: ['chat-active'], targets: [{ chatId: 'chat-active', sessionId: 'active' }] } },
  ])
  assert.deepEqual(errors, [])
})

test('右键、Shift+F10 或长按卡名弹出菜单：新建游戏、折叠展开、管理存档', async t => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    initialHistory: [
      { sessionId: 'a1', chatId: 'chat-a1', mode: 'story', cardName: '甲卡', cardPath: 'cards/a.json', title: '甲存档' },
      { sessionId: 'b1', chatId: 'chat-b1', mode: 'story', cardName: '乙卡', cardPath: 'cards/b.json', title: '乙存档' },
    ],
  })
  const head = name => page.locator('.dsh-tavern-history-group-toggle').filter({ hasText: name })
  const menu = page.getByRole('menu', { name: '甲卡 操作' })
  const row = title => page.locator('.dsh-tavern-side-row').filter({ hasText: title })
  await head('甲卡').waitFor()
  assert.equal(await head('甲卡').getAttribute('aria-expanded'), 'false')
  await head('甲卡').click({ button: 'right' })
  await menu.waitFor()
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['新建游戏', '展开', '管理存档…'])
  // 点外面关闭
  await page.mouse.click(5, 5)
  await menu.waitFor({ state: 'detached' })
  // 键盘：Shift+F10，↑↓ 移动，Esc 关闭并把焦点还给卡名
  await head('甲卡').focus()
  await page.keyboard.press('Shift+F10')
  await menu.waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.equal(await head('甲卡').evaluate(node => node === document.activeElement), true)
  // 展开后再右键，同一项变「折叠」；点它折叠
  await menu.waitFor({ state: 'detached' })
  await head('甲卡').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '展开', exact: true }).click()
  await row('甲存档').waitFor()
  await head('甲卡').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '折叠', exact: true }).click()
  await row('甲存档').waitFor({ state: 'detached' })
  // 管理存档：打开宽屏管理页并只筛这张卡
  await head('甲卡').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '管理存档…', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '会话管理' })
  await manager.waitFor()
  assert.equal(await manager.locator('.dsh-tavern-history-manager-row').count(), 1)
  assert.deepEqual(errors, [])
})
test('宽屏管理沿用侧栏的组顺序和组内排序，筛选保留原顺序', async t => {
  const story = (sessionId, cardName, title, createdAt, updatedAt, replyText = '') => ({
    sessionId, chatId: 'chat-' + sessionId, mode: 'story', cardName, cardPath: cardName + '.png',
    title, createdAt, updatedAt, preview: { replyText, turnCount: Number(Boolean(replyText)), messageCount: 2 },
  })
  const initialHistory = [
    story('a-new', '甲卡', '甲卡 · 甲新', 220, 350, '月光'),
    story('b-new', '乙卡', '乙卡 · 乙新', 210, 280, '月光'),
    story('a-old', '甲卡', '甲卡 · 甲旧', 120, 400),
    story('b-old', '乙卡', '乙卡 · 乙旧', 110, 500),
    { ...story('single', '', '无卡对话', 180, 200), cardPath: '' },
    story('archive-new', '乙卡', '新归档', 160, 900),
    story('archive-old', '甲卡', '旧归档', 130, 910),
    { ...story('workbench-new', '工作台卡', '新工作台', 190, 200), mode: 'card' },
    { ...story('workbench-old', '工作台卡', '旧工作台', 150, 310), mode: 'card' },
  ]

  for (const recentReplyFirst of [false, true]) {
    await t.test(recentReplyFirst ? '最新回复排序' : '创建时间排序', async t => {
      const { page, errors } = await mountSidebar(t, { initialHistory, archived: ['archive-new', 'archive-old'], recentReplyFirst })
      const sidebar = page.locator('.dsh-tavern-side-list')
      const activeNames = ['乙卡', '甲卡', '未命名人物卡']
      for (const name of activeNames) await sidebar.getByRole('button', { name: new RegExp('^' + name) }).click()
      const sidebarTitles = await sidebar.locator('.dsh-tavern-side-row-title').allTextContents()
      assert.deepEqual(sidebarTitles, recentReplyFirst ? ['乙旧', '乙新', '甲旧', '甲新', '无卡对话'] : ['乙新', '乙旧', '甲新', '甲旧', '无卡对话'])

      const manage = page.getByRole('button', { name: '管理', exact: true })
      await manage.click()
      const manager = page.getByRole('dialog', { name: '会话管理' })
      const groups = manager.locator('.dsh-tavern-history-manager-group')
      const groupNames = () => groups.evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
      const managerTitles = () => manager.locator('.dsh-tavern-history-manager-title').allTextContents()
      const archived = manager.getByRole('region', { name: '已归档', exact: true })
      await archived.waitFor()
      assert.deepEqual(await groupNames(), await sidebar.locator('.dsh-tavern-history-group-name').allTextContents())
      assert.deepEqual(await managerTitles(), sidebarTitles)
      assert.equal(await archived.getByRole('button', { expanded: false }).count(), 1)

      const cardGroup = manager.getByRole('region', { name: '乙卡', exact: true })
      const cardToggle = cardGroup.getByRole('button', { name: '乙卡 2', exact: true })
      await cardToggle.click()
      assert.equal(await cardToggle.getAttribute('aria-expanded'), 'false')
      assert.deepEqual(await managerTitles(), sidebarTitles.slice(2))
      assert.deepEqual(await sidebar.locator('.dsh-tavern-side-row-title').allTextContents(), sidebarTitles)
      await manager.getByRole('checkbox', { name: '全选筛选结果' }).check()
      await manager.getByRole('button', { name: '归档所选（3）' }).waitFor()
      await manager.getByRole('button', { name: '关闭', exact: true }).click()
      await manage.click()
      await cardToggle.waitFor()
      assert.equal(await cardToggle.getAttribute('aria-expanded'), 'false')
      await cardToggle.press('Enter')
      assert.equal(await cardToggle.getAttribute('aria-expanded'), 'true')
      assert.deepEqual(await managerTitles(), sidebarTitles)

      const search = manager.getByRole('searchbox', { name: '搜索会话' })
      await search.fill('月光')
      assert.deepEqual(await groupNames(), ['乙卡', '甲卡'])
      assert.deepEqual(await managerTitles(), ['乙新', '甲新'])
      await manager.getByRole('checkbox', { name: '全选筛选结果' }).check()
      await manager.getByRole('button', { name: '归档所选（2）' }).waitFor()

      await search.fill('')
      await manager.getByRole('checkbox', { name: '全选筛选结果' }).check()
      await manager.getByRole('button', { name: '归档所选（5）' }).waitFor()
      assert.equal(await manager.getByRole('button', { name: /^恢复所选/ }).count(), 0)
      await archived.getByRole('button', { expanded: false }).click()
      const archivedTitles = recentReplyFirst ? ['旧归档', '新归档'] : ['新归档', '旧归档']
      assert.deepEqual(await managerTitles(), sidebarTitles.concat(archivedTitles))
      await chooseHistoryStatus(page, manager, '已归档')
      assert.deepEqual(await groupNames(), ['已归档'])
      assert.deepEqual(await managerTitles(), archivedTitles)
      await manager.getByRole('button', { name: '关闭', exact: true }).click()

      await page.getByRole('button', { name: '卡片', exact: true }).click()
      await manage.click()
      await manager.getByRole('button', { name: '关闭', exact: true }).waitFor()
      assert.deepEqual(await groupNames(), [])
      assert.deepEqual(await managerTitles(), await sidebar.locator('.dsh-tavern-side-row-title').allTextContents())
      assert.deepEqual(errors, [])
    })
  }
})

test('人物卡筛选限高滚动，支持搜索、区分同名卡和清除', async t => {
  function story(sessionId, cardName, cardPath, title = cardName) {
    return { sessionId, chatId: 'chat-' + sessionId, mode: 'story', title, cardName, cardPath, preview: {} }
  }
  const longName = '这是一张名字特别长的人物卡'.repeat(8)
  const initialHistory = [
    story('long', longName, 'long.png', '长标题存档'),
    story('duplicate-a', '同名人物卡', '旧版/同名人物卡.png', '旧版存档'),
    story('duplicate-b', '同名人物卡', '新版/同名人物卡.png', '新版存档'),
    ...Array.from({ length: 28 }, (_, i) => story('extra-' + i, '人物卡 ' + i, 'extra-' + i + '.png')),
  ]
  const { page, errors } = await mountSidebar(t, { initialHistory, archived: [] })
  await page.setViewportSize({ width: 390, height: 720 })
  for (const css of ['tavern.css', 'theme.css']) {
    await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/' + css, import.meta.url), 'utf8') })
  }
  await page.getByRole('button', { name: '管理', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '会话管理' })
  await manager.waitFor()
  assert.ok(await manager.evaluate(node => node.matches('.ap-layer .ap-modal-scrim > .ap-modal')))
  assert.equal(await manager.locator('.ap-search input[type=search]').count(), 1)
  assert.ok(await manager.evaluate(node => node.scrollWidth <= node.clientWidth))
  const trigger = manager.getByRole('button', { name: /^按人物卡筛选：/ })
  const picker = page.getByRole('dialog', { name: '筛选人物卡', exact: true })
  const search = picker.getByRole('searchbox', { name: '搜索人物卡' })
  const list = picker.getByRole('menu', { name: '人物卡', exact: true })
  const titles = () => manager.locator('.dsh-tavern-history-manager-title').allTextContents()

  await trigger.click()
  await picker.waitFor()
  await search.evaluate(input => {
    if (document.activeElement !== input) throw new Error('打开人物卡筛选后应自动聚焦搜索框')
  })
  const bounds = await picker.boundingBox()
  // the popup takes the window's room on its side (inline menus are not capped at a fixed height); the list scrolls inside it.
  assert.ok(bounds.width <= 320 && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 720)
  assert.equal(await list.evaluate(element => element.clientHeight < element.scrollHeight), true)
  assert.equal(await list.getByRole('menuitemradio').count(), 32)

  await search.fill('同名人物卡')
  assert.deepEqual(await list.getByRole('menuitemradio').allTextContents(), ['同名人物卡旧版/同名人物卡.png', '同名人物卡新版/同名人物卡.png'])
  await search.fill('不存在的人物卡')
  await picker.getByRole('status').getByText('没有匹配的人物卡').waitFor()
  await search.fill('新版/')
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await picker.waitFor({ state: 'detached' })
  assert.deepEqual(await titles(), ['新版存档'])
  assert.equal(await trigger.getAttribute('aria-label'), '按人物卡筛选：同名人物卡')

  await trigger.click()
  await search.press('Escape')
  await picker.waitFor({ state: 'detached' })
  assert.equal(await manager.isVisible(), true)

  await trigger.click()
  await search.fill('名字特别长')
  await list.getByRole('menuitemradio', { name: longName, exact: true }).click()
  assert.deepEqual(await titles(), ['长标题存档'])
  assert.ok((await trigger.boundingBox()).width < 390)
  await trigger.click()
  await list.getByRole('menuitemradio', { name: '全部人物卡', exact: true }).click()
  assert.equal((await titles()).length, initialHistory.length)
  assert.deepEqual(errors, [])
})

test('纸感主题下长预览的三点菜单不遮住按钮，点击外部或 Esc 也能关', async t => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    initialHistory: [{
      sessionId: 'long', chatId: 'chat-long', mode: 'story', title: '长预览',
      cardName: '示例卡', cardPath: 'example.png',
      preview: { turnCount: 1, replyText: '这是一段足够长的预览内容。'.repeat(160) },
    }],
  })
  await page.setViewportSize({ width: 1100, height: 680 })
  for (const asset of ['../tavern-plugin/lib/client-assets/tavern.css', '../tavern-plugin/lib/client-assets/theme.css', '../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css']) {
    await page.addStyleTag({ content: await readFile(new URL(asset, import.meta.url), 'utf8') })
  }
  await page.addStyleTag({ content: 'main { width: 260px; }' })
  const sidebar = page.locator('.dsh-tavern-sidebar')
  await sidebar.getByRole('button', { name: /^示例卡/ }).click()
  await sidebar.getByRole('button', { name: '展开预览：长预览' }).press('Enter')
  const trigger = sidebar.getByRole('button', { name: '对话操作' })
  const popup = page.getByRole('menu', { name: '对话操作' })
  const openMenu = async () => {
    await sidebar.locator('.dsh-tavern-side-row').hover()
    await trigger.click()
    await popup.waitFor()
  }
  await openMenu()
  assert.deepEqual(await popup.getByRole('menuitem').allTextContents(), ['重命名', '存档救援', '彻底删除'])
  assert.ok((await popup.boundingBox()).width <= 112)
  const triggerHit = await trigger.evaluate(button => {
    const rect = button.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    const menu = document.querySelector('.dsh-tavern-side-row-menu')
    return { clickable: button.contains(hit), hit: hit?.className, trigger: rect.toJSON(), menu: menu.getBoundingClientRect().toJSON(), styles: menu.getAttribute('style') }
  })
  assert.equal(triggerHit.clickable, true, JSON.stringify(triggerHit))
  await trigger.click()
  await popup.waitFor({ state: 'detached' })

  await openMenu()
  await page.mouse.click(500, 100)
  await popup.waitFor({ state: 'detached' })

  await openMenu()
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate(button => document.activeElement === button), true)
  assert.deepEqual(errors, [])
})


test('旧预览补齐真实楼号，左栏和宽屏页只显示最新正文', async t => {
  const preview = (replyText, floorNo, turnCount, lastRole = 'assistant') => ({
    latest: true, floorNo, lastRole, userText: '刚才的输入', replyText, turnCount, messageCount: floorNo * 2 - 1, openingText: '',
  })
  const backfillCalls = []
  const { page, errors, updatePreviews } = await mountSidebar(t, {
    current: 'long', archived: [],
    initialHistory: [{
      sessionId: 'long', chatId: 'chat-long', mode: 'story', title: '旧存档',
      cardName: '示例卡', cardPath: 'example.png',
      preview: { latest: true, turnCount: 19, messageCount: 21, userText: '旧输入', replyText: '旧正文' },
    }],
    backfillPreviews(chatIds) {
      backfillCalls.push(...chatIds)
      return { 'chat-long': preview('第十一楼正文', 11, 19) }
    },
  })
  const row = page.locator('.dsh-tavern-side-row')
  await row.getByText('第十一楼正文').waitFor()
  assert.deepEqual(backfillCalls, ['chat-long'])
  assert.equal(await row.getByText('11 楼', { exact: true }).count(), 0)
  assert.equal(await row.getByText('旧正文').count(), 0)
  assert.equal(await row.getByText('刚才的输入').count(), 0)
  const expand = row.locator('.dsh-tavern-side-row-expand')
  assert.equal(await expand.getAttribute('aria-expanded'), 'false')
  await expand.click()
  assert.equal(await expand.getAttribute('aria-expanded'), 'true')
  assert.equal(await row.locator('.dsh-tavern-side-row-preview.expanded').count(), 1)
  await row.getByText('11 楼', { exact: true }).waitFor()
  await expand.click()
  assert.equal(await expand.getAttribute('aria-expanded'), 'false')
  assert.equal(await row.getByText('11 楼', { exact: true }).count(), 0)
  await page.getByRole('button', { name: '管理', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '会话管理' })
  await manager.getByText('第十一楼正文').waitFor()
  await manager.getByText('11 楼', { exact: true }).waitFor()
  updatePreviews({ 'chat-long': preview('第十二楼正文', 12, 23) })
  await page.evaluate(() => window.emitPreviewChange())
  await manager.getByText('第十二楼正文').waitFor()
  await manager.getByText('12 楼', { exact: true }).waitFor()
  await row.getByText('第十二楼正文').waitFor()
  assert.equal(await row.getByText('12 楼', { exact: true }).count(), 0)
  updatePreviews({ 'chat-long': { latest: true, floorNo: 4, lastRole: 'user', userText: '仅玩家的最新输入', replyText: '倒数第二轮的旧正文', turnCount: 4, messageCount: 8, openingText: '' } })
  await page.evaluate(() => window.emitPreviewChange())
  await row.getByText('仅玩家的最新输入').waitFor()
  assert.equal(await row.getByText('倒数第二轮的旧正文').count(), 0)
  assert.deepEqual(backfillCalls, ['chat-long'])
  assert.deepEqual(errors, [])
})

test('对话管理支持收藏、取消收藏、收藏分组与归档联动', async t => {
  const story = (sessionId, cardName, title, createdAt, updatedAt, extra = {}) => ({
    sessionId, chatId: 'chat-' + sessionId, mode: 'story', cardName, cardPath: cardName + '.png',
    title, createdAt, updatedAt, preview: { replyText: title + ' 正文', turnCount: 1, messageCount: 2 }, ...extra,
  })
  const { page, errors, favoriteCalls } = await mountSidebar(t, {
    current: 'a1',
    archived: [],
    initialHistory: [
      story('a1', '甲卡', '甲一', 300, 300),
      story('b1', '乙卡', '乙一', 200, 400, { favorite: true }),
      story('a2', '甲卡', '甲二', 100, 100),
      { ...story('wb1', '工作台卡', '工作台对话', 150, 150), mode: 'card' },
    ],
  })
  const manage = page.locator('.dsh-tavern-history-heading').getByRole('button', { name: '管理', exact: true })
  const manager = page.getByRole('dialog', { name: '会话管理' })
  const groups = manager.locator('.dsh-tavern-history-manager-group')
  const groupNames = () => groups.evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
  const row = title => manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: title })

  await manage.click()
  await manager.waitFor()

  // 初始：已收藏的「乙一」置顶在「收藏」分组，未收藏的按人物卡分组展示，且乙卡不再重复出现
  assert.deepEqual(await groupNames(), ['收藏', '甲卡'])
  const favGroup = manager.getByRole('region', { name: '收藏', exact: true })
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  assert.equal(await favGroup.locator('.dsh-tavern-history-manager-card').textContent(), '乙卡')
  assert.equal(await favGroup.locator('.dsh-tavern-history-manager-favorite').count(), 1)

  // 未收藏项的菜单包含「收藏」，当前正在打开的会话「甲一」收藏后移入「收藏」分组
  await row('甲一').getByRole('button', { name: '对话操作：甲一' }).click()
  const activeMenu = page.getByRole('menu', { name: '对话操作：甲一' })
  assert.deepEqual(await activeMenu.getByRole('menuitem').allTextContents(), ['打开', '重命名', '收藏', '归档', '彻底删除'])
  await activeMenu.getByRole('menuitem', { name: '收藏', exact: true }).click()
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).waitFor()
  assert.deepEqual(await favGroup.locator('.dsh-tavern-history-manager-title').allTextContents(), ['甲一', '乙一'])
  assert.equal(await row('甲一').evaluate(el => el.classList.contains('current')), true)

  // 收藏分组支持折叠与展开
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).click()
  assert.equal(await favGroup.getByRole('button', { name: '收藏 2', exact: true }).getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await manager.locator('.dsh-tavern-history-manager-title').allTextContents(), ['甲二'])
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).click()
  assert.equal(await favGroup.getByRole('button', { name: '收藏 2', exact: true }).getAttribute('aria-expanded'), 'true')

  // 「已收藏」状态筛选仅显示收藏分组且默认展开
  await chooseHistoryStatus(page, manager, '已收藏')
  assert.deepEqual(await groupNames(), ['收藏'])
  assert.deepEqual(await manager.locator('.dsh-tavern-history-manager-title').allTextContents(), ['甲一', '乙一'])

  // 切回「全部状态」并归档已收藏的「乙一」：归档后移入「已归档」，保留收藏标记；恢复后回到「收藏」分组
  await chooseHistoryStatus(page, manager, '全部状态')
  await chooseManagerAction(page, row('乙一'), '归档')
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  await chooseHistoryStatus(page, manager, '已归档')
  assert.deepEqual(await groupNames(), ['已归档'])
  assert.equal(await row('乙一').locator('.dsh-tavern-history-manager-favorite').count(), 1)
  await row('乙一').getByRole('button', { name: '对话操作：乙一' }).click()
  const archivedFavMenu = page.getByRole('menu', { name: '对话操作：乙一' })
  assert.deepEqual(await archivedFavMenu.getByRole('menuitem').allTextContents(), ['打开', '重命名', '取消收藏', '恢复', '彻底删除'])
  await archivedFavMenu.getByRole('menuitem', { name: '恢复', exact: true }).click()
  await chooseHistoryStatus(page, manager, '全部状态')
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).waitFor()

  // 取消收藏两条后，「收藏」分组自动隐藏，会话回到各自人物卡分组
  await chooseManagerAction(page, row('甲一'), '取消收藏')
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  await chooseManagerAction(page, row('乙一'), '取消收藏')
  await favGroup.waitFor({ state: 'detached' })
  assert.deepEqual(await groupNames(), ['乙卡', '甲卡'])

  // 卡片模式下也支持收藏与收藏分组
  await manager.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  await manage.click()
  await manager.waitFor()
  assert.deepEqual(await groupNames(), [])
  await chooseManagerAction(page, row('工作台对话'), '收藏')
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  assert.deepEqual(await groupNames(), ['收藏'])
  await chooseManagerAction(page, row('工作台对话'), '取消收藏')
  await favGroup.waitFor({ state: 'detached' })
  assert.deepEqual(await groupNames(), [])

  assert.deepEqual(favoriteCalls, [
    { sessionId: 'a1', favorite: true },
    { sessionId: 'a1', favorite: false },
    { sessionId: 'b1', favorite: false },
    { sessionId: 'wb1', favorite: true },
    { sessionId: 'wb1', favorite: false },
  ])
  assert.deepEqual(errors, [])
})

test('会话管理在手机占满可用高度，键盘弹出后能滚到末行和使用批量操作，桌面保持原高', async t => {
  const { page } = await mountSidebar(t, { archived: [], viewport: { width: 1280, height: 800 },
    initialHistory: Array.from({ length: 24 }, (_, i) => ({ sessionId: `s${i}`, chatId: `c${i}`,
      mode: 'story', title: `存档 ${i}`, cardPath: 'a.png', cardName: '测试卡' })),
  })
  for (const css of ['tavern.css', 'theme.css']) {
    await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/' + css, import.meta.url), 'utf8') })
  }
  await page.evaluate(() => { document.documentElement.dataset.dshMotion = 'reduced' })
  await page.getByRole('button', { name: '管理', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '会话管理' })
  await dialog.waitFor()
  assert.equal(await dialog.evaluate(el => el.offsetHeight), 688)
  await page.setViewportSize({ width: 375, height: 800 })
  const height = () => dialog.evaluate(el => el.offsetHeight)
  const full = await height()
  await dialog.getByRole('checkbox', { name: '全选筛选结果' }).press('Space')
  await dialog.getByRole('searchbox').fill('存档')
  await page.evaluate(() => document.documentElement.style.setProperty('--dsh-vv-height', '460px'))
  const list = dialog.locator('.dsh-tavern-history-manager-list')
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  const last = await list.locator('.dsh-tavern-history-manager-row').last().boundingBox()
  const foot = await dialog.locator('.dsh-tavern-history-manager-foot').boundingBox()
  assert.ok(full >= 768 && full <= 800, `手机弹窗高度 ${full}`)
  assert.ok(await height() >= 428 && foot.y + foot.height <= 460)
  assert.ok(await list.evaluate(el => el.scrollTop > 0 && el.clientHeight > 0))
  assert.ok(last.y >= 0 && last.y + last.height <= foot.y + 1)
  await dialog.getByRole('button', { name: '取消选择' }).click()
  await page.evaluate(() => document.documentElement.style.removeProperty('--dsh-vv-height'))
  assert.equal(await height(), full)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
})

test('窄屏删除当前存档后保持左侧边栏打开，手动选择存档后再收起', async t => {
  const { page, errors, releaseDeletion } = await mountSidebar(t, {
    viewport: { width: 390, height: 844 },
    interactiveSessions: true,
    current: 'session-1',
    missingNativeSession: 'session-1',
    archived: [],
    initialHistory: [
      { sessionId: 'session-1', chatId: 'chat-1', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '存档一', createdAt: 2000 },
      { sessionId: 'session-2', chatId: 'chat-2', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '存档二', createdAt: 1000 },
    ],
  })
  const row = title => page.locator('.dsh-tavern-side-row').filter({ hasText: title })
  await row('存档一').waitFor()
  await row('存档二').waitFor()
  // 初始挂载或打开已有会话时，不应在窄屏下自动关闭已展开的左侧边栏。
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), [])

  // 删除当前正在查看的「存档一」：后台会补位切到「存档二」，但左侧边栏应保持打开。
  await row('存档一').getByRole('button', { name: '对话操作' }).click()
  await page.getByRole('menu', { name: '对话操作' }).getByRole('menuitem', { name: '彻底删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '确认操作' })
  await confirm.waitFor({ state: 'visible' })
  await confirm.getByRole('button', { name: '彻底删除', exact: true }).click()
  await releaseDeletion()

  await row('存档一').waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.__sidebarTestState.current === 'session-2')
  // 等一轮微任务/效应，确保不会延迟收起左侧边栏。
  await page.waitForTimeout(100)
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), [], '删除当前存档后不应自动关闭左侧边栏')

  // 用户在左侧边栏主动点击选择「存档二」后，应正常收起左侧边栏。
  await row('存档二').locator('.dsh-tavern-side-row-main').click()
  await page.waitForFunction(() => window.__sidebarTestState.toggleCalls.length === 1)
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), ['toggle'])
  assert.deepEqual(errors, [])
})


test('窄屏点击其他存档在请求主会话之前就收起，完成后不会再次切换侧栏', async t => {
  const { page, errors } = await mountSidebar(t, {
    viewport: { width: 390, height: 844 }, interactiveSessions: true, current: 'a', archived: [],
    initialHistory: ['a', 'b'].map(id => ({ sessionId: id, chatId: id, mode: 'story', cardPath: 'a.png',
      cardName: '测试卡', title: '存档' + id, createdAt: 1000, preview: { messageCount: 2 } })),
  })
  await page.locator('.dsh-tavern-side-row-main').filter({ hasText: '存档b' }).click()
  await page.waitForFunction(() => window.__sidebarTestState.current === 'b')
  assert.equal(await page.evaluate(() => window.__sidebarTestState.togglesAtOpen), 1)
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), ['toggle'])
  assert.deepEqual(errors, [])
})

test('APK 原生侧栏直达选卡、管理和空模式，返回及取消不切换网页侧栏', async t => {
  const { page, errors, deleteCalls } = await mountSidebar(t, {
    native: true, viewport: { width: 400, height: 800 }, archived: ['old'],
    initialHistory: [
      { sessionId: 'active', chatId: 'chat-active', mode: 'story', title: '存档', cardName: '测试卡' },
      { sessionId: 'old', chatId: 'chat-old', mode: 'story', title: '旧存档', cardName: '测试卡' },
    ],
  })
  await page.locator('.dsh-tavern-history-group-toggle').first().waitFor()
  await page.evaluate(() => window.attachDrawer())
  const send = (type, request, id) => page.evaluate(msg => window.sendDrawer(msg), { type, request, id })
  const received = (type, request) => page.waitForFunction(([type, request]) =>
    window.events.some(event => event.type === type && event.request === request), [type, request])
  await page.evaluate(() => window.sendDrawer({ type: 'attached', value: 4 }))
  await page.waitForFunction(() => window.events.some(e => e.layout?.modes.some(m => m.mode === 'card')))
  await send('panel', 1, 'manage')
  await received('panelReady', 1)
  await page.locator('.dsh-tavern-history-manager').waitFor()
  await send('panelBack', 1)
  await received('panelClosed', 1)
  await send('panel', 2, 'create')
  await received('panelReady', 2)
  await page.locator('.dsh-tavern-card-picker').waitFor()
  await send('panelBack', 2)
  await received('panelClosed', 2)
  await send('panel', 3, 'manage')
  await send('cancelPanel', 3)
  await received('panelClosed', 3)
  await page.locator('.dsh-tavern-history-manager').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: /^已归档/ }).click()
  await page.waitForFunction(() => window.events.some(e => e.layout?.entries.some(row => row.archived && row.session === 'old')))
  await send('panel', 4, 'deleteArchived:active')
  await received('panelFailed', 4)
  await send('panel', 5, 'deleteArchived:old')
  await received('panelReady', 5)
  const dialog = page.locator('dialog.dsh-tavern-prompt[open]')
  assert.match(await dialog.innerText(), /旧存档/)
  await dialog.getByRole('button', { name: '取消' }).click()
  await dialog.waitFor({ state: 'detached' })
  await received('panelClosed', 5)
  await send('panel', 7, 'deleteArchived:old')
  await received('panelReady', 7)
  await send('panelBack', 7)
  await received('panelClosed', 7)
  await dialog.waitFor({ state: 'detached' })
  await send('panel', 8, 'settings')
  await received('panelFailed', 8)
  await send('panel', 9, 'mode:card')
  await received('panelReady', 9)
  await send('panelBack', 9)
  await received('panelClosed', 9)
  assert.deepEqual(await page.evaluate(() => window.events.filter(e => e.type === 'panelClosed').map(e => e.restore)), [true, true, false, true, true, true])
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), [])
  assert.deepEqual(deleteCalls, [])
  assert.deepEqual(errors, [])
})

test('归档运行中会话遇 workspace/session-active 弹确认框：取消保持运行不归档，确认带 stopActivity:true 归档并保留存档', async t => {
  const { page, errors, deleteCalls } = await mountSidebar(t, {
    archived: [],
    activeArchiveSessionIds: ['active-run'],
    initialHistory: [
      { sessionId: 'active-run', chatId: 'chat-run', mode: 'story', cardName: '测试卡', title: '运行中存档' },
    ],
  })
  await page.getByRole('button', { name: '管理', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '会话管理' })
  await manager.waitFor()
  const card = manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: '运行中存档' })

  // 取消确认：不归档，无报错，保持运行
  await chooseManagerAction(page, card, '归档')
  const confirmCancel = page.getByRole('dialog', { name: '确认操作' })
  const confirmText = await confirmCancel.innerText()
  assert.match(confirmText, /测试卡 · 运行中存档/)
  assert.match(confirmText, /运行中的任务/)
  assert.match(confirmText, /仅归档/)
  assert.match(confirmText, /完整保留/)
  await confirmCancel.getByRole('button', { name: '取消', exact: true }).click()
  await confirmCancel.waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.workspaceCalls), [
    ['archiveSession', 'active-run'],
  ])
  assert.equal(await manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: '运行中存档' }).count(), 1)

  // 确认停止并归档：携带 { stopActivity: true } 且进入已归档（不触发删除 RPC）
  await chooseManagerAction(page, card, '归档')
  const confirmOk = page.getByRole('dialog', { name: '确认操作' })
  await confirmOk.getByRole('button', { name: '停止并归档', exact: true }).click()
  await confirmOk.waitFor({ state: 'detached' })
  await chooseHistoryStatus(page, manager, '已归档')
  await manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: '运行中存档' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.workspaceCalls), [
    ['archiveSession', 'active-run'],
    ['archiveSession', 'active-run'],
    ['archiveSession', 'active-run', { stopActivity: true }],
  ])
  assert.deepEqual(deleteCalls, [])
  assert.deepEqual(errors, [])
})

test('删除当前存档遇 workspace/session-active 重试后返回 binding-mismatch：保留存档、切到新会话、刷新绑定并提示错误', async t => {
  const { page, errors, deleteCalls, releaseDeletion, getListSessionCalls } = await mountSidebar(t, {
    interactiveSessions: true,
    autoOpenStatusPanel: false,
    current: 'session-old',
    activeArchiveSessionIds: ['session-old'],
    archived: [],
    extraSessions: [{ id: 'session-new', blank: false, title: '换绑存档' }],
    rebindOnDelete: { 'chat-1': 'session-new' },
    initialHistory: [
      { sessionId: 'session-old', chatId: 'chat-1', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '换绑存档', createdAt: 2000 },
      { sessionId: 'session-other', chatId: 'chat-2', mode: 'story', cardPath: 'b.png', cardName: '另一张卡', title: '其他存档', createdAt: 1000 },
    ],
  })
  const row = title => page.locator('.dsh-tavern-side-row').filter({ hasText: title })
  await row('换绑存档').waitFor()
  const listCallsBefore = getListSessionCalls()

  await row('换绑存档').hover()
  await row('换绑存档').getByRole('button', { name: '对话操作' }).click()
  await page.getByRole('menu', { name: '对话操作' }).getByRole('menuitem', { name: '彻底删除', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '确认操作' })
  await confirm.getByRole('button', { name: '彻底删除', exact: true }).click()
  await releaseDeletion()

  await page.waitForFunction(() => window.__sidebarTestState.current === 'session-new')
  await page.waitForFunction(() => {
    const el = document.querySelector('.dsh-tavern-side-row[data-native-session="session-new"]')
    return Boolean(el && el.textContent.includes('换绑存档'))
  })
  await page.locator('.dsh-tavern-dock-error[role="alert"]').filter({ hasText: '对话前台会话已变更，已取消删除' }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '选择人物卡开始游玩' }).count(), 0)
  await page.getByRole('button', { name: /^另一张卡/ }).click()
  await row('其他存档').waitFor()
  assert.ok(getListSessionCalls() > listCallsBefore)
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.workspaceCalls), [
    ['archiveSession', 'session-old'],
    ['archiveSession', 'session-old', { stopActivity: true }],
  ])
  assert.deepEqual(deleteCalls, [
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-old' }] } },
    { method: 'deleteChats', args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-old' }] } },
  ])
  assert.deepEqual(errors, [])
})

test('会话管理批量删除遇 binding-mismatch：保留存档并刷新新绑定，切到新会话并保持选中可重试', async t => {
  const { page, errors, deleteCalls, releaseDeletion, getListSessionCalls } = await mountSidebar(t, {
    interactiveSessions: true,
    autoOpenStatusPanel: false,
    current: 'session-old',
    activeArchiveSessionIds: ['session-old'],
    archived: [],
    extraSessions: [{ id: 'session-new', blank: false, title: '换绑存档' }],
    rebindOnDelete: { 'chat-1': 'session-new' },
    initialHistory: [
      { sessionId: 'session-old', chatId: 'chat-1', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '换绑存档', createdAt: 2000 },
      { sessionId: 'session-other', chatId: 'chat-2', mode: 'story', cardPath: 'b.png', cardName: '另一张卡', title: '其他存档', createdAt: 1000 },
    ],
  })
  await page.locator('.dsh-tavern-side-row').filter({ hasText: '换绑存档' }).waitFor()
  const listCallsBefore = getListSessionCalls()
  await page.locator('.dsh-tavern-history-heading').getByRole('button', { name: '管理', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '会话管理' })
  await manager.waitFor()
  const rowInManager = manager.locator('.dsh-tavern-history-manager-row').filter({ hasText: '换绑存档' })
  const checkbox = rowInManager.getByRole('checkbox', { name: '选择对话：换绑存档' })
  await checkbox.check()
  await manager.getByRole('button', { name: '彻底删除（1）', exact: true }).click()
  await page.getByRole('dialog', { name: '确认操作' }).getByRole('button', { name: '彻底删除', exact: true }).click()
  await releaseDeletion()

  await page.waitForFunction(() => window.__sidebarTestState.current === 'session-new')
  await page.waitForFunction(() => {
    const el = document.querySelector('.dsh-tavern-side-row[data-native-session="session-new"]')
    return Boolean(el && el.textContent.includes('换绑存档'))
  })
  await manager.getByRole('status').filter({ hasText: '已删除 0 个，1 个失败，可重试' }).waitFor()
  await page.locator('.dsh-tavern-dock-error[role="alert"]').filter({ hasText: '对话前台会话已变更，已取消删除' }).waitFor()
  assert.equal(await rowInManager.count(), 1)
  assert.equal(await checkbox.isChecked(), true)
  assert.ok(getListSessionCalls() > listCallsBefore)
  assert.deepEqual(deleteCalls, [
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-old' }] } },
    { method: 'deleteChats', args: { chatIds: ['chat-1'], targets: [{ chatId: 'chat-1', sessionId: 'session-old' }] } },
  ])
  assert.deepEqual(errors, [])
})
