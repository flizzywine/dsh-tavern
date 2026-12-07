		// Keep re-reading after regeneration starts until regenInProgress appears on the view.
		function createTavernRegenerationViewRefresher(options) {
			const liveView = options.liveTavernView;
			const storyChanged = options.storyChanged || (() => {});
			const getSessions = typeof options.getSessions === "function" ? options.getSessions : () => options.sessions || null;
			const schedule = options.schedule || ((run, delay) => window.setTimeout(run, delay));
			const cancel = options.cancel || (timer => window.clearTimeout(timer));
			const pending = new Map();
			const optimistic = new Map();
			const currentSessions = () => {
				const sessions = getSessions();
				return sessions && typeof sessions.handleSessionStatus === "function" ? sessions : null;
			};
			const readHostRunning = (sessions, id) => {
				try {
					const snap = sessions.binding?.(id)?.session?.getSnapshot?.();
					if (snap && typeof snap.running === "boolean") return snap.running;
					return Boolean(sessions.list?.getSnapshot?.()?.byId?.[id]?.running);
				} catch (_) { return false; }
			};
			const setHostRunning = (sessions, id, running) => {
				try { sessions.handleSessionStatus(id, running); } catch (_) {}
			};
			function syncOptimisticRunning(id, active, meta) {
				if (meta?.foreground === false) return;
				const sessions = currentSessions();
				if (active === true) {
					if (!sessions) return;
					let entry = optimistic.get(id);
					if (!entry) {
						entry = { depth: 0, owned: !readHostRunning(sessions, id), keepRunning: false };
						optimistic.set(id, entry);
						if (entry.owned) setHostRunning(sessions, id, true);
					}
					entry.depth += 1;
					return;
				}
				const entry = optimistic.get(id);
				if (!entry) return;
				if (meta?.sessionRunning === true) entry.keepRunning = true;
				if (--entry.depth <= 0) {
					optimistic.delete(id);
					if (entry.owned && !entry.keepRunning && sessions) setHostRunning(sessions, id, false);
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
				try { storyChanged(id); } catch (_) {}
			}
			function notifyRegenerating(sessionId, active, meta) {
				const id = String(sessionId || "");
				if (id === "") return;
				stop(id);
				syncOptimisticRunning(id, active, meta);
				refresh(id);
				if (active !== true) return;
				const ticket = { timer: null, tries: 0 };
				pending.set(id, ticket);
				function confirmMarker() {
					if (pending.get(id) !== ticket) return;
					refresh(id);
					if (pending.get(id) !== ticket) return;
					if (liveView.getSnapshot(id)?.view?.regenInProgress === true || ++ticket.tries >= 60) {
						pending.delete(id);
						return;
					}
					ticket.timer = schedule(confirmMarker, 500);
				}
				ticket.timer = schedule(confirmMarker, 500);
			}
			notifyRegenerating.clear = () => {
				for (const id of Array.from(pending.keys())) stop(id);
				const sessions = currentSessions();
				for (const [id, entry] of optimistic.entries()) {
					if (entry.owned && !entry.keepRunning && sessions) setHostRunning(sessions, id, false);
				}
				optimistic.clear();
			};
			return notifyRegenerating;
		}

		function createPlayControlsFeatureModule() {
			const h = React.createElement;
			const historyProjection = createTurnHistoryProjection();
			const { TavernConversationSettingsTab, TavernConversationSettingsAction } = createConversationSettingsModule({
				React, rpc, useLiveTavernView, useTavernSessionMode, isPlayMode,
				invalidateView: sessionId => liveTavernView.invalidate(sessionId),
				notifyTavernDataChanged, openTab: openSidebarTab, packUi, backgroundModelLabel
			});
			const decodeBase64Bytes = base64 => {
				if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(base64);
				const raw = atob(base64), bytes = new Uint8Array(raw.length);
				for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
				return bytes;
			};
			const useExternalSelect = (store, select) => React.useSyncExternalStore(
				listener => store.subscribe(listener),
				() => select(store.getSnapshot()),
				() => select(store.getSnapshot())
			);

			function TavernConversationExportAction(props) {
				const owner = props.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
				const available = Boolean(useTavernSessionMode(owner));
				const [busy, setBusy] = React.useState(false);
				const [open, setOpen] = React.useState(false);
				const root = React.useRef(null);
				const sidebar = props.sidebar;
				const bottom = React.useSyncExternalStore(
					React.useCallback(listener => sidebar && typeof sidebar.subscribeState === "function" ? sidebar.subscribeState(listener) : () => {}, [sidebar]),
					() => tavernBottomPanel.tabs(sidebar) ? (tavernBottomPanel.open(sidebar) ? "open" : "closed") : ""
				);
				const phone = usePhonePlay(props.sessionId, props.sessions);
				React.useEffect(() => { setOpen(false); }, [props.sessionId]);
				React.useLayoutEffect(() => {
					if (open && phone && root.current) {
						root.current.querySelectorAll(".dsh-tavern-more-menu button").forEach(node => {
							if (!node.closest(".fork-phone-readout")) node.setAttribute("role", "menuitem");
						});
					}
				});
				React.useEffect(() => {
					if (!open) return;
					const outside = event => { if (!root.current || !root.current.contains(event.target) && !event.target.closest?.(".fork-model-panel, .fork-metrics-popover, .fork-metrics-tooltip")) setOpen(false); };
					const escape = event => { if (event.key === "Escape") { setOpen(false); root.current?.querySelector("[aria-haspopup]")?.focus(); } };
					document.addEventListener("pointerdown", outside, true);
					document.addEventListener("keydown", escape);
					return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
				}, [open]);
				if (!available) return null;
				async function runExport(label, job) {
					setBusy(true);
					try { await job(); }
					catch (err) { tavernErrorHub.report(label, err); }
					finally { setBusy(false); }
				}
				const downloadZip = result => result?.downloadUrl
					? downloadTavernUrl(result.downloadUrl, result.filename)
					: downloadTavernBlob(new Blob([decodeBase64Bytes(result.base64)], { type: "application/zip" }), result.filename);
				const exportText = () => runExport((globalThis.__dshTavernT?.("playControls.4ca8d248") ?? "导出故事正文"), async () => {
					const summary = props.sessions.list.getSnapshot().byId?.[props.sessionId];
					const result = await rpc("exportConversation", { title: summary?.displayTitle || "" }, props.sessionId);
					const blob = result.base64
						? new Blob([decodeBase64Bytes(result.base64)], { type: "application/zip" })
						: new Blob([result.text], { type: "text/markdown;charset=utf-8" });
					downloadTavernBlob(blob, result.filename || (globalThis.__dshTavernT?.("playControls.febe7256") ?? "对话记录.md"));
				});
				const exportSave = () => runExport((globalThis.__dshTavernT?.("playControls.66e46ff1") ?? "导出存档"), async () => downloadZip(await rpc("exportGameSave", { images: true, delivery: "url" }, props.sessionId)));
				const exportLogs = () => runExport((globalThis.__dshTavernT?.("playControls.252fed94") ?? "导出日志"), async () => downloadZip(await rpc("exportTavernLogs", { delivery: "url" }, props.sessionId)));
				const exportItems = [
					h("button", { key: "save", type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("playControls.a8e0686b") ?? "导出这一局的存档，可在其他电脑的酒馆里导入继续玩"), onClick: exportSave }, (globalThis.__dshTavernT?.("playControls.40e191bd") ?? "存档")),
					h("button", { key: "logs", type: "button", role: "menuitem", "data-tavern-log-export": "", disabled: busy, "aria-label": (globalThis.__dshTavernT?.("playControls.4de50894") ?? "日志"), title: (globalThis.__dshTavernT?.("playControls.c55b250b") ?? "下载 Session、MVU、生图与更新日志；含私人剧情，分享前请检查隐私"), onClick: exportLogs }, (globalThis.__dshTavernT?.("playControls.318a8833") ?? "日志（用于排查错误）")),
					h("button", { key: "text", type: "button", role: "menuitem", disabled: busy, title: (globalThis.__dshTavernT?.("playControls.28ecca37") ?? "导出玩家与角色正文的 Markdown；有配图时连同图片打包为 zip"), onClick: exportText }, (globalThis.__dshTavernT?.("playControls.87f2f841") ?? "故事正文"))
				];
				const bottomItem = bottom ? h("button", { key: "bottom", type: "button", role: "menuitemcheckbox", "aria-checked": bottom === "open", title: (globalThis.__dshTavernT?.("playControls.605a5ab8") ?? "底部面板"), onClick: () => tavernBottomPanel.toggle() }, bottom === "open" ? (globalThis.__dshTavernT?.("playControls.10db7c31") ?? "收起底部面板") : (globalThis.__dshTavernT?.("playControls.605a5ab8") ?? "底部面板")) : null;
				return h("div", { className: "dsh-tavern-more-actions dsh-tavern-export-menu", ref: root },
					h("button", { type: "button", className: "dsh-tavern-export-action", "aria-haspopup": "menu", "aria-expanded": open, "aria-busy": busy, "aria-label": (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多"), title: phone ? (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多") : (globalThis.__dshTavernT?.("playControls.134b8ab0") ?? "更多：导出存档、日志、纯对话 TXT"), "data-fork-more": "", onClick: () => setOpen(value => !value) }, busy ? "…" : "⋯"),
					// Closed menus must not advertise role=menu: the host treats [role=menu] as an open modal.
					h("div", {
						className: "dsh-tavern-more-menu" + (phone ? " fork-phone-more-menu" : ""), role: open ? "menu" : undefined,
						"aria-label": phone ? (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多") : (globalThis.__dshTavernT?.("common.18889679") ?? "导出"),
						hidden: !open, onKeyDown: phone ? phoneModMenuKeys : undefined,
						onClick: event => { if (event.target.closest("button:not(:disabled)") && !event.target.closest("[data-keep-open]")) setOpen(false); }
					}, phone
						? h(PhonePlayMoreItems, { open, sessionId: props.sessionId, exportItems, extraItems: bottomItem, renderSlot: open ? props.renderSlot : null, openStatus: () => props.openStatus(owner) })
						: h(React.Fragment, null, exportItems, bottomItem)));
			}

			function TavernCompactionAction(props) {
				const [busy, setBusy] = React.useState(false);
				const [resultLabel, setResultLabel] = React.useState("");
				const [resultTitle, setResultTitle] = React.useState("");
				const running = props.useSession(snapshot => snapshot.running);
				const compaction = useCompactionState(props.sessionId);
				const compacting = busy || compaction.running;
				async function compactContext() {
					if (compacting || running) return;
					setBusy(true); setResultLabel(""); setResultTitle("");
					compactionRuns.set(props.sessionId, { phase: "running" });
					try {
						const operation = (await rpc("runCompaction", {}, props.sessionId)).result;
						if (!operation) throw new Error((globalThis.__dshTavernT?.("common.3f64fe84") ?? "当前会话不支持剧情压缩"));
						setResultTitle(compactionProgressTitle(operation));
						if (operation.status !== "completed") throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.ea586400", { p0: compactionProgressTitle(operation) }) : ("上下文压缩未全部完成。" + compactionProgressTitle(operation))));
						setResultLabel(operation.backgroundSessionId ? (globalThis.__dshTavernT?.("playControls.88d3eed0") ?? "前台和后台已压缩") : (globalThis.__dshTavernT?.("playControls.1fec6eab") ?? "前台已压缩"));
						compactionRuns.set(props.sessionId, null);
					} catch (err) { compactionRuns.set(props.sessionId, { phase: "failed", message: String(err?.message || err) }); }
					finally { setBusy(false); liveTavernView.invalidate(props.sessionId); }
				}
				const progress = compactionProgressTitle(compaction.operation);
				const title = compacting ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.7a0d54e9", { p0: progress ? " " + progress : "" }) : ("压缩中…" + (progress ? " " + progress : ""))) : resultTitle || progress || (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文");
				return h("button", {
					className: props.inMenu ? "" : "dsh-tavern-choice-trigger", role: props.inMenu ? "menuitem" : undefined,
					disabled: compacting || running, "aria-busy": compacting,
					"aria-label": compacting ? (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…") : (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文"),
					title, onClick: compactContext
				}, compacting ? (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…") : (resultLabel || (globalThis.__dshTavernT?.("common.14a84866") ?? "压缩上下文")));
			}

			// @include modules/story-ledger.js

			// @include modules/mvu-variables.js

			// @include script-navigation.js

			function TavernSaveUpgrade(props) {
				const askConfirm = useTavernConfirm(props.sessionId);
				const [state, setState] = React.useState(null);
				const [error, setError] = React.useState("");
				const [started, setStarted] = React.useState(false);
				const [requestBusy, setRequestBusy] = React.useState(false);
				const [refresh, setRefresh] = React.useState(0);
				React.useEffect(() => {
					const refreshStatus = () => setRefresh(value => value + 1);
					window.addEventListener("dsh-tavern-settings-changed", refreshStatus);
					return () => window.removeEventListener("dsh-tavern-settings-changed", refreshStatus);
				}, []);
				React.useEffect(() => {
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
					return () => { disposed = true; clearTimeout(timer); };
				}, [props.sessionId, refresh, started]);
				async function runUpgrade(job) {
					setRequestBusy(true); setError("");
					try { await job(); }
					catch (err) { setError(String(err.message || err)); }
					finally { setRequestBusy(false); }
				}
				const migrate = () => {
					if (requestBusy || state?.phase === "running") return;
					void runUpgrade(async () => { await rpc("upgradeSave", {}, props.sessionId); setStarted(true); setRefresh(v => v + 1); });
				};
				if (!state && !error) return null;
				if (state?.phase === "completed") {
					if (!state.suggestSingleFile) return null;
					async function convert() {
						if (requestBusy || props.busy) return;
						if (!await askConfirm((globalThis.__dshTavernT?.("playControls.a456b14c") ?? "本局升级后，旧版本 DSH Tavern 将无法打开这局。可在「设置 → 高级」用「全部转回」恢复。"), { title: (globalThis.__dshTavernT?.("playControls.de15865e") ?? "升级本局存档格式？"), confirmText: (globalThis.__dshTavernT?.("common.d1d33317") ?? "开始升级") })) return;
						await runUpgrade(async () => {
							await rpc("convertSaveToSingleFile", {}, props.sessionId);
							setState(current => ({ ...current, suggestSingleFile: false }));
							setRefresh(v => v + 1);
							liveTavernView.invalidate(props.sessionId);
						});
					}
					return h("div", { className: "fork-status-alert", "data-kind": error ? "error" : "info" },
						h("span", null, (globalThis.__dshTavernT?.("common.59b679bf") ?? "升级存档格式（更快更省空间）")),
						h("button", { type: "button", disabled: requestBusy || props.busy, onClick: convert }, requestBusy ? (globalThis.__dshTavernT?.("common.312f3934") ?? "升级中…") : (globalThis.__dshTavernT?.("playControls.2e8e7095") ?? "升级")),
						error ? h("div", { className: "fork-status-alert-detail", role: "alert" }, error) : null);
				}
				const busy = requestBusy || state?.phase === "running";
				const stage = { sessions: (globalThis.__dshTavernT?.("playControls.15f077a4") ?? "正在检查会话日志迁移…"), reading: (globalThis.__dshTavernT?.("playControls.bf751ce1") ?? "正在读取剧情与变量…"), converting: (globalThis.__dshTavernT?.("playControls.409b660a") ?? "正在迁移存储并读回存档…"), verifying: (globalThis.__dshTavernT?.("playControls.6e498038") ?? "正在校验剧情、变量和历史版本…") }[state?.stage] || (globalThis.__dshTavernT?.("playControls.e212a3b3") ?? "正在迁移…");
				const sessionNotReady = state?.phase === "failed" && !state.sessions?.ready;
				return h("section", { className: "dsh-tavern-status-section", "aria-label": (globalThis.__dshTavernT?.("playControls.07a12507") ?? "存档迁移") },
					h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("playControls.07a12507") ?? "存档迁移")),
					h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("playControls.44012682") ?? "统一迁移本局的会话日志与剧情存储，保留正文、变量、分支和历史版本。旧文件保留原样；迁移后的新进度写入新版存档。")),
					busy ? h("div", { role: "status" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.7e8d6ed8", { p0: stage }) : (stage + " 大存档可能需要较长时间，暂时不要关闭或重启酒馆。"))) : null,
					error || state?.phase === "failed" ? h("div", { className: "dsh-card-error", role: "alert" }, error || state.error) : null,
					state?.sessions?.warning && state.phase !== "failed" ? h("div", { className: "dsh-tavern-status-empty", role: "note" }, state.sessions.warning) : null,
					sessionNotReady ? h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("playControls.e03ab405") ?? "这局的旧会话日志暂时无法升级，原档已保留。请点「导出诊断文件」，把文件发给开发者（不含剧情正文）；修复发布后更新酒馆即可自动升级。想先接着玩，可以在左侧对话菜单「⋯」里用「存档救援」把剧情转到新对话。")) : null,
					sessionNotReady ? h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => downloadSessionDiagnostics({}, props.sessionId).catch(err => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.4641fdba", { p0: String(err.message || err) }) : ("导出诊断文件失败：" + String(err.message || err))))) }, (globalThis.__dshTavernT?.("playControls.0c0b3afa") ?? "导出诊断文件")) : null,
					!state ? h("button", { className: "dsh-tavern-btn", onClick: () => setRefresh(v => v + 1) }, (globalThis.__dshTavernT?.("playControls.5a26bf7a") ?? "重新检查存档迁移"))
						: h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || props.busy, onClick: migrate }, busy ? (globalThis.__dshTavernT?.("playControls.ce96a0d2") ?? "迁移中…") : state.phase === "failed" ? (globalThis.__dshTavernT?.("playControls.eb94d348") ?? "重试迁移") : (globalThis.__dshTavernT?.("playControls.a4dc7e35") ?? "迁移存档")),
					!busy && props.busy ? h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("playControls.5ac2d8d2") ?? "请等待本轮游玩和后台结算完成后再迁移。")) : null);
			}

			function TavernStatusPanel(props) {
				const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"));
				const [guideDraft, setGuideDraft] = React.useState("");
				const guideInputRef = React.useRef(null);
				const [guideBusy, setGuideBusy] = React.useState(false);
				const [guideNotice, setGuideNotice] = React.useState("");
				const [guideError, setGuideError] = usePersistentError("Guide");
				const [settlementRetryBusy, setSettlementRetryBusy] = React.useState(false);
				const [cardUpdateBusy, setCardUpdateBusy] = React.useState(false);
				const [cardUpdateError, setCardUpdateError] = React.useState("");
				const [resourceLinkBusy, setResourceLinkBusy] = React.useState(false);
				const [resourceLinkError, setResourceLinkError] = React.useState("");
				const [resourceBinding, setResourceBinding] = React.useState(null);
				const running = props.useSession(snapshot => snapshot.running);
				const latestMessageId = props.useChat(latestTavernAssistantMessageId);
				const liveState = useLiveTavernView(props.sessionId, String(running) + ":" + String(latestMessageId || ""));
				const view = liveState.view, loadState = liveState.phase;
				const missingCard = isMissingTavernCardError(liveState.error);
				const emptyView = ["no-session", "no-chat", "empty-view"].includes(liveState.error);
				const readFailed = loadState === "unavailable" && !emptyView;
				const latestDebugTurn = Number(Array.isArray(view?.debugTurns) && view.debugTurns[0]?.turn) || 0;
				React.useEffect(() => { setError(missingCard || emptyView ? "" : (liveState.error || "")); }, [liveState.error, missingCard, emptyView]);
				React.useEffect(() => {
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
					const onData = event => { if (tavernDataChangeAffects(event, ["worldbooks", "cards"])) refreshBinding(); };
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
					} catch (err) { setResourceLinkError(String(err?.message || err)); }
					finally { setResourceLinkBusy(false); }
				}
				async function runGuide(job) {
					setGuideBusy(true); setGuideError("");
					try { await job(); }
					catch (err) { setGuideError(String(err?.message || err)); }
					finally { setGuideBusy(false); }
				}
				const addGuide = () => {
					const text = guideDraft.trim();
					if (!text) return;
					return runGuide(async () => { await rpc("addGuide", { text }, props.sessionId); liveTavernView.invalidate(props.sessionId); setGuideDraft(""); });
				};
				async function saveGuideLibrary() {
					if (guideBusy || !(view.guides || []).length) return;
					const name = await askTavernText({ title: (globalThis.__dshTavernT?.("playControls.9350d7a0") ?? "Guide 方案名称"), initialValue: (globalThis.__dshTavernT?.("playControls.f3a934a9") ?? "本局 Guide"), maxLength: 80 });
					if (!name) return;
					setGuideNotice("");
					await runGuide(async () => {
						await rpc("saveGuideLibrary", { name }, props.sessionId);
						notifyTavernDataChanged(["guide-library"], "guide-library");
						setGuideNotice((globalThis.__dshTavernT?.("playControls.b4a13eae") ?? "已保存到Guide 库，本局 Guide保持不变。"));
					});
				}
				const removeGuide = (guide, index) => runGuide(async () => {
					await rpc("deleteGuide", guide.id ? { id: guide.id } : { index, expected: guide }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
				});
				async function applyUpdatedCard() {
					if (cardUpdateBusy || !view?.cardUpdate || view.cardUpdate.error) return;
					setCardUpdateBusy(true); setCardUpdateError("");
					try { await rpc("applyUpdatedCard", { digest: view.cardUpdate.digest }, props.sessionId); liveTavernView.invalidate(props.sessionId); }
					catch (err) { setCardUpdateError(String(err.message || err)); }
					finally { setCardUpdateBusy(false); }
				}
				async function retrySettlement() {
					if (!view || settlementRetryBusy) return;
					setSettlementRetryBusy(true);
					try { await rpc("retrySettlement", { turn: view.settlementTurn }, props.sessionId); liveTavernView.invalidate(props.sessionId); }
					catch (retryError) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.8afe63b9") ?? "重试后台结算"), retryError); }
					finally { setSettlementRetryBusy(false); }
				}
				if (!view) return h("aside", { className: "dsh-tavern-status dsh-tavern-status-dashboard" },
					h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("playControls.f90aa1fc") ?? "状态栏"))),
					h("div", { className: "dsh-tavern-status-body" },
						h("div", { className: "dsh-tavern-status-empty" }, missingCard ? (globalThis.__dshTavernT?.("playControls.53ee2473") ?? "人物卡已删除，酒馆状态不可用；已有对话仍可查看。") : loadState === "retrying" ? (globalThis.__dshTavernT?.("playControls.999dd6a4") ?? "正在重新连接酒馆状态…") : readFailed ? playerErrorText(liveState.error, { fallback: (globalThis.__dshTavernT?.("playControls.1390e305") ?? "酒馆状态读取失败，已停止自动重试。") }) : (error || (loadState === "loading" ? (globalThis.__dshTavernT?.("playControls.634abc5f") ?? "正在加载酒馆状态…") : (globalThis.__dshTavernT?.("playControls.80db3141") ?? "选择人物卡后，这里会显示持续状态。")))),
						readFailed ? h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => liveTavernView.invalidate(props.sessionId) }, (globalThis.__dshTavernT?.("common.5982c44c") ?? "重新加载")) : null));
				if (view.mode === "card") return null;
				return h(StatusPanelView, { view, running, props, guideDraft, setGuideDraft, guideBusy, guideError, guideInputRef, guideNotice, saveGuideLibrary, resourceLinkBusy, currentResourceBinding, noWorldBook, unavailableWorldBook, resourceLinkError, openWorldBookDetail, addGuide, removeGuide, cardUpdateBusy, cardUpdateError, applyUpdatedCard, settlementRetryBusy, retrySettlement, latestDebugTurn });
			}

			// @include status-panel.js
			// @include gal-choices.js

			const TAVERN_CARD_APP_IDLE = Object.freeze({ visible: false, attached: false, recovering: false, expanded: false });

			function TavernCardAppDock(props) {
				const slotRef = React.useRef(null), controllerRef = React.useRef(null), activeRef = React.useRef(props.active !== false);
				activeRef.current = props.active !== false;
				const [presence, setPresence] = React.useState(TAVERN_CARD_APP_IDLE);
				React.useEffect(() => {
					setPresence(TAVERN_CARD_APP_IDLE);
					if (!slotRef.current) return;
					const presenceStore = createTavernCardAppPresence({ onChange: setPresence });
					const controller = createTavernCardAppDock({ document, slot: slotRef.current, sessionId: props.sessionId, active: activeRef.current, onChange: presenceStore.change });
					controllerRef.current = controller;
					return () => { controllerRef.current = null; controller.dispose(); presenceStore.dispose(); };
				}, [props.sessionId]);
				React.useEffect(() => { controllerRef.current?.setActive?.(props.active !== false); }, [props.active]);
				return h("section", { className: "dsh-tavern-status-section dsh-tavern-card-app-section", hidden: !presence.visible },
					h("div", { className: "dsh-tavern-card-app-head" },
						h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("playControls.91578541") ?? "人物卡应用")),
						h("div", { className: "dsh-tavern-card-app-actions" },
							presence.attached ? h("button", { type: "button", className: "dsh-tavern-btn", title: (globalThis.__dshTavernT?.("playControls.d45bb539") ?? "刷新手机界面"), onClick: () => controllerRef.current?.trigger((globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")) }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")) : null,
							h("button", { type: "button", className: "dsh-tavern-btn", disabled: !presence.attached, onClick: () => controllerRef.current?.toggle() }, presence.attached ? (presence.expanded ? (globalThis.__dshTavernT?.("playControls.5b21c738") ?? "收起手机") : (globalThis.__dshTavernT?.("playControls.7e7ba034") ?? "打开手机")) : (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…")))),
					presence.recovering ? h("div", { className: "dsh-tavern-card-app-recovering", role: "status" }, (globalThis.__dshTavernT?.("playControls.4a778822") ?? "正在恢复人物卡应用…")) : null,
					h("div", { ref: slotRef, className: "dsh-tavern-card-app-slot", "data-collapsed": presence.attached && !presence.expanded ? "true" : undefined }));
			}

			function TavernStatusTab(props) {
				const binding = useExternalSelect(props.sessions.list, () => props.sessions.binding(props.sessionId));
				const activeSessionId = useExternalSelect(props.sessions.list, () => String(tavernMainSessionId(props.sessions) || ""));
				const active = !activeSessionId || activeSessionId === String(props.sessionId || "");
				if (!binding) return h("aside", { className: "dsh-tavern-status" },
					h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"))),
					h("div", { className: "dsh-tavern-status-body" }, h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("playControls.4497e52d") ?? "正在连接当前会话…"))));
				const chat = resolveConversationChatBinding(props.uiConversation, binding);
				return h(TavernStatusPanel, {
					sessionId: props.sessionId, active,
					useSession: selector => useExternalSelect(binding.session, selector),
					useChat: selector => useExternalSelect(chat, selector),
					executeSlash: props.executeSlash, openStyleTab: props.openStyleTab
				});
			}

			let regenHostSessions = null;
			const notifyRegenerating = createTavernRegenerationViewRefresher({
				liveTavernView,
				getSessions: () => regenHostSessions,
				storyChanged: id => {
					if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: id } }));
				}
			});
			const interactions = createPlayInteractionFlow({
				rpc, coordinationView, coordination: tavernCoordination,
				applyBodyResult: (sessionId, view, tail) => applyBodyRegenerationResult({ liveTavernView, historyProjection, sessionId, view, tail }),
				reportError: (source, error) => tavernErrorHub.report(source, error),
				notifyRegenerating, candidateErrorDismissed,
				candidateErrorText: error => playerErrorText(error || (globalThis.__dshTavernT?.("playControls.bf80aaff") ?? "候选生成未完成"), { fallback: (globalThis.__dshTavernT?.("playControls.bf80aaff") ?? "候选生成未完成") }),
				bodyErrorText: error => playerErrorText(error, { fallback: (globalThis.__dshTavernT?.("playControls.a4c45e96") ?? "重新生成没有完成") }), timers: window
			});
			const setCandidatePanel = interactions.candidates.set;
			const setCandidateGuidePanel = interactions.guide.set;
			const setRegenPanel = interactions.regeneration.set;
			const { submitCandidateTask, submitBodyRegeneration } = interactions;
			const useInteractionPanel = store => React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
			const useCandidatePanel = () => useInteractionPanel(interactions.candidates);
			const useCandidateGuidePanel = () => useInteractionPanel(interactions.guide);
			const useRegenPanel = () => useInteractionPanel(interactions.regeneration);
			function useCandidateRound(sessionId, messageId, running, coordinationView) {
				const task = coordinationView?.task;
				const currentTask = task?.kind === "candidate" && task.input && String(task.input.messageId || "") === String(messageId || "") ? task : null;
				const storageRevision = coordinationView?.storageRevision || 0;
				React.useEffect(() => {
					const controller = new AbortController();
					void interactions.syncCandidateRound({ sessionId, messageId, running, task: currentTask }, controller.signal);
					return () => controller.abort();
				}, [sessionId, messageId, running, currentTask, storageRevision]);
				return currentTask;
			}
			const CANDIDATE_ERROR_DISMISSED_KEY = "dsh-tavern:candidate-error-dismissed";
			function dismissCandidateError(panel) {
				if (panel?.taskKey) { try { window.sessionStorage.setItem(CANDIDATE_ERROR_DISMISSED_KEY, panel.taskKey); } catch (_) {} }
				setCandidatePanel(null);
			}
			function candidateErrorDismissed(taskKey) {
				try { return window.sessionStorage.getItem(CANDIDATE_ERROR_DISMISSED_KEY) === taskKey; } catch (_) { return false; }
			}

        // @include gal-regenerate.js

		// @include features/send-long-press.js

		async function withdrawFailedTavernTurn(sessionId, inputActions, currentDraft) {
			const result = await rpc("rollbackTurn", { expectedTurn: null }, sessionId) || {};
			historyProjection.rolledBack(sessionId, result.view);
			window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId } }));
			setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
			const text = String(result.view?.clearedInput || "");
			if (text.trim() !== "") {
				const current = String(currentDraft || "");
				if (current.trim() === "" || current === text) inputActions.setDraft(text);
				else if (await askTavernConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.dc6ddbed", { p0: text }) : ("输入框里已有新的内容。要用撤回的原输入替换它吗？\n\n原输入：" + text)), { confirmText: (globalThis.__dshTavernT?.("common.855241c2") ?? "替换"), cancelText: (globalThis.__dshTavernT?.("playControls.5b3aeac6") ?? "保留新内容") })) inputActions.setDraft(text);
			}
			return result;
		}

		// Any problem in a game opens the debugging Agent in the card workbench with this game attached.
		function TavernDebugButton(props) {
			const [busy, setBusy] = React.useState(false);
			const live = useLiveTavernView(props.sessionId, "debug");
			const turn = Number(props.turn) || Number(live.view?.debugTurns?.[0]?.turn) || 1;
			async function open() {
				if (busy) return;
				setBusy(true);
				try { await openPlayChatDebugWorkspace(props.sessionId, turn); }
				catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent"), error); }
				finally { setBusy(false); }
			}
			return React.createElement("button", {
				type: "button", role: props.role, className: props.className, disabled: busy, onClick: open,
				title: (globalThis.__dshTavernT?.("playControls.ddf8799b") ?? "卡不能玩、显示异常、太卡太慢，或有疑问：在卡片工作台打开调试 Agent，并附上这一局的记录")
			}, busy ? (globalThis.__dshTavernT?.("playControls.a27ca21a") ?? "正在打开调试 Agent…") : (props.label || (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent")));
		}

		function CandidateAction(props) {
			const [busy, setBusy] = React.useState(false);
			const candidatePanelState = useCandidatePanel();
			const regenPanelState = useRegenPanel();
			const sessionMode = useTavernSessionMode(props.sessionId);
			const frontRunning = props.useSession(snapshot => snapshot.running === true);
			const submittingInput = useTavernPlayerInputSubmitting(props);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const stateKey = String(frontRunning) + ":" + String(latestMessageId || "");
			const rollbackViewState = useLiveTavernView(props.sessionId, stateKey);
			const activityState = useTavernCoordination(props.sessionId, stateKey);
			const activity = describeTavernActivity(activityState.view?.activity);
			const settlementActive = activity.role === "settlement" && activity.busy === true;
			const scrollbackView = rollbackViewState.view;
			const viewReady = Boolean(scrollbackView);
			const emptyReason = viewReady ? "" : String(rollbackViewState.error || "");
			const regenerable = viewReady ? (scrollbackView.canRegenerate ?? scrollbackView.canRollback) : undefined;
			const viewHasBody = viewReady && (Boolean(scrollbackView.latestAssistantMessageId) || Number(scrollbackView.latestAssistantTurn) > 1);
			const canRollback = viewReady && (regenerable === true || (regenerable === undefined && viewHasBody));
			const canRecoverFailedInput = !frontRunning && !submittingInput && scrollbackView?.failedTailTurn != null;
			const compacting = scrollbackView?.contextCompaction?.operation?.status === "running";
			React.useEffect(() => {
				if (!compacting) return;
				const refresh = () => { liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); };
				const stopWatch = watchTavernState(props.sessionId, refresh), stopPoll = pollTaskWhile(refresh);
				return () => {
					stopWatch(); stopPoll();
					const panel = interactions.candidates.getSnapshot();
					if (panel && panel.sessionId === props.sessionId && panel.phase === "error" && /压缩/.test(String(panel.error || ""))) setCandidatePanel(null);
				};
			}, [compacting, props.sessionId]);
			const taskForMessage = useCandidateRound(props.sessionId, props.messageId, frontRunning, activityState.view);
			const taskBusy = Boolean(taskForMessage?.busy);
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			const healTries = React.useRef({ key: "", count: 0 });
			React.useEffect(() => {
				if (canRollback || frontRunning || compacting || regenBusy || activity.busy || !latestMessageId) {
					healTries.current = { key: "", count: 0 };
					return;
				}
				const key = String(props.sessionId) + ":" + String(latestMessageId);
				if (healTries.current.key !== key) healTries.current = { key, count: 0 };
				if (healTries.current.count >= 3) return;
				const timer = window.setTimeout(() => {
					healTries.current.count += 1;
					liveTavernView.invalidate(props.sessionId);
					tavernCoordination.invalidate(props.sessionId);
				}, 700 + healTries.current.count * 900);
				return () => window.clearTimeout(timer);
			}, [canRollback, frontRunning, compacting, regenBusy, activity.busy, props.sessionId, latestMessageId]);
			const [withdrawBusy, setWithdrawBusy] = React.useState(false);
			const draft = props.useInput(snapshot => snapshot.draft);
			const reconciledActivityRef = React.useRef("");
			React.useEffect(() => {
				if (!activityState.view || activity.busy) return;
				const revision = activity.phase + ":" + String(activityState.view.updatedAt || 0);
				if (reconciledActivityRef.current === revision) return;
				reconciledActivityRef.current = revision;
				liveTavernView.invalidate(props.sessionId);
			}, [props.sessionId, activity.phase, activity.busy, activityState.view?.updatedAt]);
			const generateLockRef = React.useRef(false);
			const currentPanel = candidatePanelForRound(candidatePanelState, props.sessionId, props.messageId, frontRunning);
			const choiceBusy = busy || taskBusy || currentPanel?.phase === "loading";
			const hasReadyPanel = currentPanel?.phase === "ready";
			const candidateHealTries = React.useRef(null);
			const candidateTaskTerminal = taskForMessage?.terminal === true;
			React.useEffect(() => {
				if (props.only === "regen" || compacting || !(choiceBusy || activity.busy || settlementActive) || !props.sessionId) return;
				return pollTaskWhile(() => tavernCoordination.invalidate(props.sessionId), { visibleMs: 3000 });
			}, [props.only, compacting, choiceBusy, activity.busy, settlementActive, props.sessionId]);
			React.useEffect(() => {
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
					timer = window.setTimeout(() => { timer = 0; round.count += 1; tavernCoordination.invalidate(sessionId); schedule(); }, round.count === 0 ? 3500 : 4000);
				}
				schedule();
				const onVisible = () => { if (document.visibilityState !== "hidden") tavernCoordination.invalidate(sessionId); };
				document.addEventListener("visibilitychange", onVisible);
				window.addEventListener("focus", onVisible);
				return () => {
					disposed = true;
					if (timer) window.clearTimeout(timer);
					document.removeEventListener("visibilitychange", onVisible);
					window.removeEventListener("focus", onVisible);
				};
			}, [props.only, frontRunning, hasReadyPanel, choiceBusy, activity.busy, settlementActive, compacting, props.sessionId, latestMessageId, candidateTaskTerminal]);
			async function generate() {
				if (generateLockRef.current || choiceBusy || activity.busy || settlementActive || regenBusy || compacting) return;
				generateLockRef.current = true; setBusy(true);
				try { await interactions.generateCandidates(props.sessionId, props.messageId, { expandOnReady: true }); }
				finally { generateLockRef.current = false; setBusy(false); liveTavernView.invalidate(props.sessionId); }
			}
			function openRegeneration(event) {
				if (!canRollback || frontRunning || (activity.busy && !settlementActive) || regenBusy) return;
				const tail = event?.currentTarget?.closest('[data-chat-flow-kind="turn-tail"]') || null;
				setCandidatePanel(null);
				setRegenPanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "input", guidance: "", text: "", error: "", tail });
			}
			async function withdrawFailed() {
				if (!canRecoverFailedInput || withdrawBusy) return;
				setWithdrawBusy(true);
				try { await withdrawFailedTavernTurn(props.sessionId, props.inputActions, draft); }
				catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入"), err); }
				finally { setWithdrawBusy(false); notifyTavernDataChanged(["sessions"], "play-controls"); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			const h = React.createElement;
			const isScript = sessionMode === "script";
			if (!isPlayMode(sessionMode)) return null;
			const openablePanel = !props.only && hasReadyPanel && currentPanel.expanded !== true && Array.isArray(currentPanel.choices) && currentPanel.choices.length > 0 ? currentPanel : null;
			const choicesBusyFlag = choiceBusy || activity.busy || settlementActive;
			return h(React.Fragment, null,
				openablePanel ? h("button", { className: "dsh-tavern-choice-trigger dsh-tavern-candidate-entry", "data-fork-action": "open-choices", title: (globalThis.__dshTavernT?.("playControls.ffe799c2") ?? "展开接下来的行动"), "aria-label": (globalThis.__dshTavernT?.("playControls.ffe799c2") ?? "展开接下来的行动"), onClick: () => setCandidatePanel({ ...openablePanel, expanded: true }) }, (globalThis.__dshTavernT?.("playControls.01979cf3") ?? "行动 ⌃")) : null,
				props.only === "regen" ? null : h("button", {
					className: "dsh-tavern-choice-trigger", "data-fork-action": hasReadyPanel ? "choices-again" : "choices",
					"data-busy": choicesBusyFlag || undefined, "aria-busy": choicesBusyFlag || undefined,
					disabled: choicesBusyFlag || regenBusy || compacting,
					title: compacting ? (globalThis.__dshTavernT?.("playControls.6c486952") ?? "正在压缩上下文，完成后可生成候选项") : choiceBusy ? (globalThis.__dshTavernT?.("common.9fea7c2d") ?? "正在生成候选项…") : settlementActive ? (globalThis.__dshTavernT?.("playControls.4d39af15") ?? "当前正文正在后台结算，请等待完成") : activity.busy ? activity.blockReason : hasReadyPanel ? (globalThis.__dshTavernT?.("playControls.63329147") ?? "重新生成候选项（可先填写意见）") : isScript ? (globalThis.__dshTavernT?.("playControls.770f0e31") ?? "手动生成候选项；由于跟随剧本，只有一个推荐候选项") : (globalThis.__dshTavernT?.("playControls.248b5f08") ?? "手动生成候选项"),
					onClick: () => {
						setRegenPanel(null);
						if (hasReadyPanel) {
							const previous = candidatePanelState;
							setCandidatePanel(null);
							setCandidateGuidePanel({ sessionId: props.sessionId, messageId: props.messageId, phase: "input", error: "", previous });
						} else { generate(); }
					}
				}, settlementActive ? (globalThis.__dshTavernT?.("common.a9df036b") ?? "后台结算中…") : activity.busy ? activity.label : choiceBusy ? (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…") : hasReadyPanel ? (globalThis.__dshTavernT?.("common.8e585d5d") ?? "重新生成候选项") : (globalThis.__dshTavernT?.("common.255b4811") ?? "生成候选项")),
				props.only !== "choices" ? h("button", {
					className: "dsh-tavern-choice-trigger", "data-fork-action": "regen",
					"aria-label": props.only === "regen" ? (globalThis.__dshTavernT?.("playControls.1a9a8448") ?? "重新生成这一轮正文") : undefined,
					"data-busy": regenBusy || undefined, "aria-busy": regenBusy || undefined,
					disabled: !canRollback || frontRunning || compacting || (activity.busy && !settlementActive) || regenBusy,
					title: regenBusy ? (globalThis.__dshTavernT?.("playControls.ce456c34") ?? "正在重新生成正文…") : compacting ? (globalThis.__dshTavernT?.("playControls.7a571c5c") ?? "正在压缩上下文，请稍候") : frontRunning ? (globalThis.__dshTavernT?.("playControls.b48c811e") ?? "这一轮还在收尾，结束后才能重新生成") : !viewReady && (emptyReason === "no-session" || emptyReason === "no-chat") ? (emptyReason === "no-chat" ? (globalThis.__dshTavernT?.("playControls.f3962c16") ?? "这一局的存档正在建立，稍候…") : (globalThis.__dshTavernT?.("playControls.27db8a29") ?? "这一局还没有开始：先选一张人物卡，或从游玩历史打开一局")) : !viewReady ? (globalThis.__dshTavernT?.("playControls.644e3568") ?? "正在读取这一局，稍候…") : !canRollback ? (globalThis.__dshTavernT?.("playControls.7e20e008") ?? "还没有可重新生成的正文：先发送一条消息，或等这一轮写完") : settlementActive ? (globalThis.__dshTavernT?.("playControls.e0f0ceab") ?? "重新生成将取消当前正文的后台结算") : activity.busy ? activity.blockReason : (globalThis.__dshTavernT?.("playControls.145cf6ac") ?? "可选择填写意见，再重新生成并替换当前正文"),
					onClick: openRegeneration
				}, regenBusy ? (globalThis.__dshTavernT?.("playControls.067a6fe6") ?? "重生成中…") : (globalThis.__dshTavernT?.("common.b189b30d") ?? "重新生成正文")) : null,
				!props.only && canRecoverFailedInput ? h("button", { className: "dsh-tavern-choice-trigger dsh-tavern-withdraw-failed", disabled: withdrawBusy, title: (globalThis.__dshTavernT?.("playControls.841ffcab") ?? "清除这一轮：恢复到这一轮开始前，此前的剧情和变量不变，原输入放回输入框"), onClick: withdrawFailed }, withdrawBusy ? (globalThis.__dshTavernT?.("playControls.2bd35a55") ?? "撤回中…") : (globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入")) : null,
				!props.only && canRecoverFailedInput ? h(TavernDebugButton, { sessionId: props.sessionId, className: "dsh-tavern-choice-trigger", label: (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent") }) : null);
		}

		function TavernRollbackAction(props) {
			const [rolling, setRolling] = React.useState(false);
			const regenPanelState = useRegenPanel();
			const frontRunning = props.useSession(snapshot => snapshot.running === true);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const stateKey = "rollback:" + String(frontRunning) + ":" + String(latestMessageId || "");
			const rollbackViewState = useLiveTavernView(props.sessionId, stateKey);
			const activityState = useTavernCoordination(props.sessionId, stateKey);
			const activity = describeTavernActivity(activityState.view?.activity);
			const settlementActive = activity.role === "settlement" && activity.busy === true;
			const view = rollbackViewState.view;
			const canRollback = view?.canRollback === true;
			const clearIncomplete = view?.canClearIncompleteReply === true;
			const regenBusy = regenPanelState !== null && regenPanelState.sessionId === props.sessionId && regenPanelState.phase === "loading";
			const targetTurn = Number(view?.rollbackTargetTurn) || 0;
			const targetRound = tavernRoundOrdinal(view, targetTurn);
			const targetLabel = targetRound > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.c1837186", { p0: targetRound }) : ("回退第 " + targetRound + " 轮")) : (globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮");
			const blocked = rolling || frontRunning || regenBusy || activity.busy || settlementActive;
			async function rollback() {
				if (!canRollback || blocked) return;
				setRolling(true);
				try {
					const result = clearIncomplete
						? await rpc("clearLatestReply", { chatId: view.chatId, expectedTarget: view.clearIncompleteReplyTarget ?? undefined }, props.sessionId)
						: await rpc("rollbackTurn", { expectedTurn: targetTurn }, props.sessionId);
					liveTavernView.setView(props.sessionId, result?.view);
					if (!clearIncomplete || result?.cleared) historyProjection.rolledBack(props.sessionId, result?.view);
					setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
					notifyTavernDataChanged(["sessions"], "play-controls");
					if (result?.view?.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
				} catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮"), err); }
				finally { setRolling(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			if (!canRollback) {
				const reason = blocked && !rolling ? (globalThis.__dshTavernT?.("playControls.e4a025ae") ?? "正在生成或后台处理中，完成或停止后才能回退") : view?.rollbackUnavailableReason;
				return reason ? React.createElement("button", { type: "button", role: "menuitem", disabled: true, className: "dsh-tavern-menu-unavailable", title: reason },
					React.createElement("span", null, (globalThis.__dshTavernT?.("playControls.372f8d76") ?? "回退本轮")),
					React.createElement("small", null, reason.includes("没有可回退") ? (globalThis.__dshTavernT?.("playControls.beb0487e") ?? "暂无可回退轮次") : reason)) : null;
			}
			return React.createElement("button", {
				className: "danger", role: "menuitem", disabled: blocked, onClick: rollback,
				title: blocked ? (globalThis.__dshTavernT?.("playControls.168196b4") ?? "请等待当前生成或后台处理完成后再回退") : clearIncomplete ? (globalThis.__dshTavernT?.("playControls.4d11ffcb") ?? "清除未完成回复，保留已完成剧情") : (globalThis.__dshTavernT?.("playControls.492a9fb4") ?? "删除最近一次用户输入和这段 LLM 输出")
			}, rolling ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : clearIncomplete ? (globalThis.__dshTavernT?.("playControls.fff156a3") ?? "清除未完成回复") : targetLabel);
		}

		function TavernUndoRollbackAction(props) {
			const [busy, setBusy] = React.useState(false);
			const running = props.useSession(state => state.running === true);
			const live = useLiveTavernView(props.sessionId, "undo:" + String(running));
			const turn = Number(live.view?.undoRollbackTurn) || 0;
			const order = live.view?.displayRoundOrder;
			const round = tavernRoundOrdinal(live.view, turn, Array.isArray(order) ? order.length + 1 : turn);
			if (!turn) return null;
			async function undo() {
				if (busy || running) return;
				setBusy(true);
				try {
					const result = await rpc("undoRollbackTurn", {}, props.sessionId);
					liveTavernView.setView(props.sessionId, result?.view);
					historyProjection.restored(props.sessionId, result?.view);
					setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
					notifyTavernDataChanged(["sessions"], "play-controls");
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.08fd7662") ?? "撤销回退"), error); }
				finally { setBusy(false); liveTavernView.invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }
			}
			return React.createElement("button", {
				role: "menuitem", disabled: busy || running, onClick: undo,
				title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.d9aeca14", { p0: round }) : ("恢复第 " + round + " 轮正文和状态；新的操作会使此恢复点失效"))
			}, busy ? (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.4ced201e", { p0: round }) : ("撤销回退（恢复第 " + round + " 轮）")));
		}

		function TavernRollbackToAction(props) {
			const messageId = String(props.messageId || "");
			const view = useScopedLiveTavernView(props.sessionId, "rollback-to:" + messageId, [["mode"], ["canRollback"], ["rollbackTargetTurn"], ["displayRoundOrder"], ["forkTurnsByMessageId", messageId]]).view;
			const turn = Number(view?.forkTurnsByMessageId?.[messageId]) || 0;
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
				try {
					const result = await rpc("rollbackToTurn", messageUid ? { turn, messageUid } : { turn }, sessionId);
					liveTavernView.setView(sessionId, result?.view);
					historyProjection.rolledBack(sessionId, result?.view);
					setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
					notifyTavernDataChanged(["sessions"], "play-controls");
					if (result?.view?.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.d1b8a450") ?? "回退到这一轮"), error); }
				finally { setBusy(false); liveTavernView.invalidate(sessionId); tavernCoordination.invalidate(sessionId); }
			}
			const label = busy ? (globalThis.__dshTavernT?.("playControls.fc006e6f") ?? "正在回退…") : (globalThis.__dshTavernT?.("playControls.d1b8a450") ?? "回退到这一轮");
			return React.createElement(DshUi.Tooltip, { label, side: "bottom" },
				React.createElement("button", { type: "button", className: "dsh-tavern-message-fork dsh-tavern-message-rollback", "aria-label": label, disabled: busy || running, onClick: rollbackTo },
					React.createElement("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
						React.createElement("path", { d: "M5 5v14" }), React.createElement("path", { d: "M19 12H9m4-5-5 5 5 5" }))));
		}

		const bodyEditPanel = { value: null, listeners: new Set() };
		function setBodyEditPanel(value) { bodyEditPanel.value = value; bodyEditPanel.listeners.forEach(listener => listener(value)); }
		function useBodyEditPanel() {
			const [value, setValue] = React.useState(bodyEditPanel.value);
			React.useEffect(() => { bodyEditPanel.listeners.add(setValue); return () => bodyEditPanel.listeners.delete(setValue); }, []);
			return value;
		}
		function TavernEditBodyAction(props) {
			const [busy, setBusy] = React.useState(false);
			const running = props.useSession(snapshot => snapshot.running === true);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const live = useLiveTavernView(props.sessionId, "edit:" + String(running) + ":" + String(latestMessageId));
			async function openEditor() {
				setBusy(true);
				try {
					const result = await rpc("getBodyEdit", props.messageId ? { replyMessageId: props.messageId } : {}, props.sessionId);
					setRegenPanel(null); setCandidatePanel(null); setCandidateGuidePanel(null);
					setBodyEditPanel({ sessionId: props.sessionId, edit: result.edit, texts: result.edit.parts.filter(part => part.kind === "text").map(part => part.text), busy: false, queued: false, error: "" });
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"), error); }
				finally { setBusy(false); }
			}
			if (!props.messageId && (!live.view || !(live.view.canEditBody ?? live.view.canRollback))) return null;
			return React.createElement("button", { role: "menuitem", disabled: busy, onClick: openEditor }, busy ? (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"));
		}
		function BodyEditPanel(props) {
			const panel = useBodyEditPanel();
			const running = props.useSession(snapshot => snapshot.running === true);
			const h = React.createElement;
			React.useEffect(() => {
				const open = event => {
					const detail = event?.detail || {};
					if (!detail.edit || detail.sessionId !== props.sessionId) return;
					setBodyEditPanel({ sessionId: detail.sessionId, edit: detail.edit, texts: Array.isArray(detail.texts) ? detail.texts : [], busy: false, queued: false, error: "" });
				};
				window.addEventListener("dsh-tavern-open-body-edit", open);
				return () => window.removeEventListener("dsh-tavern-open-body-edit", open);
			}, [props.sessionId]);
			if (!panel || panel.sessionId !== props.sessionId) return null;
			const label = panel.edit.role === "user" ? (globalThis.__dshTavernT?.("common.295f07f9") ?? "编辑这条输入") : (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文");
			const failed = panel.edit.failed === true;
			async function save() {
				setBodyEditPanel({ ...panel, busy: true, error: "" });
				try {
					let edit = panel.edit, result;
					for (let attempt = 0; ; attempt++) {
						try {
							result = await rpc("saveBodyEdit", { token: edit.token, role: edit.role, index: edit.index, turn: edit.turn, seq: edit.seq, messageIndex: edit.messageIndex, revision: edit.revision, messageUid: edit.messageUid, texts: panel.texts }, props.sessionId);
							break;
						} catch (error) {
							const storyRetry = Number.isSafeInteger(edit.messageIndex);
							const nativeUserRetry = edit.role === "user" && Number.isSafeInteger(Number(edit.turn)) && Number(edit.turn) > 0;
							if (attempt > 0 || (!storyRetry && !nativeUserRetry) || !/正文或会话已变化|输入或会话已变化|剧情已变化/.test(String(error?.message || error))) throw error;
							let refreshed;
							if (storyRetry) {
								const latest = await rpc("getStoryTranscript", { sessionId: props.sessionId }, props.sessionId);
								const revision = Number(latest?.revision !== undefined ? latest.revision : latest?.storyTranscript?.revision);
								if (!Number.isSafeInteger(revision) || revision < 0) throw error;
								refreshed = await rpc("getBodyEdit", { role: edit.role, messageIndex: edit.messageIndex, revision: revision, messageUid: edit.messageUid }, props.sessionId);
							} else {
								refreshed = await rpc("getBodyEdit", { role: "user", turn: edit.turn, seq: edit.seq }, props.sessionId);
							}
							if (!refreshed?.edit || JSON.stringify(refreshed.edit.parts) !== JSON.stringify(panel.edit.parts)) throw error;
							if (edit.messageUid && refreshed.edit.messageUid !== edit.messageUid) throw error;
							if (!storyRetry && (Number(refreshed.edit.turn) !== Number(edit.turn) || Number(refreshed.edit.seq) !== Number(edit.seq))) throw error;
							edit = refreshed.edit;
						}
					}
					if (result?.queued === true) {
						setBodyEditPanel({ ...panel, busy: false, queued: true, error: "" });
						liveTavernView.invalidate(props.sessionId);
						tavernCoordination.invalidate(props.sessionId);
						return;
					}
					if (typeof result?.composerText === "string") {
						if (result.view) liveTavernView.setView(props.sessionId, result.view);
						notifyTavernDataChanged(["sessions"], "play-controls");
						tavernCoordination.invalidate(props.sessionId);
						setBodyEditPanel(null);
						window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: props.sessionId } }));
						if (result.composerText.trim() !== "") props.inputActions?.setDraft?.(result.composerText);
						return;
					}
					const before = panel.edit.parts.filter(part => part.kind === "text").map(part => part.text).join("\n");
					const editChars = tavernPlayEvents.editChars(before, panel.texts.join("\n"));
					if (editChars) tavernPlayEvents.emit(panel.edit.role === "user" ? "input_rewrite" : "ai_edit", props.sessionId, { editChars });
					liveTavernView.setView(props.sessionId, result.view);
					notifyTavernDataChanged(["sessions"], "play-controls");
					tavernCoordination.invalidate(props.sessionId);
					window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId: props.sessionId } }));
					setBodyEditPanel(null);
				} catch (error) { setBodyEditPanel({ ...panel, busy: false, error: String(error.message || error) }); }
			}
			let textIndex = 0;
			return h("div", { className: "dsh-tavern-question fork-body-edit", role: "region", "aria-label": label },
				h("div", { className: "dsh-tavern-question-head" }, h("span", null, label)),
				panel.queued === true ? h("div", { className: "dsh-tavern-question-sub", role: "status" }, (globalThis.__dshTavernT?.("playControls.3ea0ec89") ?? "已排队：这一轮生成结束后自动应用，不用再点保存。"))
					: panel.edit.role === "user" ? h("div", { className: "dsh-tavern-question-sub" }, failed
						? (globalThis.__dshTavernT?.("playControls.e19a573b") ?? "这是失败轮的输入。保存只改文字，不会自动重试；要按新文字重发，先点「撤回这条输入」把它放回输入框，再发送。")
						: running ? (globalThis.__dshTavernT?.("playControls.1dcb127f") ?? "正在生成：保存会等这一轮结束后生效；需要新回复时再点「重新生成正文」。")
							: (globalThis.__dshTavernT?.("playControls.9417f1e4") ?? "只改这一条输入，不会自动重写已生成的回复；需要新回复时保存后再点「重新生成正文」。")) : null,
				panel.error ? h("div", { className: "dsh-tavern-choice-error", role: "alert" }, panel.error) : null,
				h("div", { style: { maxHeight: "50vh", overflowY: "auto" } }, panel.edit.parts.map((part, index) => {
					if (part.kind === "html") return h("div", { key: index, className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("playControls.6870c2e7") ?? "HTML 内容保持原样"));
					if (part.kind !== "text") return null;
					const current = textIndex++;
					return h("textarea", {
						key: index, className: "dsh-tavern-regen-input",
						"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.9cd9b9a4", { p0: current + 1 }) : ("正文文本 " + (current + 1))),
						rows: Math.min(60, Math.max(3, panel.texts[current].split("\n").length)), value: panel.texts[current], disabled: panel.busy,
						onChange: event => { const texts = panel.texts.slice(); texts[current] = event.target.value; setBodyEditPanel({ ...panel, texts, queued: false }); }
					});
				})),
				h("div", { className: "dsh-tavern-question-foot" },
					h("button", { className: "dsh-tavern-question-primary", disabled: panel.busy, onClick: save }, panel.queued === true ? (globalThis.__dshTavernT?.("playControls.8beb7754") ?? "重新排队") : panel.busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存")),
					h("button", { className: "dsh-tavern-question-free", disabled: panel.busy, onClick: () => setBodyEditPanel(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))));
		}

		// @include modules/background-wait.js

		function TavernStopBackgroundAction(props) {
			const [busy, setBusy] = React.useState(false);
			const current = useTavernCoordination(props.sessionId).view?.activity;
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

		function TavernPluginTasks(props) {
			const h = React.createElement;
			const [tasks, setTasks] = React.useState(null), [starting, setStarting] = React.useState(""), [error, setError] = React.useState("");
			const running = Boolean(props.activity?.busy && props.activity.role === "plugin-task");
			const load = React.useCallback(async () => {
				try { setTasks((await rpc("listGamePlugins", {}, props.sessionId)).plugins?.tasks || null); } catch (_) {}
			}, [props.sessionId]);
			React.useEffect(() => { void load(); }, [load, running]);
			React.useEffect(() => {
				if (!running) return;
				const refresh = () => { liveTavernView.invalidate(props.sessionId); void load(); };
				const stopWatch = watchTavernState(props.sessionId, refresh), stopPoll = pollTaskWhile(refresh);
				return () => { stopWatch(); stopPoll(); };
			}, [props.sessionId, running, load]);
			if (!tasks?.manual.length) return null;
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
				h("div", { className: "dsh-tavern-plugin-tasks" }, tasks.manual.map(task => h("button", {
					key: task.key, type: "button", className: "dsh-tavern-btn",
					title: task.description || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: task.plugin }) : ("插件 " + task.plugin)),
					disabled: props.busy || running || Boolean(starting), onClick: () => void run(task)
				}, starting === task.key ? (globalThis.__dshTavernT?.("playControls.9374250c") ?? "启动中…") : task.title))),
				error ? h("div", { className: "dsh-card-error", role: "alert" }, error) : null);
		}

		function TavernMoreActions(props) {
			const [open, setOpen] = React.useState(false), [placement, setPlacement] = React.useState(null);
			const root = React.useRef(null), trigger = React.useRef(null), menuRef = React.useRef(null), portalRef = React.useRef(null);
			function closeMenu() {
				if (menuRef.current?.contains(document.activeElement)) trigger.current?.focus();
				setOpen(false);
			}
			function menuKeys(event) {
				if (event.key === "Tab") { closeMenu(); return; }
				if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
				event.preventDefault();
				const items = Array.from(menuRef.current.querySelectorAll("button:not(:disabled)"));
				if (!items.length) return;
				const index = items.indexOf(document.activeElement);
				const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
				items[next].focus();
			}
			React.useLayoutEffect(() => {
				if (!open) { setPlacement(null); return; }
				const schemeRoot = trigger.current?.closest("[data-dsh-card-stage-scheme]");
				const syncScheme = () => {
					if (!portalRef.current) return;
					const scheme = schemeRoot?.getAttribute("data-dsh-card-stage-scheme");
					if (scheme) portalRef.current.setAttribute("data-dsh-card-stage-scheme", scheme);
					else portalRef.current.removeAttribute("data-dsh-card-stage-scheme");
				};
				syncScheme();
				const observer = schemeRoot && typeof MutationObserver !== "undefined" ? new MutationObserver(syncScheme) : null;
				observer?.observe(schemeRoot, { attributes: true, attributeFilter: ["data-dsh-card-stage-scheme"] });
				const place = () => {
					const rect = trigger.current?.getBoundingClientRect();
					if (!rect) return;
					const width = document.documentElement.clientWidth || window.innerWidth;
					const menuWidth = menuRef.current?.getBoundingClientRect().width || 0;
					setPlacement({
						position: "fixed", top: "auto", right: "auto", zIndex: 60, overflowY: "auto",
						left: Math.max(8, Math.min(rect.right - menuWidth, width - menuWidth - 8)) + "px",
						bottom: (window.innerHeight - rect.top + 6) + "px",
						maxHeight: Math.max(120, rect.top - 12) + "px"
					});
				};
				place();
				menuRef.current?.querySelector("button:not(:disabled)")?.focus();
				window.addEventListener("resize", place);
				window.visualViewport?.addEventListener("resize", place);
				return () => { observer?.disconnect(); window.removeEventListener("resize", place); window.visualViewport?.removeEventListener("resize", place); };
			}, [open]);
			React.useEffect(() => {
				if (!open) return;
				const closeOutside = event => { if (!root.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false); };
				const closeOnEscape = event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); closeMenu(); } };
				document.addEventListener("pointerdown", closeOutside, true);
				document.addEventListener("keydown", closeOnEscape);
				return () => { document.removeEventListener("pointerdown", closeOutside, true); document.removeEventListener("keydown", closeOnEscape); };
			}, [open]);
			const canPortal = typeof ReactDOM !== "undefined" && typeof ReactDOM?.createPortal === "function" && typeof document !== "undefined" && !!document.body;
			const menuContent = React.createElement("div", {
				ref: menuRef, className: "dsh-tavern-more-menu", role: open ? "menu" : undefined, hidden: !open,
				style: placement || undefined, onKeyDown: menuKeys,
				onClick: event => { if (event.target?.closest?.("button:not(:disabled)")) closeMenu(); }
			},
				React.createElement(TavernStopBackgroundAction, { ...props, inMenu: true }),
				React.createElement(TavernEditBodyAction, props),
				React.createElement(TavernRollbackAction, props),
				React.createElement(TavernUndoRollbackAction, props),
				React.createElement(TavernDebugButton, { sessionId: props.sessionId, role: "menuitem", label: (globalThis.__dshTavernT?.("playControls.c54cacc5") ?? "遇到问题？交给调试 Agent") }),
				React.createElement(TavernCompactionAction, { ...props, inMenu: true }));
			const renderedMenu = open && canPortal
				? ReactDOM.createPortal(React.createElement("div", { ref: portalRef, className: "dsh-tavern-more-actions", style: { position: "static" } }, menuContent), document.body)
				: (canPortal ? null : menuContent);
			return React.createElement("div", { className: "dsh-tavern-more-actions", ref: root },
				React.createElement("button", { ref: trigger, type: "button", className: "dsh-tavern-choice-trigger", "data-fork-action": "more", title: (globalThis.__dshTavernT?.("playControls.5e3c1e42") ?? "更多操作：编辑正文、回退、压缩上下文…"), "aria-haspopup": "menu", "aria-expanded": open, onClick: () => setOpen(v => !v) }, (globalThis.__dshTavernT?.("playControls.1d0df48b") ?? "更多 ▾")),
				renderedMenu);
		}

		// @include variable-receipt.js
		// @include turn-actions.js
		// @include phone-play.js

		function ChatJumpLatest() {
			const [box, setBox] = React.useState(null);
			const latest = useJumpLatest(box);
			const wrap = React.useCallback(node => { setBox(node?.closest?.("[data-conversation-scroll]") || null); }, []);
			return h("span", { ref: wrap, className: "fork-chat-jump-latest" },
				h(JumpLatest, { skin: "chat", away: latest.away, onJump: latest.jump, focusAfter: () => box?.querySelector("[data-composer-input]")?.focus({ preventScroll: true }) }));
		}

		function CandidateDockActions(props) {
			const address = props.sessions?.subagentAddress(props.sessionId);
			const ownerSessionId = address ? address.parentSessionId : props.sessionId;
			const sessionMode = useTavernSessionMode(ownerSessionId);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const running = props.useSession(snapshot => snapshot.running === true);
			const live = useLiveTavernView(ownerSessionId, String(running) + ":" + String(latestMessageId || ""));
			const compaction = useCompactionState(ownerSessionId, [["contextCompaction"]]);
			const mobileDockOpen = useMobileDockActionsOpen();
			const imageTurn = Number(live.view?.latestAssistantTurn) || 0;
			if (!sessionMode) return null;
			const toggleMobileDock = () => setMobileDockActionsOpen(!mobileDockOpen);
			const compacting = compaction.running;
			const compactionWarning = live.view?.contextCompaction?.warning;
			const compactionStatus = (compacting || compactionWarning) ? h("span", { role: "status", className: "dsh-tavern-settings-desc fork-compaction-status" },
				compacting ? (globalThis.__dshTavernT?.("playControls.ebc6b0d8") ?? "正在压缩前后台上下文…") : compactionWarning,
				!compacting && compactionWarning ? h("button", {
					type: "button", className: "fork-compaction-dismiss",
					"aria-label": (globalThis.__dshTavernT?.("playControls.c168c9f3") ?? "关闭这条提示"),
					title: (globalThis.__dshTavernT?.("playControls.c168c9f3") ?? "关闭这条提示"),
					onClick: () => rpc("dismissCompactionWarning", { sessionId: ownerSessionId }, ownerSessionId)
						.then(() => liveTavernView.invalidate(ownerSessionId), error => tavernErrorHub.report((globalThis.__dshTavernT?.("common.ea28ccdf") ?? "关闭压缩提示"), error))
				}, "×") : null) : null;
			if (address) return isPlayMode(sessionMode) ? h(React.Fragment, null,
				h("div", { className: "dsh-tavern-dock-actions", "data-mobile-collapsed": !mobileDockOpen || undefined },
					h("div", { className: "dsh-tavern-dock-actions-primary" }, h(TavernStopBackgroundAction, { sessionId: ownerSessionId }))),
				h(MobileDockActionsToggle, { open: mobileDockOpen, onToggle: toggleMobileDock })) : null;
			return h(React.Fragment, null,
				h("div", { className: "dsh-tavern-dock-actions", "data-mobile-collapsed": !mobileDockOpen || undefined, "data-compacting": compacting || undefined },
					h("div", { className: "dsh-tavern-dock-actions-primary" },
						isPlayMode(sessionMode) ? h(CandidateAction, { ...props, messageId: latestMessageId }) : null,
						isPlayMode(sessionMode) && live.view && !live.view.canClearIncompleteReply ? h(TavernPluginComposerActions, { sessionId: props.sessionId, turn: imageTurn, running }) : null),
					isPlayMode(sessionMode) ? h(TavernMoreActions, props) : h(TavernCompactionAction, props),
					compactionStatus),
				h(MobileDockActionsToggle, { open: mobileDockOpen, onToggle: toggleMobileDock }));
		}

		const MOBILE_DOCK_ACTIONS_STORAGE_KEY = "dsh-tavern:mobile-dock-actions-open";
		const mobileDockActionsListeners = new Set();
		const readMobileDockActionsOpen = () => {
			try { return typeof window !== "undefined" && window.localStorage ? window.localStorage.getItem(MOBILE_DOCK_ACTIONS_STORAGE_KEY) !== "0" : true; }
			catch (_) { return true; }
		};
		function setMobileDockActionsOpen(open) {
			try { window?.localStorage?.setItem(MOBILE_DOCK_ACTIONS_STORAGE_KEY, open ? "1" : "0"); } catch (_) {}
			mobileDockActionsListeners.forEach(listener => listener());
		}
		function useMobileDockActionsOpen() {
			if (typeof React.useSyncExternalStore !== "function") return readMobileDockActionsOpen();
			return React.useSyncExternalStore(
				listener => { mobileDockActionsListeners.add(listener); return () => mobileDockActionsListeners.delete(listener); },
				readMobileDockActionsOpen, () => true
			);
		}
		function MobileDockActionsToggle(props) {
			const open = props.open !== false;
			const label = open ? (globalThis.__dshTavernT?.("playControls.adb4e9f4") ?? "收起操作栏") : (globalThis.__dshTavernT?.("playControls.1ac1beb7") ?? "展开操作栏");
			return h("div", { className: "dsh-tavern-mobile-dock-toggle-row" },
				h("button", { type: "button", className: "dsh-tavern-mobile-dock-toggle", "aria-label": label, title: label, "aria-expanded": open, onClick: props.onToggle },
					h("span", { "aria-hidden": "true", className: "dsh-tavern-mobile-dock-toggle-tab" },
						h("svg", { className: "dsh-tavern-mobile-dock-toggle-icon", width: 12, height: 7, viewBox: "0 0 12 7", fill: "none" },
							h("path", { d: "M2 1.5L6 5.5L10 1.5", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })))));
		}

		function observeTurnErrorProjection(root, apply, host = window) {
			let frame = null, disposed = false;
			const selector = "[data-chat-flow-kind], [data-turn-tail]";
			const containsRows = node => node.nodeType === 1 && (node.matches(selector) || !!node.querySelector(selector));
			const observer = new host.MutationObserver(records => {
				if (disposed || !records.some(record => record.type === "attributes"
					|| record.target.closest?.('[data-chat-flow-kind="turn-error"]')
					|| Array.from(record.addedNodes).some(containsRows)
					|| Array.from(record.removedNodes).some(containsRows))) return;
				if (frame === null) frame = host.requestAnimationFrame(() => { frame = null; if (!disposed) apply(); });
			});
			observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chat-flow-kind", "data-chat-flow-key", "data-chat-turn", "data-turn-tail"] });
			return { disconnect() { disposed = true; observer.disconnect(); if (frame !== null) host.cancelAnimationFrame(frame); frame = null; } };
		}
		async function interruptStageTurn(sessionId) {
			try {
				const view = (await rpc("interruptTurn", {}, sessionId))?.view || null;
				if (view?.withdrawn) { historyProjection.rolledBack(sessionId, view); setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null); }
				return view;
			} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.76349aa6") ?? "停止生成"), error); return null; }
			finally { notifyTavernDataChanged(["sessions"], "play-controls"); liveTavernView.invalidate(sessionId); tavernCoordination.invalidate(sessionId); }
		}
		function SupersededTurnErrors(props) {
			const marker = React.useRef(null);
			const running = props.useSession(snapshot => snapshot.running);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const view = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running)).view;
			const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
			const hideProcess = isPlayMode(view?.mode) && preferences?.debugViewEnabled !== true;
			const turns = view?.suppressedDshErrorTurns || [];
			const hiddenTurns = view?.hiddenDshErrorTurns;
			const failedTailTurn = view?.failedTailTurn != null ? (view.failedTailPersisted === true && Number(view.failedTailTurn) === 0 ? 0 : Number(view.failedTailTurn)) : null;
			const staleTurns = view?.staleDshErrorTurns || [];
			const filteredStreak = Number(view?.filteredFailureStreak) || 0;
			const canRewind = view?.canRegenerate === true;
			const draftRef = React.useRef(props.useInput(snapshot => snapshot.draft));
			draftRef.current = props.useInput(snapshot => snapshot.draft);
			const revision = [turns.join(","), Array.isArray(hiddenTurns) ? "saved:" + hiddenTurns.join(",") : "local", failedTailTurn ?? "", staleTurns.join(","), filteredStreak, canRewind].join(":");
			const refreshAfterRecovery = () => {
				notifyTavernDataChanged(["sessions"], "play-controls");
				liveTavernView.invalidate(props.sessionId);
				tavernCoordination.invalidate(props.sessionId);
			};
			React.useEffect(() => {
				const root = marker.current?.closest("[data-conversation-scroll]") || document.querySelector("[data-conversation-scroll]");
				if (!root) return;
				const projection = createSupersededErrorProjection(root);
				const controls = createTurnErrorControls(root, {
					sessionId: props.sessionId, storage: window.localStorage, hiddenTurns, failedTailTurn, staleTurns, filteredStreak, canRewind,
					onVisible: turn => tavernPlayEvents.emitOnce(props.sessionId + ":" + turn, "native_error", props.sessionId, { nativeTurn: turn }),
					onToggle: !Array.isArray(hiddenTurns) ? undefined : async (turn, hidden) => {
						const result = await rpc("setFailedErrorVisibility", { sessionId: props.sessionId, turn, hidden });
						liveTavernView.setView(props.sessionId, result.view);
					},
					onRemoveStale: !Array.isArray(hiddenTurns) ? undefined : async stale => {
						const result = await rpc("setAllFailedErrorVisibility", { sessionId: props.sessionId, hidden: true, turns: stale });
						liveTavernView.setView(props.sessionId, result.view);
					},
					onWithdraw: failedTailTurn === null ? undefined : async () => {
						try { await withdrawFailedTavernTurn(props.sessionId, props.inputActions, draftRef.current); }
						catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.0093ef4b") ?? "撤回这条输入"), error); }
						finally { refreshAfterRecovery(); }
					},
					onRewind: failedTailTurn === null || !canRewind ? undefined : async () => {
						try {
							const cleared = await rpc("rollbackTurn", { expectedTurn: null }, props.sessionId) || {};
							historyProjection.rolledBack(props.sessionId, cleared.view);
							setCandidatePanel(null); setRegenPanel(null); setCandidateGuidePanel(null);
							const result = await rpc("rollbackTurn", { expectedTurn: Number(cleared.view?.rollbackTargetTurn) || null }, props.sessionId);
							historyProjection.rolledBack(props.sessionId, result?.view);
							if (result?.view?.rollbackWarning) tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.6dab96c6") ?? "回退提示"), new Error(result.view.rollbackWarning));
						} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.4088b50c") ?? "回退上一轮"), error); }
						finally { refreshAfterRecovery(); }
					},
					onError: error => tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.56be5072") ?? "保存错误提示状态失败"), error)
				});
				const stepFold = createStepFoldControls(root, { running: running === true, play: hideProcess });
				const apply = () => { projection.apply(turns); controls.apply(); stepFold.apply(); };
				apply();
				const observer = observeTurnErrorProjection(root, apply);
				return () => { observer.disconnect(); controls.dispose(); stepFold.dispose(); projection.dispose(); };
			}, [props.sessionId, revision, running, hideProcess]);
			return h("span", { ref: marker, hidden: true, "data-tavern-error-projection": props.sessionId });
		}
		function StoryFloorRailHost(props) {
			const sessionMode = typeof useTavernSessionMode === "function" ? useTavernSessionMode(props.sessionId) : "";
			React.useEffect(() => {
				const sessionId = String(props.sessionId || "");
				if (!sessionId) return undefined;
				if (sessionMode === "card" && typeof adoptHostTurnRail === "function") return adoptHostTurnRail({ sessionId });
				if (typeof acquireStoryFloorRail === "function") {
					const lease = acquireStoryFloorRail(sessionId);
					return () => lease.release();
				}
				if (typeof createStoryFloorRail !== "function") return undefined;
				const rail = createStoryFloorRail(document.querySelector("[data-conversation-scroll]") || null, { sessionId });
				rail.apply();
				return () => rail.dispose();
			}, [props.sessionId, sessionMode]);
			return null;
		}
		// @include background-suppression.js
		const pollBackgroundSuppression = createBackgroundSuppressionPoller(rpc);
		function TurnHistoryProjection(props) {
			const running = props.useSession(snapshot => snapshot.running);
			const latestMessageId = props.useChat(latestTavernAssistantMessageId);
			const view = useLiveTavernView(props.sessionId, "suppression:" + String(latestMessageId || "") + ":" + String(running)).view;
			const [backgroundTurns, setBackgroundTurns] = React.useState([]);
			const [backgroundRevision, setBackgroundRevision] = React.useState(0);
			React.useEffect(() => { setBackgroundTurns([]); }, [props.sessionId]);
			React.useEffect(() => {
				const changed = event => { if (event.detail?.sessionId === props.sessionId) setBackgroundRevision(v => v + 1); };
				window.addEventListener("dsh-tavern-background-history-changed", changed);
				return () => window.removeEventListener("dsh-tavern-background-history-changed", changed);
			}, [props.sessionId]);
			const isBackgroundSession = String(props.sessionId || "").startsWith("background-");
			React.useEffect(() => {
				if (!isBackgroundSession) return;
				return pollBackgroundSuppression(props.sessionId, running,
					result => setBackgroundTurns(result.turns || []),
					error => console.warn("后台回退显示刷新失败", error));
			}, [props.sessionId, latestMessageId, running, backgroundRevision, isBackgroundSession]);
			const backgroundTurnsRevision = backgroundTurns.join(",");
			const isPlaySession = !isBackgroundSession && isPlayMode(view?.mode);
			const transcriptTurns = isPlaySession ? null : (view?.transcriptTurns || null);
			const transcriptFrom = isPlaySession ? null : view?.transcriptFrom;
			React.useEffect(() => {
				if (isPlaySession) return;
				let frame = null;
				const applyProjectionState = () => {
					frame = null;
					historyProjection.apply(props.sessionId, transcriptTurns ? { turns: transcriptTurns, from: transcriptFrom } : null, backgroundTurns, { regenerating: view?.regenInProgress === true });
				};
				const scheduleProjection = () => { if (frame === null) frame = window.requestAnimationFrame(applyProjectionState); };
				scheduleProjection();
				const rowSelector = "[data-chat-flow-kind], [data-chat-turn], [data-turn-tail]";
				const touchesRows = node => node.nodeType === 1 && (node.matches(rowSelector) || !!node.querySelector(rowSelector));
				const observer = new window.MutationObserver(records => {
					if (records.some(r => r.type === "attributes" || Array.from(r.addedNodes).some(touchesRows) || Array.from(r.removedNodes).some(touchesRows))) scheduleProjection();
				});
				observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chat-flow-kind", "data-chat-turn", "data-turn-tail"] });
				return () => { observer.disconnect(); if (frame !== null) window.cancelAnimationFrame(frame); };
			}, [props.sessionId, latestMessageId, running, backgroundTurnsRevision, transcriptTurns, transcriptFrom, isPlaySession]);
			return null;
		}
		const { CandidateQuestion, CandidateGuidePanel, RegenPanel } = createPlayInteractionPanels({
			interactions, useCandidatePanel, useCandidateGuidePanel, useRegenPanel, dismissCandidateError,
			usePolishEnabled: () => React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot)?.polishEnabled === true
		});
		const { HeaderItems: TavernHeaderItems } = createTavernHeaderFeature({
			StatusAction: TavernConversationSettingsAction, ExportAction: TavernConversationExportAction,
			openPage: (ctx, id, sessionId) => openTavernSidebarTab(ctx, { type: id }, { sessionId }),
			openWorldbooks: (node, sessionId) => worldBookSwitcherFeature.open(node, sessionId)
		});

		function register(input) {
			const { ctx, slots } = input;
			const injectSlot = (name, meta, render, label) =>
				ctx.effect(() => slots.inject(name, () => slots.register({ name, ...meta }, render)), label);
			const hideSlot = (name, id, order, label) => injectSlot(name, { id, order, priority: -1 }, () => null, label);
			const createRefHold = acquire => {
				let count = 0, release = null;
				return () => {
					if (count++ === 0) release = acquire();
					return () => { if (--count === 0) { release(); release = null; } };
				};
			};
			const isSubagent = sessionId => Boolean(ctx.sessions?.subagentAddress?.(sessionId));
			regenHostSessions = ctx.sessions || null;
			ctx.effect(() => {
				regenHostSessions = ctx.sessions || null;
				return () => {
					if (regenHostSessions === (ctx.sessions || null)) { notifyRegenerating.clear(); regenHostSessions = null; }
				};
			}, "dsh-tavern: regeneration host session status");
			installTavernAssetLaunchers(ctx, slots);
			ctx.effect(() => tavernUiExtensions.attachCandidateRunner(async function (sessionId, guidance) {
				const msgId = String(liveTavernView.getSnapshot(sessionId)?.view?.latestAssistantMessageId || "");
				await submitCandidateTask(sessionId, msgId, String(guidance || ""));
				liveTavernView.invalidate(sessionId);
				tavernCoordination.invalidate(sessionId);
			}), "dsh-tavern: plugin candidate runner");
			const uiConversation = ctx.get("uiConversation") || ctx.get("conversation");
			const executeSlash = createTavernFrameSlashExecutor(ctx);
			ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:conversation-settings", title: (globalThis.__dshTavernT?.("common.4b2eeef3") ?? "本局设置"), order: 8, single: true,
				component: props => h(TavernConversationSettingsTab, { sessionId: props.scope.sessionId, sessions: ctx.sessions })
			}), "dsh-tavern: conversation settings tab");
			const HDR_UTIL = "conversation.session.header.utilities", HDR_ACT = "conversation.session.header.actions", DOCK = "conversation.input.dock";
			hideSlot(HDR_UTIL, "dsh-better-sidebar:bottom-toggle", 10, "dsh-tavern: hide bottom panel toggle");
			hideSlot(HDR_ACT, "agent-preset", -10, "dsh-tavern: hide host agent-preset label");
			hideSlot(HDR_UTIL, "open-in-app", -10, "dsh-tavern: hide host open-in-app");
			hideSlot(HDR_UTIL, "session-log-download", 0, "dsh-tavern: hide host session-log-download");
			const holdPlayShadow = createRefHold(() => hideSlot(HDR_ACT, "subagent-catalog", 10, "dsh-tavern: hide host subagent catalog in play"));
			const holdPhoneDiag = createRefHold(() => hideSlot(HDR_UTIL, "dsh-better-sidebar:context-diagnostics", 20, "dsh-tavern: hide context diagnostics in phone play"));
			const holdPhoneShadow = () => { const releaseClass = holdPhonePlayClass(), releaseDiag = holdPhoneDiag(); return () => { releaseClass(); releaseDiag(); }; };
			injectSlot(HDR_UTIL, { id: "dsh-fork-play-chrome", order: -190 }, props => {
				const owner = ctx.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
				const play = isPlayMode(useTavernSessionMode(owner));
				const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
				const hide = play && preferences?.debugViewEnabled !== true;
				const phone = usePhoneWidth() && hide;
				React.useEffect(() => hide ? holdPlayShadow() : undefined, [hide]);
				React.useEffect(() => phone ? holdPhoneShadow() : undefined, [phone]);
				return null;
			}, "dsh-tavern: play-only host chrome");
			injectSlot(HDR_ACT, { id: "dsh-tavern-immersive", order: 9 }, () => h(TavernImmersiveAction), "dsh-tavern: immersive header action");
			injectSlot(HDR_UTIL, { id: "dsh-tavern-header-items", order: 80, children: { "tavern.play.readout": { kind: "list", scope: "session" } } }, props => {
				const owner = ctx.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
				return useTavernSessionMode(owner) ? h(TavernHeaderItems, { ...props, ctx, sessions: ctx.sessions, openStatus: sessionId => openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId }) }) : null;
			}, "dsh-tavern: header items");
			ctx.effect(() => tavernPanelRegistry.onPin(sessionId => openTavernSidebarTab(ctx, { type: "dsh-tavern:status" }, { sessionId })), "dsh-tavern: reveal pinned panels");
			ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:status", title: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"),
				icon: size => h(StatusTabIcon, { sessions: ctx.sessions, size: size || 16 }), order: 7, single: true,
				component: props => h(TavernStatusTab, { sessions: ctx.sessions, uiConversation, sessionId: props.scope.sessionId, executeSlash, openStyleTab: (type, meta) => openTavernSidebarTab(ctx, { type, meta }, { sessionId: props.scope.sessionId }) })
			}), "dsh-tavern: Better Sidebar status tab");
			ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:background-tasks", title: (globalThis.__dshTavernT?.("common.a69c7932") ?? "后台任务"), order: 7, single: true, keepMounted: false,
				component: props => h(TavernBackgroundTasksTab, {
					sessionId: props.scope.sessionId,
					openAgent: async id => {
						try { await createSessionCompat(ctx.sessions, ctx.get("uiWorkspace")).open(id); }
						catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.0dda3021") ?? "打开后台子智能体"), error); }
					}
				})
			}), "dsh-tavern: background tasks tab");
			injectSlot("conversation.chat.assistant-actions", { id: "dsh-tavern-rollback-to", order: 19, inject: sessionId => ({ sessionId }) }, TavernRollbackToAction, "dsh-tavern: rollback-to-turn action");
			injectSlot(DOCK, { id: "dsh-tavern-candidate-actions", order: -130, label: (globalThis.__dshTavernT?.("playControls.ae0ff58f") ?? "候选项操作") }, props => h(React.Fragment, null,
				!ctx.sessions.subagentAddress(props.sessionId) && h(tavernReplyObserverFeature.GamePage, { sessionId: props.sessionId }),
				h(CandidateDockActions, { ...props, sessions: ctx.sessions, executeCompact: sessionId => ctx.remote.commands.execute(sessionId, "/compact", []) })), "dsh-tavern: candidate dock actions");
			injectSlot(DOCK, { id: "dsh-tavern-question", order: -120, label: (globalThis.__dshTavernT?.("playControls.614e8ccb") ?? "下一步行动") }, props => h(React.Fragment, null,
				h(SupersededTurnErrors, { ...props, key: props.sessionId }),
				h(TurnHistoryProjection, { ...props, key: "history:" + props.sessionId }),
				h(CandidateQuestion, { ...props, sessions: ctx.sessions })), "dsh-tavern: candidate question panel");
			injectSlot(DOCK, { id: "dsh-tavern-candidate-guide", order: -115, label: (globalThis.__dshTavernT?.("common.8e585d5d") ?? "重新生成候选项") }, props => h(CandidateGuidePanel, props), "dsh-tavern: candidate guide panel");
			injectSlot(HDR_UTIL, { id: "dsh-tavern-send-hold", order: -105, label: (globalThis.__dshTavernT?.("playControls.76d62c8d") ?? "长按发送键重新生成") }, props => h(TavernSendLongPress, { sessionId: props.sessionId }), "dsh-tavern: long press send key");
			injectSlot(HDR_UTIL, { id: "dsh-tavern-story-floor-rail", order: -104, label: (globalThis.__dshTavernT?.("playControls.597674b8") ?? "楼层跳转刻度列") }, props => isSubagent(props.sessionId) ? null : h(StoryFloorRailHost, { sessionId: props.sessionId }), "dsh-tavern: story floor rail");
			injectSlot(HDR_UTIL, { id: "dsh-tavern-context-window-overlay", order: -103, label: (globalThis.__dshTavernT?.("playControls.0bc449d8") ?? "上下文窗口浮层") }, props => isSubagent(props.sessionId) || typeof TavernContextWindowOverlay !== "function" ? null : h(TavernContextWindowOverlay, { sessionId: props.sessionId }), "dsh-tavern: context window overlay");
			injectSlot(DOCK, { id: "dsh-fork-session-shell", order: -200, label: (globalThis.__dshTavernT?.("playControls.5d6c4581") ?? "会话外壳") }, props => h(React.Fragment, null,
				tavernStageBoundary((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), h(CardStageHost, { key: "stage:" + props.sessionId, sessionId: props.sessionId, executeSlash })),
				tavernStageBoundary((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), h(GalStageHost, { key: "gal:" + props.sessionId, sessionId: props.sessionId, Regenerate: GalRegenerate, Choices: GalChoices, choiceProps: { useChat: props.useChat, useSession: props.useSession, executeSlash, interruptTurn: interruptStageTurn } }))), "dsh-tavern: fork session shell");
			injectSlot("conversation.chat.node", { key: "manual-compaction", priority: -1 }, ManualCompactionNodeView, "dsh-tavern: player compaction result");
			injectSlot("conversation.chat.node", { key: "compaction", priority: -1 }, CompactionNodeView, "dsh-tavern: player compaction checkpoint");
			injectSlot("conversation.chat.assistant-actions", { id: "dsh-fork-turn-actions", order: 10, inject: sessionId => ({ sessionId, openSession: target => createSessionCompat(ctx.sessions, ctx.get("uiWorkspace")).open(target) }) }, TurnActions, "dsh-tavern: turn actions under the reply");
			injectSlot("conversation.input.overlay", { id: "dsh-fork-jump-latest", order: 10, label: (globalThis.__dshTavernT?.("common.5bf60b31") ?? "回到最新") }, props => h(ChatJumpLatest, { key: props.sessionId }), "dsh-tavern: chat jump-to-latest");
			injectSlot(HDR_UTIL, { id: "dsh-card-stage-toggle", order: 84 }, props => tavernStageBoundary((globalThis.__dshTavernT?.("common.a0bb5df1") ?? "舞台按钮"), h(CardStageToggle, { key: props.sessionId, sessionId: props.sessionId })), "dsh-tavern: card stage toggle");
			injectSlot(HDR_UTIL, { id: "dsh-fork-gal-stage-toggle", order: 83 }, props => tavernStageBoundary((globalThis.__dshTavernT?.("common.a0bb5df1") ?? "舞台按钮"), h(GalStageToggle, { key: props.sessionId, sessionId: props.sessionId })), "dsh-tavern: galgame stage toggle");
			injectSlot(HDR_UTIL, { id: "dsh-fork-bgm-player", order: 82 }, props => tavernStageBoundary((globalThis.__dshTavernT?.("common.d77bcb52") ?? "背景音乐"), h(BgmChat, { key: props.sessionId, sessionId: props.sessionId })), "dsh-tavern: BGM player");
			injectSlot(HDR_UTIL, { id: "dsh-fork-plugin-header-tools", order: 81 }, props => h(TavernPluginHeaderTools, { key: props.sessionId, sessionId: props.sessionId }), "dsh-tavern: plugin header tools");
			injectSlot(DOCK, { id: "dsh-tavern-regen", order: -110, label: (globalThis.__dshTavernT?.("common.b189b30d") ?? "重新生成正文") }, props => h(React.Fragment, null, h(RegenPanel, props), h(BodyEditPanel, props)), "dsh-tavern: regen body panel");
		}
		return Object.freeze({ register, RollbackToTurnButton: TavernRollbackToTurnButton, TurnReceiptButton, LatestReplyActions, TurnMenu, useCompactionState, compactionProgressTitle });
		}
		const playControlsFeature = createPlayControlsFeatureModule();
		const assistantRendererFeature = createTavernAssistantRendererFeatureModule();
