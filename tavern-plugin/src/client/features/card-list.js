		async function deleteTavernCards(cards, remove) {
			const results = [];
			const paths = new Set();
			for (const card of cards) {
				if (paths.has(card.path)) continue;
				paths.add(card.path);
				try {
					const result = await remove(card.path);
					if (!result || result.deleted !== true) throw new Error((globalThis.__dshTavernT?.("cardList.426c6e59") ?? "人物卡未删除"));
					results.push({ path: card.path, name: card.name, ok: true });
				} catch (error) { results.push({ path: card.path, name: card.name, ok: false, error: String(error && error.message || error) }); }
			}
			return results;
		}

		function isMissingSessionArchiveError(error) {
			const code = String(error?.rpcError?.code || error?.cause?.rpcError?.code || error?.code || error?.cause?.code || "").trim().toLowerCase();
			if (code === "session/not-found" || code === "session-not-found" || code === "session_not_found") return true;
			const message = String(error && error.message || error || "").toLowerCase();
			return message.includes("session-not-found") || message.includes("session/not-found") || (message.includes("cannot archive session") && message.includes("no such session"));
		}

		// Stop Tavern work first, then archive the DSH session, then remove the record;
		// a chat whose session cannot be archived is kept so it never becomes a hidden orphan.
		// Archiving is one host round-trip per session, so a batch runs a few at a time —
		// it used to wait for each one before starting the next.
		const ARCHIVE_CONCURRENCY = 4;
		function tavernSessionErrorCode(error) {
			const raw = error && typeof error === "object"
				? (error.code || (error.rpcError && error.rpcError.code) || (error.error && error.error.code) || (error.cause && (error.cause.code || (error.cause.rpcError && error.cause.rpcError.code))) || (error.data && error.data.code) || "")
				: "";
			return String(raw || "").trim().toLowerCase();
		}
		function isActiveTavernSessionError(error) {
			const code = tavernSessionErrorCode(error);
			if (code === "workspace/session-active" || code === "session-active") return true;
			const message = String(error && error.message || error || "").toLowerCase();
			return message.indexOf("workspace/session-active") >= 0;
		}
		function tavernChatArchiveLabel(item, currentTitle) {
			const title = String(currentTitle || (item && item.title) || "").trim();
			const cardName = String(item && item.cardName || "").trim();
			if (title && cardName && title !== cardName && title.toLowerCase().indexOf(cardName.toLowerCase()) < 0) {
				return cardName + " · " + title;
			}
			if (title) return title;
			if (cardName) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: cardName }) : (cardName + "的新对话"));
			return String(item && (item.chatId || item.sessionId) || "");
		}
		function formatTavernChatList(items, titleOf, limit) {
			const maxItems = Number.isInteger(limit) && limit > 0 ? limit : 10;
			const lines = items.slice(0, maxItems).map(function (item) {
				const currentTitle = typeof titleOf === "function" ? titleOf(item) : "";
				return "• " + tavernChatArchiveLabel(item, currentTitle);
			}).join("\n");
			if (items.length <= maxItems) return lines;
			return lines + (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.6ee57e57", { p0: items.length }) : ("\n……共 " + items.length + " 个 Tavern 存档"));
		}
		// Chats this page is deleting or has deleted. Between the archive step and the record
		// removal a chat is already archived, so the history would list it under 已归档 with a
		// 恢复 that cannot bring it back; the lists hide these instead. Failures are released.
		const tavernChatRemovals = (function () {
			let removing = new Set();
			const listeners = new Set();
			function publish(next) { removing = next; listeners.forEach(listener => listener()); }
			return {
				begin(chatIds) { publish(new Set([...removing, ...chatIds])); },
				release(chatIds) {
					if (!chatIds.some(id => removing.has(id))) return;
					const next = new Set(removing);
					chatIds.forEach(id => next.delete(id));
					publish(next);
				},
				subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
				getSnapshot() { return removing; }
			};
		})();
		async function deleteTavernChats(items, archiveSession, call = rpc) {
			const chatIds = items.map(item => item.chatId);
			tavernChatRemovals.begin(chatIds);
			let outcome;
			try { outcome = await archiveAndDeleteTavernChats(items, archiveSession, call); }
			catch (error) { tavernChatRemovals.release(chatIds); throw error; }
			const removed = new Set(outcome.removed);
			for (const item of items) if (removed.has(item.chatId)) tavernSessionRetention.discard(item.sessionId);
			tavernChatRemovals.release(chatIds.filter(id => !removed.has(id)));
			return outcome;
		}
		async function archiveAndDeleteTavernChats(items, archiveSession, call) {
			const failures = [];
			const reboundSessions = {};
			function recordReboundSessions(sourceItems, results) {
				for (const result of results || []) {
					if (!result || result.ok !== false || result.reason !== "binding-mismatch" || typeof result.currentSessionId !== "string" || !result.currentSessionId) continue;
					const item = sourceItems.find(entry => entry.chatId === result.chatId);
					if (item && item.sessionId && item.sessionId !== result.currentSessionId) reboundSessions[item.sessionId] = result.currentSessionId;
				}
			}
			if (!items.length) return { removed: [], failures, unavailableSessionIds: [], reboundSessions };
			const prepared = await call("prepareDeleteChats", {
				chatIds: items.map(item => item.chatId),
				targets: items.map(item => ({ chatId: item.chatId, sessionId: item.sessionId || "" }))
			});
			failures.push(...prepared.results.filter(result => !result.ok));
			recordReboundSessions(items, prepared.results);
			const eligible = items.filter(item => prepared.results.some(result => result.chatId === item.chatId && result.ok));
			const archived = new Set();
			let next = 0;
			async function archiveSome() {
				for (;;) {
					const index = next++;
					if (index >= eligible.length) return;
					const item = eligible[index];
					try {
						try { await archiveSession(item.sessionId); }
						catch (archiveError) {
							if (isActiveTavernSessionError(archiveError)) {
								try { await archiveSession(item.sessionId, { stopActivity: true }); }
								catch (retryError) { if (!isMissingSessionArchiveError(retryError)) throw retryError; }
							} else if (!isMissingSessionArchiveError(archiveError)) throw archiveError;
						}
						archived.add(item.chatId);
					} catch (error) { failures.push({ chatId: item.chatId, error: String(error && error.message || error) }); }
				}
			}
			await Promise.all(Array.from({ length: Math.min(ARCHIVE_CONCURRENCY, eligible.length) }, archiveSome));
			const ready = eligible.filter(item => archived.has(item.chatId));
			const unavailableSessionIds = ready.map(item => item.sessionId);
			if (!ready.length) return { removed: [], failures, unavailableSessionIds, reboundSessions };
			const chatIds = ready.map(item => item.chatId);
			try {
				const deleted = await call("deleteChats", {
					chatIds,
					targets: ready.map(item => ({ chatId: item.chatId, sessionId: item.sessionId || "" }))
				});
				failures.push(...deleted.results.filter(result => !result.ok));
				recordReboundSessions(ready, deleted.results);
				return { removed: deleted.results.filter(result => result.ok).map(result => result.chatId), failures, unavailableSessionIds, reboundSessions };
			} catch (error) {
				failures.push(...chatIds.map(chatId => ({ chatId, error: String(error && error.message || error) })));
				return { removed: [], failures, unavailableSessionIds, reboundSessions };
			}
		}

		function tavernCardPathKey(path) {
			return String(path || "").replace(/\\/g, "/");
		}

		// Play history survives its card unless the user opts in; card workbench chats are kept.
		async function askTavernCardChatRemoval(paths, askConfirm, call = rpc) {
			const wanted = new Set(paths.map(tavernCardPathKey));
			const listed = await call("listSessions");
			const chats = (listed.sessions || []).filter(entry => entry.chatId && groupOfMode(entry.mode) === "play" && wanted.has(tavernCardPathKey(entry.cardPath)));
			if (!chats.length) return [];
			const counts = new Map();
			for (const entry of chats) { const key = tavernCardPathKey(entry.cardPath); counts.set(key, { name: entry.cardName || key, count: (counts.get(key)?.count || 0) + 1 }); }
			const lines = paths.length > 1 ? "\n\n" + Array.from(counts.values()).slice(0, 20).map(item => (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.aacc88af", { p0: item.name, p1: item.count }) : ("• " + item.name + "：" + item.count + " 个"))).join("\n") + (counts.size > 20 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.801288a5", { p0: counts.size }) : ("\n……共 " + counts.size + " 张卡")) : "") : "";
			const accepted = await askConfirm((paths.length > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.80db9373", { p0: counts.size }) : ("所选人物卡中有 " + counts.size + " 张")) : (globalThis.__dshTavernT?.("common.44fd2492") ?? "这张人物卡")) + (globalThis.__dshTavernT?.("cardList.e2698ec3") ?? "还有 ") + chats.length + (globalThis.__dshTavernT?.("cardList.26b3a3db") ?? " 个游玩记录，要一起彻底删除吗？") + lines + (globalThis.__dshTavernT?.("cardList.a5b34372") ?? "\n\n这些游玩记录的酒馆存档、插件数据和媒体也会永久删除。"), { confirmText: (globalThis.__dshTavernT?.("cardList.e6ac1714") ?? "一起彻底删除"), cancelText: (globalThis.__dshTavernT?.("cardList.e7177ec5") ?? "保留游玩记录") });
			return accepted ? chats : [];
		}

		// Only history of cards that were actually deleted is removed.
		async function removeTavernCardChats(chats, results, archiveSession, call = rpc) {
			const deletedPaths = new Set(results.filter(item => item.ok).map(item => tavernCardPathKey(item.path)));
			const items = chats.filter(entry => deletedPaths.has(tavernCardPathKey(entry.cardPath)));
			if (!items.length) return { notice: "", sessionIds: [], failedCount: 0, reboundSessions: {} };
			let outcome;
			try { outcome = await deleteTavernChats(items, archiveSession, call); }
			catch (error) { return { notice: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.fd54aaf6", { p0: String(error && error.message || error) }) : ("游玩记录删除失败：" + String(error && error.message || error))), sessionIds: [], failedCount: items.length, reboundSessions: {} }; }
			return { notice: (globalThis.__dshTavernT?.("cardList.9082f574") ?? "游玩记录删除 ") + outcome.removed.length + (globalThis.__dshTavernT?.("common.6ee50f2d") ?? " 个") + (outcome.failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.54c3b94d", { p0: outcome.failures.length }) : ("，" + outcome.failures.length + " 个失败，可在左侧历史中重试")) : ""), sessionIds: outcome.unavailableSessionIds, failedCount: outcome.failures.length, reboundSessions: outcome.reboundSessions || {} };
		}

		// An archived session leaves the active history even if its save could not be deleted.
		function announceTavernSessionsUnavailable(sessionIds, reboundSessions) {
			if (sessionIds.length) {
				const detail = reboundSessions && typeof reboundSessions === "object" && Object.keys(reboundSessions).length
					? { sessionIds, reboundSessions }
					: { sessionIds };
				window.dispatchEvent(new CustomEvent("dsh-tavern-sessions-unavailable", { detail }));
			}
		}

		// @include card-organization.js
		// @include card-actions.js

		function useCardBatchDeletion(cards, busy, setBusy, refresh, archiveSession) {
            const askConfirm = useTavernConfirm();
			const [managing, setManaging] = React.useState(false);
			const [paths, setPaths] = React.useState([]);
			const [notice, setNotice] = React.useState("");
			const running = React.useRef(false);
			const selected = cards.filter(card => paths.includes(card.path));
			function toggle(path) { if (!busy && !running.current) setPaths(previous => previous.includes(path) ? previous.filter(value => value !== path) : previous.concat(path)); }
			function isSelected(path) { return paths.includes(path); }
			function reset() { setManaging(false); setPaths([]); setNotice(""); }
			async function removeSelected() {
				if (busy || running.current || !selected.length) return;
				const names = selected.slice(0, 20).map(card => "• " + card.name + "（" + card.path + "）").join("\n");
				if (!await askConfirm(names + (selected.length > 20 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.1e912c29", { p0: selected.length }) : ("\n……共 " + selected.length + " 张")) : "") + (globalThis.__dshTavernT?.("cardList.a3afd9d5") ?? "\n\n此操作不可撤销。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.2864205b", { p0: selected.length }) : ("删除所选的 " + selected.length + " 张人物卡？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "card-bulk" })) return;
				let chats;
				try { chats = archiveSession ? await askTavernCardChatRemoval(selected.map(card => card.path), askConfirm) : []; }
				catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9d9aaea3", { p0: String(error && error.message || error) }) : ("读取游玩记录失败，未删除人物卡：" + String(error && error.message || error)))); return; }
				running.current = true; setBusy(true); setNotice("");
				try {
					const results = await deleteTavernCards(selected, path => rpc("deleteCard", { path }));
					const failed = results.filter(item => !item.ok);
					const chatRemoval = await removeTavernCardChats(chats, results, archiveSession);
					const chatNotice = chatRemoval.notice;
					announceTavernSessionsUnavailable(chatRemoval.sessionIds, chatRemoval.reboundSessions);
					setPaths(failed.map(item => item.path));
					setNotice((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + (results.length - failed.length) + (globalThis.__dshTavernT?.("common.972cc4b6") ?? " 张") + (failed.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.650374f5", { p0: failed.length, p1: failed.map(item => item.name + "：" + item.error).join("；") }) : ("，" + failed.length + " 张失败，可重试：" + failed.map(item => item.name + "：" + item.error).join("；"))) : "。") + (chatNotice ? " " + chatNotice + "。" : ""));
					await refresh();
					notifyTavernDataChanged(["cards", "sessions"], "cards");
				} catch (error) { setNotice(previous => (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.a2ca3df1", { p0: previous, p1: String(error && error.message || error) }) : (previous + " 刷新失败：" + String(error && error.message || error)))); }
				finally { running.current = false; setBusy(false); }
			}
			// Esc leaves selecting (after any menu or dialog above it took its own Esc).
			React.useEffect(function () {
				if (!managing) return;
				function onKey(event) { if (event.key === "Escape" && !event.defaultPrevented && !running.current) reset(); }
				window.addEventListener("keydown", onKey);
				return function () { window.removeEventListener("keydown", onKey); };
			}, [managing]);
			// The selection bar floats at the bottom of the list (render it after the grid): ✕, the count, 全选, the caller's
			// own actions (`extra`: tags, star) and 删除.
			function toolbar(visible, extra) {
				const h = React.createElement;
				const allSelected = visible.length > 0 && visible.every(card => paths.includes(card.path));
				function toggleAll() {
					if (allSelected) setPaths(previous => previous.filter(path => !visible.some(card => card.path === path)));
					else setPaths(previous => Array.from(new Set(previous.concat(visible.map(card => card.path)))));
				}
				return h("div", { className: "dsh-tavern-card-batch-dock" },
					notice ? h("div", { role: "status", className: "dsh-tavern-card-batch-notice" }, notice) : null,
					h("div", { className: "dsh-tavern-card-batch", role: "toolbar", "aria-label": (globalThis.__dshTavernT?.("common.83c68005") ?? "多选") },
						dshCardIconButton({ icon: dshCardIcon("close", 14), disabled: busy, className: "dsh-tavern-card-batch-exit", label: (globalThis.__dshTavernT?.("common.c194fdd6") ?? "退出多选"), onClick: reset }),
						h("span", { className: "dsh-tavern-card-batch-count" }, selected.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.ecf401e4", { p0: selected.length }) : ("已选 " + selected.length + " 张")) : (globalThis.__dshTavernT?.("cardList.f43e0937") ?? "点卡片选择")),
						h("span", { className: "dsh-tavern-card-batch-sep", "aria-hidden": true }),
						dshCardButton({ variant: "ghost", size: "sm", disabled: busy || !visible.length, onClick: toggleAll }, allSelected ? (globalThis.__dshTavernT?.("common.78fe5b03") ?? "取消全选") : (globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选")),
						extra || null,
						dshCardButton({ variant: "ghost", size: "sm", danger: true, icon: dshCardIcon("trash", 14), disabled: busy || !selected.length, onClick: removeSelected }, running.current ? (globalThis.__dshTavernT?.("common.91647936") ?? "正在删除…") : (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))));
			}
			function checkbox(card) {
				return managing ? React.createElement("input", {
					type: "checkbox",
					className: "dsh-tavern-card-batch-checkbox",
					checked: paths.includes(card.path),
					disabled: busy,
					"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.5d67c4df", { p0: card.name, p1: card.path }) : ("选择人物卡：" + card.name + "（" + card.path + "）")),
					onClick: function (event) { event.stopPropagation(); },
					onChange: function () { toggle(card.path); }
				}) : null;
			}
			return { managing, toggle, toolbar, checkbox, isSelected, reset, paths, begin: function (initial) { setManaging(true); setPaths(Array.isArray(initial) ? initial : []); setNotice(""); } };
		}

		function tavernHistoryCardKey(item) {
			return item.cardPath ? "card:" + item.cardPath : "unbound:" + (item.chatId || item.sessionId);
		}

		// Latest of opened, saved, or replied to (the live session summary). This is
		// "where was I last", used to pick the conversation to open — never to order the list.
		function tavernHistoryActivity(item, summaries = {}) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			return Math.max(timestamp(item.lastOpenedAt), timestamp(item.updatedAt), timestamp(summaries[item.sessionId]?.updatedAt));
		}

		// Reply time: only storage writes and the host session summary's reply stamp.
		// Switching to a conversation must not move it — only a new reply does.
		function tavernHistoryReplyAt(item, summaries = {}) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			return Math.max(timestamp(item.updatedAt), timestamp(summaries[item.sessionId]?.updatedAt));
		}

		// 设置 › 高级 › 对话按最新回复排序：默认 created（创建时间固定排列），recent 为最近活动优先。
		function tavernHistoryOrder(order) { return order === "recent" ? "recent" : "created"; }

		// 一行右侧那个时间：创建序时是创建时间，最新回复序时是这行的最近回复时间。
		function tavernHistoryStamp(item, summary, summaries, order) {
			if (tavernHistoryOrder(order) === "recent") {
				return tavernHistoryReplyAt(item, summaries || (summary ? { [item.sessionId]: summary } : {}));
			}
			return Number(item.createdAt) || Number(item.lastOpenedAt) || Number(summary && summary.updatedAt) || Number(item.updatedAt) || 0;
		}

		function sortTavernHistoryByActivity(history, summaries = {}) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			return history.slice().sort(function (left, right) {
				return tavernHistoryReplyAt(right, summaries) - tavernHistoryReplyAt(left, summaries) || timestamp(right.createdAt) - timestamp(left.createdAt);
			});
		}

		// 最新回复序下整张列表按回复时间排；创建序保持注册表的固定位置（同时间按最近打开）。
		function orderTavernHistory(history, summaries = {}, order) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			if (tavernHistoryOrder(order) === "recent") return sortTavernHistoryByActivity(history, summaries);
			return history.slice().sort(function (left, right) {
				return timestamp(right.createdAt) - timestamp(left.createdAt) || timestamp(right.lastOpenedAt) - timestamp(left.lastOpenedAt);
			});
		}

		function groupTavernHistory(history, summaries = {}, order) {
			function timestamp(value) { const n = Number(value); return Number.isFinite(n) ? n : (Date.parse(value) || 0); }
			function activity(item) { return tavernHistoryReplyAt(item, summaries); }
			// Groups follow the latest reply; conversations inside keep their creation order
			// unless 「对话按最新回复排序」 is on, then the inner list follows the same reply time.
			const groups = new Map();
			for (const item of history.slice().sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt))) {
				const key = tavernHistoryCardKey(item);
				if (!groups.has(key)) groups.set(key, { key, name: item.cardName || (globalThis.__dshTavernT?.("common.79091c93") ?? "未命名人物卡"), path: item.cardPath || "", items: [], activity: 0 });
				const group = groups.get(key);
				group.items.push(item);
				group.activity = Math.max(group.activity, activity(item));
			}
			const grouped = Array.from(groups.values());
			if (tavernHistoryOrder(order) === "recent") for (const group of grouped) group.items = sortTavernHistoryByActivity(group.items, summaries);
			return grouped.sort((a, b) => b.activity - a.activity);
		}

		// 在人物卡分组下展示时，剥离 SillyTavern 导入产生的重复角色名前缀（如 "Storyteller - Storyteller - 2026-..."）。
		function compactTavernHistoryTitle(rawTitle, cardName) {
			const title = String(rawTitle || "").trim();
			const card = String(cardName || "").trim();
			if (!title || !card) return title;
			let rest = title;
			for (let step = 0; step < 3; step++) {
				if (rest.slice(0, card.length).toLowerCase() !== card.toLowerCase()) break;
				const tail = rest.slice(card.length);
				const match = /^\s*(?:[-_—·:|/]+|\s+)\s*(.+)$/.exec(tail);
				if (!match || !match[1].trim()) break;
				rest = match[1].trim();
			}
			return rest || title;
		}

		function formatTavernHistoryPreview(preview) {
			const turnCount = Math.max(0, Number(preview?.turnCount) || 0);
			const messageCount = Math.max(0, Number(preview?.messageCount) || 0);
			const floorNo = Number.isSafeInteger(preview?.floorNo) ? preview.floorNo : 0;
			const userText = String(preview?.userText || "").trim();
			const replyText = String(preview?.replyText || "").trim();
			const openingText = String(preview?.openingText || "").trim();
			const isOpeningOnly = Boolean(preview) && turnCount === 0 && !userText && !replyText;
			const primaryText = preview?.lastRole === "user"
				? (userText || replyText || openingText)
				: (replyText || userText || openingText);
			const lines = primaryText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
			const detailText = lines.slice(0, 5).join(" ");
			const floorBadge = isOpeningOnly && openingText ? (globalThis.__dshTavernT?.("common.f336e1e2") ?? "仅开场") : floorNo > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardList.9f876281", { p0: floorNo }) : (floorNo + " 楼")) : preview && messageCount === 0 ? (globalThis.__dshTavernT?.("cardList.f975906b") ?? "空对话") : "";
			return {
				hasPreview: detailText !== "",
				turnCount,
				messageCount,
				isOpeningOnly,
				floorBadge,
				compactText: lines.slice(0, 2).join(" "),
				detailText,
				searchText: [userText, replyText, openingText].filter(Boolean).join("\n").toLowerCase()
			};
		}

