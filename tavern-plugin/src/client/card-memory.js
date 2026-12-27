function TavernCardMemoryTab(props) {
    const h = React.createElement;
    const [memory, setMemory] = React.useState(null);
    const [query, setQuery] = React.useState("");
    const [error, setError] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [draft, setDraft] = React.useState(null);
    const askConfirm = useTavernConfirm(props.sessionId);
    const statuses = {
        unverified: (globalThis.__dshTavernT?.("cardMemory.0b48e4bd") ?? "待验证"),
        "static-validated": (globalThis.__dshTavernT?.("cardMemory.2234ccb5") ?? "静态校验通过"),
        "runtime-verified": (globalThis.__dshTavernT?.("cardMemory.b0d9a5b2") ?? "运行实测通过"),
        "user-confirmed": (globalThis.__dshTavernT?.("cardMemory.471cf94f") ?? "用户确认"),
    };
    const owner = React.useRef(props.sessionId);
    owner.current = props.sessionId;
    async function refresh() {
        const sessionId = props.sessionId;
        const result = await rpc("getCardMemory", { query: query }, sessionId);
        if (owner.current === sessionId) setMemory(result);
    }
    async function run(action) {
        setBusy(true); setError("");
        try { await action(); } catch (err) { setError(String(err.message || err)); }
        finally { setBusy(false); }
    }
    React.useEffect(function () {
        setMemory(null); setDraft(null); setError("");
        run(refresh);
    }, [props.sessionId]);
    async function editPreference(oldText) {
        const content = await askTavernText({
            title: oldText ? (globalThis.__dshTavernT?.("cardMemory.988cdfb7") ?? "修改改卡偏好") : (globalThis.__dshTavernT?.("cardMemory.d3123a54") ?? "添加改卡偏好"),
            initialValue: oldText || "",
            maxLength: 1000,
        });
        if (content === null || !content.trim()) return;
        await rpc("changeCardMemoryPreference", { action: oldText ? "replace" : "add", oldText: oldText, content: content }, props.sessionId);
        await refresh();
    }
    return h(tavernModernUi.workbenches.CardMemory.CardMemoryTabUi, {
        memory,
        query,
        error,
        busy,
        draft,
        statuses,
        onQueryChange: setQuery,
        onRefresh: () => run(refresh),
        onAddPreference: () => run(() => editPreference()),
        onEditPreference: content => run(() => editPreference(content)),
        onRemovePreference: content => run(async () => {
            if (await askConfirm((globalThis.__dshTavernT?.("cardMemory.7f4e5a82") ?? "之后改卡不再参考它。"), {
                title: (globalThis.__dshTavernT?.("cardMemory.901f9cea") ?? "移除这条改卡偏好？"),
                confirmText: (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"),
                danger: true,
                hide: "card-memory-preference",
            })) {
                await rpc("changeCardMemoryPreference", { action: "remove", oldText: content }, props.sessionId);
                await refresh();
            }
        }),
        onEditExperience: record => setDraft(record),
        onArchiveExperience: entry => run(async () => {
            if (await askConfirm((globalThis.__dshTavernT?.("cardMemory.2893ac6c") ?? "删除后不再检索或用于改卡，底层记录仍保留。"), {
                title: (globalThis.__dshTavernT?.("cardMemory.aba9d67e") ?? "删除这条改卡经验？"),
                confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),
                danger: true,
                hide: "card-memory-experience",
            })) {
                await rpc("changeCardMemoryExperience", { action: "archive", id: entry.id, scope: entry.scope }, props.sessionId);
                await refresh();
            }
        }),
        onPatchDraft: patch => setDraft(current => current ? Object.assign({}, current, patch) : current),
        onCloseDraft: () => setDraft(null),
        onSaveDraft: () => run(async () => {
            await rpc("changeCardMemoryExperience", Object.assign({}, draft, { action: "save" }), props.sessionId);
            setDraft(null);
            await refresh();
        }),
    });
}
