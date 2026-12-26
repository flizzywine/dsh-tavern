import assert from 'node:assert/strict'
import { setDesktopDark } from './fixtures/desktop-theme.mjs'
import { DECISION_SLOTS } from '../tavern-plugin/lib/domain/decision-slots.js'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('真实 DSH 主题切换配色时，酒馆设置保留组件尺寸、圆角和开关形状', {
  skip: !process.env.TAVERN_BROWSER_TESTS || !process.env.DSH_BOOT_MODULE,
}, async t => {
  const { page } = await openTavernSettings(t, {
    desktopTheme: true, contextOptions: { viewport: { width: 564, height: 782 } },
    respond(method) {
      if (method === 'getTavernSettings') return {
        settings: { defaultPlaySettings: { playerName: '你', backgroundTasks: {} }, narrativeDamper: { model: '示例模型' } },
        modelCatalog: [], modModelSlots: DECISION_SLOTS,
      }
    },
  })
  const toggle = page.getByRole('switch', { name: '新存档使用新版格式' })
  await toggle.waitFor()
  const colors = []
  for (const dark of [false, true]) {
    await page.setViewportSize({ width: dark ? 340 : 390, height: 782 })
    await setDesktopDark(page, dark)
    assert.ok(await page.locator('main .dt-page').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await page.getByText('示例模型', { exact: true }).first().waitFor()
    if (process.env.TAVERN_PLUGIN_SHOTS) {
      await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/global-' + (dark ? 'dark' : 'light') + '.png', animations: 'disabled' })
    }
    const { color, geometry } = await toggle.evaluate(el => {
      const style = selector => getComputedStyle(document.querySelector('main .dt-scope ' + selector))
      const track = getComputedStyle(el)
      const thumb = getComputedStyle(el, '::after')
      return {
        color: track.getPropertyValue('--dsh-ui-text').trim(),
        geometry: {
          small: style('.Button_sm').borderRadius,
          regular: style('.Button_md').borderRadius,
          field: style('.Input_inputWrap:not(.Input_sm)').borderRadius,
          group: style('.Section_groupSettings').borderRadius,
          track: [track.width, track.height, track.borderRadius, track.cornerShape],
          thumb: [thumb.width, thumb.height, thumb.borderRadius, thumb.cornerShape],
        },
      }
    })
    assert.deepEqual(geometry, {
      small: '6px', regular: '8px', field: '8px', group: '14px',
      track: ['36px', '20px', '9999px', 'round'],
      thumb: ['16px', '16px', '50%', 'round'],
    })
    colors.push(color)
  }
  assert.notEqual(colors[0], colors[1], '文字颜色应跟随宿主明暗主题')
})

test('本局设置在桌面右栏使用宿主字体和原生滚动条', { skip: !process.env.TAVERN_BROWSER_TESTS }, async t => {
  const { page } = await openTavernSettings(t, {
    desktopTheme: true, sessionId: 'game', contextOptions: { viewport: { width: 384, height: 782 } },
    respond(method) {
      if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
      if (method === 'getSession') return { view: { sessionId: 'game', mode: 'story', playerName: '旅人' } }
      if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
      if (method === 'listGamePlugins') return { plugins: { settings: [] } }
      if (method === 'getConversationWritingSkills') return { skills: [] }
    },
  })
  await page.addStyleTag({ content: 'main { display:flex; flex-direction:column; height:100%; border-left:var(--dsh-hairline-width) solid var(--dsw-alias-border-l2) }' })
  await page.waitForFunction(() => document.querySelector('[aria-label=玩家称呼]')?.value === '旅人')
  const panel = page.locator('.dsh-session-settings')
  for (const dark of [false, true]) {
    await page.setViewportSize({ width: dark ? 340 : 390, height: 782 })
    await setDesktopDark(page, dark)
    assert.ok(await page.locator('main .dt-page').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight))
    if (process.env.TAVERN_PLUGIN_SHOTS) {
      await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/session-' + (dark ? 'dark' : 'light') + '.png', animations: 'disabled' })
    }
  }
})
