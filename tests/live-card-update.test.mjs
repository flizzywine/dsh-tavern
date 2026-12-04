import test from 'node:test'
import assert from 'node:assert/strict'
import {createLiveCardUpdate, migrateCardSnapshots, migrationsAtStart, validateStateMigrations} from '../tavern-plugin/lib/domain/live-card-update.js'
import {generateSchema} from '../tavern-plugin/lib/domain/mvu-schema.generated.js'
import {captureStageTarget} from '../tavern-plugin/lib/domain/stage-incremental.js'
import {assetPackDigest} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-asset-pack-catalogue.js'
import {createStageDirector} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-director.js'

const card = state => ({name:'测试',first_mes:`<initvar>${JSON.stringify(state)}</initvar>`,extensions:{}})
const snapshot = state => ({stat_data:structuredClone(state),schema:generateSchema(structuredClone(state)),initialized_lorebooks:{test:true}})
function chat(definition, state) {
  const variables = snapshot(state)
  return {id:'test',mvu:{enabled:true},cardDefinitionSnapshot:definition,
    messages:[{greeting:true,swipeId:0,variables:[variables]}],
    timeline:[{variables:structuredClone(variables)}],rollbackUndo:{variables:structuredClone(variables)}}
}

test('card update aligns current and rollback states: new fields come in, earned values and fields the card dropped stay', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const old = {角色:{体力:100,旧字段:0},记录:[], 'a/b':{'~old':0}}
    const next = {角色:{体力:20,金币:5},记录:[], 'a/b':{新增:1}}
    const original = chat(card(old),{角色:{体力:73,旧字段:9,动态:42},记录:['已完成'], 'a/b':{'~old':8}})
    const before = structuredClone(original)
    const updated = await runtime.prepare(original,card(next),original)
    for (const value of [updated.messages[0].variables[0],updated.timeline[0].variables,updated.rollbackUndo.variables]) {
      // Only the card's own steps say what goes: a field its new initial variables no longer list stays as played.
      assert.deepEqual(value.stat_data,{角色:{体力:73,金币:5,旧字段:9,动态:42},记录:['已完成'],'a/b':{'~old':8,新增:1}})
      assert.equal(value.schema.properties.角色.properties.金币.type,'number')
      assert.deepEqual(value.initialized_lorebooks,{test:true})
      assert.deepEqual(value.display_data,value.stat_data)
      assert.deepEqual(value.delta_data,{})
    }
    assert.deepEqual(original,before)
    updated.cardDefinitionSnapshot=card(next)
    assert.deepEqual(await runtime.prepare(updated,card(next),updated),updated)
  } finally {runtime.dispose()}
})

// 11-30: a game started on an opening with a character in the scene, who left in play; a later card or world book edit
// brought her back with her opening clothes. A field the game's last initial variables had and the save lacks stays out.
test('a card update fills only the fields this version added: one removed in play does not come back', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const opening = {在场人物:{美树沙耶香:{当前服装:'校服',外观描写:'待初始化'}},世界:{天数:1}}
    const played = {在场人物:{鹿目圆:{当前服装:'私服',外观描写:'短发'}},世界:{天数:9}}
    const game = {...chat(card(opening),played),cardStateDefaults:structuredClone(opening)}
    // Only the world book or the text changed: the save stays as played.
    const same = await runtime.prepare(game,card(opening))
    for (const value of [same.messages[0].variables[0],same.timeline[0].variables,same.rollbackUndo.variables]) assert.deepEqual(value.stat_data,played)
    // The next version adds a field: it comes in, the character who left stays out.
    const next = await runtime.prepare(same,card({...opening,世界:{天数:1,天气:'晴'}}))
    assert.deepEqual(next.timeline[0].variables.stat_data,{在场人物:{鹿目圆:{当前服装:'私服',外观描写:'短发'}},世界:{天数:9,天气:'晴'}})
    // A new entry of a collection the card already had comes in too.
    const more = await runtime.prepare(next,card({...opening,世界:{天数:1,天气:'晴'},在场人物:{...opening.在场人物,佐仓杏子:{当前服装:'私服'}}}))
    assert.deepEqual(Object.keys(more.timeline[0].variables.stat_data.在场人物).sort(),['佐仓杏子','鹿目圆'].sort())
  } finally {runtime.dispose()}
})

