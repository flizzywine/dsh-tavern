// the play status side panel, redesigned.
// Rendering only. All state, RPC and rules stay in TavernStatusPanel; this module is
// included inside the play-controls feature module so it can reuse its components.

const TAVERN_STATUS_TAB_ICON_PATHS = Object.freeze([["settleStatus"]]);

function StatusTabIcon(props) {
    const h = React.createElement;
    const sessionId = React.useSyncExternalStore(function (fn) { return props.sessions.list.subscribe(fn); }, function () { return props.sessions.list.getSnapshot().current || ""; });
    const state = useLiveTavernView(sessionId, undefined, TAVERN_STATUS_TAB_ICON_PATHS);
    const settle = state && state.view && state.view.settleStatus;
    const label = settle === "running" ? (globalThis.__dshTavernT?.("statusPanel.5cbb6857") ?? "正在更新状态") : settle === "error" ? (globalThis.__dshTavernT?.("statusPanel.a61718af") ?? "状态更新失败，请打开酒馆状态重试") : (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态");
    return h("span", { className: "fork-status-tab-icon", "data-state": settle || "done", role: "img", "aria-label": label, title: label, style: { width: props.size, height: props.size } },
        settle === "running" ? h(Spinner, { className: "fork-status-tab-spinner" })
            : settle === "error" ? h("span", { className: "fork-status-tab-error", "aria-hidden": true }, "!")
            : DshUi.IconGaugeOutline16 ? h(DshUi.IconGaugeOutline16, { size: props.size, width: props.size, height: props.size }) : null);
}

function StoryGraphStatusSection(props) {
    const h = React.createElement;
    const [graph, setGraph] = React.useState(null);

    React.useEffect(function () {
        let alive = true;
        if (!props.sessionId) { setGraph(null); return; }
        rpc("getStoryGraphState", { sessionId: props.sessionId }).then(function (result) {
            if (!alive) return;
            setGraph(result && result.storyGraph ? result.storyGraph : null);
        }).catch(function () { if (alive) setGraph(null); });
        return function () { alive = false; };
    }, [props.sessionId, props.revision]);

    if (!graph || !graph.currentNode) return null;

    const trail = (graph.visitedNodes || []).map(function (n) { return n.title; }).join(" → ");
    const globalCount = (graph.globalWorldbooks || []).length;
    const activeBooks = (graph.globalWorldbooks || []).concat(graph.activeWorldbook ? [graph.activeWorldbook] : []);
    const activeEntries = activeBooks.reduce(function (acc, b) { return acc + (b.enabledCount || 0); }, 0);
    const totalStages = (graph.nodesDetail || graph.allNodes || []).length;

    return h("section", { className: "fork-status-section" },
        h("header", null,
            h("h3", null, (globalThis.__dshTavernT?.("common.77141e85") ?? "剧情图")),
            h("span", { className: "fork-status-count" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("statusPanel.e40fa759", { p0: (graph.visitedNodes || []).length, p1: totalStages }) : ((graph.visitedNodes || []).length + "/" + totalStages + " 阶段")))
        ),
        h("div", { className: "dsh-sg-summary-card" },
            h("div", { className: "dsh-sg-summary-top" },
                h("div", null,
                    h("strong", null, graph.currentNode.title),
                    graph.currentNode.isTerminal ? (globalThis.__dshTavernT?.("common.c50a7be5") ?? "（终局）") : ""
                ),
                typeof props.openStoryGraph === "function" ? h("button", {
                    type: "button",
                    className: "dsh-tavern-btn",
                    onClick: props.openStoryGraph
                }, (globalThis.__dshTavernT?.("common.94a81bdc") ?? "打开剧情图面板 ↗")) : null
            ),
            trail ? h("div", { style: { fontSize: "12px", opacity: 0.78, lineHeight: 1.5 } }, (globalThis.__dshTavernT?.("common.e25bf060") ?? "轨迹："), trail) : null,
            h("div", { style: { fontSize: "11.5px", opacity: 0.72 } },
                (globalThis.__dshTavernT?.("statusPanel.4a9227da") ?? "当前生效世界书：全局 ") + globalCount + (globalThis.__dshTavernT?.("statusPanel.18635874") ?? " 本") + (graph.activeWorldbook ? (globalThis.__dshTavernT?.("statusPanel.f559b14d") ?? " + 阶段 1 本") : "") + (globalThis.__dshTavernT?.("statusPanel.e9b6bd47") ?? "（共 ") + activeEntries + (globalThis.__dshTavernT?.("statusPanel.6b6221d0") ?? " 条启用）")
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
    const update = !cardUpdate ? null : cardUpdate.error ? { kind: "error", text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("statusPanel.869bcee0", { p0: cardUpdate.error }) : ("检查人物卡更新失败：" + cardUpdate.error)) }
        : cardUpdate.worldbookSyncRequired || cardUpdate.legacy ? { kind: "info", text: (globalThis.__dshTavernT?.("statusPanel.ada9c793") ?? "旧存档的世界书副本需要同步一次"), action: (globalThis.__dshTavernT?.("statusPanel.e88ab5ba") ?? "同步") }
        : cardUpdate.autoReloadError ? null
        : cardUpdate.autoReloading ? { kind: "info", text: (globalThis.__dshTavernT?.("statusPanel.7cf0ce09") ?? "人物卡或世界书有变化，正在重新加载…") }
        : cardUpdate.available && (cardUpdate.cardChanged || cardUpdate.worldbookChanged) ? { kind: "info", text: (globalThis.__dshTavernT?.("statusPanel.4bc3130e") ?? "人物卡或世界书有变化，空闲时自动重新加载") }
        : view.cardAutoReload ? { kind: "info", text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("statusPanel.ec4fca06", { p0: new Date(view.cardAutoReload.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }) : ("已自动重新加载人物卡（" + new Date(view.cardAutoReload.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "）")) }
        : null;
    const reloadDisabled = running || p.cardUpdateBusy || settle === "running";
    const debugButton = h(TavernDebugButton, { sessionId: p.props.sessionId, turn: p.latestDebugTurn, label: (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent") });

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
            h("nav", { className: "dsh-tavern-status-resource-links", "aria-label": (globalThis.__dshTavernT?.("statusPanel.90773265") ?? "本局资料") },
                h("button", { type: "button", disabled: !view.card.path, onClick: () => p.props.openStyleTab("dsh-tavern:cards", { cardPath: view.card.path }) }, (globalThis.__dshTavernT?.("common.38ec06f9") ?? "打开人物卡 ↗")),
                h("button", { type: "button", disabled: !view.card.path || p.resourceLinkBusy || !p.currentResourceBinding || p.noWorldBook || p.unavailableWorldBook, onClick: p.openWorldBookDetail }, (globalThis.__dshTavernT?.("statusPanel.b75ed1c5") ?? "打开世界书 ↗"))),
            p.resourceLinkError ? h("p", { role: "status" }, p.resourceLinkError) : null,
            update ? h("div", { className: "fork-status-alert", "data-kind": update.kind },
                h("span", { title: (globalThis.__dshTavernT?.("statusPanel.cd02ec3f") ?? "保留剧情和数值，替换本局人物卡与世界书") }, update.text),
                update.action ? h("button", { type: "button", disabled: reloadDisabled, onClick: p.applyUpdatedCard }, p.cardUpdateBusy ? (globalThis.__dshTavernT?.("common.300ee3de") ?? "加载中…") : update.action) : null,
                p.cardUpdateError ? h("div", { className: "fork-status-alert-detail", role: "alert" }, p.cardUpdateError) : null) : null,
            settle === "error" ? h("div", { className: "fork-status-alert", "data-kind": "error" },
                h("span", null, view.settleError || (globalThis.__dshTavernT?.("common.706c1722") ?? "后台结算失败")),
                h("button", { type: "button", disabled: p.settlementRetryBusy, onClick: p.retrySettlement }, p.settlementRetryBusy ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")), debugButton) : null,
            view.worldBookError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("statusPanel.1f7fbbce", { p0: view.worldBookError }) : ("世界书召回失败：" + view.worldBookError))), debugButton) : null,
            view.foregroundError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, view.foregroundError.message || (globalThis.__dshTavernT?.("statusPanel.62f848f0") ?? "正文生成失败，可撤回这条输入后重发。")), debugButton) : null,
            (view.presentationWarnings || []).map(function (warning, index) { return h("div", { key: "w" + index, className: "fork-status-alert", "data-kind": "warn" }, h("span", null, warning)); }),

            h(TavernCardAppDock, { key: p.props.sessionId, sessionId: p.props.sessionId, active: p.props.active !== false }),
            h("div", { className: "fork-status-card" },
                h(TavernPersistentStatusRuntime, { sessionId: p.props.sessionId, view: view, executeSlash: p.props.executeSlash,
                    panels: view.statusBarPlacement === "body" ? "pinned" : "all", section: true })),


            view.mode === "script" && view.scriptProgress ? h(ScriptNavigation, { sessionId: p.props.sessionId, cursor: view.scriptProgress.cursor, total: view.scriptProgress.totalChunks, chunkSize: view.scriptProgress.chunkSize,
                    busy: running || view.activity?.busy || view.regenInProgress }) : null,
            view.mode === "story" && view.requestMode !== "sillytavern" && view.card.path ? h(BoundScriptJoin, { key: p.props.sessionId + ":" + view.card.path, sessionId: p.props.sessionId, cardPath: view.card.path,
                    busy: running || view.activity?.busy || view.regenInProgress }) : null,
            h(StoryGraphStatusSection, {
                sessionId: p.props.sessionId,
                revision: view.revision || view.storageRevision || (view.messages && view.messages.length) || 0,
                openStoryGraph: function () { p.props.openStyleTab("dsh-tavern:story-graph", { mode: "live" }); }
            }),

            section("guide", "Guide", h("span", { className: "fork-status-count", title: (globalThis.__dshTavernT?.("statusPanel.1cf4ff4c") ?? "Guide 会注入之后的正文、候选与变量结算") }, guides.length ? String(guides.length) : ""),
                h(React.Fragment, null,
                    guides.length ? h("ul", { className: "fork-status-guides" }, guides.map(function (guide, index) {
                        return h("li", { key: guide.id || index },
                            h("span", null, guide.text),
                            h("button", { type: "button", "aria-label": (globalThis.__dshTavernT?.("statusPanel.88bb72e6") ?? "删除这条指引"), title: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), disabled: p.guideBusy, onClick: function () { p.removeGuide(guide, index); } }, "×"));
                    })) : null,
                    h("div", { className: "dsh-tavern-status-resource-links fork-status-guide-links" },
                        h("button", { type: "button", onClick: () => p.props.openStyleTab("dsh-tavern:guide-library") }, (globalThis.__dshTavernT?.("statusPanel.3c342613") ?? "打开 Guide 库 ↗")),
                        h("button", { type: "button", disabled: p.guideBusy || !guides.length, onClick: p.saveGuideLibrary }, (globalThis.__dshTavernT?.("statusPanel.f6e87aba") ?? "保存到 Guide 库"))),
                    p.guideNotice ? h("p", { role: "status" }, p.guideNotice) : null,
                    h("div", { className: "fork-status-guide-row" },
                        h(TextArea, { className: "fork-status-guide-input", inputRef: p.guideInputRef, "aria-label": (globalThis.__dshTavernT?.("statusPanel.1c50c143") ?? "新 Guide 内容"), rows: 1, maxLength: 2000, value: p.guideDraft, disabled: p.guideBusy,
                            enterKeyHint: "done",
                            placeholder: guides.length ? (globalThis.__dshTavernT?.("statusPanel.14731a9c") ?? "继续添加…") : (globalThis.__dshTavernT?.("statusPanel.0fc6b81c") ?? "写一条正文要求，例如：多写心理活动，对话不超过三句"),
                            onChange: function (text) { p.setGuideDraft(text); }, onKeyDown: onGuideKey }),
                        // 回车保存是桌面快捷键；手机输入法吞掉回车时，这一条是唯一可靠的保存入口。
                        h("button", { type: "button", className: "fork-status-guide-save", disabled: p.guideBusy || !guideDraftText, onClick: function () { p.addGuide(); } },
                            p.guideBusy ? (globalThis.__dshTavernT?.("statusPanel.af31a0f4") ?? "添加中…") : (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加"))),
                    p.guideError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, p.guideError)) : null)),

            h(TavernPluginTasks, { sessionId: p.props.sessionId, activity: view.activity, busy: running || view.activity?.busy || view.activity?.phase === "pending" }),
            h(TavernPluginStatusSections, { sessionId: p.props.sessionId }),
            TAVERN_PLAY_FEATURES.storyLedger ? h(TavernLedger, { sessionId: p.props.sessionId, ledger: view.ledger, ledgerTask: view.ledgerTask, busy: running || view.activity?.busy, foregroundRunning: running }) : null,
            h(TavernMvuVariables, { sessionId: p.props.sessionId, view: view }),

            h("footer", { className: "fork-status-foot" },
                h("details", { className: "fork-status-menu" },
                    h("summary", null, (globalThis.__dshTavernT?.("statusPanel.94eeba03") ?? "调整文风")),
                    h("div", null,
                        h("button", { type: "button", onClick: function () { window.dispatchEvent(new CustomEvent("dsh-fork-focus-guide")); } }, (globalThis.__dshTavernT?.("statusPanel.c24870ee") ?? "只改这一局"), h("small", null, (globalThis.__dshTavernT?.("common.e0e071b1") ?? "写作指引"))),
                        h("button", { type: "button", disabled: running, onClick: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-adjust-card-style", { detail: { card: view.card } })); } }, (globalThis.__dshTavernT?.("statusPanel.dd07134a") ?? "改这张卡"), h("small", null, (globalThis.__dshTavernT?.("statusPanel.cf3c3008") ?? "卡片助手"))),
                        h("button", { type: "button", onClick: function () { p.props.openStyleTab("dsh-tavern:presets", { section: "preset" }); } }, (globalThis.__dshTavernT?.("statusPanel.dab18e6b") ?? "换预设"), h("small", null, (globalThis.__dshTavernT?.("common.f1553bb2") ?? "酒馆预设"))))),
                h(TavernDebugButton, { sessionId: p.props.sessionId, turn: p.latestDebugTurn, className: "fork-status-link", label: (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent") })))
    );
}
