// The opening panel (views.cjs OpeningEntry with the stage CSS) in Chromium, in a desktop chat column and on a 390 px phone:
// it lays out by its own width, cover beside the text when wide and above it when narrow, never wider than the column
// (long greeting words and unfolded notes included), with one large 进入舞台 / 回到舞台 button.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
const client = name => readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/' + name, import.meta.url), 'utf8')

const COVER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="720"><rect width="480" height="720" fill="#402030"/></svg>')
const GREETING = '欢迎游玩狼人杀！\n\n请点击下方按钮进入舞台的专属游戏页面，选择规则并输入同局NPC的姓名和人设进行游戏。\n\n注意！由于每个NPC使用单独子代理进行扮演，请注意API消耗。https://example.test/a-very-long-unbroken-address-that-must-wrap-inside-the-panel-instead-of-overflowing'
const NOTES = Array.from({length: 12}, (_, i) => '- **特色 ' + i + '**：规则、夜晚结算、投票全部由程序判定，LLM 只负责发言和决策').join('\n')

async function open(browser, viewport, column) {
  const page = await browser.newPage({viewport}), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>html,body{margin:0}#column{box-sizing:border-box;margin:0 auto;padding:16px;width:${column}px;max-width:100%}</style><div id="column"><div id="app"></div></div>`)
  await page.addStyleTag({content: await client('themes.css') + '\n*,*::before,*::after{animation-duration:0s!important;transition:none!important}'})
  await page.addScriptTag({content: await browserReactScript() + `
    const React=modules.react,ReactDOM={...modules['react-dom'],...modules['react-dom/client']};
    ${await client('views.cjs')}
    window.mountPanel=(card)=>new Promise(resolve=>{
      const signal=value=>{const fns=new Set();return {get:()=>value,subscribe:fn=>{fns.add(fn);return ()=>fns.delete(fn)},set(next){value=next;fns.forEach(fn=>fn())}}};
      const navigation={galStageAvailable:signal(true),galActive:signal(''),galMenuRequest:{request(){}},galEscapeLock(){},galEnter(){},galCoverChat(){},galUncover(){},galLeave(){},galLeaveNow(){}};
      const lease={owner:'werewolf'},leases={get:()=>lease,subscribe:()=>()=>{},attach:()=>()=>{}};
      const Markdown=props=>React.createElement('div',{'data-markdown':''},props.text.split('\\n').map((line,i)=>React.createElement('p',{key:i},line)));
      const views=createStageViews({React,ReactDOM,window,document,navigation,GalStage:()=>null,Icon:()=>null,useGalEntryLoader:()=>'ready',Markdown,
        useBubbles:()=>({cardPath:'card',config:{enabled:true,stage:{enabled:true}}}),usePages:()=>({pages:[],fresh:true}),leases});
      const greeting=React.createElement('div',{className:'greeting'},${JSON.stringify(GREETING)}.split('\\n\\n').map((text,i)=>React.createElement('p',{key:i},text)));
      ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(views.OpeningEntry,{sessionId:'s',card},greeting));
      requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,50)));
    });
  `})
  await page.evaluate(card => window.mountPanel(card), {name: '狼人杀', cover: COVER, notes: NOTES})
  await page.waitForFunction(() => document.querySelector('.fork-gal-opening-entry img')?.complete)
  return {page, errors}
}

// Layout facts: rectangles of the panel, its cover, title, greeting and the enter button, and whether anything overflows.
function measure(page) {
  return page.evaluate(() => {
    const rect = node => { if (!node) return null; const r = node.getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height} }
    const panel = document.querySelector('.fork-gal-opening-entry'), column = document.getElementById('column')
    const enter = [...panel.querySelectorAll('button')].find(node => node.textContent.trim() === '回到舞台')
    return {panel: rect(panel), column: rect(column), cover: rect(panel.querySelector('img')), title: rect(panel.querySelector('h2')), greeting: rect(panel.querySelector('.greeting')),
      enter: rect(enter), notes: rect(panel.querySelector('[data-markdown]')),
      pageScrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, panelScrolls: panel.scrollWidth > panel.clientWidth + 1}
  })
}

function assertContained(m, label) {
  assert.equal(m.pageScrolls, false, label + ': the page does not scroll sideways')
  assert.equal(m.panelScrolls, false, label + ': nothing sticks out of the panel')
  assert.ok(m.panel.left >= m.column.left - 0.5 && m.panel.right <= m.column.right + 0.5, label + ': the panel stays in its column')
  for (const name of ['cover', 'title', 'greeting', 'enter']) assert.ok(m[name].left >= m.panel.left - 0.5 && m[name].right <= m.panel.right + 0.5, label + ': ' + name + ' inside the panel')
  assert.ok(m.enter.height >= 44, label + ': the enter button is large (' + m.enter.height + ')')
}

test('desktop chat column: cover beside the text, notes unfold below without overflowing', {timeout: 60000}, async () => {
  const browser = await chromium.launch()
  try {
    const {page, errors} = await open(browser, {width: 1280, height: 900}, 792)
    const m = await measure(page)
    assertContained(m, 'desktop')
    assert.ok(m.cover.right <= m.title.left + 0.5 && m.cover.right <= m.greeting.left + 0.5, 'the cover is to the left of the text')
    assert.ok(m.cover.width >= m.panel.width * 0.25 && m.cover.width <= m.panel.width * 0.45, 'the cover takes about a third of the width')
    assert.ok(m.enter.left >= m.cover.right, 'the button is in the text column')
    await page.getByRole('button', {name: '阅读介绍'}).click()
    const open_ = await measure(page)
    assertContained(open_, 'desktop unfolded')
    assert.ok(open_.notes && open_.notes.top >= open_.cover.bottom - 0.5, 'the notes unfold below the cover and text')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('phone: cover above the text, a full-width button, nothing wider than the screen', {timeout: 60000}, async () => {
  const browser = await chromium.launch()
  try {
    const {page, errors} = await open(browser, {width: 390, height: 844}, 390)
    const m = await measure(page)
    assertContained(m, 'phone')
    assert.ok(m.cover.bottom <= m.greeting.top + 0.5, 'the cover is above the greeting')
    assert.ok(m.cover.width >= m.panel.width * 0.9, 'the cover spans the panel')
    assert.ok(m.enter.width >= (m.panel.width - 48) * 0.9, 'the button spans the text column')
    await page.getByRole('button', {name: '阅读介绍'}).click()
    const open_ = await measure(page)
    assertContained(open_, 'phone unfolded')
    assert.ok(open_.notes && open_.notes.top >= open_.enter.bottom - 0.5, 'the notes unfold below the button')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
