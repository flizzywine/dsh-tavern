import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readAutomaticBackgroundRequest, suitableBackground, automaticBackgroundOrigin} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-background.js'
import {createBackgroundSettlement} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-background-settlement.js'
import {createAutomaticBackground} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-background-library.js'

const request = {name:'青杜山祠堂', place:'中国古代修仙世界的山间家族祠堂，青瓦木梁，清晨薄雾。', keywords:['祠堂', '祠堂', '青杜山祠堂'], directorNote:'李家祠堂，祭祖和议事时用。'}

test('a background request needs a name, a place, keywords and a note; keywords are deduplicated', () => {
  assert.deepEqual(readAutomaticBackgroundRequest(request), {...request, keywords:['祠堂', '青杜山祠堂']})
  assert.equal(readAutomaticBackgroundRequest({...request, place:' '}), null)
  assert.equal(readAutomaticBackgroundRequest({...request, keywords:[]}), null)
  assert.equal(readAutomaticBackgroundRequest({...request, name:'名'.repeat(25)}), null)
})

test('the background settlement asks for 自动背景: tool and note only while it is on, once a turn', async () => {
  const row = (kind, id, name, keywords) => ({ref:{packId:'p', kind, assetId:id}, asset:{name, recall:{keywords}}})
  const on = {g1:true, g2:false}
  const drawn = []
  const view = {cardPath:'cards/a.json', backgrounds:[row('backgrounds', 'a', '学校天台', ['天台'])], scene:{packId:'p', kind:'backgrounds', assetId:'a'}}
  const settlement = createBackgroundSettlement({on:async gameId => on[gameId] ?? false, view:async () => view,
    background:input => (drawn.push(input), {completion:Promise.resolve(null)})})
  const [background] = settlement.tools
  assert.equal(background.name, 'request_stage_background')
  assert.deepEqual([await background.enabledFor({gameId:'g1'}), await background.wanted({gameId:'g1'}), await background.wanted({gameId:'g2'})],
    [true, true, false], 'offered and wanted only where the part is on')
  const note = await settlement.section({gameId:'g1'})
  assert.match(note, /自动背景（本卡已开）/); assert.match(note, /当前背景：学校天台/); assert.match(note, /- 学校天台（天台）/)
  assert.doesNotMatch(note, /自动 BGM/)
  assert.equal(await settlement.section({gameId:'g2'}), '', 'nothing for a card with the part off')
  assert.equal((await background.execute({gameId:'g1', turn:3, arguments:{name:'x'}})).accepted, false)
  assert.match((await background.execute({gameId:'g1', turn:3, arguments:{...request, keywords:['天台']}})).reason, /学校天台/, 'an installed one answers it')
  assert.equal((await background.execute({gameId:'g1', turn:3, arguments:request})).accepted, true)
  assert.equal(drawn[0].cardPath, 'cards/a.json')
  assert.equal((await background.execute({gameId:'g1', turn:3, arguments:{...request, name:'后山'}})).accepted, false, 'one background a turn')
  assert.equal((await background.execute({gameId:'g1', turn:4, arguments:{...request, name:'后山'}})).accepted, true, 'the next turn may ask again')
})
test('an installed background named or recalled by the request answers it; a drawn one by its place', () => {
  const row = (id, name, keywords, extensions) => ({ref:{packId:'p', kind:'backgrounds', assetId:id}, asset:{name, recall:{keywords}, ...(extensions ? {extensions} : {})}})
  const candidates = [row('a', '学校天台', ['天台']), row('b', '旧祠', ['祠堂']), row('c', '别名', [], {[automaticBackgroundOrigin]:{key:'青杜山祠堂'}})]
  assert.equal(suitableBackground({request, candidates}).ref.assetId, 'c', 'the same place drawn before')
  assert.equal(suitableBackground({request, candidates:candidates.slice(0, 2)}).ref.assetId, 'b', 'a keyword the request uses')
  assert.equal(suitableBackground({request, candidates:candidates.slice(0, 1)}), null)
  assert.equal(suitableBackground({request:{...request, keywords:['ｔｅｎｔ']}, candidates:[row('d', 'TENT', [])]}).ref.assetId, 'd', 'width and case folded')
})

