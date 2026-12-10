import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

const assetLauncherSource = await readFile(new URL('../tavern-plugin/src/client/asset-launcher.js', import.meta.url), 'utf8')
const builtClientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

function loadOpenSettings(dom, { t } = {}) {
  const errors = []
  const start = assetLauncherSource.indexOf('let settingsWatch = null;')
  const end = assetLauncherSource.indexOf('function stageNav(')
  assert.ok(start >= 0 && end > start, 'asset-launcher.js 应包含 openSettingsSection 实现')
  const snippet = assetLauncherSource.slice(start, end)
  const sandbox = {
    document: dom.window.document,
    MutationObserver: dom.window.MutationObserver,
    setTimeout,
    clearTimeout,
    globalThis: { __dshTavernT: t },
    navFailed(label, error) {
      errors.push({ label, message: error?.message || String(error) })
    },
  }
  const { findSettingsEntry, openSettingsSection } = vm.runInNewContext(
    `${snippet}\n({ findSettingsEntry, openSettingsSection })`,
    sandbox,
  )
  return { findSettingsEntry, openSettingsSection, errors }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 20))

test('built client.js 包含修复后的 openSettingsSection 导出', () => {
  assert.match(builtClientSource, /openSettingsSection/)
  assert.match(builtClientSource, /\[data-slot="settings\.launcher"\]/)
  assert.match(builtClientSource, /\[role="dialog"\]:not\(\[data-shortcut-modal="sidebar"\]\)/)
})

test('移动端抽屉侧栏（role="dialog" data-shortcut-modal="sidebar"）下能打开「配图」设置', async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div class="sidebar" role="dialog" data-shortcut-modal="sidebar" aria-modal="false">
      <div data-slot="sidebar.settings">
        <div data-slot="settings.launcher">
          <button id="launcher" type="button" aria-label="设置" aria-haspopup="menu" aria-expanded="false" data-signed-out="true">···</button>
        </div>
      </div>
    </div>
    <div class="ap-ui"><button type="button">设置</button></div>
  </body>`)
  const { document } = dom.window
  const clicked = []
  const launcher = document.getElementById('launcher')
  launcher.addEventListener('click', () => {
    launcher.setAttribute('aria-expanded', 'true')
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('button')
    item.setAttribute('role', 'menuitem')
    item.textContent = '设置 Ctrl+Alt+,'
    item.addEventListener('click', () => {
      clicked.push('menuitem:settings')
      menu.remove()
      const modal = document.createElement('div')
      modal.setAttribute('data-shortcut-modal', 'settings')
      modal.innerHTML = '<nav><button type="button">通用设置</button><button type="button" id="nav-image">配图</button></nav>'
      document.body.append(modal)
      document.getElementById('nav-image').addEventListener('click', () => clicked.push('nav:配图'))
    })
    menu.append(item)
    document.body.append(menu)
  })

  const { openSettingsSection, errors } = loadOpenSettings(dom)
  openSettingsSection('配图')
  await flush()

  assert.deepEqual(errors, [])
  assert.deepEqual(clicked, ['menuitem:settings', 'nav:配图'])
})

test('已登录账号且含通知按钮时，跳过通知按钮并点击 settings.launcher 主按钮', async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div class="sidebar" role="dialog" data-shortcut-modal="sidebar">
      <div data-slot="sidebar.settings">
        <div data-slot="settings.launcher">
          <div data-slot="settings.launcher.notifications"><button id="notif" type="button">通知</button></div>
          <button id="launcher" type="button" aria-label="账号菜单" aria-haspopup="menu" aria-expanded="false">alice@example.com</button>
        </div>
      </div>
    </div>
  </body>`)
  const { document } = dom.window
  const clicked = []
  document.getElementById('notif').addEventListener('click', () => clicked.push('notif'))
  document.getElementById('launcher').addEventListener('click', () => {
    clicked.push('launcher')
    const item = document.createElement('button')
    item.setAttribute('role', 'menuitem')
    item.textContent = 'Settings'
    item.addEventListener('click', () => {
      clicked.push('menuitem:Settings')
      const modal = document.createElement('div')
      modal.setAttribute('data-shortcut-modal', 'settings')
      modal.innerHTML = '<nav><button type="button" id="nav-image">Images</button></nav>'
      document.body.append(modal)
      document.getElementById('nav-image').addEventListener('click', () => clicked.push('nav:Images'))
    })
    document.body.append(item)
  })

  const { openSettingsSection, errors } = loadOpenSettings(dom, { t: key => (key === 'common.7debf9cb' ? 'Settings' : undefined) })
  openSettingsSection('Images')
  await flush()

  assert.deepEqual(errors, [])
  assert.deepEqual(clicked, ['launcher', 'menuitem:Settings', 'nav:Images'])
})

test('无账号插件时命中 sidebar.settings 回退按钮并直接打开设置弹窗', async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div class="sidebar" role="dialog" data-shortcut-modal="sidebar">
      <div data-slot="sidebar.settings">
        <button id="fallback" type="button" aria-label="设置" aria-haspopup="dialog" aria-expanded="false">设置</button>
      </div>
    </div>
  </body>`)
  const { document } = dom.window
  const clicked = []
  document.getElementById('fallback').addEventListener('click', () => {
    clicked.push('fallback')
    const modal = document.createElement('div')
    modal.setAttribute('data-shortcut-modal', 'settings')
    modal.innerHTML = '<nav><button type="button" id="nav-image">配图</button></nav>'
    document.body.append(modal)
    document.getElementById('nav-image').addEventListener('click', () => clicked.push('nav:配图'))
  })

  const { openSettingsSection, errors } = loadOpenSettings(dom)
  openSettingsSection('配图')
  await flush()

  assert.deepEqual(errors, [])
  assert.deepEqual(clicked, ['fallback', 'nav:配图'])
})

test('不会误点非侧栏弹窗或 .ap-ui 内的同名「设置」按钮', () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div role="dialog" aria-modal="true"><button type="button">设置</button></div>
    <div class="ap-ui"><button type="button">设置</button></div>
  </body>`)
  const { findSettingsEntry, openSettingsSection, errors } = loadOpenSettings(dom)
  assert.equal(findSettingsEntry(), null)
  openSettingsSection('配图')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].label, '打开设置')
  assert.equal(errors[0].message, '找不到「设置」入口')
})
