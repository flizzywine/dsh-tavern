import { effectiveCardStage } from '../tavern-plugin/lib/domain/card-stage-settings.js'
import {readFile} from 'node:fs/promises'
import {openInterfaceSkins} from './fixtures/interface-skin-browser.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DECISION_SLOTS } from '../tavern-plugin/lib/domain/decision-slots.js'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { createSettingsHandlers } from '../tavern-plugin/lib/rpc/settings.js'
import { createDamperSettings } from '../tavern-plugin/lib/domain/damper-settings.js'

test('新存档默认使用新版格式，批量升级和转回需要手动确认', async t => {
  const { page, calls } = await openTavernSettings(t, { respond(method) {
    if (method === 'convertConversationStorage') return { converted: 2, failed: [] }
  } })
  await page.getByRole('switch', { name: '新存档使用新版格式', checked: true }).waitFor()
  await page.getByRole('button', { name: '升级所有存档', exact: true }).click()
  await page.getByRole('button', { name: '开始升级', exact: true }).click()
  await page.getByText('已升级 2 个', { exact: true }).waitFor()
  await page.getByRole('button', { name: '全部转回', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '全部转回', exact: true }).click()
  await page.getByText('已转回 2 个', { exact: true }).waitFor()
  assert.deepEqual(calls.filter(call => call.method === 'convertConversationStorage').map(call => call.args.format), [3, 2])
})

test('从右侧栏管理人设的全局默认和人物卡绑定', async t => {
  let document = {}
  const card = { path: 'cards/gatekeeper.json', name: '守门人' }
  const read = () => presentTavernSettings(document, {})
  const api = createSettingsHandlers({ readTavernSettings: async () => read(), updateTavernSettings: async patch => {
    document = applyTavernSettingsPatch(document, patch)
    return read()
  } })
  const { page, calls } = await openTavernSettings(t, { sidebarStart: true, respond(method, args) {
    if (method === 'cardPluginScopes') return { scopes: {} }
    if (method === 'getPlayerPersonas') return api.getPlayerPersonas()
    if (method === 'managePlayerPersona') return api.managePlayerPersona(args)
    if (method === 'listCards') return { cards: [card] }
  } })
  const entry = page.getByRole('region', { name: '资料库', exact: true }).getByRole('button', { name: '人设管理', exact: true })
  await entry.waitFor()
  assert.ok(!calls.some(row => row.method === 'getPlayerPersonas'))
  await entry.click()
  const section = page.getByRole('region', { name: '人设管理', exact: true })
  await section.getByRole('button', { name: '新建玩家设定' }).click()
  await section.getByLabel('名称', { exact: true }).fill('旅店老板')
  await section.getByLabel('设定描述').fill('{{user}} 和 {{char}} 自小相识。')
  await section.getByRole('button', { name: '保存设定' }).click()
  await section.getByRole('switch', { name: '设为全局默认', checked: false }).click()
  await section.getByRole('switch', { name: '设为全局默认', checked: true }).waitFor()
  await section.getByRole('button', { name: '绑定人物卡', exact: true }).click()
  await page.getByRole('menuitem', { name: card.name }).click()
  await section.getByRole('button', { name: '解绑「守门人」' }).waitFor()
  await section.getByRole('button', { name: '返回人设管理' }).click()
  const row = section.getByRole('listitem').filter({ hasText: '旅店老板' })
  await row.getByText('全局默认', { exact: true }).waitFor()
  await row.getByText('绑定 1 张人物卡', { exact: true }).waitFor()
  assert.equal(document.playerPersonas.defaultId, document.playerPersonas.items[0].id)
  assert.equal(document.playerPersonas.cardDefaults[card.path], document.playerPersonas.defaultId)
  assert.equal(document.playerPersonas.items[0].description, '{{user}} 和 {{char}} 自小相识。')
  await section.getByRole('button', { name: '打开 旅店老板' }).click()
  await section.getByRole('button', { name: '解绑「守门人」' }).click()
  await section.getByRole('button', { name: '解绑「守门人」' }).waitFor({ state: 'hidden' })
  assert.deepEqual(document.playerPersonas.cardDefaults, {})
  assert.ok(calls.some(row => row.method === 'getPlayerPersonas'))
})

function fixture() {
  let fail = false
  let settings = { defaultForegroundModel: null, defaultBackgroundModel: null,
    defaultPlaySettings: { playerName: '你', statusBarPlacement: 'sidebar', backgroundTasks: { variables: true, posture: true }, webSearchEnabled: false } }
  return {
    setFail(value) { fail = value },
    respond(method, args) {
      if (method === 'getTavernSettings') return { settings, modelCatalog: [{ provider: 'p', models: [{ id: 'm' }] }], releaseCapabilities: {} }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }
      if (method === 'updateTavernSettings') {
        if (fail) throw Error('保存失败测试')
        const defaults = args.patch.defaultPlaySettings
        settings = { ...settings, ...args.patch, defaultPlaySettings: { ...settings.defaultPlaySettings, ...defaults,
          backgroundTasks: { ...settings.defaultPlaySettings.backgroundTasks, ...defaults?.backgroundTasks } } }
        return { settings }
      }
    }
  }
}

