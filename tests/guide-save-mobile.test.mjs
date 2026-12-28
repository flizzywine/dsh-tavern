import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { installWorkbenchUi } from './fixtures/workbench-ui.mjs'

test('状态面板 Guide 可点击或回车添加，空白、保存中、换行与输入法组字不提交',
  { skip: process.env.TAVERN_BROWSER_TESTS !== '1' }, async t => {
    const browser = await chromium.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 375, height: 800 } })
    page.setDefaultTimeout(4000)
    await page.setContent('<main></main>')
    await page.addScriptTag({ content: await browserReactScript() })
    await installWorkbenchUi(page)
    await page.evaluate(() => {
      const React = modules.react
      window.added = []
      function Panel() {
        const [draft, edit] = React.useState('')
        const [busy, save] = React.useState(false)
        window.save = save
        return React.createElement(tavernModernUi.workbenches.StatusPanel.StatusPanelUi, {
          guideInputRef: React.useRef(null), guides: [], alerts: [], guideDraft: draft, guideBusy: busy,
          onGuideDraftChange: edit, onAddGuide: () => window.added.push(draft),
        })
      }
      modules['react-dom/client'].createRoot(document.querySelector('main')).render(React.createElement(Panel))
    })
    const input = page.getByLabel('新 Guide 内容')
    const add = page.getByRole('button', { name:'添加', exact:true })
    await add.waitFor()
    assert.equal(await input.getAttribute('enterkeyhint'), 'done')
    assert.ok(await add.isDisabled())
    await input.fill('   ')
    assert.ok(await add.isDisabled())
    await input.fill('多写心理活动')
    await add.click()
    await input.dispatchEvent('keydown', { key:'Enter', keyCode:229 })
    await input.dispatchEvent('keydown', { key:'Enter', isComposing:true })
    await input.press('Shift+Enter')
    assert.deepEqual(await page.evaluate(() => window.added), ['多写心理活动'])
    await input.press('Enter')
    assert.deepEqual(await page.evaluate(() => window.added), ['多写心理活动', '多写心理活动'])
    await page.evaluate(() => window.save(true))
    const saving = page.getByRole('button', {name:/添加中/})
    await saving.waitFor()
    assert.ok(await saving.isDisabled())
  })
