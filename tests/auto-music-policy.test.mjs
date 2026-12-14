import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {automaticMusicPrompt, chooseAutomaticMusic, musicFreshness, musicSignature, musicSpendWindow, readAutomaticMusicRequest, recentMusicStarts, reserveMusicAttempt} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-music.js'

import {createAutomaticMusic, installAutomaticMusic} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-music-library.js'
import {AUTO_CAST_LEVELS} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-cast-priority.js'
import {createMusicSettlement} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-music-settlement.js'

test('automatic music belongs to the stage plugin and follows its runtime lifetime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tavern-stage-music-'))
  try {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/stage-music-registration.mjs', import.meta.url))], {
      env:{...process.env, DSH_HOME:root}, encoding:'utf8', timeout:60000
    })
    assert.equal(result.error, undefined, result.stderr + result.stdout)
    assert.equal(result.status, 0, result.stderr + result.stdout)
  } finally {
    await rm(root, {recursive:true, force:true})
  }
})

test('the settled turn returns before accepted audio and the next decision sees the new track', async () => {
  const packId = '11111111-1111-4111-8111-111111111111'
  const current = {packId, kind:'music', assetId:'carried'}, music = [{ref:current, asset:{name:'Carried'}}]
  const audio = Promise.withResolvers(), installed = Promise.withResolvers(), task = new AbortController()
  const values = new Map()
  let manifest = {assets:[], blobs:{}}, enabled = false, writes = 0
  const library = {cardAutomaticPack:async () => ({packId}), getPackSnapshot:async () => ({manifest, revision:'r'}),
    async patchPack({patch}) { manifest = patch; writes++ }}
  const requestMusic = createAutomaticMusic({library:() => library, generation:() => ({generate:() => audio.promise}),
    store:{readJson:async key => values.get(key), async updateJson(key, change) {values.set(key, change(values.get(key)))}}})
  const settlement = createMusicSettlement({view:async () => enabled ? {cardPath:'card', level:'balanced', automaticPackId:packId, current,
    usage:() => ({starts:0}), music:[...music, ...manifest.assets.map(asset => ({asset, ref:{packId, kind:'music', assetId:asset.id}}))]} : null,
    async request(input) {
      assert.equal(input.current, current)
      const result = await requestMusic(input)
      installed.resolve(result.completion)
      return result
    }})
  await settlement.run({gameId:'game', signal:task.signal, runAgent:() => assert.fail('disabled cards do not start an agent')})
  enabled = true
  await settlement.run({gameId:'game', signal:task.signal, async runAgent({prompt, tools:[tool]}) {
    assert.match(prompt, /当前曲：Carried/u)
    const input = {reason:'missing', name:'Next theme', mood:'tense', style:'jazz', tone:'mystery', directorNote:'Quiet inquiry', keywords:['inquiry']}
    assert.equal((await tool.execute({...input, suitableTracks:['wrong-handle']})).accepted, false)
    assert.equal((await tool.execute({...input, suitableTracks:[]})).status, 'generating')
    assert.equal((await tool.execute({...input, suitableTracks:[]})).accepted, false)
  }})
  task.abort()
  assert.equal(writes, 0)
  audio.resolve({bytes:Buffer.from([1]), mimeType:'audio/mpeg'})
  assert.equal((await installed.promise).packId,packId)
  await settlement.run({gameId:'game', signal:new AbortController().signal, runAgent:({prompt}) => {
    assert.match(prompt, /当前曲：Carried/u)
    assert.match(prompt, /Next theme（本卡生成）/u)
  }})
  assert.equal(writes, 1)
})

