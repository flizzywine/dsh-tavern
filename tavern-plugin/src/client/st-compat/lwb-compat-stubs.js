// Clean-Room LittleWhiteBox (LWB) M6: media bridges, core detection stubs,
// extension settings defaults, event/log/cache/cleanup utilities, and harmless sub-app stubs.
// 100% independently implemented against public contracts; yields to external full plugins.

const DEFAULT_ST_EVENTS = Object.freeze({
	MESSAGE_SENT: "MESSAGE_SENT",
	MESSAGE_RECEIVED: "MESSAGE_RECEIVED",
	MESSAGE_UPDATED: "MESSAGE_UPDATED",
	MESSAGE_SWIPED: "MESSAGE_SWIPED",
	MESSAGE_DELETED: "MESSAGE_DELETED",
	MESSAGE_EDITED: "MESSAGE_EDITED",
	CHAT_CHANGED: "CHAT_CHANGED",
	CHAT_CREATED: "CHAT_CREATED",
	CHAT_DELETED: "chat_deleted",
	GROUP_CHAT_DELETED: "group_chat_deleted",
	CHARACTER_PAGE_LOADED: "CHARACTER_PAGE_LOADED",
	GENERATION_STARTED: "GENERATION_STARTED",
	GENERATION_STOPPED: "GENERATION_STOPPED",
	GENERATION_ENDED: "GENERATION_ENDED",
	USER_MESSAGE_RENDERED: "user_message_rendered",
	CHARACTER_MESSAGE_RENDERED: "character_message_rendered",
	APP_READY: "app_ready",
	SETTINGS_UPDATED: "settings_updated",
	EXTENSION_SETTINGS_LOADED: "extension_settings_loaded",
});

export const DEFAULT_LWB_EXTENSION_SETTINGS = Object.freeze({
	enabled: true,
	renderEnabled: true,
	variablesMode: "state2",
	tasks: Object.freeze({
		enabled: true,
		globalTasks: Object.freeze([]),
	}),
	variablesCore: Object.freeze({
		enabled: true,
	}),
	templateEditor: Object.freeze({
		enabled: true,
	}),
	audio: Object.freeze({
		enabled: true,
	}),
	drawProvider: "",
	ttsProvider: "",
});

const LOG_LEVELS = Object.freeze({
	debug: 10,
	info: 20,
	warn: 30,
	error: 40,
	silent: 100,
});

function isPlainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneDefaultValue(value) {
	if (Array.isArray(value)) return value.map(cloneDefaultValue);
	if (isPlainObject(value)) {
		const out = {};
		for (const key of Object.keys(value)) {
			out[key] = cloneDefaultValue(value[key]);
		}
		return out;
	}
	return value;
}

function fillMissingDefaults(target, defaults) {
	if (!isPlainObject(target) || !isPlainObject(defaults)) return target;
	for (const key of Object.keys(defaults)) {
		const defaultVal = defaults[key];
		if (target[key] === undefined) {
			target[key] = cloneDefaultValue(defaultVal);
		} else if (isPlainObject(target[key]) && isPlainObject(defaultVal)) {
			fillMissingDefaults(target[key], defaultVal);
		}
	}
	return target;
}

/**
 * Checks whether a property on targetWindow is already occupied by an external
 * (non-DSH-mock) LittleWhiteBox plugin or implementation.
 */
export function isOccupiedByExternalPlugin(targetWindow, propName) {
	if (!targetWindow || typeof targetWindow !== "object") return false;
	const existing = targetWindow[propName];
	if (existing === undefined || existing === null) return false;
	return existing.__dshLwbMock !== true;
}

function tagMock(value) {
	if (value && (typeof value === "object" || typeof value === "function")) {
		try {
			value.__dshLwbMock = true;
		} catch (_) {
			// Ignore frozen/non-extensible values
		}
	}
	return value;
}

function getStContext(win) {
	if (!win || !win.SillyTavern || typeof win.SillyTavern.getContext !== "function") {
		return null;
	}
	try {
		const ctx = win.SillyTavern.getContext();
		return ctx && typeof ctx === "object" ? ctx : null;
	} catch (_) {
		return null;
	}
}

function resolveStEvents(win) {
	const ctx = getStContext(win);
	const compatEvents = win && win.__dshStCompat && win.__dshStCompat.events;
	const ctxEvents = ctx && ctx.event_types;
	return Object.assign({}, DEFAULT_ST_EVENTS, compatEvents || null, ctxEvents || null);
}

