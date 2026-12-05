import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {createStageAdmission} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/admission.cjs')
test('admission disposal stops polling and resolves waiters even before React removes the stage', async () => {
  const effects = [], timers = new Map(), updates = []
  let count = 0
  const admission = createStageAdmission({
    React:{useState:value => [value,next => updates.push(next)],useRef:current => ({current}),
      useEffect:fn => effects.push(fn),useCallback:fn => fn},
    window:{},document:{querySelector:() => ({})},performance:{now:() => 0},
    setTimeout:fn => {timers.set(++count,fn);return count},clearTimeout:id => timers.delete(id),
  })
  const store = {getSnapshot:() => ({accepted:{presentationRevision:0},source:null,empty:false})}
  admission.useEntry(store,{current:null})
  const stop = effects[0]()
  const latePoll = [...timers.values()][0]
  let settled = false, ready = false
  const waits = [admission.shown.settled().then(() => {settled=true}),
    admission.shown.wait(store,() => true).then(() => {ready=true})]
  assert.equal(timers.size,1)
  admission.dispose();admission.dispose();stop()
  await Promise.all(waits)
  assert.equal(settled,true)
  assert.equal(ready,true)
  assert.equal(timers.size,0)
  const before = updates.length
  latePoll()
  assert.equal(updates.length,before)
})
// a fake root that answers a selector list when one of its selectors is drawn
const drawnRoot = drawn => ({querySelector:selector => selector.split(',').some(part => part.trim() === drawn) ? {} : null,
  querySelectorAll:() => [{complete:true,naturalWidth:0}]})
function enter(root) {
  const effects = [], updates = []
  const admission = createStageAdmission({
    React:{useState:value => [value,next => updates.push(next)],useRef:current => ({current}),
      useEffect:fn => effects.push(fn),useCallback:fn => fn},
    window:{},document:{fonts:{status:'loaded'},querySelector:() => ({})},performance:{now:() => 0},
    setTimeout:() => 1,clearTimeout:() => {},
  })
  admission.useEntry({getSnapshot:() => ({accepted:{presentationRevision:0},source:null,empty:true})},{current:root})
  effects[0]()
  admission.dispose()
  return updates.at(-1)?.phase
}
test('a whole-stage lease screen (no text box) is drawn once its HUD is', () => {
  assert.equal(enter(drawnRoot('.fork-gal-stage.is-lease-full > .fork-gal-lease-hud')),'ready')
  assert.notEqual(enter(drawnRoot('.fork-gal-lease-hud')),'ready')
})
test('a broken image in the box or stand-ins does not hold the entry', () => {
  const effects = [], updates = []
  const admission = createStageAdmission({
    React:{useState:value => [value,next => updates.push(next)],useRef:current => ({current}),
      useEffect:fn => effects.push(fn),useCallback:fn => fn},
    window:{},document:{fonts:{status:'loaded'},querySelector:() => ({})},performance:{now:() => 0},
    setTimeout:() => 1,clearTimeout:() => {},
  })
  const root = drawnRoot('.fork-gal-box')
  const store = {getSnapshot:() => ({accepted:{presentationRevision:0},source:null,empty:true})}
  admission.useEntry(store,{current:root})
  effects[0]()
  assert.equal(updates.at(-1)?.phase,'ready')
  admission.dispose()
})