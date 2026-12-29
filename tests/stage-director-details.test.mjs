// Director details: one round's streaming windows continue one background conversation, and the
// entrance reads the card's stage switch in effect (effectiveCardStage).
import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture, answer} from './helpers/stage-director-harness.mjs'
import {modelCall} from './helpers/director-model-call.mjs'
import {directorPromptData} from './fixtures/asset-packs/prompt.mjs'
import {performanceFixture} from './helpers/performance-director-fixture.mjs'
import {createStreamingPackDirector} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-streaming-pack.js'
import {runAssetPackDirector} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-asset-pack-director.js'
import {createBackgroundNativeRuntime} from './fixtures/background-native-runtime.mjs'

import {createModelSlotRuntime} from '../tavern-plugin/lib/domain/model-slot-runtime.js'
import {bubbleInjection, bubbleInstructionPreview, normalizeBubbleConfig} from '../tavern-plugin/lib/domain/dialogue-bubbles.js'
import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'

test('director preview and refresh resolve the same slot as execution without changing the story prompt', async t => {
  const story = {provider:'fake', model:'story'}, director = {provider:'fake', model:'director'}
  const settings = {}
  const {resolveSlot} = createModelSlotRuntime({readTavernSettings:async () => settings,
    backgroundConfigForSession:async () => ({}), modelSelection:() => story})
  const selection = chat => resolveSlot('dsh.stage','director',chat.sessionId,{id:'director',fallback:'foreground'})
  const f = await fixture(request => modelCall(request,{name:'stage_update',arguments:answer}), {selection})
  t.after(() => f.dispose())
  const config = normalizeBubbleConfig({enabled:true}), args = {sessionId:f.read().sessionId}
  const rpc = createStageHandlers({assetRuntime:f.assets, stageDirector:f.director, chatForSession:f.read, str:String,
    dialogueBubbles:{read:() => config, snapshot:() => ({config})}, assetEngineSettings:f.engineSettings,
    requestPerformance:{stage:(_,run) => run()}, readStageChat:{view:f.read},
    readBubbleTitleChat:chat => ({...chat, requestMode:'sillytavern'}), readDialogueBubblePlacement:() => null,
    dialogueBubblePresets:{list:() => []}, bubbleInjection, bubbleInstructionPreview})
  const {injection} = await rpc.getDialogueBubbles(args)
  assert.ok(injection.some(part => part.key === 'format' && part.text && part.tokens > 0))
  const first = await rpc.previewStageDirectorPrompt(args)
  assert.deepEqual(first.selection,story)
  assert.ok(first.system && first.messages.length && first.tools.length)
  settings.modModels = {'dsh.stage':{director}}
  const refreshed = await rpc.previewStageDirectorPrompt(args)
  assert.deepEqual(refreshed.selection,director)
  assert.ok(refreshed.sections.length)
  assert.deepEqual((await rpc.getDialogueBubbles(args)).injection,injection)
  assert.equal(f.calls.length,0)
  await f.director.get(f.read(),1)
  await f.director.drain()
  assert.deepEqual(f.calls.map(call => call.selection),[director])
})

test('background slots follow global defaults only for games without their own model set', async () => {
  const story = {provider:'fake', model:'story'}, background = {provider:'fake', model:'background'}
  const {resolveSlot} = createModelSlotRuntime({readTavernSettings:async () => ({defaultBackgroundModel:background}),
    backgroundConfigForSession:async id => id === 'legacy' ? {} : {modelSetVersion:1}, modelSelection:() => story})
  const resolve = id => resolveSlot('sample','scene',id,{id:'scene',fallback:'background'})
  assert.deepEqual(await resolve('legacy'),background)
  assert.deepEqual(await resolve('independent'),story)
})

for (const [reason, change] of [
  ['同字节正文的新生成操作', chat => {
    const operations = chat.timeline.operations
    const current = Object.values(operations).findLast(op => op.kind === 'body')
    operations.replacement = { ...current, id: 'replacement' }
  }],
  ['同一轮换分支', chat => { chat.timeline.branchId = 'new-branch' }],
  ['待重导轮已删除', chat => { chat.messages = [] }],
  ['前台已推进到下一轮', chat => { chat.messages.push({ role:'assistant', turn:2, text:'下一轮' }) }]
]) {
  test('舞台重导在提交前拒绝重置' + reason, async t => {
    let expected
    const f = await fixture(() => assert.fail('旧请求不能发起新导演任务'), {
      async beforeReset(store) {
        expected = await store.updateChat('chat', chat => {
          change(chat)
          const current = chat.messages.find(message => message.role === 'assistant')
          if (current) current.stageDirectionAssetPacks = { keep: true }
          return chat
        })
      }
    })
    t.after(() => f.dispose())
    await assert.rejects(f.director.retry(f.read(), 1, { regenerate:true }), { code:'REVISION_CONFLICT' })
    assert.deepEqual(f.read(), expected)
  })
}

test('舞台重导成功重置后换了分支，旧请求不会开始新分支的导演', async t => {
  const f = await fixture(() => assert.fail('旧请求不能发起新导演任务'))
  t.after(() => f.dispose())
  const reset = await f.director.retry(f.read(), 1, { regenerate:true })
  assert.equal(reset.generation, 1)
  f.branch()
  await assert.rejects(f.director.get(reset.chat, 1, null, { generate:true, retry:true }), { code:'REVISION_CONFLICT' })
  assert.equal(f.calls.length, 0)
})

const text = Array.from({length:7}, (_, i) => `Synthetic paragraph ${i + 1}.`).join('\n\n')

