function TavernTurnRepairDraft({ sessionId, input, inputActions }) {
    React.useEffect(() => {
        if (!navigator.locks || !input?.state || typeof input.setDraft !== "function") return;
        let storage;
        try { storage = window.localStorage; } catch (_) { return; }
        const ownerKey = "dsh-tavern:turn-repair-draft:client";
        const receiptKey = "dsh-tavern:turn-repair-draft:" + sessionId;
        let stopped = false;
        let busy = false;
        let pending = false;
        let retry;
        const active = () => !stopped && !document.hidden && !input.disposed;
        const empty = () => {
            const state = input.state.getSnapshot();
            const root = input.editor?.getRootElement?.();
            return active() && (!root || root.getClientRects().length > 0) && !input.editor?.isComposing?.() &&
                (!state.phase || state.phase === "plain") && state.draft === "" &&
                !state.attachmentIds?.length && !state.occurrences?.length;
        };
        async function recover() {
            if (!active()) return;
            try { if (!empty() && !storage.getItem(receiptKey)) return; } catch (_) { return; }
            if (busy) { pending = true; return; }
            busy = true;
            try {
                await navigator.locks.request(ownerKey, async () => {
                    if (!active()) return;
                    let client = storage.getItem(ownerKey);
                    if (!client) {
                        client = crypto.randomUUID();
                        storage.setItem(ownerKey, client);
                    }
                    const request = (action, id) => rpc("turnRepairDraft", { action, id, client }, sessionId);
                    const receipt = JSON.parse(storage.getItem(receiptKey) || "null");
                    // The native composer has no transactional transfer API. An interrupted
                    // installation may have succeeded, so keep its server claim parked.
                    if (receipt && !receipt.applied) return;
                    if (receipt) {
                        await request("received", receipt.id);
                        storage.removeItem(receiptKey);
                    }
                    if (!empty()) return;
                    const { id } = await request("peek");
                    if (!id || !empty()) return;
                    const revision = input.state.getSnapshot().draftRev;
                    const { text } = await request("claim", id);
                    if (!text) return;
                    if (!empty() || input.state.getSnapshot().draftRev !== revision) {
                        await request("release", id);
                        return;
                    }
                    storage.setItem(receiptKey, JSON.stringify({ id, applied: false }));
                    input.setDraft(text);
                    if (input.state.getSnapshot().draft !== text) return;
                    inputActions?.persistDraft?.();
                    storage.setItem(receiptKey, JSON.stringify({ id, applied: true }));
                    await request("received", id);
                    storage.removeItem(receiptKey);
                    input.notify?.("info", globalThis.__dshTavernT?.("turnRepairDraft.restored") ?? "已恢复被暂停的输入。请检查后手动发送。");
                });
            } catch (_) {
                if (!stopped) {
                    clearTimeout(retry);
                    retry = setTimeout(recover, 1500);
                }
            } finally {
                busy = false;
                if (pending && !stopped) {
                    pending = false;
                    void recover();
                }
            }
        }
        const offSignal = tavernSessionSignals.subscribe(sessionId, "turn-repair-draft", recover, undefined, recover);
        const offInput = input.state.subscribe(recover);
        document.addEventListener("visibilitychange", recover);
        void recover();
        return () => {
            stopped = true;
            clearTimeout(retry);
            offSignal?.();
            offInput?.();
            document.removeEventListener("visibilitychange", recover);
        };
    }, [sessionId, input, inputActions]);
    return null;
}
