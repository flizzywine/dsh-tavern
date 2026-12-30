function tavernBgmHeaderTool() {
    return { id: "header:bgm", label: "BGM", icon: ({ size }) => React.createElement(Icon, { name: "music", size }) };
}

function saveTavernHeader(next, saved, mobile) {
    const items = mobile ? mergeMobileHeaderItems(saved, next.items) : next.items;
    // An explicit opt-out is distinct from a legacy list without a music preference.
    const hideBgm = !items.includes("header:bgm") && saved.some(id => id === "header:bgm" || id === "header:bgm-off");
    return displayPreferences.save({ headerItems: { display: next.display, items: hideBgm ? [...items, "header:bgm-off"] : items } });
}

function tavernDesktopHeaderTools() {
    return [
        { id: "header:stage", label: (globalThis.__dshTavernT?.("stageViews.9056a684") ?? "进入舞台"), icon: ({ size }) => React.createElement(Icon, { name: "stage", size }) },
        { id: "header:sidebar", label: (globalThis.__dshTavernT?.("conversationHeader.openSidebar") ?? "打开右侧栏") }
    ];
}

function desktopHeaderItem(id) {
    return id === "header:stage" || id === "header:sidebar";
}

// Mobile edits must not remove desktop shortcuts from the shared preference.
function mergeMobileHeaderItems(saved, next) {
    const result = next.slice();
    saved.forEach((id, index) => { if (desktopHeaderItem(id)) result.splice(index, 0, id); });
    return result;
}

