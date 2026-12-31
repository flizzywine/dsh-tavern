import test from 'node:test'
import assert from 'node:assert/strict'
import {projectItems,diffItems,bindChange,bindShow,itemPlaySchema,validateItemPlay,itemInventoryPrompt} from '../tavern-plugin/lib/domain/item-binding.js'

import {cardVariableRegistry} from '../tavern-plugin/lib/domain/card-variable-bindings.js'

const scope = {scopeKey:'bag',ownerKey:'mami'}
const row = (name,count = 1,id = name) => ({name,count,id,owner:'mami'})
const snapshot = (rows, revision = 'r0', options = {}) => projectItems({committed:true,complete:true,revision,
  previousRevision:revision === 'r0' ? null : 'r0',mappingKey:'mapping-v1',...options.pinned},
  {status:'ready',source:'author',value:rows,...options.resolved}, {scopeKey:'bag',ownerMapped:true,...options.mapping})
const op = (action,name,at = 2) => ({op:'item.play',action,name,at})

for (const [spoken,name,action,oldCount,newCount,strategy] of [
  ['黑色的小东西','黑色小东西','gain',0,1,'S3-single'],
  ['纸袋','装有点心的纸袋','lose',1,0,'S2-substring'],
  ['黄铜钥匙','旧楼正门黄铜钥匙','gain',0,1,'S2-substring'],
  ['小红果','小红苹果','lose',1,0,'S3-single'],
  ['木牌','夜间通行凭证','gain',0,1,'S3-single'],
  ['悲叹之种','悲叹之种','lose',3,2,'S2-exact'],
]) test(`drift: ${spoken} -> ${name}`, () => {
  const before = snapshot([row(name,oldCount,'canonical-item')]), after = snapshot([row(name,newCount,'canonical-item')],'r1')
  const result = bindChange(op(action,spoken),diffItems(before,after),scope)
  assert.equal(result.ok,true)
  assert.equal(result.item.name,name)
  assert.equal(result.item.delta,1)
  assert.equal(result.strategy,strategy)
})

