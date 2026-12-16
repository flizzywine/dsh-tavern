// 客户端乐观退场与重生成过渡状态 store（纯展示层，不修改存档数据）。
// 让重新生成、回退、撤回、批量删除在点击瞬间就能播放退场动效，
// 用约 200ms 视觉过渡自然衔接服务端准备与落盘耗时；若请求失败或被中止，原内容平滑回弹恢复。

function createTavernOptimisticStoryTransitions(options) {
	const opts = options || {};
	const schedule = typeof opts.schedule === "function"
		? opts.schedule
		: function (fn, ms) { return typeof window !== "undefined" && window.setTimeout ? window.setTimeout(fn, ms) : setTimeout(fn, ms); };
	const cancel = typeof opts.cancel === "function"
		? opts.cancel
		: function (id) { if (typeof window !== "undefined" && window.clearTimeout) window.clearTimeout(id); else clearTimeout(id); };
	const isReducedMotion = typeof opts.isReducedMotion === "function"
		? opts.isReducedMotion
		: function () {
			if (typeof dshReducedMotion === "function") return dshReducedMotion();
			if (typeof document !== "undefined" && document.documentElement) {
				return document.documentElement.getAttribute("data-dsh-motion") === "reduced";
			}
			return false;
		};
	const leaveMsDefault = Number.isFinite(Number(opts.leaveMs)) ? Math.max(0, Number(opts.leaveMs)) : 200;
	const restoreMsDefault = Number.isFinite(Number(opts.restoreMs)) ? Math.max(0, Number(opts.restoreMs)) : 220;
	const awaitingRevisionTimeoutMs = Number.isFinite(Number(opts.awaitingRevisionTimeoutMs)) ? Math.max(200, Number(opts.awaitingRevisionTimeoutMs)) : 2500;
	const maxStaleMs = Number.isFinite(Number(opts.maxStaleMs)) ? Math.max(5000, Number(opts.maxStaleMs)) : 180000;

	const EMPTY_SNAPSHOT = Object.freeze({
		entries: Object.freeze([]),
		restoreUids: Object.freeze([]),
		restoreKeys: Object.freeze([]),
		restoreIndices: Object.freeze([]),
		regenPhase: null,
		regenDraft: false
	});

	let nextToken = 1;
	const sessions = new Map();
	const listeners = new Set();

	function normalizeId(sessionId) {
		return String(sessionId || "");
	}

	function uniqueStrings(list) {
		if (!Array.isArray(list) || !list.length) return [];
		const out = [];
		const seen = new Set();
		for (let i = 0; i < list.length; i++) {
			const value = typeof list[i] === "string" ? list[i].trim() : "";
			if (value && !seen.has(value)) { seen.add(value); out.push(value); }
		}
		return out;
	}

	function nonNegInt(value) {
		if (value === null || value === undefined || value === "") return null;
		const num = Number(value);
		return Number.isSafeInteger(num) && num >= 0 ? num : null;
	}

	function posInt(value) {
		if (value === null || value === undefined || value === "") return null;
		const num = Number(value);
		return Number.isSafeInteger(num) && num > 0 ? num : null;
	}

	function uniqueIntegers(list) {
		if (!Array.isArray(list) || !list.length) return [];
		const out = [];
		const seen = new Set();
		for (let i = 0; i < list.length; i++) {
			const value = nonNegInt(list[i]);
			if (value !== null && !seen.has(value)) { seen.add(value); out.push(value); }
		}
		return out;
	}

	function buildSnapshot(record) {
		if (!record) return EMPTY_SNAPSHOT;
		const entries = record.entries.slice();
		const restoreUids = Array.from(record.restoreUids.keys());
		const restoreKeys = Array.from(record.restoreKeys.keys());
		const restoreIndices = Array.from(record.restoreIndices.keys());
		if (!entries.length && !restoreUids.length && !restoreKeys.length && !restoreIndices.length) {
			return EMPTY_SNAPSHOT;
		}
		let regenPhase = null;
		let regenDraft = false;
		for (let i = entries.length - 1; i >= 0; i--) {
			const entry = entries[i];
			if (entry.kind === "regen") {
				regenPhase = entry.phase;
				regenDraft = entry.tailFailedInput === true;
				break;
			}
		}
		return Object.freeze({
			entries: Object.freeze(entries),
			restoreUids: Object.freeze(restoreUids),
			restoreKeys: Object.freeze(restoreKeys),
			restoreIndices: Object.freeze(restoreIndices),
			regenPhase: regenPhase,
			regenDraft: regenDraft
		});
	}

	function recordFor(sessionId, create) {
		const id = normalizeId(sessionId);
		if (!id) return null;
		let record = sessions.get(id);
		if (!record && create) {
			record = {
				entries: [],
				restoreUids: new Map(),
				restoreKeys: new Map(),
				restoreIndices: new Map(),
				snapshot: EMPTY_SNAPSHOT
			};
			sessions.set(id, record);
		}
		return record || null;
	}

	function emit(record, id) {
		if (record) {
			record.snapshot = buildSnapshot(record);
			if (record.snapshot === EMPTY_SNAPSHOT) sessions.delete(id);
		}
		listeners.forEach(function (listener) {
			try { listener(id); } catch (_) {}
		});
	}

	function clearEntryTimers(entry) {
		if (!entry) return;
		if (entry.leaveTimer !== null) { cancel(entry.leaveTimer); entry.leaveTimer = null; }
		if (entry.reconcileTimer !== null) { cancel(entry.reconcileTimer); entry.reconcileTimer = null; }
		if (entry.staleTimer !== null) { cancel(entry.staleTimer); entry.staleTimer = null; }
	}

	function addRestoreMarkers(record, id, entry) {
		const duration = isReducedMotion() ? 0 : restoreMsDefault;
		if (duration <= 0) return;
		const targets = {
			uids: entry.targetUids || [],
			keys: entry.targetKeys || [],
			indices: entry.targetIndices || []
		};
		if (!targets.uids.length && !targets.keys.length && !targets.indices.length) return;
		const mark = function (map, values) {
			for (let i = 0; i < values.length; i++) {
				const value = values[i];
				const existing = map.get(value);
				if (existing !== undefined && existing !== null) cancel(existing);
				const timer = schedule(function () {
					const current = sessions.get(id);
					if (!current) return;
					if (map.get(value) === timer) {
						map.delete(value);
						emit(current, id);
					}
				}, duration);
				map.set(value, timer);
			}
		};
		mark(record.restoreUids, targets.uids);
		mark(record.restoreKeys, targets.keys);
		mark(record.restoreIndices, targets.indices);
	}

	function removeEntry(sessionId, token, restore) {
		const id = normalizeId(sessionId);
		const record = sessions.get(id);
		if (!record) return false;
		const at = record.entries.findIndex(function (item) { return item.token === token; });
		if (at < 0) return false;
		const removed = record.entries.splice(at, 1)[0];
		clearEntryTimers(removed);
		if (restore === true) addRestoreMarkers(record, id, removed);
		emit(record, id);
		return true;
	}

	// 从当前已渲染的 transcript 快照中同步推导目标行信息，避免 0ms 猜测偏差。
	function inspectTranscriptTail(transcript) {
		const entries = transcript && Array.isArray(transcript.messages) ? transcript.messages : null;
		const revision = nonNegInt(transcript && transcript.revision);
		if (!entries || !entries.length) {
			return { revision: revision, lastRole: null, lastAssistant: null, lastUserBeforeAssistant: null, lastUser: null, messageCount: entries ? entries.length : 0 };
		}
		const visible = [];
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			const msg = entry && entry.message;
			if (!msg || typeof msg !== "object") continue;
			if (msg.role === "tavern-helper" && (msg.tavernRole === "user" || msg.tavernHidden === true)) continue;
			visible.push({
				index: i,
				entry: entry,
				message: msg,
				role: String(msg.role || ""),
				key: typeof entry.key === "string" && entry.key ? entry.key : ("index:" + (Number.isInteger(entry.absoluteIndex) ? entry.absoluteIndex : i)),
				uid: typeof entry.messageUid === "string" && entry.messageUid ? entry.messageUid : (typeof msg.messageUid === "string" && msg.messageUid ? msg.messageUid : ""),
				absoluteIndex: nonNegInt(entry.absoluteIndex),
				legacyTurn: posInt(entry.legacyTurn) || posInt(msg.turn),
				floorNo: posInt(entry.floorNo),
				greeting: msg.greeting === true
			});
		}
		if (!visible.length) {
			return { revision: revision, lastRole: null, lastAssistant: null, lastUserBeforeAssistant: null, lastUser: null, messageCount: entries.length };
		}
		const last = visible[visible.length - 1];
		let lastAssistant = null;
		let lastUserBeforeAssistant = null;
		for (let i = visible.length - 1; i >= 0; i--) {
			if (visible[i].role === "assistant" && !visible[i].greeting) {
				lastAssistant = visible[i];
				if (i > 0 && visible[i - 1].role === "user") lastUserBeforeAssistant = visible[i - 1];
				break;
			}
		}
		return {
			revision: revision,
			lastRole: last.role,
			lastRow: last,
			lastAssistant: lastAssistant,
			lastUserBeforeAssistant: lastUserBeforeAssistant,
			lastUser: last.role === "user" ? last : null,
			visible: visible,
			messageCount: entries.length
		};
	}

	function begin(sessionId, spec) {
		const id = normalizeId(sessionId);
		if (!id) return 0;
		const record = recordFor(id, true);
		const token = nextToken++;
		const reduced = isReducedMotion();
		const leaveMs = reduced ? 0 : (Number.isFinite(Number(spec.leaveMs)) ? Math.max(0, Number(spec.leaveMs)) : leaveMsDefault);
		const entry = {
			token: token,
			sessionId: id,
			kind: String(spec.kind || "regen"),
			phase: leaveMs <= 0 ? "settled" : "leaving",
			awaitingRevision: false,
			startedAt: Date.now(),
			baseRevision: nonNegInt(spec.baseRevision),
			targetUids: uniqueStrings(spec.targetUids),
			targetKeys: uniqueStrings(spec.targetKeys),
			targetIndices: uniqueIntegers(spec.targetIndices),
			targetTurns: Array.isArray(spec.targetTurns) ? spec.targetTurns.slice() : [],
			anchorUid: typeof spec.anchorUid === "string" && spec.anchorUid ? spec.anchorUid : "",
			anchorTurn: posInt(spec.anchorTurn),
			fromIndex: nonNegInt(spec.fromIndex),
			targetTurn: posInt(spec.targetTurn),
			targetFloorNo: posInt(spec.targetFloorNo),
			tailAssistantOnly: spec.tailAssistantOnly === true,
			tailFailedInput: spec.tailFailedInput === true,
			includeTailUser: spec.includeTailUser === true,
			leaveTimer: null,
			reconcileTimer: null,
			staleTimer: null
		};
		// 同一会话同类型（如重复点击 regen）只保留最新一条。
		for (let i = record.entries.length - 1; i >= 0; i--) {
			if (record.entries[i].kind === entry.kind) {
				clearEntryTimers(record.entries[i]);
				record.entries.splice(i, 1);
			}
		}
		if (leaveMs > 0) {
			entry.leaveTimer = schedule(function () {
				const current = sessions.get(id);
				if (!current) return;
				const idx = current.entries.findIndex(function (item) { return item.token === token; });
				if (idx < 0) return;
				const live = current.entries[idx];
				if (live.phase !== "leaving") return;
				current.entries[idx] = Object.assign({}, live, { phase: "settled", leaveTimer: null });
				emit(current, id);
			}, leaveMs);
		}
		entry.staleTimer = schedule(function () {
			removeEntry(id, token, false);
		}, maxStaleMs);
		record.entries.push(entry);
		emit(record, id);
		return token;
	}

	function startRegenerate(sessionId, info) {
		const optsInfo = info || {};
		const tail = inspectTranscriptTail(optsInfo.transcript || null);
		const isFailedTail = optsInfo.failedTail === true || (tail.lastRole === "user");
		if (isFailedTail) {
			return begin(sessionId, {
				kind: "regen",
				baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
				tailFailedInput: true,
				targetFloorNo: tail.lastAssistant ? tail.lastAssistant.floorNo + 1 : null
			});
		}
		const target = tail.lastAssistant;
		return begin(sessionId, {
			kind: "regen",
			baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
			targetUids: target && target.uid ? [target.uid] : (optsInfo.targetUid ? [optsInfo.targetUid] : []),
			targetKeys: target && target.key ? [target.key] : [],
			targetIndices: target && target.absoluteIndex !== null ? [target.absoluteIndex] : [],
			targetTurn: target ? target.legacyTurn : (optsInfo.targetTurn || null),
			targetFloorNo: target ? target.floorNo : null,
			tailAssistantOnly: true
		});
	}

	function startRollback(sessionId, info) {
		const optsInfo = info || {};
		const tail = inspectTranscriptTail(optsInfo.transcript || null);
		const clearIncomplete = optsInfo.clearIncomplete === true;
		const uids = [];
		const keys = [];
		const indices = [];
		let fromIndex = null;
		if (clearIncomplete) {
			if (tail.lastAssistant) {
				if (tail.lastAssistant.uid) uids.push(tail.lastAssistant.uid);
				keys.push(tail.lastAssistant.key);
				if (tail.lastAssistant.absoluteIndex !== null) indices.push(tail.lastAssistant.absoluteIndex);
			}
		} else {
			if (tail.lastAssistant) {
				if (tail.lastUserBeforeAssistant) {
					if (tail.lastUserBeforeAssistant.uid) uids.push(tail.lastUserBeforeAssistant.uid);
					keys.push(tail.lastUserBeforeAssistant.key);
					if (tail.lastUserBeforeAssistant.absoluteIndex !== null) {
						indices.push(tail.lastUserBeforeAssistant.absoluteIndex);
						fromIndex = tail.lastUserBeforeAssistant.absoluteIndex;
					}
				}
				if (tail.lastAssistant.uid) uids.push(tail.lastAssistant.uid);
				keys.push(tail.lastAssistant.key);
				if (tail.lastAssistant.absoluteIndex !== null) {
					indices.push(tail.lastAssistant.absoluteIndex);
					if (fromIndex === null) fromIndex = tail.lastAssistant.absoluteIndex;
				}
			} else if (tail.lastUser) {
				if (tail.lastUser.uid) uids.push(tail.lastUser.uid);
				keys.push(tail.lastUser.key);
				if (tail.lastUser.absoluteIndex !== null) {
					indices.push(tail.lastUser.absoluteIndex);
					fromIndex = tail.lastUser.absoluteIndex;
				}
			}
		}
		return begin(sessionId, {
			kind: "rollback",
			baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
			targetUids: uids,
			targetKeys: keys,
			targetIndices: indices,
			fromIndex: clearIncomplete ? null : fromIndex,
			targetTurn: Number(optsInfo.targetTurn) || (tail.lastAssistant && tail.lastAssistant.legacyTurn) || null,
			tailAssistantOnly: clearIncomplete,
			includeTailUser: !clearIncomplete
		});
	}

	function startRollbackTo(sessionId, info) {
		const optsInfo = info || {};
		const tail = inspectTranscriptTail(optsInfo.transcript || null);
		const anchorUid = typeof optsInfo.messageUid === "string" ? optsInfo.messageUid : "";
		const anchorTurn = Number(optsInfo.turn) || null;
		const uids = [];
		const keys = [];
		const indices = [];
		let fromIndex = null;
		if (tail.visible && tail.visible.length) {
			let anchorPos = -1;
			for (let i = tail.visible.length - 1; i >= 0; i--) {
				const item = tail.visible[i];
				if (anchorUid && item.uid === anchorUid) { anchorPos = i; break; }
				if (!anchorUid && anchorTurn && item.role === "assistant" && item.legacyTurn === anchorTurn) { anchorPos = i; break; }
			}
			if (anchorPos >= 0) {
				for (let i = anchorPos + 1; i < tail.visible.length; i++) {
					const item = tail.visible[i];
					if (item.uid) uids.push(item.uid);
					keys.push(item.key);
					if (item.absoluteIndex !== null) {
						indices.push(item.absoluteIndex);
						if (fromIndex === null) fromIndex = item.absoluteIndex;
					}
				}
			}
		}
		return begin(sessionId, {
			kind: "rollback-to",
			baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
			anchorUid: anchorUid,
			anchorTurn: anchorTurn,
			fromIndex: fromIndex,
			targetUids: uids,
			targetKeys: keys,
			targetIndices: indices
		});
	}

	function startWithdraw(sessionId, info) {
		const optsInfo = info || {};
		const tail = inspectTranscriptTail(optsInfo.transcript || null);
		const uids = [];
		const keys = [];
		const indices = [];
		let fromIndex = null;
		if (tail.lastUser) {
			if (tail.lastUser.uid) uids.push(tail.lastUser.uid);
			keys.push(tail.lastUser.key);
			if (tail.lastUser.absoluteIndex !== null) {
				indices.push(tail.lastUser.absoluteIndex);
				fromIndex = tail.lastUser.absoluteIndex;
			}
		}
		return begin(sessionId, {
			kind: "withdraw",
			baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
			targetUids: uids,
			targetKeys: keys,
			targetIndices: indices,
			fromIndex: fromIndex,
			includeTailUser: true
		});
	}

	function startDelete(sessionId, info) {
		const optsInfo = info || {};
		const tail = inspectTranscriptTail(optsInfo.transcript || null);
		const items = Array.isArray(optsInfo.items) ? optsInfo.items : [];
		const uids = [];
		const keys = [];
		const indices = [];
		const targetTurns = [];
		for (let i = 0; i < items.length; i++) {
			const item = items[i];
			if (!item || typeof item !== "object") continue;
			if (typeof item.messageUid === "string" && item.messageUid) uids.push(item.messageUid);
			const msgIdx = nonNegInt(item.messageIndex);
			if (msgIdx !== null) indices.push(msgIdx);
			const sTurn = posInt(item.storyTurn);
			const uTurn = posInt(item.turn);
			if (item.role === "assistant" && sTurn !== null) {
				targetTurns.push({ role: "assistant", turn: sTurn });
			} else if (item.role === "user" && uTurn !== null) {
				targetTurns.push({ role: "user", turn: uTurn });
			}
		}
		if (tail.visible && tail.visible.length) {
			const uidSet = new Set(uids);
			const indexSet = new Set(indices);
			for (let i = 0; i < tail.visible.length; i++) {
				const row = tail.visible[i];
				if ((row.uid && uidSet.has(row.uid)) || (row.absoluteIndex !== null && indexSet.has(row.absoluteIndex))) {
					keys.push(row.key);
					if (row.uid) uids.push(row.uid);
				}
			}
		}
		return begin(sessionId, {
			kind: "delete",
			baseRevision: optsInfo.baseRevision !== undefined ? optsInfo.baseRevision : tail.revision,
			targetUids: uids,
			targetKeys: keys,
			targetIndices: indices,
			targetTurns: targetTurns
		});
	}

	// RPC 成功完成后：如果 transcript 尚未推进到新 revision，短暂保住折叠/等待态防止旧内容闪回一帧。
	function commit(sessionId, token, options) {
		const id = normalizeId(sessionId);
		const record = sessions.get(id);
		if (!record) return false;
		const at = record.entries.findIndex(function (item) {
			return token ? item.token === token : item.kind === (options && options.kind);
		});
		if (at < 0) return false;
		const entry = record.entries[at];
		const currentRevision = options ? nonNegInt(options.currentRevision) : null;
		if (currentRevision !== null && entry.baseRevision !== null && currentRevision > entry.baseRevision) {
			return removeEntry(id, entry.token, false);
		}
		const updated = Object.assign({}, entry, { awaitingRevision: true });
		if (updated.reconcileTimer !== null) cancel(updated.reconcileTimer);
		updated.reconcileTimer = schedule(function () {
			removeEntry(id, updated.token, false);
		}, awaitingRevisionTimeoutMs);
		record.entries[at] = updated;
		emit(record, id);
		return true;
	}

	// RPC 失败或重生成被中止保留原正文时：立即解除隐藏并触发柔和淡回。
	function revert(sessionId, token, options) {
		const id = normalizeId(sessionId);
		const record = sessions.get(id);
		if (!record) return false;
		const at = record.entries.findIndex(function (item) {
			return token ? item.token === token : item.kind === (options && options.kind);
		});
		if (at < 0) return false;
		return removeEntry(id, record.entries[at].token, true);
	}

	function cancelByKind(sessionId, kind, restore) {
		const id = normalizeId(sessionId);
		const record = sessions.get(id);
		if (!record) return;
		const tokens = record.entries.filter(function (item) { return !kind || item.kind === kind; }).map(function (item) { return item.token; });
		for (let i = 0; i < tokens.length; i++) removeEntry(id, tokens[i], restore === true);
	}

	function reconcileRevision(sessionId, revision) {
		const id = normalizeId(sessionId);
		const rev = nonNegInt(revision);
		if (!id || rev === null) return;
		const record = sessions.get(id);
		if (!record || !record.entries.length) return;
		const toRemove = [];
		for (let i = 0; i < record.entries.length; i++) {
			const entry = record.entries[i];
			if (entry.awaitingRevision && (entry.baseRevision === null || rev > entry.baseRevision)) {
				toRemove.push(entry.token);
			}
		}
		for (let i = 0; i < toRemove.length; i++) removeEntry(id, toRemove[i], false);
	}

	function getSnapshot(sessionId) {
		const record = sessions.get(normalizeId(sessionId));
		return record ? record.snapshot : EMPTY_SNAPSHOT;
	}

	function subscribe(listener) {
		if (typeof listener !== "function") return function () {};
		listeners.add(listener);
		return function () { listeners.delete(listener); };
	}

	function clear(sessionId) {
		if (sessionId !== undefined && sessionId !== null) {
			const id = normalizeId(sessionId);
			const record = sessions.get(id);
			if (!record) return;
			record.entries.forEach(clearEntryTimers);
			record.restoreUids.forEach(function (t) { cancel(t); });
			record.restoreKeys.forEach(function (t) { cancel(t); });
			record.restoreIndices.forEach(function (t) { cancel(t); });
			sessions.delete(id);
			emit(null, id);
			return;
		}
		for (const [id, record] of Array.from(sessions.entries())) {
			record.entries.forEach(clearEntryTimers);
			record.restoreUids.forEach(function (t) { cancel(t); });
			record.restoreKeys.forEach(function (t) { cancel(t); });
			record.restoreIndices.forEach(function (t) { cancel(t); });
			sessions.delete(id);
		}
		listeners.forEach(function (listener) { try { listener(""); } catch (_) {} });
	}

	return Object.freeze({
		startRegenerate: startRegenerate,
		startRollback: startRollback,
		startRollbackTo: startRollbackTo,
		startWithdraw: startWithdraw,
		startDelete: startDelete,
		commit: commit,
		revert: revert,
		cancelByKind: cancelByKind,
		reconcileRevision: reconcileRevision,
		getSnapshot: getSnapshot,
		subscribe: subscribe,
		clear: clear
	});
}

