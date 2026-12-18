function createPlayerActionDrafts(send, allowed) {
    const drafts = new Map();
    const listeners = new Set();
    function update(gameId, draft) {
        if (draft) drafts.set(gameId, draft);
        else drafts.delete(gameId);
        listeners.forEach(listener => listener());
    }
    function bind(gameId, input) {
        const original = input.submit;
        const own = Object.hasOwn(input, "submit");
        function submit(...args) {
            const draft = drafts.get(gameId);
            if (!draft || (args[1] !== "click" && args[1] !== "enter")) return original.apply(this, args);
            void sendDraft(gameId, input, draft);
        }
        input.submit = submit;
        return () => {
            if (input.submit !== submit) return;
            if (own) input.submit = original;
            else delete input.submit;
        };
    }
    async function sendDraft(gameId, input, draft) {
        if (draft.sending || drafts.get(gameId) !== draft) return;
        const snapshot = input.state.getSnapshot();
        if (snapshot.phase && snapshot.phase !== "plain") return;
        if (snapshot.attachmentIds?.length) {
            update(gameId, { ...draft, error: "待发行动可随文字发送，请先移除附件。" });
            return;
        }
        const pending = { ...draft, sending: true, error: "" };
        update(gameId, pending);
        try {
            if (!allowed(draft.owner, gameId)) throw new Error("此行动已不可用，请取消后重新选择。");
            const result = await send(gameId, { plugin: draft.owner, name: draft.name, requestId: draft.requestId,
                payload: draft.payload, message: snapshot.draft || "" });
            if (!result?.ok) throw new Error("行动未确认，请重试。");
            if (drafts.get(gameId) !== pending) return;
            update(gameId, null);
            if (input.state.getSnapshot().draftRev === snapshot.draftRev &&
                input.state.getSnapshot().draft === snapshot.draft) input.setDraft("");
        } catch (error) {
            if (drafts.get(gameId) === pending) update(gameId, { ...draft, error: String(error?.message || error) });
        }
    }
    return {
        get: gameId => drafts.get(gameId) || null,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        bind,
        stage(gameId, owner, { name, payload, requestId, label }) {
            if (drafts.get(gameId)?.sending) throw new Error("请等待当前行动发送完成。");
            if (![name, requestId, label].every(value => typeof value === "string" && value.trim() && value.length <= 256) ||
                typeof payload !== "object" || !payload || Array.isArray(payload)) throw new TypeError("待发行动缺少名称、参数、请求号或展示文字。");
            update(gameId, { owner, name, requestId, label: label.trim(), payload: JSON.parse(JSON.stringify(payload)) });
            return true;
        },
        cancel(gameId) { if (!drafts.get(gameId)?.sending) update(gameId, null); },
        send(gameId, input) { const draft = drafts.get(gameId); if (draft) void sendDraft(gameId, input, draft); }
    };
}

const tavernPlayerActionDrafts = createPlayerActionDrafts(
    (gameId, args) => rpc("submitPlayerAction", args, gameId),
    tavernPluginAllowed
);

function TavernPlayerActionDraft({ sessionId, input }) {
    const read = () => tavernPlayerActionDrafts.get(sessionId);
    const draft = React.useSyncExternalStore(tavernPlayerActionDrafts.subscribe, read, read);
    const subscribeInput = React.useCallback(listener => input.state.subscribe(listener), [input]);
    const readInput = () => input.state.getSnapshot();
    const state = React.useSyncExternalStore(subscribeInput, readInput, readInput);
    const staged = Boolean(draft);
    React.useLayoutEffect(() => staged ? tavernPlayerActionDrafts.bind(sessionId, input) : undefined, [staged, sessionId, input]);
    if (!draft) return null;
    const h = React.createElement;
    const cancel = "取消待发行动";
    return h("div", { className: "fork-action-draft" },
        h("div", { className: "fork-action-draft-row", "aria-busy": Boolean(draft.sending) },
            h("span", { className: "fork-action-draft-label" }, draft.label),
            draft.sending ? h("span", { role: "status" }, "发送中…") : null,
            !draft.sending && !state.draft?.trim() ? h("button", { type: "button", onClick: () => tavernPlayerActionDrafts.send(sessionId, input) }, "发送行动") : null,
            h("button", { type: "button", title: cancel, "aria-label": cancel, disabled: draft.sending,
                onClick: () => { tavernPlayerActionDrafts.cancel(sessionId); input.focus?.(); } }, "×")),
        draft.error ? h("div", { className: "fork-action-draft-error", role: "alert" }, draft.error) : null);
}
