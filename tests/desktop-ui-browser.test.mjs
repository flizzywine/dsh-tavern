import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')

async function desktopPage(t) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.setContent('<!doctype html><html lang="zh"><body class="dsh-tavern-shell-active"><main data-sidebar-right-panel></main></body></html>')
  const styles = await Promise.all(['tavern', 'theme', 'mod-config', 'panels'].map(file => read('lib/client-assets/' + file + '.css')))
  await page.addStyleTag({ content: styles.join('\n') })
  const code = await Promise.all(['ui/primitives', 'inline-field', 'modules/host-theme', 'tab-icons', 'modules/sidebar-start'].map(file => read('src/client/' + file + '.js')))
  await page.addScriptTag({ content: await browserReactScript() + '\nconst React = modules.react;\n' + code.join('\n') })
  return page
}

test('标签和分段选择在选项禁用时仍有一个 Tab 入口，方向键跳过禁用项', async t => {
  const page = await desktopPage(t)
  await page.evaluate(() => {
    const options = [['a', '甲'], ['b', '乙', true], ['c', '丙']]
    const items = options.map(([id, label, disabled]) => ({ id, label, disabled }))
    function Choice({ control }) {
      const [value, onChange] = React.useState('b')
      return React.createElement(control, { items, options, value, onChange })
    }
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      [DshTabs, Segmented].map((control, key) => React.createElement(Choice, { key, control })))
  })
  for (const role of ['tab', 'radio']) {
    const buttons = page.getByRole(role)
    await buttons.first().waitFor()
    assert.deepEqual(await buttons.evaluateAll(list => list.map(el => el.tabIndex)), [0, -1, -1])
    await buttons.first().press('ArrowRight')
    const chosen = role === 'tab' ? 'aria-selected' : 'aria-checked'
    for (const [key, index] of [['ArrowRight', 2], ['End', 0], ['Home', 2]]) {
      const current = buttons.nth(index)
      assert.equal(await current.getAttribute(chosen), 'true')
      assert.ok(await current.evaluate(el => document.activeElement === el && el.tabIndex === 0))
      await page.keyboard.press(key)
    }
    assert.equal(await buttons.first().getAttribute(chosen), 'true')
  }
})

test('桌面开始页按栏宽排列、合并同名插件组，窗口切换不丢搜索和键盘操作', async t => {
  const page = await desktopPage(t)
  await page.evaluate(() => {
    const options = [
      ['dsh-tavern:status', '酒馆状态'], ['dsh-tavern:conversation-settings', '本局设置'],
      ['dsh-tavern:cards', '人物卡库'], ['dsh-tavern:worldbooks', '世界书库'],
      ['tavern-plugin:a:one', 'First plugin'], ['tavern-plugin:b:two', 'LongPluginNameWithoutSpaces'.repeat(3)],
      ['dsh-tavern:transfer', '导出与导入'],
    ].map(([id, label]) => ({ id, label }))
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(TavernStartCards, {
      newTabOptions: options, onNewTab: id => { window.opened = id },
      pluginGroups: [{ title: '插件', tabs: ['tavern-plugin:b:two'] }],
    }))
  })
  const plugins = page.getByRole('region', { name: '插件' })
  await page.locator('html[data-dsh-desktop-ui] [data-layout="directory"]').first().waitFor()
  assert.equal(await plugins.count(), 1)
  assert.deepEqual(await plugins.getByRole('button').evaluateAll(els => els.map(e => e.dataset.startId)), ['tavern-plugin:a:one', 'tavern-plugin:b:two'])
  for (const width of [236, 380, 1180]) {
    const result = await page.locator('main').evaluate((main, width) => {
      main.style.width = width + 'px'
      const grid = main.querySelector('[aria-label="资料库"] .dsh-tavern-start-grid')
      const panel = main.firstElementChild
      return { overflow: panel.scrollWidth > panel.clientWidth, columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length, width: grid.offsetWidth }
    }, width)
    assert.equal(result.overflow, false)
    assert.equal(result.columns, width === 236 ? 1 : width === 380 ? 2 : 7)
    assert.ok(result.width <= 960)
  }
  const search = page.getByRole('searchbox')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('html:not([data-dsh-desktop-ui]) .dsh-tavern-start').waitFor()
  assert.equal(await plugins.count(), 1)
  assert.equal(await plugins.getByRole('button').count(), 2)
  await search.fill('导入导出')
  await page.setViewportSize({ width: 1023, height: 800 })
  await page.locator('html:not([data-dsh-desktop-ui]) [data-layout="list"]').waitFor()
  assert.equal(await search.inputValue(), '导入导出')
  await page.setViewportSize({ width: 1024, height: 800 })
  await page.locator('[data-layout="directory"]').waitFor()
  // A composition cancellation must not clear the filter or act as a page back.
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  assert.equal(await search.inputValue(), '导入导出')
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  assert.ok(await search.evaluate(el => document.activeElement === el))
  await search.fill('导入导出')
  await search.press('Tab')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.opened), 'dsh-tavern:transfer')
})

