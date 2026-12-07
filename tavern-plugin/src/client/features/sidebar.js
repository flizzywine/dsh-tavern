		function createTavernShellFeatureModule() {
		// @include modules/host-compatibility.js
		// @include modules/auto-open-tabs.js
		let tavernSettingsTabsShownFor = "", tavernPluginModeTabShownFor = "", sidebarStartupHandled = false;
		function tavernPluginModeTabs(tasks) {
			return (Array.isArray(tasks) ? tasks : [])
				.filter(e => e && typeof e.task === "string" && e.task && e.modeTab && typeof e.modeTab.label === "string" && e.modeTab.label)
				.slice()
				.sort((a, b) => {
					const ao = Number.isFinite(a.modeTab.order) ? a.modeTab.order : (Number.isFinite(a.order) ? a.order : 100);
					const bo = Number.isFinite(b.modeTab.order) ? b.modeTab.order : (Number.isFinite(b.order) ? b.order : 100);
					return ao - bo || String(a.task).localeCompare(String(b.task));
				});
		}
		function tavernSessionUiMode(item, modeTabs) {
			if (!item) return "play";
			if (groupOfMode(item.mode) === "play") return "play";
			const task = typeof item.task === "string" ? item.task : "";
			if (task && modeTabs && (typeof modeTabs.has === "function" ? modeTabs.has(task) : Array.isArray(modeTabs) && modeTabs.some(e => e && e.task === task)))
				return "task:" + task;
			return "card";
		}
		function expandTavernRightColumn(ctx) {
			try {
				const col = typeof ctx.get === "function" ? ctx.get("sidebarRight") : null;
				if (col && typeof col.isExpanded === "function" && col.isExpanded() === false && typeof col.toggleExpanded === "function") col.toggleExpanded();
			} catch (_) {}
		}
		function createTavernSettingReader(extract, initial) {
			let value = initial, loaded = null;
			function load() {
				loaded = rpc("getTavernSettings").then(res => (value = extract(res && res.settings)), () => value);
				return loaded;
			}
			if (typeof window.addEventListener === "function") window.addEventListener("dsh-tavern-settings-changed", () => { void load(); });
			return { read: () => (loaded || load()).then(() => value), refresh: load };
		}
		const tavernAutoOpenStatus = createTavernSettingReader(s => !(s && s.autoOpenStatusPanel === false), true);
		const tavernHistoryOrderPreference = createTavernSettingReader(s => s && s.recentReplyFirst === true ? "recent" : "created", "created");

		const emptySessionStatus = new Map();
		function noSessionStatus() { return emptySessionStatus; }
		function useTavernSessionStatus(props) {
			const hook = props && typeof props.useSessionStatus === "function" ? props.useSessionStatus : noSessionStatus;
			return hook(statuses => statuses);
		}
		function useWindowListener(type, handler, deps, capture) {
			const ref = React.useRef(handler);
			ref.current = handler;
			React.useEffect(() => {
				const fn = e => ref.current(e);
				window.addEventListener(type, fn, capture);
				return () => window.removeEventListener(type, fn, capture);
			}, deps);
		}
		// Keeps mobile fixed sidebar clear of the host's bottom Settings bar without forcing frame-0 sync layout.
		const HOST_FOOT_VARS = ["--dsh-tavern-host-foot-inset", "--dsh-tavern-host-foot-bottom", "--dsh-tavern-host-settings-inset", "--dsh-tavern-host-settings-h"];
		function useHostFootInset(collapsed) {
			React.useEffect(() => () => {
				const root = typeof document !== "undefined" && document.documentElement;
				if (root) HOST_FOOT_VARS.forEach(v => root.style.removeProperty(v));
			}, []);
			React.useEffect(() => {
				if (collapsed || typeof document === "undefined" || typeof window === "undefined") return () => {};
				const root = document.documentElement;
				let frame = 0, watched = [];
				const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => schedule()) : null;
				const syncWatch = targets => {
					if (!observer) return;
					const next = [];
					for (const el of targets) if (el && next.indexOf(el) === -1) next.push(el);
					if (next.length === watched.length && next.every((el, idx) => el === watched[idx])) return;
					watched.forEach(el => observer.unobserve(el));
					watched = next;
					watched.forEach(el => observer.observe(el));
				};
				const setPxVar = (name, px) => {
					if (px > 0) { const next = px + "px"; if (root.style.getPropertyValue(name) !== next) root.style.setProperty(name, next); }
					else if (root.style.getPropertyValue(name) !== "") root.style.removeProperty(name);
				};
				const clearVars = () => HOST_FOOT_VARS.forEach(v => { if (root.style.getPropertyValue(v) !== "") root.style.removeProperty(v); });
				function measure() {
					frame = 0;
					const own = document.querySelector(".dsh-tavern-sidebar:not(.collapsed)");
					const region = own && own.closest ? own.closest('[data-slot="sidebar.workspaces"]') : null;
					let area = region ? region.parentElement : null, column = area ? area.parentElement : null;
					if (area && column) {
						let ca = area, cc = column;
						while (cc && cc !== document.body && cc !== document.documentElement && !cc.matches('[data-slot="root"], [data-mobile-nav="frame"], [class*="_frame"]')) {
							if (cc.querySelector('[data-slot="sidebar.settings"], [class*="_footArea"]')) { area = ca; column = cc; break; }
							ca = cc; cc = cc.parentElement;
						}
					}
					if (!own || !area || !column || window.getComputedStyle(own).position !== "fixed") { clearVars(); return; }
					const settingsSlot = column.querySelector('[data-slot="sidebar.settings"]');
					const footArea = column.querySelector('[class*="_footArea"]') || (settingsSlot && settingsSlot.parentElement !== column ? settingsSlot.parentElement : null);
					const settingsButton = settingsSlot ? settingsSlot.querySelector("button") : null;
					const ownBox = own.getBoundingClientRect(), areaBox = area.getBoundingClientRect();
					if (ownBox.height <= 0 || areaBox.height <= 0) {
						syncWatch([column, area, footArea, settingsButton]);
						return;
					}
					const areaBottom = areaBox.bottom;
					let anchor = null, settingsBox = null;
					for (let node = settingsSlot; node && node !== column; node = node.parentElement) {
						if (node !== settingsSlot && node.querySelector('[class*="_footerActions"], [data-slot="sidebar.footer.action"]')) break;
						const box = node.getBoundingClientRect();
						if (box.height > 0 && box.top >= areaBottom - 1) { anchor = box.top; break; }
					}
					if (settingsButton) {
						const box = settingsButton.getBoundingClientRect();
						if (box.height > 0 && box.top >= areaBottom - 1) { settingsBox = box; if (anchor === null) anchor = box.top; }
					}
					const footInset = Math.max(0, Math.round(ownBox.bottom - (anchor === null ? (settingsSlot ? ownBox.bottom : areaBottom) : anchor)));
					setPxVar("--dsh-tavern-host-foot-inset", footInset);
					if (settingsBox) {
						const padLeft = parseFloat(window.getComputedStyle(own).paddingLeft) || 0;
						setPxVar("--dsh-tavern-host-foot-bottom", Math.max(0, Math.round(ownBox.bottom - settingsBox.bottom)));
						setPxVar("--dsh-tavern-host-settings-inset", Math.max(0, Math.ceil(settingsBox.right - (ownBox.left + padLeft)) + 8));
						setPxVar("--dsh-tavern-host-settings-h", Math.max(0, Math.round(settingsBox.height)));
					} else {
						setPxVar("--dsh-tavern-host-foot-bottom", settingsSlot ? 0 : footInset);
						setPxVar("--dsh-tavern-host-settings-inset", 0);
						setPxVar("--dsh-tavern-host-settings-h", 0);
					}
					syncWatch([column, area, footArea, settingsButton]);
				}
				const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
				schedule();
				window.addEventListener("resize", schedule);
				window.visualViewport?.addEventListener("resize", schedule);
				return () => {
					window.removeEventListener("resize", schedule);
					window.visualViewport?.removeEventListener("resize", schedule);
					observer?.disconnect();
					if (frame) window.cancelAnimationFrame(frame);
				};
			}, [collapsed]);
		}

		function renderTavernUpdateBlock(updateStatus, hostCompatibility, { isBusy, checkUpdate, performUpdate, cancelUpdate }) {
			const h = React.createElement;
			if (updateStatus.host === "desktop") return h(TavernHostCompatibility, { info: hostCompatibility });
			if (updateStatus.pluginManaged) return null;
			const phase = updateStatus.phase, warn = updateStatus.checkWarning ? " · " + updateStatus.checkWarning : "";
			const latestBuild = (updateStatus.latestCommit || "").slice(0, 7) || updateStatus.latestVersion || "";
			const msgByPhase = {
				checking: (globalThis.__dshTavernT?.("sidebar.ca226aa9") ?? "正在向 GitHub 核实最新构建…"),
				"up-to-date": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.763aa245", { p0: warn }) : ("✓ 未发现更新构建" + warn)),
				"update-available": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.56eeeee9", { p0: latestBuild, p1: warn }) : ("发现新构建 " + latestBuild + warn)),
				"repair-required": (globalThis.__dshTavernT?.("sidebar.56e63f38") ?? "当前构建需要修复安装") + (updateStatus.error ? "：" + updateStatus.error : (globalThis.__dshTavernT?.("sidebar.5925b4fd") ?? "，没有发现更新构建。")),
				running: (updateStatus.stage ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.85b01186", { p0: updateStatus.stage }) : ("当前阶段：" + updateStatus.stage + "。")) : "") + (updateStatus.error || (updateStatus.stalled ? (globalThis.__dshTavernT?.("sidebar.528babd1") ?? "更新暂时没有新进展，安装进程仍在运行。请等待安全停止后再重试。") : (globalThis.__dshTavernT?.("sidebar.84b4298f") ?? "正在下载并安装，期间页面可能暂时断开…"))),
				cancelling: updateStatus.error || (globalThis.__dshTavernT?.("sidebar.64f089d6") ?? "正在取消更新并等待安装进程停止，请勿同时重新安装。"),
				blocked: updateStatus.error || (globalThis.__dshTavernT?.("sidebar.fa3ab658") ?? "安装进程尚未确认停止，暂时不能重试。请等待安全停止后再操作。"),
				"installed-restart-required": updateStatus.error || (globalThis.__dshTavernT?.("sidebar.1a7370af") ?? "程序文件已更新，但自动重启失败。请手动重启 DSH Tavern。"),
				"restart-required": (globalThis.__dshTavernT?.("sidebar.f6c712ef") ?? "请重启 DeepSeek Harness 以加载新版插件。"),
				completed: updateStatus.host === "desktop" ? (globalThis.__dshTavernT?.("sidebar.3700408c") ?? "更新完成，请重启 DeepSeek Harness。")
					: updateStatus.host === "android" ? (globalThis.__dshTavernT?.("sidebar.a69b3b09") ?? "Android 更新完成，3088 服务已加载新版；界面仍是旧版时请关闭并重开酒馆工作台。")
					: (globalThis.__dshTavernT?.("sidebar.20129da6") ?? "更新完成，请刷新页面。"),
				failed: updateStatus.error || (globalThis.__dshTavernT?.("sidebar.45a48519") ?? "更新失败，请稍后重试。"),
				"check-failed": updateStatus.error || (globalThis.__dshTavernT?.("sidebar.45a48519") ?? "更新失败，请稍后重试。")
			};
			const updateMessage = msgByPhase[phase] ?? (globalThis.__dshTavernT?.("sidebar.b6664fa5") ?? "尚未检查更新");
			const currentVersion = updateStatus.currentVersion && updateStatus.currentVersion !== "unknown" ? "v" + updateStatus.currentVersion : (globalThis.__dshTavernT?.("common.63f7b91a") ?? "版本未知");
			const currentCommit = (updateStatus.currentCommit || "").slice(0, 7) || (globalThis.__dshTavernT?.("sidebar.d33bee13") ?? "构建未知");
			const hostLabel = { desktop: (globalThis.__dshTavernT?.("sidebar.5565e4ed") ?? "Desktop 版"), next: (globalThis.__dshTavernT?.("sidebar.42082f75") ?? "Next 版"), android: (globalThis.__dshTavernT?.("sidebar.aaf53c01") ?? "Android 版") }[updateStatus.host] || (globalThis.__dshTavernT?.("sidebar.f0caff2b") ?? "命令行版");
			const loading = phase === "loading", upToDateQuiet = phase === "up-to-date" && !updateStatus.checkWarning;
			const availableQuiet = phase === "update-available" && !updateStatus.checkWarning && Boolean(latestBuild);
			const dshLabel = hostCompatibility?.version ? " · DSH " + hostCompatibility.version : "";
			const wideText = loading ? "DSH Tavern" : "DSH Tavern " + currentVersion + dshLabel + " · " + currentCommit + (availableQuiet ? " → " + latestBuild : "");
			const compactText = loading ? "DSH Tavern" : currentVersion + " · " + currentCommit + (phase === "update-available" && latestBuild ? " → " + latestBuild : "");
			const awaitingRestart = phase === "completed" && updateStatus.host === "desktop" && updateStatus.requiresRestart;
			const cancelSupported = (phase === "running" || phase === "cancelling") && updateStatus.cancellable === true;
			const mobileDetailVisible = ["running", "cancelling", "blocked", "completed", "failed", "repair-required", "installed-restart-required", "restart-required"].includes(phase);
			const checkBtnLabel = awaitingRestart ? (globalThis.__dshTavernT?.("sidebar.363d6b9d") ?? "请重启 Desktop")
				: ({ checking: (globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…"), running: (globalThis.__dshTavernT?.("common.30ea1651") ?? "正在更新…"), cancelling: (globalThis.__dshTavernT?.("sidebar.6bc0d687") ?? "正在取消…"), blocked: (globalThis.__dshTavernT?.("sidebar.12950857") ?? "等待安全停止"), "installed-restart-required": (globalThis.__dshTavernT?.("sidebar.f6c8c46b") ?? "请手动重启"), "restart-required": (globalThis.__dshTavernT?.("sidebar.a29a2f7d") ?? "重启 Desktop 后可用") }[phase]
				|| (upToDateQuiet ? (globalThis.__dshTavernT?.("sidebar.97568d7a") ?? "✓ 已是最新") : (globalThis.__dshTavernT?.("common.a6df3858") ?? "检查更新")));
			const actions = phase === "update-available" || phase === "repair-required"
				? h("div", { className: "dsh-tavern-update-actions" },
					h("button", { className: "dsh-tavern-update-button", onClick: checkUpdate }, (globalThis.__dshTavernT?.("common.a6df3858") ?? "检查更新")),
					h("button", { className: "dsh-tavern-update-button primary", onClick: performUpdate }, phase === "repair-required" ? (globalThis.__dshTavernT?.("sidebar.83e57eee") ?? "修复安装") : (globalThis.__dshTavernT?.("sidebar.08803ecc") ?? "进行更新")))
				: h("div", { className: "dsh-tavern-update-actions" },
					h("button", { className: "dsh-tavern-update-button", disabled: isBusy || awaitingRestart || phase === "restart-required" || phase === "installed-restart-required", onClick: checkUpdate }, checkBtnLabel),
					cancelSupported ? h("button", { className: "dsh-tavern-update-button", disabled: phase === "cancelling", onClick: cancelUpdate }, phase === "cancelling" ? (globalThis.__dshTavernT?.("sidebar.6bc0d687") ?? "正在取消…") : (globalThis.__dshTavernT?.("sidebar.d00d1d7d") ?? "取消更新")) : null);
			const showStatus = updateMessage && phase !== "idle" && phase !== "loading" && !upToDateQuiet && !availableQuiet;
			const isError = phase === "failed" || phase === "check-failed" || phase === "blocked" || updateStatus.stalled;
			return h("div", { className: "dsh-tavern-update" },
				h("div", { className: "dsh-tavern-update-row" },
					h("div", { className: "dsh-tavern-update-identity", title: (loading ? "DSH Tavern · " : "DSH Tavern " + currentVersion + " · ") + hostLabel },
						h("span", { className: "dsh-tavern-update-identity-wide" }, wideText),
						h("span", { className: "dsh-tavern-update-identity-compact" }, compactText)),
					actions),
				h(TavernHostCompatibility, { info: hostCompatibility }),
				showStatus ? h("div", { className: "dsh-tavern-update-status" + (isError ? " error" : ""), role: "status", "data-mobile-update-detail": mobileDetailVisible ? "visible" : "hidden" }, updateMessage) : null);
		}

		// History rows mount one screen at a time so drawer reveal animation stays fast.
		const SIDE_HISTORY_WINDOW = 24, SIDE_HISTORY_WINDOW_STEP = 12;
		const historyStatusOptions = [
			{ value: "all", label: (globalThis.__dshTavernT?.("sidebar.1a4c26d9") ?? "全部状态") }, { value: "dialogue", label: (globalThis.__dshTavernT?.("sidebar.60d67883") ?? "有交互") },
			{ value: "opening", label: (globalThis.__dshTavernT?.("common.f336e1e2") ?? "仅开场") }, { value: "archived", label: (globalThis.__dshTavernT?.("sidebar.5cfbea2b") ?? "已归档") }
		];

		function HistoryManagerCheck({ checked, label, disabled, onToggle, className, children }) {
			const h = React.createElement;
			return h("button", { type: "button", role: "checkbox", className: "ap-pack-check dsh-tavern-history-manager-check" + (className ? " " + className : ""), "aria-checked": checked, "aria-label": label, disabled, onClick: onToggle },
				h("span", { className: "ap-check-mark", "aria-hidden": "true" }, checked === "mixed" ? h("i", { className: "ap-check-dash" }) : checked ? h(InlineGlyph, { name: "check" }) : null),
				children);
		}

		function HistoryGroupHead({ group, expanded, busy, onToggle, onNewPlay, onManage, children }) {
			const h = React.createElement;
			const menu = packUi.useContextMenu({
				label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: group.name }) : (group.name + " 操作")),
				content: close => h(React.Fragment, null,
					group.path ? h(packUi.MenuItem, { disabled: busy, onClick: () => { close(); onNewPlay(); } }, (globalThis.__dshTavernT?.("sidebar.89a30b11") ?? "新建游戏")) : null,
					h(packUi.MenuItem, { onClick: () => { close(); onToggle(); } }, expanded ? (globalThis.__dshTavernT?.("sidebar.e9132e60") ?? "折叠") : (globalThis.__dshTavernT?.("common.b0e24833") ?? "展开")),
					h(packUi.MenuItem, { onClick: () => { close(); onManage(); } }, (globalThis.__dshTavernT?.("common.92b0171a") ?? "管理存档…")))
			});
			return h(React.Fragment, null,
				h("button", Object.assign({ className: "dsh-tavern-history-group-toggle", "aria-expanded": expanded, title: group.path || group.name, onClick: onToggle }, menu.target, menu.trigger), children),
				menu.layer);
		}

		function HistoryCardFilter({ options, value, onChange }) {
			const h = React.createElement, popup = useInlinePopup({ focusSelector: "input" }), popupId = React.useId();
			const [query, setQuery] = React.useState("");
			const all = { value: "all", label: (globalThis.__dshTavernT?.("sidebar.63f577c7") ?? "全部人物卡") };
			const current = options.find(o => o.value === value) || all, needle = query.trim().toLowerCase();
			const matches = needle ? options.filter(o => o.label.toLowerCase().includes(needle) || o.path.toLowerCase().includes(needle)) : [all, ...options];
			const choose = next => { onChange(next); popup.close(true); };
			const open = () => { setQuery(""); popup.setOpen(true); };
			function searchKeys(event) {
				if (event.nativeEvent.isComposing) return;
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					const buttons = popup.pop.current.querySelectorAll('[role="menuitemradio"]');
					event.preventDefault();
					buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1]?.focus();
				} else if (event.key === "Enter" && needle && matches.length) { event.preventDefault(); choose(matches[0].value); }
			}
			return h("div", { className: "dsh-tavern-history-manager-select fork-inline-anchor", ref: popup.root, onKeyDown: e => { if (!e.nativeEvent.isComposing) popup.keys(e); else if (e.key === "Escape") e.stopPropagation(); } },
				h("button", { type: "button", className: "dsh-tavern-history-card-trigger", ref: popup.trigger, title: current.label,
					"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.75e982e2", { p0: current.label }) : ("按人物卡筛选：" + current.label)),
					"aria-haspopup": "dialog", "aria-expanded": popup.open, "aria-controls": popup.open ? popupId : undefined,
					onClick: () => popup.open ? popup.close(false) : open(),
					onKeyDown: e => { if (!popup.open && e.key === "ArrowDown") { e.preventDefault(); open(); } } },
					h("span", { className: "fork-inline-text" }, current.label), h(InlineGlyph, { name: "chevDown" })),
				popup.open ? popup.layer({ id: popupId, className: "fork-inline-pop dsh-tavern-history-card-popup", role: "dialog", "aria-label": (globalThis.__dshTavernT?.("sidebar.cf3a8327") ?? "筛选人物卡") },
					h(SearchBox, { bare: true, inputClassName: "dsh-tavern-library-search", label: (globalThis.__dshTavernT?.("sidebar.3bf06981") ?? "搜索人物卡"), value: query, onChange: setQuery, onKeyDown: searchKeys, inputProps: { autoComplete: "off" } }),
					matches.length ? h("div", { className: "dsh-tavern-history-card-options", role: "menu", "aria-label": (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), onKeyDown: inlineMenuKeys },
						matches.map(option => h("button", { key: option.value, type: "button", className: "fork-inline-option", role: "menuitemradio", "aria-checked": option.value === current.value, title: option.path || option.label, onClick: () => choose(option.value) },
							h("span", { className: "dsh-tavern-history-card-option-text" }, option.label, option.duplicate ? h("small", { className: "fork-inline-text" }, option.path) : null),
							option.value === current.value ? h(InlineGlyph, { name: "check" }) : null)))
						: h("p", { className: "dsh-tavern-history-card-empty", role: "status" }, (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"))) : null);
		}

		function TavernSidebar(props) {
			const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId), collapsed = props.collapsed;
			const current = props.useSessions(s => mainSessionId(s) || "");
			const summaries = props.useSessions(s => s.byId);
			const liveStatus = useTavernSessionStatus(props);
			const workspaceId = props.useWorkspaces(s => props.conversationHost.workspaceId(s, current));
			const archivedSessionIds = props.useWorkspaces(s => s.archivedSessionIds);
			const archivedSessions = React.useMemo(() => new Set(archivedSessionIds), [archivedSessionIds]);
			const [cards, setCards] = React.useState([]);
			const [initialResources, setInitialResources] = React.useState([]);
			const [selectedInitialResources, setSelectedInitialResources] = React.useState({});
			const [history, setHistory] = React.useState([]);
			const [historyOrder, setHistoryOrder] = React.useState("created");
			const reloadHistoryOrder = stillWanted => tavernHistoryOrderPreference.refresh().then(order => {
				if (typeof stillWanted === "function" ? stillWanted() : true) setHistoryOrder(tavernHistoryOrder(order));
				return order;
			});
			const removingChats = React.useSyncExternalStore(tavernChatRemovals.subscribe, tavernChatRemovals.getSnapshot);
			const listedHistory = React.useMemo(() => removingChats.size ? history.filter(i => !removingChats.has(i.chatId)) : history, [history, removingChats]);
			const unarchivedHistory = React.useMemo(() => listedHistory.filter(i => !archivedSessions.has(i.sessionId)), [listedHistory, archivedSessions]);
			const [historyGroupState, setHistoryGroupState] = React.useState(() => {
				try { const v = JSON.parse(window.localStorage.getItem("dsh-tavern-history-groups") || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch (_) { return {}; }
			});
			const activeHistoryItem = history.find(i => i.sessionId === current && isPlayMode(i.mode));
			const activeHistoryGroup = activeHistoryItem ? tavernHistoryCardKey(activeHistoryItem) : "";
			React.useEffect(() => { if (activeHistoryGroup) setHistoryGroupState(prev => ({ ...prev, [activeHistoryGroup]: true })); }, [current, activeHistoryGroup]);
			React.useEffect(() => { try { window.localStorage.setItem("dsh-tavern-history-groups", JSON.stringify(historyGroupState)); } catch (_) {} }, [historyGroupState]);
			const [picking, setPicking] = React.useState(false), [busy, setBusy] = React.useState(false);
			const [openingCardName, setOpeningCardName] = React.useState(""), [cardsLoading, setCardsLoading] = React.useState(false);
			const [cardImportStatus, setCardImportStatus] = React.useState("");
			const cardImporting = React.useRef(false);
			const cardBatch = useCardBatchDeletion(cards, busy, setBusy, refresh, props.archiveSession);
			const organization = useLibraryOrganization(cards, busy, refresh, err => setError(err), cardBatch, "play");
			const workbenchOrganization = useLibraryOrganization(cards, busy, refresh, err => setError(err), {}, "workbench");
			const playExport = useDshCardExport({ sessionId: "" });
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("sidebar.a01a89f8") ?? "左侧栏操作"));
			const [uiMode, setUiMode] = React.useState("play"), [trustedCardMode, setTrustedCardMode] = React.useState(true);
			const [cardEntry, setCardEntry] = React.useState(""), [moreWorkbenchTasksOpen, setMoreWorkbenchTasksOpen] = React.useState(false);
			const [pluginWorkbenchTasks, setPluginWorkbenchTasks] = React.useState([]), [workbenchTasksLoaded, setWorkbenchTasksLoaded] = React.useState(false);
			const uiExtensionsVersion = typeof useTavernUiExtensions === "function" ? useTavernUiExtensions() : 0;
			const pluginModeTabs = React.useMemo(() => tavernPluginModeTabs(pluginWorkbenchTasks), [pluginWorkbenchTasks]);
			const pluginModeByTask = React.useMemo(() => new Map(pluginModeTabs.map(e => [e.task, e])), [pluginModeTabs]);
			const activePluginMode = uiMode.startsWith("task:") ? (pluginModeTabs.find(e => "task:" + e.task === uiMode) || null) : null;
			React.useEffect(() => { if (uiMode.startsWith("task:") && workbenchTasksLoaded && !activePluginMode) setUiMode("card"); }, [uiMode, workbenchTasksLoaded, activePluginMode]);
			const [openingPicker, setOpeningPicker] = React.useState(null), [expandedPreviews, setExpandedPreviews] = React.useState({});
			const [historyManagerOpen, setHistoryManagerOpen] = React.useState(false);
			useWindowFullscreen((!collapsed && picking) || historyManagerOpen);
			const [managerQuery, setManagerQuery] = React.useState(""), [managerCardFilter, setManagerCardFilter] = React.useState("all");
			const [managerStatusFilter, setManagerStatusFilter] = React.useState("all");
			const [managerFoldedGroups, setManagerFoldedGroups] = React.useState(() => new Set());
			const [managerArchiveExpanded, setManagerArchiveExpanded] = React.useState(false);
			const [managerRenaming, setManagerRenaming] = React.useState(null);
			const managerMenu = useInlinePopup({ alignEnd: true }), [managerMenuSession, setManagerMenuSession] = React.useState(null);
			React.useEffect(() => { if (!historyManagerOpen) managerMenu.setOpen(false); }, [historyManagerOpen]);
			const [debugTargetPicker, setDebugTargetPicker] = React.useState(null), [debugAttachBusy, setDebugAttachBusy] = React.useState(false);
			const attemptedPreviewIds = React.useRef(new Set());
			const cardUpdate = useTavernCardUpdate({ call, onChanged: async path => {
				await refresh(); notifyDataChanged(["cards"]);
				if (openingPicker?.card?.path === path) { setOpeningPicker(null); playPrewarmRef.current.cancel(); }
			} });
			const playActions = useTavernCardActions({ busy, setBusy, refresh, onError: setError, onNotice: setCardImportStatus, archiveSession: props.archiveSession, update: cardUpdate,
				exportCard: item => { if (playExport.open) playExport.open(item, { hasImage: item.hasImage }); },
				select: path => { cardBatch.begin([path]); } });
			const playCardMenu = item => close => h(TavernCardMenu, { card: item, actions: playActions, organization, close });
			const pickerOpen = !collapsed && (picking || historyManagerOpen || cardUpdate.open);
			const portalOverlay = node => node && typeof ReactDOM !== "undefined" && ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && document.body ? ReactDOM.createPortal(node, document.body) : node;
			React.useEffect(() => {
				if (!pickerOpen) return;
				document.body.classList.add("dsh-tavern-picker-open");
				return () => document.body.classList.remove("dsh-tavern-picker-open");
			}, [pickerOpen]);
			useHostFootInset(collapsed);

			const [chatImport, setChatImport] = React.useState(null), [importProgress, setImportProgress] = React.useState("");
			const chatImportFile = React.useRef(null), [pendingOpen, setPendingOpen] = React.useState(null);
			const historyMenu = useInlinePopup({ alignEnd: true }), [menuSessionId, setMenuSessionId] = React.useState(null);
			const menuSession = historyMenu.open ? menuSessionId : null;
			const setMenuSession = sid => { setMenuSessionId(sid); historyMenu.setOpen(sid !== null); };
			const [archiveExpanded, setArchiveExpanded] = React.useState(false);
			const [selectedChats, setSelectedChats] = React.useState([]), [deleteNotice, setDeleteNotice] = React.useState("");
			const [historyWindow, setHistoryWindow] = React.useState(SIDE_HISTORY_WINDOW), sideListRef = React.useRef(null);
			React.useEffect(() => { if (collapsed) { setHistoryWindow(SIDE_HISTORY_WINDOW); setMenuSession(null); } }, [collapsed]);
			React.useEffect(() => {
				setSelectedChats([]); setMenuSession(null); setDeleteNotice(""); setArchiveExpanded(false);
				setHistoryManagerOpen(false); setManagerQuery(""); setManagerCardFilter("all"); setManagerStatusFilter("all"); setManagerRenaming(null);
			}, [uiMode]);
			useWindowListener("keydown", e => {
				if (!historyManagerOpen || e.key !== "Escape" || e.isComposing || managerRenaming || overlayEscape(e)) return;
				e.stopPropagation(); setHistoryManagerOpen(false); setMenuSession(null);
			}, [historyManagerOpen, managerRenaming], true);
			const previewBackfillMounted = React.useRef(true);
			React.useEffect(() => () => { previewBackfillMounted.current = false; }, []);
			React.useEffect(() => {
				const missing = history.filter(i => i && i.chatId && !Number.isSafeInteger(i.preview?.floorNo) && !attemptedPreviewIds.current.has(i.chatId));
				if (!missing.length) return;
				const prioritized = missing.slice().sort((a, b) => (historyManagerOpen || historyGroupState[tavernHistoryCardKey(b)] === true ? 1 : 0) - (historyManagerOpen || historyGroupState[tavernHistoryCardKey(a)] === true ? 1 : 0));
				const batch = prioritized.slice(0, 40).map(i => i.chatId);
				batch.forEach(id => attemptedPreviewIds.current.add(id));
				call("loadSessionPreviews", { chatIds: batch, limit: 40 }).then(result => {
					if (!previewBackfillMounted.current) return;
					const map = result && result.previews && typeof result.previews === "object" ? result.previews : {};
					if (!Object.keys(map).length) return;
					setHistory(prev => {
						let changed = false;
						const next = prev.map(item => {
							if (!item || Number.isSafeInteger(item.preview?.floorNo) || !Number.isSafeInteger(map[item.chatId]?.floorNo)) return item;
							changed = true;
							return Object.assign({}, item, { preview: map[item.chatId] });
						});
						return changed ? next : prev;
					});
				}, () => { batch.forEach(id => attemptedPreviewIds.current.delete(id)); });
			}, [history, historyGroupState, historyManagerOpen]);
			const unavailableSessionsHandler = React.useRef(null);
			useWindowListener("dsh-tavern-sessions-unavailable", e => { unavailableSessionsHandler.current?.(e.detail?.sessionIds || []); }, []);
			const runBusy = async (fn, fmtErr) => {
				setBusy(true); setError("");
				try { return await fn(); }
				catch (err) { const msg = String(err && err.message || err); setError(fmtErr ? fmtErr(msg, err) : msg); }
				finally { setBusy(false); }
			};
			const toggleChatSelection = chatId => {
				if (busy) return;
				setSelectedChats(ids => ids.includes(chatId) ? ids.filter(id => id !== chatId) : ids.concat(chatId));
			};
			async function deleteSelectedConversations(pool) {
				const items = pool.filter(item => selectedChats.includes(item.chatId));
				if (busy || !items.length || !await askConfirm((globalThis.__dshTavernT?.("sidebar.c745c1af") ?? "此操作不可撤销，人物卡和世界书会保留。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.03eb2af1", { p0: items.length }) : ("彻底删除这 " + items.length + " 个对话？")), confirmText: (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"), danger: true, hide: "chat-bulk" })) return;
				setBusy(true); setError(""); setDeleteNotice("");
				try {
					const { failures, removed, unavailableSessionIds } = await deleteTavernChats(items, props.archiveSession);
					setSelectedChats(failures.map(r => r.chatId));
					setDeleteNotice((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + removed.length + (globalThis.__dshTavernT?.("common.6ee50f2d") ?? " 个") + (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a7fc2af8", { p0: failures.length }) : ("，" + failures.length + " 个失败，可重试")) : ""));
					await leaveUnavailableConversation(unavailableSessionIds, true);
					if (failures.length) setError(failures.map(r => { const item = items.find(i => i.chatId === r.chatId); return (item && (item.title || item.cardName) || r.chatId) + "：" + r.error; }).join("\n"));
					await refresh(["sessions"]);
				} catch (err) { setError(String(err.message || err)); await refresh(); }
				finally { setBusy(false); }
			}
			async function archiveSelectedConversations(archive, customItems) {
				const pool = Array.isArray(customItems) ? customItems : activeHistory.concat(archivedHistory);
				const items = pool.filter(item => selectedChats.includes(item.chatId) && archivedSessions.has(item.sessionId) !== Boolean(archive));
				if (busy || !items.length) return;
				setBusy(true); setError(""); setDeleteNotice("");
				const failures = [], changedSessionIds = [];
				let next = 0;
				const worker = async () => {
					for (;;) {
						const index = next++;
						if (index >= items.length) return;
						const item = items[index];
						try {
							if (archive) await props.archiveSession(item.sessionId);
							else await props.workspaces.unarchiveSession(item.sessionId);
							changedSessionIds.push(item.sessionId);
						} catch (err) { failures.push({ chatId: item.chatId, message: (item.title || item.cardName || item.chatId) + "：" + String(err && err.message || err) }); }
					}
				};
				try {
					await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
					setSelectedChats(failures.map(r => r.chatId));
					setDeleteNotice((archive ? (globalThis.__dshTavernT?.("sidebar.779bdc47") ?? "已归档 ") : (globalThis.__dshTavernT?.("sidebar.9c8f0cba") ?? "已恢复 ")) + changedSessionIds.length + (globalThis.__dshTavernT?.("sidebar.533150a8") ?? " 个对话") + (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.0ca23296", { p0: failures.length }) : ("，" + failures.length + " 个失败")) : ""));
					if (archive) await leaveUnavailableConversation(changedSessionIds);
					if (failures.length) setError(failures.slice(0, 10).map(r => r.message).join("\n"));
					await refresh(["sessions"]);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const openHistoryManager = () => { setMenuSession(null); setManagerRenaming(null); setSelectedChats([]); setDeleteNotice(""); setManagerArchiveExpanded(false); setHistoryManagerOpen(true); };
			const closeHistoryManager = () => { setHistoryManagerOpen(false); setManagerRenaming(null); setSelectedChats([]); };
			async function commitManagerRename(item) {
				const pending = managerRenaming;
				if (!pending || pending.chatId !== item.chatId) return;
				setManagerRenaming(null);
				const play = isPlayMode(item.mode || "story");
				const previous = play ? (item.title || "") : historyTitle(item, summaries[item.sessionId]);
				const title = String(pending.value || "").trim();
				if (title === previous) return;
				await runBusy(async () => { await (play ? props.renameChat : props.renameSession)(item.sessionId, title); await refresh(["sessions"]); });
			}
			async function openManagerSession(item) {
				try { await openSavedConversation(item); setHistoryManagerOpen(false); if (narrowLayout() && typeof props.closeNarrowSidebar === "function") props.closeNarrowSidebar(); }
				catch (err) { setError(String(err && err.message || err)); }
			}
			const [updateStatus, setUpdateStatus] = React.useState({ phase: "loading", host: "cli" });
			const hostCompatibility = useTavernHostCompatibility(), updater = React.useRef(null);
			React.useEffect(() => {
				const controller = createUpdateStatusController({ call, confirm: askConfirm, errors: tavernErrorHub, browser: window });
				updater.current = controller;
				const unsub = controller.subscribe(() => {
					const status = controller.getSnapshot();
					setUpdateStatus(status);
					if (status.host === "desktop" || status.pluginManaged) controller.stop();
				});
				controller.start();
				return () => { unsub(); controller.stop(); updater.current = null; };
			}, []);
			const checkUpdate = () => updater.current?.check(), performUpdate = () => updater.current?.perform(), cancelUpdate = () => updater.current?.cancel();
			const lastModeSession = React.useRef(null), fileRef = React.useRef(null);
			const cardZipImport = typeof useCardZipImport === "function" ? useCardZipImport({ sessionId: props.sessionId || "", pickFile: () => { fileRef.current?.click(); }, onDone: () => { void refresh(["cards"]); } }) : null;
			const cardZip = cardZipImport && cardZipImport.api.available ? cardZipImport.api : null;
			const saveImportFile = React.useRef(null), sillyTavernChatFile = React.useRef(null), saveImportMenu = React.useRef(null);
			const [saveImportMenuOpen, setSaveImportMenuOpen] = React.useState(false), [pendingChatImport, setPendingChatImport] = React.useState(null);
			const initialImportRef = React.useRef(null), initialImportKindRef = React.useRef("source");
			const playWorkspaceIdRef = React.useRef(workspaceId), playWorkspaceResolverRef = React.useRef(null);
			const playPrewarmRef = React.useRef(null), startAttemptsRef = React.useRef(null), sessionListRecoveryRef = React.useRef(null);
			if (!startAttemptsRef.current) startAttemptsRef.current = createConversationAttemptStore(window.localStorage);
			playWorkspaceIdRef.current = workspaceId;
			if (playWorkspaceResolverRef.current === null) {
				playWorkspaceResolverRef.current = createPlayWorkspaceResolver({
					currentWorkspaceId: () => playWorkspaceIdRef.current,
					resourceRoot: id => call("getResourceWorkspace", { workspaceId: id }),
					createWorkspace: input => props.workspaces.create(input)
				});
			}
			if (playPrewarmRef.current === null) playPrewarmRef.current = createConversationPrewarmModule({ resolveWorkspace: playWorkspaceResolverRef.current });
			if (sessionListRecoveryRef.current === null) {
				sessionListRecoveryRef.current = createSessionListRecoveryModule(Object.assign(sessionListAdapters(props.sessions), {
					explainMissing: async sessionId => {
						const state = await rpc("getSaveUpgrade", {}, sessionId);
						if (!state || state.sessions?.ready) return "";
						return (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.8216d65d", { p0: state.sessions?.error || state.error || "" }) : ("这局存档的旧会话日志无法升级到新版，原档已保留。" + (state.sessions?.error || state.error || "")
							+ "\n可在左侧对话菜单「⋯」里点「导出诊断文件」发给开发者（不含剧情正文），或用「存档救援」把剧情转到新对话继续玩。请不要删除这条记录。"));
					}
				}));
			}
			const currentSummary = current ? summaries[current] : null;
			const readyTavernSession = current && summaries[current] && summaries[current].blank === false && history.some(e => e.sessionId === current && isPlayMode(e.mode)) ? current : "";
			const readyCardEntry = current && summaries[current] && summaries[current].blank === false ? history.find(e => e.sessionId === current && e.mode === "card") || null : null;
			const readyCardSession = readyCardEntry ? readyCardEntry.sessionId : "";
			const readyCardTask = readyCardEntry && typeof readyCardEntry.task === "string" ? readyCardEntry.task : "";

			React.useEffect(() => {
				if (!current || !summaries[current] || !props.sessions.binding(current)) return;
				const latest = tavernErrorHub.getSnapshot()[0];
				if (!latest || latest.source !== "左侧栏操作") return;
				if (latest.message === (globalThis.__dshTavernT?.("sidebar.95db003e") ?? "DSH Session 列表同步超时，请刷新页面后重试：") + current
					|| (latest.message && latest.message.indexOf("已不在宿主列表中") >= 0 && latest.message.indexOf(current) >= 0)) setError("");
			}, [current, summaries]);
			function call(method, args, requestOptions) { return rpc(method, args, undefined, requestOptions); }
			const notifyDataChanged = kinds => notifyTavernDataChanged(kinds, "sidebar");
			const refreshStateRef = React.useRef({ inFlight: Object.create(null), trailing: Object.create(null) });
			const pendingBeforeOpenRef = React.useRef(new Map());
			function refresh(kinds) {
				const key = Array.isArray(kinds) && kinds.length ? kinds.slice().sort().join(",") : "*", state = refreshStateRef.current;
				const running = state.inFlight[key];
				if (running) {
					if (!state.trailing[key]) {
						const chain = () => { delete state.trailing[key]; return refresh(kinds); };
						state.trailing[key] = running.then(chain, chain);
					}
					return state.trailing[key];
				}
				const settle = v => { if (state.inFlight[key] === task) delete state.inFlight[key]; return v; };
				const task = refreshNow(kinds).then(settle, err => { settle(undefined); throw err; });
				state.inFlight[key] = task;
				return task;
			}
			function refreshWorkbenchTasks() {
				return call("listWorkbenchTasks").then(result => {
					setPluginWorkbenchTasks(result && Array.isArray(result.tasks) ? result.tasks : []);
					setWorkbenchTasksLoaded(true);
					tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.2e200be8") ?? "工作台起始任务"));
				}, err => {
					setWorkbenchTasksLoaded(true);
					tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.2e200be8") ?? "工作台起始任务"), err);
				});
			}
			function refreshNow(kinds) {
				if (!Array.isArray(kinds) || !kinds.length || kinds.indexOf("*") >= 0) kinds = null;
				return Promise.all([
					(!kinds || kinds.indexOf("cards") >= 0) && call("listCards").then(result => {
						setCards(result.cards || []); tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"));
					}, err => { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"), err); }),
					(!kinds || kinds.indexOf("sessions") >= 0 || kinds.indexOf("cards") >= 0) && call("listSessions").then(result => {
						const sessions = result.sessions || [];
						setHistory(sessions); setTrustedCardMode(!result.capabilities || result.capabilities.trustedCardMode !== false); publishSessionModes(sessions);
						tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.7a8a0e9d") ?? "左侧栏历史"));
					}, err => { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.7a8a0e9d") ?? "左侧栏历史"), err); }),
					(!kinds || kinds.indexOf("plugins") >= 0) && refreshWorkbenchTasks()
				]);
			}
			useWindowListener("dsh-tavern-settings-changed", () => { void refresh(); void reloadHistoryOrder(); }, [props.sessionId]);
			React.useEffect(() => {
				let active = true;
				void reloadHistoryOrder(() => active);
				return () => { active = false; };
			}, []);
			React.useEffect(() => { refresh(); }, []);
			useWindowListener("dsh-tavern-data-changed", e => { if (tavernDataChangeAffects(e, ["cards", "sessions"], "sidebar")) refresh(e && e.detail && e.detail.kinds); }, []);
			React.useEffect(() => {
				if (!current) return;
				const stopCoordination = tavernCoordination.subscribe(current, () => {});
				const stopPreview = tavernSessionSignals.subscribe(current, "conversation-preview", () => { void refresh(["sessions"]); });
				return () => { stopCoordination(); stopPreview(); };
			}, [current]);
			React.useEffect(() => () => { playPrewarmRef.current.cancel(); }, []);
			React.useEffect(() => { if (currentSummary && !currentSummary.blank) notifyDataChanged(["sessions"]); }, [current, currentSummary && currentSummary.blank]);
			React.useEffect(() => {
				if (!current) return;
				const item = history.find(e => e.sessionId === current);
				if (!item) return;
				const resolvedMode = tavernSessionUiMode(item, pluginModeByTask), prev = lastModeSession.current;
				if (prev && prev.sessionId === current) {
					if (prev.mode === "card" && resolvedMode.startsWith("task:")) { lastModeSession.current = { sessionId: current, mode: resolvedMode }; setUiMode(resolvedMode); }
					return;
				}
				lastModeSession.current = { sessionId: current, mode: resolvedMode };
				setUiMode(resolvedMode);
			}, [current, history, pluginModeByTask]);
			React.useEffect(() => {
				if (current) {
					if (tavernAutoOpenClearedBy(tavernSettingsTabsShownFor, current)) tavernSettingsTabsShownFor = "";
					if (tavernAutoOpenClearedBy(tavernPluginModeTabShownFor, current)) tavernPluginModeTabShownFor = "";
					return;
				}
				const timer = window.setTimeout(() => { tavernSettingsTabsShownFor = ""; tavernPluginModeTabShownFor = ""; }, TAVERN_AUTO_OPEN_BLANK_MS);
				return () => window.clearTimeout(timer);
			}, [current]);
			React.useEffect(() => { if (readyTavernSession) props.openConversationSettingsTab?.(readyTavernSession); }, [readyTavernSession]);
			React.useEffect(() => {
				if (!readyCardSession) return;
				if (!workbenchTasksLoaded && readyCardTask && readyCardTask.includes("/")) return;
				const modeEntry = readyCardTask ? pluginModeByTask.get(readyCardTask) : null;
				if (modeEntry) {
					const panelTabId = modeEntry.modeTab && modeEntry.modeTab.panelTabId;
					if (panelTabId) props.openPluginModeTab?.(readyCardSession, panelTabId);
					return;
				}
				props.openCardLibraryTab?.(readyCardSession);
				props.openPresetLibraryTab?.(readyCardSession);
				props.openWorldBookLibraryTab?.(readyCardSession);
				props.openResourcesTab?.(readyCardSession);
			}, [readyCardSession, readyCardTask, workbenchTasksLoaded, pluginModeByTask, uiExtensionsVersion]);
			React.useEffect(() => {
				if (current && history.some(e => e.sessionId === current && e.mode === "card") && props.cleanWorkspaceDraft) return props.cleanWorkspaceDraft(current);
			}, [current, history]);
			React.useEffect(() => {
				if (!openingPicker || !openingPicker.preparationId) return;
				return retainOpeningPreparation(openingPicker.preparationId, {
					window, call, onError: err => { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.2ddf49c1") ?? "开局准备"), err); }
				});
			}, [openingPicker && openingPicker.preparationId]);
			React.useEffect(() => { if (uiExtensionsVersion !== 0) void refreshWorkbenchTasks(); }, [uiExtensionsVersion]);
			React.useEffect(() => { if (picking && uiMode === "card") void refreshWorkbenchTasks(); }, [picking, uiMode]);
			function openPicker() {
				sidebarStartupHandled = true;
				setMenuSession(null); setCardEntry(""); setMoreWorkbenchTasksOpen(false); setError(""); setCardImportStatus("");
				setPicking(true); setCardsLoading(true);
				void call("listCards").then(result => {
					setCards(result.cards || []); tavernErrorHub.resolve((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"));
				}, err => { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.3659e902") ?? "左侧栏人物卡"), err); })
					.finally(() => { setCardsLoading(false); });
				void call("preparePlayStart").catch(err => { console.warn("dsh-tavern: 游戏启动资源预热失败，将在开始时读取", err); });
			}
			function closePicker() {
				if (busy) return;
				cardBatch.reset(); setPendingChatImport(null);
				if (openingPicker?.importOnly) { setOpeningPicker(null); setChatImport(null); }
				setPicking(false); setCardEntry("");
			}
			async function discardOpening() {
				if (busy || !await askConfirm((globalThis.__dshTavernT?.("sidebar.ce2811c1") ?? "放弃本次开局？已填写的选项将被清除。"))) return;
				const id = openingPicker && openingPicker.preparationId;
				playPrewarmRef.current.cancel(); setChatImport(null); setOpeningPicker(null);
				if (id) void call("releaseOpeningPreparation", { id }).catch(() => {});
			}
			const initialResourceLoaders = {
				worldbook: async () => {
					const res = await call("listWorldBooks");
					return (res.standalone || []).concat(res.embedded || []).map(item => ({
						kind: "worldbook", path: item.kind === "card" ? item.cardPath : item.path, title: item.name,
						detail: item.kind === "card" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.99d1f5d3", { p0: item.cardName }) : ("人物卡内置 · " + item.cardName)) : (globalThis.__dshTavernT?.("common.e1810e12") ?? "独立世界书")
					}));
				},
				preset: async () => ((await call("listPresets")).presets || []).map(item => ({ kind: "preset", path: item.path, title: item.title, detail: (globalThis.__dshTavernT?.("sidebar.ad57f62b") ?? "作为编辑目标引用，不会在当前 Agent 中运行") })),
				source: async () => ((await call("listResources")).resources || []).map(item => Object.assign({}, item, { kind: "source" }))
			};
			async function loadInitialResources(task) {
				if (task === "resource-edit") return (await Promise.all([initialResourceLoaders.source(), initialResourceLoaders.worldbook(), initialResourceLoaders.preset()])).flat();
				return (initialResourceLoaders[task] || initialResourceLoaders.source)();
			}
			const openResourcePicker = task => runBusy(async () => { setInitialResources(await loadInitialResources(task)); setSelectedInitialResources({}); setCardEntry(task); });
			const importInitialResource = (file, task) => !file || !task ? undefined : runBusy(async () => {
				const payload = await parseTextResourceFile(file);
				const spec = task === "worldbook" ? ["importWorldBook", "worldbooks"] : task === "preset" ? ["importPreset", "presets"] : ["importSource", "scripts"];
				await call(spec[0], { payload });
				notifyDataChanged([spec[1]]);
				setInitialResources(await loadInitialResources(cardEntry === "resource-edit" ? "resource-edit" : task));
				setSelectedInitialResources({});
			});
			const toggleInitialResource = item => {
				const key = item.kind + ":" + item.path;
				setSelectedInitialResources(cur => {
					const next = cardEntry === "resource-edit" ? {} : Object.assign({}, cur);
					if (next[key]) delete next[key]; else next[key] = { kind: item.kind, path: item.path, title: item.title };
					return next;
				});
			};
			const ensureTavernPreset = (sessionId, request) => props.conversationHost.ensurePreset(sessionId, request);
			async function archiveCurrentBlankSession(protectedSessionId) {
				const summary = current ? summaries[current] : null;
				if (!current || !summary || !summary.blank || current === protectedSessionId) return;
				if (history.some(e => e.sessionId === current)) return;
				try { await props.workspaces.archiveSession(current); }
				catch (err) { if (!isMissingSessionArchiveError(err)) throw err; }
			}
			const waitForSessionSummary = sessionId => sessionListRecoveryRef.current.wait(sessionId);
			function prefetchStoryOnSwitch(sessionId) {
				try {
					const id = String(sessionId || "");
					if (id === "" || typeof prefetchTavernStoryTranscript !== "function") return;
					const row = history.find(e => e.sessionId === id);
					if (row && !isPlayMode(row.mode || "story")) return;
					void prefetchTavernStoryTranscript(sessionId);
				} catch (_) {}
			}
			async function openSessionWhenReady(sessionId) {
				sidebarStartupHandled = true;
				prefetchStoryOnSwitch(sessionId);
				await sessionListRecoveryRef.current.open(sessionId);
				window.setTimeout(() => {
					try { liveTavernView?.invalidate?.(sessionId); } catch (_) {}
					try { tavernCoordination?.invalidate?.(sessionId); } catch (_) {}
				}, 80);
				void Promise.resolve().then(() => call("markConversationOpened", { sessionId }))
					.then(() => refresh(["sessions"]))
					.catch(err => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.9536c25e", { p0: String(err && err.message || err) }) : ("更新最近打开顺序失败：" + String(err && err.message || err)))));
				setError("");
			}
			async function openSavedConversation(item) {
				await openSessionWhenReady(item.sessionId);
				if (summaries[item.sessionId]?.blank || (isPlayMode(item.mode) && (item.preview?.messageCount ?? 0) === 0)) {
					await call("ensureOpening", { sessionId: item.sessionId });
					liveTavernView.invalidate(item.sessionId);
				}
			}
			async function openBlankConversation() {
				try {
					const targetWorkspaceId = await playWorkspaceResolverRef.current();
					await openSessionWhenReady(await props.conversationHost.connectWorkspace(targetWorkspaceId));
				} catch (err) {
					props.sessions.clear();
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.103bd72b", { p0: String(err && err.message || err) }) : ("创建新对话失败：" + String(err && err.message || err))));
				}
			}
			const formatLinkedPlayChatBlock = reference => "<linked_play_chat>\n" + String(reference.label || (globalThis.__dshTavernT?.("sidebar.1b8e0e70") ?? "游玩记录")) + "\nref: " + String(reference.path) + (globalThis.__dshTavernT?.("sidebar.7cb20307") ?? "\n使用 tavern_read_play_chat 读取，先查看 overview。\n</linked_play_chat>");
			async function finishPendingOpen(pending) {
				const beforeOpen = pending.launchId ? pendingBeforeOpenRef.current.get(pending.launchId) : null;
				if (pending.launchId) pendingBeforeOpenRef.current.delete(pending.launchId);
				if (typeof beforeOpen === "function") {
					try { await beforeOpen({ gameId: pending.sessionId }); }
					catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.7504af67") ?? "初始化插件模式对话"), err); }
				}
				if (typeof pending.title === "string" && pending.title.trim() && typeof props.renameSession === "function") {
					try { await props.renameSession(pending.sessionId, pending.title.trim()); } catch (_) {}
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
					} else {
						if (typeof props.openCardLibraryTab === "function") props.openCardLibraryTab(pending.sessionId);
						if (typeof props.openPresetLibraryTab === "function") props.openPresetLibraryTab(pending.sessionId);
						if (typeof props.openWorldBookLibraryTab === "function") props.openWorldBookLibraryTab(pending.sessionId);
						if (typeof props.openResourcesTab === "function") props.openResourcesTab(pending.sessionId);
					}
					if (pending.task) await props.injectTaskPrompt(pending.sessionId, pending.task, pending.label, pending.card, pending.selectedResources || [], pending.taskSupplement);
					else (pending.selectedResources || []).forEach(r => props.appendMention(pending.sessionId, r.kind, r.path, r.title));
				} else if (typeof props.openConversationSettingsTab === "function") props.openConversationSettingsTab(pending.sessionId);
				if (pending.targetMode !== "card") {
					const id = openingPicker && openingPicker.preparationId;
					setOpeningPicker(null);
					if (id) void call("releaseOpeningPreparation", { id }).catch(() => {});
				}
				setPicking(false); setCardEntry("");
			}
			const conversationLifecycle = createConversationLifecycleModule({
				attempts: startAttemptsRef.current, trace: stage => openingPerformance.begin(stage),
				archiveCurrent: archiveCurrentBlankSession,
				resolveWorkspace: async request => {
					if (request.kind !== "card") return playWorkspaceResolverRef.current();
					const resourceRoot = await call("getResourceWorkspace");
					return (await props.workspaces.create({ path: resourceRoot.path })).workspaceId;
				},
				connectWorkspace: id => props.conversationHost.connectWorkspace(id),
				waitForSession: waitForSessionSummary, ensurePreset: ensureTavernPreset,
				createChat: createStartChatRequest({ call, seedView: (sid, view) => liveTavernView.seed?.(sid, view) }),
				rememberPending: setPendingOpen, finishOpen: finishPendingOpen
			});
			useWindowListener("dsh-tavern-new-game", event => {
				const detail = event.detail || {}, respond = typeof detail.respond === "function" ? detail.respond : () => {};
				detail.handled = true;
				const item = history.find(row => row.sessionId === detail.sessionId), fresh = detail.fresh === true;
				if (!item || !item.cardPath || busy) return respond(false);
				if (!fresh) openPicker();
				void call("listCards").then(result => {
					const card = (result.cards || []).find(row => row.path === item.cardPath && !row.readError);
					if (fresh && !(card && card.hasOpeningForm)) return respond(false);
					respond(true);
					if (fresh) { openPicker(); return preparePlayConversation(card, item); }
					if (card) return openPlayCard(card, true);
				}).catch(err => { respond(false); setError(String(err && err.message || err)); });
			}, []);
			useWindowListener("dsh-tavern-stage-opening", event => {
				const detail = event.detail || {};
				detail.handled = true;
				(async (sessionId, choice) => {
					const item = history.find(row => row.sessionId === sessionId);
					if (!item || !item.cardPath) throw new Error((globalThis.__dshTavernT?.("sidebar.9e097146") ?? "找不到这局游戏"));
					if (busy) throw new Error((globalThis.__dshTavernT?.("sidebar.80673462") ?? "正在处理别的操作，请稍候再开始"));
					const card = ((await call("listCards")).cards || []).find(row => row.path === item.cardPath && !row.readError);
					if (!card) throw new Error((globalThis.__dshTavernT?.("sidebar.f658032e") ?? "人物卡不存在"));
					const draft = await call("createOpeningPreparation", { path: card.path, brief: true });
					try {
						const prepared = await call("callOpeningRuntime", { id: draft.id, method: "prepareOpeningPage", args: choice });
						await newConversation(card, null, choice.openingId, prepared.playerName, prepared.input || undefined, { preparationId: draft.id, replaces: item,
							onCreated: created => { galHandover(); galEnter(created.sessionId, { page: "" }); } });
					} catch (err) { galHandoverEnd(); throw err; } finally { void call("releaseOpeningPreparation", { id: draft.id }).catch(() => {}); }
				})(detail.sessionId, detail.choice || {}).then(detail.respond, detail.fail);
			}, []);
			const retryPendingOpen = () => !pendingOpen ? undefined : runBusy(async () => {
				await finishPendingOpen(pendingOpen); startAttemptsRef.current.complete(pendingOpen.sessionId);
			}, msg => (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.580fca66", { p0: msg }) : ("重新连接 Session 失败：" + msg)));
			async function readChatImportFile(file) {
				if (file.size > 24 * 1024 * 1024) throw new Error((globalThis.__dshTavernT?.("sidebar.47969a59") ?? "聊天文件最大支持 24 MiB"));
				return await file.text();
			}
			async function loadChatImportPreview(card, sources) {
				setBusy(true); setError(""); setImportProgress("");
				try {
					const entries = [];
					for (const source of sources) {
						setImportProgress(sources.length > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e687333f", { p0: entries.length + 1, p1: sources.length, p2: source.fileName }) : ("正在读取 " + (entries.length + 1) + "/" + sources.length + "：" + source.fileName)) : "");
						let preview;
						try { preview = await call("previewChatImport", { cardPath: card.path, text: source.text }); }
						catch (err) { throw new Error(sources.length > 1 ? source.fileName + "：" + String(err.message || err) : String(err.message || err)); }
						entries.push({ fileName: source.fileName, text: source.text, preview });
					}
					const merged = chatImportMergedPreview(entries);
					setChatImport({ cardPath: card.path, entries, preview: merged, userName: merged.userName, textOnly: false });
				} catch (err) { setError(String(err.message || err)); }
				finally { setImportProgress(""); setBusy(false); }
			}
			async function previewChatImport(files) {
				const chosen = Array.from(files || []);
				if (!chosen.length || !openingPicker) return;
				const sources = [];
				for (const file of chosen) {
					try { sources.push({ fileName: file.name, text: await readChatImportFile(file) }); }
					catch (err) { setError((chosen.length > 1 ? file.name + "：" : "") + String(err.message || err)); return; }
				}
				await loadChatImportPreview(openingPicker.card, sources);
			}
			async function chooseSillyTavernChat(file) {
				if (!file || busy) return;
				setError("");
				let text;
				try { text = await readChatImportFile(file); } catch (err) { setError(String(err.message || err)); return; }
				let characterName = "";
				try { characterName = String(JSON.parse(text.slice(0, text.indexOf("\n") >= 0 ? text.indexOf("\n") : text.length)).character_name || "").trim(); } catch (_) {}
				setPendingChatImport({ text, fileName: file.name, characterName });
				const matches = characterName ? cards.filter(c => !c.readError && String(c.name || "").trim() === characterName) : [];
				if (matches.length === 1) setOpeningPicker({ card: matches[0], openings: [], importOnly: true });
			}
			React.useEffect(() => {
				if (!pendingChatImport || !openingPicker || openingPicker.preparing || busy) return;
				const pending = pendingChatImport;
				setPendingChatImport(null);
				void loadChatImportPreview(openingPicker.card, [{ text: pending.text, fileName: pending.fileName }]);
			}, [pendingChatImport, openingPicker, busy]);
			React.useEffect(() => {
				if (!saveImportMenuOpen) return;
				const outside = e => { if (!saveImportMenu.current || !saveImportMenu.current.contains(e.target)) setSaveImportMenuOpen(false); };
				const escape = e => { if (e.key === "Escape") setSaveImportMenuOpen(false); };
				document.addEventListener("pointerdown", outside, true); document.addEventListener("keydown", escape);
				return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
			}, [saveImportMenuOpen]);
			const importGameSave = file => busy ? undefined : runBusy(async () => {
				const hint = misplacedFileHint(file, true);
				if (hint) throw new Error(hint);
				if (file.size > 256 * 1024 * 1024) throw new Error((globalThis.__dshTavernT?.("sidebar.9cd18db1") ?? "存档文件太大（上限 256 MB）。"));
				const uploadId = await uploadTavernCardFile(file, () => {});
				const imported = await call("importGameSave", { uploadId });
				notifyDataChanged(["cards", "sessions"]);
				closePicker();
				await finishPendingOpen({ sessionId: imported.sessionId, targetMode: "story" });
			}, msg => (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a2752a74", { p0: msg }) : ("没能导入存档：" + msg)));
			async function claimOperationAttempt(key) {
				let attempt;
				try { attempt = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
				if (!attempt || !/^[a-zA-Z0-9-]{8,100}$/.test(attempt.operationId || "") || !attempt.sessionId) {
					const targetWorkspaceId = await playWorkspaceResolverRef.current();
					const operationId = window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : "op-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
					attempt = { operationId, sessionId: await props.conversationHost.connectWorkspace(targetWorkspaceId) };
					localStorage.setItem(key, JSON.stringify(attempt));
				}
				await waitForSessionSummary(attempt.sessionId);
				await ensureTavernPreset(attempt.sessionId, { kind: "play" });
				return attempt;
			}
			async function importConversationEntry(request, entry) {
				request = Object.assign({}, request, { textOnly: request.textOnly && Boolean(entry.preview.incompatible) });
				const key = "dsh-tavern:chat-import:" + JSON.stringify([entry.preview.digest, request.cardPath, request.userName, request.textOnly]);
				const attempt = await claimOperationAttempt(key);
				const imported = await call("importChatHistory", Object.assign({}, attempt, { cardPath: request.cardPath, text: entry.text, fileName: entry.fileName, userName: request.userName, textOnly: request.textOnly }));
				localStorage.removeItem(key);
				return { sessionId: attempt.sessionId, targetMode: imported.mode || "story" };
			}
			async function importConversation() {
				if (busy || !chatImport || !openingPicker || chatImport.cardPath !== openingPicker.card.path) return;
				setBusy(true); setError(""); setImportProgress("");
				const request = { cardPath: chatImport.cardPath, userName: chatImport.userName, textOnly: chatImport.textOnly }, entries = chatImport.entries;
				try {
					await playPrewarmRef.current.cancel();
					const batch = await chatImportBatchRun(entries, entry => importConversationEntry(request, entry), step => {
						setImportProgress(step.total > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f0026272", { p0: step.index + 1, p1: step.total, p2: step.entry.fileName }) : ("正在导入 " + (step.index + 1) + "/" + step.total + "：" + step.entry.fileName)) : "");
					});
					setImportProgress(""); notifyDataChanged(["sessions"]);
					const summary = chatImportBatchSummary(batch);
					if (entries.length === 1 && batch.succeeded.length === 1) {
						const pending = batch.succeeded[0].result;
						setPendingOpen(pending); setChatImport(null); await finishPendingOpen(pending);
					} else { setChatImport(null); closePicker(); }
					if (summary) setError(summary);
				} catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.3b64654f", { p0: String(err.message || err) }) : ("导入失败：" + String(err.message || err)))); }
				finally { setImportProgress(""); setBusy(false); }
			}
			async function newConversation(card, requestedMode, openingId, userName, initialMessage, from) {
				const targetMode = requestedMode || (uiMode === "play" ? playModeOfCard(card) : "card");
				const startedAt = Date.now(), timing = openingPerformance.begin("startClick");
				let successful = false, created = null;
				const previousOpeningPicker = from || openingPicker;
				const transitionOpening = previousOpeningPicker && previousOpeningPicker.openings ? previousOpeningPicker.openings.find(item => item.id === openingId) : null;
				tavernSessionTransition.begin({ projection: transitionOpening && transitionOpening.projection, trustedCardMode: previousOpeningPicker && previousOpeningPicker.trustedCardMode === true });
				setBusy(true); setError("");
				try {
					const resolvedUserName = String(userName || "").trim();
					let preparedWorkspaceId = "";
					try {
						try { preparedWorkspaceId = await timing.measure("claimPrewarm", () => playPrewarmRef.current.claim(card && card.path)); }
						catch (prewarmError) { console.warn("dsh-tavern: 工作区预热不可用，改为正常创建", prewarmError); }
						created = await conversationLifecycle.start({ kind: "play", targetMode, card, preparationId: previousOpeningPicker && previousOpeningPicker.preparationId || "", openingId: openingId || "", userName: resolvedUserName, preparedWorkspaceId });
					} finally { tavernSessionTransition.end(); }
					if (from && from.onCreated) from.onCreated(created);
					if (initialMessage) {
						const playerName = liveTavernView.getSnapshot(created.sessionId).view?.playerName || resolvedUserName || previousOpeningPicker?.defaultPlayerName;
						await timing.measure("submitInitialMessage", () => props.executeSlash("/send " + substituteTavernIdentityMacros(initialMessage, { playerName, characterName: card && card.name }) + "|/trigger", created.sessionId));
					}
					const replaces = previousOpeningPicker && previousOpeningPicker.replaces;
					if (replaces && replaces.sessionId !== created.sessionId) {
						try { await removeChat(replaces); await refresh(["sessions"]); }
						catch (removeError) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a02340ac", { p0: String(removeError && removeError.message || removeError) }) : ("旧的空白开局没有删掉，可以在游玩历史里手动删除：" + String(removeError && removeError.message || removeError)))); }
					}
					successful = true;
					console.info("dsh-tavern: 开始游戏完成", (Date.now() - startedAt) + "ms", preparedWorkspaceId ? "工作区已就绪" : "即时创建");
				} catch (err) {
					if (!created && !from) setOpeningPicker(previousOpeningPicker);
					setError((created ? (globalThis.__dshTavernT?.("sidebar.72cd5eba") ?? "游戏已创建，开局消息发送失败：") : String(err && err.phase || (globalThis.__dshTavernT?.("sidebar.ab35f0de") ?? "创建对话")) + (globalThis.__dshTavernT?.("common.8703d7ba") ?? "失败：")) + String(err && err.message || err));
					if (initialMessage || (from && from.preparationId)) throw err;
				} finally { timing.finish(successful); setBusy(false); }
			}
			async function openPlayCard(card, toOpening) {
				if (busy) return;
				if (pendingChatImport) { setOpeningPicker({ card, openings: [], importOnly: true }); return; }
				setOpeningCardName(card.name || (globalThis.__dshTavernT?.("common.44fd2492") ?? "这张人物卡"));
				setBusy(true); setError("");
				try {
					const startsItself = card.entryStart === true || (!card.hasOpeningForm && Boolean(card.gameMode)) || (card.hasOpeningForm && Boolean(card.openingPage));
					if (startsItself && await stageOpens(card)) {
						const release = galStageHold();
						let entering = false;
						try {
							return await newConversation(card, null, undefined, undefined, undefined, { onCreated: created => {
								entering = true;
								whenStageAvailable(() => { release(); galEnter(created.sessionId, toOpening && card.openingPage ? { page: card.openingPage } : undefined); });
							} });
						} finally { if (!entering) release(); }
					}
					if (card.hasOpeningForm) return await preparePlayConversation(card);
					return await newConversation(card, null, undefined, undefined, undefined, {});
				} finally { setOpeningCardName(""); setBusy(false); }
			}
			async function stageOpens(card) {
				try { return (await call("prepareCardStage", { path: card.path }))?.stage === true; }
				catch (err) { console.warn("dsh-tavern: 读不到舞台设置，按舞台关闭开局", err); return false; }
			}
			function whenStageAvailable(run) {
				if (galStageAvailable.get()) return run();
				const stop = galStageAvailable.subscribe(() => { if (galStageAvailable.get()) { stop(); run(); } });
			}
			async function preparePlayConversation(card, replaces) {
				setBusy(true); setError("");
				const timing = typeof openingPerformance !== "undefined" ? openingPerformance.begin("preparePreview") : null;
				let successful = false, preparationId = "";
				playPrewarmRef.current.begin({ key: card.path, kind: "play" });
				try {
					setOpeningPicker({ card, openings: [], index: 0, preparing: true, replaces: replaces || null });
					const response = await call("getCardOpenings", { previewTransport: "deferred-v1", path: card.path });
					preparationId = response.preparationId || "";
					await initializeFullOpeningTemplate(response);
					setOpeningPicker({ card, replaces: replaces || null, preparing: false, preparationId, defaultPlayerName: response.defaultPlayerName, openings: response.openings || [], index: 0, trustedCardMode: response.trustedCardMode });
					successful = true;
				} catch (err) {
					if (preparationId) void call("releaseOpeningPreparation", { id: preparationId }).catch(() => {});
					setOpeningPicker(null); playPrewarmRef.current.cancel(); setError(String(err && err.message || err));
				} finally { timing?.finish(successful); setBusy(false); }
			}
			const refreshImportedCards = async () => { await refresh(["cards"]); notifyDataChanged(["cards"]); };
			async function importPickedCards(files) {
				if (!files.length || busy || cardImporting.current) return;
				cardImporting.current = true; setBusy(true); setError(""); setCardImportStatus((globalThis.__dshTavernT?.("common.420096b1") ?? "正在准备导入…"));
				try {
					const result = await importTavernCardSelection(files, call, { cardZip, onProgress: setCardImportStatus });
					if (result.lastPath) await refreshImportedCards();
					setCardImportStatus(result.summary);
					if (result.failures.length) setError(result.failures.join("\n"));
				} catch (err) { setCardImportStatus(""); setError(String(err?.message || err)); }
				finally { cardImporting.current = false; setBusy(false); }
			}
			async function newCardConversation(card, task, label, selectedResources, debugSource, taskSupplement, options) {
				const opts = options && typeof options === "object" ? options : {};
				const launchId = typeof opts.beforeOpen === "function" ? ("launch-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)) : "";
				if (launchId) pendingBeforeOpenRef.current.set(launchId, opts.beforeOpen);
				setBusy(true); setError("");
				try {
					const started = await conversationLifecycle.start({
						kind: "card", targetMode: "card", card, task,
						pending: { task, label, card, selectedResources: selectedResources || [], debugSource: debugSource || null, taskSupplement: taskSupplement || "",
							...(typeof opts.title === "string" && opts.title.trim() ? { title: opts.title.trim() } : {}),
							...(launchId ? { launchId } : {}) }
					});
					return { gameId: String(started && started.sessionId || "") };
				} catch (err) {
					if (launchId) pendingBeforeOpenRef.current.delete(launchId);
					setError(String(err && err.phase || (globalThis.__dshTavernT?.("sidebar.ab35f0de") ?? "创建对话")) + (globalThis.__dshTavernT?.("common.8703d7ba") ?? "失败：") + String(err && err.message || err));
					throw err;
				} finally { setBusy(false); }
			}
			function launchPluginMode(entry) {
				if (!entry) return;
				const launcher = typeof tavernUiExtensions !== "undefined" && tavernUiExtensions?.modeLauncher?.(entry.task) || null;
				const createConversation = options => {
					const opts = options && typeof options === "object" ? options : {};
					return newCardConversation(null, entry.task, entry.label, Array.isArray(opts.resources) ? opts.resources : [], null, "", {
						title: typeof opts.title === "string" ? opts.title : "",
						beforeOpen: typeof opts.beforeOpen === "function" ? opts.beforeOpen : null
					});
				};
				if (launcher && typeof launcher.open === "function") {
					try {
						const maybe = launcher.open({ task: entry.task, label: entry.label, createConversation });
						if (maybe && typeof maybe.catch === "function") maybe.catch(err => tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.93453c4e") ?? "插件模式启动器"), err));
						return;
					} catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("sidebar.93453c4e") ?? "插件模式启动器"), err); }
				}
				void createConversation().catch(() => {});
			}
			useWindowListener("dsh-tavern-adjust-card-style", event => {
				const detail = event.detail || {};
				if (busy || !detail.card || !detail.card.path) return;
				newCardConversation(detail.card, "edit", (globalThis.__dshTavernT?.("sidebar.f6b65673") ?? "调整人物卡文风"), [], null, (globalThis.__dshTavernT?.("sidebar.91deec48") ?? "我想调整这张人物卡的文风。请先询问我想改变哪些写法，再根据我的要求修改卡片。"));
			}, []);
			const findExistingCardWorkbenches = cardPath => !cardPath ? [] : sortTavernHistoryByActivity(
				history.filter(e => e && e.mode === "card" && !archivedSessions.has(e.sessionId) && e.cardPath === cardPath && !(e.task && pluginModeByTask.has(e.task))), summaries);
			async function attachPlayChatToExistingWorkbench(item, picker) {
				if (!item || !picker || debugAttachBusy || busy) return;
				setDebugAttachBusy(true); setError("");
				try {
					const attached = await call("attachPlayChatDebug", { targetSessionId: item.sessionId, sourceSessionId: picker.sourceSessionId, turn: picker.turn, replace: true });
					const reference = attached && attached.reference;
					if (!reference || !reference.path) throw new Error((globalThis.__dshTavernT?.("sidebar.ab114f4c") ?? "游玩记录关联失败，请重试"));
					setDebugTargetPicker(null);
					await openSessionWhenReady(item.sessionId);
					setUiMode("card"); publishSessionMode(item.sessionId, "card");
					window.dispatchEvent(new CustomEvent("dsh-tavern-session-changed", { detail: { sessionId: item.sessionId } }));
					if (narrowLayout() && typeof props.closeNarrowSidebar === "function") props.closeNarrowSidebar();
					props.appendDraftBlock?.(item.sessionId, formatLinkedPlayChatBlock(reference));
				} catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.f2601c1f", { p0: String(err && err.message || err) }) : ("打开卡片调试失败：" + String(err && err.message || err)))); }
				finally { setDebugAttachBusy(false); }
			}
			async function createNewDebugWorkbenchFromPicker(picker) {
				if (!picker || debugAttachBusy || busy) return;
				setDebugAttachBusy(true); setDebugTargetPicker(null);
				try { await newCardConversation(picker.target.card, "debug-play", (globalThis.__dshTavernT?.("sidebar.8abc2a65") ?? "调试游玩对话"), [], { sourceSessionId: picker.sourceSessionId, turn: picker.turn }); }
				catch (_) {} finally { setDebugAttachBusy(false); }
			}
			useWindowListener("dsh-tavern-debug-play-chat", event => {
				const detail = event && event.detail ? event.detail : {};
				Promise.resolve().then(async () => {
					const target = await call("getPlayChatDebugTarget", { sessionId: detail.sourceSessionId });
					const candidates = findExistingCardWorkbenches(target && target.card && target.card.path);
					if (candidates.length > 0) { setDebugTargetPicker({ target, sourceSessionId: detail.sourceSessionId, turn: detail.turn, candidates }); detail.resolve?.(); return; }
					await newCardConversation(target.card, "debug-play", (globalThis.__dshTavernT?.("sidebar.8abc2a65") ?? "调试游玩对话"), [], { sourceSessionId: detail.sourceSessionId, turn: detail.turn });
					detail.resolve?.();
				}).catch(err => {
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.f2601c1f", { p0: String(err && err.message || err) }) : ("打开卡片调试失败：" + String(err && err.message || err))));
					detail.reject?.(err);
				});
			}, []);
			useWindowListener("dsh-tavern-edit-preset", event => {
				const detail = event && event.detail ? event.detail : {};
				if (detail.path) newCardConversation(null, "preset", (globalThis.__dshTavernT?.("sidebar.9e7d8ca7") ?? "修改预设"), [{ kind: "preset", path: detail.path, title: detail.title || detail.path }]);
			}, []);
			function formatTime(ts) {
				if (!ts) return "";
				const d = new Date(ts); return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
			}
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
			async function switchMode(nextMode) {
				playPrewarmRef.current.cancel();
				setUiMode(nextMode); setPicking(false); setMenuSession(null);
				const first = unarchivedHistory.filter(item => tavernSessionUiMode(item, pluginModeByTask) === nextMode && (nextMode !== "play" || item.requestMode !== "sillytavern"))
					.reduce((best, item) => !best || tavernHistoryActivity(item, summaries) > tavernHistoryActivity(best, summaries) ? item : best, null);
				if (first) {
					try { await openSessionWhenReady(first.sessionId); }
					catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1f9aabb", { p0: String(err && err.message || err) }) : ("打开 Session 失败：" + String(err && err.message || err)))); }
				} else if (nextMode.startsWith("task:")) {
					const targetEntry = pluginModeTabs.find(e => "task:" + e.task === nextMode) || null;
					if (targetEntry && typeof tavernUiExtensions !== "undefined" && tavernUiExtensions?.modeLauncher?.(targetEntry.task)) launchPluginMode(targetEntry);
				} else openPicker();
			}
			React.useEffect(() => {
				if (sidebarStartupHandled || !unarchivedHistory.length || !current || busy || picking || pendingOpen) return;
				if (history.some(item => item.sessionId === current)) { sidebarStartupHandled = true; return; }
				const fallback = unarchivedHistory.reduce((best, item) => groupOfMode(item.mode) !== "play" || item.requestMode === "sillytavern" ? best : (!best || tavernHistoryActivity(item, summaries) > tavernHistoryActivity(best, summaries) ? item : best), null);
				if (fallback) openSessionWhenReady(fallback.sessionId).catch(err => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.cc7f4261", { p0: String(err && err.message || err) }) : ("打开上一局失败：" + String(err && err.message || err)))));
			}, [history, unarchivedHistory, current, busy, picking, pendingOpen]);

			async function switchToPlay() {
				playPrewarmRef.current.cancel();
				setUiMode("play"); setPicking(false); setMenuSession(null);
				if (openingPicker) { setPicking(true); return; }
				await runBusy(async () => {
					const target = unarchivedHistory.find(item => isPlayMode(item.mode) && item.requestMode !== "sillytavern");
					if (!target) { props.sessions.clear(); openPicker(); return; }
					if (target.sessionId !== current) await openSessionWhenReady(target.sessionId);
				}, msg => (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.70abc4f1", { p0: msg }) : ("切换对话列表失败：" + msg)));
			}
			async function rescueConversation(item) {
				if (busy || !await askConfirm((globalThis.__dshTavernT?.("sidebar.2ee72b34") ?? "存档救援：仅在旧对话无法继续使用时操作。\n\n迁移玩家输入和剧情正文，并携带最后可用的 MVU 快照继续更新状态。快照可能落后于正文，迁移后请核对数值；MVU 卡缺少有效快照时会停止救援。新对话按故事模式继续，不恢复旧剧本进度。导入的历史不能回退；重新生成只重写最后一楼正文，生成后那一楼即属于新对话。原存档保留。\n\n确定迁移剧情到新对话？"))) return;
				setMenuSession(null);
				const key = "dsh-tavern:rescue:" + item.chatId;
				await runBusy(async () => {
					await playPrewarmRef.current.cancel();
					const attempt = await claimOperationAttempt(key);
					const result = await call("rescueChatHistory", { ...attempt, sourceChatId: item.chatId });
					const pending = { sessionId: result.sessionId, targetMode: result.mode || "story" };
					setPendingOpen(pending); localStorage.removeItem(key);
					await finishPendingOpen(pending);
				}, msg => (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1c86c726", { p0: msg }) : ("存档救援未完成，旧存档未修改：" + msg)));
			}
			async function renameConversation(item, currentTitle) {
				setMenuSession(null);
				const play = isPlayMode(item.mode || "story");
				const title = play
					? await askTavernText({ title: (globalThis.__dshTavernT?.("sidebar.ae2f8a8b") ?? "重命名存档"), initialValue: item.title || "", placeholder: (globalThis.__dshTavernT?.("sidebar.399bdd1c") ?? "留空则显示开局时间"), allowEmpty: true, maxLength: 80 })
					: await askTavernText({ title: (globalThis.__dshTavernT?.("sidebar.23543b7d") ?? "重命名对话"), initialValue: currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话")), maxLength: 80 });
				if (title === null || title === (play ? item.title || "" : currentTitle)) return;
				await runBusy(async () => { await (play ? props.renameChat : props.renameSession)(item.sessionId, title); await refresh(); });
			}
			async function changeConversationArchive(item, archive) {
				setMenuSession(null); setBusy(true); setError("");
				try {
					if (archive) { await props.archiveSession(item.sessionId); await leaveUnavailableConversation([item.sessionId]); }
					else await props.workspaces.unarchiveSession(item.sessionId);
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function removeChat(item) {
				const outcome = await deleteTavernChats([item], props.archiveSession);
				await leaveUnavailableConversation(outcome.unavailableSessionIds, true);
				if (outcome.failures.length) throw new Error(outcome.failures[0].error);
			}
			async function deleteConversation(item, currentTitle) {
				setMenuSession(null);
				if (!await askConfirm((globalThis.__dshTavernT?.("sidebar.c745c1af") ?? "此操作不可撤销，人物卡和世界书会保留。"), { title: (globalThis.__dshTavernT?.("sidebar.ddfd25db") ?? "彻底删除对话“") + (currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话"))) + "”？", confirmText: (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"), danger: true, hide: "chat" })) return;
				setBusy(true); setError("");
				try { await removeChat(item); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { await refresh(["sessions"]); setBusy(false); }
			}
			async function forkConversation(item, currentTitle, turn, target) {
				setMenuSession(null); setBusy(true); setError("");
				let targetSessionId = "", forkCreated = false;
				try {
					const direct = Number.isSafeInteger(target && target.messageIndex);
					const plan = await call("prepareConversationFork", direct
						? { chatId: item.chatId, sessionId: item.sessionId, messageIndex: target.messageIndex, revision: target.revision, messageUid: target.messageUid }
						: { chatId: item.chatId, sessionId: item.sessionId, turn: Number(turn) || 0 });
					if (plan.storyDirect) {
						targetSessionId = await props.conversationHost.connectWorkspace(await playWorkspaceResolverRef.current());
						await ensureTavernPreset(targetSessionId, {});
					} else targetSessionId = await props.conversationHost.forkSession(item.sessionId, plan.atSeq);
					await call("forkChat", { chatId: item.chatId, sessionId: item.sessionId, targetSessionId, turn: plan.turn, sourceRevision: plan.sourceRevision, atSeq: plan.atSeq, messageIndex: plan.messageIndex, messageUid: plan.messageUid });
					forkCreated = true;
					const titleSuffix = target && typeof target.titleSuffix === "string" && target.titleSuffix ? target.titleSuffix : (globalThis.__dshTavernT?.("sidebar.5e538167") ?? " · 分支");
					const forkTitle = (currentTitle || (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.e1ed5450", { p0: item.cardName }) : (item.cardName + "的新对话"))) + titleSuffix;
					try { await (isPlayMode(item.mode || "story") ? props.renameChat : props.renameSession)(targetSessionId, forkTitle); }
					catch (err) { console.warn("dsh-tavern: 分叉已创建，但自动命名失败", err); }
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
			React.useEffect(() => tavernConversationForkRequests.bind(request => {
				if (busy) throw new Error((globalThis.__dshTavernT?.("sidebar.86909293") ?? "当前有其他操作正在进行，请稍后再分叉"));
				const item = history.find(e => e.sessionId === request.sessionId && isPlayMode(e.mode));
				if (!item) throw new Error((globalThis.__dshTavernT?.("sidebar.86acc9ae") ?? "找不到当前游玩存档"));
				return forkConversation(item, historyTitle(item, summaries[item.sessionId]), request.turn, request);
			}), [history, summaries, busy]);
			const hostTitleSynced = React.useRef(new Set());
			const currentHostTitle = current && summaries[current] ? String(summaries[current].title || "") : null;
			React.useEffect(() => {
				if (!current || currentHostTitle === null || typeof props.syncHostTitle !== "function") return;
				const item = history.find(e => e.sessionId === current);
				if (!item || !isPlayMode(item.mode || "story") || !item.cardName || currentHostTitle === item.cardName) return;
				const key = current + "\n" + currentHostTitle;
				if (hostTitleSynced.current.has(key)) return;
				hostTitleSynced.current.add(key);
				props.syncHostTitle(current, item.cardName).catch(err => console.warn("dsh-tavern: 同步会话标题失败", err));
			}, [current, currentHostTitle, history]);
			const h = React.createElement;
			const collapsedSidebar = collapsed ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-sidebar collapsed" },
					h("button", { className: "dsh-tavern-side-icon", title: (globalThis.__dshTavernT?.("sidebar.0001c0fa") ?? "新建对话（跟随当前模式）"), onClick: () => {
						props.toggleSidebar();
						window.setTimeout(() => { if (activePluginMode) launchPluginMode(activePluginMode); else openPicker("cards"); }, 180);
					} }, "＋"))) : null;
			const matchesMode = item => tavernSessionUiMode(item, pluginModeByTask) === uiMode && (uiMode !== "play" || item.requestMode !== "sillytavern");
			const activeHistory = React.useMemo(() => unarchivedHistory.filter(matchesMode), [unarchivedHistory, uiMode, pluginModeByTask]);
			const archivedHistory = React.useMemo(() => listedHistory.filter(item => archivedSessions.has(item.sessionId) && matchesMode(item)), [listedHistory, archivedSessions, uiMode, pluginModeByTask]);
			const orderedActiveHistory = React.useMemo(() => orderTavernHistory(activeHistory, summaries, historyOrder), [activeHistory, summaries, historyOrder]);
			const orderedArchivedHistory = React.useMemo(() => orderTavernHistory(archivedHistory, summaries, historyOrder), [archivedHistory, summaries, historyOrder]);
			const groupedActiveHistory = React.useMemo(() => uiMode === "play" ? groupTavernHistory(orderedActiveHistory, summaries, historyOrder) : [], [uiMode, orderedActiveHistory, summaries, historyOrder]);
			async function leaveUnavailableConversation(sessionIds, showPicker) {
				const openSession = tavernMainSessionId(props.sessions);
				if (!sessionIds.includes(openSession || current)) return;
				if (openSession) props.sessions.clear();
				const removing = tavernChatRemovals.getSnapshot();
				const next = activeHistory.find(item => !sessionIds.includes(item.sessionId) && !removing.has(item.chatId));
				if (next) await openSessionWhenReady(next.sessionId);
				else {
					await openBlankConversation();
					if (showPicker && (typeof activePluginMode === "undefined" || !activePluginMode)) openPicker("cards");
				}
			}
			unavailableSessionsHandler.current = sessionIds => { void leaveUnavailableConversation(sessionIds, true).catch(err => setError(String(err && err.message || err))); };
			const sessionGenerating = sessionId => Boolean(liveStatus && typeof liveStatus.get === "function" && liveStatus.get(sessionId)?.running);
			const historyPreview = (item, summary) => formatTavernHistoryPreview(item && item.preview !== undefined ? item.preview : (summary && summary.preview));
			function togglePreview(item) {
				setMenuSession(null);
				setExpandedPreviews(prev => {
					const next = Object.assign({}, prev);
					if (prev[item.sessionId] === true) delete next[item.sessionId]; else next[item.sessionId] = true;
					return next;
				});
			}
			function renderHistoryRow(item, groupName) {
				const archived = archivedSessions.has(item.sessionId), summary = summaries[item.sessionId];
				const title = groupName ? compactTavernHistoryTitle(historyTitle(item, summary), groupName) : historyTitle(item, summary);
				const generating = sessionGenerating(item.sessionId), preview = historyPreview(item, summary);
				const expanded = preview.hasPreview && expandedPreviews[item.sessionId] === true;
				const stamp = tavernHistoryStamp(item, summary, summaries, historyOrder);
				const stampIsInTitle = !item.title && isPlayMode(item.mode || "story") && Boolean(formatTime(stamp)) && title.indexOf(formatTime(stamp)) >= 0;
				const menuOpen = menuSession === item.sessionId;
				const actionsLabel = (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作");
				return h("div", { key: item.sessionId, ref: menuOpen ? historyMenu.root : undefined, onKeyDown: menuOpen ? historyMenu.keys : undefined,
					className: "dsh-tavern-side-row" + (current === item.sessionId ? " active" : "") + (generating ? " is-generating" : "") + (preview.hasPreview ? " has-preview" : "") },
					h("button", { className: "dsh-tavern-side-row-main", disabled: busy, title: preview.hasPreview && !expanded ? preview.detailText : undefined, onClick: async () => {
						if (archived) { setMenuSession(menuOpen ? null : item.sessionId); return; }
						setMenuSession(null);
						try { await openSavedConversation(item); if (narrowLayout() && typeof props.closeNarrowSidebar === "function") props.closeNarrowSidebar(); }
						catch (err) { setError(String(err && err.message || err)); }
					} },
						h("div", { className: "dsh-tavern-side-row-name" },
							generating ? h("span", { className: "dsh-tavern-side-row-spinner", role: "status", "aria-label": (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成") }, h(Spinner, {})) : null,
							h("span", { className: "dsh-tavern-side-row-title" }, title)),
						preview.hasPreview ? h("div", { className: "dsh-tavern-side-row-preview" + (expanded ? " expanded" : ""), "aria-hidden": "true" }, expanded ? preview.detailText : preview.compactText) : null,
						h("div", { className: "dsh-tavern-side-row-meta" },
							h("span", null, item.mode === "card" ? (item.cardPath ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.fe245297", { p0: item.cardName }) : ("已创建：" + item.cardName)) : (globalThis.__dshTavernT?.("sidebar.b35e0604") ?? "尚未创建正式人物卡")) : modeLabel(item.mode || "story")),
							preview.hasPreview || preview.messageCount ? h("span", { className: "dsh-tavern-side-row-turns" }, preview.floorBadge) : null,
							generating || !stampIsInTitle ? h("span", null, generating ? (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中") : formatTime(stamp)) : null)),
					preview.hasPreview ? h("button", { className: "dsh-tavern-side-row-expand", title: expanded ? (globalThis.__dshTavernT?.("sidebar.f629e49d") ?? "收起预览") : (globalThis.__dshTavernT?.("sidebar.41422281") ?? "展开预览"), "aria-label": (expanded ? (globalThis.__dshTavernT?.("sidebar.29d5dd53") ?? "收起预览：") : (globalThis.__dshTavernT?.("sidebar.4fd8a183") ?? "展开预览：")) + title, "aria-expanded": expanded ? "true" : "false", onClick: event => { event.stopPropagation(); togglePreview(item); } }, expanded ? "▴" : "▾") : null,
					h("button", { type: "button", ref: menuOpen ? historyMenu.trigger : undefined, className: "dsh-tavern-side-row-more", title: actionsLabel, "aria-label": actionsLabel, "aria-haspopup": "menu", "aria-expanded": menuOpen, onClick: () => setMenuSession(menuOpen ? null : item.sessionId) }, "⋯"),
					menuOpen ? historyMenu.layer({ className: "fork-inline-pop dsh-tavern-side-row-menu", role: "menu", "aria-label": actionsLabel, onKeyDown: inlineMenuKeys },
						!archived ? h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => renameConversation(item, title) }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")) : null,
						!archived && isPlayMode(item.mode || "story") ? h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => { setMenuSession(null); void rescueConversation(item); } }, (globalThis.__dshTavernT?.("sidebar.67a00f61") ?? "存档救援")) : null,
						h("button", { type: "button", role: "menuitem", className: "danger", disabled: busy, onClick: () => deleteConversation(item, title) }, (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"))) : null);
			}
			function newPlayFromGroup(group) {
				if (busy || !group.path) return;
				openPicker();
				void call("listCards").then(result => {
					const card = (result.cards || []).find(row => row.path === group.path && !row.readError);
					if (!card) { setError((globalThis.__dshTavernT?.("sidebar.237a2507") ?? "找不到这张人物卡，可能已被删除或移动")); return; }
					return openPlayCard(card);
				}).catch(err => setError(String(err && err.message || err)));
			}
			useWindowListener("dsh-tavern-play-card", e => { const path = e.detail?.path; if (path) newPlayFromGroup({ path }); }, []);
			useWindowListener("dsh-tavern-manage-saves", e => { const path = e.detail?.path; if (path) { openHistoryManager(); setManagerCardFilter(tavernHistoryCardKey({ cardPath: path })); } }, []);
			function renderHistoryGroup(group, expanded, toggle) {
				return h("section", { key: group.key, className: "dsh-tavern-history-group" },
					h(HistoryGroupHead, { group, expanded, busy, onToggle: () => { toggle(); setMenuSession(null); }, onNewPlay: () => newPlayFromGroup(group), onManage: () => { openHistoryManager(); setManagerCardFilter(group.key); } },
						h("span", { "aria-hidden": true }, expanded ? "▾" : "▸"),
						group.items.some(item => sessionGenerating(item.sessionId)) ? h("span", { className: "dsh-tavern-history-group-spinner", role: "status", "aria-label": (globalThis.__dshTavernT?.("sidebar.fde439fe") ?? "有对话正在生成") }, h(Spinner, {})) : null,
						h("span", { className: "dsh-tavern-history-group-name" }, group.name), h("span", { className: "dsh-tavern-history-group-count" }, group.items.length)),
					expanded ? h("div", { className: "dsh-tavern-history-group-items" }, group.items.slice(0, historyWindow).map(item => renderHistoryRow(item, group.name))) : null);
			}
			const historyCeiling = collapsed ? 0 : Math.max(
				uiMode !== "play" ? orderedActiveHistory.length : groupedActiveHistory.reduce((max, g) => Math.max(max, g.items.length), 0),
				archiveExpanded ? orderedArchivedHistory.length : 0);
			const growHistoryWindow = () => { if (historyWindow < historyCeiling) setHistoryWindow(prev => Math.min(historyCeiling, prev + SIDE_HISTORY_WINDOW_STEP)); };
			function onSideListScroll(event) {
				const el = event && event.currentTarget;
				if (!el) return;
				if (menuSession) setMenuSession(null);
				if (el.scrollHeight - el.scrollTop - el.clientHeight <= 240) growHistoryWindow();
			}
			React.useEffect(() => {
				if (collapsed) return;
				const el = sideListRef.current;
				if (!el || historyWindow >= historyCeiling) return;
				if (el.clientHeight <= 0 || el.scrollHeight > el.clientHeight + 4) return;
				growHistoryWindow();
			}, [collapsed, historyWindow, historyCeiling, uiMode, archiveExpanded, historyGroupState, history.length]);
			const rows = collapsed ? [] : (uiMode !== "play" ? orderedActiveHistory.slice(0, historyWindow).map(item => renderHistoryRow(item, "")) : groupedActiveHistory.map(group => {
				const expanded = historyGroupState[group.key] === true;
				return renderHistoryGroup(group, expanded, () => setHistoryGroupState(prev => ({ ...prev, [group.key]: !expanded })));
			}));
			const archiveHistoryGroup = { key: "archived", name: (globalThis.__dshTavernT?.("sidebar.5cfbea2b") ?? "已归档"), items: orderedArchivedHistory };
			const archiveGroup = collapsed || !orderedArchivedHistory.length ? null : renderHistoryGroup(archiveHistoryGroup, archiveExpanded, () => setArchiveExpanded(!archiveExpanded));
			const hasHistoryInMode = activeHistory.length + archivedHistory.length > 0;
			const managerPool = React.useMemo(() => !historyManagerOpen ? [] : (uiMode === "play" ? groupedActiveHistory.flatMap(g => g.items) : orderedActiveHistory).concat(orderedArchivedHistory), [historyManagerOpen, uiMode, groupedActiveHistory, orderedActiveHistory, orderedArchivedHistory]);
			const managerCardOptions = React.useMemo(() => {
				const map = new Map(), counts = new Map();
				for (const item of managerPool) if (item.cardPath) { const value = tavernHistoryCardKey(item); map.set(value, { value, label: item.cardName || item.cardPath, path: item.cardPath }); }
				for (const card of map.values()) counts.set(card.label, (counts.get(card.label) || 0) + 1);
				return Array.from(map.values(), card => ({ ...card, duplicate: counts.get(card.label) > 1 }));
			}, [managerPool]);
			const managerQueryText = managerQuery.trim().toLowerCase();
			function matchesManagerFilters(item) {
				if (managerCardFilter !== "all" && tavernHistoryCardKey(item) !== managerCardFilter) return false;
				if (managerStatusFilter === "opening" || managerStatusFilter === "dialogue" || managerQueryText) {
					const preview = historyPreview(item, summaries[item.sessionId]);
					if (managerStatusFilter === "opening" && !preview.isOpeningOnly) return false;
					if (managerStatusFilter === "dialogue" && !(preview.turnCount > 0)) return false;
					if (managerQueryText) return [historyTitle(item, summaries[item.sessionId]), item.cardName, preview.searchText].filter(Boolean).join("\n").toLowerCase().includes(managerQueryText);
				}
				return true;
			}
			const managerGroups = [];
			if (historyManagerOpen) {
				if (managerStatusFilter !== "archived") {
					const groups = uiMode === "play" ? groupedActiveHistory : [{ key: "workbench", items: orderedActiveHistory }];
					managerGroups.push(...groups.map(g => ({ ...g, items: g.items.filter(matchesManagerFilters) })));
				}
				if (managerStatusFilter === "all" || managerStatusFilter === "archived")
					managerGroups.push({ ...archiveHistoryGroup, items: archiveHistoryGroup.items.filter(matchesManagerFilters) });
			}
			const isManagerGroupFolded = g => g.key === archiveHistoryGroup.key ? (managerStatusFilter === "all" && !managerArchiveExpanded) : managerFoldedGroups.has(g.key);
			const managerVisible = managerGroups.flatMap(g => isManagerGroupFolded(g) ? [] : g.items);
			const managerSelectedItems = managerPool.filter(item => selectedChats.includes(item.chatId));
			const managerSelectedActive = managerSelectedItems.filter(item => !archivedSessions.has(item.sessionId)).length;
			const managerSelectedArchived = managerSelectedItems.length - managerSelectedActive;
			const allVisibleSelected = managerVisible.length > 0 && managerVisible.every(i => selectedChats.includes(i.chatId));
			const someVisibleSelected = !allVisibleSelected && managerVisible.some(i => selectedChats.includes(i.chatId));
			function renderManagerRow(item, groupName) {
				const archived = archivedSessions.has(item.sessionId), summary = summaries[item.sessionId];
				const fullTitle = historyTitle(item, summary), title = groupName ? compactTavernHistoryTitle(fullTitle, groupName) : fullTitle;
				const preview = historyPreview(item, summary), selected = selectedChats.includes(item.chatId);
				const renaming = Boolean(managerRenaming) && managerRenaming.chatId === item.chatId, play = isPlayMode(item.mode || "story");
				const time = formatTime(tavernHistoryStamp(item, summary, summaries, historyOrder));
				const menuOpen = managerMenu.open && managerMenuSession === item.sessionId;
				const unbound = (globalThis.__dshTavernT?.("sidebar.adadf2fd") ?? "未绑定人物卡");
				const rowMenuLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.df60446b", { p0: title }) : ("对话操作：" + title));
				const cardSubtitle = (() => {
					if (play) return item.cardName || unbound;
					const modeEntry = item.task ? pluginModeByTask.get(item.task) : null;
					if (modeEntry) return item.cardPath ? (item.cardName || unbound) + " · " + modeEntry.label : modeEntry.label;
					return (item.cardName || unbound) + (globalThis.__dshTavernT?.("sidebar.a40a9c33") ?? " · 卡片工作台");
				})();
				return h("div", { key: item.sessionId, onKeyDown: menuOpen ? managerMenu.keys : undefined,
					className: "dsh-tavern-history-manager-row" + (selected ? " selected" : "") + (current === item.sessionId ? " current" : ""),
					onClick: event => {
						if (!event.currentTarget.contains(event.target) || event.target.closest("input, button")) return;
						const sel = window.getSelection();
						if (sel && !sel.isCollapsed && event.currentTarget.contains(sel.anchorNode)) return;
						toggleChatSelection(item.chatId);
					} },
					h(HistoryManagerCheck, { checked: selected, disabled: busy, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.cace3042", { p0: title }) : ("选择对话：" + title)), onToggle: () => toggleChatSelection(item.chatId) }),
					h("div", { className: "dsh-tavern-history-manager-body" },
						h("div", { className: "dsh-tavern-history-manager-headline" },
							renaming ? h("input", { className: "dsh-tavern-history-manager-rename", value: managerRenaming.value, maxLength: 80, disabled: busy, autoFocus: true, "aria-label": (globalThis.__dshTavernT?.("sidebar.b259c016") ?? "对话标题"),
								onChange: e => setManagerRenaming({ chatId: item.chatId, value: e.target.value }),
								onBlur: () => { void commitManagerRename(item); },
								onKeyDown: e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setManagerRenaming(null); } } })
								: h("span", { className: "dsh-tavern-history-manager-title", "aria-current": current === item.sessionId ? "true" : undefined }, title),
							preview.floorBadge ? h("span", { className: "dsh-tavern-history-manager-turn" }, preview.floorBadge) : null,
							time && !title.includes(time) ? h("span", { className: "dsh-tavern-history-manager-time" }, time) : null),
						groupName ? null : h("div", { className: "dsh-tavern-history-manager-card" }, cardSubtitle),
						preview.hasPreview ? h("div", { className: "dsh-tavern-history-manager-preview", title: preview.detailText }, preview.detailText) : null),
					h("button", { type: "button", className: "dsh-tavern-history-manager-icon dsh-tavern-history-manager-more", disabled: busy,
						ref: menuOpen ? node => { managerMenu.root.current = node; managerMenu.trigger.current = node; } : undefined,
						"aria-label": rowMenuLabel, title: (globalThis.__dshTavernT?.("sidebar.4259b30d") ?? "对话操作"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
						onClick: () => { setManagerMenuSession(item.sessionId); managerMenu.setOpen(!menuOpen); } },
						h("span", { "aria-hidden": "true" }, "⋯")),
					menuOpen ? managerMenu.layer({ className: "fork-inline-pop dsh-tavern-side-row-menu", role: "menu", "aria-label": rowMenuLabel, onKeyDown: inlineMenuKeys },
						h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => { managerMenu.close(false); void openManagerSession(item); } }, (globalThis.__dshTavernT?.("common.65fc81e1") ?? "打开")),
						h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => { managerMenu.close(false); setManagerRenaming({ chatId: item.chatId, value: play ? (item.title || "") : title }); } }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
						h("button", { type: "button", role: "menuitem", disabled: busy, onClick: () => { managerMenu.close(true); void changeConversationArchive(item, !archived); } }, archived ? (globalThis.__dshTavernT?.("common.79748ca1") ?? "恢复") : (globalThis.__dshTavernT?.("sidebar.ddfde75b") ?? "归档")),
						h("button", { type: "button", role: "menuitem", className: "danger", disabled: busy, onClick: () => { managerMenu.close(false); void deleteConversation(item, fullTitle); } }, (globalThis.__dshTavernT?.("sidebar.8c0b37b6") ?? "彻底删除"))) : null);
			}
			function renderManagerGroup(group) {
				if (!group.items.length) return null;
				if (!group.name) return group.items.map(item => renderManagerRow(item));
				const archived = group.key === archiveHistoryGroup.key, folded = isManagerGroupFolded(group);
				const label = h(React.Fragment, null, h("span", { className: "dsh-tavern-history-manager-group-name" }, group.name), h("span", { className: "dsh-tavern-history-group-count" }, group.items.length));
				const header = archived && managerStatusFilter === "archived"
					? h("h3", { className: "dsh-tavern-history-manager-group-head" }, label)
					: h("h3", { className: "dsh-tavern-history-manager-group-heading" },
						h("button", { type: "button", className: "dsh-tavern-history-manager-group-head", "aria-expanded": !folded, title: group.path || group.name, onClick: () => {
							managerMenu.setOpen(false);
							if (archived) setManagerArchiveExpanded(v => !v);
							else setManagerFoldedGroups(prev => { const next = new Set(prev); if (prev.has(group.key)) next.delete(group.key); else next.add(group.key); return next; });
						} }, h(Icon, { name: "chevron", size: 14 }), label));
				return h("section", { key: group.key, className: "dsh-tavern-history-manager-group", "aria-label": group.name }, header,
					folded ? null : group.items.map(item => renderManagerRow(item, archived ? "" : group.name)));
			}
			const historyHeadingLabel = uiMode === "play" ? (globalThis.__dshTavernT?.("sidebar.b0374ac6") ?? "游玩历史") : activePluginMode ? activePluginMode.modeTab.historyLabel : (globalThis.__dshTavernT?.("sidebar.662d7016") ?? "卡片历史");
			const historyManagerPanel = historyManagerOpen ? h("div", { key: "history-manager", className: "dsh-tavern-picker-overlay dsh-tavern-history-manager-overlay", onMouseDown: e => { if (e.target === e.currentTarget) closeHistoryManager(); } },
				h("div", { className: "dsh-tavern-history-manager", role: "dialog", "aria-modal": "true", "aria-label": (globalThis.__dshTavernT?.("sidebar.35a427a6") ?? "会话管理") },
					h("div", { className: "dsh-tavern-history-manager-head" },
						h("h2", null, historyHeadingLabel),
						h("button", { type: "button", className: "dsh-tavern-history-manager-icon", title: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), "aria-label": (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: closeHistoryManager }, h(Icon, { name: "close", size: 20 }))),
					h("div", { className: "dsh-tavern-history-manager-toolbar" },
						h(HistoryManagerCheck, { className: "dsh-tavern-history-manager-select-all", label: (globalThis.__dshTavernT?.("sidebar.d96a34b4") ?? "全选筛选结果"), disabled: busy || !managerVisible.length, checked: allVisibleSelected ? true : someVisibleSelected ? "mixed" : false,
							onToggle: () => setSelectedChats(allVisibleSelected ? [] : managerVisible.map(i => i.chatId)) }, (globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选")),
						h(SearchBox, { bare: true, inputClassName: "dsh-tavern-library-search dsh-tavern-history-manager-search", value: managerQuery, placeholder: (globalThis.__dshTavernT?.("sidebar.a89c91c2") ?? "搜索对话"), label: (globalThis.__dshTavernT?.("sidebar.11b93c0d") ?? "搜索会话"), onChange: setManagerQuery }),
						h("div", { className: "dsh-tavern-history-manager-filters" },
							managerCardOptions.length ? h(HistoryCardFilter, { options: managerCardOptions, value: managerCardFilter, onChange: setManagerCardFilter }) : null,
							h(InlineMenu, { name: (globalThis.__dshTavernT?.("sidebar.fe317271") ?? "按状态筛选"), controlClassName: "dsh-tavern-history-card-trigger", options: historyStatusOptions, value: managerStatusFilter, onCommit: setManagerStatusFilter }))),
					h("div", { className: "dsh-tavern-history-manager-list", onScroll: () => { if (managerMenu.open) managerMenu.setOpen(false); } },
						managerGroups.some(g => g.items.length) ? managerGroups.map(renderManagerGroup) : h("div", { className: "dsh-tavern-history-manager-empty" }, managerQueryText ? (globalThis.__dshTavernT?.("sidebar.e44ab4cb") ?? "没有匹配的会话") : (globalThis.__dshTavernT?.("sidebar.290c31af") ?? "没有会话"))),
					managerSelectedItems.length ? h("div", { className: "dsh-tavern-history-manager-foot" },
						h("span", { className: "dsh-tavern-history-manager-selected", role: "status" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.2e34abc2", { p0: managerSelectedItems.length }) : ("已选 " + managerSelectedItems.length + " 个"))),
						h("button", { type: "button", className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => setSelectedChats([]) }, (globalThis.__dshTavernT?.("common.f02e9439") ?? "取消选择")),
						h("span", { className: "dsh-tavern-spacer" }),
						managerSelectedActive ? h("button", { type: "button", className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => void archiveSelectedConversations(true, managerPool) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.c5a7f428", { p0: managerSelectedActive }) : ("归档所选（" + managerSelectedActive + "）"))) : null,
						managerSelectedArchived ? h("button", { type: "button", className: "dsh-tavern-history-manager-bulk", disabled: busy, onClick: () => void archiveSelectedConversations(false, managerPool) }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.23ac4602", { p0: managerSelectedArchived }) : ("恢复所选（" + managerSelectedArchived + "）"))) : null,
						h("button", { type: "button", className: "dsh-tavern-history-manager-bulk danger", disabled: busy, onClick: () => void deleteSelectedConversations(managerPool) }, busy ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.663c405b", { p0: managerSelectedItems.length }) : ("彻底删除（" + managerSelectedItems.length + "）")))) : null,
					deleteNotice ? h("div", { className: "dsh-tavern-history-manager-notice", role: "status" }, deleteNotice) : null)) : null;
			const selectedOpening = openingPicker && openingPicker.openings[openingPicker.index];
			const pickerError = error ? h("div", { className: "dsh-tavern-picker-error", role: "alert" },
				h("div", null, error),
				pendingOpen ? h("button", { className: "dsh-tavern-btn", disabled: busy, style: { marginTop: "8px" }, onClick: retryPendingOpen }, (globalThis.__dshTavernT?.("sidebar.51064a6e") ?? "重新连接已创建的 Session")) : null) : null;
			const cardImportNotice = cardImportStatus ? h("div", { className: "dsh-tavern-question-sub dsh-tavern-card-import-hint", role: "status", style: { whiteSpace: "pre-line", overflowWrap: "anywhere" } }, cardImportStatus) : null;
			const importChoice = chatImport && openingPicker && chatImport.cardPath === openingPicker.card.path ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1bdfc8a8", { p0: openingPicker.card.name }) : ("导入到：" + openingPicker.card.name)))),
				h("div", { className: "dsh-tavern-greeting-preview" },
					chatImport.entries.length === 1
						? h("p", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.fc8d22fd", { p0: chatImport.entries[0].fileName }) : ("文件：" + chatImport.entries[0].fileName)))
						: h("p", null, (globalThis.__dshTavernT?.("common.497064be") ?? "共 ") + chatImport.entries.length + (globalThis.__dshTavernT?.("sidebar.5aa0a10c") ?? " 份记录，各自成为独立对话：") + chatImport.entries.map(e => (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.71932449", { p0: e.fileName, p1: e.preview.count }) : (e.fileName + "（" + e.preview.count + " 条）"))).join("、")),
					h("p", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.2434dce2", { p0: chatImport.preview.count }) : ("共 " + chatImport.preview.count + " 条消息"))),
					h("p", null, chatImport.userName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.1312fa95", { p0: chatImport.userName }) : ("玩家称呼 · " + chatImport.userName)) : (globalThis.__dshTavernT?.("sidebar.c44e32fc") ?? "沿用聊天记录里的玩家称呼")),
					chatImport.preview.lastMessage ? h(React.Fragment, null, h("p", null, (globalThis.__dshTavernT?.("sidebar.35e96e5e") ?? "最后一条消息：")), h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, chatImport.preview.lastMessage)) : null,
					h("p", null, chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.53b39178") ?? "将创建独立对话，使用这张人物卡及其关联世界书。") : (globalThis.__dshTavernT?.("sidebar.2a959508") ?? "每份记录各创建一个独立对话，都使用这张人物卡及其关联世界书；导入后不会自动打开，请在左侧列表中选择。")),
					chatImport.preview.warnings.map((w, i) => h("p", { key: i }, w)),
					chatImport.preview.incompatible ? h("label", null, h("input", { type: "checkbox", checked: chatImport.textOnly, disabled: busy, onChange: e => setChatImport(Object.assign({}, chatImport, { textOnly: e.target.checked })) }), chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.6c278e99") ?? "变量结构不兼容：仅导入正文，使用人物卡初值（也可返回换卡）") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.7a2334b4", { p0: chatImport.entries.filter(e => e.preview.incompatible).map(e => e.fileName).join("、") }) : ("变量结构不兼容（" + chatImport.entries.filter(e => e.preview.incompatible).map(e => e.fileName).join("、") + "）：这几份仅导入正文，使用人物卡初值；其余照常导入"))) : h("p", null, chatImport.preview.hasMvu ? (globalThis.__dshTavernT?.("sidebar.1e89366b") ?? "将恢复 MVU 状态") : (globalThis.__dshTavernT?.("sidebar.89653081") ?? "将导入聊天正文"))),
				h("div", { className: "dsh-tavern-picker-foot" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => { setChatImport(null); if (openingPicker.importOnly) setOpeningPicker(null); setError(""); } }, (globalThis.__dshTavernT?.("common.11d02415") ?? "返回")),
					h("button", { className: "dsh-tavern-question-primary", disabled: busy || Boolean(pendingOpen) || (chatImport.preview.incompatible && !chatImport.textOnly), onClick: importConversation },
						busy ? (importProgress || (globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…")) : (chatImport.entries.length === 1 ? (globalThis.__dshTavernT?.("sidebar.c8ca7cad") ?? "导入并打开") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.a402b335", { p0: chatImport.entries.length }) : ("导入这 " + chatImport.entries.length + " 份")))))) : null;
			const openingChoice = openingPicker && !openingPicker.importOnly ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: discardOpening }, (globalThis.__dshTavernT?.("sidebar.05963276") ?? "放弃开局")), h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.0937edbf", { p0: openingPicker.card.name }) : (openingPicker.card.name + " · 游戏准备"))), h("span", { className: "dsh-tavern-spacer" }), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: closePicker }, (globalThis.__dshTavernT?.("sidebar.ecd43fab") ?? "暂时收起"))),
				busy ? h("div", { className: "dsh-tavern-session-switching", role: "status", "aria-live": "polite" },
					h("span", { className: "dsh-tavern-loading-line" }, h(Spinner, {}), h("span", null, openingPicker.preparing ? (globalThis.__dshTavernT?.("sidebar.eed6a7ce") ?? "正在准备开场与脚本资源…") : (globalThis.__dshTavernT?.("common.ce4806da") ?? "正在完成游戏初始化…"))),
					openingPicker.preparing ? h("div", { style: { marginTop: "8px", fontSize: "13px" } }, (globalThis.__dshTavernT?.("sidebar.583d7365") ?? "首次打开可能需要下载资源，请稍候；后续打开通常更快。")) : null) : null,
				openingPicker.openings.length > 1 ? h("div", { className: "dsh-tavern-greeting-nav" },
					h("button", { className: "dsh-tavern-btn", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("common.75eaf92e") ?? "上一条开场白"), onClick: () => setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index - 1 + openingPicker.openings.length) % openingPicker.openings.length })) }, "←"),
					h("div", { className: "dsh-tavern-greeting-count" }, (openingPicker.index + 1) + " / " + openingPicker.openings.length),
					h("button", { className: "dsh-tavern-btn", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("common.535d31aa") ?? "下一条开场白"), onClick: () => setOpeningPicker(Object.assign({}, openingPicker, { index: (openingPicker.index + 1) % openingPicker.openings.length })) }, "→")
				) : (!openingPicker.preparing && openingPicker.openings.length === 0 ? h("div", { className: "dsh-tavern-side-empty" }, (globalThis.__dshTavernT?.("sidebar.4c1120f8") ?? "这张人物卡没有开场白，将从空白场景开始。")) : null),
				selectedOpening ? h("div", { key: selectedOpening.id, className: "dsh-tavern-greeting-preview", "data-dsh-tavern-preview-busy": busy ? "true" : undefined, style: { pointerEvents: busy ? "none" : undefined }, role: "region",
					"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.973b442e", { p0: openingPicker.card.name }) : (openingPicker.card.name + "开场白预览"))
				}, selectedOpening.text === "" && !selectedOpening.openingSetup ? h("p", null, (globalThis.__dshTavernT?.("sidebar.50dabca0") ?? "空白开场")) : (frame =>
					selectedOpening.setup ? h(OpeningSetupForm, { key: selectedOpening.id, setup: selectedOpening.setup, card: openingPicker.card, disabled: busy || openingPicker.preparing }, frame) : frame
				)(renderTavernProjection(selectedOpening.projection, {
					eagerFrame: Boolean(selectedOpening.setup), streaming: false,
					codeLabels: { copyLabel: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制"), copiedLabel: (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") },
					mentions: undefined, sessionId: "", turn: 1, helperContext: selectedOpening.helperContext, frameSizing: selectedOpening.frameSizing, openingPreview: selectedOpening.openingPreview,
					onSubmitOpening: (text, options) => { if (busy || !picking || uiMode !== "play" || collapsed) throw new Error((globalThis.__dshTavernT?.("sidebar.667ed786") ?? "请返回开局准备页后继续")); return newConversation(openingPicker.card, null, selectedOpening.id, options?.playerName, text); },
					onSelectOpening: id => {
						if (busy || !picking || uiMode !== "play" || collapsed) throw new Error((globalThis.__dshTavernT?.("sidebar.667ed786") ?? "请返回开局准备页后继续"));
						const index = openingPicker.openings.findIndex(o => o.id === id);
						if (index < 0) throw new Error((globalThis.__dshTavernT?.("common.e0f987ec") ?? "人物卡开场白不存在"));
						setOpeningPicker(Object.assign({}, openingPicker, { index }));
					},
					trustedCardMode: openingPicker.trustedCardMode
				}))) : null,
				h("div", { className: "dsh-tavern-picker-foot", style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "24px", flexWrap: "wrap" } },
					h("input", { ref: chatImportFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, multiple: true, style: { display: "none" }, onChange: e => { const files = Array.from(e.target.files || []); e.target.value = ""; void previewChatImport(files); } }),
					h("div", { style: { display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "6px" } },
						h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => chatImportFile.current.click() }, busy && importProgress ? importProgress : (globalThis.__dshTavernT?.("sidebar.dbcbf446") ?? "导入 SillyTavern 聊天记录")),
						h("small", null, (globalThis.__dshTavernT?.("sidebar.79178f58") ?? "（可多选，必须都和这张人物卡匹配）"))),
					h("button", { className: selectedOpening && selectedOpening.openingSetup ? "dsh-tavern-btn" : "dsh-tavern-question-primary", disabled: busy || openingPicker.preparing || (openingPicker.openings.length > 0 && !selectedOpening), onClick: () => newConversation(openingPicker.card, null, selectedOpening ? selectedOpening.id : "") }, selectedOpening && selectedOpening.openingSetup ? (globalThis.__dshTavernT?.("sidebar.c7a3135a") ?? "跳过设定，直接开始") : (globalThis.__dshTavernT?.("sidebar.06f09c64") ?? "开始新游戏")))) : null;
			const playPicker = h("div", { className: "dsh-tavern-card-picker", role: "dialog", "aria-modal": "true", "aria-label": openingPicker && !openingPicker.importOnly ? (globalThis.__dshTavernT?.("sidebar.ec2c6362") ?? "游戏准备") : (globalThis.__dshTavernT?.("sidebar.da1d0847") ?? "选择人物卡开始游玩"), ...(!openingChoice && !importChoice ? tavernCardDropHandlers(importPickedCards) : {}) }, pickerError, (openingChoice || importChoice) ? h(React.Fragment, null, importChoice, h("div", { style: { display: importChoice ? "none" : "contents" } }, openingChoice)) : h(React.Fragment, null,
				h("div", { className: "dsh-tavern-card-picker-head" }, h("span", null, (globalThis.__dshTavernT?.("sidebar.5e3f8469") ?? "选择人物卡 · 开始游玩")), h("span", { className: "dsh-tavern-spacer" }), h(MobileCardImportButton, { inputRef: fileRef, batch: cardBatch.managing, disabled: busy, onImported: refreshImportedCards }),
					h("input", { ref: saveImportFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importGameSave(f); } }),
					h("input", { ref: sillyTavernChatFile, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: e => { const f = e.target.files?.[0]; e.target.value = ""; void chooseSillyTavernChat(f); } }),
					h("div", { className: "dsh-tavern-more-actions dsh-tavern-save-import-menu", ref: saveImportMenu },
						h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, "aria-haspopup": "menu", "aria-expanded": saveImportMenuOpen, onClick: () => setSaveImportMenuOpen(v => !v) }, (globalThis.__dshTavernT?.("sidebar.8a4ecce6") ?? "导入存档")),
						h("div", { className: "dsh-tavern-more-menu", role: saveImportMenuOpen ? "menu" : undefined, "aria-label": (globalThis.__dshTavernT?.("sidebar.8a4ecce6") ?? "导入存档"), hidden: !saveImportMenuOpen, onClick: e => { if (e.target.closest("button:not(:disabled)")) setSaveImportMenuOpen(false); } },
							h("button", { type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("sidebar.d2d183cf") ?? "在其他电脑的 DSH Tavern 导出的存档，作为一局新游戏继续玩"), onClick: () => saveImportFile.current?.click() }, (globalThis.__dshTavernT?.("sidebar.f42aaa62") ?? "DSH Tavern 存档（.dshsave）")),
							h("button", { type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("sidebar.f66fe161") ?? "SillyTavern 导出的聊天记录，需要对应的人物卡"), onClick: () => sillyTavernChatFile.current?.click() }, (globalThis.__dshTavernT?.("sidebar.965735dd") ?? "SillyTavern 聊天记录（.jsonl）")))),
					h("button", { className: "dsh-tavern-btn", onClick: closePicker }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
				cardImportNotice,
				pendingChatImport ? h("div", { className: "dsh-tavern-side-empty", role: "status", style: { padding: "4px 6px", display: "flex", alignItems: "center", gap: "8px" } }, h("span", null, (globalThis.__dshTavernT?.("sidebar.b6476ff0") ?? "选择这份 SillyTavern 聊天记录对应的人物卡") + (pendingChatImport.characterName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.9b1691e4", { p0: pendingChatImport.characterName }) : ("（记录里的角色：" + pendingChatImport.characterName + "）")) : "")), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setPendingChatImport(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))) : null,
				organization.toolbar(),
				(openingCardName || cardsLoading) ? h("div", { className: "dsh-tavern-picker-loading", role: "status", "aria-live": "polite" },
					h(Spinner, {}),
					h("div", null,
						h("div", null, openingCardName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.615a450a", { p0: openingCardName }) : ("正在打开「" + openingCardName + "」…")) : (globalThis.__dshTavernT?.("common.c1719848") ?? "正在读取人物卡…")),
						h("small", null, openingCardName ? (globalThis.__dshTavernT?.("sidebar.acafda7c") ?? "正在准备开场白、脚本与世界书；首次打开可能还需要下载资源，后续通常会快很多。") : (globalThis.__dshTavernT?.("sidebar.9bb0ba61") ?? "人物卡较多时首次载入需要几秒，请稍候。"))))
					: organization.visible.length ? h(React.Fragment, null, h("div", { className: "dsh-tavern-side-empty", style: { padding: "4px 6px" } }, (globalThis.__dshTavernT?.("sidebar.a06cc22d") ?? "已绑定剧本的人物卡将自动按剧本推进；未绑定的按自由故事推进。剧本绑定在“卡片模式”中管理。")), h(TavernCardList, { place: "play", cards: organization.visible, columns: organization.columns, batch: cardBatch, busy, menu: playCardMenu, open: card => { if (!card.readError) openPlayCard(card); } }), organization.batchBar())
					: h(EmptyState, cards.length ? { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" } : { noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"),
						action: cardZip ? h("div", { className: "dsh-tavern-empty-actions" }, h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || cardZip.busy, onClick: cardZip.openUrl }, (globalThis.__dshTavernT?.("common.b9139295") ?? "从网址导入卡"))) : null })));

			const workbenchCards = h(React.Fragment, null, workbenchOrganization.toolbar(),
				cards.length ? h(TavernCardList, { place: "workbench", cards: workbenchOrganization.visible, columns: workbenchOrganization.columns, busy,
					open: card => newCardConversation(card, cardEntry, cardEntry === "mvu" ? (globalThis.__dshTavernT?.("sidebar.e0edbaf1") ?? "把人物卡转成 MVU 版") : cardEntry === "gentle" ? (globalThis.__dshTavernT?.("sidebar.2ad451f3") ?? "人物卡温和改写") : (globalThis.__dshTavernT?.("sidebar.e536b24e") ?? "修改人物卡")) }) : h(EmptyState, { noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡") }));
			const chosenInitialResources = Object.keys(selectedInitialResources).map(k => selectedInitialResources[k]);
			const initialResourceGroup = (title, items) => h(React.Fragment, null,
				h("div", { className: "dsh-tavern-picker-group" }, title + " · " + items.length),
				items.length ? items.map(item => {
					const key = item.kind + ":" + item.path, selected = !!selectedInitialResources[key];
					return h("button", { key, className: "dsh-tavern-card-pick" + (selected ? " selected" : ""), "aria-pressed": selected ? "true" : "false", disabled: busy, onClick: () => toggleInitialResource(item) },
						h("b", null, (selected ? "✓ " : "") + item.title),
						h("span", null, item.detail || (item.chapterCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f7ef5c28", { p0: item.chapterCount }) : ("共 " + item.chapterCount + " 章")) : (item.sourceChars ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8c2f619b", { p0: item.sourceChars.toLocaleString("zh-CN") }) : (item.sourceChars.toLocaleString("zh-CN") + " 字")) : (globalThis.__dshTavernT?.("sidebar.b71aaef7") ?? "可作为人物卡参考资料")))));
				}) : h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("common.5dbd0154") ?? "暂无") }));
			function startResourceEditConversation() {
				const chosen = chosenInitialResources[0];
				if (!chosen) return;
				const cfg = chosen.kind === "worldbook" ? ["worldbook", (globalThis.__dshTavernT?.("sidebar.dc6853ed") ?? "修改世界书")]
					: chosen.kind === "preset" ? ["preset", (globalThis.__dshTavernT?.("sidebar.9e7d8ca7") ?? "修改预设")]
					: ["script", (globalThis.__dshTavernT?.("sidebar.fb9d984b") ?? "修改剧本")];
				newCardConversation(null, cfg[0], cfg[1], chosenInitialResources);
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
				initialResourceGroup(initialResourceTitle, initialResources.filter(i => i.kind === "source")),
				initialResourceGroup((globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"), initialResources.filter(i => i.kind === "worldbook")),
				initialResourceGroup((globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"), initialResources.filter(i => i.kind === "preset")),
				h("div", { className: "dsh-tavern-picker-foot" }, h("button", { className: "dsh-tavern-question-primary", disabled: busy || chosenInitialResources.length !== 1, onClick: startResourceEditConversation }, (globalThis.__dshTavernT?.("sidebar.43e510e7") ?? "用已选目标开始"))));
			const initialResourcePicker = cardEntry === "resource-edit" ? resourceEditPicker
				: (initialResources.length ? h(React.Fragment, null,
					initialResourceGroup(initialResourceTitle, initialResources),
					h("div", { className: "dsh-tavern-picker-foot" }, h("button", { className: "dsh-tavern-question-primary", disabled: busy || !chosenInitialResources.length, onClick: () =>
						cardEntry === "writing-skill" ? newCardConversation(null, "writing-skill", (globalThis.__dshTavernT?.("sidebar.7055fd35") ?? "创建写作 Skill"), chosenInitialResources)
							: newCardConversation(null, "extract", (globalThis.__dshTavernT?.("sidebar.1b0ca6a7") ?? "从剧本新建人物卡"), chosenInitialResources)
					}, (globalThis.__dshTavernT?.("sidebar.a55cf7ef") ?? "用已选 ") + chosenInitialResources.length + (cardEntry === "extract" ? (globalThis.__dshTavernT?.("sidebar.e948d96a") ?? " 份剧本开始") : (globalThis.__dshTavernT?.("sidebar.c788b849") ?? " 项开始")))))
				: h(EmptyState, { noun: initialResourceTitle }));
			const importBtn = (kind, label) => h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => startInitialImport(kind) }, label);
			const initialImportButtons = cardEntry === "resource-edit"
				? h(React.Fragment, null, importBtn("source", (globalThis.__dshTavernT?.("sidebar.539d708d") ?? "导入剧本")), importBtn("worldbook", (globalThis.__dshTavernT?.("common.0270837c") ?? "导入世界书")), importBtn("preset", (globalThis.__dshTavernT?.("sidebar.e4ee6f99") ?? "导入预设")))
				: (cardEntry === "writing-skill" || cardEntry === "extract" ? importBtn("source", (globalThis.__dshTavernT?.("sidebar.539d708d") ?? "导入剧本")) : null);
			const workbenchTasks = [
				{ task: "create", order: 10, primary: true, label: (globalThis.__dshTavernT?.("sidebar.fec2a2ef") ?? "新建人物卡"), description: (globalThis.__dshTavernT?.("sidebar.f3845f3a") ?? "逐题问答确定角色与开场，可选 MVU 变量和前端美化，先看草图再建卡"), start: () => newCardConversation(null, "create", (globalThis.__dshTavernT?.("sidebar.fec2a2ef") ?? "新建人物卡")) },
				{ task: "edit", order: 20, primary: true, label: (globalThis.__dshTavernT?.("sidebar.e536b24e") ?? "修改人物卡"), description: (globalThis.__dshTavernT?.("sidebar.4e6bc053") ?? "先选择人物卡，再追加修改任务提示词"), start: () => setCardEntry("edit") },
				{ task: "gentle", order: 30, label: (globalThis.__dshTavernT?.("sidebar.2ad451f3") ?? "人物卡温和改写"), description: (globalThis.__dshTavernT?.("sidebar.d563c5de") ?? "人物卡被模型拒绝输出时，适当改写为温和版本，减少拒绝并实测效果"), start: () => setCardEntry("gentle") },
				{ task: "mvu", order: 40, label: (globalThis.__dshTavernT?.("sidebar.e0edbaf1") ?? "把人物卡转成 MVU 版"), description: (globalThis.__dshTavernT?.("sidebar.b26f8ff6") ?? "转换为 MVU 后，状态栏绝对不会掉格式"), start: () => setCardEntry("mvu") },
				{ task: "writing-skill", order: 50, label: (globalThis.__dshTavernT?.("sidebar.7055fd35") ?? "创建写作 Skill"), description: (globalThis.__dshTavernT?.("sidebar.334d99eb") ?? "从素材中提炼写作提示词，明确适用与禁用场景，用于前台正文写作"), start: () => openResourcePicker("writing-skill") },
				{ task: "extract", order: 60, label: (globalThis.__dshTavernT?.("sidebar.1b0ca6a7") ?? "从剧本新建人物卡"), description: (globalThis.__dshTavernT?.("sidebar.cff1730e") ?? "先选择至少一份剧本，再进入工作台"), start: () => openResourcePicker("extract") },
				{ task: "resource-edit", order: 70, label: (globalThis.__dshTavernT?.("sidebar.780399af") ?? "修改剧本 / 世界书 / 预设"), description: (globalThis.__dshTavernT?.("sidebar.98aa3e95") ?? "先选择一个目标，再进入工作台修改"), start: () => openResourcePicker("resource-edit") },
				{ task: "blank", order: 80, primary: true, label: (globalThis.__dshTavernT?.("sidebar.2a528cc9") ?? "空白开始"), description: (globalThis.__dshTavernT?.("sidebar.f0dd4a31") ?? "不追加任务提示词，自由使用完整卡片 Agent"), start: () => newCardConversation(null) },
				...pluginWorkbenchTasks.filter(e => !e.modeTab)
			].sort((a, b) => a.order - b.order);
			const renderWorkbenchTask = entry => h("button", { key: entry.task, type: "button", className: "dsh-tavern-card-pick", disabled: busy, onClick: entry.start || (() => newCardConversation(null, entry.task, entry.label)) }, h("b", null, entry.label), entry.description ? h("span", null, entry.description) : null);
			const cardEntryHint = {
				"writing-skill": (globalThis.__dshTavernT?.("sidebar.3444fd23") ?? "选择参考素材（至少 1 份）"),
				extract: (globalThis.__dshTavernT?.("sidebar.9cbb06ce") ?? "选择初始剧本（至少 1 份）"),
				mvu: (globalThis.__dshTavernT?.("sidebar.cd205d52") ?? "选择要转换的人物卡"),
				"resource-edit": (globalThis.__dshTavernT?.("sidebar.e48ebee0") ?? "选择一个编辑目标")
			}[cardEntry];
			const cardPicker = h("div", { className: "dsh-tavern-card-picker", role: "dialog", "aria-modal": "true", "aria-label": (globalThis.__dshTavernT?.("sidebar.c0107e76") ?? "选择卡片工作台起始任务") }, pickerError,
				h("div", { className: "dsh-tavern-card-picker-head" },
					cardEntry ? h("button", { className: "dsh-tavern-btn", onClick: () => setCardEntry("") }, (globalThis.__dshTavernT?.("common.4968e7f6") ?? "← 返回")) : h("span", null, (globalThis.__dshTavernT?.("sidebar.d729281e") ?? "选择起始任务")),
					cardEntryHint ? h("span", null, cardEntryHint) : null,
					h("span", { className: "dsh-tavern-spacer" }),
					cardEntry === "edit" || cardEntry === "gentle" || cardEntry === "mvu" ? h(MobileCardImportButton, { inputRef: fileRef, disabled: busy, onImported: refreshImportedCards }) : null,
					initialImportButtons,
					h("button", { className: "dsh-tavern-btn", onClick: closePicker }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
				cardImportNotice,
				h("input", { ref: initialImportRef, type: "file", style: { display: "none" }, onChange: e => { const f = e.target.files?.[0]; if (f) importInitialResource(f, initialImportKindRef.current); e.target.value = ""; } }),
				(cardEntry === "edit" || cardEntry === "gentle" || cardEntry === "mvu") ? workbenchCards
					: cardEntry === "writing-skill" || cardEntry === "extract" || cardEntry === "resource-edit" ? initialResourcePicker
					: h(React.Fragment, null,
						workbenchTasks.filter(e => e.primary).map(renderWorkbenchTask),
						h("button", { type: "button", className: "dsh-tavern-card-pick dsh-tavern-workbench-more", disabled: busy, "aria-expanded": moreWorkbenchTasksOpen, "aria-controls": "dsh-tavern-more-workbench-tasks", onClick: () => setMoreWorkbenchTasksOpen(v => !v) }, (globalThis.__dshTavernT?.("sidebar.bacfb53f") ?? "更多任务"), h(Icon, { name: "chevron", size: 16 })),
						h("div", { id: "dsh-tavern-more-workbench-tasks", hidden: !moreWorkbenchTasksOpen }, workbenchTasks.filter(e => !e.primary).map(renderWorkbenchTask))));
			const debugTargetDialog = debugTargetPicker ? h(packUi.Modal, {
				title: (globalThis.__dshTavernT?.("sidebar.7c0dce86") ?? "选择调试工作台"), busy: debugAttachBusy || busy, className: "dsh-tavern-debug-target-modal",
				onClose: () => { if (!debugAttachBusy && !busy) setDebugTargetPicker(null); },
				foot: h("footer", null,
					h(packUi.Button, { variant: "primary", disabled: debugAttachBusy || busy, onClick: () => { void createNewDebugWorkbenchFromPicker(debugTargetPicker); } }, (globalThis.__dshTavernT?.("sidebar.8c040f7c") ?? "新建调试对话")),
					h(packUi.Button, { disabled: debugAttachBusy || busy, onClick: () => setDebugTargetPicker(null) }, (globalThis.__dshTavernT?.("common.625fb26b") ?? "取消")))
			},
				h("p", { className: "dsh-tavern-debug-target-hint" }, (globalThis.__dshTavernT?.("sidebar.dcaccd98") ?? "这张人物卡已有工作台对话。可把本局游玩记录附加到已有对话继续调试（会替换该对话原先关联的游玩记录），或新建调试对话。")),
				h("div", { className: "dsh-tavern-debug-target-list", role: "list" },
					debugTargetPicker.candidates.map(item => {
						const summary = summaries[item.sessionId], stamp = tavernHistoryStamp(item, summary, summaries, historyOrder), preview = historyPreview(item, summary);
						return h("button", { key: item.sessionId, type: "button", role: "listitem", className: "dsh-tavern-debug-target-item", disabled: debugAttachBusy || busy, onClick: () => { void attachPlayChatToExistingWorkbench(item, debugTargetPicker); } },
							h("span", { className: "dsh-tavern-debug-target-title" }, historyTitle(item, summary)),
							h("span", { className: "dsh-tavern-debug-target-meta" }, preview.floorBadge ? h("span", null, preview.floorBadge) : null, stamp ? h("span", null, formatTime(stamp)) : null));
					}))) : null;
			return h(React.Fragment, null, h(TavernErrorCenter), debugTargetDialog, collapsedSidebar, h("div", { className: "dsh-tavern-sidebar", style: { display: collapsed ? "none" : undefined, position: "relative", width: props.embedded ? "100%" : props.width + "px" } },
				h("div", { className: "dsh-tavern-side-top" },
					collapsed ? null : h("button", { className: "dsh-tavern-side-collapse", title: (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), "aria-label": (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), onClick: () => props.toggleSidebar() }, h("span", { "aria-hidden": "true" }, "‹"), h("span", null, (globalThis.__dshTavernT?.("common.5d581564") ?? "收起"))),
					h("div", { className: "dsh-tavern-side-head" }, h("div", { className: "dsh-tavern-side-brand dsh-tavern-lockup", role: "img", "aria-label": "DSH Tavern" }), props.embedded ? null : h("button", { className: "dsh-tavern-side-icon", title: (globalThis.__dshTavernT?.("sidebar.ae10326e") ?? "收起侧栏"), onClick: props.toggleSidebar }, "◧")),
					h("div", { className: "dsh-tavern-mode-switch", style: pluginModeTabs.length ? { "--dsh-tavern-mode-count": String(2 + pluginModeTabs.length <= 4 ? 2 + pluginModeTabs.length : Math.ceil((2 + pluginModeTabs.length) / 2)) } : undefined },
						h("button", { className: uiMode === "play" ? "active" : "", disabled: busy, onClick: () => switchToPlay() }, (globalThis.__dshTavernT?.("sidebar.9a83dd80") ?? "游玩")),
						h("button", { className: uiMode === "card" ? "active" : "", disabled: busy, onClick: () => switchMode("card") }, (globalThis.__dshTavernT?.("common.46b64b21") ?? "卡片")),
						pluginModeTabs.map(entry => {
							const modeKey = "task:" + entry.task;
							return h("button", { key: entry.task, className: uiMode === modeKey ? "active" : "", title: entry.description || entry.label, disabled: busy, onClick: () => switchMode(modeKey) }, entry.modeTab.label);
						})),
					h("button", { className: "dsh-tavern-side-new", disabled: busy, onClick: () => { if (activePluginMode) launchPluginMode(activePluginMode); else openPicker(); } },
						uiMode === "play" ? (openingPicker ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebar.d1a701e2", { p0: openingPicker.card.name }) : ("继续开局 · " + openingPicker.card.name)) : (globalThis.__dshTavernT?.("sidebar.8d4384c1") ?? "＋ 选择人物卡 · 新开游玩")) : activePluginMode ? activePluginMode.modeTab.newLabel : (globalThis.__dshTavernT?.("sidebar.0a604ad3") ?? "＋ 新建卡片工作台对话"))),
				h("input", { ref: fileRef, type: "file", multiple: true, accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: e => { const files = Array.from(e.target.files || []); e.target.value = ""; void importPickedCards(files); } }),
				cardUpdate.input, cardUpdate.element, playExport.element,
				h("div", { className: "dsh-tavern-side-title dsh-tavern-history-heading" },
					h("span", null, historyHeadingLabel),
					h("button", { type: "button", className: "dsh-tavern-history-action", "aria-haspopup": "dialog", disabled: busy || !hasHistoryInMode, onClick: openHistoryManager }, (globalThis.__dshTavernT?.("common.4989b5cf") ?? "管理"))),
				h("div", { ref: sideListRef, className: "dsh-tavern-side-list", onScroll: onSideListScroll }, rows.length || archiveGroup ? rows : h(EmptyState, { noun: uiMode === "play" ? (globalThis.__dshTavernT?.("sidebar.5ad7ebe4") ?? "游玩对话") : activePluginMode ? activePluginMode.modeTab.emptyNoun : (globalThis.__dshTavernT?.("sidebar.a131bc01") ?? "卡片工作台对话") }), archiveGroup),
				deleteNotice ? h("div", { role: "status", style: { padding: "4px 12px" } }, deleteNotice) : null,
				!picking && error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null,
				collapsed ? null : props.renderSlot("tavern.sidebar.chrome", {}),
				renderTavernUpdateBlock(updateStatus, hostCompatibility, { isBusy: updater.current?.isBusy(updateStatus) ?? false, checkUpdate, performUpdate, cancelUpdate }),
				!collapsed ? portalOverlay(historyManagerPanel) : null,
				!collapsed && (openingPicker || (picking && uiMode === "play")) ? portalOverlay(h("div", { key: "play-picker", className: "dsh-tavern-picker-overlay", style: { display: picking && uiMode === "play" && !cardUpdate.open ? undefined : "none" }, onMouseDown: e => { if (e.target === e.currentTarget) closePicker(); } }, playPicker)) : null,
				!collapsed && picking && uiMode === "card" ? portalOverlay(h("div", { key: "card-picker", className: "dsh-tavern-picker-overlay", onMouseDown: e => { if (e.target === e.currentTarget) closePicker(); } }, cardPicker)) : null,
				cardZipImport ? cardZipImport.element : null));
		}

		function register(input) {
			const ctx = input.ctx, slots = input.slots;
			const resolveUiWorkspace = () => { try { return ctx.get("uiWorkspace") || null; } catch (_) { return null; } };
			ctx.effect(() => { ctx.layout?.panels?.setRightbar?.(Math.round(window.innerWidth * 0.3)); }, "dsh-tavern: default right sidebar width");
			ctx.effect(() => {
				document.body.classList.add("dsh-tavern-shell-active");
				const cleanups = [installTavernLandingStyles(document), installVisualViewportPin(document), installTavernBrand(document, __TAVERN_BRAND_URLS__), installHScroll(window, "capture")];
				return () => { cleanups.reverse().forEach(fn => fn()); document.body.classList.remove("dsh-tavern-shell-active"); };
			}, "dsh-tavern: shell marker");
			ctx.effect(() => {
				const originals = new Map(), selector = '[data-slot="settings.launcher"] button[data-signed-out]';
				const sync = () => {
					const label = (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置");
					for (const btn of document.querySelectorAll(selector)) {
						if (!originals.has(btn)) originals.set(btn, btn.getAttribute("aria-label"));
						if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
					}
				};
				const observer = new MutationObserver(records => {
					for (const r of records) {
						if (r.type === "attributes") { if (r.target?.nodeType === 1 && r.target.matches?.(selector)) { sync(); return; } continue; }
						for (const n of r.addedNodes) if (n?.nodeType === 1 && (n.matches?.(selector) || n.querySelector?.(selector))) { sync(); return; }
					}
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
				sync();
				return () => { observer.disconnect(); for (const [btn, label] of originals) label === null ? btn.removeAttribute("aria-label") : btn.setAttribute("aria-label", label); };
			}, "dsh-tavern: settings launcher label");
			ctx.effect(() => {
				const list = ctx.sessions && ctx.sessions.list;
				if (!list) return () => {};
				const sync = () => document.body.classList.toggle("dsh-tavern-sessions-pending", list.getSnapshot().phase === "pending");
				const unsub = list.subscribe(sync); sync();
				return () => { unsub(); document.body.classList.remove("dsh-tavern-sessions-pending"); };
			}, "dsh-tavern: hide hero until sessions load");
			ctx.effect(() => slots.inject("conversation.hero.brand.mark", () => slots.register({ name: "conversation.hero.brand.mark" },
				() => React.createElement("span", { className: "dsh-tavern-hero-lockup dsh-tavern-lockup", role: "img", "aria-label": "DSH Tavern" }))), "dsh-tavern: hero brand");
			ctx.effect(() => slots.inject("sidebar.brand.mark", () => slots.register({ name: "sidebar.brand.mark", priority: -1 },
				props => { const size = (props && props.size) || 24; return React.createElement("span", { className: "dsh-tavern-logo", "aria-hidden": "true", style: { width: size + 4, height: size + 4 } }); })), "dsh-tavern: sidebar brand mark");
			let sidebarWide = false;
			function closeNarrowSidebar() {
				const frame = typeof document !== "undefined" ? document.querySelector('[data-slot="root"] > [class*="_frame"]') : null;
				if (frame && frame.hasAttribute("data-sidebar-collapsed")) { sidebarWide = false; return; }
				if (sidebarWide) { sidebarWide = false; ctx.layout.toggleSidebar(); }
			}
			const openTabIfWide = tab => sessionId => narrowLayout() ? closeNarrowSidebar() : openTavernSidebarTab(ctx, tab, { sessionId });
			ctx.effect(() => slots.inject("sidebar.workspaces", () => slots.register(
				{ name: "sidebar.workspaces", priority: -1, children: { "tavern.sidebar.chrome": { kind: "list", scope: "root" } } },
				props => {
					sidebarWide = Boolean(props.wide);
					return React.createElement(TavernSidebar, Object.assign({}, props, {
						collapsed: !props.wide, embedded: true, closeNarrowSidebar,
						sessions: createSessionCompat(ctx.sessions, resolveUiWorkspace()), workspaces: ctx.workspaces,
						conversationHost: createConversationHostAdapter(ctx), executeSlash: createTavernFrameSlashExecutor(ctx), theme: ctx.theme,
						renameChat: async (sessionId, title) => { await rpc("renameConversation", { sessionId, title }, sessionId); notifyTavernDataChanged(["sessions"], "conversation.rename"); },
						syncHostTitle: async (sessionId, title) => {
							const session = ctx.sessions.binding(sessionId)?.session;
							return session !== undefined && Boolean((await session.rename(title))?.ok);
						},
						renameSession: async (sessionId, title) => {
							const session = ctx.sessions.binding(sessionId)?.session;
							if (session === undefined) throw new Error((globalThis.__dshTavernT?.("sidebar.69ef375f") ?? "找不到该对话"));
							const result = await session.rename(title);
							if (!result.ok) throw new Error(result.error.message);
							await rpc("renameConversation", { sessionId, title }, sessionId);
							notifyTavernDataChanged(["sessions"], "conversation.rename");
						},
						archiveSession: sessionId => ctx.workspaces.archiveSession(sessionId),
						toggleSidebar: () => { if (props.wide) ctx.layout.toggleSidebar(); else props.expandSidebar(); },
						openConversationSettingsTab: async sessionId => {
							if (narrowLayout()) return closeNarrowSidebar();
							if (tavernSettingsTabsShownFor === sessionId) return;
							tavernSettingsTabsShownFor = sessionId;
							if (!await tavernAutoOpenStatus.read()) { if (tavernSettingsTabsShownFor === sessionId) tavernSettingsTabsShownFor = ""; return; }
							if (tavernRightColumnShowing(ctx, ["dsh-tavern:conversation-settings", "dsh-tavern:status"])) return;
							const opened = await openTavernSidebarTab(ctx, { type: "dsh-tavern:conversation-settings" }, { sessionId }) && await openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId });
							if (!opened) { if (tavernSettingsTabsShownFor === sessionId) tavernSettingsTabsShownFor = ""; return; }
							expandTavernRightColumn(ctx);
						},
						openCardLibraryTab: openTabIfWide({ type: "dsh-tavern:cards", meta: null }),
						openPresetLibraryTab: openTabIfWide({ type: "dsh-tavern:presets" }),
						openWorldBookLibraryTab: openTabIfWide({ type: "dsh-tavern:worldbooks" }),
						openResourcesTab: openTabIfWide({ type: "dsh-tavern:resources" }),
						openPluginModeTab: async (sessionId, tabId) => {
							if (narrowLayout()) return closeNarrowSidebar();
							if (!tabId) return false;
							if (tavernPluginModeTabShownFor === sessionId) return true;
							if (ctx.betterSidebar && typeof ctx.betterSidebar.getTab === "function" && !ctx.betterSidebar.getTab(tabId)) return false;
							tavernPluginModeTabShownFor = sessionId;
							if (tavernRightColumnShowing(ctx, [tabId])) return true;
							const opened = await openTavernSidebarTab(ctx, { type: tabId }, { sessionId });
							if (!opened) { if (tavernPluginModeTabShownFor === sessionId) tavernPluginModeTabShownFor = ""; return false; }
							expandTavernRightColumn(ctx);
							return true;
						},
						appendMention: input.appendMention, appendDraftBlock: input.appendDraftBlock,
						injectTaskPrompt: input.injectTaskPrompt, cleanWorkspaceDraft: input.cleanWorkspaceDraft
					}));
				})), "dsh-tavern: Tavern workspace browser");
		}
		return Object.freeze({ register });
		}
		const tavernShellFeature = createTavernShellFeatureModule();
