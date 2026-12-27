// the action row under each reply.
// Each reply's menu edits that reply. Regeneration and single-round rollback
// use the latest reply; historical rollback has its own action.

const RECEIPT_TITLES = {
    pending: (globalThis.__dshTavernT?.("turnActions.c2026374") ?? "变量结算中"), updated: (globalThis.__dshTavernT?.("turnActions.c0809daa") ?? "变量已更新"), partial: (globalThis.__dshTavernT?.("turnActions.98aef609") ?? "变量部分更新失败"), error: (globalThis.__dshTavernT?.("turnActions.6b57726e") ?? "变量更新失败"),
    stale: (globalThis.__dshTavernT?.("turnActions.53377752") ?? "变量结算已过期"), interrupted: (globalThis.__dshTavernT?.("common.a8ffd900") ?? "变量结算已中断"), unchanged: (globalThis.__dshTavernT?.("turnActions.bd3232a2") ?? "本轮无需更新变量")
};

// DSH turn of a reply: the host's fork map, else the Chat node carrying that message.
function dshTurnOf(view, messageId, chatTurn) {
    return Number(view && view.forkTurnsByMessageId && view.forkTurnsByMessageId[String(messageId || "")]) || Number(chatTurn) || 0;
}
function useChatTurn(props) {
    return props.useChat(function (state) {
        const nodes = state && state.legacy && state.legacy.nodes || [];
        for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i] && nodes[i].messageId === props.messageId) return Number(nodes[i].turn) || 0;
        return 0;
    });
}
function receiptForMessage(view, messageId, chatTurn) {
    const dshTurn = dshTurnOf(view, messageId, chatTurn);
    if (!dshTurn) return null;
    const storyTurn = tavernStoryTurnForDshTurn(view, dshTurn);
    const receipt = storyTurn ? tavernMvuReceiptForTurn(view, storyTurn) : null;
    return receipt ? { receipt: receipt, storyTurn: storyTurn } : null;
}

// Floating layer anchored to a button; closes on outside click and Esc.
function usePopover(open, setOpen, anchor, layer) {
    React.useEffect(function () {
        if (!open) return;
        function outside(event) { if (anchor.current && anchor.current.contains(event.target)) return; if (layer.current && layer.current.contains(event.target)) return; setOpen(false); }
        function escape(event) { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } }
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", escape, true);
        return function () { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true); };
    }, [open]);
}

function ReceiptButton(props) {
    const live = useLiveTavernView(props.sessionId, "receipt:" + String(props.messageId || ""));
    const view = live.view;
    const found = receiptForMessage(view, props.messageId, useChatTurn(props));
    return found ? React.createElement(TurnReceiptButton, { sessionId: props.sessionId, view, ...found }) : null;
}