test('资料页和素材包搜索在各自的表单样式中仍共用面板边框、焦点和底色', async t => {
  const page = await desktopPage(t)
  await page.evaluate(() => {
    document.documentElement.dataset.dshDesktopUi = ''
    const h = React.createElement
    const pages = ['dsh-tavern-start', 'dsh-tavern-resources dsh-tavern-skills', 'dsh-tavern-user-profile dsh-tavern-rx', 'ap-ui']
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(
      pages.map(className => h('div', { key: className, className },
        h(SearchBox, { panel: true, bare: className !== 'ap-ui', label: className, onChange() {} }))))
  })
  const fields = page.getByRole('searchbox')
  await fields.first().waitFor()
  assert.equal(await fields.count(), 4)
  const styles = field => field.evaluate(el => {
    const s = getComputedStyle(el)
    return [s.height, s.borderRadius, s.backgroundColor, s.borderColor, s.outlineWidth]
  })
  const normal = await styles(fields.first())
  await fields.first().focus()
  const focused = await styles(fields.first())
  assert.notEqual(focused[4], normal[4])
  for (const field of (await fields.all()).slice(1)) {
    assert.deepEqual(await styles(field), normal)
    await field.focus()
    assert.deepEqual(await styles(field), focused)
  }
})

test('宽触屏和原生壳沿用既有布局', async t => {
  const page = await desktopPage(t)
  const enabled = await page.evaluate(() => [true, false].map(native => {
    const document = { documentElement: { dataset: {} } }
    readTavernViewport({ innerWidth: 1400, document, DshTavernNative: native ? {} : undefined, matchMedia: () => ({ matches: !native }) })
    return 'dshDesktopUi' in document.documentElement.dataset
  }))
  assert.deepEqual(enabled, [false, false])
})

for (const width of [390, 1440]) test(width + 'px 下 Guide 随同一标签暂存，切换存档、关闭重开和迟到回包互不影响', async t => {
  const page = await desktopPage(t)
  await page.setViewportSize({width, height: 844})
  await page.addScriptTag({ content: await read('src/client/status-panel.js') })
  await page.evaluate(() => {
    const tabs = [{ id: 'status' }, { id: 'status' }]
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    function Draft({ tab, game }) {
      const draft = useStatusGuideDraft(tab, game)
      window.latestDraft = draft
      return React.createElement('textarea', {
        value: draft.text, disabled: draft.busy,
        onChange: event => draft.setText(event.target.value),
      })
    }
    window.openGuide = (index, game) => root.render(index === null ? null :
      React.createElement(Draft, { tab: tabs[index], game }))
    window.openGuide(0, 'a')
  })
  const field = page.getByRole('textbox')
  const show = async (i, game) => {
    await page.evaluate(() => window.openGuide(null))
    await field.waitFor({ state: 'detached' })
    await page.evaluate(([i, game]) => window.openGuide(i, game), [i, game])
    await field.waitFor()
  }
  await field.waitFor()
  await field.fill('第一局')
  await page.evaluate(() => { window.sending = window.latestDraft; window.sending.setBusy(true) })
  await show(0, 'a')
  assert.equal(await field.inputValue(), '第一局')
  assert.equal(await field.isDisabled(), true)
  await show(1, 'a')
  assert.equal(await field.inputValue(), '', '关闭后同名新标签不带旧草稿')
  await field.fill('新草稿')
  await page.evaluate(() => { window.sending.setText(''); window.sending.setBusy(false) })
  assert.equal(await field.inputValue(), '新草稿')
  await show(0, 'a')
  assert.equal(await field.inputValue(), '')
  await show(1, 'b')
  assert.equal(await field.inputValue(), '', '复用标签时不展示另一局的文字')
  await field.fill('第二局')
  await field.fill('')
  await show(1, 'b')
  assert.equal(await field.inputValue(), '')
})

