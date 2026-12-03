// the play status side panel, redesigned.
// Rendering only. All state, RPC and rules stay in TavernStatusPanel; this module is
// included inside the play-controls feature module so it can reuse its components.

function StatusTabIcon(props) {
    const h = React.createElement;
    const sessionId = React.useSyncExternalStore(function (fn) { return props.sessions.list.subscribe(fn); }, function () { return props.sessions.list.getSnapshot().current || ""; });
    const state = useLiveTavernView(sessionId);
    const settle = state && state.view && state.view.settleStatus;
    const label = settle === "running" ? "正在更新状态" : settle === "error" ? "状态更新失败，请打开酒馆状态重试" : "酒馆状态";
    return h("span", { className: "fork-status-tab-icon", "data-state": settle || "done", role: "img", "aria-label": label, title: label, style: { width: props.size, height: props.size } },
        settle === "running" ? h(Spinner, { className: "fork-status-tab-spinner" })
            : settle === "error" ? h("span", { className: "fork-status-tab-error", "aria-hidden": true }, "!")
            : DshUi.IconGaugeOutline16 ? h(DshUi.IconGaugeOutline16, { size: props.size, width: props.size, height: props.size }) : null);
}

function StoryGraphStatusSection(props) {
    const h = React.createElement;
    const [graph, setGraph] = React.useState(null);
    const [switching, setSwitching] = React.useState(false);
    const [selectedNodeId, setSelectedNodeId] = React.useState("");
    const [error, setError] = React.useState("");

    React.useEffect(function () {
        let alive = true;
        if (!props.sessionId) { setGraph(null); return; }
        rpc("getStoryGraphState", { sessionId: props.sessionId }).then(function (result) {
            if (!alive) return;
            const next = result && result.storyGraph ? result.storyGraph : null;
            setGraph(next);
            setSelectedNodeId(next && next.currentNode ? next.currentNode.id : "");
        }).catch(function () { if (alive) setGraph(null); });
        return function () { alive = false; };
    }, [props.sessionId, props.revision]);

    if (!graph || !graph.currentNode) return null;

    async function handleSwitch() {
        if (!selectedNodeId || selectedNodeId === graph.currentNode.id || switching || props.busy) return;
        setSwitching(true); setError("");
        try {
            const result = await rpc("switchStoryGraphNode", { sessionId: props.sessionId, nodeId: selectedNodeId });
            if (result && result.storyGraph) {
                setGraph(result.storyGraph);
                setSelectedNodeId(result.storyGraph.currentNode ? result.storyGraph.currentNode.id : "");
            }
            liveTavernView.invalidate(props.sessionId);
        } catch (err) {
            setError(String(err && err.message || err));
        } finally { setSwitching(false); }
    }

    const trail = (graph.visitedNodes || []).map(function (n) { return n.title; }).join(" → ");
    return h("section", { className: "fork-status-section" },
        h("header", null,
            h("h3", null, "剧情图"),
            h("span", { className: "fork-status-count" }, graph.title || "")
        ),
        h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px" } },
            h("div", null, h("strong", null, "当前阶段："), graph.currentNode.title, graph.currentNode.isTerminal ? "（终局）" : ""),
            trail ? h("div", { style: { opacity: 0.78, fontSize: "12px", lineHeight: 1.5 } }, "轨迹：", trail) : null,
            h("details", { style: { marginTop: "2px" } },
                h("summary", { style: { cursor: "pointer", fontSize: "12px", opacity: 0.8 } }, "导演调试（查看门控条件 / 手动切换阶段）"),
                h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px", fontSize: "12px" } },
                    (graph.nextCandidates || []).length
                        ? h("div", null,
                            h("div", { style: { fontWeight: 600, marginBottom: "4px" } }, "候选后继准入条件："),
                            graph.nextCandidates.map(function (cand) {
                                return h("div", { key: cand.nodeId, style: { marginBottom: "6px", paddingLeft: "6px", borderLeft: "2px solid currentColor", opacity: 0.9 } },
                                    h("div", { style: { fontWeight: 600 } }, cand.title, "（", cand.mode === "all" ? "全部满足" : "任一满足", "）"),
                                    (cand.conditions || []).map(function (cond) {
                                        return h("div", { key: cond.id, style: { opacity: cond.satisfied ? 1 : 0.75 } }, (cond.satisfied ? "✓ " : "○ ") + cond.text);
                                    })
                                );
                            })
                        )
                        : h("div", { style: { opacity: 0.75 } }, "当前为终局节点，无后续候选阶段。"),
                    graph.lastGate && (graph.lastGate.matches && graph.lastGate.matches.length || graph.lastGate.error)
                        ? h("div", { style: { opacity: 0.85 } },
                            h("div", { style: { fontWeight: 600 } }, "最近门控（第 " + graph.lastGate.turn + " 轮）："),
                            graph.lastGate.error ? h("div", null, "降级原因：" + graph.lastGate.error) : null,
                            (graph.lastGate.matches || []).map(function (m, idx) {
                                return h("div", { key: idx }, "• [" + m.nodeId + "/" + m.conditionId + "] " + m.evidence);
                            })
                        )
                        : null,
                    h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } },
                        h("select", {
                            value: selectedNodeId,
                            disabled: switching || props.busy,
                            onChange: function (e) { setSelectedNodeId(e.target.value); },
                            style: { flex: 1, minWidth: 0 }
                        }, (graph.allNodes || []).map(function (n) {
                            return h("option", { key: n.id, value: n.id }, n.title + " (" + n.id + ")");
                        })),
                        h("button", {
                            type: "button",
                            className: "dsh-tavern-btn",
                            disabled: switching || props.busy || !selectedNodeId || selectedNodeId === graph.currentNode.id,
                            onClick: handleSwitch
                        }, switching ? "切换中…" : "切换")
                    ),
                    error ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, error)) : null
                )
            )
        )
    );
}

