import { loadWorkbenchUi } from './fixtures/workbench-ui.mjs'
const tavernModernUi = loadWorkbenchUi()
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { createRequire } from 'node:module'

const transitionsSource = await readFile(new URL('../tavern-plugin/src/client/modules/optimistic-story-transitions.js', import.meta.url), 'utf8')
const dataSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-data.js', import.meta.url), 'utf8')
const listSource = await readFile(new URL('../tavern-plugin/src/client/features/story-transcript-list.js', import.meta.url), 'utf8')
const playControlsSource = await readFile(new URL('../tavern-plugin/src/client/features/play-controls.js', import.meta.url), 'utf8')
const styleRefSource = await readFile(new URL('../tavern-plugin/lib/domain/style-reference-protocol.cjs', import.meta.url), 'utf8')

function createClock() {
	let now = 0
	let nextId = 1
	const timers = new Map()
	return {
		schedule(fn, delay) {
			const id = nextId++
			timers.set(id, { at: now + Math.max(0, Number(delay) || 0), fn })
			return id
		},
		cancel(id) {
			timers.delete(id)
		},
		advance(ms) {
			const target = now + ms
			for (;;) {
				const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
				if (!next || next[1].at > target) break
				now = next[1].at
				timers.delete(next[0])
				next[1].fn()
			}
			now = target
		},
		pendingCount() {
			return timers.size
		}
	}
}

function loadTransitionsModule() {
	const ctx = vm.createContext({ setTimeout, clearTimeout, Date, Map, Set, Number, String, Array, Object, Boolean, Math })
	vm.runInContext(transitionsSource, ctx)
	return {
		createTavernOptimisticStoryTransitions: ctx.createTavernOptimisticStoryTransitions,
		resolveTavernStoryRowTransitions: ctx.resolveTavernStoryRowTransitions
	}
}

function buildTranscript(messages, revision = 10) {
	let floor = 0
	return {
		source: 'story',
		revision,
		from: 0,
		to: messages.length - 1,
		messageCount: messages.length,
		floorCount: messages.filter(m => m.role === 'assistant').length,
		floorOffset: 0,
		messages: messages.map((message, index) => {
			const isAssistant = message.role === 'assistant'
			if (isAssistant) floor += 1
			const turn = Number.isInteger(message.turn) ? message.turn : null
			return {
				absoluteIndex: index,
				key: isAssistant && turn ? 'turn:' + turn : 'index:' + index,
				legacyTurn: turn,
				nativeTurn: turn,
				floorNo: isAssistant ? floor : null,
				messageUid: message.messageUid || ('uid-' + index),
				message
			}
		})
	}
}

function createDomPage(t, transitions) {
	const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
	const previous = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT]
	globalThis.window = dom.window
	globalThis.document = dom.window.document
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const context = vm.createContext({
		React, tavernModernUi,
		window: dom.window,
		document: dom.window.document,
		CustomEvent: dom.window.CustomEvent,
		HTMLElement: dom.window.HTMLElement,
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view: null }),
		DshUi: {
			Tooltip: ({ children }) => children,
			IconCheckOutlineRegular: () => null,
			IconCopyOutlineRegular: () => null,
			IconEditOutlineRegular: () => null,
			IconBranchOutlineRegular: () => null,
			writeClipboard: async () => true
		},
		setTimeout: dom.window.setTimeout.bind(dom.window),
		clearTimeout: dom.window.clearTimeout.bind(dom.window),
		console,
		Map, Set, WeakMap, Array, Object, Number, String, Boolean, Math, Date, RegExp, Error, Promise, JSON
	})
	vm.runInContext(styleRefSource, context)
	vm.runInContext(transitionsSource, context)
	vm.runInContext(dataSource, context)
	vm.runInContext(listSource, context)
	const feature = context.createTavernStoryTranscriptFeature({ transitions })
	const root = createRoot(dom.window.document.getElementById('root'))
	t.after(async () => {
		await act(async () => root.unmount())
		dom.window.close()
		globalThis.window = previous[0]
		globalThis.document = previous[1]
		globalThis.IS_REACT_ACT_ENVIRONMENT = previous[2]
	})
	return { dom, root, feature, doc: dom.window.document }
}