test('generated music uses the card automatic pack CAS and reuses a read-back entry', async () => {
  let snapshot = {revision:'before', manifest:{assets:[], blobs:{}}}, writes = 0
  const library = {
    async cardAutomaticPack(input) { assert.deepEqual(input, {path:'card', create:true}); return {packId:'auto'} },
    async getPackSnapshot({packId}) { assert.equal(packId, 'auto'); return snapshot },
    async patchPack({packId, expectedRevision, patch, fileUpdates}) {
      assert.equal(packId, 'auto'); assert.equal(expectedRevision, 'before'); assert.equal(fileUpdates.size, 1)
      snapshot = {revision:'after', manifest:patch}; writes++
    },
  }
  const request = {cardPath:'card', name:'Investigation', mood:'tense', keywords:['investigation'], directorNote:'Quiet inquiry', prompt:'instrumental', audio:{bytes:Buffer.from([1]), mimeType:'audio/mpeg', model:'lyria-3.5', loopStart:1, loopEnd:5}}
  const installed = await installAutomaticMusic(library, request)
  assert.deepEqual(await installAutomaticMusic(library, request), installed)
  assert.equal(writes, 1)
  assert.equal(snapshot.manifest.assets[0].name, request.name)
  assert.equal(snapshot.manifest.assets[0].extensions['dsh.auto-music'].generated, true)
  assert.equal(snapshot.manifest.assets[0].extensions['dsh.auto-music'].prompt, request.prompt)
  assert.equal(snapshot.manifest.assets[0].variants.entries[0].content.loopEnd, 5)
  // stored as the type the music service delivered, with the model it named
  assert.deepEqual(Object.values(snapshot.manifest.blobs), [{ext:'mp3', mime:'audio/mpeg', size:1}])
  assert.equal(snapshot.manifest.assets[0].extensions['dsh.auto-music'].model, 'lyria-3.5')
})

test('generated music in a type a pack cannot hold is refused before the pack is written', async () => {
  let writes = 0
  const library = {cardAutomaticPack:async () => ({packId:'auto'}), getPackSnapshot:async () => ({revision:'r', manifest:{assets:[], blobs:{}}}),
    async patchPack() { writes++ }}
  await assert.rejects(installAutomaticMusic(library, {cardPath:'card', name:'Raw', mood:'calm', keywords:['raw'], directorNote:'raw', prompt:'p',
    audio:{bytes:Buffer.from([1]), mimeType:'audio/L16;rate=48000'}}), /unsupported audio type/)
  assert.equal(writes, 0)
})

test('parallel requests share one generation and a deleted track is not regenerated', async () => {
  let manifest = {assets:[], blobs:{}}, calls = 0
  const values = new Map()
  const service = {
    cardAutomaticPack:async () => ({packId:'auto'}),
    getPackSnapshot:async () => ({manifest, revision:'rev'}),
    async patchPack({patch}) { manifest = patch },
  }
  const store = {readJson:async path => values.get(path), async updateJson(path, edit) { values.set(path, edit(values.get(path))) }}
  const queue = createAutomaticMusic({library:() => service, store, generation:() => ({async generate() {
    calls++
    return {bytes:Buffer.from([1]), mimeType:'audio/mpeg'}
  }})})
  const input = {cardPath:'card', suitable:[], reason:'missing', mood:'tense', style:'jazz', tone:'investigation', name:'Tense', keywords:['tense'], directorNote:'Tense discussion'}
  const [first, second] = await Promise.all([queue(input), queue(input)])
  assert.equal(first.completion, second.completion)
  assert.ok(await first.completion)
  manifest.assets = []
  assert.equal((await queue(input)).duplicate, true)
  assert.equal(calls, 1)
})

