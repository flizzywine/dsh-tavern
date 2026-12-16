// 人物联想 (lease-hud.cjs FigureInput): a lease HUD's name box suggests library figures as the player types.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {JSDOM} from 'jsdom'
const require = createRequire(import.meta.url)
const {createStageLeaseHud} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-hud.cjs')

// react-dom picks its input events from the document it loads into: the DOM goes up first.
const dom = new JSDOM('<!doctype html><div id="app"></div>', {url: 'https://example.test'}), {window} = dom
Object.defineProperty(globalThis, 'localStorage', {value: window.localStorage, configurable: true})
Object.assign(globalThis, {window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true})
const {default: React, act} = await import('react')
const ReactDOM = await import('react-dom')
const {createRoot} = await import('react-dom/client')
test.after(() => window.close())
// the host's one popup stack, as gal-stage.js hands it to the stage (leaseHud.useOverlay)
const host = {React, ReactDOM, document: window.document, window, setTimeout, clearTimeout}
vm.runInNewContext(readFileSync(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8') + ';this.useOverlay=useOverlay', host)
const useOverlay = host.useOverlay

const PackImage = props => React.createElement('img', {src: props.src, alt: ''})
const Boundary = props => props.children
const found = [{figure: {packId: 'p', figureId: 'mika'}, name: '三木', alias: null, pack: '示例包', face: {src: 'mika.png', crop: null}},
  {figure: {packId: 'p', figureId: 'tomohisa'}, name: '山野知久', alias: null, pack: '示例包', face: null}]

// A name box in a HUD layer, the text kept by the card as FigureInput reports it.
async function mount(searchFigures, props = {}) {
  const changes = [], picks = []
  const hud = createStageLeaseHud({React, ReactDOM, Boundary, PackImage, searchFigures, useOverlay})
  const closed = []
  // the box sits in a card's popover (a seat editor) the card put in the popup stack with useLayer, beside a seat button
  function Box() {
    const [value, setValue] = React.useState(''), [open, setOpen] = React.useState(true), pop = React.useRef(null)
    hud.useLayer(open, () => [pop.current], (reason, target) => { closed.push(reason + (target ? ':' + (target.className || target.tagName) : '')); setOpen(false) })
    return React.createElement('div', {className: 'fork-gal-lease-hud'},
      React.createElement('button', {type: 'button', className: 'seat'}, '座位'),
      open ? React.createElement('div', {ref: pop, className: 'pop'}, React.createElement(hud.FigureInput, {value, 'aria-label': '名字', ...props,
        onChange: text => { changes.push(text); setValue(text) }, onPick: item => { picks.push(item); setValue(item.name) }})) : null)
  }
  const root = createRoot(document.getElementById('app'))
  // the popover takes focus in the task after it opens (useLayer): its name box, here
  await act(async () => { root.render(React.createElement(Box)); await new Promise(resolve => setTimeout(resolve, 5)) })
  const input = document.querySelector('input[role=combobox]')
  const type = text => act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new window.Event('input', {bubbles: true}))
    await new Promise(resolve => setTimeout(resolve, 200))
  })
  const key = name => act(async () => { input.dispatchEvent(new window.KeyboardEvent('keydown', {key: name, bubbles: true})) })
  const options = () => [...document.querySelectorAll('[role=option]')]
  return {input, type, key, options, changes, picks, closed, unmount: () => act(async () => root.unmount())}
}

test('FigureInput suggests the library figures as the player types; arrows and Enter pick one, typing stays a plain name', async () => {
  const asked = []
  localStorage.clear()
  const box = await mount(async query => { asked.push(query); return found })
  const {input, type, key, options, changes, picks} = box
  try {
    await type('山野')
    assert.deepEqual(asked, ['山野'])
    assert.deepEqual(options().map(option => option.querySelector('b').textContent), ['三木', '山野知久'])
    assert.equal(options()[0].querySelector('img').getAttribute('src'), 'mika.png', 'a face from the library')
    assert.ok(options()[1].querySelector('.is-placeholder'), 'no face: the name\'s silhouette')
    assert.ok(options()[0].closest('.fork-gal-lease-hud'), 'the list is drawn in the HUD layer')
    assert.equal(input.getAttribute('aria-expanded'), 'true')
    assert.ok(options().every(option => option.getAttribute('aria-selected') === 'false'), 'nothing is chosen until the player moves to it')
    await key('ArrowDown')
    await key('ArrowDown')
    assert.equal(options()[1].getAttribute('aria-selected'), 'true')
    assert.equal(input.getAttribute('aria-activedescendant'), options()[1].id)
    await key('Enter')
    assert.deepEqual(picks, [{name: '山野知久', figure: {packId: 'p', figureId: 'tomohisa'}, face: null, pack:'示例包'}])
    assert.equal(input.value, '山野知久')
    assert.equal(document.querySelector('[role=option]'), null, 'picking closes the list')
    await type('不在库里的人')
    assert.equal(changes.at(-1), '不在库里的人', 'a name the library lacks is typed as it is')
    await key('Escape')
    assert.equal(document.querySelector('[role=option]'), null)
  } finally { await box.unmount() }
})

