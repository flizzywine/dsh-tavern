// 故事历史（story）正文的独立读取层。只用 play.getStoryTranscript（客户端方法名
// "getStoryTranscript"），不读 getSession、不做 reconcile，也不依赖宿主 Chat 快照或
// sessionEvents；列表组件拿到的是纯投影。
//
// 接入（主线程稍后做，本文件不注册任何槽）：
//   main.js: // @include features/story-transcript-data.js
//   main.js: exports.createTavernStoryTranscriptDataModule = createTavernStoryTranscriptDataModule
//   const storyTranscriptData = createTavernStoryTranscriptDataModule()
//   await storyTranscriptData.fetchStoryTranscript(sessionId, { historyFrom })
//   storyTranscriptData.createStoryTranscriptStore() / .useStoryTranscript(store, sessionId, { historyFrom })
//   include 顺序：本文件先于 features/story-transcript-list.js（列表复用这里的纯投影）。
//
// 输入 transcript：{source:'story', revision, from, to, messageCount, floorCount,
// floorOffset, messages:[{absoluteIndex, key, legacyTurn, nativeTurn, floorNo, messageUid, message}]}，
// 由 lib/domain/story-transcript.js 的 projectStoryTranscript 产出。

// @include-domain style-reference-protocol.cjs

// 故事行正文：持久消息可能是 {text}（story 存档）、{message}（Helper 旁路）或
// content 块数组（宿主修复行）。取不到文本时返回空串，不猜测。
function tavernStoryTranscriptMessageText(message) {
	if (typeof message === 'string') return message
	if (!message || typeof message !== 'object') return ''
	if (message.role === 'assistant' && typeof message.displayText === 'string') return message.displayText
	if (typeof message.text === 'string') return message.text
	if (typeof message.message === 'string') return message.message
	const content = Array.isArray(message.content) ? message.content
		: message.message && Array.isArray(message.message.content) ? message.message.content : null
	if (!content) return ''
	return content.filter(function (block) { return block && block.type === 'text' && typeof block.text === 'string' })
		.map(function (block) { return block.text }).join('\n')
}

function tavernStoryTranscriptHistoryFrom(value) {
	return Number.isSafeInteger(value) && value >= 0 ? value : null
}

// 侧栏（features/sidebar.js）与故事历史模块之间不直接引用：第一次创建的 store 把
// 自己的 prefetch 挂在这里，侧栏点击会话时调用它，切换瞬间就把正文读起来。
// 未注册、模块未包含或预取失败时一律静默返回 null，侧栏行为不受影响。
let TAVERN_STORY_TRANSCRIPT_PREFETCH = null
let TAVERN_STORY_TRANSCRIPT_PEEK = null
function registerTavernStoryTranscriptPrefetch(fn) {
	TAVERN_STORY_TRANSCRIPT_PREFETCH = typeof fn === 'function' ? fn : null
}
function registerTavernStoryTranscriptPeek(fn) {
	TAVERN_STORY_TRANSCRIPT_PEEK = typeof fn === 'function' ? fn : null
}
function prefetchTavernStoryTranscript(sessionId, options) {
	if (typeof TAVERN_STORY_TRANSCRIPT_PREFETCH !== 'function') return null
	try {
		const result = TAVERN_STORY_TRANSCRIPT_PREFETCH(String(sessionId || ''), options)
		return result && typeof result.then === 'function' ? result.catch(function () { return null }) : result
	} catch (_) { return null }
}
function peekTavernStoryTranscript(sessionId) {
	if (typeof TAVERN_STORY_TRANSCRIPT_PEEK !== 'function') return null
	try { return TAVERN_STORY_TRANSCRIPT_PEEK(String(sessionId || '')) || null }
	catch (_) { return null }
}

const TAVERN_HIDDEN_PROTOCOL_TAGS = new Set([
	'think', 'thinking', 'analysis', 'reasoning',
	'updatevariable', 'updatevariables', 'update_variable', 'update_variables', 'update-variable', 'update-variables',
	'initvar',
	'variable-update', 'variables-update', 'variable_update', 'variables_update', 'variables', 'variable',
	'jsonpatch', 'json_patch', 'json-patch',
	'mvu', 'mvu_update', 'mvu-update',
	'story_choices',
	'ta_hub', 'tw_hub'
])

const TAVERN_HIDDEN_RAW_END_RE = Object.freeze({
	script: /<\/script\s*>/gi,
	style: /<\/style\s*>/gi,
	textarea: /<\/textarea\s*>/gi,
	template: /<\/template\s*>/gi
})
const TAVERN_HIDDEN_BOUNDARY_RE = new Map(
	Array.from(TAVERN_HIDDEN_PROTOCOL_TAGS, function (tag) {
		return [tag, new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi')]
	})
)
const TAVERN_HIDDEN_TOKENS_RE = /^[ \t]{0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n[\s\S]*?(?:\r?\n[ \t]{0,3}\1[ \t]*(?=\r?\n|$)|(?![\s\S])))?|(`+)[\s\S]*?\2|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*?>/gim
const TAVERN_HIDDEN_STRIP_CACHE = []

function tavernStripHiddenProtocolBlocks(value) {
	const source = typeof value === 'string' ? stripStyleReferenceMarkup(value) : ''
	if (!source) return ''
	for (let i = 0; i < TAVERN_HIDDEN_STRIP_CACHE.length; i++) {
		if (TAVERN_HIDDEN_STRIP_CACHE[i].source === source) return TAVERN_HIDDEN_STRIP_CACHE[i].result
	}
	if (source.indexOf('<') < 0) return source
	let out = ''
	let cursor = 0
	let startOffset = 0
	for (let i = 0; i < TAVERN_HIDDEN_STRIP_CACHE.length; i++) {
		const cached = TAVERN_HIDDEN_STRIP_CACHE[i]
		if (cached.safeLen > 0 && source.length >= cached.safeLen && source.startsWith(cached.safePrefix)) {
			startOffset = cached.safeLen
			cursor = cached.safeLen
			out = cached.safeOut
			break
		}
	}
	const tokens = TAVERN_HIDDEN_TOKENS_RE
	tokens.lastIndex = startOffset
	let match
	let unclosedAtEof = false
	while ((match = tokens.exec(source))) {
		if (match[1] && tokens.lastIndex === source.length) {
			unclosedAtEof = true
			continue
		}
		if (!match[3]) continue
		const tag = match[3].toLowerCase()
		if ((tag === 'script' || tag === 'style' || tag === 'textarea' || tag === 'template') && !/^<\//.test(match[0]) && !/\/\s*>$/.test(match[0])) {
			const end = TAVERN_HIDDEN_RAW_END_RE[tag]
			end.lastIndex = tokens.lastIndex
			const found = end.exec(source)
			if (!found) unclosedAtEof = true
			tokens.lastIndex = found ? end.lastIndex : source.length
			continue
		}
		if (!TAVERN_HIDDEN_PROTOCOL_TAGS.has(tag)) continue
		out += source.slice(cursor, match.index)
		if (!/^<\//.test(match[0]) && !/\/\s*>$/.test(match[0])) {
			const boundary = TAVERN_HIDDEN_BOUNDARY_RE.get(tag)
			boundary.lastIndex = tokens.lastIndex
			let depth = 1, next
			while (depth && (next = boundary.exec(source))) {
				if (/^<\//.test(next[0])) depth--
				else if (!/\/\s*>$/.test(next[0])) depth++
			}
			if (depth) unclosedAtEof = true
			tokens.lastIndex = depth ? source.length : boundary.lastIndex
		}
		cursor = tokens.lastIndex
	}
	const result = cursor === 0 ? source : out + source.slice(cursor)
	if (source.length >= 256) {
		let safeLen = startOffset
		let safeOut = startOffset > 0 ? out.slice(0, out.length) : ''
		if (!unclosedAtEof) {
			const tail = source.slice(cursor)
			const hazard = tail.search(/[<`~]/)
			const cleanTail = hazard < 0 ? tail : tail.slice(0, hazard)
			const nl = cleanTail.lastIndexOf('\n')
			if (nl >= 0) {
				safeLen = cursor + nl + 1
				safeOut = (cursor === 0 ? '' : out) + tail.slice(0, nl + 1)
			}
		}
		const entry = {
			source,
			result,
			safeLen,
			safePrefix: safeLen > 0 ? source.slice(0, safeLen) : '',
			safeOut
		}
		TAVERN_HIDDEN_STRIP_CACHE.unshift(entry)
		if (TAVERN_HIDDEN_STRIP_CACHE.length > 4) TAVERN_HIDDEN_STRIP_CACHE.length = 4
	}
	return result
}