test('a value map renames exact values in every snapshot, so regenerating or switching branch keeps the new value, and runs once', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const before = {特工:{现实:'日程过载',现实设定:'日程过载的大学生'},任务:{结局:'已中和',档案:{1:{结局:'已中和'},2:{结局:'已捕获'}},历次:[{结局:'已中和'}]},备注:'日程过载'}
    const after = {特工:{现实:'日程爆满',现实设定:'日程过载的大学生'},任务:{结局:'已处置',档案:{1:{结局:'已处置'},2:{结局:'已捕获'}},历次:[{结局:'已处置'}]},备注:'日程过载'}
    const oldDefaults = {特工:{现实:'日程过载',现实设定:''},任务:{结局:'',档案:{},历次:[]},备注:''}
    const next = card({...oldDefaults,特工:{现实:'日程爆满',现实设定:''}})
    next.extensions = {dsh_tavern:{stateMigrations:[{id:'terms-r1',operations:[
      {op:'map',path:'/特工/现实',values:{'日程过载':'日程爆满'}},
      {op:'map',path:'/任务/结局',values:{'已中和':'已处置'}},
      {op:'map',path:'/任务/*/*/结局',values:{'已中和':'已处置'}}
    ]}]}}
    // Two rounds, the latest with two swipes; a checkpoint on another branch and undo data hold older copies.
    const game = {id:'test',mvu:{enabled:true},cardDefinitionSnapshot:card(oldDefaults),messages:[
      {greeting:true,swipeId:0,variables:[snapshot(oldDefaults)]},
      {role:'assistant',turn:2,variables:[snapshot(before)]},
      {role:'assistant',turn:3,swipeId:1,variables:[snapshot(before),snapshot(before)]}
    ],timeline:[{branchId:'branch-2',variables:snapshot(before)}],rollbackUndo:{variables:snapshot(before)}}
    const updated = await runtime.prepare(game,next,game)
    const states = [updated.messages[1].variables[0],...updated.messages[2].variables,updated.timeline[0].variables,updated.rollbackUndo.variables]
    for (const value of states) {
      assert.deepEqual(value.stat_data,after,'only exact values on the declared paths change')
      assert.deepEqual(value.display_data,after)
    }
    assert.equal(updated.messages[0].variables[0].stat_data.特工.现实,'日程爆满')
    assert.equal(game.messages[2].variables[0].stat_data.特工.现实,'日程过载','the game before the update is not changed')
    // Loading again, even after a later card edit, leaves the migrated save as it is.
    updated.cardDefinitionSnapshot = next
    assert.deepEqual(await runtime.prepare(updated,next,updated),updated)
    const later = {...next,first_mes:next.first_mes.replace('"备注":""','"备注":"","新增":1')}
    const again = await runtime.prepare(updated,later,updated)
    assert.deepEqual(again.messages[2].variables[1].stat_data,{...after,新增:1})
  } finally {runtime.dispose()}
})

test('a value map must name old and new strings, and a new value cannot be an old one; an update leaves such a step undone', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const state = {a:'x'}
    for (const [values, message] of [[{},/取值映射 values/],[{x:1},/取值映射 values/],[{x:'y',y:'z'},/新值不能同时是旧值：y/]]) {
      const plans = [{id:'m',operations:[{op:'map',path:'/a',values}]}]
      assert.throws(() => validateStateMigrations(plans), message)
      const updated = await runtime.prepare(chat(card(state),state),{...card(state),extensions:{dsh_tavern:{stateMigrations:plans}}})
      assert.deepEqual(updated.messages[0].variables[0].stat_data,{a:'x'})
      assert.equal(updated.messages[0].variables[0].dshCardMigrations,undefined,'not recorded as run')
    }
  } finally {runtime.dispose()}
})

