// 舞台借用 reading, page turns and AUTO on the real mounted stage with a recording voice player: a lease's lines go through the\n// same turn as a story's - a click turns to the next line, cutting the voice of the line left and speaking the next one's\n// (in that order, once each), and AUTO turns lines the same way and stops past the last one.
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
import {stageThemeCss} from './helpers/stage-theme-css.mjs'
import {mountedStageShell} from './helpers/mounted-stage-shell.mjs'

// Actor keys differ from names; every line is spoken by a resolved character with a voice.
const config={enabled:true,voice:{enabled:true},characters:[{alias:'c-81q',name:'小林',color:'#e0609a',voice:'fixture/k',voiceKey:'v-k',voiceLanguage:'zh'}],
  stage:{textLanguage:'zh',face:'off',music:false,theme:'classic'}}
const LINES=[{id:'L1',speaker:'小林',text:'我先说。',emotion:'生气'},{id:'L2',speaker:'小林',text:'今晚谁出局？'},{id:'L3',speaker:'小林',text:'天亮了。'}]

// The host's in-memory stageLeases (plugin-extensions.js): publish / release / get / subscribe / attach.
const fixture=`;(()=>{
  const leases=new Map(),watchers=new Set(),notify=()=>watchers.forEach(fn=>fn());
  window.stageLeasesFixture={publish(id,lease){leases.set(id,Object.freeze(lease));notify()},release(id,owner){if(leases.get(id)?.owner===owner){leases.delete(id);notify()}},
    get:id=>leases.get(id)||null,subscribe:(id,fn)=>{watchers.add(fn);return()=>watchers.delete(fn)},attach:()=>()=>{}};
  window.plays=[];

  window.stageShellOptions=host=>{
    const base=host.options(),player={...base.speech.player,stopPlayback:()=>{window.plays.push({stop:true,text:document.querySelector('.fork-gal-box .fork-gal-text')?.textContent||''})},play:async(resource,request)=>{window.plays.push({automatic:request.automatic,handoff:request.handoff,text:document.querySelector('.fork-gal-box .fork-gal-text')?.textContent||''})}};
    return {speech:{player,available:()=>true,speechInput:segment=>({text:segment.text,mood:segment.mood||null}),character:host.voice.character,language:()=>'zh',open:async()=>null},
      // the performance kinds are read only when the test reveals the stage
      performances:{...base.performances,read:async()=>({kinds:[]})},
      // the lease resolves its speakers through the core's resolver (the offline stub resolves none)
      sourceWidgets:{...base.sourceWidgets,figureResolution:{resolveFigureName:(...args)=>base.speaker.resolve(...args)}}};
  };
})();`

async function openStage(browser){
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[]
  page.on('pageerror',e=>errors.push(e.stack || e.message))
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}):r.abort())
  await page.goto('https://stage.test/')
  await page.addStyleTag({content:await stageThemeCss()+'\nmain{position:fixed;inset:0}.fork-gal-stage{position:absolute;inset:0;background:#556}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}'})
  await page.exposeFunction('hostDirection',()=>({phase:'off',revision:0,generation:0,token:null}))
  await page.exposeFunction('hostProjection',()=>{throw Error('Director is off')})
  await page.exposeFunction('hostLease',()=>{throw Error('No media')})
  await page.addScriptTag({content:await browserReactScript()+';const React=modules.react,ReactDOM={...modules["react-dom"],...modules["react-dom/client"]};window.stageShellConfig='+JSON.stringify(config)+';'+fixture+mountedStageShell()})
  return {page,errors}
}
const shown=(page,text)=>page.waitForFunction(text=>document.querySelector('.fork-gal-box .fork-gal-text')?.textContent.includes(text),text)
const plays=page=>page.evaluate(()=>window.plays)
const publish=(page,lines=LINES)=>page.evaluate(lines=>window.stageLeasesFixture.publish('session',{owner:'werewolf',scene:{actors:[{name:'小林'}],lines},hud:null,props:{}}),lines)

const trace=page=>page.evaluate(()=>window.plays.map(p=>p.stop?'stop':'play:'+p.text.replace(/[「」]/g,'')))