test('全局默认玩家称呼可直接保存文本', async t => {
  const backend = fixture()
  const { page, calls } = await openTavernSettings(t, { respond: backend.respond })
  const name = page.getByRole('textbox', { name: '默认玩家称呼', exact: true })
  // type once the saved name is on screen, as a player would: before that the field may still be filling in.
  await page.waitForFunction(() => document.querySelector('input[aria-label="默认玩家称呼"]')?.value === '你')
  await name.fill('旅人')
  await name.press('Enter')
  await page.locator('.dsh-tavern-global-defaults [role=status]').filter({ hasText: '已保存' }).waitFor()
  assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch, { defaultPlaySettings: { playerName: '旅人' } })
  assert.ok(!calls.some(call => call.method === 'getPlayerPersonas' || call.method === 'managePlayerPersona'))
})

test('前台写作 Skill 的默认开关在 Skill 库，沿用已保存的设置', async t => {
  let settingsDocument = { defaultDisabledWritingSkills: ['scene-writing'] }
  const skills = [
    { name: 'scene-writing', agents: ['foreground', 'card'], purpose: 'writing', description: '场景写作' },
    { name: 'rhythm', agents: ['foreground'], purpose: 'writing', description: '节奏' },
    { name: 'summarize', agents: ['background'], purpose: 'background', description: '后台摘要' },
  ]
  const handlers = createResourceHandlers({
    tavernSkills: { list: async () => skills, read: async name => skills.find(skill => skill.name === name) },
    readTavernSettings: async () => presentTavernSettings(settingsDocument, {}),
    updateTavernSettings: async patch => { settingsDocument = applyTavernSettingsPatch(settingsDocument, patch) },
  })
  const methods = new Set(['listSkills', 'getDefaultWritingSkills', 'setDefaultWritingSkill'])
  const respond = (method, args) => methods.has(method) ? handlers[method](args) : undefined
  const settings = await openTavernSettings(t, { respond })
  await settings.page.getByRole('region', { name: '开局默认', exact: true }).waitFor()
  assert.equal(await settings.page.getByText('默认写作 Skill', { exact: true }).count(), 0)
  assert.equal(await settings.page.getByText('默认长期偏好', { exact: true }).count(), 0)
  assert.ok(!settings.calls.some(({ method }) => method === 'getUserPreferenceProfile'))
  assert.ok(!settings.calls.some(({ method }) => method === 'getDefaultWritingSkills'))
  const { page, calls } = await openTavernSettings(t, { section: 'dsh-tavern: Skill library', respond })
  const toggle = (name, checked) => page.getByRole('switch', { name: name + '：新游戏默认开启', exact: true, checked }).and(page.locator(':enabled'))
  await toggle('scene-writing', false).waitFor()
  await toggle('rhythm', true).waitFor()
  assert.equal(await page.getByRole('switch').count(), 2, '多用途前台 Skill 只出现一个开关，后台没有开关')
  await toggle('scene-writing', false).press('Space')
  await toggle('scene-writing', true).waitFor()
  await toggle('rhythm', true).press('Space')
  await toggle('rhythm', false).waitFor()
  assert.deepEqual(settingsDocument.defaultDisabledWritingSkills, ['rhythm'])
  assert.deepEqual(calls.filter(({ method }) => method === 'setDefaultWritingSkill').map(({ args: { name, enabled } }) => ({ name, enabled })), [
    { name: 'scene-writing', enabled: true }, { name: 'rhythm', enabled: false },
  ])
  const refreshed = page.waitForResponse(response => response.url().endsWith('/listSkills'))
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await refreshed
  await toggle('scene-writing', true).waitFor()
  await toggle('rhythm', false).waitFor()
})

test('状态栏位置是全局显示偏好，保存后通知现有对局刷新', async t => {
  const backend = fixture()
  const { page, calls } = await openTavernSettings(t, { respond: backend.respond })
  // The shared inline menu (InlineField kind "menu"): a trigger named 「title：current」 and a popup of menuitemradio options.
  const trigger = page.locator('button[aria-label^="状态栏位置（所有对局）："]')
  await page.waitForFunction(() => document.querySelector('button[aria-label^="状态栏位置（所有对局）："]')?.disabled === false)
  await page.evaluate(() => { window.__statusSettingsChanged = 0; window.addEventListener('dsh-tavern-settings-changed', () => window.__statusSettingsChanged++); })
  await trigger.click()
  await page.getByRole('menuitemradio', { name: '正文下方' }).click()
  await page.locator('.dsh-tavern-global-defaults [role=status]').filter({ hasText: '已保存' }).waitFor()
  assert.equal(await trigger.getAttribute('aria-label'), '状态栏位置（所有对局）：正文下方')
  assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch, { defaultPlaySettings: { statusBarPlacement: 'body' } })
  assert.equal(await page.evaluate(() => window.__statusSettingsChanged), 1)
})

test('英文设置也标明状态栏位置对所有对局生效', async t => {
  const { page } = await openTavernSettings(t, { respond: fixture().respond, contextOptions: { locale: 'en-US' } })
  await page.getByRole('button', { name: 'Status Bar Position (All Sessions)：Sidebar', exact: true }).waitFor()
})

