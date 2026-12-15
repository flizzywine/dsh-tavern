// Clean-Room LittleWhiteBox iframe Worldbook bridge (27 actions) for DSH Tavern st-compat.

import {
	getStContext,
	parseBoolFlag,
	parseListValue,
	resolveHelperFn,
	safeClone,
} from "./lwb-shared.js";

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

// ============================================================================
// Worldbook entry field helpers (compatible with DSH TavernHelper & ST schema)
// ============================================================================

export function readWorldbookEntryField(entry, field) {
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

export function writeWorldbookEntryField(entry, field, rawValue) {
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

export function buildNewWorldbookEntry(params) {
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

export function normalizeExportedEntryView(entry) {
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

export function nextEntryUid(entries) {
	let maxUid = -1;
	const list = Array.isArray(entries) ? entries : [];
	for (let i = 0; i < list.length; i++) {
		const n = Number(list[i] && list[i].uid);
		if (Number.isFinite(n) && n > maxUid) maxUid = n;
	}
	return maxUid + 1;
}

export function createWorldbookDispatcher(win, fallbackTimedEffects = {}) {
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

	return dispatchWorldbookAction;
}
