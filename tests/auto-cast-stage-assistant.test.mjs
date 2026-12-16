// 选角 in the background settlement: its note, its tools (checked only there, errors back to the model), each decision
// written at once. Synthetic data only; ids differ from names.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createCastingSettlement, CASTING_TOOLS, roundStory } from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-cast-assistant.js'
import {cardLorePieces as lorePieces} from '../tavern-plugin/packages/dsh-tavern-stage/lib/card-stage.js'
import {castChanges, newSpeakers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-cast.js'
import {emptyAutoCastRecord, noteCasting, castDrawn} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-cast-queue.js'
import {AUTO_CAST_LEVELS} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-cast-priority.js'

const PACK = '11111111-1111-4111-8111-111111111111', OWN = '22222222-2222-4222-8222-222222222222', LIB = '33333333-3333-4333-8333-333333333333'
const rows = [{actorKey:'o1', ref:{packId:OWN, figureId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}, name:'水原焰·麻花辫', aliases:['眼镜焰'], enabled:true, figure:{voice:{voice:'v-homura'}}}]
const raw = {spec:'chara_card_v2', data:{name:'雾港', description:'故事发生在雾港市。\n\n护士是医院里的中年女性。', first_mes:'你醒了。',
  character_book:{entries:[{keys:['岩田杏子', '杏子'], comment:'岩田杏子', content:'红色长马尾，红瞳，常穿连帽衫和短裤，爱吃零食。'}]}}}
const speakers = [{name:'水原焰', aliases:[]}, {name:'护士', aliases:[]}, {name:'雪乃', aliases:[]}]
const YUKINO = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', OLD = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const library = {figures:[{packId:LIB, packName:'春物', revision:'lr1', ref:{packId:LIB, kind:'figures', figureId:YUKINO}, name:'雪之下雪乃', aliases:['雪乃'], voice:{voiceId:'v-yukino', name:'雪乃'}},
  {packId:LIB, packName:'旧包', revision:'lr1', ref:{packId:LIB, kind:'figures', figureId:OLD}, name:'雪乃（旧）', aliases:[], voice:null}],
  voices:[{packId:OWN, packName:'雾港', revision:'or1', voiceId:'v-homura', name:'焰', language:'ja', sound:'homura'}, {packId:LIB, packName:'通用', revision:'lr1', voiceId:'v-mid', name:'中年女声', language:'zh', guidance:'适合中年女性', sound:'mid'}]}

// A settlement's casting over a game: who waits, the card's people, the sounds in use; decide() records each decision (and
// takes a written voice's sound, as the cast read after a write does).
function casting({waiting = speakers, voices = true, search = async () => library, searchVoices, libraryVoices = async () => ({voices:[], more:0}), quotable = [], voiceKeys = ['homura'], on = true, voiceFrom = 'extra'} = {}) {
  const state = {waiting:waiting.map(row => ({...row, turns:[3]})), voiceKeys:new Set(voiceKeys), decided:[]}
  const settlement = createCastingSettlement({
    on:async () => on ? {voices} : null,
    context:async () => on ? {voices, voiceFrom, speakers:state.waiting, rows, voiceKeys:state.voiceKeys, quotable:async () => quotable} : null,
    decide:async (gameId, turn, name, decided) => {
      state.decided.push([name, decided]); state.waiting = state.waiting.filter(row => row.name !== name)
      for (const voice of Object.values(decided.voice)) state.voiceKeys.add([...(await libraryVoices('zh')).voices, ...(await libraryVoices('ja')).voices].find(row => row.voiceId === voice.from?.voiceId)?.sound)
      return null
    }, search, searchVoices, libraryVoices})
  const tool = name => settlement.tools.find(row => row.name === name)
  const call = async (name, args = {}) => JSON.parse(await tool(name).execute({gameId:'g', turn:3, arguments:args}))
  return {settlement, state, tool, call, decided:name => state.decided.find(([who]) => who === name)?.[1]}
}