// 11-28: a card whose steps carried party-v1 while its opening's <initvar> still had the old shape moved the player's
// sheet into /特工表 and then lost it to an inferred removal. An update now does only what the card's steps say.
test('a move into a field the new initial variables lack keeps the moved data there; the fixed card ends where a right card would', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const old = {特工:{姓名:'',嘉奖:0},机构:{散逸端:0}}, played = {特工:{姓名:'高坂月',嘉奖:16},机构:{散逸端:9}}
    const party = {id:'party-v1',operations:[{op:'move',from:'/特工',path:'/特工表/玩家'}]}
    const fixedShape = {特工表:{玩家:{姓名:'',嘉奖:0}},机构:{散逸端:0}}
    const stale = {...card(old),extensions:{dsh_tavern:{stateMigrations:[party]}}}
    const game = chat(card(old),played)
    const staleOnce = await runtime.prepare(game,stale)
    for (const value of [staleOnce.messages[0].variables[0],staleOnce.timeline[0].variables,staleOnce.rollbackUndo.variables])
      assert.deepEqual(value.stat_data,{特工:{姓名:'',嘉奖:0},机构:{散逸端:9},特工表:{玩家:{姓名:'高坂月',嘉奖:16}}},
        'the sheet is where the step put it; the stale shape adds a blank one')
    // The author fixes the opening and says the blank leftover goes; the save ends as one right update leaves it.
    const fixed = {...card(fixedShape),extensions:{dsh_tavern:{stateMigrations:[party,{id:'drop-blank',operations:[{op:'remove',path:'/特工'}]}]}}}
    const direct = await runtime.prepare(game,fixed)
    const later = await runtime.prepare(staleOnce,fixed)
    for (const updated of [direct,later]) assert.deepEqual(updated.messages[0].variables[0].stat_data,{特工表:{玩家:{姓名:'高坂月',嘉奖:16}},机构:{散逸端:9}})
  } finally {runtime.dispose()}
})

test('a migration path may name the player as {{user}}: the game\'s user name, as the opening\'s <initvar> reads it; it runs once', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const old = {特工表:{玩家:{嘉奖:0}}}, played = {特工表:{玩家:{嘉奖:57},樱羽艾玛:{嘉奖:3}}}
    const next = {...card({特工:{'{{user}}':{嘉奖:0}}}),extensions:{dsh_tavern:{stateMigrations:[{id:'flatten',operations:[
      {op:'move',from:'/特工表',path:'/特工'},{op:'move',from:'/特工/玩家',path:'/特工/{{user}}'}]}]}}}
    const game = {...chat(card(old),played),macroState:{userName:'高坂月'}}
    const updated = await runtime.prepare(game,next,game)
    for (const value of [updated.messages[0].variables[0],updated.timeline[0].variables,updated.rollbackUndo.variables])
      assert.deepEqual(value.stat_data,{特工:{高坂月:{嘉奖:57},樱羽艾玛:{嘉奖:3}}})
    updated.cardDefinitionSnapshot = next
    assert.deepEqual(await runtime.prepare(updated,next,updated),updated)
  } finally {runtime.dispose()}
})

// A game started on a card that already carries migrations has their result as its opening: the next card update runs
// only migrations added after it started, not the old ones over variables that never had the old shape.
test('a game made on a card with migrations runs only the ones added after it started', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const flatten = {id:'flatten',operations:[{op:'move',from:'/特工',path:'/特工/{{user}}'},{op:'move',from:'/特工/玩家',path:'/特工/{{user}}'}]}
    const shape = {特工:{'{{user}}':{嘉奖:0}},阶段:'旧'}
    const started = {...card(shape),extensions:{dsh_tavern:{stateMigrations:[flatten]}}}
    const later = {...card(shape),extensions:{dsh_tavern:{stateMigrations:[flatten,{id:'phase',operations:[{op:'map',path:'/阶段',values:{旧:'新'}}]}]}}}
    for (const user of ['高坂月','玩家']) {
      const game = {...chat(started,{特工:{[user]:{嘉奖:5}},阶段:'旧'}),macroState:{userName:user},cardStateMigrationIds:['flatten'],cardStateMigrationsAtStart:migrationsAtStart(started)}
      const updated = await runtime.prepare(game,later,game)
      for (const value of [updated.messages[0].variables[0],updated.timeline[0].variables,updated.rollbackUndo.variables])
        assert.deepEqual(value.stat_data,{特工:{[user]:{嘉奖:5}},阶段:'新'},user)
      assert.deepEqual(updated.cardStateMigrationIds,['flatten','phase'])
    }
  } finally {runtime.dispose()}
})

