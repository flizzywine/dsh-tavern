// A phone page does not inherit a right panel left expanded on the desktop (sidebar-start.js registerTavernPhonePanel): with
// the host's current faces - the session list names the main session only by its mainView retain (no top-level current) and
// ctx.sidebarRight.mounted is a store of the on-screen session - the panel restored expanded at 375 px collapses by itself, so
// the opening floor's 「回到舞台」 under it takes the press; a panel the player opens with a tap stays open.
import test from 'node:test'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=file=>readFileSync(new URL('../tavern-plugin/src/client/modules/'+file,import.meta.url),'utf8')
const start=read('sidebar-start.js'),compat=read('session-compat.js')
const phone=read('../ui/primitives.js')+'\n'+start.slice(start.indexOf('const TAVERN_PHONE_PANEL_QUERY ='))
const mainSession=compat.slice(compat.indexOf('function mainSessionId('),compat.indexOf('// Native sessions'))
assert.ok(phone.includes('function registerTavernPhonePanel(') && mainSession.includes('function tavernMainSessionId('))

// The host faces as the 0.2.0 runtime has them; the session list and the column's store fill in a moment after load (restore).
const host=`
  const panelEl=document.querySelector('[data-sidebar-right-panel]');
  let expanded=true,onScreen=null,rows={};const listeners=new Set();
  const draw=()=>{if(expanded)panelEl.setAttribute('data-sidebar-right-open','true');else panelEl.removeAttribute('data-sidebar-right-open')};
  const panel={mounted:{getSnapshot:()=>onScreen},isExpanded:()=>onScreen!==null&&expanded,toggleExpanded(){if(onScreen===null)throw new Error('sidebarRight: no session surface is mounted');expanded=!expanded;draw()}};
  window.openPanel=()=>{expanded=true;draw()};window.closePanel=()=>{expanded=false;draw()};
  const list={getSnapshot:()=>({byId:rows}),subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}};
  const ctx={sessions:{list},effect:fn=>fn(),inject:(names,fn)=>fn({get:()=>panel,effect:run=>run()})};
  draw();
  registerTavernPhonePanel(ctx);
  setTimeout(()=>{rows={'s-1':{id:'s-1',retainedBy:{mainView:1}}};onScreen='s-1';window.onScreenReady=true;listeners.forEach(fn=>fn())},300);`
const html=`<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px sans-serif}
  main{position:fixed;inset:0;padding:120px 20px}main button{width:120px;height:40px}
  [data-sidebar-right-panel]{position:fixed;inset:0;background:#111;color:#eee;display:none}[data-sidebar-right-panel][data-sidebar-right-open]{display:block}</style>
  <main><button type="button" id="return" onclick="window.returned=(window.returned||0)+1">回到舞台</button></main>
  <div data-sidebar-right-panel="fullscreen"><button type="button" data-sidebar-right-toggle>收起</button></div>`

for(const [width,height] of [[375,812],[390,844]]){
  test(`${width}px: the inherited right panel collapses and 「回到舞台」 takes the press; a tapped-open panel stays`,{timeout:60000},async t=>{
    const browser=await chromium.launch({headless:true});t.after(()=>browser.close())
    const page=await browser.newPage({viewport:{width,height}}),errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.setContent(html)
    await page.addScriptTag({content:mainSession+'\n'+phone+'\n'+host})
    await page.waitForFunction(()=>!document.querySelector('[data-sidebar-right-open]'),null,{timeout:3000})
    const hit=await page.evaluate(()=>{const r=document.getElementById('return').getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.id})
    assert.equal(hit,'return','the opening floor button is on top')
    await page.click('#return')
    assert.equal(await page.evaluate(()=>window.returned),1)
    // the player opens it with a tap inside the guard window: it stays open
    await page.mouse.click(5,5)
    await page.evaluate(()=>window.openPanel())
    await page.waitForTimeout(600)
    assert.ok(await page.$('[data-sidebar-right-open]'),'a panel opened by the player stays open')
    assert.deepEqual(errors,[])
  })
}

