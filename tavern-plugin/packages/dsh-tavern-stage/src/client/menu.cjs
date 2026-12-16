'use strict';
function createStageMenu({React, window, document, sounds:forkUiSfx, getSession, ransom}) {
let disposed = false;
const cleanups = new Set();
function own(cleanup) {
    let active = true;
    const stop = () => { if (!active) return; active = false; cleanups.delete(stop); cleanup(); };
    if (disposed) stop(); else cleanups.add(stop);
    return stop;
}
// the stage's system menu, galgame style. Esc on the stage
// (after any inner overlay has taken its own Esc) opens it: a centred opaque panel over the dimmed stage with
// 回到舞台 / 履历 / 回想 (the CG gallery, only while it has something to show) / 重新生成 (latest only; 跳到最新一轮 in its place while reading an earlier turn) / 设置 / 快捷键 / 返回主页面. The stage owns the open state and
// pauses auto / skip while it is open, like the backlog. Styled only through the stage UI tokens (--gal-ui-*,
// theme.css「stage system menu」).

// text rows only, the same list in every skin. 履历 is always
// a row, second, also where the screen has a LOG / 履历 control (the menu's way into it on touch and keyboard - L). 自动 / 跳过 are
// rows only where the screen shows no such control (options.controls: the ids the skin and width leave out - a phone, a skin
// without drawn buttons), right after 履历; 隐藏 (H / right click) and 上一页 (← / the backlog) are keys, and the stage entries (背景, BGM,
// 声音, 手机, 电影模式) live in the top bar, which stands over the open menu.
// Items in display order. options: { historical, latestTurn, busy, controls, auto, skipping, atEnd, pages, gallery }.
// gallery: true while the chat's 回想 has something to show (gallery.cjs usePresence); otherwise there is no 回想 row.
// The card pages with menu: true are rows in declaration order, where 状态 was (a page's shortcut shows in its title);
// a leasing game's own tools (gameItems: its scene's menu, lease-scene.cjs) follow them in the scene's order.
function galMenuItems(options) {
    const items = [{ id: "resume", label: (globalThis.__dshTavernT?.("common.42352ad7") ?? "回到舞台"), title: (globalThis.__dshTavernT?.("stageMenu.63666fe8") ?? "回到舞台（Esc）") }];
    const controls = new Set(options?.controls || []);
    items.push({ id: "backlog", label: (globalThis.__dshTavernT?.("common.9d53d63b") ?? "履历"), title: (globalThis.__dshTavernT?.("stageMenu.9225ec54") ?? "履历（L / 滚轮向上）") });
    if (controls.has("auto")) items.push({ id: "auto", label: options.auto ? (globalThis.__dshTavernT?.("stageMenu.26d247de") ?? "停止自动") : (globalThis.__dshTavernT?.("common.4afad877") ?? "自动"), title: (globalThis.__dshTavernT?.("common.82d3ea01") ?? "自动翻页（A）"), on: Boolean(options.auto) });
    if (controls.has("skip")) items.push({ id: "skip", label: options.skipping ? (globalThis.__dshTavernT?.("common.8d6a0e0c") ?? "停止跳过") : (globalThis.__dshTavernT?.("transfer.31a98593") ?? "跳过"), title: (globalThis.__dshTavernT?.("common.5171c625") ?? "跳过（按住 Ctrl 快进）"), on: Boolean(options.skipping), disabled: Boolean(options.atEnd) && !options.skipping });
    for (const page of options?.pages || []) if (page.menu) items.push({ id: "page:" + page.id, label: page.label,
        ...(page.shortcut ? { title: page.label + "（" + page.shortcut.toUpperCase() + "）" } : {}) });
    for (const item of options?.gameItems || []) items.push({ id: "game:" + item.id, label: item.label });
    // the CG gallery lives here, not as a text button in the control row.
    if (options?.gallery === true) items.push({ id: "gallery", label: (globalThis.__dshTavernT?.("common.d8350149") ?? "回想"), title: (globalThis.__dshTavernT?.("stageMenu.027bc9a7") ?? "回想（CG 图库）") });
    // regeneration is a latest-turn action, not historical editing; an earlier turn offers the way back instead.
    if (options?.historical) items.push({ id: "latest", label: (globalThis.__dshTavernT?.("stageMenu.7ef4319e") ?? "跳到最新一轮"),
        note: Number.isInteger(options.latestTurn) && options.latestTurn > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: options.latestTurn }) : ("第 " + options.latestTurn + " 轮")) : "", title: (globalThis.__dshTavernT?.("stageMenu.f653c16c") ?? "跳到最新一轮的最新一页") });
    else items.push({ id: "regenerate", label: (globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"), disabled: Boolean(options?.busy) });
    items.push({ id: "config", label: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), title: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置") },
        // the first-run key list again (useGalFirstRunHints showKeys); a touch screen has no keys, so no entry for them.
        ...(options?.touch ? [] : [{ id: "keys", label: (globalThis.__dshTavernT?.("common.31e33107") ?? "快捷键"), title: (globalThis.__dshTavernT?.("common.31e33107") ?? "快捷键") }]),
        { id: "leave", label: (globalThis.__dshTavernT?.("common.bd7fc5c2") ?? "返回主页面"), title: (globalThis.__dshTavernT?.("stageMenu.782e7758") ?? "离开舞台，回到聊天（保留阅读位置）"), separated: true });
    // grouped (a skin's art.menu.tiles.groups): the rows by group - story, then the card's tools, then system - each keeping its
    // order; the groups stand apart, so no separator.
    if (options?.grouped) return GAL_MENU_GROUPS.flatMap(group => items.filter(item => galMenuGroup(item.id) === group).map(item => ({ ...item, group, separated: false })));
    return items;
}
const GAL_MENU_GROUPS = ["story", "tools", "system"];
function galMenuGroup(id) {
    if (/^(page|game):/.test(id)) return "tools";
    return ["config", "keys", "leave"].includes(id) ? "system" : "story";
}
// A grouped grid's places (stage-skin-adv.md「art.menu.tiles.groups」): each group's caption band a row of its own across the
// grid, its tiles cols to a row below it, an empty row (the groups' gap) between groups. Returns per item
// { col, row } and per group { group, row }, both 1-based grid lines.
function galMenuPlaces(items, cols) {
    const places = [], heads = [];
    let row = 1;
    for (const group of GAL_MENU_GROUPS) {
        const members = items.filter(item => item.group === group);
        if (!members.length) continue;
        if (heads.length) heads.push({ gap: true, row: row++ });
        heads.push({ group, row: row++, span: 1 + Math.ceil(members.length / cols) });
        members.forEach((item, index) => places.push({ id: item.id, col: 1 + index % cols, row: row + Math.floor(index / cols) }));
        row += Math.ceil(members.length / cols);
    }
    return { places, heads };
}
// Roving focus: ↑/↓ and Tab / Shift+Tab wrap (focus stays in the menu), Home / End jump. Other keys: null.
function galMenuStep(index, count, key, shift) {
    if (!(count > 0)) return null;
    const at = Number.isInteger(index) && index >= 0 && index < count ? index : 0;
    if (key === "ArrowDown" || key === "Tab" && !shift) return (at + 1) % count;
    if (key === "ArrowUp" || key === "Tab" && shift) return (at - 1 + count) % count;
    if (key === "Home" || key === "PageUp") return 0;
    if (key === "End" || key === "PageDown") return count - 1;
    return null;
}

// Read only the existing runtime's activity; presentation remains owned by the Phase F cutover.
function useGalMenuDirectorBusy(sessionId, turn) {
    const store = getSession(sessionId);
    const selection = React.useMemo(() => store ? store.select(state => state.source?.turn === turn && ["running", "partial"].includes(state.director.phase))
        : { subscribe: () => () => {}, getSnapshot: () => false, dispose() {} }, [store, turn]);
    React.useEffect(() => own(() => selection.dispose()), [selection]);
    return React.useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
}

// props: { sessionId, Regenerate, busy, historical, latestTurn, controls, auto, skipping, atEnd, touch, pages, gameItems, gallery,
// groups ({ captions, cols }: art.menu.tiles.groups), icons (the ids with a phone icon: art.menu.narrow.rows.icons), onClose(),
// onAuto(), onSkip(), onBacklog(), onPage(id), onGameItem(id), onGallery(), onConfig(), onKeys(), onLatest(), onLeave() }.
// pages: the card's pages (the menu rows for those with menu: true).
// Focus moves to the first item on open and back to the opener on close (not when leaving the stage, which restores
// its own opener). Esc, right click or a click on the dimmed stage close it; the stage never sees keys typed here.
function GalMenu(props) {
    const h = React.createElement;
    const directorBusy = useGalMenuDirectorBusy(props.sessionId, props.latestTurn);
    const busy = props.busy || directorBusy;
    // props.regenerate opens straight into the 重新生成 dialog (the turn-end menu's
    // 「重新生成」); backing out of it then closes the whole menu instead of revealing the list.
    const [regenerateOpen, setRegenerateOpen] = React.useState(() => Boolean(props.regenerate && props.Regenerate));
    const closeRegenerate = () => { if (props.regenerate) props.onClose(); else setRegenerateOpen(false); };
    const [regenerateBusy, setRegenerateBusy] = React.useState(false);
    const items = galMenuItems({ historical: props.historical, latestTurn: props.latestTurn, busy: busy || regenerateBusy, controls: props.controls,
        auto: props.auto, skipping: props.skipping, atEnd: props.atEnd, touch: props.touch, pages: props.pages, gameItems: props.gameItems, gallery: props.gallery, grouped: Boolean(props.groups) });
    const [active, setActive] = React.useState(0);
    const refs = React.useRef([]);
    const listRef = React.useRef(null);
    // A list that scrolls (a skin's menu capacity, art.menu.tiles.minScale): its clipped edges, for the indicators.
    const [more, setMore] = React.useState("");
    function measureMore() {
        const list = listRef.current;
        if (!list) return;
        const up = list.scrollTop > 1, down = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
        setMore([up ? "up" : "", down ? "down" : ""].filter(Boolean).join(" "));
    }
    const live = React.useRef(null);
    const leaving = React.useRef(false);
    live.current = { props, items, active, regenerateOpen };
    // Taken at the first render: an opening dialog (props.regenerate) moves focus in its own layout effect, before ours.
    const firstOpener = React.useRef(typeof document !== "undefined" ? document.activeElement : null);
    function focusItem(index) {
        setActive(index);
        const node = refs.current[index];
        if (node && node.focus) node.focus({ preventScroll: true });
        // keep the focused row in view when the list scrolls (only the list moves, never the stage; a placed tile stays put)
        const list = listRef.current;
        if (node && list && node.parentNode === list && list.scrollHeight > list.clientHeight && window.getComputedStyle(node).position !== "absolute") {
            // the rows' view: the list inside its padding (a rows.fit list's reach round its fit, themes.css)
            const box = node.getBoundingClientRect(), rect = list.getBoundingClientRect(), style = window.getComputedStyle(list);
            const view = { top: rect.top + parseFloat(style.paddingTop), bottom: rect.bottom - parseFloat(style.paddingBottom) };
            if (box.top < view.top) list.scrollTop -= view.top - box.top;
            else if (box.bottom > view.bottom) list.scrollTop += box.bottom - view.bottom;
        }
    }
    // A user move (hover, arrows) ticks; the programmatic focus on open / after the dialog does not.
    function moveTo(index) {
        if (index !== live.current.active) forkUiSfx.play("move");
        focusItem(index);
    }
    function activate(index) {
        if (disposed) return;
        const current = live.current, item = current.items[index];
        if (!item || item.disabled) return;
        const p = current.props;
        forkUiSfx.play(item.id === "resume" ? "close" : "confirm");
        if (item.id === "resume") p.onClose();
        else if (item.id === "backlog") p.onBacklog();
        else if (item.id.startsWith("page:")) p.onPage(item.id.slice("page:".length));
        else if (item.id.startsWith("game:")) p.onGameItem(item.id.slice("game:".length));
        else if (item.id === "gallery") p.onGallery();
        else if (item.id === "regenerate") { setActive(index); setRegenerateOpen(true); }
        else if (item.id === "auto") p.onAuto();
        else if (item.id === "skip") p.onSkip();
        else if (item.id === "config") p.onConfig();
        else if (item.id === "keys") { if (p.onKeys) p.onKeys(); else p.onClose(); }
        else if (item.id === "latest") p.onLatest();
        else if (item.id === "leave") { leaving.current = true; p.onLeave(); }
    }
    function focusedIndex() {
        const focused = typeof document !== "undefined" ? document.activeElement : null;
        const at = refs.current.indexOf(focused);
        return at >= 0 && at < live.current.items.length ? at : live.current.active;
    }
    // Layout effect: the focus hand-back runs before an overlay opened from here (the backlog) takes focus.
    React.useLayoutEffect(function () {
        const opener = firstOpener.current;
        if (!live.current.regenerateOpen) focusItem(0);
        forkUiSfx.play("open");
        function onKey(event) {
            if (disposed || event.isComposing || live.current.regenerateOpen || live.current.props.leaving) return;
            const key = event.key;
            // the top bar (the stage entries) stands over the open menu in every skin: its
            // own keys stay its own, Tab leaves the list into it and comes back the native way.
            const hud = typeof document !== "undefined" ? Array.from(document.querySelectorAll(".fork-gal-stage.is-menu .fork-gal-topbar :is(button, [tabindex]):not([tabindex='-1']):not(:disabled)"))
                .filter(node => node.checkVisibility ? node.checkVisibility({ visibilityProperty: true }) : true) : [];
            if (hud.length && event.target?.closest?.(".fork-gal-topbar") && key !== "Escape") return;
            if (hud.length && key === "Tab" && focusedIndex() === (event.shiftKey ? 0 : live.current.items.length - 1)) {
                event.preventDefault(); event.stopImmediatePropagation(); hud[event.shiftKey ? hud.length - 1 : 0].focus({ preventScroll: true }); return;
            }
            // A held Esc (auto-repeat) is not a new press (the hold that leaves full screen must not toggle the menu).
            if (key === "Escape" && event.repeat) { event.preventDefault(); event.stopImmediatePropagation(); return; }
            if (key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); forkUiSfx.play("close"); live.current.props.onClose(); return; }
            const next = galMenuStep(focusedIndex(), live.current.items.length, key, event.shiftKey);
            if (next !== null) { event.preventDefault(); event.stopImmediatePropagation(); moveTo(next); return; }
            if (key === "Enter" || key === " " || key === "Spacebar") {
                if (event.repeat) { event.preventDefault(); event.stopImmediatePropagation(); return; }
                event.preventDefault(); event.stopImmediatePropagation(); activate(focusedIndex());
            }
        }
        window.addEventListener("keydown", onKey, true);
        return own(function () {
            window.removeEventListener("keydown", onKey, true);
            if (!leaving.current && opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true });
        });
    }, []);
    // The opener is hidden during the dialog's cleanup; restore it after the menu is visible again.
    React.useLayoutEffect(function () { if (!regenerateOpen) focusItem(active); }, [regenerateOpen]);
    // The historical item can come or go while open (a new turn arrives); keep the highlight on a real item.
    React.useEffect(function () { if (active >= items.length) setActive(items.length - 1); }, [items.length]);
    React.useLayoutEffect(function () {
        measureMore();
        const Observer = typeof window !== "undefined" ? window.ResizeObserver : undefined, list = listRef.current;
        if (!Observer || !list) return undefined;
        const observer = new Observer(measureMore);
        observer.observe(list);
        return own(() => observer.disconnect());
    }, [items.length]);
    // A click on the dimmed stage or a right click: back out of the dialog first, else close the menu. (owner
    // 2026-10): not while a regeneration runs - only its 停止 (the wait, Esc, a right click on the dialog) ends it.
    function dismiss() {
        if (disposed || regenerateBusy) return;
        if (regenerateOpen) { forkUiSfx.play("cancel"); closeRegenerate(); } else { forkUiSfx.play("close"); props.onClose(); }
    }
    // letter ransom (art.menu.rows.letter / title.letter, skin-interface.md §18 N31): the words as ransom glyph blocks (the name
    // plate's picker, labels.cjs), drawn by a skin's menu screen (theme.css «art menu: ransom»); the word stays for screen readers.
    // glyphTiles (§18 N34): the skin's tiles - their shape, grounds and inks, and the glyphs' turn and size amplitude; without
    // it the word stays plain text.
    const tiles = props.glyphTiles, jitter = tiles?.jitter;
    const word = (text, on) => on && tiles && ransom ? [h("bdi", { key: "t", className: "fork-gal-ransom-text" }, text),
        h("bdi", { key: "r", className: "fork-gal-ransom", "aria-hidden": true, "data-shape": tiles.shape, "data-fk-outline": "",
            style: { "--gt-rot": (jitter?.rotate || 0) + "deg", "--gt-scale": jitter?.scale || 0 } },
            ransom.ransomBlocks(h, ransom.ransomGlyphs(text, tiles.tiles), tiles.tiles))] : text;
    const children = [];
    // groups (art.menu.tiles.groups): each group's caption and the gap before it are grid cells of their own (themes.css places
    // them by --gr / --gc on wide stages; phones band the caption across the grid); the words stay out of the accessible tree.
    const grouped = props.groups ? galMenuPlaces(items, props.groups.cols) : null;
    const place = id => grouped?.places.find(at => at.id === id);
    // (and their places in the phone's grid, narrow.rows.cols to a row: --ngc / --ngr / --ngs, so a phone's cards span their groups)
    const narrow = props.groups?.narrowCols ? galMenuPlaces(items, props.groups.narrowCols) : null;
    const narrowHead = head => narrow?.heads[grouped.heads.indexOf(head)];
    const narrowAt = id => narrow?.places.find(at => at.id === id);
    // (in the DOM right before the group's first row, so a phone's auto-placed grid bands it there)
    const heads = group => (grouped?.heads || []).filter((head, index, all) => head.group === group || head.gap && all[index + 1]?.group === group).flatMap(head => [
        // (a phone's card is a cell of its own spanning the group's rows, so the caption keeps its own row's height)
        narrow && !head.gap ? h("i", { key: "card:" + head.group, className: "fork-gal-menu-card", "aria-hidden": true, style: { "--ngr": narrowHead(head).row, "--ngs": narrowHead(head).span } }) : null].concat(head.gap
        ? h("i", { key: "gap:" + head.row, className: "fork-gal-menu-gap", "aria-hidden": true, style: { "--gr": head.row, ...(narrow ? { "--ngr": narrowHead(head).row } : {}) } })
        : h("div", { key: "group:" + head.group, className: "fork-gal-menu-group", "data-group": head.group, "data-caption": props.groups.captions?.[head.group] ? "" : undefined, "aria-hidden": true, style: { "--gr": head.row, "--gs": head.span, ...(narrow ? { "--ngr": narrowHead(head).row, "--ngs": narrowHead(head).span } : {}) } },
            props.groups.captions?.[head.group] ? h("b", null, props.groups.captions[head.group]) : null)).filter(Boolean));
    // a card's row (page:<id> / game:<id>) wears the skin's art for its id (skin-adapter.cjs tokens, the colon a dash), else the plain
    // tile; data-icon: the skin's phone icon for it.
    const itemArt = id => {
        if (!/^(page|game):/.test(id)) return {};
        const slug = id.replace(":", "-"), tile = "var(--art-mt-" + slug + ", var(--art-mt-plain, none))";
        return { "--ti": tile, "--tf": "var(--art-mt-" + slug + "-focus, var(--art-mt-plain-focus, " + tile + "))", "--tw": "var(--art-mt-" + slug + "-w, var(--art-mt-plain-w, 0))",
            "--th": "var(--art-mt-" + slug + "-h, var(--art-mt-plain-h, 0))", "--art-mn-ic": "var(--art-mn-ic-" + slug + ", none)" };
    };
    items.forEach(function (item, index) {
        if (item.separated) children.push(h("div", { key: item.id + ":sep", className: "fork-gal-menu-sep", role: "separator" }));
        const at = place(item.id), first = at && !items.slice(0, index).some(other => other.group === item.group);
        if (first) children.push(...heads(item.group));
        children.push(h("button", { key: item.id, ref: node => { refs.current[index] = node; }, type: "button", role: item.on === undefined ? "menuitem" : "menuitemcheckbox", tabIndex: index === active ? 0 : -1,
            className: "fork-gal-menu-item" + (index === active ? " is-active" : "") + (item.id === "leave" ? " is-leave" : ""), "data-item": item.id, title: item.title,
            "data-group": item.group, "data-group-start": first ? "" : undefined, "data-icon": props.icons?.includes(item.id) && item.id.includes(":") ? "" : undefined,
            style: { "--i": index, ...itemArt(item.id), ...(at ? { "--gc": at.col, "--gr": at.row } : {}), ...(narrow ? { "--ngc": narrowAt(item.id).col, "--ngr": narrowAt(item.id).row } : {}) }, "aria-disabled": item.disabled || undefined, "aria-checked": item.on === undefined ? undefined : item.on,
            onClick: event => { event.stopPropagation(); activate(index); },
            onPointerMove: () => { if (live.current.active !== index) moveTo(index); } },
            h("i", { className: "fork-gal-menu-gem", "aria-hidden": true }),
            h("b", null, word(item.label, props.letter === "ransom")),
            item.note ? h("small", { className: "fork-gal-menu-note" }, item.note) : null));
    });
    // leaving (skin-interface.md §18 E3): the drawn menu's exit motion plays; it no longer takes input. data-dialog: the
    // 重新生成 dialog stands in the menu's place, so a drawn menu screen's sheet leaves with its tiles (theme.css).
    return h("div", { className: "fork-gal-menu", role: "presentation", "data-leaving": props.leaving || undefined, inert: props.leaving || undefined, "data-dialog": regenerateOpen ? "" : undefined,
        onClick: event => { event.stopPropagation(); if (event.target === event.currentTarget) dismiss(); },
        onWheel: event => event.stopPropagation(),
        onContextMenu: event => { event.preventDefault(); event.stopPropagation(); dismiss(); } },
        regenerateOpen && props.Regenerate ? h(props.Regenerate, { sessionId: props.sessionId, useChat: props.useChat, waitLines: props.waitLines, turn: props.latestTurn, busy, historical: props.historical, onBusy: setRegenerateBusy, onClose: closeRegenerate }) : null,
        h("div", { hidden: regenerateOpen, className: "fork-gal-menu-panel fk-surface", "data-level": "stage-panel", role: "menu", "aria-orientation": "vertical", "aria-label": (globalThis.__dshTavernT?.("stageMenu.c595b847") ?? "舞台菜单"), onClick: event => event.stopPropagation() },
            h("i", { className: "fork-gal-menu-ornament", "aria-hidden": true }),
            h("i", { className: "fork-gal-menu-frame", "aria-hidden": true }),
            h("div", { className: "fork-gal-menu-head", "aria-hidden": true },
                h("i", { className: "fork-gal-menu-gem is-title" }), h("b", null, (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"))),
            // --n: the item count, for a skin's tile grid (stage-skin-adv.md「art.menu.tiles」: its rows and its fit).
            h("div", { ref: listRef, className: "fork-gal-menu-list", role: "presentation", style: { "--n": items.length }, "data-more": more || undefined, onScroll: measureMore }, children),
            // the clipped edges of a scrolling list (themes.css: art.menu.tiles.minScale)
            h("i", { className: "fork-gal-menu-more", "data-edge": "up", "aria-hidden": true }),
            h("i", { className: "fork-gal-menu-more", "data-edge": "down", "aria-hidden": true }),
            // a skin's drawn menu screen carries the title and the focused item's description (its title, else its label) on its own
            // strips; hidden elsewhere (theme.css). No key guide: the menu has its own 快捷键 entry.
            h("div", { className: "fork-gal-menu-strip", "data-show": "title", "aria-hidden": true }, word((globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), props.titleLetter === "ransom")),
            h("div", { className: "fork-gal-menu-strip", "data-show": "info", "aria-hidden": true }, items[active] ? items[active].title || items[active].label : "")));
}

return {Menu:GalMenu, items:galMenuItems, step:galMenuStep, places:galMenuPlaces, dispose() {
    if (disposed) return;
    disposed = true;
    const errors = [];
    for (const stop of [...cleanups]) { try {stop();} catch (error) {errors.push(error);} }
    if (errors.length) throw new AggregateError(errors, 'Stage menu cleanup failed');
}};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageMenu};
