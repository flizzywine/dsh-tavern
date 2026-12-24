// The Android editor is transient. The session's Lexical editor owns the draft,
// attachments, action payloads and submission, even when the sidebar is disabled.
function nativeComposerLabels(projection) {
    const atoms = [...projection.occurrences, ...projection.quotes].sort((a, b) => a.offset - b.offset);
    const labels = atoms.map(atom => atom.label || atom.text?.slice(0, 48) || "引用");
    if (projection.command) labels.unshift(projection.command.token);
    return labels;
}

function nativeComposerQuickItems(items, limit) {
    if (!Array.isArray(items)) return [];
    const result = [];
    for (const item of items) {
        const value = String(item ?? "").trim();
        if (!value) continue;
        result.push(value);
        if (result.length >= limit) break;
    }
    return result;
}

// Native chips occupy one U+FFFC each, just like detectText. Edit only the
// gaps between surviving chips, right to left, to retain Lexical node identities.
function applyNativeComposerText(input, original, result) {
    const text = result.text;
    const old = original.split("\ufffc");
    if (old.length === 1) {
        if (original !== text) input.setDraft(text.replaceAll("\ufffc", ""));
        return;
    }
    const offsets = [];
    let cursor = 0;
    for (const part of old) {
        cursor += part.length;
        offsets.push(cursor++);
    }
    const edits = [];
    let start = 0, from = 0;
    for (const chip of [...result.chips].sort((a, b) => a.at - b.at).concat({ index: old.length - 1, at: text.length })) {
        const end = offsets[chip.index];
        if (end === undefined || end < start || chip.at < from) throw new Error("引用位置已改变，请重新编辑。");
        const next = text.slice(from, chip.at).replaceAll("\ufffc", "");
        if (original.slice(start, end) !== next) edits.push({ start, end, next });
        start = end + 1;
        from = chip.at + 1;
    }
    for (const edit of edits.reverse()) {
        if (!input.draftEditor.replaceText({ start: edit.start, end: edit.end }, edit.next)) {
            throw new Error("无法更新引用旁的文字，请检查草稿。");
        }
    }
}

