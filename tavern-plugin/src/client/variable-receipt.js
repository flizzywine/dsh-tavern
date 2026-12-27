// the variable receipt dialog.
// Works for any MVU shape: the first path segment is the section ("剧情角色"), the
// segments between it and the field form a sub-heading ("鹿目圆 › 装备"), and each row
// shows the field name and "旧 → 新"; long text shows the new value in full and keeps
// the old value one click away. Object values render as nested key/value lists. Upstream's TavernMvuReceipt stays untouched for the
// non-play views; this only replaces what the fork dialog renders.

const VARIABLE_OPERATION_TAGS = { insert: (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"), add: (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"), delete: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), remove: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), move: (globalThis.__dshTavernT?.("common.591f3aa5") ?? "移动") };
const VARIABLE_MISSING = (globalThis.__dshTavernT?.("variableReceipt.7e10add3") ?? "（不存在）");
const VARIABLE_HIDDEN_ROOTS = /^\/(?:delta_data|display_data|schema)(?:\/|$)/;

function variableText(value) {
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value === VARIABLE_MISSING ? "" : value;
    try { return JSON.stringify(value); } catch (_error) { return String(value); }
}

function variableSegments(path) {
    const segments = String(path || "").split("/").slice(1).map(function (segment) { return segment.replace(/~1/g, "/").replace(/~0/g, "~"); });
    if (segments[0] === "stat_data") segments.shift();
    return segments.filter(function (segment) { return segment !== ""; });
}

function variableSegmentName(segment) {
    return /^\d+$/.test(segment) ? "#" + (Number(segment) + 1) : segment;
}

// { section, trail, key } for a change path. Array items read as "可能出现的敌人 #2".
function variableLabel(path) {
    const segments = variableSegments(path);
    if (!segments.length) return { section: "", trail: [], key: (globalThis.__dshTavernT?.("variableReceipt.4643f06e") ?? "全部变量") };
    let key = segments.pop();
    if (/^\d+$/.test(key) && segments.length) key = segments.pop() + " #" + (Number(key) + 1);
    const section = segments.length ? segments.shift() : "";
    return { section: section, trail: segments.map(variableSegmentName), key: key };
}

// Deep trails keep their first and last two steps: "A › … › Y › Z".
function variableTrail(trail) {
    const shown = trail.length > 4 ? [trail[0], "…"].concat(trail.slice(-2)) : trail;
    return shown.join(" › ");
}

