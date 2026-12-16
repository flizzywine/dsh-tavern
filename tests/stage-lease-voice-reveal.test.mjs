// 舞台借用 (stage lease) automatic voice against the stage's reveal, on the real mounted stage (built stage client,
// controller, typewriter and speech handle). A lease line waits while the stage is still covered (here: the performance
// kinds are not read yet, so stageRevealed is false); it must not be marked read before the stage is revealed, or its
// first showing never speaks (the lease voice effect skips a read line). Once revealed it speaks once, automatically.
// A line already read (the lease taken again) and lines passed under SKIP do not speak.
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
  window.stageShellIO={probe:async()=>({installed:true,core:'/offline-core.js'})};
  window.plays=[];
  let open;window.kindsGate=new Promise(resolve=>{open=resolve});window.revealStage=()=>open({kinds:[]});
  window.stageShellOptions=host=>{
    host.reading.set({textSpeed:30});
    const base=host.options(),player={...base.speech.player,play:async(resource,request)=>{window.plays.push({automatic:request.automatic,handoff:request.handoff,text:document.querySelector('.fork-gal-box .fork-gal-text')?.textContent||''})}};
    return {speech:{player,available:()=>true,speechInput:segment=>({text:segment.text,mood:segment.mood||null}),character:host.voice.character,language:()=>'zh',open:async()=>null},
      // the performance kinds are read only when the test reveals the stage
      performances:{...base.performances,read:()=>window.kindsGate},
      // the lease resolves its speakers through the core's resolver (the offline stub resolves none)
      sourceWidgets:{...base.sourceWidgets,figureResolution:{resolveFigureName:(...args)=>base.speaker.resolve(...args)}}};
  };
})();`

async function openStage(browser,setup=''){
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[]
  page.on('pageerror',e=>errors.push(e.stack || e.message))
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}):r.abort())
  await page.goto('https://stage.test/')
  await page.addStyleTag({content:await stageThemeCss()+'\nmain{position:fixed;inset:0}.fork-gal-stage{position:absolute;inset:0;background:#556}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}'})
  await page.exposeFunction('hostDirection',()=>({phase:'off',revision:0,generation:0,token:null}))
  await page.exposeFunction('hostProjection',()=>{throw Error('Director is off')})
  await page.exposeFunction('hostLease',()=>{throw Error('No media')})
  await page.addScriptTag({content:await browserReactScript()+';const React=modules.react,ReactDOM={...modules["react-dom"],...modules["react-dom/client"]};window.stageShellConfig='+JSON.stringify(config)+';'+fixture+setup+mountedStageShell()})
  return {page,errors}
}
const shown=(page,text)=>page.waitForFunction(text=>document.querySelector('.fork-gal-box .fork-gal-text')?.textContent.includes(text),text)
const plays=page=>page.evaluate(()=>window.plays)
const typed=page=>page.evaluate(()=>[...document.querySelectorAll('.fork-gal-text .fork-gal-type-shown,.fork-gal-text .fork-gal-glyph')].map(node=>node.textContent).join(''))
const publish=(page,lines=LINES)=>page.evaluate(lines=>window.stageLeasesFixture.publish('session',{owner:'werewolf',scene:{actors:[{name:'小林'}],lines},hud:null,props:{}}),lines)

test('a lease line waits under the cover and speaks once on reveal; a read line and skipped lines do not',{timeout:60000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await publish(page)
  await shown(page,'我先说')
  await page.waitForSelector('.fork-gal-stage[data-entry="ready"]')
  await page.waitForTimeout(300)
  assert.equal(await typed(page),'','the performance cover holds the first glyph too')
  assert.deepEqual(await plays(page),[],'nothing speaks before the reveal')
  await page.evaluate(()=>window.revealStage())
  await page.waitForFunction(()=>window.plays.length>0,null,{timeout:5000}).catch(()=>{})
  await page.waitForTimeout(300)
  const first=await plays(page)
  assert.equal(first.length,1,'the first lease line speaks once after the reveal: '+JSON.stringify(first))
  assert.equal(first[0].automatic,true);assert.equal(first[0].handoff,true)
  assert.match(first[0].text,/我先说/)

  await page.waitForFunction(()=>!document.querySelector('.fork-gal-box.is-speaking'))
  // resume: the lease taken again shows the line already read; it does not speak again
  await page.evaluate(()=>window.stageLeasesFixture.release('session','werewolf'))
  await page.waitForFunction(()=>!document.querySelector('[data-stage-lease]'))
  await publish(page)
  await shown(page,'我先说')
  await page.waitForTimeout(400)
  assert.equal((await plays(page)).length,1,'a read line is not voiced again on resume')

  // skip is silent: the unread lines it passes do not speak
  await page.locator('.fork-gal-controls [data-action="skip"]').click()
  await shown(page,'天亮了')
  await page.waitForTimeout(400)
  assert.equal((await plays(page)).length,1,'lines passed under SKIP are not voiced: '+JSON.stringify(await plays(page)))
  assert.deepEqual(errors,[])
})

const seatSetup=`;(()=>{
    window.stageShellDeferMount=true;
    const ref={packId:'77777777-7777-4777-8777-777777777777',figureId:'rin'};
    const projected=new Promise(ok=>window.project=ok), decoded=new Promise(ok=>window.decodeSeat=ok);
    window.stageHostRpc=async method=>{
      if(method!=='getStageLeasePresentation')throw Error('offline: '+method);
      window.requests=(window.requests||0)+1;
      if(await projected==='fail')throw Error('lease projection unavailable');
      return {status:'ready',value:{scene:{background:null},
        characters:[{alias:'seat',ref,revision:'1',outfitKey:'base',form:'live2d',modelUrl:'/seat.model3.json',
          views:{stage:true,portrait:false},geometry:{stage:'seat'},media:{model:{identity:'m-seat'}}}],
        lent:[{name:'Seat',alias:'seat',byName:true,ref}],avatars:[{alias:'seat',ref,revision:'1',outfitKey:'base',
          media:{avatar:{identity:'a'}},avatarUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}]}};
    };
    const decode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=function(){return this.closest('[data-lease-face]')?decoded:decode.call(this)};
    window.stageShellScene=props=>{
      React.useLayoutEffect(()=>{
        const revision=props.scene.presentationRevision;
        props.onBackdrop(revision);
        window.preload=props.scene.figurePreload.map(row=>row.key);
        window.draw=()=>props.onPresented(revision);
        if(!document.querySelector('.fork-gal-lease-avatar img'))window.draw();
      });
      return null;
    };
    window.revealStage();
    window.stageLeasesFixture.publish('session',{owner:'werewolf',scene:{actors:[],hudNames:['Seat','Missing'],lines:${JSON.stringify(LINES)}},props:{},
      hud:({Avatar})=>['Seat','Missing'].map(name=>React.createElement(Avatar,{key:name,name}))});
  })();`
// The entry starts with an empty scene. Its receipt and a decoded poster share the story revision with the
// eventual cast, but neither may reveal the game. The visible face has a second, independent decode barrier.
test('restoring a game waits for its own frame and seat, not missing faces; closing during projection cancels entry', {timeout:45000}, async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const enter=async()=>{
    const result=await openStage(browser,seatSetup)
    await result.page.evaluate(()=>window.enterStage())
    await result.page.waitForSelector('.fork-gal-stage[data-entry="loading"]',{timeout:5000})
    return result
  }
  const cancelled=await enter()
  await cancelled.page.evaluate(()=>{stageProbe.dispose();project()})
  assert.deepEqual(await plays(cancelled.page),[])
  assert.deepEqual(cancelled.errors,[])
  const failed=await enter()
  await failed.page.evaluate(()=>project('fail'))
  await failed.page.waitForSelector('.fork-gal-stage[data-entry="ready"]',{timeout:5000})
  assert.equal(await failed.page.locator('.fork-gal-lease-avatar.is-placeholder').count(),2)
  assert.deepEqual(failed.errors,[])
  await failed.page.close()
  const {page,errors}=await enter()
  const covered=async()=>{
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.fork-gal-stage').getAttribute('data-entry'),'loading')
    assert.equal(await typed(page),'');assert.deepEqual(await plays(page),[])
    assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('dsh-tavern:stage-lease-position:'))),false)
  }
  await covered()
  await page.evaluate(()=>project())
  await page.waitForSelector('.fork-gal-lease-avatar img',{state:'attached',timeout:5000})
  await covered()
  await page.evaluate(()=>draw())
  await covered()
  assert.deepEqual(await page.evaluate(()=>window.preload),[],'even a cached offstage bundle must not start a model under the veil')
  await page.evaluate(()=>decodeSeat())
  await page.waitForSelector('.fork-gal-stage[data-entry="ready"]',{timeout:5000})
  assert.equal(await page.locator('.fork-gal-lease-avatar.is-placeholder').count(),1)
  await page.waitForFunction(()=>plays.length===1 && window.preload.includes('seat'),null,{timeout:5000})
  await page.waitForFunction(()=>document.querySelector('.fork-gal-type-shown')?.textContent)
  assert.deepEqual(errors,[])
})

// The HUD can mount a seat without publishing, and the host can append a speaker already in hudNames without a new projection.
for(const mode of ['face','speaker','background','empty','failed media','early error']) test('lease entry: '+mode,{timeout:15000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser,seatSetup+`;(()=>{
    const mode=${JSON.stringify(mode)}, lease=stageLeasesFixture.get('session');
    const line={id:'first',speaker:'Seat',text:'Test'};
    const publish=lines=>stageLeasesFixture.publish('session',{...lease,scene:{...lease.scene,speakerOnly:true,lines},hud:Hud});
    function Hud({Avatar}){
      const [show,setShow]=React.useState(false);
      window.addFace=()=>setShow(true);
      return show?React.createElement(Avatar,{name:'Seat'}):null;
    }
    window.addLine=()=>publish([line]);
    publish(mode==='background'?[line]:[]);
    window.prepared=[];
    window.stageShellAssets={createOwner:()=>({dispose(){},isPrepared(){return false},async prepare(item){
      const kind=item.form==='avatar'?'face':item.form?'figure':'background';
      prepared.push(kind);
      if(mode==='early error'&&kind==='background')await new Promise(ok=>window.releaseBackground=ok);
      if((mode==='background'&&kind==='background')||(mode==='failed media'&&kind!=='background'))throw Error('offline media');
      return {value:item,release(){}};
    }})};
    window.stageShellScene=props=>{
      React.useLayoutEffect(()=>{
        const scene=props.scene;
        window.core=scene.core;window.figures=scene.figures.map(row=>row.key);
        window.draw=()=>props.onPresented(scene.presentationRevision);
        window.fail=()=>props.onError('offline renderer');
      });
      return null;
    };
  })();`)
  await page.evaluate(()=>{enterStage();project()})
  await page.waitForSelector('.fork-gal-stage[data-entry="loading"]',{timeout:5000})
  const covered=async()=>{
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.fork-gal-stage').getAttribute('data-entry'),'loading')
  }
  if(mode!=='early error'&&mode!=='background')await page.waitForFunction(()=>window.core==='/offline-core.js')
  if(mode==='early error'){
    await page.waitForFunction(()=>window.releaseBackground)
    await page.evaluate(()=>fail());await covered()
    await page.evaluate(()=>releaseBackground())
  }else if(mode==='face'){
    await page.evaluate(()=>addFace())
    await page.waitForSelector('[data-lease-face] img',{state:'attached',timeout:2500})
    await page.evaluate(()=>draw());await covered()
    await page.evaluate(()=>decodeSeat())
  }else if(mode==='speaker'){
    await page.evaluate(()=>{window.oldDraw=draw;addLine()})
    await page.waitForFunction(()=>figures.includes('seat'),null,{timeout:2500})
    await page.evaluate(()=>oldDraw());await covered()
    await page.evaluate(()=>draw())
  }else if(mode==='background'){
    assert.deepEqual(await page.evaluate(()=>[core,figures]),['/offline-core.js',['seat']])
    await page.evaluate(()=>fail())
  }else if(mode==='failed media'){
    await page.evaluate(()=>{addFace();addLine()})
    await page.waitForFunction(()=>prepared.length===3,null,{timeout:2500})
    await page.evaluate(()=>draw())
  }else{
    assert.deepEqual(await page.evaluate(()=>prepared),['background'])
    await page.evaluate(()=>draw())
  }
  await page.waitForSelector('.fork-gal-stage[data-entry="ready"]',{timeout:5000})
  assert.equal(await page.evaluate(()=>requests),1)
  await page.waitForFunction(()=>prepared.length>=3)
  assert.deepEqual(await page.evaluate(()=>prepared.slice().sort()),['background','face','figure'])
  assert.deepEqual(errors,[])
})
