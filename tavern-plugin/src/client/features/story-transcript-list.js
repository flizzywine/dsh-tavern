// 故事历史的楼层列表。它直接消费 chat.messages 的故事投影，不按 native
// turn 分组，不扫描 sessionEvents，也不复用旧 DOM 隐藏行的 data-chat-flow-kind。
// 列表和原生 ChatFlow 一样直接返回行，槽锚点保持 display:contents，宿主继续负责滚动。

const TAVERN_STORY_TRANSCRIPT_LABELS = Object.freeze({ code: Object.freeze({ copyLabel: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制"), copiedLabel: (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") }), footnotes: (globalThis.__dshTavernT?.("common.49a132a7") ?? "脚注") })
const TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS = Object.freeze([])
const TAVERN_STORY_NATIVE_NODE_KINDS = Object.freeze({ 'manual-compaction': true, compaction: true, command: true })
const TAVERN_STORY_DISCLOSURE_RESET = Object.freeze({
	subscribe: function () { return function () {} },
	getSnapshot: function () { return 0 }
})

function storyFallbackGroupAction() {
	return React.useRef(null)
}

function storyNodeTurnData(node) {
	const loc = node && node.location
	return loc && (loc.kind === 'turn' || loc.kind === 'step') && loc.turn ? loc.turn.data : undefined
}

function storyRowAnchorSeq(row, nativeTurns) {
	if (!nativeTurns || typeof nativeTurns.get !== 'function') return null
	const turn = Number(row && row.legacyTurn)
	if (!Number.isSafeInteger(turn) || turn < 0) return null
	const loc = nativeTurns.get(turn)
	if (!loc) return null
	if (row.role === 'user') return loc.start && Number.isSafeInteger(loc.start.seq) ? loc.start.seq : null
	if (loc.end && Number.isSafeInteger(loc.end.seq)) return loc.end.seq
	return loc.start && Number.isSafeInteger(loc.start.seq) ? loc.start.seq : null
}

function storyRowProjectionTurn(row) {
	return row.role === 'assistant'
		? (Number.isInteger(row.message?.turn) ? row.message.turn : (row.greeting ? 1 : 0)) : 0
}

function storyRowProjection(row, turn, view, storyView) {
	if (!row.streaming && row.key === 'turn:' + String(turn) && typeof tavernProjectionForTurn === 'function') {
		return tavernProjectionForTurn(view, turn) || tavernProjectionForTurn(storyView, turn) || row.projection
	}
	return row.projection
}

function useStoryRowMedia(sessionId, projectionTurn, playView, streaming) {
	const pluginMedia = typeof useTavernPluginMedia === 'function'
		? useTavernPluginMedia(sessionId, projectionTurn, playView, streaming)
		: { key: null, items: [] }
	const pluginText = playView && typeof createTavernPluginTextContext === 'function'
		? createTavernPluginTextContext({ items: pluginMedia.items, extras: [], sessionId, turn: projectionTurn, streaming })
		: null
	return { pluginMedia, pluginText }
}

function storyRowFrameOptions(props) {
	return {
		helperContext: props.helperView?.tavernHelper,
		helperContextReader: function () {
			const current = typeof liveTavernView !== 'undefined' && liveTavernView && typeof liveTavernView.getSnapshot === 'function'
				? liveTavernView.getSnapshot(String(props.sessionId || '')).view : null
			const currentRevision = Number(current && (current.storageRevision ?? (current.tavernHelper && current.tavernHelper.stateRevision)))
			const fallbackRevision = Number(props.helperView && (props.helperView.storageRevision ?? (props.helperView.tavernHelper && props.helperView.tavernHelper.stateRevision)))
			if (current && current.tavernHelper && !(Number.isSafeInteger(currentRevision) && Number.isSafeInteger(fallbackRevision) && currentRevision < fallbackRevision)) {
				return current.tavernHelper
			}
			return (props.helperView && props.helperView.tavernHelper) || (current && current.tavernHelper)
		},
		frameSizing: props.helperView?.tavernRuntimePolicy?.frameSizing,
		trustedCardMode: props.helperView?.tavernRuntimePolicy?.trustedCardMode !== false,
		frameOwner: props.frameOwner,
		executeSlash: props.executeSlash
	}
}

function storyRowStatus(props, row, latest) {
	return latest === true && !row.streaming && props.helperView?.statusBarPlacement === 'body'
		&& typeof TavernPersistentStatusRuntime === 'function'
		? React.createElement(TavernPersistentStatusRuntime, { sessionId: String(props.sessionId || ''), view: props.helperView, executeSlash: props.executeSlash, panels: 'status' })
		: null
}

function storyRowAsyncHtmlFrameKeys(projection, options) {
	if (!projection || typeof projectionPartsOf !== 'function' || typeof options.deferHtml === 'function') return []
	const parts = projectionPartsOf(projection)
	const keys = []
	let htmlOrdinal = 0
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index]
		if (!part || part.kind !== 'html') continue
		const htmlKey = 'html:' + String(htmlOrdinal++)
		const content = String(part.content !== undefined ? part.content : part.html || '')
		const inline = options.trustedCardMode !== false && typeof parseTavernInlineFragment === 'function'
			&& typeof window !== 'undefined' && window.document
			&& Boolean(parseTavernInlineFragment(content, window.document))
		if (!inline) keys.push(htmlKey)
	}
	return keys
}

function storyRowNeedsHtmlHandoff(streamedText, projection, options) {
	const trimmedStream = String(streamedText || '').trim()
	if (!trimmedStream || !projection || typeof projectionPartsOf !== 'function') return []
	const frameKeys = storyRowAsyncHtmlFrameKeys(projection, options)
	if (!frameKeys.length) return []
	const parts = projectionPartsOf(projection)
	const markdownLen = parts.reduce(function (sum, part) {
		return part && part.kind === 'markdown' ? sum + String(part.text || '').trim().length : sum
	}, 0)
	// 只有异步 HTML iframe 取代了流式正文（无 markdown 段，或剩余 markdown 显著短于流式原文）时才保留流式原文过渡。
	if (markdownLen === 0 || markdownLen < trimmedStream.length * 0.5) return frameKeys
	return []
}

function storyRowTextLength(projection, text) {
	// HTML can carry megabytes of assets without taking up many lines on screen.
	if (Array.isArray(projection?.parts)) {
		return projection.parts.reduce(function (count, part) {
			if (part?.kind === 'markdown') return count + String(part.text || '').length
			return count + (part?.kind === 'html' ? 200 : 0)
		}, 0)
	}
	if (projection?.mode === 'html' || projection?.mode === 'rich') return 200
	return String(projection?.text ?? text ?? '').length
}

function placeStoryNativeNodes(rows, nativeFlowNodes, nativeTurns, transcriptFrom) {
	const before = [], after = new Map(), tail = []
	if (!Array.isArray(nativeFlowNodes) || !nativeFlowNodes.length) return { before, after, tail }
	const anchors = []
	for (let index = 0; index < rows.length; index++) {
		const seq = storyRowAnchorSeq(rows[index], nativeTurns)
		if (seq !== null) anchors.push({ index, seq })
	}
	if (!anchors.length) {
		for (const node of nativeFlowNodes) tail.push(node)
		return { before, after, tail }
	}
	const firstSeq = anchors[0].seq
	const paged = Number.isInteger(transcriptFrom) && transcriptFrom > 0
	for (const node of nativeFlowNodes) {
		const seq = node && Number.isSafeInteger(node.anchorSeq) ? node.anchorSeq : null
		if (seq === null) { tail.push(node); continue }
		if (seq < firstSeq) {
			if (!paged) before.push(node)
			continue
		}
		let slot = anchors[0].index
		for (let i = 0; i < anchors.length; i++) {
			if (anchors[i].seq <= seq) slot = anchors[i].index
			else break
		}
		let bucket = after.get(slot)
		if (!bucket) { bucket = []; after.set(slot, bucket) }
		bucket.push(node)
	}
	return { before, after, tail }
}

function TavernStoryMarkdown(props) {
	const text = String(props.text === undefined || props.text === null ? '' : props.text)
	const labels = props.labels || TAVERN_STORY_TRANSCRIPT_LABELS
	if (typeof TavernColoredMarkdown === 'function') {
		return React.createElement(TavernColoredMarkdown, {
			text: text,
			streaming: props.streaming === true,
			labels: labels,
			codeLabels: labels.code
		})
	}
	if (typeof DshUi !== 'undefined' && DshUi && typeof DshUi.MarkdownText === 'function') {
		return React.createElement('div', { className: 'dsh-tavern-story-markdown' },
			React.createElement(DshUi.MarkdownText, { text: text, labels: labels }))
	}
	return React.createElement('div', { className: 'dsh-tavern-story-markdown', style: { whiteSpace: 'pre-wrap' } }, text)
}

// 故事楼层的按需挂载。长故事一层正文就有上千个节点（一轮几十个对话气泡，各带头像、名字和配音按钮），
// 几十层全挂着时，页面只为读者看不到的楼层就占掉几百 MB，舞台盖住正文时也一样。
// 这里只让读者附近（滚动区上下各约一屏半）的楼层挂着；其余楼层留一个同样标记、同样高度的空楼层
// （量过的按量到的高度，没挂过的按字数估），滚到附近再挂回来。舞台盖住这一局时，被盖住的楼层全部收起。
// 宿主的滚动锚点、楼层跳转（turn-rail.js）照旧认 data-chat-anchor-key / data-story-row / data-floor，空楼层都带着。
// 楼层挂上或收起时，读者眼前那一行留在原处（宿主的滚动区关了浏览器自带的滚动锚定）。
// 没有 IntersectionObserver 的环境不收楼层。

const TAVERN_STORY_ROW_MARGIN = '150% 0px'

// Share one document-class observer per document; only watch bubble text edits in phone mode.
const storyPhoneWatches = new WeakMap()
function watchStoryPhoneLayout(node, sync, edit) {
	const doc = node.ownerDocument
	const Observer = doc.defaultView?.MutationObserver
	const isPhone = () => doc.documentElement.classList.contains('dsh-fork-phone-play')
	if (typeof Observer !== 'function') {
		sync(isPhone())
		return () => {}
	}
	let watch = storyPhoneWatches.get(doc)
	if (!watch) {
		watch = { phone: isPhone(), clients: new Set(), observer: null }
		watch.observer = new Observer(() => {
			const active = isPhone()
			if (watch.phone === active) return
			watch.phone = active
			for (const client of Array.from(watch.clients)) {
				if (watch.clients.has(client)) client.update(active)
			}
		})
		watch.observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['class'] })
		storyPhoneWatches.set(doc, watch)
	}
	const client = {
		edits: null,
		update(phone) {
			client.edits?.disconnect()
			client.edits = null
			sync(phone)
			if (!phone || typeof edit !== 'function' || !watch.clients.has(client)) return
			client.edits = new Observer(records => {
				if (watch.phone && watch.clients.has(client)) edit(records)
			})
			client.edits.observe(node, { childList: true, characterData: true, subtree: true })
		}
	}
	watch.clients.add(client)
	const active = isPhone()
	if (watch.phone !== active) {
		watch.phone = active
		for (const item of Array.from(watch.clients)) {
			if (watch.clients.has(item)) item.update(active)
		}
	} else {
		client.update(watch.phone)
	}
	return () => {
		if (!watch.clients.delete(client)) return
		client.edits?.disconnect()
		client.edits = null
		if (watch.clients.size) return
		watch.observer.disconnect()
		storyPhoneWatches.delete(doc)
	}
}

function storyRowScrollerFollowingTail(scroller) {
	if (!scroller) return false
	if (typeof scroller.hasAttribute === 'function' && scroller.hasAttribute('data-chat-following-tail')) return true
	if (typeof scroller.closest === 'function' && scroller.closest('[data-chat-following-tail]')) return true
	if (typeof scroller.querySelector === 'function' && scroller.querySelector('[data-chat-following-tail]')) return true
	return false
}

