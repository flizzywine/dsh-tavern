import assert from 'node:assert/strict'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('预设子页在窄栏中保存单条提示词和性格，其他草稿不丢失', async t => {
  const prompts = ['甲', '乙'].map(label => ({ name: label, label, description: '说明', text: '原文' }))
  const persona = { id: 'one', name: '向导', text: '初始' }
  const { page, calls } = await openTavernSettings(t, {
    section: 'dsh-tavern: preset library',
    contextOptions: { viewport: { width: 340, height: 740 } },
    respond(method, args) {
      if (method === 'updateSystemPrompt') prompts.find(item => item.name === args.name).text = args.text
      if (method === 'getSystemPrompts' || method === 'updateSystemPrompt')
        return { systemPrompts: { prompts, promptSets: { activeId: 'a', sets: [{ id: 'a', name: '默认' }] } } }
      if (method === 'manageCardPersona') persona.text = args.text
      if (method === 'getCardPersonas' || method === 'manageCardPersona')
        return { cardPersonas: { activeId: persona.id, items: [persona] } }
    },
  })
  await page.addStyleTag({ content: 'html, body, main { margin: 0; padding: 0; height: 100% }' })
  await page.getByText('系统提示词', { exact: true }).first().click()
  for (const name of ['甲', '乙']) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.getByRole('textbox', { name }).fill(name + '草稿')
  }
  const save = page.getByRole('button', { name: '保存此项' })
  await save.first().click()
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.innerText === '保存此项' && b.disabled))
  assert.equal(await page.getByRole('textbox', { name: '乙' }).inputValue(), '乙草稿')
  assert.equal(calls.find(c => c.method === 'updateSystemPrompt').args.text, '甲草稿')
  await page.getByRole('button', { name: /返回预设/ }).click()
  await page.getByText('卡片工作台性格', { exact: true }).first().click()
  await page.getByRole('textbox', { name: '性格内容' }).fill('新性格')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText(/已保存，将从下一次卡片/).waitFor()
  assert.equal(calls.find(c => c.method === 'manageCardPersona').args.text, '新性格')
  assert.ok(await page.locator('.dt-page').evaluate(el => el.scrollWidth <= el.clientWidth))
})

test('320px 预设库保留长标题的编辑入口，缺少正则计数时显示零', async t => {
  const preset = { title: '白塔港长篇叙事与多角色互动世界观设定（冬季特别修订版）', path: 'a.json', valid: true, recognized: true }
  const { page } = await openTavernSettings(t, {
    section: 'dsh-tavern: preset library',
    desktopTheme: true,
    sessionId: 's',
    contextOptions: { viewport: { width: 320, height: 620 } },
    respond: method => method === 'listPresets' ? { activePresetPath: preset.path, presets: [preset] } : {},
  })
  await page.getByText('酒馆预设', { exact: true }).first().click()
  await page.getByText(/正则 0/).first().waitFor()
  const edit = page.getByRole('button', { name: '编辑当前预设' })
  assert.ok(await edit.isEnabled())
  const box = await edit.boundingBox()
  assert.ok(box && box.x >= 0 && box.x + box.width <= 320)
  assert.doesNotMatch(await page.locator('main').innerText(), /undefined/)
})

test('预设编辑器窄栏折叠后保留内容草稿和条目开关', async t => {
  const preset = {
    path: 'a.json', title: '白塔港', valid: true, recognized: true,
    entries: [{ entryKey: 'a', name: '世界背景', role: 'system', enabled: true,
      content: '潮汐群岛', edit: { promptPath: ['a'], enabledPaths: [['a']] } }],
    dshPreset: { front: [{ id: 'a' }] }, extractableRegexScripts: [],
  }
  const { page } = await openTavernSettings(t, {
    section: 'dsh-tavern: preset library', sessionId: 's', desktopTheme: true,
    contextOptions: { viewport: { width: 340, height: 760 } },
    respond(method) {
      if (method === 'listPresets') return { activePresetPath: preset.path, presets: [preset] }
      if (method === 'getPreset') return { preset }
      return {}
    },
  })
  await page.getByText('酒馆预设', { exact: true }).first().click()
  await page.getByRole('button', { name: '编辑当前预设' }).click()
  const row = page.locator('[data-preset-row]')
  const heading = row.getByText('世界背景', { exact: true })
  await heading.click()
  const content = row.getByRole('textbox', { name: '内容', exact: true })
  await content.fill('第一行\n第二行')
  await heading.click()
  await content.waitFor({ state: 'hidden' })
  await heading.click()
  assert.equal(await content.inputValue(), '第一行\n第二行')
  assert.equal(await row.getByRole('switch').getAttribute('aria-checked'), 'true')
  assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
})