// The window goes from desktop width straight to a phone's without a reload (sidebar-start.js onNarrowChange).
test('a desktop window narrowed to 375px without a reload folds the open panel, and widening it reopens the panel',{timeout:60000},async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1920,height:1080}}),errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.setContent(html)
  await page.addScriptTag({content:mainSession+'\n'+phone+'\n'+host})
  // the wide layout keeps the panel the player left open
  await page.waitForFunction(()=>window.onScreenReady===true,null,{timeout:3000})
  await page.waitForTimeout(300)
  assert.ok(await page.$('[data-sidebar-right-open]'),'the wide window keeps the open panel')
  await page.setViewportSize({width:375,height:812})
  await page.waitForFunction(()=>!document.querySelector('[data-sidebar-right-open]'),null,{timeout:3000})
  const hit=await page.evaluate(()=>{const r=document.getElementById('return').getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.id})
  assert.equal(hit,'return','「回到舞台」 is on top after narrowing')
  await page.click('#return')
  assert.equal(await page.evaluate(()=>window.returned),1)
  await page.setViewportSize({width:1920,height:1080})
  await page.waitForFunction(()=>Boolean(document.querySelector('[data-sidebar-right-open]')),null,{timeout:3000})
  // a panel the player opens and closes on the narrow layout stays as the player left it after widening
  await page.setViewportSize({width:375,height:812})
  await page.waitForFunction(()=>!document.querySelector('[data-sidebar-right-open]'),null,{timeout:3000})
  await page.mouse.click(5,5)
  await page.evaluate(()=>window.openPanel())
  await page.waitForTimeout(100)
  await page.mouse.click(5,5)
  await page.evaluate(()=>window.closePanel())
  await page.setViewportSize({width:1920,height:1080})
  await page.waitForTimeout(300)
  assert.equal(await page.$('[data-sidebar-right-open]'),null,'the panel the player closed stays closed')
  assert.deepEqual(errors,[])
})
test('抽屉跟手区线性，边界阻力渐增，松手快慢决定阻尼曲线且无过冲', () => {
  const { tavernDrawerGrab: grab, tavernDrawerTravel: travel, tavernDrawerRelease: release } = vm.runInNewContext(
    start.slice(start.indexOf('function tavernDrawerTravel'), start.indexOf('function installTavernPhonePanelSwipe')) +
    ';({tavernDrawerGrab, tavernDrawerTravel, tavernDrawerRelease})')
  for (const width of [360, 430, 768]) {
    for (const ratio of [0.2, 0.8, 0.95, 0.99]) {
      const offset = width * ratio, origin = grab(offset, width)
      assert.ok(Math.abs(travel(origin, width) - offset) < 0.001)
      assert.ok(travel(origin + 10, width) > offset && travel(origin - 10, width) < offset)
    }
    assert.equal(travel(-10, width), 0)
    assert.equal(travel(0.75 * width, width), 0.75 * width)
    assert.ok(travel(width, width) < width)
    assert.ok(travel(width, width) > 0.90 * width)
    assert.ok(travel(width + 10, width) - travel(width, width) < travel(width * 0.8 + 10, width) - width * 0.8)
  }
  const slow = release(240, 0, true), fast = release(240, 1.8, true)
  assert.ok(fast.duration < slow.duration && release(40, 0, true).duration < slow.duration)
  assert.match(release(200, 1, false).easing, /^cubic-bezier/)
  const samples = curve => curve.easing.slice(7, -1).split(',').map(Number)
  assert.ok(samples(fast)[1] > samples(slow)[1])
  for (const curve of [slow, fast, release(8, 3, true)]) {
    const x = samples(curve)
    assert.equal(x[0], 0)
    assert.equal(x.at(-1), 1)
    assert.ok(x.every((v, i) => i === 0 || v >= x[i - 1]))
    assert.ok(x.at(-1) - x.at(-2) < 0.001)
  }
})

