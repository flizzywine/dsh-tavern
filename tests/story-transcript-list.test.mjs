import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inlineFieldScript } from './fixtures/browser-react.mjs'
import { withStyleReferenceProtocol } from './helpers/style-reference-source.mjs'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { JSDOM } from 'jsdom'

import { projectStoryTranscript } from '../tavern-plugin/lib/domain/story-transcript.js'
import { pruneSupersededTailPlayerInputs } from '../tavern-plugin/lib/domain/rollback-surface.js'

const dataSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8').then(withStyleReferenceProtocol)
const refreshSource = await readFile(new URL('../tavern-plugin/src/client/modules/session-refresh-controller.js', import.meta.url), 'utf8')
const reasoningBoxSource = await readFile(new URL('../tavern-plugin/src/client/ui/reasoning-box.js', import.meta.url), 'utf8')
const listSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
const messageFrameSource = await readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
const messageFrameProjectionSlice = messageFrameSource.slice(
	messageFrameSource.indexOf('function htmlPartHasPresentation('),
	messageFrameSource.indexOf('function renderTavernAssistantBlocks(')
)
const deletionSource = await readFile(new URL('../tavern-plugin/src/client/features/message-deletion.js', import.meta.url), 'utf8')
const playControlsSource = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
const controls = await inlineFieldScript()
const turnActionsSource = await readFile(new URL('../tavern-plugin/src/client/turn-actions.js', import.meta.url), 'utf8')

// 一个页面 DOM + 两个 @include 片段共用同一个 factory 作用域（data 先、list 后）。
function createPage(t, extra) {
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
	const context = vm.createContext(Object.assign({
		React, AbortController, console,
		window: dom.window, document: dom.window.document, CustomEvent: dom.window.CustomEvent,
		// 宿主 Markdown 原语的替身：记录文本，证明正文走 Markdown 而不是纯文本 <pre>。
		DshUi: {
			MarkdownText: function (props) { return React.createElement('span', { className: 'md-text' }, 'MD[' + props.text + ']') },
			Tooltip: props => props.children,
			IconEditOutlineRegular: icon('edit'), IconBranchOutlineRegular: icon('branch'),
			IconCopyOutlineRegular: icon('copy'), IconCheckOutlineRegular: icon('check'),
			writeClipboard: async text => { dom.window.__copiedText = text; return true }
		},
		tavernProjectionForTurn: (view, turn) => {
			const projection = view?.replyProjections?.findLast(item => Number(item.turn) === Number(turn))
			return [1, 2].includes(Number(projection?.version)) ? projection : null
		},
		tavernLatestProjectionTurn: view => (view && Array.isArray(view.replyProjections) ? view.replyProjections : []).reduce((latest, item) => Math.max(latest, Number(item.turn) || 0), 0)
	}, extra || {}))
	vm.runInContext(refreshSource, context)
	vm.runInContext(dataSource, context)
	if (extra && extra.enableStoryDeletion) {
		vm.runInContext(deletionSource, context)
		vm.runInContext('globalThis.__storyMessageDeletion = messageDeletionFeature', context)
	}
	vm.runInContext(reasoningBoxSource + listSource, context)
	return { dom, context, roots }
}

const story = (messages, revision = 7) => projectStoryTranscript({
	chat: { messages },
	from: 0,
	to: messages.length - 1,
	messageCount: messages.length,
	revision
})

const MESSAGES = [
	{ role: 'assistant', greeting: true, turn: 1, text: '开场正文' },
	{ role: 'user', text: '行动一' },
	{ role: 'assistant', turn: 1, text: '重复 turn 的正文' },
	{ role: 'assistant', turn: 5, text: '跳号正文' },
	{ role: 'user', text: '行动二' },
	{ role: 'assistant', turn: 2, text: '倒退正文' }
]

async function mount(page, element) {
	const root = createRoot(page.dom.window.document.querySelector('main'))
	await act(async () => root.render(element))
	page.roots.push(root)
	return root
}

test('楼层操作用故事正文和稳定轮次，回退提交确认过的消息 UID', async t => {
	const calls = []
	const button = (label, value) => React.createElement('button', { 'aria-label': label }, value)
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view }),
		tavernMvuReceiptForTurn: (_view, turn) => turn === 12 ? { status: 'updated' } : null,
		useTavernConfirm: () => async text => { calls.push(text); return true },
		rpc: async (method, args, sessionId) => {
			calls.push({ method, ...args, sessionId })
			return method === 'getBodyEdit' ? { edit: { messageUid: args.messageUid, parts: [{ kind: 'text', text: args.text }] } } : {}
		},
		bodyPortal: element => createPortal(element, document.body),
		TavernRollbackAction: () => button('回退本轮'), TavernUndoRollbackAction: () => null, CandidateAction: () => null,
		historyProjection: { rolledBack() {} },
		setCandidatePanel() {}, setRegenPanel() {}, setCandidateGuidePanel() {},
		notifyTavernDataChanged() {},
		liveTavernView: { setView() {}, invalidate() {} }, tavernCoordination: { invalidate() {} }
	})
	const view = { mode: 'story', canRollback: true, rollbackTargetTurn: 19, settlementTurn: 12 }
	const saved = story([
		{ role: 'assistant', turn: 2, text: '重号正文甲' },
		{ role: 'assistant', turn: 2, text: '重号正文乙' },
		{ role: 'assistant', turn: 12, text: '可回退的正文', messageUid: 'story-12' },
		{ role: 'assistant', turn: 19, text: '最新正文' },
		{ role: 'user', text: '玩家输入' }
	])
	page.context.ReactDOM = { createPortal }
	const menus = vm.runInContext(controls + '\n'
		+ turnActionsSource.slice(turnActionsSource.indexOf('function TurnMenu('), turnActionsSource.indexOf('const compactionRuns'))
		+ '\n({ LatestReplyActions })', page.context)
	const rollback = vm.runInContext(playControlsSource.slice(
		playControlsSource.indexOf('function TavernRollbackToTurnButton('),
		playControlsSource.indexOf('const bodyEditPanel =')
	) + '\nTavernRollbackToTurnButton', page.context)
	const feature = page.context.createTavernStoryTranscriptFeature({
		replyActions: {
			Illustrate: props => button('配图', props.turn),
			Receipt: props => button('变量结算', props.storyTurn),
			Latest: menus.LatestReplyActions,
			RollbackTo: rollback,
			IllustrationDraft: () => null, PluginActions: () => null
		}
	})
	await mount(page, React.createElement(feature.StoryTranscriptList, { sessionId: 'game', transcript: saved, view, host: {} }))
	const document = page.dom.window.document
	const [duplicate, , historical, latest, user] = document.querySelectorAll('[data-story-row]')
	const action = (row, label) => row.querySelector('button[aria-label="' + label + '"]')
	// 有声书 (the 顶栏 speaker) reads the story; a reply has no 🔊 of its own (owner 11-18)
	assert.equal(duplicate.querySelector('[data-fork-turn="speech"]'), null)
	assert.equal(action(duplicate, '配图'), null)
	assert.equal(action(duplicate, '回退到这一轮'), null)
	assert.equal(action(historical, '配图').textContent, '12')
	assert.equal(action(historical, '变量结算').textContent, '12')
	assert.equal(action(historical, '更多'), null, '历史楼层的编辑已有独立按钮')
	assert.ok(action(latest, '更多'))
	assert.equal(action(latest, '回退到这一轮'), null)
	await act(async () => action(historical, '回退到这一轮').click())
	assert.match(calls[0], /回退到第 3 楼/)
	assert.deepEqual(calls[1], { method: 'rollbackToTurn', turn: 12, messageUid: 'story-12', sessionId: 'game' })
	let openedEdit
	page.dom.window.addEventListener('dsh-tavern-open-body-edit', event => { openedEdit = event.detail }, { once: true })
	await act(async () => action(historical, '编辑正文').click())
	assert.equal(document.querySelector('.fork-turn-menu'), null)
	assert.deepEqual(calls[2], { method: 'getBodyEdit', role: 'assistant', messageIndex: 2, revision: 7, messageUid: 'story-12', text: '可回退的正文', sessionId: 'game' })
	assert.equal(openedEdit.texts[0], '可回退的正文')
	await act(async () => action(latest, '更多').click())
	const latestMenu = Array.from(document.querySelectorAll('.fork-turn-menu')).find(menu => menu.querySelector('[aria-label="回退本轮"]'))
	assert.equal(latestMenu?.querySelector('[role="menuitem"]')?.textContent, '编辑正文')
	assert.equal(document.activeElement, latestMenu.querySelector('[role="menuitem"]'))
	const escape = isComposing => document.activeElement.dispatchEvent(new page.dom.window.KeyboardEvent('keydown',
		{ key: 'Escape', bubbles: true, cancelable: true, isComposing }))
	await act(async () => escape(true))
	assert.ok(latestMenu.isConnected, '输入法的 Escape 不关闭菜单')
	await act(async () => escape(false))
	assert.equal(document.activeElement, action(latest, '更多'))
	assert.equal(latestMenu.isConnected, false)
})

