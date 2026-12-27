const playerActionReference = "tavern-player-action";
const tavernCardReference = "tavern-card-ref";

function composerRefSpanFor(editor, ref) {
    let start = ref.offset;
    for (const atom of [...editor.projection.occurrences, ...editor.projection.quotes]) {
        if (atom.offset < ref.offset) start -= atom.length - 1;
    }
    return { start, end: start + 1 };
}

function removeTavernCardReference(input, occurrenceId) {
    if (!input || !input.draftEditor || (typeof input.canInsertReferences === "function" && !input.canInsertReferences()) || input.editor?.isComposing?.()) return;
    const refs = (input.state.getSnapshot().occurrences || []).filter(item => item.source === tavernCardReference);
    const ref = refs.find(item => item.occurrenceId === occurrenceId);
    if (ref && input.draftEditor.replaceText(composerRefSpanFor(input.draftEditor, ref), "")) input.focus();
}

const tavernCardChipCache = {
    cards: new Map(),
    loaded: false,
    inflight: null,
    version: 0,
    listeners: new Set()
};

function notifyTavernCardChipListeners() {
    tavernCardChipCache.version += 1;
    tavernCardChipCache.listeners.forEach(fn => { try { fn(); } catch (_) {} });
}

function refreshTavernCardChipCache() {
    if (typeof rpc !== "function") return Promise.resolve();
    if (tavernCardChipCache.inflight) return tavernCardChipCache.inflight;
    tavernCardChipCache.inflight = rpc("listCards", {}).then(result => {
        const next = new Map();
        for (const item of (result && Array.isArray(result.cards) ? result.cards : [])) {
            if (item && item.path) next.set(String(item.path), item);
        }
        tavernCardChipCache.cards = next;
        tavernCardChipCache.loaded = true;
        notifyTavernCardChipListeners();
    }, () => {}).finally(() => {
        tavernCardChipCache.inflight = null;
    });
    return tavernCardChipCache.inflight;
}

function useTavernCardChipMeta(path, fallbackLabel) {
    const [, setTick] = React.useState(0);
    React.useEffect(() => {
        if (!path) return;
        const onUpdate = () => setTick(n => n + 1);
        tavernCardChipCache.listeners.add(onUpdate);
        if (!tavernCardChipCache.loaded || !tavernCardChipCache.cards.has(path)) {
            void refreshTavernCardChipCache();
        }
        function onDataChanged(event) {
            if (typeof tavernDataChangeAffects === "function" && !tavernDataChangeAffects(event, ["cards"], "")) return;
            void refreshTavernCardChipCache();
        }
        if (typeof window !== "undefined") window.addEventListener("dsh-tavern-data-changed", onDataChanged);
        return () => {
            tavernCardChipCache.listeners.delete(onUpdate);
            if (typeof window !== "undefined") window.removeEventListener("dsh-tavern-data-changed", onDataChanged);
        };
    }, [path]);
    const entry = path ? tavernCardChipCache.cards.get(path) : null;
    const liveName = entry
        ? (typeof entry.displayName === "string" && entry.displayName.trim()
            ? entry.displayName.trim()
            : (typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : ""))
        : "";
    const hasImage = entry ? entry.hasImage !== false : true;
    return {
        label: liveName || String(fallbackLabel || path || "人物卡"),
        hasImage
    };
}

function TavernCardRefChip({ refItem, onRemove, onOpen }) {
    const [brokenUrl, setBrokenUrl] = React.useState("");
    const h = React.createElement;
    const path = String(refItem.ref || "");
    const meta = useTavernCardChipMeta(path, refItem.label);
    const label = meta.label;
    const coverUrl = path && meta.hasImage && typeof tavernCardImageUrl === "function" ? tavernCardImageUrl(path) : "";
    const broken = Boolean(coverUrl) && brokenUrl === coverUrl;
    const initial = label.trim().slice(0, 1) || "?";
    return h("span", {
        className: "fork-card-ref-chip",
        title: label + (path ? " · 点击查看人物卡详情" : ""),
        onMouseDown: event => event.preventDefault(),
        onClick: event => {
            event.stopPropagation();
            if (typeof onOpen === "function" && path) onOpen(path);
        }
    },
        coverUrl && !broken
            ? h("img", {
                className: "fork-card-ref-thumb",
                src: coverUrl,
                alt: "",
                decoding: "async",
                onError: () => setBrokenUrl(coverUrl)
            })
            : h("span", { className: "fork-card-ref-thumb is-fallback", "aria-hidden": true }, initial),
        h("span", { className: "fork-card-ref-label" }, label),
        h("button", {
            type: "button",
            className: "fork-card-ref-remove",
            "aria-label": "移除人物卡引用",
            onClick: event => {
                event.stopPropagation();
                onRemove();
            }
        }, "×")
    );
}