test('重新生成：0ms 进入 leaving、200ms 进入 settled、提交防闪回、失败淡回', () => {
	const { createTavernOptimisticStoryTransitions, resolveTavernStoryRowTransitions } = loadTransitionsModule()
	const clock = createClock()
	const store = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel, leaveMs: 200, restoreMs: 220 })
	const transcript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'uid-0' },
		{ role: 'user', text: '推开门', messageUid: 'uid-1' },
		{ role: 'assistant', turn: 2, text: '旧正文内容', messageUid: 'uid-2' }
	], 10)
	const rows = transcript.messages.map((e, i) => ({
		key: e.key, position: i, role: e.message.role, floorNo: e.floorNo, greeting: e.message.greeting === true,
		legacyTurn: e.legacyTurn, absoluteIndex: e.absoluteIndex, messageUid: e.messageUid, text: e.message.text, streaming: false
	}))

	const token = store.startRegenerate('s1', { transcript })
	assert.equal(store.getSnapshot('s1').regenPhase, 'leaving')
	assert.equal(store.getSnapshot('s2').regenPhase, null, '不同会话互相隔离')

	let map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s1'))
	assert.equal(map.get(2)?.kind, 'regen')
	assert.equal(map.get(2)?.phase, 'leaving')
	assert.equal(map.has(0), false)
	assert.equal(map.has(1), false)

	clock.advance(200)
	assert.equal(store.getSnapshot('s1').regenPhase, 'settled')
	map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s1'))
	assert.equal(map.get(2)?.phase, 'settled')

	// 流式首字覆盖目标行时，不再遮盖该行
	const streamingRows = rows.map((r, i) => i === 2 ? { ...r, streaming: true, text: '新正文' } : r)
	assert.equal(resolveTavernStoryRowTransitions(streamingRows, store.getSnapshot('s1'), { liveStreamingRowUid: 'uid-2' }), null)

	// 提交完成但 transcript 仍在旧 revision=10：保持等待，直到 revision=11 到达才清除
	store.commit('s1', token)
	assert.equal(store.getSnapshot('s1').regenPhase, 'settled')
	store.reconcileRevision('s1', 10)
	assert.equal(store.getSnapshot('s1').regenPhase, 'settled', '旧 revision 不能提前释放')
	store.reconcileRevision('s1', 11)
	assert.equal(store.getSnapshot('s1').regenPhase, null)

	// 失败回滚：立即解除并触发 restore 标记，220ms 后自动清理
	const token2 = store.startRegenerate('s1', { transcript })
	store.revert('s1', token2)
	assert.equal(store.getSnapshot('s1').regenPhase, null)
	map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s1'))
	assert.equal(map.get(2)?.kind, 'restore')
	clock.advance(220)
	assert.equal(resolveTavernStoryRowTransitions(rows, store.getSnapshot('s1')), null)
	assert.equal(clock.pendingCount(), 0)
})

test('失败尾重生成不误隐藏上一楼，而是启用末尾占位行', () => {
	const { createTavernOptimisticStoryTransitions, resolveTavernStoryRowTransitions } = loadTransitionsModule()
	const clock = createClock()
	const store = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel })
	const transcript = buildTranscript([
		{ role: 'assistant', turn: 1, text: '上一轮成功正文', messageUid: 'uid-1' },
		{ role: 'user', text: '失败的这一条输入', messageUid: 'uid-2' }
	], 5)
	const rows = transcript.messages.map((e, i) => ({
		key: e.key, position: i, role: e.message.role, floorNo: e.floorNo, greeting: false,
		legacyTurn: e.legacyTurn, absoluteIndex: e.absoluteIndex, messageUid: e.messageUid, text: e.message.text, streaming: false
	}))
	store.startRegenerate('s1', { transcript })
	const snap = store.getSnapshot('s1')
	assert.equal(snap.regenDraft, true)
	assert.equal(resolveTavernStoryRowTransitions(rows, snap), null, '不得隐藏更早成功的楼层')
})