function createNativeComposer() {
    const editors = new Map();
    const positions = new WeakMap();
    let port = null, active = null, serial = 0;

    function arm(binding, on) {
        const root = binding.root;
        if (!root) return;
        root.toggleAttribute("data-dsh-native-composer", on);
        if (on) root.setAttribute("inputmode", "none");
        else if (binding.mode === null) root.removeAttribute("inputmode");
        else root.setAttribute("inputmode", binding.mode);
    }

    function bind(input, sessionId) {
        if (typeof window === "undefined" || !window.DshTavernNative || !input?.editor?.registerRootListener) return;
        const binding = { input, sessionId };
        const off = input.editor.registerRootListener(root => {
            if (binding.root) {
                if (port) arm(binding, false);
                editors.delete(binding.root);
            }
            binding.root = root;
            if (!root) return;
            binding.mode = root.getAttribute("inputmode");
            editors.set(root, binding);
            if (port) arm(binding, true);
        });
        return () => {
            off();
            if (binding.root) {
                if (port) arm(binding, false);
                editors.delete(binding.root);
            }
            if (active?.binding === binding) port?.postMessage(JSON.stringify({ type: "close" }));
        };
    }

    function target(event) {
        if (!port || event.button !== 0 || event.defaultPrevented) return;
        const el = event.target;
        if (!el?.closest || el.closest('button, a, [role="button"], [data-composer-chip], [data-composer-overlay]')) return;
        const area = el.closest('[data-input-scroll]');
        if (!area || !area.closest('[data-composer-card]')) return;
        const root = area.querySelector('[data-composer-input]');
        if (root?.isContentEditable) return editors.get(root);
    }

    function preventFocus(event) {
        if (target(event)) event.preventDefault();
    }

    function open(event) {
        const binding = target(event);
        if (!binding || !event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        if (active) return;
        const { input, root } = binding;
        const snapshot = input.state.getSnapshot();
        const projection = input.draftEditor.projection;
        const text = projection.detectText;
        const last = positions.get(input);
        const card = root.closest("[data-composer-card]");
        const style = getComputedStyle(root);
        const rgb = style.color.match(/\d+/g)?.map(Number);
        const dark = rgb ? (rgb[0] + rgb[1] + rgb[2] > 390) : false;
        const primary = card.querySelector('button[class*="_primary"][aria-busy]');
        const color = primary && getComputedStyle(primary).backgroundColor.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        const accent = color && Math.max(...color.slice(1)) - Math.min(...color.slice(1)) > 30
            ? (+color[1] << 16) | (+color[2] << 8) | +color[3] : undefined;
        let quick = {};
        try {
            quick = globalThis.__dshTavernNativeQuickActions?.([binding.sessionId]) || {};
        } catch (_) {}
        const characters = nativeComposerQuickItems(quick.characters, 20);
        const suggestions = nativeComposerQuickItems(quick.suggestions, 12);
        const phrases = nativeComposerQuickItems(quick.phrases, 12);
        const request = ++serial;
        const message = {
            type: "open", request, text, dark, accent, sendMotion: typeof tavernSendMotion !== "undefined" && tavernSendMotion.enabled(), labels: nativeComposerLabels(projection),
            characters, suggestions, phrases,
            caret: last?.rev === snapshot.draftRev ? last.caret : text.length,
            attachments: snapshot.attachmentIds.length > 0,
            hint: root.getAttribute("data-placeholder") || globalThis.__dshTavernT?.("playControls.614e8ccb") || "下一步行动",
            sendLabel: globalThis.__dshTavernT?.("storyDirectorClient.1214d633") || "发送"
        };
        active = { binding, request, text, rev: snapshot.draftRev, root };
        port.postMessage(JSON.stringify(message));
    }

    function receive(result) {
        if (!active || active.request !== result.request) return;
        const { binding, text, rev, root } = active;
        active = null;
        if (result.type !== "result") return;
        const { input } = binding;
        if (input.state.getSnapshot().draftRev !== rev) {
            input.notify("error", "草稿已在别处更新，未覆盖或发送。");
            return;
        }
        try {
            applyNativeComposerText(input, text, result);
        } catch (error) {
            input.notify("error", error.message);
            return;
        }
        const updated = input.state.getSnapshot();
        positions.set(input, { rev: updated.draftRev, caret: result.caret });
        if (!result.send || (!updated.draft.trim() && !updated.attachmentIds.length)) return;
        // Let the host refresh its disabled/stop/steer/queue state before invoking
        // the exact same button used for ordinary clicks. Never click a stop button.
        window.requestAnimationFrame(() => {
            if (editors.get(root) !== binding || !root.isConnected || active ||
                input.state.getSnapshot().draftRev !== updated.draftRev) return;
            const button = root.closest("[data-composer-card]")?.querySelector('button[class*="_primary"][aria-busy="false"]');
            if (button && !button.disabled && !button.querySelector("svg rect")) {
                if (result.origin && typeof tavernSendMotion !== "undefined") {
                    try { tavernSendMotion.arm(binding.sessionId, input, "native", result.origin); } catch (_) {}
                }
                button.click();
            }
            else input.notify("info", "暂时无法发送，已保留草稿。");
        });
    }

    function install(view) {
        if (!view.DshTavernNative || view !== view.top) return;
        const doc = view.document;
        let channel;
        function detach() {
            if (port) for (const binding of editors.values()) arm(binding, false);
            port = active = null;
            channel?.close();
            channel = null;
        }
        function connect(event) {
            if (!event.isTrusted || event.source !== null || event.data !== "dsh-native-composer-v1" || event.ports.length !== 1) return;
            detach();
            const next = channel = event.ports[0];
            next.onmessage = message => {
                if (next !== channel) return;
                const data = JSON.parse(message.data);
                if (data.type === "attached") {
                    port = next;
                    for (const binding of editors.values()) arm(binding, true);
                } else if (data.type === "off") detach();
                else receive(data);
            };
            next.postMessage(JSON.stringify({ type: "ready" }));
        }
        view.addEventListener("message", connect);
        doc.addEventListener("pointerdown", preventFocus, true);
        doc.addEventListener("mousedown", preventFocus, true);
        doc.addEventListener("click", open, true);
        return () => {
            view.removeEventListener("message", connect);
            doc.removeEventListener("pointerdown", preventFocus, true);
            doc.removeEventListener("mousedown", preventFocus, true);
            doc.removeEventListener("click", open, true);
            channel?.postMessage(JSON.stringify({ type: "detach" }));
            detach();
        };
    }
    return { install, bind };
}

const tavernNativeComposer = createNativeComposer();
