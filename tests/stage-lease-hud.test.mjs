import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
import {createFakeClock} from './helpers/stage-runtime-harness.mjs'
import {createStageSfxHarness} from './helpers/stage-sfx-harness.mjs'
const require=createRequire(import.meta.url)
const {createStageSfx}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/sfx.cjs')
const {createStageLeaseHud}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-hud.cjs')
const {createStageChoices}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/choices.cjs')
const {createStageChoiceLayout}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/choice-layout.cjs')
class Boundary extends React.Component {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?this.props.fallback:this.props.children}
}
const PackImage=props=>React.createElement('img',{'data-pack':props.identity,src:props.src,alt:props.alt})
const sounds=[]
const TextArea=({inputRef,onChange,className,...rest})=>React.createElement('textarea',{...rest,ref:inputRef,className,onChange:event=>onChange(event.target.value)})
const choiceViews=createStageChoices({React,window:{},layout:createStageChoiceLayout({React,getComputedStyle:()=>({getPropertyValue:()=>'0'})}),sounds:{play:cue=>sounds.push(cue)},useSounds(){},TextArea,Icon:()=>null})
const views=createStageLeaseHud({React,Boundary,PackImage,Choices:choiceViews.BorrowChoices})
async function mount(element,run){
  const dom=new JSDOM('<!doctype html><div id="app"></div>',{url:'https://example.test'}),{window}=dom
  const before={window:globalThis.window,document:globalThis.document,act:globalThis.IS_REACT_ACT_ENVIRONMENT}
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
  const root=createRoot(window.document.getElementById('app'),{onCaughtError(){}})
  try{await act(async()=>root.render(element));await run(window.document)}
  finally{act(()=>root.unmount());window.close();Object.assign(globalThis,{window:before.window,document:before.document,IS_REACT_ACT_ENVIRONMENT:before.act})}
}
const stage=(...children)=>React.createElement('div',{className:'fork-gal-stage','data-theme':'aero'},React.createElement('div',{'data-stage-scene':true},'scene'),...children)
const seats=[{name:'小夜',face:{identity:'pack:sayo',src:'sayo.png'}},{name:'Emma'}]

test('lease HUD renders the card hud inside the stage theme scope with read, device and Avatar',async()=>{
  let received
  const hud=props=>{received=props;return React.createElement('div',{className:'card-strip'},props.seats.map(name=>React.createElement(props.Avatar,{key:name,name,size:40})))}
  const lease={owner:'werewolf',hud,props:{seats:['小夜','Emma','某人']}},read={lineId:'l3',unread:0}
  const displayed={lineId:'l1',speaker:'Emma'}
  await mount(stage(React.createElement(views.StageLeaseHud,{lease,rows:seats,device:'mobile-portrait',read,displayed})),async document=>{
    const region=document.querySelector('.fork-gal-lease-hud')
    assert.equal(region.closest('.fork-gal-stage').dataset.theme,'aero')
    assert.equal(region.dataset.device,'mobile-portrait')
    assert.ok(region.querySelector('.card-strip'))
    assert.deepEqual([received.read,received.device,received.Avatar,received.seats.length],[read,'mobile-portrait',views.Avatar,3])
    assert.deepEqual(received.displayed,displayed,'displayed line is independent of the read high-water mark')
    const avatars=[...region.querySelectorAll('.fork-gal-lease-avatar')]
    assert.equal(avatars[0].querySelector('img').dataset.pack,'pack:sayo')
    assert.equal(avatars[0].style.width,'40px')
    assert.ok(avatars[1].classList.contains('is-placeholder')&&avatars[1].querySelector('svg'),'no figure: a silhouette, not a letter')
    assert.equal(avatars[1].textContent,'')
    assert.equal(avatars[1].style.getPropertyValue('--face-color'),views.leaseNameColor('Emma'))
    assert.notEqual(views.leaseNameColor('Emma'),views.leaseNameColor('某人'),'two names, two colours')
  })
})

test('the plugin guide lists preloadSounds on the HUD and explains when to play the sound',async()=>{
  const guide=await readFile(new URL('../presets/tavern/skills/tavern-plugin/references/plugin-api-ui.md',import.meta.url),'utf8')
  const props=guide.match(/`hud`[^\n]*`\{([^}]+)\}`/)?.[1]??''
  assert.match(props,/\bpreloadSounds\b/)
  const preload=guide.split('\n').find(line=>line.includes('`preloadSounds(urls)`'))
  assert.ok(preload,'missing preloadSounds(urls) reference')
  assert.match(preload,/\bPromise\b/)
  assert.match(preload,/\bplaySound\b/)
})

