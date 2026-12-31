import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withStyleReferenceProtocol } from './helpers/style-reference-source.mjs'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { JSDOM } from 'jsdom'
import { createSessionSignalTransport } from '../tavern-plugin/lib/domain/session-signal-transport.js'
import { projectStoryTranscript } from '../tavern-plugin/lib/domain/story-transcript.js'
import { syncClock } from './fixtures/sync-clock.mjs'

const dataSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8').then(withStyleReferenceProtocol)
const refreshSource = await readFile(new URL('../tavern-plugin/src/client/modules/session-refresh-controller.js', import.meta.url), 'utf8')
const hostChatFlowSource = await readFile(new URL('../tavern-plugin/src/client/host/chat-flow.js', import.meta.url), 'utf8')
const listSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')

function page(t) {
	const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
	const previous = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
	Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
	const roots = []
	const icon = name => () => React.createElement('svg', { 'data-icon': name })
	t.after(async () => {
		for (const root of roots) await act(async () => root.unmount())
		Object.assign(globalThis, { window: previous.window, document: previous.document, IS_REACT_ACT_ENVIRONMENT: previous.act })
		dom.window.close()
	})
	const context = vm.createContext({ React, AbortController, console, window: dom.window, document: dom.window.document,
		DshUi: {
			MarkdownText: props => React.createElement('span', { className: 'md-text' }, props.text),
			Tooltip: props => props.children,
			IconEditOutlineRegular: icon('edit'), IconBranchOutlineRegular: icon('branch'),
			IconCopyOutlineRegular: icon('copy'), IconCheckOutlineRegular: icon('check'),
			writeClipboard: async () => true
		},
		useTavernSessionMode: () => 'story', publishSessionMode: () => {}, isPlayMode: mode => mode === 'story' || mode === 'script'
	})
	vm.runInContext(refreshSource, context)
	vm.runInContext(dataSource, context)
	vm.runInContext(hostChatFlowSource, context)
	vm.runInContext(listSource, context)
	return { dom, context, roots }
}

function transcript(messages, revision = 1) {
	return projectStoryTranscript({ chat: { messages }, from: 0, to: messages.length - 1, messageCount: messages.length, revision },
		messages.map(({ role, turn, greeting }) => ({ role, turn, greeting })))
}

async function mount(p, element) {
	const root = createRoot(p.dom.window.document.querySelector('main'))
	await act(async () => root.render(element))
	p.roots.push(root)
	return root
}

const messages = [
	{ role: 'assistant', greeting: true, turn: 1, text: '开场' },
	{ role: 'user', text: '行动' },
	{ role: 'assistant', turn: 9, text: '正文' }
]

test('0.4.1 story flow separates admission, steering and queue, and keeps legacy echoes', async t => {
	const p = page(t)
	const pageData = { storyTranscript: transcript(messages), view: { mode: 'story' }, revision: 1 }
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async () => pageData })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	const legacy = [{ requestId: 'legacy', text: '旧版输入' }]
	const admitting = [{ requestId: 'a', text: '入轮' }]
	const steering = [{ id: 'b', source: { kind: 'user', rpcId: 'steer' }, content: [{ type: 'text', text: '插话' }] }]
	const inbox = { queue: [{ requestId: 'q', text: '仍在排队' }], admitting, steering }
	const render = (snapshot, props) => React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's1', renderNative: () => null, useChat: selector => selector({ legacy: {} }),
		useSession: selector => selector({ running: true, pendingSubmissions: legacy, ...snapshot }), ...props
	})
	const root = await mount(p, render({ inbox }, { admittingInputs: admitting, pendingInputs: steering }))
	const texts = () => [...p.dom.window.document.querySelectorAll('.dsh-tavern-user-bubble')].map(row => row.textContent)
	assert.deepEqual(texts(), ['行动', '入轮', '插话'])
	const waiting = p.dom.window.document.querySelector('[data-story-transition="gen-waiting"]')
	assert.ok(waiting)
	const bubbles = p.dom.window.document.querySelectorAll('.dsh-tavern-user-bubble')
	assert.ok(bubbles[1].compareDocumentPosition(waiting) & 4)
	assert.ok(waiting.compareDocumentPosition(bubbles[2]) & 4)
	await act(async () => root.render(render({ inbox: { ...inbox, admitting: [], steering: [] } })))
	assert.deepEqual(texts(), ['行动'])
	await act(async () => root.render(render({}, { pendingInputs: steering })))
	assert.deepEqual(texts(), ['行动', '旧版输入'])
})

test('宿主先空闲时，落盘信号刷新故事并挡住迟到的旧读取', async t => {
	const p = page(t)
	const signals = createSessionSignalTransport()
	p.context.tavernSessionSignals = signals
	const clock = syncClock(), createRefresh = p.context.createSessionRefreshController
	p.context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
	const earlyRead = Promise.withResolvers()
	const old = { storyTranscript: transcript(messages), view: { mode: 'story' }, revision: 1 }
	const replacement = '重新生成的长正文'.repeat(800)
	let committed = old, reads = 0, earlySignal
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async (_method, _args, _id, options) => {
		if (++reads !== 2) return committed
		earlySignal = options.signal
		return earlyRead.promise
	} })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	const flow = running => React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's1', renderNative: () => null,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running })
	})
	const root = await mount(p, flow(true))
	await act(async () => root.render(flow(false)))
	await act(async () => clock.advance(0))
	assert.equal(reads, 2, '宿主先变空闲，提前发出了读取')

	committed = { ...old, storyTranscript: transcript([...messages.slice(0, -1), { ...messages.at(-1), text: replacement }], 2), revision: 2 }
	await act(async () => {
		signals.publish('s1', { kind: 'story-regenerated', version: '2' })
		await clock.advance(0)
	})
	assert.equal(earlySignal.aborted, true, '提交信号取消还在途的旧读取')
	assert.equal(reads, 3, '正文提交后独立触发重新读取')
	await act(async () => earlyRead.resolve(old))
	assert.ok(p.dom.window.document.querySelector('[data-chat-flow-key="turn:9"]').textContent.includes(replacement))

	await act(async () => { signals.publish('s1', { kind: 'story-regenerated', version: '1' }) })
	assert.equal(reads, 3, '已经读过的旧提交无需再次刷新')
})