test('mod floor parts lead each story floor before its text and read the round by its DSH turn', async t => {
	const part = props => React.createElement('i', { className: 'mod-floor', 'data-native': String(props.nativeTurn) })
	const page = createPage(t, {
		tavernModClients: { input: () => null, slot: name => name === 'floor' ? [{ modId: 'dsh.x', label: 'X', value: part }] : [] },
		tavernStageBoundary: (label, element) => element,
		tavernDshTurnForStoryTurn: (view, turn) => Number(view.regeneratedDshTurns[String(turn)]) || turn
	})
	const transcript = story([{ role: 'assistant', greeting: true, turn: 1, text: '开场' }, { role: 'user', text: '行动' }, { role: 'assistant', turn: 2, text: '重生成后的正文' }])
	const feature = page.context.createTavernStoryTranscriptFeature()
	await mount(page, React.createElement(feature.StoryTranscriptList, { transcript, useChat: () => null, view: { regeneratedDshTurns: { 2: 7 } } }))
	const rows = [...page.dom.window.document.querySelectorAll('[data-story-row]')]
	assert.deepEqual(rows.map(row => [...row.querySelectorAll('.mod-floor')].map(node => node.getAttribute('data-native'))), [['1'], [], ['7']])
	const floor = rows[2].querySelector('.mod-floor')
	assert.ok(floor.compareDocumentPosition(rows[2].querySelector('.dsh-tavern-story-body')) & page.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'the part precedes the story text')
})

test('故事和原生楼层共用正文版本导航，按消息提交并保护忙碌和失败状态', async t => {
	const calls = [], events = [], errors = []
	let finish
	let view = { mode: 'story', latestReplyVersion: { count: 3, swipeId: 1, turn: 19, messageUid: 'uid:19' } }
	const page = createPage(t, {
		useLiveTavernView: () => ({ view }),
		rpc: (method, args, sessionId) => {
			calls.push({ method, ...args, sessionId })
			return new Promise((resolve, reject) => { finish = { resolve, reject } })
		},
		liveTavernView: {
			setView(id, value) { events.push(['view', id, value]) },
			invalidate(id) { events.push(['invalidate', id]) }
		},
		tavernStoryInputChanged: (_, id) => events.push(['changed', id]),
		tavernErrorHub: { report(label, error) { errors.push([label, error.message]) }, resolve() {} }
	})
	const doc = page.dom.window.document
	page.dom.window.addEventListener('dsh-tavern-story-mutated', e => events.push(['mutated', e.detail.sessionId]))
	const saved = story([
		{ role: 'assistant', turn: 10, text: '上一轮', messageUid: 'uid:10' },
		{ role: 'assistant', turn: 19, text: '当前轮', messageUid: 'uid:19' }
	])
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const list = () => React.createElement(feature.StoryTranscriptList, { sessionId: 'story', transcript: saved, view })
	const root = await mount(page, list())
	const nav = () => doc.querySelector('.dsh-tavern-reply-version-nav')
	const arrows = () => [...nav().querySelectorAll('button')]
	const disabled = () => arrows().map(button => button.disabled)
	assert.equal(doc.querySelectorAll('.dsh-tavern-reply-version-nav').length, 1)
	assert.equal(nav().closest('[data-story-row]').dataset.rowKey, 'turn:19')
	assert.equal(nav().getAttribute('aria-label'), '正文版本 2/3')
	assert.deepEqual(arrows().map(button => button.title), ['上一版正文', '下一版正文'])
	await act(async () => arrows()[1].click())
	assert.deepEqual(disabled(), [true, true])
	await act(async () => arrows()[0].click())
	assert.deepEqual(calls, [{ method: 'switchReplyVersion', sessionId: 'story', swipeId: 2, turn: 19, messageUid: 'uid:19' }])
	await act(async () => finish.resolve({ view: 'v3' }))
	assert.deepEqual(events, [['view','story','v3'], ['mutated','story'], ['invalidate','story'], ['changed','story']])
	view = { ...view, regenInProgress: true }
	await act(async () => root.render(list()))
	assert.deepEqual(disabled(), [true, true])
	const native = vm.runInContext(turnActionsSource.slice(turnActionsSource.indexOf('function LatestReplyVersionNav('),
		turnActionsSource.indexOf('function LatestReplyActions(')) + '\nLatestReplyVersionNav', page.context)
	const render = () => act(async () => root.render(React.createElement(native, { sessionId: 'host' })))
	await render()
	assert.deepEqual(disabled(), [true, true])
	view.regenInProgress = false
	view.latestReplyVersion.swipeId = 0
	await render()
	assert.deepEqual(disabled(), [true, false])
	events.length = 0
	await act(async () => arrows()[1].click())
	assert.deepEqual(calls[1], { method: 'switchReplyVersion', sessionId: 'host', swipeId: 1, turn: 19, messageUid: 'uid:19' })
	await act(async () => finish.reject(new Error('无法切换')))
	assert.deepEqual(errors, [['切换正文版本', '无法切换']])
	assert.deepEqual(events, [['invalidate','host'], ['changed','host']])
	assert.equal(nav().textContent, '1/3')
	assert.deepEqual(disabled(), [true, false])
	view.latestReplyVersion.swipeId = 2
	await render()
	assert.deepEqual(disabled(), [false, true])
	view.latestReplyVersion.count = 1
	await render()
	assert.equal(nav(), null)
})