/**
 * Ensures SillyTavern.getContext().extensionSettings.LittleWhiteBox exists and has
 * all required default fields while preserving any existing user/plugin fields.
 */
export function ensureLwbExtensionSettings(win, options = {}) {
	const ctx = getStContext(win);
	if (!ctx) return null;
	if (!isPlainObject(ctx.extensionSettings)) {
		ctx.extensionSettings = {};
	}
	if (!isPlainObject(ctx.extensionSettings.LittleWhiteBox)) {
		ctx.extensionSettings.LittleWhiteBox = {};
	}
	const settings = ctx.extensionSettings.LittleWhiteBox;
	if (typeof options.enabled === "boolean" && settings.enabled === undefined) {
		settings.enabled = options.enabled;
	}
	fillMissingDefaults(settings, DEFAULT_LWB_EXTENSION_SETTINGS);
	if (isPlainObject(options.extensionSettingsDefaults)) {
		fillMissingDefaults(settings, options.extensionSettingsDefaults);
	}
	return settings;
}

function createContextSnapshot(win, overrides = {}) {
	const ctx = getStContext(win) || {};
	const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
	const totalMessages = chat.length;
	const msgIndex = typeof overrides.msgIndex === "number"
		? overrides.msgIndex
		: (totalMessages > 0 ? totalMessages - 1 : -1);
	const currentMsg = msgIndex >= 0 && msgIndex < totalMessages ? chat[msgIndex] : null;
	const swipes = currentMsg && Array.isArray(currentMsg.swipes) ? currentMsg.swipes : null;
	const swipeId = typeof overrides.swipeId === "number"
		? overrides.swipeId
		: (currentMsg && typeof currentMsg.swipe_id === "number" ? currentMsg.swipe_id : 0);
	const totalSwipes = typeof overrides.totalSwipes === "number"
		? overrides.totalSwipes
		: (swipes ? swipes.length : (currentMsg ? 1 : 0));

	return {
		chatId: ctx.chatId ?? ctx.chat_id ?? "",
		characterId: ctx.characterId ?? ctx.this_chid ?? null,
		characterName: ctx.name2 ?? "",
		userName: ctx.name1 ?? "",
		userPersona: ctx.userPersona ?? (ctx.powerUserSettings && ctx.powerUserSettings.persona_description) ?? "",
		userAvatar: ctx.user_avatar ?? "",
		msgIndex,
		swipeId,
		totalSwipes,
		totalMessages,
		isGroupChat: Boolean(ctx.groupId),
		groupId: ctx.groupId ?? null,
	};
}

function createLittleWhiteBoxFacade(win, opts) {
	const contextBridge = tagMock({
		getContext() {
			return getStContext(win) || {};
		},
		getSnapshot(overrides) {
			return createContextSnapshot(win, overrides);
		},
		isReady() {
			return Boolean(getStContext(win));
		},
	});

	async function assemblePrompt(promptOptions = {}) {
		const req = isPlainObject(promptOptions) ? promptOptions : {};
		if (typeof opts.assemblePrompt === "function") {
			return await opts.assemblePrompt(req);
		}
		const ctx = getStContext(win) || {};
		const messages = [];
		const systemText = req.systemPrompt ?? ctx.mainPrompt ?? "";
		if (typeof systemText === "string" && systemText.trim()) {
			messages.push({ role: "system", content: systemText });
		}
		if (Array.isArray(req.messages)) {
			for (const entry of req.messages) {
				if (entry && typeof entry === "object" && entry.content !== undefined) {
					messages.push({
						role: String(entry.role || "user"),
						content: String(entry.content),
					});
				}
			}
		} else if (req.includeChat !== false && Array.isArray(ctx.chat)) {
			const maxMessages = Number.isFinite(Number(req.maxMessages)) && Number(req.maxMessages) > 0
				? Number(req.maxMessages)
				: ctx.chat.length;
			const slice = ctx.chat.slice(-maxMessages);
			for (const msg of slice) {
				if (!msg || typeof msg !== "object") continue;
				const text = msg.mes ?? msg.content ?? "";
				if (!String(text).trim()) continue;
				messages.push({
					role: msg.is_user ? "user" : (msg.is_system ? "system" : "assistant"),
					content: String(text),
				});
			}
		}
		if (typeof req.prompt === "string" && req.prompt.length > 0) {
			messages.push({
				role: String(req.role || "user"),
				content: req.prompt,
			});
		}
		const prompt = messages.map((m) => `${m.role}: ${m.content}`).join("\n");
		return {
			ok: true,
			messages,
			prompt,
			source: "dsh-lwb-mock",
		};
	}

	return tagMock({
		contextBridge,
		assemblePrompt,
	});
}

