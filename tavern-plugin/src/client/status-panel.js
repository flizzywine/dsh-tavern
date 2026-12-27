// the play status side panel — logic/data wiring only; visual rendering lives in src/ui/workbenches/StatusPanel.tsx.

const TAVERN_STATUS_TAB_ICON_PATHS = Object.freeze([["settleStatus"]]);

function StatusTabIcon(props) {
    const h = React.createElement;
    const sessionId = React.useSyncExternalStore(
        function (fn) { return props.sessions.list.subscribe(fn); },
        function () { return typeof tavernMainSessionId === "function" ? tavernMainSessionId(props.sessions) : (props.sessions.list.getSnapshot().current || ""); }
    );
    const state = useLiveTavernView(sessionId, undefined, TAVERN_STATUS_TAB_ICON_PATHS);
    const settle = state && state.view && state.view.settleStatus;
    const label = settle === "running" ? (globalThis.__dshTavernT?.("statusPanel.5cbb6857") ?? "正在更新状态") : settle === "error" ? (globalThis.__dshTavernT?.("statusPanel.a61718af") ?? "状态更新失败，请打开酒馆状态重试") : (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态");
    const GaugeIcon = DshUi && (DshUi.IconGaugeOutlineRegular || DshUi.IconGaugeOutline16);
    return h("span", { className: "fork-status-tab-icon", "data-state": settle || "done", role: "img", "aria-label": label, title: label, style: { width: props.size, height: props.size } },
        settle === "running" ? h(Spinner, { className: "fork-status-tab-spinner" })
            : settle === "error" ? h("span", { className: "fork-status-tab-error", "aria-hidden": true }, "!")
            : GaugeIcon ? h(GaugeIcon, { size: props.size, width: props.size, height: props.size }) : null);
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
    const worldbookSummary = (globalThis.__dshTavernT?.("statusPanel.4a9227da") ?? "当前生效世界书：全局 ") + globalCount +
        (globalThis.__dshTavernT?.("statusPanel.18635874") ?? " 本") +
        (graph.activeWorldbook ? (globalThis.__dshTavernT?.("statusPanel.f559b14d") ?? " + 阶段 1 本") : "") +
        (globalThis.__dshTavernT?.("statusPanel.e9b6bd47") ?? "（共 ") + activeEntries +
        (globalThis.__dshTavernT?.("statusPanel.6b6221d0") ?? " 条启用）");

    return h(tavernModernUi.workbenches.StatusPanel.StoryGraphStatusUi, {
        visitedCount: (graph.visitedNodes || []).length,
        totalStages: totalStages,
        nodeTitle: graph.currentNode.title,
        isTerminal: !!graph.currentNode.isTerminal,
        trail: trail,
        worldbookSummary: worldbookSummary,
        onOpen: typeof props.openStoryGraph === "function" ? props.openStoryGraph : undefined,
    });
}

function StatusPanelView(p) {
    const h = React.createElement;
    const view = p.view, running = p.running;
    const settle = view.settleStatus || "done";
    const guides = view.guides || [];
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

    const alerts = [];
    if (update) {
        alerts.push({
            key: "card-update",
            tone: update.kind === "error" ? "error" : "info",
            text: update.text,
            title: globalThis.__dshTavernT?.("statusPanel.cd02ec3f") ?? "保留剧情和数值，替换本局人物卡与世界书",
            detail: p.cardUpdateError || undefined,
            action: update.action ? h(tavernModernUi.UI.Button, { size: "sm", variant: "secondary", disabled: reloadDisabled, onClick: p.applyUpdatedCard }, p.cardUpdateBusy ? (globalThis.__dshTavernT?.("common.300ee3de") ?? "加载中…") : update.action) : undefined,
        });
    }
    if (settle === "error") {
        alerts.push({
            key: "settle-error",
            tone: "error",
            text: view.settleError || (globalThis.__dshTavernT?.("common.706c1722") ?? "后台结算失败"),
            action: h(tavernModernUi.UI.Inline, { gap: 4, wrap: false },
                h(tavernModernUi.UI.Button, { size: "sm", variant: "secondary", disabled: p.settlementRetryBusy, onClick: p.retrySettlement }, p.settlementRetryBusy ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")),
                debugButton),
        });
    }
    if (view.worldBookError) {
        alerts.push({
            key: "worldbook-error",
            tone: "error",
            text: globalThis.__dshTavernT ? globalThis.__dshTavernT("statusPanel.1f7fbbce", { p0: view.worldBookError }) : ("世界书召回失败：" + view.worldBookError),
            action: debugButton,
        });
    }
    if (view.foregroundError) {
        alerts.push({
            key: "foreground-error",
            tone: "error",
            text: view.foregroundError.message || (globalThis.__dshTavernT?.("statusPanel.62f848f0") ?? "正文生成失败，可撤回这条输入后重发。"),
            action: debugButton,
        });
    }
    (view.presentationWarnings || []).forEach(function (warning, index) {
        alerts.push({ key: "w" + index, tone: "warning", text: warning });
    });

    const scriptSlot = view.mode === "script" && view.scriptProgress
        ? h(ScriptNavigation, { sessionId: p.props.sessionId, cursor: view.scriptProgress.cursor, total: view.scriptProgress.totalChunks, chunkSize: view.scriptProgress.chunkSize, busy: running || view.activity?.busy || view.regenInProgress })
        : view.mode === "story" && view.requestMode !== "sillytavern" && view.card.path
            ? h(BoundScriptJoin, { key: p.props.sessionId + ":" + view.card.path, sessionId: p.props.sessionId, cardPath: view.card.path, busy: running || view.activity?.busy || view.regenInProgress })
            : null;

    return h(tavernModernUi.workbenches.StatusPanel.StatusPanelUi, {
        hasCardPath: Boolean(view.card && view.card.path),
        worldBookDisabled: !view.card?.path || p.resourceLinkBusy || !p.currentResourceBinding || p.noWorldBook || p.unavailableWorldBook,
        onOpenCard: () => p.props.openStyleTab("dsh-tavern:cards", { cardPath: view.card.path }),
        onOpenWorldBook: p.openWorldBookDetail,
        resourceLinkError: p.resourceLinkError,
        backgroundWait: h(TavernBackgroundWait, { sessionId: p.props.sessionId, activity: view.activity }),
        saveUpgrade: h(TavernSaveUpgrade, { key: p.props.sessionId, sessionId: p.props.sessionId, busy: running || view.activity?.busy || settle === "running" }),
        alerts: alerts,
        cardAppDock: h(TavernCardAppDock, { key: p.props.sessionId, sessionId: p.props.sessionId, active: p.props.active !== false }),
        runtimeSlot: h(TavernPersistentStatusRuntime, { sessionId: p.props.sessionId, view: view, executeSlash: p.props.executeSlash, panels: view.statusBarPlacement === "body" ? "pinned" : "all", section: true }),
        scriptSlot: scriptSlot,
        storyGraphSlot: h(StoryGraphStatusSection, {
            sessionId: p.props.sessionId,
            revision: view.revision || view.storageRevision || (view.messages && view.messages.length) || 0,
            openStoryGraph: function () { p.props.openStyleTab("dsh-tavern:story-graph", { mode: "live" }); }
        }),
        guides: guides,
        guideDraft: p.guideDraft,
        guideBusy: p.guideBusy,
        guideError: p.guideError,
        guideNotice: p.guideNotice,
        guideInputRef: p.guideInputRef,
        onGuideDraftChange: p.setGuideDraft,
        onAddGuide: p.addGuide,
        onRemoveGuide: p.removeGuide,
        onOpenGuideLibrary: () => p.props.openStyleTab("dsh-tavern:guide-library"),
        onSaveGuideLibrary: p.saveGuideLibrary,
        pluginTasksSlot: h(TavernPluginTasks, { sessionId: p.props.sessionId, activity: view.activity, busy: running || view.activity?.busy || view.activity?.phase === "pending" }),
        pluginSectionsSlot: h(TavernPluginStatusSections, { sessionId: p.props.sessionId }),
        mvuSlot: h(TavernMvuVariables, { sessionId: p.props.sessionId, view: view }),
        running: running,
        onFocusGuide: function () { window.dispatchEvent(new CustomEvent("dsh-fork-focus-guide")); },
        onAdjustCardStyle: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-adjust-card-style", { detail: { card: view.card } })); },
        onOpenPresets: function () { p.props.openStyleTab("dsh-tavern:presets", { section: "preset" }); },
        debugButton: h(TavernDebugButton, { sessionId: p.props.sessionId, turn: p.latestDebugTurn, className: "fork-status-link", label: (globalThis.__dshTavernT?.("common.b60cdae2") ?? "交给调试 Agent") }),
    });
}