function createTavernStoryRowWindow(notify) {
	const near = new Set(), measured = new Map(), estimated = new Map(), chars = new Map(), elements = new Map(), refs = new Map()
	let measuredHeightSum = 0, measuredCharSum = 0
	let observer = null, root = null, resizer = null, pending = false, disposed = false, anchor = null
	const supported = typeof IntersectionObserver === 'function' && typeof ResizeObserver === 'function'
	function setMeasuredHeight(key, nextHeight) {
		const prev = measured.get(key)
		if (prev === nextHeight) return
		const charCount = chars.get(key)
		if (prev !== undefined) {
			if (charCount !== undefined) measuredHeightSum -= prev
		} else if (charCount !== undefined) {
			measuredCharSum += charCount
		}
		measured.set(key, nextHeight)
		if (charCount !== undefined) measuredHeightSum += nextHeight
	}
	function setRowChars(key, nextChars) {
		const prev = chars.get(key)
		if (prev === nextChars) return
		const height = measured.get(key)
		if (height !== undefined) {
			if (prev !== undefined) measuredCharSum -= prev
			else measuredHeightSum += height
			measuredCharSum += nextChars
		}
		chars.set(key, nextChars)
	}
	// 读者眼前的那一行（滚动区顶边下的第一行）和它离顶边多远。
	// 楼层在 DOM 中按从上到下严格递增，二分查找避免长对话每次捕获遍历数百次 getBoundingClientRect。
	// 宿主正在跟随底部时，由宿主负责把视口贴在最新消息：此时不捕获上方旧行锚点，
	// 避免发送新消息或软键盘收起后 restore() 把滚动条拉回上一轮并打断跟尾态。
	function capture() {
		if (anchor || !root || !root.isConnected) return
		if (storyRowScrollerFollowingTail(root)) return
		const top = root.getBoundingClientRect().top
		const jumpToken = typeof root.getAttribute === 'function' ? (root.getAttribute('data-story-jump-token') || '') : ''
		const rows = root.querySelectorAll('[data-story-row][data-row-key]')
		const len = rows.length
		if (!len) return
		let lo = 0, hi = len - 1, hit = -1, hitBox = null
		while (lo <= hi) {
			const mid = (lo + hi) >>> 1
			const box = rows[mid].getBoundingClientRect()
			if (box.bottom > top) {
				hit = mid
				hitBox = box
				hi = mid - 1
			} else {
				lo = mid + 1
			}
		}
		if (hit >= 0) {
			anchor = {
				key: rows[hit].getAttribute('data-row-key'),
				offset: hitBox.top - top,
				scrollTop: Number(root.scrollTop) || 0,
				jumpToken: jumpToken
			}
		}
	}
	function changed() {
		if (pending || disposed) return
		capture()
		pending = true
		Promise.resolve().then(function () { pending = false; if (!disposed) notify() })
	}
	function observeAll() {
		observer = new IntersectionObserver(function (entries) {
			let moved = false
			for (const entry of entries) {
				const key = entry.target.getAttribute('data-row-key')
				if (!key || elements.get(key) !== entry.target) continue
				if (entry.isIntersecting !== near.has(key)) {
					moved = true
					if (entry.isIntersecting) near.add(key)
					else near.delete(key)
				}
			}
			if (moved) changed()
		}, { root: root, rootMargin: TAVERN_STORY_ROW_MARGIN })
		for (const element of elements.values()) observer.observe(element)
	}
	// For mobile browsers without native overflow-anchor: offset height changes on mounted rows
	// that were completely above the reading viewport, adding only the delta to current scrollTop
	// so gesture displacement between layout passes is preserved.
	const liveSizes = new Map()
	let lastTop = 0
	function rememberTop(force) {
		if (!root) return
		const top = root.scrollTop
		const maxTop = Math.max(0, root.scrollHeight - root.clientHeight)
		if (force !== true && top < lastTop && top >= maxTop - 1) return
		lastTop = top
	}
	function compensateChanges(changes) {
		if (!changes.length || !root?.isConnected || 'overflowAnchor' in root.style) return
		if (!root.ownerDocument.documentElement.classList.contains('dsh-fork-phone-play')) return
		if (storyRowScrollerFollowingTail(root)) return
		const top = root.scrollTop
		if (top <= 0) return
		const viewportTop = root.getBoundingClientRect().top + root.clientTop
		const maxTop = Math.max(0, root.scrollHeight - root.clientHeight)
		const clamped = lastTop > maxTop ? lastTop - top : 0
		if (changes.length > 1) {
			changes.sort((a, b) => a.row === b.row ? 0 : (a.row.compareDocumentPosition(b.row) & 4 ? -1 : 1))
		}
		let cumulative = 0, adjustment = 0
		for (const change of changes) {
			cumulative += change.delta
			const previousBottom = change.row.getBoundingClientRect().bottom - cumulative - (change.delta < 0 ? clamped : 0)
			if (previousBottom <= viewportTop) adjustment += change.delta
		}
		if (!adjustment) return
		const shift = adjustment + (adjustment < 0 ? clamped : 0)
		if (shift) {
			root.scrollTop = top + shift
			rememberTop(true)
		}
	}
	function recordLiveSize(row, height, width) {
		if (!height || !width) return null
		const previous = liveSizes.get(row)
		liveSizes.set(row, { height, width })
		if (!previous || previous.width !== width || previous.height === height) return null
		return { row, delta: height - previous.height }
	}
	// Rebase live measurements after jumps or explicit restore() so late ResizeObserver notifications
	// do not apply the same height change a second time.
	function rebase() {
		rememberTop()
		for (const row of liveSizes.keys()) {
			const { height, width } = row.getBoundingClientRect()
			if (height && width) liveSizes.set(row, { height, width })
		}
	}
	// Handle image load or pending-placeholder updates synchronously by collecting all outstanding
	// row-height changes in the current layout pass so simultaneous resizes never misclassify a row.
	function onMediaSize(event) {
		if (!liveSizes.size || (event.type === 'load' && event.target.tagName !== 'IMG')) return
		const row = event.target.closest('[data-story-row]')
		if (!liveSizes.has(row)) return
		const changes = []
		for (const candidate of liveSizes.keys()) {
			const rect = candidate.getBoundingClientRect()
			const change = recordLiveSize(candidate, rect.height, rect.width)
			if (change) changes.push(change)
		}
		if (changes.length) compensateChanges(changes)
	}
	function onResize(entries) {
		const first = measured.size === 0
		const changes = []
		for (const entry of entries) {
			const row = entry.target
			const key = row.getAttribute('data-row-key')
			if (!key || elements.get(key) !== row) continue
			const size = entry.borderBoxSize?.[0]
			const height = size?.blockSize ?? entry.contentRect.height
			// 被舞台盖住、或所在面板收起时量到 0，不当真。
			if (height > 0) setMeasuredHeight(key, Math.round(height))
			const change = recordLiveSize(row, height, size?.inlineSize ?? entry.contentRect.width)
			if (change) changes.push(change)
		}
		if (changes.length) compensateChanges(changes)
		// 第一次量到真实楼层后，没挂过的楼层按量到的每字高度重估一次（之前是按默认值估的）。
		if (first && measured.size) { estimated.clear(); changed() }
	}
	function disconnectRoot() {
		observer?.disconnect()
		root?.removeEventListener('load', onMediaSize, true)
		root?.removeEventListener('dsh-tavern-media-pending', onMediaSize)
		root?.removeEventListener('scroll', rememberTop)
		root?.removeEventListener('beforematch', rebase)
		liveSizes.clear()
		lastTop = 0
	}
	function watch(key, element) {
		const previous = elements.get(key)
		if (previous === element) return
		if (previous) { observer?.unobserve(previous); resizer?.unobserve(previous); liveSizes.delete(previous) }
		if (!element) { elements.delete(key); return }
		elements.set(key, element)
		// 宿主的滚动区：隐式视口根会被滚动区的裁剪抵消掉 rootMargin（bubbles.js 同理）。
		const scroller = element.closest('[data-conversation-scroll]')
		if (!observer || scroller !== root) {
			disconnectRoot()
			root = scroller
			if (root && !('overflowAnchor' in root.style)) {
				root.addEventListener('load', onMediaSize, true)
				root.addEventListener('dsh-tavern-media-pending', onMediaSize)
				rememberTop()
				root.addEventListener('scroll', rememberTop, { passive: true })
				root.addEventListener('beforematch', rebase)
			}
			observeAll()
		} else observer.observe(element)
		if (!element.hasAttribute('data-story-held')) {
			resizer ||= new ResizeObserver(onResize)
			resizer.observe(element)
		}
	}
	return {
		supported: supported,
		refFor(key) {
			if (!refs.has(key)) refs.set(key, function (element) { if (!disposed) watch(key, element) })
			return refs.get(key)
		},
		near(key) { return near.has(key) },
		// 收起的楼层的高度：量过的用量到的；没量过的按已量楼层每字多高来估（一层都没量过时每字 1.5px），
		// 估过一次就不再随别的楼层变，免得每次重绘都挪动读者上方的内容。
		height(key, textLength) {
			if (measured.has(key)) return measured.get(key)
			let estimate = estimated.get(key)
			if (!estimate || estimate.textLength !== textLength) {
				if (estimate) capture()
				const pixels = Math.round(textLength * (measuredCharSum > 0 ? measuredHeightSum / measuredCharSum : 1.5))
				estimate = { textLength, height: Math.max(120, Math.min(32000, pixels)) }
				estimated.set(key, estimate)
			}
			setRowChars(key, textLength)
			return estimate.height
		},
		remember(key, textLength) { setRowChars(key, textLength) },
		// 提交之后、绘制之前：把读者眼前那一行挪回原来的位置。
		// 若捕获之后宿主已进入跟尾态（例如用户发送了新输入）或滚动条已被主动移动，则不再拉回旧位置。
		restore() {
			const held = anchor
			anchor = null
			if (!held || !root || !root.isConnected) return
			if (storyRowScrollerFollowingTail(root)) return
			if (Math.abs((Number(root.scrollTop) || 0) - held.scrollTop) > 1) return
			const jumpToken = typeof root.getAttribute === 'function' ? (root.getAttribute('data-story-jump-token') || '') : ''
			if (jumpToken !== held.jumpToken) return
			const row = root.querySelector('[data-row-key="' + CSS.escape(held.key) + '"]')
			if (!row) return
			const delta = row.getBoundingClientRect().top - root.getBoundingClientRect().top - held.offset
			if (Math.abs(delta) >= 1) {
				root.scrollTop += delta
				rebase()
			}
		},
		dispose() {
			disposed = true
			disconnectRoot()
			resizer?.disconnect()
			elements.clear(); near.clear()
		}
	}
}

function useTavernStoryRowWindow(sessionId) {
	const [, setVersion] = React.useState(0)
	const holder = React.useRef(null)
	if (!holder.current || holder.current.sessionId !== sessionId) {
		holder.current?.window.dispose()
		holder.current = { sessionId: sessionId, window: createTavernStoryRowWindow(function () { setVersion(function (value) { return value + 1 }) }) }
	}
	React.useEffect(function () { return function () { holder.current?.window.dispose() } }, [])
	React.useLayoutEffect(function () { holder.current.window.restore() })
	// 舞台盖住这一局时（gal-stage-active.cjs），被盖住的楼层收起；离开舞台时按读者位置挂回。
	const covered = React.useSyncExternalStore(
		typeof galActive === 'undefined' ? function () { return function () {} } : galActive.subscribe,
		function () { return Boolean(sessionId) && typeof galActive !== 'undefined' && galActive.get() === sessionId })
	return { window: holder.current.window, covered: covered }
}

// The story list and the host's native reply footer expose the same version
// picker. Only the list consumes the story mutation and the returned view.
function TavernReplyVersionNav(props) {
	const h = React.createElement
	const [switching, setSwitching] = React.useState(false)
	const count = Number(props.count)
	if (!Number.isSafeInteger(count) || count < 2) return null
	const current = Math.max(0, Math.min(count - 1, Math.trunc(Number(props.swipeId)) || 0))
	const disabled = switching || Boolean(props.disabled)
	const position = (current + 1) + '/' + count
	async function select(next) {
		if (disabled || next < 0 || next >= count || next === current) return
		const id = String(props.sessionId || '')
		const action = globalThis.__dshTavernT?.('replyVersion.switch') ?? '切换正文版本'
		setSwitching(true)
		try {
			const result = await rpc('switchReplyVersion', {
				swipeId: next,
				...(props.turn ? { turn: props.turn } : {}),
				...(props.messageUid ? { messageUid: props.messageUid } : {})
			}, id)
			props.onSwitched?.(id, result)
			tavernErrorHub.resolve(action)
		} catch (error) {
			tavernErrorHub.report(action, error)
		} finally {
			liveTavernView.invalidate(id)
			if (typeof tavernStoryInputChanged === 'function') tavernStoryInputChanged(window, id)
			setSwitching(false)
		}
	}
	function arrow(next, label, path) {
		return h('button', {
			type: 'button', className: 'dsh-tavern-reply-version-btn', disabled: disabled || next < 0 || next >= count,
			'aria-label': label, title: label, onClick: () => void select(next)
		}, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
			h('path', { d: path })))
	}
	return h('span', { className: 'dsh-tavern-reply-version-nav', role: 'group',
		'aria-busy': switching || undefined,
		'aria-label': globalThis.__dshTavernT?.('replyVersion.label', { p0: position }) ?? ('正文版本 ' + position) },
		arrow(current - 1, globalThis.__dshTavernT?.('replyVersion.previous') ?? '上一版正文', 'M10 3.5L5.5 8 10 12.5'),
		h('span', { className: 'dsh-tavern-reply-version-count', 'aria-live': 'polite' }, position),
		arrow(current + 1, globalThis.__dshTavernT?.('replyVersion.next') ?? '下一版正文', 'M6 3.5L10.5 8 6 12.5'))
}

// liveTavernView 只提供 Helper、变量和后台状态，不参与正文行的显隐。

