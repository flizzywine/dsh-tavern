import assert from 'node:assert/strict'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

async function openPanel(t, name, respond) {
  const result = await openTavernSettings(t, {
    section: 'dsh-tavern: ' + name, sessionId: 's',
    renderPropsCode: '({ gallerySessionId: "s", contextSessionId: "s" })',
    contextOptions: { viewport: { width: 340, height: 740 } }, respond,
  })
  await result.page.addStyleTag({ content: 'html, body, main { margin: 0; padding: 0; height: 100% }' })
  return result
}

test('画廊可在宿主没有删除图标时批选，退出批选不删除图片', async t => {
  const { page, calls } = await openPanel(t, 'picture gallery', method => {
    if (method === 'listSceneImageHistory') return { pluginItems: [{ id: 'one', turn: 1, caption: '月下夜景' }] }
    if (method === 'listSessions') return { sessions: [] }
    if (method === 'pluginMediaTurns' || method === 'plugin-media') return {}
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('批量删除').click()
  await button('全选').click()
  const checkbox = page.getByRole('checkbox', { name: '选择第 1 轮插图' })
  assert.equal(await checkbox.isChecked(), true)
  assert.equal(await button('删除选中的 1 张').isEnabled(), true)
  await checkbox.click()
  assert.equal(await button('删除选中的 0 张').isDisabled(), true)
  await button('完成').click()
  await button('批量删除').waitFor()
  assert.ok(!calls.some(call => /delete/i.test(call.method)))
})

test('完整上下文搜索只过滤展示记录，清除后恢复消息和 JSON 操作', async t => {
  const { page, calls } = await openPanel(t, 'full request context', method => {
    if (method === 'getLatestRequestContext') return { record: {
      id: 'a', turn: 1, step: 1, status: 'done', createdAt: Date.now(),
      request: { model: 'demo', messages: [{ role: 'user', content: '月下夜景' }, { role: 'assistant', content: '朝阳初升' }] },
    } }
    if (method === 'getSession') return {}
  })
  const search = page.getByRole('searchbox', { name: '搜索完整上下文' })
  const messages = page.locator('.dsh-context-list')
  const assistant = messages.locator('summary').filter({ hasText: 'assistant' })
  await assistant.waitFor()
  await search.fill('月下')
  await assistant.waitFor({ state: 'detached' })
  await messages.getByText('月下夜景').first().waitFor()
  assert.doesNotMatch(await messages.innerText(), /朝阳初升/)
  await page.getByRole('button', { name: /清除|清空/ }).first().click()
  assert.equal(await search.inputValue(), '')
  await assistant.click()
  await messages.getByText('朝阳初升').first().waitFor()
  for (const name of ['复制 JSON', '下载 JSON']) await page.getByRole('button', { name }).waitFor()
  assert.equal(calls.filter(c => c.method === 'getLatestRequestContext').length, 1)
})

test('剧情图从空状态刷新可载入卡片并切换阶段', async t => {
  let ready = false
  const card = { cardPath: 'cards/test.json', cardName: '旅人' }
  const { page } = await openPanel(t, 'Better Sidebar story graph tab', method => {
    if (method === 'listStoryGraphCards') return { enabled: true, cards: ready ? [card] : [] }
    if (method === 'getStoryGraphState' || method === 'getSession') return {}
    if (method === 'getCardStoryGraph') return { storyGraph: { ...card, title: '山中来信',
      nodes: ['序章', '归来', '远行'].map((title, i) => ({ id: 'node' + i, title, name: title, conditions: [], next: i ? [] : ['node1', 'node2'], branches: [] })) } }
  })
  await page.getByText('暂无剧情图人物卡').waitFor()
  ready = true
  await page.getByRole('button', { name: '刷新' }).click()
  await page.getByText('山中来信').waitFor()
  const viewport = page.locator('.dsh-sg-graph-viewport')
  assert.ok(await viewport.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '两列节点应在窄栏中完整展示')
  await page.getByText('归来', { exact: true }).first().click()
  await page.getByText('归来', { exact: true }).nth(1).waitFor()
  const search = page.getByPlaceholder('搜索条目标题、关键词或正文…')
  await search.fill('村庄')
  await page.getByRole('radio', { name: /本阶段完整生效/ }).click()
  await page.getByRole('tab', { name: '世界书内容' }).press('ArrowRight')
  assert.equal(await page.getByRole('tab', { name: '准入条件与流向' }).getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: '准入条件与流向' }).press('ArrowLeft')
  assert.equal(await search.inputValue(), '村庄')
  assert.equal(await page.getByRole('radio', { name: /本阶段完整生效/ }).getAttribute('aria-checked'), 'true')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('模型编辑器同时挂载并行数和上游路由，重开后各只出现一次且保留已保存的值', async t => {
  const settings = { providerParallelism: { test: 4 }, modelProviderRouting: { test: {} } }
  const { page, calls } = await openTavernSettings(t, {
    section: 'dsh-tavern: provider card extras for test',
    renderPropsCode: '({ provider: { provider: "test" } })',
    contextOptions: { viewport: { width: 340, height: 740 } },
    respond(method, args) {
      if (method !== 'getTavernSettings' && method !== 'updateTavernSettings') return
      const { providerParallelism, modelProviderRouting } = args?.patch || {}
      if (providerParallelism) settings.providerParallelism.test = providerParallelism.limit
      if (modelProviderRouting) {
        const { model, only, allowFallbacks } = modelProviderRouting
        settings.modelProviderRouting.test[model] = { only, allowFallbacks }
      }
      return { settings, modelCatalog: [{ provider: 'test', models: [{ id: 'demo' }] }] }
    },
  })
  const limit = page.getByRole('textbox', { name: '最大并行数' })
  await limit.fill('6')
  await limit.press('Enter')
  await page.getByText('模型上游路由（固定提供商）', { exact: true }).click()
  const only = page.getByRole('textbox', { name: /固定上游提供商/ })
  await only.fill('north,south')
  await only.press('Enter')
  await page.getByRole('button', { name: '移除 south' }).waitFor()
  const fallback = page.getByRole('switch', { name: /允许在指定上游不可用时回退/ })
  await fallback.click()
  await page.getByRole('switch', { name: /允许在指定上游不可用时回退/, checked: true }).waitFor()
  const toggle = page.getByRole('button', { name: '切换编辑器' })
  await toggle.click()
  await limit.waitFor({ state: 'detached' })
  await toggle.click()
  assert.equal(await limit.inputValue(), '6')
  await page.getByRole('button', { name: '移除 north' }).waitFor()
  assert.equal(await fallback.getAttribute('aria-checked'), 'true')
  assert.deepEqual(calls.filter(c => c.method === 'updateTavernSettings').map(c => c.args.patch), [
    { providerParallelism: { provider: 'test', limit: 6 } },
    { modelProviderRouting: { provider: 'test', model: 'demo', only: ['north', 'south'], allowFallbacks: false } },
    { modelProviderRouting: { provider: 'test', model: 'demo', only: ['north', 'south'], allowFallbacks: true } },
  ])
})

test('自定义开局表单沿用卡片配色，提交保留选项类型、点数上限和条件字段', async t => {
  const setup = { title: '山中来信', style: { '--dsh-opening-accent': '#387060' }, fields: [
    { type: 'name', key: 'name', label: '称呼', default: '旅人' },
    { type: 'choice', key: 'city', label: '起点', options: [{ label: '山城', value: 1 }, { label: '海港', value: 2 }] },
    { type: 'text', key: 'hidden', label: '山路', when: { city: 1 }, default: '旧道' },
    { type: 'toggle', key: 'sail', label: '出海', when: { city: 2 } },
    { type: 'group', label: '能力', points: 2 },
    { type: 'slider', key: 'power', label: '力量', min: 1, max: 10 },
  ] }
  const { page } = await openTavernSettings(t, {
    section: 'opening form',
    contextOptions: { viewport: { width: 340, height: 740 } },
    renderPropsCode: `({ setup: ${JSON.stringify(setup)}, children: modules.react.createElement('iframe', {className:'dsh-tavern-message-frame'}) })`,
  })
  await page.getByRole('textbox', { name: '称呼' }).fill('阿云')
  await page.getByRole('radio', { name: '海港' }).click()
  await page.getByRole('switch', { name: '出海' }).click()
  await page.getByRole('slider', { name: '力量' }).press('End')
  const start = page.getByRole('button', { name: '开始' })
  assert.equal(await start.evaluate(el => getComputedStyle(el).getPropertyValue('--dsh-ui-accent').trim()), '#387060')
  await page.evaluate(() => {
    document.querySelector('iframe').contentWindow.addEventListener('message', e => {
      if (e.data.type === 'dsh-tavern-opening-setup-start') window.submitted = e.data.values
    })
  })
  await start.click()
  await page.waitForFunction(() => !!window.submitted)
  assert.deepEqual(await page.evaluate(() => window.submitted), { name: '阿云', city: 2, sail: true, power: 3 })
})