test('FigureInput never picks while the player types, even a whole name or alias only one figure has; Enter with nothing chosen keeps the text', async () => {
  localStorage.clear()
  const saki = {figure: {packId: 'p', figureId: 'saki'}, name: '骊驹早鬼', alias: 'Saki', pack: '示例包', face: null}
  const sakiko = {figure: {packId: 'p', figureId: 'sakiko'}, name: '丰川祥子', alias: 'Sakiko', pack: '示例包', face: null}
  const box = await mount(async query => query.length > 4 ? [sakiko] : [saki, sakiko])
  const {input, type, key, options, changes, picks} = box
  try {
    await type('sak')
    await type('saki')
    assert.deepEqual(picks, [], 'a whole alias typed is not a choice')
    assert.equal(input.value, 'saki')
    assert.deepEqual(options().map(option => option.querySelector('b').firstChild.textContent), ['骊驹早鬼', '丰川祥子'])
    await type('sakik')
    assert.deepEqual(picks, [], 'a single match left is not a choice either')
    assert.equal(input.value, 'sakik')
    await key('Enter')
    assert.deepEqual(picks, [], 'Enter with no item chosen keeps the typed name')
    assert.equal(input.value, 'sakik')
    assert.equal(document.querySelector('[role=option]'), null, 'and closes the list')
    assert.deepEqual(changes, ['sak', 'saki', 'sakik'])
    await type('saki')
    options()[1].click()
    await act(async () => {})
    assert.deepEqual(picks.map(item => item.figure.figureId), ['sakiko'], 'a click picks')
    assert.equal(input.value, '丰川祥子')
  } finally { await box.unmount() }
})

test('FigureInput asks for the card\'s preferred figures first, then the ones this player picked lately', async () => {
  localStorage.clear()
  const asked = []
  const seated = {packId: 'p', figureId: 'seated'}
  const box = await mount(async (query, prefer) => { asked.push(prefer); return found }, {prefer: [seated]})
  const {type, key} = box
  try {
    await type('山野')
    assert.deepEqual(asked.at(-1), [seated])
    await key('ArrowDown')
    await key('Enter')
    await type('三')
    assert.deepEqual(asked.at(-1), [seated, {packId: 'p', figureId: 'mika'}], 'a pick is remembered for the next search')
  } finally { await box.unmount() }
})

test('the suggestion list is a layer over the card popover it sits in: Esc and a press outside close the list first, then the popover, and that press turns no page', async () => {
  localStorage.clear()
  const box = await mount(async () => found)
  const {input, type, options, closed} = box
  const turned = []
  const turn = event => turned.push(event.target.className || event.target.tagName)
  window.addEventListener('click', turn)
  const press = target => act(async () => {
    target.dispatchEvent(new window.MouseEvent('pointerdown', {bubbles: true}))
    target.dispatchEvent(new window.MouseEvent('pointerup', {bubbles: true}))
    target.dispatchEvent(new window.MouseEvent('click', {bubbles: true}))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  // a key the field does not take, as the stage's own keys arrive (the host listens on the document)
  const escape = () => act(async () => { document.body.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true})) })
  try {
    await type('山野')
    assert.equal(options().length, 2)
    await escape()
    assert.equal(document.querySelector('[role=option]'), null, 'Esc closes the list')
    assert.deepEqual(closed, [], 'and only the list')
    await type('鹿')
    assert.equal(options().length, 2, 'typing opens it again')
    await press(document.body)
    assert.equal(document.querySelector('[role=option]'), null, 'a press outside closes the list')
    assert.deepEqual(closed, [], 'the popover stays')
    assert.deepEqual(turned, [], 'the press that closed a layer turns no page')
    await press(document.body)
    assert.deepEqual(closed, ['outside:BODY'], 'the next press closes the popover, naming what was pressed')
    assert.deepEqual(turned, [])
    assert.equal(input.isConnected, false)
    await press(document.body)
    assert.deepEqual(turned, ['BODY'], 'with nothing open a press turns the page again')
  } finally { window.removeEventListener('click', turn); await box.unmount() }
})

test('a press on a control closes the popover and still acts', async () => {
  localStorage.clear()
  const box = await mount(async () => found)
  const clicked = []
  const seat = document.querySelector('.seat')
  seat.addEventListener('click', () => clicked.push('seat'))
  try {
    await act(async () => {
      seat.dispatchEvent(new window.MouseEvent('pointerdown', {bubbles: true}))
      seat.dispatchEvent(new window.MouseEvent('pointerup', {bubbles: true}))
      seat.dispatchEvent(new window.MouseEvent('click', {bubbles: true}))
    })
    assert.deepEqual(box.closed, ['outside:seat'])
    assert.deepEqual(clicked, ['seat'])
  } finally { await box.unmount() }
})