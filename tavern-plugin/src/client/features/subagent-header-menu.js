		const EMPTY_SUBAGENT_LIST_SNAPSHOT = Object.freeze({
			byId: Object.freeze({}),
			projectionsBySession: Object.freeze({})
		});
		const EMPTY_SUBAGENT_STATUS_MAP = new Map();
		const EMPTY_SUBAGENT_LIST_STORE = Object.freeze({
			subscribe: function () { return function () {}; },
			getSnapshot: function () { return EMPTY_SUBAGENT_LIST_SNAPSHOT; }
		});
		const EMPTY_SUBAGENT_STATUS_STORE = Object.freeze({
			subscribe: function () { return function () {}; },
			getSnapshot: function () { return EMPTY_SUBAGENT_STATUS_MAP; }
		});
		const EMPTY_SUBAGENT_SLOT_STORE = Object.freeze({
			subscribe: function () { return function () {}; },
			getSnapshot: function () { return false; }
		});

		function subagentMenuText(key, fallback, params) {
			if (typeof globalThis.__dshTavernT === "function") {
				return params ? globalThis.__dshTavernT(key, params) : globalThis.__dshTavernT(key);
			}
			if (!params) return fallback;
			return String(fallback).replace(/\{([a-zA-Z0-9_]+)\}/g, function (_, name) {
				return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : "";
			});
		}

		function hasNativeSubagentHeaderEntry(ctx, slots) {
			try {
				if (ctx && typeof ctx.get === "function" && ctx.get("sessionPanelActivities")) return true;
			} catch (_) {}
			try {
				const entries = slots && typeof slots.entries === "function"
					? slots.entries("conversation.session.header.actions")
					: null;
				if (Array.isArray(entries) && entries.some(function (entry) {
					return Boolean(entry && entry.id === "subagent-catalog" && entry.priority !== -1);
				})) {
					return true;
				}
			} catch (_) {}
			return false;
		}

		function isSubagentSessionId(sessionId, sessions, listSnapshot) {
			if (!sessionId) return false;
			try {
				if (sessions && typeof sessions.subagentAddress === "function" && sessions.subagentAddress(sessionId)) return true;
			} catch (_) {}
			return listSnapshot?.byId?.[sessionId]?.origin === "subagent";
		}

		function shouldShowTavernSubagentHeaderMenu(input) {
			if (!input || !input.sessionId || input.hasNative) return false;
			if (isSubagentSessionId(input.sessionId, input.sessions, input.listSnapshot)) return false;
			if (!input.mode) return false;
			if (isPlayMode(input.mode) && input.debugViewEnabled !== true) return false;
			return true;
		}

		function readSubagentCatalogView(input) {
			const parentSessionId = String((input && input.parentSessionId) || "");
			const listSnapshot = (input && input.listSnapshot) || {};
			const statusMap = input && input.statusMap;
			const projection = parentSessionId && listSnapshot.projectionsBySession
				? listSnapshot.projectionsBySession[parentSessionId] || null
				: null;
			const rawEntries = Array.isArray(projection?.values?.subagentCatalog) ? projection.values.subagentCatalog : [];
			const byId = listSnapshot.byId || {};
			const seen = new Set();
			const entries = [];
			let runningCount = 0;

			for (const entry of rawEntries) {
				if (!entry || typeof entry.id !== "string" || !entry.id || seen.has(entry.id)) continue;
				const summary = byId[entry.id] || null;
				if (input.actorTraceIds && (!input.actorTraceIds.includes(entry.id) || entry.mode !== "continuable"
					|| summary?.parentId && summary.parentId !== parentSessionId)) continue;
				seen.add(entry.id);
				const external = entry.mode === "external";
				const description = entry.label || summary?.title || "";
				const name = (entry.mode === "continuable" || entry.mode === "external")
					? (entry.name || entry.id)
					: entry.id;
				const primaryLabel = description || name;
				const secondaryLabel = description && name && name !== description ? name : "";
				const liveRunning = statusMap && typeof statusMap.get === "function"
					? statusMap.get(entry.id)?.running
					: undefined;
				const running = !external && (liveRunning ?? summary?.running) === true;
				const completed = !external && !running && summary?.projectionValues?.subagentTiming?.lastTurnCompleted === true;
				const status = external ? "external" : running ? "running" : completed ? "done" : "inactive";
				if (running) runningCount += 1;
				entries.push({
					id: entry.id,
					mode: entry.mode,
					external: external,
					primaryLabel: primaryLabel,
					secondaryLabel: secondaryLabel,
					status: status,
					running: running,
					completed: completed,
					address: external ? null : {
						parentSessionId: parentSessionId,
						childSessionId: entry.id,
						mode: entry.mode,
					},
				});
			}

			return {
				state: projection?.state || "idle",
				error: projection?.error || null,
				entries: entries,
				runningCount: runningCount,
				totalCount: entries.length,
			};
		}

		function subagentStatusLabel(status) {
			if (status === "running") return subagentMenuText("subagentMenu.statusRunning", "运行中");
			if (status === "done") return subagentMenuText("subagentMenu.statusDone", "已完成");
			if (status === "external") return subagentMenuText("subagentMenu.statusExternal", "外部任务");
			return subagentMenuText("subagentMenu.statusInactive", "已停止");
		}

		function subagentRowContents(entry, statusText) {
			const h = React.createElement;
			return h(React.Fragment, null,
				h("span", { className: "dsh-tavern-subagent-dot is-" + entry.status, "aria-hidden": "true" }),
				h("span", { className: "dsh-tavern-subagent-copy" },
					h("span", { className: "dsh-tavern-subagent-label" }, entry.primaryLabel),
					entry.secondaryLabel ? h("span", { className: "dsh-tavern-subagent-sub" }, entry.secondaryLabel) : null),
				h("span", { className: "dsh-tavern-subagent-status is-" + entry.status }, statusText));
		}

		function TavernGamePageSubagents({ sessions, sessionId, actorTraceIds }) {
			const h = React.createElement;
			const snapshot = React.useSyncExternalStore(sessions.list.subscribe, sessions.list.getSnapshot);
			const traceKey = JSON.stringify(actorTraceIds);
			const [failedTraceKey, setFailedTraceKey] = React.useState(null);
			React.useEffect(function () {
				// Load only the open page's direct-child catalog. Updates are published to
				// that parent's store entry, even if the request completes after a switch.
				let active = true;
				Promise.resolve().then(() => active && sessions.refreshProjections(sessionId))
					.catch(() => { if (active) setFailedTraceKey(traceKey); });
				return () => { active = false; };
			}, [sessions, sessionId, traceKey]);
			const view = readSubagentCatalogView({ parentSessionId: sessionId, listSnapshot: snapshot, actorTraceIds });
			if (!view.totalCount) {
				const text = view.state === "error" || failedTraceKey === traceKey ? subagentMenuText("subagentMenu.loadError", "子代理列表加载失败")
					: view.state === "ready" ? subagentMenuText("subagentMenu.empty", "本局暂无子代理")
					: subagentMenuText("subagentMenu.loading", "正在加载子代理…");
				return h("p", { className: "dsh-tavern-subagent-empty", role: "status" }, text);
			}
			return h("div", { className: "dsh-tavern-subagent-list", role: "list" }, view.entries.map(entry =>
				h("div", { key: entry.id, className: "dsh-tavern-subagent-item", role: "listitem" },
					subagentRowContents(entry, subagentStatusLabel(entry.status)))));
		}

		function SubagentMenuIcon() {
			return React.createElement("svg", {
				width: 15,
				height: 15,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.8,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				className: "dsh-tavern-subagent-icon"
			},
				React.createElement("circle", { cx: 12, cy: 6, r: 2.75 }),
				React.createElement("circle", { cx: 6, cy: 17.5, r: 2.5 }),
				React.createElement("circle", { cx: 18, cy: 17.5, r: 2.5 }),
				React.createElement("path", { d: "M10.4 8.3L7.3 15.2M13.6 8.3L16.7 15.2" }));
		}

		function resolveSubagentStatusStore(ctx) {
			try {
				if (!ctx || typeof ctx.get !== "function") return null;
				const direct = ctx.get("uiSession:sessionStatus") ?? ctx.get("uiSession.sessionStatus");
				if (direct && typeof direct.getSnapshot === "function" && typeof direct.subscribe === "function") return direct;
				const uiSession = ctx.get("uiSession");
				const nested = uiSession && uiSession.sessionStatus;
				if (nested && typeof nested.getSnapshot === "function" && typeof nested.subscribe === "function") return nested;
			} catch (_) {}
			return null;
		}

		function SubagentStatusHookBridge({ useSessionStatus, onStatus }) {
			const statuses = useSessionStatus(function (value) { return value; });
			React.useEffect(function () {
				onStatus(statuses instanceof Map ? statuses : null);
			}, [statuses, onStatus]);
			React.useEffect(function () {
				return function () { onStatus(null); };
			}, [onStatus]);
			return null;
		}

		function canPortalSubagentMenu() {
			if (typeof canPortalHeaderMenu === "function") return canPortalHeaderMenu();
			return typeof ReactDOM !== "undefined"
				&& Boolean(ReactDOM)
				&& typeof ReactDOM.createPortal === "function"
				&& typeof document !== "undefined"
				&& Boolean(document.body);
		}

		function computeSubagentMenuPlacement(triggerRect, menuRect, viewport) {
			if (typeof computeHeaderMenuPlacement === "function") {
				return computeHeaderMenuPlacement(triggerRect, menuRect, viewport, { defaultWidth: 296, maxHeightCap: 360 });
			}
			const margin = 12;
			const gap = 6;
			const vw = viewport && viewport.width > 0 ? viewport.width : 0;
			const vh = viewport && viewport.height > 0 ? viewport.height : 0;
			const measuredWidth = menuRect && menuRect.width > 0 ? menuRect.width : 296;
			const menuWidth = vw > 0 ? Math.min(measuredWidth, Math.max(0, vw - margin * 2)) : measuredWidth;
			const menuHeight = menuRect && menuRect.height > 0 ? menuRect.height : 0;

			let left = triggerRect ? triggerRect.left : margin;
			if (vw > 0) {
				const maxLeft = Math.max(margin, vw - margin - menuWidth);
				if (left + menuWidth > vw - margin && triggerRect) {
					left = triggerRect.right - menuWidth;
				}
				left = Math.min(Math.max(left, margin), maxLeft);
			}

			const triggerTop = triggerRect ? triggerRect.top : 0;
			const triggerBottom = triggerRect ? triggerRect.bottom : 0;
			const below = vh > 0 ? Math.max(0, vh - margin - (triggerBottom + gap)) : 360;
			const above = vh > 0 ? Math.max(0, triggerTop - gap - margin) : 0;
			const openUp = vh > 0 && menuHeight > below && above > below;
			const availableHeight = openUp ? above : below;
			const maxHeight = vh > 0
				? Math.max(0, Math.min(360, Math.floor(Math.min(vh * 0.6, availableHeight))))
				: 360;
			const renderedHeight = menuHeight > 0 ? Math.min(menuHeight, maxHeight || menuHeight) : 0;
			const top = openUp
				? Math.max(margin, Math.round(triggerTop - gap - renderedHeight))
				: Math.round(triggerBottom + gap);

			return {
				top: top,
				left: Math.round(left),
				maxHeight: maxHeight,
				side: openUp ? "up" : "down",
			};
		}

		function TavernSubagentHeaderMenu(props) {
			const h = React.createElement;
			const sessionId = String(props.sessionId || "");
			const ctx = props.ctx;
			const slots = props.slots;
			const sessions = props.sessions || (ctx && ctx.sessions) || null;
			const listStore = sessions && sessions.list && typeof sessions.list.subscribe === "function" && typeof sessions.list.getSnapshot === "function"
				? sessions.list
				: EMPTY_SUBAGENT_LIST_STORE;
			const statusStore = resolveSubagentStatusStore(ctx) || EMPTY_SUBAGENT_STATUS_STORE;
			const useStatusHook = statusStore === EMPTY_SUBAGENT_STATUS_STORE && typeof props.useSessionStatus === "function"
				? props.useSessionStatus
				: null;

			const preferences = React.useSyncExternalStore(
				displayPreferences.subscribe,
				displayPreferences.snapshot,
				displayPreferences.snapshot
			);
			const listSnapshot = React.useSyncExternalStore(
				listStore.subscribe,
				listStore.getSnapshot,
				listStore.getSnapshot
			);
			const storeStatusMap = React.useSyncExternalStore(
				statusStore.subscribe,
				statusStore.getSnapshot,
				statusStore.getSnapshot
			);
			const [hookStatusMap, setHookStatusMap] = React.useState(null);
			const statusMap = statusStore !== EMPTY_SUBAGENT_STATUS_STORE ? storeStatusMap : hookStatusMap;

			const nativeStore = React.useMemo(function () {
				if (!slots || typeof slots.subscribe !== "function") return EMPTY_SUBAGENT_SLOT_STORE;
				return {
					subscribe: function (listener) {
						return slots.subscribe("conversation.session.header.actions", listener);
					},
					getSnapshot: function () {
						return hasNativeSubagentHeaderEntry(ctx, slots);
					},
				};
			}, [ctx, slots]);
			const hasNative = React.useSyncExternalStore(
				nativeStore.subscribe,
				nativeStore.getSnapshot,
				nativeStore.getSnapshot
			) || hasNativeSubagentHeaderEntry(ctx, slots);

			const mode = useTavernSessionMode(sessionId);
			const visible = shouldShowTavernSubagentHeaderMenu({
				sessionId: sessionId,
				mode: mode,
				debugViewEnabled: preferences?.debugViewEnabled === true,
				sessions: sessions,
				listSnapshot: listSnapshot,
				hasNative: hasNative,
			});

			const [open, setOpen] = React.useState(false);
			const [placement, setPlacement] = React.useState(null);
			const [stageScheme, setStageScheme] = React.useState(null);
			const rootRef = React.useRef(null);
			const triggerRef = React.useRef(null);
			const menuRef = React.useRef(null);
			const useLayout = typeof window !== "undefined" && typeof React.useLayoutEffect === "function"
				? React.useLayoutEffect
				: React.useEffect;

			const updatePlacement = React.useCallback(function () {
				const triggerNode = triggerRef.current;
				if (!triggerNode || typeof triggerNode.getBoundingClientRect !== "function" || typeof window === "undefined") return;
				const triggerRect = triggerNode.getBoundingClientRect();
				const menuNode = menuRef.current;
				const menuRect = menuNode && typeof menuNode.getBoundingClientRect === "function"
					? menuNode.getBoundingClientRect()
					: null;
				const vw = (typeof document !== "undefined" && document.documentElement && document.documentElement.clientWidth)
					|| window.innerWidth
					|| 0;
				const vh = window.innerHeight || 0;
				const next = computeSubagentMenuPlacement(triggerRect, menuRect, { width: vw, height: vh });
				setPlacement(function (prev) {
					if (prev
						&& prev.top === next.top
						&& prev.left === next.left
						&& prev.maxHeight === next.maxHeight
						&& prev.side === next.side) {
						return prev;
					}
					return next;
				});
			}, []);

			React.useEffect(function () {
				if (!visible && open) setOpen(false);
			}, [visible, open]);

			React.useEffect(function () {
				setOpen(false);
			}, [sessionId]);

			React.useEffect(function () {
				if (!open) {
					setPlacement(null);
					setStageScheme(null);
					return undefined;
				}
				const schemeHost = triggerRef.current && typeof triggerRef.current.closest === "function"
					? triggerRef.current.closest("[data-dsh-card-stage-scheme]")
					: null;
				setStageScheme(schemeHost ? schemeHost.getAttribute("data-dsh-card-stage-scheme") : null);
				function onPointerDown(event) {
					const target = event && event.target;
					if (target && typeof target.nodeType === "number") {
						if (rootRef.current && rootRef.current.contains(target)) return;
						if (menuRef.current && menuRef.current.contains(target)) return;
					}
					setOpen(false);
				}
				function onKeyDown(event) {
					if (event && event.key === "Escape") {
						event.preventDefault();
						setOpen(false);
						if (triggerRef.current && typeof triggerRef.current.focus === "function") {
							triggerRef.current.focus();
						}
					}
				}
				document.addEventListener("pointerdown", onPointerDown, true);
				document.addEventListener("keydown", onKeyDown);
				return function () {
					document.removeEventListener("pointerdown", onPointerDown, true);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [open]);

			React.useEffect(function () {
				if (!open || typeof window === "undefined") return undefined;
				function onScroll(event) {
					const target = event && event.target;
					if (target && typeof target.nodeType === "number" && menuRef.current && menuRef.current.contains(target)) return;
					updatePlacement();
				}
				window.addEventListener("resize", updatePlacement);
				window.addEventListener("scroll", onScroll, true);
				const vv = window.visualViewport;
				if (vv && typeof vv.addEventListener === "function") {
					vv.addEventListener("resize", updatePlacement);
					vv.addEventListener("scroll", updatePlacement);
				}
				return function () {
					window.removeEventListener("resize", updatePlacement);
					window.removeEventListener("scroll", onScroll, true);
					if (vv && typeof vv.removeEventListener === "function") {
						vv.removeEventListener("resize", updatePlacement);
						vv.removeEventListener("scroll", updatePlacement);
					}
				};
			}, [open, updatePlacement]);

			const refreshCatalog = React.useCallback(function () {
				if (!sessionId || !sessions || typeof sessions.refreshProjections !== "function") return;
				Promise.resolve(sessions.refreshProjections(sessionId)).catch(function () {});
			}, [sessionId, sessions]);

			const openChild = React.useCallback(function (entry) {
				if (!entry || entry.external || !entry.address) return;
				setOpen(false);
				const uiWorkspace = (function () {
					try { return ctx && typeof ctx.get === "function" ? ctx.get("uiWorkspace") || null : null; } catch (_) { return null; }
				})();
				const compat = createSessionCompat(sessions, uiWorkspace);
				Promise.resolve(compat.open(entry.address)).catch(function (error) {
					console.warn("[DSH Tavern] 打开子代理会话失败", error);
				});
			}, [ctx, sessions]);

			const view = readSubagentCatalogView({
				parentSessionId: sessionId,
				listSnapshot: listSnapshot,
				statusMap: statusMap,
			});

			useLayout(function () {
				if (!visible || !open) return;
				updatePlacement();
			}, [visible, open, view.totalCount, view.state, updatePlacement]);

			if (!visible) return null;

			const title = subagentMenuText("subagentMenu.title", "子代理");
			const triggerLabel = view.totalCount > 0
				? subagentMenuText("subagentMenu.triggerAriaCount", "子代理（{count}）", { count: view.totalCount })
				: title;

			const menuStyle = placement
				? {
					position: "fixed",
					top: placement.top + "px",
					left: placement.left + "px",
					right: "auto",
					bottom: "auto",
					maxHeight: placement.maxHeight > 0 ? placement.maxHeight + "px" : undefined,
				}
				: {
					position: "fixed",
					top: "0px",
					left: "0px",
					right: "auto",
					bottom: "auto",
					visibility: "hidden",
				};

			const menuNode = open ? h("div", {
				ref: menuRef,
				className: "dsh-tavern-more-menu dsh-tavern-subagent-menu",
				role: "menu",
				"aria-label": title,
				"data-tavern-subagent-menu-panel": "true",
				"data-placement": placement ? placement.side : "down",
				"data-dsh-card-stage-scheme": stageScheme || undefined,
				style: menuStyle,
			},
				h("div", { className: "dsh-tavern-subagent-menu-head" },
					h("span", { className: "dsh-tavern-subagent-menu-title" },
						title,
						view.totalCount > 0 ? h("span", { className: "dsh-tavern-subagent-menu-badge" }, String(view.totalCount)) : null),
					h("button", {
						type: "button",
						className: "dsh-tavern-subagent-refresh",
						"aria-label": subagentMenuText("subagentMenu.refresh", "刷新"),
						title: subagentMenuText("subagentMenu.refresh", "刷新"),
						onClick: refreshCatalog,
					}, subagentMenuText("subagentMenu.refresh", "刷新"))),
				view.state === "loading" && view.totalCount === 0
					? h("div", { className: "dsh-tavern-subagent-empty" }, subagentMenuText("subagentMenu.loading", "正在加载子代理…"))
					: view.state === "error" && view.totalCount === 0
						? h("div", { className: "dsh-tavern-subagent-error", role: "alert" },
							h("span", null, (view.error && view.error.message) || subagentMenuText("subagentMenu.loadError", "子代理列表加载失败")),
							h("button", { type: "button", className: "dsh-tavern-subagent-retry", onClick: refreshCatalog }, subagentMenuText("subagentMenu.retry", "重试")))
						: view.totalCount === 0
							? h("div", { className: "dsh-tavern-subagent-empty" }, subagentMenuText("subagentMenu.empty", "本局暂无子代理"))
							: h("div", { className: "dsh-tavern-subagent-list" },
								view.entries.map(function (entry) {
									const statusText = subagentStatusLabel(entry.status);
									const disabledReason = entry.external ? subagentMenuText("subagentMenu.externalDisabled", "外部任务不支持在会话内打开") : undefined;
									return h("button", {
										key: entry.id,
										type: "button",
										role: "menuitem",
										className: "dsh-tavern-subagent-item" + (entry.external ? " is-external" : ""),
										disabled: entry.external,
										"aria-disabled": entry.external || undefined,
										"data-subagent-id": entry.id,
										"data-subagent-mode": entry.mode || "",
										"data-subagent-status": entry.status,
										title: disabledReason || (entry.primaryLabel + " · " + statusText),
										onClick: function () { openChild(entry); },
									},
									subagentRowContents(entry, statusText));
								}))) : null;

			const renderedMenu = menuNode
				? (typeof portalHeaderMenu === "function"
					? portalHeaderMenu(menuNode)
					: (canPortalSubagentMenu() ? ReactDOM.createPortal(menuNode, document.body) : menuNode))
				: null;

			return h("div", {
				ref: rootRef,
				className: "dsh-tavern-subagent-menu-wrap",
				"data-tavern-subagent-menu": "true",
			},
				useStatusHook ? h(SubagentStatusHookBridge, { useSessionStatus: useStatusHook, onStatus: setHookStatusMap }) : null,
				h("button", {
					ref: triggerRef,
					type: "button",
					className: "dsh-tavern-btn dsh-tavern-subagent-trigger" + (open ? " active" : "") + (view.runningCount > 0 ? " is-running" : ""),
					"data-tavern-subagent-trigger": "true",
					"aria-haspopup": "menu",
					"aria-expanded": open,
					"aria-label": triggerLabel,
					title: triggerLabel,
					onClick: function () {
						const next = !open;
						setOpen(next);
						if (next) refreshCatalog();
					},
				},
					h(SubagentMenuIcon),
					h("span", { className: "dsh-tavern-subagent-trigger-label" }, title),
					view.runningCount > 0 ? h("span", { className: "dsh-tavern-subagent-running-dot", "aria-hidden": "true" }) : null,
					view.totalCount > 0 ? h("span", { className: "dsh-tavern-subagent-count" }, String(view.totalCount)) : null),
				renderedMenu);
		}