test('a migrated save lists its keys in the order of the card\'s initial variables, the ones play added after', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const played = {特工:{玩家:{嘉奖:5,姓名:'月',资质保证:{专注:1}}},阶段:3}
    const next = {...card({特工:{'{{user}}':{是否面谈完成:false,当前资质保证:{专注:0},嘉奖:0}},游戏进程:{阶段:'晨会'}}),extensions:{dsh_tavern:{stateMigrations:[{id:'order',operations:[
      {op:'move',from:'/特工/玩家',path:'/特工/{{user}}'},{op:'remove',path:'/特工/{{user}}/姓名'},{op:'move',from:'/特工/{{user}}/资质保证',path:'/特工/{{user}}/当前资质保证'},
      {op:'move',from:'/阶段',path:'/游戏进程/阶段'},{op:'convert',path:'/游戏进程/阶段',type:'string'},{op:'map',path:'/游戏进程/阶段',values:{3:'工作与生活'}}]}]}}}
    const game = {...chat(card({特工:{玩家:{嘉奖:0}},阶段:0}),{...played,特工:{...played.特工,樱羽艾玛:{嘉奖:3}}}),macroState:{userName:'高坂月'}}
    const updated = await runtime.prepare(game,next,game)
    const data = updated.messages[0].variables[0].stat_data
    assert.deepEqual(Object.keys(data.特工), ['高坂月', '樱羽艾玛'])
    assert.deepEqual(Object.keys(data.特工.高坂月), ['是否面谈完成', '当前资质保证', '嘉奖'])
    assert.deepEqual(data.游戏进程, {阶段:'工作与生活'})
  } finally {runtime.dispose()}
})

test('a * in a migration path runs it for every key that matches: every agent, every ability; text around a * splits a key', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const played = {特工:{玩家:{成长:{已练习:{近路:true},为人所知:{'近路｜我看到的样子。':2,'云台｜飞走。':1}}},樱羽艾玛:{成长:{已练习:{低语:true},为人所知:{}}}},
      额外申领物:{线仔:{价格:6,英文:'Threadlings',职能格:0}}}
    const next = {...card({特工:{'{{user}}':{异常成长:{异常能力:{}}}},额外申领物:{}}),extensions:{dsh_tavern:{stateMigrations:[{id:'glob',operations:[
      {op:'move',from:'/特工/玩家',path:'/特工/{{user}}'},
      {op:'move',from:'/特工/*/成长/已练习/*',path:'/特工/*/异常成长/异常能力/*/是否已练习'},
      {op:'move',from:'/特工/*/成长/为人所知/*｜*',path:'/特工/*/异常成长/异常能力/*/为人所知/*'},
      {op:'remove',path:'/特工/*/成长'},
      {op:'remove',path:'/额外申领物/*/英文'},{op:'move',from:'/额外申领物/*/职能格',path:'/额外申领物/*/开放所需职能进度'}]}]}}}
    const game = {...chat(card({特工:{玩家:{}},额外申领物:{}}),played),macroState:{userName:'高坂月'}}
    const data = (await runtime.prepare(game,next,game)).messages[0].variables[0].stat_data
    assert.deepEqual(data.特工.高坂月.异常成长.异常能力, {近路:{是否已练习:true,为人所知:{'我看到的样子。':2}},云台:{为人所知:{'飞走。':1}}})
    assert.deepEqual(data.特工.樱羽艾玛, {异常成长:{异常能力:{低语:{是否已练习:true}}}}, 'a colleague\'s page moves the same way')
    assert.deepEqual(data.额外申领物, {线仔:{价格:6,开放所需职能进度:0}})
  } finally {runtime.dispose()}
  assert.throws(() => validateStateMigrations([{id:'x',operations:[{op:'move',from:'/a/*',path:'/b'}]}]), /\* 要一一对应/)
})