function createPlayerActionDrafts(send, allowed) {
    // The editor carries a native atomic reference and its readable clipboard text.
    // Only this live input shell owns the staged payload and its occurrence identity.
    const drafts = new WeakMap();
    const failed = new WeakMap();
    const references = snapshot => snapshot.occurrences.filter(ref => ref.source === playerActionReference);
    const recoverable = input => failed.get(input) || [];

    function insertion(input, snapshot) {
        const editor = input.draftEditor;
        if (snapshot.phase !== "plain" || input.disposed || typeof editor?.insertReference !== "function" ||
            !input.editor || editor.editor !== input.editor || input.editor.isComposing() ||
            !input.editor.getRootElement()?.isContentEditable) return null;
        if ("canInsertReferences" in input) {
            return typeof input.canInsertReferences === "function" && input.canInsertReferences() ? input.caretSpan() : null;
        }
        // The desktop shell predating quotes guards native insertions by captured revision.
        const projection = editor.projection;
        if (typeof input.insertReference !== "function" || typeof input.actions?.captureInsertion !== "function" ||
            typeof editor.replaceText !== "function" || !input.editor.isEditable?.() ||
            !projection || projection.quotes !== undefined || typeof projection.detectText !== "string" ||
            projection.clipboardText !== snapshot.draft || !Array.isArray(projection.occurrences) ||
            projection.occurrences.length !== snapshot.occurrences.length ||
            projection.occurrences.some((ref, i) => ref.occurrenceId !== snapshot.occurrences[i].occurrenceId)) return null;
        const span = input.actions.captureInsertion();
        return Number.isInteger(span?.draftRev) && span.draftRev === snapshot.draftRev &&
            Number.isInteger(span.start) && Number.isInteger(span.end) &&
            span.start >= 0 && span.start <= span.end && span.end <= projection.detectText.length ? span : null;
    }

    function spanFor(editor, ref) {
        let start = ref.offset;
        for (const atom of [...editor.projection.occurrences, ...(editor.projection.quotes ?? [])]) {
            if (atom.offset < ref.offset) start -= atom.length - 1;
        }
        return { start, end: start + 1 };
    }

    function bind(gameId, input) {
        const original = input.submit;
        const own = Object.hasOwn(input, "submit");
        function submit(...args) {
            const draft = drafts.get(input);
            if (draft?.sending) return;
            const snapshot = input.state.getSnapshot();
            const refs = references(snapshot);
            if (!refs.length) {
                try { if (typeof tavernSendMotion !== "undefined") tavernSendMotion.arm(gameId, input, args[1]); } catch (_) {}
                return original.apply(this, args);
            }
            if (args[1] !== "click" && args[1] !== "enter") {
                input.notify("error", "请使用输入框的发送键提交待发行动。");
                return;
            }
            if (!insertion(input, snapshot)) return;
            const [ref] = refs;
            if (refs.length !== 1 || ref.invalid || ref.occurrenceId == null || draft?.gameId !== gameId ||
                draft.ref !== ref.ref || draft.occurrenceId !== ref.occurrenceId) {
                input.notify("error", "待发行动已失效，请删除后重新加入。");
                return;
            }
            if (snapshot.attachmentIds.length || snapshot.occurrences.length > 1 || input.draftEditor.projection.quotes?.length) {
                input.notify("error", "待发行动可随文字发送，请先移除附件、引用或引文。");
                return;
            }
            void sendDraft(gameId, input, draft, snapshot, ref);
        }
        input.submit = submit;
        return () => {
            if (input.submit !== submit) return;
            if (own) input.submit = original;
            else delete input.submit;
        };
    }

    async function sendDraft(gameId, input, draft, snapshot, ref) {
        draft.sending = true;
        const before = snapshot.draft.slice(0, ref.offset);
        const after = snapshot.draft.slice(ref.offset + ref.length);
        const savedDraft = { text: snapshot.draft, references: [ref] };
        let clearedRev;
        try {
            // Leave Lexical's Enter update before clearing the editor.
            await Promise.resolve();
            const current = input.state.getSnapshot();
            if (current.draftRev !== snapshot.draftRev || current.attachmentIds.length ||
                !insertion(input, current) || input.draftEditor.projection.quotes?.length) return;
            if (!allowed(draft.owner, gameId)) throw new Error("此行动已不可用，请删除后重新选择。");
            const request = send(gameId, { plugin: draft.owner, name: draft.name, requestId: draft.requestId,
                payload: draft.payload, message: before + after, actionOffset: before.length });
            input.setDraft("");
            clearedRev = input.state.getSnapshot().draftRev;
            input.draftEditor.clearHistory();
            const result = await request;
            if (!result?.ok) throw new Error("行动未确认，请重试。");
            drafts.delete(input);
        } catch (error) {
            if (clearedRev !== undefined) {
                const latest = input.state.getSnapshot();
                const entry = { draft, savedDraft };
                if (latest.draftRev === clearedRev && canRestore(input, latest)) restore(input, entry);
                else {
                    failed.set(input, [...recoverable(input), entry]);
                    drafts.delete(input);
                }
            }
            input.notify("error", String(error?.message || error));
        } finally {
            draft.sending = false;
        }
    }

    function canRestore(input, snapshot) {
        return snapshot.draft === "" && !snapshot.attachmentIds.length && !snapshot.occurrences.length &&
            !input.draftEditor.projection.quotes?.length && insertion(input, snapshot) !== null;
    }

    function restore(input, { draft, savedDraft }) {
        input.setDraft(savedDraft);
        draft.occurrenceId = references(input.state.getSnapshot()).find(ref => ref.ref === draft.ref)?.occurrenceId;
        drafts.set(input, draft);
    }

    function recover(input, entry) {
        const entries = recoverable(input);
        if (!entries.includes(entry)) return;
        if (drafts.get(input)?.sending || !canRestore(input, input.state.getSnapshot())) {
            input.notify("error", "请先处理当前输入，再恢复发送失败的草稿。");
            return;
        }
        failed.set(input, entries.filter(item => item !== entry));
        restore(input, entry);
        input.focus();
    }

    function remove(input, occurrenceId) {
        const snapshot = input.state.getSnapshot();
        if (drafts.get(input)?.sending || !insertion(input, snapshot)) return;
        const ref = references(snapshot).find(item => item.occurrenceId === occurrenceId);
        if (ref && input.draftEditor.replaceText(spanFor(input.draftEditor, ref), "")) input.focus();
    }

    function stage(gameId, input, owner, { name, payload, requestId, label, details }) {
        if (drafts.get(input)?.sending) throw new Error("请等待当前行动发送完成。");
        if (![name, requestId, label].every(value => typeof value === "string" && value.trim() && value.length <= 256) ||
            typeof payload !== "object" || !payload || Array.isArray(payload)) throw new TypeError("待发行动缺少名称、参数、请求号或展示文字。");
        const draft = { gameId, owner, name, requestId, ref: crypto.randomUUID(), payload: JSON.parse(JSON.stringify(payload)) };
        const snapshot = input.state.getSnapshot();
        const editor = input.draftEditor;
        const caret = insertion(input, snapshot);
        if (!caret) throw new Error("请先完成当前输入，再加入待发行动。");
        // Use the shell's reference editor directly to omit the auto-added space
        // used by file chips. A collapsed span preserves any selected prose.
        let at = caret.end;
        for (const ref of references(snapshot).reverse()) {
            const span = spanFor(editor, ref);
            if (!editor.replaceText(span, "")) throw new Error("当前输入框无法加入待发行动。");
            if (span.start < at) at--;
        }
        const fullLabel = label.trim();
        const detail = typeof details === "string" ? details.trim().slice(0, 512) : "";
        // Existing order captions end in " × unit price · total". Keep the
        // full caption for copy and preview, and use the quantity on the chip.
        const caption = detail ? fullLabel : fullLabel.split(" × ", 1)[0].replaceAll(" · ", " ");
        const preview = detail ? fullLabel + " · " + detail : fullLabel;
        if (!editor.insertReference({ start: at, end: at },
            { source: playerActionReference, ref: draft.ref, label: caption, clipboardText: preview }, " ")) {
            throw new Error("当前输入框无法加入待发行动。");
        }
        draft.occurrenceId = references(input.state.getSnapshot()).find(ref => ref.ref === draft.ref)?.occurrenceId;
        drafts.set(input, draft);
        input.focus();
        return true;
    }
    return { bind, stage, remove, references, recover, recoverable };
}

