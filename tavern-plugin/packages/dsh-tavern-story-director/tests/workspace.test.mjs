import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

test('导演侧栏支持模板、统一 Guide 队列管理、子代理轨迹和重开确认', async t => {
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
  let definition, panel, composerToolCalls = 0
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
  let state = {
    turns: [{ id: 'prior-director-notes', reply: '此前商定的剧情方向' }],
    characterCount: 1,
    guideQueue: { used: [{ turn: 1, text: '先在酒馆打听风声' }], pending: [], usedCount: 1 }
  }
  let charactersArchive = {
    revision: 1,
    updatedAt: 100,
    characters: [{
      name: '沈砚舟',
      aliases: ['青灯客'],
      identity: '渡口守灯人',
      narrativeRole: '在雾夜引路',
      updatedAt: 100,
      sections: [
        { key: 'identity', label: '身份', text: '渡口守灯人' },
        { key: 'personality', label: '性格', text: '寡言谨慎' },
        { key: 'appearance', label: '外貌', text: '灰麻长衣，衣领别铜叶徽章' },
        { key: 'speechStyle', label: '说话方式', text: '简短克制' },
        { key: 'narrativeRole', label: '剧情作用', text: '在雾夜引路' }
      ]
    }]
  }
  const ui = {
    registerPanel(value) { panel = value },
    registerComposerTool() { composerToolCalls++ },
    watchState(_game, key, listener) { watches.set(key, listener); return () => watches.delete(key) },
    notifyResourceChanges(kinds) { calls.push(['notifyResourceChanges', kinds]) },
    async callHost(name, args) {
      calls.push([name, args])
      if (name === director + '/compact') {
        state = {
          ...state,
          contextUsage: { usedTokens: 12000, contextWindow: 100000, percent: 12 },
          lastCompaction: { compacted: true, message: '压缩完成', at: Date.now() }
        }
        return state
      }
      if (name === director + '/state') return state
      if (name === director + '/characters') return structuredClone(charactersArchive)
      if (name === director + '/save-character') {
        charactersArchive = {
          revision: charactersArchive.revision + 1,
          updatedAt: 200,
          characters: [{
            name: args.name,
            aliases: args.aliases ?? [],
            identity: args.identity,
            narrativeRole: args.narrativeRole,
            updatedAt: 200,
            sections: [
              { key: 'identity', label: '身份', text: args.identity },
              { key: 'personality', label: '性格', text: args.personality },
              { key: 'appearance', label: '外貌', text: args.appearance },
              { key: 'speechStyle', label: '说话方式', text: args.speechStyle },
              { key: 'narrativeRole', label: '剧情作用', text: args.narrativeRole }
            ]
          }]
        }
        state = { ...state, characterCount: charactersArchive.characters.length }
        return { saved: { name: args.name, created: false }, archive: structuredClone(charactersArchive) }
      }
      if (name === director + '/remove-character') {
        charactersArchive = { revision: charactersArchive.revision + 1, updatedAt: 300, characters: [] }
        state = { ...state, characterCount: 0 }
        return { removed: { name: args.name, worldbookRemoved: false, worldbookEdited: true }, archive: structuredClone(charactersArchive) }
      }
      if (name === director + '/models') {
        if (++modelFetches === 1) throw new Error('模型列表暂不可用')
        return { catalog: [
          { provider: 'another', providerName: '另一家提供方', models: [{ id: model.model, name: '备用导演' }] },
          { provider: model.provider, providerName: '测试提供方', models: [{ id: model.model, name: '剧情模型' }] }
        ] }
      }
      if (name === director + '/set-model') return state = { ...state, model: args.selection }
      if (name === director + '/send') {
        pendingSend = Promise.withResolvers()
        await pendingSend.promise
        const worldbookChanges = args.question.includes('世界书') ? ['修改「林柚」'] : undefined
        state = {
          ...state,
          guideQueue: { used: state.guideQueue.used, pending: [direction], usedCount: state.guideQueue.used.length },
          traceSessionId: 'director-trace',
          turns: [...state.turns, { id: args.requestId, question: args.question, reply: '先从钟楼的异动展开。', applied: true,
            appliedQueue: [direction], ...(worldbookChanges ? { worldbookChanges } : {}), traceSessionId: 'director-trace' }]
        }
        return state
      }
      if (name === director + '/reset') {
        return state = {
          ...state,
          turns: [], reviews: [], traceSessionId: '', conversationId: 'new-conversation',
          guideQueue: { used: [], pending: [], usedCount: 0 }
        }
      }
      if (name === director + '/stop') return true
      if (name === director + '/set-queue') {
        return state = {
          ...state,
          guideQueue: { used: state.guideQueue.used, pending: [...args.items], usedCount: state.guideQueue.used.length }
        }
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
      root.render(h(panel.render, { gameId: 'game', visible: true }))
    })
    async function click(label) {
      const button = [...host.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') || node.textContent) === label)
      assert.ok(button && !button.disabled, label)
      await act(async () => { button.click() })
    }
    async function setFieldValue(field, value) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(field, value)
        field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
    }
    assert.equal(panel.title, '侧边导演')
    assert.equal(composerToolCalls, 0)
    assert.equal(host.querySelectorAll('.tavern-director-message').length, 1)
    assert.match(host.querySelector('[data-role="assistant"]').textContent, /侧边导演.*此前商定的剧情方向/)
    assert.doesNotMatch(host.textContent, /剧情计划|裁定设置|注入队列|查看 Guide/)
    const shortcuts = host.querySelector('[aria-label="导演对话快捷操作"]')
    const input = host.querySelector('textarea[aria-label="给侧边导演的想法"]')
    assert.equal(input.rows, 1)
    const edit = value => setFieldValue(input, value)
    assert.deepEqual(Array.from(shortcuts.querySelectorAll('button'), button => button.textContent),
      ['Guide', '查看轨迹', '压缩上下文', '重开对话', '讨论后续剧情', '调控剧情节奏', '更新世界书'])
    const traceButton = [...shortcuts.querySelectorAll('button')].find(button => button.textContent === '查看轨迹')
    assert.equal(traceButton.disabled, true)
    const compactButton = [...shortcuts.querySelectorAll('button')].find(button => button.textContent === '压缩上下文')
    assert.equal(compactButton.disabled, true)
    assert.ok(shortcuts.compareDocumentPosition(input) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)

    // 打开合并后的 Guide 队列面板并测试队列操作：新增、多行编辑、上下移动、删除、清空、已用回看
    await click('Guide')
    assert.match(host.querySelector('.tavern-director-queue').textContent, /待用 0 · 已用 1/)
    assert.match(host.querySelector('.tavern-director-queue-empty').textContent, /队列为空，下一轮不会注入 Guide/)
    const usedDetails = host.querySelector('.tavern-director-queue-used')
    assert.match(usedDetails.textContent, /已用 1 条.*第 1 轮.*先在酒馆打听风声/)

    const addInput = host.querySelector('textarea[aria-label="添加 Guide 条目"]')
    await setFieldValue(addInput, '找地图\n注意细节')
    await click('加入队尾')
    assert.equal(calls.at(-1)[0], director + '/set-queue')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['找地图\n注意细节'])
    assert.equal(addInput.value, '')
    assert.equal(shortcuts.querySelector('button').textContent, 'Guide (1)')

    await setFieldValue(addInput, '查码头')
    await click('加入队尾')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['找地图\n注意细节', '查码头'])
    assert.equal(shortcuts.querySelector('button').textContent, 'Guide (2)')
    let items = [...host.querySelectorAll('.tavern-director-queue-item')]
    assert.equal(items.length, 2)
    assert.equal(items[0].getAttribute('data-next'), 'true')
    assert.match(items[0].textContent, /下一轮.*找地图\n注意细节/)
    assert.match(items[1].textContent, /#2.*查码头/)

    // 将第二条上移到队头
    await act(async () => { items[1].querySelector('button[aria-label="上移"]').click() })
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['查码头', '找地图\n注意细节'])
    items = [...host.querySelectorAll('.tavern-director-queue-item')]
    assert.match(items[0].textContent, /下一轮.*查码头/)

    // 行内编辑第一条
    await act(async () => {
      ;[...items[0].querySelectorAll('button')].find(button => button.textContent === '编辑').click()
    })
    const editBox = host.querySelector('textarea[aria-label="编辑第 1 条 Guide"]')
    await setFieldValue(editBox, '夜探码头\n避开巡逻')
    await click('保存')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['夜探码头\n避开巡逻', '找地图\n注意细节'])

    // 在第 2 条之前插入一条中间 Guide
    items = [...host.querySelectorAll('.tavern-director-queue-item')]
    await act(async () => {
      ;[...items[1].querySelectorAll('button')].find(button => button.textContent === '前插').click()
    })
    const insertBox = host.querySelector('textarea[aria-label="在第 2 条之前插入 Guide"]')
    await setFieldValue(insertBox, '巷口接头')
    await click('插入')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['夜探码头\n避开巡逻', '巷口接头', '找地图\n注意细节'])

    // 删除中间项，再清空待用
    items = [...host.querySelectorAll('.tavern-director-queue-item')]
    await act(async () => {
      ;[...items[1].querySelectorAll('button')].find(button => button.textContent === '删除').click()
    })
    assert.deepEqual(Array.from(calls.at(-1)[1].items), ['夜探码头\n避开巡逻', '找地图\n注意细节'])
    await click('清空待用')
    assert.deepEqual(Array.from(calls.at(-1)[1].items), [])
    assert.equal(shortcuts.querySelector('button').textContent, 'Guide')
    await click('Guide')

    const callsBeforeDrafting = calls.length
    await click('讨论后续剧情')
    assert.match(input.value, /可选走向.*冲突.*伏笔/)
    assert.equal(document.activeElement, input)
    await click('更新世界书')
    assert.match(input.value, /^先查阅本卡绑定的世界书.*更新到世界书条目中/)
    assert.equal(document.activeElement, input)
    assert.equal(calls.length, callsBeforeDrafting, '点击更新世界书只填入提示词，不自动发送')
    await click('调控剧情节奏')
    assert.match(input.value, /^和我商量接下来几轮怎么调整节奏.*铺垫、阻力和角色反应空间/)
    await edit('让失踪案从钟楼开始。人物关系慢一点。')
    await click('讨论后续剧情')
    await click('更新世界书')
    assert.match(input.value, /^先查阅本卡绑定的世界书.*\n\n让失踪案从钟楼开始。人物关系慢一点。$/)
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
    assert.match(host.querySelector('.tavern-director-transcript').textContent, /已更新 Guide 队列（1 条）[\s\S]*先从钟楼的异动展开/)
    assert.equal(shortcuts.querySelector('button').textContent, 'Guide (1)')
    await click('Guide (1)')
    assert.equal(host.querySelector('.tavern-director-queue-item .tavern-director-queue-text').textContent, direction)
    await click('Guide (1)')
    await click('查看轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    await click('查看子代理轨迹')
    assert.deepEqual(calls.at(-1), ['openSession', { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown' }])
    const review = { id: 'review-four', turn: 4, instruction: '按已确认的剧情方向更新下一轮 Guide。', traceSessionId: 'review-trace' }
    const autoInput = () => host.querySelector('[data-role="user"][data-origin="auto-review"]')
    const callCount = calls.length
    await act(async () => {
      state = { ...state, reviews: [{ ...review, applied: true, appliedQueue: [direction], reply: '已更新下一轮 Guide。' }],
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
    assert.equal(shortcuts.querySelector('button').textContent, 'Guide')
    assert.doesNotMatch(host.textContent, /查看子代理轨迹/)
    await edit('更新世界书：补充林柚的新设定。')
    await click('发送')
    assert.equal(calls.at(-1)[1].conversationId, 'new-conversation')
    await act(async () => { pendingSend.resolve() })
    assert.equal(calls.at(-1)[0], 'notifyResourceChanges')
    assert.deepEqual(Array.from(calls.at(-1)[1]), ['cards', 'worldbooks'])
    assert.match(host.querySelector('.tavern-director-transcript').textContent, /已更新世界书：修改「林柚」/)

    // 侧边导演展示上下文百分比并支持点击压缩上下文，压缩后立即刷新百分比与反馈
    await act(async () => {
      state = { ...state, contextUsage: { usedTokens: 42000, contextWindow: 100000, percent: 42 } }
      watches.get('director')?.(state)
    })
    const ctxButton = host.querySelector('.tavern-director-context')
    assert.ok(ctxButton)
    assert.equal(ctxButton.textContent, '42%')
    assert.equal(compactButton.disabled, false)
    await click('压缩上下文')
    assert.equal(calls.at(-1)[0], director + '/compact')
    assert.equal(host.querySelector('.tavern-director-context').textContent, '12%')
    assert.match(host.querySelector('.tavern-director-feedback[role="status"]').textContent, /压缩完成（当前约 12%）/)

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
      sessions: { retain(target, options) { retained = { ...target, source: options.source, facets: options.facets && { ...options.facets } }; return reference } }
    }
    module.apply({ tavernUi: ui, effect: create => t.after(create()), get: name => services[name] })
    const kind = 'tavern-plugin:' + director + ':director'
    assert.equal(tabs.get(kind).title(), '侧边导演')
    assert.equal(composerToolCalls, 0)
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
    assert.equal(tabs.get(kind).guide[0].title(), '侧边导演')
    const renderNativeTab = visible => h(slots.get('sidebar.right.pane.tab'),
      { sessionId: 'game', useTabInfo: () => ({ tab: { visible } }), SessionProvider, renderSlot })
    await act(async () => { root.render(renderNativeTab(true)) })
    assert.deepEqual(retained, { parentSessionId: 'game', childSessionId: 'director-trace', mode: 'unknown', source: 'sidebarChat', facets: { conversation: true } })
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

test('导演发送失败或遗漏 idle 推送后，Guide 队列的删除与清空按钮仍可正常操作', async t => {
  const dom = new JSDOM('<!doctype html><div id="host"></div>', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  t.after(() => {
    Object.assign(globalThis, { window: previous.window, document: previous.document, HTMLElement: previous.HTMLElement, IS_REACT_ACT_ENVIRONMENT: previous.act })
    dom.window.close()
  })

  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { createElement: h, act } = React
  let definition
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value) { definition = value } }, confirm: () => true }, document, AbortController
  })
  const module = definition.factory(id => id === 'react' ? React : { Menu: () => null })
  const director = 'dsh-tavern-story-director'
  const listeners = new Map()
  let state = {
    conversationId: 'conv-err',
    model: { provider: 'openai', model: 'gpt-4o' },
    guideQueue: { used: [], pending: ['第一条', '第二条'], usedCount: 0 },
    turns: [], reviews: [], phase: ''
  }
  const emit = (name, value) => { for (const fn of listeners.get(name) ?? []) fn(value) }
  let panel = null
  const ui = {
    registerPanel(entry) { panel = entry },
    watchState(_gameId, name, fn) {
      const set = listeners.get(name) ?? new Set()
      set.add(fn); listeners.set(name, set)
      return () => set.delete(fn)
    },
    async callHost(method, args) {
      if (method === director + '/state') return structuredClone(state)
      if (method === director + '/models') return { catalog: [{ provider: 'openai', label: 'OpenAI', models: [{ id: 'gpt-4o', name: 'GPT-4o' }] }] }
      if (method === director + '/send') {
        // 模拟后端先推送 phase='chat'，随后模型返回空内容报错且未收到 idle 推送
        emit('director', { ...structuredClone(state), phase: 'chat' })
        throw new Error('model returned a completed response with no content')
      }
      if (method === director + '/set-queue') {
        state = { ...state, guideQueue: { used: [], pending: args.items, usedCount: 0 } }
        return structuredClone(state)
      }
      throw new Error('unexpected ' + method)
    }
  }
  module.apply({ tavernUi: ui, effect: create => t.after(create()), get: () => null })
  const host = dom.window.document.getElementById('host')
  const root = createRoot(host)
  try {
    await act(async () => { root.render(h(panel.render, { gameId: 'game', visible: true })) })
    // 触发一次失败发送
    const composer = host.querySelector('textarea[aria-label="给侧边导演的想法"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(composer, '帮我安排下一轮')
      composer.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    await act(async () => { host.querySelector('button[aria-label="发送"]').click() })
    // 打开 Guide 面板并删除第一条
    await act(async () => {
      ;[...host.querySelectorAll('button')].find(b => b.textContent.startsWith('Guide')).click()
    })
    const deleteButtons = [...host.querySelectorAll('.tavern-director-queue-item button')].filter(b => b.textContent === '删除')
    assert.equal(deleteButtons.length, 2)
    assert.equal(deleteButtons[0].disabled, false, '发送失败后删除按钮不得卡在 disabled 状态')
    await act(async () => { deleteButtons[0].click() })
    assert.deepEqual(state.guideQueue.pending, ['第二条'])
  } finally {
    await act(async () => { root.unmount() })
  }
})
