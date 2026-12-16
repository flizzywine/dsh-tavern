// A game's turn for the player's own words (scene.input) is the stage choice menu: the card's actions its rows, the field its
// last row, open (lease-hud.cjs StageLeaseInput over choices.cjs BorrowChoices). On a skin's drawn bar the field keeps one line,
// a longer text scrolling with its latest line in view - a bar stretched to several lines smears the marks on its ends; a skin
// whose bar ends stretch cleanly says art.choices.field grow and the bar grows with the text up to five lines, 发送 at its
// middle. The real menu, skin adapter and stage CSS in Chromium; the protocol and the pack importer take the field and refuse
// any other value.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
const require=createRequire(import.meta.url)
const contract=require('../tavern-plugin/packages/dsh-presentation-protocol/src/stage-skin.cjs')
const admitted=require('../tavern-plugin/packages/dsh-asset-library/lib/shared/stage-skin.cjs')
const {createStageSkinAdapter}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-adapter.cjs')
const {createStageSkinMotion}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-motion.cjs')
const {createStageSkinBacklog}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-backlog.cjs')
const client=name=>readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/'+name,import.meta.url),'utf8')

const paint={textbox:{paint:{bg:'#101418',fg:'#e6fffb',accent:'#7ff5e6',onAccent:'#04161b'}},nameplate:{shape:'plain',paint:{bg:'#101418',fg:'#e6fffb'}},font:{},textFx:{reveal:'type'}}
// a drawn choice bar with a medallion on each end (its slices) and a drawn send badge
const bar=field=>({schema:'dsh.skin/1',id:'field-'+(field||'unset'),label:'Field',...paint,art:{screen:1080,screenWidth:1920,choices:{
  images:{plain:'art/bar.svg',off:'art/bar.svg'},slice:[42,70,38,70],text:[81,940,50],band:[25,74],font:29,pitch:39,gap:10,anchor:'above-box',x:960,align:'left',
  tool:{image:'art/tool.svg',send:'art/send.svg',x:990,h:50},...(field?{field}:{})}}})
const svg=(w,h,fill)=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`)
const ART={'art/bar.svg':[1100,100,'#15181c'],'art/tool.svg':[100,100,'#7ff5e6'],'art/send.svg':[100,100,'#7ff5e6']}
const adapter=createStageSkinAdapter({contract,motion:createStageSkinMotion(),backlog:createStageSkinBacklog()})
function skinOf(document){
  const files=Object.fromEntries(contract.stageSkinFiles(document).map(name=>{const [w,h,fill]=ART[name];return [name,{url:svg(w,h,fill),image:{naturalWidth:w,naturalHeight:h}}]}))
  const art=adapter.stageSkinArt(document,files)
  return {tokens:{...adapter.stageSkinTokens(document,{resolve:()=>({family:'sans-serif'})}),...art.tokens},marks:{...adapter.stageSkinMarks(document),...art.marks}}
}
const LONG=Array.from({length:8},(_,i)=>'第 '+(i+1)+' 句：我觉得 3 号的发言前后矛盾').join('\n')

test('the protocol and the pack importer take art.choices.field line or grow and refuse anything else',()=>{
  for(const validate of [contract.validateStageSkin,admitted.validateStageSkin]){
    for(const field of ['line','grow'])assert.equal(validate(bar(field)).art.choices.field,field)
    assert.throws(()=>validate(bar('tall')),{code:'INVALID_SKIN'})
  }
  assert.equal(adapter.stageSkinArt(bar('grow'),Object.fromEntries(Object.keys(ART).map(name=>[name,{url:'u',image:{naturalWidth:100,naturalHeight:100}}]))).marks['data-fk-skin-choices-field'],'grow')
})

test('a game\'s field on a drawn bar keeps one line with its latest line in view; field grow lets the bar grow to five lines, 发送 at its middle',async()=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']})
  try{
    const layout=async field=>{
      const page=await browser.newPage({viewport:{width:1920,height:1080}}),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><div class="fork-gal-stage" data-theme="classic" style="position:fixed;inset:0"></div>')
      await page.addStyleTag({content:await client('themes.css')+'\n*,*::before,*::after{animation-duration:0s!important;transition:none!important}'})
      await page.addScriptTag({content:await browserReactScript()+`
        const React=modules.react,ReactDOM={...modules['react-dom'],...modules['react-dom/client']};
        ${await client('choice-layout.cjs')}
        ${await client('choices.cjs')}
        ${await client('lease-hud.cjs')}
        // the host's text area: it fits its text (the stage CSS caps it)
        const TextArea=({inputRef,onChange,...rest})=>{const own=React.useRef(null);
          React.useLayoutEffect(()=>{const el=own.current;el.style.height='auto';el.style.height=el.scrollHeight+'px'});
          return React.createElement('textarea',{...rest,ref:el=>{own.current=el;if(inputRef)inputRef.current=el},onChange:event=>onChange(event.target.value)})};
        window.mount=(skin,text)=>new Promise(resolve=>{
          const stage=document.querySelector('.fork-gal-stage');
          for(const [name,value] of Object.entries(skin.marks))stage.setAttribute(name,value);
          for(const [name,value] of Object.entries(skin.tokens))stage.style.setProperty(name,value);
          const choices=createStageChoices({React,ReactDOM,window,document,layout:createStageChoiceLayout({React,getComputedStyle}),sounds:{play(){}},useSounds(){},
            TextArea,Icon:()=>null,getComputedStyle,ResizeObserver,setTimeout,clearTimeout,requestAnimationFrame,cancelAnimationFrame});
          const hud=createStageLeaseHud({React,ReactDOM,Boundary:({children})=>children,PackImage:()=>null,Choices:choices.BorrowChoices});
          ReactDOM.createRoot(stage).render(React.createElement(hud.StageLeaseInput,{session:'s',input:{key:'speak',value:text,placeholder:'你的发言',submitLabel:'发送',
            onSubmit(){},actions:[{id:'withdraw',label:'退水',onSelect(){}}]}}));
          requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,80)));
        });
      `})
      await page.evaluate(([skin,text])=>mount(skin,text),[skinOf(bar(field)),LONG])
      const box=await page.evaluate(()=>{
        const input=document.querySelector('.fork-gal-choices.has-field > .fork-gal-choice.is-editing > .fork-gal-choice-input')
        const row=input.parentElement.getBoundingClientRect(),tool=input.parentElement.querySelector('.fork-gal-choice-tool').getBoundingClientRect()
        return {line:parseFloat(getComputedStyle(input).lineHeight),height:input.clientHeight,scrolled:input.scrollTop,bottom:input.scrollHeight-input.clientHeight,
          rowMiddle:row.top+row.height/2,toolMiddle:tool.top+tool.height/2,rowHeight:row.height}
      })
      await page.close()
      assert.deepEqual(errors,[])
      return box
    }
    for(const field of [undefined,'line']){
      const one=await layout(field)
      assert.ok(one.height<one.line*1.5,`${field||'unset'}: one line high (${one.height}px for a ${one.line}px line)`)
      assert.ok(one.bottom>0&&Math.abs(one.scrolled-one.bottom)<=1,`${field||'unset'}: the latest line is the one in view`)
    }
    const grown=await layout('grow')
    assert.ok(grown.height>grown.line*3.5,`grow: the bar holds several lines (${grown.height}px for a ${grown.line}px line)`)
    assert.ok(grown.bottom>0,'grow: past five lines the field scrolls')
    assert.ok(Math.abs(grown.toolMiddle-grown.rowMiddle)<=2,`grow: 发送 at the bar's middle (${grown.toolMiddle} vs ${grown.rowMiddle})`)
  }finally{await browser.close()}
})

