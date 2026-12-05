import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const {createBgmPlayer} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/bgm.cjs')
test('disposed BGM ignores a late track list and cannot reactivate', async () => {
  let resolveList, reads = 0, selected = 0, stopped = 0, notifications = 0
  const player = createBgmPlayer({
    music:{get:() => ({}),stop:() => stopped++},
    session:() => {selected++;return null},
    read:() => {reads++;return new Promise(resolve => {resolveList=resolve})},
  })
  player.subscribe(() => notifications++)
  player.activate('s')
  assert.equal(player.get().loading,true)
  player.dispose();player.dispose()
  const before = notifications
  resolveList({tracks:[{ref:{packId:'p',assetId:'a'},name:'late'}]})
  await Promise.resolve();await Promise.resolve()
  player.activate('new')
  player.invalidate()
  player.follow(false)
  assert.equal(notifications,before)
  assert.equal(reads,1)
  assert.equal(selected,1)
  assert.equal(stopped,1)
  assert.deepEqual(player.acquirePerformance({}),{status:'stale'})
})
test('BGM disposal clears every owner despite selector, listener, audio and pin failures', async () => {
  const cleaned = []
  const state = {settings:{config:{stage:{enabled:true}}},cursor:{},source:{}}
  const player = createBgmPlayer({
    music:{get:() => ({}),play:() => new Promise(() => {}),stop:() => {cleaned.push('audio');throw Error('audio')}},
    session:() => ({select:select => ({getSnapshot:() => select(state),subscribe(){},dispose(){cleaned.push('selector');throw Error('selector')}})}),
    authority:() => 'auth',
    owner:() => ({retain:identity => ({handle:{url:identity},release(){cleaned.push(identity);if(identity === 'first') throw Error('pin')}})}),
    read:() => new Promise(() => {}),
  })
  player.activate('s')
  const acquire = identity => player.acquirePerformance({sessionId:'s',authority:'auth',instanceKey:identity,token:{instanceKey:identity},track:{identity,ref:{packId:'p',assetId:identity}}})
  acquire('first')
  const second = acquire('second')
  player.subscribePerformance(() => {cleaned.push('listener1');throw Error('listener')})
  player.subscribePerformance(() => cleaned.push('listener2'))
  assert.throws(() => player.dispose(),AggregateError)
  assert.deepEqual(cleaned,['selector','listener1','listener2','audio','first','second'])
  assert.equal(second.handle.update({}),false)
  assert.equal(second.handle.release({token:{instanceKey:'second'}}),false)
  assert.equal(player.get().sessionId,null)
  assert.equal(player.get().available,false)
  player.dispose();player.activate('s');player.kick()
  assert.equal(cleaned.length,6)
})

const {BGM_STORAGE} = createRequire(import.meta.url)('../tavern-plugin/packages/dsh-tavern-stage/src/client/bgm.cjs')

