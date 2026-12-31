import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const client = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const cardPath = 'fixture.json'
const task = { task: 'fixture/launch', label: 'Dynamic', description: 'Plugin description', order: 30 }

async function mount(t) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = [], starts = []
  let tasks = [task, { task: 'fixture/tab', label: 'Separate mode', order: 10, modeTab: { label: 'Separate mode' } }]
  let waitForStart
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://workbench.test/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main id="sidebar"></main>' })
    const method = path.split('/').at(-1)
    const args = route.request().postDataJSON()
    if (method === 'startChat') {
      starts.push(args)
      if (waitForStart) await waitForStart
    }
    const replies = {
      cardPluginScopes: { scopes: { scoped: ['other.json'] } },
      listMobileCardImports: { available: true, files: [], storageAccessible: true },
      listCards: { cards: [{ name: 'Fixture card', path: cardPath }] },
      listSessions: { sessions: [] },
      listWorkbenchTasks: { tasks },
      listWorldBooks: { standalone: [{ kind: 'file', path: 'book.json', name: 'Fixture book' }] },
      listPresets: { presets: [{ path: 'preset.json', title: 'Fixture preset' }] },
      listResources: { resources: [{ path: 'source.txt', title: 'Fixture source' }] },
      getResourceWorkspace: { path: '/fixture' },
      getCardTaskPrompt: { text: 'Configured prompt', workbench: args?.task === task.task },
    }
    return route.fulfill({ json: { ok: true, ...replies[method] } })
  })
  await page.goto('http://workbench.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: 'window.__ModuleLoader__={load(d){window.client=d.factory(name=>modules[name]||{});}};' })
  await page.addScriptTag({ content: client })
  await page.evaluate(() => {
    const React = modules.react
    const slots = {}, drafts = {}, disposers = new Map()
    const state = { current: '', byId: {} }
    let sequence = 0
    const input = {
      for({ sessionId }) {
        return {
          state: { getSnapshot: () => ({ draft: drafts[sessionId] || '' }) },
          setDraft(value) { drafts[sessionId] = value },
        }
      },
    }
    const ctx = {
      get: name => name === 'conversation' ? { input } : undefined,
      provide: (name, value) => { if (name === 'tavernUi') window.ui = value },
      inject() { return { dispose() {} } },
      effect(run, label) {
        return label === 'dsh-tavern: Tavern workspace browser' ? run() : () => {}
      },
      slots: {
        inject(_name, run) { return run() },
        register(spec, component) { slots[spec.name] = component; return () => {} },
      },
      remote: { agentPresets: { select: async () => ({ ok: true }) } },
      tavernSessionSignals: { subscribe: () => () => {} },
      sessions: {
        list: { getSnapshot: () => state },
        async refresh() {},
        async create() {
          const id = 'session-' + (++sequence)
          state.byId[id] = { status: 'ready' }
          return id
        },
        open(id) { state.current = id; render() },
        binding: () => null,
        scope: sessionId => ({ sessionId }),
      },
      workspaces: { create: async () => ({ workspaceId: 'workspace' }) },
    }
    window.client.apply(ctx)
    window.register = (owner, fail = false) => {
      const ui = Object.create(window.ui)
      ui.ctx = {
        fiber: { name: owner },
        effect(run) {
          const dispose = run()
          disposers.set(owner, dispose)
          return dispose
        },
      }
      return ui.registerWorkbenchTaskRenderer({
        id: 'fixture',
        render(props) {
          const [count, setCount] = React.useState(0)
          if (fail === true || (fail === 'update' && count > 0)) throw Error('fixture renderer failure')
          window.latest = props
          const button = React.createElement('button', {
            type: 'button', 'data-testid': 'renderer', 'data-view': props.view, 'data-busy': props.busy,
            onClick: () => setCount(count + 1),
          }, owner + ' ' + count)
          if (fail !== 'portal') return button
          return React.createElement(React.Fragment, null, button, props.view === 'home' &&
            modules['react-dom'].createPortal(React.createElement(React.Fragment, null,
              React.createElement('button', {
                type: 'button', onClick: () => { void props.startTask('edit') },
              }, 'Portal edit'),
              React.createElement('button', { type: 'button', onClick: props.closeDialog }, 'Portal close')),
            document.body))
        },
      })
    }
    window.unload = owner => disposers.get(owner)()
    window.drafts = drafts
    const root = modules['react-dom/client'].createRoot(document.getElementById('sidebar'))
    window.setWide = render
    function render(wide = true) {
      root.render(React.createElement(slots['sidebar.workspaces'], {
        wide, expandSidebar: () => render(true), useSessions: fn => fn(state), useWorkspaces: fn => fn({ items: [] }), renderSlot: () => null,
      }))
    }
    render()
  })
  const dialog = page.getByRole('dialog', { name: '选择卡片工作台起始任务' })
  const button = name => dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const renderer = page.getByTestId('renderer')
  await page.locator('[data-native-mode=card]').click()
  async function open() {
    if (!(await dialog.isVisible())) await page.getByRole('button', { name: /新建卡片工作台对话/ }).click()
    await dialog.waitFor()
  }
  return {
    page, dialog, button, renderer, starts, errors, open,
    register: (owner, fail = false) => page.evaluate(([owner, fail]) => { window.register(owner, fail) }, [owner, fail]),
    unload: owner => page.evaluate(owner => window.unload(owner), owner),
    async updateTasks(next) {
      tasks = next
      const refresh = page.waitForResponse(response => response.url().endsWith('/listWorkbenchTasks'))
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-tavern-settings-changed')))
      await refresh
      await page.waitForFunction(() => !window.latest.tasks.some(task => task.key === 'fixture/launch'))
    },
    holdStart() {
      let release
      waitForStart = new Promise(resolve => { release = resolve })
      return () => { waitForStart = null; release() }
    },
    start: key => page.evaluate(key => { void window.latest.startTask(key) }, key),
    draft: id => page.evaluate(id => window.drafts[id] || '', id),
  }
}

