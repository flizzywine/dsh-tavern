import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import {installDesktopTheme,setDesktopDark} from './fixtures/desktop-theme.mjs'
import { browserReactScript } from './fixtures/browser-react.mjs'

async function mountSidebar(t, { initialHistory, archived, statuses = {}, recentReplyFirst = false, current = '', backfillPreviews = () => ({}), viewport, interactiveSessions = false } = {}) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', ...(viewport ? { viewport } : {}) })
  page.setDefaultTimeout(5000)
  const errors = [], deleteCalls = [], favoriteCalls = []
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
    if (method === 'getTavernSettings') return route.fulfill({ json: { ok: true, settings: { recentReplyFirst } } })
    if (method === 'listSessions') return route.fulfill({ json: { ok: true, sessions: history } })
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
        history = history.filter(item => !args.chatIds.includes(item.chatId))
        return route.fulfill({ json: { ok: true, results } })
      })
    }
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: 'window.__ModuleLoader__={load(d){window.client=d.factory(name=>modules[name]||{});}};' })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(({ archived, current, initialHistory, statuses, interactiveSessions }) => {
    const live = new Map(Object.entries(statuses))
    const slots = {}, listeners = new Set(), sessionListeners = new Set()
    const byId = interactiveSessions
      ? Object.fromEntries(initialHistory.map(item => [item.sessionId, { id: item.sessionId, blank: false, title: item.title || item.cardName || '' }]))
      : {}
    let sessionState = { current, byId }
    function setCurrentSession(nextId) {
      sessionState = { ...sessionState, current: nextId }
      for (const listener of sessionListeners) listener()
    }
    const toggleCalls = []
    window.__sidebarTestState = {
      delaySession(id) {
        const summary = byId[id]
        delete byId[id]
        this.refreshCount = 0
        const pending = new Promise(resolve => {
          this.release = () => { byId[id] = summary; resolve() }
        })
        this.refresh = () => { this.refreshCount++; return pending }
      },
      get current() { return sessionState.current },
      get toggleCalls() { return toggleCalls.slice() },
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
        refresh: async () => window.__sidebarTestState.refresh?.(),
        binding: () => null,
      },
      layout: { toggleSidebar() { toggleCalls.push('toggle') } },
      workspaces: {
        async archiveSession(id) { setArchived([...new Set([...workspace.archivedSessionIds, id])]) },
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
      useSessionStatus: select => select(live),
      useSessions: select => select(interactiveSessions ? React.useSyncExternalStore(subscribeSessions, () => sessionState) : sessionState),
      useWorkspaces: select => select(React.useSyncExternalStore(subscribe, () => workspace)),
      renderSlot: () => null,
    }))
  }, { archived, current, initialHistory, statuses, interactiveSessions })
  return { page, errors, deleteCalls, favoriteCalls, releaseDeletion, updatePreviews }
}

async function chooseHistoryStatus(page, manager, status) {
  await manager.getByRole('button', { name: /^按状态筛选/ }).click()
  await page.getByRole('menu', { name: '按状态筛选' }).getByRole('menuitemradio', { name: status, exact: true }).click()
}

async function chooseManagerAction(page, row, action) {
  await row.getByRole('button', { name: /^对话操作：/ }).click()
  await page.getByRole('menu', { name: /^对话操作：/ }).getByRole('menuitem', { name: action, exact: true }).click()
}

