// 自动选角's generation queue and runtime: priority, dedupe, the cheap checks, landing in
// one write while no director runs, and resuming from the record. Synthetic data only; ids differ from names.
import test from 'node:test'
import assert from 'node:assert/strict'
import {deflateSync} from 'node:zlib'
import {checkAssetImage} from '../tavern-plugin/lib/domain/asset-image-processing.js'
import {createAssetGeneration} from '../tavern-plugin/lib/domain/asset-generation.js'
import {generateImage} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-providers.js'
import {stageImageProvider} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/model-provider.js'
import {emptyAutoCastRecord, noteRound, planAutoCast, jobReady, jobFailed, jobsLanded, noteDrawn, noteWriteFailure, autoCastProblem, AUTO_CAST_EMOTIONS, wantSettei, setteiGivenUp, pauseEnds} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/auto-cast-queue.js'
import {createAutoCast, roundRequests} from '../tavern-plugin/packages/dsh-tavern-stage/lib/auto-cast.js'

const PACK = '11111111-1111-4111-8111-111111111111', OWN = '22222222-2222-4222-8222-222222222222'
const A = {packId:PACK, figureId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}, B = {packId:PACK, figureId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}
const figure = (ref, over = {}) => ({ref, settei:false, sprites:[], ...over})
const summary = jobs => jobs.map(job => (job.ref === A || job.ref.figureId === A.figureId ? 'A' : 'B') + ':' + (job.kind === 'sprite' ? job.emotionId : 'settei'))

test('a round counts lines, rounds (once per turn), emotions and the misses of emotions without a picture, for automatic figures only', () => {
  const cast = [figure(A, {settei:true, sprites:['calm'], defaultEmotion:'calm'})]
  let record = noteRound(emptyAutoCastRecord(), [{ref:A, emotionId:'calm'}, {ref:A, emotionId:'joy'}, {ref:A, emotionId:'joy'}, {ref:A, emotionId:null}, {ref:B, emotionId:'sad'}], cast, 3)
  const key = PACK + '/' + A.figureId
  assert.deepEqual(record.lines, {[key]:4})
  assert.deepEqual(record.misses, {[key]:{joy:2}})
  assert.deepEqual(record.moods[key], {calm:2, joy:2}, 'a mood matching no emotion shows the default')
  assert.equal(record.rounds[key], 1)
  record = noteRound(record, [{ref:A, emotionId:'calm'}], cast, 3)
  assert.equal(record.rounds[key], 1, 'the same turn again is the same round')
  assert.equal(noteRound(record, [{ref:A, emotionId:'calm'}], cast, 4).rounds[key], 2)
})

test('平衡: a person judged core gets 人设图 then a first 立绘; a one-scene extra stays off the stage until they come back', () => {
  const cast = [figure(A, {settei:true, sprites:['calm']}), figure(B)]
  let record = {...emptyAutoCastRecord(), tier:{[PACK + '/' + A.figureId]:'core', [PACK + '/' + B.figureId]:'extra'}}
  record = noteRound(record, [...Array(30)].map(() => ({ref:A, emotionId:'joy'})).concat([{ref:A, emotionId:'sad'}, {ref:B, emotionId:'anxious'}]), cast, 1)
  assert.deepEqual(summary(planAutoCast(record, cast, 'balanced')), ['A:joy'], 'B is an extra seen once: not drawn; A: the emotion its lines use most, a rare one shows the default')
  const aggressive = summary(planAutoCast(record, cast, 'aggressive'))
  assert.deepEqual(aggressive.slice(0, 2), ['A:joy', 'A:sad']); assert.ok(aggressive.includes('B:settei'), '激进 draws everyone who spoke, every emotion used')
  // B comes back in another round: recurring by its lines, its 人设图 (then its first 立绘) is worth drawing now
  const back = noteRound(record, [{ref:B, emotionId:'calm'}, {ref:B, emotionId:'calm'}, {ref:B, emotionId:'anxious'}], cast, 2)
  assert.ok(summary(planAutoCast(back, cast, 'balanced')).includes('B:settei'))
  const withSettei = [cast[0], figure(B, {settei:true})]
  assert.deepEqual(summary(planAutoCast(back, withSettei, 'balanced')).filter(row => row.startsWith('B:')), ['B:calm'], 'its first 立绘 is calm even if other expressions were requested')
  // the same picture is never planned twice: ready, in flight or failed twice recently.
  const busy = new Set([JSON.stringify(['sprite', PACK, A.figureId, 'joy'])])
  assert.deepEqual(summary(planAutoCast(record, cast, 'aggressive', {busy})), aggressive.filter(row => row !== 'A:joy'))
  const ready = jobReady(record, {kind:'sprite', ref:A, emotionId:'joy'}, 'f.png', 1)
  assert.deepEqual(summary(planAutoCast(ready, cast, 'balanced')), [])
  const failed = jobFailed(jobFailed(record, {kind:'sprite', ref:A, emotionId:'joy'}, 10, null, 'old'), {kind:'sprite', ref:A, emotionId:'joy'}, 20, Object.assign(new Error('渠道忙'), {code:'BUSY'}), 'old')
  assert.equal(Object.values(failed.jobs).find(job => job.emotionId === 'joy').error, 'BUSY', 'why it failed stays with the job')
  assert.deepEqual(summary(planAutoCast(failed, cast, 'balanced', {now:30, channel:'old'})), [])
  assert.deepEqual(summary(planAutoCast(failed, cast, 'balanced', {now:30, channel:'new'})), ['A:joy'], 'another channel or model tries at once')
  assert.equal(Object.values(jobFailed(failed, {kind:'sprite', ref:A, emotionId:'joy'}, 40, null, 'new').jobs).find(job => job.emotionId === 'joy').failures, 1, 'and counts its own failures')
  assert.deepEqual(summary(planAutoCast(failed, cast, 'balanced', {now:20 + 31 * 60_000, channel:'old'})), ['A:joy'], 'tried again after a pause')
  const landed = jobsLanded(record, [{kind:'sprite', ref:A, emotionId:'joy'}])
  assert.equal(landed.misses[PACK + '/' + A.figureId].joy, undefined)
})