test('the settlement offers the casting tools while 自动选角 is on, and settles a turn only when someone waits', async () => {
  assert.deepEqual(CASTING_TOOLS.map(tool => tool.name), ['cast_search_library', 'cast_search_voices', 'cast_list_voices', 'cast_figure'])
  const c = casting()
  assert.equal(await c.tool('cast_figure').enabledFor({gameId:'g'}), true)
  assert.equal(await c.tool('cast_list_voices').enabledFor({gameId:'g'}), true)
  assert.equal(await c.tool('cast_figure').wanted({gameId:'g', turn:3}), true, 'new speakers wait: the turn settles for them')
  assert.equal(c.tool('cast_search_library').wanted, undefined)
  const none = casting({waiting:[]})
  assert.equal(await none.tool('cast_figure').wanted({gameId:'g', turn:3}), false, 'nobody new: no settlement for the casting')
  assert.equal(await none.settlement.section({gameId:'g', turn:3}), '', 'and no note')
  assert.equal(await none.tool('cast_figure').enabledFor({gameId:'g'}), true, 'the tools stay: they sit in the cached tool list')
  const off = casting({on:false})
  assert.equal(await off.tool('cast_figure').enabledFor({gameId:'g'}), false)
  assert.equal(await off.tool('cast_figure').wanted({gameId:'g', turn:3}), false)
  assert.equal(await casting({voices:false}).tool('cast_list_voices').enabledFor({gameId:'g'}), false, '自动配音 off: no voice list')
})

test('the note names who waits, the card\'s people and the library\'s people of their names, in the rules\' tags', async () => {
  const text = await casting().settlement.section({gameId:'g', turn:3})
  assert.match(text, /^<auto_cast>/); assert.match(text, /<\/auto_cast>$/)
  assert.match(text, /cast_figure/, 'the rules')
  assert.match(text, /<waiting>\n待选角的新人物：水原焰、护士、雪乃\n本卡自动配声音。/)
  assert.match(text, /<card_cast>\n本卡已有人物：水原焰·麻花辫 \/ 眼镜焰\n/)
  assert.match(text, /"新人物":"雪乃"/); assert.match(text, new RegExp('"figureId":"' + YUKINO + '"'))
  assert.ok(text.length < 8000, 'within the host\'s section limit')
  assert.match(await casting({voices:false}).settlement.section({gameId:'g', turn:3}), /本卡不自动配声音/)
})