test('故事楼层保留受信任脚本层、开场脚本挂载、正文下方状态栏与长历史旧楼层投影回退', async t => {
	const receivedOptions = []
	let legacyMounted = 0
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view: liveWindowView }),
		mountTavernLegacyMessage: ({ node }) => {
			legacyMounted++
			node.textContent = 'legacy-mounted'
			return () => {}
		},
		TavernPersistentStatusRuntime: props => React.createElement('div', { 'data-inline-status': props.panels }, props.sessionId),
		TavernMessageFrame: props => React.createElement('div', { 'data-user-template': props.partIndex }, props.content)
	})
	const saved = story([
		{ role: 'assistant', greeting: true, turn: 1, text: '开场原文' },
		{ role: 'user', text: '原始输入' },
		{ role: 'assistant', turn: 2, text: '第二楼原文' },
		{ role: 'assistant', turn: 50, text: '最新楼原文' }
	], 10)
	// storyView 覆盖当前读取的旧楼层 turn 2；liveWindowView 只包含最近窗口 turn 50。
	const storyView = {
		mode: 'story',
		statusBarPlacement: 'body',
		tavernRuntimePolicy: { trustedCardMode: true },
		tavernHelper: { stateRevision: 10, messages: [{ message_id: 0, role: 'assistant', message: '开场完整脚本源' }] },
		inputTemplateDisplays: { '2': '<b>模板化玩家输入</b>' },
		replyProjections: [
			{ version: 2, turn: 1, mode: 'markdown', text: '开场正则投影' },
			{ version: 2, turn: 2, mode: 'html', text: '<div>旧楼层人物卡面板</div>' },
			{ version: 2, turn: 50, mode: 'markdown', text: '最新楼投影' }
		]
	}
	const liveWindowView = {
		mode: 'story',
		statusBarPlacement: 'body',
		historyWindow: { onDemand: true, from: 40, to: 50, messageCount: 51, revision: 10 },
		tavernRuntimePolicy: { trustedCardMode: true },
		tavernHelper: { stateRevision: 10, messages: [{ message_id: 0, role: 'assistant', message: '开场完整脚本源' }] },
		replyProjections: [
			{ version: 2, turn: 50, mode: 'markdown', text: '最新楼窗口投影' }
		]
	}
	const feature = page.context.createTavernStoryTranscriptFeature({
		renderProjection: (projection, options) => {
			receivedOptions.push({ turn: options.turn, mode: projection.mode, text: projection.text, scriptLayer: options.scriptLayer, eagerFrame: options.eagerFrame })
			return React.createElement('div', { 'data-rendered-turn': String(options.turn), 'data-mode': projection.mode }, projection.text)
		}
	})
	await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view: storyView, sessionId: 's-switch'
	}))
	const doc = page.dom.window.document
	assert.equal(legacyMounted, 1, '受信任模式开场楼层应挂载 legacy greeting 容器')
	assert.equal(doc.querySelector('[data-user-template="user-template"]')?.textContent, '<b>模板化玩家输入</b>', '玩家输入模板应渲染')
	assert.equal(doc.querySelector('[data-rendered-turn="2"]')?.getAttribute('data-mode'), 'html', '超出 liveView 窗口的旧楼层应回退使用 storyView 的完整 HTML 投影而非退回纯文本')
	assert.equal(doc.querySelector('[data-rendered-turn="50"]')?.textContent, '最新楼窗口投影')
	assert.equal(JSON.stringify(receivedOptions.map(item => item.scriptLayer)), JSON.stringify([
		{ sessionId: 's-switch', messageId: 0 },
		{ sessionId: 's-switch', messageId: 2 },
		{ sessionId: 's-switch', messageId: 3 }
	]), '每层正文应传递绝对 messageId 供 retrieveDisplayedMessage 脚本改写')
	const inlineStatuses = doc.querySelectorAll('[data-inline-status="status"]')
	assert.equal(inlineStatuses.length, 1, 'statusBarPlacement=body 时仅在最新楼层下方渲染状态栏')
	assert.equal(inlineStatuses[0].closest('article')?.getAttribute('data-row-key'), 'turn:50')
})


test('流式显示思维链在已提交楼层随 useChat 恢复多步思维链', async t => {
	const page = createPage(t)
	page.context.useTavernReasoningStreamEnabled = () => true
	const turnSteps = [
		{ data: { get: key => (key === 'assistant-step' ? { blocks: [{ kind: 'reasoning', text: '第一段推理' }, { kind: 'tool-call', name: 'tavern_state' }] } : null) } },
		{ data: { get: key => (key === 'assistant-step' ? { blocks: [{ kind: 'reasoning', text: '第二段推理' }, { kind: 'text', text: '已提交正文' }] } : null) } }
	]
	const host = {
		useChat: selector => selector({
			timeline: { turns: new Map([[11, { status: 'closed', steps: turnSteps }]]) }
		})
	}
	const React = page.context.React
	const feature = page.context.createTavernStoryTranscriptFeature({
		renderProjection: projection => React.createElement('div', { className: 'test-proj' }, projection.text)
	})
	const committed = story([
		{ role: 'user', text: '玩家发言' },
		{ role: 'assistant', turn: 1, text: '已提交正文' }
	], 2)
	committed.messages[1].nativeTurn = 11
	await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: committed, view: { mode: 'story' }, sessionId: 's-reasoning-toggle-on', host
	}))
	const doc = page.dom.window.document
	const box = doc.querySelector('details.dsh-tavern-stream-reasoning')
	assert.ok(box, '已提交楼层应通过 nativeTurn 汇总展示思维链')
	assert.equal(box.open, false, '已提交楼层默认收起')
	assert.ok(box.textContent.includes('第一段推理') && box.textContent.includes('第二段推理'))
})