function createXbEventCenter(win) {
	const events = resolveStEvents(win);
	const listeners = new Map();
	const hostBindings = new Map();

	function normalizeEventName(name) {
		if (typeof name !== "string") return "";
		const trimmed = name.trim();
		if (!trimmed) return "";
		if (Object.prototype.hasOwnProperty.call(events, trimmed) && typeof events[trimmed] === "string") {
			return events[trimmed];
		}
		return trimmed;
	}

	function attachHostForwarder(canonicalEvent) {
		if (hostBindings.has(canonicalEvent)) return;
		const ctx = getStContext(win);
		const eventSource = (ctx && ctx.eventSource) || (win && win.eventSource) || null;
		const forwarder = (...args) => {
			emit(canonicalEvent, ...args);
		};

		if (eventSource && typeof eventSource.on === "function") {
			eventSource.on(canonicalEvent, forwarder);
			hostBindings.set(canonicalEvent, () => {
				try {
					if (typeof eventSource.removeListener === "function") {
						eventSource.removeListener(canonicalEvent, forwarder);
					} else if (typeof eventSource.off === "function") {
						eventSource.off(canonicalEvent, forwarder);
					}
				} catch (_) {}
			});
			return;
		}
		if (win && typeof win.eventOn === "function") {
			const maybeUnsub = win.eventOn(canonicalEvent, forwarder);
			hostBindings.set(canonicalEvent, () => {
				try {
					if (typeof maybeUnsub === "function") {
						maybeUnsub();
					} else if (typeof win.eventRemoveListener === "function") {
						win.eventRemoveListener(canonicalEvent, forwarder);
					}
				} catch (_) {}
			});
		}
	}

	function detachHostForwarder(canonicalEvent) {
		const unsub = hostBindings.get(canonicalEvent);
		if (!unsub) return;
		hostBindings.delete(canonicalEvent);
		try {
			unsub();
		} catch (_) {}
	}

	function on(eventName, handler) {
		const canonical = normalizeEventName(eventName);
		if (!canonical || typeof handler !== "function") return () => {};
		let set = listeners.get(canonical);
		if (!set) {
			set = new Set();
			listeners.set(canonical, set);
		}
		set.add(handler);
		attachHostForwarder(canonical);
		return () => off(canonical, handler);
	}

	function once(eventName, handler) {
		if (typeof handler !== "function") return () => {};
		const canonical = normalizeEventName(eventName);
		if (!canonical) return () => {};
		const wrapper = (...args) => {
			off(canonical, wrapper);
			handler(...args);
		};
		wrapper.__originalHandler = handler;
		return on(canonical, wrapper);
	}

	function off(eventName, handler) {
		const canonical = normalizeEventName(eventName);
		if (!canonical) return;
		const set = listeners.get(canonical);
		if (!set) return;
		if (typeof handler !== "function") {
			listeners.delete(canonical);
			detachHostForwarder(canonical);
			return;
		}
		set.delete(handler);
		for (const fn of Array.from(set)) {
			if (fn && fn.__originalHandler === handler) {
				set.delete(fn);
			}
		}
		if (set.size === 0) {
			listeners.delete(canonical);
			detachHostForwarder(canonical);
		}
	}

	function emit(eventName, ...args) {
		const canonical = normalizeEventName(eventName);
		if (!canonical) return 0;
		const set = listeners.get(canonical);
		if (!set || set.size === 0) return 0;
		const snapshot = Array.from(set);
		let invoked = 0;
		for (const fn of snapshot) {
			try {
				fn(...args);
				invoked += 1;
			} catch (_) {
				// Isolate listener errors
			}
		}
		return invoked;
	}

	function clear(eventName) {
		if (eventName !== undefined && eventName !== null && eventName !== "") {
			const canonical = normalizeEventName(eventName);
			listeners.delete(canonical);
			detachHostForwarder(canonical);
			return;
		}
		listeners.clear();
		for (const key of Array.from(hostBindings.keys())) {
			detachHostForwarder(key);
		}
	}

	return tagMock({
		events,
		on,
		once,
		off,
		emit,
		clear,
	});
}