test('提交信号只到一次时，重读失败或读到旧版本会自动恢复', async t => {
	const p = page(t)
	const clock = syncClock(), signals = createSessionSignalTransport()
	const createRefresh = p.context.createSessionRefreshController
	p.context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
	p.context.tavernSessionSignals = signals
	let reads = 0
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async (_method, _args, _sessionId, options) => {
		reads++
		if (reads === 2) {
			assert.ok(options.signal instanceof AbortSignal)
			throw new Error('暂时断网')
		}
		const updated = reads >= 4
		const revision = updated ? 2 : 1
		const body = updated ? [...messages.slice(0, -1), { ...messages.at(-1), text: '已提交的新正文' }] : messages
		return { storyTranscript: transcript(body, revision), view: { mode: 'story' }, revision }
	} })
	const store = data.createStoryTranscriptStore()
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	await mount(p, React.createElement(feature.StoryTranscriptFlow, { store, sessionId: 's1', renderNative: () => null,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running: false }) }))
	await act(async () => {
		signals.publish('s1', { kind: 'story-regenerated', version: '2' })
		await clock.advance(0)
	})
	assert.equal(store.getSnapshot().status, 'error')
	assert.deepEqual(clock.delays(), [500])
	await act(async () => clock.advance(500))
	assert.equal(store.getSnapshot().revision, 1, '落后的响应不覆盖已显示的版本')
	assert.deepEqual(clock.delays(), [1500])
	await act(async () => clock.advance(1500))
	assert.equal(reads, 4)
	assert.equal(store.getSnapshot().revision, 2)
	assert.match(p.dom.window.document.querySelector('main').textContent, /已提交的新正文/)
	assert.deepEqual(clock.delays(), [])
})

test('回合结束与页面变更合并读取，切换会话后旧会话停止重试', async t => {
	const p = page(t)
	const clock = syncClock(), signals = createSessionSignalTransport()
	const createRefresh = p.context.createSessionRefreshController
	p.context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
	p.context.tavernSessionSignals = signals
	const requests = []
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async (_method, _args, sessionId, options) => {
		requests.push(sessionId)
		if (sessionId === 's1' && options?.signal) throw new Error('暂时断网')
		return { storyTranscript: transcript(messages), view: { mode: 'story' }, revision: 1 }
	} })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	const flow = (sessionId, running = false) => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, renderNative: () => null, useChat: selector => selector({ legacy: {} }),
		useSession: selector => selector({ running })
	})
	const root = await mount(p, flow('s1', true))
	await act(async () => root.render(flow('s1')))
	await act(async () => {
		const { window } = p.dom
		window.dispatchEvent(new window.CustomEvent('dsh-tavern-story-mutated', { detail: { sessionId: 's1' } }))
		await clock.advance(0)
	})
	assert.deepEqual(requests, ['s1', 's1'])
	assert.deepEqual(clock.delays(), [500])
	await act(async () => root.render(flow('s2')))
	assert.deepEqual(clock.delays(), [])
	await act(async () => clock.advance(10000))
	assert.deepEqual(requests, ['s1', 's1', 's2'])
})

test('打开游玩工作过程后只在对应故事楼层显示可展开的工具记录', async t => {
	const p = page(t), { context } = p
	const listeners = new Set(), requests = []
	let preference = { debugViewEnabled: false }
	const displayPreferences = {
		snapshot: () => preference,
		subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) }
	}
	const setShowProcess = value => act(async () => {
		preference = { debugViewEnabled: value }
		listeners.forEach(listener => listener())
	})
	const data = context.createTavernStoryTranscriptDataModule({ displayPreferences, rpc: async (method, args) => {
		requests.push([method, args.includeToolCalls])
		const storyTranscript = transcript(messages)
		if (args.includeToolCalls) storyTranscript.messages[2].toolCalls = [
			{ id: 'one', name: 'worldbook_grep', arguments: '{"query":"舞台"}', status: 'success', result: '<b>结果</b>' },
			{ id: 'two', name: 'read', status: 'error', result: '找不到文件' }
		]
		return { storyTranscript, view: { mode: 'story' }, revision: 1 }
	} })
	const feature = context.createTavernStoryTranscriptFeature({ dataModule: data })
	await mount(p, React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's1', renderNative: () => null,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running: false })
	}))
	const document = p.dom.window.document
	const floor = document.querySelector('[data-chat-flow-key="turn:9"]')
	assert.ok(floor.textContent.includes('正文'))
	assert.equal(document.querySelector('.dsh-tavern-story-tools'), null)
	assert.deepEqual(requests, [['getStoryTranscript', undefined]])

	await setShowProcess(true)
	const details = document.querySelector('.dsh-tavern-story-tools')
	assert.equal(document.querySelectorAll('.dsh-tavern-story-tools').length, 1)
	assert.equal(details.closest('article'), floor)
	assert.equal(details.open, false)
	details.querySelector('summary').click()
	assert.equal(details.open, true)
	assert.match(details.textContent, /worldbook_grep · 完成/)
	assert.match(details.textContent, /read · 失败/)
	assert.match(details.textContent, /<b>结果<\/b>/)
	assert.equal(details.querySelector('b'), null, '工具结果按文本显示')
	await setShowProcess(false)
	assert.equal(document.querySelector('.dsh-tavern-story-tools'), null)
	assert.equal(document.querySelector('[data-chat-flow-key="turn:9"]'), floor)
	assert.deepEqual(requests, [['getStoryTranscript', undefined], ['getStoryTranscript', true]])
})


test('故事读取不把自己的精简视图写进会话视图（舞台读的回合正文不会时有时无）', async t => {
	const p = page(t), { context } = p
	const touched = []
	// The live session view the stage reads: any write from a story read is the regression.
	context.liveTavernView = new Proxy({}, { get: (_target, name) => (...args) => { touched.push([name, args[0]]) } })
	const data = context.createTavernStoryTranscriptDataModule({ rpc: async () => ({
		storyTranscript: transcript(messages), view: { mode: 'story', replyProjections: [{ turn: 9, text: '正文' }] }, revision: 1
	}) })
	const store = data.createStoryTranscriptStore()
	await store.read('s1')
	await store.read('s1', { force: true })
	await store.read('s2')
	store.reset()
	assert.equal(store.getSnapshot().status, 'idle')
	assert.deepEqual(touched, [])
})

