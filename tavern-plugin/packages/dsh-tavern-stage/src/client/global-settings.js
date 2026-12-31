function createStageSettingsModule({React, rpc, InlineRow, HelpTip, StageSection, CubismCoreEntry, SpineRuntimeEntry, ForkModManagerEntry}) {
    // The 舞台引擎 tab (侧栏首页 › 舞台装置): what every game shares, in the stage panel's language like 舞台设置 and 本局设置 —
    // caption sections, one row per setting with its name on the left and its value on the right edge, one dashed line
    // between rows, explanations only in the 「?」. 对话气泡 / 舞台模式 have no row here: their only switch is the four-state one
    // of 舞台设置 › 基础设置.
    const h = React.createElement;
    const help = (label, text) => HelpTip && text ? h(HelpTip, {label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b6f80951", { p0: label }) : (label + "说明"))}, text) : null;
    const FOLD = title => (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageGlobalSettings.296170ff", { p0: title }) : ("舞台引擎 › " + title));
    const rows = (...children) => h("div", {className:"dsh-session-rows"}, ...children);
    // 模组 › 模组管理: the manager's entry as a panel row (name (?) …… 3 个 ›).
    const ModRow = ({title, help: text, className, children}) => h(InlineRow, {label:title, help:help(title, text), className}, children);
    function TavernStageSettingsSection() {
        return h(React.Fragment, null,
            // the optional runtimes, the same entries as the model previews.
            h(StageSection, {title:(globalThis.__dshTavernT?.("stageGlobalSettings.60b515ee") ?? "运行库"), foldKey:FOLD((globalThis.__dshTavernT?.("stageGlobalSettings.60b515ee") ?? "运行库"))}, h("div", {className:"fork-runtime-list"},
                CubismCoreEntry ? h(CubismCoreEntry, {request:rpc}) : null, SpineRuntimeEntry ? h(SpineRuntimeEntry, {request:rpc}) : null)),
            ForkModManagerEntry ? h(StageSection, {title:(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"), foldKey:FOLD((globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"))}, rows(h(ForkModManagerEntry, {Row:ModRow}))) : null);
    }
    return {TavernStageSettingsSection};
}