test('右栏纵向滚动不测量祖先，横滑按帧跟手，取消或关闭时从当前位置过渡', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await page.setContent(`<body class="dsh-tavern-shell-active"><div data-sidebar-right-panel="fullscreen" data-sidebar-right-open>
    <div data-dockkit-host="dock"><div id="list" style="height:300px;overflow:auto"><div style="height:2000px">内容</div></div></div>
    </div><style>[data-sidebar-right-panel]:not([data-sidebar-right-open]) [data-dockkit-host]{transform:translateX(390px);visibility:hidden}</style>`)
  await page.addStyleTag({ content: read('../../../lib/client-assets/host-overrides.css') })
  await page.addScriptTag({ content: phone })
  const metrics = await page.evaluate(async () => {
    const panel = document.querySelector('[data-sidebar-right-panel]')
    const layer = document.querySelector('[data-dockkit-host]')
    const list = document.getElementById('list')
    const stop = installTavernPhonePanelSwipe({ doc: document, view: window, narrow: { matches: true },
      isOpen: () => panel.hasAttribute('data-sidebar-right-open'), collapse: () => panel.removeAttribute('data-sidebar-right-open') })
    const fire = (type, x, y) => list.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true,
    }))
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    let reads = 0
    Object.defineProperty(list, 'scrollLeft', { get() { reads++; return 0 } })
    list.scrollTop = 280
    fire('pointerdown', 20, 150)
    fire('pointermove', 22, 60)
    fire('pointerup', 22, 60)
    const verticalReads = reads
    fire('pointerdown', 20, 150)
    fire('pointermove', 53, 150)
    fire('pointermove', 104, 150)
    const before = layer.style.transform
    await frame()
    const drag = getComputedStyle(layer).transform
    fire('pointercancel', 104, 150)
    const cancelled = getComputedStyle(layer).transitionDuration
    const easing = getComputedStyle(layer).transitionTimingFunction
    await Promise.all(layer.getAnimations().map(a => a.finished))
    fire('pointerdown', 20, 150)
    fire('pointermove', 140, 150)
    await frame()
    fire('pointermove', 100, 150)
    fire('pointerup', 100, 150)
    const reversed = panel.hasAttribute('data-sidebar-right-open')
    await Promise.all(layer.getAnimations().map(a => a.finished))

    // Catch the drawer while its return transition is still in the resistant zone.
    fire('pointerdown', 0, 150)
    fire('pointermove', 388, 150)
    await frame()
    const offset = () => new DOMMatrixReadOnly(getComputedStyle(layer).transform).m41
    const edge = offset()
    fire('pointercancel', 388, 150)
    const returning = layer.getAnimations().find(a => a.transitionProperty === 'transform')
    returning.pause()
    returning.currentTime = 0
    fire('pointerdown', 370, 150)
    fire('pointermove', 380, 150)
    const caught = offset()
    await frame()
    const continued = offset()
    fire('pointercancel', 380, 150)
    await Promise.all(layer.getAnimations().map(a => a.finished))

    fire('pointerdown', 20, 150)
    fire('pointermove', 140, 150)
    await frame()
    const start = layer.getBoundingClientRect().left
    fire('pointerup', 140, 150)
    const release = layer.getBoundingClientRect().left
    const timing = getComputedStyle(layer)
    const exit = [timing.transitionDuration, timing.transitionDelay, timing.transitionTimingFunction]
    await Promise.all(layer.getAnimations().map(a => a.finished))
    const hidden = getComputedStyle(layer).visibility
    document.documentElement.dataset.dshMotion = 'reduced'
    panel.setAttribute('data-sidebar-right-open', '')
    const reduced = getComputedStyle(layer).transitionDuration
    stop()
    return { edge, caught, continued, verticalReads, before, drag, cancelled, easing, exit, reversed, start, release, hidden, reduced, scroll: list.scrollTop }
  })
  assert.ok(metrics.edge > 350 && Math.abs(metrics.caught - metrics.edge) < 0.1)
  assert.ok(metrics.continued > metrics.caught && metrics.continued < metrics.caught + 10)
  assert.equal(metrics.reversed, true)
  assert.equal(metrics.verticalReads, 0)
  assert.equal(metrics.before, '')
  assert.match(metrics.drag, /, 84, 0\)$/)
  assert.equal(parseFloat(metrics.cancelled), 0.237)
  assert.match(metrics.easing, /^linear\(/)
  assert.match(metrics.exit[2], /^linear\(/)
  assert.equal(parseFloat(metrics.exit[0]), parseFloat(metrics.exit[1].split(',')[1]), '完全滑出后再隐藏')
  assert.ok(parseFloat(metrics.exit[0]) > 0.2)
  assert.ok(Math.abs(metrics.release - metrics.start) < 2)
  assert.equal(metrics.hidden, 'hidden')
  assert.equal(metrics.reduced, '0s')
  assert.equal(metrics.scroll, 280)
})