// A transcript object is immutable while one stream is being published. Reuse
// its base rows so a new partial only allocates the single overlaid tail row;
// without this every published partial rebuilt every row object and defeated
// memoization further down the list.
const TAVERN_STORY_TRANSCRIPT_ROWS_CACHE = new WeakMap()

// 严格按 messages 数组顺序逐条投影，一步都不排序：turn 只带走 legacyTurn，
// 重复、缺失、非单调的 turn 都不会重排，也不参与 key（key 由 projection 给出）。
function tavernStoryTranscriptRows(transcript) {
	const entries = transcript && Array.isArray(transcript.messages) ? transcript.messages : []
	if (transcript && typeof transcript === 'object') {
		const cached = TAVERN_STORY_TRANSCRIPT_ROWS_CACHE.get(transcript)
		if (cached && cached.messages === entries) return cached.rows
	}
	const rows = []
	let previousUser = null
	for (let position = 0; position < entries.length; position++) {
		const entry = entries[position] && typeof entries[position] === 'object' ? entries[position] : {}
		const message = entry.message && typeof entry.message === 'object' ? entry.message : {}
		const role = typeof message.role === 'string' ? message.role : ''
		// Helper-created user input feeds model context without becoming a player message.
		if (role === 'tavern-helper' && (message.tavernRole === 'user' || message.tavernHidden === true)) continue
		const absoluteIndex = Number.isInteger(entry.absoluteIndex) ? entry.absoluteIndex : null
		const key = typeof entry.key === 'string' && entry.key !== ''
			? entry.key
			: 'index:' + (absoluteIndex === null ? position : absoluteIndex)
		const floorNo = role === 'assistant' && Number.isInteger(entry.floorNo) && entry.floorNo > 0 ? entry.floorNo : null
		const legacyTurn = Number.isInteger(entry.legacyTurn) && entry.legacyTurn > 0 ? entry.legacyTurn : null
		const rawText = tavernStoryTranscriptMessageText(message)
		const streaming = role === 'assistant' && message.placeholder === true
		const text = role === 'assistant' ? tavernStripHiddenProtocolBlocks(rawText) : rawText
		const source = message.source && typeof message.source === 'object' ? message.source
			: entry.source && typeof entry.source === 'object' ? entry.source : null
		const requestId = source && typeof source.rpcId === 'string' && source.rpcId ? source.rpcId : null
		const nextEntry = entries[position + 1]
		const nextMessage = nextEntry && nextEntry.message && typeof nextEntry.message === 'object' ? nextEntry.message : null
		let inputTurnKey = null
		if (role === 'user') {
			const inputTurn = message.inputTurn
			if (Number.isSafeInteger(inputTurn) && inputTurn > 0) {
				if (entries[position - 1]?.message?.inputTurn !== inputTurn) inputTurnKey = String(inputTurn)
			} else if (nextMessage?.role === 'assistant' && Number.isSafeInteger(nextMessage.turn) && nextMessage.turn > 0) {
				inputTurnKey = String(nextMessage.turn)
			}
		}
		const rawAttachments = role === 'user'
			? (Array.isArray(message.inputAttachments) && message.inputAttachments.length > 0
				? message.inputAttachments
				: (Array.isArray(message.content) ? message.content.filter(function (block) { return block && block.type !== 'text' }) : []))
			: []
		// 旧存档里同一条提交（同一个请求号）可能被写了两行：一次准备、一次补写。
		// 视图只画第一行，否则玩家看到两个一模一样的输入气泡。
		if (role === 'user' && requestId !== null && previousUser !== null
			&& previousUser.requestId === requestId && previousUser.text === text) continue
		if (role === 'user' && requestId !== null) previousUser = { requestId: requestId, text: text }
		rows.push({
			key: key,
			position: position,
			role: role,
			// 开场（greeting）也是 1 号楼层：projection 的 floorNo 已经按 assistant 实际顺序编号。
			floorNo: floorNo,
			greeting: message.greeting === true,
			hidden: message.tavernHidden === true || message.is_hidden === true || message.hidden === true,
			legacyTurn: legacyTurn,
			nativeTurn: Number.isSafeInteger(entry.nativeTurn) && entry.nativeTurn > 0 ? entry.nativeTurn : null,
			inputTurnKey: inputTurnKey,
			absoluteIndex: absoluteIndex,
			messageUid: typeof entry.messageUid === 'string' && entry.messageUid ? entry.messageUid
				: (typeof message.messageUid === 'string' && message.messageUid ? message.messageUid : null),
			requestId: requestId,
			text: text,
			attachments: rawAttachments.length > 0 ? rawAttachments : null,
			streaming: streaming,
			tool: null,
			toolCalls: entry.toolCalls,
			projection: role === 'assistant' ? {
				version: Math.max(1, Number(message.projectionVersion) || 1),
				turn: Number.isInteger(message.turn) ? message.turn : (message.greeting === true ? 1 : 0),
				text: text,
				mode: streaming ? 'markdown' : (typeof message.displayMode === 'string' && message.displayMode ? message.displayMode : 'markdown'),
				...(!streaming && Array.isArray(message.displayParts) ? { parts: message.displayParts } : {}),
				warnings: Array.isArray(message.projectionWarnings) ? message.projectionWarnings : []
			} : null,
			message: message
		})
	}
	if (transcript && typeof transcript === 'object') TAVERN_STORY_TRANSCRIPT_ROWS_CACHE.set(transcript, { messages: entries, rows: rows })
	return rows
}

