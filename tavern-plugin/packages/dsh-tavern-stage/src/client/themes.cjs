// Built-in stage dialogue themes, shared by the plugin's appearance and text settings.
const STAGE_THEMES = Object.freeze([
    ["classic", (globalThis.__dshTavernT?.("stageAssetPackCardUi.c0ca4b88") ?? "经典")], ["crt", (globalThis.__dshTavernT?.("stageAssetPackCardUi.b8e443f8") ?? "显像管")], ["aero", (globalThis.__dshTavernT?.("stageAssetPackCardUi.aa12b97f") ?? "千禧晴空")]
].map(row => Object.freeze(row)));
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {STAGE_THEMES};
