// Clean-Room LittleWhiteBox iframe full bridge layer for DSH Tavern st-compat.
// Implements:
// 1. Host-side window.postMessage bridge (installLwbIframeHostBridge):
//    - Slash command bridge (runCommand -> commandResult / commandError)
//    - Avatar bridge (getAvatars -> avatars)
//    - Auto-height bridge ({ height, force } & { type: "probe" })
//    - Context bridge (iframe-ready / request-context -> st-context)
//    - Event forwarding bridge (9 ST_TAVERN_EVENTS -> st-event with pre-ready queue)
//    - CallGenerate bridge (generateRequest / assemblePrompt -> streaming & non-streaming replies)
//    - Worldbook bridge (worldbookRequest -> all 27 actions backed by TavernHelper APIs)
//    - Template variable broadcast (VARIABLE_UPDATE)
// 2. Iframe client-side API (installLwbIframeClientApi) & inline HTML snippet builder
//    (buildLwbIframeInlineSnippet):
//    - STscript / stscript
//    - callGenerate / CallGenerate + __xb_callGenerate_loaded
//    - updateTemplateVariables + contentUpdated event
//    - loadExternalPage
//    - --xb-user-avatar / --xb-char-avatar CSS variables & #xb-avatar-style

export const XIAOBAIX_HOST_SOURCE = "xiaobaix-host";

const DEFAULT_COMMAND_TIMEOUT_MS = 180000;
const DEFAULT_GENERATE_TIMEOUT_MS = 300000;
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

export const LWB_WORLDBOOK_ACTIONS = Object.freeze([
	"getChatBook",
	"getGlobalBooks",
	"listWorldbooks",
	"getPersonaBook",
	"getCharBook",
	"world",
	"findEntry",
	"getEntryField",
	"setEntryField",
	"createEntry",
	"listEntries",
	"deleteEntry",
	"getEntryAll",
	"batchSetEntryFields",
	"cloneEntry",
	"moveEntry",
	"reorderEntry",
	"renameWorldbook",
	"deleteWorldbook",
	"exportWorldbook",
	"importWorldbook",
	"wiGetTimedEffect",
	"wiSetTimedEffect",
	"bindWorldbookToChat",
	"unbindWorldbookFromChat",
	"bindWorldbookToCharacter",
	"unbindWorldbookFromCharacter",
]);

const hostBridgeInstances = new WeakMap();
const clientApiInstances = new WeakMap();

