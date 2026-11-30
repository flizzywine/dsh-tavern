import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

test('导演侧栏支持模板、Guide、子代理轨迹和重开确认', async t => {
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
  let definition, panel, composerTool, chat
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let confirmReset = false
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value) { definition = value } }, confirm: () => confirmReset }, document
  })
  const module = definition.factory(() => React)
  const calls = []
  const director = 'dsh-tavern-story-director'
  const direction = '让钟楼的异动引起两人的留意。\n按现有关系推进。'
  let pendingSend
  let state = { enabled: false, turns: [{ id: 'prior-director-notes', reply: '此前商定的剧情方向' }] }
  const ui = {
    registerPanel(value) { panel = value },
    registerComposerTool(value) { composerTool = value },
    watchState() { return () => {} },
    async openPanel(...args) { calls.push(['openPanel', ...args]); return true },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === director + '/state') return state
      if (name === director + '/models') return { catalog: [] }
      if (name === director + '/send') {
        pendingSend = Promise.withResolvers()
        await pendingSend.promise
        state = { ...state, enabled: true, guideText: direction, guide: { direction }, traceSessionId: 'director-trace',
          turns: [...state.turns, { id: args.requestId, question: args.question, reply: '先从钟楼的异动展开。', applied: true }] }
        return state
      }
      if (name === director + '/reset') return state = { enabled: false, turns: [], conversationId: 'new-conversation' }
      if (name === director + '/set-enabled') return { ...state, enabled: args.enabled }
      assert.fail('意外的宿主调用 ' + name)
    }
  }
  const sidebar = {
    renderSideChat(options) {
      chat = options
      return h('div', { 'data-side-chat': true },
        options.messages.map(message => h('p', { key: message.id }, message.text)), options.feedback,
        h('textarea', { 'aria-label': options.inputLabel, value: options.value, readOnly: true }),
        h('button', { onClick: options.onSend, disabled: options.busy || !options.value.trim() }, '发送'), options.tools)
    }
  }
  module.apply({ tavernUi: ui, betterSidebar: sidebar, effect: create => t.after(create()),
    get: name => name === 'uiWorkspace' ? { openSession(target) { calls.push(['openSession', { ...target }]) } } : undefined })
  const host = document.getElementById('root')
  const root = createRoot(host)
  try {
    await act(async () => {
      root.render(h(React.Fragment, null, composerTool.render({ sessionId: 'game' }), h(panel.render, { gameId: 'game', visible: true })))
    })
    async function click(label) {
      const button = [...host.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent) === label)
      assert.ok(button && !button.disabled, label)
      await act(async () => { button.click() })
    }
    assert.equal(panel.title, '侧边导演')
    await click('打开侧边导演')
    assert.deepEqual(calls.at(-1), ['openPanel', 'director', 'game'])
    assert.equal(chat.messages.length, 1)
    assert.equal(chat.messages[0].role, 'assistant')
    assert.equal(chat.messages[0].text, '###### 侧边导演\n\n此前商定的剧情方向')
    assert.doesNotMatch(host.textContent, /剧情计划|裁定设置/)
    const shortcuts = host.querySelector('[aria-label="导演对话快捷操作"]')
    const input = host.querySelector('textarea')
    assert.deepEqual(Array.from(shortcuts.querySelectorAll('button'), button => button.textContent),
      ['查看 Guide', '重开对话', '讨论后续剧情', '调控剧情节奏'])
    assert.ok(shortcuts.compareDocumentPosition(input) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)
    const callsBeforeDrafting = calls.length
    await click('查看 Guide')
    assert.match(host.textContent, /当前没有 Guide/)
    await click('查看 Guide')
    await click('讨论后续剧情')
    assert.match(input.value, /可选走向.*冲突.*伏笔/)
    await click('调控剧情节奏')
    assert.match(input.value, /^和我商量接下来几轮怎么调整节奏.*铺垫、阻力和角色反应空间/)
    await act(async () => { chat.onChange('让失踪案从钟楼开始。人物关系慢一点。') })
    await click('讨论后续剧情')
    await click('调控剧情节奏')
    assert.match(input.value, /^和我商量接下来几轮怎么调整节奏.*\n\n让失踪案从钟楼开始。人物关系慢一点。$/)
    assert.equal(calls.length, callsBeforeDrafting)
    const submitted = input.value + '这次先讨论两人的关系。'
    await act(async () => { chat.onChange(submitted) })
    await click('发送')
    assert.match(calls.at(-1)[1].question, /^和我商量接下来几轮怎么调整节奏.*\n\n.*这次先讨论两人的关系。$/)
    assert.equal(input.value, '')
    assert.equal(chat.status, '导演正在回复…')
    assert.equal(chat.messages.at(-1).text, '###### 你\n\n' + submitted)
    await act(async () => { chat.onChange(submitted) })
    await act(async () => { pendingSend.resolve() })
    assert.equal(input.value, submitted)
    assert.equal(chat.messages.at(-2).text, '###### 你\n\n' + submitted)
    assert.equal(chat.messages.at(-1).text, '###### 侧边导演\n\n先从钟楼的异动展开。')
    assert.equal(chat.messages.at(-1).detail, '已更新 Guide')
    await click('查看 Guide')
    assert.equal(host.querySelector('.tavern-director-guide p').textContent, direction)
    await click('暂停')
    assert.match(host.textContent, /Guide 已暂停/)
    await click('查看子代理轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    const draft = '  再说一下钟楼的伏笔。'
    await act(async () => { chat.onChange(draft) })
    await click('发送')
    const requestId = calls.at(-1)[1].requestId
    await act(async () => { pendingSend.reject(new Error('请求失败')) })
    assert.equal(chat.error, '请求失败')
    assert.equal(input.value, draft)
    await click('发送')
    assert.equal(calls.at(-1)[1].requestId, requestId)
    await act(async () => { chat.onChange('下一条新问题') })
    await act(async () => { pendingSend.reject(new Error('请求失败')) })
    assert.equal(input.value, '下一条新问题')
    const callsBeforeCancel = calls.length
    await click('重开对话')
    assert.equal(calls.length, callsBeforeCancel)
    await click('发送')
    confirmReset = true
    await click('重开对话')
    assert.equal(calls.at(-1)[0], director + '/reset')
    await act(async () => { pendingSend.reject(new Error('旧请求已取消')) })
    assert.equal(chat.error, '')
    assert.equal(input.value, '')
    assert.equal(chat.messages.length, 0)
    assert.doesNotMatch(host.textContent, /查看子代理轨迹/)
    await act(async () => { chat.onChange('从头聊。') })
    await click('发送')
    assert.equal(calls.at(-1)[1].conversationId, 'new-conversation')
    await act(async () => { pendingSend.resolve() })
  } finally {
    await act(async () => { root.unmount() })
  }
})