test('列表返回按资料本身定位，重排后仍可见，删除或焦点已移走时不抢焦点', async t => {
  const page = await desktopPage(t)
  await page.evaluate(() => {
    const h = React.createElement
    const outside = document.createElement('button')
    outside.textContent = '别处'
    document.body.append(outside)
    function Library() {
      const { ref, keyFor, remember } = useDshListReturn()
      const [items, update] = React.useState(Array.from({ length: 40 }, (_, i) => '组 "A" / ' + i))
      const [current, open] = React.useState(null)
      if (current) return h('button', { onClick() {
        if (window.action === 'delete') update(items.filter(key => key !== current))
        if (window.action === 'reorder') update([current, ...items.filter(key => key !== current)])
        if (window.action === 'leave') outside.focus()
        open(null)
      } }, '返回')
      return h('div', { ref, style: { height: 240, overflow: 'auto' } }, items.map(key => h('button', {
        key, 'data-dsh-list-key': keyFor(key), style: { display: 'block', height: 40 },
        onClick() { remember(key); open(key) },
      }, key)))
    }
    modules['react-dom/client'].createRoot(document.querySelector('main')).render(h(Library))
  })
  const item = page.getByRole('button', { name: '组 "A" / 28', exact: true })
  const list = page.locator('main > div')
  for (const action of ['return', 'reorder', 'leave', 'delete']) {
    await page.evaluate(action => { window.action = action }, action)
    await item.scrollIntoViewIfNeeded()
    const top = await list.evaluate(el => el.scrollTop)
    await item.press('Enter')
    await page.getByRole('button', { name: '返回' }).click()
    await list.waitFor()
    if (action === 'delete') {
      assert.equal(await item.count(), 0)
      assert.equal(await page.locator('main :focus').count(), 0)
    } else if (action === 'leave') {
      assert.equal(await page.locator(':focus').innerText(), '别处')
    } else {
      assert.ok(await item.evaluate(el => el === document.activeElement))
      assert.equal(await list.evaluate(el => el.scrollTop), action === 'return' ? top : 0)
    }
  }
})

async function styleNarrowSidebar(page) {
  await page.evaluate(() => {
    document.body.classList.add('dsh-tavern-shell-active')
    const panel = document.querySelector('main')
    panel.setAttribute('data-sidebar-right-panel', '')
    panel.style.cssText = 'width:300px;height:700px'
  })
  for (const name of ['tavern', 'theme', 'panels']) await page.addStyleTag({ content: await read('lib/client-assets/' + name + '.css') })
}

