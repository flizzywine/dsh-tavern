import { workbenchScript } from './fixtures/workbench-ui.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')

async function openSettings(t) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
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

    ${workbenchScript}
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
  await page.locator('.dsh-settings-dock').waitFor()
  return page
}

test('手机设置常用栏跟随宿主选中项，编辑顺序按设备保存，桌面恢复原导航', async t => {
  const page = await openSettings(t)
  const dock = page.locator('.dsh-settings-dock')
  const sheet = page.locator('.dsh-settings-sheet')
  const petLayer = () => page.locator('#desktop-pet-stage').evaluate(node => getComputedStyle(node).zIndex)
  assert.equal(await petLayer(), '0')
  const all = dock.locator('[aria-haspopup="dialog"]')
  const pins = () => dock.locator('button[data-section]').evaluateAll(buttons => buttons.map(b => b.dataset.section))
  const heading = page.locator('[data-shortcut-modal] > .dsh-settings-heading strong')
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
  assert.equal(await petLayer(), '1200')
  assert.ok(await page.locator('nav').isVisible())
  assert.equal(await page.locator('nav').evaluate(el => el.inert), false)
  await page.evaluate(() => { rows.reverse(); populate() })
  await page.setViewportSize({ width: 390, height: 844 })
  await dock.waitFor()
  assert.equal(await petLayer(), '0')
  assert.deepEqual(await pins(), saved)
  await dock.getByText('语音').tap()
  await heading.getByText('语音后端').waitFor()
  await page.evaluate(() => { rows.splice(rows.findIndex(([id]) => id === 'tts'), 1); populate() })
  await dock.getByText('语音').waitFor({ state: 'detached' })
  assert.deepEqual(await pins(), saved.slice(0, 3))
})

test('APK 设置铺满可视区，横屏、弹出键盘与打开全部目录时控件避让系统栏', async t => {
  const page = await openSettings(t)
  const panel = page.locator('[data-shortcut-modal="settings"]')
  const bounds = locator => locator.evaluate(el => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return [left, top, right, bottom].map(Math.round)
  })
  const dock = panel.locator('.dsh-settings-dock')
  const header = panel.locator(':scope > .dsh-settings-heading')
  const all = dock.locator('[aria-haspopup="dialog"]')
  const exit = header.getByRole('button', { name: '退出', exact: true })
  assert.equal(await header.locator('button').innerText(), '完成')
  assert.deepEqual(await bounds(panel), [8, 8, 312, 624], '普通手机浏览器保留原弹窗')
  await page.evaluate(() => {
    const root = document.documentElement
    root.dataset.dshNativeWebview = '1'
    root.classList.add('dsh-tavern-viewport-pinned')
    root.style.setProperty('--dsha-safe-area-inset-top', '38px')
    root.style.setProperty('--dsha-safe-area-inset-bottom', '24px')
  })
  assert.deepEqual(await bounds(panel), [0, 0, 320, 640])
  await exit.waitFor()
  assert.ok((await bounds(exit))[0] > (await bounds(header.locator('strong')))[0])
  assert.equal(await panel.evaluate(el => getComputedStyle(el).borderRadius), '0px')
  assert.equal((await bounds(header))[1], 38)
  assert.equal((await bounds(dock))[3], 616)
  await all.tap()
  const sheet = panel.locator('.dsh-settings-sheet')
  await sheet.getByText('编辑常用').waitFor()
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.equal((await bounds(sheet))[3], 640)
  assert.ok((await bounds(sheet.locator('.dsh-settings-directory')))[3] <= 616)
  await sheet.getByLabel('关闭').tap()
  await page.evaluate(() => {
    const root = document.documentElement
    root.classList.add('dsh-tavern-visual-keyboard')
    root.style.setProperty('--dsh-vv-height', '340px')
    root.style.setProperty('--dsh-vv-top', '12px')
  })
  assert.deepEqual(await bounds(panel), [0, 12, 320, 352])
  assert.equal((await bounds(dock))[3], 352)
  await page.setViewportSize({ width: 844, height: 390 })
  await page.evaluate(() => {
    const root = document.documentElement
    root.classList.remove('dsh-tavern-visual-keyboard')
    delete root.dataset.dshNativeWebview
    root.dataset.dshNativeEdgeToEdge = '1'
    root.style.cssText = '--dsha-safe-area-inset-left:42px;--dsha-safe-area-inset-right:16px'
  })
  assert.deepEqual(await bounds(panel), [0, 0, 844, 390])
  assert.equal((await bounds(header))[0], 42)
  assert.equal((await bounds(dock))[2], 828)
  await all.tap()
  assert.deepEqual((await bounds(sheet.locator('.dsh-settings-directory'))).filter((_, i) => i % 2 === 0), [42, 828])
  await sheet.getByLabel('关闭').tap()
  await panel.evaluate(el => { el.querySelector('.host_close').onclick = () => el.remove() })
  await exit.tap()
  await panel.waitFor({ state: 'detached' })
})

