import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

async function until(check) { for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 50)); assert.ok(check()) }
// the 前台工具 section's ⋯ menu, its fold, and the 模板 menu of the page head.
async function toolMenu(page, item) { await page.getByRole('button', { name: '前台工具操作', exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }
const openTools = page => page.locator('.ap-section-toggle', { hasText: '前台工具' }).click()
async function templateMenu(page, item) { await page.getByRole('button', { name: '模板', exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }

test('绑定人设后直接更新本局的玩家称呼', async t => {
  const cardPath = 'cards/player-persona.json'
  const poet = { id: 'poet', name: '诗人', description: '熟悉本地传说。' }
  const library = { items: [poet], defaultId: '', cardDefaults: {} }
  let playerName = '你'
  const { page, calls } = await openTavernSettings(t, { sessionId: 'game', respond(method, args) {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName, card: { path: cardPath } } }
    if (method === 'getPlayerPersonas') return { playerPersonas: library }
    if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
    if (method === 'listGamePlugins') return { plugins: { settings: [] } }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'listCards') return { cards: [{ path: cardPath, name: '测试人物卡' }] }
    if (method === 'setPlayerName') return { playerName: playerName = args.userName }
    if (method === 'managePlayerPersona') {
      assert.deepEqual([args.action, args.cardPath, args.id, args.sessionId], ['bind', cardPath, poet.id, 'game'])
      library.cardDefaults[cardPath] = poet.id
      playerName = poet.name
      return { playerPersonas: library }
    }
  } })
  const name = page.getByRole('textbox', { name: '玩家称呼' })
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '你')
  await page.evaluate(() => window.__tavernTestOpenTab('dsh-tavern:player-personas'))
  await page.getByRole('button', { name: '打开 诗人' }).click()
  const bind = page.getByRole('button', { name: '绑定人物卡', exact: true })
  if (!await bind.isVisible()) await page.locator('.ap-section-toggle', { hasText: '人物卡' }).click()
  await bind.click()
  await page.getByRole('menuitem', { name: '测试人物卡' }).click()
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  await page.evaluate(() => window.__tavernTestOpenTab('dsh-tavern:conversation-settings'))
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '诗人')
  assert.equal(await page.getByText('本局人设', { exact: true }).count(), 0)
  await name.fill('旅人')
  await name.press('Enter')
  await until(() => playerName === '旅人')
  assert.ok(!calls.some(call => call.method === 'setPlayerPersona'))
})

test('普通卡和舞台卡都能从本局设置进入舞台设置', async t => {
  for (const [name, stage, status] of [
    ['普通卡默认关', { isStageCard: false, dialogue: false, stage: false }, '未开启'],
    ['舞台卡自动开', { isStageCard: true, dialogue: true, stage: true }, '舞台模式已开启'],
    ['气泡卡', { isStageCard: false, dialogue: true, stage: false }, '仅对话气泡']
  ]) {
    await t.test(name, async t => {
      const { page } = await openTavernSettings(t, { sessionId: 'game', respond(method) {
        if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
        if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: name, stage } }
        if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
        if (method === 'listGamePlugins') return { plugins: { settings: [] } }
        if (method === 'getConversationWritingSkills') return { skills: [] }
      } })
      await page.waitForFunction(name => document.querySelector('[aria-label="玩家称呼"]')?.value === name, name)
      await page.getByRole('button', { name: '舞台', exact: true }).waitFor()
      await page.getByRole('button', { name: '打开舞台设置', exact: true }).waitFor()
      await page.getByText(status, { exact: true }).waitFor()
    })
  }
})

test('会话没有舞台状态时，可以从本局设置按需打开舞台设置', async t => {
  const path = 'cards/ordinary.json'
  const { page, calls } = await openTavernSettings(t, { sessionId: 'game', stageClient: true, respond(method) {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', card: { path } } }
    if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
    if (method === 'listGamePlugins') return { plugins: { settings: [] } }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'prepareStageWorkbench') return { installed: true, status: 'ready' }
    if (method === 'getCardAssetBindings') return { path, revision: 'card-1', extension: {} }
  } })
  const open = page.getByRole('button', { name: '打开舞台设置', exact: true })
  await open.waitFor()
  await page.getByText('未开启', { exact: true }).waitFor()
  assert.equal(calls.some(call => call.method === 'prepareStageWorkbench'), false)
  await open.click()
  await page.getByRole('button', { name: '启用舞台（对话气泡）', exact: true }).waitFor()
  assert.ok(calls.some(call => call.method === 'prepareStageWorkbench'))
  assert.ok(calls.some(call => call.method === 'getCardAssetBindings' && call.args.path === path))
})