test('an extra keeps the borrowed 通用角色 立绘 however much they say in their one scene (节省 and 平衡); the queue goes by importance first', () => {
  // the retest's 赶羊的牧童: judged extra, ten lines in one round, all of them asking for a 立绘 — drawn before (value 5 > bar 4)
  const cast = [figure(A), figure(B)]
  let record = {...emptyAutoCastRecord(), tier:{[PACK + '/' + A.figureId]:'recurring', [PACK + '/' + B.figureId]:'extra'}}
  record = noteRound(record, [...Array(10)].map(() => ({ref:B, emotionId:'joy'})).concat([{ref:A, emotionId:'calm'}]), cast, 1)
  for (const level of ['saving', 'balanced']) assert.ok(!summary(planAutoCast(record, cast, level)).some(row => row.startsWith('B:')), level + ': the extra is never drawn')
  assert.ok(summary(planAutoCast(record, cast, 'aggressive')).includes('B:settei'), '激进 still draws everyone who spoke')
  assert.deepEqual(summary(planAutoCast(record, cast, 'aggressive')).slice(0, 1), ['A:settei'], 'the recurring person goes first though the extra asked for more')
  // coming back in a second round is what makes them recurring (tierOf): then they are drawn
  const back = noteRound(record, [{ref:B, emotionId:'calm'}], cast, 2)
  assert.ok(summary(planAutoCast(back, cast, 'balanced')).includes('B:settei'))
})

test('a CG waiting for a figure puts its 人设图 first, even when it never spoke; two failures in a row give it up for the pause', () => {
  const cast = [figure(A, {settei:true, sprites:['calm']}), figure(B)]
  const record = wantSettei(noteRound({...emptyAutoCastRecord(), tier:{[PACK + '/' + A.figureId]:'core'}}, [{ref:A, emotionId:'joy'}], cast, 1), [B])
  assert.deepEqual(summary(planAutoCast(record, cast, 'aggressive')).slice(0, 2), ['B:settei', 'A:joy'], 'B never spoke: its 人设图 first')
  assert.ok(!summary(planAutoCast(record, [cast[0], figure(B, {settei:true})], 'balanced')).some(row => row.startsWith('B:')), 'once it has one, nothing more for B (never spoke)')
  const once = jobFailed(record, {kind:'identity-settei', ref:B}, 10, null, 'm')
  assert.equal(setteiGivenUp(once, B, 20), false)
  const twice = jobFailed(once, {kind:'identity-settei', ref:B}, 20, null, 'm')
  assert.equal(setteiGivenUp(twice, B, 30), true)
  assert.equal(setteiGivenUp(twice, B, 20 + 31 * 60_000), false, 'tried again after the pause')
  assert.equal(pauseEnds(once, 'm'), null, 'one failure is no pause')
  assert.equal(pauseEnds(twice, 'm'), 20 + 30 * 60_000, 'the runtime tries again when the pause ends, not at the next round')
  assert.equal(pauseEnds(twice, 'other'), null, 'another channel is not paused')
})

test('the three levels are one function: 节省 the story\'s own people, 激进 every emotion used; the old levels read as the new', () => {
  const cast = [figure(A, {settei:true, sprites:['calm']}), figure(B, {settei:true, sprites:['calm']})]
  const record = noteRound({...emptyAutoCastRecord(), tier:{[PACK + '/' + A.figureId]:'core', [PACK + '/' + B.figureId]:'recurring'}},
    [{ref:A, emotionId:'love'}, {ref:B, emotionId:'love'}, {ref:B, emotionId:'joy'}], cast, 1)
  const saving = summary(planAutoCast(record, cast, 'saving')), balanced = summary(planAutoCast(record, cast, 'balanced')), aggressive = summary(planAutoCast(record, cast, 'aggressive'))
  assert.ok(saving.every(row => row.startsWith('A:')), '节省: only the core person')
  assert.ok(!balanced.includes('B:love') && aggressive.includes('B:love'), 'a rare emotion asked once: 激进 draws it, 平衡 shows the default')
  assert.ok(saving.length <= balanced.length && balanced.length <= aggressive.length)
  assert.deepEqual(summary(planAutoCast(record, cast, 'late')), balanced, '用到才生成 reads as 平衡')
  assert.deepEqual(summary(planAutoCast(record, cast, 'all')), aggressive, '整卡补全 reads as 激进')
  assert.deepEqual(AUTO_CAST_EMOTIONS.slice(0, 3), ['calm', 'joy', 'anxious'])
})

test('a reply still streaming: its finished lines count for the queue already', () => {
  const cast = [figure(A)]
  const record = {...emptyAutoCastRecord(), tier:{[PACK + '/' + A.figureId]:'recurring'}}
  assert.deepEqual(planAutoCast(record, cast, 'balanced'), [], 'nothing said yet')
  const streaming = {...record, streaming:{turn:2, requests:[{ref:A, emotionId:'calm'}, {ref:A, emotionId:'calm'}, {ref:A, emotionId:'anxious'}]}}
  assert.deepEqual(summary(planAutoCast(streaming, cast, 'balanced')), ['A:settei'])
})