test('an add writes a page the save lacks, for each agent whose field equals when.equals, and keeps a page it has', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const page = {是否已练习:false,为人所知:{}}
    const played = {特工:{高坂月:{异常:'流形',异常成长:{异常能力:{近路:{是否已练习:true}}}},樱羽艾玛:{异常:'低语',异常成长:{异常能力:{}}},二阶堂希罗:{异常:''}}}
    const next = {...card({特工:{'{{user}}':{异常:'',异常成长:{异常能力:{}}}}}),extensions:{dsh_tavern:{stateMigrations:[{id:'pages',operations:[
      ...['近路','云台'].map(name => ({op:'add',path:'/特工/*/异常成长/异常能力/' + name,value:page,when:{path:'/特工/*/异常',equals:'流形'}})),
      {op:'add',path:'/特工/*/异常成长/异常能力/回声',value:page,when:{path:'/特工/*/异常',equals:'低语'}},
      {op:'add',path:'/特工/{{user}}/备注',value:'',when:{path:'/特工/{{user}}/异常',equals:'流形'}}]}]}}}
    const game = {...chat(card({特工:{}}),played),macroState:{userName:'高坂月'}}
    const updated = await runtime.prepare(game,next,game)
    const data = updated.messages[0].variables[0].stat_data
    assert.deepEqual(data.特工.高坂月.异常成长.异常能力, {近路:{是否已练习:true},云台:page}, 'a page the save has stays as played')
    assert.deepEqual(data.特工.樱羽艾玛.异常成长.异常能力, {回声:page})
    assert.equal(data.特工.二阶堂希罗.异常成长, undefined, 'no anomaly yet, no pages')
    assert.equal(data.特工.高坂月.备注, '')
    updated.cardDefinitionSnapshot = next
    assert.deepEqual(await runtime.prepare(updated,next,updated),updated)
  } finally {runtime.dispose()}
  assert.throws(() => validateStateMigrations([{id:'x',operations:[{op:'add',path:'/a/*',value:1}]}]), /不能是 \*/)
  assert.throws(() => validateStateMigrations([{id:'x',operations:[{op:'add',path:'/a/*/b',value:1,when:{path:'/a/*/*/c',equals:1}}]}]), /when/)
})

// Every value a save holds is a token ("t" and a number, or a number) found once: after an update each token is still in
// every snapshot, unless the card's steps removed it (a "drop" token) - the check is the outcome, not a list of causes.
const leaves = (value, out = []) => {
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { if (key !== '$meta') leaves(child, out) }
  else out.push(String(value))
  return out
}
function assertKept(before, updated) {
  const tokens = leaves(before.messages[0].variables[0].stat_data).filter(token => /^(t|drop)/.test(token))
  const snapshots = [updated.messages[0].variables[0], updated.timeline[0].variables, updated.rollbackUndo.variables]
  for (const snapshot of snapshots) {
    const now = leaves(snapshot.stat_data)
    for (const token of tokens) assert.equal(now.includes(token), !token.startsWith('drop'), token + ' in ' + JSON.stringify(snapshot.stat_data))
  }
}
const withSteps = (shape, plans) => ({...card(shape), extensions: {dsh_tavern: {stateMigrations: plans}}})