test('普通会话从首次读取到回退原生 ChatFlow 都保留完整历史', async t => {
	const p = page(t), { context } = p
	const data = context.createTavernStoryTranscriptDataModule({ rpc: async () => ({ storyTranscript: null, view: null, revision: 0 }) })
	const store = data.createStoryTranscriptStore()
	await store.read('plain')
	assert.equal(store.getSnapshot().status, 'empty')
	let externalOptions
	const cleanups = []
	const feature = context.createTavernStoryTranscriptFeature({ dataModule: data, externalHistoryInstaller: options => {
		externalOptions = options
		return { refresh: () => {}, dispose: () => {} }
	} })
	const ctx = {
		effect: run => { const cleanup = run(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
		get: () => ({}),
		sessions: { list: { getSnapshot: () => ({ current: 'plain' }) } }
	}
	const slots = { inject: (_name, contribute) => contribute(), register: () => () => {}, entries: () => [], subscribe: () => () => {} }
	feature.register({ ctx, slots })
	assert.equal(externalOptions.isEnabled('plain'), false, '故事列表接管前保留原生历史')
	const NativeFlow = () => React.createElement('div', { 'data-native-flow': '' }, '完整原生')
	await mount(p, React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 'plain', store: store, renderNative: NativeFlow,
		useChat: selector => selector({ legacy: { partial: null, nodes: [], runningCalls: [] } }),
		useSession: selector => selector({ running: false })
	}))
	assert.ok(p.dom.window.document.querySelector('[data-native-flow]'))
	assert.equal(externalOptions.isEnabled('plain'), false, '空故事不再裁剪原生历史')
	for (const cleanup of cleanups) cleanup()
})

test('故事列表接管后才裁剪原生历史，切换渲染器时恢复已加载的旧回合', async t => {
	const p = page(t), { context } = p
	const pending = Promise.withResolvers()
	const story = transcript([1, 2, 3].map(turn => ({ role: 'assistant', turn, text: '正文 ' + turn })))
	const data = context.createTavernStoryTranscriptDataModule({ rpc: () => pending.promise })
	const store = data.createStoryTranscriptStore()
	const nativeRows = ['正文 1', '正文 2', '正文 3']
	let visibleNativeRows = nativeRows, isEnabled
	const listeners = new Set()
	const subscribeNative = listener => { listeners.add(listener); return () => listeners.delete(listener) }
	const cleanups = []
	const feature = context.createTavernStoryTranscriptFeature({ dataModule: data, externalHistoryInstaller: options => {
		isEnabled = options.isEnabled
		return {
			refresh: id => {
				visibleNativeRows = isEnabled(id) ? nativeRows.slice(-1) : nativeRows
				for (const listener of listeners) listener()
			},
			dispose() {}
		}
	} })
	feature.register({
		ctx: { effect: run => { cleanups.push(run()) }, get: () => ({}) },
		slots: { inject: () => () => {} }
	})
	t.after(() => { for (const cleanup of cleanups) cleanup() })

	function NativeFlow() {
		const rows = React.useSyncExternalStore(subscribeNative, () => visibleNativeRows)
		return React.createElement('div', null, rows.join('、'))
	}
	const flow = React.createElement(feature.StoryTranscriptFlow, {
		store, sessionId: 's1', renderNative: NativeFlow,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running: false })
	})
	assert.equal(isEnabled('s1'), false, '原生或第三方渲染器优先时不裁剪')
	const root = await mount(p, flow)
	assert.equal(isEnabled('s1'), false, '故事历史仍在读取')
	await act(async () => pending.resolve({ storyTranscript: story, view: { mode: 'story' }, revision: 1 }))
	assert.equal(isEnabled('s1'), true)
	assert.deepEqual(visibleNativeRows, ['正文 3'])
	assert.equal(p.dom.window.document.querySelectorAll('[data-story-row]').length, 3)
	await act(async () => root.render(React.createElement(NativeFlow)))
	assert.equal(isEnabled('s1'), false)
	assert.equal(p.dom.window.document.querySelector('main').textContent, nativeRows.join('、'))
})

test('没有子槽的原生条目继续使用独立的故事注册', async t => {
	const { context } = page(t)
	const NativeFlow = () => null, inject = () => ({}), store = () => {}
	const registrations = []
	let nativeEntries = [], notify = null
	const slots = {
		inject: (_name, contribute) => contribute(),
		register: (options, component) => { registrations.push({ options, component }); return () => {} },
		entries: () => nativeEntries,
		subscribe: (_name, listener) => { notify = listener; return () => {} }
	}
	const ctx = { effect: run => run() }
	context.createTavernStoryTranscriptFeature().register({ ctx, slots })
	assert.equal(registrations.some(entry => entry.options.name === 'conversation.chat.flow'), false)
	nativeEntries = [{ component: NativeFlow, inject, store, locale: 'chat' }]
	notify()
	const flow = registrations.find(entry => entry.options.name === 'conversation.chat.flow')
	assert.equal(flow.options.priority, -1e-6)
	assert.equal(flow.options.inject, inject)
	assert.equal(flow.options.store, store)
	assert.equal(flow.options.locale, 'chat')
	assert.equal(flow.options.children, undefined)
	assert.equal(registrations.some(entry => entry.options.id === 'dsh-tavern-story-transcript-mode'), false, '不再注册楼层／原生切换按钮')
})

