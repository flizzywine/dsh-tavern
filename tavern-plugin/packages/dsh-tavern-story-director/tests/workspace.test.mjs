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
  let definition, panel, composerTool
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
  const discussion = []
  const ui = {
    registerPanel(value) { panel = value },
    registerComposerSlot() { assert.fail('快捷按钮应在侧栏输入区') },
    registerComposerTool(value) { composerTool = value },
    watchState() { return () => {} },
    watchTurnState(_gameId, listener) { listener(); return () => {} },
    async openPanel(...args) { calls.push(['openPanel', ...args]); return true },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === director + '/state') return ready
      if (name === director + '/models') return { catalog: [] }
      if (name === director + '/send') {
        discussion.push({ id: args.requestId, question: args.question, reply: '可以先从钟楼的异动展开。' })
        return { enabled: true, turns: [...discussion], plan: guide, guide, traceSessionId: 'director-trace' }
      }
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
    renderSideChat: ({ value, onSend, tools, feedback, inputLabel, messages }) => h('div', { 'data-side-chat': true },
      messages.map(message => h('p', { key: message.id }, message.text)),
      h('output', null, value), feedback, h('textarea', { 'aria-label': inputLabel, value, readOnly: true }),
      h('button', { onClick: onSend }, '发送'), tools)
  }
  module.apply({ tavernUi: ui, betterSidebar: sidebar, effect: create => t.after(create()),
    get: name => name === 'uiWorkspace' ? { openSession(target) { calls.push(['openSession', { ...target }]) } } : undefined })
  const host = document.getElementById('root')
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(h(React.Fragment, null, composerTool.render({ sessionId: 'game' }),
        h(panel.render, { gameId: 'game', visible: true })))
    })
    async function click(label) {
      const button = [...host.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent) === label)
      assert.ok(button && !button.disabled, label)
      await act(async () => { button.click() })
    }
    await click('打开剧情导演')
    assert.deepEqual(calls.at(-1), ['openPanel', 'director', 'game'])
    const sideChat = host.querySelector('[data-side-chat]')
    const input = sideChat.querySelector('textarea')
    const shortcuts = sideChat.querySelector('[aria-label="剧情导演快捷入口"]')
    assert.equal(shortcuts.nextElementSibling, input)
    await click('脑暴灵感')
    let sent = calls.filter(([name]) => name === director + '/send')
    assert.equal(sent.length, 1)
    assert.equal(sent[0][1].brainstormOnly, true)
    assert.match(sent[0][1].question, /脑暴几个不同的剧情走向/)
    assert.equal(input.value, '')
    assert.match(sideChat.textContent, /可以先从钟楼的异动展开/)
    await click('剧情路线')
    assert.match(host.querySelector('nav [aria-pressed="true"]').textContent, /剧情计划/)
    assert.match(host.textContent, /钟楼忽然响起/)
    assert.doesNotMatch(host.textContent, /不应出现/)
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
    const draft = host.querySelector('output').textContent
    assert.match(draft, /城门风声.*钟楼忽然响起/)
    assert.doesNotMatch(draft, /不应出现/)
    await click('回收伏笔')
    assert.equal(host.querySelector('output').textContent, draft)
    sent = calls.filter(([name]) => name === director + '/send')
    assert.equal(sent.length, 2)
    assert.match(sent.at(-1)[1].question, /已埋下的伏笔/)
    await click('发送')
    sent = calls.filter(([name]) => name === director + '/send')
    assert.equal(sent.length, 3)
    assert.equal(sent.at(-1)[1].question, draft)
    assert.equal(sent.at(-1)[1].brainstormOnly, undefined)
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