test('an older figure with only an anxious sprite retries calm before drawing any other expression', () => {
  const cast = [figure(A, {settei:true, sprites:['anxious']})]
  const record = noteRound(emptyAutoCastRecord(), Array.from({length:30}, () => ({ref:A, emotionId:'joy'})), cast, 1)
  const calm = {kind:'sprite', ref:A, emotionId:'calm'}
  const failed = jobFailed(jobFailed(record, calm, 10, 'BUSY', 'old'), calm, 20, 'BUSY', 'old')
  assert.deepEqual(planAutoCast(failed, cast, 'balanced', {now:21, channel:'old'}), [])
  assert.deepEqual(planAutoCast(failed, cast, 'balanced', {now:pauseEnds(failed, 'old'), channel:'old'}), [calm])
  assert.deepEqual(autoCastProblem(noteDrawn(failed, {kind:'sprite', ref:B, at:22})), {at:20, kind:'draw', error:'BUSY'})
  const ready = jobReady(failed, calm, 'calm.png', 23)
  assert.deepEqual(planAutoCast(ready, cast, 'balanced', {now:24, channel:'old'}), [], 'must land before expressions are planned')
  assert.deepEqual(summary(planAutoCast(jobsLanded(ready, [calm]), [figure(A, {settei:true, sprites:['anxious','calm']})], 'balanced')), ['A:joy'])
})

// ---------- runtime ----------
function crc32(bytes) {
  let crc = ~0
  for (const byte of bytes) { crc ^= byte; for (let k = 0; k < 8; k++) crc = crc >>> 1 ^ 0xedb88320 & -(crc & 1) }
  return ~crc >>> 0
}
// width × height RGBA; `paint(x, y)` → [r,g,b,a].
function png(width, height, paint) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(paint(x, y), y * (width * 4 + 1) + 1 + x * 4)
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length); out.write(type, 4); data.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const settei = () => png(768, 512, (x, y) => [x % 255, y % 255, 90, 255])
const sprite = ({edge = false, opaque = false} = {}) => png(512, 768, (x, y) => opaque || (edge ? x < 300 : x > 100 && x < 400 && y > 40 && y < 700) ? [200, 100, 50, 255] : [0, 0, 0, 0])
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
async function settle(predicate) { for (let i = 0; i < 200 && !predicate(); i++) await tick() }

function harness({replies, transparent, cost, refuse, refuseFigure, failDraw, bodies = {}, imageProvider} = {}) {
  const files = new Map(), writes = [], prompts = [], generated = []
  const store = {readJson:async key => files.has(key) ? structuredClone(files.get(key)) : null, writeJson:async (key, value) => files.set(key, structuredClone(value)),
    updateJson:async (key, fn) => files.set(key, fn(files.get(key) ?? null)), readBytes:async key => files.get(key) ?? null, writeBytes:async (key, data) => files.set(key, Buffer.from(data)), remove:async key => files.delete(key)}
  const state = {figures:[{ref:A, name:'甲', aliases:[], enabled:true, emotions:[{id:'calm', label:'平和'}, {id:'joy', label:'喜悦'}], settei:false, setteiHash:null, sprites:[], identityAppearance:'黑发'}]}
  let held = null
  const library = {writable:() => true,
    readCast:async () => ({cardId:'card-1', missingPackIds:[], packId:PACK, revision:'r1', cardPath:'cards/triangle.json', raw:{}, rows:[{actorKey:'own', ref:{packId:OWN, figureId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}, name:'主角', aliases:[], enabled:true},
      ...state.figures.map(row => ({actorKey:'auto-' + row.ref.figureId, ref:row.ref, name:row.name, aliases:row.aliases, enabled:true}))], figures:structuredClone(state.figures)}),
    readMedia:async () => settei(),
    write:async input => { if (held) await held; if (refuse && input.changes.some(change => change.op === 'create')) throw Object.assign(new Error('Pack unavailable'), {code:refuse})
      if (refuseFigure && input.changes.some(change => change.ref?.figureId === refuseFigure)) throw Object.assign(new Error('已经有立绘'), {code:'DUPLICATE_ID'}); writes.push(input)
      const refs = []
      for (const change of input.changes) {
        // a created or copied figure joins the automatic pack under the speaker's name
        if (change.op === 'create' || change.op === 'copy') {
          const ref = {packId:PACK, figureId:'0000000' + state.figures.length + '-0000-4000-8000-000000000000'}, named = change.value || change.patch
          state.figures.push({ref, name:named.name, aliases:named.aliases, enabled:true, emotions:[{id:'calm', label:'平和'}, {id:'joy', label:'喜悦'}], defaultEmotion:'calm', settei:false, setteiHash:null, sprites:[]}); refs.push(ref); continue
        }
        const row = state.figures.find(f => f.ref.figureId === change.ref?.figureId); if (!row) continue; for (const s of change.sprites || []) row.sprites.push(s.emotion); if (change.settei) { row.settei = true; row.setteiHash = 'h' }
      }
      return {status:'committed', refs} }}
  const queue = [...(replies || [])]
  const images = {prompt:async input => { prompts.push(input); return {prompt:'p:' + input.kind, promptPreset:input.cardPath === 'cards/triangle.json' ? 'triangle-agency' : 'not-the-card', output:input.kind === 'sprite' ? {size:'1024x1536', background:'transparent'} : {size:'1536x1024', background:'opaque'}} },
    check:(data, kind) => checkAssetImage(data, kind),
    generate:async input => { generated.push(input); if (failDraw) throw Object.assign(new Error('渠道拒绝'), {code:'GENERATION_FAILED'}); const next = queue.shift() || (input.background === 'transparent' ? sprite() : settei()); return {data:new Uint8Array(next), mediaType:'image/png', ...(cost ? {cost} : {})} },
    status:async () => ({ready:true, model:'m', ...(transparent === undefined ? {} : {transparent})})}
  // 激进: whatever the story asks for is drawn (the runtime's tests; the levels' choices are tested above)
  if (imageProvider) {
    const generation = createAssetGeneration({store, getLibrary:() => null, imageProvider:() => imageProvider})
    Object.assign(images, {prompt:generation.autoPrompt, generate:generation.image, status:imageProvider.status})
  }
  const settings = {enabled:true, level:'aggressive', sprites:true, voices:true, music:false}
  const cast = createAutoCast({store, settings:async () => settings, library, images, bodyOf:async (chat, turn) => bodies[turn] ?? null, now:() => 1000})
  // holdWrites(): pack writes wait (never released) — the pictures stay drawn and not landed, as a restart finds them.
  return {cast, files, writes, prompts, generated, state, settings, acceptWrites() { refuseFigure = null }, holdWrites() { held = new Promise(() => {}) }}
}
const chat = {id:'chat-1', sessionId:'s-1', timeline:{branchId:'b1', revision:3}, messages:[{role:'assistant', turn:2, id:'m2'}]}
const kinds = writes => writes.flatMap(w => w.changes.flatMap(c => [...(c.settei ? ['identity-settei'] : []), ...(c.sprites || []).map(() => 'sprite')])).sort()
const body = lines => ({paragraphs:lines.map(([name, mood], i) => ({paragraphId:'p' + i, kind:'line', segment:{name, mood, text:'……'}}))})

