// @include modules/tab-glyphs.js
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
    const ownIcon = descriptor && !descriptor.icon && TAB_ICON_NAMES[descriptor.id];
    const names = !ownIcon && descriptor && !descriptor.icon && TAB_ICONS[descriptor.id];
    const Icon = names && DshUi && (Array.isArray(names) ? names : [names]).map(function (n) { return DshUi[n]; }).find(function (fn) { return typeof fn === "function"; });
    // better-sidebar takes `icon(size)`; a plain element only reaches the chip, and the
    // right sidebar's start page then falls back to a placeholder cube.
    const withIcon = ownIcon
        ? Object.assign({}, descriptor, { icon: function (size) { return tabPathIcon(tavernModernUi.UI.iconPath(ownIcon), size); } })
        : (Icon ? Object.assign({}, descriptor, { icon: function (size) { return React.createElement(Icon, { size: size || 16, width: size || 16, height: size || 16 }); } }) : descriptor);
    const baseTitle = withIcon && typeof withIcon.title === "string" ? withIcon.title : null;
    const translateTitle = function () {
        if (!baseTitle) return baseTitle;
        return typeof tavernTranslateText === "function" ? tavernTranslateText(baseTitle) : baseTitle;
    };
    let currentTitle = translateTitle();
    function installTab(spec) {
        const dispose = service.registerTab(spec);
        if (typeof mobileEnabled === "undefined" || !mobileEnabled) return dispose;
        const remove = mobilePages.add(typeof spec.icon === "function"
            ? { ...spec, icon: ({ size }) => spec.icon(size) } : spec);
        return function () {
            remove();
            if (typeof dispose === "function") dispose();
        };
    }
    let disposeReg = installTab(baseTitle ? Object.assign({}, withIcon, { title: currentTitle }) : withIcon);
    if (!baseTitle || typeof subscribeTavernLocale !== "function") return disposeReg;
    let disposed = false;
    const unsubLocale = subscribeTavernLocale(function () {
        if (disposed) return;
        const nextTitle = translateTitle();
        if (nextTitle === currentTitle) return;
        currentTitle = nextTitle;
        if (typeof disposeReg === "function") { try { disposeReg(); } catch (_) {} }
        disposeReg = installTab(Object.assign({}, withIcon, { title: currentTitle }));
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
