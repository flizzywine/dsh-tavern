// Match the settings shell's stable section order in both host row layouts.
// The section id is independent of locale, section title and dialog lifetime.
const SETTINGS_NAV_ICONS = {
    // 外观
    "dream-skin": "M8 1.5a6.5 6.5 0 1 0 0 13c1.1 0 1.5-1.2.8-1.95a1.25 1.25 0 0 1 .9-2.12H11A3.5 3.5 0 0 0 14.5 7 6.2 6.2 0 0 0 8 1.5zM4.35 8.25h.1M5.65 5.15h.1M8.9 4.4H9M11.6 7h.1",
    // 手机访问: a phone.
    "pocket": "M5 1.75h6a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V2.75a1 1 0 0 1 1-1zM7 12.25h2",
    // 酒馆启动器: power — it installs, starts and switches the tavern.
    "profile-bridge": "M8 1.75v5.5M4.6 3.75a5.25 5.25 0 1 0 6.8 0",
    // 语音后端: a waveform (the voice plugin's own tab glyph).
    "tts": "M2.5 6.5v3M5.25 4.5v7M8 2.5v11M10.75 5v6M13.5 6.5v3",
    // 本地模型: a chip — models that run on this computer.
    "dsh-local-voice": "M5 4h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM6.5 1.75V4M9.5 1.75V4M6.5 12v2.25M9.5 12v2.25M1.75 6.5H4M1.75 9.5H4M12 6.5h2.25M12 9.5h2.25",
    // DSH Tavern: a mug.
    "dsh-tavern": "M2.75 4.5h7.5v8a1.25 1.25 0 0 1-1.25 1.25h-5A1.25 1.25 0 0 1 2.75 12.5zM10.25 6.5h1.25a1.5 1.5 0 0 1 1.5 1.5v1a1.5 1.5 0 0 1-1.5 1.5h-1.25M5.25 7.25v4M7.75 7.25v4M2.75 4.5a1.75 1.75 0 0 1 2.5-2.1 2 2 0 0 1 3.4-.15 1.75 1.75 0 0 1 1.6 2.25",
    // 配图: AI 星芒画框（与内置插件图标一致）.
    "dsh-tavern-image": "M8.33 3H3.67a1.33 1.33 0 0 0-1.34 1.33v8a1.33 1.33 0 0 0 1.34 1.34h8a1.33 1.33 0 0 0 1.33-1.34V8M2.33 11.2l3-3a.8.8 0 0 1 1.14 0l2.06 2.06 1.34-1.33a.8.8 0 0 1 1.13 0l2 2M12.13 2l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z",
    // STcontext（旧版仍挂载在设置导航时复用上下文层叠栈图标）.
    "dsh-tavern-stcontext": "M8 2.33L2 5.47l6 3.13 6-3.13-6-3.14zM2 8.13l6 3.14 6-3.14M2 10.8l6 3.13 6-3.13",
    // 酒馆插件: a puzzle piece.
    "dsh-tavern-plugins": "M3.1 4.4h2.75a1.6 1.6 0 1 1 3.2 0h2.8v2.8a1.6 1.6 0 1 1 0 3.2v2.75h-2.8a1.6 1.6 0 1 0-3.2 0H3.1v-2.75a1.6 1.6 0 1 0 0-3.2z",
    // 关于: info circle.
    "dsh-tavern-about": "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 7.2v3.6M8 5.1h.01"
};
const SETTINGS_NAV_ROW = '[data-shortcut-modal="settings"] nav [class*="_navList"] > button';
function settingsSectionIds(entries) {
    return entries.map(entry => entry.options).sort((a, b) => (a.order || 0) - (b.order || 0)).map(row => row.id || "");
}
function settingsNavIconCss(entries) {
    const ids = settingsSectionIds(entries);
    return ids.map((id, index) => {
        const path = SETTINGS_NAV_ICONS[id];
        if (!path) return "";
        const row = SETTINGS_NAV_ROW + ":nth-child(" + (index + 1) + ")";
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
        const mask = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '") center / 16px 16px no-repeat';
        return row + ' > :is(svg, [class*="_navIcon"]):first-child { display: none; }\n'
            + row + "::before { content: \"\"; flex: none; width: 16px; height: 16px; background: currentColor; -webkit-mask: " + mask + "; mask: " + mask + "; }\n";
    }).join("");
}
function isOpaqueSettingsNavBg(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw || raw === "transparent" || raw === "rgba(0, 0, 0, 0)") return false;
    const rgba = /^rgba?\(([^)]+)\)$/.exec(raw);
    if (rgba) {
        const parts = rgba[1].split(/[,\s/]+/).filter(Boolean);
        if (parts.length >= 4) return parseFloat(parts[3]) > 0.01;
    }
    return true;
}

function installSettingsNavMotion(doc) {
    return watchHostTabRows(doc, {
        selector: '[data-shortcut-modal="settings"] nav [class*="_navList"]',
        attributes: ["aria-current", "aria-selected", "class"],
        ignoreSessions: true,
        indicator: list => ({
            variant: "pill",
            selector: 'button[aria-current="true"], button[aria-current="page"], button[aria-selected="true"], button[class*="_navCellActive"]',
            watchTheme: true,
            resolveStyle: function (target, _container, win) {
                const cs = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(target) : null;
                const radius = cs && cs.borderRadius && cs.borderRadius !== "0px" ? cs.borderRadius : "10px";
                const bg = cs ? String(cs.backgroundColor || "") : "";
                const shadow = cs && cs.boxShadow && cs.boxShadow !== "none" ? cs.boxShadow : "";
                if (isOpaqueSettingsNavBg(bg)) {
                    return { variant: "pill", bg: bg, radius: radius, shadow: shadow };
                }
                return { variant: "pill", radius: radius, shadow: shadow };
            },
            onActiveChange: function () {
                if (typeof triggerTransientEnter !== "function" || typeof list.closest !== "function") return;
                const modal = list.closest('[data-shortcut-modal="settings"]');
                const optionsEl = modal && typeof modal.querySelector === "function" ? modal.querySelector('[class*="_options"]') : null;
                if (optionsEl) triggerTransientEnter(optionsEl, "data-dsh-settings-pane-enter", { doc, view: doc.defaultView });
            }
        })
    });
}

function installSettingsNavIcons(slots, doc) {
    const style = doc.createElement("style");
    style.dataset.plugin = "dsh-tavern-plugin";
    style.dataset.pluginCss = "dsh-tavern-plugin/settings-nav-icons.css";
    doc.head.appendChild(style);
    const sync = () => { style.textContent = settingsNavIconCss(slots.entries("settings.section")); };
    sync();
    const off = slots.subscribe("settings.section", sync);
    const offMotion = installSettingsNavMotion(doc);
    return () => { offMotion(); off(); style.remove(); };
}