test('cast_figure checks each decision and answers errors the model can fix; a good one is written at once', async () => {
  const c = casting({libraryVoices:async language => ({voices:library.voices.filter(row => row.language === language), more:0})})
  assert.match((await c.call('cast_figure', {figure:'路人', existing:'眼镜焰'})).error, /水原焰、护士、雪乃/)
  assert.match((await c.call('cast_figure', {figure:'水原焰', existing:'焰'})).error, /水原焰·麻花辫/, 'the error names the existing figures')
  assert.match((await c.call('cast_figure', {figure:'护士', existing:'眼镜焰'})).error, /对不上.*新人物/, 'a figure whose names share nothing with the speaker is no other naming')
  assert.equal((await c.call('cast_figure', {figure:'水原焰', existing:'眼镜焰'})).ok, true)
  assert.deepEqual(c.decided('水原焰').same, {水原焰:rows[0].ref})
  // the note's library matches are shown rows: copyable by id without another search
  await c.settlement.section({gameId:'g', turn:3})
  assert.match((await c.call('cast_figure', {figure:'雪乃', copyPackId:LIB, copyFigureId:'x'})).error, /cast_search_library/)
  assert.equal((await c.call('cast_figure', {figure:'雪乃', copyPackId:LIB, copyFigureId:YUKINO})).ok, true)
  assert.deepEqual(c.decided('雪乃').copy, {雪乃:{source:{packId:LIB, figureId:YUKINO}, revision:'lr1'}})
  assert.match((await c.call('cast_figure', {figure:'护士', face:'圆脸短发', body:''})).error, /face 和 body/)
  assert.match((await c.call('cast_figure', {figure:'护士', face:'圆脸短发', body:'微胖', importance:'main'})).error, /importance/)
  assert.match((await c.call('cast_figure', {figure:'护士', face:'圆脸', body:'微胖', importance:'recurring'})).error, /heightCm/)
  assert.match((await c.call('cast_figure', {figure:'护士', face:'圆脸', body:'微胖', importance:'recurring', heightCm:0})).error, /heightCm/)
  assert.match((await c.call('cast_figure', {figure:'护士', about:'夜班护士', face:'圆脸短发', body:'微胖，白色护士服', heightCm:162, importance:'recurring', voicePackId:LIB, voiceId:'v-mid', voiceReason:'沉稳'})).error, /cast_list_voices/, 'a voice it was never shown')
  const listed = await c.call('cast_list_voices')
  assert.deepEqual(listed.voices, [{packId:LIB, voiceId:'v-mid', name:'中年女声', language:'zh', usage:'适合中年女性', pack:'通用', inUse:false}])
  assert.match((await c.call('cast_figure', {figure:'护士', about:'夜班护士', face:'圆脸短发', body:'微胖，白色护士服', heightCm:162, importance:'recurring', voicePackId:LIB, voiceId:'v-mid'})).error, /voiceReason/)
  const voiceReason = '说话平和的中年女声，适合耐心照料病人的护士'
  assert.deepEqual(await c.call('cast_figure', {figure:'护士', about:'夜班护士，照顾主角', face:'圆脸短发', body:'微胖', legs:'腿型匀称', upper:'白色护士服，护士帽', lower:'白色护士裙', shoes:'白色平底鞋', heightCm:162, importance:'recurring', voicePackId:LIB, voiceId:'v-mid', voiceReason}), {ok:true, voiceReason})
  assert.deepEqual(c.decided('护士'), {same:{}, copy:{}, appearance:{护士:{face:'圆脸短发', bodySFW:'微胖', lowerSFW:'腿型匀称', outfit:{upper:'白色护士服，护士帽', lower:'白色护士裙', shoes:'白色平底鞋'}}}, about:{护士:'夜班护士，照顾主角'}, heights:{护士:162}, importance:{护士:'recurring'},
    voice:{护士:{from:{packId:LIB, voiceId:'v-mid'}, revision:'lr1', selectionReason:voiceReason}}})
  assert.match((await c.call('cast_figure', {figure:'护士', existing:'眼镜焰'})).error, /现在没有待选角的新人物/, 'decided once')
  const searched = await casting().call('cast_search_library', {query:'雪乃'})
  assert.equal(searched.voices.find(row => row.voiceId === 'v-homura').inUse, true, 'a voice someone on the card speaks with is marked')
})

test('a refused write is the tool\'s answer: the speaker is asked again at the next settlement', async () => {
  const settlement = createCastingSettlement({on:async () => ({voices:false}), context:async () => ({voices:false, speakers:[{name:'护士', aliases:[]}], rows, voiceKeys:new Set(), quotable:async () => []}),
    decide:async () => 'ASSET_UNAVAILABLE', search:async () => library, libraryVoices:async () => ({voices:[]})})
  const reply = JSON.parse(await settlement.tools.find(row => row.name === 'cast_figure').execute({gameId:'g', turn:3, arguments:{figure:'护士', face:'圆脸', body:'护士服', heightCm:162, importance:'extra'}}))
  assert.equal(reply.ok, false); assert.match(reply.error, /ASSET_UNAVAILABLE.*下一轮/)
})

// 自动素材 › 自动配音 off: no voice is listed or can be assigned; the new person is created without one.
test('with 自动配音 off no voice is listed or taken', async () => {
  const c = casting({voices:false, libraryVoices:async () => ({voices:library.voices, more:0})})
  const searched = await c.call('cast_search_library', {query:'男'})
  assert.deepEqual(Object.keys(searched), ['ok', 'figures'], 'people only, no voices')
  assert.equal(searched.figures.length, 2)
  assert.equal((await c.call('cast_list_voices')).ok, false)
  assert.match((await c.call('cast_figure', {figure:'护士', face:'圆脸', body:'护士服', heightCm:162, importance:'extra', voicePackId:LIB, voiceId:'v-mid', voiceReason:'…'})).error, /本卡不自动配声音/)
  assert.deepEqual(await c.call('cast_figure', {figure:'护士', face:'圆脸', body:'护士服', heightCm:162, importance:'extra'}), {ok:true})
})