function StatusPanelView(p) {
    const h = React.createElement;
    const view = p.view, running = p.running;
    // The composer's guide chip asks the panel to focus the guide input.
    React.useEffect(function () {
        function focus() { const node = p.guideInputRef.current; if (node) { node.scrollIntoView({ block: "center", behavior: "smooth" }); node.focus({ preventScroll: true }); } }
        window.addEventListener("dsh-fork-focus-guide", focus);
        return function () { window.removeEventListener("dsh-fork-focus-guide", focus); };
    }, []);
    const settle = view.settleStatus || "done";
    const guides = view.guides || [];
    // Card and world book edits enter an idle game by themselves (upstream auto-reload): the alert says what happened;
    // only a legacy copy offers a button. A card whose update cannot be read leaves the game on the card it has, with
    // nothing for the player to do: no line (the next edit of the card is tried again).
    const cardUpdate = ["story", "script"].includes(view.mode || "story") && view.requestMode !== "sillytavern" && view.cardUpdate ? view.cardUpdate : null;
    const update = !cardUpdate ? null : cardUpdate.error ? { kind: "error", text: "检查人物卡更新失败：" + cardUpdate.error }
        : cardUpdate.worldbookSyncRequired || cardUpdate.legacy ? { kind: "info", text: "旧存档的世界书副本需要同步一次", action: "同步" }
        : cardUpdate.autoReloadError ? null
        : cardUpdate.autoReloading ? { kind: "info", text: "人物卡或世界书有变化，正在重新加载…" }
        : cardUpdate.available && (cardUpdate.cardChanged || cardUpdate.worldbookChanged) ? { kind: "info", text: "人物卡或世界书有变化，空闲时自动重新加载" }
        : view.cardAutoReload ? { kind: "info", text: "已自动重新加载人物卡（" + new Date(view.cardAutoReload.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "）" }
        : null;
    const reloadDisabled = running || p.cardUpdateBusy || settle === "running";
    const debugButton = h(TavernDebugButton, { sessionId: p.props.sessionId, turn: p.latestDebugTurn, label: "交给调试 Agent" });

    function section(key, title, extra, body) {
        return h("section", { key, className: "fork-status-section" },
            h("header", null, h("h3", null, title), extra || null), body);
    }
    // 手机输入法在按键归属期给 keyCode 229（部分 WebKit 还会先结束 composition），回车因此可能永远对不上：
    // 这里是快捷键，不是唯一入口，输入框旁常驻的「添加」按钮才是手机上的保存路径。
    const guideDraftText = String(p.guideDraft === undefined || p.guideDraft === null ? "" : p.guideDraft).trim();
    function onGuideKey(event) {
        const native = event.nativeEvent || event;
        if (native.isComposing || event.isComposing || event.keyCode === 229) return;
        if ((event.key === "Enter" || event.keyCode === 13) && !event.shiftKey) { event.preventDefault(); p.addGuide(); }
    }

    return h("aside", { className: "dsh-tavern-status fork-status" },
        h("div", { className: "dsh-tavern-status-body fork-status-body" },
            // Alerts: one line each, action on the right.
            h(TavernBackgroundWait, { sessionId: p.props.sessionId, activity: view.activity }),
            h(TavernSaveUpgrade, { key: p.props.sessionId, sessionId: p.props.sessionId, busy: running || view.activity?.busy || settle === "running" }),
            h("nav", { className: "dsh-tavern-status-resource-links", "aria-label": "本局资料" },
                h("button", { type: "button", disabled: !view.card.path, onClick: () => p.props.openStyleTab("dsh-tavern:cards", { cardPath: view.card.path }) }, "打开人物卡 ↗"),
                h("button", { type: "button", disabled: !view.card.path || p.resourceLinkBusy || !p.currentResourceBinding || p.noWorldBook || p.unavailableWorldBook, onClick: p.openWorldBookDetail }, "打开世界书 ↗")),
            p.resourceLinkError ? h("p", { role: "status" }, p.resourceLinkError) : null,
            update ? h("div", { className: "fork-status-alert", "data-kind": update.kind },
                h("span", { title: "保留剧情和数值，替换本局人物卡与世界书" }, update.text),
                update.action ? h("button", { type: "button", disabled: reloadDisabled, onClick: p.applyUpdatedCard }, p.cardUpdateBusy ? "加载中…" : update.action) : null,
                p.cardUpdateError ? h("div", { className: "fork-status-alert-detail", role: "alert" }, p.cardUpdateError) : null) : null,
            settle === "error" ? h("div", { className: "fork-status-alert", "data-kind": "error" },
                h("span", null, view.settleError || "后台结算失败"),
                h("button", { type: "button", disabled: p.settlementRetryBusy, onClick: p.retrySettlement }, p.settlementRetryBusy ? "重试中…" : "重试"), debugButton) : null,
            view.worldBookError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, "世界书召回失败：" + view.worldBookError), debugButton) : null,
            view.foregroundError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, view.foregroundError.message || "正文生成失败，可撤回这条输入后重发。"), debugButton) : null,
            (view.presentationWarnings || []).map(function (warning, index) { return h("div", { key: "w" + index, className: "fork-status-alert", "data-kind": "warn" }, h("span", null, warning)); }),

            h(TavernCardAppDock, { key: p.props.sessionId, sessionId: p.props.sessionId, active: p.props.active !== false }),
            h("div", { className: "fork-status-card" },
                h(TavernPersistentStatusRuntime, { sessionId: p.props.sessionId, view: view, executeSlash: p.props.executeSlash,
                    panels: view.statusBarPlacement === "body" ? "pinned" : "all", section: true })),


            view.mode === "script" && view.scriptProgress ? h(ScriptNavigation, { sessionId: p.props.sessionId, cursor: view.scriptProgress.cursor, total: view.scriptProgress.totalChunks, chunkSize: view.scriptProgress.chunkSize,
                    busy: running || view.activity?.busy || view.regenInProgress }) : null,
            view.mode === "story" && view.requestMode !== "sillytavern" && view.card.path ? h(BoundScriptJoin, { key: p.props.sessionId + ":" + view.card.path, sessionId: p.props.sessionId, cardPath: view.card.path,
                    busy: running || view.activity?.busy || view.regenInProgress }) : null,
            h(StoryGraphStatusSection, { sessionId: p.props.sessionId, revision: view.revision || view.storageRevision || (view.messages && view.messages.length) || 0, busy: running || view.activity?.busy || view.regenInProgress }),

            section("guide", "Guide", h("span", { className: "fork-status-count", title: "Guide 会注入之后的正文、候选与变量结算" }, guides.length ? String(guides.length) : ""),
                h(React.Fragment, null,
                    guides.length ? h("ul", { className: "fork-status-guides" }, guides.map(function (guide, index) {
                        return h("li", { key: guide.id || index },
                            h("span", null, guide.text),
                            h("button", { type: "button", "aria-label": "删除这条指引", title: "删除", disabled: p.guideBusy, onClick: function () { p.removeGuide(guide, index); } }, "×"));
                    })) : null,
                    h("div", { className: "dsh-tavern-status-resource-links fork-status-guide-links" },
                        h("button", { type: "button", onClick: () => p.props.openStyleTab("dsh-tavern:guide-library") }, "打开 Guide 库 ↗"),
                        h("button", { type: "button", disabled: p.guideBusy || !guides.length, onClick: p.saveGuideLibrary }, "保存到 Guide 库")),
                    p.guideNotice ? h("p", { role: "status" }, p.guideNotice) : null,
                    h("div", { className: "fork-status-guide-row" },
                        h(TextArea, { className: "fork-status-guide-input", inputRef: p.guideInputRef, "aria-label": "新 Guide 内容", rows: 1, maxLength: 2000, value: p.guideDraft, disabled: p.guideBusy,
                            enterKeyHint: "done",
                            placeholder: guides.length ? "继续添加…" : "写一条正文要求，例如：多写心理活动，对话不超过三句",
                            onChange: function (text) { p.setGuideDraft(text); }, onKeyDown: onGuideKey }),
                        // 回车保存是桌面快捷键；手机输入法吞掉回车时，这一条是唯一可靠的保存入口。
                        h("button", { type: "button", className: "fork-status-guide-save", disabled: p.guideBusy || !guideDraftText, onClick: function () { p.addGuide(); } },
                            p.guideBusy ? "添加中…" : "添加")),
                    p.guideError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, p.guideError)) : null)),

            h(TavernPluginTasks, { sessionId: p.props.sessionId, activity: view.activity, busy: running || view.activity?.busy || view.activity?.phase === "pending" }),
            h(TavernPluginStatusSections, { sessionId: p.props.sessionId }),
            TAVERN_PLAY_FEATURES.storyLedger ? h(TavernLedger, { sessionId: p.props.sessionId, ledger: view.ledger, ledgerTask: view.ledgerTask, busy: running || view.activity?.busy, foregroundRunning: running }) : null,
            h(TavernMvuVariables, { sessionId: p.props.sessionId, view: view }),

            h("footer", { className: "fork-status-foot" },
                h("details", { className: "fork-status-menu" },
                    h("summary", null, "调整文风"),
                    h("div", null,
                        h("button", { type: "button", onClick: function () { window.dispatchEvent(new CustomEvent("dsh-fork-focus-guide")); } }, "只改这一局", h("small", null, "写作指引")),
                        h("button", { type: "button", disabled: running, onClick: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-adjust-card-style", { detail: { card: view.card } })); } }, "改这张卡", h("small", null, "卡片助手")),
                        h("button", { type: "button", onClick: function () { p.props.openStyleTab("dsh-tavern:presets", { section: "preset" }); } }, "换预设", h("small", null, "酒馆预设")))),
                h(TavernDebugButton, { sessionId: p.props.sessionId, turn: p.latestDebugTurn, className: "fork-status-link", label: "交给调试 Agent" })))
    );
}