test('流式思考超过折叠框高度时自动滚到底部，上翻阅读时暂停跟随、回到底部后恢复', async t => {
	const page = createPage(t)
	page.context.useTavernReasoningStreamEnabled = () => true
	const feature = page.context.createTavernStoryTranscriptFeature({
		renderProjection: projection => React.createElement('div', { className: 'test-proj' }, projection.text)
	})
	const pending = story([
		{ role: 'user', text: '玩家行动' },
		{ role: 'assistant', turn: 1, placeholder: true, text: '' }
	], 1)
	const element = (partial, running = true) => React.createElement(feature.StoryTranscriptList, {
		transcript: pending, partial, running, view: { mode: 'story' }, sessionId: 's-reasoning-scroll'
	})
	const root = await mount(page, element({ turn: 1, step: 0, blocks: [{ kind: 'reasoning', text: '第一段' }] }))
	const pre = page.dom.window.document.querySelector('details.dsh-tavern-stream-reasoning pre')
	assert.ok(pre)
	let scrollHeight = 520
	const clientHeight = 200
	let scrollTop = 0
	Object.defineProperty(pre, 'clientHeight', { configurable: true, get: () => clientHeight })
	Object.defineProperty(pre, 'scrollHeight', { configurable: true, get: () => scrollHeight })
	Object.defineProperty(pre, 'scrollTop', {
		configurable: true,
		get: () => scrollTop,
		set(value) { scrollTop = Math.max(0, Math.min(Math.max(0, scrollHeight - clientHeight), Number(value) || 0)) }
	})

	await act(async () => root.render(element({ turn: 1, step: 0, blocks: [{ kind: 'reasoning', text: '第一段\n第二段' }] })))
	assert.equal(scrollTop, 320, '流式新增思考内容时应自动滚到底部')

	// 模拟用户手动向上滚动查看前文
	scrollTop = 60
	await act(async () => {
		pre.dispatchEvent(new page.dom.window.Event('scroll'))
	})
	scrollHeight = 680
	await act(async () => root.render(element({ turn: 1, step: 0, blocks: [{ kind: 'reasoning', text: '第一段\n第二段\n第三段' }] })))
	assert.equal(scrollTop, 60, '用户手动上翻后不得强制拉回底部')

	// 模拟用户拉回底部后恢复自动跟随
	scrollTop = 475
	await act(async () => {
		pre.dispatchEvent(new page.dom.window.Event('scroll'))
	})
	scrollHeight = 820
	await act(async () => root.render(element({ turn: 1, step: 0, blocks: [{ kind: 'reasoning', text: '第一段\n第二段\n第三段\n第四段' }] })))
	assert.equal(scrollTop, 620, '用户回到底部后应恢复自动滚动')

	// 未回到底部时进入工具步收起，再进入下一步思考应重新恢复自动跟随
	scrollTop = 100
	await act(async () => {
		pre.dispatchEvent(new page.dom.window.Event('scroll'))
	})
	await act(async () => root.render(element({ turn: 1, step: 0, blocks: [{ kind: 'reasoning', text: '第一段\n第二段\n第三段\n第四段' }, { kind: 'tool-call', name: 'tavern_state' }] })))
	scrollHeight = 960
	await act(async () => root.render(element({ turn: 1, step: 1, blocks: [{ kind: 'reasoning', text: '第二步继续思考' }] })))
	assert.equal(scrollTop, 760, '新一步思考重新展开时应自动滚到最新位置')
})

test('收起旧楼层时按展示正文估算高度（忽略超大 HTML 面板体积），并封顶 32000px', async t => {
	class ObserverStub { observe() {} unobserve() {} disconnect() {} }
	const page = createPage(t, {
		IntersectionObserver: ObserverStub,
		ResizeObserver: ObserverStub
	})
	const bigHtml = '<div>' + 'x'.repeat(500000) + '</div>'
	const view = {
		mode: 'story',
		replyProjections: [
			{ version: 2, turn: 1, parts: [{ kind: 'markdown', text: '二十个字的正文内容示例展示' }, { kind: 'html', html: bigHtml }] }
		]
	}
	const feature = page.context.createTavernStoryTranscriptFeature({
		renderProjection: projection => React.createElement('div', { className: 'test-proj' }, projection.text)
	})
	const saved = story([
		{ role: 'assistant', turn: 1, text: '二十个字的正文内容示例展示\n' + bigHtml },
		{ role: 'assistant', turn: 2, text: '正'.repeat(50000) },
		{ role: 'assistant', turn: 3, text: '倒数第二楼' },
		{ role: 'assistant', turn: 4, text: '最新一楼' }
	], 10)
	await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view, sessionId: 's-held-height'
	}))
	const held = [...page.dom.window.document.querySelectorAll('article[data-story-held]')]
	assert.equal(held.length, 2, '前两层旧楼层应处于收起占位状态')
	assert.equal(held[0].style.height, '320px', 'HTML 面板按 200 字估算，不把 500KB HTML 算入高度')
	assert.equal(held[1].style.height, '32000px', '超长纯正文楼层估算高度应封顶 32000px')
})

test('没有 parts 的 html 和旧版 rich 楼层都按 200 字估算高度', async t => {
	class ObserverStub { observe() {} unobserve() {} disconnect() {} }
	const page = createPage(t, {
		IntersectionObserver: ObserverStub,
		ResizeObserver: ObserverStub
	})
	const bigHtml = '<section>' + 'x'.repeat(400000) + '</section>'
	const view = {
		mode: 'story',
		replyProjections: [
			{ version: 2, turn: 1, mode: 'html', text: bigHtml },
			{ version: 1, turn: 2, mode: 'rich', text: bigHtml }
		]
	}
	const feature = page.context.createTavernStoryTranscriptFeature({
		renderProjection: projection => React.createElement('div', { className: 'test-proj' }, projection.text)
	})
	const saved = story([
		{ role: 'assistant', turn: 1, text: bigHtml },
		{ role: 'assistant', turn: 2, text: bigHtml },
		{ role: 'assistant', turn: 3, text: '倒数第二楼' },
		{ role: 'assistant', turn: 4, text: '最新一楼' }
	], 11)
	await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view, sessionId: 's-held-html-mode'
	}))
	const held = [...page.dom.window.document.querySelectorAll('article[data-story-held]')]
	assert.deepEqual(held.map(row => row.style.height), ['300px', '300px'])
})

test('收起旧楼层后收到更新的状态栏时，按实际渲染所用的内容重估', async t => {
	class ObserverStub { observe() {} unobserve() {} disconnect() {} }
	let liveView = null
	const page = createPage(t, {
		IntersectionObserver: ObserverStub,
		ResizeObserver: ObserverStub,
		useLiveTavernView: () => ({ view: liveView })
	})
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const view = { mode: 'story' }
	const saved = story([
		{ role: 'assistant', turn: 1, text: '旧正文' },
		{ role: 'assistant', turn: 2, text: '倒数第二楼' },
		{ role: 'assistant', turn: 3, text: '最新一楼' }
	], 11)
	const element = () => React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view, sessionId: 's-held-live-html'
	})
	const root = await mount(page, element())
	const heldHeight = () => page.dom.window.document.querySelector('article[data-story-held]').style.height
	assert.equal(heldHeight(), '120px')
	liveView = {
		mode: 'story', storageRevision: 12,
		replyProjections: [{ version: 2, turn: 1, mode: 'html', text: '<section>' + 'x'.repeat(400000) + '</section>' }]
	}
	await act(async () => root.render(element()))
	assert.equal(heldHeight(), '300px')
})

