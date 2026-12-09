import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {JSDOM} from 'jsdom'
const require=createRequire(import.meta.url)
const {createStageSkinResources}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/skin-resources.cjs')
const {createStageRuntimeStoreModule}=require('../tavern-plugin/packages/dsh-tavern-stage/lib/client/runtime-store.cjs')
const runtimeKernel=require('../tavern-plugin/src/client/stage-runtime.cjs')
test('a packaged skin waits on the real runtime store and reads its bundle once the stage authority arrives',async()=>{
 const dom=new JSDOM('<div id="root"></div>'),before=[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const store=createStageRuntimeStoreModule(runtimeKernel).createStageRuntimeStore(),requests=[];let value
 const module=createStageSkinResources({React,getSession:()=>store,getResourceOwner:()=>({acquire(descriptor,authority){requests.push(authority);return new Promise(()=>{})}}),setTimeout,clearTimeout})
 function View(){value=module.useConfig('session-1',{document:{id:'skin'},resource:{kind:'bundle',identity:'skin',revision:1}},'default');return null}
 const root=createRoot(dom.window.document.getElementById('root'))
 try{
  await act(async()=>root.render(React.createElement(View)))
  assert.equal(value.loading,true);assert.equal(requests.length,0)
  await act(async()=>store.dispatch({type:'SEND_ACK',source:{sessionId:'session-1',authorityEpoch:1,branchId:'b',turn:1,sourceKey:'n',generation:1}}))
  assert.equal(requests.length,1)
 }finally{await act(async()=>root.unmount());module.dispose();store.dispose();dom.window.close();[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]=before}
})
// bug:stage-blank-opening-timeout-1209: a new chat with no round (「跳过设定，直接开始」 on a card whose opening is blank) never gets a
// source, so a packaged card skin waited for one forever and its entry veil timed out after 30 s. The empty session carries
// its own authority; the first round of that session keeps the same one (no second read of the bundle).
test('a packaged skin on a new chat with no round reads its bundle under the empty session authority',async()=>{
 const dom=new JSDOM('<div id="root"></div>'),before=[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const store=createStageRuntimeStoreModule(runtimeKernel).createStageRuntimeStore(),requests=[];let value
 const module=createStageSkinResources({React,getSession:()=>store,getResourceOwner:()=>({acquire(descriptor,authority){requests.push(authority);return Promise.resolve({handle:{url:'blob:skin',identity:'skin'},release(){}})}}),setTimeout,clearTimeout})
 function View(){value=module.useConfig('session-1',{document:{id:'skin'},resource:{kind:'bundle',identity:'skin',revision:1}},'default');return null}
 const root=createRoot(dom.window.document.getElementById('root'))
 try{
  await act(async()=>root.render(React.createElement(View)))
  assert.equal(value.loading,true);assert.equal(requests.length,0)
  await act(async()=>store.dispatch({type:'SESSION_EMPTY',sessionId:'session-1',authorityEpoch:1}))
  assert.deepEqual(requests,[JSON.stringify(['session-1',1])])
  assert.equal(value.loading,undefined);assert.equal(value.skin.url,'blob:skin')
  await act(async()=>store.dispatch({type:'SEND_ACK',source:{sessionId:'session-1',authorityEpoch:1,branchId:'b',turn:1,sourceKey:'n',generation:1}}))
  assert.equal(store.getSnapshot().empty,null);assert.equal(requests.length,1);assert.equal(value.skin.url,'blob:skin')
 }finally{await act(async()=>root.unmount());module.dispose();store.dispose();dom.window.close();[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]=before}
})
test('skin bundle ownership survives StrictMode and releases current, held and late pins on unload',async()=>{
 const dom=new JSDOM('<div id="root"></div>'),before=[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
 const subscriptions=new Set(),requests=[],releases=[],timers=new Map();let value
 const session={subscribe(fn){subscriptions.add(fn);return ()=>subscriptions.delete(fn)},getSnapshot:()=>({source:{sessionId:'s',authorityEpoch:1}})}
 const module=createStageSkinResources({React,getSession:()=>session,getResourceOwner:()=>({acquire(descriptor){return new Promise(resolve=>requests.push({descriptor,resolve}))}}),setTimeout(fn){timers.set(fn,fn);return fn},clearTimeout:id=>timers.delete(id)})
 function View({revision}){value=module.useConfig('s',{document:{id:'skin'},resource:{kind:'bundle',identity:'skin',revision}},'default');return null}
 const root=createRoot(dom.window.document.getElementById('root'))
 const render=revision=>act(async()=>root.render(React.createElement(React.StrictMode,null,React.createElement(View,{revision}))))
 const settle=async(index)=>act(async()=>requests[index].resolve({handle:{url:'bundle-'+index,identity:'skin'},release(){releases.push(index)}}))
 try{
  await render(1);assert.equal(requests.length,2);assert.equal(value.loading,true)
  await settle(0);assert.deepEqual(releases,[0]);assert.equal(value.loading,true)
  await settle(1);assert.equal(value.skin.url,'bundle-1')
  await render(2);assert.equal(value.pending,true);await settle(2)
  await render(3);assert.equal(value.skin.url,'bundle-2');assert.equal(subscriptions.size,1)
  module.dispose();assert.equal(subscriptions.size,0);assert.deepEqual(releases,[0,1,2])
  await settle(3);assert.deepEqual(releases,[0,1,2,3]);assert.equal(timers.size,0)
  module.prefetch('s',{kind:'bundle'});assert.equal(requests.length,4)
 }finally{await act(async()=>root.unmount());module.dispose();dom.window.close();[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]=before}
 assert.deepEqual(releases,[0,1,2,3])
})