// 先定语言，再按语言挑声音（主人 11-22）: a new speaker speaks 中文 unless the data says otherwise, and is cast only with
// voices of its language; another language's voice is never relabelled to fill in. Library voices of one language each
// (the library filters by castLanguage); fallback = that language's 默认通用声音 (the pack 通用声音 points at), sharable.
const SYSTEM = 'p-system', IDOLS = '77777777-7777-4777-8777-777777777777', RINA = '88888888-8888-4888-8888-888888888888'
const catalogue = [
  {packId:SYSTEM, packName:'系统', revision:'r1', voiceId:'v-ja-male', name:'系统既有男声（日语）', language:'ja', sound:'ja-male', fallback:true},
  {packId:SYSTEM, packName:'系统', revision:'r1', voiceId:'v-zh-female', name:'系统既有年轻女声（中文）', language:'zh', sound:'zh-female', fallback:true},
  {packId:'p-general', packName:'通用角色', revision:'g1', voiceId:'v-zh-male', name:'通用中年男声（沉稳）', language:'zh', guidance:'成熟男性', sound:'zh-male'},
  {packId:'p-general', packName:'通用角色', revision:'g1', voiceId:'v-ja-girl', name:'元气少女（日语）', language:'ja', guidance:'活泼少女', sound:'ja-girl'}]
const byLanguage = async language => ({voices:catalogue.filter(row => row.language === language), more:0})
const created = (figure, extra = {}) => ({figure, face:'短发', body:'便服', heightCm:170, importance:'recurring', ...extra})

test('王城卫兵, a Chinese card\'s guard: 中文 without being told, so only 中文 voices are listed and a Japanese one is refused', async () => {
  const c = casting({waiting:[{name:'王城卫兵', aliases:[]}], libraryVoices:byLanguage, voiceKeys:[]})
  assert.deepEqual((await c.call('cast_list_voices')).voices.map(row => row.voiceId), ['v-zh-female', 'v-zh-male'], 'no language given: 中文')
  await c.call('cast_list_voices', {language:'ja'})
  assert.match((await c.call('cast_figure', created('王城卫兵', {voicePackId:SYSTEM, voiceId:'v-ja-male', voiceReason:'低沉稳重'}))).error, /说中文.*说日语.*只从中文的声音里挑/)
  assert.equal((await c.call('cast_figure', created('王城卫兵', {voicePackId:'p-general', voiceId:'v-zh-male', voiceReason:'低沉稳重，适合守门的卫兵'}))).ok, true)
  assert.deepEqual(castChanges([{name:'王城卫兵', aliases:[]}], c.decided('王城卫兵')).changes[0].voice, {from:{packId:'p-general', voiceId:'v-zh-male'}, selectionReason:'低沉稳重，适合守门的卫兵'}, 'the voice speaks its own language: nothing relabelled')
})

test('a person of a Japanese IP pack the library records with a Japanese voice speaks 日语, and gets a Japanese voice', async () => {
  const idol = {packId:IDOLS, packName:'City Choir', revision:'i1', ref:{packId:IDOLS, kind:'figures', figureId:RINA}, name:'星空凛', aliases:['凛'], voice:{voiceId:'v-rin', name:'凛', language:'ja'}}
  const plain = {...idol, ref:{...idol.ref, figureId:'99999999-9999-4999-8999-999999999999'}, name:'路人偶像', voice:null}
  const c = casting({waiting:[{name:'凛', aliases:[]}], libraryVoices:byLanguage, voiceKeys:[], search:async () => ({figures:[idol, plain], voices:[]})})
  await c.call('cast_search_library', {query:'凛'}); await c.call('cast_list_voices', {language:'ja'}); await c.call('cast_list_voices')
  assert.match((await c.call('cast_figure', created('凛', {language:'ja', voicePackId:'p-general', voiceId:'v-ja-girl', voiceReason:'活泼'}))).error, /给出依据/, 'no basis: 中文')
  assert.match((await c.call('cast_figure', created('凛', {language:'ja', languagePackId:IDOLS, languageFigureId:plain.ref.figureId}))).error, /没有声音/)
  assert.match((await c.call('cast_figure', created('凛', {language:'ja', languagePackId:IDOLS, languageFigureId:RINA, voicePackId:'p-general', voiceId:'v-zh-male', voiceReason:'沉稳'}))).error, /说日语.*说中文/)
  assert.equal((await c.call('cast_figure', created('凛', {language:'ja', languagePackId:IDOLS, languageFigureId:RINA, voicePackId:'p-general', voiceId:'v-ja-girl', voiceReason:'活泼爱笑，适合元气的少女'}))).ok, true)
  assert.equal(c.decided('凛').voice['凛'].from.voiceId, 'v-ja-girl')
})