test('收起旧楼层时使用可见正文，忽略消息里原始 HTML 的字数', async t => {
	class ObserverStub { observe() {} unobserve() {} disconnect() {} }
	const page = createPage(t, { IntersectionObserver: ObserverStub, ResizeObserver: ObserverStub })
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const saved = story([
		{ role: 'assistant', turn: 1, text: '<section>' + 'x'.repeat(400000) + '</section>', displayText: '短正文' },
		{ role: 'assistant', turn: 2, text: '倒数第二楼' },
		{ role: 'assistant', turn: 3, text: '最新一楼' }
	], 11)
	await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view: { mode: 'story' }, sessionId: 's-held-display-text'
	}))
	assert.equal(page.dom.window.document.querySelector('article[data-story-held]').style.height, '120px')
})

test('受信任模式下流式结束原地激活脚本层，正文节点不卸载重挂载', async t => {
	let markdownMounts = 0
	let scriptLayerMounts = 0
	function TrackedBubbleMarkdown(props) {
		React.useEffect(() => { markdownMounts += 1 }, [])
		return React.createElement('div', { className: 'tracked-md', 'data-streaming': String(Boolean(props.streaming)) }, props.text)
	}
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		galParagraphCount: text => String(text || '').split(/\n\n+/).filter(Boolean).length,
		bubblePublicationType: () => TrackedBubbleMarkdown,
		parseTavernInlineFragment: () => null,
		mountTavernScriptLayer: () => { scriptLayerMounts += 1; return () => {} },
		installTavernTextColors: () => ({ dispose() {} }),
		findTavernQuoteRanges: () => [],
		TavernMessageFrame: props => React.createElement('div', { className: 'fake-frame' }, props.content)
	})
	vm.runInContext(messageFrameProjectionSlice, page.context)
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const view = { mode: 'story', tavernRuntimePolicy: { trustedCardMode: true } }
	const placeholderTranscript = story([
		{ role: 'user', text: '推开门' },
		{ role: 'assistant', turn: 2, placeholder: true, text: '', messageUid: 'uid-2' }
	], 11)
	const committedTranscript = story([
		{ role: 'user', text: '推开门' },
		{ role: 'assistant', turn: 2, text: '风雪扑面而来。', messageUid: 'uid-2' }
	], 12)
	const committedView = {
		...view,
		replyProjections: [{ version: 2, turn: 2, mode: 'markdown', text: '风雪扑面而来。' }]
	}
	const root = await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: placeholderTranscript,
		partial: { turn: 2, step: 0, blocks: [{ kind: 'text', text: '风雪扑面而来。' }] },
		running: true,
		view,
		sessionId: 's-no-remount'
	}))
	const doc = page.dom.window.document
	const mdBefore = doc.querySelector('.tracked-md')
	assert.ok(mdBefore)
	assert.equal(mdBefore.textContent, '风雪扑面而来。')
	assert.equal(markdownMounts, 1)
	assert.equal(scriptLayerMounts, 0, '流式期间不应激活脚本克隆层')
	assert.equal(doc.querySelector('[data-dsh-script-layer]'), null)

	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: committedTranscript,
		partial: null,
		running: false,
		view: committedView,
		sessionId: 's-no-remount'
	})))
	const mdAfter = doc.querySelector('.tracked-md')
	assert.equal(mdAfter, mdBefore, '流式结束激活脚本层时应原地复用同一正文 DOM 节点')
	assert.equal(markdownMounts, 1, '正文组件不应卸载重挂载')
	assert.equal(scriptLayerMounts, 1, '流式结束后应就地挂载脚本层')
	assert.ok(doc.querySelector('[data-dsh-script-layer]'))
})

test('流式原文切换为异步 HTML 卡片时先保留原文可见，待 iframe 就绪后再无缝切换且不二次挂载', async t => {
	let markdownMounts = 0
	let frameMounts = 0
	let triggerFrameReady = null
	function TrackedBubbleMarkdown(props) {
		React.useEffect(() => { markdownMounts += 1 }, [])
		return React.createElement('div', { className: 'tracked-md' }, props.text)
	}
	function DeferredMessageFrame(props) {
		React.useEffect(() => {
			frameMounts += 1
			triggerFrameReady = props.onReady
		}, [])
		return React.createElement('div', { className: 'deferred-html-frame' }, props.content)
	}
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		galParagraphCount: text => String(text || '').split(/\n\n+/).filter(Boolean).length,
		bubblePublicationType: () => TrackedBubbleMarkdown,
		parseTavernInlineFragment: () => null,
		mountTavernScriptLayer: () => () => {},
		installTavernTextColors: () => ({ dispose() {} }),
		findTavernQuoteRanges: () => [],
		TavernMessageFrame: DeferredMessageFrame
	})
	vm.runInContext(messageFrameProjectionSlice, page.context)
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const view = { mode: 'story', tavernRuntimePolicy: { trustedCardMode: true } }
	const placeholderTranscript = story([
		{ role: 'user', text: '查看信件' },
		{ role: 'assistant', turn: 2, placeholder: true, text: '', messageUid: 'uid-html-2' }
	], 11)
	const committedTranscript = story([
		{ role: 'user', text: '查看信件' },
		{ role: 'assistant', turn: 2, text: '信封里是一张泛黄的地图。', messageUid: 'uid-html-2' }
	], 12)
	const committedView = {
		...view,
		replyProjections: [{
			version: 2,
			turn: 2,
			mode: 'html',
			parts: [{ kind: 'html', content: '<script>window.x=1</script><div class="card-body">美化后的信件内容</div>' }]
		}]
	}

	const root = await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: placeholderTranscript,
		partial: { turn: 2, step: 0, blocks: [{ kind: 'text', text: '信封里是一张泛黄的地图。' }] },
		running: true,
		view,
		sessionId: 's-html-handoff'
	}))
	const doc = page.dom.window.document
	const mdStreaming = doc.querySelector('.tracked-md')
	assert.ok(mdStreaming)
	assert.equal(markdownMounts, 1)

	// 流式结束切换到 HTML iframe：在 iframe 就绪前，流式原文原地可见、不闪烁消失
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: committedTranscript,
		partial: null,
		running: false,
		view: committedView,
		sessionId: 's-html-handoff'
	})))
	assert.equal(doc.querySelector('.tracked-md'), mdStreaming, '过渡期间原流式正文 DOM 保持原地复用')
	assert.equal(markdownMounts, 1)
	const stageLoading = doc.querySelector('[data-stream-handoff="loading"]')
	assert.ok(stageLoading, 'HTML iframe 应在隐藏预加载层中提前挂载')
	assert.equal(stageLoading.style.opacity, '0')
	const frameNode = stageLoading.querySelector('.deferred-html-frame')
	assert.ok(frameNode)
	assert.equal(frameMounts, 1)
	assert.equal(typeof triggerFrameReady, 'function')

	// iframe 就绪后：撤销流式原文前景层，同一预加载层转为可见且不重挂载 iframe
	await act(async () => triggerFrameReady())
	assert.equal(doc.querySelector('.tracked-md'), null, 'iframe 就绪后应移交流式原文')
	assert.equal(doc.querySelector('[data-stream-handoff="loading"]'), null)
	assert.equal(doc.querySelector('.deferred-html-frame'), frameNode, '就绪切换不得重挂载 iframe')
	assert.equal(frameMounts, 1)
})

