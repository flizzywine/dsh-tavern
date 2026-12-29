import { installWorkbenchUi } from './fixtures/workbench-ui.mjs'
// A floating menu (z-index 10010) left open when a confirmation opens from it (a paid ▶ in a voice pick) must not cover the
// confirmation: its buttons stay the top element at their centre. Layers are separate `.ap-layer` portals in <body>.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'
import {chromium} from 'playwright'

async function loadReactBundle() {
  const require = createRequire(import.meta.url)
  let bundle = 'const modules = {};'
  for (const [name, file] of [
    ['react', 'react.production.js'],
    ['scheduler', 'scheduler.production.js'],
    ['react-dom', 'react-dom.production.js'],
    ['react-dom/client', 'react-dom-client.production.js']
  ]) {
    bundle += `modules[${JSON.stringify(name)}]=(()=>{const module={exports:{}};const exports=module.exports;const require=n=>modules[n];${await readFile(join(dirname(require.resolve(name)), 'cjs', file), 'utf8')};return module.exports;})();`
  }
  return bundle
}

test('a menu left open under a confirmation does not cover its buttons',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1280,height:800}})
  await page.setContent('<!doctype html><body style="margin:0"></body>')
  await page.addStyleTag({content:await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css',import.meta.url),'utf8')})
  await page.evaluate(()=>{
    document.body.insertAdjacentHTML('beforeend','<div class="ap-ui ap-layer"><div class="ap-popover-anchor is-floating"><div class="ap-popover is-floating" style="left:400px;top:300px;width:340px;height:320px">menu</div></div></div>'
      +'<div class="ap-ui ap-layer"><div class="ap-modal-scrim"><div class="ap-modal ap-confirm" role="dialog" aria-label="确认"><button id="ok">确认</button><button id="no">取消</button></div></div></div>')
  })
  const covered=await page.evaluate(()=>['ok','no'].map(id=>{const b=document.getElementById(id),r=b.getBoundingClientRect();return !b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
  assert.deepEqual(covered,[false,false])
})

test('Windows Desktop overlays clear the 40px titlebar via --fork-safe-top while plain browsers start at 0', async t => {
  const browser = await chromium.launch({headless: true}); t.after(() => browser.close())
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

  const cases = [
    { name: 'ap-modal (narrow full-bleed cat-sheet)', html: '<div class="ap-ui ap-layer"><div class="ap-modal-scrim"><section class="ap-modal ap-cat-sheet" role="dialog"><header class="ap-cat-head"><h2>素材包</h2><button class="close">✕</button></header><div class="ap-modal-body">body</div></section></div></div>', selector: '.ap-modal' },
    { name: 'ap-vx-add-modal (narrow full-bleed)', html: '<div class="ap-ui ap-layer"><div class="ap-modal-scrim"><section class="ap-modal ap-vx-add-modal" role="dialog"><header><h2>音色</h2><button class="close">✕</button></header><div class="ap-modal-body">body</div></section></div></div>', selector: '.ap-modal' },
    { name: 'frame-sheet (narrow full-bleed)', html: '<div class="ap-ui ap-layer"><div class="ap-modal-scrim dsh-tavern-frame-sheet-scrim" popover="manual"><section class="ap-modal dsh-tavern-frame-sheet is-wide" role="dialog"><header><h2>状态</h2><button class="close">关闭</button></header><div class="dsh-tavern-frame-sheet-body"></div></section></div></div>', selector: '.dsh-tavern-frame-sheet', popover: '.dsh-tavern-frame-sheet-scrim' },
    { name: 'LargeModal (.fork-modal)', html: '<div class="fork-modal-backdrop"><div class="fork-modal" role="dialog"><header class="fork-modal-head"><strong>设置</strong><button class="fork-modal-close">✕</button></header><div class="fork-modal-main"></div></div></div>', selector: '.fork-modal' },
    { name: 'card picker (.dsh-tavern-card-picker)', html: '<div class="dsh-tavern-picker-overlay"><div class="dsh-tavern-card-picker" role="dialog"><div class="dsh-tavern-card-picker-head">选卡</div></div></div>', selector: '.dsh-tavern-card-picker' },
    { name: 'mobile import (.dsh-tavern-mobile-import-panel)', html: '<div class="dsh-tavern-mobile-import"><div class="dsh-tavern-mobile-import-panel" role="dialog"><div class="dsh-tavern-mobile-import-title">导入</div></div></div>', selector: '.dsh-tavern-mobile-import-panel' },
    { name: 'header settings (.dsh-tavern-header-dialog)', html: '<div class="dsh-tavern-header-dialog-backdrop"><div class="dsh-tavern-header-dialog" role="dialog"><div class="dsh-tavern-header-dialog-head">顶栏设置</div></div></div>', selector: '.dsh-tavern-header-dialog' },
    { name: 'plugin overlay (.dsh-tavern-plugin-overlay)', html: '<div class="dsh-tavern-plugin-overlay" role="dialog">plugin</div>', selector: '.dsh-tavern-plugin-overlay' },
  ]

  for (const viewport of [{width: 1280, height: 800}, {width: 460, height: 720}]) {
    const page = await browser.newPage({viewport})
    await page.setContent('<!doctype html><html data-windows-titlebar data-dsh-motion="reduced"><body style="margin:0"></body></html>')
    await page.addStyleTag({content: tavernCss})
    await page.addStyleTag({content: themeCss})
    for (const item of cases) {
      const rect = await page.evaluate(({html, selector, popover}) => {
        document.body.innerHTML = html
        if (popover) document.querySelector(popover)?.showPopover?.()
        const el = document.querySelector(selector)
        const r = el.getBoundingClientRect()
        return {top: Math.round(r.top), bottom: Math.round(r.bottom), innerHeight: window.innerHeight}
      }, item)
      assert.ok(rect.top >= 40, `${item.name} at ${viewport.width}x${viewport.height}: top ${rect.top} should be >= 40`)
      assert.ok(rect.bottom <= rect.innerHeight + 1, `${item.name} at ${viewport.width}x${viewport.height}: bottom ${rect.bottom} should not exceed viewport ${rect.innerHeight}`)
    }
    await page.addScriptTag({content: await loadReactBundle()})
    await installWorkbenchUi(page)
    await page.evaluate(() => {
      document.body.replaceChildren()
      modules['react-dom/client'].createRoot(document.body.appendChild(document.createElement('div')))
        .render(modules.react.createElement(tavernModernUi.UI.Dialog, {
          open: true, size: 'md', title: '变量变化', onClose() {}
        }, '结算'))
    })
    const receipt = page.getByRole('dialog', { name: '变量变化' })
    await receipt.waitFor({ timeout: 3000 })
    const box = await receipt.boundingBox()
    assert.ok(box.y >= 40 && box.y + box.height <= viewport.height + 1)
    await page.close()
  }

  // Plain browser (no data-windows-titlebar): --fork-safe-top is 0px so full-bleed narrow sheets start at top 0.
  const plain = await browser.newPage({viewport: {width: 460, height: 720}})
  await plain.setContent('<!doctype html><html data-dsh-motion="reduced"><body style="margin:0"></body></html>')
  await plain.addStyleTag({content: tavernCss})
  await plain.addStyleTag({content: themeCss})
  const plainTop = await plain.evaluate(() => {
    document.body.innerHTML = '<div class="ap-ui ap-layer"><div class="ap-modal-scrim"><section class="ap-modal ap-cat-sheet" role="dialog">body</section></div></div>'
    return Math.round(document.querySelector('.ap-modal').getBoundingClientRect().top)
  })
  assert.equal(plainTop, 0)
  await plain.close()
})

test('Windows Desktop keeps dialogs out of fullscreen while ImageViewer still enters and exits fullscreen', async t => {
  const browser = await chromium.launch({headless: true}); t.after(() => browser.close())
  const bundle = await loadReactBundle()
  const inlineField = await readFile(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')
  const modalSrc = await readFile(new URL('../tavern-plugin/src/client/modal.js', import.meta.url), 'utf8')
  const viewerSrc = await readFile(new URL('../tavern-plugin/src/client/image-viewer.js', import.meta.url), 'utf8')
  const assetPackSrc = await readFile(new URL('../tavern-plugin/src/client/asset-pack-ui.js', import.meta.url), 'utf8')
  const modalFnSrc = assetPackSrc.slice(assetPackSrc.indexOf('  function Modal('), assetPackSrc.indexOf('  function ConflictDialog('))
  const page = await browser.newPage({viewport: {width: 1024, height: 768}})
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.setContent('<!doctype html><html data-windows-titlebar><body style="margin:0"><div id="app"></div></body></html>')
  await page.addScriptTag({ content: bundle })
  await installWorkbenchUi(page)
  await page.addScriptTag({content: `
    const React = modules.react, ReactDOM = modules['react-dom'];
    const h = React.createElement;
    const createRoot = modules['react-dom/client'].createRoot;
    let fsEl = null;
    window.fsLog = [];
    window.setMockFullscreen = el => { fsEl = el; };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
    document.documentElement.requestFullscreen = async () => {
      fsEl = document.documentElement;
      window.fsLog.push('enter');
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    document.exitFullscreen = async () => {
      fsEl = null;
      window.fsLog.push('exit');
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    const Icon = () => null, HelpTip = () => null, Spinner = () => null;
    const TopLayer = ({ children }) => children;
    const Button = p => h('button', p, p.children);
    const useFold = () => [true, {}, null];
    const dshReducedMotion = () => true;
    ${inlineField}
    ${modalSrc}
    ${viewerSrc}
    ${modalFnSrc}
    const root = createRoot(document.getElementById('app'));
    window.renderLargeModal = open => root.render(React.createElement(LargeModal, { open, title: '设置', onClose: () => {} }, 'body'));
    window.renderGenericModal = open => root.render(open ? React.createElement(Modal, { title: '通用弹窗', onClose: () => {} }, 'body') : null);
    window.viewerClosed = 0;
    window.renderImageViewer = open => root.render(open ? React.createElement(ImageViewer, { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', alt: '图', onClose: () => { window.viewerClosed += 1; } }) : null);
  `})

  // 1. LargeModal and generic Modal do NOT enter fullscreen under data-windows-titlebar.
  await page.evaluate(() => window.renderLargeModal(true))
  await page.getByRole('dialog', { name: '设置' }).waitFor()
  await page.evaluate(() => window.renderLargeModal(false))
  await page.evaluate(() => window.renderGenericModal(true))
  await page.getByRole('dialog', { name: '通用弹窗' }).waitFor()
  await page.evaluate(() => window.renderGenericModal(false))
  assert.deepEqual(await page.evaluate(() => window.fsLog), [])

  // 2. ImageViewer enters fullscreen on open and exits on unmount.
  await page.evaluate(() => window.renderImageViewer(true))
  await page.waitForFunction(() => window.fsLog.length === 1)
  assert.deepEqual(await page.evaluate(() => window.fsLog), ['enter'])
  await page.evaluate(() => window.renderImageViewer(false))
  await page.waitForFunction(() => window.fsLog.length === 2)
  assert.deepEqual(await page.evaluate(() => window.fsLog), ['enter', 'exit'])

  // 3. Leaving fullscreen externally (Esc) closes ImageViewer via onLost.
  await page.evaluate(() => { window.fsLog = []; window.viewerClosed = 0; window.renderImageViewer(true); })
  await page.waitForFunction(() => window.fsLog.length === 1)
  await page.evaluate(() => { window.setMockFullscreen(null); document.dispatchEvent(new Event('fullscreenchange')); })
  assert.equal(await page.evaluate(() => window.viewerClosed), 1)
  await page.evaluate(() => window.renderImageViewer(false))

  // 4. Nested fullscreen (e.g. stage already in fullscreen): ImageViewer does not re-enter or exit it.
  await page.evaluate(() => { window.fsLog = []; window.setMockFullscreen(document.body); window.renderImageViewer(true); })
  await page.waitForTimeout(50)
  await page.evaluate(() => window.renderImageViewer(false))
  assert.deepEqual(await page.evaluate(() => window.fsLog), [])
  assert.deepEqual(errors, [])
})