// A user report: 本局设置 › 舞台设置 on a card without the stage showed only the sidebar's 「这类内容还没有可用的查看方式。」 —
// leaving 本局设置 let the stage client unload, and its tab registration went with it.
function ordinaryCard(stageStatus) {
  const path = 'cards/ordinary.json'
  return method => {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', card: { path } } }
    if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
    if (method === 'listGamePlugins') return { plugins: { settings: [] } }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'prepareStageWorkbench' || method === 'getStageRuntimeStatus') return stageStatus()
    if (method === 'getCardAssetBindings') return { path, revision: 'card-1', extension: {} }
  }
}
const unavailable = page => page.locator('[data-sidebar-right-unavailable]')

test('普通卡的舞台设置在切走再切回、重新打开后仍然可用', async t => {
  const { page } = await openTavernSettings(t, { sessionId: 'game', stageClient: true, respond: ordinaryCard(() => ({ installed: true, status: 'ready' })) })
  await page.getByRole('button', { name: '打开舞台设置', exact: true }).click()
  const enable = page.getByRole('button', { name: '启用舞台（对话气泡）', exact: true })
  await enable.waitFor()
  for (let round = 0; round < 2; round++) {
    await page.evaluate(() => window.__tavernTestOpenTab('dsh-tavern:conversation-settings'))
    await page.getByRole('button', { name: '打开舞台设置', exact: true }).waitFor()
    await page.evaluate(() => window.__tavernTestOpenTab('dsh-tavern:bubbles'))
    await enable.waitFor()
    assert.equal(await unavailable(page).count(), 0)
  }
})

test('舞台插件没启用时，舞台设置说明原因', async t => {
  const { page } = await openTavernSettings(t, { sessionId: 'game', stageClient: true, respond: ordinaryCard(() => ({ installed: false, status: 'disabled' })) })
  await page.getByRole('button', { name: '打开舞台设置', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '舞台插件没有启用' }).waitFor()
  assert.equal(await unavailable(page).count(), 0)
})

test('舞台读不到状态时，舞台设置给出原因和重试', async t => {
  let fail = true
  const { page } = await openTavernSettings(t, { sessionId: 'game', stageClient: true, respond: ordinaryCard(() => {
    if (fail) throw new Error('连接中断')
    return { installed: true, status: 'ready' }
  }) })
  await page.getByRole('button', { name: '打开舞台设置', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '舞台没能加载：' }).waitFor()
  fail = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await page.getByRole('button', { name: '启用舞台（对话气泡）', exact: true }).waitFor()
})

