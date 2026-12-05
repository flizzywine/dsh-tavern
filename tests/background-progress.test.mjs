import test from 'node:test'
import assert from 'node:assert/strict'
import {BACKGROUND_IDLE_MS, createBackgroundProgress} from '../tavern-plugin/lib/domain/background-progress.js'
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const start={type:'start',attemptId:'a'}

test('default background idle bound is 300 seconds (5 minutes)', () => {
 assert.equal(BACKGROUND_IDLE_MS, 300000)
 const p = createBackgroundProgress()
 assert.equal(p.snapshot().idleTimeoutMs, 300000)
 p.dispose()
})

test('real reasoning extends liveness; empty chunks and stale attempts do not; timeout carries diagnostics',async()=>{
 const p=createBackgroundProgress({idleMs:45})
 p.frame(start)
 let caught
 const check=assert.rejects(p.wait(new Promise(()=>{})),err=>{caught=err;return err.code==='BACKGROUND_MODEL_IDLE_TIMEOUT'})
 for(let i=0;i<4;i++){await delay(20);p.frame({type:'chunk',attemptId:'a',chunk:{type:'reasoning-delta',text:'thinking'}});assert.equal(p.signal.aborted,false)}
 p.frame({type:'chunk',attemptId:'a',chunk:{type:'text-delta',text:''}})
 p.frame({type:'chunk',attemptId:'old',chunk:{type:'text-delta',text:'stale'}})
 await delay(60);await check;p.dispose()
 assert.equal(caught.diagnostics.attempts, 1)
 assert.equal(caught.diagnostics.validChunkCount, 4)
 assert.equal(caught.diagnostics.emptyChunkCount, 1)
 assert.equal(caught.diagnostics.reasoningChars, 32)
 assert.equal(caught.diagnostics.idleTimeoutMs, 45)
})