// A gameMode lease's scene music reaches the BGM player through the host's stageLeases.
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const cue = id => ({ ref: { packId: 'P', kind: 'music', assetId: id }, identity: 'P:music:' + id + ':h', name: id.toUpperCase(), url: 'blob:runner-' + id })
const descriptor = id => ({ resource: true, kind: 'media', ref: { packId: 'P', kind: 'music', assetId: id }, revision: 'r1', hash: 'h', identity: 'P:music:' + id + ':h' })
function storage(initial = {}) { const map = new Map(Object.entries(initial)); return { getItem: key => map.has(key) ? map.get(key) : null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key), map } }
function fakeStore(initial) {
  let state = initial; const selectors = new Set()
  return {
    getSnapshot: () => state,
    set(patch) { state = { ...state, ...patch }; for (const selector of [...selectors]) selector.update(state) },
    select(fn, equal) {
      let value = fn(state); const listeners = new Set()
      const selector = { getSnapshot: () => value, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        update(next) { const fresh = fn(next); if (equal(value, fresh)) return; value = fresh; listeners.forEach(listener => listener()) },
        dispose() { listeners.clear(); selectors.delete(selector) } }
      selectors.add(selector); return selector
    }
  }
}
function fakeMusic() {
  const calls = []; let identity = null, current = '', paused = true, finish = null
  return {
    calls,
    get: () => ({ identity, current, paused }),
    play(url, snap, id, options) { calls.push(['play', id, url, snap, options]); identity = id; current = url; paused = false; return new Promise(resolve => { finish = resolve }) },
    settle() { finish?.(); finish = null },
    pause() { calls.push(['pause']); paused = true },
    resume() { calls.push(['resume']); paused = false },
    stop() { if (current) calls.push(['stop']); identity = null; current = ''; paused = true; finish?.() }
  }
}
function fakeOwner() {
  const pins = []
  const pin = (identity, how) => { const value = { identity, how, released: false, handle: { url: 'blob:' + how + '-' + identity }, release() { value.released = true } }; pins.push(value); return value }
  return { pins, live: () => pins.filter(item => !item.released).map(item => item.identity), retain: identity => pin(identity, 'retain'), acquire: async item => pin(item.identity, 'acquire') }
}
const sessionState = (music, extra = {}) => ({ settings: { config: { stage: { enabled: true, music: true } } }, accepted: { music }, source: { sessionId: 's', authorityEpoch: 1 }, cursor: { mode: 'live', skipping: false }, ...extra })
// The host's in-memory stageLeases: {get(id), subscribe(id, fn)}; publish(id, scene) / release(id) as a gameMode view would.
function fakeLeases() {
  const leases = new Map(), listeners = new Map()
  const notify = id => [...(listeners.get(id) || [])].forEach(fn => fn())
  return {
    get: id => leases.get(id) || null,
    subscribe(id, fn) { if (!listeners.has(id)) listeners.set(id, new Set()); listeners.get(id).add(fn); return () => listeners.get(id).delete(fn) },
    publish(id, scene) { leases.set(id, { owner: 'game', scene }); notify(id) },
    release(id) { leases.delete(id); notify(id) },
    watchers: id => listeners.get(id)?.size || 0
  }
}
function harness({ saved = {}, tracks = ['a', 'b', 'c'], stores, music = fakeMusic(), leases = null } = {}) {
  const owner = fakeOwner(), local = storage(saved), reads = []
  const all = stores || { s: fakeStore(sessionState(cue('a'))) }
  let time = 0
  const bgm = createBgmPlayer({ music, leases, now: () => ++time, owner: () => owner, storage: local, authority: source => JSON.stringify([source.sessionId, source.authorityEpoch]),
    session: id => all[id] || null, clock: { setTimeout: fn => { fn(); return 1 }, clearTimeout() {} },
    read: async id => { reads.push(id); return { tracks: tracks.map(id => ({ ref: { packId: 'P', kind: 'music', assetId: id }, identity: 'P:music:' + id + ':h', name: id.toUpperCase(), pack: 'Pack', url: descriptor(id) })) } } })
  return { bgm, music, owner, local, reads, stores: all, store: all.s }
}
const plays = music => music.calls.filter(call => call[0] === 'play').map(call => call[1])
test('a game lease\'s scene music is 导演选曲 while it holds: phases switch tracks, a pick overrides, null silences, release returns to the director', async () => {
  const leases = fakeLeases(), { bgm, music } = harness({ leases })
  const ref = id => ({ packId: 'P', kind: 'music', assetId: id })
  bgm.activate('s'); await tick()
  assert.equal(plays(music).at(-1), 'P:music:a:h', 'no lease: the director\'s cue')
  leases.publish('s', { actors: [], lines: [], music: ref('b') }); await tick()
  assert.equal(plays(music).at(-1), 'P:music:b:h', 'the lease names b')
  assert.deepEqual({ ...bgm.get().current }, { key: 'P/b', name: 'B', source: 'lease' })
  assert.deepEqual({ ...bgm.get().cue }, { key: 'P/b', name: 'B' }, 'the panel marks the lease\'s track as 导演选曲')
  const count = plays(music).length
  leases.publish('s', { actors: [], lines: [{ id: '1', text: 'x' }], music: ref('b') }); await tick()
  assert.equal(plays(music).length, count, 'the same music across scene updates does not restart')
  leases.publish('s', { actors: [], lines: [], music: ref('c') }); await tick()
  assert.equal(plays(music).at(-1), 'P:music:c:h', 'the next phase switches')
  bgm.pick('P/a'); await tick()
  assert.equal(bgm.get().follow, false)
  leases.publish('s', { actors: [], lines: [], music: ref('b') }); await tick()
  assert.equal(plays(music).at(-1), 'P:music:a:h', 'a manual pick keeps playing over the next phase')
  bgm.follow(true); await tick()
  assert.equal(plays(music).at(-1), 'P:music:b:h', 'back on: the lease\'s current track')
  leases.publish('s', { actors: [], lines: [], music: null }); await tick()
  assert.equal(music.get().identity, null, 'null: this part is silent')
  assert.equal(bgm.get().current, null)
  leases.publish('s', { actors: [], lines: [], music: ref('zz') }); await tick()
  assert.equal(music.get().identity, null, 'music outside the card\'s bound packs does not play')
  leases.publish('s', { actors: [], lines: [] }); await tick()
  assert.equal(plays(music).at(-1), 'P:music:a:h', 'no music field: the director\'s cue again')
  leases.publish('s', { actors: [], lines: [], music: ref('c') }); await tick()
  leases.release('s'); await tick()
  assert.equal(plays(music).at(-1), 'P:music:a:h', 'released: back to the director\'s cue')
  bgm.activate(null)
  assert.equal(leases.watchers('s'), 0, 'leaving the session stops watching its lease')
})