function createXbLog(opts) {
	const sink = opts.logger && typeof opts.logger === "object" ? opts.logger : console;
	const prefix = typeof opts.logPrefix === "string" ? opts.logPrefix : "[LittleWhiteBox]";
	let currentLevel = typeof opts.logLevel === "string" && LOG_LEVELS[opts.logLevel] !== undefined
		? opts.logLevel
		: "info";

	function shouldLog(level) {
		const threshold = LOG_LEVELS[currentLevel] ?? LOG_LEVELS.info;
		const weight = LOG_LEVELS[level] ?? LOG_LEVELS.info;
		return weight >= threshold;
	}

	function write(level, args) {
		if (!shouldLog(level)) return;
		const method = typeof sink[level] === "function"
			? sink[level]
			: (typeof sink.log === "function" ? sink.log : null);
		if (!method) return;
		try {
			method.call(sink, prefix, ...args);
		} catch (_) {}
	}

	return tagMock({
		info(...args) { write("info", args); },
		warn(...args) { write("warn", args); },
		error(...args) { write("error", args); },
		debug(...args) { write("debug", args); },
		setLevel(level) {
			if (typeof level === "string" && LOG_LEVELS[level] !== undefined) {
				currentLevel = level;
			}
		},
		getLevel() {
			return currentLevel;
		},
	});
}

function createXbCacheRegistry() {
	const store = new Map();

	function pruneIfExpired(key) {
		const entry = store.get(key);
		if (!entry) return null;
		if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
			store.delete(key);
			return null;
		}
		return entry;
	}

	return tagMock({
		get(key, fallback) {
			const entry = pruneIfExpired(key);
			return entry ? entry.value : fallback;
		},
		set(key, value, ttlMs) {
			const ttl = Number(ttlMs);
			const expiresAt = Number.isFinite(ttl) && ttl > 0 ? Date.now() + ttl : null;
			store.set(key, { value, expiresAt });
			return value;
		},
		has(key) {
			return pruneIfExpired(key) !== null;
		},
		delete(key) {
			return store.delete(key);
		},
		clear() {
			store.clear();
		},
		keys() {
			const active = [];
			for (const key of Array.from(store.keys())) {
				if (pruneIfExpired(key) !== null) {
					active.push(key);
				}
			}
			return active;
		},
		get size() {
			return this.keys().length;
		},
	});
}

function createCleanupRegistry() {
	const entries = new Map();
	let anonSeq = 0;

	function registerModuleCleanup(name, fn) {
		let key = name;
		let callback = fn;
		if (typeof name === "function" && fn === undefined) {
			anonSeq += 1;
			key = `__anon_${anonSeq}`;
			callback = name;
		}
		if (typeof callback !== "function") {
			return () => {};
		}
		const normalizedKey = String(key || `__anon_${++anonSeq}`);
		entries.set(normalizedKey, callback);
		return () => {
			if (entries.get(normalizedKey) === callback) {
				entries.delete(normalizedKey);
			}
		};
	}

	function runModuleCleanups() {
		const list = Array.from(entries.entries()).reverse();
		entries.clear();
		const errors = [];
		let succeeded = 0;
		for (const [name, callback] of list) {
			try {
				callback();
				succeeded += 1;
			} catch (err) {
				errors.push({ name, error: err });
			}
		}
		return {
			total: list.length,
			succeeded,
			failed: errors.length,
			errors,
		};
	}

	tagMock(registerModuleCleanup);
	tagMock(runModuleCleanups);
	registerModuleCleanup.runModuleCleanups = runModuleCleanups;

	return { registerModuleCleanup, runModuleCleanups };
}