test('侧栏归档可恢复，点击管理直接打开宽屏页批量删除', async t => {
  const { page, errors, deleteCalls, releaseDeletion } = await mountSidebar(t, {
    archived: ['archived'],
    initialHistory: [
      { sessionId: 'active', chatId: 'chat-active', mode: 'story', cardName: '测试卡', title: '普通存档' },
      { sessionId: 'archived', chatId: 'chat-archived', mode: 'story', cardName: '测试卡', title: '旧归档',
        preview: { floorNo: 1, messageCount: 1, openingText: '旧存档的开场。' } },
    ],
  })
  const row = title => page.locator('.dt-directory-row').filter({ hasText: title })
  const rowAction = name => page.getByRole('menu').getByRole('menuitem', { name, exact: true })
  const menu = async title => {
    const target = row(title)
    await target.hover()
    await target.getByRole('button', { name: /^管理 / }).click()
  }
  const archiveToggle = page.locator('.dt-directory-scroll').getByRole('button', { name: /^已归档/ })
  await page.getByRole('button', { name: /^测试卡/ }).click()
  await row('普通存档').waitFor()
  assert.equal(await page.locator('.dt-directory-group > button:first-child').last().getAttribute('title'), '已归档')
  assert.equal(await archiveToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await row('旧归档').count(), 0)
  await archiveToggle.click()
  await row('旧归档').waitFor()

  const manage = page.locator('.dt-directory-line').getByRole('button', { name: '管理', exact: true })
  const manager = page.getByRole('dialog', { name: '会话管理' })
  assert.equal(await manage.count(), 1)
  assert.equal(await page.getByRole('button', { name: /^筛选会话/ }).count(), 0)
  assert.equal(await manage.locator('svg').count(), 1)
  assert.equal(await manage.innerText(), '')
  await manage.click()
  await manager.waitFor()
  await chooseHistoryStatus(page, manager, '已归档')
  await manager.getByText('旧归档', { exact: true }).waitFor()
  assert.equal(await manager.getByText('普通存档', { exact: true }).count(), 0)
  await chooseHistoryStatus(page, manager, '全部状态')
  const activeCard = manager.locator('.dt-history-row').filter({ hasText: '普通存档' })
  const batchActions = manager.locator('.dt-history-foot')
  assert.equal(await batchActions.count(), 0)
  assert.equal(await activeCard.getByRole('button').count(), 1)
  await chooseManagerAction(page, activeCard, '归档')
  await chooseHistoryStatus(page, manager, '已归档')
  await chooseManagerAction(page, activeCard, '恢复')
  assert.deepEqual(deleteCalls, [])
  await activeCard.waitFor({ state: 'detached' })
  await row('普通存档').waitFor()
  const archivedCard = manager.locator('.dt-history-row')
  const selectArchived = archivedCard.getByRole('checkbox', { name: '选择对话：旧归档' })
  await archivedCard.locator('.dt-history-preview').click()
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
  assert.equal(await selectArchived.isChecked(), false)
  await confirmation.getByRole('button', { name: '取消', exact: true }).click()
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
  assert.equal(await page.locator('.dt-directory-row').count(), 1)
  await releaseDeletion()
  await manager.getByRole('status').filter({ hasText: '已删除 1 个' }).waitFor()
  await page.keyboard.press('Escape')
  await manager.waitFor({ state: 'detached' })

  // 彻底删除先归档再删记录：删除还没完成时，这条不能出现在「已归档」里给人点「恢复到历史」。
  await menu('普通存档')
  await rowAction('彻底删除').click()
  await page.getByRole('dialog').getByRole('button', { name: '彻底删除', exact: true }).click()
  await row('普通存档').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.dt-directory-row').count(), 0)
  assert.equal(await archiveToggle.count(), 0)
  await releaseDeletion()
  assert.deepEqual(deleteCalls, [
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-archived'] } },
    { method: 'deleteChats', args: { chatIds: ['chat-archived'] } },
    { method: 'prepareDeleteChats', args: { chatIds: ['chat-active'] } },
    { method: 'deleteChats', args: { chatIds: ['chat-active'] } },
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
  const head = name => page.locator('.dt-directory-group > button:first-child').filter({ hasText: name })
  const menu = page.getByRole('menu', { name: '甲卡 操作' })
  const row = title => page.locator('.dt-directory-row').filter({ hasText: title })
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
  assert.equal(await manager.locator('.dt-history-row').count(), 1)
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
      const sidebar = page.locator('.dt-directory-scroll')
      const activeNames = ['乙卡', '甲卡', '未命名人物卡']
      for (const name of activeNames) await sidebar.getByRole('button', { name: new RegExp('^' + name) }).click()
      const sidebarTitles = await sidebar.locator('.dt-directory-row [data-list-item] > span:last-child > span:first-child').allTextContents()
      assert.deepEqual(sidebarTitles, recentReplyFirst ? ['乙旧', '乙新', '甲旧', '甲新', '无卡对话'] : ['乙新', '乙旧', '甲新', '甲旧', '无卡对话'])

      const manage = page.getByRole('button', { name: '管理', exact: true })
      await manage.click()
      const manager = page.getByRole('dialog', { name: '会话管理' })
      const groups = manager.locator('.dt-history-group')
      const groupNames = () => groups.evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
      const managerTitles = () => manager.locator('.dt-history-title').allTextContents()
      const archived = manager.getByRole('region', { name: '已归档', exact: true })
      await archived.waitFor()
      assert.deepEqual(await groupNames(), await sidebar.locator('.dt-directory-label > span').allTextContents())
      assert.deepEqual(await managerTitles(), sidebarTitles)
      assert.equal(await archived.getByRole('button', { expanded: false }).count(), 1)

      const cardGroup = manager.getByRole('region', { name: '乙卡', exact: true })
      const cardToggle = cardGroup.getByRole('button', { name: '乙卡 2', exact: true })
      await cardToggle.click()
      assert.equal(await cardToggle.getAttribute('aria-expanded'), 'false')
      assert.deepEqual(await managerTitles(), sidebarTitles.slice(2))
      assert.deepEqual(await sidebar.locator('.dt-directory-row [data-list-item] > span:last-child > span:first-child').allTextContents(), sidebarTitles)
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

      await page.getByRole('radio', { name: '卡片', exact: true }).click()
      await manage.click()
      await manager.getByRole('button', { name: '关闭', exact: true }).waitFor()
      assert.deepEqual(await groupNames(), [])
      assert.deepEqual(await managerTitles(), await sidebar.locator('.dt-directory-row [data-list-item] > span:last-child > span:first-child').allTextContents())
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
  assert.ok(await manager.evaluate(node => node.matches('.dt-history[aria-modal=true]')))
  assert.equal(await manager.getByRole('searchbox', { name: '搜索会话' }).count(), 1)
  assert.ok(await manager.evaluate(node => node.scrollWidth <= node.clientWidth))
  const trigger = manager.getByRole('button', { name: /^按人物卡筛选：/ })
  const picker = page.getByRole('listbox')
  const search = page.getByRole('searchbox', { name: '搜索人物卡' })
  const list = picker
  const titles = () => manager.locator('.dt-history-title').allTextContents()

  await trigger.click()
  await picker.waitFor()
  await search.evaluate(input => {
    if (document.activeElement !== input) throw new Error('打开人物卡筛选后应自动聚焦搜索框')
  })
  // The phone sheet slides in from below the viewport.
  await picker.evaluate(el => Promise.all(el.closest('[role=dialog]').getAnimations().map(a => a.finished)))
  const bounds = await picker.boundingBox()
  // Both the desktop popup and the mobile sheet must stay inside the viewport.
  assert.ok(bounds.width <= 390 && bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 720)
  assert.equal(await list.evaluate(element => element.clientHeight < element.scrollHeight), true)
  assert.equal(await list.getByRole('option').count(), 32)

  await search.fill('同名人物卡')
  assert.deepEqual(await list.getByRole('option').allTextContents(), ['同名人物卡旧版/同名人物卡.png', '同名人物卡新版/同名人物卡.png'])
  await search.fill('不存在的人物卡')
  await picker.getByText('没有匹配的人物卡').waitFor()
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
  await list.getByRole('option', { name: longName, exact: true }).click()
  assert.deepEqual(await titles(), ['长标题存档'])
  assert.ok((await trigger.boundingBox()).width < 390)
  await trigger.click()
  await list.getByRole('option', { name: '全部人物卡', exact: true }).click()
  assert.equal((await titles()).length, initialHistory.length)
  assert.deepEqual(errors, [])
})

test('长预览的三点菜单不遮住按钮，点击外部或 Esc 也能关', async t => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    initialHistory: [{
      sessionId: 'long', chatId: 'chat-long', mode: 'story', title: '长预览',
      cardName: '示例卡', cardPath: 'example.png',
      preview: { turnCount: 1, replyText: '这是一段足够长的预览内容。'.repeat(160) },
    }],
  })
  await page.setViewportSize({ width: 1100, height: 680 })
  for (const asset of ['../tavern-plugin/lib/client-assets/tavern.css', '../tavern-plugin/lib/client-assets/theme.css']) {
    await page.addStyleTag({ content: await readFile(new URL(asset, import.meta.url), 'utf8') })
  }
  await page.addStyleTag({ content: 'main { width: 260px; }' })
  const sidebar = page.locator('.dsh-tavern-sidebar')
  await sidebar.getByRole('button', { name: /^示例卡/ }).click()
  await sidebar.getByRole('button', { name: '展开预览' }).press('Enter')
  const trigger = sidebar.getByRole('button', { name: /^管理 / })
  const popup = page.getByRole('menu')
  const openMenu = async () => {
    await sidebar.locator('.dt-directory-row').hover()
    await trigger.click()
    await popup.waitFor()
  }
  await openMenu()
  assert.deepEqual(await popup.getByRole('menuitem').allTextContents(), ['重命名', '收藏', '归档', '救援存档', '彻底删除'])
  assert.ok((await popup.boundingBox()).width <= 260)
  const triggerHit = await trigger.evaluate(button => {
    const rect = button.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    const menu = document.querySelector('[role=menu]')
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
  const row = page.locator('.dt-directory-row')
  await row.getByText('第十一楼正文').waitFor()
  assert.deepEqual(backfillCalls, ['chat-long'])
  assert.equal(await row.getByText('11 楼', { exact: true }).count(), 0)
  assert.equal(await row.getByText('旧正文').count(), 0)
  assert.equal(await row.getByText('刚才的输入').count(), 0)
  const expand = row.locator('[aria-label=展开预览],[aria-label=收起预览]')
  assert.equal(await expand.getAttribute('aria-expanded'), 'false')
  await row.hover()
  await expand.click()
  assert.equal(await expand.getAttribute('aria-expanded'), 'true')
  assert.equal(await row.locator('[data-expanded=true]').textContent(), '第十一楼正文')
  assert.equal(await row.textContent().then(text => text.includes('11 楼')), false)
  await row.hover()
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
  const manage = page.locator('.dt-directory-line').getByRole('button', { name: '管理', exact: true })
  const manager = page.getByRole('dialog', { name: '会话管理' })
  const groups = manager.locator('.dt-history-group')
  const groupNames = () => groups.evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
  const row = title => manager.locator('.dt-history-row').filter({ hasText: title })

  await manage.click()
  await manager.waitFor()

  // 初始：已收藏的「乙一」置顶在「收藏」分组，未收藏的按人物卡分组展示，且乙卡不再重复出现
  assert.deepEqual(await groupNames(), ['收藏', '甲卡'])
  const favGroup = manager.getByRole('region', { name: '收藏', exact: true })
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  assert.equal(await favGroup.locator('.dt-history-card').textContent(), '乙卡')
  assert.equal(await favGroup.locator('.dt-history-favorite').count(), 1)

  // 未收藏项的菜单包含「收藏」，当前正在打开的会话「甲一」收藏后移入「收藏」分组
  await row('甲一').getByRole('button', { name: '对话操作：甲一' }).click()
  const activeMenu = page.getByRole('menu', { name: '对话操作：甲一' })
  assert.deepEqual(await activeMenu.getByRole('menuitem').allTextContents(), ['打开', '重命名', '收藏', '归档', '彻底删除'])
  await activeMenu.getByRole('menuitem', { name: '收藏', exact: true }).click()
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).waitFor()
  assert.deepEqual(await favGroup.locator('.dt-history-title').allTextContents(), ['甲一', '乙一'])
  assert.equal(await row('甲一').evaluate(el => !!el.querySelector('[aria-current=true]')), true)

  // 收藏分组支持折叠与展开
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).click()
  assert.equal(await favGroup.getByRole('button', { name: '收藏 2', exact: true }).getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await manager.locator('.dt-history-title').allTextContents(), ['甲二'])
  await favGroup.getByRole('button', { name: '收藏 2', exact: true }).click()
  assert.equal(await favGroup.getByRole('button', { name: '收藏 2', exact: true }).getAttribute('aria-expanded'), 'true')

  // 「已收藏」状态筛选仅显示收藏分组且默认展开
  await chooseHistoryStatus(page, manager, '已收藏')
  assert.deepEqual(await groupNames(), ['收藏'])
  assert.deepEqual(await manager.locator('.dt-history-title').allTextContents(), ['甲一', '乙一'])

  // 切回「全部状态」并归档已收藏的「乙一」：归档后移入「已归档」，保留收藏标记；恢复后回到「收藏」分组
  await chooseHistoryStatus(page, manager, '全部状态')
  await chooseManagerAction(page, row('乙一'), '归档')
  await favGroup.getByRole('button', { name: '收藏 1', exact: true }).waitFor()
  await chooseHistoryStatus(page, manager, '已归档')
  assert.deepEqual(await groupNames(), ['已归档'])
  assert.equal(await row('乙一').locator('.dt-history-favorite').count(), 1)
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
  await page.getByRole('radio', { name: '卡片', exact: true }).click()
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
  const list = dialog.locator('.dt-history-list')
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  const last = await list.locator('.dt-history-row').last().boundingBox()
  const foot = await dialog.locator('.dt-history-foot').boundingBox()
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
    archived: [],
    initialHistory: [
      { sessionId: 'session-1', chatId: 'chat-1', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '存档一', createdAt: 2000 },
      { sessionId: 'session-2', chatId: 'chat-2', mode: 'story', cardPath: 'a.png', cardName: '测试卡', title: '存档二', createdAt: 1000 },
    ],
  })
  const row = title => page.locator('.dt-directory-row').filter({ hasText: title })
  await row('存档一').waitFor()
  await row('存档二').waitFor()
  // 初始挂载或打开已有会话时，不应在窄屏下自动关闭已展开的左侧边栏。
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), [])

  // 删除当前正在查看的「存档一」：后台会补位切到「存档二」，但左侧边栏应保持打开。
  await row('存档一').hover()
  await row('存档一').getByRole('button', { name: /^管理 / }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: '彻底删除', exact: true }).click()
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
  await row('存档二').locator('[data-list-item]').click()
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
  await page.locator('.dt-directory-row [data-list-item]').filter({ hasText: '存档b' }).click()
  await page.waitForFunction(() => window.__sidebarTestState.current === 'b')
  assert.equal(await page.evaluate(() => window.__sidebarTestState.togglesAtOpen), 1)
  assert.deepEqual(await page.evaluate(() => window.__sidebarTestState.toggleCalls), ['toggle'])
  assert.deepEqual(errors, [])
})

