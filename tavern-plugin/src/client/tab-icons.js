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
// A tab glyph drawn here rather than borrowed from the host's set: the world book
// is an open book (the same path as the start page card in modules/sidebar-start.js),
// because the host only offers a database cylinder and the tab would read differently
// from the card, the top bar and the settings list that all open it.
const TAB_ICON_PATHS = {
    "dsh-tavern:transfer": "M3 9l5-5 5 5M8 4v13m3-2 5 5 5-5m-5 5V7",
    "dsh-tavern:worldbooks": 'M12 6.3C9.6 4.2 6 3.9 3.5 4.6v13c2.5-.7 6.1-.4 8.5 1.7 2.4-2.1 6-2.4 8.5-1.7v-13c-2.5-.7-6.1-.4-8.5 1.7zM12 6.3v13'
};
// 内置酒馆插件专属 24×24 线性图标（stroke="currentColor"，与侧栏起始页/签条/插件列表统一视觉语言）。
const BUILTIN_PLUGIN_ICON_PATHS = Object.freeze({
    // 剧情罗盘：经典双针罗盘
    "dsh-tavern-plot-compass": "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36zM12 12h.01",
    // 叙事阻尼器：机械减震活塞
    "dsh-tavern-narrative-damper": "M9 3h6M12 3v3M8.5 6h7l-7 3h7l-7 3h7M8 12v5.5a1.5 1.5 0 0 0 1.5 1.5h5a1.5 1.5 0 0 0 1.5-1.5V12M12 19v2M9 21h6",
    // 命运之骰：二十面骰 D20
    "dsh-tavern-fate-dice": "M12 2.5L20.2 7.25v9.5L12 21.5L3.8 16.75v-9.5zM12 7.5L16.3 15H7.7zM12 2.5v5M3.8 7.25L12 7.5M20.2 7.25L12 7.5M3.8 16.75L7.7 15M20.2 16.75L16.3 15M12 21.5L7.7 15M12 21.5L16.3 15",
    // 侧边导演：电影场记板
    "dsh-tavern-story-director": "M4 10.2h16v7.8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7.8zM4 10.2L3.4 7.5a1.5 1.5 0 0 1 1.2-1.8l13.2-2.6a1.5 1.5 0 0 1 1.8 1.2l.6 2.7L4 10.2zM8.3 5l1.3 4.1M13.5 4l1.3 4.1M10.4 13l4.2 2.1-4.2 2.1z",
    // 有声书：耳机 × 翻开书页
    "dsh-tavern-audiobook": "M3.5 13v-1a8.5 8.5 0 0 1 17 0v1M3.5 13.5a1.5 1.5 0 0 1 1.5-1.5h.5a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5zM17 13.5a1.5 1.5 0 0 1 1.5-1.5h.5a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 19 19h-.5a1.5 1.5 0 0 1-1.5-1.5zM12 14.3c-.9-.6-2-.8-2.9-.5v4.8c.9-.3 2-.1 2.9.5.9-.6 2-.8 2.9-.5v-4.8c-.9-.3-2-.1-2.9.5zM12 14.3v4.8",
    // 游玩成就：荣誉双耳奖杯
    "dsh-tavern-achievements": "M7.2 4h9.6v5a4.8 4.8 0 0 1-9.6 0V4zM7.2 5.8H4.8a1.5 1.5 0 0 0 0 3c0 1.4 1 2.2 2.4 2.4M16.8 5.8h2.4a1.5 1.5 0 0 1 0 3c0 1.4-1 2.2-2.4 2.4M12 13.8v4.2M8.5 20h7M9.5 18h5",
    // STcontext：上下文层叠栈
    "dsh-tavern-STcontext": "M12 3.5L3 8.2l9 4.7 9-4.7-9-4.7zM3 12.2l9 4.7 9-4.7M3 16.2l9 4.7 9-4.7",
    // 文风参考：羽毛蘸水笔
    "dsh-tavern-style-recall": "M20.2 3.8C15.8 3.6 11.4 5.9 9 10.2L6.6 17.4l7.2-2.4c4.3-2.4 6.6-6.8 6.4-11.2zM16.4 7.6L4 20M11.5 20h8.5",
    // 剧情配图：AI 星芒画框
    "dsh-tavern-image": "M12.5 4.5H5.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6.5M3.5 16.8l4.5-4.5a1.2 1.2 0 0 1 1.7 0l3.1 3.1 2-2a1.2 1.2 0 0 1 1.7 0l3 3M18.2 3l.82 2.18L21.2 6l-2.18.82L18.2 9l-.82-2.18L15.2 6l2.18-.82z",
    // 记忆簿：带书签的装订记事簿
    "dsh-tavern-memory-book": "M6 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5zM8.5 3.5v17M12.5 3.5v6.5l2-1.4 2 1.4V3.5",
    // 纸上剧场：信封与折纸
    "dsh-tavern-paper-theater": "M3 5h18v14H3z M3 6l9 7 9-7 M3 18l6-6m6 0 6 6"
});
// 特定子面板的细化图标（如剧情配图在侧栏注册的「角色历史」肖像叠影画框）。
const BUILTIN_PLUGIN_PANEL_ICON_PATHS = Object.freeze({
    // 常见扩展未提供图标时才使用，各自的其他面板仍采用原有回退。
    "dsh-runninghub:studio": "M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM10 8.5l5.5 3.5-5.5 3.5z",
    "dsh-tavern-map:map": "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15",
    "dsh-tavern-rewrite:rewrite": "M4 16L16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4M13 20h8",
    "dsh-tavern-worldbook-panel:worldbooks": "M4 18V6a3 3 0 0 1 3-3h11v13H7a2.5 2.5 0 0 0 0 5h12M17 16v5M11 6v7M7.5 9.5h7",
    "dsh-tavern-desktop-pet:pet": "M3 13L4 4l6 4h4l6-4 1 9c.5 5-3 8-9 8s-9.5-3-9-8zM8 13v1m8-1v1m-5 2h2",
    "dsh-tavern-image:character-history": "M5.5 3.8h11a2 2 0 0 1 2 2v10.8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V5.8a2 2 0 0 1 2-2zM7.8 21.2h10.4a2.4 2.4 0 0 0 2.4-2.4V8.4M11 7.6a2.3 2.3 0 1 0 0 4.6a2.3 2.3 0 1 0 0-4.6M7 18.4a4.2 4.2 0 0 1 8 0"
});
// 旧包名别名映射，确保历史副本也能匹配对应内置图标。
const BUILTIN_PLUGIN_ICON_ALIASES = Object.freeze({
    "dsh-tavern-adventure-medal": "dsh-tavern-achievements",
    "dsh-tavern-comfy": "dsh-tavern-image"
});
// 非内置插件在插件管理列表中的通用拼图图标。
const GENERIC_PLUGIN_ICON_PATH = "M5 7h3.5a2 2 0 1 1 4 0H16v3.5a2 2 0 1 1 0 4V18h-3.5a2 2 0 1 0-4 0H5v-3.5a2 2 0 1 0 0-4z";
function builtinPluginIconPath(pluginName, panelId) {
    const raw = String(pluginName || "").trim();
    if (!raw) return "";
    const canonical = BUILTIN_PLUGIN_ICON_ALIASES[raw] || raw;
    const panel = String(panelId || "").trim();
    if (panel && BUILTIN_PLUGIN_PANEL_ICON_PATHS[canonical + ":" + panel]) {
        return BUILTIN_PLUGIN_PANEL_ICON_PATHS[canonical + ":" + panel];
    }
    return BUILTIN_PLUGIN_ICON_PATHS[canonical] || "";
}
function pluginTabIconPath(tabId) {
    const text = String(tabId || "");
    if (!text.startsWith("tavern-plugin:")) return "";
    const rest = text.slice("tavern-plugin:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0) return "";
    return builtinPluginIconPath(rest.slice(0, sep), rest.slice(sep + 1));
}
function tabPathIcon(path, size) {
    const px = size || 16;
    return React.createElement("svg", { viewBox: "0 0 24 24", width: px, height: px, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
        React.createElement("path", { d: path }));
}
function renderPluginGlyph(pluginName, size, panelId) {
    const path = builtinPluginIconPath(pluginName, panelId);
    if (path) return tabPathIcon(path, size || 18);
    return tabPathIcon(GENERIC_PLUGIN_ICON_PATH, size || 18);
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
    const names = !ownPath && descriptor && !descriptor.icon && TAB_ICONS[descriptor.id];
    const Icon = names && DshUi && (Array.isArray(names) ? names : [names]).map(function (n) { return DshUi[n]; }).find(function (fn) { return typeof fn === "function"; });
    // better-sidebar takes `icon(size)`; a plain element only reaches the chip, and the
    // right sidebar's start page then falls back to a placeholder cube.
    const withIcon = ownPath
        ? Object.assign({}, descriptor, { icon: function (size) { return tabPathIcon(ownPath, size); } })
        : (Icon ? Object.assign({}, descriptor, { icon: function (size) { return React.createElement(Icon, { size: size || 16, width: size || 16, height: size || 16 }); } }) : descriptor);
    const baseTitle = withIcon && typeof withIcon.title === "string" ? withIcon.title : null;
    const translateTitle = function () {
        if (!baseTitle) return baseTitle;
        return typeof tavernTranslateText === "function" ? tavernTranslateText(baseTitle) : baseTitle;
    };
    let currentTitle = translateTitle();
    let disposeReg = service.registerTab(baseTitle ? Object.assign({}, withIcon, { title: currentTitle }) : withIcon);
    if (!baseTitle || typeof subscribeTavernLocale !== "function") return disposeReg;
    let disposed = false;
    const unsubLocale = subscribeTavernLocale(function () {
        if (disposed) return;
        const nextTitle = translateTitle();
        if (nextTitle === currentTitle) return;
        currentTitle = nextTitle;
        if (typeof disposeReg === "function") { try { disposeReg(); } catch (_) {} }
        disposeReg = service.registerTab(Object.assign({}, withIcon, { title: currentTitle }));
        if (withIcon.id && typeof service.getSnapshot === "function" && typeof service.updateTab === "function") {
            try {
                const snap = service.getSnapshot();
                const updateNode = function (node) {
                    if (!node) return;
                    if (node.kind === "split") {
                        for (const child of node.children || []) updateNode(child);
                        return;
                    }
                    for (const tab of node.tabs || []) {
                        if (tab && tab.type === withIcon.id && tab.title !== currentTitle) {
                            service.updateTab(tab.id, { title: currentTitle });
                        }
                    }
                };
                if (snap && snap.state) {
                    const panes = snap.state.panes ? Object.values(snap.state.panes) : [];
                    for (const pane of panes) updateNode(pane);
                    updateNode(snap.state.splits);
                    updateNode(snap.state.bottomSplits);
                }
            } catch (_) {}
        }
    });
    return function () {
        disposed = true;
        try { unsubLocale(); } catch (_) {}
        if (typeof disposeReg === "function") { try { disposeReg(); } catch (_) {} }
    };
}