test('人物设计已整合进侧边导演，旧的全局显示设置不会恢复入口', async t => {
  const settingsDocument = { showCharacterDesignPanel: true }
  const respond = method => {
    if (method === 'getTavernSettings') return { settings: presentTavernSettings(settingsDocument, {}) }
  }
  const { page } = await openTavernSettings(t, { respond })
  const appearance = page.getByRole('region', { name: '显示与交互', exact: true })
  await appearance.getByRole('switch', { name: '调试视图', exact: true }).waitFor()
  assert.equal(await appearance.getByRole('switch', { name: '显示人物设计', exact: true }).count(), 0)
})

test('显示与交互没有恢复隐藏确认的入口', async t => {
  const { page } = await openTavernSettings(t, {
    beforeRender: () => localStorage.setItem('dsh-tavern:hidden-confirms', JSON.stringify(['chat'])),
  })
  const appearance = page.getByRole('region', { name: '显示与交互', exact: true })
  await appearance.getByRole('switch', { name: '调试视图', exact: true }).waitFor()
  assert.equal(await appearance.getByText('恢复所有已隐藏的确认', { exact: true }).count(), 0)
})

test('调试视图同时切换游玩工作记录和调试界面，保存后重新打开仍生效', async t => {
  let settingsDocument = { hideContextAndReasoning: false, showPlayProcess: false }
  const respond = (method, args) => {
    if (method === 'updateTavernSettings') settingsDocument = applyTavernSettingsPatch(settingsDocument, args.patch)
    const settings = presentTavernSettings(settingsDocument, {})
    if (method === 'getDisplayPreferences') return settings
    if (method === 'getTavernSettings' || method === 'updateTavernSettings') return { settings }
  }
  const { page, calls } = await openTavernSettings(t, { respond, displayPreferences: true })
  const appearance = page.getByRole('region', { name: '显示与交互', exact: true })
  const toggle = (target, checked) => target.getByRole('switch', { name: '调试视图', exact: true, checked })
  const waitForDisplay = (target, enabled) => target.waitForFunction(on =>
    document.body.classList.contains('dsh-fork-debug') === on &&
    document.documentElement.classList.contains('dsh-tavern-hide-process') !== on, enabled)
  await toggle(appearance, true).waitFor()
  await waitForDisplay(page, true)
  assert.equal(await appearance.getByRole('switch', { name: '游玩显示工作过程', exact: true }).count(), 0)
  await toggle(appearance, true).press('Space')
  await toggle(appearance, false).waitFor()
  await waitForDisplay(page, false)
  assert.deepEqual(calls.find(call => call.method === 'updateTavernSettings').args.patch, { debugViewEnabled: false })

  const { page: reopened } = await openTavernSettings(t, { respond, displayPreferences: true })
  const saved = toggle(reopened, false)
  await reopened.getByRole('switch', { name: '调试视图', exact: true }).and(reopened.locator(':enabled')).waitFor()
  await waitForDisplay(reopened, false)
  await saved.press('Space')
  await toggle(reopened, true).waitFor()
  await waitForDisplay(reopened, true)
  assert.deepEqual(settingsDocument, { debugViewEnabled: true })
})

test('候选项点击方式由全局设置保存，重新打开仍然生效', async t => {
  let document = { candidateDismissMode: 'after-fill' }
  const respond = (method, args) => {
    if (method === 'getTavernSettings') return { settings: presentTavernSettings(document, {}) }
    if (method === 'updateTavernSettings') {
      document = applyTavernSettingsPatch(document, args.patch)
      return { settings: presentTavernSettings(document, {}) }
    }
  }

  const { page, calls } = await openTavernSettings(t, { respond })
  const candidates = page.getByRole('region', { name: '候选项', exact: true })
  const mode = candidates.locator('button[aria-label^="点击候选项："]')
  const dismiss = candidates.getByRole('button', { name: '候选项收起时机：选择一项后即隐藏' })
  await dismiss.waitFor()
  assert.equal(await mode.getAttribute('aria-label'), '点击候选项：填入输入框')
  await mode.click()
  await page.getByRole('menuitemradio', { name: '直接发送' }).click()
  await candidates.getByRole('status').getByText('已保存').waitFor()
  assert.equal(await mode.getAttribute('aria-label'), '点击候选项：直接发送')
  assert.deepEqual(calls.find(call => call.method === 'updateTavernSettings').args.patch, { candidatePickMode: 'send' })
  assert.equal(await dismiss.count(), 0)

  const { page: reopened } = await openTavernSettings(t, { respond })
  await reopened.getByRole('button', { name: '点击候选项：直接发送' }).click()
  await reopened.getByRole('menuitemradio', { name: '填入输入框' }).click()
  await reopened.getByRole('button', { name: '候选项收起时机：选择一项后即隐藏' }).waitFor()
  assert.deepEqual(document, { candidateDismissMode: 'after-fill', candidatePickMode: 'fill' })
})

// 对话气泡 / 舞台模式 are switched only in 舞台设置 › 基础设置 (four-state); the generation templates and their cost
// are not shown in the app.
test('舞台引擎页没有卡片的基础设置和素材生图', async t => {
  const { page, calls } = await openTavernSettings(t, { section: 'dsh-tavern: stage config tab', stageClient: true, respond(method) {
    if (method === 'prepareStageWorkbench') return { installed: true, status: 'ready' }
    if (method === 'getTavernSettings') return { settings: {}, modelCatalog: [], modModelSlots: [] }
  } })
  await page.getByRole('region', { name: '舞台引擎' }).getByRole('heading', { name: '运行库' }).waitFor()
  assert.equal(await page.getByRole('heading', { name: /^(基础设置|素材生图)/ }).count(), 0)
  assert.equal(await page.getByRole('switch', { name: '对话气泡' }).count(), 0)
  assert.equal(calls.some(call => call.method === 'getAssetEngineSettings'), false)
})