test('桌面共享目录在 240–280px 亮暗主题下截断长标题，展开正文并搜索', async (t) => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    current: 'long',
    initialHistory: [
      {
        sessionId: 'long',
        chatId: 'chat-long',
        mode: 'story',
        title: '雨夜旅店'.repeat(22),
        cardPath: 'inn.png',
        cardName: '旅店'.repeat(32),
        preview: {
          latest: true,
          floorNo: 7,
          turnCount: 3,
          lastRole: 'assistant',
          messageCount: 7,
          replyText: '风吹过窗外的银杏树。'.repeat(16),
        },
      },
    ],
  })
  await installDesktopTheme(page)
  await page.addStyleTag({
    content: 'main{width:260px;height:680px;margin-top:24px;background:var(--dsw-specific-sidebar-fill)}',
  })
  const dir = page.locator('.dt-directory')
  const row = dir.locator('.dt-directory-row')
  const aligned = () =>
    row.evaluate((el) => {
      const center = (node) => {
        const r = node.getBoundingClientRect()
        return r.top + r.height / 2
      }
      const title = el.querySelector('[data-session-id] > span:last-child > span:first-child')
      const actions = Array.from(el.querySelectorAll('button:not([data-session-id])'))
      return actions.length === 2 && actions.every((action) => Math.abs(center(action) - center(title)) <= 2)
    })
  assert.ok(
    await dir.locator('.dt-directory-line').evaluate((el) => {
      const [search, manage] = Array.from(el.querySelectorAll('button'), (button) =>
        button.getBoundingClientRect(),
      )
      const line = el.getBoundingClientRect()
      return (
        search.right <= manage.left &&
        manage.left - search.right <= 6 &&
        search.top === manage.top &&
        el.querySelectorAll('button').length === 2 &&
        line.right - manage.right <= 2 &&
        el.querySelector('.dt-directory-heading').textContent === '游玩历史' &&
        el.querySelector('.dt-directory-heading').getBoundingClientRect().left === line.left
      )
    }),
  )
  const summary = await row.locator('[data-session-id] > span:last-child > span:nth-child(2)').elementHandle()
  const before = await summary.boundingBox()
  await row.hover()
  assert.ok(await aligned())
  assert.deepEqual(await summary.boundingBox(), before, '悬停操作只占用标题行')
  await dir.getByRole('button', { name: '展开预览' }).click()
  assert.ok(await aligned())
  assert.deepEqual(await summary.boundingBox(), { ...before, height: before.height * 3 }, '原摘要在原位展开到三行')
  assert.ok(await summary.evaluate(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).webkitLineClamp === '3'))
  await dir.getByRole('button', { name: '收起预览' }).click()
  assert.deepEqual(await summary.boundingBox(), before)
  await dir.getByRole('button', { name: '展开预览' }).click()
  const shots = process.env.TAVERN_MOBILE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  for (const width of [240, 260, 280])
    for (const dark of [false, true]) {
      await setDesktopDark(page, dark)
      await page.locator('main').evaluate((el, w) => (el.style.width = w + 'px'), width)
      await dir.locator('.dt-directory-row [data-expanded=true]').waitFor()
      assert.equal(
        await dir.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.querySelector('.dt-directory-scroll').scrollWidth <= el.clientWidth + 1,
        ),
        true,
      )
      if (shots)
        await page.locator('main').screenshot({ path: shots + '/desktop-' + width + '-' + dark + '.png' })
      await dir.getByRole('button', { name: '搜索会话' }).click()
      assert.equal(await dir.getByRole('searchbox').evaluate((el) => document.activeElement === el), true)
      await dir.getByRole('searchbox').fill('未找到')
      await dir.getByText('没有匹配的会话').waitFor()
      await dir.getByRole('searchbox').fill('银杏')
      await dir.locator('[data-selected]').waitFor()
      await dir.getByRole('searchbox').press('Escape')
      await dir.getByRole('button', { name: '搜索会话' }).waitFor()
    }
  assert.deepEqual(errors, [])
})

