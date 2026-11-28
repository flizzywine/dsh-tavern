import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {createAmbience} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/ambience.cjs')
const {createSoundscapePlayer} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/soundscape.cjs')
test('ambience unload releases late pins and cannot restart its player', async () => {
  let finish, changed, selectorDisposed = 0, disposed = 0, released = 0, played = 0
  const state = {accepted:{ambience:{version:1,layers:[{identity:'rain',slot:'layer2',url:{resource:true}}]}},source:{turn:1},cursor:{}}
  const ambience = createAmbience({
    player:() => ({apply:() => played++,whenSettled:() => Promise.resolve(),stop(){},dispose:() => disposed++}),
    session:() => ({select:select => ({
      getSnapshot:() => select(state),subscribe:fn => {changed=fn},dispose:() => selectorDisposed++,
    })}),
    owner:() => ({acquire:() => new Promise(resolve => {finish=resolve})}),
    authority:source => source,
  })
  ambience.activate('s')
  assert.equal(played,1)
  ambience.dispose();ambience.dispose()
  finish({handle:{url:'blob:rain'},release:() => released++})
  await Promise.resolve()
  changed()
  ambience.activate('other')
  await ambience.present(state.accepted.ambience,true)
  ambience.performance({identity:'late'})
  assert.equal(played,1)
  assert.equal(disposed,1)
  assert.equal(released,1)
  assert.equal(selectorDisposed,1)
})

test('soundscape disposal continues across a failed mixer release and settles fades', async () => {
  const released = [], frames = new Set()
  let id = 0
  class Audio {
    constructor() {this.id=++id}
    addEventListener() {}
    removeEventListener() {}
    pause() {}
    removeAttribute() {}
    load() {}
    play() {return Promise.resolve()}
  }
  const player = createSoundscapePlayer({
    Audio,now:() => 0,
    requestFrame:fn => {frames.add(fn);return fn},cancelFrame:fn => frames.delete(fn),
    mixer:{bind(){},level:() => 0,release:node => {released.push(node.id);if(node.id===1)throw new Error('mixer failure')}},
  })
  player.apply({version:1,layers:['layer1','layer2'].map(slot => ({slot,identity:slot,url:'blob:'+slot,gain:1}))})
  const settled = player.whenSettled()
  assert.throws(() => player.dispose(),/cleanup failed/)
  await settled
  assert.deepEqual(released,[1,2])
  assert.equal(frames.size,0)
  assert.equal(player.snapshot().disposed,true)
  player.dispose()
  player.apply({version:1,layers:[{slot:'layer1',identity:'new',url:'blob:new',gain:1}]})
  assert.equal(id,2)
})

test('touch retries blocked ambience without waking an empty or already playing soundscape', async () => {
  let wakes = 0, plays = 0
  class Audio {
    addEventListener() {}
    removeEventListener() {}
    pause() {}
    removeAttribute() {}
    load() {}
    async play() { if (++plays === 1) throw new Error('autoplay blocked') }
  }
  const player = createSoundscapePlayer({
    Audio, mixer: { bind() {}, level: () => 0, wake: () => wakes++ },
    setTimeout: () => 1, clearTimeout() {},
  })
  player.resume()
  assert.equal(wakes, 0)
  player.apply({ version: 1, layers: [{ slot: 'layer1', identity: 'rain', url: 'blob:rain', gain: 1 }] }, { snap: true })
  await Promise.resolve()
  assert.equal(player.snapshot().slots.layer1.current.status, 'error')
  player.resume()
  await Promise.resolve()
  assert.equal(player.snapshot().slots.layer1.current.status, 'playing')
  assert.equal(plays, 2)
  player.resume()
  player.stop()
  player.resume()
  assert.equal(wakes, 1)
})