function TurnReceiptButton({ sessionId, view, receipt, storyTurn }) {
    const h = React.createElement;
    const [open, setOpen] = React.useState(false);
    const status = RECEIPT_TITLES[receipt.status] ? receipt.status : "unchanged";
    const busy = Boolean(view && view.activity && view.activity.busy);
    const changes = Array.isArray(receipt.changes) ? receipt.changes.length : 0;
    const failures = Array.isArray(receipt.failures) ? receipt.failures.length : 0;
    const title = RECEIPT_TITLES[status] + (status === "updated" && changes ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.b873553e", { p0: changes }) : (" · " + changes + " 项")) : "") + (failures ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.3bb7c6f0", { p0: failures }) : (" · 失败 " + failures + " 项")) : "") + (globalThis.__dshTavernT?.("turnActions.734148ed") ?? "（点击查看详情）");
    const shown = status === "pending" && busy ? "running" : status;
    // Sliders icon + an inline count (not a corner badge); other states tint the icon.
    const detail = status === "updated" && changes ? (changes > 99 ? "99+" : String(changes)) : status === "partial" ? changes + "/" + (changes + failures) : "";
    const subtitle = (globalThis.__dshTavernT?.("common.f495347d") ?? "第 ") + storyTurn + (globalThis.__dshTavernT?.("common.d80c1ec5") ?? " 轮 · ") + (status === "updated" ? (changes ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: changes }) : (changes + " 项")) : (globalThis.__dshTavernT?.("turnActions.112f9867") ?? "已更新")) : status === "partial" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.04d03bab", { p0: changes, p1: failures }) : (changes + " 项 · 失败 " + failures + " 项")) : RECEIPT_TITLES[status]);
    const ReceiptTriggerUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.TurnReceiptTriggerUi;
    return h(React.Fragment, null,
        ReceiptTriggerUi
            ? h(ReceiptTriggerUi, { shown: shown, title: title, detail: detail || undefined, onClick: function () { setOpen(true); } })
            : h("button", { type: "button", className: "fork-receipt-icon", "data-receipt": shown, title: title, "aria-label": title, onClick: function () { setOpen(true); } },
                detail ? h("span", { className: "fork-receipt-count" }, detail) : null),
        open ? (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Dialog
            ? h(tavernModernUi.UI.Dialog, {
                open: true,
                size: "md",
                title: h(tavernModernUi.UI.Inline, { gap: 8, align: "center" },
                    h("span", null, globalThis.__dshTavernT?.("turnActions.64ebdebe") ?? "变量变化"),
                    h(tavernModernUi.UI.Text, { variant: "caption", tone: "secondary", className: "fork-dialog-subtitle", "data-status": status }, subtitle),
                    storyTurn === view?.settlementTurn ? h(VariableRetryButton, { sessionId, turn: storyTurn, status: status, busy }) : null),
                onClose: function () { setOpen(false); },
            }, h(VariableReceipt, { receipt, visibility: view && view.mvuVisibility, sessionId, turn: storyTurn, latest: storyTurn === view?.settlementTurn, busy }))
            : bodyPortal(h("div", { className: "fork-dialog-backdrop", onPointerDown: function (event) { if (event.target === event.currentTarget) setOpen(false); } },
                h("div", { className: "fork-dialog", role: "dialog", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.f3e3bc37", { p0: storyTurn }) : ("第 " + storyTurn + " 轮变量结算")),
                    ref: function (node) { if (node && !node.contains(document.activeElement)) node.focus(); }, tabIndex: -1,
                    onKeyDown: function (event) { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } } },
                    h("header", { className: "fork-dialog-head" },
                        h("div", { className: "fork-dialog-title" },
                            h("strong", null, (globalThis.__dshTavernT?.("turnActions.64ebdebe") ?? "变量变化")),
                            h("span", { className: "fork-dialog-subtitle", "data-status": status }, subtitle),
                            storyTurn === view?.settlementTurn ? h(VariableRetryButton, { sessionId, turn: storyTurn, status: status, busy }) : null),
                        h("button", { type: "button", className: "fork-dialog-close", "aria-label": (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: function () { setOpen(false); } }, "×")),
                    h("div", { className: "fork-dialog-body fork-var-body" },
                        h(VariableReceipt, { receipt, visibility: view && view.mvuVisibility, sessionId, turn: storyTurn, latest: storyTurn === view?.settlementTurn, busy })))))) : null);
}

function TurnMenu(props) {
    const h = React.createElement;
    const OverflowUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.TurnOverflowMenuUi;
    if (OverflowUi && props.onEdit && !props.latest) {
        return h(OverflowUi, {
            label: globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多",
            items: [{
                id: "edit",
                label: globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文",
                disabled: Boolean(props.editBusy),
                onSelect: props.onEdit
            }]
        });
    }
    const PopoverMenuUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.TurnPopoverMenuUi;
    if (PopoverMenuUi) {
        return h(PopoverMenuUi, { label: globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多" },
            !props.onEdit ? h(TavernEditBodyAction, props) : null,
            props.latest ? h(TavernUndoRollbackAction, props) : null,
            props.latest ? h(TavernRollbackAction, props) : null);
    }
    const [open, setOpen] = React.useState(false);
    const [position, setPosition] = React.useState(null);
    const anchor = React.useRef(null), layer = React.useRef(null);
    usePopover(open, setOpen, anchor, layer);
    function toggle() {
        if (!open && anchor.current) { const rect = anchor.current.getBoundingClientRect(); setPosition({ left: rect.left, top: rect.bottom + 4 }); }
        setOpen(!open);
    }
    return h("span", { "data-fork-turn": "more" },
        h("button", { ref: anchor, type: "button", className: "fork-turn-more", title: (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多"), "aria-label": (globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多"), "aria-haspopup": "menu", "aria-expanded": open, onClick: toggle }),
        open && position ? bodyPortal(h("div", { ref: layer, className: "fork-turn-menu", role: "menu", style: { left: position.left + "px", top: position.top + "px" },
            onClick: function (event) { if (event.target.closest("button:not(:disabled)")) window.setTimeout(function () { setOpen(false); }, 0); } },
            props.onEdit
                ? h("button", { type: "button", role: "menuitem", disabled: props.editBusy, onClick: props.onEdit }, (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文"))
                : h(TavernEditBodyAction, props),
            props.latest ? h(TavernUndoRollbackAction, props) : null,
            props.latest ? h(TavernRollbackAction, props) : null)) : null);
}

function CardWorkbenchTurnActions(props) {
    const h = React.createElement;
    const allowed = typeof props.useAccess !== "function" || props.useAccess("session/fork");
    const busy = React.useRef(false);
    const marker = React.useRef(null);
    const [forking, setForking] = React.useState(false);
    React.useLayoutEffect(function () {
        const tail = marker.current?.closest("[data-turn-tail]");
        if (!tail) return;
        tail.setAttribute("data-dsh-tavern-workbench-actions", "");
        return () => tail.removeAttribute("data-dsh-tavern-workbench-actions");
    }, []);
    async function fork() {
        if (busy.current) return;
        busy.current = true;
        setForking(true);
        try {
            const result = await rpc("forkCardWorkbench", { sessionId: props.sessionId, messageId: props.messageId }, props.sessionId);
            const sessionId = result.fork.sessionId;
            publishSessionMode(sessionId, "card");
            notifyTavernDataChanged(["sessions"], "conversation.workbench-fork");
            await props.openSession(sessionId);
        } catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("turnActions.e019c887") ?? "工作台对话分支"), error); }
        finally { busy.current = false; setForking(false); }
    }
    const label = (globalThis.__dshTavernT?.("turnActions.d7cd3faa") ?? "在新对话中分支");
    return h("span", { ref: marker, className: "dsh-tavern-workbench-turn-actions" },
        allowed && props.messageId ? h(DshUi.Tooltip, { label: forking ? (globalThis.__dshTavernT?.("turnActions.99eb83b7") ?? "正在创建分支…") : label, side: "bottom" },
            h("button", { type: "button", className: "dsh-tavern-message-fork", "aria-label": label, disabled: forking, onClick: fork },
                h(DshUi.IconBranchOutlineRegular))) : null);
}

