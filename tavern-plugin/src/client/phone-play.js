// on a phone
// (TAVERN_PHONE_PANEL_QUERY, ≤767px) in a play session with the debug view off, the top bar keeps fullscreen and reading beside the shortcuts, and
// the composer is ＋ · input · send. Everything moved keeps its one implementation and is reached from there:
// ⋯ → 酒馆状态 / 舞台 / BGM / 导出… and a last row with the model and context controls (dsh-tavern-ui fills the
// `tavern.play.readout` slot with the composer's own ModelControl and ComposerMetrics);
// ＋ → the composer's round actions (候选项, Guide, 压缩上下文, 停止后台), 附件 (the host composer's file input) and, when
// the latest player input can be edited, 编辑上一条输入 (that bubble's own edit button; the action rows stay hidden).
// While a phone play session is mounted <html> carries `dsh-fork-phone-play`; theme.css 「phone play」 hides the moved
// chrome only under it, so card sessions, the desktop and the debug view look as before.
const PHONE_PLAY_CLASS = "dsh-fork-phone-play";
function phoneModQuery() { return typeof window !== "undefined" && window.matchMedia ? window.matchMedia(TAVERN_PHONE_PANEL_QUERY) : null; }
function usePhoneWidth() {
    return React.useSyncExternalStore(function (listener) {
        const query = phoneModQuery();
        if (!query) return function () {};
        query.addEventListener("change", listener);
        return function () { query.removeEventListener("change", listener); };
    }, function () { const query = phoneModQuery(); return Boolean(query && query.matches); }, function () { return false; });
}
// Play mode with the debug view off (the same test as the play-only host chrome), at phone width.
function usePhonePlay(sessionId, sessions) {
    const owner = sessions && sessions.subagentAddress(sessionId)?.parentSessionId || sessionId;
    const play = isPlayMode(useTavernSessionMode(owner));
    const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
    const phone = usePhoneWidth();
    return play && phone && preferences?.debugViewEnabled !== true;
}
let phoneModPlayHolds = 0;
function holdPhonePlayClass() {
    if (phoneModPlayHolds++ === 0) document.documentElement.classList.add(PHONE_PLAY_CLASS);
    return function () { if (--phoneModPlayHolds === 0) document.documentElement.classList.remove(PHONE_PLAY_CLASS); };
}