test('会话管理在窄屏和桌面保持工具、列表和批量操作可达', async (t) => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    initialHistory: Array.from({ length: 40 }, (_, i) => ({
      sessionId: 's' + i,
      chatId: 'c' + i,
      mode: 'story',
      title: '第' + i + '局' + '长标题'.repeat(30),
      cardName: '测试卡',
      cardPath: 'card.png',
      preview: {
        latest: true,
        turnCount: 3,
        messageCount: 11,
        floorNo: 11,
        replyText: '旅店的钟声。'.repeat(32),
      },
    })),
  })
  await installDesktopTheme(page)
  await page.getByRole('button', { name: '管理', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '会话管理' })
  await dialog.getByRole('checkbox', { name: '全选筛选结果' }).check()
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await dialog.getByRole('button', { name: '归档所选（40）' }).waitFor()
    assert.ok(
      await dialog.evaluate((el) => {
        const list = el.querySelector('.dt-history-list')
        const search = el.querySelector('input[type=search]').getBoundingClientRect()
        const filters = el.querySelector('.dt-history-filters').getBoundingClientRect()
        const row = list.querySelector('.dt-history-row')
        const body = row.querySelector('.dt-history-copy').getBoundingClientRect()
        const more = row.querySelector('[aria-haspopup]').getBoundingClientRect()
        const foot = el.querySelector('footer').getBoundingClientRect()
        const archive = el.querySelector('footer button')
        const rect = archive.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        list.scrollTop = list.scrollHeight
        return (
          archive.contains(hit) &&
          body.width / row.clientWidth > 0.75 &&
          filters.right <= el.getBoundingClientRect().right &&
          /^rgb\(/.test(getComputedStyle(el).backgroundColor) &&
          list.scrollTop > 0 &&
          list.scrollWidth <= list.clientWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          (filters.top >= search.bottom || filters.left >= search.right) &&
          more.left >= body.right - 1 &&
          foot.bottom <= innerHeight &&
          foot.top >= list.getBoundingClientRect().bottom - 1
        )
      }),
    )
  }
  assert.deepEqual(errors, [])
})