test('a new speaker with no language in the data is 中文; a quote of the card that he speaks Japanese makes him 日语; that language\'s 默认通用声音 is shared once the others are taken', async () => {
  const quotable = lorePieces({spec:'chara_card_v2', data:{name:'港', character_book:{entries:[{keys:['汉斯'], comment:'汉斯', content:'商人汉斯来自德国，说一口流利的日语。'}]}}}).map(piece => piece.text)
  const c = casting({waiting:[{name:'新来的人', aliases:[]}, {name:'汉斯', aliases:[]}, {name:'哈罗德', aliases:[]}], libraryVoices:byLanguage, voiceKeys:['ja-girl'], quotable})
  await c.call('cast_list_voices', {language:'ja'}); await c.call('cast_list_voices')
  assert.match((await c.call('cast_figure', created('新来的人', {language:'ja', languageQuote:'他说日语'}))).error, /给出依据/, 'a quote the card does not hold is no basis')
  assert.equal((await c.call('cast_figure', created('汉斯', {language:'ja-JP', languageQuote:'说一口流利的日语', voicePackId:SYSTEM, voiceId:'v-ja-male', voiceReason:'沉稳的成年男声，适合走南闯北的商人'}))).ok, true)
  assert.equal((await c.call('cast_figure', created('哈罗德', {language:'ja', languageQuote:'说一口流利的日语', voicePackId:SYSTEM, voiceId:'v-ja-male', voiceReason:'沉稳的成年男声'}))).ok, true, 'a fallback voice is shared')
  assert.equal((await c.call('cast_figure', created('新来的人', {language:'zh', voicePackId:SYSTEM, voiceId:'v-zh-female', voiceReason:'清亮自然'}))).ok, true, '中文 written out is 中文')
  assert.deepEqual(Object.fromEntries(c.state.decided.map(([name, row]) => [name, row.voice[name].from.voiceId])), {汉斯:'v-ja-male', 哈罗德:'v-ja-male', 新来的人:'v-zh-female'})
})

// the one 生成策略 covers 自动配音 too: 节省 casts a voice of their own only for people who come back; a one-scene
// 路人 (extra) shares the language's 默认通用声音. 平衡 and 激进 cast everyone.
test('生成策略 节省 gives a 路人 the shared 默认通用声音, someone who comes back their own', async () => {
  assert.deepEqual(['saving', 'balanced', 'aggressive'].map(level => AUTO_CAST_LEVELS[level].voiceFrom), ['recurring', 'extra', 'extra'])
  const c = casting({waiting:[{name:'路人甲', aliases:[]}, {name:'老板', aliases:[]}], libraryVoices:byLanguage, voiceKeys:[], voiceFrom:AUTO_CAST_LEVELS.saving.voiceFrom})
  assert.match(await c.settlement.section({gameId:'g', turn:3}), /重要度为 extra 的新建人物不单独挑声音/, 'the note says so')
  await c.call('cast_list_voices')
  assert.match((await c.call('cast_figure', created('路人甲', {importance:'extra', voicePackId:'p-general', voiceId:'v-zh-male', voiceReason:'低沉'}))).error, /fallback 为 true 的默认通用声音/)
  assert.equal((await c.call('cast_figure', created('路人甲', {importance:'extra', voicePackId:SYSTEM, voiceId:'v-zh-female', voiceReason:'普通路人'}))).ok, true)
  assert.equal((await c.call('cast_figure', created('老板', {importance:'recurring', voicePackId:'p-general', voiceId:'v-zh-male', voiceReason:'沉稳的中年男声，适合店老板'}))).ok, true, 'someone who comes back is cast their own')
  const balanced = casting({waiting:[{name:'路人甲', aliases:[]}], libraryVoices:byLanguage, voiceKeys:[], voiceFrom:AUTO_CAST_LEVELS.balanced.voiceFrom})
  assert.doesNotMatch(await balanced.settlement.section({gameId:'g', turn:3}), /不单独挑声音/)
  await balanced.call('cast_list_voices')
  assert.equal((await balanced.call('cast_figure', created('路人甲', {importance:'extra', voicePackId:'p-general', voiceId:'v-zh-male', voiceReason:'低沉的中年男声'}))).ok, true, '平衡: a 路人 is cast their own')
})