test('游玩 → 卡片 → 游玩保留原生条目的子槽能力', async t => {
	const p = page(t), { context } = p
	context.useTavernSessionMode = sessionId => sessionId === 'card-session' ? 'card' : 'story'
	context.TavernReasoningBox = () => null
	const story = transcript(messages)
	story.messages = story.messages.map(entry => entry.message?.role === 'assistant' && entry.message?.turn === 9
		? { ...entry, nativeTurn: 9 } : entry)
	const data = context.createTavernStoryTranscriptDataModule({ rpc: async () => ({
		storyTranscript: story, view: { mode: 'story' }, revision: 1
	}) })
	const feature = context.createTavernStoryTranscriptFeature({ dataModule: data })
	const NativeFlow = props => {
		assert.equal(props.renderNative, undefined)
		return props.renderSlot('conversation.chat.node', { text: '卡片工作台对话' })
	}
	const children = { 'conversation.chat.node': { kind: 'keyed', scope: 'session' } }
	const native = { component: NativeFlow, children }
	let entries = [native], notify, dispose
	feature.register({ ctx: { effect: run => { dispose = run() } }, slots: {
		inject: (_key, contribute) => contribute(), entries: () => entries,
		subscribe: (_key, listener) => { notify = listener; return () => {} },
		register: (options, component) => {
			const wrapper = { component, options: { priority: options.priority }, registrant: options.registrant }
			if (options.inject !== undefined) wrapper.inject = options.inject
			if (options.store !== undefined) wrapper.store = options.store
			if (options.locale !== undefined) wrapper.locale = options.locale
			entries.push(wrapper)
			return () => {
				const index = entries.indexOf(wrapper)
				if (index >= 0) entries.splice(index, 1)
			}
		}
	} })
	const activeEntry = () => entries.find(entry => entry.options?.priority === -1e-6) || entries[0]
	assert.equal(native.component, NativeFlow)
	assert.notEqual(activeEntry().component, NativeFlow)
	assert.equal(activeEntry().children, children)
	const turnTail = { closing: { finalNode: { messageId: 'm9' } } }
	const turnTailSource = { subscribe: () => () => {}, getSnapshot: () => turnTail }
	const flow = sessionId => React.createElement(activeEntry().component, {
		sessionId,
		// The host only supplies renderSlot to the entry declaring these children.
		renderSlot: activeEntry().children && ((name, owner, opts) => {
			assert.ok(activeEntry().children[name])
			return React.createElement('div', {
				'data-native-node': '',
				'data-native-kind': owner.node?.kind || (opts?.entryKey === 'turn-tail' ? 'turn-tail' : 'text')
			}, owner.text || owner.node?.key || (opts?.entryKey === 'turn-tail' ? 'turn-tail' : ''))
		}),
		useChat: selector => selector({
			legacy: {}, order: ['n1'], nodes: new Map([['n1', { key: 'n1', kind: 'compaction' }]]),
			timeline: { turns: new Map([[9, {
				turn: 9, data: { source: name => name === 'turn-tail' ? turnTailSource : null }
			}]]) }
		}),
		useSession: selector => selector({ running: false })
	})
	const root = await mount(p, flow('play-session'))
	assert.match(p.dom.window.document.querySelector('main').textContent, /正文/)
	assert.equal(p.dom.window.document.querySelector('[data-native-kind="compaction"]').textContent, 'n1')
	assert.equal(p.dom.window.document.querySelector('[data-native-kind="turn-tail"]').textContent, 'turn-tail')
	await act(async () => root.render(flow('card-session')))
	assert.equal(p.dom.window.document.querySelector('[data-native-node]').textContent, '卡片工作台对话')
	await act(async () => root.render(flow('play-session')))
	assert.match(p.dom.window.document.querySelector('main').textContent, /正文/)
	assert.equal(p.dom.window.document.querySelector('[data-native-kind="compaction"]').textContent, 'n1')
	assert.equal(p.dom.window.document.querySelector('[data-native-kind="turn-tail"]').textContent, 'turn-tail')
	const replacement = { component: NativeFlow, children }
	entries = [replacement]
	notify()
	assert.equal(native.component, NativeFlow)
	assert.equal(replacement.component, NativeFlow)
	const replacementEntry = activeEntry()
	assert.notEqual(replacementEntry.component, NativeFlow)
	assert.equal(replacementEntry.children, children)
	dispose()
	assert.equal(replacementEntry.children, undefined)
	assert.equal(replacement.component, NativeFlow)
})

test('注册生命周期安装 external-history，跟随模式与当前会话并完整卸载', async t => {
	const { context } = page(t)
	const cleanups = [], refreshes = [], installs = []
	let disposed = 0
	const uiConversation = { marker: 'ui' }
	const slots = {
		inject: (_name, contribute) => contribute(),
		register: () => () => {},
		entries: () => [],
		subscribe: () => () => {}
	}
	const ctx = {
		effect: run => { const cleanup = run(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
		get: name => name === 'uiConversation' ? uiConversation : undefined,
		sessions: { list: { getSnapshot: () => ({ current: 's1' }) } }
	}
	const feature = context.createTavernStoryTranscriptFeature({ externalHistoryInstaller: options => {
		installs.push(options)
		return { refresh: sessionId => refreshes.push(sessionId), dispose: () => { disposed++ } }
	} })
	feature.register({ ctx, slots })
	assert.equal(installs.length, 1)
	assert.equal(installs[0].uiConversation, uiConversation)
	assert.equal(installs[0].isEnabled('s1'), false)
	assert.deepEqual(refreshes, ['s1'])
	feature.mode.set(false)
	assert.equal(installs[0].isEnabled('s1'), false)
	assert.deepEqual(refreshes, ['s1', 's1'])
	for (const cleanup of cleanups) cleanup()
	assert.equal(disposed, 1)
})

test('无 tavernHelper 的写作模式在生成中等待首字阶段，经 tavern-state 信号立即刷新占位行', async t => {
	const p = page(t)
	const clock = syncClock(), signals = createSessionSignalTransport()
	const createRefresh = p.context.createSessionRefreshController
	p.context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
	p.context.tavernSessionSignals = signals

	const initialMessages = [
		{ role: 'assistant', greeting: true, turn: 1, text: '银铃响起。' },
		{ role: 'user', text: '推开旅店门' }
	]
	const withPlaceholderDamper = [
		...initialMessages,
		{
			role: 'assistant', turn: 2, text: '', placeholder: true,
			narrativeDamper: [{ mode: 'balanced', judgeMode: 'author', rulingTier: 'full_accept', leverageScore: 1.2, clampedCount: 0, clampedKeys: [], evaluatedAt: 50 }]
		}
	]
	let current = { storyTranscript: transcript(initialMessages, 1), view: { mode: 'script', tavernHelper: null, storageRevision: 1 }, revision: 1 }
	let reads = 0
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async () => {
		reads++
		return current
	} })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	await mount(p, React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's-script-1',
		renderNative: () => null,
		useChat: selector => selector({ legacy: {} }),
		useSession: selector => selector({ running: true })
	}))
	assert.equal(reads, 1)

	current = { storyTranscript: transcript(withPlaceholderDamper, 2), view: { mode: 'script', tavernHelper: null, storageRevision: 2 }, revision: 2 }
	await act(async () => {
		signals.publish('s-script-1', { kind: 'tavern-state', version: '2', snapshot: { storageRevision: 2 } })
		await clock.advance(0)
	})
	assert.equal(reads, 2, 'tavern-state 推进 storageRevision 时在生成中无 partial 也应立刻刷新占位行')
	const placeholderRow = p.dom.window.document.querySelector('[data-chat-flow-key="turn:2"]')
	assert.ok(placeholderRow, '刷新后应立刻渲染出正在生成的占位楼层')
	assert.match(placeholderRow.textContent, /正在生成/)
})

