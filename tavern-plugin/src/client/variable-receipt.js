// the variable receipt dialog (UI rendered by src/ui/chat/VariableReceipt.tsx).

const VARIABLE_MISSING = (globalThis.__dshTavernT?.("variableReceipt.7e10add3") ?? "（不存在）");
const VARIABLE_HIDDEN_ROOTS = /^\/(?:delta_data|display_data|schema)(?:\/|$)/;

function variableText(value) {
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value === VARIABLE_MISSING ? "" : value;
    try { return JSON.stringify(value); } catch (_error) { return String(value); }
}

function variableParse(text) {
    if (!/^\s*[\[{]/.test(text)) return null;
    try { const parsed = JSON.parse(text); return parsed && typeof parsed === "object" ? parsed : null; } catch (_error) { return null; }
}

function receiptSummaryChanges(changes, visibility) {
    const hasHidden = hasMvuVisibilityRules(visibility);
    return changes.filter(function (change) {
        return typeof change?.path === "string" && change.path.startsWith("/") && change.path !== "/" &&
            !change.hidden && !VARIABLE_HIDDEN_ROOTS.test(change.path) &&
            !matchMvuVisibilityRule(visibility, change.path, null) &&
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
    const rawReceipt = props.receipt || {};
    const receipt = props.visibility && typeof maskMvuReceipt === "function" ? maskMvuReceipt(rawReceipt, props.visibility) : rawReceipt;
    const changes = Array.isArray(receipt.changes) ? receipt.changes : [];
    const summary = useVariableReceiptSummary({ ...props, receipt }, changes);
    return React.createElement(tavernModernUi.chat.VariableReceiptUi, {
        receipt,
        busy: props.busy,
        summary
    });
}

// Re-settle this round: a circular-arrow icon beside the dialog title (latest round only).
function VariableRetryButton(props) {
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
                title: (globalThis.__dshTavernT?.("common.99ce49ca") ?? "重新结算变量"),
                description: (globalThis.__dshTavernT?.("common.9f08d4e9") ?? "指导意见（选填），仅对本次结算生效。正文保持不变。"),
                placeholder: (globalThis.__dshTavernT?.("common.12a49b24") ?? "例如：这轮还没有交付物品，不要扣除库存。"),
                allowEmpty: true,
                maxLength: 4000,
                confirmLabel: (globalThis.__dshTavernT?.("common.dc633887") ?? "重新结算"),
                onSubmit: function (guidance) { return rpc("retrySettlement", { turn: props.turn, guidance: guidance }, props.sessionId); }
            });
            liveTavernView.invalidate(props.sessionId);
        } catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.3534f0c5") ?? "重试变量结算"), error); }
        finally { setRetrying(false); }
    }
    return React.createElement(tavernModernUi.chat.VariableRetryButtonUi, {
        status,
        busy: props.busy,
        retrying,
        onClick: retry
    });
}
