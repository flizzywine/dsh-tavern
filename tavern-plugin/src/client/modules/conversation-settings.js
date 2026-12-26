// 本局设置 — the per-game page of the right panel, drawn in the panel language of 舞台设置 (the tab beside it): caption
// sections on a hairline, one row per setting with its name on the left and its value or switch on the right edge,
// explanations only in the 「?」. The stage keeps its own options: here it is one row that opens 舞台设置. Host services and
// sibling pieces are supplied explicitly rather than read from play-controls.
function createConversationSettingsModule({
    React, rpc, useLiveTavernView, useTavernSessionMode, isPlayMode,
    invalidateView, notifyTavernDataChanged, openTab, packUi, backgroundModelLabel
}) {
    const h = React.createElement;
    const errorText = err => String(err && err.message || err);
    const FOLD = title => (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.63a29eec", { p0: title }) : ("本局设置 › " + title));
    const help = (label, text) => h(SessionHelp, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: label }) : (label + "说明")) }, text);

    // Every write of this page goes through here: the page head says 「正在保存… / 已保存」 for the session, and the template
    // actions wait for writes still in flight (a name typed and the menu clicked at once).
    const tavernSettingsSessionReads = new Map();
    const tavernSettingsPendingWrites = new Map();
    const saveListeners = new Map();
    function emitSaveState(sessionId, state) { for (const listener of [...(saveListeners.get(sessionId) || [])]) listener(state); }
    // A successful write clears only its own error. Unrelated switches can save independently.
    function settingKey(method, patch) {
        if (patch.setting) return JSON.stringify([method, patch.setting.plugin, patch.setting.key]);
        if (patch.modModelSelection) return JSON.stringify([method, patch.modModelSelection.modId, patch.modModelSelection.slotId]);
        if (patch.backgroundTasks) return JSON.stringify([method, "backgroundTasks", Object.keys(patch.backgroundTasks)[0]]);
        return JSON.stringify([method, Object.keys(patch)[0]]);
    }
    function trackTavernSettingsWrite(sessionId, key, promise) {
        let entry = tavernSettingsPendingWrites.get(sessionId);
        if (!entry) {
            entry = { promises: new Set(), failures: new Map() };
            tavernSettingsPendingWrites.set(sessionId, entry);
        }
        const settle = (ok, err) => {
            entry.promises.delete(promise);
            if (ok) entry.failures.delete(key);
            else entry.failures.set(key, errorText(err));
            if (entry.promises.size) return;
            if (!entry.failures.size || !saveListeners.has(sessionId)) tavernSettingsPendingWrites.delete(sessionId);
            emitSaveState(sessionId, entry.failures.size ? "idle" : "saved");
        };
        entry.promises.add(promise);
        emitSaveState(sessionId, "saving");
        promise.then(() => settle(true), err => settle(false, err));
        return promise;
    }
    async function flushTavernSettingsWrites(sessionId, { requireSuccess = false } = {}) {
        // Keep the batch alive for this action even if the tab closes and its last listener is removed.
        let entry = tavernSettingsPendingWrites.get(sessionId);
        await new Promise(resolve => setTimeout(resolve, 0));
        entry = tavernSettingsPendingWrites.get(sessionId) ?? entry;
        while (entry?.promises.size) {
            await Promise.allSettled([...entry.promises]);
            entry = tavernSettingsPendingWrites.get(sessionId) ?? entry;
        }
        if (requireSuccess && entry?.failures.size) {
            const reason = entry.failures.values().next().value;
            throw new Error(globalThis.__dshTavernT
                ? globalThis.__dshTavernT("conversationSettings.5c7afeb7", { p0: reason })
                : ("本局设置保存失败，未保存为默认模板：" + reason));
        }
    }
    function useSaveState(sessionId) {
        const [state, setState] = React.useState("idle");
        React.useEffect(() => {
            let timer = 0;
            const listener = next => { clearTimeout(timer); setState(next); if (next === "saved") timer = setTimeout(() => setState("idle"), 1800); };
            if (!saveListeners.has(sessionId)) saveListeners.set(sessionId, new Set());
            saveListeners.get(sessionId).add(listener);
            return () => {
                clearTimeout(timer);
                const listeners = saveListeners.get(sessionId);
                listeners.delete(listener);
                if (listeners.size) return;
                saveListeners.delete(sessionId);
                if (!tavernSettingsPendingWrites.get(sessionId)?.promises.size) tavernSettingsPendingWrites.delete(sessionId);
            };
        }, [sessionId]);
        return state;
    }
    function readTavernSettingsSession(sessionId) {
        const pending = tavernSettingsSessionReads.get(sessionId);
        if (pending) return pending;
        const read = rpc("getSession", {}, sessionId).finally(() => { if (tavernSettingsSessionReads.get(sessionId) === read) tavernSettingsSessionReads.delete(sessionId); });
        tavernSettingsSessionReads.set(sessionId, read);
        return read;
    }
    // The controller and its RPCs are shared; the modern surface supplies all of its own controls.
    const SettingsUiContext = React && typeof React.createContext === "function" ? React.createContext(null) : null;
    function uiAdapter(name, fallback, extra) {
        return function SettingsUiAdapter(props) {
            const ui = SettingsUiContext && typeof React.useContext === "function" ? React.useContext(SettingsUiContext) : null;
            return h(ui?.[name] || fallback, extra && ui ? { ...props, ...extra } : props);
        };
    }
    const SessionHelp = uiAdapter("Help", HelpTip);
    const SessionField = uiAdapter("Field", InlineField, { numberProblem: inlineNumberProblem });
    const SessionRow = uiAdapter("Row", InlineRow);
    const SessionSection = uiAdapter("Group", packUi.StageSection);
    const SessionSwitchRow = uiAdapter("SwitchRow", packUi.SwitchRow);
    const SessionLoading = uiAdapter("Loading", PanelLoading);
    const SessionEmpty = uiAdapter("Empty", EmptyState);
    const SessionRows = uiAdapter("Rows", function LegacyRows(props) { return h("div", { className: "dsh-session-rows" }, props.children); });
    function SessionProblem({ text, retry }) {
        const ui = React.useContext(SettingsUiContext);
        const retryLabel = retry ? (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试") : undefined;
        return ui ? h(ui.Problem, { text, retry, retryLabel }) : h("div", { role: "alert", className: "dsh-session-problem" }, h(packUi.HintLine, { text, action: retryLabel, onAction: retry }));
    }
    // A section's rows: one hairline between rows, nothing around them.
    const rows = (...children) => h(SessionRows, { className: "dsh-session-rows" }, ...children);
    // ⚠ + one sentence (+ 重试 for a failed read), announced where it happened.
    const problemLine = (text, retry) => text ? h(SessionProblem, { text, retry }) : null;

    // ---------- 玩法 ----------
    function SessionPlayerSettings({ sessionId }) {
        const player = useLiveTavernView(sessionId, undefined, [["playerName"]]);
        const [error, setError] = React.useState("");
        const [busy, setBusy] = React.useState(false);
        const name = player?.view ? player.view.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你") : "";
        async function save(userName) {
            if (userName === name) return;
            setBusy(true);
            setError("");
            try {
                await trackTavernSettingsWrite(sessionId, "playerName", rpc("setPlayerName", { userName }, sessionId));
                invalidateView(sessionId);
                notifyTavernDataChanged(["sessions"], "play-controls");
            } catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: errorText(err) }) : ("保存失败：" + errorText(err)))); }
            finally { setBusy(false); }
        }
        const displayName = name === "你" ? (globalThis.__dshTavernT?.("common.5630b886") ?? "你") : name;
        return h(SessionField, { kind: "text", label: (globalThis.__dshTavernT?.("common.f38de842") ?? "玩家称呼"), value: displayName, maxLength: 80,
            placeholder: name ? (globalThis.__dshTavernT?.("common.5630b886") ?? "你") : (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…"), disabled: busy || !name,
            error: error || (player?.error ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: player.error }) : ("读取失败：" + player.error)) : ""),
            help: help((globalThis.__dshTavernT?.("common.f38de842") ?? "玩家称呼"), (globalThis.__dshTavernT?.("conversationSettings.1a901f3a") ?? "本局故事使用的称呼。人设管理中的绑定会填入人设名称。留空时使用「你」。")),
            onCommit: save });
    }
    function SessionPreset({ sessionId }) {
        const [data, setData] = React.useState(null), [error, setError] = React.useState(""), [busy, setBusy] = React.useState(false);
        async function refresh(mount) {
            const [catalog, session] = await Promise.all([rpc("listPresets", {}, sessionId), mount ? readTavernSettingsSession(sessionId) : rpc("getSession", {}, sessionId)]);
            setData({ presets: catalog.presets || [], current: session.view?.runtimePreset });
        }
        React.useEffect(() => { refresh(true).catch(err => setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: errorText(err) }) : ("读取失败：" + errorText(err))))); }, []);
        async function change(path) {
            setBusy(true); setError("");
            try {
                await trackTavernSettingsWrite(sessionId, "preset", rpc("applyConversationPreset", { sessionId, path }, sessionId));
                await refresh();
                invalidateView(sessionId);
                notifyTavernDataChanged(["presets", "sessions"], "presets");
            } catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: errorText(err) }) : ("保存失败：" + errorText(err)))); }
            finally { setBusy(false); }
        }
        const current = data?.current;
        return h(SessionField, { kind: "menu", label: (globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"), controlLabel: (globalThis.__dshTavernT?.("common.5b12ab5c") ?? "本局预设"), value: current?.id || "", disabled: busy || !data, error, onCommit: change,
            help: help((globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"), (globalThis.__dshTavernT?.("conversationSettings.74534cfa") ?? "为本局选择一套酒馆预设，应用其中的提示词和正则。")),
            placeholder: data ? undefined : (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…"),
            options: [{ value: "", label: (globalThis.__dshTavernT?.("common.12c90f4d") ?? "不使用酒馆预设") },
                ...(current?.id && !data.presets.some(p => p.path === current.id) ? [{ value: current.id, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.5f56b751", { p0: current.name }) : (current.name + "（源文件已移除）")) }] : []),
                ...(data?.presets || []).filter(p => p.valid && p.recognized).map(p => ({ value: p.path, label: p.title }))] });
    }

    // ---------- 后台配置 (模型 · 功能 · 前台工具 · the stage row's leftovers): one read, one writer ----------
    // `preview` is shown at once and put back if the write fails (a switch that flips back); the write's result is merged.
    // One read of a settings record, read again when a Tavern module (the stage, a plugin) turns on or off so its rows come
    // and go; a write holds those re-reads until it settles, then reconciles with one more read.
    const settingsEvents = ["dsh-tavern-mods-changed", "dsh-tavern-settings-changed"];
    function useSessionSettings(sessionId, { readMethod, writeMethod, signalId, signalKinds, trackRequestTools = false }) {
        const [data, setData] = React.useState(null), [error, setError] = React.useState(""), [busy, setBusy] = React.useState(false);
        const active = React.useRef(null);
        React.useEffect(() => {
            const reader = createSessionRefreshController({
                load: ({ signal }) => rpc(readMethod, { sessionId }, sessionId, { signal }),
                loadTimeoutMs: 10000,
                onResult: result => { setData(result); setError(""); },
                onError: err => setError(errorText(err))
            });
            const state = { reader, writing: false };
            active.current = state;
            const refresh = () => { if (!state.writing) reader.request(); };
            reader.start();
            const stops = signalKinds.map(kind => tavernSessionSignals?.subscribe(signalId, kind, refresh));
            if (trackRequestTools) stops.push(tavernSessionSignals?.subscribe(sessionId, "request-tools", refresh));
            const events = readMethod === "listGamePlugins" ? [...settingsEvents, "dsh-tavern-plugin-graph-applied"] : settingsEvents;
            for (const event of events) window.addEventListener(event, refresh);
            refresh();
            return () => {
                active.current = null;
                reader.stop();
                for (const stop of stops) stop?.();
                for (const event of events) window.removeEventListener(event, refresh);
            };
        }, [sessionId, readMethod, signalId, trackRequestTools]);
        // `preview` is shown at once and put back if the write fails (a switch that flips back); the write's result is merged.
        async function save(patch, preview) {
            const state = active.current;
            if (!state || state.writing || !data) return "";
            const before = data;
            if (preview) setData({ ...data, ...preview });
            state.writing = true;
            setBusy(true);
            state.reader.replace();
            try {
                const result = await trackTavernSettingsWrite(sessionId, settingKey(writeMethod, patch), rpc(writeMethod, { sessionId, ...patch }, sessionId));
                if (active.current === state) { setData(current => ({ ...current, ...result })); setError(""); }
                invalidateView(sessionId);
                return "";
            } catch (err) { if (active.current === state) setData(before); return (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: errorText(err) }) : ("保存失败：" + errorText(err))); }
            finally {
                if (active.current === state) { state.writing = false; setBusy(false); state.reader.request(); }
            }
        }
        const load = () => { const state = active.current; if (state && !state.writing) state.reader.request(); };
        return { data, error, busy, load, save };
    }
    const useSessionConfig = sessionId => useSessionSettings(sessionId, { readMethod: "getConversationBackgroundConfig", writeMethod: "setConversationBackgroundConfig",
        signalId: "plugin:dsh-tavern-stage", signalKinds: ["plugin-lifecycle", "stage-settings"], trackRequestTools: true });
    function useSectionWriter(config) {
        const [problem, setProblem] = React.useState("");
        return [problem, async (patch, preview) => { setProblem(""); const failed = await config.save(patch, preview); setProblem(failed); return !failed; }];
    }

    // One model row: name (?) …… model ⌄ · effort ⌄. The provider is the menu's group heading; the effort the menu offers
    // for the chosen model, 推荐 beside High. `scoring` (a probability interface) has no effort.
    function SessionModelRow({ sessionId, label, helpText, controlLabel, effortLabel, selection, catalog, fallback, disabled, scoring, onModel, onEffort, onProblem }) {
        const key = selection ? JSON.stringify({ provider: selection.provider, model: selection.model }) : "";
        const [reasoning, setReasoning] = React.useState({ key: "", efforts: [] });
        React.useEffect(() => {
            let active = true;
            if (key && !scoring) rpc("getBackgroundModelReasoning", JSON.parse(key), sessionId).then(result => {
                if (active) { setReasoning({ key, efforts: result.reasoning?.efforts || [] }); onProblem(""); }
            }, err => { if (active) { setReasoning({ key, efforts: [] }); onProblem((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.e997d76f", { p0: errorText(err) }) : ("读取推理强度失败：" + errorText(err)))); } });
            return () => { active = false; };
        }, [key]);
        const efforts = reasoning.key === key ? reasoning.efforts : [];
        const known = !selection || catalog.some(group => group.provider === selection.provider && group.models.some(model => model.id === selection.model));
        const models = [{ value: "", label: fallback },
            ...(!known ? [{ value: key, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.e5f2bba5", { p0: backgroundModelLabel(selection, catalog) }) : (backgroundModelLabel(selection, catalog) + "（当前不可用）")) }] : []),
            ...catalog.flatMap(group => group.models.map(model => ({ value: JSON.stringify({ provider: group.provider, model: model.id }), label: model.name || model.id, group: group.providerName || group.provider })))];
        const effort = selection?.reasoningEffort || "";
        return h(SessionRow, { label, help: helpText ? help(label, helpText) : null, className: "dsh-session-model" },
            h("span", { className: "dsh-session-model-picks" },
                h(SessionField, { kind: "menu", label: controlLabel, hideLabel: true, value: key, disabled, options: models, onCommit: value => onModel(value ? JSON.parse(value) : null) }),
                scoring ? null : h(SessionField, { kind: "menu", label: effortLabel, hideLabel: true, value: effort, disabled: disabled || !key || !efforts.length,
                    options: [{ value: "", label: key ? (globalThis.__dshTavernT?.("common.1562044f") ?? "模型默认") : fallback },
                        ...(effort && !efforts.some(item => item.id === effort) ? [{ value: effort, label: effort }] : []),
                        ...efforts.map(item => ({ value: item.id, label: item.name || item.id, note: item.id === "high" ? (globalThis.__dshTavernT?.("common.62b46f24") ?? "推荐") : undefined }))],
                    onCommit: onEffort })));
    }
    function SessionModelSection({ sessionId, config }) {
        const [problem, write] = useSectionWriter(config);
        const [reasonProblem, setReasonProblem] = React.useState("");
        const data = config.data, disabled = !data || config.busy, catalog = data?.modelCatalog || [];
        const selection = data?.backgroundModel || null;
        // the core's own slots stay per game here; stage and mod slots live in the 舞台引擎 tab.
        const slots = (data?.modModelSlots || []).filter(slot => slot.owner === "core" && slot.kind !== "decision");
        const slotCatalog = slot => slot.kind === "scoring" ? (data.scoringCatalog || []).map(row => ({ provider: row.provider, models: [{ id: row.model }] })) : catalog;
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), foldKey: FOLD((globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")),
                help: (globalThis.__dshTavernT?.("conversationSettings.5c8d9900") ?? "只影响这一局，下一次后台任务生效；正在运行的任务不变。建议 High 推理强度，Max 容易过度思考、增加等待。切换会让缓存失效，下一次请求更慢、费用更高。") },
            !data && !config.error ? h(SessionLoading, { shape: "fields", count: 1 }) : null,
            data ? rows(
                h(SessionModelRow, { sessionId, label: (globalThis.__dshTavernT?.("common.24c10ad7") ?? "后台模型"), helpText: (globalThis.__dshTavernT?.("conversationSettings.8ca81b51") ?? "结算、候选、精修、导演等幕后任务用的模型。"),
                    controlLabel: (globalThis.__dshTavernT?.("common.ff2bd5c2") ?? "本局后台模型"), effortLabel: (globalThis.__dshTavernT?.("conversationSettings.f49aa795") ?? "本局后台推理强度"), selection, catalog, fallback: (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"), disabled, onProblem: setReasonProblem,
                    onModel: value => write({ backgroundModel: value }),
                    onEffort: value => { const next = { ...selection }; if (value) next.reasoningEffort = value; else delete next.reasoningEffort; return write({ backgroundModel: next }); } }),
                ...slots.map(slot => {
                    const current = data.modModels?.[slot.modId]?.[slot.id] || null;
                    const put = value => write({ modModelSelection: { modId: slot.modId, slotId: slot.id, selection: value } });
                    return h(SessionModelRow, { key: slot.modId + "/" + slot.id, sessionId, label: slot.label, helpText: slot.purpose, controlLabel: slot.label, effortLabel: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f357bfa7", { p0: slot.label }) : (slot.label + "推理强度")),
                        selection: current, catalog: slotCatalog(slot), fallback: slotFallback(slot), scoring: slot.kind === "scoring" || slot.kind === "decision", disabled, onProblem: setReasonProblem,
                        onModel: put, onEffort: value => put({ ...current, reasoningEffort: value || null }) });
                })) : null,
            problemLine(config.error ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: config.error }) : ("读取失败：" + config.error)) : "", config.error ? config.load : null),
            problemLine(problem || reasonProblem));
    }

    // ---------- 舞台: one row into 舞台设置 ----------
    // The 舞台设置 tab is always registered and loads the stage client itself (or says why it cannot), so the row only opens it.
    function SessionStageSection({ sessionId, config, stage }) {
        const ui = React.useContext(SettingsUiContext);
        const [opening, setOpening] = React.useState(false), [problem, setProblem] = React.useState("");
        const [writeProblem] = useSectionWriter(config);
        async function open() {
            if (opening) return;
            setOpening(true); setProblem("");
            try { await openTab("dsh-tavern:bubbles", sessionId); }
            catch (err) { setProblem(errorText(err)); }
            finally { setOpening(false); }
        }
        const word = stage?.stage ? (globalThis.__dshTavernT?.("conversationSettings.9c337ca4") ?? "舞台模式已开启") : stage?.dialogue ? (globalThis.__dshTavernT?.("conversationSettings.72fc89b9") ?? "仅对话气泡") : (globalThis.__dshTavernT?.("conversationSettings.b9004e6f") ?? "未开启");
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), foldKey: FOLD((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台")),
                help: (globalThis.__dshTavernT?.("conversationSettings.4057ef79") ?? "可在「舞台设置」为这张卡启用舞台，或调整对话气泡、配音等功能。舞台引擎在侧栏首页的「舞台装置 → 舞台引擎」里（全局引擎设置）；舞台设置管这张卡怎么用舞台。") },
            rows(ui ? h(ui.StageRow, { label: (globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"), status: word, opening,
                openingLabel: (globalThis.__dshTavernT?.("conversationSettings.e2b83b3b") ?? "正在打开舞台设置"),
                openLabel: (globalThis.__dshTavernT?.("conversationSettings.1239af8e") ?? "打开舞台设置"), onOpen: () => void open() }) : h(SessionSwitchRow, { label: (globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"), icon: "stage", onOpen: () => void open(),
                tag: h("span", { className: "dsh-session-stage-state" }, opening ? h(Spinner, { label: (globalThis.__dshTavernT?.("conversationSettings.e2b83b3b") ?? "正在打开舞台设置") }) : word),
                status: h("button", { type: "button", className: "ap-kind-jump", "aria-label": (globalThis.__dshTavernT?.("conversationSettings.1239af8e") ?? "打开舞台设置"), title: (globalThis.__dshTavernT?.("conversationSettings.1239af8e") ?? "打开舞台设置"), onClick: () => void open() }, h(packUi.Glyph, { name: "chevRight" })) })),
            problemLine(problem || writeProblem));
    }

    // How many choices a round offers (a script card brings its own).
    function SessionCandidateCount({ sessionId, config }) {
        const mode = useTavernSessionMode(sessionId);
        const [problem, write] = useSectionWriter(config);
        if (mode === "script") return null;
        const data = config.data;
        return h(SessionField, { kind: "menu", label: (globalThis.__dshTavernT?.("common.f7e97e5a") ?? "候选项数量"), value: data?.candidateTabs === true ? "expanded" : "compact", disabled: !data || config.busy, error: problem,
            help: help((globalThis.__dshTavernT?.("common.f7e97e5a") ?? "候选项数量"), (globalThis.__dshTavernT?.("conversationSettings.413aa203") ?? "少量候选提供 4 条行动和 1 条场景切换。大量候选按角色和全局事件分组，并提供精选。")),
            placeholder: data ? undefined : (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…"),
            options: [{ value: "compact", label: (globalThis.__dshTavernT?.("common.3c3c1890") ?? "少量候选") }, { value: "expanded", label: (globalThis.__dshTavernT?.("common.4ff8741c") ?? "大量候选") }],
            onCommit: value => write({ candidateTabs: value === "expanded" }, { candidateTabs: value === "expanded" }) });
    }

    // ---------- 功能 ----------
    function featureDefinitions() {
        return [
            ["foregroundCandidates", (globalThis.__dshTavernT?.("common.85cdaa24") ?? "前台生成候选项"), (globalThis.__dshTavernT?.("conversationSettings.1af5aa76") ?? "仅自由模式。让主模型在正文结尾后直接生成本轮候选项，写完即显示，不等待后台任务。")],
            ["preset", (globalThis.__dshTavernT?.("common.6f5ac753") ?? "后台任务附加预设"), (globalThis.__dshTavernT?.("conversationSettings.1c8dbc67") ?? "开启后，全部后台 Agent 任务（结算、候选、精修、导演等）生成时也附加本局的三段预设提示词，不执行预设正则。")]
        ];
    }
    function SessionFeatureSection({ config }) {
        const [problem, write] = useSectionWriter(config);
        const data = config.data, tasks = data?.backgroundTasks || {}, disabled = !data || config.busy;
        const task = (key, checked) => write({ backgroundTasks: { [key]: checked } }, { backgroundTasks: { ...tasks, [key]: checked } });
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("common.4e1ff3eb") ?? "功能"), foldKey: FOLD((globalThis.__dshTavernT?.("common.4e1ff3eb") ?? "功能")) },
            !data && !config.error ? h(SessionLoading, { shape: "fields", count: 5 }) : null,
            data ? rows(
                ...featureDefinitions().map(([key, label, text]) => h(SessionSwitchRow, { key, label, help: text, disabled,
                    checked: tasks[key] === true, onChange: checked => void task(key, checked) })),
                h(SessionSwitchRow, { key: "webSearch", label: (globalThis.__dshTavernT?.("common.45e62e47") ?? "联网搜索"), help: (globalThis.__dshTavernT?.("conversationSettings.c42f96be") ?? "前台和后台可按需搜索。"), disabled, checked: data.webSearchEnabled === true,
                    onChange: checked => void write({ webSearchEnabled: checked }) })) : null,
            problemLine(problem));
    }

    // ---------- the options plugins add to this game (tavern.gameSettings), one section per plugin ----------
    // Plugins themselves are switched on and off globally, on the 酒馆插件 page.
    function SessionPluginSettings({ sessionId }) {
        const settings = useSessionSettings(sessionId, { readMethod: "listGamePlugins", writeMethod: "setGamePlugin", signalId: sessionId, signalKinds: ["plugin-settings"] });
        const [problem, write] = useSectionWriter(settings);
        const entries = settings.data?.plugins?.settings || [];
        return h(React.Fragment, null,
            entries.map(entry => h(SessionSection, { key: entry.plugin, title: entry.title, foldKey: FOLD((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: entry.plugin }) : ("插件 " + entry.plugin))), className: "dsh-tavern-plugin-settings" },
                rows(...entry.fields.map(field => h(SessionPluginField, { key: field.key, field, value: entry.values[field.key], busy: settings.busy,
                    onChange: value => void write({ setting: { plugin: entry.plugin, key: field.key, value } }) }))))),
            problemLine(problem || (settings.error ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.43df4010", { p0: settings.error }) : ("读取插件配置失败：" + settings.error)) : ""), settings.error ? settings.load : null));
    }
    // One option a plugin added, drawn like Tavern's own; a plugin's description is the 「?」.
    function SessionPluginField({ field, value, busy, onChange }) {
        if (field.type === "boolean") return h(SessionSwitchRow, { label: field.label, help: field.description || undefined, checked: value === true, disabled: busy, onChange });
        const tip = field.description ? help(field.label, field.description) : null;
        if (field.type === "select") return h(SessionField, { kind: "menu", label: field.label, help: tip, value, disabled: busy,
            options: field.options.map(option => ({ value: option.value, label: option.label })), onCommit: onChange });
        // Numbers and text are saved when the field loses focus or on Enter; an empty number keeps the saved value.
        const number = field.type === "number";
        return h(SessionField, { kind: number ? "number" : "text", label: field.label, help: tip, value: value ?? "", disabled: busy,
            min: field.min, max: field.max, step: field.step, maxLength: field.maxLength, validate: number ? next => next === null ? (globalThis.__dshTavernT?.("common.5956fe52") ?? "请输入数字") : "" : undefined,
            onCommit: next => { if (next !== value) onChange(next); } });
    }

    const REQUEST_TOOL_TASKS = { reply: (globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文"), settlement: (globalThis.__dshTavernT?.("conversationSettings.4c506e4e") ?? "结算"), candidate: (globalThis.__dshTavernT?.("conversationSettings.078db4f8") ?? "候选生成"), "character-design": (globalThis.__dshTavernT?.("conversationSettings.e751bfb4") ?? "人物设计"),
        "stage-director": (globalThis.__dshTavernT?.("conversationSettings.b9e80d94") ?? "舞台导演"), polish: (globalThis.__dshTavernT?.("common.9b35f7e7") ?? "精修"), plugin: (globalThis.__dshTavernT?.("common.7ed4de49") ?? "插件任务"), subagent: (globalThis.__dshTavernT?.("conversationSettings.33f3ef16") ?? "插件子 Agent"), compaction: (globalThis.__dshTavernT?.("common.c8798fb1") ?? "上下文压缩") };
    function LatestRequestTools({ entries, scope }) {
        const ui = React.useContext(SettingsUiContext);
        if (ui) return h(ui.RequestTools, { entries, scope, labels: REQUEST_TOOL_TASKS,
            empty: (globalThis.__dshTavernT?.("conversationSettings.99a831be") ?? "暂无模型请求记录。"),
            noTools: (globalThis.__dshTavernT?.("conversationSettings.77a29993") ?? "这次请求没有工具。"),
            turnLabel: turn => (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.1fe6841b", { p0: turn }) : (" · 第 " + turn + " 轮")) });
        const requests = (entries || []).filter(entry => entry.scope === scope);
        if (!requests.length) return h(SessionEmpty, { compact: true, text: (globalThis.__dshTavernT?.("conversationSettings.99a831be") ?? "暂无模型请求记录。") });
        return requests.map(entry => h("div", { key: entry.task, className: "dsh-session-request-tools" },
            h("div", { className: "dsh-session-request-tools-head" },
                h("strong", null, Object.hasOwn(REQUEST_TOOL_TASKS, entry.task) ? REQUEST_TOOL_TASKS[entry.task] : entry.task),
                entry.createdAt ? h("time", { dateTime: new Date(entry.createdAt).toISOString() },
                    new Date(entry.createdAt).toLocaleString(), entry.turn > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.1fe6841b", { p0: entry.turn }) : (" · 第 " + entry.turn + " 轮")) : "") : null),
            entry.names.length ? h("ul", null, ...entry.names.map(name => h("li", { key: name }, h("code", null, name))))
                : h("p", { className: "dsh-session-request-tools-empty" }, (globalThis.__dshTavernT?.("conversationSettings.77a29993") ?? "这次请求没有工具。"))));
    }

    // ---------- 前台工具 ----------
    function SessionToolsSection({ config }) {
        const ui = React.useContext(SettingsUiContext);
        const [problem, write] = useSectionWriter(config);
        const data = config.data, catalog = data?.foregroundTools || [], disabled = data?.disabledForegroundTools || [];
        const storyOutputToolCall = data?.storyOutputToolCall === true;
        const off = !data || config.busy, names = catalog.map(tool => tool.name);
        async function save(next) {
            if (await write({ disabledForegroundTools: next }, { disabledForegroundTools: next })) notifyTavernDataChanged(["sessions"], "play-controls");
        }
        async function toggleStoryOutputToolCall(enabled) {
            if (await write({ storyOutputToolCall: enabled }, { storyOutputToolCall: enabled })) notifyTavernDataChanged(["sessions"], "play-controls");
        }
        const toggle = (name, enabled) => void save(enabled ? disabled.filter(value => value !== name) : [...new Set([...disabled, name])]);
        const on = names.filter(name => !disabled.includes(name)).length;
        const hiddenDisabled = disabled.filter(name => !names.includes(name));
        const menu = ui ? h(ui.ToolsMenu, {
            label: (globalThis.__dshTavernT?.("conversationSettings.c64e57cf") ?? "前台工具"),
            actionLabel: (globalThis.__dshTavernT?.("conversationSettings.dd2bcba2") ?? "前台工具操作"),
            enableLabel: (globalThis.__dshTavernT?.("conversationSettings.3f0acb4b") ?? "全部开启"),
            disableLabel: (globalThis.__dshTavernT?.("conversationSettings.6fe9dcf2") ?? "全部关闭"),
            refreshLabel: (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"),
            disableEnable: off || on === names.length, disableDisable: off || on === 0, disableRefresh: config.busy,
            onEnable: () => void save(hiddenDisabled), onDisable: () => void save([...hiddenDisabled, ...names]), onRefresh: config.load
        }) : h(packUi.Popover, { label: (globalThis.__dshTavernT?.("conversationSettings.c64e57cf") ?? "前台工具"), trigger: ({ open, toggle: flip }) => h(packUi.IconButton, { icon: "more", label: (globalThis.__dshTavernT?.("conversationSettings.dd2bcba2") ?? "前台工具操作"), "aria-haspopup": "menu", "aria-expanded": open, onClick: flip }),
            content: close => [
                h(packUi.MenuItem, { key: "on", disabled: off || on === names.length, onClick: () => { close(); void save(hiddenDisabled); } }, (globalThis.__dshTavernT?.("conversationSettings.3f0acb4b") ?? "全部开启")),
                h(packUi.MenuItem, { key: "off", disabled: off || on === 0, onClick: () => { close(); void save([...hiddenDisabled, ...names]); } }, (globalThis.__dshTavernT?.("conversationSettings.6fe9dcf2") ?? "全部关闭")),
                h(packUi.MenuItem, { key: "reload", disabled: config.busy, onClick: () => { close(); void config.load(); } }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))] });
        const toolRows = [
            ...catalog.map(tool => h(SessionSwitchRow, { key: tool.name, label: globalThis.__dshTavernI18n?.translateText?.(tool.label) ?? tool.label,
                help: [tool.name, globalThis.__dshTavernI18n?.translateText?.(tool.description) ?? tool.description].filter(Boolean).join("\n"), disabled: off,
                status: tool.source === "plugin" ? h(ui ? ui.Badge : "span", { className: "ap-section-meta dsh-session-tool-source" }, (globalThis.__dshTavernT?.("common.76fcd732") ?? "插件")) : null,
                checked: !disabled.includes(tool.name), onChange: checked => toggle(tool.name, checked) })),
            data ? h(SessionSwitchRow, {
                key: "submit_story",
                label: (globalThis.__dshTavernT?.("globalSettings.49cdf972") ?? "输出走工具调用"),
                help: "submit_story\n默认关闭（跟随全局设置）。开启后，本局前台正文请求携带 submit_story 并通过该工具提交正文；也可在全局设置的「防截断」中统一开关。",
                disabled: off,
                checked: storyOutputToolCall,
                onChange: checked => void toggleStoryOutputToolCall(checked)
            }) : null
        ].filter(Boolean);
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("conversationSettings.c64e57cf") ?? "前台工具"), meta: data ? on + " / " + names.length : undefined, foldKey: FOLD((globalThis.__dshTavernT?.("conversationSettings.c64e57cf") ?? "前台工具")), defaultFolded: true, action: menu,
                help: (globalThis.__dshTavernT?.("conversationSettings.8d2248a9") ?? "逐项决定正文能用哪些工具，关闭后下一轮生效。插件工具须声明可用于游玩，本局生成后按实际可用范围更新。") },
            !data && !config.error ? h(SessionLoading, { shape: "fields", count: 4 }) : null,
            data && !toolRows.length ? h(SessionEmpty, { compact: true, noun: (globalThis.__dshTavernT?.("conversationSettings.c64e57cf") ?? "前台工具") }) : null,
            toolRows.length ? rows(...toolRows) : null,
            data ? h("div", { className: "dsh-session-request-tools-group" },
                h(ui ? ui.Text : "h4", ui ? { as: "h4" } : null, (globalThis.__dshTavernT?.("conversationSettings.702e8cfd") ?? "最近请求实际携带的工具")), h(LatestRequestTools, { entries: data.requestTools, scope: "foreground" })) : null,
            problemLine(problem));
    }

    function SessionBackgroundToolsSection({ config }) {
        const ui = React.useContext(SettingsUiContext);
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("conversationSettings.8c9fc76f") ?? "后台工具"), foldKey: FOLD((globalThis.__dshTavernT?.("conversationSettings.8c9fc76f") ?? "后台工具")), defaultFolded: true,
                help: (globalThis.__dshTavernT?.("conversationSettings.42c74570") ?? "按任务显示本局最近一次模型请求携带的工具。时间对应请求发送时的配置。"),
                action: h(ui ? ui.Button : "button", { type: "button", className: "ap-inline-link", onClick: config.load }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")) },
            config.data ? h(LatestRequestTools, { entries: config.data.requestTools, scope: "background" }) : null,
            !config.data && !config.error ? h(SessionLoading, { shape: "fields", count: 3 }) : null);
    }

    // ---------- 写作 Skill ----------
    function SessionWritingSkills({ sessionId }) {
        const [skills, setSkills] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState("");
        const load = React.useCallback(async () => {
            try { setSkills((await rpc("getConversationWritingSkills", { sessionId }, sessionId)).skills); setError(""); }
            catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: errorText(err) }) : ("读取失败：" + errorText(err)))); }
        }, [sessionId]);
        React.useEffect(() => { void load(); }, [load]);
        async function change(name, enabled) {
            if (busy) return;
            setBusy(true); setError("");
            try {
                await trackTavernSettingsWrite(sessionId, "skill:" + name, rpc("setConversationWritingSkill", { sessionId, name, enabled }, sessionId));
                setSkills(current => current.map(skill => skill.name === name ? { ...skill, enabled } : skill));
            } catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: errorText(err) }) : ("保存失败：" + errorText(err)))); }
            finally { setBusy(false); }
        }
        const meta = skills && skills.length ? skills.filter(skill => skill.enabled).length + " / " + skills.length : undefined;
        return h(SessionSection, { title: (globalThis.__dshTavernT?.("common.a17f30ee") ?? "写作 Skill"), meta, foldKey: FOLD((globalThis.__dshTavernT?.("common.a17f30ee") ?? "写作 Skill")), defaultFolded: true,
                help: (globalThis.__dshTavernT?.("conversationSettings.46b36fa3") ?? "开局沿用 Skill 库里的默认开关，可以逐项调整这一局，前台按场景选用。开关从后续请求生效，历史内容保留。") },
            !skills && !error ? h(SessionLoading, { shape: "fields", count: 3 }) : null,
            skills && !skills.length ? h(SessionEmpty, { compact: true, noun: (globalThis.__dshTavernT?.("common.a17f30ee") ?? "写作 Skill") }) : null,
            skills && skills.length ? rows(...skills.map(skill => h(SessionSwitchRow, { key: skill.name, label: skill.name, help: skill.description || undefined,
                checked: skill.enabled, disabled: busy, onChange: enabled => void change(skill.name, enabled) }))) : null,
            problemLine(error, error.startsWith("读取") ? load : null));
    }

    // The sections that share the background config: keyed by the page so 恢复默认模板 reads them again.
    function SessionConfigSections({ sessionId }) {
        const config = useSessionConfig(sessionId);
        const stage = useLiveTavernView(sessionId, undefined, [["stage"]])?.view?.stage;
        return h(React.Fragment, null,
            h(SessionSection, { title: (globalThis.__dshTavernT?.("conversationSettings.801dac8d") ?? "玩法"), foldKey: FOLD((globalThis.__dshTavernT?.("conversationSettings.801dac8d") ?? "玩法")) },
                rows(
                    h(SessionPlayerSettings, { sessionId }),
                    h(SessionPreset, { sessionId }),
                    h(SessionCandidateCount, { sessionId, config }))),
            h(SessionStageSection, { sessionId, config, stage }),
            h(SessionModelSection, { sessionId, config }),
            h(SessionFeatureSection, { config }),
            h(SessionPluginSettings, { sessionId }),
            h(SessionToolsSection, { config }),
            h(SessionBackgroundToolsSection, { config }),
            h(SessionWritingSkills, { sessionId }));
    }

    function ConversationSettingsController(props) {
        const owner = props.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
        const mode = useTavernSessionMode(owner);
        const playable = isPlayMode(mode);
        const saveState = useSaveState(owner);
        const [templateAction, setTemplateAction] = React.useState("");
        const [templateNotice, setTemplateNotice] = React.useState("");
        const [templateError, setTemplateError] = React.useState("");
        const [reloadKey, setReloadKey] = React.useState(0);
        React.useEffect(() => {
            setTemplateAction("");
            setTemplateNotice("");
            setTemplateError("");
        }, [owner]);
        const warningsOf = result => Array.isArray(result?.warnings) && result.warnings.length ? "（" + result.warnings.join("；") + "）" : "";
        async function saveAsDefaultTemplate() {
            if (templateAction || !playable) return;
            setTemplateAction("save"); setTemplateNotice(""); setTemplateError("");
            try {
                await flushTavernSettingsWrites(owner, { requireSuccess: true });
                const result = await rpc("saveConversationSettingsAsDefaultTemplate", { sessionId: owner }, owner);
                setTemplateNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.e3886fa0", { p0: warningsOf(result) }) : ("已保存目前设置为默认模板" + warningsOf(result))));
                if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("dsh-tavern-settings-changed"));
                notifyTavernDataChanged(["presets", "sessions"], "conversation-settings");
            } catch (err) { setTemplateError(errorText(err)); }
            finally { setTemplateAction(""); }
        }
        async function restoreDefaultTemplate() {
            if (templateAction || !playable) return;
            setTemplateAction("restore"); setTemplateNotice(""); setTemplateError("");
            try {
                await flushTavernSettingsWrites(owner);
                const result = await rpc("restoreConversationSettingsFromDefaultTemplate", { sessionId: owner }, owner);
                tavernSettingsPendingWrites.get(owner)?.failures.clear();
                tavernSettingsSessionReads.delete(owner);
                setReloadKey(value => value + 1);
                invalidateView(owner);
                notifyTavernDataChanged(["presets", "sessions"], "conversation-settings");
                setTemplateNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.c7e25a40", { p0: warningsOf(result) }) : ("已恢复默认模板" + warningsOf(result))));
            } catch (err) { setTemplateError(errorText(err)); }
            finally { setTemplateAction(""); }
        }
        const Modern = props.modern;
        if (Modern?.primitives) {
            const scopeKey = owner + (reloadKey ? ":r" + reloadKey : "");
            const regionLabel = (globalThis.__dshTavernT?.("common.4b2eeef3") ?? "本局设置");
            return h(Modern, {
                playable, regionLabel, emptyLabel: (globalThis.__dshTavernT?.("conversationSettings.32432bb0") ?? "请选择一个游玩对话"),
                scope: (globalThis.__dshTavernT?.("conversationSettings.4a69040e") ?? "只影响这一局，改动自动保存"),
                scopeHelp: (globalThis.__dshTavernT?.("conversationSettings.2897704a") ?? "已有对话和变量都会保留。切换预设、模型、结算或联网搜索后，下一次请求要重建缓存，耗时和费用会增加。"),
                saveState, saveText: saveState === "saving" ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : saveState === "saved" ? (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存") : "",
                templateLabel: (globalThis.__dshTavernT?.("conversationSettings.06d0f38d") ?? "模板"), templateAction,
                templateActionLabel: templateAction === "save" ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : templateAction === "restore" ? (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…") : "",
                saveLabel: (globalThis.__dshTavernT?.("conversationSettings.95389733") ?? "保存目前设置为默认模板"),
                restoreLabel: (globalThis.__dshTavernT?.("conversationSettings.ffc741d2") ?? "恢复默认模板"),
                onSave: () => void saveAsDefaultTemplate(), onRestore: () => void restoreDefaultTemplate(),
                error: templateError ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.adf41aa3", { p0: templateError }) : ("操作失败：" + templateError)) : "", notice: templateNotice
            }, playable ? h(SettingsUiContext.Provider, { value: Modern.primitives }, h(SessionConfigSections, { key: scopeKey, sessionId: owner })) : null);
        }
        const page = children => h("div", { className: "fork-tab-scroll" }, h("div", { className: "ap-ui ap-stage dsh-session-settings", role: "region", "aria-label": (globalThis.__dshTavernT?.("common.4b2eeef3") ?? "本局设置") }, children));
        if (!playable) return page(h(SessionEmpty, { text: (globalThis.__dshTavernT?.("conversationSettings.32432bb0") ?? "请选择一个游玩对话") }));
        const scopeKey = owner + (reloadKey ? ":r" + reloadKey : "");
        const template = h(packUi.Popover, { label: (globalThis.__dshTavernT?.("conversationSettings.06d0f38d") ?? "模板"), className: "dsh-session-template",
            trigger: ({ open, toggle }) => h(packUi.Button, { className: "dsh-session-template-trigger", "aria-haspopup": "menu", "aria-expanded": open, disabled: Boolean(templateAction), onClick: toggle },
                templateAction === "save" ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : templateAction === "restore" ? (globalThis.__dshTavernT?.("common.17623805") ?? "恢复中…") : (globalThis.__dshTavernT?.("conversationSettings.06d0f38d") ?? "模板"), h(packUi.Glyph, { name: "chevDown" })),
            content: close => [
                h(packUi.MenuItem, { key: "save", onClick: () => { close(); void saveAsDefaultTemplate(); } }, (globalThis.__dshTavernT?.("conversationSettings.95389733") ?? "保存目前设置为默认模板")),
                h(packUi.MenuItem, { key: "restore", onClick: () => { close(); void restoreDefaultTemplate(); } }, (globalThis.__dshTavernT?.("conversationSettings.ffc741d2") ?? "恢复默认模板"))] });
        return page(h(React.Fragment, null,
            h("div", { className: "dsh-session-bar" },
                h("span", { className: "dsh-session-scope" }, (globalThis.__dshTavernT?.("conversationSettings.4a69040e") ?? "只影响这一局，改动自动保存"),
                    help((globalThis.__dshTavernT?.("common.4b2eeef3") ?? "本局设置"), (globalThis.__dshTavernT?.("conversationSettings.2897704a") ?? "已有对话和变量都会保留。切换预设、模型、结算或联网搜索后，下一次请求要重建缓存，耗时和费用会增加。"))),
                h("span", { className: "ap-save-state", role: "status", "data-state": saveState }, saveState === "saving" ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : saveState === "saved" ? (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存") : ""),
                template),
            templateError ? problemLine((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationSettings.adf41aa3", { p0: templateError }) : ("操作失败：" + templateError)))
                : templateNotice ? h("p", { role: "status", className: "ap-notice dsh-session-notice" }, templateNotice) : null,
            h(SessionConfigSections, { key: scopeKey, sessionId: owner })));
    }

    function TavernConversationSettingsTab(props) {
        const Modern = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.ConversationSettings;
        return h(ConversationSettingsController, { ...props, modern: Modern });
    }

    function TavernConversationSettingsAction(props) {
        const owner = props.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
        const mode = useTavernSessionMode(owner);
        if (!isPlayMode(mode)) return null;
        const ModernAction = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.ConversationSettingsAction;
        if (ModernAction) return h(ModernAction, {
            onOpen: () => props.open(owner),
            label: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"),
            title: (globalThis.__dshTavernT?.("conversationSettings.aa4c74b9") ?? "查看本局酒馆状态")
        });
        return h("button", { type: "button", className: "dsh-tavern-btn dsh-tavern-header-settings", "aria-label": (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态"), title: (globalThis.__dshTavernT?.("conversationSettings.aa4c74b9") ?? "查看本局酒馆状态"), onClick: () => props.open(owner) },
            h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", "aria-hidden": "true" },
                h("path", { d: "M4 7h3m4 0h9M4 17h9m4 0h3" }),
                h("circle", { cx: 9, cy: 7, r: 2 }), h("circle", { cx: 15, cy: 17, r: 2 })),
            h("span", { className: "dsh-tavern-header-action-label" }, (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态")));
    }

    return { TavernConversationSettingsTab, TavernConversationSettingsAction };
}
