import assert from 'node:assert/strict'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { setDesktopDark } from './fixtures/desktop-theme.mjs'

const parts = ['人物卡', '世界书', '剧本', '正则', '预设', '插件', '对话与存档'].map((label, i) => ({
  group: 'lore', kind: i === 6 ? 'chats' : 'part' + i, label, supported: true,
  items: [{ key: String(i), title: '渡口来信', bytes: 1024 }],
}))
const panels = [
  ['transfer', 'transfer tab', '对话与存档', {
    getTransferCatalog: { parts },
  }],
  ['plugins', 'plugins settings section', '示例插件', {
    listUserPlugins: { dir: '/tmp/tavern/plugins', plugins: [
      { folder: 'sample', name: '示例插件', version: '1.0', source: { kind: 'folder' }, enabled: true, state: 'loaded' },
    ] },
  }],
  ['guides', 'guide library', '渡口来信', {
    listGuideLibrary: { items: [{ id: 'sample', name: '渡口来信', guides: ['让旅人先开口。'] }] },
  }],
  ['skills', 'Skill library', 'scene-writing', {
    listSkills: { skills: [{ name: 'scene-writing', agents: ['foreground'], purpose: 'writing', description: '场景写作' }] },
  }],
]
for (const [id, section, ready, replies] of panels) {
  test(id + ' 在亮暗窄栏保留主要操作', { skip: !process.env.TAVERN_BROWSER_TESTS }, async t => {
    const { page } = await openTavernSettings(t, {
      desktopTheme: true, section: 'dsh-tavern: ' + section, respond: method => replies[method],
    })
    await page.addStyleTag({ content: 'main { height: 100%; padding: 0; display: flex; flex-direction: column }' })
    await page.getByText(ready, { exact: true }).first().waitFor()
    if (id === 'transfer') await page.getByRole('button', { name: '全部', exact: true }).click()
    for (const dark of [false, true]) {
      await page.setViewportSize({ width: dark ? 340 : 390, height: 750 })
      await setDesktopDark(page, dark)
      assert.ok(await page.locator('main .dt-page').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (id === 'transfer') {
        const submit = page.getByRole('button', { name: '生成导出包' })
        assert.ok(await submit.isEnabled())
        const box = await submit.boundingBox()
        assert.ok(box.y + box.height <= 750)
        assert.ok(await page.getByRole('checkbox', { name: '含对话配图' }).isEnabled())
      }
      if (process.env.TAVERN_PLUGIN_SHOTS) {
        await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/' + id + (dark ? '-dark.png' : '-light.png'), animations: 'disabled' })
      }
    }
    if (id === 'guides') {
      await page.getByRole('searchbox').fill('无匹配')
      await page.getByText('没有匹配的 Guide').waitFor()
      await page.getByRole('button', { name: '清除搜索' }).last().click()
      await page.getByText(ready, { exact: true }).waitFor()
    }
  })
}

test('删除最后一个模型方案后焦点回到分组的新建入口', { skip: !process.env.TAVERN_BROWSER_TESTS }, async t => {
  const settings = { defaultPlaySettings: {}, modelPresets: [{ id: 'sample', name: '旅途', models: {} }] }
  const { page } = await openTavernSettings(t, {
    respond(method) {
      if (method === 'getTavernSettings') return { settings, modelCatalog: [], modModelSlots: [] }
      if (method === 'deleteModelPreset') return { settings: { ...settings, modelPresets: [] } }
    },
  })
  await page.getByRole('button', { name: '打开「旅途」' }).click()
  await page.locator('[data-profile-more]').click()
  await page.getByRole('menuitem', { name: '删除…' }).click()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByText('暂无模型方案').waitFor()
  await page.waitForFunction(() => document.activeElement.matches('[data-profile-add]'))
})
