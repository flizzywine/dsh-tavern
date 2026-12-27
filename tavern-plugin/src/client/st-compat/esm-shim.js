// Native SillyTavern ESM virtual module shim:
// Rewrites static and dynamic imports of ST internal modules (e.g. "/script.js", "/scripts/user.js", ...)
// to a live virtual module surface backed by window.SillyTavern.getContext().

const ST_ESM_MODULE_EXPORTS = {
	"/script.js": [
		"saveSettingsDebounced", "getOneCharacter", "getCharacters", "reloadCurrentChat",
		"characters", "chat", "chat_metadata", "this_chid", "name1", "name2",
		"eventSource", "event_types", "callPopup", "callGenericPopup",
		"saveChat", "saveChatConditional", "saveMetadata", "saveCharacter", "saveCharacterDebounced",
		"clearChat", "deleteMessage", "deleteLastMessage",
		"generateRaw", "generateQuietPrompt", "stopGeneration",
		"activateSendButtons", "deactivateSendButtons",
		"substituteParams", "substituteParamsExtended",
		"getCurrentChatId", "getRequestHeaders", "getCharacterCardFields", "getThumbnailUrl",
		"setExtensionPrompt", "extension_prompts", "updateChatMetadata", "updateMessageBlock",
		"scrollChatToBottom", "sendSystemMessage", "addOneMessage",
		"main_api", "max_context", "online_status", "streamingProcessor"
	],
	"/scripts/st-context.js": ["getContext"],
	"/scripts/user.js": ["user_avatar", "user", "currentUser", "getCurrentUserHandle", "getUserAvatar", "accountStorage"],
	"/scripts/extensions.js": [
		"extension_settings", "saveMetadataDebounced", "renderExtensionTemplate",
		"renderExtensionTemplateAsync", "writeExtensionField", "writeExtensionFieldBulk", "getContext"
	],
	"/scripts/world-info.js": ["world_info", "world_names", "worldInfoCache", "charSetAuxWorlds", "loadWorldInfo", "saveWorldInfo", "getWorldInfoNames", "updateWorldInfoList", "reloadEditor"],
	"/scripts/world-info-persistence.js": ["loadWorldInfo", "saveWorldInfo", "world_names"],
	"/scripts/slash-commands.js": [
		"SlashCommandParser", "SlashCommand", "SlashCommandArgument", "SlashCommandNamedArgument",
		"SlashCommandEnumValue", "SlashCommandClosure", "ARGUMENT_TYPE",
		"registerSlashCommand", "executeSlashCommands", "executeSlashCommandsWithOptions"
	],
	"/scripts/slash-commands/SlashCommand.js": ["SlashCommand"],
	"/scripts/slash-commands/SlashCommandParser.js": ["SlashCommandParser"],
	"/scripts/slash-commands/SlashCommandArgument.js": ["ARGUMENT_TYPE", "SlashCommandArgument", "SlashCommandNamedArgument"],
	"/scripts/slash-commands/SlashCommandEnumValue.js": ["SlashCommandEnumValue"],
	"/scripts/slash-commands/SlashCommandClosure.js": ["SlashCommandClosure"],
	"/scripts/utils.js": ["uuidv4", "timestampToMoment", "delay", "debounce", "isTrueBoolean", "getStringHash", "copyText"],
	"/scripts/openai.js": ["oai_settings", "chatCompletionSettings", "getChatCompletionModel"],
	"/scripts/popup.js": ["callGenericPopup", "callPopup", "Popup", "POPUP_TYPE", "POPUP_RESULT"],
	"/scripts/macros.js": ["MacrosParser", "macros", "registerMacro", "unregisterMacro", "substituteParams", "substituteParamsExtended"],
	"/scripts/macros/macro-system.js": ["macros", "registerMacro", "unregisterMacro"],
	"/scripts/chats.js": ["getCurrentChatId", "clearChat", "reloadCurrentChat", "saveChat", "saveChatConditional"],
	"/scripts/power-user.js": ["power_user", "powerUserSettings"],
	"/scripts/tokenizers.js": ["tokenizers", "getTokenCount", "getTokenCountAsync", "getTextTokens", "getTokenizerModel"],
	"/scripts/variables.js": [
		"getLocalVariable", "setLocalVariable", "deleteLocalVariable", "addLocalVariable", "existsLocalVariable",
		"getGlobalVariable", "setGlobalVariable", "deleteGlobalVariable", "addGlobalVariable", "existsGlobalVariable"
	],
	"/scripts/group-chats.js": ["groups", "selected_group"],
	"/scripts/loader.js": ["showLoader", "hideLoader", "loader"],
	"/scripts/i18n.js": ["getCurrentLocale", "t", "translate"],
	"/scripts/RossAscends-mods.js": ["isMobile", "humanizedDateTime"],
	"/scripts/extensions/gallery/index.js": ["listGallery", "showGallery", "getGalleryFolders", "refreshGallery"]
};