function createTavernStoryTranscriptFeature(deps) {
	if (typeof tavernStoryTranscriptRows !== 'function' || typeof tavernStoryTranscriptStreamRows !== 'function') {
		throw new Error((globalThis.__dshTavernT?.("storyTranscriptList.2cfcdfda") ?? "故事历史列表缺少数据模块：先包含 features/story-transcript-data.js"))
	}
	const options = deps || {}
	const replyActions = options.replyActions
	const transitions = options.transitions || (typeof tavernOptimisticStoryTransitions !== 'undefined' ? tavernOptimisticStoryTransitions : null)
	const noopTransitionSubscribe = function () { return function () {} }
	const compactionPaths = [['contextCompaction']]
	const useCompaction = typeof options.useCompactionState === 'function'
		? options.useCompactionState
		: function () { return { running: false, operation: null } }
	const h = React.createElement
	const data = options.dataModule || createTavernStoryTranscriptDataModule({ rpc: options.rpc })
	const labels = options.labels || TAVERN_STORY_TRANSCRIPT_LABELS
	const renderText = typeof options.markdown === 'function'
		? options.markdown
		: function (text, info) { return h(TavernStoryMarkdown, { text: text, labels: labels, streaming: Boolean(info && info.streaming) }) }
	const renderProjection = typeof options.renderProjection === 'function' ? options.renderProjection
		: (typeof renderTavernProjection === 'function' ? renderTavernProjection : null)
	const canStageHtmlHandoff = typeof options.renderProjection !== 'function'
		? typeof renderTavernProjection === 'function'
		: options.enableHtmlHandoff === true
	const mode = options.mode || data.createModeStore()
	// 故事楼层是唯一展示模式；旧版本保存的“原生”偏好在升级后直接纠正。
	mode.set(true)
	let storyTranscriptStore = null
	let flowExecuteSlash = options.executeSlash || null
	let storyExternalHistory = options.externalHistory || null
	const mountedStories = new Set()
	const externalHistoryInstaller = options.externalHistoryInstaller ||
		(typeof installTavernStoryExternalHistory === 'function' ? installTavernStoryExternalHistory : null)

	function rowAttributes(row, transcript) {
		const turn = Number.isInteger(row.legacyTurn) && row.legacyTurn > 0 ? row.legacyTurn : row.floorNo
		return {
			role: 'listitem',
			'data-story-row': '',
			'data-story-transcript': transcript && transcript.source ? String(transcript.source) : 'story',
			'data-row-key': row.key,
			'data-chat-flow-key': row.key,
			'data-chat-anchor-key': row.key,
			'data-chat-turn': Number.isInteger(turn) && turn > 0 ? String(turn) : undefined,
			'data-role': row.role,
			'data-floor': row.floorNo === null ? undefined : String(row.floorNo),
			'data-greeting': row.greeting ? '' : undefined,
			'data-hidden': row.hidden ? 'true' : undefined,
			'data-legacy-turn': row.legacyTurn === null ? undefined : String(row.legacyTurn),
			'data-revision': transcript && transcript.revision !== undefined ? String(transcript.revision) : undefined,
			'data-from': transcript && Number.isInteger(transcript.from) ? String(transcript.from) : undefined,
			'data-to': transcript && Number.isInteger(transcript.to) ? String(transcript.to) : undefined,
			'data-floor-count': transcript && Number.isInteger(transcript.floorCount) ? String(transcript.floorCount) : undefined
		}
	}

	function StoryTranscriptMvuReceipt(props) {
		const { sessionId, turn } = props
		const state = useLiveTavernView(sessionId, 'story-receipt:' + String(turn),
			[['$mvuReceiptTurn', String(turn)], ['$settlementOwner', String(turn)], ['$receiptBusy']])
		const receipt = tavernMvuReceiptForTurn(state.view, turn)
		if (!receipt) return null
		return h(replyActions.Receipt, { sessionId, storyTurn: turn, receipt, view: state.view })
	}

	const emptyTurnTail = { subscribe: () => () => {}, getSnapshot: () => undefined }
	function StoryTranscriptTurnFooter({ host, nativeTurn }) {
		// Location data survives the story view's pruning of old native Chat nodes.
		const turn = host.useChat(snapshot => snapshot?.timeline?.turns?.get(nativeTurn))
		const source = turn?.data?.source?.('turn-tail') || emptyTurnTail
		const tail = React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
		const turnData = turn && turn.data
		const useGroupAction = typeof host.useGroupAction === 'function' ? host.useGroupAction : storyFallbackGroupAction
		const hookContext = React.useMemo(function () {
			return {
				turnData: turnData,
				disclosureReset: TAVERN_STORY_DISCLOSURE_RESET,
				useGroupAction: useGroupAction
			}
		}, [turnData, useGroupAction])
		if (!tail?.closing) return null
		// Without a messageId the host skips its assistant actions slot.
		const closing = { ...tail.closing, finalNode: { ...tail.closing.finalNode, messageId: undefined } }
		return h('div', { className: 'dsh-tavern-story-turn-footer' },
			host.renderSlot('conversation.chat.node', {
				node: { kind: 'turn-tail', location: { kind: 'turn', turn }, data: { ...tail, closing } },
				openFile: host.openFile
			}, { entryKey: 'turn-tail', hookContext: hookContext }))
	}

	function StoryTranscriptNativeNode(props) {
		const host = props.nodeHost
		const fallback = props.node
		const live = host && typeof host.useChatNode === 'function' && fallback && fallback.key ? host.useChatNode(fallback.key) : fallback
		const node = live || fallback
		const turnData = storyNodeTurnData(node)
		const useGroupAction = host && typeof host.useGroupAction === 'function' ? host.useGroupAction : storyFallbackGroupAction
		const hookContext = React.useMemo(function () {
			return {
				turnData: turnData,
				disclosureReset: TAVERN_STORY_DISCLOSURE_RESET,
				useGroupAction: useGroupAction
			}
		}, [turnData, useGroupAction])
		if (!node || !host || typeof host.renderSlot !== 'function') return null
		return h('div', {
			className: 'dsh-tavern-story-transcript-row dsh-tavern-story-native-node',
			'data-chat-flow-kind': node.kind,
			'data-chat-flow-key': node.key,
			'data-chat-anchor-key': node.key,
			'data-chat-node-key': node.key
		}, host.renderSlot('conversation.chat.node', {
			node: node,
			openFile: host.openFile,
			cwd: host.cwd
		}, { entryKey: node.kind, hookContext: hookContext }))
	}

	function StoryVisibilityIcon(props) {
		if (props.hidden) {
			return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
				h('path', { d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49' }),
				h('path', { d: 'M14.084 14.158a3 3 0 0 1-4.242-4.242' }),
				h('path', { d: 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143' }),
				h('path', { d: 'm2 2 20 20' }))
		}
		return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
			h('path', { d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' }),
			h('circle', { cx: '12', cy: '12', r: '3' }))
	}

	function storyVersionSwitched(id, result) {
		if (result?.view) liveTavernView.setView(id, result.view)
		window.dispatchEvent(new CustomEvent('dsh-tavern-story-mutated', { detail: { sessionId: id } }))
	}

	function storyRowButton(name, label, onClick, { hint, disabled, hidden } = {}, ...content) {
		return h(DshUi.Tooltip, { label: hint || label, side: 'bottom' },
			h('button', {
				type: 'button', className: 'dsh-tavern-story-row-action dsh-tavern-story-row-' + name + (hidden ? ' is-hidden' : ''),
				'aria-label': label, 'aria-pressed': hidden, 'data-hidden': hidden || undefined, disabled, onClick
			}, ...content))
	}

	function StoryTranscriptActions(props) {
		const row = props.row, transcript = props.transcript
		const [busy, setBusy] = React.useState('')
		const [copied, setCopied] = React.useState(false)
		const copyTimer = React.useRef(null)
		React.useEffect(function () { return function () { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current) } }, [])
		const messageIndex = row.absoluteIndex
		const revision = transcript && transcript.revision
		const usable = Number.isSafeInteger(messageIndex) && messageIndex >= 0 && revision !== null && revision !== undefined
			&& Number.isSafeInteger(Number(revision)) && Number(revision) >= 0 && !row.streaming
			&& !(row.role === 'user' && row.message && row.message.placeholder === true)
		if (!usable) return null
		const target = { role: row.role, messageIndex: messageIndex, revision: Number(revision),
			...(row.messageUid ? { messageUid: row.messageUid } : {}),
			...(row.message && typeof row.message.text === 'string' ? { text: row.message.text } : {}) }
		function report(label, error) {
			if (typeof tavernErrorHub !== 'undefined' && tavernErrorHub && typeof tavernErrorHub.report === 'function') tavernErrorHub.report(label, error)
		}
		async function edit(event, opener = event.currentTarget) {
			if (busy || typeof rpc !== 'function') return
			setBusy('edit')
			try {
				const id = String(props.sessionId || '')
				let result
				try { result = await rpc('getBodyEdit', target, id) }
				catch (error) {
					if (!/正文或会话已变化|输入或会话已变化|剧情已变化/.test(String(error && error.message || error))) throw error
					// A background header write can land between rendering and clicking.
					// Reading is side-effect free, so reopen at the current story revision.
					const latest = await rpc('getStoryTranscript', { sessionId: id }, id)
					const revision = Number(latest && latest.revision !== undefined ? latest.revision : latest && latest.storyTranscript && latest.storyTranscript.revision)
					if (!Number.isSafeInteger(revision) || revision < 0) throw error
					result = await rpc('getBodyEdit', Object.assign({}, target, { revision: revision }), id)
				}
				if (target.messageUid && result?.edit?.messageUid !== target.messageUid) throw new Error((globalThis.__dshTavernT?.("storyTranscriptList.0e96dcd3") ?? "这条消息已变化，请重新打开编辑"))
				if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dsh-tavern-open-body-edit', { detail: {
					sessionId: id, opener, edit: result.edit,
					texts: result.edit.parts.filter(function (part) { return part.kind === 'text' }).map(function (part) { return part.text })
				} }))
			} catch (error) { report(row.role === 'user' ? (globalThis.__dshTavernT?.("common.98e056db") ?? "编辑输入") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"), error) }
			finally { setBusy('') }
		}
		async function fork() {
			if (busy || typeof tavernConversationForkRequests === 'undefined') return
			setBusy('fork')
			try { await tavernConversationForkRequests.request({ sessionId: String(props.sessionId || ''), messageIndex: messageIndex, revision: Number(revision), messageUid: row.messageUid }) }
			catch (error) { report((globalThis.__dshTavernT?.("common.f8dd25ca") ?? "分叉对话"), error) }
			finally { setBusy('') }
		}
		async function toggleHidden() {
			if (busy || typeof rpc !== 'function') return
			const nextHidden = !row.hidden
			const id = String(props.sessionId || '')
			const hiddenToken = transitions && typeof transitions.startToggleHidden === 'function'
				? transitions.startToggleHidden(id, { uid: row.messageUid, key: row.key, absoluteIndex: messageIndex, hidden: nextHidden, baseRevision: Number(revision) })
				: 0
			setBusy('hide')
			try {
				const payload = Object.assign({}, target, { hidden: nextHidden })
				let result
				try { result = await rpc('setMessageHidden', payload, id) }
				catch (error) {
					if (!/剧情已变化|这条消息已变化/.test(String(error && error.message || error))) throw error
					const latest = await rpc('getStoryTranscript', { sessionId: id }, id)
					const latestRevision = Number(latest && latest.revision !== undefined ? latest.revision : latest && latest.storyTranscript && latest.storyTranscript.revision)
					if (!Number.isSafeInteger(latestRevision) || latestRevision < 0) throw error
					result = await rpc('setMessageHidden', Object.assign({}, payload, { revision: latestRevision }), id)
				}
				if (hiddenToken && transitions && typeof transitions.commitHidden === 'function') transitions.commitHidden(id, hiddenToken)
				if (result && result.view && typeof liveTavernView !== 'undefined' && liveTavernView && typeof liveTavernView.setView === 'function') {
					liveTavernView.setView(id, result.view)
				}
				if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dsh-tavern-story-mutated', { detail: { sessionId: id } }))
			} catch (error) {
				if (hiddenToken && transitions && typeof transitions.revertHidden === 'function') transitions.revertHidden(id, hiddenToken)
				report(nextHidden ? (globalThis.__dshTavernT?.("storyTranscriptList.0426a4fe") ?? "隐藏消息") : (globalThis.__dshTavernT?.("storyTranscriptList.0524a6a6") ?? "取消隐藏消息"), error)
			}
			finally { setBusy('') }
		}
		async function copy() {
			try {
				const ok = await DshUi.writeClipboard(String(row.text === undefined || row.text === null ? '' : row.text))
				if (!ok) return
				setCopied(true)
				if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
				copyTimer.current = window.setTimeout(function () { copyTimer.current = null; setCopied(false) }, 1000)
			} catch (error) { report((globalThis.__dshTavernT?.("storyTranscriptList.4091858e") ?? "复制消息"), error) }
		}
		const selector = typeof messageDeletionFeature !== 'undefined' && messageDeletionFeature && typeof messageDeletionFeature.storySelector === 'function'
			? messageDeletionFeature.storySelector(row.role, messageIndex, Number(revision), row.messageUid,
				row.message && typeof row.message.text === 'string' ? row.message.text : undefined,
				row.message && Number.isSafeInteger(row.message.swipeId) ? row.message.swipeId : undefined) : null
		const editLabel = row.role === 'user' ? (globalThis.__dshTavernT?.("common.295f07f9") ?? "编辑这条输入") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文")
		const copyLabel = copied ? (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") : (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")
		const copyButton = storyRowButton('copy', copyLabel, copy, {}, h(copied ? DshUi.IconCheckOutlineRegular : DshUi.IconCopyOutlineRegular))
		// Editing can open while a turn runs. Fork and visibility need an idle turn.
		const editButton = storyRowButton('edit', editLabel, edit, {
			disabled: Boolean(busy),
			hint: busy === 'edit' && (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…")
		}, h(DshUi.IconEditOutlineRegular))
		const hideLabel = row.hidden
			? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.f2a6d776", { p0: String(messageIndex) }) : ("取消隐藏 #" + String(messageIndex) + "（恢复发送给模型）"))
			: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.7e5d98e0", { p0: String(messageIndex) }) : ("隐藏消息 #" + String(messageIndex) + "（不发送给模型）"))
		const locked = Boolean(busy) || props.running === true
		const hideButton = storyRowButton('hide', hideLabel, toggleHidden, {
			disabled: locked, hidden: Boolean(row.hidden),
			hint: busy === 'hide' && (globalThis.__dshTavernT?.("common.30ea1651") ?? "正在更新…")
		}, h(StoryVisibilityIcon, { hidden: row.hidden }),
		row.hidden ? h('span', { className: 'dsh-tavern-story-row-hide-label' }, (globalThis.__dshTavernT?.("modClients.5fce4fb2") ?? "已隐藏")) : null)
		const forkButton = row.role === 'assistant' ? storyRowButton('fork', globalThis.__dshTavernT?.("common.8bda78f5") ?? "从这一轮分叉", fork, {
			disabled: locked,
			hint: busy === 'fork' && (globalThis.__dshTavernT?.("common.a45a4265") ?? "正在分叉…")
		}, h(DshUi.IconBranchOutlineRegular)) : null
		// Turn-based APIs need a unique saved turn. Old imports can repeat a turn
		// or have no turn at all, but still have a row identity and readable text.
		const turn = row.key === 'turn:' + row.legacyTurn ? row.legacyTurn : null
		const assistantActions = replyActions && row.role === 'assistant' && isPlayMode(props.view?.mode)
		const actionProps = { sessionId: props.sessionId, turn }
		const rowVersionCount = Number(row.message && row.message.replyVersionCount) || 0
		const viewVersion = props.latest && props.view && props.view.latestReplyVersion ? props.view.latestReplyVersion : null
		const versionCount = rowVersionCount > 1 ? rowVersionCount : (viewVersion && Number(viewVersion.count) > 1 ? Number(viewVersion.count) : 0)
		const versionSwipeId = rowVersionCount > 1
			? Math.max(0, Number(row.message && row.message.swipeId) || 0)
			: (viewVersion ? Math.max(0, Number(viewVersion.swipeId) || 0) : 0)
		const versionNav = props.latest && row.role === 'assistant' && !row.greeting && !row.streaming && versionCount > 1
			? h(TavernReplyVersionNav, {
				sessionId: props.sessionId,
				turn: turn || (viewVersion ? viewVersion.turn : null),
				messageUid: row.messageUid || (viewVersion ? viewVersion.messageUid : ''),
				swipeId: versionSwipeId,
				count: versionCount,
				disabled: locked || Boolean(props.view?.regenInProgress),
				onSwitched: storyVersionSwitched
			}) : null
		return h('div', { className: 'dsh-tavern-story-row-actions', 'data-story-latest-actions': props.latest || undefined },
			versionNav,
			row.role === 'user' ? hideButton : copyButton,
			editButton,
			row.role === 'user' ? copyButton : hideButton,
			assistantActions ? h('span', { className: 'dsh-fork-turn-actions' },
				turn ? h('span', { 'data-fork-turn': 'receipt' }, h(StoryTranscriptMvuReceipt, actionProps)) : null,
				props.latest && props.host ? h(replyActions.Latest, {
					...props.host, sessionId: props.sessionId, messageId: props.view.latestAssistantMessageId, onEdit: edit, editBusy: Boolean(busy)
				}) : null) : null,
			assistantActions && turn && props.latestTurn > turn && row.messageUid ? h(replyActions.RollbackTo, {
				...actionProps, floorNo: row.floorNo, messageUid: row.messageUid, running: props.running
			}) : null,
			forkButton,
			assistantActions && turn ? h(replyActions.Illustrate, actionProps) : null,
			selector ? h(messageDeletionFeature.Checkbox, { sessionId: String(props.sessionId || ''), selector: selector }) : null,
			props.turnFooter && row.role === 'assistant' && !row.greeting && !row.streaming && row.nativeTurn > 0
				? h(StoryTranscriptTurnFooter, { host: props.turnFooter, nativeTurn: row.nativeTurn }) : null)
	}

	function StoryLegacyGreeting(props) {
		const native = React.useRef(null), node = React.useRef(null)
		React.useLayoutEffect(function () {
			return mountTavernLegacyMessage({ node: node.current, native: native.current, source: props.source })
		}, [props.source])
		return h('div', { className: 'mes', mesid: '0', is_user: 'false' },
			h('div', { ref: native }, props.children),
			h('div', { ref: node, 'data-dsh-legacy-message': '0' }))
	}

	const memoComponent = typeof React.memo === 'function' ? React.memo : function (component) { return component }
	const HeldStoryRow = memoComponent(function HeldStoryRow({ row, transcript, windowRef, height }) {
		return h('article', Object.assign({}, rowAttributes(row, transcript), {
			ref: windowRef, 'data-story-held': '',
			className: 'dsh-tavern-story-transcript-row dsh-tavern-assistant dsh-tavern-story-floor dsh-tavern-story-held',
			style: { height: height + 'px' }
		}), h('div', { className: 'dsh-tavern-story-floor-head' },
			h('span', { className: 'dsh-tavern-story-floor-no' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.ebe98e33", { p0: String(row.floorNo) }) : ('第 ' + String(row.floorNo) + ' 楼')))))
	})

	const StoryTranscriptRow = memoComponent(function StoryTranscriptRow(props) {
		const row = props.row
		const transition = props.transition || (row.optimisticRegenDraft === true || row.serverRegenWaiting === true
			? { kind: 'regen', phase: 'settled', delayMs: 0, floorNo: row.floorNo } : null)
		const isRegenLeaving = Boolean(transition && transition.kind === 'regen' && transition.phase === 'leaving')
		const isRegenWaiting = Boolean(transition && transition.kind === 'regen' && transition.phase === 'settled')
		const isGenWaiting = !isRegenLeaving && !isRegenWaiting && row.optimisticGeneratingDraft === true
		const isRemoveLeaving = Boolean(transition && transition.kind === 'remove' && transition.phase === 'leaving')
		const isRemoveSettled = Boolean(transition && transition.kind === 'remove' && transition.phase === 'settled')
		const isRestoring = Boolean(transition && transition.kind === 'restore')
		const isUpdated = Boolean(transition && transition.kind === 'updated')
		const transitionAttr = isRegenLeaving ? 'regen-leaving'
			: isRegenWaiting ? 'regen-waiting'
			: isGenWaiting ? 'gen-waiting'
			: isRemoveLeaving ? 'remove-leaving'
			: isRemoveSettled ? 'remove-settled'
			: isRestoring ? 'restore'
			: isUpdated ? 'updated'
			: undefined
		const articleElRef = React.useRef(null)
		const setArticleRef = React.useCallback(function (node) {
			articleElRef.current = node
			if (typeof props.windowRef === 'function') props.windowRef(node)
			else if (props.windowRef && typeof props.windowRef === 'object') props.windowRef.current = node
		}, [props.windowRef])
		const prevWaitingRef = React.useRef(false)
		const [regenEnter, setRegenEnter] = React.useState(false)
		const emptyStreamSkeleton = Boolean(row.role === 'assistant' && row.streaming === true && !isRegenLeaving && !isRegenWaiting
			&& !isGenWaiting && String(row.text || '').trim() === '' && !row.reasoningText && !row.tool)
		React.useEffect(function () {
			const wasWaiting = prevWaitingRef.current
			const nowWaiting = isRegenLeaving || isRegenWaiting || isGenWaiting || emptyStreamSkeleton
			prevWaitingRef.current = nowWaiting
			if (wasWaiting && !nowWaiting && row.role === 'assistant' && row.streaming === true) {
				setRegenEnter(true)
				const timer = window.setTimeout(function () { setRegenEnter(false) }, 220)
				return function () { window.clearTimeout(timer) }
			}
			if (nowWaiting) setRegenEnter(false)
			return undefined
		}, [isRegenLeaving, isRegenWaiting, isGenWaiting, emptyStreamSkeleton, row.role, row.streaming])
		React.useLayoutEffect(function () {
			const el = articleElRef.current
			if (!el) return undefined
			if (isRemoveLeaving) {
				const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
				const height = rect && Number.isFinite(rect.height) ? Math.ceil(rect.height) : 0
				if (height > 0) el.style.setProperty('--dsh-leave-h', String(Math.min(height, 560)) + 'px')
				else el.style.removeProperty('--dsh-leave-h')
			} else if (!isRemoveSettled) {
				el.style.removeProperty('--dsh-leave-h')
			}
			return undefined
		}, [isRemoveLeaving, isRemoveSettled])
		const transitionStyle = transition && Number(transition.delayMs) > 0
			? { '--dsh-leave-delay': String(Number(transition.delayMs)) + 'ms' }
			: undefined
		const [renderRound, setRenderRound] = React.useState(false)
		const [damperExpanded, setDamperExpanded] = React.useState(false)
		const [, setHandoffTick] = React.useState(0)
		const handoffRef = React.useRef({ wasStreaming: false, text: '', active: false, completed: false, pending: new Set() })
		const floorNo = Number(row.floorNo) || 0
		const floorCount = Number(props.transcript && props.transcript.floorCount) || 0
		// Match the native assistant renderer: only the latest three floors mount
		// heavy card HTML automatically. Older prose stays visible immediately.
		const deferHtml = !renderRound && row.role === 'assistant' && floorNo > 0 && floorCount - floorNo >= 3
			? function () { setRenderRound(true) } : null
		const markdown = props.markdown || renderText
		const attributes = rowAttributes(row, props.transcript)
		const projectionTurn = storyRowProjectionTurn(row)
		const playView = projectionTurn > 0 && (typeof isPlayMode !== 'function' || isPlayMode(props.view && props.view.mode))
		// 原生 assistant-renderer 的插件媒体也必须出现在故事楼层里。媒体仍由
		// pluginMediaForTurn 按当前正文版本读取，不把附件复制进 transcript 快照。
		// Hook 在 user/assistant 分支前调用；用户行传空会话，不建立媒体订阅。
		const mediaSessionId = row.role === 'assistant' ? String(props.sessionId || '') : ''
		const turnView = typeof useTavernTurnView === 'function' ? useTavernTurnView(mediaSessionId) : null
		const { pluginMedia, pluginText } = useStoryRowMedia(mediaSessionId, projectionTurn, playView, row.streaming === true)
		const projection = row.role === 'assistant' ? storyRowProjection(row, projectionTurn, props.view, props.storyView) : null
		const trustedCardMode = props.helperView?.tavernRuntimePolicy?.trustedCardMode !== false
		const handoff = handoffRef.current
		if (row.role === 'assistant') {
			if (row.streaming === true) {
				if (handoff.active || handoff.completed) {
					handoff.active = false
					handoff.completed = false
					handoff.pending.clear()
				}
				if (String(row.text || '').trim() !== '') {
					handoff.wasStreaming = true
					handoff.text = row.text
				}
			} else if (canStageHtmlHandoff && handoff.wasStreaming && !handoff.active && !handoff.completed) {
				const frameKeys = storyRowNeedsHtmlHandoff(handoff.text, projection, { trustedCardMode: trustedCardMode, deferHtml: deferHtml })
				if (frameKeys.length > 0) {
					handoff.active = true
					handoff.pending = new Set(frameKeys)
				} else {
					handoff.wasStreaming = false
				}
			} else if (handoff.active) {
				const frameKeys = storyRowNeedsHtmlHandoff(handoff.text, projection, { trustedCardMode: trustedCardMode, deferHtml: deferHtml })
				if (!frameKeys.length) {
					handoff.active = false
					handoff.completed = false
					handoff.wasStreaming = false
					handoff.pending.clear()
				}
			}
		}
		const handoffActive = row.role === 'assistant' && handoff.active === true
		const handoffCompleted = row.role === 'assistant' && handoff.completed === true
		const onHandoffFrameReady = React.useCallback(function (frameKey) {
			const current = handoffRef.current
			if (!current.active) return
			current.pending.delete(frameKey)
			if (current.pending.size === 0) {
				current.active = false
				current.completed = true
				current.wasStreaming = false
				setHandoffTick(function (v) { return v + 1 })
			}
		}, [])
		React.useEffect(function () {
			if (!handoffActive) return undefined
			const timer = window.setTimeout(function () {
				const current = handoffRef.current
				if (!current.active) return
				current.active = false
				current.completed = true
				current.wasStreaming = false
				current.pending.clear()
				setHandoffTick(function (v) { return v + 1 })
			}, 4000)
			return function () { window.clearTimeout(timer) }
		}, [handoffActive])
		if (row.role === 'user') {
			const userText = row.text
			const templateDisplay = row.inputTurnKey && (props.view?.inputTemplateDisplays?.[row.inputTurnKey] ?? props.storyView?.inputTemplateDisplays?.[row.inputTurnKey])
			const userMessageId = Number.isSafeInteger(row.absoluteIndex) && row.absoluteIndex >= 0 ? row.absoluteIndex : null
			const renderedAttachments = typeof renderTavernUserAttachments === 'function' && Array.isArray(row.attachments) && row.attachments.length > 0
				? renderTavernUserAttachments({ sessionId: props.sessionId, loadImage: props.loadImage, renderFactorySlot: props.renderFactorySlot }, row.attachments, 'end')
				: null
			const showBubble = Boolean(templateDisplay) || userText !== '' || !renderedAttachments
			return h('article', Object.assign({}, attributes, {
				ref: setArticleRef,
				className: 'dsh-tavern-story-transcript-row dsh-tavern-user-row dsh-tavern-story-input' + (userMessageId !== null ? ' mes' : '') + (row.hidden ? ' dsh-tavern-story-hidden' : ''),
				'data-story-transition': transitionAttr,
				'aria-hidden': (isRemoveLeaving || isRemoveSettled) ? 'true' : undefined,
				style: transitionStyle,
				mesid: userMessageId !== null ? String(userMessageId) : undefined,
				is_user: userMessageId !== null ? 'true' : undefined
			}),
				renderedAttachments,
				showBubble ? h('div', { className: 'dsh-tavern-user-bubble',
                    'data-dsh-send-session': props.sessionId,
                    'data-dsh-send-request': !templateDisplay && !renderedAttachments ? row.requestId || undefined : undefined },
					templateDisplay && typeof TavernMessageFrame === 'function'
						? h(TavernMessageFrame, { content: templateDisplay, sessionId: String(props.sessionId || ''), turn: Number(row.inputTurnKey) || 0, partIndex: 'user-template', frameOwner: props.frameOwner, trustedCardMode: trustedCardMode, eager: true })
						: h('div', { className: 'dsh-tavern-story-body mes_text', style: { whiteSpace: 'pre-wrap' } }, userText)) : null,
				h(StoryTranscriptActions, { row: row, transcript: props.transcript, sessionId: props.sessionId, running: props.running }))
		}
		if (isRegenWaiting || isGenWaiting) {
			const waitingFloorNo = row.floorNo !== null && row.floorNo !== undefined ? row.floorNo : (transition && transition.floorNo ? transition.floorNo : null)
			const waitingLabel = isRegenWaiting
				? (globalThis.__dshTavernT?.("playControls.ce456c34") ?? "正在重新生成正文…")
				: (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成")
			return h('article', Object.assign({}, attributes, {
				ref: setArticleRef,
				className: 'dsh-tavern-story-transcript-row dsh-tavern-assistant dsh-tavern-story-floor dsh-tavern-story-streaming',
				'data-story-transition': isRegenWaiting ? 'regen-waiting' : 'gen-waiting',
				style: row.reserveOnly ? { visibility: 'hidden' } : undefined,
				'aria-busy': 'true',
				'aria-live': 'polite'
			}),
				waitingFloorNo === null ? null : h('div', { className: 'dsh-tavern-story-floor-head' },
					h('span', { className: 'dsh-tavern-story-floor-no' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.ebe98e33", { p0: String(waitingFloorNo) }) : ('第 ' + String(waitingFloorNo) + ' 楼'))),
					h('span', { className: 'dsh-tavern-story-floor-tag dsh-tavern-story-regen-tag' }, waitingLabel)),
				h('div', { className: 'dsh-tavern-story-body dsh-tavern-story-regen-placeholder', role: 'status' },
					h('div', { className: 'dsh-tavern-story-regen-skeleton', 'aria-hidden': 'true' },
						h('span', { className: 'dsh-tavern-story-regen-bar' }),
						h('span', { className: 'dsh-tavern-story-regen-bar' }),
						h('span', { className: 'dsh-tavern-story-regen-bar' })),
					waitingFloorNo === null ? h('span', { className: 'dsh-tavern-story-regen-caption' }, waitingLabel) : null))
		}
		const helper = props.helperView && props.helperView.tavernHelper
		const helperMessageId = Number.isSafeInteger(row.absoluteIndex) && row.absoluteIndex >= 0
			? row.absoluteIndex
			: helper?.turnMessageIds?.[String(projectionTurn)]
		const scriptLayer = trustedCardMode && Number.isSafeInteger(helperMessageId)
			? { sessionId: String(props.sessionId || ''), messageId: helperMessageId } : null
		const renderOptions = {
			sessionId: String(props.sessionId || ''),
			turn: projectionTurn,
			streaming: row.streaming === true,
			codeLabels: labels.code,
			plugin: pluginText,
			...storyRowFrameOptions(props),
			scriptLayer: scriptLayer,
			eagerFrame: handoffActive || row.streaming === true || props.latest === true || (typeof tavernLatestProjectionTurn === 'function' && projectionTurn === tavernLatestProjectionTurn(props.view)),
			deferHtml: deferHtml,
			onFrameReady: handoffActive ? onHandoffFrameReady : undefined
		}
		const renderable = projection || (pluginText && row.text ? { text: row.text } : null)
		const rendered = renderable && renderProjection ? renderProjection(renderable, renderOptions) : null
		const streamingHold = handoffActive && renderProjection
			? renderProjection({ version: 1, turn: projectionTurn, text: handoff.text, mode: 'markdown', warnings: [] }, Object.assign({}, renderOptions, {
				streaming: true,
				onFrameReady: undefined
			}))
			: null
		const fallbackText = typeof stripPluginCardSlots === 'function' ? stripPluginCardSlots(row.text) : row.text
		const rawBody = rendered || markdown(fallbackText, { greeting: row.greeting, streaming: row.streaming })
		const legacyGreeting = !row.streaming && row.greeting && trustedCardMode && typeof mountTavernLegacyMessage === 'function'
		const greetingSource = helper?.messages?.[0]?.message ?? row.text ?? ''
		const bodyNode = legacyGreeting
			? h(StoryLegacyGreeting, { key: String(props.sessionId || '') + ':greeting', source: greetingSource }, rawBody)
			: rawBody
		const turnBody = playView && (turnView?.view || turnView?.after.length) ? tavernTurnViewElement(turnView, {
			gameId: mediaSessionId, turn: projectionTurn, latest: props.latest === true, settled: !row.streaming, streaming: row.streaming === true,
			greeting: row.greeting === true, text: row.text, lines: bubbleCastLines(projection?.body)
		}, bodyNode) : bodyNode
		// 与原生渲染一致：正文渲染会登记已落位的 anchor；流式期间带 anchor 的内嵌卡等对应段落出现或定稿后再兜底。
		const trailingMedia = pluginMedia.items.filter(function (item) {
			if (pluginText && pluginText.placed.has(item.id)) return false
			if (row.streaming && item.kind && item.kind.indexOf('/') > 0 && !item.attachment && item.anchor) return false
			return true
		})
		const pluginMediaNode = trailingMedia.length && typeof TavernPluginMediaItem === 'function'
			? h('div', { className: 'dsh-tavern-plugin-media-list' }, trailingMedia.map(function (item) {
				return h(TavernPluginMediaItem, { key: item.id, item: item, sessionId: mediaSessionId, turn: projectionTurn })
			})) : null
		// The mods' floor parts lead the round's story text, as on the native floor (assistant-renderer.js; mod-clients.js): a
		// part reads the chat snapshot by the round's DSH turn.
		const modFloorNodes = projectionTurn > 0 && typeof props.useChat === 'function' && typeof tavernModClients !== 'undefined'
			? tavernModClients.slot('floor').map(function (part) {
				return tavernStageBoundary(part.label, h(part.value, { key: part.modId, useChat: props.useChat, nativeTurn: typeof tavernDshTurnForStoryTurn === 'function' ? tavernDshTurnForStoryTurn(props.view, projectionTurn) : projectionTurn, input: tavernModClients.input(props.executeSlash, props.sessionId) }))
			}) : null
		const hasTurn = replyActions && playView && !row.streaming && row.key === 'turn:' + projectionTurn
		const inlineStatus = storyRowStatus(props, row, props.latest)
		const rowVisibility = props.helperView?.mvuVisibility || props.helperView?.tavernHelper?.mvuVisibility || null
		const damperOutcome = props.showDamperStatus !== false && !row.greeting && typeof tavernDamperOutcomeForMessage === 'function'
			? tavernDamperOutcomeForMessage(row.message)
			: null
		const attachMesAttrs = !legacyGreeting && Number.isSafeInteger(helperMessageId) && helperMessageId >= 0
		return h('article', Object.assign({}, attributes, {
			ref: setArticleRef,
			className: 'dsh-tavern-story-transcript-row dsh-tavern-assistant dsh-tavern-story-floor'
				+ (attachMesAttrs ? ' mes' + (props.latest === true ? ' last_mes' : '') : '')
				+ (row.streaming ? ' dsh-tavern-story-streaming' : '')
				+ (row.hidden ? ' dsh-tavern-story-hidden' : ''),
			'data-story-transition': transitionAttr,
			'data-story-regen-enter': regenEnter ? 'true' : undefined,
			'aria-busy': isRegenLeaving ? 'true' : undefined,
			'aria-hidden': (isRemoveLeaving || isRemoveSettled) ? 'true' : undefined,
			style: transitionStyle,
			mesid: attachMesAttrs ? String(helperMessageId) : undefined,
			is_user: attachMesAttrs ? 'false' : undefined,
			'aria-live': row.streaming ? 'polite' : undefined
		}),
			row.floorNo === null ? null : h('div', { className: 'dsh-tavern-story-floor-head' },
				h('span', { className: 'dsh-tavern-story-floor-no' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.ebe98e33", { p0: String(row.floorNo) }) : ('第 ' + String(row.floorNo) + ' 楼'))),
				row.greeting ? h('span', { className: 'dsh-tavern-story-floor-tag' }, (globalThis.__dshTavernT?.("common.413be2b2") ?? "开场")) : null,
				row.hidden ? h('span', { className: 'dsh-tavern-story-floor-tag dsh-tavern-story-hidden-tag' }, (globalThis.__dshTavernT?.("modClients.5fce4fb2") ?? "已隐藏")) : null,
				isRegenLeaving ? h('span', { className: 'dsh-tavern-story-floor-tag dsh-tavern-story-regen-tag' }, (globalThis.__dshTavernT?.("playControls.ce456c34") ?? "正在重新生成正文…"))
					: (row.streaming ? h('span', { className: 'dsh-tavern-story-floor-tag' }, row.tool ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.485769b8", { p0: row.tool }) : ('正在调用 ' + row.tool)) : (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成")) : null),
				damperOutcome && typeof StoryFloorDamperPill === 'function' ? h(StoryFloorDamperPill, {
					outcome: damperOutcome,
					sessionId: mediaSessionId,
					turn: projectionTurn,
					fallbackReceipt: row.message?.mvu?.receipt || null,
					visibility: rowVisibility,
					expanded: damperExpanded,
					onToggle: function () { setDamperExpanded(function (open) { return !open }) }
				}) : null),
			modFloorNodes,
			damperOutcome && damperExpanded && typeof StoryFloorDamperPanel === 'function' ? h(StoryFloorDamperPanel, {
				outcome: damperOutcome,
				sessionId: mediaSessionId,
				turn: projectionTurn,
				fallbackReceipt: row.message?.mvu?.receipt || null,
				visibility: rowVisibility,
				streaming: row.streaming === true,
				hasMvu: Boolean(row.message?.mvu),
				mvuPending: row.message?.mvu?.pending === true
			}) : null,
			props.showPlayProcess && !row.streaming && row.toolCalls?.length > 0 ? h(StoryToolCalls, { calls: row.toolCalls, visibility: rowVisibility }) : null,
			props.showStreamReasoning && !row.greeting ? (function () {
				const chatUseHook = (props.host && typeof props.host.useChat === 'function' ? props.host.useChat : null)
					|| (props.turnFooter && typeof props.turnFooter.useChat === 'function' ? props.turnFooter.useChat : null)
				const reasoningView = props.helperView || props.view
				const reasoningDepth = floorNo > 0 && floorCount > 0 ? Math.max(0, floorCount - floorNo) : 0
				const reasoningTurn = row.streaming
					? (Number.isInteger(row.streamingNativeTurn) && row.streamingNativeTurn > 0 ? row.streamingNativeTurn : row.nativeTurn)
					: row.nativeTurn
				if (chatUseHook && Number.isInteger(reasoningTurn) && reasoningTurn > 0) {
					return h(StoryTurnReasoningLive, {
						key: 'reasoning-live',
						useChat: chatUseHook,
						nativeTurn: reasoningTurn,
						fallbackText: row.reasoningText || '',
						fallbackLive: row.reasoningLive === true,
						streaming: row.streaming === true,
						reasoningView,
						depth: reasoningDepth
					})
				}
				return row.reasoningText
					? h(TavernReasoningBox, {
						wholeTurn: true,
						key: 'reasoning-static',
						text: row.reasoningText,
						live: row.streaming === true && row.reasoningLive === true,
						reasoningView,
						depth: reasoningDepth
					})
					: null
			})() : null,
			handoffActive
				? h('div', { className: 'dsh-tavern-story-body', style: { position: 'relative' } },
					(Array.isArray(streamingHold) ? streamingHold : [streamingHold]).concat(
						h('div', {
							key: 'stream-handoff-stage',
							className: 'dsh-tavern-stream-handoff-stage',
							'data-stream-handoff': 'loading',
							'aria-hidden': 'true',
							style: { position: 'absolute', left: 0, top: 0, width: '100%', maxHeight: '100%', overflow: 'hidden', opacity: 0, pointerEvents: 'none' }
						}, turnBody)
					))
				: handoffCompleted
					? h('div', { className: 'dsh-tavern-story-body' }, [
						h('div', {
							key: 'stream-handoff-stage',
							className: 'dsh-tavern-stream-handoff-stage'
						}, turnBody)
					])
					: emptyStreamSkeleton
						? h('div', { className: 'dsh-tavern-story-body dsh-tavern-story-regen-placeholder', role: 'status' },
							h('div', { className: 'dsh-tavern-story-regen-skeleton', 'aria-hidden': 'true' },
								h('span', { className: 'dsh-tavern-story-regen-bar' }),
								h('span', { className: 'dsh-tavern-story-regen-bar' }),
								h('span', { className: 'dsh-tavern-story-regen-bar' })))
							: h('div', { className: 'dsh-tavern-story-body' }, turnBody),
			row.greeting && !props.running && props.helperView?.tavernHelper?.openingHost
				? h(TavernOpeningNav, { sessionId: props.sessionId, opening: props.helperView.tavernHelper.openingHost,
					lifecycleRevision: Number(props.helperView.tavernHelper.lifecycleRevision) || 0 }) : null,
			pluginMediaNode,
			hasTurn ? h(replyActions.IllustrationDraft, { sessionId: mediaSessionId, turn: projectionTurn, items: pluginMedia.items }) : null,
			hasTurn ? h(replyActions.PluginActions, { sessionId: mediaSessionId, turn: projectionTurn, settled: true, text: row.text }) : null,
			inlineStatus,
			h(StoryTranscriptActions, { row, transcript: props.transcript, sessionId: props.sessionId, running: props.running,
				view: props.helperView, latest: props.latest, latestTurn: props.latestTurn, host: props.host, turnFooter: props.turnFooter }))
	})

	function StoryTurnReasoningLive({ useChat, nativeTurn, fallbackText, fallbackLive, streaming, reasoningView, depth }) {
		const turn = useChat(function (snapshot) {
			return snapshot && snapshot.timeline && snapshot.timeline.turns
				? snapshot.timeline.turns.get(nativeTurn)
				: null
		})
		const resolved = tavernStoryTranscriptTurnReasoning(turn)
		const text = resolved.text !== '' ? resolved.text : fallbackText
		const live = (resolved.text !== '' ? resolved.live : fallbackLive) && streaming === true
		return h(TavernReasoningBox, { wholeTurn: true, text, live, reasoningView, depth })
	}

	function StoryToolCalls({ calls, visibility }) {
		return h('details', { className: 'dsh-tavern-assistant-reasoning dsh-tavern-story-tools' },
			h('summary', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.02c76f4b", { p0: calls.length }) : ('工作过程 · ' + calls.length + ' 次工具调用'))),
			h('ol', null, calls.map(call => {
				const resultText = call.name === 'tavern_read_variables' && call.result && visibility && typeof maskTavernReadVariablesResultText === 'function'
					? maskTavernReadVariablesResultText(call.result, visibility)
					: call.result;
				return h('li', { key: call.id },
					h('strong', null, call.name), ' · ', call.status === 'error' ? (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败") : call.status === 'success' ? (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成") : (globalThis.__dshTavernT?.("storyTranscriptList.79fb1033") ?? "未返回结果"),
					call.arguments && h('pre', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.2e48b8cd", { p0: call.arguments }) : ('参数\n' + call.arguments))),
					resultText && h('pre', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyTranscriptList.08284631", { p0: resultText }) : ('结果\n' + resultText))));
			})))
	}

	function StoryIncompleteTailBar(props) {
		const [busy, setBusy] = React.useState('')
		const sessionId = String(props.sessionId || '')
		const canAct = Boolean(sessionId && typeof rpc === 'function')
		function report(label, error) {
			if (typeof tavernErrorHub !== 'undefined' && tavernErrorHub && typeof tavernErrorHub.report === 'function') tavernErrorHub.report(label, error)
		}
		function refresh() {
			if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dsh-tavern-story-mutated', { detail: { sessionId: sessionId } }))
			if (typeof liveTavernView !== 'undefined' && liveTavernView && typeof liveTavernView.invalidate === 'function') liveTavernView.invalidate(sessionId)
			if (typeof tavernCoordination !== 'undefined' && tavernCoordination && typeof tavernCoordination.invalidate === 'function') tavernCoordination.invalidate(sessionId)
		}
		async function handleRetry() {
			if (!canAct || busy) return
			setBusy('retry')
			try {
				await rpc('retryIncompleteTurn', { sessionId: sessionId }, sessionId)
				refresh()
			} catch (error) { report('重试生成', error) }
			finally { setBusy('') }
		}
		async function handleRollback() {
			if (!canAct || busy) return
			setBusy('rollback')
			try {
				await rpc('rollbackTurn', { expectedTurn: null }, sessionId)
				refresh()
			} catch (error) { report('回退这条输入', error) }
			finally { setBusy('') }
		}
		const message = props.failure || '回复未完成或已中断'
		return h('div', {
			className: 'dsh-tavern-story-transcript-row dsh-tavern-story-error',
			role: 'alert',
			'data-incomplete-tail': 'true'
		},
			h('span', null, '\u26a0 ' + message),
			canAct ? h('span', { style: { display: 'inline-flex', gap: '6px', marginLeft: 'auto', flexShrink: 0 } },
				h('button', { type: 'button', className: 'dsh-tavern-btn', disabled: Boolean(busy), onClick: handleRetry },
					busy === 'retry' ? '重试中…' : (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")),
				h('button', { type: 'button', className: 'dsh-tavern-btn', disabled: Boolean(busy), onClick: handleRollback },
					busy === 'rollback' ? '回退中…' : '回退')
			) : null)
	}

	function TavernStoryTranscriptList(props) {
		const transcript = props.transcript || null
		const sessionId = String(props.sessionId || '')
		const showStreamReasoning = typeof useTavernReasoningStreamEnabled === 'function'
			? useTavernReasoningStreamEnabled()
			: (typeof tavernReasoningStreamEnabled === 'function' ? tavernReasoningStreamEnabled() : true)
		// Rows remain story-transcript projections. The live Tavern view only keeps
		// iframe Helper variables/runtime policy fresh after background settlement.
		const live = typeof useLiveTavernView === 'function' ? useLiveTavernView(sessionId, 'story-transcript-frame') : null
		const liveDamper = typeof useTavernStoryLiveDamper === 'function' ? useTavernStoryLiveDamper(sessionId) : null
		const transitionSnapshot = React.useSyncExternalStore(
			transitions ? transitions.subscribe : noopTransitionSubscribe,
			function () { return transitions ? transitions.getSnapshot(sessionId) : null },
			function () { return transitions ? transitions.getSnapshot(sessionId) : null }
		)
		const liveView = live && live.view ? live.view : null
		const storyBusy = props.running === true || Boolean(liveView && liveView.activity && liveView.activity.busy)
		const liveRevision = Number(liveView && (liveView.storageRevision ?? (liveView.tavernHelper && liveView.tavernHelper.stateRevision)))
		const storyRevision = Number(transcript && transcript.revision)
		const liveViewStale = Boolean(liveView && props.view && Number.isSafeInteger(liveRevision) && Number.isSafeInteger(storyRevision) && liveRevision < storyRevision)
		const helperView = liveViewStale ? (props.view || liveView) : (liveView || props.view)
		// A native snapshot older than the story read must not repaint a newly
		// committed row. Same/newer revisions carry post-settlement EJS parts.
		const projectionView = liveView && Number.isSafeInteger(liveRevision) && Number.isSafeInteger(storyRevision) && liveRevision >= storyRevision ? liveView : props.view
		const streamView = liveView && (!props.view || (Number.isSafeInteger(liveRevision) && Number.isSafeInteger(storyRevision) && liveRevision > storyRevision))
			? liveView : (props.view || liveView)
		// 重生成与普通新回合统一优先由权威 Chat 的 streamingMessageUid / 末尾 placeholder 行定位，
		// 不再依赖原生 turn 映射反推故事轮次。
		const isRegenerating = Boolean(streamView && streamView.regenInProgress === true)
		const placeholderTailEntry = !isRegenerating && transcript && Array.isArray(transcript.messages) ? transcript.messages.at(-1) : null
		const placeholderTailUid = placeholderTailEntry && placeholderTailEntry.message
			&& placeholderTailEntry.message.role === 'assistant' && placeholderTailEntry.message.placeholder === true
			&& placeholderTailEntry.message.regenerationDiscarded !== true
			&& typeof placeholderTailEntry.messageUid === 'string' && placeholderTailEntry.messageUid !== ''
			? placeholderTailEntry.messageUid : null
		const placeholderTailTurn = placeholderTailUid !== null && Number.isInteger(Number(placeholderTailEntry.message.turn))
			&& Number(placeholderTailEntry.message.turn) > 0 ? Number(placeholderTailEntry.message.turn) : null
		const viewStreamingUid = streamView && typeof streamView.streamingMessageUid === 'string' && streamView.streamingMessageUid !== ''
			? streamView.streamingMessageUid : null
		const storyStreamUid = isRegenerating ? viewStreamingUid : (viewStreamingUid || placeholderTailUid)
		const regeneratingTarget = isRegenerating ? viewStreamingUid : null
		const regeneratingStoryTurn = isRegenerating
			&& Number.isInteger(streamView.streamingStoryTurn) && streamView.streamingStoryTurn > 0
			? streamView.streamingStoryTurn : null
		const normalStreamingTurn = !isRegenerating
			? (Number.isInteger(streamView && streamView.streamingStoryTurn) && streamView.streamingStoryTurn > 0
				? streamView.streamingStoryTurn : placeholderTailTurn)
			: null
		const regenDamperOutcome = isRegenerating
			&& streamView.streamingDamperOutcome && typeof streamView.streamingDamperOutcome === 'object'
			? streamView.streamingDamperOutcome : null
		const activeLiveDamper = liveDamper && liveDamper.active === true && liveDamper.outcome && typeof liveDamper.outcome === 'object'
			? liveDamper : null
		const draftDamperOutcome = activeLiveDamper && (
			(regeneratingStoryTurn !== null && Number(activeLiveDamper.storyTurn) === regeneratingStoryTurn)
			|| activeLiveDamper.regeneration === true
		) ? activeLiveDamper.outcome : regenDamperOutcome
		const streamRef = React.useRef({
			sessionId: sessionId, turn: null, nativeTurn: null, partial: null, textPartial: null,
			targetUid: null, regenerating: false, regenRevision: null, settledRegenUid: '', settledRegenKey: '',
			stepReasonings: new Map(), activeStep: null, revision: null, settledTurn: null, running: props.running === true
		})
		if (streamRef.current.sessionId !== sessionId) {
			streamRef.current = {
				sessionId: sessionId, turn: null, nativeTurn: null, partial: null, textPartial: null,
				targetUid: null, regenerating: false, regenRevision: null, settledRegenUid: '', settledRegenKey: '',
				stepReasonings: new Map(), activeStep: null, revision: null, settledTurn: null, running: props.running === true
			}
		}
		if (props.running === true && !streamRef.current.running) {
			streamRef.current = {
				sessionId: sessionId, turn: null, nativeTurn: null, partial: null, textPartial: null,
				targetUid: null, regenerating: false, regenRevision: null, settledRegenUid: '', settledRegenKey: '',
				stepReasonings: new Map(), activeStep: null, revision: null, settledTurn: null, running: true
			}
		} else if (props.running !== true) streamRef.current.running = false
		// 重生成与普通新回合均优先使用 Chat 权威 UID/轮号；仅当旧路径未写 placeholder 且收到实时流式块时回退。
		const fallbackStreamTurn = storyStreamUid === null && regeneratingStoryTurn === null && normalStreamingTurn === null
			&& props.partial
			? (Number.isInteger(Number(props.partial.turn)) && Number(props.partial.turn) > 0
				? Number(props.partial.turn)
				: (Number.isInteger(Number(transcript && transcript.floorCount)) ? Number(transcript.floorCount) + 1 : null))
			: null
		const latestTurnHint = isRegenerating && storyStreamUid !== null && streamView && Number.isInteger(streamView.latestAssistantTurn)
			? streamView.latestAssistantTurn : null
		const liveTurn = latestTurnHint !== null
			? latestTurnHint
			: (regeneratingStoryTurn !== null ? regeneratingStoryTurn : (normalStreamingTurn !== null ? normalStreamingTurn : fallbackStreamTurn))
		// Share the joined and filtered body within this render only. The host
		// can reuse a partial while appending blocks between renders.
		let lastPartial, lastContent
		function contentOf(value) {
			if (!lastContent || lastPartial !== value) {
				lastPartial = value
				lastContent = tavernStoryStreamContent(value)
			}
			return lastContent
		}
		if (liveTurn !== null) {
			const previous = streamRef.current
			const visibleText = contentOf(props.partial).visible
			const reasoningState = tavernStoryTranscriptReasoningState(props.partial && props.partial.blocks, Boolean(props.partial))
			const partialNativeTurn = props.partial && Number.isInteger(props.partial.turn) && props.partial.turn > 0 ? props.partial.turn : null
			const partialStep = props.partial && Number.isInteger(props.partial.step) ? props.partial.step : 0
			if (previous.settledTurn !== liveTurn && previous.turn !== liveTurn) {
				// 轮号从回退值切到权威值时，若本帧 props.partial 为空或不含可见正文，继承已缓存流式正文以免尾帧闪白。
				const carrying = previous.turn !== null && previous.settledTurn === null && !visibleText
				const steps = new Map()
				if (carrying) previous.stepReasonings.forEach(function (value, key) { steps.set(key, value) })
				if (reasoningState.text !== '') steps.set(partialStep, reasoningState)
				const nextRegenerating = isRegenerating || (carrying && previous.regenerating === true)
				streamRef.current = {
					sessionId: sessionId,
					turn: liveTurn,
					nativeTurn: partialNativeTurn !== null ? partialNativeTurn : (carrying ? previous.nativeTurn : null),
					partial: visibleText || reasoningState.text !== '' ? props.partial : (carrying && previous.partial ? previous.partial : props.partial),
					textPartial: visibleText ? props.partial : (carrying ? previous.textPartial : null),
					targetUid: storyStreamUid || (carrying ? previous.targetUid : null),
					regenerating: nextRegenerating,
					regenRevision: isRegenerating ? (transcript && transcript.revision) : (carrying ? previous.regenRevision : null),
					settledRegenUid: '',
					settledRegenKey: '',
					stepReasonings: steps,
					activeStep: props.partial ? partialStep : (carrying ? previous.activeStep : null),
					revision: transcript && transcript.revision,
					settledTurn: null,
					running: props.running === true
				}
			} else if (previous.settledTurn !== liveTurn) {
				if (partialNativeTurn !== null) previous.nativeTurn = partialNativeTurn
				if (props.partial) previous.activeStep = partialStep
				if (reasoningState.text !== '') previous.stepReasonings.set(partialStep, reasoningState)
				if (visibleText) previous.textPartial = props.partial
				if (visibleText || reasoningState.text !== '') previous.partial = props.partial
				if (storyStreamUid !== null) previous.targetUid = storyStreamUid
				if (isRegenerating) {
					previous.regenerating = true
					previous.regenRevision = transcript && transcript.revision
				}
			}
		} else if (isRegenerating && streamRef.current.regenerating === true) {
			streamRef.current.regenRevision = transcript && transcript.revision
		}
		const cached = streamRef.current
		let partial = cached.turn === null ? null : (
			contentOf(cached.partial).visible ? cached.partial : (cached.textPartial || cached.partial)
		)
		const effectiveStreamUid = storyStreamUid || (cached.turn !== null ? cached.targetUid : null)
		const awaitingFreshTranscript = Number.isSafeInteger(liveRevision) && Number.isSafeInteger(storyRevision) && liveRevision > storyRevision
		// An uncommitted stream has no final row yet. Avoid a full backward
		// scan per token while the underlying transcript is unchanged.
		const finalRow = React.useMemo(function () {
			if (cached.turn === null || !Array.isArray(transcript?.messages)) return null
			return transcript.messages.findLast(function (entry) {
				if (!entry || !entry.message || entry.message.role !== 'assistant' || entry.message.placeholder === true) return false
				// 重生成提交的是同一行：只有目标 UID 落成正文才算这份流已经结束；普通回合占位行提交后允许按轮次对齐。
				if (cached.regenerating === true && effectiveStreamUid !== null) return entry.messageUid === effectiveStreamUid
				if (effectiveStreamUid !== null && entry.messageUid === effectiveStreamUid) return true
				return Number(entry.message.turn) === Number(cached.turn)
			})
		}, [transcript?.messages, storyRevision, cached.turn, cached.regenerating, effectiveStreamUid])
		const transcriptAdvanced = cached.revision !== (transcript && transcript.revision)
		const transcriptAdvancedSinceRegen = cached.regenRevision !== null && cached.regenRevision !== undefined
			? cached.regenRevision !== (transcript && transcript.revision)
			: transcriptAdvanced
		// 重生成覆盖已有正文时：服务端仍在重生成、liveView 领先于 transcript、或仍在生成且尚未收到新版本前，
		// 都不能被旧版本（含重生成期间因 regenInProgress/阻尼器/世界书推高 revision 的旧正文）提前清掉流式缓存。
		const regeneratingStillAwaitingCommit = cached.regenerating === true && (
			isRegenerating
			|| awaitingFreshTranscript
			|| (!transcriptAdvancedSinceRegen && (props.running === true || props.partial !== null))
		)
		const allowCommitted = (liveTurn !== null && liveTurn === cached.turn)
			|| (cached.regenerating === true && cached.turn !== null && regeneratingStillAwaitingCommit)
		if (partial && finalRow && !regeneratingStillAwaitingCommit && (transcriptAdvanced || (!props.running && !props.partial))) {
			const settledRegen = cached.regenerating === true
			streamRef.current = {
				sessionId: sessionId, turn: cached.turn, nativeTurn: null, partial: null, textPartial: null,
				targetUid: null, regenerating: false, regenRevision: null,
				settledRegenUid: settledRegen && typeof finalRow.messageUid === 'string' ? finalRow.messageUid : '',
				settledRegenKey: settledRegen && typeof finalRow.key === 'string' ? finalRow.key : '',
				stepReasonings: new Map(), activeStep: null,
				revision: transcript && transcript.revision, settledTurn: cached.turn, running: props.running === true
			}
			partial = null
		}
		const streamLive = Boolean(props.partial && (cached.partial === props.partial || partial === props.partial))
		const retainCommittedOverlay = Boolean(cached.regenerating === true && partial !== null && regeneratingStillAwaitingCommit)
		const summarizedReasoning = cached.turn !== null
			? tavernStoryTranscriptSummarizeSteps(cached.stepReasonings, cached.activeStep, streamLive)
			: { text: '', live: false }
		const reasoningOverride = partial ? {
			text: summarizedReasoning.text,
			live: summarizedReasoning.live,
			nativeTurn: cached.nativeTurn
		} : null
		const body = partial ? contentOf(partial) : null
		const rows = React.useMemo(function () {
			const drafted = tavernStoryTranscriptRegenerationDraftRows(tavernStoryTranscriptRows(transcript), transcript, regeneratingStoryTurn, draftDamperOutcome)
			const base = typeof tavernStoryTranscriptPendingRows === 'function'
				? tavernStoryTranscriptPendingRows(drafted, props.pendingInputs)
				: drafted
			const streamed = tavernStoryTranscriptStreamRows(base, partial, props.runningCalls, cached.turn, allowCommitted && (streamLive || retainCommittedOverlay), effectiveStreamUid, reasoningOverride, body)
			const overlaid = typeof tavernStoryTranscriptDamperRows === 'function'
				? tavernStoryTranscriptDamperRows(streamed, {
					regenerating: regeneratingTarget !== null || regeneratingStoryTurn !== null,
					targetUid: effectiveStreamUid,
					storyTurn: regeneratingStoryTurn,
					regenOutcome: regenDamperOutcome,
					live: activeLiveDamper
				})
				: streamed
			// 失败尾乐观重生成 / 普通发送等待首字：服务端尚未落盘 placeholder 行前，在末尾补一个轻量骨架占位行。
			let arranged = overlaid
			const atTranscriptTail = Boolean(transcript && Number.isSafeInteger(Number(transcript.messageCount)) && Number(transcript.to) === Number(transcript.messageCount) - 1)
			const hasRemovingEntry = Boolean(transitionSnapshot && transitionSnapshot.entries && transitionSnapshot.entries.some(function (entry) {
				return entry.kind === 'rollback' || entry.kind === 'rollback-to' || entry.kind === 'withdraw' || entry.kind === 'delete'
			}))
			const needRegenDraft = Boolean(transitionSnapshot && transitionSnapshot.regenDraft === true)
			// On APK the accepted user row and running state arrive in separate
			// commits. Reserve the same footprint before measuring the landing.
			const tail = arranged.at(-1)
			const waitingForRun = Boolean(typeof window !== 'undefined' && window.DshTavernNative
				&& !props.running && tail?.role === 'user' && tail.requestId
				&& props.pendingInputs?.some(input => (input.requestId || input.source?.rpcId) === tail.requestId))
			const needNormalGenDraft = Boolean(!needRegenDraft && !hasRemovingEntry && !isRegenerating && (props.running === true || waitingForRun) && !props.partial)
			if ((needRegenDraft || needNormalGenDraft) && arranged.length > 0 && arranged[arranged.length - 1]?.role === 'user' && atTranscriptTail) {
				const maxTurn = arranged.reduce(function (acc, item) { return Math.max(acc, Number(item && (item.legacyTurn || (item.message && item.message.turn))) || 0) }, 0)
				const nextTurn = maxTurn + 1
				arranged = arranged.concat({
					key: 'turn:' + String(nextTurn),
					position: arranged.length,
					role: 'assistant',
					floorNo: Math.max(0, Number(transcript.floorCount) || 0) + 1,
					greeting: false,
					legacyTurn: nextTurn,
					absoluteIndex: Number(transcript.messageCount),
					messageUid: null,
					text: '',
					streaming: true,
					optimisticRegenDraft: needRegenDraft,
					optimisticGeneratingDraft: needNormalGenDraft,
					reserveOnly: waitingForRun && needNormalGenDraft,
					tool: null,
					projection: { version: 1, turn: nextTurn, text: '', mode: 'markdown', warnings: [] },
					message: { role: 'assistant', turn: nextTurn, text: '', placeholder: true }
				})
			}
			// Steering belongs below the current response, including its first-token placeholder.
			if (props.steeringInputs?.length) arranged = tavernStoryTranscriptPendingRows(arranged, props.steeringInputs)
			// 客户端乐观的隐藏态与纯文本编辑覆写（0ms 生效，新 revision 到达自动对齐）。
			if (transitionSnapshot && typeof applyTavernStoryRowOptimisticOverrides === 'function') {
				arranged = applyTavernStoryRowOptimisticOverrides(arranged, transitionSnapshot)
			}
			// 生成期间只处理当前流式目标；除此之外故事存档怎么返回就怎么渲染。
			if (regeneratingTarget === null) return arranged
			const streaming = arranged.some(function (row) { return row.streaming === true && row.messageUid === regeneratingTarget })
			if (streaming) return arranged
			return arranged.map(function (row) {
				if (!(row.role === 'assistant' && row.messageUid === regeneratingTarget)) return row
				return Object.assign({}, row, { serverRegenWaiting: true })
			})
		}, [transcript, partial, body?.text, body?.hasText, props.running, props.runningCalls, props.pendingInputs, props.steeringInputs, cached.turn, cached.nativeTurn, allowCommitted, streamLive, retainCommittedOverlay, summarizedReasoning.text, summarizedReasoning.live, effectiveStreamUid, regeneratingTarget, regeneratingStoryTurn, regenDamperOutcome, activeLiveDamper, draftDamperOutcome, transitionSnapshot])
		const hasLivePartialContent = Boolean(partial && (body.visible || summarizedReasoning.text !== ''))
		const settledRegenUid = streamRef.current.settledRegenUid || ''
		const settledRegenKey = streamRef.current.settledRegenKey || ''
		React.useEffect(function () {
			if (!transitions || !sessionId || !transcript || !Number.isSafeInteger(Number(transcript.revision))) return
			if (typeof transitions.reconcileTranscript === 'function') {
				transitions.reconcileTranscript(sessionId, transcript, {
					serverRegenActive: isRegenerating,
					liveStreamActive: hasLivePartialContent
				})
			} else transitions.reconcileRevision(sessionId, Number(transcript.revision))
		}, [sessionId, transcript && transcript.revision, isRegenerating, hasLivePartialContent])
		const rowTransitions = React.useMemo(function () {
			if (!transitionSnapshot || typeof resolveTavernStoryRowTransitions !== 'function') return null
			let liveStreamingRowKey = ''
			let liveStreamingRowUid = ''
			if (hasLivePartialContent) {
				for (let i = rows.length - 1; i >= 0; i--) {
					if (rows[i] && rows[i].role === 'assistant' && rows[i].streaming === true) {
						liveStreamingRowKey = rows[i].key || ''
						liveStreamingRowUid = rows[i].messageUid || ''
						break
					}
				}
			}
			return resolveTavernStoryRowTransitions(rows, transitionSnapshot, {
				liveStreamingRowKey: liveStreamingRowKey,
				liveStreamingRowUid: liveStreamingRowUid,
				serverRegenActive: isRegenerating,
				transcriptRevision: storyRevision,
				regenCommittedUid: settledRegenUid,
				regenCommittedKey: settledRegenKey
			})
		}, [rows, transitionSnapshot, hasLivePartialContent, isRegenerating, storyRevision, settledRegenUid, settledRegenKey])
		const latest = rows.findLast(row => row.role === 'assistant')
		const generating = Boolean(props.partial || streamView?.regenInProgress || (transitionSnapshot && transitionSnapshot.regenPhase !== null) || (props.running && rows.at(-1)?.role === 'user'))
		const rowWindow = useTavernStoryRowWindow(sessionId)
		const [readerRoot, setReaderRoot] = React.useState(null)
		const [readingKey, setReadingKey] = React.useState(null)
		React.useEffect(() => {
			function openReader(event) {
				if (event.detail !== sessionId || !tavernNativeReader.available()) return
				const content = document.querySelector('[data-conversation-session="' + CSS.escape(sessionId) + '"]')
				setReaderRoot(content?.closest('[data-phase]') || null)
			}
			window.addEventListener('dsh-open-story-reader', openReader)
			return () => window.removeEventListener('dsh-open-story-reader', openReader)
		}, [sessionId])
		// Rows survive stream updates by identity. Recompute estimates when
		// either projection source changes, including live HTML replacements.
		const lengths = React.useMemo(() => new WeakMap(), [transcript, projectionView, props.view])
		// React.memo skips the row body, but creating and comparing every element
		// still costs a full list of props on every token. Keep immutable history
		// elements by row identity. Live rows and transitions always get fresh props.
		const heldElements = React.useMemo(() => new WeakMap(), [transcript, rowWindow.window])
		const historyElements = React.useMemo(() => new WeakMap(), [
			transcript, rowWindow.window, storyBusy, sessionId, projectionView, props.view, helperView,
			props.executeSlash, props.frameOwner, props.loadImage, props.renderFactorySlot, props.showPlayProcess,
			showStreamReasoning, props.showDamperStatus, props.useChat, latest?.legacyTurn, props.turnFooter
		])
		const placedNative = React.useMemo(function () {
			return placeStoryNativeNodes(rows, props.nativeFlowNodes, props.nativeTurns, transcript && transcript.from)
		}, [rows, props.nativeFlowNodes, props.nativeTurns, transcript && transcript.from])
		const renderNativeNode = function (node) {
			return h(StoryTranscriptNativeNode, { key: 'native-node:' + node.key, node: node, nodeHost: props.nodeHost })
		}
		const compactionOperation = props.compactionOperation || (props.view && props.view.contextCompaction && props.view.contextCompaction.operation) || null
		const compacting = Boolean(props.compacting || (compactionOperation && compactionOperation.status === 'running'))
		const hasRunningManualCompaction = Array.isArray(props.nativeFlowNodes) && props.nativeFlowNodes.some(function (node) {
			return node && node.kind === 'manual-compaction' && node.data && node.data.command && node.data.command.outcome === null
		})
		const showCompactionRunning = compacting && !hasRunningManualCompaction
		if (!rows.length && !placedNative.before.length && !placedNative.tail.length && !showCompactionRunning) {
			return h('div', {
				className: 'dsh-tavern-story-transcript-row dsh-tavern-story-empty',
				'data-story-transcript': transcript && transcript.source ? String(transcript.source) : 'story',
				'data-revision': transcript && transcript.revision !== undefined ? String(transcript.revision) : undefined,
				role: 'status'
			}, props.emptyLabel || (globalThis.__dshTavernT?.("storyTranscriptList.a3b0a5a9") ?? "还没有故事内容"))
		}
		// A failed or interrupted round keeps its input as the last row; offer inline retry & rollback right under it.
		const lastRow = rows.at(-1)
		const isIncompleteTail = !generating && !storyBusy && lastRow?.role === 'user' && lastRow?.message?.placeholder !== true
		const failure = !generating && lastRow?.role === 'user' && props.view?.foregroundError?.message
		// Only floors near the reader stay mounted (createTavernStoryRowWindow); the latest two floors and a streaming one always do.
		const floorCount = Number(transcript && transcript.floorCount) || 0
		const windowed = function (row, index) {
			if (rowTransitions && rowTransitions.has(index)) return false
			return rowWindow.window.supported && row.role === 'assistant' && !row.streaming && row !== latest
				&& Number(row.floorNo) > 0 && floorCount - Number(row.floorNo) >= 2
		}
		const readerOpen = readerRoot && readerRoot.querySelector('[data-conversation-session]')?.dataset.conversationSession === sessionId
		const items = []
		for (const node of placedNative.before) items.push(renderNativeNode(node))
		for (let index = 0; index < rows.length; index++) {
			const row = rows[index]
			const rowTransition = rowTransitions ? (rowTransitions.get(index) || null) : null
			const renderKey = row.requestId ? 'request:' + row.requestId : row.key
			// The chat and reader share a retained iframe per message. Give it exactly
			// one live home and keep the chat scroll anchor while the reader owns it.
			const reading = readerOpen && (readingKey instanceof Set ? readingKey.has(row.key) : readingKey === row.key)
			const deferred = reading || windowed(row, index)
			let textLength = 0
			if (deferred) {
				textLength = lengths.get(row)
				if (textLength === undefined) {
					const projection = storyRowProjection(row, storyRowProjectionTurn(row), projectionView, props.view)
					textLength = storyRowTextLength(projection, row.text)
					lengths.set(row, textLength)
				}
			}
			if (deferred && (reading || rowWindow.covered || !rowWindow.window.near(row.key))) {
				const height = rowWindow.window.height(row.key, textLength)
				let element = heldElements.get(row)
				if (!element || element.props.height !== height) {
					element = h(HeldStoryRow, { key: renderKey, row, transcript, windowRef: rowWindow.window.refFor(row.key), height })
					heldElements.set(row, element)
				}
				items.push(element)
			} else {
				const observeRow = rowWindow.window.supported && row.role === 'assistant' && !row.streaming && Number(row.floorNo) > 0
				if (deferred) rowWindow.window.remember(row.key, textLength)
				const windowRef = (deferred || observeRow) ? rowWindow.window.refFor(row.key) : undefined
				const stable = row !== latest && !row.streaming && !rowTransition
				let element = stable && historyElements.get(row)
				if (!element || element.props.windowRef !== windowRef) {
					element = h(StoryTranscriptRow, { windowRef, key: renderKey, row: row, transition: rowTransition, transcript: transcript, markdown: renderText, running: storyBusy,
						sessionId: sessionId, view: projectionView, storyView: props.view, helperView: helperView, executeSlash: props.executeSlash, frameOwner: props.frameOwner,
						loadImage: props.loadImage, renderFactorySlot: props.renderFactorySlot,
						showPlayProcess: props.showPlayProcess, showStreamReasoning: showStreamReasoning, showDamperStatus: props.showDamperStatus, useChat: props.useChat,
						latest: row === latest, latestTurn: latest?.legacyTurn,
						host: row === latest ? props.host : null, turnFooter: props.turnFooter })
					if (stable) historyElements.set(row, element)
				}
				items.push(element)
			}
			const afterNodes = placedNative.after.get(index)
			if (afterNodes) for (const node of afterNodes) items.push(renderNativeNode(node))
		}
		for (const node of placedNative.tail) items.push(renderNativeNode(node))
		if (showCompactionRunning) {
			const progress = typeof options.compactionProgressTitle === 'function' ? options.compactionProgressTitle(compactionOperation) : ''
			const text = (globalThis.__dshTavernT?.("storyTranscriptList.f682ad27") ?? "正在压缩对话…")
			items.push(h('div', {
				key: 'tavern-compaction-running',
				className: 'dsh-tavern-story-transcript-row dsh-tavern-story-native-node',
				'data-chat-flow-kind': 'compaction-running',
				'data-chat-flow-key': 'tavern-compaction-running'
			}, h('div', {
				className: 'fork-compaction-line',
				role: 'status',
				'data-fork-compaction': 'running'
			}, h('span', { className: 'fork-compaction-text', title: progress || text },
				typeof Spinner === 'function' ? h(Spinner, { className: 'fork-compaction-dots' }) : null,
				text))))
		}
		if (failure || (isIncompleteTail && sessionId && typeof rpc === 'function')) {
			items.push(h(StoryIncompleteTailBar, { key: 'foreground-error', sessionId: sessionId, failure: failure || '' }))
		}
		if (readerOpen) {
			items.push(h(TavernStoryReader, {
				key: 'reader:' + sessionId, root: readerRoot, sessionId, rows, projectionView, storyView: props.view,
				readingKey, setReadingKey, helperView, executeSlash: props.executeSlash, frameOwner: props.frameOwner,
				loadImage: props.loadImage, renderFactorySlot: props.renderFactorySlot,
				running: props.running, failure, from: transcript?.from, loadOlder: props.loadOlder,
				loading: props.loading, historyError: props.historyError, onClose: () => { setReadingKey(null); setReaderRoot(null) }
			}))
		}
		return h(React.Fragment, null, items)
	}

	const alwaysShowDamper = function () { return true }
	const noopProcessSubscribe = function () { return function () {} }

	function useStoryController(store, sessionId, controllerOptions) {
		const settings = controllerOptions || {}
		const [requested, setRequested] = React.useState({ sessionId: '', from: null })
		const localFrom = requested.sessionId === sessionId ? requested.from : null
		const explicitFrom = Number.isSafeInteger(settings.historyFrom) && settings.historyFrom >= 0 ? settings.historyFrom : null
		const historyFrom = explicitFrom === null ? localFrom : explicitFrom
		const subscribePrefs = store.subscribeProcess || noopProcessSubscribe
		const readDamperPref = store.showDamperStatus || alwaysShowDamper
		const showPlayProcess = React.useSyncExternalStore(subscribePrefs, store.showPlayProcess, store.showPlayProcess)
		const showDamperStatus = React.useSyncExternalStore(subscribePrefs, readDamperPref, readDamperPref)
		const state = useTavernStoryTranscript(store, sessionId, { historyFrom: historyFrom, enabled: settings.enabled !== false, showPlayProcess })
		const loadOlder = React.useCallback(function (target) {
			const transcript = state.transcript
			if (!transcript || !Number.isInteger(transcript.from) || transcript.from <= 0) return
			setRequested({ sessionId: sessionId, from: Math.max(0, Math.min(transcript.from - 60, Number.isSafeInteger(target) ? target : transcript.from)) })
		}, [sessionId, state.transcript])
		return {
			state: state,
			historyFrom: historyFrom,
			loadOlder: loadOlder,
			showPlayProcess: showPlayProcess && state.sessionId === sessionId,
			showDamperStatus: showDamperStatus !== false
		}
	}

	function StoryLoading({ sessionId, ready }) {
		// Keep the scene out of the scrolling rows: a warm transcript can mount and
		// restore its scroll position immediately, even on the very first commit.
		const anchor = React.useRef(null)
		const [viewport, setViewport] = React.useState(undefined)
		const [elapsed, setElapsed] = React.useState(false)
		// The Android list stays visible until this target can actually be drawn.
		// Start the existing story scene's entrance clock only when that list
		// begins to slide away, so a warm story cannot animate behind it.
		const held = React.useSyncExternalStore(
			React.useCallback(notify => {
				window.addEventListener('dsh-native-story-scene', notify)
				return () => window.removeEventListener('dsh-native-story-scene', notify)
			}, []),
			() => window.__dshNativeStorySceneHold === sessionId)
		const coveredByTopLevel = React.useSyncExternalStore(
			React.useCallback(notify => {
				window.addEventListener('dsh-story-transition-change', notify)
				return () => window.removeEventListener('dsh-story-transition-change', notify)
			}, []),
			() => {
				const cover = typeof tavernStoryTransitionCover !== 'undefined' ? tavernStoryTransitionCover : window.__dshStoryTransitionCover
				return Boolean(cover && (
					(typeof cover.isHandled === 'function' && cover.isHandled(sessionId)) ||
					(typeof cover.isCovering === 'function' && cover.isCovering(sessionId))
				))
			})
		// Choose once per opening. A fast desktop read never mounts the cover.
		const [phase, setPhase] = React.useState(() =>
			coveredByTopLevel ? 'done'
				: (held || window.DshTavernNative || window.matchMedia?.('(pointer: coarse)').matches ? 'show' : 'wait'))
		const waiting = phase === 'wait'
		React.useLayoutEffect(() => {
			if (coveredByTopLevel && phase !== 'done') setPhase('done')
		}, [coveredByTopLevel, phase])
		React.useLayoutEffect(() => {
			if (coveredByTopLevel || !waiting || ready || held) return
			const timer = window.setTimeout(() => setPhase('enter'), 200)
			return () => window.clearTimeout(timer)
		}, [coveredByTopLevel, waiting, ready, held])
		React.useLayoutEffect(() => {
			// A previously visited session can retain its mounted component
			// with phase=done. An explicit native selection is a new entrance.
			if (held && !coveredByTopLevel) {
				setPhase('show')
				setElapsed(false)
			}
		}, [held, coveredByTopLevel])
		React.useLayoutEffect(() => {
			if (coveredByTopLevel || waiting || phase === 'done') return
			if (typeof ReactDOM !== 'undefined' && ReactDOM?.createPortal && anchor.current) {
				setViewport(anchor.current.closest('[data-conversation-scroll]'))
			}
		}, [coveredByTopLevel, waiting, phase])
		React.useLayoutEffect(() => {
			if (!viewport || held || phase !== 'show') return
			// Count from the first visible frame, not the start of a potentially expensive cached render.
			let timer
			const frame = window.requestAnimationFrame(() => {
				timer = window.setTimeout(() => setElapsed(true), 360)
			})
			return () => {
				window.cancelAnimationFrame(frame)
				window.clearTimeout(timer)
			}
		}, [viewport, held, phase])
		React.useLayoutEffect(() => {
			if (!viewport || held || !ready || phase === 'done' || phase === 'wait') return
			if (document.documentElement.dataset.dshMotion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
				setPhase('done')
				return
			}
			if (phase === 'show') {
				if (elapsed) setPhase('leave')
				return
			}
			if (phase === 'enter') {
				setPhase('exit')
				return
			}
			// Fallback when the animation or transition end event is suppressed.
			const timer = window.setTimeout(() => setPhase('done'), 400)
			return () => window.clearTimeout(timer)
		}, [viewport, held, ready, elapsed, phase])
		if (coveredByTopLevel || waiting || phase === 'done') return null
		if (viewport === undefined && typeof ReactDOM !== 'undefined' && ReactDOM?.createPortal) {
			return h('span', { hidden: true, ref: anchor })
		}
		if (!viewport) return ready ? null : h(StoryScene, { sessionId, phase, held })
		return ReactDOM.createPortal(h(StoryScene, { sessionId, phase, ready, held,
			onTransitionEnd: event => {
				if (phase === 'exit' && event.target === event.currentTarget && event.propertyName === 'opacity') setPhase('done')
			},
			onEnd: event => {
				if (event.animationName === 'dsh-story-depart') setPhase('done')
			} }), viewport)
	}

	function StoryScene({ sessionId, phase, ready, held, onEnd, onTransitionEnd }) {
		// The flow subscribes to the session list. Keep one draw across idle → loading and list refreshes.
		const story = typeof tavernSessionModes !== 'undefined' && tavernSessionModes.stories.get(sessionId)
		const cover = story?.cardPath ? tavernCardImageUrl(story.cardPath) : ''
		const [failed, setFailed] = React.useState('')
		const [fallback] = React.useState(() => ['rain', 'fire', 'snow', 'lake'][Math.floor(Math.random() * 4)])
		const scene = cover && failed !== cover ? 'cover' : fallback
		const src = scene === 'cover' ? cover : '/api/dsh-tavern/client-assets/story-loading/' + scene + '.webp'
		return h('div', { className: 'dsh-tavern-story-transcript-row dsh-tavern-story-loading', role: ready ? undefined : 'status',
			'aria-hidden': ready || undefined, 'data-story-transcript': 'story', 'data-story-phase': phase, 'data-story-session': sessionId, 'data-story-held': held || undefined, onAnimationEnd: onEnd, onTransitionEnd },
			h('div', { className: 'dsh-story-vignette', 'data-scene': scene, 'aria-hidden': true },
				h('img', { key: src, alt: '', src, decoding: 'async',
					onError: scene === 'cover' ? () => setFailed(cover) : undefined })),
			story?.title ? h('strong', null, story.title) : null,
			h('span', { style: ready ? { opacity: 0 } : undefined }, (globalThis.__dshTavernT?.("storyTranscriptList.0bd4a0aa") ?? "正在读取故事…")))
	}

	function TavernStoryTranscriptContent(props) {
		const state = props.state
		const transcript = props.transcript || state.transcript
		let error = null
		if (state.status === 'error') {
			error = h('div', { className: 'dsh-tavern-story-transcript-row dsh-tavern-story-error', role: 'alert', 'data-story-transcript': 'story', 'data-story-fallback-session': props.sessionId },
				h('span', null, (globalThis.__dshTavernT?.("storyTranscriptList.cb128ee2") ?? "故事历史读取失败")),
				props.store ? h('button', { type: 'button', className: 'dsh-tavern-btn', onClick: function () {
					void props.store.read(props.sessionId, { historyFrom: props.historyFrom, force: true })
				} }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")) : null)
		}
		const scene = transcript || state.status === 'idle' || state.status === 'loading'
			? h(StoryLoading, { key: props.sessionId, sessionId: props.sessionId, ready: Boolean(transcript) }) : null
		if (!transcript && (scene || error)) return h(React.Fragment, null, scene, error)
		const older = transcript && transcript.from > 0 ? h('div', { className: 'dsh-tavern-story-transcript-row dsh-tavern-story-older' },
			h('button', { type: 'button', className: 'dsh-tavern-btn', disabled: state.status === 'refreshing', onClick: props.loadOlder },
				state.status === 'refreshing' ? (globalThis.__dshTavernT?.("storyTranscriptList.2358991e") ?? "正在加载更早…") : (globalThis.__dshTavernT?.("storyTranscriptList.b6cea080") ?? "加载更早"))) : null
		return h(React.Fragment, null, scene, error, older,
			h(TavernStoryTranscriptList, { transcript: transcript, partial: props.partial, running: props.running,
				loadOlder: props.loadOlder, loading: state.status === 'refreshing', historyError: state.status === 'error',
				runningCalls: props.runningCalls, pendingInputs: props.pendingInputs, steeringInputs: props.steeringInputs,
				emptyLabel: props.emptyLabel, sessionId: props.sessionId, view: props.view,
				executeSlash: props.executeSlash, frameOwner: props.frameOwner, loadImage: props.loadImage, renderFactorySlot: props.renderFactorySlot,
				showPlayProcess: props.showPlayProcess, showDamperStatus: props.showDamperStatus, useChat: props.useChat, host: props.host, turnFooter: props.turnFooter,
				nativeFlowNodes: props.nativeFlowNodes, nativeTurns: props.nativeTurns, nodeHost: props.nodeHost,
				compacting: props.compacting, compactionOperation: props.compactionOperation }))
	}

	function defaultStore() {
		if (storyTranscriptStore === null) storyTranscriptStore = data.createStoryTranscriptStore()
		return storyTranscriptStore
	}

	function TavernStoryTranscriptView(props) {
		const store = props.store || defaultStore()
		const controller = useStoryController(store, props.sessionId, {
			historyFrom: props.historyFrom,
			enabled: props.transcript ? false : props.enabled !== false
		})
		return h(TavernStoryTranscriptContent, Object.assign({}, props, {
			store: store,
			state: controller.state,
			historyFrom: controller.historyFrom,
			loadOlder: controller.loadOlder,
			showPlayProcess: controller.showPlayProcess,
			showDamperStatus: props.showDamperStatus !== undefined ? props.showDamperStatus : controller.showDamperStatus,
			transcript: props.transcript || controller.state.transcript,
			view: props.view || controller.state.view
		}))
	}

	function TavernStoryTranscriptFlow(props) {
		const enabled = data.useMode(mode)
		const sessionId = String(props.sessionId || '')
		const sessionMode = typeof useTavernSessionMode === 'function' ? useTavernSessionMode(sessionId) : ''
		const store = props.store || defaultStore()
		const controller = useStoryController(store, sessionId, {
			historyFrom: props.historyFrom,
			enabled: enabled && sessionMode !== 'card'
		})
		const state = controller.state
		const transcript = props.transcript || state.transcript
		const view = props.view || state.view
		const storyUnavailable = !transcript && state.status === 'empty'
		const storyActive = enabled && sessionMode !== 'card' && (!view || view.mode !== 'card') && !storyUnavailable
		const ownsHistory = storyActive && Boolean(transcript)
		const partial = props.useChat(function (snapshot) { return snapshot && snapshot.legacy ? snapshot.legacy.partial : null })
		const runningCalls = props.useChat(function (snapshot) { return snapshot && snapshot.legacy && Array.isArray(snapshot.legacy.runningCalls) ? snapshot.legacy.runningCalls : TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS })
		const nativeOrder = props.useChat(function (snapshot) { return snapshot && Array.isArray(snapshot.order) ? snapshot.order : TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS })
		const nativeNodes = props.useChat(function (snapshot) { return snapshot && snapshot.nodes ? snapshot.nodes : null })
		const nativeTurns = props.useChat(function (snapshot) { return snapshot && snapshot.timeline && snapshot.timeline.turns ? snapshot.timeline.turns : null })
		const nativeFlowNodes = React.useMemo(function () {
			if (!nativeOrder.length || !nativeNodes || typeof nativeNodes.get !== 'function') return TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS
			const out = []
			for (const key of nativeOrder) {
				const node = nativeNodes.get(key)
				if (node && TAVERN_STORY_NATIVE_NODE_KINDS[node.kind]) out.push(node)
			}
			return out.length ? out : TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS
		}, [nativeOrder, nativeNodes])
		const running = props.useSession(function (snapshot) { return snapshot && snapshot.running === true })
		// 0.4.1 separates admission from steering. QueueDock owns the editable queue.
		// Older hosts may also pass pendingInputs, but their snapshot owns the local echoes.
		const submissions = props.useSession(snapshot => snapshot?.inbox ?? snapshot?.pendingSubmissions)
		const pendingInputs = props.admittingInputs ?? submissions?.admitting
			?? (Array.isArray(submissions) ? submissions : TAVERN_STORY_TRANSCRIPT_EMPTY_CALLS)
		const steeringInputs = props.admittingInputs !== undefined ? props.pendingInputs : submissions?.steering
		const compaction = useCompaction(sessionId, compactionPaths)
		data.useProjectionRefresh(store, sessionId, {
			historyFrom: controller.historyFrom, enabled, active: storyActive, running, partial,
			transcript, view, externalHistory: storyExternalHistory
		})
		React.useEffect(function () {
			if (!sessionId || !(ownsHistory || state.status === 'error' || !storyActive)) return
			const cover = typeof tavernStoryTransitionCover !== 'undefined' ? tavernStoryTransitionCover : (typeof window !== 'undefined' ? window.__dshStoryTransitionCover : null)
			if (cover && typeof cover.markReady === 'function') cover.markReady(sessionId)
		}, [sessionId, ownsHistory, state.status, storyActive])
		React.useEffect(function () {
			// Only prune native rows after their replacement has committed. A
			// different slot renderer can win, or this flow can unmount.
			if (!sessionId || !ownsHistory) return undefined
			mountedStories.add(sessionId)
			storyExternalHistory?.refresh(sessionId)
			return function () {
				mountedStories.delete(sessionId)
				storyExternalHistory?.refresh(sessionId)
			}
		}, [sessionId, ownsHistory])
		React.useEffect(function () {
			if (!sessionId || !storyActive || typeof acquireStoryFloorRail !== 'function') return undefined
			const lease = acquireStoryFloorRail(sessionId)
			return function () { lease.release() }
		}, [sessionId, storyActive])
		React.useEffect(function () {
			if (!sessionId || !ownsHistory || typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return
			window.dispatchEvent(new CustomEvent('dsh-tavern-story-floors-rendered', {
				detail: { sessionId: sessionId, floorCount: Number(transcript && transcript.floorCount) || 0 }
			}))
		}, [sessionId, ownsHistory, transcript && transcript.revision, transcript && transcript.floorCount, transcript && transcript.from])
		React.useEffect(function () {
			if (view && typeof view.mode === 'string' && typeof publishSessionMode === 'function') publishSessionMode(sessionId, view.mode)
		}, [sessionId, view && view.mode])

		const turnFooter = React.useMemo(() => typeof props.renderSlot === 'function'
			? { useChat: props.useChat, renderSlot: props.renderSlot, openFile: props.openFile, useGroupAction: props.useGroupAction } : null,
		[props.useChat, props.renderSlot, props.openFile, props.useGroupAction])
		const nodeHost = React.useMemo(() => typeof props.renderSlot === 'function'
			? { renderSlot: props.renderSlot, openFile: props.openFile, useChatNode: props.useChatNode, useGroupAction: props.useGroupAction, cwd: props.cwd } : null,
		[props.renderSlot, props.openFile, props.useChatNode, props.useGroupAction, props.cwd])
		const host = React.useMemo(() => ({
			useChat: props.useChat, useSession: props.useSession, useInput: props.useInput, inputActions: props.inputActions
		}), [props.useChat, props.useSession, props.useInput, props.inputActions])

		if (!storyActive) {
			return h(React.Fragment, null,
				h('span', { hidden: true, 'data-story-fallback-session': sessionId }),
				props.renderNative ? props.renderNative() : h('div', { role: 'alert' }, (globalThis.__dshTavernT?.("storyTranscriptList.c4dd9202") ?? "原生聊天记录暂不可用")))
		}
		return h(TavernStoryTranscriptContent, Object.assign({}, props, {
			store: store,
			state: state,
			historyFrom: controller.historyFrom,
			loadOlder: controller.loadOlder,
			showPlayProcess: controller.showPlayProcess,
			showDamperStatus: controller.showDamperStatus,
			transcript: transcript,
			view: view,
			partial: partial,
			running: running,
			runningCalls: runningCalls,
			pendingInputs: pendingInputs,
			steeringInputs: steeringInputs,
			turnFooter: turnFooter,
			nativeFlowNodes: nativeFlowNodes,
			nativeTurns: nativeTurns,
			nodeHost: nodeHost,
			compacting: Boolean(props.compacting || compaction.running),
			compactionOperation: props.compactionOperation || compaction.operation || null,
			host: host
		}))
	}

	function register(input) {
		const ctx = input.ctx, slots = input.slots
		if (typeof installTavernPlayerInputPersistence === 'function') ctx.effect(function () {
			return installTavernPlayerInputPersistence(ctx)
		}, 'dsh-tavern: persist player input')
		if (!flowExecuteSlash && typeof createTavernFrameSlashExecutor === 'function') flowExecuteSlash = createTavernFrameSlashExecutor(ctx)
		if (!storyExternalHistory && externalHistoryInstaller && typeof ctx.get === 'function') ctx.effect(function () {
			const uiConversation = ctx.get('uiConversation') || ctx.get('conversation')
			const external = externalHistoryInstaller({
				require: typeof require === 'function' ? require : function () { throw new Error((globalThis.__dshTavernT?.("storyTranscriptList.2fe16155") ?? "宿主模块加载器不可用")) },
				uiConversation: uiConversation,
				trajectoryPolicy: function (sessionId) {
					return rpc('getTavernTrajectoryPolicy', { sessionId: sessionId }, sessionId)
				},
				isEnabled: function (sessionId) {
					return mode.getSnapshot() && mountedStories.has(String(sessionId))
				}
			})
			storyExternalHistory = external
			function currentSession() {
				if (typeof tavernMainSessionId === 'function') return tavernMainSessionId(ctx.sessions)
				const snapshot = ctx.sessions && ctx.sessions.list && ctx.sessions.list.getSnapshot()
				return snapshot && snapshot.current ? String(snapshot.current) : ''
			}
			const unsubscribe = typeof mode.subscribe === 'function' ? mode.subscribe(function () { external.refresh(currentSession()) }) : function () {}
			external.refresh(currentSession())
			return function () {
				unsubscribe()
				if (storyExternalHistory === external) storyExternalHistory = null
				external.dispose()
			}
		}, 'dsh-tavern: story external history')
		ctx.effect(function () {
			return installTavernHostChatFlow(slots, function (props, renderNative) {
				return h(TavernStoryTranscriptFlow, Object.assign({}, props, {
					renderNative: renderNative, store: options.store, executeSlash: props.executeSlash || flowExecuteSlash
				}))
			})
		}, 'dsh-tavern: story transcript flow')
		if (ctx.sessions && ctx.sessions.list && typeof ctx.sessions.list.subscribe === 'function') ctx.effect(function () {
			const list = ctx.sessions.list
			const runningStates = new Map()
			const prepareTimers = new Map()
			let lastCurrentId = ''
			const setTimer = typeof window !== 'undefined' && window && typeof window.setTimeout === 'function' ? window.setTimeout.bind(window) : setTimeout
			const clearTimer = typeof window !== 'undefined' && window && typeof window.clearTimeout === 'function' ? window.clearTimeout.bind(window) : clearTimeout
			function activeSessionId(snapshot) {
				if (typeof tavernMainSessionId === 'function') return tavernMainSessionId(ctx.sessions)
				if (snapshot && typeof snapshot.current === 'string' && snapshot.current) return String(snapshot.current)
				const items = Object.values((snapshot && snapshot.byId) || {})
				for (let index = 0; index < items.length; index += 1) {
					const item = items[index]
					if (item && item.retainedBy && (item.retainedBy.mainView ?? 0) > 0) return String(item.id || '')
				}
				return ''
			}
			function warmBackgroundSession(id) {
				const store = options.store || storyTranscriptStore
				if (!store || typeof store.peek !== 'function' || typeof store.prefetch !== 'function') return
				if (!store.peek(id) || mountedStories.has(id)) return
				if (typeof liveTavernView !== 'undefined' && liveTavernView && typeof liveTavernView.evict === 'function') {
					try { liveTavernView.evict(id) } catch (_) {}
				}
				void store.prefetch(id)
			}
			function schedulePrepareWarm(id) {
				if (!id || prepareTimers.has(id)) return
				const store = options.store || storyTranscriptStore
				if (!store || typeof store.peek !== 'function' || !store.peek(id)) return
				prepareTimers.set(id, setTimer(function () {
					prepareTimers.delete(id)
					warmBackgroundSession(id)
				}, 250))
			}
			function syncBackgroundSessions() {
				const snapshot = typeof list.getSnapshot === 'function' ? list.getSnapshot() : null
				const byId = (snapshot && snapshot.byId) || {}
				const currentId = activeSessionId(snapshot)
				const previousCurrentId = lastCurrentId
				lastCurrentId = currentId
				if (previousCurrentId && previousCurrentId !== currentId && byId[previousCurrentId] && byId[previousCurrentId].running === true) {
					schedulePrepareWarm(previousCurrentId)
				}
				const seen = new Set()
				const ids = Object.keys(byId)
				for (let index = 0; index < ids.length; index += 1) {
					const id = ids[index]
					const row = byId[id]
					const running = Boolean(row && row.running === true)
					const previous = runningStates.get(id)
					runningStates.set(id, running)
					seen.add(id)
					if (!id || id === currentId || mountedStories.has(id) || previous === undefined) continue
					if (previous === true && !running) {
						const pendingTimer = prepareTimers.get(id)
						if (pendingTimer !== undefined) { clearTimer(pendingTimer); prepareTimers.delete(id) }
						warmBackgroundSession(id)
					} else if (previous === false && running) {
						schedulePrepareWarm(id)
					}
				}
				runningStates.forEach(function (_, id) {
					if (!seen.has(id)) {
						runningStates.delete(id)
						const pendingTimer = prepareTimers.get(id)
						if (pendingTimer !== undefined) { clearTimer(pendingTimer); prepareTimers.delete(id) }
					}
				})
			}
			syncBackgroundSessions()
			const unsubscribe = list.subscribe(syncBackgroundSessions)
			return function () {
				if (typeof unsubscribe === 'function') unsubscribe()
				prepareTimers.forEach(function (timer) { clearTimer(timer) })
				prepareTimers.clear()
				runningStates.clear()
			}
		}, 'dsh-tavern: warm background story transcripts')
	}

	return Object.freeze({
		StoryTranscriptList: TavernStoryTranscriptList,
		StoryTranscriptView: TavernStoryTranscriptView,
		StoryTranscriptRow: StoryTranscriptRow,
		StoryTranscriptMarkdown: TavernStoryMarkdown,
		StoryTranscriptFlow: TavernStoryTranscriptFlow,
		register: register,
		mode: mode
	})
}
