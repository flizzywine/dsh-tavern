// 画风: one chain 素材包 → 角色卡 → 配图插件.
import test from 'node:test'
import assert from 'node:assert/strict'
import {resolveGenStyle, readGenStyle, writeGenStyle, validateGenStyleValue, validateCarriedStyles} from '../tavern-plugin/packages/dsh-asset-library/src/asset-packs/gen-style.js'
import {validatePackManifest} from '../tavern-plugin/packages/dsh-asset-library/src/asset-packs/manifest.js'
import {createAssetGenStyle} from '../tavern-plugin/lib/domain/asset-generation-style.js'
import {cardAssetRawOperations} from '../tavern-plugin/lib/domain/card-asset-bindings.js'
import {registerPromptPreset, withCardStyle, effectivePromptPreset, listPromptPresets} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import {createImageGenerator} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/model-provider.js'
import {syntheticPack} from './fixtures/asset-packs/pack.mjs'

const TRIANGLE = {id:'triangle-agency.style', name:'三角机构', independent:true, structure:{format:'auto', targets:[], blocks:[
  {kind:'scene', title:'画面描述', text:''},
  {kind:'style', title:'画风', text:'Triangle Agency house style'},
  {kind:'style', title:'画风 · 场景', usage:'scene', text:'framed like a comic panel'},
  {kind:'style', title:'画风 · 空背景', usage:'background', text:'an empty Agency office'}]}}

test('the chain: request, the pack (its use, then 全部), the card only for its 自动素材 pack, then the plugin\'s choice', () => {
  const r = input => { const {id, from, layer} = resolveGenStyle(input); return [id, from, layer] }
  assert.deepEqual(r({use:'figure', plugin:'galgame-anime'}), ['galgame-anime', 'plugin', null], 'nothing set: the plugin')
  assert.deepEqual(r({use:'figure', plugin:null}), ['no-style', 'plugin', null], 'a plugin template that adds none: no style')
  const card = {all:'triangle-agency.style', background:'galgame-clean'}
  assert.deepEqual(r({use:'figure', pack:{}, card, plugin:'galgame-anime'}), ['galgame-anime', 'plugin', null], 'an ordinary pack never reads a card')
  assert.deepEqual(r({use:'figure', pack:{automatic:true}, card, plugin:'galgame-anime'}), ['triangle-agency.style', 'card', 'all'], 'a 自动素材 pack follows its card')
  assert.deepEqual(r({use:'background', pack:{automatic:true}, card}), ['galgame-clean', 'card', 'background'])
  assert.deepEqual(r({use:'cg', card}), ['triangle-agency.style', 'card', 'all'], 'the card alone (its CG)')
  assert.deepEqual(r({use:'figure', pack:{automatic:true, genStyle:'anime'}, card}), ['galgame-anime', 'pack', 'all'], 'any pack value beats the card')
  assert.deepEqual(r({use:'figure', pack:{automatic:true, genStyle:'follow-plugin'}, card, plugin:'x.y'}), ['x.y', 'plugin', null], '跟随配图插件 skips the card')
  assert.deepEqual(r({use:'sheet', pack:{genStyle:{all:'galgame-clean', sheet:'no-style'}}}), ['no-style', 'pack', 'sheet'])
  assert.deepEqual(r({use:'background', pack:{genStyle:'galgame-clean', backgroundStyle:{prompt:'ink'}}}), ['pack-background', 'pack', 'background'], 'backgroundStyle is the pack\'s background value')
  assert.deepEqual(r({use:'background', pack:{genStyle:{background:'galgame-anime'}, backgroundStyle:{prompt:'ink'}}}), ['galgame-anime', 'pack', 'background'])
  assert.deepEqual(r({use:'figure', request:'polished', pack:{genStyle:'galgame-clean'}}), ['galgame-polished', 'request', null])
  assert.throws(() => resolveGenStyle({use:'scene'}))
})

