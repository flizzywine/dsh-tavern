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
      const style = selector => {
        const node = document.querySelector('main .dt-scope ' + selector)
        if (!node) throw Error('Missing theme sample ' + selector)
        return getComputedStyle(node)
      }
      const track = getComputedStyle(el)
      const thumb = getComputedStyle(el, '::after')
      return {
        color: track.getPropertyValue('--dsh-ui-text').trim(),
        geometry: {
          small: style('.Button_sm').borderRadius,
          regular: style('.Button_md').borderRadius,
          field: style('.NumberInput_numField:not(.NumberInput_numFieldSm)').borderRadius,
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
  const hostColors = () => page.evaluate(() => {
    const style = getComputedStyle(document.body)
    return [style.backgroundColor, style.color, style.getPropertyValue('--dsw-alias-label-primary')]
  })
  const before = await hostColors()
  await page.getByRole('button', { name: '外观与主题' }).click()
  const dialog = page.getByRole('dialog', { name: '外观与主题' })
  await dialog.getByRole('button', { name: '纸张' }).click()
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).getPropertyValue('--dsh-ui-bg').trim()), '#faf9f5')
  assert.deepEqual(await hostColors(), before)
  const surfaces = await page.evaluate(() => {
    const fixture = document.createElement('div')
    fixture.innerHTML = '<div class="ap-ui"></div><div class="fork-gal-theme-scope"><div class="ap-ui"></div></div>'
    document.body.append(fixture)
    const colors = [...fixture.querySelectorAll('.ap-ui')].map(el => getComputedStyle(el).getPropertyValue('--fk-current-accent').trim())
    fixture.remove()
    return colors
  })
  assert.equal(surfaces[0], '#ad492b')
  assert.notEqual(surfaces[1], surfaces[0])
  await dialog.getByRole('button', { name: /正文字体/ }).click()
  const menu = page.getByRole('menu')
  assert.equal(await menu.evaluate(el => getComputedStyle(el).getPropertyValue('--dsh-ui-bg').trim()), '#faf9f5')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  assert.ok(await dialog.isVisible())
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
  if (process.env.TAVERN_PLUGIN_SHOTS) await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/desktop-paper.png', animations: 'disabled' })
  await dialog.getByRole('button', { name: '暗色' }).click()
  await setDesktopDark(page, false)
  const panel = page.locator('main .dt-page').first()
  assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(21, 21, 23)')
  await dialog.getByRole('button', { name: '恢复默认外观' }).click()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await toggle.evaluate(el => getComputedStyle(el).getPropertyValue('--dsh-ui-text').trim()), colors[0])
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
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth))
    // Short windows must scroll even when the expanded controls fit at 782px.
    await page.setViewportSize({ width: dark ? 340 : 390, height: 480 })
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight > el.clientHeight))
    await page.setViewportSize({ width: dark ? 340 : 390, height: 782 })
    if (process.env.TAVERN_PLUGIN_SHOTS) {
      await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/session-' + (dark ? 'dark' : 'light') + '.png', animations: 'disabled' })
    }
  }
})