test('an update keeps every value the card\'s steps do not remove, whatever shape the new card has', async () => {
  const runtime = createLiveCardUpdate()
  const cases = [
    ['a field the card dropped without a step', {旧:0,留:0}, {旧:'t1',留:'t2'}, withSteps({留:0,新:0}, [])],
    ['a renamed field without a step', {好感度:0}, {好感度:'t1'}, withSteps({好感:0}, [])],
    ['a type the card changed without a step', {阶段:'', 档案:{}}, {阶段:'t1', 档案:{甲:'t2'}}, withSteps({阶段:0, 档案:[]}, [])],
    ['a move into a target with progress', {a:0,b:0}, {a:'t1',b:'t2'}, withSteps({b:0}, [{id:'m',operations:[{op:'move',from:'/a',path:'/b'}]}])],
    ['a convert the value does not fit', {n:''}, {n:'t1'}, withSteps({n:0}, [{id:'c',operations:[{op:'convert',path:'/n',type:'number'}]}])],
    ['a meter with one half', {cur:0}, {cur:'t1'}, withSteps({hp:'0/0'}, [{id:'meter',operations:[{op:'meter',current:'/cur',cap:'/cap',path:'/hp'}]}])],
    ['a meter whose target is taken', {cur:0,cap:0,hp:''}, {cur:7,cap:9,hp:'t1'}, withSteps({hp:''}, [{id:'meter',operations:[{op:'meter',current:'/cur',cap:'/cap',path:'/hp'}]}])],
    ['a path through a list', {列表:[]}, {列表:[{x:'t1'}]}, withSteps({列表:[]}, [{id:'l',operations:[{op:'move',from:'/列表/0/x',path:'/x'}]}])],
    ['a remove the card wrote', {旧:0,留:0}, {旧:'drop1',留:'t2'}, withSteps({留:0}, [{id:'r',operations:[{op:'remove',path:'/旧'}]}])],
    ['moves into a new collection, for every member', {特工:{玩家:{嘉奖:0}}}, {特工:{玩家:{嘉奖:'t1'},艾玛:{嘉奖:'t2'}}},
      withSteps({特工:{'{{user}}':{奖励:{嘉奖:0}}}}, [{id:'g',operations:[{op:'move',from:'/特工/玩家',path:'/特工/{{user}}'},{op:'move',from:'/特工/*/嘉奖',path:'/特工/*/奖励/嘉奖'}]}])]
  ]
  try {
    for (const [name, old, played, next] of cases) {
      const game = {...chat(card(old), played), macroState: {userName: '高坂月'}}
      const updated = await runtime.prepare(game, next)
      assert.doesNotThrow(() => assertKept(game, updated), name)
    }
  } finally {runtime.dispose()}
})

test('a move fills a target that still holds the card\'s initial value: a rename the card explains in a later version', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const game = chat(card({好感度:0}), {好感度:57})
    const renamed = await runtime.prepare(game, withSteps({好感:0}, []))
    assert.deepEqual(renamed.messages[0].variables[0].stat_data, {好感:0, 好感度:57}, 'the card did not say, so the old value stays where it was')
    const explained = await runtime.prepare(renamed, withSteps({好感:0}, [{id:'rename',operations:[{op:'move',from:'/好感度',path:'/好感'}]}]))
    assert.deepEqual(explained.messages[0].variables[0].stat_data, {好感:57})
  } finally {runtime.dispose()}
})

// The triangle-agency chain: party-v1 moved /特工 into /特工表 and flatten-v1 moved it back to /特工. A stale update left a
// blank /特工 (the initial value it filled in); the next update moves the sheet over it and ends as a direct update.
test('a step moves over a blank the previous update filled in, so a stale card and then the fixed one end as the fixed one alone', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const old = {特工:{姓名:'',嘉奖:0}}, game = chat(card(old), {特工:{姓名:'高坂月',嘉奖:57}})
    const party = {id:'party-v1',operations:[{op:'move',from:'/特工',path:'/特工表/玩家'}]}
    const flatten = {id:'flatten-v1',operations:[{op:'move',from:'/特工表',path:'/特工'}]}
    const fixed = withSteps({特工:{玩家:{姓名:'',嘉奖:0}}}, [party, flatten])
    const staleOnce = await runtime.prepare(game, withSteps(old, [party]))
    const direct = await runtime.prepare(game, fixed), later = await runtime.prepare(staleOnce, fixed)
    for (const updated of [direct, later]) assert.deepEqual(updated.messages[0].variables[0].stat_data, {特工:{玩家:{姓名:'高坂月',嘉奖:57}}})
  } finally {runtime.dispose()}
})

