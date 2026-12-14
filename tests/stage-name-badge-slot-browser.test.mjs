// A game line's badge (lines[].badge: a seat number) on the name plate (labels.cjs NamePlate): a small tag in front of the
// name, in place of the plate's gem; a skin whose plate image draws an empty socket (art.nameplate.slot [x, y, d], design px
// from the plate's top left) has the badge set in that socket - centred on it, its size. The real name plate, skin adapter
// and stage CSS in Chromium.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
const require=createRequire(import.meta.url)
const contract=require('../tavern-plugin/packages/dsh-presentation-protocol/src/stage-skin.cjs')
const {createStageSkinAdapter}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-adapter.cjs')
const {createStageSkinMotion}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-motion.cjs')
const {createStageSkinBacklog}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-backlog.cjs')
const client=name=>readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/'+name,import.meta.url),'utf8')

const paint={textbox:{paint:{bg:'#101418',fg:'#e6fffb',accent:'#7ff5e6',onAccent:'#04161b'}},nameplate:{shape:'plain',paint:{bg:'#101418',fg:'#e6fffb'}},font:{},textFx:{reveal:'type'}}
// a drawn text box and its plate image with a round socket at its left end (slot), the name set past it
const plate=slot=>contract.validateStageSkin({schema:'dsh.skin/1',id:'plate-'+(slot?'slot':'plain'),label:'Plate',...paint,art:{screen:1080,screenWidth:1920,textbox:{images:{plain:'art/box.svg'},body:[18,58,1884,248],bottom:5,text:[150,1770,188],font:33,lines:3,pitch:52},
  nameplate:{x:120,y:600,h:96,font:30,image:'art/name.svg',text:102,...(slot?{slot}:{})}}})
const svg=(w,h,fill)=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/></svg>`)
const adapter=createStageSkinAdapter({contract,motion:createStageSkinMotion(),backlog:createStageSkinBacklog()})
function skinOf(document){
  const files={'art/name.svg':{url:svg(400,96,'#15181c'),image:{naturalWidth:400,naturalHeight:96}},'art/box.svg':{url:svg(1920,300,'#101418'),image:{naturalWidth:1920,naturalHeight:300}}}
  const art=adapter.stageSkinArt(document,files)
  return {tokens:{...adapter.stageSkinTokens(document,{resolve:()=>({family:'sans-serif'})}),...art.tokens},marks:{...adapter.stageSkinMarks(document),...art.marks}}
}

test('a game line\'s badge stands in front of the name, and in the socket a skin\'s plate image draws',async()=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']})
  try{
    const measure=async(skin,badge)=>{
      const page=await browser.newPage({viewport:{width:1920,height:1080}}),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0}</style><div class="fork-gal-stage" data-theme="classic" style="position:fixed;inset:0;--fk-area-h:1080px;--fk-area-w:1920px"><div class="fork-gal-box"></div></div>')
      await page.addStyleTag({content:await client('themes.css')+'\n*,*::before,*::after{animation-duration:0s!important;transition:none!important}'})
      await page.addScriptTag({content:await browserReactScript()+`
        const React=modules.react,ReactDOM={...modules['react-dom'],...modules['react-dom/client']};
        ${await client('labels.cjs')}
        window.mount=(skin,badge)=>new Promise(resolve=>{
          // (the stage marks a shown skin with data-fk-skin; the adapter adds its own marks)
          const stage=document.querySelector('.fork-gal-stage');stage.setAttribute('data-fk-skin','plate');
          for(const [name,value] of Object.entries(skin.marks))stage.setAttribute(name,value);
          for(const [name,value] of Object.entries(skin.tokens))stage.style.setProperty(name,value);
          const labels=createStageLabels({React,Icon:()=>null,document,getComputedStyle,ResizeObserver,requestAnimationFrame,cancelAnimationFrame});
          ReactDOM.createRoot(stage.querySelector('.fork-gal-box')).render(React.createElement(labels.NamePlate,{name:'小夜',badge,voiceState:'',voiceError:null,onReplay(){}}));
          requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,50)));
        });
      `})
      await page.evaluate(([skin,badge])=>mount(skin,badge),[skinOf(skin),badge])
      const box=await page.evaluate(()=>{
        const plate=document.querySelector('.fork-gal-name'),badge=plate.querySelector('.fork-gal-name-badge'),name=plate.querySelector('b')
        const r=el=>el&&el.getBoundingClientRect()
        return {plate:r(plate),badge:r(badge),name:r(name),gem:!!plate.querySelector('.fork-gal-name-gem'),text:badge?.textContent??null,u:plate.getBoundingClientRect().width/400}
      })
      await page.close()
      assert.deepEqual(errors,[])
      return box
    }
    const plain=await measure(plate(),'3')
    assert.equal(plain.text,'3')
    assert.equal(plain.gem,false,'the badge takes the gem\'s place')
    assert.ok(plain.badge.right<=plain.name.left+1,'in front of the name')
    const none=await measure(plate(),undefined)
    assert.equal(none.text,null);assert.equal(none.gem,true,'no badge: the plate as ever')
    const slotted=await measure(plate([48,48,64]),'12')
    const cx=slotted.badge.left+slotted.badge.width/2-slotted.plate.left,cy=slotted.badge.top+slotted.badge.height/2-slotted.plate.top
    assert.ok(Math.abs(cx-48*slotted.u)<=1&&Math.abs(cy-48*slotted.u)<=1,`centred on the socket (${cx}, ${cy} for ${48*slotted.u})`)
    assert.ok(Math.abs(slotted.badge.width-64*slotted.u)<=1,'the socket\'s size')
    assert.equal(slotted.text,'12')
  }finally{await browser.close()}
})
