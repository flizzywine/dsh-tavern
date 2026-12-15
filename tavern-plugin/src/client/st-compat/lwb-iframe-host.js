// Clean-Room LittleWhiteBox host-side window.postMessage bridge for DSH Tavern st-compat.
// Implements:
// - Slash command bridge (runCommand -> commandResult / commandError)
// - Avatar bridge (getAvatars -> avatars)
// - Auto-height bridge ({ height, force } & { type: "probe" })
// - Context bridge (iframe-ready / request-context -> st-context)
// - Event forwarding bridge (9 ST_TAVERN_EVENTS -> st-event with pre-ready queue & lazy rebind)
// - CallGenerate bridge (generateRequest / assemblePrompt -> streaming & non-streaming replies)
// - Worldbook bridge (worldbookRequest -> 27 actions via lwb-iframe-worldbook.js)
// - Template variable broadcast (VARIABLE_UPDATE)

import {
	XIAOBAIX_HOST_SOURCE,
	getStContext,
	isExternalLwbPluginPresent,
	resolveHelperFn,
	safeClone,
} from "./lwb-shared.js";
import { createWorldbookDispatcher } from "./lwb-iframe-worldbook.js";

const DEFAULT_MAX_PENDING_EVENTS = 50;

const FORWARDED_EVENT_SPECS = Object.freeze([
	{ canonical: "message_sent", stKey: "MESSAGE_SENT", aliases: ["MESSAGE_SENT", "message_sent"] },
	{ canonical: "message_received", stKey: "MESSAGE_RECEIVED", aliases: ["MESSAGE_RECEIVED", "message_received"] },
	{ canonical: "message_edited", stKey: "MESSAGE_EDITED", aliases: ["MESSAGE_EDITED", "message_edited"] },
	{ canonical: "message_deleted", stKey: "MESSAGE_DELETED", aliases: ["MESSAGE_DELETED", "message_deleted"] },
	{ canonical: "message_swiped", stKey: "MESSAGE_SWIPED", aliases: ["MESSAGE_SWIPED", "message_swiped"] },
	{ canonical: "chat_id_changed", stKey: "CHAT_CHANGED", aliases: ["CHAT_CHANGED", "chat_id_changed"] },
	{ canonical: "chat_created", stKey: "CHAT_CREATED", aliases: ["CHAT_CREATED", "chat_created"] },
	{ canonical: "chat_deleted", stKey: "CHAT_DELETED", aliases: ["CHAT_DELETED", "chat_deleted"] },
	{ canonical: "group_chat_deleted", stKey: "GROUP_CHAT_DELETED", aliases: ["GROUP_CHAT_DELETED", "group_chat_deleted"] },
]);

const hostBridgeInstances = new WeakMap();