// Exercise the engine's stylesheet insertion order, not an unrelated append to <head>.
async function installCoreStyles(page, base, features) {
  const source = await Promise.all(['host/selectors.js', 'stylesheet.js'].map(name =>
    readFile(new URL('../tavern-plugin/src/client/' + name, import.meta.url), 'utf8')))
  await page.evaluate(source.join('\n') + '\nwindow.installTavernStylesheet = installTavernStylesheet')
  await page.evaluate(([base, features]) => window.installTavernStylesheet(document, base, features), [base, features])
}

test('皮肤：配色与 CSS 皮肤在同一排，一次只选一套', async t => {
  let index = { active: null, skins: [{ id: 'builtin:paper', name: '纸感', builtin: true }] }, css = ''
  const { page, calls } = await openInterfaceSkins(t, {
    // The bundled dream-skin's API, as its patched client exposes it.
    beforeRender: () => {
      let current = 'tavern-terracotta'
      const listeners = new Set()
      window.dshDreamSkin = { skins: () => [{ id: 'tavern-terracotta', label: '酒馆 · 暖陶土', tokens: {} }, { id: 'abyss', label: '沉静蓝', tokens: {} }],
        defaultLabel: () => '默认', current: () => current, onChange: listener => { listeners.add(listener); return () => listeners.delete(listener) },
        setSkin: id => { current = id; window.__dreamSet = id; listeners.forEach(listener => listener()) },
        Swatch: () => null, DefaultSwatch: () => null, styles: {} }
    },
    respond(method, args) {
      if (method === 'listInterfaceSkins') return index
      if (method === 'getActiveInterfaceSkin') return { id: index.active, css: index.active === 'builtin:paper' ? 'paper-css' : index.active ? css : '' }
      if (method === 'importInterfaceSkin') { css = args.css; index = { active: 'aaaaaaaaaaaa', skins: [...index.skins, { id: 'aaaaaaaaaaaa', name: args.name.replace(/\.css$/, '') }] }; return index }
      if (method === 'selectInterfaceSkin') { index = { ...index, active: args.id }; return index }
    } })
  const pressed = () => page.evaluate(() => [...document.querySelectorAll('button[aria-pressed="true"]')].map(button => button.textContent))
  await page.getByRole('button', { name: '纸感', exact: true }).waitFor()
  assert.deepEqual(await pressed(), ['酒馆 · 暖陶土'])
  await page.locator('input[type=file][accept^=".css"]').setInputFiles({ name: '我的.css', mimeType: 'text/css', buffer: Buffer.from('body { color: rgb(1, 2, 3) }') })
  await page.getByText('已导入并启用', { exact: true }).waitFor()
  assert.deepEqual(calls.find(call => call.method === 'importInterfaceSkin').args, { name: '我的.css', css: 'body { color: rgb(1, 2, 3) }' })
  assert.deepEqual(await pressed(), ['我的'])
  await page.waitForFunction(() => getComputedStyle(document.body).color === 'rgb(1, 2, 3)')
  await page.getByRole('button', { name: '沉静蓝', exact: true }).click()
  await page.waitForFunction(() => window.__dreamSet === 'abyss')
  await page.waitForFunction(() => !document.querySelector('style[data-plugin-css="dsh-dream-skin/interface-skin"]'))
  assert.equal(calls.filter(call => call.method === 'selectInterfaceSkin').at(-1).args.id, null)
  assert.deepEqual(await pressed(), ['沉静蓝'])
  await page.getByRole('button', { name: '纸感', exact: true }).click()
  await page.waitForFunction(() => window.__dreamSet === 'tavern-terracotta')
  assert.deepEqual(await pressed(), ['纸感'])
  await page.waitForFunction(() => document.querySelector('style[data-plugin-css="dsh-dream-skin/interface-skin"]')?.textContent === 'paper-css')
  await installCoreStyles(page, 'body {color: blue}', '')
  await page.waitForFunction(() => document.head.lastElementChild?.dataset.pluginCss === 'dsh-dream-skin/interface-skin')
  await page.evaluate(() => {window.skinRoot.unmount();window.disposeSkin()})
  assert.equal(await page.locator('style[data-plugin-css="dsh-dream-skin/interface-skin"]').count(),0)
})

test('皮肤接口失败不影响页面，卸载后迟到响应不能恢复样式',async t=>{
  let resolveActive
  const pending = new Promise(resolve=>{resolveActive=resolve})
  const {page} = await openInterfaceSkins(t,{respond(method) {
    if(method==='getActiveInterfaceSkin')return pending
    if(method==='listInterfaceSkins')throw Error('皮肤服务暂时不可用')
  }})
  await page.getByRole('status').filter({hasText:'皮肤服务暂时不可用'}).waitFor()
  await page.evaluate(()=>{window.disposeSkin();document.querySelector('main').dataset.core='alive'})
  resolveActive({id:'old',css:'body {color:red}'})
  assert.equal(await page.locator('main').getAttribute('data-core'),'alive')
  assert.equal(await page.locator('style[data-plugin-css="dsh-dream-skin/interface-skin"]').count(),0)
})