test('注册的本局设置保存玩家称呼、预设、后台模型与前台工具，失败时保留已保存模型', async t => {
  let playerName = '你', preset = null, model = null, disabledTools = [], fail = false, candidateTabs = true
  let candidateTools = ['candidate_submit_choices', 'plugin_extra_lookup']
  const { page, calls } = await openTavernSettings(t, { sessionId: 'game', respond(method, args) {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName, runtimePreset: preset, statusBarPlacement: 'sidebar' } }
    if (method === 'listPresets') return { presets: [{ path: 'presets/one.json', title: '测试预设', valid: true, recognized: true }] }
    if (method === 'listGamePlugins') return { plugins: { plugins: [], errors: [], settings: [], tasks: { settlement: [], manual: [] } } }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'getPlayerPersonas') throw new Error('读取人设失败测试')
    if (method === 'setPlayerName') return { playerName: playerName = args.userName }
    if (method === 'applyConversationPreset') { preset = { id: args.path, name: '测试预设' }; return {} }
    if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [{ id: 'high', name: 'High' }] } }
    if (method === 'setConversationBackgroundConfig' && fail) throw Error('保存失败测试')
    if (method === 'getConversationBackgroundConfig' || method === 'setConversationBackgroundConfig') {
      if (method === 'setConversationBackgroundConfig') {
        if (Object.hasOwn(args, 'backgroundModel')) model = args.backgroundModel
        if (Object.hasOwn(args, 'candidateTabs')) candidateTabs = args.candidateTabs
        if (Array.isArray(args.disabledForegroundTools)) disabledTools = args.disabledForegroundTools
      }
      return {
        backgroundModel: model, worldbookStrategy: 'plugin-demo', worldbookStrategies: [{ id: 'plugin-demo', label: '旧版策略' }],
        backgroundTasks: { variables: true, posture: true },
        disabledForegroundTools: disabledTools, candidateTabs,
        foregroundTools: [
          { name: 'tavern_recall_history', label: '召回历史', description: '查阅历史正文。' },
          { name: 'tavern_read_variables', label: '读取变量', description: '只读查询当前变量。' },
          { name: 'plugin_lookup', label: '插件查询', description: '插件注册的工具。', source: 'plugin' }
        ],
        requestTools: [
          { scope: 'foreground', task: 'reply', names: ['submit_story'], createdAt: 1795935177283, turn: 2 },
          { scope: 'background', task: 'candidate', names: candidateTools, createdAt: 1795935177283, turn: 2 },
          { scope: 'background', task: 'settlement', names: [], createdAt: 1795935187283, turn: 2 }
        ],
        modelCatalog: [{ provider: 'p', models: [{ id: 'm', name: '测试模型' }] }]
      }
    }
  } })
  const name = page.getByRole('textbox', { name: '玩家称呼', exact: true })
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '你')
  assert.equal(await page.getByText('长期偏好', { exact: true }).count(), 0)
  assert.ok(!calls.some(({ method }) => method === 'getUserPreferenceProfile'))
  for (const [label, text] of [
    ['玩家称呼', '留空时使用「你」'],
    ['预设', '提示词和正则'],
    ['候选项数量', '4 条行动和 1 条场景切换'],
  ]) {
    await page.getByRole('button', { name: label + '说明', exact: true }).hover()
    await page.locator('.fork-help-tip-body').filter({ hasText: text }).waitFor({ state: 'visible' })
  }
  await name.fill('旅人')
  await name.press('Enter')
  await until(() => playerName === '旅人')
  await page.getByRole('status').filter({ hasText: '已保存' }).waitFor()
  assert.equal(await page.getByRole('button', { name: /^本局人设：/ }).count(), 0)
  assert.ok(!calls.some(call => call.method === 'setPlayerPersona'))
  const presetField = page.getByRole('button', { name: /^本局预设：/ })
  await presetField.click()
  await page.getByRole('menuitemradio', { name: '测试预设', exact: true }).click()
  await page.getByRole('button', { name: /^本局预设：.*测试预设/ }).waitFor()
  assert.equal(preset.id, 'presets/one.json')
  const modelField = page.getByRole('button', { name: /^本局后台模型：/ })
  const effortField = page.getByRole('button', { name: /^本局后台推理强度：/ })
  await modelField.click()
  await page.getByRole('menuitemradio', { name: '测试模型', exact: true }).click()
  await page.getByRole('button', { name: /^本局后台模型：.*测试模型/ }).waitFor()
  assert.deepEqual(model, { provider: 'p', model: 'm' })
  await effortField.click()
  await page.getByRole('menuitemradio', { name: /^High/ }).click()
  await page.getByRole('button', { name: /^本局后台推理强度：High/ }).waitFor()
  assert.deepEqual(model, { provider: 'p', model: 'm', reasoningEffort: 'high' })

  await page.getByRole('button', { name: '候选项数量：大量候选', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '少量候选', exact: true }).click()
  await page.getByRole('button', { name: '候选项数量：少量候选', exact: true }).waitFor()
  assert.equal(candidateTabs, false)

  await openTools(page)
  await page.getByText('submit_story', { exact: true }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: '后台工具', exact: true }).click()
  await page.getByText('candidate_submit_choices', { exact: true }).waitFor({ state: 'visible' })
  await page.getByText('plugin_extra_lookup', { exact: true }).waitFor({ state: 'visible' })
  await page.getByText('这次请求没有工具。', { exact: true }).waitFor({ state: 'visible' })
  candidateTools = ['candidate_submit_choices', 'plugin_new_lookup']
  await page.evaluate(() => window.__tavernTestSignal('game', 'request-tools'))
  await page.getByText('plugin_new_lookup', { exact: true }).waitFor({ state: 'visible' })
  const worldbook = page.getByLabel('召回历史', { exact: true })
  await worldbook.waitFor()
  assert.equal(await worldbook.isChecked(), true)
  await worldbook.click()
  await page.waitForFunction(() => document.querySelector('input[aria-label="召回历史"]')?.checked === false)
  assert.deepEqual(disabledTools, ['tavern_recall_history'])
  await toolMenu(page, '全部关闭')
  await page.waitForFunction(() => document.querySelector('input[aria-label="读取变量"]')?.checked === false)
  assert.deepEqual([...disabledTools].sort(), ['plugin_lookup', 'tavern_read_variables', 'tavern_recall_history'])
  await toolMenu(page, '全部开启')
  await page.waitForFunction(() => document.querySelector('input[aria-label="读取变量"]')?.checked === true)
  assert.deepEqual(disabledTools, [])
  const plugin = page.getByLabel('插件查询', { exact: true })
  await plugin.waitFor()
  await plugin.click()
  await page.waitForFunction(() => document.querySelector('input[aria-label="插件查询"]')?.checked === false)
  assert.deepEqual(disabledTools, ['plugin_lookup'])

  assert.equal(await page.getByLabel('状态栏位置', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /^读取方式：/ }).count(), 0)
  assert.equal(await page.getByLabel('世界书模型筛选', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /^世界书策略(?:：|说明)/ }).count(), 0)
  assert.equal(calls.some(call => Object.hasOwn(call.args || {}, 'worldbookStrategy')), false)
  fail = true
  await modelField.click()
  await page.getByRole('menuitemradio', { name: '跟随前台', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '保存失败测试' }).waitFor()
  assert.match(await modelField.innerText(), /测试模型/)
  assert.deepEqual(model, { provider: 'p', model: 'm', reasoningEffort: 'high' })
  for (const call of calls.filter(call => ['setPlayerName', 'applyConversationPreset', 'setConversationBackgroundConfig'].includes(call.method))) {
    assert.equal(call.args.sessionId, 'game')
  }
})

