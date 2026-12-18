// Clean-Room LittleWhiteBox (xiaobaix-tasks) scheduled tasks runtime for DSH Tavern st-compat.
// Implements xiaobaix-tasks scheduling, <<taskjs>> execution with 12 injected scope parameters,
// ST_TAVERN_EVENTS floor counting, single-instance replacement, reentrancy locking,
// XBTasks / STscript / xbqte / xbtaskreset / setScheduledTaskInterval globals, and button-bar integration.

const DEFAULT_ST_EVENTS = Object.freeze({
	MESSAGE_RECEIVED: "MESSAGE_RECEIVED",
	CHARACTER_MESSAGE_RENDERED: "character_message_rendered",
	USER_MESSAGE_RENDERED: "user_message_rendered",
	CHAT_CHANGED: "CHAT_CHANGED",
	CHAT_CREATED: "CHAT_CREATED",
});


const SCOPES = Object.freeze(["global", "character", "preset"]);
const TASKJS_BLOCK_RE = /<<taskjs>>([\s\S]*?)<<\/taskjs>>/gi;
const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function safeClone(value) {
	if (value === undefined) return undefined;
	try { return structuredClone(value); }
	catch (_) {
		try { return JSON.parse(JSON.stringify(value)); }
		catch (_) { return value; }
	}
}

function hashCodeSignature(text) {
	const str = String(text ?? "");
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < str.length; i++) {
		const c = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 2654435761);
		h2 = Math.imul(h2 ^ c, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function createAbortError(message) {
	const err = new Error(message || "Task execution aborted");
	err.name = "AbortError";
	return err;
}

function unwrapJsonString(value) {
	if (typeof value !== "string") return value;
	const trimmed = value.trim();
	if (!trimmed) return value;
	const first = trimmed[0];
	const shouldTryJson = first === "{" || first === "[" || first === '"'
		|| trimmed === "true" || trimmed === "false" || trimmed === "null"
		|| JSON_NUMBER_RE.test(trimmed);
	if (!shouldTryJson) return value;
	try {
		return JSON.parse(trimmed);
	} catch (_) {
		return value;
	}
}

/**
 * Parse a task's commands string into an ordered list of segments:
 * - { type: "slash", command: string }
 * - { type: "taskjs", code: string }
 */
export function parseTaskCommands(rawCommands) {
	const source = String(rawCommands ?? "");
	if (!source.trim()) return [];
	const segments = [];
	const re = new RegExp(TASKJS_BLOCK_RE.source, "gi");
	let cursor = 0;
	let match;

	function pushSlashText(chunk) {
		const lines = String(chunk || "").split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i].trim();
			if (!line) continue;
			segments.push({ type: "slash", command: line });
		}
	}

	while ((match = re.exec(source)) !== null) {
		if (match.index > cursor) {
			pushSlashText(source.slice(cursor, match.index));
		}
		segments.push({ type: "taskjs", code: match[1] || "" });
		cursor = re.lastIndex;
	}
	if (cursor < source.length) {
		pushSlashText(source.slice(cursor));
	}
	return segments;
}

/**
 * Convert static ES import declarations inside <<taskjs>> body into dynamic await import()
 * so they can execute cleanly inside AsyncFunction after rewriteStEsmImports().
 */
function convertStaticImportsForAsyncFunction(code) {
	const src = String(code ?? "");
	if (!/\bimport\b/.test(src)) return src;
	return src
		// import * as ns from "spec";
		.replace(/(^|\n)([\t ]*)import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(["'][^"'\r\n]+["'])\s*;?/g,
			"$1$2const $3 = await import($4);")
		// import { a, b as c } from "spec";
		.replace(/(^|\n)([\t ]*)import\s+\{([^}]+)\}\s+from\s+(["'][^"'\r\n]+["'])\s*;?/g,
			function (_m, lead, indent, specifiers, mod) {
				const destructured = specifiers
					.split(",")
					.map(function (part) {
						const trimmed = part.trim();
						if (!trimmed) return "";
						const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(trimmed);
						return asMatch ? (asMatch[1] + ": " + asMatch[2]) : trimmed;
					})
					.filter(Boolean)
					.join(", ");
				return lead + indent + "const { " + destructured + " } = await import(" + mod + ");";
			})
		// import def from "spec";
		.replace(/(^|\n)([\t ]*)import\s+([A-Za-z_$][\w$]*)\s+from\s+(["'][^"'\r\n]+["'])\s*;?/g,
			"$1$2const { default: $3 } = await import($4);");
}

function normalizeFloorType(floorType) {
	const raw = String(floorType || "all").trim().toLowerCase();
	if (raw === "user" || raw === "llm" || raw === "all") return raw;
	if (raw === "ai" || raw === "assistant" || raw === "char" || raw === "character") return "llm";
	return "all";
}

function normalizeTiming(timing) {
	const value = String(timing || "after_ai").trim().toLowerCase();
	if (value === "init" || value === "character_init") return "initialization";
	if (value === "chat_id_changed") return "chat_changed";
	return value;
}

function isChatLifecycleTiming(timing) {
	const t = normalizeTiming(timing);
	return t === "initialization" || t === "chat_changed" || t === "chat_created";
}

function matchesChatLifecycleTrigger(timing, trigger) {
	const t = normalizeTiming(timing);
	const lifecycleTrigger = normalizeTiming(trigger);
	if (lifecycleTrigger === "chat_created") return t === "initialization" || t === "chat_created";
	if (lifecycleTrigger === "chat_changed") return t === "chat_changed";
	if (lifecycleTrigger === "initialization") return t === "initialization";
	return false;
}