test('切换到后台已生成会话时，连续到达的 tavern-state 不会打断在途补读或触发退避等待', async t => {
	const p = page(t)
	const clock = syncClock(), signals = createSessionSignalTransport()
	const createRefresh = p.context.createSessionRefreshController
	p.context.createSessionRefreshController = options => createRefresh({ ...options, ...clock })
	p.context.tavernSessionSignals = signals

	const oldMessages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }]
	const bgReplyMessages = [
		...oldMessages,
		{ role: 'user', text: '后台行动' },
		{ role: 'assistant', turn: 2, text: '后台生成的最新楼层正文' }
	]
	let stage = 'initial'
	let switchRead = null
	const observedSignals = []
	let s1Reads = 0
	const data = p.context.createTavernStoryTranscriptDataModule({ rpc: async (_method, _args, id, options) => {
		if (id === 's2') return { storyTranscript: transcript(oldMessages, 1), view: { mode: 'story', storageRevision: 1 }, revision: 1, storySignature: 's2-1' }
		s1Reads += 1
		observedSignals.push(options?.signal)
		if (stage === 'initial') {
			return { storyTranscript: transcript(oldMessages, 1), view: { mode: 'story', storageRevision: 1 }, revision: 1, storySignature: 's1-1' }
		}
		if (stage === 'switch') {
			switchRead = Promise.withResolvers()
			return switchRead.promise
		}
		return { storyTranscript: transcript(bgReplyMessages, 4), view: { mode: 'story', storageRevision: 4 }, revision: 4, storySignature: 's1-4' }
	} })
	const store = data.createStoryTranscriptStore()
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	const flow = sessionId => React.createElement(feature.StoryTranscriptFlow, {
		store, sessionId, renderNative: () => null,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running: false })
	})

	const root = await mount(p, flow('s1'))
	assert.equal(s1Reads, 1)
	await act(async () => root.render(flow('s2')))

	// s1 在后台生成了新楼层（revision=3），随后后台结算又推进到 revision=4
	stage = 'switch'
	await act(async () => root.render(flow('s1')))
	assert.equal(s1Reads, 2, '切回 s1 时立即发出首趟补读')
	assert.ok(switchRead, '首趟补读在途')

	await act(async () => {
		signals.publish('s1', { kind: 'tavern-state', version: '3', snapshot: { storageRevision: 3 } })
		await clock.advance(0)
		signals.publish('s1', { kind: 'tavern-state', version: '4', snapshot: { storageRevision: 4 } })
		await clock.advance(0)
	})
	assert.equal(observedSignals.at(-1)?.aborted ?? false, false, '连续后台结算信号不得中断切回时的首趟正文读取')
	assert.equal(s1Reads, 2, '在途首读完成前不重复叠加请求')

	stage = 'settled'
	await act(async () => {
		switchRead.resolve({
			storyTranscript: transcript(bgReplyMessages, 3),
			view: { mode: 'story', storageRevision: 3 },
			revision: 3,
			storySignature: 's1-3'
		})
	})
	// 首趟返回即刻把后台生成的最新楼层画上屏，不等后续版本或 500ms 重试定时器
	assert.match(p.dom.window.document.querySelector('main').textContent, /后台生成的最新楼层正文/)
	assert.deepEqual(clock.delays().filter(ms => ms >= 500), [], '不得进入 500ms 错误退避')
	await act(async () => clock.advance(0))
	assert.equal(store.getSnapshot().revision, 4, '紧接 0ms 跟进到最新结算版本')
})

test('非当前会话在后台完成生成时自动预热缓存，切回首帧立即显示最新楼层', async t => {
	const p = page(t)
	const { context } = p
	const oldMessages = [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }]
	const finishedMessages = [
		...oldMessages,
		{ role: 'user', text: '后台行动' },
		{ role: 'assistant', turn: 2, text: '后台自动预热的最新楼层' }
	]
	let bgCommitted = false
	const data = context.createTavernStoryTranscriptDataModule({ rpc: async (_method, _args, id) => {
		if (id === 's-bg' && bgCommitted) {
			return { storyTranscript: transcript(finishedMessages, 2), view: { mode: 'story', storageRevision: 2 }, revision: 2, storySignature: 'bg-2' }
		}
		return { storyTranscript: transcript(oldMessages, 1), view: { mode: 'story', storageRevision: 1 }, revision: 1, storySignature: id + '-1' }
	} })
	const store = data.createStoryTranscriptStore()
	const feature = context.createTavernStoryTranscriptFeature({ dataModule: data, store })
	const listListeners = new Set()
	let listSnapshot = {
		current: 's-bg',
		byId: {
			's-bg': { id: 's-bg', running: true, retainedBy: { mainView: 1 } },
			's-fg': { id: 's-fg', running: false, retainedBy: {} }
		}
	}
	const cleanups = []
	feature.register({
		ctx: {
			effect: run => { const c = run(); if (typeof c === 'function') cleanups.push(c) },
			get: () => undefined,
			sessions: {
				list: {
					getSnapshot: () => listSnapshot,
					subscribe: fn => { listListeners.add(fn); return () => listListeners.delete(fn) }
				}
			}
		},
		slots: { inject: () => () => {}, register: () => () => {}, entries: () => [], subscribe: () => () => {} }
	})
	t.after(() => { for (const cleanup of cleanups) cleanup() })

	const flow = sessionId => React.createElement(feature.StoryTranscriptFlow, {
		store, sessionId, renderNative: () => null,
		useChat: selector => selector({ legacy: {} }), useSession: selector => selector({ running: false })
	})
	const root = await mount(p, flow('s-bg'))
	// 切到前台会话 s-fg，s-bg 留在后台继续生成
	listSnapshot = {
		current: 's-fg',
		byId: {
			's-bg': { id: 's-bg', running: true, retainedBy: {} },
			's-fg': { id: 's-fg', running: false, retainedBy: { mainView: 1 } }
		}
	}
	await act(async () => {
		for (const fn of listListeners) fn()
		root.render(flow('s-fg'))
	})
	// s-bg 在后台完成生成：落盘并翻转 running -> false
	bgCommitted = true
	listSnapshot = {
		current: 's-fg',
		byId: {
			's-bg': { id: 's-bg', running: false, retainedBy: {} },
			's-fg': { id: 's-fg', running: false, retainedBy: { mainView: 1 } }
		}
	}
	await act(async () => {
		for (const fn of listListeners) fn()
		await Promise.resolve()
		await Promise.resolve()
	})
	assert.equal(store.snapshotFor('s-bg', null).revision, 2, '未切回前缓存已自动预热到新版本')

	// 切回 s-bg 时同步首帧直接画出最新楼层，无需等待二次网络往返
	await act(async () => root.render(flow('s-bg')))
	assert.match(p.dom.window.document.querySelector('main').textContent, /后台自动预热的最新楼层/)
})