test('the windows of one round share one conversation, closed once the round settles; the next round opens its own', async t => {
  const tokens = []
  const f = await fixture(async request => {
    const tail = directorPromptData(request), first = tail.first ?? 1
    return modelCall(request, {name:'stage_update', arguments:{sequence:1, through:first + tail.reply.length - 1, done:true,
      beats:first === 1 ? [{at:1, ops:[answer.beats[0].ops[0]]}] : []}})
  }, {openConversation:() => {
    const token = {closed:false, close() {token.closed = true}}
    tokens.push(token)
    return token
  }})
  t.after(() => f.dispose())
  async function streamRound(turn) {
    const op = f.beginReply(turn), stream = await f.director.beginStream(f.read(), turn)
    stream.update(text); await f.director.drain()
    f.commitReply(op, turn, text); await f.director.get(f.read(), turn); await f.director.drain()
    const done = await f.director.get(f.read(), turn, null, {readOnly:true})
    assert.equal(done.phase, 'done', done.error)
  }
  await streamRound(2)
  assert.equal(f.calls.length, 2, 'two windows')
  assert.equal(tokens.length, 1, 'both windows of the round share one conversation')
  assert.ok(f.calls.every(call => call.persistent === false && call.conversation === tokens[0]))
  assert.equal(tokens[0].closed, true, 'the settled round closed its conversation')
  await streamRound(3)
  assert.equal(tokens.length, 2, 'the next round opens its own conversation')
  assert.ok(f.calls.slice(2).every(call => call.conversation === tokens[1]))
  assert.equal(tokens[1].closed, true)
})

test('native: one-shot runs of one conversation continue its session; a closed conversation refuses and a new one starts fresh', {skip:!process.env.DSH_BOOT_MODULE, timeout:30000}, async t => {
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE)
  t.after(() => runtime.dispose())
  const run = (marker, conversation) => runtime.runBackground({sessionId:'scene-parent', task:'stage-director', persistent:false,
    selection:{provider:'scene-fixture', model:'fixture-text'}, system:'Fixture director.', conversation,
    tools:[{name:'stage_update', description:'Fixture submission.', parameters:{type:'object', properties:{}}}], onToolCall:async () => '{"ok":true}',
    messages:[{role:'user', content:[{type:'text', text:marker}]}]})
  const token = runtime.conversation()
  const first = await run('Window one marker', token)
  const second = await run('Window two marker', token)
  assert.equal(second.traceSessionId, first.traceSessionId)
  const continued = JSON.stringify(runtime.requests.at(-1).messages)
  assert.match(continued, /Window one marker/, 'window 2 continues after window 1')
  assert.match(continued, /Window two marker/)
  await token.close()
  assert.deepEqual(runtime.backgroundLoaded(first.traceSessionId), {agent:false, session:false}, 'closing releases the session')
  await assert.rejects(run('After close', token), /后台对话已结束/)
  const fresh = await run('Fresh round', runtime.conversation())
  assert.notEqual(fresh.traceSessionId, first.traceSessionId)
  assert.doesNotMatch(JSON.stringify(runtime.requests.at(-1).messages), /Window one marker/)
})

const flashBatch = (at,through) => ({sequence:1,through,done:true,beats:[{at,ops:[{op:'screen.play',effect:'flash'}]}]})

for(const style of ['gemini-zero','numbered-object','numbered-json']) test('fake model style: '+style,async()=>{
  const p=(await performanceFixture()).prepare()
  const record=await runAssetPackDirector({prepared:p,getCurrentBinding:()=>p.binding,runAgent:async request=>{
    assert.equal(Object.hasOwn(request,'temperature'),false,'whole-round director uses the model default')
    const units=directorPromptData(request).reply
    const zero=style==='gemini-zero'
    const args=flashBatch(units[0].at-(zero?1:0),units.at(-1).at-(zero?1:0))
    const result=JSON.parse(await request.onToolCall({name:'stage_update',arguments:style==='numbered-object'?args:JSON.stringify(args)}))
    assert.equal(result.ok,true)
  }})
  assert.deepEqual(record.effect.entries.map(e=>e.at),[1])
})

for(const zero of [false,true]) test('streaming numbered windows keep fixed prefix/schema and absolute at/through: '+zero,async()=>{
  const {input}=await performanceFixture(),requests=[]
  const pack=createStreamingPackDirector({input,identity:{bodyOperationId:'index-test'},current:()=>true,runAgent:async request=>{
    requests.push(request)
    const data=directorPromptData(request),first=data.reply[0].at,last=data.reply.at(-1).at
    assert.deepEqual(data.reply.map(u=>u.at),Array.from({length:data.reply.length},(_,i)=>data.first+i))
    const shift=zero && first===1 ? 1:0
    const result=JSON.parse(await request.onToolCall({name:'stage_update',arguments:flashBatch(first-shift,last-shift)}))
    assert.equal(result.ok,true);assert.equal(result.progress.complete,true)
  }})
  pack.kernel.update(input.units);await pack.kernel.drain()
  pack.kernel.commit(input.units);await pack.kernel.drain()
  const snapshot=pack.kernel.snapshot()
  assert.equal(snapshot.phase,'settled',JSON.stringify(snapshot.failure))
  assert.equal(requests.length,2)
  assert.deepEqual(requests.map(r=>Object.hasOwn(r,'temperature')),[false,false],'both streaming windows use the model default')
  assert.deepEqual(snapshot.entries.map(e=>e.at),requests.map(r=>directorPromptData(r).first))
  assert.equal(requests[0].system,requests[1].system)
  assert.deepEqual(requests[0].tools,requests[1].tools)
  assert.equal(snapshot.through,input.units.length)
})
