import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('真实 DSH 主题切换配色时，酒馆设置保留组件尺寸、圆角和开关形状', {
  skip: !process.env.TAVERN_BROWSER_TESTS || !process.env.DSH_BOOT_MODULE,
}, async t => {
  const host = createRequire(process.env.DSH_BOOT_MODULE)
  const theme = path.dirname(host.resolve('@deepseek-ai/dsh-client-ui-theme/package.json'))
  const { page } = await openTavernSettings(t, { contextOptions: { viewport: { width: 390, height: 760 } } })
  const toggle = page.getByRole('switch', { name: '新存档使用新版格式' })
  await toggle.waitFor()
  // Leave the host CSS unlayered, just as it is in the desktop document.
  for (const name of ['base', 'design-platform', 'corner-shape', 'focus', 'scrollbar']) {
    const content = await readFile(path.join(theme, 'src/styles', name + '.css'), 'utf8')
    await page.addStyleTag({ content })
  }
  const colors = []
  for (const dark of [false, true]) {
    await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value), dark)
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