test('故事列表透传并按时间线定位 manual-compaction、compaction 与 command 节点，且响应节点状态更新', async t => {
	const p = page(t)
	const data = p.context.createTavernStoryTranscriptDataModule({
		rpc: async () => ({ storyTranscript: transcript(messages), view: { mode: 'story' }, revision: 1 })
	})
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule: data })
	const listeners = new Set()
	const nodeListeners = new Map()
	const nodesMap = new Map([
		['cmp:auto-1', { key: 'cmp:auto-1', kind: 'compaction', anchorSeq: 15, data: { summary: '更早剧情摘要' } }],
		['cmd:compact-1', { key: 'cmd:compact-1', kind: 'manual-compaction', anchorSeq: 50, data: { command: { outcome: null }, compaction: null } }],
		['cmd:ejs-1', { key: 'cmd:ejs-1', kind: 'command', anchorSeq: 55, data: { name: 'ejs', outcome: { kind: 'ok', text: '模板已刷新' } } }],
		['turn:1:user', { key: 'turn:1:user', kind: 'user', anchorSeq: 10, data: {} }]
	])
	let chatSnapshot = {
		legacy: {},
		order: ['turn:1:user', 'cmp:auto-1', 'cmd:compact-1', 'cmd:ejs-1'],
		nodes: { get: key => nodesMap.get(key) },
		timeline: {
			turns: new Map([
				[1, { turn: 1, start: { seq: 10 }, end: { seq: 12 } }],
				[9, { turn: 9, start: { seq: 20 }, end: { seq: 30 } }]
			])
		}
	}
	function useChat(selector) {
		return React.useSyncExternalStore(
			fn => { listeners.add(fn); return () => listeners.delete(fn) },
			() => selector(chatSnapshot)
		)
	}
	function useChatNode(key) {
		return React.useSyncExternalStore(
			fn => {
				let set = nodeListeners.get(key)
				if (!set) { set = new Set(); nodeListeners.set(key, set) }
				set.add(fn)
				return () => set.delete(fn)
			},
			() => nodesMap.get(key)
		)
	}
	function renderSlot(slotName, owner, opts) {
		assert.equal(slotName, 'conversation.chat.node')
		const node = owner.node
		if (opts.entryKey === 'manual-compaction') {
			const outcome = node.data.command.outcome
			const phase = outcome === null ? 'running' : outcome.kind === 'error' ? 'failed' : 'succeeded'
			return React.createElement('div', { 'data-fork-compaction': phase },
				phase === 'running' ? '正在整理较早的剧情…' : phase === 'failed' ? '这次未能整理较早的剧情。' : '已整理较早的剧情')
		}
		if (opts.entryKey === 'compaction') return React.createElement('div', { 'data-fork-compaction': 'succeeded' }, node.data.summary)
		return React.createElement('div', { 'data-command': node.data.name }, node.data.outcome.text)
	}
	const flow = React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's-compact',
		renderNative: () => null,
		useChat,
		useChatNode,
		useSession: selector => selector({ running: false }),
		renderSlot
	})
	await mount(p, flow)

	const main = p.dom.window.document.querySelector('main')
	const keys = Array.from(main.children).map(el => el.getAttribute('data-chat-flow-key'))
	assert.deepEqual(keys, ['turn:1', 'cmp:auto-1', 'index:1', 'turn:9', 'cmd:compact-1', 'cmd:ejs-1'], '自动压缩插在对应楼层后，手动压缩与命令插在最新楼层后，原生 user 节点不重复渲染')
	assert.equal(main.querySelector('[data-chat-flow-key="cmd:compact-1"]').textContent, '正在整理较早的剧情…')

	nodesMap.set('cmd:compact-1', {
		key: 'cmd:compact-1', kind: 'manual-compaction', anchorSeq: 50,
		data: { command: { outcome: { kind: 'error', text: 'failed' } }, compaction: null }
	})
	await act(async () => {
		for (const fn of nodeListeners.get('cmd:compact-1') || []) fn()
	})
	assert.equal(main.querySelector('[data-chat-flow-key="cmd:compact-1"]').textContent, '这次未能整理较早的剧情。', '命令结束时通过 useChatNode 实时更新状态')
})

test('点击压缩上下文或自动压缩进行中时，在对话末尾显示正在压缩提示，完成后消失，且不与进行中的 manual-compaction 重复', async t => {
	const p = page(t)
	const data = p.context.createTavernStoryTranscriptDataModule({
		rpc: async () => ({ storyTranscript: transcript(messages), view: { mode: 'story' }, revision: 1 })
	})
	const compactionListeners = new Set()
	let compactionState = { running: false, operation: null }
	const feature = p.context.createTavernStoryTranscriptFeature({
		dataModule: data,
		useCompactionState: () => React.useSyncExternalStore(
			fn => { compactionListeners.add(fn); return () => compactionListeners.delete(fn) },
			() => compactionState
		),
		compactionProgressTitle: op => op ? '前台：压缩中…；后台：等待中' : ''
	})
	const chatListeners = new Set()
	let chatSnapshot = { legacy: {}, order: [], nodes: new Map(), timeline: { turns: new Map() } }
	const useChat = selector => React.useSyncExternalStore(
		fn => { chatListeners.add(fn); return () => chatListeners.delete(fn) },
		() => selector(chatSnapshot)
	)
	const flow = React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 's-compact-hint',
		renderNative: () => null,
		useChat,
		useChatNode: key => chatSnapshot.nodes.get(key),
		useSession: selector => selector({ running: false }),
		renderSlot: (_slot, owner, opts) => opts.entryKey === 'manual-compaction'
			? React.createElement('div', { 'data-fork-compaction': 'running' }, '正在整理较早的剧情…')
			: null
	})
	await mount(p, flow)

	const main = p.dom.window.document.querySelector('main')
	assert.equal(main.querySelector('[data-chat-flow-kind="compaction-running"]'), null, '未压缩时不显示提示')

	compactionState = { running: true, operation: { status: 'running', foreground: { status: 'dispatching' }, background: { status: 'pending' } } }
	await act(async () => { for (const fn of compactionListeners) fn() })
	const row = main.querySelector('[data-chat-flow-kind="compaction-running"]')
	assert.ok(row, '压缩进行中时在对话里显示提示行')
	assert.equal(row.querySelector('[role="status"]').getAttribute('data-fork-compaction'), 'running')
	assert.match(row.textContent, /正在压缩对话…/)
	assert.equal(row.querySelector('.fork-compaction-text').getAttribute('title'), '前台：压缩中…；后台：等待中')

	// 若同时存在原生进行中的 manual-compaction 节点，不重复显示两条提示
	const manualNode = { key: 'cmd:compact-2', kind: 'manual-compaction', anchorSeq: 99, data: { command: { outcome: null }, compaction: null } }
	chatSnapshot = { legacy: {}, order: ['cmd:compact-2'], nodes: new Map([['cmd:compact-2', manualNode]]), timeline: { turns: new Map() } }
	await act(async () => { for (const fn of chatListeners) fn() })
	assert.equal(main.querySelector('[data-chat-flow-kind="compaction-running"]'), null, '已有进行中的 manual-compaction 节点时不重复显示')
	assert.ok(main.querySelector('[data-chat-flow-key="cmd:compact-2"]'))

	// 清除 manual-compaction 且压缩结束，提示消失
	chatSnapshot = { legacy: {}, order: [], nodes: new Map(), timeline: { turns: new Map() } }
	compactionState = { running: false, operation: { status: 'completed' } }
	await act(async () => {
		for (const fn of chatListeners) fn()
		for (const fn of compactionListeners) fn()
	})
	assert.equal(main.querySelector('[data-chat-flow-kind="compaction-running"]'), null, '压缩结束后提示消失')
})




