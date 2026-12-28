// 设置 navigation glyphs for the sections the settings shell has no icon for. The shell picks a row's icon from a closed
// list of its own section ids and draws a gear for every other one, so 手机访问, 酒馆启动器, 语音后端, DSH Tavern, 配图 and
// 酒馆插件 all looked alike. Until `settings.section` carries an icon, one stylesheet swaps the gear of the ids below for
// their glyph. The shell lists the slot's entries sorted by `order` (a stable sort), so the stylesheet derives the same
// list from the same entries and addresses each row by its position; ids not listed here keep the shell's icon.
const SETTINGS_NAV_ICONS = {
    "pocket": "phone",
    "profile-bridge": "power",
    "tts": "wave",
    "dsh-local-voice": "chip",
    "dsh-tavern": "mug",
    "dsh-tavern-image": "imageSparkle",
    "dsh-tavern-stcontext": "layers",
    "dsh-tavern-plugins": "puzzle",
    "dsh-tavern-about": "info",
};
const SETTINGS_NAV_ROW = '[data-shortcut-modal="settings"] nav [class*="_navList"] > button';
function settingsSectionIds(entries) {
    return entries.map(entry => entry.options).sort((a, b) => (a.order || 0) - (b.order || 0)).map(row => row.id || "");
}
function settingsNavIconCss(entries) {
    const ids = settingsSectionIds(entries);
    return ids.map((id, index) => {
        const path = tavernModernUi?.UI?.iconPath(SETTINGS_NAV_ICONS[id]);
        if (!path) return "";
        const row = SETTINGS_NAV_ROW + ":nth-child(" + (index + 1) + ")";
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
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
    if (!doc || !doc.body || !doc.defaultView || typeof doc.querySelectorAll !== "function" || typeof attachDomSlidingIndicator !== "function") {
        return function () {};
    }
    const view = doc.defaultView;
    const Observer = view && view.MutationObserver;
    if (!Observer) return function () {};
    const lists = new Map();
    const listSelector = '[data-shortcut-modal="settings"] nav [class*="_navList"]';
    const activeSelector = 'button[aria-current="true"], button[aria-current="page"], button[aria-selected="true"], button[class*="_navCellActive"]';
    let frame = 0, pendingAnimate = false;

    function isIndicatorNode(node) {
        return Boolean(node && node.nodeType === 1 && typeof node.hasAttribute === "function" && node.hasAttribute("data-dsh-host-tab-indicator"));
    }
    function isOwnIndicatorMutation(records) {
        if (!records || !records.length) return false;
        for (const record of records) {
            if (record.type !== "childList") return false;
            const touched = [...(record.addedNodes || []), ...(record.removedNodes || [])];
            if (!touched.length || !touched.every(isIndicatorNode)) return false;
        }
        return true;
    }
    function apply() {
        const allowAnimate = pendingAnimate;
        pendingAnimate = false;
        frame = 0;
        for (const [list, entry] of Array.from(lists)) {
            if (list.isConnected) continue;
            entry.observer.disconnect();
            entry.indicator.dispose();
            lists.delete(list);
        }
        lists.forEach(function (entry) {
            entry.indicator.update(allowAnimate);
        });
    }
    function schedule(allowAnimate) {
        if (allowAnimate) pendingAnimate = true;
        if (frame) return;
        frame = view.requestAnimationFrame ? view.requestAnimationFrame(apply) : view.setTimeout(apply, 0);
    }
    function watch(list) {
        if (lists.has(list)) return;
        const indicator = attachDomSlidingIndicator(list, {
            doc: doc,
            view: view,
            variant: "pill",
            selector: activeSelector,
            watchTheme: true,
            getKey: function (btn) { return String(btn.textContent || "").trim() || btn; },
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
                if (optionsEl) triggerTransientEnter(optionsEl, "data-dsh-settings-pane-enter", { doc: doc, view: view });
            }
        });
        const observer = new Observer(function (records) {
            if (isOwnIndicatorMutation(records)) return;
            if (records.some(function (record) {
                return record.type === "childList" || record.attributeName === "aria-current" || record.attributeName === "aria-selected" || record.attributeName === "class";
            })) {
                schedule(true);
            }
        });
        observer.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "aria-selected", "class"] });
        lists.set(list, { observer: observer, indicator: indicator });
        schedule(false);
    }
    function discover() {
        for (const list of doc.querySelectorAll(listSelector)) watch(list);
        schedule(false);
    }
    const settingsModalSelector = '[data-shortcut-modal="settings"]';
    const ignoreSubtree = "[data-conversation-session], [data-chat-flow], [data-conversation-scroll], [data-sidebar-right-panel], [data-dsh-bottom-panel], [data-sidebar-drawer]";
    const bodyObserver = new Observer(function (records) {
        if (lists.size > 0) {
            for (const list of lists.keys()) {
                if (!list.isConnected) { schedule(false); break; }
            }
        }
        const checkedTargets = new Set();
        const ignoredTargets = new Set();
        for (let i = 0; i < records.length; i++) {
            const record = records[i];
            if (record.type !== "childList" || !record.addedNodes || !record.addedNodes.length) continue;
            const target = record.target;
            if (target && target.nodeType === 1) {
                if (ignoredTargets.has(target)) continue;
                if (!checkedTargets.has(target)) {
                    checkedTargets.add(target);
                    if (typeof target.closest === "function" && target.closest(ignoreSubtree)) {
                        ignoredTargets.add(target);
                        continue;
                    }
                }
            }
            const added = record.addedNodes;
            for (let j = 0; j < added.length; j++) {
                const node = added[j];
                if (!node || node.nodeType !== 1 || isIndicatorNode(node)) continue;
                if ((node.matches && node.matches(settingsModalSelector))
                    || (node.closest && node.closest(settingsModalSelector))
                    || (node.querySelector && node.querySelector(settingsModalSelector))) {
                    discover();
                    return;
                }
            }
        }
    });
    bodyObserver.observe(doc.body, { childList: true, subtree: true });
    discover();
    return function () {
        bodyObserver.disconnect();
        lists.forEach(function (entry) {
            entry.observer.disconnect();
            entry.indicator.dispose();
        });
        lists.clear();
        if (frame) {
            if (view.cancelAnimationFrame) view.cancelAnimationFrame(frame);
            else view.clearTimeout(frame);
            frame = 0;
        }
        pendingAnimate = false;
    };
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