export function installLwbIframeHostBridge(win, options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	if (!win || typeof win !== "object") {
		return {
			installed: false,
			yielded: false,
			ensureEventSubscriptions() { return false; },
			resetSessionState() {},
			uninstall() {},
			dispose() {},
		};
	}

	if (opts.force !== true && isExternalLwbPluginPresent(win)) {
		return {
			installed: false,
			yielded: true,
			ensureEventSubscriptions() { return false; },
			resetSessionState() {},
			uninstall() {},
			dispose() {},
		};
	}

	const existing = hostBridgeInstances.get(win);
	if (existing && opts.reinstall !== true) {
		return existing;
	}
	if (existing && typeof existing.uninstall === "function") {
		try { existing.uninstall(); } catch (_) {}
	}

	const maxPendingEvents = Number.isFinite(Number(opts.maxPendingEvents))
		? Math.max(1, Number(opts.maxPendingEvents))
		: DEFAULT_MAX_PENDING_EVENTS;

	let disposed = false;
	// Track registered iframe windows: Map<WindowLike, { win, iframe, ready, meta, pendingEvents }>
	const iframeRegistry = new Map();
	// Events emitted before any iframe became ready
	const globalPreReadyQueue = [];
	// Fallback timed effects store when chat_metadata is unavailable
	const fallbackTimedEffects = {};
	const eventUnsubscribers = [];
	let subscribedTargetKind = null;
	let subscribedTargetRef = null;
	let subscribedTargetOwner = null;

	const dispatchWorldbookAction = createWorldbookDispatcher(win, fallbackTimedEffects);

	function isRecordDead(frameWin, record) {
		if (!frameWin) return true;
		try {
			if (frameWin.closed === true) return true;
		} catch (_) {
			return true;
		}
		if (record && record.iframe) {
			try {
				if (record.iframe.isConnected === false) return true;
			} catch (_) {
				return true;
			}
		}
		return false;
	}

	function pruneDeadIframes() {
		if (iframeRegistry.size === 0) return 0;
		let removed = 0;
		for (const [frameWin, record] of iframeRegistry.entries()) {
			if (isRecordDead(frameWin, record)) {
				iframeRegistry.delete(frameWin);
				removed++;
			}
		}
		return removed;
	}

	function postToWindow(targetWin, payload) {
		if (!targetWin || typeof targetWin.postMessage !== "function") return false;
		if (targetWin.closed === true) return false;
		try {
			targetWin.postMessage(Object.assign({ source: XIAOBAIX_HOST_SOURCE }, payload), "*");
			return true;
		} catch (_) {
			return false;
		}
	}

	function findIframeElementForSource(sourceWin) {
		if (!sourceWin) return null;
		const existingRec = iframeRegistry.get(sourceWin);
		if (existingRec && existingRec.iframe) return existingRec.iframe;
		try {
			const doc = win.document;
			if (doc && typeof doc.querySelectorAll === "function") {
				const frames = doc.querySelectorAll("iframe");
				for (let i = 0; i < frames.length; i++) {
					if (frames[i] && frames[i].contentWindow === sourceWin) {
						return frames[i];
					}
				}
			}
		} catch (_) {}
		return null;
	}

	function ensureIframeRecord(sourceWin, meta = {}) {
		if (!sourceWin || typeof sourceWin.postMessage !== "function") return null;
		pruneDeadIframes();
		let record = iframeRegistry.get(sourceWin);
		if (!record) {
			record = {
				win: sourceWin,
				iframe: meta.iframe || findIframeElementForSource(sourceWin),
				ready: Boolean(meta.ready),
				meta: Object.assign({}, meta),
				pendingEvents: [],
				flushedGlobalEvents: false,
			};
			if (isRecordDead(sourceWin, record)) return null;
			iframeRegistry.set(sourceWin, record);
		} else {
			if (meta.iframe && !record.iframe) record.iframe = meta.iframe;
			if (meta.ready) record.ready = true;
			Object.assign(record.meta, meta);
		}
		return record;
	}

	function registerIframe(frameWinOrEl, meta = {}) {
		if (!frameWinOrEl) return null;
		const isElement = Boolean(frameWinOrEl.contentWindow && typeof frameWinOrEl.contentWindow.postMessage === "function");
		const frameWin = isElement ? frameWinOrEl.contentWindow : frameWinOrEl;
		const iframeEl = isElement ? frameWinOrEl : (meta.iframe || findIframeElementForSource(frameWin));
		return ensureIframeRecord(frameWin, Object.assign({}, meta, { iframe: iframeEl }));
	}

	function unregisterIframe(frameWinOrEl) {
		if (!frameWinOrEl) return false;
		let removed = false;
		const frameWin = frameWinOrEl.contentWindow || frameWinOrEl;
		if (frameWin && iframeRegistry.delete(frameWin)) {
			removed = true;
		}
		for (const [keyWin, record] of iframeRegistry.entries()) {
			if (record && record.iframe === frameWinOrEl) {
				iframeRegistry.delete(keyWin);
				removed = true;
			}
		}
		return removed;
	}

	function resetSessionState() {
		pruneDeadIframes();
		globalPreReadyQueue.length = 0;
		for (const key of Object.keys(fallbackTimedEffects)) {
			delete fallbackTimedEffects[key];
		}
	}

	function resolveAvatars() {
		if (typeof opts.getAvatars === "function") {
			const custom = opts.getAvatars() || {};
			return {
				user: String(custom.user || ""),
				char: String(custom.char || ""),
			};
		}
		const ctx = getStContext(win);
		const charId = ctx.characterId !== undefined ? ctx.characterId : ctx.this_chid;
		const activeChar = Array.isArray(ctx.characters) && charId !== undefined && charId !== null
			? ctx.characters[charId]
			: null;
		const userAvatar = ctx.userAvatar
			|| ctx.user_avatar
			|| (ctx.powerUserSettings && ctx.powerUserSettings.persona_avatar)
			|| win.user_avatar
			|| "";
		const charAvatar = ctx.characterAvatar
			|| ctx.charAvatar
			|| (activeChar && activeChar.avatar)
			|| win.char_avatar
			|| "";
		return {
			user: String(userAvatar || ""),
			char: String(charAvatar || ""),
		};
	}

	function resolveMsgIndex(iframeEl, data, chat) {
		if (data && Number.isFinite(Number(data.msgIndex))) {
			return Number(data.msgIndex);
		}
		if (iframeEl && iframeEl.dataset) {
			if (iframeEl.dataset.msgIndex !== undefined && Number.isFinite(Number(iframeEl.dataset.msgIndex))) {
				return Number(iframeEl.dataset.msgIndex);
			}
			if (iframeEl.dataset.mesid !== undefined && Number.isFinite(Number(iframeEl.dataset.mesid))) {
				return Number(iframeEl.dataset.mesid);
			}
		}
		try {
			if (iframeEl && typeof iframeEl.closest === "function") {
				const mesEl = iframeEl.closest(".mes");
				if (mesEl && typeof mesEl.getAttribute === "function") {
					const attr = mesEl.getAttribute("mesid");
					if (attr !== null && attr !== "" && Number.isFinite(Number(attr))) {
						return Number(attr);
					}
				}
			}
		} catch (_) {}
		return Array.isArray(chat) && chat.length > 0 ? chat.length - 1 : -1;
	}

	function getContextSnapshot(overrides = {}) {
		const ctx = getStContext(win);
		const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
		const avatars = resolveAvatars();
		const charId = ctx.characterId !== undefined
			? ctx.characterId
			: (ctx.this_chid !== undefined ? ctx.this_chid : null);
		const activeChar = Array.isArray(ctx.characters) && charId !== undefined && charId !== null
			? ctx.characters[charId]
			: null;
		const msgIndex = overrides.msgIndex !== undefined
			? Number(overrides.msgIndex)
			: resolveMsgIndex(overrides.iframe || null, overrides.data || null, chat);
		const msg = msgIndex >= 0 && msgIndex < chat.length ? chat[msgIndex] : null;
		const swipeId = msg && Number.isFinite(Number(msg.swipe_id)) ? Number(msg.swipe_id) : 0;
		const totalSwipes = msg && Array.isArray(msg.swipes)
			? msg.swipes.length
			: (msg ? 1 : 0);
		const groupId = ctx.groupId !== undefined && ctx.groupId !== null && ctx.groupId !== ""
			? ctx.groupId
			: null;

		return {
			chatId: ctx.chatId !== undefined && ctx.chatId !== null ? String(ctx.chatId) : (ctx.chat_id ? String(ctx.chat_id) : null),
			characterId: charId,
			characterName: String(ctx.name2 || (activeChar && activeChar.name) || ""),
			userName: String(ctx.name1 || ""),
			userPersona: String(
				ctx.userPersona
				|| ctx.personaDescription
				|| (ctx.powerUserSettings && ctx.powerUserSettings.persona_description)
				|| ""
			),
			userAvatar: avatars.user,
			msgIndex,
			swipeId,
			totalSwipes,
			totalMessages: chat.length,
			isGroupChat: Boolean(groupId),
			groupId,
		};
	}

	function flushPendingEventsForRecord(record) {
		if (!record || !record.ready) return;
		if (!record.flushedGlobalEvents && globalPreReadyQueue.length > 0) {
			record.flushedGlobalEvents = true;
			for (let i = 0; i < globalPreReadyQueue.length; i++) {
				const item = globalPreReadyQueue[i];
				postToWindow(record.win, {
					type: "st-event",
					event: item.event,
					payload: safeClone(item.payload),
				});
			}
		}
		if (record.pendingEvents.length > 0) {
			const queue = record.pendingEvents.splice(0, record.pendingEvents.length);
			for (let i = 0; i < queue.length; i++) {
				const item = queue[i];
				postToWindow(record.win, {
					type: "st-event",
					event: item.event,
					payload: safeClone(item.payload),
				});
			}
		}
	}

	function forwardStEvent(canonicalEvent, payload) {
		if (disposed) return;
		let anyReady = false;
		const deadWins = [];

		for (const [frameWin, record] of iframeRegistry.entries()) {
			if (isRecordDead(frameWin, record)) {
				deadWins.push(frameWin);
				continue;
			}
			if (record.ready) {
				anyReady = true;
				const ok = postToWindow(frameWin, {
					type: "st-event",
					event: canonicalEvent,
					payload: safeClone(payload),
				});
				if (!ok) deadWins.push(frameWin);
			} else {
				record.pendingEvents.push({ event: canonicalEvent, payload: safeClone(payload) });
				if (record.pendingEvents.length > maxPendingEvents) {
					record.pendingEvents.shift();
				}
			}
		}

		for (let i = 0; i < deadWins.length; i++) {
			iframeRegistry.delete(deadWins[i]);
		}

		if (!anyReady && iframeRegistry.size === 0) {
			globalPreReadyQueue.push({ event: canonicalEvent, payload: safeClone(payload) });
			if (globalPreReadyQueue.length > maxPendingEvents) {
				globalPreReadyQueue.shift();
			}
		}
	}

	function unbindForwardedEvents() {
		for (let i = 0; i < eventUnsubscribers.length; i++) {
			try { eventUnsubscribers[i](); } catch (_) {}
		}
		eventUnsubscribers.length = 0;
		subscribedTargetKind = null;
		subscribedTargetRef = null;
		subscribedTargetOwner = null;
	}

	function ensureEventSubscriptions() {
		if (disposed || opts.forwardEvents === false) return false;
		const ctx = getStContext(win);
		const stEvents = (win.__dshStCompat && win.__dshStCompat.events) || ctx.event_types || {};
		const eventSource = ctx.eventSource && typeof ctx.eventSource.on === "function" ? ctx.eventSource : null;
		const rawEventOn = typeof win.eventOn === "function"
			? win.eventOn
			: (win.TavernHelper && typeof win.TavernHelper.eventOn === "function"
				? win.TavernHelper.eventOn
				: null);
		const rawEventOnOwner = typeof win.eventOn === "function"
			? win
			: (rawEventOn ? win.TavernHelper : null);
		const eventRemove = typeof win.eventRemoveListener === "function"
			? win.eventRemoveListener.bind(win)
			: (win.TavernHelper && typeof win.TavernHelper.eventRemoveListener === "function"
				? win.TavernHelper.eventRemoveListener.bind(win.TavernHelper)
				: null);

		const nextKind = eventSource ? "eventSource" : (rawEventOn ? "eventOn" : null);
		const nextRef = eventSource || rawEventOn || null;
		const nextOwner = eventSource ? null : rawEventOnOwner;

		if (
			subscribedTargetKind === nextKind &&
			subscribedTargetRef === nextRef &&
			subscribedTargetOwner === nextOwner &&
			(nextKind === null || eventUnsubscribers.length > 0)
		) {
			return eventUnsubscribers.length > 0;
		}

		unbindForwardedEvents();
		if (!nextKind) return false;

		const eventOn = rawEventOn && rawEventOnOwner ? rawEventOn.bind(rawEventOnOwner) : null;
		const seenEventNames = new Set();

		for (let i = 0; i < FORWARDED_EVENT_SPECS.length; i++) {
			const spec = FORWARDED_EVENT_SPECS[i];
			const candidateNames = [];
			if (stEvents[spec.stKey]) candidateNames.push(stEvents[spec.stKey]);
			for (let j = 0; j < spec.aliases.length; j++) {
				if (!candidateNames.includes(spec.aliases[j])) {
					candidateNames.push(spec.aliases[j]);
				}
			}

			for (let k = 0; k < candidateNames.length; k++) {
				const evName = candidateNames[k];
				if (!evName || seenEventNames.has(evName)) continue;
				seenEventNames.add(evName);

				const handler = (...args) => {
					const payload = args.length <= 1 ? args[0] : args;
					forwardStEvent(spec.canonical, payload);
				};

				if (eventSource) {
					eventSource.on(evName, handler);
					eventUnsubscribers.push(() => {
						if (typeof eventSource.removeListener === "function") {
							eventSource.removeListener(evName, handler);
						} else if (typeof eventSource.off === "function") {
							eventSource.off(evName, handler);
						}
					});
				} else if (eventOn) {
					const maybeUnsub = eventOn(evName, handler);
					eventUnsubscribers.push(() => {
						if (typeof maybeUnsub === "function") {
							maybeUnsub();
						} else if (eventRemove) {
							eventRemove(evName, handler);
						}
					});
				}
			}
		}

		subscribedTargetKind = nextKind;
		subscribedTargetRef = nextRef;
		subscribedTargetOwner = nextOwner;
		return eventUnsubscribers.length > 0;
	}

	// ------------------------------------------------------------------------
	// Slash command handler
	// ------------------------------------------------------------------------
	async function handleRunCommand(event, data) {
		const id = data.id;
		const command = String(data.command ?? "");
		try {
			let runner = null;
			if (typeof opts.runCommand === "function") {
				runner = opts.runCommand;
			} else if (typeof win.STscript === "function") {
				runner = (cmd) => win.STscript(cmd);
			} else if (typeof win.stscript === "function") {
				runner = (cmd) => win.stscript(cmd);
			} else if (typeof win.triggerSlash === "function") {
				runner = (cmd) => win.triggerSlash(cmd);
			} else if (win.TavernHelper && typeof win.TavernHelper.triggerSlash === "function") {
				runner = (cmd) => win.TavernHelper.triggerSlash(cmd);
			}
			if (!runner) {
				throw new Error("Slash command runner (STscript / triggerSlash) is not available");
			}
			const result = await runner(command);
			postToWindow(event.source, {
				type: "commandResult",
				id,
				result,
			});
		} catch (err) {
			postToWindow(event.source, {
				type: "commandError",
				id,
				error: err && err.message ? err.message : String(err),
			});
		}
	}

	// ------------------------------------------------------------------------
	// Prompt assembly & CallGenerate bridge
	// ------------------------------------------------------------------------
	async function assemblePrompt(rawOpts = {}) {
		const pOpts = rawOpts && typeof rawOpts === "object" ? rawOpts : {};
		const ctx = getStContext(win);
		const messages = [];

		if (pOpts.systemPrompt) {
			messages.push({ role: "system", content: String(pOpts.systemPrompt) });
		} else if (pOpts.includeSystem !== false && ctx.mainPrompt) {
			messages.push({ role: "system", content: String(ctx.mainPrompt) });
		}

		const charId = ctx.characterId !== undefined ? ctx.characterId : ctx.this_chid;
		const activeChar = Array.isArray(ctx.characters) && charId !== undefined && charId !== null
			? ctx.characters[charId]
			: null;
		if (pOpts.includeCharacter !== false && activeChar) {
			const parts = [];
			if (activeChar.name) parts.push("Name: " + activeChar.name);
			if (activeChar.description) parts.push(String(activeChar.description));
			if (activeChar.personality) parts.push("Personality: " + activeChar.personality);
			if (activeChar.scenario) parts.push("Scenario: " + activeChar.scenario);
			if (parts.length > 0) {
				messages.push({ role: "system", content: parts.join("\n") });
			}
		}

		if (pOpts.includePersona !== false) {
			const persona = ctx.userPersona
				|| ctx.personaDescription
				|| (ctx.powerUserSettings && ctx.powerUserSettings.persona_description);
			if (persona) {
				messages.push({ role: "system", content: String(persona) });
			}
		}

		if (pOpts.includeHistory !== false && Array.isArray(ctx.chat) && ctx.chat.length > 0) {
			const limit = Number.isFinite(Number(pOpts.historyDepth || pOpts.maxHistory))
				? Math.max(0, Number(pOpts.historyDepth || pOpts.maxHistory))
				: ctx.chat.length;
			const slice = limit > 0 ? ctx.chat.slice(-limit) : [];
			for (let i = 0; i < slice.length; i++) {
				const msg = slice[i];
				if (!msg) continue;
				const content = msg.mes !== undefined ? String(msg.mes) : (msg.content !== undefined ? String(msg.content) : "");
				if (!content) continue;
				messages.push({
					role: msg.is_system ? "system" : (msg.is_user ? "user" : "assistant"),
					content,
				});
			}
		}

		if (Array.isArray(pOpts.messages)) {
			for (let i = 0; i < pOpts.messages.length; i++) {
				const m = pOpts.messages[i];
				if (!m) continue;
				if (typeof m === "string") {
					messages.push({ role: "user", content: m });
				} else if (m.content !== undefined) {
					messages.push({ role: String(m.role || "user"), content: String(m.content) });
				}
			}
		}

		if (pOpts.prompt !== undefined && pOpts.prompt !== null && String(pOpts.prompt) !== "") {
			messages.push({
				role: String(pOpts.role || "user"),
				content: String(pOpts.prompt),
			});
		}

		if (pOpts.userInput !== undefined && pOpts.userInput !== null && String(pOpts.userInput) !== "") {
			messages.push({ role: "user", content: String(pOpts.userInput) });
		}

		const prompt = messages.map((m) => m.role + ": " + m.content).join("\n\n");
		return {
			messages,
			prompt,
			text: prompt,
		};
	}

	async function handleAssemblePrompt(event, data) {
		const id = data.id;
		try {
			const result = await assemblePrompt(data.options || {});
			postToWindow(event.source, {
				type: "assemblePromptResult",
				id,
				result,
			});
		} catch (err) {
			postToWindow(event.source, {
				type: "generateError",
				id,
				error: err && err.message ? err.message : String(err),
			});
		}
	}

	async function handleGenerateRequest(event, data) {
		const id = data.id;
		const reqOpts = data.options && typeof data.options === "object" ? data.options : {};
		const shouldStream = Boolean(reqOpts.streaming || reqOpts.stream || reqOpts.should_stream);

		const generateRawFn = resolveHelperFn(win, "generateRaw");
		const generateFn = resolveHelperFn(win, "generate");

		if (!generateRawFn && !generateFn) {
			postToWindow(event.source, {
				type: shouldStream ? "generateStreamError" : "generateError",
				id,
				error: "TavernHelper.generateRaw / generate is not available",
			});
			return;
		}

		const generationId = reqOpts.generation_id || ("xb-gen-" + String(id || Date.now()));
		const useRaw = reqOpts.raw === true
			|| Array.isArray(reqOpts.ordered_prompts)
			|| Array.isArray(reqOpts.messages)
			|| reqOpts.systemPrompt !== undefined
			|| (reqOpts.prompt !== undefined && reqOpts.mode !== "chat");

		let streamAccumulated = "";
		let emittedChunks = 0;
		const streamUnsubs = [];

		const emitChunk = (chunkText, fullText) => {
			if (fullText !== undefined && fullText !== null) {
				const fullStr = String(fullText);
				const delta = fullStr.startsWith(streamAccumulated)
					? fullStr.slice(streamAccumulated.length)
					: fullStr;
				streamAccumulated = fullStr;
				if (delta) {
					emittedChunks++;
					postToWindow(event.source, {
						type: "generateStreamChunk",
						id,
						chunk: delta,
						accumulated: streamAccumulated,
					});
				}
				return;
			}
			const delta = String(chunkText ?? "");
			if (!delta) return;
			streamAccumulated += delta;
			emittedChunks++;
			postToWindow(event.source, {
				type: "generateStreamChunk",
				id,
				chunk: delta,
				accumulated: streamAccumulated,
			});
		};

		if (shouldStream) {
			postToWindow(event.source, {
				type: "generateStreamStart",
				id,
			});

			const eventOn = typeof win.eventOn === "function"
				? win.eventOn.bind(win)
				: (win.TavernHelper && typeof win.TavernHelper.eventOn === "function"
					? win.TavernHelper.eventOn.bind(win.TavernHelper)
					: null);
			const eventRemove = typeof win.eventRemoveListener === "function"
				? win.eventRemoveListener.bind(win)
				: (win.TavernHelper && typeof win.TavernHelper.eventRemoveListener === "function"
					? win.TavernHelper.eventRemoveListener.bind(win.TavernHelper)
					: null);
			const iframeEvents = win.iframe_events || {};
			const incEvent = iframeEvents.STREAM_TOKEN_RECEIVED_INCREMENTALLY || "js_stream_token_received_incrementally";
			const fullEvent = iframeEvents.STREAM_TOKEN_RECEIVED_FULLY || "js_stream_token_received_fully";

			if (eventOn) {
				const incHandler = (token, genId) => {
					if (genId && genId !== generationId) return;
					emitChunk(token, undefined);
				};
				const fullHandler = (full, genId) => {
					if (genId && genId !== generationId) return;
					emitChunk(undefined, full);
				};
				const u1 = eventOn(incEvent, incHandler);
				const u2 = eventOn(fullEvent, fullHandler);
				streamUnsubs.push(() => {
					if (typeof u1 === "function") u1();
					else if (eventRemove) eventRemove(incEvent, incHandler);
				});
				streamUnsubs.push(() => {
					if (typeof u2 === "function") u2();
					else if (eventRemove) eventRemove(fullEvent, fullHandler);
				});
			}
		}

		try {
			let result;
			if ((useRaw && generateRawFn) || !generateFn) {
				let orderedPrompts = Array.isArray(reqOpts.ordered_prompts) ? reqOpts.ordered_prompts.slice() : null;
				if (!orderedPrompts && Array.isArray(reqOpts.messages)) {
					orderedPrompts = reqOpts.messages.map((m) =>
						typeof m === "string"
							? { role: "user", content: m }
							: { role: String(m.role || "user"), content: String(m.content ?? "") }
					);
				}
				const rawConfig = Object.assign({}, reqOpts, {
					should_stream: shouldStream,
					generation_id: generationId,
				});
				if (orderedPrompts) {
					rawConfig.ordered_prompts = orderedPrompts;
				} else if (reqOpts.systemPrompt !== undefined || reqOpts.prompt !== undefined) {
					const built = [];
					if (reqOpts.systemPrompt) built.push({ role: "system", content: String(reqOpts.systemPrompt) });
					if (reqOpts.prompt !== undefined) built.push({ role: String(reqOpts.role || "user"), content: String(reqOpts.prompt) });
					rawConfig.ordered_prompts = built;
				}
				if (reqOpts.user_input === undefined && reqOpts.prompt !== undefined) {
					rawConfig.user_input = String(reqOpts.prompt);
				}
				result = await generateRawFn(rawConfig);
			} else {
				const genConfig = Object.assign({}, reqOpts, {
					user_input: reqOpts.user_input !== undefined
						? String(reqOpts.user_input)
						: (reqOpts.prompt !== undefined ? String(reqOpts.prompt) : ""),
					should_stream: shouldStream,
					generation_id: generationId,
				});
				result = await generateFn(genConfig);
			}

			const finalText = result === undefined || result === null ? "" : String(result);
			if (shouldStream) {
				if (emittedChunks === 0 && finalText) {
					emitChunk(finalText, undefined);
				}
				postToWindow(event.source, {
					type: "generateStreamComplete",
					id,
					result: finalText,
				});
			} else {
				postToWindow(event.source, {
					type: "generateResult",
					id,
					result: finalText,
				});
			}
		} catch (err) {
			postToWindow(event.source, {
				type: shouldStream ? "generateStreamError" : "generateError",
				id,
				error: err && err.message ? err.message : String(err),
			});
		} finally {
			for (let i = 0; i < streamUnsubs.length; i++) {
				try { streamUnsubs[i](); } catch (_) {}
			}
		}
	}

	async function handleWorldbookRequest(event, data) {
		const id = data.id;
		const action = data.action;
		try {
			const result = await dispatchWorldbookAction(action, data.params || {});
			postToWindow(event.source, {
				type: "worldbookResult",
				id,
				action,
				result,
			});
		} catch (err) {
			postToWindow(event.source, {
				type: "worldbookError",
				id,
				action,
				error: err && err.message ? err.message : String(err),
			});
		}
	}

	// ------------------------------------------------------------------------
	// Main window.postMessage listener
	// ------------------------------------------------------------------------
	function onMessage(event) {
		if (disposed || !event) return;
		const data = event.data;
		if (!data || typeof data !== "object") return;
		// Ignore host-originated messages to prevent echo loops.
		if (data.source === XIAOBAIX_HOST_SOURCE) return;

		pruneDeadIframes();

		const type = data.type;

		// 1. Slash command bridge
		if (type === "runCommand") {
			handleRunCommand(event, data);
			return;
		}

		// 2. Avatar bridge
		if (type === "getAvatars") {
			const urls = resolveAvatars();
			const reply = { type: "avatars", urls };
			if (data.id !== undefined) reply.id = data.id;
			postToWindow(event.source, reply);
			return;
		}

		// 3. Context bridge
		if (type === "iframe-ready" || type === "request-context") {
			if (type === "iframe-ready") ensureEventSubscriptions();
			const iframeEl = findIframeElementForSource(event.source);
			const record = ensureIframeRecord(event.source, {
				iframe: iframeEl,
				ready: type === "iframe-ready" ? true : undefined,
			});
			const snapshot = getContextSnapshot({ iframe: iframeEl, data });
			postToWindow(event.source, Object.assign({ type: "st-context" }, snapshot));
			if (type === "iframe-ready" && record) {
				record.ready = true;
				flushPendingEventsForRecord(record);
			}
			return;
		}

		// 4. CallGenerate & assemblePrompt bridge
		if (type === "generateRequest") {
			handleGenerateRequest(event, data);
			return;
		}
		if (type === "assemblePrompt") {
			handleAssemblePrompt(event, data);
			return;
		}

		// 5. Worldbook bridge
		if (type === "worldbookRequest") {
			handleWorldbookRequest(event, data);
			return;
		}

		// 6. Auto-height bridge: { type: "probe" } or { height, force }
		if (type === "probe") {
			const iframeEl = findIframeElementForSource(event.source);
			if (typeof opts.onProbe === "function") {
				try { opts.onProbe({ iframe: iframeEl, source: event.source, event }); } catch (_) {}
			}
			const reply = { type: "probe" };
			if (data.id !== undefined) reply.id = data.id;
			postToWindow(event.source, reply);
			return;
		}

		if (
			data.height !== undefined &&
			data.height !== null &&
			Number.isFinite(Number(data.height)) &&
			(!type || type === "resize" || type === "height" || type === "autoHeight")
		) {
			const height = Math.max(0, Math.ceil(Number(data.height)));
			const force = Boolean(data.force);
			const iframeEl = findIframeElementForSource(event.source);
			if (iframeEl && iframeEl.style && opts.applyIframeHeight !== false) {
				iframeEl.style.height = height + "px";
			}
			if (typeof opts.onHeight === "function") {
				try {
					opts.onHeight({ height, force, iframe: iframeEl, source: event.source, event });
				} catch (_) {}
			}
		}
	}

	function broadcastVariableUpdate(variables, targetIframeOrWin) {
		const payload = {
			type: "VARIABLE_UPDATE",
			variables: safeClone(variables && typeof variables === "object" ? variables : {}),
		};
		if (targetIframeOrWin) {
			const targetWin = targetIframeOrWin.contentWindow || targetIframeOrWin;
			return postToWindow(targetWin, payload) ? 1 : 0;
		}
		pruneDeadIframes();
		let count = 0;
		for (const frameWin of iframeRegistry.keys()) {
			if (postToWindow(frameWin, payload)) count++;
		}
		return count;
	}

	function broadcastContext(targetIframeOrWin) {
		if (targetIframeOrWin) {
			const targetWin = targetIframeOrWin.contentWindow || targetIframeOrWin;
			const record = iframeRegistry.get(targetWin);
			const snapshot = getContextSnapshot({ iframe: record ? record.iframe : findIframeElementForSource(targetWin) });
			return postToWindow(targetWin, Object.assign({ type: "st-context" }, snapshot)) ? 1 : 0;
		}
		pruneDeadIframes();
		let count = 0;
		for (const [frameWin, record] of iframeRegistry.entries()) {
			const snapshot = getContextSnapshot({ iframe: record.iframe });
			if (postToWindow(frameWin, Object.assign({ type: "st-context" }, snapshot))) count++;
		}
		return count;
	}

	function probeIframe(targetIframeOrWin) {
		if (targetIframeOrWin) {
			const targetWin = targetIframeOrWin.contentWindow || targetIframeOrWin;
			return postToWindow(targetWin, { type: "probe" }) ? 1 : 0;
		}
		pruneDeadIframes();
		let count = 0;
		for (const frameWin of iframeRegistry.keys()) {
			if (postToWindow(frameWin, { type: "probe" })) count++;
		}
		return count;
	}

	if (typeof win.addEventListener === "function") {
		win.addEventListener("message", onMessage);
	}
	// Windows that never host xiaobaix iframes (script sandboxes) keep the facade without listening to chat events.
	if (opts.forwardEvents !== false) ensureEventSubscriptions();

	const contextBridgeFacade = {
		__dshLwbMock: true,
		getContextSnapshot,
		registerIframe,
		unregisterIframe,
		pruneDeadIframes,
		resetSessionState,
		ensureEventSubscriptions,
		broadcastContext,
		broadcastVariableUpdate,
		probeIframe,
		forwardEvent: forwardStEvent,
	};

	let createdLittleWhiteBox = false;
	let mountedContextBridge = false;
	let mountedAssemblePrompt = false;

	if (!win.LittleWhiteBox || typeof win.LittleWhiteBox !== "object") {
		win.LittleWhiteBox = {
			__dshLwbMock: true,
			contextBridge: contextBridgeFacade,
			assemblePrompt,
		};
		createdLittleWhiteBox = true;
		mountedContextBridge = true;
		mountedAssemblePrompt = true;
	} else {
		if (!win.LittleWhiteBox.contextBridge) {
			win.LittleWhiteBox.contextBridge = contextBridgeFacade;
			mountedContextBridge = true;
		}
		if (typeof win.LittleWhiteBox.assemblePrompt !== "function") {
			win.LittleWhiteBox.assemblePrompt = assemblePrompt;
			mountedAssemblePrompt = true;
		}
	}

	function uninstall() {
		if (disposed) return;
		disposed = true;
		if (typeof win.removeEventListener === "function") {
			try { win.removeEventListener("message", onMessage); } catch (_) {}
		}
		unbindForwardedEvents();
		iframeRegistry.clear();
		globalPreReadyQueue.length = 0;
		for (const key of Object.keys(fallbackTimedEffects)) {
			delete fallbackTimedEffects[key];
		}

		if (win.__XB_IFRAME_HOST_BRIDGE__ === controller) {
			delete win.__XB_IFRAME_HOST_BRIDGE__;
		}
		if (createdLittleWhiteBox && win.LittleWhiteBox && win.LittleWhiteBox.__dshLwbMock === true) {
			delete win.LittleWhiteBox;
		} else if (win.LittleWhiteBox && typeof win.LittleWhiteBox === "object") {
			if (mountedContextBridge && win.LittleWhiteBox.contextBridge === contextBridgeFacade) {
				delete win.LittleWhiteBox.contextBridge;
			}
			if (mountedAssemblePrompt && win.LittleWhiteBox.assemblePrompt === assemblePrompt) {
				delete win.LittleWhiteBox.assemblePrompt;
			}
		}
		if (hostBridgeInstances.get(win) === controller) {
			hostBridgeInstances.delete(win);
		}
	}

	const controller = {
		__dshLwbMock: true,
		installed: true,
		yielded: false,
		contextBridge: contextBridgeFacade,
		assemblePrompt,
		dispatchWorldbookAction,
		getContextSnapshot,
		registerIframe,
		unregisterIframe,
		pruneDeadIframes,
		resetSessionState,
		ensureEventSubscriptions,
		broadcastContext,
		broadcastVariableUpdate,
		probeIframe,
		forwardEvent: forwardStEvent,
		uninstall,
		dispose: uninstall,
	};

	win.__XB_IFRAME_HOST_BRIDGE__ = controller;
	hostBridgeInstances.set(win, controller);
	return controller;
}
