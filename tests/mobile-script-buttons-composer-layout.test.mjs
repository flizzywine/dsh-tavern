// 人物卡脚本按钮（.dsh-tavern-script-buttons）并入底部操作栏 .dsh-tavern-dock-actions 同排展示：
// 不再独立成行或挂 .ap-ui 整页背景（避免在深色主题/背景图上出现实心黑条），
// 移动端随操作栏一并收起/展开，且弹出菜单通过 TopLayer（.ap-ui.ap-layer）浮层挂载到 body，不被横滑容器裁剪。
import test from 'node:test'
import { sourceFunction } from './fixtures/source-function.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const cssAsset = name => readFile(new URL('../tavern-plugin/lib/client-assets/' + name, import.meta.url), 'utf8')
const paperSkinCss = () => readFile(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css', import.meta.url), 'utf8')
const clientSource = () => readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

const localRequire = createRequire(import.meta.url)
const reactDomFile = localRequire.resolve('react-dom')
const reactDomClientFile = localRequire.resolve('react-dom/client')
const reactRequire = createRequire(reactDomClientFile)
const reactFile = reactRequire.resolve('react')

async function buildReactPrelude() {
  const modules = new Map()
  async function bundle(file) {
    if (modules.has(file)) return
    modules.set(file, '')
    let source = await readFile(file, 'utf8')
    const req = createRequire(file)
    for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      const target = match[1] === 'react' ? reactFile : req.resolve(match[1])
      await bundle(target)
      source = source.replaceAll(match[0], `require(${JSON.stringify(target)})`)
    }
    modules.set(file, `function(module,exports,require){${source}\n}`)
  }
  await bundle(reactFile)
  await bundle(reactDomFile)
  await bundle(reactDomClientFile)
  return `const process={env:{NODE_ENV:'production'}},modules={${[...modules].map(([name, code]) => `${JSON.stringify(name)}:${code}`).join(',')}},cache={};`
    + `function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}`
    + `const React=require(${JSON.stringify(reactFile)}),ReactDOM=Object.assign({},require(${JSON.stringify(reactDomFile)}),require(${JSON.stringify(reactDomClientFile)}));`
}

const hostCss = `
:root{--dsw-alias-border-l2:#dfd9d0;--dsw-alias-bg-base:#faf9f7;--dsw-alias-label-primary:#262421;--dsw-alias-label-secondary:#746e65;--dsw-specific-sidebar-fill:#fff;--dsw-specific-input-major:#fff;--dsw-alias-brand-primary:#c96442;--fk-s-base-bgSolid:#141416;--fk-s-base-fg:#e6e6e8;--fk-s-base-line:#2e2e33;--fk-s-popover-bgSolid:#1c1c20;--fk-s-popover-fg:#f0f0f2;--fk-s-popover-line:#33333a}
html,body{margin:0;height:100%}
body{font:15px/1.5 system-ui}
.root{display:flex;flex-direction:column;height:100dvh}
.chat{flex:1 1 auto;min-height:0;overflow-y:auto}
.wSkVaW_composerSeat{display:flex;flex-direction:column;padding:0 8px 8px}
.wSkVaW_composerStack{--dsh-composer-stack-gap:6px;gap:var(--dsh-composer-stack-gap);display:flex;flex-direction:column}
.uV2eYG_card{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,780px);margin:0 auto;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-specific-input-major);display:flex;flex-direction:column;gap:12px;padding-top:8px;position:relative}
.uV2eYG_input{box-sizing:border-box;min-height:36px;padding:4px 8px 0 14px;outline:none}
.uV2eYG_row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:2px 8px 6px}
.uV2eYG_add,.uV2eYG_primary{width:34px;height:34px;border-radius:999px;display:grid;place-items:center}
`