const tavernPlayerActionDrafts = createPlayerActionDrafts(
    (gameId, args) => rpc("submitPlayerAction", args, gameId),
    tavernPluginAllowed
);

function TavernPlayerActionComposer({ sessionId, input, openCard }) {
    const [chips, setChips] = React.useState([]);
    const [cardChips, setCardChips] = React.useState([]);
    const [recovery, setRecovery] = React.useState([]);
    React.useLayoutEffect(() => tavernNativeComposer.bind(input, sessionId), [sessionId, input]);
    React.useLayoutEffect(() => tavernPlayerActionDrafts.bind(sessionId, input), [sessionId, input]);
    React.useLayoutEffect(() => {
        const editor = input.editor;
        if (!editor) return;
        function sync() {
            const root = editor.getRootElement();
            const snapshot = input.state.getSnapshot();
            const mounts = root?.querySelectorAll('[data-composer-chip="' + playerActionReference + '"]');
            const refs = tavernPlayerActionDrafts.references(snapshot);
            const next = refs.flatMap((ref, index) => mounts?.[index] ? [{ ref, mount: mounts[index] }] : []);
            setChips(previous => previous.length === next.length && previous.every((chip, index) =>
                chip.mount === next[index].mount && chip.ref.occurrenceId === next[index].ref.occurrenceId) ? previous : next);
            const cardMounts = root?.querySelectorAll('[data-composer-chip="' + tavernCardReference + '"]');
            const cardRefs = (snapshot.occurrences || []).filter(ref => ref.source === tavernCardReference);
            const nextCards = cardRefs.flatMap((ref, index) => cardMounts?.[index] ? [{ ref, mount: cardMounts[index] }] : []);
            setCardChips(previous => previous.length === nextCards.length && previous.every((chip, index) =>
                chip.mount === nextCards[index].mount && chip.ref.occurrenceId === nextCards[index].ref.occurrenceId) ? previous : nextCards);
            const pending = tavernPlayerActionDrafts.recoverable(input);
            setRecovery(previous => pending.length === 0 && previous.length === 0 ? previous : pending);
        }
        const offRoot = editor.registerRootListener(sync);
        const offDraft = input.state.subscribe(sync);
        const offNotice = input.notices.subscribe(sync);
        function onCardRenamed(event) {
            const detail = event && event.detail;
            if (!detail || !detail.oldPath || !detail.path || detail.oldPath === detail.path) return;
            const snapshot = input.state.getSnapshot();
            if (!snapshot || snapshot.phase !== "plain" || input.editor?.isComposing?.()) return;
            const matching = (snapshot.occurrences || []).filter(ref => ref.source === tavernCardReference && ref.ref === detail.oldPath);
            if (!matching.length) return;
            const nextClip = '@"' + detail.path + '"';
            const nextLabel = String(detail.name || detail.path).trim() || detail.path;
            const text = String(snapshot.draft || "");
            let nextText = "";
            let cursor = 0;
            const nextRefs = [];
            for (const ref of (snapshot.occurrences || [])) {
                nextText += text.slice(cursor, ref.offset);
                const nextOffset = nextText.length;
                if (ref.source === tavernCardReference && ref.ref === detail.oldPath) {
                    nextText += nextClip;
                    nextRefs.push({
                        source: ref.source,
                        ref: detail.path,
                        label: nextLabel,
                        clipboardText: nextClip,
                        offset: nextOffset,
                        length: nextClip.length
                    });
                } else {
                    const seg = text.slice(ref.offset, ref.offset + ref.length);
                    nextText += seg;
                    nextRefs.push({
                        source: ref.source,
                        ref: ref.ref,
                        label: ref.label,
                        clipboardText: ref.clipboardText,
                        offset: nextOffset,
                        length: seg.length
                    });
                }
                cursor = ref.offset + ref.length;
            }
            nextText += text.slice(cursor);
            input.setDraft({ text: nextText, references: nextRefs });
            void refreshTavernCardChipCache();
        }
        if (typeof window !== "undefined") window.addEventListener("dsh-tavern-card-renamed", onCardRenamed);
        sync();
        return () => {
            if (typeof window !== "undefined") window.removeEventListener("dsh-tavern-card-renamed", onCardRenamed);
            offNotice(); offDraft(); offRoot();
        };
    }, [input]);
    const h = React.createElement;
    const portals = chips.map(({ ref, mount }) => ReactDOM.createPortal(
        h("span", { className: "fork-action-chip", onMouseDown: event => event.preventDefault() },
            ref.label !== ref.clipboardText
                ? h(HelpTip, { face: ref.label, label: "查看待发行动明细：" + ref.label, prefer: "up" }, ref.clipboardText)
                : h("span", { className: "fork-action-chip-label" }, ref.label),
            h("button", { type: "button", className: "fork-action-chip-remove", "aria-label": "删除待发行动",
                onClick: event => { event.stopPropagation(); tavernPlayerActionDrafts.remove(input, ref.occurrenceId); } }, "×")),
        mount, ref.occurrenceId));
    const cardPortals = cardChips.map(({ ref, mount }) => ReactDOM.createPortal(
        h(TavernCardRefChip, {
            refItem: ref,
            onOpen: openCard,
            onRemove: () => removeTavernCardReference(input, ref.occurrenceId)
        }),
        mount, "card:" + ref.occurrenceId));
    return [...portals, ...cardPortals, ...recovery.map(entry => h("button", { type: "button", key: entry.draft.ref,
        onClick: () => tavernPlayerActionDrafts.recover(input, entry) },
        "恢复发送失败的草稿：" + entry.savedDraft.references[0].label))];
}
