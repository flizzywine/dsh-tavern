import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const {createStageBorrows} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-borrow.cjs')
const {resolveLeaseBackgrounds, resolveCardAssetIds} = await import('../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js')
const {createStageHandlers} = await import('../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js')

// The host's stageLeases (plugin-extensions.js createTavernStageLeases): a frozen copy per publish, consumers attach.
function hostLeases() {
  const leases = new Map(), consumers = new Map(), watchers = new Map()
  const notify = id => { for (const fn of [...(watchers.get(id) || [])]) fn(leases.get(id) || null) }
  return {
    publish(id, lease) { leases.set(id, Object.freeze({owner:lease.owner, scene:lease.scene, hud:lease.hud || null, props:lease.props})); notify(id) },
    release(id, owner) { if (leases.get(id)?.owner !== owner) return; leases.delete(id); notify(id) },
    get: id => leases.get(id) || null,
    subscribe(id, fn) { const set = watchers.get(id) || new Set(); set.add(fn); watchers.set(id, set); return () => set.delete(fn) },
    attach(id) { consumers.set(id, (consumers.get(id) || 0) + 1); notify(id); return () => { consumers.set(id, consumers.get(id) - 1); if (!consumers.get(id)) consumers.delete(id); notify(id) } },
    attached: id => consumers.has(id)
  }
}
const PACK = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const LAKE = {background:{packId:PACK, kind:'backgrounds', assetId:'lake'}, timeOfDay:null}
const backgroundPack = id => ({manifest:{id, assets:[{kind:'backgrounds', id:'lake', enabled:true}]}})
function setup() {
  const leases = hostLeases(), asked = []
  const handlers = createStageHandlers({readRoundView:async () => ({cardPath:'test'}), assetRuntime:{
    snapshot:async () => ({boundPackIds:[PACK, OTHER], snapshots:[backgroundPack(PACK), backgroundPack(OTHER)]})
  }})
  // the stage on screen (navigation galActive); the lease consumer itself stays attached while the stage is only available
  const listeners = new Set()
  let open = 'g1'
  const shown = {is: id => open === id, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) }}
  const leave = () => { open = ''; for (const fn of [...listeners]) fn() }
  const borrows = createStageBorrows({leases, shown, resolve: async (sessionId, backgrounds) => {
    asked.push(backgrounds)
    const response = {ok:true, ...await handlers.resolveStageBorrowBackgrounds({sessionId, backgrounds})}
    return response.backgrounds
  }})
  leases.attach('g1')
  return {leases, borrows, asked, leave}
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const invitation = {background:'lake', actors:[{name:'可莉', emotion:'开心'}],
  lines:[{speaker:'可莉', text:'这是给下次来野餐的小朋友看的……', emotion:'开心'}, {text:'湖面很静。'}],
  choices:[{id:'shore', label:'沿岸找找上次的水痕'}, {id:'listen', label:'背过身，让可莉用声音带路'}]}

test('a borrow plays the written scene as a lease, its choices at the end; the plugin answers with the next scene, then null gives the stage back', async () => {
  const {leases, borrows, asked} = setup(), picks = []
  let started = 0
  const done = borrows.borrow('g1', 'journey', {scene:invitation, onChoice: async id => {
    picks.push(id)
    return picks.length === 1 ? {lines:[{id:'end', speaker:'可莉', text:'找到了！', voiceText:' 見つけた！ ', background:'lake'}], choices:[{id:'home', label:'回去'}]} : null
  }}, {onStart: () => { started += 1 }})
  await settle()
  const lease = leases.get('g1')
  assert.equal(started, 1)
  assert.equal(lease.owner, 'journey')
  assert.deepEqual(lease.scene, {actors:[{name:'可莉', emotion:'开心', focus:false}], background:LAKE, lines:[
    {id:'1:line-1', speaker:'可莉', text:'这是给下次来野餐的小朋友看的……', emotion:'开心'}, {id:'1:line-2', text:'湖面很静。'}]})
  assert.deepEqual(lease.props.borrow.choices, invitation.choices)
  assert.deepEqual(asked, [['lake', null, null]])
  lease.props.borrow.choose('nope')
  lease.props.borrow.choose('shore')
  assert.equal(leases.get('g1').props.borrow.pending, true, 'the choices wait while the plugin answers')
  await settle(); await settle()
  const next = leases.get('g1')
  assert.notEqual(next.props.borrow.id, lease.props.borrow.id, 'each scene reads from its first line')
  assert.deepEqual(next.scene.lines, [{id:'2:end', speaker:'可莉', text:'找到了！', voiceText:'見つけた！', background:LAKE}])
  next.props.borrow.finish()
  assert.ok(leases.get('g1'), 'a scene with choices ends only by a pick')
  next.props.borrow.choose('home')
  assert.deepEqual(await done, {returned:true})
  assert.deepEqual(picks, ['shore', 'home'])
  assert.equal(leases.get('g1'), null)
  assert.equal(borrows.holding('g1'), false)
})