test('a streaming reply writes nothing for a new speaker (no 借用形象), and two chats count their rounds separately', async () => {
  const h = harness()
  await h.cast.streamed('cards/c.json', body([['乙', '']]), chat, 2)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(h.writes.length, 0)
  assert.ok(![...h.files.values()].some(value => value?.looks), 'the record keeps no lent looks')
  h.settings.level = 'saving'
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), chat)
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), {...chat, id:'chat-2'})
  const record = [...h.files.values()].find(value => value?.rounds)
  assert.equal(record.rounds[PACK + '/' + A.figureId], 2)
})

test('round requests resolve over the whole cast with the shared resolver; only automatic figures count', () => {
  const cast = {packId:PACK, rows:[{actorKey:'own', ref:{packId:OWN, figureId:'x'}, name:'主角', aliases:[], enabled:true}, {actorKey:'a', ref:A, name:'甲', aliases:['阿甲'], enabled:true}],
    figures:[{ref:A, name:'甲', emotions:[{id:'calm', label:'平和'}, {id:'joy', label:'喜悦'}], defaultEmotion:'calm'}]}
  assert.deepEqual(roundRequests(body([['阿甲', '喜悦'], ['主角', '喜悦'], ['路人', '悲伤'], ['甲', ''], ['甲', '狂喜乱舞']]), cast), [{ref:A, emotionId:'joy'}, {ref:A, emotionId:'calm'}, {ref:A, emotionId:null}], 'no mood asks for the default emotion; an unmatched mood asks for none')
})

test('a new figure: 人设图 then its first 立绘 from it, each landed at once (a running director keeps its own assets)', async () => {
  const h = harness()
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), chat)
  await settle(() => kinds(h.writes).length >= 3)
  assert.deepEqual(h.prompts.map(p => [p.kind, p.emotionId ?? null]), [['identity-settei',null], ['sprite','calm'], ['sprite','joy']])
  assert.ok(h.generated.every(input => input.promptPreset === 'triangle-agency'), 'all automatic drawings resolve their style from the card (and its pack)')
  const record = [...h.files.values()].find(value => value?.drawn?.length)
  assert.deepEqual(record.drawn.map(entry => entry.promptPreset), h.generated.map(input => input.promptPreset))
  assert.equal(h.generated[1].references.length, 1, 'the 立绘 is drawn from the 人设图')
  assert.deepEqual(kinds(h.writes), ['identity-settei', 'sprite', 'sprite'])
  assert.deepEqual(h.writes[0].source, {chatId:'chat-1', branchId:'b1', revision:3, turn:2, messageId:'m2', paragraphIds:['p0']}, 'the write serves the round')
  await settle(() => ![...h.files.keys()].some(key => key.endsWith('.png')))
  assert.deepEqual([...h.files.keys()].filter(key => key.endsWith('.png')), [], 'landed pictures leave the disk')
})