test('切换时只用目标会话封面，无封面或图片失败时同一次等待保持同一幅插画', async t => {
	const p = page(t)
	p.dom.window.DshTavernNative = {}
	const sessions = await readFile(new URL('../tavern-plugin/src/client/runtime/host-artifacts.js', import.meta.url), 'utf8')
	vm.runInContext(sessions.slice(0, sessions.indexOf('function escapeOpeningPreviewText')), p.context)
	p.context.tavernCardImageUrl = path => '/cover/' + path
	const items = [
		{ sessionId: 'a', cardPath: 'a.json', cardName: '甲' },
		{ sessionId: 'b', cardPath: 'b.json', title: '乙' },
		{ sessionId: 'c', cardName: '丙' }
	]
	p.context.publishSessionModes(items)
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: () => new Promise(() => {}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	const flow = sessionId => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, useChat: select => select({ legacy: {} }), useSession: select => select({})
	})
	const root = await mount(p, flow('a'))
	const image = () => p.dom.window.document.querySelector('.dsh-story-vignette img')
	const failed = node => node.dispatchEvent(new p.dom.window.Event('error'))
	const old = image()
	assert.equal(old.src, '/cover/a.json')
	await act(async () => root.render(flow('b')))
	await act(async () => failed(old))
	assert.equal(image().src, '/cover/b.json')
	assert.equal(p.dom.window.document.querySelector('.dsh-tavern-story-loading strong').textContent, '乙')
	await act(async () => failed(image()))
	const art = image().src
	assert.match(art, /story-loading\/(rain|snow|lake|fire)\.webp$/)
	await act(async () => p.context.publishSessionModes(items))
	assert.equal(image().src, art)
	await act(async () => root.render(flow('c')))
	assert.match(image().src, /story-loading\//)
	await act(async () => root.render(flow('b')))
	assert.equal(image().src, '/cover/b.json')
})

test('桌面端只在等待 200ms 后渐入，正文就绪立即反向淡出，连切取消旧计时', async t => {
	const p = page(t)
	p.context.ReactDOM = { createPortal }
	const { window } = p.dom
	const main = window.document.querySelector('main')
	main.setAttribute('data-conversation-scroll', '')
	const clock = syncClock()
	window.setTimeout = clock.schedule
	window.clearTimeout = clock.cancel
	const advance = ms => act(() => clock.advance(ms))
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: () => new Promise(() => {}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	const flow = (sessionId, ready) => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, transcript: ready ? transcript(messages) : null,
		useChat: select => select({ legacy: {} }), useSession: select => select({})
	})
	const scene = () => main.querySelector('[data-story-phase]')
	const root = await mount(p, flow('cached', true))
	assert.ok(main.querySelector('.dsh-tavern-story-body'))
	assert.equal(scene(), null)
	await act(async () => root.render(flow('fast')))
	await advance(199)
	assert.equal(scene(), null)
	await act(async () => root.render(flow('fast', true)))
	await advance(300)
	assert.equal(scene(), null)
	await act(async () => root.render(flow('old')))
	await advance(150)
	await act(async () => root.render(flow('slow')))
	await advance(199)
	assert.equal(scene(), null)
	await advance(1)
	const cover = scene()
	assert.equal(cover.dataset.storyPhase, 'enter')
	await act(async () => root.render(flow('slow', true)))
	assert.ok(main.querySelector('.dsh-tavern-story-body'))
	assert.equal(scene(), cover)
	assert.equal(cover.dataset.storyPhase, 'exit')
	const end = new window.Event('transitionend', { bubbles: true })
	Object.assign(end, { propertyName: 'opacity' })
	await act(async () => cover.querySelector('span').dispatchEvent(end))
	assert.equal(scene(), cover)
	await act(async () => cover.dispatchEvent(end))
	assert.equal(scene(), null)

	await act(async () => root.render(flow('long')))
	await advance(600)
	assert.equal(scene().dataset.storyPhase, 'enter')
	await act(async () => root.render(flow('long', true)))
	assert.equal(scene().dataset.storyPhase, 'exit')
	await advance(400)
	assert.equal(scene(), null, '没有收到 transitionend 也要移除封面')
	window.document.documentElement.dataset.dshMotion = 'reduced'
	await act(async () => root.render(flow('reduced')))
	await advance(200)
	assert.ok(scene())
	await act(async () => root.render(flow('reduced', true)))
	assert.equal(scene(), null)
})

test('触屏缓存命中时正文立即挂载，首帧后交叉淡出，切换取消旧场景，减少动态效果时直接显示', async t => {
	const p = page(t)
	p.context.ReactDOM = { createPortal }
	const { window } = p.dom
	window.matchMedia = query => ({ matches: query === '(pointer: coarse)' })
	const main = window.document.querySelector('main')
	main.setAttribute('data-conversation-scroll', '')
	let frame
	window.requestAnimationFrame = fn => { frame = fn; return 1 }
	window.cancelAnimationFrame = () => { frame = undefined }
	const timers = new Map()
	window.setTimeout = (fn, ms) => { timers.set(ms, fn); return ms }
	window.clearTimeout = id => timers.delete(id)
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: async () => ({}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	const warm = sessionId => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, transcript: transcript(messages), useChat: select => select({ legacy: {} }), useSession: select => select({})
	})
	const scene = () => main.querySelector('[data-story-phase]')
	const root = await mount(p, warm('a'))
	assert.ok(main.querySelector('.dsh-tavern-story-body'))
	assert.equal(scene().dataset.storyPhase, 'show')
	frame()
	await act(async () => timers.get(360)())
	assert.equal(scene().dataset.storyPhase, 'leave')
	const old = scene()
	await act(async () => root.render(warm('b')))
	assert.equal(old.isConnected, false)
	assert.equal(timers.has(400), false)
	assert.equal(scene().dataset.storyPhase, 'show')
	frame()
	await act(async () => timers.get(360)())
	const end = new window.Event('animationend', { bubbles: true })
	Object.assign(end, { animationName: 'dsh-story-depart' })
	await act(async () => scene().dispatchEvent(end))
	assert.equal(scene(), null)
	await act(async () => root.render(warm('b')))
	assert.equal(scene(), null)
	window.document.documentElement.dataset.dshMotion = 'reduced'
	await act(async () => root.render(warm('c')))
	assert.equal(scene(), null)
	assert.ok(main.querySelector('.dsh-tavern-story-body'))
})