test('direction gate precedes exact matching and single-candidate fallback', () => {
  const diff = diffItems(snapshot([row('apple',2)]),snapshot([row('apple',1)],'r1'))
  assert.equal(bindChange(op('gain','apple'),diff,scope).error.code,'NO_CHANGE_MATCH')
  assert.equal(bindChange(op('show','unrelated knife'),diff,scope).error.code,'INVALID_OP')
})
test('exact beats substring; multiple substrings and unmatched candidates refuse', () => {
  const diff = diffItems(snapshot([]),snapshot([row('key'),row('bronze key')],'r1'))
  assert.equal(bindChange(op('gain','key'),diff,scope).item.name,'key')
  assert.equal(bindChange(op('gain','ke'),diff,scope).error.code,'AMBIGUOUS_ITEM')
  assert.equal(bindChange(op('gain','unknown'),diff,scope).error.code,'AMBIGUOUS_ITEM')
})
test('holder is required where mapped and cannot be inferred from exact name', () => {
  const diff = diffItems(snapshot([]),snapshot([row('key'),{...row('key',1,'other'),owner:'homura'}],'r1'))
  assert.equal(bindChange(op('gain','key'),diff,{scopeKey:'bag'}).error.code,'HOLDER_UNRESOLVED')
  assert.equal(bindChange(op('gain','key'),diff,{scopeKey:'bag',ownerKey:'sayaka'}).error.code,'NO_CHANGE_MATCH')
  assert.equal(bindChange(op('gain','key'),diff,scope).item.ownerKey,'mami')
  assert.equal(bindChange(op('gain','key'),diff,{...scope,scopeKey:'other-bag'}).error.code,'HOLDER_UNRESOLVED')
})
test('show uses prior positive inventory, never a unique different item or current gain', () => {
  const inventory = snapshot([row('怀表'),row('旧照片',0),row('礼盒御守',1)])
  assert.equal(bindShow(op('show','怀表'),inventory,scope).ok,true)
  assert.equal(bindShow(op('show','御守'),inventory,scope).ok,true)
  assert.equal(bindShow(op('show','旧照片'),inventory,scope).error.code,'ITEM_NOT_FOUND')
  assert.equal(bindShow(op('show','短刀'),snapshot([row('夜间通行凭证')]),scope).error.code,'ITEM_NOT_FOUND')
  assert.equal(bindShow(op('show','合影'),snapshot([row('致姐姐的蓝色小信')]),scope).error.code,'ITEM_NOT_FOUND')
})
test('show duplicate display names with distinct stable IDs refuses', () => {
  assert.equal(bindShow(op('show','key'),snapshot([row('key',1,'id-a'),row('key',1,'id-b')]),scope).error.code,'AMBIGUOUS_ITEM')
})
test('unknown inventory, absent mapping and malformed identity do not become empty', () => {
  for (const options of [{resolved:{source:'default'}},{resolved:{status:'missing'}},{resolved:{variable:{source:'helper-chat'}}},{pinned:{complete:false}},{pinned:{committed:false}}]) {
    const inventory = snapshot([], 'r0', options)
    assert.equal(inventory.complete,false)
    assert.equal(bindShow(op('show','key'),inventory,scope).error.code,'INVENTORY_UNAVAILABLE')
    assert.equal(diffItems(inventory,snapshot([row('key')],'r1')).ok,false)
  }
  assert.equal(snapshot([row('key'),row('key')]).complete,false)
  assert.equal(snapshot([{name:'key',count:1}]).complete,false)
})
test('missing, strings, negative and nonfinite counts cannot manufacture a gain or show', () => {
  for (const value of [undefined,null,'2',-1,Infinity,NaN,1.5]) {
    const inventory = snapshot([{...row('key'),count:value}],'r1')
    assert.equal(inventory.items[0].count,null)
    assert.equal(diffItems(snapshot([]),inventory).changes.length,0)
    assert.equal(bindShow(op('show','key'),inventory,scope).ok,false)
  }
})
test('complete empty list is real absence; removed item keeps old MVU name and count', () => {
  const result = bindChange(op('lose','key'),diffItems(snapshot([row('old key',3,'stable')]),snapshot([],'r1')),scope)
  assert.equal(result.item.name,'old key')
  assert.equal(result.item.delta,3)
  assert.equal(result.item.remaining,0)
})
test('stable rename is not gain; ambiguous name-only replacement is not a transfer', () => {
  assert.equal(diffItems(snapshot([row('key',1,'stable')]),snapshot([row('new name',1,'stable')],'r1')).changes.length,0)
  const before = snapshot([{name:'key',count:1,owner:'mami'}]), after = snapshot([{name:'new name',count:1,owner:'mami'}],'r1')
  assert.equal(diffItems(before,after).changes.length,0)
})
test('mapping/revision discontinuity refuses; net zero produces no event', () => {
  const before = snapshot([row('key')])
  for (const pinned of [{previousRevision:'other'},{mappingKey:'changed'},{revision:'r0'}]) {
    assert.equal(diffItems(before,snapshot([row('key',2)],'r1',{pinned})).ok,false)
  }
  assert.equal(diffItems(before,snapshot([row('key')],'r1')).changes.length,0)
})
test('explicit noncounted membership never displays a synthetic count', () => {
  const mapping = {counted:false}
  const diff = diffItems(snapshot([],'r0',{mapping}),snapshot([row('letter')],'r1',{mapping}))
  assert.equal(bindChange(op('gain','letter'),diff,scope).item.delta,null)
  assert.equal(bindShow(op('show','letter'),snapshot([row('letter',null)],'r0',{mapping}),scope).ok,true)
})
test('normalization is NFKC, case and whitespace only', () => {
  assert.equal(bindShow(op('show','  brass   key '),snapshot([row('ＢＲＡＳＳ KEY')]),scope).strategy,'S2-exact')
})
test('registry exposes Chinese structured inventory fields and static auto fallback', () => {
  const raw = {character_book:{entries:[{comment:'initvar',content:'{"inventory": [{"name":"Key","count":1}]}'}]}}
  const provider = cardVariableRegistry.list({raw,context:{packs:[{manifest:{id:'items-pack',assets:[{kind:'widgets',id:'items',enabled:true}]},widgets:{items:{runtime:'items'}}}],allowedPackIds:['items-pack']},sources:{mvu:{available:true,value:{inventory:[]}}}}).find(p => p.id === 'items')
  assert.equal(provider.slots[0].source,'auto')
  assert.equal(provider.slots[0].label,'背包')
  assert.equal(provider.slots[0].fieldMapping.name.label,'名称')
  assert.equal(provider.slots[0].active,true)
})
test('strict op validation and bounded S4; off costs zero bytes', () => {
  assert.equal(validateItemPlay({...op('gain','key'),count:1},[2]).error.code,'INVALID_OP')
  assert.equal(validateItemPlay(op('gain','key',8),[2]).error.code,'INVALID_ANCHOR')
  assert.equal(validateItemPlay(op('gain','钥'.repeat(65)),[2]).error.code,'INVALID_OP')
  const inventory = snapshot(Array.from({length:20},(_,i) => row('长物品名称'.repeat(8)+i)))
  assert.equal(itemInventoryPrompt(inventory,scope), '')
  assert.equal(itemInventoryPrompt(inventory,scope,{enabled:false,s4:true}), '')
  const prompt = itemInventoryPrompt(inventory,scope,{enabled:true,s4:true})
  assert.ok(Buffer.byteLength(prompt) <= 1024)
  assert.ok(JSON.parse(prompt).inventory.length <= 12)
  assert.ok(JSON.parse(prompt).inventory.every(name => inventory.items.some(item => item.name === name)))
  assert.ok(Buffer.byteLength(JSON.stringify(itemPlaySchema)) < 512)
})