test('全局皮肤覆盖大 PR 视觉变量，移除插件后回到基础样式',async t=>{
  const css = 'body {--dsh-tavern-accent: rgb(12, 34, 56); --dsh-tavern-radius-md: 23px; --dsh-tavern-font-sans: monospace;}'
  const {page}=await openInterfaceSkins(t,{respond:method=>method==='getActiveInterfaceSkin'?{id:'custom',css}:{active:'custom',skins:[]}})
  // Core styles can arrive after the independently loaded skin plugin.
  await page.locator('style[data-plugin-css="dsh-dream-skin/interface-skin"]').waitFor({ state: 'attached' })
  const [base, features] = await Promise.all(['tavern.css', 'theme.css'].map(name =>
    readFile(new URL('../tavern-plugin/lib/client-assets/' + name, import.meta.url), 'utf8')))
  await installCoreStyles(page, base, features)
  await page.waitForFunction(()=>getComputedStyle(document.body).getPropertyValue('--fork-accent').trim()==='rgb(12, 34, 56)')
  assert.deepEqual(await page.evaluate(()=>{
    const style=getComputedStyle(document.body)
    return ['--fork-accent','--fork-radius','--fork-font-ui','--dsh-theme-accent'].map(key=>style.getPropertyValue(key).trim())
  }),['rgb(12, 34, 56)','23px','monospace','rgb(12, 34, 56)'])
  await page.evaluate(()=>{window.skinRoot.unmount();window.disposeSkin()})
  assert.notEqual(await page.evaluate(()=>getComputedStyle(document.body).getPropertyValue('--fork-radius').trim()),'23px')
})

test('皮肤 effect 清理后可以重新请求并应用皮肤', async t => {
  const {page, calls} = await openInterfaceSkins(t, {
    respond: method => method === 'getActiveInterfaceSkin' ? {css: 'body {--restored-skin: loaded}'} : {skins: [], active: null}
  })
  const style = page.locator('style[data-plugin-css="dsh-dream-skin/interface-skin"]')
  await style.waitFor({state: 'attached'})
  await page.evaluate(() => {
    window.disposeSkin()
    if (document.querySelector('style[data-plugin-css="dsh-dream-skin/interface-skin"]')) throw new Error('skin still applied')
    window.runSkinEffect()
  })
  await style.waitFor({state: 'attached'})
  assert.equal(calls.filter(call => call.method === 'getActiveInterfaceSkin').length, 2)
})


test('精修保留在开局默认功能区', async t => {
  const backend = fixture()
  const {page, calls} = await openTavernSettings(t, {respond:backend.respond})
  const features = page.getByRole('region', {name:'开局默认', exact:true}).getByRole('region', {name:'功能', exact:true})
  const polish = features.getByRole('switch', { name: '启用精修', exact: true })
  await polish.press('Space')
  await features.getByRole('switch', { name: '启用精修', exact: true, checked: true }).waitFor()
  assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch, { polishEnabled: true })
  assert.equal(await page.getByRole('region', {name:'剧情', exact:true}).count(),0)
  assert.equal(await page.getByRole('heading', {name:'插件', exact:true}).count(),0)
  assert.equal(await page.getByRole('heading', {name:'运行库', exact:true}).count(),0)
})

test('酒馆插件恢复为独立设置页，加载原有插件列表', async t => {
  const {page, calls} = await openTavernSettings(t, {section:'dsh-tavern: plugins settings section', respond: method => method === 'getStageRuntimeStatus' ? {installed:true,enabled:true,status:'ready'} : undefined})
  await page.getByRole('heading', {name:'酒馆插件', exact:true}).waitFor()
  await page.getByRole('button', {name:'打开插件文件夹', exact:true}).waitFor()
  assert.ok(calls.some(call=>call.method==='listUserPlugins'))
})

test('默认模型区显示决策模型和设置位置说明', async t => {
  const settings = {defaultPlaySettings:{playerName:'你',backgroundTasks:{}}, narrativeDamper:{model:'gemini-decision-2'}}
  const {page} = await openTavernSettings(t, {respond: method => method === 'getTavernSettings'
    ? {settings, modelCatalog:[], modModelSlots:DECISION_SLOTS} : undefined})
  const group = page.getByRole('region', {name:'默认模型', exact:true})
  await group.getByText(/^决策模型\?/).waitFor()
  assert.match(await group.innerText(), /gemini-decision-2/)
  const help = group.getByRole('button', {name:'决策模型说明', exact:true})
  await help.press('Enter')
  await page.locator('[role="tooltip"]').filter({hasText:/各用途默认共用的决策模型.*设置 → 模型 → 决策模型/}).waitFor()
  await page.keyboard.press('Escape')
})