test('a leased HUD can await decoding without playing, then start the sound in the animation call',async t=>{
  const audio=createStageSfxHarness(createStageSfx,{clock:createFakeClock()})
  t.after(()=>audio.player.dispose())
  const surfaceSounds={preloadUrls:audio.player.preload,playUrl:audio.player.play}
  const {StageLeaseHud}=createStageLeaseHud({React,Boundary,surfaceSounds})
  let card
  const lease={owner:'cards',hud:props=>{card=props;return null}}
  await mount(React.createElement(StageLeaseHud,{lease}),async()=>{
    const url='/shuffle.ogg'
    await card.preloadSounds([url])
    assert.deepEqual(audio.decodes,[url])
    assert.equal(audio.sources.length,0)
    audio.advance(250)
    void card.playSound(url)
    assert.equal(audio.sources[0]?.startedAt,audio.context.currentTime)
    assert.equal(audio.sources[0].buffer.url,url)
    assert.deepEqual(audio.reads,[url])
  })
})

test('lease Seats draws a medallion per seat in the figure colour, with the card state and a pick for pickable seats',async()=>{
  const picked=[]
  const hud=props=>React.createElement(props.Seats,{layout:'arc',size:60,frame:{tint:'tint.png',base:'base.png',width:1.5,height:1.8},
    decorate:seat=>seat.key===2?React.createElement('i',{className:'card-mark'},'狼'):null,onPick:key=>picked.push(key),
    seats:[{key:1,name:'小夜',number:1,speaking:true,tally:2},{key:2,name:'Emma',number:2,pickable:true,picked:true},{key:3,name:'某人',number:3,out:true,next:false}]})
  const rows=[{name:'小夜',face:{identity:'pack:sayo',src:'sayo.png'},color:'#d04060'},{name:'Emma'}]
  await mount(stage(React.createElement(views.StageLeaseHud,{lease:{owner:'werewolf',hud,props:{}},rows,device:'desktop'})),async document=>{
    const seats=[...document.querySelectorAll('.fork-gal-seat')]
    assert.equal(seats.length,3)
    assert.equal(seats[0].style.getPropertyValue('--seat-color'),'#d04060','the ring is the figure colour')
    assert.equal(seats[1].style.getPropertyValue('--seat-color'),views.leaseNameColor('Emma'),'no figure: the colour of its name')
    assert.equal(seats[0].dataset.state,'speaking')
    assert.equal(seats[0].querySelector('.fork-gal-seat-flag, .fork-gal-seat-tally'),null,'state shows on the medallion, no badge beside it')
    assert.match(seats[0].querySelector('[role=img]').getAttribute('aria-label'),/1号 小夜，发言中/)
    assert.ok(seats[0].querySelector('.fork-gal-seat-name .fork-gal-seat-voice svg'),'the speaking seat has its voice right of its name')
    assert.equal(document.querySelectorAll('.fork-gal-seat-voice').length,1,'the quiet seats show none')
    assert.equal(seats[2].dataset.state,'out')
    assert.ok(seats[1].querySelector('.card-mark'),'the card decorates its seat')
    assert.equal(seats[0].querySelector('.fork-gal-seat-tint').style.getPropertyValue('--seat-tint'),'url("tint.png")')
    assert.equal(seats[0].querySelector('button'),null,'a seat that is neither pickable nor clickable is no button')
    const button=seats[1].querySelector('button')
    assert.equal(button.getAttribute('aria-pressed'),'true')
    await act(async()=>button.click())
    assert.deepEqual(picked,[2])
  })
  const sidesHud=props=>React.createElement(props.Seats,{layout:'sides',size:60,seats:[1,2,3,4,5].map(key=>({key,name:'座'+key,number:key}))})
  await mount(stage(React.createElement(views.StageLeaseHud,{lease:{owner:'werewolf',hud:sidesHud,props:{}},rows,device:'desktop'})),async document=>{
    const seats=[...document.querySelectorAll('.fork-gal-seats.is-sides .fork-gal-seat')]
    assert.deepEqual(seats.map(seat=>[seat.dataset.side,seat.style.getPropertyValue('--seat-slot'),seat.style.getPropertyValue('--seat-bow')]),
      [['left','0','0.000'],['left','1','1.000'],['left','2','0.000'],['right','0.5','0.707'],['right','1.5','0.707']],
      'sides: reading order - the first half down the left from the top, the rest down the right between its rows, the middles bowed in')
  })
})
test('lease input is the stage choice menu: the card actions are its rows, the draft its open field; Enter or the send control sends it',async()=>{
  const sent=[],acted=[]
  const input={key:'vote:1',value:'本轮我投票给 3号 Emma',placeholder:'写点什么',submitLabel:'投出',tag:'投票',onSubmit:text=>{sent.push(text)},
    actions:[{id:'abstain',label:'弃票',onSelect:()=>acted.push('abstain')},{id:'explode',label:'取消自爆',icon:'/seal-explode.webp',pressed:true,onSelect:()=>acted.push('explode')}]}
  await mount(React.createElement(views.StageLeaseInput,{input,session:'s-menu'}),async document=>{
    const menu=document.querySelector('.fork-gal-choices.fork-gal-borrow-choices.is-lease.has-field')
    assert.ok(menu,'drawn in the stage choice menu, not in the text box')
    const rows=[...menu.querySelectorAll(':scope > .fork-gal-choice')]
    assert.deepEqual(rows.map(row=>[...row.querySelectorAll('.fork-gal-choice-text, .fork-gal-choice-tool')].map(el=>el.textContent).join('|')),['弃票','取消自爆','投出'],'the actions as rows, the field last')
    assert.equal(rows[1].querySelector('button').getAttribute('aria-pressed'),'true')
    assert.equal(rows[1].querySelector('.fork-gal-choice-main > img.fork-gal-choice-icon')?.getAttribute('src'),'/seal-explode.webp','the action icon is drawn before its words')
    assert.equal(rows[0].querySelector('.fork-gal-choice-icon'),null,'no icon: the row as any other')
    assert.ok(rows[2].classList.contains('is-free')&&rows[2].classList.contains('is-editing'),'the field is the open 自由输入 row')
    const field=menu.querySelector('.fork-gal-choice-input')
    assert.equal(field.value,'本轮我投票给 3号 Emma')
    assert.equal(document.activeElement,field,'the field takes the keyboard')
    const send=menu.querySelector('.fork-gal-choice-tool')
    assert.equal(send.getAttribute('aria-label'),'投出')
    await act(async()=>send.click())
    assert.deepEqual(sent,['本轮我投票给 3号 Emma'])
    await act(async()=>field.dispatchEvent(new document.defaultView.KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true})))
    assert.equal(sent.length,1,'Shift+Enter is a new line, not a send')
    await act(async()=>field.dispatchEvent(new document.defaultView.KeyboardEvent('keydown',{key:'Enter',bubbles:true})))
    assert.equal(sent.length,2,'Enter sends')
    await act(async()=>rows[0].querySelector('button').click())
    assert.deepEqual(acted,['abstain'])
  })
  assert.notEqual(views.leaseInputKey(input),views.leaseInputKey({...input,value:'本轮我弃票'}),'a new value is a new draft')
})
test('lease input with no text cannot send; the menu waits while the card answers',async()=>{
  await mount(React.createElement(views.StageLeaseInput,{input:{key:'empty',onSubmit:()=>{}},session:'s-empty'}),async document=>{
    assert.equal(document.querySelector('.fork-gal-choice-tool').disabled,true,'nothing written: no send')
  })
  let answer
  const input={key:'speak',value:'我是预言家',placeholder:'你的推理',onSubmit:()=>new Promise(resolve=>{answer=resolve})}
  await mount(React.createElement(views.StageLeaseInput,{input,session:'s-wait'}),async document=>{
    const send=document.querySelector('.fork-gal-choice-tool'),field=document.querySelector('.fork-gal-choice-input')
    assert.equal(send.disabled,false)
    await act(async()=>send.click())
    assert.equal(document.querySelector('.fork-gal-choices').getAttribute('aria-busy'),'true')
    assert.equal(field.disabled,true)
    await act(async()=>answer())
    assert.equal(document.querySelector('.fork-gal-choices').getAttribute('aria-busy'),null)
    assert.equal(field.value,'我是预言家','sent: the draft goes back to the value the card gave')
  })
})
test('two activations in one frame (Enter twice, a row and the send) submit once',async()=>{
  const calls=[]
  let answer
  const input={key:'twice',value:'投 3 号',onSubmit:()=>{calls.push('send');return new Promise(resolve=>{answer=resolve})},actions:[{id:'pass',label:'弃票',onSelect:()=>{calls.push('pass')}}]}
  await mount(React.createElement(views.StageLeaseInput,{input,session:'s-twice'}),async document=>{
    const send=document.querySelector('.fork-gal-choice-tool')
    await act(async()=>{send.click();send.click();document.querySelector('.fork-gal-choice:not(.has-field) button, .fork-gal-choice button')?.click()})
    assert.deepEqual(calls,['send'],'one answer at a time, even inside one frame')
    await act(async()=>answer())
  })
})
test('the typed draft waits while the menu is put away, an action is handed it, and a sent draft goes',async()=>{
  const got=[],sent=[]
  const input={key:'speak:2',value:'',placeholder:'你的发言',onSubmit:text=>{sent.push(text)},actions:[{id:'withdraw',label:'退水',onSelect:text=>{got.push(text)}}]}
  // the player types: the field's change handler with the new text (as TextArea reports it)
  const type=async(document,text)=>{const field=document.querySelector('.fork-gal-choice-input'),props=field[Object.keys(field).find(name=>name.startsWith('__reactProps'))]
    await act(async()=>props.onChange({target:{value:text}}))}
  await mount(React.createElement(views.StageLeaseInput,{input,session:'s-draft'}),async document=>{
    await type(document,'3 号很可疑')
    assert.equal(document.querySelector('.fork-gal-choice-input').value,'3 号很可疑')
  })
  await mount(React.createElement(views.StageLeaseInput,{input,session:'s-draft'}),async document=>{
    assert.equal(document.querySelector('.fork-gal-choice-input').value,'3 号很可疑','the menu back: the words are still there')
    await act(async()=>document.querySelector('.fork-gal-choice-main').click())
    assert.deepEqual(got,['3 号很可疑'],'a row is handed what is written')
    await act(async()=>document.querySelector('.fork-gal-choice-tool').click())
    assert.deepEqual(sent,['3 号很可疑'])
    assert.equal(document.querySelector('.fork-gal-choice-input').value,'','sent: the draft goes')
  })
  await mount(React.createElement(views.StageLeaseInput,{input:{...input,key:'speak:3'},session:'s-draft'}),async document=>{
    assert.equal(document.querySelector('.fork-gal-choice-input').value,'','another turn does not show a draft typed for another')
  })
})
test('a wheel over a card panel that scrolls stays with the panel; elsewhere in the HUD it reaches the stage',async()=>{
  const hud=()=>React.createElement('div',null,
    React.createElement('div',{className:'sheet',style:{overflowY:'auto'}},React.createElement('p',{className:'inside'},'notes')),
    React.createElement('button',{className:'seat'},'1'))
  const stageWheels=[]
  const host=React.createElement('div',{onWheel:event=>stageWheels.push(event.target.className)},
    React.createElement(views.StageLeaseHud,{lease:{owner:'werewolf',hud,props:{}},rows:[],device:'desktop'}))
  await mount(stage(host),async document=>{
    const sheet=document.querySelector('.sheet')
    Object.defineProperty(sheet,'scrollHeight',{value:900});Object.defineProperty(sheet,'clientHeight',{value:400})
    const wheel=el=>act(()=>{el.dispatchEvent(new document.defaultView.WheelEvent('wheel',{bubbles:true,deltaY:-120}))})
    await wheel(document.querySelector('.inside'))
    assert.deepEqual(stageWheels,[],'up at the top of a scrolling sheet does not open the log')
    await wheel(document.querySelector('.seat'))
    assert.deepEqual(stageWheels,['seat'],'a wheel over a control that does not scroll still turns pages or opens the log')
  })
})
test('Seats renderVoice override and StageLeaseInput className let cards customize indicators without editing stage CSS',async()=>{
  const hud=props=>React.createElement(props.Seats,{
    renderVoice:seat=>React.createElement('em',{className:'custom-voice'},seat.name),
    seats:[{key:1,name:'小夜',speaking:true},{key:2,name:'Emma',speaking:false}]})
  await mount(stage(React.createElement(views.StageLeaseHud,{lease:{owner:'werewolf',hud,props:{}},rows:[],device:'desktop'})),async document=>{
    assert.equal(document.querySelectorAll('.fork-gal-seat-voice').length,0)
    assert.equal(document.querySelector('.custom-voice')?.textContent,'小夜')
  })
  await mount(React.createElement(views.StageLeaseInput,{input:{key:'k1',value:'hi',className:'card-custom-input',onSubmit:()=>{}}}),async document=>{
    assert.ok(document.querySelector('.fork-gal-choices.card-custom-input'))
  })
})
