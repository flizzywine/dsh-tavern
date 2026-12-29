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
				const next = inserting.queue.pending.slice();
				next.splice(inserting.index, 0, text);
				if (await props.onSave(next, inserting.queue)) setInserting(null);
			}

			async function saveEdit(event) {
				if (event) event.preventDefault();
				if (!editing || disabled) return;
				const text = editing.text.trim();
				if (!text) return;
				const next = editing.queue.pending.map(function (item, idx) { return idx === editing.index ? text : item; });
				if (await props.onSave(next, editing.queue)) setEditing(null);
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
											onChange: function (event) { setInserting({ ...inserting, text: event.currentTarget.value }); },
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
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "在此前插入", disabled: disabled || pending.length >= WORKBENCH_QUEUE_LIMIT, onClick: function () { setEditing(null); setInserting({ index: index, text: "", queue: queue }); } }, "+"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "编辑", disabled: disabled, onClick: function () { setInserting(null); setEditing({ index: index, text: item, queue: queue }); } }, "编辑"),
											h("button", { type: "button", className: "dsh-tavern-wb-queue-icon", title: "删除", disabled: disabled, onClick: function () { void removeEntry(index); } }, "×")) : null),
									isEditing ? h("form", { className: "dsh-tavern-wb-queue-edit", onSubmit: saveEdit },
										h("textarea", {
											value: editing.text, rows: 2, maxLength: WORKBENCH_GUIDE_LIMIT, disabled: disabled,
											onChange: function (event) { setEditing({ ...editing, text: event.currentTarget.value }); },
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
						value: draft, rows: 1, maxLength: WORKBENCH_GUIDE_LIMIT,
						disabled: disabled || pending.length >= WORKBENCH_QUEUE_LIMIT,
						placeholder: pending.length >= WORKBENCH_QUEUE_LIMIT ? "待用队列已满（最多 24 条）" : "追加下一轮 Guide（Ctrl/⌘+Enter）…",
						onChange: function (event) { setDraft(event.currentTarget.value); },
						onKeyDown: function (event) {
							if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void addEntry(); }
						}
					}),
					h("button", { type: "submit", className: "dsh-tavern-wb-queue-primary", disabled: disabled || !draft.trim() || pending.length >= WORKBENCH_QUEUE_LIMIT }, "追加")));
		}

		function useWorkbenchLinkedPlay(sessionId, running, enabled) {
			const [state, setState] = React.useState({ linked: null, guideQueue: null, loaded: false });
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [guideOpen, setGuideOpen] = React.useState(false);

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
					notifyTavernDataChanged(["sessions"], "workbench-linked-play");
				} catch (err) {
					setError(String(err && err.message || err));
				} finally {
					setBusy(false);
				}
			}

			async function saveGuideQueue(items, basis = state.guideQueue) {
				if (busy) return false;
				setBusy(true);
				setError("");
				try {
					const result = await rpc("setLinkedPlayChatGuideQueue", {
						sessionId: sessionId,
						items: items,
						expectedUsed: basis?.usedCount,
						expectedQueue: basis ? { pending: basis.pending, currentTurn: basis.currentTurn } : undefined,
						expectedSessionId: state.linked?.sessionId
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
			function openPlayPicker() {
				window.dispatchEvent(new CustomEvent("dsh-tavern-pick-play-chat", {
					detail: {
						linked: ctrl.linked,
						busy: ctrl.busy,
						onSelect: ctrl.selectPlayChat,
						onDetach: ctrl.detachPlayChat,
						onOpenPlayChat: props.onOpenPlayChat
					}
				}));
			}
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
					title: "关联一场游玩对话：同步最新剧情、讨论走向、排 Guide 队列、事后修订正文、修改世界书与人物卡",
					onClick: openPlayPicker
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
					onClick: openPlayPicker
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