for (const touch of [false, true]) test((touch ? '触屏' : '桌面') + ' Guide 库显示和编辑共用面板按钮高度，取消只丢弃本次草稿', async t => {
  const { page, calls } = await openTavernSettings(t, {
    contextOptions: touch ? { hasTouch: true, viewport: { width: 390, height: 844 } } : {},
    section: 'dsh-tavern: guide library', sessionId: 'game',
    respond(method) {
      if (method === 'listGuideLibrary') return { items: [{ id: 'a', name: '场景', guides: ['山顶', '河边'] }] }
    }
  })
  await styleNarrowSidebar(page)
  const card = page.locator('.dsh-tavern-guide-library')
  const action = name => card.getByRole('button', { name, exact: true })
  const checkLayout = async () => {
    assert.deepEqual(await card.locator('.dsh-tavern-guide-actions button').evaluateAll(all => all.map(el => el.offsetHeight)),
      Array(3).fill(touch ? 40 : 32))
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  await card.waitFor()
  await checkLayout()
  await action('修改').click()
  await checkLayout()
  await action('添加 Guide').click()
  assert.ok(await action('保存修改').isDisabled())
  await card.locator('textarea').last().fill('屋外')
  assert.ok(await action('保存修改').isEnabled())
  await action('取消').click()
  await action('修改').click()
  assert.deepEqual(await card.locator('textarea').evaluateAll(all => all.map(el => el.value)), ['山顶', '河边'])
  assert.equal(calls.some(c => /^(?:update|delete|load)GuideLibrary$/.test(c.method)), false)
})

function openPresetHub(t, { touch, preset, prompts = [], cardPersonas = { items: [] }, respond }) {
  return openTavernSettings(t, {
    contextOptions: touch ? { hasTouch: true, viewport: { width: 390, height: 844 } } : {},
    section: 'dsh-tavern: preset library', sessionId: 'game',
    respond(method, args) {
      if (method === 'getSession') return { view: { mode: 'story', sessionId: 'game' } }
      if (method === 'getSystemPrompts') return { systemPrompts: { prompts } }
      if (method === 'getCardPersonas') return { cardPersonas }
      if (method === 'listPresets') return { presets: preset ? [preset] : [], activePresetPath: '' }
      if (method === 'getPreset') return { preset }
      return respond?.(method, args)
    }
  })
}

for (const touch of [false, true]) test((touch ? '触屏' : '桌面') + '预设逐级返回，保护未保存的修改，窄栏仍能读到默认值', async t => {
  const entry = { entryKey: 'a', sourcePromptIndex: 0, name: '场景', content: '林间', role: 'system', enabled: true, edit: { promptPath: ['a'] } }
  const preset = { path: 'test.json', title: '测试预设', valid: true, recognized: true, regexCount: 0,
    entries: [entry], dshPreset: { front: [{ source: { sourcePromptIndex: 0 } }] } }
  const { page, calls } = await openPresetHub(t, {
    touch, preset, prompts: [{ name: 'a', label: '示例', text: '用语' }],
    cardPersonas: { items: [{ id: 'a', name: '示例', text: '简练' }], activeId: 'a' }
  })
  await styleNarrowSidebar(page)
  const sections = page.locator('.dsh-tavern-preset-hub-head')
  const row = page.locator('.dsh-tavern-preset-row-main')
  const back = page.locator('.dsh-ui-panel-back')
  const leave = page.locator('dialog.dsh-tavern-prompt')
  for (const i of [0, 1, 2]) {
    if (touch) await sections.nth(i).tap()
    else await sections.nth(i).click()
    await back.waitFor()
    assert.equal(await back.evaluate(el => el.offsetHeight), touch ? 40 : 32)
    assert.equal(await page.locator('h2.dsh-ui-panel-title').count(), 1)
    if (i === 0) {
      await row.waitFor()
      assert.ok(await page.getByLabel('新游戏默认预设', { exact: true }).evaluate(el => el.offsetWidth > 200))
      assert.equal(await page.locator('.dsh-tavern-preset-row button').count(), 1)
      await row.press('Enter')
      const add = page.locator('.dsh-tavern-preset-detail').getByRole('button', { name: '新建条目', exact: true })
      assert.equal(await add.evaluate(el => el.offsetHeight), touch ? 40 : 32)
      await add.click()
      const form = page.locator('.dsh-tavern-new-entry-form')
      await form.waitFor()
      assert.equal(await form.locator('[type=submit]').evaluate(el => el.offsetHeight), touch ? 40 : 32)
      assert.deepEqual(await form.locator('button').evaluateAll(nodes => nodes.map(node => node.type)), ['button', 'submit'])
      await form.getByRole('button', { name: '取消' }).click()
      await form.waitFor({ state: 'detached' })
      const help = page.locator('.dsh-tavern-preset-detail .dsh-tavern-help')
      await help.getByText(/拖动调整顺序会自动保存/).waitFor()
      assert.equal(await help.getAttribute('open'), null)
      await help.locator('summary').click()
      assert.ok(await help.getByText(/缓存失效/).isVisible())
      await help.locator('summary').click()
    }
    if (i !== 2) await page.locator('.dsh-tavern-prompt-row summary').first().click()
    const field = page.locator('textarea:visible').first()
    await field.fill('尚未保存')
    assert.equal(await back.count(), 1)
    await back.click()
    await leave.waitFor()
    await page.keyboard.press('Escape')
    await leave.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), '尚未保存')
    await back.click()
    await leave.locator('button.primary').click()
    if (i === 0) {
      await row.waitFor()
      assert.equal(await row.evaluate(el => el === document.activeElement), !touch)
      await back.click()
    }
    await sections.first().waitFor()
    assert.equal(await sections.nth(i).evaluate(el => el === document.activeElement), !touch)
  }
  assert.equal(calls.some(c => /^(?:set|update|manage|create|delete)/.test(c.method)), false)
})