test('重生成流式结束等待新 transcript 期间不消失也不闪回旧正文，尾步纯思考不冲掉原文', async t => {
	let liveView = {
		mode: 'story',
		storageRevision: 11,
		regenInProgress: true,
		streamingMessageUid: 'uid-regen',
		latestAssistantTurn: 2
	}
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view: liveView })
	})
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const oldTranscript = story([
		{ role: 'user', text: '继续前进' },
		{ role: 'assistant', turn: 2, text: '重生成前的旧正文', messageUid: 'uid-regen' }
	], 10)
	const newTranscript = story([
		{ role: 'user', text: '继续前进' },
		{ role: 'assistant', turn: 2, text: '重生成后的新正文', messageUid: 'uid-regen' }
	], 12)

	const root = await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: oldTranscript,
		partial: { turn: 5, step: 0, blocks: [{ kind: 'text', text: '重生成后的新正文' }] },
		running: true,
		view: { mode: 'story', storageRevision: 10 },
		sessionId: 's-regen-handoff'
	}))
	const doc = page.dom.window.document
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的新正文/)

	// 尾步收到纯 reasoning（无 text）时不冲掉已流出的正文
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: oldTranscript,
		partial: { turn: 5, step: 1, blocks: [{ kind: 'reasoning', text: '收尾核对中' }] },
		running: true,
		view: { mode: 'story', storageRevision: 10 },
		sessionId: 's-regen-handoff'
	})))
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的新正文/, '尾步纯思考不应冲掉已流出的原文')

	// 刚结束流式、finalize 尚未提交（regenInProgress 仍为 true，partial 已变 null）时整楼不得消失
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: oldTranscript,
		partial: null,
		running: true,
		view: { mode: 'story', storageRevision: 10 },
		sessionId: 's-regen-handoff'
	})))
	const rowFinalizing = doc.querySelector('[data-row-key="turn:2"]')
	assert.ok(rowFinalizing, 'finalize 期间重生成目标楼层不得被过滤消失')
	assert.match(rowFinalizing.textContent, /重生成后的新正文/)

	// 提交完成：liveView 先推进到 revision=12 且清空 regenInProgress，running 变 false，但 transcript 仍在 revision=10
	liveView = {
		mode: 'story',
		storageRevision: 12,
		regenInProgress: false,
		streamingMessageUid: null,
		latestAssistantTurn: 2
	}
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: oldTranscript,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 10 },
		sessionId: 's-regen-handoff'
	})))
	const rowWaiting = doc.querySelector('[data-row-key="turn:2"]')
	assert.ok(rowWaiting, '重生成流式刚结束时整楼不得消失')
	assert.match(rowWaiting.textContent, /重生成后的新正文/, '等待新 transcript 期间不得闪回重生成前的旧正文')

	// 新版本 transcript 到达后，正式正文平滑落定
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: newTranscript,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 12 },
		sessionId: 's-regen-handoff'
	})))
	const rowSettled = doc.querySelector('[data-row-key="turn:2"]')
	assert.ok(rowSettled)
	assert.match(rowSettled.textContent, /重生成后的新正文/)
	assert.equal(rowSettled.classList.contains('dsh-tavern-story-streaming'), false)
})

test('普通回合尾步仅含隐藏协议标签或空白时不冲掉已流出的正文，且无持久化 UID 的占位行提交后平滑落定', async t => {
	const page = createPage(t, { isPlayMode: mode => mode === 'story' })
	const feature = page.context.createTavernStoryTranscriptFeature({})
	// 真实服务端 prepare 写入的 placeholder 与 finalize 写入的正式行均不含持久化 messageUid，
	// projectStoryTranscript 会按文本内容计算 legacyMessageUid，因此提交前后 UID 会变化。
	const placeholderTranscript = story([
		{ role: 'user', text: '观察四周' },
		{ role: 'assistant', turn: 2, placeholder: true, text: '' }
	], 11)
	const committedTranscript = story([
		{ role: 'user', text: '观察四周' },
		{ role: 'assistant', turn: 2, text: '远处的钟楼正敲响午夜。' }
	], 12)
	assert.notEqual(placeholderTranscript.messages[1].messageUid, committedTranscript.messages[1].messageUid)

	const root = await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: placeholderTranscript,
		partial: { turn: 5, step: 0, blocks: [{ kind: 'text', text: '远处的钟楼正敲响午夜。' }] },
		running: true,
		view: { mode: 'story', storageRevision: 11, streamingStoryTurn: 2 },
		sessionId: 's-hidden-tail'
	}))
	const doc = page.dom.window.document
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /远处的钟楼正敲响午夜/)

	// 尾步仅输出隐藏协议标签或纯空白：不得冲掉已流出的正文或退回空骨架
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: placeholderTranscript,
		partial: { turn: 5, step: 1, blocks: [{ kind: 'text', text: '<updatevariable>{"a":1}</updatevariable>\n' }] },
		running: true,
		view: { mode: 'story', storageRevision: 11, streamingStoryTurn: 2 },
		sessionId: 's-hidden-tail'
	})))
	assert.equal(doc.querySelector('[data-row-key="turn:2"] .dsh-tavern-story-regen-skeleton'), null)
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /远处的钟楼正敲响午夜/, '尾步隐藏标签不得冲掉已流出的正文')

	// partial 置空等待 finalize 期间继续保留正文
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: placeholderTranscript,
		partial: null,
		running: true,
		view: { mode: 'story', storageRevision: 11, streamingStoryTurn: 2 },
		sessionId: 's-hidden-tail'
	})))
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /远处的钟楼正敲响午夜/)

	// 正式行到达（UID 变化为正文哈希）：平滑落定且不再处于 streaming 态
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: committedTranscript,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 12 },
		sessionId: 's-hidden-tail'
	})))
	const settled = doc.querySelector('[data-row-key="turn:2"]')
	assert.ok(settled)
	assert.match(settled.textContent, /远处的钟楼正敲响午夜/)
	assert.equal(settled.classList.contains('dsh-tavern-story-streaming'), false)
})

