// Clean-room mock of LittleWhiteBox streaming generation pool (/xbgen, /xbgenraw,
// and window.xiaobaixStreamingGeneration) for DSH Tavern st-compat.

const MAX_SESSION_HISTORY = 64;
const MAX_HISTORY_PLACEHOLDER = 200;

const ROLE_ALIASES = Object.freeze({
	sys: "system",
	system: "system",
	user: "user",
	usr: "user",
	human: "user",
	assistant: "assistant",
	asst: "assistant",
	ai: "assistant",
	model: "assistant",
	char: "assistant",
});

function normalizeRole(role, fallback = "user") {
	const key = String(role || "").trim().toLowerCase();
	return ROLE_ALIASES[key] || fallback;
}

function parseBoolFlag(value, defaultValue = false) {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (value === undefined || value === null || value === "") return defaultValue;
	const text = String(value).trim().toLowerCase();
	if (text === "true" || text === "on" || text === "1" || text === "yes") return true;
	if (text === "false" || text === "off" || text === "0" || text === "no") return false;
	return defaultValue;
}

function parseOptionalNumber(value) {
	if (value === undefined || value === null || value === "") return undefined;
	const num = Number(value);
	return Number.isFinite(num) ? num : undefined;
}

function parseStopSequences(value) {
	if (value === undefined || value === null || value === "") return undefined;
	if (Array.isArray(value)) {
		const list = value.map((item) => String(item)).filter((item) => item.length > 0);
		return list.length ? list : undefined;
	}
	const text = String(value).trim();
	if (!text) return undefined;
	if (text.startsWith("[")) {
		try {
			const parsed = JSON.parse(text);
			if (Array.isArray(parsed)) {
				const list = parsed.map((item) => String(item)).filter((item) => item.length > 0);
				return list.length ? list : undefined;
			}
		} catch (_) {
			// Fall through to delimiter/single stop handling.
		}
	}
	if (text.includes(",") && !text.includes("\n")) {
		const list = text.split(",").map((item) => item.trim()).filter(Boolean);
		return list.length ? list : undefined;
	}
	return [text];
}

function normalizeMessageEntry(entry, defaultRole = "user") {
	if (typeof entry === "string") {
		return { role: defaultRole, content: entry };
	}
	if (!entry || typeof entry !== "object") return null;
	const rawContent = entry.content !== undefined
		? entry.content
		: (entry.text !== undefined ? entry.text : entry.message);
	if (rawContent === undefined || rawContent === null) return null;
	return {
		role: normalizeRole(entry.role, defaultRole),
		content: String(rawContent),
	};
}

/**
 * Decode UTF-8 Base64URL (or standard Base64) string into a JS string.
 */
export function decodeBase64UrlUtf8(input) {
	if (typeof input !== "string") return "";
	const cleaned = input.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
	if (!cleaned) return "";
	const remainder = cleaned.length % 4;
	if (remainder === 1) {
		throw new Error("Invalid Base64URL length");
	}
	const padded = remainder === 0 ? cleaned : cleaned + "=".repeat(4 - remainder);
	if (typeof atob === "function") {
		const binary = atob(padded);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			bytes[i] = binary.charCodeAt(i);
		}
		if (typeof TextDecoder === "function") {
			return new TextDecoder("utf-8").decode(bytes);
		}
		let percentEncoded = "";
		for (let i = 0; i < bytes.length; i++) {
			percentEncoded += "%" + bytes[i].toString(16).padStart(2, "0");
		}
		return decodeURIComponent(percentEncoded);
	}
	if (typeof Buffer !== "undefined") {
		return Buffer.from(padded, "base64").toString("utf8");
	}
	throw new Error("Base64 decoding is unavailable in this environment");
}

/**
 * Parse multi-message prompt blocks supporting:
 * 1. JSON array of { role, content } or single message object
 * 2. Semicolon-separated role={...} segments with nested brace tracking
 * 3. Plain string fallback
 */