function timingMatchesEvent(configuredTiming, eventKind) {
	const t = normalizeTiming(configuredTiming);
	if (t === "any" || t === "any_message" || t === "all") {
		return eventKind === "message_received" || eventKind === "character_message_rendered" || eventKind === "user_message_rendered";
	}
	if (eventKind === "message_received") {
		return t === "after_ai" || t === "ai" || t === "message_received" || t === "only_this_floor";
	}
	if (eventKind === "character_message_rendered") {
		return t === "after_ai" || t === "ai" || t === "character_message_rendered" || t === "only_this_floor";
	}
	if (eventKind === "user_message_rendered") {
		return t === "before_user" || t === "after_user" || t === "user" || t === "user_message_rendered";
	}
	return false;
}

function canonicalTimingForEvent(eventKind) {
	if (eventKind === "user_message_rendered") return "before_user";
	return "after_ai";
}

function computeFloors(chat) {
	const list = Array.isArray(chat) ? chat : [];
	let all = 0;
	let user = 0;
	let llm = 0;
	for (let i = 0; i < list.length; i++) {
		const msg = list[i];
		if (!msg || msg.is_system === true) continue;
		all += 1;
		if (msg.is_user === true) user += 1;
		else llm += 1;
	}
	return { all, user, llm };
}

function isExternalTasksPluginPresent(win) {
	if (!win) return false;
	if (win.__XB_TASKS_FACADE__ === true && win.__dshLwbTasksMock !== true) {
		if (!win.XBTasks || win.XBTasks.__dshLwbMock !== true) return true;
	}
	if (win.XBTasks && typeof win.XBTasks === "object" && win.XBTasks.__dshLwbMock !== true) {
		return true;
	}
	return false;
}

function resolveContext(win, options) {
	if (options && typeof options.getContext === "function") {
		return options.getContext() || {};
	}
	if (win && win.SillyTavern && typeof win.SillyTavern.getContext === "function") {
		return win.SillyTavern.getContext() || {};
	}
	return (win && win.SillyTavern) || {};
}

function getCurrentCharacter(ctx) {
	if (!ctx || typeof ctx !== "object") return null;
	if (Array.isArray(ctx.characters)) {
		const idx = ctx.characterId !== undefined && ctx.characterId !== null
			? ctx.characterId
			: ctx.this_chid;
		if (idx !== undefined && idx !== null && ctx.characters[idx]) {
			return ctx.characters[idx];
		}
	}
	if (ctx.character && typeof ctx.character === "object") return ctx.character;
	return null;
}

function ensureCharacterTasksArray(charObj, createIfMissing) {
	if (!charObj || typeof charObj !== "object") return null;
	if (charObj.data && typeof charObj.data === "object") {
		if (!charObj.data.extensions || typeof charObj.data.extensions !== "object") {
			if (!createIfMissing) return null;
			charObj.data.extensions = {};
		}
		const ext = charObj.data.extensions["xiaobaix-tasks"];
		if (Array.isArray(ext)) {
			if (!createIfMissing) return ext;
			charObj.data.extensions["xiaobaix-tasks"] = { tasks: ext };
			return charObj.data.extensions["xiaobaix-tasks"].tasks;
		}
		if (!ext || typeof ext !== "object") {
			if (!createIfMissing) return null;
			charObj.data.extensions["xiaobaix-tasks"] = { tasks: [] };
		} else if (!Array.isArray(ext.tasks)) {
			if (!createIfMissing) return null;
			ext.tasks = [];
		}
		return charObj.data.extensions["xiaobaix-tasks"].tasks;
	}
	if (charObj.extensions && typeof charObj.extensions === "object") {
		const ext = charObj.extensions["xiaobaix-tasks"];
		if (Array.isArray(ext)) return ext;
		if (ext && typeof ext === "object" && Array.isArray(ext.tasks)) return ext.tasks;
	}
	if (!createIfMissing) return null;
	charObj.data = { extensions: { "xiaobaix-tasks": { tasks: [] } } };
	return charObj.data.extensions["xiaobaix-tasks"].tasks;
}

function ensureSettingsTasksBucket(ctx, key, fallbackStore, createIfMissing) {
	const settings = ctx && ctx.extensionSettings && typeof ctx.extensionSettings === "object"
		? ctx.extensionSettings
		: null;
	if (!settings) return fallbackStore[key];
	if (!settings.LittleWhiteBox || typeof settings.LittleWhiteBox !== "object") {
		if (!createIfMissing) return fallbackStore[key];
		settings.LittleWhiteBox = {};
	}
	if (!settings.LittleWhiteBox.tasks || typeof settings.LittleWhiteBox.tasks !== "object") {
		if (!createIfMissing) return fallbackStore[key];
		settings.LittleWhiteBox.tasks = {};
	}
	if (!Array.isArray(settings.LittleWhiteBox.tasks[key])) {
		if (!createIfMissing) return fallbackStore[key];
		settings.LittleWhiteBox.tasks[key] = [];
	}
	return settings.LittleWhiteBox.tasks[key];
}

function getTasksArrayForScope(ctx, scope, fallbackStore, createIfMissing) {
	if (scope === "character") {
		return ensureCharacterTasksArray(getCurrentCharacter(ctx), createIfMissing) || [];
	}
	if (scope === "global") {
		return ensureSettingsTasksBucket(ctx, "globalTasks", fallbackStore, createIfMissing);
	}
	if (scope === "preset") {
		const presetExt = ctx && ctx.chatCompletionSettings && ctx.chatCompletionSettings.extensions
			&& ctx.chatCompletionSettings.extensions["xiaobaix-tasks"];
		if (presetExt && Array.isArray(presetExt.tasks)) {
			return presetExt.tasks;
		}
		return ensureSettingsTasksBucket(ctx, "presetTasks", fallbackStore, createIfMissing);
	}
	return [];
}

