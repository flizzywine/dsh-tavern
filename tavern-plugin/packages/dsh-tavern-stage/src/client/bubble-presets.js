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
const BUBBLE_POSITIONS = [[0, (globalThis.__dshTavernT?.("stageBubblePresets.0bff0f69") ?? "角色设定之前")], [1, (globalThis.__dshTavernT?.("stageBubblePresets.74d49e26") ?? "角色设定之后")]];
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
            props.help ? h(HelpTip, { label: props.helpLabel || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: props.title }) : (props.title + "说明")) }, props.help) : null,
            props.tags || null,
            props.actions ? h("span", { className: "fork-prompt-head-actions" }, props.actions) : null),
        props.children ? h("div", { id: bodyId, className: "fork-prompt-body", hidden: !shown }, props.children) : null);
}
function BubblePlacementCard(props) {
    const h = React.createElement;
    const data = props.data || {}, current = data.current || {}, changed = props.changed;
    const get = (key, fallback) => Object.hasOwn(changed, key) ? changed[key] : current[key] === undefined ? fallback : current[key];
    const position = get("position", "");
    return h(PromptPart, { className: "fork-prompt-placement", section: "placement", label: (globalThis.__dshTavernT?.("stageBubblePresets.54ebf67b") ?? "插入位置"), title: (globalThis.__dshTavernT?.("stageBubblePresets.54ebf67b") ?? "插入位置"),
        help: h("span", null, h("span", null, (globalThis.__dshTavernT?.("stageBubblePresets.0545e81b") ?? "世界书里的实际位置；只修改你调整过的字段。兼容模式支持角色设定之前 / 之后（受预设世界书槽位控制）；普通游玩把常驻条目放在固定前缀，不按角色、深度或消息角色插入。作者注释、示例消息及 @深度锚点尚未实现，因此不提供这些选项。")), h("span", null, (globalThis.__dshTavernT?.("stageBubblePresets.a1b1f137") ?? "顺序值越大越优先入选；普通游玩同位置内按小到大排列，兼容模式按大到小排列。正在进行的游戏需应用卡片更新后生效。手动修改的字段若曾在这里设置，下次保存将重新应用设置值。"))),
        tags: data.manual ? h("strong", { className: "fork-prompt-tag fork-prompt-manual", role: "status" }, (globalThis.__dshTavernT?.("stageBubblePresets.b393b113") ?? "已在世界书中手动修改")) : null,
        // Same link style as the block links below (「角色 ↗」), right-aligned on the heading row.
        actions: props.onOpen && current.book ? h("button", { type: "button", className: "fork-bubble-link", title: (globalThis.__dshTavernT?.("stageBubblePresets.3ccd5b39") ?? "在世界书中查看"), onClick: () => props.onOpen((data.books || []).find(book => book.key === current.book)?.source) }, (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"), " ↗") : null },
        // 「label value」 rows (InlineField), no boxed selects / number box.
        // A position the runtime does not offer (none yet, or @深度) shows as the menu's placeholder until another is picked.
        h(InlineGrid, { label: (globalThis.__dshTavernT?.("stageBubblePresets.54ebf67b") ?? "插入位置"), className: "fork-prompt-placement-fields" },
            h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("stageBubblePresets.9ab175fd") ?? "目标世界书"), value: get("book", data.books && data.books[0] && data.books[0].key || ""), placeholder: (globalThis.__dshTavernT?.("stageBubblePresets.115cb99a") ?? "没有世界书"),
                options: (data.books || []).map(book => ({ value: book.key, label: book.name })), onCommit: value => props.onChange("book", value) }),
            h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("imageImageDisplay.88c34452") ?? "位置"), controlLabel: (globalThis.__dshTavernT?.("stageBubblePresets.54ebf67b") ?? "插入位置"), value: position,
                placeholder: position === "" ? (globalThis.__dshTavernT?.("stageBubblePresets.0b675537") ?? "尚未创建（世界书默认）") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageBubblePresets.3b403610", { p0: position }) : ("保留现有位置 " + position + "（运行时不支持）")),
                options: BUBBLE_POSITIONS.map(([id, label]) => ({ value: id, label })), onCommit: value => props.onChange("position", Number(value)) }),
            h(InlineField, { kind: "number", label: (globalThis.__dshTavernT?.("stageBubblePresets.20ee03ce") ?? "顺序"), controlLabel: (globalThis.__dshTavernT?.("stageBubblePresets.116f2e34") ?? "插入顺序"), value: get("order", 100), integer: true, min: -1000000, max: 1000000, step: 1,
                onCommit: value => props.onChange("order", value) }),
            position === 4 ? h(InlineRow, { label: (globalThis.__dshTavernT?.("stageBubblePresets.f3dc985f") ?? "现有位置"), className: "fork-prompt-existing-depth", help: h(HelpTip, { label: (globalThis.__dshTavernT?.("stageBubblePresets.92da9dfe") ?? "深度说明") }, (globalThis.__dshTavernT?.("stageBubblePresets.6c0bbef5") ?? "仅展示世界书原值；当前运行时不按深度和角色插入")) },
                (globalThis.__dshTavernT?.("stageBubblePresets.21d9e9f8") ?? "@深度 ") + get("depth", 4) + " · " + ([(globalThis.__dshTavernT?.("common.1a1f6dff") ?? "系统"), (globalThis.__dshTavernT?.("stageBubblePresets.9ba763ea") ?? "用户"), (globalThis.__dshTavernT?.("stageBubblePresets.9b0519a1") ?? "助手")][get("role", 0)] || get("role", 0))) : null));
}
function BubblePromptEditor(props) {
    const h = React.createElement;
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
        const ok = await c.askConfirm((globalThis.__dshTavernT?.("stageBubblePresets.c992afb9") ?? "更改此处的台词格式，可能导致气泡、配音和舞台功能失灵。请确定您已了解插件运行的原理和修改风险。\n\n修改后可以随时点击「恢复默认」还原设置。"), { title: (globalThis.__dshTavernT?.("stageBubblePresets.03af50b6") ?? "要修改对话格式规则吗？"), confirmText: (globalThis.__dshTavernT?.("stageBubblePresets.52c29588") ?? "仍要编辑"), cancelText: (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"), danger: true });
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
    const voiceInactive = base.voice?.enabled && (base.characters || []).some(item => item.voice) ? (globalThis.__dshTavernT?.("stageBubblePresets.50b1a8c8") ?? "未启用（无需跨语言翻译）") : (globalThis.__dshTavernT?.("stageBubblePresets.089ac95d") ?? "未启用（没有绑定配音的角色）");
    const blocks = [
        { key: "format", title: (globalThis.__dshTavernT?.("stageBubblePresets.ea101dd1") ?? "格式规则"), source: formatValue ? (globalThis.__dshTavernT?.("stageBubblePresets.14f3ad14") ?? "已自定义") : (globalThis.__dshTavernT?.("stageBubblePresets.3ebea9bc") ?? "内置 · 可修改") },
        { key: "voice", title: (globalThis.__dshTavernT?.("stageBubblePresets.b8277264") ?? "配音规则"), source: (globalThis.__dshTavernT?.("stageBubblePresets.f4198ecb") ?? "自动 · 来自角色的声音 / 配音语言"), link: (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"), target: "characters" },
        { key: "characters", title: (globalThis.__dshTavernT?.("stageBubblePresets.2f87858c") ?? "角色表"), source: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageBubblePresets.f9d431b3", { p0: (base.characters || []).length }) : ("自动 · " + (base.characters || []).length + " 个角色，来自角色列表")), link: (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"), target: "characters" }
    ];
    return h("div", { className: "fork-prompt-page" },
        h("div", { className: "fork-prompt-editor" },
            value ? h("div", { className: "fork-prompt-custom-notice", role: "status" }, h("b", null, (globalThis.__dshTavernT?.("stageBubblePresets.4cce8136") ?? "正在使用自定义模板")),
                h(HelpTip, { label: (globalThis.__dshTavernT?.("stageBubblePresets.2c2934c8") ?? "自定义模式说明") }, (globalThis.__dshTavernT?.("stageBubblePresets.4465dd33") ?? "下面各块仍按占位符展示生成内容；最终排列由自定义模板决定。{{bubble_format}} 包含格式和配音规则。")),
                h("button", { type: "button", className: "fork-bubble-link", onClick: () => setText(fallback) }, (globalThis.__dshTavernT?.("stageBubblePresets.7961b296") ?? "恢复为分块模式"))) : null,
            h(BubblePlacementCard, { data: livePlacement, changed: placement, onOpen: c.openWorldBook, onChange: (key, value) => setPlacement(current => ({ ...current, [key]: value })) }),
            blocks.map(block => {
                const section = preview.sections.find(item => item.key === block.key);
                const generated = section && section.text || "";
                const isFormat = block.key === "format";
                return h(PromptPart, { key: block.key, block: block.key, foldable: true, title: block.title,
                    tags: [h("span", { key: "source", className: "fork-prompt-tag fork-prompt-source", title: block.source }, block.source),
                        block.key === "voice" && !generated && !preview.loading ? h("span", { key: "inactive", className: "fork-prompt-tag fork-prompt-inactive" }, voiceInactive) : null,
                        isFormat && formatValue ? h("strong", { key: "custom", className: "fork-prompt-tag fork-prompt-manual", role: "status" }, (globalThis.__dshTavernT?.("stageBubblePresets.14f3ad14") ?? "已自定义")) : null],
                    actions: isFormat ? (editingFormat
                        ? h("button", { type: "button", className: "fork-bubble-link", onClick: restoreFormat }, (globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"))
                        : h("button", { type: "button", className: "fork-bubble-link", disabled: Boolean(missing.length) || preview.loading || !defaultFormat, onClick: startFormatEdit }, (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑"))) : block.link ? h("button", { type: "button", className: "fork-bubble-link", disabled: Boolean(missing.length), title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageBubblePresets.cf50c2a2", { p0: block.link }) : ("保存并打开" + block.link)), onClick: () => jump() }, block.link, " ↗") : null },
                    isFormat && editingFormat ? h(TextArea, { className: "fork-prompt-format-input fork-edit", "aria-label": (globalThis.__dshTavernT?.("stageBubblePresets.a94404b1") ?? "对话格式要求"), value: format, rows: 14, maxLength: 8000, spellCheck: false, onChange: setFormat })
                    : h("pre", { className: "fork-prompt-block-text" }, generated || (preview.loading ? "…" : block.key === "voice" ? voiceInactive : (globalThis.__dshTavernT?.("cardPlugins.8bb38ef0") ?? "未启用"))));
            }),
            h(PromptPart, { className: "fork-prompt-extra", section: "extra", title: (globalThis.__dshTavernT?.("stageBubblePresets.367d442a") ?? "补充要求"), htmlFor: "fork-bubble-extra", help: (globalThis.__dshTavernT?.("stageBubblePresets.a59bd181") ?? "最多 2000 字，原样追加到最终提示词末尾；留空不追加") },
                h(TextArea, { id: "fork-bubble-extra", className: "fork-prompt-extra-input fork-edit", "aria-label": (globalThis.__dshTavernT?.("stageBubblePresets.367d442a") ?? "补充要求"), value: extra, rows: 3, maxLength: 2000, onChange: setExtra })),
            h(PromptPart, { className: "fork-prompt-custom", section: "custom", foldable: true, title: (globalThis.__dshTavernT?.("stageBubblePresets.99df2d70") ?? "完全自定义模板（高级）"), helpLabel: (globalThis.__dshTavernT?.("stageBubblePresets.fbd15a85") ?? "模板说明"),
                help: h("span", null, (globalThis.__dshTavernT?.("stageBubblePresets.6db5f87b") ?? "须保留 {{bubble_format}}、{{bubble_emotions}}、{{bubble_characters}}；旧版的玩家占位符展开为空；{{user}} 在预览和游戏中都替换为本局玩家名称。留空恢复分块模式。")),
                actions: h("button", { type: "button", className: "fork-bubble-link", onClick: () => setText(fallback) }, (globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认")) },
                h(TextArea, { className: "fork-prompt-template fork-edit", "aria-label": (globalThis.__dshTavernT?.("stageBubblePresets.102f0ece") ?? "对白提示词模板"), value: text, rows: 10, maxLength: 12000, spellCheck: false, onChange: setText })),
            missing.length ? h("p", { className: "fork-bubble-note is-error", role: "alert" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageBubblePresets.44dc4d15", { p0: missing.map(token => "{{" + token + "}}").join("、") }) : ("缺少 " + missing.map(token => "{{" + token + "}}").join("、")))) : null,
            preview.error ? h("p", { className: "fork-bubble-note is-error", role: "alert" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageBubblePresets.f9614538", { p0: preview.error }) : ("预览失败：" + preview.error))) : null,
            h("button", { type: "button", className: "fork-bubble-link fork-prompt-full-toggle", "aria-expanded": full, onClick: () => setFull(current => !current) }, (globalThis.__dshTavernT?.("stageBubblePresets.849a6f55") ?? "查看完整注入文本")),
            full ? h("pre", { className: "fork-prompt-preview", "aria-label": (globalThis.__dshTavernT?.("stageBubblePresets.ee0f080c") ?? "实际注入预览"), "aria-busy": preview.loading }, preview.segments.length ? preview.segments.map((segment, index) => h("span", { key: index, className: "fork-prompt-segment", "data-block": segment.key, title: segment.title }, segment.text + (index < preview.segments.length - 1 ? "\n" : ""))) : preview.text || (preview.loading ? "…" : "")) : null),
        h("div", { className: "fork-bubble-tools" },
            h("button", { type: "button", className: "dsh-tavern-btn fork-bubble-primary", disabled: Boolean(missing.length) || !dirty, onClick: save }, dirty ? (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存") : (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))));
}