test('a borrowed scene accepts an explicit background pack and time without changing short-id lookup', async () => {
  const {leases, borrows} = setup()
  const explicit = {background:{...LAKE.background, packId:OTHER}, timeOfDay:'night'}
  const done = borrows.borrow('g1', 'journey', {scene:{background:explicit,
    lines:[{text:'一', background:'lake'}, {text:'二', background:explicit}, {text:'三'}]}})
  await settle()
  const lease = leases.get('g1')
  assert.deepEqual(lease.scene.background, explicit)
  assert.deepEqual(lease.scene.lines.map(line => line.background), [LAKE, explicit, undefined])
  lease.props.borrow.finish()
  await done
})

test('a scene without choices gives the stage back once read past its last line', async () => {
  const {leases, borrows} = setup()
  const done = borrows.borrow('g1', 'journey', {scene:{lines:[{text:'风吹过。'}]}})
  await settle()
  leases.get('g1').props.borrow.finish()
  assert.deepEqual(await done, {returned:true})
  assert.equal(leases.get('g1'), null)
})

test('a borrow does not start while a reply is being written, while the stage is held, or with no stage open', async () => {
  const {leases, borrows, leave} = setup()
  borrows.busy('g1', true)
  await assert.rejects(borrows.borrow('g1', 'journey', {scene:invitation, onChoice(){}}), /等这一轮写完再开始/)
  borrows.busy('g1', false)
  leases.publish('g1', {owner:'werewolf', scene:{actors:[], lines:[]}, props:{}})
  await assert.rejects(borrows.borrow('g1', 'journey', {scene:invitation, onChoice(){}}), /舞台正在演别的内容/)
  leases.release('g1', 'werewolf')
  const first = borrows.borrow('g1', 'journey', {scene:{lines:[{text:'一'}]}})
  await assert.rejects(borrows.borrow('g1', 'journey', {scene:{lines:[{text:'二'}]}}), /舞台正在演别的内容/, 'one borrow at a time')
  await settle()
  leave()
  assert.deepEqual(await first, {returned:true}, 'leaving the stage gives it back')
  assert.equal(leases.get('g1'), null)
  await assert.rejects(borrows.borrow('g1', 'journey', {scene:{lines:[{text:'三'}]}}), /舞台没有打开/)
})

test('the scene is checked where it enters, with messages the author can fix', async () => {
  const {leases, borrows} = setup()
  const cases = [
    [{}, /scene\.lines 需要 1–200 句台词/],
    [{lines:[{text:''}]}, /scene\.lines\[0\]\.text 必须是 1–2000 字的文字/],
    [{lines:[{id:'a', text:'一'}, {id:'a', text:'二'}]}, /id「a」重复了/],
    [{lines:[{text:'一'}], actors:[1, 2, 3, 4, 5]}, /最多 4 个人物/],
    [{lines:[{text:'一'}], choices:[{id:'a', label:'去'}]}, /需要 onChoice 函数/],
    [{lines:[{text:'一'}], background:'forest'}, /本卡的素材包里没有背景「forest」/],
    [{lines:[{text:'一', background:{...LAKE, timeOfDay:'noon'}}]}, {path:'scene.lines[0].background.timeOfDay'}],
    [{lines:[{text:'一'}], background:{...LAKE, background:{...LAKE.background, packId:'00000000-0000-4000-8000-000000000003'}}}, /本卡的素材包里没有背景「lake」/]
  ]
  for (const [scene, message] of cases) await assert.rejects(borrows.borrow('g1', 'journey', {scene}), message)
  assert.equal(leases.get('g1'), null)
  assert.equal(borrows.holding('g1'), false)
})

test('a failing onChoice gives the stage back and rejects the borrow', async () => {
  const {leases, borrows} = setup()
  const done = borrows.borrow('g1', 'journey', {scene:invitation, onChoice: async () => { throw new Error('存档写不进去') }})
  await settle()
  leases.get('g1').props.borrow.choose('shore')
  await assert.rejects(done, /存档写不进去/)
  assert.equal(leases.get('g1'), null)
})

test('backgrounds and music are found by id in the card\'s bound packs, in binding order, enabled entries only', () => {
  const pack = (id, assets) => ({manifest:{id, assets}})
  // the asset runtime's snapshot: the card's bound packs in binding order, then a globally enabled one
  const assets = {boundPackIds:['p-2', 'p-1'], snapshots:[
    pack('p-1', [{kind:'backgrounds', id:'lake', enabled:true}, {kind:'music', id:'day', enabled:true}]),
    pack('p-2', [{kind:'backgrounds', id:'lake', enabled:true}, {kind:'backgrounds', id:'off', enabled:false}]),
    pack('p-3', [{kind:'backgrounds', id:'global', enabled:true}])]}
  assert.deepEqual(resolveLeaseBackgrounds(assets, ['lake']), [{background:{packId:'p-2', kind:'backgrounds', assetId:'lake'}, timeOfDay:null}])
  for (const id of ['off', 'global']) assert.throws(() => resolveLeaseBackgrounds(assets, [id]), /本卡的素材包里没有背景/)
  assert.deepEqual(resolveCardAssetIds(assets, 'music', ['day']), {found:{day:{packId:'p-1', kind:'music', assetId:'day'}}, missing:[]})
})
