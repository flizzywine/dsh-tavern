// Clean-Room LittleWhiteBox (M5) State2 / Guard / State3 / <varevent> / Custom Macros module
// for DSH Tavern st-compat.
//
// Provides:
// - Nested path parser & mutator (dot, bracket, quoted/CJK keys, array indices)
// - window.LWB_Guard ($range, $step, $ro, $enum)
// - window.LWB_StateV2 (applyText, apply, getInputSchema, beginTurn, beginContinuation)
// - window.LWB_StateV3 (stage, apply, preview, undo, inspect, openingIndex, enable, tryDefinition)
// - Tag parsers for <state>, <plot-log>, and <varevent> (window.LWBVE)
// - Custom macros: {{xbgetvar::path}}, {{xbgetvar_yaml::path}}, {{xbgetvar_yaml_idx::path}}, {{xbvardesc::path}}
// - External plugin yielding sentinel (__dshLwbMock) and bidirectional sync with
//   chat_metadata.variables and window.__dshStCompat.lwb.state.

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const STATE_BLOCK_RE = /<state\b[^>]*>([\s\S]*?)<\/state>/gi;
const PLOT_LOG_BLOCK_RE = /<plot-log\b[^>]*>([\s\S]*?)<\/plot-log>/gi;
const VAREVENT_BLOCK_RE = /<varevent\b[^>]*>([\s\S]*?)<\/varevent>/gi;
const LWB_MACRO_RE = /\{\{\s*(xbgetvar_yaml_idx|xbgetvar_yaml|xbgetvar|xbvardesc)(?:::([^{}]*))?\s*\}\}/gi;

function safeClone(value) {
	if (value === undefined || value === null || typeof value !== "object") return value;
	try {
		return structuredClone(value);
	} catch (_) {
		try {
			return JSON.parse(JSON.stringify(value));
		} catch (_) {
			return value;
		}
	}
}

function isPlainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function maybeParseJsonContainer(value) {
	if (typeof value !== "string") return value;
	const trimmed = value.trim();
	if (
		(trimmed.startsWith("{") && trimmed.endsWith("}")) ||
		(trimmed.startsWith("[") && trimmed.endsWith("]"))
	) {
		try {
			return JSON.parse(trimmed);
		} catch (_) {
			return value;
		}
	}
	return value;
}

function parseLiteralValue(rawText) {
	if (typeof rawText !== "string") return rawText;
	const trimmed = rawText.trim();
	if (trimmed === "") return "";
	if (trimmed === "true") return true;
	if (trimmed === "false") return false;
	if (trimmed === "null") return null;
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
		const num = Number(trimmed);
		if (Number.isFinite(num)) return num;
	}
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
		(trimmed.startsWith("{") && trimmed.endsWith("}")) ||
		(trimmed.startsWith("[") && trimmed.endsWith("]"))
	) {
		try {
			return JSON.parse(trimmed);
		} catch (_) {}
	}
	if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
		return trimmed.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
	}
	return trimmed;
}

// --- 1. Nested Variable Path Parser & Accessors ---

export function parseVarPath(pathStr) {
	const raw = String(pathStr ?? "").trim();
	if (!raw) return null;

	const segments = [];
	let i = 0;
	const len = raw.length;

	while (i < len) {
		if (raw[i] === ".") {
			i++;
			continue;
		}
		if (raw[i] === "[") {
			i++;
			while (i < len && /\s/.test(raw[i])) i++;
			if (i >= len) return null;
			const quote = raw[i];
			if (quote === '"' || quote === "'") {
				i++;
				let key = "";
				let closed = false;
				while (i < len) {
					if (raw[i] === "\\" && i + 1 < len) {
						key += raw[i + 1];
						i += 2;
						continue;
					}
					if (raw[i] === quote) {
						i++;
						closed = true;
						break;
					}
					key += raw[i++];
				}
				if (!closed) return null;
				while (i < len && /\s/.test(raw[i])) i++;
				if (raw[i] !== "]") return null;
				i++;
				if (FORBIDDEN_SEGMENTS.has(key)) return null;
				segments.push({ key, isIndex: false });
			} else {
				const start = i;
				while (i < len && raw[i] !== "]") i++;
				if (i >= len) return null;
				const inner = raw.slice(start, i).trim();
				i++;
				if (!inner) return null;
				if (/^\d+$/.test(inner)) {
					segments.push({ key: Number(inner), isIndex: true });
				} else {
					if (FORBIDDEN_SEGMENTS.has(inner)) return null;
					segments.push({ key: inner, isIndex: false });
				}
			}
			continue;
		}

		const start = i;
		while (i < len && raw[i] !== "." && raw[i] !== "[") i++;
		const part = raw.slice(start, i).trim();
		if (!part) continue;
		if (FORBIDDEN_SEGMENTS.has(part)) return null;
		segments.push({ key: part, isIndex: false });
	}

	return segments.length > 0 ? segments : null;
}

