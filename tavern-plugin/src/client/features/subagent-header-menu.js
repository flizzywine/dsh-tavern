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
				seen.add(entry.id);
				const external = entry.mode === "external";
				const summary = byId[entry.id] || null;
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
				const direct = ctx.get("uiSession.sessionStatus");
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
			const [offsetX, setOffsetX] = React.useState(0);
			const rootRef = React.useRef(null);
			const triggerRef = React.useRef(null);
			const menuRef = React.useRef(null);

			React.useEffect(function () {
				if (!visible && open) setOpen(false);
			}, [visible, open]);

			React.useEffect(function () {
				setOpen(false);
			}, [sessionId]);

			React.useEffect(function () {
				if (!open) {
					setOffsetX(0);
					return undefined;
				}
				function onPointerDown(event) {
					const target = event && event.target;
					if (rootRef.current && target && rootRef.current.contains(target)) return;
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
				if (!open || !menuRef.current || typeof window === "undefined") return undefined;
				function clamp() {
					const node = menuRef.current;
					if (!node || typeof node.getBoundingClientRect !== "function") return;
					const rect = node.getBoundingClientRect();
					const vw = window.innerWidth || 0;
					if (!vw || !rect.width) return;
					const margin = 12;
					let shift = 0;
					if (rect.right > vw - margin) shift -= rect.right - (vw - margin);
					if (rect.left + shift < margin) shift += margin - (rect.left + shift);
					setOffsetX(Math.round(shift));
				}
				clamp();
				window.addEventListener("resize", clamp);
				return function () { window.removeEventListener("resize", clamp); };
			}, [open]);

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

			if (!visible) return null;

			const view = readSubagentCatalogView({
				parentSessionId: sessionId,
				listSnapshot: listSnapshot,
				statusMap: statusMap,
			});
			const title = subagentMenuText("subagentMenu.title", "子代理");
			const triggerLabel = view.totalCount > 0
				? subagentMenuText("subagentMenu.triggerAriaCount", "子代理（{count}）", { count: view.totalCount })
				: title;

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
				open ? h("div", {
					ref: menuRef,
					className: "dsh-tavern-more-menu dsh-tavern-subagent-menu",
					role: "menu",
					"aria-label": title,
					style: offsetX ? { transform: "translateX(" + offsetX + "px)" } : undefined,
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
											h("span", { className: "dsh-tavern-subagent-dot is-" + entry.status, "aria-hidden": "true" }),
											h("span", { className: "dsh-tavern-subagent-copy" },
												h("span", { className: "dsh-tavern-subagent-label" }, entry.primaryLabel),
												entry.secondaryLabel ? h("span", { className: "dsh-tavern-subagent-sub" }, entry.secondaryLabel) : null),
											h("span", { className: "dsh-tavern-subagent-status is-" + entry.status }, statusText));
									}))) : null);
		}
