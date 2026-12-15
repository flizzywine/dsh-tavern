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
			if ((ch === '"' || ch === "'") && (i === start || /[\s=]/.test(line[i - 1]))) {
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
		const cmdMatch = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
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

	const LOCAL_COMMANDS = new Set([
		"echo", "setvar", "getvar", "addvar", "flushvar", "setglobalvar", "getglobalvar",
		"genraw", "newchat", "reload-page", "pass", "return", "let", "var",
		"send", "sendas", "sys", "hide", "unhide", "cut", "inject", "flushinject", "abort", "stop"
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
			return p && ["findentry", "findlore", "findwi", "ejs", "ejs-refresh", "setinput"].includes(p.name) && !getCustomCommand(p.name);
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
					try {
						const res = await fallbackTriggerSlash("/" + parsed.name + (target ? " " + target : ""));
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