export function normalizeVarPath(pathStr) {
	const segments = parseVarPath(pathStr);
	if (!segments) return "";
	let out = "";
	for (let i = 0; i < segments.length; i++) {
		const seg = segments[i];
		if (seg.isIndex) {
			out += `[${seg.key}]`;
		} else {
			const k = String(seg.key);
			if (/[.\[\]\s"']/.test(k)) {
				out += `[${JSON.stringify(k)}]`;
			} else {
				out += (out ? "." : "") + k;
			}
		}
	}
	return out;
}

export function getByPath(root, pathStr) {
	if (!root || typeof root !== "object") return undefined;
	const segments = Array.isArray(pathStr) ? pathStr : parseVarPath(pathStr);
	if (!segments || !segments.length) return undefined;
	let cur = root;
	for (let i = 0; i < segments.length; i++) {
		cur = maybeParseJsonContainer(cur);
		if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
		const key = segments[i].key;
		if (!Object.prototype.hasOwnProperty.call(cur, key)) return undefined;
		cur = cur[key];
	}
	return cur;
}

export function setByPath(root, pathStr, value) {
	if (!root || typeof root !== "object") return false;
	const segments = Array.isArray(pathStr) ? pathStr : parseVarPath(pathStr);
	if (!segments || !segments.length) return false;
	let cur = root;
	for (let i = 0; i < segments.length - 1; i++) {
		const seg = segments[i];
		const nextSeg = segments[i + 1];
		let child = maybeParseJsonContainer(cur[seg.key]);
		if (child === null || child === undefined || typeof child !== "object") {
			child = nextSeg.isIndex ? [] : {};
		}
		cur[seg.key] = child;
		cur = child;
	}
	const last = segments[segments.length - 1];
	cur[last.key] = value;
	return true;
}

export function deleteByPath(root, pathStr) {
	if (!root || typeof root !== "object") return false;
	const segments = Array.isArray(pathStr) ? pathStr : parseVarPath(pathStr);
	if (!segments || !segments.length) return false;
	let cur = root;
	for (let i = 0; i < segments.length - 1; i++) {
		const seg = segments[i];
		const parsed = maybeParseJsonContainer(cur[seg.key]);
		if (parsed === null || parsed === undefined || typeof parsed !== "object") return false;
		cur[seg.key] = parsed;
		cur = parsed;
	}
	const last = segments[segments.length - 1];
	if (Array.isArray(cur) && typeof last.key === "number") {
		if (last.key < 0 || last.key >= cur.length) return false;
		cur.splice(last.key, 1);
		return true;
	}
	if (!Object.prototype.hasOwnProperty.call(cur, last.key)) return false;
	delete cur[last.key];
	return true;
}

// --- 2. Lightweight YAML Serializer (with optional # [i] array index comments) ---

function needsYamlQuotes(str) {
	if (str === "") return true;
	if (/^\s|\s$/.test(str)) return true;
	if (/^(?:true|false|null|~|yes|no|on|off)$/i.test(str)) return true;
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(str)) return true;
	if (/[:#\[\]{}&*!|>'"%@`,?\n\r\t]/.test(str)) return true;
	if (str.startsWith("- ") || str === "-") return true;
	return false;
}

function formatYamlScalar(value) {
	if (value === null || value === undefined) return "null";
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
	const str = String(value);
	return needsYamlQuotes(str) ? JSON.stringify(str) : str;
}

export function serializeToYaml(value, options = {}) {
	const withIndex = Boolean(options && options.withIndex);

	function dump(val, indent) {
		const pad = " ".repeat(indent);
		if (val === null || val === undefined || typeof val !== "object") {
			return formatYamlScalar(val);
		}
		if (Array.isArray(val)) {
			if (val.length === 0) return "[]";
			const lines = [];
			for (let i = 0; i < val.length; i++) {
				const item = val[i];
				const idxComment = withIndex ? ` # [${i}]` : "";
				if (item === null || item === undefined || typeof item !== "object") {
					lines.push(`${pad}- ${formatYamlScalar(item)}${idxComment}`);
				} else if (Array.isArray(item) && item.length === 0) {
					lines.push(`${pad}- []${idxComment}`);
				} else if (!Array.isArray(item) && Object.keys(item).length === 0) {
					lines.push(`${pad}- {}${idxComment}`);
				} else {
					const nested = dump(item, indent + 2);
					if (withIndex) {
						lines.push(`${pad}-${idxComment}`);
						lines.push(nested);
					} else {
						const nestedLines = nested.split("\n");
						lines.push(`${pad}- ${nestedLines[0].slice(indent + 2)}`);
						for (let j = 1; j < nestedLines.length; j++) {
							lines.push(nestedLines[j]);
						}
					}
				}
			}
			return lines.join("\n");
		}
		const keys = Object.keys(val);
		if (keys.length === 0) return "{}";
		const lines = [];
		for (let i = 0; i < keys.length; i++) {
			const k = keys[i];
			const v = val[k];
			const keyStr = needsYamlQuotes(k) ? JSON.stringify(k) : k;
			if (v === null || v === undefined || typeof v !== "object") {
				lines.push(`${pad}${keyStr}: ${formatYamlScalar(v)}`);
			} else if (Array.isArray(v) && v.length === 0) {
				lines.push(`${pad}${keyStr}: []`);
			} else if (!Array.isArray(v) && Object.keys(v).length === 0) {
				lines.push(`${pad}${keyStr}: {}`);
			} else {
				lines.push(`${pad}${keyStr}:`);
				lines.push(dump(v, indent + 2));
			}
		}
		return lines.join("\n");
	}

	return dump(value, 0);
}

// --- 3. Tag Parsers: <state>, <plot-log>, <varevent> ---

export function extractStateBlocks(text) {
	const src = String(text ?? "");
	const blocks = [];
	STATE_BLOCK_RE.lastIndex = 0;
	let match;
	while ((match = STATE_BLOCK_RE.exec(src)) !== null) {
		blocks.push({
			raw: match[0],
			content: match[1],
			start: match.index,
			end: match.index + match[0].length,
		});
	}
	return blocks;
}

export function stripStateBlocks(text) {
	return String(text ?? "").replace(STATE_BLOCK_RE, "").trim();
}

function normalizeOpsFromObject(obj) {
	const ops = [];
	if (!isPlainObject(obj)) return ops;
	if (typeof obj.op === "string" && typeof obj.path === "string") {
		ops.push({ op: obj.op.toLowerCase(), path: obj.path, value: obj.value });
		return ops;
	}
	if (isPlainObject(obj.set)) {
		for (const [path, value] of Object.entries(obj.set)) {
			ops.push({ op: "set", path, value });
		}
	}
	const bumpObj = isPlainObject(obj.bump) ? obj.bump : isPlainObject(obj.add) ? obj.add : null;
	if (bumpObj) {
		for (const [path, value] of Object.entries(bumpObj)) {
			ops.push({ op: "add", path, value });
		}
	}
	if (isPlainObject(obj.push)) {
		for (const [path, value] of Object.entries(obj.push)) {
			ops.push({ op: "push", path, value });
		}
	}
	if (Array.isArray(obj.delete)) {
		for (const path of obj.delete) {
			if (typeof path === "string" && path.trim()) {
				ops.push({ op: "delete", path: path.trim() });
			}
		}
	} else if (isPlainObject(obj.delete)) {
		for (const [path, flag] of Object.entries(obj.delete)) {
			if (flag) ops.push({ op: "delete", path });
		}
	}
	return ops;
}

export function parseStateBlock(content) {
	const raw = String(content ?? "").trim();
	if (!raw) return [];

	// Support JSON payload directly inside <state>...</state>
	if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
		try {
			const parsed = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				return parsed
					.filter((item) => isPlainObject(item) && typeof item.path === "string")
					.map((item) => ({
						op: String(item.op || "set").toLowerCase(),
						path: item.path.trim(),
						value: item.value,
					}));
			}
			const fromObj = normalizeOpsFromObject(parsed);
			if (fromObj.length > 0) return fromObj;
		} catch (_) {}
	}

	const ops = [];
	const lines = raw.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith("//") || line.startsWith("#") || line.startsWith("<!--")) {
			continue;
		}

		// delete / del / unset / remove <path>
		let m = line.match(/^(?:delete|del|unset|remove)\s+(.+?);?$/i);
		if (m) {
			ops.push({ op: "delete", path: m[1].trim() });
			continue;
		}

		// <path>.push(<value>)
		m = line.match(/^(.+?)\.push\(([\s\S]*)\);?$/);
		if (m) {
			ops.push({ op: "push", path: m[1].trim(), value: parseLiteralValue(m[2]) });
			continue;
		}

		// <path> << <value>
		m = line.match(/^(.+?)\s*<<\s*([\s\S]+?);?$/);
		if (m) {
			ops.push({ op: "push", path: m[1].trim(), value: parseLiteralValue(m[2]) });
			continue;
		}

		// push <path> = <value>  OR  push <path> <value>
		m = line.match(/^push\s+([^\s=]+)\s*(?:=|\s)\s*([\s\S]+?);?$/i);
		if (m) {
			ops.push({ op: "push", path: m[1].trim(), value: parseLiteralValue(m[2]) });
			continue;
		}

		// <path> += / -= / *= / /= <value>
		m = line.match(/^(.+?)\s*(\+=|-=|\*=|\/=)\s*([\s\S]+?);?$/);
		if (m) {
			const opMap = { "+=": "add", "-=": "sub", "*=": "mul", "/=": "div" };
			ops.push({
				op: opMap[m[2]],
				path: m[1].trim(),
				value: parseLiteralValue(m[3]),
			});
			continue;
		}

		// add / bump <path> <value>
		m = line.match(/^(?:add|bump)\s+([^\s=]+)\s*(?:=|\s)\s*([\s\S]+?);?$/i);
		if (m) {
			ops.push({ op: "add", path: m[1].trim(), value: parseLiteralValue(m[2]) });
			continue;
		}

		// set <path> = <value>  OR  set <path> <value>
		m = line.match(/^set\s+([^\s=]+)\s*(?:=|\s)\s*([\s\S]+?);?$/i);
		if (m) {
			ops.push({ op: "set", path: m[1].trim(), value: parseLiteralValue(m[2]) });
			continue;
		}

		// <path> = <value>
		m = line.match(/^([^=]+?)\s*=\s*([\s\S]+?);?$/);
		if (m) {
			ops.push({ op: "set", path: m[1].trim(), value: parseLiteralValue(m[2]) });
		}
	}
	return ops;
}