test('browser-safe byte length works without global Buffer', () => {
  const saved = globalThis.Buffer
  globalThis.Buffer = undefined
  try {
    assert.equal(validateItemPlay(op('gain','黄铜钥匙',2),[2]).ok,true)
    assert.equal(validateItemPlay(op('gain','钥'.repeat(65),2),[2]).error.code,'INVALID_OP')
    const inventory = snapshot([row('黄铜钥匙'),row('怀表')])
    const prompt = itemInventoryPrompt(inventory,scope,{enabled:true,s4:true})
    assert.deepEqual(JSON.parse(prompt),{inventory:['黄铜钥匙','怀表']})
  } finally {
    globalThis.Buffer = saved
  }
})

test('empty or missing scope and blank scopeKey refuse without throwing', () => {
  const inventory = snapshot([row('key')])
  assert.equal(bindShow(op('show','key'),inventory,null).error.code,'HOLDER_UNRESOLVED')
  assert.equal(bindShow(op('show','key'),inventory,undefined).error.code,'HOLDER_UNRESOLVED')
  const blankScopeInventory = {...inventory,scopeKey:''}
  assert.equal(bindShow(op('show','key'),blankScopeInventory,{scopeKey:'',ownerKey:'mami'}).error.code,'HOLDER_UNRESOLVED')
  const undefinedScopeInventory = {...inventory,scopeKey:undefined}
  assert.equal(bindShow(op('show','key'),undefinedScopeInventory,undefined).error.code,'HOLDER_UNRESOLVED')
})

test('blank or whitespace-only item names never false-match or enter S4 prompt', () => {
  const base = snapshot([row('key')])
  const poisoned = {...base,items:[{...base.items[0],name:'   ',itemKey:'blank'},base.items[0]]}
  assert.equal(bindShow(op('show','unrelated'),poisoned,scope).error.code,'ITEM_NOT_FOUND')
  assert.equal(bindShow(op('show','key'),poisoned,scope).item.name,'key')
  const prompt = itemInventoryPrompt(poisoned,scope,{enabled:true,s4:true})
  assert.deepEqual(JSON.parse(prompt),{inventory:['key']})
  const blankOnlyChange = {ok:true,beforeRevision:1,afterRevision:2,mappingKey:base.mappingKey,scopeKey:scope.scopeKey,ownerMapped:false,
    changes:[{action:'gain',name:'   ',stableId:'blank-id',itemKey:'blank',counted:true,delta:1,remaining:1}]}
  const refused = bindChange(op('gain','unrelated'),blankOnlyChange,scope)
  assert.equal(refused.error.code,'NO_CHANGE_MATCH')
  assert.equal(refused.error.candidates,undefined)
  const mixedChange = {...blankOnlyChange,changes:[...blankOnlyChange.changes,
    {action:'gain',name:'旧楼正门黄铜钥匙',stableId:'k1',itemKey:'k1',counted:true,delta:1,remaining:1}]}
  const bound = bindChange(op('gain','木牌'),mixedChange,scope)
  assert.equal(bound.ok,true)
  assert.equal(bound.strategy,'S3-single')
  assert.equal(bound.item.name,'旧楼正门黄铜钥匙')
})

test('validateItemPlay handles reordered keys, non-integer/BigInt at, and non-array anchors safely', () => {
  assert.equal(validateItemPlay({at:2,name:'key',action:'gain',op:'item.play'},[2]).ok,true)
  assert.equal(validateItemPlay(op('gain','key',2),null).error.code,'INVALID_ANCHOR')
  assert.equal(validateItemPlay(op('gain','key',2),'2').error.code,'INVALID_ANCHOR')
  assert.equal(validateItemPlay(op('gain','key',2n),[2]).error.code,'INVALID_ANCHOR')
  assert.equal(validateItemPlay(op('gain','key',1.5),[1.5]).error.code,'INVALID_ANCHOR')
})

test('oversized item name skipped by budget does not hide a shorter normalized duplicate', () => {
  const padded = ' '.repeat(1024) + 'key'
  const inventory = snapshot([row(padded,1,'long'),row('key',1,'short')])
  assert.deepEqual(JSON.parse(itemInventoryPrompt(inventory,scope,{enabled:true,s4:true})),{inventory:['key']})
})