test('同名预设条目和正则互不覆盖，快捷开关不提交草稿，保存失败可以原样重试', async t => {
  const entry = { entryKey: 'same', sourcePromptIndex: 0, name: '场景', content: '林间', role: 'system', enabled: true, edit: { promptPath: ['a'], enabledPaths: ['on'] } }
  const regex = { regexKey: 'same', name: '场景', findRegex: '林间', replaceString: '河畔', enabled: true }
  const preset = { path: 'test.json', title: '预设', valid: true, recognized: true, entries: [entry],
    dshPreset: { front: [{ source: { sourcePromptIndex: 0 } }] }, extractableRegexScripts: [regex] }
  let retry = false
  const { page, calls } = await openPresetHub(t, {
    preset,
    respond(method, args) {
      if (method === 'updatePresetEntry') {
        if (args.patch.content && !retry) { retry = true; throw new Error('临时保存失败') }
        Object.assign(entry, args.patch)
        return { preset: { ...preset, extractableRegexScripts: undefined } }
      }
      if (method === 'updatePresetRegex') { Object.assign(regex, args.patch); return { preset } }
    }
  })
  await page.locator('.dsh-tavern-preset-hub-head').first().click()
  await page.locator('.dsh-tavern-preset-row-main').click()
  const row = page.locator('.dsh-tavern-prompt-row.role-system')
  const script = page.locator('.dsh-tavern-prompt-row.role-regex')
  for (const panel of [row, script]) await panel.locator('.dsh-tavern-prompt-title').click()
  const text = row.locator('textarea')
  const replacement = script.locator('textarea').last()
  const saveEntry = row.getByRole('button', { name: '保存此条目' })
  const saveRegex = script.getByRole('button', { name: '保存此正则' })
  await text.fill('树下')
  await replacement.fill('岸边')
  await row.getByRole('switch').press('Space')
  await row.locator('summary input:not(:checked):not([aria-disabled])').waitFor()
  assert.deepEqual(calls.find(c => c.method === 'updatePresetEntry').args.patch, { enabled: false })
  assert.equal(await text.inputValue(), '树下')
  assert.equal(await row.getByRole('checkbox').isChecked(), false)
  await saveEntry.click()
  await page.getByText(/临时保存失败/).first().waitFor()
  assert.equal(await text.inputValue(), '树下')
  await saveEntry.click()
  await row.locator('.dsh-tavern-prompt-title').getByText('树下').waitFor()
  assert.equal(await replacement.inputValue(), '岸边')
  assert.equal(regex.replaceString, '河畔')
  await replacement.fill('河畔')
  assert.ok(await saveRegex.isDisabled())
  await replacement.fill('小溪边')
  await saveRegex.click()
  await script.locator('.dsh-tavern-prompt-editor-actions button:disabled').waitFor()
  await page.locator('.dsh-ui-panel-back:enabled').waitFor()
  assert.equal(regex.replaceString, '小溪边')
  assert.equal(entry.content, '树下')
  assert.equal(entry.enabled, false)
})

test('系统附加指令开关可连续键盘操作，保存时不丢焦点、不展开编辑器或重复写入', async t => {
  let finish
  const saving = new Promise(resolve => { finish = resolve })
  const { page, calls } = await openPresetHub(t, {
    prompts: [{ name: 'system-append', label: '附加指令', text: '示例' }],
    async respond(method, args) {
      if (method === 'updateTavernSettings') {
        await saving
        return { settings: args.patch }
      }
    }
  })
  await page.locator('.dsh-tavern-preset-hub-head').nth(1).click()
  const row = page.locator('.dsh-tavern-system-prompt-row')
  const toggle = row.getByRole('switch', { name: '启用 system 附加指令' })
  await toggle.press('Enter')
  await row.locator('input[aria-disabled=true]').waitFor()
  await page.keyboard.press('Space')
  assert.ok(await toggle.evaluate(el => document.activeElement === el))
  finish()
  await row.locator('input:checked:not([aria-disabled])').waitFor()
  await page.keyboard.press('Space')
  await row.locator('input:not(:checked):not([aria-disabled])').waitFor()
  assert.equal(await row.evaluate(el => el.open), false)
  assert.deepEqual(calls.filter(c => c.method === 'updateTavernSettings').map(c => c.args.patch), [
    { systemAppendEnabled: true }, { systemAppendEnabled: false }
  ])
})

