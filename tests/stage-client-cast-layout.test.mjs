import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url)
const {createStageCastLayout}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/cast-layout.cjs')
const {createStageCast}=require('../tavern-plugin/packages/dsh-tavern-stage/src/client/cast.cjs')

test('a speaker-only cut removes even an already fading figure before the next one enters',()=>{
 const owner=createStageCast(),released=[]
 const cast=owner.create({build:figure=>({key:figure.key,figure}),release:entry=>released.push(entry.key)})
 cast.update([{key:'speaker-a',visible:true}],0)
 cast.update([],10)
 assert.equal(cast.entries.get('speaker-a').leaving,true)
 cast.update([{key:'speaker-b',visible:true}],20,true)
 assert.deepEqual([...cast.entries].map(([key])=>key),['speaker-b'])
 assert.deepEqual(released,['speaker-a'])
 owner.dispose()
})
function setup(){
 let calls=0,fail=false
 const owner=createStageCastLayout({mix:(a,b,elapsed)=>Math.min(1,Math.max(0,elapsed/700)),calculate({boxTop,framing}){calls++;if(fail)throw Error('layout failed');return {fit:boxTop/100,drop:0,top:boxTop,ruler:framing?.ruler,spread:1,head:20,count:1,x:{a:.5},visible:['a']}}})
 const view=owner.create(),input={plan:{cast:['a'],priority:['a']},figures:[],W:800,H:600,now:0,top:100,ruler:{to:180},loaded:0,crops:{}}
 return {owner,view,input,get calls(){return calls},fail(value){fail=value}}
}
test('skin ruler changes land immediately and projection parks unavailable figures without mutating inputs',()=>{
 const e=setup();e.view.update(e.input)
 e.view.update({...e.input,top:50,plan:{...e.input.plan,framing:{ruler:200}},now:1});assert.equal(e.view.fit(1).fit,.5)
 const source=[{key:'a',alias:'a',kind:'static',x:.2},{key:'b',alias:'b',kind:'spine',speaking:true,audio:'voice',act:{}}]
 const projected=e.view.project(source);assert.equal(projected[0].x,.5);assert.equal(projected[1].parked,true);assert.equal(projected[1].audio,null);assert.equal(source[1].speaking,true)
 assert.equal(e.view.project(source),projected)
 e.view.update({...e.input,plan:null});assert.equal(e.view.project(source)[1].speaking,true);assert.deepEqual(e.view.target,{fit:1,drop:0})
 e.owner.dispose()
})
