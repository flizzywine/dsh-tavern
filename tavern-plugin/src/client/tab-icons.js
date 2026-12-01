// give every Tavern sidebar tab a meaningful host icon
// (better-sidebar falls back to a generic cube otherwise).
const TAB_ICONS = {
    "dsh-tavern:status": ["IconGaugeOutlineRegular", "IconGaugeOutline16"],
    "dsh-tavern:conversation-settings": ["IconSettingsOutlineRegular", "IconSettingsOutline16"],
    "dsh-tavern:stage-config": ["IconSettingsOutlineRegular", "IconSettingsOutline16"],
    "dsh-tavern:user-profile": ["IconPersonalizationOutlineRegular", "IconPersonalizationOutline16"],
    "dsh-tavern:player-personas": ["IconPersonalizationOutlineRegular", "IconPersonalizationOutline16"],
    "dsh-tavern:cards": ["IconUserOutlineRegular", "IconUserOutline16"],
    "dsh-tavern:presets": ["IconAgentPresetOutlineRegular", "IconAgentPresetOutline16"],
    "dsh-tavern:system-prompts": ["IconCodeOutlineRegular", "IconCodeOutline16"],
    "dsh-tavern:resources": ["IconFolderOpenOutlineRegular", "IconFolderOpenOutline16"],
    "dsh-tavern:skills": ["IconSkillOutlineRegular", "IconSkillOutline16"],
    "dsh-tavern:card-scripts": ["IconCodeOutlineRegular", "IconCodeOutline16"]
};
// A tab glyph drawn here rather than borrowed from the host's set: the world book
// is an open book (the same path as the start page card in modules/sidebar-start.js),
// because the host only offers a database cylinder and the tab would read differently
// from the card, the top bar and the settings list that all open it.
const TAB_ICON_PATHS = {
    "dsh-tavern:worldbooks": 'M12 6.3C9.6 4.2 6 3.9 3.5 4.6v13c2.5-.7 6.1-.4 8.5 1.7 2.4-2.1 6-2.4 8.5-1.7v-13c-2.5-.7-6.1-.4-8.5 1.7zM12 6.3v13'
};
function tabPathIcon(path, size) {
    const px = size || 16;
    return React.createElement("svg", { viewBox: "0 0 24 24", width: px, height: px, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        React.createElement("path", { d: path }));
}
function registerTab(service, descriptor) {
    // 非编辑型侧栏标签页跨对话切换时不驻留隐藏 DOM，释放旧对话的 SidebarSessionView 与 Session retain。
    if (descriptor && descriptor.keepMounted === undefined) {
        descriptor = Object.assign({ keepMounted: false }, descriptor);
    }
    // the 人物卡库 tab's 「导入人物卡」 also takes card ZIPs, plus 「从网址导入卡」 (card-zip-entry.js).
    if (descriptor && descriptor.id === "dsh-tavern:cards" && typeof descriptor.component === "function" && typeof CardLibraryWithZip === "function") {
        const host = descriptor.component;
        descriptor = Object.assign({}, descriptor, { component: function (props) { return React.createElement(CardLibraryWithZip, { host: host, hostProps: props }); } });
    }
    const ownPath = descriptor && !descriptor.icon && TAB_ICON_PATHS[descriptor.id];
    if (ownPath) return service.registerTab(Object.assign({}, descriptor, { icon: function (size) { return tabPathIcon(ownPath, size); } }));
    const names = descriptor && !descriptor.icon && TAB_ICONS[descriptor.id];
    const Icon = names && DshUi && names.map(function (n) { return DshUi[n]; }).find(function (fn) { return typeof fn === "function"; });
    // better-sidebar takes `icon(size)`; a plain element only reaches the chip, and the
    // right sidebar's start page then falls back to a placeholder cube.
    return service.registerTab(Icon ? Object.assign({}, descriptor, { icon: function (size) { return React.createElement(Icon, { size: size || 16, width: size || 16, height: size || 16 }); } }) : descriptor);
}