test('automatic sprites send quality only when the OpenAI-compatible channel sets it', async t => {
  const picture = png(560, 840, (x, y) => x > 100 && x < 400 && y > 40 && y < 760 ? [200, 100, 50, 255] : [0, 0, 0, 0]).toString('base64')
  for (const quality of [undefined, 'medium', 'high']) await t.test(quality ?? 'server default', async () => {
    const channel = {id:'fixture', provider:'openai', baseUrl:'https://image.example/v1', model:'fixture-image', apiKey:'test', options:quality ? {quality} : {}}
    const requests = []
    const imageProvider = stageImageProvider(() => ({imageBackend:'openai', activeImageChannel:channel.id, imageChannels:[channel]}),
      (selected, request, options) => generateImage(selected, request, {...options, fetchImpl:async (_url, {body}) => {
        const payload = body instanceof FormData ? Object.fromEntries(body) : JSON.parse(body)
        requests.push(payload)
        if (payload.quality !== quality) return Response.json({error:{message:'Unexpected quality'}}, {status:400})
        return Response.json({data:[{b64_json:picture}]})
      }}))
    const h = harness({imageProvider})
    Object.assign(h.state.figures[0], {settei:true, setteiHash:'fixture', defaultEmotion:'calm'})
    await h.cast.round('cards/c.json', body([['甲', '平和']]), chat)
    await settle(() => kinds(h.writes).includes('sprite') || requests.some(payload => payload.quality !== quality))
    assert.equal(requests.length, 1)
    assert.ok(requests[0]['image[]'], 'the sprite edit carries the settei reference')
    assert.equal(Object.hasOwn(requests[0], 'quality'), quality !== undefined)
    assert.equal(requests[0].quality, quality)
    assert.deepEqual(kinds(h.writes), ['sprite'])
  })
})

// every ready picture of the card went in one write, so one the library refused (a second 平和 for a
// figure switched off) kept every other picture from landing for two days; nobody saw why.
test('one figure\'s refused landing holds back only its own pictures, which stay ready with a write error; a figure switched off is not drawn', async () => {
  const h = harness({refuseFigure:B.figureId})
  const C = {packId:PACK, figureId:'cccccccc-0000-4000-8000-000000000003'}
  h.state.figures.push({ref:B, name:'乙', aliases:[], enabled:true, emotions:[{id:'calm', label:'平和'}, {id:'joy', label:'喜悦'}], settei:false, setteiHash:null, sprites:[]},
    {ref:C, name:'丙', aliases:[], enabled:false, emotions:[{id:'calm', label:'平和'}, {id:'joy', label:'喜悦'}], settei:false, setteiHash:null, sprites:[]})
  await h.cast.round('cards/c.json', body([['甲', '喜悦'], ['乙', '喜悦'], ['丙', '喜悦']]), chat)
  const record = () => [...h.files.values()].find(value => value?.jobs)
  await settle(() => h.state.figures[0].sprites.includes('calm') && record().writeFailures?.length)
  assert.equal(record().writeFailures.at(-1).error, 'DUPLICATE_ID')
  const saved = Object.values(record().jobs).find(job => job.kind === 'identity-settei' && job.ref.figureId === B.figureId)
  assert.equal(saved.status, 'ready')
  const bytes = h.files.get(saved.file)
  assert.ok(bytes)
  h.acceptWrites()
  await h.cast.resume()
  await settle(() => h.state.figures[1].settei && !h.files.has(saved.file))
  assert.ok(h.writes.some(write => Object.values(write.images).includes(bytes)))
  assert.equal(h.prompts.filter(input => input.figure.ref.figureId === B.figureId && input.kind === 'identity-settei').length, 1)
  assert.ok(!h.prompts.some(input => input.figure.ref.figureId === C.figureId), 'nothing drawn for a figure switched off')
})

test('a CG of the image plugin waits for the round’s casting in its settlement, then for the 人设图 of the figures in it; a 人设图 that fails twice is unavailable', async () => {
  const h = harness()
  let cast = false
  const waiting = h.cast.awaitCast('cards/c.json', 's-1', 2).then(() => { cast = true })
  await tick()
  assert.equal(cast, false, 'the turn is not cast yet')
  await h.cast.round('cards/c.json', body([['路人', '']]), chat)
  await tick(); await tick()
  assert.equal(cast, false, '路人 waits for the settlement')
  await h.cast.settled('cards/c.json', chat, 2)
  await waiting
  assert.equal(cast, true)
  assert.deepEqual(h.writes, [])
  assert.deepEqual(h.generated, [])
  h.writes.length = 0
  const ready = await h.cast.awaitSettei('cards/c.json', [A, {packId:OWN, figureId:'x'}])
  assert.deepEqual(ready, {unavailable:[]})
  assert.deepEqual(kinds(h.writes), ['identity-settei'], 'A never spoke: only its 人设图 is drawn, for the CG')
  assert.deepEqual(await h.cast.awaitSettei('cards/c.json', [A]), {unavailable:[]}, 'it has one now: no wait')
  const failing = harness({failDraw:true})
  assert.deepEqual(await failing.cast.awaitSettei('cards/c.json', [A]), {unavailable:[A]})
  assert.equal(failing.generated.length, 2, 'tried twice, then given up')
})