test('本局设置顶栏支持保存目前设置为默认模板与恢复默认模板并刷新界面', async t => {
  let state = {
    playerName: '阿良',
    preset: { id: 'presets/reborn.json', name: 'Reborn2.4.2' },
    model: { provider: 'reapi', model: 'deepseek/deepseek-v4.1-flash-thinking-max' },
    backgroundTasks: { variables: true, posture: false },
    webSearchEnabled: false,
    disabledTools: ['web_fetch']
  }
  let savedTemplate = null
  let failRestore = false
  const { page, calls } = await openTavernSettings(t, {
    sessionId: 'game',
    contextOptions: { viewport: { width: 960, height: 1100 } },
    respond(method, args) {
      if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
      if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: state.playerName, runtimePreset: state.preset, statusBarPlacement: 'sidebar' } }
      if (method === 'listPresets') return { presets: [{ path: 'presets/reborn.json', title: 'Reborn2.4.2', valid: true, recognized: true }] }
      if (method === 'listGamePlugins') return { plugins: { plugins: [], errors: [], settings: [], tasks: { settlement: [], manual: [] } } }
      if (method === 'getConversationWritingSkills') return { skills: [] }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [{ id: 'high', name: 'High' }] } }
      if (method === 'getConversationBackgroundConfig' || method === 'setConversationBackgroundConfig') {
        if (method === 'setConversationBackgroundConfig') {
          if (Object.hasOwn(args, 'webSearchEnabled')) state.webSearchEnabled = args.webSearchEnabled
          if (Array.isArray(args.disabledForegroundTools)) state.disabledTools = args.disabledForegroundTools
        }
        return {
          backgroundModel: state.model,
          worldbookStrategy: 'native-skills',
          worldbookStrategies: [{ id: 'native-skills', label: '主动检索' }],
          backgroundTasks: state.backgroundTasks,
          webSearchEnabled: state.webSearchEnabled,
          disabledForegroundTools: state.disabledTools,
          foregroundTools: [
            { name: 'tavern_recall_history', label: '召回历史', description: '查阅历史正文。' },
            ...(state.webSearchEnabled ? [{ name: 'web_fetch', label: '读取网页', description: '读取网页正文。' }] : [])
          ],
          modelCatalog: [{ provider: 'reapi', models: [{ id: 'deepseek/deepseek-v4.1-flash-thinking-max', name: 'deepseek/deepseek-v4.1-flash-thinking-max' }] }]
        }
      }
      if (method === 'saveConversationSettingsAsDefaultTemplate') {
        savedTemplate = structuredClone(state)
        return { saved: true, warnings: [] }
      }
      if (method === 'restoreConversationSettingsFromDefaultTemplate') {
        if (failRestore) throw new Error('正在生成中，无法恢复')
        state = {
          playerName: state.playerName,
          preset: null,
          model: null,
          backgroundTasks: { variables: true, posture: true },
          webSearchEnabled: true,
          disabledTools: []
        }
        return { restored: true, warnings: [] }
      }
    }
  })

  await page.getByRole('button', { name: '模板', exact: true }).waitFor()

  const player = page.getByRole('textbox', { name: '玩家称呼', exact: true })
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '阿良')
  await templateMenu(page, '保存目前设置为默认模板')
  await page.getByRole('status').filter({ hasText: '已保存目前设置为默认模板' }).waitFor()
  assert.equal(savedTemplate.playerName, '阿良')
  assert.equal(calls.find(c => c.method === 'saveConversationSettingsAsDefaultTemplate').args.sessionId, 'game')

  // Failure path shows alert without wiping current controls
  failRestore = true
  await templateMenu(page, '恢复默认模板')
  await page.getByRole('alert').filter({ hasText: '正在生成中，无法恢复' }).waitFor()
  assert.equal(await player.inputValue(), '阿良')

  // Success path restores default template and refreshes all child panels
  failRestore = false
  await openTools(page)
  const webTool = page.getByLabel('读取网页', { exact: true })
  const history = page.getByLabel('召回历史', { exact: true })
  await history.waitFor()
  assert.equal(await webTool.count(), 0)
  await toolMenu(page, '全部关闭')
  await until(() => state.disabledTools.includes('tavern_recall_history'))
  await toolMenu(page, '全部开启')
  await until(() => !state.disabledTools.includes('tavern_recall_history'))
  const online = page.getByLabel('联网搜索', { exact: true })
  await online.click()
  await webTool.waitFor()
  assert.equal(await webTool.isChecked(), false)
  await online.click()
  await webTool.waitFor({ state: 'detached' })
  await templateMenu(page, '恢复默认模板')
  await page.getByRole('status').filter({ hasText: '已恢复默认模板' }).waitFor()
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '阿良')
  await page.getByRole('button', { name: /^本局预设：.*不使用酒馆预设/ }).waitFor()
  await page.getByRole('button', { name: /^本局后台模型：.*跟随前台/ }).waitFor()
  await webTool.waitFor()
  assert.equal(await webTool.isChecked(), true)
})

