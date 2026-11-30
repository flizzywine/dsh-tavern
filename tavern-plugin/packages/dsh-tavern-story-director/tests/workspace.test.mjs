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
  let definition, panel, composerTool
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let confirmReset = false
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value) { definition = value } }, confirm: () => confirmReset }, document, AbortController
  })
  function Menu({ anchor, open, items, selectedIds, onSelect }) {
    return h(React.Fragment, null, anchor, open && h('div', { role: 'menu' }, items.map(item => item.type === 'label'
      ? h('span', { key: item.id }, item.text)
      : h('button', { key: item.id, type: 'button', role: 'menuitemradio', 'aria-checked': selectedIds.includes(item.id),
        disabled: item.disabled, onClick: () => onSelect(item.id) }, item.label))))
  }
  const module = definition.factory(id => id === 'react' ? React : { Menu })
  const calls = []
  const director = 'dsh-tavern-story-director'
  const direction = '让钟楼的异动引起两人的留意。\n按现有关系推进。'
  const model = { provider: 'fixture', model: 'director' }
  const watches = new Map()
  let pendingSend
  let modelFetches = 0
  let state = { enabled: false, turns: [{ id: 'prior-director-notes', reply: '此前商定的剧情方向' }] }
  const ui = {
    registerPanel(value) { panel = value },
    registerComposerTool(value) { composerTool = value },
    watchState(_game, key, listener) { watches.set(key, listener); return () => watches.delete(key) },
    async openPanel(...args) { calls.push(['openPanel', ...args]); return true },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === director + '/state') return state
      if (name === director + '/models') {
        if (++modelFetches === 1) throw new Error('模型列表暂不可用')
        return { catalog: [
          { provider: 'another', providerName: '另一家提供方', models: [{ id: model.model, name: '备用导演' }] },
          { provider: model.provider, providerName: '测试提供方', models: [{ id: model.model, name: '剧情模型' }] }
        ] }
      }
      if (name === director + '/set-model') return state = { ...state, model: args.selection, enabled: true }
      if (name === director + '/send') {
        pendingSend = Promise.withResolvers()
        await pendingSend.promise
        state = { ...state, enabled: true, guideText: direction, guide: { direction }, traceSessionId: 'director-trace',
          turns: [...state.turns, { id: args.requestId, question: args.question, reply: '先从钟楼的异动展开。', applied: true,
            traceSessionId: 'director-trace' }] }
        return state
      }
      if (name === director + '/reset') return state = { ...state, enabled: false, guideText: '', turns: [], reviews: [], traceSessionId: '', conversationId: 'new-conversation' }
      if (name === director + '/stop') return true
      if (name === director + '/set-enabled') return state = { ...state, enabled: args.enabled }
      if (name === director + '/set-queue') return state = { ...state, injectionQueue: { items: [...args.items], used: args.used } }
      if (name === director + '/reapply-guide') {
        assert.equal(args.guideId, state.recoverableGuide.id)
        return state = { ...state, enabled: true, guideText: direction, guide: { direction }, recoverableGuide: null }
      }
      assert.fail('意外的宿主调用 ' + name)
    }
  }
  module.apply({ tavernUi: ui, effect: create => t.after(create()),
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
    assert.equal(host.querySelectorAll('.tavern-director-message').length, 1)
    assert.match(host.querySelector('[data-role="assistant"]').textContent, /侧边导演.*此前商定的剧情方向/)
    assert.doesNotMatch(host.textContent, /剧情计划|裁定设置/)
    const shortcuts = host.querySelector('[aria-label="导演对话快捷操作"]')
    const input = host.querySelector('textarea')
    assert.equal(input.rows, 1)
    async function edit(value) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
    }
    assert.deepEqual(Array.from(shortcuts.querySelectorAll('button'), button => button.textContent),
      ['查看 Guide', '注入队列', '查看轨迹', '重开对话', '讨论后续剧情', '调控剧情节奏'])
    const traceButton = [...shortcuts.querySelectorAll('button')].find(button => button.textContent === '查看轨迹')
    assert.equal(traceButton.disabled, true)
    assert.ok(shortcuts.compareDocumentPosition(input) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)
    await click('注入队列')
    const queueInput = host.querySelector('.tavern-director-queue textarea')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(queueInput, '找地图\n查码头')
      queueInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await click('保存队列')
    assert.equal(calls.at(-1)[0], director + '/set-queue')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['找地图', '查码头'])
    assert.equal(host.querySelector('.tavern-director-queue'), null)
    const callsBeforeDrafting = calls.length
    await click('查看 Guide')
    assert.match(host.textContent, /当前没有 Guide/)
    await click('查看 Guide')
    await click('讨论后续剧情')
    assert.match(input.value, /可选走向.*冲突.*伏笔/)
    assert.equal(document.activeElement, input)
    await click('调控剧情节奏')
    assert.match(input.value, /^和我商量接下来几轮怎么调整节奏.*铺垫、阻力和角色反应空间/)
    await edit('让失踪案从钟楼开始。人物关系慢一点。')
    await click('讨论后续剧情')
    await click('调控剧情节奏')
    assert.match(input.value, /^和我商量接下来几轮怎么调整节奏.*\n\n让失踪案从钟楼开始。人物关系慢一点。$/)
    assert.equal(calls.length, callsBeforeDrafting)
    const submitted = input.value + '这次先讨论两人的关系。'
    await edit(submitted)
    assert.ok(host.querySelector('button[aria-label="发送"]').disabled)
    assert.equal(host.querySelector('select'), null)
    const modelButton = host.querySelector('[aria-label="侧边导演模型"]')
    assert.equal(modelButton.textContent, '选择导演模型')
    await click('侧边导演模型')
    await click('重新加载模型列表')
    await click('侧边导演模型')
    assert.match(host.querySelector('[role="menu"]').textContent, /另一家提供方.*测试提供方/)
    await click('剧情模型')
    assert.deepEqual([calls.at(-1)[0], { ...calls.at(-1)[1].selection }], [director + '/set-model', model])
    assert.equal(modelButton.textContent, '剧情模型')
    assert.equal(input.value, submitted)
    await click('侧边导演模型')
    assert.equal(host.querySelector('[aria-checked="true"]').textContent, '剧情模型')
    const callsBeforeReselect = calls.length
    await click('剧情模型')
    assert.equal(calls.length, callsBeforeReselect)
    await click('发送')
    assert.match(calls.at(-1)[1].question, /^和我商量接下来几轮怎么调整节奏.*\n\n.*这次先讨论两人的关系。$/)
    assert.equal(input.value, '')
    assert.equal(modelButton.disabled, true)
    assert.equal(host.querySelector('[role="status"]').textContent, '导演正在回复…')
    const activeId = calls.at(-1)[1].requestId
    await act(async () => {
      watches.get('director-run')({ id: 'live-id', requestId: activeId, phase: 'chat',
        text: '流式回复前缀', reasoning: '提供方返回的推理', traceSessionId: 'director-trace-live' })
    })
    assert.match(host.querySelector('[data-role="user"]').textContent, /这次先讨论两人的关系/)
    assert.match(host.querySelector('.tavern-director-transcript').textContent, /模型推理中.*流式回复前缀/)
    await click('查看轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace-live', mode: 'unknown' }])
    await click('停止生成')
    assert.equal(calls.at(-1)[1].runId, 'live-id')
    await edit(submitted)
    await act(async () => { pendingSend.resolve() })
    assert.equal(input.value, submitted)
    assert.match(host.querySelector('.tavern-director-transcript').textContent, /已更新 Guide.*先从钟楼的异动展开/)
    await click('查看 Guide')
    assert.equal(host.querySelector('.tavern-director-guide p').textContent, direction)
    await click('暂停')
    assert.match(host.textContent, /Guide 已暂停/)
    await act(async () => {
      state = { ...state, guideText: '', guide: null, traceSessionId: '', recoverableGuide: { id: activeId, direction } }
      watches.get('director')(state)
    })
    const previousGuide = host.querySelector('.tavern-director-guide details')
    assert.equal(previousGuide.querySelector('summary').textContent, '上次在对话里设置的 Guide')
    previousGuide.open = true
    await click('重新应用')
    assert.equal(calls.at(-1)[0], director + '/reapply-guide')
    assert.equal(host.querySelector('.tavern-director-guide p').textContent, direction)
    assert.equal(host.querySelector('.tavern-director-guide details'), null)
    await click('查看轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    await click('查看子代理轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    const review = { id: 'review-four', turn: 4, instruction: '按已确认的剧情方向更新下一轮 Guide。', traceSessionId: 'review-trace' }
    const autoInput = () => host.querySelector('[data-role="user"][data-origin="auto-review"]')
    const callCount = calls.length
    await act(async () => {
      state = { ...state, reviews: [{ ...review, applied: true, appliedGuide: direction, reply: '已更新下一轮 Guide。' }],
        lastRequest: { id: review.id, prompt: '<本局资料>钟楼响起了铃声。</本局资料>\n' + review.instruction } }
      watches.get('director')(state)
    })
    assert.equal(host.querySelectorAll('[data-origin="auto-review"]').length, 1)
    assert.match(autoInput().textContent, /正文自动发送 · 第 4 轮/)
    assert.match(autoInput().querySelector('details').textContent, /钟楼响起了铃声/)
    assert.equal(autoInput().nextElementSibling.querySelector('header').textContent, '侧边导演')
    assert.match(autoInput().nextElementSibling.textContent, /已更新下一轮 Guide/)
    await act(async () => { watches.get('director-run')(null) })
    assert.equal(input.value, submitted)
    assert.equal(calls.length, callCount)
    const draft = '  再说一下钟楼的伏笔。'
    await edit(draft)
    await click('发送')
    const requestId = calls.at(-1)[1].requestId
    await act(async () => { pendingSend.reject(new Error('请求失败')) })
    assert.equal(host.querySelector('[role="alert"]').textContent, '请求失败')
    assert.equal(input.value, draft)
    await click('发送')
    assert.equal(calls.at(-1)[1].requestId, requestId)
    await edit('下一条新问题')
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
    assert.equal(host.querySelector('[role="alert"]'), null)
    assert.equal(input.value, '')
    assert.equal(host.querySelector('.tavern-director-message'), null)
    assert.equal(traceButton.disabled, true)
    assert.doesNotMatch(host.textContent, /查看子代理轨迹/)
    await edit('从头聊。')
    await click('发送')
    assert.equal(calls.at(-1)[1].conversationId, 'new-conversation')
    await act(async () => { pendingSend.resolve() })

    const slots = new Map(), tabs = new Map()
    let retained, released = 0
    const reference = { ready: Promise.resolve(), release() { released++ } }
    const services = {
      slots: {
        inject(_name, register) { return register() },
        register({ name }, component) { slots.set(name, component); return () => slots.delete(name) },
        registerFactory() { assert.fail('导演应复用宿主的会话工厂') }
      },
      sidebarRightTabs: { register(tab) { tabs.set(tab.kind, tab); return () => tabs.delete(tab.kind) } },
      sidebarRight: { openTab(kind) { calls.push(['openTab', kind]) } },
      sessions: { retain(target, options) { retained = { ...target, source: options.source }; return reference } }
    }
    module.apply({ tavernUi: ui, effect: create => t.after(create()), get: name => services[name] })
    const kind = 'tavern-plugin:' + director + ':director'
    assert.equal(tabs.get(kind).title(), '侧边导演')
    function SessionProvider({ session, children }) {
      assert.equal(session, reference)
      return children
    }
    function renderSlot(name) {
      const component = slots.get(name)
      assert.ok(component, name)
      return h(component, {
        renderFactorySlot(name, props, options) {
          assert.equal(name, 'conversation.content')
          assert.equal(props.variant, 'embedded')
          return h(options.slots.views, { renderSlot(name, { view }) {
            assert.equal(name, 'conversation.session')
            return h('div', { 'data-native-conversation': view })
          } })
        }
      })
    }
    const renderNativeTab = visible => h(React.Fragment, null, composerTool.render({ sessionId: 'game' }),
      h(slots.get('sidebar.right.pane.tab'), { sessionId: 'game', useTabInfo: () => ({ tab: { visible } }), SessionProvider, renderSlot }))
    await act(async () => { root.render(renderNativeTab(true)) })
    await click('打开侧边导演')
    assert.deepEqual(calls.at(-1), ['openTab', kind])
    assert.deepEqual(retained, { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown', source: 'sidebarChat' })
    assert.ok(host.querySelector('[data-native-conversation="chat"]'))
    await click('轨迹')
    assert.ok(host.querySelector('[data-native-conversation="trajectory"]'))
    await click('完整上下文')
    assert.ok(host.querySelector('[data-native-conversation="dsh-tavern:full-context"]'))
    assert.ok(host.querySelector('textarea[aria-label="给侧边导演的想法"]'))
    assert.equal(host.querySelector('.tavern-director-transcript'), null)
    await act(async () => { root.render(renderNativeTab(false)) })
    assert.equal(released, 1)
  } finally {
    await act(async () => { root.unmount() })
  }
})