test('仅当前卡舞台生效且有可用槽时显示舞台模型；切卡、模组变化和重开沿用同一份默认值', async t => {
  let globalStage = true, enabled = true, phone = true
  const cards = { inherit: {}, off: {stage:false,dialogue:true}, on: {stage:true,dialogue:false} }
  let settings = {defaultPlaySettings:{playerName:'你',backgroundTasks:{}},modModels:{'dsh.stage':{director:{provider:'p',model:'saved'}}}}
  const slots = [{modId:'dsh.stage',modName:'舞台',id:'director',label:'导演模型',fallback:'foreground',owner:'dsh-tavern-stage'},
    {modId:'dsh.phone',modName:'手机',id:'call',label:'通话模型',fallback:'foreground',owner:'dsh-tavern-stage-mods'}]
  const respond = (method,args) => {
    if (method === 'getBackgroundModelReasoning') return {reasoning:{efforts:[]}}
    if (method === 'prepareStageWorkbench') return {installed:true,status:'ready'}
    if (method === 'getTavernSettings') return {settings, modelCatalog:[{provider:'p',models:[{id:'saved'},{id:'next'}]}], modModelSlots:slots}
    // The global registry still lists installed slots. Only the session registry knows this card's consumers.
    if (method === 'getConversationBackgroundConfig') return {modModelSlots:enabled ? slots.slice(0,phone ? 2 : 1) : [],
      modModels:{'dsh.stage':{director:{provider:'p',model:'next'}}}}
    if (method === 'getSession') {
      const sessionId = args.sessionId
      const stage = effectiveCardStage({stage:cards[sessionId]}, {stageToggles:{stage:globalStage,dialogue:true}})
      return {view:{sessionId,mode:'story',card:{path:sessionId},stage}}
    }
    if (method === 'updateTavernSettings') {
      settings=applyTavernSettingsPatch(settings,args.patch)
      return {settings}
    }
  }
  const {page,calls} = await openTavernSettings(t,{respond})
  const group = page.locator('section[aria-label="舞台模型"]')
  const select = id => page.evaluate(id => window.__selectSession(id),id)
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('dsh-tavern-mods-changed')))
  await page.locator('button[aria-label^="默认前台模型："]:enabled').waitFor()
  assert.equal(await group.count(),0)
  await select('inherit')
  const picker = group.getByRole('button',{name:'导演模型：saved',exact:true})
  await picker.waitFor()
  assert.deepEqual(await page.locator('section[aria-label="默认模型"],section[aria-label="舞台模型"],section[aria-label="模型方案"]').evaluateAll(nodes=>nodes.map(n=>n.ariaLabel)),['默认模型','舞台模型','模型方案'])
  const call = group.getByRole('button',{name:'通话模型：跟随前台',exact:true})
  await call.waitFor()
  assert.equal(await group.getByText('手机',{exact:true}).count(),0)
  const rows = group.locator('.dsh-tavern-settings-row')
  assert.deepEqual(await rows.locator('.dsh-tavern-settings-title').evaluateAll(nodes => nodes.map(node => node.firstChild.textContent)),
    ['导演模型','通话模型'])
  assert.equal(await page.getByText('通话方式',{exact:true}).count(),0)
  assert.equal(await group.getByText(/语音识别模型/).count(),0)
  assert.equal(calls.some(c=>c.method==='setConversationBackgroundConfig'),false)
  await select('off')
  await group.waitFor({state:'detached'})
  globalStage = false
  await select('on')
  await picker.waitFor()
  phone = false
  await refresh()
  await call.waitFor({state:'detached'})
  assert.equal(await rows.count(),1)
  await picker.click()
  await page.getByRole('menuitemradio',{name:/next/}).click()
  await group.getByRole('button',{name:'导演模型：next',exact:true}).waitFor()
  assert.equal(calls.filter(c=>c.method==='updateTavernSettings').at(-1).args.patch.modModelSelection.modId,'dsh.stage')
  assert.equal(settings.modModels['dsh.stage'].director.model,'next')
  assert.equal(calls.some(c=>c.method==='setConversationBackgroundConfig'),false)
  enabled = false
  await refresh()
  await group.waitFor({state:'detached'})
  enabled = true
  const reopened = await openTavernSettings(t,{respond,currentSession:'on'})
  await reopened.page.getByRole('button',{name:'导演模型：next',exact:true}).waitFor()
  await reopened.page.evaluate(() => window.__selectSession(''))
  await reopened.page.locator('section[aria-label="舞台模型"]').waitFor({state:'detached'})
})

test('未选卡也在默认模型显示语音识别模型，实时主项和整句定稿不混用', async t => {
  const {page} = await openTavernSettings(t,{respond(method){
    if(method==='getSpeechRecognitionConfig')return {revision:1,kinds:[],services:[
      {id:'first',label:'首选听写',model:'sensevoice',final:'second'},{id:'second',label:'整句听写',model:'whisper-large-v3'}],external:[{id:'other',label:'备用听写'}]}
  }})
  const row = page.locator('section[aria-label="默认模型"] .dsh-tavern-settings-row').filter({hasText:'语音识别模型'})
  await row.getByRole('button',{name:'语音识别模型：sensevoice',exact:true}).waitFor()
  assert.doesNotMatch(await row.innerText(),/定稿|整句听写|whisper-large-v3|备用听写/)
  assert.equal(await page.getByText(/^(通话方式|舞台模型)$/).count(),0)
})