test('桌面本局设置开关在保存和调整栏宽时保留键盘焦点，忙碌时不会重复写入', async t => {
  let backgroundTasks = { variables: true, posture: true }
  let finishSave
  const saving = new Promise(resolve => { finishSave = resolve })
  const { page, calls } = await openTavernSettings(t, {
    sessionId: 'game',
    async respond(method, args) {
      if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
      if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: '你', runtimePreset: null, statusBarPlacement: 'sidebar' } }
      if (method === 'listPresets') return { presets: [] }
      if (method === 'listGamePlugins') return { plugins: { plugins: [], errors: [], settings: [], tasks: { settlement: [], manual: [] } } }
      if (method === 'getConversationWritingSkills') return { skills: [] }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      if (method === 'setConversationBackgroundConfig') {
        await saving
        backgroundTasks = { ...backgroundTasks, ...args.backgroundTasks }
      }
      if (method === 'getConversationBackgroundConfig' || method === 'setConversationBackgroundConfig') {
        return {
          backgroundModel: null,
          worldbookStrategy: 'native-skills',
          worldbookStrategies: [{ id: 'native-skills', label: '主动检索' }],
          backgroundTasks,
          disabledForegroundTools: [],
          foregroundTools: [],
          modelCatalog: []
        }
      }
    }
  })
  const presetSwitch = page.getByRole('switch', { name: '后台任务附加预设', exact: true })
  await presetSwitch.waitFor()
  for (const file of ['tavern', 'theme', 'mod-config', 'desktop']) {
    await page.addStyleTag({ content: await readFile(new URL('../tavern-plugin/lib/client-assets/' + file + '.css', import.meta.url), 'utf8') })
  }
  await page.evaluate(() => {
    document.body.classList.add('dsh-tavern-shell-active')
    document.querySelector('main').style.width = '300px'
  })
  const header = page.locator('.dsh-ui-panel-head')
  await header.getByText('只影响这一局，改动自动保存').waitFor()
  assert.equal(await header.getByRole('button', { name: '模板', exact: true }).count(), 1)
  assert.deepEqual(await presetSwitch.evaluate(el => [el.offsetWidth, el.offsetHeight]), [36, 20])
  assert.equal(await page.locator('.dsh-session-settings').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await page.getByRole('switch', { name: '人物姿势', exact: true }).count(), 0)
  assert.equal(await presetSwitch.isChecked(), false)
  await presetSwitch.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="后台任务附加预设"]')?.checked === true)
  await until(() => calls.some(c => c.method === 'setConversationBackgroundConfig'))
  assert.equal(await presetSwitch.getAttribute('aria-disabled'), 'true')
  assert.equal(await presetSwitch.evaluate(el => document.activeElement === el), true)
  await page.keyboard.press('Space')
  assert.equal(await presetSwitch.isChecked(), true)
  finishSave()
  await page.locator('input[aria-label="后台任务附加预设"]:enabled:not([aria-disabled])').waitFor()
  await page.setViewportSize({ width: 1023, height: 800 })
  await header.waitFor({ state: 'detached' })
  await page.locator('.dsh-session-scope').waitFor()
  await page.setViewportSize({ width: 1280, height: 800 })
  await header.waitFor()
  assert.equal(await presetSwitch.isChecked(), true)
  assert.equal(await presetSwitch.evaluate(el => document.activeElement === el), true)
  assert.deepEqual(calls.filter(c => c.method === 'setConversationBackgroundConfig').map(c => c.args.backgroundTasks), [{ preset: true }])
})