// The same drawn ends frame story and game input. Only a skin with stretchable ends opts into growth.
for(const field of [undefined,'grow'])test(`a story's 自由输入 on a drawn bar ${field?'grows when requested':'keeps one line by default'}`,async()=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']})
  try{
    const page=await browser.newPage({viewport:{width:1920,height:1080}}),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><div class="fork-gal-stage" data-theme="classic" style="position:fixed;inset:0"></div>')
    await page.addStyleTag({content:await client('themes.css')+'\n*,*::before,*::after{animation-duration:0s!important;transition:none!important}'})
    await page.addScriptTag({content:await browserReactScript()+`
      const React=modules.react,ReactDOM={...modules['react-dom'],...modules['react-dom/client']};
      ${await readFile(new URL('../tavern-plugin/packages/dsh-presentation-protocol/src/candidate-tabs.cjs',import.meta.url),'utf8')}
      ${await client('choice-layout.cjs')}
      ${await client('choices.cjs')}
      const TextArea=({inputRef,onChange,...rest})=>{const own=React.useRef(null);
        React.useLayoutEffect(()=>{const el=own.current;el.style.height='auto';el.style.height=el.scrollHeight+'px'});
        return React.createElement('textarea',{...rest,ref:el=>{own.current=el;if(inputRef)inputRef.current=el},onChange:event=>onChange(event.target.value)})};
      window.mount=skin=>new Promise(resolve=>{
        const stage=document.querySelector('.fork-gal-stage');
        for(const [name,value] of Object.entries(skin.marks))stage.setAttribute(name,value);
        for(const [name,value] of Object.entries(skin.tokens))stage.style.setProperty(name,value);
        const choices=createStageChoices({React,ReactDOM,window,document,layout:createStageChoiceLayout({React,getComputedStyle}),sounds:{play(){}},useSounds(){},
          episode:()=>({first:0,start:0}),waitLines:['wait'],TextArea,Icon:()=>null,StageWaitStop:()=>null,StageWaitLines:()=>null,
          getComputedStyle,ResizeObserver,setTimeout,clearTimeout,requestAnimationFrame,cancelAnimationFrame});
        ReactDOM.createRoot(stage).render(React.createElement(choices.Choices,{sessionId:'s',messageId:'m',panel:{phase:'ready',choices:[{type:'action',text:'跟着她走出教室'}]},
          running:false,decode:String,commands:{clear(){},generate(){},stop(){}},executeSlash:async()=>{},fallbackRef:{current:null}}));
        requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,80)));
      });
    `})
    await page.evaluate(skin=>mount(skin),skinOf(bar(field)))
    await page.click('[data-action="free"]')
    await page.keyboard.insertText(LONG.replace(/\n/g,''))
    await page.waitForTimeout(150)
    const box=await page.evaluate(()=>{const input=document.querySelector('.fork-gal-choice.is-editing > .fork-gal-choice-input');return {line:parseFloat(getComputedStyle(input).lineHeight),height:input.clientHeight}})
    await page.close()
    assert.deepEqual(errors,[])
    if(field==='grow')assert.ok(box.height>box.line*3,`the story's field grows with its text (${box.height}px for a ${box.line}px line)`)
    else assert.ok(box.height<box.line*2,`the story's field keeps one line (${box.height}px for a ${box.line}px line)`)
  }finally{await browser.close()}
})