const focused = locator => locator.evaluate(node => node === document.activeElement)

test('首页按注册顺序选全局 renderer，公开只读任务，撤销或渲染失效时恢复宿主首页', async t => {
  const app = await mount(t)
  await app.open()
  await app.button(/新建人物卡/).first().waitFor()
  await app.page.keyboard.press('Shift+Tab')
  assert.equal(await focused(app.button('更多任务')), true)
  await app.page.keyboard.press('Tab')
  assert.equal(await focused(app.button('关闭')), true)
  await app.button('更多任务').click()
  await app.button(/Dynamic/).waitFor()
  await app.register('scoped')
  await app.register('first')
  await app.register('second')
  await app.button('first 0').waitFor()
  await assert.rejects(app.register('first'), /already registered/)
  const snapshot = await app.page.evaluate(() => {
    const { tasks } = window.latest
    return { tasks, frozen: Object.isFrozen(tasks) && tasks.every(Object.isFrozen), api: window.ui.apiVersion, capability: window.ui.capabilities.workbenchTaskRenderer }
  })
  assert.equal(snapshot.api, 15)
  assert.equal(snapshot.capability, 1)
  assert.equal(snapshot.frozen, true)
  assert.deepEqual(snapshot.tasks.map(item => item.key), ['create', 'edit', 'fixture/launch', 'mvu', 'writing-skill', 'extract', 'resource-edit', 'blank'])
  assert.deepEqual(snapshot.tasks[2], { ...task, key: task.task, primary: false, source: 'plugin' })
  assert.equal(snapshot.tasks.at(-1).task, null)

  await app.page.evaluate(() => {
    const old = window.oldRegistration = window.latest
    window.unload('first')
    void old.startTask('blank')
    old.closeDialog()
  })
  await app.button('second 0').waitFor()
  await app.unload('second')
  await app.button(/Dynamic/).waitFor()
  await app.register('first')
  await app.button('first 0').waitFor()
  await app.page.evaluate(async () => {
    await window.oldRegistration.startTask('blank')
    window.oldRegistration.closeDialog()
  })
  await app.button('first 0').waitFor()
  await app.unload('first')
  await app.register('broken', true)
  await app.button(/Dynamic/).waitFor()
  assert.equal(app.starts.length, 0)
  await app.button(/空白开始/).click()
  await app.dialog.waitFor({ state: 'detached' })
  assert.equal(app.starts.at(-1).cardTask, '')
  assert.deepEqual(app.errors, [])
})