// A card's own pictures (its CG, 自动素材 背景 / 人物): 我的画风 > 卡片内置 > the card's bound packs > its 自动素材 pack > 配图插件.
test('a card\'s chain: 我的画风 per kind, the card, its packs in order, then the plugin; each layer falls through', () => {
  const r = input => { const {id, from, layer, packId} = resolveGenStyle({plugin:'galgame-clean', ...input}); return [id, from, layer, packId] }
  const tape = {id:'tape', genStyle:{figure:'galgame-polished'}, backgroundStyle:{prompt:'ink'}}, auto = {id:'auto', automatic:true, genStyle:'galgame-anime'}
  const card = {cg:'triangle-agency.style'}, packs = [tape, auto]
  const mine = {cg:'galgame-anime', background:'galgame-anime'}
  // the owner's example (PROPOSAL 5.3): the card names its CG only, its tape pack has a background drawing, nobody names figures
  assert.deepEqual(r({use:'cg', card, packs:[{id:'tape', backgroundStyle:{prompt:'ink'}}]}), ['triangle-agency.style', 'card', 'cg', undefined])
  assert.deepEqual(r({use:'background', card, packs:[{id:'tape', backgroundStyle:{prompt:'ink'}}]}), ['pack-background', 'pack', 'background', 'tape'])
  assert.deepEqual(r({use:'figure', card, packs:[{id:'tape', backgroundStyle:{prompt:'ink'}}]}), ['galgame-clean', 'plugin', null, undefined])
  assert.deepEqual(r({use:'cg', card, player:mine}), ['galgame-anime', 'player', null, undefined], '我的画风 beats the card')
  assert.deepEqual(r({use:'background', card, packs, player:mine}), ['galgame-anime', 'player', null, undefined], '…and the pack\'s own background drawing')
  assert.deepEqual(r({use:'figure', card, packs, player:mine}), ['galgame-polished', 'pack', 'figure', 'tape'], 'a kind without a choice falls through')
  assert.deepEqual(r({use:'sheet', card, packs, player:{...mine, figure:'galgame-clean'}}), ['galgame-clean', 'player', null, undefined], '设定图 follows the 新人物立绘 choice')
  // the card before every pack, 全部 included; a pack only fills what the card does not name
  assert.deepEqual(r({use:'background', card:'triangle-agency.style', packs}), ['triangle-agency.style', 'card', 'all', undefined])
  assert.deepEqual(r({use:'background', packs:[{id:'a'}, auto]}), ['galgame-anime', 'pack', 'all', 'auto'], 'a pack without a value: the next one')
  assert.deepEqual(r({use:'figure', packs:[tape, auto]}), ['galgame-polished', 'pack', 'figure', 'tape'], 'bound packs in order, the 自动素材 pack last')
  assert.deepEqual(r({use:'cg', card:'follow-plugin', packs, plugin:'x.y'}), ['x.y', 'plugin', null, undefined], '跟随配图插件 skips the packs')
  assert.deepEqual(r({use:'cg', packs:[{id:'a', genStyle:'follow-plugin'}, auto], plugin:null}), ['no-style', 'plugin', null, undefined])
  assert.deepEqual(r({use:'cg', request:'galgame-polished', player:mine}), ['galgame-polished', 'request', null, undefined])
  // the pack window's chain has no player layer
  assert.deepEqual(r({use:'cg', pack:{genStyle:'galgame-polished'}, player:mine}), ['galgame-polished', 'pack', 'all', undefined])
  assert.deepEqual(r({use:'cg', pack:{}, player:mine}), ['galgame-clean', 'plugin', null, undefined])
})

test('values: a plain id is 全部; writing keeps the plain form while only 全部 is set; former ids read as presets', () => {
  assert.deepEqual(readGenStyle('clean'), {all:'galgame-clean'})
  assert.deepEqual(readGenStyle({all:'none', cg:'galgame-anime'}), {all:'no-style', cg:'galgame-anime'})
  assert.equal(writeGenStyle(undefined, 'all', 'galgame-clean'), 'galgame-clean')
  assert.deepEqual(writeGenStyle('galgame-clean', 'cg', 'triangle-agency.style'), {all:'galgame-clean', cg:'triangle-agency.style'})
  assert.equal(writeGenStyle({all:'galgame-clean', cg:'x.y'}, 'cg', undefined), 'galgame-clean')
  assert.equal(writeGenStyle('galgame-clean', 'all', undefined), undefined)
  for (const bad of [{}, {scene:'galgame-clean'}, {all:'Bad Id'}, 3]) assert.throws(() => validateGenStyleValue(bad))
  validateCarriedStyles([TRIANGLE])
  for (const bad of [[{...TRIANGLE, id:'no-namespace'}], [TRIANGLE, TRIANGLE], [{id:'a.b'}]]) assert.throws(() => validateCarriedStyles(bad))
})