function createDrawBridge(win, opts) {
	function resolveBridge() {
		if (opts.draw === false) return { disabled: true, bridge: null };
		if (opts.draw && typeof opts.draw === "object" && opts.draw.enabled === false) {
			return { disabled: true, bridge: null };
		}
		if (typeof opts.draw === "function") {
			return { disabled: false, bridge: { generate: opts.draw } };
		}
		if (isPlainObject(opts.draw)) {
			return { disabled: false, bridge: opts.draw };
		}
		const hostBridge = (win && win.__dshTavernDraw) || (win && win.__dshStCompat && win.__dshStCompat.draw) || null;
		if (typeof hostBridge === "function") {
			return { disabled: false, bridge: { generate: hostBridge } };
		}
		if (isPlainObject(hostBridge)) {
			if (hostBridge.enabled === false) return { disabled: true, bridge: null };
			return { disabled: false, bridge: hostBridge };
		}
		return { disabled: false, bridge: null };
	}

	function fallbackResult(disabled, extra) {
		return Object.assign(
			{
				ok: false,
				ready: false,
				status: disabled ? "disabled" : "not_configured",
			},
			extra || null
		);
	}

	return tagMock({
		getStatus() {
			const { disabled, bridge } = resolveBridge();
			if (!bridge) return fallbackResult(disabled);
			if (typeof bridge.getStatus === "function") {
				return bridge.getStatus();
			}
			return {
				ok: true,
				ready: true,
				status: "ready",
				provider: bridge.provider || "dsh-native",
			};
		},
		async generate(req) {
			const { disabled, bridge } = resolveBridge();
			if (!bridge || typeof bridge.generate !== "function") {
				return fallbackResult(disabled);
			}
			return await bridge.generate(req);
		},
		async getPresets(presetOpts) {
			const { disabled, bridge } = resolveBridge();
			if (!bridge) {
				return fallbackResult(disabled, { presets: [] });
			}
			if (typeof bridge.getPresets === "function") {
				return await bridge.getPresets(presetOpts);
			}
			return { ok: true, ready: true, status: "ready", presets: [] };
		},
		async mountMessageImages(params = {}) {
			const { element, messageId } = isPlainObject(params) ? params : {};
			const { disabled, bridge } = resolveBridge();
			if (!bridge) {
				return fallbackResult(disabled, { mounted: 0, messageId: messageId ?? null });
			}
			if (typeof bridge.mountMessageImages === "function") {
				return await bridge.mountMessageImages({ element, messageId });
			}
			return { ok: true, ready: true, status: "ready", mounted: 0, messageId: messageId ?? null };
		},
	});
}

function createTtsBridge(win, opts) {
	function resolveBridge() {
		if (opts.tts === false) return { disabled: true, bridge: null };
		if (opts.tts && typeof opts.tts === "object" && opts.tts.enabled === false) {
			return { disabled: true, bridge: null };
		}
		if (typeof opts.tts === "function") {
			return { disabled: false, bridge: { synthesize: opts.tts, speak: opts.tts } };
		}
		if (isPlainObject(opts.tts)) {
			return { disabled: false, bridge: opts.tts };
		}
		const hostBridge = (win && win.__dshTavernTts) || (win && win.__dshStCompat && win.__dshStCompat.tts) || null;
		if (typeof hostBridge === "function") {
			return { disabled: false, bridge: { synthesize: hostBridge, speak: hostBridge } };
		}
		if (isPlainObject(hostBridge)) {
			if (hostBridge.enabled === false) return { disabled: true, bridge: null };
			return { disabled: false, bridge: hostBridge };
		}
		return { disabled: false, bridge: null };
	}

	function fallbackResult(disabled, extra) {
		return Object.assign(
			{
				ok: false,
				enabled: false,
				status: disabled ? "disabled" : "not_configured",
			},
			extra || null
		);
	}

	function createStubPlayer(disabled) {
		const statusObj = fallbackResult(disabled);
		return tagMock({
			ok: false,
			enabled: false,
			status: statusObj.status,
			async play() { return fallbackResult(disabled); },
			pause() {},
			stop() {},
			dispose() {},
			isPlaying() { return false; },
		});
	}

	return tagMock({
		isEnabled() {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) return false;
			if (typeof bridge.isEnabled === "function") {
				return Boolean(bridge.isEnabled());
			}
			return true;
		},
		async getVoices() {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) {
				return fallbackResult(disabled, { voices: [] });
			}
			if (typeof bridge.getVoices === "function") {
				return await bridge.getVoices();
			}
			return { ok: true, enabled: true, status: "ready", voices: [] };
		},
		async synthesize(text, synthOpts) {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge || typeof bridge.synthesize !== "function") {
				return fallbackResult(disabled);
			}
			return await bridge.synthesize(text, synthOpts);
		},
		async speak(text, speakOpts) {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) {
				return fallbackResult(disabled);
			}
			if (typeof bridge.speak === "function") {
				return await bridge.speak(text, speakOpts);
			}
			if (typeof bridge.synthesize === "function") {
				return await bridge.synthesize(text, speakOpts);
			}
			return fallbackResult(disabled);
		},
		async playTransient(...args) {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) {
				return fallbackResult(disabled);
			}
			if (typeof bridge.playTransient === "function") {
				return await bridge.playTransient(...args);
			}
			if (typeof bridge.speak === "function") {
				return await bridge.speak(...args);
			}
			return fallbackResult(disabled);
		},
		createPlayer(playerOpts) {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) {
				return createStubPlayer(disabled);
			}
			if (typeof bridge.createPlayer === "function") {
				return bridge.createPlayer(playerOpts);
			}
			let playing = false;
			return tagMock({
				ok: true,
				enabled: true,
				status: "ready",
				async play(text, playOpts) {
					playing = true;
					try {
						if (typeof bridge.speak === "function") {
							return await bridge.speak(text, playOpts);
						}
						if (typeof bridge.synthesize === "function") {
							return await bridge.synthesize(text, playOpts);
						}
						return { ok: true, enabled: true, status: "ready" };
					} finally {
						playing = false;
					}
				},
				pause() { playing = false; },
				stop() { playing = false; },
				dispose() { playing = false; },
				isPlaying() { return playing; },
			});
		},
		async acquirePlayback(...args) {
			const { disabled, bridge } = resolveBridge();
			if (disabled || !bridge) {
				return fallbackResult(disabled);
			}
			if (typeof bridge.acquirePlayback === "function") {
				return await bridge.acquirePlayback(...args);
			}
			return {
				ok: true,
				enabled: true,
				status: "ready",
				release() {},
			};
		},
	});
}

