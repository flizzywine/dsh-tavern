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
    const [switchingId, setSwitchingId] = React.useState("");
    const [gateInput, setGateInput] = React.useState("");
    const [gateTesting, setGateTesting] = React.useState(false);
    const [gateResult, setGateResult] = React.useState(null);
    const [error, setError] = React.useState("");

    React.useEffect(function () {
        let alive = true;
        if (!props.sessionId) { setGraph(null); return; }
        rpc("getStoryGraphState", { sessionId: props.sessionId }).then(function (result) {
            if (!alive) return;
            const next = result && result.storyGraph ? result.storyGraph : null;
            setGraph(next);
        }).catch(function () { if (alive) setGraph(null); });
        return function () { alive = false; };
    }, [props.sessionId, props.revision]);

    if (!graph || !graph.currentNode) return null;

    function entryKindLabel(kind) {
        if (kind === "initvar") return "[initvar]";
        if (kind === "mvu_update") return "[mvu_update]";
        if (kind === "constant") return "常驻";
        return "关键词";
    }

    function renderBookDetails(book, badge, keyPrefix) {
        if (!book) return null;
        return h("details", {
            key: keyPrefix + ":" + book.path,
            style: {
                border: "1px solid color-mix(in srgb, currentColor 15%, transparent)",
                borderRadius: "6px",
                padding: "5px 8px",
                background: "color-mix(in srgb, currentColor 3%, transparent)"
            }
        },
            h("summary", { style: { cursor: "pointer", fontSize: "12px", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" } },
                badge ? h("span", { style: { fontSize: "10px", padding: "1px 5px", borderRadius: "4px", background: "color-mix(in srgb, currentColor 14%, transparent)" } }, badge) : null,
                h("strong", null, book.name),
                h("span", { style: { opacity: 0.7 } }, book.enabledCount + "/" + book.entryCount + " 条")
            ),
            h("div", { style: { display: "flex", flexDirection: "column", gap: "5px", marginTop: "6px" } },
                (book.entries || []).map(function (entry, idx) {
                    return h("details", {
                        key: String(entry.uid ?? idx),
                        style: {
                            border: "1px solid color-mix(in srgb, currentColor 11%, transparent)",
                            borderRadius: "5px",
                            padding: "4px 6px",
                            opacity: entry.enabled ? 1 : 0.55
                        }
                    },
                        h("summary", { style: { cursor: "pointer", fontSize: "11px", display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" } },
                            h("span", { style: { fontSize: "10px", padding: "0 4px", borderRadius: "3px", background: "color-mix(in srgb, currentColor 12%, transparent)", fontFamily: entry.kind === "initvar" || entry.kind === "mvu_update" ? "monospace" : undefined } }, entryKindLabel(entry.kind)),
                            h("span", { style: { fontWeight: 600 } }, entry.title),
                            entry.keys && entry.keys.length ? h("span", { style: { opacity: 0.68 } }, "关键词：" + entry.keys.join(" / ")) : null
                        ),
                        h("pre", {
                            style: {
                                margin: "5px 0 2px",
                                padding: "5px 6px",
                                borderRadius: "4px",
                                background: "color-mix(in srgb, currentColor 5%, transparent)",
                                fontSize: "11px",
                                lineHeight: 1.45,
                                whiteSpace: "pre-wrap",
                                wordBreak: "break-word",
                                maxHeight: "200px",
                                overflowY: "auto"
                            }
                        }, entry.content || "（空内容）")
                    );
                })
            )
        );
    }

    async function handleSwitch(targetNodeId) {
        if (!targetNodeId || targetNodeId === graph.currentNode.id || switchingId || props.busy) return;
        setSwitchingId(targetNodeId); setError(""); setGateResult(null);
        try {
            const result = await rpc("switchStoryGraphNode", { sessionId: props.sessionId, nodeId: targetNodeId });
            if (result && result.storyGraph) setGraph(result.storyGraph);
            liveTavernView.invalidate(props.sessionId);
        } catch (err) {
            setError(String(err && err.message || err));
        } finally { setSwitchingId(""); }
    }

    async function handleTestGate() {
        const text = String(gateInput || "").trim();
        if (!text || gateTesting || props.busy) return;
        setGateTesting(true); setError(""); setGateResult(null);
        try {
            const result = await rpc("testStoryGraphGate", { sessionId: props.sessionId, userText: text });
            setGateResult(result || null);
        } catch (err) {
            setError(String(err && err.message || err));
        } finally { setGateTesting(false); }
    }

    const trail = (graph.visitedNodes || []).map(function (n) { return n.title; }).join(" → ");
    const visitedSet = new Set((graph.visitedNodes || []).map(function (n) { return n.id; }));
    const nodesDetail = graph.nodesDetail || (graph.allNodes || []).map(function (n) { return { id: n.id, title: n.title, next: [], entry: { mode: "any", conditions: [] }, worldbook: null }; });
    const nodeTitleById = Object.create(null);
    nodesDetail.forEach(function (n) { nodeTitleById[n.id] = n.title; });
    const globalBooks = graph.globalWorldbooks || [];
    const activeBooks = globalBooks.concat(graph.activeWorldbook ? [graph.activeWorldbook] : []);
    const activeEntryTotal = activeBooks.reduce(function (acc, b) { return acc + (b.enabledCount || 0); }, 0);

    return h("section", { className: "fork-status-section" },
        h("header", null,
            h("h3", null, "剧情图"),
            h("span", { className: "fork-status-count" }, (graph.title || "") + " · " + nodesDetail.length + " 阶段")
        ),
        h("div", { style: { display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px" } },
            h("div", null,
                h("strong", null, "当前阶段："),
                graph.currentNode.title,
                h("span", { style: { fontSize: "11px", opacity: 0.65, marginLeft: "5px", fontFamily: "monospace" } }, graph.currentNode.id),
                graph.currentNode.isTerminal ? "（终局）" : ""
            ),
            trail ? h("div", { style: { opacity: 0.78, fontSize: "12px", lineHeight: 1.5 } }, "轨迹：", trail) : null,
            h("details", null,
                h("summary", { style: { cursor: "pointer", fontSize: "12px", fontWeight: 600 } },
                    "当前生效世界书（全局 " + globalBooks.length + " 本" + (graph.activeWorldbook ? " + 当前阶段 1 本" : "") + "，共 " + activeEntryTotal + " 条启用）"
                ),
                h("div", { style: { display: "flex", flexDirection: "column", gap: "6px", marginTop: "6px" } },
                    globalBooks.map(function (book) { return renderBookDetails(book, "全局", "active-global"); }),
                    graph.activeWorldbook ? renderBookDetails(graph.activeWorldbook, "当前阶段", "active-stage") : h("div", { style: { fontSize: "12px", opacity: 0.7 } }, "当前阶段无专属世界书")
                )
            ),
            h("details", { style: { marginTop: "2px" } },
                h("summary", { style: { cursor: "pointer", fontSize: "12px", fontWeight: 600, opacity: 0.9 } }, "导演调试（完整剧情图 / 试跑门控 / 手动切阶段）"),
                h("div", { style: { display: "flex", flexDirection: "column", gap: "10px", marginTop: "8px", fontSize: "12px" } },
                    (graph.nextCandidates || []).length
                        ? h("div", null,
                            h("div", { style: { fontWeight: 600, marginBottom: "4px" } }, "当前候选后继准入条件："),
                            graph.nextCandidates.map(function (cand) {
                                return h("div", { key: cand.nodeId, style: { marginBottom: "6px", paddingLeft: "6px", borderLeft: "2px solid color-mix(in srgb, currentColor 35%, transparent)", opacity: 0.92 } },
                                    h("div", { style: { fontWeight: 600 } }, cand.title, "（", cand.mode === "all" ? "全部满足" : "任一满足", "）"),
                                    (cand.conditions || []).map(function (cond) {
                                        return h("div", { key: cond.id, style: { opacity: cond.satisfied ? 1 : 0.75 } }, (cond.satisfied ? "✓ " : "○ ") + "[" + cond.id + "] " + cond.text);
                                    })
                                );
                            })
                        )
                        : h("div", { style: { opacity: 0.75 } }, "当前为终局节点，无后续候选阶段。"),

                    (graph.nextCandidates || []).length ? h("div", {
                        style: {
                            border: "1px solid color-mix(in srgb, currentColor 15%, transparent)",
                            borderRadius: "6px",
                            padding: "8px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px"
                        }
                    },
                        h("div", { style: { fontWeight: 600 } }, "试跑门控（Dry-Run，不修改存档）"),
                        h("div", { style: { display: "flex", gap: "6px" } },
                            h("input", {
                                type: "text",
                                value: gateInput,
                                disabled: gateTesting || props.busy,
                                placeholder: "输入玩家行动，测试会命中哪些准入条件…",
                                onChange: function (e) { setGateInput(e.target.value); },
                                onKeyDown: function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleTestGate(); } },
                                style: { flex: 1, minWidth: 0, fontSize: "12px", padding: "4px 6px" }
                            }),
                            h("button", {
                                type: "button",
                                className: "dsh-tavern-btn",
                                disabled: gateTesting || props.busy || !gateInput.trim(),
                                onClick: handleTestGate
                            }, gateTesting ? "评估中…" : "试跑")
                        ),
                        gateResult ? h("div", { style: { fontSize: "11px", lineHeight: 1.5, padding: "6px", borderRadius: "4px", background: "color-mix(in srgb, currentColor 5%, transparent)" } },
                            gateResult.error ? h("div", null, "门控失败：" + gateResult.error)
                                : gateResult.skipped ? h("div", null, "已跳过门控（无候选节点）")
                                : h(React.Fragment, null,
                                    h("div", { style: { fontWeight: 600 } },
                                        gateResult.switched
                                            ? "判定结果：将切换至「" + (nodeTitleById[gateResult.toNodeId] || gateResult.toNodeId) + "」(" + gateResult.toNodeId + ")"
                                            : "判定结果：留在当前阶段（未触发切换）"
                                    ),
                                    (gateResult.matches || []).length
                                        ? gateResult.matches.map(function (m, idx) {
                                            return h("div", { key: idx }, "• [" + m.nodeId + "/" + m.conditionId + "] " + m.evidence);
                                        })
                                        : h("div", { style: { opacity: 0.72 } }, "未命中任何条件")
                                )
                        ) : null
                    ) : null,

                    h("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
                        h("div", { style: { fontWeight: 600 } }, "完整剧情图 & 各阶段世界书（共 " + nodesDetail.length + " 阶段）："),
                        nodesDetail.map(function (node) {
                            const isCurrent = node.id === graph.currentNode.id;
                            const isVisited = visitedSet.has(node.id);
                            const statusText = isCurrent ? "当前" : isVisited ? "已访问" : "未解锁";
                            const nextLabels = (node.next || []).map(function (id) { return nodeTitleById[id] || id; });
                            const conds = node.entry && node.entry.conditions ? node.entry.conditions : [];
                            return h("div", {
                                key: node.id,
                                style: {
                                    border: isCurrent ? "1px solid currentColor" : "1px solid color-mix(in srgb, currentColor 18%, transparent)",
                                    borderRadius: "7px",
                                    padding: "7px 8px",
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: "5px",
                                    background: isCurrent ? "color-mix(in srgb, currentColor 6%, transparent)" : undefined
                                }
                            },
                                h("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" } },
                                    h("div", { style: { display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap", minWidth: 0 } },
                                        h("span", { style: { fontSize: "10px", padding: "1px 5px", borderRadius: "999px", background: "color-mix(in srgb, currentColor 14%, transparent)" } }, statusText),
                                        h("strong", null, node.title),
                                        h("span", { style: { fontSize: "10px", opacity: 0.65, fontFamily: "monospace" } }, node.id),
                                        node.isTerminal ? h("span", { style: { fontSize: "10px", opacity: 0.7 } }, "终局") : null
                                    ),
                                    !isCurrent ? h("button", {
                                        type: "button",
                                        className: "dsh-tavern-btn",
                                        disabled: Boolean(switchingId) || props.busy,
                                        onClick: function () { handleSwitch(node.id); },
                                        style: { flexShrink: 0, fontSize: "11px", padding: "2px 7px" }
                                    }, switchingId === node.id ? "切换中…" : "切到此阶段") : null
                                ),
                                h("div", { style: { fontSize: "11px", opacity: 0.78 } },
                                    nextLabels.length ? "→ " + nextLabels.join(" / ") : "终局（无后继）"
                                ),
                                conds.length ? h("div", { style: { fontSize: "11px", opacity: 0.8 } },
                                    "准入（" + (node.entry.mode === "all" ? "全满足" : "任一") + "）：" + conds.map(function (c) { return c.text; }).join("；")
                                ) : null,
                                node.worldbook ? renderBookDetails(node.worldbook, "阶段世界书", "node-wb:" + node.id) : null
                            );
                        })
                    ),

                    graph.lastGate && (graph.lastGate.matches && graph.lastGate.matches.length || graph.lastGate.error)
                        ? h("div", { style: { opacity: 0.85 } },
                            h("div", { style: { fontWeight: 600 } }, "最近门控（第 " + graph.lastGate.turn + " 轮）："),
                            graph.lastGate.error ? h("div", null, "降级原因：" + graph.lastGate.error) : null,
                            (graph.lastGate.matches || []).map(function (m, idx) {
                                return h("div", { key: idx }, "• [" + m.nodeId + "/" + m.conditionId + "] " + m.evidence);
                            })
                        )
                        : null,

                    (graph.transitions || []).length
                        ? h("div", { style: { opacity: 0.82 } },
                            h("div", { style: { fontWeight: 600 } }, "阶段切换历史："),
                            graph.transitions.slice(-6).map(function (t, idx) {
                                return h("div", { key: idx },
                                    "• 第 " + t.turn + " 轮：" + (nodeTitleById[t.from] || t.from) + " → " + (nodeTitleById[t.to] || t.to) + (t.reason === "manual" ? "（手动切换）" : "（自动门控）")
                                );
                            })
                        )
                        : null,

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