function createFoundTaskEnvelope(record) {
	const task = record.task;
	const envelope = {
		scope: record.scope,
		list: record.list,
		index: record.index,
		task: task,
	};
	if (task && typeof task === "object") {
		const keys = Object.keys(task);
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			if (Object.prototype.hasOwnProperty.call(envelope, key)) continue;
			Object.defineProperty(envelope, key, {
				configurable: true,
				enumerable: false,
				get: function () { return task[key]; },
				set: function (value) { task[key] = value; },
			});
		}
	}
	return envelope;
}

/**
 * Return enabled buttonActivated tasks across all scopes for script button-bar integration.
 */
export function getButtonActivatedTasks(win) {
	const targetWindow = win || (typeof window !== "undefined" ? window : globalThis);
	if (targetWindow && targetWindow.__dshLwbTasksRuntime && typeof targetWindow.__dshLwbTasksRuntime.getButtonActivatedTasks === "function") {
		return targetWindow.__dshLwbTasksRuntime.getButtonActivatedTasks();
	}
	const ctx = resolveContext(targetWindow, null);
	const fallbackStore = { globalTasks: [], presetTasks: [] };
	const result = [];
	for (let s = 0; s < SCOPES.length; s++) {
		const scope = SCOPES[s];
		const list = getTasksArrayForScope(ctx, scope, fallbackStore, false);
		for (let i = 0; i < list.length; i++) {
			const task = list[i];
			if (!task || task.disabled === true || task.buttonActivated !== true) continue;
			const name = String(task.name || "").trim();
			if (!name) continue;
			result.push({
				id: String(task.id || (scope + ":" + name)),
				scriptId: "__lwb_task__",
				name: name,
				scope: scope,
				task: safeClone(task),
				run: function () {
					if (targetWindow && targetWindow.XBTasks && typeof targetWindow.XBTasks.exec === "function") {
						return targetWindow.XBTasks.exec(name, { scope: scope });
					}
					return Promise.resolve(undefined);
				},
			});
		}
	}
	return result;
}

/**
 * Install the Clean-Room xiaobaix-tasks runtime onto `win`.
 */