// Owns header interaction state and releases its observers/listeners on unmount.
function createTavernHeaderFeature({ StatusAction, ExportAction, openPage, openWorldbooks }) {
        function tavernHeaderMenuButton(h, label, iconPath, disabled, onClick) {
            return h("button", { type: "button", role: "menuitem", disabled: disabled, onClick: onClick },
                h("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d: iconPath })),
                label);
        }

        const TAVERN_HEADER_GEAR_PATH = "M12 15a3 3 0 1 0 0-6a3 3 0 1 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";

        // Width the shortcuts may use, read from the whole title row so it does
        // not depend on how many buttons are folded right now: the row, minus the
        // host's own buttons, minus a minimum share kept for the session title.
        function tavernHeaderAvailableWidth(node) {
            const row = node.closest("[class*=\"_titleRow\"]");
            if (!row) return node.clientWidth;
            const px = value => parseFloat(value) || 0;
            const rowStyle = window.getComputedStyle(row);
            let free = row.clientWidth - px(rowStyle.paddingLeft) - px(rowStyle.paddingRight);
            const children = Array.from(row.children).filter(child => window.getComputedStyle(child).display !== "none");
            free -= px(rowStyle.columnGap) * Math.max(0, children.length - 1);
            for (const child of children) {
                const style = window.getComputedStyle(child);
                free -= px(style.marginLeft) + px(style.marginRight);
                if (child.contains(node)) { free -= Math.max(0, child.offsetWidth - node.offsetWidth); continue; }
                if (/_titleCluster/.test(String(child.className))) {
                    // Everything in the cluster except the crumbs stays; the crumbs keep a minimum.
                    const parts = Array.from(child.children).filter(part => window.getComputedStyle(part).display !== "none");
                    free -= px(style.columnGap) * Math.max(0, parts.length - 1);
                    for (const part of parts) if (!/_crumbs/.test(String(part.className))) free -= part.offsetWidth;
                    free -= Math.min(160, row.clientWidth * 0.3);
                    continue;
                }
                free -= child.offsetWidth;
            }
            return Math.max(0, free);
        }

        // 手机顶栏里除自定义快捷入口以外、动态出现的同行占用（如开启舞台后新增的舞台/BGM 按钮，
        // 或宿主动作组里多出的模式/状态 chip）。两项都不随快捷入口的折叠数量变化，不会来回抖动。
        function tavernHeaderMobileExtraWidth(row, node) {
            if (!row || !node) return 0;
            // 全屏和阅读在快捷列表之外，先扣除整组实际宽度及其与列表的间距。
            const pinned = node.querySelector(".dsh-tavern-reading-actions");
            let extra = pinned ? pinned.offsetWidth + (parseFloat(window.getComputedStyle(node).columnGap) || 0) : 0;
            const utilities = node.closest("[class*=\"_headerUtilities\"]");
            if (utilities) {
                const siblings = utilities.querySelectorAll(".fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle, [data-session-panel-toggle]");
                for (const el of siblings) {
                    if (node.contains(el)) continue;
                    if (el.offsetWidth > 0) extra += el.offsetWidth;
                }
            }
            const actions = row.querySelector("[class*=\"_headerActions\"]");
            if (actions) {
                const actionWidth = Math.max(actions.scrollWidth || 0, actions.offsetWidth || 0);
                // 标题区的基础预算已包含一颗宿主按钮，额外的 chip 另计。
                if (actionWidth > 44) extra += actionWidth - 44;
            }
            return extra;
        }

        // The 顶栏设置 entry in the ⋯ and right-click menus: the settings page's own
        // editor in a dialog, so it works without a host route to the settings page.
        function TavernHeaderSettingsDialog(props) {
            const h = React.createElement;
            React.useEffect(function () {
                function key(event) { if (event.key === "Escape") props.onClose(); }
                document.addEventListener("keydown", key);
                return function () { document.removeEventListener("keydown", key); };
            }, [props.onClose]);
            return require("react-dom").createPortal(h("div", { className: "dsh-tavern-header-dialog-backdrop", onPointerDown: function (event) { if (event.target === event.currentTarget) props.onClose(); } },
                h("div", { className: "dsh-tavern-header-dialog dsh-tavern-global-settings", role: "dialog", "aria-modal": "true", "aria-label": (globalThis.__dshTavernT?.("conversationHeader.bf9ec4de") ?? "顶栏设置") },
                    h("div", { className: "dsh-tavern-header-dialog-head" },
                        h("strong", null, (globalThis.__dshTavernT?.("conversationHeader.bf9ec4de") ?? "顶栏设置")),
                        h("button", { type: "button", className: "dsh-tavern-header-op", "aria-label": (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), title: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: props.onClose }, "×")),
                    h(HeaderItemsSettings, { collapsible: false }))), document.body);
        }

        // One slot for every top-bar shortcut. 酒馆状态 and 导出 keep their own
        // components (the export one owns a menu); pinned pages open their tab.
        function useHeaderInteraction(props) {
            const h = React.createElement;
            const catalog = useTavernHeaderCatalog();
            const header = useTavernHeaderItems();
            // 手机/触屏顶栏只有一行：强制纯图标，并把快捷入口限制在上限内。
            // 存回设置时用用户自己选的形态，别把手机上的强制图标写进配置。
            const mobile = useTavernMobileHeader();
            const configuredDisplay = header.display === "icon" ? "icon" : "icon-text";
            const display = mobile ? "icon" : configuredDisplay;
            const items = header.items.filter(id => id !== "header:bgm-off" && (!mobile || !desktopHeaderItem(id)));
            const owner = props.sessions.subagentAddress(props.sessionId)?.parentSessionId || props.sessionId;
            const [folded, setFolded] = React.useState([]);
            // 手机上最多保留几个快捷入口（按标题行宽实测，见下方 effect）。
            const [mobileLimit, setMobileLimit] = React.useState(TAVERN_HEADER_MOBILE_LIMIT);
            const [context, setContext] = React.useState(null);
            const [more, setMore] = React.useState(null);
            const [dialog, setDialog] = React.useState(false);
            const closeDialog = React.useCallback(function () { setDialog(false); }, []);
            const host = React.useRef(null);
            // The host mounts its expand action only while the panel is closed.
            // Keep that action in its own React tree; delegate to it from this row only.
            const wantsSidebar = items.includes("header:sidebar");
            const refreshCapacity = React.useRef(null);
            // One title-row subscription: host changes affect either mobile capacity
            // or the desktop corner action. Ignore our own fold/measurement writes.
            const watchRow = React.useCallback(function (changed) {
                const node = host.current;
                const row = (mobile || wantsSidebar) && node?.closest('[class*="_titleRow"]');
                if (!row || typeof MutationObserver !== "function") return () => {};
                const observer = new MutationObserver(function (records) {
                    if (!records.some(record => !node.contains(record.target))) return;
                    if (mobile) refreshCapacity.current?.();
                    else changed();
                });
                const options = { childList: true, subtree: true };
                if (!mobile) options.attributeFilter = ["disabled", "hidden", "aria-disabled", "aria-hidden"];
                observer.observe(row, options);
                return () => observer.disconnect();
            }, [mobile, wantsSidebar]);
            const expand = React.useSyncExternalStore(watchRow, function () {
                if (!wantsSidebar) return null;
                const row = host.current?.closest('[class*="_titleRow"]');
                const action = row?.querySelector("[data-conversation-header-corner] button[data-sidebar-right-expand]:enabled");
                return action && !action.closest("[hidden], [aria-hidden=true], [aria-disabled=true]") ? action : null;
            });
            const widths = React.useRef(new Map());
            const measuredDisplay = React.useRef("");
            const entries = React.useMemo(function () {
                const map = new Map();
                map.set("header:export", { id: "header:export", label: (globalThis.__dshTavernT?.("common.18889679") ?? "导出") });
                map.set("dsh-tavern:status", { id: "dsh-tavern:status", label: (globalThis.__dshTavernT?.("common.26b6ba8d") ?? "酒馆状态") });
                catalog.forEach(entry => map.set(entry.id, entry));
                map.set("header:bgm", tavernBgmHeaderTool());
                for (const entry of tavernDesktopHeaderTools()) map.set(entry.id, entry);
                if (expand) map.get("header:sidebar").shortcut = expand.getAttribute("aria-keyshortcuts");
                return map;
            }, [catalog, expand]);
            // Mobile keeps its dedicated music slot (or the phone play menu).
            const visible = items.filter(id => id === "dsh-tavern:status" || id === "header:export" ? true : id === "header:bgm" ? !mobile : id === "header:sidebar" ? !!expand : entries.has(id) || !catalog.length);
            // BgmChat and GalStageToggle stay mounted to keep their subscriptions and
            // collapse to :empty-hidden spans when unavailable; skip those empty slots
            // for ordering, context-menu bounds, and folding gap math.
            function shownVisible() {
                const node = host.current;
                if (!node) return visible;
                const empty = new Set();
                for (const slot of node.querySelectorAll("[data-header-item]")) {
                    if (slot.childElementCount === 0) empty.add(slot.dataset.headerItem);
                }
                return empty.size ? visible.filter(id => !empty.has(id)) : visible;
            }
            // 手机端只要顶栏存在「导出/⋯」入口且其支持合并，就把折叠的快捷入口与「顶栏设置…」统一并入 ⋯，
            // 彻底消除顶栏同时出现 ⋯ 和 ⋮ 两个“更多”按钮的问题；移除导出时再回退显示 ⋮ 兜底。
            const mergeMoreInExport = Boolean(mobile && visible.includes("header:export") && ExportAction && ExportAction.supportsMobileHeaderMerge === true);
            const titleOf = id => (entries.get(id) || {}).label || id.replace(/^[^:]+:/, "");
            function saveHeader(next) {
                Promise.resolve(saveTavernHeader(next, header.items, mobile))
                    .catch(error => tavernErrorHub.report((globalThis.__dshTavernT?.("conversationHeader.0bf3fa8e") ?? "保存顶栏设置"), error));
            }
            function move(id, delta) {
                const shown = shownVisible();
                const at = shown.indexOf(id);
                const index = items.indexOf(id), target = at < 0 ? -1 : items.indexOf(shown[at + delta]);
                if (index < 0 || target < 0) return;
                const next = items.slice();
                [next[index], next[target]] = [next[target], next[index]];
                saveHeader({ display: configuredDisplay, items: next });
            }
            function remove(id) {
                saveHeader({ display: configuredDisplay, items: items.filter(value => value !== id) });
            }
            // Natural widths are cached: a folded button is display:none, so it
            // cannot be measured again until the display mode changes.
            React.useLayoutEffect(function () {
                // 手机上不量按钮宽度：容器会被 flex 压窄，量出来的「可用宽度」
                // 反而恒为够用，于是从不折叠。这里按固定上限折，其余全进 ⋮。
                if (mobile) {
                    const next = tavernHeaderMobileFold(visible, mobileLimit);
                    setFolded(current => current.length === next.length && current.every((id, index) => id === next[index]) ? current : next);
                    return undefined;
                }
                setMobileLimit(TAVERN_HEADER_MOBILE_LIMIT);
                const node = host.current;
                if (!node) return undefined;
                let frame = 0;
                // Icon-only and labelled buttons have different widths; a cached
                // width from the other mode would fold the wrong pages.
                if (measuredDisplay.current !== display) { widths.current.clear(); measuredDisplay.current = display; }
                function measure() {
                    const buttons = Array.from(node.querySelectorAll("[data-header-item]"));
                    const activeButtons = buttons.filter(button => button.childElementCount > 0);
                    activeButtons.forEach(button => { button.style.display = "inline-flex"; });
                    for (const button of activeButtons) widths.current.set(button.dataset.headerItem, button.offsetWidth);
                    activeButtons.forEach(button => { button.style.display = ""; });
                    const sample = node.appendChild(document.createElement("button"));
                    sample.className = "dsh-tavern-btn dsh-tavern-header-more-button";
                    const style = window.getComputedStyle(node);
                    const gap = parseFloat(style.columnGap || style.gap) || 0;
                    const moreWidth = sample.offsetWidth + gap;
                    sample.remove();
                    // ⋯ appears only once something folds, so its width is reserved
                    // only then; the default bar looks exactly as it did before.
                    const available = tavernHeaderAvailableWidth(node);
                    const active = shownVisible();
                    const next = tavernHeaderFold(active, id => widths.current.get(id) || 0, available, { gap: gap, fixed: TAVERN_HEADER_NOT_FOLDED, moreWidth: moreWidth });
                    setFolded(current => current.length === next.length && current.every((id, index) => id === next[index]) ? current : next);
                }
                const schedule = function () { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
                measure();
                const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
                if (observer) {
                    observer.observe(node);
                    const row = node.closest("[class*=\"_titleRow\"]");
                    if (row) observer.observe(row);
                }
                const slotObserver = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
                if (slotObserver) {
                    for (const slot of node.querySelectorAll("[data-header-item]")) slotObserver.observe(slot, { childList: true });
                }
                if (!observer && !slotObserver) return undefined;
                return function () { observer?.disconnect(); slotObserver?.disconnect(); cancelAnimationFrame(frame); };
            }, [visible.join("|"), display, catalog, mobile, mobileLimit]);
            // 手机上按标题行宽算槽位：行宽减掉宿主自己的固定开销（见
            // tavernHeaderMobileChrome）与同行动态按钮（舞台/BGM、额外宿主 chip），
            // 剩下的按每格槽宽折算。这些读数与当前保留数量无关，不会来回跳。
            React.useLayoutEffect(function () {
                if (!mobile) return undefined;
                let frame = 0;
                function syncCapacity() {
                    window.cancelAnimationFrame(frame);
                    frame = window.requestAnimationFrame(function () {
                        const node = host.current;
                        if (!node) return;
                        const row = node.closest("[class*=\"_titleRow\"]");
                        const width = row
                            ? row.clientWidth - tavernHeaderMobileChrome(row) - tavernHeaderMobileExtraWidth(row, node)
                            : node.clientWidth;
                        const capacity = tavernHeaderMobileCapacity(visible.length, width, {
                            limit: TAVERN_HEADER_MOBILE_LIMIT,
                            reserveMore: !mergeMoreInExport
                        });
                        setMobileLimit(capacity);
                    });
                }
                refreshCapacity.current = syncCapacity;
                syncCapacity();
                const node = host.current;
                const row = node && node.closest ? node.closest("[class*=\"_titleRow\"]") : null;
                const resize = row && typeof ResizeObserver === "function" ? new ResizeObserver(syncCapacity) : null;
                if (resize) resize.observe(row);
                else window.addEventListener("resize", syncCapacity);
                return function () {
                    refreshCapacity.current = null;
                    window.cancelAnimationFrame(frame);
                    if (resize) resize.disconnect();
                    else window.removeEventListener("resize", syncCapacity);
                };
            }, [mobile, visible.join("|"), mergeMoreInExport, Boolean(props.pinnedActions)]);
            React.useEffect(function () {
                if (!context && !more) return undefined;
                function close(event) {
                    const target = event && event.target;
                    if (target && target.closest && target.closest(".dsh-tavern-header-popup, [data-tavern-header-trigger]")) return;
                    setContext(null); setMore(null);
                }
                function key(event) { if (event.key === "Escape") close(); }
                document.addEventListener("pointerdown", close, true);
                document.addEventListener("keydown", key);
                window.addEventListener("scroll", close, true);
                return function () {
                    document.removeEventListener("pointerdown", close, true);
                    document.removeEventListener("keydown", key);
                    window.removeEventListener("scroll", close, true);
                };
            }, [context, more]);
            function activate(id, node) {
                setMore(null);
                if (id === "header:export") return;
                if (id === "header:sidebar") { expand?.click(); return; }
                if (id === "dsh-tavern:status") { props.openStatus(owner); return; }
                // 世界书按钮弹出快捷面板（「完整」再进右侧栏世界书库）。
                if (id === "dsh-tavern:worldbooks" && node) { openWorldbooks(node, owner); return; }
                openPage(props.ctx, id, owner);
            }
            return { host, display, mobile, mobileLimit, mergeMoreInExport, items, visible, shownVisible, folded, entries, titleOf, context, more, dialog, closeDialog, setContext, setMore, setDialog, move, remove, activate };
        }

        function TavernHeaderItems(props) {
        const h = React.createElement;
        const { host, display, mobile, mobileLimit, mergeMoreInExport, items, visible, shownVisible, folded, entries, titleOf, context, more, dialog, closeDialog, setContext, setMore, setDialog, move, remove, activate } = useHeaderInteraction(props);
        const visibleHeaderIds = visible.filter(id => !folded.includes(id));
        const foldedEntries = folded.map(id => ({ id: id, label: titleOf(id) })).filter(entry => entry.id !== "header:export");
        const mergedShortcuts = mergeMoreInExport
            ? foldedEntries.map(entry => ({ id: entry.id, label: entry.label, entry: entries.get(entry.id) || null }))
            : null;
        // 手机合并模式下把唯一 ⋯ 固定排在自定义快捷图标最右侧，符合“常用图标 + 末尾更多”的直觉。
        const orderedVisible = mergeMoreInExport
            ? visible.filter(id => id !== "header:export").concat("header:export")
            : visible;
        function item(id) {
            const entry = entries.get(id) || { id: id, label: titleOf(id) };
            const label = entry.label || titleOf(id);
            const content = id === "header:bgm"
            ? tavernStageBoundary(label, h(BgmChat, { key: props.sessionId, sessionId: props.sessionId }))
            : id === "header:stage"
            ? tavernStageBoundary(label, h(GalStageToggle, { key: props.sessionId, sessionId: props.sessionId }))
            : id === "dsh-tavern:status"
            ? h(StatusAction, { sessionId: props.sessionId, sessions: props.sessions, open: props.openStatus })
            : id === "header:export"
            ? h(ExportAction, {
                sessionId: props.sessionId,
                sessions: props.sessions,
                sidebar: props.ctx.betterSidebar,
                openStatus: props.openStatus,
                renderSlot: props.renderSlot,
                mobileHeader: mobile,
                showBgm: items.includes("header:bgm"),
                mergedShortcuts: mergedShortcuts,
                visibleHeaderIds: visibleHeaderIds,
                onActivateShortcut: mergeMoreInExport ? function (targetId, anchorNode) { activate(targetId, anchorNode || host.current); } : null,
                onOpenHeaderSettings: mergeMoreInExport ? function () { setContext(null); setMore(null); setDialog(true); } : null
            })
            : h("button", { type: "button", className: "dsh-tavern-btn dsh-tavern-header-page", title: label, "aria-label": label, "aria-keyshortcuts": entry.shortcut, onClick: function (event) { activate(id, event.currentTarget); } },
                tavernStartIcon(id, entry, 18),
                h("span", { className: "dsh-tavern-header-action-label" }, label));
            return h("span", {
                    key: id,
                    className: "dsh-tavern-header-item" + (folded.includes(id) ? " is-folded" : ""),
                    "data-header-item": id,
                    onContextMenu: function (event) { event.preventDefault(); setMore(null); setContext({ id: id, x: event.clientX, y: event.clientY }); }
                }, content);
        }
        function moreMenuStyle(anchor) {
            const vw = (typeof document !== "undefined" && document.documentElement && document.documentElement.clientWidth) || (typeof window !== "undefined" ? window.innerWidth : 0) || 1024;
            const vh = (typeof window !== "undefined" ? window.innerHeight : 0) || 768;
            if (anchor && anchor.rect) {
                const pos = computeHeaderMenuPlacement(anchor.rect, null, { width: vw, height: vh }, { defaultWidth: 180, align: "right" });
                return { position: "fixed", left: pos.left + "px", top: pos.top + "px", right: "auto", bottom: "auto", zIndex: 9999, maxHeight: pos.maxHeight + "px", overflowY: "auto" };
            }
            return undefined;
        }
        const morePopup = !mergeMoreInExport && more ? portalHeaderMenu(h("div", { className: "dsh-tavern-more-menu dsh-tavern-header-popup", role: "menu", "aria-label": (globalThis.__dshTavernT?.("conversationHeader.b5fc4c1a") ?? "更多快捷入口"), style: moreMenuStyle(more) },
            foldedEntries.map(entry => h("button", { key: entry.id, type: "button", role: "menuitem", onClick: function () { setMore(null); activate(entry.id, host.current); } }, tavernStartIcon(entry.id, entries.get(entry.id), 15), entry.label)),
            h("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
            tavernHeaderMenuButton(h, (globalThis.__dshTavernT?.("conversationHeader.8e071bf4") ?? "顶栏设置…"), TAVERN_HEADER_GEAR_PATH, false, function () { setMore(null); setDialog(true); }))) : null;
        const shownContext = context ? shownVisible() : visible;
        const contextIndex = context ? shownContext.indexOf(context.id) : -1;
        const contextPopup = context ? portalHeaderMenu(h("div", { className: "dsh-tavern-more-menu dsh-tavern-header-popup dsh-tavern-header-context", role: "menu", style: { position: "fixed", left: Math.min(context.x, (window.innerWidth || 1024) - 190) + "px", top: Math.min(context.y, (window.innerHeight || 768) - 190) + "px", right: "auto", bottom: "auto", zIndex: 9999 } },
            tavernHeaderMenuButton(h, (globalThis.__dshTavernT?.("conversationHeader.c0d4e917") ?? "左移"), "M15 6l-6 6 6 6", contextIndex <= 0, function () { setContext(null); move(context.id, -1); }),
            tavernHeaderMenuButton(h, (globalThis.__dshTavernT?.("conversationHeader.c16f4a09") ?? "右移"), "M9 6l6 6-6 6", contextIndex < 0 || contextIndex >= shownContext.length - 1, function () { setContext(null); move(context.id, 1); }),
            tavernHeaderMenuButton(h, (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), "M6 6l12 12M18 6L6 18", false, function () { setContext(null); remove(context.id); }),
            h("div", { className: "dsh-tavern-header-menu-sep", role: "separator" }),
            tavernHeaderMenuButton(h, (globalThis.__dshTavernT?.("conversationHeader.8e071bf4") ?? "顶栏设置…"), TAVERN_HEADER_GEAR_PATH, false, function () { setContext(null); setDialog(true); }))) : null;
        return h("div", {
                ref: host,
                className: "dsh-tavern-header-items" + (display === "icon" ? " is-icon" : ""),
                // 手机上实测的保留上限；夹具与线上排查都读它。
                "data-tavern-header-limit": mobile ? mobileLimit : "",
                "data-tavern-header-merged": mergeMoreInExport ? "export" : ""
            },
            props.pinnedActions,
            orderedVisible.map(item),
            !mergeMoreInExport && foldedEntries.length ? h("div", { className: "dsh-tavern-more-actions dsh-tavern-header-more" },
                h("button", { type: "button", className: "dsh-tavern-btn dsh-tavern-header-more-button", "data-tavern-header-trigger": "more", "aria-label": (globalThis.__dshTavernT?.("conversationHeader.b5fc4c1a") ?? "更多快捷入口"), "aria-haspopup": "menu", "aria-expanded": Boolean(more), title: (globalThis.__dshTavernT?.("conversationHeader.b5fc4c1a") ?? "更多快捷入口"), onClick: function (event) {
                    setContext(null);
                    if (more) { setMore(null); return; }
                    const btn = event && event.currentTarget;
                    const rect = btn && typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
                    setMore({ x: null, y: null, rect: rect });
                } },
                    h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", "aria-hidden": "true" }, h("path", { d: mobile ? "M12 5h.01M12 12h.01M12 19h.01" : "M5 12h.01M12 12h.01M19 12h.01" }))),
                morePopup) : null,
            contextPopup,
            dialog ? h(TavernHeaderSettingsDialog, { onClose: closeDialog }) : null);
    }

    return Object.freeze({ HeaderItems: TavernHeaderItems });
}