// 失败尾重新生成时，存档末尾只有玩家输入，没有旧 assistant 行可供流式覆盖。
// 在这次生成期间补一个纯视图占位行；它使用即将提交的故事轮次与绝对位置，
// 所以正式正文落盘后会复用同一 DOM。生成失败则随视图标记结束自然消失。
function tavernStoryTranscriptRegenerationDraftRows(rows, transcript, storyTurn, damperOutcome) {
	if (!Number.isInteger(storyTurn) || storyTurn <= 0 || !transcript || !Array.isArray(transcript.messages)) return rows
	const messageCount = Number(transcript.messageCount)
	// 只有包含存档尾部的窗口才能追加这一轮，往前翻历史时不把新行插进旧页。
	if (!Number.isSafeInteger(messageCount) || Number(transcript.to) !== messageCount - 1) return rows
	if (rows.some(function (row) {
		return row && row.role === 'assistant' && (row.legacyTurn === storyTurn || Number(row.message && row.message.turn) === storyTurn)
	})) return rows
	const key = 'turn:' + String(storyTurn)
	const message = {
		role: 'assistant', turn: storyTurn, text: '', placeholder: true,
		...(damperOutcome && typeof damperOutcome === 'object' ? { narrativeDamper: [damperOutcome] } : {})
	}
	return rows.concat({
		key: key,
		position: rows.length,
		role: 'assistant',
		floorNo: Math.max(0, Number(transcript.floorCount) || 0) + 1,
		greeting: false,
		legacyTurn: storyTurn,
		absoluteIndex: messageCount,
		messageUid: null,
		text: '',
		streaming: true,
		tool: null,
		projection: { version: 1, turn: storyTurn, text: '', mode: 'markdown', warnings: [] },
		message: message
	})
}

function sameDamperOutcomeValue(left, right) {
	if (left === right) return true
	if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
	try { return JSON.stringify(left) === JSON.stringify(right) }
	catch { return false }
}

function tavernStoryTranscriptDamperRows(rows, options) {
	const source = Array.isArray(rows) ? rows : []
	if (!options || typeof options !== 'object' || source.length === 0) return source
	const live = options.live && options.live.active === true && options.live.outcome && typeof options.live.outcome === 'object'
		? options.live : null
	const regenOutcome = options.regenOutcome && typeof options.regenOutcome === 'object' ? options.regenOutcome : null
	const regenerating = options.regenerating === true
	const targetUid = typeof options.targetUid === 'string' && options.targetUid !== '' ? options.targetUid : null
	const targetStoryTurn = Number.isInteger(options.storyTurn) && options.storyTurn > 0 ? options.storyTurn : null
	let index = -1
	let desiredOutcome = null
	if (regenerating) {
		if (targetUid !== null) {
			index = source.findLastIndex(function (row) {
				return row && row.role === 'assistant' && row.messageUid === targetUid
			})
		} else if (targetStoryTurn !== null) {
			index = source.findLastIndex(function (row) {
				return row && row.role === 'assistant' && (row.legacyTurn === targetStoryTurn || Number(row.message && row.message.turn) === targetStoryTurn)
			})
		}
		if (index >= 0) {
			const liveMatches = live && (
				live.targetMessageUid ? live.targetMessageUid === targetUid
					: (targetStoryTurn !== null && Number(live.storyTurn) === targetStoryTurn)
						|| live.regeneration === true
			)
			desiredOutcome = liveMatches ? live.outcome : regenOutcome
		}
	} else if (live && live.regeneration !== true) {
		const liveTurn = Number.isInteger(live.storyTurn) && live.storyTurn > 0 ? live.storyTurn : null
		index = source.findLastIndex(function (row) {
			if (!row || row.role !== 'assistant' || row.greeting || row.streaming !== true) return false
			if (live.targetMessageUid && row.messageUid === live.targetMessageUid) return true
			return liveTurn !== null && (row.legacyTurn === liveTurn || Number(row.message && row.message.turn) === liveTurn)
		})
		if (index < 0) {
			index = source.findLastIndex(function (row) {
				return Boolean(row && row.role === 'assistant' && !row.greeting && row.streaming === true)
			})
		}
		if (index >= 0) desiredOutcome = live.outcome
	}
	if (index < 0) return source
	const row = source[index]
	if (!row || !row.message || row.streaming !== true) return source
	const existingList = Array.isArray(row.message.narrativeDamper) ? row.message.narrativeDamper : null
	const swipeId = Math.max(0, Number(row.message.swipeId) || 0)
	const existing = existingList ? (existingList[swipeId] || existingList[0] || null) : null
	if (desiredOutcome) {
		if (sameDamperOutcomeValue(existing, desiredOutcome)) return source
		const nextMessage = Object.assign({}, row.message, { narrativeDamper: [desiredOutcome] })
		const next = source.slice()
		next[index] = Object.assign({}, row, { message: nextMessage })
		return next
	}
	if (regenerating && existingList) {
		const nextMessage = Object.assign({}, row.message)
		delete nextMessage.narrativeDamper
		delete nextMessage.damperState
		const next = source.slice()
		next[index] = Object.assign({}, row, { message: nextMessage })
		return next
	}
	return source
}

function tavernStoryTranscriptStreamText(partial) {
	const blocks = Array.isArray(partial && partial.blocks) ? partial.blocks : []
	const texts = []
	for (let index = 0; index < blocks.length; index++) {
		const block = blocks[index]
		if (block && block.kind === 'text' && typeof block.text === 'string' && block.text !== '') texts.push(block.text)
	}
	return texts.join('\n')
}

// Preserve the distinction between a reasoning-only chunk and one whose
// entire text is hidden protocol markup. Only the former keeps the old body.
function tavernStoryStreamContent(partial) {
	const raw = tavernStoryTranscriptStreamText(partial)
	const text = raw === '' ? '' : tavernStripHiddenProtocolBlocks(raw)
	return { hasText: raw !== '', text, visible: text.trim() !== '' }
}

function tavernStoryTranscriptReasoningState(blocks, streaming) {
	const list = Array.isArray(blocks) ? blocks : []
	const parts = []
	let lastMeaningfulKind = ''
	for (let index = 0; index < list.length; index++) {
		const block = list[index]
		if (!block || typeof block !== 'object') continue
		if (block.kind === 'reasoning') {
			if (typeof block.text === 'string' && block.text.trim() !== '') {
				parts.push(block.text)
				lastMeaningfulKind = 'reasoning'
			}
		} else if (block.kind === 'text') {
			if (typeof block.text === 'string' && block.text.trim() !== '') {
				lastMeaningfulKind = 'text'
			}
		} else {
			lastMeaningfulKind = String(block.kind || 'other')
		}
	}
	return {
		text: parts.join('\n\n'),
		live: streaming === true && parts.length > 0 && lastMeaningfulKind === 'reasoning'
	}
}

function tavernStoryTranscriptTurnReasoning(turn) {
	const steps = turn && Array.isArray(turn.steps) ? turn.steps : []
	const parts = []
	let live = false
	for (let index = 0; index < steps.length; index++) {
		const data = steps[index] && steps[index].data
		const node = data && typeof data.get === 'function' ? data.get('assistant-step') : data
		if (!node) continue
		const state = tavernStoryTranscriptReasoningState(node.blocks, node.status === 'running')
		if (state.text !== '') parts.push(state.text)
		if (state.live) live = true
	}
	return { text: parts.join('\n\n'), live: live }
}