test('回退本轮、回退到某轮、撤回输入、批量删除精准锁定目标并支持减少动态零延迟', () => {
	const { createTavernOptimisticStoryTransitions, resolveTavernStoryRowTransitions } = loadTransitionsModule()
	const clock = createClock()
	const store = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel })
	const transcript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场', messageUid: 'u0' },
		{ role: 'user', text: '输入1', messageUid: 'u1' },
		{ role: 'assistant', turn: 2, text: '回复1', messageUid: 'u2' },
		{ role: 'user', text: '输入2', messageUid: 'u3' },
		{ role: 'assistant', turn: 3, text: '回复2', messageUid: 'u4' }
	], 20)
	const rows = transcript.messages.map((e, i) => ({
		key: e.key, position: i, role: e.message.role, floorNo: e.floorNo, greeting: e.message.greeting === true,
		legacyTurn: e.legacyTurn, absoluteIndex: e.absoluteIndex, messageUid: e.messageUid, text: e.message.text, streaming: false
	}))

	// 1. 回退本轮：隐藏最后一对（u3 + u4）
	const t1 = store.startRollback('s', { transcript, clearIncomplete: false, targetTurn: 3 })
	let map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s'))
	assert.deepEqual([...map.keys()], [3, 4])
	store.cancelByKind('s', 'rollback', false)
	assert.equal(t1 > 0, true)

	// 2. 清除未完成回复：只隐藏末尾 assistant（u4），保留 user（u3）
	store.startRollback('s', { transcript, clearIncomplete: true, targetTurn: 3 })
	map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s'))
	assert.deepEqual([...map.keys()], [4])
	store.cancelByKind('s', 'rollback', false)

	// 3. 回退到第 2 轮（u2）：隐藏其后 u3、u4，带反向交错延迟
	store.startRollbackTo('s', { transcript, turn: 2, messageUid: 'u2' })
	map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s'))
	assert.deepEqual([...map.keys()], [3, 4])
	assert.equal(map.get(4).delayMs, 0)
	assert.equal(map.get(3).delayMs, 24)
	store.cancelByKind('s', 'rollback-to', false)

	// 4. 批量删除跨轮选择（u1 与 u4）
	store.startDelete('s', { transcript, items: [{ role: 'user', messageIndex: 1, messageUid: 'u1' }, { role: 'assistant', messageIndex: 4, messageUid: 'u4' }] })
	map = resolveTavernStoryRowTransitions(rows, store.getSnapshot('s'))
	assert.deepEqual([...map.keys()], [1, 4])
	store.clear('s')

	// 5. 减少动态模式：0ms 直接进入 settled，不产生定时动画等待
	const reducedStore = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel, isReducedMotion: () => true })
	reducedStore.startRollback('sr', { transcript, clearIncomplete: false, targetTurn: 3 })
	assert.equal(reducedStore.getSnapshot('sr').entries[0].phase, 'settled')
	reducedStore.clear()
})

test('StoryTranscriptList DOM：重生成 0ms 退场、200ms 显示骨架占位、流式无缝接管、删除即刻折叠', async t => {
	const { createTavernOptimisticStoryTransitions } = loadTransitionsModule()
	const clock = createClock()
	const transitions = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel, leaveMs: 200, restoreMs: 220 })
	const page = createDomPage(t, transitions)
	const oldTranscript = buildTranscript([
		{ role: 'user', text: '推开门', messageUid: 'u-user' },
		{ role: 'assistant', turn: 2, text: '将被替换的旧正文', messageUid: 'u-reply' }
	], 10)

	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: oldTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 10 }, sessionId: 's-dom'
		}))
	})
	assert.match(page.doc.querySelector('[data-row-key="turn:2"]').textContent, /将被替换的旧正文/)

	// 0ms 点击重新生成：立刻打上 regen-leaving，且原正文 DOM 尚未卸载（快速失败可零成本恢复）
	let token = 0
	await act(async () => { token = transitions.startRegenerate('s-dom', { transcript: oldTranscript }) })
	let row = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.equal(row.getAttribute('data-story-transition'), 'regen-leaving')
	assert.match(row.textContent, /正在重新生成正文/)

	// 200ms 退场完成：原地切换为轻量骨架占位，旧正文文字已彻底移除
	await act(async () => { clock.advance(200) })
	row = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.equal(row.getAttribute('data-story-transition'), 'regen-waiting')
	assert.ok(row.querySelector('.dsh-tavern-story-regen-skeleton'))
	assert.doesNotMatch(row.textContent, /将被替换的旧正文/)

	// 失败回滚：旧正文恢复并挂上 restore 淡回态
	await act(async () => { transitions.revert('s-dom', token) })
	row = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.equal(row.getAttribute('data-story-transition'), 'restore')
	assert.match(row.textContent, /将被替换的旧正文/)
	await act(async () => { clock.advance(220) })

	// 批量删除：勾选行 0ms 进入 remove-leaving，200ms 进入 remove-settled，新 revision 到达无缝释放
	let delToken = 0
	await act(async () => {
		delToken = transitions.startDelete('s-dom', {
			transcript: oldTranscript,
			items: [{ role: 'user', messageIndex: 0, messageUid: 'u-user' }]
		})
	})
	assert.equal(page.doc.querySelector('[data-row-key="index:0"]').getAttribute('data-story-transition'), 'remove-leaving')
	await act(async () => { clock.advance(200) })
	assert.equal(page.doc.querySelector('[data-row-key="index:0"]').getAttribute('data-story-transition'), 'remove-settled')
	await act(async () => { transitions.commit('s-dom', delToken) })
	const afterDeleteTranscript = buildTranscript([
		{ role: 'assistant', turn: 2, text: '将被替换的旧正文', messageUid: 'u-reply' }
	], 11)
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: afterDeleteTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 11 }, sessionId: 's-dom'
		}))
	})
	assert.equal(page.doc.querySelector('[data-row-key="index:0"]'), null)
	assert.equal(transitions.getSnapshot('s-dom').entries.length, 0)
})