test('识别模型和服务名都相同时，菜单能按服务 ID 区分', async t => {
  const {page}=await openTavernSettings(t,{respond(method){
    if(method==='getSpeechRecognitionConfig')return {revision:1,kinds:[],external:[],
      services:['north','south'].map(id=>({id,label:'听写',model:'whisper-small'}))}
  }})
  await page.getByRole('button',{name:/^语音识别模型：.*whisper-small.*听写.*north/}).click()
  for(const id of ['north','south']) {
    await page.getByRole('menuitemradio',{name:new RegExp('whisper-small.*听写.*'+id)}).waitFor()
  }
})

test('舞台关闭时仍显示插件提供的首个识别服务，通话方式不在模型设置', async t => {
  const {page}=await openTavernSettings(t,{currentSession:'game',respond(method){
    if(method==='getSession')return {view:{sessionId:'game',mode:'story',card:{path:'demo'},stage:{stage:false,dialogue:true}}}
    if(method==='getSpeechRecognitionConfig')return {revision:1,kinds:[],services:[],external:[{id:'local',label:'本机听写'}]}
  }})
  const defaults = page.locator('section[aria-label="默认模型"]')
  await defaults.getByText(/本机听写/).first().waitFor()
  assert.equal(await page.getByText(/^(通话方式|舞台模型)$/).count(),0)
})

test('舞台引擎保留运行库和模组，不重复展示已注册的模型', async t => {
  const {page} = await openTavernSettings(t,{section:'dsh-tavern: stage config tab',stageClient:true,respond(method){
    if(method==='prepareStageWorkbench')return {installed:true,status:'ready'}
    if(method==='getTavernSettings')return {settings:{},modModelSlots:[{owner:'dsh-tavern-stage',modId:'dsh.stage',id:'director',label:'导演模型',fallback:'foreground'}]}
  }})
  const engine = page.getByRole('region',{name:'舞台引擎'})
  for(const name of ['运行库','模组']) await engine.getByRole('heading',{name}).waitFor()
  assert.equal(await engine.getByRole('heading',{name:/^(舞台)?模型/}).count(),0)
  assert.equal(await engine.getByRole('button',{name:/^(导演模型|通话模型|停用)/}).count(),0)
  assert.equal(await engine.getByRole('heading',{name:'舞台插件',exact:true}).count(),0)
})

test('从侧栏按需打开舞台引擎，页面没有全局启动开关', async t => {
  const {page, calls} = await openTavernSettings(t, {sidebarStart:true, stageClient:true, respond(method) {
    if (method === 'cardPluginScopes') return {scopes:{}}
    if (method === 'prepareStageWorkbench') return {installed:true,status:'ready'}
  }})
  const group = page.getByRole('region', {name:'舞台装置'})
  await group.getByRole('button', {name:'舞台素材', exact:true}).waitFor()
  assert.equal(calls.some(row => row.method === 'prepareStageWorkbench'), false)
  await group.getByRole('button', {name:'舞台引擎', exact:true}).click()
  await page.getByRole('heading', {name:/^运行库/}).waitFor()
  await page.getByRole('heading', {name:/^模组/}).waitFor()
  assert.equal(await page.getByRole('switch', {name:'启动时加载舞台'}).count(), 0)
  assert.equal(await page.getByRole('button', {name:'本次加载舞台'}).count(), 0)
})

// 内置插件（随酒馆发行、装在 plugins/ 里的那几个）照样列出来：可停用、随酒馆更新、不可删除。
// 只有内置舞台模组不进这个列表——它们在「管理模组」里。
test('插件列表列出内置插件，内置舞台模组留给「管理模组」', async t => {
  const {page}=await openTavernSettings(t,{section:'dsh-tavern: plugins settings section',respond(method){
    if(method==='listUserPlugins')return {plugins:[
      {folder:'dice',name:'dsh-tavern-mod-dice',state:'loaded',enabled:true,source:{kind:'managed',builtin:true,modId:'dsh.dice'}},
      {folder:'image',name:'dsh-tavern-image',state:'loaded',enabled:true,source:{kind:'builtin'}},
      {folder:'custom',name:'custom-plugin',state:'loaded',enabled:true,source:{kind:'folder'}}]}
  }})
  await page.locator('.dsh-tavern-user-plugin').filter({hasText:'custom-plugin'}).waitFor()
  assert.equal(await page.locator('.dsh-tavern-user-plugin').count(),2)
  assert.equal(await page.getByText('dsh-tavern-mod-dice',{exact:true}).count(),0)
  const builtin = page.locator('.dsh-tavern-user-plugin').filter({hasText:'dsh-tavern-image'})
  assert.match(await builtin.innerText(), /内置插件 · 默认启用，随酒馆更新，不可删除/)
  assert.equal(await builtin.getByRole('button',{name:'删除',exact:true}).count(),0)
  await builtin.getByRole('button',{name:'停用',exact:true}).waitFor()
  // 用户自己装的插件照旧能删除。
  await page.locator('.dsh-tavern-user-plugin').filter({hasText:'custom-plugin'}).getByRole('button',{name:'删除',exact:true}).waitFor()
})