test('a pack manifest stores genStyle per use and its own styles', async () => {
  const manifest = (await syntheticPack()).manifest
  validatePackManifest({...manifest, genStyle:{all:'galgame-clean', cg:'triangle-agency.style'}, styles:[TRIANGLE]})
  assert.throws(() => validatePackManifest({...manifest, genStyle:{everything:'galgame-clean'}}))
  assert.throws(() => validatePackManifest({...manifest, styles:[{id:'x', name:'X'}]}))
})

// The host side: the card a 自动素材 pack belongs to, the plugin's choice and the carried styles registered once (随卡 / 随包).
function memoryStore() {
  const files = new Map()
  return {files, readJson:async path => structuredClone(files.get(path) ?? null), updateJson:async (path, fn) => { const next = await fn(structuredClone(files.get(path) ?? null)); files.set(path, next); return next }}
}
function harness({cardStyle, pack, bound = [], plugin = 'galgame-anime', sceneArt = false}) {
  const registered = new Map(), presets = () => [{id:'galgame-anime', name:'动画截图', addsStyle:true, active:plugin === 'galgame-anime'}, {id:'galgame-clean', name:'干净低细节', addsStyle:true},
    ...(sceneArt ? [{id:'scene-art', name:'场景美术', addsStyle:true}] : []),
    ...[...registered.values()].map(row => ({id:row.id, name:row.name, addsStyle:true, origin:'registered', source:row.source}))]
  const provider = {presets, registerPreset:definition => { registered.set(definition.id, definition); return () => registered.delete(definition.id) }}
  const reads = [], store = memoryStore(), all = [...bound, ...(pack ? [pack] : [])]
  const style = createAssetGenStyle({imageProvider:() => provider, store,
    getLibrary:() => ({cardAutomaticPack:async ({path}) => path === 'cards/t.json' && pack ? {packId:pack.manifest.id} : null,
      getPackSnapshot:async ({packId}) => all.find(row => row.manifest.id === packId) ?? Promise.reject(Object.assign(new Error('gone'), {code:'ASSET_UNAVAILABLE'}))}),
    readCardStyle:async query => { reads.push(query); return query.cardPath === 'cards/t.json' || query.cardId === 'card-t'
      ? {id:'card-t', path:'cards/t.json', name:'三角机构', boundPackIds:[...bound.map(row => row.manifest.id), 'missing', ...(pack ? [pack.manifest.id] : [])], ...cardStyle} : null }})
  return {style, registered, reads, store}
}