const page_html = (htmlClass, { extra = '', collapsed = false, dark = false } = {}) => `<!doctype html><html class="${htmlClass}"${dark ? ' style="color-scheme:dark"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body class="dsh-tavern-shell-active"${dark ? ' data-ds-dark-theme="true"' : ''}>
  <div class="root">
    <div class="chat"><div style="height:2000px">正文</div></div>
    <div class="wSkVaW_composerSeat" data-composer-seat>
      <div class="wSkVaW_composerStack">
        <div data-slot="conversation.input.dock" style="display:contents">
          <div class="dsh-tavern-dock-actions"${collapsed ? ' data-mobile-collapsed="true"' : ''}>
            <div class="dsh-tavern-dock-actions-primary">
              <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="choices-again">重新生成候选项</button>
              <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="regen">重新生成正文</button>
              <div class="dsh-tavern-script-buttons">
                <div class="ap-popover-anchor dsh-tavern-script-menu">
                  <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="script-buttons" aria-haspopup="menu" aria-expanded="false"><span>脚本按钮</span></button>
                </div>
              </div>
            </div>
            <div class="dsh-tavern-more-actions">
              <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="more" aria-haspopup="menu" aria-expanded="false"><span>更多</span></button>
            </div>
          </div>
          ${extra}
        </div>
        <div class="uV2eYG_card" data-composer-card="true">
          <div class="uV2eYG_input" data-composer-input="true" contenteditable="true" tabindex="0"><p>练习流星爆</p></div>
          <div class="uV2eYG_row"><div class="uV2eYG_tools"><button class="uV2eYG_add" type="button">+</button></div><div class="uV2eYG_trailing"><button class="uV2eYG_primary" type="button">↑</button></div></div>
        </div>
      </div>
    </div>
  </div>
</body></html>`

async function open(browser, { viewport, htmlClass, extra, collapsed, dark, mobile = true, includePaper = true }) {
  const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile })
  const page = await context.newPage()
  const [tavernCss, themeCss, paperCss] = await Promise.all([cssAsset('tavern.css'), cssAsset('theme.css'), paperSkinCss()])
  await page.setContent(page_html(htmlClass, { extra, collapsed, dark }))
  await page.addStyleTag({ content: hostCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  if (includePaper) await page.addStyleTag({ content: paperCss })
  return { context, page }
}

const measure = page => page.evaluate(() => {
  const dock = document.querySelector('.dsh-tavern-dock-actions')
  const buttons = document.querySelector('.dsh-tavern-script-buttons')
  const scriptBtn = buttons.querySelector('button')
  const regenBtn = document.querySelector('[data-fork-action="regen"]')
  const seat = document.querySelector('[data-composer-seat]')
  const card = document.querySelector('[data-composer-card]')
  const style = getComputedStyle(buttons)
  const dockStyle = getComputedStyle(dock)
  const scriptBtnRect = scriptBtn.getBoundingClientRect()
  const regenBtnRect = regenBtn.getBoundingClientRect()
  const seatRect = seat.getBoundingClientRect()
  const cardRect = card.getBoundingClientRect()
  return {
    dockDisplay: dockStyle.display,
    display: style.display,
    minHeight: style.minHeight,
    paddingTop: style.paddingTop,
    backgroundColor: style.backgroundColor,
    backgroundImage: style.backgroundImage,
    buttonsHeight: buttons.getBoundingClientRect().height,
    sameRowTopDelta: Math.abs(scriptBtnRect.top - regenBtnRect.top),
    cardBottom: cardRect.bottom,
    seatBottom: seatRect.bottom,
    viewportHeight: window.innerHeight,
    seatOverflow: seat.scrollHeight - seat.clientHeight,
  }
})

test('手机暗色主题下脚本按钮并入操作栏同排、无实心黑条，对话框不被挤出视口', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, {
    viewport: { width: 390, height: 844 },
    htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play',
    dark: true,
  })
  t.after(() => context.close())
  const m = await measure(page)
  assert.notEqual(m.dockDisplay, 'none')
  assert.notEqual(m.display, 'none')
  assert.equal(m.minHeight, '0px')
  assert.equal(m.paddingTop, '0px')
  assert.equal(m.backgroundColor, 'rgba(0, 0, 0, 0)', '脚本按钮容器背景必须透明，不能出现实心黑条')
  assert.equal(m.backgroundImage, 'none')
  assert.ok(m.sameRowTopDelta <= 2, `脚本按钮应与操作栏按钮同排（top 差值 ${m.sameRowTopDelta}px）`)
  assert.ok(m.buttonsHeight <= 48, `脚本按钮行高 ${m.buttonsHeight}px 应不超过 48px`)
  assert.ok(m.cardBottom <= m.viewportHeight + 1, `对话框底部 ${m.cardBottom} 应在视口 ${m.viewportHeight} 之内`)
  assert.ok(m.cardBottom <= m.seatBottom + 1, '对话框应完整落在输入座位内')
  assert.ok(m.seatOverflow <= 1, `输入座位不应产生纵向溢出（${m.seatOverflow}px）`)
})

