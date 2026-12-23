import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {JSDOM} from 'jsdom'
import {splitStageThemes} from '../tavern-plugin/packages/dsh-tavern-stage/lib/theme-parts.js'

const require = createRequire(import.meta.url)
const {createStageThemeSheet, createStageOutlineFilters} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/theme-sheet.cjs')

const css = `/* head */
.a { color: red; }
.s[data-theme="crt"] .box { color: green; }
.s[data-theme="crt"], .s[data-theme="classic"] .box { color: blue; }
.s[data-theme="classic"] .box { content: "}{"; }
.s:not([data-fk-skin]) .box { color: black; }
.s[data-fk-skin-art] .box { color: white; }
.s:is([data-fk-skin-buttons], [data-fk-skin-decor]) .b { color: gray; }
.s:is([data-fk-skin-buttons], .plain) .b { color: gray; }
@media (max-width: 640px) { .s[data-fk-skin-art] .x { top: 0; } .s[data-fk-cs-nav] .y { top: 1px; } }
@keyframes k { from { opacity: 0; } to { opacity: 1; } }
.z { color: red; }
`

test('themes split by the marks every selector needs, in source order', () => {
  const theme = splitStageThemes(css, {defaultTheme:'classic'})
  // a selector without a mark (the classic alternative, :not(), an :is() with an unmarked branch) keeps its rule in the base
  assert.deepEqual(theme.parts.map(([family, text]) => [family, text.split('\n').length]),
    [['', 1], ['theme-crt', 1], ['', 3], ['skin', 2], ['', 1], ['skin', 1], ['', 2]])
  assert.deepEqual(theme.marks, {
    skin:'[data-fk-cs-nav],[data-fk-skin-art],[data-fk-skin-buttons],[data-fk-skin-decor]',
    'theme-crt':'[data-theme="crt"]'
  })
  assert.match(theme.parts[2][1], /"\}\{"/, 'strings keep their braces')
  assert.doesNotMatch(theme.parts.map(([, text]) => text).join('\n'), /head/, 'comments are dropped')
})

test('the real themes.css loses no rule and keeps its order', async () => {
  const source = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css', import.meta.url), 'utf8')
  const theme = splitStageThemes(source, {defaultTheme:'classic'})
  const squash = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '')
  assert.equal(squash(theme.parts.map(([, text]) => text).join('\n')), squash(source))
  assert.ok(theme.marks['theme-crt'] && theme.marks['theme-aero'] && theme.marks.skin)
  const base = theme.parts.filter(([family]) => !family).reduce((sum, [, text]) => sum + text.length, 0)
  assert.ok(base < source.length / 2, 'a classic stage without a pack skin applies under half of the file')
})

test('a family applies the first time one of its marks is in the document, before the next frame', async () => {
  const dom = new JSDOM('<!doctype html><html><head><style></style></head><body><div class="s" data-theme="classic"></div></body></html>')
  const {document, MutationObserver} = dom.window
  const style = document.querySelector('style')
  const stop = createStageThemeSheet({style, theme:splitStageThemes(css, {defaultTheme:'classic'}), document, MutationObserver})
  assert.doesNotMatch(style.textContent, /green|white/)
  const stage = document.querySelector('.s')
  stage.setAttribute('data-theme', 'crt')
  await Promise.resolve()
  assert.match(style.textContent, /green/)
  assert.doesNotMatch(style.textContent, /white/)
  const pop = document.createElement('div')
  pop.innerHTML = '<span data-fk-skin-art="1"></span>'
  document.body.append(pop)
  await Promise.resolve()
  const text = style.textContent
  assert.ok(text.indexOf('green') < text.indexOf('"}{"') && text.indexOf('"}{"') < text.indexOf('white') && text.indexOf('white') < text.indexOf('.z'), 'source order')
  stage.setAttribute('data-theme', 'classic')
  await Promise.resolve()
  assert.match(style.textContent, /green/, 'families are never removed')
  stop()
})

test('external theme families stay out of the base payload and load once on first matching mark', async () => {
  const dom = new JSDOM('<!doctype html><html><head><style></style></head><body><div class="s" data-theme="classic"></div></body></html>')
  const {document, MutationObserver} = dom.window
  const style = document.querySelector('style')
  const split = splitStageThemes(css, {defaultTheme:'classic'})
  const baseOnly = {marks: split.marks, parts: split.parts.map(([family, text]) => [family, family ? null : text])}
  const externalParts = Object.fromEntries(split.parts.map(([family, text], idx) => family ? [idx, text] : null).filter(Boolean))
  let loads = 0
  const stop = createStageThemeSheet({style, theme: baseOnly, document, MutationObserver, loadFamilies: async () => { loads++; return {STAGE_THEME_PARTS: externalParts} }})
  assert.equal(loads, 0)
  assert.doesNotMatch(style.textContent, /green|white/)
  document.querySelector('.s').setAttribute('data-theme', 'crt')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(loads, 1)
  assert.match(style.textContent, /green/)
  assert.doesNotMatch(style.textContent, /white/)
  stop()
})