function safeClone(value) {
	if (value === undefined || value === null) return value;
	try {
		return structuredClone(value);
	} catch (_) {
		try {
			return JSON.parse(JSON.stringify(value));
		} catch (__) {
			return value;
		}
	}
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

function parseListValue(raw) {
	if (Array.isArray(raw)) {
		return raw.map((item) => String(item).trim()).filter(Boolean);
	}
	if (raw === undefined || raw === null) return [];
	const text = String(raw).trim();
	if (!text) return [];
	if (text.startsWith("[")) {
		try {
			const parsed = JSON.parse(text);
			if (Array.isArray(parsed)) {
				return parsed.map((item) => String(item).trim()).filter(Boolean);
			}
		} catch (_) {
			// Fall through to comma split.
		}
	}
	return text.split(",").map((item) => item.trim()).filter(Boolean);
}

function getStContext(win) {
	try {
		if (win && win.SillyTavern && typeof win.SillyTavern.getContext === "function") {
			return win.SillyTavern.getContext() || {};
		}
	} catch (_) {}
	return {};
}

function resolveHelperFn(win, name) {
	if (win && win.TavernHelper && typeof win.TavernHelper[name] === "function") {
		return win.TavernHelper[name].bind(win.TavernHelper);
	}
	if (win && typeof win[name] === "function") {
		return win[name].bind(win);
	}
	return null;
}

function isExternalLwbPluginPresent(win) {
	if (!win || typeof win !== "object") return false;
	if (win.__XB_IFRAME_HOST_BRIDGE__ && win.__XB_IFRAME_HOST_BRIDGE__.__dshLwbMock !== true) {
		return true;
	}
	if (
		win.LittleWhiteBox &&
		typeof win.LittleWhiteBox === "object" &&
		win.LittleWhiteBox.__dshLwbMock !== true &&
		(win.LittleWhiteBox.contextBridge || typeof win.LittleWhiteBox.assemblePrompt === "function")
	) {
		return true;
	}
	if (win.__XB_TASKS_FACADE__ && win.__dshLwbTasksMock !== true) {
		return true;
	}
	return false;
}

function escapeCssUrl(url) {
	return String(url || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r|\n/g, "");
}

// ============================================================================
// Worldbook entry field helpers (compatible with DSH TavernHelper & ST schema)
// ============================================================================

function readWorldbookEntryField(entry, field) {
	if (!entry || typeof entry !== "object") return undefined;
	const key = String(field || "content").trim().toLowerCase();
	switch (key) {
		case "uid":
			return entry.uid;
		case "content":
			return entry.content !== undefined ? entry.content : "";
		case "comment":
		case "name":
			return entry.name !== undefined ? entry.name : (entry.comment !== undefined ? entry.comment : "");
		case "key":
		case "keys":
			if (entry.strategy && Array.isArray(entry.strategy.keys)) return entry.strategy.keys.slice();
			if (Array.isArray(entry.key)) return entry.key.slice();
			if (Array.isArray(entry.keys)) return entry.keys.slice();
			return [];
		case "keysecondary":
		case "filters":
			if (entry.strategy && entry.strategy.keys_secondary && Array.isArray(entry.strategy.keys_secondary.keys)) {
				return entry.strategy.keys_secondary.keys.slice();
			}
			if (Array.isArray(entry.keysecondary)) return entry.keysecondary.slice();
			return [];
		case "disable":
		case "disabled":
			if (entry.enabled !== undefined) return !entry.enabled;
			return Boolean(entry.disable);
		case "enabled":
			if (entry.enabled !== undefined) return Boolean(entry.enabled);
			return !entry.disable;
		case "constant":
			if (entry.strategy && entry.strategy.type !== undefined) return entry.strategy.type === "constant";
			return Boolean(entry.constant);
		case "selective":
			if (entry.strategy && entry.strategy.type !== undefined) return entry.strategy.type === "selective";
			return entry.selective !== undefined ? Boolean(entry.selective) : true;
		case "order":
			if (entry.position && entry.position.order !== undefined) return entry.position.order;
			return entry.order !== undefined ? entry.order : 100;
		case "depth":
			if (entry.position && entry.position.depth !== undefined) return entry.position.depth;
			return entry.depth !== undefined ? entry.depth : 0;
		case "position":
			if (entry.position && typeof entry.position === "object") return entry.position.type;
			return entry.position;
		case "role":
			if (entry.position && entry.position.role !== undefined) return entry.position.role;
			return entry.role !== undefined ? entry.role : "system";
		case "probability":
			return entry.probability !== undefined ? entry.probability : 100;
		case "sticky":
		case "cooldown":
		case "delay":
			if (entry.effect && entry.effect[key] !== undefined) return entry.effect[key];
			return entry[key] !== undefined ? entry[key] : null;
		case "group":
			if (entry.extra && entry.extra.group !== undefined) return entry.extra.group;
			return entry.group !== undefined ? entry.group : "";
		case "exclude_recursion":
			return entry.recursion ? Boolean(entry.recursion.prevent_incoming) : Boolean(entry.exclude_recursion);
		case "prevent_recursion":
			return entry.recursion ? Boolean(entry.recursion.prevent_outgoing) : Boolean(entry.prevent_recursion);
		case "delay_until_recursion":
			return entry.recursion ? entry.recursion.delay_until : entry.delay_until_recursion;
		default:
			return entry[field] !== undefined ? entry[field] : entry[key];
	}
}

function writeWorldbookEntryField(entry, field, rawValue) {
	if (!entry || typeof entry !== "object") return;
	const key = String(field || "content").trim().toLowerCase();
	const ensureStrategy = () => {
		if (!entry.strategy || typeof entry.strategy !== "object") {
			entry.strategy = {
				type: "selective",
				keys: [],
				keys_secondary: { logic: "and_any", keys: [] },
				scan_depth: "same_as_global",
			};
		}
		return entry.strategy;
	};
	const ensurePosition = () => {
		if (!entry.position || typeof entry.position !== "object") {
			entry.position = {
				type: "after_character_definition",
				role: "system",
				depth: 0,
				order: 100,
			};
		}
		return entry.position;
	};
	const ensureEffect = () => {
		if (!entry.effect || typeof entry.effect !== "object") {
			entry.effect = { sticky: null, cooldown: null, delay: null };
		}
		return entry.effect;
	};
	const ensureRecursion = () => {
		if (!entry.recursion || typeof entry.recursion !== "object") {
			entry.recursion = { prevent_incoming: false, prevent_outgoing: false, delay_until: null };
		}
		return entry.recursion;
	};

	switch (key) {
		case "content":
			entry.content = String(rawValue ?? "");
			return;
		case "comment":
		case "name":
			entry.name = String(rawValue ?? "");
			if (Object.prototype.hasOwnProperty.call(entry, "comment")) entry.comment = String(rawValue ?? "");
			return;
		case "key":
		case "keys": {
			const arr = parseListValue(rawValue);
			ensureStrategy().keys = arr;
			if (Object.prototype.hasOwnProperty.call(entry, "key")) entry.key = arr.slice();
			if (Object.prototype.hasOwnProperty.call(entry, "keys")) entry.keys = arr.slice();
			return;
		}
		case "keysecondary":
		case "filters": {
			const arr = parseListValue(rawValue);
			const strategy = ensureStrategy();
			if (!strategy.keys_secondary || typeof strategy.keys_secondary !== "object") {
				strategy.keys_secondary = { logic: "and_any", keys: [] };
			}
			strategy.keys_secondary.keys = arr;
			if (Object.prototype.hasOwnProperty.call(entry, "keysecondary")) entry.keysecondary = arr.slice();
			return;
		}
		case "disable":
		case "disabled": {
			const disabled = parseBoolFlag(rawValue, false);
			entry.enabled = !disabled;
			if (Object.prototype.hasOwnProperty.call(entry, "disable")) entry.disable = disabled;
			return;
		}
		case "enabled": {
			const enabled = parseBoolFlag(rawValue, true);
			entry.enabled = enabled;
			if (Object.prototype.hasOwnProperty.call(entry, "disable")) entry.disable = !enabled;
			return;
		}
		case "constant": {
			const isConst = parseBoolFlag(rawValue, false);
			ensureStrategy().type = isConst ? "constant" : "selective";
			if (Object.prototype.hasOwnProperty.call(entry, "constant")) entry.constant = isConst;
			return;
		}
		case "selective": {
			const isSel = parseBoolFlag(rawValue, true);
			ensureStrategy().type = isSel ? "selective" : "constant";
			if (Object.prototype.hasOwnProperty.call(entry, "selective")) entry.selective = isSel;
			return;
		}
		case "order":
		case "depth": {
			const num = Number(rawValue);
			if (!Number.isFinite(num)) return;
			ensurePosition()[key] = num;
			if (Object.prototype.hasOwnProperty.call(entry, key)) entry[key] = num;
			return;
		}
		case "position":
			ensurePosition().type = String(rawValue ?? "after_character_definition");
			return;
		case "role":
			ensurePosition().role = String(rawValue ?? "system");
			if (Object.prototype.hasOwnProperty.call(entry, "role")) entry.role = String(rawValue ?? "system");
			return;
		case "probability": {
			const num = Number(rawValue);
			if (Number.isFinite(num)) entry.probability = num;
			return;
		}
		case "sticky":
		case "cooldown":
		case "delay": {
			const val = rawValue === null || rawValue === undefined || rawValue === "" ? null : Number(rawValue);
			ensureEffect()[key] = Number.isFinite(val) ? val : null;
			if (Object.prototype.hasOwnProperty.call(entry, key)) entry[key] = ensureEffect()[key];
			return;
		}
		case "group":
			if (!entry.extra || typeof entry.extra !== "object") entry.extra = {};
			entry.extra.group = String(rawValue ?? "");
			if (Object.prototype.hasOwnProperty.call(entry, "group")) entry.group = String(rawValue ?? "");
			return;
		case "exclude_recursion":
			ensureRecursion().prevent_incoming = parseBoolFlag(rawValue, false);
			return;
		case "prevent_recursion":
			ensureRecursion().prevent_outgoing = parseBoolFlag(rawValue, false);
			return;
		case "delay_until_recursion":
			ensureRecursion().delay_until = rawValue === null || rawValue === undefined || rawValue === "" ? null : Number(rawValue);
			return;
		default:
			entry[field] = rawValue;
	}
}

function buildNewWorldbookEntry(params) {
	const src = params && typeof params === "object"
		? (params.entry && typeof params.entry === "object" ? Object.assign({}, params, params.entry) : params)
		: {};
	const keys = parseListValue(src.key !== undefined ? src.key : src.keys);
	const secondaryKeys = parseListValue(src.keysecondary !== undefined ? src.keysecondary : src.filters);
	const commentName = src.comment !== undefined
		? String(src.comment)
		: (src.name !== undefined ? String(src.name) : "");
	const disabled = src.disable !== undefined
		? parseBoolFlag(src.disable, false)
		: (src.enabled !== undefined ? !parseBoolFlag(src.enabled, true) : false);
	const isConst = parseBoolFlag(src.constant, false);
	const order = src.order !== undefined && Number.isFinite(Number(src.order)) ? Number(src.order) : 100;
	const hasDepth = src.depth !== undefined && Number.isFinite(Number(src.depth));
	const depth = hasDepth ? Number(src.depth) : 0;
	const positionType = typeof src.position === "string"
		? src.position
		: (src.position && typeof src.position === "object" && src.position.type
			? src.position.type
			: (hasDepth ? "at_depth" : "after_character_definition"));
	const role = src.role
		? String(src.role)
		: (src.position && typeof src.position === "object" && src.position.role ? String(src.position.role) : "system");

	const entry = {
		name: commentName,
		enabled: !disabled,
		content: String(src.content ?? ""),
		probability: src.probability !== undefined && Number.isFinite(Number(src.probability)) ? Number(src.probability) : 100,
		strategy: {
			type: isConst ? "constant" : (src.strategy && src.strategy.type ? src.strategy.type : "selective"),
			keys: keys.length ? keys : (src.strategy && Array.isArray(src.strategy.keys) ? src.strategy.keys.slice() : []),
			keys_secondary: {
				logic: (src.strategy && src.strategy.keys_secondary && src.strategy.keys_secondary.logic) || "and_any",
				keys: secondaryKeys.length
					? secondaryKeys
					: (src.strategy && src.strategy.keys_secondary && Array.isArray(src.strategy.keys_secondary.keys)
						? src.strategy.keys_secondary.keys.slice()
						: []),
			},
			scan_depth: (src.strategy && src.strategy.scan_depth) || "same_as_global",
		},
		position: {
			type: positionType,
			role,
			depth,
			order,
		},
		recursion: {
			prevent_incoming: parseBoolFlag(src.exclude_recursion, false),
			prevent_outgoing: parseBoolFlag(src.prevent_recursion, false),
			delay_until: src.delay_until_recursion ?? null,
		},
		effect: {
			sticky: src.sticky !== undefined && src.sticky !== null ? Number(src.sticky) : null,
			cooldown: src.cooldown !== undefined && src.cooldown !== null ? Number(src.cooldown) : null,
			delay: src.delay !== undefined && src.delay !== null ? Number(src.delay) : null,
		},
	};
	if (src.uid !== undefined && src.uid !== null) {
		entry.uid = src.uid;
	}
	return entry;
}

function normalizeExportedEntryView(entry) {
	if (!entry || typeof entry !== "object") return null;
	return Object.assign({}, safeClone(entry), {
		uid: entry.uid,
		comment: readWorldbookEntryField(entry, "comment"),
		name: readWorldbookEntryField(entry, "name"),
		content: readWorldbookEntryField(entry, "content"),
		key: readWorldbookEntryField(entry, "key"),
		keysecondary: readWorldbookEntryField(entry, "keysecondary"),
		disable: readWorldbookEntryField(entry, "disable"),
		enabled: readWorldbookEntryField(entry, "enabled"),
		constant: readWorldbookEntryField(entry, "constant"),
		order: readWorldbookEntryField(entry, "order"),
		depth: readWorldbookEntryField(entry, "depth"),
		position: readWorldbookEntryField(entry, "position"),
		role: readWorldbookEntryField(entry, "role"),
		probability: readWorldbookEntryField(entry, "probability"),
		sticky: readWorldbookEntryField(entry, "sticky"),
		cooldown: readWorldbookEntryField(entry, "cooldown"),
		delay: readWorldbookEntryField(entry, "delay"),
	});
}

function nextEntryUid(entries) {
	let maxUid = -1;
	const list = Array.isArray(entries) ? entries : [];
	for (let i = 0; i < list.length; i++) {
		const n = Number(list[i] && list[i].uid);
		if (Number.isFinite(n) && n > maxUid) maxUid = n;
	}
	return maxUid + 1;
}

// ============================================================================
// Host-side window.postMessage bridge
// ============================================================================

export function installLwbIframeHostBridge(win, options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	if (!win || typeof win !== "object") {
		return {
			installed: false,
			yielded: false,
			uninstall() {},
			dispose() {},
		};
	}

	if (opts.force !== true && isExternalLwbPluginPresent(win)) {
		return {
			installed: false,
			yielded: true,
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
		const frameWin = frameWinOrEl.contentWindow || frameWinOrEl;
		return iframeRegistry.delete(frameWin);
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
			if (!frameWin || frameWin.closed === true) {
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

	function subscribeForwardedEvents() {
		const ctx = getStContext(win);
		const stEvents = (win.__dshStCompat && win.__dshStCompat.events) || ctx.event_types || {};
		const eventSource = ctx.eventSource || null;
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

				if (eventSource && typeof eventSource.on === "function") {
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

	// ------------------------------------------------------------------------
	// Worldbook Bridge (all 27 actions)
	// ------------------------------------------------------------------------
	async function resolveDefaultBookName() {
		const getChatBook = resolveHelperFn(win, "getChatWorldbookName");
		if (getChatBook) {
			const chatBook = await getChatBook();
			if (chatBook) return String(chatBook);
		}
		const getCharBooks = resolveHelperFn(win, "getCharWorldbookNames");
		if (getCharBooks) {
			const charBooks = await getCharBooks();
			if (typeof charBooks === "string" && charBooks) return charBooks;
			if (charBooks && charBooks.primary) return String(charBooks.primary);
		}
		const getGlobalBooks = resolveHelperFn(win, "getGlobalWorldbookNames");
		if (getGlobalBooks) {
			const globals = await getGlobalBooks();
			if (Array.isArray(globals) && globals[0]) return String(globals[0]);
		}
		return "";
	}

	async function resolveBookParam(params) {
		const p = params && typeof params === "object" ? params : {};
		const explicit = p.file || p.book || p.worldbook || p.bookName || p.name;
		if (explicit !== undefined && explicit !== null && String(explicit).trim() !== "") {
			return String(explicit).trim();
		}
		return resolveDefaultBookName();
	}

	function getTimedEffectsStore() {
		const ctx = getStContext(win);
		if (ctx && ctx.chatMetadata && typeof ctx.chatMetadata === "object") {
			if (!ctx.chatMetadata.timedWorldInfo || typeof ctx.chatMetadata.timedWorldInfo !== "object") {
				ctx.chatMetadata.timedWorldInfo = {};
			}
			return { store: ctx.chatMetadata.timedWorldInfo, ctx };
		}
		if (ctx && ctx.chat_metadata && typeof ctx.chat_metadata === "object") {
			if (!ctx.chat_metadata.timedWorldInfo || typeof ctx.chat_metadata.timedWorldInfo !== "object") {
				ctx.chat_metadata.timedWorldInfo = {};
			}
			return { store: ctx.chat_metadata.timedWorldInfo, ctx };
		}
		return { store: fallbackTimedEffects, ctx };
	}

	async function persistMetadataIfAvailable(ctx) {
		if (ctx && typeof ctx.saveMetadata === "function") {
			await ctx.saveMetadata();
		} else if (typeof win.saveMetadata === "function") {
			await win.saveMetadata();
		}
	}

	async function dispatchWorldbookAction(action, rawParams) {
		const params = rawParams && typeof rawParams === "object" ? rawParams : {};

		switch (action) {
			case "getChatBook": {
				const fn = resolveHelperFn(win, "getChatWorldbookName");
				if (!fn) return "";
				const res = await fn();
				return res ? String(res) : "";
			}

			case "getGlobalBooks": {
				const fn = resolveHelperFn(win, "getGlobalWorldbookNames");
				if (!fn) return [];
				const res = await fn();
				return Array.isArray(res) ? res.slice() : [];
			}

			case "listWorldbooks": {
				const fn = resolveHelperFn(win, "getWorldbookNames") || resolveHelperFn(win, "getLorebooks");
				if (!fn) return [];
				const res = await fn();
				return Array.isArray(res) ? res.slice() : [];
			}

			case "getPersonaBook": {
				const fn = resolveHelperFn(win, "getPersonaWorldbookName");
				if (fn) {
					const res = await fn();
					return res ? String(res) : "";
				}
				const ctx = getStContext(win);
				const bound = ctx.powerUserSettings && ctx.powerUserSettings.persona_description_lorebook;
				return bound ? String(bound) : "";
			}

			case "getCharBook": {
				const fn = resolveHelperFn(win, "getCharWorldbookNames");
				if (!fn) return params.type === "additional" || params.type === "all" ? [] : "";
				const charName = params.character !== undefined
					? params.character
					: (params.charName !== undefined ? params.charName : params.name);
				const res = await fn(charName || undefined);
				if (!res) return params.type === "additional" || params.type === "all" ? [] : "";
				if (typeof res === "string") {
					if (params.type === "additional") return [];
					if (params.type === "all") return res ? [res] : [];
					return res;
				}
				const kind = String(params.type || "primary").toLowerCase();
				if (kind === "object") return safeClone(res);
				if (kind === "additional") return Array.isArray(res.additional) ? res.additional.slice() : [];
				if (kind === "all") {
					const all = [];
					if (res.primary) all.push(res.primary);
					if (Array.isArray(res.additional)) {
						for (let i = 0; i < res.additional.length; i++) {
							if (res.additional[i]) all.push(res.additional[i]);
						}
					}
					return all;
				}
				return res.primary ? String(res.primary) : "";
			}

			case "world": {
				const getGlobal = resolveHelperFn(win, "getGlobalWorldbookNames");
				const rebindGlobal = resolveHelperFn(win, "rebindGlobalWorldbooks");
				const currentRaw = getGlobal ? await getGlobal() : [];
				const current = Array.isArray(currentRaw) ? currentRaw.slice() : [];
				const bookName = params.name || params.book || params.file || "";
				if (!bookName) return current;
				const state = String(params.state || "toggle").toLowerCase();
				let next = current.slice();
				const exists = next.includes(bookName);
				if (state === "on" || state === "true" || state === "enable") {
					if (!exists) next.push(bookName);
				} else if (state === "off" || state === "false" || state === "disable") {
					next = next.filter((b) => b !== bookName);
				} else {
					if (exists) next = next.filter((b) => b !== bookName);
					else next.push(bookName);
				}
				if (rebindGlobal) await rebindGlobal(next);
				return next;
			}

			case "findEntry": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");
				const book = await resolveBookParam(params);
				if (!book) return null;
				const entries = await getWb(book);
				if (!Array.isArray(entries)) return null;
				const field = String(params.field || "key").toLowerCase();
				const fuzzy = parseBoolFlag(params.fuzzy, true);
				const query = String(params.query ?? params.value ?? params.text ?? "");
				if (!query) return null;
				const qLower = query.toLowerCase();
				let found = null;
				let best = Infinity;
				for (let i = 0; i < entries.length; i++) {
					const entry = entries[i];
					const val = readWorldbookEntryField(entry, field);
					const items = Array.isArray(val) ? val : [val];
					for (let j = 0; j < items.length; j++) {
						const item = items[j];
						if (item === undefined || item === null) continue;
						const candidate = String(item).toLowerCase();
						if (!fuzzy) {
							if (candidate === qLower) {
								found = entry;
								best = 0;
								break;
							}
							continue;
						}
						const pos = candidate.indexOf(qLower);
						const score = candidate === qLower
							? 0
							: (pos < 0 ? Infinity : 1 + pos + (candidate.length - qLower.length) / (candidate.length + 1));
						if (score < best) {
							best = score;
							found = entry;
						}
					}
					if (best === 0) break;
				}
				if (!found) return null;
				return params.includeEntry ? { uid: found.uid, entry: normalizeExportedEntryView(found) } : found.uid;
			}

			case "getEntryField": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");
				const book = await resolveBookParam(params);
				if (!book || params.uid === undefined || params.uid === null) return undefined;
				const entries = await getWb(book);
				if (!Array.isArray(entries)) return undefined;
				const entry = entries.find((e) => e && String(e.uid) === String(params.uid));
				if (!entry) return undefined;
				return readWorldbookEntryField(entry, params.field || "content");
			}

			case "setEntryField": {
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!updateWb) throw new Error("updateWorldbookWith is not available");
				const book = await resolveBookParam(params);
				if (!book || params.uid === undefined || params.uid === null) {
					throw new Error("setEntryField requires book/file and uid");
				}
				const field = params.field || "content";
				let updated = false;
				await updateWb(book, (entries) => {
					const list = Array.isArray(entries) ? entries : [];
					for (let i = 0; i < list.length; i++) {
						if (list[i] && String(list[i].uid) === String(params.uid)) {
							writeWorldbookEntryField(list[i], field, params.value);
							updated = true;
							break;
						}
					}
					return list;
				});
				return { uid: params.uid, field, value: params.value, updated };
			}

			case "createEntry": {
				const createEntries = resolveHelperFn(win, "createWorldbookEntries");
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!createEntries && !updateWb) throw new Error("createWorldbookEntries / updateWorldbookWith is not available");
				const book = await resolveBookParam(params);
				if (!book) throw new Error("createEntry requires book/file");
				const newEntry = buildNewWorldbookEntry(params);
				if (createEntries) {
					const res = await createEntries(book, [newEntry]);
					const created = res && Array.isArray(res.new_entries) && res.new_entries[0] ? res.new_entries[0] : null;
					const uid = created && created.uid !== undefined
						? created.uid
						: (res && Array.isArray(res.new_uids) ? res.new_uids[0] : undefined);
					return { uid, entry: created ? normalizeExportedEntryView(created) : Object.assign({ uid }, newEntry) };
				}
				let createdEntry = null;
				await updateWb(book, (entries) => {
					const list = Array.isArray(entries) ? entries.slice() : [];
					const uid = newEntry.uid !== undefined ? newEntry.uid : nextEntryUid(list);
					createdEntry = Object.assign({}, newEntry, { uid });
					list.push(createdEntry);
					return list;
				});
				return { uid: createdEntry.uid, entry: normalizeExportedEntryView(createdEntry) };
			}

			case "listEntries": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");
				const book = await resolveBookParam(params);
				if (!book) return [];
				const entries = await getWb(book);
				if (!Array.isArray(entries)) return [];
				return entries.map((e) => normalizeExportedEntryView(e));
			}

			case "deleteEntry": {
				const deleteEntries = resolveHelperFn(win, "deleteWorldbookEntries");
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!deleteEntries && !updateWb) throw new Error("deleteWorldbookEntries / updateWorldbookWith is not available");
				const book = await resolveBookParam(params);
				if (!book || params.uid === undefined || params.uid === null) {
					throw new Error("deleteEntry requires book/file and uid");
				}
				const targetUid = String(params.uid);
				if (deleteEntries) {
					const res = await deleteEntries(book, (e) => e && String(e.uid) === targetUid);
					const count = res && Array.isArray(res.deleted_entries) ? res.deleted_entries.length : 0;
					return { uid: params.uid, deleted: count > 0 };
				}
				let deleted = false;
				await updateWb(book, (entries) => {
					const list = Array.isArray(entries) ? entries : [];
					const next = list.filter((e) => {
						if (e && String(e.uid) === targetUid) {
							deleted = true;
							return false;
						}
						return true;
					});
					return next;
				});
				return { uid: params.uid, deleted };
			}

			case "getEntryAll": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");
				const book = await resolveBookParam(params);
				if (!book || params.uid === undefined || params.uid === null) return null;
				const entries = await getWb(book);
				if (!Array.isArray(entries)) return null;
				const entry = entries.find((e) => e && String(e.uid) === String(params.uid));
				return entry ? normalizeExportedEntryView(entry) : null;
			}

			case "batchSetEntryFields": {
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!updateWb) throw new Error("updateWorldbookWith is not available");
				const book = await resolveBookParam(params);
				if (!book) throw new Error("batchSetEntryFields requires book/file");
				const updates = [];
				if (Array.isArray(params.updates)) {
					for (let i = 0; i < params.updates.length; i++) {
						const item = params.updates[i];
						if (!item || item.uid === undefined) continue;
						if (item.fields && typeof item.fields === "object") {
							updates.push({ uid: String(item.uid), fields: item.fields });
						} else if (item.field) {
							updates.push({ uid: String(item.uid), fields: { [item.field]: item.value } });
						}
					}
				} else if (params.uid !== undefined && params.fields && typeof params.fields === "object") {
					updates.push({ uid: String(params.uid), fields: params.fields });
				}
				const touchedUids = new Set();
				await updateWb(book, (entries) => {
					const list = Array.isArray(entries) ? entries : [];
					for (let i = 0; i < updates.length; i++) {
						const upd = updates[i];
						const entry = list.find((e) => e && String(e.uid) === upd.uid);
						if (!entry) continue;
						const keys = Object.keys(upd.fields);
						for (let j = 0; j < keys.length; j++) {
							writeWorldbookEntryField(entry, keys[j], upd.fields[keys[j]]);
						}
						touchedUids.add(entry.uid);
					}
					return list;
				});
				return { updatedCount: touchedUids.size, uids: Array.from(touchedUids) };
			}

			case "cloneEntry": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!getWb || !updateWb) throw new Error("getWorldbook / updateWorldbookWith is not available");
				const sourceBook = await resolveBookParam(params);
				const targetBook = params.targetBook || params.targetFile || sourceBook;
				if (!sourceBook || params.uid === undefined || params.uid === null) {
					throw new Error("cloneEntry requires book/file and uid");
				}
				const sourceEntries = await getWb(sourceBook);
				const original = Array.isArray(sourceEntries)
					? sourceEntries.find((e) => e && String(e.uid) === String(params.uid))
					: null;
				if (!original) throw new Error("Source entry not found: " + String(params.uid));

				let cloned = null;
				await updateWb(targetBook, (entries) => {
					const list = Array.isArray(entries) ? entries.slice() : [];
					cloned = safeClone(original);
					cloned.uid = nextEntryUid(list);
					if (params.overrides && typeof params.overrides === "object") {
						const overrideKeys = Object.keys(params.overrides);
						for (let i = 0; i < overrideKeys.length; i++) {
							writeWorldbookEntryField(cloned, overrideKeys[i], params.overrides[overrideKeys[i]]);
						}
					}
					list.push(cloned);
					return list;
				});
				return { uid: cloned.uid, book: targetBook, entry: normalizeExportedEntryView(cloned) };
			}

			case "moveEntry": {
				const sourceBook = params.sourceBook || params.fromBook || params.file || params.book;
				const targetBook = params.targetBook || params.toBook;
				if (!sourceBook || !targetBook || params.uid === undefined || params.uid === null) {
					throw new Error("moveEntry requires sourceBook, targetBook, and uid");
				}
				if (sourceBook === targetBook) {
					const existingEntry = await dispatchWorldbookAction("getEntryAll", { book: sourceBook, uid: params.uid });
					return { uid: params.uid, sourceBook, targetBook, entry: existingEntry };
				}
				const clonedRes = await dispatchWorldbookAction("cloneEntry", {
					book: sourceBook,
					targetBook,
					uid: params.uid,
					overrides: params.overrides,
				});
				await dispatchWorldbookAction("deleteEntry", { book: sourceBook, uid: params.uid });
				return {
					uid: clonedRes.uid,
					sourceBook,
					targetBook,
					entry: clonedRes.entry,
				};
			}

			case "reorderEntry": {
				const updateWb = resolveHelperFn(win, "updateWorldbookWith");
				if (!updateWb) throw new Error("updateWorldbookWith is not available");
				const book = await resolveBookParam(params);
				if (!book || params.uid === undefined || params.uid === null) {
					throw new Error("reorderEntry requires book/file and uid");
				}
				let finalIndex = -1;
				let finalOrder = undefined;
				await updateWb(book, (entries) => {
					const list = Array.isArray(entries) ? entries.slice() : [];
					const currentIndex = list.findIndex((e) => e && String(e.uid) === String(params.uid));
					if (currentIndex < 0) return list;
					const [entry] = list.splice(currentIndex, 1);
					if (params.order !== undefined && Number.isFinite(Number(params.order))) {
						writeWorldbookEntryField(entry, "order", Number(params.order));
					}
					const rawTargetIndex = params.toIndex !== undefined ? params.toIndex : params.index;
					if (rawTargetIndex !== undefined && Number.isFinite(Number(rawTargetIndex))) {
						finalIndex = Math.max(0, Math.min(list.length, Math.trunc(Number(rawTargetIndex))));
					} else {
						finalIndex = currentIndex;
					}
					list.splice(finalIndex, 0, entry);
					finalOrder = readWorldbookEntryField(entry, "order");
					return list;
				});
				return { uid: params.uid, index: finalIndex, order: finalOrder };
			}

			case "renameWorldbook": {
				const oldName = params.oldName || params.from || params.name || params.book;
				const newName = params.newName || params.to;
				if (!oldName || !newName) throw new Error("renameWorldbook requires oldName and newName");
				const getWb = resolveHelperFn(win, "getWorldbook");
				const createOrReplace = resolveHelperFn(win, "createOrReplaceWorldbook");
				const createWb = resolveHelperFn(win, "createWorldbook");
				const replaceWb = resolveHelperFn(win, "replaceWorldbook");
				const deleteWb = resolveHelperFn(win, "deleteWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");

				const entries = await getWb(oldName);
				if (createOrReplace) {
					await createOrReplace(newName, entries);
				} else if (createWb) {
					const created = await createWb(newName, entries);
					if (!created && replaceWb) await replaceWb(newName, entries);
				} else if (replaceWb) {
					await replaceWb(newName, entries);
				} else {
					throw new Error("createWorldbook / replaceWorldbook is not available");
				}

				// Update bindings referencing oldName
				const getGlobal = resolveHelperFn(win, "getGlobalWorldbookNames");
				const rebindGlobal = resolveHelperFn(win, "rebindGlobalWorldbooks");
				if (getGlobal && rebindGlobal) {
					const globals = await getGlobal();
					if (Array.isArray(globals) && globals.includes(oldName)) {
						await rebindGlobal(globals.map((b) => (b === oldName ? newName : b)));
					}
				}
				const getChat = resolveHelperFn(win, "getChatWorldbookName");
				const rebindChat = resolveHelperFn(win, "rebindChatWorldbook");
				if (getChat && rebindChat) {
					const chatBook = await getChat();
					if (chatBook === oldName) await rebindChat("current", newName);
				}
				const getChar = resolveHelperFn(win, "getCharWorldbookNames");
				const rebindChar = resolveHelperFn(win, "rebindCharWorldbooks");
				if (getChar && rebindChar) {
					const charBooks = await getChar("current");
					if (charBooks && typeof charBooks === "object") {
						const nextPrimary = charBooks.primary === oldName ? newName : charBooks.primary;
						const nextAdditional = Array.isArray(charBooks.additional)
							? charBooks.additional.map((b) => (b === oldName ? newName : b))
							: [];
						if (nextPrimary !== charBooks.primary || JSON.stringify(nextAdditional) !== JSON.stringify(charBooks.additional || [])) {
							await rebindChar("current", { primary: nextPrimary, additional: nextAdditional });
						}
					}
				}

				if (deleteWb) await deleteWb(oldName);
				return { oldName, newName, renamed: true };
			}

			case "deleteWorldbook": {
				const deleteWb = resolveHelperFn(win, "deleteWorldbook") || resolveHelperFn(win, "deleteLorebook");
				if (!deleteWb) throw new Error("deleteWorldbook is not available");
				const name = params.name || params.book || params.file;
				if (!name) throw new Error("deleteWorldbook requires name");
				const deleted = await deleteWb(name);
				return { name, deleted: Boolean(deleted) };
			}

			case "exportWorldbook": {
				const getWb = resolveHelperFn(win, "getWorldbook");
				if (!getWb) throw new Error("getWorldbook is not available");
				const name = await resolveBookParam(params);
				if (!name) throw new Error("exportWorldbook requires name/book");
				const entries = await getWb(name);
				const list = Array.isArray(entries) ? entries.map((e) => normalizeExportedEntryView(e)) : [];
				const entriesMap = {};
				for (let i = 0; i < list.length; i++) {
					const key = String(list[i] && list[i].uid !== undefined ? list[i].uid : i);
					entriesMap[key] = list[i];
				}
				return {
					name,
					entries: entriesMap,
					entryList: list,
				};
			}

			case "importWorldbook": {
				const name = params.name || params.book || params.file || (params.data && params.data.name);
				if (!name) throw new Error("importWorldbook requires name");
				let payload = params.data !== undefined ? params.data : params.entries;
				if (typeof payload === "string") {
					payload = JSON.parse(payload);
				}
				let rawEntries = [];
				if (Array.isArray(payload)) {
					rawEntries = payload;
				} else if (payload && typeof payload === "object") {
					if (Array.isArray(payload.entryList)) rawEntries = payload.entryList;
					else if (Array.isArray(payload.entries)) rawEntries = payload.entries;
					else if (payload.entries && typeof payload.entries === "object") {
						rawEntries = Object.values(payload.entries);
					}
				}
				const normalized = rawEntries.map((item) => buildNewWorldbookEntry(item));
				const createOrReplace = resolveHelperFn(win, "createOrReplaceWorldbook");
				const createWb = resolveHelperFn(win, "createWorldbook");
				const replaceWb = resolveHelperFn(win, "replaceWorldbook");
				const overwrite = parseBoolFlag(params.overwrite, true);

				if (overwrite && createOrReplace) {
					await createOrReplace(name, normalized);
				} else if (createWb) {
					const created = await createWb(name, normalized);
					if (!created && overwrite && replaceWb) {
						await replaceWb(name, normalized);
					}
				} else if (replaceWb) {
					await replaceWb(name, normalized);
				} else {
					throw new Error("createWorldbook / replaceWorldbook is not available");
				}
				return { name, count: normalized.length, imported: true };
			}

			case "wiGetTimedEffect": {
				const book = await resolveBookParam(params);
				const uid = String(params.uid ?? "");
				const effectType = String(params.effect || params.type || "sticky").toLowerCase();
				const { store } = getTimedEffectsStore();
				const effectBucket = store[effectType] && typeof store[effectType] === "object" ? store[effectType] : {};
				const key = book + ":" + uid;
				let val = effectBucket[key];
				if (val === undefined) {
					const getWb = resolveHelperFn(win, "getWorldbook");
					if (getWb && book && uid !== "") {
						const entries = await getWb(book);
						const entry = Array.isArray(entries) ? entries.find((e) => e && String(e.uid) === uid) : null;
						if (entry) {
							const configured = readWorldbookEntryField(entry, effectType);
							val = configured !== null && configured !== undefined ? Number(configured) : 0;
						}
					}
				}
				const numeric = Number.isFinite(Number(val)) ? Number(val) : 0;
				if (String(params.format || "").toLowerCase() === "boolean") {
					return numeric > 0;
				}
				return numeric;
			}

			case "wiSetTimedEffect": {
				const book = await resolveBookParam(params);
				const uid = String(params.uid ?? "");
				const effectType = String(params.effect || params.type || "sticky").toLowerCase();
				const rawVal = params.value !== undefined
					? params.value
					: (params.turns !== undefined ? params.turns : params.state);
				let nextVal;
				if (rawVal === false || rawVal === "off" || rawVal === null || rawVal === 0 || rawVal === "0") {
					nextVal = 0;
				} else if (rawVal === true || rawVal === "on") {
					nextVal = 1;
				} else {
					const num = Number(rawVal);
					nextVal = Number.isFinite(num) ? Math.max(0, num) : 0;
				}
				const { store, ctx } = getTimedEffectsStore();
				if (!store[effectType] || typeof store[effectType] !== "object") {
					store[effectType] = {};
				}
				const key = book + ":" + uid;
				if (nextVal <= 0) {
					delete store[effectType][key];
				} else {
					store[effectType][key] = nextVal;
				}
				await persistMetadataIfAvailable(ctx);
				return { book, uid, effect: effectType, value: nextVal };
			}

			case "bindWorldbookToChat": {
				const rebindChat = resolveHelperFn(win, "rebindChatWorldbook");
				if (!rebindChat) throw new Error("rebindChatWorldbook is not available");
				const bookName = params.name || params.book || params.file;
				if (!bookName) throw new Error("bindWorldbookToChat requires name/book");
				await rebindChat("current", String(bookName));
				return { chatBook: String(bookName), bound: true };
			}

			case "unbindWorldbookFromChat": {
				const rebindChat = resolveHelperFn(win, "rebindChatWorldbook");
				if (!rebindChat) throw new Error("rebindChatWorldbook is not available");
				await rebindChat("current", null);
				return { chatBook: null, unbound: true };
			}

			case "bindWorldbookToCharacter": {
				const getChar = resolveHelperFn(win, "getCharWorldbookNames");
				const rebindChar = resolveHelperFn(win, "rebindCharWorldbooks");
				if (!rebindChar) throw new Error("rebindCharWorldbooks is not available");
				const bookName = params.name || params.book || params.file;
				if (!bookName) throw new Error("bindWorldbookToCharacter requires name/book");
				const charName = params.character || params.charName || "current";
				const currentRaw = getChar ? await getChar(charName) : { primary: null, additional: [] };
				const current = typeof currentRaw === "string"
					? { primary: currentRaw || null, additional: [] }
					: {
						primary: currentRaw && currentRaw.primary ? currentRaw.primary : null,
						additional: currentRaw && Array.isArray(currentRaw.additional) ? currentRaw.additional.slice() : [],
					};
				const bindType = String(params.type || "primary").toLowerCase();
				if (bindType === "additional") {
					if (!current.additional.includes(bookName)) current.additional.push(String(bookName));
				} else {
					current.primary = String(bookName);
				}
				const saved = await rebindChar(charName, current);
				return saved || current;
			}

			case "unbindWorldbookFromCharacter": {
				const getChar = resolveHelperFn(win, "getCharWorldbookNames");
				const rebindChar = resolveHelperFn(win, "rebindCharWorldbooks");
				if (!rebindChar) throw new Error("rebindCharWorldbooks is not available");
				const bookName = params.name || params.book || params.file || null;
				const charName = params.character || params.charName || "current";
				const currentRaw = getChar ? await getChar(charName) : { primary: null, additional: [] };
				const current = typeof currentRaw === "string"
					? { primary: currentRaw || null, additional: [] }
					: {
						primary: currentRaw && currentRaw.primary ? currentRaw.primary : null,
						additional: currentRaw && Array.isArray(currentRaw.additional) ? currentRaw.additional.slice() : [],
					};
				const bindType = String(params.type || "all").toLowerCase();
				if (bindType === "primary" || bindType === "all") {
					if (!bookName || current.primary === bookName) current.primary = null;
				}
				if (bindType === "additional" || bindType === "all") {
					current.additional = bookName
						? current.additional.filter((b) => b !== bookName)
						: [];
				}
				const saved = await rebindChar(charName, current);
				return saved || current;
			}

			default:
				throw new Error("Unsupported worldbook action: " + String(action));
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
	if (opts.forwardEvents !== false) subscribeForwardedEvents();

	const contextBridgeFacade = {
		__dshLwbMock: true,
		getContextSnapshot,
		registerIframe,
		unregisterIframe,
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
		for (let i = 0; i < eventUnsubscribers.length; i++) {
			try { eventUnsubscribers[i](); } catch (_) {}
		}
		eventUnsubscribers.length = 0;
		iframeRegistry.clear();
		globalPreReadyQueue.length = 0;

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

// ============================================================================
// Iframe Client-side API (installLwbIframeClientApi)
// ============================================================================

export function installLwbIframeClientApi(frameWin, options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	if (!frameWin || typeof frameWin !== "object") {
		return {
			installed: false,
			uninstall() {},
			dispose() {},
		};
	}

	const existing = clientApiInstances.get(frameWin);
	if (existing && opts.reinstall !== true) {
		return existing;
	}
	if (existing && typeof existing.uninstall === "function") {
		try { existing.uninstall(); } catch (_) {}
	}

	const parentWin = opts.parent || frameWin.parent || null;
	const commandTimeoutMs = Number.isFinite(Number(opts.commandTimeoutMs))
		? Number(opts.commandTimeoutMs)
		: DEFAULT_COMMAND_TIMEOUT_MS;
	const generateTimeoutMs = Number.isFinite(Number(opts.generateTimeoutMs))
		? Number(opts.generateTimeoutMs)
		: DEFAULT_GENERATE_TIMEOUT_MS;

	let disposed = false;
	let reqSeq = 0;
	const pendingCommands = new Map();
	const pendingGenerates = new Map();
	const pendingWorldbook = new Map();
	let createdAvatarStyleEl = null;

	function nextId(prefix) {
		reqSeq++;
		return prefix + "_" + Date.now().toString(36) + "_" + reqSeq;
	}

	function postToParent(payload) {
		if (!parentWin || typeof parentWin.postMessage !== "function") {
			throw new Error("Parent window postMessage is not available");
		}
		parentWin.postMessage(payload, "*");
	}

	function STscript(command) {
		return new Promise((resolve, reject) => {
			if (disposed) {
				reject(new Error("Iframe bridge has been uninstalled"));
				return;
			}
			const id = nextId("xb_cmd");
			const timer = setTimeout(() => {
				if (pendingCommands.delete(id)) {
					reject(new Error("STscript command timed out after " + commandTimeoutMs + "ms"));
				}
			}, commandTimeoutMs);
			pendingCommands.set(id, { resolve, reject, timer });
			try {
				postToParent({ type: "runCommand", id, command: String(command ?? "") });
			} catch (err) {
				clearTimeout(timer);
				pendingCommands.delete(id);
				reject(err);
			}
		});
	}
	STscript.__dshLwbMock = true;

	function callGenerate(rawOptions = {}) {
		return new Promise((resolve, reject) => {
			if (disposed) {
				reject(new Error("Iframe bridge has been uninstalled"));
				return;
			}
			const genOpts = rawOptions && typeof rawOptions === "object"
				? Object.assign({}, rawOptions)
				: { prompt: String(rawOptions ?? "") };
			const id = nextId("xb_gen");

			let onStart = typeof genOpts.onStart === "function" ? genOpts.onStart : null;
			let onChunk = typeof genOpts.onChunk === "function" ? genOpts.onChunk : null;
			let onComplete = typeof genOpts.onComplete === "function" ? genOpts.onComplete : null;
			let onError = typeof genOpts.onError === "function" ? genOpts.onError : null;
			let streaming = Boolean(genOpts.streaming || genOpts.stream || genOpts.should_stream);

			if (genOpts.streaming && typeof genOpts.streaming === "object") {
				if (typeof genOpts.streaming.onStart === "function") onStart = genOpts.streaming.onStart;
				if (typeof genOpts.streaming.onChunk === "function") onChunk = genOpts.streaming.onChunk;
				if (typeof genOpts.streaming.onComplete === "function") onComplete = genOpts.streaming.onComplete;
				if (typeof genOpts.streaming.onError === "function") onError = genOpts.streaming.onError;
				streaming = true;
			}

			const serializableOpts = {};
			for (const [k, v] of Object.entries(genOpts)) {
				if (typeof v === "function") continue;
				if (k === "streaming") continue;
				serializableOpts[k] = v;
			}
			if (streaming) serializableOpts.streaming = true;

			const timer = setTimeout(() => {
				if (pendingGenerates.delete(id)) {
					const err = new Error("callGenerate timed out after " + generateTimeoutMs + "ms");
					if (onError) {
						try { onError(err); } catch (_) {}
					}
					reject(err);
				}
			}, generateTimeoutMs);

			pendingGenerates.set(id, {
				resolve,
				reject,
				timer,
				onStart,
				onChunk,
				onComplete,
				onError,
			});

			try {
				postToParent({ type: "generateRequest", id, options: serializableOpts });
			} catch (err) {
				clearTimeout(timer);
				pendingGenerates.delete(id);
				reject(err);
			}
		});
	}
	callGenerate.__dshLwbMock = true;

	function applyAvatarCss(urls) {
		const userUrl = urls && urls.user ? String(urls.user) : "";
		const charUrl = urls && urls.char ? String(urls.char) : "";
		const userCssVal = userUrl ? 'url("' + escapeCssUrl(userUrl) + '")' : "none";
		const charCssVal = charUrl ? 'url("' + escapeCssUrl(charUrl) + '")' : "none";

		const doc = frameWin.document;
		if (!doc) return;

		if (doc.documentElement && doc.documentElement.style && typeof doc.documentElement.style.setProperty === "function") {
			doc.documentElement.style.setProperty("--xb-user-avatar", userCssVal);
			doc.documentElement.style.setProperty("--xb-char-avatar", charCssVal);
		}

		if (typeof doc.createElement === "function") {
			let styleEl = typeof doc.getElementById === "function" ? doc.getElementById("xb-avatar-style") : null;
			if (!styleEl) {
				styleEl = doc.createElement("style");
				styleEl.id = "xb-avatar-style";
				const parentNode = doc.head || doc.documentElement || doc.body;
				if (parentNode && typeof parentNode.appendChild === "function") {
					parentNode.appendChild(styleEl);
					createdAvatarStyleEl = styleEl;
				}
			}
			styleEl.textContent = [
				":root {",
				"  --xb-user-avatar: " + userCssVal + ";",
				"  --xb-char-avatar: " + charCssVal + ";",
				"}",
				".xb-avatar { background-size: cover; background-position: center; background-repeat: no-repeat; }",
				".xb-user-avatar { background-image: var(--xb-user-avatar); }",
				".xb-char-avatar { background-image: var(--xb-char-avatar); }",
			].join("\n");
		}
	}

	function updateTemplateVariables(vars) {
		if (!vars || typeof vars !== "object") return 0;
		const doc = frameWin.document;
		let updatedCount = 0;

		if (doc && typeof doc.querySelectorAll === "function") {
			const nodes = doc.querySelectorAll("[data-xiaobaix-var]");
			for (let i = 0; i < nodes.length; i++) {
				const node = nodes[i];
				if (!node) continue;
				const varName = typeof node.getAttribute === "function"
					? node.getAttribute("data-xiaobaix-var")
					: (node.dataset && node.dataset.xiaobaixVar);
				if (varName && Object.prototype.hasOwnProperty.call(vars, varName)) {
					const val = vars[varName];
					node.textContent = val === undefined || val === null ? "" : String(val);
					updatedCount++;
				}
			}
		}

		if (typeof frameWin.dispatchEvent === "function") {
			const EventCtor = frameWin.Event || (typeof Event !== "undefined" ? Event : null);
			const ev = EventCtor ? new EventCtor("contentUpdated") : { type: "contentUpdated" };
			try { frameWin.dispatchEvent(ev); } catch (_) {}
		}
		return updatedCount;
	}
	updateTemplateVariables.__dshLwbMock = true;

	async function loadExternalPage(url, mountId, loadOpts = {}) {
		if (!url) throw new Error("loadExternalPage requires a URL");
		const fetchFn = opts.fetch || frameWin.fetch || (typeof fetch === "function" ? fetch : null);
		if (typeof fetchFn !== "function") {
			throw new Error("fetch is not available for loadExternalPage");
		}
		const res = await fetchFn(String(url), loadOpts.fetchOptions);
		if (!res || (res.ok === false)) {
			throw new Error("Failed to load external page (" + (res ? res.status : "network error") + "): " + url);
		}
		const rawHtml = await res.text();
		const snippet = loadOpts.injectBridge === false ? "" : buildLwbIframeInlineSnippet({ wrapScriptTag: true });
		let preparedHtml = rawHtml;
		if (snippet) {
			if (/<\/head>/i.test(preparedHtml)) {
				preparedHtml = preparedHtml.replace(/<\/head>/i, snippet + "</head>");
			} else if (/<head[^>]*>/i.test(preparedHtml)) {
				preparedHtml = preparedHtml.replace(/<head([^>]*)>/i, "<head$1>" + snippet);
			} else {
				preparedHtml = snippet + preparedHtml;
			}
		}

		const doc = frameWin.document;
		if (!doc) return preparedHtml;
		const mountEl = typeof mountId === "string"
			? (typeof doc.getElementById === "function" ? doc.getElementById(mountId) : null)
			: mountId;
		if (!mountEl) {
			throw new Error("Mount target not found: " + String(mountId));
		}

		if (loadOpts.mode === "inline") {
			mountEl.innerHTML = preparedHtml;
			return mountEl;
		}

		const subIframe = doc.createElement("iframe");
		if (subIframe.classList && typeof subIframe.classList.add === "function") {
			subIframe.classList.add("xiaobaix-iframe");
		} else {
			subIframe.className = "xiaobaix-iframe";
		}
		subIframe.srcdoc = preparedHtml;
		if (loadOpts.sandbox !== undefined) {
			subIframe.setAttribute?.("sandbox", String(loadOpts.sandbox));
		}
		if (loadOpts.append !== true) {
			mountEl.innerHTML = "";
		}
		mountEl.appendChild(subIframe);
		return subIframe;
	}
	loadExternalPage.__dshLwbMock = true;

	function measureHeight() {
		const doc = frameWin.document;
		if (!doc) return 0;
		const body = doc.body;
		const html = doc.documentElement;
		return Math.max(
			body ? (body.scrollHeight || body.offsetHeight || 0) : 0,
			html ? (html.scrollHeight || html.offsetHeight || 0) : 0
		);
	}

	function onFrameMessage(event) {
		if (disposed || !event) return;
		const data = event.data;
		if (!data || typeof data !== "object") return;

		if (data.type === "VARIABLE_UPDATE") {
			const vars = data.variables || data.vars || data;
			updateTemplateVariables(vars);
			return;
		}

		if (data.source !== XIAOBAIX_HOST_SOURCE) return;

		if (data.type === "commandResult" || data.type === "commandError") {
			const pending = pendingCommands.get(data.id);
			if (!pending) return;
			pendingCommands.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "commandResult") pending.resolve(data.result);
			else pending.reject(new Error(data.error || "Command failed"));
			return;
		}

		if (
			data.type === "generateStreamStart" ||
			data.type === "generateStreamChunk" ||
			data.type === "generateStreamComplete" ||
			data.type === "generateStreamError" ||
			data.type === "generateResult" ||
			data.type === "generateError"
		) {
			const pending = pendingGenerates.get(data.id);
			if (!pending) return;
			if (data.type === "generateStreamStart") {
				if (pending.onStart) {
					try { pending.onStart({ id: data.id }); } catch (_) {}
				}
				return;
			}
			if (data.type === "generateStreamChunk") {
				if (pending.onChunk) {
					try { pending.onChunk(data.chunk, data.accumulated); } catch (_) {}
				}
				return;
			}
			pendingGenerates.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "generateStreamComplete" || data.type === "generateResult") {
				if (pending.onComplete) {
					try { pending.onComplete(data.result); } catch (_) {}
				}
				pending.resolve(data.result);
			} else {
				const err = new Error(data.error || "Generation failed");
				if (pending.onError) {
					try { pending.onError(err); } catch (_) {}
				}
				pending.reject(err);
			}
			return;
		}

		if (data.type === "worldbookResult" || data.type === "worldbookError") {
			const pending = pendingWorldbook.get(data.id);
			if (!pending) return;
			pendingWorldbook.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "worldbookResult") pending.resolve(data.result);
			else pending.reject(new Error(data.error || "Worldbook request failed"));
			return;
		}

		if (data.type === "avatars") {
			applyAvatarCss(data.urls || {});
			return;
		}

		if (data.type === "probe") {
			try {
				postToParent({ height: measureHeight(), force: true });
			} catch (_) {}
		}
	}

	if (typeof frameWin.addEventListener === "function") {
		frameWin.addEventListener("message", onFrameMessage);
	}

	frameWin.STscript = STscript;
	frameWin.stscript = STscript;
	frameWin.callGenerate = callGenerate;
	frameWin.CallGenerate = callGenerate;
	frameWin.__xb_callGenerate_loaded = true;
	frameWin.updateTemplateVariables = updateTemplateVariables;
	frameWin.loadExternalPage = loadExternalPage;

	if (opts.requestAvatars !== false && parentWin && typeof parentWin.postMessage === "function") {
		try { postToParent({ type: "getAvatars" }); } catch (_) {}
	}
	if (opts.sendReady === true && parentWin && typeof parentWin.postMessage === "function") {
		try { postToParent({ type: "iframe-ready" }); } catch (_) {}
	}

	function uninstall() {
		if (disposed) return;
		disposed = true;
		if (typeof frameWin.removeEventListener === "function") {
			try { frameWin.removeEventListener("message", onFrameMessage); } catch (_) {}
		}
		for (const pending of pendingCommands.values()) {
			clearTimeout(pending.timer);
		}
		pendingCommands.clear();
		for (const pending of pendingGenerates.values()) {
			clearTimeout(pending.timer);
		}
		pendingGenerates.clear();
		for (const pending of pendingWorldbook.values()) {
			clearTimeout(pending.timer);
		}
		pendingWorldbook.clear();

		if (createdAvatarStyleEl && createdAvatarStyleEl.parentNode && typeof createdAvatarStyleEl.parentNode.removeChild === "function") {
			try { createdAvatarStyleEl.parentNode.removeChild(createdAvatarStyleEl); } catch (_) {}
			createdAvatarStyleEl = null;
		}

		if (frameWin.STscript === STscript) delete frameWin.STscript;
		if (frameWin.stscript === STscript) delete frameWin.stscript;
		if (frameWin.callGenerate === callGenerate) delete frameWin.callGenerate;
		if (frameWin.CallGenerate === callGenerate) delete frameWin.CallGenerate;
		if (frameWin.__xb_callGenerate_loaded === true) delete frameWin.__xb_callGenerate_loaded;
		if (frameWin.updateTemplateVariables === updateTemplateVariables) delete frameWin.updateTemplateVariables;
		if (frameWin.loadExternalPage === loadExternalPage) delete frameWin.loadExternalPage;

		if (clientApiInstances.get(frameWin) === controller) {
			clientApiInstances.delete(frameWin);
		}
	}

	const controller = {
		__dshLwbMock: true,
		installed: true,
		STscript,
		callGenerate,
		updateTemplateVariables,
		loadExternalPage,
		applyAvatarCss,
		uninstall,
		dispose: uninstall,
	};

	clientApiInstances.set(frameWin, controller);
	return controller;
}