// casting is the background settlement's work. A round notes its new speakers; the settlement decides each one
// (written at once); the turn settled, missed names wait for appearance.
test('new speakers wait for the settlement: each decision is written at once and counts the rounds they spoke in; missed names wait for appearance', async () => {
  const opening = body([['村长', '']]), first = body([['村长', '喜悦'], ['牛童', ''], ['旅人', '']])
  const h = harness({bodies:{1:opening, 2:first}})
  const greeting = {...chat, messages:[{role:'assistant', turn:1, greeting:true, id:'m1'}]}
  await h.cast.round('cards/c.json', opening, greeting)
  assert.deepEqual(h.writes, [], 'the opening casts nobody: no settlement yet')
  await h.cast.round('cards/c.json', first, chat)
  const waiting = await h.cast.waiting('cards/c.json', chat, 2)
  assert.deepEqual(waiting.speakers.map(row => [row.name, row.turns, row.source.messageId]), [['村长', [1, 2], 'm1'], ['牛童', [2], 'm2'], ['旅人', [2], 'm2']],
    'the opening\'s speaker still waits, with both rounds; the write serves the round they came on in')
  assert.equal(await h.cast.decide('cards/c.json', chat, '村长', {same:{}, copy:{}, appearance:{村长:{face:'白须', bodySFW:'粗布衣'}}, about:{村长:'村子的长老'}, importance:{村长:'core'}, voice:{}}), null)
  assert.deepEqual(h.writes.at(-1).changes, [{op:'create', kind:'figures', value:{name:'村长', aliases:[], description:'村子的长老'}, looks:{face:'白须', bodySFW:'粗布衣'}}])
  assert.equal(h.writes.at(-1).source.messageId, 'm1')
  assert.equal(await h.cast.decide('cards/c.json', chat, '牛童', {same:{牛童:A}, copy:{}, appearance:{}, about:{}, importance:{}, voice:{}}), null, 'another naming of 甲')
  assert.match(await h.cast.decide('cards/c.json', chat, '村长', null), /不在待选角/, 'decided once')
  const file = [...h.files.keys()].find(key => key.startsWith('auto-cast/') && key !== 'auto-cast/index.json')
  const elder = h.state.figures.find(row => row.name === '村长').ref, key = PACK + '/' + elder.figureId
  assert.equal(h.files.get(file).lines[key], 2, 'its line of the opening and of round 2')
  assert.equal(h.files.get(file).rounds[key], 2)
  assert.equal(h.files.get(file).tier[key], 'core')
  assert.deepEqual(h.files.get(file).same, {牛童:A})
  const created = h.writes.length
  await h.cast.settled('cards/c.json', chat, 2)
  assert.ok(!h.writes.slice(created).some(write => write.changes.some(change => change.op === 'create')))
  assert.match(h.files.get(file).castFailures.at(-1).error, /旅人.*待补外貌/)
  assert.deepEqual((await h.cast.waiting('cards/c.json', chat, 2)).speakers.map(row => row.name), ['旅人'])
  const next = {...chat, messages:[{role:'assistant', turn:3, id:'m3'}]}
  await h.cast.round('cards/c.json', body([['旅人', ''], ['牛童', '']]), next)
  assert.equal(await h.cast.waiting('cards/c.json', chat, 3), null, 'the previous snapshot cannot stand for turn 3')
  assert.deepEqual((await h.cast.waiting('cards/c.json', next, 3)).speakers.map(row => row.name), ['旅人'])
})
test('settlement resolves a newly available alias without creating or drawing another person', async () => {
  const h = harness()
  await h.cast.round('cards/c.json', body([['阿甲', '']]), chat)
  h.state.figures[0].aliases.push('阿甲')
  await h.cast.settled('cards/c.json', chat, 2)
  assert.deepEqual([...h.files.values()].find(value => value?.jobs).same, {阿甲:A})
  assert.deepEqual(h.writes, [])
  assert.deepEqual(h.generated, [])
})
test('speakers waiting on another branch or a round taken back are not cast', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const h = harness()
  const withoutRound = async result => {
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.tick(10000)
    return result
  }
  await h.cast.round('cards/c.json', body([['路人', '']]), chat)
  const other = {...chat, timeline:{branchId:'b2', revision:4}, messages:[{role:'assistant', turn:2, id:'m2b'}]}
  assert.deepEqual((await withoutRound(h.cast.waiting('cards/c.json', other, 2))).speakers, [])
  await withoutRound(h.cast.settled('cards/c.json', other, 2))
  assert.deepEqual(h.writes, [])
  assert.deepEqual((await withoutRound(h.cast.waiting('cards/c.json', chat, 2))).speakers, [], 'dropped')
})

test('a failed cheap check redraws once, then the second picture is used; every call is kept with its cost', async () => {
  const h = harness({replies:[settei(), sprite({edge:true}), sprite({edge:true})], cost:{usd:0.04, estimated:true}})
  await h.cast.round('cards/c.json', body([['甲', '平和']]), chat)
  await settle(() => kinds(h.writes).length >= 2)
  assert.equal(h.generated.length, 3, '人设图 + 立绘 + one redraw')
  const record = [...h.files].find(([key]) => key.endsWith('.json') && !key.endsWith('index.json'))[1]
  assert.deepEqual(record.drawn.map(row => [row.kind, row.emotionId, row.channel, row.cost?.usd, typeof row.ms]),
    [['identity-settei', null, 'm', 0.04, 'number'], ['sprite', 'calm', 'm', 0.04, 'number'], ['sprite', 'calm', 'm', 0.04, 'number']], 'kept after landing, the redraw too')
})

test('an opaque 立绘 is not used: its job fails like any other and is tried again (the image entry keys that channel next)', async () => {
  const h = harness({replies:[settei(), sprite({opaque:true})]})
  await h.cast.round('cards/c.json', body([['甲', '平和']]), chat)
  await settle(() => kinds(h.writes).length >= 2)
  assert.deepEqual(kinds(h.writes), ['identity-settei', 'sprite'], 'only the transparent one lands')
  const record = [...h.files].find(([key]) => key.endsWith('.json') && !key.endsWith('index.json'))[1]
  assert.equal(record.channels, undefined, 'no channel is given up')
})