test('theme discovery skips selectors for stream updates and retains late class-based entry points', async () => {
  const dom = new JSDOM('<html data-theme="crt"><head><style></style></head><body><main></main></body></html>')
  const {document, Element, MutationObserver} = dom.window
  const stream = document.querySelector('main'), style = document.querySelector('style')
  const theme = splitStageThemes(css + `
    [data-theme="aero"] .a { color: orange; }
    .fork-gal-config { color: teal; }
    .fork-cg { color: purple; }
  `, {defaultTheme:'classic'})
  const changes = []
  class TrackingObserver extends MutationObserver {
    observe(target, options) {
      changes.push(options.attributeFilter)
      super.observe(target, options)
    }
  }
  const stop = createStageThemeSheet({style, theme, document, MutationObserver:TrackingObserver})
  assert.match(style.textContent, /green/)
  assert.doesNotMatch(style.textContent, /orange|teal|purple/)
  assert.ok(changes.at(-1).includes('class'))
  for (const method of ['matches', 'querySelector', 'querySelectorAll']) {
    Element.prototype[method] = () => assert.fail(`Unexpected ${method} during a DOM update`)
  }
  for (let i = 0; i < 20; i++) {
    const line = document.createElement('p')
    line.className = 'stream-line'
    line.innerHTML = '<span>text</span>'
    stream.append(line)
    stream.classList.toggle('streaming')
    await Promise.resolve()
  }
  assert.doesNotMatch(style.textContent, /orange|teal|purple/)
  stream.classList.add('fork-gal-config')
  const portal = document.createElement('aside')
  portal.innerHTML = '<div><div class="fork-cg"></div></div>'
  document.body.append(portal)
  await Promise.resolve()
  assert.match(style.textContent, /teal/)
  assert.match(style.textContent, /purple/)
  assert.ok(!changes.at(-1).includes('class'))
  portal.firstElementChild.setAttribute('data-fk-skin-art', 'custom')
  document.documentElement.setAttribute('data-theme', 'aero')
  await Promise.resolve()
  assert.match(style.textContent, /orange/)
  assert.match(style.textContent, /white/)
  stop()
  dom.window.close()
})

test('an outlined node gets one shared dilate filter per size and paint, re-read on resize and skin change', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div class="s" data-fk-skin="a"></div></body></html>')
  const {document, MutationObserver} = dom.window
  const watched = new Set()
  let report = null
  class ResizeObserver { constructor(callback) { report = targets => callback(targets.map(target => ({target}))) } observe(node) { watched.add(node) } unobserve(node) { watched.delete(node) } disconnect() { watched.clear() } }
  const values = {'--fk-outline-ink-w': '2.79px', '--fk-outline-ink': 'rgb(18, 18, 18)', '--fk-outline-paper-w': '1.86px', '--fk-outline-paper': 'rgb(255, 255, 255)', '--fk-outline-drop': '4.34px'}
  const getComputedStyle = node => ({getPropertyValue: name => node.classList.contains('plain') ? '' : values[name] ?? ''})
  const stop = createStageOutlineFilters({document, MutationObserver, ResizeObserver, getComputedStyle})
  const stage = document.querySelector('.s')
  stage.innerHTML = '<bdi data-fk-outline></bdi><bdi data-fk-outline></bdi><bdi class="plain" data-fk-outline></bdi>'
  await Promise.resolve()
  const [one, two, plain] = stage.children
  assert.equal(watched.size, 3)
  report([one, two, plain])
  assert.equal(one.style.getPropertyValue('--fk-outline'), 'url(#fk-outline-0)')
  assert.equal(two.style.getPropertyValue('--fk-outline'), 'url(#fk-outline-0)', 'same size and paint share one filter')
  assert.equal(plain.style.getPropertyValue('--fk-outline'), '', 'no ink width, no filter')
  const filter = document.getElementById('fk-outline-0')
  assert.deepEqual([...filter.querySelectorAll('feMorphology')].map(node => node.getAttribute('radius')), ['2.79', '4.65'])
  assert.equal(filter.querySelector('feOffset').getAttribute('dx'), '4.34')
  assert.deepEqual([...filter.querySelectorAll('feFlood')].map(node => node.getAttribute('flood-color')), ['rgb(18, 18, 18)', 'rgb(255, 255, 255)'])
  values['--fk-outline-ink-w'] = '5.85px'
  report([one])
  assert.equal(one.style.getPropertyValue('--fk-outline'), 'url(#fk-outline-1)', 'a new size, a new filter')
  values['--fk-outline-paper'] = 'rgb(255, 0, 0)'
  stage.setAttribute('data-fk-skin', 'b')
  await Promise.resolve()
  assert.equal(two.style.getPropertyValue('--fk-outline'), 'url(#fk-outline-2)', 'a skin change re-reads every outlined node')
  two.remove()
  await Promise.resolve()
  assert.ok(!watched.has(two), 'a removed node is no longer observed')
  stop()
  assert.equal(document.querySelector('svg'), null)
})