test('我的画风: stored on this machine per card and kind, the card\'s CG for the image plugin, one step back', async () => {
  const tape = {manifest:{id:'tape', name:'三角机构 · 卡带存档', backgroundStyle:{prompt:'ink', references:[]}}}
  const auto = {automatic:true, automaticCardId:'card-t', manifest:{id:'auto', name:'自动素材'}}
  const h = harness({cardStyle:{genStyle:{cg:'triangle-agency.style'}, styles:[TRIANGLE]}, pack:auto, bound:[tape]})
  const said = menu => Object.fromEntries(['cg', 'background', 'figure'].map(use => [use, [menu.resolved[use].name, menu.resolved[use].from, menu.resolved[use].packId]]))
  const before = h.style.menu(await h.style.links({cardPath:'cards/t.json'}))
  assert.deepEqual(before.player, {})
  assert.deepEqual(said(before), {cg:['三角机构', 'card', undefined], background:['三角机构 · 卡带存档的背景画法', 'pack', 'tape'], figure:['动画截图', 'plugin', undefined]},
    'a bound pack the machine lacks is skipped')
  assert.deepEqual(before.resolved.background.backgroundStyle, tape.manifest.backgroundStyle, 'the background drawing of the pack that said it')

  const cg = await h.style.setPlayerStyle({cardPath:'cards/t.json', use:'cg', style:'galgame-clean'})
  assert.deepEqual(cg.player, {cg:{style:'galgame-clean', name:'干净低细节'}})
  assert.deepEqual(said(cg), {...said(before), cg:['干净低细节', 'player', undefined]}, 'only the chosen kind changes')
  assert.equal(cg.builtin.cg.from, 'card', '卡片内置: the chain without it')
  assert.deepEqual(h.store.files.get('asset-generation/player-styles.json'), {cards:{'card-t':{cg:'galgame-clean'}}}, 'a preset id per kind, no style text')
  assert.deepEqual(await h.style.cardImageStyle('cards/t.json'), {id:'galgame-clean', name:'干净低细节', from:'player'})

  const both = await h.style.setPlayerStyle({cardPath:'cards/t.json', use:'background', style:'galgame-anime'})
  assert.deepEqual(said(both).background, ['动画截图', 'player', undefined], 'over the pack\'s own background drawing')
  const cgBack = await h.style.setPlayerStyle({cardPath:'cards/t.json', use:'cg', style:null})
  assert.deepEqual(said(cgBack).cg, ['三角机构', 'card', undefined], 'one kind back to 卡片内置')
  assert.deepEqual(h.store.files.get('asset-generation/player-styles.json'), {cards:{'card-t':{background:'galgame-anime'}}})
  await assert.rejects(h.style.setPlayerStyle({cardPath:'cards/t.json', use:'cg', style:'gone.style'}), /没有这个画风/)
  await assert.rejects(h.style.setPlayerStyle({cardPath:'cards/t.json', use:'scene', style:'galgame-anime'}))
  await assert.rejects(h.style.setPlayerStyle({cardPath:'cards/t.json', style:'galgame-anime'}), /哪一种图/)

  await h.style.setPlayerStyle({cardPath:'cards/t.json', use:'figure', style:'galgame-clean'})
  const back = await h.style.setPlayerStyle({cardPath:'cards/t.json', style:null})
  assert.deepEqual(back.player, {}); assert.deepEqual(said(back), said(before), '全部用回卡片内置: exactly the card\'s chain again')
  assert.deepEqual(h.store.files.get('asset-generation/player-styles.json'), {cards:{}})
  assert.deepEqual(await h.style.cardImageStyle('cards/t.json'), {id:'triangle-agency.style', name:'三角机构', from:'card'})
})

test('我的画风 naming a preset the image plugin no longer has does not apply, and the menu says so', async () => {
  const h = harness({cardStyle:{genStyle:'galgame-anime'}, pack:null})
  await h.store.updateJson('asset-generation/player-styles.json', () => ({cards:{'card-t':{cg:'deleted.style', figure:'galgame-clean'}}}))
  const menu = h.style.menu(await h.style.links({cardPath:'cards/t.json'}))
  assert.equal(menu.player.cg.missing, true)
  assert.equal(menu.resolved.cg.from, 'card')
  assert.equal(menu.resolved.figure.from, 'player', 'the other kinds still apply')
  assert.deepEqual(await h.style.cardImageStyle('cards/t.json'), {id:'galgame-anime', name:'动画截图', from:'card'})
})

test('a card\'s 自动素材 pack follows the card; its carried style is registered as 随卡 and named in the menu', async () => {
  const pack = {automatic:true, automaticCardId:'card-t', manifest:{id:'p1', genStyle:undefined}}
  const h = harness({cardStyle:{genStyle:'triangle-agency.style', styles:[TRIANGLE]}, pack})
  const chain = await h.style.links({pack})
  assert.deepEqual(h.reads, [{cardId:'card-t'}])
  assert.equal(h.registered.get('triangle-agency.style').source, '随卡')
  assert.deepEqual(h.style.resolve(chain, 'figure'), {id:'triangle-agency.style', from:'card', layer:'all', name:'三角机构'})
  const menu = h.style.menu(chain)
  assert.deepEqual(menu.card.styles, [{id:'triangle-agency.style', name:'三角机构', origin:'card'}])
  assert.ok(!menu.options.some(row => row.id === 'triangle-agency.style'), 'a carried style is listed once, under the card')
  assert.deepEqual(menu.plugin, {id:'galgame-anime', name:'动画截图'})
  // the card's CG style for the image plugin (getCardContext imageStyle)
  assert.deepEqual(await h.style.cardImageStyle('cards/t.json'), {id:'triangle-agency.style', name:'三角机构', from:'card'})
  // the same definition is not registered again; a changed one replaces it
  const first = h.registered.get('triangle-agency.style')
  await h.style.links({pack}); assert.equal(h.registered.get('triangle-agency.style'), first)
})

