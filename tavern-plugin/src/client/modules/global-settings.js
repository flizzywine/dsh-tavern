// Settings owns its initial snapshot; each editor saves only its own resource.
function createGlobalSettingsModule({ React, rpc, notifySettingsChanged, TavernDefaultModelSetting, TavernModelSlotGroups, PromptTemplateSettingsEntry, ContextCompactionSettings, HeaderItemsSettings, TavernUserPluginsSettings, DebugSetting, SpineRuntimeEntry, ForkModManagerEntry, TavernSettingRow, InlineField, Switch, HelpTip }) {
    // explanations live in a 「?」 beside the name (ui-design R3), never as grey lines.
    const help = (label, text) => HelpTip && text ? React.createElement(HelpTip, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: label }) : (label + "说明")) }, text) : null;
    // 每个存档逐字节核对后才切换格式。
    function ConversationStorageConversion() {
        const h = React.createElement;
        const askConfirm = useTavernConfirm();
        const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
        async function run(format) {
            const toSqlite = format === 3;
            const ok = await askConfirm(toSqlite
                ? (globalThis.__dshTavernT?.("globalSettings.cb2272f3") ?? "逐个升级现有存档，校验通过后切换，失败的存档保持原样。存档多时可能需要几分钟，请等升级完成后再游玩。旧版本 DSH Tavern 打不开升级后的存档，可用「全部转回」恢复。")
                : (globalThis.__dshTavernT?.("globalSettings.d8bcb885") ?? "把单文件格式的存档逐个转回原格式，同样逐字节核对后才切换。期间不要游玩。要让之后的新存档也用原格式，请同时关掉上面的开关。"),
                { title: toSqlite ? (globalThis.__dshTavernT?.("globalSettings.af792956") ?? "升级所有现有存档的格式？") : (globalThis.__dshTavernT?.("globalSettings.fba2b06e") ?? "把存档全部转回原格式？"), confirmText: toSqlite ? (globalThis.__dshTavernT?.("common.d1d33317") ?? "开始升级") : (globalThis.__dshTavernT?.("globalSettings.78450cd2") ?? "全部转回") });
            if (!ok) return;
            setBusy(true); setNotice(toSqlite ? (globalThis.__dshTavernT?.("common.312f3934") ?? "升级中…") : (globalThis.__dshTavernT?.("globalSettings.43fefaf6") ?? "正在转回…"));
            try {
                const result = await rpc("convertConversationStorage", { format });
                setNotice((toSqlite ? (globalThis.__dshTavernT?.("globalSettings.7436fe29") ?? "已升级 ") : (globalThis.__dshTavernT?.("globalSettings.ca7204f9") ?? "已转回 ")) + result.converted + (globalThis.__dshTavernT?.("common.6ee50f2d") ?? " 个") + (result.failed.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("globalSettings.cb892f70", { p0: result.failed.length }) : ("，" + result.failed.length + " 个失败已保持原样")) : ""));
                if (result.converted) notifySettingsChanged();
            } catch (err) { setNotice((toSqlite ? (globalThis.__dshTavernT?.("globalSettings.c70c9110") ?? "升级失败：") : (globalThis.__dshTavernT?.("globalSettings.d85e9482") ?? "转回失败：")) + err.message); }
            finally { setBusy(false); }
        }
        return h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("common.59b679bf") ?? "升级存档格式（更快更省空间）"), help: (globalThis.__dshTavernT?.("globalSettings.47ef7c1f") ?? "在这里批量升级，或从「酒馆状态」只升级当前一局。更早的存档须先完成存档迁移。"), note: notice },
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => run(3) }, (globalThis.__dshTavernT?.("globalSettings.65e01f0c") ?? "升级所有存档")),
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => run(2) }, (globalThis.__dshTavernT?.("globalSettings.78450cd2") ?? "全部转回")));
    }
    function GlobalPlayDefaults({ settings, children }) {
        const h = React.createElement;
        const [data, setData] = React.useState(null), [busy, setBusy] = React.useState(false), [message, setMessage] = React.useState("");
        React.useEffect(() => {
            let active = true;
            rpc("listPresets").then(presets => {
                if (active) setData({ ...settings.defaultPlaySettings, presets: presets.presets || [], preset: presets.activePresetPath || "" });
            }, err => { if (active) setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.26edb8a5", { p0: err.message }) : ("读取失败：" + err.message))); });
            return () => { active = false; };
        }, []);
        async function save(patch, method, args) {
            setBusy(true); setMessage("");
            try {
                const result = await rpc(method || "updateTavernSettings", args || { patch: { defaultPlaySettings: patch } });
                if (method === "selectPreset") setData(current => ({ ...current, preset: args.path }));
                else setData(current => ({ ...current, ...result.settings.defaultPlaySettings }));
                if (patch && Object.hasOwn(patch, "statusBarPlacement")) notifySettingsChanged();
                setMessage((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"));
            } catch (err) { setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: err.message }) : ("保存失败：" + err.message))); }
            finally { setBusy(false); }
        }
        const disabled = !data || busy;
        // the shared rows — name + 「?」 left, the inline control right; switches
        // and menus are the fork's one implementations (Switch / InlineField), no native select or checkbox.
        function toggle(key, title, text, task) {
            return h(TavernSettingRow, { key, title, help: text, className: "dsh-tavern-background-task" },
                h(Switch, { label: title, disabled, checked: task ? data?.backgroundTasks[key] === true : data?.[key] === true, onChange: checked => save(task ? { backgroundTasks: { [key]: checked } } : { [key]: checked }) }));
        }
        function menu(title, value, options, commit, help) {
            return h(TavernSettingRow, { title, help },
                h(InlineField, { kind: "menu", label: title, hideLabel: true, disabled, value, options, onCommit: commit }));
        }
        const loading = !data && !message;
        return h("div", { className: "dsh-tavern-settings-section dsh-tavern-global-defaults", "aria-busy": loading || undefined },
            h("section", { className: "dsh-local-section" }, h("h3", null, (globalThis.__dshTavernT?.("common.b122f813") ?? "基本信息")),
                h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("globalSettings.4821ce04") ?? "默认玩家称呼"), help: (globalThis.__dshTavernT?.("globalSettings.feb09298") ?? "用于没有应用人设的新游戏。") },
                    h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("globalSettings.4821ce04") ?? "默认玩家称呼"), hideLabel: true, disabled, maxLength: 80,
                        value: data?.playerName || "", placeholder: (globalThis.__dshTavernT?.("common.5630b886") ?? "你"), onCommit: value => save({ playerName: value }) })),
                menu((globalThis.__dshTavernT?.("globalSettings.4e6090e0") ?? "状态栏位置（所有对局）"), data?.statusBarPlacement || "sidebar", [{ value: "sidebar", label: (globalThis.__dshTavernT?.("globalSettings.08c93d01") ?? "侧边栏") }, { value: "body", label: (globalThis.__dshTavernT?.("globalSettings.2e15ab27") ?? "正文下方") }], value => save({ statusBarPlacement: value })),
                menu((globalThis.__dshTavernT?.("globalSettings.0c9c11d5") ?? "默认预设"), data?.preset || "", [{ value: "", label: (globalThis.__dshTavernT?.("common.12c90f4d") ?? "不使用酒馆预设") }].concat((data?.presets || []).filter(item => item.valid && item.recognized).map(item => ({ value: item.path, label: item.title }))),
                    value => save(null, "selectPreset", { path: value }))),
            h("section", { className: "dsh-local-section", "aria-label": (globalThis.__dshTavernT?.("common.4e1ff3eb") ?? "功能") }, h("h3", null, (globalThis.__dshTavernT?.("common.4e1ff3eb") ?? "功能")),
                children,
                toggle("preset", (globalThis.__dshTavernT?.("common.6f5ac753") ?? "后台任务附加预设"), (globalThis.__dshTavernT?.("globalSettings.114d5188") ?? "默认关闭。开启后，新游戏的全部后台 Agent 任务在生成时也会附加当前对局的三段预设提示词，不执行预设正则。"), true),
                toggle("webSearchEnabled", (globalThis.__dshTavernT?.("common.45e62e47") ?? "联网搜索"), (globalThis.__dshTavernT?.("globalSettings.13a6671b") ?? "允许新游戏的前台和后台按需搜索。"))),
            message ? h("p", { role: "status", className: "dsh-tavern-gs-notice" }, message) : null);
    }

    // 模型方案 (owner 12-16): a saved set of some uses' models. Nothing reads one until 「应用」, which writes those uses
    // into the game open behind 设置 and into the defaults new games copy (rpc applyModelPreset); none is "current".
    // A use the profile does not name is left as it is; it is not a row but a 「＋ 名称」 chip (ui-design R4).
    const PROFILE_NOUN = "模型方案";
    const PROFILE_CORE_USES = [
        { key: "core/foreground", field: "defaultForegroundModel", label: "前台模型" },
        { key: "core/background", field: "defaultBackgroundModel", label: "后台模型", follow: "跟随前台" },
        { key: "core/workbench", field: "defaultWorkbenchModel", label: "工作台模型", follow: "跟随前台" },
        { key: "core/compaction", field: "defaultCompactionModel", label: "压缩模型", follow: "跟随前台" },
        { key: "core/polish", field: "polishModel", label: "精修模型", follow: "跟随前台" }
    ];
    function profileUses(slots) {
        return PROFILE_CORE_USES.concat(slots.map(slot => ({ key: slot.modId + "/" + slot.id, modId: slot.modId, slotId: slot.id, label: slot.label, kind: slot.kind, initialEffort: slot.reasoning,
            follow: slot.kind === "decision" ? (slot.id === "decision" ? "第一个决策连接" : "跟随决策模型") : slot.kind === "scoring" ? "使用判断接口默认模型" : slot.fallback === "background" ? "跟随后台" : "跟随前台" })));
    }
    // A new profile starts as the new-game defaults: every use that names a model now.
    function profileFromDefaults(settings, uses) {
        const models = {};
        for (const use of uses) {
            const value = use.field ? settings[use.field] : settings.modModels?.[use.modId]?.[use.slotId];
            if (value && typeof value === "object" && value.provider && value.model) models[use.key] = value;
        }
        return models;
    }
    function profileName(profiles) {
        const taken = new Set(profiles.map(profile => profile.name));
        let n = profiles.length + 1;
        while (taken.has(PROFILE_NOUN + " " + n)) n += 1;
        return PROFILE_NOUN + " " + n;
    }
    // the profile sub-page: ‹ name (edited in place, R23) …… 应用 ⋯; one row per use it names, the others as 「＋ 名称」 chips
    // whose menu adds the use with the model picked there. 「从方案中去掉」 in a row's menu takes the use out again (owner r5). Saved on each change.
    // Edits show at once and save one after another, each from the page's own copy, so a quick second change never
    // starts from a profile the first has not returned yet; nothing is disabled while saving, so the focus stays put.
    function ModelProfileEditor({ profile: saved, uses, catalog, scoringCatalog, decisionCatalog, fresh, notice, onSave, onApply, onDelete, onBack }) {
        const h = React.createElement;
        const [profile, setProfile] = React.useState(saved), queue = React.useRef(Promise.resolve()), latest = React.useRef(saved);
        latest.current = saved;
        function save(next) {
            setProfile(next);
            queue.current = queue.current.then(() => onSave(next)).then(result => { if (!result) setProfile(latest.current); });
        }
        const named = uses.filter(use => Object.hasOwn(profile.models, use.key)), rest = uses.filter(use => !Object.hasOwn(profile.models, use.key));
        const listed = rows => rows.map(row => ({ provider: row.provider, models: [{ id: row.model }] }));
        const scoring = listed(scoringCatalog), decision = listed(decisionCatalog);
        const catalogOf = use => use.kind === "scoring" ? scoring : use.kind === "decision" ? decision : catalog;
        function setUse(key, value) {
            const models = { ...profile.models };
            if (value === "keep") delete models[key];
            else models[key] = value === "follow" ? null : value;
            save({ ...profile, models });
        }
        const modelOptions = use => (use.follow ? [{ value: "follow", label: use.follow }] : []).concat(catalogOf(use).flatMap(group => group.models.map(model => ({
            value: JSON.stringify({ provider: group.provider, model: model.id }), label: model.name || model.id, group: group.providerName || group.provider }))));
        // Esc goes back (§三.2) before the host's 设置 window takes it as 「关闭」; an open menu or confirmation (the shared
        // overlay stack) and a name being typed (its draft) take it first.
        const root = React.useRef(null), leave = React.useRef(onBack);
        leave.current = onBack;
        React.useEffect(() => {
            const onKey = event => {
                const dialog = root.current && root.current.closest('[role="dialog"]');
                if (event.key !== "Escape" || event.defaultPrevented || !dialog || !dialog.contains(event.target)) return;
                if (overlayStack.length || document.querySelector("dialog.dsh-tavern-prompt[open]") || event.target.closest("[data-fork-draft]")) return;
                event.preventDefault(); event.stopImmediatePropagation(); leave.current();
            };
            document.addEventListener("keydown", onKey, true);
            return () => document.removeEventListener("keydown", onKey, true);
        }, []);
        // a kept profile (the confirmation cancelled) gives the focus back to its ⋯, the menu item that opened it being gone.
        const remove = () => Promise.resolve(onDelete(profile)).then(() => { const more = root.current && root.current.querySelector(".ap-subhead-tools .ap-icon-button"); if (more) more.focus(); });
        return h("div", { ref: root, className: "dsh-tavern-profile-page" },
            h("div", { className: "ap-ui dsh-tavern-profile-head" }, h(packUi.SubpageHead, { parent: "DSH Tavern", onBack,
                title: h(InlineField, { kind: "text", label: "名称", hideLabel: true, value: profile.name, maxLength: 40, autoEdit: fresh, className: "dsh-tavern-profile-name",
                    validate: value => value.trim() ? "" : "名称不能为空", onCommit: name => save({ ...profile, name: name.trim() }) }),
                tools: [
                    notice ? h("span", { key: "n", className: "dsh-tavern-gs-notice" + (notice.tone === "alert" ? " is-alert" : ""), role: notice.tone === "alert" ? "alert" : "status" }, notice.text) : null,
                    h("button", { key: "a", type: "button", className: "dsh-tavern-btn", disabled: !named.length, onClick: () => { queue.current = queue.current.then(() => onApply(latest.current)); } }, "应用"),
                    h(packUi.Popover, { key: "m", label: PROFILE_NOUN + "操作", trigger: ({ toggle, open }) => h(packUi.IconButton, { icon: "more", label: "更多", "aria-expanded": open, onClick: toggle }),
                        content: close => [h(packUi.MenuItem, { key: "d", danger: true, onClick: () => { close(); remove(); } }, "删除…")] })] })),
            h("div", { className: "dsh-tavern-settings-section dsh-tavern-global-settings" },
                h("div", { className: "dsh-tavern-gs-card" },
                    named.map(use => h(TavernDefaultModelSetting, { key: use.key, label: use.label, title: use.label, kind: use.kind, initialEffort: use.initialEffort,
                        modeOptions: [{ value: "keep", label: "从方案中去掉" }].concat(use.follow ? [{ value: "follow", label: use.follow }] : []),
                        selection: profile.models[use.key] === null ? "follow" : profile.models[use.key], catalog: catalogOf(use), onChange: value => setUse(use.key, value) })),
                    rest.length ? h("div", { className: "fork-inline-adds dsh-tavern-profile-adds" }, rest.map(use => h(InlineMenu, { key: use.key, name: use.label, value: "", options: modelOptions(use),
                        chip: { props: { type: "button", className: "fork-inline-add-field", "aria-label": "添加" + use.label, title: "添加" + use.label },
                            children: [h(InlineGlyph, { key: "g", name: "plus" }), h("span", { key: "t" }, use.label)] },
                        onCommit: value => setUse(use.key, value === "follow" ? "follow" : JSON.parse(value)) }))) : null)));
    }

    function RecognitionDefault() {
        const h = React.createElement, t = globalThis.__dshTavernT;
        const [data, setData] = React.useState(null), [revision, retry] = React.useState(0);
        const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
        React.useEffect(() => {
            let active = true;
            rpc('getSpeechRecognitionConfig').then(result => {
                if (active) setData(result);
            }, () => { if (active) setData({failed:true}); });
            return () => { active = false; };
        }, [revision]);
        const title = t('globalSettings.recognition');
        const row = {title, help:t('globalSettings.recognitionHelp'), className:'dsh-tavern-model-row'};
        if (!data || data.failed) return h(TavernSettingRow, row, !data ? '…' :
            h('button', {type:'button', className:'dsh-tavern-text-btn', onClick:() => retry(n => n + 1)}, t('globalSettings.recognitionRetry')));

        // Plugin channels can be the current fallback, but are not editable service records.
        const primary = data.services[0] || data.external[0];
        const choices = data.services;
        const options = choices.map(service => {
            const peers = choices.filter(other => other !== service && other.model === service.model);
            let label = service.model || service.label;
            if (peers.length) {
                label += ' · ' + service.label;
                if (peers.some(other => other.label === service.label)) label += ' · ' + service.id;
            }
            return {value:service.id, label};
        });
        async function select(id) {
            if (id === choices[0]?.id && choices[0]?.final === undefined) return;
            const {key, final, ...service} = choices.find(item => item.id === id);
            setBusy(true);
            setError('');
            try {
                setData(await rpc('saveSpeechRecognitionService', {service, primary:true, expectedRevision:data.revision}));
            } catch (err) {
                setError(recognitionFail(err));
                if (err?.code === 'ASR_SETTINGS_CONFLICT') retry(n => n + 1);
            } finally { setBusy(false); }
        }
        return h(TavernSettingRow, {...row, note:error, noteRole:'alert'},
            h(InlineField, {kind:'menu', label:title, hideLabel:true, className:'dsh-tavern-model-pick', disabled:busy || !choices.length,
                value:primary?.id || '', placeholder:primary?.label || t('globalSettings.noRecognition'), options, onCommit:select}));
    }

    function DuplexDefault() {
        const h = React.createElement, t = globalThis.__dshTavernT, tts = usePackRevision(pageTtsClient);
        const [services, setServices] = React.useState(undefined), [revision, retry] = React.useState(0);
        const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
        React.useEffect(() => {
            if (!tts || busy) return;
            let active = true;
            tts.call('services').then(data => {
                if (active) setServices(data.configured.filter(row => row.kind === 'fish-audio'));
            }, () => { if (active) setServices(null); });
            const off = tts.subscribe(event => { if (event.type === 'servicesChanged') retry(n => n + 1); });
            return () => { active = false; off(); };
        }, [tts, busy, revision]);
        const title = t('globalSettings.duplex');
        const row = {title, help:t('globalSettings.duplexHelp'), className:'dsh-tavern-model-row', note:error, noteRole:'alert'};
        if (tts && services === undefined) return h(TavernSettingRow, row, '…');
        if (tts && !services) return h(TavernSettingRow, row,
            h('button', {type:'button', className:'dsh-tavern-text-btn', onClick:() => retry(n => n + 1)}, t('globalSettings.duplexRetry')));
        const enabled = tts ? services.filter(row => row.config.calls === 'realtime') : [];
        async function select(calls) {
            // Preserve legacy multi-service routing until the user explicitly turns it off.
            if (!!calls === !!enabled.length) return;
            setBusy(true);
            setError('');
            try {
                for (const {id, kind, label, config, revision} of calls ? services.slice(0, 1) : enabled) {
                    await tts.call('saveService', {id, kind, label, config:{...config, calls}, expectedRevision:revision});
                }
            } catch (err) { setError(String(err?.message || err)); }
            finally { retry(n => n + 1); setBusy(false); }
        }
        return h(TavernSettingRow, row,
            h(InlineField, {kind:'menu', label:title, hideLabel:true, className:'dsh-tavern-model-pick', disabled:busy || !tts || !services.length,
                value:enabled.length ? 'realtime' : '', options:[{value:'', label:t('common.6c14bd7f')}, {value:'realtime', label:'realtime-1-mini'}], onCommit:select}));
    }

    function StageDefaults({sessions, ...props}) {
        const sessionId = React.useSyncExternalStore(sessions.list.subscribe, () => tavernMainSessionId(sessions));
        return sessionId ? React.createElement(CardModelDefaults, {...props, key:sessionId, sessionId}) : null;
    }
    function CardModelDefaults({sessionId, group, card, state, saveSlot}) {
        const h = React.createElement, t = globalThis.__dshTavernT;
        const enabled = useLiveTavernView(sessionId, undefined, [['stage']])?.view?.stage?.stage === true;
        const [slots, setSlots] = React.useState([]), [revision, retry] = React.useState(0);
        React.useEffect(() => {
            if (!enabled) { setSlots([]); return; }
            // Read only the session's active declarations. Values and writes belong to the defaults, not this game.
            const reader = createSessionRefreshController({
                load:({signal}) => rpc('getConversationBackgroundConfig', {sessionId}, sessionId, {signal}),
                onResult:({modModelSlots = []}) => {
                    const active = modModelSlots.filter(slot => slot.owner !== 'core');
                    setSlots([...new Map(active.map(slot => [slot.modId + '/' + slot.id, slot])).values()]);
                },
                onError:() => { setSlots(null); }
            });
            const refresh = () => reader.request();
            reader.start();
            const stops = ['stage-settings','plugin-lifecycle'].map(kind => tavernSessionSignals?.subscribe('plugin:dsh-tavern-stage', kind, refresh));
            window.addEventListener('dsh-tavern-mods-changed', refresh);
            refresh();
            return () => {
                reader.stop();
                stops.forEach(stop => stop?.());
                window.removeEventListener('dsh-tavern-mods-changed', refresh);
            };
        }, [enabled, sessionId, revision]);
        if (!enabled || slots?.length === 0) return null;
        return group(t('globalSettings.stageModels'), t('stageGlobalSettings.860ec7a0'), card(slots ?
            h(TavernModelSlotGroups, {rowsOnly:true, slots, values:state.settings.modModels, catalog:state.modelCatalog,
                scoringCatalog:state.scoringCatalog, disabled:state.busy, onChange:saveSlot}) :
            h('button', {type:'button', className:'dsh-tavern-text-btn', onClick:() => retry(revision + 1)}, t('globalSettings.stageRetry'))));
    }

    function TavernSettingsSection({ renderSlot, sessions }) {
        const scrollRef = typeof useDshPanelScroll === "function" ? useDshPanelScroll(null, null, true) : undefined;
        const askConfirm = useTavernConfirm();
        const [state, setState] = React.useState({ loading: true, busy: false, notice: "", settings: null, antigravityDiagnostics: null, modelCatalog: [], modModelSlots: [], error: "" });
        // the open 模型方案 page: { id, fresh } (fresh: just made, its name opens for typing); `profileNotice` the result line.
        const [profilePage, setProfilePage] = React.useState(null), [profileNotice, setProfileNotice] = React.useState(null);
        // back from a profile page, the focus returns to that profile's row (or the dashed ＋ when it was deleted).
        const [profileFocus, setProfileFocus] = React.useState(null);
        React.useEffect(() => {
            if (profileFocus === null || profilePage) return;
            const node = document.querySelector('.dsh-tavern-profile-open[data-profile="' + profileFocus + '"]') || document.querySelector(".dsh-tavern-profile-add");
            if (node) node.focus();
            setProfileFocus(null);
        }, [profileFocus, profilePage]);
        const [aboutOpen, setAboutOpen] = React.useState(false);
        const [disableEnterSend, setDisableEnterSendState] = React.useState(() =>
            typeof getTavernDisableEnterSend === "function" ? getTavernDisableEnterSend() : false
        );
        React.useEffect(() => {
            const sync = () => {
                if (typeof getTavernDisableEnterSend === "function") {
                    setDisableEnterSendState(getTavernDisableEnterSend(state.settings?.disableEnterSend));
                }
            };
            sync();
            window.addEventListener("dsh-tavern-disable-enter-send-changed", sync);
            window.addEventListener("storage", sync);
            return () => {
                window.removeEventListener("dsh-tavern-disable-enter-send-changed", sync);
                window.removeEventListener("storage", sync);
            };
        }, [state.settings?.disableEnterSend]);
        function saveDisableEnterSend(value) {
            const next = Boolean(value);
            if (typeof setTavernDisableEnterSend === "function") setTavernDisableEnterSend(next);
            setDisableEnterSendState(next);
        }
        React.useEffect(function () {
            let active = true;
            rpc("getTavernSettings").then(function (result) {
                if (active) setState({ loading: false, busy: false, notice: "", settings: result.settings, antigravityDiagnostics: result.antigravityDiagnostics || null, modModelSlots: result.modModelSlots || [], scoringCatalog: result.scoringCatalog || [], decisionCatalog: result.decisionCatalog || [], modelCatalog: Array.isArray(result.modelCatalog) ? result.modelCatalog : [], error: "" });
            }, function (error) {
                if (active) setState(function (current) { return Object.assign({}, current, { loading: false, busy: false, error: String(error && error.message || error) }); });
            });
            return function () { active = false; };
        }, []);
        React.useEffect(() => {
            let active=true;
            const refresh=()=>rpc('getTavernSettings').then(result=>{if(active)setState(current=>({...current,modModelSlots:result.modModelSlots || [],settings:result.settings,antigravityDiagnostics:result.antigravityDiagnostics ?? null}));},error=>{if(active)setState(current=>({...current,error:String(error.message || error)}));});
            window.addEventListener('dsh-tavern-mods-changed',refresh);
            window.addEventListener('dsh-tavern-settings-changed',refresh);
            return ()=>{active=false;window.removeEventListener('dsh-tavern-mods-changed',refresh);window.removeEventListener('dsh-tavern-settings-changed',refresh);};
        },[]);
        async function saveDefault(name, selection, noticeGroup = (globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型")) {
            if (state.loading || state.busy) return;
            setState(current => ({ ...current, busy: true, error: "", notice: "", noticeGroup }));
            try {
                const result = await rpc("updateTavernSettings", { patch: { [name]: selection } });
                if (name === "candidatePickMode" || name === "candidateDismissMode") {
                    window.dispatchEvent(new CustomEvent("dsh-tavern-candidate-preferences", { detail: result.settings }));
                } else if (name !== "defaultPlaySettings") {
                    notifySettingsChanged();
                }
                setState(current => ({ ...current, settings: result.settings, antigravityDiagnostics: result.antigravityDiagnostics ?? null, busy: false, notice: (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存") }));
            } catch (err) { setState(current => ({ ...current, busy: false, error: String(err.message || err) })); }
        }
        async function applyAntigravityFix() {
            if (state.loading || state.busy) return;
            setState(current => ({ ...current, busy: true, error: "", notice: "", noticeGroup: "高级" }));
            try {
                const result = await rpc("applyAntigravityConfig", {});
                notifySettingsChanged();
                setState(current => ({ ...current, settings: result.settings || current.settings, antigravityDiagnostics: result.antigravityDiagnostics || null, busy: false, notice: "已同步 dsh-agy-link 推荐配置" }));
            } catch (err) { setState(current => ({ ...current, busy: false, error: String(err.message || err) })); }
        }
        async function saveSlot(modModelSelection) {
            setState(current=>({...current,busy:true,error:"",notice:"",noticeGroup:(globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型")}));
            try { const result = await rpc("updateTavernSettings", {patch:{modModelSelection}}); notifySettingsChanged(); setState(current=>({...current,settings:result.settings,busy:false,notice:(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")})); }
            catch(error) { setState(current=>({...current,busy:false,error:String(error.message || error)})); }
        }
        const profiles = state.settings?.modelPresets || [], uses = profileUses(state.modModelSlots);
        async function profileCall(method, args) {
            setState(current => ({ ...current, busy: true })); setProfileNotice(null);
            try {
                const result = await rpc(method, args);
                setState(current => ({ ...current, settings: result.settings, busy: false }));
                return result;
            } catch (err) {
                setState(current => ({ ...current, busy: false }));
                setProfileNotice({ tone: "alert", text: "⚠ " + String(err.message || err) });
                return null;
            }
        }
        const saveProfile = profile => profileCall("saveModelPreset", { id: profile.id, name: profile.name, models: profile.models });
        async function addProfile() {
            const result = await profileCall("saveModelPreset", { name: profileName(profiles), models: profileFromDefaults(state.settings, uses) });
            if (result) setProfilePage({ id: result.settings.modelPresets.at(-1).id, fresh: true });
        }
        // the game behind 设置 takes the models too; the server says which one (none: only new games).
        async function applyProfile(profile) {
            const result = await profileCall("applyModelPreset", { id: profile.id, sessionId: tavernMainSessionId(sessions) || undefined });
            if (!result) return;
            notifySettingsChanged();
            setProfileNotice({ text: result.game ? "已用于「" + result.game.name + "」这一局和以后的新游戏" : "已用于以后的新游戏" });
        }
        async function deleteProfile(profile) {
            if (!await askConfirm("已经配置过模型的过去对话不会受到影响", { title: "删除「" + profile.name + "」？", confirmText: "删除", danger: true, hide: "model-profile" })) return;
            if (await profileCall("deleteModelPreset", { id: profile.id })) { setProfilePage(null); setProfileFocus(profile.id); }
        }
        const openProfile = id => { setProfileNotice(null); setProfilePage({ id, fresh: false }); };
        const h = React.createElement;
        // a switch row of the page (Switch, explanation in the 「?」); `on` is the shipped default.
        const disabled = state.loading || state.busy;
        const agyDiagnostics = state.antigravityDiagnostics;
        const agyThresholdTitle = globalThis.__dshTavernT?.("globalSettings.agyThreshold") ?? "dsh-agy-link 自动压缩阈值设为 100%";
        const agyDiagnosticTitle = globalThis.__dshTavernT?.("globalSettings.agyDiagnostics") ?? "dsh-agy-link 适配自检";
        const sw = (name, title, text, on, save = saveDefault) => h(TavernSettingRow, { key: name, title, help: text },
            h(Switch, { label: title, disabled, checked: on ? state.settings?.[name] !== false : state.settings?.[name] === true, onChange: value => save(name, value) }));
        const candidateDefaults = state.settings?.defaultPlaySettings;
        const candidatePickMode = state.settings?.candidatePickMode || "fill";
        const saveCandidate = (name, selection) => saveDefault(name, selection, (globalThis.__dshTavernT?.("globalSettings.1b94acb0") ?? "候选项"));
        async function saveCleanHistoryToolTraces(_name, value) {
            if (value === true) {
                const ok = await askConfirm(
                    (globalThis.__dshTavernT?.("globalSettings.047dee31") ?? "开启后会改写发给模型的历史消息前缀：已完成轮次的前台工具调用与结果将被清除，Claude 等带签名思考的模型也会因此丢弃更早轮次的思考过程（仅保留当前轮思考），可能降低跨轮连贯性及过往检定的复述准确度。\n\n关闭后下一轮可能触发一次签名重发以恢复完整历史。确定开启吗？"),
                    { title: (globalThis.__dshTavernT?.("globalSettings.59e8ecf6") ?? "开启「清除历史正文工具调用痕迹」？"), confirmText: (globalThis.__dshTavernT?.("globalSettings.1016fbf3") ?? "仍然开启") }
                );
                if (!ok) return;
            }
            return saveDefault("cleanHistoryToolTraces", value);
        }
        const settingsStatus = state.error ? h("span", { className: "dsh-tavern-gs-notice is-alert", role: "alert" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("globalSettings.595ba729", { p0: state.error }) : ("⚠ 保存失败：" + state.error)))
            : state.notice ? h("span", { className: "dsh-tavern-gs-notice", role: "status" }, state.notice) : null;
        const editing = profilePage && profiles.find(profile => profile.id === profilePage.id);
        if (editing) return h("div", { className: "dsh-tavern-settings-section dsh-tavern-profile-host" },
            h(ModelProfileEditor, { key: editing.id, profile: editing, uses, catalog: state.modelCatalog, scoringCatalog: state.scoringCatalog || [], decisionCatalog: state.decisionCatalog || [], fresh: profilePage.fresh,
                notice: profileNotice, onSave: saveProfile, onApply: applyProfile, onDelete: deleteProfile, onBack: () => { setProfileNotice(null); setProfilePage(null); setProfileFocus(editing.id); } }));
        const profileStatus = profileNotice ? h("span", { className: "dsh-tavern-gs-notice" + (profileNotice.tone === "alert" ? " is-alert" : ""), role: profileNotice.tone === "alert" ? "alert" : "status" }, profileNotice.text) : null;
        // one row per profile: 「名称 ›」 opens its page (the whole row does), 「应用」 on the right; the dashed ＋ adds one.
        const profileGroup = group(PROFILE_NOUN, { help: "存下常用的一组模型；点「应用」，把它记下的模型换进正在玩的这一局和以后新开的游戏。", status: profileStatus },
            card(...profiles.map(profile => h("div", { key: profile.id, className: "dsh-tavern-settings-row dsh-tavern-profile-row", onClick: event => { if (!event.target.closest("button")) openProfile(profile.id); } },
                    h("button", { type: "button", className: "dsh-tavern-profile-open", "data-profile": profile.id, "aria-label": "打开「" + profile.name + "」", onClick: () => openProfile(profile.id) },
                        h("span", { className: "dsh-tavern-settings-title" }, profile.name), h(InlineGlyph, { name: "chevRight" })),
                    h("button", { type: "button", className: "dsh-tavern-text-btn", "aria-label": "应用「" + profile.name + "」", disabled: disabled || !Object.keys(profile.models).length, onClick: () => applyProfile(profile) }, "应用"))),
                h("div", { key: "add", className: "dsh-tavern-profile-add-row" },
                    h("button", { type: "button", className: "fork-inline-add-field dsh-tavern-profile-add", "aria-label": "添加" + PROFILE_NOUN, title: "添加" + PROFILE_NOUN, disabled, onClick: addProfile },
                        h(InlineGlyph, { name: "plus" })))));
        return h("div", { className: "dsh-tavern-settings-section dsh-tavern-global-settings", ref: scrollRef, "aria-busy": state.loading || undefined },
            group((globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型"), { help: (globalThis.__dshTavernT?.("globalSettings.e18871bb") ?? "用于新游戏和新的卡片工作台对话，已有对话保持当前配置。建议使用 High 推理强度；Max 容易过度思考、增加等待。"),
                status: state.noticeGroup === "候选项" ? null : settingsStatus },
            h("div", { className: "dsh-tavern-gs-card" },
            React.createElement(TavernDefaultModelSetting, { label: (globalThis.__dshTavernT?.("globalSettings.9fe10663") ?? "默认前台模型"), title: (globalThis.__dshTavernT?.("globalSettings.22663f7f") ?? "前台模型"), description: (globalThis.__dshTavernT?.("globalSettings.8e68aa40") ?? "写正文、扮演角色，直接决定剧情质量"), fallback: (globalThis.__dshTavernT?.("globalSettings.ac04cc8a") ?? "使用 DSH 默认模型"), selection: state.settings?.defaultForegroundModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultForegroundModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: (globalThis.__dshTavernT?.("globalSettings.c864b131") ?? "默认后台模型"), title: (globalThis.__dshTavernT?.("common.24c10ad7") ?? "后台模型"), description: (globalThis.__dshTavernT?.("globalSettings.6d829fa5") ?? "变量结算、世界书筛选、候选回复、手机消息等幕后任务"), fallback: (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"), selection: state.settings?.defaultBackgroundModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultBackgroundModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: (globalThis.__dshTavernT?.("globalSettings.4458b137") ?? "卡片工作台默认模型"), title: (globalThis.__dshTavernT?.("globalSettings.e037772b") ?? "工作台模型"), description: (globalThis.__dshTavernT?.("globalSettings.a81664af") ?? "卡片工作台里创建和修改人物卡"), fallback: (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"), selection: state.settings?.defaultWorkbenchModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultWorkbenchModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: (globalThis.__dshTavernT?.("globalSettings.417f0519") ?? "前台对话压缩模型"), title: (globalThis.__dshTavernT?.("globalSettings.b8573336") ?? "压缩模型"), description: (globalThis.__dshTavernT?.("globalSettings.8fe14fa4") ?? "用于整理较早的前台对话内容（手动 /compact 与自动压缩）；设为「跟随前台」时使用当前对话的前台模型"), fallback: (globalThis.__dshTavernT?.("common.a06f8d4c") ?? "跟随前台"), selection: state.settings?.defaultCompactionModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultCompactionModel", selection) }),
            h(RecognitionDefault),
            h(DuplexDefault),
            state.modModelSlots.filter(slot=>slot.id === 'decision' && slot.kind === 'decision').map(slot=>h(TavernSettingRow, {
                key:slot.id, title:slot.label, help:slot.purpose + '。' + (globalThis.__dshTavernT?.("globalSettings.decisionPath") ?? "在「设置 → 模型 → 决策模型」中设置")
            }, h('span',null,state.settings.narrativeDamper.model)))),
                h(TavernModelSlotGroups,{slots:state.modModelSlots.filter(slot=>slot.owner === 'core' && slot.kind !== 'decision'),values:state.settings?.modModels,catalog:state.modelCatalog,scoringCatalog:state.scoringCatalog,disabled:state.loading || state.busy,onChange:saveSlot})),
            state.settings && sessions ? h(StageDefaults, {sessions, group, card, state, saveSlot}) : null,
            state.settings ? profileGroup : null,
            group((globalThis.__dshTavernT?.("globalSettings.f400268c") ?? "开局默认"), (globalThis.__dshTavernT?.("globalSettings.7c1fae02") ?? "新对局继承开局设置。精修适用于所有对局。"),
                state.settings ? h(GlobalPlayDefaults, { settings: state.settings },
                    sw("polishEnabled", (globalThis.__dshTavernT?.("globalSettings.f8baa355") ?? "启用精修"), (globalThis.__dshTavernT?.("globalSettings.50c1012b") ?? "开启后可在重新生成面板中手动精修，并在顶部「精修」页查看对比、撤销或开启自动精修。"), false)) : null),
            group((globalThis.__dshTavernT?.("globalSettings.1b94acb0") ?? "候选项"), { status: state.noticeGroup === "候选项" ? settingsStatus : null },
                card(
                    sw("candidateAutoGenerate", (globalThis.__dshTavernT?.("globalSettings.e5b7f752") ?? "自动生成候选项"), (globalThis.__dshTavernT?.("globalSettings.06c8cb79") ?? "正文写完后自动生成候选项。关闭后可手动生成。适用于所有对局之后的新回复。"), false, saveCandidate),
                    h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("common.85cdaa24") ?? "前台生成候选项"), help: (globalThis.__dshTavernT?.("globalSettings.1e1f1c08") ?? "新开的自由故事继承此设置。让主模型在正文结尾后直接生成本轮候选项，写完即显示，不等待后台任务。") },
                        h(Switch, { label: (globalThis.__dshTavernT?.("common.85cdaa24") ?? "前台生成候选项"), disabled, checked: candidateDefaults?.backgroundTasks?.foregroundCandidates === true,
                            onChange: value => saveCandidate("defaultPlaySettings", { backgroundTasks: { foregroundCandidates: value } }) })),
                    h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("common.f7e97e5a") ?? "候选项数量"), help: (globalThis.__dshTavernT?.("globalSettings.e7cd15cc") ?? "新开的自由故事继承此设置。少量候选为 4 条行动和 1 条场景切换，大量候选按角色和全局事件分组，另有精选。剧本模式固定生成 1 条。") },
                        h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("common.f7e97e5a") ?? "候选项数量"), hideLabel: true, disabled, value: candidateDefaults?.candidateTabs === true ? "expanded" : "compact",
                            options: [{ value: "compact", label: (globalThis.__dshTavernT?.("common.3c3c1890") ?? "少量候选") }, { value: "expanded", label: (globalThis.__dshTavernT?.("common.4ff8741c") ?? "大量候选") }],
                            onCommit: value => saveCandidate("defaultPlaySettings", { candidateTabs: value === "expanded" }) })),
                    h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("globalSettings.149c8cc3") ?? "点击候选项"), help: (globalThis.__dshTavernT?.("globalSettings.749a90a2") ?? "选择点击候选项时填入输入框还是直接发送，对所有游戏生效。") },
                        h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("globalSettings.149c8cc3") ?? "点击候选项"), hideLabel: true, disabled, value: candidatePickMode,
                            options: [{ value: "fill", label: (globalThis.__dshTavernT?.("globalSettings.3f09b53f") ?? "填入输入框") }, { value: "send", label: (globalThis.__dshTavernT?.("globalSettings.d4776d42") ?? "直接发送") }],
                            onCommit: value => saveCandidate("candidatePickMode", value) })),
                    candidatePickMode === "fill" ? h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("globalSettings.46c659f9") ?? "候选项收起时机") },
                        h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("globalSettings.46c659f9") ?? "候选项收起时机"), hideLabel: true, disabled, value: state.settings?.candidateDismissMode || "after-send",
                            options: [{ value: "after-fill", label: (globalThis.__dshTavernT?.("globalSettings.48e95e8f") ?? "选择一项后即隐藏") }, { value: "after-send", label: (globalThis.__dshTavernT?.("globalSettings.e40ec0aa") ?? "可选择多项发送后才隐藏") }],
                            onCommit: value => saveCandidate("candidateDismissMode", value) })) : null)),
            // one card per group; each entry (incl. the UI plugin's 界面大小 slot) is a row of it.
            group((globalThis.__dshTavernT?.("globalSettings.5b2a914d") ?? "显示与交互"), "",
                card(sw("autoOpenStatusPanel", (globalThis.__dshTavernT?.("globalSettings.00f9c830") ?? "进入游戏时打开酒馆状态"), (globalThis.__dshTavernT?.("globalSettings.900d1223") ?? "进入或切换到一局游戏时，右侧面板自动展开并显示本局设置和酒馆状态。关闭后右侧面板保持你上次的样子。"), true),
                    h(DebugSetting),
                    renderSlot("settings.tavern.appearance", {}),
                    h(HeaderItemsSettings))),
            // the anti-truncation block: the tool-call plumbing that keeps long outputs from being
            // cut mid-body on channels that support tool calls (Gemini especially), grouped out of 高级.
            group((globalThis.__dshTavernT?.("globalSettings.df5e72e0") ?? "防截断"), (globalThis.__dshTavernT?.("globalSettings.e7ba6016") ?? "本区域可以帮助支持工具调用的渠道改善 Gemini 模型输出截断问题。"),
                card(sw("retryOnFailure", (globalThis.__dshTavernT?.("globalSettings.9f305ec1") ?? "请求失败自动重试"), (globalThis.__dshTavernT?.("globalSettings.bf60d3dc") ?? "模型请求因网络中断、服务端错误或限流失败时，自动再发一次（一轮最多两次请求）。关闭后失败即停在这一步，等你手动重发；DSH 自身的重试也不会介入。下一轮生效。"), true),
                    sw("storyInputToolCall", (globalThis.__dshTavernT?.("globalSettings.c2e85338") ?? "输入走工具调用"), (globalThis.__dshTavernT?.("globalSettings.44ed5d4c") ?? "把发给模型的历史以工具记录形式回放，而不是普通对话文字；可降低续写被退回概率。只影响请求，存档和界面保持不变。需要模型支持工具调用。"), false),
                    sw("storyOutputToolCall", (globalThis.__dshTavernT?.("globalSettings.49cdf972") ?? "输出走工具调用"), (globalThis.__dshTavernT?.("globalSettings.2597a6ee") ?? "仅用于宿主生成方式。通过协议级 tool_choice 强制模型调用 submit_story 提交本轮正文，并在 Gemini 渠道自动维护 thoughtSignature 签名链。需要模型支持工具调用。"), false),
                    sw("storyToolThinking", (globalThis.__dshTavernT?.("globalSettings.c10726ed") ?? "工具内思考槽"), (globalThis.__dshTavernT?.("globalSettings.2158e0d0") ?? "开启「输出走工具调用」时，在 submit_story 参数首位增加必填 think 思考字段并锁定生成顺序（先构思再写正文），结算后自动归入思维链折叠行。遇到强制工具与原生思考互斥的渠道时也会自动启用。"), false),
                    h(TavernSettingRow, { title: (globalThis.__dshTavernT?.("globalSettings.ee8e5dbb") ?? "工具回放结构"), help: (globalThis.__dshTavernT?.("globalSettings.d9703a74") ?? "开启「输入走工具调用」时生效。双端转调用把历史玩家消息与正文都作为 submit_story 参数；仅正文保留玩家消息为 user；全信封模式将系统设定下沉进只读上下文工具回执，并把玩家输入装入上一轮工具返回 JSON。") },
                        h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("globalSettings.ee8e5dbb") ?? "工具回放结构"), hideLabel: true, disabled: state.loading || state.busy,
                            value: state.settings?.storyToolHistoryMode || "story",
                            options: [
                                { value: "story", label: (globalThis.__dshTavernT?.("globalSettings.12e7917d") ?? "双端转调用（默认）") },
                                { value: "bodies", label: (globalThis.__dshTavernT?.("globalSettings.9bd87975") ?? "仅历史正文转调用") },
                                { value: "envelope", label: (globalThis.__dshTavernT?.("globalSettings.6bbd66a8") ?? "全信封模式（设定+输入全入工具）") }
                            ],
                            onCommit: value => saveDefault("storyToolHistoryMode", value) })))),
            group((globalThis.__dshTavernT?.("globalSettings.c009d0ab") ?? "高级"), "",
                card(sw("reasoningStreamOnly", (globalThis.__dshTavernT?.("globalSettings.2c0523d5") ?? "流式显示思维链"), (globalThis.__dshTavernT?.("globalSettings.fad70d8f") ?? "思考内容在生成过程中自动铺开，本次思考写完立即收起；不改变宿主「工作步骤展示」的档位。关闭后宿主怎么显示就怎么显示。"), true),
                    sw("cleanHistoryToolTraces", (globalThis.__dshTavernT?.("globalSettings.1cafee0e") ?? "清除历史正文工具调用痕迹"), (globalThis.__dshTavernT?.("globalSettings.19579de1") ?? "开启后，发给模型时会非破坏式清除已完成历史轮次中的所有前台工具调用、结果与 Skill 注入痕迹（保留当前轮次，不影响存档、界面显示与「输入走工具调用」回放）。注意：改写历史前缀会连带丢弃 Claude 等带签名思考模型更早轮次的思考过程，可能降低连贯性或过往检定复述准确度。默认关闭。"), false, saveCleanHistoryToolTraces),
                    sw("longPressSendRegenerate", (globalThis.__dshTavernT?.("globalSettings.a8f30b32") ?? "长按 1 秒发送键重新生成"), (globalThis.__dshTavernT?.("globalSettings.ecc46346") ?? "按住输入框右侧的发送键 1 秒，直接重新生成本轮正文，不打开「重新生成正文」的意见面板；触发前松开或移开即取消。默认关闭。"), false),
                    h(TavernSettingRow, {
                        key: "disableEnterSend",
                        title: (globalThis.__dshTavernT?.("globalSettings.a58d6a5c") ?? "关闭回车键发送消息"),
                        help: (globalThis.__dshTavernT?.("globalSettings.7daf84ca") ?? "开启后，在输入框按回车键只换行不发送，需要点击发送按钮（或按 Ctrl/Cmd + 回车）发送消息。仅对当前设备生效：手机/触屏端默认开启，桌面端默认关闭。")
                    },
                        h(Switch, {
                            label: (globalThis.__dshTavernT?.("globalSettings.a58d6a5c") ?? "关闭回车键发送消息"),
                            disabled,
                            checked: disableEnterSend,
                            onChange: saveDisableEnterSend
                        })),
                    sw("recentReplyFirst", (globalThis.__dshTavernT?.("globalSettings.4a9902bc") ?? "对话按最新回复排序"), (globalThis.__dshTavernT?.("globalSettings.243cdff2") ?? "关闭时左侧对话按创建时间固定排列（默认），打开或继续一个对话都不改变它的位置。打开后改成最近回复优先：只有生成出新回复的对话才会排到最前，单纯切换/打开对话不会把它顶上去，一行右侧的时间也换成最近回复时间。只改变列表顺序，不改动存档。"), false),
                    sw("backgroundTaskMinCharsEnabled", (globalThis.__dshTavernT?.("globalSettings.77fe6936") ?? "后台任务最小字数限制"), (globalThis.__dshTavernT?.("globalSettings.05c78232") ?? "开启后，只有本轮正文字数大于下方设置的最小字数（默认 50 字），才会自动继续后台任务（变量结算、自动候选项、自动精修、舞台导演、配音补译、自动生图及插件后台任务等）；未超过时跳过本轮自动后台任务，不影响手动触发与重试。默认关闭。"), false),
                    state.settings?.backgroundTaskMinCharsEnabled === true ? h(TavernSettingRow, {
                        key: "backgroundTaskMinChars",
                        title: (globalThis.__dshTavernT?.("globalSettings.03150ce3") ?? "后台任务触发最小字数"),
                        help: (globalThis.__dshTavernT?.("globalSettings.0b8b785f") ?? "正文字数须大于此数值（1–100000 的整数，默认 50 字）才继续自动后台任务。")
                    },
                        h(InlineField, {
                            kind: "number",
                            label: (globalThis.__dshTavernT?.("globalSettings.03150ce3") ?? "后台任务触发最小字数"),
                            hideLabel: true,
                            integer: true,
                            min: 1,
                            max: 100000,
                            unit: (globalThis.__dshTavernT?.("globalSettings.582c5006") ?? "字"),
                            disabled,
                            value: state.settings?.backgroundTaskMinChars ?? 50,
                            onCommit: value => saveDefault("backgroundTaskMinChars", value)
                        })) : null,
                    sw("experimentalSqliteStorage", (globalThis.__dshTavernT?.("globalSettings.134e97c8") ?? "新存档使用新版格式"), (globalThis.__dshTavernT?.("globalSettings.ece445b1") ?? "默认开启。新版格式更快更省空间。旧版本 DSH Tavern 打不开新版存档。关闭后，新建存档使用原格式。用下一行的「全部转回」可恢复已有新版存档。"), true),
                    h(ConversationStorageConversion),
                    h(PromptTemplateSettingsEntry),
                    h(ContextCompactionSettings),
                    agyDiagnostics?.installed ? h(TavernSettingRow, {
                        key: "antigravityDisableCompaction",
                        title: agyThresholdTitle,
                        help: globalThis.__dshTavernT?.("globalSettings.agyThresholdHelp") ?? "开启时为 dsh-agy-link 的 autoCompactOverride 填入 100%，保留已有自定义值。关闭时清除文件中的 100% 覆盖。agy 仍可能压缩，酒馆的压缩模式在上一项独立设置。",
                        note: (globalThis.__dshTavernT?.("globalSettings.agyThresholdCurrent") ?? "当前阈值覆盖") + " · " + (agyDiagnostics.effective?.autoCompactOverride || (globalThis.__dshTavernT?.("globalSettings.agyThresholdDefault") ?? "使用 agy 默认值"))
                    }, h(Switch, { label: agyThresholdTitle, disabled, checked: state.settings?.antigravityDisableCompaction !== false, onChange: value => saveDefault("antigravityDisableCompaction", value, "高级") })) : null,
                    agyDiagnostics?.installed && agyDiagnostics.warnings?.length > 0 ? h(TavernSettingRow, {
                        key: "antigravityDiagnostics",
                        title: agyDiagnosticTitle,
                        help: "检测当前宿主下 dsh-agy-link 的 forwardSystemPrompt / mcpBridge / allowAuxiliary / cloakSystemPrompt / autoCompactOverride 配置是否与酒馆兼容。",
                        note: agyDiagnostics.warnings.map(item => item.message).join("；"),
                        noteTone: "warn"
                    },
                        h("button", { type: "button", className: "dsh-tavern-btn", disabled, onClick: applyAntigravityFix }, "一键同步推荐配置")) : null,
                    agyDiagnostics?.status === "unavailable" || agyDiagnostics?.status === "failed" ? h(TavernSettingRow, {
                        key: "antigravityDiagnosticStatus",
                        title: agyDiagnosticTitle,
                        note: agyDiagnostics.status === "failed"
                            ? (globalThis.__dshTavernT?.("globalSettings.agyDiagnosticsFailed") ?? "自检失败，暂时无法读取 dsh-agy-link 配置。")
                            : (globalThis.__dshTavernT?.("globalSettings.agyDiagnosticsUnavailable") ?? "当前无法确认宿主是否已加载 dsh-agy-link。"),
                        noteTone: "warn"
                    }) : null)),
            group(globalThis.__dshTavernI18n?.isZh?.() === false ? "About" : "关于", "",
                card(h(TavernSettingRow, {
                    key: "tavernAbout",
                    title: globalThis.__dshTavernI18n?.isZh?.() === false ? "About DSH Tavern" : "关于 DSH Tavern",
                    help: globalThis.__dshTavernI18n?.isZh?.() === false
                        ? "View open-source license (GNU AGPL-3.0), upstream project attributions (dsh-web-mobile, dsh-agy-link, SillyTavern, etc.), and legal disclaimer (Chinese / English)."
                        : "查看本项目开源协议（GNU AGPL-3.0）、上游项目引用说明（含 dsh-web-mobile、dsh-agy-link、SillyTavern 等）以及免责与法律义务声明（支持中/英文切换）。",
                    note: "GNU AGPL-3.0"
                },
                    h("button", {
                        type: "button",
                        className: "dsh-tavern-btn",
                        "aria-haspopup": "dialog",
                        onClick: () => setAboutOpen(true)
                    }, globalThis.__dshTavernI18n?.isZh?.() === false ? "References & Legal Notice" : "项目引用与免责声明")))),
            typeof TavernAboutModal === "function" ? h(TavernAboutModal, {
                open: aboutOpen,
                onClose: () => setAboutOpen(false),
                rpc
            }) : null
        );
    }

    // Global settings and the plugin manager share headings and row surfaces.
    function group(title, head, ...children) {
        const h = React.createElement;
        const desc = typeof head === "string" ? head : head?.help;
        return h("section", { className: "dsh-tavern-gs-group", "aria-label": title },
            h("header", { className: "dsh-tavern-gs-head" }, h("h2", null, title), help(title, desc), head?.status || null),
            ...children);
    }
    const card = (...rows) => React.createElement("div", { className: "dsh-tavern-gs-card" }, ...rows);
    function TavernPluginsSettingsSection() {
        const h = React.createElement;
        return h("div", {className:"dsh-tavern-settings-section dsh-tavern-global-settings"},
            group((globalThis.__dshTavernT?.("common.18b29b1e") ?? "酒馆插件"), null, card(
                h("p", null, (globalThis.__dshTavernT?.("globalSettings.de02dd09") ?? "插件获取：前往 "),
                    h("a", { href: "https://discord.gg/dshtavern", target: "_blank", rel: "noopener noreferrer" }, (globalThis.__dshTavernT?.("globalSettings.79b2bae1") ?? "Discord 交流群")),
                    (globalThis.__dshTavernT?.("globalSettings.b0b228a8") ?? "的插件分享，查找社区作者发布的插件及使用说明。")),
                h("p", null, (globalThis.__dshTavernT?.("globalSettings.5817c4bd") ?? "给酒馆加功能：粘贴插件作者的 GitHub 地址，或上传 ZIP 安装包。不支持 SillyTavern 插件。")),
                h(TavernUserPluginsSettings))));
    }
    // Opening this workbench loads its settings even without an open game. The 舞台引擎 tab speaks the stage panel's
    // language (StageSection captions, one row per setting); the stage client draws the page (global-settings.js there).
    const stageGlobalSettingsOptions = {rpc, InlineRow, HelpTip, SpineRuntimeEntry, ForkModManagerEntry,
        StageSection: props => React.createElement(packUi.StageSection, props)};
    function TavernStageConfigTab() {
        const h = React.createElement;
        React.useEffect(() => galStageHold(), []);
        const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
        const Page = enabled && stageViews ? stageViews.GlobalSettings : null;
        return h("div", {className:"fork-tab-scroll"},
            h("div", {className:"ap-ui ap-stage dsh-session-settings dsh-stage-models", role:"region", "aria-label":(globalThis.__dshTavernT?.("common.62fff889") ?? "舞台引擎")},
                Page ? h(Page) : h(StageClientWait, {shape:"fields", label:(globalThis.__dshTavernT?.("globalSettings.7e318cda") ?? "正在加载舞台引擎…")})));
    }
    return { TavernSettingsSection, TavernPluginsSettingsSection, TavernStageConfigTab, stageGlobalSettingsOptions };
}
