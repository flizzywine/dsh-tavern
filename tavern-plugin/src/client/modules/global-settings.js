// Settings owns its initial snapshot; each editor saves only its own resource.
function createGlobalSettingsModule({ React, rpc, notifySettingsChanged, TavernDefaultModelSetting, TavernModelSlotGroups, PromptTemplateSettingsEntry, ContextCompactionSettings, HeaderItemsSettings, TavernUserPluginsSettings, DebugSetting, SpineRuntimeEntry, ForkModManagerEntry, TavernSettingRow, InlineField, Switch, HelpTip }) {
    // explanations live in a 「?」 beside the name (ui-design R3), never as grey lines.
    const help = (label, text) => HelpTip && text ? React.createElement(HelpTip, { label: label + "说明" }, text) : null;
    // 每个存档逐字节核对后才切换格式。
    function ConversationStorageConversion() {
        const h = React.createElement;
        const askConfirm = useTavernConfirm();
        const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
        async function run(format) {
            const toSqlite = format === 3;
            const ok = await askConfirm(toSqlite
                ? "逐个升级现有存档，校验通过后切换，失败的存档保持原样。存档多时可能需要几分钟，请等升级完成后再游玩。旧版本 DSH Tavern 打不开升级后的存档，可用「全部转回」恢复。"
                : "把单文件格式的存档逐个转回原格式，同样逐字节核对后才切换。期间不要游玩。要让之后的新存档也用原格式，请同时关掉上面的开关。",
                { title: toSqlite ? "升级所有现有存档的格式？" : "把存档全部转回原格式？", confirmText: toSqlite ? "开始升级" : "全部转回" });
            if (!ok) return;
            setBusy(true); setNotice(toSqlite ? "升级中…" : "正在转回…");
            try {
                const result = await rpc("convertConversationStorage", { format });
                setNotice((toSqlite ? "已升级 " : "已转回 ") + result.converted + " 个" + (result.failed.length ? "，" + result.failed.length + " 个失败已保持原样" : ""));
                if (result.converted) notifySettingsChanged();
            } catch (err) { setNotice((toSqlite ? "升级失败：" : "转回失败：") + err.message); }
            finally { setBusy(false); }
        }
        return h(TavernSettingRow, { title: "升级存档格式（更快更省空间）", help: "在这里批量升级，或从「酒馆状态」只升级当前一局。更早的存档须先完成存档迁移。", note: notice },
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: () => run(3) }, "升级所有存档"),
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
                h(TavernSettingRow, { title: "默认玩家称呼", help: "用于没有应用人设的新游戏。" },
                    h(InlineField, { kind: "text", label: "默认玩家称呼", hideLabel: true, disabled, maxLength: 80,
                        value: data?.playerName || "", placeholder: "你", onCommit: value => save({ playerName: value }) })),
                menu("状态栏位置（所有对局）", data?.statusBarPlacement || "sidebar", [{ value: "sidebar", label: "侧边栏" }, { value: "body", label: "正文下方" }], value => save({ statusBarPlacement: value })),
                menu("默认预设", data?.preset || "", [{ value: "", label: "不使用酒馆预设" }].concat((data?.presets || []).filter(item => item.valid && item.recognized).map(item => ({ value: item.path, label: item.title }))),
                    value => save(null, "selectPreset", { path: value }))),
            h("section", { className: "dsh-local-section", "aria-label": "功能" }, h("h3", null, "功能"),
                children,
                toggle("preset", "后台任务附加预设", "默认关闭。开启后，新游戏的全部后台 Agent 任务在生成时也会附加当前对局的三段预设提示词，不执行预设正则。", true),
                toggle("webSearchEnabled", "联网搜索", "允许新游戏的前台和后台按需搜索。")),
            message ? h("p", { role: "status", className: "dsh-tavern-gs-notice" }, message) : null);
    }

    function TavernSettingsSection({ renderSlot }) {
        const askConfirm = useTavernConfirm();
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
        async function saveCleanHistoryToolTraces(_name, value) {
            if (value === true) {
                const ok = await askConfirm(
                    "开启后会改写发给模型的历史消息前缀：已完成轮次的前台工具调用与结果将被清除，Claude 等带签名思考的模型也会因此丢弃更早轮次的思考过程（仅保留当前轮思考），可能降低跨轮连贯性及过往检定的复述准确度。\n\n关闭后下一轮可能触发一次签名重发以恢复完整历史。确定开启吗？",
                    { title: "开启「清除历史正文工具调用痕迹」？", confirmText: "仍然开启" }
                );
                if (!ok) return;
            }
            return saveDefault("cleanHistoryToolTraces", value);
        }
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
                // the core's own slots; the stage's and its mods' (手机 · 通话模型) are on the 舞台引擎 tab.
                h(TavernModelSlotGroups,{slots:state.modModelSlots.filter(slot=>slot.owner === 'core'),values:state.settings?.modModels,catalog:state.modelCatalog,scoringCatalog:state.scoringCatalog,disabled:state.loading || state.busy,onChange:saveSlot})),
            group("开局默认", "新对局继承开局设置。精修适用于所有对局。",
                state.settings ? h(GlobalPlayDefaults, { settings: state.settings },
                    sw("polishEnabled", "启用精修", "开启后可在重新生成面板中手动精修，并在顶部「精修」页查看对比、撤销或开启自动精修。", false)) : null),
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
                    sw("cleanHistoryToolTraces", "清除历史正文工具调用痕迹", "开启后，发给模型时会非破坏式清除已完成历史轮次中的所有前台工具调用、结果与 Skill 注入痕迹（保留当前轮次，不影响存档、界面显示与「输入走工具调用」回放）。注意：改写历史前缀会连带丢弃 Claude 等带签名思考模型更早轮次的思考过程，可能降低连贯性或过往检定复述准确度。默认关闭。", false, saveCleanHistoryToolTraces),
                    sw("longPressSendRegenerate", "长按 1 秒发送键重新生成", "按住输入框右侧的发送键 1 秒，直接重新生成本轮正文，不打开「重新生成正文」的意见面板；触发前松开或移开即取消。默认关闭。", false),
                    sw("disableEnterSend", "关闭回车键发送消息", "开启后，在输入框按回车键只换行不发送，需要点击发送按钮（或按 Ctrl/Cmd + 回车）发送消息。默认关闭。", false),
                    sw("recentReplyFirst", "对话按最新回复排序", "关闭时左侧对话按创建时间固定排列（默认），打开或继续一个对话都不改变它的位置。打开后改成最近回复优先：只有生成出新回复的对话才会排到最前，单纯切换/打开对话不会把它顶上去，一行右侧的时间也换成最近回复时间。只改变列表顺序，不改动存档。", false),
                    sw("backgroundTaskMinCharsEnabled", "后台任务最小字数限制", "开启后，只有本轮正文字数大于下方设置的最小字数（默认 50 字），才会自动继续后台任务（变量结算、自动候选项、自动精修、舞台导演、配音补译、自动生图及插件后台任务等）；未超过时跳过本轮自动后台任务，不影响手动触发与重试。默认关闭。", false),
                    state.settings?.backgroundTaskMinCharsEnabled === true ? h(TavernSettingRow, {
                        key: "backgroundTaskMinChars",
                        title: "后台任务触发最小字数",
                        help: "正文字数须大于此数值（1–100000 的整数，默认 50 字）才继续自动后台任务。"
                    },
                        h(InlineField, {
                            kind: "number",
                            label: "后台任务触发最小字数",
                            hideLabel: true,
                            integer: true,
                            min: 1,
                            max: 100000,
                            unit: "字",
                            disabled,
                            value: state.settings?.backgroundTaskMinChars ?? 50,
                            onCommit: value => saveDefault("backgroundTaskMinChars", value)
                        })) : null,
                    sw("experimentalSqliteStorage", "新存档使用新版格式", "默认开启。新版格式更快更省空间。旧版本 DSH Tavern 打不开新版存档。关闭后，新建存档使用原格式。用下一行的「全部转回」可恢复已有新版存档。", true),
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
    // Opening this workbench loads its settings even without an open game. The 舞台引擎 tab speaks the stage panel's
    // language (StageSection captions, one row per setting); the stage client draws the page (global-settings.js there).
    const stageGlobalSettingsOptions = {rpc, notifySettingsChanged, TavernModelSlotGroups, InlineRow, HelpTip, SpineRuntimeEntry, ForkModManagerEntry,
        StageSection: props => React.createElement(packUi.StageSection, props)};
    function TavernStageConfigTab() {
        const h = React.createElement;
        React.useEffect(() => galStageHold(), []);
        const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
        const Page = enabled && stageViews ? stageViews.GlobalSettings : null;
        return h("div", {className:"fork-tab-scroll"},
            h("div", {className:"ap-ui ap-stage dsh-session-settings dsh-stage-models", role:"region", "aria-label":"舞台引擎"},
                Page ? h(Page) : h(StageClientWait, {shape:"fields", label:"正在加载舞台引擎…"})));
    }
    return { TavernSettingsSection, TavernPluginsSettingsSection, TavernStageConfigTab, stageGlobalSettingsOptions };
}