test('桌面上脚本按钮并入操作栏同排且容器透明', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, { viewport: { width: 1280, height: 800 }, htmlClass: '', mobile: false, dark: true, includePaper: false })
  t.after(() => context.close())
  const m = await measure(page)
  assert.equal(m.minHeight, '0px')
  assert.equal(m.paddingTop, '0px')
  assert.equal(m.backgroundColor, 'rgba(0, 0, 0, 0)')
  assert.equal(m.backgroundImage, 'none')
  assert.ok(m.sameRowTopDelta <= 2, `桌面端脚本按钮应与同排胶囊对齐（top 差值 ${m.sameRowTopDelta}px）`)
  assert.ok(m.buttonsHeight <= 48, `脚本按钮行高 ${m.buttonsHeight}px 应不超过 48px`)
  assert.ok(m.cardBottom <= m.viewportHeight + 1)
})

test('移动端收起操作栏时脚本按钮一并隐藏', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, {
    viewport: { width: 390, height: 844 },
    htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play',
    collapsed: true,
  })
  t.after(() => context.close())
  const m = await measure(page)
  assert.equal(m.dockDisplay, 'none')
  assert.equal(m.buttonsHeight, 0)
})

test('候选抽屉展开时手机隐藏脚本按钮', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, {
    viewport: { width: 390, height: 844 },
    htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play',
    extra: '<div class="dsh-tavern-question dsh-tavern-candidate-question"><div class="dsh-tavern-question-head"><span>接下来的行动</span></div></div>',
  })
  t.after(() => context.close())
  const m = await measure(page)
  assert.equal(m.display, 'none')
})