test('手机设置返回之前的栏目时恢复各自阅读位置', async t => {
  const page = await openSettings(t)
  const options = page.locator('.host_options')
  await options.evaluate(el => { el.style.cssText = 'height:300px;overflow:auto' })
  const choose = async id => {
    await page.locator('.dsh-settings-dock [data-section="' + id + '"]').tap()
    await page.locator('.dsh-settings-dock [data-section="' + id + '"][aria-current="page"]').waitFor()
  }
  await choose('dream-skin')
  await options.evaluate(el => { el.scrollTop = 360 })
  await choose('models')
  assert.equal(await options.evaluate(el => el.scrollTop), 0)
  await options.evaluate(el => { el.scrollTop = 210 })
  await choose('dream-skin')
  assert.equal(await options.evaluate(el => el.scrollTop), 360)
  await choose('models')
  assert.equal(await options.evaluate(el => el.scrollTop), 210)
})

test('返回设置时等待异步内容撑开，用户接管后不抢滚动', async t => {
  const page = await openSettings(t)
  const options = page.locator('.host_options')
  await options.evaluate(el => { el.style.cssText = 'height:300px;overflow:auto' })
  const choose = async id => {
    await page.locator('.dsh-settings-dock [data-section="' + id + '"]').tap()
    await page.locator('.dsh-settings-dock [data-section="' + id + '"][aria-current="page"]').waitFor()
  }
  const height = n => options.evaluate((el, n) => { el.firstElementChild.style.height = n + 'px' }, n)
  await choose('dream-skin')
  for (const interrupt of [false, true]) {
    await options.evaluate(el => { el.scrollTop = 420 })
    await choose('models')
    await height(80)
    await choose('dream-skin')
    if (interrupt) await options.dispatchEvent('wheel', { deltaY: 12 })
    await height(1600)
    await options.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await options.evaluate(el => el.scrollTop), interrupt ? 0 : 420)
  }
})

test('从模型页回到酒馆时恢复内层设置页，外层宿主滚动互不干扰', async t => {
  const page = await openSettings(t)
  const options = page.locator('.host_options')
  await options.evaluate(el => {
    el.style.cssText = 'height:300px;overflow:auto'
    document.querySelector('.host_navList').addEventListener('click', event => {
      el.innerHTML = event.target.id === 'dsh-tavern'
        ? '<div class="dt-scope"><div class="dt-page" style="height:300px;overflow:auto"><div style="height:1800px"></div></div></div>'
        : '<div style="height:1600px"></div>'
    })
  })
  const choose = async id => {
    const button = page.locator('.dsh-settings-dock [data-section="' + id + '"]')
    await button.tap()
    await page.locator('.dsh-settings-dock [data-section="' + id + '"][aria-current="page"]').waitFor()
  }
  const nested = options.locator('.dt-page')
  await choose('dsh-tavern')
  await nested.evaluate(el => { el.scrollTop = 750 })
  await choose('models')
  await options.evaluate(el => { el.scrollTop = 110 })
  await choose('dsh-tavern')
  assert.equal(await nested.evaluate(el => el.scrollTop), 750)
  await choose('models')
  await options.evaluate(() => {
    document.querySelector('.host_navList').addEventListener('click', () => {
      document.querySelector('.dt-page').setAttribute('aria-busy', 'true')
    }, { once: true })
  })
  await choose('dsh-tavern')
  assert.equal(await nested.evaluate(el => el.scrollTop), 0)
  await nested.evaluate(el => {
    el.insertAdjacentHTML('afterbegin', '<div style="height:544px"></div>')
    el.removeAttribute('aria-busy')
  })
  await page.waitForFunction(() => document.querySelector('.dt-page').scrollTop === 750)
  await choose('models')
  assert.equal(await options.evaluate(el => el.scrollTop), 110)
})