export function extractPlotLogBlocks(text) {
	const src = String(text ?? "");
	const blocks = [];
	PLOT_LOG_BLOCK_RE.lastIndex = 0;
	let match;
	while ((match = PLOT_LOG_BLOCK_RE.exec(src)) !== null) {
		blocks.push({
			raw: match[0],
			content: match[1],
			start: match.index,
			end: match.index + match[0].length,
		});
	}
	return blocks;
}

export function parsePlotLog(text) {
	const blocks = extractPlotLogBlocks(text);
	const ops = [];
	const errors = [];

	for (const block of blocks) {
		const trimmed = block.content.trim();
		if (!trimmed) continue;
		try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) {
				for (const entry of parsed) {
					if (!isPlainObject(entry)) continue;
					const opRaw = String(entry.op || entry.action || "set").toLowerCase();
					const op = opRaw === "bump" ? "add" : opRaw;
					if (typeof entry.path === "string" && entry.path.trim()) {
						ops.push({ op, path: entry.path.trim(), value: entry.value ?? entry.delta });
					} else {
						ops.push(...normalizeOpsFromObject(entry));
					}
				}
			} else if (isPlainObject(parsed)) {
				ops.push(...normalizeOpsFromObject(parsed));
			}
		} catch (err) {
			errors.push({ block: block.raw, error: String(err && err.message ? err.message : err) });
		}
	}

	return { blocks, ops, errors };
}

export function parseVareventEvents(text) {
	const src = String(text ?? "");
	const bodies = [];
	VAREVENT_BLOCK_RE.lastIndex = 0;
	let match;
	while ((match = VAREVENT_BLOCK_RE.exec(src)) !== null) {
		bodies.push(match[1]);
	}
	// If no <varevent> wrapper tags exist, allow parsing raw section content directly
	if (bodies.length === 0 && /\[event\.[^\]]+\]/i.test(src)) {
		bodies.push(src);
	}

	const events = [];
	const HEADER_RE = /^\s*\[event\.([^\]]+)\]\s*$/i;
	const FIELD_RE = /^\s*(condition|display|js_execute|priority|once|id)\s*:\s*(.*)$/i;

	for (const body of bodies) {
		const lines = body.split(/\r?\n/);
		let current = null;
		let activeField = null;
		let rawLines = [];

		function flushCurrent() {
			if (!current) return;
			current.condition = current.condition.trim();
			current.display = current.display.trim();
			current.js_execute = current.js_execute.trim();
			current.raw = rawLines.join("\n").trim();
			events.push(current);
			current = null;
			activeField = null;
			rawLines = [];
		}

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const headerMatch = line.match(HEADER_RE);
			if (headerMatch) {
				flushCurrent();
				const name = headerMatch[1].trim();
				current = {
					name,
					id: name,
					condition: "",
					display: "",
					js_execute: "",
					raw: "",
				};
				rawLines.push(line);
				continue;
			}
			if (!current) continue;
			rawLines.push(line);

			const fieldMatch = line.match(FIELD_RE);
			if (fieldMatch) {
				const field = fieldMatch[1].toLowerCase();
				const value = fieldMatch[2] ?? "";
				if (field === "condition" || field === "display" || field === "js_execute") {
					activeField = field;
					current[field] = value;
				} else if (field === "priority") {
					activeField = null;
					const num = Number(value.trim());
					if (Number.isFinite(num)) current.priority = num;
				} else if (field === "once") {
					activeField = null;
					current.once = value.trim().toLowerCase() === "true" || value.trim() === "1";
				} else if (field === "id") {
					activeField = null;
					if (value.trim()) current.id = value.trim();
				}
				continue;
			}

			if (activeField) {
				current[activeField] = current[activeField]
					? `${current[activeField]}\n${line}`
					: line;
			}
		}
		flushCurrent();
	}

	return events;
}

// --- 4. Macro Expansion Helper ---

function resolveState3Description(definition, pathOrView) {
	if (!definition || typeof definition !== "object") return "";
	const arg = String(pathOrView ?? "").trim();

	if (!arg) {
		const summary = {};
		if (definition.views && typeof definition.views === "object") summary.views = definition.views;
		if (definition.schema && typeof definition.schema === "object") summary.schema = definition.schema;
		if (definition.rules && typeof definition.rules === "object") summary.rules = definition.rules;
		if (definition.actions && typeof definition.actions === "object") summary.actions = definition.actions;
		return Object.keys(summary).length > 0 ? JSON.stringify(summary) : JSON.stringify(definition);
	}

	if (definition.views && Object.prototype.hasOwnProperty.call(definition.views, arg)) {
		const view = definition.views[arg];
		return typeof view === "string" ? view : JSON.stringify(view);
	}

	if (definition.schema && typeof definition.schema === "object") {
		const fromSchema = getByPath(definition.schema, arg);
		if (fromSchema !== undefined) {
			return typeof fromSchema === "string" ? fromSchema : JSON.stringify(fromSchema);
		}
	}

	if (definition.descriptions && typeof definition.descriptions === "object") {
		const fromDesc =
			Object.prototype.hasOwnProperty.call(definition.descriptions, arg)
				? definition.descriptions[arg]
				: getByPath(definition.descriptions, arg);
		if (fromDesc !== undefined) {
			return typeof fromDesc === "string" ? fromDesc : JSON.stringify(fromDesc);
		}
	}

	const direct = getByPath(definition, arg);
	if (direct !== undefined) {
		return typeof direct === "string" ? direct : JSON.stringify(direct);
	}

	return "";
}

function formatXbGetVar(value) {
	if (value === undefined || value === null) return "";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
}

export function expandLwbMacros(text, state, options = {}) {
	const src = String(text ?? "");
	const root = state && typeof state === "object" ? state : {};
	const definition = options && options.definition ? options.definition : null;

	return src.replace(LWB_MACRO_RE, (match, macroName, rawArg) => {
		const name = String(macroName || "").toLowerCase();
		const arg = rawArg === undefined ? "" : String(rawArg).trim();

		if (name === "xbgetvar") {
			if (!arg) return "";
			return formatXbGetVar(getByPath(root, arg));
		}
		if (name === "xbgetvar_yaml") {
			const val = arg ? getByPath(root, arg) : root;
			if (val === undefined) return "";
			return serializeToYaml(val, { withIndex: false });
		}
		if (name === "xbgetvar_yaml_idx") {
			const val = arg ? getByPath(root, arg) : root;
			if (val === undefined) return "";
			return serializeToYaml(val, { withIndex: true });
		}
		if (name === "xbvardesc") {
			return resolveState3Description(definition, arg);
		}
		return match;
	});
}

// --- 5. External Plugin Sentinel & Host Context Helpers ---

function isExternalPluginActive(win) {
	if (!win || typeof win !== "object") return false;
	const facade = win.__XB_TASKS_FACADE__;
	if (facade && typeof facade === "object" && facade.__dshLwbMock !== true) return true;
	if (facade === true && win.XBTasks && win.XBTasks.__dshLwbMock !== true) return true;
	return false;
}

function isGlobalOccupiedByExternal(win, propName) {
	if (!win || typeof win !== "object") return false;
	const existing = win[propName];
	if (!existing) return false;
	if (typeof existing === "object" || typeof existing === "function") {
		return existing.__dshLwbMock !== true;
	}
	return false;
}