function variableParse(text) {
    if (!/^\s*[\[{]/.test(text)) return null;
    try { const parsed = JSON.parse(text); return parsed && typeof parsed === "object" ? parsed : null; } catch (_error) { return null; }
}

function variableExpandable(value) {
    if (!value || typeof value !== "object") return false;
    const items = Array.isArray(value) ? value : Object.values(value);
    return items.length > 0 && (!Array.isArray(value) || items.some(function (item) { return item && typeof item === "object"; }));
}

// A whole object added or removed (a new character, an inventory entry) becomes one
// row per field under its own sub-heading, which carries the 新增 / 已移除 mark.
function variableExpand(changes) {
    const result = [];
    function walk(path, value, origin, depth) {
        if (depth < 4 && variableExpandable(value)) {
            (Array.isArray(value) ? value.map(function (item, index) { return [String(index), item]; }) : Object.entries(value)).forEach(function (entry) {
                walk(path + "/" + String(entry[0]).replace(/~/g, "~0").replace(/\//g, "~1"), entry[1], origin, depth + 1);
            });
            return;
        }
        const text = value !== null && typeof value === "object" ? JSON.stringify(value) : variableText(value);
        result.push(origin === "added" ? { path: path, before: "", after: text, origin: origin } : { path: path, before: text, after: "", origin: origin });
    }
    changes.forEach(function (change) {
        const before = variableText(change && change.before), after = variableText(change && change.after);
        const operation = String(change && change.operation || "");
        const removed = operation === "delete" || operation === "remove" || (before !== "" && after === "");
        const value = removed ? variableParse(before) : before === "" ? variableParse(after) : null;
        if (variableExpandable(value)) walk(String(change.path || ""), value, removed ? "removed" : "added", 0);
        else result.push(change || {});
    });
    return result;
}

function variableGroups(changes) {
    const sections = [], bySection = new Map();
    variableExpand(changes).forEach(function (change, index) {
        const label = variableLabel(change && change.path);
        let section = bySection.get(label.section);
        if (!section) { section = { name: label.section, groups: [], byTrail: new Map() }; bySection.set(label.section, section); sections.push(section); }
        const trailKey = label.trail.join("\u0000");
        let group = section.byTrail.get(trailKey);
        if (!group) { group = { trail: label.trail, rows: [] }; section.byTrail.set(trailKey, group); section.groups.push(group); }
        group.rows.push({ id: index, key: label.key, path: String(change && change.path || "/"), change: change || {} });
    });
    // A heading is marked when every row under it came from one added/removed object.
    function markOf(rows) {
        const origin = rows[0] && rows[0].change.origin;
        return origin && rows.every(function (row) { return row.change.origin === origin; }) ? origin : "";
    }
    sections.forEach(function (section) {
        section.groups.forEach(function (group) { group.mark = markOf(group.rows); });
        section.mark = markOf(section.groups.flatMap(function (group) { return group.rows; }));
    });
    // Loose top-level fields first, then sections in the order the Agent touched them.
    sections.sort(function (a, b) { return (a.name ? 1 : 0) - (b.name ? 1 : 0); });
    return sections;
}

function variableNumber(text) {
    return /^-?\d+(?:\.\d+)?$/.test(String(text).trim()) ? Number(text) : null;
}

// Objects arrive as JSON text; show them as nested "key value" lists instead of raw JSON.
// Arrays of plain values read as a comma list; nesting past four levels falls back to JSON.
function variableTree(h, value, depth) {
    if (value === null || typeof value !== "object") return variableText(value);
    const entries = Array.isArray(value) ? value.map(function (item, index) { return ["#" + (index + 1), item]; }) : Object.entries(value);
    if (!entries.length) return Array.isArray(value) ? (globalThis.__dshTavernT?.("variableReceipt.0b74aec2") ?? "（空列表）") : (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）");
    if (Array.isArray(value) && value.every(function (item) { return item === null || typeof item !== "object"; })) return value.map(variableText).join("、");
    if (depth >= 4) return JSON.stringify(value);
    return h("dl", { className: "fork-var-object" }, entries.flatMap(function (entry, index) {
        return [h("dt", { key: "k" + index }, entry[0]), h("dd", { key: "v" + index }, variableTree(h, entry[1], depth + 1))];
    }));
}

function variableRich(h, text, className) {
    let parsed = null;
    if (/^\s*[\[{]/.test(text)) { try { parsed = JSON.parse(text); } catch (_error) { parsed = null; } }
    if (!parsed || typeof parsed !== "object") return h("span", { className: className }, text);
    return h("div", { className: className + " fork-var-tree" }, variableTree(h, parsed, 0));
}

function VariableValue(props) {
    const h = React.createElement;
    const change = props.change;
    if (change && change.hidden && typeof change.hidden === "object") {
        const hidden = change.hidden;
        if (hidden.mode === "tiered") {
            if (!hidden.afterTier) return h("div", { className: "fork-var-value", "data-kind": "removed", "data-hidden-mode": "tiered" },
                h("span", { className: "fork-var-old" }, hidden.beforeTier || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")), h("span", { className: "fork-var-tag", "data-mark": "removed" }, (globalThis.__dshTavernT?.("variableReceipt.4e5c4958") ?? "已移除")));
            if (!hidden.beforeTier) return h("div", { className: "fork-var-value", "data-kind": "added", "data-hidden-mode": "tiered" },
                h("span", { className: "fork-var-new" }, hidden.afterTier), h("span", { className: "fork-var-tag", "data-mark": "added" }, (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增")));
            if (hidden.crossed) {
                const arrowBadge = hidden.direction === "up" ? (hidden.strength === "major" ? "↑↑" : "↑") : hidden.direction === "down" ? (hidden.strength === "major" ? "↓↓" : "↓") : "";
                return h("div", { className: "fork-var-value", "data-kind": "short", "data-hidden-mode": "tiered" },
                    h("span", { className: "fork-var-old" }, hidden.beforeTier), h("span", { className: "fork-var-arrow", "aria-hidden": true }, "→"),
                    h("span", { className: "fork-var-new" }, hidden.afterTier),
                    arrowBadge ? h("span", { className: "fork-var-delta", "data-sign": hidden.direction }, arrowBadge) : null);
            }
            const trendText = hidden.direction === "up" ? (hidden.strength === "major" ? (globalThis.__dshTavernT?.("variableReceipt.af52b446") ?? "大幅上升 ↑↑") : (globalThis.__dshTavernT?.("variableReceipt.d226a3cf") ?? "略有上升 ↑"))
                : hidden.direction === "down" ? (hidden.strength === "major" ? (globalThis.__dshTavernT?.("variableReceipt.6ec9b93e") ?? "大幅下降 ↓↓") : (globalThis.__dshTavernT?.("variableReceipt.1706cb2e") ?? "略有下降 ↓")) : "";
            return h("div", { className: "fork-var-value", "data-kind": "short", "data-hidden-mode": "tiered" },
                h("span", { className: "fork-var-new" }, hidden.afterTier),
                trendText ? h("span", { className: "fork-var-delta", "data-sign": hidden.direction }, trendText)
                    : h("span", { className: "fork-var-tag", "data-mark": "masked" }, (globalThis.__dshTavernT?.("variableReceipt.ab8eb95f") ?? "已发生变化")));
        }
        return h("div", { className: "fork-var-value", "data-kind": "short", "data-hidden-mode": hidden.mode || "masked" },
            hidden.direction
                ? h("span", { className: "fork-var-delta", "data-sign": hidden.direction }, String(hidden.text || ""))
                : h("span", { className: "fork-var-tag", "data-mark": hidden.after === "" ? "removed" : "masked" }, String(hidden.text || (globalThis.__dshTavernT?.("variableReceipt.ab8eb95f") ?? "已发生变化"))));
    }
    const before = variableText(change.before), after = variableText(change.after);
    const operation = String(change.operation || "");
    // Fields of an added/removed object: the heading carries the mark, the row just the value.
    if (change.origin === "added") return h("div", { className: "fork-var-value", "data-kind": "plain" }, variableRich(h, after, "fork-var-new"));
    if (change.origin === "removed") return h("div", { className: "fork-var-value", "data-kind": "plain" }, h("span", { className: "fork-var-old" }, before));
    const removed = operation === "delete" || operation === "remove" || (before !== "" && after === "");
    const added = !removed && (VARIABLE_OPERATION_TAGS[operation] === "新增" || before === "");
    if (removed) return h("div", { className: "fork-var-value", "data-kind": "removed" },
        h("span", { className: "fork-var-old" }, before || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")), h("span", { className: "fork-var-tag", "data-mark": "removed" }, operation === "delete" || operation === "remove" ? (globalThis.__dshTavernT?.("common.fb5fe1e2") ?? "已删除") : (globalThis.__dshTavernT?.("variableReceipt.f8a66770") ?? "已清空")));
    if (added) return h("div", { className: "fork-var-value", "data-kind": "added" },
        variableRich(h, after, "fork-var-new"), h("span", { className: "fork-var-tag", "data-mark": "added" }, (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增")));
    const beforeNumber = variableNumber(before), afterNumber = variableNumber(after);
    if (beforeNumber !== null && afterNumber !== null) {
        const delta = Math.round((afterNumber - beforeNumber) * 1000) / 1000;
        return h("div", { className: "fork-var-value", "data-kind": "number" },
            h("span", { className: "fork-var-old" }, before), h("span", { className: "fork-var-arrow", "aria-hidden": true }, "→"),
            h("span", { className: "fork-var-new" }, after),
            delta ? h("span", { className: "fork-var-delta", "data-sign": delta > 0 ? "up" : "down" }, (delta > 0 ? "+" : "−") + Math.abs(delta)) : null);
    }
    const multiline = /\n/.test(before + after);
    if (!multiline && before.length + after.length <= 24) return h("div", { className: "fork-var-value", "data-kind": "short" },
        h("span", { className: "fork-var-old" }, before), h("span", { className: "fork-var-arrow", "aria-hidden": true }, "→"),
        h("span", { className: "fork-var-new" }, after));
    // Medium values: old value on its own quiet line above the new one.
    if (!multiline && before.length <= 32 && after.length <= 32) return h("div", { className: "fork-var-value", "data-kind": "stacked" },
        h("span", { className: "fork-var-old" }, before), h("span", { className: "fork-var-new" }, after));
    return h("div", { className: "fork-var-value", "data-kind": "long" },
        variableRich(h, after, "fork-var-new"),
        h("details", { className: "fork-var-before" }, h("summary", null, (globalThis.__dshTavernT?.("variableReceipt.d1aa62c0") ?? "之前")), variableRich(h, before, "fork-var-old")));
}

function variableMark(h, mark) {
    return mark ? h("span", { className: "fork-var-tag", "data-mark": mark }, mark === "added" ? (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增") : (globalThis.__dshTavernT?.("variableReceipt.4e5c4958") ?? "已移除")) : null;
}

function VariableGroups(props) {
    const h = React.createElement;
    return variableGroups(props.changes).map(function (section, index) {
        return h("section", { key: "section:" + index, className: "fork-var-group" },
            section.name ? h("h4", { className: "fork-var-group-name" }, section.name, variableMark(h, section.groups.length === 1 && !section.groups[0].trail.length ? section.mark : "")) : null,
            section.groups.map(function (group, groupIndex) {
                return h("div", { key: "group:" + groupIndex, className: "fork-var-sub", "data-mark": group.mark || undefined },
                    group.trail.length ? h("div", { className: "fork-var-sub-name", title: group.trail.join(" › ") }, variableTrail(group.trail), variableMark(h, group.mark)) : null,
                    group.rows.map(function (row) {
                        return h("div", { key: row.id, className: "fork-var-row", title: row.path },
                            h("div", { className: "fork-var-key" }, row.key),
                            h(VariableValue, { change: row.change }));
                    }));
            }));
    });
}

function receiptSummaryChanges(changes, visibility) {
    const hasHidden = hasMvuVisibilityRules(visibility);
    return changes.filter(function (change) {
        return typeof change?.path === "string" && change.path.startsWith("/") && change.path !== "/" &&
            !change.hidden && !VARIABLE_HIDDEN_ROOTS.test(change.path) &&
            !matchMvuVisibilityRule(visibility, change.path, null) &&
            // A truncated object preview cannot be checked for hidden descendants.
            (!hasHidden || [change.before, change.after].every(value => !/^\s*[\[{]/.test(value) || variableParse(value)));
    });
}

function useVariableReceiptSummary({ sessionId, turn, visibility, receipt }, changes) {
    const extensionVersion = useTavernUiExtensions();
    const entries = tavernUiExtensions.variableReceiptSummaries(sessionId);
    const owners = JSON.stringify([...new Set(entries.map(entry => entry.owner))]);
    const diagnosticId = ["updated", "partial"].includes(receipt.status) ? receipt.diagnosticId : null;
    const [action, setAction] = React.useState(null);
    const request = JSON.stringify([sessionId, turn, diagnosticId, owners, visibility, extensionVersion]);
    React.useEffect(function () {
        if (!sessionId || !diagnosticId || owners === "[]") return;
        let active = true;
        rpc("pluginVariableReceiptAction", { turn, diagnosticId, owners: JSON.parse(owners) }, sessionId).then(function (reply) {
            if (active && reply?.action) setAction({ request, ...reply.action });
        }, function () {});
        return function () { active = false; };
    }, [request]);
    if (!entries.length || !changes.length) return null;
    const eligible = receiptSummaryChanges(changes, visibility);
    if (!eligible.length) return null;
    const visible = Object.freeze(eligible.map(({ path, before, after, operation }) =>
        Object.freeze({ path, before: variableText(before), after: variableText(after), operation: variableText(operation) })));
    for (const { owner, summarize } of entries) {
        try {
            const playerAction = action?.request === request && action.owner === owner
                ? Object.freeze({ name: action.name, values: Object.freeze(action.values) }) : undefined;
            const result = summarize(Object.freeze({ turn, changes: visible, playerAction }));
            if (typeof result?.then === "function") { Promise.resolve(result).catch(() => {}); continue; }
            if (typeof result?.text !== "string" || !result.text.trim() || !Array.isArray(result.coveredPaths)) continue;
            const paths = new Set(result.coveredPaths);
            const covered = new Set(eligible.filter(change => paths.has(change.path)));
            if (covered.size) return { text: result.text.trim(), covered };
        } catch (_error) { /* An optional card summary must not interrupt the receipt. */ }
    }
    return null;
}

function VariableReceipt(props) {
    const h = React.createElement;
    const rawReceipt = props.receipt || {};
    const receipt = props.visibility && typeof maskMvuReceipt === "function" ? maskMvuReceipt(rawReceipt, props.visibility) : rawReceipt;
    const changes = Array.isArray(receipt.changes) ? receipt.changes : [];
    const summary = useVariableReceiptSummary({ ...props, receipt }, changes);
    const covered = change => summary.covered.has(change);
    const ordinary = summary ? changes.filter(change => !covered(change)) : changes;
    const sideEffects = (Array.isArray(receipt.sideEffects) ? receipt.sideEffects : []).filter(function (change) { return !VARIABLE_HIDDEN_ROOTS.test(String(change && change.path || "")); });
    const failures = Array.isArray(receipt.failures) ? receipt.failures : [];
    const missingRequiredTools = Array.isArray(receipt.missingRequiredTools) ? receipt.missingRequiredTools.filter(Boolean) : [];
    const status = ["pending", "updated", "partial", "error", "stale", "interrupted", "unchanged"].includes(receipt.status) ? receipt.status : "unchanged";
    const notices = {
        pending: props.busy ? (globalThis.__dshTavernT?.("variableReceipt.2f8a7cbc") ?? "正在结算本轮变量…") : (globalThis.__dshTavernT?.("variableReceipt.2d845389") ?? "变量结算排队中，等待后台处理。"),
        interrupted: (globalThis.__dshTavernT?.("variableReceipt.28006f03") ?? "变量结算被中断，本轮变量可能没有更新。"),
        partial: (globalThis.__dshTavernT ? globalThis.__dshTavernT("variableReceipt.17b155c9", { p0: failures.length }) : ("有 " + failures.length + " 项变量没能写入，其余已更新。")),
        error: (globalThis.__dshTavernT?.("variableReceipt.22552881") ?? "变量更新失败，本轮变量没有变化。"),
        stale: (globalThis.__dshTavernT?.("variableReceipt.a75644f0") ?? "这次结算已过期，没有覆盖当前状态。"),
        unchanged: changes.length ? "" : (globalThis.__dshTavernT?.("variableReceipt.c1419328") ?? "本轮没有需要更新的变量。"),
        updated: changes.length ? "" : (globalThis.__dshTavernT?.("variableReceipt.d9c63a5b") ?? "变量已更新（旧记录没有明细）。")
    };
    const runtime = (status === "error" || status === "partial") && Array.isArray(receipt.runtimeDiagnostics)
        ? receipt.runtimeDiagnostics.filter(function (item) { return item && item.message && ["warn", "error"].includes(item.level); }).slice(-3) : [];
    const noticeTone = status === "error" ? "error" : ["partial", "stale", "interrupted"].includes(status) ? "warning" : "info";
    const renderNotice = (text, tone, statusAttr) => (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Alert)
        ? h(tavernModernUi.UI.Alert, { tone, className: "fork-var-notice", "data-status": statusAttr }, text)
        : h("div", { className: "fork-var-notice", "data-status": statusAttr }, text);
    return h("div", { className: "fork-var-receipt", "data-status": status },
        notices[status] ? renderNotice(notices[status], noticeTone, status) : null,
        missingRequiredTools.length ? renderNotice("本轮有 " + missingRequiredTools.length + " 个必交插件结算工具未提交：" + missingRequiredTools.join("、"), "warning", "partial") : null,
        receipt.damper && typeof DamperReceiptSummary === "function" ? h(DamperReceiptSummary, { damper: receipt.damper }) : null,
        receipt.summary ? h("p", { className: "fork-var-reason" }, String(receipt.summary)) : null,
        failures.length || runtime.length ? h("ul", { className: "fork-var-failures" },
            failures.map(function (failure, index) {
                const label = variableLabel(failure.path || failure.command);
                return h("li", { key: "failure:" + index, title: String(failure.path || failure.command || "") },
                    h("strong", null, [label.section].concat(label.trail, [label.key]).filter(Boolean).join(" › ")), String(failure.message || (globalThis.__dshTavernT?.("common.5f76edc5") ?? "未知错误")));
            }),
            runtime.map(function (item, index) { return h("li", { key: "runtime:" + index }, h("strong", null, (globalThis.__dshTavernT?.("variableReceipt.cef81543") ?? "运行时")), String(item.message)); })) : null,
        summary ? h("p", { className: "fork-var-card-summary" }, summary.text) : null,
        ordinary.length ? h(VariableGroups, { changes: ordinary }) : null,
        summary ? h("details", { className: "fork-var-side-effects" },
            h("summary", null, (globalThis.__dshTavernT?.("variableReceipt.19b66825") ?? "查看已摘要的变量变化")),
            h(VariableGroups, { changes: changes.filter(covered) })) : null,
        sideEffects.length ? h("details", { className: "fork-var-side-effects" },
            h("summary", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("variableReceipt.b54c7958", { p0: sideEffects.length }) : ("人物卡脚本联动 · " + sideEffects.length + " 项"))),
            h(VariableGroups, { changes: sideEffects })) : null);
}

// Re-settle this round: a circular-arrow icon beside the dialog title (latest round only).
function VariableRetryButton(props) {
    const h = React.createElement;
    const [retrying, setRetrying] = React.useState(false);
    const status = props.status;
    async function retry() {
        if (retrying) return;
        setRetrying(true);
        try {
            if (status === "pending") {
                await rpc("retrySettlement", { turn: props.turn }, props.sessionId);
                liveTavernView.invalidate(props.sessionId);
                return;
            }
            await askTavernText({
                title: (globalThis.__dshTavernT?.("common.99ce49ca") ?? "重新结算变量"), description: (globalThis.__dshTavernT?.("common.9f08d4e9") ?? "指导意见（选填），仅对本次结算生效。正文保持不变。"),
                placeholder: (globalThis.__dshTavernT?.("common.12a49b24") ?? "例如：这轮还没有交付物品，不要扣除库存。"),
                allowEmpty: true, maxLength: 4000, confirmLabel: (globalThis.__dshTavernT?.("common.dc633887") ?? "重新结算"),
                onSubmit: function (guidance) { return rpc("retrySettlement", { turn: props.turn, guidance: guidance }, props.sessionId); }
            });
            liveTavernView.invalidate(props.sessionId);
        } catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.3534f0c5") ?? "重试变量结算"), error); }
        finally { setRetrying(false); }
    }
    const label = props.busy ? (globalThis.__dshTavernT?.("common.87b143ef") ?? "结算中…") : retrying ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : status === "pending" ? (globalThis.__dshTavernT?.("common.fd7386ab") ?? "重新投递结算") : ["error", "stale", "interrupted", "partial"].includes(status) ? (globalThis.__dshTavernT?.("common.3534f0c5") ?? "重试变量结算") : (globalThis.__dshTavernT?.("common.99ce49ca") ?? "重新结算变量");
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.IconButton) {
        return h(tavernModernUi.UI.IconButton, { name: "refresh", size: "sm", variant: "ghost", className: "fork-var-retry", "data-busy": props.busy || retrying || undefined, label, loading: retrying || props.busy, disabled: retrying || props.busy, onClick: retry });
    }
    return h("button", { type: "button", className: "fork-var-retry", "data-busy": props.busy || retrying || undefined, title: label, "aria-label": label, disabled: retrying || props.busy, onClick: retry });
}
