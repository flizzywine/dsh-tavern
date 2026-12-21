import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {createResourceScope} from '../tavern-plugin/lib/domain/resource-scope.js'

test('real Cordis injection and event effects end with the module scope',async()=>{
  const require=createRequire(pathToFileURL(process.env.DSH_BOOT_MODULE))
  const {Context}=await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)
  const root=new Context(),scope=createResourceScope(root)
  scope.ctx.provide('stageOwnedProbe',{value:1})
  assert.equal(root.get('stageOwnedProbe').value,1)
  let starts=0,stops=0
  scope.ctx.inject(['resourceProbe'],child=>{
    starts++;child.effect(()=>()=>{stops++})
  })
  const first=root.plugin({name:'probe',apply(ctx){ctx.provide('resourceProbe',{})}})
  await first.await();await new Promise(resolve=>setImmediate(resolve))
  assert.equal(starts,1)
  await scope.dispose();assert.equal(stops,1)
  assert.equal(root.get('stageOwnedProbe'),undefined)
  await first.dispose()
  const second=root.plugin({name:'probe2',apply(ctx){ctx.provide('resourceProbe',{})}})
  await second.await();await new Promise(resolve=>setImmediate(resolve))
  assert.equal(starts,1);assert.equal(stops,1)
  await root.fiber.dispose()
})

test('stage entry binds every runtime phase to its real fiber and isolates failure, disable and reload',async()=>{
  const require=createRequire(pathToFileURL(process.env.DSH_BOOT_MODULE))
  const {Context,Service}=await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)
  const stageEntry=await import('../tavern-plugin/packages/dsh-tavern-stage/lib/index.js')
  const {createOptionalStage}=await import('../tavern-plugin/lib/optional-stage.js')
  const root=new Context(),seen=[],owners=[],cleaned=[]
  let controller,fail=false,hostContext,load
  const {Loader}=await import(pathToFileURL(require.resolve('@deepseek-ai/cordis-plugin-loader')).href)
  const loader=Object.create(Loader.prototype)
  class Tavern extends Service {
    probe(){owners.push(this.ctx.fiber);return loader.locate(this.ctx.fiber)}
  }
  new Tavern(root,'tavern');root.provide('tools',{});root.provide('llm',{})
  const probe=(phase,ctx)=>{
    seen.push(phase)
    assert.equal(ctx.get('tavern').probe(),'profile:host')
    ctx.effect(()=>()=>cleaned.push(phase))
  }
  const host=root.plugin({name:'host',async apply(ctx){
    hostContext=ctx
    controller=await createOptionalStage({ctx},{enabled:false,warn(){}})
    await controller.start({ctx,cardsActive:()=>true})
    controller.services({ctx});controller.requests({}, {})
    ctx.provide('tavernStageControl',{
      async install(loader){
        load=async()=>{
          const implementation=await loader()
          return {createStageRuntime:core=>implementation.createStageRuntime(core,{
            assets({ctx}){probe('assets',ctx);return {figureRuntimes:{bind(){}},stageExtensions:{bind(){}}}},
            async start({ctx}){probe('start',ctx);if(fail)throw Error('stage only');return {requests(){seen.push('requests')}}},
            services({ctx}){probe('services',ctx);return {}}
          })}
        }
        await controller.enable(load)
      },uninstall:()=>controller.disable()
    })
  }})
  await host.await();host.ctx.fiber.entry={id:'profile:host'}
  const first=hostContext.plugin(stageEntry);await first.await()
  assert.equal(controller.status(),'ready')
  assert.deepEqual(seen,['assets','start','services','requests'])
  assert.deepEqual(owners,[first.ctx.fiber,first.ctx.fiber,first.ctx.fiber])
  assert.equal(first.parent.fiber,host.ctx.fiber)
  await controller.disable()
  assert.deepEqual(cleaned,['services','start','assets'])
  await controller.enable(load)
  assert.equal(controller.status(),'ready')
  assert.ok(owners.every(owner=>owner===first.ctx.fiber))
  await first.dispose()
  assert.equal(controller.status(),'disabled')
  assert.deepEqual(cleaned,['services','start','assets','services','start','assets'])
  fail=true
  const broken=hostContext.plugin(stageEntry);await broken.await()
  assert.equal(controller.status(),'failed')
  assert.deepEqual(cleaned.slice(-2),['start','assets'])
  assert.equal(host.state,2,'stage failure must not unload the host')
  await broken.dispose();fail=false
  const reloaded=hostContext.plugin(stageEntry);await reloaded.await()
  assert.equal(controller.status(),'ready')
  assert.deepEqual(owners.slice(-3),[reloaded.ctx.fiber,reloaded.ctx.fiber,reloaded.ctx.fiber])
  await root.fiber.dispose()
  assert.equal(controller.status(),'disabled')
})