test('a language with no 通用声音 leaves the speaker unvoiced and says so only in the receipt: no voice of another language fills in', async () => {
  const c = casting({waiting:[{name:'金秀妍', aliases:[]}], libraryVoices:byLanguage, voiceKeys:[], quotable:['金秀妍只会说韩语。']})
  const listed = await c.call('cast_list_voices', {language:'ko'})
  assert.deepEqual(listed.voices, []); assert.match(listed.note, /没有韩语的通用声音/)
  await c.call('cast_list_voices')
  assert.match((await c.call('cast_figure', created('金秀妍', {language:'ko', languageQuote:'只会说韩语', voicePackId:SYSTEM, voiceId:'v-zh-female', voiceReason:'清亮'}))).error, /说韩语.*说中文/)
  assert.deepEqual(await c.call('cast_figure', created('金秀妍', {language:'ko', languageQuote:'只会说韩语'})), {ok:true, unvoiced:'ko'})
  const [change] = castChanges([{name:'金秀妍', aliases:[]}], c.decided('金秀妍')).changes
  assert.equal(change.voice, undefined)
  assert.equal(change.value.description, undefined)
})

test('a new actor cannot take a sound already cast, through another pack either', async () => {
  const base = {packId:OWN, voiceId:'v-direct', revision:'r1', name:'干练女声', language:'zh', sound:'direct'}
  const copy = {...base, packId:LIB, voiceId:'copied'}
  const gentle = {...base, voiceId:'v-gentle', name:'温和女声', sound:'gentle'}
  const c = casting({waiting:[{name:'记者', aliases:[]}, {name:'老师', aliases:[]}], voiceKeys:[], libraryVoices:async language => ({voices:language === 'zh' ? [base, copy, gentle] : [], more:0})})
  await c.call('cast_list_voices')
  assert.equal((await c.call('cast_figure', created('记者', {voicePackId:OWN, voiceId:'v-direct', voiceReason:'说话利落，句子短'}))).ok, true)
  assert.deepEqual((await c.call('cast_list_voices')).voices.map(row => row.inUse), [true, true, false], 'the sound just cast is in use')
  assert.match((await c.call('cast_figure', created('老师', {voicePackId:LIB, voiceId:'copied', voiceReason:'表达平稳'}))).error, /已有人在用/)
  assert.equal((await c.call('cast_figure', created('老师', {voicePackId:OWN, voiceId:'v-gentle', voiceReason:'性格温和，说话轻声细语'}))).ok, true)
})

test('catalog candidates stay tied to this speaker; a selected English preset is written with its reason', async () => {
  const spec = {name:'Teacher',language:'en',defaultSource:'cast',sources:{cast:{kind:'preset',provider:'qwen',serviceId:'svc',voiceName:'Teacher'}}}
  const c = casting({waiting:[{name:'管理员'}],quotable:['只说英语'],searchVoices:async () => ({services:['svc'], candidates:[{id:'Teacher',service:'svc',name:'Teacher',language:'en',spec}]})})
  const found = await c.call('cast_search_voices',{figure:'管理员',language:'en'})
  const opts = {catalogKey:found.candidates[0].catalogKey, language:'en', languageQuote:'只说英语',voiceReason:'稳重的成年男声'}
  assert.equal((await c.call('cast_figure',created('管理员',opts))).ok,true)
  assert.deepEqual(castChanges([{name:'管理员'}],c.decided('管理员')).changes[0].voice,{spec,language:'en',selectionReason:opts.voiceReason})
})