function tavernStoryTranscriptSummarizeSteps(stepsMap, activeStep, active) {
	if (!(stepsMap instanceof Map) || stepsMap.size === 0) return { text: '', live: false }
	const keys = Array.from(stepsMap.keys()).sort(function (a, b) { return a - b })
	const parts = []
	let live = false
	for (let index = 0; index < keys.length; index++) {
		const key = keys[index]
		const entry = stepsMap.get(key)
		if (!entry || !entry.text) continue
		parts.push(entry.text)
		if (active === true && key === activeStep && entry.live === true) live = true
	}
	return { text: parts.join('\n\n'), live: live }
}

// Stream text is an overlay on the real assistant placeholder, never another
// message. Missing rows stay missing: the prepare revision must create them.
// A live partial may also overlay a regenerated committed row; a retained
// post-step partial is restricted to rows still marked placeholder=true.
// A body regeneration names its target by messageUid: the story view carries no
// regeneratedDshTurns, so the native partial turn cannot identify the row. When
// messageUid is given only that exact row may be overlaid — rows sharing the
// story turn, and the turn hint itself, stay untouched.
function tavernStoryTranscriptStreamRows(rows, partial, runningCalls, storyTurn, allowCommitted, messageUid, reasoningOverride, content) {
	if (!partial) return rows
	const source = Array.isArray(rows) ? rows : []
	const streamUid = typeof messageUid === 'string' && messageUid !== '' ? messageUid : null
	let index = -1
	if (streamUid !== null) {
		index = source.findLastIndex(function (row) {
			return row && row.role === 'assistant' && row.messageUid === streamUid
		})
	} else if (Number.isInteger(storyTurn)) {
		index = source.findLastIndex(function (row) {
			return row && row.role === 'assistant' && (row.legacyTurn === storyTurn || Number(row.message && row.message.turn) === storyTurn)
		})
	}
	if (index < 0 || (!allowCommitted && source[index].streaming !== true)) return rows
	const calls = Array.isArray(runningCalls) ? runningCalls : []
	const latestCall = calls.length ? calls[calls.length - 1] : null
	const streamed = content || tavernStoryStreamContent(partial)
	const streamedReasoning = reasoningOverride && typeof reasoningOverride === 'object'
		? { text: typeof reasoningOverride.text === 'string' ? reasoningOverride.text : '', live: reasoningOverride.live === true }
		: tavernStoryTranscriptReasoningState(partial && partial.blocks, Boolean(partial))
	const row = source[index]
	const text = streamed.hasText ? streamed.text : row.text
	const reasoningText = streamedReasoning.text !== '' ? streamedReasoning.text : (row.reasoningText || '')
	const reasoningLive = streamedReasoning.text !== '' ? streamedReasoning.live : false
	const streamingNativeTurn = reasoningOverride && Number.isInteger(reasoningOverride.nativeTurn) && reasoningOverride.nativeTurn > 0
		? reasoningOverride.nativeTurn
		: (Number.isInteger(partial && partial.turn) && partial.turn > 0 ? partial.turn : (row.streamingNativeTurn || null))
	const tool = latestCall && typeof latestCall.name === 'string' ? latestCall.name : row.tool || null
	// 仅在文本、工具和思维链均未变化时跳过复制，纯思维链增量仍需刷新行状态。
	if (row.streaming === true && row.text === text && row.tool === tool
		&& (row.reasoningText || '') === reasoningText
		&& Boolean(row.reasoningLive) === reasoningLive
		&& (row.streamingNativeTurn || null) === streamingNativeTurn) return rows
	const next = source.slice()
	next[index] = Object.assign({}, row, {
		streaming: true,
		text: text,
		reasoningText: reasoningText,
		reasoningLive: reasoningLive,
		streamingNativeTurn: streamingNativeTurn,
		tool: tool,
		projection: row.projection ? Object.assign({}, row.projection, { text: text, mode: 'markdown' }) : null
	})
	return next
}

// Host submissions are visible to the composer one frame before their player
// row reaches the durable story log. Paint those echoes as ordinary story rows
// and reconcile them by requestId; the durable row then replaces the same DOM
// node (the list uses requestId as its React key).
function tavernStoryTranscriptPendingRows(rows, pendingInputs) {
	const source = Array.isArray(rows) ? rows : []
	const pending = Array.isArray(pendingInputs) ? pendingInputs : []
	if (pending.length === 0) return source
	const represented = new Set()
	for (const row of source) {
		if (row?.requestId) represented.add(row.requestId)
		if (row?.role === 'user' && row.message?.id) represented.add('host:' + row.message.id)
	}
	const seen = new Set()
	let next = source
	for (const input of pending) {
		if (!input || typeof input !== 'object' || input.placement === 'queued') continue
		// The inbox can replace a local PendingSubmission with a projected UserMessage
		// before the story log catches up. Both represent the same input.
		const content = Array.isArray(input.content) ? input.content : null
		const requestId = content ? input.source?.rpcId || (input.id && 'host:' + input.id) : input.requestId
		if (typeof requestId !== 'string' || !requestId || represented.has(requestId) || seen.has(requestId)) continue
		const text = content ? content.filter(part => part?.type === 'text').map(part => part.text).join('')
			: typeof input.text === 'string' ? input.text : ''
		const pendingAttachments = content ? content.filter(part => part?.type === 'image' || part?.type === 'file')
			: Array.isArray(input.attachments) ? input.attachments.map(function (item) {
			if (!item || typeof item !== 'object') return null
			if (item.type === 'image' && item.value && typeof item.value === 'object') {
				return {
					type: 'image',
					preview: {
						url: item.value.previewUrl,
						...(item.value.name === undefined ? {} : { name: item.value.name }),
						...(item.value.width === undefined ? {} : { width: item.value.width }),
						...(item.value.height === undefined ? {} : { height: item.value.height })
					}
				}
			}
			if (item.type === 'file' && item.value && typeof item.value === 'object') {
				return { type: 'file', attachment: item.value }
			}
			return null
		}).filter(Boolean) : []
		if (text.trim() === '' && pendingAttachments.length === 0) continue
		seen.add(requestId)
		if (next === source) next = source.slice()
		next.push({
			key: 'pending:' + requestId,
			position: next.length,
			role: 'user',
			floorNo: null,
			greeting: false,
			legacyTurn: null,
			absoluteIndex: null,
			messageUid: null,
			requestId: requestId,
			text: text,
			attachments: pendingAttachments.length > 0 ? pendingAttachments : null,
			streaming: false,
			tool: null,
			projection: null,
			message: { role: 'user', text: text, placeholder: true, source: { kind: 'user', rpcId: requestId }, ...(pendingAttachments.length > 0 ? { inputAttachments: pendingAttachments } : {}) }
		})
	}
	return next
}

const TAVERN_STORY_TRANSCRIPT_NOOP_SUBSCRIBE = function () { return function () {} }
const TAVERN_STORY_TRANSCRIPT_IDLE_SNAPSHOT = Object.freeze({
	sessionId: '', historyFrom: null, status: 'idle', transcript: null, view: null, revision: null, error: null, ticket: 0
})