function createNotConfiguredDrawBackendStub(name) {
	return tagMock({
		name,
		isEnabled() { return false; },
		getStatus() { return { ok: false, ready: false, status: "not_configured" }; },
		async generate() { return { ok: false, status: "not_configured" }; },
		async getPresets() { return { ok: false, status: "not_configured", presets: [] }; },
	});
}

function createSubAppStub(name) {
	return tagMock({
		name,
		isEnabled() { return false; },
		open() {},
		close() {},
		toggle() {},
		getStatus() { return { ok: false, enabled: false, status: "not_configured" }; },
	});
}

function createSafeNoop() {
	const fn = function () {};
	return tagMock(fn);
}

/**
 * Installs LittleWhiteBox M6 compatibility stubs and media bridges onto `win`.
 * Automatically yields any global property already occupied by an external full plugin.
 */
export function installLwbCompatStubs(win, options = {}) {
	const opts = isPlainObject(options) ? options : {};
	if (!win || typeof win !== "object") {
		return {
			installed: false,
			yielded: false,
			mounted: [],
			skipped: [],
			runModuleCleanups() { return { total: 0, succeeded: 0, failed: 0, errors: [] }; },
			resetSessionState() {},
			dispose() {},
			uninstall() {},
		};
	}

	const settings = ensureLwbExtensionSettings(win, opts);
	let explicitEnabled = typeof opts.enabled === "boolean" ? opts.enabled : null;

	const isXiaobaixEnabled = tagMock(function isXiaobaixEnabled() {
		if (typeof opts.isEnabled === "function") {
			return Boolean(opts.isEnabled());
		}
		if (explicitEnabled !== null) {
			return explicitEnabled;
		}
		const liveSettings = ensureLwbExtensionSettings(win, opts);
		if (liveSettings && typeof liveSettings.enabled === "boolean") {
			return liveSettings.enabled;
		}
		return true;
	});

	function setEnabled(nextEnabled) {
		const enabled = Boolean(nextEnabled);
		explicitEnabled = enabled;
		const liveSettings = ensureLwbExtensionSettings(win, opts);
		if (liveSettings) {
			liveSettings.enabled = enabled;
		}
		if (typeof win.dispatchEvent === "function") {
			try {
				const EventCtor = win.CustomEvent || (typeof CustomEvent === "function" ? CustomEvent : null);
				if (EventCtor) {
					win.dispatchEvent(new EventCtor("xiaobaixEnabledChanged", { detail: { enabled } }));
				}
			} catch (_) {}
		}
		return enabled;
	}

	const LittleWhiteBox = createLittleWhiteBoxFacade(win, opts);
	const xbEventCenter = createXbEventCenter(win);
	const xbLog = createXbLog(opts);
	const xbCacheRegistry = createXbCacheRegistry();
	const { registerModuleCleanup, runModuleCleanups } = createCleanupRegistry();
	const xiaobaixDraw = createDrawBridge(win, opts);
	const xiaobaixTts = createTtsBridge(win, opts);

	const renderHtmlInIframe = tagMock(function renderHtmlInIframe(...args) {
		if (typeof opts.renderHtmlInIframe === "function") {
			return opts.renderHtmlInIframe(...args);
		}
		return { ok: true, rendered: false, noop: true };
	});

	const processExistingMessages = tagMock(function processExistingMessages(...args) {
		if (typeof opts.processExistingMessages === "function") {
			return opts.processExistingMessages(...args);
		}
		return { ok: true, processed: 0, noop: true };
	});

	const xiaobaixGenerateInterceptor = tagMock(function xiaobaixGenerateInterceptor(...args) {
		if (typeof opts.generateInterceptor === "function") {
			return opts.generateInterceptor(...args);
		}
		return undefined;
	});

	const entriesToMount = [
		// Core detection & facade
		["isXiaobaixEnabled", isXiaobaixEnabled],
		["LittleWhiteBox", LittleWhiteBox],
		["xbEventCenter", xbEventCenter],
		["xbLog", xbLog],
		["xbCacheRegistry", xbCacheRegistry],
		["registerModuleCleanup", registerModuleCleanup],
		["runModuleCleanups", runModuleCleanups],
		// Media bridges
		["xiaobaixDraw", xiaobaixDraw],
		["xiaobaixTts", xiaobaixTts],
		// Rendering & interception stubs
		["renderHtmlInIframe", renderHtmlInIframe],
		["processExistingMessages", processExistingMessages],
		["xiaobaixGenerateInterceptor", xiaobaixGenerateInterceptor],
		// Specific draw backend stubs
		["xiaobaixNovelDraw", createNotConfiguredDrawBackendStub("xiaobaixNovelDraw")],
		["xiaobaixSdDraw", createNotConfiguredDrawBackendStub("xiaobaixSdDraw")],
		["xiaobaixComfyDraw", createNotConfiguredDrawBackendStub("xiaobaixComfyDraw")],
		// Sub-app stubs
		["xiaobaixAgent", createSubAppStub("xiaobaixAgent")],
		["xiaobaixAssistant", createSubAppStub("xiaobaixAssistant")],
		["xiaobaixTavern", createSubAppStub("xiaobaixTavern")],
		["xiaobaixEbook", createSubAppStub("xiaobaixEbook")],
		["xiaobaixEnaPlanner", createSubAppStub("xiaobaixEnaPlanner")],
		// Safe UI/debug/editor no-ops
		["xbDebugPanelToggle", createSafeNoop()],
		["xbDebugPanelClose", createSafeNoop()],
		["messagePreviewCleanup", createSafeNoop()],
		["openVarEditor", createSafeNoop()],
		["openActionBuilder", createSafeNoop()],
		["openBumpAliasBuilder", createSafeNoop()],
	];

	const mountedRecords = [];
	const mounted = [];
	const skipped = [];

	for (const [key, value] of entriesToMount) {
		if (isOccupiedByExternalPlugin(win, key)) {
			skipped.push(key);
			continue;
		}
		win[key] = value;
		mountedRecords.push([key, value]);
		mounted.push(key);
	}

	let disposed = false;

	function resetSessionState() {
		if (disposed) return;
		try { xbCacheRegistry.clear(); } catch (_) {}
		try { xbEventCenter.clear(); } catch (_) {}
	}

	function dispose() {
		if (disposed) return;
		disposed = true;
		runModuleCleanups();
		xbEventCenter.clear();
		xbCacheRegistry.clear();
		for (const [key, value] of mountedRecords) {
			if (win[key] === value) {
				delete win[key];
			}
		}
		mountedRecords.length = 0;
	}

	return {
		installed: mounted.length > 0,
		yielded: mounted.length === 0 && skipped.length > 0,
		mounted,
		skipped,
		extensionSettings: settings,
		setEnabled,
		runModuleCleanups,
		api: {
			isXiaobaixEnabled,
			LittleWhiteBox,
			xbEventCenter,
			xbLog,
			xbCacheRegistry,
			registerModuleCleanup,
			runModuleCleanups,
			xiaobaixDraw,
			xiaobaixTts,
		},
		dispose,
		resetSessionState,
		uninstall: dispose,
	};
}
