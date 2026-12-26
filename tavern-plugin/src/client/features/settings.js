// The legacy controllers keep all state and RPCs; the optional UI owns presentation.
function renderSettingsControlsUi(name, children) {
    const controls = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.SettingsControls;
    const View = controls && controls[name];
    return typeof View === "function" ? React.createElement(View, { switchType: typeof Switch === "function" ? Switch : undefined }, children) : children;
}

        // the one row of 设置 › DSH Tavern — the name and its
        // 「?」 on the left (explanations only in the 「?」, ui-design R3), the control on the right; `note` is a short status beside the
        // control (已保存 / 保存失败…). A row is never a card (.dsh-tavern-settings-group): the card is its group's.
        function TavernSettingRow(props) {
            const modernRow = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.SettingsControls?.TavernSettingRowUi;
            if (typeof modernRow === "function" && !props.labelFor) return React.createElement(modernRow, { ...props, switchType: typeof Switch === "function" ? Switch : undefined, helpLabel: props.help && (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: props.helpLabel || props.title }) : ((props.helpLabel || props.title) + "说明")) });
            const h = React.createElement, title = props.title;
            return h("div", { className: "dsh-tavern-settings-row" + (props.className ? " " + props.className : "") },
                h("span", { className: "dsh-tavern-settings-copy" },
                    h("span", { className: "dsh-tavern-settings-title" }, props.labelFor ? h("label", { htmlFor: props.labelFor }, title) : title,
                        props.help && typeof HelpTip === "function" ? h(HelpTip, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: props.helpLabel || title }) : ((props.helpLabel || title) + "说明")) }, props.help) : null)),
                h("span", { className: "dsh-tavern-settings-control" },
                    // noteRole null: a standing condition (「需要…」), not an announcement; noteTone "warn" colours a real warning.
                    props.note ? h("span", { className: "dsh-tavern-settings-note", role: props.noteRole === null ? undefined : props.noteRole || "status", "data-tone": props.noteTone || undefined }, props.note) : null,
                    props.children));
        }

        function ContextCompactionSettings() {
            const h = React.createElement;
            const [policy, setPolicy] = React.useState(null), [notice, setNotice] = React.useState(null), [loadError, setLoadError] = React.useState(""), [busy, setBusy] = React.useState(false);
            React.useEffect(function () { let active = true; rpc("getTavernSettings").then(function (result) { if (active) setPolicy(result.settings.contextCompaction || { mode: "manual", rounds: 20, percent: 80, retainRounds: 10 }); }, function (error) { if (active) setLoadError(String(error.message || error)); }); return function () { active = false; }; }, []);
            // saved as soon as it changes (R17), like the page's other rows: a menu on pick, a number on Enter / blur
            // (InlineField commits only a valid, changed value). Every save restarts the count from the current
            // progress (docs/auto-compaction.md), so an unchanged value is never sent.
            async function save(key, value) {
                if (!policy || busy || policy[key] === value) return;
                const previous = policy, next = Object.assign({}, policy, { [key]: value });
                setBusy(true); setNotice(null); setPolicy(next);
                try { const result = await rpc("updateTavernSettings", { patch: { contextCompaction: { mode: next.mode, rounds: Number(next.rounds), percent: Number(next.percent), retainRounds: Number(next.retainRounds ?? 10) } } }); setPolicy(result.settings.contextCompaction); }
                catch (error) { setPolicy(previous); setNotice({ key, tone: "warn", text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error.message || error) }) : ("保存失败：" + String(error.message || error))) }); }
                finally { setBusy(false); }
            }
            // saves silently (owner 12-16); only a failed save shows, beside the row just changed (TavernSettingRow `note`).
            const note = key => notice && notice.key === key ? { note: notice.text, noteTone: notice.tone } : {};
            const rounds = policy && policy.mode === "rounds";
            return renderSettingsControlsUi("ContextCompactionSettingsUi", h("div", { className: "dsh-tavern-compaction-settings", role: "group", "aria-label": (globalThis.__dshTavernT?.("common.c8798fb1") ?? "上下文压缩") },
                h("h3", { className: "dsh-tavern-gs-subhead" }, (globalThis.__dshTavernT?.("common.c8798fb1") ?? "上下文压缩"),
                    typeof HelpTip === "function" ? h(HelpTip, { label: (globalThis.__dshTavernT?.("settings.6d90c091") ?? "上下文压缩说明") }, (globalThis.__dshTavernT?.("settings.5a6e3663") ?? "把较早的剧情压成摘要，前后台都适用；手动模式下只有你主动压缩才执行，按轮数或占用比例才自动触发，请求超限时仍会尝试恢复，原始剧情记录不删。改动即时保存，在下一个安全边界生效。")) : null),
                policy ? h(TavernSettingRow, { ...note("mode"), title: (globalThis.__dshTavernT?.("settings.97e9cd85") ?? "压缩模式"), help: (globalThis.__dshTavernT?.("settings.da977950") ?? "手动（默认，不按容量自动压缩）、每 N 轮或上下文达到一定比例时自动压缩。") },
                    h(InlineField, { setting: true, kind: "menu", label: (globalThis.__dshTavernT?.("settings.97e9cd85") ?? "压缩模式"), hideLabel: true, value: policy.mode, disabled: busy, onCommit: value => save("mode", value),
                        options: [{ value: "manual", label: (globalThis.__dshTavernT?.("settings.6a796686") ?? "手动压缩（默认，不自动触发）") }, { value: "rounds", label: (globalThis.__dshTavernT?.("settings.e732d730") ?? "每 N 轮自动压缩") }, { value: "percent", label: (globalThis.__dshTavernT?.("settings.472db603") ?? "上下文达到 X% 自动压缩") }] })) : null,
                policy && policy.mode !== "manual" ? h(TavernSettingRow, { ...note(policy.mode), title: rounds ? (globalThis.__dshTavernT?.("settings.50b90a6f") ?? "剧情轮数") : (globalThis.__dshTavernT?.("settings.dafb5b06") ?? "上下文占用"),
                        help: rounds ? (globalThis.__dshTavernT?.("settings.616342c9") ?? "1–1000 轮；重写同一轮、工具调用和生图不计轮数。") : (globalThis.__dshTavernT?.("settings.6b2a80c1") ?? "10–95%，按估算；模型窗口未知时会提示，可改用轮数模式。") },
                    h(InlineField, { setting: true, kind: "number", label: rounds ? (globalThis.__dshTavernT?.("settings.50b90a6f") ?? "剧情轮数") : (globalThis.__dshTavernT?.("settings.d4d2ec54") ?? "上下文占用百分比"), hideLabel: true, integer: true, min: rounds ? 1 : 10, max: rounds ? 1000 : 95, unit: rounds ? (globalThis.__dshTavernT?.("settings.f8880e7f") ?? "轮") : "%",
                        value: policy[policy.mode], disabled: busy, onCommit: value => save(policy.mode, value) })) : null,
                policy ? h(TavernSettingRow, { ...note("retainRounds"), title: (globalThis.__dshTavernT?.("settings.43f1ef01") ?? "保留最近原文"), help: (globalThis.__dshTavernT?.("settings.6c08ccd6") ?? "压缩后保留最近几轮原文（0–100，默认 10，0 表示全部压缩）；原文太长时按模型窗口少留，超限保护不保留。") },
                    h(InlineField, { setting: true, kind: "number", label: (globalThis.__dshTavernT?.("settings.e555eeeb") ?? "压缩后保留最近几轮原文"), hideLabel: true, integer: true, min: 0, max: 100, unit: (globalThis.__dshTavernT?.("settings.f8880e7f") ?? "轮"), value: policy.retainRounds ?? 10, disabled: busy,
                        onCommit: value => save("retainRounds", value) })) : null,
                loadError ? h("p", { role: "alert", className: "dsh-tavern-gs-notice is-alert" }, "⚠ " + (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: loadError }) : ("读取失败：" + loadError))) : null));
        }
		const EMPTY_PROJECTION_FACE = Object.freeze({ subscribe: function () { return function () {}; }, getSnapshot: function () { return null; } });

		function backgroundModelLabel(selection, catalog) {
			if (!selection || !selection.provider || !selection.model) return "";
			const groups = Array.isArray(catalog) ? catalog : [];
			const group = groups.find(function (item) { return item && item.provider === selection.provider; });
			const model = group && Array.isArray(group.models) ? group.models.find(function (item) { return item && item.id === selection.model; }) : null;
			return (group && (group.providerName || group.provider) || selection.provider) + ": " + (model && (model.name || model.id) || selection.model);
		}

		function TavernBackgroundModelLabel(props) {
			const sessionId = String(props.sessionId || "");
			const binding = sessionId && props.sessions ? props.sessions.binding(sessionId) : null;
			const subagentFace = binding ? binding.session.projections.faceOf("subagent") : EMPTY_PROJECTION_FACE;
			const modelFace = binding ? binding.session.projections.faceOf("modelSelection") : EMPTY_PROJECTION_FACE;
			const identity = React.useSyncExternalStore(
				function (listener) { return subagentFace.subscribe(listener); },
				function () { return subagentFace.getSnapshot(); },
				function () { return subagentFace.getSnapshot(); }
			);
			const modelState = React.useSyncExternalStore(
				function (listener) { return modelFace.subscribe(listener); },
				function () { return modelFace.getSnapshot(); },
				function () { return modelFace.getSnapshot(); }
			);
			const [catalog, setCatalog] = React.useState([]);
			const isTavernBackground = Boolean(props.sessions && props.sessions.subagentAddress(sessionId)) && identity && identity.label === "酒馆后台 Agent";
			React.useEffect(function () {
				let active = true;
				if (!isTavernBackground) return function () { active = false; };
				rpc("getTavernModelCatalog").then(function (result) {
					if (active) setCatalog(Array.isArray(result.modelCatalog) ? result.modelCatalog : []);
				}, function () {});
				return function () { active = false; };
			}, [isTavernBackground]);
			if (!isTavernBackground) return null;
			const selection = modelState && (modelState.next || modelState.lastUsed);
			const label = backgroundModelLabel(selection, catalog);
			if (!label) return null;
			return React.createElement("div", {
				className: "dsh-tavern-background-model",
				title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.a8b2f374", { p0: label }) : (label + "（可在本局设置中修改）")),
				"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.29b5bd06", { p0: label }) : ("后台模型：" + label))
			}, React.createElement("span", null, label));
		}

        function TavernDefaultModelSetting(props) {
            const h = React.createElement;
            const selection = props.selection;
            const modeOptions = Array.isArray(props.modeOptions) ? props.modeOptions : null;
            const isModeString = Boolean(modeOptions && typeof selection === "string");
            const isModelObject = Boolean(selection && typeof selection === "object");
            const key = isModeString ? selection : isModelObject ? JSON.stringify({ provider: selection.provider, model: selection.model }) : (modeOptions ? modeOptions[0].value : "");
            const modelKey = isModelObject ? key : "";
            const [reasoning, setReasoning] = React.useState({ key: "", value: null, error: "" });
            React.useEffect(() => {
                let active = true;
                if (modelKey && props.kind !== "scoring" && props.kind !== "decision") rpc("getBackgroundModelReasoning", JSON.parse(modelKey)).then(result => {
                    if (active) setReasoning({ key: modelKey, value: result.reasoning, error: "" });
                }, err => { if (active) setReasoning({ key: modelKey, value: null, error: String(err.message || err) }); });
                return () => { active = false; };
            }, [modelKey]);
            const efforts = reasoning.key === modelKey ? reasoning.value?.efforts || [] : [];
            const known = !isModelObject || props.catalog.some(group => group.provider === selection.provider && group.models.some(model => model.id === selection.model));
            // one row — the name and its 「?」, then model · reasoning as the shared
            // inline menus (no native select, ui-design §三.5); the provider is the menu's group heading.
            const models = (modeOptions ? modeOptions : [{ value: "", label: props.fallback }])
                .concat(!known ? [{ value: modelKey, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e5f2bba5", { p0: backgroundModelLabel(selection, props.catalog) }) : (backgroundModelLabel(selection, props.catalog) + "（当前不可用）")) }] : [])
                .concat(props.catalog.flatMap(group => group.models.map(model => ({ value: JSON.stringify({ provider: group.provider, model: model.id }), label: model.name || model.id, group: group.providerName || group.provider }))));
            // Every slot offers the same choices; a slot's declared initial effort (the phone call: off) is the
            // value shown until this slot stores its own, where the model offers it (model-slots.js resolves the same way).
            // 模型默认 is stored as null so it stays chosen over that initial value.
            const initial = props.initialEffort && efforts.some(item => item.id === props.initialEffort) ? props.initialEffort : "";
            const effort = isModelObject && Object.hasOwn(selection, "reasoningEffort") ? selection.reasoningEffort || "" : initial;
            const idleEffortLabel = modeOptions ? (modeOptions.find(item => item.value === key)?.label || modeOptions[0].label) : (globalThis.__dshTavernT?.("common.1562044f") ?? "模型默认");
            const note = modelKey && reasoning.key === modelKey && reasoning.error ? "⚠ " + reasoning.error : "";
            const title = props.title || props.label;
            const picks = [
                h(InlineField, { setting: true, key: "model", kind: "menu", label: props.label, hideLabel: true, value: key, disabled: props.disabled, options: models, className: "dsh-tavern-model-pick",
                    onCommit: value => {
                        if (modeOptions && modeOptions.some(item => item.value === value)) return props.onChange(value);
                        return props.onChange(value ? JSON.parse(value) : null);
                    } }),
                props.kind === "scoring" || props.kind === "decision" ? null : h(InlineField, { setting: true, key: "effort", kind: "menu", label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f357bfa7", { p0: props.label }) : (props.label + "推理强度")), hideLabel: true, value: effort, disabled: props.disabled || !modelKey || !efforts.length, className: "dsh-tavern-effort-pick",
                    options: [{ value: "", label: isModelObject ? (globalThis.__dshTavernT?.("common.1562044f") ?? "模型默认") : idleEffortLabel }].concat(effort && !efforts.some(item => item.id === effort) ? [{ value: effort, label: effort }] : [], efforts.map(item => ({ value: item.id, label: item.name || item.id }))),
                    onCommit: value => props.onChange({ ...selection, reasoningEffort: value || null }) })];
            // `inline`: the stage panel's row (舞台引擎) — name and 「?」 left, model · effort on the right edge (InlineRow).
            if (props.inline) return renderSettingsControlsUi("TavernDefaultModelSettingUi", h(React.Fragment, null,
                h(InlineRow, { label: title, className: "dsh-session-model", help: props.description && typeof HelpTip === "function" ? h(HelpTip, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: title }) : (title + "说明")) }, props.description) : null },
                    h("span", { className: "dsh-session-model-picks" }, ...picks)),
                note ? h("p", { className: "ap-alert", role: "alert" }, note) : null));
            return renderSettingsControlsUi("TavernDefaultModelSettingUi", h(TavernSettingRow, { title, help: props.description, className: "dsh-tavern-model-row", note, noteRole: "alert" }, ...picks));
        }

        function TavernModelSlotGroups({slots = [], values = {}, catalog = [], scoringCatalog = [], disabled, local = false, rowsOnly = false, inline = false, onChange}) {
            const h = React.createElement;
            const groups = Map.groupBy(slots, slot => slot.modId);
            return renderSettingsControlsUi("TavernModelSlotGroupsUi", Array.from(groups, ([modId, rows]) => h(rowsOnly ? React.Fragment : packUi.StageSection, rowsOnly ? {key:modId} : {key:modId,title:rows[0].modName,foldKey:"model-slots/"+(local?"chat":"global")+"/"+modId,className:"dsh-local-section"},
                rows.map(slot => h(TavernDefaultModelSetting, {key:slot.id,inline,label:slot.label,title:slot.label,description:slot.purpose,kind:slot.kind,initialEffort:slot.reasoning,
                    fallback:local ? (globalThis.__dshTavernT?.("common.405dfd8d") ?? "跟随全局") : slot.kind === "scoring" ? (globalThis.__dshTavernT?.("settings.500edf29") ?? "使用判断接口默认模型") : slot.fallback === "background" ? (globalThis.__dshTavernT?.("settings.4339ab9e") ?? "跟随后台") : (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"),
                    selection:values[modId]?.[slot.id] || null,disabled,
                    catalog:slot.kind === "scoring" ? scoringCatalog.map(row=>({provider:row.provider,models:[{id:row.model}]})) : catalog,
                    onChange:selection=>onChange({modId,slotId:slot.id,selection})})))));
        }

        function PromptTemplateSettingsEntry({ sessionId } = {}) {
            const [error, setError] = React.useState("");
            const request = React.useRef(null);
            React.useEffect(() => () => { request.current?.close?.(); }, [sessionId]);
            function open() {
                setError(""); request.current?.close?.();
                if (!sessionId) {
                    const panel = createServerTemplatePanel({ window, rpc, globalSettings: true });
                    request.current = panel; panel.open(); return;
                }
                const detail = { handled: false, sessionId };
                request.current = detail;
                window.dispatchEvent(new CustomEvent("dsh-template-settings", { detail }));
                if (!detail.handled) setError((globalThis.__dshTavernT?.("settings.59df36ab") ?? "请等待本局加载完成后重试。"));
            }
            const h = React.createElement;
            // on 设置 › DSH Tavern a plain row of the 高级 card (explanation in 「?」).
            if (!sessionId) return renderSettingsControlsUi("PromptTemplateSettingsEntryUi", h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("settings.267ca8e8") ?? "提示词模板"), help: (globalThis.__dshTavernT?.("settings.aec8bdb4") ?? "调整 EJS 模板运行、兼容性与性能选项，对所有游戏生效。"), className: "dsh-tavern-template-entry",
                    note: error, noteRole: "alert" },
                h("button", { type: "button", className: "dsh-tavern-btn", onClick: open }, (globalThis.__dshTavernT?.("common.a2a18151") ?? "提示词模板设置"))));
            return renderSettingsControlsUi("PromptTemplateSettingsEntryUi", h("section", { className: sessionId ? "dsh-local-section" : "dsh-tavern-settings-group" },
                h("div", { className: "dsh-tavern-settings-row" },
                    h("div", { className: "dsh-tavern-settings-copy" },
                        h("strong", null, sessionId ? (globalThis.__dshTavernT?.("settings.0eb39e22") ?? "本局模板调试") : (globalThis.__dshTavernT?.("settings.267ca8e8") ?? "提示词模板")),
                        h("p", { className: "dsh-tavern-settings-desc" }, sessionId ? (globalThis.__dshTavernT?.("settings.64269b58") ?? "执行 EJS 命令，查看或调整本局变量。") : (globalThis.__dshTavernT?.("settings.aec8bdb4") ?? "调整 EJS 模板运行、兼容性与性能选项，对所有游戏生效。"))),
                    h("button", { type: "button", className: "dsh-tavern-btn", onClick: open }, sessionId ? (globalThis.__dshTavernT?.("common.3f153324") ?? "本局模板命令") : (globalThis.__dshTavernT?.("common.a2a18151") ?? "提示词模板设置"))),
                error ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, error) : null));
        }

        const displayPreferences = (() => {
            let value = null, revision = 0;
            const listeners = new Set();
            const key = "dsh-tavern:display-preferences-changed";
            const migrateDebug = createDebugMigration(window);
            // The top bar reads this before the first read lands; the shipped
            // default keeps it from flashing an empty row.
            function headerItemsOf(settings) {
                const input = settings && settings.headerItems;
                if (!input || typeof input !== "object" || !Array.isArray(input.items)) return { display: TAVERN_HEADER_DEFAULT.display, items: [...TAVERN_HEADER_DEFAULT.items] };
                return { display: input.display === "icon" ? "icon" : "icon-text", items: input.items.filter(item => typeof item === "string").slice(0, 24) };
            }
            // 对话始终在首位；旧配置或手改配置里缺了它、或排到后面，都在读取时纠正。
            function viewTabsOf(settings) {
                const input = settings && settings.viewTabs;
                return { items: tavernViewTabItems(input && typeof input === "object" && Array.isArray(input.items) ? input : null) };
            }
            function apply(settings) {
                const showDamper = settings
                    ? (Object.hasOwn(settings, "showDamperStatus")
                        ? settings.showDamperStatus !== false
                        : settings.narrativeDamper?.showTurnStatus !== false)
                    : true;
                value = { debugViewEnabled: settings.debugViewEnabled === true, showDamperStatus: showDamper, polishEnabled: settings.polishEnabled === true, headerItems: headerItemsOf(settings), viewTabs: viewTabsOf(settings) };
                document.documentElement.classList.toggle("dsh-tavern-hide-process", !value.debugViewEnabled);
                document.documentElement.classList.toggle("dsh-tavern-polish-enabled", value.polishEnabled);
                applyDebug(document, value.debugViewEnabled);
                listeners.forEach(listener => listener());
            }
            async function refresh() {
                const request = ++revision;
                // retry a failed migration on focus; never discard an unsaved legacy opt-in.
                try { await migrateDebug(enabled => displayPreferences.save({ debugViewEnabled: enabled })); } catch (_) {}
                try { const result = await rpc("getDisplayPreferences"); if (request === revision) apply(result); } catch (_) {}
            }
            return {
                subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
                snapshot: () => value,
                async save(patch) {
                    ++revision;
                    const result = await rpc("updateTavernSettings", { patch });
                    ++revision; apply(result.settings);
                    try { window.localStorage.setItem(key, String(Date.now())); } catch (_) {}
                },
                start() {
                    // hide developer/process content before the first server response.
                    const enabled = value?.debugViewEnabled === true;
                    document.documentElement.classList.toggle("dsh-tavern-hide-process", !enabled);
                    applyDebug(document, enabled);
                    refresh();
                    const onStorage = event => { if (event.key === key) refresh(); };
                    window.addEventListener("focus", refresh);
                    window.addEventListener("storage", onStorage);
                    window.addEventListener("dsh-tavern-settings-changed", refresh);
                    return () => { ++revision; window.removeEventListener("focus", refresh); window.removeEventListener("storage", onStorage); window.removeEventListener("dsh-tavern-settings-changed", refresh); document.documentElement.classList.remove("dsh-tavern-hide-process", "dsh-tavern-polish-enabled"); applyDebug(document, false); };
                }
            };
        })();
        function DebugSetting() {
            const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
            const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
            async function change(enabled) {
                setBusy(true); setNotice("");
                try { await displayPreferences.save({ debugViewEnabled: enabled }); setNotice((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")); }
                catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error.message || error) }) : ("保存失败：" + String(error.message || error)))); }
                finally { setBusy(false); }
            }
            const h = React.createElement;
            return renderSettingsControlsUi("DebugSettingUi", h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("settings.f6e9c96c") ?? "调试视图"), help: (globalThis.__dshTavernT?.("settings.999932f2") ?? "显示游玩中的思考、工具调用和执行记录，以及轨迹、Token 统计、子代理入口和版本信息。卡片工作台始终显示工作过程。"), note: notice },
                h(Switch, { label: (globalThis.__dshTavernT?.("settings.f6e9c96c") ?? "调试视图"), checked: preferences?.debugViewEnabled === true, disabled: preferences === null || busy, onChange: change })));
        }
        function HeaderItemsSettings(props) {
            const h = React.createElement;
            const locale = typeof useTavernLocale === "function" ? useTavernLocale() : "";
            // The settings page folds this block; the 顶栏设置 dialog is already
            // that one block, so folding there would hide everything behind a
            // title that repeats the dialog's own heading.
            const collapsible = !(props && props.collapsible === false);
            const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
            const catalog = React.useSyncExternalStore(tavernHeaderCatalog.subscribe, tavernHeaderCatalog.snapshot, tavernHeaderCatalog.snapshot);
            const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
            const [dragging, setDragging] = React.useState("");
            const dragRef = React.useRef("");
            const config = preferences && preferences.headerItems ? preferences.headerItems : TAVERN_HEADER_DEFAULT;
            const items = Array.isArray(config.items) ? config.items : [];
            const known = React.useMemo(function () {
                const list = [], seen = new Set();
                function push(entry) { if (!entry || !entry.id || seen.has(entry.id)) return; seen.add(entry.id); list.push(entry); }
                push({ id: "header:export", label: (globalThis.__dshTavernT?.("common.18889679") ?? "导出") });
                push({ id: "dsh-tavern:status", label: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态") });
                catalog.forEach(push);
                return list;
            }, [catalog, locale]);
            const byId = React.useMemo(function () {
                const map = new Map(known.map(entry => [entry.id, entry]));
                return id => map.get(id) || { id: id, label: String(id).replace(/^[^:]+:/, "") };
            }, [known]);
            const groups = React.useMemo(function () {
                const headerTools = known.filter(entry => entry.id === "header:export");
                return [[(globalThis.__dshTavernT?.("settings.883b0829") ?? "顶栏工具"), headerTools]].concat(tavernStartGroups(known.filter(entry => entry.id !== "header:export"), tavernUiExtensions.startGroups()));
            }, [known, locale]);
            async function save(next) {
                setBusy(true); setNotice("");
                try { await displayPreferences.save({ headerItems: { display: next.display, items: next.items } }); setNotice((globalThis.__dshTavernT?.("common.9aa2ecbd") ?? "已保存，对所有对话立即生效")); }
                catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error.message || error) }) : ("保存失败：" + String(error.message || error)))); }
                finally { setBusy(false); }
            }
            function changeItems(next) { return save({ display: config.display, items: next }); }
            function toggle(id) {
                if (busy) return;
                return changeItems(items.includes(id) ? items.filter(value => value !== id) : [...items, id]);
            }
            function move(id, delta) {
                if (busy) return;
                const index = items.indexOf(id), target = index + delta;
                if (index < 0 || target < 0 || target >= items.length) return;
                const next = items.slice();
                [next[index], next[target]] = [next[target], next[index]];
                return changeItems(next);
            }
            function drop(target) {
                const source = dragRef.current;
                dragRef.current = ""; setDragging("");
                if (busy || !source || source === target) return;
                const next = items.filter(value => value !== source);
                next.splice(next.indexOf(target) + (items.indexOf(source) < items.indexOf(target) ? 1 : 0), 0, source);
                return changeItems(next);
            }
            const mode = (value, title, description, preview) => h("button", {
                type: "button", className: "dsh-tavern-header-mode", role: "radio", "aria-checked": config.display === value, disabled: busy || preferences === null,
                onClick: function () { if (config.display !== value) save({ display: value, items: items }); }
            },
                h("span", { className: "dsh-tavern-header-mode-preview" }, preview),
                h("span", { className: "dsh-tavern-header-mode-name" }, h("span", { className: "dsh-tavern-header-radio" }), title),
                h("small", null, description));
            const chip = option => {
                const on = items.includes(option.id);
                return h("button", { key: option.id, type: "button", className: "dsh-tavern-header-chip" + (on ? " is-on" : ""), "aria-pressed": on, disabled: busy, onClick: function () { void toggle(option.id); } },
                    h("span", { className: "dsh-tavern-header-chip-icon", "aria-hidden": true }, tavernStartIcon(option.id, option, 13)),
                    option.label,
                    h("span", { className: "dsh-tavern-header-chip-state", "aria-hidden": true }, on ? "✓" : "＋"));
            };
            const headerSummary = (config.display === "icon" ? (globalThis.__dshTavernT?.("settings.947da5df") ?? "只显示图标") : (globalThis.__dshTavernT?.("settings.ec59a07e") ?? "图标 + 文字")) + " · " + items.length + (globalThis.__dshTavernT?.("settings.266ea303") ?? " 个按钮 · ") + tavernViewTabItems(preferences && preferences.viewTabs).length + (globalThis.__dshTavernT?.("settings.679e76ba") ?? " 个标签");
            const heading = h("strong", { className: "dsh-tavern-settings-title", key: "title" }, (globalThis.__dshTavernT?.("settings.580feb37") ?? "自定义顶栏"));
            return renderSettingsControlsUi("HeaderItemsSettingsUi", h(collapsible ? "details" : "section", { className: "dsh-tavern-settings-group dsh-tavern-header-settings-group" + (collapsible ? "" : " is-expanded") },
                collapsible ? h("summary", { className: "dsh-tavern-header-summary" },
                    heading,
                    h("span", { className: "dsh-tavern-header-summary-meta" }, headerSummary),
                    h("span", { className: "dsh-tavern-header-summary-chevron", "aria-hidden": true }, "▾")) : null,
                h("div", { className: "dsh-tavern-settings-copy" },
                    collapsible ? null : heading,
                    h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("settings.462ed57b") ?? "决定会话顶栏显示哪些按钮、按什么顺序、要不要文字。改动立即保存，对所有对话生效。全屏和右侧栏按钮由宿主提供，始终保留在最右。"))),
                h("div", { className: "dsh-tavern-header-modes", role: "radiogroup", "aria-label": (globalThis.__dshTavernT?.("settings.e00ebc58") ?? "顶栏显示方式") },
                    mode("icon", (globalThis.__dshTavernT?.("settings.947da5df") ?? "只显示图标"), (globalThis.__dshTavernT?.("settings.6b2078cb") ?? "最省空间，悬停显示名称"),
                        h(React.Fragment, null, h("span", { className: "dsh-tavern-header-mode-chip is-square" }, tavernStartIcon("dsh-tavern:worldbooks", null, 13)), h("span", { className: "dsh-tavern-header-mode-chip is-square" }, tavernStartIcon("dsh-tavern:cards", null, 13)))),
                    mode("icon-text", (globalThis.__dshTavernT?.("settings.ec59a07e") ?? "图标 + 文字"), (globalThis.__dshTavernT?.("settings.5d5923d8") ?? "一眼认出，适合宽屏"),
                        h(React.Fragment, null, h("span", { className: "dsh-tavern-header-mode-chip" }, tavernStartIcon("dsh-tavern:worldbooks", null, 13), (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")), h("span", { className: "dsh-tavern-header-mode-chip" }, tavernStartIcon("dsh-tavern:cards", null, 13), (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"))))),
                items.length ? h("ul", { className: "dsh-tavern-header-list" }, items.map(function (id, index) {
                    const entry = byId(id);
                    return h("li", {
                        key: id, className: "dsh-tavern-header-list-row" + (dragging === id ? " is-dragging" : ""),
                        onDragOver: function (event) { if (dragRef.current && dragRef.current !== id) event.preventDefault(); },
                        onDrop: function (event) { event.preventDefault(); void drop(id); }
                    },
                        h("span", {
                            className: "dsh-tavern-header-grip", title: (globalThis.__dshTavernT?.("common.2980f293") ?? "拖动排序"), "aria-hidden": true, draggable: !busy,
                            onDragStart: function (event) { dragRef.current = id; setDragging(id); if (event.dataTransfer) { event.dataTransfer.effectAllowed = "move"; try { event.dataTransfer.setData("text/plain", id); } catch (_) {} } },
                            onDragEnd: function () { dragRef.current = ""; setDragging(""); }
                        }, "⋮⋮"),
                        h("span", { className: "dsh-tavern-header-list-icon", "aria-hidden": true }, tavernStartIcon(id, entry, 16)),
                        h("span", { className: "dsh-tavern-header-list-name" }, h("strong", null, entry.label), h("small", null, id === "header:export" || id === "dsh-tavern:status" ? (globalThis.__dshTavernT?.("settings.56477e84") ?? "原有按钮") : (globalThis.__dshTavernT?.("settings.e09f3884") ?? "侧栏页面"))),
                        h("span", { className: "dsh-tavern-header-list-ops" },
                            h("button", { type: "button", className: "dsh-tavern-header-op", "aria-label": (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), title: (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), disabled: busy || index === 0, onClick: function () { void move(id, -1); } }, "↑"),
                            h("button", { type: "button", className: "dsh-tavern-header-op", "aria-label": (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), title: (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), disabled: busy || index === items.length - 1, onClick: function () { void move(id, 1); } }, "↓"),
                            h("button", { type: "button", className: "dsh-tavern-header-op is-danger", "aria-label": (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), title: (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), disabled: busy, onClick: function () { void toggle(id); } }, "×")));
                })) : h("p", { className: "dsh-tavern-header-empty" }, (globalThis.__dshTavernT?.("settings.0aa2f530") ?? "顶栏上没有可编辑的按钮了。从下方添加，或点「恢复默认」找回导出。")),
                h("div", { className: "dsh-tavern-header-catalog" },
                    h("strong", { className: "dsh-tavern-settings-title" }, (globalThis.__dshTavernT?.("settings.54b9bbfb") ?? "可添加的按钮")),
                    h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("settings.5c553cc7") ?? "「顶栏工具」是顶栏自带的按钮；其余与侧栏开始页一致，插件注册的页面也会出现在这里。")),
                    groups.filter(group => group[1].length).map(function ([title, options]) {
                        return h("div", { key: title, className: "dsh-tavern-header-catalog-group" },
                            h("div", { className: "dsh-tavern-header-catalog-title" }, title),
                            h("div", { className: "dsh-tavern-header-chips" }, options.map(chip)));
                    })),
                h("div", { className: "dsh-tavern-header-foot" },
                    h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("settings.eed5ac2b") ?? "手机和窄窗口上统一只显示图标；放不下的页面会收进顶栏末尾的「⋯」菜单。酒馆状态和导出不会收起。")),
                    h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { void save({ display: TAVERN_HEADER_DEFAULT.display, items: [...TAVERN_HEADER_DEFAULT.items] }); } }, (globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"))),
                notice ? h("p", { className: "dsh-tavern-settings-desc", role: "status" }, notice) : null,
                h(TavernViewTabsSettings)));
        }

        function useCandidatePreferences() {
            const [preferences, setPreferences] = React.useState({});
            React.useEffect(function () {
                let active = true;
                let changed = false;
                function update(event) { changed = true; setPreferences(event.detail); }
                window.addEventListener("dsh-tavern-candidate-preferences", update);
                rpc("getCandidatePreferences").then(result => {
                    if (active && !changed) setPreferences(result);
                }, () => {});
                return () => { active = false; window.removeEventListener("dsh-tavern-candidate-preferences", update); };
            }, []);
            return preferences;
        }

        // 设置 → 酒馆插件：安装插件并管理已装的插件。
        const canCheckPluginUpdates = ({ source }) => source?.kind === "github" || (source?.kind === "builtin" && Boolean(source.releaseRepo));
        function TavernUserPluginsSettings(props = {}) {
            const [manageOpen, setManageOpen] = React.useState(false);
            const h = React.createElement;
            const [data, setData] = React.useState(null);
            const [updates, setUpdates] = React.useState(null);
            const [checking, setChecking] = React.useState(false);
            const [url, setUrl] = React.useState("");
            const [busy, setBusy] = React.useState(false);
            const [notice, setNotice] = React.useState("");
            const [error, setError] = React.useState("");
            const zipInput = React.useRef(null);
            function updateSummary(next) {
                const items = Object.keys(next).map(function (folder) { return next[folder]; });
                const available = items.filter(function (item) { return item.status === "available"; }).length;
                const blocked = items.filter(function (item) { return item.status === "blocked"; }).length;
                const failed = items.filter(function (item) { return item.status === "error"; }).length;
                const results = [
                    available && (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.397b4c0b", { p0: available }) : ("有 " + available + " 个插件可以更新")),
                    blocked && (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.e0ec91d7", { p0: blocked }) : ("有 " + blocked + " 个插件的新版暂不可安装")),
                    failed && (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.fdc30d59", { p0: failed }) : (failed + " 个插件检查失败"))
                ].filter(Boolean);
                return {
                    failed: failed > 0,
                    text: (globalThis.__dshTavernT?.("settings.2034c683") ?? "检查完成：") + (results.join("，") || (globalThis.__dshTavernT?.("settings.01484b8f") ?? "没有发现新版本")) + "。"
                };
            }
            async function checkUpdates(announce) {
                setChecking(true);
                if (announce) { setNotice(""); setError(""); }
                try {
                    // 点「检查更新」是明确的重查，跳过 5 分钟的 Release 缓存。
                    const result = await rpc("checkUserPluginUpdates", announce ? { fresh: true } : undefined);
                    const next = {};
                    (result && result.plugins || []).forEach(function (item) { next[item.folder] = item; });
                    setUpdates(next);
                    if (announce) {
                        const summary = updateSummary(next);
                        if (summary.failed) setError(summary.text);
                        else setNotice(summary.text);
                    }
                } catch (err) {
                    setUpdates({});
                    if (announce) setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.9cf6f096", { p0: String(err && err.message || err) }) : ("检查更新失败：" + String(err && err.message || err))));
                }
                finally { setChecking(false); }
            }
            async function refresh() {
                try {
                    const next = await rpc("listUserPlugins");
                    setData(next);
                    if ((next.plugins || []).some(canCheckPluginUpdates)) await checkUpdates();
                    else setUpdates({});
                } catch (err) { setError(String(err && err.message || err)); }
            }
            React.useEffect(function () { void refresh(); }, []);
            async function run(work, done) {
                setBusy(true); setError(""); setNotice("");
                try {
                    const result = await work();
                    window.dispatchEvent(new CustomEvent("dsh-tavern-user-plugins-changed"));
                    setNotice(done(result));
                    await refresh();
                }
                catch (err) { setError(String(err && err.message || err)); }
                finally { setBusy(false); }
            }
            const installed = function (result) {
                const plugin = result.plugin;
                // warning 说明这次走了备用线路（jsDelivr）或退回了默认分支，得让用户看见。
                const note = plugin.warning ? "（" + plugin.warning + "）" : "";
                return (plugin.replaced ? (globalThis.__dshTavernT?.("settings.f54a93c8") ?? "已更新 ") : (globalThis.__dshTavernT?.("settings.f54e2e9e") ?? "已安装 ")) + plugin.name + (plugin.version ? " " + plugin.version : "") + (plugin.replaced ? (globalThis.__dshTavernT?.("settings.f9261147") ?? "，重启 DSH 后生效。") : (globalThis.__dshTavernT?.("settings.80cee25a") ?? "，刷新页面后生效。")) + note;
            };
            function installUrl() {
                if (!url.trim()) return;
                void run(function () { return rpc("installUserPlugin", { url: url.trim() }); }, function (result) { setUrl(""); return installed(result); });
            }
            function installZip(event) {
                const file = event.target.files && event.target.files[0];
                event.target.value = "";
                if (!file) return;
                void run(async function () {
                    const response = await fetch("/api/dsh-tavern/card-upload", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
                    let reply = null;
                    try { reply = await response.json(); } catch (_error) {}
                    if (!reply || !reply.ok) throw new Error(reply && reply.error || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: response.status }) : ("上传失败（HTTP " + response.status + "）")));
                    return rpc("installUserPluginUpload", { uploadId: reply.uploadId, name: file.name });
                }, installed);
            }
            async function remove(plugin) {
                const ok = await askTavernConfirm((globalThis.__dshTavernT?.("settings.9376713a") ?? "插件文件夹会移到 plugin-backups 备份目录，可以手动找回。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.a28c5ec7", { p0: plugin.name }) : ("删除插件 " + plugin.name + "？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "plugin" });
                if (!ok) return;
                void run(function () { return rpc("removeUserPlugin", { folder: plugin.folder }); }, function () { return (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.2d234381", { p0: plugin.name }) : ("已删除 " + plugin.name + "，刷新页面后生效。")); });
            }
            function toggle(plugin) {
                const enable = plugin.enabled === false;
                void run(function () { return rpc(enable ? "enableUserPlugin" : "disableUserPlugin", { folder: plugin.folder }); }, function () {
                    window.dispatchEvent(new CustomEvent("dsh-tavern-settings-changed"));
                    const label = (enable ? (globalThis.__dshTavernT?.("common.d2b99812") ?? "已启用 ") : (globalThis.__dshTavernT?.("common.3a128658") ?? "已停用 ")) + plugin.name;
                    return plugin.packageName === "dsh-tavern-memory-book" ? label : label + (globalThis.__dshTavernT?.("settings.80cee25a") ?? "，刷新页面后生效。");
                });
            }
            // 「已是最新」是插件状态，放在名称和「已加载」旁边，不占按钮区。
            function updateBadge(plugin) {
                const info = updates && updates[plugin.folder];
                if (checking && !info) return h("span", { className: "dsh-tavern-user-plugin-update is-checking" }, (globalThis.__dshTavernT?.("settings.c102f225") ?? "检查更新…"));
                if (info && info.status === "latest") return h("span", { className: "dsh-tavern-user-plugin-update is-latest", title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.fc5c2202", { p0: info.current ? " " + info.current : "" }) : ("已安装最新版本" + (info.current ? " " + info.current : ""))) }, (globalThis.__dshTavernT?.("common.5985ee9a") ?? "已是最新"));
                return null;
            }
            // Only offer an update when the latest Release is actually newer than what is installed.
            function updateAction(plugin) {
                const info = updates && updates[plugin.folder];
                const builtin = plugin.source.kind === "builtin";
                if (builtin && (info?.status !== "available" || !info.target)) return null;
                if (checking && !info) return null;
                if (info && info.status === "latest") return null;
                const latest = info && info.status === "available" ? String(info.latest || "").replace(/^v(?=\d)/i, "") : "";
                const title = info && info.status === "branch" ? (globalThis.__dshTavernT?.("settings.d164468b") ?? "这个插件没有 Release，更新会重新下载默认分支的最新代码")
                    : info && info.status === "ref" ? (globalThis.__dshTavernT?.("settings.a4e90041") ?? "这个插件固定在分支或标签上，更新会重新下载同一个分支或标签")
                        : info && info.status === "error" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.9cf6f096", { p0: info.reason }) : ("检查更新失败：" + info.reason))
                            : info && info.status === "unknown" ? (globalThis.__dshTavernT?.("settings.942d15a8") ?? "无法比较版本号（最新 Release：") + (info.latest || (globalThis.__dshTavernT?.("settings.86f9195e") ?? "未标注")) + (globalThis.__dshTavernT?.("settings.deaece33") ?? "），仍可手动更新") : undefined;
                const args = builtin ? { folder: plugin.folder, target: info.target } : { folder: plugin.folder };
                return h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || (builtin && checking), title: title, onClick: function () { void run(function () { return rpc("updateUserPlugin", args); }, installed); } }, latest ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c2a01f8c", { p0: latest }) : ("更新到 " + latest)) : (globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新"));
            }
            const stateLabel = { loaded: (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用"), pending: (globalThis.__dshTavernT?.("settings.4fba7a3b") ?? "刷新后生效"), restart: (globalThis.__dshTavernT?.("settings.cd17fa0c") ?? "重启 DSH 后生效"), failed: (globalThis.__dshTavernT?.("settings.f6b7a41e") ?? "加载失败"), skipped: (globalThis.__dshTavernT?.("settings.43e203c1") ?? "未加载"), disabled: (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用") };
            const sourceLabel = function (source) { return source.kind === "builtin" ? (source.releaseRepo ? (globalThis.__dshTavernT?.("settings.cbdf07a4") ?? "内置插件 · 支持单独更新") : (globalThis.__dshTavernT?.("settings.8a00108b") ?? "内置插件 · 默认启用，随酒馆更新，不可删除")) : source.kind === "github" ? "GitHub · " + source.repo + (source.resolved ? " · " + source.resolved : "") : source.kind === "zip" ? (globalThis.__dshTavernT?.("settings.785a3393") ?? "ZIP 上传") : source.kind === "managed" ? (globalThis.__dshTavernT?.("settings.8610a4ee") ?? "舞台模组 · 由模组管理器维护") : (globalThis.__dshTavernT?.("settings.9df0fdf5") ?? "手动放入"); };
            // 卡内插件由人物卡库管理，内置舞台模组在「管理模组」里。
            const plugins = (data?.plugins || []).filter(({ source }) => source.kind !== "card" && !(source.kind === "managed" && source.builtin));
            const ui = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.SettingsControls;
            const kit = ui && tavernModernUi.UI;
            const installActions = h(React.Fragment, null,
                    h(kit?.Button || "button", { type: "button", ...(kit ? { variant: "primary" } : { className: "dsh-tavern-btn primary" }), disabled: busy, onClick: installUrl }, busy ? (globalThis.__dshTavernT?.("common.1cac8ac7") ?? "处理中…") : (globalThis.__dshTavernT?.("common.087db63a") ?? "安装")),
                    h(kit?.Button || "button", { type: "button", ...(kit ? { variant: "outline" } : { className: "dsh-tavern-btn" }), disabled: busy, onClick: function () { if (zipInput.current) zipInput.current.click(); } }, (globalThis.__dshTavernT?.("settings.6a8d3586") ?? "上传 ZIP")),
                    h("input", { ref: zipInput, type: "file", accept: ".zip,application/zip", hidden: true, onChange: installZip }));
            return renderSettingsControlsUi("TavernUserPluginsSettingsUi", h(kit?.Stack || "div", kit ? { "data-plugin-list": "" } : { className: "dsh-tavern-user-plugins" },
                ui ? h(ui.PluginInstallUi, {
                    label: globalThis.__dshTavernT?.("settings.fd6d6480") ?? "插件地址", value: url, disabled: busy, onChange: setUrl,
                    placeholder: globalThis.__dshTavernT?.("settings.5949fe4d") ?? "粘贴插件的 GitHub 地址，例如 https://github.com/作者/仓库"
                }, installActions) : h("div", { className: "dsh-tavern-user-plugins-install" },
                    // the shared inline text field; Enter keeps the address, 安装 installs it.
                    h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("settings.fd6d6480") ?? "插件地址"), hideLabel: true, value: url, disabled: busy, placeholder: (globalThis.__dshTavernT?.("settings.5949fe4d") ?? "粘贴插件的 GitHub 地址，例如 https://github.com/作者/仓库"),
                        onCommit: function (value) { setUrl(value); } }),
                    installActions),
                h(kit?.Text || "p", kit ? { tone: "secondary", variant: "caption" } : { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("settings.8e9b80a2") ?? "插件会运行在你的电脑上，只装信任的作者发布的插件。有 Release 时安装最新 Release，否则安装默认分支；连不上 GitHub 时会自动改用 jsDelivr，两边都不通时可以在仓库页面下载 ZIP 后上传。")),
                notice ? h("p", { className: "dsh-tavern-user-plugins-notice", role: "status" }, notice) : null,
                error ? h("p", { className: "dsh-tavern-settings-error", role: "alert" }, error) : null,
                plugins.length ? h(kit?.Inline || "div", kit ? { justify: "between", "data-plugin-heading": "" } : { className: "dsh-tavern-user-plugins-head" },
                    h(kit?.Text || "span", kit ? { variant: "bodyStrong" } : { className: "dsh-tavern-user-plugins-head-title" }, (globalThis.__dshTavernT?.("settings.73288930") ?? "已装的插件")),
                    plugins.some(canCheckPluginUpdates)
                        ? h(kit?.Button || "button", { type: "button", ...(kit ? { variant: "outline" } : { className: "dsh-tavern-btn" }), disabled: busy || checking, onClick: function () { void checkUpdates(true); } }, checking ? (globalThis.__dshTavernT?.("settings.5fc65af5") ?? "检查中…") : (globalThis.__dshTavernT?.("common.a6df3858") ?? "检查更新"))
                        : null) : null,
                data && plugins.length === 0 ? h(EmptyState, { compact: true, noun: (globalThis.__dshTavernT?.("common.76fcd732") ?? "插件") }) : null,
                plugins.length ? h(kit?.Stack || "ul", kit ? { gap: 12 } : { className: "dsh-tavern-user-plugins-list" }, plugins.map(function (plugin) {
                    const managed = plugin.source.kind === "managed";
                    const updateInfo = updates && updates[plugin.folder];
                    const hasOwnIcon = typeof builtinPluginIconPath === "function" && Boolean(builtinPluginIconPath(plugin.name));
                    const actions = h(React.Fragment, null,
                            managed ? h(kit?.Button || "button", {type:"button", ...(kit ? { size: "sm" } : { className: "dsh-tavern-btn" }), onClick:()=>setManageOpen(true)}, (globalThis.__dshTavernT?.("settings.67f2147e") ?? "管理模组")) : h(kit?.Button || "button", { type: "button", ...(kit ? { size: "sm" } : { className: "dsh-tavern-btn" }), disabled: busy, onClick: function () { toggle(plugin); } }, plugin.enabled === false ? (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用") : (globalThis.__dshTavernT?.("common.d989e551") ?? "停用")),
                            canCheckPluginUpdates(plugin) ? updateAction(plugin) : null,
                            (managed || plugin.source.kind === "builtin") ? null : h(kit?.Button || "button", { type: "button", ...(kit ? { danger: true, size: "sm" } : { className: "dsh-tavern-btn danger" }), disabled: busy, onClick: function () { void remove(plugin); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")));
                    if (ui) return h(ui.PluginRowUi, {
                        key: plugin.folder, name: plugin.name, version: plugin.version, state: plugin.state,
                        icon: h("span", { className: "dsh-tavern-user-plugin-icon" + (hasOwnIcon ? " is-builtin" : ""), "aria-hidden": true },
                            typeof renderPluginGlyph === "function" ? renderPluginGlyph(plugin.name, 19) : null),
                        status: stateLabel[plugin.state] || plugin.state,
                        statusTitle: plugin.state === "restart" ? (globalThis.__dshTavernT?.("settings.4a57cbe0") ?? "插件文件已更新，重启 DSH 后会加载新版本，这里自动变回「已启用」") : undefined,
                        update: canCheckPluginUpdates(plugin) ? updateBadge(plugin) : null, description: plugin.description,
                        source: sourceLabel(plugin.source), reason: plugin.source.kind === "builtin" ? updateInfo?.reason : null, error: plugin.reason
                    }, actions);
                    return h("li", { key: plugin.folder, className: "dsh-tavern-user-plugin is-" + plugin.state },
                        h("div", { className: "dsh-tavern-user-plugin-main" },
                            h("span", { className: "dsh-tavern-user-plugin-icon" + (hasOwnIcon ? " is-builtin" : ""), "aria-hidden": true },
                                typeof renderPluginGlyph === "function" ? renderPluginGlyph(plugin.name, 19) : null),
                            h("div", { className: "dsh-tavern-user-plugin-copy" },
                                h("strong", null, plugin.name, plugin.version ? h("small", null, " " + plugin.version) : null,
                                    h("span", { className: "dsh-tavern-user-plugin-state", title: plugin.state === "restart" ? (globalThis.__dshTavernT?.("settings.4a57cbe0") ?? "插件文件已更新，重启 DSH 后会加载新版本，这里自动变回「已启用」") : undefined }, stateLabel[plugin.state] || plugin.state),
                                    canCheckPluginUpdates(plugin) ? updateBadge(plugin) : null),
                                plugin.description ? h("span", null, plugin.description) : null,
                                h("span", { className: "dsh-tavern-user-plugin-source" }, sourceLabel(plugin.source)),
                                plugin.source.kind === "builtin" && updateInfo?.reason ? h("span", { className: "dsh-tavern-user-plugin-source" }, updateInfo.reason) : null,
                                plugin.reason ? h("span", { className: "dsh-tavern-settings-error" }, plugin.reason) : null)),
                        h("div", { className: "dsh-tavern-user-plugin-actions" },
                            actions));
                })) : null,
                manageOpen ? h(StagePackView, {view:ui=>ui.mods.ModManager, rpc, onClose:()=>setManageOpen(false)}) : null,
                h(kit?.Stack || "div", kit ? { gap: 8, "data-plugin-folder": "" } : { className: "dsh-tavern-user-plugins-folder" },
                    h(kit?.Text || "span", { ...(kit ? { tone: "secondary", variant: "caption" } : { className: "dsh-tavern-settings-desc" }), title: data ? data.dir : "" }, data ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("settings.2b0deca7", { p0: data.dir }) : ("插件文件夹：" + data.dir)) : ""),
                    h(kit?.Button || "button", { type: "button", ...(kit ? { variant: "outline" } : { className: "dsh-tavern-btn" }), disabled: busy, onClick: function () { void rpc("openUserPluginsFolder").catch(function (err) { setError(String(err && err.message || err)); }); } }, (globalThis.__dshTavernT?.("settings.641ed25f") ?? "打开插件文件夹")))));
        }

        // @include modules/global-settings.js
        const { TavernSettingsSection, TavernPluginsSettingsSection, TavernStageConfigTab, stageGlobalSettingsOptions } = createGlobalSettingsModule({
            React, rpc, notifySettingsChanged: () => { window.dispatchEvent(new CustomEvent("dsh-tavern-settings-changed")); notifyTavernDataChanged(["sessions"], "global-settings"); },
            TavernDefaultModelSetting, TavernModelSlotGroups, HeaderItemsSettings,
            PromptTemplateSettingsEntry, ContextCompactionSettings, TavernUserPluginsSettings, DebugSetting, SpineRuntimeEntry,
            // 舞台引擎 › 模组 (mod-manager.js), drawn once the stage client binds it, in the row its page passes.
            ForkModManagerEntry: props => React.createElement(StagePackView, { view: ui => ui.ModManagerEntry, rpc, Row: props && props.Row || TavernSettingRow }),
            // the shared row and controls of the page.
            TavernSettingRow, InlineField, Switch, HelpTip: typeof HelpTip === "function" ? HelpTip : null
        });
