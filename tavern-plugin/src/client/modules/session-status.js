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
			const [guideDraft, setGuideDraft] = React.useState("");
			const guideInputRef = React.useRef(null);
			const [guideBusy, setGuideBusy] = React.useState(false);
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
				if (!text) return;
				setGuideBusy(true); setGuideError("");
				try {
					await rpc("addGuide", { text: text }, props.sessionId);
					liveTavernView.invalidate(props.sessionId);
					setGuideDraft("");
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
			if (!view) return h(tavernModernUi.workbenches.StatusPanel.StatusEmptyPanelUi, {
				title: globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态",
				message: missingCard ? (globalThis.__dshTavernT?.("playControls.53ee2473") ?? "人物卡已删除，酒馆状态不可用；已有对话仍可查看。") : (loadState === "retrying" ? (globalThis.__dshTavernT?.("playControls.999dd6a4") ?? "正在重新连接酒馆状态…") : (readFailed ? playerErrorText(liveState.error, { fallback: (globalThis.__dshTavernT?.("playControls.1390e305") ?? "酒馆状态读取失败，已停止自动重试。") }) : (error || (loadState === "loading" ? (globalThis.__dshTavernT?.("playControls.634abc5f") ?? "正在加载酒馆状态…") : (globalThis.__dshTavernT?.("playControls.80db3141") ?? "选择人物卡后，这里会显示持续状态。"))))),
				retryLabel: readFailed ? (globalThis.__dshTavernT?.("common.5982c44c") ?? "重新加载") : undefined,
				onRetry: readFailed ? function () { liveTavernView.invalidate(props.sessionId); } : undefined
			});
			if (view.mode === "card") return null;
			// rendering moved to status-panel.js (StatusPanelView).
			return h(StatusPanelView, { view: view, running: running, props: props, guideDraft: guideDraft, setGuideDraft: setGuideDraft, guideBusy: guideBusy, guideError: guideError, guideInputRef: guideInputRef,
				guideNotice, saveGuideLibrary, resourceLinkBusy, currentResourceBinding, noWorldBook, unavailableWorldBook, resourceLinkError, openWorldBookDetail,
                addGuide: addGuide, removeGuide: removeGuide, cardUpdateBusy: cardUpdateBusy, cardUpdateError: cardUpdateError, applyUpdatedCard: applyUpdatedCard,
				settlementRetryBusy: settlementRetryBusy, retrySettlement: retrySettlement, latestDebugTurn: latestDebugTurn });
		}

		// @include status-panel.js