test('软键盘弹出的极短视口里聚焦输入框时隐藏脚本按钮', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const { context, page } = await open(browser, { viewport: { width: 390, height: 844 }, htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play dsh-tavern-short-viewport' })
  t.after(() => context.close())
  assert.notEqual((await measure(page)).display, 'none')
  await page.locator('[data-composer-input]').focus()
  assert.equal((await measure(page)).display, 'none')
})

test('TavernScriptButtonMenu 无按钮不渲染，有按钮时浮层菜单挂载到 body 不被横滑操作栏裁剪且可点击触发', async t => {
  const [tavernCss, themeCss, client, reactPrelude] = await Promise.all([
    cssAsset('tavern.css'),
    cssAsset('theme.css'),
    clientSource(),
    buildReactPrelude(),
  ])

  const widgetsStart = client.indexOf('function popoverPlace(')
  const widgetsEnd = client.indexOf('function cellTouchInput(')
  assert.ok(widgetsStart > 0 && widgetsEnd > widgetsStart, '定位 Popover 实现')
  const primitives = await readFile(new URL('../tavern-plugin/src/client/ui/primitives.js', import.meta.url), 'utf8')
  const popoverSlice = sourceFunction(primitives, 'placeFloating') + '\n' + client.slice(widgetsStart, widgetsEnd)

  const menuStart = client.indexOf('const EMPTY_SCRIPT_OWNER_SNAPSHOT=')
  const menuEnd = client.indexOf('function TavernScriptRuntime(')
  assert.ok(menuStart > 0 && menuEnd > menuStart, '定位 TavernScriptButtonMenu 实现')
  const scriptMenuSlice = client.slice(menuStart, menuEnd)

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()

  await page.setContent(`<!doctype html><html class="dsh-tavern-viewport-pinned dsh-tavern-coarse-play" style="color-scheme:dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body class="dsh-tavern-shell-active" data-ds-dark-theme="true">
    <div class="root">
      <div class="chat"></div>
      <div class="wSkVaW_composerSeat" data-composer-seat>
        <div class="wSkVaW_composerStack">
          <div class="dsh-tavern-dock-actions">
            <div class="dsh-tavern-dock-actions-primary">
              <button type="button" class="dsh-tavern-choice-trigger">重新生成候选项</button>
              <button type="button" class="dsh-tavern-choice-trigger">重新生成正文</button>
              <div id="script-mount" style="display:contents"></div>
            </div>
            <div class="dsh-tavern-more-actions"><button type="button" class="dsh-tavern-choice-trigger">更多</button></div>
          </div>
          <div class="uV2eYG_card" data-composer-card="true"><div class="uV2eYG_input" data-composer-input="true"></div></div>
        </div>
      </div>
    </div>
  </body></html>`)
  await page.addStyleTag({ content: hostCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })

  await page.addScriptTag({
    content: `${reactPrelude}
    const React2 = React;
    const h = React.createElement;
    function canPortal() { return typeof ReactDOM !== 'undefined' && typeof ReactDOM.createPortal === 'function' && !!document.body; }
    function TopLayer({ children }) { return ReactDOM.createPortal(h('div', { className: 'ap-ui ap-layer' }, children), document.body); }
    function useOverlay(open, getNodes, onClose) {
      React.useEffect(() => {
        if (!open) return;
        const onKey = e => { if (e.key === 'Escape') onClose('escape'); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [open]);
    }
    function MenuItem({ children, disabled, onClick }) {
      return h('button', { type: 'button', role: 'menuitem', className: 'ap-menu-item', disabled, onClick }, children);
    }
    ${popoverSlice}
    const packUi = { Popover, MenuItem };
    const tavernErrorHub = { report() {} };
    ${scriptMenuSlice}

    const triggered = [];
    let snapshot = { sessionId: 's1', buttons: [], loadState: null };
    const listeners = new Set();
    const owner = {
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      getSnapshot() { return snapshot; },
      async triggerButton(sid, scriptId, name) { triggered.push({ sid, scriptId, name }); }
    };
    window.__setButtons = buttons => { snapshot = { sessionId: 's1', buttons, loadState: null }; listeners.forEach(fn => fn()); };
    window.__getTriggered = () => triggered;
    window.__activateOwner = () => setActiveTavernScriptOwner(owner);
    window.__clearOwner = () => clearActiveTavernScriptOwner(owner);

    ReactDOM.createRoot(document.getElementById('script-mount')).render(
      h(TavernScriptButtonMenu, { sessionId: 's1' })
    );`
  })

  // 1. 无 owner / 无按钮时不渲染
  assert.equal(await page.locator('.dsh-tavern-script-buttons').count(), 0)
  await page.evaluate(() => window.__activateOwner())
  assert.equal(await page.locator('.dsh-tavern-script-buttons').count(), 0)

  // 2. 注入脚本按钮后出现并保持背景透明
  await page.evaluate(() => window.__setButtons([{ scriptId: 'sc1', name: '打开状态面板' }, { scriptId: 'sc1', name: '创意工坊' }]))
  const triggerBtn = page.locator('.dsh-tavern-script-buttons button[data-fork-action="script-buttons"]')
  await triggerBtn.waitFor({ state: 'visible' })
  const wrapperBg = await page.locator('.dsh-tavern-script-buttons').evaluate(el => getComputedStyle(el).backgroundColor)
  assert.equal(wrapperBg, 'rgba(0, 0, 0, 0)')

  // 3. 点击触发器，弹出菜单挂在 body > .ap-ui.ap-layer 中（position: fixed），不被横滑容器裁剪
  await triggerBtn.click()
  const floatingMenu = page.locator('body > .ap-ui.ap-layer .dsh-tavern-script-menu .ap-popover.is-floating')
  await floatingMenu.waitFor({ state: 'visible' })
  const menuGeom = await floatingMenu.evaluate(el => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return { position: s.position, top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, vw: window.innerWidth, vh: window.innerHeight }
  })
  assert.equal(menuGeom.position, 'fixed')
  assert.ok(menuGeom.height > 20, '弹出菜单应正常撑开高度，不被裁剪')
  assert.ok(menuGeom.top >= 0 && menuGeom.bottom <= menuGeom.vh, '弹出菜单应完整落在视口纵向范围内')
  assert.ok(menuGeom.left >= 0 && menuGeom.right <= menuGeom.vw, '弹出菜单应完整落在视口横向范围内')

  // 4. 点击菜单项触发回调并关闭菜单
  await floatingMenu.getByRole('menuitem', { name: '打开状态面板' }).click()
  assert.equal(await floatingMenu.count(), 0)
  const calls = await page.evaluate(() => window.__getTriggered())
  assert.deepEqual(calls, [{ sid: 's1', scriptId: 'sc1', name: '打开状态面板' }])
})