test('共享目录按宿主状态累计未读，筛选排除归档、失败和生成中的会话', async t => {
  const ids = ['new', 'archived', 'failed', 'running', 'read']
  const { page, errors } = await mountSidebar(t, {
    archived: ['archived'],
    initialHistory: ids.map(id => ({
      sessionId: id, chatId: id, title: '存档-' + id, mode: 'story', cardName: '旅店', cardPath: 'inn.json',
    })),
    statuses: {
      new: { completionUnread: true, completedTurn: 5, readTurn: 2 },
      archived: { completionUnread: true },
      failed: { completionUnread: true, completionFailed: true },
      running: { completionUnread: true, running: true },
    },
  })
  await page.getByRole('button', {name:'未读回复 · 3'}).click()
  await page.getByText('新回复 3', {exact:true}).waitFor()
  for (const id of ids.slice(1)) assert.equal(await page.getByText('存档-' + id, {exact:true}).count(), 0)
  await page.getByRole('button', {name:'未读回复 · 3'}).click()
  await page.getByRole('button', {name:/^旅店 · /}).click()
  await page.getByText('存档-read', {exact:true}).waitFor()
  assert.deepEqual(errors, [])
})

test('左栏长分组单独追加，滚到底只加载末组', async t => {
  const { page, errors } = await mountSidebar(t, {
    archived: [],
    initialHistory: Array.from({ length: 120 }, (_, i) => ({
      sessionId: 's' + i, chatId: 'c' + i, mode: 'story', title: '存档' + i,
      cardName: i < 60 ? '甲卡' : '乙卡', cardPath: i < 60 ? 'a.png' : 'b.png',
    })),
  })
  await page.addStyleTag({ content: '.dt-directory-scroll{height:360px;overflow:auto}.dt-directory-row{min-height:50px}' })
  const heads = page.locator('.dt-directory-group > button:first-child')
  await heads.first().click()
  await heads.nth(1).click()
  const rows = page.locator('.dt-directory-row')
  assert.equal(await rows.count(), 48)
  await page.locator('.dt-directory-scroll').evaluate(el => { el.scrollTop = el.scrollHeight })
  await rows.nth(71).waitFor({ state: 'attached' })
  assert.equal(await rows.count(), 72)
  await page.getByRole('button', { name: '加载更多' }).first().click()
  assert.equal(await rows.count(), 96)

  const list = page.locator('.dt-directory-scroll')
  await list.evaluate(el => { el.scrollTop = 1680 })
  await page.getByRole('button', { name: '搜索会话' }).click()
  const field = page.getByRole('searchbox')
  await field.dispatchEvent('compositionstart')
  await field.fill('cun')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await rows.count(), 96, '输入法组字期间不清空原列表')
  await field.fill('存档1')
  await field.dispatchEvent('compositionend', { data: '存档1' })
  await page.waitForFunction(() => document.querySelectorAll('.dt-directory-row').length === 31)
  assert.equal(await list.evaluate(el => el.scrollTop), 0)
  const result = await rows.filter({ hasText: '存档11' }).first().elementHandle()
  await field.fill('存档11')
  await page.waitForFunction(() => document.querySelectorAll('.dt-directory-row').length === 11)
  assert.ok(await result.evaluate(el => el.isConnected), '连续缩小搜索范围时保留仍匹配的行')
  await field.fill('不存在')
  await page.getByText('没有匹配的会话').waitFor()
  await field.press('Escape')
  await rows.nth(95).waitFor({ state: 'attached' })
  assert.equal(await list.evaluate(el => el.scrollTop), 1680)
  assert.deepEqual(errors, [])
})

