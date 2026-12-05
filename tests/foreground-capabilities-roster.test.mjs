// The foreground prefix (speaker roster, dialogue format, mod rules) keeps its bytes between compactions: a changed prefix
// breaks the prompt cache and providers that sign thinking blocks (400 "Invalid signature in thinking block" on the next
// turn). Every change reaches that turn's tail as an update stating what was removed, changed or added; the next compaction
// rebuilds the prefix by the roster rule plus everything the model was told, and the updates fold back into it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createForegroundCapabilities,foregroundCapabilityInjection} from '../tavern-plugin/lib/domain/foreground-capabilities.js'
import {normalizeBubbleConfig} from '../tavern-plugin/lib/domain/dialogue-bubbles.js'
import {projectWorldBookTemplates} from '../tavern-plugin/lib/domain/worldbook-recall.js'
import {createForegroundWorldbook} from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import {projectVirtualWorldbookPrefix} from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import {inspectWorldBookDocument} from '../tavern-plugin/lib/domain/worldbook-resource.js'
import {createPlayWorldBook} from '../tavern-plugin/lib/domain/play-world-book.js'
import {createHash} from 'node:crypto'

const figure = (alias, name, recall = {mode:'keyword'}) => ({alias, name, ref:{packId:'pack_demo', figureId:alias}, recall, emotions:[{id:'calm', label:'平静'}]})
const book = () => ({view:{displayName:'Book', entries:[{ref:'normal', enabled:true, constant:true, content:'World', primaryKeys:[], secondaryKeys:[]}]}})
const runtime = {render:async text => ({ok:true, text})}
const project = (chat, worldBook) => projectWorldBookTemplates({chat, worldBook, runtime, includeConstants:true, card:{name:'Card'}})
const start = turn => ({type:'turn/start', data:{turn}})
const compact = id => [{type:'compaction/summary', data:{compactionId:id}}, {type:'user/message', surfaceOp:{op:'replace'}, data:{source:{compactionId:id}}}, {type:'compaction/end', data:{compactionId:id}}]
const DICE = {modId:'dsh.dice', fragmentId:'rules', name:'骰子规则', owner:'dsh.dice', model:'foreground', slot:'rules.after-core', text:'<dice_rules>\nCall tavern_roll for real uncertainty.\n</dice_rules>'}

// The session adapter's message for a turn's update (foreground-frame-session-adapter.js): content and trace record.
function tell(native, record) {
  const seq = native.events.length + 1
  native.events.push({seq, type:'user/message', data:{role:'user', content:[{type:'text', text:record.rendered}],
    source:{kind:'plugin:dsh-tavern', form:'foreground-capability-update', trace:{foregroundCapabilityUpdate:record}}}})
  native.surface.nodes.push(seq)
}

// A game whose card settings, mods and tools change between turns; turn(n) runs one foreground turn as prepare does.
function game(characters) {
  const g = {live:normalizeBubbleConfig({enabled:true, characters}), mods:[DICE], tools:['tavern_roll', 'skill'], writes:0}
  g.native = {events:[start(1)], surface:{nodes:[]}}
  g.chat = {id:'tail-game', sessionId:'tail-session', mode:'story', macroState:{userName:'玩家'}, messages:[]}
  g.owner = createForegroundCapabilities({session:() => g.native, readConfig:async () => g.live, render:project,
    save:async (_chat, snapshot) => { g.writes++; g.chat.foregroundCapabilities = structuredClone(snapshot) },
    modPrompts:async () => ({model:'foreground', sections:structuredClone(g.mods)}), tools:async () => [...g.tools]})
  g.turn = async (n, userText = '') => {
    if (n > 1 && g.native.events.findLast(event => event.type === 'turn/start').data.turn !== n) g.native.events.push(start(n))
    await g.owner.project(g.chat, book(), {userText})
    const update = await g.owner.update(g.chat, {userText})
    if (update.record) tell(g.native, update.record)
    g.chat.messages.push({role:'user', text:userText, turn:n}, {role:'assistant', text:userText, turn:n})
    return {prefix:JSON.stringify(foregroundCapabilityInjection(g.chat.foregroundCapabilities)), tail:update.text}
  }
  return g
}