test('a channel without transparency still draws 立绘: they are asked for transparent, the image entry keys them', async () => {
  const h = harness({transparent:false})
  await h.cast.round('cards/c.json', body([['甲', '平和']]), chat)
  await settle(() => kinds(h.writes).length >= 2)
  assert.deepEqual(kinds(h.writes), ['identity-settei', 'sprite'])
  assert.equal(h.generated[1].background, 'transparent')
})
// 自动素材 › 自动立绘 / 自动配音 / 自动 BGM: each part read from the one setting in effect (effectiveAutoCast).
test('自动立绘 off: the new person is still cast, nothing is drawn, and a CG of them is told at once they have no 人设图', async () => {
  const h = harness()
  h.settings.sprites = false
  await h.cast.round('cards/c.json', body([['甲', '喜悦'], ['乙', '']]), chat)
  assert.equal(await h.cast.decide('cards/c.json', chat, '乙', {same:{}, copy:{}, appearance:{乙:{face:'短发', bodySFW:'制服'}}, about:{}, importance:{乙:'recurring'}, voice:{}}), null)
  await tick(); await tick()
  assert.equal(h.generated.length, 0, 'no picture')
  assert.deepEqual(h.writes.map(write => write.changes[0].value?.name), ['乙'], 'the casting wrote 乙')
  assert.deepEqual(await h.cast.awaitSettei('cards/c.json', [A]), {unavailable:[A]}, 'no wait for a picture that will not come')
  h.settings.sprites = true
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), {...chat, messages:[{role:'assistant', turn:3, id:'m3'}]})
  await settle(() => kinds(h.writes).includes('sprite'))
  assert.deepEqual([...new Set(kinds(h.writes))], ['identity-settei', 'sprite'], 'on again: drawn')
})

test('自动 BGM and 自动背景 follow their own switches', async () => {
  const h = harness()
  assert.equal(await h.cast.music('cards/c.json'), false, 'BGM off')
  h.settings.music = true
  assert.equal(await h.cast.music('cards/c.json'), true)
  assert.equal(await h.cast.backgrounds('cards/c.json'), false, '自动背景 off')
  h.settings.backgrounds = true
  assert.equal(await h.cast.backgrounds('cards/c.json'), true)
})

test('switched off, nothing is counted or drawn; after a restart the record lands and continues', async () => {
  const h = harness()
  h.settings.enabled = false
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), chat)
  assert.equal(h.generated.length, 0)
  h.settings.enabled = true
  h.holdWrites()
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), chat)
  await settle(() => h.generated.length >= 2)
  h.cast.dispose()
  // a new runtime over the same files (a restart) lands what was drawn.
  const again = createAutoCast({store:{readJson:async k => h.files.get(k) ?? null, writeJson:async (k, v) => h.files.set(k, v), updateJson:async (k, fn) => h.files.set(k, fn(h.files.get(k) ?? null)),
    readBytes:async k => h.files.get(k) ?? null, writeBytes:async (k, d) => h.files.set(k, d), remove:async k => h.files.delete(k)},
    settings:async () => ({enabled:true, level:'aggressive', sprites:true, voices:true, music:false}), library:{...h, writable:() => true, readCast:async () => ({cardId:'card-1', packId:PACK, revision:'r', rows:[], figures:structuredClone(h.state.figures)}),
      write:async input => { h.writes.push(input); return {refs:[]} }}, images:{status:async () => ({ready:false})}})
  await again.resume()
  await settle(() => h.writes.length > 0)
  assert.deepEqual(kinds(h.writes), ['identity-settei', 'sprite'])
})

test('automatic prompts come from the same templates as the asset pictures', async () => {
  const generation = createAssetGeneration({store:{readJson:async () => undefined}, getLibrary:() => null, linkedAppearance:async ref => ref.figureId === 'f' ? {identityAppearance:'黑色短发'} : null})
  const figure = {ref:{packId:'p', figureId:'f'}, name:'甲', emotions:[{id:'joy', label:'喜悦'}]}
  const sprite = await generation.autoPrompt({kind:'sprite', figure, emotionId:'joy', fromSettei:true})
  assert.match(sprite.prompt, /甲/); assert.match(sprite.prompt, /喜悦/); assert.match(sprite.prompt, /黑色短发/); assert.match(sprite.prompt, /Image 1: Approved identity settei/)
  assert.deepEqual(sprite.output, {size:'1024x1536', background:'transparent'})
  assert.match((await generation.autoPrompt({kind:'identity-settei', figure, userPrompt:'front and back'})).prompt, /front and back/)
  generation.dispose()
})

