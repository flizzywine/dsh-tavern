// 舞台借用 (stage lease) automatic voice against the stage's reveal, on the real mounted stage (built stage client,
// controller, typewriter and speech handle). A lease line types while the stage is still covered (here: the performance
// kinds are not read yet, so stageRevealed is false); it must not be marked read before the stage is revealed, or its
// first showing never speaks (the lease voice effect skips a read line). Once revealed it speaks once, automatically.
// A line already read (the lease taken again) and lines passed under SKIP do not speak.
import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
import {stageThemeCss} from './helpers/stage-theme-css.mjs'
import {mountedStageShell} from './helpers/mounted-stage-shell.mjs'

import {syntheticPack, PACK_ID, OTHER_PACK_ID, FIGURE_ID} from './fixtures/asset-packs/pack.mjs'
import {createAssetPackPresentation} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/asset-pack-presentation.js'
import {leaseLibraryRows} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'

import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'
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
    const base=host.options(),player={...base.speech.player,play:async(resource,request)=>{window.plays.push({automatic:request.automatic,handoff:request.handoff,text:document.querySelector('.fork-gal-box .fork-gal-text')?.textContent||''})}};
    return {speech:{player,available:()=>true,speechInput:segment=>({text:segment.text,mood:segment.mood||null}),character:host.voice.character,language:()=>'zh',open:async()=>null},
      // the performance kinds are read only when the test reveals the stage
      performances:{...base.performances,read:()=>window.kindsGate},
      // the lease resolves its speakers through the core's resolver (the offline stub resolves none)
      sourceWidgets:{...base.sourceWidgets,figureResolution:{resolveFigureName:(...args)=>base.speaker.resolve(...args)}}};
  };
})();`

async function openStage(browser,{settings=config,extra='',lease=()=>{throw Error('No media')}}={}){
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[]
  page.on('pageerror',e=>errors.push(e.stack || e.message))
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}):r.abort())
  await page.goto('https://stage.test/')
  await page.addStyleTag({content:await stageThemeCss()+'\nmain{position:fixed;inset:0}.fork-gal-stage{position:absolute;inset:0;background:#556}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}'})
  await page.exposeFunction('hostDirection',()=>({phase:'off',revision:0,generation:0,token:null}))
  await page.exposeFunction('hostProjection',()=>{throw Error('Director is off')})
  await page.exposeFunction('hostLease',lease)
  await page.addScriptTag({content:await browserReactScript()+';const React=modules.react,ReactDOM={...modules["react-dom"],...modules["react-dom/client"]};window.stageShellConfig='+JSON.stringify(settings)+';'+fixture+extra+mountedStageShell()})
  return {page,errors}
}
const shown=(page,text)=>page.waitForFunction(text=>document.querySelector('.fork-gal-box .fork-gal-text')?.textContent.includes(text),text)
const plays=page=>page.evaluate(()=>window.plays)
const publish=(page,lines=LINES)=>page.evaluate(lines=>window.stageLeasesFixture.publish('session',{owner:'werewolf',scene:{actors:[{name:'小林'}],lines},hud:null,props:{}}),lines)

test('a lease line typed under the cover speaks once when the stage is revealed; a read line and skipped lines do not',{timeout:60000},async t=>{
  const browser=await chromium.launch({headless:true,args:['--mute-audio']});t.after(()=>browser.close())
  const {page,errors}=await openStage(browser)
  await publish(page)
  await shown(page,'我先说')
  // the typewriter finishes while the stage is still covered
  await page.waitForFunction(()=>!document.querySelector('.fork-gal-box.is-speaking'))
  await page.waitForTimeout(300)
  assert.deepEqual(await plays(page),[],'nothing speaks before the reveal')
  await page.evaluate(()=>window.revealStage())
  await page.waitForFunction(()=>window.plays.length>0,null,{timeout:5000}).catch(()=>{})
  await page.waitForTimeout(300)
  const first=await plays(page)
  assert.equal(first.length,1,'the first lease line speaks once after the reveal: '+JSON.stringify(first))
  assert.equal(first[0].automatic,true);assert.equal(first[0].handoff,true)
  assert.match(first[0].text,/我先说/)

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

// Same table for the projection RPC and the mounted player; no actual media provider.
async function tableFixture(){
  const swap={packId:'55555555-5555-4555-8555-555555555555',figureId:FIGURE_ID}
  const pick = {packId:PACK_ID, figureId:FIGURE_ID}, other = {...pick, packId:OTHER_PACK_ID}
  const original = await syntheticPack()
  original.revision = 'original'
  Object.assign(original.figures[FIGURE_ID], {name:'小林', appearance:'sprite', imageColor:'#aa0011'})
  // The other seat deliberately uses a library namesake. The card also knows 小林 and has a general voice.
  const twin = structuredClone(original)
  twin.manifest.id = OTHER_PACK_ID
  twin.revision = 'twin'
  async function project(request, state) {
    const pack = structuredClone(original), figure = pack.figures[FIGURE_ID]
    pack.revision = state
    if (state === 'silent') figure.voice.source = null
    if (state === 'voice') delete pack.manifest.voiceLibrary.voices[figure.voice.voice]
    if (state === 'image') { figure.outfits = figure.outfits.slice(0, 1); delete figure.outfits[0].sprite }
    if(state==='deleted') {delete pack.figures[FIGURE_ID];pack.manifest.figures=[]}
    const replacement=structuredClone(twin)
    if(state==='two-missing') delete replacement.manifest.voiceLibrary.voices[replacement.figures[FIGURE_ID].voice.voice]
    if(state==='missing') {replacement.figures[FIGURE_ID].name='小红';replacement.figures[FIGURE_ID].aliases=[]}
    if(state==='copy') figure.extensions={dsh_tavern:{copiedFrom:other}}
    if(state==='repicked') pack.manifest.id=swap.packId
    const packs = ['missing','gone','cast-gone','six','two-missing'].includes(state) ? [replacement] : [pack,replacement]
    if(state==='six' || state==='six-full') for(const [name,ref] of Object.entries(request.figures).slice(2)) {
      const extra=structuredClone(original)
      extra.manifest.id=ref.packId
      extra.figures[FIGURE_ID].name=name
      packs.push(extra)
    }
    const service = {apiVersion:2, subscribe:() => () => {}, getPackSnapshot:async ({packId}) => packs.find(p => p.manifest.id === packId)}
    const presentation = createAssetPackPresentation({raw:{extensions:{dsh_tavern:{schemaVersion:1, assetBindings:{boundPackIds:[]}}}},
      getService:() => service, origin:'https://stage.test', scope:'dsh-browser'})
    try {
      const castTwin={actorKey:config.characters[0].alias,alias:config.characters[0].alias,name:'小林',aliases:[],enabled:true,ref:other}
      const serviceView=state.startsWith('cast-') ? {...presentation,figureRows:async roster=>roster?presentation.figureRows(roster):[castTwin]} : presentation
      const handlers=createStageHandlers({readRoundView:async()=>({sessionId:'session',cardPath:'fixture'}),figureRuntimes:{available:async()=>false},
        assetRuntime:{hasBindings:async()=>true,revision:1,consumer:async()=>({presentation:serviceView,allowedPackIds:[]}),leaseLibraryRowsNow:async()=>leaseLibraryRows(packs)}})
      const answer=await handlers.getStageLeasePresentation({sessionId:'session',...request},null,false,{origin:'https://stage.test'})
      assert.equal(answer.status,'ready')
      return answer.value
    } finally { presentation.dispose() }
  }


  return {pick,other,swap,project}
}
for(const state of ['initial','missing','deleted','gone','voice','silent','image','copy','cast-valid','cast-gone']) test('whole lease / '+state,async()=>{
  const {pick,other,project}=await tableFixture()
  const names=['小林','小红'], actors=names.map(name=>({name})), figures={'小林':pick,'小红':other}
  const result=await project({names,actors,figures,scene:null},state)
  const absent=['missing','deleted','gone','cast-gone'].includes(state)
  const expected=absent?[other]:[pick,other]
  const ids=rows=>rows.map(r=>r.ref && {packId:r.ref.packId,figureId:r.ref.figureId})
  assert.deepEqual(ids(result.lent),expected,'no borrowing the other seat')
  assert.deepEqual(ids(result.characters),expected,'standing identities')
  assert.deepEqual(ids(result.avatars),expected,'portrait identities')
  assert.ok(result.lent.find(r=>r.name==='小红').voice,'other seat keeps its voice')
  const first=result.lent.find(r=>r.name==='小林')
  assert.equal(!!first?.voice,!absent&&!['silent','voice'].includes(state))
  const kind=absent?'figure':['voice','image'].includes(state)?state:null
  assert.deepEqual(result.issues||[],kind?[{name:'小林',kind}]:[])
})
test('six seats / absent pick must not affect the five valid seats, including HUD-only members',async()=>{
  const {pick,other,project}=await tableFixture()
  const names=seatNames, figures=sixFigures(pick, other), ids=Object.values(figures)
  const result=await project({names,actors:names.slice(0,4).map(name=>({name})),figures,scene:null},'six')
  assert.deepEqual(result.lent.map(row=>row.ref),ids.slice(1))
  assert.deepEqual(result.avatars.map(row=>row.ref),ids.slice(1))
  assert.deepEqual(result.characters.map(row=>row.ref),ids.slice(1,4))
  assert.ok(result.lent.every(row=>row.voice))
  assert.deepEqual(result.issues,[{name:'小林',kind:'figure'}])
})
async function openTable(t, lines, theme='classic', selection='both') {
  const {pick,other,swap,project}=await tableFixture()
  const browser=await chromium.launch({headless:true,args:['--mute-audio']})
  t.after(()=>browser.close())
  const options = `
    window.stageShellDeferMount=true;
    const packs=new Set(), baseOptions=stageShellOptions;
    window.stageShellOptions=host=>{
      const options=baseOptions(host), inputs=host.sessionInputs, base=host.options();
      options.performances={...base.performances,read:async()=>({kinds:[]})};
      host.sessionInputs=args=>{
        const result=inputs(args);
        result.observation.packs.subscribe=fn=>{packs.add(fn);return()=>packs.delete(fn)};
        return result;
      };
      const TextArea=({inputRef,onChange,...props})=>React.createElement('textarea',{...props,ref:inputRef,onChange:e=>onChange(e.target.value)});
      const player={...base.speech.player,get:()=>window.activeVoice,stopPlayback:()=>{window.activeVoice=null},
        play:async(resource,request)=>{
          window.activeVoice=request;window.voiceKeys.push(request.cacheKey);
          const ref=await resource();
          window.plays.push({ref,text:request.text,automatic:request.automatic,handoff:request.handoff});
        }};
      return {...options,choices:{...base.choices,TextArea},speech:{...base.speech,...host.voice,player,available:()=>true,
        open:async(_,args)=>{window.opened.push(args);return args.figure || args}}};
    };
    window.opened=[];window.requests=[];window.voiceKeys=[];
    window.stageHostRpc=async(method,args)=>{
      if(method==='getLive2dRuntime')return {installed:false};
      if(method!=='getStageLeasePresentation')throw Error(method);
      return new Promise(resolve=>requests.push({args,resolve}));
    };
    window.publishPack=event=>packs.forEach(fn=>fn(event));
    window.stageShellScene=({scene,onPresented})=>{
      React.useLayoutEffect(()=>{window.displayedScene=scene;onPresented?.(scene.presentationRevision)});
      return React.createElement('div',{className:'fork-gal-scene'});
    };
    window.standing=()=>window.displayedScene?.figures.map(f=>JSON.parse(f.identity)[0]);
    window.frame=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
  `
  const settings = {...config, voice:{enabled:true, general:'browser:', generalLanguage:'zh'}, stage:{...config.stage, theme, face:'always'},
    characters:[{...config.characters[0], voice:'card', voiceKey:'card', voiceLanguage:'zh'}]}
  const {page,errors}=await openStage(browser,{settings,extra:options,
    lease:({packId,hash})=>({url:'/fixture/'+packId+'/'+hash,ticket:hash,contentHash:hash})})
  page.setDefaultTimeout(10000)
  const figures = selection === 'six' ? sixFigures(pick, other) : selection === 'by-name' ? {'小林':pick} : selection === 'card' ? {'小红':other} : {'小林':pick, '小红':other}
  await page.evaluate(({figures, lines, six}) => {
    stageLeasesFixture.publish('session', {owner:'game', props:{}, hud:({Avatar}) => React.createElement(Avatar, {name:'小林'}),
      scene:{figures, background:null, actors:six ? Object.keys(figures).slice(0,4).map(name=>({name})) : [{name:'小林'}, {name:'小红', focus:true}],
        hudNames:six ? Object.keys(figures) : ['小林','小红','小林'],
        lines, input:{key:'say', name:'我', onSubmit:async text => { window.sent = text }}}})
    enterStage()
  }, {figures, lines, six:selection==='six'})
  const notice = page.locator('.fork-gal-topbar [data-tone=error]'), face = page.locator('.fork-gal-lease-avatar img'), box = page.locator('.fork-gal-box')
  async function prepare(index,state) {
    await page.waitForFunction(i=>requests.length>i,index)
    const args=await page.evaluate(i=>requests[i].args,index)
    const value=await project(args,state)
    return () => page.evaluate(async ({index,value})=>{
      requests[index].resolve({status:'ready',value})
      await frame()
    },{index,value})
  }
  const answer=async (index,state)=>(await prepare(index,state))()
  return {page,errors,box,face,notice,pick,other,swap,project,prepare,answer}
}

const turns = [{id:'first', speaker:'小林', badge:'1', text:'今天见。'}, {id:'next', speaker:'小红', badge:'2', text:'轮到我了。'}]

async function visibleLine(page, line, theme) {
  await shown(page, line.text)
  await page.waitForFunction(() => !document.querySelector('.fork-gal-box.is-speaking'))
  const box = page.locator('.fork-gal-box')
  const plate = theme === 'classic' ? [['.fork-gal-name b', '【' + line.speaker + '】']]
    : [['.fork-gal-name b', line.speaker], ['.fork-gal-name-badge', line.badge]]
  const words = theme === 'classic' ? '「' + line.text + '」' : line.text
  for (const [selector, text] of [...plate, ['.fork-gal-text', words]]) {
    const node = box.locator(selector)
    assert.equal(await node.isVisible(), true, selector + ' is visible')
    assert.equal(await node.innerText(), text, selector)
  }
}

// Classic encloses the name in brackets; the aero name plate also has a seat badge.
for (const theme of ['classic', 'aero']) test('dialogue / ' + theme + ': a missing pick keeps its name and words; the next seat can speak and submit', {timeout:60000}, async t => {
  const {page, errors, answer, box} = await openTable(t, turns, theme)
  await visibleLine(page, turns[0], theme)
  await answer(0, 'gone')
  await visibleLine(page, turns[0], theme)
  await box.click()
  await answer(1, 'gone')
  await visibleLine(page, turns[1], theme)
  await box.click()
  await page.locator('.fork-gal-choice-input').fill('继续')
  await page.locator('.fork-gal-choices.has-field .fork-gal-choice-tool').click()
  await page.waitForFunction(() => window.sent === '继续')
  assert.deepEqual(errors, [])
})

// Verify notices and standing independently: a missing notice must not mask a dialogue regression.
for (const theme of ['classic', 'aero']) test('stage / ' + theme + ': only the invalid seat is absent across both turns', {timeout:60000}, async t => {
  const {page, errors, answer, other, box, notice} = await openTable(t, turns, theme)
  await answer(0, 'gone')
  await shown(page, turns[0].text)
  await page.waitForFunction(() => !document.querySelector('.fork-gal-box.is-speaking'))
  assert.equal(await notice.isVisible(), true, 'a missing pick is reported')
  assert.match(await notice.innerText(), /小林.*不可用/)
  assert.deepEqual(await page.evaluate(() => standing()), [other])
  await box.click()
  await answer(1, 'gone')
  await shown(page, turns[1].text)
  assert.deepEqual(await page.evaluate(() => standing()), [other])
  assert.deepEqual(errors, [])
})

test('playback / a partial table keeps a card voice for an unpicked speaker', {timeout:60000}, async t => {
  const {page, errors, answer} = await openTable(t, turns, 'classic', 'card')
  await answer(0, 'cast-valid')
  await shown(page, turns[0].text)
  await page.waitForFunction(() => !document.querySelector('.fork-gal-box.is-speaking'))
  assert.deepEqual(await plays(page), [{ref:{alias:'c-81q'}, text:turns[0].text, automatic:true, handoff:true}])
  assert.deepEqual(await page.evaluate(() => opened), [{alias:'c-81q'}])
  assert.deepEqual(errors, [])
})

test('playback / a partial table still resolves an unpicked neighbour by name', {timeout:60000}, async t => {
  const {page, errors, answer, other, box} = await openTable(t, turns, 'classic', 'by-name')
  await answer(0, 'missing')
  await shown(page, turns[0].text)
  await page.waitForFunction(() => !document.querySelector('.fork-gal-box.is-speaking'))
  assert.deepEqual(await plays(page), [])
  assert.deepEqual(await page.evaluate(() => standing()), [other])
  await box.click()
  await answer(1, 'missing')
  await shown(page, turns[1].text)
  assert.deepEqual(await plays(page), [{ref:other, text:turns[1].text, automatic:true, handoff:true}])
  assert.deepEqual(await page.evaluate(() => opened.map(row => row.figure)), [other])
  assert.deepEqual(errors, [])
})

// Observe player calls as well as the resource identity. No audio or synthesis is needed.
for (const state of ['gone', 'voice', 'image', 'initial']) {
  test('playback / ' + state + ': first showing and replay on both turns', {timeout:60000}, async t => {
    const {page, errors, answer, pick, other, box} = await openTable(t, turns)
    const expected = []
    const check = async () => {
      await page.evaluate(() => frame())
      assert.deepEqual(await plays(page), expected, 'player calls and spoken words')
      assert.deepEqual(await page.evaluate(() => opened.map(row => row.figure)), expected.map(row => row.ref), 'voice resource identities')
    }
    for (const [index, line] of turns.entries()) {
      if (index) await box.click()
      await shown(page, line.text)
      await page.waitForFunction(() => !document.querySelector('.fork-gal-box.is-speaking'))
      if (!index) await check()
      await answer(index, state)
      const ref = index ? other : ['initial', 'image'].includes(state) ? pick : null
      if (ref) expected.push({ref, text:line.text, automatic:true, handoff:true})
      await check()
      await page.keyboard.press('v')
      if (ref) expected.push({ref, text:line.text, automatic:false, handoff:false})
      await check()
    }
    assert.deepEqual(errors, [])
  })
}

async function visibleIssue(t, notice, text) {
  await notice.waitFor({state:'visible'})
  assert.equal(await notice.innerText(), text)
  assert.equal(await notice.evaluate(node => {
    const r = node.getBoundingClientRect()
    return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth &&
      node.checkVisibility({opacityProperty:true, visibilityProperty:true})
  }), true, 'the warning is visible inside the viewport')
  t.diagnostic('visible: ' + text)
}

test('two problems / the visible summary opens separate reasons for both seats', {timeout:60000}, async t => {
  const {page, errors, answer, notice, other} = await openTable(t, turns)
  await answer(0, 'two-missing')
  const summary = notice.locator('summary')
  assert.equal(await summary.count(), 1, 'one summary for the two seats')
  await summary.waitFor({state:'visible'})
  assert.equal(await summary.locator('strong').innerText(), '部分人物素材不可用，可继续游戏')
  assert.equal(await summary.locator('.fork-gal-runtime-count').innerText(), '2')
  await summary.click()
  const rows = notice.getByRole('listitem')
  assert.deepEqual(await rows.allInnerTexts(), ['「小林」所选人物不可用，可继续游戏或重新选人。', '「小红」所选声音不可用，已跳过配音。'])
  assert.deepEqual(await page.evaluate(() => standing()), [other])
  await visibleLine(page, turns[0], 'classic')
  assert.deepEqual(errors, [])
})

// Same figure id, voice id and sentence in different packs: an alias alone is not a voice identity.
const seatNames = ['小林','小红','小蓝','小白','小绿','小紫']
function sixFigures(pick, other) {
  const refs = [pick, other, ...['6','7','8','9'].map(n => ({...pick, packId:n.repeat(8)+'-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}))]
  return Object.fromEntries(seatNames.map((name,i) => [name,refs[i]]))
}
for (const state of ['six-full', 'six']) test('six speakers / ' + state + ': identical words do not share a voice across seats', {timeout:60000}, async t => {
  const lines = seatNames.map((speaker,i) => ({speaker, id:'seat-'+i, badge:String(i+1), text:'我在。'}))
  const {page, errors, answer, box, notice, pick, other} = await openTable(t, lines, 'aero', 'six')
  const refs = sixFigures(pick, other), expected = []
  const check = async () => {
    await page.evaluate(() => frame())
    assert.deepEqual(await plays(page), expected)
    assert.deepEqual(await page.evaluate(() => opened.map(r => r.figure)), expected.map(r => r.ref))
  }
  for (const [index,line] of lines.entries()) {
    if (index) await box.click()
    await answer(index, state)
    await visibleLine(page, line, 'aero')
    const absent = state === 'six' && !index
    const ref = refs[line.speaker]
    if (!absent) expected.push({ref, text:line.text, automatic:true, handoff:true})
    await check()
    if (state === 'six') {
      assert.equal(await notice.isVisible(), true)
      assert.match(await notice.innerText(), /小林.*所选人物不可用/)
    } else assert.equal(await notice.count(), 0)
    await page.keyboard.press('v')
    if (!absent) expected.push({ref, text:line.text, automatic:false, handoff:false})
    await check()
  }
  const keys = await page.evaluate(() => voiceKeys)
  const count = state === 'six' ? 5 : 6
  assert.equal(keys.length, 2 * count)
  assert.equal(new Set(keys).size, count, 'each different seat has a different playback cache key')
  for (let i=0; i<keys.length; i+=2) {
    assert.ok(keys[i]); assert.equal(keys[i], keys[i+1], 'replay uses the same seat')
  }
  t.diagnostic(state + ': ' + count + ' distinct voice keys, ' + keys.length + ' first/replay calls')
  assert.deepEqual(errors, [])
})

test('a changed pack retires only its picked seat; late answers cannot revive a namesake or block submission', {timeout:60000}, async t => {
  const {page,errors,box,face,notice,pick,other,swap,project,prepare}=await openTable(t,[{id:'same',speaker:'小林',text:'今天见。'}])
  // Release the real projection after the host event, sometimes behind a later revision.
  async function publish(state, {hold = false} = {}) {
    const index = state === 'initial' ? 0 : await page.evaluate(() => requests.length)
    if (state !== 'initial') await page.evaluate(event => publishPack(event), {type:'pack', packId:PACK_ID, revision:state === 'gone' ? null : state})
    const reply = await prepare(index,state)
    if (state !== 'initial') {
      await page.evaluate(() => frame())
      assert.deepEqual(await page.evaluate(() => standing()), [other])
      assert.equal(await page.evaluate(() => Boolean(window.activeVoice)), false)
      assert.equal(await face.count(), 0)
      assert.equal(await notice.count(), 0, 'no warning while resolving')
    }
    return hold ? reply : reply()
  }
  async function replay(expected) {
    const start = await page.evaluate(() => opened.length)
    await page.keyboard.press('v')
    await page.evaluate(() => frame())
    assert.deepEqual(await page.evaluate(i => opened.slice(i).map(row => row.figure), start), expected ? [pick] : [])
    assert.match(await box.textContent(), /今天见。/)
  }
  await publish('initial')
  await face.waitFor()
  await page.evaluate(()=>frame())
  assert.deepEqual(await page.evaluate(()=>standing()),[pick,other],'both explicit seats must be on stage')
  await page.waitForFunction(() => opened.length)
  assert.deepEqual(await page.evaluate(()=>opened.map(row=>row.figure)),[pick],'no card or general voice before the chosen figure is ready')
  assert.deepEqual(await page.evaluate(() => standing()), [pick, other])
  assert.equal(await page.locator('.fork-gal-side-img').getAttribute('src'), await face.getAttribute('src'))
  await replay(true)
  for (const [state, warning] of [['voice', /声音/], ['image', /立绘/], ['silent', null]]) {
    await publish(state)
    await face.waitFor()
    if (warning) {
      assert.match(await notice.innerText(), warning)
      await visibleIssue(t, notice, state === 'voice' ? '「小林」所选声音不可用，已跳过配音。' : '「小林」缺少立绘，可继续游戏。')
    }
    else assert.equal(await notice.count(), 0)
    if (state !== 'image') assert.deepEqual(await page.evaluate(() => standing()), [pick, other])
    await replay(state === 'image')
    if (warning) {
      await publish('restored')
      await face.waitFor()
      assert.equal(await notice.count(),0)
      assert.deepEqual(await page.evaluate(()=>standing()), [pick, other])
      await replay(true)
    }
    t.diagnostic(state+' resource and replay checked')
  }
  for (const state of ['missing','deleted','gone']) {
    await publish(state)
    await notice.waitFor()
    await visibleIssue(t, notice, '「小林」所选人物不可用，可继续游戏或重新选人。')
    assert.match(await notice.innerText(), /小林.*不可用/)
    assert.deepEqual(await page.evaluate(() => standing()), [other])
    assert.equal(await face.count(),0)
    assert.equal(await page.locator('.fork-gal-side-img').count(),0)
    await replay(false)
    await publish('restored')
    await face.waitFor()
    assert.equal(await notice.count(),0)
    assert.deepEqual(await page.evaluate(() => standing()), [pick,other])
    await replay(true)
    t.diagnostic(state+' retired and restored, other seat retained')
  }
  for(const opened of await page.evaluate(()=>window.opened)) assert.deepEqual(opened.figure,pick)
  // Recover by selecting another pack while the old pick is still missing, not just after reinstalling it.
  await publish('gone')
  await visibleIssue(t, notice, '「小林」所选人物不可用，可继续游戏或重新选人。')
  await replay(false)
  const originalKey = await page.evaluate(() => voiceKeys.at(-1))
  assert.ok(originalKey)
  for(const next of [swap,pick]) {
    const index=await page.evaluate(ref=>{
      const lease=stageLeasesFixture.get('session'),index=requests.length;
      window.opened=[];
      stageLeasesFixture.publish('session',{...lease,scene:{...lease.scene,figures:{...lease.scene.figures,'小林':ref}}});
      return index;
    },next)
    await page.waitForFunction(i=>requests.length>i,index)
    const request=await page.evaluate(i=>requests[i].args,index)
    assert.deepEqual(request.figures['小林'],next)
    const value=await project(request,next===swap?'repicked':'restored')
    await page.evaluate(()=>frame())
    assert.deepEqual(await page.evaluate(()=>standing()),[other])
    assert.equal(await face.count(),0)
    assert.equal(await page.evaluate(()=>Boolean(window.activeVoice)),false)
    await page.evaluate(async({index,value})=>{requests[index].resolve({status:'ready',value});await frame()},{index,value})
    await face.waitFor()
    assert.equal(await notice.count(),0)
    assert.deepEqual(await page.evaluate(()=>standing()),[next,other])
    await page.keyboard.press('v')
    await page.evaluate(()=>frame())
    assert.deepEqual(await page.evaluate(()=>opened.map(r=>r.figure)),[next])
    const activeKey = await page.evaluate(() => voiceKeys.at(-1))
    assert.equal(activeKey === originalKey, next === pick, 'same seat and words only reuse the original cache key after selecting the original figure again')
  }
  t.diagnostic('explicit same-name pack change and return: new identity, no stale voice')
  const late = await publish('ready', {hold:true})
  await publish('gone')
  await notice.waitFor()
  await late()
  assert.equal(await notice.count(), 1)
  assert.match(await notice.innerText(), /小林.*不可用/)
  assert.deepEqual(await page.evaluate(() => standing()), [other])
  assert.equal(await face.count(), 0)
  assert.equal(await page.locator('.fork-gal-side-img').count(), 0)
  await replay(false)
  const staleFailure = await publish('gone', {hold:true})
  await publish('restored')
  await face.waitFor()
  await staleFailure()
  assert.equal(await notice.count(), 0)
  await replay(true)
  await publish('gone')
  await notice.waitFor()
  await box.click()
  await page.locator('.fork-gal-choice-input').fill('继续')
  await page.locator('.fork-gal-choices.has-field .fork-gal-choice-tool').click()
  await page.waitForFunction(() => window.sent === '继续')
  for (const opened of await page.evaluate(() => window.opened)) assert.deepEqual(opened.figure, pick)
  assert.deepEqual(errors, [])
})