test('重生成中途收到未提交的中间版本 transcript 时不提前清空流式缓存也不锁死轮次', async t => {
	let liveView = {
		mode: 'story',
		storageRevision: 11,
		regenInProgress: true,
		streamingMessageUid: 'uid-regen-mid',
		latestAssistantTurn: 2
	}
	const page = createPage(t, {
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view: liveView })
	})
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const rev10 = story([
		{ role: 'user', text: '继续' },
		{ role: 'assistant', turn: 2, text: '重生成前旧文', messageUid: 'uid-regen-mid' }
	], 10)
	const rev11 = story([
		{ role: 'user', text: '继续' },
		{ role: 'assistant', turn: 2, text: '重生成前旧文', messageUid: 'uid-regen-mid' }
	], 11)
	const rev12 = story([
		{ role: 'user', text: '继续' },
		{ role: 'assistant', turn: 2, text: '重生成后的完整新文', messageUid: 'uid-regen-mid' }
	], 12)

	const root = await mount(page, React.createElement(feature.StoryTranscriptList, {
		transcript: rev10,
		partial: { turn: 6, step: 0, blocks: [{ kind: 'text', text: '重生成后的前半段' }] },
		running: true,
		view: { mode: 'story', storageRevision: 10 },
		sessionId: 's-regen-mid-rev'
	}))
	const doc = page.dom.window.document
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的前半段/)

	// 中途 transcript 推进到 rev=11（regenInProgress 仍为 true，正文仍是旧文）且流式刚好结束等待 commit
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: rev11,
		partial: { turn: 6, step: 0, blocks: [{ kind: 'text', text: '重生成后的完整新文' }] },
		running: true,
		view: { mode: 'story', storageRevision: 11, regenInProgress: true, streamingMessageUid: 'uid-regen-mid', latestAssistantTurn: 2 },
		sessionId: 's-regen-mid-rev'
	})))
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的完整新文/, '中间 revision 到达后仍需继续接收并展示流式正文')

	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: rev11,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 11, regenInProgress: true, streamingMessageUid: 'uid-regen-mid', latestAssistantTurn: 2 },
		sessionId: 's-regen-mid-rev'
	})))
	assert.equal(doc.querySelector('[data-row-key="turn:2"] .dsh-tavern-story-regen-skeleton'), null, '流式结束等待 commit 期间不得退回骨架')
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的完整新文/)

	// liveView 先推进到 rev=12 且清空 regenInProgress，transcript 仍在 rev=11
	liveView = { mode: 'story', storageRevision: 12, regenInProgress: false, streamingMessageUid: null, latestAssistantTurn: 2 }
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: rev11,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 11, regenInProgress: true },
		sessionId: 's-regen-mid-rev'
	})))
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /重生成后的完整新文/, 'liveView 先到 rev=12 时不得闪回旧文')

	// transcript 最终到达 rev=12
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: rev12,
		partial: null,
		running: false,
		view: { mode: 'story', storageRevision: 12 },
		sessionId: 's-regen-mid-rev'
	})))
	const settled = doc.querySelector('[data-row-key="turn:2"]')
	assert.match(settled.textContent, /重生成后的完整新文/)
	assert.equal(settled.classList.contains('dsh-tavern-story-streaming'), false)
})

test('长会话追加流式正文时只解析一次新正文，不重扫已提交历史或重估屏外楼层', async t => {
	class ObserverStub { observe() {} unobserve() {} disconnect() {} }
	let historyElements = 0
	const page = createPage(t, {
		IntersectionObserver: ObserverStub, ResizeObserver: ObserverStub,
		React: { ...React, createElement(type, props, ...children) {
			if (props?.row && props.row.legacyTurn < 102 && props.transcript) historyElements++
			return React.createElement(type, props, ...children)
		} }
	})
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const messages = Array.from({ length: 101 }, (_, i) => ({ role: 'assistant', turn: i + 1, text: '正文' + i }))
	messages.push({ role: 'assistant', turn: 102, placeholder: true, text: '' })
	const saved = story(messages)
	const view = { mode: 'story' }
	let scans = 0, estimates = 0, joins = 0
	const transcript = { ...saved, messages: [...saved.messages] }
	transcript.messages.findLast = function (find) {
		scans++
		return Array.prototype.findLast.call(this, find)
	}
	const length = page.context.storyRowTextLength
	const streamText = page.context.tavernStoryTranscriptStreamText
	page.context.storyRowTextLength = (...args) => { estimates++; return length(...args) }
	page.context.tavernStoryTranscriptStreamText = partial => { joins++; return streamText(partial) }
	const element = partial => React.createElement(feature.StoryTranscriptList, {
		transcript, view, sessionId: 'stream-cost', partial, running: true
	})
	const chunk = text => ({ turn: 102, blocks: [{ kind: 'text', text }] })
	const root = await mount(page, element(chunk('开头')))
	assert.ok(scans > 0 && estimates >= 99)
	assert.ok(historyElements >= 99)
	scans = estimates = joins = historyElements = 0
	const next = chunk('开头，第二段')
	await act(async () => root.render(element(next)))
	assert.deepEqual({ scans, estimates, joins }, { scans: 0, estimates: 0, joins: 1 })
	next.blocks[0].text += '，第三段'
	await act(async () => root.render(element(next)))
	assert.match(page.dom.window.document.querySelector('main').textContent, /开头，第二段，第三段/)
	assert.deepEqual({ scans, estimates, joins }, { scans: 0, estimates: 0, joins: 2 })
	assert.equal(historyElements, 0, '流式追加不重新创建历史行元素')
	historyElements = 0
	await act(async () => root.render(React.cloneElement(element(next), { showPlayProcess: true })))
	assert.ok(historyElements > 0, '修改显示偏好仍会更新已挂载的历史行')
})

test('跟尾态或发送新消息滚到底部后，楼层窗口 restore 不得把滚动条拉回上一轮', async t => {
	let ioCallback = null
	const observed = new Set()
	class FakeIntersectionObserver {
		constructor(cb) { ioCallback = cb }
		observe(el) { observed.add(el) }
		unobserve(el) { observed.delete(el) }
		disconnect() { observed.clear() }
	}
	class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
	const page = createPage(t, {
		IntersectionObserver: FakeIntersectionObserver,
		ResizeObserver: FakeResizeObserver,
		CSS: { escape: value => String(value) }
	})
	const doc = page.dom.window.document
	const scroller = doc.createElement('div')
	scroller.setAttribute('data-conversation-scroll', '')
	const chatRoot = doc.createElement('div')
	chatRoot.setAttribute('data-chat-following-tail', '')
	const mountNode = doc.createElement('div')
	chatRoot.appendChild(mountNode)
	scroller.appendChild(chatRoot)
	doc.body.appendChild(scroller)

	let scrollTop = 2000
	Object.defineProperty(scroller, 'scrollTop', {
		get: () => scrollTop,
		set: value => { scrollTop = value }
	})
	scroller.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 })

	const feature = page.context.createTavernStoryTranscriptFeature({})
	const saved = story([
		{ role: 'assistant', turn: 1, text: '第一轮' },
		{ role: 'assistant', turn: 2, text: '第二轮' },
		{ role: 'assistant', turn: 3, text: '第三轮' },
		{ role: 'assistant', turn: 4, text: '第四轮' }
	], 20)
	const root = createRoot(mountNode)
	page.roots.push(root)
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: saved, view: { mode: 'story' }, sessionId: 's-follow-tail-no-pullback'
	})))

	const rows = [...scroller.querySelectorAll('[data-story-row][data-row-key]')]
	rows.forEach((row, index) => {
		row.getBoundingClientRect = () => ({
			top: index * 600 - scrollTop,
			bottom: (index + 1) * 600 - scrollTop,
			height: 600
		})
	})

	// 场景 1：宿主处于跟尾态时，IntersectionObserver 触发旧楼层进入视野后，
	// 即使 scrollTop 随后滚到新消息底部，restore() 也不得把它拉回旧位置。
	const turn1 = scroller.querySelector('[data-row-key="turn:1"]')
	await act(async () => {
		ioCallback([{ target: turn1, isIntersecting: true }])
		scrollTop = 2600
		await Promise.resolve()
	})
	assert.equal(scrollTop, 2600, '跟尾态下 restore() 不得覆盖宿主的底部滚动位置')

	// 场景 2：非跟尾态捕获锚点后，在 restore() 执行前用户发送新消息导致宿主滚动到底部（scrollTop 变化），
	// restore() 应放弃回写，不把视口拉回上一轮。
	chatRoot.removeAttribute('data-chat-following-tail')
	const turn2 = scroller.querySelector('[data-row-key="turn:2"]')
	await act(async () => {
		ioCallback([{ target: turn2, isIntersecting: true }])
		scrollTop = 3100
		await Promise.resolve()
	})
	assert.equal(scrollTop, 3100, '捕获后 scrollTop 已被主动移走时，restore() 不得拉回旧锚点')
})

