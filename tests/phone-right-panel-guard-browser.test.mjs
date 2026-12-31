// A phone page does not inherit a right panel left expanded on the desktop (sidebar-start.js registerTavernPhonePanel): with
// the host's current faces - the session list names the main session only by its mainView retain (no top-level current) and
// ctx.sidebarRight.mounted is a store of the on-screen session - the panel restored expanded at 375 px collapses by itself, so
// the opening floor's 「回到舞台」 under it takes the press; a panel the player opens with a tap stays open.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=file=>readFileSync(new URL('../tavern-plugin/src/client/modules/'+file,import.meta.url),'utf8')
const start=read('sidebar-start.js'),compat=read('session-compat.js')
const primitives=read('../ui/primitives.js')
const phone=primitives.slice(0, primitives.indexOf('function placeFloating(')) + start.slice(start.indexOf('const TAVERN_PHONE_PANEL_QUERY ='))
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
test('APK 只预备当前会话的空面板，预备不写返回记录也不重置搜索', async t => {
  const browser = await chromium.launch({headless:true})
  t.after(() => browser.close())
  const page = await browser.newPage({viewport:{width:390,height:844}})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent(html)
  await page.addScriptTag({content: mainSession + '\n' + phone + '\n' + host})
  await page.waitForFunction(() => window.onScreenReady && !document.querySelector('[data-sidebar-right-open]'))
  await page.evaluate(() => {
    window.ReactDOM = {flushSync: run => run()}
    window.__dshNativeRight = () => true
    panelEl.dataset.sidebarRightSession = 's-1'
    panelEl.innerHTML = '<div data-dockkit-empty></div>'
    window.changes = []
    panel.actionsFor = id => ({
      setExpanded(session, value) {
        changes.push([id, session, value, panelEl.dataset.dshNativeRight])
        if (value) {
          panelEl.innerHTML = '<div data-dockkit-pane><div data-dockkit-pane-body><input value="保留搜索"></div></div>'
          window.openPanel()
        } else window.closePanel()
      },
    })
    window.beforeWarm = history.length
    window.dispatchEvent(new Event('dsh-native-right-ready'))
  })
  await page.waitForFunction(() => window.changes.length === 2)
  await page.evaluate(() => window.dispatchEvent(new Event('dsh-native-right-ready')))
  await page.waitForTimeout(550)
  assert.deepEqual(await page.evaluate(() => changes), [['s-1','s-1',true,'warm'],['s-1','s-1',false,'warm']])
  assert.equal(await page.evaluate(() => history.length === beforeWarm), true)
  assert.equal(await page.locator('[data-sidebar-right-open],[data-dsh-native-right]').count(), 0)
  assert.equal(await page.locator('[data-dockkit-pane-body] input').inputValue(), '保留搜索')
  assert.deepEqual(errors, [])
})