test('浏览器触摸输入独立滚动两侧栏、编辑与横滚标签，左右滑回不误选会话', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
    <body class="dsh-tavern-shell-active"><div data-sidebar-right-panel="fullscreen" data-sidebar-right-open>
    <div data-dockkit-host="dock"><input style="width:320px;height:50px" value="编辑">
    <div id="list" class="fork-tab-scroll" style="height:450px"><div style="min-height:2000px">内容</div></div>
    <div data-dockkit-strip-tabs style="height:60px;width:300px;overflow:auto"><div style="width:900px;height:50px">标签</div></div></div></div>`)
  for (const css of ['tavern', 'theme', 'host-overrides']) await page.addStyleTag({ content: read('../../../lib/client-assets/' + css + '.css') })
  await page.addScriptTag({ content: phone })
  await page.evaluate(() => {
    const panel = document.querySelector('[data-sidebar-right-panel]')
    installTavernPhonePanelSwipe({ doc: document, view: window, narrow: { matches: true },
      isOpen: () => panel.hasAttribute('data-sidebar-right-open'), collapse: () => panel.removeAttribute('data-sidebar-right-open') })
  })
  const client = await page.context().newCDPSession(page)
  async function swipe(x, y, dx, dy) {
    for (let i = 0; i <= 10; i++) {
      await client.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: x + dx * i / 10, y: y + dy * i / 10 }] })
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const opened = page.locator('[data-sidebar-right-open]')
  await swipe(60, 360, 0, -180)
  assert.ok(await page.locator('#list').evaluate(el => el.scrollTop > 0))
  await swipe(60, 30, 180, 0)
  assert.equal(await opened.count(), 1)
  const tabs = page.locator('[data-dockkit-strip-tabs]')
  const box = await tabs.boundingBox()
  await swipe(240, box.y + 20, -160, 0)
  assert.ok(await tabs.evaluate(el => el.scrollLeft > 0))
  await swipe(60, box.y + 20, 160, 0)
  assert.equal(await opened.count(), 1)
  await swipe(60, 240, 180, 0)
  assert.equal(await opened.count(), 0)

  await page.evaluate(() => {
    document.body.innerHTML = `<div data-slot="root"><div class="host_frame" data-sidebar-drawer>
      <div class="host_sidebarCol"><div role="dialog" data-shortcut-modal="sidebar"><div class="dsh-tavern-sidebar">
        <div class="dt-directory" style="height:620px;overflow:auto"><div class="dt-directory-scroll" style="height:500px;overflow:auto">
          <button style="width:100%;height:1800px">会话</button>
        </div>
      </div></div></div></div></div></div>`
    const frame = document.querySelector('[data-sidebar-drawer]')
    window.picks = 0
    frame.querySelector('button').onclick = () => window.picks++
    installTavernPhonePanelSwipe({ doc: document, view: window, narrow: { matches: true },
      isOpen: () => false, closeLeft: () => frame.setAttribute('data-sidebar-collapsed', '') })
  })
  const left = page.locator('.dt-directory-scroll')
  await swipe(220, 360, 0, -180)
  assert.ok(await left.evaluate(el => el.scrollTop > 0))
  await swipe(250, 250, 70, 0)
  assert.equal(await page.locator('[data-sidebar-collapsed]').count(), 0)
  await swipe(290, 240, -190, 0)
  assert.equal(await page.locator('[data-sidebar-collapsed]').count(), 1)
  assert.equal(await page.evaluate(() => window.picks), 0)
  await page.evaluate(() => document.querySelector('[data-sidebar-drawer]').removeAttribute('data-sidebar-collapsed'))
  await left.waitFor()
  await page.waitForFunction(() => document.querySelector(".host_sidebarCol").getBoundingClientRect().x >= -1)
  await swipe(280, 560, -180, 0)
  assert.equal(await page.locator('[data-sidebar-collapsed]').count(), 1, '空白区也能滑回')
  await page.evaluate(() => document.querySelector('[data-sidebar-drawer]').removeAttribute('data-sidebar-collapsed'))
  await left.waitFor()
  await page.waitForFunction(() => document.querySelector(".host_sidebarCol").getBoundingClientRect().x >= -1)
  await page.touchscreen.tap(180, 240)
  assert.equal(await page.evaluate(() => window.picks), 1)
})

test('任务树有横向内容时保留原生横滚，收回到一屏时允许滑回', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  await page.setContent(`<body class="dsh-tavern-shell-active">
    <div data-sidebar-right-panel="fullscreen" data-sidebar-right-open>
      <div role="tree" style="overflow:auto;width:300px"><div data-tasks-row>主任务</div></div>
    </div>`)
  await page.addStyleTag({ content: read('../../../lib/client-assets/tavern.css') })
  await page.addScriptTag({ content: phone })
  await page.evaluate(() => {
    installTavernPhoneTabStrip({ doc: document, view: window, narrow: { matches: true } })
  })
  const tree = page.getByRole('tree')
  assert.match(await tree.evaluate(el => getComputedStyle(el).touchAction), /pan-y/)
  await tree.evaluate(el => el.insertAdjacentHTML('beforeend', '<div data-tasks-row style="width:650px">长任务</div>'))
  await page.waitForFunction(() => !document.querySelector('[role=tree]').hasAttribute('data-dsh-swipe-tree'))
  await tree.evaluate(el => el.lastElementChild.remove())
  await page.waitForFunction(() => document.querySelector('[role=tree]').hasAttribute('data-dsh-swipe-tree'))
})