const PHONE_ICONS = Object.freeze({
    status: "M4 4h16v16H4zM15 4v16",
    reader: "M2 14l2-8q.5-2 2.5-2M22 14l-2-8q-.5-2-2.5-2M10 15a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm12 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM10 14q2-2 4 0",
    fullscreen: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    exitFullscreen: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5",
    export: "M12 4v11M7 10l5 5 5-5M5 20h14",
    back: "M15 6l-6 6 6 6",
    edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
    plus: "M12 5v14M5 12h14",
    attach: "M21 11.5 12.6 19.9a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8",
    settings: "M12 15a3 3 0 1 0 0-6a3 3 0 1 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
});
function phoneModIcon(name, size) {
    const h = React.createElement;
    return h("svg", { width: size || 18, height: size || 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d: PHONE_ICONS[name] }));
}
function phoneModFullscreenOn() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement || document.documentElement.classList.contains("dsh-tavern-play-fullscreen"));
}
// 检查顶栏里是否已直接显示某个入口，避免 ⋯ 菜单与顶栏重复列出同一动作。
function phoneModHeaderControlVisible(header, selector, excludeNode) {
    if (!header || typeof header.querySelectorAll !== "function") return false;
    const nodes = header.querySelectorAll(selector);
    const hasStyle = typeof window !== "undefined" && typeof window.getComputedStyle === "function";
    const headerRect = typeof header.getBoundingClientRect === "function" ? header.getBoundingClientRect() : null;
    const hasLayout = Boolean(headerRect && headerRect.width > 0);
    for (const node of nodes) {
        if (excludeNode && excludeNode.contains(node)) continue;
        if (node.hidden) continue;
        if (hasStyle) {
            let hidden = false;
            for (let cur = node; cur && cur !== header.parentElement; cur = cur.parentElement) {
                const style = window.getComputedStyle(cur);
                if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) {
                    hidden = true;
                    break;
                }
            }
            if (hidden) continue;
        }
        if (hasLayout && typeof node.getBoundingClientRect === "function") {
            const rect = node.getBoundingClientRect();
            if (rect.width <= 0 && rect.height <= 0) continue;
        }
        return true;
    }
    return false;
}
function phoneModInspectHeader(menuRoot) {
    const header = menuRoot && typeof menuRoot.closest === "function" ? menuRoot.closest("header") : null;
    if (!header) {
        return { status: false, fullscreen: false, galStage: false, cardStage: false, bgm: false, pluginTools: false };
    }
    return {
        status: phoneModHeaderControlVisible(header, '[data-conversation-header-corner] button, [data-mobile-nav="files"], [data-header-item="dsh-tavern:status"]:not(.is-folded) button', menuRoot),
        fullscreen: phoneModHeaderControlVisible(header, ".dsh-tavern-play-fullscreen", menuRoot),
        galStage: phoneModHeaderControlVisible(header, ".fork-gal-toggle", menuRoot),
        cardStage: phoneModHeaderControlVisible(header, ".dsh-card-stage-toggle", menuRoot),
        bgm: phoneModHeaderControlVisible(header, ".fork-bgm-chip", menuRoot),
        pluginTools: phoneModHeaderControlVisible(header, '[data-slot-item="dsh-fork-plugin-header-tools"] button', menuRoot)
    };
}
// 过滤并按 id 去重并入 ⋯ 的折叠快捷入口：绝不与顶栏可见按钮或内置项重复。
function phoneModFilterMergedShortcuts(shortcuts, options) {
    const list = Array.isArray(shortcuts) ? shortcuts : [];
    const opts = options || {};
    const visibleIds = new Set(Array.isArray(opts.visibleHeaderIds) ? opts.visibleHeaderIds : []);
    const excludeStatus = opts.excludeStatus === true;
    const seen = new Set();
    const result = [];
    for (const item of list) {
        if (!item || !item.id) continue;
        const id = String(item.id);
        if (id === "header:export") continue;
        if (excludeStatus && id === "dsh-tavern:status") continue;
        if (visibleIds.has(id) || seen.has(id)) continue;
        seen.add(id);
        result.push(item);
    }
    return result;
}
// Arrow keys move between the items of an open phone menu (Esc is handled by its owner).
function phoneModMenuKeys(event) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll("button:not(:disabled)")).filter(function (node) { return node.offsetParent !== null; });
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
}