test('本局设置随舞台和剧情罗盘的启用状态显示与隐藏', async t => {
  let stage = true, compass = true
  const { page, calls } = await openTavernSettings(t, { sessionId: 'game', respond(method) {
    if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
    if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story' } }
    if (method === 'getConversationWritingSkills') return { skills: [] }
    if (method === 'getConversationBackgroundConfig') return {
      backgroundTasks: {}, modelCatalog: [],
      foregroundTools: stage ? [{ name: 'stage_probe', label: '舞台工具' }] : [],
      modModelSlots: stage ? [{ modId: 'dsh.stage', modName: '舞台', id: 'director', label: '导演模型' }] : []
    }
    if (method === 'listGamePlugins') return { plugins: { settings: compass ? [{
      plugin: 'dsh-tavern-plot-compass', title: '剧情罗盘',
      fields: [{ key: 'maxRoutes', type: 'number', label: '剧情规划条目上限' }],
      values: { maxRoutes: 4 }
    }] : [] } }
  } })
  // the stage's own options and models live in 舞台设置; here a module going away takes its tools and plugin options with it.
  const compassSection = page.locator('section.dsh-tavern-plugin-settings', { hasText: '剧情罗盘' })
  await compassSection.waitFor()
  assert.equal(await compassSection.getByLabel('剧情规划条目上限').inputValue(), '4')
  await openTools(page)
  const stageTool = page.getByLabel('舞台工具', { exact: true })
  await stageTool.waitFor()
  const backgroundReads = () => calls.filter(call => call.method === 'getConversationBackgroundConfig').length
  assert.equal(backgroundReads(), 1)

  async function refreshModules() {
    await page.evaluate(() => {
      window.__tavernTestSignal('plugin:dsh-tavern-stage', 'stage-settings')
      window.__tavernTestSignal('game', 'plugin-settings')
      window.dispatchEvent(new CustomEvent('dsh-tavern-mods-changed'))
    })
  }
  stage = compass = false
  await refreshModules()
  await compassSection.waitFor({ state: 'detached' })
  await stageTool.waitFor({ state: 'detached' })
  assert.equal(backgroundReads(), 2)
  await page.getByRole('button', { name: /^本局后台模型：/ }).waitFor()
  stage = compass = true
  await refreshModules()
  await compassSection.waitFor()
  await stageTool.waitFor()
  assert.equal(backgroundReads(), 3)
})

