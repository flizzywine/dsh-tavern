// A plugin's own 设置 page (tavernUi.registerStageSettings, plugin-extensions.js; config-screen.cjs) on the real mounted stage:
// a tab after the stage's own, titled by the plugin; the page draws with the stage's shared rows (Items) and gets the game
// on the stage. No tab without one, and it goes when the page does. A page that throws costs only its own page.
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
import {stageThemeCss} from './helpers/stage-theme-css.mjs'
import {mountedStageShell} from './helpers/mounted-stage-shell.mjs'

const config={enabled:true,voice:{enabled:false},characters:[{alias:'c-81q',name:'小林',color:'#e0609a'}],
  stage:{textLanguage:'zh',face:'off',music:false,theme:'classic'}}

const fixture=`;(()=>{
  // the plugins' 设置 pages as the core hands them (plugin-extensions.js registerStageSettings: the list for a game, one page in
  // the plugin's boundary), over a page list the test changes
  const watchers=new Set(),notify=()=>watchers.forEach(fn=>fn());let pages=[];
  window.pluginPagesFixture={set(next){pages=next;notify()}};
  class Boundary extends React.Component{constructor(p){super(p);this.state={failed:false}}static getDerivedStateFromError(){return{failed:true}}render(){return this.state.failed?this.props.fallback:this.props.children}}
  const usePluginPages=()=>React.useSyncExternalStore(fn=>{watchers.add(fn);return()=>watchers.delete(fn)},()=>pages);
  const PluginPage=({sessionId,pageKey,compact,Items,fallback})=>{const page=usePluginPages().find(p=>p.key===pageKey);
    return page?React.createElement(Boundary,{fallback},React.createElement(page.render,{gameId:sessionId,compact,Items})):null};
  window.stageShellOptions=host=>{
    const base=host.options();
    // the shared InlineField menu (inline-field.js, its own tests) as a stand-in that shows what the row hands it
    const h=React.createElement;
    const InlineField=p=>{
      const [open,setOpen]=React.useState(false),current=p.options.find(o=>o.value===p.value);
      return h('span',null,h('button',{type:'button',className:'fork-inline-trigger',onClick:()=>setOpen(!open)},current?current.label:'—'),
        open?h('div',{className:'fork-inline-pop',role:'menu'},p.options.flatMap((o,i)=>[o.group&&(i===0||p.options[i-1].group!==o.group)?h('div',{key:'g'+i,className:'fork-inline-group'},o.group):null,
          h('button',{key:o.value,type:'button',role:'menuitemradio','aria-checked':o.value===p.value,onClick:()=>{setOpen(false);p.onCommit(o.value)}},o.label)])):null);
    };
    return {performances:{...base.performances,read:async()=>({kinds:[]})},configFields:{...base.configFields,InlineField},configScreen:{...base.configScreen,usePluginPages,PluginPage}};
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
  await page.addScriptTag({content:await browserReactScript()+';const React=modules.react,ReactDOM={...modules["react-dom"],...modules["react-dom/client"]};window.stageShellConfig='+JSON.stringify(config)+';'+fixture+mountedStageShell({})})
  return {page,errors}
}
// the plugin: its model kept by itself (window.pluginModel), changed through its own call; the page reads the game it is given
const register=(page,{broken=false}={})=>page.evaluate(broken=>{
  window.pluginModel ||= 'a'
  window.pluginGames=[]
  const Page=props=>{
    if(broken)throw Error('plugin page broke')
    window.pluginGames.push(props.gameId)
    const [model,setModel]=React.useState(window.pluginModel)
    return React.createElement(props.Items,{sections:[{id:'ai',title:'AI 玩家',items:[{key:'model',type:'select',label:'AI 玩家模型',value:model,
      choices:[{value:'a',label:'模型甲',group:'服务商一'},{value:'b',label:'模型乙',group:'服务商二'}],onChange:next=>{window.pluginModel=next;setModel(next)}}]}]})
  }
  window.pluginPagesFixture.set([{key:'dsh-card-werewolf:game',title:'狼人杀',render:Page}])
},broken)
const openConfig=async page=>{
  await page.locator('.fork-gal-stage').focus()
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem',{name:'设置',exact:true}).click()
  await page.waitForSelector('.fork-gal-config [role="tab"]')
}
const tabs=page=>page.evaluate(()=>[...document.querySelectorAll('.fork-gal-config [role="tab"]')].map(tab=>tab.textContent))
const closeConfig=page=>page.evaluate(()=>document.querySelector('.fork-gal-config-close').click()).then(()=>page.waitForSelector('.fork-gal-config',{state:'detached'}))
const CARD='.fork-gal-config-page[data-tab="plugin:dsh-card-werewolf:game"]'

test('a plugin registered page (registerStageSettings) is a tab of 设置, drawn with the stage rows; none without one',{timeout:90000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await page.waitForSelector('.fork-gal-stage')

  // no plugin page for this game: the stage's own tabs only
  await openConfig(page)
  assert.deepEqual(await tabs(page),['声音','文字','画面'])
  await closeConfig(page)

  // the plugin's page: after the stage's tabs, its title; the stage's select with the plugin's value, grouped by provider
  await register(page)
  await openConfig(page)
  assert.deepEqual(await tabs(page),['声音','文字','画面','狼人杀'])
  await page.getByRole('tab',{name:'狼人杀'}).click()
  await page.waitForSelector(CARD+' .fork-gal-config-row[data-fk-control="select"]')
  assert.match(await page.locator(CARD).textContent(),/AI 玩家.*AI 玩家模型.*模型甲/)
  assert.ok((await page.evaluate(()=>window.pluginGames)).every(id=>typeof id==='string'&&id),'the page is given the game on the stage')
  await page.locator(CARD+' .fork-inline-trigger').click()
  assert.deepEqual(await page.locator('.fork-inline-pop .fork-inline-group').allTextContents(),['服务商一','服务商二'])
  await page.getByRole('menuitemradio',{name:'模型乙'}).dispatchEvent('click')
  // the change is the plugin's own; the page shows it
  assert.equal(await page.evaluate(()=>window.pluginModel),'b')
  await page.waitForFunction(sel=>document.querySelector(sel)?.textContent.includes('模型乙'),CARD)

  // the page goes away with the screen open (the plugin unloaded, or another game): the tab goes, the screen falls back to 声音
  await page.evaluate(()=>window.pluginPagesFixture.set([]))
  await page.waitForFunction(()=>![...document.querySelectorAll('.fork-gal-config [role="tab"]')].some(tab=>tab.textContent==='狼人杀'))
  assert.equal(await page.locator('.fork-gal-config-page').getAttribute('data-tab'),'sound')
  await closeConfig(page)

  // a page that throws: one line in its place, the other tabs unharmed
  await register(page,{broken:true})
  await openConfig(page)
  await page.getByRole('tab',{name:'狼人杀'}).click()
  await page.waitForSelector('.fork-gal-config-error')
  assert.equal(await page.locator('.fork-gal-config-error').textContent(),'⚠ 这页设置出错了')
  await page.getByRole('tab',{name:'文字'}).click()
  await page.waitForSelector('.fork-gal-config-page[data-tab="text"] .fork-gal-config-row')
  assert.ok(errors.every(error=>/plugin page broke/.test(error)),errors.join('\n'))
})