test('notifyRegenerating 嵌套调用只在首进和尾出触发一次乐观回调并传递失败/中止标记', () => {
	const start = playControlsSource.indexOf('function createTavernRegenerationViewRefresher(')
	const end = playControlsSource.indexOf('function createPlayControlsFeatureModule()', start)
	const createRefresher = vm.runInNewContext(playControlsSource.slice(start, end) + '; createTavernRegenerationViewRefresher')
	const events = []
	const notify = createRefresher({
		liveTavernView: { invalidate() {}, getSnapshot: () => ({ view: { regenInProgress: false } }) },
		onOptimisticRegen: (id, active, meta) => events.push({ id, active, meta }),
		schedule: () => 1,
		cancel() {}
	})

	// 模拟 galSubmitRegeneration / send-long-press 两层嵌套调用
	notify('s1', true)
	notify('s1', true)
	assert.equal(events.length, 1)
	assert.deepEqual(events[0], { id: 's1', active: true, meta: null })

	// 内层报错 failed=true，外层收尾无 meta -> 最终 depth 归 0 必须透传 failed=true
	notify('s1', false, { failed: true })
	assert.equal(events.length, 1, '内层收尾时外层仍在，不能提前结束')
	notify('s1', false)
	assert.equal(events.length, 2)
	assert.equal(events[1].active, false)
	assert.equal(events[1].meta.failed, true)

	// 非前台目标（如 GAL 舞台重生成 MVU / 导演 / 选项）不触发正文乐观退场
	notify('s1', true, { foreground: false })
	notify('s1', false, { foreground: false })
	assert.equal(events.length, 2)
})