export function parsePromptMessages(input, defaultRole = "user") {
	if (input === undefined || input === null) return [];
	if (Array.isArray(input)) {
		return input.map((item) => normalizeMessageEntry(item, defaultRole)).filter(Boolean);
	}
	if (typeof input === "object") {
		if (Array.isArray(input.messages)) {
			return input.messages.map((item) => normalizeMessageEntry(item, defaultRole)).filter(Boolean);
		}
		const single = normalizeMessageEntry(input, defaultRole);
		return single ? [single] : [];
	}

	const text = String(input).trim();
	if (!text) return [];

	// 1. JSON array or object
	if (text.startsWith("[") || text.startsWith("{")) {
		try {
			const parsed = JSON.parse(text);
			if (Array.isArray(parsed)) {
				return parsed.map((item) => normalizeMessageEntry(item, defaultRole)).filter(Boolean);
			}
			if (parsed && typeof parsed === "object") {
				if (Array.isArray(parsed.messages)) {
					return parsed.messages.map((item) => normalizeMessageEntry(item, defaultRole)).filter(Boolean);
				}
				const single = normalizeMessageEntry(parsed, defaultRole);
				if (single) return [single];
			}
		} catch (_) {
			// Fall through to role={...} syntax or plain text.
		}
	}

	// 2. role={...};role2={...} syntax with nested brace support
	const segments = [];
	let cursor = 0;
	const len = text.length;
	while (cursor < len) {
		while (cursor < len && (/[\s;]/.test(text[cursor]))) cursor++;
		if (cursor >= len) break;

		const head = text.slice(cursor);
		const match = /^([a-zA-Z]+)\s*=\s*\{/.exec(head);
		if (!match) {
			segments.length = 0;
			break;
		}
		const rawRole = match[1].toLowerCase();
		if (!Object.prototype.hasOwnProperty.call(ROLE_ALIASES, rawRole)) {
			segments.length = 0;
			break;
		}
		const role = ROLE_ALIASES[rawRole];
		let i = cursor + match[0].length;
		let depth = 1;
		let content = "";
		let closed = false;
		while (i < len) {
			const ch = text[i];
			if (ch === "\\" && i + 1 < len) {
				const next = text[i + 1];
				if (next === "{" || next === "}" || next === "\\") {
					content += next;
					i += 2;
					continue;
				}
			}
			if (ch === "{") {
				depth++;
				content += ch;
				i++;
				continue;
			}
			if (ch === "}") {
				depth--;
				if (depth === 0) {
					closed = true;
					i++;
					break;
				}
				content += ch;
				i++;
				continue;
			}
			content += ch;
			i++;
		}
		if (!closed) {
			segments.length = 0;
			break;
		}
		segments.push({ role, content });
		cursor = i;
	}
	if (segments.length > 0) return segments;

	// 3. Plain text fallback
	return [{ role: defaultRole, content: text }];
}

export function parseBase64PromptMessages(encoded, defaultRole = "user") {
	if (encoded === undefined || encoded === null || encoded === "") return [];
	if (Array.isArray(encoded)) {
		return parsePromptMessages(encoded, defaultRole);
	}
	const decoded = decodeBase64UrlUtf8(String(encoded));
	if (!decoded.trim()) return [];
	return parsePromptMessages(decoded, defaultRole);
}

function getStContext(win) {
	try {
		if (win && win.SillyTavern && typeof win.SillyTavern.getContext === "function") {
			return win.SillyTavern.getContext() || null;
		}
	} catch (_) {}
	return null;
}

function extractChatMessages(win, ctx) {
	if (ctx && Array.isArray(ctx.chat)) {
		return ctx.chat;
	}
	if (win && typeof win.getChatMessages === "function") {
		try {
			const list = win.getChatMessages("0-{{lastMessageId}}");
			if (Array.isArray(list)) return list;
		} catch (_) {}
	}
	return [];
}

function getMessageText(msg) {
	if (!msg || typeof msg !== "object") return "";
	if (typeof msg.mes === "string") return msg.mes;
	if (typeof msg.message === "string") return msg.message;
	if (typeof msg.content === "string") return msg.content;
	return "";
}

function getMessageRole(msg) {
	if (!msg || typeof msg !== "object") return "user";
	if (typeof msg.role === "string" && ROLE_ALIASES[msg.role.toLowerCase()]) {
		return ROLE_ALIASES[msg.role.toLowerCase()];
	}
	if (msg.is_system) return "system";
	if (msg.is_user) return "user";
	return "assistant";
}

function getMessageSpeaker(msg, ctx) {
	if (msg && typeof msg.name === "string" && msg.name.trim()) return msg.name.trim();
	const role = getMessageRole(msg);
	if (role === "user") return (ctx && ctx.name1) || "User";
	if (role === "system") return "System";
	return (ctx && ctx.name2) || "Assistant";
}

export function formatHistorySlice(chat, count, ctx = null) {
	if (!Array.isArray(chat) || !chat.length) return "";
	const limit = Math.max(0, Math.min(MAX_HISTORY_PLACEHOLDER, Math.floor(Number(count) || 0)));
	if (limit === 0) return "";
	const visible = chat.filter((msg) => {
		if (!msg || typeof msg !== "object") return false;
		const text = getMessageText(msg);
		return text.trim().length > 0;
	});
	const slice = visible.slice(-limit);
	return slice.map((msg) => `${getMessageSpeaker(msg, ctx)}：${getMessageText(msg)}`).join("\n");
}

function formatWorldInfoEntries(entries) {
	if (typeof entries === "string") return entries.trim();
	if (!Array.isArray(entries)) return "";
	const parts = [];
	for (const entry of entries) {
		if (!entry) continue;
		if (typeof entry === "string") {
			if (entry.trim()) parts.push(entry.trim());
			continue;
		}
		if (typeof entry !== "object") continue;
		if (entry.disable === true || entry.enabled === false) continue;
		const text = String(entry.content ?? entry.text ?? "").trim();
		if (text) parts.push(text);
	}
	return parts.join("\n\n");
}

async function resolveWorldInfoText(win, ctx, options) {
	if (options && typeof options.getWorldInfo === "function") {
		try {
			const result = await options.getWorldInfo(ctx);
			const formatted = formatWorldInfoEntries(result);
			if (formatted) return formatted;
		} catch (_) {}
	}
	if (ctx) {
		const direct = formatWorldInfoEntries(ctx.worldInfo ?? ctx.world_info ?? ctx.lorebook);
		if (direct) return direct;
	}

	const helper = (win && win.TavernHelper) || win;
	const getWorldbook = helper && typeof helper.getWorldbook === "function"
		? helper.getWorldbook.bind(helper)
		: (win && typeof win.getWorldbook === "function" ? win.getWorldbook.bind(win) : null);
	if (!getWorldbook) return "";

	const bookNames = new Set();
	try {
		const getChatBook = (helper && helper.getChatWorldbookName) || (win && win.getChatWorldbookName);
		if (typeof getChatBook === "function") {
			const name = await getChatBook();
			if (name) bookNames.add(String(name));
		}
	} catch (_) {}
	try {
		const getCharBooks = (helper && helper.getCharWorldbookNames) || (win && win.getCharWorldbookNames);
		if (typeof getCharBooks === "function") {
			const binding = await getCharBooks("current");
			if (binding && typeof binding === "object") {
				if (binding.primary) bookNames.add(String(binding.primary));
				if (Array.isArray(binding.additional)) {
					for (const name of binding.additional) {
						if (name) bookNames.add(String(name));
					}
				}
			}
		}
	} catch (_) {}
	try {
		const getGlobalBooks = (helper && helper.getGlobalWorldbookNames) || (win && win.getGlobalWorldbookNames);
		if (typeof getGlobalBooks === "function") {
			const list = await getGlobalBooks();
			if (Array.isArray(list)) {
				for (const name of list) {
					if (name) bookNames.add(String(name));
				}
			}
		}
	} catch (_) {}

	if (!bookNames.size) return "";
	const blocks = [];
	for (const name of bookNames) {
		try {
			const entries = await getWorldbook(name);
			const text = formatWorldInfoEntries(entries);
			if (text) blocks.push(text);
		} catch (_) {}
	}
	return blocks.join("\n\n");
}

function resolvePresetMessages(ctx, options) {
	if (options && typeof options.getPresetPrompts === "function") {
		try {
			const custom = options.getPresetPrompts(ctx);
			if (Array.isArray(custom)) {
				return custom.map((item) => normalizeMessageEntry(item, "system")).filter(Boolean);
			}
		} catch (_) {}
	}
	const result = [];
	const mainPrompt = ctx && (
		ctx.mainPrompt
		|| (ctx.chatCompletionSettings && ctx.chatCompletionSettings.prompts && Array.isArray(ctx.chatCompletionSettings.prompts)
			? ctx.chatCompletionSettings.prompts
				.filter((p) => p && p.enabled !== false && typeof p.content === "string" && p.content.trim())
				.map((p) => ({ role: normalizeRole(p.role, "system"), content: p.content }))
			: null)
	);
	if (typeof mainPrompt === "string" && mainPrompt.trim()) {
		result.push({ role: "system", content: mainPrompt });
	} else if (Array.isArray(mainPrompt)) {
		result.push(...mainPrompt);
	}
	return result;
}

function parseAddonList(addonValue) {
	if (!addonValue) return [];
	const rawList = Array.isArray(addonValue)
		? addonValue
		: String(addonValue).split(/[,;\s]+/);
	const normalized = [];
	for (const item of rawList) {
		const key = String(item || "").trim().toLowerCase();
		if (!key) continue;
		if (key === "preset" || key === "presets") normalized.push("preset");
		else if (key === "chathistory" || key === "chat_history" || key === "history") normalized.push("chatHistory");
		else if (key === "worldinfo" || key === "world_info" || key === "wi" || key === "lorebook") normalized.push("worldInfo");
	}
	return normalized;
}

export async function expandInlinePlaceholders(text, { win, ctx, options, worldInfoCache } = {}) {
	let output = String(text ?? "");
	if (!output) return output;

	if (/\{\$history\d+\}/i.test(output)) {
		const chat = extractChatMessages(win, ctx);
		output = output.replace(/\{\$history(\d+)\}/gi, (_match, n) => {
			return formatHistorySlice(chat, Number(n), ctx);
		});
	}

	if (/\{\$worldinfo\}/i.test(output)) {
		let wiText;
		if (worldInfoCache && worldInfoCache.loaded) {
			wiText = worldInfoCache.value;
		} else {
			wiText = await resolveWorldInfoText(win, ctx, options);
			if (worldInfoCache) {
				worldInfoCache.loaded = true;
				worldInfoCache.value = wiText;
			}
		}
		output = output.replace(/\{\$worldinfo\}/gi, () => wiText);
	}

	return output;
}

function hasExternalLwbStreamingPlugin(win) {
	if (!win || typeof win !== "object") return false;
	const existing = win.xiaobaixStreamingGeneration;
	if (existing && typeof existing === "object" && existing.__dshLwbMock !== true) {
		return true;
	}
	const tasksFacade = win.XBTasks;
	if (tasksFacade && typeof tasksFacade === "object" && tasksFacade.__dshLwbMock !== true) {
		return true;
	}
	return false;
}

function resolveGenerateRawFn(win, ctx) {
	if (win && win.TavernHelper && typeof win.TavernHelper.generateRaw === "function") {
		return win.TavernHelper.generateRaw.bind(win.TavernHelper);
	}
	if (win && typeof win.generateRaw === "function") {
		return win.generateRaw.bind(win);
	}
	if (ctx && typeof ctx.generateRaw === "function") {
		return ctx.generateRaw.bind(ctx);
	}
	return null;
}

function resolveGenerateFn(win) {
	if (win && win.TavernHelper && typeof win.TavernHelper.generate === "function") {
		return win.TavernHelper.generate.bind(win.TavernHelper);
	}
	if (win && typeof win.generate === "function") {
		return win.generate.bind(win);
	}
	return null;
}

/**
 * Install the Clean-Room LittleWhiteBox streaming generation pool on `win`.
 * Automatically yields if an external (non-mock) LittleWhiteBox plugin is already present.
 */
export function installLwbStreaming(win, options = {}) {
	if (!win || typeof win !== "object") {
		return { installed: false, yielded: false, api: null, uninstall() {} };
	}

	if (hasExternalLwbStreamingPlugin(win)) {
		return {
			installed: false,
			yielded: true,
			api: win.xiaobaixStreamingGeneration || null,
			uninstall() {},
		};
	}

	const sessions = new Map();
	const completionTimers = new Set();
	let generationEpoch = 0;
	let sessionSeq = 0;
	let lastSessionId = null;
	let lastCompletedText = "";
	const registeredSlashNames = [];

	function nextSessionId() {
		sessionSeq += 1;
		return `xbgen_${Date.now()}_${sessionSeq}`;
	}

	function snapshotSession(session) {
		if (!session) return null;
		return {
			id: session.id,
			prompt: session.prompt,
			status: session.status,
			text: session.text,
			content: session.text,
			chunks: session.chunks.slice(),
			error: session.error,
			startedAt: session.startedAt,
			updatedAt: session.updatedAt,
			completedAt: session.completedAt,
			isGenerating: session.status === "running",
			isDone: session.status !== "running",
		};
	}

	function pruneOldSessions() {
		if (sessions.size <= MAX_SESSION_HISTORY) return;
		for (const [id, session] of sessions) {
			if (sessions.size <= MAX_SESSION_HISTORY) break;
			if (session.status !== "running" && id !== lastSessionId) {
				sessions.delete(id);
			}
		}
	}

	function createSessionRecord(id, prompt) {
		const sessionId = id !== undefined && id !== null && String(id).trim() !== ""
			? String(id).trim()
			: nextSessionId();
		const now = Date.now();
		const record = {
			id: sessionId,
			generationId: `lwb_gen_${sessionId}_${now}`,
			prompt: String(prompt ?? ""),
			status: "running",
			text: "",
			chunks: [],
			error: null,
			startedAt: now,
			updatedAt: now,
			completedAt: null,
			streamingCompletedSent: false,
			epoch: generationEpoch,
			abortController: typeof AbortController === "function" ? new AbortController() : null,
			detachListeners: null,
		};
		sessions.set(sessionId, record);
		lastSessionId = sessionId;
		pruneOldSessions();
		return record;
	}

	function startSession(id, prompt = "") {
		const record = createSessionRecord(id, prompt);
		return snapshotSession(record);
	}

	function getStatus(id) {
		const targetId = id !== undefined && id !== null && String(id).trim() !== ""
			? String(id).trim()
			: lastSessionId;
		if (!targetId) return null;
		const record = sessions.get(targetId);
		return snapshotSession(record);
	}

	function getLastGeneration(id) {
		if (id !== undefined && id !== null && String(id).trim() !== "") {
			const record = sessions.get(String(id).trim());
			return record ? record.text : "";
		}
		if (lastSessionId) {
			const record = sessions.get(lastSessionId);
			if (record && (record.text || record.status === "completed")) {
				return record.text;
			}
		}
		return lastCompletedText;
	}

	function getLastSessionId() {
		return lastSessionId;
	}

	// xiaobaix consumers await this window message after receiving the session id.
	function emitStreamingCompleted(record) {
		if (!record || !record.streaming || record.epoch !== generationEpoch || record.streamingCompletedSent || record.status === "running") return;
		record.streamingCompletedSent = true;
		const payload = {
			sessionId: record.id,
			finalText: record.status === "completed" ? record.text : "",
			status: record.status,
		};
		if (record.error) payload.error = record.error;
		const message = { type: "xiaobaix_streaming_completed", payload: payload };
		let timer;
		const deliver = function () {
			completionTimers.delete(timer);
			if (record.epoch !== generationEpoch) return;
			const targets = [win];
			try {
				if (win.parent && win.parent !== win) targets.push(win.parent);
			} catch (_) {}
			try {
				if (win.top && !targets.includes(win.top)) targets.push(win.top);
			} catch (_) {}
			for (let i = 0; i < targets.length; i++) {
				const target = targets[i];
				try {
					if (typeof target.dispatchEvent === "function") {
						const EventCtor = target.MessageEvent || win.MessageEvent || (typeof MessageEvent === "function" ? MessageEvent : null);
						target.dispatchEvent(EventCtor ? new EventCtor("message", { data: message }) : { type: "message", data: message });
					}
				} catch (_) {}
			}
		};
		const schedule = typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
		try { timer = schedule(deliver, 0); completionTimers.add(timer); } catch (_) { deliver(); }
	}

	function stopUnderlyingGeneration(record) {
		if (!record) return;
		if (record.detachListeners) {
			try { record.detachListeners(); } catch (_) {}
			record.detachListeners = null;
		}
		if (record.abortController && !record.abortController.signal.aborted) {
			try { record.abortController.abort(); } catch (_) {}
		}
		const stopById = (win.TavernHelper && typeof win.TavernHelper.stopGenerationById === "function"
			? win.TavernHelper.stopGenerationById
			: (typeof win.stopGenerationById === "function" ? win.stopGenerationById : null));
		if (stopById && record.generationId) {
			try {
				Promise.resolve(stopById(record.generationId)).catch(() => {});
			} catch (_) {}
		}
	}

	function cancel(id) {
		const targetId = id !== undefined && id !== null && String(id).trim() !== ""
			? String(id).trim()
			: lastSessionId;
		if (!targetId) return false;
		const record = sessions.get(targetId);
		if (!record) return false;
		let wasRunning = false;
		if (record.status === "running") {
			wasRunning = true;
			const now = Date.now();
			record.status = "cancelled";
			record.updatedAt = now;
			record.completedAt = now;
		}
		stopUnderlyingGeneration(record);
		if (wasRunning) emitStreamingCompleted(record);
		return true;
	}

	function cleanup() {
		generationEpoch += 1;
		const clear = typeof win.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
		for (const timer of completionTimers) clear(timer);
		completionTimers.clear();
		for (const record of sessions.values()) {
			if (record.status === "running") {
				const now = Date.now();
				record.status = "cancelled";
				record.updatedAt = now;
				record.completedAt = now;
			}
			stopUnderlyingGeneration(record);
		}
		sessions.clear();
		lastSessionId = null;
		lastCompletedText = "";
	}

	function attachStreamListeners(record, onChunk) {
		const eventOn = typeof win.eventOn === "function" ? win.eventOn.bind(win) : null;
		const eventRemove = typeof win.eventRemoveListener === "function" ? win.eventRemoveListener.bind(win) : null;
		if (!eventOn) return null;

		const events = win.iframe_events || {};
		const fullEvent = events.STREAM_TOKEN_RECEIVED_FULLY || "js_stream_token_received_fully";
		const incEvent = events.STREAM_TOKEN_RECEIVED_INCREMENTALLY || "js_stream_token_received_incrementally";

		let sawFullEvent = false;

		const onFull = (fullText, genId) => {
			if (genId && genId !== record.generationId) return;
			if (record.status !== "running") return;
			sawFullEvent = true;
			const nextText = String(fullText ?? "");
			record.text = nextText;
			record.updatedAt = Date.now();
			if (typeof onChunk === "function") {
				try { onChunk(nextText, record.id); } catch (_) {}
			}
		};

		const onInc = (chunkText, genId) => {
			if (genId && genId !== record.generationId) return;
			if (record.status !== "running") return;
			const chunk = String(chunkText ?? "");
			if (!chunk) return;
			record.chunks.push(chunk);
			if (!sawFullEvent) {
				record.text += chunk;
			}
			record.updatedAt = Date.now();
			if (typeof onChunk === "function") {
				try { onChunk(chunk, record.id); } catch (_) {}
			}
		};

		const removers = [];
		try {
			const r1 = eventOn(fullEvent, onFull);
			if (typeof r1 === "function") removers.push(r1);
			else if (eventRemove) removers.push(() => eventRemove(fullEvent, onFull));
		} catch (_) {}
		try {
			const r2 = eventOn(incEvent, onInc);
			if (typeof r2 === "function") removers.push(r2);
			else if (eventRemove) removers.push(() => eventRemove(incEvent, onInc));
		} catch (_) {}

		return function detach() {
			for (const remove of removers) {
				try { remove(); } catch (_) {}
			}
		};
	}

	function extractModelParams(namedArgs) {
		const params = {};
		const stop = parseStopSequences(namedArgs.stop);
		if (stop) params.stop = stop;
		const temperature = parseOptionalNumber(namedArgs.temperature);
		if (temperature !== undefined) params.temperature = temperature;
		const maxTokens = parseOptionalNumber(namedArgs.max_tokens ?? namedArgs.maxTokens);
		if (maxTokens !== undefined && maxTokens > 0) params.max_tokens = Math.floor(maxTokens);
		const topP = parseOptionalNumber(namedArgs.top_p ?? namedArgs.topP);
		if (topP !== undefined) params.top_p = topP;
		const topK = parseOptionalNumber(namedArgs.top_k ?? namedArgs.topK);
		if (topK !== undefined) params.top_k = Math.floor(topK);
		const presencePenalty = parseOptionalNumber(namedArgs.presence_penalty ?? namedArgs.presencePenalty);
		if (presencePenalty !== undefined) params.presence_penalty = presencePenalty;
		const frequencyPenalty = parseOptionalNumber(namedArgs.frequency_penalty ?? namedArgs.frequencyPenalty);
		if (frequencyPenalty !== undefined) params.frequency_penalty = frequencyPenalty;
		const reasoningEffort = namedArgs.reasoning_effort ?? namedArgs.reasoningEffort;
		if (reasoningEffort !== undefined && String(reasoningEffort).trim() !== "") {
			params.reasoning_effort = String(reasoningEffort).trim();
		}
		if (namedArgs.model !== undefined && String(namedArgs.model).trim() !== "") {
			params.model = String(namedArgs.model).trim();
		}
		return params;
	}

	function assertNoConnectionOverride(namedArgs) {
		// Model and endpoint selection belong to DSH; fail instead of silently redirecting a card's request.
		const overrides = [];
		const provider = namedArgs.api === undefined || namedArgs.api === null
			? ""
			: String(namedArgs.api).trim().toLowerCase();
		if (provider && provider !== "st") overrides.push("api=" + provider);
		if (namedArgs.apiurl !== undefined && String(namedArgs.apiurl).trim() !== "") overrides.push("apiurl");
		if (namedArgs.apipassword !== undefined && String(namedArgs.apipassword).trim() !== "") overrides.push("apipassword");
		if (parseBoolFlag(namedArgs.net, false)) overrides.push("net");
		if (overrides.length === 0) return;
		throw new Error(
			"DSH Tavern 的生成使用当前会话的模型和 API，不支持连接覆盖参数: "
			+ overrides.join(", ")
			+ "。请将 API 渠道设为“酒馆主 API（st）”后重试。"
		);
	}

	async function runSessionExecution({ record, nonstream, lock, ctx, invoke, opts }) {
		record.streaming = !nonstream;
		if (lock && ctx && typeof ctx.deactivateSendButtons === "function") {
			try { ctx.deactivateSendButtons(); } catch (_) {}
		}

		const releaseLock = () => {
			if (lock && ctx && typeof ctx.activateSendButtons === "function") {
				try { ctx.activateSendButtons(); } catch (_) {}
			}
		};

		if (!nonstream) {
			record.detachListeners = attachStreamListeners(record, opts && opts.onChunk);
		}

		const executePromise = (async () => {
			try {
				const rawResult = await invoke();
				const finalText = rawResult === undefined || rawResult === null ? "" : String(rawResult);
				if (record.status === "running") {
					const now = Date.now();
					record.text = finalText;
					record.status = "completed";
					record.updatedAt = now;
					record.completedAt = now;
					lastCompletedText = finalText;
					if (opts && typeof opts.onComplete === "function") {
						try { opts.onComplete(finalText, record.id); } catch (_) {}
					}
				}
				return record.text;
			} catch (err) {
				if (record.status === "running") {
					const now = Date.now();
					if (err && err.name === "AbortError") {
						record.status = "cancelled";
					} else {
						record.status = "error";
						record.error = String(err && err.message ? err.message : err);
					}
					record.updatedAt = now;
					record.completedAt = now;
					if (opts && typeof opts.onError === "function") {
						try { opts.onError(err, record.id); } catch (_) {}
					}
				}
				throw err;
			} finally {
				if (record.detachListeners) {
					try { record.detachListeners(); } catch (_) {}
					record.detachListeners = null;
				}
				releaseLock();
				if (!nonstream) emitStreamingCompleted(record);
			}
		})();

		if (nonstream) {
			return await executePromise;
		}

		// Streaming mode: return sessionId immediately; prevent unhandled rejections in background.
		executePromise.catch(() => {});
		return record.id;
	}

	async function xbgenrawCommand(args = {}, prompt = "", opts = {}) {
		let namedArgs = args;
		let promptText = prompt;
		if (typeof args === "string" && (prompt === undefined || prompt === "")) {
			namedArgs = {};
			promptText = args;
		} else if (!namedArgs || typeof namedArgs !== "object") {
			namedArgs = {};
		}
		promptText = promptText === undefined || promptText === null ? "" : String(promptText);
		assertNoConnectionOverride(namedArgs);

		const ctx = getStContext(win);
		const generateRaw = resolveGenerateRawFn(win, ctx);
		if (!generateRaw) {
			throw new Error("generateRaw 尚未就绪");
		}

		const asRole = normalizeRole(namedArgs.as, "user");
		const nonstream = parseBoolFlag(
			opts && opts.nonstream !== undefined ? opts.nonstream : namedArgs.nonstream,
			false
		);
		const lock = parseBoolFlag(namedArgs.lock, false);
		const modelParams = extractModelParams(namedArgs);

		const ordered = [];

		// 1. Top messages: top64 -> top -> topsys / topuser / topassistant
		if (namedArgs.top64 !== undefined && namedArgs.top64 !== "") {
			ordered.push(...parseBase64PromptMessages(namedArgs.top64, "system"));
		}
		if (namedArgs.top !== undefined && namedArgs.top !== "") {
			ordered.push(...parsePromptMessages(namedArgs.top, "system"));
		}
		if (namedArgs.topsys !== undefined && String(namedArgs.topsys) !== "") {
			ordered.push({ role: "system", content: String(namedArgs.topsys) });
		}
		if (namedArgs.topuser !== undefined && String(namedArgs.topuser) !== "") {
			ordered.push({ role: "user", content: String(namedArgs.topuser) });
		}
		if (namedArgs.topassistant !== undefined && String(namedArgs.topassistant) !== "") {
			ordered.push({ role: "assistant", content: String(namedArgs.topassistant) });
		}

		// 2. Addon sections: preset / worldInfo / chatHistory
		const addons = parseAddonList(namedArgs.addon);
		const worldInfoCache = { loaded: false, value: "" };
		for (const addon of addons) {
			if (addon === "preset") {
				ordered.push(...resolvePresetMessages(ctx, options));
			} else if (addon === "worldInfo") {
				const wiText = await resolveWorldInfoText(win, ctx, options);
				worldInfoCache.loaded = true;
				worldInfoCache.value = wiText;
				if (wiText) {
					ordered.push({ role: "system", content: wiText });
				}
			} else if (addon === "chatHistory") {
				const chat = extractChatMessages(win, ctx);
				for (const msg of chat) {
					const content = getMessageText(msg);
					if (content.trim()) {
						ordered.push({ role: getMessageRole(msg), content });
					}
				}
			}
		}

		// 3. Main prompt
		if (promptText !== "") {
			ordered.push({ role: asRole, content: promptText });
		}

		// 4. Bottom messages: bottom64 -> bottom -> bottomsys / bottomuser / bottomassistant
		if (namedArgs.bottom64 !== undefined && namedArgs.bottom64 !== "") {
			ordered.push(...parseBase64PromptMessages(namedArgs.bottom64, "user"));
		}
		if (namedArgs.bottom !== undefined && namedArgs.bottom !== "") {
			ordered.push(...parsePromptMessages(namedArgs.bottom, "user"));
		}
		if (namedArgs.bottomsys !== undefined && String(namedArgs.bottomsys) !== "") {
			ordered.push({ role: "system", content: String(namedArgs.bottomsys) });
		}
		if (namedArgs.bottomuser !== undefined && String(namedArgs.bottomuser) !== "") {
			ordered.push({ role: "user", content: String(namedArgs.bottomuser) });
		}
		if (namedArgs.bottomassistant !== undefined && String(namedArgs.bottomassistant) !== "") {
			ordered.push({ role: "assistant", content: String(namedArgs.bottomassistant) });
		}

		if (!ordered.length) {
			ordered.push({ role: asRole, content: "" });
		}

		// 5. Expand {$historyN} and {$worldInfo} placeholders in all messages
		const expandedPrompts = [];
		for (const msg of ordered) {
			const expandedContent = await expandInlinePlaceholders(msg.content, {
				win,
				ctx,
				options,
				worldInfoCache,
			});
			expandedPrompts.push({ role: msg.role, content: expandedContent });
		}

		const record = createSessionRecord(namedArgs.id, promptText);
		const config = {
			ordered_prompts: expandedPrompts,
			should_stream: !nonstream,
			generation_id: record.generationId,
		};
		if (Object.keys(modelParams).length > 0) config.custom_api = modelParams;

		return await runSessionExecution({
			record,
			nonstream,
			lock,
			ctx,
			opts,
			invoke: () => generateRaw(config),
		});
	}

	async function xbgenCommand(args = {}, prompt = "", opts = {}) {
		let namedArgs = args;
		let promptText = prompt;
		if (typeof args === "string" && (prompt === undefined || prompt === "")) {
			namedArgs = {};
			promptText = args;
		} else if (!namedArgs || typeof namedArgs !== "object") {
			namedArgs = {};
		}
		promptText = promptText === undefined || promptText === null ? "" : String(promptText);
		assertNoConnectionOverride(namedArgs);

		const ctx = getStContext(win);
		const generateFn = resolveGenerateFn(win);
		const generateRawFn = resolveGenerateRawFn(win, ctx);
		if (!generateFn && !generateRawFn) {
			throw new Error("generate / generateRaw 尚未就绪");
		}

		const asRole = normalizeRole(namedArgs.as, "user");
		const position = String(namedArgs.position || "bottom").trim().toLowerCase();
		const nonstream = parseBoolFlag(
			opts && opts.nonstream !== undefined ? opts.nonstream : namedArgs.nonstream,
			false
		);
		const lock = parseBoolFlag(namedArgs.lock, false);
		const modelParams = extractModelParams(namedArgs);

		const worldInfoCache = { loaded: false, value: "" };
		const expandedPrompt = await expandInlinePlaceholders(promptText, {
			win,
			ctx,
			options,
			worldInfoCache,
		});

		const record = createSessionRecord(namedArgs.id, expandedPrompt);

		return await runSessionExecution({
			record,
			nonstream,
			lock,
			ctx,
			opts,
			invoke: () => {
				if (generateFn && (position !== "history" || !generateRawFn)) {
					const genConfig = {
						user_input: asRole === "user" ? expandedPrompt : "",
						should_stream: !nonstream,
						generation_id: record.generationId,
					};
					if (Object.keys(modelParams).length > 0) genConfig.custom_api = modelParams;
					if (asRole !== "user" && expandedPrompt) {
						genConfig.injects = [{
							role: asRole,
							content: expandedPrompt,
							position: "in_chat",
							depth: 0,
						}];
					}
					return generateFn(genConfig);
				}

				const ordered = [];
				ordered.push(...resolvePresetMessages(ctx, options));
				const chat = extractChatMessages(win, ctx);
				const historyMsgs = [];
				for (const msg of chat) {
					const content = getMessageText(msg);
					if (content.trim()) {
						historyMsgs.push({ role: getMessageRole(msg), content });
					}
				}
				if (position === "history" && historyMsgs.length > 0) {
					const last = historyMsgs.pop();
					ordered.push(...historyMsgs);
					if (expandedPrompt) ordered.push({ role: asRole, content: expandedPrompt });
					ordered.push(last);
				} else {
					ordered.push(...historyMsgs);
					if (expandedPrompt || !ordered.length) {
						ordered.push({ role: asRole, content: expandedPrompt });
					}
				}
				const rawConfig = {
					ordered_prompts: ordered,
					should_stream: !nonstream,
					generation_id: record.generationId,
				};
				if (Object.keys(modelParams).length > 0) rawConfig.custom_api = modelParams;
				return generateRawFn(rawConfig);
			},
		});
	}

	const api = {
		__dshLwbMock: true,
		getStatus,
		getLastGeneration,
		getLastSessionId,
		startSession,
		cancel,
		cleanup,
		xbgenCommand,
		xbgenrawCommand,
	};

	win.xiaobaixStreamingGeneration = api;

	// Register /xbgen and /xbgenraw on SlashCommandParser if available and not occupied by external plugin.
	if (options.registerSlashCommands !== false && win.SlashCommandParser && typeof win.SlashCommandParser.addCommandObject === "function") {
		const registry = win.SlashCommandParser.commands || win.__dshTavernSlashCommands || {};
		const registerIfFree = (name, callback, helpString) => {
			const existing = registry[name];
			if (existing && existing.__dshLwbMock !== true) return;
			const cmd = {
				name,
				callback,
				helpString,
				returns: "string",
				__dshLwbMock: true,
			};
			win.SlashCommandParser.addCommandObject(cmd);
			if (registry[name] && typeof registry[name] === "object") {
				registry[name].__dshLwbMock = true;
			}
			registeredSlashNames.push(name);
		};
		registerIfFree("xbgen", (named, unnamed) => xbgenCommand(named, unnamed), "LittleWhiteBox context-aware extra generation");
		registerIfFree("xbgenraw", (named, unnamed) => xbgenrawCommand(named, unnamed), "LittleWhiteBox raw multi-message streaming generation");
	}

	function uninstall() {
		cleanup();
		if (win.xiaobaixStreamingGeneration === api) {
			delete win.xiaobaixStreamingGeneration;
		}
		if (win.SlashCommandParser && typeof win.SlashCommandParser.removeCommand === "function") {
			for (const name of registeredSlashNames) {
				const registry = win.SlashCommandParser.commands || win.__dshTavernSlashCommands || {};
				if (!registry[name] || registry[name].__dshLwbMock === true) {
					win.SlashCommandParser.removeCommand(name);
				}
			}
		}
		registeredSlashNames.length = 0;
	}

	return {
		installed: true,
		yielded: false,
		api,
		uninstall,
	};
}