test('automatic prompts dress the figure in its default outfit\'s record text', async () => {
  let enabled = true
  const library = {getPackSnapshot:async () => ({figures:{f:{outfits:[{key:'swim', label:'泳装', enabled:false}, {key:'magic', label:'魔法少女服', enabled}]}}})}
  const asked = []
  // the real lookup: appearanceFromImageCharacter over the figure's record (null: the record's default outfit)
  const {appearanceFromImageCharacter} = await import('../tavern-plugin/lib/domain/image-character-appearance.js')
  const record = {traits:{face:'银发红瞳', faceBack:'braided hair at the nape'}, outfits:[{id:'swim', name:'泳装', upper:'swimsuit'}, {id:'magic', name:'魔法少女服', default:true, upper:'pink magical girl dress', lower:'white cape', back:'star clasp on the cape'}]}
  const generation = createAssetGeneration({store:{readJson:async () => undefined}, getLibrary:() => library,
    linkedAppearance:async ref => { asked.push(ref.outfitKey); return appearanceFromImageCharacter(record, ref.outfitKey) }})
  const figure = {ref:{packId:'p', figureId:'f'}, name:'甲', emotions:[{id:'joy', label:'喜悦'}]}
  const sprite = (await generation.autoPrompt({kind:'sprite', figure, emotionId:'joy', fromSettei:true})).prompt
  assert.match(sprite, /银发红瞳/); assert.match(sprite, /Outfit: 魔法少女服/); assert.match(sprite, /pink magical girl dress；white cape/); assert.doesNotMatch(sprite, /swimsuit/)
  const settei = (await generation.autoPrompt({kind:'identity-settei', figure})).prompt
  // The default outfit's settei is the figure's base sheet.
  assert.match(settei, /Outfit: 魔法少女服\./); assert.match(settei, /Outfit: """pink magical girl dress；white cape"""/); assert.match(settei, /This is the default outfit\./)
  assert.match(settei, /Back view only[^\n]+braided hair at the nape[^\n]+star clasp on the cape/)
  assert.doesNotMatch(sprite, /braided hair at the nape|star clasp on the cape/)
  assert.deepEqual(asked, ['magic', 'magic'])
  // a figure with no picture yet has no enabled outfit: the 人物库 record's default outfit dresses it
  enabled = false
  const drawn = (await generation.autoPrompt({kind:'sprite', figure, emotionId:'joy', fromSettei:true})).prompt
  assert.match(drawn, /Outfit: 魔法少女服/); assert.match(drawn, /pink magical girl dress；white cape/); assert.doesNotMatch(drawn, /swimsuit/)
  assert.equal(asked.at(-1), null)
  generation.dispose()
})

// 11-12 验收: a write the library refused showed only in the host log; now the card's record keeps it for 自动素材's page.
test('a refused write is kept for the player and the round stops there; the status names it until a picture lands after it', async () => {
  const h = harness({refuse:'ASSET_UNAVAILABLE'})
  await h.cast.round('cards/c.json', body([['路人', '']]), chat)
  assert.equal(await h.cast.decide('cards/c.json', chat, '路人', null), 'ASSET_UNAVAILABLE', 'the settlement is told')
  assert.deepEqual(await h.cast.status('cards/c.json'), {problem:{at:1000, kind:'write', error:'ASSET_UNAVAILABLE'}})
  assert.deepEqual(h.writes, [])
  assert.deepEqual((await h.cast.waiting('cards/c.json', chat, 2)).speakers.map(row => row.name), ['路人'], 'still waiting: asked again at the next settlement')
  const failed = noteWriteFailure(emptyAutoCastRecord(), {at:5, error:'REVISION_CONFLICT'})
  assert.deepEqual(autoCastProblem(noteDrawn(failed, {kind:'sprite', at:4})), autoCastProblem(failed), 'a picture before it does not clear it')
  assert.equal(autoCastProblem(noteDrawn(failed, {kind:'sprite', at:6})), null, 'a picture after it does')
  assert.deepEqual(autoCastProblem(noteDrawn(failed, {kind:'sprite', at:6, failed:true})), autoCastProblem(failed), 'nor a failed one')
  const drawFailed = jobFailed(failed, {kind:'sprite', ref:A, emotionId:'joy'}, 9, Object.assign(new Error('x'), {code:'GENERATION_FAILED'}))
  assert.deepEqual(autoCastProblem(drawFailed), {at:9, kind:'draw', error:'GENERATION_FAILED'}, 'the latest of cast, write and picture problems')
})
// 11-12: every figure 自动素材 made before 外貌 went with it had an empty 人物库 record (场景配图 read nothing). The 外貌 the
// record still held goes with the first pictures, or after a restart in one write for figures already drawn; then it leaves the record.
test('the 外貌 waiting in the record reaches the 人物库 record: with the pictures, or after a restart for a figure already drawn', async () => {
  const h = harness(), looks = {face:'黑发', bodySFW:'校服'}
  await h.cast.round('cards/c.json', body([['甲', '喜悦']]), chat)
  const key = 'card-1', file = [...h.files.keys()].find(k => k.startsWith('auto-cast/') && k !== 'auto-cast/index.json')
  h.cast.dispose()
  // a record from before the fix: its figure drawn, its 外貌 still waiting
  h.state.figures[0].settei = true
  h.files.set(file, {...h.files.get(file), appearance:{[PACK + '/' + A.figureId]:looks}, jobs:{}})
  h.writes.length = 0
  const again = createAutoCast({store:{readJson:async k => structuredClone(h.files.get(k) ?? null), writeJson:async (k, v) => h.files.set(k, v), updateJson:async (k, fn) => h.files.set(k, fn(h.files.get(k) ?? null)),
    readBytes:async k => h.files.get(k) ?? null, writeBytes:async (k, d) => h.files.set(k, d), remove:async k => h.files.delete(k)},
    settings:async () => ({enabled:true, level:'aggressive', sprites:true, voices:true, music:false}), library:{writable:() => true, readCast:async () => ({cardId:key, missingPackIds:[], packId:PACK, revision:'r', rows:[], figures:structuredClone(h.state.figures)}),
      write:async input => { h.writes.push(input); return {refs:[]} }}, images:{status:async () => ({ready:false})}})
  await again.resume()
  await settle(() => h.writes.length > 0)
  assert.deepEqual(h.writes[0].changes, [{op:'patch', kind:'figures', ref:{packId:PACK, kind:'figures', figureId:A.figureId}, looks}])
  await settle(() => !h.files.get(file).appearance?.[PACK + '/' + A.figureId])
  assert.deepEqual(h.files.get(file).appearance, {}, 'the record keeps no copy')
  await again.resume(); await tick()
  assert.equal(h.writes.length, 1, 'delivered once')
})