// ============================================================================
// Self-contained inline snippet builder for iframe srcdoc injection
// ============================================================================

export function buildLwbIframeInlineSnippet(options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	const commandTimeoutMs = Number.isFinite(Number(opts.commandTimeoutMs))
		? Number(opts.commandTimeoutMs)
		: DEFAULT_COMMAND_TIMEOUT_MS;
	const generateTimeoutMs = Number.isFinite(Number(opts.generateTimeoutMs))
		? Number(opts.generateTimeoutMs)
		: DEFAULT_GENERATE_TIMEOUT_MS;
	const requestAvatars = opts.requestAvatars !== false;
	const sendReady = opts.sendReady !== false;

	const jsBody = `(function () {
  if (window.__xb_callGenerate_loaded && window.STscript && window.updateTemplateVariables) return;
  var HOST_SOURCE = ${JSON.stringify(XIAOBAIX_HOST_SOURCE)};
  var CMD_TIMEOUT = ${commandTimeoutMs};
  var GEN_TIMEOUT = ${generateTimeoutMs};
  var seq = 0;
  var pendingCmd = Object.create(null);
  var pendingGen = Object.create(null);

  function nextId(prefix) {
    seq += 1;
    return prefix + "_" + Date.now().toString(36) + "_" + seq;
  }

  function postParent(msg) {
    if (!window.parent || typeof window.parent.postMessage !== "function") {
      throw new Error("Parent window postMessage is unavailable");
    }
    window.parent.postMessage(msg, "*");
  }

  function escapeUrl(url) {
    return String(url || "").replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"').replace(/\\r|\\n/g, "");
  }

  function applyAvatarCss(urls) {
    var u = urls && urls.user ? String(urls.user) : "";
    var c = urls && urls.char ? String(urls.char) : "";
    var uVal = u ? 'url("' + escapeUrl(u) + '")' : "none";
    var cVal = c ? 'url("' + escapeUrl(c) + '")' : "none";
    if (document.documentElement && document.documentElement.style) {
      document.documentElement.style.setProperty("--xb-user-avatar", uVal);
      document.documentElement.style.setProperty("--xb-char-avatar", cVal);
    }
    var styleEl = document.getElementById("xb-avatar-style");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "xb-avatar-style";
      (document.head || document.documentElement || document.body).appendChild(styleEl);
    }
    styleEl.textContent =
      ":root { --xb-user-avatar: " + uVal + "; --xb-char-avatar: " + cVal + "; }\\n" +
      ".xb-avatar { background-size: cover; background-position: center; background-repeat: no-repeat; }\\n" +
      ".xb-user-avatar { background-image: var(--xb-user-avatar); }\\n" +
      ".xb-char-avatar { background-image: var(--xb-char-avatar); }";
  }

  function STscript(command) {
    return new Promise(function (resolve, reject) {
      var id = nextId("xb_cmd");
      var timer = setTimeout(function () {
        if (pendingCmd[id]) {
          delete pendingCmd[id];
          reject(new Error("STscript command timed out"));
        }
      }, CMD_TIMEOUT);
      pendingCmd[id] = { resolve: resolve, reject: reject, timer: timer };
      try {
        postParent({ type: "runCommand", id: id, command: String(command == null ? "" : command) });
      } catch (err) {
        clearTimeout(timer);
        delete pendingCmd[id];
        reject(err);
      }
    });
  }

  function callGenerate(rawOpts) {
    return new Promise(function (resolve, reject) {
      var o = rawOpts && typeof rawOpts === "object" ? Object.assign({}, rawOpts) : { prompt: String(rawOpts == null ? "" : rawOpts) };
      var id = nextId("xb_gen");
      var onStart = typeof o.onStart === "function" ? o.onStart : null;
      var onChunk = typeof o.onChunk === "function" ? o.onChunk : null;
      var onComplete = typeof o.onComplete === "function" ? o.onComplete : null;
      var onError = typeof o.onError === "function" ? o.onError : null;
      var streaming = Boolean(o.streaming || o.stream || o.should_stream);
      if (o.streaming && typeof o.streaming === "object") {
        if (typeof o.streaming.onStart === "function") onStart = o.streaming.onStart;
        if (typeof o.streaming.onChunk === "function") onChunk = o.streaming.onChunk;
        if (typeof o.streaming.onComplete === "function") onComplete = o.streaming.onComplete;
        if (typeof o.streaming.onError === "function") onError = o.streaming.onError;
        streaming = true;
      }
      var clean = {};
      var keys = Object.keys(o);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k === "streaming" || typeof o[k] === "function") continue;
        clean[k] = o[k];
      }
      if (streaming) clean.streaming = true;
      var timer = setTimeout(function () {
        if (pendingGen[id]) {
          delete pendingGen[id];
          var err = new Error("callGenerate timed out");
          if (onError) { try { onError(err); } catch (_) {} }
          reject(err);
        }
      }, GEN_TIMEOUT);
      pendingGen[id] = { resolve: resolve, reject: reject, timer: timer, onStart: onStart, onChunk: onChunk, onComplete: onComplete, onError: onError };
      try {
        postParent({ type: "generateRequest", id: id, options: clean });
      } catch (err) {
        clearTimeout(timer);
        delete pendingGen[id];
        reject(err);
      }
    });
  }

  function updateTemplateVariables(vars) {
    if (!vars || typeof vars !== "object") return 0;
    var count = 0;
    var nodes = document.querySelectorAll("[data-xiaobaix-var]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-xiaobaix-var");
      if (key && Object.prototype.hasOwnProperty.call(vars, key)) {
        var val = vars[key];
        nodes[i].textContent = val == null ? "" : String(val);
        count += 1;
      }
    }
    try { window.dispatchEvent(new Event("contentUpdated")); } catch (_) {}
    return count;
  }

  function loadExternalPage(url, mountId, loadOpts) {
    var cfg = loadOpts && typeof loadOpts === "object" ? loadOpts : {};
    return fetch(String(url), cfg.fetchOptions).then(function (res) {
      if (!res.ok) throw new Error("Failed to load external page: " + res.status);
      return res.text();
    }).then(function (html) {
      var mountEl = typeof mountId === "string" ? document.getElementById(mountId) : mountId;
      if (!mountEl) throw new Error("Mount target not found: " + String(mountId));
      if (cfg.mode === "inline") {
        mountEl.innerHTML = html;
        return mountEl;
      }
      var frame = document.createElement("iframe");
      frame.className = "xiaobaix-iframe";
      frame.srcdoc = html;
      if (cfg.append !== true) mountEl.innerHTML = "";
      mountEl.appendChild(frame);
      return frame;
    });
  }

  window.addEventListener("message", function (event) {
    var d = event && event.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "VARIABLE_UPDATE") {
      updateTemplateVariables(d.variables || d.vars || d);
      return;
    }
    if (d.source !== HOST_SOURCE) return;
    if (d.type === "commandResult" || d.type === "commandError") {
      var c = pendingCmd[d.id];
      if (!c) return;
      delete pendingCmd[d.id];
      clearTimeout(c.timer);
      if (d.type === "commandResult") c.resolve(d.result);
      else c.reject(new Error(d.error || "Command failed"));
      return;
    }
    if (d.type === "generateStreamStart" || d.type === "generateStreamChunk" || d.type === "generateStreamComplete" || d.type === "generateStreamError" || d.type === "generateResult" || d.type === "generateError") {
      var g = pendingGen[d.id];
      if (!g) return;
      if (d.type === "generateStreamStart") { if (g.onStart) try { g.onStart({ id: d.id }); } catch (_) {} return; }
      if (d.type === "generateStreamChunk") { if (g.onChunk) try { g.onChunk(d.chunk, d.accumulated); } catch (_) {} return; }
      delete pendingGen[d.id];
      clearTimeout(g.timer);
      if (d.type === "generateStreamComplete" || d.type === "generateResult") {
        if (g.onComplete) try { g.onComplete(d.result); } catch (_) {}
        g.resolve(d.result);
      } else {
        var err = new Error(d.error || "Generation failed");
        if (g.onError) try { g.onError(err); } catch (_) {}
        g.reject(err);
      }
      return;
    }
    if (d.type === "avatars") {
      applyAvatarCss(d.urls || {});
      return;
    }
    if (d.type === "probe") {
      var h = Math.max(
        document.body ? (document.body.scrollHeight || document.body.offsetHeight || 0) : 0,
        document.documentElement ? (document.documentElement.scrollHeight || document.documentElement.offsetHeight || 0) : 0
      );
      try { postParent({ height: h, force: true }); } catch (_) {}
    }
  });

  window.STscript = STscript;
  window.stscript = STscript;
  window.callGenerate = callGenerate;
  window.CallGenerate = callGenerate;
  window.__xb_callGenerate_loaded = true;
  window.updateTemplateVariables = updateTemplateVariables;
  window.loadExternalPage = loadExternalPage;
  ${requestAvatars ? 'try { postParent({ type: "getAvatars" }); } catch (_) {}' : ""}
  ${sendReady ? 'try { postParent({ type: "iframe-ready" }); } catch (_) {}' : ""}
})();`;

	if (opts.wrapScriptTag === false) {
		return jsBody;
	}
	return "<script>\n" + jsBody + "\n</script>";
}
