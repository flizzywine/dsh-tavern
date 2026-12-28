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

function parseNativeColor(raw) {
    if (typeof raw !== "string") return undefined;
    const text = raw.trim();
    const hex = text.match(/^#([0-9a-f]{6})$/i);
    if (hex) {
        const value = parseInt(hex[1], 16);
        const r = (value >> 16) & 255, g = (value >> 8) & 255, b = value & 255;
        return Math.max(r, g, b) - Math.min(r, g, b) > 30 ? value : undefined;
    }
    const rgb = text.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!rgb) return undefined;
    const r = +rgb[1], g = +rgb[2], b = +rgb[3];
    return Math.max(r, g, b) - Math.min(r, g, b) > 30 ? (r << 16) | (g << 8) | b : undefined;
}

function readNativeEditorTheme(root) {
    const doc = typeof document !== "undefined" ? document : null;
    const input = root || doc?.querySelector?.("[data-composer-card] [data-composer-input]") || doc?.body;
    const style = input && typeof getComputedStyle === "function" ? getComputedStyle(input) : null;
    const rgb = style?.color?.match(/\d+/g)?.map(Number);
    const dark = rgb ? (rgb[0] + rgb[1] + rgb[2] > 390) : false;
    const card = input?.closest?.("[data-composer-card]") || doc?.querySelector?.("[data-composer-card]");
    const primary = card?.querySelector?.('button[class*="_primary"][aria-busy]') || card?.querySelector?.('button[class*="_primary"]');
    let accent = primary && typeof getComputedStyle === "function" ? parseNativeColor(getComputedStyle(primary).backgroundColor) : undefined;
    if (accent === undefined && doc?.documentElement && typeof getComputedStyle === "function") {
        const rootStyle = getComputedStyle(doc.documentElement);
        accent = parseNativeColor(rootStyle.getPropertyValue("--dsh-ui-accent"))
            ?? parseNativeColor(rootStyle.getPropertyValue("--fork-accent"));
    }
    return { dark, accent };
}