test('the steps run in order up to the first one that cannot be read; a card that fixes it runs the rest; a step that ran is not run again', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const shape = {乙:0,丙:0}, game = chat(card({甲:0}), {甲:3})
    const one = {id:'one',operations:[{op:'move',from:'/甲',path:'/乙'}]}, three = {id:'three',operations:[{op:'move',from:'/乙',path:'/丙'}]}
    const broken = await runtime.prepare(game, withSteps(shape, [one, {id:'two',operations:[{op:'map',path:'/乙',values:{}}]}, three]))
    assert.deepEqual(broken.messages[0].variables[0].stat_data, {乙:3,丙:0}, 'two cannot be read: three waits for it')
    assert.deepEqual(broken.cardStateMigrationIds, ['one'])
    const fixed = await runtime.prepare(broken, withSteps(shape, [one, {id:'two',operations:[]}, three]))
    assert.deepEqual(fixed.messages[0].variables[0].stat_data, {乙:0,丙:3})
    const edited = await runtime.prepare(fixed, withSteps(shape, [{...one, operations:[]}, {id:'two',operations:[]}, three]))
    assert.deepEqual(edited.messages[0].variables[0].stat_data, {乙:0,丙:3}, 'an edit of a step that ran changes nothing')
  } finally {runtime.dispose()}
})

test('a game without variable snapshots takes the update; a card whose initial variables cannot be read is not applied', async () => {
  const runtime = createLiveCardUpdate()
  try {
    const game = {id:'test',mvu:{enabled:true},messages:[{greeting:true,swipeId:0,text:'开场'}]}
    const updated = await runtime.prepare(game, withSteps({金币:0}, [{id:'m',operations:[{op:'remove',path:'/x'}]}]))
    assert.deepEqual(updated.messages, game.messages)
    await assert.rejects(runtime.prepare(chat(card({a:0}), {a:1}), {name:'测试',first_mes:'<initvar>[1, 2]</initvar>',extensions:{}}), /初始变量必须为对象/)
  } finally {runtime.dispose()}
})

// A round the stage directed, bound to its prefix (which holds the greeting) and chained to the previous record.
function directed(game, index, previous) {
  const target = {...captureStageTarget(game, index), predecessorDigest: previous?.digest || null}
  const binding = {cardRevision: 'r', target}
  const record = {format: 'asset-packs-v1', binding, baseline: {scene: 'meeting-room'}, entries: [{at: 1, ops: []}], end: {}}
  record.digest = assetPackDigest({binding, baseline: record.baseline, entries: record.entries, end: record.end})
  game.messages[index].stageDirectionAssetPacks = record
  return record
}

test('a card update that refreshes the opening <initvar> keeps every directed round on the stage', async t => {
  const greeting = state => `入职办公室没有窗。<initvar>${JSON.stringify(state)}</initvar>`
  const game = {id: 'chat-a', sessionId: 'session-a', cardPath: 'cards/a.json', timeline: {branchId: 'branch-1', revision: 4}, messages: [
    {role: 'assistant', greeting: true, turn: 1, swipeId: 0, text: greeting({嘉奖: 0}), sourceText: greeting({嘉奖: 0}), swipes: [greeting({嘉奖: 0})]},
    {role: 'user', turn: 2, text: '我叫林晓'},
    {role: 'assistant', turn: 2, text: '主管推了推眼镜。'},
    {role: 'user', turn: 3, text: '结算吧'},
    {role: 'assistant', turn: 3, text: '总经理转身坐了回来。'}
  ]}
  directed(game, 4, directed(game, 2, null))
  const runtime = createLiveCardUpdate(), director = createStageDirector({assets: {hasBindings: async () => true, subscribe: () => () => {}}})
  t.after(() => { runtime.dispose(); director.dispose() })
  const updated = await runtime.prepare(game, card({嘉奖: 0, 申领目录: {}}), game)
  assert.match(updated.messages[0].sourceText, /申领目录/, 'the opening carries the new initial state')
  assert.notEqual(captureStageTarget(updated, 2).prefixDigest, captureStageTarget(game, 2).prefixDigest)
  for (const turn of [2, 3]) {
    const direction = await director.get(updated, turn, null, {readOnly: true, generate: false})
    assert.equal(direction.status, 'done', 'round ' + turn + ' keeps its scene')
    assert.deepEqual(direction.record.baseline, {scene: 'meeting-room'})
  }
  assert.equal(game.messages[2].stageDirectionAssetPacks.binding.target.sourceKey, captureStageTarget(game, 2).sourceKey, 'the game before the update is not changed')
})