test('GAL 舞台控制器支持 optimisticRegen 即时淡出与 awaiting 切换接入', async () => {
	const controllerSource = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/controller.cjs', import.meta.url), 'utf8')
	const themesCss = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css', import.meta.url), 'utf8')
	const galStageSource = await readFile(new URL('../tavern-plugin/src/client/gal-stage.js', import.meta.url), 'utf8')
	assert.match(galStageSource, /optimisticRegen:\{/)
	assert.match(controllerSource, /const regenLeaving = optimisticRegenActive && optimisticRegenPhase === "leaving";/)
	assert.match(controllerSource, /const regenWaiting = optimisticRegenActive && optimisticRegenPhase === "settled";/)
	assert.match(controllerSource, /is-regen-leaving/)
	assert.match(controllerSource, /is-regen-restoring/)
	assert.match(themesCss, /\.fork-gal-box\.is-regen-leaving/)
	assert.match(themesCss, /\.fork-gal-box\.is-regen-restoring/)
	assert.match(themesCss, /\[data-reduced-motion\] \.fork-gal-box\.is-regen-leaving/)
	assert.match(controllerSource, /const sendLeaving = !leasing && Boolean\(waiting && waiting\.leaving === true/)
	assert.match(controllerSource, /const boxLeaving = regenLeaving \|\| sendLeaving;/)
	assert.match(controllerSource, /leaving: reading\.reducedMotion !== true/)
})

test('普通发送消息：0ms 在玩家气泡下方淡入骨架占位，首字到达无缝接管', async t => {
	const { createTavernOptimisticStoryTransitions } = loadTransitionsModule()
	const clock = createClock()
	const transitions = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel })
	const page = createDomPage(t, transitions)
	const transcript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'u0' },
		{ role: 'user', text: '我推开了酒馆大门', messageUid: 'u1' }
	], 5)

	// 刚发送完（running=true，尚未收到 partial，也没有 placeholder 行）→ 立刻显示骨架占位楼层
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript, partial: null, running: true, view: { mode: 'story', storageRevision: 5 }, sessionId: 's-send'
		}))
	})
	const draftRow = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.ok(draftRow, '发送后应立刻显示第 2 楼骨架占位')
	assert.equal(draftRow.getAttribute('data-story-transition'), 'gen-waiting')
	assert.ok(draftRow.querySelector('.dsh-tavern-story-regen-skeleton'))

	// 服务端落盘空 placeholder 行 → 复用同一 key 且继续展示骨架不断档
	const withEmptyPlaceholder = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'u0' },
		{ role: 'user', text: '我推开了酒馆大门', messageUid: 'u1' },
		{ role: 'assistant', turn: 2, text: '', placeholder: true, messageUid: 'u2' }
	], 6)
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: withEmptyPlaceholder, partial: null, running: true, view: { mode: 'story', storageRevision: 6, streamingMessageUid: 'u2', streamingStoryTurn: 2 }, sessionId: 's-send'
		}))
	})
	assert.ok(page.doc.querySelector('[data-row-key="turn:2"] .dsh-tavern-story-regen-skeleton'))

	// 首字到达 → 原地展开为流式正文，骨架消失
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: withEmptyPlaceholder,
			partial: { turn: 2, step: 0, blocks: [{ kind: 'text', text: '门铃清脆地响了一声。' }] },
			running: true,
			view: { mode: 'story', storageRevision: 6, streamingMessageUid: 'u2', streamingStoryTurn: 2 },
			sessionId: 's-send'
		}))
	})
	const streamingRow = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.equal(streamingRow.querySelector('.dsh-tavern-story-regen-skeleton'), null)
	assert.match(streamingRow.textContent, /门铃清脆地响了一声/)
})

test('乐观隐藏、乐观纯文本编辑与撤销回退对称淡入（DOM 完整生命周期）', async t => {
	const { createTavernOptimisticStoryTransitions } = loadTransitionsModule()
	const clock = createClock()
	const transitions = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel, leaveMs: 200, restoreMs: 220, updatedFlashMs: 460 })
	const page = createDomPage(t, transitions)
	const baseTranscript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'u0' },
		{ role: 'user', text: '第一句输入', messageUid: 'u1' },
		{ role: 'assistant', turn: 2, text: '原始回复正文', messageUid: 'u2' }
	], 10)

	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: baseTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 10 }, sessionId: 's-opt'
		}))
	})

	// 1. 乐观隐藏 0ms 生效，失败立即回弹，成功在新 revision 释放
	let hideToken = 0
	await act(async () => {
		hideToken = transitions.startToggleHidden('s-opt', { uid: 'u2', key: 'turn:2', absoluteIndex: 2, hidden: true, baseRevision: 10 })
	})
	assert.equal(page.doc.querySelector('[data-row-key="turn:2"]').classList.contains('dsh-tavern-story-hidden'), true)
	await act(async () => { transitions.revertHidden('s-opt', hideToken) })
	assert.equal(page.doc.querySelector('[data-row-key="turn:2"]').classList.contains('dsh-tavern-story-hidden'), false)

	// 2. 乐观纯文本编辑 0ms 落屏并带 updated 高亮，失败自动还原旧文
	let editToken = 0
	await act(async () => {
		editToken = transitions.startBodyEdit('s-opt', { uid: 'u2', absoluteIndex: 2, role: 'assistant', turn: 2, text: '改写后的即时正文', baseRevision: 10 })
	})
	let replyRow = page.doc.querySelector('[data-row-key="turn:2"]')
	assert.match(replyRow.textContent, /改写后的即时正文/)
	assert.equal(replyRow.getAttribute('data-story-transition'), 'updated')
	await act(async () => { transitions.revertBodyEdit('s-opt', editToken) })
	assert.match(page.doc.querySelector('[data-row-key="turn:2"]').textContent, /原始回复正文/)
	await act(async () => { clock.advance(460) })

	// 3. 撤销回退：仅对恢复出来的新楼层触发 restore 淡入，不误触发已有更早楼层
	const rolledBackTranscript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'u0' }
	], 11)
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: rolledBackTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 11 }, sessionId: 's-opt'
		}))
	})
	let undoToken = 0
	await act(async () => {
		undoToken = transitions.startUndoRollback('s-opt', { transcript: rolledBackTranscript })
		transitions.commitUndoRollback('s-opt', undoToken)
	})
	const restoredTranscript = buildTranscript([
		{ role: 'assistant', turn: 1, greeting: true, text: '开场白', messageUid: 'u0' },
		{ role: 'user', text: '第一句输入', messageUid: 'u1' },
		{ role: 'assistant', turn: 2, text: '原始回复正文', messageUid: 'u2' }
	], 12)
	await act(async () => {
		page.root.render(React.createElement(page.feature.StoryTranscriptList, {
			transcript: restoredTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 12 }, sessionId: 's-opt'
		}))
	})
	assert.equal(page.doc.querySelector('[data-row-key="turn:1"]').getAttribute('data-story-transition'), null, '既有开场楼层不应重复淡入')
	assert.equal(page.doc.querySelector('[data-row-key="index:1"]').getAttribute('data-story-transition'), 'restore')
	assert.equal(page.doc.querySelector('[data-row-key="turn:2"]').getAttribute('data-story-transition'), 'restore')
	await act(async () => { clock.advance(220) })
	assert.equal(page.doc.querySelector('[data-row-key="turn:2"]').getAttribute('data-story-transition'), null)
})

