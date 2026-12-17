function createStageSettingsModule({React, rpc, notifySettingsChanged, TavernModelSlotGroups, InlineRow, HelpTip, StageSection, CubismCoreEntry, SpineRuntimeEntry, ForkModManagerEntry}) {
    // The 舞台引擎 tab (侧栏首页 › 舞台装置): what every game shares, in the stage panel's language like 舞台设置 and 本局设置 —
    // caption sections, one row per setting with its name on the left and its value on the right edge, one dashed line
    // between rows, explanations only in the 「?」. 对话气泡 / 舞台模式 have no row here: their only switch is the four-state one
    // of 舞台设置 › 基础设置.
    const h = React.createElement;
    const help = (label, text) => HelpTip && text ? h(HelpTip, {label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: label }) : (label + "说明"))}, text) : null;
    const FOLD = title => (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageGlobalSettings.296170ff", { p0: title }) : ("舞台引擎 › " + title));
    const rows = (...children) => h("div", {className:"dsh-session-rows"}, ...children);
    // 模型: every slot the stage registered — its own (导演模型, 智能判断) first, then each stage mod's (手机 › 通话模型) under a
    // plain subtitle with the mod's name (no section inside the section), drawn by the core's slot rows as panel rows
    // (inline). The core's own slots stay on 设置 › 默认模型.
    function StageModelSection() {
        const [state, setState] = React.useState({loading:true, busy:false, slots:[], settings:{}, catalog:[], scoringCatalog:[], error:""});
        React.useEffect(() => {
            let active = true;
            const refresh = () => rpc('getTavernSettings').then(result => {
                if (active) setState(current => ({...current, loading:false, slots:(result.modModelSlots || []).filter(slot=>slot.owner !== 'core'), settings:result.settings, catalog:result.modelCatalog || [], scoringCatalog:result.scoringCatalog || [], error:""}));
            }, error => { if (active) setState(current=>({...current, loading:false, error:String(error.message || error)})); });
            refresh();
            window.addEventListener('dsh-tavern-mods-changed', refresh);
            return () => { active = false; window.removeEventListener('dsh-tavern-mods-changed', refresh); };
        }, []);
        async function save(modModelSelection) {
            setState(current=>({...current,busy:true,error:""}));
            try {
                const result = await rpc('updateTavernSettings', {patch:{modModelSelection}});
                notifySettingsChanged();
                setState(current=>({...current,busy:false,settings:result.settings}));
            } catch(error) { setState(current=>({...current,busy:false,error:String(error.message || error)})); }
        }
        const common = {values:state.settings?.modModels, catalog:state.catalog, scoringCatalog:state.scoringCatalog, disabled:state.loading || state.busy, onChange:save};
        return h(StageSection, {title:(globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"), foldKey:FOLD((globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")), help:(globalThis.__dshTavernT?.("stageGlobalSettings.860ec7a0") ?? "这里的模型是新开游戏的默认值，正在玩的游戏在它的会话设置「模型」里改；每张卡怎么用舞台，在「舞台设置」里改。")},
            Array.from(Map.groupBy(state.slots, slot=>slot.modId), ([modId, slots]) => h(React.Fragment, {key:modId},
                modId === 'dsh.stage' ? null : h('p', {className:'dsh-stage-models-sub'}, slots[0].modName),
                rows(h(TavernModelSlotGroups, {...common, rowsOnly:true, inline:true, slots})))),
            state.error ? h('p', {className:'ap-alert', role:'alert'}, state.error) : null);
    }
    // 模组 › 模组管理: the manager's entry as a panel row (name (?) …… 3 个 ›).
    const ModRow = ({title, help: text, className, children}) => h(InlineRow, {label:title, help:help(title, text), className}, children);
    function TavernStageSettingsSection() {
        return h(React.Fragment, null,
            h(StageModelSection),
            // the optional runtimes, the same entries as the model previews.
            h(StageSection, {title:(globalThis.__dshTavernT?.("stageGlobalSettings.60b515ee") ?? "运行库"), foldKey:FOLD((globalThis.__dshTavernT?.("stageGlobalSettings.60b515ee") ?? "运行库"))}, h("div", {className:"fork-runtime-list"},
                CubismCoreEntry ? h(CubismCoreEntry, {request:rpc}) : null, SpineRuntimeEntry ? h(SpineRuntimeEntry, {request:rpc}) : null)),
            ForkModManagerEntry ? h(StageSection, {title:(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"), foldKey:FOLD((globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"))}, rows(h(ForkModManagerEntry, {Row:ModRow}))) : null);
    }
    return {TavernStageSettingsSection};
}