function harness() {
  let manifest = {assets:[], blobs:{}}, receipts = {}, drawn = 0, release
  const gate = {wait:false}
  const service = {
    cardAutomaticPack:async () => ({packId:'auto'}),
    getPackSnapshot:async () => ({manifest, revision:'r'}),
    async patchPack({patch, fileUpdates}) { assert.equal(fileUpdates.size, 1); manifest = patch },
  }
  const images = {
    async prompt(input) { assert.equal(input.kind, 'background'); assert.match(input.userPrompt, /^青杜山祠堂：/); return {prompt:'P', output:{size:'1536x1024', background:'opaque'}, promptPreset:'clean', usage:'background'} },
    async generate(input) {
      assert.deepEqual([input.width, input.height, input.background], [1536, 1024, 'opaque'])
      assert.equal(Object.hasOwn(input, 'quality'), false)
      drawn++
      if (gate.wait) await new Promise(resolve => { release = resolve })
      return {data:new Uint8Array([drawn]), model:'gpt-image-2', cost:{usd:0.17, estimated:true}}
    },
    finish:async data => Buffer.from(data),
  }
  const store = {readJson:async () => receipts, async updateJson(path, edit) { assert.equal(path, 'auto-background/installed.json'); receipts = edit(receipts) }}
  const make = createAutomaticBackground({library:() => service, images, store, now:() => 1000})
  return {make, gate, release:() => release(), get manifest() { return manifest }, set manifest(value) { manifest = value }, get drawn() { return drawn }, get receipts() { return receipts }}
}

test('a missing place is drawn once into the card 自动素材 pack, lamp on, recalled by its names', async () => {
  const h = harness(), input = {...readAutomaticBackgroundRequest(request), cardPath:'card', suitable:null}
  const ref = await h.make(input).completion
  assert.deepEqual(ref, {packId:'auto', kind:'backgrounds', assetId:h.manifest.assets[0].id})
  const asset = h.manifest.assets[0]
  assert.deepEqual([asset.name, asset.enabled, asset.recall, asset.directorNote], ['青杜山祠堂', true, {mode:'keyword', keywords:['祠堂', '青杜山祠堂']}, request.directorNote])
  assert.equal(asset.extensions[automaticBackgroundOrigin].key, '青杜山祠堂')
  assert.equal(h.manifest.blobs[asset.media].mime, 'image/png')
  assert.equal(Object.values(h.receipts)[0].cost.usd, 0.17, 'what it cost is kept')
  // the same place asked again (other words, the same name): the drawn one, nothing drawn
  assert.deepEqual(await h.make({...input, place:'换一种说法'}).completion, ref)
  assert.equal(h.drawn, 1)
  // deleted by the player: not drawn again
  h.manifest = {assets:[], blobs:{}}
  assert.equal(await h.make(input).completion, null)
  assert.equal(h.drawn, 1)
})

test('an installed background that answers the request is reused, and a card draws one at a time', async () => {
  const h = harness(), input = {...readAutomaticBackgroundRequest(request), cardPath:'card', suitable:null}
  const reused = h.make({...input, suitable:{packId:'p', kind:'backgrounds', assetId:'b'}})
  assert.deepEqual(reused.reuse, {packId:'p', kind:'backgrounds', assetId:'b'})
  assert.equal(await reused.completion, null)
  h.gate.wait = true
  const first = h.make(input), second = h.make({...input, name:'后山'})
  assert.equal(second.busy, true, 'dropped while the card draws')
  await new Promise(resolve => setImmediate(resolve))
  h.release()
  assert.ok(await first.completion)
  assert.equal(await second.completion, null)
  assert.equal(h.drawn, 1)
})

test('自动背景 draws from the asset pictures\' background template and stores a 16:9 PNG', async () => {
  const {createAssetGeneration} = await import('../tavern-plugin/lib/domain/asset-generation.js')
  const {encodeAssetRgba} = await import('../tavern-plugin/lib/domain/asset-image-processing.js')
  const generation = createAssetGeneration({store:{readJson:async () => undefined}, getLibrary:() => null})
  const drawn = await generation.autoPrompt({kind:'background', userPrompt:'青杜山祠堂：山间家族祠堂'})
  assert.match(drawn.prompt, /no people/i); assert.match(drawn.prompt, /青杜山祠堂：山间家族祠堂/)
  assert.deepEqual([drawn.output, drawn.usage], [{size:'1536x1024', background:'opaque'}, 'background'])
  await assert.rejects(generation.autoPrompt({kind:'background'}), {code:'INVALID_ARGUMENT'})
  const png = await generation.autoBackground(encodeAssetRgba({width:48, height:32, data:Buffer.alloc(48 * 32 * 4, 200)}))
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [48, 27])
  generation.dispose()
})