test('the last chunk of a spoken line keeps the subtitle already shown on a narrow stage',{timeout:60000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await page.setViewportSize({width:375,height:812})
  const prefix='今晚谁出局？'.repeat(7)+'天亮了天亮了', text=prefix+'我先说'.repeat(14)+'。'
  const line=(value,pending)=>publish(page,[{...LINES[0],text:value,pending}])
  const card=()=>page.locator('.fork-gal-box .fork-gal-type').textContent().then(s=>s.replace(/[「」]/g,''))
  await line(prefix,true)
  await shown(page,prefix)
  await line(text.slice(0,-4),true)
  await page.waitForFunction(()=>!document.querySelector('.fork-gal-box .fork-gal-type-rest'))
  const before=await card()
  assert.ok(before.startsWith(prefix))
  assert.equal((await plays(page)).some(p=>!p.stop),false)
  await line(text,false)
  await page.waitForFunction(()=>window.plays.some(p=>!p.stop))
  assert.equal(await card(),before)
  await page.locator('.fork-gal-box').click()
  await shown(page,'我先说。')
  assert.equal(before+await card(),text)
  assert.equal((await plays(page)).filter(p=>!p.stop).length,1)
  assert.deepEqual(errors,[])
})
test('a click turns the lease to the next line: the voice of the line left is cut, the next one speaks once',{timeout:60000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await publish(page)
  await shown(page,'我先说')
  await page.waitForFunction(()=>window.plays.some(p=>!p.stop))
  await page.evaluate(()=>{window.plays.length=0})
  // the first click finishes a typing line only; the line is whole here, so this click turns the page
  await page.locator('.fork-gal-box').click()
  await shown(page,'今晚谁出局')
  await page.waitForFunction(()=>window.plays.some(p=>!p.stop))
  const turned=await trace(page)
  assert.equal(turned[0],'stop','the line left is cut first: '+JSON.stringify(turned))
  assert.deepEqual(turned.filter(item=>item!=='stop'),['play:今晚谁出局？'],'only the next line speaks: '+JSON.stringify(turned))
  assert.equal(turned.indexOf('stop'),turned.lastIndexOf('stop'))
  assert.deepEqual(errors,[])
})
for (const action of ['jump', 'release']) test(`a line finished under history is not spoken after a ${action}`, {timeout:60000}, async t => {
  const browser = await chromium.launch({headless:true,args:['--mute-audio']})
  t.after(() => browser.close())
  const {page,errors} = await openStage(browser)
  const [previous, next] = LINES
  await publish(page, [previous, {...next, text:'今晚', pending:true}])
  await shown(page, previous.text)
  await page.waitForFunction(() => window.plays.some(p => p.automatic))
  await page.locator('.fork-gal-box').click()
  await shown(page, '今晚')
  await page.mouse.move(640, 320)
  await page.mouse.wheel(0, -120)
  const list = page.locator('.fork-gal-backlog-list')
  await list.waitFor()
  await publish(page, LINES)
  await list.getByText(next.text).waitFor()
  if (action === 'jump') {
    await list.getByText(previous.text).click()
    await shown(page, previous.text)
  } else {
    await page.evaluate(() => window.stageLeasesFixture.release('session', 'werewolf'))
    await page.waitForFunction(() => !document.querySelector('[data-stage-lease]'))
    await page.keyboard.press('Escape')
  }
  await list.waitFor({state:'detached'})
  await page.waitForTimeout(300)
  assert.deepEqual((await trace(page)).filter(item => item !== 'stop'), ['play:' + previous.text])
  assert.deepEqual(errors, [])
})

test('AUTO turns the lease lines on by itself, one voice at a time, and stops past the last line',{timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await publish(page)
  await shown(page,'我先说')
  await page.waitForFunction(()=>window.plays.some(p=>!p.stop))
  await page.locator('.fork-gal-controls [data-action="auto"]').click()
  await shown(page,'天亮了')
  await page.waitForTimeout(1500)
  const spoken=(await trace(page)).filter(item=>item!=='stop')
  assert.deepEqual(spoken,['play:我先说。','play:今晚谁出局？','play:天亮了。'],'each line speaks once, in order: '+JSON.stringify(await trace(page)))
  assert.equal(await page.locator('.fork-gal-box .fork-gal-text').textContent().then(text=>text.includes('天亮了')),true,'AUTO stays on the last line')
  assert.deepEqual(errors,[])
})