function getStContext(win) {
	try {
		if (win && win.SillyTavern && typeof win.SillyTavern.getContext === "function") {
			return win.SillyTavern.getContext() || null;
		}
	} catch (_) {}
	return null;
}

function getChatMetadataObject(win) {
	const ctx = getStContext(win);
	if (ctx) {
		if (ctx.chatMetadata && typeof ctx.chatMetadata === "object") {
			return { ctx, meta: ctx.chatMetadata };
		}
		if (ctx.chat_metadata && typeof ctx.chat_metadata === "object") {
			return { ctx, meta: ctx.chat_metadata };
		}
	}
	if (win && win.chat_metadata && typeof win.chat_metadata === "object") {
		return { ctx, meta: win.chat_metadata };
	}
	return null;
}

function ensureLwbExtensionBucket(win) {
	const metaRef = getChatMetadataObject(win);
	if (!metaRef) return null;
	if (!metaRef.meta.extensions || typeof metaRef.meta.extensions !== "object") {
		metaRef.meta.extensions = {};
	}
	if (!metaRef.meta.extensions.LittleWhiteBox || typeof metaRef.meta.extensions.LittleWhiteBox !== "object") {
		metaRef.meta.extensions.LittleWhiteBox = {};
	}
	return { ctx: metaRef.ctx, meta: metaRef.meta, lwbExt: metaRef.meta.extensions.LittleWhiteBox };
}

function triggerSaveMetadata(ctx) {
	if (!ctx) return;
	try {
		if (typeof ctx.saveMetadataDebounced === "function") {
			ctx.saveMetadataDebounced();
		} else if (typeof ctx.saveMetadata === "function") {
			Promise.resolve(ctx.saveMetadata()).catch(() => {});
		}
	} catch (_) {}
}

function getCardState3Definition(win) {
	const ctx = getStContext(win);
	if (!ctx) return null;
	const charId = ctx.characterId;
	const chars = Array.isArray(ctx.characters) ? ctx.characters : [];
	const currentChar =
		charId !== undefined && charId !== null && chars[charId]
			? chars[charId]
			: ctx.character || null;
	const ext =
		currentChar && currentChar.data && currentChar.data.extensions
			? currentChar.data.extensions
			: currentChar && currentChar.extensions
				? currentChar.extensions
				: null;
	if (ext && ext["lwb-state3"] && typeof ext["lwb-state3"] === "object") {
		return safeClone(ext["lwb-state3"]);
	}
	return null;
}

// --- 6. Guard Rule Normalization & Validation ---

const RULE_KEYS = new Set(["$range", "$step", "$ro", "$enum", "range", "step", "ro", "enum"]);

function isRuleLeaf(obj) {
	if (!isPlainObject(obj)) return false;
	return Object.keys(obj).some((k) => RULE_KEYS.has(k));
}

function normalizeRuleSpec(spec) {
	if (!isPlainObject(spec)) return null;
	const out = {};
	const range = spec.$range ?? spec.range;
	if (Array.isArray(range) && range.length >= 2) {
		const min = range[0] === null || range[0] === undefined ? null : Number(range[0]);
		const max = range[1] === null || range[1] === undefined ? null : Number(range[1]);
		out.$range = [
			min !== null && Number.isFinite(min) ? min : null,
			max !== null && Number.isFinite(max) ? max : null,
		];
	}
	const step = spec.$step ?? spec.step;
	if (step !== undefined && step !== null && Number.isFinite(Number(step)) && Number(step) > 0) {
		out.$step = Number(step);
	}
	const ro = spec.$ro ?? spec.ro;
	if (ro !== undefined) {
		out.$ro = Boolean(ro);
	}
	const enumVals = spec.$enum ?? spec.enum;
	if (Array.isArray(enumVals)) {
		out.$enum = enumVals.slice();
	}
	return Object.keys(out).length > 0 ? out : null;
}

function flattenRuleTree(input, prefix = "", out = Object.create(null)) {
	if (!isPlainObject(input)) return out;
	for (const [key, val] of Object.entries(input)) {
		if (!isPlainObject(val)) continue;
		const fullPath = prefix ? `${prefix}.${key}` : key;
		if (isRuleLeaf(val)) {
			const norm = normalizeRuleSpec(val);
			if (norm) {
				const normalizedPath = normalizeVarPath(fullPath) || fullPath;
				out[normalizedPath] = norm;
			}
		} else {
			flattenRuleTree(val, fullPath, out);
		}
	}
	return out;
}

function roundFloat(num) {
	return Math.round(num * 1e10) / 1e10;
}

// --- 7. Main Installer: installLwbStateMacros(win, options) ---

