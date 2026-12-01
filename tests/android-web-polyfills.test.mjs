import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'
for (const path of ['tavern-plugin/src/client/android-web-polyfills.js','android/dsh-tavern-entry/client.js']) {
 test(path+' supports DSH history findLast on WebView 95',async()=>{
  const context=vm.createContext({window:{__ModuleLoader__:{load(){}}},AbortSignal,AbortController})
  vm.runInContext('delete Array.prototype.findLast; delete Array.prototype.findLastIndex',context)
  vm.runInContext(await readFile(new URL('../'+path,import.meta.url),'utf8'),context)
  assert.equal(vm.runInContext('[{seq:1},{seq:3},{seq:2}].sort((a,b)=>a.seq-b.seq).findLast(x=>x.seq<3).seq',context),2)
  assert.equal(vm.runInContext('[1,2,1].findLastIndex(x=>x===1)',context),2)
  assert.equal(vm.runInContext('[,].findLastIndex(x=>x===undefined)',context),0)
  assert.equal(vm.runInContext('Array.prototype.findLast.call({0:7,length:1},function(x){return x===this.value},{value:7})',context),7)
  assert.equal(vm.runInContext('Object.getOwnPropertyDescriptor(Array.prototype,"findLast").enumerable',context),false)
 })
 test(path+' supports Map.groupBy and Object.groupBy on WebView < 117 without overriding native',async()=>{
  const context=vm.createContext({window:{__ModuleLoader__:{load(){}}},AbortSignal,AbortController})
  vm.runInContext('delete Map.groupBy; delete Object.groupBy',context)
  vm.runInContext(await readFile(new URL('../'+path,import.meta.url),'utf8'),context)
  assert.deepEqual(
   JSON.parse(vm.runInContext('JSON.stringify(Array.from(Map.groupBy([{modId:"a",id:1},{modId:"b",id:2},{modId:"a",id:3}],(x,i)=>x.modId+":"+Math.floor(i/2))))',context)),
   [['a:0',[{modId:'a',id:1}]],['b:0',[{modId:'b',id:2}]],['a:1',[{modId:'a',id:3}]]]
  )
  assert.deepEqual(
   JSON.parse(vm.runInContext('JSON.stringify(Object.groupBy([{k:"toString",v:1},{k:"a",v:2},{k:"a",v:3}],x=>x.k))',context)),
   {toString:[{k:'toString',v:1}],a:[{k:'a',v:2},{k:'a',v:3}]}
  )
  assert.equal(vm.runInContext('Object.getPrototypeOf(Object.groupBy([],x=>x))',context),null)
  assert.equal(vm.runInContext('Object.getOwnPropertyDescriptor(Map,"groupBy").enumerable',context),false)
  assert.equal(vm.runInContext('Object.getOwnPropertyDescriptor(Object,"groupBy").enumerable',context),false)

  // 原生实现已存在时不得覆盖
  const nativeCtx=vm.createContext({window:{__ModuleLoader__:{load(){}}},AbortSignal,AbortController})
  vm.runInContext('const sentinelMap=function(){}; const sentinelObj=function(){}; Map.groupBy=sentinelMap; Object.groupBy=sentinelObj; globalThis.__s={m:sentinelMap,o:sentinelObj}',nativeCtx)
  vm.runInContext(await readFile(new URL('../'+path,import.meta.url),'utf8'),nativeCtx)
  assert.equal(vm.runInContext('Map.groupBy===globalThis.__s.m && Object.groupBy===globalThis.__s.o',nativeCtx),true)
 })
}
