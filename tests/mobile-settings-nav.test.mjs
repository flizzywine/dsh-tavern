import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')

test('手机设置常用栏跟随宿主选中项，编辑顺序按设备保存，桌面恢复原导航', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(4000)
  await page.route('http://settings.test/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1">
    <body class="dsh-tavern-shell-active">
      <div id="desktop-pet-stage" style="position:fixed;bottom:0;right:0;width:70px;height:88px;z-index:1200"></div>
      <div class="host_overlay" style="z-index:1000">
        <div role="dialog" aria-modal="true" data-shortcut-modal="settings">
          <div class="host_navTitle">设置</div>
          <nav class="host_nav"><div class="host_navList"></div></nav>
          <div class="host_header"><div class="host_actions"></div><button class="host_close">关闭</button></div>
          <div class="host_options"><div style="height:1600px">内容</div></div>
        </div>
      </div>
    </body></html>` }))
  await page.goto('http://settings.test/')
  await page.addStyleTag({ content: await read('lib/client-assets/tavern.css') })
  const source = await Promise.all(['ui/primitives', 'settings-ui', 'settings-nav-icons', 'mobile-settings-nav']
    .map(name => read('src/client/' + name + '.js')))
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, ReactDOM = modules["react-dom"], DshUi = { useModalLayer() {} }
    const zh = ${await read('locales/zh.json')}
    const tavernT = key => zh[key], useTavernLocale = () => 'zh'
    ${source.join('\n')}
    const rows = [['general','通用设置'], ['models','模型'], ['dream-skin','外观'], ['tts','语音后端'],
      ['dsh-tavern','DSH Tavern'], ['dsh-tavern-image','配图'], ['custom','第三方扩展']]
    const list = document.querySelector('.host_navList')
    const slots = {
      entries: () => rows.map(([id], order) => ({ options: { id, order } })).reverse(),
      subscribe: () => () => {}
    }
    function populate() {
      list.replaceChildren()
      for (const [id, label] of rows) {
        const button = document.createElement('button')
        button.textContent = label
        button.id = id
        button.onclick = () => {
          list.querySelector('[aria-current]')?.removeAttribute('aria-current')
          button.setAttribute('aria-current', 'true')
        }
        list.append(button)
      }
      list.firstChild.click()
    }
    populate()
    modules['react-dom/client'].createRoot(document.querySelector('.host_actions')).render(React.createElement(MobileSettingsNav, { slots }))
  ` })
  const dock = page.locator('.dsh-settings-dock')
  const sheet = page.locator('.dsh-settings-sheet')
  const all = dock.locator('[aria-haspopup="dialog"]')
  const pins = () => dock.locator('button[data-section]').evaluateAll(buttons => buttons.map(b => b.dataset.section))
  const heading = page.locator('[data-shortcut-modal] > .dsh-settings-heading strong')
  await dock.waitFor()
  assert.deepEqual(await pins(), ['dream-skin', 'models', 'dsh-tavern', 'dsh-tavern-image'])
  assert.equal(await page.locator('nav').isVisible(), false)
  assert.ok(await dock.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().bottom <= innerHeight))
  await dock.getByText('酒馆').tap()
  await page.locator('#dsh-tavern[aria-current=true]').waitFor({ state: 'attached' })
  await page.evaluate(() => document.querySelector('#custom').click())
  await heading.getByText('第三方扩展').waitFor()
  assert.equal(await all.getAttribute('aria-current'), 'page')
  await all.tap()
  await sheet.getByText('语音后端').tap()
  await heading.getByText('语音后端').waitFor()
  await all.tap()
  await sheet.getByText('编辑常用').tap()
  await sheet.getByText('语音后端').tap()
  await sheet.getByText(/常用栏已满/).waitFor()
  await sheet.getByText('模型').tap()
  await sheet.getByText('语音后端').tap()
  await sheet.getByText('保存').tap()
  const saved = ['dream-skin', 'dsh-tavern', 'dsh-tavern-image', 'tts']
  assert.deepEqual(await pins(), saved)
  await all.tap()
  await sheet.getByText('编辑常用').tap()
  await sheet.getByText('语音后端').tap()
  await sheet.getByLabel('取消').tap()
  await sheet.getByLabel('关闭').tap()
  assert.deepEqual(await pins(), saved)
  await page.setViewportSize({ width: 1280, height: 820 })
  await dock.waitFor({ state: 'detached' })
  assert.ok(await page.locator('nav').isVisible())
  assert.equal(await page.locator('nav').evaluate(el => el.inert), false)
  await page.evaluate(() => { rows.reverse(); populate() })
  await page.setViewportSize({ width: 390, height: 844 })
  await dock.waitFor()
  assert.deepEqual(await pins(), saved)
  await dock.getByText('语音').tap()
  await heading.getByText('语音后端').waitFor()
  await page.evaluate(() => { rows.splice(rows.findIndex(([id]) => id === 'tts'), 1); populate() })
  await dock.getByText('语音').waitFor({ state: 'detached' })
  assert.deepEqual(await pins(), saved.slice(0, 3))
  assert.deepEqual(errors, [])
})
