'use strict';
function createStageSkinButtons({React, foreground:forkForeground, ResizeObserver, MutationObserver}) {
// a skin's on-stage quick buttons, drawn
// from its own bundle images (stageSkinArt in stage-skin-adapter.cjs). They are the existing quick actions, not new ones:
// backlog (履历), auto (its lit image while on), skip (跳过: fast page turns to the latest page) and menu - the stage menu (Esc), the one
// entry to everything the original lacks, in place of the folded menu control - and keys, the stage's shortcut list (the
// menu's 快捷键, a press shows / hides it; e.g. a game's HELP print). Placed in art px of the skin's design screen
// (--art-u, theme.css「stage skin: art」); on phones in one touch-sized unit, all hanging from the top edge (ntop). Enter / Space
// act on a keyboard-focused button and never also turn the page; after a pointer press they page (the stage's key guard,
// galKeyboardFocus in gal-stage.js).
const STAGE_SKIN_BUTTON_LABELS = {backlog: (globalThis.__dshTavernT?.("common.980da7d7") ?? "履历（L）"), auto: (globalThis.__dshTavernT?.("common.82d3ea01") ?? "自动翻页（A）"), skip: (globalThis.__dshTavernT?.("transfer.31a98593") ?? "跳过"), menu: (globalThis.__dshTavernT?.("common.ba067d31") ?? "菜单（Esc）"), keys: (globalThis.__dshTavernT?.("common.31e33107") ?? "快捷键")};
// a button with a tint mask (the SKIP frame) carries its image and mask
// (--art-btn-img / --art-btn-tint): theme.css recolours the masked part with the speaker's colour as it does the box trim.
// a button with a hint (art.buttons.*.hint) shows its action's real
// key - keyCaps, the stage's binding table (GAL_KEY_CAPS in gal-stage.js) - as a key cap in place of its image's
// own input prompt (the image shows only its label part). The row is cap, then label, and the hinted rows of one corner
// share the cap's outer edge (button.col, stageSkinArt), whatever widths the original prompt glyphs had. Decorative: the
// button's label already names the key.
// decor (art.decor): the original's still HUD prints with no action here, drawn in the same layer, hidden from assistive tech.
// A skin mode's buttons (modes.<id>.buttons, button.mode) are the same actions, marked data-fk-mode-button: the 计时器 plate
// they are drawn beside (e.g. a debate's fast-forward) does not step away from them (TIMER_SKIN_ART).
// A mode's hud.beside timer (button.dock, stageSkinArt): while the stage shows a 计时器 the row stands just left of it, centred
// on it, wherever the plate is (its own reference grid, moved clear of other art) - the layer carries the timer's left edge
// and middle (--dock-x / --dock-y, px in the layer) and data-timer-dock; without a timer each button keeps its own place.
// Measured when the stage resizes, the timer mounts, moves or resizes - never per frame.
function useTimerDock(docked) {
    const ref = React.useRef(null);
    React.useLayoutEffect(() => {
        const layer = ref.current, stage = layer?.parentElement;
        const slots = docked && stage?.querySelector(':scope > .fork-gal-hud-slots');
        if (!slots) return;
        let frame = 0, timer = null, observedPlate = null, active = true;
        const size = new ResizeObserver(() => schedule()), moves = new MutationObserver(() => schedule());
        const measure = () => {
            frame = 0;
            if (!active) return;
            const next = slots.querySelector(':scope > .fork-timer');
            if (next !== timer) { moves.disconnect(); moves.observe(slots, { childList: true }); if (next) moves.observe(next, { attributes: true }); timer = next; }
            const plate = timer?.querySelector(".fork-timer-plate, .fork-timer-pill");
            if (plate !== observedPlate) {
                if (observedPlate) size.unobserve(observedPlate);
                if (plate) size.observe(plate);
                observedPlate = plate;
            }
            const box = plate?.getBoundingClientRect();
            if (!box?.width) { layer.removeAttribute("data-timer-dock"); return; }
            const own = layer.getBoundingClientRect();
            layer.style.setProperty("--dock-x", Math.round(box.left - own.left) + "px");
            layer.style.setProperty("--dock-y", Math.round(box.top + box.height / 2 - own.top) + "px");
            layer.setAttribute("data-timer-dock", "");
        };
        const schedule = () => { if (active && !frame) frame = forkForeground.requestAnimationFrame(measure); };
        size.observe(stage);
        moves.observe(slots, { childList: true });
        measure();
        return () => { active = false; size.disconnect(); moves.disconnect(); if (frame) forkForeground.cancelAnimationFrame(frame); layer.removeAttribute("data-timer-dock"); layer.style.removeProperty("--dock-x"); layer.style.removeProperty("--dock-y"); };
    }, [docked]);
    return ref;
}
// A card page's drawn button (art.pages, action 'page'): button.page / label / lit come bound from the stage (skinPageButtons in
// controller.cjs); a press opens that page (onPage), lit (its on image) while the page is open.
function StageSkinButtons({buttons, menuColor, decor = [], keyCaps, auto, skipping, atEnd, menuOpen, keysOpen, onBacklog, onAuto, onSkip, onMenu, onKeys, onPage}) {
    const h = React.createElement;
    const dock = useTimerDock(buttons.some(button => "dock" in button));
    // menu: lit while its menu is open (seen only where the buttons stay over it: art.menu.tray)
    const on = {auto: Boolean(auto), skip: Boolean(skipping), keys: Boolean(keysOpen), menu: Boolean(menuOpen)};
    const run = {backlog: onBacklog, auto: onAuto, skip: onSkip, menu: onMenu, keys: onKeys};
    const place = item => ({ "--art-bw": item.width, "--art-bh": item.height, ...("top" in item ? { "--art-top": item.top } : { "--art-by": item.bottom }), ...("ntop" in item ? { "--art-ntop": item.ntop } : null), ...("left" in item ? { "--art-left": item.left } : { "--art-right": item.right }) });
    return h("div", { ref: dock, className: "fork-stage-skin-buttons", role: buttons.length ? "toolbar" : undefined, "aria-label": buttons.length ? (globalThis.__dshTavernT?.("stageSkinButtons.e4a6bc8f") ?? "舞台快捷按钮") : undefined, onClick: event => event.stopPropagation() },
        decor.map((item, index) => h("img", { key: "decor-" + index, className: "fork-stage-skin-decor", src: item.url, alt: "", "aria-hidden": true, draggable: false, style: place(item) })),
        buttons.map(button => {
            const page = button.action === "page";
            const lit = page ? Boolean(button.lit) : on[button.action] === true, menu = button.action === "menu", keys = button.action === "keys";
            const off = button.action === "skip" && atEnd && !lit, src = off && button.disabled ? button.disabled : lit && button.on ? button.on : button.url;
            // off: the title says why it cannot act now (owner 12-17「即使现在不能skip播放，也别让按钮隐藏啊」).
            const label = page ? button.label : button.action === "auto" && lit ? (globalThis.__dshTavernT?.("common.0e5969c9") ?? "停止自动（A）") : button.action === "skip" && lit ? (globalThis.__dshTavernT?.("common.8d6a0e0c") ?? "停止跳过") : off ? (globalThis.__dshTavernT?.("stageSkinButtons.735f6138") ?? "跳过：已读到最新一句，暂时没有可跳过的") : STAGE_SKIN_BUTTON_LABELS[button.action];
            const cap = button.hint && keyCaps ? keyCaps[button.hint.action] || null : null;
            // data-action is also the stage's skip-control mark (GAL_SKIP_CONTROL): a press here toggles, it is not a stop.
            // data-on-art: the button has its own lit image; without one the pressed look is theme.css's (stage skin: art).
            const phone = button.narrow || null;
            const tint = menu && button.tint && /^#[\da-f]{6}$/i.test(menuColor) ? menuColor : null;
            // disabled (skip at the round's end): the button's own disabled image when it has one (P5's greyed key), else the dim filter.
            return h("button", { key: (button.mode ? button.mode + ":" : "") + button.action + (page ? ":" + button.page : ""), type: "button", className: "fork-stage-skin-button", "data-action": button.action, "data-page": page ? button.page : undefined, "data-fk-mode-button": button.mode || undefined, "data-dock": "dock" in button ? "" : undefined, "data-narrow": phone ? "" : undefined, "data-on-art": button.on ? "" : undefined, "data-hover-art": button.hover ? "" : undefined, "data-off-art": button.disabled ? "" : undefined, "data-phone-tint": phone?.tint ? "" : undefined, "data-menu-tint": tint ? "" : undefined, "data-tint": button.tint ? "" : undefined, "data-hint": cap ? "" : undefined, "data-col": cap && !("left" in button) ? "" : undefined, title: label, "aria-label": label,
                "aria-pressed": page || button.action in on && !keys && !menu ? lit : undefined, "aria-haspopup": menu ? "menu" : undefined, "aria-expanded": menu ? Boolean(menuOpen) : keys ? lit : undefined,
                disabled: off,
                style: { ...(tint ? { "--art-btn-color": tint } : null), "--art-bw": button.width, "--art-bh": button.height, ...(button.tint ? { "--art-btn-img": 'url("' + src + '")', "--art-btn-tint": 'url("' + button.tint + '")' } : null), ...("top" in button ? { "--art-top": button.top } : { "--art-by": button.bottom }), ...("ntop" in button ? { "--art-ntop": button.ntop } : null), ...("left" in button ? { "--art-left": cap ? button.col : button.left } : cap ? { "--art-col": button.col } : { "--art-right": button.right }), ...(cap ? { "--art-hint-w": button.hint.w, "--art-hint-h": button.hint.h } : null), ...("dock" in button ? { "--art-dock": button.dock } : null),
                    ...(phone?.tint ? { "--art-phone-img": 'url("' + phone.url + '")', "--art-phone-tint": 'url("' + phone.tint + '")' } : null),
                    ...(phone ? { "--art-ntop": phone.ntop, "--art-nbw": phone.width, "--art-nbh": phone.height, ...("left" in phone ? { "--art-nleft": phone.left } : { "--art-nright": phone.right }) } : null) },
                onClick: event => { event.stopPropagation(); if (page) { onPage(button.page); event.currentTarget.blur(); } else run[button.action](); } },
                ...(cap ? [h("span", { key: "key", className: "fork-stage-skin-key", "aria-hidden": true }, h("kbd", null, cap))] : []),
                h("img", { key: "img", src, alt: "", draggable: false }),
                // hover (art.buttons.*.hover): its own lit-by-the-pointer image, faded in over the image (theme.css); not over a lit or disabled button.
                ...(button.hover ? [h("img", { key: "hover", className: "fork-stage-skin-hover", src: button.hover, alt: "", draggable: false })] : []),
                // narrow (P5): the phone art, shown at 640px and less in place of the design image (theme.css)
                ...(phone ? [h("img", { key: "phone", className: "fork-stage-skin-phone", src: lit && phone.on ? phone.on : phone.url, alt: "", draggable: false })] : []));
        }));
}

// art.decor on the stage: a still print is clipped to the stage and off the controls a reader needs -
// the folded menu control, the box's control row and the key strip. Each rect it crosses is cut away on the side that keeps
// the most of the print; returns the cut [top, right, bottom, left] in px of its own box (a clip-path inset).
const GAL_DECOR_CLEAR = ".fork-gal-menu-fold, .fork-gal-controls, .fork-gal-runtime-keys";
function galDecorClip(print, stage, avoid) {
    const cut = [Math.max(0, stage.top - print.top), Math.max(0, print.right - stage.right), Math.max(0, print.bottom - stage.bottom), Math.max(0, stage.left - print.left)];
    for (const a of avoid) {
        const top = print.top + cut[0], right = print.right - cut[1], bottom = print.bottom - cut[2], left = print.left + cut[3];
        if (!(a.left < right && left < a.right && a.top < bottom && top < a.bottom)) continue;
        // each side's cut that clears the rect, with the area it keeps
        const sides = [[0, a.bottom - top, (right - left) * (bottom - a.bottom)], [1, right - a.left, (bottom - top) * (a.left - left)],
            [2, bottom - a.top, (right - left) * (a.top - top)], [3, a.right - left, (bottom - top) * (right - a.right)]];
        const [side, by] = sides.reduce((best, next) => next[2] > best[2] ? next : best);
        cut[side] += by;
    }
    return cut.map(n => Math.round(n * 10) / 10);
}
// Applies galDecorClip to the stage's prints (a print with nothing left hides). Measured on stage resize, skin change and
// the key strip's toggle (controller.cjs), never per frame; the rects are layout boxes, so a hidden top bar's control counts.
function galClipStageDecor(root) {
    const prints = root ? root.querySelectorAll(".fork-stage-skin-decor") : [];
    if (!prints.length) return;
    const stage = root.getBoundingClientRect();
    const avoid = [...root.querySelectorAll(GAL_DECOR_CLEAR)].map(node => node.getBoundingClientRect()).filter(r => r.width && r.height);
    for (const print of prints) {
        const r = print.getBoundingClientRect(), cut = galDecorClip(r, stage, avoid);
        const gone = cut[0] + cut[2] >= r.height || cut[1] + cut[3] >= r.width;
        print.style.clipPath = cut.some(Boolean) && !gone ? "inset(" + cut.map(n => n + "px").join(" ") + ")" : "";
        print.style.visibility = gone ? "hidden" : "";
    }
}
return {SkinButtons:StageSkinButtons, decorClip:galDecorClip, clipStageDecor:galClipStageDecor};
}
if (typeof module !== "undefined" && typeof window === "undefined") module.exports = {createStageSkinButtons};