test('the card\'s CG style is null when the chain ends at the plugin (its own choice then applies)', async () => {
  const h = harness({cardStyle:{}, pack:null})
  assert.equal(await h.style.cardImageStyle('cards/t.json'), null)
  const set = harness({cardStyle:{genStyle:{cg:'galgame-clean'}}, pack:null})
  assert.deepEqual(await set.style.cardImageStyle('cards/t.json'), {id:'galgame-clean', name:'干净低细节', from:'card'})
})

test('the card extension stores genStyle and styles; null removes them', () => {
  const raw = {spec:'chara_card_v2', data:{name:'T', extensions:{dsh_tavern:{schemaVersion:1, assetBindings:{boundPackIds:[]}}}}}
  const [set] = cardAssetRawOperations(raw, {genStyle:{all:'triangle-agency.style'}, styles:[TRIANGLE]})
  assert.deepEqual(set.value.genStyle, {all:'triangle-agency.style'})
  assert.throws(() => cardAssetRawOperations(raw, {genStyle:'Bad Id'}))
  const stored = {...raw, data:{...raw.data, extensions:{dsh_tavern:set.value}}}
  const [cleared] = cardAssetRawOperations(stored, {genStyle:null})
  assert.equal(cleared.value.genStyle, undefined); assert.equal(cleared.value.styles.length, 1)
})

test('the image plugin: the selected preset is `active`; a card style replaces only the template\'s style blocks', () => {
  const undo = registerPromptPreset({...TRIANGLE, source:'随卡'})
  try {
    const config = {promptSystem:'workbench', imageBackend:'openai', activePromptPreset:'galgame-anime', promptPresets:[]}
    const provider = createImageGenerator(() => config, async () => ({}))
    assert.equal(provider.presets().find(row => row.active)?.id, 'galgame-anime')
    assert.equal(typeof provider.registerPreset, 'function')
    assert.equal(listPromptPresets(config).find(row => row.id === TRIANGLE.id).source, '随卡')
    const styled = withCardStyle(config, TRIANGLE.id)
    const template = effectivePromptPreset(styled)
    assert.equal(template.id, 'galgame-anime', 'the selected template stays')
    assert.deepEqual(template.structure.blocks.filter(b => b.kind === 'style').map(b => b.text), TRIANGLE.structure.blocks.filter(b => b.kind === 'style').map(b => b.text))
    assert.ok(template.structure.blocks.some(b => b.kind === 'library'), 'its library block is kept')
    assert.throws(() => withCardStyle(config, 'gone.style'), /找不到/)
  } finally { undo() }
})

// 主人 12-17: a background no layer names falls back to the image plugin's 场景美术, not to its current (character) choice;
// a pack's own background drawing still comes first, and a plugin without 场景美术 keeps its choice.
test('背景 with no style of its own falls back to the image plugin\'s 场景美术', async () => {
  const auto = {automatic:true, automaticCardId:'card-t', manifest:{id:'auto', name:'自动素材'}}
  const said = menu => Object.fromEntries(['cg', 'background', 'figure'].map(use => [use, [menu.resolved[use].name, menu.resolved[use].from]]))
  const plain = harness({cardStyle:{}, pack:auto, sceneArt:true})
  assert.deepEqual(said(plain.style.menu(await plain.style.links({cardPath:'cards/t.json'}))),
    {cg:['动画截图', 'plugin'], background:['场景美术', 'plugin'], figure:['动画截图', 'plugin']}, 'only 背景 changes')
  const tape = {manifest:{id:'tape', name:'三角机构 · 卡带存档', backgroundStyle:{prompt:'ink', references:[]}}}
  const own = harness({cardStyle:{}, pack:auto, bound:[tape], sceneArt:true})
  assert.equal(own.style.menu(await own.style.links({cardPath:'cards/t.json'})).resolved.background.from, 'pack', 'a pack\'s own background drawing first')
  const without = harness({cardStyle:{}, pack:auto})
  assert.equal(without.style.menu(await without.style.links({cardPath:'cards/t.json'})).resolved.background.name, '动画截图', 'no 场景美术: the plugin\'s choice')
})