// A worldbook's 对话气泡 entries as a game reads them (play-world-book.js): this card's own entry mirrors its settings and is
// never delivered; a format another card left in the book (an imported worldbook) is an ordinary constant only while this
// card neither turns bubbles on nor off. The stage running or not changes nothing.
test('the bubble format follows this card\'s bubble switch alone, never the stage', async () => {
  const cardPath = 'cards/import.json', key = path => createHash('sha256').update(path).digest('hex').slice(0, 24)
  const format = (content, cardKey, extra = {}) => ({content, constant:true, ...extra, extensions:{dsh_tavern_helper_extra:{forkDialogueBubbles:{version:1, cardKey}}}})
  const document = {entries:{0:{...format('<dialogue_format>Imported format for {{user}}</dialogue_format>', 'source-card'), uid:0},
    1:{...format('<dialogue_format>Own mirror for {{user}}</dialogue_format>', key(cardPath)), uid:1},
    2:{...format('<dialogue_format>Disabled</dialogue_format>', 'source-card', {disable:true}), uid:2},
    3:{content:'World', constant:true, uid:3}}}
  const chat = {id:'import', sessionId:'import', cardPath, macroState:{userName:'Alice'}, messages:[]}
  const read = bubbles => createPlayWorldBook({worldBooks:{bound:async () => ({view:inspectWorldBookDocument(structuredClone(document))})},
    poolEntries:async () => [], cardBubbles:async path => { assert.equal(path, cardPath); return bubbles }}).playWorldBook(chat, {name:'Card'})
  // No stage: its mods' part is absent, the format is the core's.
  const owner = config => createForegroundCapabilities({session:() => ({events:[start(1)]}), readConfig:async () => config, render:project,
    save:async () => {}, modPrompts:async () => undefined})
  const off = owner(normalizeBubbleConfig({enabled:false}))
  const prefix = async (bubbles, capabilities) => {
    const game = {...chat, id:'game-' + bubbles, sessionId:'game-' + bubbles}
    return projectVirtualWorldbookPrefix(await capabilities.project(game, await read(bubbles)), game).prefixContext
  }
  assert.equal(await prefix(null, off), 'World\n\n<dialogue_format>Imported format for Alice</dialogue_format>')
  assert.equal(await prefix('off', off), 'World', 'switched off on the card: no format, imported or own')
  const on = await prefix('on', owner(normalizeBubbleConfig({enabled:true, characters:[figure('aki', 'Aki', {mode:'constant'})], stage:{enabled:false}})))
  assert.match(on, /<dialogue_format>/)
  assert.match(on, /<speaker_roster>[\s\S]*Aki/)
  assert.doesNotMatch(on, /Imported format|Own mirror/)
  // Background requests read the game's book without the foreground capabilities: no format at all.
  assert.equal(projectVirtualWorldbookPrefix(await read('on'), chat).prefixContext, 'World')
  const native = createForegroundWorldbook({bound:async () => off.project(chat, await read(null)), runtime:async () => runtime, globalVariables:async () => ({})})
  const prepared = await native({chat, card:{name:'Card'}, userText:'Continue'})
  assert.equal(prepared.prefixContext, 'World\n\n<dialogue_format>Imported format for Alice</dialogue_format>')
  assert.equal(prepared.foregroundContext, '')
})
test('the prefix keeps its bytes across rounds while each kind of change reaches that turn tail once', async () => {
  const g = game([figure('actor_aki', 'Aki')])
  const first = await g.turn(1, 'Aki 推门进来。')
  assert.match(first.prefix, /\|Aki/)
  assert.match(first.prefix, /dice_rules/)
  assert.match(first.prefix, /The player is 玩家; the player's own lines use the name 玩家/)
  assert.equal(first.tail, '')
  // a speaker joins the card and the story
  g.live.characters.push(figure('actor_ben', 'Ben'))
  let round = await g.turn(2, 'Ben 也来了。')
  assert.equal(round.prefix, first.prefix)
  assert.match(round.tail, /^<foreground_capability_update>\n/)
  assert.match(round.tail, /<speaker_roster_addendum>[\s\S]*\|Ben/)
  assert.doesNotMatch(round.tail, /\|Aki/, 'only the change is sent')
  round = await g.turn(3, '两个人都走了。')
  assert.equal(round.prefix, first.prefix)
  assert.equal(round.tail, '', 'a change is told once; the history keeps it')
  // the dialogue format is edited
  g.live = normalizeBubbleConfig({...g.live, injection:{extra:'每句台词都不超过二十字。'}})
  round = await g.turn(4)
  assert.equal(round.prefix, first.prefix)
  assert.match(round.tail, /<dialogue_format_update>[\s\S]*每句台词都不超过二十字。/)
  assert.doesNotMatch(round.tail, /speaker_roster_addendum/)
  // a mod and its tool are switched off
  g.mods = []; g.tools = ['skill']
  round = await g.turn(5)
  assert.equal(round.prefix, first.prefix)
  assert.match(round.tail, /No longer in effect:\n- the mod rules "骰子规则"\n- the tool `tavern_roll`; calls to it are refused/)
  // and on again
  g.mods = [DICE]; g.tools = ['tavern_roll', 'skill']
  round = await g.turn(6)
  assert.match(round.tail, /<mod_rules_update>[\s\S]*Call tavern_roll/)
  assert.match(round.tail, /Tools now available: `tavern_roll`\./)
  // a speaker's settings change, then the speaker leaves the card
  g.live.characters[1] = {...g.live.characters[1], guidance:'说话很慢。', emotions:[{id:'calm', label:'平静'}, {id:'sad', label:'难过'}]}
  round = await g.turn(7)
  assert.match(round.tail, /\|Ben — 说话很慢。/)
  assert.match(round.tail, /Variants: 平静、难过/)
  g.live.characters = g.live.characters.filter(row => row.alias !== 'actor_ben')
  round = await g.turn(8)
  assert.match(round.tail, /- the speaker Ben/)
  assert.equal(round.prefix, first.prefix)
  assert.equal(g.writes, 1, 'the prefix was written once, at session start')
  g.chat.macroState.userName = '旅人'
  g.chat.foregroundCapabilities = { ...g.chat.foregroundCapabilities, stale: true }
  round = await g.turn(9, '继续前进。')
  assert.match(round.prefix, /The player is 旅人; the player's own lines use the name 旅人/)
  assert.doesNotMatch(round.prefix, /The player is 玩家/)
  assert.match(round.prefix, /\|Aki/)
  assert.equal(g.writes, 2)
  const steady = await g.turn(10, '继续前进。')
  assert.equal(steady.prefix, round.prefix)
  assert.equal(g.writes, 2, 'subsequent turns without rename keep exact prefix bytes')
})

test('what the live context holds decides the update: a rewound update is sent again; the preview writes nothing', async () => {
  const g = game([figure('actor_aki', 'Aki')])
  await g.turn(1, 'Aki 推门进来。')
  g.live.characters.push(figure('actor_ben', 'Ben'))
  const preview = await g.owner.preview(g.chat, {userText:'Ben 来了。'})
  assert.equal(preview.at(-1).key, 'capability-update')
  const sent = await g.turn(2, 'Ben 来了。')
  assert.equal(preview.at(-1).text, sent.tail)
  assert.equal((await g.owner.update(g.chat, {userText:'Ben 来了。'})).text, '', 'told once')
  assert.equal((await g.owner.preview(g.chat)).some(row => row.key === 'capability-update'), false)
  g.native.surface.nodes.pop()
  assert.equal((await g.owner.update(g.chat, {userText:'Ben 来了。'})).text, sent.tail, 'a rewound update is no longer seen, so it is told again')
  assert.equal(g.writes, 1)
})

test('a silent green stage actor gets the same handle as on a keyword hit, without recalling the rest of the pack', async () => {
  const actors=[figure('actor_aki','Aki',{mode:'constant'}),figure('actor_ben','Ben'),figure('actor_roz','Roz')]
  const stage=game(actors), mention=game(actors)
  stage.chat.messages.push({role:'assistant',text:'Silence.',stageDirectionAssetPacks:{end:{cast:['actor_ben']}}})
  const quiet=(await stage.turn(1)).prefix
  assert.equal(quiet,(await mention.turn(1,'Ben')).prefix)
  assert.match(quiet,/\|Aki/); assert.match(quiet,/\|Ben/); assert.doesNotMatch(quiet,/\|Roz/)
})

// owner 11-24: 正文1 / 名单（ABC）/ 正文2 / 正文3 / 追加名单（D）/ 正文4 / 正文5 / 追加名单（E）/ ---压缩--- / 名单（ABCDE）
test('compaction rebuilds the roster by the rule plus every speaker told this session, and the updates fold into it', async () => {
  const g = game(['A', 'B', 'C', 'D', 'E'].map(name => figure('actor_' + name.toLowerCase(), 'Hero' + name)))
  g.mods = []; g.tools = []
  const opening = await g.turn(1, 'HeroA、HeroB 和 HeroC 在门口。')
  const roster = text => ['A', 'B', 'C', 'D', 'E'].filter(name => text.includes('|Hero' + name)).join('')
  assert.equal(roster(opening.prefix), 'ABC')
  assert.equal((await g.turn(2, '他们继续走。')).tail, '')
  assert.equal(roster((await g.turn(3, 'HeroD 追了上来。')).tail), 'D')
  assert.equal((await g.turn(4, '天黑了。')).tail, '')
  assert.equal(roster((await g.turn(5, 'HeroE 在路边等着。')).tail), 'E')
  g.native.events.push(...compact('c1'))
  const rebuilt = await g.turn(6, '第二天早上。')
  assert.equal(roster(rebuilt.prefix), 'ABCDE')
  assert.equal(rebuilt.tail, '', 'nothing is pending after the rebuild')
  assert.equal(g.writes, 2)
  // A speaker that left the card before the compaction is not rebuilt into the roster.
  g.live.characters = g.live.characters.filter(row => row.alias !== 'actor_e')
  assert.match((await g.turn(7)).tail, /- the speaker HeroE/)
  g.native.events.push(...compact('c2'))
  assert.equal(roster((await g.turn(8)).prefix), 'ABCD')
})
