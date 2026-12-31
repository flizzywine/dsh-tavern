		const TAVERN_ROLLBACK_VIEW_PATHS = Object.freeze([
			["canRollback"], ["canClearIncompleteReply"], ["rollbackTargetTurn"], ["displayRoundOrder"],
			["chatId"], ["clearIncompleteReplyTarget"], ["rollbackUnavailableReason"]
		]);
		const TAVERN_UNDO_VIEW_PATHS = Object.freeze([["undoRollbackTurn"], ["displayRoundOrder"]]);
		const TAVERN_SUPPRESSION_VIEW_PATHS = Object.freeze([
			["mode"], ["suppressedDshErrorTurns"], ["hiddenDshErrorTurns"], ["failedTailTurn"],
			["failedTailPersisted"], ["staleDshErrorTurns"], ["filteredFailureStreak"], ["canRegenerate"]
		]);
		const TAVERN_HISTORY_PROJECTION_VIEW_PATHS = Object.freeze([
			["mode"], ["transcriptTurns"], ["transcriptFrom"], ["regenInProgress"]
		]);
		function TavernDraftRefSync({ useInput, draftRef }) {
			draftRef.current = typeof useInput === "function" ? useInput(snapshot => snapshot && snapshot.draft) : "";
			return null;
		}
		// The regeneration RPC returns only after the model finishes, while its durable
		// regenInProgress marker is written after request preparation. Keep re-reading
		// until that marker is actually visible; a fixed burst can all run before the
		// marker exists and leaves the replaced reply on screen for the whole request.
		function createTavernRegenerationViewRefresher(options) {
			const liveView = options.liveTavernView;
			const storyChanged = options.storyChanged || function () {};
			const onOptimisticRegen = typeof options.onOptimisticRegen === "function" ? options.onOptimisticRegen : null;
			const getSessions = typeof options.getSessions === "function" ? options.getSessions : function () { return options.sessions || null; };
			const schedule = options.schedule || function (run, delay) { return window.setTimeout(run, delay); };
			const cancel = options.cancel || function (timer) { window.clearTimeout(timer); };
			const pending = new Map();
			const optimistic = new Map();
			function currentSessions() {
				const sessions = getSessions();
				return sessions && typeof sessions.handleSessionStatus === "function" ? sessions : null;
			}
			function readHostRunning(sessions, id) {
				try {
					const snap = sessions.binding?.(id)?.session?.getSnapshot?.();
					if (snap && typeof snap.running === "boolean") return snap.running;
					return Boolean(sessions.list?.getSnapshot?.()?.byId?.[id]?.running);
				} catch (_) { return false; }
			}
			function setHostRunning(sessions, id, running) {
				try { sessions.handleSessionStatus(id, running); } catch (_) {}
			}
			function syncOptimisticRunning(id, active, meta) {
				if (meta && meta.foreground === false) return;
				const sessions = currentSessions();
				if (active === true) {
					let entry = optimistic.get(id);
					if (!entry) {
						// 先记住提交前宿主是否已在运行：已有前台生成时不能在结束/拒绝时把停止键按灭。
						entry = { depth: 0, owned: Boolean(sessions && !readHostRunning(sessions, id)), keepRunning: false, aborted: false, failed: false };
						optimistic.set(id, entry);
						if (entry.owned && sessions) setHostRunning(sessions, id, true);
						if (onOptimisticRegen) {
							try { onOptimisticRegen(id, true, meta || null); } catch (_) {}
						}
					}
					entry.depth += 1;
					return;
				}
				const entry = optimistic.get(id);
				if (!entry) return;
				if (meta && meta.sessionRunning === true) entry.keepRunning = true;
				if (meta && meta.aborted === true) entry.aborted = true;
				if (meta && meta.failed === true) entry.failed = true;
				entry.depth -= 1;
				if (entry.depth <= 0) {
					optimistic.delete(id);
					if (entry.owned && !entry.keepRunning && sessions) setHostRunning(sessions, id, false);
					if (onOptimisticRegen) {
						try { onOptimisticRegen(id, false, { aborted: entry.aborted, failed: entry.failed, sessionRunning: entry.keepRunning }); } catch (_) {}
					}
				}
			}
			function stop(id) {
				const ticket = pending.get(id);
				if (!ticket) return;
				pending.delete(id);
				if (ticket.timer !== null) cancel(ticket.timer);
			}
			function refresh(id) {
				liveView.invalidate(id);
				try { storyChanged(id); } catch (_) { /* the live view still refreshes without DOM events */ }
			}
			function notifyRegenerating(sessionId, active, meta) {
				const id = String(sessionId || "");
				if (id === "") return;
				stop(id);
				// 一按下重新生成就先把宿主会话标成运行中，发送键在当帧内切为停止键，不必等服务端往返。
				syncOptimisticRunning(id, active, meta);
				refresh(id);
				if (active !== true) return;
				const ticket = { timer: null, tries: 0 };
				pending.set(id, ticket);
				function confirmMarker() {
					if (pending.get(id) !== ticket) return;
					refresh(id);
					if (pending.get(id) !== ticket) return;
					const snapshot = liveView.getSnapshot(id);
					if (snapshot && snapshot.view && snapshot.view.regenInProgress === true) {
						pending.delete(id);
						return;
					}
					// 停止或失败时标记可能永远不出现：确认不到就收手，别把读取一直钉在这里。
					if (++ticket.tries >= 60) {
						pending.delete(id);
						return;
					}
					ticket.timer = schedule(confirmMarker, 500);
				}
				ticket.timer = schedule(confirmMarker, 500);
			}
			notifyRegenerating.clear = function () {
				for (const id of Array.from(pending.keys())) stop(id);
				const sessions = currentSessions();
				for (const [id, entry] of optimistic.entries()) {
					if (entry.owned && !entry.keepRunning && sessions) setHostRunning(sessions, id, false);
					if (onOptimisticRegen) {
						try { onOptimisticRegen(id, false, { aborted: true, failed: false }); } catch (_) {}
					}
				}
				optimistic.clear();
			};
			return notifyRegenerating;
		}

		function createPlayControlsFeatureModule() {
			const historyProjection = createTurnHistoryProjection();
            const { TavernConversationSettingsTab, TavernConversationSettingsAction } = createConversationSettingsModule({
                React, rpc, useLiveTavernView, useTavernSessionMode, isPlayMode,
                invalidateView: sessionId => liveTavernView.invalidate(sessionId),
                notifyTavernDataChanged,
                // the stage row opens 舞台设置, a tab of the same panel.
                openTab: openSidebarTab,
                packUi, backgroundModelLabel
            });
			function TavernConversationExportAction(props) {
                // The header only needs session membership. Building a complete
                // Tavern view here delays the button behind templates and history.
                const owner = props.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
                const mode = useTavernSessionMode(owner);
                const available = Boolean(mode);
                const [busy, setBusy] = React.useState(false);
                const [open, setOpen] = React.useState(false);
                const menuPresence = typeof useLeavingPresence === "function" ? useLeavingPresence(open, 100) : { mounted: open, leaving: false };
                const root = React.useRef(null);
                // 「底部面板」 opens or folds the bottom workbench (collapsed on a phone at load);
                // listed only while it holds tabs, since the host's own toggle is hidden in Tavern.
                const sidebar = props.sidebar;
                const bottom = React.useSyncExternalStore(React.useCallback(listener => sidebar && typeof sidebar.subscribeState === "function" ? sidebar.subscribeState(listener) : () => {}, [sidebar]),
                    () => tavernBottomPanel.tabs(sidebar) ? (tavernBottomPanel.open(sidebar) ? "open" : "closed") : "");
                // on a phone in play the ⋯ also holds the moved top-bar entries (phone-play.js).
                const phone = usePhonePlay(props.sessionId, props.sessions);
                // At phone width outside phone play (card session, debug view) the composer drops its model and
                // context controls too (theme.css 「phone composer row」); ⋯ ends with the same readout row.
                const phoneWidth = usePhoneWidth();
                React.useEffect(function () {
                    setOpen(false);
                }, [props.sessionId]);
                React.useLayoutEffect(function () {
                    if (open && phone && root.current) root.current.querySelectorAll(".dsh-tavern-more-menu button").forEach(function (node) { if (!node.closest(".fork-phone-readout")) node.setAttribute("role", "menuitem"); });
                });
                React.useEffect(function () {
                    if (!open) return;
                    // The readout's model and context popovers are portalled to <body>; using them keeps this menu open.
                    function outside(event) { if (!root.current || !root.current.contains(event.target) && !event.target.closest?.(".fork-model-panel, .fork-metrics-popover, .fork-metrics-tooltip")) setOpen(false); }
                    function escape(event) { if (event.key === "Escape") { setOpen(false); root.current?.querySelector("[aria-haspopup]")?.focus(); } }
                    document.addEventListener("pointerdown", outside, true);
                    document.addEventListener("keydown", escape);
                    return function () { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
                }, [open]);
				if (!available) return null;
				function decodeBase64Bytes(base64) {
					if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(base64);
					const raw = atob(base64);
					const bytes = new Uint8Array(raw.length);
					for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
					return bytes;
				}
				async function exportText() {
					setBusy(true);
					try {
						const snapshot = props.sessions.list.getSnapshot();
						const summary = snapshot.byId && snapshot.byId[props.sessionId];
						const result = await rpc("exportConversation", { title: summary && summary.displayTitle || "" }, props.sessionId);
						// With illustrations the Markdown and its pictures arrive together as a zip.
						const blob = result.base64
							? new Blob([decodeBase64Bytes(result.base64)], { type: "application/zip" })
							: new Blob([result.text], { type: "text/markdown;charset=utf-8" });
						downloadTavernBlob(blob, result.filename || (globalThis.__dshTavernT?.("playControls.febe7256") ?? "对话记录.md"));
					} catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.4ca8d248") ?? "导出故事正文"), err); }
					finally { setBusy(false); }
				}
				async function exportSave() {
					setBusy(true);
					try {
						const result = await rpc("exportGameSave", { images: true, delivery: "url" }, props.sessionId);
						if (result && result.downloadUrl) {
							downloadTavernUrl(result.downloadUrl, result.filename);
						} else {
							const bytes = decodeBase64Bytes(result.base64);
							downloadTavernBlob(new Blob([bytes], { type: "application/zip" }), result.filename);
						}
					} catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.66e46ff1") ?? "导出存档"), err); }
					finally { setBusy(false); }
				}
				async function exportLogs() {
					setBusy(true);
					try {
						const result = await rpc("exportTavernLogs", { delivery: "url" }, props.sessionId);
						if (result && result.downloadUrl) {
							downloadTavernUrl(result.downloadUrl, result.filename);
						} else {
							const bytes = decodeBase64Bytes(result.base64);
							downloadTavernBlob(new Blob([bytes], { type: "application/zip" }), result.filename);
						}
					} catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.252fed94") ?? "导出日志"), err); }
					finally { setBusy(false); }
				}
				const exportItems = [
                        React.createElement("button", { key: "save", type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("playControls.a8e0686b") ?? "导出这一局的存档，可在其他电脑的酒馆里导入继续玩"), onClick: exportSave }, (globalThis.__dshTavernT?.("playControls.40e191bd") ?? "导出存档")),
                        React.createElement("button", { key: "logs", type: "button", role: "menuitem", "data-tavern-log-export": "", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("playControls.252fed94") ?? "导出日志"), title: (globalThis.__dshTavernT?.("playControls.c55b250b") ?? "下载 Session、MVU、生图与更新日志；含私人剧情，分享前请检查隐私"), onClick: exportLogs }, (globalThis.__dshTavernT?.("playControls.318a8833") ?? "导出日志（用于排查错误）")),
                        React.createElement("button", { key: "text", type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("playControls.28ecca37") ?? "导出玩家与角色正文的 Markdown；有配图时连同图片打包为 zip"), onClick: exportText }, (globalThis.__dshTavernT?.("playControls.87f2f841") ?? "导出故事正文"))];
                const bottomItem = bottom ? React.createElement("button", { key: "bottom", type: "button", role: "menuitemcheckbox", "aria-checked": bottom === "open", title: (globalThis.__dshTavernT?.("playControls.605a5ab8") ?? "底部面板"), onClick: function () { tavernBottomPanel.toggle(); } }, bottom === "open" ? (globalThis.__dshTavernT?.("playControls.10db7c31") ?? "收起底部面板") : (globalThis.__dshTavernT?.("playControls.605a5ab8") ?? "底部面板")) : null;
                const isUnifiedMobileMore = Boolean(phone || props.mobileHeader);
                const headerVisible = open ? phoneModInspectHeader(root.current) : null;
                const nonPhoneStatusOnBar = Boolean((headerVisible && headerVisible.status) || (Array.isArray(props.visibleHeaderIds) && props.visibleHeaderIds.includes("dsh-tavern:status")));
                const nonPhoneShortcuts = !phone && open
                    ? phoneModFilterMergedShortcuts(props.mergedShortcuts, { visibleHeaderIds: props.visibleHeaderIds, excludeStatus: nonPhoneStatusOnBar })
                    : [];
                const nonPhoneShortcutItems = nonPhoneShortcuts.length
                    ? React.createElement(React.Fragment, null,
                        React.createElement("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
                        nonPhoneShortcuts.map(function (entry) {
                            return React.createElement("button", {
                                key: "shortcut:" + entry.id,
                                type: "button",
                                role: "menuitem",
                                "data-fork-phone-shortcut": entry.id,
                                onClick: function () { if (typeof props.onActivateShortcut === "function") props.onActivateShortcut(entry.id, root.current); }
                            }, typeof tavernStartIcon === "function" ? tavernStartIcon(entry.id, entry.entry, 15) : null, entry.label);
                        }))
                    : null;
                const nonPhoneSettingsItem = !phone && typeof props.onOpenHeaderSettings === "function"
                    ? React.createElement(React.Fragment, null,
                        React.createElement("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
                        React.createElement("button", {
                            type: "button",
                            role: "menuitem",
                            "data-fork-phone-item": "header-settings",
                            onClick: function () { props.onOpenHeaderSettings(); }
                        }, phoneModIcon("settings", 15), (globalThis.__dshTavernT?.("conversationHeader.8e071bf4") ?? "顶栏设置…")))
                    : null;
				return React.createElement("div", { className: "dsh-tavern-more-actions dsh-tavern-export-menu", ref: root },
                    React.createElement("button", { type: "button", className: "dsh-tavern-export-action", "aria-haspopup": "menu", "aria-expanded": open, "aria-busy": busy, "aria-label": (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多"), title: isUnifiedMobileMore ? (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多") : (globalThis.__dshTavernT?.("playControls.134b8ab0") ?? "更多：导出存档、日志、纯对话 TXT"), "data-fork-more": "", onClick: function () { setOpen(value => !value); } }, busy ? "…" : "⋯"), // low-frequency, folded behind ⋯
                    // Closed menus must not advertise role=menu: the host counts any [role=menu] as an open modal and lets sidebar shortcuts fall through to it.
                    React.createElement("div", { className: "dsh-tavern-more-menu" + (phone ? " fork-phone-more-menu" : ""), role: open ? "menu" : undefined, "data-leaving": menuPresence.leaving ? "true" : undefined, "aria-label": isUnifiedMobileMore ? (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多") : (globalThis.__dshTavernT?.("common.18889679") ?? "导出"), hidden: !menuPresence.mounted, onKeyDown: phone ? phoneModMenuKeys : undefined,
                        onClick: function (event) { if (!menuPresence.leaving && event.target.closest("button:not(:disabled)") && !event.target.closest("[data-keep-open]")) setOpen(false); } },
                        phone ? React.createElement(PhonePlayMoreItems, {
                                open,
                                sessionId: props.sessionId,
                                exportItems,
                                extraItems: bottomItem,
                                renderSlot: open ? props.renderSlot : null,
                                openStatus: function () { props.openStatus(owner); },
                                headerVisible: headerVisible,
                                showBgm: props.showBgm,
                                visibleHeaderIds: props.visibleHeaderIds,
                                mergedShortcuts: props.mergedShortcuts,
                                onActivateShortcut: props.onActivateShortcut ? function (targetId) { props.onActivateShortcut(targetId, root.current); } : null,
                                onOpenHeaderSettings: props.onOpenHeaderSettings
                            })
                            : React.createElement(React.Fragment, null, exportItems, bottomItem, nonPhoneShortcutItems, nonPhoneSettingsItem,
                                phoneWidth ? React.createElement(PhoneReadoutRow, { renderSlot: open ? props.renderSlot : null }) : null)
                    ));
            }
            TavernConversationExportAction.supportsMobileHeaderMerge = true;

			function compactionCompletedLabel(operation) {
				const fg = operation && operation.foreground;
				const bg = operation && operation.background;
				const fgMessage = String(fg && fg.message || "").trim();
				const noHistory = /^(No compactable history yet\.?|没有可压缩的历史)$/.test(fgMessage);
				if ((fg && fg.status === "skipped" || noHistory) && (!operation.backgroundSessionId || !bg || bg.status === "skipped")) {
					return (globalThis.__dshTavernT?.("turnActions.0d7878cd") ?? "暂时没有可以整理的较早剧情");
				}
				return operation && operation.backgroundSessionId
					? (globalThis.__dshTavernT?.("playControls.88d3eed0") ?? "前台和后台已压缩")
					: (globalThis.__dshTavernT?.("playControls.1fec6eab") ?? "前台已压缩");
			}

			function TavernCompactionAction(props) {
				const [busy, setBusy] = React.useState(false);
				const [resultLabel, setResultLabel] = React.useState("");
				const [resultTitle, setResultTitle] = React.useState("");
				const running = props.useSession(function (snapshot) { return snapshot.running; });
				// all button instances share foreground + background progress.
				const compaction = useCompactionState(props.sessionId);
				const compacting = compaction.running || (busy && !compaction.settled);
				React.useEffect(function () {
					if (busy && compaction.settled) setBusy(false);
				}, [busy, compaction.settled]);
				async function compactContext() {
					if (compacting || running) return;
					setBusy(true);
					setResultLabel("");
					setResultTitle("");
					const runToken = compactionRuns.start(props.sessionId, compaction.operation); // joint toolbar progress
					try {
                        const response = await rpc("runCompaction", {}, props.sessionId);
                        const operation = response.result;
                        if (!operation) throw new Error((globalThis.__dshTavernT?.("common.3f64fe84") ?? "当前会话不支持剧情压缩"));
                        const detail = compactionProgressTitle(operation);
                        setResultTitle(detail);
                        if (operation.status !== "completed") {
                            const failureText = operation.status === "deferred" && operation.message
                                ? String(operation.message)
                                : (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.ea586400", { p0: detail }) : ("上下文压缩未全部完成。" + detail));
                            throw new Error(failureText);
                        }
                        const label = compactionCompletedLabel(operation);
                        setResultLabel(label);
						compactionRuns.finish(props.sessionId, runToken, { phase: "completed", message: label, title: detail, operation, completedAt: operation.completedAt || Date.now() });
					} catch (err) { compactionRuns.finish(props.sessionId, runToken, { phase: "failed", message: String(err && err.message || err) }); }
					finally { setBusy(false); liveTavernView.invalidate(props.sessionId); }
				}
				const progress = compactionProgressTitle(compaction.operation);
				const title = compacting ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.7a0d54e9", { p0: progress ? " " + progress : "" }) : ("压缩中…" + (progress ? " " + progress : ""))) : resultTitle || progress || (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文");
				return React.createElement("button", { className: props.inMenu ? "" : "dsh-tavern-choice-trigger", role: props.inMenu ? "menuitem" : undefined, disabled: compacting || running, "aria-busy": compacting, "aria-label": compacting ? (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…") : (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文"), title: title, onClick: compactContext }, compacting ? (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…") : (resultLabel || (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文")));
			}

			// @include modules/mvu-variables.js

			// @include script-navigation.js

        function TavernSaveUpgrade(props) {
            const askConfirm = useTavernConfirm(props.sessionId);
            const [state, setState] = React.useState(null);
            const [error, setError] = React.useState("");
            const [started, setStarted] = React.useState(false);
            const [requestBusy, setRequestBusy] = React.useState(false);
            const [refresh, setRefresh] = React.useState(0);
            React.useEffect(function () {
                const refreshStatus = () => setRefresh(value => value + 1);
                window.addEventListener("dsh-tavern-settings-changed", refreshStatus);
                return () => window.removeEventListener("dsh-tavern-settings-changed", refreshStatus);
            }, []);
            React.useEffect(function () {
                let disposed = false, timer;
                async function read() {
                    try {
                        const next = await rpc("getSaveUpgrade", {}, props.sessionId);
                        if (disposed) return;
                        setState(next); setError("");
                        if (next.phase === "running") timer = setTimeout(read, 1000);
                        else if (next.phase === "completed" && started) liveTavernView.invalidate(props.sessionId);
                    } catch (err) { if (!disposed) setError(String(err.message || err)); }
                }
                read();
                return function () { disposed = true; clearTimeout(timer); };
            }, [props.sessionId, refresh, started]);
            async function migrate() {
                if (requestBusy || state?.phase === "running") return;
                setRequestBusy(true); setError("");
                try {
                    await rpc("upgradeSave", {}, props.sessionId);
                    setStarted(true); setRefresh(value => value + 1);
                } catch (err) { setError(String(err.message || err)); }
                finally { setRequestBusy(false); }
            }
            const h = React.createElement;
            if (!state && !error) return null;
            if (state?.phase === "completed") {
                if (!state.suggestSingleFile) return null;
                async function convert() {
                    if (requestBusy || props.busy) return;
                    const ok = await askConfirm((globalThis.__dshTavernT?.("playControls.a456b14c") ?? "本局升级后，旧版本 DSH Tavern 将无法打开这局。可在「设置 → 高级」用「全部转回」恢复。"), { title: (globalThis.__dshTavernT?.("playControls.de15865e") ?? "升级本局存档格式？"), confirmText: (globalThis.__dshTavernT?.("common.d1d33317") ?? "开始升级") });
                    if (!ok) return;
                    setRequestBusy(true); setError("");
                    try {
                        await rpc("convertSaveToSingleFile", {}, props.sessionId);
                        setState(current => ({ ...current, suggestSingleFile: false }));
                        setRefresh(value => value + 1);
                        liveTavernView.invalidate(props.sessionId);
                    } catch (err) { setError(String(err.message || err)); }
                    finally { setRequestBusy(false); }
                }
                return h("div", { className: "fork-status-alert", "data-kind": error ? "error" : "info" },
                    h("span", null, (globalThis.__dshTavernT?.("common.59b679bf") ?? "升级存档格式（更快更省空间）")),
                    h("button", { type: "button", disabled: requestBusy || props.busy, onClick: convert }, requestBusy ? (globalThis.__dshTavernT?.("common.312f3934") ?? "升级中…") : (globalThis.__dshTavernT?.("playControls.2e8e7095") ?? "升级")),
                    error ? h("div", { className: "fork-status-alert-detail", role: "alert" }, error) : null);
            }
            const busy = requestBusy || state?.phase === "running";
            const stage = {sessions:(globalThis.__dshTavernT?.("playControls.15f077a4") ?? "正在检查会话日志迁移…"),reading:(globalThis.__dshTavernT?.("playControls.bf751ce1") ?? "正在读取剧情与变量…"),converting:(globalThis.__dshTavernT?.("playControls.409b660a") ?? "正在迁移存储并读回存档…"),verifying:(globalThis.__dshTavernT?.("playControls.6e498038") ?? "正在校验剧情、变量和历史版本…")}[state?.stage] || (globalThis.__dshTavernT?.("playControls.e212a3b3") ?? "正在迁移…");
            return h("section", {className:"dsh-tavern-status-section", "aria-label":(globalThis.__dshTavernT?.("playControls.07a12507") ?? "存档迁移")},
                h("div", {className:"dsh-tavern-status-label"}, (globalThis.__dshTavernT?.("playControls.07a12507") ?? "存档迁移")),
                h("div", {className:"dsh-tavern-status-empty"}, (globalThis.__dshTavernT?.("playControls.44012682") ?? "统一迁移本局的会话日志与剧情存储，保留正文、变量、分支和历史版本。旧文件保留原样；迁移后的新进度写入新版存档。")),
                busy ? h("div", {role:"status"}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.7e8d6ed8", { p0: stage }) : (stage + " 大存档可能需要较长时间，暂时不要关闭或重启酒馆。"))) : null,
                error || state?.phase === "failed" ? h("div", {className:"dsh-card-error",role:"alert"}, error || state.error) : null,
                state?.sessions?.warning && state.phase !== "failed" ? h("div", {className:"dsh-tavern-status-empty",role:"note"}, state.sessions.warning) : null,
                state?.phase === "failed" && !state.sessions?.ready ? h("div", {className:"dsh-tavern-status-empty"}, (globalThis.__dshTavernT?.("playControls.e03ab405") ?? "这局的旧会话日志暂时无法升级，原档已保留。请点「导出诊断文件」，把文件发给开发者（不含剧情正文）；修复发布后更新酒馆即可自动升级。想先接着玩，可以在左侧对话菜单「⋯」里用「存档救援」把剧情转到新对话。")) : null,
                state?.phase === "failed" && !state.sessions?.ready ? h("button", {type:"button",className:"dsh-tavern-btn",onClick:() => downloadSessionDiagnostics({}, props.sessionId).catch(err => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.4641fdba", { p0: String(err.message || err) }) : ("导出诊断文件失败：" + String(err.message || err)))))}, (globalThis.__dshTavernT?.("playControls.0c0b3afa") ?? "导出诊断文件")) : null,
                !state ? h("button", {className:"dsh-tavern-btn",onClick:()=>setRefresh(value=>value+1)}, (globalThis.__dshTavernT?.("playControls.5a26bf7a") ?? "重新检查存档迁移")) :
                h("button", {type:"button",className:"dsh-tavern-btn",disabled:busy || props.busy,onClick:migrate}, busy ? (globalThis.__dshTavernT?.("playControls.ce96a0d2") ?? "迁移中…") : state.phase === "failed" ? (globalThis.__dshTavernT?.("playControls.eb94d348") ?? "重试迁移") : (globalThis.__dshTavernT?.("playControls.a4dc7e35") ?? "迁移存档")),
                !busy && props.busy ? h("div", {className:"dsh-tavern-status-empty"}, (globalThis.__dshTavernT?.("playControls.5ac2d8d2") ?? "请等待本轮游玩和后台结算完成后再迁移。")) : null
            );
        }

		function TavernStatusPanel(props) {
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"));
			const guide = useStatusGuideDraft(props.tab, props.sessionId);
			const { text: guideDraft, setText: setGuideDraft, busy: guideBusy, setBusy: setGuideBusy } = guide;
			const guideInputRef = React.useRef(null);
            const [guideNotice, setGuideNotice] = React.useState("");
			const [guideError, setGuideError] = usePersistentError("Guide");
			const [settlementRetryBusy, setSettlementRetryBusy] = React.useState(false);
			const [cardUpdateBusy, setCardUpdateBusy] = React.useState(false);
            const [cardUpdateError, setCardUpdateError] = React.useState("");
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const stateKey = String(running) + ":" + String(latestMessageId || "");
			const liveState = useLiveTavernView(props.sessionId, stateKey);
			const view = liveState.view;
			const loadState = liveState.phase;
			const missingCard = isMissingTavernCardError(liveState.error);
			const emptyView = ["no-session", "no-chat", "empty-view"].includes(liveState.error);
			const readFailed = loadState === "unavailable" && !emptyView;
			const debugTurns = view && Array.isArray(view.debugTurns) ? view.debugTurns : [];
			const latestDebugTurn = Number(debugTurns[0] && debugTurns[0].turn) || 0;
			React.useEffect(function () {
				// no-session / no-chat / empty-view 是「这个对话还没有游戏」，不是读取失败：
				// live view 重试耗尽后把原因留在 error 上，面板应显示空态提示，
				// 不能把「出错了，请稍后再试」推进错误中心。
				setError(missingCard || emptyView ? "" : (liveState.error || ""));
			}, [liveState.error, missingCard, emptyView]);
            const [resourceLinkBusy, setResourceLinkBusy] = React.useState(false);
            const [resourceLinkError, setResourceLinkError] = React.useState("");
            const [resourceBinding, setResourceBinding] = React.useState(null);
            React.useEffect(function () {
                const cardPath = view?.card?.path;
                let active = true, revision = 0;
                setResourceBinding(null); setResourceLinkError("");
                async function refreshBinding() {
                    if (!cardPath) return;
                    const request = ++revision;
                    try {
                        const result = await rpc("getWorldBookBinding", { cardPath }, props.sessionId);
                        if (active && request === revision) setResourceBinding({ cardPath, binding: result.binding });
                    } catch (_) {
                        if (active && request === revision) setResourceBinding({ cardPath, failed: true });
                    }
                }
                function onData(event) { if (tavernDataChangeAffects(event, ["worldbooks", "cards"])) refreshBinding(); }
                refreshBinding();
                window.addEventListener("dsh-tavern-data-changed", onData);
                return () => { active = false; window.removeEventListener("dsh-tavern-data-changed", onData); };
            }, [props.sessionId, view?.card?.path]);
            const currentResourceBinding = resourceBinding?.cardPath === view?.card?.path ? resourceBinding : null;
            const primaryWorldBook = currentResourceBinding?.binding?.books?.[0] || currentResourceBinding?.binding;
            const noWorldBook = currentResourceBinding && !currentResourceBinding.failed && !primaryWorldBook?.source;
            const unavailableWorldBook = primaryWorldBook?.source && !primaryWorldBook.available;
            async function openWorldBookDetail() {
                setResourceLinkBusy(true); setResourceLinkError("");
                try {
                    const result = await rpc("getWorldBookBinding", { cardPath: view.card.path }, props.sessionId);
                    const binding = result.binding?.books?.[0] || result.binding;
                    setResourceBinding({ cardPath: view.card.path, binding: result.binding });
                    if (!binding?.source) { setResourceLinkError((globalThis.__dshTavernT?.("playControls.51c0b7ff") ?? "本局人物卡尚未绑定世界书。")); return; }
                    if (!binding.available) { setResourceLinkError((globalThis.__dshTavernT?.("playControls.39decb48") ?? "绑定的世界书已不可用，请在人物卡详情中检查绑定。")); return; }
                    props.openStyleTab("dsh-tavern:worldbooks", { worldBookSource: binding.source });
                } catch (err) { setResourceLinkError(String(err && err.message || err)); }
                finally { setResourceLinkBusy(false); }
            }
			async function addGuide() {
				const text = guideDraft.trim();
				if (!text || guide.read().busy) return;
				setGuideBusy(true); setGuideError("");
				try {
					await rpc("addGuide", { text: text }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
					if (guide.read().text === guideDraft) setGuideDraft("");
				} catch (err) { setGuideError(String(err && err.message || err)); }
				finally { setGuideBusy(false); }
			}
            async function saveGuideLibrary() {
                if (guideBusy || !(view.guides || []).length) return;
                const name = await askTavernText({ title: (globalThis.__dshTavernT?.("playControls.9350d7a0") ?? "Guide 方案名称"), initialValue: (globalThis.__dshTavernT?.("playControls.f3a934a9") ?? "本局 Guide"), maxLength: 80 });
                if (!name) return;
                setGuideBusy(true); setGuideError(""); setGuideNotice("");
                try {
                    await rpc("saveGuideLibrary", { name }, props.sessionId);
                    notifyTavernDataChanged(["guide-library"], "guide-library");
                    setGuideNotice((globalThis.__dshTavernT?.("playControls.b4a13eae") ?? "已保存到Guide 库，本局 Guide保持不变。"));
                } catch (err) { setGuideError(String(err.message || err)); }
                finally { setGuideBusy(false); }
            }
			async function removeGuide(guide, index) {
				setGuideBusy(true); setGuideError("");
				try {
					await rpc("deleteGuide", guide.id ? { id: guide.id } : { index, expected: guide }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				} catch (err) { setGuideError(String(err && err.message || err)); }
				finally { setGuideBusy(false); }
			}
			// Card and world book edits load by themselves; this is a legacy save's manual sync or a retry.
			async function applyUpdatedCard() {
				if (cardUpdateBusy || !view?.cardUpdate || view.cardUpdate.error) return;
				setCardUpdateBusy(true); setCardUpdateError("");
				try { await rpc("applyUpdatedCard", { digest: view.cardUpdate.digest }, props.sessionId); liveTavernView.invalidate(props.sessionId); }
				catch (error) { setCardUpdateError(String(error.message || error)); }
				finally { setCardUpdateBusy(false); }
			}
			async function retrySettlement() {
				if (!view || settlementRetryBusy) return;
				setSettlementRetryBusy(true);
				try {
					await rpc("retrySettlement", { turn: view.settlementTurn }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				} catch (retryError) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.8afe63b9") ?? "重试后台结算"), retryError); }
				finally { setSettlementRetryBusy(false); }
			}
			const h = React.createElement;
			if (!view) return h("aside", { className: "dsh-tavern-status dsh-tavern-status-dashboard" },
				h(DshPanelHeader, { title: (globalThis.__dshTavernT?.("playControls.f90aa1fc") ?? "状态栏") }),
				h("div", { className: "dsh-tavern-status-body" },
					h("div", { className: "dsh-tavern-status-empty" }, missingCard ? (globalThis.__dshTavernT?.("playControls.53ee2473") ?? "人物卡已删除，酒馆状态不可用；已有对话仍可查看。") : (loadState === "retrying" ? (globalThis.__dshTavernT?.("playControls.999dd6a4") ?? "正在重新连接酒馆状态…") : (readFailed ? playerErrorText(liveState.error, { fallback: (globalThis.__dshTavernT?.("playControls.1390e305") ?? "酒馆状态读取失败，已停止自动重试。") }) : (error || (loadState === "loading" ? (globalThis.__dshTavernT?.("playControls.634abc5f") ?? "正在加载酒馆状态…") : (globalThis.__dshTavernT?.("playControls.80db3141") ?? "选择人物卡后，这里会显示持续状态。")))))),
					readFailed ? h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { liveTavernView.invalidate(props.sessionId); } }, (globalThis.__dshTavernT?.("common.5982c44c") ?? "重新加载")) : null
				)
			);
			if (view.mode === "card") return null;
			// rendering moved to status-panel.js (StatusPanelView).
			return h(StatusPanelView, { view: view, running: running, props: props, guideDraft: guideDraft, setGuideDraft: setGuideDraft, guideBusy: guideBusy, guideError: guideError, guideInputRef: guideInputRef,
				guideNotice, saveGuideLibrary, resourceLinkBusy, currentResourceBinding, noWorldBook, unavailableWorldBook, resourceLinkError, openWorldBookDetail,
                addGuide: addGuide, removeGuide: removeGuide, cardUpdateBusy: cardUpdateBusy, cardUpdateError: cardUpdateError, applyUpdatedCard: applyUpdatedCard,
				settlementRetryBusy: settlementRetryBusy, retrySettlement: retrySettlement, latestDebugTurn: latestDebugTurn });
		}

		// @include status-panel.js
		// @include gal-choices.js

		const TAVERN_CARD_APP_IDLE = Object.freeze({ visible: false, attached: false, recovering: false, expanded: false });

		function TavernCardAppDock(props) {
			const slotRef = React.useRef(null);
			const controllerRef = React.useRef(null);
			const activeRef = React.useRef(props.active !== false);
			activeRef.current = props.active !== false;
			const [presence, setPresence] = React.useState(TAVERN_CARD_APP_IDLE);
			React.useEffect(function () {
				setPresence(TAVERN_CARD_APP_IDLE);
				if (!slotRef.current) return;
				const presenceStore = createTavernCardAppPresence({ onChange: setPresence });
				const controller = createTavernCardAppDock({
					document: document,
					slot: slotRef.current,
					sessionId: props.sessionId,
					active: activeRef.current,
					onChange: presenceStore.change
				});
				controllerRef.current = controller;
				return function () {
					controllerRef.current = null;
					controller.dispose();
					presenceStore.dispose();
				};
			}, [props.sessionId]);
			React.useEffect(function () {
				if (controllerRef.current && typeof controllerRef.current.setActive === "function") {
					controllerRef.current.setActive(props.active !== false);
				}
			}, [props.active]);
			return React.createElement("section", { className: "dsh-tavern-status-section dsh-tavern-card-app-section", hidden: !presence.visible },
				React.createElement("div", { className: "dsh-tavern-card-app-head" },
					React.createElement("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("playControls.91578541") ?? "人物卡应用")),
					React.createElement("div", { className: "dsh-tavern-card-app-actions" },
						presence.attached ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", title: (globalThis.__dshTavernT?.("playControls.d45bb539") ?? "刷新手机界面"), onClick: function () { if (controllerRef.current) controllerRef.current.trigger((globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")); } }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")) : null,
						React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: !presence.attached, onClick: function () { if (controllerRef.current) controllerRef.current.toggle(); } }, presence.attached ? (presence.expanded ? (globalThis.__dshTavernT?.("playControls.5b21c738") ?? "收起手机") : (globalThis.__dshTavernT?.("playControls.7e7ba034") ?? "打开手机")) : (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…"))
					)
				),
				presence.recovering ? React.createElement("div", { className: "dsh-tavern-card-app-recovering", role: "status" }, (globalThis.__dshTavernT?.("playControls.4a778822") ?? "正在恢复人物卡应用…")) : null,
				React.createElement("div", { ref: slotRef, className: "dsh-tavern-card-app-slot", "data-collapsed": presence.attached && !presence.expanded ? "true" : undefined })
			);
		}

		function TavernStatusTab(props) {
			const binding = React.useSyncExternalStore(
				function (listener) { return props.sessions.list.subscribe(listener); },
				function () { return props.sessions.binding(props.sessionId); },
				function () { return props.sessions.binding(props.sessionId); }
			);
			const activeSessionId = React.useSyncExternalStore(
				function (listener) { return props.sessions.list.subscribe(listener); },
				function () { return String(tavernMainSessionId(props.sessions) || ""); },
				function () { return String(tavernMainSessionId(props.sessions) || ""); }
			);
			const active = !activeSessionId || activeSessionId === String(props.sessionId || "");
			const h = React.createElement;
			if (!binding) return h("aside", { className: "dsh-tavern-status" },
				h(DshPanelHeader, { title: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态") }),
				h("div", { className: "dsh-tavern-status-body" }, h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("playControls.4497e52d") ?? "正在连接当前会话…")))
			);
			function useSession(selector) {
				return React.useSyncExternalStore(
					function (listener) { return binding.session.subscribe(listener); },
					function () { return selector(binding.session.getSnapshot()); },
					function () { return selector(binding.session.getSnapshot()); }
				);
			}
			const chat = resolveConversationChatBinding(props.uiConversation, binding);
			function useChat(selector) {
				return React.useSyncExternalStore(
					function (listener) { return chat.subscribe(listener); },
					function () { return selector(chat.getSnapshot()); },
					function () { return selector(chat.getSnapshot()); }
				);
			}
			return h(TavernStatusPanel, { tab: props.tab, sessionId: props.sessionId, active: active, useSession: useSession, useChat: useChat, executeSlash: props.executeSlash, openStyleTab: props.openStyleTab });
		}

        let regenHostSessions = null;
        const regenTransitionTokens = new Map();
        function beginStoryTransition(method, sessionId, payload) {
            if (typeof tavernOptimisticStoryTransitions === "undefined" || !tavernOptimisticStoryTransitions || typeof tavernOptimisticStoryTransitions[method] !== "function") return 0;
            const transcript = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript(sessionId) : null;
            return tavernOptimisticStoryTransitions[method](sessionId, Object.assign({ transcript: transcript }, payload || {}));
        }
        function commitStoryTransition(sessionId, token) {
            if (token && typeof tavernOptimisticStoryTransitions !== "undefined" && tavernOptimisticStoryTransitions) {
                const transcript = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript(sessionId) : null;
                const currentRevision = transcript && Number.isSafeInteger(Number(transcript.revision)) ? Number(transcript.revision) : undefined;
                tavernOptimisticStoryTransitions.commit(sessionId, token, currentRevision !== undefined ? { currentRevision: currentRevision } : undefined);
            }
        }
        function revertStoryTransition(sessionId, token) {
            if (token && typeof tavernOptimisticStoryTransitions !== "undefined" && tavernOptimisticStoryTransitions) {
                tavernOptimisticStoryTransitions.revert(sessionId, token);
            }
        }
        const notifyRegenerating = createTavernRegenerationViewRefresher({
            liveTavernView,
            getSessions: () => regenHostSessions,
            onOptimisticRegen: (id, active, meta) => {
                if (active === true) {
                    const token = beginStoryTransition("startRegenerate", id);
                    if (token) regenTransitionTokens.set(id, token);
                    return;
                }
                const token = regenTransitionTokens.get(id) || 0;
                regenTransitionTokens.delete(id);
                if (!token) return;
                if (meta && (meta.aborted === true || meta.failed === true)) revertStoryTransition(id, token);
                else commitStoryTransition(id, token);
            },
            storyChanged: id => {
                if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: id } }));
            }
        });
        const interactions = createPlayInteractionFlow({ rpc, coordinationView, coordination: tavernCoordination,
            applyBodyResult: (sessionId, view, tail) => applyBodyRegenerationResult({ liveTavernView, historyProjection, sessionId, view, tail }),
            reportError: (source, error) => tavernErrorHub.report(source, error),
            notifyRegenerating,
            candidateErrorDismissed,
            candidateErrorText: error => playerErrorText(error || (globalThis.__dshTavernT?.("playControls.bf80aaff") ?? "候选生成未完成"), { fallback: (globalThis.__dshTavernT?.("playControls.bf80aaff") ?? "候选生成未完成") }),
            bodyErrorText: error => playerErrorText(error, { fallback: (globalThis.__dshTavernT?.("playControls.a4c45e96") ?? "重新生成没有完成") }), timers: window
        });
        const quickActionsHost = typeof window !== "undefined" ? window
            : (typeof globalThis !== "undefined" ? globalThis : null);
        if (quickActionsHost) {
            quickActionsHost.__dshTavernNativeQuickActions = (sessionId) => {
                const requestedSessionId = Array.isArray(sessionId) ? sessionId[0] : sessionId;
                const characters = new Set();
                const addName = value => {
                    const name = typeof value === "string" ? value.trim() : "";
                    if (name) characters.add(name);
                };
                let view = null;
                try { view = liveTavernView.getSnapshot(requestedSessionId)?.view; } catch (_) {}
                addName(view?.card?.name);
                addName(view?.playerName);
                if (Array.isArray(view?.tavernHelper?.characters)) {
                    for (const character of view.tavernHelper.characters) {
                        addName(character?.name);
                        addName(character?.name2);
                    }
                }
                const suggestions = [];
                const panel = interactions.candidates.getSnapshot();
                if (panel?.sessionId === requestedSessionId && panel.phase === "ready" && Array.isArray(panel.choices)) {
                    const seen = new Set();
                    for (const choice of panel.choices) {
                        if (!choice || typeof choice !== "object") continue;
                        if (choice.type !== undefined && choice.type !== null && choice.type !== "action") continue;
                        const text = typeof choice.text === "string" ? choice.text.trim() : "";
                        if (!text || seen.has(text)) continue;
                        seen.add(text);
                        suggestions.push(text);
                        if (suggestions.length >= 12) break;
                    }
                }
                return {
                    characters: [...characters].slice(0, 20),
                    suggestions,
                    phrases: ["（继续剧情）", "（等待对方回应）", "我留意了一下四周。", "（时间跳转到第二天清晨）", "（场外：）"]
                };
            };
        }
        const setCandidatePanel = interactions.candidates.set;
        const setCandidateGuidePanel = interactions.guide.set;
        const setRegenPanel = interactions.regeneration.set;
        const { submitCandidateTask, submitBodyRegeneration } = interactions;
        function useInteractionPanel(store) { return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot); }
        function useCandidatePanel() { return useInteractionPanel(interactions.candidates); }
        function useCandidateGuidePanel() { return useInteractionPanel(interactions.guide); }
        function useRegenPanel() { return useInteractionPanel(interactions.regeneration); }
        function useCandidateRound(sessionId, messageId, running, coordinationView) {
            const task = coordinationView?.task;
            const currentTask = task?.kind === "candidate" && task.input
                && String(task.input.messageId || "") === String(messageId || "") ? task : null;
            // Host message/status events can arrive before Tavern commits the reply and its choices.
            const storageRevision = coordinationView?.storageRevision || 0;
            React.useEffect(function () {
                const controller = new AbortController();
                void interactions.syncCandidateRound({ sessionId, messageId, running, task: currentTask }, controller.signal);
                return () => controller.abort();
            }, [sessionId, messageId, running, currentTask, storageRevision]);
            return currentTask;
        }
		// a dismissed candidate failure stays dismissed
		// across a reload; only the latest dismissed task is kept because only the latest round can show one.
		const CANDIDATE_ERROR_DISMISSED_KEY = "dsh-tavern:candidate-error-dismissed";
		function dismissCandidateError(panel) {
			if (panel && panel.taskKey) { try { window.sessionStorage.setItem(CANDIDATE_ERROR_DISMISSED_KEY, panel.taskKey); } catch (_) {} }
			setCandidatePanel(null);
		}
		function candidateErrorDismissed(taskKey) {
			try { return window.sessionStorage.getItem(CANDIDATE_ERROR_DISMISSED_KEY) === taskKey; } catch (_) { return false; }
		}

        // @include gal-regenerate.js

		// @include features/send-long-press.js

		// Clear the failed or stopped latest round back to before it began (story, variables
		// and progress stay as they were) and hand its input back to the box.
		async function withdrawFailedTavernTurn(sessionId, inputActions, readDraft) {
			const transitions = typeof tavernOptimisticStoryTransitions !== "undefined" ? tavernOptimisticStoryTransitions : null;
			const peek = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript : null;
			const transitionToken = transitions && typeof transitions.startWithdraw === "function"
				? transitions.startWithdraw(sessionId, { transcript: peek ? peek(sessionId) : null }) : 0;
			let result;
			try {
				result = await rpc("rollbackTurn", { expectedTurn: null }, sessionId) || {};
				if (transitionToken && transitions) transitions.commit(sessionId, transitionToken);
			} catch (err) {
				if (transitionToken && transitions) transitions.revert(sessionId, transitionToken);
				throw err;
			}
			historyProjection.rolledBack(sessionId, result.view);
			// The story transcript reads Chat.messages, not the native rows hidden above.
			// Re-read it now so the withdrawn persisted bubble leaves before a page reload.
			window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: sessionId } }));
			setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
			const text = String(result.view && result.view.clearedInput || "");
			if (text.trim() !== "") {
				const current = String(readDraft() || "");
				// Never glue the old input onto a new one: sent together, the reply acts out both.
				if (current.trim() === "" || current === text) inputActions.setDraft(text);
				else if (await askTavernConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.dc6ddbed", { p0: text }) : ("输入框里已有新的内容。要用撤回的原输入替换它吗？\n\n原输入：" + text)), { confirmText: (globalThis.__dshTavernT?.("common.855241c2") ?? "替换"), cancelText: (globalThis.__dshTavernT?.("playControls.5b3aeac6") ?? "保留新内容") })) inputActions.setDraft(text);
			}
			return result;
		}

		// Any problem in a game (a card that will not play, wrong display, slowness, a plain question)
		// goes to the debugging Agent in the card workbench, with this game attached as evidence.
		function TavernDebugButton(props) {
			const [busy, setBusy] = React.useState(false);
			const live = useLiveTavernView(props.sessionId, "debug");
			const turn = Number(props.turn) || Number(live.view && live.view.debugTurns && live.view.debugTurns[0] && live.view.debugTurns[0].turn) || 1;
			async function open() {
				if (busy) return;
				setBusy(true);
				try { await openPlayChatDebugWorkspace(props.sessionId, turn); }
				catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent"), error); }
				finally { setBusy(false); }
			}
			return React.createElement("button", { type: "button", role: props.role, className: props.className, disabled: busy, onClick: open,
				title: (globalThis.__dshTavernT?.("playControls.ddf8799b") ?? "卡不能玩、显示异常、太卡太慢，或有疑问：在卡片工作台打开调试 Agent，并附上这一局的记录") }, busy ? (globalThis.__dshTavernT?.("playControls.a27ca21a") ?? "正在打开调试 Agent…") : (props.label || (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent")));
		}

		function CandidateAction(props) {
			const [busy, setBusy] = React.useState(false);
			const candidatePanelState = useCandidatePanel();
			const regenPanelState = useRegenPanel();
			const sessionMode = useTavernSessionMode(props.sessionId);
			const frontRunning = props.useSession(function (snapshot) { return snapshot.running === true; });
			const submittingInput = useTavernPlayerInputSubmitting(props);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const rollbackViewState = useLiveTavernView(props.sessionId, String(frontRunning) + ":" + String(latestMessageId || ""));
			const activityState = useTavernCoordination(props.sessionId, String(frontRunning) + ":" + String(latestMessageId || ""));
			const activity = describeTavernActivity(activityState.view && activityState.view.activity);
			// 只有真正在跑的结算才挡住生成：pending 只是排队信号，结算被关掉或永远等不到
			// 下一次时，它会把按钮永久写成「后台结算中…」（玩家明明没开后台结算）。
			const settlementActive = activity.role === "settlement" && activity.busy === true;
			// 这一局的视图没读到时，按钮只能灰着：它既不知道该重生成哪一段，也拿不到
			// canRegenerate。分开记下来，别让「还没读到」被说成「还没有正文」。
			const viewReady = Boolean(rollbackViewState.view);
			// 这一局在 DSH 那边还没有存档（页面落在新建的空会话上）时，只有它自己的
			// 原因能说明白：读不到视图 ≠ 这一局没有正文。
			const emptyReason = viewReady ? "" : String(rollbackViewState.error || "");
			// 视图在、却没带上「能不能重生成」这一栏时(投影视图、正文落盘前的那一秒、
			// 从别处塞进来的窗口),不能直接读成「没有正文」:服务端早把 canRegenerate
			// 恒定成 true 了(能不能重生成只看这一轮有没有正文),缺字段只说明这份视图
			// 不完整。正文就摆在玩家面前,按钮却说自己没东西可写——那是骗人的。
			const scrollbackView = rollbackViewState.view;
			const regenerable = viewReady ? (scrollbackView.canRegenerate ?? scrollbackView.canRollback) : undefined;
			// 只认「非开场白」的正文。latestAssistantTurn 会把开场白算成第 1 轮，
			// 拿它有无来判会把只有开场白的新局点亮，点下去服务端只回
			// 「没有可重新生成的正文」（round-history 的 no-non-greeting-assistant）。
			// 正文的 native 消息 id 只在真有那一轮时才有；轮次大于 1 的自然不是开场白。
			const viewHasBody = viewReady && (Boolean(scrollbackView.latestAssistantMessageId) || Number(scrollbackView.latestAssistantTurn) > 1);
			const canRollback = viewReady && (regenerable === true || (regenerable === undefined && viewHasBody));
			// A failure still owning the tail can be withdrawn or handed to the debugger.
			const canRecoverFailedInput = !frontRunning && !submittingInput && scrollbackView?.failedTailTurn != null;
			// foreground and background compaction run in sequence; block generation until both finish.
			const compacting = Boolean(rollbackViewState.view && rollbackViewState.view.contextCompaction && rollbackViewState.view.contextCompaction.operation && rollbackViewState.view.contextCompaction.operation.status === "running");
			React.useEffect(function () {
				if (!compacting) return;
				const refresh = function () { liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); };
				const stopWatch = watchTavernState(props.sessionId, refresh);
				const stopPoll = pollTaskWhile(refresh);
				return function () {
					stopWatch(); stopPoll();
					const panel = interactions.candidates.getSnapshot();
					if (panel && panel.sessionId === props.sessionId && panel.phase === "error" && /压缩/.test(String(panel.error || ""))) setCandidatePanel(null);
				};
			}, [compacting, props.sessionId]);
			const taskForMessage = useCandidateRound(props.sessionId, props.messageId, frontRunning, activityState.view);
			const taskBusy = !!(taskForMessage && taskForMessage.busy);
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			// 视图会整块丢掉：读取被替换、几轮中止之后记录被清空、错误里带着空视图回来。
			// 丢掉之后没人再读一次，按钮就一直灰着，直到玩家顺手点开「更多」（那里的菜单项
			// 一挂载就会补读）。别的都在闲着时自己补读，最多三次，别把恢复寄托在下一次点击上。
			const healTries = React.useRef({ key: "", count: 0 });
			React.useEffect(function () {
				// 补读的判据是「按钮现在不能用」,不是「视图是空的」:视图在、却拿不到正文
				// 状态时同样要重读一次,否则一句「还没有可重新生成的正文」会一直挂在那里。
				if (canRollback || frontRunning || compacting || regenBusy || activity.busy || !latestMessageId) {
					healTries.current = { key: "", count: 0 };
					return;
				}
				const key = String(props.sessionId) + ":" + String(latestMessageId);
				if (healTries.current.key !== key) healTries.current = { key: key, count: 0 };
				if (healTries.current.count >= 3) return;
				const timer = window.setTimeout(function () {
					healTries.current.count += 1;
					liveTavernView.invalidate(props.sessionId);
					tavernCoordination.invalidate(props.sessionId);
				}, 700 + healTries.current.count * 900);
				return function () { window.clearTimeout(timer); };
			}, [canRollback, frontRunning, compacting, regenBusy, activity.busy, props.sessionId, latestMessageId]);
			const [withdrawBusy, setWithdrawBusy] = React.useState(false);
			const draftRef = React.useRef("");
			const reconciledActivityRef = React.useRef("");
			React.useEffect(function () {
				if (!activityState.view || activity.busy) return;
				const revision = activity.phase + ":" + String(activityState.view.updatedAt || 0);
				if (reconciledActivityRef.current === revision) return;
				reconciledActivityRef.current = revision;
				// The host list stream already carries running/activity/blank changes; a full
				// session.list rescans every stored Session and cost seconds per turn.
				liveTavernView.invalidate(props.sessionId);
			}, [props.sessionId, activity.phase, activity.busy, activityState.view && activityState.view.updatedAt]);
			const generateLockRef = React.useRef(false);
			const currentPanel = candidatePanelForRound(candidatePanelState, props.sessionId, props.messageId, frontRunning);
			const candidateLoading = currentPanel?.phase === "loading";
			const choiceBusy = busy || taskBusy || candidateLoading;
			const hasReadyPanel = currentPanel?.phase === "ready";
			const candidateHealTries = React.useRef(null);
			const candidateTaskTerminal = taskForMessage?.terminal === true;
			// Fallback polling while a candidate or background settlement task is active,
			// in case the tavern-state SSE signal is missed or delayed.
			React.useEffect(function () {
				if (props.only === "regen" || compacting || !(choiceBusy || activity.busy || settlementActive) || !props.sessionId) return;
				return pollTaskWhile(function () {
					tavernCoordination.invalidate(props.sessionId);
				}, { visibleMs: 3000 });
			}, [props.only, compacting, choiceBusy, activity.busy, settlementActive, props.sessionId]);
			// Bounded post-turn reconcile for auto-generated choices and tab-return wakeups.
			React.useEffect(function () {
				const sessionId = props.sessionId;
				if (props.only === "regen" || frontRunning || hasReadyPanel || choiceBusy || activity.busy || settlementActive || compacting || candidateTaskTerminal || !sessionId || !latestMessageId) return;
				let round = candidateHealTries.current;
				if (round?.sessionId !== sessionId || round.messageId !== latestMessageId) {
					round = { sessionId, messageId: latestMessageId, count: 0 };
					candidateHealTries.current = round;
				}
				let timer = 0, disposed = false;
				function schedule() {
					if (disposed || round.count >= 3) return;
					// Refresh may leave every effect dependency unchanged.
					timer = window.setTimeout(function () {
						timer = 0;
						round.count += 1;
						tavernCoordination.invalidate(sessionId);
						schedule();
					}, round.count === 0 ? 3500 : 4000);
				}
				schedule();
				const onVisible = function () {
					if (document.visibilityState === "hidden") return;
					tavernCoordination.invalidate(sessionId);
				};
				document.addEventListener("visibilitychange", onVisible);
				window.addEventListener("focus", onVisible);
				return function () {
					disposed = true;
					if (timer) window.clearTimeout(timer);
					document.removeEventListener("visibilitychange", onVisible);
					window.removeEventListener("focus", onVisible);
				};
			}, [props.only, frontRunning, hasReadyPanel, choiceBusy, activity.busy, settlementActive, compacting, props.sessionId, latestMessageId, candidateTaskTerminal]);
			async function generate() {
				if (generateLockRef.current || choiceBusy || activity.busy || settlementActive || regenBusy || compacting) return;
				generateLockRef.current = true;
				setBusy(true);
				try {
					await interactions.generateCandidates(props.sessionId, props.messageId, { expandOnReady: true });
				} finally { generateLockRef.current = false; setBusy(false); liveTavernView.invalidate(props.sessionId); }
			}
			function regenerationPanelFor(event, phase) {
				const tail = event && event.currentTarget ? event.currentTarget.closest('[data-chat-flow-kind="turn-tail"]') : null;
				return { sessionId: props.sessionId, messageId: props.messageId, phase: phase, guidance: "", text: "", error: "", tail: tail };
			}
			function openRegeneration(event) {
				if (!canRollback || frontRunning || (activity.busy && !settlementActive) || regenBusy) return;
				setCandidatePanel(null);
				setRegenPanel(regenerationPanelFor(event, "input"));
			}
			// Learned from huajiao1998/dsh-tavern-sqlite-v2: a failed or stopped round can also be
			// dropped entirely, not only replayed.
			async function withdrawFailed() {
				if (!canRecoverFailedInput || withdrawBusy) return;
				setWithdrawBusy(true);
				try { await withdrawFailedTavernTurn(props.sessionId, props.inputActions, () => draftRef.current); }
				catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入"), err); }
				finally {
					setWithdrawBusy(false);
					notifyTavernDataChanged(["sessions"], "play-controls");
					liveTavernView.invalidate(props.sessionId);
					tavernCoordination.invalidate(props.sessionId);
				}
			}
			const h = React.createElement;
			const isScript = sessionMode === "script";
			if (!isPlayMode(sessionMode)) return null;
			// 收起的「接下来的行动」在手机上不再单占一行：它的入口并进这一行操作，
			// 点开还是同一个候选抽屉（候选卡自己在手机上隐藏收起态，见 tavern.css）。
			const openablePanel = !props.only && hasReadyPanel && currentPanel.expanded !== true && Array.isArray(currentPanel.choices) && currentPanel.choices.length > 0
				? currentPanel : null;
			const dockIcon = !props.only;
			const choicesIcon = dockIcon ? h("svg", { className: "dsh-tavern-choice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
				h("circle", { cx: 3.25, cy: 4.25, r: 1 }),
				h("circle", { cx: 3.25, cy: 8, r: 1 }),
				h("circle", { cx: 3.25, cy: 11.75, r: 1 }),
				h("path", { d: "M6.5 4.25h6.75M6.5 8h6.75M6.5 11.75h4.5" })) : null;
			const regenIcon = dockIcon ? h("svg", { className: "dsh-tavern-choice-icon", width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
				h("path", { d: "M13.25 8a5.25 5.25 0 1 1-1.42-3.6L13.5 6" }),
				h("path", { d: "M13.5 2.75V6h-3.25" })) : null;
			// only="choices" in the composer, only="regen" under the latest reply.
			return h(React.Fragment, null,
				!props.only && canRecoverFailedInput ? h(TavernDraftRefSync, { useInput: props.useInput, draftRef: draftRef }) : null,
				openablePanel ? h("button", { className: "dsh-tavern-choice-trigger dsh-tavern-candidate-entry", "data-fork-action": "open-choices", title: (globalThis.__dshTavernT?.("playControls.ffe799c2") ?? "展开接下来的行动"), "aria-label": (globalThis.__dshTavernT?.("playControls.ffe799c2") ?? "展开接下来的行动"), onClick: function () { setCandidatePanel(Object.assign({}, openablePanel, { expanded: true })); } }, (globalThis.__dshTavernT?.("playControls.01979cf3") ?? "行动 ⌃")) : null,
				props.only === "regen" ? null : h("button", { className: "dsh-tavern-choice-trigger", "data-fork-action": hasReadyPanel ? "choices-again" : "choices", "data-busy": (choiceBusy || activity.busy || settlementActive) || undefined, "aria-busy": (choiceBusy || activity.busy || settlementActive) || undefined, disabled: choiceBusy || activity.busy || settlementActive || regenBusy || compacting, title: compacting ? (globalThis.__dshTavernT?.("playControls.6c486952") ?? "正在压缩上下文，完成后可生成候选项") : choiceBusy ? (globalThis.__dshTavernT?.("common.9fea7c2d") ?? "正在生成候选项…") : settlementActive ? (globalThis.__dshTavernT?.("playControls.4d39af15") ?? "当前正文正在后台结算，请等待完成") : (activity.busy ? activity.blockReason : (hasReadyPanel ? (globalThis.__dshTavernT?.("playControls.63329147") ?? "重新生成候选项（可先填写意见）") : (isScript ? (globalThis.__dshTavernT?.("playControls.770f0e31") ?? "手动生成候选项；由于跟随剧本，只有一个推荐候选项") : (globalThis.__dshTavernT?.("playControls.248b5f08") ?? "手动生成候选项")))), onClick: function () {
					setRegenPanel(null);
					if (hasReadyPanel) {
						const previous = candidatePanelState;
						setCandidatePanel(null);
						setCandidateGuidePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "input", error: "", previous: previous });
					} else {
						generate();
					}
				} }, choicesIcon, settlementActive ? (globalThis.__dshTavernT?.("common.a9df036b") ?? "后台结算中…") : (activity.busy ? activity.label : (choiceBusy ? (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…") : (hasReadyPanel ? (globalThis.__dshTavernT?.("common.8e585d5d") ?? "重新生成候选项") : (globalThis.__dshTavernT?.("common.255b4811") ?? "生成候选项"))))),
				props.only !== "choices" ? h("button", { className: "dsh-tavern-choice-trigger", "data-fork-action": "regen", "aria-label": props.only === "regen" ? (globalThis.__dshTavernT?.("playControls.1a9a8448") ?? "重新生成这一轮正文") : undefined, "data-busy": regenBusy || undefined, "aria-busy": regenBusy || undefined, disabled: !canRollback || frontRunning || compacting || (activity.busy && !settlementActive) || regenBusy, title: regenBusy ? (globalThis.__dshTavernT?.("playControls.ce456c34") ?? "正在重新生成正文…") : compacting ? (globalThis.__dshTavernT?.("playControls.7a571c5c") ?? "正在压缩上下文，请稍候") : frontRunning ? (globalThis.__dshTavernT?.("playControls.b48c811e") ?? "这一轮还在收尾，结束后才能重新生成") : !viewReady && (emptyReason === "no-session" || emptyReason === "no-chat") ? (emptyReason === "no-chat" ? (globalThis.__dshTavernT?.("playControls.f3962c16") ?? "这一局的存档正在建立，稍候…") : (globalThis.__dshTavernT?.("playControls.27db8a29") ?? "这一局还没有开始：先选一张人物卡，或从游玩历史打开一局")) : !viewReady ? (globalThis.__dshTavernT?.("playControls.644e3568") ?? "正在读取这一局，稍候…") : !canRollback ? (globalThis.__dshTavernT?.("playControls.7e20e008") ?? "还没有可重新生成的正文：先发送一条消息，或等这一轮写完") : (settlementActive ? (globalThis.__dshTavernT?.("playControls.e0f0ceab") ?? "重新生成将取消当前正文的后台结算") : (activity.busy ? activity.blockReason : (globalThis.__dshTavernT?.("playControls.145cf6ac") ?? "可选择填写意见，再重新生成并替换当前正文"))), onClick: openRegeneration }, regenIcon, regenBusy ? (globalThis.__dshTavernT?.("playControls.067a6fe6") ?? "重生成中…") : (globalThis.__dshTavernT?.("common.b189b30d") ?? "重新生成正文")) : null,
				!props.only && canRecoverFailedInput ? h("button", { className: "dsh-tavern-choice-trigger dsh-tavern-withdraw-failed", disabled: withdrawBusy, title: (globalThis.__dshTavernT?.("playControls.841ffcab") ?? "清除这一轮：恢复到这一轮开始前，此前的剧情和变量不变，原输入放回输入框"), onClick: withdrawFailed }, withdrawBusy ? (globalThis.__dshTavernT?.("playControls.2bd35a55") ?? "撤回中…") : (globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入")) : null,
				!props.only && canRecoverFailedInput ? h(TavernDebugButton, { sessionId: props.sessionId, className: "dsh-tavern-choice-trigger", label: (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent") }) : null
			);
		}

		function TavernRollbackAction(props) {
			const [rolling, setRolling] = React.useState(false);
			const regenPanelState = useRegenPanel();
			const frontRunning = props.useSession(function (snapshot) { return snapshot.running === true; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const rollbackViewState = useLiveTavernView(props.sessionId, "rollback:" + String(frontRunning) + ":" + String(latestMessageId || ""), TAVERN_ROLLBACK_VIEW_PATHS);
			const activityState = useTavernCoordination(props.sessionId, "rollback:" + String(frontRunning) + ":" + String(latestMessageId || ""));
			const activity = describeTavernActivity(activityState.view && activityState.view.activity);
			// 只有真正在跑的结算才挡住生成：pending 只是排队信号，结算被关掉或永远等不到
			// 下一次时，它会把按钮永久写成「后台结算中…」（玩家明明没开后台结算）。
			const settlementActive = activity.role === "settlement" && activity.busy === true;
			const canRollback = rollbackViewState.view && rollbackViewState.view.canRollback === true;
            const clearIncomplete = rollbackViewState.view && rollbackViewState.view.canClearIncompleteReply === true;
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			const targetTurn = Number(rollbackViewState.view && rollbackViewState.view.rollbackTargetTurn) || 0;
			const targetRound = tavernRoundOrdinal(rollbackViewState.view, targetTurn);
            const targetLabel = targetRound > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.c1837186", { p0: targetRound }) : ("回退第 " + targetRound + " 轮")) : (globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮");
			const blocked = rolling || frontRunning || regenBusy || activity.busy || settlementActive;
			async function rollback() {
				if (!canRollback || blocked) return;
				setRolling(true);
				const transitions = typeof tavernOptimisticStoryTransitions !== "undefined" ? tavernOptimisticStoryTransitions : null;
				const peek = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript : null;
				const transitionToken = transitions && typeof transitions.startRollback === "function"
					? transitions.startRollback(props.sessionId, { transcript: peek ? peek(props.sessionId) : null, clearIncomplete: clearIncomplete, targetTurn: targetTurn }) : 0;
				try {
					const result = clearIncomplete
						? await rpc("clearLatestReply", {
							chatId: rollbackViewState.view.chatId,
							expectedTarget: rollbackViewState.view.clearIncompleteReplyTarget ?? undefined
						}, props.sessionId)
						: await rpc("rollbackTurn", { expectedTurn: targetTurn }, props.sessionId);
					if (transitionToken && transitions) {
						if (clearIncomplete && !result?.cleared) transitions.revert(props.sessionId, transitionToken);
						else transitions.commit(props.sessionId, transitionToken);
					}
					liveTavernView.setView(props.sessionId, result?.view);
					if (!clearIncomplete || result?.cleared) historyProjection.rolledBack(props.sessionId, result && result.view);
					setCandidatePanel(null);
					setRegenPanel(null);
					setCandidateGuidePanel(null);
					notifyTavernDataChanged(["sessions"], "play-controls");
					if (result && result.view && result.view.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
				} catch (err) {
					if (transitionToken && transitions) transitions.revert(props.sessionId, transitionToken);
					tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮"), err);
				} finally { setRolling(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			if (!canRollback) {
                // While a reply is streaming, the surface has no settled target yet; the
                // server's "not in the message stream" reason would wrongly read as permanent.
                const reason = blocked && !rolling ? (globalThis.__dshTavernT?.("playControls.e4a025ae") ?? "正在生成或后台处理中，完成或停止后才能回退") : rollbackViewState.view && rollbackViewState.view.rollbackUnavailableReason;
                return reason ? React.createElement("button", { type: "button", role: "menuitem", disabled: true, className: "dsh-tavern-menu-unavailable", title: reason },
                    React.createElement("span", null, (globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮")),
                    React.createElement("small", null, reason.includes("没有可回退") ? (globalThis.__dshTavernT?.("playControls.beb0487e") ?? "暂无可回退轮次") : reason)) : null;
            }
			return React.createElement("button", { className: "danger", role: "menuitem", disabled: blocked, title: blocked ? (globalThis.__dshTavernT?.("playControls.168196b4") ?? "请等待当前生成或后台处理完成后再回退") : clearIncomplete ? (globalThis.__dshTavernT?.("playControls.4d11ffcb") ?? "清除未完成回复，保留已完成剧情") : (globalThis.__dshTavernT?.("playControls.492a9fb4") ?? "删除最近一次用户输入和这段 LLM 输出"), onClick: rollback }, rolling ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : clearIncomplete ? (globalThis.__dshTavernT?.("playControls.fff156a3") ?? "清除未完成回复") : targetLabel);
		}

        function TavernUndoRollbackAction(props) {
            const [busy, setBusy] = React.useState(false);
            const running = props.useSession(function (state) { return state.running === true; });
            const live = useLiveTavernView(props.sessionId, "undo:" + String(running), TAVERN_UNDO_VIEW_PATHS);
            const turn = Number(live.view && live.view.undoRollbackTurn) || 0;
			const order = live.view && live.view.displayRoundOrder;
			// The rollback removed the target floor. Its restored ordinal is immediately
			// after the floors that remain, not the sparse native turn saved on the undo point.
			const round = tavernRoundOrdinal(live.view, turn, Array.isArray(order) ? order.length + 1 : turn);
            if (!turn) return null;
            async function undo() {
                if (busy || running) return;
                setBusy(true);
                const transitions = typeof tavernOptimisticStoryTransitions !== "undefined" ? tavernOptimisticStoryTransitions : null;
                const peek = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript : null;
                const undoToken = transitions && typeof transitions.startUndoRollback === "function"
                    ? transitions.startUndoRollback(props.sessionId, { transcript: peek ? peek(props.sessionId) : null }) : 0;
                try {
                    const result = await rpc("undoRollbackTurn", {}, props.sessionId);
                    if (undoToken && transitions && typeof transitions.commitUndoRollback === "function") transitions.commitUndoRollback(props.sessionId, undoToken);
                    liveTavernView.setView(props.sessionId, result?.view);
                    historyProjection.restored(props.sessionId, result && result.view);
                    setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
                    notifyTavernDataChanged(["sessions"], "play-controls");
                } catch (error) {
                    if (undoToken && transitions && typeof transitions.revertUndoRollback === "function") transitions.revertUndoRollback(props.sessionId, undoToken);
                    tavernErrorHub.report((globalThis.__dshTavernT?.("common.08fd7662") ?? "撤销回退"), error);
                }
                finally { setBusy(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
            }
            return React.createElement("button", { role: "menuitem", disabled: busy || running, onClick: undo,
                title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.d9aeca14", { p0: round }) : ("恢复第 " + round + " 轮正文和状态；新的操作会使此恢复点失效")) }, busy ? (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.4ced201e", { p0: round }) : ("撤销回退（恢复第 " + round + " 轮）")));
        }

        // 每轮消息上的「回退到这一轮」：一次删掉它之后的所有轮次，一次撤销即可全部恢复。
        function TavernRollbackToAction(props) {
            const messageId = String(props.messageId || "");
            const liveState = useScopedLiveTavernView(props.sessionId, "rollback-to:" + messageId, [["mode"], ["canRollback"], ["rollbackTargetTurn"], ["displayRoundOrder"], ["forkTurnsByMessageId", messageId]]);
            const view = liveState.view;
            const turn = Number(view && view.forkTurnsByMessageId && view.forkTurnsByMessageId[messageId]) || 0;
            if (!view || !isPlayMode(view.mode) || view.canRollback !== true || !(turn > 0) || !(view.rollbackTargetTurn > turn)) return null;
            return React.createElement(TavernRollbackToTurnButton, { sessionId: props.sessionId, turn, round: tavernRoundOrdinal(view, turn) });
        }
        function TavernRollbackToTurnButton({ sessionId, turn, round, floorNo, messageUid, running }) {
            const [busy, setBusy] = React.useState(false);
            const confirmRollback = useTavernConfirm(JSON.stringify([sessionId, turn, messageUid, running]));
            const target = floorNo ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.ebe98e33", { p0: floorNo }) : ("第 " + floorNo + " 楼")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: round }) : ("第 " + round + " 轮"));
            async function rollbackTo() {
                if (busy || running) return;
                if (!await confirmRollback((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.6b8c2904", { p0: target, p1: target }) : ("回退到" + target + "？\n\n" + target + "之后的所有输入和正文都会删除，剧情状态回到这轮结束时。之后可在菜单里「撤销回退」一次全部恢复。")), { confirmText: (globalThis.__dshTavernT?.("common.dedece75") ?? "回退"), cancelText: (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消") })) return;
                setBusy(true);
                const transitions = typeof tavernOptimisticStoryTransitions !== "undefined" ? tavernOptimisticStoryTransitions : null;
                const peek = typeof peekTavernStoryTranscript === "function" ? peekTavernStoryTranscript : null;
                const transitionToken = transitions && typeof transitions.startRollbackTo === "function"
                    ? transitions.startRollbackTo(sessionId, { transcript: peek ? peek(sessionId) : null, turn: turn, messageUid: messageUid }) : 0;
                try {
                    const result = await rpc("rollbackToTurn", messageUid ? { turn, messageUid } : { turn }, sessionId);
                    if (transitionToken && transitions) {
                        if (result?.view?.rolledBackTo && Number(result.view.rolledBackTo.removed) === 0) transitions.revert(sessionId, transitionToken);
                        else transitions.commit(sessionId, transitionToken);
                    }
                    liveTavernView.setView(sessionId, result?.view);
                    historyProjection.rolledBack(sessionId, result && result.view);
                    setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
                    notifyTavernDataChanged(["sessions"], "play-controls");
                    if (result && result.view && result.view.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
                } catch (error) { if (transitionToken && transitions) transitions.revert(sessionId, transitionToken); tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.d1b8a450") ?? "回退到这一轮"), error); }
                finally { setBusy(false); liveTavernView.invalidate(sessionId); tavernCoordination.invalidate(sessionId); }
            }
            const label = busy ? (globalThis.__dshTavernT?.("playControls.fc006e6f") ?? "正在回退…") : (globalThis.__dshTavernT?.("playControls.d1b8a450") ?? "回退到这一轮");
            return React.createElement(DshUi.Tooltip, { label: label, side: "bottom" },
                React.createElement("button", { type: "button", className: "dsh-tavern-message-fork dsh-tavern-message-rollback", "aria-label": label, disabled: busy || running, onClick: rollbackTo },
                    React.createElement("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
                        React.createElement("path", { d: "M5 5v14" }), React.createElement("path", { d: "M19 12H9m4-5-5 5 5 5" }))));
        }

		const bodyEditPanel = { value: null, listeners: new Set(), openSerial: 0 };
		function setBodyEditPanel(value) {
			bodyEditPanel.value = value;
			bodyEditPanel.listeners.forEach(function (listener) { listener(value); });
		}
		function nextBodyEditOpenId() {
			bodyEditPanel.openSerial += 1;
			return bodyEditPanel.openSerial;
		}
		function useBodyEditPanel() {
			const [value, setValue] = React.useState(bodyEditPanel.value);
			React.useEffect(function () { bodyEditPanel.listeners.add(setValue); return function () { bodyEditPanel.listeners.delete(setValue); }; }, []);
			return value;
		}
		function isMobileBodyEditViewport() {
			if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
			const mobileQuery = typeof DSH_TABLET_MEDIA_QUERY === "string" ? DSH_TABLET_MEDIA_QUERY : "(max-width: 1023px)";
			return window.matchMedia(mobileQuery).matches || window.matchMedia("(pointer: coarse)").matches;
		}
		function useMobileBodyEditSheet() {
			const [mobile, setMobile] = React.useState(isMobileBodyEditViewport);
			React.useEffect(function () {
				if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
				const mobileQuery = typeof DSH_TABLET_MEDIA_QUERY === "string" ? DSH_TABLET_MEDIA_QUERY : "(max-width: 1023px)";
				const narrowMq = window.matchMedia(mobileQuery);
				const coarseMq = window.matchMedia("(pointer: coarse)");
				function sync() { setMobile(narrowMq.matches || coarseMq.matches); }
				sync();
				narrowMq.addEventListener("change", sync);
				coarseMq.addEventListener("change", sync);
				return function () {
					narrowMq.removeEventListener("change", sync);
					coarseMq.removeEventListener("change", sync);
				};
			}, []);
			return mobile;
		}
		function bodyEditSubtitleOf(edit, failed, running) {
			if (!edit || edit.role !== "user") return "";
			if (failed) return (globalThis.__dshTavernT?.("playControls.e19a573b") ?? "这是失败轮的输入。保存只改文字，不会自动重试；要按新文字重发，先点「撤回这条输入」把它放回输入框，再发送。");
			if (running) return (globalThis.__dshTavernT?.("playControls.7ff5da69") ?? "正在生成：保存会立刻改到这条输入，这一轮已经开始的生成不会改用新文字；需要新回复时保存后再点「重新生成正文」。");
			return (globalThis.__dshTavernT?.("playControls.9417f1e4") ?? "只改这一条输入，不会自动重写已生成的回复；需要新回复时保存后再点「重新生成正文」。");
		}
		function TavernEditBodyAction(props) {
			const [busy, setBusy] = React.useState(false);
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const live = useLiveTavernView(props.sessionId, "edit:" + String(running) + ":" + String(latestMessageId));
			async function openEditor(event) {
				const opener = props.editTrigger?.current || event.currentTarget;
				setBusy(true);
				try {
					const result = await rpc("getBodyEdit", props.messageId ? { replyMessageId: props.messageId } : {}, props.sessionId);
					window.dispatchEvent(new CustomEvent("dsh-tavern-open-body-edit", { detail: {
						sessionId: props.sessionId, opener, edit: result.edit, fromControls: true,
						texts: result.edit.parts.filter(part => part.kind === "text").map(part => part.text)
					} }));
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"), error); }
				finally { setBusy(false); }
			}
			if (!props.messageId && (!live.view || !(live.view.canEditBody ?? live.view.canRollback))) return null;
			// Reading the reply is side-effect free, so a running turn does not close the
			// editor: a story row is Chat-only and its save lands immediately.
			return React.createElement("button", { role: "menuitem", disabled: busy, onClick: openEditor }, busy ? (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"));
		}
		// Compare only on dismissal. Long replies used to be serialized twice on every keystroke.
		function bodyEditChanged(panel) {
			let index = 0;
			for (const part of panel.edit.parts) {
				if (part.kind === "text" && part.text !== panel.texts[index++]) return true;
			}
			return index !== panel.texts.length;
		}
		function BodyEditPanel(props) {
			const panel = useBodyEditPanel();
			const mobileSheet = useMobileBodyEditSheet();
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const h = React.createElement;
			const askConfirm = useTavernConfirm(props.sessionId);
			const editor = React.useRef(null);
			const origin = React.useRef(null);
			function finish(openId) {
				if (bodyEditPanel.value?.openId !== openId) return;
				setBodyEditPanel(null);
				if (!mobileSheet && origin.current?.isConnected) origin.current.focus({ preventScroll: true });
				origin.current = null;
			}
			// Direct editing, the two menus and a second row all go through this
			// guard. A late confirmation cannot replace a newer draft.
			async function changeEditor(next) {
				const current = bodyEditPanel.value;
				if (current?.busy || (!next && current?.sessionId !== props.sessionId)) return;
				if (current && bodyEditChanged(current)) {
					const discard = await askConfirm(globalThis.__dshTavernT?.("common.a858e8aa") ?? "放弃未保存的修改？", {
						cancelText: globalThis.__dshTavernT?.("skills.3a481bc7") ?? "继续编辑",
						confirmText: globalThis.__dshTavernT?.("common.1cead06d") ?? "放弃修改", danger: true
					});
					if (!discard || bodyEditPanel.value !== current) return;
				}
				if (!next) { finish(current.openId); return; }
				if (next.fromControls) {
					setRegenPanel(null); setCandidatePanel(null); setCandidateGuidePanel(null);
				}
				// The menu item is transient. Its trigger stays mounted while the editor is open.
				origin.current = next.opener || null;
				setBodyEditPanel({ openId: nextBodyEditOpenId(), sessionId: next.sessionId, edit: next.edit,
					texts: Array.isArray(next.texts) ? next.texts : [], busy: false, error: "" });
			}
			React.useEffect(function () {
				function open(event) {
					const detail = event.detail;
					if (detail?.edit && detail.sessionId === props.sessionId) void changeEditor(detail);
				}
				window.addEventListener("dsh-tavern-open-body-edit", open);
				return function () { window.removeEventListener("dsh-tavern-open-body-edit", open); };
			}, [props.sessionId]);
			const isOpen = Boolean(panel && panel.sessionId === props.sessionId);
			const canUseNative = Boolean(
				isOpen
				&& !panel.nativeFallback
				&& typeof tavernNativeComposer !== "undefined"
				&& tavernNativeComposer
				&& typeof tavernNativeComposer.supportsBodyEdit === "function"
				&& tavernNativeComposer.supportsBodyEdit()
				&& Array.isArray(panel.texts)
				&& panel.texts.length > 0
			);
			const label = isOpen
				? (panel.edit.role === "user" ? (globalThis.__dshTavernT?.("common.295f07f9") ?? "编辑这条输入") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"))
				: "";
			const failed = Boolean(isOpen && panel.edit.failed === true);
			const subtitle = isOpen ? bodyEditSubtitleOf(panel.edit, failed, running) : "";
			async function save(overrideTexts) {
				if (!isOpen || bodyEditPanel.value?.openId !== panel.openId || bodyEditPanel.value.busy) return { ok: false, error: "" };
				const nextTexts = Array.isArray(overrideTexts) ? overrideTexts : panel.texts;
				setBodyEditPanel(Object.assign({}, panel, { texts: nextTexts, busy: true, error: "" }));
				const transitions = typeof tavernOptimisticStoryTransitions !== "undefined" ? tavernOptimisticStoryTransitions : null;
				const parts = Array.isArray(panel.edit.parts) ? panel.edit.parts : [];
				const pureTextEdit = !running && !failed && parts.length > 0 && parts.every(function (part) { return part && part.kind === "text"; });
				const optimisticText = pureTextEdit ? nextTexts.join("\n") : "";
				const editToken = pureTextEdit && transitions && typeof transitions.startBodyEdit === "function"
					? transitions.startBodyEdit(props.sessionId, {
						uid: panel.edit.messageUid,
						absoluteIndex: panel.edit.messageIndex,
						role: panel.edit.role,
						turn: panel.edit.turn,
						text: optimisticText,
						baseRevision: panel.edit.revision
					}) : 0;
				try {
					let edit = panel.edit, result;
					// Re-read once after a conflict. Story rows must retain their UID;
					// legacy native inputs retain turn+seq. Text equality alone is not identity.
					for (let attempt = 0; ; attempt++) {
						try {
							result = await rpc("saveBodyEdit", { token: edit.token, role: edit.role, index: edit.index, turn: edit.turn, seq: edit.seq, messageIndex: edit.messageIndex, revision: edit.revision, messageUid: edit.messageUid, texts: nextTexts }, props.sessionId);
							break;
						} catch (error) {
							const storyRetry = Number.isSafeInteger(edit.messageIndex);
							const nativeUserRetry = edit.role === "user" && Number.isSafeInteger(Number(edit.turn)) && Number(edit.turn) > 0;
							if (attempt > 0 || (!storyRetry && !nativeUserRetry) || !/正文或会话已变化|输入或会话已变化|剧情已变化/.test(String(error && error.message || error))) throw error;
							let refreshed;
							if (storyRetry) {
								const latest = await rpc("getStoryTranscript", { sessionId: props.sessionId }, props.sessionId);
								const revision = Number(latest && latest.revision !== undefined ? latest.revision : latest && latest.storyTranscript && latest.storyTranscript.revision);
								if (!Number.isSafeInteger(revision) || revision < 0) throw error;
								refreshed = await rpc("getBodyEdit", { role: edit.role, messageIndex: edit.messageIndex, revision: revision, messageUid: edit.messageUid }, props.sessionId);
							} else {
								refreshed = await rpc("getBodyEdit", { role: "user", turn: edit.turn, seq: edit.seq }, props.sessionId);
							}
							if (!refreshed || !refreshed.edit || JSON.stringify(refreshed.edit.parts) !== JSON.stringify(panel.edit.parts)) throw error;
							if (edit.messageUid && refreshed.edit.messageUid !== edit.messageUid) throw error;
							if (!storyRetry && (Number(refreshed.edit.turn) !== Number(edit.turn) || Number(refreshed.edit.seq) !== Number(edit.seq))) throw error;
							edit = refreshed.edit;
						}
					}
					if (result && typeof result.composerText === "string") {
						if (editToken && transitions && typeof transitions.revertBodyEdit === "function") transitions.revertBodyEdit(props.sessionId, editToken);
						// A failed turn was withdrawn; hand the edited text back to the composer.
						if (result.view) liveTavernView.setView(props.sessionId, result.view);
						notifyTavernDataChanged(["sessions"], "play-controls");
						tavernCoordination.invalidate(props.sessionId);
						finish(panel.openId);
						window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: props.sessionId } }));
						if (result.composerText.trim() !== "" && props.inputActions && typeof props.inputActions.setDraft === "function") props.inputActions.setDraft(result.composerText);
						return { ok: true };
					}
					if (editToken && transitions && typeof transitions.commitBodyEdit === "function") transitions.commitBodyEdit(props.sessionId, editToken);
					else if (!editToken && transitions && typeof transitions.flashRowUpdated === "function") {
						transitions.flashRowUpdated(props.sessionId, { uid: edit.messageUid, absoluteIndex: edit.messageIndex });
					}
					const before = panel.edit.parts.filter(function (part) { return part.kind === "text"; }).map(function (part) { return part.text; }).join("\n");
					const editChars = tavernPlayEvents.editChars(before, nextTexts.join("\n"));
					if (editChars) tavernPlayEvents.emit(panel.edit.role === "user" ? "input_rewrite" : "ai_edit", props.sessionId, { editChars: editChars });
					liveTavernView.setView(props.sessionId, result.view);
					notifyTavernDataChanged(["sessions"], "play-controls");
					tavernCoordination.invalidate(props.sessionId);
					window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: props.sessionId } }));
					finish(panel.openId);
					return { ok: true };
				} catch (error) {
					const message = String(error && error.message || error);
					if (editToken && transitions && typeof transitions.revertBodyEdit === "function") transitions.revertBodyEdit(props.sessionId, editToken);
					if (bodyEditPanel.value?.openId === panel.openId) setBodyEditPanel(Object.assign({}, panel, { texts: nextTexts, busy: false, error: message }));
					return { ok: false, error: message };
				}
			}
			const saveRef = React.useRef(save);
			saveRef.current = save;
			const panelRef = React.useRef(panel);
			panelRef.current = panel;
			React.useLayoutEffect(function () {
				if (!canUseNative || !panel) return;
				const currentOpenId = panel.openId;
				const hasHtml = Array.isArray(panel.edit.parts) && panel.edit.parts.some(function (part) { return part && part.kind === "html"; });
				const handle = tavernNativeComposer.openBodyEdit({
					sessionId: props.sessionId,
					title: label,
					subtitle: subtitle,
					hasHtml: hasHtml,
					htmlHint: (globalThis.__dshTavernT?.("playControls.6870c2e7") ?? "HTML 内容保持原样"),
					texts: panel.texts,
					saveLabel: (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"),
					savingLabel: (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…"),
					cancelLabel: (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"),
					onSubmit: function (submittedTexts) {
						void saveRef.current(submittedTexts).then(function (res) {
							if (res && res.ok) handle.notifySaved();
							else handle.notifyError(res && res.error || "保存失败");
						});
					},
					onCancel: function () {
						if (bodyEditPanel.value && bodyEditPanel.value.openId === currentOpenId) {
							setBodyEditPanel(null);
						}
					}
				});
				if (!handle) {
					setBodyEditPanel(Object.assign({}, panelRef.current || panel, { nativeFallback: true }));
					return;
				}
				return function () { handle.close(); };
			}, [panel && panel.openId, panel && panel.sessionId, canUseNative]);
			React.useLayoutEffect(function () {
				if (!isOpen || canUseNative || mobileSheet) return;
				// Do not steal focus from another field while getBodyEdit was pending.
				const active = document.activeElement;
				if (active && active !== document.body && active !== origin.current && !editor.current?.contains(active)) return;
				editor.current?.querySelector("textarea")?.focus({ preventScroll: true });
			}, [isOpen, canUseNative, mobileSheet, panel?.openId]);
			function cancel() { void changeEditor(null); }
			function onEscape(event) {
				if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing
					|| event.keyCode === 229 || document.querySelector("dialog[open]")) return;
				event.preventDefault();
				event.stopPropagation();
				cancel();
			}
			React.useEffect(function () {
				if (!isOpen || canUseNative || !mobileSheet) return;
				const html = document.documentElement;
				html.classList.add("dsh-tavern-body-edit-open");
				window.addEventListener("keydown", onEscape);
				return function () {
					html.classList.remove("dsh-tavern-body-edit-open");
					window.removeEventListener("keydown", onEscape);
				};
			}, [isOpen, canUseNative, mobileSheet, props.sessionId]);
			if (!isOpen || canUseNative) return null;
			let textIndex = 0;
			const bodyContent = panel.edit.parts.map(function (part, index) {
				if (part.kind === "html") return h("div", { key: index, className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("playControls.6870c2e7") ?? "HTML 内容保持原样"));
				if (part.kind !== "text") return null;
				const current = textIndex++;
				const lineCount = String(panel.texts[current] ?? "").split("\n", mobileSheet ? 10 : 60).length;
				return h("textarea", {
					key: index,
					className: "dsh-tavern-regen-input",
					"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.9cd9b9a4", { p0: current + 1 }) : ("正文文本 " + (current + 1))),
					rows: mobileSheet ? Math.min(10, Math.max(4, lineCount)) : Math.min(60, Math.max(3, lineCount)),
					value: panel.texts[current],
					disabled: panel.busy,
					onChange: function (event) {
						const texts = panel.texts.slice(); texts[current] = event.target.value;
						setBodyEditPanel(Object.assign({}, panel, { texts: texts }));
					}
				});
			});
			const foot = h("div", { className: "dsh-tavern-question-foot" },
				h("button", { type: "button", className: "dsh-tavern-question-free", disabled: panel.busy, onClick: cancel }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
				h("button", { type: "button", className: "dsh-tavern-question-primary", disabled: panel.busy, onClick: function () { void save(); } }, panel.busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存")));
			if (mobileSheet && typeof bodyPortal === "function") {
				return bodyPortal(h("div", {
					className: "dsh-body-edit-backdrop",
					onPointerDown: function (event) {
						if (event.target === event.currentTarget && !panel.busy && !bodyEditChanged(panel)) finish(panel.openId);
					}
				}, h("div", { className: "dsh-tavern-question fork-body-edit dsh-body-edit-sheet", role: "dialog", "aria-modal": "true", "aria-label": label },
					h("div", { className: "dsh-tavern-question-head" },
						h("span", null, label),
						h("button", { type: "button", className: "dsh-tavern-question-close", disabled: panel.busy, "aria-label": (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: cancel }, "×")),
					subtitle ? h("div", { className: "dsh-tavern-question-sub" }, subtitle) : null,
					panel.error ? h("div", { className: "dsh-tavern-choice-error", role: "alert" }, panel.error) : null,
					h("div", { className: "dsh-body-edit-body" + (panel.texts.length > 1 ? " is-multipart" : "") }, bodyContent),
					foot)));
			}
			return h("div", { key: panel.openId, ref: editor, className: "dsh-tavern-question fork-body-edit", role: "region", "aria-label": label, onKeyDown: onEscape },
				h("div", { className: "dsh-tavern-question-head" }, h("span", null, label)),
				subtitle ? h("div", { className: "dsh-tavern-question-sub" }, subtitle) : null,
				panel.error ? h("div", { className: "dsh-tavern-choice-error", role: "alert" }, panel.error) : null,
				h("div", { className: "dsh-body-edit-body" }, bodyContent),
				foot);
		}

        // @include modules/background-wait.js

		function TavernStopBackgroundAction(props) {
			const [busy, setBusy] = React.useState(false);
			const state = useTavernCoordination(props.sessionId);
			const current = state.view && state.view.activity;
			// director-only work is stoppable without blocking normal foreground actions.
			const activity = current && (current.busy || current.phase === "pending" ? current : current.director);
			if (!activity) return null;
			async function stop() {
				if (busy) return;
				setBusy(true);
				try {
					await rpc("stopBackground", { operationId: activity.operationId }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
					tavernCoordination.invalidate(props.sessionId);
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.12830651") ?? "停止后台"), error); }
				finally { setBusy(false); }
			}
			return React.createElement("button", { type: "button", className: "dsh-tavern-choice-trigger", role: props.inMenu ? "menuitem" : undefined, disabled: busy, onClick: stop }, busy ? (globalThis.__dshTavernT?.("playControls.a6dd18c3") ?? "正在停止…") : (globalThis.__dshTavernT?.("playControls.12830651") ?? "停止后台"));
		}

        // Manual plugin tasks (tavern.manualTask): one button each, run as an exclusive background task.
        function TavernPluginTasks(props) {
            const h = React.createElement;
            const [tasks, setTasks] = React.useState(null);
            const [starting, setStarting] = React.useState("");
            const [error, setError] = React.useState("");
            const running = Boolean(props.activity?.busy && props.activity.role === "plugin-task");
            const load = React.useCallback(async function () {
                try { setTasks((await rpc("listGamePlugins", {}, props.sessionId)).plugins?.tasks || null); }
                catch (_) { /* The game's own controls stay usable. */ }
            }, [props.sessionId]);
            React.useEffect(function () { void load(); }, [load, running]);
            React.useEffect(function () {
                if (!running) return;
                const refresh = () => { liveTavernView.invalidate(props.sessionId); void load(); };
                const stopWatch = watchTavernState(props.sessionId, refresh);
                const stopPoll = pollTaskWhile(refresh);
                return () => { stopWatch(); stopPoll(); };
            }, [props.sessionId, running, load]);
            if (!tasks || !tasks.manual.length) return null;
            async function start(task, input) {
                await rpc("startPluginTask", { key: task.key, input }, props.sessionId);
                liveTavernView.invalidate(props.sessionId);
                await load();
            }
            async function run(task) {
                if (task.input) {
                    await askTavernText({ title: task.title, description: task.input.label, placeholder: task.input.placeholder, allowEmpty: true, maxLength: 4000, confirmLabel: (globalThis.__dshTavernT?.("common.79cc871c") ?? "开始"), onSubmit: input => start(task, input) });
                    return;
                }
                setStarting(task.key); setError("");
                try { await start(task); }
                catch (err) { setError(String(err.message || err)); }
                finally { setStarting(""); }
            }
            return h("section", { className: "dsh-tavern-status-section" },
                h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("common.7ed4de49") ?? "插件任务")),
                tasks.running ? h("div", { className: "dsh-tavern-status-empty", role: "status" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.fee335a9", { p0: tasks.running.title, p1: tasks.running.plugin }) : ("正在运行：" + tasks.running.title + "（插件 " + tasks.running.plugin + "）"))) : null,
                h("div", { className: "dsh-tavern-plugin-tasks" }, tasks.manual.map(task => h("button", { key: task.key, type: "button", className: "dsh-tavern-btn",
                    title: task.description || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: task.plugin }) : ("插件 " + task.plugin)), disabled: props.busy || running || Boolean(starting), onClick: () => void run(task) }, starting === task.key ? (globalThis.__dshTavernT?.("playControls.9374250c") ?? "启动中…") : task.title))),
                error ? h("div", { className: "dsh-card-error", role: "alert" }, error) : null);
        }

		function TavernMoreActions(props) {
			const [open, setOpen] = React.useState(false);
			const menuPresence = typeof useLeavingPresence === "function" ? useLeavingPresence(open, 100) : { mounted: open, leaving: false };
			const [placement, setPlacement] = React.useState(null);
			const root = React.useRef(null);
			const trigger = React.useRef(null);
			const menuRef = React.useRef(null);
			const portalRef = React.useRef(null);
			function closeMenu() {
				const active = document.activeElement;
				if (menuRef.current && menuRef.current.contains(active)) trigger.current?.focus();
				setOpen(false);
			}
			function menuKeys(event) {
				if (event.key === "Tab") closeMenu();
				else inlineMenuKeys(event);
			}
			// The mobile composer seat scrolls (overflow-y: auto), which clipped an absolutely
			// positioned menu to a thin strip. Anchor it to the viewport above the trigger instead.
			// When portalled to document.body, fixed positioning is relative to viewport, avoiding
			// parent transform/filter containing block coordinate distortions.
			React.useLayoutEffect(function () {
				if (!open) { setPlacement(null); return; }
				const schemeRoot = trigger.current?.closest('[data-slot="main.conversation"],[data-dsh-card-stage-scheme]');
				function syncScheme() {
					if (!portalRef.current) return;
					const scheme = schemeRoot?.getAttribute("data-dsh-card-stage-scheme");
					if (scheme) portalRef.current.setAttribute("data-dsh-card-stage-scheme", scheme);
					else portalRef.current.removeAttribute("data-dsh-card-stage-scheme");
				}
				syncScheme();
				schemeRoot?.addEventListener("dsh-tavern-stage-scheme-change", syncScheme);
				function place() {
					const rect = trigger.current && trigger.current.getBoundingClientRect();
					if (!rect) return;
					const width = document.documentElement.clientWidth || window.innerWidth;
					// Ignore the entry animation's scale when clamping the final right edge.
					const menuWidth = menuRef.current?.offsetWidth || 0;
					const left = Math.max(8, Math.min(rect.right - menuWidth, width - menuWidth - 8)) + "px";
					setPlacement({
						position: "fixed",
						top: "auto",
						left: left,
						right: "auto",
						bottom: (window.innerHeight - rect.top + 6) + "px",
						maxHeight: Math.max(120, rect.top - 12) + "px",
						overflowY: "auto",
						zIndex: 60
					});
				}
				place();
				menuRef.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
				window.addEventListener("resize", place);
				if (window.visualViewport) window.visualViewport.addEventListener("resize", place);
				return function () {
					schemeRoot?.removeEventListener("dsh-tavern-stage-scheme-change", syncScheme);
					window.removeEventListener("resize", place);
					window.visualViewport?.removeEventListener("resize", place);
				};
			}, [open]);
			React.useEffect(function () {
				if (!open) return;
				function closeOutside(event) {
					if (root.current && root.current.contains(event.target)) return;
					if (menuRef.current && menuRef.current.contains(event.target)) return;
					setOpen(false);
				}
				function closeOnEscape(event) { if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); closeMenu(); } }
				document.addEventListener("pointerdown", closeOutside, true);
				document.addEventListener("keydown", closeOnEscape);
				return function () { document.removeEventListener("pointerdown", closeOutside, true); document.removeEventListener("keydown", closeOnEscape); };
			}, [open]);
			const canPortal = typeof ReactDOM !== "undefined" && !!ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && !!document.body;
			const menuContent = React.createElement("div", { ref: menuRef, className: "dsh-tavern-more-menu dsh-tavern-play-menu", role: open ? "menu" : undefined, "data-leaving": menuPresence.leaving ? "true" : undefined, hidden: !menuPresence.mounted, style: placement || undefined, onKeyDown: menuKeys, onClick: function (event) { if (!menuPresence.leaving && event.target && event.target.closest && event.target.closest("button:not(:disabled)")) closeMenu(); } },
				React.createElement(TavernStopBackgroundAction, Object.assign({}, props, { inMenu: true })),
				React.createElement(TavernEditBodyAction, { ...props, editTrigger: trigger }),
				React.createElement(TavernRollbackAction, props),
				React.createElement(TavernUndoRollbackAction, props),
				React.createElement(TavernDebugButton, { sessionId: props.sessionId, role: "menuitem", label: (globalThis.__dshTavernT?.("playControls.c54cacc5") ?? "遇到问题？交给调试 Agent") }),
				React.createElement(TavernCompactionAction, Object.assign({}, props, { inMenu: true })));
			const renderedMenu = menuPresence.mounted && canPortal
				? ReactDOM.createPortal(React.createElement("div", { ref: portalRef, className: "dsh-tavern-more-actions", style: { position: "static" } }, menuContent), document.body)
				: (canPortal ? null : menuContent);
			const moreLabel = (globalThis.__dshTavernT?.("playControls.1d0df48b") ?? "更多 ▾");
			const moreCaret = moreLabel.match(/(\s*▾)$/);
			const moreText = moreCaret ? moreLabel.slice(0, -moreCaret[1].length) : moreLabel;
			return React.createElement("div", { className: "dsh-tavern-more-actions", ref: root },
				React.createElement("button", { ref: trigger, type: "button", className: "dsh-tavern-choice-trigger", "data-fork-action": "more", "data-busy": props.compacting || undefined, "aria-busy": props.compacting || undefined, title: props.compacting ? (globalThis.__dshTavernT?.("playControls.7a571c5c") ?? "正在压缩上下文，请稍候") : (globalThis.__dshTavernT?.("playControls.5e3c1e42") ?? "更多操作：编辑正文、回退、压缩上下文…"), "aria-haspopup": "menu", "aria-expanded": open,
					onKeyDown(event) {
						if (event.key !== "ArrowDown" || open) return;
						event.preventDefault();
						setOpen(true);
					},
					onClick: function () { setOpen(function (value) { return !value; }); } },
					React.createElement("span", null, moreText),
					moreCaret ? React.createElement("span", { className: "dsh-tavern-sr-only" }, moreCaret[1]) : null,
					React.createElement("svg", { className: "dsh-tavern-choice-chevron", width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
						React.createElement("path", { d: "M4 6.25L8 10.25l4-4" }))),
				renderedMenu
			);
		}

		// @include variable-receipt.js
		// @include turn-actions.js
		// @include phone-play.js

		// the chat page's 回到最新, in the composer's top-right corner (O37), shown only while
		// scrolled away from the newest message. It replaces the host's 回到底部 (tavern.css hides it), whose own at-bottom
		// flag could stay stale after layout shifts; this one reads the scroller's geometry (jump-latest.js).
		function ChatJumpLatest() {
			const [box, setBox] = React.useState(null);
			const latest = useJumpLatest(box);
			const wrap = React.useCallback(function (node) { setBox(node && node.closest ? node.closest("[data-conversation-scroll]") : null); }, []);
			return React.createElement("span", { ref: wrap, className: "fork-chat-jump-latest" },
				React.createElement(JumpLatest, { skin: "chat", away: latest.away, onJump: latest.jump, focusAfter: function () {
					const input = box && box.querySelector("[data-composer-input]");
					if (input) input.focus({ preventScroll: true });
				} }));
		}

		function CandidateDockActions(props) {
			const address = props.sessions && props.sessions.subagentAddress(props.sessionId);
			const ownerSessionId = address ? address.parentSessionId : props.sessionId;
			const sessionMode = useTavernSessionMode(ownerSessionId);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const running = props.useSession(function (snapshot) { return snapshot.running === true; });
			const live = useLiveTavernView(ownerSessionId, String(running) + ":" + String(latestMessageId || ""));
			const compaction = useCompactionState(ownerSessionId, [["contextCompaction"]]);
			const mobileDockOpen = useMobileDockActionsOpen();
			const isCardWorkbench = !address && sessionMode === "card";
			const linkedPlay = useWorkbenchLinkedPlay(ownerSessionId, running, isCardWorkbench);
			const imageTurn = Number(live.view && live.view.latestAssistantTurn) || 0;
			const h = React.createElement;
			const toggleMobileDock = function () { setMobileDockActionsOpen(!mobileDockOpen); };
			const compacting = compaction.running;
			const localCompaction = compaction.local;
			const localFailed = !compacting && localCompaction && localCompaction.phase === "failed" ? (localCompaction.message || (globalThis.__dshTavernT?.("turnActions.da641c5a") ?? "压缩未完成")) : "";
			const localCompleted = !compacting && localCompaction && localCompaction.phase === "completed" ? (localCompaction.message || (globalThis.__dshTavernT?.("turnActions.cd6980f3") ?? "压缩完成")) : "";
			const compactionWarning = live.view && live.view.contextCompaction && live.view.contextCompaction.warning || "";
			React.useEffect(function () {
				if (!localCompaction || localCompaction.phase !== "completed") return;
				const stamp = localCompaction.completedAt;
				const timer = setTimeout(function () {
					const current = compactionRuns.get(ownerSessionId);
					if (current && current.phase === "completed" && current.completedAt === stamp) {
						compactionRuns.set(ownerSessionId, null);
					}
				}, 6000);
				return function () { clearTimeout(timer); };
			}, [ownerSessionId, localCompaction && localCompaction.phase, localCompaction && localCompaction.completedAt]);
			if (!sessionMode) return null;
			const runningProgress = compacting && compaction.operation && compaction.operation.status === "running"
				? compactionProgressTitle(compaction.operation)
				: "";
			const statusPhase = compacting
				? "running"
				: (localFailed || compactionWarning)
					? "failed"
					: localCompleted
						? "completed"
						: "";
			const statusText = statusPhase === "running"
				? ((globalThis.__dshTavernT?.("playControls.ebc6b0d8") ?? "正在压缩前后台上下文…") + (runningProgress ? "（" + runningProgress + "）" : ""))
				: statusPhase === "failed"
					? (localFailed || compactionWarning)
					: statusPhase === "completed"
						? localCompleted
						: "";
			function dismissCompactionStatus() {
				if (localCompaction && localCompaction.phase !== "running") compactionRuns.set(ownerSessionId, null);
				if (compactionWarning) {
					rpc("dismissCompactionWarning", { sessionId: ownerSessionId }, ownerSessionId).then(function () { liveTavernView.invalidate(ownerSessionId); }, function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.ea28ccdf") ?? "关闭压缩提示"), error); });
				}
			}
			const compactionStatus = statusPhase ? h("div", {
				role: statusPhase === "failed" ? "alert" : "status",
				"aria-live": statusPhase === "failed" ? "assertive" : "polite",
				className: "dsh-tavern-settings-desc fork-compaction-status",
				"data-phase": statusPhase
			},
				statusPhase === "running" && typeof Spinner === "function" ? h(Spinner, { className: "fork-compaction-dots" }) : null,
				h("span", { className: "fork-compaction-status-text", title: statusText }, statusText),
				statusPhase !== "running" ? h("button", { type: "button", className: "fork-compaction-dismiss", "aria-label": (globalThis.__dshTavernT?.("playControls.c168c9f3") ?? "关闭这条提示"), title: (globalThis.__dshTavernT?.("playControls.c168c9f3") ?? "关闭这条提示"), onClick: dismissCompactionStatus }, "×") : null
			) : null;
			if (address) return isPlayMode(sessionMode) ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-dock-actions", "data-mobile-collapsed": !mobileDockOpen || undefined },
					h("div", { className: "dsh-tavern-dock-actions-primary" }, h(TavernStopBackgroundAction, { sessionId: ownerSessionId }))),
				h(MobileDockActionsToggle, { open: mobileDockOpen, onToggle: toggleMobileDock })) : null;
			return h(React.Fragment, null,
				compactionStatus,
				isCardWorkbench && linkedPlay.guideOpen && linkedPlay.linked && !linkedPlay.linked.missing ? h(WorkbenchGuideQueuePanel, {
					key: linkedPlay.linked.sessionId,
					queue: linkedPlay.guideQueue,
					disabled: linkedPlay.busy || Boolean(linkedPlay.linked.generating),
					error: linkedPlay.error,
					onSave: linkedPlay.saveGuideQueue,
					onClose: function () { linkedPlay.setGuideOpen(false); }
				}) : null,
				h("div", { className: "dsh-tavern-dock-actions",
					"data-mobile-collapsed": !mobileDockOpen || undefined,
					"data-compacting": compacting || undefined },
					h("div", { className: "dsh-tavern-dock-actions-primary" },
						isPlayMode(sessionMode) ? React.createElement(CandidateAction, Object.assign({}, props, { messageId: latestMessageId })) : null,
						isPlayMode(sessionMode) && live.view && !live.view.canClearIncompleteReply ? React.createElement(TavernPluginComposerActions, { sessionId: props.sessionId, turn: imageTurn, running: running }) : null,
						isPlayMode(sessionMode) ? React.createElement(TavernScriptButtonMenu, { key: "script-buttons:" + props.sessionId, sessionId: props.sessionId }) : null,
						isCardWorkbench ? React.createElement(WorkbenchLinkedPlayControls, { ctrl: linkedPlay, onOpenPlayChat: props.openSession }) : null),
					isPlayMode(sessionMode) ? React.createElement(TavernMoreActions, Object.assign({}, props, { compacting: compacting })) : React.createElement(TavernCompactionAction, props)
				),
				h(MobileDockActionsToggle, { open: mobileDockOpen, onToggle: toggleMobileDock })
			);
		}

		const MOBILE_DOCK_ACTIONS_STORAGE_KEY = "dsh-tavern:mobile-dock-actions-open";
		const mobileDockActionsListeners = new Set();
		function readMobileDockActionsOpen() {
			try {
				return typeof window !== "undefined" && window.localStorage
					? window.localStorage.getItem(MOBILE_DOCK_ACTIONS_STORAGE_KEY) !== "0"
					: true;
			} catch (_) {
				return true;
			}
		}
		function setMobileDockActionsOpen(open) {
			try {
				if (typeof window !== "undefined" && window.localStorage) {
					window.localStorage.setItem(MOBILE_DOCK_ACTIONS_STORAGE_KEY, open ? "1" : "0");
				}
			} catch (_) {}
			mobileDockActionsListeners.forEach(function (listener) { listener(); });
		}
		function useMobileDockActionsOpen() {
			if (typeof React.useSyncExternalStore !== "function") return readMobileDockActionsOpen();
			return React.useSyncExternalStore(
				function (listener) {
					mobileDockActionsListeners.add(listener);
					return function () { mobileDockActionsListeners.delete(listener); };
				},
				readMobileDockActionsOpen,
				function () { return true; }
			);
		}
		function MobileDockActionsToggle(props) {
			const open = props.open !== false;
			const label = open ? (globalThis.__dshTavernT?.("playControls.adb4e9f4") ?? "收起操作栏") : (globalThis.__dshTavernT?.("playControls.1ac1beb7") ?? "展开操作栏");
			const h = React.createElement;
			return h("div", { className: "dsh-tavern-mobile-dock-toggle-row" },
				h("button", {
					type: "button",
					className: "dsh-tavern-mobile-dock-toggle",
					"aria-label": label,
					title: label,
					"aria-expanded": open,
					onClick: props.onToggle
				},
					h("span", { "aria-hidden": "true", className: "dsh-tavern-mobile-dock-toggle-tab" },
						h("svg", {
							className: "dsh-tavern-mobile-dock-toggle-icon",
							width: 12,
							height: 7,
							viewBox: "0 0 12 7",
							fill: "none"
						},
							h("path", {
								d: "M2 1.5L6 5.5L10 1.5",
								stroke: "currentColor",
								strokeWidth: 1.6,
								strokeLinecap: "round",
								strokeLinejoin: "round"
							})
						)
					)
				)
			);
		}

        function observeTurnErrorProjection(root, apply, host = window) {
            let frame = null, disposed = false;
            const selector = '[data-chat-flow-kind], [data-turn-tail]';
            function containsRows(node) {
                return node.nodeType === 1 && (node.matches(selector) || !!node.querySelector(selector));
            }
            const observer = new host.MutationObserver(function (records) {
                if (disposed || !records.some(function (record) {
                    if (record.type === "attributes") return true;
                    // Native error contents may replace our controls; prose streaming cannot.
                    if (record.target.closest?.('[data-chat-flow-kind="turn-error"]')) return true;
                    return Array.from(record.addedNodes).some(containsRows) || Array.from(record.removedNodes).some(containsRows);
                })) return;
                if (frame === null) frame = host.requestAnimationFrame(function () {
                    frame = null;
                    if (!disposed) apply();
                });
            });
            observer.observe(root, { childList: true, subtree: true, attributes: true,
                attributeFilter: ["data-chat-flow-kind", "data-chat-flow-key", "data-chat-turn", "data-turn-tail"] });
            return { disconnect() {
                disposed = true; observer.disconnect();
                if (frame !== null) host.cancelAnimationFrame(frame);
                frame = null;
            } };
        }
		// the stage's 停止 while a reply is written. The host stops
		// the run and, when the body has not committed, withdraws the pick through the same failed-tail clearing as
		// 「撤回这条输入」 below (round-history interrupt). Resolves to the view (withdrawn, clearedInput) or null on error.
		async function interruptStageTurn(sessionId) {
			try {
				const result = await rpc("interruptTurn", {}, sessionId);
				const view = result && result.view || null;
				if (view && view.withdrawn) { historyProjection.rolledBack(sessionId, view); setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null); }
				return view;
			} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.76349aa6") ?? "停止生成"), error); return null; }
			finally {
				notifyTavernDataChanged(["sessions"], "play-controls");
				liveTavernView.invalidate(sessionId);
				tavernCoordination.invalidate(sessionId);
			}
		}
		function SupersededTurnErrors(props) {
			const marker = React.useRef(null);
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const state = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running), TAVERN_SUPPRESSION_VIEW_PATHS);
			const play = isPlayMode(state.view && state.view.mode);
			const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
			const hideProcess = play && preferences?.debugViewEnabled !== true;
			const turns = state.view && state.view.suppressedDshErrorTurns || [];
			const hiddenTurns = state.view && state.view.hiddenDshErrorTurns;
			// The failure still owning the tail: its row offers withdraw and rewind.
			const failedTailTurn = state.view && state.view.failedTailTurn !== null && state.view.failedTailTurn !== undefined
				? (state.view.failedTailPersisted === true && Number(state.view.failedTailTurn) === 0 ? 0 : Number(state.view.failedTailTurn))
				: null;
			const staleTurns = state.view && state.view.staleDshErrorTurns || [];
			const filteredStreak = Number(state.view && state.view.filteredFailureStreak) || 0;
			// 右侧「楼层跳转」照页面上真的画出来的楼层画刻度，不再需要正文行计划。
			const canRewind = !!(state.view && state.view.canRegenerate === true);
			const draftRef = React.useRef("");
			const revision = turns.join(",") + ":" + (Array.isArray(hiddenTurns) ? "saved:" + hiddenTurns.join(",") : "local") + ":" + String(failedTailTurn === null ? "" : failedTailTurn)
				+ ":" + staleTurns.join(",") + ":" + filteredStreak + ":" + canRewind;
			// Clearing a failed tail is the first half of both recovery actions.
			async function clearFailedTail() {
				const transitionToken = beginStoryTransition("startWithdraw", props.sessionId);
				try {
					const result = await rpc("rollbackTurn", { expectedTurn: null }, props.sessionId);
					commitStoryTransition(props.sessionId, transitionToken);
					historyProjection.rolledBack(props.sessionId, result && result.view);
					setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
					return result || {};
				} catch (error) {
					revertStoryTransition(props.sessionId, transitionToken);
					throw error;
				}
			}
			function refreshAfterRecovery() {
				notifyTavernDataChanged(["sessions"], "play-controls");
				liveTavernView.invalidate(props.sessionId);
				tavernCoordination.invalidate(props.sessionId);
			}
			React.useEffect(function () {
				// input.dock 在会话还没就绪时可能整棵卸载，marker 一时还没进滚动容器：
				// 退回页面里当前的会话滚动容器。
				const root = (marker.current && marker.current.closest("[data-conversation-scroll]"))
					|| document.querySelector("[data-conversation-scroll]");
				if (!root) return;
				const projection = createSupersededErrorProjection(root);
				const controls = createTurnErrorControls(root, {
                    sessionId: props.sessionId, storage: window.localStorage, hiddenTurns: hiddenTurns, failedTailTurn: failedTailTurn,
                    onVisible: function (turn) { tavernPlayEvents.emitOnce(props.sessionId + ":" + turn, "native_error", props.sessionId, { nativeTurn: turn }); },
                    onToggle: !Array.isArray(hiddenTurns) ? undefined : async function (turn, hidden) {
                        const result = await rpc("setFailedErrorVisibility", { sessionId: props.sessionId, turn: turn, hidden: hidden });
                        liveTavernView.setView(props.sessionId, result.view);
                    },
                    // Clearing the stacked line only touches the cleared failures;
                    // the tail failure keeps its withdraw and rewind buttons.
                    onRemoveStale: !Array.isArray(hiddenTurns) ? undefined : async function (turns) {
                        const result = await rpc("setAllFailedErrorVisibility", { sessionId: props.sessionId, hidden: true, turns: turns });
                        liveTavernView.setView(props.sessionId, result.view);
                    },
                    staleTurns: staleTurns, filteredStreak: filteredStreak, canRewind: canRewind,
                    onWithdraw: failedTailTurn === null ? undefined : async function () {
                        try { await withdrawFailedTavernTurn(props.sessionId, props.inputActions, () => draftRef.current); }
                        catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入"), error); }
                        finally { refreshAfterRecovery(); }
                    },
                    onRewind: failedTailTurn === null || !canRewind ? undefined : async function () {
                        const rollbackToken = beginStoryTransition("startRollback", props.sessionId, { clearIncomplete: false });
                        try {
                            const cleared = await clearFailedTail();
                            const target = Number(cleared.view && cleared.view.rollbackTargetTurn) || null;
                            const result = await rpc("rollbackTurn", { expectedTurn: target }, props.sessionId);
                            commitStoryTransition(props.sessionId, rollbackToken);
                            historyProjection.rolledBack(props.sessionId, result && result.view);
                            if (result && result.view && result.view.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
                        } catch (error) { revertStoryTransition(props.sessionId, rollbackToken); tavernErrorHub.report((globalThis.__dshTavernT?.("common.4088b50c") ?? "回退上一轮"), error); }
                        finally { refreshAfterRecovery(); }
                    },
                    onError: function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.56be5072") ?? "保存错误提示状态失败"), error); }
                });
				// Only play folds settled work-step rows; card workbenches keep native DSH behavior.
				// The live round keeps its
				// progress, and the error row below owns the one control that brings them back.
				const stepFold = createStepFoldControls(root, { running: running === true, play: hideProcess });
				const apply = function () { projection.apply(turns); controls.apply(); stepFold.apply(); };
				apply();
				const observer = observeTurnErrorProjection(root, apply);
				return function () { observer.disconnect(); controls.dispose(); stepFold.dispose(); projection.dispose(); };
			}, [props.sessionId, revision, running, hideProcess]);
			return React.createElement(React.Fragment, null,
				failedTailTurn !== null ? React.createElement(TavernDraftRefSync, { useInput: props.useInput, draftRef: draftRef }) : null,
				React.createElement("span", { ref: marker, hidden: true, "data-tavern-error-projection": props.sessionId })
			);
		}
		// 楼层刻度列挂载在常驻会话层：不受 input.dock 卸载或 running/revision 变化影响，
		// 并按 sessionId 绑定到所属会话容器，与故事流列表共享同一租约，避免跨会话错绑或重复挂载。
		function StoryFloorRailHost(props) {
			// 卡片工作台是宿主原生聊天，没有故事楼层：那边的右侧跳转用宿主自己的轮次导航。
			const sessionMode = typeof useTavernSessionMode === "function" ? useTavernSessionMode(props.sessionId) : "";
			React.useEffect(function () {
				const sessionId = String(props.sessionId || "");
				if (!sessionId) return undefined;
				if (sessionMode === "card" && typeof adoptHostTurnRail === "function") return adoptHostTurnRail({ sessionId: sessionId });
				if (typeof acquireStoryFloorRail === "function") {
					const lease = acquireStoryFloorRail(sessionId);
					return function () { lease.release(); };
				}
				if (typeof createStoryFloorRail !== "function") return undefined;
				const root = document.querySelector("[data-conversation-scroll]") || null;
				const rail = createStoryFloorRail(root, { sessionId: sessionId });
				rail.apply();
				return function () { rail.dispose(); };
			}, [props.sessionId, sessionMode]);
			return null;
		}
		// @include background-suppression.js
		const pollBackgroundSuppression = createBackgroundSuppressionPoller(rpc);
		function TurnHistoryProjection(props) {
			const running = props.useSession(function (snapshot) { return snapshot.running; });
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const suppressionState = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running), TAVERN_HISTORY_PROJECTION_VIEW_PATHS);
			const [backgroundTurns, setBackgroundTurns] = React.useState([]);
			const [backgroundRevision, setBackgroundRevision] = React.useState(0);
			React.useEffect(function () { setBackgroundTurns([]); }, [props.sessionId]);
			React.useEffect(function () {
				function changed(event) { if (event.detail?.sessionId === props.sessionId) setBackgroundRevision(value => value + 1); }
				window.addEventListener("dsh-tavern-background-history-changed", changed);
				return function () { window.removeEventListener("dsh-tavern-background-history-changed", changed); };
			}, [props.sessionId]);
			React.useEffect(function () {
				if (!String(props.sessionId || "").startsWith("background-")) return;
				return pollBackgroundSuppression(props.sessionId, running,
					result => setBackgroundTurns(result.turns || []),
					error => console.warn("后台回退显示刷新失败", error));
			}, [props.sessionId, latestMessageId, running, backgroundRevision]);
			// Background Agent sessions have no row plan: their rolled-back turns hide whole.
			const backgroundTurnsRevision = backgroundTurns.join(",");
			const isBackgroundSession = String(props.sessionId || "").startsWith("background-");
			// 游玩会话主聊天区已完全由 Story Transcript 接管，短路 DOM 行计划隐藏逻辑与 MutationObserver。
			const isPlaySession = !isBackgroundSession && isPlayMode(suppressionState.view && suppressionState.view.mode);
			const transcriptTurns = isPlaySession ? null : (suppressionState.view && suppressionState.view.transcriptTurns || null);
			const transcriptFrom = isPlaySession ? null : (suppressionState.view ? suppressionState.view.transcriptFrom : null);
			React.useEffect(function () {
				if (isPlaySession) return;
				let frame = null;
				function applyProjectionState() {
					frame = null;
					historyProjection.apply(props.sessionId, transcriptTurns ? { turns: transcriptTurns, from: transcriptFrom } : null, backgroundTurns,
						{ regenerating: Boolean(suppressionState.view && suppressionState.view.regenInProgress === true) });
				}
				function scheduleProjection() {
					if (frame === null) frame = window.requestAnimationFrame(applyProjectionState);
				}
				scheduleProjection();
				// Only chat-row mounts and ownership changes matter; streamed prose and
				// composer edits mutate the page every frame and must not re-scan history.
				const rowSelector = "[data-chat-flow-kind], [data-chat-turn], [data-turn-tail]";
				function touchesRows(node) {
					return node.nodeType === 1 && (node.matches(rowSelector) || !!node.querySelector(rowSelector));
				}
				const observer = new window.MutationObserver(function (records) {
					if (records.some(function (record) {
						return record.type === "attributes" || Array.from(record.addedNodes).some(touchesRows) || Array.from(record.removedNodes).some(touchesRows);
					})) scheduleProjection();
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chat-flow-kind", "data-chat-turn", "data-turn-tail"] });
				return function () { observer.disconnect(); if (frame !== null) window.cancelAnimationFrame(frame); };
			}, [props.sessionId, latestMessageId, running, backgroundTurnsRevision, transcriptTurns, transcriptFrom, isPlaySession]);
			return null;
		}
        const { CandidateQuestion, CandidateGuidePanel, RegenPanel } = createPlayInteractionPanels({
            interactions, useCandidatePanel, useCandidateGuidePanel, useRegenPanel, dismissCandidateError,
            usePolishEnabled: () => React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot)?.polishEnabled === true
        });
        function useHeaderSession(sessionId, sessions) {
            const owner = sessions.subagentAddress(sessionId)?.parentSessionId || sessionId;
            const mode = useTavernSessionMode(owner);
            const mobile = useTavernMobileHeader();
            return { mode, pinned: owner === sessionId && isPlayMode(mode) && (mobile || Boolean(window.DshTavernNative)) };
        }
        function TavernReadingActions({ sessionId }) {
            const available = React.useSyncExternalStore(tavernNativeReader.subscribe, tavernNativeReader.available);
            const label = globalThis.__dshTavernT?.("playControls.readingMode") ?? "阅读模式";
            return React.createElement("span", { className: "dsh-tavern-reading-actions" },
                React.createElement(TavernImmersiveAction),
                available && React.createElement("button", {
                    type: "button", className: "dsh-tavern-btn dsh-tavern-header-page dsh-tavern-play-reader",
                    "aria-label": label, title: label,
                    onClick: () => window.dispatchEvent(new CustomEvent("dsh-open-story-reader", { detail: sessionId }))
                }, phoneModIcon("reader")));
        }
        const { HeaderItems: TavernHeaderItems } = createTavernHeaderFeature({
            StatusAction: TavernConversationSettingsAction, ExportAction: TavernConversationExportAction,
            openPage: (ctx, id, sessionId) => openTavernSidebarTab(ctx, { type: id }, { sessionId }),
            openWorldbooks: (node, sessionId) => worldBookSwitcherFeature.open(node, sessionId)
        });

		function register(input) {
			const ctx = input.ctx;
			const slots = input.slots;
			regenHostSessions = ctx.sessions || null;
			ctx.effect(function () {
				regenHostSessions = ctx.sessions || null;
				return function () {
					if (regenHostSessions === (ctx.sessions || null)) {
						notifyRegenerating.clear();
						regenHostSessions = null;
					}
				};
			}, "dsh-tavern: regeneration host session status");
			installTavernAssetLaunchers(ctx, slots);
			ctx.effect(function () {
				return tavernUiExtensions.attachCandidateRunner(async function (sessionId, guidance) {
					const snap = liveTavernView.getSnapshot(sessionId);
					const msgId = String((snap && snap.view && snap.view.latestAssistantMessageId) || "");
					await submitCandidateTask(sessionId, msgId, String(guidance || ""));
					liveTavernView.invalidate(sessionId);
					tavernCoordination.invalidate(sessionId);
				});
			}, "dsh-tavern: plugin candidate runner");
			const uiConversation = ctx.get("uiConversation") || ctx.get("conversation");
			const executeSlash = createTavernFrameSlashExecutor(ctx);
            ctx.effect(() => registerTab(ctx.betterSidebar, {
                id: "dsh-tavern:conversation-settings", title: (globalThis.__dshTavernT?.("common.4b2eeef3") ?? "本局设置"), order: 8, single: true,
                component: props => React.createElement(TavernConversationSettingsTab, { tab: props.tab, sessionId: props.scope.sessionId, sessions: ctx.sessions })
            }), "dsh-tavern: conversation settings tab");
            // Replace shipped host chrome that is noise in the Tavern profile.
            // Same id + lower priority shadows the host entry (lowest renders).
            ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                { name: "conversation.session.header.utilities", id: "dsh-better-sidebar:bottom-toggle", order: 10, priority: -1 },
                () => null
            )), "dsh-tavern: hide bottom panel toggle");
            ctx.effect(() => slots.inject("conversation.session.header.actions", () => slots.register(
                { name: "conversation.session.header.actions", id: "agent-preset", order: -10, priority: -1 },
                () => null
            )), "dsh-tavern: hide host agent-preset label");
            // the host subagent count dropdown is developer chrome in play (the breadcrumb copy is hidden in
            // shell.css). A list slot shadows an id for every session, so the empty entry is registered only while a mounted
            // play session has the debug view off; card sessions and the debug view keep the host entry.
            let playShadowHolds = 0, releasePlayShadow = null;
            function holdPlayShadow() {
                if (playShadowHolds++ === 0) releasePlayShadow = ctx.effect(() => slots.inject("conversation.session.header.actions", () => slots.register(
                    { name: "conversation.session.header.actions", id: "subagent-catalog", order: 10, priority: -1 },
                    () => null
                )), "dsh-tavern: hide host subagent catalog in play");
                return function () { if (--playShadowHolds === 0) { releasePlayShadow(); releasePlayShadow = null; } };
            }
            // On a phone, keep fullscreen and reading beside the shortcuts. The
            // context diagnostics hourglass (Better Sidebar) is shadowed like the subagent catalog; the rest is CSS under the class.
            let phoneShadowHolds = 0, releasePhoneShadow = null;
            function holdPhoneShadow() {
                const releaseClass = holdPhonePlayClass();
                if (phoneShadowHolds++ === 0) releasePhoneShadow = ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                    { name: "conversation.session.header.utilities", id: "dsh-better-sidebar:context-diagnostics", order: 20, priority: -1 },
                    () => null
                )), "dsh-tavern: hide context diagnostics in phone play");
                return function () { releaseClass(); if (--phoneShadowHolds === 0) { releasePhoneShadow(); releasePhoneShadow = null; } };
            }
            ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                { name: "conversation.session.header.utilities", id: "dsh-fork-play-chrome", order: -190 },
                function (props) {
                    const owner = ctx.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
                    const play = isPlayMode(useTavernSessionMode(owner));
                    const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
                    const hide = play && preferences?.debugViewEnabled !== true;
                    const phone = usePhoneWidth() && hide;
                    React.useEffect(() => hide ? holdPlayShadow() : undefined, [hide]);
                    React.useEffect(() => phone ? holdPhoneShadow() : undefined, [phone]);
                    return null;
                }
            )), "dsh-tavern: play-only host chrome");
            ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                { name: "conversation.session.header.utilities", id: "open-in-app", order: -10, priority: -1 },
                () => null
            )), "dsh-tavern: hide host open-in-app");
            ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                { name: "conversation.session.header.utilities", id: "session-log-download", order: 0, priority: -1 },
                () => null
            )), "dsh-tavern: hide host session-log-download");
            ctx.effect(() => slots.inject("conversation.session.header.actions", () => slots.register(
                { name: "conversation.session.header.actions", id: "dsh-tavern-immersive", order: 9 },
                function (props) {
                    // 游玩时全屏与阅读一起放在固定工具区，避开可横滑的标题和宿主按钮。
                    const { pinned } = useHeaderSession(props.sessionId, ctx.sessions);
                    return pinned ? null : React.createElement(TavernImmersiveAction);
                }
            )), "dsh-tavern: immersive header action");
            ctx.effect(() => slots.inject("conversation.session.header.actions", () => slots.register(
                { name: "conversation.session.header.actions", id: "dsh-tavern-subagent-menu", order: 10 },
                function (props) {
                    return React.createElement(TavernSubagentHeaderMenu, {
                        sessionId: props.sessionId,
                        ctx: ctx,
                        slots: slots,
                        sessions: ctx.sessions,
                        useSessionStatus: props.useSessionStatus,
                    });
                }
            )), "dsh-tavern: 0.3.0+ read-only subagent header menu");
            ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
                // the ⋯ menu's phone-play readout row (filled by dsh-tavern-ui with the composer's model and context controls).
                { name: "conversation.session.header.utilities", id: "dsh-tavern-header-items", order: 80, children: { "tavern.play.readout": { kind: "list", scope: "session" } } },
                function (props) {
                    const { mode, pinned } = useHeaderSession(props.sessionId, ctx.sessions);
                    if (!mode) return null;
                    return React.createElement(TavernHeaderItems, Object.assign({}, props, {
                        ctx, sessions: ctx.sessions,
                        pinnedActions: pinned ? React.createElement(TavernReadingActions, { sessionId: props.sessionId }) : null,
                        openStatus: sessionId => openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId })
                    }));
                }
            )), "dsh-tavern: header items");
			ctx.effect(() => tavernPanelRegistry.onPin(sessionId => openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId })), "dsh-tavern: reveal pinned panels");
			// the status tab stays open in the right sidebar and the composer's guide icon opens it; by default the
			// top bar has no 酒馆状态 button (TAVERN_HEADER_DEFAULT), the owner can add it in 顶栏设置.
			ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:status",
				title: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"),
				icon: function (size) { return React.createElement(StatusTabIcon, { sessions: ctx.sessions, size: size || 16 }); },
				order: 7,
				single: true,
				component: function (props) {
					return React.createElement(TavernStatusTab, { tab: props.tab, sessions: ctx.sessions, uiConversation: uiConversation, sessionId: props.scope.sessionId, executeSlash: executeSlash, openStyleTab: function (type, meta) { openTavernSidebarTab(ctx, { type: type, meta: meta }, { sessionId: props.scope.sessionId }); } });
				}
			}), "dsh-tavern: Better Sidebar status tab");
			ctx.effect(() => slots.inject("conversation.chat.assistant-actions", () => slots.register(
				{ name: "conversation.chat.assistant-actions", id: "dsh-tavern-rollback-to", order: 19, inject: function (sessionId) { return { sessionId: sessionId }; } },
				TavernRollbackToAction
			)), "dsh-tavern: rollback-to-turn action");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-candidate-actions", order: -130, label: (globalThis.__dshTavernT?.("playControls.ae0ff58f") ?? "候选项操作") },
				function (props) { return React.createElement(React.Fragment, null,
                    !ctx.sessions.subagentAddress(props.sessionId) && React.createElement(tavernReplyObserverFeature.GamePage, { sessionId: props.sessionId, sessions: ctx.sessions }),
                    React.createElement(CandidateDockActions, Object.assign({}, props, {
					sessions: ctx.sessions,
					openSession: target => createSessionCompat(ctx.sessions, ctx.get("uiWorkspace")).open(target),
					executeCompact: function (sessionId) { return ctx.remote.commands.execute(sessionId, "/compact", []); }
				}))); }
			)), "dsh-tavern: candidate dock actions");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-question", order: -120, label: (globalThis.__dshTavernT?.("playControls.614e8ccb") ?? "下一步行动") },
				function (props) { return React.createElement(React.Fragment, null,
					React.createElement(SupersededTurnErrors, Object.assign({}, props, { key: props.sessionId })),
					React.createElement(TurnHistoryProjection, Object.assign({}, props, { key: "history:" + props.sessionId })),
					React.createElement(CandidateQuestion, Object.assign({}, props, {
						sessions: ctx.sessions
					}))
				); }
			)), "dsh-tavern: candidate question panel");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-candidate-guide", order: -115, label: (globalThis.__dshTavernT?.("common.8e585d5d") ?? "重新生成候选项") },
				function (props) { return React.createElement(CandidateGuidePanel, props); }
			)), "dsh-tavern: candidate guide panel");
			// 长按监听与楼层刻度放在常驻会话层：input.dock 在 session/inputState 未就绪时会整棵卸载，不能承载全会话设施。
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-tavern-send-hold", order: -105, label: (globalThis.__dshTavernT?.("playControls.76d62c8d") ?? "长按发送键重新生成") },
				function (props) { return React.createElement(TavernSendLongPress, { sessionId: props.sessionId }); }
			)), "dsh-tavern: long press send key");
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-tavern-story-floor-rail", order: -104, label: (globalThis.__dshTavernT?.("playControls.597674b8") ?? "楼层跳转刻度列") },
				function (props) {
					if (ctx.sessions && typeof ctx.sessions.subagentAddress === "function" && ctx.sessions.subagentAddress(props.sessionId)) return null;
					return React.createElement(StoryFloorRailHost, { sessionId: props.sessionId });
				}
			)), "dsh-tavern: story floor rail");
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-tavern-context-window-overlay", order: -103, label: (globalThis.__dshTavernT?.("playControls.0bc449d8") ?? "上下文窗口浮层") },
				function (props) {
					if (ctx.sessions && typeof ctx.sessions.subagentAddress === "function" && ctx.sessions.subagentAddress(props.sessionId)) return null;
					return typeof TavernContextWindowOverlay === "function"
						? React.createElement(TavernContextWindowOverlay, { sessionId: props.sessionId })
						: null;
				}
			)), "dsh-tavern: context window overlay");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-fork-session-shell", order: -200, label: (globalThis.__dshTavernT?.("playControls.5d6c4581") ?? "会话外壳") },
				function (props) { return React.createElement(React.Fragment, null,
					tavernStageBoundary((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), React.createElement(CardStageHost, { key: "stage:" + props.sessionId, sessionId: props.sessionId, executeSlash: executeSlash })),
					// galgame stage view
					tavernStageBoundary((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), React.createElement(GalStageHost, { key: "gal:" + props.sessionId, sessionId: props.sessionId, Regenerate: GalRegenerate, Choices: GalChoices, choiceProps: { useChat: props.useChat, useSession: props.useSession, executeSlash: executeSlash, interruptTurn: interruptStageTurn } }))); }
			)), "dsh-tavern: fork session shell");
            ctx.effect(() => slots.inject("conversation.chat.node", () => slots.register({
                name: "conversation.chat.node", key: "manual-compaction", priority: -1
            }, ManualCompactionNodeView)), "dsh-tavern: player compaction result");
            ctx.effect(() => slots.inject("conversation.chat.node", () => slots.register({
                name: "conversation.chat.node", key: "compaction", priority: -1
            }, CompactionNodeView)), "dsh-tavern: player compaction checkpoint");
			ctx.effect(() => slots.inject("conversation.chat.assistant-actions", () => slots.register(
				{ name: "conversation.chat.assistant-actions", id: "dsh-fork-turn-actions", order: 10, inject: function (sessionId) {
					return { sessionId, openSession: target => createSessionCompat(ctx.sessions, ctx.get("uiWorkspace")).open(target) };
				} },
				TurnActions
			)), "dsh-tavern: turn actions under the reply");
			ctx.effect(() => slots.inject("conversation.input.overlay", () => slots.register(
				{ name: "conversation.input.overlay", id: "dsh-fork-jump-latest", order: 10, label: (globalThis.__dshTavernT?.("common.5bf60b31") ?? "回到最新") },
				function (props) { return React.createElement(ChatJumpLatest, { key: props.sessionId }); }
			)), "dsh-tavern: chat jump-to-latest");

			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-card-stage-toggle", order: 84 },
				function (props) { return tavernStageBoundary((globalThis.__dshTavernT?.("common.a0bb5df1") ?? "舞台按钮"), React.createElement(CardStageToggle, { key: props.sessionId, sessionId: props.sessionId })); }
			)), "dsh-tavern: card stage toggle");
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-fork-gal-stage-toggle", order: 83 },
				function (props) {
					if (!useTavernMobileHeader()) return null;
					return tavernStageBoundary((globalThis.__dshTavernT?.("common.a0bb5df1") ?? "舞台按钮"), React.createElement(GalStageToggle, { key: props.sessionId, sessionId: props.sessionId }));
				}
			)), "dsh-tavern: galgame stage toggle");
			// the BGM player's chat placement (bgm-player.js).
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-fork-bgm-player", order: 82 },
				function (props) {
                    const header = useTavernHeaderItems();
                    if (!useTavernMobileHeader() || !header.items.includes("header:bgm")) return null;
                    return tavernStageBoundary((globalThis.__dshTavernT?.("common.d77bcb52") ?? "背景音乐"), React.createElement(BgmChat, { key: props.sessionId, sessionId: props.sessionId }));
                }
			)), "dsh-tavern: BGM player");
			// Plugins' header tools (tavernUi.registerHeaderTool), left of BGM; a phone lists them in its ⋯ menu (phone-play.js).
			ctx.effect(() => slots.inject("conversation.session.header.utilities", () => slots.register(
				{ name: "conversation.session.header.utilities", id: "dsh-fork-plugin-header-tools", order: 81 },
				function (props) { return React.createElement(TavernPluginHeaderTools, { key: props.sessionId, sessionId: props.sessionId }); }
			)), "dsh-tavern: plugin header tools");
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register(
				{ name: "conversation.input.dock", id: "dsh-tavern-regen", order: -110, label: (globalThis.__dshTavernT?.("common.b189b30d") ?? "重新生成正文") },
				function (props) { return React.createElement(React.Fragment, null, React.createElement(RegenPanel, props), React.createElement(BodyEditPanel, props)); }
			)), "dsh-tavern: regen body panel");
		}
		return Object.freeze({ register: register, RollbackToTurnButton: TavernRollbackToTurnButton, TurnReceiptButton, LatestReplyActions, compactionRuns, useCompactionState, compactionProgressTitle });
		}
		const playControlsFeature = createPlayControlsFeatureModule();
		const assistantRendererFeature = createTavernAssistantRendererFeatureModule();