function normalizeStEsmPath(specifier) {
	if (typeof specifier !== "string") return null;
	const clean = specifier.trim().replace(/[?#][\s\S]*$/, "");
	if (!clean) return null;
	if (/^(?:https?:|data:|blob:|\/api\/dsh-tavern\/)/i.test(clean)) return null;
	const normalized = "/" + clean.replace(/^(?:\.\.\/|\.\/|\/)+/, "");
	if (Object.prototype.hasOwnProperty.call(ST_ESM_MODULE_EXPORTS, normalized)) return normalized;
	return null;
}

function installStEsmShim(targetWindow) {
	const win = targetWindow || window;
	if (typeof win.__DSH_ST_ESM_SHIM__ === "function") return win.__DSH_ST_ESM_SHIM__;

	function getCtx() {
		if (win.SillyTavern && typeof win.SillyTavern.getContext === "function") return win.SillyTavern.getContext();
		return win.SillyTavern || {};
	}

	function delay(ms) {
		return new Promise(function (resolve) { setTimeout(resolve, Number(ms) || 0); });
	}

	function debounce(fn, wait) {
		let timer = null;
		return function () {
			const self = this, args = arguments;
			if (timer !== null) clearTimeout(timer);
			timer = setTimeout(function () { timer = null; fn.apply(self, args); }, Number(wait) || 0);
		};
	}

	function isTrueBoolean(value) {
		if (typeof value === "boolean") return value;
		return String(value || "").toLowerCase() === "true";
	}

	function getStringHash(value, seed) {
		const text = String(value || "");
		let h1 = 0xdeadbeef ^ (Number(seed) || 0), h2 = 0x41c6ce57 ^ (Number(seed) || 0);
		for (let i = 0; i < text.length; i++) {
			const c = text.charCodeAt(i);
			h1 = Math.imul(h1 ^ c, 2654435761);
			h2 = Math.imul(h2 ^ c, 1597334677);
		}
		h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
		h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
		return 4294967296 * (2097151 & h2) + (h1 >>> 0);
	}

	function buildModuleNamespace(modulePath) {
		const ns = Object.create(null);
		const names = ST_ESM_MODULE_EXPORTS[modulePath] || [];
		const getters = {
			chat_metadata: function () { return getCtx().chatMetadata || {}; },
			this_chid: function () { return getCtx().characterId; },
			extension_prompts: function () { return getCtx().extensionPrompts || {}; },
			extension_settings: function () { return getCtx().extensionSettings || {}; },
			main_api: function () { return getCtx().mainApi || "openai"; },
			max_context: function () { return getCtx().maxContext || 32768; },
			online_status: function () { return getCtx().onlineStatus || "connected"; },
			oai_settings: function () { return getCtx().chatCompletionSettings || {}; },
			power_user: function () { return getCtx().powerUserSettings || {}; },
			selected_group: function () { return getCtx().groupId ?? null; },
			world_info: function () { return getCtx().dshWorldInfo?.info; },
			worldInfoCache: function () { return getCtx().dshWorldInfo?.cache; },
			charSetAuxWorlds: function () { return getCtx().dshWorldInfo?.setAdditional; },
			world_names: function () { const c = getCtx(); return c.dshWorldInfo?.names ?? c.getWorldInfoNames?.() ?? []; },
			updateWorldInfoList: function () { return getCtx().updateWorldInfoList || (async function () {}); },
			reloadEditor: function () { return getCtx().reloadWorldInfoEditor || (function () {}); },
			user_avatar: function () { return String(getCtx().name1 || "User") + ".png"; },
			currentUser: function () { return getCtx().user || { handle: "default-user", name: "local" }; },
			getCurrentUserHandle: function () { return function () { return getCtx().userHandle || "default-user"; }; },
			getUserAvatar: function () { return function () { return String(getCtx().name1 || "User") + ".png"; }; },
			MacrosParser: function () {
				const c = getCtx();
				return {
					registerMacro: c.registerMacro,
					unregisterMacro: c.unregisterMacro
				};
			},
			getContext: function () { return function () { return getCtx(); }; },
			delay: function () { return delay; },
			debounce: function () { return debounce; },
			isTrueBoolean: function () { return isTrueBoolean; },
			getStringHash: function () { return getStringHash; },
			copyText: function () { return win.TavernHelper?.builtin?.copyText || function () {}; },
			t: function () { return function (s) { return String(s || ""); }; },
			translate: function () { return function (s) { return String(s || ""); }; },
			getLocalVariable: function () { return function (k) { return getCtx().variables?.local?.get?.(k); }; },
			setLocalVariable: function () { return function (k, v) { return getCtx().variables?.local?.set?.(k, v); }; },
			deleteLocalVariable: function () { return function (k) { return getCtx().variables?.local?.del?.(k); }; },
			addLocalVariable: function () { return function (k, v) { return getCtx().variables?.local?.add?.(k, v); }; },
			existsLocalVariable: function () { return function (k) { return getCtx().variables?.local?.has?.(k); }; },
			getGlobalVariable: function () {
				return function (k) { return win.getVariables?.({ type: "global" })?.[k]; };
			},
			setGlobalVariable: function () {
				return function (k, v) { return win.insertOrAssignVariables?.({ [k]: v }, { type: "global" }); };
			},
			deleteGlobalVariable: function () {
				return function (k) { return win.deleteVariable?.(k, { type: "global" }); };
			},
			addGlobalVariable: function () {
				return function (k, v) {
					const cur = win.getVariables?.({ type: "global" })?.[k];
					const next = Number.isFinite(Number(cur)) && Number.isFinite(Number(v)) ? Number(cur) + Number(v) : String(cur ?? "") + String(v ?? "");
					return win.insertOrAssignVariables?.({ [k]: next }, { type: "global" });
				};
			},
			existsGlobalVariable: function () {
				return function (k) { return Object.prototype.hasOwnProperty.call(win.getVariables?.({ type: "global" }) || {}, k); };
			},
			listGallery: function () {
				return async function (characterName) {
					try {
						if (typeof win.fetch !== "function") return [];
						const c = getCtx();
						const folder = String(characterName || c.name2 || "").trim();
						const headers = Object.assign({ "Content-Type": "application/json" }, typeof c.getRequestHeaders === "function" ? c.getRequestHeaders() : {});
						const res = await win.fetch("/api/images/list", {
							method: "POST",
							headers: headers,
							body: JSON.stringify({ folder: folder })
						});
						if (!res || !res.ok) return [];
						const data = await res.json();
						return Array.isArray(data) ? data : (Array.isArray(data && data.images) ? data.images : []);
					} catch (_) {
						return [];
					}
				};
			},
			showGallery: function () { return async function () { return false; }; },
			getGalleryFolders: function () { return async function () { return []; }; },
			refreshGallery: function () { return async function () { return []; }; }
		};

		for (const name of names) {
			Object.defineProperty(ns, name, {
				enumerable: true,
				configurable: true,
				get: function () {
					if (Object.prototype.hasOwnProperty.call(getters, name)) return getters[name]();
					const live = getCtx();
					if (name in live) return live[name];
					if (name in win) return win[name];
					return undefined;
				}
			});
		}
		ns.default = modulePath === "/scripts/st-context.js" ? ns.getContext : ns;
		return ns;
	}

	function disposeBlobUrls() {
		const cache = win.__dshStEsmBlobUrls;
		let revoked = 0;
		if (cache && typeof cache === "object") {
			const revoke = win.URL && typeof win.URL.revokeObjectURL === "function"
				? function (url) { win.URL.revokeObjectURL(url); }
				: (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function" ? function (url) { URL.revokeObjectURL(url); } : null);
			for (const key of Object.keys(cache)) {
				const url = cache[key];
				if (typeof url === "string" && url.startsWith("blob:") && revoke) {
					try { revoke(url); revoked += 1; } catch (_) {}
				}
				delete cache[key];
			}
		}
		return revoked;
	}

	win.__DSH_ST_ESM_SHIM__ = function (specifier) {
		const normalized = normalizeStEsmPath(specifier);
		if (!normalized) return Object.create(null);
		return buildModuleNamespace(normalized);
	};
	win.__DSH_ST_ESM_SHIM__.supportedModules = Object.freeze(Object.keys(ST_ESM_MODULE_EXPORTS));
	win.__DSH_ST_ESM_SHIM__.dispose = disposeBlobUrls;
	if (typeof win.addEventListener === "function") {
		win.addEventListener("pagehide", disposeBlobUrls, { once: true });
		win.addEventListener("unload", disposeBlobUrls, { once: true });
	}
	return win.__DSH_ST_ESM_SHIM__;
}

function revokeStEsmVirtualModuleUrls(targetWindow) {
	const win = targetWindow || (typeof window !== "undefined" ? window : null);
	if (!win) return 0;
	if (win.__DSH_ST_ESM_SHIM__ && typeof win.__DSH_ST_ESM_SHIM__.dispose === "function") {
		return win.__DSH_ST_ESM_SHIM__.dispose();
	}
	const cache = win.__dshStEsmBlobUrls;
	let revoked = 0;
	if (cache && typeof cache === "object") {
		const revoke = win.URL && typeof win.URL.revokeObjectURL === "function"
			? function (url) { win.URL.revokeObjectURL(url); }
			: (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function" ? function (url) { URL.revokeObjectURL(url); } : null);
		for (const key of Object.keys(cache)) {
			const url = cache[key];
			if (typeof url === "string" && url.startsWith("blob:") && revoke) {
				try { revoke(url); revoked += 1; } catch (_) {}
			}
			delete cache[key];
		}
	}
	return revoked;
}

function getStEsmVirtualModuleUrl(normalizedPath, targetWindow, options) {
	const useDataUrl = Boolean(options && options.useDataUrl);
	const win = targetWindow || (typeof window !== "undefined" ? window : null);
	const cacheKey = useDataUrl ? "__dshStEsmDataUrls" : "__dshStEsmBlobUrls";
	const cache = win ? (win[cacheKey] || (win[cacheKey] = Object.create(null))) : null;
	if (cache && cache[normalizedPath]) return cache[normalizedPath];
	const names = ST_ESM_MODULE_EXPORTS[normalizedPath] || [];
	const lines = [
		"const __m = globalThis.__DSH_ST_ESM_SHIM__(" + JSON.stringify(normalizedPath) + ");"
	];
	for (const name of names) {
		lines.push("export const " + name + " = __m." + name + ";");
	}
	lines.push("export default __m.default;");
	const code = lines.join("\n") + "\n";
	let url;
	if (!useDataUrl && win && typeof win.Blob === "function" && win.URL && typeof win.URL.createObjectURL === "function") {
		url = win.URL.createObjectURL(new win.Blob([code], { type: "text/javascript" }));
	} else {
		url = "data:text/javascript;charset=utf-8," + encodeURIComponent(code);
	}
	if (cache) cache[normalizedPath] = url;
	return url;
}

function rewriteStEsmImports(source, targetWindow, options) {
	let output = String(source ?? "");
	// 1. Dynamic imports: import("/script.js") -> Promise.resolve(globalThis.__DSH_ST_ESM_SHIM__("/script.js"))
	output = output.replace(/\bimport\s*\(\s*(["'])([^"'\r\n]+)\1\s*\)/g, function (match, _quote, specifier) {
		const normalized = normalizeStEsmPath(specifier);
		if (!normalized) return match;
		return "Promise.resolve(globalThis.__DSH_ST_ESM_SHIM__(" + JSON.stringify(normalized) + "))";
	});
	// 2. Static imports: import ... from "/script.js" -> import ... from "<blob-or-data-url>"
	output = output.replace(/(\b(?:from|import)\s*)(["'])([^"'\r\n]+)\2/g, function (match, prefix, quote, specifier) {
		const normalized = normalizeStEsmPath(specifier);
		if (!normalized) return match;
		const virtualUrl = getStEsmVirtualModuleUrl(normalized, targetWindow, options);
		return prefix + quote + virtualUrl + quote;
	});
	return output;
}