test('渲染更新抛错后旧动作失效，默认首页仍可启动', async t => {
  const app = await mount(t)
  await app.register('theme', 'update')
  await app.open()
  await app.button('theme 0').waitFor()
  await app.page.evaluate(() => { window.failedRenderer = window.latest })
  await app.renderer.click()
  const blank = app.button(/空白开始/)
  await blank.waitFor()
  assert.equal(await app.dialog.evaluate(dialog => dialog.contains(document.activeElement)), true)
  await app.page.keyboard.press('Shift+Tab')
  assert.equal(await focused(app.button('更多任务')), true)
  await app.page.keyboard.press('Tab')
  assert.equal(await focused(app.button('关闭')), true)
  await app.page.evaluate(() => window.failedRenderer.startTask('blank'))
  assert.equal(app.starts.length, 0)
  await app.page.evaluate(async () => {
    window.failedRenderer.closeDialog()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.equal(await app.dialog.isVisible(), true)
  await blank.click()
  await app.dialog.waitFor({ state: 'detached' })
  assert.deepEqual(app.starts.map(start => start.cardTask), [''])
  assert.deepEqual(app.errors, [])
})

test('选卡和资源页使用原有选择流程，往返保留 renderer，关闭和旧动作互不串用', async t => {
  const app = await mount(t)
  await app.register('theme')
  await app.open()
  await app.renderer.click()
  await app.button('theme 1').waitFor()
  for (const [key, target] of [
    ['edit', /Fixture card/], ['mvu', /Fixture card/], ['writing-skill', /Fixture source/],
    ['extract', /Fixture source/], ['resource-edit', /Fixture book/],
  ]) {
    await app.page.evaluate(() => { window.oldHome = window.latest })
    await app.start(key)
    await app.button(target).first().waitFor()
    await app.renderer.waitFor({ state: 'hidden' })
    assert.equal(await app.renderer.getAttribute('data-view'), 'child')
    await app.page.evaluate(() => {
      void window.oldHome.startTask('create')
      void window.latest.startTask('blank')
      window.oldHome.closeDialog()
      window.latest.closeDialog()
    })
    await app.button('返回').click()
    await app.button('theme 1').waitFor()
    await app.page.evaluate(() => { void window.oldHome.startTask('create'); window.oldHome.closeDialog() })
  }
  assert.equal(app.starts.length, 0)
  await app.page.evaluate(() => { window.oldHome = window.latest; window.latest.closeDialog() })
  await app.dialog.waitFor({ state: 'detached' })
  await app.open()
  await app.button('theme 0').waitFor()
  await app.page.evaluate(() => { void window.oldHome.startTask('blank'); window.oldHome.closeDialog() })
  await app.page.locator('.dsh-tavern-picker-overlay').dispatchEvent('mousedown')
  await app.dialog.waitFor({ state: 'detached' })
  await app.open()
  await app.button('theme 0').waitFor()
  await app.start('edit')
  await app.button(/Fixture card/).first().waitFor()
  await app.unload('theme')
  await app.button('返回').click()
  await app.button(/新建人物卡/).first().waitFor()
  assert.equal(app.starts.length, 0)
  assert.deepEqual(app.errors, [])
})

test('键盘焦点随工作台页面移动，外置浮层按 view 收起，关闭后回到入口', async t => {
  const app = await mount(t)
  await app.register('theme', 'portal')
  await app.open()
  await app.button('关闭').click()
  const opener = app.page.getByRole('button', { name: /新建卡片工作台对话/ })
  await opener.focus()
  await app.page.keyboard.press('Enter')
  await app.dialog.waitFor()

  const portalEdit = app.page.getByRole('button', { name: 'Portal edit' })
  const portalClose = app.page.getByRole('button', { name: 'Portal close' })
  await portalEdit.waitFor()
  async function tabTo(key, target) {
    // The portal's position in the document can differ from its position in the React tree.
    for (let i = 0; i < 16; i++) {
      await app.page.keyboard.press(key)
      if (await focused(target)) return
    }
    assert.fail(`${key} did not reach ${target}`)
  }
  assert.equal(await focused(app.dialog), true)
  await app.page.keyboard.press('Tab')
  assert.equal(await focused(app.button('关闭')), true)
  await app.page.keyboard.press('Tab')
  assert.equal(await focused(app.renderer), true)
  await tabTo('Tab', portalEdit)
  await app.page.keyboard.press('Tab')
  assert.equal(await focused(portalClose), true)
  await app.page.keyboard.press('Shift+Tab')
  assert.equal(await focused(portalEdit), true)
  await tabTo('Shift+Tab', app.renderer)
  await tabTo('Shift+Tab', portalClose)
  await app.page.keyboard.press('Shift+Tab')
  assert.equal(await focused(portalEdit), true)

  await app.page.keyboard.press('Enter')
  await app.button(/Fixture card/).first().waitFor()
  await portalEdit.waitFor({ state: 'detached' })
  await portalClose.waitFor({ state: 'detached' })
  assert.equal(await app.dialog.evaluate(dialog => dialog.contains(document.activeElement)), true)

  await app.button('返回').focus()
  await app.page.keyboard.press('Enter')
  await portalEdit.waitFor()
  assert.equal(await focused(app.dialog), true)
  await app.page.keyboard.press('Escape')
  await app.dialog.waitFor({ state: 'detached' })
  assert.equal(await focused(opener), true)
  assert.deepEqual(app.errors, [])
})

test('折叠退场中展开使用新面板，延迟新建不抢焦点，Esc 回到入口', async t => {
  const { page, open, dialog, button } = await mount(t)
  await open()
  await button(/修改人物卡/).click()
  await button(/Fixture card/).first().waitFor()
  const opener = page.getByRole('button', { name: /新建卡片工作台对话/ })
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'))
  const old = await dialog.elementHandle()
  await page.evaluate(() => window.setWide(false))
  await page.locator('.dsh-tavern-sidebar.collapsed button').dispatchEvent('click')
  await dialog.waitFor()
  await button(/修改人物卡/).waitFor()
  const reused = await old.evaluate(node => node.isConnected)
  assert.equal(await focused(dialog), true)
  await page.keyboard.press('Tab')
  assert.equal(await focused(button('关闭')), true)
  const reload = page.waitForResponse(response => response.url().endsWith('/listCards'))
  await page.clock.runFor(200)
  await reload
  assert.deepEqual({ reused, keptFocus: await focused(button('关闭')) }, { reused: false, keptFocus: true })
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await focused(opener), true)
})

test('导入子弹窗内按 Escape 保留子弹窗和外层工作台', async t => {
  const app = await mount(t)
  await app.open()
  await app.button(/修改人物卡/).click()
  await app.button('导入人物卡').click()
  const picker = app.dialog.getByRole('dialog', { name: '从手机下载目录导入人物卡' })
  const search = picker.getByRole('searchbox')
  await search.click()
  await app.page.keyboard.press('Escape')
  assert.equal(await app.dialog.isVisible(), true)
  assert.equal(await picker.isVisible(), true)
  assert.equal(await focused(search), true)

  await picker.getByRole('button', { name: '关闭', exact: true }).click()
  await picker.waitFor({ state: 'detached' })
  assert.equal(await app.dialog.isVisible(), true)
  await app.button('返回').click()
  await app.button(/修改人物卡/).waitFor()
  await app.page.keyboard.press('Escape')
  await app.dialog.waitFor({ state: 'detached' })
  assert.equal(app.starts.length, 0)
  assert.deepEqual(app.errors, [])
})

test('原有启动链处理内置、空白和动态任务，busy 防同帧重复启动与关闭', async t => {
  const app = await mount(t)
  await app.register('theme')
  await app.open()
  await app.button('theme 0').waitFor()
  const release = app.holdStart()
  const started = app.page.waitForRequest('**/startChat')
  await app.page.evaluate(() => {
    const { startTask, closeDialog } = window.latest
    void startTask('create')
    void startTask('blank')
    closeDialog()
  })
  try {
    await app.page.locator('[data-busy=true]').waitFor()
    // Busy becomes visible before the route handler necessarily sees startChat.
    assert.equal((await started).postDataJSON().cardTask, 'create')
    await app.start('fixture/launch')
    await app.page.evaluate(() => window.latest.closeDialog())
    await app.button('关闭').focus()
    await app.page.keyboard.press('Escape')
    assert.equal(await app.dialog.isVisible(), true)
  } finally { release() }
  await app.dialog.waitFor({ state: 'detached' })
  assert.deepEqual(app.starts.map(start => start.cardTask), ['create'])
  assert.match(await app.draft(app.starts[0].sessionId), /^\/create-card\b/)
  await app.open()
  await app.button('theme 0').waitFor()
  await app.start('blank')
  await app.dialog.waitFor({ state: 'detached' })
  assert.equal(app.starts.at(-1).cardTask, '')
  assert.equal(await app.draft(app.starts.at(-1).sessionId), '')

  await app.open()
  await app.button('theme 0').waitFor()
  await app.start(task.task)
  await app.dialog.waitFor({ state: 'detached' })
  assert.equal(app.starts.at(-1).cardTask, task.task)
  assert.equal(await app.draft(app.starts.at(-1).sessionId), 'Configured prompt')
  await app.open()
  await app.button('theme 0').waitFor()
  await app.updateTasks([])
  await app.start(task.task)
  await app.start('fixture/tab')
  assert.equal(app.starts.length, 3)
  assert.deepEqual(app.errors, [])
})

test('二级页确认沿用目标卡、剧本、世界书与预设的任务和引用', async t => {
  const app = await mount(t)
  await app.register('theme')
  for (const [key, target, confirm, expectedTask, path] of [
    ['edit', /Fixture card/, null, 'edit', cardPath],
    ['mvu', /Fixture card/, null, 'mvu', cardPath],
    ['writing-skill', /Fixture source/, /用已选.*项开始/, 'writing-skill', 'source.txt'],
    ['extract', /Fixture source/, /用已选.*份剧本开始/, 'extract', 'source.txt'],
    ['resource-edit', /Fixture source/, '用已选目标开始', 'script', 'source.txt'],
    ['resource-edit', /Fixture book/, '用已选目标开始', 'worldbook', 'book.json'],
    ['resource-edit', /Fixture preset/, '用已选目标开始', 'preset', 'preset.json'],
  ]) {
    await app.open()
    await app.button('theme 0').waitFor()
    await app.start(key)
    await app.button(target).first().click()
    if (confirm) await app.button(confirm).click()
    await app.dialog.waitFor({ state: 'detached' })
    const started = app.starts.at(-1)
    assert.equal(started.cardTask, expectedTask)
    if (!confirm) assert.equal(started.path, path)
    assert.ok((await app.draft(started.sessionId)).includes(path))
  }
  assert.deepEqual(app.errors, [])
})