test('切换会话时合并重复点击，延迟返回的存档不会覆盖最后选择', async t => {
  const { page, errors } = await mountSidebar(t, {
    interactiveSessions: true, current: 'a', archived: [],
    initialHistory: ['a', 'b', 'c'].map(id => ({ sessionId: id, chatId: id, mode: 'story', cardPath: 'a.png',
      cardName: '测试卡', title: '存档' + id, preview: { messageCount: 2 } })),
  })
  const row = id => page.locator('.dt-directory-row [data-list-item]').filter({ hasText: '存档' + id })
  await row('b').waitFor()
  await page.evaluate(() => window.__sidebarTestState.delaySession('b'))
  await row('b').dblclick()
  await page.locator('[aria-busy="true"][data-session-id="b"]').waitFor()
  assert.equal(await page.evaluate(() => window.__sidebarTestState.refreshCount), 1)
  await row('c').click()
  await page.waitForFunction(() => window.__sidebarTestState.current === 'c')
  await page.evaluate(async () => {
    window.__sidebarTestState.release()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.equal(await page.evaluate(() => window.__sidebarTestState.current), 'c')
  assert.equal(await page.locator('.dt-directory [aria-busy=true]').count(), 0)
  assert.equal(await page.locator('.dt-directory [role=alert]').count(), 0)
  assert.deepEqual(errors, [])
})

test('连续切换会话预览时标题留在原处，靠近底部只移动到刚好可读', async t => {
  const { page } = await mountSidebar(t, {
    archived: [], current: 'p0',
    initialHistory: Array.from({ length: 12 }, (_, i) => ({
      sessionId: 'p' + i, chatId: 'p' + i, mode: 'story', cardPath: 'a.png',
      cardName: '测试卡', title: '存档' + i, createdAt: 2000 - i,
      preview: { latest: true, floorNo: 7, turnCount: 3, lastRole: 'assistant', messageCount: 7, replyText: '风吹过窗外的银杏树。'.repeat(16) }
    }))
  })
  await page.addStyleTag({ content: 'main{width:265px}.dt-directory-scroll{height:330px;flex:none;overflow-anchor:none}' })
  const list = page.locator('.dt-directory-scroll')
  const rows = list.locator('.dt-directory-row')
  await rows.nth(6).waitFor()
  const expand = async index => {
    const row = rows.nth(index)
    await row.hover()
    const before = (await row.boundingBox()).y
    await row.getByRole('button', { name: '展开预览' }).click()
    await row.locator('[data-expanded=true]').waitFor()
    return (await row.boundingBox()).y - before
  }
  await expand(1)
  await list.evaluate(el => { el.scrollTop = 100 })
  assert.ok(Math.abs(await expand(3)) <= 1, '展开新行时上一行收拢不应把点击位置拉走')
  await rows.nth(3).getByRole("button", { name: "收起预览" }).click()
  const last = rows.nth(6)
  await last.evaluate(el => {
    const list = el.closest('.dt-directory-scroll')
    list.scrollTop += el.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom
  })
  await expand(6)
  const bounds = await list.boundingBox(), box = await last.boundingBox()
  assert.ok(Math.abs(bounds.y + bounds.height - box.y - box.height) <= 1)
})