function TurnActions(props) {
    const mode = useTavernSessionMode(props.sessionId);
    const latestMessageId = props.useChat(latestTavernAssistantMessageId);
    if (mode === "card") return React.createElement(CardWorkbenchTurnActions, props);
    if (!isPlayMode(mode) || !props.messageId) return null;
    const latest = props.messageId === latestMessageId;
    const h = React.createElement;
    return h("span", { className: "dsh-fork-turn-actions" },
        latest ? h("span", { "data-fork-turn": "edit", title: (globalThis.__dshTavernT?.("common.85a86377") ?? "编辑正文") }, h(TavernEditBodyAction, props)) : null,
        h("span", { "data-fork-turn": "receipt" }, h(ReceiptButton, props)),
        latest ? h(LatestReplyActions, props) : h(TurnMenu, props));
}

function LatestReplyVersionNav(props) {
    const h = React.createElement;
    const live = useLiveTavernView(props.sessionId, "reply-version:" + String(props.messageId || ""));
    const version = live.view && live.view.latestReplyVersion;
    const [switching, setSwitching] = React.useState(false);
    if (!version || Number(version.count) <= 1) return null;
    const count = Number(version.count);
    const current = Math.max(0, Math.min(count - 1, Number(version.swipeId) || 0));
    const busy = switching || Boolean(live.view && live.view.regenInProgress);
    async function select(nextSwipeId) {
        if (busy || nextSwipeId < 0 || nextSwipeId >= count || nextSwipeId === current) return;
        setSwitching(true);
        try {
            await rpc("switchReplyVersion", { swipeId: nextSwipeId, turn: version.turn, messageUid: version.messageUid }, props.sessionId);
            tavernErrorHub.resolve("切换正文版本");
        } catch (error) {
            tavernErrorHub.report("切换正文版本", error);
        } finally {
            liveTavernView.invalidate(props.sessionId);
            if (typeof tavernStoryInputChanged === "function") tavernStoryInputChanged(window, props.sessionId);
            setSwitching(false);
        }
    }
    const NavUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.ReplyVersionNavUi;
    if (NavUi) {
        return h(NavUi, { current: current, count: count, disabled: busy, onSelect: function (next) { void select(next); } });
    }
    return h("span", { className: "dsh-tavern-reply-version-nav", role: "group", "aria-label": "正文版本 " + (current + 1) + "/" + count },
        h("button", { type: "button", className: "dsh-tavern-reply-version-btn", disabled: busy || current <= 0, "aria-label": "上一版正文", title: "上一版正文", onClick: function () { void select(current - 1); } },
            h("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
                h("path", { d: "M10 3.5L5.5 8 10 12.5" }))),
        h("span", { className: "dsh-tavern-reply-version-count", "aria-live": "polite" }, (current + 1) + "/" + count),
        h("button", { type: "button", className: "dsh-tavern-reply-version-btn", disabled: busy || current >= count - 1, "aria-label": "下一版正文", title: "下一版正文", onClick: function () { void select(current + 1); } },
            h("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
                h("path", { d: "M6 3.5L10.5 8 6 12.5" }))));
}

