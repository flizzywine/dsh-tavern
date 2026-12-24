		// 卡片工作台：输入框上方「关联对话」与「Guide 队列」控件（复用对话管理与侧边导演 Guide 队列交互）
		const WORKBENCH_GUIDE_LIMIT = 1600;
		const WORKBENCH_QUEUE_LIMIT = 24;

		function WorkbenchGuideQueuePanel(props) {
			const h = React.createElement;
			const queue = props.queue || { pending: [], used: [] };
			const pending = Array.isArray(queue.pending) ? queue.pending : [];
			const used = Array.isArray(queue.used) ? queue.used : [];
			const disabled = Boolean(props.disabled);
			const [draft, setDraft] = React.useState("");
			const [editing, setEditing] = React.useState(null);
			const [inserting, setInserting] = React.useState(null);

			React.useEffect(function () {
				setEditing(function (current) { return current && current.index < pending.length ? current : null; });
				setInserting(function (current) { return current && current.index <= pending.length ? current : null; });
			}, [pending.length]);

			async function addEntry(event) {
				if (event) event.preventDefault();
				const text = draft.trim();
				if (!text || disabled || pending.length >= WORKBENCH_QUEUE_LIMIT) return;
				if (await props.onSave(pending.concat([text]))) setDraft("");
			}

			async function saveInsert(event) {
				if (event) event.preventDefault();
				if (!inserting || disabled || pending.length >= WORKBENCH_QUEUE_LIMIT) return;
				const text = inserting.text.trim();
				if (!text) return;
				const next = pending.slice();
				next.splice(inserting.index, 0, text);
				if (await props.onSave(next)) setInserting(null);
			}

			async function saveEdit(event) {
				if (event) event.preventDefault();
				if (!editing || disabled) return;
				const text = editing.text.trim();
				if (!text) return;
				const next = pending.map(function (item, idx) { return idx === editing.index ? text : item; });
				if (await props.onSave(next)) setEditing(null);
			}

			async function moveEntry(index, delta) {
				const target = index + delta;
				if (disabled || target < 0 || target >= pending.length) return;
				const next = pending.slice();
				const tmp = next[index];
				next[index] = next[target];
				next[target] = tmp;
				if (await props.onSave(next)) { setEditing(null); setInserting(null); }
			}

			async function removeEntry(index) {
				if (disabled) return;
				const next = pending.filter(function (_item, idx) { return idx !== index; });
				if (await props.onSave(next)) { setEditing(null); setInserting(null); }
			}

			async function clearPending() {
				if (disabled || !pending.length) return;
				if (await props.onSave([])) { setEditing(null); setInserting(null); }
			}

			return h("div", { className: "dsh-tavern-wb-guide dsh-tavern-wb-queue", role: "region", "aria-label": "Guide 队列" },
				h("div", { className: "dsh-tavern-wb-queue-head" },
					h("div", { className: "dsh-tavern-wb-queue-title" },
						h("strong", null, "Guide 队列"),
						h("span", { className: "dsh-tavern-wb-queue-summary" }, "待用 " + pending.length + " · 已用 " + used.length)),
					h("div", { className: "dsh-tavern-wb-queue-head-actions" },
						pending.length > 0 ? h("button", {
							type: "button", className: "dsh-tavern-wb-guide-btn", disabled: disabled, onClick: clearPending
						}, "清空待用") : null,
						h("button", {
							type: "button", className: "dsh-tavern-wb-guide-btn", onClick: props.onClose
						}, "收起"))),
				props.error ? h("p", { className: "dsh-tavern-wb-guide-error", role: "alert" }, props.error) : null,
				used.length > 0 ? h("details", { className: "dsh-tavern-wb-queue-used" },
					h("summary", null, "已用 " + used.length + " 条"),
					h("ol", { className: "dsh-tavern-wb-queue-used-list" },
						used.map(function (entry, idx) {
							return h("li", { key: String(entry.turn) + "-" + String(idx), className: "dsh-tavern-wb-queue-used-item" },
								h("span", { className: "dsh-tavern-wb-queue-turn" }, "第 " + entry.turn + " 轮"),
								h("p", { className: "dsh-tavern-wb-queue-text" }, entry.text));
						}))) : null,
				pending.length === 0
					? h("p", { className: "dsh-tavern-wb-queue-empty" }, "队列为空，关联对局下一轮不会注入 Guide。")
					: h("ol", { className: "dsh-tavern-wb-queue-list" },
						pending.map(function (item, index) {
							const isEditing = editing && editing.index === index;
							const isInserting = inserting && inserting.index === index;
							return h(React.Fragment, { key: String(index) + "-" + item.slice(0, 24) },
								isInserting ? h("li", { className: "dsh-tavern-wb-queue-item", "data-inserting": "true" },
									h("div", { className: "dsh-tavern-wb-queue-item-head" },
										h("span", { className: "dsh-tavern-wb-queue-badge", "data-next": index === 0 ? "true" : undefined },
											index === 0 ? "插入到队头（下一轮）" : ("插入到第 " + (index + 1) + " 条之前"))),
									h("form", { className: "dsh-tavern-wb-queue-edit", onSubmit: saveInsert },
										h("textarea", {
											value: inserting.text, rows: 2, maxLength: WORKBENCH_GUIDE_LIMIT, disabled: disabled,
											placeholder: "输入要插入的 Guide…",
											onChange: function (event) { setInserting({ index: inserting.index, text: event.currentTarget.value }); },
											onKeyDown: function (event) {
												if (event.key === "Escape") { event.preventDefault(); setInserting(null); }
												else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void saveInsert(); }
											}
										}),
										h("div", { className: "dsh-tavern-wb-queue-edit-actions" },
											h("button", { type: "submit", className: "dsh-tavern-wb-queue-primary", disabled: disabled || !inserting.text.trim() }, "插入"),
											h("button", { type: "button", className: "dsh-tavern-wb-guide-btn", disabled: disabled, onClick: function () { setInserting(null); } }, "取消")))) : null,
								h("li", { className: "dsh-tavern-wb-queue-item", "data-next": index === 0 ? "true" : undefined },
									h("div", { className: "dsh-tavern-wb-queue-item-head" },
										h("span", { className: "dsh-tavern-wb-queue-badge", "data-next": index === 0 ? "true" : undefined },
											index === 0 ? "下一轮" : ("#" + (index + 1))),
										!isEditing ? h("div", { className: "dsh-tavern-wb-queue-actions" },
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "上移", disabled: disabled || index === 0, onClick: function () { void moveEntry(index, -1); } }, "↑"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "下移", disabled: disabled || index === pending.length - 1, onClick: function () { void moveEntry(index, 1); } }, "↓"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "在此前插入", disabled: disabled || pending.length >= WORKBENCH_QUEUE_LIMIT, onClick: function () { setEditing(null); setInserting({ index: index, text: "" }); } }, "+"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "编辑", disabled: disabled, onClick: function () { setInserting(null); setEditing({ index: index, text: item }); } }, "编辑"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "删除", disabled: disabled, onClick: function () { void removeEntry(index); } }, "×")) : null),
									isEditing ? h("form", { className: "dsh-tavern-wb-queue-edit", onSubmit: saveEdit },
										h("textarea", {
											value: editing.text, rows: 2, maxLength: WORKBENCH_GUIDE_LIMIT, disabled: disabled,
											onChange: function (event) { setEditing({ index: editing.index, text: event.currentTarget.value }); },
											onKeyDown: function (event) {
												if (event.key === "Escape") { event.preventDefault(); setEditing(null); }
												else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void saveEdit(); }
											}
										}),
										h("div", { className: "dsh-tavern-wb-queue-edit-actions" },
											h("button", { type: "submit", className: "dsh-tavern-wb-queue-primary", disabled: disabled || !editing.text.trim() }, "保存"),
											h("button", { type: "button", className: "dsh-tavern-wb-guide-btn", disabled: disabled, onClick: function () { setEditing(null); } }, "取消")))
										: h("p", { className: "dsh-tavern-wb-queue-text" }, item)));
						})),
				h("form", { className: "dsh-tavern-wb-queue-add", onSubmit: addEntry },
					h("textarea", {
						value: draft, rows: 2, maxLength: WORKBENCH_GUIDE_LIMIT,
						disabled: disabled || pending.length >= WORKBENCH_QUEUE_LIMIT,
						placeholder: pending.length >= WORKBENCH_QUEUE_LIMIT ? "待用队列已满（最多 24 条）" : "追加一条待用 Guide（Ctrl/⌘+Enter 保存）…",
						onChange: function (event) { setDraft(event.currentTarget.value); },
						onKeyDown: function (event) {
							if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void addEntry(); }
						}
					}),
					h("div", { className: "dsh-tavern-wb-queue-add-bar" },
						h("span", { className: "dsh-tavern-wb-queue-hint" }, "与侧边导演共享同一份队列，按顺序每轮注入一条"),
						h("button", { type: "submit", className: "dsh-tavern-wb-queue-primary", disabled: disabled || !draft.trim() || pending.length >= WORKBENCH_QUEUE_LIMIT }, "追加"))));
		}

		function formatWorkbenchTime(ts) {
			const value = Number(ts) || 0;
			if (!value) return "";
			try {
				const date = new Date(value);
				const pad = n => String(n).padStart(2, "0");
				const now = new Date();
				if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
					return pad(date.getHours()) + ":" + pad(date.getMinutes());
				}
				return (date.getMonth() + 1) + "/" + date.getDate() + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
			} catch (_) {
				return "";
			}
		}

		function WorkbenchPlayChatPickerModal(props) {
			const h = React.createElement;
			const [loading, setLoading] = React.useState(true);
			const [error, setError] = React.useState("");
			const [items, setItems] = React.useState([]);
			const [query, setQuery] = React.useState("");
			const [cardFilter, setCardFilter] = React.useState("");
			const [statusFilter, setStatusFilter] = React.useState("active");
			const [foldedGroups, setFoldedGroups] = React.useState(function () { return new Set(); });
			const summaries = props.sessions && props.sessions.list ? (props.sessions.list.getSnapshot().byId || {}) : {};

			React.useEffect(function () {
				let alive = true;
				setLoading(true);
				setError("");
				rpc("listSessions").then(function (result) {
					if (!alive) return;
					const rows = Array.isArray(result && result.sessions) ? result.sessions : [];
					const playRows = rows.filter(function (row) {
						const mode = String((row && row.mode) || "story");
						return mode === "story" || mode === "script";
					});
					playRows.sort(function (a, b) {
						return (Number(b.updatedAt || b.createdAt) || 0) - (Number(a.updatedAt || a.createdAt) || 0);
					});
					setItems(playRows);
					setLoading(false);
				}).catch(function (err) {
					if (!alive) return;
					setError(String(err && err.message || err));
					setLoading(false);
				});
				return function () { alive = false; };
			}, []);

			function rowTitle(item) {
				const summary = summaries[item.sessionId];
				return String((summary && summary.title) || item.title || item.cardName || "未命名对话").trim();
			}

			function rowPreview(item) {
				const summary = summaries[item.sessionId];
				const turns = Math.max(0, Number(item.turnCount || item.turns || item.assistantCount || 0));
				const text = String(item.lastMessagePreview || item.preview || (summary && summary.preview) || "").trim();
				return {
					floorBadge: turns > 0 ? ("第 " + turns + " 轮") : "",
					detailText: text
				};
			}

			const cardOptions = React.useMemo(function () {
				const map = new Map();
				for (const item of items) {
					const key = String(item.cardPath || item.cardName || "");
					if (!key) continue;
					const label = String(item.cardName || item.cardPath || "未命名人物卡");
					const existing = map.get(key);
					if (existing) existing.count += 1;
					else map.set(key, { value: key, label: label, count: 1 });
				}
				return Array.from(map.values()).sort(function (a, b) { return b.count - a.count || a.label.localeCompare(b.label, "zh-CN"); });
			}, [items]);

			const filtered = React.useMemo(function () {
				const needle = query.trim().toLowerCase();
				return items.filter(function (item) {
					const archived = item.archived === true;
					if (statusFilter === "active" && archived) return false;
					if (statusFilter === "archived" && !archived) return false;
					if (statusFilter === "favorite" && item.favorite !== true) return false;
					if (cardFilter && String(item.cardPath || item.cardName || "") !== cardFilter) return false;
					if (!needle) return true;
					const hay = [rowTitle(item), item.cardName, item.cardPath, item.lastMessagePreview, item.preview].filter(Boolean).join("\n").toLowerCase();
					return hay.includes(needle);
				});
			}, [items, query, cardFilter, statusFilter]);

			const groups = React.useMemo(function () {
				const byKey = new Map();
				for (const item of filtered) {
					const key = String(item.cardPath || item.cardName || "other");
					const name = String(item.cardName || item.cardPath || "其他游玩对话");
					if (!byKey.has(key)) byKey.set(key, { key: key, name: name, items: [] });
					byKey.get(key).items.push(item);
				}
				return Array.from(byKey.values());
			}, [filtered]);

			const linked = props.linked;
			const statusOptions = [
				{ value: "active", label: "全部活跃" },
				{ value: "favorite", label: "仅收藏" },
				{ value: "archived", label: "已归档" },
				{ value: "all", label: "全部状态" }
			];

			return h(packUi.Modal, {
				className: "dsh-tavern-history-manager dsh-tavern-wb-picker",
				title: "选择要关联的游玩对话",
				frame: { "aria-label": "选择要关联的游玩对话" },
				initialFocus: "dialog",
				onClose: props.onClose
			},
				linked ? h("div", { className: "dsh-tavern-wb-picker-current" },
					h("div", { className: "dsh-tavern-wb-picker-current-info" },
						h("strong", null, "当前已关联：" + (linked.title || linked.cardName || "游玩对话")),
						h("span", { className: "dsh-tavern-wb-picker-current-meta" },
							linked.missing ? "原对话已不存在" : ((linked.cardName ? (linked.cardName + " · ") : "") + (linked.turn > 0 ? ("第 " + linked.turn + " 轮") : "新开局")))),
					h("div", { className: "dsh-tavern-wb-picker-current-actions" },
						!linked.missing && linked.sessionId && typeof props.onOpenPlayChat === "function" ? h(packUi.Button, {
							disabled: props.busy,
							onClick: function () { props.onClose(); props.onOpenPlayChat(linked.sessionId); }
						}, "打开该对局") : null,
						h(packUi.Button, {
							danger: true,
							disabled: props.busy,
							onClick: function () { void props.onDetach(); }
						}, "断开关联"))) : null,
				h("div", { className: "dsh-tavern-history-manager-toolbar" },
					h(packUi.PackSearchBox, {
						className: "dsh-tavern-history-manager-search",
						value: query,
						placeholder: "搜索全局游玩对话、人物卡或内容…",
						label: "搜索游玩对话",
						onChange: setQuery
					}),
					h("div", { className: "dsh-tavern-history-manager-filters" },
						cardOptions.length > 0 ? h("select", {
							className: "dsh-tavern-history-card-trigger",
							"aria-label": "按人物卡筛选",
							value: cardFilter,
							onChange: function (event) { setCardFilter(event.currentTarget.value); }
						},
							h("option", { value: "" }, "全部人物卡（" + items.length + "）"),
							cardOptions.map(function (opt) {
								return h("option", { key: opt.value, value: opt.value }, opt.label + " (" + opt.count + ")");
							})) : null,
						h("select", {
							className: "dsh-tavern-history-card-trigger",
							"aria-label": "按状态筛选",
							value: statusFilter,
							onChange: function (event) { setStatusFilter(event.currentTarget.value); }
						}, statusOptions.map(function (opt) {
							return h("option", { key: opt.value, value: opt.value }, opt.label);
						})))),
				error ? h("div", { className: "dsh-tavern-wb-guide-error", role: "alert", style: { margin: "8px 16px 0" } }, error) : null,
				h("div", { className: "dsh-tavern-history-manager-list" },
					loading ? h("div", { className: "dsh-tavern-history-manager-empty" }, "正在加载游玩对话…")
						: groups.length === 0 ? h("div", { className: "dsh-tavern-history-manager-empty" }, query.trim() ? "没有匹配的游玩对话" : "暂无可关联的游玩对话")
							: groups.map(function (group) {
								const folded = foldedGroups.has(group.key);
								return h("section", { key: group.key, className: "dsh-tavern-history-manager-group", "aria-label": group.name },
									h("h3", { className: "dsh-tavern-history-manager-group-heading" },
										h(packUi.Button, {
											className: "dsh-tavern-history-manager-group-head",
											"aria-expanded": !folded,
											onClick: function () {
												setFoldedGroups(function (prev) {
													const next = new Set(prev);
													if (prev.has(group.key)) next.delete(group.key);
													else next.add(group.key);
													return next;
												});
											}
										}, h(Icon, { name: "chevron", size: 14 }),
											h("span", { className: "dsh-tavern-history-manager-group-name" }, group.name),
											h("span", { className: "dsh-tavern-history-group-count" }, group.items.length))),
									folded ? null : group.items.map(function (item) {
										const title = rowTitle(item);
										const preview = rowPreview(item);
										const isCurrent = Boolean(linked && (linked.chatId === item.chatId || linked.sessionId === item.sessionId));
										const time = formatWorkbenchTime(item.updatedAt || item.createdAt);
										return h("div", {
											key: item.sessionId,
											role: "button",
											tabIndex: 0,
											className: "dsh-tavern-history-manager-row" + (isCurrent ? " selected current" : ""),
											onClick: function () { if (!props.busy) void props.onSelect(item, title); },
											onKeyDown: function (event) {
												if ((event.key === "Enter" || event.key === " ") && !props.busy) {
													event.preventDefault();
													void props.onSelect(item, title);
												}
											}
										},
											h("div", { className: "dsh-tavern-history-manager-body" },
												h("div", { className: "dsh-tavern-history-manager-headline" },
													h("span", { className: "dsh-tavern-history-manager-title" }, title),
													item.favorite === true ? h("span", { className: "dsh-tavern-history-manager-favorite", title: "已收藏" }, h(Icon, { name: "star", size: 12 })) : null,
													isCurrent ? h("span", { className: "dsh-tavern-wb-linked-badge" }, "当前已关联") : null,
													preview.floorBadge ? h("span", { className: "dsh-tavern-history-manager-turn" }, preview.floorBadge) : null,
													time && !title.includes(time) ? h("span", { className: "dsh-tavern-history-manager-time" }, time) : null),
												preview.detailText ? h("div", { className: "dsh-tavern-history-manager-preview", title: preview.detailText }, preview.detailText) : null));
									}));
							})));
		}

		function useWorkbenchLinkedPlay(sessionId, running, enabled) {
			const [state, setState] = React.useState({ linked: null, guideQueue: null, loaded: false });
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [guideOpen, setGuideOpen] = React.useState(false);
			const [pickerOpen, setPickerOpen] = React.useState(false);

			const refresh = React.useCallback(function () {
				if (!enabled || !sessionId) return;
				rpc("getLinkedPlayChat", { sessionId: sessionId }, sessionId).then(function (result) {
					setState({
						linked: (result && result.linked) || null,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
				}).catch(function () {});
			}, [enabled, sessionId]);

			React.useEffect(function () {
				setGuideOpen(false);
				setPickerOpen(false);
				setError("");
				if (!enabled || !sessionId) {
					setState({ linked: null, guideQueue: null, loaded: false });
					return;
				}
				refresh();
			}, [enabled, sessionId, refresh]);

			const wasRunning = React.useRef(false);
			React.useEffect(function () {
				if (wasRunning.current && !running && enabled) refresh();
				wasRunning.current = Boolean(running);
			}, [running, enabled, refresh]);

			React.useEffect(function () {
				if (!enabled || !sessionId) return;
				function onChanged(event) {
					if (tavernDataChangeAffects(event, ["sessions"], "")) refresh();
				}
				window.addEventListener("dsh-tavern-data-changed", onChanged);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onChanged); };
			}, [enabled, sessionId, refresh]);

			async function selectPlayChat(item, title) {
				if (!item || !item.sessionId || busy) return;
				setBusy(true);
				setError("");
				try {
					const result = await rpc("attachPlayChatDebug", {
						targetSessionId: sessionId,
						sourceSessionId: item.sessionId,
						replace: true,
						title: title
					}, sessionId);
					setState({
						linked: (result && result.linked) || null,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
					setPickerOpen(false);
					notifyTavernDataChanged(["sessions"], "workbench-linked-play");
				} catch (err) {
					setError(String(err && err.message || err));
				} finally {
					setBusy(false);
				}
			}

			async function detachPlayChat() {
				if (busy) return;
				setBusy(true);
				setError("");
				try {
					await rpc("detachPlayChat", { targetSessionId: sessionId }, sessionId);
					setState({ linked: null, guideQueue: null, loaded: true });
					setGuideOpen(false);
					setPickerOpen(false);
					notifyTavernDataChanged(["sessions"], "workbench-linked-play");
				} catch (err) {
					setError(String(err && err.message || err));
				} finally {
					setBusy(false);
				}
			}

			async function saveGuideQueue(items) {
				if (busy) return false;
				setBusy(true);
				setError("");
				try {
					const result = await rpc("setLinkedPlayChatGuideQueue", {
						sessionId: sessionId,
						items: items,
						expectedUsed: state.guideQueue ? state.guideQueue.usedCount : undefined
					}, sessionId);
					setState({
						linked: (result && result.linked) || state.linked,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
					return true;
				} catch (err) {
					setError(String(err && err.message || err));
					refresh();
					return false;
				} finally {
					setBusy(false);
				}
			}

			return {
				linked: state.linked,
				guideQueue: state.guideQueue,
				busy: busy,
				error: error,
				guideOpen: guideOpen,
				setGuideOpen: setGuideOpen,
				pickerOpen: pickerOpen,
				setPickerOpen: setPickerOpen,
				selectPlayChat: selectPlayChat,
				detachPlayChat: detachPlayChat,
				saveGuideQueue: saveGuideQueue,
				refresh: refresh
			};
		}

		function WorkbenchLinkedPlayControls(props) {
			const h = React.createElement;
			const ctrl = props.ctrl;
			if (!ctrl) return null;
			const linked = ctrl.linked;
			const pendingCount = ctrl.guideQueue && Array.isArray(ctrl.guideQueue.pending) ? ctrl.guideQueue.pending.length : 0;
			const linkIcon = h("svg", { className: "dsh-tavern-choice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
				h("path", { d: "M6.5 9.5l3-3" }),
				h("path", { d: "M8.8 5.2l1.4-1.4a2.5 2.5 0 0 1 3.5 3.5l-1.4 1.4" }),
				h("path", { d: "M7.2 10.8l-1.4 1.4a2.5 2.5 0 0 1-3.5-3.5l1.4-1.4" }));
			const guideIcon = h("svg", { className: "dsh-tavern-choice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
				h("path", { d: "M3 4.25h10M3 8h7.5M3 11.75h5.5" }));

			if (!linked) {
				return h("button", {
					type: "button",
					className: "dsh-tavern-choice-trigger",
					"data-fork-action": "link-play-chat",
					disabled: ctrl.busy,
					title: "关联一场游玩对话：同步最新剧情、讨论走向、排 Guide 队列、修改世界书与人物卡",
					onClick: function () { ctrl.setPickerOpen(true); }
				}, linkIcon, "关联对话");
			}

			const rawTitle = String(linked.title || linked.cardName || "游玩对话");
			const shortTitle = rawTitle.length > 14 ? rawTitle.slice(0, 14) + "…" : rawTitle;
			const linkLabel = linked.missing
				? "关联对话已失效"
				: ("关联：" + shortTitle + (linked.turn > 0 ? (" · 第 " + linked.turn + " 轮") : ""));
			return h(React.Fragment, null,
				h("button", {
					type: "button",
					className: "dsh-tavern-choice-trigger dsh-tavern-wb-link-btn",
					"data-fork-action": "link-play-chat",
					"data-linked": "true",
					disabled: ctrl.busy,
					title: linked.missing ? "原游玩对话已不存在，点击更换或断开" : ("已关联：" + rawTitle + (linked.cardName ? ("（" + linked.cardName + "）") : "") + "，点击更换、打开或断开"),
					onClick: function () { ctrl.setPickerOpen(true); }
				}, linkIcon, linkLabel),
				!linked.missing ? h("button", {
					type: "button",
					className: "dsh-tavern-choice-trigger",
					"data-fork-action": "workbench-guide-queue",
					"aria-expanded": ctrl.guideOpen,
					disabled: ctrl.busy,
					title: "查看或编辑关联对局的待用 Guide 队列（与侧边导演共享）",
					onClick: function () {
						const next = !ctrl.guideOpen;
						ctrl.setGuideOpen(next);
						if (next) ctrl.refresh();
					}
				}, guideIcon, pendingCount > 0 ? ("Guide 队列 (" + pendingCount + ")") : "Guide 队列") : null);
		}