export function installLwbStateMacros(win, options = {}) {
	if (!win || typeof win !== "object") {
		return {
			installed: false,
			yielded: false,
			yieldedGlobals: [],
			guard: null,
			stateV2: null,
			stateV3: null,
			lwbve: null,
			stateBridge: null,
			expandLwbMacros,
			resetSessionState() {},
			uninstall() {},
			dispose() {},
		};
	}

	const globalExternalYield = options.force !== true && isExternalPluginActive(win);
	const yieldedGlobals = [];

	// Shared state container synchronized with chat_metadata.variables and window.__dshStCompat.lwb.state
	const fallbackVars = Object.create(null);

	function ensureStateBridge() {
		if (win.__dshStCompat && win.__dshStCompat.lwb && win.__dshStCompat.lwb.state) {
			const bridge = win.__dshStCompat.lwb.state;
			if (!bridge.variables || typeof bridge.variables !== "object") {
				bridge.variables = {};
			}
			return bridge;
		}
		const stateObj = { variables: {} };
		if (!win.__dshStCompat) {
			win.__dshStCompat = { lwb: { state: stateObj } };
		} else if (!Object.isFrozen(win.__dshStCompat)) {
			if (!win.__dshStCompat.lwb) {
				win.__dshStCompat.lwb = { state: stateObj };
			} else if (!win.__dshStCompat.lwb.state) {
				win.__dshStCompat.lwb.state = stateObj;
			}
			return win.__dshStCompat.lwb.state;
		}
		return stateObj;
	}

	const stateBridge = ensureStateBridge();

	function readSharedState() {
		const metaRef = getChatMetadataObject(win);
		if (metaRef && isPlainObject(metaRef.meta.variables)) {
			return safeClone(metaRef.meta.variables);
		}
		if (stateBridge && isPlainObject(stateBridge.variables) && Object.keys(stateBridge.variables).length > 0) {
			return safeClone(stateBridge.variables);
		}
		return safeClone(fallbackVars);
	}

	function writeSharedState(nextState, mutatedRootKeys = null) {
		const cloned = safeClone(isPlainObject(nextState) ? nextState : {});

		// 1. Sync to window.__dshStCompat.lwb.state.variables
		if (stateBridge && typeof stateBridge === "object") {
			if (!isPlainObject(stateBridge.variables)) stateBridge.variables = {};
			if (mutatedRootKeys) {
				for (const key of mutatedRootKeys) {
					if (Object.prototype.hasOwnProperty.call(cloned, key)) {
						stateBridge.variables[key] = safeClone(cloned[key]);
					} else {
						delete stateBridge.variables[key];
					}
				}
			} else {
				for (const key of Object.keys(stateBridge.variables)) {
					if (!Object.prototype.hasOwnProperty.call(cloned, key)) {
						delete stateBridge.variables[key];
					}
				}
				Object.assign(stateBridge.variables, safeClone(cloned));
			}
		}

		// 2. Sync to chat_metadata.variables
		const metaRef = getChatMetadataObject(win);
		if (metaRef) {
			if (!isPlainObject(metaRef.meta.variables)) {
				metaRef.meta.variables = {};
			}
			if (mutatedRootKeys) {
				for (const key of mutatedRootKeys) {
					if (Object.prototype.hasOwnProperty.call(cloned, key)) {
						metaRef.meta.variables[key] = safeClone(cloned[key]);
					} else {
						delete metaRef.meta.variables[key];
					}
				}
			} else {
				for (const key of Object.keys(metaRef.meta.variables)) {
					if (!Object.prototype.hasOwnProperty.call(cloned, key)) {
						delete metaRef.meta.variables[key];
					}
				}
				Object.assign(metaRef.meta.variables, safeClone(cloned));
			}
			triggerSaveMetadata(metaRef.ctx);
		}

		// 3. Fallback mirror
		for (const key of Object.keys(fallbackVars)) {
			if (!Object.prototype.hasOwnProperty.call(cloned, key)) {
				delete fallbackVars[key];
			}
		}
		Object.assign(fallbackVars, safeClone(cloned));
	}

	// --- A. LWB_Guard ---
	let guardRules = Object.create(null);

	function resolveRuleForPath(pathStr) {
		const norm = normalizeVarPath(pathStr) || String(pathStr ?? "").trim();
		if (!norm) return null;
		if (guardRules[norm]) return guardRules[norm];
		// Support wildcard array index rules like items[*].hp or items[].hp
		const wildcard = norm.replace(/\[\d+\]/g, "[*]");
		if (guardRules[wildcard]) return guardRules[wildcard];
		const emptyBracket = norm.replace(/\[\d+\]/g, "[]");
		if (guardRules[emptyBracket]) return guardRules[emptyBracket];
		return null;
	}

	const guardApi = {
		__dshLwbMock: true,

		loadRules(rulesInput) {
			let parsed = rulesInput;
			if (typeof parsed === "string") {
				try {
					parsed = JSON.parse(parsed);
				} catch (_) {
					parsed = {};
				}
			}
			guardRules = flattenRuleTree(isPlainObject(parsed) ? parsed : {});
			return safeClone(guardRules);
		},

		getRules() {
			return safeClone(guardRules);
		},

		validate(path, nextVal, currentVal) {
			const normPath = normalizeVarPath(path) || String(path ?? "").trim();
			const rule = resolveRuleForPath(normPath);
			if (!rule) {
				return {
					ok: true,
					allowed: true,
					value: nextVal,
					originalValue: nextVal,
					previousValue: currentVal,
					changed: nextVal !== currentVal,
					clamped: false,
					snapped: false,
					blocked: false,
					reason: null,
					path: normPath,
				};
			}

			if (rule.$ro === true) {
				return {
					ok: false,
					allowed: false,
					value: currentVal,
					originalValue: nextVal,
					previousValue: currentVal,
					changed: false,
					clamped: false,
					snapped: false,
					blocked: true,
					reason: "readonly",
					path: normPath,
				};
			}

			let value = nextVal;
			let clamped = false;
			let snapped = false;

			if (rule.$enum) {
				const matched = rule.$enum.some((item) => item === value);
				if (!matched) {
					return {
						ok: false,
						allowed: false,
						value: currentVal,
						originalValue: nextVal,
						previousValue: currentVal,
						changed: false,
						clamped: false,
						snapped: false,
						blocked: true,
						reason: "enum",
						path: normPath,
					};
				}
			}

			if ((rule.$range || rule.$step) && value !== null && value !== undefined && value !== "") {
				const num = Number(value);
				if (Number.isFinite(num)) {
					let adjusted = num;
					if (rule.$step) {
						const base =
							rule.$range && rule.$range[0] !== null
								? rule.$range[0]
								: Number.isFinite(Number(currentVal))
									? 0
									: 0;
						const quantized = roundFloat(base + Math.round((adjusted - base) / rule.$step) * rule.$step);
						if (quantized !== adjusted) {
							adjusted = quantized;
							snapped = true;
						}
					}
					if (rule.$range) {
						const [min, max] = rule.$range;
						if (min !== null && adjusted < min) {
							adjusted = min;
							clamped = true;
						}
						if (max !== null && adjusted > max) {
							adjusted = max;
							clamped = true;
						}
						// Re-verify step inside clamped bounds if both step and range exist
						if (clamped && rule.$step && min !== null) {
							const reQuant = roundFloat(min + Math.floor((adjusted - min) / rule.$step) * rule.$step);
							if (reQuant >= min && (max === null || reQuant <= max)) {
								adjusted = reQuant;
							}
						}
					}
					value = adjusted;
				}
			}

			return {
				ok: true,
				allowed: true,
				value,
				originalValue: nextVal,
				previousValue: currentVal,
				changed: value !== currentVal,
				clamped,
				snapped,
				blocked: false,
				reason: null,
				path: normPath,
			};
		},

		applyDelta(state, path, delta) {
			const target = isPlainObject(state) ? state : {};
			const currentVal = getByPath(target, path);
			let candidate;
			if (isPlainObject(delta) && typeof delta.op === "string") {
				const op = delta.op.toLowerCase();
				if (op === "set") candidate = delta.value;
				else if (op === "sub") candidate = (Number(currentVal) || 0) - (Number(delta.value) || 0);
				else if (op === "mul") candidate = (Number(currentVal) || 0) * (Number(delta.value) || 0);
				else if (op === "div") {
					const divisor = Number(delta.value);
					candidate = divisor ? (Number(currentVal) || 0) / divisor : currentVal;
				} else {
					candidate = (Number(currentVal) || 0) + (Number(delta.value) || 0);
				}
			} else if (
				delta !== null &&
				delta !== undefined &&
				delta !== "" &&
				Number.isFinite(Number(delta)) &&
				(currentVal === undefined || currentVal === null || currentVal === "" || Number.isFinite(Number(currentVal)))
			) {
				candidate = roundFloat((Number(currentVal) || 0) + Number(delta));
			} else {
				candidate = String(currentVal ?? "") + String(delta ?? "");
			}

			const check = guardApi.validate(path, candidate, currentVal);
			if (check.allowed) {
				setByPath(target, path, check.value);
			}
			return {
				ok: check.ok,
				allowed: check.allowed,
				path: check.path,
				previousValue: currentVal,
				value: check.value,
				delta,
				clamped: check.clamped,
				snapped: check.snapped,
				blocked: check.blocked,
				reason: check.reason,
			};
		},

		applyDeltaTable(state, deltas) {
			const target = isPlainObject(state) ? state : {};
			const entries = Array.isArray(deltas)
				? deltas.map((item) => (Array.isArray(item) ? [item[0], item[1]] : [item.path, item.delta ?? item.value]))
				: isPlainObject(deltas)
					? Object.entries(deltas)
					: [];

			const results = [];
			const applied = [];
			const blocked = [];

			for (const [path, delta] of entries) {
				if (!path) continue;
				const res = guardApi.applyDelta(target, path, delta);
				results.push(res);
				if (res.allowed) applied.push(res);
				else blocked.push(res);
			}

			return {
				ok: blocked.length === 0,
				applied,
				blocked,
				results,
				state: target,
			};
		},

		save() {
			const bucket = ensureLwbExtensionBucket(win);
			if (bucket) {
				bucket.lwbExt.LWB_RULES_V2 = safeClone(guardRules);
				triggerSaveMetadata(bucket.ctx);
			}
			return safeClone(guardRules);
		},
	};

	// --- B. LWB_StateV2 ---
	let turnCounter = 0;
	let continuationCounter = 0;
	let turnCheckpoint = null;

	function emitStateAtomsEvent(payload) {
		// 1. jQuery trigger compatibility: $(document).trigger('xiaobaix:variables:stateAtomsGenerated', payload)
		try {
			const jq = win.$ || win.jQuery;
			if (typeof jq === "function" && win.document) {
				const wrapped = jq(win.document);
				if (wrapped && typeof wrapped.trigger === "function") {
					wrapped.trigger("xiaobaix:variables:stateAtomsGenerated", [payload]);
				}
			}
		} catch (_) {}

		// 2. Native DOM CustomEvent on document (or window fallback)
		try {
			const CustomEvt = win.CustomEvent || globalThis.CustomEvent;
			const evt =
				typeof CustomEvt === "function"
					? new CustomEvt("xiaobaix:variables:stateAtomsGenerated", { detail: payload })
					: { type: "xiaobaix:variables:stateAtomsGenerated", detail: payload };
			if (win.document && typeof win.document.dispatchEvent === "function") {
				win.document.dispatchEvent(evt);
			} else if (typeof win.dispatchEvent === "function") {
				win.dispatchEvent(evt);
			}
		} catch (_) {}
	}

	function normalizeOpList(opsInput) {
		if (!opsInput) return [];
		if (Array.isArray(opsInput)) {
			return opsInput
				.filter((item) => isPlainObject(item) && typeof item.path === "string" && item.path.trim())
				.map((item) => ({
					op: String(item.op || "set").toLowerCase(),
					path: item.path.trim(),
					value: item.value,
				}));
		}
		if (isPlainObject(opsInput)) {
			return normalizeOpsFromObject(opsInput);
		}
		return [];
	}

	const stateV2Api = {
		__dshLwbMock: true,

		beginTurn() {
			turnCounter += 1;
			continuationCounter = 0;
			turnCheckpoint = readSharedState();
			const bucket = ensureLwbExtensionBucket(win);
			if (bucket) {
				if (!Array.isArray(bucket.lwbExt.checkpoints)) bucket.lwbExt.checkpoints = [];
				bucket.lwbExt.checkpoints.push({
					turn: turnCounter,
					timestamp: Date.now(),
					state: safeClone(turnCheckpoint),
				});
				if (bucket.lwbExt.checkpoints.length > 32) {
					bucket.lwbExt.checkpoints.splice(0, bucket.lwbExt.checkpoints.length - 32);
				}
			}
			return { turn: turnCounter, continuation: continuationCounter, checkpoint: safeClone(turnCheckpoint) };
		},

		beginContinuation() {
			if (turnCounter === 0) {
				turnCounter = 1;
				turnCheckpoint = readSharedState();
			}
			continuationCounter += 1;
			return { turn: turnCounter, continuation: continuationCounter };
		},

		getInputSchema() {
			const current = readSharedState();
			const keys = Object.keys(current);
			const types = {};
			for (const k of keys) {
				const v = current[k];
				types[k] = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
			}
			return {
				version: 2,
				turn: turnCounter,
				continuation: continuationCounter,
				keys,
				types,
				rules: guardApi.getRules(),
			};
		},

		apply(opsInput, opts = {}) {
			const ops = normalizeOpList(opsInput);
			const useExternalState = isPlainObject(opts && opts.state);
			const workingState = useExternalState ? opts.state : readSharedState();
			const atoms = [];
			const applied = [];
			const blocked = [];
			const mutatedRoots = new Set();

			for (const entry of ops) {
				const segments = parseVarPath(entry.path);
				if (!segments) {
					blocked.push({
						ok: false,
						allowed: false,
						path: entry.path,
						op: entry.op,
						blocked: true,
						reason: "invalid_path",
					});
					continue;
				}
				const rootKey = String(segments[0].key);
				const currentVal = getByPath(workingState, segments);
				const op = entry.op === "bump" ? "add" : entry.op;

				if (op === "delete" || op === "del" || op === "unset") {
					const check = guardApi.validate(entry.path, undefined, currentVal);
					if (!check.allowed) {
						blocked.push({ ...check, op: "delete" });
						continue;
					}
					const deleted = deleteByPath(workingState, segments);
					mutatedRoots.add(rootKey);
					const atom = {
						op: "delete",
						path: check.path,
						previousValue: currentVal,
						value: undefined,
						deleted,
					};
					atoms.push(atom);
					applied.push(atom);
					continue;
				}

				let candidate;
				if (op === "set") {
					candidate = entry.value;
				} else if (op === "add") {
					if (
						entry.value !== null &&
						entry.value !== undefined &&
						entry.value !== "" &&
						Number.isFinite(Number(entry.value)) &&
						(currentVal === undefined || currentVal === null || currentVal === "" || Number.isFinite(Number(currentVal)))
					) {
						candidate = roundFloat((Number(currentVal) || 0) + Number(entry.value));
					} else if (Array.isArray(currentVal)) {
						candidate = currentVal.concat([entry.value]);
					} else {
						candidate = String(currentVal ?? "") + String(entry.value ?? "");
					}
				} else if (op === "sub") {
					candidate = roundFloat((Number(currentVal) || 0) - (Number(entry.value) || 0));
				} else if (op === "mul") {
					candidate = roundFloat((Number(currentVal) || 0) * (Number(entry.value) || 0));
				} else if (op === "div") {
					const divisor = Number(entry.value);
					candidate = divisor ? roundFloat((Number(currentVal) || 0) / divisor) : currentVal;
				} else if (op === "push") {
					if (Array.isArray(currentVal)) {
						candidate = currentVal.concat([entry.value]);
					} else if (currentVal === undefined || currentVal === null || currentVal === "") {
						candidate = [entry.value];
					} else {
						candidate = [currentVal, entry.value];
					}
				} else {
					candidate = entry.value;
				}

				const check = guardApi.validate(entry.path, candidate, currentVal);
				if (!check.allowed) {
					blocked.push({ ...check, op });
					continue;
				}

				setByPath(workingState, segments, check.value);
				mutatedRoots.add(rootKey);
				const atom = {
					op,
					path: check.path,
					previousValue: currentVal,
					value: check.value,
					clamped: check.clamped,
					snapped: check.snapped,
				};
				atoms.push(atom);
				applied.push(atom);
			}

			if (!opts.dryRun && !useExternalState && mutatedRoots.size > 0) {
				writeSharedState(workingState, mutatedRoots);
				const bucket = ensureLwbExtensionBucket(win);
				if (bucket) {
					if (!Array.isArray(bucket.lwbExt.stateLogV2)) bucket.lwbExt.stateLogV2 = [];
					bucket.lwbExt.stateLogV2.push({
						turn: turnCounter,
						continuation: continuationCounter,
						timestamp: Date.now(),
						atoms: safeClone(atoms),
					});
					if (bucket.lwbExt.stateLogV2.length > 64) {
						bucket.lwbExt.stateLogV2.splice(0, bucket.lwbExt.stateLogV2.length - 64);
					}
				}
			}

			if (!opts.dryRun && !opts.silent && atoms.length > 0) {
				emitStateAtomsEvent({
					atoms: safeClone(atoms),
					turn: turnCounter,
					continuation: continuationCounter,
					timestamp: Date.now(),
				});
			}

			return {
				ok: blocked.length === 0,
				applied,
				blocked,
				atoms,
				state: safeClone(workingState),
			};
		},

		applyText(text, opts = {}) {
			const src = String(text ?? "");
			const stateBlocks = extractStateBlocks(src);
			const ops = [];

			for (const block of stateBlocks) {
				ops.push(...parseStateBlock(block.content));
			}

			const plotLog = parsePlotLog(src);
			if (plotLog.ops.length > 0) {
				ops.push(...plotLog.ops);
			}

			// Allow raw directive text when explicitly requested or when no tags wrap the text
			if (ops.length === 0 && stateBlocks.length === 0 && plotLog.blocks.length === 0 && opts.allowRaw !== false) {
				ops.push(...parseStateBlock(src));
			}

			const res = stateV2Api.apply(ops, opts);
			return {
				...res,
				blocksFound: stateBlocks.length + plotLog.blocks.length,
				opsParsed: ops.length,
			};
		},
	};

	// --- C. LWB_StateV3 ---
	let state3Enabled = true;
	let state3OpeningIndex = 0;
	let state3Definition = null;
	let state3Staged = [];
	let state3Revision = 0;
	const state3UndoStack = [];

	function resolveActiveDefinition() {
		if (state3Definition) return state3Definition;
		return getCardState3Definition(win);
	}

	function normalizeState3Ops(input) {
		if (!input) return [];
		if (Array.isArray(input)) return normalizeOpList(input);
		if (isPlainObject(input)) {
			const structured = normalizeOpsFromObject(input);
			if (structured.length > 0) return structured;
			return Object.entries(input).map(([path, value]) => ({ op: "set", path, value }));
		}
		return [];
	}

	function dispatchState3Committed(detail) {
		try {
			const CustomEvt = win.CustomEvent || globalThis.CustomEvent;
			const evt =
				typeof CustomEvt === "function"
					? new CustomEvt("lwb:state3:committed", { detail })
					: { type: "lwb:state3:committed", detail };
			if (typeof win.dispatchEvent === "function") {
				win.dispatchEvent(evt);
			}
		} catch (_) {}
	}

	function computeShallowDiff(before, after) {
		const diff = {};
		const allKeys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
		for (const k of allKeys) {
			const prev = before ? before[k] : undefined;
			const next = after ? after[k] : undefined;
			if (JSON.stringify(prev) !== JSON.stringify(next)) {
				diff[k] = { before: safeClone(prev), after: safeClone(next) };
			}
		}
		return diff;
	}

	const stateV3Api = {
		__dshLwbMock: true,

		enable(flag) {
			if (flag !== undefined) {
				state3Enabled = Boolean(flag);
			} else {
				state3Enabled = true;
			}
			return state3Enabled;
		},

		openingIndex(idx) {
			if (idx !== undefined && Number.isInteger(Number(idx)) && Number(idx) >= 0) {
				state3OpeningIndex = Number(idx);
			}
			return state3OpeningIndex;
		},

		tryDefinition(defInput) {
			const candidate = defInput !== undefined ? defInput : getCardState3Definition(win);
			if (!isPlainObject(candidate)) {
				return { ok: false, definition: null, errors: ["Definition must be a plain object"] };
			}
			const errors = [];
			if (candidate.format !== undefined && candidate.format !== 1) {
				errors.push(`Unsupported State3 format: ${candidate.format}`);
			}
			state3Definition = safeClone(candidate);

			// Seed initial variables if missing in shared state
			const initialSource =
				Array.isArray(state3Definition.openings) && isPlainObject(state3Definition.openings[state3OpeningIndex])
					? { ...(isPlainObject(state3Definition.initial) ? state3Definition.initial : {}), ...state3Definition.openings[state3OpeningIndex] }
					: isPlainObject(state3Definition.initial)
						? state3Definition.initial
						: null;

			if (initialSource) {
				const current = readSharedState();
				const mutated = new Set();
				for (const [k, v] of Object.entries(initialSource)) {
					if (!Object.prototype.hasOwnProperty.call(current, k)) {
						current[k] = safeClone(v);
						mutated.add(k);
					}
				}
				if (mutated.size > 0) {
					writeSharedState(current, mutated);
				}
			}

			return { ok: errors.length === 0, definition: safeClone(state3Definition), errors };
		},

		stage(patchOrOps) {
			const ops = normalizeState3Ops(patchOrOps);
			state3Staged.push(...ops);
			return {
				ok: true,
				stagedCount: state3Staged.length,
				staged: safeClone(state3Staged),
				preview: stateV3Api.preview(),
			};
		},

		preview(patchOrOps) {
			const before = readSharedState();
			const ops = patchOrOps !== undefined ? normalizeState3Ops(patchOrOps) : state3Staged.slice();
			const working = safeClone(before);
			const dryRes = stateV2Api.apply(ops, { state: working, dryRun: true, silent: true });
			return {
				ok: dryRes.ok,
				before,
				after: dryRes.state,
				diff: computeShallowDiff(before, dryRes.state),
				atoms: dryRes.atoms,
				blocked: dryRes.blocked,
				staged: safeClone(ops),
			};
		},

		apply(patchOrOps, opts = {}) {
			if (!state3Enabled && opts.force !== true) {
				return { ok: false, committed: false, reason: "disabled", state: readSharedState(), revision: state3Revision };
			}
			const ops = patchOrOps !== undefined ? normalizeState3Ops(patchOrOps) : state3Staged.slice();
			const before = readSharedState();
			const res = stateV2Api.apply(ops, { silent: opts.silent === true });

			state3UndoStack.push({
				revision: state3Revision,
				state: safeClone(before),
				timestamp: Date.now(),
			});
			if (state3UndoStack.length > 32) {
				state3UndoStack.shift();
			}

			if (patchOrOps === undefined) {
				state3Staged = [];
			}
			state3Revision += 1;

			const diff = computeShallowDiff(before, res.state);
			const metaRef = getChatMetadataObject(win);
			if (metaRef) {
				metaRef.meta["lwb-state3"] = {
					revision: state3Revision,
					openingIndex: state3OpeningIndex,
					lastCommittedAt: Date.now(),
					lastAtoms: safeClone(res.atoms),
				};
				triggerSaveMetadata(metaRef.ctx);
			}

			const detail = {
				action: "apply",
				revision: state3Revision,
				openingIndex: state3OpeningIndex,
				atoms: safeClone(res.atoms),
				diff,
				state: safeClone(res.state),
				timestamp: Date.now(),
			};
			dispatchState3Committed(detail);

			return {
				ok: res.ok,
				committed: true,
				revision: state3Revision,
				atoms: res.atoms,
				blocked: res.blocked,
				diff,
				state: res.state,
			};
		},

		undo() {
			if (state3UndoStack.length === 0) {
				return { ok: false, undone: false, revision: state3Revision, state: readSharedState() };
			}
			const prev = state3UndoStack.pop();
			const beforeUndo = readSharedState();
			writeSharedState(prev.state);
			state3Revision += 1;

			const diff = computeShallowDiff(beforeUndo, prev.state);
			const detail = {
				action: "undo",
				revision: state3Revision,
				restoredRevision: prev.revision,
				diff,
				state: safeClone(prev.state),
				timestamp: Date.now(),
			};
			dispatchState3Committed(detail);

			return {
				ok: true,
				undone: true,
				revision: state3Revision,
				restoredRevision: prev.revision,
				diff,
				state: safeClone(prev.state),
			};
		},

		inspect(path) {
			const state = readSharedState();
			const result = {
				enabled: state3Enabled,
				revision: state3Revision,
				openingIndex: state3OpeningIndex,
				definition: safeClone(resolveActiveDefinition()),
				staged: safeClone(state3Staged),
				undoDepth: state3UndoStack.length,
				state,
			};
			if (path !== undefined && path !== null && String(path).trim() !== "") {
				result.value = getByPath(state, path);
			}
			return result;
		},
	};

	// --- D. window.LWBVE (<varevent> parser & bump alias store) ---
	let bumpAliasStore = Object.create(null);

	const lwbveApi = {
		__dshLwbMock: true,

		parseVareventEvents,

		getBumpAliasStore() {
			const bucket = ensureLwbExtensionBucket(win);
			if (bucket && isPlainObject(bucket.lwbExt.bumpAliases)) {
				return safeClone(bucket.lwbExt.bumpAliases);
			}
			return safeClone(bumpAliasStore);
		},

		setBumpAliasStore(store) {
			const next = isPlainObject(store) ? safeClone(store) : {};
			bumpAliasStore = Object.assign(Object.create(null), next);
			const bucket = ensureLwbExtensionBucket(win);
			if (bucket) {
				bucket.lwbExt.bumpAliases = safeClone(next);
				triggerSaveMetadata(bucket.ctx);
			}
			return safeClone(next);
		},

		clearBumpAliasStore() {
			bumpAliasStore = Object.create(null);
			const bucket = ensureLwbExtensionBucket(win);
			if (bucket) {
				bucket.lwbExt.bumpAliases = {};
				triggerSaveMetadata(bucket.ctx);
			}
			return {};
		},
	};

	// --- E. Mount Globals with External Plugin Yielding ---
	const mountedGlobals = [];

	function mountIfFree(propName, apiObj) {
		if (globalExternalYield || (options.force !== true && isGlobalOccupiedByExternal(win, propName))) {
			yieldedGlobals.push(propName);
			return false;
		}
		win[propName] = apiObj;
		mountedGlobals.push(propName);
		return true;
	}

	const mountedGuard = mountIfFree("LWB_Guard", guardApi);
	const mountedStateV2 = mountIfFree("LWB_StateV2", stateV2Api);
	const mountedStateV3 = mountIfFree("LWB_StateV3", stateV3Api);
	const mountedLwbve = mountIfFree("LWBVE", lwbveApi);

	// --- F. Wire M1 /xb*var Interop Methods on window.__dshStCompat.lwb.state ---
	const installedBridgeMethods = [];
	if (!globalExternalYield && stateBridge && typeof stateBridge === "object") {
		const bridgeMethods = {
			getVar(pathStr) {
				return getByPath(readSharedState(), pathStr);
			},
			setVar(pathStr, value) {
				const res = stateV2Api.apply([{ op: "set", path: pathStr, value }], { silent: true });
				return getByPath(res.state, pathStr);
			},
			addVar(pathStr, delta) {
				const res = stateV2Api.apply([{ op: "add", path: pathStr, value: delta }], { silent: true });
				return getByPath(res.state, pathStr);
			},
			delVar(pathStr) {
				stateV2Api.apply([{ op: "delete", path: pathStr }], { silent: true });
				return "";
			},
			pushVar(pathStr, item) {
				const res = stateV2Api.apply([{ op: "push", path: pathStr, value: item }], { silent: true });
				return getByPath(res.state, pathStr);
			},
		};
		for (const [fnName, fn] of Object.entries(bridgeMethods)) {
			if (typeof stateBridge[fnName] !== "function" || stateBridge[fnName].__dshLwbMock === true) {
				fn.__dshLwbMock = true;
				stateBridge[fnName] = fn;
				installedBridgeMethods.push(fnName);
			}
		}
	}

	// --- G. Register Custom Macros via SillyTavern.getContext().registerMacro ---
	const registeredMacros = [];
	const ctx = getStContext(win);
	if (!globalExternalYield && options.registerMacros !== false && ctx && typeof ctx.registerMacro === "function") {
		const registerOne = (name, handler, desc) => {
			ctx.registerMacro(name, handler, desc, { syncToServer: false });
			registeredMacros.push(name);
		};

		registerOne(
			"xbgetvar",
			(arg) => {
				const path = String(arg ?? "").trim();
				if (!path) return "";
				return formatXbGetVar(getByPath(readSharedState(), path));
			},
			"Read a nested LittleWhiteBox variable by path"
		);

		registerOne(
			"xbgetvar_yaml",
			(arg) => {
				const path = String(arg ?? "").trim();
				const state = readSharedState();
				const val = path ? getByPath(state, path) : state;
				if (val === undefined) return "";
				return serializeToYaml(val, { withIndex: false });
			},
			"Read a nested LittleWhiteBox variable formatted as YAML"
		);

		registerOne(
			"xbgetvar_yaml_idx",
			(arg) => {
				const path = String(arg ?? "").trim();
				const state = readSharedState();
				const val = path ? getByPath(state, path) : state;
				if (val === undefined) return "";
				return serializeToYaml(val, { withIndex: true });
			},
			"Read a nested LittleWhiteBox variable formatted as YAML with array index comments"
		);

		registerOne(
			"xbvardesc",
			(arg) => resolveState3Description(resolveActiveDefinition(), arg),
			"Expand LittleWhiteBox State3 variable/view description"
		);
	}

	function expandForWindow(text, stateOverride) {
		const targetState = stateOverride && typeof stateOverride === "object" ? stateOverride : readSharedState();
		return expandLwbMacros(text, targetState, { definition: resolveActiveDefinition() });
	}

	function resetSessionState() {
		guardRules = Object.create(null);
		bumpAliasStore = Object.create(null);
		state3OpeningIndex = 0;
		state3Definition = null;
		state3Staged = [];
		state3Revision = 0;
		state3UndoStack.length = 0;
		for (const key of Object.keys(fallbackVars)) {
			delete fallbackVars[key];
		}
		if (stateBridge && typeof stateBridge === "object") {
			if (isPlainObject(stateBridge.variables)) {
				for (const key of Object.keys(stateBridge.variables)) {
					delete stateBridge.variables[key];
				}
			} else {
				stateBridge.variables = {};
			}
		}
	}

	function uninstall() {
		for (const propName of mountedGlobals) {
			if (win[propName] && win[propName].__dshLwbMock === true) {
				delete win[propName];
			}
		}
		mountedGlobals.length = 0;

		if (stateBridge && typeof stateBridge === "object") {
			for (const fnName of installedBridgeMethods) {
				if (stateBridge[fnName] && stateBridge[fnName].__dshLwbMock === true) {
					delete stateBridge[fnName];
				}
			}
		}
		installedBridgeMethods.length = 0;

		const activeCtx = getStContext(win);
		if (activeCtx && typeof activeCtx.unregisterMacro === "function") {
			for (const macroName of registeredMacros) {
				try {
					activeCtx.unregisterMacro(macroName, { syncToServer: false });
				} catch (_) {}
			}
		}
		registeredMacros.length = 0;
	}

	const anyInstalled = mountedGuard || mountedStateV2 || mountedStateV3 || mountedLwbve;
	const allYielded = !anyInstalled && (globalExternalYield || yieldedGlobals.length === 4);

	return {
		installed: anyInstalled,
		yielded: allYielded,
		yieldedGlobals,
		guard: mountedGuard ? guardApi : win.LWB_Guard,
		stateV2: mountedStateV2 ? stateV2Api : win.LWB_StateV2,
		stateV3: mountedStateV3 ? stateV3Api : win.LWB_StateV3,
		lwbve: mountedLwbve ? lwbveApi : win.LWBVE,
		stateBridge,
		expandLwbMacros: expandForWindow,
		resetSessionState,
		uninstall,
		dispose: uninstall,
	};
}