function createNativeComposer() {
    const editors = new Map();
    const positions = new WeakMap();
    let port = null, active = null, serial = 0, bodyEditSupported = false;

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
        openBinding(binding);
    }

    function openForReader(editor, event) {
        const binding = editors.get(editor);
        if (!port || !binding || !event?.isTrusted || !editor.isContentEditable) return;
        openBinding(binding);
    }

    function openBinding(binding) {
        if (active) return;
        const { input, root } = binding;
        const snapshot = input.state.getSnapshot();
        const projection = input.draftEditor.projection;
        const text = projection.detectText;
        const last = positions.get(input);
        const { dark, accent } = readNativeEditorTheme(root);
        let quick = {};
        try {
            quick = globalThis.__dshTavernNativeQuickActions?.([binding.sessionId]) || {};
        } catch (_) {}
        const characters = nativeComposerQuickItems(quick.characters, 20);
        const suggestions = nativeComposerQuickItems(quick.suggestions, 12);
        const phrases = nativeComposerQuickItems(quick.phrases, 12);
        const request = ++serial;
        const labels = nativeComposerLabels(projection);
        const pane = root.ownerDocument?.querySelector("[data-conversation-scroll]");
        const message = {
            type: "open", request, text, dark, accent, sendMotion: typeof tavernSendMotion !== "undefined" && tavernSendMotion.enabled(),
            sendLayout: true, labels,
            followTail: Boolean(pane && pane.scrollTop > 0 && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2),
            sendOverlay: !labels.length && !snapshot.attachmentIds.length && snapshot.phase === "plain",
            characters, suggestions, phrases,
            caret: last?.rev === snapshot.draftRev ? last.caret : text.length,
            attachments: snapshot.attachmentIds.length > 0,
            hint: root.getAttribute("data-placeholder") || globalThis.__dshTavernT?.("playControls.614e8ccb") || "下一步行动",
            sendLabel: globalThis.__dshTavernT?.("storyDirectorClient.1214d633") || "发送"
        };
        active = { binding, request, text, rev: snapshot.draftRev, root, dark };
        port.postMessage(JSON.stringify(message));
    }

    function supportsBodyEdit() {
        return Boolean(port && bodyEditSupported);
    }

    function openBodyEdit(options) {
        if (!port || !bodyEditSupported || !Array.isArray(options?.texts) || options.texts.length === 0) return null;
        if (active) {
            if (active.mode === "body-edit") {
                const previous = active;
                active = null;
                try { port.postMessage(JSON.stringify({ type: "close" })); } catch (_) {}
                previous.onCancel?.({ detached: false });
            } else {
                return null;
            }
        }
        const { dark, accent } = readNativeEditorTheme(null);
        let quick = {};
        try {
            quick = globalThis.__dshTavernNativeQuickActions?.([options.sessionId]) || {};
        } catch (_) {}
        const characters = nativeComposerQuickItems(quick.characters, 20);
        const phrases = nativeComposerQuickItems(quick.phrases, 12);
        const request = ++serial;
        const session = {
            mode: "body-edit",
            request,
            onSubmit: options.onSubmit,
            onCancel: options.onCancel
        };
        active = session;
        port.postMessage(JSON.stringify({
            type: "open",
            mode: "body-edit",
            request,
            tabMotion: typeof tavernSendMotion !== "undefined" && tavernSendMotion.enabled(),
            title: options.title || "编辑正文",
            subtitle: options.subtitle || "",
            hasHtml: options.hasHtml === true,
            htmlHint: options.htmlHint || "HTML 内容保持原样",
            texts: options.texts.map(item => String(item ?? "")),
            dark,
            accent,
            characters,
            phrases,
            hint: options.hint || "输入内容…",
            saveLabel: options.saveLabel || "保存",
            savingLabel: options.savingLabel || "保存中…",
            cancelLabel: options.cancelLabel || "取消"
        }));
        return {
            request,
            notifySaved() {
                if (active !== session || !port) return;
                active = null;
                port.postMessage(JSON.stringify({ type: "editSaved", request }));
            },
            notifyError(message) {
                if (active !== session || !port) return;
                port.postMessage(JSON.stringify({ type: "editError", request, message: String(message || "保存失败") }));
            },
            close() {
                if (active !== session) return;
                active = null;
                try { port?.postMessage(JSON.stringify({ type: "close" })); } catch (_) {}
            }
        };
    }

    function receive(result) {
        if (result.type === "sendArrived") {
            if (typeof tavernSendMotion !== "undefined") tavernSendMotion.finishNative(result.request);
            return;
        }
        if (!active || active.request !== result.request) return;
        if (active.mode === "body-edit") {
            const current = active;
            if (result.type === "submit") {
                current.onSubmit?.(Array.isArray(result.texts) ? result.texts : []);
            } else if (result.type === "cancel") {
                active = null;
                current.onCancel?.({ detached: false });
            }
            return;
        }
        const { binding, text, rev, root, dark } = active;
        active = null;
        if (result.type !== "result") return;
        const channel = port;
        const bridge = result.origin?.overlay ? {
            request: result.request,
            post(type, data) {
                if (channel !== port) return;
                try { channel.postMessage(JSON.stringify({ type, request: result.request, ...data })); } catch (_) {}
            }
        } : null;
        const { input } = binding;
        if (input.state.getSnapshot().draftRev !== rev) {
            bridge?.post("sendRelease");
            input.notify("error", "草稿已在别处更新，未覆盖或发送。");
            return;
        }
        try {
            applyNativeComposerText(input, text, result);
        } catch (error) {
            bridge?.post("sendRelease");
            input.notify("error", error.message);
            return;
        }
        const updated = input.state.getSnapshot();
        positions.set(input, { rev: updated.draftRev, caret: result.caret });
        if (!result.send || (!updated.draft.trim() && !updated.attachmentIds.length)) return bridge?.post("sendRelease");
        // Let the host refresh its disabled/stop/steer/queue state before invoking
        // the exact same button used for ordinary clicks. Never click a stop button.
        window.requestAnimationFrame(() => {
            if (editors.get(root) !== binding || !root.isConnected || active ||
                input.state.getSnapshot().draftRev !== updated.draftRev) return bridge?.post("sendRelease");
            const button = root.closest("[data-composer-card]")?.querySelector('button[class*="_primary"][aria-busy="false"]');
            if (button && !button.disabled && !button.querySelector("svg rect")) {
                if (result.origin && typeof tavernSendMotion !== "undefined") {
                    // Older shells use these fixed FloatingComposer colors and
                    // only return the field bounds. New shells report the fill.
                    const surface = result.origin.surface ?? (dark ? 0x182523 : 0xfffdf9);
                    try {
                        const armed = tavernSendMotion.arm(binding.sessionId, input, "native", { ...result.origin, surface, bridge });
                        if (!armed) bridge?.post("sendRelease");
                    } catch (_) { bridge?.post("sendRelease"); }
                }
                button.click();
            } else {
                bridge?.post("sendRelease");
                input.notify("info", "暂时无法发送，已保留草稿。");
            }
        });
    }

    function install(view) {
        if (!view.DshTavernNative || view !== view.top) return;
        const doc = view.document;
        let channel;
        function detach() {
            const pending = active;
            if (port) for (const binding of editors.values()) arm(binding, false);
            port = active = null;
            bodyEditSupported = false;
            channel?.close();
            channel = null;
            if (pending?.mode === "body-edit") pending.onCancel?.({ detached: true });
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
                    bodyEditSupported = data.bodyEdit === true;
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
    return { install, bind, openForReader, supportsBodyEdit, openBodyEdit };
}

const tavernNativeComposer = createNativeComposer();
