// give every Tavern sidebar tab a meaningful host icon
// (better-sidebar falls back to a generic cube otherwise).
const TAB_ICONS = {
    "dsh-tavern:status": ["IconGaugeOutlineRegular", "IconGaugeOutline16"],
    "dsh-tavern:conversation-settings": ["IconSettingsOutlineRegular", "IconSettingsOutline16"],
    "dsh-tavern:stage-config": ["IconSettingsOutlineRegular", "IconSettingsOutline16"],
    "dsh-tavern:player-personas": ["IconPersonalizationOutlineRegular", "IconPersonalizationOutline16"],
    "dsh-tavern:cards": ["IconUserOutlineRegular", "IconUserOutline16"],
    "dsh-tavern:presets": ["IconAgentPresetOutlineRegular", "IconAgentPresetOutline16"],
    "dsh-tavern:system-prompts": ["IconCodeOutlineRegular", "IconCodeOutline16"],
    "dsh-tavern:resources": ["IconFolderOpenOutlineRegular", "IconFolderOpenOutline16"],
    "dsh-tavern:attachment-preview": ["IconDocumentOutlineRegular", "IconFolderOpenOutlineRegular", "IconFolderOpenOutline16"],
    "dsh-tavern:skills": ["IconSkillOutlineRegular", "IconSkillOutline16"],
    "dsh-tavern:card-scripts": ["IconCodeOutlineRegular", "IconCodeOutline16"]
};
// Host callbacks require SVG paths. Keep only semantic names in the tab registry.
const TAB_ICON_NAMES = { "dsh-tavern:worldbooks": "bookOpen" };
const BUILTIN_PLUGIN_ICONS = {
    "dsh-tavern-plot-compass": "compass",
    "dsh-tavern-narrative-damper": "damper",
    "dsh-tavern-fate-dice": "diceD20",
    "dsh-tavern-pure-writer": "feather",
    "dsh-tavern-story-director": "clapperboard",
    "dsh-tavern-audiobook": "audiobook",
    "dsh-tavern-achievements": "trophy",
    "dsh-tavern-STcontext": "layers",
    "dsh-tavern-style-recall": "feather",
    "dsh-tavern-image": "imageSparkle",
    "dsh-tavern-memory-book": "journal",
};
const BUILTIN_PLUGIN_PANEL_ICONS = {
    "dsh-tavern-image:character-history": "portraitStack",
};
// 旧包名别名映射，确保历史副本也能匹配对应内置图标。
const BUILTIN_PLUGIN_ICON_ALIASES = Object.freeze({
    "dsh-tavern-adventure-medal": "dsh-tavern-achievements",
    "dsh-tavern-comfy": "dsh-tavern-image"
});
function builtinPluginIconPath(pluginName, panelId) {
    const raw = String(pluginName || "").trim();
    if (!raw) return "";
    const canonical = BUILTIN_PLUGIN_ICON_ALIASES[raw] || raw;
    const panel = String(panelId || "").trim();
    const name = BUILTIN_PLUGIN_PANEL_ICONS[canonical + ":" + panel] || BUILTIN_PLUGIN_ICONS[canonical];
    return name ? tavernModernUi.UI.iconPath(name) || "" : "";
}
function pluginTabIconPath(tabId) {
    const text = String(tabId || "");
    if (!text.startsWith("tavern-plugin:")) return "";
    const rest = text.slice("tavern-plugin:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0) return "";
    return builtinPluginIconPath(rest.slice(0, sep), rest.slice(sep + 1));
}
function tabPathIcon(path, size, custom = false) {
    const px = size || 16;
    return React.createElement("svg", { viewBox: custom ? "0 0 24 24" : "0 0 16 16", width: px, height: px, fill: "none", stroke: "currentColor", strokeWidth: custom ? 1.8 : 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        React.createElement("path", { d: path }));
}
function renderPluginGlyph(pluginName, size, panelId) {
    const path = builtinPluginIconPath(pluginName, panelId);
    if (path) return tabPathIcon(path, size || 18);
    return tabPathIcon(tavernModernUi.UI.iconPath("puzzle"), size || 18);
}