test('the round story the casting reads: the player, then the reply, a line under its speaker', () => {
  assert.equal(roundStory({messages:[{role:'user', sourceText:'门里站着一个穿蓝色水手服的小女孩。'}]}, {paragraphs:[{kind:'markdown', text:'她赤着脚。'}, {kind:'line', name:'护士', text:'你醒了。'}]}),
    '玩家：门里站着一个穿蓝色水手服的小女孩。\n\n正文：她赤着脚。\n护士：你醒了。')
})

test('the decisions become writes: same is not created, a copy takes the speaker\'s name, a new figure brings its voice', () => {
  const decided = {same:{水原焰:rows[0].ref}, copy:{雪乃:{source:{packId:LIB, figureId:'e1'}, revision:'lr1'}}, appearance:{护士:{face:'圆脸', bodySFW:'护士服'}}, about:{护士:'夜班护士'}, voice:{护士:{from:{packId:LIB, voiceId:'v-mid'}, revision:'lr2', reason:'说话沉稳，适合这位耐心的中年护士'}}}
  const plan = castChanges(speakers, decided)
  assert.deepEqual(plan.changes, [{op:'create', kind:'figures', value:{name:'护士', aliases:[], description:'夜班护士'}, looks:{face:'圆脸', bodySFW:'护士服'}, voice:{from:{packId:LIB, voiceId:'v-mid'}}},
    {op:'copy', kind:'figures', source:{packId:LIB, figureId:'e1'}, patch:{name:'雪乃', aliases:[]}}])
  assert.deepEqual(plan.sources, [{packId:LIB, revision:'lr2'}, {packId:LIB, revision:'lr1'}])
  assert.deepEqual(plan.entries, [{name:'护士', copied:false, appearance:{face:'圆脸', bodySFW:'护士服'}}, {name:'雪乃', copied:true}])
  assert.deepEqual(castChanges(speakers, null).changes.map(change => change.value.name), ['水原焰', '护士', '雪乃'], 'no decision: every speaker is created as 自动建人物 would')
  const record = noteCasting(emptyAutoCastRecord(), [{...plan.entries[0], ref:{packId:PACK, figureId:'n1'}}, {...plan.entries[1], ref:{packId:PACK, figureId:'y1'}}], decided.same)
  assert.equal(castDrawn(record, {ref:{packId:PACK, figureId:'y1'}}), false, 'a copy is not drawn')
  assert.deepEqual(record.appearance, {[PACK + '/n1']:{face:'圆脸', bodySFW:'护士服'}})
  const body = {paragraphs:[{paragraphId:'p0', kind:'line', segment:{name:'水原焰', text:'……'}}, {paragraphId:'p1', kind:'line', segment:{name:'护士', text:'……'}}]}
  assert.deepEqual(newSpeakers(body, {rows}, record, null).map(row => row.name), ['护士'], 'a name found to be an existing figure is not asked about again')
})


test('cast scope ranks fitting local voices first, never fills local-only from cloud or an age-only mismatch', async () => {
  const {rankCastVoices} = await import('../tavern-plugin/packages/dsh-tavern-tts/lib/voice-search.js')
  const row = (id,local,tone) => ({local,provider:'fish-audio',service:local?'drama':'fish',item:{voiceId:id,name:id,languages:['en'],toneTags:['male','adult',tone]}})
  const rows = [row('archive',false,'calm'),row('local-reader',true,'steady'),row('clown',true,'playful')], profile = {names:['archive'],gender:'male',age:'adult',traits:['沉稳'],language:'en'}
  assert.deepEqual(rankCastVoices(rows,profile).map(v=>v.id),['local-reader','archive'])
  assert.deepEqual(rankCastVoices(rows,{...profile,scope:'local-only'}).map(v=>v.id),['local-reader'])
  assert.deepEqual(rankCastVoices(rows,{...profile,scope:'any'}).map(v=>v.id),['archive','local-reader'])
})