test('原生列表遮住热会话期间不启动已有入场计时，收到真实揭示后才从首帧开始动画', async t => {
	const p = page(t)
	p.context.ReactDOM = { createPortal }
	const { window } = p.dom
	const main = window.document.querySelector('main')
	main.setAttribute('data-conversation-scroll', '')
	window.__dshNativeStorySceneHold = 'a'
	let frame
	window.requestAnimationFrame = fn => { frame = fn; return 1 }
	window.cancelAnimationFrame = () => { frame = undefined }
	const timers = new Map()
	window.setTimeout = (fn, ms) => { timers.set(ms, fn); return ms }
	window.clearTimeout = id => timers.delete(id)
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: async () => ({}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	await mount(p, React.createElement(feature.StoryTranscriptFlow, {
		sessionId: 'a', transcript: transcript(messages), useChat: select => select({ legacy: {} }), useSession: select => select({})
	}))
	const scene = () => main.querySelector('[data-story-phase]')
	assert.equal(scene().dataset.storyPhase, 'show')
	assert.ok(main.querySelector('.dsh-tavern-story-body'))
	assert.equal(frame, undefined)
	assert.equal(timers.has(360), false)
	await act(async () => {
		window.__dshNativeStorySceneHold = null
		window.dispatchEvent(new window.Event('dsh-native-story-scene'))
	})
	assert.equal(scene().dataset.storyPhase, 'show')
	frame()
	await act(async () => timers.get(360)())
	assert.equal(scene().dataset.storyPhase, 'leave')
	const end = new window.Event('animationend', { bubbles: true })
	Object.assign(end, { animationName: 'dsh-story-depart' })
	await act(async () => scene().dispatchEvent(end))
	assert.equal(scene(), null)
	// A cached mounted target must have a fresh entrance on selecting it again.
	await act(async () => {
		window.__dshNativeStorySceneHold = 'a'
		window.dispatchEvent(new window.Event('dsh-native-story-scene'))
	})
	assert.equal(scene().dataset.storyPhase, 'show')
	assert.equal(timers.has(360), false)
})

test('故事切换首帧随客户端内置湖景，不依赖封面或插画请求完成', async () => {
	const bundle = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
	const lake = await readFile(new URL('../tavern-plugin/lib/client-assets/story-loading/lake.webp', import.meta.url))
	const background = bundle.match(/\.dsh-story-vignette\{[^}]*data:image\/webp;base64,([A-Za-z0-9+/=]+)/)
	assert.ok(background)
	assert.deepEqual(Buffer.from(background[1], 'base64'), lake)
})

test('顶层即时过渡遮罩接管当前会话时 StoryLoading 避让，正文或降级就绪后通知 markReady', async t => {
	const p = page(t)
	p.context.ReactDOM = { createPortal }
	const { window } = p.dom
	window.DshTavernNative = {}
	window.matchMedia = query => ({ matches: query === '(pointer: coarse)' })
	const main = window.document.querySelector('main')
	main.setAttribute('data-conversation-scroll', '')
	const readyCalls = []
	let covering = 'a'
	window.__dshStoryTransitionCover = {
		isCovering: id => covering === id,
		markReady: id => readyCalls.push(id),
	}
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: () => new Promise(() => {}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	const flow = (sessionId, ready) => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, transcript: ready ? transcript(messages) : null,
		useChat: select => select({ legacy: {} }), useSession: select => select({})
	})
	const root = await mount(p, flow('a', false))
	assert.equal(main.querySelector('[data-story-phase]'), null, '顶层遮罩接管期间 StoryLoading 不得叠播')
	await act(async () => root.render(flow('a', true)))
	assert.ok(main.querySelector('.dsh-tavern-story-body'), '移动端顶层遮罩接管期间正文应正常挂载不崩溃')
	assert.ok(readyCalls.includes('a'), '正文就绪后应通知顶层遮罩 markReady')
	await act(async () => {
		covering = ''
		window.dispatchEvent(new window.Event('dsh-story-transition-change'))
	})
	assert.equal(main.querySelector('[data-story-phase]'), null, '顶层遮罩撤出后 StoryLoading 不得二次弹出')
	assert.ok(main.querySelector('.dsh-tavern-story-body'), '顶层遮罩撤出后正文仍完整保留')
})

test('顶层遮罩撤出后仅 isHandled 为真时，晚挂载的 StoryLoading 仍保持避让', async t => {
	const p = page(t)
	p.context.ReactDOM = { createPortal }
	const { window } = p.dom
	window.DshTavernNative = {}
	window.matchMedia = query => ({ matches: query === '(pointer: coarse)' })
	const main = window.document.querySelector('main')
	main.setAttribute('data-conversation-scroll', '')
	window.__dshStoryTransitionCover = {
		isCovering: () => false,
		isHandled: id => id === 'a',
		markReady: () => {},
	}
	const dataModule = p.context.createTavernStoryTranscriptDataModule({ rpc: () => new Promise(() => {}) })
	const feature = p.context.createTavernStoryTranscriptFeature({ dataModule })
	const flow = (sessionId, ready) => React.createElement(feature.StoryTranscriptFlow, {
		sessionId, transcript: ready ? transcript(messages) : null,
		useChat: select => select({ legacy: {} }), useSession: select => select({})
	})
	const root = await mount(p, flow('a', false))
	assert.equal(main.querySelector('[data-story-phase]'), null, 'isHandled 为真时 StoryLoading 不得二次弹出')
	await act(async () => root.render(flow('a', true)))
	assert.equal(main.querySelector('[data-story-phase]'), null, '正文就绪后仍不得弹出第二套加载动画')
	assert.ok(main.querySelector('.dsh-tavern-story-body'), '正文应正常挂载')
})