// 组件订阅 store 的 hook（顶层函数，列表文件直接复用）。store 缺失时返回 idle，
// 组件仍然无条件调用本 hook，避免条件 hook。
function useTavernStoryTranscript(store, sessionId, hookOptions) {
	const settings = hookOptions || {}
	const historyFrom = tavernStoryTranscriptHistoryFrom(settings.historyFrom)
	const enabled = settings.enabled !== false && store !== null && store !== undefined
	const force = settings.force === true
	// Read the cache for this exact target during render. Switching sessions must
	// not inherit the previous slot's snapshot, and a warm target must paint on
	// its first render instead of waiting for the read effect.
	const getSnapshot = React.useCallback(function () {
		if (!enabled) return TAVERN_STORY_TRANSCRIPT_IDLE_SNAPSHOT
		if (typeof store.snapshotFor === 'function') return store.snapshotFor(sessionId, historyFrom)
		return store.getSnapshot()
	}, [enabled, store, sessionId, historyFrom])
	const snapshot = React.useSyncExternalStore(
		enabled ? store.subscribe : TAVERN_STORY_TRANSCRIPT_NOOP_SUBSCRIBE,
		getSnapshot,
		getSnapshot)
	const read = enabled ? store.read : null
	const showPlayProcess = settings.showPlayProcess === true
	React.useEffect(function () {
		if (read === null) return
		void read(sessionId, { historyFrom: historyFrom, force: force })
	}, [read, sessionId, historyFrom, force, showPlayProcess])
	return snapshot
}

// Story windows and live views are separate projections. Coordinate reads here
// so rendering does not have to order their refresh triggers.
function useTavernStoryLiveDamper(sessionId) {
	const [damper, setDamper] = React.useState(null)
	React.useEffect(function () {
		setDamper(null)
		if (!sessionId || typeof tavernSessionSignals === 'undefined' || typeof tavernSessionSignals?.subscribe !== 'function') {
			return undefined
		}
		return tavernSessionSignals.subscribe(sessionId, 'narrative-damper', function (signal) {
			const snap = signal && signal.snapshot && typeof signal.snapshot === 'object' ? signal.snapshot : null
			if (snap && snap.active === true && snap.outcome && typeof snap.outcome === 'object') {
				setDamper(snap)
			} else {
				setDamper(null)
			}
		})
	}, [sessionId])
	return damper
}

const TAVERN_STORY_REVISION_PATHS = Object.freeze([["storageRevision"], ["tavernHelper", "stateRevision"]]);

function useTavernStoryProjectionRefresh(store, sessionId, {
	historyFrom, enabled, active, running, partial, transcript, view, externalHistory
}) {
	const live = typeof useLiveTavernView === 'function'
		? useLiveTavernView(sessionId, 'story-transcript-revision', TAVERN_STORY_REVISION_PATHS, { deferLoad: !view }) : null
	const liveRevision = Number(
		live?.view?.storageRevision ?? live?.view?.tavernHelper?.stateRevision
		?? view?.storageRevision ?? view?.tavernHelper?.stateRevision
	)
	const storyRevision = Number(transcript?.revision)
	const nativeTurn = Number.isInteger(partial?.turn) ? partial.turn : null
	const storyTurn = nativeTurn !== null && typeof tavernStoryTurnForDshTurn === 'function'
		? tavernStoryTurnForDshTurn(view, nativeTurn) : nativeTurn
	const previous = React.useRef(null)
	const requestRefresh = React.useRef(null)

	React.useEffect(function () {
		if (!active || !sessionId || typeof window === 'undefined') return undefined
		let wantedRevision = 0
		// Local invalidations have no revision. Remember any that arrive during a read.
		let requestedRead = 0, acceptedRead = 0
		const snapshot = () => store.snapshotFor(sessionId, historyFrom)
		const reached = (read, target = wantedRevision) => (read.status === 'ready' || read.status === 'empty')
			&& (target <= 0 || (Number.isSafeInteger(read.revision) && read.revision >= target))
		const refresh = createSessionRefreshController({
			loadTimeoutMs: 10000,
			retryDelaysMs: TAVERN_PROJECTION_RETRY_DELAYS_MS,
			async load({ signal }) {
				const requested = requestedRead
				const targetRevision = wantedRevision
				if (requested !== acceptedRead || !reached(snapshot(), targetRevision)) {
					await store.read(sessionId, { historyFrom, force: true, signal, minimumRevision: targetRevision })
				}
				return { requested, targetRevision }
			},
			onResult(outcome) {
				const read = snapshot()
				if (!reached(read, outcome.targetRevision)) {
					throw read.error || new Error((globalThis.__dshTavernT?.("storyTranscriptData.6fda7493") ?? "故事历史尚未读到已提交版本"))
				}
				acceptedRead = outcome.requested
				if (requestedRead !== acceptedRead || !reached(read, wantedRevision)) {
					return { delay: 0 }
				}
			},
			onError() {}
		})
		refresh.start()
		function request(revision, committed = false) {
			if (revision === undefined) requestedRead++
			else {
				const currentRevision = snapshot().revision
				if (!Number.isSafeInteger(revision) || (Number.isSafeInteger(currentRevision) && revision <= currentRevision) || revision < wantedRevision) return
				if (revision === wantedRevision && !committed) return
				wantedRevision = revision
				// A durable commit can overtake a read started while the model was still finishing.
				if (committed) refresh.replace()
			}
			refresh.request()
		}
		requestRefresh.current = request
		function changed(event) {
			if (String(event.detail?.sessionId || '') === sessionId) request()
		}
		window.addEventListener('dsh-tavern-story-mutated', changed)
		const unsubscribe = typeof tavernSessionSignals !== 'undefined' && tavernSessionSignals?.subscribe(sessionId, 'story-regenerated', signal => {
			request(Number(signal.version), true)
		})
		// tavern-state 也会因后台结算、姿态、候选和模板同步持续推进 storageRevision：
		// 排队跟进而不强行中断当前读取，避免切回刚生成完的会话时反复打断首屏正文读取。
		const unsubscribeState = typeof tavernSessionSignals !== 'undefined' && tavernSessionSignals?.subscribe(sessionId, 'tavern-state', signal => {
			const revision = Number(signal && signal.snapshot && signal.snapshot.storageRevision)
			if (Number.isSafeInteger(revision) && revision > 0) request(revision, false)
		})
		return function () {
			requestRefresh.current = null
			refresh.stop()
			window.removeEventListener('dsh-tavern-story-mutated', changed)
			if (unsubscribe) unsubscribe()
			if (unsubscribeState) unsubscribeState()
		}
	}, [store, sessionId, historyFrom, active])

	React.useEffect(function () {
		const last = previous.current
		const sameSession = last?.store === store && last.sessionId === sessionId
		const sameWindow = sameSession && last.historyFrom === historyFrom
		previous.current = { store, sessionId, historyFrom, enabled, active, running, nativeTurn, storyTurn }
		if (!active) return

		const resumed = sameSession && enabled && !last.enabled
		const turnEnded = sameSession && last.running && !running
		const openingStatus = !sameWindow ? store.snapshotFor?.(sessionId, historyFrom)?.status : null
		const openingRead = openingStatus === 'loading' || openingStatus === 'refreshing'
		const streamStarted = nativeTurn !== null && !openingRead && (!sameWindow || !last.active || last.nativeTurn !== nativeTurn)
		const streamStopped = sameSession && last.active && last.storyTurn != null && nativeTurn === null && !running
		const settled = streamStopped && Array.isArray(transcript?.messages) && transcript.messages.some(function (entry) {
			const message = entry?.message
			return message?.role === 'assistant' && message.placeholder !== true
				&& (Number(message.turn) === Number(last.storyTurn) || (entry.messageUid && entry.messageUid === view?.streamingMessageUid))
		})
		if (turnEnded) externalHistory?.refresh(sessionId, { force: true })
		if (resumed || turnEnded || streamStarted || (streamStopped && !settled)) {
			requestRefresh.current?.()
		}
		if (Number.isSafeInteger(storyRevision) && liveRevision > storyRevision) requestRefresh.current?.(liveRevision)
	}, [store, sessionId, historyFrom, enabled, active, running, nativeTurn, storyTurn,
		transcript, view, liveRevision, storyRevision, externalHistory])
}