// 手机游玩态下唯一的 ⋯ 菜单：按顶栏当前实际可见状态动态去重（顶栏已有 [|] / [ ] / 舞台 / BGM 时不再重复列出），
// 随后分组展示被折叠的自定义快捷页面、顶栏设置…，以及底部 readout 行。
function PhonePlayMoreItems(props) {
    const h = React.createElement;
    const live = useLiveTavernView(props.sessionId), stage = live && live.view && live.view.stage && live.view.stage.stage === true;
    const [view, setView] = React.useState("main");
    React.useEffect(function () { if (!props.open) setView("main"); }, [props.open]);
    if (view === "export") return h(React.Fragment, null,
        h("button", { type: "button", role: "menuitem", className: "fork-phone-menu-back", "data-keep-open": "", onClick: function () { setView("main"); } }, phoneModIcon("back", 16), (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
        props.exportItems);
    const full = phoneModFullscreenOn();
    const headerVisible = props.headerVisible || {};
    const statusOnBar = Boolean(headerVisible.status || (Array.isArray(props.visibleHeaderIds) && props.visibleHeaderIds.includes("dsh-tavern:status")));
    // 酒馆状态：顶栏已有右侧栏入口 [|] 或状态快捷按钮时不列出；否则在上方只列一次，折叠区始终排除它以防重复。
    const mergedShortcuts = phoneModFilterMergedShortcuts(props.mergedShortcuts, {
        visibleHeaderIds: props.visibleHeaderIds,
        excludeStatus: true
    });
    return h(React.Fragment, null,
        !statusOnBar ? h("button", { type: "button", role: "menuitem", "data-fork-phone-item": "status", onClick: function () { props.openStatus(); } }, phoneModIcon("status"), (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态")) : null,
        // 舞台、卡片舞台、BGM 与插件顶栏工具：仅在顶栏未显示时作为菜单行展示。
        stage && !headerVisible.galStage ? tavernStageBoundary((globalThis.__dshTavernT?.("common.a0bb5df1") ?? "舞台按钮"), h(GalStageToggle, { key: "stage:" + props.sessionId, sessionId: props.sessionId })) : null,
        !headerVisible.cardStage ? h(CardStageToggle, { sessionId: props.sessionId }) : null,
        stage && props.showBgm !== false && !headerVisible.bgm ? tavernStageBoundary((globalThis.__dshTavernT?.("common.d77bcb52") ?? "背景音乐"), h(BgmChat, { key: "bgm:" + props.sessionId, sessionId: props.sessionId, menu: true })) : null,
        !headerVisible.pluginTools ? h(TavernPluginHeaderTools, { sessionId: props.sessionId, menu: true }) : null,
        !headerVisible.fullscreen ? h("button", { type: "button", role: "menuitem", "data-fork-phone-item": "fullscreen", onClick: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-play-chrome", { detail: "toggle" })); } },
            phoneModIcon(full ? "exitFullscreen" : "fullscreen"), full ? (globalThis.__dshTavernT?.("common.a170c537") ?? "退出全屏") : (globalThis.__dshTavernT?.("common.93c44f6b") ?? "全屏")) : null,
        h("button", { type: "button", role: "menuitem", "data-fork-phone-item": "export", "data-keep-open": "", "aria-haspopup": "menu", onClick: function () { setView("export"); } }, phoneModIcon("export"), (globalThis.__dshTavernT?.("common.aa093cf6") ?? "导出…")),
        props.extraItems,
        mergedShortcuts.length ? h(React.Fragment, null,
            h("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
            mergedShortcuts.map(function (entry) {
                return h("button", {
                    key: "shortcut:" + entry.id,
                    type: "button",
                    role: "menuitem",
                    "data-fork-phone-shortcut": entry.id,
                    onClick: function () { if (typeof props.onActivateShortcut === "function") props.onActivateShortcut(entry.id); }
                }, typeof tavernStartIcon === "function" ? tavernStartIcon(entry.id, entry.entry, 18) : null, entry.label);
            })) : null,
        typeof props.onOpenHeaderSettings === "function" ? h(React.Fragment, null,
            h("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
            h("button", {
                type: "button",
                role: "menuitem",
                "data-fork-phone-item": "header-settings",
                onClick: function () { props.onOpenHeaderSettings(); }
            }, phoneModIcon("settings"), (globalThis.__dshTavernT?.("conversationHeader.8e071bf4") ?? "顶栏设置…"))) : null,
        h(PhoneReadoutRow, { renderSlot: props.renderSlot }));
}
// The last row of ⋯ at phone width: the composer's model and context controls (the slot tavern.play.readout, filled by a UI plugin).
function PhoneReadoutRow(props) {
    const h = React.createElement;
    const readout = props.renderSlot ? props.renderSlot("tavern.play.readout", {}) : null;
    return readout ? h(React.Fragment, null,
        h("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
        h("div", { className: "fork-phone-readout", "data-keep-open": "" }, readout)) : null;
}
