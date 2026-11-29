import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

test('导演工作台复用罗盘与阻尼设置，并把盲盒路线带入 Guide 对话', async t => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const saved = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  t.after(() => {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    dom.window.close()
  })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { createElement: h, act } = React
  let definition, panel, composerSlot, composerTool
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { definition = value } } }, document, setTimeout, clearTimeout })
  const module = definition.factory(() => React)
  const calls = []
  let compass = {
    blindBox: true, pinned: {},
    shortTerm: [{ id: 's1', title: '城门风声', diegeticOmen: '钟楼忽然响起', summary: '不应出现在草稿里的转折' }],
    longTerm: [{ id: 'l1', title: '远处的灯', vision: '不应出现在导览里的谜底' }]
  }
  let config = { enabled: false, judgeMode: 'roleplay', mode: 'balanced' }
  const director = 'dsh-tavern-story-director'
  const guide = { direction: '让钟楼的异动引起两人的留意。' }
  const ready = { enabled: false, turns: [] }
  const ui = {
    registerPanel(value) { panel = value },
    registerComposerSlot(value) { composerSlot = value },
    registerComposerTool(value) { composerTool = value },
    watchState() { return () => {} },
    watchTurnState(_gameId, listener) { listener(); return () => {} },
    async openPanel(...args) { calls.push(['openPanel', ...args]); return true },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === director + '/state') return ready
      if (name === director + '/models') return { catalog: [] }
      if (name === director + '/send') return { enabled: true, turns: [], plan: guide, guide, traceSessionId: 'director-trace' }
      if (name === 'plot-compass:state') return { ok: true, enabled: true, plotCompass: compass }
      if (name === 'plot-compass:pin') {
        compass = { ...compass, pinned: { [args.horizon]: args.routeId } }
        return { ok: true }
      }
      if (name === 'plot-compass:generate') return { ok: true }
      if (name === 'narrative-damper:read') return { config }
      if (name === 'narrative-damper:update') {
        config = { ...config, ...args.values }
        return { config }
      }
      assert.fail('意外的宿主调用 ' + name)
    }
  }
  const sidebar = {
    renderSideChat: ({ value, onSend, tools, feedback }) => h('div', null,
      h('output', null, value), h('button', { onClick: onSend }, '发送'), tools, feedback)
  }
  module.apply({ tavernUi: ui, betterSidebar: sidebar, effect: create => t.after(create()),
    get: name => name === 'uiWorkspace' ? { openSession(target) { calls.push(['openSession', { ...target }]) } } : undefined })
  const host = document.getElementById('root')
  const root = createRoot(host)
  try {
    async function renderWorkspace(gameId) {
      await act(async () => {
        root.render(h(React.Fragment, null, composerSlot.render({ sessionId: 'game' }),
          composerTool.render({ sessionId: 'game' }), gameId && h(panel.render, { gameId, visible: true })))
      })
    }
    async function click(label) {
      const button = [...host.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent) === label)
      assert.ok(button && !button.disabled, label)
      await act(async () => { button.click() })
    }
    assert.deepEqual([...composerSlot.modes], ['play'])
    await renderWorkspace(null)
    await click('打开剧情导演')
    assert.deepEqual(calls.at(-1), ['openPanel', 'director', 'game'])
    await click('剧情路线')
    assert.deepEqual(calls.at(-1), ['openPanel', 'director', 'game'])
    await renderWorkspace('another-game')
    assert.match(host.querySelector('nav [aria-pressed="true"]').textContent, /导演对话/)
    await renderWorkspace('game')
    assert.match(host.textContent, /钟楼忽然响起/)
    assert.doesNotMatch(host.textContent, /不应出现/)
    await click('脑暴灵感')
    assert.match(host.querySelector('nav [aria-pressed="true"]').textContent, /导演对话/)
    await click('剧情路线')
    assert.match(host.querySelector('nav [aria-pressed="true"]').textContent, /剧情计划/)
    await click('点亮')
    assert.match(host.textContent, /已点亮/)
    await click('完整路线工作台')
    assert.deepEqual(calls.at(-1), ['openPanel', 'tavern-plugin:dsh-tavern-plot-compass:plot-compass', 'game'])
    await click('长期')
    assert.doesNotMatch(host.textContent, /谜底/)
    await click('拆解中期')
    assert.equal(calls.find(([name]) => name === 'plot-compass:generate')[1].scope, 'midTerm')
    await click('今期')
    await click('带入导演对话')
    assert.match(host.querySelector('output').textContent, /城门风声.*钟楼忽然响起/)
    assert.doesNotMatch(host.querySelector('output').textContent, /不应出现/)
    await click('发送')
    await click('当前 Guide')
    assert.match(host.textContent, /让钟楼的异动引起两人的留意/)
    await click('查看子代理轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    await click('裁定设置')
    await click('开启正文裁定')
    assert.equal(config.enabled, true)
    await click('完整阻尼设置')
    assert.deepEqual(calls.at(-1), ['openPanel', 'tavern-plugin:dsh-tavern-narrative-damper:narrative-damper', 'game'])
  } finally {
    await act(async () => { root.unmount() })
  }
})
