import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installBundledTavernPlugins } from '../bin/bundled-tavern-plugins.mjs'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('本局设置不展示或请求正文生成配置', async t => {
  const { page, calls } = await openTavernSettings(t, { sessionId: 'game', browserExecutable: process.env.PLAYWRIGHT_EXECUTABLE_PATH, respond(method) {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: '你' } }
    if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [], foregroundTools: [] }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'listGamePlugins') return { plugins: { plugins: [], errors: [], settings: [], tasks: { settlement: [], manual: [] } } }
  } })
  const sessionSettings = page.getByRole('region', { name: '本局设置', exact: true })
  await sessionSettings.getByRole('heading', { name: '功能', exact: true }).waitFor()
  assert.equal(await sessionSettings.getByRole('heading', { name: /正文生成/ }).count(), 0)
  assert.equal(await sessionSettings.getByRole('button', { name: /^本局正文生成/ }).count(), 0)
  assert.equal(calls.some(call => call.method === 'getBodyGenerationSettings'), false)
})

test('STcontext 和文风参考从右侧插件管理打开，可设置全局小说和批量绑定人物卡', async t => {
  const { page } = await openTavernSettings(t, { respond(method) {
    if (method === 'getTavernSettings') return {
      settings: { storyGenerationMode: 'plugin-tool-call', storyGenerationProvider: 'dsh-tavern-STcontext:st-context',
        defaultPlaySettings: { playerName: '你', backgroundTasks: {} } },
    }
  } })
  await page.getByRole('region', { name: '开局默认', exact: true }).getByRole('region', { name: '功能', exact: true }).waitFor()
  assert.equal(await page.getByRole('region', { name: '正文生成', exact: true }).count(), 0)

  const dataRoot = await mkdtemp(path.join(tmpdir(), 'tavern-plugin-manager-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const sourceRoot = fileURLToPath(new URL('../', import.meta.url))
  const pluginNames = ['dsh-tavern-STcontext', 'dsh-tavern-style-recall']
  const clients = await Promise.all(pluginNames.map(async packageName => {
    const [installed] = installBundledTavernPlugins({ sourceRoot, dataRoot, packageName, logger: {} })
    assert.equal(installed.action, 'installed', installed.reason)
    if (packageName === 'dsh-tavern-style-recall') await page.addStyleTag({ path: path.join(installed.target, 'assets/style.css') })
    return readFile(path.join(installed.target, 'client.js'), 'utf8')
  }))
  let defaults = { mode: 'plugin-direct', hostRegex: false }
  const sources = [{ path: 'materials/夜雨.txt', title: '夜雨' }, { path: 'materials/旧城.txt', title: '旧城' }]
  let style = { enabled: false, source: '' }
  let cards = [
    { id: 'cards/a.json', name: '甲', fileName: 'a.json', source: '' },
    { id: 'cards/b.json', name: '乙', fileName: 'b.json', source: null },
  ]
  const styleWrites = []
  const bookWrites = []
  const finishDisable = Promise.withResolvers()
  await page.exposeFunction('callPluginHost', async (name, patch) => {
    if (name === 'dsh-tavern-stcontext/body-generation-defaults') return defaults = { ...defaults, ...patch }
    if (name === 'dsh-tavern-stcontext/config') return { presets: [], settings: {}, hostReady: true }
    if (name === 'dsh-tavern-stcontext/models') return { groups: [] }
    if (name === 'dsh-tavern-style-recall/settings') return {
      settings: style, sources, cards
    }
    if (name === 'dsh-tavern-style-recall/save') {
      styleWrites.push(patch)
      if (styleWrites.length === 2) throw new Error('保存开关失败')
      if (styleWrites.length === 3) await finishDisable.promise
      return style = { ...style, ...patch }
    }
    if (name === 'dsh-tavern-style-recall/save-book-cards') {
      bookWrites.push(patch)
      cards = cards.map(card => patch.add.includes(card.id) ? { ...card, source: patch.source }
        : patch.remove.includes(card.id) && card.source === patch.source ? { ...card, source: '' } : card)
      return { cards }
    }
    throw new Error('Unexpected plugin request: ' + name)
  })
  await page.evaluate(() => {
    window.settingsPlugins = []
    window.__ModuleLoader__.load = definition => window.settingsPlugins.push(definition.factory(() => modules.react))
  })
  for (const content of clients) await page.addScriptTag({ content })
  const registrations = await page.evaluate(() => {
    const h = modules.react.createElement
    const contents = document.body.appendChild(document.createElement('aside'))
    const options = document.body.appendChild(document.createElement('nav'))
    const root = modules['react-dom/client'].createRoot(contents)
    const registered = [], sidebar = []
    const slots = {
      inject(_name, register) { return register() },
      register(spec, Component) {
        registered.push(spec.name)
        if (spec.name !== 'plugins.item') return
        const card = options.appendChild(document.createElement('button'))
        card.textContent = spec.label()
        card.onclick = () => root.render(h(Component, { view: 'page' }))
        return Component({ view: 'summary' })
      }
    }
    for (const plugin of window.settingsPlugins) {
      plugin.apply({ slots, effect(run) { return run() }, tavernUi: {
        assetUrl: () => 'data:text/css,',
        callHost: window.callPluginHost,
        components: { Icon: () => null, Spinner: () => null, EmptyState: () => null,
          SearchBox: ({ label, value, onChange, className, disabled }) => h('label', { className },
            h('input', { 'aria-label': label, type: 'search', value, disabled, onChange: event => onChange(event.target.value) })),
          Switch: ({ id, label, checked, disabled, onChange }) => h('input', { id, type: 'checkbox', role: 'switch',
            'aria-label': label, checked, disabled, onChange: event => onChange(event.target.checked) }) },
        registerComposerAction() {},
        registerPanel(panel) { sidebar.push(panel) },
      } })
    }
    return { registered, sidebar: sidebar.map(({ id, title }) => ({ id, title })) }
  })
  assert.deepEqual(registrations.registered, ['plugins.item', 'plugins.item'])
  assert.deepEqual(registrations.sidebar.map(panel => panel.id), ['st-context', 'style-recall'])
  assert.equal(registrations.sidebar[1].title, '文风参考')
  await page.getByRole('button', { name: 'STcontext', exact: true }).click()
  const mode = page.getByRole('combobox', { name: '默认正文生成方式' })
  assert.equal(await mode.inputValue(), 'plugin-direct')
  await mode.selectOption('plugin-tool-call')
  const regex = page.getByRole('checkbox', { name: '追加宿主正则', checked: false })
  // The controlled checkbox updates from the host response, not from the click itself.
  await regex.click()
  await page.getByRole('checkbox', { name: '追加宿主正则', checked: true }).waitFor()
  assert.deepEqual(defaults, { mode: 'plugin-tool-call', hostRegex: true })
  const stylePage = page.getByRole('button', { name: '文风参考', exact: true })
  await stylePage.click()
  await page.getByRole('heading', { name: '文风参考', exact: true }).waitFor()
  const global = page.getByRole('region', { name: '全局默认', exact: true })
  const bindings = page.getByRole('region', { name: '人物卡绑定', exact: true })
  await global.getByText('未绑定全局小说').waitFor()
  await bindings.getByText('还没有专属绑定').waitFor()
  assert.equal(await global.getByRole('switch').count(), 0)
  assert.equal(await page.getByRole('searchbox', { name: '搜索小说' }).count(), 0)
  await global.getByRole('button', { name: '选择小说' }).click()
  await global.getByRole('searchbox', { name: '搜索小说' }).fill('夜')
  assert.equal(await global.getByRole('button', { name: '旧城', exact: true }).count(), 0)
  await global.getByRole('button', { name: '夜雨', exact: true }).click()
  const toggle = page.getByRole('switch', { name: '启用全局默认' })
  await page.getByRole('switch', { name: '启用全局默认', checked: true }).waitFor()
  assert.deepEqual(styleWrites[0], { enabled: true, source: sources[0].path })
  await toggle.click()
  await page.getByRole('alert').filter({ hasText: '保存开关失败' }).waitFor()
  assert.equal(await toggle.isChecked(), true)

  await toggle.click()
  await page.getByText('正在保存…', { exact: true }).waitFor()
  assert.equal(await toggle.isChecked(), true, '保存成功前仍显示已生效的设置')
  finishDisable.resolve()
  await page.getByRole('switch', { name: '启用全局默认', checked: false }).waitFor()
  assert.deepEqual(styleWrites.slice(1), [{ enabled: false }, { enabled: false }])
  assert.deepEqual(style, { enabled: false, source: sources[0].path })

  await bindings.getByRole('button', { name: '添加绑定' }).click()
  await bindings.getByRole('button', { name: '旧城', exact: true }).click()
  const first = bindings.getByRole('checkbox', { name: '甲', exact: true })
  const second = bindings.getByRole('checkbox', { name: '乙', exact: true })
  await bindings.getByText('已关闭文风参考').waitFor()
  await first.check()
  const searchCards = bindings.getByRole('searchbox', { name: '搜索人物卡' })
  await searchCards.fill('乙')
  assert.equal(await first.count(), 0)
  await second.check()
  await bindings.getByText('已选 2 张').waitFor()
  await page.setViewportSize({ width: 360, height: 800 })
  assert.equal(await page.locator('.style-recall').evaluate(node => node.scrollWidth <= node.clientWidth), true)
  await bindings.getByRole('button', { name: '保存绑定' }).click()
  const manage = bindings.getByRole('button', { name: '管理 旧城 的人物卡绑定' })
  await manage.getByText('2 张卡').waitFor()
  assert.deepEqual(bookWrites, [{ source: sources[1].path, add: cards.map(card => card.id), remove: [] }])
  await manage.click()
  await first.uncheck()
  await bindings.getByRole('button', { name: '保存绑定' }).click()
  await manage.getByText('1 张卡').waitFor()
  assert.deepEqual(bookWrites.at(-1), { source: sources[1].path, add: [], remove: [cards[0].id] })

  await global.getByRole('button', { name: '更换小说' }).click()
  await global.getByRole('button', { name: '旧城', exact: true }).click()
  await global.getByText('旧城', { exact: true }).waitFor()
  assert.deepEqual(styleWrites.at(-1), { source: sources[1].path, enabled: false })
  await page.setViewportSize({ width: 1100, height: 850 })
  await page.getByRole('button', { name: 'STcontext', exact: true }).click()
  await mode.waitFor()
  await stylePage.click()
  await page.getByRole('switch', { name: '启用全局默认', checked: false }).waitFor()
  await toggle.click()
  await page.getByRole('switch', { name: '启用全局默认', checked: true }).waitFor()
  assert.deepEqual(style, { enabled: true, source: sources[1].path })
  await global.getByRole('button', { name: '解除全局绑定' }).click()
  await global.getByText('未绑定全局小说').waitFor()
  await manage.getByText('1 张卡').waitFor()
})