export function installLwbTasksRuntime(win, options) {
	const targetWindow = win || (typeof window !== "undefined" ? window : globalThis);
	const opts = options && typeof options === "object" ? options : {};

	// 1. External full plugin yield sentinel
	if (isExternalTasksPluginPresent(targetWindow)) {
		return {
			installed: false,
			yielded: true,
			dispose: function () {},
			getButtonActivatedTasks: function () { return []; },
		};
	}

	// Avoid duplicate installation unless explicitly reinstalling
	if (targetWindow.__dshLwbTasksRuntime && targetWindow.__dshLwbTasksRuntime.installed && !opts.reinstall) {
		return targetWindow.__dshLwbTasksRuntime;
	}
	if (targetWindow.__dshLwbTasksRuntime && typeof targetWindow.__dshLwbTasksRuntime.dispose === "function") {
		targetWindow.__dshLwbTasksRuntime.dispose();
	}

	const fallbackStore = { globalTasks: [], presetTasks: [] };
	const activeInstances = new Map(); // stableKey -> instance
	const runningKeys = new Set();     // reentrancy lock
	const floorListeners = new Set();  // registered via addFloorListener
	const lastTaskFloor = new Map();   // stableKey -> floor dedup signature
	const eventSubscriptions = [];     // { source, eventName, handler }
	let lifecycleEpoch = 0;
	let lifecycleChat;
	let lifecycleRuns = new Set();
	let lifecycleTail = Promise.resolve();
	let lifecycleActivation;
	let disposed = false;

	function getCtx() {
		return resolveContext(targetWindow, opts);
	}

	function getEvents() {
		const ctx = getCtx();
		return Object.assign(
			{},
			DEFAULT_ST_EVENTS,
			targetWindow.__dshStCompat && targetWindow.__dshStCompat.events,
			ctx.eventTypes,
			ctx.event_types,
			opts.events
		);
	}

	function getEventSource() {
		const ctx = getCtx();
		return opts.eventSource || ctx.eventSource || targetWindow.eventSource || null;
	}

	function expandMacros(text) {
		let out = String(text ?? "");
		const ctx = getCtx();
		if (typeof ctx.substituteParams === "function") {
			try { out = String(ctx.substituteParams(out) ?? out); } catch (_) {}
			return out;
		}
		if (typeof targetWindow.substitudeMacros === "function") {
			try { out = String(targetWindow.substitudeMacros(out) ?? out); } catch (_) {}
		}
		if (typeof targetWindow.__dshTavernExpandCustomMacros === "function") {
			try { out = String(targetWindow.__dshTavernExpandCustomMacros(out) ?? out); } catch (_) {}
		}
		return out;
	}

	async function invokeTriggerSlash(command) {
		const ctx = getCtx();
		const runner = opts.triggerSlash
			|| targetWindow.triggerSlash
			|| (typeof ctx.executeSlashCommandsWithOptions === "function"
				? function (cmd) { return ctx.executeSlashCommandsWithOptions(cmd); }
				: null)
			|| (typeof ctx.executeSlashCommands === "function"
				? function (cmd) { return ctx.executeSlashCommands(cmd); }
				: null);
		if (typeof runner !== "function") return "";
		const raw = await runner(command);
		if (raw && typeof raw === "object" && Object.prototype.hasOwnProperty.call(raw, "pipe")) {
			return raw.pipe;
		}
		return raw;
	}

	function createStScriptFn(abortSignal) {
		async function stScript(command) {
			if (abortSignal && abortSignal.aborted) {
				throw createAbortError("STscript blocked because task was aborted");
			}
			const expanded = expandMacros(String(command ?? ""));
			const rawResult = await invokeTriggerSlash(expanded);
			if (abortSignal && abortSignal.aborted) {
				throw createAbortError("Task aborted while STscript was running");
			}
			return unwrapJsonString(rawResult);
		}
		stScript.__dshLwbMock = true;
		return stScript;
	}

	const globalStScript = createStScriptFn(null);

	function rewriteCodeImports(code) {
		const prepared = convertStaticImportsForAsyncFunction(code);
		if (typeof targetWindow.__DSH_ST_ESM_SHIM__ !== "function") {
			const installer = opts.installStEsmShim || targetWindow.installStEsmShim;
			if (typeof installer === "function") {
				try { installer(targetWindow); } catch (_) {}
			}
		}
		const rewriter = opts.rewriteStEsmImports
			|| (targetWindow.__dshStCompat && targetWindow.__dshStCompat.rewriteStEsmImports)
			|| targetWindow.rewriteStEsmImports
			|| (typeof globalThis !== "undefined" ? globalThis.rewriteStEsmImports : null);
		if (typeof rewriter === "function") {
			return rewriter(prepared, targetWindow);
		}
		return prepared;
	}

	function emitTaskCleaned(taskName, signature) {
		if (!targetWindow || typeof targetWindow.dispatchEvent !== "function") return;
		try {
			const Ctor = targetWindow.CustomEvent || (typeof CustomEvent === "function" ? CustomEvent : null);
			if (Ctor) {
				targetWindow.dispatchEvent(new Ctor("xiaobaix-task-cleaned", {
					detail: { taskName: taskName, signature: signature },
				}));
			}
		} catch (_) {}
	}

	function persistScope(scope) {
		const ctx = getCtx();
		if (scope === "character") {
			const charObj = getCurrentCharacter(ctx);
			const extData = charObj && charObj.data && charObj.data.extensions
				? charObj.data.extensions["xiaobaix-tasks"]
				: null;
			if (typeof opts.saveCharacterTasks === "function") {
				try { opts.saveCharacterTasks(extData); } catch (_) {}
				return;
			}
			const chid = ctx.characterId !== undefined && ctx.characterId !== null ? ctx.characterId : ctx.this_chid;
			if (typeof ctx.writeExtensionField === "function" && chid !== undefined && chid !== null && extData) {
				try { Promise.resolve(ctx.writeExtensionField(chid, "xiaobaix-tasks", extData)).catch(function () {}); } catch (_) {}
			}
		} else {
			if (typeof opts.saveSettings === "function") {
				try { opts.saveSettings(); } catch (_) {}
			} else if (typeof ctx.saveSettingsDebounced === "function") {
				try { ctx.saveSettingsDebounced(); } catch (_) {}
			}
		}
	}

	function notifyButtonsChanged() {
		if (typeof opts.onButtonsChange === "function") {
			try { opts.onButtonsChange(collectButtonActivatedTasks()); } catch (_) {}
		}
	}

	function disposeInstance(instance) {
		if (!instance || instance.disposed) return;
		instance.disposed = true;
		if (activeInstances.get(instance.stableKey) === instance) {
			activeInstances.delete(instance.stableKey);
		}

		// 1. Signal abort
		try { instance.controller.abort(); } catch (_) {}

		// 2. Clear all managed timers
		const clearTo = targetWindow.clearTimeout || clearTimeout;
		const clearIv = targetWindow.clearInterval || clearInterval;
		for (const id of instance.timeouts) {
			try { clearTo(id); } catch (_) {}
		}
		instance.timeouts.clear();
		for (const id of instance.intervals) {
			try { clearIv(id); } catch (_) {}
		}
		instance.intervals.clear();

		// 3. Remove all managed DOM listeners
		for (let i = 0; i < instance.domListeners.length; i++) {
			const entry = instance.domListeners[i];
			try {
				if (entry.target && typeof entry.target.removeEventListener === "function") {
					entry.target.removeEventListener(entry.type, entry.handler, entry.opts);
				}
			} catch (_) {}
		}
		instance.domListeners.length = 0;

		// 4. Remove all managed floor listeners
		for (const fl of instance.floorListeners) {
			floorListeners.delete(fl);
		}
		instance.floorListeners.clear();

		// 5. Run onCleanup callbacks with an unguarded STscript
		const cleanupScript = createStScriptFn(null);
		const cleanups = instance.cleanups.slice();
		instance.cleanups.length = 0;
		for (let i = 0; i < cleanups.length; i++) {
			try {
				const res = cleanups[i]({ STscript: cleanupScript });
				if (res && typeof res.catch === "function") {
					res.catch(function () {});
				}
			} catch (_) {}
		}

		emitTaskCleaned(instance.taskName, instance.codeSig);
	}

	function resetAllTasks() {
		const instances = Array.from(activeInstances.values());
		for (let i = 0; i < instances.length; i++) {
			disposeInstance(instances[i]);
		}
		activeInstances.clear();
		floorListeners.clear();
		runningKeys.clear();
		lastTaskFloor.clear();
		lifecycleRuns.clear();
		lifecycleEpoch += 1;
		lifecycleTail = Promise.resolve();
	}

	function findTaskRecord(name, scope) {
		const targetName = String(name ?? "").trim();
		if (!targetName) return null;
		const ctx = getCtx();
		const scopesToSearch = scope && SCOPES.includes(scope) ? [scope] : SCOPES;
		for (let s = 0; s < scopesToSearch.length; s++) {
			const sc = scopesToSearch[s];
			const list = getTasksArrayForScope(ctx, sc, fallbackStore, false);
			for (let i = 0; i < list.length; i++) {
				const t = list[i];
				if (!t) continue;
				if (String(t.name || "") === targetName || String(t.id || "") === targetName) {
					return { task: t, scope: sc, index: i, list: list };
				}
			}
		}
		return null;
	}

	function createTaskInstance(task, scope) {
		const taskName = String(task.name || task.id || "unnamed");
		const stableKey = scope + ":" + String(task.id || taskName);
		const codeSig = hashCodeSignature(task.commands || "");
		const AbortCtor = targetWindow.AbortController || AbortController;
		const controller = new AbortCtor();
		const abortSignal = controller.signal;

		const instance = {
			stableKey: stableKey,
			taskName: taskName,
			codeSig: codeSig,
			scope: scope,
			controller: controller,
			abortSignal: abortSignal,
			timeouts: new Set(),
			intervals: new Set(),
			domListeners: [],
			floorListeners: new Set(),
			cleanups: [],
			disposed: false,
		};

		const taskContext = {
			taskName: taskName,
			stableKey: stableKey,
			codeSig: codeSig,
			log: function () {
				if (typeof console !== "undefined" && console.log) {
					console.log.apply(console, ["[XBTask:" + taskName + "]"].concat(Array.from(arguments)));
				}
			},
			warn: function () {
				if (typeof console !== "undefined" && console.warn) {
					console.warn.apply(console, ["[XBTask:" + taskName + "]"].concat(Array.from(arguments)));
				}
			},
			error: function () {
				if (typeof console !== "undefined" && console.error) {
					console.error.apply(console, ["[XBTask:" + taskName + "]"].concat(Array.from(arguments)));
				}
			},
		};

		const stScript = createStScriptFn(abortSignal);

		function addFloorListener(cb, listenerOpts) {
			if (instance.disposed || abortSignal.aborted || typeof cb !== "function") {
				return function () {};
			}
			const cfg = listenerOpts && typeof listenerOpts === "object" ? listenerOpts : {};
			const entry = {
				instance: instance,
				cb: cb,
				interval: Math.max(0, Number(cfg.interval) || 0),
				timing: normalizeTiming(cfg.timing || "after_ai"),
				floorType: normalizeFloorType(cfg.floorType || "all"),
				lastFloorKey: null,
			};
			instance.floorListeners.add(entry);
			floorListeners.add(entry);
			return function removeFloorListener() {
				instance.floorListeners.delete(entry);
				floorListeners.delete(entry);
			};
		}

		function captureFlag(listenerOpts) {
			if (typeof listenerOpts === "boolean") return listenerOpts;
			return Boolean(listenerOpts && listenerOpts.capture);
		}

		function removeListener(target, type, handler, listenerOpts) {
			if (!target || typeof target.removeEventListener !== "function") return;
			const cap = captureFlag(listenerOpts);
			for (let i = instance.domListeners.length - 1; i >= 0; i--) {
				const e = instance.domListeners[i];
				if (e.target === target && e.type === type && e.handler === handler && e.capture === cap) {
					instance.domListeners.splice(i, 1);
				}
			}
			try { target.removeEventListener(type, handler, listenerOpts); } catch (_) {}
		}

		function addListener(target, type, handler, listenerOpts) {
			if (instance.disposed || abortSignal.aborted || !target || typeof target.addEventListener !== "function" || typeof handler !== "function") {
				return function () {};
			}
			const cap = captureFlag(listenerOpts);
			// Deduplicate identical (target, type, handler, capture) registrations
			for (let i = 0; i < instance.domListeners.length; i++) {
				const e = instance.domListeners[i];
				if (e.target === target && e.type === type && e.handler === handler && e.capture === cap) {
					return function () { removeListener(target, type, handler, listenerOpts); };
				}
			}
			const record = { target: target, type: type, handler: handler, opts: listenerOpts, capture: cap };
			instance.domListeners.push(record);
			target.addEventListener(type, handler, listenerOpts);
			return function () { removeListener(target, type, handler, listenerOpts); };
		}

		function setTimeoutSafe(cb, ms) {
			if (instance.disposed || abortSignal.aborted || typeof cb !== "function") return null;
			const extraArgs = Array.prototype.slice.call(arguments, 2);
			const setTo = targetWindow.setTimeout || setTimeout;
			const id = setTo(function () {
				instance.timeouts.delete(id);
				if (instance.disposed || abortSignal.aborted) return;
				cb.apply(null, extraArgs);
			}, Number(ms) || 0);
			instance.timeouts.add(id);
			return id;
		}

		function clearTimeoutSafe(id) {
			if (id === null || id === undefined) return;
			instance.timeouts.delete(id);
			const clearTo = targetWindow.clearTimeout || clearTimeout;
			try { clearTo(id); } catch (_) {}
		}

		function setIntervalSafe(cb, ms) {
			if (instance.disposed || abortSignal.aborted || typeof cb !== "function") return null;
			const extraArgs = Array.prototype.slice.call(arguments, 2);
			const setIv = targetWindow.setInterval || setInterval;
			const id = setIv(function () {
				if (instance.disposed || abortSignal.aborted) {
					clearIntervalSafe(id);
					return;
				}
				cb.apply(null, extraArgs);
			}, Number(ms) || 0);
			instance.intervals.add(id);
			return id;
		}

		function clearIntervalSafe(id) {
			if (id === null || id === undefined) return;
			instance.intervals.delete(id);
			const clearIv = targetWindow.clearInterval || clearInterval;
			try { clearIv(id); } catch (_) {}
		}

		function onCleanup(cb) {
			if (typeof cb !== "function") return function () {};
			if (instance.disposed) {
				try { cb({ STscript: createStScriptFn(null) }); } catch (_) {}
				return function () {};
			}
			instance.cleanups.push(cb);
			return function unregisterCleanup() {
				const idx = instance.cleanups.indexOf(cb);
				if (idx >= 0) instance.cleanups.splice(idx, 1);
			};
		}

		instance.scopeArgs = [
			taskContext,
			taskContext, // ctx alias (NOT SillyTavern.getContext())
			stScript,
			addFloorListener,
			addListener,
			removeListener,
			setTimeoutSafe,
			clearTimeoutSafe,
			setIntervalSafe,
			clearIntervalSafe,
			abortSignal,
			onCleanup,
		];
		instance.stScript = stScript;
		return instance;
	}

	async function executeTaskRecord(record) {
		if (!record || !record.task || disposed) return undefined;
		const { task, scope } = record;
		const taskName = String(task.name || task.id || "unnamed");
		const stableKey = scope + ":" + String(task.id || taskName);

		// Reentrancy lock: ignore recursive re-entry while this task is actively running
		if (runningKeys.has(stableKey)) {
			return undefined;
		}

		// Single-instance replacement: abort & cleanup previous instance before starting new one
		const previous = activeInstances.get(stableKey);
		if (previous) {
			disposeInstance(previous);
		}

		const instance = createTaskInstance(task, scope);
		activeInstances.set(stableKey, instance);
		runningKeys.add(stableKey);

		try {
			const segments = parseTaskCommands(task.commands);
			let lastResult = undefined;
			for (let i = 0; i < segments.length; i++) {
				if (instance.disposed || instance.abortSignal.aborted) break;
				const seg = segments[i];
				if (seg.type === "slash") {
					lastResult = await instance.stScript(seg.command);
				} else if (seg.type === "taskjs") {
					const rewritten = rewriteCodeImports(seg.code);
					const fn = new AsyncFunction(
						"taskContext",
						"ctx",
						"STscript",
						"addFloorListener",
						"addListener",
						"removeListener",
						"setTimeoutSafe",
						"clearTimeoutSafe",
						"setIntervalSafe",
						"clearIntervalSafe",
						"abortSignal",
						"onCleanup",
						rewritten
					);
					lastResult = await fn.apply(targetWindow, instance.scopeArgs);
				}
			}
			return lastResult;
		} finally {
			if (activeInstances.get(stableKey) === instance) runningKeys.delete(stableKey);
		}
	}

	async function handleFloorEvent(eventKind) {
		const token = lifecycleEpoch;
		if (disposed) return;
		const ctx = getCtx();
		const floors = computeFloors(ctx.chat);
		const canonicalTiming = canonicalTimingForEvent(eventKind);

		// 1. Dispatch registered addFloorListener callbacks
		const listeners = Array.from(floorListeners);
		for (let i = 0; i < listeners.length; i++) {
			const entry = listeners[i];
			if (!entry || entry.instance.disposed || entry.instance.abortSignal.aborted) continue;
			if (!timingMatchesEvent(entry.timing, eventKind)) continue;
			// Internal scheduling stays count-based; the native callback index is zero-based.
			const floorCount = floors[entry.floorType] !== undefined ? floors[entry.floorType] : floors.all;
			if (entry.interval > 0 && (floorCount <= 0 || floorCount % entry.interval !== 0)) continue;
			const dedupKey = canonicalTiming + ":" + entry.floorType + ":" + floorCount;
			if (entry.lastFloorKey === dedupKey) continue;
			entry.lastFloorKey = dedupKey;
			try {
				await entry.cb({
					timing: canonicalTiming,
					floors: { all: floors.all, user: floors.user, llm: floors.llm },
					currentFloor: Math.max(0, floorCount - 1),
					interval: entry.interval,
					floorType: entry.floorType,
				});
			} catch (_) {}
		}

		// 2. Auto-trigger matching scheduled tasks across global -> character -> preset
		for (let s = 0; s < SCOPES.length; s++) {
			const scope = SCOPES[s];
			const list = getTasksArrayForScope(ctx, scope, fallbackStore, false);
			for (let i = 0; i < list.length; i++) {
				if (disposed || token !== lifecycleEpoch) return;
				const task = list[i];
				if (!task || task.disabled === true) continue;
				const timing = normalizeTiming(task.triggerTiming || "after_ai");
				if (isChatLifecycleTiming(timing) || timing === "manual") continue;
				const interval = Number(task.interval) || 0;
				if (interval <= 0) continue;
				if (!timingMatchesEvent(timing, eventKind)) continue;
				const floorType = normalizeFloorType(task.floorType || "all");
				const currentFloor = floors[floorType] !== undefined ? floors[floorType] : floors.all;
				if (currentFloor <= 0 || currentFloor % interval !== 0) continue;
				const taskName = String(task.name || task.id || "unnamed");
				const stableKey = scope + ":" + String(task.id || taskName);
				const floorSig = canonicalTiming + ":" + floorType + ":" + currentFloor;
				if (lastTaskFloor.get(stableKey) === floorSig) continue;
				lastTaskFloor.set(stableKey, floorSig);
				try {
					await executeTaskRecord({ task: task, scope: scope, index: i, list: list });
				} catch (_) {}
			}
		}
	}

	async function runLifecycleTasks(trigger, token, dedupe) {
		if (disposed) return;
		const ctx = getCtx();
		for (let s = 0; s < SCOPES.length; s++) {
			if (disposed || token !== lifecycleEpoch) return;
			const scope = SCOPES[s];
			const list = getTasksArrayForScope(ctx, scope, fallbackStore, false);
			for (let i = 0; i < list.length; i++) {
				if (disposed || token !== lifecycleEpoch) return;
				const task = list[i];
				if (!task || task.disabled === true) continue;
				const timing = normalizeTiming(task.triggerTiming || "after_ai");
				if (!matchesChatLifecycleTrigger(timing, trigger)) continue;
				const stableKey = scope + ":" + String(task.id || task.name || "unnamed");
				// A sandbox activation gets at most one run of each task. Refresh
				// (new sandbox), a real chat switch, or an explicit reset starts a
				// new epoch and deliberately permits the task to run again.
				if (dedupe) {
					if (lifecycleRuns.has(stableKey)) continue;
					lifecycleRuns.add(stableKey);
				}
				try {
					await executeTaskRecord({ task: task, scope: scope, index: i, list: list });
				} catch (_) {}
				if (disposed || token !== lifecycleEpoch) return;
			}
		}
	}

	async function runInitializationTasks(trigger = "initialization") {
		if (disposed) return;
		// Explicit scheduling remains available for callers that already know
		// their lifecycle phase; the event path below applies per-activation dedupe.
		return await runLifecycleTasks(trigger, lifecycleEpoch, false);
	}

	function handleChatSwitch(trigger, activation) {
		if (disposed) return Promise.resolve();
		const ctx = getCtx();
		const chatId = String(ctx && ctx.chatId !== undefined && ctx.chatId !== null ? ctx.chatId : "");
		if (lifecycleChat !== chatId || (activation !== undefined && lifecycleActivation !== activation)) {
			lifecycleChat = chatId;
			lifecycleActivation = activation;
			// A real chat change, first activation, or explicit executor
			// reactivation clears old timers, listeners and instances. Repeated
			// CHAT_CHANGED/MVU retry signals stay deduplicated.
			resetAllTasks();
			notifyButtonsChanged();
		}
		const token = lifecycleEpoch;
		const work = async function () {
			if (disposed || token !== lifecycleEpoch) return;
			await runLifecycleTasks(trigger, token, true);
		};
		lifecycleTail = lifecycleTail.catch(function () {}).then(work);
		return lifecycleTail;
	}

	function hasEnabledTask() {
		const ctx = getCtx();
		for (let s = 0; s < SCOPES.length; s++) {
			const list = getTasksArrayForScope(ctx, SCOPES[s], fallbackStore, false);
			if (list.some(function (task) { return task && task.disabled !== true; })) return true;
		}
		return false;
	}

	const runWithOwner = typeof opts.withOwner === "function"
		? opts.withOwner
		: function (fn) { return fn(); };

	// Chat events reach the sandbox only when a task can react, so cards without tasks keep their event routing.
	function subscribeEvents() {
		if (disposed || eventSubscriptions.length > 0 || !hasEnabledTask()) return;
		const source = getEventSource();
		if (!source || typeof source.on !== "function") return;
		const events = getEvents();
		const bindings = [
			[events.MESSAGE_RECEIVED, function () { return handleFloorEvent("message_received"); }],
			[events.CHARACTER_MESSAGE_RENDERED, function () { return handleFloorEvent("character_message_rendered"); }],
			[events.USER_MESSAGE_RENDERED, function () { return handleFloorEvent("user_message_rendered"); }],
			[events.CHAT_CHANGED, function (_chatId, activation) {
				return handleChatSwitch("chat_changed", activation);
			}],
			[events.CHAT_CREATED, function () { return handleChatSwitch("chat_created"); }],
		];
		runWithOwner(function () {
			for (let i = 0; i < bindings.length; i++) {
				const eventName = bindings[i][0];
				const handler = bindings[i][1];
				if (!eventName) continue;
				source.on(eventName, handler);
				eventSubscriptions.push({ source: source, eventName: eventName, handler: handler });
			}
		});
	}

	function collectButtonActivatedTasks() {
		const ctx = getCtx();
		const out = [];
		for (let s = 0; s < SCOPES.length; s++) {
			const scope = SCOPES[s];
			const list = getTasksArrayForScope(ctx, scope, fallbackStore, false);
			for (let i = 0; i < list.length; i++) {
				const task = list[i];
				if (!task || task.disabled === true || task.buttonActivated !== true) continue;
				const name = String(task.name || "").trim();
				if (!name) continue;
				out.push({
					id: String(task.id || (scope + ":" + name)),
					scriptId: "__lwb_task__",
					name: name,
					scope: scope,
					task: safeClone(task),
					run: function () { return XBTasks.exec(name, { scope: scope }); },
				});
			}
		}
		return out;
	}

	const XBTasks = {
		__dshLwbMock: true,

		list: function (scope) {
			const ctx = getCtx();
			if (scope && SCOPES.includes(scope)) {
				return safeClone(getTasksArrayForScope(ctx, scope, fallbackStore, false));
			}
			const combined = [];
			for (let s = 0; s < SCOPES.length; s++) {
				const sc = SCOPES[s];
				const items = getTasksArrayForScope(ctx, sc, fallbackStore, false);
				for (let i = 0; i < items.length; i++) {
					combined.push(Object.assign({}, safeClone(items[i]), { scope: sc }));
				}
			}
			return combined;
		},

		dump: function (scope) {
			const ctx = getCtx();
			if (scope && SCOPES.includes(scope)) {
				return safeClone(getTasksArrayForScope(ctx, scope, fallbackStore, false));
			}
			return {
				global: safeClone(getTasksArrayForScope(ctx, "global", fallbackStore, false)),
				character: safeClone(getTasksArrayForScope(ctx, "character", fallbackStore, false)),
				preset: safeClone(getTasksArrayForScope(ctx, "preset", fallbackStore, false)),
			};
		},

		find: function (name, scope) {
			const record = findTaskRecord(name, scope);
			return record ? createFoundTaskEnvelope(record) : null;
		},

		setCommands: function (name, cmds, setOpts) {
			const cfg = typeof setOpts === "string" ? { scope: setOpts } : (setOpts || {});
			let record = findTaskRecord(name, cfg.scope);
			if (!record && cfg.create) {
				const sc = cfg.scope && SCOPES.includes(cfg.scope) ? cfg.scope : "character";
				const list = getTasksArrayForScope(getCtx(), sc, fallbackStore, true);
				const created = {
					id: "task_" + hashCodeSignature(String(name) + ":" + Date.now()),
					name: String(name),
					commands: String(cmds ?? ""),
					triggerTiming: "after_ai",
					interval: 0,
					floorType: "all",
					disabled: false,
					buttonActivated: false,
					createdAt: Date.now(),
				};
				list.push(created);
				persistScope(sc);
				subscribeEvents();
				notifyButtonsChanged();
				return true;
			}
			if (!record) return false;
			record.task.commands = String(cmds ?? "");
			persistScope(record.scope);
			return true;
		},

		setJS: function (name, code, setOpts) {
			const raw = String(code ?? "");
			const wrapped = /<<taskjs>>[\s\S]*<<\/taskjs>>/i.test(raw)
				? raw
				: ("<<taskjs>>\n" + raw + "\n<</taskjs>>");
			return XBTasks.setCommands(name, wrapped, setOpts);
		},

		setProps: function (name, props, scope) {
			if (!props || typeof props !== "object") return false;
			const record = findTaskRecord(name, scope);
			if (!record) return false;
			const allowed = ["name", "commands", "triggerTiming", "interval", "floorType", "disabled", "buttonActivated", "x"];
			let buttonRelevant = false;
			for (let i = 0; i < allowed.length; i++) {
				const key = allowed[i];
				if (Object.prototype.hasOwnProperty.call(props, key)) {
					record.task[key] = key === "triggerTiming" ? normalizeTiming(props[key]) : props[key];
					if (key === "disabled" || key === "buttonActivated" || key === "name") {
						buttonRelevant = true;
					}
				}
			}
			// If disabled is turned on, abort any running instance of this task
			if (record.task.disabled === true) {
				const stableKey = record.scope + ":" + String(record.task.id || record.task.name);
				const inst = activeInstances.get(stableKey);
				if (inst) disposeInstance(inst);
			}
			persistScope(record.scope);
			subscribeEvents();
			if (buttonRelevant) notifyButtonsChanged();
			return true;
		},

		exec: function (name, execOpts) {
			const scope = typeof execOpts === "string" ? execOpts : (execOpts && execOpts.scope);
			const record = findTaskRecord(name, scope);
			if (!record) return Promise.resolve(undefined);
			return executeTaskRecord(record);
		},

		get global() {
			return getTasksArrayForScope(getCtx(), "global", fallbackStore, false);
		},

		get character() {
			return getTasksArrayForScope(getCtx(), "character", fallbackStore, false);
		},

		get preset() {
			return getTasksArrayForScope(getCtx(), "preset", fallbackStore, false);
		},
	};

	function xbqte(name) {
		return XBTasks.exec(name);
	}
	xbqte.__dshLwbMock = true;

	function xbtaskreset() {
		resetAllTasks();
	}
	xbtaskreset.__dshLwbMock = true;

	function setScheduledTaskInterval(name, interval) {
		return XBTasks.setProps(name, { interval: Number(interval) || 0 });
	}
	setScheduledTaskInterval.__dshLwbMock = true;

	// Mount globals on targetWindow
	targetWindow.XBTasks = XBTasks;
	targetWindow.STscript = globalStScript;
	targetWindow.stscript = globalStScript;
	targetWindow.xbqte = xbqte;
	targetWindow.xbtaskreset = xbtaskreset;
	targetWindow.setScheduledTaskInterval = setScheduledTaskInterval;
	targetWindow.__XB_TASKS_FACADE__ = true;
	targetWindow.__XB_TASKS_INITIALIZED__ = true;
	targetWindow.__dshLwbTasksMock = true;

	// Mirror XBTasks onto window.top when accessible and not occupied by external plugin
	let mountedOnTop = false;
	const mirrorToTop = opts.mirrorToTop !== false;
	if (mirrorToTop) {
		try {
			if (targetWindow.top && targetWindow.top !== targetWindow && !isExternalTasksPluginPresent(targetWindow.top)) {
				targetWindow.top.XBTasks = XBTasks;
				mountedOnTop = true;
			}
		} catch (_) {}
	}

	subscribeEvents();

	const controller = {
		installed: true,
		yielded: false,
		XBTasks: XBTasks,
		getButtonActivatedTasks: collectButtonActivatedTasks,
		runInitializationTasks: runInitializationTasks,
		reset: resetAllTasks,
		dispose: function () {
			if (disposed) return;
			disposed = true;
			resetAllTasks();
			runWithOwner(function () {
				for (let i = 0; i < eventSubscriptions.length; i++) {
					const sub = eventSubscriptions[i];
					try {
						if (sub.source && typeof sub.source.removeListener === "function") {
							sub.source.removeListener(sub.eventName, sub.handler);
						} else if (sub.source && typeof sub.source.off === "function") {
							sub.source.off(sub.eventName, sub.handler);
						}
					} catch (_) {}
				}
			});
			eventSubscriptions.length = 0;
			if (targetWindow.XBTasks === XBTasks) delete targetWindow.XBTasks;
			if (targetWindow.STscript === globalStScript) delete targetWindow.STscript;
			if (targetWindow.stscript === globalStScript) delete targetWindow.stscript;
			if (targetWindow.xbqte === xbqte) delete targetWindow.xbqte;
			if (targetWindow.xbtaskreset === xbtaskreset) delete targetWindow.xbtaskreset;
			if (targetWindow.setScheduledTaskInterval === setScheduledTaskInterval) delete targetWindow.setScheduledTaskInterval;
			if (targetWindow.__dshLwbTasksMock === true) {
				delete targetWindow.__XB_TASKS_FACADE__;
				delete targetWindow.__XB_TASKS_INITIALIZED__;
				delete targetWindow.__dshLwbTasksMock;
			}
			if (targetWindow.__dshLwbTasksRuntime === controller) {
				delete targetWindow.__dshLwbTasksRuntime;
			}
			if (mountedOnTop) {
				try {
					if (targetWindow.top && targetWindow.top.XBTasks === XBTasks) {
						delete targetWindow.top.XBTasks;
					}
				} catch (_) {}
			}
		},
	};

	targetWindow.__dshLwbTasksRuntime = controller;
	return controller;
}