test('Skill 按说明与名称检索，搜索展开和原分组独立，同名多用途返回原行', async t => {
  const skill = { name: 'retell', description: '复述场景', agents: ['card', 'foreground'], source: 'user' }
  const { page, calls } = await openTavernSettings(t, {
    section: 'dsh-tavern: Skill library',
    respond(method) {
      if (method === 'listSkills') return { skills: [skill, { name: 'other', agents: ['background'], source: 'builtin' }] }
      if (method === 'getSkill') return { skill: { ...skill, content: '全文' }, references: [] }
    },
  })
  const search = page.getByRole('searchbox', { name: '搜索 Skill' })
  const item = page.getByRole('button', { name: skill.name, exact: true })
  const group = page.locator('.dsh-tavern-skill-group').first()
  await item.first().waitFor()
  await group.locator('summary').first().press('Enter')
  assert.equal(await item.count(), 1)
  await search.fill('复述')
  assert.equal(await item.count(), 2)
  assert.equal(await page.locator('.dsh-tavern-skill-group').count(), 2)
  await search.fill('RETEll')
  await item.last().press('Enter')
  await page.getByText('全文', { exact: true }).waitFor()
  await page.getByRole('button', { name: '返回', exact: true }).press('Enter')
  await item.last().waitFor()
  assert.equal(await search.inputValue(), 'RETEll')
  assert.ok(await item.last().evaluate(node => document.activeElement === node))
  await search.fill('无匹配')
  await page.locator('.fork-empty button').click()
  assert.ok(await search.evaluate(node => document.activeElement === node))
  assert.equal(await group.getAttribute('open'), null)
  assert.equal(await page.locator('.dsh-tavern-skill-group').count(), 3)
  assert.deepEqual(calls.filter(call => /Skill/.test(call.method)).map(call => call.method), ['listSkills', 'getSkill'])
})

test('标签位置随所属会话恢复，慢内容补齐后就位，主动操作后不再追赶', async t => {
  const page = await desktopPage(t)
  await page.evaluate(() => {
    const tabs = [{ id: 'options' }, { id: 'options' }]
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const h = React.createElement
    function Panel({ tab, game, height }) {
      const ref = useDshPanelScroll(tab, game)
      return h('section', { ref, style: { height: 180, overflow: 'auto' } },
        h('div', { style: { height } }, '配置内容'))
    }
    window.show = (id, game, height) => root.render(id == null ? null :
      h(Panel, { tab: tabs[id], game, height }))
  })
  const pane = page.locator('section')
  async function show(id, game, height) {
    await page.evaluate(args => window.show(...args), [id, game, height])
    if (id == null) await pane.waitFor({ state: 'detached' })
    else await page.waitForFunction(h => document.querySelector('section > div')?.offsetHeight === h, height)
  }
  const position = () => pane.evaluate(el => el.scrollTop)
  await show(0, 'a', 1000)
  await pane.evaluate(el => {
    el.scrollTop = 420
    el.dispatchEvent(new Event('scroll'))
    // The host may remove a row in the same commit, before the ref cleanup.
    el.firstElementChild.style.height = '550px'
    modules['react-dom'].flushSync(() => window.show(null))
  })
  await pane.waitFor({ state: 'detached' })
  await show(0, 'a', 90)
  await show(0, 'a', 1600)
  await page.waitForFunction(() => document.querySelector('section')?.scrollTop === 420)
  await show(null)
  await show(0, 'a', 310)
  await pane.dispatchEvent('wheel', { deltaY: -10 })
  await pane.evaluate(el => { el.scrollTop = 45 })
  await show(0, 'a', 1400)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await position(), 45)
  await show(null)
  await show(1, 'a', 1500)
  assert.equal(await position(), 0, '新建同名标签不用旧位置')
  await show(null)
  await show(0, 'a', 1000)
  assert.equal(await position(), 45)
  await show(0, 'b', 1400)
  assert.equal(await position(), 0, '另一会话从头显示')
})
