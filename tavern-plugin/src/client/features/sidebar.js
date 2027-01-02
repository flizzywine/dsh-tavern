		function createTavernShellFeatureModule() {
		// @include modules/auto-open-tabs.js
		// @include modules/native-session-drawer.js
		// Entering a game opens its settings and status tabs (the 「进入游戏时打开酒馆状态」 setting, on by default).
		// Only a switch to another game reopens them: readiness flickers while the session list refreshes
		// (after the first turn, when the sidebar remounts), and reopening then would cover the tab the
		// player brought forward, such as the stage.
		let tavernSettingsTabsShownFor = "";
		let tavernPluginModeTabShownFor = "";
		let sidebarStartupHandled = false;
		// 宿主启动时先为初始会话和右栏各持有一份引用。仅自动恢复等这次打开结束，
		// 避免右栏在 ready 前被卸载。手动切换、打开选卡器或卸载都会取消本次恢复。
		function afterInitialSessionOpen(sessions, initial, restore) {
			const session = sessions.binding?.(initial)?.session;
			const loading = () => session?.getSnapshot?.()?.openState === "loading";
			if (!loading() || typeof session.subscribe !== "function") {
				restore();
				return;
			}
			let done = false;
			let unsubscribe;
			function cancel() {
				if (done) return;
				done = true;
				window.clearTimeout(timer);
				unsubscribe?.();
			}
			function resume() {
				if (done) return;
				cancel();
				if (!sidebarStartupHandled && sessions.current === initial) restore();
			}
			// 断线时不能无限等待初始会话。正常打开后让宿主先完成 ready 的微任务。
			let timer = window.setTimeout(resume, 1200);
			unsubscribe = session.subscribe(function () {
				if (done || loading()) return;
				window.clearTimeout(timer);
				timer = window.setTimeout(resume, 0);
			});
			return cancel;
		}
		// The sidebar's card pickers. The hidden first child is a stopgap for the
		// phone-access plugin dsh-pocket: its phone stylesheet takes every [aria-modal] whose first child's last child
		// holds a <button> for DSH's settings dialog (title hidden, the last block squeezed to a 32px round button), which
		// collapsed the play picker to a 32px strip on phones. Delete it once pocket
		// scopes that rule.
		function tavernDialogPanel(props, ...children) {
			return React.createElement("div", Object.assign({}, props, { role: "dialog", ["aria-modal"]: "true" }),
				React.createElement("i", { className: "dsh-tavern-dialog-guard", hidden: true }), ...children);
		}
		function focusWorkbenchDialog(panel) {
			const active = panel?.ownerDocument.activeElement;
			if (panel && (!panel.contains(active) || !active?.getClientRects().length)) panel.focus({ preventScroll: true });
		}
		function WorkbenchTaskFallback({ panel, children }) {
			React.useLayoutEffect(() => { focusWorkbenchDialog(panel.current); }, [panel]);
			return children;
		}
		function WorkbenchTaskRenderer({ renderer, activeRenderer, startTask, closeDialog, ...props }) {
			const instance = React.useRef({});
			// This component sits inside the error boundary, so fallback revokes its actions even if the registration stays active.
			React.useLayoutEffect(function () {
				const current = instance.current;
				activeRenderer.current = current;
				return () => {
					if (activeRenderer.current === current) activeRenderer.current = null;
				};
			}, [activeRenderer]);
			function canAct() {
				return activeRenderer.current === instance.current && tavernUiExtensions.workbenchTaskRenderer() === renderer;
			}
			return React.createElement(renderer.render, {
				...props,
				startTask: async key => { if (canAct()) await startTask(key); },
				closeDialog: () => { if (canAct()) closeDialog(); },
			});
		}
		function tavernPluginModeTabs(tasks) {
			return (Array.isArray(tasks) ? tasks : [])
				.filter(function (entry) { return entry && typeof entry.task === "string" && entry.task && entry.modeTab && typeof entry.modeTab.label === "string" && entry.modeTab.label; })
				.slice()
				.sort(function (a, b) {
					const ao = Number.isFinite(a.modeTab.order) ? a.modeTab.order : (Number.isFinite(a.order) ? a.order : 100);
					const bo = Number.isFinite(b.modeTab.order) ? b.modeTab.order : (Number.isFinite(b.order) ? b.order : 100);
					return ao - bo || String(a.task).localeCompare(String(b.task));
				});
		}
		function tavernSessionUiMode(item, modeTabs) {
			if (!item) return "play";
			if (groupOfMode(item.mode) === "play") return "play";
			const task = typeof item.task === "string" ? item.task : "";
			if (task && modeTabs) {
				if (typeof modeTabs.has === "function" ? modeTabs.has(task) : Array.isArray(modeTabs) && modeTabs.some(function (entry) { return entry && entry.task === task; })) {
					return "task:" + task;
				}
			}
			return "card";
		}
		// Hosts that open a tab without expanding a collapsed right column still show the panel.
		function expandTavernRightColumn(ctx) {
			try {
				const column = typeof ctx.get === "function" ? ctx.get("sidebarRight") : null;
				if (column && typeof column.isExpanded === "function" && column.isExpanded() === false && typeof column.toggleExpanded === "function") column.toggleExpanded();
			} catch (_) {}
		}
		const tavernAutoOpenStatus = (function () {
			let enabled = true, loaded = null;
			function load() { loaded = rpc("getTavernSettings").then(function (result) { enabled = !(result && result.settings && result.settings.autoOpenStatusPanel === false); }, function () {}); return loaded; }
			if (typeof window.addEventListener === "function") window.addEventListener("dsh-tavern-settings-changed", function () { void load(); });
			return { read: function () { return (loaded || load()).then(function () { return enabled; }); } };
		})();

		// 设置 › 高级 › 对话按最新回复排序（tavern-settings.json 的 recentReplyFirst）。
		// 关闭时按创建时间固定排列（默认）；打开后按最近一次回复排序，切换/打开对话不改变位置。
		const tavernHistoryOrderPreference = (function () {
			let order = "created", loaded = null;
			function load() {
				loaded = rpc("getTavernSettings").then(function (result) {
					order = result && result.settings && result.settings.recentReplyFirst === true ? "recent" : "created";
					return order;
				}, function () { return order; });
				return loaded;
			}
			if (typeof window.addEventListener === "function") window.addEventListener("dsh-tavern-settings-changed", function () { void load(); });
			return { read: function () { return (loaded || load()).then(function () { return order; }); }, refresh: load };
		})();

		// The Tavern sidebar occupies `sidebar.workspaces`, so the host's session tree — and with it the live
		// 「进行中」 StateDot — is not on screen. `useSessionStatus` is a standard prop of that slot: a Map of
		// sessionId -> { running, pendingInteraction, completionUnread }, updated by api-session/status events.
		// DSH 0.3.0-rc.1 split `dsh-client-ui-session-status` into its own plugin (`uiSession.sessionStatus`),
		// which may mount after or reload independently of `dsh-tavern-plugin` (which stays 0.2.2-compatible
		// without injecting `uiSession.sessionStatus`). Isolate the hook inside a child component so flipping
		// `props.useSessionStatus` between undefined and a hook function never changes `TavernSidebar`'s hook order.
		const emptySessionStatus = new Map();
		function SessionStatusSubscriber({ useSessionStatus, onStatus }) {
			const statuses = useSessionStatus(function (value) { return value; });
			React.useEffect(function () {
				onStatus(statuses instanceof Map ? statuses : emptySessionStatus);
			}, [statuses, onStatus]);
			React.useEffect(function () {
				return function () { onStatus(emptySessionStatus); };
			}, [onStatus]);
			return null;
		}

		function watchDrawerWidth(notify) {
			const query = window.matchMedia?.(TAVERN_MOBILE_QUERY);
			query?.addEventListener("change", notify);
			return () => query?.removeEventListener("change", notify);
		}
		function UnreadReplies({ sessions, label, title, busy, open }) {
			const h = React.createElement;
			const narrow = React.useSyncExternalStore(watchDrawerWidth, narrowLayout);
			const [expanded, setExpanded] = React.useState(true);
			if (!narrow && !window.DshTavernNative) return null;
			const total = Array.from(sessions.values()).reduce((sum, item) => sum + Math.max(1, Number(item.unreadCount) || 0), 0);
			return h("section", { className: "dsh-tavern-unread" },
				h("button", { type: "button", className: "dsh-tavern-unread-toggle", "aria-expanded": expanded, onClick: () => setExpanded(!expanded) },
					label, h("span", { className: "dsh-tavern-unread-badge" }, total),
					h("span", { "aria-hidden": true }, expanded ? "⌃" : "⌄")),
				expanded ? h("div", { className: "dsh-tavern-unread-list" }, Array.from(sessions.values(), item => {
					const name = title(item);
					return h("button", { key: item.sessionId, type: "button", disabled: busy, onClick: () => open(item),
						title: item.cardName ? item.cardName + " · " + name : name },
						item.cardName ? h("span", { className: "dsh-tavern-unread-card" }, item.cardName) : null,
						h("span", null, name), h("span", { className: "dsh-tavern-unread-count" }, item.unreadCount || 1), h("span", { "aria-hidden": true }, "→"),
						(item.recentReplies || []).map((reply, index) => h("span", { key: index, className: "dsh-tavern-unread-reply" }, reply)));
				})) : null);
		}

		// 历史列表一次只挂一屏多的行。抽屉展开那一帧的排版量随行数线性增长：4x CPU
		// 节流下 40 条约 15ms、120 条约 60ms、300 条约 150ms，正好压在 .24s 滑入动画上。
		// 窗口随滚动变大，行是按屏追加的，展开永远只排第一屏。
		const SIDE_HISTORY_WINDOW = 24;
		const SIDE_HISTORY_WINDOW_STEP = 12;

		const historyStatusOptions = [
			{ value: "all", label: (globalThis.__dshTavernT?.("sidebar.1a4c26d9") ?? "全部状态") }, { value: "favorite", label: (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏") }, { value: "dialogue", label: (globalThis.__dshTavernT?.("sidebar.60d67883") ?? "有交互") },
			{ value: "opening", label: (globalThis.__dshTavernT?.("common.f336e1e2") ?? "仅开场") }, { value: "archived", label: (globalThis.__dshTavernT?.("sidebar.5cfbea2b") ?? "已归档") }
		];

		// The fork's self-drawn tick (.ap-check-mark, ui-design §三.15): role=checkbox, "mixed" for a partly selected list.
		function HistoryManagerCheck({ checked, label, disabled, onToggle, className, children }) {
			const h = React.createElement;
			return h(packUi.Button, { role: "checkbox", className: "ap-pack-check dsh-tavern-history-manager-check" + (className ? " " + className : ""), "aria-checked": checked, "aria-label": label, disabled, onClick: onToggle },
				h("span", { className: "ap-check-mark", "aria-hidden": "true" }, checked === "mixed" ? h("i", { className: "ap-check-dash" }) : checked ? h(InlineGlyph, { name: "check" }) : null),
				children);
		}

		// The head of one card's group in 游玩历史: its click folds / unfolds the group; right click, Shift+F10 / the menu key or a
		// touch long press opens the card's menu (useContextMenu, ui-design 右键 / 长按菜单). Items are entries that exist elsewhere:
		// the card list's 新开游玩, the group's own fold, and the 存档管理 filtered to this card.
		function HistoryGroupHead({ group, expanded, desktop, busy, onToggle, onNewPlay, onManage, children }) {
			const h = React.createElement;
			const menu = packUi.useContextMenu({
				label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: group.name }) : (group.name + " 操作")),
				content: function (close) {
					return h(React.Fragment, null,
						group.path ? h(packUi.MenuItem, { disabled: busy, onClick: function () { close(); onNewPlay(); } }, (globalThis.__dshTavernT?.("sidebar.89a30b11") ?? "新建游戏")) : null,
						h(packUi.MenuItem, { onClick: function () { close(); onToggle(); } }, expanded ? (globalThis.__dshTavernT?.("sidebar.e9132e60") ?? "折叠") : (globalThis.__dshTavernT?.("common.b0e24833") ?? "展开")),
						h(packUi.MenuItem, { onClick: function () { close(); onManage(); } }, (globalThis.__dshTavernT?.("common.92b0171a") ?? "管理存档…")));
				}
			});
			return h(React.Fragment, null,
				// A context menu and a disclosure share this button. On desktop the chevron
				// and screen reader describe the rows, even while the menu is closed.
				h("button", {
					className: "dsh-tavern-history-group-toggle", title: group.path || group.name, onClick: onToggle,
					...menu.target, ...menu.trigger, "aria-expanded": desktop ? expanded : menu.trigger["aria-expanded"] ?? expanded
				}, children),
				menu.layer);
		}

		function HistoryCardFilter({ options, value, onChange }) {
			const h = React.createElement;
			const popup = useInlinePopup({ focusSelector: "input" });
			const popupId = React.useId();
			const [query, setQuery] = React.useState("");
			const all = { value: "all", label: (globalThis.__dshTavernT?.("sidebar.63f577c7") ?? "全部人物卡") };
			const current = options.find(option => option.value === value) || all;
			const needle = query.trim().toLowerCase();
			const matches = needle ? options.filter(option => option.label.toLowerCase().includes(needle) || option.path.toLowerCase().includes(needle)) : [all, ...options];
			function choose(next) {
				onChange(next);
				popup.close(true);
			}
			function open() {
				setQuery("");
				popup.setOpen(true);
			}
			function searchKeys(event) {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					const buttons = popup.pop.current.querySelectorAll('[role="menuitemradio"]');
					event.preventDefault();
					buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1]?.focus();
				} else if (event.key === "Enter" && needle && matches.length) {
					event.preventDefault();
					choose(matches[0].value);
				}
			}
			return h("div", { className: "dsh-tavern-history-manager-select fork-inline-anchor", ref: popup.root, onKeyDown: event => {
				if (!event.nativeEvent.isComposing) popup.keys(event);
				else if (event.key === "Escape") event.stopPropagation();
			} },
				h("button", { type: "button", className: "dsh-tavern-history-card-trigger",
					ref: popup.trigger, title: current.label, "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.75e982e2", { p0: current.label }) : ("按人物卡筛选：" + current.label)),
					"aria-haspopup": "dialog", "aria-expanded": popup.open, "aria-controls": popup.open ? popupId : undefined,
					onClick: () => popup.open ? popup.close(false) : open(),
					onKeyDown: event => { if (!popup.open && event.key === "ArrowDown") { event.preventDefault(); open(); } } },
					h("span", { className: "fork-inline-text" }, current.label), h(InlineGlyph, { name: "chevDown" })),
				popup.open ? popup.layer({ id: popupId, className: "fork-inline-pop dsh-tavern-history-card-popup", role: "dialog", "aria-label": (globalThis.__dshTavernT?.("sidebar.cf3a8327") ?? "筛选人物卡") },
					h(SearchBox, { bare: true, inputClassName: "dsh-tavern-library-search", label: (globalThis.__dshTavernT?.("sidebar.3bf06981") ?? "搜索人物卡"), value: query, onChange: setQuery, onKeyDown: searchKeys, inputProps: { autoComplete: "off" } }),
					matches.length ? h("div", { className: "dsh-tavern-history-card-options", role: "menu", "aria-label": (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), onKeyDown: inlineMenuKeys },
						matches.map(option => h("button", { key: option.value, type: "button", className: "fork-inline-option", role: "menuitemradio",
							"aria-checked": option.value === current.value, title: option.path || option.label, onClick: () => choose(option.value) },
							h("span", { className: "dsh-tavern-history-card-option-text" }, option.label,
								option.duplicate ? h("small", { className: "fork-inline-text" }, option.path) : null),
							option.value === current.value ? h(InlineGlyph, { name: "check" }) : null)))
						: h("p", { className: "dsh-tavern-history-card-empty", role: "status" }, (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"))) : null);
		}

		// The search field owns the draft while the IME is composing. Only committed
		// text filters the list. Search folds, page depth and scroll are transient.
		function useHistorySearch(enabled, mode, list) {
			const h = React.createElement;
			const [state, setState] = React.useState(null);
			const input = React.useRef(null), button = React.useRef(null), composing = React.useRef(false);
			const previousScroll = React.useRef(null);
			const search = enabled && state?.mode === mode ? state : null;
			const needle = search?.needle || "";
			React.useLayoutEffect(() => {
				if (!search && state) setState(null);
				if (!needle) {
					if (list.current && previousScroll.current?.mode === mode) list.current.scrollTop = previousScroll.current.top;
					previousScroll.current = null;
				} else if (list.current) list.current.scrollTop = 0;
			}, [needle, mode, enabled]);
			function update(text) {
				const next = text.trim().toLowerCase();
				if (composing.current || next === needle) return;
				if (next && !needle) previousScroll.current = { mode, top: list.current?.scrollTop || 0 };
				setState({ mode, query: text.trim(), needle: next, folded: new Set(), limit: SIDE_HISTORY_WINDOW });
			}
			function clear() {
				if (!input.current) return;
				input.current.value = "";
				input.current.focus({ preventScroll: true });
				update("");
			}
			function toggle() {
				composing.current = false;
				setState(search ? null : { mode, needle: "" });
				if (search) button.current?.focus({ preventScroll: true });
			}
			function handleKey(event) {
				if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
				event.stopPropagation();
				event.preventDefault();
				if (input.current?.value) clear();
				else toggle();
			}
			function fold(key) {
				const folded = new Set(search.folded);
				if (folded.has(key)) folded.delete(key);
				else folded.add(key);
				setState({ ...search, folded });
			}
			const find = globalThis.__dshTavernT?.("sidebar.a89c91c2") ?? "搜索对话";
			const label = search ? (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消") : find;
			const controls = enabled ? h(React.Fragment, null,
				search ? h("div", { className: "dsh-tavern-history-search",
					onCompositionStart: () => { composing.current = true; },
					onCompositionEnd: event => { composing.current = false; update(event.target.value); }
				}, h(SearchBox, { bare: true, inputRef: input, autoFocus: true, panel: true,
					label: find, onChange: update, onKeyDown: handleKey })) : null,
				h("button", { type: "button", ref: button, className: "dsh-tavern-history-search-toggle",
					title: label, "aria-label": label, "aria-expanded": !!search, onClick: toggle }, search ? label : dshCardIcon("search", 16))) : null;
			return { search, needle, controls, clear, fold, grow: () => setState(s => s && { ...s, limit: s.limit + SIDE_HISTORY_WINDOW_STEP }) };
		}

		function TavernSidebar(props) {
			const desktop = typeof useTavernDesktopUi === "function" && useTavernDesktopUi();
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
            const askUpdateConfirm = useTavernConfirm();
            const askUpdateConfirmRef = React.useRef(askUpdateConfirm);
            askUpdateConfirmRef.current = askUpdateConfirm;
			const collapsed = props.collapsed;
			const pendingNewRef = React.useRef(null);
			const pendingExpandRef = React.useRef(false);
			function cancelPendingNew() {
				pendingExpandRef.current = false;
				if (pendingNewRef.current !== null) {
					window.clearTimeout(pendingNewRef.current);
					pendingNewRef.current = null;
				}
			}
			React.useEffect(function () {
				if (!collapsed) {
					pendingExpandRef.current = false;
				} else if (!pendingExpandRef.current) {
					cancelPendingNew();
				}
			}, [collapsed]);
			React.useEffect(function () {
				return cancelPendingNew;
			}, []);
			const nativeDismiss = React.useRef(null);
			// 0.2 hosts dropped the snapshot's top-level current; the main view's retain names it now.
			const current = props.useSessions(function (state) { return mainSessionId(state) || ""; });
			const summaries = props.useSessions(function (state) { return state.byId; });
			const [liveStatus, setLiveStatus] = React.useState(emptySessionStatus);
			const sessionStatusHook = props && typeof props.useSessionStatus === "function" ? props.useSessionStatus : null;
			const statusBridge = sessionStatusHook ? React.createElement(SessionStatusSubscriber, { useSessionStatus: sessionStatusHook, onStatus: setLiveStatus }) : null;
			const workspaceId = props.useWorkspaces(function (state) { return props.conversationHost.workspaceId(state, current); });
			const archivedSessionIds = props.useWorkspaces(function (state) { return state.archivedSessionIds; });
			const archivedSessions = React.useMemo(() => new Set(archivedSessionIds), [archivedSessionIds]);
			const [cards, setCards] = React.useState([]);
			const [initialResources, setInitialResources] = React.useState([]);
			const [selectedInitialResources, setSelectedInitialResources] = React.useState({});
			const [history, setHistory] = React.useState([]);
			// "created"（默认，按创建时间固定排列）或 "recent"（最近回复优先）。
			const [historyOrder, setHistoryOrder] = React.useState("created");
			function reloadHistoryOrder(stillWanted) {
				return tavernHistoryOrderPreference.refresh().then(function (order) {
					if (typeof stillWanted === "function" ? stillWanted() : true) setHistoryOrder(tavernHistoryOrder(order));
					return order;
				});
			}
			const removingChats = React.useSyncExternalStore(tavernChatRemovals.subscribe, tavernChatRemovals.getSnapshot);
			const listedHistory = React.useMemo(() => removingChats.size ? history.filter(item => !removingChats.has(item.chatId)) : history, [history, removingChats]);
			const unarchivedHistory = React.useMemo(() => listedHistory.filter(item => !archivedSessions.has(item.sessionId)), [listedHistory, archivedSessions]);
			const [historyGroupState, setHistoryGroupState] = React.useState(function () {
				try { const value = JSON.parse(window.localStorage.getItem("dsh-tavern-history-groups") || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch (_) { return {}; }
			});
			const activeHistoryItem = history.find(item => item.sessionId === current && isPlayMode(item.mode));
			const activeHistoryGroup = activeHistoryItem ? tavernHistoryCardKey(activeHistoryItem) : "";
			React.useEffect(function () {
				if (activeHistoryGroup) setHistoryGroupState(previous => ({ ...previous, [activeHistoryGroup]: true }));
			}, [current, activeHistoryGroup]);
			React.useEffect(function () {
				try { window.localStorage.setItem("dsh-tavern-history-groups", JSON.stringify(historyGroupState)); } catch (_) {}
			}, [historyGroupState]);
			const [picking, setPicking] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			// 选卡到开局准备页之间要读人物卡、预热脚本、问舞台设置，这几秒面板一直停在卡片列表上，
			// 看不出点中了什么。openingCardName 记住正在打开的那张卡，列表区换成带转轮的进度提示。
			const [openingCardName, setOpeningCardName] = React.useState("");
			// 第一次打开选卡面板时 listCards 还没回来，原先直接画「还没有人物卡」的空态。
			const [cardsLoading, setCardsLoading] = React.useState(false);
			const [cardImportStatus, setCardImportStatus] = React.useState("");
			const cardImporting = React.useRef(false);
			const cardBatch = useCardBatchDeletion(cards, busy, setBusy, refresh, props.archiveSession);
			const organization = useLibraryOrganization(cards, busy, refresh, error => setError(error), cardBatch, "play");
			const workbenchOrganization = useLibraryOrganization(cards, busy, refresh, error => setError(error), {}, "workbench");
			const playExport = useDshCardExport({ sessionId: "" });
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("sidebar.a01a89f8") ?? "左侧栏操作"));
			const [uiMode, setUiMode] = React.useState("play");
			const [trustedCardMode, setTrustedCardMode] = React.useState(true);
			const [cardEntry, setCardEntry] = React.useState("");
			const workbenchHome = React.useRef(null);
			const workbenchLaunching = React.useRef(false);
			const activeWorkbenchRenderer = React.useRef(null);
			const playPanel = React.useRef(null);
			const workbenchPanel = React.useRef(null);
			const pickerOpener = React.useRef(null);
			const [workbenchVisit, setWorkbenchVisit] = React.useState(0);
			const workbenchSession = React.useRef({ open: false, id: 0 });
			const [moreWorkbenchTasksOpen, setMoreWorkbenchTasksOpen] = React.useState(false);
			const [pluginWorkbenchTasks, setPluginWorkbenchTasks] = React.useState([]);
			const [workbenchTasksLoaded, setWorkbenchTasksLoaded] = React.useState(false);
			const workbenchTaskRequest = React.useRef(0);
			const uiExtensionsVersion = typeof useTavernUiExtensions === "function" ? useTavernUiExtensions() : 0;
			const pluginModeTabs = React.useMemo(function () {
				return tavernPluginModeTabs(pluginWorkbenchTasks);
			}, [pluginWorkbenchTasks]);
			const pluginModeByTask = React.useMemo(function () {
				const map = new Map();
				for (const entry of pluginModeTabs) map.set(entry.task, entry);
				return map;
			}, [pluginModeTabs]);
			const activePluginMode = uiMode.startsWith("task:")
				? (pluginModeTabs.find(function (entry) { return "task:" + entry.task === uiMode; }) || null)
				: null;
			React.useEffect(function () {
				if (uiMode.startsWith("task:") && workbenchTasksLoaded && !activePluginMode) setUiMode("card");
			}, [uiMode, workbenchTasksLoaded, activePluginMode]);
			const [openingPicker, setOpeningPicker] = React.useState(null);
			// 选卡/开局准备页展开时收起卡片自带的悬浮应用（外置小手机挂在宿主 body 上，
			// 会盖住开场白预览和 letter 列表）；进入对局后由「人物卡应用」面板停靠显示。
			const [expandedPreviews, setExpandedPreviews] = React.useState({});
			const [historyManagerOpen, setHistoryManagerOpen] = React.useState(false);
			const [playPickRequest, setPlayPickRequest] = React.useState(null);
			const [managerQuery, setManagerQuery] = React.useState("");
			const [managerCardFilter, setManagerCardFilter] = React.useState("all");
			const [managerStatusFilter, setManagerStatusFilter] = React.useState("all");
			const [managerFoldedGroups, setManagerFoldedGroups] = React.useState(() => new Set());
			const [managerArchiveExpanded, setManagerArchiveExpanded] = React.useState(false);
			const [managerRenaming, setManagerRenaming] = React.useState(null);
			const managerMenu = useInlinePopup({ alignEnd: true });
			const [managerMenuSession, setManagerMenuSession] = React.useState(null);
			React.useEffect(function () {
				if (!historyManagerOpen) managerMenu.setOpen(false);
			}, [historyManagerOpen]);
			const [debugTargetPicker, setDebugTargetPicker] = React.useState(null);
			const [debugAttachBusy, setDebugAttachBusy] = React.useState(false);
			const attemptedPreviewIds = React.useRef(new Set());
			// 批量管理 › 更新 (card-update-dialog.js): a card replaced or put back is read again, and an opening prepared from it dropped.
			const cardUpdate = useTavernCardUpdate({ call, onChanged: async path => {
				await refresh(); notifyDataChanged(['cards']);
				if (openingPicker?.card?.path === path) { setOpeningPicker(null); playPrewarmRef.current.cancel(); }
			} });
			// The card picker's tiles carry the card menu of 人物卡库 (card-actions.js).
			const playActions = useTavernCardActions({ busy, setBusy, refresh, onError: setError, onNotice: setCardImportStatus, archiveSession: props.archiveSession, update: cardUpdate,
				exportCard: function (item) { if (playExport.open) playExport.open(item, { hasImage: item.hasImage }); },
				select: function (path) { cardBatch.begin([path]); } });
			const playCardMenu = function (item) { return function (close) { return h(TavernCardMenu, { card: item, actions: playActions, organization, close }); }; };
			const pickerOpen = !collapsed && (picking || historyManagerOpen || cardUpdate.open);
			function portalOverlay(node) {
				return node && typeof ReactDOM !== "undefined" && ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && document.body ? ReactDOM.createPortal(node, document.body) : node;
			}
			React.useEffect(function () {
				if (!pickerOpen) return;
				document.body.classList.add("dsh-tavern-picker-open");
				return function () { document.body.classList.remove("dsh-tavern-picker-open"); };
			}, [pickerOpen]);
			// 手机端侧栏整屏 fixed（见 tavern.css），宿主的侧栏底部还留着「设置」那一行
			// （宿主 footArea 排在 regionArea 之后），整屏侧栏的版本行和更新状态会压到它上面。
			// 宿主底栏高度随宿主版本和账号状态变化，量出来写进变量，让侧栏底部自己让位。
			// 基准全在宿主自己的坐标系里：手机上布局视口常比外壳可视区高一截（系统手势条、
			// 浏览器工具栏），fixed 侧栏又被外壳的 transform 收进更矮的包含块，拿
			// window.innerHeight 减底栏上沿就会多让出那段差值，底部留出一整块空白。
			// 量的也不是「regionArea 下沿」：宿主底栏里「设置」上面还排着一条 footerActions
			// （整屏侧栏铺开后被画在侧栏之下，看不见；空着时也占 34px），按 regionArea 下沿算
			// 会连它一起让出来，版本行和「设置」之间就空出一块。只让到「设置」那一行的上沿。
			React.useEffect(function () {
				return function () {
					if (typeof document !== "undefined" && document.documentElement) {
						document.documentElement.style.removeProperty("--dsh-tavern-host-foot-inset");
						document.documentElement.style.removeProperty("--dsh-tavern-host-foot-bottom");
						document.documentElement.style.removeProperty("--dsh-tavern-host-settings-inset");
						document.documentElement.style.removeProperty("--dsh-tavern-host-settings-h");
					}
				};
			}, []);
			React.useEffect(function () {
				if (collapsed || typeof document === "undefined" || typeof window === "undefined") return function () {};
				const root = document.documentElement;
				const FOOT_VARS = [
					"--dsh-tavern-host-foot-inset",
					"--dsh-tavern-host-foot-bottom",
					"--dsh-tavern-host-settings-inset",
					"--dsh-tavern-host-settings-h",
				];
				let frame = 0;
				let watched = [];
				const observer = typeof ResizeObserver === "function" ? new ResizeObserver(function () { schedule(); }) : null;
				function syncWatch(targets) {
					if (!observer) return;
					const next = [];
					for (let i = 0; i < targets.length; i += 1) {
						const el = targets[i];
						if (el && next.indexOf(el) === -1) next.push(el);
					}
					if (next.length === watched.length && next.every(function (el, idx) { return el === watched[idx]; })) return;
					for (let i = 0; i < watched.length; i += 1) observer.unobserve(watched[i]);
					watched = next;
					for (let i = 0; i < watched.length; i += 1) observer.observe(watched[i]);
				}
				function setPxVar(name, px) {
					if (px > 0) {
						const next = px + "px";
						if (root.style.getPropertyValue(name) !== next) {
							root.style.setProperty(name, next);
						}
					} else if (root.style.getPropertyValue(name) !== "") {
						root.style.removeProperty(name);
					}
				}
				function clearVars() {
					for (let i = 0; i < FOOT_VARS.length; i += 1) {
						if (root.style.getPropertyValue(FOOT_VARS[i]) !== "") {
							root.style.removeProperty(FOOT_VARS[i]);
						}
					}
				}
				function measure() {
					frame = 0;
					const own = document.querySelector(".dsh-tavern-sidebar:not(.collapsed)");
					const region = own && own.closest ? own.closest('[data-slot="sidebar.workspaces"]') : null;
					let area = region ? region.parentElement : null;
					let column = area ? area.parentElement : null;
					// DSH 0.2.2 在侧栏根与 _regionArea 之间多了 _scrollRegion 和 [data-sidebar-scrollport] 两层，
					// 沿祖先链找到同时包含工作区和底栏的宿主侧栏根，避免把 [data-sidebar-scrollport] 误当根导致找不到 sidebar.settings。
					if (area && column) {
						let candidateArea = area;
						let candidateColumn = column;
						while (
							candidateColumn &&
							candidateColumn !== document.body &&
							candidateColumn !== document.documentElement &&
							!candidateColumn.matches('[data-slot="root"], [data-mobile-nav="frame"], [class*="_frame"]')
						) {
							if (candidateColumn.querySelector('[data-slot="sidebar.settings"], [class*="_footArea"]')) {
								area = candidateArea;
								column = candidateColumn;
								break;
							}
							candidateArea = candidateColumn;
							candidateColumn = candidateColumn.parentElement;
						}
					}
					// 桌面端侧栏不是 fixed（宿主 regionArea 自己让出了底栏），这时不需要让位。
					if (!own || !area || !column || window.getComputedStyle(own).position !== "fixed") { clearVars(); return; }
					const settingsSlot = column.querySelector('[data-slot="sidebar.settings"]');
					const footArea = column.querySelector('[class*="_footArea"]') || (settingsSlot && settingsSlot.parentElement !== column ? settingsSlot.parentElement : null);
					const settingsButton = settingsSlot ? settingsSlot.querySelector("button") : null;
					const ownBox = own.getBoundingClientRect();
					const areaBox = area.getBoundingClientRect();
					// 抽屉在屏外挂载帧（content-visibility: hidden）尚无几何尺寸，保留上次缓存的让位高度，避免误删根变量触发整页样式重算与动画中途跳动。
					if (ownBox.height <= 0 || areaBox.height <= 0) {
						syncWatch([column, area, footArea, settingsButton]);
						return;
					}
					const areaBottom = areaBox.bottom;
					// 移动端把版本行与宿主「设置」按钮压在同一行：量出设置按钮的底边偏移、高度和右缘，
					// 让 .dsh-tavern-update-row 与「设置」垂直对齐且横向错开；没有更新块时仍按设置行上沿让位。
					let anchor = null;
					for (let node = settingsSlot; node && node !== column; node = node.parentElement) {
						if (node !== settingsSlot && node.querySelector('[class*="_footerActions"], [data-slot="sidebar.footer.action"]')) break;
						const box = node.getBoundingClientRect();
						if (box.height > 0 && box.top >= areaBottom - 1) { anchor = box.top; break; }
					}
					let settingsBox = null;
					if (settingsButton) {
						const box = settingsButton.getBoundingClientRect();
						if (box.height > 0 && box.top >= areaBottom - 1) {
							settingsBox = box;
							if (anchor === null) anchor = box.top;
						}
					}
					const fallbackTop = settingsSlot ? ownBox.bottom : areaBottom;
					const footInset = Math.max(0, Math.round(ownBox.bottom - (anchor === null ? fallbackTop : anchor)));
					setPxVar("--dsh-tavern-host-foot-inset", footInset);
					if (settingsBox) {
						const padLeft = parseFloat(window.getComputedStyle(own).paddingLeft) || 0;
						const footBottom = Math.max(0, Math.round(ownBox.bottom - settingsBox.bottom));
						const settingsInset = Math.max(0, Math.ceil(settingsBox.right - (ownBox.left + padLeft)) + 8);
						setPxVar("--dsh-tavern-host-foot-bottom", footBottom);
						setPxVar("--dsh-tavern-host-settings-inset", settingsInset);
						setPxVar("--dsh-tavern-host-settings-h", Math.max(0, Math.round(settingsBox.height)));
					} else {
						setPxVar("--dsh-tavern-host-foot-bottom", settingsSlot ? 0 : footInset);
						setPxVar("--dsh-tavern-host-settings-inset", 0);
						setPxVar("--dsh-tavern-host-settings-h", 0);
					}
					syncWatch([column, area, footArea, settingsButton]);
				}
				function schedule() { if (!frame) frame = window.requestAnimationFrame(measure); }
				// 延后到下一帧合并测量，并保留上次打开缓存的让位高度，避免点击展开第 0 帧强制同步布局与根样式重算。
				schedule();
				window.addEventListener("resize", schedule);
				window.addEventListener("dsh-tavern:safe-area", schedule);
				if (window.visualViewport) window.visualViewport.addEventListener("resize", schedule);
				return function () {
					window.removeEventListener("resize", schedule);
					window.removeEventListener("dsh-tavern:safe-area", schedule);
					if (window.visualViewport) window.visualViewport.removeEventListener("resize", schedule);
					if (observer) observer.disconnect();
					if (frame) window.cancelAnimationFrame(frame);
				};
			}, [collapsed]);

			const [chatImport, setChatImport] = React.useState(null);
			// 批量导入逐份进行，用它告诉用户停在第几份。
			const [importProgress, setImportProgress] = React.useState("");
			const chatImportFile = React.useRef(null);
			const [pendingOpen, setPendingOpen] = React.useState(null);
			const historyMenu = useInlinePopup({ alignEnd: true });
			const [menuSessionId, setMenuSessionId] = React.useState(null);
			const menuSession = historyMenu.open ? menuSessionId : null;
			function setMenuSession(sessionId) {
				setMenuSessionId(sessionId);
				historyMenu.setOpen(sessionId !== null);
			}
			const [archiveExpanded, setArchiveExpanded] = React.useState(false);
			const [selectedChats, setSelectedChats] = React.useState([]);
			const [deleteNotice, setDeleteNotice] = React.useState("");
			// 侧栏历史已渲染的行数（窗口），以及列表容器本身（滚动到底部时追加）。
			const [historyWindow, setHistoryWindow] = React.useState(SIDE_HISTORY_WINDOW);
			const sideListRef = React.useRef(null);
			const directory = useHistorySearch(desktop && !collapsed, uiMode, sideListRef);
			const modeSwitchRef = React.useRef(null);
			const headingTextRef = React.useRef(null);
			const newBtnTextRef = React.useRef(null);
			const prevUiModeRef = React.useRef(uiMode);
			const modeSliding = useSlidingIndicator(modeSwitchRef, uiMode, {
				variant: "pill",
				selector: "button.active",
				deps: [pluginModeTabs.length, collapsed],
			});
			const modeOrder = React.useMemo(function () {
				return ["play", "card"].concat(pluginModeTabs.map(function (entry) { return "task:" + entry.task; }));
			}, [pluginModeTabs]);
			(React.useLayoutEffect || React.useEffect)(function () {
				if (prevUiModeRef.current === uiMode) return undefined;
				const prevIndex = modeOrder.indexOf(prevUiModeRef.current);
				const nextIndex = modeOrder.indexOf(uiMode);
				const dir = nextIndex >= prevIndex ? "forward" : "backward";
				prevUiModeRef.current = uiMode;
				const cleanups = [];
				const scheduleEnter = function (node, attr, value, timeoutMs) {
					if (!node) return;
					let frameId = 0, timerId = 0, stopped = false;
					const clear = function () { node.removeAttribute(attr); };
					const onEnd = function (event) {
						if (event && event.target !== node) return;
						clear();
					};
					const arm = function () {
						if (stopped) return;
						node.setAttribute(attr, value);
						node.addEventListener("animationend", onEnd);
						timerId = typeof window !== "undefined" ? window.setTimeout(clear, timeoutMs) : 0;
					};
					if (node.hasAttribute(attr)) {
						node.removeAttribute(attr);
						const runNext = function () { frameId = 0; arm(); };
						if (typeof requestAnimationFrame === "function") frameId = requestAnimationFrame(runNext);
						else if (typeof window !== "undefined") frameId = window.setTimeout(runNext, 0);
						else arm();
					} else {
						arm();
					}
					cleanups.push(function () {
						stopped = true;
						if (frameId) {
							if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frameId);
							else if (typeof window !== "undefined") window.clearTimeout(frameId);
						}
						node.removeEventListener("animationend", onEnd);
						if (timerId && typeof window !== "undefined") window.clearTimeout(timerId);
						clear();
					});
				};
				scheduleEnter(sideListRef.current, "data-mode-enter", dir, 220);
				scheduleEnter(headingTextRef.current, "data-mode-fade", "true", 200);
				scheduleEnter(newBtnTextRef.current, "data-mode-fade", "true", 200);
				return function () {
					cleanups.forEach(function (fn) { fn(); });
				};
			}, [uiMode, modeOrder]);
			const prevSessionIdRef = React.useRef(current);
			React.useEffect(function () {
				const previous = prevSessionIdRef.current;
				prevSessionIdRef.current = current;
				if (!current || !previous || previous === current || typeof document === "undefined") return undefined;
				const transitionCover = typeof tavernStoryTransitionCover !== "undefined" ? tavernStoryTransitionCover : (typeof window !== "undefined" ? window.__dshStoryTransitionCover : null);
				if (transitionCover && typeof transitionCover.noteSession === "function") transitionCover.noteSession(current);
				let frame = 0, enterFrame = 0, timer = 0, activeFlow = null, onEnd = null, stopped = false;
				function cleanup() {
					stopped = true;
					if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
					frame = 0;
					if (enterFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(enterFrame);
					enterFrame = 0;
					if (timer && typeof window !== "undefined") window.clearTimeout(timer);
					timer = 0;
					if (activeFlow) {
						if (onEnd) activeFlow.removeEventListener("animationend", onEnd);
						activeFlow.removeAttribute("data-dsh-session-enter");
						activeFlow = null;
						onEnd = null;
					}
				}
				function run() {
					frame = 0;
					if (stopped) return;
					if (typeof window !== "undefined" && window.DshTavernNative) return;
					const candidates = document.querySelectorAll("[data-conversation-session]");
					let sessionEl = null;
					for (let i = 0; i < candidates.length; i++) {
						const node = candidates[i];
						if (node.getAttribute("data-conversation-session") !== current) continue;
						if (node.closest && node.closest('[data-conversation-variant="embedded"], [class*="_embeddedBody"], .embeddedBody')) continue;
						sessionEl = node;
						break;
					}
					if (!sessionEl) return;
					const scrollEl = sessionEl.querySelector("[data-conversation-scroll]");
					// StoryLoading 或顶层过渡遮罩已在场时由 dsh-story-arrive 接管，不叠播两次淡入。
					if (scrollEl && scrollEl.querySelector("[data-story-phase]")) return;
					const cover = typeof tavernStoryTransitionCover !== "undefined" ? tavernStoryTransitionCover : (typeof window !== "undefined" ? window.__dshStoryTransitionCover : null);
					if (cover && typeof cover.hasActiveCover === "function" && cover.hasActiveCover()) return;
					if (cover && typeof cover.isHandled === "function" && cover.isHandled(current)) return;
					if (document.querySelector('[data-story-switch-cover][data-story-phase]')) return;
					const flowEl = (scrollEl || sessionEl).querySelector("[data-chat-flow]");
					if (!flowEl) return;
					activeFlow = flowEl;
					onEnd = function (event) {
						if (event && event.target !== flowEl) return;
						cleanup();
					};
					const arm = function () {
						enterFrame = 0;
						if (stopped) return;
						flowEl.dataset.dshSessionEnter = "true";
						flowEl.addEventListener("animationend", onEnd);
						timer = typeof window !== "undefined" ? window.setTimeout(cleanup, 220) : 0;
					};
					if (flowEl.hasAttribute("data-dsh-session-enter")) {
						flowEl.removeAttribute("data-dsh-session-enter");
						if (typeof requestAnimationFrame === "function") enterFrame = requestAnimationFrame(arm);
						else arm();
					} else {
						arm();
					}
				}
				if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(run);
				else run();
				return cleanup;
			}, [current]);
			React.useEffect(function () {
				// 收起来就收回一屏窗口：下次展开仍然只排第一屏。
				if (collapsed) {
					setHistoryWindow(SIDE_HISTORY_WINDOW);
					setMenuSession(null);
				}
			}, [collapsed]);
			React.useEffect(function () {
				setSelectedChats([]);
				setMenuSession(null);
				setDeleteNotice("");
				setArchiveExpanded(false);
				setHistoryManagerOpen(false);
				setPlayPickRequest(null);
				setManagerQuery("");
				setManagerCardFilter("all");
				setManagerStatusFilter("all");
				setManagerRenaming(null);
			}, [uiMode]);
			// 缺少楼号或末轮角色标记的旧预览分批刷新。
			const previewBackfillMounted = React.useRef(true);
			function hasCurrentHistoryPreview(preview) {
				return Boolean(preview && Number.isSafeInteger(preview.floorNo) && typeof preview.lastRole === "string");
			}
			React.useEffect(function () {
				return function () { previewBackfillMounted.current = false; };
			}, []);
			React.useEffect(function () {
				const missing = history.filter(function (item) {
					return item && item.chatId && !hasCurrentHistoryPreview(item.preview) && !attemptedPreviewIds.current.has(item.chatId);
				});
				if (!missing.length) return;
				// 已展开的分组和打开的管理器里的会话优先，用户正在看的那几行先补齐。
				const prioritized = missing.slice().sort(function (a, b) {
					const aVisible = historyManagerOpen || historyGroupState[tavernHistoryCardKey(a)] === true ? 1 : 0;
					const bVisible = historyManagerOpen || historyGroupState[tavernHistoryCardKey(b)] === true ? 1 : 0;
					return bVisible - aVisible;
				});
				const batch = prioritized.slice(0, 40).map(function (item) { return item.chatId; });
				batch.forEach(function (id) { attemptedPreviewIds.current.add(id); });
				call("loadSessionPreviews", { chatIds: batch, limit: 40 }).then(function (result) {
					if (!previewBackfillMounted.current) return;
					const map = result && result.previews && typeof result.previews === "object" ? result.previews : {};
					if (!Object.keys(map).length) return;
					setHistory(function (prev) {
						let changed = false;
						const next = prev.map(function (item) {
							if (!item || hasCurrentHistoryPreview(item.preview) || !hasCurrentHistoryPreview(map[item.chatId])) return item;
							changed = true;
							return Object.assign({}, item, { preview: map[item.chatId] });
						});
						return changed ? next : prev;
					});
				}, function () {
					// 宿主还没有这个接口或这轮读盘失败：放开标记，下次展开分组时再试。
					batch.forEach(function (id) { attemptedPreviewIds.current.delete(id); });
				});
			}, [history, historyGroupState, historyManagerOpen]);
			const unavailableSessionsHandler = React.useRef(null);
			React.useEffect(function () {
				function onUnavailable(event) { if (unavailableSessionsHandler.current) unavailableSessionsHandler.current(event.detail?.sessionIds || [], event.detail?.reboundSessions); }
				window.addEventListener("dsh-tavern-sessions-unavailable", onUnavailable);
				return function () { window.removeEventListener("dsh-tavern-sessions-unavailable", onUnavailable); };
			}, []);
			const selectedChatSet = React.useMemo(function () { return new Set(selectedChats); }, [selectedChats]);
			function toggleChatSelection(chatId) {
				if (busy) return;
				setSelectedChats(function (ids) { return ids.includes(chatId) ? ids.filter(function (id) { return id !== chatId; }) : ids.concat(chatId); });
			}
			async function deleteSelectedConversations(pool) {
				const items = pool.filter(function (item) { return selectedChatSet.has(item.chatId); });
				if (busy || !items.length || !await askConfirm((globalThis.__dshTavernT?.("sidebar.c745c1af") ?? "将永久删除所选对话的酒馆存档、插件数据和媒体。人物卡和世界书会保留。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.03eb2af1", { p0: items.length }) : ("彻底删除这 " + items.length + " 个对话？")), confirmText: (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"), danger: true })) return;
				setBusy(true); setError(""); setDeleteNotice("");
				try {
					const outcome = await deleteTavernChats(items, props.archiveSession);
					const failures = outcome.failures;
					const removed = outcome.removed;
					setSelectedChats(failures.map(function (result) { return result.chatId; }));
					setDeleteNotice((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + removed.length + (globalThis.__dshTavernT?.("common.6ee50f2d") ?? " 个") + (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a7fc2af8", { p0: failures.length }) : ("，" + failures.length + " 个失败，可重试")) : ""));
					await leaveUnavailableConversation(outcome.unavailableSessionIds, true, outcome.reboundSessions);
					if (failures.length) setError(failures.map(function (result) { const item = items.find(function (item) { return item.chatId === result.chatId; }); return (item && (item.title || item.cardName) || result.chatId) + "：" + result.error; }).join("\n"));
					// Deleting a chat never touches cards, so reload only the history list.
					await refresh(["sessions"]);
				} catch (error) { setError(String(error.message || error)); await refresh(); }
				finally { setBusy(false); }
			}
			// 归档/恢复按小并发走：一次选中几十个存档时串行会等到用户以为卡死。
			async function archiveSelectedConversations(archive, customItems) {
				const pool = Array.isArray(customItems) ? customItems : activeHistory.concat(archivedHistory);
				const items = pool.filter(function (item) {
					return selectedChatSet.has(item.chatId) && archivedSessions.has(item.sessionId) !== Boolean(archive);
				});
				if (busy || !items.length) return;
				setBusy(true); setError(""); setDeleteNotice("");
				const failures = [];
				const activeItems = [];
				const changedSessionIds = [];
				let skippedActive = [];
				async function runBatch(list, task) {
					let next = 0;
					async function worker() {
						for (;;) {
							const index = next++;
							if (index >= list.length) return;
							await task(list[index]);
						}
					}
					await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
				}
				try {
					await runBatch(items, async function (item) {
						try {
							if (archive) await props.archiveSession(item.sessionId);
							else await props.workspaces.unarchiveSession(item.sessionId);
							changedSessionIds.push(item.sessionId);
						} catch (err) {
							if (archive && isActiveTavernSessionError(err)) {
								activeItems.push(item);
							} else {
								failures.push({ chatId: item.chatId, message: (item.title || item.cardName || item.chatId) + "：" + String(err && err.message || err) });
							}
						}
					});
					if (archive && activeItems.length) {
						const titleOf = typeof historyTitle === "function"
							? function (item) { return historyTitle(item, typeof summaries === "object" && summaries ? summaries[item.sessionId] : null); }
							: null;
						const accepted = activeItems.length === 1
							? await askConfirm(
								(globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.7dd5c1c0", { p0: tavernChatArchiveLabel(activeItems[0], titleOf ? titleOf(activeItems[0]) : "") }) : ("对话“" + tavernChatArchiveLabel(activeItems[0], titleOf ? titleOf(activeItems[0]) : "") + "”仍有运行中的任务。确认后会停止当前活动并仅归档该对话，Tavern 存档会完整保留，之后可随时恢复。")),
								{
									title: (globalThis.__dshTavernT?.("sidebar.f6f72458") ?? "停止运行中的任务并归档？"),
									confirmText: (globalThis.__dshTavernT?.("sidebar.2ec8fb33") ?? "停止并归档")
								}
							)
							: await askConfirm(
								(globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1ae27eef", { p0: activeItems.length, p1: formatTavernChatList(activeItems, titleOf, 10) }) : ("以下 " + activeItems.length + " 个对话仍有运行中的任务：\n\n" + formatTavernChatList(activeItems, titleOf, 10) + "\n\n确认后会停止当前活动并仅归档这些对话，Tavern 存档会完整保留，之后可随时恢复。")),
								{
									title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.cd4ebad0", { p0: activeItems.length }) : ("停止这 " + activeItems.length + " 个运行中的任务并归档？")),
									confirmText: (globalThis.__dshTavernT?.("sidebar.2ec8fb33") ?? "停止并归档")
								}
							);
						if (accepted) {
							await runBatch(activeItems, async function (item) {
								try {
									await props.archiveSession(item.sessionId, { stopActivity: true });
									changedSessionIds.push(item.sessionId);
								} catch (err) {
									failures.push({ chatId: item.chatId, message: (item.title || item.cardName || item.chatId) + "：" + String(err && err.message || err) });
								}
							});
						} else {
							skippedActive = activeItems.map(function (item) { return item.chatId; });
						}
					}
					setSelectedChats(failures.map(result => result.chatId).concat(skippedActive));
					if (changedSessionIds.length || failures.length) {
						setDeleteNotice((archive ? (globalThis.__dshTavernT?.("sidebar.779bdc47") ?? "已归档 ") : (globalThis.__dshTavernT?.("sidebar.9c8f0cba") ?? "已恢复 ")) + changedSessionIds.length + (globalThis.__dshTavernT?.("sidebar.533150a8") ?? " 个对话") + (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.0ca23296", { p0: failures.length }) : ("，" + failures.length + " 个失败")) : ""));
					}
					if (archive && changedSessionIds.length) await leaveUnavailableConversation(changedSessionIds);
					if (failures.length) setError(failures.slice(0, 10).map(result => result.message).join("\n"));
					if (changedSessionIds.length || failures.length) await refresh(["sessions"]);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			function openHistoryManager() {
				setMenuSession(null);
				setManagerRenaming(null);
				setSelectedChats([]);
				setDeleteNotice("");
				setManagerArchiveExpanded(false);
				setPlayPickRequest(null);
				setHistoryManagerOpen(true);
			}
			function closeHistoryManager() {
				nativeDismiss.current?.("manage");
				setHistoryManagerOpen(false);
				setPlayPickRequest(null);
				setManagerRenaming(null);
				setSelectedChats([]);
			}
			React.useEffect(function () {
				function onPickPlayChat(event) {
					const detail = event && event.detail ? event.detail : null;
					if (!detail || typeof detail.onSelect !== "function") return;
					setMenuSession(null);
					setManagerRenaming(null);
					setSelectedChats([]);
					setDeleteNotice("");
					setManagerQuery("");
					setManagerCardFilter("all");
					setManagerStatusFilter("all");
					setManagerArchiveExpanded(false);
					setPlayPickRequest(detail);
					setHistoryManagerOpen(true);
				}
				window.addEventListener("dsh-tavern-pick-play-chat", onPickPlayChat);
				return function () { window.removeEventListener("dsh-tavern-pick-play-chat", onPickPlayChat); };
			}, []);
			// 面板里直接改名：存档改的是 chat.title，卡片工作台改的是会话名。
			async function commitManagerRename(item) {
				const pending = managerRenaming;
				if (!pending || pending.chatId !== item.chatId) return;
				setManagerRenaming(null);
				const play = isPlayMode(item.mode || "story");
				const previous = play ? (item.title || "") : historyTitle(item, summaries[item.sessionId]);
				const title = String(pending.value || "").trim();
				if (title === previous) return;
				setBusy(true); setError("");
				try {
					await (play ? props.renameChat : props.renameSession)(item.sessionId, title);
					await refresh(["sessions"]);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function openManagerSession(item) {
				nativeDismiss.current?.("manage", false);
				try {
					setHistoryManagerOpen(false);
					await openSidebarConversation(item);
				}
				catch (err) { setError(String(err && err.message || err)); }
			}
            const [updateStatus, setUpdateStatus] = React.useState({ phase: "loading", host: "cli" });
            const hostCompatibility = useTavernHostCompatibility();
            const updater = React.useRef(null);
            React.useEffect(function () {
                const controller = createUpdateStatusController({
                    call,
                    confirm: (...args) => askUpdateConfirmRef.current(...args),
                    errors: tavernErrorHub,
                    browser: window,
                });
                updater.current = controller;
                const unsubscribe = controller.subscribe(() => {
                    const status = controller.getSnapshot();
                    setUpdateStatus(status);
                    // Desktop and NEXT builds manage updates through their launcher settings.
                    if (status.host === 'desktop' || status.host === 'next' || status.pluginManaged) controller.stop();
                });
                controller.start();
                return () => { unsubscribe(); controller.stop(); updater.current = null; };
            }, []);
            const checkUpdate = () => updater.current?.check();
            const performUpdate = () => updater.current?.perform();
            const cancelUpdate = () => updater.current?.cancel();
            const restartUpdate = () => updater.current?.restart();
            const changeUpdateSource = (source) => updater.current?.setSource?.(source);
            const offlineUpdateInputRef = React.useRef(null);
            const [offlineUpdateBusy, setOfflineUpdateBusy] = React.useState(false);
            const [offlineUpdateReview, setOfflineUpdateReview] = React.useState(null);
            const [aboutOpen, setAboutOpen] = React.useState(false);
            async function handleOfflineUpdateFile(file) {
                if (!file || offlineUpdateBusy || !updater.current || updater.current.isBusy(updateStatus)) return;
                setOfflineUpdateBusy(true);
                setOfflineUpdateReview(null);
                try {
                    const response = await fetch("/api/dsh-tavern/offline-update-upload", {
                        method: "POST",
                        headers: { "Content-Type": "application/octet-stream" },
                        body: file
                    });
                    const uploaded = await response.json().catch(() => ({ ok: false, error: "HTTP " + response.status }));
                    if (!response.ok || uploaded?.ok !== true || !uploaded.uploadId) {
                        throw new Error(uploaded?.error || ("上传失败（HTTP " + response.status + "）"));
                    }
                    const inspected = await updater.current.inspectOffline(uploaded.uploadId);
                    if (inspected && inspected.inspection) {
                        setOfflineUpdateReview({ uploadId: uploaded.uploadId, fileName: file.name, inspection: inspected.inspection });
                    }
                } catch (err) {
                    tavernErrorHub.report("离线安装包更新", err);
                } finally {
                    setOfflineUpdateBusy(false);
                }
            }
            async function confirmOfflineUpdate() {
                if (!offlineUpdateReview || !offlineUpdateReview.inspection?.compatible || offlineUpdateBusy) return;
                const { uploadId } = offlineUpdateReview;
                setOfflineUpdateReview(null);
                await updater.current?.performOffline(uploadId);
            }
			const lastModeSession = React.useRef(null);
			const fileRef = React.useRef(null);
			// the picker's 「导入人物卡」 also takes a card ZIP (the 导入卡片 sheet, card-zip-entry.js),
			// and the empty list offers 「导入示例卡：大肥鱼」 (primary) and 「从网址导入卡」.
			const cardZipImport = typeof useCardZipImport === "function" ? useCardZipImport({ sessionId: props.sessionId || "", pickFile: function () { if (fileRef.current) fileRef.current.click(); }, onDone: function () { void refresh(["cards"]); } }) : null;
			const cardZip = cardZipImport && cardZipImport.api.available ? cardZipImport.api : null;
			const saveImportFile = React.useRef(null);
			const sillyTavernChatFile = React.useRef(null);
			const saveImportMenu = React.useRef(null);
			const [saveImportMenuOpen, setSaveImportMenuOpen] = React.useState(false);
			const saveImportMenuPresence = typeof useLeavingPresence === "function" ? useLeavingPresence(saveImportMenuOpen, 100) : { mounted: saveImportMenuOpen, leaving: false };
			// A SillyTavern chat chosen before its card: held until that card's opening page is ready.
			const [pendingChatImport, setPendingChatImport] = React.useState(null);
			const initialImportRef = React.useRef(null);
			const initialImportKindRef = React.useRef("source");
			const playWorkspaceIdRef = React.useRef(workspaceId);
			const playCurrentSessionRef = React.useRef(current);
			const playWorkspaceResolverRef = React.useRef(null);
			const playPrewarmRef = React.useRef(null);
			const playStartInProgress = React.useRef(false);
            const startAttemptsRef = React.useRef(null);
            if (!startAttemptsRef.current) startAttemptsRef.current = createConversationAttemptStore(window.localStorage);
			const sessionListRecoveryRef = React.useRef(null);
			const savedOpenRef = React.useRef(null);
			playWorkspaceIdRef.current = workspaceId;
			playCurrentSessionRef.current = current;
			if (playWorkspaceResolverRef.current === null) {
				playWorkspaceResolverRef.current = createPlayWorkspaceResolver({
					currentWorkspaceId: function () { return playWorkspaceIdRef.current; },
					resourceRoot: function (workspaceId) { return call("getResourceWorkspace", { workspaceId: workspaceId }); },
					createWorkspace: function (input) { return props.workspaces.create(input); }
				});
			}
            if (playPrewarmRef.current === null) {
                playPrewarmRef.current = createConversationPrewarmModule({
                    // Opening a card is only a preview: never register the default
                    // resources workspace until the player confirms the start.
                    resolveWorkspace: function (request) { return playWorkspaceResolverRef.current(request, { allowCreate: false, workspaceId: request.workspaceId }); },
                    currentOwner: function () { return { sessionId: playCurrentSessionRef.current, workspaceId: playWorkspaceIdRef.current }; }
                });
            }
			if (sessionListRecoveryRef.current === null) {
				sessionListRecoveryRef.current = createSessionListRecoveryModule(Object.assign(sessionListAdapters(props.sessions), {
					explainMissing: async function (sessionId) {
						const state = await rpc("getSaveUpgrade", {}, sessionId);
						if (!state || state.sessions?.ready) return "";
						return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.8216d65d", { p0: state.sessions?.error || state.error || "" }) : ("这局存档的旧会话日志无法升级到新版，原档已保留。" + (state.sessions?.error || state.error || "")
							+ "\n可在左侧对话菜单「⋯」里点「导出诊断文件」发给开发者（不含剧情正文），或用「存档救援」把剧情转到新对话继续玩。请不要删除这条记录。"));
					}
				}));
			}
			const currentSummary = current ? summaries[current] : null;
			const readyTavernSession = current && summaries[current] && summaries[current].blank === false && history.some(function (entry) { return entry.sessionId === current && isPlayMode(entry.mode); }) ? current : "";
			const readyCardEntry = current && summaries[current] && summaries[current].blank === false
				? history.find(function (entry) { return entry.sessionId === current && entry.mode === "card"; }) || null
				: null;
			const readyCardSession = readyCardEntry ? readyCardEntry.sessionId : "";
			const readyCardTask = readyCardEntry && typeof readyCardEntry.task === "string" ? readyCardEntry.task : "";

			React.useEffect(function () {
				if (!current || !summaries[current] || !props.sessions.binding(current)) return;
				const latest = tavernErrorHub.getSnapshot()[0];
				if (!latest || latest.source !== "左侧栏操作") return;
				if (latest.message === (globalThis.__dshTavernT?.("sidebar.95db003e") ?? "DSH Session 列表同步超时，请刷新页面后重试：") + current
					|| (latest.message && latest.message.indexOf("已不在宿主列表中") >= 0 && latest.message.indexOf(current) >= 0)) setError("");
			}, [current, summaries]);
			function call(method, args, requestOptions) { return rpc(method, args, undefined, requestOptions); }
			function notifyDataChanged(kinds) {
				notifyTavernDataChanged(kinds, "sidebar");
			}
			// 打开会话、tavern 数据变更事件、设置变更会几乎同时触发侧栏刷新，原来每次
			// 各发一份 listCards/listSessions 并整表重建一次。这里按 kinds 合并并发调用，
			// 期间到达的请求排一次尾随刷新：既不吃掉变更后的新数据，也不再重复重建整张表。
			const refreshStateRef = React.useRef({ inFlight: Object.create(null), trailing: Object.create(null) });
			const pendingBeforeOpenRef = React.useRef(new Map());
			function refresh(kinds) {
				const key = Array.isArray(kinds) && kinds.length ? kinds.slice().sort().join(",") : "*";
				const state = refreshStateRef.current;
				const running = state.inFlight[key];
				if (running) {
					if (!state.trailing[key]) {
						const chain = function () { delete state.trailing[key]; return refresh(kinds); };
						state.trailing[key] = running.then(chain, chain);
					}
					return state.trailing[key];
				}
				const settle = function (value) { if (state.inFlight[key] === task) delete state.inFlight[key]; return value; };
				const task = refreshNow(kinds).then(settle, function (error) { settle(undefined); throw error; });
				state.inFlight[key] = task;
				return task;
			}
			function refreshWorkbenchTasks() {
				const request = ++workbenchTaskRequest.current;
				return call("listWorkbenchTasks").then(function (result) {
					if (request !== workbenchTaskRequest.current) return;
					setPluginWorkbenchTasks(result && Array.isArray(result.tasks) ? result.tasks : []);
					setWorkbenchTasksLoaded(true);
					tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.2e200be8") ?? "工作台起始任务"));
				}, function (error) {
					if (request !== workbenchTaskRequest.current) return;
					setWorkbenchTasksLoaded(true);
					tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.2e200be8") ?? "工作台起始任务"), error);
				});
			}
			function refreshNow(kinds) {
                if (!Array.isArray(kinds) || !kinds.length || kinds.indexOf("*") >= 0) kinds = null;
				return Promise.all([
					(!kinds || kinds.indexOf("cards") >= 0) && call("listCards").then(function (result) {
						setCards(result.cards || []); tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"));
					}, function (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"), err); }),
					// History rows carry their card's name, so a card change (a rename) reloads them too.
					(!kinds || kinds.indexOf("sessions") >= 0 || kinds.indexOf("cards") >= 0) && call("listSessions").then(function (result) {
						const sessions = result.sessions || [];
						setHistory(sessions); setTrustedCardMode(!result.capabilities || result.capabilities.trustedCardMode !== false); publishSessionModes(sessions);
						tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.7a8a0e9d") ?? "左侧栏历史"));
					}, function (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.7a8a0e9d") ?? "左侧栏历史"), err); }),
					(!kinds || kinds.indexOf("plugins") >= 0) && refreshWorkbenchTasks()
				]);
			}
			React.useEffect(function () {
				function refreshSettings() { void refresh(); void reloadHistoryOrder(); }
				window.addEventListener("dsh-tavern-settings-changed", refreshSettings);
				return function () { window.removeEventListener("dsh-tavern-settings-changed", refreshSettings); };
			}, [props.sessionId]);
			// 对话排序偏好：保存后立即生效，不用刷新页面。
			React.useEffect(function () {
				let active = true;
				void reloadHistoryOrder(function () { return active; });
				return function () { active = false; };
			}, []);
			React.useEffect(function () {
				refresh();
				function onData(event) { if (tavernDataChangeAffects(event, ["cards", "sessions"], "sidebar")) refresh(event && event.detail && event.detail.kinds); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onData); };
			}, []);
			React.useEffect(function () {
				if (!current) return;
				const stopCoordination = tavernCoordination.subscribe(current, function () {});
				const stopPreview = tavernSessionSignals.subscribe(current, "conversation-preview", () => { void refresh(["sessions"]); });
				return function () { stopCoordination(); stopPreview(); };
			}, [current]);
			React.useEffect(function () {
				return function () { playPrewarmRef.current.cancel(); };
			}, []);
			React.useEffect(function () {
				if (!currentSummary || currentSummary.blank) return;
				notifyDataChanged(["sessions"]);
			}, [current, currentSummary && currentSummary.blank]);
			React.useEffect(function () {
				if (!current) return;
				const item = history.filter(function (entry) { return entry.sessionId === current; })[0];
				if (!item) return;
				const resolvedMode = tavernSessionUiMode(item, pluginModeByTask);
				const prev = lastModeSession.current;
				if (prev && prev.sessionId === current) {
					if (prev.mode === "card" && resolvedMode.startsWith("task:")) {
						lastModeSession.current = { sessionId: current, mode: resolvedMode };
						setUiMode(resolvedMode);
					}
					return;
				}
				lastModeSession.current = { sessionId: current, mode: resolvedMode };
				setUiMode(resolvedMode);
			}, [current, history, pluginModeByTask]);
			// Leaving the game (for another game, a card-design chat or the start page) lets coming back open the tabs again.
			// An empty `current` is not a leave: the session list is refreshing or the sidebar remounted, and the
			// mark would be cleared on that flicker — the next snapshot then reopens the panel over the story.
			// Only a blank that outlives the flicker means the player really left (start page, another workspace).
			React.useEffect(function () {
				if (current) {
					if (tavernAutoOpenClearedBy(tavernSettingsTabsShownFor, current)) tavernSettingsTabsShownFor = "";
					if (tavernAutoOpenClearedBy(tavernPluginModeTabShownFor, current)) tavernPluginModeTabShownFor = "";
					return;
				}
				const timer = window.setTimeout(function () {
					tavernSettingsTabsShownFor = "";
					tavernPluginModeTabShownFor = "";
				}, TAVERN_AUTO_OPEN_BLANK_MS);
				return function () { window.clearTimeout(timer); };
			}, [current]);
			// 窄屏下右侧标签页本来就不自动展开；如果在这里调用 open*Tab，会把被动切会话
			// （删除/归档当前存档补位、首屏恢复上一局、顶部切换模式等）也当成主动进入会话并收起左栏。
			// 窄屏收起左侧边栏只应由用户主动打开/新建对话的入口显式触发。
			React.useEffect(function () {
				if (!readyTavernSession || narrowLayout() || typeof props.openConversationSettingsTab !== "function") return;
				props.openConversationSettingsTab(readyTavernSession);
			}, [readyTavernSession]);
			const autoOpenedCardSessionRef = React.useRef("");
			React.useEffect(function () {
				if (!readyCardSession || narrowLayout()) return;
				if (!workbenchTasksLoaded && readyCardTask && readyCardTask.includes("/")) return;
				const modeEntry = readyCardTask ? pluginModeByTask.get(readyCardTask) : null;
				if (modeEntry) {
					const panelTabId = modeEntry.modeTab && modeEntry.modeTab.panelTabId;
					if (panelTabId && typeof props.openPluginModeTab === "function") props.openPluginModeTab(readyCardSession, panelTabId);
					return;
				}
				const targetCardPath = (readyCardTask === "edit" || readyCardTask === "mvu") && readyCardEntry && readyCardEntry.cardPath ? readyCardEntry.cardPath : "";
				const openKey = readyCardSession + ":" + targetCardPath;
				if (autoOpenedCardSessionRef.current === openKey) return;
				autoOpenedCardSessionRef.current = openKey;
				if (targetCardPath) {
					if (typeof props.openCardLibraryTab === "function") void props.openCardLibraryTab(readyCardSession, targetCardPath);
					return;
				}
				if (typeof props.openResourcesTab === "function") props.openResourcesTab(readyCardSession);
				if (typeof props.openPresetLibraryTab === "function") props.openPresetLibraryTab(readyCardSession);
				if (typeof props.openWorldBookLibraryTab === "function") props.openWorldBookLibraryTab(readyCardSession);
				if (typeof props.openCardLibraryTab === "function") props.openCardLibraryTab(readyCardSession);
			}, [readyCardSession, readyCardTask, readyCardEntry && readyCardEntry.cardPath, workbenchTasksLoaded, pluginModeByTask, uiExtensionsVersion]);
			React.useEffect(function () {
				if (current && history.some(entry => entry.sessionId === current && entry.mode === "card") && props.cleanWorkspaceDraft) return props.cleanWorkspaceDraft(current);
			}, [current, history]);
			React.useEffect(function () {
				if (!openingPicker || !openingPicker.preparationId) return;
				return retainOpeningPreparation(openingPicker.preparationId, {
					window: window, call: call,
					onError: function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.2ddf49c1") ?? "开局准备"), error); }
				});
			}, [openingPicker && openingPicker.preparationId]);
			React.useEffect(function () {
				if (uiExtensionsVersion === 0) return;
				void refreshWorkbenchTasks();
			}, [uiExtensionsVersion]);
			React.useEffect(function () {
				if (!picking || uiMode !== "card") return;
				void refreshWorkbenchTasks();
			}, [picking, uiMode]);
			function openPicker(opener) {
				cancelPendingNew();
				sidebarStartupHandled = true;
				if (uiMode === "card" ? !workbenchSession.current.open : !picking) {
					pickerOpener.current = opener ?? document.activeElement;
				}
				if (!picking && desktop && uiMode === "card") {
					// Reopening during the exit animation starts a fresh plugin view.
					// Going to a child page and back stays in the same visit.
					setWorkbenchVisit(n => n + 1);
				}
				setMenuSession(null);
				setCardEntry("");
				setMoreWorkbenchTasksOpen(false);
				setError("");
				setCardImportStatus("");
				setPicking(true);
				loadPickerCards();
			}
			function loadPickerCards() {
				setCardsLoading(true);
				// Agent tools and external file edits do not emit browser-local data events.
				void call("listCards").then(function (result) {
					setCards(result.cards || []); tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"));
				}, function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"), error); })
					.finally(function () { setCardsLoading(false); });
				void call("preparePlayStart").catch(function (error) { console.warn("dsh-tavern: 游戏启动资源预热失败，将在开始时读取", error); });
			}
			function closePicker(navigate) {
				if (busy || workbenchLaunching.current) return;
				cancelPendingNew();
				workbenchHome.current = null;
				workbenchSession.current.open = false;
				nativeDismiss.current?.("picker", navigate !== true);
				cardBatch.reset();
				setPendingChatImport(null);
				if (openingPicker?.importOnly) {
					setOpeningPicker(null);
					setChatImport(null);
				}
				setPicking(false);
				setCardEntry("");
			}
			async function discardOpening() {
				if (busy || !await askConfirm((globalThis.__dshTavernT?.("sidebar.ce2811c1") ?? "放弃本次开局？已填写的选项将被清除。"))) return;
				const id = openingPicker && openingPicker.preparationId;
				playPrewarmRef.current.cancel();
				setChatImport(null);
				setOpeningPicker(null);
				if (id) void call("releaseOpeningPreparation", { id: id }).catch(function () {});
			}
			async function loadWorldBookInitialResources() {
				const response = await call("listWorldBooks");
				return (response.standalone || []).concat(response.embedded || []).map(function (item) {
					return { kind: "worldbook", path: item.kind === "card" ? item.cardPath : item.path, title: item.name, detail: worldBookSourceLabel(item) };
				});
			}
			async function loadPresetInitialResources() {
				const response = await call("listPresets");
				return (response.presets || []).map(function (item) { return { kind: "preset", path: item.path, title: item.title, detail: (globalThis.__dshTavernT?.("sidebar.ad57f62b") ?? "作为编辑目标引用，不会在当前 Agent 中运行") }; });
			}
			async function loadSourceInitialResources() {
				const response = await call("listResources");
				return (response.resources || []).map(function (item) { return Object.assign({}, item, { kind: "source" }); });
			}
			async function loadInitialResources(task) {
				if (task === "resource-edit") {
					const groups = await Promise.all([loadSourceInitialResources(), loadWorldBookInitialResources(), loadPresetInitialResources()]);
					return groups[0].concat(groups[1], groups[2]);
				}
				if (task === "worldbook") return await loadWorldBookInitialResources();
				if (task === "preset") return await loadPresetInitialResources();
				return await loadSourceInitialResources();
			}
			function enterWorkbenchChild(task) {
				workbenchHome.current = null;
				setCardEntry(task);
			}
			async function openResourcePicker(task) {
				setBusy(true); setError("");
				try {
					setInitialResources(await loadInitialResources(task));
					setSelectedInitialResources({});
					enterWorkbenchChild(task);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function importInitialResource(file, task) {
				if (!file || !task) return;
				setBusy(true); setError("");
				try {
					const payload = await parseTextResourceFile(file);
					if (task === "worldbook") await call("importWorldBook", { payload: payload });
					else if (task === "preset") await call("importPreset", { payload: payload });
					else await call("importSource", { payload: payload });
					notifyDataChanged([task === "worldbook" ? "worldbooks" : (task === "preset" ? "presets" : "scripts")]);
					setInitialResources(await loadInitialResources(cardEntry === "resource-edit" ? "resource-edit" : task));
					setSelectedInitialResources({});
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			function toggleInitialResource(item) {
				const key = item.kind + ":" + item.path;
				setSelectedInitialResources(function (current) {
					const next = cardEntry === "resource-edit" ? {} : Object.assign({}, current);
					if (next[key]) delete next[key];
					else next[key] = { kind: item.kind, path: item.path, title: item.title };
					return next;
				});
			}
			async function ensureTavernPreset(sessionId, request) {
				await props.conversationHost.ensurePreset(sessionId, request);
			}
			async function archiveCurrentBlankSession(protectedSessionId) {
				const currentSummary = current ? summaries[current] : null;
				if (!current || !currentSummary || !currentSummary.blank) return;
				if (current === protectedSessionId) return;
				// DSH's blank flag does not mean an existing Tavern opening can be discarded.
				if (history.some(function (entry) { return entry.sessionId === current; })) return;
				try { await props.workspaces.archiveSession(current); }
				catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) throw archiveError; }
			}
			async function waitForSessionSummary(sessionId) {
				await sessionListRecoveryRef.current.wait(sessionId);
			}
			// 点会话的那一瞬间就把这一局的故事正文读起来。否则要等 getSession（手机实测
			// 2.4s 量级）落地、列表挂载后才发出第一次 getStoryTranscript（1.4s），两段
			// 串成一条瀑布，界面上就一直停在「正在读取故事…」。预取只写缓存、不改可见
			// 状态；模块未包含或预取失败时静默跳过，绝不影响切换本身。
			function prefetchStoryOnSwitch(sessionId) {
				try {
					const id = String(sessionId || "");
					if (id === "" || typeof prefetchTavernStoryTranscript !== "function") return;
					const row = history.find(function (entry) { return entry.sessionId === id; });
					if (row && !isPlayMode(row.mode || "story")) return;
					void prefetchTavernStoryTranscript(sessionId);
				} catch (_) { /* 预取是加速，不是切换的前提 */ }
			}
			async function openSessionWhenReady(sessionId, signal) {
				signal?.throwIfAborted();
				sidebarStartupHandled = true;
				prefetchStoryOnSwitch(sessionId);
				await sessionListRecoveryRef.current.open(sessionId, signal);
				signal?.throwIfAborted();
				// 切过来就立刻把这一局的视图读出来。不这么做的话，按钮先拿着切换前那份
				// 视图（多半是空会话的）判定，要等它自己重试或者玩家点开「更多」——那里的
				// 菜单项一挂载就 invalidate——才恢复。等一个渲染周期，让订阅先挂上。
				window.setTimeout(function () {
					if (signal?.aborted) return;
					try { if (liveTavernView && typeof liveTavernView.invalidate === "function") liveTavernView.invalidate(sessionId); } catch (_) { /* 订阅方自己会重试 */ }
					try { if (tavernCoordination && typeof tavernCoordination.invalidate === "function") tavernCoordination.invalidate(sessionId); } catch (_) { /* 同上 */ }
				}, 80);
				// Last-opened ordering is bookkeeping, not a first-paint dependency. Defer it
				// past the opening RPC burst and native sidebar snapshot publish.
				window.setTimeout(function () {
					if (signal?.aborted) return;
					void call("markConversationOpened", { sessionId: sessionId }, { signal })
						.then(function () { if (!signal?.aborted) return refresh(["sessions"]); })
						.catch(function (error) {
							if (signal?.aborted) return;
							setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.9536c25e", { p0: String(error && error.message || error) }) : ("更新最近打开顺序失败：" + String(error && error.message || error))));
						});
				}, 450);
				setError("");
			}
			function transitionCardPath(item) {
				const cardPath = item && item.cardPath ? item.cardPath : "";
				if (!cardPath) return "";
				if (Array.isArray(cards) && cards.length > 0) {
					const matched = cards.find(function (card) { return card && card.path === cardPath; });
					if (matched && matched.hasImage === false) return "";
				}
				return cardPath;
			}
			async function openSidebarConversation(item) {
				const isMobile = narrowLayout() || Boolean(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
				const cover = typeof tavernStoryTransitionCover !== "undefined" ? tavernStoryTransitionCover : (typeof window !== "undefined" ? window.__dshStoryTransitionCover : null);
				let coverToken = 0;
				if (isMobile && item && item.sessionId && item.sessionId !== current) {
					prefetchStoryOnSwitch(item.sessionId);
					if (cover && typeof cover.begin === "function") {
						coverToken = cover.begin(item.sessionId, {
							held: false,
							kind: isPlayMode(item.mode || "story") ? "story" : "plain",
							title: historyTitle(item, summaries[item.sessionId]),
							cardPath: transitionCardPath(item),
						});
					}
				}
				if (narrowLayout() && typeof props.closeNarrowSidebar === "function") {
					props.closeNarrowSidebar();
					// Give the shell a paint before replacing the main session.
					await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
				}
				try {
					await openSavedConversation(item);
				} catch (err) {
					if (coverToken && cover && typeof cover.cancel === "function") cover.cancel(item.sessionId, coverToken);
					throw err;
				}
			}
			async function openSavedConversation(item) {
				sidebarStartupHandled = true;
				savedOpenRef.current?.abort();
				const controller = new AbortController();
				savedOpenRef.current = controller;
				const { signal } = controller;
				const play = isPlayMode(item.mode);
				const messageCount = item.preview?.messageCount ?? 0;
				const checkBeforeOpen = play && item.requestMode !== "sillytavern"
					&& messageCount <= 1 && summaries[item.sessionId]?.blank !== true;
				let openingError;
				if (checkBeforeOpen) {
					// Selecting a cold Session closes its interrupted turn. Give Tavern a
					// chance to finish the reserved opening while it is still writable.
					try { await call("ensureOpening", { sessionId: item.sessionId }, { signal }); }
					catch (error) { openingError = error; }
				}
				await openSessionWhenReady(item.sessionId, signal);
				signal?.throwIfAborted();
				if (openingError) throw openingError;
				if (summaries[item.sessionId]?.blank || play) {
					await call("ensureOpening", { sessionId: item.sessionId }, { signal });
					signal?.throwIfAborted();
					liveTavernView.invalidate(item.sessionId);
				}
			}
			// clearMain() leaves no Session for the host's blank-session entries
			// (including better-sidebar's bottom-panel toggle) to mount into.
			async function openBlankConversation() {
				try {
					const targetWorkspaceId = await playWorkspaceResolverRef.current();
					await openSessionWhenReady(await props.conversationHost.connectWorkspace(targetWorkspaceId));
				} catch (err) {
					props.sessions.clear();
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.103bd72b", { p0: String(err && err.message || err) }) : ("创建新对话失败：" + String(err && err.message || err))));
				}
			}
			function formatLinkedPlayChatBlock(reference) {
				return "<linked_play_chat>\n" + String(reference.label || (globalThis.__dshTavernT?.("sidebar.1b8e0e70") ?? "游玩记录")) + "\nref: " + String(reference.path) + (globalThis.__dshTavernT?.("sidebar.7cb20307") ?? "\n使用 tavern_read_play_chat 读取，先查看 overview。\n</linked_play_chat>");
			}
			async function finishPendingOpen(pending) {
				const beforeOpen = pending.launchId ? pendingBeforeOpenRef.current.get(pending.launchId) : null;
				if (pending.launchId) pendingBeforeOpenRef.current.delete(pending.launchId);
				if (typeof beforeOpen === "function") {
					try { await beforeOpen({ gameId: pending.sessionId }); }
					catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.7504af67") ?? "初始化插件模式对话"), error); }
				}
				if (typeof pending.title === "string" && pending.title.trim() && typeof props.renameSession === "function") {
					try { await props.renameSession(pending.sessionId, pending.title.trim()); }
					catch (_) {}
				}
				await openSessionWhenReady(pending.sessionId);
				setPendingOpen(null);
				const modeEntry = pending.targetMode === "card" && pending.task ? pluginModeByTask.get(pending.task) || null : null;
				setUiMode(modeEntry ? "task:" + modeEntry.task : groupOfMode(pending.targetMode));
				publishSessionMode(pending.sessionId, pending.targetMode);
				window.dispatchEvent(new CustomEvent("dsh-tavern-session-changed", { detail: { sessionId: pending.sessionId } }));
				if (pending.targetMode === "card") {
					if (pending.debugSource) {
						const attached = await call("attachPlayChatDebug", { targetSessionId: pending.sessionId, sourceSessionId: pending.debugSource.sourceSessionId, turn: pending.debugSource.turn });
						const reference = attached && attached.reference;
						if (!reference || !reference.path) throw new Error((globalThis.__dshTavernT?.("sidebar.ab114f4c") ?? "游玩记录关联失败，请重试"));
						pending.taskSupplement = formatLinkedPlayChatBlock(reference);
					}
					if (modeEntry) {
						const panelTabId = modeEntry.modeTab && modeEntry.modeTab.panelTabId;
						if (panelTabId && typeof props.openPluginModeTab === "function") props.openPluginModeTab(pending.sessionId, panelTabId);
						else if (narrowLayout() && typeof props.closeNarrowSidebar === "function") props.closeNarrowSidebar();
					} else {
						const targetCardPath = (pending.task === "edit" || pending.task === "mvu") && pending.card && pending.card.path ? pending.card.path : "";
						autoOpenedCardSessionRef.current = pending.sessionId + ":" + targetCardPath;
						if (targetCardPath) {
							if (typeof props.openCardLibraryTab === "function") void props.openCardLibraryTab(pending.sessionId, targetCardPath);
						} else {
							if (typeof props.openResourcesTab === "function") props.openResourcesTab(pending.sessionId);
							if (typeof props.openPresetLibraryTab === "function") props.openPresetLibraryTab(pending.sessionId);
							if (typeof props.openWorldBookLibraryTab === "function") props.openWorldBookLibraryTab(pending.sessionId);
							if (typeof props.openCardLibraryTab === "function") props.openCardLibraryTab(pending.sessionId);
						}
					}
					if (pending.task) await props.injectTaskPrompt(pending.sessionId, pending.task, pending.label, pending.card, pending.selectedResources || [], pending.taskSupplement);
					else (pending.selectedResources || []).forEach(function (resource) { props.appendMention(pending.sessionId, resource.kind, resource.path, resource.title); });
				} else if (typeof props.openConversationSettingsTab === "function") props.openConversationSettingsTab(pending.sessionId);
				if (pending.targetMode !== "card") {
                    playPrewarmRef.current.cancel();
                    const id = openingPicker && openingPicker.preparationId;
                    setOpeningPicker(null);
                    if (id) void call("releaseOpeningPreparation", { id: id }).catch(function () {});
                }
                nativeDismiss.current?.("picker", false);
                workbenchHome.current = null;
                setPicking(false); setCardEntry("");
			}
			const conversationLifecycle = createConversationLifecycleModule({
                attempts: startAttemptsRef.current,
                trace: stage => openingPerformance.begin(stage),
				archiveCurrent: archiveCurrentBlankSession,
				resolveWorkspace: async function (request) {
					if (request.kind !== "card") return playWorkspaceResolverRef.current(request, { workspaceId: request.workspaceId });
					const resourceRoot = await call("getResourceWorkspace");
					const resourceWorkspace = await props.workspaces.create({ path: resourceRoot.path });
					return resourceWorkspace.workspaceId;
				},
				connectWorkspace: function (targetWorkspaceId) { return props.conversationHost.connectWorkspace(targetWorkspaceId); },
				waitForSession: waitForSessionSummary,
				ensurePreset: ensureTavernPreset,
				createChat: createStartChatRequest({
					call, seedView: (sessionId, view) => {
						liveTavernView.seed?.(sessionId, view);
						if (typeof notifyStVirtualDomNewChat === "function") {
							notifyStVirtualDomNewChat({ sessionId: sessionId, reason: "startChat" }, { window: window, document: document });
						}
					}
				}),
				rememberPending: setPendingOpen,
				finishOpen: finishPendingOpen
			});
			// The stage's new game action uses the same entry as the card list. fresh: the chat has no player message yet
			// a card with an opening setup opens its 游戏准备 and the new game replaces this
			// never-played chat; any other card has nothing to prepare, and respond(false) lets the stage start this chat.
			const newGameFrom = React.useRef(null);
			newGameFrom.current = function (sessionId, fresh, respond) {
				const item = history.find(function (row) { return row.sessionId === sessionId; });
				if (!item || !item.cardPath || busy) return respond(false);
				if (!fresh) openPicker();
				void call("listCards").then(function (result) {
					const card = (result.cards || []).find(function (row) { return row.path === item.cardPath && !row.readError; });
					if (fresh && !(card && card.hasOpeningForm)) return respond(false);
					respond(true);
					if (fresh) { openPicker(); return preparePlayConversation(card, item); }
					if (card) return openPlayCard(card, true);
				}).catch(function (err) { respond(false); setError(String(err && err.message || err)); });
			};
			React.useEffect(function () {
				const listener = function (event) {
					const detail = event.detail || {};
					detail.handled = true;
					newGameFrom.current(detail.sessionId, detail.fresh === true, typeof detail.respond === "function" ? detail.respond : function () {});
				};
				window.addEventListener("dsh-tavern-new-game", listener);
				return function () { window.removeEventListener("dsh-tavern-new-game", listener); };
			}, []);
			// A card's opening page on the stage (card page opening:true, presets/tavern/skills/stage/references/page-contract.md「开局页」) starts the game
			// with its choice: the card's openingSetup resolved by the host (prepareOpeningPage, the 游戏准备 form's own authority),
			// then the same start as every game. The game replaces the never-played chat the page stood on, and the stage enters
			// it at its first act (no entry page).
			const stageOpeningFrom = React.useRef(null);
			stageOpeningFrom.current = async function (sessionId, choice) {
				const item = history.find(function (row) { return row.sessionId === sessionId; });
				if (!item || !item.cardPath) throw new Error((globalThis.__dshTavernT?.("sidebar.9e097146") ?? "找不到这局游戏"));
				if (busy) throw new Error((globalThis.__dshTavernT?.("sidebar.80673462") ?? "正在处理别的操作，请稍候再开始"));
				const card = ((await call("listCards")).cards || []).find(function (row) { return row.path === item.cardPath && !row.readError; });
				if (!card) throw new Error((globalThis.__dshTavernT?.("sidebar.f658032e") ?? "人物卡不存在"));
				const draft = await call("createOpeningPreparation", { path: card.path, brief: true });
				try {
					const prepared = await call("callOpeningRuntime", { id: draft.id, method: "prepareOpeningPage", args: choice });
					await newConversation(card, null, choice.openingId, prepared.playerName, prepared.input || undefined, { preparationId: draft.id, replaces: item,
						onCreated: function (created) { galHandover(); galEnter(created.sessionId, { page: "" }); } });
				} catch (error) { galHandoverEnd(); throw error; } finally { void call("releaseOpeningPreparation", { id: draft.id }).catch(function () {}); }
			};
			React.useEffect(function () {
				const listener = function (event) {
					const detail = event.detail || {};
					detail.handled = true;
					stageOpeningFrom.current(detail.sessionId, detail.choice || {}).then(detail.respond, detail.fail);
				};
				window.addEventListener("dsh-tavern-stage-opening", listener);
				return function () { window.removeEventListener("dsh-tavern-stage-opening", listener); };
			}, []);
			async function retryPendingOpen() {
				if (!pendingOpen) return;
				setBusy(true); setError("");
				try { await finishPendingOpen(pendingOpen); startAttemptsRef.current.complete(pendingOpen.sessionId); }
				catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.580fca66", { p0: String(err && err.message || err) }) : ("重新连接 Session 失败：" + String(err && err.message || err)))); }
				finally { setBusy(false); }
			}
			async function readChatImportFile(file) {
				if (file.size > 24 * 1024 * 1024) throw new Error((globalThis.__dshTavernT?.("sidebar.47969a59") ?? "聊天文件最大支持 24 MiB"));
				if (typeof file.arrayBuffer === "function") return decodeTextResource(await file.arrayBuffer());
				return await file.text();
			}
			// 多份记录共用这张人物卡，各自沿用原有称呼，预览合并成一次确认。
			async function loadChatImportPreview(card, sources) {
				setBusy(true); setError(""); setImportProgress("");
				try {
					const entries = [];
					for (const source of sources) {
						setImportProgress(sources.length > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e687333f", { p0: entries.length + 1, p1: sources.length, p2: source.fileName }) : ("正在读取 " + (entries.length + 1) + "/" + sources.length + "：" + source.fileName)) : "");
						// 一份读不了就整批停下：这一批共用人物卡，先让用户改选文件再来。
						let preview;
						try { preview = await call("previewChatImport", { cardPath: card.path, text: source.text }); }
						catch (error) { throw new Error(sources.length > 1 ? source.fileName + "：" + String(error.message || error) : String(error.message || error)); }
						entries.push({ fileName: source.fileName, text: source.text, preview: preview });
					}
					const merged = chatImportMergedPreview(entries);
					setChatImport({ cardPath: card.path, entries: entries, preview: merged, userName: merged.userName, textOnly: false });
				} catch (error) { setError(String(error.message || error)); }
				finally { setImportProgress(""); setBusy(false); }
			}
			function routeBackupImport(file) {
				if (!/\.dshtransfer$/i.test(file.name)) return false;
				setError("");
				closePicker(true);
				props.openBackupImport(current, file);
				return true;
			}
			async function previewChatImport(files) {
				const chosen = Array.prototype.slice.call(files || []);
				if (!chosen.length || !openingPicker) return;
				if (chosen.length === 1 && routeBackupImport(chosen[0])) return;
				const sources = [];
				for (const file of chosen) {
					try { sources.push({ fileName: file.name, text: await readChatImportFile(file) }); }
					catch (error) { setError((chosen.length > 1 ? file.name + "：" : "") + String(error.message || error)); return; }
				}
				await loadChatImportPreview(openingPicker.card, sources);
			}
			// From the card list: the chat names its character, so a single same-named card is opened directly.
			async function chooseSillyTavernChat(file) {
				if (!file || busy || routeBackupImport(file)) return;
				setError("");
				let text;
				try { text = await readChatImportFile(file); } catch (error) { setError(String(error.message || error)); return; }
				let characterName = "";
				const firstLine = text.replace(/^\uFEFF/, "").slice(0, text.indexOf("\n") >= 0 ? text.indexOf("\n") : text.length);
				try { characterName = String(JSON.parse(firstLine).character_name || "").trim(); } catch (error) {}
				setPendingChatImport({ text: text, fileName: file.name, characterName: characterName });
				const matches = characterName ? cards.filter(function (card) { return !card.readError && String(card.name || "").trim() === characterName; }) : [];
				if (matches.length === 1) setOpeningPicker({ card: matches[0], openings: [], importOnly: true });
			}
			React.useEffect(function () {
				if (!pendingChatImport || !openingPicker || openingPicker.preparing || busy) return;
				const pending = pendingChatImport;
				setPendingChatImport(null);
				void loadChatImportPreview(openingPicker.card, [{ text: pending.text, fileName: pending.fileName }]);
			}, [pendingChatImport, openingPicker, busy]);
			React.useEffect(function () {
				if (!saveImportMenuOpen) return;
				function outside(event) { if (!saveImportMenu.current || !saveImportMenu.current.contains(event.target)) setSaveImportMenuOpen(false); }
				function escape(event) { if (event.key === "Escape") setSaveImportMenuOpen(false); }
				document.addEventListener("pointerdown", outside, true);
				document.addEventListener("keydown", escape);
				return function () { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
			}, [saveImportMenuOpen]);
			// A save from another install becomes a new game here; the card comes with it.
			async function importGameSave(file) {
				if (busy || routeBackupImport(file)) return;
				setBusy(true); setError("");
				try {
					const hint = misplacedFileHint(file, true);
					if (hint) throw new Error(hint);
					if (file.size > 256 * 1024 * 1024) throw new Error((globalThis.__dshTavernT?.("sidebar.9cd18db1") ?? "存档文件太大（上限 256 MB）。"));
					const uploadId = await uploadTavernCardFile(file, () => {});
					const imported = await call("importGameSave", { uploadId });
					notifyDataChanged(["cards", "sessions"]);
					closePicker();
					await finishPendingOpen({ sessionId: imported.sessionId, targetMode: "story" });
				} catch (error) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a2752a74", { p0: String(error.message || error) }) : ("没能导入存档：" + String(error.message || error)))); }
				finally { setBusy(false); }
			}
			// 一份记录一个新对话。“仅导入正文”只作用于变量不兼容的那几份，其余照常恢复 MVU 状态；
			// 称呼留空时由服务端沿用每份记录自己的称呼。
			async function importConversationEntry(request, entry) {
				request = Object.assign({}, request, { textOnly: request.textOnly && Boolean(entry.preview.incompatible) });
				const key = "dsh-tavern:chat-import:" + JSON.stringify([entry.preview.digest, request.cardPath, request.userName, request.textOnly]);
				let attempt;
				try { attempt = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
				if (!attempt || !/^[a-zA-Z0-9-]{8,100}$/.test(attempt.operationId || "") || !attempt.sessionId) {
					const targetWorkspaceId = await playWorkspaceResolverRef.current();
					attempt = { operationId: window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : "op-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12), sessionId: await props.conversationHost.connectWorkspace(targetWorkspaceId) };
					localStorage.setItem(key, JSON.stringify(attempt));
				}
				await waitForSessionSummary(attempt.sessionId);
				await ensureTavernPreset(attempt.sessionId, { kind: "play" });
				const imported = await call("importChatHistory", Object.assign({}, attempt, { cardPath: request.cardPath, text: entry.text, fileName: entry.fileName, userName: request.userName, textOnly: request.textOnly }));
				localStorage.removeItem(key);
				return { sessionId: attempt.sessionId, targetMode: imported.mode || "story" };
			}
			async function importConversation() {
				if (busy || !chatImport || !openingPicker || chatImport.cardPath !== openingPicker.card.path) return;
				setBusy(true); setError(""); setImportProgress("");
				const request = { cardPath: chatImport.cardPath, userName: chatImport.userName, textOnly: chatImport.textOnly };
				const entries = chatImport.entries;
				try {
					await playPrewarmRef.current.cancel();
					const batch = await chatImportBatchRun(entries, function (entry) { return importConversationEntry(request, entry); }, function (step) {
						setImportProgress(step.total > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f0026272", { p0: step.index + 1, p1: step.total, p2: step.entry.fileName }) : ("正在导入 " + (step.index + 1) + "/" + step.total + "：" + step.entry.fileName)) : "");
					});
					setImportProgress("");
					notifyDataChanged(["sessions"]);
					const summary = chatImportBatchSummary(batch);
					// 批量导入不抢走当前视图：只有单份导入才直接打开那个对话。
					if (entries.length === 1 && batch.succeeded.length === 1) {
						const pending = batch.succeeded[0].result;
						setPendingOpen(pending);
						setChatImport(null);
						await finishPendingOpen(pending);
					} else {
						setChatImport(null);
						closePicker();
					}
					if (summary) setError(summary);
				} catch (error) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: String(error.message || error) }) : ("导入失败：" + String(error.message || error)))); }
				finally { setImportProgress(""); setBusy(false); }
			}
			// from: a start that is not the 游戏准备 page's ({preparationId, replaces, onCreated(created)}: a card's opening page on the
			// stage); its failure is thrown to the caller and the page stays where it is.
			async function newConversation(card, requestedMode, openingId, userName, initialMessage, from) {
				if (playStartInProgress.current) {
					if (from && from.preparationId) throw new Error((globalThis.__dshTavernT?.("sidebar.80673462") ?? "正在处理别的操作，请稍候再开始"));
					return;
				}
				playStartInProgress.current = true;
				const targetMode = requestedMode || (uiMode === "play" ? playModeOfCard(card) : "card");
				const startedAt = Date.now();
                const timing = openingPerformance.begin("startClick");
                let successful = false;
				const previousOpeningPicker = from || openingPicker;
                let created = null;
				const transitionOpening = previousOpeningPicker && previousOpeningPicker.openings ? previousOpeningPicker.openings.filter(function (item) { return item.id === openingId; })[0] : null;
				tavernSessionTransition.begin({ projection: transitionOpening && transitionOpening.projection, trustedCardMode: previousOpeningPicker ? previousOpeningPicker.trustedCardMode !== false : true });
				setBusy(true); setError("");
				try {
					const resolvedUserName = String(userName || "").trim();
					let preparedWorkspaceId = "";
					try {
						preparedWorkspaceId = await timing.measure("claimPrewarm", () => playPrewarmRef.current.claim(card && card.path, { sessionId: current, workspaceId: workspaceId }));
						created = await conversationLifecycle.start({ kind: "play", targetMode: targetMode, card: card, preparationId: previousOpeningPicker && previousOpeningPicker.preparationId || "", openingId: openingId || "", userName: resolvedUserName, preparedWorkspaceId: preparedWorkspaceId, workspaceId: workspaceId });
					} finally {
						// Release the script owner before /trigger waits for its MVU initialization.
						tavernSessionTransition.end();
					}
					if (from && from.onCreated) from.onCreated(created);
					if (initialMessage) {
						const playerName = liveTavernView.getSnapshot(created.sessionId).view?.playerName || resolvedUserName || previousOpeningPicker?.defaultPlayerName;
						await timing.measure("submitInitialMessage", () => props.executeSlash("/send " + substituteTavernIdentityMacros(initialMessage, { playerName, characterName: card && card.name }) + "|/trigger", created.sessionId));
					}
					// the never-played chat this game replaces (newGameFrom) goes once the new one stands
					const replaces = previousOpeningPicker && previousOpeningPicker.replaces;
					if (replaces && replaces.sessionId !== created.sessionId) {
						try { await removeChat(replaces); await refresh(["sessions"]); }
						catch (removeError) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a02340ac", { p0: String(removeError && removeError.message || removeError) }) : ("旧的空白开局没有删掉，可以在游玩历史里手动删除：" + String(removeError && removeError.message || removeError)))); }
					}
					successful = true;
					console.info("dsh-tavern: 开始游戏完成", (Date.now() - startedAt) + "ms", preparedWorkspaceId ? "工作区已就绪" : "即时创建");
				} catch (err) {
					if (!created && err && err.code === "TAVERN_PREWARM_OWNER_CHANGED") {
						const preparationIds = new Set();
						for (const picker of [previousOpeningPicker, openingPicker]) {
							const id = picker && picker.preparationId;
							if (id) preparationIds.add(id);
						}
						setOpeningPicker(null);
						if (typeof call === "function") {
							for (const id of preparationIds) void call("releaseOpeningPreparation", { id: id }).catch(function () {});
						}
					} else if (!created && !from) setOpeningPicker(previousOpeningPicker);
					setError((created ? (globalThis.__dshTavernT?.("sidebar.72cd5eba") ?? "游戏已创建，开局消息发送失败：") : String(err && err.phase || (globalThis.__dshTavernT?.("sidebar.ab35f0de") ?? "创建对话")) + (globalThis.__dshTavernT?.("common.8703d7ba") ?? "失败：")) + String(err && err.message || err));
					if (initialMessage || (from && from.preparationId)) throw err;
				}
				finally { playStartInProgress.current = false; timing.finish(successful); setBusy(false); }
			}
			// toOpening: the player asked for a new game on the stage (its title page's 新游戏 on a saved chat), so a card with an
			// opening page enters it at once instead of at its title page.
			// card.entryStart: the card's own initial entry page opens each new game and the 游戏准备 has nothing to ask (no opening
			// setup, one greeting): the game starts at that greeting at once, on the stage when it is on, else in text mode.
			// card.gameMode: the card's new game starts that game mode at once (the game's page host creates it, no lobby); with
			// the stage on it opens on the stage, which the game then takes as its lease.
			async function openPlayCard(card, toOpening) {
				if (busy) return;
				if (pendingChatImport) {
					setOpeningPicker({ card: card, openings: [], importOnly: true });
					return;
				}
				// 点中卡片就立刻给反馈：读卡、问舞台设置、预热脚本都在下面的 await 里，之前这段时间面板
				// 一动不动，看起来像点了没反应。busy 也一起举起来，避免这中间被重复点选或关掉面板。
				setOpeningCardName(card.name || (globalThis.__dshTavernT?.("common.44fd2492") ?? "这张人物卡"));
				setBusy(true);
				setError("");
				try {
					// Another page or an upload RPC may have imported this card without notifying this page.
					if (card.gameMode && !tavernUiExtensions.gameModeView(card.gameMode)) {
						await Promise.all([syncTavernPagePlugins?.({ keep: true }), tavernCardPluginScopes.load()]);
					}
					const startsItself = card.entryStart === true || (!card.hasOpeningForm && Boolean(card.gameMode)) || (card.hasOpeningForm && Boolean(card.openingPage));
					if (startsItself && await stageOpens(card)) {
						// the card's own opening page on the stage takes the place of the 游戏准备: the chat made here is the
						// never-played game the page completes (and replaces). The stage client loads only while an open session
						// needs it (none may be open yet, e.g. a fresh install): it is held until the new game is entered.
						const release = galStageHold();
						let entering = false;
						try {
							return await newConversation(card, null, undefined, undefined, undefined, { onCreated: function (created) {
								entering = true;
								whenStageAvailable(function () { release(); galEnter(created.sessionId, toOpening && card.openingPage ? { page: card.openingPage } : undefined); });
							} });
						} finally { if (!entering) release(); }
					}
					if (card.hasOpeningForm) return await preparePlayConversation(card);
					return await newConversation(card, null, undefined, undefined, undefined, {});
				} finally { setOpeningCardName(""); setBusy(false); }
			}
			// The server stage is ready and the card's 舞台模式 is effective.
			async function stageOpens(card) {
				try {
					return (await call("prepareCardStage", { path: card.path }))?.stage === true;
				} catch (error) { console.warn("dsh-tavern: 读不到舞台设置，按舞台关闭开局", error); return false; }
			}
			function whenStageAvailable(run) {
				if (galStageAvailable.get()) return run();
				const stop = galStageAvailable.subscribe(function () { if (galStageAvailable.get()) { stop(); run(); } });
			}
			// replaces: a never-played chat of this card (newGameFrom) that the game started here takes the place of.
			async function preparePlayConversation(card, replaces) {
				setBusy(true); setError("");
                const timing = typeof openingPerformance !== "undefined" ? openingPerformance.begin("preparePreview") : null;
                let successful = false;
				let preparationId = "";
				playPrewarmRef.current.begin({ key: card.path, kind: "play", sessionId: current, workspaceId: workspaceId });
				try {
					setOpeningPicker({ card, openings: [], index: 0, preparing: true, replaces: replaces || null });
					const response = await call("getCardOpenings", { previewTransport: "deferred-v1", path: card.path });
					preparationId = response.preparationId || "";
					await initializeFullOpeningTemplate(response);
					const openings = response.openings || [];
					setOpeningPicker({ card, replaces: replaces || null, preparing: false, preparationId, defaultPlayerName: response.defaultPlayerName, openings, index: 0, trustedCardMode: response.trustedCardMode !== false });
					successful = true;
				} catch (err) {
					if (preparationId) void call("releaseOpeningPreparation", { id: preparationId }).catch(function () {});
					setOpeningPicker(null); playPrewarmRef.current.cancel(); setError(String(err && err.message || err));
				}
				finally { if (timing) timing.finish(successful); setBusy(false); }
			}
			async function refreshImportedCards() {
				await refresh(["cards"]);
				notifyDataChanged(["cards"]);
			}
			async function importPickedCards(files) {
				if (!files.length || busy || cardImporting.current) return;
				cardImporting.current = true;
				setBusy(true); setError(""); setCardImportStatus((globalThis.__dshTavernT?.("common.420096b1") ?? "正在准备导入…"));
				try {
					const result = await importTavernCardSelection(files, call, { cardZip, onProgress: setCardImportStatus });
					if (result.lastPath) await refreshImportedCards();
					setCardImportStatus(result.summary);
					if (result.failures.length) setError(result.failures.join("\n"));
				} catch (error) {
					setCardImportStatus("");
					setError(String(error?.message || error));
				} finally {
					cardImporting.current = false;
					setBusy(false);
				}
			}
			async function newCardConversation(card, task, label, selectedResources, debugSource, taskSupplement, options) {
				const opts = options && typeof options === "object" ? options : {};
				const launchId = typeof opts.beforeOpen === "function" ? ("launch-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)) : "";
				if (launchId) pendingBeforeOpenRef.current.set(launchId, opts.beforeOpen);
				setBusy(true); setError("");
				try {
					const started = await conversationLifecycle.start({
						kind: "card", targetMode: "card", card: card, task: task,
						pending: {
							task: task, label: label, card: card,
							selectedResources: selectedResources || [],
							debugSource: debugSource || null,
							taskSupplement: taskSupplement || "",
							...(typeof opts.title === "string" && opts.title.trim() ? { title: opts.title.trim() } : {}),
							...(launchId ? { launchId: launchId } : {})
						}
					});
					return { gameId: String(started && started.sessionId || "") };
				} catch (err) {
					if (launchId) pendingBeforeOpenRef.current.delete(launchId);
					setError(String(err && err.phase || (globalThis.__dshTavernT?.("sidebar.ab35f0de") ?? "创建对话")) + (globalThis.__dshTavernT?.("common.8703d7ba") ?? "失败：") + String(err && err.message || err));
					throw err;
				}
				finally { setBusy(false); }
			}
			function launchPluginMode(entry) {
				if (!entry) return;
				const launcher = typeof tavernUiExtensions !== "undefined" && tavernUiExtensions && typeof tavernUiExtensions.modeLauncher === "function"
					? tavernUiExtensions.modeLauncher(entry.task)
					: null;
				const createConversation = function (options) {
					const opts = options && typeof options === "object" ? options : {};
					return newCardConversation(null, entry.task, entry.label, Array.isArray(opts.resources) ? opts.resources : [], null, "", {
						title: typeof opts.title === "string" ? opts.title : "",
						beforeOpen: typeof opts.beforeOpen === "function" ? opts.beforeOpen : null
					});
				};
				if (launcher && typeof launcher.open === "function") {
					try {
						const maybe = launcher.open({ task: entry.task, label: entry.label, createConversation: createConversation });
						if (maybe && typeof maybe.catch === "function") maybe.catch(function (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.93453c4e") ?? "插件模式启动器"), err); });
						return;
					} catch (err) {
						tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.93453c4e") ?? "插件模式启动器"), err);
					}
				}
				void createConversation().catch(function () {});
			}
			const adjustCardStyleHandler = React.useRef(null);
			adjustCardStyleHandler.current = function (event) {
				const detail = event.detail || {};
				if (busy || !detail.card || !detail.card.path) return;
				newCardConversation(detail.card, "edit", (globalThis.__dshTavernT?.("sidebar.f6b65673") ?? "调整人物卡文风"), [], null, (globalThis.__dshTavernT?.("sidebar.91deec48") ?? "我想调整这张人物卡的文风。请先询问我想改变哪些写法，再根据我的要求修改卡片。"));
			};
			React.useEffect(function () {
				function onAdjustCardStyle(event) { if (adjustCardStyleHandler.current) adjustCardStyleHandler.current(event); }
				window.addEventListener("dsh-tavern-adjust-card-style", onAdjustCardStyle);
				return function () { window.removeEventListener("dsh-tavern-adjust-card-style", onAdjustCardStyle); };
			}, []);
			function findExistingCardWorkbenches(cardPath) {
				if (!cardPath) return [];
				const matching = history.filter(function (entry) {
					if (!entry || entry.mode !== "card") return false;
					if (archivedSessions.has(entry.sessionId)) return false;
					if (entry.cardPath !== cardPath) return false;
					if (entry.task && pluginModeByTask.has(entry.task)) return false;
					return true;
				});
				return sortTavernHistoryByActivity(matching, summaries);
			}
			async function attachPlayChatToExistingWorkbench(item, picker) {
				if (!item || !picker || debugAttachBusy || busy) return;
				setDebugAttachBusy(true);
				setError("");
				try {
					const attached = await call("attachPlayChatDebug", {
						targetSessionId: item.sessionId,
						sourceSessionId: picker.sourceSessionId,
						turn: picker.turn,
						replace: true
					});
					const reference = attached && attached.reference;
					if (!reference || !reference.path) throw new Error((globalThis.__dshTavernT?.("sidebar.ab114f4c") ?? "游玩记录关联失败，请重试"));
					setDebugTargetPicker(null);
					await openSessionWhenReady(item.sessionId);
					setUiMode("card");
					publishSessionMode(item.sessionId, "card");
					window.dispatchEvent(new CustomEvent("dsh-tavern-session-changed", { detail: { sessionId: item.sessionId } }));
					if (narrowLayout() && typeof props.closeNarrowSidebar === "function") props.closeNarrowSidebar();
					if (typeof props.appendDraftBlock === "function") {
						props.appendDraftBlock(item.sessionId, formatLinkedPlayChatBlock(reference));
					}
				} catch (error) {
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.f2601c1f", { p0: String(error && error.message || error) }) : ("打开卡片调试失败：" + String(error && error.message || error))));
				} finally {
					setDebugAttachBusy(false);
				}
			}
			async function createNewDebugWorkbenchFromPicker(picker) {
				if (!picker || debugAttachBusy || busy) return;
				setDebugAttachBusy(true);
				setDebugTargetPicker(null);
				try {
					await newCardConversation(picker.target.card, "debug-play", (globalThis.__dshTavernT?.("sidebar.8abc2a65") ?? "调试游玩对话"), [], { sourceSessionId: picker.sourceSessionId, turn: picker.turn });
				} catch (_) {
					// newCardConversation already reports error
				} finally {
					setDebugAttachBusy(false);
				}
			}
			const debugPlayChatHandler = React.useRef(null);
			debugPlayChatHandler.current = function (event) {
				const detail = event && event.detail ? event.detail : {};
				Promise.resolve().then(async function () {
					const target = await call("getPlayChatDebugTarget", { sessionId: detail.sourceSessionId });
					const candidates = findExistingCardWorkbenches(target && target.card && target.card.path);
					if (candidates.length > 0) {
						setDebugTargetPicker({
							target: target,
							sourceSessionId: detail.sourceSessionId,
							turn: detail.turn,
							candidates: candidates
						});
						if (typeof detail.resolve === "function") detail.resolve();
						return;
					}
					await newCardConversation(target.card, "debug-play", (globalThis.__dshTavernT?.("sidebar.8abc2a65") ?? "调试游玩对话"), [], { sourceSessionId: detail.sourceSessionId, turn: detail.turn });
					if (typeof detail.resolve === "function") detail.resolve();
				}).catch(function (error) {
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.f2601c1f", { p0: String(error && error.message || error) }) : ("打开卡片调试失败：" + String(error && error.message || error))));
					if (typeof detail.reject === "function") detail.reject(error);
				});
			};
			React.useEffect(function () {
				function onDebugPlayChat(event) { if (debugPlayChatHandler.current) debugPlayChatHandler.current(event); }
				window.addEventListener("dsh-tavern-debug-play-chat", onDebugPlayChat);
				return function () { window.removeEventListener("dsh-tavern-debug-play-chat", onDebugPlayChat); };
			}, []);
			const editPresetHandler = React.useRef(null);
			editPresetHandler.current = function (event) {
				const detail = event && event.detail ? event.detail : {};
				if (!detail.path) return;
				newCardConversation(null, "preset", (globalThis.__dshTavernT?.("sidebar.9e7d8ca7") ?? "修改预设"), [{ kind: "preset", path: detail.path, title: detail.title || detail.path }]);
			};
			React.useEffect(function () {
				function onEditPreset(event) { if (editPresetHandler.current) editPresetHandler.current(event); }
				window.addEventListener("dsh-tavern-edit-preset", onEditPreset);
				return function () { window.removeEventListener("dsh-tavern-edit-preset", onEditPreset); };
			}, []);
			const paperWidgetDesignHandler = React.useRef(null);
			paperWidgetDesignHandler.current = function (event) {
				const detail = event && event.detail ? event.detail : {};
				newCardConversation(null, "paper-widget", "纸上剧场小组件设计", [], null, String(detail.promptText || ""), { title: String(detail.title || "小组件设计") });
			};
			React.useEffect(function () {
				function onPaperWidgetDesign(event) { if (paperWidgetDesignHandler.current) paperWidgetDesignHandler.current(event); }
				window.addEventListener("dsh-tavern-paper-widget-design", onPaperWidgetDesign);
				return function () { window.removeEventListener("dsh-tavern-paper-widget-design", onPaperWidgetDesign); };
			}, []);
			function formatTime(ts) {
				if (!ts) return "";
				const d = new Date(ts); return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
			}
			// a play save shows its own name, or its start time when unnamed;
			// the card name is already the group heading and the conversation title.
			function playCreatedAt(item) {
				const stored = Number(item.createdAt);
				if (stored > 0) return stored;
				const match = /^chat-([0-9a-z]+)-/.exec(String(item.chatId || ""));
				const parsed = match ? parseInt(match[1], 36) : 0;
				return parsed > 0 ? parsed : Number(item.updatedAt) || 0;
			}
			function historyTitle(item, summary) {
				if (item.title) return item.title;
				if (isPlayMode(item.mode || "story")) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.5893d2c1", { p0: formatTime(playCreatedAt(item)) }) : (formatTime(playCreatedAt(item)) + " 开局"));
				if (summary && summary.displayTitle) return summary.displayTitle;
				const modeEntry = item.task ? pluginModeByTask.get(item.task) : null;
				if (modeEntry) return formatTime(playCreatedAt(item)) + " " + modeEntry.modeTab.emptyNoun;
				return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话"));
			}
			async function switchMode(nextMode, showPanel) {
				cancelPendingNew();
				setUiMode(nextMode); setPicking(false); setMenuSession(null);
				// Back to the conversation last used in that mode, not the newest created (#220).
				const first = unarchivedHistory.filter(function (item) {
					if (tavernSessionUiMode(item, pluginModeByTask) !== nextMode) return false;
					if (nextMode !== "play") return true;
					return item.requestMode !== "sillytavern";
				}).reduce(function (best, item) { return !best || tavernHistoryActivity(item, summaries) > tavernHistoryActivity(best, summaries) ? item : best; }, null);
				if (first) {
					try { await openSavedConversation(first); }
					catch (err) { if (err?.name !== "AbortError") setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1f9aabb", { p0: String(err && err.message || err) }) : ("打开 Session 失败：" + String(err && err.message || err)))); }
				}
				else if (nextMode.startsWith("task:")) {
					const targetEntry = pluginModeTabs.find(function (entry) { return "task:" + entry.task === nextMode; }) || null;
					const hasLauncher = targetEntry && typeof tavernUiExtensions !== "undefined" && tavernUiExtensions && typeof tavernUiExtensions.modeLauncher === "function" && tavernUiExtensions.modeLauncher(targetEntry.task);
					if (hasLauncher) { showPanel?.("plugin"); launchPluginMode(targetEntry); }
					return;
				}
				else { showPanel?.("picker"); openPicker(); }
			}
			// 页面一打开常常落在 DSH 刚新建的空会话上：那里没有存档，getSession 只会
			// 回 {view:null, emptyReason:'no-session'}，按钮也就无从谈起「重新生成正文」。
			// 只在首屏、且不在新建/待打开流程里时，直接打开最近游玩的那一局。
			React.useEffect(function () {
				if (sidebarStartupHandled) return;
				if (!unarchivedHistory.length || !current) return;
				if (busy || picking || pendingOpen) return;
				if (history.some(function (item) { return item.sessionId === current; })) { sidebarStartupHandled = true; return; }
				const fallback = unarchivedHistory.reduce(function (best, item) {
					if (groupOfMode(item.mode) !== "play" || item.requestMode === "sillytavern") return best;
					return !best || tavernHistoryActivity(item, summaries) > tavernHistoryActivity(best, summaries) ? item : best;
				}, null);
				if (!fallback) return;
				const cancel = afterInitialSessionOpen(props.sessions, current, () => {
					openSavedConversation(fallback).catch(function (err) { if (err?.name !== "AbortError") setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.cc7f4261", { p0: String(err && err.message || err) }) : ("打开上一局失败：" + String(err && err.message || err)))); });
				});
				if (cancel) prefetchStoryOnSwitch(fallback.sessionId);
				return cancel;
			}, [history, unarchivedHistory, current, busy, picking, pendingOpen]);

			async function switchToPlay(showPanel) {
				cancelPendingNew();
				setUiMode("play"); setPicking(false); setMenuSession(null); setBusy(true); setError("");
                if (openingPicker) {
                    showPanel?.("picker"); setPicking(true); setBusy(false); return;
                }
				try {
					const target = unarchivedHistory.find(function (item) {
						return isPlayMode(item.mode) && item.requestMode !== "sillytavern";
					});
					if (!target) { showPanel?.("picker"); props.sessions.clear(); openPicker(); return; }
					if (target.sessionId !== current) await openSavedConversation(target);
				} catch (err) { if (err?.name !== "AbortError") setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.70abc4f1", { p0: String(err && err.message || err) }) : ("切换对话列表失败：" + String(err && err.message || err)))); }
				finally { setBusy(false); }
			}
            async function rescueConversation(item) {
                if (busy || !await askConfirm((globalThis.__dshTavernT?.("sidebar.2ee72b34") ?? "存档救援：仅在旧对话无法继续使用时操作。\n\n迁移玩家输入和剧情正文，并携带最后可用的 MVU 快照继续更新状态。快照可能落后于正文，迁移后请核对数值；MVU 卡缺少有效快照时会停止救援。新对话按故事模式继续，不恢复旧剧本进度。导入的历史不能回退；重新生成只重写最后一楼正文，生成后那一楼即属于新对话。原存档保留。\n\n确定迁移剧情到新对话？"))) return false;
                setBusy(true); setError(""); setMenuSession(null);
                const key = "dsh-tavern:rescue:" + item.chatId;
                try {
                    await playPrewarmRef.current.cancel();
                    let attempt;
                    try { attempt = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
                    if (!attempt || !/^[a-zA-Z0-9-]{8,100}$/.test(attempt.operationId || "") || !attempt.sessionId) {
                        const workspaceId = await playWorkspaceResolverRef.current();
                        attempt = { operationId: window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : "op-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12), sessionId: await props.conversationHost.connectWorkspace(workspaceId) };
                        localStorage.setItem(key, JSON.stringify(attempt));
                    }
                    await waitForSessionSummary(attempt.sessionId);
                    await ensureTavernPreset(attempt.sessionId, { kind: "play" });
                    const result = await call("rescueChatHistory", { ...attempt, sourceChatId: item.chatId });
                    const pending = { sessionId: result.sessionId, targetMode: result.mode || "story" };
                    setPendingOpen(pending); localStorage.removeItem(key);
                    await finishPendingOpen(pending);
                } catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1c86c726", { p0: String(err.message || err) }) : ("存档救援未完成，旧存档未修改：" + String(err.message || err)))); }
                finally { setBusy(false); }
            }
			async function renameConversation(item, currentTitle) {
				setMenuSession(null);
				const play = isPlayMode(item.mode || "story");
				const title = play
					? await askTavernText({ title: (globalThis.__dshTavernT?.("sidebar.ae2f8a8b") ?? "重命名存档"), initialValue: item.title || "", placeholder: (globalThis.__dshTavernT?.("sidebar.399bdd1c") ?? "留空则显示开局时间"), allowEmpty: true, maxLength: 80 })
					: await askTavernText({ title: (globalThis.__dshTavernT?.("sidebar.23543b7d") ?? "重命名对话"), initialValue: currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话")), maxLength: 80 });
				if (title === null || title === (play ? item.title || "" : currentTitle)) return;
				setBusy(true); setError("");
				try { await saveConversationTitle(item, title); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function saveConversationTitle(item, title) {
				const rename = isPlayMode(item.mode || "story") ? props.renameChat : props.renameSession;
				await rename(item.sessionId, title);
				await refresh(["sessions"]);
			}
			async function saveConversationFavorite(item, favorite) {
				if (typeof props.favoriteChat === "function") await props.favoriteChat(item.sessionId, favorite);
				else await call("setConversationFavorite", { sessionId: item.sessionId, favorite });
				await refresh(["sessions"]);
			}
			async function toggleConversationFavorite(item) {
				setMenuSession(null); setBusy(true); setError("");
				try { await saveConversationFavorite(item, !item.favorite); } catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function changeConversationArchive(item, archive) {
				setMenuSession(null); setBusy(true); setError("");
				try {
					if (archive) {
						try {
							await props.archiveSession(item.sessionId);
						} catch (archiveErr) {
							if (!isActiveTavernSessionError(archiveErr)) throw archiveErr;
							const resolvedTitle = typeof historyTitle === "function" ? historyTitle(item, typeof summaries === "object" && summaries ? summaries[item.sessionId] : null) : "";
							const label = tavernChatArchiveLabel(item, resolvedTitle);
							const accepted = await askConfirm(
								(globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.7dd5c1c0", { p0: label }) : ("对话“" + label + "”仍有运行中的任务。确认后会停止当前活动并仅归档该对话，Tavern 存档会完整保留，之后可随时恢复。")),
								{
									title: (globalThis.__dshTavernT?.("sidebar.f6f72458") ?? "停止运行中的任务并归档？"),
									confirmText: (globalThis.__dshTavernT?.("sidebar.2ec8fb33") ?? "停止并归档")
								}
							);
							if (!accepted) return;
							await props.archiveSession(item.sessionId, { stopActivity: true });
						}
						await leaveUnavailableConversation([item.sessionId]);
					} else {
						await props.workspaces.unarchiveSession(item.sessionId);
					}
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function removeChat(item) {
				const outcome = await deleteTavernChats([item], props.archiveSession);
				await leaveUnavailableConversation(outcome.unavailableSessionIds, true, outcome.reboundSessions);
				if (outcome.failures.length) throw new Error(outcome.failures[0].error);
			}
			async function deleteConversation(item, currentTitle) {
				setMenuSession(null);
				if (!await askConfirm((globalThis.__dshTavernT?.("sidebar.c745c1af") ?? "将永久删除所选对话的酒馆存档、插件数据和媒体。人物卡和世界书会保留。"), { title: (globalThis.__dshTavernT?.("sidebar.ddfd25db") ?? "彻底删除对话“") + (currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话"))) + "”？", confirmText: (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"), danger: true })) return false;
				setBusy(true); setError("");
				try {
					await removeChat(item);
				} catch (err) { setError(String(err && err.message || err)); }
				// Deleting a chat never touches cards, so reload only the history list; a failed
				// deletion reloads it too, or the row would stay listed as it was before.
				finally { await refresh(["sessions"]); setBusy(false); }
			}
			async function forkConversation(item, currentTitle, turn, target) {
				setMenuSession(null);
				setBusy(true); setError("");
				let targetSessionId = "";
				let forkCreated = false;
				try {
					const direct = Number.isSafeInteger(target && target.messageIndex);
					const plan = await call("prepareConversationFork", direct
						? { chatId: item.chatId, sessionId: item.sessionId, messageIndex: target.messageIndex, revision: target.revision, messageUid: target.messageUid }
						: { chatId: item.chatId, sessionId: item.sessionId, turn: Number(turn) || 0 });
					if (plan.storyDirect) {
						const targetWorkspaceId = await playWorkspaceResolverRef.current();
						targetSessionId = await props.conversationHost.connectWorkspace(targetWorkspaceId);
						await ensureTavernPreset(targetSessionId, {});
					} else targetSessionId = await props.conversationHost.forkSession(item.sessionId, plan.atSeq);
					await call("forkChat", {
						chatId: item.chatId,
						sessionId: item.sessionId,
						targetSessionId: targetSessionId,
						turn: plan.turn, sourceRevision: plan.sourceRevision, atSeq: plan.atSeq,
						messageIndex: plan.messageIndex, messageUid: plan.messageUid
					});
					forkCreated = true;
					const defaultSuffix = globalThis.__dshTavernT?.("sidebar.5e538167") ?? " · 分支";
					const customSuffix = target && typeof target.titleSuffix === "string" && target.titleSuffix ? target.titleSuffix : "";
					const rawTitle = currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话"));
					const forkTitle = customSuffix
						? rawTitle + customSuffix
						: (() => {
							const escaped = defaultSuffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
							const repeatedRe = new RegExp("(?:" + escaped + "(?:\\s*\\d+)?)+$");
							const base = rawTitle.replace(repeatedRe, "").trim() || rawTitle;
							const existing = new Set(Object.values(summaries || {}).map(s => String(s && s.displayTitle || "").trim()).filter(Boolean));
							existing.add(rawTitle.trim());
							let candidate = base + defaultSuffix;
							if (!existing.has(candidate)) return candidate;
							for (let n = 2; n < 1000; n++) {
								candidate = base + defaultSuffix + " " + n;
								if (!existing.has(candidate)) return candidate;
							}
							return base + defaultSuffix + " " + Date.now();
						})();
					try { await (isPlayMode(item.mode || "story") ? props.renameChat : props.renameSession)(targetSessionId, forkTitle); }
					catch (renameError) { console.warn("dsh-tavern: 分叉已创建，但自动命名失败", renameError); }
					const pending = { sessionId: targetSessionId, targetMode: item.mode };
					setPendingOpen(pending);
					await finishPendingOpen(pending);
					return targetSessionId;
				} catch (err) {
					if (targetSessionId && !forkCreated) {
						try { await props.archiveSession(targetSessionId); }
						catch (archiveError) { if (!isMissingSessionArchiveError(archiveError)) console.warn("dsh-tavern: 清理分叉目标 Session 失败", archiveError); }
					}
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1a77774d", { p0: String(err && err.message || err) }) : ("分叉对话失败：" + String(err && err.message || err))));
					throw err;
				} finally { setBusy(false); }
			}
			React.useEffect(function () {
				return tavernConversationForkRequests.bind(function (request) {
					if (busy) throw new Error((globalThis.__dshTavernT?.("sidebar.86909293") ?? "当前有其他操作正在进行，请稍后再分叉"));
					const item = history.find(function (entry) { return entry.sessionId === request.sessionId && isPlayMode(entry.mode); });
					if (!item) throw new Error((globalThis.__dshTavernT?.("sidebar.86acc9ae") ?? "找不到当前游玩存档"));
					return forkConversation(item, historyTitle(item, summaries[item.sessionId]), request.turn, request);
				});
			}, [history, summaries, busy]);
			// the host titles a session after its first message (Tavern's internal
			// opening prompt). Play saves show the card name in the conversation header instead.
			const hostTitleSynced = React.useRef(new Set());
			const currentHostTitle = current && summaries[current] ? String(summaries[current].title || "") : null;
			React.useEffect(function () {
				if (!current || currentHostTitle === null || typeof props.syncHostTitle !== "function") return;
				const item = history.find(function (entry) { return entry.sessionId === current; });
				if (!item || !isPlayMode(item.mode || "story") || !item.cardName || currentHostTitle === item.cardName) return;
				const key = current + "\n" + currentHostTitle;
				if (hostTitleSynced.current.has(key)) return;
				hostTitleSynced.current.add(key);
				props.syncHostTitle(current, item.cardName).catch(function (error) { console.warn("dsh-tavern: 同步会话标题失败", error); });
			}, [current, currentHostTitle, history]);
			const h = React.createElement;
			const sidebarIcon = function (name, size, fallback) {
				const Icon = typeof DshUi !== "undefined" && DshUi && DshUi[name];
				return typeof Icon === "function" ? h(Icon, { size: size }) : fallback;
			};
			function newFromCollapsedSidebar() {
				const sessionId = workbenchSession.current.id;
				const opener = newBtnTextRef.current?.closest("button");
				if (uiMode === "card") {
					pickerOpener.current = opener;
					if (picking) {
						setMenuSession(null);
						setCardEntry("");
						setMoreWorkbenchTasksOpen(false);
						setError("");
						setCardImportStatus("");
					}
				}
				props.toggleSidebar();
				cancelPendingNew();
				pendingExpandRef.current = true;
				pendingNewRef.current = window.setTimeout(function () {
					pendingNewRef.current = null;
					pendingExpandRef.current = false;
					if (activePluginMode) launchPluginMode(activePluginMode);
					else if (workbenchSession.current.open) loadPickerCards();
					else if (workbenchSession.current.id === sessionId) openPicker(opener);
				}, 180);
			}
			const collapsedSidebar = collapsed ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-sidebar collapsed" },
					h("button", { className: "dsh-tavern-side-icon", title: (globalThis.__dshTavernT?.("sidebar.0001c0fa") ?? "新建对话（跟随当前模式）"), onClick: newFromCollapsedSidebar }, sidebarIcon("IconNewChatOutlineRegular", 18, "＋"))
				)
			) : null;
			const activeHistory = React.useMemo(function () {
				return unarchivedHistory.filter(function (item) { return tavernSessionUiMode(item, pluginModeByTask) === uiMode && (uiMode !== "play" || item.requestMode !== "sillytavern"); });
			}, [unarchivedHistory, uiMode, pluginModeByTask]);
			const archivedHistory = React.useMemo(function () {
				return listedHistory.filter(function (item) { return archivedSessions.has(item.sessionId) && tavernSessionUiMode(item, pluginModeByTask) === uiMode && (uiMode !== "play" || item.requestMode !== "sillytavern"); });
			}, [listedHistory, archivedSessions, uiMode, pluginModeByTask]);
			// 最新回复序下整张列表按活动重排；创建序保持注册表的固定位置。
			const orderedActiveHistory = React.useMemo(function () {
				return orderTavernHistory(activeHistory, summaries, historyOrder);
			}, [activeHistory, summaries, historyOrder]);
			const orderedArchivedHistory = React.useMemo(function () {
				return orderTavernHistory(archivedHistory, summaries, historyOrder);
			}, [archivedHistory, summaries, historyOrder]);
			const groupedActiveHistory = React.useMemo(function () {
				return uiMode === "play" ? groupTavernHistory(orderedActiveHistory, summaries, historyOrder) : [];
			}, [uiMode, orderedActiveHistory, summaries, historyOrder]);
			async function leaveUnavailableConversation(sessionIds, showPicker, reboundSessions) {
				// A deletion can take long enough for the host to switch views on its own.
				const openSession = tavernMainSessionId(props.sessions);
				const activeSession = openSession || current;
				if (!sessionIds.includes(activeSession)) return;
				if (openSession) props.sessions.clear();
				const reboundSessionId = reboundSessions && typeof reboundSessions === "object" && Object.prototype.hasOwnProperty.call(reboundSessions, activeSession)
					? reboundSessions[activeSession]
					: "";
				if (typeof reboundSessionId === "string" && reboundSessionId && !sessionIds.includes(reboundSessionId)) {
					await openSessionWhenReady(reboundSessionId);
					return;
				}
				const removing = tavernChatRemovals.getSnapshot();
				const next = activeHistory.find(item => !sessionIds.includes(item.sessionId) && !removing.has(item.chatId));
				if (next) await openSessionWhenReady(next.sessionId);
				else {
					await openBlankConversation();
				if (showPicker && (typeof activePluginMode === "undefined" || !activePluginMode)) openPicker();
				}
			}
			unavailableSessionsHandler.current = function (sessionIds, reboundSessions) {
				void leaveUnavailableConversation(sessionIds, true, reboundSessions).catch(err => setError(String(err && err.message || err)));
			};
			// The host writes a reply (or a workbench task) through the native chat, so `sessionStatus` knows a
			// conversation is generating. The Tavern sidebar replaced the host's session tree, so this row is the
			// only place that can carry the 「生成中」 mark the host's StateDot used to show.
			function sessionGenerating(sessionId) {
				const live = liveStatus && typeof liveStatus.get === "function" ? liveStatus.get(sessionId) : null;
				return !!(live && live.running);
			}
			// The host acknowledges a reply only in the open, focused main view. Neither a
			// preview nor an attempted switch should clear it. Include rows outside the DOM window.
			const unread = React.useMemo(() => {
				const items = activeHistory.filter(item => {
					const status = liveStatus.get(item.sessionId);
					return status?.completionUnread && !status.running && !status.completionFailed;
				});
			return new Map(sortTavernHistoryByActivity(items, summaries).map(item => {
				const status = liveStatus.get(item.sessionId);
				const unreadCount = Math.max(status?.manualUnread ? 1 : 0, Number(status?.completedTurn || 0) - Number(status?.readTurn || 0));
				const recentReplies = Array.isArray(item.preview?.replies) ? item.preview.replies.slice(0, 2) : [];
				return [item.sessionId, { ...item, unreadCount: unreadCount || 1, recentReplies }];
			}));
			}, [activeHistory, summaries, liveStatus]);
			const unreadLabel = globalThis.__dshTavernT?.("sidebar.unreadReplies") ?? "未读回复";
			const replyBadge = globalThis.__dshTavernT?.("sidebar.newReply") ?? "新回复";
			function unreadTitle(item) {
				return compactTavernHistoryTitle(historyTitle(item, summaries[item.sessionId]), item.cardName);
			}
			function unreadGroupLabel(items) {
				if (!unread.size) return "";
				const count = items.reduce((n, item) => n + Number(unread.has(item.sessionId)), 0);
				return count ? (globalThis.__dshTavernT?.("sidebar.unreadCount", { count, total: items.length }) ?? count + "/" + items.length + " 未读") : "";
			}
			async function openHistoryItem(item) {
				setMenuSession(null);
				try { await openSidebarConversation(item); }
				catch (err) { if (err?.name !== "AbortError") setError(String(err && err.message || err)); }
			}
			// 先展示索引里已有的预览，旧数据在后台补齐后就地替换。
			function historyPreview(item, summary) {
				return formatTavernHistoryPreview(item && item.preview !== undefined ? item.preview : (summary && summary.preview));
			}
			function togglePreview(item) {
				setMenuSession(null);
				setExpandedPreviews(function (previous) {
					const next = Object.assign({}, previous);
					if (previous[item.sessionId] === true) delete next[item.sessionId];
					else next[item.sessionId] = true;
					return next;
				});
			}
			function renderHistoryRow(item, groupName) {
				const play = isPlayMode(item.mode || "story");
				const archived = archivedSessions.has(item.sessionId);
				const summary = summaries[item.sessionId];
				// 分组标题已经是角色名，行内再重复一遍只会挤掉真正有区分度的尾部。
				const title = groupName ? compactTavernHistoryTitle(historyTitle(item, summary), groupName) : historyTitle(item, summary);
				const generating = sessionGenerating(item.sessionId);
				const preview = historyPreview(item, summary);
				const expanded = preview.hasPreview && expandedPreviews[item.sessionId] === true;
				const stamp = tavernHistoryStamp(item, summary, summaries, historyOrder);
				const stampIsInTitle = !item.title && play && Boolean(formatTime(stamp)) && title.indexOf(formatTime(stamp)) >= 0;
				const menuOpen = menuSession === item.sessionId;
				return h("div", { key: item.sessionId, ref: menuOpen ? historyMenu.root : undefined, onKeyDown: menuOpen ? historyMenu.keys : undefined,
					"data-native-session": item.sessionId, className: "dsh-tavern-side-row" + (current === item.sessionId ? " active" : "") + (generating ? " is-generating" : "") + (preview.hasPreview ? " has-preview" : "") },
					h("button", { className: "dsh-tavern-side-row-main", "aria-current": desktop && current === item.sessionId ? "page" : undefined, disabled: busy, title: preview.hasPreview && !expanded ? preview.detailText : undefined, onClick: function () {
						if (archived) { setMenuSession(menuOpen ? null : item.sessionId); return; }
						return openHistoryItem(item);
					} },
						h("div", { className: "dsh-tavern-side-row-name" },
							generating ? h("span", { className: "dsh-tavern-side-row-spinner", role: "status", "aria-label": (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成") }, h(Spinner, {})) : null,
							h("span", { className: "dsh-tavern-side-row-title" }, title),
							unread.has(item.sessionId) ? h("span", { className: "dsh-tavern-unread-badge" }, replyBadge) : null),
						preview.hasPreview ? h("div", { className: "dsh-tavern-side-row-preview" + (expanded ? " expanded" : ""), "aria-hidden": "true" }, preview.detailText) : null,
						!play || expanded ? h("div", { className: "dsh-tavern-side-row-meta" },
							h("span", null, item.mode === "card" ? (item.cardPath ? ((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.fe245297", { p0: item.cardName }) : ("已创建：" + item.cardName))) : (globalThis.__dshTavernT?.("sidebar.b35e0604") ?? "尚未创建正式人物卡")) : modeLabel(item.mode || "story")),
							preview.hasPreview || preview.messageCount ? h("span", { className: "dsh-tavern-side-row-turns" }, preview.floorBadge) : null,
							// 自动标题本身就是「11/7 20:25 开局」，再重复一次时间只是占宽度。
							generating || !stampIsInTitle ? h("span", null, generating ? (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中") : formatTime(stamp)) : null) : null),
					preview.hasPreview ? h("button", { type: "button", className: "dsh-tavern-side-row-expand", title: expanded ? (globalThis.__dshTavernT?.("sidebar.f629e49d") ?? "收起预览") : (globalThis.__dshTavernT?.("sidebar.41422281") ?? "展开预览"), "aria-label": (expanded ? (globalThis.__dshTavernT?.("sidebar.29d5dd53") ?? "收起预览：") : (globalThis.__dshTavernT?.("sidebar.4fd8a183") ?? "展开预览：")) + title, "aria-expanded": expanded ? "true" : "false", onClick: function (event) { event.stopPropagation(); togglePreview(item); } }, h("span", { className: "dsh-tavern-side-row-expand-icon", "aria-hidden": "true" }, sidebarIcon("IconChevronDownOutlineRegular", 12, "▾"))) : null,
					h("button", { type: "button", ref: menuOpen ? historyMenu.trigger : undefined, className: "dsh-tavern-side-row-more", title: (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作"), "aria-label": (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
						onClick: () => setMenuSession(menuOpen ? null : item.sessionId) }, sidebarIcon("IconEllipsisOutlineRegular", 16, "⋯")),
					menuOpen ? historyMenu.layer({ className: "fork-inline-pop dsh-tavern-side-row-menu", role: "menu", "aria-label": (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作"), onKeyDown: inlineMenuKeys },
						!archived ? h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => renameConversation(item, title) }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")) : null,
						!archived && isPlayMode(item.mode || "story") ? h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => { setMenuSession(null); void rescueConversation(item); } }, (globalThis.__dshTavernT?.("sidebar.67a00f61") ?? "存档救援")) : null,
						h("button", { type: "button", role: "menuitem", className: "danger", disabled: busy, onClick: () => deleteConversation(item, title) }, (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"))
					) : null
				);
			}
			// 游玩历史里卡名菜单的「新建游戏」：和人物卡列表里点这张卡是同一个入口（openPlayCard）。
			function newPlayFromGroup(group) {
				if (busy || !group.path) return;
				openPicker();
				void call("listCards").then(function (result) {
					const card = (result.cards || []).find(function (row) { return row.path === group.path && !row.readError; });
					if (!card) { setError((globalThis.__dshTavernT?.("sidebar.237a2507") ?? "找不到这张人物卡，可能已被删除或移动")); return; }
					return openPlayCard(card);
				}).catch(function (err) { setError(String(err && err.message || err)); });
			}
			// 人物卡库's card page reaches two entries of this list by window events (detail.path): its cover ▶ is 新建游戏
			// (dsh-tavern-play-card) and its ⋯ › 管理存档… is the 存档管理 filtered to the card (dsh-tavern-manage-saves).
			const cardEntryRef = React.useRef(null);
			cardEntryRef.current = { play: newPlayFromGroup, manage: function (path) { openHistoryManager(); setManagerCardFilter(tavernHistoryCardKey({ cardPath: path })); } };
			React.useEffect(function () {
				function onPlayCard(event) { const path = event.detail && event.detail.path; if (path) cardEntryRef.current.play({ path: path }); }
				function onManageSaves(event) { const path = event.detail && event.detail.path; if (path) cardEntryRef.current.manage(path); }
				window.addEventListener("dsh-tavern-play-card", onPlayCard);
				window.addEventListener("dsh-tavern-manage-saves", onManageSaves);
				return function () { window.removeEventListener("dsh-tavern-play-card", onPlayCard); window.removeEventListener("dsh-tavern-manage-saves", onManageSaves); };
			}, []);
			function renderHistoryGroup(group, expanded, toggle, limit = historyWindow) {
				const reminder = expanded ? "" : unreadGroupLabel(group.items);
				return h("section", { key: group.key, className: "dsh-tavern-history-group" },
					h(HistoryGroupHead, { group, expanded, desktop, busy,
						onToggle: function () { toggle(); setMenuSession(null); },
						onNewPlay: function () { newPlayFromGroup(group); },
						onManage: function () { openHistoryManager(); setManagerCardFilter(group.key); }
					}, h("span", { className: "dsh-tavern-history-group-chevron", "aria-hidden": true }, sidebarIcon("IconChevronRightOutlineRegular", 14, "▸")),
						// A collapsed group hides its rows, so its head carries the same mark when one of them generates.
						group.items.some(function (item) { return sessionGenerating(item.sessionId); }) ? h("span", { className: "dsh-tavern-history-group-spinner", role: "status", "aria-label": (globalThis.__dshTavernT?.("sidebar.fde439fe") ?? "有对话正在生成") }, h(Spinner, {})) : null,
						h("span", { className: "dsh-tavern-history-group-name" }, group.name),
						h("span", { className: "dsh-tavern-history-group-count" + (reminder ? " is-unread" : "") }, reminder || group.items.length)),
					
					expanded ? h("div", { className: "dsh-tavern-history-group-items" }, group.items.slice(0, limit).map(function (item) { return renderHistoryRow(item, group.name); })) : null);
			}
			const archiveHistoryGroup = { key: "archived", name: (globalThis.__dshTavernT?.("sidebar.5cfbea2b") ?? "已归档"), items: orderedArchivedHistory };
			function matchesHistory(item, query, status) {
				if (status === "opening" || status === "dialogue" || query) {
					const preview = historyPreview(item, summaries[item.sessionId]);
					if (status === "opening" && !preview.isOpeningOnly) return false;
					if (status === "dialogue" && !(preview.turnCount > 0)) return false;
					if (query) return [historyTitle(item, summaries[item.sessionId]), item.cardName, preview.searchText].filter(Boolean).join("\n").toLowerCase().includes(query);
				}
				return true;
			}
			// Keep the normal directory (including the native drawer) untouched.
			// Cap the entire result set, even if the query matches hundreds of cards.
			const results = React.useMemo(() => {
				if (!directory.needle) return null;
				const groups = uiMode === "play" ? groupedActiveHistory : [{ items: orderedActiveHistory }];
				return [...groups, archiveHistoryGroup].map(group => ({
					...group, items: group.items.filter(item => matchesHistory(item, directory.needle))
				})).filter(group => group.items.length);
			}, [directory.needle, uiMode, orderedActiveHistory, groupedActiveHistory, orderedArchivedHistory, summaries, pluginModeByTask]);
			function renderSearchResults() {
				if (!results.length) return h(EmptyState, { query: directory.search.query, onClear: directory.clear, compact: true });
				let left = directory.search.limit;
				const found = [];
				for (const group of results) {
					if (left <= 0) break;
					const expanded = !directory.search.folded.has(group.key);
					if (group.key) found.push(renderHistoryGroup(group, expanded, () => directory.fold(group.key), left));
					else for (const item of group.items.slice(0, left)) found.push(renderHistoryRow(item, ""));
					left -= expanded ? group.items.length : 1;
				}
				return found;
			}
			// 窗口上限：当前模式下最多要渲染多少行，决定还要不要继续追加。
			// 分组模式按「最大一组」算，因为每组共用同一个窗口。
			const historyCeiling = collapsed ? 0 : results ? results.reduce((total, group) =>
				total + (directory.search.folded.has(group.key) ? 1 : group.items.length), 0) : Math.max(
				uiMode !== "play" ? orderedActiveHistory.length : groupedActiveHistory.reduce(function (max, group) { return Math.max(max, group.items.length); }, 0),
				archiveExpanded ? orderedArchivedHistory.length : 0);
			// 滚到窗口底部就把窗口拉大一屏；行按屏追加，不会再有整表排版压在展开动画上。
			const visibleLimit = results ? directory.search.limit : historyWindow;
			function growHistoryWindow() {
				if (visibleLimit >= historyCeiling) return;
				if (results) return directory.grow();
				setHistoryWindow(function (previous) { return Math.min(historyCeiling, previous + SIDE_HISTORY_WINDOW_STEP); });
			}
			useTavernNativeDrawer({
				current, busy, collapsed, sideList: sideListRef, growHistoryWindow,
				hasMoreHistory: () => archiveExpanded && orderedArchivedHistory.length > historyWindow ||
					(uiMode === "play" ? groupedActiveHistory.some(group => historyGroupState[group.key] && group.items.length > historyWindow) : orderedActiveHistory.length > historyWindow),
				history: orderedActiveHistory,
				unread, unreadLabel, replyBadge, unreadGroupLabel, unreadTitle,
				archived: archiveExpanded ? orderedArchivedHistory : [],
				nativeDismiss,
				manage: openHistoryManager,
				closePanel: kind => {
					if (kind === "manage") closeHistoryManager();
					if (kind === "picker") closePicker();
				},
				changeMode: (mode, showPanel) => {
					if (mode === "play") return switchToPlay(showPanel);
					if (mode === "card" || pluginModeTabs.some(entry => "task:" + entry.task === mode)) return switchMode(mode, showPanel);
					throw Error("Unknown mode");
				},
				groups: groupedActiveHistory,
				title: item => historyTitle(item, summaries[item.sessionId]),
				create: () => activePluginMode ? launchPluginMode(activePluginMode) : openPicker(),
				pluginMode: !!activePluginMode,
				select: openSavedConversation,
				prefetch: prefetchStoryOnSwitch,
				resolveCardPath: transitionCardPath,
				onError: err => setError(String(err && err.message || err)),
				// Read the synchronous workspace selection, including a replaceMain
				// that has not yet reached the sidebar's next React commit.
				currentSession: () => props.sessions.current,
				play: uiMode === "play",
				rename: saveConversationTitle,
				rescue: rescueConversation,
				deleteConversation,
				favorite: saveConversationFavorite
			});
			function onSideListScroll(event) {
				const el = event && event.currentTarget;
				if (!el) return;
				if (menuSession) setMenuSession(null);
				if (el.scrollHeight - el.scrollTop - el.clientHeight > 240) return;
				growHistoryWindow();
			}
			// 窗口还没填满容器时列表不滚动，滚动事件永远不来：补一次成屏。
			// 抽屉在屏外挂载帧（content-visibility: hidden）里 clientHeight 为 0，不能误判为未填满而把全部历史一次性灌进 DOM。
			React.useEffect(function () {
				if (collapsed) return;
				const el = sideListRef.current;
				if (!el || visibleLimit >= historyCeiling) return;
				if (el.clientHeight <= 0 || el.scrollHeight > el.clientHeight + 4) return;
				growHistoryWindow();
			}, [collapsed, visibleLimit, historyCeiling, uiMode, archiveExpanded, historyGroupState, history.length, directory.needle]);
			// 侧栏收起时不构建整张历史 VDOM 树，避免流式输出期间每次状态变化都白算全部会话行。
			const rows = collapsed || results ? [] : (uiMode !== "play" ? orderedActiveHistory.slice(0, historyWindow).map(function (item) { return renderHistoryRow(item, ""); }) : groupedActiveHistory.map(function (group) {
				const expanded = historyGroupState[group.key] === true;
				return renderHistoryGroup(group, expanded, () => setHistoryGroupState(previous => ({ ...previous, [group.key]: !expanded })));
			}));
			const archiveGroup = collapsed || results || !orderedArchivedHistory.length ? null : renderHistoryGroup(archiveHistoryGroup, archiveExpanded, () => setArchiveExpanded(!archiveExpanded));
			const orderedFavoriteHistory = React.useMemo(function () {
				return orderedActiveHistory.filter(function (item) { return item.favorite === true; });
			}, [orderedActiveHistory]);
			const orderedRegularActiveHistory = React.useMemo(function () {
				return orderedActiveHistory.filter(function (item) { return item.favorite !== true; });
			}, [orderedActiveHistory]);
			const groupedRegularActiveHistory = React.useMemo(function () {
				return uiMode === "play" ? groupTavernHistory(orderedRegularActiveHistory, summaries, historyOrder) : [];
			}, [uiMode, orderedRegularActiveHistory, summaries, historyOrder]);
			const favoriteHistoryGroup = { key: "favorites", name: (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"), items: orderedFavoriteHistory };
			// ---------- 宽屏会话管理器 ----------
			// 侧边栏一行放不下最近一轮的输入、回复和轮数，批量整理 200+ 个
			// 同前缀的导入存档要靠这一层：宽列表、搜标题和正文、按卡/轮数筛选、批量归档。
			const pickingPlayChat = Boolean(playPickRequest);
			const managerPlayMode = pickingPlayChat || uiMode === "play";
			const pickPlaySource = React.useMemo(function () {
				if (!pickingPlayChat) return null;
				const allPlay = history.filter(function (item) {
					return isPlayMode(item.mode || "story") && item.requestMode !== "sillytavern";
				});
				const active = sortTavernHistoryByActivity(allPlay.filter(function (item) { return !archivedSessions.has(item.sessionId); }), summaries, historyOrder);
				const archived = sortTavernHistoryByActivity(allPlay.filter(function (item) { return archivedSessions.has(item.sessionId); }), summaries, historyOrder);
				const favorites = active.filter(function (item) { return item.favorite === true; });
				const regular = active.filter(function (item) { return item.favorite !== true; });
				return {
					favorites,
					regularGroups: groupTavernHistory(regular, summaries, historyOrder),
					archived
				};
			}, [pickingPlayChat, history, archivedSessions, summaries, historyOrder]);
			const managerFavoriteGroup = pickingPlayChat ? { key: "favorites", name: favoriteHistoryGroup.name, items: pickPlaySource.favorites } : favoriteHistoryGroup;
			const managerArchiveGroup = pickingPlayChat ? { key: "archived", name: archiveHistoryGroup.name, items: pickPlaySource.archived } : archiveHistoryGroup;
			const hasHistoryInMode = activeHistory.length + archivedHistory.length > 0;
			const managerPool = React.useMemo(function () {
				if (!historyManagerOpen) return [];
				if (pickingPlayChat && pickPlaySource) {
					return pickPlaySource.favorites.concat(pickPlaySource.regularGroups.flatMap(group => group.items), pickPlaySource.archived);
				}
				const regular = uiMode === "play" ? groupedRegularActiveHistory.flatMap(group => group.items) : orderedRegularActiveHistory;
				return orderedFavoriteHistory.concat(regular, orderedArchivedHistory);
			}, [historyManagerOpen, pickingPlayChat, pickPlaySource, uiMode, orderedFavoriteHistory, groupedRegularActiveHistory, orderedRegularActiveHistory, orderedArchivedHistory]);
			const managerCardOptions = React.useMemo(function () {
				const cards = new Map();
				for (const item of managerPool) {
					if (!item.cardPath) continue;
					const value = tavernHistoryCardKey(item);
					cards.set(value, { value, label: item.cardName || item.cardPath, path: item.cardPath });
				}
				const labelCounts = new Map();
				for (const card of cards.values()) labelCounts.set(card.label, (labelCounts.get(card.label) || 0) + 1);
				return Array.from(cards.values(), card => ({ ...card, duplicate: labelCounts.get(card.label) > 1 }));
			}, [managerPool]);
			const managerQueryText = managerQuery.trim().toLowerCase();
			function matchesManagerFilters(item) {
				return (managerCardFilter === "all" || tavernHistoryCardKey(item) === managerCardFilter)
					&& matchesHistory(item, managerQueryText, managerStatusFilter);
			}
			// Filter the sidebar's groups in place so hiding a recent reply never moves its card.
			const managerGroups = [];
			if (historyManagerOpen) {
				if (managerStatusFilter !== "archived") {
					const favorites = managerFavoriteGroup.items.filter(matchesManagerFilters);
					if (favorites.length) managerGroups.push({ ...managerFavoriteGroup, items: favorites });
					if (managerStatusFilter !== "favorite") {
						const groups = pickingPlayChat && pickPlaySource
							? pickPlaySource.regularGroups
							: (uiMode === "play" ? groupedRegularActiveHistory : [{ key: "workbench", items: orderedRegularActiveHistory }]);
						managerGroups.push(...groups.map(group => ({ ...group, items: group.items.filter(matchesManagerFilters) })));
					}
				}
				if (managerStatusFilter === "all" || managerStatusFilter === "archived") {
					managerGroups.push({ ...managerArchiveGroup, items: managerArchiveGroup.items.filter(matchesManagerFilters) });
				}
			}
			function isManagerGroupFolded(group) {
				if (group.key === archiveHistoryGroup.key) return managerStatusFilter === "all" && !managerArchiveExpanded;
				if (group.key === favoriteHistoryGroup.key && managerStatusFilter === "favorite") return false;
				return managerFoldedGroups.has(group.key);
			}
			const managerVisible = managerGroups.flatMap(group => isManagerGroupFolded(group) ? [] : group.items);
			const managerSelectedItems = managerPool.filter(function (item) { return selectedChatSet.has(item.chatId); });
			const managerSelectedActive = managerSelectedItems.filter(function (item) { return !archivedSessions.has(item.sessionId); }).length;
			const managerSelectedArchived = managerSelectedItems.length - managerSelectedActive;
			const allVisibleSelected = managerVisible.length > 0 && managerVisible.every(item => selectedChatSet.has(item.chatId));
			const someVisibleSelected = !allVisibleSelected && managerVisible.some(item => selectedChatSet.has(item.chatId));
			function renderManagerRow(item, groupName) {
				const archived = archivedSessions.has(item.sessionId);
				const summary = summaries[item.sessionId];
				const fullTitle = historyTitle(item, summary);
				const title = groupName ? compactTavernHistoryTitle(fullTitle, groupName) : fullTitle;
				const preview = historyPreview(item, summary);
				const linkedNow = pickingPlayChat && playPickRequest.linked && (playPickRequest.linked.chatId === item.chatId || playPickRequest.linked.sessionId === item.sessionId);
				const selected = pickingPlayChat ? Boolean(linkedNow) : selectedChatSet.has(item.chatId);
				const renaming = !pickingPlayChat && Boolean(managerRenaming) && managerRenaming.chatId === item.chatId;
				const play = isPlayMode(item.mode || "story");
				const time = formatTime(tavernHistoryStamp(item, summary, summaries, historyOrder));
				const menuOpen = !pickingPlayChat && managerMenu.open && managerMenuSession === item.sessionId;
				return h("div", {
					key: item.sessionId,
					onKeyDown: menuOpen ? managerMenu.keys : undefined,
					className: "dsh-tavern-history-manager-row" + (selected ? " selected" : "") + ((pickingPlayChat ? linkedNow : current === item.sessionId) ? " current" : ""),
					onClick: function (event) {
						if (!event.currentTarget.contains(event.target) || event.target.closest("input, button")) return;
						const selection = window.getSelection();
						if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
						if (pickingPlayChat) {
							const onSelect = playPickRequest.onSelect;
							closeHistoryManager();
							void onSelect(item, fullTitle);
							return;
						}
						toggleChatSelection(item.chatId);
					}
				},
					pickingPlayChat ? null : h(HistoryManagerCheck, { checked: selected, disabled: busy, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.cace3042", { p0: title }) : ("选择对话：" + title)), onToggle: function () { toggleChatSelection(item.chatId); } }),
					h("div", { className: "dsh-tavern-history-manager-body" },
						h("div", { className: "dsh-tavern-history-manager-headline" },
							renaming ? h("input", {
								className: "dsh-tavern-history-manager-rename", value: managerRenaming.value, maxLength: 80, disabled: busy, autoFocus: true, "aria-label": (globalThis.__dshTavernT?.("sidebar.b259c016") ?? "对话标题"),
								onChange: function (event) { setManagerRenaming({ chatId: item.chatId, value: event.target.value }); },
								onBlur: function () { void commitManagerRename(item); },
								onKeyDown: function (event) {
									if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
									else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setManagerRenaming(null); }
								}
							}) : h("span", { className: "dsh-tavern-history-manager-title", "aria-current": (pickingPlayChat ? linkedNow : current === item.sessionId) ? "true" : undefined }, title),
							item.favorite === true ? h("span", { className: "dsh-tavern-history-manager-favorite", title: (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏"), "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏") }, h(Icon, { name: "star", size: 12 })) : null,
							linkedNow ? h("span", { className: "dsh-tavern-wb-linked-badge" }, "当前已关联") : null,
							preview.floorBadge ? h("span", { className: "dsh-tavern-history-manager-turn" }, preview.floorBadge) : null,
							time && !title.includes(time) ? h("span", { className: "dsh-tavern-history-manager-time" }, time) : null),
						groupName ? null : h("div", { className: "dsh-tavern-history-manager-card" }, (function () {
							if (play) return item.cardName || (globalThis.__dshTavernT?.("sidebar.adadf2fd") ?? "未绑定人物卡");
							const modeEntry = item.task ? pluginModeByTask.get(item.task) : null;
							if (modeEntry) return item.cardPath ? (item.cardName || (globalThis.__dshTavernT?.("sidebar.adadf2fd") ?? "未绑定人物卡")) + " · " + modeEntry.label : modeEntry.label;
							return (item.cardName || (globalThis.__dshTavernT?.("sidebar.adadf2fd") ?? "未绑定人物卡")) + (globalThis.__dshTavernT?.("sidebar.a40a9c33") ?? " · 卡片工作台");
						})()),
						preview.hasPreview ? h("div", { className: "dsh-tavern-history-manager-preview", title: preview.detailText }, preview.detailText) : null),
					pickingPlayChat ? null : h("button", { type: "button", className: "dsh-tavern-history-manager-icon dsh-tavern-history-manager-more", disabled: busy,
						ref: menuOpen ? node => { managerMenu.root.current = node; managerMenu.trigger.current = node; } : undefined,
						"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.df60446b", { p0: title }) : ("对话操作：" + title)), title: (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
						onClick: () => { setManagerMenuSession(item.sessionId); managerMenu.setOpen(!menuOpen); } },
						h("span", { "aria-hidden": "true" }, sidebarIcon("IconEllipsisOutlineRegular", 16, "⋯"))),
					menuOpen ? managerMenu.layer({ className: "fork-inline-pop dsh-tavern-side-row-menu", role: "menu", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.df60446b", { p0: title }) : ("对话操作：" + title)), onKeyDown: inlineMenuKeys },
						h(packUi.MenuItem, { disabled: busy, onClick: () => { managerMenu.close(false); void openManagerSession(item); } }, (globalThis.__dshTavernT?.("common.65fc81e1") ?? "打开")),
						h(packUi.MenuItem, { disabled: busy, onClick: () => { managerMenu.close(false); setManagerRenaming({ chatId: item.chatId, value: play ? (item.title || "") : title }); } }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
						h(packUi.MenuItem, { disabled: busy, onClick: () => { managerMenu.close(true); void toggleConversationFavorite(item); } }, item.favorite === true ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏")),
						h(packUi.MenuItem, { disabled: busy, onClick: () => { managerMenu.close(true); void changeConversationArchive(item, !archived); } }, archived ? (globalThis.__dshTavernT?.("common.79748ca1") ?? "恢复") : (globalThis.__dshTavernT?.("sidebar.ddfde75b") ?? "归档")),
						h(packUi.MenuItem, { danger: true, disabled: busy, onClick: () => { managerMenu.close(false); void deleteConversation(item, fullTitle); } }, (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"))
					) : null);
			}
			function renderManagerGroup(group) {
				if (!group.items.length) return null;
				if (!group.name) return group.items.map(item => renderManagerRow(item));
				const archived = group.key === archiveHistoryGroup.key;
				const favoritedGroup = group.key === favoriteHistoryGroup.key;
				const folded = isManagerGroupFolded(group);
				const label = h(React.Fragment, null, h("span", { className: "dsh-tavern-history-manager-group-name" }, group.name),
					h("span", { className: "dsh-tavern-history-group-count" }, group.items.length));
				const header = (archived && managerStatusFilter === "archived") || (favoritedGroup && managerStatusFilter === "favorite")
					? h("h3", { className: "dsh-tavern-history-manager-group-head" }, label)
					: h("h3", { className: "dsh-tavern-history-manager-group-heading" },
						h(packUi.Button, { className: "dsh-tavern-history-manager-group-head", "aria-expanded": !folded, title: group.path || group.name, onClick: function () {
							managerMenu.setOpen(false);
							if (archived) setManagerArchiveExpanded(value => !value);
							else setManagerFoldedGroups(function (previous) {
								const next = new Set(previous);
								if (previous.has(group.key)) next.delete(group.key);
								else next.add(group.key);
								return next;
							});
						} }, h(Icon, { name: "chevron", size: 14 }), label));
				return h("section", { key: group.key, className: "dsh-tavern-history-manager-group", "aria-label": group.name }, header,
					folded ? null : h("div", { className: "dsh-tavern-history-manager-group-items" }, group.items.map(item => renderManagerRow(item, archived || favoritedGroup ? "" : group.name))));
			}
			const historyManagerPanel = historyManagerOpen ? h(packUi.Modal, {
				key: "history-manager", className: "dsh-tavern-history-manager",
				title: pickingPlayChat ? "选择要关联的游玩对话" : (uiMode === "play" ? (globalThis.__dshTavernT?.("sidebar.b0374ac6") ?? "游玩历史") : activePluginMode ? activePluginMode.modeTab.historyLabel : (globalThis.__dshTavernT?.("sidebar.662d7016") ?? "卡片历史")),
				frame: { "aria-label": pickingPlayChat ? "选择要关联的游玩对话" : (globalThis.__dshTavernT?.("sidebar.35a427a6") ?? "会话管理") },
				initialFocus: "dialog", onClose: closeHistoryManager
			},
				pickingPlayChat && playPickRequest.linked ? h("div", { className: "dsh-tavern-wb-picker-current" },
					h("div", { className: "dsh-tavern-wb-picker-current-info" },
						h("strong", null, "当前已关联：" + (playPickRequest.linked.title || playPickRequest.linked.cardName || "游玩对话")),
						h("span", { className: "dsh-tavern-wb-picker-current-meta" },
							playPickRequest.linked.missing ? "原对话已不存在" : ((playPickRequest.linked.cardName ? (playPickRequest.linked.cardName + " · ") : "") + (playPickRequest.linked.turn > 0 ? ("第 " + playPickRequest.linked.turn + " 轮") : "新开局")))),
					h("div", { className: "dsh-tavern-wb-picker-current-actions" },
						!playPickRequest.linked.missing && playPickRequest.linked.sessionId && typeof playPickRequest.onOpenPlayChat === "function" ? h(packUi.Button, {
							disabled: Boolean(playPickRequest.busy),
							onClick: function () { const open = playPickRequest.onOpenPlayChat; const sid = playPickRequest.linked.sessionId; closeHistoryManager(); open(sid); }
						}, "打开该对局") : null,
						typeof playPickRequest.onDetach === "function" ? h(packUi.Button, {
							danger: true,
							disabled: Boolean(playPickRequest.busy),
							onClick: function () { const detach = playPickRequest.onDetach; closeHistoryManager(); void detach(); }
						}, "断开关联") : null)) : null,
				h("div", { className: "dsh-tavern-history-manager-toolbar" },
					pickingPlayChat ? null : h(HistoryManagerCheck, { className: "dsh-tavern-history-manager-select-all", label: (globalThis.__dshTavernT?.("sidebar.d96a34b4") ?? "全选筛选结果"), disabled: busy || !managerVisible.length, checked: allVisibleSelected ? true : someVisibleSelected ? "mixed" : false,
						onToggle: () => setSelectedChats(allVisibleSelected ? [] : managerVisible.map(item => item.chatId)) },
						(globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选")),
					h(packUi.PackSearchBox, { panel: true, className: "dsh-tavern-history-manager-search", value: managerQuery, placeholder: (globalThis.__dshTavernT?.("sidebar.a89c91c2") ?? "搜索对话"), label: (globalThis.__dshTavernT?.("sidebar.11b93c0d") ?? "搜索会话"), onChange: setManagerQuery }),
					h("div", { className: "dsh-tavern-history-manager-filters" },
						managerCardOptions.length ? h(HistoryCardFilter, { options: managerCardOptions, value: managerCardFilter, onChange: setManagerCardFilter }) : null,
						h(InlineMenu, { name: (globalThis.__dshTavernT?.("sidebar.fe317271") ?? "按状态筛选"), controlClassName: "dsh-tavern-history-card-trigger", options: historyStatusOptions, value: managerStatusFilter, onCommit: setManagerStatusFilter }))),
				h("div", { className: "dsh-tavern-history-manager-list", onScroll: () => { if (managerMenu.open) managerMenu.setOpen(false); } },
					managerGroups.some(group => group.items.length) ? managerGroups.map(renderManagerGroup) : h("div", { className: "dsh-tavern-history-manager-empty" }, managerQueryText ? (globalThis.__dshTavernT?.("sidebar.e44ab4cb") ?? "没有匹配的会话") : (globalThis.__dshTavernT?.("sidebar.290c31af") ?? "没有会话"))),
				!pickingPlayChat && managerSelectedItems.length ? h("div", { className: "dsh-tavern-history-manager-foot" },
					h("span", { className: "dsh-tavern-history-manager-selected", role: "status" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.2e34abc2", { p0: managerSelectedItems.length }) : ("已选 " + managerSelectedItems.length + " 个"))),
					h(packUi.Button, { className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => setSelectedChats([]) }, (globalThis.__dshTavernT?.("common.f02e9439") ?? "取消选择")),
					h("span", { className: "dsh-tavern-spacer" }),
					managerSelectedActive ? h(packUi.Button, { className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => void archiveSelectedConversations(true, managerPool) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.c5a7f428", { p0: managerSelectedActive }) : ("归档所选（" + managerSelectedActive + "）"))) : null,
					managerSelectedArchived ? h(packUi.Button, { className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => void archiveSelectedConversations(false, managerPool) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.23ac4602", { p0: managerSelectedArchived }) : ("恢复所选（" + managerSelectedArchived + "）"))) : null,
					h(packUi.Button, { className: "dsh-tavern-history-manager-bulk danger", disabled: busy, onClick: () => void deleteSelectedConversations(managerPool) }, busy ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.663c405b", { p0: managerSelectedItems.length }) : ("彻底删除（" + managerSelectedItems.length + "）")))) : null,
				deleteNotice ? h("div", { className: "dsh-tavern-history-manager-notice", role: "status" }, deleteNotice) : null) : null;
			const selectedOpening = openingPicker && openingPicker.openings[openingPicker.index];
			const pickerError = error ? h("div", { className: "dsh-tavern-picker-error", role: "alert" },
				h("div", null, error),
				pendingOpen ? h("button", { className: "dsh-tavern-btn", disabled: busy, style: { marginTop: "8px" }, onClick: retryPendingOpen }, (globalThis.__dshTavernT?.("sidebar.51064a6e") ?? "重新连接已创建的 Session")) : null
			) : null;
			const cardImportNotice = cardImportStatus ? h("div", { className: "dsh-tavern-question-sub dsh-tavern-card-import-hint",
				role: "status", style: { whiteSpace: "pre-line", overflowWrap: "anywhere" } }, cardImportStatus) : null;
			const importChoice = chatImport && openingPicker && chatImport.cardPath === openingPicker.card.path ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1bdfc8a8", { p0: openingPicker.card.name }) : ("导入到：" + openingPicker.card.name)))),
				h("div", { className: "dsh-tavern-greeting-preview" },
					chatImport.entries.length === 1
						? h("p", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.fc8d22fd", { p0: chatImport.entries[0].fileName }) : ("文件：" + chatImport.entries[0].fileName)))
						: h("p", null, (globalThis.__dshTavernT?.("common.497064be") ?? "共 ") + chatImport.entries.length + (globalThis.__dshTavernT?.("sidebar.5aa0a10c") ?? " 份记录，各自成为独立对话：") + chatImport.entries.map(function (entry) { return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.71932449", { p0: entry.fileName, p1: entry.preview.count }) : (entry.fileName + "（" + entry.preview.count + " 条）")); }).join("、")),
					h("p", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.2434dce2", { p0: chatImport.preview.count }) : ("共 " + chatImport.preview.count + " 条消息"))),
					h("p", null, chatImport.userName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1312fa95", { p0: chatImport.userName }) : ("玩家称呼 · " + chatImport.userName)) : (globalThis.__dshTavernT?.("sidebar.c44e32fc") ?? "沿用聊天记录里的玩家称呼")),
					chatImport.preview.lastMessage ? h(React.Fragment, null, h("p", null, (globalThis.__dshTavernT?.("sidebar.35e96e5e") ?? "最后一条消息：")), h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, chatImport.preview.lastMessage)) : null,
					h("p", null, chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.53b39178") ?? "将创建独立对话，使用这张人物卡及其关联世界书。") : (globalThis.__dshTavernT?.("sidebar.2a959508") ?? "每份记录各创建一个独立对话，都使用这张人物卡及其关联世界书；导入后不会自动打开，请在左侧列表中选择。")),
					chatImport.preview.warnings.map(function (warning, index) { return h("p", { key: index }, warning); }),
					chatImport.preview.incompatible ? h("label", null, h("input", { type: "checkbox", checked: chatImport.textOnly, disabled: busy, onChange: function (event) { setChatImport(Object.assign({}, chatImport, { textOnly: event.target.checked })); } }), chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.6c278e99") ?? "变量结构不兼容：仅导入正文，使用人物卡初值（也可返回换卡）") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.7a2334b4", { p0: chatImport.entries.filter(function (entry) { return entry.preview.incompatible; }).map(function (entry) { return entry.fileName; }).join("、") }) : ("变量结构不兼容（" + chatImport.entries.filter(function (entry) { return entry.preview.incompatible; }).map(function (entry) { return entry.fileName; }).join("、") + "）：这几份仅导入正文，使用人物卡初值；其余照常导入"))) : h("p", null, chatImport.preview.hasMvu ? (globalThis.__dshTavernT?.("sidebar.1e89366b") ?? "将恢复 MVU 状态") : (globalThis.__dshTavernT?.("sidebar.89653081") ?? "将导入聊天正文"))),
				h("div", { className: "dsh-tavern-picker-foot" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setChatImport(null); if (openingPicker.importOnly) setOpeningPicker(null); setError(""); } }, (globalThis.__dshTavernT?.("common.11d02415") ?? "返回")),
					h("button", { className: "dsh-tavern-question-primary", disabled: busy || Boolean(pendingOpen) || (chatImport.preview.incompatible && !chatImport.textOnly), onClick: importConversation },
						busy ? (importProgress || (globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…")) : (chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.c8ca7cad") ?? "导入并打开") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a402b335", { p0: chatImport.entries.length }) : ("导入这 " + chatImport.entries.length + " 份")))))) : null;
			const openingChoice = openingPicker && !openingPicker.importOnly ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: discardOpening }, (globalThis.__dshTavernT?.("sidebar.05963276") ?? "放弃开局")), h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.0937edbf", { p0: openingPicker.card.name }) : (openingPicker.card.name + " · 游戏准备"))), h("span", { className: "dsh-tavern-spacer" }), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: closePicker }, (globalThis.__dshTavernT?.("sidebar.ecd43fab") ?? "暂时收起"))),
				busy ? h("div", { className: "dsh-tavern-session-switching", role: "status", "aria-live": "polite" },
					h("span", { className: "dsh-tavern-loading-line" }, h(Spinner, {}), h("span", null, openingPicker.preparing ? (globalThis.__dshTavernT?.("sidebar.eed6a7ce") ?? "正在准备开场与脚本资源…") : (globalThis.__dshTavernT?.("common.ce4806da") ?? "正在完成游戏初始化…"))),
					openingPicker.preparing ? h("div", { style: { marginTop: "8px", fontSize: "13px" } }, (globalThis.__dshTavernT?.("sidebar.583d7365") ?? "首次打开可能需要下载资源，请稍候；后续打开通常更快。")) : null) : null,
				openingPicker.openings.length > 1 ? h("div", { className: "dsh-tavern-greeting-nav" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("common.75eaf92e") ?? "上一条开场白"), onClick: function () { setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index - 1 + openingPicker.openings.length) % openingPicker.openings.length })); } }, "←"),
					h("div", { className: "dsh-tavern-greeting-count" }, (openingPicker.index + 1) + " / " + openingPicker.openings.length),
					h("button", { className: "dsh-tavern-btn", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("common.535d31aa") ?? "下一条开场白"), onClick: function () { setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index + 1) % openingPicker.openings.length })); } }, "→")
				) : (!openingPicker.preparing && openingPicker.openings.length === 0 ? h("div", { className: "dsh-tavern-side-empty" }, (globalThis.__dshTavernT?.("sidebar.4c1120f8") ?? "这张人物卡没有开场白，将从空白场景开始。")) : null),
				selectedOpening ? h("div", {
					key: selectedOpening.id,
					className: "dsh-tavern-greeting-preview",
                    "data-dsh-tavern-preview-busy": busy ? "true" : undefined,
                    style: { pointerEvents: busy ? "none" : undefined },
					role: "region",
					"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.973b442e", { p0: openingPicker.card.name }) : (openingPicker.card.name + "开场白预览"))
				}, selectedOpening.text === '' && !selectedOpening.openingSetup ? h("p", null, (globalThis.__dshTavernT?.("sidebar.50dabca0") ?? "空白开场")) : (function (frame) {
					// v2 opening setup: the card's form in front, the greeting frame mounted behind it (docs/specs/opening-setup-v2.md §6).
					return selectedOpening.setup ? h(OpeningSetupForm, { key: selectedOpening.id, setup: selectedOpening.setup, card: openingPicker.card, disabled: busy || openingPicker.preparing }, frame) : frame;
				})(renderTavernProjection(selectedOpening.projection, {
					eagerFrame: Boolean(selectedOpening.setup),
					streaming: false,
					codeLabels: { copyLabel: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制"), copiedLabel: (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") },
					mentions: undefined,
					sessionId: "",
					turn: 1,
					helperContext: selectedOpening.helperContext,
                    frameSizing: selectedOpening.frameSizing,
					openingPreview: selectedOpening.openingPreview,
                    onSubmitOpening: function (text, options) { if (busy || !picking || uiMode !== "play" || collapsed) throw new Error((globalThis.__dshTavernT?.("sidebar.667ed786") ?? "请返回开局准备页后继续")); return newConversation(openingPicker.card, null, selectedOpening.id, options?.playerName, text); },
					onSelectOpening: function (id) {
						if (busy || !picking || uiMode !== "play" || collapsed) throw new Error((globalThis.__dshTavernT?.("sidebar.667ed786") ?? "请返回开局准备页后继续"));
						const index = openingPicker.openings.findIndex(function (opening) { return opening.id === id; });
						if (index < 0) throw new Error((globalThis.__dshTavernT?.("common.e0f987ec") ?? "人物卡开场白不存在"));
						setOpeningPicker(Object.assign({}, openingPicker, { index: index }));
					},
					trustedCardMode: openingPicker.trustedCardMode !== false
				}))) : null,
				h("div", { className: "dsh-tavern-picker-foot", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px", flexWrap: "wrap" } }, h("input", { ref: chatImportFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, multiple: true, style: { display: "none" }, onChange: function (event) { const files = Array.prototype.slice.call(event.target.files || []); event.target.value = ""; void previewChatImport(files); } }), h("div", { style: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "6px" } }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { chatImportFile.current.click(); } }, busy && importProgress ? importProgress : (globalThis.__dshTavernT?.("sidebar.dbcbf446") ?? "导入 SillyTavern 聊天记录")), h("small", null, (globalThis.__dshTavernT?.("sidebar.79178f58") ?? "（可多选，必须都和这张人物卡匹配）"))), h("button", { className: selectedOpening && selectedOpening.openingSetup ? "dsh-tavern-btn" : "dsh-tavern-question-primary", disabled: busy || openingPicker.preparing || (openingPicker.openings.length > 0 && !selectedOpening), onClick: function () { newConversation(openingPicker.card, null, selectedOpening ? selectedOpening.id : ""); } }, selectedOpening && selectedOpening.openingSetup ? (globalThis.__dshTavernT?.("sidebar.c7a3135a") ?? "跳过设定，直接开始") : (globalThis.__dshTavernT?.("sidebar.06f09c64") ?? "开始新游戏")))
			) : null;
			const playDrop = useTavernCardDrop(importPickedCards, !openingChoice && !importChoice);
			const browsingCards = !openingChoice && !importChoice;
			const playPicker = tavernDialogPanel({
				className: "dsh-tavern-card-picker" + (browsingCards ? " is-gallery" : "") + (playDrop.dragging ? " is-dropping" : ""),
				"aria-label": openingPicker && !openingPicker.importOnly ? (globalThis.__dshTavernT?.("sidebar.ec2c6362") ?? "游戏准备") : (globalThis.__dshTavernT?.("sidebar.da1d0847") ?? "选择人物卡开始游玩"),
				...playDrop.handlers,
				...(desktop ? { ref: playPanel, tabIndex: -1, onKeyDown: browsingCards ? pickerDialogKeys : undefined } : {})
			}, pickerError, (openingChoice || importChoice) ? h(React.Fragment, null, importChoice, h("div", { style: { display: importChoice ? "none" : "contents" } }, openingChoice)) : h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" },
					h("div", { className: "dsh-tavern-card-picker-title-group" },
						h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.5e3f8469") ?? "选择人物卡 · 开始游玩")),
						cards.length > 0 ? dshCardTag({ tone: "quiet", className: "dsh-tavern-card-picker-count" }, String(organization.visible.length === cards.length ? cards.length : (organization.visible.length + " / " + cards.length))) : null),
					h("span", { className: "dsh-tavern-spacer" }),
					h("div", { className: "dsh-tavern-card-picker-actions" },
						h(MobileCardImportButton, { inputRef: fileRef, batch: cardBatch.managing, disabled: busy, onImported: refreshImportedCards }),
						// No accept list: Android's storage framework filters by MIME type, and
						// `.dshsave`/`.jsonl` have no registered type, so a list would hide the very
						// file being imported. The import validates the extension instead.
						h("input", { ref: saveImportFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; event.target.value = ""; if (file) importGameSave(file); } }),
						h("input", { ref: sillyTavernChatFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; event.target.value = ""; void chooseSillyTavernChat(file); } }),
						h("div", { className: "dsh-tavern-more-actions dsh-tavern-save-import-menu", ref: saveImportMenu },
							dshCardButton({ variant: "outline", size: "sm", disabled: busy, "aria-haspopup": "menu", "aria-expanded": saveImportMenuOpen, onClick: function () { setSaveImportMenuOpen(function (value) { return !value; }); } }, (globalThis.__dshTavernT?.("sidebar.8a4ecce6") ?? "导入存档"), dshCardIcon("chevDown", 13)),
							h("div", { className: "dsh-tavern-more-menu", role: saveImportMenuOpen ? "menu" : undefined, "data-leaving": saveImportMenuPresence.leaving ? "true" : undefined, "aria-label": (globalThis.__dshTavernT?.("sidebar.8a4ecce6") ?? "导入存档"), hidden: !saveImportMenuPresence.mounted, onClick: function (event) { if (event.target.closest("button:not(:disabled)")) setSaveImportMenuOpen(false); } },
								h("button", { type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("sidebar.d2d183cf") ?? "在其他电脑的 DSH Tavern 导出的存档，作为一局新游戏继续玩"), onClick: function () { if (saveImportFile.current) saveImportFile.current.click(); } }, (globalThis.__dshTavernT?.("sidebar.f42aaa62") ?? "DSH Tavern 存档（.dshsave）")),
								h("button", { type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("sidebar.f66fe161") ?? "SillyTavern 导出的聊天记录，需要对应的人物卡"), onClick: function () { if (sillyTavernChatFile.current) sillyTavernChatFile.current.click(); } }, (globalThis.__dshTavernT?.("sidebar.965735dd") ?? "SillyTavern 聊天记录（.jsonl）")))),
						dshCardIconButton({ icon: dshCardIcon("close", 16), label: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: closePicker }))),
				cardImportNotice,
				pendingChatImport ? h("div", { className: "dsh-tavern-side-empty dsh-tavern-picker-banner", role: "status" }, h("span", null, (globalThis.__dshTavernT?.("sidebar.b6476ff0") ?? "选择这份 SillyTavern 聊天记录对应的人物卡") + (pendingChatImport.characterName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.9b1691e4", { p0: pendingChatImport.characterName }) : ("（记录里的角色：" + pendingChatImport.characterName + "）")) : "")), dshCardButton({ variant: "ghost", size: "sm", disabled: busy, onClick: function () { setPendingChatImport(null); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))) : null,
				organization.toolbar(),
				h("div", { className: "dsh-tavern-card-picker-scroll" },
					(openingCardName || cardsLoading) ? h("div", { className: "dsh-tavern-picker-loading", role: "status", "aria-live": "polite" },
						h(Spinner, {}),
						h("div", null,
							h("div", null, openingCardName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.615a450a", { p0: openingCardName }) : ("正在打开「" + openingCardName + "」…")) : (globalThis.__dshTavernT?.("common.c1719848") ?? "正在读取人物卡…")),
							h("small", null, openingCardName ? (globalThis.__dshTavernT?.("sidebar.acafda7c") ?? "正在准备开场白、脚本与世界书；首次打开可能还需要下载资源，后续通常会快很多。") : (globalThis.__dshTavernT?.("sidebar.9bb0ba61") ?? "人物卡较多时首次载入需要几秒，请稍候。")))) : organization.visible.length ? h(React.Fragment, null, h(TavernCardList, { place: "play", cards: organization.visible, cardTags: organization.cardTags, columns: organization.columns, batch: cardBatch, busy: busy, menu: playCardMenu, toggleStar: organization.toggleStar, open: function (card) { if (!card.readError) openPlayCard(card); } }), organization.batchBar()) : h(EmptyState, cards.length ? { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" } : { noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"),
						action: cardZip ? h("div", { className: "dsh-tavern-empty-actions" }, dshCardButton({ variant: "outline", size: "sm", icon: dshCardIcon("link", 14), disabled: busy || cardZip.busy, onClick: cardZip.openUrl }, (globalThis.__dshTavernT?.("common.b9139295") ?? "从网址导入卡"))) : null })),
				playDrop.overlay
			));

			const workbenchCards = h(React.Fragment, null, workbenchOrganization.toolbar(),
				h("div", { className: "dsh-tavern-card-picker-scroll" },
					cards.length ? h(TavernCardList, { place: "workbench", cards: workbenchOrganization.visible, cardTags: workbenchOrganization.cardTags, columns: workbenchOrganization.columns, busy: busy, toggleStar: workbenchOrganization.toggleStar,
						open: function (card) {
							newCardConversation(card, cardEntry, cardEntry === "mvu" ? (globalThis.__dshTavernT?.("sidebar.e0edbaf1") ?? "把人物卡转成 MVU 版") : (globalThis.__dshTavernT?.("sidebar.e536b24e") ?? "修改人物卡"));
						} }) : h(EmptyState, { noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡") })));
			const chosenInitialResources = Object.keys(selectedInitialResources).map(function (key) { return selectedInitialResources[key]; });
			function initialResourceGroup(title, items) {
				return h(React.Fragment, null,
					h("div", { className: "dsh-tavern-picker-group" }, title + " · " + items.length),
					items.length ? items.map(function (item) {
						const key = item.kind + ":" + item.path;
						const selected = !!selectedInitialResources[key];
						return h("button", { key: item.kind + ":" + item.path, className: "dsh-tavern-card-pick" + (selected ? " selected" : ""), "aria-pressed": selected ? "true" : "false", disabled: busy, onClick: function () { toggleInitialResource(item); } }, h("b", null, (selected ? "✓ " : "") + item.title), h("span", null, item.detail || (item.kind !== "source" ? "" : item.chapterCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f7ef5c28", { p0: item.chapterCount }) : ("共 " + item.chapterCount + " 章")) : (item.sourceChars ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8c2f619b", { p0: item.sourceChars.toLocaleString("zh-CN") }) : (item.sourceChars.toLocaleString("zh-CN") + " 字")) : (globalThis.__dshTavernT?.("sidebar.b71aaef7") ?? "可作为人物卡参考资料")))));
					}) : h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("common.5dbd0154") ?? "暂无") })
				);
			}
			function startResourceEditConversation() {
				const chosen = chosenInitialResources[0];
				if (!chosen) return;
				if (chosen.kind === "worldbook") newCardConversation(null, "worldbook", (globalThis.__dshTavernT?.("sidebar.dc6853ed") ?? "修改世界书"), chosenInitialResources);
				else if (chosen.kind === "preset") newCardConversation(null, "preset", (globalThis.__dshTavernT?.("sidebar.9e7d8ca7") ?? "修改预设"), chosenInitialResources);
				else newCardConversation(null, "script", (globalThis.__dshTavernT?.("sidebar.fb9d984b") ?? "修改剧本"), chosenInitialResources);
			}
			function startInitialImport(kind) {
				initialImportKindRef.current = kind;
				const input = initialImportRef.current;
				if (!input) return;
				input.accept = kind === "worldbook" || kind === "preset" ? ".json,application/json" : "";
				input.click();
			}
			const initialResourceTitle = (globalThis.__dshTavernT?.("common.16d62386") ?? "剧本");
			const resourceEditPicker = h(React.Fragment, null,
				initialResourceGroup((globalThis.__dshTavernT?.("common.16d62386") ?? "剧本"), initialResources.filter(function (item) { return item.kind === "source"; })),
				initialResourceGroup((globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"), initialResources.filter(function (item) { return item.kind === "worldbook"; })),
				initialResourceGroup((globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"), initialResources.filter(function (item) { return item.kind === "preset"; })),
				h("div", { className: "dsh-tavern-picker-foot" }, h("button", { className: "dsh-tavern-question-primary", disabled: busy || chosenInitialResources.length !== 1, onClick: startResourceEditConversation }, (globalThis.__dshTavernT?.("sidebar.43e510e7") ?? "用已选目标开始")))
			);
			const initialResourcePicker = cardEntry === "resource-edit"
				? resourceEditPicker
				: (initialResources.length ? h(React.Fragment, null,
					initialResourceGroup(initialResourceTitle, initialResources),
					h("div", { className: "dsh-tavern-picker-foot" }, h("button", { className: "dsh-tavern-question-primary", disabled: busy || !chosenInitialResources.length, onClick: function () {
						if (cardEntry === "writing-skill") newCardConversation(null, "writing-skill", (globalThis.__dshTavernT?.("sidebar.7055fd35") ?? "创建写作 Skill"), chosenInitialResources);
						else newCardConversation(null, "extract", (globalThis.__dshTavernT?.("sidebar.1b0ca6a7") ?? "从剧本新建人物卡"), chosenInitialResources);
					} }, (globalThis.__dshTavernT?.("sidebar.a55cf7ef") ?? "用已选 ") + chosenInitialResources.length + (cardEntry === "extract" ? (globalThis.__dshTavernT?.("sidebar.e948d96a") ?? " 份剧本开始") : (globalThis.__dshTavernT?.("sidebar.c788b849") ?? " 项开始"))))
				) : h(EmptyState, { noun: initialResourceTitle }));
			const initialImportButtons = cardEntry === "resource-edit"
				? h(React.Fragment, null,
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { startInitialImport("source"); } }, (globalThis.__dshTavernT?.("sidebar.539d708d") ?? "导入剧本")),
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { startInitialImport("worldbook"); } }, (globalThis.__dshTavernT?.("common.0270837c") ?? "导入世界书")),
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { startInitialImport("preset"); } }, (globalThis.__dshTavernT?.("sidebar.e4ee6f99") ?? "导入预设"))
				)
				: (cardEntry === "writing-skill" || cardEntry === "extract"
					? h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { startInitialImport("source"); } }, (globalThis.__dshTavernT?.("sidebar.539d708d") ?? "导入剧本"))
					: null);
			const workbenchTasks = [
				{ task: "create", order: 10, primary: true, label: (globalThis.__dshTavernT?.("sidebar.fec2a2ef") ?? "新建人物卡"), description: (globalThis.__dshTavernT?.("sidebar.f3845f3a") ?? "逐题问答确定角色与开场，可选 MVU 变量和前端美化，先看草图再建卡"), start: () => newCardConversation(null, "create", (globalThis.__dshTavernT?.("sidebar.fec2a2ef") ?? "新建人物卡")) },
				{ task: "edit", order: 20, primary: true, label: (globalThis.__dshTavernT?.("sidebar.e536b24e") ?? "修改人物卡"), description: "选择人物卡并在右侧打开详情，直接开始修改", start: () => enterWorkbenchChild("edit") },
				{ task: "mvu", order: 40, label: (globalThis.__dshTavernT?.("sidebar.e0edbaf1") ?? "把人物卡转成 MVU 版"), description: (globalThis.__dshTavernT?.("sidebar.b26f8ff6") ?? "转换为 MVU 后，状态栏绝对不会掉格式"), start: () => enterWorkbenchChild("mvu") },
				{ task: "writing-skill", order: 50, label: (globalThis.__dshTavernT?.("sidebar.7055fd35") ?? "创建写作 Skill"), description: (globalThis.__dshTavernT?.("sidebar.334d99eb") ?? "从素材中提炼写作提示词，明确适用与禁用场景，用于前台正文写作"), start: () => openResourcePicker("writing-skill") },
				{ task: "extract", order: 60, label: (globalThis.__dshTavernT?.("sidebar.1b0ca6a7") ?? "从剧本新建人物卡"), description: (globalThis.__dshTavernT?.("sidebar.cff1730e") ?? "先选择至少一份剧本，再进入工作台"), start: () => openResourcePicker("extract") },
				{ task: "resource-edit", order: 70, label: (globalThis.__dshTavernT?.("sidebar.780399af") ?? "修改剧本 / 世界书 / 预设"), description: (globalThis.__dshTavernT?.("sidebar.98aa3e95") ?? "先选择一个目标，再进入工作台修改"), start: () => openResourcePicker("resource-edit") },
				{ task: "blank", order: 80, primary: true, label: (globalThis.__dshTavernT?.("sidebar.2a528cc9") ?? "空白开始"), description: (globalThis.__dshTavernT?.("sidebar.f0dd4a31") ?? "不追加任务提示词，自由使用完整卡片 Agent"), start: () => newCardConversation(null) },
				...pluginWorkbenchTasks.filter(entry => !entry.modeTab)
			].sort((a, b) => a.order - b.order);
			const workbenchOpen = !collapsed && picking && uiMode === "card";
			// Expansion can reopen the picker without openPicker. Keep the exiting key until the next opening edge.
			const sessionId = workbenchSession.current.id + Number(workbenchOpen && !workbenchSession.current.open);
			React.useLayoutEffect(function () {
				workbenchSession.current = { open: workbenchOpen, id: sessionId };
			}, [workbenchOpen, sessionId]);
			const workbenchPresence = typeof useLeavingPresence === "function" ? useLeavingPresence(workbenchOpen, 120) : { mounted: workbenchOpen, leaving: false };
			const playPickerVisible = !collapsed && picking && uiMode === "play" && !cardUpdate.open;
			const playPickerPresence = typeof useLeavingPresence === "function" ? useLeavingPresence(playPickerVisible, 120) : { mounted: playPickerVisible, leaving: false };
			const lastPlayPickerRef = React.useRef(null);
			const lastCardPickerRef = React.useRef(null);
			const taskRenderer = workbenchOpen ? tavernUiExtensions.workbenchTaskRenderer() : null;
			const activePicker = workbenchOpen ? workbenchPanel : desktop && playPickerVisible ? playPanel : null;
			// React restores the old active element after layout cleanups. A panel
			// animating out is still connected then. Restore focus after that commit.
			React.useEffect(function () {
				const panel = activePicker?.current;
				if (!panel) return;
				const opener = pickerOpener.current;
				return function () {
					const active = panel.ownerDocument.activeElement;
					if (opener?.isConnected && (panel.contains(active) || active === panel.ownerDocument.body)) {
						opener.focus({ preventScroll: true });
					}
				};
			}, [activePicker, sessionId]);
			React.useLayoutEffect(function () {
				if (activePicker !== playPanel || !browsingCards) return;
				const panel = playPanel.current;
				(panel?.querySelector('.dsh-tavern-card-search input') || panel)?.focus({ preventScroll: true });
			}, [activePicker, browsingCards]);
			React.useLayoutEffect(function () {
				if (workbenchOpen) focusWorkbenchDialog(workbenchPanel.current);
			}, [workbenchOpen, sessionId, cardEntry, taskRenderer]);
			function pickerDialogKeys(event) {
				const panel = event.currentTarget;
				const dialogSelector = '[role="dialog"], [role="alertdialog"], dialog';
				if (event.defaultPrevented || event.target.closest?.(dialogSelector) !== panel) return;
				if (event.key === "Escape") {
					if (event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return;
					if (overlayEscape(event)) return;
					event.preventDefault();
					event.stopPropagation();
					if (panel === playPanel.current) {
						if (saveImportMenuOpen) {
							setSaveImportMenuOpen(false);
							saveImportMenu.current?.querySelector('button')?.focus();
							return;
						}
						if (cardBatch.managing) { if (!busy) cardBatch.reset(); return; }
					}
					closePicker();
					return;
				}
				// The plugin home may place focusable controls in a portal outside this panel.
				if (event.key !== "Tab" || (!cardEntry && activeWorkbenchRenderer.current)) return;
				const active = panel.ownerDocument.activeElement;
				const items = Array.from(panel.querySelectorAll("button, input, select, textarea, a[href], [tabindex], [contenteditable]"))
					.filter(node => node.closest(dialogSelector) === panel && node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length
						&& panel.ownerDocument.defaultView.getComputedStyle(node).visibility === "visible");
				const first = items[0], last = items.at(-1);
				if (!items.length || !items.includes(active) || active === (event.shiftKey ? first : last)) {
					event.preventDefault();
					((event.shiftKey ? last : first) || panel).focus();
				}
			}
			// Rotate the actions when the renderer or page changes, even when the renderer stays mounted.
			const homeScope = React.useMemo(() => ({}), [workbenchOpen, sessionId, cardEntry, taskRenderer]);
			React.useLayoutEffect(function () {
				workbenchHome.current = workbenchOpen && !cardEntry && !busy ? { scope: homeScope, tasks: workbenchTasks, closePicker, newCardConversation } : null;
				return () => { workbenchHome.current = null; };
			});
			function currentWorkbenchHome() {
				const home = workbenchHome.current;
				return home?.scope === homeScope && !workbenchLaunching.current ? home : null;
			}
			async function startWorkbenchTask(key) {
				const home = currentWorkbenchHome();
				const entry = home?.tasks.find(task => task.task === key);
				if (!entry) return;
				workbenchLaunching.current = true;
				try {
					if (entry.start) await entry.start();
					else await home.newCardConversation(null, entry.task, entry.label);
				} catch (_) {
					// The host start path already reports this failure in the dialog.
				} finally { workbenchLaunching.current = false; }
			}
			function closeWorkbenchDialog() {
				currentWorkbenchHome()?.closePicker();
			}
			function renderWorkbenchTask(entry) {
				return h("button", { key: entry.task, type: "button", className: "dsh-tavern-card-pick", disabled: busy,
					onClick: () => startWorkbenchTask(entry.task)
				}, h("b", null, entry.label), entry.description ? h("span", null, entry.description) : null);
			}
			const defaultWorkbenchHome = !cardEntry ? h(React.Fragment, null,
				workbenchTasks.filter(entry => entry.primary).map(renderWorkbenchTask),
				h("button", { type: "button", className: "dsh-tavern-card-pick dsh-tavern-workbench-more", disabled: busy,
					"aria-expanded": moreWorkbenchTasksOpen, "aria-controls": "dsh-tavern-more-workbench-tasks",
					onClick: () => setMoreWorkbenchTasksOpen(open => !open)
				}, (globalThis.__dshTavernT?.("sidebar.bacfb53f") ?? "更多任务"), h(Icon, { name: "chevron", size: 16 })),
				h("div", { id: "dsh-tavern-more-workbench-tasks", hidden: !moreWorkbenchTasksOpen },
					workbenchTasks.filter(entry => !entry.primary).map(renderWorkbenchTask))) : null;
			const workbenchHomeContent = taskRenderer ? h("div", { key: workbenchVisit, hidden: Boolean(cardEntry) },
				h(tavernPluginBoundary(), { key: taskRenderer.registration, owner: taskRenderer.owner,
					fallback: cardEntry ? null : h(WorkbenchTaskFallback, { panel: workbenchPanel }, defaultWorkbenchHome) },
					h(WorkbenchTaskRenderer, {
						renderer: taskRenderer,
						activeRenderer: activeWorkbenchRenderer,
						tasks: Object.freeze(workbenchTasks.map(entry => Object.freeze({
							key: entry.task,
							task: entry.task === "blank" ? null : entry.task,
							label: entry.label,
							description: entry.description,
							primary: entry.primary === true,
							order: entry.order,
							source: entry.task.includes("/") ? "plugin" : "builtin",
						}))),
						busy,
						view: cardEntry ? "child" : "home",
						startTask: startWorkbenchTask,
						closeDialog: closeWorkbenchDialog,
					}))) : defaultWorkbenchHome;
			const workbenchDrop = useTavernCardDrop(importPickedCards, cardEntry === "edit" || cardEntry === "mvu");
			const cardPicker = tavernDialogPanel({ ref: workbenchPanel, tabIndex: -1, onKeyDown: pickerDialogKeys, className: "dsh-tavern-card-picker" + ((cardEntry === "edit" || cardEntry === "mvu") ? " is-gallery" : "") + (workbenchDrop.dragging ? " is-dropping" : ""), "aria-label": (globalThis.__dshTavernT?.("sidebar.c0107e76") ?? "选择卡片工作台起始任务"), ...workbenchDrop.handlers }, pickerError,
				h("div", { className: "dsh-tavern-card-picker-head" }, cardEntry ? dshCardButton({ variant: "ghost", size: "sm", icon: dshCardIcon("chevLeft", 14), onClick: function () { setCardEntry(""); } }, (globalThis.__dshTavernT?.("common.11d02415") ?? "返回")) : h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.d729281e") ?? "选择起始任务")), cardEntry === "writing-skill" ? h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.3444fd23") ?? "选择参考素材（至少 1 份）")) : cardEntry === "extract" ? h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.9cbb06ce") ?? "选择初始剧本（至少 1 份）")) : cardEntry === "mvu" ? h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.cd205d52") ?? "选择要转换的人物卡")) : cardEntry === "resource-edit" ? h("span", { className: "dsh-tavern-card-picker-title" }, (globalThis.__dshTavernT?.("sidebar.e48ebee0") ?? "选择一个编辑目标")) : null, h("span", { className: "dsh-tavern-spacer" }), cardEntry === "edit" || cardEntry === "mvu" ? h(MobileCardImportButton, { inputRef: fileRef, disabled: busy, onImported: refreshImportedCards }) : null, initialImportButtons, dshCardIconButton({ icon: dshCardIcon("close", 16), label: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: closePicker })),
				cardImportNotice,
				h("input", { ref: initialImportRef, type: "file", style: { display: "none" }, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importInitialResource(f, initialImportKindRef.current); e.target.value = ""; } }),
				workbenchHomeContent,
				(cardEntry === "edit" || cardEntry === "mvu") ? h(React.Fragment, null, workbenchCards, workbenchDrop.overlay)
					: cardEntry === "writing-skill" || cardEntry === "extract" || cardEntry === "resource-edit" ? initialResourcePicker
					: null
			);
			const updateMessage = updateStatus.phase === "checking"
				? (globalThis.__dshTavernT?.("sidebar.ca226aa9") ?? "正在向 GitHub 核实最新构建…")
				: updateStatus.phase === "up-to-date"
					? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.763aa245", { p0: updateStatus.checkWarning ? " · " + updateStatus.checkWarning : "" }) : ("✓ 未发现更新构建" + (updateStatus.checkWarning ? " · " + updateStatus.checkWarning : "")))
				: updateStatus.phase === "update-available"
					? (updateStatus.error || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.56eeeee9", { p0: (updateStatus.latestCommit || "").slice(0, 7) || updateStatus.latestVersion || "", p1: updateStatus.checkWarning ? " · " + updateStatus.checkWarning : "" }) : ("发现新构建 " + ((updateStatus.latestCommit || "").slice(0, 7) || updateStatus.latestVersion || "") + (updateStatus.checkWarning ? " · " + updateStatus.checkWarning : ""))))
				: updateStatus.phase === "repair-required"
					? (globalThis.__dshTavernT?.("sidebar.56e63f38") ?? "当前构建需要修复安装") + (updateStatus.error ? "：" + updateStatus.error : (globalThis.__dshTavernT?.("sidebar.5925b4fd") ?? "，没有发现更新构建。"))
				: updateStatus.phase === "running"
					? (updateStatus.awaitingDesktopExit
						? (updateStatus.error || "新版已准备好，请重启以应用更新。")
						: (updateStatus.stage ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.85b01186", { p0: updateStatus.stage }) : ("当前阶段：" + updateStatus.stage + "。")) : "") + (updateStatus.error || (updateStatus.stalled ? (globalThis.__dshTavernT?.("sidebar.528babd1") ?? "更新暂时没有新进展，安装进程仍在运行。请等待安全停止后再重试。") : (globalThis.__dshTavernT?.("sidebar.84b4298f") ?? "正在下载并安装，期间页面可能暂时断开…"))))
				: updateStatus.phase === "cancelling"
					? (updateStatus.error || (globalThis.__dshTavernT?.("sidebar.64f089d6") ?? "正在取消更新并等待安装进程停止，请勿同时重新安装。"))
				: updateStatus.phase === "blocked"
					? (updateStatus.error || (globalThis.__dshTavernT?.("sidebar.fa3ab658") ?? "安装进程尚未确认停止，暂时不能重试。请等待安全停止后再操作。"))
				: updateStatus.phase === "installed-restart-required"
					? (updateStatus.error || (globalThis.__dshTavernT?.("sidebar.1a7370af") ?? "程序文件已更新，但自动重启失败。请手动重启 DSH Tavern。"))
				: updateStatus.phase === "restart-required"
					? (globalThis.__dshTavernT?.("sidebar.f6c712ef") ?? "请重启 DeepSeek Harness 以加载新版插件。")
				: updateStatus.phase === "completed"
					? (updateStatus.host === "desktop"
						? (globalThis.__dshTavernT?.("sidebar.3700408c") ?? "更新完成，请重启 DeepSeek Harness。")
						: updateStatus.host === "android"
							? (globalThis.__dshTavernT?.("sidebar.a69b3b09") ?? "Android 更新完成，3088 服务已加载新版；界面仍是旧版时请关闭并重开酒馆工作台。")
							: (globalThis.__dshTavernT?.("sidebar.20129da6") ?? "更新完成，请刷新页面。"))
					: updateStatus.phase === "failed" || updateStatus.phase === "check-failed"
						? (updateStatus.error || (globalThis.__dshTavernT?.("sidebar.45a48519") ?? "更新失败，请稍后重试。"))
						: (globalThis.__dshTavernT?.("sidebar.b6664fa5") ?? "尚未检查更新");
			const currentVersionLabel = updateStatus.currentVersion && updateStatus.currentVersion !== "unknown" ? "v" + updateStatus.currentVersion : (globalThis.__dshTavernT?.("common.63f7b91a") ?? "版本未知");
			const currentCommitLabel = (updateStatus.currentCommit || "").slice(0, 7) || (globalThis.__dshTavernT?.("sidebar.d33bee13") ?? "构建未知");
			const updateHostLabel = { desktop: (globalThis.__dshTavernT?.("sidebar.5565e4ed") ?? "Desktop 版"), next: (globalThis.__dshTavernT?.("sidebar.42082f75") ?? "Next 版"), android: (globalThis.__dshTavernT?.("sidebar.aaf53c01") ?? "Android 版") }[updateStatus.host] || (globalThis.__dshTavernT?.("sidebar.f0caff2b") ?? "命令行版");
			// 状态还没回来就整块不画，会让版本行和「检查更新」在每次页面重载、切对话后先
			// 消失再出现；读到慢（后端忙、请求超时前重试）时会缺好几秒。行留在原地，只把
			// 状态行交给下面的加载态。
			const updateStatusLoading = updateStatus.phase === "loading";
			// 已是最新且无警告时，结果直接写在按钮上，不再单占一行（手机侧栏高度紧张）。
			const upToDateQuiet = updateStatus.phase === "up-to-date" && !updateStatus.checkWarning;
			// 发现更新时同理：目标构建直接挂在版本行末尾，「发现新构建 ×××」不再单占一行。
			// 手机侧栏使用缩短版，由 CSS 按断点切换。
			const latestBuildLabel = (updateStatus.latestCommit || "").slice(0, 7) || updateStatus.latestVersion || "";
			const updateAvailableQuiet = updateStatus.phase === "update-available" && !updateStatus.checkWarning && !updateStatus.error && Boolean(latestBuildLabel);
			const updateTargetLabel = updateAvailableQuiet ? " → " + latestBuildLabel : "";
			// 移动端详情行仅在更新过程/结果态显示，非更新态（含带 checkWarning 的检查结果）隐藏；
			// 发现新构建时缩短版版本行始终附带目标构建，避免隐藏详情行后看不到目标构建。
			const updateTargetCompactLabel = updateStatus.phase === "update-available" && Boolean(latestBuildLabel) ? " → " + latestBuildLabel : "";
			const mobileUpdateDetailVisible = ["running", "cancelling", "blocked", "completed", "failed", "repair-required", "installed-restart-required", "restart-required"].includes(updateStatus.phase);
			const dshVersionLabel = hostCompatibility?.version ? " · DSH " + hostCompatibility.version : "";
			const updateIdentityText = updateStatusLoading ? "DSH Tavern" : "DSH Tavern " + currentVersionLabel + dshVersionLabel + " · " + currentCommitLabel + updateTargetLabel;
			const updateIdentityCompactText = updateStatusLoading ? "DSH Tavern" : currentVersionLabel + " · " + currentCommitLabel + updateTargetCompactLabel;
			const aboutModalVersionLabel = updateStatusLoading ? "" : (currentVersionLabel + dshVersionLabel + " · " + currentCommitLabel);
			const aboutButtonLabel = globalThis.__dshTavernI18n?.isZh?.() === false ? "About" : "关于";
			const aboutDialog = typeof TavernAboutModal === "function" ? h(TavernAboutModal, {
				open: aboutOpen,
				onClose: function () { setAboutOpen(false); },
				versionLabel: aboutModalVersionLabel,
				hostLabel: updateHostLabel,
				rpc: call
			}) : null;
			const checkingOrRunning = updater.current?.isBusy(updateStatus) ?? false;
			const awaitingDesktopRestart = updateStatus.phase === "completed" && updateStatus.host === "desktop" && updateStatus.requiresRestart;
			const cancelSupported = ["running", "cancelling"].includes(updateStatus.phase) && updateStatus.cancellable === true;
			const offlineGitBlocked = Boolean(updateStatus.gitCheckout);
			const offlineImportAllowed = !checkingOrRunning && !offlineUpdateBusy && !awaitingDesktopRestart && !offlineGitBlocked && updateStatus.phase !== "restart-required" && updateStatus.phase !== "installed-restart-required";
			const offlineImportButton = (offlineImportAllowed || offlineGitBlocked)
				? h("button", { className: "dsh-tavern-update-button", disabled: offlineGitBlocked, title: offlineGitBlocked ? (updateStatus.inAppUpdateBlockedReason || "当前从 Git 仓库运行，请使用 git pull 更新") : "导入离线安装包升级", onClick: function () { if (!offlineGitBlocked) offlineUpdateInputRef.current?.click(); } }, "离线安装包")
				: null;
			const updateSourceValue = ["auto", "github", "cdn"].includes(updateStatus.updateSource) ? updateStatus.updateSource : "auto";
			const updateSourceSelect = h("select", {
				className: "dsh-tavern-update-source",
				"aria-label": (globalThis.__dshTavernT?.("sidebar.updateSource") ?? "更新源"),
				title: (globalThis.__dshTavernT?.("sidebar.updateSource") ?? "更新源"),
				value: updateSourceValue,
				disabled: checkingOrRunning || offlineUpdateBusy || awaitingDesktopRestart || updateStatus.phase === "restart-required" || updateStatus.phase === "installed-restart-required",
				onChange: function (event) { void changeUpdateSource(event.target.value); }
			},
				h("option", { value: "auto" }, (globalThis.__dshTavernT?.("sidebar.updateSourceAuto") ?? "自动（优先 GitHub）")),
				h("option", { value: "github" }, (globalThis.__dshTavernT?.("sidebar.updateSourceGithub") ?? "仅 GitHub 直连（不走 CDN）")),
				h("option", { value: "cdn" }, (globalThis.__dshTavernT?.("sidebar.updateSourceCdn") ?? "CDN 加速"))
			);
			const updateActions = updateStatus.phase === "update-available" || updateStatus.phase === "repair-required"
				? h("div", { className: "dsh-tavern-update-actions" },
					updateSourceSelect,
					h("button", { className: "dsh-tavern-update-button", onClick: checkUpdate }, (globalThis.__dshTavernT?.("common.a6df3858") ?? "检查更新")),
					offlineImportButton,
					h("button", { className: "dsh-tavern-update-button primary", onClick: performUpdate }, updateStatus.phase === "repair-required" ? (globalThis.__dshTavernT?.("sidebar.83e57eee") ?? "修复安装") : (globalThis.__dshTavernT?.("sidebar.08803ecc") ?? "进行更新")))
				: updateStatus.awaitingDesktopExit
					? h("div", { className: "dsh-tavern-update-actions" },
						h("button", { className: "dsh-tavern-update-button primary", onClick: restartUpdate }, "重启并应用更新"),
						cancelSupported ? h("button", { className: "dsh-tavern-update-button", disabled: updateStatus.phase === "cancelling", onClick: cancelUpdate }, updateStatus.phase === "cancelling" ? (globalThis.__dshTavernT?.("sidebar.6bc0d687") ?? "正在取消…") : (globalThis.__dshTavernT?.("sidebar.d00d1d7d") ?? "取消更新")) : null)
				: h("div", { className: "dsh-tavern-update-actions" },
					updateSourceSelect,
					h("button", { className: "dsh-tavern-update-button", disabled: checkingOrRunning || offlineUpdateBusy || awaitingDesktopRestart || updateStatus.phase === "restart-required" || updateStatus.phase === "installed-restart-required", onClick: checkUpdate }, offlineUpdateBusy ? "校验离线安装包…" : awaitingDesktopRestart ? (globalThis.__dshTavernT?.("sidebar.363d6b9d") ?? "请重启 Desktop") : updateStatus.phase === "checking" ? (globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…") : (updateStatus.phase === "running" ? (globalThis.__dshTavernT?.("common.30ea1651") ?? "正在更新…") : (updateStatus.phase === "cancelling" ? (globalThis.__dshTavernT?.("sidebar.6bc0d687") ?? "正在取消…") : (updateStatus.phase === "blocked" ? (globalThis.__dshTavernT?.("sidebar.12950857") ?? "等待安全停止") : (updateStatus.phase === "installed-restart-required" ? (globalThis.__dshTavernT?.("sidebar.f6c8c46b") ?? "请手动重启") : (updateStatus.phase === "restart-required" ? (globalThis.__dshTavernT?.("sidebar.a29a2f7d") ?? "重启 Desktop 后可用") : (upToDateQuiet ? (globalThis.__dshTavernT?.("sidebar.97568d7a") ?? "✓ 已是最新") : (globalThis.__dshTavernT?.("common.a6df3858") ?? "检查更新")))))))),
					offlineImportButton,
					cancelSupported ? h("button", { className: "dsh-tavern-update-button", disabled: updateStatus.phase === "cancelling", onClick: cancelUpdate }, updateStatus.phase === "cancelling" ? (globalThis.__dshTavernT?.("sidebar.6bc0d687") ?? "正在取消…") : (globalThis.__dshTavernT?.("sidebar.d00d1d7d") ?? "取消更新")) : null);
			const offlineUpdateDialog = offlineUpdateReview ? h(packUi.Modal, {
				title: "确认离线安装包升级",
				busy: offlineUpdateBusy,
				onClose: function () { if (!offlineUpdateBusy) setOfflineUpdateReview(null); },
				foot: h("footer", null,
					h(packUi.Button, { variant: "primary", disabled: offlineUpdateBusy || !offlineUpdateReview.inspection?.compatible, onClick: function () { void confirmOfflineUpdate(); } }, "确认升级"),
					h(packUi.Button, { disabled: offlineUpdateBusy, onClick: function () { setOfflineUpdateReview(null); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))
				)
			},
				h("p", null, "当前版本：v" + (offlineUpdateReview.inspection?.currentVersion || "未知") + " · " + ((offlineUpdateReview.inspection?.currentCommit || "").slice(0, 7) || "未知")),
				h("p", null, "离线安装包版本：v" + (offlineUpdateReview.inspection?.version || "未知") + " · " + ((offlineUpdateReview.inspection?.revision || "").slice(0, 7) || "未知")
					+ "（" + (offlineUpdateReview.inspection?.relation === "downgrade" ? "降级" : offlineUpdateReview.inspection?.relation === "reinstall" ? "同版本修复重装" : "升级") + "）"),
				offlineUpdateReview.inspection?.relation === "downgrade" ? h("p", { className: "dsh-tavern-update-status error", role: "alert" }, "注意：该离线安装包版本低于当前已安装版本，确认降级吗？") : null,
				offlineUpdateReview.inspection?.compatible
					? h("p", null, "✓ 宿主兼容性检查通过")
					: h("p", { className: "dsh-tavern-update-status error", role: "alert" }, offlineUpdateReview.inspection?.compatibilityReason),
				offlineUpdateReview.inspection?.compatible
					? h("p", null, offlineUpdateReview.inspection?.depsChanged ? "此版本包含依赖变更，安装时将通过 npmmirror 镜像拉取变更依赖（不依赖 GitHub）。" : "依赖未变化，可纯离线完成升级。")
					: null,
				h("p", null, "升级期间页面会短暂断开，人物卡、资料和对话数据会保留。")
			) : null;
			const debugTargetDialog = debugTargetPicker ? h(packUi.Modal, {
				title: (globalThis.__dshTavernT?.("sidebar.7c0dce86") ?? "选择调试工作台"),
				busy: debugAttachBusy || busy,
				className: "dsh-tavern-debug-target-modal",
				onClose: function () { if (!debugAttachBusy && !busy) setDebugTargetPicker(null); },
				foot: h("footer", null,
					h(packUi.Button, { variant: "primary", disabled: debugAttachBusy || busy, onClick: function () { void createNewDebugWorkbenchFromPicker(debugTargetPicker); } }, (globalThis.__dshTavernT?.("sidebar.8c040f7c") ?? "新建调试对话")),
					h(packUi.Button, { disabled: debugAttachBusy || busy, onClick: function () { setDebugTargetPicker(null); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))
				)
			},
				h("p", { className: "dsh-tavern-debug-target-hint" }, (globalThis.__dshTavernT?.("sidebar.dcaccd98") ?? "这张人物卡已有工作台对话。可把本局游玩记录附加到已有对话继续调试（会替换该对话原先关联的游玩记录），或新建调试对话。")),
				h("div", { className: "dsh-tavern-debug-target-list", role: "list" },
					debugTargetPicker.candidates.map(function (item) {
						const summary = summaries[item.sessionId];
						const title = historyTitle(item, summary);
						const stamp = tavernHistoryStamp(item, summary, summaries, historyOrder);
						const preview = historyPreview(item, summary);
						return h("button", {
							key: item.sessionId,
							type: "button",
							role: "listitem",
							className: "dsh-tavern-debug-target-item",
							disabled: debugAttachBusy || busy,
							onClick: function () { void attachPlayChatToExistingWorkbench(item, debugTargetPicker); }
						},
							h("span", { className: "dsh-tavern-debug-target-title" }, title),
							h("span", { className: "dsh-tavern-debug-target-meta" },
								preview.floorBadge ? h("span", null, preview.floorBadge) : null,
								stamp ? h("span", null, formatTime(stamp)) : null
							)
						);
					})
				)
			) : null;
			return h(React.Fragment, null, statusBridge, h(TavernErrorCenter), debugTargetDialog, offlineUpdateDialog, aboutDialog, collapsedSidebar, h("div", { className: "dsh-tavern-sidebar", style: { display: collapsed ? "none" : undefined, position: "relative", width: props.embedded ? "100%" : props.width + "px" } },
				h("div", { className: "dsh-tavern-side-top" },
					// 手机宽度整屏铺开时宿主的抽屉把手被盖住，右上角留酒馆自己的收回按钮（桌面端由 CSS 隐藏）。
					collapsed ? null : h("button", { className: "dsh-tavern-side-collapse", title: (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), "aria-label": (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), onClick: function () { props.toggleSidebar(); } }, h("span", { "aria-hidden": "true" }, sidebarIcon("IconChevronLeftOutlineRegular", 14, "‹")), h("span", null, (globalThis.__dshTavernT?.("common.5d581564") ?? "收起"))),
					h("div", { className: "dsh-tavern-side-head" }, h("div", { className: "dsh-tavern-side-brand dsh-tavern-lockup", role: "img", "aria-label": "DSH Tavern" }), props.embedded ? null : h("button", { className: "dsh-tavern-side-icon", title: (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), onClick: props.toggleSidebar }, sidebarIcon("IconPanelLeftOutlineRegular", 16, "◧"))),
					h("div", {
						ref: modeSwitchRef,
						className: "dsh-tavern-mode-switch",
						style: pluginModeTabs.length ? { "--dsh-tavern-mode-count": String(2 + pluginModeTabs.length <= 4 ? 2 + pluginModeTabs.length : Math.ceil((2 + pluginModeTabs.length) / 2)) } : undefined
					},
						modeSliding.element,
						h("button", { "data-native-mode": "play", className: uiMode === "play" ? "active" : "", disabled: busy, onClick: function () { switchToPlay(); } }, (globalThis.__dshTavernT?.("sidebar.9a83dd80") ?? "游玩")),
						h("button", { "data-native-mode": "card", className: uiMode === "card" ? "active" : "", disabled: busy, onClick: function () { switchMode("card"); } }, (globalThis.__dshTavernT?.("common.46b64b21") ?? "卡片")),
						pluginModeTabs.map(function (entry) {
							const modeKey = "task:" + entry.task;
							return h("button", {
								key: entry.task,
								"data-native-mode": modeKey, className: uiMode === modeKey ? "active" : "",
								title: entry.description || entry.label,
								disabled: busy,
								onClick: function () { switchMode(modeKey); }
							}, entry.modeTab.label);
						})
					),
					h("button", {
						className: "dsh-tavern-side-new",
						disabled: busy,
						onClick: function (event) {
							if (activePluginMode) launchPluginMode(activePluginMode);
							else openPicker(event.currentTarget);
						}
					}, (function () {
						const rawLabel = uiMode === "play" ? (openingPicker ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.d1a701e2", { p0: openingPicker.card.name }) : ("继续开局 · " + openingPicker.card.name)) : (globalThis.__dshTavernT?.("sidebar.8d4384c1") ?? "＋ 选择人物卡 · 新开游玩")) : activePluginMode ? activePluginMode.modeTab.newLabel : (globalThis.__dshTavernT?.("sidebar.0a604ad3") ?? "＋ 新建卡片工作台对话");
						const NewChatIcon = typeof DshUi !== "undefined" && DshUi && (DshUi.IconNewChatOutlineMedium || DshUi.IconNewChatOutlineRegular);
						if (typeof NewChatIcon !== "function") return h("span", { ref: newBtnTextRef }, rawLabel);
						const label = String(rawLabel || "").replace(/^[＋+]\s*/, "");
						return h(React.Fragment, null, h(NewChatIcon, { size: 14 }), h("span", { ref: newBtnTextRef }, label));
					})())
				),
				h("input", { ref: fileRef, type: "file", multiple: true, accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: function (event) {
					const files = Array.from(event.target.files || []);
					event.target.value = "";
					void importPickedCards(files);
				} }),
				cardUpdate.input,
				// the dialog is its own layer (Modal): a window narrow enough to fold the sidebar keeps it
				cardUpdate.element,
				playExport.element,
				h("div", { className: "dsh-tavern-side-title dsh-tavern-history-heading" },
					directory.search ? null : h("span", { ref: headingTextRef }, uiMode === "play" ? (globalThis.__dshTavernT?.("sidebar.b0374ac6") ?? "游玩历史") : activePluginMode ? activePluginMode.modeTab.historyLabel : (globalThis.__dshTavernT?.("sidebar.662d7016") ?? "卡片历史")),
					directory.controls,
					directory.search ? null : h("button", { type: "button", className: "dsh-tavern-history-action", "aria-haspopup": "dialog", disabled: busy || !hasHistoryInMode, onClick: openHistoryManager }, (globalThis.__dshTavernT?.("common.4989b5cf") ?? "管理"))),
				!collapsed && unread.size ? h(UnreadReplies, { key: uiMode, sessions: unread, label: unreadLabel, busy, open: openHistoryItem, title: unreadTitle }) : null,
				h("div", { ref: sideListRef, className: "dsh-tavern-side-list", onScroll: onSideListScroll }, results ? renderSearchResults() : rows.length || archiveGroup ? rows : h(EmptyState, { noun: uiMode === "play" ? (globalThis.__dshTavernT?.("sidebar.5ad7ebe4") ?? "游玩对话") : activePluginMode ? activePluginMode.modeTab.emptyNoun : (globalThis.__dshTavernT?.("sidebar.a131bc01") ?? "卡片工作台对话") }), archiveGroup),
				deleteNotice ? h("div", { role: "status", style: { padding: "4px 12px" } }, deleteNotice) : null,
				!picking && error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null,
				collapsed ? null : props.renderSlot("tavern.sidebar.chrome", {}),
				h("input", { ref: offlineUpdateInputRef, type: "file", accept: ".zip,application/zip,application/octet-stream", style: { display: "none" }, onChange: function (event) {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) void handleOfflineUpdateFile(file);
				} }),
				(updateStatus.host === "desktop" || updateStatus.host === "next") ? h(React.Fragment, null,
					h(TavernHostCompatibility, { info: hostCompatibility }),
					h("div", { className: "dsh-tavern-sidebar-about-bar" },
						h("span", { className: "dsh-tavern-sidebar-about-identity", title: updateStatusLoading ? "DSH Tavern · " + updateHostLabel : "DSH Tavern " + currentVersionLabel + dshVersionLabel + " · " + updateHostLabel },
							updateStatusLoading ? "DSH Tavern" : "DSH Tavern " + currentVersionLabel),
						h("button", {
							type: "button",
							className: "dsh-tavern-sidebar-about-link",
							"aria-haspopup": "dialog",
							onClick: function () { setAboutOpen(true); }
						}, aboutButtonLabel)))
				: updateStatus.pluginManaged ? h("div", { className: "dsh-tavern-sidebar-about-bar" },
					h("span", { className: "dsh-tavern-sidebar-about-identity" }, updateStatusLoading ? "DSH Tavern" : "DSH Tavern " + currentVersionLabel),
					h("button", {
						type: "button",
						className: "dsh-tavern-sidebar-about-link",
						"aria-haspopup": "dialog",
						onClick: function () { setAboutOpen(true); }
					}, aboutButtonLabel))
				: h("div", {
					className: "dsh-tavern-update",
					"data-tavern-update-host": updateStatus.host,
					onDragOver: function (event) { if (offlineImportAllowed) event.preventDefault(); },
					onDrop: function (event) {
						event.preventDefault();
						if (!offlineImportAllowed) return;
						const file = event.dataTransfer?.files?.[0];
						if (file) void handleOfflineUpdateFile(file);
					}
				},
					h("div", { className: "dsh-tavern-update-row" },
						h("div", { className: "dsh-tavern-update-identity", title: updateStatusLoading ? "DSH Tavern · " + updateHostLabel : "DSH Tavern " + currentVersionLabel + " · " + updateHostLabel },
							h("span", { className: "dsh-tavern-update-identity-wide" }, updateIdentityText),
							h("span", { className: "dsh-tavern-update-identity-compact" }, updateIdentityCompactText)),
						h("button", {
							type: "button",
							className: "dsh-tavern-sidebar-about-link",
							"aria-haspopup": "dialog",
							onClick: function () { setAboutOpen(true); }
						}, aboutButtonLabel),
						updateActions),
                    h(TavernHostCompatibility, { info: hostCompatibility }),
					!updateMessage || updateStatus.phase === "idle" || updateStatus.phase === "loading" || upToDateQuiet || updateAvailableQuiet ? null : h("div", { className: "dsh-tavern-update-status" + (updateStatus.phase === "failed" || updateStatus.phase === "check-failed" || updateStatus.phase === "blocked" || updateStatus.stalled || Boolean(updateStatus.error) ? " error" : ""), role: "status", "data-mobile-update-detail": mobileUpdateDetailVisible ? "visible" : "hidden" }, updateMessage)
				),
				!collapsed ? historyManagerPanel : null,
				!collapsed && (openingPicker || (picking && uiMode === "play") || playPickerPresence.leaving) ? portalOverlay(h("div", { key: "play-picker", className: "dsh-tavern-picker-overlay", "data-leaving": playPickerPresence.leaving ? "true" : undefined, "aria-hidden": playPickerPresence.leaving ? true : undefined, style: { display: playPickerPresence.mounted ? undefined : "none" }, onMouseDown: function (event) { if (!playPickerPresence.leaving && event.target === event.currentTarget) closePicker(); } }, playPickerPresence.leaving && lastPlayPickerRef.current ? lastPlayPickerRef.current : (lastPlayPickerRef.current = playPicker))) : null,
                workbenchPresence.mounted ? portalOverlay(h("div", { key: "card-picker-" + sessionId, className: "dsh-tavern-picker-overlay", inert: workbenchPresence.leaving, "data-leaving": workbenchPresence.leaving ? "true" : undefined, "aria-hidden": workbenchPresence.leaving ? true : undefined, onMouseDown: function (event) { if (!workbenchPresence.leaving && event.target === event.currentTarget) closePicker(); } }, workbenchPresence.leaving && lastCardPickerRef.current ? lastCardPickerRef.current : (lastCardPickerRef.current = cardPicker))) : null,
				cardZipImport ? cardZipImport.element : null
			));
		}

		function register(input) {
			const ctx = input.ctx;
			const slots = input.slots;
			const uiConversation = ctx.get("uiConversation") || ctx.get("conversation");
			// uiWorkspace 由 dsh-client-ui-workspace 提供；缺失时（老宿主/未加载）退化为 sessions.retain。
			function resolveUiWorkspace() {
				try { return ctx.get("uiWorkspace") || null; } catch (_) { return null; }
			}
			ctx.effect(function () {
				// Seed the host layout once so its grid, panel and drag handle share the same width.
				ctx.layout?.panels?.setRightbar?.(Math.round(window.innerWidth * 0.3));
			}, "dsh-tavern: default right sidebar width");
			ctx.effect(function () {
				document.body.classList.add("dsh-tavern-shell-active");
				const releaseLandingStyles = installTavernLandingStyles(document);
				const releaseViewport = installVisualViewportPin(document);
				const releaseBrand = installTavernBrand(document, __TAVERN_BRAND_URLS__);
				const releaseHScroll = installHScroll(window, "capture"); // hidden scrollbars, no sideways-only scrolling on PC
				return function () {
					releaseHScroll();
					releaseBrand();
					releaseViewport();
					releaseLandingStyles();
					document.body.classList.remove("dsh-tavern-shell-active");
				};
			}, "dsh-tavern: shell marker");
			// Keep the native account menu, but present its launcher as Settings.
			ctx.effect(function () {
				const originals = new Map();
				const selector = '[data-slot="settings.launcher"] button[data-signed-out]';
				function sync() {
					const settingsLabel = (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置");
					for (const button of document.querySelectorAll(selector)) {
						if (!originals.has(button)) originals.set(button, button.getAttribute("aria-label"));
						if (button.getAttribute("aria-label") !== settingsLabel) button.setAttribute("aria-label", settingsLabel);
					}
				}
				const observer = new MutationObserver(function (records) {
					for (const record of records) {
						if (record.type === "attributes") {
							const target = record.target;
							if (target && target.nodeType === 1 && target.matches && target.matches(selector)) { sync(); return; }
							continue;
						}
						for (const node of record.addedNodes) {
							if (node && node.nodeType === 1 && ((node.matches && node.matches(selector)) || (node.querySelector && node.querySelector(selector)))) { sync(); return; }
						}
					}
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
				sync();
				return function () {
					observer.disconnect();
					for (const [button, label] of originals) {
						if (label === null) button.removeAttribute("aria-label");
						else button.setAttribute("aria-label", label);
					}
				};
			}, "dsh-tavern: settings launcher label");
			// Until the session list first loads, the host cannot tell whether it will
			// restore the last conversation, so it paints the hero and then jumps away.
			// Keep the hero blank while the list is pending.
			ctx.effect(function () {
				const list = ctx.sessions && ctx.sessions.list;
				if (!list) return function () {};
				function sync() { document.body.classList.toggle("dsh-tavern-sessions-pending", list.getSnapshot().phase === "pending"); }
				const unsubscribe = list.subscribe(sync);
				sync();
				return function () { unsubscribe(); document.body.classList.remove("dsh-tavern-sessions-pending"); };
			}, "dsh-tavern: hide hero until sessions load");
			// The host hero shows its own mark and headline; the tavern lockup replaces both.
			ctx.effect(() => slots.inject("conversation.hero.brand.mark", () => slots.register(
				{ name: "conversation.hero.brand.mark" },
				function () { return React.createElement("span", { className: "dsh-tavern-hero-lockup dsh-tavern-lockup", role: "img", "aria-label": "DSH Tavern" }); }
			)), "dsh-tavern: hero brand");
			ctx.effect(() => slots.inject("sidebar.brand.mark", () => slots.register(
				{ name: "sidebar.brand.mark", priority: -1 },
				function (props) { const size = (props && props.size) || 24; return React.createElement("span", { className: "dsh-tavern-logo", "aria-hidden": "true", style: { width: size + 4, height: size + 4 } }); }
			)), "dsh-tavern: sidebar brand mark");
			// Whether the left drawer is open on narrow layouts, as of the last render. Opening the right
			// column used to close it as a side effect; now that it stays shut (#213), close the drawer here.
			let sidebarWide = false;
			function closeNarrowSidebar() {
				const frame = typeof document !== "undefined" ? document.querySelector('[data-slot="root"] > [class*="_frame"]') : null;
				if (frame && frame.hasAttribute("data-sidebar-collapsed")) { sidebarWide = false; return; }
				if (sidebarWide) { sidebarWide = false; ctx.layout.toggleSidebar(); }
			}
			ctx.effect(() => slots.inject("sidebar.workspaces", () => slots.register(
				{ name: "sidebar.workspaces", priority: -1, children: { "tavern.sidebar.chrome": { kind: "list", scope: "root" } } },
				function (props) { sidebarWide = Boolean(props.wide); return React.createElement(TavernSidebar, Object.assign({}, props, {
					collapsed: !props.wide,
					embedded: true,
					closeNarrowSidebar: closeNarrowSidebar,
					sessions: createSessionCompat(ctx.sessions, resolveUiWorkspace(ctx)),
					workspaces: ctx.workspaces,
					conversationHost: createConversationHostAdapter(ctx),
                    executeSlash: createTavernFrameSlashExecutor(ctx),
					theme: ctx.theme,
					// play saves keep their own name in the Tavern chat; the host
					// session title (shown in the conversation header) follows the card name.
					renameChat: async function (sessionId, title) {
						await rpc("renameConversation", { sessionId: sessionId, title: title }, sessionId);
						notifyTavernDataChanged(["sessions"], "conversation.rename");
					},
					favoriteChat: async function (sessionId, favorite) {
						await rpc("setConversationFavorite", { sessionId: sessionId, favorite: Boolean(favorite) }, sessionId);
						notifyTavernDataChanged(["sessions"], "conversation.favorite");
					},
					syncHostTitle: async function (sessionId, title) {
						const session = ctx.sessions.binding(sessionId)?.session;
						if (session === undefined) return false;
						const result = await session.rename(title);
						return Boolean(result && result.ok);
					},
					renameSession: async function (sessionId, title) {
						const session = ctx.sessions.binding(sessionId)?.session;
						if (session === undefined) throw new Error((globalThis.__dshTavernT?.("sidebar.69ef375f") ?? "找不到该对话"));
						const result = await session.rename(title);
						if (!result.ok) throw new Error(result.error.message);
						await rpc("renameConversation", { sessionId: sessionId, title: title }, sessionId);
						notifyTavernDataChanged(["sessions"], "conversation.rename");
					},
					archiveSession: function (sessionId, options) { return options !== undefined ? ctx.workspaces.archiveSession(sessionId, options) : ctx.workspaces.archiveSession(sessionId); },
					toggleSidebar: function () { if (props.wide) ctx.layout.toggleSidebar(); else props.expandSidebar(); },
					// Entering a game or the card workspace opens these tabs beside it. On phone-width
					// layouts the right column covers the story, so leave it closed and show the story (#213).
					openConversationSettingsTab: async function (sessionId) {
						if (narrowLayout()) return closeNarrowSidebar();
						if (tavernSettingsTabsShownFor === sessionId) return;
						// Claim before awaiting the setting, so a second call during the read cannot open twice.
						tavernSettingsTabsShownFor = sessionId;
						// The setting is off: release the claim, so turning it on later still opens the tabs.
						if (!await tavernAutoOpenStatus.read()) { if (tavernSettingsTabsShownFor === sessionId) tavernSettingsTabsShownFor = ""; return; }
						// The column already shows one of these pages (it was never closed, or the sidebar remounted):
						// opening again expands the column and focuses the page, pulling it over the story for nothing.
						if (tavernRightColumnShowing(ctx, ["dsh-tavern:conversation-settings", "dsh-tavern:status"])) return;
						const opened = await openTavernSidebarTab(ctx, { type: "dsh-tavern:conversation-settings" }, { sessionId: sessionId }) && await openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId: sessionId });
						// Not opened (the player already moved on, or the host refused): try again next time this game is entered.
						if (!opened) { if (tavernSettingsTabsShownFor === sessionId) tavernSettingsTabsShownFor = ""; return; }
						expandTavernRightColumn(ctx);
					},
					openBackupImport: async function (sessionId, file) {
						if (narrowLayout()) closeNarrowSidebar();
						if (await transferFeature.openImport(ctx, sessionId, file)) expandTavernRightColumn(ctx);
					},
					openCardLibraryTab: function (sessionId, cardPath) {
						if (narrowLayout()) return closeNarrowSidebar();
						const meta = cardPath ? { cardPath: cardPath } : null;
						const opened = openTavernSidebarTab(ctx, { type: "dsh-tavern:cards", meta: meta }, { sessionId: sessionId });
						if (cardPath) {
							return Promise.resolve(opened).then(function (ok) {
								if (ok) expandTavernRightColumn(ctx);
								return ok;
							});
						}
						return opened;
					},
					openPresetLibraryTab: function (sessionId) { if (narrowLayout()) return closeNarrowSidebar(); return openTavernSidebarTab(ctx, { type: "dsh-tavern:presets" }, { sessionId: sessionId }); },
					openWorldBookLibraryTab: function (sessionId) { if (narrowLayout()) return closeNarrowSidebar(); return openTavernSidebarTab(ctx, { type: "dsh-tavern:worldbooks" }, { sessionId: sessionId }); },
					openResourcesTab: function (sessionId) { if (narrowLayout()) return closeNarrowSidebar(); return openTavernSidebarTab(ctx, { type: "dsh-tavern:resources" }, { sessionId: sessionId }); },
					openPluginModeTab: async function (sessionId, tabId) {
						if (narrowLayout()) return closeNarrowSidebar();
						if (!tabId) return false;
						if (tavernPluginModeTabShownFor === sessionId) return true;
						if (ctx.betterSidebar && typeof ctx.betterSidebar.getTab === "function" && !ctx.betterSidebar.getTab(tabId)) return false;
						tavernPluginModeTabShownFor = sessionId;
						if (tavernRightColumnShowing(ctx, [tabId])) return true;
						const opened = await openTavernSidebarTab(ctx, { type: tabId }, { sessionId: sessionId });
						if (!opened) { if (tavernPluginModeTabShownFor === sessionId) tavernPluginModeTabShownFor = ""; return false; }
						expandTavernRightColumn(ctx);
						return true;
					},
					appendMention: input.appendMention,
					appendDraftBlock: input.appendDraftBlock,
					injectTaskPrompt: input.injectTaskPrompt,
					cleanWorkspaceDraft: input.cleanWorkspaceDraft
				})); }
			)), "dsh-tavern: Tavern workspace browser");
		}
		return Object.freeze({ register: register });
		}
		const tavernShellFeature = createTavernShellFeatureModule();
