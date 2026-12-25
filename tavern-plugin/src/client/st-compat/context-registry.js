// ST Virtual Context registry: completes SillyTavern.getContext() and window.SillyTavern
// against upstream public/scripts/st-context.js while staying decoupled from DSH internals.
function installStVirtualContext(options) {
	const {
		window: win,
		facade,
		context,
		copy,
		request,
		readCharacter,
		exposeCharacterScripts,
		saveChatData,
		saveExtensionSettings,
		extensionSettings,
		HelperPopup,
		tavernEvents
	} = options;

	const safeCopy = typeof copy === "function"
		? copy
		: function (value) {
			if (value === undefined) return undefined;
			try { return structuredClone(value); }
			catch (_) { return JSON.parse(JSON.stringify(value)); }
		};

	// --- 1. Shared Macro Registry (registerMacro / unregisterMacro / substituteParams) ---
	const customMacros = win.__dshTavernCustomMacros instanceof Map
		? win.__dshTavernCustomMacros
		: (win.__dshTavernCustomMacros = new Map());

	function normalizeMacroKey(key) {
		return String(key ?? "").trim().replace(/^\{\{|\}\}$/g, "").trim();
	}

	let macroSyncScheduled = false;
	let macroSyncUnloading = false;
	function markMacroSyncUnloading() {
		macroSyncUnloading = true;
	}
	if (win && typeof win.addEventListener === "function") {
		win.addEventListener("pagehide", markMacroSyncUnloading, { once: true });
		win.addEventListener("unload", markMacroSyncUnloading, { once: true });
	}
	function resolveMacroOptions(descriptionOrOptions, maybeOptions) {
		if (maybeOptions && typeof maybeOptions === "object") {
			return {
				description: typeof descriptionOrOptions === "string" ? descriptionOrOptions : "",
				syncToServer: maybeOptions.syncToServer !== false
			};
		}
		if (descriptionOrOptions && typeof descriptionOrOptions === "object") {
			return {
				description: typeof descriptionOrOptions.description === "string" ? descriptionOrOptions.description : "",
				syncToServer: descriptionOrOptions.syncToServer !== false
			};
		}
		return {
			description: typeof descriptionOrOptions === "string" ? descriptionOrOptions : "",
			syncToServer: true
		};
	}
	function snapshotCustomMacros() {
		const out = Object.create(null);
		for (const [lookupKey, entry] of customMacros.entries()) {
			if (!lookupKey || !entry || entry.syncToServer === false) continue;
			out[lookupKey] = evaluateMacroValue(entry);
		}
		return Object.assign({}, out);
	}
	function scheduleCustomMacroSync() {
		if (macroSyncUnloading || macroSyncScheduled || typeof request !== "function") return;
		macroSyncScheduled = true;
		Promise.resolve().then(function () {
			macroSyncScheduled = false;
			if (macroSyncUnloading) return;
			try {
				Promise.resolve(request("syncTavernCustomMacros", { macros: snapshotCustomMacros() })).catch(function () {});
			} catch (_) {}
		});
	}

	function registerMacro(key, valueOrFn, description, options) {
		const normalized = normalizeMacroKey(key);
		if (!normalized) return false;
		const resolved = resolveMacroOptions(description, options);
		const lookupKey = normalized.toLowerCase();
		customMacros.set(lookupKey, {
			key: normalized,
			value: valueOrFn,
			description: resolved.description,
			syncToServer: resolved.syncToServer
		});
		if (resolved.syncToServer) scheduleCustomMacroSync();
		return true;
	}

	function unregisterMacro(key, options) {
		const normalized = normalizeMacroKey(key);
		if (!normalized) return false;
		const lookupKey = normalized.toLowerCase();
		const existing = customMacros.get(lookupKey);
		const deleted = customMacros.delete(lookupKey);
		const syncOpt = !(options && typeof options === "object" && options.syncToServer === false);
		if (deleted && syncOpt && (!existing || existing.syncToServer !== false) && !macroSyncUnloading) {
			scheduleCustomMacroSync();
		}
		return deleted;
	}

	function evaluateMacroValue(entry, extraArg) {
		if (!entry) return "";
		const raw = entry.value;
		if (typeof raw === "function") {
			try {
				const result = raw(extraArg);
				return result === undefined || result === null ? "" : String(result);
			} catch (_) {
				return "";
			}
		}
		return raw === undefined || raw === null ? "" : String(raw);
	}

	function expandRegisteredMacros(text, additionalMacro) {
		let output = String(text ?? "");
		const extraMap = new Map();
		if (additionalMacro && typeof additionalMacro === "object") {
			for (const [k, v] of Object.entries(additionalMacro)) {
				const nk = normalizeMacroKey(k);
				if (nk) extraMap.set(nk.toLowerCase(), { key: nk, value: v, description: "" });
			}
		}
		if (customMacros.size === 0 && extraMap.size === 0) return output;
		return output.replace(/\{\{\s*([^{}:]+?)(?:::([^{}]*))?\s*\}\}/g, function (match, name, arg) {
			const lookup = String(name || "").trim().toLowerCase();
			if (extraMap.has(lookup)) return evaluateMacroValue(extraMap.get(lookup), arg);
			if (customMacros.has(lookup)) return evaluateMacroValue(customMacros.get(lookup), arg);
			return match;
		});
	}

	// Expose helper so helper-macro-api / helper-compat-api can expand registered macros seamlessly.
	win.__dshTavernExpandCustomMacros = expandRegisteredMacros;

	const DEFAULT_AVATAR_URL = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2232%22%20fill%3D%22%23d8dee9%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2224%22%20r%3D%2211%22%20fill%3D%22%238896ab%22%2F%3E%3Cpath%20d%3D%22M14%2054c2-11%2010-16%2018-16s16%205%2018%2016%22%20fill%3D%22%238896ab%22%2F%3E%3C%2Fsvg%3E";
	function validAvatarUrl(value) {
		if (typeof value !== "string") return "";
		const trimmed = value.trim();
		if (!trimmed || trimmed.toLowerCase() === "none" || trimmed.includes("{{")) return "";
		return /^(?:\/|https?:\/\/|data:|blob:)/i.test(trimmed) ? trimmed : "";
	}
	function resolveFallbackAvatar(kind) {
		const state = typeof context === "function" ? (context() || {}) : {};
		const candidates = kind === "user"
			? [
				state.userAvatarPath, state.userAvatar, state.user_avatar,
				state.playerPersona && state.playerPersona.avatarUrl, state.playerPersona && state.playerPersona.avatar,
				facade && facade.userAvatar, facade && facade.user_avatar,
				powerUserSettings && powerUserSettings.persona_avatar,
				win && win.user_avatar
			]
			: [
				state.charAvatarPath, state.characterAvatar, state.charAvatar, state.char_avatar,
				state.character && state.character.avatarUrl, state.character && state.character.imageUrl, state.character && state.character.avatar,
				facade && facade.characterAvatar, facade && facade.charAvatar,
				win && win.char_avatar
			];
		for (const candidate of candidates) {
			const valid = validAvatarUrl(candidate);
			if (valid) return valid;
		}
		return DEFAULT_AVATAR_URL;
	}

	function substituteParams(content, name1Override, name2Override, _original, _group, _replaceCard, additionalMacro) {
		let text = String(content ?? "");
		if (name1Override !== undefined && name1Override !== null) {
			text = text.replace(/\{\{\s*user\s*\}\}|<user>/gi, String(name1Override));
		}
		if (name2Override !== undefined && name2Override !== null) {
			text = text.replace(/\{\{\s*char\s*\}\}|<char>/gi, String(name2Override));
		}
		if (additionalMacro && typeof additionalMacro === "object") {
			text = expandRegisteredMacros(text, additionalMacro);
		}
		if (typeof win.substitudeMacros === "function") {
			text = win.substitudeMacros(text);
		}
		text = expandRegisteredMacros(text, additionalMacro);
		if (/\{\{\s*(?:userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*\}\}/i.test(text)) {
			text = text.replace(/\{\{\s*(userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*\}\}/gi, function (_match, name) {
				const lower = String(name || "").toLowerCase();
				return resolveFallbackAvatar(lower === "useravatarpath" || lower === "user_avatar" ? "user" : "char");
			});
		}
		return text;
	}

	function substituteParamsExtended(content, additionalMacro) {
		return substituteParams(content, undefined, undefined, undefined, undefined, undefined, additionalMacro);
	}

	const macrosRegistry = Object.freeze({
		registerMacro: registerMacro,
		unregisterMacro: unregisterMacro,
		getMacro: function (key) {
			const entry = customMacros.get(normalizeMacroKey(key).toLowerCase());
			return entry ? Object.assign({}, entry) : undefined;
		},
		listMacros: function () {
			return Array.from(customMacros.values()).map(function (entry) { return entry.key; });
		}
	});

	const macrosSystem = Object.freeze({
		register: function (name, opts) {
			if (opts && typeof opts === "object" && !Array.isArray(opts)) {
				return registerMacro(name, opts.handler !== undefined ? opts.handler : opts.value, opts.description, opts);
			}
			return registerMacro(name, opts);
		},
		unregister: unregisterMacro,
		registry: macrosRegistry
	});

	// --- 2. Slash Command Registry & Compatible Classes ---
	const ARGUMENT_TYPE = Object.freeze({
		STRING: "string",
		NUMBER: "number",
		BOOLEAN: "boolean",
		LIST: "list",
		RANGE: "range",
		SUBCOMMAND: "subcommand",
		CLOSURE: "closure",
		VARIABLE_NAME: "variable_name"
	});

	class SlashCommandEnumValue {
		constructor(value, description, type, enumType) {
			this.value = value;
			this.description = description || "";
			this.type = type || "enum";
			this.enumType = enumType || "";
		}
	}

	class SlashCommandArgument {
		constructor(props) {
			const p = props && typeof props === "object" ? props : {};
			this.description = String(p.description || "");
			this.typeList = Array.isArray(p.typeList) ? p.typeList.slice() : (p.typeList ? [p.typeList] : [ARGUMENT_TYPE.STRING]);
			this.isRequired = Boolean(p.isRequired);
			this.acceptsMultiple = Boolean(p.acceptsMultiple);
			this.defaultValue = p.defaultValue;
			this.enumList = Array.isArray(p.enumList) ? p.enumList.slice() : [];
			this.enumProvider = typeof p.enumProvider === "function" ? p.enumProvider : null;
			this.forceEnum = Boolean(p.forceEnum);
		}
		static fromProps(props) {
			return new SlashCommandArgument(props);
		}
	}

	class SlashCommandNamedArgument extends SlashCommandArgument {
		constructor(props) {
			super(props);
			const p = props && typeof props === "object" ? props : {};
			this.name = String(p.name || "");
			this.aliasList = Array.isArray(p.aliasList) ? p.aliasList.slice() : [];
		}
		static fromProps(props) {
			return new SlashCommandNamedArgument(props);
		}
	}

	class SlashCommandClosure {
		constructor(rawText, scope) {
			this.rawText = String(rawText || "");
			this.scope = scope && typeof scope === "object" ? scope : {};
			this.executorList = [];
		}
		async execute(namedArgs, unnamedArgs) {
			let source = this.rawText;
			if (namedArgs && typeof namedArgs === "object") {
				for (const [k, v] of Object.entries(namedArgs)) {
					source = source.replace(new RegExp("\\{\\{\\s*var::" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\}\\}", "gi"), String(v ?? ""));
				}
			}
			if (unnamedArgs !== undefined && unnamedArgs !== null) {
				source = source.replace(/\{\{\s*pipe\s*\}\}/gi, String(unnamedArgs));
			}
			if (typeof win.triggerSlash === "function") {
				const pipe = await win.triggerSlash(source);
				return { pipe: pipe === undefined || pipe === null ? "" : String(pipe), isError: false, isAborted: false };
			}
			return { pipe: "", isError: false, isAborted: false };
		}
		getCopy() {
			return new SlashCommandClosure(this.rawText, Object.assign({}, this.scope));
		}
		toString() {
			return this.rawText;
		}
	}

	class SlashCommand {
		constructor(props) {
			const p = props && typeof props === "object" ? props : {};
			this.name = String(p.name || "").replace(/^\/+/, "").trim();
			this.callback = typeof p.callback === "function" ? p.callback : function () { return ""; };
			this.aliases = Array.isArray(p.aliases) ? p.aliases.map(function (a) { return String(a || "").replace(/^\/+/, "").trim(); }).filter(Boolean) : [];
			this.returns = String(p.returns || "");
			this.namedArgumentList = Array.isArray(p.namedArgumentList) ? p.namedArgumentList.slice() : [];
			this.unnamedArgumentList = Array.isArray(p.unnamedArgumentList) ? p.unnamedArgumentList.slice() : [];
			this.helpString = String(p.helpString || "");
			this.splitUnnamedArgument = Boolean(p.splitUnnamedArgument);
			this.splitUnnamedArgumentCount = Number.isFinite(p.splitUnnamedArgumentCount) ? p.splitUnnamedArgumentCount : undefined;
		}
		static fromProps(props) {
			return new SlashCommand(props);
		}
	}

	const slashCommandRegistry = win.__dshTavernSlashCommands && typeof win.__dshTavernSlashCommands === "object"
		? win.__dshTavernSlashCommands
		: (win.__dshTavernSlashCommands = Object.create(null));

	class SlashCommandParser {
		static commands = slashCommandRegistry;
		static addCommandObject(cmd) {
			if (!cmd || typeof cmd !== "object") return;
			const command = cmd instanceof SlashCommand ? cmd : SlashCommand.fromProps(cmd);
			const primary = String(command.name || "").replace(/^\/+/, "").trim().toLowerCase();
			if (!primary) return;
			slashCommandRegistry[primary] = command;
			if (command.name !== primary) slashCommandRegistry[command.name] = command;
			for (const alias of command.aliases || []) {
				const normalized = String(alias || "").replace(/^\/+/, "").trim().toLowerCase();
				if (normalized) slashCommandRegistry[normalized] = command;
			}
		}
		static removeCommand(name) {
			const normalized = String(name || "").replace(/^\/+/, "").trim().toLowerCase();
			if (!normalized) return false;
			const existed = Object.prototype.hasOwnProperty.call(slashCommandRegistry, normalized);
			delete slashCommandRegistry[normalized];
			return existed;
		}
		constructor() {
			this.commands = slashCommandRegistry;
		}
		parse(text, _verify, scope) {
			return new SlashCommandClosure(String(text || ""), scope);
		}
		async execute(text, options) {
			return executeSlashCommandsWithOptions(text, options);
		}
	}

	function registerSlashCommand(name, callback, aliases, helpString, returns, splitUnnamedArgument) {
		SlashCommandParser.addCommandObject(SlashCommand.fromProps({
			name: name,
			callback: callback,
			aliases: Array.isArray(aliases) ? aliases : [],
			helpString: helpString || "",
			returns: returns || "",
			splitUnnamedArgument: Boolean(splitUnnamedArgument)
		}));
	}

	async function executeSlashCommandsWithOptions(text, _options) {
		try {
			const raw = typeof win.triggerSlash === "function" ? await win.triggerSlash(String(text || "")) : "";
			if (raw && typeof raw === "object" && Object.prototype.hasOwnProperty.call(raw, "pipe")) {
				return {
					pipe: raw.pipe === undefined || raw.pipe === null ? "" : String(raw.pipe),
					isError: Boolean(raw.isError),
					isAborted: Boolean(raw.isAborted),
					abortReason: raw.abortReason
				};
			}
			return { pipe: raw === undefined || raw === null ? "" : String(raw), isError: false, isAborted: false };
		} catch (error) {
			return { pipe: "", isError: true, errorMessage: String(error && error.message || error), isAborted: false };
		}
	}

	async function executeSlashCommands(text) {
		return executeSlashCommandsWithOptions(text);
	}

	// --- 3. Generation & Control ---
	function adaptGenerateRawConfig(input) {
		if (typeof input === "string") {
			return { ordered_prompts: [{ role: "user", content: input }] };
		}
		if (!input || typeof input !== "object" || Array.isArray(input)) {
			return { ordered_prompts: [{ role: "user", content: "" }] };
		}
		const hasStFields = Object.prototype.hasOwnProperty.call(input, "prompt")
			|| Object.prototype.hasOwnProperty.call(input, "systemPrompt")
			|| Object.prototype.hasOwnProperty.call(input, "prefill")
			|| Object.prototype.hasOwnProperty.call(input, "quietPrompt");
		const hasHelperFields = Array.isArray(input.ordered_prompts)
			|| Object.prototype.hasOwnProperty.call(input, "user_input")
			|| Object.prototype.hasOwnProperty.call(input, "injects")
			|| Object.prototype.hasOwnProperty.call(input, "overrides");
		if (hasHelperFields && !hasStFields) {
			return safeCopy(input);
		}
		const ordered = [];
		if (typeof input.systemPrompt === "string" && input.systemPrompt.trim()) {
			ordered.push({ role: "system", content: input.systemPrompt });
		}
		const promptText = input.prompt !== undefined ? input.prompt : input.quietPrompt;
		if (typeof promptText === "string") {
			ordered.push({ role: "user", content: promptText });
		} else if (Array.isArray(promptText)) {
			for (const msg of promptText) {
				if (msg && typeof msg === "object" && typeof msg.content === "string") {
					ordered.push({ role: msg.role || "user", content: msg.content });
				} else if (typeof msg === "string") {
					ordered.push({ role: "user", content: msg });
				}
			}
		}
		if (typeof input.prefill === "string" && input.prefill.trim()) {
			ordered.push({ role: "assistant", content: input.prefill });
		}
		if (!ordered.length) ordered.push({ role: "user", content: "" });
		const adapted = { ordered_prompts: ordered };
		if (input.should_stream !== undefined) adapted.should_stream = Boolean(input.should_stream);
		if (input.generation_id !== undefined) adapted.generation_id = String(input.generation_id);
		if (input.max_chat_history !== undefined) adapted.max_chat_history = input.max_chat_history;
		return adapted;
	}

	async function stGenerateRaw(input) {
		const target = typeof win.generateRaw === "function"
			? win.generateRaw
			: (win.TavernHelper && typeof win.TavernHelper.generateRaw === "function" ? win.TavernHelper.generateRaw : null);
		if (!target) throw new Error("generateRaw 尚未就绪");
		return await target(adaptGenerateRawConfig(input));
	}

	async function stGenerateQuietPrompt(optionsOrPrompt, _quietToLoud, _skipWIAN, _quietImage, _quietName, _responseLength, _noContext) {
		if (optionsOrPrompt && typeof optionsOrPrompt === "object" && !Array.isArray(optionsOrPrompt)) {
			return await stGenerateRaw({
				prompt: optionsOrPrompt.quietPrompt ?? optionsOrPrompt.prompt ?? "",
				systemPrompt: optionsOrPrompt.systemPrompt,
				prefill: optionsOrPrompt.prefill
			});
		}
		return await stGenerateRaw(String(optionsOrPrompt ?? ""));
	}

	let stoppingGeneration = false;
	async function stStopGeneration() {
		if (stoppingGeneration) return false;
		stoppingGeneration = true;
		let stopped = false;
		try {
			if (typeof win.stopAllGeneration === "function") {
				try { stopped = Boolean(await win.stopAllGeneration()) || stopped; } catch (_) {}
			} else if (typeof request === "function") {
				try {
					const res = await request("stopAllTavernHelperGeneration", {});
					stopped = Boolean(res && res.stopped) || stopped;
				} catch (_) {}
			}
			try {
				const hostWin = (win.parent && win.parent !== win) ? win.parent : win;
				const stopBtn = hostWin && hostWin.document && typeof hostWin.document.getElementById === "function"
					? hostWin.document.getElementById("mes_stop")
					: null;
				const stopBtnVisible = Boolean(
					stopBtn && (stopBtn.__dshStProxyVisible === true || (!stopBtn.hidden && (!stopBtn.style || stopBtn.style.display !== "none")))
				);
				if (stopBtnVisible && typeof stopBtn.click === "function") {
					stopBtn.click();
					stopped = true;
				}
			} catch (_) {}
		} finally {
			stoppingGeneration = false;
		}
		return stopped;
	}

	let sendButtonsDeactivated = false;
	function deactivateSendButtons() { sendButtonsDeactivated = true; }
	function activateSendButtons() { sendButtonsDeactivated = false; }

	async function updateMessageBlock(messageId) {
		if (typeof win.refreshOneMessage === "function") {
			return await win.refreshOneMessage(messageId);
		}
	}

	// --- 4. Characters (lazy json_data + cached mutable view for saveCharacter) & Chat ---
	let cachedCharSource = null;
	let cachedCharRevision = null;
	let cachedCharObject = null;

	function attachLazyJsonData(charObj) {
		if (!charObj || typeof charObj !== "object") return charObj;
		const existing = Object.getOwnPropertyDescriptor(charObj, "json_data");
		if (!existing || !existing.get) {
			Object.defineProperty(charObj, "json_data", {
				enumerable: true,
				configurable: true,
				get: function () {
					const payload = Object.assign({}, charObj.data || charObj);
					delete payload.json_data;
					return JSON.stringify(payload);
				}
			});
		}
		return charObj;
	}

	function buildCurrentCharacterView() {
		const state = context() || {};
		const source = typeof readCharacter === "function" ? readCharacter() : state.character;
		if (!source || typeof source !== "object") {
			cachedCharSource = null;
			cachedCharRevision = null;
			cachedCharObject = null;
			return null;
		}
		const revisionKey = String(state.chatId || "") + ":" + String(state.lifecycleRevision || 0) + ":" + String(state.stateRevision || 0) + ":" + String(state.characterScriptAccess?.token || "") + ":" + String(source.path || source.avatar || source.name || "");
		if (cachedCharObject && cachedCharSource === source && cachedCharRevision === revisionKey) {
			return cachedCharObject;
		}
		const current = safeCopy(source);
		if (!current.data) current.data = safeCopy(source);
		if (state.xiaobaixTasks !== undefined) {
			if (!current.data.extensions || typeof current.data.extensions !== "object") current.data.extensions = {};
			if (current.data.extensions["xiaobaix-tasks"] === undefined) {
				current.data.extensions["xiaobaix-tasks"] = safeCopy(state.xiaobaixTasks);
			}
		}
		const extensions = current.data.extensions;
		if (Array.isArray(extensions && extensions.TavernHelper_scripts)) {
			extensions.TavernHelper_scripts = extensions.TavernHelper_scripts.map(function (entry) {
				if (!entry || entry.type !== "script" || !entry.value || typeof entry.value !== "object" || Array.isArray(entry.value)) return entry;
				return Object.assign({}, entry.value, {
					type: entry.type,
					enabled: entry.enabled !== false && entry.disabled !== true && entry.value.enabled !== false && entry.value.disabled !== true
				});
			});
		}
		if (!current.path && state.character?.path) current.path = state.character.path;
		const name = current.data.name || current.name || state.characterName;
		current.avatar ||= String(state.character?.avatar || current.path || (name ? name + ".png" : ""));
		exposeCharacterScripts?.(current, state.characterScriptAccess);
		attachLazyJsonData(current);
		cachedCharSource = source;
		cachedCharRevision = revisionKey;
		cachedCharObject = current;
		return current;
	}

	function syncCharacterToVirtualDom(character) {
		try {
			const hostWin = (win.parent && win.parent !== win) ? win.parent : win;
			const bridge = hostWin && hostWin.__dshStVirtualDomBridge;
			if (bridge && typeof bridge.sync === "function") {
				bridge.sync({ character: character }, { window: hostWin, document: hostWin.document });
			}
		} catch (_) {}
	}

	async function postCharacterUpdate(payload, headers) {
		const response = await win.fetch("/api/characters/merge-attributes", {
			method: "POST",
			headers: headers,
			body: JSON.stringify(payload)
		});
		if (response && response.ok) {
			let body = null;
			try {
				if (typeof response.clone === "function") body = await response.clone().json();
				else if (typeof response.json === "function") body = await response.json();
			} catch (_) {}
			return body;
		}
		if (response && response.status === 404) {
			const fallback = await win.fetch("/api/characters/edit", {
				method: "POST",
				headers: headers,
				body: JSON.stringify(payload)
			});
			if (fallback && fallback.ok) return null;
		}
		throw new Error("保存角色卡失败: HTTP " + String(response && response.status || "unknown"));
	}

	async function saveCharacter() {
		const current = buildCurrentCharacterView();
		if (!current) return false;
		const data = current.data && typeof current.data === "object" ? current.data : current;
		const submitted = safeCopy(data);
		const originalRegexes = (cachedCharSource?.data || cachedCharSource)?.extensions?.regex_scripts;
		// Reading the session snapshot must not cause an unrelated edit to submit
		// its old Regex list over a newer library copy.
		if (context().characterResourceAccess && Array.isArray(originalRegexes)
			&& JSON.stringify(submitted.extensions?.regex_scripts) === JSON.stringify(originalRegexes)) {
			delete submitted.extensions.regex_scripts;
		}
		const payload = {
			avatar: current.avatar || current.path || "",
			name: data.name || current.name || "",
			description: data.description,
			personality: data.personality,
			scenario: data.scenario,
			first_mes: data.first_mes,
			mes_example: data.mes_example,
			creator_notes: data.creator_notes,
			system_prompt: data.system_prompt,
			post_history_instructions: data.post_history_instructions,
			alternate_greetings: Array.isArray(data.alternate_greetings) ? safeCopy(data.alternate_greetings) : undefined,
			tags: Array.isArray(data.tags) ? safeCopy(data.tags) : undefined,
			creator: data.creator,
			character_version: data.character_version,
			data: submitted
		};
		if (typeof win.fetch === "function") {
			const headers = typeof facade.getRequestHeaders === "function"
				? facade.getRequestHeaders()
				: { "Content-Type": "application/json", "X-CSRF-Token": "dsh-tavern" };
			const body = await postCharacterUpdate(payload, headers);
			syncCharacterToVirtualDom(body && body.card && typeof body.card === "object" ? body.card : payload);
			return true;
		}
		return false;
	}

	let saveCharacterTimer = null;
	let saveCharacterResolvers = [];
	function saveCharacterDebounced() {
		return new Promise(function (resolve, reject) {
			saveCharacterResolvers.push({ resolve: resolve, reject: reject });
			if (saveCharacterTimer !== null) clearTimeout(saveCharacterTimer);
			saveCharacterTimer = setTimeout(function () {
				saveCharacterTimer = null;
				const waiters = saveCharacterResolvers.slice();
				saveCharacterResolvers = [];
				saveCharacter().then(
					function (result) { for (const w of waiters) w.resolve(result); },
					function (error) { for (const w of waiters) w.reject(error); }
				);
			}, 250);
		});
	}

	// Extension writes carry only the changed extension fields. They travel
	// through their own per-card/chat queue so an acknowledgement can never
	// clear a newer edit made while that request was in flight.
	const extensionPatchStates = new Map();
	const extensionPatchUnsafeKeys = new Set(["__proto__", "constructor", "prototype"]);
	function extensionTargetIdentity(character) {
		return String(character && (character.path || character.avatar || character.name) || "");
	}
	function extensionTargetKey(character, headers) {
		const state = context() || {};
		const session = String(headers["X-DSH-Tavern-Session-Id"] || state.sessionId || "");
		return JSON.stringify([session, String(state.chatId || ""), String(state.lifecycleRevision || 0), extensionTargetIdentity(character)]);
	}
	function syncSavedExtensionTarget(state) {
		const now = context() || {};
		if (String(now.chatId || "") !== state.chatId || String(now.lifecycleRevision || 0) !== state.lifecycleRevision) return;
		const current = buildCurrentCharacterView();
		if (!current || extensionTargetIdentity(current) !== state.cardIdentity) return;
		syncCharacterToVirtualDom(current);
	}
	async function flushExtensionPatchState(state) {
		if (state.saving || state.pending.size === 0) return;
		state.saving = true;
		const fields = {};
		for (const [key, value] of state.pending) fields[key] = value;
		state.pending.clear();
		const waiters = state.waiters.splice(0);
		try {
			await postCharacterUpdate({ avatar: state.avatar, data: { extensions: fields } }, state.headers);
			if (state.pending.size === 0) syncSavedExtensionTarget(state);
			for (const waiter of waiters) waiter.resolve(true);
		} catch (error) {
			for (const waiter of waiters) waiter.reject(error);
		} finally {
			state.saving = false;
			if (state.pending.size > 0) {
				if (state.timer !== null) clearTimeout(state.timer);
				state.timer = setTimeout(function () {
					state.timer = null;
					void flushExtensionPatchState(state);
				}, 0);
			} else if (state.waiters.length === 0 && state.timer === null) {
				if (extensionPatchStates.get(state.key) === state) extensionPatchStates.delete(state.key);
			}
		}
	}
	function queueExtensionFields(characterId, fields) {
		const chars = facade.characters || [];
		const target = chars[Number(characterId) || 0] || chars[0];
		if (!target || !fields || typeof fields !== "object") return false;
		if (!target.data) target.data = {};
		if (!target.data.extensions || typeof target.data.extensions !== "object") target.data.extensions = {};
		const headers = typeof facade.getRequestHeaders === "function"
			? facade.getRequestHeaders()
			: { "Content-Type": "application/json", "X-CSRF-Token": "dsh-tavern" };
		const state = context() || {};
		const key = extensionTargetKey(target, headers);
		let patchState = extensionPatchStates.get(key);
		if (!patchState) {
			patchState = {
				key: key,
				avatar: target.avatar || target.path || target.name || "",
				headers: Object.assign({}, headers),
				cardIdentity: extensionTargetIdentity(target),
				chatId: String(state.chatId || ""),
				lifecycleRevision: String(state.lifecycleRevision || 0),
				pending: new Map(),
				waiters: [],
				timer: null,
				saving: false
			};
			extensionPatchStates.set(key, patchState);
		}
		let added = false;
		for (const [rawKey, rawValue] of Object.entries(fields)) {
			const field = String(rawKey);
			if (!field || extensionPatchUnsafeKeys.has(field)) continue;
			const value = safeCopy(rawValue);
			target.data.extensions[field] = safeCopy(value);
			patchState.pending.set(field, value);
			added = true;
		}
		if (!added) return Promise.resolve(false);
		return new Promise(function (resolve, reject) {
			patchState.waiters.push({ resolve: resolve, reject: reject });
			if (patchState.timer !== null) clearTimeout(patchState.timer);
			patchState.timer = setTimeout(function () {
				patchState.timer = null;
				void flushExtensionPatchState(patchState);
			}, 250);
		});
	}

	async function clearChat() {
		if (typeof win.triggerSlash === "function") {
			return await win.triggerSlash("/newchat");
		}
		return false;
	}

	// --- 5. Account / Storage / Groups / Tokenizers / Settings / Utils ---
	const accountStoragePrefix = "dsh-st-account:";
	const memoryAccountStorage = Object.create(null);

	function readAccountStorageBackend() {
		try {
			const ls = win.localStorage;
			if (ls && typeof ls.getItem === "function" && typeof ls.setItem === "function" && typeof ls.removeItem === "function") {
				return ls;
			}
		} catch (_) {}
		return null;
	}

	const accountStorage = {
		getItem: function (key) {
			const fullKey = accountStoragePrefix + String(key);
			const ls = readAccountStorageBackend();
			if (ls) {
				try { return ls.getItem(fullKey); } catch (_) {}
			}
			return Object.prototype.hasOwnProperty.call(memoryAccountStorage, fullKey) ? memoryAccountStorage[fullKey] : null;
		},
		setItem: function (key, value) {
			const fullKey = accountStoragePrefix + String(key);
			const text = String(value);
			const ls = readAccountStorageBackend();
			if (ls) {
				try { ls.setItem(fullKey, text); return; } catch (_) {}
			}
			memoryAccountStorage[fullKey] = text;
		},
		removeItem: function (key) {
			const fullKey = accountStoragePrefix + String(key);
			const ls = readAccountStorageBackend();
			if (ls) {
				try { ls.removeItem(fullKey); return; } catch (_) {}
			}
			delete memoryAccountStorage[fullKey];
		},
		clear: function () {
			const ls = readAccountStorageBackend();
			if (ls && typeof ls.length === "number" && typeof ls.key === "function") {
				try {
					const toRemove = [];
					for (let i = 0; i < ls.length; i++) {
						const k = ls.key(i);
						if (typeof k === "string" && k.startsWith(accountStoragePrefix)) toRemove.push(k);
					}
					for (const k of toRemove) ls.removeItem(k);
				} catch (_) {}
			}
			for (const k of Object.keys(memoryAccountStorage)) delete memoryAccountStorage[k];
		},
		key: function (index) {
			const keys = [];
			const ls = readAccountStorageBackend();
			if (ls && typeof ls.length === "number" && typeof ls.key === "function") {
				try {
					for (let i = 0; i < ls.length; i++) {
						const k = ls.key(i);
						if (typeof k === "string" && k.startsWith(accountStoragePrefix)) keys.push(k.slice(accountStoragePrefix.length));
					}
					return index >= 0 && index < keys.length ? keys[index] : null;
				} catch (_) {}
			}
			const memKeys = Object.keys(memoryAccountStorage).map(function (k) { return k.slice(accountStoragePrefix.length); });
			return index >= 0 && index < memKeys.length ? memKeys[index] : null;
		},
		get length() {
			const ls = readAccountStorageBackend();
			if (ls && typeof ls.length === "number" && typeof ls.key === "function") {
				try {
					let count = 0;
					for (let i = 0; i < ls.length; i++) {
						const k = ls.key(i);
						if (typeof k === "string" && k.startsWith(accountStoragePrefix)) count++;
					}
					return count;
				} catch (_) {}
			}
			return Object.keys(memoryAccountStorage).length;
		}
	};

	const tokenizers = Object.freeze({
		NONE: 0,
		GPT3: 1,
		CLASSIC: 2,
		LLAMA: 3,
		NERD: 4,
		NERD2: 5,
		BEST_MATCH: 99,
		OPENAI: 100
	});

	function estimateTokenCount(text, padding) {
		const raw = String(text ?? "");
		const pad = Number.isFinite(Number(padding)) ? Number(padding) : 0;
		if (!raw) return Math.max(0, pad);
		// Accurate CJK + Latin hybrid estimate (~1 token per CJK char, ~1 token per 4 Latin chars).
		let cjk = 0;
		let other = 0;
		for (let i = 0; i < raw.length; i++) {
			const code = raw.charCodeAt(i);
			if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3400 && code <= 0x4DBF) || (code >= 0x3000 && code <= 0x30FF) || (code >= 0xFF00 && code <= 0xFFEF) || (code >= 0xAC00 && code <= 0xD7AF)) {
				cjk++;
			} else {
				other++;
			}
		}
		return Math.max(0, cjk + Math.ceil(other / 4) + pad);
	}

	async function getTokenCountAsync(text, padding) {
		const raw = String(text ?? "");
		if (!raw) return Math.max(0, Number(padding) || 0);
		return estimateTokenCount(raw, padding);
	}

	function getTokenCount(text, padding) {
		return estimateTokenCount(text, padding);
	}

	function getTextTokens(_tokenizerType, text) {
		const count = estimateTokenCount(text, 0);
		const ids = new Array(count);
		for (let i = 0; i < count; i++) ids[i] = i + 1;
		return ids;
	}

	function getTokenizerModel() {
		const state = context() || {};
		return String(state.chatCompletionModel || "gpt-4o");
	}

	const chatCompletionSettings = Object.assign({
		chat_completion_source: "custom",
		openai_model: "",
		temperature: 1,
		frequency_penalty: 0,
		presence_penalty: 0,
		top_p: 1,
		top_k: 0,
		min_p: 0,
		repetition_penalty: 1,
		openai_max_context: 32768,
		openai_max_tokens: 4096,
		stream_openai: true,
		prompts: [],
		prompt_order: []
	}, facade.chatCompletionSettings || {});

	Object.defineProperty(chatCompletionSettings, "openai_model", {
		enumerable: true,
		configurable: true,
		get: function () { return String((context() || {}).chatCompletionModel || ""); },
		set: function () {}
	});

	const powerUserSettings = Object.assign({
		auto_fix_generated_markdown: false,
		trim_sentences: false,
		forbid_external_media: false,
		encode_tags: false,
		persona_description: "",
		personas: {},
		default_persona: "",
		fast_ui_mode: false,
		waifuMode: false,
		movingUI: false,
		noShadows: false,
		theme: "Default"
	}, facade.powerUserSettings || {});

	function getThumbnailUrl(type, file) {
		const target = String(file || "").trim();
		if (!target) return "";
		return "/thumbnail?type=" + encodeURIComponent(String(type || "avatar")) + "&file=" + encodeURIComponent(target);
	}

	async function renderExtensionTemplateAsync(_extensionName, _templateName, templateData) {
		if (templateData && typeof templateData === "object" && typeof templateData.html === "string") {
			return templateData.html;
		}
		return "";
	}

	function renderExtensionTemplate(_extensionName, _templateName, templateData) {
		if (templateData && typeof templateData === "object" && typeof templateData.html === "string") {
			return templateData.html;
		}
		return "";
	}

	function uuidv4() {
		if (win.crypto && typeof win.crypto.randomUUID === "function") return win.crypto.randomUUID();
		return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
			const r = Math.floor(Math.random() * 16);
			return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
		});
	}

	function humanizedDateTime(date) {
		const d = date ? new Date(date) : new Date();
		const pad = function (n) { return String(n).padStart(2, "0"); };
		return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
			+ " @" + pad(d.getHours()) + "h " + pad(d.getMinutes()) + "m " + pad(d.getSeconds()) + "s";
	}

	function callPopup(text, type, _inputValue, popupOptions) {
		if (typeof facade.callGenericPopup === "function") {
			return facade.callGenericPopup(text, type, "", popupOptions);
		}
		if (HelperPopup) {
			return new HelperPopup(text, type, "", popupOptions).show().then(function (result) { return result ? 1 : 0; });
		}
		return Promise.resolve(0);
	}

	async function writeExtensionField(characterId, key, value) {
		const field = String(key);
		if (!field) return false;
		const fields = {};
		Object.defineProperty(fields, field, { value: value, enumerable: true, configurable: true, writable: true });
		return await queueExtensionFields(characterId, fields);
	}

	async function writeExtensionFieldBulk(characterId, fields) {
		return await queueExtensionFields(characterId, fields);
	}

	// Ensure win.tavern_events is populated from the canonical ST_TAVERN_EVENTS registry.
	const baseEvents = tavernEvents && typeof tavernEvents === "object"
		? tavernEvents
		: (typeof ST_TAVERN_EVENTS === "object" && ST_TAVERN_EVENTS ? ST_TAVERN_EVENTS : null);
	win.tavern_events = Object.assign({}, baseEvents || {}, win.tavern_events || {});

	// --- 6. Attach all ST Virtual Context members to facade ---
	Object.defineProperty(facade, "characters", {
		enumerable: true,
		configurable: true,
		get: function () {
			const current = buildCurrentCharacterView();
			return current ? [current] : [];
		}
	});

	Object.defineProperty(facade, "user", {
		enumerable: true,
		configurable: true,
		get: function () {
			const state = context() || {};
			if (state.user && typeof state.user === "object") return Object.freeze(Object.assign({ handle: "default-user", name: "local" }, state.user));
			return Object.freeze({ handle: "default-user", name: String(state.playerName || "local") });
		}
	});

	Object.defineProperty(facade, "userHandle", {
		enumerable: true,
		configurable: true,
		get: function () { return facade.user.handle; }
	});

	Object.assign(facade, {
		// Generation & control
		generateRaw: stGenerateRaw,
		generateQuietPrompt: stGenerateQuietPrompt,
		stopGeneration: stStopGeneration,
		deactivateSendButtons: deactivateSendButtons,
		activateSendButtons: activateSendButtons,
		isSendButtonsDeactivated: function () { return sendButtonsDeactivated; },
		updateMessageBlock: updateMessageBlock,
		// Characters & chat
		getCharacters: async function () { return facade.characters; },
		saveCharacter: saveCharacter,
		saveCharacterDebounced: saveCharacterDebounced,
		clearChat: clearChat,
		saveChatConditional: saveChatData,
		// Macros
		registerMacro: registerMacro,
		unregisterMacro: unregisterMacro,
		macros: macrosSystem,
		substituteParams: substituteParams,
		substituteParamsExtended: substituteParamsExtended,
		// Slash command parser & classes
		SlashCommandParser: SlashCommandParser,
		SlashCommand: SlashCommand,
		SlashCommandArgument: SlashCommandArgument,
		SlashCommandNamedArgument: SlashCommandNamedArgument,
		SlashCommandEnumValue: SlashCommandEnumValue,
		SlashCommandClosure: SlashCommandClosure,
		ARGUMENT_TYPE: ARGUMENT_TYPE,
		registerSlashCommand: registerSlashCommand,
		executeSlashCommands: executeSlashCommands,
		executeSlashCommandsWithOptions: executeSlashCommandsWithOptions,
		// Account, groups, tokenizers, settings, popups, utils
		accountStorage: accountStorage,
		groupId: null,
		groups: [],
		tokenizers: tokenizers,
		getTokenCount: getTokenCount,
		getTokenCountAsync: getTokenCountAsync,
		getTextTokens: getTextTokens,
		getTokenizerModel: getTokenizerModel,
		chatCompletionSettings: chatCompletionSettings,
		textCompletionSettings: {},
		powerUserSettings: powerUserSettings,
		callPopup: callPopup,
		renderExtensionTemplate: renderExtensionTemplate,
		renderExtensionTemplateAsync: renderExtensionTemplateAsync,
		getThumbnailUrl: getThumbnailUrl,
		uuidv4: uuidv4,
		humanizedDateTime: humanizedDateTime,
		timestampToMoment: function (ts) { return new Date(ts || Date.now()); },
		mainApi: "openai",
		onlineStatus: "connected",
		maxContext: 32768,
		streamingProcessor: null,
		menuType: "",
		tags: [],
		tagMap: {},
		scrollChatToBottom: function () {},
		showLoader: function () {},
		hideLoader: function () {},
		loader: Object.freeze({ show: function () {}, hide: function () {} }),
		sendSystemMessage: function (_type, text) {
			if (win.toastr && typeof win.toastr.info === "function") win.toastr.info(String(text || ""));
		},
		addOneMessage: function () {},
		writeExtensionField: writeExtensionField,
		writeExtensionFieldBulk: writeExtensionFieldBulk,
		getCharacterSource: function () { return ""; },
		symbols: Object.freeze({ ignore: Symbol.for("dsh.st.ignore") }),
		constants: Object.freeze({ unset: Symbol.for("dsh.st.unset") })
	});

	// Expose commonly accessed ST window globals for legacy scripts (e.g. 顾绒绒).
	if (typeof win.saveCharacterDebounced !== "function") win.saveCharacterDebounced = saveCharacterDebounced;
	if (typeof win.saveCharacter !== "function") win.saveCharacter = saveCharacter;
	if (typeof win.saveSettingsDebounced !== "function" && typeof saveExtensionSettings === "function") {
		win.saveSettingsDebounced = saveExtensionSettings;
	}
	if (typeof win.substituteParams !== "function") win.substituteParams = substituteParams;
	if (typeof win.substituteParamsExtended !== "function") win.substituteParamsExtended = substituteParamsExtended;
	if (!win.SlashCommandParser) win.SlashCommandParser = SlashCommandParser;
	if (!win.SlashCommand) win.SlashCommand = SlashCommand;
	if (!win.SlashCommandArgument) win.SlashCommandArgument = SlashCommandArgument;
	if (!win.SlashCommandNamedArgument) win.SlashCommandNamedArgument = SlashCommandNamedArgument;
	if (!win.SlashCommandEnumValue) win.SlashCommandEnumValue = SlashCommandEnumValue;
	if (!win.SlashCommandClosure) win.SlashCommandClosure = SlashCommandClosure;
	if (!win.ARGUMENT_TYPE) win.ARGUMENT_TYPE = ARGUMENT_TYPE;
}
