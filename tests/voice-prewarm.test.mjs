import test from 'node:test'
import assert from 'node:assert/strict'
import {createAssetPackSpeech, likelyCastOrder} from '../tavern-plugin/lib/domain/asset-pack-speech.js'
import {defaultAssetEngineSettings} from '../tavern-plugin/lib/domain/asset-engine-settings.js'
import {stageEnabledExtension} from './helpers/stage-enabled-settings.mjs'

const until = async (check, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 25))) if (await check()) return
  assert.fail('timed out')
}

test('a session\'s speech warms every reference voice of the card\'s bound packs, one at a time, before any line, likeliest last', async t => {
  const spec = {name:'clone', language:'ja', defaultSource:'fish', sources:{fish:{kind:'reference-list', provider:'fish-audio', references:[{media:'b'.repeat(64), text:'参考', language:'ja'}]}}}
  const cloud = {name:'cloud', language:'ja', defaultSource:'fish', sources:{fish:{kind:'voice-id', provider:'fish-audio', voiceId:'x'}}}
  const row = (actorKey, packId, voiceSpec) => ({actorKey, ref:{packId, figureId:actorKey}, name:actorKey, enabled:true, figure:{voice:{voice:actorKey}}, voiceSpec})
  const rows = [row('f_ema', 'bound', spec), row('f_hiro', 'bound', spec), row('f_cloud', 'bound', cloud), row('f_global', 'global', spec)]
  const byKey = alias => rows.find(item => item.actorKey === alias)
  const opened = []
  const presentation = {
    extension:{...stageEnabledExtension({schemaVersion:1, assetBindings:{boundPackIds:['bound']}})},
    subscribe:() => () => {},
    figureRows:async () => rows,
    resolveName:async alias => { opened.push(alias); return {status:'resolved', ref:byKey(alias).ref} },
    resolveFigure:async ref => ({value:{enabled:true, voice:{voice:ref.figureId}, emotions:[]}, voiceSpec:byKey(ref.figureId).voiceSpec, revision:'r1'}),
  }
  let active = 0, peak = 0
  const warmed = [], prepared = []
  const tts = {apiVersion:1, subscribe:() => () => {},
    registerVoiceSource:({sourceId}) => ({source:sourceId, dispose() {}}),
    grantConsumer:() => ({grant:{}, dispose() {}}),
    async prewarm({voice}, options) { if (options.prepareOnly) { assert.equal(warmed.length, 0); prepared.push(voice.source); return } active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 10)); warmed.push(voice.source); active-- }}
  const speech = createAssetPackSpeech({presentation, getEngine:() => defaultAssetEngineSettings(), getTts:() => tts, getBinding:async () => ({serviceId:'local'}), scope:'dsh-browser'})
  t.after(() => speech.dispose())
  // Created at session start, it warms the cast by itself; prewarmCast() resolves after that run.
  await until(() => warmed.length === 2)
  await speech.prewarmCast()
  assert.deepEqual([...new Set(opened)], ['f_ema', 'f_hiro'], 'only reference voices of bound packs are opened; no other service is probed')
  // Every pool is read before any warm goes out; the worker warms the newest first, so the likeliest (here the first in the catalogue) goes last.
  assert.equal(prepared.length, 2)
  assert.equal(warmed.length, 2); assert.match(warmed[0], /f_hiro/); assert.match(warmed[1], /f_ema/)
  assert.equal(peak, 1, 'prewarms go out one at a time')
  // Her first line opens the same voice: it is already warm and is not sent again.
  assert.equal((await speech.open('f_ema')).available, true)
  await speech.prewarmCast()
  assert.equal(warmed.length, 2)
})

test('the cast warms in the order the recent story names its figures; again sends it once more; a warm the service refused is sent again', async t => {
  const spec = {name:'clone', language:'ja', defaultSource:'fish', sources:{fish:{kind:'reference-list', provider:'fish-audio', references:[{media:'b'.repeat(64), text:'参考', language:'ja'}]}}}
  const row = (actorKey, name, aliases = []) => ({actorKey, ref:{packId:'bound', figureId:actorKey}, name, aliases, enabled:true, figure:{voice:{voice:actorKey}}})
  const rows = [row('f_a', '艾玛'), row('f_b', '希罗', ['ヒロ']), row('f_c', '诺亚')]
  assert.deepEqual(likelyCastOrder(rows, '艾玛说了话。之后ヒロ来了。').map(r => r.actorKey), ['f_b', 'f_a', 'f_c'])
  assert.deepEqual(likelyCastOrder(rows, '').map(r => r.actorKey), ['f_a', 'f_b', 'f_c'])
  const presentation = {
    extension:{...stageEnabledExtension({schemaVersion:1, assetBindings:{boundPackIds:['bound']}})},
    subscribe:() => () => {},
    figureRows:async () => rows,
    resolveName:async alias => ({status:'resolved', ref:rows.find(r => r.actorKey === alias).ref}),
    resolveFigure:async ref => ({value:{enabled:true, voice:{voice:ref.figureId}, emotions:[]}, voiceSpec:spec, revision:'r1'}),
  }
  const warmed = []
  let refuse = true
  const tts = {apiVersion:1, subscribe:() => () => {},
    registerVoiceSource:({sourceId}) => ({source:sourceId, dispose() {}}),
    grantConsumer:() => ({grant:{}, dispose() {}}),
    async prewarm({voice}, options) {
      if (options.prepareOnly) return
      if (refuse) throw Object.assign(new Error('SERVICE_OFFLINE'), {code:'SERVICE_OFFLINE'})
      warmed.push(voice.source.split(':')[2])
    }}
  let text = '诺亚开口了。'
  const speech = createAssetPackSpeech({presentation, getEngine:() => defaultAssetEngineSettings(), getTts:() => tts, getBinding:async () => ({serviceId:'local'}), scope:'dsh-browser', recentText:() => text})
  t.after(() => speech.dispose())
  await speech.prewarmCast()
  assert.deepEqual(warmed, [], 'the service was off')
  // The worker is up now: her next open sends her warm again.
  refuse = false
  await speech.open('f_a')
  await speech.prewarmCast()
  // Her open re-sent hers; the cast run re-sends the others the service refused, the likeliest (诺亚, named) last.
  assert.deepEqual(warmed, ['f_a', 'f_b', 'f_c'])
  // The player is back after a pause and the story now names 希罗 last: the whole cast once more, 希罗 last.
  text = '诺亚走了，希罗来了。'
  warmed.length = 0
  await speech.prewarmCast({again:true})
  assert.deepEqual(warmed, ['f_a', 'f_c', 'f_b'])
})