for (const leave of [false, true]) test(leave ? '保存模板后离开设置页，仍须等待并检查在途写入' : '本局设置写入失败时，不能继续将旧设置保存为默认模板', async t => {
  let fail = true
  let resolveWrite
  const writeGate = new Promise(resolve => { resolveWrite = resolve })
  let signalWriteSeen
  const writeSeen = new Promise(resolve => { signalWriteSeen = resolve })
  const { page, calls } = await openTavernSettings(t, {
    sessionId: 'game',
    async respond(method) {
      if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
      if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: '阿良', runtimePreset: null, statusBarPlacement: 'sidebar' } }
      if (method === 'listPresets') return { presets: [] }
      if (method === 'listGamePlugins') return { plugins: { plugins: [], errors: [], settings: [], tasks: { settlement: [], manual: [] } } }
      if (method === 'getConversationWritingSkills') return { skills: [] }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      if (method === 'getConversationBackgroundConfig') {
        return {
          backgroundModel: null,
          backgroundTasks: {},
          webSearchEnabled: false,
          disabledForegroundTools: [],
          foregroundTools: [],
          modelCatalog: []
        }
      }
      if (method === 'setConversationBackgroundConfig') {
        signalWriteSeen()
        await writeGate
        if (fail) throw new Error('写入配置失败')
        return { webSearchEnabled: true }
      }
      if (method === 'setPlayerName') return { playerName: '旅人' }
      if (method === 'saveConversationSettingsAsDefaultTemplate') {
        return { saved: true, warnings: [] }
      }
    }
  })

  const online = page.getByLabel('联网搜索', { exact: true })
  await online.waitFor()
  await online.click()
  await writeSeen

  // 在开关写入尚未落定前点击「保存目前设置为默认模板」
  await templateMenu(page, '保存目前设置为默认模板')
  if (leave) {
    await page.evaluate(() => window.__tavernTestOpenTab('dsh-tavern:player-personas'))
    await page.locator('.dsh-session-settings').waitFor({ state: 'detached' })
    const failed = page.waitForResponse(response => response.url().endsWith('/setConversationBackgroundConfig'))
    resolveWrite()
    await (await failed).finished()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(calls.some(call => call.method === 'saveConversationSettingsAsDefaultTemplate'), false)
    return
  }
  resolveWrite()

  await page.getByRole('alert').filter({ hasText: '本局设置保存失败，未保存为默认模板' }).waitFor()
  assert.equal(calls.some(call => call.method === 'saveConversationSettingsAsDefaultTemplate'), false)
  assert.equal(await page.getByRole('status').filter({ hasText: '已保存目前设置为默认模板' }).count(), 0)

  // 另一个字段的成功不应清掉联网搜索的失败，已结束的写入同样必须检查。
  const player = page.getByRole('textbox', { name: '玩家称呼' })
  await player.fill('旅人')
  const renamed = page.waitForResponse(response => response.url().endsWith('/setPlayerName'))
  await player.press('Enter')
  await renamed
  await templateMenu(page, '保存目前设置为默认模板')
  await page.getByRole('button', { name: '模板', exact: true }).waitFor()
  await page.getByRole('alert').filter({ hasText: '本局设置保存失败，未保存为默认模板' }).waitFor()
  assert.equal(calls.some(call => call.method === 'saveConversationSettingsAsDefaultTemplate'), false)

  fail = false
  await online.click()
  await page.locator('.ap-save-state[data-state="saved"]').waitFor()
  await templateMenu(page, '保存目前设置为默认模板')
  await page.getByRole('status').filter({ hasText: '已保存目前设置为默认模板' }).waitFor()
  assert.equal(calls.filter(call => call.method === 'saveConversationSettingsAsDefaultTemplate').length, 1)
})
