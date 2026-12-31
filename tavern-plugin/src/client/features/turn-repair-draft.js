function TavernTurnRepairDraft({ sessionId, input, inputActions }) {
    const [rows, setRows] = React.useState([]);
    const [busy, setBusy] = React.useState(false);
    const [failedId, setFailedId] = React.useState(null);
    const restore = React.useRef(null);
    const state = React.useSyncExternalStore(input.state.subscribe, input.state.getSnapshot);
    const empty = snapshot => snapshot.draft === "" && (!snapshot.phase || snapshot.phase === "plain") &&
        !snapshot.attachmentIds?.length && !snapshot.occurrences?.length;
    const label = globalThis.__dshTavernT?.("turnRepairDraft.restore") ?? "恢复到输入框";
    React.useLayoutEffect(() => {
        if (!navigator.locks || typeof input.setDraft !== "function") return;
        let storage;
        try { storage = window.localStorage; } catch (_) { return; }
        const ownerKey = "dsh-tavern:turn-repair-draft:client";
        const receiptKey = "dsh-tavern:turn-repair-draft:" + sessionId;
        let stopped = false, retry, generation = 0, delivered, interrupted;
        const active = () => !stopped && !input.disposed && !document.hidden;
        const writable = () => active() && !input.editor?.isComposing?.() &&
            input.editor?.getRootElement?.()?.getClientRects().length > 0 && empty(input.state.getSnapshot());
        function request(action, id) {
            let client = storage.getItem(ownerKey);
            if (!client) {
                client = crypto.randomUUID();
                storage.setItem(ownerKey, client);
            }
            return rpc("turnRepairDraft", { action, id, client }, sessionId);
        }
        const receipt = () => JSON.parse(storage.getItem(receiptKey) || "null");
        // A reload can land between the native draft write and its receipt.
        // Observe the persisted draft as soon as the host restores it.
        function confirmDraft(id, text) {
            if (input.state.getSnapshot().draft !== text || !text) return false;
            inputActions?.persistDraft?.();
            delivered = id;
            storage.setItem(receiptKey, JSON.stringify({ id, applied: true }));
            return true;
        }
        const retryRefresh = () => {
            clearTimeout(retry);
            retry = setTimeout(refresh, 1500);
        };
        async function acknowledge(id) {
            await request("received", id);
            storage.removeItem(receiptKey);
            delivered = undefined;
            interrupted = undefined;
        }
        function observeDraft() {
            if (!interrupted?.text || !active()) return;
            try { if (confirmDraft(interrupted.id, interrupted.text)) void refresh(); }
            catch (_) { retryRefresh(); }
        }
        async function refresh() {
            const version = ++generation;
            clearTimeout(retry);
            try {
                await navigator.locks.request(ownerKey, async () => {
                    if (!active() || version !== generation) return;
                    const pending = receipt();
                    if (delivered || pending?.applied) await acknowledge(delivered || pending.id);
                    else interrupted = pending;
                    const result = await request("list");
                    if (active() && version === generation) {
                        const current = result.rows || [];
                        const interruptedRow = interrupted && current.find(row => row.id === interrupted.id);
                        if (interruptedRow && confirmDraft(interruptedRow.id, interruptedRow.text)) {
                            await acknowledge(interruptedRow.id);
                            setRows(current.filter(row => row.id !== interruptedRow.id));
                        } else setRows(current);
                    }
                });
            } catch (_) {
                if (!stopped) retryRefresh();
            }
        }
        restore.current = async id => {
            if (!writable()) return;
            const revision = input.state.getSnapshot().draftRev;
            setBusy(true);
            setFailedId(null);
            try {
                await navigator.locks.request(ownerKey, async () => {
                    const unchanged = () => writable() && input.state.getSnapshot().draftRev === revision;
                    if (!unchanged()) return;
                    const pending = receipt();
                    if (delivered || pending?.applied) await acknowledge(delivered || pending.id);
                    const { text } = await request("claim", id);
                    if (!text) return;
                    if (!unchanged()) {
                        await request("release", id);
                        return;
                    }
                    storage.setItem(receiptKey, JSON.stringify({ id, text, applied: false }));
                    interrupted = undefined;
                    input.setDraft(text);
                    if (!confirmDraft(id, text)) throw new Error("Draft write was declined");
                    setRows(rows => rows.map(row => row.id === id ? { ...row, text: "", canRestore: false } : row)
                        .filter(row => row.canRestore || row.attachments.length));
                    await acknowledge(id);
                    input.focus?.();
                });
            } catch (_) {
                if (!stopped) setFailedId(id);
            } finally {
                if (!stopped) {
                    setBusy(false);
                    void refresh();
                }
            }
        };
        // Read before subscribing so the first native hydration can complete a receipt.
        try { interrupted = receipt(); } catch (_) {}
        const offDraft = input.state.subscribe(observeDraft);
        const offSignal = tavernSessionSignals.subscribe(sessionId, "turn-repair-draft", refresh, undefined, refresh);
        document.addEventListener("visibilitychange", refresh);
        void refresh();
        return () => {
            stopped = true;
            clearTimeout(retry);
            offDraft();
            offSignal?.();
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [sessionId, input, inputActions]);
    const h = React.createElement;
    return rows.map(row => {
        const imageNames = globalThis.__dshTavernT?.("turnRepairDraft.image") ?? "图片";
        return h("div", { key: row.id, className: "dsh-tavern-turn-repair-input", "data-turn-repair-input": row.id },
            h("span", null, globalThis.__dshTavernT?.("turnRepairDraft.retained") ?? "已保留的输入"),
            row.text ? h("div", { className: "dsh-tavern-user-bubble" }, row.text) : null,
            row.attachments.length ? h("div", { className: "dsh-tavern-turn-repair-attachments" }, renderTavernUserAttachments({ sessionId }, row.attachments, "end"),
                row.attachments.map(({ attachment }, index) => {
                    const name = attachment.name || imageNames;
                    const query = new URLSearchParams({ sessionId, inputId: row.id, attachmentId: attachment.attachmentId, name: attachment.name || "" });
                    return h("a", { key: index, className: "dsh-tavern-btn", download: name,
                        href: "/api/dsh-tavern/turn-repair-attachment?" + query },
                    globalThis.__dshTavernT?.("turnRepairDraft.download", { name }) ?? ("下载 " + name));
                }),
                h("span", null, globalThis.__dshTavernT?.("turnRepairDraft.reattach") ?? "请在发送前重新添加所需附件。")) : null,
            row.canRestore ? h("button", { type: "button", className: "dsh-tavern-btn",
                disabled: busy || !empty(state), onClick: () => void restore.current?.(row.id),
                title: !empty(state) ? (globalThis.__dshTavernT?.("turnRepairDraft.draftOccupied") ?? "请先处理输入框里的现有草稿。") : undefined }, label) : null,
            failedId === row.id ? h("span", { role: "status" }, globalThis.__dshTavernT?.("turnRepairDraft.failed") ?? "恢复输入失败，请重试。") : null);
    });
}
