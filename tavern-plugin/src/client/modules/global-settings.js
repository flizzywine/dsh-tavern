// Settings owns its initial snapshot; each editor saves only its own resource.
function createGlobalSettingsModule({ React, rpc, notifySettingsChanged, TavernDefaultModelSetting, TavernModelSlotGroups, PromptTemplateSettingsEntry, ContextCompactionSettings, HeaderItemsSettings, TavernUserPluginsSettings, DebugSetting, SpineRuntimeEntry, ForkModManagerEntry, TavernSettingRow, InlineField, Switch, HelpTip }) {
    // explanations live in a 「?」 beside the name (ui-design R3), never as grey lines.
    const help = (label, text) => HelpTip && text ? React.createElement(HelpTip, { label: label + "说明" }, text) : null;
    // 单文件存档（实验）：手动把现有存档转成 Format 3，或全部转回 Format 2。每个存档逐字节核对后才切换；失败的保持原样。
    function ConversationStorageConversion() {
        const h = React.createElement;
        const askConfirm = useTavernConfirm();
        const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
        async function run(format) {
            const toSqlite = format === 3;
            const ok = await askConfirm(toSqlite
                ? "把现有存档逐个转成单文件格式。每个存档先写好新文件并逐字节核对，一致才切换并删掉旧文件；核对失败的存档保持原样。存档多时要几分钟，期间不要游玩。建议先备份数据。旧版本 DSH Tavern 打不开转换后的存档，可随时用「全部转回」恢复。"
                : "把单文件格式的存档逐个转回原格式，同样逐字节核对后才切换。期间不要游玩。要让之后的新存档也用原格式，请同时关掉上面的开关。",
                { title: toSqlite ? "把现有存档转成单文件格式？" : "把存档全部转回原格式？", confirmText: toSqlite ? "开始转换" : "全部转回" });
            if (!ok) return;
            setBusy(true); setNotice("转换中…");
            try {
                const result = await rpc("convertConversationStorage", { format });
                setNotice("已转换 " + result.converted + " 个" + (result.failed.length ? "，" + result.failed.length + " 个失败已保持原样" : ""));
            } catch (err) { setNotice("转换失败：" + err.message); }
            finally { setBusy(false); }
        }
        return h(TavernSettingRow, { title: "现有存档的格式（实验）", help: "手动把已有存档转成单文件格式，或全部转回原格式。只在你点击时运行，不会自动转换。早于当前存档结构的旧存档不在转换范围内。", note: notice },
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => run(3) }, "转成单文件"),
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => run(2) }, "全部转回"));
    }
    function GlobalPlayDefaults({ settings, children }) {
        const h = React.createElement;
        const [data, setData] = React.useState(null), [busy, setBusy] = React.useState(false), [message, setMessage] = React.useState("");
        React.useEffect(() => {
            let active = true;
            rpc("listPresets").then(presets => {
                if (active) setData({ ...settings.defaultPlaySettings, presets: presets.presets || [], preset: presets.activePresetPath || "" });
            }, err => { if (active) setMessage("读取失败：" + err.message); });
            return () => { active = false; };
        }, []);
        async function save(patch, method, args) {
            setBusy(true); setMessage("");
            try {
                const result = await rpc(method || "updateTavernSettings", args || { patch: { defaultPlaySettings: patch } });
                if (method === "selectPreset") setData(current => ({ ...current, preset: args.path }));
                else setData(current => ({ ...current, ...result.settings.defaultPlaySettings }));
                if (patch && Object.hasOwn(patch, "statusBarPlacement")) notifySettingsChanged();
                setMessage("已保存");
            } catch (err) { setMessage("保存失败：" + err.message); }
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
            h("section", { className: "dsh-local-section" }, h("h3", null, "基本信息"),
                h(TavernSettingRow, { title: "默认玩家称呼", help: "新游戏未选用玩家设定时使用此称呼。" },
                    h(InlineField, { kind: "text", label: "默认玩家称呼", hideLabel: true, disabled, maxLength: 80, value: data?.playerName || "", placeholder: "你", onCommit: value => save({ playerName: value }) })),
                menu("状态栏位置（所有对局）", data?.statusBarPlacement || "sidebar", [{ value: "sidebar", label: "侧边栏" }, { value: "body", label: "正文下方" }], value => save({ statusBarPlacement: value })),
                menu("默认预设", data?.preset || "", [{ value: "", label: "不使用酒馆预设" }].concat((data?.presets || []).filter(item => item.valid && item.recognized).map(item => ({ value: item.path, label: item.title }))),
                    value => save(null, "selectPreset", { path: value }))),
            h("section", { className: "dsh-local-section", "aria-label": "功能" }, h("h3", null, "功能"),
                children,
                toggle("preset", "后台任务附加预设", "默认关闭。开启后，新游戏的全部后台 Agent 任务在生成时也会附加当前对局的三段预设提示词，不执行预设正则。", true),
                toggle("webSearchEnabled", "联网搜索", "允许新游戏的前台和后台按需搜索。")),
            message ? h("p", { role: "status", className: "dsh-tavern-gs-notice" }, message) : null);
    }

    function PlayerPersonaSettings({ initial }) {
        const h = React.createElement;
        const confirm = useTavernConfirm();
        const [library, setLibrary] = React.useState(initial);
        const [draft, setDraft] = React.useState(null);
        const [busy, setBusy] = React.useState(false);
        const [notice, setNotice] = React.useState("");
        const [error, setError] = React.useState("");
        React.useEffect(() => {
            const refresh = event => setLibrary(event.detail);
            window.addEventListener("dsh-tavern-player-personas", refresh);
            return () => window.removeEventListener("dsh-tavern-player-personas", refresh);
        }, []);
        async function change(action, values) {
            setBusy(true); setNotice(""); setError("");
            try {
                const { playerPersonas } = await rpc("managePlayerPersona", { action, ...values });
                setLibrary(playerPersonas);
                if (action === "save") setDraft(playerPersonas.items.find(item => item.id === values.id) || playerPersonas.items.at(-1));
                if (action === "delete") setDraft(null);
                setNotice(action === "delete" ? "已删除" : "已保存");
                window.dispatchEvent(new CustomEvent("dsh-tavern-player-personas", { detail: playerPersonas }));
            } catch (err) { setError(err.message); }
            finally { setBusy(false); }
        }
        async function remove() {
            if (await confirm("删除「" + draft.name + "」并解除默认和人物卡绑定？已选用的对局仍保留当时的设定。", { title: "删除玩家设定", confirmText: "删除" })) {
                await change("delete", { id: draft.id });
            }
        }
        const items = library.items.map(item => ({ value: item.id, label: item.name }));
        const saved = library.items.find(item => item.id === draft?.id);
        const dirty = draft && (!saved || draft.name !== saved.name || draft.description !== saved.description);
        return h("div", { className: "dsh-tavern-player-personas", "aria-busy": busy || undefined },
            items.length ? h(InlineField, { kind: "menu", label: "全局默认玩家设定", value: library.defaultId,
                help: help("全局默认玩家设定", "人物卡未绑定设定时，新游戏使用这里的默认。已有对局可在本局设置换用。"),
                options: [{ value: "", label: "仅使用默认玩家称呼" }, ...items], disabled: busy, onCommit: id => change("default", { id }) }) : null,
            h("div", { className: "dsh-tavern-player-persona-actions" },
                items.length ? h(InlineField, { kind: "menu", label: "编辑玩家设定", hideLabel: true, value: saved?.id || "",
                    options: [{ value: "", label: "选择设定" }, ...items], disabled: busy,
                    onCommit: id => { setDraft(library.items.find(item => item.id === id) || null); setNotice(""); setError(""); } }) : null,
                h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => { setDraft({ name: "", description: "" }); setNotice(""); setError(""); } }, "新建玩家设定")),
            draft ? h("form", { className: "dsh-tavern-player-persona-form", onSubmit: event => { event.preventDefault(); if (!busy && dirty && draft.name.trim()) void change("save", draft); } },
                h("label", null, "名称", h("input", { className: "fork-textarea", value: draft.name, maxLength: 80, required: true, disabled: busy,
                    onChange: event => setDraft({ ...draft, name: event.target.value }) })),
                h("label", null, "设定描述", h(TextArea, { value: draft.description, maxLength: 16000, rows: 4, disabled: busy,
                    placeholder: "例如：{{user}} 是一名旅行医师，曾在 {{char}} 的家乡行医。", onChange: description => setDraft({ ...draft, description }) })),
                h("div", { className: "dsh-tavern-player-persona-actions" },
                    h("button", { type: "submit", className: "dsh-tavern-btn", disabled: busy || !dirty || !draft.name.trim() }, "保存设定"),
                    saved ? h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: remove }, "删除设定") : null)) : null,
            (error || notice) ? h("div", { className: "dsh-tavern-gs-notice", role: error ? "alert" : "status" }, error || notice) : null);
    }

    function TavernSettingsSection({ renderSlot }) {
        const [state, setState] = React.useState({ loading: true, busy: false, notice: "", settings: null, modelCatalog: [], modModelSlots: [], error: "" });
        React.useEffect(function () {
            let active = true;
            rpc("getTavernSettings").then(function (result) {
                if (active) setState({ loading: false, busy: false, notice: "", settings: result.settings, modModelSlots: result.modModelSlots || [], scoringCatalog: result.scoringCatalog || [], modelCatalog: Array.isArray(result.modelCatalog) ? result.modelCatalog : [], error: "" });
            }, function (error) {
                if (active) setState(function (current) { return Object.assign({}, current, { loading: false, busy: false, error: String(error && error.message || error) }); });
            });
            return function () { active = false; };
        }, []);
        React.useEffect(() => {
            let active=true;
            const refresh=()=>rpc('getTavernSettings').then(result=>{if(active)setState(current=>({...current,modModelSlots:result.modModelSlots || [],settings:result.settings}));},error=>{if(active)setState(current=>({...current,error:String(error.message || error)}));});
            window.addEventListener('dsh-tavern-mods-changed',refresh);
            return ()=>{active=false;window.removeEventListener('dsh-tavern-mods-changed',refresh);};
        },[]);
        async function saveDefault(name, selection, noticeGroup = "默认模型") {
            if (state.loading || state.busy) return;
            setState(current => ({ ...current, busy: true, error: "", notice: "", noticeGroup }));
            try {
                const result = await rpc("updateTavernSettings", { patch: { [name]: selection } });
                if (name === "candidatePickMode" || name === "candidateDismissMode") {
                    window.dispatchEvent(new CustomEvent("dsh-tavern-candidate-preferences", { detail: result.settings }));
                } else if (name !== "defaultPlaySettings") {
                    notifySettingsChanged();
                }
                setState(current => ({ ...current, settings: result.settings, busy: false, notice: "已保存" }));
            } catch (err) { setState(current => ({ ...current, busy: false, error: String(err.message || err) })); }
        }
        async function saveSlot(modModelSelection) {
            setState(current=>({...current,busy:true,error:"",notice:"",noticeGroup:"默认模型"}));
            try { const result = await rpc("updateTavernSettings", {patch:{modModelSelection}}); notifySettingsChanged(); setState(current=>({...current,settings:result.settings,busy:false,notice:"已保存"})); }
            catch(error) { setState(current=>({...current,busy:false,error:String(error.message || error)})); }
        }
        const h = React.createElement;
        // a group is its heading (+ 「?」, a save state on the right) over one card
        // of rows; the heading's explanation never prints as a grey paragraph.
        // `head` is the 「?」 text, or { help, status } with a short state at the heading's right end.
        function group(title, head, ...children) {
            const desc = typeof head === "string" ? head : head && head.help, status = head && typeof head === "object" ? head.status : null;
            return h("section", { className: "dsh-tavern-gs-group", "aria-label": title },
                h("header", { className: "dsh-tavern-gs-head" }, h("h2", null, title), help(title, desc), status || null),
                ...children);
        }
        const card = (...rows) => h("div", { className: "dsh-tavern-gs-card" }, ...rows);
        // a switch row of the page (Switch, explanation in the 「?」); `on` is the shipped default.
        const disabled = state.loading || state.busy;
        const sw = (name, title, text, on, save = saveDefault) => h(TavernSettingRow, { key: name, title, help: text },
            h(Switch, { label: title, disabled, checked: on ? state.settings?.[name] !== false : state.settings?.[name] === true, onChange: value => save(name, value) }));
        const candidateDefaults = state.settings?.defaultPlaySettings;
        const candidatePickMode = state.settings?.candidatePickMode || "fill";
        const saveCandidate = (name, selection) => saveDefault(name, selection, "候选项");
        const settingsStatus = state.error ? h("span", { className: "dsh-tavern-gs-notice is-alert", role: "alert" }, "⚠ 保存失败：" + state.error)
            : state.notice ? h("span", { className: "dsh-tavern-gs-notice", role: "status" }, state.notice) : null;
        return h("div", { className: "dsh-tavern-settings-section dsh-tavern-global-settings", "aria-busy": state.loading || undefined },
            group("默认模型", { help: "用于新游戏和新的卡片工作台对话，已有对话保持当前配置。建议使用 High 推理强度；Max 容易过度思考、增加等待。",
                status: state.noticeGroup === "候选项" ? null : settingsStatus },
            h("div", { className: "dsh-tavern-gs-card" },
            React.createElement(TavernDefaultModelSetting, { label: "默认前台模型", title: "前台模型", description: "写正文、扮演角色，直接决定剧情质量", fallback: "使用 DSH 默认模型", selection: state.settings?.defaultForegroundModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultForegroundModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: "默认后台模型", title: "后台模型", description: "变量结算、世界书筛选、候选回复、手机消息等幕后任务", fallback: "跟随前台", selection: state.settings?.defaultBackgroundModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultBackgroundModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: "卡片工作台默认模型", title: "工作台模型", description: "卡片工作台里创建和修改人物卡", fallback: "跟随前台", selection: state.settings?.defaultWorkbenchModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultWorkbenchModel", selection) }),
            React.createElement(TavernDefaultModelSetting, { label: "前台对话压缩模型", title: "压缩模型", description: "用于整理较早的前台对话内容（手动 /compact 与自动压缩）；设为「跟随前台」时使用当前对话的前台模型", fallback: "跟随前台", selection: state.settings?.defaultCompactionModel || null, catalog: state.modelCatalog, disabled: state.loading || state.busy, onChange: selection => saveDefault("defaultCompactionModel", selection) }),
            null),
                // the core's own slots; the stage's and its mods' (手机 · 通话模型) are on 舞台配置 › 舞台模型.
                h(TavernModelSlotGroups,{slots:state.modModelSlots.filter(slot=>slot.owner === 'core'),values:state.settings?.modModels,catalog:state.modelCatalog,scoringCatalog:state.scoringCatalog,disabled:state.loading || state.busy,onChange:saveSlot})),
            group("开局默认", "新对局继承开局设置。精修适用于所有对局。",
                state.settings ? h(GlobalPlayDefaults, { settings: state.settings },
                    sw("polishEnabled", "启用精修", "开启后可在重新生成面板中手动精修，并在顶部「精修」页查看对比、撤销或开启自动精修。", false)) : null),
            group("玩家设定", "保存可在游玩中切换的玩家身份与设定描述。",
                state.settings?.playerPersonas ? h(PlayerPersonaSettings, { initial: state.settings.playerPersonas }) : null),
            group("候选项", { status: state.noticeGroup === "候选项" ? settingsStatus : null },
                card(
                    sw("candidateAutoGenerate", "自动生成候选项", "正文写完后自动生成候选项。关闭后可手动生成。适用于所有对局之后的新回复。", false, saveCandidate),
                    h(TavernSettingRow, { title: "前台生成候选项", help: "新开的自由故事继承此设置。让主模型在正文结尾后直接生成本轮候选项，写完即显示，不等待后台任务。" },
                        h(Switch, { label: "前台生成候选项", disabled, checked: candidateDefaults?.backgroundTasks?.foregroundCandidates === true,
                            onChange: value => saveCandidate("defaultPlaySettings", { backgroundTasks: { foregroundCandidates: value } }) })),
                    h(TavernSettingRow, { title: "候选项数量", help: "新开的自由故事继承此设置。少量候选为 4 条行动和 1 条场景切换，大量候选按角色和全局事件分组，另有精选。剧本模式固定生成 1 条。" },
                        h(InlineField, { kind: "menu", label: "候选项数量", hideLabel: true, disabled, value: candidateDefaults?.candidateTabs === true ? "expanded" : "compact",
                            options: [{ value: "compact", label: "少量候选" }, { value: "expanded", label: "大量候选" }],
                            onCommit: value => saveCandidate("defaultPlaySettings", { candidateTabs: value === "expanded" }) })),
                    h(TavernSettingRow, { title: "点击候选项", help: "选择点击候选项时填入输入框还是直接发送，对所有游戏生效。" },
                        h(InlineField, { kind: "menu", label: "点击候选项", hideLabel: true, disabled, value: candidatePickMode,
                            options: [{ value: "fill", label: "填入输入框" }, { value: "send", label: "直接发送" }],
                            onCommit: value => saveCandidate("candidatePickMode", value) })),
                    candidatePickMode === "fill" ? h(TavernSettingRow, { title: "候选项收起时机" },
                        h(InlineField, { kind: "menu", label: "候选项收起时机", hideLabel: true, disabled, value: state.settings?.candidateDismissMode || "after-send",
                            options: [{ value: "after-fill", label: "选择一项后即隐藏" }, { value: "after-send", label: "可选择多项发送后才隐藏" }],
                            onCommit: value => saveCandidate("candidateDismissMode", value) })) : null)),
            // one card per group; each entry (incl. the UI plugin's 界面大小 slot) is a row of it.
            group("显示与交互", "",
                card(sw("autoOpenStatusPanel", "进入游戏时打开酒馆状态", "进入或切换到一局游戏时，右侧面板自动展开并显示本局设置和酒馆状态。关闭后右侧面板保持你上次的样子。", true),
                    h(DebugSetting),
                    renderSlot("settings.tavern.appearance", {}),
                    h(HeaderItemsSettings))),
            // the anti-truncation block: the tool-call plumbing that keeps long outputs from being
            // cut mid-body on channels that support tool calls (Gemini especially), grouped out of 高级.
            group("防截断", "本区域可以帮助支持工具调用的渠道改善 Gemini 模型输出截断问题。",
                card(sw("retryOnFailure", "请求失败自动重试", "模型请求因网络中断、服务端错误或限流失败时，自动再发一次（一轮最多两次请求）。关闭后失败即停在这一步，等你手动重发；DSH 自身的重试也不会介入。下一轮生效。", true),
                    sw("storyInputToolCall", "输入走工具调用", "把发给模型的历史以工具记录形式回放，而不是普通对话文字；可降低续写被退回概率。只影响请求，存档和界面保持不变。需要模型支持工具调用。", false),
                    sw("storyOutputToolCall", "输出走工具调用", "仅用于宿主生成方式。通过协议级 tool_choice 强制模型调用 submit_story 提交本轮正文，并在 Gemini 渠道自动维护 thoughtSignature 签名链。需要模型支持工具调用。", false),
                    sw("storyToolThinking", "工具内思考槽", "开启「输出走工具调用」时，在 submit_story 参数首位增加必填 think 思考字段并锁定生成顺序（先构思再写正文），结算后自动归入思维链折叠行。遇到强制工具与原生思考互斥的渠道时也会自动启用。", false),
                    h(TavernSettingRow, { title: "工具回放结构", help: "开启「输入走工具调用」时生效。双端转调用把历史玩家消息与正文都作为 submit_story 参数；仅正文保留玩家消息为 user；全信封模式将系统设定下沉进只读上下文工具回执，并把玩家输入装入上一轮工具返回 JSON。" },
                        h(InlineField, { kind: "menu", label: "工具回放结构", hideLabel: true, disabled: state.loading || state.busy,
                            value: state.settings?.storyToolHistoryMode || "story",
                            options: [
                                { value: "story", label: "双端转调用（默认）" },
                                { value: "bodies", label: "仅历史正文转调用" },
                                { value: "envelope", label: "全信封模式（设定+输入全入工具）" }
                            ],
                            onCommit: value => saveDefault("storyToolHistoryMode", value) })))),
            group("高级", "",
                card(sw("reasoningStreamOnly", "流式显示思维链", "思考内容在生成过程中自动铺开，本次思考写完立即收起；不改变宿主「工作步骤展示」的档位。关闭后宿主怎么显示就怎么显示。", true),
                    sw("longPressSendRegenerate", "长按 1 秒发送键重新生成", "按住输入框右侧的发送键 1 秒，直接重新生成本轮正文，不打开「重新生成正文」的意见面板；触发前松开或移开即取消。默认关闭。", false),
                    sw("disableEnterSend", "关闭回车键发送消息", "开启后，在输入框按回车键只换行不发送，需要点击发送按钮（或按 Ctrl/Cmd + 回车）发送消息。默认关闭。", false),
                    sw("recentReplyFirst", "对话按最新回复排序", "关闭时左侧对话按创建时间固定排列（默认），打开或继续一个对话都不改变它的位置。打开后改成最近回复优先：只有生成出新回复的对话才会排到最前，单纯切换/打开对话不会把它顶上去，一行右侧的时间也换成最近回复时间。只改变列表顺序，不改动存档。", false),
                    sw("experimentalSqliteStorage", "新存档使用单文件格式（实验）", "实验功能，默认关闭。开启后，之后新建的存档改用单文件格式（Format 3，SQLite）：每个存档只占两个文件，复制和备份更快、体积更小。已有存档保持原格式，不会自动转换。风险：这种格式仍在试验，旧版本 DSH Tavern 打不开用它保存的存档。关闭后新存档恢复原格式，已经是单文件格式的存档照常读写；要把它们也变回去，用下一行的「全部转回」。", false),
                    h(ConversationStorageConversion),
                    h(PromptTemplateSettingsEntry),
                    h(ContextCompactionSettings)))
        );
    }

    function SettingsGroup({title, children}) {
        const h = React.createElement;
        return h("section", {className:"dsh-tavern-gs-group", "aria-label":title},
            h("header", {className:"dsh-tavern-gs-head"}, h("h2", null, title)),
            h("div", {className:"dsh-tavern-gs-card"}, children));
    }
    function TavernPluginsSettingsSection() {
        const h = React.createElement;
        return h("div", {className:"dsh-tavern-settings-section dsh-tavern-global-settings"},
            h(SettingsGroup, {title:"酒馆插件"},
                h("p", null, "插件获取：前往 ",
                    h("a", { href: "https://discord.gg/hYAEjKnpra", target: "_blank", rel: "noopener noreferrer" }, "Discord 交流群"),
                    "的插件分享，查找社区作者发布的插件及使用说明。"),
                h("p", null, "给酒馆加功能：粘贴插件作者的 GitHub 地址，或上传 ZIP 安装包。不支持 SillyTavern 插件。"),
                h(TavernUserPluginsSettings)));
    }
    // Opening this workbench loads its settings even without an open game.
    const stageGlobalSettingsOptions = {rpc, notifySettingsChanged, TavernModelSlotGroups, SettingsGroup, SpineRuntimeEntry, ForkModManagerEntry};
    function TavernStageConfigTab() {
        const h = React.createElement;
        React.useEffect(() => galStageHold(), []);
        const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
        const [error, setError] = React.useState("");
        React.useEffect(() => {
            let active = true;
            rpc("prepareStageWorkbench", {}).then(runtime => {
                if (active && runtime.status !== "ready") setError(runtime.installed ? "舞台配置暂时无法加载" : "舞台插件不可用");
            }, err => { if (active) setError(err.message); });
            return () => { active = false; };
        }, []);
        const Page = enabled && stageViews ? stageViews.GlobalSettings : null;
        return h("div", {className:"fork-tab-scroll"},
            h("div", {className:"dsh-tavern-settings-section dsh-tavern-global-settings dsh-tavern-stage-config", role:"region", "aria-label":"舞台配置"},
                Page ? h(Page) : h("p", {className:"dsh-tavern-settings-desc", role:error ? "alert" : "status"}, error || "正在加载舞台配置…")));
    }
    return { TavernSettingsSection, TavernPluginsSettingsSection, TavernStageConfigTab, stageGlobalSettingsOptions };
}