// Issue #1951: a different track asked for right after the last request settles is not refused as busy.
test('a card takes its next track as soon as the previous request settles, however it ended', async () => {
  let manifest = {assets:[], blobs:{}}, now = 0, storeDown = false
  const values = new Map(), prompts = [], warnings = []
  const service = {cardAutomaticPack:async () => ({packId:'auto'}), getPackSnapshot:async () => ({manifest, revision:'rev'}),
    async patchPack({patch}) { manifest = patch }}
  const store = {readJson:async path => values.get(path), async updateJson(path, edit) {
    if (storeDown) throw new Error('store down')
    values.set(path, edit(values.get(path)))
  }}
  const held = Promise.withResolvers()
  let answer
  const queue = createAutomaticMusic({library:() => service, store, warn:message => warnings.push(message), clock:() => now,
    generation:() => ({async generate({prompt, signal}) { prompts.push(prompt); return answer(signal) }})})
  const input = (mood, signal) => ({cardPath:'card', suitable:[], reason:'missing', mood, style:'jazz', tone:'investigation',
    name:mood, keywords:[mood], directorNote:mood, signal})
  const audio = {bytes:Buffer.from([1]), mimeType:'audio/mpeg'}

  // While one track is generating, a different one is busy and the same one shares it.
  answer = () => held.promise
  const first = await queue(input('tense'))
  assert.equal((await queue(input('calm'))).busy, true)
  assert.equal((await queue(input('tense'))).completion, first.completion)
  held.resolve(audio)
  assert.equal((await first.completion).packId, 'auto')
  // Installed already: reused without a completion.
  assert.deepEqual(await queue(input('tense')), {reuse:{packId:'auto', kind:'music', assetId:manifest.assets[0].id}})
  // The service returns nothing.
  answer = () => null
  assert.equal(await (await queue(input('calm'))).completion, null)
  // The per-card budget is spent: refused without a completion.
  assert.equal((await queue(input('eerie'))).limited, true)
  now += musicSpendWindow.ms
  // The service fails.
  answer = () => { throw new Error('service failed') }
  assert.equal(await (await queue(input('eerie'))).completion, null)
  assert.deepEqual(warnings, ['service failed'])
  // The request is cancelled while generating.
  const cancel = new AbortController()
  answer = () => { cancel.abort(); return audio }
  assert.equal(await (await queue(input('bright', cancel.signal))).completion, null)
  now += musicSpendWindow.ms
  // Recording the attempt fails.
  storeDown = true
  await assert.rejects(queue(input('somber')), /store down/)
  storeDown = false
  answer = () => audio
  assert.equal((await (await queue(input('somber'))).completion).packId, 'auto')
  assert.equal(prompts.length, 5)
  assert.equal(manifest.assets.length, 2)
})

test('missing music retains the current track while requesting generation', () => {
  assert.deepEqual(chooseAutomaticMusic({suitable:[], usage:() => undefined, current:'current', nearest:'near', reason:'missing'}), {fallback:'current', generate:true})
})

test('a fresh suitable alternative wins over generation', () => {
  const {stale} = AUTO_CAST_LEVELS.balanced.music
  const usage = ref => ref === 'stale' ? {starts:stale} : undefined
  assert.deepEqual(chooseAutomaticMusic({suitable:['stale','fresh'], usage, current:'stale', reason:'overused', stale}), {reuse:'fresh'})
  assert.deepEqual(chooseAutomaticMusic({suitable:['stale'], usage, current:'stale', reason:'overused', stale}), {fallback:'stale', generate:true})
})

// 主人 11-24: 生成策略 decides how readily 自动 BGM makes a track, like every part: 节省 never counts a track played too much, 平衡
// after 3 starts in the recent rounds, 激进 after 2.
test('the 生成策略 sets when a suitable track is played too much', () => {
  assert.deepEqual(['saving', 'balanced', 'aggressive'].map(level => AUTO_CAST_LEVELS[level].music.stale), [null, 3, 2])
  assert.equal(musicFreshness.recentRounds, 12)
  const twice = () => ({starts:2})
  const pick = level => chooseAutomaticMusic({suitable:['track'], usage:twice, current:'track', reason:'overused', stale:AUTO_CAST_LEVELS[level].music.stale})
  assert.deepEqual(pick('saving'), {reuse:'track'}, '节省: a track is never played too much')
  assert.deepEqual(pick('balanced'), {reuse:'track'}, '平衡: twice is not yet too much')
  assert.deepEqual(pick('aggressive'), {fallback:'track', generate:true}, '激进: twice is enough to make a new one')
  assert.equal(chooseAutomaticMusic({suitable:[], usage:twice, current:null, reason:'missing', stale:null}).generate, true, 'a missing track is made at every level')
})

test('signature generation accepts an apt fallback but reuses a fitting fresh theme made for this card', () => {
  const track = (packId, assetId) => ({packId, assetId, kind:'music'})
  const generic = track('general','g'), authored = track('card','a'), otherCard = track('other','o'), theme = track('card','t')
  const generated = {extensions:{'dsh.auto-music':{generated:true}}}
  const rows = [{ref:authored,asset:{}}, {ref:otherCard,asset:generated}, {ref:theme,asset:generated}]
  const pick = (target, suitable) => chooseAutomaticMusic({reason:'signature', suitable, current:generic, stale:3,
    signature:musicSignature(rows,'card',target), usage:() => ({starts:0})})
  assert.deepEqual(pick(2,[generic,authored,otherCard]), {fallback:generic, generate:true})
  assert.deepEqual(pick(2,[generic,theme]), {reuse:theme})
  assert.deepEqual(pick(1,[generic]), {fallback:generic, generate:false})
  assert.deepEqual(pick(0,[generic]), {fallback:generic, generate:false})
})