function createTavernStoryTranscriptModeStore(storeOptions) {
	const options = storeOptions || {}
	const key = options.key || 'dsh-tavern-story-transcript-renderer'
	let storage = options.storage
	if (!storage) {
		try { storage = typeof window !== 'undefined' ? window.localStorage : null } catch (_) { storage = null }
	}
	let enabled = true
	try { enabled = storage && storage.getItem(key) === 'legacy' ? false : true } catch (_) {}
	const listeners = new Set()
	function set(value) {
		const next = value !== false
		if (next === enabled) return
		enabled = next
		try { if (storage) storage.setItem(key, enabled ? 'story' : 'legacy') } catch (_) {}
		listeners.forEach(function (listener) { listener(enabled) })
	}
	return Object.freeze({
		getSnapshot: function () { return enabled },
		subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener) } },
		set: set,
		toggle: function () { set(!enabled) }
	})
}

function useTavernStoryTranscriptMode(store) {
	return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

function createTavernStoryTranscriptDataModule(deps) {
	const options = deps || {}

	function fail(message, code) {
		return Object.assign(new Error(message), { code: code || 'STORY_TRANSCRIPT_INVALID' })
	}

	// 宿主 HTTP 通道是 main.js 的 rpc(method, args, sessionId)；测试通过 deps.rpc 注入。
	function request(method, args, sessionId, requestOptions) {
		if (typeof options.rpc === 'function') return options.rpc(method, args, sessionId, requestOptions)
		if (typeof rpc === 'function') return rpc(method, args, sessionId, requestOptions)
		return Promise.reject(fail((globalThis.__dshTavernT?.("storyTranscriptData.a811da21") ?? "故事历史缺少 RPC 通道"), 'STORY_TRANSCRIPT_NO_RPC'))
	}

	/** 一次故事历史读取：只调用 play.getStoryTranscript。 */
	async function fetchStoryTranscript(sessionId, readOptions) {
		const id = String(sessionId || '')
		if (id === '') throw fail((globalThis.__dshTavernT?.("storyTranscriptData.20df781c") ?? "故事历史缺少会话"), 'STORY_TRANSCRIPT_NO_SESSION')
		const historyFrom = tavernStoryTranscriptHistoryFrom(readOptions && readOptions.historyFrom)
		const args = historyFrom === null ? { sessionId: id } : { sessionId: id, historyFrom: historyFrom }
		if (readOptions?.includeToolCalls === true) args.includeToolCalls = true
		// 上次读到的版本与窗口签名一起带回去，服务端能毫秒级判定「屏幕上那份就是这份」，
		// 免得每次切回来都整条重投影再整条传回来。
		if (Number.isSafeInteger(readOptions?.knownRevision) && readOptions.knownRevision >= 0) args.knownRevision = readOptions.knownRevision
		if (typeof readOptions?.knownStorySignature === 'string' && readOptions.knownStorySignature !== '') args.knownStorySignature = readOptions.knownStorySignature
		const result = await request('getStoryTranscript', args, id, readOptions?.signal ? { signal: readOptions.signal } : undefined)
		return {
			sessionId: id,
			historyFrom: historyFrom,
			transcript: result && result.storyTranscript ? result.storyTranscript : null,
			view: result && result.view ? result.view : null,
			revision: result && result.revision !== undefined ? result.revision : null,
			storySignature: result && typeof result.storySignature === 'string' ? result.storySignature : null,
			unchanged: result ? result.unchanged === true : false
		}
	}

	const IDLE = TAVERN_STORY_TRANSCRIPT_IDLE_SNAPSHOT

	// 单槽用的极简 store：同一会话+historyFrom 不重复读，旧请求的晚到结果被序号挡掉。
	function createStoryTranscriptStore(storeOptions) {
		const settings = storeOptions || {}
		const load = typeof settings.load === 'function' ? settings.load : fetchStoryTranscript
		const preferences = options.displayPreferences || (typeof displayPreferences === 'undefined' ? null : displayPreferences)
		const showPlayProcess = () => preferences?.snapshot()?.debugViewEnabled === true
		const showDamperStatus = () => preferences?.snapshot()?.showDamperStatus !== false
		const subscribeProcess = preferences ? preferences.subscribe : TAVERN_STORY_TRANSCRIPT_NOOP_SUBSCRIBE
		const listeners = new Set()
		// The visible store is single-slot, but switching sessions must not throw away
		// every transcript it already downloaded. Keep a small LRU by session+window;
		// force/read-after-mutation still bypasses it and replaces the cached revision.
		// 手机在 5~12 个对话之间来回切：窗口缓存只留 4 份时刚切一圈就全被踢光，每次切回
		// 都要重新走一遍 getStoryTranscript（整条正文重传 + 重投影）。
		const cacheSize = Number.isSafeInteger(settings.cacheSize) ? Math.max(0, settings.cacheSize) : 12
		const cache = new Map()
		const prefetches = new Map()
		let ticket = 0
		let inflight = null
		let state = IDLE

		function requestTargetKey(id, historyFrom, includeToolCalls) {
			return JSON.stringify([id, historyFrom, Boolean(includeToolCalls)])
		}
		function linkAbortSignal(externalSignal, controller) {
			if (!externalSignal || !controller) return function () {}
			if (externalSignal.aborted) {
				try { controller.abort() } catch (_) {}
				return function () {}
			}
			if (typeof externalSignal.addEventListener !== 'function') return function () {}
			const listener = function () { try { controller.abort() } catch (_) {} }
			externalSignal.addEventListener('abort', listener)
			return function () {
				try { externalSignal.removeEventListener('abort', listener) } catch (_) {}
			}
		}
		function raceAbortSignal(promise, signal) {
			if (!signal) return promise
			if (signal.aborted) {
				return Promise.reject(Object.assign(new Error((globalThis.__dshTavernT?.("storyTranscriptData.d35da5b1") ?? "故事读取已取消")), { name: 'AbortError' }))
			}
			if (typeof signal.addEventListener !== 'function') return promise
			return new Promise(function (resolve, reject) {
				const onAbort = function () {
					reject(Object.assign(new Error((globalThis.__dshTavernT?.("storyTranscriptData.d35da5b1") ?? "故事读取已取消")), { name: 'AbortError' }))
				}
				signal.addEventListener('abort', onAbort, { once: true })
				Promise.resolve(promise).then(function (value) {
					signal.removeEventListener('abort', onAbort)
					resolve(value)
				}, function (error) {
					signal.removeEventListener('abort', onAbort)
					reject(error)
				})
			})
		}

		// 快速连切时，上一局还没回来的读已经没有意义：直接中断，别让它继续占着主线程
		// 和内存。取消只发生在客户端；服务端故事窗口缓存照旧命中，下次切换是毫秒级的。
		function abortInflight() {
			const previous = inflight
			inflight = null
			if (!previous) return
			try { previous.controller && previous.controller.abort() } catch (_) {}
		}
		// 外部传了 signal 就跟着外部取消，没传就由内部接管；切换会话或显式强制重读抢占旧请求。
		function beginRequest(externalSignal, targetKey, baseline) {
			if (typeof AbortController !== 'function') {
				const fallbackEntry = { controller: null, targetKey: targetKey, baseline: baseline || null, loadPromise: null }
				inflight = fallbackEntry
				return {
					entry: fallbackEntry,
					signal: externalSignal,
					done: function () { if (inflight === fallbackEntry) inflight = null }
				}
			}
			abortInflight()
			const controller = new AbortController()
			const entry = { controller: controller, targetKey: targetKey, baseline: baseline || null, loadPromise: null }
			inflight = entry
			const unlink = linkAbortSignal(externalSignal, controller)
			return {
				entry: entry,
				signal: controller.signal,
				done: function () {
					unlink()
					if (inflight === entry) inflight = null
				}
			}
		}

		function cacheKey(sessionId, historyFrom) { return JSON.stringify([sessionId, historyFrom]) }
		function touch(key) {
			const cached = cache.get(key)
			if (!cached) return null
			cache.delete(key)
			cache.set(key, cached)
			return cached
		}
		function remember(key, value) {
			if (cacheSize === 0) return
			cache.delete(key)
			cache.set(key, value)
			while (cache.size > cacheSize) cache.delete(cache.keys().next().value)
		}

		// The story response's view is the story's own reduced projection (no round bodies,
		// fork turns or editable inputs); it stays here. The live session view (getSession) is
		// another projection with its own readers: publishing this one into it made the stage
		// lose and regain the round's text on every story read while a round was running.
		function publish(next) {
			state = next
			listeners.forEach(function (listener) {
				try { listener(state) } catch (_) { /* 订阅方自己处理 */ }
			})
		}
		function subscribe(listener) {
			if (typeof listener !== 'function') return function () {}
			listeners.add(listener)
			return function () { listeners.delete(listener) }
		}
		function getSnapshot() { return state }
		function peek(sessionId, historyFrom) {
			const id = String(sessionId || '')
			const from = tavernStoryTranscriptHistoryFrom(historyFrom)
			if (id === '') return null
			if (state.sessionId === id && state.historyFrom === from) return state
			return cache.get(cacheKey(id, from)) || null
		}
		function snapshotFor(sessionId, historyFrom) {
			return peek(sessionId, historyFrom) || IDLE
		}

		async function read(sessionId, readOptions) {
			const id = String(sessionId || '')
			const historyFrom = tavernStoryTranscriptHistoryFrom(readOptions && readOptions.historyFrom)
			const force = readOptions && readOptions.force === true
			const includeToolCalls = showPlayProcess()
			const key = cacheKey(id, historyFrom)
			const sameSession = state.sessionId === id
			const sameTarget = sameSession && state.historyFrom === historyFrom && (!includeToolCalls || state.includeToolCalls)
			if (id === '') {
				if (state !== IDLE) {
					ticket += 1
					publish(IDLE)
				}
				return state
			}
			if (!force && sameTarget && (state.status === 'loading' || state.status === 'refreshing')) return state
			if (!force && sameTarget && (state.status === 'ready' || state.status === 'empty')) {
				touch(key)
				return state
			}
			const cached = force ? null : touch(key)
			const cacheHit = cached && (!includeToolCalls || cached.includeToolCalls) ? cached : null
			// 缓存只负责首帧：玩家切走再切回时，这一局在别的视图里可能已经生成完，
			// 宿主的流和 turn/end 都不会通知这里。命中缓存仍然继续读一次，落盘的
			// 正文到位后替换这份旧快照（先上屏、后补读）；补读失败就留着缓存，
			// 不把已经画出来的正文换成错误。
			if (cacheHit) {
				const shown = ++ticket
				publish(Object.assign({}, cacheHit, { ticket: shown }))
			}
			const current = ++ticket
			if (cacheHit === null) {
				publish({
					sessionId: id,
					historyFrom: historyFrom,
					includeToolCalls: includeToolCalls,
					status: sameSession && state.transcript ? 'refreshing' : 'loading',
					transcript: sameSession ? state.transcript : null,
					view: sameSession ? state.view : null,
					revision: sameSession ? state.revision : null,
					error: null,
					ticket: current
				})
			}
			const targetKey = requestTargetKey(id, historyFrom, includeToolCalls)
			const minimumRevision = Number.isSafeInteger(readOptions?.minimumRevision) && readOptions.minimumRevision > 0
				? readOptions.minimumRevision : 0
			let pendingRequest = null
			let unlinkJoined = null
			try {
				let result
				let effectiveHit = cacheHit
				let signal = readOptions?.signal
				// 切换会话时首读已经在途，随后视图或信号带着目标版本跟进：同一目标直接复用这趟在途读，
				// 避免刚发出去的请求被自己打断重发；若返回版本仍低于目标版本再补读一次。
				const joinable = force && minimumRevision > 0 && inflight && inflight.targetKey === targetKey
					&& inflight.loadPromise && !(inflight.controller && inflight.controller.signal && inflight.controller.signal.aborted)
					? inflight : null
				if (joinable) {
					unlinkJoined = linkAbortSignal(readOptions?.signal, joinable.controller)
					signal = joinable.controller ? joinable.controller.signal : readOptions?.signal
					const joined = await raceAbortSignal(joinable.loadPromise, signal)
					unlinkJoined()
					unlinkJoined = null
					if (current !== ticket) return state
					signal?.throwIfAborted()
					if (joined && Number.isSafeInteger(joined.revision) && joined.revision >= minimumRevision) {
						result = joined
						effectiveHit = cacheHit || joinable.baseline
					}
				}
				if (result === undefined) {
					pendingRequest = beginRequest(readOptions?.signal, targetKey, cacheHit)
					signal = pendingRequest.signal
					const activePrefetch = !force ? prefetches.get(targetKey) : null
					const loadWork = activePrefetch && activePrefetch.baseline === cacheHit
						? activePrefetch.loadPromise
						: load(id, { historyFrom: historyFrom === null ? undefined : historyFrom,
							...(includeToolCalls ? { includeToolCalls: true } : {}),
							// 缓存命中时把上次的版本与窗口签名带回去：服务端据此判定正文没变就只回
							// { unchanged: true }，既不重投影也不整条重传。
							...(cacheHit && Number.isSafeInteger(cacheHit.revision) && cacheHit.revision >= 0 ? { knownRevision: cacheHit.revision } : {}),
							...(cacheHit && typeof cacheHit.storySignature === 'string' && cacheHit.storySignature !== '' ? { knownStorySignature: cacheHit.storySignature } : {}),
							...(signal ? { signal } : {}) })
					pendingRequest.entry.loadPromise = loadWork
					result = await raceAbortSignal(loadWork, signal)
				}
				if (current !== ticket) return state
				signal?.throwIfAborted()
				if (minimumRevision > 0 && !(result?.revision >= minimumRevision)) {
					throw new Error((globalThis.__dshTavernT?.("storyTranscriptData.6fda7493") ?? "故事历史尚未读到已提交版本"))
				}
				if (result && result.unchanged === true && effectiveHit) {
					// 屏幕上这份就是服务端当前这份：只把它放回 LRU 前排，不重新 publish，
					// 免得一次切回白白触发整棵故事列表重绘。
					remember(key, effectiveHit)
					if (state.sessionId !== id || state.historyFrom !== historyFrom || state.revision !== effectiveHit.revision || state.status !== effectiveHit.status) {
						publish(Object.assign({}, effectiveHit, { ticket: current }))
					}
					return state
				}
				const transcript = result && result.transcript ? result.transcript : null
				const next = {
					sessionId: id, historyFrom: historyFrom, includeToolCalls: includeToolCalls,
					status: transcript ? 'ready' : 'empty',
					transcript: transcript,
					view: result && result.view ? result.view : null,
					revision: result && result.revision !== undefined ? result.revision : null,
					storySignature: result && typeof result.storySignature === 'string' ? result.storySignature : null,
					error: null, ticket: current
				}
				remember(key, next)
				publish(next)
			} catch (error) {
				if (current !== ticket) return state
				// 有缓存就已经有东西可看：后台补读失败不打扰玩家，缓存留着，
				// 下一次切换、故事变更或 force 读取会再试。
				if (cacheHit) return state
				const preserve = state.sessionId === id && state.transcript
				publish({ sessionId: id, historyFrom: historyFrom, status: 'error', transcript: preserve ? state.transcript : null,
					view: preserve ? state.view : null, revision: preserve ? state.revision : null,
					storySignature: preserve ? state.storySignature : null, error: error, ticket: current })
			} finally {
				if (unlinkJoined) unlinkJoined()
				if (pendingRequest) pendingRequest.done()
			}
			return state
		}

		// 点击会话或后台会话结束生成时先把正文读起来（后台会话不改可见状态），切过去时
		// 服务端与本地窗口缓存都已经拿到最新楼层，不用再等 getSession 落地才发第一次读。
		async function prefetch(sessionId, prefetchOptions) {
			const id = String(sessionId || '')
			if (id === '') return null
			const historyFrom = tavernStoryTranscriptHistoryFrom(prefetchOptions && prefetchOptions.historyFrom)
			const includeToolCalls = showPlayProcess()
			const key = cacheKey(id, historyFrom)
			if (state.sessionId === id && state.historyFrom === historyFrom && state.transcript
				&& (!includeToolCalls || state.includeToolCalls)) return state
			const targetKey = requestTargetKey(id, historyFrom, includeToolCalls)
			const existingPrefetch = prefetches.get(targetKey)
			if (existingPrefetch) return existingPrefetch.promise
			const known = cache.get(key)
			const baseline = known && (!includeToolCalls || known.includeToolCalls) ? known : null
			const loadPromise = Promise.resolve().then(function () {
				return load(id, { historyFrom: historyFrom === null ? undefined : historyFrom,
					...(includeToolCalls ? { includeToolCalls: true } : {}),
					...(baseline && Number.isSafeInteger(baseline.revision) && baseline.revision >= 0 ? { knownRevision: baseline.revision } : {}),
					...(baseline && typeof baseline.storySignature === 'string' && baseline.storySignature !== '' ? { knownStorySignature: baseline.storySignature } : {}) })
			})
			const entry = { baseline: baseline, loadPromise: loadPromise, promise: null }
			entry.promise = loadPromise.then(function (result) {
				if (result && result.unchanged === true) {
					if (baseline) remember(key, baseline)
					return baseline || null
				}
				const transcript = result && result.transcript ? result.transcript : null
				if (!transcript) return null
				const next = {
					sessionId: id, historyFrom: historyFrom, includeToolCalls: includeToolCalls,
					status: 'ready', transcript: transcript,
					view: result && result.view ? result.view : null,
					revision: result && result.revision !== undefined ? result.revision : null,
					storySignature: result && typeof result.storySignature === 'string' ? result.storySignature : null,
					error: null, ticket: ticket
				}
				// 预取只写缓存，不抢其他会话的可见槽位；比它新的读已经落盘时以新的为准。
				const current = cache.get(key)
				if (current && Number.isSafeInteger(current.revision) && Number.isSafeInteger(next.revision)
					&& current.revision > next.revision) return current
				remember(key, next)
				if (state.sessionId === id && state.historyFrom === historyFrom
					&& (!includeToolCalls || state.includeToolCalls === includeToolCalls)
					&& (!state.transcript || (Number.isSafeInteger(next.revision) && (!Number.isSafeInteger(state.revision) || next.revision > state.revision)))) {
					const shown = ++ticket
					publish(Object.assign({}, next, { ticket: shown }))
				}
				return next
			}, function () { return null }).finally(function () {
				if (prefetches.get(targetKey) === entry) prefetches.delete(targetKey)
			})
			prefetches.set(targetKey, entry)
			return entry.promise
		}
		function reset() {
			ticket += 1
			abortInflight()
			prefetches.clear()
			cache.clear()
			publish(IDLE)
		}

		// 侧栏点会话时用它预热：只写缓存，不改可见槽位，失败静默。
		if (!TAVERN_STORY_TRANSCRIPT_PREFETCH) {
			registerTavernStoryTranscriptPrefetch(function (sessionId) { return prefetch(sessionId) })
		}
		if (!TAVERN_STORY_TRANSCRIPT_PEEK) {
			registerTavernStoryTranscriptPeek(function (sessionId) {
				const id = String(sessionId || '')
				if (!id) return null
				if (state.sessionId === id && state.transcript) return state.transcript
				const hit = peek(id)
				return hit && hit.transcript ? hit.transcript : null
			})
		}

		return Object.freeze({ subscribe: subscribe, getSnapshot: getSnapshot, snapshotFor: snapshotFor, peek: peek, read: read,
			prefetch: prefetch, reset: reset, subscribeProcess, showPlayProcess, showDamperStatus })
	}

	return Object.freeze({
		fetchStoryTranscript: fetchStoryTranscript,
		createStoryTranscriptStore: createStoryTranscriptStore,
		useStoryTranscript: useTavernStoryTranscript,
		useLiveDamper: useTavernStoryLiveDamper,
		useProjectionRefresh: useTavernStoryProjectionRefresh,
		createModeStore: createTavernStoryTranscriptModeStore,
		useMode: useTavernStoryTranscriptMode,
		// 纯投影，列表组件与本模块的测试共用（顶层同名函数）。
		storyTranscriptRows: tavernStoryTranscriptRows,
		storyTranscriptRegenerationDraftRows: tavernStoryTranscriptRegenerationDraftRows,
		storyTranscriptDamperRows: tavernStoryTranscriptDamperRows,
		storyTranscriptStreamRows: tavernStoryTranscriptStreamRows,
		storyTranscriptPendingRows: tavernStoryTranscriptPendingRows,
		storyTranscriptStreamText: tavernStoryTranscriptStreamText,
		storyTranscriptMessageText: tavernStoryTranscriptMessageText
	})
}