// 纯函数：计算渲染行数组中每一行的乐观过渡状态（供 StoryTranscriptList 与单元测试复用）。
function resolveTavernStoryRowTransitions(rows, snapshot, options) {
	const list = Array.isArray(rows) ? rows : [];
	if (!snapshot || (!snapshot.entries.length && !snapshot.restoreUids.length && !snapshot.restoreKeys.length && !snapshot.restoreIndices.length)) {
		return null;
	}
	const opts = options || {};
	const liveStreamingRowKey = typeof opts.liveStreamingRowKey === "string" ? opts.liveStreamingRowKey : "";
	const liveStreamingRowUid = typeof opts.liveStreamingRowUid === "string" ? opts.liveStreamingRowUid : "";
	const states = new Map();

	let lastNonGreetingAssistantIndex = -1;
	for (let i = list.length - 1; i >= 0; i--) {
		if (list[i] && list[i].role === "assistant" && !list[i].greeting) {
			lastNonGreetingAssistantIndex = i;
			break;
		}
	}

	function matchRowIdentity(entry, row) {
		if (!row) return false;
		if (row.messageUid && entry.targetUids.includes(row.messageUid)) return true;
		if (row.key && entry.targetKeys.includes(row.key)) return true;
		if (row.absoluteIndex !== null && row.absoluteIndex !== undefined && entry.targetIndices.includes(row.absoluteIndex)) return true;
		return false;
	}

	for (let e = 0; e < snapshot.entries.length; e++) {
		const entry = snapshot.entries[e];
		if (entry.kind === "regen") {
			if (entry.tailFailedInput) continue;
			let targetIdx = -1;
			for (let i = list.length - 1; i >= 0; i--) {
				const row = list[i];
				if (!row || row.role !== "assistant" || row.greeting) continue;
				if (matchRowIdentity(entry, row)) { targetIdx = i; break; }
			}
			if (targetIdx < 0 && entry.tailAssistantOnly && lastNonGreetingAssistantIndex >= 0) {
				targetIdx = lastNonGreetingAssistantIndex;
			}
			if (targetIdx >= 0) {
				const row = list[targetIdx];
				const takenByStream = row.streaming === true && (
					(liveStreamingRowUid && row.messageUid === liveStreamingRowUid)
					|| (liveStreamingRowKey && row.key === liveStreamingRowKey)
				);
				if (!takenByStream) {
					states.set(targetIdx, {
						kind: "regen",
						phase: entry.phase,
						delayMs: 0,
						floorNo: row.floorNo || entry.targetFloorNo || null
					});
				}
			}
			continue;
		}

		if (entry.kind === "rollback-to") {
			let anchorIdx = -1;
			for (let i = list.length - 1; i >= 0; i--) {
				const row = list[i];
				if (!row) continue;
				if (entry.anchorUid && row.messageUid === entry.anchorUid) { anchorIdx = i; break; }
				if (!entry.anchorUid && entry.anchorTurn && row.role === "assistant" && row.legacyTurn === entry.anchorTurn) { anchorIdx = i; break; }
			}
			const matched = [];
			for (let i = 0; i < list.length; i++) {
				const row = list[i];
				if (!row) continue;
				const afterAnchor = anchorIdx >= 0 ? i > anchorIdx : false;
				const byIndex = entry.fromIndex !== null && row.absoluteIndex !== null && row.absoluteIndex >= entry.fromIndex;
				if (afterAnchor || byIndex || matchRowIdentity(entry, row)) matched.push(i);
			}
			for (let k = 0; k < matched.length; k++) {
				const idx = matched[k];
				const fromBottom = (matched.length - 1) - k;
				states.set(idx, {
					kind: "remove",
					phase: entry.phase,
					delayMs: Math.min(120, fromBottom * 24)
				});
			}
			continue;
		}

		if (entry.kind === "rollback") {
			const matched = [];
			for (let i = 0; i < list.length; i++) {
				const row = list[i];
				if (!row) continue;
				if (matchRowIdentity(entry, row)) { matched.push(i); continue; }
				if (entry.fromIndex !== null && row.absoluteIndex !== null && row.absoluteIndex >= entry.fromIndex) {
					matched.push(i);
				}
			}
			if (!matched.length && lastNonGreetingAssistantIndex >= 0) {
				if (entry.includeTailUser && lastNonGreetingAssistantIndex > 0 && list[lastNonGreetingAssistantIndex - 1]?.role === "user") {
					matched.push(lastNonGreetingAssistantIndex - 1);
				}
				matched.push(lastNonGreetingAssistantIndex);
			}
			for (let k = 0; k < matched.length; k++) {
				const idx = matched[k];
				const fromBottom = (matched.length - 1) - k;
				states.set(idx, {
					kind: "remove",
					phase: entry.phase,
					delayMs: Math.min(60, fromBottom * 24)
				});
			}
			continue;
		}

		if (entry.kind === "withdraw") {
			let matched = [];
			for (let i = 0; i < list.length; i++) {
				const row = list[i];
				if (!row) continue;
				if (matchRowIdentity(entry, row) || (entry.fromIndex !== null && row.absoluteIndex !== null && row.absoluteIndex >= entry.fromIndex)) {
					matched.push(i);
				}
			}
			if (!matched.length && list.length > 0 && list[list.length - 1]?.role === "user") {
				matched.push(list.length - 1);
			}
			for (let k = 0; k < matched.length; k++) {
				states.set(matched[k], { kind: "remove", phase: entry.phase, delayMs: 0 });
			}
			continue;
		}

		if (entry.kind === "delete") {
			const matched = [];
			for (let i = 0; i < list.length; i++) {
				const row = list[i];
				if (!row) continue;
				let hit = matchRowIdentity(entry, row);
				if (!hit && entry.targetTurns.length) {
					hit = entry.targetTurns.some(function (t) {
						return t.role === row.role && Number(row.legacyTurn) === Number(t.turn);
					});
				}
				if (hit) matched.push(i);
			}
			for (let k = 0; k < matched.length; k++) {
				states.set(matched[k], {
					kind: "remove",
					phase: entry.phase,
					delayMs: Math.min(100, k * 20)
				});
			}
		}
	}

	if (snapshot.restoreUids.length || snapshot.restoreKeys.length || snapshot.restoreIndices.length) {
		for (let i = 0; i < list.length; i++) {
			if (states.has(i)) continue;
			const row = list[i];
			if (!row) continue;
			const hit = (row.messageUid && snapshot.restoreUids.includes(row.messageUid))
				|| (row.key && snapshot.restoreKeys.includes(row.key))
				|| (row.absoluteIndex !== null && row.absoluteIndex !== undefined && snapshot.restoreIndices.includes(row.absoluteIndex));
			if (hit) states.set(i, { kind: "restore", phase: "restoring", delayMs: 0 });
		}
	}

	return states.size ? states : null;
}

const tavernOptimisticStoryTransitions = createTavernOptimisticStoryTransitions();