function LatestReplyActions(props) {
    const h = React.createElement;
    return h(React.Fragment, null,
        props.onEdit ? null : h(LatestReplyVersionNav, props),
        h("span", { "data-fork-turn": "regen" }, h(CandidateAction, { ...props, only: "regen" })),
        h(TurnMenu, { ...props, latest: true }));
}

// ---------------------------------------------------------------------------
// joint progress belongs to the button; only native foreground
// compaction owns a history divider. Keep dismissible failures below the story.
const COMPACTION_TERMINAL_STATUSES = new Set(["completed", "partial", "failed", "deferred"]);
const compactionRuns = (function () {
    const runs = new Map(), listeners = new Set();
    let nextToken = 0;
    function emit() { listeners.forEach(function (fn) { fn(); }); }
    return {
        subscribe(fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
        get(sessionId) { return runs.get(sessionId) || null; },
        set(sessionId, value) { if (value) runs.set(sessionId, value); else runs.delete(sessionId); emit(); },
        start(sessionId, currentOperation) {
            const token = ++nextToken;
            const previousOperationId = currentOperation && currentOperation.id ? String(currentOperation.id) : null;
            const previousStatus = currentOperation && currentOperation.status ? String(currentOperation.status) : null;
            runs.set(sessionId, {
                phase: "running",
                token: token,
                startedAt: Date.now(),
                previousOperationId: previousOperationId,
                previousStatus: previousStatus,
                sawServerRunning: previousStatus === "running"
            });
            emit();
            return token;
        },
        finish(sessionId, token, nextValue) {
            const current = runs.get(sessionId);
            if (!current || (token !== undefined && token !== null && current.token !== token)) return false;
            if (nextValue) runs.set(sessionId, nextValue); else runs.delete(sessionId);
            emit();
            return true;
        }
    };
})();
function isServerCompactionSettled(local, operation) {
    if (!local || local.phase !== "running") return false;
    if (operation && operation.status === "running") return false;
    if (operation && COMPACTION_TERMINAL_STATUSES.has(operation.status)) {
        if (local.sawServerRunning || local.previousStatus === "running") return true;
        const operationId = operation.id ? String(operation.id) : null;
        if (operationId && operationId !== local.previousOperationId) return true;
        if (Number(operation.completedAt) > 0 && Number(local.startedAt) > 0 && Number(operation.completedAt) >= Number(local.startedAt)) return true;
        return false;
    }
    return Boolean(!operation && local.sawServerRunning);
}

// The native command outcome is diagnostic prose, not player copy. Keep the
// successful checkpoint available without exposing raw failure diagnostics.
// `data-fork-compaction` lets a later success supersede an earlier failure line (tavern.css).
function compactionSucceededRow(summary) {
    const CheckpointUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.CompactionCheckpointUi;
    if (CheckpointUi) {
        return React.createElement(CheckpointUi, { summary: summary || undefined, label: (globalThis.__dshTavernT?.("turnActions.ed73856a") ?? "已整理较早的剧情") });
    }
    if (!summary) return React.createElement("div", { className: "fork-compaction-line", "data-fork-compaction": "succeeded" },
        React.createElement("span", { className: "fork-compaction-text" }, (globalThis.__dshTavernT?.("turnActions.ed73856a") ?? "已整理较早的剧情")));
    return React.createElement("details", { className: "fork-compaction-result", "data-fork-compaction": "succeeded" },
        React.createElement("summary", { className: "fork-compaction-line" }, (globalThis.__dshTavernT?.("turnActions.ed73856a") ?? "已整理较早的剧情")),
        React.createElement("div", { className: "fork-compaction-summary" }, summary));
}
function ManualCompactionNodeView(props) {
    const data = props.node.data;
    const outcome = data.command.outcome;
    if (data.compaction && outcome?.kind !== "error") return compactionSucceededRow(data.compaction.summary);
    const phase = outcome === null ? "running" : outcome.kind === "error" ? "failed" : "ended";
    const fallback = { running: (globalThis.__dshTavernT?.("turnActions.6ed525d7") ?? "正在整理较早的剧情…"), failed: (globalThis.__dshTavernT?.("turnActions.883f3fa5") ?? "这次未能整理较早的剧情。"), ended: (globalThis.__dshTavernT?.("turnActions.51d00732") ?? "剧情整理已结束。") }[phase];
    const detail = phase === "failed" && outcome?.text
        ? (typeof debugViewOn === "function" && debugViewOn() ? compactionMessage(outcome.text) : compactionPlayerMessage(outcome.text))
        : "";
    const text = detail || fallback;
    const StatusUi = typeof tavernModernUi !== "undefined" && tavernModernUi?.chat?.ManualCompactionStatusUi;
    if (StatusUi) {
        return React.createElement(StatusUi, { phase: phase, text: text });
    }
    return React.createElement("div", { className: "fork-compaction-line", role: "status", "data-fork-compaction": phase },
        React.createElement("span", { className: "fork-compaction-text" },
            phase === "running" && typeof Spinner === "function" ? React.createElement(Spinner, { className: "fork-compaction-dots" }) : null,
            text));
}
// The 压缩上下文 button (and automatic compaction) land a native checkpoint without a
// command: it gets the same history row as a successful /compact.
function CompactionNodeView(props) {
    return compactionSucceededRow(props.node.data.summary);
}

function compactionMessage(message) {
    return String(message || "").replace(/Compacted (\d+) history items \(~([\d,]+) tokens\)\./g, function (_, count, tokens) {
        return (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.ad9b276e", { p0: count, p1: Number(tokens.replace(/,/g, "")).toLocaleString("en-US") }) : ("已压缩 " + count + " 条历史记录（原文约 " + Number(tokens.replace(/,/g, "")).toLocaleString("en-US") + " tokens）"));
    });
}
// Receipts carry host/provider prose (English, diagnostics). Players read known
// receipts as plain Chinese and anything else as its status; the 调试视图 shows the raw text.
function compactionPlayerMessage(message) {
    const text = String(message || "").trim();
    if (/^(No compactable history yet\.?|没有可压缩的历史)$/.test(text)) return (globalThis.__dshTavernT?.("turnActions.0d7878cd") ?? "暂时没有可以整理的较早剧情");
    if (/^Compacted \d+ history items/.test(text)) return compactionMessage(text);
    return /[A-Za-z]/.test(text) ? "" : text;
}
function compactionSideText(side) {
    if (!side) return (globalThis.__dshTavernT?.("turnActions.bd3488d0") ?? "等待中");
    if (side.status === "dispatching") return (globalThis.__dshTavernT?.("common.29e5e0e4") ?? "压缩中…");
    if (side.status === "pending") return (globalThis.__dshTavernT?.("turnActions.bd3488d0") ?? "等待中");
    const label = { succeeded: (globalThis.__dshTavernT?.("turnActions.cd6980f3") ?? "压缩完成"), skipped: (globalThis.__dshTavernT?.("turnActions.bfeb0832") ?? "无需压缩"), failed: (globalThis.__dshTavernT?.("turnActions.27a1b968") ?? "压缩失败") }[side.status] || (globalThis.__dshTavernT?.("turnActions.bd3488d0") ?? "等待中");
    if (debugViewOn()) return compactionMessage(side.message) || label;
    return side.status === "failed" ? label : compactionPlayerMessage(side.message) || label;
}
function compactionProgressTitle(operation) {
    return operation ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("turnActions.bf3cb852", { p0: compactionSideText(operation.foreground), p1: compactionSideText(operation.background) }) : ("前台：" + compactionSideText(operation.foreground) + "；后台：" + compactionSideText(operation.background))) : "";
}
function useCompactionState(sessionId, paths) {
    const local = React.useSyncExternalStore(compactionRuns.subscribe, function () { return compactionRuns.get(sessionId); });
    const live = useLiveTavernView(sessionId, "compaction:" + String(local && local.phase || ""), paths);
    const state = live.view && live.view.contextCompaction || null;
    const operation = state && state.operation || null;
    const serverRunning = Boolean(operation && operation.status === "running");
    const localRunning = Boolean(local && local.phase === "running");
    const settled = localRunning && isServerCompactionSettled(local, operation);
    React.useEffect(function () {
        if (!sessionId || !localRunning) return;
        if (serverRunning && !local.sawServerRunning) {
            compactionRuns.set(sessionId, Object.assign({}, local, {
                sawServerRunning: true,
                observedOperationId: operation && operation.id ? String(operation.id) : null
            }));
            return;
        }
        if (settled) {
            if (typeof compactionRuns.finish === "function" && local.token !== undefined) compactionRuns.finish(sessionId, local.token, null);
            else compactionRuns.set(sessionId, null);
        }
    }, [sessionId, local, localRunning, serverRunning, settled, operation && operation.id]);
    return {
        local: settled ? null : local,
        live: live,
        state: state,
        operation: operation,
        settled: settled,
        running: Boolean(serverRunning || (localRunning && !settled))
    };
}
