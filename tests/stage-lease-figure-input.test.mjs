// 人物联想 (lease-hud.cjs FigureInput): a lease HUD's name box suggests library figures as the player types.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {JSDOM} from 'jsdom'
const require = createRequire(import.meta.url)
const {createStageLeaseHud} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-hud.cjs')

// react-dom picks its input events from the document it loads into: the DOM goes up first.
const dom = new JSDOM('<!doctype html><div id="app"></div>', {url: 'https://example.test'}), {window} = dom
Object.assign(globalThis, {window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true})
const {default: React, act} = await import('react')
const ReactDOM = await import('react-dom')
const {createRoot} = await import('react-dom/client')
test.after(() => window.close())

const PackImage = props => React.createElement('img', {src: props.src, alt: ''})
const Boundary = props => props.children
const found = [{figure: {packId: 'p', figureId: 'madoka'}, name: '鹿目圆', alias: null, pack: '魔法少女小圆', face: {src: 'madoka.png', crop: null}},
  {figure: {packId: 'p', figureId: 'tomohisa'}, name: '鹿目知久', alias: null, pack: '魔法少女小圆', face: null}]

test('FigureInput suggests the library figures as the player types; arrows and Enter pick one, typing stays a plain name', async () => {
  const asked = [], changes = [], picks = []
  const hud = createStageLeaseHud({React, ReactDOM, Boundary, PackImage, searchFigures: async query => { asked.push(query); return found }})
  function Box() {
    const [value, setValue] = React.useState('')
    return React.createElement('div', {className: 'fork-gal-lease-hud'}, React.createElement(hud.FigureInput, {value, 'aria-label': '名字',
      onChange: text => { changes.push(text); setValue(text) }, onPick: item => { picks.push(item); setValue(item.name) }}))
  }
  const root = createRoot(document.getElementById('app'))
  await act(async () => root.render(React.createElement(Box)))
  const input = document.querySelector('input[role=combobox]')
  const type = text => act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new window.Event('input', {bubbles: true}))
    await new Promise(resolve => setTimeout(resolve, 200))
  })
  const key = name => act(async () => { input.dispatchEvent(new window.KeyboardEvent('keydown', {key: name, bubbles: true})) })
  try {
    await type('鹿目')
    assert.deepEqual(asked, ['鹿目'])
    const options = [...document.querySelectorAll('[role=option]')]
    assert.deepEqual(options.map(option => option.querySelector('b').textContent), ['鹿目圆', '鹿目知久'])
    assert.equal(options[0].querySelector('img').getAttribute('src'), 'madoka.png', 'a face from the library')
    assert.ok(options[1].querySelector('.is-placeholder'), 'no face: the name\'s silhouette')
    assert.ok(options[0].closest('.fork-gal-lease-hud'), 'the list is drawn in the HUD layer')
    assert.equal(input.getAttribute('aria-expanded'), 'true')
    await key('ArrowDown')
    assert.equal(document.querySelectorAll('[role=option]')[1].getAttribute('aria-selected'), 'true')
    await key('Enter')
    assert.deepEqual(picks, [{name: '鹿目知久', figure: {packId: 'p', figureId: 'tomohisa'}, face: null}])
    assert.equal(input.value, '鹿目知久')
    assert.equal(document.querySelector('[role=option]'), null, 'picking closes the list')
    await type('不在库里的人')
    assert.equal(changes.at(-1), '不在库里的人', 'a name the library lacks is typed as it is')
    await key('Escape')
    assert.equal(document.querySelector('[role=option]'), null)
  } finally { await act(async () => root.unmount()) }
})