test('新一轮推进使倒数第二楼进入按需挂载区间时，已在视口附近的楼层保持挂载不闪退成占位壳', async t => {
	let ioCallback = null
	const observed = new Set()
	class FakeIntersectionObserver {
		constructor(cb) { ioCallback = cb }
		observe(el) { observed.add(el) }
		unobserve(el) { observed.delete(el) }
		disconnect() { observed.clear() }
	}
	class FakeResizeObserver { observe() {} unobserve() {} disconnect() {} }
	const page = createPage(t, {
		IntersectionObserver: FakeIntersectionObserver,
		ResizeObserver: FakeResizeObserver,
		CSS: { escape: value => String(value) }
	})
	const doc = page.dom.window.document
	const scroller = doc.createElement('div')
	scroller.setAttribute('data-conversation-scroll', '')
	const mountNode = doc.createElement('div')
	scroller.appendChild(mountNode)
	doc.body.appendChild(scroller)

	const feature = page.context.createTavernStoryTranscriptFeature({})
	const before = story([
		{ role: 'assistant', turn: 1, text: '第一轮' },
		{ role: 'assistant', turn: 2, text: '第二轮' },
		{ role: 'assistant', turn: 3, text: '第三轮' }
	], 30)
	const root = createRoot(mountNode)
	page.roots.push(root)
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: before, view: { mode: 'story' }, sessionId: 's-warm-near'
	})))

	// 推进到第四轮前，turn:2 已被 windowRef 观察并标记为在视口附近。
	const turn2 = scroller.querySelector('[data-row-key="turn:2"]')
	assert.ok(observed.has(turn2), '已落定的倒数第二楼应提前纳入楼层窗口观察')
	await act(async () => {
		ioCallback([{ target: turn2, isIntersecting: true }])
		await Promise.resolve()
	})

	// 新一轮落地后 floorCount 从 3 变成 4，turn:2 满足 floorCount - floorNo >= 2，但仍在 near 内不应闪退为 data-story-held。
	const after = story([
		{ role: 'assistant', turn: 1, text: '第一轮' },
		{ role: 'assistant', turn: 2, text: '第二轮' },
		{ role: 'assistant', turn: 3, text: '第三轮' },
		{ role: 'user', text: '新输入' },
		{ role: 'assistant', turn: 4, text: '第四轮' }
	], 31)
	await act(async () => root.render(React.createElement(feature.StoryTranscriptList, {
		transcript: after, view: { mode: 'story' }, sessionId: 's-warm-near'
	})))
	const turn2After = scroller.querySelector('[data-row-key="turn:2"]')
	assert.equal(turn2After.hasAttribute('data-story-held'), false, '已在视口附近的楼层推进后不应闪退成占位壳')
})


test('旧尾部是玩家输入时，发送回声、落盘和正文到达均保留两条独立气泡', async t => {
	const page = createPage(t)
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const first = { role: 'user', text: '旧输入', native: true, source: { kind: 'user', rpcId: 'old' } }
	const second = { role: 'user', text: '新输入', native: true, placeholder: true, source: { kind: 'user', rpcId: 'new' } }
	const chat = { messages: [{ role: 'assistant', greeting: true, turn: 1, text: '开场' }, first] }
	const view = { mode: 'story' }
	const element = (revision, pendingInputs = [], running = false) => React.createElement(feature.StoryTranscriptList, {
		transcript: story(chat.messages, revision), sessionId: 'consecutive', view, pendingInputs, running
	})
	const root = await mount(page, element(1))
	const bubbles = () => [...page.dom.window.document.querySelectorAll('.dsh-tavern-user-bubble')]
	const texts = () => bubbles().map(row => row.textContent)
	const oldBubble = bubbles()[0]
	assert.deepEqual(texts(), ['旧输入'])
	await act(async () => root.render(element(1, [{ requestId: 'new', text: '新输入' }], true)))
	assert.deepEqual(texts(), ['旧输入', '新输入'])
	const newBubble = bubbles()[1]
	chat.messages = chat.messages.concat(second)
	// 新轮开始前原生历史的失败清理已经收口旧输入，不能据此删故事存档里的真实玩家行。
	pruneSupersededTailPlayerInputs(chat, { events: [], nodes: [], currentRequestId: 'new' })
	await act(async () => root.render(element(2, [{ requestId: 'new', text: '新输入' }], true)))
	assert.deepEqual(texts(), ['旧输入', '新输入'])
	assert.equal(bubbles()[0], oldBubble)
	assert.equal(bubbles()[1], newBubble)
	chat.messages = chat.messages.map(row => row === second ? { ...row, placeholder: false } : row).concat({ role: 'assistant', text: '新正文', turn: 2 })
	await act(async () => root.render(element(3)))
	assert.deepEqual(texts(), ['旧输入', '新输入'])
	assert.equal(bubbles()[0], oldBubble)
	assert.equal(bubbles()[1], newBubble)
})

test('APK 在待发送玩家行出现时预留回复高度，开始生成沿用同一占位，取消则释放', async t => {
	const page = createPage(t)
	page.dom.window.DshTavernNative = {}
	const feature = page.context.createTavernStoryTranscriptFeature({})
	const transcript = story([{ role: 'assistant', greeting: true, turn: 1, text: '开场' }])
	const pending = [{ requestId: 'accepted', text: '沿河向前走。'.repeat(60) }]
	const render = (pendingInputs, running = false) => React.createElement(feature.StoryTranscriptList, {
		transcript, view: { mode: 'story' }, sessionId: 'reserve', pendingInputs, running
	})
	const root = await mount(page, render(pending))
	const placeholder = () => document.querySelector('[data-story-transition="gen-waiting"]')
	assert.equal(placeholder().style.visibility, 'hidden')
	await act(async () => root.render(render([])))
	assert.equal(placeholder(), null)
	await act(async () => root.render(render(pending)))
	const reserved = placeholder()
	await act(async () => root.render(render(pending, true)))
	assert.equal(placeholder(), reserved)
	assert.equal(placeholder().style.visibility, '')
})