test('rolling music limit counts attempts across cards, not successes or calendar dates', () => {
  const start = 1000
  let attempts = reserveMusicAttempt(null,'card',start)
  attempts = reserveMusicAttempt(attempts,'card',start + 1)
  assert.equal(reserveMusicAttempt(attempts,'card',start + musicSpendWindow.ms - 1), null)
  assert.equal(reserveMusicAttempt(attempts,'card',start + musicSpendWindow.ms).length, 2)
  for (let i = 2; i < musicSpendWindow.total; i++) attempts = reserveMusicAttempt(attempts,`other-${i}`,start + i)
  assert.equal(reserveMusicAttempt(attempts,'new',start + 20), null)
  assert.equal(reserveMusicAttempt(attempts,'new',start + musicSpendWindow.ms).length, musicSpendWindow.total)
})

test('carried music across records counts as one start until it is changed', () => {
  const music = {packId:'pack',assetId:'track'}
  const record = (...refs) => ({entries:refs.map(music => ({state:{music}}))})
  assert.deepEqual(recentMusicStarts([record(music,music),record(music,null,music)])(music), {starts:2})
})

test('settlement music request separates suitable track handles from new scene metadata', () => {
  const request = {reason:'missing', name:'夜巡', mood:' 紧张 ', style:'爵士', tone:'调查', directorNote:'用于夜间调查', keywords:['夜巡','夜巡'], suitableTracks:[]}
  assert.deepEqual(readAutomaticMusicRequest(request), {...request,mood:'紧张',keywords:['夜巡']})
  assert.equal(readAutomaticMusicRequest({...request,mood:' '}), null)
  assert.equal(readAutomaticMusicRequest({...request,reason:'any'}), null)
  assert.equal(readAutomaticMusicRequest({...request,suitableTracks:undefined}), null)
})

test('saved dialogue replay covers reuse, missing music and budget exhaustion', {skip:!process.env.DSH_AUTO_MUSIC_REPLAY}, async () => {
  const {rounds} = JSON.parse(await readFile(process.env.DSH_AUTO_MUSIC_REPLAY, 'utf8'))
  const scenes = rounds.filter(round => !round.greeting && round.text?.trim()).slice(0, 3)
  assert.equal(scenes.length, 3)
  const pack = {manifest:{assets:[], blobs:{}}, revision:'r1'}, records = new Map()
  let requests = 0, generated = 0
  const queue = createAutomaticMusic({
    library:() => ({cardAutomaticPack:async () => ({packId:'auto'}), getPackSnapshot:async () => pack,
      async patchPack({patch}) { pack.manifest = patch }}),
    store:{readJson:async path => records.get(path), async updateJson(path, edit) { records.set(path, edit(records.get(path))) }},
    generation:() => ({async generate() { requests++; return generated++ === 0 ? {bytes:Buffer.from([1]), mimeType:'audio/mpeg'} : null }}),
  })
  const current = {packId:'library', kind:'music', assetId:'temp'}
  const input = (scene, suitable) => ({cardPath:'replay', suitable, usage:() => undefined, current,
    reason:'missing', name:`第 ${scene.turn} 轮`, mood:'克制紧张', style:'轻爵士', tone:`调查第 ${scene.turn} 幕`, directorNote:'用于调查', keywords:['调查']})
  assert.deepEqual(await queue(input(scenes[0], [current])), {reuse:current})
  assert.equal(requests, 0)
  const missing = await queue(input(scenes[1], []))
  assert.equal(missing.fallback, current)
  assert.equal((await missing.completion).packId, 'auto')
  const exhausted = await queue(input(scenes[2], []))
  assert.equal(exhausted.fallback, current)
  assert.equal(await exhausted.completion, null)
  assert.equal(requests, 2)
  assert.equal(pack.manifest.assets.length, 1)
})

test('instrumental prompt is stable across whitespace and width variants', () => {
  const context = { mood:'tense', style:'restrained jazz', tone:'investigation' }
  assert.equal(automaticMusicPrompt(context), automaticMusicPrompt({...context, mood:'  ｔｅｎｓｅ  '}))
  assert.match(automaticMusicPrompt(context), /loopable instrumental/)
})
