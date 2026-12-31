import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const moduleSource = await readFile(new URL('../tavern-plugin/src/client/modules/frame-sizing.js', import.meta.url), 'utf8')
const domainSource = (await readFile(new URL('../tavern-plugin/lib/domain/frame-sizing.js', import.meta.url), 'utf8')).replace(/export \{[^}]+\}/, '')
const sizing = vm.runInNewContext(domainSource + moduleSource + ';({parse:tavernFrameSizing,height:tavernFrameSizingHeight})')

test('card defaults and stable panel overrides survive card export and preview projection', async () => {
  const { createCardPreparation } = await import('../tavern-plugin/lib/domain/card-preparation.js')
  const { projectCardOpeningPreviews } = await import('../tavern-plugin/lib/domain/card-opening-previews.js')
  const cards = createCardPreparation({ id: () => 'sizing', now: () => 1 })
  const data = { name: 'layout', first_mes: '<div>app</div>', extensions: { dsh_tavern: { keep: true,
    frameSizing: { default: { mode: 'viewport' }, panels: { status: { mode: 'content', maxHeight: 500 } } } } } }
  const imported = cards.create({ kind: 'import', payload: { kind: 'text', text: JSON.stringify({ spec: 'chara_card_v3', data }) } })
  const exported = cards.present({ card: imported, as: 'sillytavern-v3' })
  assert.deepEqual(exported.data.extensions, data.extensions)
  const extensions = cards.present({ card: imported, as: 'card-extensions' })
  assert.equal(sizing.parse('', extensions.frameSizing).mode, 'viewport')
  assert.equal(sizing.parse('<meta name="dsh-tavern-frame" data-panel-id="status">', extensions.frameSizing).mode, 'content')
  assert.equal(sizing.parse('', extensions.frameSizing, 'status').source, 'panel')
  assert.equal(sizing.parse('<meta name="dsh-tavern-frame" content="fixed" data-height="300">', extensions.frameSizing, 'status').height, 300)
  const preview = await projectCardOpeningPreviews({ card: exported.data, extensions })
  assert.deepEqual(preview.openings[0].frameSizing, extensions.frameSizing)
})

test('滚动历史与侧栏不重测嵌入卡片，键盘变化每帧合并，重载仍同步', () => {
  const observe = vm.runInNewContext(moduleSource + ';observeTavernFrameSizing')
  let measurements = 0, queued
  const host = Object.assign(new EventTarget(), {
    document: { body: {} }, visualViewport: Object.assign(new EventTarget(), { height: 800 }),
    getComputedStyle: () => ({ overflowY: 'auto' }),
    requestAnimationFrame(fn) { queued = fn; return 1 },
    cancelAnimationFrame() { queued = null },
  })
  function tick() { const fn = queued; queued = null; fn?.() }
  const parent = { parentElement: host.document.body, clientHeight: 800, clientTop: 0,
    contains: () => true, getBoundingClientRect: () => ({ top: 0 }) }
  const frame = Object.assign(new EventTarget(), { isConnected: true, parentElement: parent,
    getClientRects: () => [1], getBoundingClientRect() { measurements++; return { width: 390 } }, clientHeight: 800 })
  const changes = []
  const obs = observe(host, frame, { mode: 'viewport', minHeight: 48, maxHeight: 990 }, layout => changes.push(layout.height))
  tick()
  measurements = 0
  for (let i = 0; i < 60; i++) {
    const event = new Event('scroll')
    Object.defineProperty(event, 'target', { value: i % 2 ? parent : { contains: () => false } })
    host.dispatchEvent(event)
    tick()
  }
  assert.equal(measurements, 0)
  for (const height of [720, 530, 460, 460, 800]) {
    host.visualViewport.height = height
    for (let i = 0; i < 4; i++) host.visualViewport.dispatchEvent(new Event('resize'))
    tick()
  }
  assert.equal(measurements, 5)
  assert.deepEqual(changes, [800, 720, 530, 460, 800])
  obs.schedule()
  tick()
  assert.equal(changes.length, 6)
  // An outer scroller can move the nearest viewport behind the screen edge.
  parent.getBoundingClientRect = () => ({ top: -100 })
  const scroll = new Event('scroll')
  Object.defineProperty(scroll, 'target', { value: { contains: node => node === frame } })
  host.dispatchEvent(scroll)
  tick()
  assert.equal(changes.at(-1), 700)
  frame.dispatchEvent(new Event('load'))
  tick()
  assert.equal(changes.length, 8)
  obs.stop()
})
