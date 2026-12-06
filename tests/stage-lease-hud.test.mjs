import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
const require=createRequire(import.meta.url)
const {createStageLeaseHud}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-hud.cjs')
class Boundary extends React.Component {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?this.props.fallback:this.props.children}
}
const PackImage=props=>React.createElement('img',{'data-pack':props.identity,src:props.src,alt:props.alt})
const views=createStageLeaseHud({React,Boundary,PackImage})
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
    assert.equal(document.querySelector('.fork-gal-lease-hud').hasAttribute('data-standing'),false,'nobody stands: the arc keeps its middle')
    assert.deepEqual(seats.map(seat=>[Number(seat.style.getPropertyValue('--seat-wing-u')).toFixed(2),seat.style.getPropertyValue('--seat-wing-lift')]),
      [['0.00','1'],['0.27','0'],['0.86','0.5']],'the wings: the first half on the left from the outer foot to the inner top, the rest on the right')
    assert.deepEqual(seats.map(seat=>[seat.style.getPropertyValue('--seat-side'),seat.style.getPropertyValue('--seat-j')]),
      [['0','0'],['0','1'],['1','0']],'a phone folds the same halves into two edge columns, top down')
    assert.equal(seats[0].querySelectorAll('.fork-gal-seat-tally i').length,2)
    assert.match(seats[0].querySelector('.fork-gal-seat-flag').textContent,/发言中/)
    assert.equal(seats[2].dataset.state,'out')
    assert.ok(seats[1].querySelector('.card-mark'),'the card decorates its seat')
    assert.equal(seats[0].querySelector('.fork-gal-seat-tint').style.getPropertyValue('--seat-tint'),'url("tint.png")')
    assert.equal(seats[0].querySelector('button'),null,'a seat that is neither pickable nor clickable is no button')
    const button=seats[1].querySelector('button')
    assert.equal(button.getAttribute('aria-pressed'),'true')
    await act(async()=>button.click())
    assert.deepEqual(picked,[2])
  })
  await mount(stage(React.createElement(views.StageLeaseHud,{lease:{owner:'werewolf',hud,props:{}},rows,device:'desktop',standing:1})),async document=>{
    assert.equal(document.querySelector('.fork-gal-lease-hud').hasAttribute('data-standing'),true,'a figure stands: the seats go to the wings')
  })
})

test('lease input seeds its draft from the card, sends it with Ctrl+Enter or the button and runs the card actions',async()=>{
  const sent=[],acted=[]
  const input={key:'vote:1',value:'本轮我投票给 3号 Emma',placeholder:'写点什么',submitLabel:'投出',onSubmit:text=>{sent.push(text)},actions:[{id:'abstain',label:'弃票',onSelect:()=>acted.push('abstain')}]}
  await mount(React.createElement(views.StageLeaseInput,{input}),async document=>{
    const field=document.querySelector('.fork-gal-lease-input-field')
    assert.equal(field.value,'本轮我投票给 3号 Emma')
    const buttons=[...document.querySelectorAll('.fork-gal-lease-input-row button')]
    assert.deepEqual(buttons.map(b=>b.textContent),['弃票','投出'])
    await act(async()=>buttons[1].click())
    assert.deepEqual(sent,['本轮我投票给 3号 Emma'])
    await act(async()=>buttons[0].click())
    assert.deepEqual(acted,['abstain'])
  })
  assert.notEqual(views.leaseInputKey(input),views.leaseInputKey({...input,value:'本轮我弃票'}),'a new value is a new draft')
})

test('a wheel over a card panel that scrolls stays with the panel; elsewhere in the HUD it reaches the stage',async()=>{
  const hud=()=>React.createElement('div',null,
    React.createElement('div',{className:'sheet',style:{overflowY:'auto'}},React.createElement('p',{className:'inside'},'notes')),
    React.createElement('button',{className:'seat'},'1'))
  const stageWheels=[]
  const host=React.createElement('div',{onWheel:event=>stageWheels.push(event.target.className)},
    React.createElement(views.StageLeaseHud,{lease:{owner:'game',hud,props:{}},rows:[],device:'desktop'}))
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