test('重生成流式落盘后（RPC 仍在等后台结算未返回）不得回退成骨架，且 commit 已见新版本时零等待释放', async t => {
	const { createTavernOptimisticStoryTransitions } = loadTransitionsModule()
	const clock = createClock()
	const transitions = createTavernOptimisticStoryTransitions({ schedule: clock.schedule, cancel: clock.cancel, leaveMs: 200, awaitingRevisionTimeoutMs: 2500 })
	let liveView = { mode: 'story', storageRevision: 10, regenInProgress: false }
	const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
	const previous = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT]
	globalThis.window = dom.window
	globalThis.document = dom.window.document
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const context = vm.createContext({
		React, tavernModernUi,
		window: dom.window,
		document: dom.window.document,
		CustomEvent: dom.window.CustomEvent,
		HTMLElement: dom.window.HTMLElement,
		isPlayMode: mode => mode === 'story',
		useLiveTavernView: () => ({ view: liveView }),
		DshUi: {
			Tooltip: ({ children }) => children,
			IconCheckOutlineRegular: () => null,
			IconCopyOutlineRegular: () => null,
			IconEditOutlineRegular: () => null,
			IconBranchOutlineRegular: () => null,
			writeClipboard: async () => true
		},
		setTimeout: dom.window.setTimeout.bind(dom.window),
		clearTimeout: dom.window.clearTimeout.bind(dom.window),
		console,
		Map, Set, WeakMap, Array, Object, Number, String, Boolean, Math, Date, RegExp, Error, Promise, JSON
	})
	vm.runInContext(styleRefSource, context)
	vm.runInContext(transitionsSource, context)
	vm.runInContext(dataSource, context)
	vm.runInContext(listSource, context)
	const feature = context.createTavernStoryTranscriptFeature({ transitions })
	const root = createRoot(dom.window.document.getElementById('root'))
	t.after(async () => {
		await act(async () => root.unmount())
		dom.window.close()
		globalThis.window = previous[0]
		globalThis.document = previous[1]
		globalThis.IS_REACT_ACT_ENVIRONMENT = previous[2]
	})
	const doc = dom.window.document
	const oldTranscript = buildTranscript([
		{ role: 'user', text: '继续前行', messageUid: 'u-user' },
		{ role: 'assistant', turn: 2, text: '旧版本正文', messageUid: 'u-reply', swipeId: 0 }
	], 10)
	const midRegenTranscript = buildTranscript([
		{ role: 'user', text: '继续前行', messageUid: 'u-user' },
		{ role: 'assistant', turn: 2, text: '旧版本正文', messageUid: 'u-reply', swipeId: 0 }
	], 11)
	const committedTranscript = buildTranscript([
		{ role: 'user', text: '继续前行', messageUid: 'u-user' },
		{ role: 'assistant', turn: 2, text: '流式完成后已提交的新正文', messageUid: 'u-reply', swipeId: 1 }
	], 12)

	await act(async () => {
		root.render(React.createElement(feature.StoryTranscriptList, {
			transcript: oldTranscript, partial: null, running: false, view: { mode: 'story', storageRevision: 10 }, sessionId: 's-regen-settle'
		}))
	})

	// 1. 点击重生成：进入 leaving -> settled 骨架
	let token = 0
	await act(async () => { token = transitions.startRegenerate('s-regen-settle', { transcript: oldTranscript }) })
	await act(async () => { clock.advance(200) })
	assert.equal(doc.querySelector('[data-row-key="turn:2"]').getAttribute('data-story-transition'), 'regen-waiting')

	// 2. 服务端写入 regenInProgress (rev=11) 并开始流式输出
	liveView = { mode: 'story', storageRevision: 11, regenInProgress: true, streamingMessageUid: 'u-reply', latestAssistantTurn: 2 }
	await act(async () => {
		root.render(React.createElement(feature.StoryTranscriptList, {
			transcript: oldTranscript,
			partial: { turn: 5, step: 0, blocks: [{ kind: 'text', text: '流式完成后已提交的新正文' }] },
			running: true,
			view: { mode: 'story', storageRevision: 10 },
			sessionId: 's-regen-settle'
		}))
	})
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /流式完成后已提交的新正文/)

	// 3. 流式期间 transcript 收到 rev=11（仍为旧正文，regenInProgress=true）：不得清空流式缓存或变骨架
	await act(async () => {
		root.render(React.createElement(feature.StoryTranscriptList, {
			transcript: midRegenTranscript,
			partial: { turn: 5, step: 0, blocks: [{ kind: 'text', text: '流式完成后已提交的新正文' }] },
			running: true,
			view: { mode: 'story', storageRevision: 11, regenInProgress: true, streamingMessageUid: 'u-reply', latestAssistantTurn: 2 },
			sessionId: 's-regen-settle'
		}))
	})
	assert.equal(doc.querySelector('[data-row-key="turn:2"] .dsh-tavern-story-regen-skeleton'), null, '重生成中间版本到达时已流出的正文不得变骨架')
	assert.match(doc.querySelector('[data-row-key="turn:2"]').textContent, /流式完成后已提交的新正文/)

	// 4. 流式结束且服务端已提交 rev=12，但 regenBody RPC 仍在等待后台结算（尚未调用 transitions.commit）
	liveView = { mode: 'story', storageRevision: 12, regenInProgress: false, streamingMessageUid: null, latestAssistantTurn: 2 }
	await act(async () => {
		root.render(React.createElement(feature.StoryTranscriptList, {
			transcript: committedTranscript,
			partial: null,
			running: false,
			view: { mode: 'story', storageRevision: 12, regenInProgress: false },
			sessionId: 's-regen-settle'
		}))
	})
	const settledRow = doc.querySelector('[data-row-key="turn:2"]')
	assert.equal(settledRow.querySelector('.dsh-tavern-story-regen-skeleton'), null, '已提交新正文在等待 regenBody RPC 返回期间不得被骨架重新遮住')
	assert.equal(settledRow.getAttribute('data-story-transition'), null)
	assert.match(settledRow.textContent, /流式完成后已提交的新正文/)
	assert.equal(transitions.getSnapshot('s-regen-settle').regenPhase, null, '乐观 regen 状态应在落盘后自动退休，连带解除 GAL 舞台等待态')

	// 5. 随后 regenBody RPC 返回调用 commit：已清理应静默无副作用
	transitions.commit('s-regen-settle', token)
	assert.equal(transitions.getSnapshot('s-regen-settle').regenPhase, null)

	// 6. 单独验证：若 transcript 已先于 commit 推进到新版本，commit() 应 0ms 立即释放而不等待 2500ms
	const token2 = transitions.startRegenerate('s-commit-fast', { transcript: oldTranscript })
	transitions.reconcileTranscript('s-commit-fast', committedTranscript)
	transitions.commit('s-commit-fast', token2)
	assert.equal(transitions.getSnapshot('s-commit-fast').regenPhase, null, '已观测到更新 revision 时 commit 不应再等 2500ms 超时')
})
