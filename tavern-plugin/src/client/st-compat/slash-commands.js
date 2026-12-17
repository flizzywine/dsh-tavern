// ST Slash Command engine: extends triggerSlash with high-frequency ST built-in commands,
// pipe (| + {{pipe}}) chaining, and SlashCommandParser custom command dispatch.
function installStSlashCommands(options) {
	const { window: win, fallbackTriggerSlash, request } = options;

	function splitPipeline(line) {
		const stages = [];
		let start = 0;
		let quote = "";
		let escaped = false;
		for (let i = 0; i < line.length; i++) {
			const ch = line[i];
			if (escaped) { escaped = false; continue; }
			if (ch === "\\") { escaped = true; continue; }
			if (quote) {
				if (ch === quote) quote = "";
				continue;
			}
			if ((ch === '"' || ch === "'") && (i === start || /[\s=\[]/.test(line[i - 1]))) {
				quote = ch;
				continue;
			}
			if (ch === "|") {
				const segment = line.slice(start, i).trim();
				if (segment) stages.push(segment);
				start = i + 1;
			}
		}
		const tail = line.slice(start).trim();
		if (tail) stages.push(tail);
		return stages;
	}

	function unquote(value) {
		const text = String(value ?? "").trim();
		if (text.length >= 2 && (text[0] === '"' || text[0] === "'") && text[text.length - 1] === text[0]) {
			return text.slice(1, -1).replace(/\\([\\|"'])/g, "$1");
		}
		return text.replace(/\\([\\|"'])/g, "$1");
	}

	function parseStage(stageText) {
		const trimmed = String(stageText || "").trim();
		const cmdMatch = /^\/([a-zA-Z0-9_\u4e00-\u9fff-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
		if (!cmdMatch) return null;
		const name = cmdMatch[1].toLowerCase();
		let rest = (cmdMatch[2] || "").trim();
		const named = Object.create(null);
		while (rest.length > 0) {
			const keyMatch = /^([a-zA-Z_][a-zA-Z0-9_-]*)=/.exec(rest);
			if (!keyMatch) break;
			const key = keyMatch[1];
			rest = rest.slice(keyMatch[0].length);
			let end = 0;
			if (rest[0] === '"' || rest[0] === "'") {
				const q = rest[0];
				end = 1;
				for (; end < rest.length; end++) {
					if (rest[end] === "\\") { end++; continue; }
					if (rest[end] === q) { end++; break; }
				}
			} else {
				while (end < rest.length && !/\s/.test(rest[end])) end++;
			}
			named[key] = unquote(rest.slice(0, end));
			rest = rest.slice(end).trimStart();
		}
		return { name: name, named: named, unnamed: rest.replace(/\\([\\|])/g, "$1"), raw: trimmed };
	}

	function applyPipeAndScope(text, pipe, scopeVars) {
		let out = String(text ?? "");
		out = out.replace(/\{\{\s*pipe\s*\}\}/gi, function () { return String(pipe ?? ""); });
		out = out.replace(/\{\{\s*var::([^{}]+?)\s*\}\}/gi, function (_m, key) {
			const k = String(key || "").trim();
			return Object.prototype.hasOwnProperty.call(scopeVars, k) ? String(scopeVars[k] ?? "") : "";
		});
		if (typeof win.substitudeMacros === "function") out = win.substitudeMacros(out);
		if (typeof win.__dshTavernExpandCustomMacros === "function") out = win.__dshTavernExpandCustomMacros(out);
		return out;
	}

	function readNestedPath(obj, pathStr) {
		if (!obj || typeof obj !== "object") return undefined;
		const key = String(pathStr || "").trim();
		if (!key) return undefined;
		if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
		const parts = key.split(".");
		let cur = obj;
		for (const part of parts) {
			if (!part || part === "__proto__" || part === "constructor" || part === "prototype") return undefined;
			if (cur == null || typeof cur !== "object" || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
			cur = cur[part];
		}
		return cur;
	}

	function buildNestedPatch(pathStr, value) {
		const parts = String(pathStr || "").trim().split(".").filter(Boolean);
		if (!parts.length) return null;
		for (const part of parts) {
			if (part === "__proto__" || part === "constructor" || part === "prototype") return null;
		}
		const root = {};
		let cur = root;
		for (let i = 0; i < parts.length - 1; i++) {
			cur[parts[i]] = {};
			cur = cur[parts[i]];
		}
		cur[parts[parts.length - 1]] = value;
		return root;
	}

	function parseKeyAndValue(parsed, pipe) {
		if (parsed.named.key !== undefined) {
			const key = parsed.named.index !== undefined
				? String(parsed.named.key) + "." + String(parsed.named.index)
				: String(parsed.named.key);
			const value = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
			return { key: key, value: value };
		}
		const spaceIdx = parsed.unnamed.search(/\s/);
		if (spaceIdx < 0) {
			return { key: unquote(parsed.unnamed), value: String(pipe ?? "") };
		}
		return {
			key: unquote(parsed.unnamed.slice(0, spaceIdx)),
			value: unquote(parsed.unnamed.slice(spaceIdx + 1))
		};
	}

	function resolveHelperFn(name) {
		if (typeof win[name] === "function") return win[name];
		if (win.TavernHelper && typeof win.TavernHelper[name] === "function") return win.TavernHelper[name];
		return null;
	}

	function parseBoolFlag(value, defaultVal) {
		if (value === undefined || value === null || value === "") return defaultVal;
		const low = String(value).trim().toLowerCase();
		if (low === "true" || low === "on" || low === "1" || low === "yes") return true;
		if (low === "false" || low === "off" || low === "0" || low === "no") return false;
		return defaultVal;
	}

	function parseListValue(raw) {
		if (Array.isArray(raw)) return raw.map(String);
		const text = String(raw ?? "").trim();
		if (!text) return [];
		if (text[0] === "[") {
			try {
				const parsed = JSON.parse(text);
				if (Array.isArray(parsed)) return parsed.map(String);
			} catch (_) {}
		}
		return text.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
	}

	const WORLDBOOK_POSITIONS = Object.freeze([
		"before_character_definition",
		"after_character_definition",
		"before_author_note",
		"after_author_note",
		"at_depth",
		"before_example_messages",
		"after_example_messages",
		"outlet",
	]);
	const WORLDBOOK_POSITION_ALIASES = Object.freeze({
		before_char: "before_character_definition",
		after_char: "after_character_definition",
		before_an: "before_author_note",
		after_an: "after_author_note",
		before_example: "before_example_messages",
		after_example: "after_example_messages",
	});
	const WORLDBOOK_SELECTIVE_LOGIC = Object.freeze(["and_any", "not_all", "not_any", "and_all"]);

	function normalizeWorldbookField(field) {
		const raw = String(field || "content").trim();
		const compact = raw.toLowerCase().replace(/[\s_-]+/g, "");
		if (compact === "excluderecursion") return "exclude_recursion";
		if (compact === "preventrecursion") return "prevent_recursion";
		if (compact === "selectivelogic") return "selective_logic";
		return raw.toLowerCase();
	}

	function normalizeWorldbookPosition(value) {
		const raw = String(value ?? "").trim();
		if (/^\d+$/.test(raw)) {
			const index = Number(raw);
			if (index >= 0 && index < WORLDBOOK_POSITIONS.length) return WORLDBOOK_POSITIONS[index];
		}
		const lower = raw.toLowerCase();
		if (Object.prototype.hasOwnProperty.call(WORLDBOOK_POSITION_ALIASES, lower)) return WORLDBOOK_POSITION_ALIASES[lower];
		if (WORLDBOOK_POSITIONS.includes(lower)) return lower;
		return raw;
	}

	async function resolveDefaultWorldbookName() {
		const getCharBooks = resolveHelperFn("getCharWorldbookNames");
		if (getCharBooks) {
			try {
				const res = await getCharBooks();
				if (res && typeof res === "object" && res.primary) return String(res.primary);
				if (typeof res === "string" && res) return res;
			} catch (_) {}
		}
		const getChatBook = resolveHelperFn("getChatWorldbookName");
		if (getChatBook) {
			try {
				const res = await getChatBook();
				if (res) return String(res);
			} catch (_) {}
		}
		return "";
	}

	function readWorldbookEntryField(entry, field) {
		if (!entry || typeof entry !== "object") return undefined;
		const key = normalizeWorldbookField(field);
		switch (key) {
			case "uid": return entry.uid;
			case "content": return entry.content !== undefined ? entry.content : "";
			case "comment":
			case "name":
				return entry.name !== undefined ? entry.name : (entry.comment !== undefined ? entry.comment : "");
			case "key":
			case "keys":
				if (entry.strategy && Array.isArray(entry.strategy.keys)) return entry.strategy.keys;
				if (Array.isArray(entry.key)) return entry.key;
				if (Array.isArray(entry.keys)) return entry.keys;
				return [];
			case "keysecondary":
			case "filters":
				if (entry.strategy && entry.strategy.keys_secondary && Array.isArray(entry.strategy.keys_secondary.keys)) {
					return entry.strategy.keys_secondary.keys;
				}
				if (Array.isArray(entry.keysecondary)) return entry.keysecondary;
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
				return entry[field] !== undefined ? entry[field] : null;
			case "group":
				if (entry.extra && entry.extra.group !== undefined) return entry.extra.group;
				return entry.group !== undefined ? entry.group : "";
			case "exclude_recursion":
				if (entry.recursion && entry.recursion.prevent_incoming !== undefined) return Boolean(entry.recursion.prevent_incoming);
				if (entry.excludeRecursion !== undefined) return Boolean(entry.excludeRecursion);
				return Boolean(entry.exclude_recursion);
			case "prevent_recursion":
				if (entry.recursion && entry.recursion.prevent_outgoing !== undefined) return Boolean(entry.recursion.prevent_outgoing);
				if (entry.preventRecursion !== undefined) return Boolean(entry.preventRecursion);
				return Boolean(entry.prevent_recursion);
			case "delay_until_recursion":
				return entry.recursion ? entry.recursion.delay_until : entry.delay_until_recursion;
			case "selective_logic": {
				const logic = entry.strategy && entry.strategy.keys_secondary
					? entry.strategy.keys_secondary.logic
					: "";
				const index = WORLDBOOK_SELECTIVE_LOGIC.indexOf(logic);
				if (index >= 0) return index;
				return entry.selectiveLogic !== undefined ? entry.selectiveLogic : 0;
			}
			default:
				return entry[field] !== undefined ? entry[field] : entry[key];
		}
	}

	function writeWorldbookEntryField(entry, field, rawValue) {
		if (!entry || typeof entry !== "object") return;
		const key = normalizeWorldbookField(field);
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
				if (!entry.strategy || typeof entry.strategy !== "object") entry.strategy = { type: "selective", keys: [], keys_secondary: { logic: "and_any", keys: [] }, scan_depth: "same_as_global" };
				entry.strategy.keys = arr;
				if (Object.prototype.hasOwnProperty.call(entry, "key")) entry.key = arr.slice();
				if (Object.prototype.hasOwnProperty.call(entry, "keys")) entry.keys = arr.slice();
				return;
			}
			case "keysecondary":
			case "filters": {
				const arr = parseListValue(rawValue);
				if (!entry.strategy || typeof entry.strategy !== "object") entry.strategy = { type: "selective", keys: [], keys_secondary: { logic: "and_any", keys: [] }, scan_depth: "same_as_global" };
				if (!entry.strategy.keys_secondary || typeof entry.strategy.keys_secondary !== "object") entry.strategy.keys_secondary = { logic: "and_any", keys: [] };
				entry.strategy.keys_secondary.keys = arr;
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
				if (!entry.strategy || typeof entry.strategy !== "object") entry.strategy = { type: "selective", keys: [], keys_secondary: { logic: "and_any", keys: [] }, scan_depth: "same_as_global" };
				entry.strategy.type = isConst ? "constant" : "selective";
				if (Object.prototype.hasOwnProperty.call(entry, "constant")) entry.constant = isConst;
				return;
			}
			case "selective": {
				const isSel = parseBoolFlag(rawValue, true);
				if (!entry.strategy || typeof entry.strategy !== "object") entry.strategy = { type: "selective", keys: [], keys_secondary: { logic: "and_any", keys: [] }, scan_depth: "same_as_global" };
				entry.strategy.type = isSel ? "selective" : "constant";
				if (Object.prototype.hasOwnProperty.call(entry, "selective")) entry.selective = isSel;
				return;
			}
			case "order":
			case "depth": {
				const num = Number(rawValue);
				if (!Number.isFinite(num)) return;
				if (!entry.position || typeof entry.position !== "object") entry.position = { type: "after_character_definition", role: "system", depth: 0, order: 100 };
				entry.position[key] = num;
				if (Object.prototype.hasOwnProperty.call(entry, key)) entry[key] = num;
				return;
			}
			case "position": {
				const positionType = normalizeWorldbookPosition(rawValue);
				if (!entry.position || typeof entry.position !== "object") {
					entry.position = { type: positionType, role: "system", depth: 0, order: 100 };
				} else {
					entry.position.type = positionType;
				}
				return;
			}
			case "role":
				if (!entry.position || typeof entry.position !== "object") entry.position = { type: "at_depth", role: "system", depth: 0, order: 100 };
				entry.position.role = String(rawValue ?? "system");
				if (Object.prototype.hasOwnProperty.call(entry, "role")) entry.role = String(rawValue ?? "system");
				return;
			case "exclude_recursion": {
				const incoming = parseBoolFlag(rawValue, false);
				if (!entry.recursion || typeof entry.recursion !== "object") {
					entry.recursion = { prevent_incoming: false, prevent_outgoing: false, delay_until: null };
				}
				entry.recursion.prevent_incoming = incoming;
				if (Object.prototype.hasOwnProperty.call(entry, "excludeRecursion")) entry.excludeRecursion = incoming;
				if (Object.prototype.hasOwnProperty.call(entry, "exclude_recursion")) entry.exclude_recursion = incoming;
				return;
			}
			case "prevent_recursion": {
				const prevent = parseBoolFlag(rawValue, false);
				if (!entry.recursion || typeof entry.recursion !== "object") {
					entry.recursion = { prevent_incoming: false, prevent_outgoing: false, delay_until: null };
				}
				entry.recursion.prevent_outgoing = prevent;
				if (Object.prototype.hasOwnProperty.call(entry, "preventRecursion")) entry.preventRecursion = prevent;
				if (Object.prototype.hasOwnProperty.call(entry, "prevent_recursion")) entry.prevent_recursion = prevent;
				return;
			}
			case "selective_logic": {
				const raw = String(rawValue ?? "").trim().toLowerCase();
				const index = /^\d+$/.test(raw)
					? Number(raw)
					: WORLDBOOK_SELECTIVE_LOGIC.indexOf(raw);
				if (!Number.isInteger(index) || index < 0 || index >= WORLDBOOK_SELECTIVE_LOGIC.length) return;
				if (!entry.strategy || typeof entry.strategy !== "object") {
					entry.strategy = { type: "selective", keys: [], keys_secondary: { logic: "and_any", keys: [] }, scan_depth: "same_as_global" };
				}
				if (!entry.strategy.keys_secondary || typeof entry.strategy.keys_secondary !== "object") {
					entry.strategy.keys_secondary = { logic: "and_any", keys: [] };
				}
				entry.strategy.keys_secondary.logic = WORLDBOOK_SELECTIVE_LOGIC[index];
				if (Object.prototype.hasOwnProperty.call(entry, "selectiveLogic")) entry.selectiveLogic = index;
				return;
			}
			case "probability": {
				const num = Number(rawValue);
				if (Number.isFinite(num)) entry.probability = num;
				return;
			}
			case "sticky":
			case "cooldown":
			case "delay": {
				const val = rawValue === "" || rawValue === "null" ? null : Number(rawValue);
				if (val !== null && !Number.isFinite(val)) return;
				if (!entry.effect || typeof entry.effect !== "object") entry.effect = { sticky: null, cooldown: null, delay: null };
				entry.effect[key] = val;
				if (Object.prototype.hasOwnProperty.call(entry, key)) entry[key] = val;
				return;
			}
			case "group":
				if (!entry.extra || typeof entry.extra !== "object") entry.extra = {};
				entry.extra.group = String(rawValue ?? "");
				if (Object.prototype.hasOwnProperty.call(entry, "group")) entry.group = String(rawValue ?? "");
				return;
			default:
				if (field !== "__proto__" && field !== "constructor" && field !== "prototype") {
					entry[field] = rawValue;
				}
		}
	}

	// Bracket- and quote-aware nested path parser for /xb*var commands
	// Supports: a.b, items[0], A["key.with.dot"][0].b, A['中文 键'].val, ["root"].sub
	function parseXbVarPath(pathStr) {
		const raw = String(pathStr || "").trim();
		if (!raw) return null;
		const segments = [];
		let i = 0;
		const len = raw.length;
		const isForbidden = function (k) {
			return k === "__proto__" || k === "constructor" || k === "prototype";
		};
		while (i < len) {
			if (raw[i] === ".") {
				i++;
				continue;
			}
			if (raw[i] === "[") {
				i++;
				while (i < len && /\s/.test(raw[i])) i++;
				if (i >= len) return null;
				if (raw[i] === '"' || raw[i] === "'") {
					const q = raw[i++];
					let buf = "";
					let closed = false;
					while (i < len) {
						if (raw[i] === "\\" && i + 1 < len) {
							buf += raw[i + 1];
							i += 2;
							continue;
						}
						if (raw[i] === q) {
							i++;
							closed = true;
							break;
						}
						buf += raw[i++];
					}
					if (!closed) return null;
					while (i < len && /\s/.test(raw[i])) i++;
					if (i >= len || raw[i] !== "]") return null;
					i++;
					if (isForbidden(buf)) return null;
					segments.push({ key: buf, isIndex: false });
				} else {
					let start = i;
					while (i < len && raw[i] !== "]") i++;
					if (i >= len) return null;
					const token = raw.slice(start, i).trim();
					i++;
					if (!token || isForbidden(token)) return null;
					if (/^\d+$/.test(token)) {
						segments.push({ key: Number(token), isIndex: true });
					} else {
						segments.push({ key: token, isIndex: false });
					}
				}
			} else {
				let start = i;
				while (i < len && raw[i] !== "." && raw[i] !== "[") i++;
				const token = raw.slice(start, i).trim();
				if (!token || isForbidden(token)) return null;
				segments.push({ key: token, isIndex: false });
			}
		}
		return segments.length ? segments : null;
	}

	function parseXbKeyAndValue(parsed, pipe) {
		if (parsed.named.key !== undefined) {
			const key = parsed.named.index !== undefined
				? String(parsed.named.key) + "[" + String(parsed.named.index) + "]"
				: String(parsed.named.key);
			const value = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
			return { key: key, value: value };
		}
		const text = String(parsed.unnamed || "").trim();
		if (!text) return { key: "", value: String(pipe ?? "") };
		let quote = "";
		let bracketDepth = 0;
		let splitIdx = -1;
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (ch === "\\" && quote) { i++; continue; }
			if (quote) {
				if (ch === quote) quote = "";
				continue;
			}
			if (ch === '"' || ch === "'") { quote = ch; continue; }
			if (ch === "[") { bracketDepth++; continue; }
			if (ch === "]" && bracketDepth > 0) { bracketDepth--; continue; }
			if (bracketDepth === 0 && /\s/.test(ch)) {
				splitIdx = i;
				break;
			}
		}
		if (splitIdx < 0) {
			const k = text[0] === "[" ? text : unquote(text);
			return { key: k, value: String(pipe ?? "") };
		}
		const rawKey = text.slice(0, splitIdx).trim();
		const key = rawKey[0] === "[" ? rawKey : unquote(rawKey);
		const value = unquote(text.slice(splitIdx + 1));
		return { key: key, value: value };
	}

	function parseXbValue(rawText) {
		const trimmed = String(rawText ?? "").trim();
		if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
			try { return JSON.parse(trimmed); } catch (_) {}
		}
		return rawText;
	}

	function cloneJsonSafe(value) {
		if (value === null || typeof value !== "object") return value;
		try { return JSON.parse(JSON.stringify(value)); } catch (_) { return value; }
	}

	const fallbackXbVars = Object.create(null);

	function getLwbStateBridge() {
		return win.__dshStCompat && win.__dshStCompat.lwb && win.__dshStCompat.lwb.state
			? win.__dshStCompat.lwb.state
			: null;
	}

	function getChatMetadataRef() {
		const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
		return ctx && ctx.chatMetadata && typeof ctx.chatMetadata === "object" ? { ctx: ctx, meta: ctx.chatMetadata } : null;
	}

	function readXbVarsSnapshot() {
		if (typeof win.getVariables === "function") {
			const vars = win.getVariables({ type: "chat" });
			if (vars && typeof vars === "object") return cloneJsonSafe(vars);
		}
		const metaRef = getChatMetadataRef();
		if (metaRef && metaRef.meta.variables && typeof metaRef.meta.variables === "object") {
			return cloneJsonSafe(metaRef.meta.variables);
		}
		const stateBridge = getLwbStateBridge();
		if (stateBridge && stateBridge.variables && typeof stateBridge.variables === "object") {
			return cloneJsonSafe(stateBridge.variables);
		}
		return cloneJsonSafe(fallbackXbVars);
	}

	async function persistXbVars(varsSnapshot, rootKey, isDelete, isNestedMutation) {
		const stateBridge = getLwbStateBridge();
		if (stateBridge && stateBridge.variables && typeof stateBridge.variables === "object") {
			if (isDelete && !isNestedMutation) delete stateBridge.variables[rootKey];
			else stateBridge.variables[rootKey] = cloneJsonSafe(varsSnapshot[rootKey]);
		}
		const metaRef = getChatMetadataRef();
		if (metaRef) {
			if (!metaRef.meta.variables || typeof metaRef.meta.variables !== "object") {
				metaRef.meta.variables = {};
			}
			if (isDelete && !isNestedMutation) delete metaRef.meta.variables[rootKey];
			else metaRef.meta.variables[rootKey] = cloneJsonSafe(varsSnapshot[rootKey]);
			if (typeof metaRef.ctx.saveMetadataDebounced === "function") metaRef.ctx.saveMetadataDebounced();
			else if (typeof metaRef.ctx.saveMetadata === "function") await metaRef.ctx.saveMetadata();
		}
		if (isDelete && !isNestedMutation) {
			delete fallbackXbVars[rootKey];
			if (typeof win.deleteVariable === "function") {
				await win.deleteVariable(rootKey, { type: "chat" });
				return;
			}
		} else {
			fallbackXbVars[rootKey] = cloneJsonSafe(varsSnapshot[rootKey]);
		}
		if (isNestedMutation && typeof win.replaceVariables === "function") {
			await win.replaceVariables(varsSnapshot, { type: "chat" });
		} else if (!isDelete && typeof win.insertOrAssignVariables === "function") {
			const patch = {};
			patch[rootKey] = cloneJsonSafe(varsSnapshot[rootKey]);
			await win.insertOrAssignVariables(patch, { type: "chat" });
		} else if (typeof win.replaceVariables === "function") {
			await win.replaceVariables(varsSnapshot, { type: "chat" });
		}
	}

	function traverseXbPath(varsObj, segments) {
		if (!varsObj || typeof varsObj !== "object" || !segments || !segments.length) return undefined;
		let cur = varsObj;
		for (let i = 0; i < segments.length; i++) {
			const seg = segments[i];
			if (typeof cur === "string") {
				const trimmed = cur.trim();
				if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
					try { cur = JSON.parse(trimmed); } catch (_) { return undefined; }
				} else {
					return undefined;
				}
			}
			if (cur == null || typeof cur !== "object") return undefined;
			if (!Object.prototype.hasOwnProperty.call(cur, seg.key)) return undefined;
			cur = cur[seg.key];
		}
		return cur;
	}

	function mutateXbPath(varsObj, segments, mutator) {
		const rootKey = String(segments[0].key);
		if (segments.length === 1) {
			const existed = Object.prototype.hasOwnProperty.call(varsObj, rootKey);
			const res = mutator(existed ? varsObj[rootKey] : undefined, existed);
			if (res.deleted) delete varsObj[rootKey];
			else varsObj[rootKey] = res.value;
			return { rootKey: rootKey, value: res.value, deleted: Boolean(res.deleted), isNested: false };
		}
		let rootVal = varsObj[rootKey];
		let wasJsonString = false;
		if (typeof rootVal === "string") {
			const trimmed = rootVal.trim();
			if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
				try {
					rootVal = JSON.parse(trimmed);
					wasJsonString = true;
				} catch (_) {
					rootVal = undefined;
				}
			} else {
				rootVal = undefined;
			}
		}
		if (rootVal == null || typeof rootVal !== "object") {
			rootVal = segments[1].isIndex ? [] : {};
		}
		let cur = rootVal;
		for (let i = 1; i < segments.length - 1; i++) {
			const seg = segments[i];
			const nextSeg = segments[i + 1];
			let child = cur[seg.key];
			if (typeof child === "string") {
				const trimmed = child.trim();
				if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
					try { child = JSON.parse(trimmed); } catch (_) { child = undefined; }
				} else {
					child = undefined;
				}
			}
			if (child == null || typeof child !== "object") {
				child = nextSeg.isIndex ? [] : {};
			}
			cur[seg.key] = child;
			cur = child;
		}
		const lastSeg = segments[segments.length - 1];
		const existed = Object.prototype.hasOwnProperty.call(cur, lastSeg.key);
		const res = mutator(existed ? cur[lastSeg.key] : undefined, existed);
		if (res.deleted) {
			if (Array.isArray(cur) && lastSeg.isIndex && lastSeg.key >= 0 && lastSeg.key < cur.length) {
				cur.splice(lastSeg.key, 1);
			} else {
				delete cur[lastSeg.key];
			}
		} else {
			cur[lastSeg.key] = res.value;
		}
		varsObj[rootKey] = wasJsonString ? JSON.stringify(rootVal) : rootVal;
		return { rootKey: rootKey, value: res.value, deleted: Boolean(res.deleted), isNested: true };
	}

	const audioTracks = {
		primary: { url: "", mode: "once", volume: 10, playing: false, element: null },
		secondary: { url: "", mode: "once", volume: 10, playing: false, element: null }
	};

	function isSafeAudioUrl(url) {
		const text = String(url || "").trim();
		if (!text) return false;
		if (/^javascript:/i.test(text) || /^vbscript:/i.test(text)) return false;
		return /^(https?:|blob:|data:audio\/|\/|\.\/|\.\.\/)/i.test(text);
	}

	function snapshotAudioTracks() {
		return {
			primary: { url: audioTracks.primary.url, mode: audioTracks.primary.mode, volume: audioTracks.primary.volume, playing: audioTracks.primary.playing },
			secondary: { url: audioTracks.secondary.url, mode: audioTracks.secondary.mode, volume: audioTracks.secondary.volume, playing: audioTracks.secondary.playing }
		};
	}

	const LOCAL_COMMANDS = new Set([
		"echo", "setvar", "getvar", "addvar", "flushvar", "setglobalvar", "getglobalvar", "flushglobalvar",
		"genraw", "newchat", "reload-page", "pass", "return", "let", "var",
		"send", "sendas", "sys", "hide", "unhide", "cut", "inject", "flushinject", "abort", "stop",
		// Worldbook slash commands & aliases
		"getcharbook", "getchatbook", "getglobalbooks", "getpersonabook", "world",
		"findentry", "findlore", "findwi",
		"getentryfield", "getlorefield", "getwifield",
		"setentryfield", "setlorefield", "setwifield",
		"createentry", "createlore", "createwi",
		"deleteentry", "deletelore", "deletewi",
		// LWB variable enhancement commands
		"xbgetvar", "xbsetvar", "xbaddvar", "xbdelvar", "xbpushvar",
		// LWB task, audio & helper commands
		"xbqte", "xbtaskreset", "xbset", "xbaudio", "xiaobaix", "助手",
		// LWB streaming generation delegation hooks
		"xbgen", "xbgenraw"
	]);

	function getCustomCommand(name) {
		const registry = win.__dshTavernSlashCommands;
		if (!registry || typeof registry !== "object") return null;
		return registry[name] || null;
	}

	function shouldPassThroughWholeLine(stages) {
		if (!stages.length) return true;
		// Preserve native host pipelines like `/send ... | /trigger`, `/setinput ...`, `/ejs ...`, `/pass ... | /findentry ...`
		if (stages.length === 2) {
			const first = parseStage(stages[0]);
			const second = parseStage(stages[1]);
			if (first && second && first.name === "send" && second.name === "trigger" && !getCustomCommand("send") && !getCustomCommand("trigger")) {
				return true;
			}
		}
		if (stages.some(function (s) {
			const p = parseStage(s);
			return p && ["ejs", "ejs-refresh", "setinput"].includes(p.name) && !getCustomCommand(p.name);
		})) {
			return true;
		}
		if (stages.length === 1) {
			const only = parseStage(stages[0]);
			if (!only) return true;
			if (!getCustomCommand(only.name) && !LOCAL_COMMANDS.has(only.name)) return true;
		}
		return false;
	}

	async function executeStage(stageText, pipe, scopeVars) {
		const expandedStage = applyPipeAndScope(stageText, pipe, scopeVars);
		const parsed = parseStage(expandedStage);
		if (!parsed) {
			if (typeof fallbackTriggerSlash === "function") {
				const res = await fallbackTriggerSlash(expandedStage);
				return { pipe: res === undefined || res === null ? "" : String(res) };
			}
			return { pipe: expandedStage };
		}

		// 1. Custom command registered via SlashCommandParser.addCommandObject
		const custom = getCustomCommand(parsed.name);
		if (custom && typeof custom.callback === "function") {
			const argValue = custom.splitUnnamedArgument
				? (parsed.unnamed ? parsed.unnamed.split(/\s+/) : [])
				: parsed.unnamed;
			const ret = await custom.callback(Object.assign({}, parsed.named), argValue);
			return { pipe: ret === undefined || ret === null ? String(pipe ?? "") : String(ret) };
		}

		// 2. Built-in ST slash commands
		switch (parsed.name) {
			case "pass":
				return { pipe: unquote(parsed.unnamed) };

			case "return":
				return { pipe: parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? ""), halt: true };

			case "abort":
				return { pipe: "", halt: true, aborted: true };

			case "stop": {
				const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
				if (ctx && typeof ctx.stopGeneration === "function") await ctx.stopGeneration();
				else if (typeof win.stopAllGeneration === "function") await win.stopAllGeneration();
				return { pipe: "" };
			}

			case "echo": {
				const rawSeverity = String(parsed.named.severity || "info").toLowerCase();
				const level = rawSeverity === "warn" ? "warning" : (["success", "warning", "error", "info"].includes(rawSeverity) ? rawSeverity : "info");
				const title = parsed.named.title !== undefined ? String(parsed.named.title) : undefined;
				const text = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				if (win.toastr && typeof win.toastr[level] === "function") {
					if (title !== undefined) win.toastr[level](text, title);
					else win.toastr[level](text);
				}
				return { pipe: text };
			}

			case "let":
			case "var": {
				const { key, value } = parseKeyAndValue(parsed, pipe);
				if (!key) return { pipe: String(pipe ?? "") };
				if (parsed.name === "var" && parsed.named.key === undefined && parsed.unnamed.search(/\s/) < 0 && Object.prototype.hasOwnProperty.call(scopeVars, key)) {
					return { pipe: String(scopeVars[key] ?? "") };
				}
				scopeVars[key] = value;
				return { pipe: String(value ?? "") };
			}

			case "setvar":
			case "setglobalvar": {
				const scopeType = parsed.name === "setglobalvar" ? "global" : "chat";
				const { key, value } = parseKeyAndValue(parsed, pipe);
				if (!key) return { pipe: String(pipe ?? "") };
				const patch = buildNestedPatch(key, value);
				if (patch && typeof win.insertOrAssignVariables === "function") {
					await win.insertOrAssignVariables(patch, { type: scopeType });
				}
				return { pipe: String(value ?? "") };
			}

			case "getvar":
			case "getglobalvar": {
				const scopeType = parsed.name === "getglobalvar" ? "global" : "chat";
				const key = parsed.named.key !== undefined
					? (parsed.named.index !== undefined ? String(parsed.named.key) + "." + String(parsed.named.index) : String(parsed.named.key))
					: unquote(parsed.unnamed || pipe);
				if (!key || typeof win.getVariables !== "function") return { pipe: "" };
				const vars = win.getVariables({ type: scopeType }) || {};
				const val = readNestedPath(vars, key);
				if (val === undefined || val === null) return { pipe: "" };
				return { pipe: typeof val === "object" ? JSON.stringify(val) : String(val) };
			}

			case "addvar": {
				const { key, value } = parseKeyAndValue(parsed, pipe);
				if (!key || typeof win.getVariables !== "function" || typeof win.insertOrAssignVariables !== "function") return { pipe: "" };
				const vars = win.getVariables({ type: "chat" }) || {};
				const current = readNestedPath(vars, key);
				let nextVal;
				if (Array.isArray(current)) {
					nextVal = current.concat([value]);
				} else if (current !== undefined && current !== "" && value !== "" && Number.isFinite(Number(current)) && Number.isFinite(Number(value))) {
					nextVal = Number(current) + Number(value);
				} else {
					nextVal = String(current ?? "") + String(value ?? "");
				}
				const patch = buildNestedPatch(key, nextVal);
				if (patch) await win.insertOrAssignVariables(patch, { type: "chat" });
				return { pipe: typeof nextVal === "object" ? JSON.stringify(nextVal) : String(nextVal) };
			}

			case "flushvar": {
				const key = parsed.named.key !== undefined ? String(parsed.named.key) : unquote(parsed.unnamed || pipe);
				if (key && typeof win.deleteVariable === "function") {
					await win.deleteVariable(key, { type: "chat" });
				}
				return { pipe: "" };
			}

			case "flushglobalvar": {
				const key = parsed.named.key !== undefined ? String(parsed.named.key) : unquote(parsed.unnamed || pipe);
				if (key && typeof win.deleteVariable === "function") {
					await win.deleteVariable(key, { type: "global" });
				}
				return { pipe: "" };
			}

			case "xbgetvar": {
				const pathStr = parsed.named.key !== undefined
					? (parsed.named.index !== undefined ? String(parsed.named.key) + "[" + String(parsed.named.index) + "]" : String(parsed.named.key))
					: (parsed.unnamed !== "" ? (parsed.unnamed.trim()[0] === "[" ? parsed.unnamed.trim() : unquote(parsed.unnamed)) : String(pipe ?? "").trim());
				if (!pathStr) return { pipe: "" };
				const stateBridge = getLwbStateBridge();
				if (stateBridge && typeof stateBridge.getVar === "function") {
					const val = await stateBridge.getVar(pathStr);
					if (val === undefined || val === null) return { pipe: "" };
					return { pipe: typeof val === "object" ? JSON.stringify(val) : String(val) };
				}
				const segments = parseXbVarPath(pathStr);
				if (!segments) return { pipe: "" };
				const vars = readXbVarsSnapshot();
				const val = traverseXbPath(vars, segments);
				if (val === undefined || val === null) return { pipe: "" };
				return { pipe: typeof val === "object" ? JSON.stringify(val) : String(val) };
			}

			case "xbsetvar": {
				const { key, value } = parseXbKeyAndValue(parsed, pipe);
				if (!key) return { pipe: String(pipe ?? "") };
				const parsedVal = parseXbValue(value);
				const stateBridge = getLwbStateBridge();
				if (stateBridge && typeof stateBridge.setVar === "function") {
					const res = await stateBridge.setVar(key, parsedVal);
					const out = res !== undefined ? res : parsedVal;
					return { pipe: typeof out === "object" && out !== null ? JSON.stringify(out) : String(out ?? "") };
				}
				const segments = parseXbVarPath(key);
				if (!segments) return { pipe: "" };
				const vars = readXbVarsSnapshot();
				const mutation = mutateXbPath(vars, segments, function () {
					return { value: parsedVal, deleted: false };
				});
				await persistXbVars(vars, mutation.rootKey, false, mutation.isNested);
				return { pipe: typeof parsedVal === "object" && parsedVal !== null ? JSON.stringify(parsedVal) : String(parsedVal ?? "") };
			}

			case "xbaddvar": {
				const { key, value } = parseXbKeyAndValue(parsed, pipe);
				if (!key) return { pipe: "" };
				const stateBridge = getLwbStateBridge();
				if (stateBridge && typeof stateBridge.addVar === "function") {
					const res = await stateBridge.addVar(key, value);
					return { pipe: typeof res === "object" && res !== null ? JSON.stringify(res) : String(res ?? "") };
				}
				const segments = parseXbVarPath(key);
				if (!segments) return { pipe: "" };
				const vars = readXbVarsSnapshot();
				const mutation = mutateXbPath(vars, segments, function (current) {
					let nextVal;
					if (Array.isArray(current)) {
						nextVal = current.concat([parseXbValue(value)]);
					} else if (current === undefined && value !== "" && Number.isFinite(Number(value))) {
						nextVal = Number(value);
					} else if (current !== undefined && current !== "" && value !== "" && Number.isFinite(Number(current)) && Number.isFinite(Number(value))) {
						nextVal = Number(current) + Number(value);
					} else {
						nextVal = String(current ?? "") + String(value ?? "");
					}
					return { value: nextVal, deleted: false };
				});
				await persistXbVars(vars, mutation.rootKey, false, mutation.isNested);
				return { pipe: typeof mutation.value === "object" && mutation.value !== null ? JSON.stringify(mutation.value) : String(mutation.value ?? "") };
			}

			case "xbdelvar": {
				const pathStr = parsed.named.key !== undefined
					? (parsed.named.index !== undefined ? String(parsed.named.key) + "[" + String(parsed.named.index) + "]" : String(parsed.named.key))
					: (parsed.unnamed !== "" ? (parsed.unnamed.trim()[0] === "[" ? parsed.unnamed.trim() : unquote(parsed.unnamed)) : String(pipe ?? "").trim());
				if (!pathStr) return { pipe: "" };
				const stateBridge = getLwbStateBridge();
				if (stateBridge && typeof stateBridge.delVar === "function") {
					await stateBridge.delVar(pathStr);
					return { pipe: "" };
				}
				const segments = parseXbVarPath(pathStr);
				if (!segments) return { pipe: "" };
				const vars = readXbVarsSnapshot();
				const mutation = mutateXbPath(vars, segments, function () {
					return { value: undefined, deleted: true };
				});
				await persistXbVars(vars, mutation.rootKey, true, mutation.isNested);
				return { pipe: "" };
			}

			case "xbpushvar": {
				const { key, value } = parseXbKeyAndValue(parsed, pipe);
				if (!key) return { pipe: "" };
				const itemVal = parseXbValue(value);
				const stateBridge = getLwbStateBridge();
				if (stateBridge && typeof stateBridge.pushVar === "function") {
					const res = await stateBridge.pushVar(key, itemVal);
					return { pipe: typeof res === "object" && res !== null ? JSON.stringify(res) : String(res ?? "") };
				}
				const segments = parseXbVarPath(key);
				if (!segments) return { pipe: "" };
				const vars = readXbVarsSnapshot();
				const mutation = mutateXbPath(vars, segments, function (current) {
					let nextArr;
					if (Array.isArray(current)) nextArr = current.concat([itemVal]);
					else if (current === undefined || current === null || current === "") nextArr = [itemVal];
					else nextArr = [current, itemVal];
					return { value: nextArr, deleted: false };
				});
				await persistXbVars(vars, mutation.rootKey, false, mutation.isNested);
				return { pipe: JSON.stringify(mutation.value) };
			}

			case "getcharbook": {
				const getCharBooks = resolveHelperFn("getCharWorldbookNames");
				if (!getCharBooks) return { pipe: "" };
				const charName = parsed.named.name !== undefined
					? String(parsed.named.name)
					: (parsed.unnamed !== "" ? unquote(parsed.unnamed) : undefined);
				const res = await getCharBooks(charName || undefined);
				if (!res) return { pipe: "" };
				if (typeof res === "string") return { pipe: res };
				const kind = String(parsed.named.type || "primary").toLowerCase();
				if (kind === "additional") {
					return { pipe: JSON.stringify(Array.isArray(res.additional) ? res.additional : []) };
				}
				if (kind === "all") {
					const all = [];
					if (res.primary) all.push(res.primary);
					if (Array.isArray(res.additional)) {
						for (let i = 0; i < res.additional.length; i++) {
							if (res.additional[i]) all.push(res.additional[i]);
						}
					}
					return { pipe: JSON.stringify(all) };
				}
				return { pipe: res.primary ? String(res.primary) : "" };
			}

			case "getchatbook": {
				const getChatBook = resolveHelperFn("getChatWorldbookName");
				let current = "";
				if (getChatBook) {
					const res = await getChatBook();
					if (res) current = String(res);
				}
				if (current) return { pipe: current };
				const create = parseBoolFlag(parsed.named.create, true);
				if (!create) return { pipe: "" };
				const getOrCreateChatBook = resolveHelperFn("getOrCreateChatWorldbook")
					|| resolveHelperFn("getOrCreateChatLorebook");
				if (!getOrCreateChatBook) return { pipe: "" };
				const name = parsed.named.name !== undefined ? String(parsed.named.name) : "";
				const created = name
					? await getOrCreateChatBook("current", name)
					: await getOrCreateChatBook("current");
				return { pipe: created ? String(created) : "" };
			}

			case "getglobalbooks": {
				const getGlobalBooks = resolveHelperFn("getGlobalWorldbookNames");
				if (!getGlobalBooks) return { pipe: "[]" };
				const res = await getGlobalBooks();
				return { pipe: JSON.stringify(Array.isArray(res) ? res : []) };
			}

			case "getpersonabook": {
				const getPersonaBook = resolveHelperFn("getPersonaWorldbookName");
				if (getPersonaBook) {
					const res = await getPersonaBook();
					return { pipe: res ? String(res) : "" };
				}
				const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
				const bound = ctx && ctx.powerUserSettings && ctx.powerUserSettings.persona_description_lorebook;
				return { pipe: bound ? String(bound) : "" };
			}

			case "world": {
				const getGlobalBooks = resolveHelperFn("getGlobalWorldbookNames");
				const rebindGlobal = resolveHelperFn("rebindGlobalWorldbooks");
				const currentRaw = getGlobalBooks ? await getGlobalBooks() : [];
				const current = Array.isArray(currentRaw) ? currentRaw.slice() : [];
				const bookName = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "").trim();
				if (!bookName) return { pipe: JSON.stringify(current) };
				const state = String(parsed.named.state || "toggle").toLowerCase();
				let next = current.slice();
				const exists = next.includes(bookName);
				if (state === "on" || state === "true" || state === "enable") {
					if (!exists) next.push(bookName);
				} else if (state === "off" || state === "false" || state === "disable") {
					next = next.filter(function (b) { return b !== bookName; });
				} else {
					if (exists) next = next.filter(function (b) { return b !== bookName; });
					else next.push(bookName);
				}
				if (rebindGlobal) await rebindGlobal(next);
				return { pipe: JSON.stringify(next) };
			}

			case "findentry":
			case "findlore":
			case "findwi": {
				const getWorldbookFn = resolveHelperFn("getWorldbook");
				if (!getWorldbookFn) {
					if (typeof fallbackTriggerSlash === "function") {
						const res = await fallbackTriggerSlash(expandedStage);
						return { pipe: res === undefined || res === null ? "" : String(res) };
					}
					return { pipe: "" };
				}
				const file = parsed.named.file !== undefined && parsed.named.file !== ""
					? String(parsed.named.file)
					: await resolveDefaultWorldbookName();
				if (!file) return { pipe: "" };
				const field = String(parsed.named.field || "key").toLowerCase();
				const fuzzy = parseBoolFlag(parsed.named.fuzzy, true);
				const query = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				if (!query) return { pipe: "" };
				const entries = await getWorldbookFn(file);
				if (!Array.isArray(entries)) return { pipe: "" };
				const qLower = String(query).toLowerCase();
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
						const score = candidate === qLower ? 0 : (pos < 0 ? Infinity : 1 + pos + (candidate.length - qLower.length) / (candidate.length + 1));
						if (score < best) {
							best = score;
							found = entry;
						}
					}
					if (best === 0) break;
				}
				return { pipe: found && found.uid !== undefined ? String(found.uid) : "" };
			}

			case "getentryfield":
			case "getlorefield":
			case "getwifield": {
				const getWorldbookFn = resolveHelperFn("getWorldbook");
				if (!getWorldbookFn) return { pipe: "" };
				const file = parsed.named.file !== undefined && parsed.named.file !== ""
					? String(parsed.named.file)
					: await resolveDefaultWorldbookName();
				const uid = parsed.named.uid !== undefined
					? String(parsed.named.uid)
					: (parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "")).trim();
				if (!file || uid === "") return { pipe: "" };
				const field = String(parsed.named.field || "content").toLowerCase();
				const entries = await getWorldbookFn(file);
				if (!Array.isArray(entries)) return { pipe: "" };
				const entry = entries.find(function (e) { return e && String(e.uid) === uid; });
				if (!entry) return { pipe: "" };
				const val = readWorldbookEntryField(entry, field);
				if (val === undefined || val === null) return { pipe: "" };
				return { pipe: typeof val === "object" ? JSON.stringify(val) : String(val) };
			}

			case "setentryfield":
			case "setlorefield":
			case "setwifield": {
				const updateWorldbookFn = resolveHelperFn("updateWorldbookWith");
				if (!updateWorldbookFn) return { pipe: "" };
				const file = parsed.named.file !== undefined && parsed.named.file !== ""
					? String(parsed.named.file)
					: await resolveDefaultWorldbookName();
				const uid = parsed.named.uid !== undefined ? String(parsed.named.uid) : "";
				if (!file || uid === "") return { pipe: "" };
				const field = String(parsed.named.field || "content").toLowerCase();
				const value = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				let matched = false;
				await updateWorldbookFn(file, function (entries) {
					if (!Array.isArray(entries)) return entries;
					for (let i = 0; i < entries.length; i++) {
						if (entries[i] && String(entries[i].uid) === uid) {
							writeWorldbookEntryField(entries[i], field, value);
							matched = true;
							break;
						}
					}
					return entries;
				});
				return { pipe: matched ? String(value) : "" };
			}

			case "createentry":
			case "createlore":
			case "createwi": {
				const createEntriesFn = resolveHelperFn("createWorldbookEntries");
				const updateWorldbookFn = resolveHelperFn("updateWorldbookWith");
				if (!createEntriesFn && !updateWorldbookFn) return { pipe: "" };
				const file = parsed.named.file !== undefined && parsed.named.file !== ""
					? String(parsed.named.file)
					: await resolveDefaultWorldbookName();
				if (!file) return { pipe: "" };
				const content = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const keys = parsed.named.key !== undefined ? parseListValue(parsed.named.key) : [];
				const secondaryKeys = parsed.named.keysecondary !== undefined ? parseListValue(parsed.named.keysecondary) : [];
				const commentName = parsed.named.comment !== undefined ? String(parsed.named.comment) : (parsed.named.name !== undefined ? String(parsed.named.name) : "");
				const disabled = parsed.named.disable !== undefined ? parseBoolFlag(parsed.named.disable, false) : (parsed.named.enabled !== undefined ? !parseBoolFlag(parsed.named.enabled, true) : false);
				const isConst = parseBoolFlag(parsed.named.constant, false);
				const order = parsed.named.order !== undefined && Number.isFinite(Number(parsed.named.order)) ? Number(parsed.named.order) : 100;
				const hasDepth = parsed.named.depth !== undefined && Number.isFinite(Number(parsed.named.depth));
				const depth = hasDepth ? Number(parsed.named.depth) : 0;
				const role = parsed.named.role ? String(parsed.named.role) : "system";
				const newEntry = {
					name: commentName,
					enabled: !disabled,
					content: content,
					strategy: {
						type: isConst ? "constant" : "selective",
						keys: keys,
						keys_secondary: { logic: "and_any", keys: secondaryKeys },
						scan_depth: "same_as_global"
					},
					position: {
						type: hasDepth ? "at_depth" : "after_character_definition",
						role: role,
						depth: depth,
						order: order
					}
				};
				if (createEntriesFn) {
					const res = await createEntriesFn(file, [newEntry]);
					const createdUid = res && Array.isArray(res.new_entries) && res.new_entries[0] && res.new_entries[0].uid !== undefined
						? res.new_entries[0].uid
						: (res && Array.isArray(res.new_uids) && res.new_uids[0] !== undefined ? res.new_uids[0] : "");
					return { pipe: createdUid !== "" ? String(createdUid) : "" };
				}
				let assignedUid = "";
				await updateWorldbookFn(file, function (entries) {
					const list = Array.isArray(entries) ? entries.slice() : [];
					let maxUid = -1;
					for (let i = 0; i < list.length; i++) {
						const n = Number(list[i] && list[i].uid);
						if (Number.isFinite(n) && n > maxUid) maxUid = n;
					}
					assignedUid = String(maxUid + 1);
					list.push(Object.assign({ uid: maxUid + 1 }, newEntry));
					return list;
				});
				return { pipe: assignedUid };
			}

			case "deleteentry":
			case "deletelore":
			case "deletewi": {
				const deleteEntriesFn = resolveHelperFn("deleteWorldbookEntries");
				const updateWorldbookFn = resolveHelperFn("updateWorldbookWith");
				if (!deleteEntriesFn && !updateWorldbookFn) return { pipe: "" };
				const file = parsed.named.file !== undefined && parsed.named.file !== ""
					? String(parsed.named.file)
					: await resolveDefaultWorldbookName();
				const uid = parsed.named.uid !== undefined
					? String(parsed.named.uid)
					: (parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "")).trim();
				if (!file || uid === "") return { pipe: "" };
				if (deleteEntriesFn) {
					const res = await deleteEntriesFn(file, function (entry) {
						return entry && String(entry.uid) === uid;
					});
					const count = res && Array.isArray(res.deleted_entries) ? res.deleted_entries.length : 0;
					return { pipe: count > 0 ? uid : "" };
				}
				let removed = false;
				await updateWorldbookFn(file, function (entries) {
					if (!Array.isArray(entries)) return entries;
					return entries.filter(function (entry) {
						if (entry && String(entry.uid) === uid) {
							removed = true;
							return false;
						}
						return true;
					});
				});
				return { pipe: removed ? uid : "" };
			}

			case "xbqte": {
				const name = parsed.named.name !== undefined
					? String(parsed.named.name)
					: (parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "").trim());
				if (!name) return { pipe: "" };
				let res;
				if (win.XBTasks && typeof win.XBTasks.exec === "function") {
					res = await win.XBTasks.exec(name);
				} else if (typeof win.xbqte === "function") {
					res = await win.xbqte(name);
				}
				if (res === undefined || res === null) return { pipe: "" };
				return { pipe: typeof res === "object" ? JSON.stringify(res) : String(res) };
			}

			case "xbtaskreset": {
				if (typeof win.xbtaskreset === "function") {
					await win.xbtaskreset();
				} else if (win.XBTasks && typeof win.XBTasks.reset === "function") {
					await win.XBTasks.reset();
				}
				return { pipe: "" };
			}

			case "xbset": {
				const name = parsed.named.name !== undefined
					? String(parsed.named.name)
					: (parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "").trim());
				if (!name || !win.XBTasks || typeof win.XBTasks.setProps !== "function") return { pipe: "" };
				const props = {};
				if (parsed.named.status !== undefined) {
					props.disabled = !parseBoolFlag(parsed.named.status, true);
				}
				if (parsed.named.disabled !== undefined) {
					props.disabled = parseBoolFlag(parsed.named.disabled, false);
				}
				if (parsed.named.interval !== undefined && Number.isFinite(Number(parsed.named.interval))) {
					props.interval = Number(parsed.named.interval);
				}
				if (parsed.named.triggerTiming !== undefined) props.triggerTiming = String(parsed.named.triggerTiming);
				if (parsed.named.floorType !== undefined) props.floorType = String(parsed.named.floorType);
				const res = await win.XBTasks.setProps(name, props, parsed.named.scope);
				if (res === undefined || res === null) return { pipe: "" };
				return { pipe: typeof res === "object" ? JSON.stringify(res) : String(res) };
			}

			case "xbaudio": {
				const area = String(parsed.named.area || "primary").toLowerCase() === "secondary" ? "secondary" : "primary";
				const play = String(parsed.named.play || "").toLowerCase();
				const target = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "").trim();
				if (target.toLowerCase() === "list" || (!play && !target && parsed.named.volume === undefined && parsed.named.mode === undefined)) {
					return { pipe: JSON.stringify(snapshotAudioTracks()) };
				}
				if (play === "clear") {
					const keys = parsed.named.area ? [area] : ["primary", "secondary"];
					for (let i = 0; i < keys.length; i++) {
						const t = audioTracks[keys[i]];
						if (t.element) {
							try { if (typeof t.element.pause === "function") t.element.pause(); t.element.src = ""; } catch (_) {}
							t.element = null;
						}
						t.url = "";
						t.playing = false;
					}
					return { pipe: "cleared" };
				}
				const track = audioTracks[area];
				if (parsed.named.mode !== undefined) {
					track.mode = String(parsed.named.mode).toLowerCase() === "loop" ? "loop" : "once";
				}
				if (parsed.named.volume !== undefined && Number.isFinite(Number(parsed.named.volume))) {
					track.volume = Math.max(0, Math.min(10, Number(parsed.named.volume)));
					if (track.element) {
						try { track.element.volume = track.volume / 10; } catch (_) {}
					}
				}
				if (play === "off" || play === "stop") {
					if (track.element && typeof track.element.pause === "function") {
						try { track.element.pause(); } catch (_) {}
					}
					track.playing = false;
					return { pipe: "stopped" };
				}
				if (target) {
					if (!isSafeAudioUrl(target)) return { pipe: "" };
					if (track.element && track.url !== target) {
						try { if (typeof track.element.pause === "function") track.element.pause(); } catch (_) {}
						track.element = null;
					}
					track.url = target;
				}
				if (play === "on" || (!play && target)) {
					if (track.url && typeof win.Audio === "function") {
						try {
							if (!track.element) track.element = new win.Audio(track.url);
							track.element.loop = track.mode === "loop";
							track.element.volume = track.volume / 10;
							const playRes = typeof track.element.play === "function" ? track.element.play() : null;
							if (playRes && typeof playRes.catch === "function") playRes.catch(function () {});
						} catch (_) {}
					}
					track.playing = Boolean(track.url);
					return { pipe: track.url };
				}
				return { pipe: JSON.stringify(snapshotAudioTracks()) };
			}

			case "xiaobaix":
			case "助手":
				return { pipe: "" };

			case "xbgen": {
				const genApi = win.xiaobaixStreamingGeneration;
				if (!genApi || typeof genApi.xbgenCommand !== "function") {
					throw new Error("xiaobaixStreamingGeneration.xbgenCommand 尚未就绪");
				}
				const prompt = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const res = await genApi.xbgenCommand(Object.assign({}, parsed.named), prompt);
				return { pipe: res === undefined || res === null ? "" : String(res) };
			}

			case "xbgenraw": {
				const genApi = win.xiaobaixStreamingGeneration;
				if (!genApi || typeof genApi.xbgenrawCommand !== "function") {
					throw new Error("xiaobaixStreamingGeneration.xbgenrawCommand 尚未就绪");
				}
				const prompt = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const res = await genApi.xbgenrawCommand(Object.assign({}, parsed.named), prompt, { pipe: pipe, raw: expandedStage });
				return { pipe: res === undefined || res === null ? "" : String(res) };
			}

			case "genraw": {
				const promptText = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const systemText = parsed.named.system !== undefined ? String(parsed.named.system) : "";
				const asRole = ["system", "user", "assistant"].includes(String(parsed.named.as || "").toLowerCase())
					? String(parsed.named.as).toLowerCase()
					: "user";
				const lock = String(parsed.named.lock || "").toLowerCase() === "on" || String(parsed.named.lock || "").toLowerCase() === "true";
				const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
				const ordered = [];
				if (systemText) ordered.push({ role: "system", content: systemText });
				if (promptText) ordered.push({ role: asRole, content: promptText });
				if (!ordered.length) ordered.push({ role: "user", content: "" });
				if (lock && ctx && typeof ctx.deactivateSendButtons === "function") ctx.deactivateSendButtons();
				try {
					const genFn = win.TavernHelper && typeof win.TavernHelper.generateRaw === "function"
						? win.TavernHelper.generateRaw
						: (typeof win.generateRaw === "function" ? win.generateRaw : null);
					if (!genFn) throw new Error("generateRaw 尚未就绪");
					const generated = await genFn({ ordered_prompts: ordered });
					return { pipe: generated === undefined || generated === null ? "" : String(generated) };
				} finally {
					if (lock && ctx && typeof ctx.activateSendButtons === "function") ctx.activateSendButtons();
				}
			}

			case "newchat": {
				if (typeof fallbackTriggerSlash === "function") {
					try {
						const res = await fallbackTriggerSlash("/newchat");
						return { pipe: res === undefined || res === null ? "" : String(res) };
					} catch (_) {}
				}
				if (typeof request === "function") {
					try {
						const res = await request("triggerTavernSlash", { line: "/newchat" });
						return { pipe: res && res.pipe !== undefined ? String(res.pipe) : "" };
					} catch (_) {}
				}
				const newChatNode = win.document && typeof win.document.getElementById === "function"
					? win.document.getElementById("option_start_new_chat")
					: null;
				if (newChatNode && typeof newChatNode.click === "function") {
					newChatNode.click();
					return { pipe: "started" };
				}
				return { pipe: "" };
			}

			case "reload-page": {
				const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
				if (ctx && typeof ctx.reloadCurrentChat === "function") {
					try { await ctx.reloadCurrentChat(); } catch (_) {}
				}
				return { pipe: "" };
			}

			case "send": {
				const text = parsed.unnamed !== "" ? parsed.unnamed : String(pipe ?? "");
				if (typeof fallbackTriggerSlash === "function") {
					const res = await fallbackTriggerSlash("/send " + text);
					return { pipe: res === undefined || res === null ? text : String(res) };
				}
				return { pipe: text };
			}

			case "sendas": {
				const text = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const senderName = parsed.named.name || parsed.named.as || "";
				if (typeof win.createChatMessages === "function" && text) {
					await win.createChatMessages([{ role: "assistant", name: senderName || undefined, message: text }]);
				} else if (typeof fallbackTriggerSlash === "function") {
					await fallbackTriggerSlash(expandedStage);
				}
				return { pipe: text };
			}

			case "sys": {
				const text = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
				if (ctx && typeof ctx.sendSystemMessage === "function") ctx.sendSystemMessage("generic", text);
				else if (win.toastr && typeof win.toastr.info === "function") win.toastr.info(text);
				return { pipe: text };
			}

			case "hide":
			case "unhide": {
				const hidden = parsed.name === "hide";
				const target = parsed.unnamed !== "" ? parsed.unnamed.trim() : String(pipe ?? "").trim();
				if (typeof fallbackTriggerSlash === "function") {
					const commandLine = parsed.unnamed !== "" ? expandedStage.trim() : (expandedStage.trim() + (target ? " " + target : ""));
					try {
						const res = await fallbackTriggerSlash(commandLine);
						return { pipe: res === undefined || res === null ? "" : String(res) };
					} catch (_) {}
				}
				if (typeof win.setChatMessages === "function" && target) {
					const rangeMatch = /^(\d+)(?:-(\d+))?$/.exec(target);
					if (rangeMatch) {
						const start = Number(rangeMatch[1]);
						const end = rangeMatch[2] !== undefined ? Number(rangeMatch[2]) : start;
						const patches = [];
						for (let id = Math.min(start, end); id <= Math.max(start, end); id++) {
							patches.push({ message_id: id, is_hidden: hidden });
						}
						if (patches.length) await win.setChatMessages(patches);
					}
				}
				return { pipe: "" };
			}

			case "cut": {
				const rawTarget = parsed.unnamed !== "" ? parsed.unnamed.trim() : String(pipe ?? "").trim();
				if (!rawTarget) return { pipe: "" };
				if (typeof win.deleteChatMessages !== "function") {
					throw new Error("deleteChatMessages 尚未就绪");
				}
				const MAX_CUT_EXPANSION = 10000;
				let total = null;
				if (typeof win.getLastMessageId === "function") {
					const lastId = Number(win.getLastMessageId());
					if (Number.isInteger(lastId) && lastId >= -1) total = lastId + 1;
				}
				if (total === null) {
					const ctx = win.SillyTavern && typeof win.SillyTavern.getContext === "function" ? win.SillyTavern.getContext() : null;
					if (ctx && Array.isArray(ctx.chat)) total = ctx.chat.length;
				}
				const idSet = new Set();
				const tokens = rawTarget.split(/\s+/).filter(Boolean);
				for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
					const token = unquote(tokens[tIdx]);
					if (!token) continue;
					const singleMatch = /^(-?\d+)$/.exec(token);
					if (singleMatch) {
						let idx = Number(singleMatch[1]);
						if (total !== null) {
							if (idx < 0) idx = total + idx;
							if (idx >= 0 && idx < total) idSet.add(idx);
						} else {
							idSet.add(idx);
						}
						continue;
					}
					const rangeMatch = /^(\d+)-(\d+)$/.exec(token);
					if (rangeMatch) {
						const start = Number(rangeMatch[1]);
						let end = Number(rangeMatch[2]);
						if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
							throw new Error("无效的 /cut 楼层范围: " + token);
						}
						if (total !== null) {
							if (total <= 0 || start >= total) continue;
							end = Math.min(end, total - 1);
						}
						if ((end - start + 1) > MAX_CUT_EXPANSION) {
							throw new Error("/cut 删除范围过大（最多 " + MAX_CUT_EXPANSION + " 条）: " + token);
						}
						for (let id = start; id <= end; id++) {
							idSet.add(id);
							if (idSet.size > MAX_CUT_EXPANSION) {
								throw new Error("/cut 删除总数超过上限（" + MAX_CUT_EXPANSION + "）");
							}
						}
						continue;
					}
					throw new Error("无效的 /cut 参数: " + token);
				}
				const ids = Array.from(idSet).sort(function (a, b) { return a - b; });
				if (ids.length) {
					await win.deleteChatMessages(ids);
				}
				return { pipe: "" };
			}

			case "inject": {
				const text = parsed.unnamed !== "" ? unquote(parsed.unnamed) : String(pipe ?? "");
				const id = String(parsed.named.id || "slash-inject");
				const pos = String(parsed.named.position || "chat").toLowerCase();
				const depth = parsed.named.depth !== undefined && Number.isFinite(Number(parsed.named.depth)) ? Number(parsed.named.depth) : 4;
				const role = ["system", "user", "assistant"].includes(String(parsed.named.role || "").toLowerCase()) ? String(parsed.named.role).toLowerCase() : "system";
				const scan = String(parsed.named.scan || "").toLowerCase() === "true";
				const ephemeral = String(parsed.named.ephemeral || "").toLowerCase() === "true";
				if (typeof win.injectPrompts === "function") {
					win.injectPrompts([{
						id: id,
						content: text,
						position: pos === "none" ? "none" : "in_chat",
						depth: depth,
						role: role,
						should_scan: scan
					}], { once: ephemeral });
				}
				return { pipe: text };
			}

			case "flushinject": {
				const id = parsed.named.id !== undefined ? String(parsed.named.id) : unquote(parsed.unnamed || pipe);
				if (id && typeof win.uninjectPrompts === "function") {
					win.uninjectPrompts([id]);
				}
				return { pipe: "" };
			}

			default: {
				if (typeof fallbackTriggerSlash === "function") {
					const res = await fallbackTriggerSlash(expandedStage);
					return { pipe: res === undefined || res === null ? "" : String(res) };
				}
				return { pipe: "" };
			}
		}
	}

	async function enhancedTriggerSlash(line) {
		const raw = String(line ?? "").trim();
		if (!raw) return "";
		const stages = splitPipeline(raw);
		if (shouldPassThroughWholeLine(stages)) {
			if (typeof fallbackTriggerSlash === "function") {
				return await fallbackTriggerSlash(raw);
			}
			return "";
		}
		let pipe = "";
		const scopeVars = Object.create(null);
		for (const stage of stages) {
			const step = await executeStage(stage, pipe, scopeVars);
			pipe = step.pipe;
			if (step.halt) break;
		}
		return pipe;
	}

	win.triggerSlash = enhancedTriggerSlash;
	return enhancedTriggerSlash;
}
