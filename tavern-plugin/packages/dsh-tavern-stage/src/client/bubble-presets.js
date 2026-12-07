// the settings save queue and the 对话气泡 page body.

// One in-flight save per settings view, with latest-pending coalescing. A retired
// card generation never publishes old responses into the current view.
function bubbleSaveQueue(send, publish, failed) {
    let generation = 0, pending = null, running = false;
    async function drain() {
        if (running) return;
        running = true;
        while (pending) {
            const job = pending; pending = null;
            try { const result = await send(job.value); if (job.generation === generation && !pending) publish(result, job.value); }
            catch (error) { if (job.generation === generation && !pending) failed(error, job.value); }
        }
        running = false;
    }
    return {
        push(value) { pending = { value, generation }; drain(); },
        retire() { generation++; pending = null; }
    };
}
// The card's dialogue template (config.injection.template); "" = the host's default template.
const BUBBLE_TEMPLATE_TOKENS = ["bubble_format", "bubble_emotions", "bubble_characters"];
function bubbleTemplateOf(config) {
    const injection = config && config.injection;
    return injection && typeof injection.template === "string" ? injection.template : "";
}
// Empty, or the same as the default the host reports (data.defaultTemplate, when it does), counts as default.
function bubbleTemplateIsDefault(template, fallback) {
    const text = String(template || "").trim();
    return !text || Boolean(fallback) && text === String(fallback).trim();
}
function bubbleTemplateMissing(template) {
    const text = String(template || "");
    return text.trim() ? BUBBLE_TEMPLATE_TOKENS.filter(token => !text.includes("{{" + token + "}}")) : [];
}
// Only compatibility mode honours these two anchors; other ST anchors are stored but not implemented.
const BUBBLE_POSITIONS = [[0, tavernT("stageBubblePresets.0bff0f69")], [1, tavernT("stageBubblePresets.74d49e26")]];
// One section of the 「对白提示词」 modal, in a flat list (no card frame): a single heading row — disclosure +
// label, the 「?」 right after the label, tags, then right-aligned actions — and its content below.
// Foldable sections start folded; the whole row toggles (except its buttons / tips), the label is the
// keyboard toggle. Folded content stays mounted but hidden, so textareas keep their state.
// props: title, foldable, htmlFor (plain label for an input), help, helpLabel, tags, actions, block, section, label.
function PromptPart(props) {
    const h = React.createElement;
    const [open, setOpen] = React.useState(Boolean(props.defaultOpen));
    const bodyId = React.useId();
    const foldable = Boolean(props.foldable), shown = !foldable || open;
    const title = foldable
        ? h("button", { type: "button", className: "fork-prompt-toggle", "aria-expanded": open, "aria-controls": bodyId, onClick: () => setOpen(!open) }, h("b", null, props.title))
        : props.htmlFor ? h("label", { className: "fork-prompt-title", htmlFor: props.htmlFor }, props.title) : h("b", { className: "fork-prompt-title" }, props.title);
    const onRow = event => { if (event.target && event.target.closest && event.target.closest("button, input, select, textarea, a, label, .fork-help-tip, [role='tooltip']")) return; setOpen(!open); };
    return h("section", { className: "fork-prompt-part" + (foldable ? " is-foldable" : "") + (shown ? " is-open" : "") + (props.className ? " " + props.className : ""), "data-block": props.block, "data-section": props.section, "aria-label": props.label },
        h("div", { className: "fork-prompt-head", onClick: foldable ? onRow : undefined },
            title,
            props.help ? h(HelpTip, { label: props.helpLabel || tavernT("common.b6f80951", { p0: props.title }) }, props.help) : null,
            props.tags || null,
            props.actions ? h("span", { className: "fork-prompt-head-actions" }, props.actions) : null),
        props.children ? h("div", { id: bodyId, className: "fork-prompt-body", hidden: !shown }, props.children) : null);
}
function BubblePlacementCard(props) {
    const h = React.createElement, t = tavernT;
    const data = props.data || {}, current = data.current || {}, changed = props.changed;
    const get = (key, fallback) => Object.hasOwn(changed, key) ? changed[key] : current[key] === undefined ? fallback : current[key];
    const position = get("position", "");
    const placementLabel = t("stageBubblePresets.54ebf67b");
    return h(PromptPart, { className: "fork-prompt-placement", section: "placement", label: placementLabel, title: placementLabel,
        help: h("span", null, h("span", null, t("stageBubblePresets.0545e81b")), h("span", null, t("stageBubblePresets.a1b1f137"))),
        tags: data.manual ? h("strong", { className: "fork-prompt-tag fork-prompt-manual", role: "status" }, t("stageBubblePresets.b393b113")) : null,
        // Same link style as the block links below (「角色 ↗」), right-aligned on the heading row.
        actions: props.onOpen && current.book ? h("button", { type: "button", className: "fork-bubble-link", title: t("stageBubblePresets.3ccd5b39"), onClick: () => props.onOpen((data.books || []).find(book => book.key === current.book)?.source) }, t("common.fb67f57f"), " ↗") : null },
        // 「label value」 rows (InlineField), no boxed selects / number box.
        // A position the runtime does not offer (none yet, or @深度) shows as the menu's placeholder until another is picked.
        h(InlineGrid, { label: placementLabel, className: "fork-prompt-placement-fields" },
            h(InlineField, { kind: "menu", label: t("stageBubblePresets.9ab175fd"), value: get("book", data.books && data.books[0] && data.books[0].key || ""), placeholder: t("stageBubblePresets.115cb99a"),
                options: (data.books || []).map(book => ({ value: book.key, label: book.name })), onCommit: value => props.onChange("book", value) }),
            h(InlineField, { kind: "menu", label: t("imageImageDisplay.88c34452"), controlLabel: placementLabel, value: position,
                placeholder: position === "" ? t("stageBubblePresets.0b675537") : t("stageBubblePresets.3b403610", { p0: position }),
                options: BUBBLE_POSITIONS.map(([id, label]) => ({ value: id, label })), onCommit: value => props.onChange("position", Number(value)) }),
            h(InlineField, { kind: "number", label: t("stageBubblePresets.20ee03ce"), controlLabel: t("stageBubblePresets.116f2e34"), value: get("order", 100), integer: true, min: -1000000, max: 1000000, step: 1,
                onCommit: value => props.onChange("order", value) }),
            position === 4 ? h(InlineRow, { label: t("stageBubblePresets.f3dc985f"), className: "fork-prompt-existing-depth", help: h(HelpTip, { label: t("stageBubblePresets.92da9dfe") }, t("stageBubblePresets.6c0bbef5")) },
                t("stageBubblePresets.21d9e9f8") + get("depth", 4) + " · " + ([t("common.1a1f6dff"), t("stageBubblePresets.9ba763ea"), t("stageBubblePresets.9b0519a1")][get("role", 0)] || get("role", 0))) : null));
}
function BubblePromptEditor(props) {
    const h = React.createElement, t = tavernT;
    const c = props.ctx;
    const fallback = typeof c.data.defaultTemplate === "string" ? c.data.defaultTemplate : "";
    const [text, setText] = React.useState(() => bubbleTemplateOf(c.draft) || fallback);
    const [extra, setExtra] = React.useState(() => c.draft.injection && c.draft.injection.extra || "");
    const [placement, setPlacement] = React.useState({});
    const [livePlacement, setLivePlacement] = React.useState(c.data.placement);
    const [full, setFull] = React.useState(false);
    const [format, setFormat] = React.useState(() => c.draft.injection && c.draft.injection.format || "");
    const [editingFormat, setEditingFormat] = React.useState(() => Boolean(c.draft.injection && c.draft.injection.format));
    const [preview, setPreview] = React.useState({ loading: true, text: c.data.instruction || "", sections: c.data.sections || [], segments: c.data.segments || [], error: "" });
    const missing = bubbleTemplateMissing(text);
    const value = bubbleTemplateIsDefault(text, fallback) ? "" : text;
    const base = bubbleOutgoing(c.draft);
    const defaultFormat = String(preview.defaultFormat || ""), formatValue = editingFormat && format.trim() && format.trim() !== defaultFormat.trim() ? format : "";
    const injection = { template: value, extra, ...(formatValue ? { format: formatValue } : {}), ...((base.injection.placement || Object.keys(placement).length) ? { placement: { ...base.injection.placement, ...placement } } : {}) };
    React.useEffect(function () {
        let live = true;
        setPreview(current => ({ ...current, loading: true, error: "" }));
        const timer = setTimeout(() => {
            rpc("previewDialogueBubbleInstruction", { config: { ...base, enabled: true, injection: { ...injection, template: missing.length ? "" : value } } }, c.sessionId).then(
                result => { if (live) setPreview({ loading: false, text: String(result && result.instruction || ""), defaultFormat: String(result && result.defaultFormat || ""), sections: result.sections || [], segments: result.segments || [], error: "" }); },
                error => { if (live) setPreview({ loading: false, text: "", sections: [], segments: [], error: String(error && error.message || error) }); });
        }, 250);
        return () => { live = false; clearTimeout(timer); };
    }, [value, extra, formatValue, missing.length, JSON.stringify(base.characters), JSON.stringify(base.voice), JSON.stringify(base.emotions || [])]);
    React.useEffect(function () {
        let live = true;
        rpc("getDialogueBubbles", {}, c.sessionId).then(result => { if (live && result.placement) setLivePlacement(result.placement); }, () => {});
        return () => { live = false; };
    }, [c.sessionId]);
    const stored = c.draft.injection || {}, storedTemplate = bubbleTemplateIsDefault(stored.template, fallback) ? "" : stored.template;
    const dirty = value !== storedTemplate || extra !== (stored.extra || "") || formatValue !== (stored.format || "") || Object.keys(placement).length > 0;
    function save() {
        if (missing.length || !dirty) return;
        c.save({ ...c.draft, injection }, true);
        setPlacement({});
    }
    async function startFormatEdit() {
        const ok = await c.askConfirm(t("stageBubblePresets.c992afb9"), { title: t("stageBubblePresets.03af50b6"), confirmText: t("stageBubblePresets.52c29588"), cancelText: t("common.4d0b4688"), danger: true });
        if (!ok) return;
        setFormat(defaultFormat);
        setEditingFormat(true);
    }
    function restoreFormat() { setFormat(""); setEditingFormat(false); }
    function jump() {
        if (missing.length) return;
        save();
        props.onClose();
        setTimeout(() => c.openModal("packs", "card"), 0);
    }
    const voiceInactive = base.voice?.enabled && (base.characters || []).some(item => item.voice) ? t("stageBubblePresets.50b1a8c8") : t("stageBubblePresets.089ac95d");
    const castLink = { link: t("common.6b26695e"), target: "characters" };
    const customLabel = t("stageBubblePresets.14f3ad14");
    const extraLabel = t("stageBubblePresets.367d442a");
    const blocks = [
        { key: "format", title: t("stageBubblePresets.ea101dd1"), source: formatValue ? customLabel : t("stageBubblePresets.3ebea9bc") },
        { key: "voice", title: t("stageBubblePresets.b8277264"), source: t("stageBubblePresets.f4198ecb"), ...castLink },
        { key: "characters", title: t("stageBubblePresets.2f87858c"), source: t("stageBubblePresets.f9d431b3", { p0: (base.characters || []).length }), ...castLink }
    ];
    return h("div", { className: "fork-prompt-page" },
        h("div", { className: "fork-prompt-editor" },
            value ? h("div", { className: "fork-prompt-custom-notice", role: "status" }, h("b", null, t("stageBubblePresets.4cce8136")),
                h(HelpTip, { label: t("stageBubblePresets.2c2934c8") }, t("stageBubblePresets.4465dd33")),
                h("button", { type: "button", className: "fork-bubble-link", onClick: () => setText(fallback) }, t("stageBubblePresets.7961b296"))) : null,
            h(BubblePlacementCard, { data: livePlacement, changed: placement, onOpen: c.openWorldBook, onChange: (key, value) => setPlacement(current => ({ ...current, [key]: value })) }),
            blocks.map(block => {
                const section = preview.sections.find(item => item.key === block.key);
                const generated = section && section.text || "";
                const isFormat = block.key === "format";
                return h(PromptPart, { key: block.key, block: block.key, foldable: true, title: block.title,
                    tags: [h("span", { key: "source", className: "fork-prompt-tag fork-prompt-source", title: block.source }, block.source),
                        block.key === "voice" && !generated && !preview.loading ? h("span", { key: "inactive", className: "fork-prompt-tag fork-prompt-inactive" }, voiceInactive) : null,
                        isFormat && formatValue ? h("strong", { key: "custom", className: "fork-prompt-tag fork-prompt-manual", role: "status" }, customLabel) : null],
                    actions: isFormat ? (editingFormat
                        ? h("button", { type: "button", className: "fork-bubble-link", onClick: restoreFormat }, t("common.a191935b"))
                        : h("button", { type: "button", className: "fork-bubble-link", disabled: Boolean(missing.length) || preview.loading || !defaultFormat, onClick: startFormatEdit }, t("common.a7f814c0"))) : block.link ? h("button", { type: "button", className: "fork-bubble-link", disabled: Boolean(missing.length), title: t("stageBubblePresets.cf50c2a2", { p0: block.link }), onClick: () => jump() }, block.link, " ↗") : null },
                    isFormat && editingFormat ? h(TextArea, { className: "fork-prompt-format-input fork-edit", "aria-label": t("stageBubblePresets.a94404b1"), value: format, rows: 14, maxLength: 8000, spellCheck: false, onChange: setFormat })
                    : h("pre", { className: "fork-prompt-block-text" }, generated || (preview.loading ? "…" : block.key === "voice" ? voiceInactive : t("cardPlugins.8bb38ef0"))));
            }),
            h(PromptPart, { className: "fork-prompt-extra", section: "extra", title: extraLabel, htmlFor: "fork-bubble-extra", help: t("stageBubblePresets.a59bd181") },
                h(TextArea, { id: "fork-bubble-extra", className: "fork-prompt-extra-input fork-edit", "aria-label": extraLabel, value: extra, rows: 3, maxLength: 2000, onChange: setExtra })),
            h(PromptPart, { className: "fork-prompt-custom", section: "custom", foldable: true, title: t("stageBubblePresets.99df2d70"), helpLabel: t("stageBubblePresets.fbd15a85"),
                help: h("span", null, t("stageBubblePresets.6db5f87b")),
                actions: h("button", { type: "button", className: "fork-bubble-link", onClick: () => setText(fallback) }, t("common.a191935b")) },
                h(TextArea, { className: "fork-prompt-template fork-edit", "aria-label": t("stageBubblePresets.102f0ece"), value: text, rows: 10, maxLength: 12000, spellCheck: false, onChange: setText })),
            missing.length ? h("p", { className: "fork-bubble-note is-error", role: "alert" }, t("stageBubblePresets.44dc4d15", { p0: missing.map(token => "{{" + token + "}}").join("、") })) : null,
            preview.error ? h("p", { className: "fork-bubble-note is-error", role: "alert" }, t("stageBubblePresets.f9614538", { p0: preview.error })) : null,
            h("button", { type: "button", className: "fork-bubble-link fork-prompt-full-toggle", "aria-expanded": full, onClick: () => setFull(current => !current) }, t("stageBubblePresets.849a6f55")),
            full ? h("pre", { className: "fork-prompt-preview", "aria-label": t("stageBubblePresets.ee0f080c"), "aria-busy": preview.loading }, preview.segments.length ? preview.segments.map((segment, index) => h("span", { key: index, className: "fork-prompt-segment", "data-block": segment.key, title: segment.title }, segment.text + (index < preview.segments.length - 1 ? "\n" : ""))) : preview.text || (preview.loading ? "…" : "")) : null),
        h("div", { className: "fork-bubble-tools" },
            h("button", { type: "button", className: "dsh-tavern-btn fork-bubble-primary", disabled: Boolean(missing.length) || !dirty, onClick: save }, dirty ? t("common.fadf24db") : t("common.cdfab96f"))));
}