test('开局默认功能区包含“后台任务附加预设”开关，默认关闭且保存进 defaultPlaySettings', async t => {
  const backend = fixture()
  const { page, calls } = await openTavernSettings(t, { respond: backend.respond })
  const toggle = page.getByRole('switch', { name: '后台任务附加预设', exact: true })
  await toggle.waitFor()
  assert.equal(await page.getByRole('switch', { name: '人物姿势', exact: true }).count(), 0)
  assert.equal(await toggle.isChecked(), false)
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="后台任务附加预设"]')?.checked === true)
  assert.deepEqual(
    calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch,
    { defaultPlaySettings: { backgroundTasks: { preset: true } } }
  )
})

test('候选项生成集中在独立分组，各项仍按原有范围保存', async t => {
  const backend = fixture()
  const {page, calls} = await openTavernSettings(t, {respond:backend.respond})
  const candidates = page.getByRole('region', { name: '候选项', exact: true })
  const defaults = page.getByRole('region', { name: '开局默认', exact: true })
  for (const [name, patch] of [
    ['自动生成候选项', { candidateAutoGenerate: true }],
    ['前台生成候选项', { defaultPlaySettings: { backgroundTasks: { foregroundCandidates: true } } }],
  ]) {
    await candidates.getByRole('switch', { name, exact: true }).press('Space')
    await candidates.getByRole('switch', { name, exact: true, checked: true }).waitFor()
    assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch, patch)
    assert.equal(await defaults.getByRole('switch', { name, exact: true }).count(), 0)
  }

  const menu = candidates.locator('button[aria-label^="候选项数量："]')
  await candidates.locator('button[aria-label="候选项数量：少量候选"]:enabled').waitFor()
  assert.equal(await defaults.locator('button[aria-label^="候选项数量："]').count(), 0)
  await menu.click()
  await page.getByRole('menuitemradio', { name: '大量候选' }).click()
  await candidates.locator('button[aria-label="候选项数量：大量候选"]:enabled').waitFor()
  assert.deepEqual(calls.filter(call=>call.method==='updateTavernSettings').at(-1).args.patch, { defaultPlaySettings: { candidateTabs: true } })
  await menu.click()
  await page.getByRole('menuitemradio', { name: '少量候选' }).click()
  await candidates.locator('button[aria-label="候选项数量：少量候选"]:enabled').waitFor()
  assert.deepEqual(calls.filter(call=>call.method==='updateTavernSettings').at(-1).args.patch, { defaultPlaySettings: { candidateTabs: false } })
})

test('设置 › DSH Tavern 只显示决策模型及其位置，不再重复连接编辑器', async t => {
  const settings = {defaultPlaySettings:{playerName:'你',backgroundTasks:{}}, narrativeDamper:{model:'gemini-decision-2'}}
  const {page} = await openTavernSettings(t, {respond: method => method === 'getTavernSettings'
    ? {settings, modelCatalog:[], modModelSlots:DECISION_SLOTS} : undefined})
  await page.getByText('gemini-decision-2').waitFor()
  assert.equal(await page.getByRole('region', { name: '决策模型', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '保存连接' }).count(), 0)
})

test('设置 › 模型 底部的决策模型管理连接和默认决策模型，密钥只交给宿主保存', async t => {
  let document = {}
  const keys = []
  const damper = createDamperSettings({ readTavernSettings: async () => presentTavernSettings(document, {}), updateTavernSettings() {},
    damper: { credentialStatus: async (provider, keyName) => ({ configured: keys.some(row => row.provider === provider), source: keys.length ? 'stored' : null, keyName }) } })
  const respond = (method, args) => {
    if (method === 'getTavernSettings') return { settings: presentTavernSettings(document, {}) }
    if (method === 'updateTavernSettings') {
      document = applyTavernSettingsPatch(document, args.patch)
      return { settings: presentTavernSettings(document, {}) }
    }
    if (method === 'getNarrativeDamperSettings') return damper.read(args)
    if (method === 'setNarrativeDamperKey') { keys.push({ provider: args.provider, value: args.value }); return {} }
  }
  const { page, calls } = await openTavernSettings(t, { respond, section: 'dsh-tavern: decision models on the models page' })
  assert.deepEqual(await page.evaluate(() => window.__tavernTestSlots), ['settings.models.footer'])
  const group = page.getByRole('region', { name: '决策模型', exact: true })
  // a heading of the same rank and size as the host's 模型 heading (16px / 500 / 24px)
  const heading = group.getByRole('heading', { level: 2, name: '决策模型' })
  await heading.waitFor()
  await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8') })
  assert.deepEqual(await heading.evaluate(node => { const s = getComputedStyle(node); return [s.fontSize, s.fontWeight, s.lineHeight] }), ['16px', '500', '24px'])
  await group.getByRole('button', { name: '决策模型：gemini-decision-2' }).waitFor()
  await group.getByRole('button', { name: '服务提供方：Google Gemini' }).waitFor()
  const key = group.getByRole('textbox', { name: 'API Key' })
  await key.fill('test-key-123')
  await key.press('Enter')
  await group.getByRole('button', { name: '保存连接' }).click()
  await group.getByRole('status').getByText('已保存').waitFor()
  assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch,
    { decisionConnection: { provider: 'gemini', model: 'gemini-decision-2', baseUrl: '' } })
  assert.deepEqual(keys, [{ provider: 'gemini', value: 'test-key-123' }])
  assert.equal(JSON.stringify(document).includes('test-key-123'), false)
  assert.equal(await key.inputValue(), '')
})
