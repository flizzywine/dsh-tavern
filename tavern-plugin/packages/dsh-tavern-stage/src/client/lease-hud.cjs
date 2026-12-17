'use strict';
// Stage lease HUD (舞台借用): the region between the top bar and the text box where a gameMode view's
// stage.hud(props) draws its own controls while it leases the stage. The engine only places, scopes and guards it:
// it is a child of the stage (so it inherits the skin theme scope and styles with --gal-ui-* tokens only), the
// region itself is see-through to the pointer (themes.css .fork-gal-lease-hud) and the card's controls opt back in.
// A throwing hud is caught by the host's plugin boundary (Boundary, props {owner, fallback}); the stage keeps going.
// lease: {owner, hud, props} - the whole, in-memory lease snapshot; rows: [{name, face, still, color}] - the lease's names, face
// being the portraits pipeline's face ({identity, src, crop, avatar}) for a resolved figure, absent otherwise, still its whole
// static picture ({packId, hash, head: {x, top, chin}} in fractions of the picture) when it has one, and color
// the figure's image colour (imageColor, else autoColor: the one every consumer reads), absent without a figure.
// playSound(url): a sound effect of the card's own (an assetUrl), played as the stage's SE: its volume and mute.
// preloadSounds(urls) → Promise: fetches and decodes those sounds now, so a playSound tied to an animation starts with it.
// searchFigures(query, prefer) → [{figure, name, alias, pack, face}]: the library figures a lease can lend whose name or alias
// contains the query, the refs in prefer first within each match tier (RPC searchStageFigures); FigureInput suggests them as
// the player types a name.
// sounds: the stage's interface cues (ui-sfx.js forkUiSfx: the skin's palette, the 界面音效 level and mute, the foreground gate
// and the one-gesture rate limit), the ones the stage's own CONFIG, menu and choices play.
// Choices: the stage's choice menu (choices.cjs BorrowChoices), the player's own line (StageLeaseInput) draws in it.
// useOverlay: the host's one popup stack (inline-field.js useOverlay, ui-design §三.16), which useLayer puts a card's popovers in.
function createStageLeaseHud({React, ReactDOM, Boundary, PackImage, surfaceSounds, searchFigures, sounds, Choices, useOverlay, ResizeObserver, MutationObserver, foreground}) {
let facesContext;
// Created on first use: non-UI consumers load the bundle without React's component runtime.
function faces() { return facesContext ||= React.createContext(null); }
// A name with no figure still needs to be told apart at a glance: it gets a colour of its own, stable for the name (a hue
// from the name's characters), where a figure has its image colour.
function leaseNameColor(name) {
    let hash = 2166136261;
    for (const char of String(name || '')) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return 'hsl(' + ((hash >>> 0) % 360) + ' 42% 46%)';
}
// A picture over its stand-in (Avatar, FigurePortrait): whether the img inside `box` is on screen. 'shown' - there within
// PICTURE_GRACE_MS of the first look (decoded, cached: a face a seat row mounts with), drawn at once with no stand-in and no
// fade; null - within that grace, still loading, drawn as is (nothing yet); 'waiting' - past the grace and still loading, the
// stand-in covers it; 'arrived' - loaded since, the two cross-fade; 'failed' - it will not load, the stand-in stays. Load and
// error are caught on the box in the capture phase, so an img PackImage swaps underneath (its cached bitmap for the source)
// is followed too.
const PICTURE_GRACE_MS = 120;
function usePictureArrival(box, key) {
    const [seen, setSeen] = React.useState({key: null, phase: null});
    (React.useLayoutEffect || React.useEffect)(() => {
        const node = box.current;
        if (!node || !key) return;
        let graced = false;
        // a picture once shown stays so (a cached bitmap swapped in under it is not a second arrival)
        const set = phase => setSeen(prev => prev.key === key && (prev.phase === phase || prev.phase === 'shown') ? prev : {key, phase});
        const look = () => {
            const img = node.querySelector('img');
            if (!img) return;
            if (img.complete) set(img.naturalWidth ? (graced ? 'arrived' : 'shown') : 'failed');
            else if (graced) setSeen(prev => prev.key === key && prev.phase ? prev : {key, phase: 'waiting'});
        };
        setSeen({key, phase: null});
        look();
        const timer = setTimeout(() => { graced = true; look(); }, PICTURE_GRACE_MS);
        node.addEventListener('load', look, true); node.addEventListener('error', look, true);
        return () => { clearTimeout(timer); node.removeEventListener('load', look, true); node.removeEventListener('error', look, true); };
    }, [key]);
    return seen.key === key ? seen.phase : null;
}
// 图片预读: a card's own pictures (its assetUrl art: a panel's frame, a board's scene) fetched and decoded once per page, the
// stage's one cache for them. preloadImages(urls) → a promise settled once each is decoded or has failed (a failed one counts
// as done: the card's fallback shows). useImagesReady(urls, cap = 700) → whether the card may show what paints them: true at
// once when every one is decoded already (a page opened again does not wait or fade), else once they are or after cap ms at
// the latest (a slow disk never holds a page back). Once ready it stays so for the part that asked: urls changing later (a
// board switched) are fetched, but the page does not go back to waiting.
const imageLoads = new Map(), imagesDone = new Set();
function preloadImage(url) {
    if (!url || imagesDone.has(url)) return Promise.resolve();
    if (!imageLoads.has(url)) {
        const img = document.createElement('img');
        img.decoding = 'async';
        const loaded = new Promise(resolve => { img.onload = resolve; img.onerror = resolve; });
        img.src = url;
        imageLoads.set(url, loaded.then(() => img.decode()).catch(() => {}).then(() => { imagesDone.add(url); imageLoads.delete(url); }));
    }
    return imageLoads.get(url);
}
function preloadImages(urls) { return Promise.all((urls || []).filter(Boolean).map(preloadImage)).then(() => {}); }
function useImagesReady(urls, cap = 700) {
    const list = (urls || []).filter(Boolean), key = list.join('\n');
    const decoded = list.every(url => imagesDone.has(url));
    const [ready, setReady] = React.useState(decoded);
    React.useEffect(() => {
        if (decoded) { setReady(true); return; }
        let live = true;
        const done = () => { if (live) setReady(true); };
        const timer = ready ? null : setTimeout(done, cap);
        preloadImages(list).then(done);
        return () => { live = false; clearTimeout(timer); };
    }, [key]);
    return ready || decoded;
}
// The stand-in layer over a picture: on top while the picture waits, fading out as it arrives, gone once it has shown.
function standInLayer(h, phase, standIn) {
    if (!standIn || (phase !== 'waiting' && phase !== 'arrived')) return null;
    return h('span', {className: 'fork-gal-lease-standin', 'data-fk-layer': '', 'aria-hidden': true}, standIn);
}
// The card's avatar: a resolved figure's portrait, else the stand-in - the card's `fallback` (its own effigy for a name it has
// no face for) or the stage's silhouette on a disc of the name's colour. The stand-in also covers the portrait while it loads
// (then cross-fades) and stays where it fails, so a seat is never an empty disc.
function Avatar({name, size, fallback}) {
    const h = React.createElement, px = size || 32;
    const row = React.useContext(faces())?.get(name), face = row?.face;
    const box = React.useRef(null), phase = usePictureArrival(box, face?.src || '');
    const style = {width: px + 'px', height: px + 'px'};
    const standIn = fallback ?? h('svg', {viewBox: '0 0 64 64', className: 'fork-gal-lease-avatar-silhouette'},
        h('circle', {cx: 32, cy: 25, r: 12}), h('path', {d: 'M9 64c0-15 10-24 23-24s23 9 23 24z'}));
    const placeholder = {...style, '--face-color': row?.color || leaseNameColor(name)};
    if (!face?.src || phase === 'failed') return h('span', {'data-lease-face': name, className: 'fork-gal-lease-avatar is-placeholder', style: placeholder, 'aria-hidden': true}, standIn);
    return h('span', {ref: box, 'data-lease-face': name, className: 'fork-gal-lease-avatar' + (phase === 'waiting' || phase === 'arrived' ? ' is-' + phase : ''), style: placeholder, 'aria-hidden': true},
        // Stage pins already hold a decoded avatar bitmap. Don't encode a second transcript thumbnail and swap it in after reveal.
        h(PackImage, {key: face.src, identity: face.identity, src: face.src, crop: face.crop, className: 'fork-gal-lease-avatar-img', alt: ''}),
        standInLayer(h, phase, standIn));
}// displayed: null or {lineId, speaker: string|null}, the text box's visible line (including backward navigation).
// read remains the monotonic read high-water mark for pacing; it is not the visible speaker.
// A wheel over a card panel that scrolls (a sheet, a result list) is that panel's, at its top or end too: it never reaches
// the stage's wheel gestures (up opens the log, down turns a page), like the stage's own scrolling overlays.
function leaseScrollOwner(target, layer) {
    for (let node = target; node && node !== layer; node = node.parentElement) {
        const overflow = node.ownerDocument.defaultView.getComputedStyle(node).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node;
    }
    return null;
}
// openHistory opens the stage's 履历 (a card's own button for it, e.g. on a result screen).
// controls: the stage's top-bar controls (controller.cjs stageControls), the card's stageControls, always given: [{id, label,
// icon, onSelect(anchor?), active?, disabled?, badge?, detail?}]. chrome: 'card' on a whole-stage screen whose scene draws them
// itself (scene chrome: 'card'), and the container says so (data-stage-chrome). toolsShown, the card's stageToolsShown: whether
// the stage's top bar on screen carries its tools (every control but menu and exit) - false only on a card-chrome phone
// screen, where the stage draws no top bar; a card-chrome desktop keeps them at the top centre (the card draws menu and exit).
// parts, the card's: the names of the panel frames the skin draws (skin art.parts), each one's numbers set on the stage as
// --gal-part-<name>-* (skin-adapter.cjs); a card draws its frame from them where the skin has it, its own look where not.
// useLayer(open, nodes, close), the card's: a popover of the card's own (a menu, a seat editor, a sheet) in the one popup stack the
// stage's and the host's popups share, while open is true. nodes() → the elements that count as inside it (the popover and the
// button that opened it). Esc or a press outside closes the topmost layer only, in opening order - a list inside the popover
// (FigureInput's suggestions) before the popover, the popover before the stage's menu - and calls close(reason), reason
// 'escape' or 'outside' ('escape': the card returns focus to the opener), and for 'outside' the element pressed (a card that
// opens something else there lets that one sound instead of a close). The press that closes a layer does nothing else on the
// stage: it does not turn the page; a press on a control (a seat, a button) still acts. The card adds no Esc or outside
// listener of its own.
// Focus goes with the layer: the element focused as it opens (the opener: the button pressed, or the name box typed in) is
// remembered; once it is drawn and placed (the task after it opens), unless focus already sits in it or the player is typing in the opener, the layer's
// pressed / checked / selected control, else its first control, takes focus. When it closes with focus inside it (or lost
// with it), focus goes back to the opener. While any layer is open the stage turns no page (layerOpen: input.cjs, the
// stage's click and wheel): Enter and Space press the layer's focused control, as a keyboard user expects.
const LAYER_CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';
const LAYER_CURRENT = '[aria-pressed="true"], [aria-checked="true"], [aria-selected="true"]';
const openLayers = new Set(), layerWatchers = new Set();
function layerOpen() { return openLayers.size > 0; }
function watchLayers(fn) { layerWatchers.add(fn); return () => layerWatchers.delete(fn); }
const layersChanged = () => { for (const fn of layerWatchers) fn(); };
const editable = node => !!node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName));
function useLayer(open, nodes, close) {
    React.useEffect(watchPresses, []);
    const opener = React.useRef(null), latest = React.useRef(nodes);
    latest.current = nodes;
    // read while rendering the open: no effect of the layer's own (a card focusing its first option) has moved focus yet
    const was = React.useRef(false);
    if (open && !was.current) opener.current = document.activeElement;
    was.current = open;
    React.useEffect(() => {
        if (!open) return;
        const entry = {};
        openLayers.add(entry);
        layersChanged();
        const from = opener.current;
        const inside = () => latest.current().filter(node => node && !node.contains(from));
        const timer = setTimeout(() => {
            const parts = inside(), active = document.activeElement;
            if (editable(from) || parts.some(node => node.contains(active))) return;
            const target = parts.map(node => [...node.querySelectorAll(LAYER_CURRENT)].find(el => el.matches(LAYER_CONTROLS))).find(Boolean)
                || parts.map(node => node.querySelector(LAYER_CONTROLS)).find(Boolean);
            target?.focus({preventScroll: true});
        }, 0);
        return () => {
            clearTimeout(timer);
            openLayers.delete(entry);
            layersChanged();
            const active = document.activeElement;
            const lost = !active || active === document.body || inside().some(node => node.contains(active));
            if (lost && from?.isConnected && from !== document.body && from !== active) from.focus({preventScroll: true});
        };
    }, [open]);
    useOverlay(open, nodes, reason => { if (reason === 'outside') holdPageTurn(); close(reason, reason === 'outside' ? pressed : undefined); });
}
// the element of the press under way: the window sees it before the popup stack does (document, capture)
let pressed = null, watching = false;
function watchPresses() {
    if (watching) return;
    watching = true;
    window.addEventListener('pointerdown', event => { pressed = event.target; }, true);
}
// The click that ends the press which closed a layer: not a page turn (controller.cjs, the stage's click). A press with no click
// (a drag off) leaves no hold behind: it is lifted once the press is over.
function holdPageTurn() {
    const hold = event => { if (!event.target?.closest?.('button, a, input, textarea, select, [role=button]')) { event.stopPropagation(); event.preventDefault(); } };
    const lift = () => setTimeout(() => window.removeEventListener('click', hold, true), 0);
    window.addEventListener('click', hold, true);
    window.addEventListener('pointerup', lift, {capture: true, once: true});
    window.addEventListener('pointercancel', lift, {capture: true, once: true});
}
// The stage's own controls over the top of the card's region, measured from what it keeps drawn there (a skin's drawn buttons
// - one jewel in a phone's corner -, the top bar's menu control and badged entries; the rest of the bar only when the player
// keeps it shown, CONFIG 顶栏按钮 / hud.reveal 'always': otherwise it is a passing reveal over the screen, as over a story's
// scene, not a row to keep free): --lease-corner-w / --lease-corner-h, the block they take in the top-right corner (from the
// region's right and top edges), --lease-left-h, how far down they reach on the left half (0px when nothing is drawn there).
// A card sets its own top pieces by them rather than keeping free a whole row a skin leaves empty (owner 12-10: 「ui左上角怎么
// 空格？」). Measured when the stage resizes or its top entries change, never per frame.
const TOP_DRAWN = ':scope > .fork-gal-topbar :is(button, .fork-gal-hud-line, .fork-gal-history-direction):not(.fork-gal-notices *, [data-level="popover"] *), :scope > .fork-stage-skin-buttons > :not(.fork-stage-skin-decor)';
// (themes.css «stage top bar reveal»: what the bar hides until it is revealed)
const TOP_REVEAL = '.fork-gal-hud-line, .fork-gal-quit, .fork-stage-entry:not([data-attention]) > *';
function useStageCorner(ref, on, layout) {
    React.useLayoutEffect(() => {
        const hud = ref.current, stage = hud?.parentElement;
        // (the stage's observers, entry.js; a host without them - a unit test's document - does not measure)
        if (!on || !hud || !stage || !ResizeObserver) return;
        let frame = 0, active = true;
        const size = new ResizeObserver(() => schedule()), moves = new MutationObserver(() => schedule());
        const measure = () => {
            frame = 0;
            if (!active) return;
            const own = hud.getBoundingClientRect(), mid = own.left + own.width / 2, kept = stage.getAttribute('data-hud') === 'always';
            let cornerLeft = own.right, cornerBottom = own.top, leftBottom = own.top;
            size.disconnect();
            size.observe(stage);
            for (const node of stage.querySelectorAll(TOP_DRAWN)) {
                if (!kept && node.closest(TOP_REVEAL)) continue;
                size.observe(node);
                const box = node.getBoundingClientRect();
                if (!box.width || !box.height || getComputedStyle(node).visibility === 'hidden') continue;
                if (box.left + box.width / 2 >= mid) { cornerLeft = Math.min(cornerLeft, box.left); cornerBottom = Math.max(cornerBottom, box.bottom); }
                else leftBottom = Math.max(leftBottom, box.bottom);
            }
            hud.style.setProperty('--lease-corner-w', Math.ceil(own.right - cornerLeft) + 'px');
            hud.style.setProperty('--lease-corner-h', Math.ceil(cornerBottom - own.top) + 'px');
            hud.style.setProperty('--lease-left-h', Math.ceil(leftBottom - own.top) + 'px');
        };
        const schedule = () => { if (active && !frame) frame = foreground.requestAnimationFrame(measure); };
        // (the stage's class: a whole-stage screen puts the top bar's entries away or brings them back; data-hud: kept shown or not)
        moves.observe(stage, {childList: true, attributes: true, attributeFilter: ['class', 'data-hud']});
        for (const node of stage.querySelectorAll(':scope > :is(.fork-gal-topbar, .fork-stage-skin-buttons)')) moves.observe(node, {childList: true, subtree: true});
        measure();
        return () => { active = false; size.disconnect(); moves.disconnect(); if (frame) foreground.cancelAnimationFrame(frame); };
    }, [on, layout]);
}
// performPage(pageId, cue): one of the card's own pages performs over the scene (status-panel.cjs Performance, the dice mod's
// ruling pages' path), resolving when it is over; absent without card pages. openPage(pageId): opens one of the card's own
// pages over the stage, as its 舞台菜单 row page:<id> does (the page reads and drives the game: DshCardPage.game / advance);
// rejects when the card has no such page; absent without card pages.
function StageLeaseHud({lease, capabilities, rows, device, read, displayed, openHistory, openPhone, controls, toolsShown, chrome, parts, performPage, openPage}) {
    const h = React.createElement;
    const pluginCaps = lease?.props?.capabilities;
    const available = React.useMemo(() => Object.freeze({...pluginCaps, ...capabilities,
        navigation: Object.freeze({openPage, openHistory, openPhone, performPage})
    }), [pluginCaps, capabilities, openPage, openHistory, openPhone, performPage]);
    const map = React.useMemo(() => new Map((rows || []).map(row => [row.name, {face: row.face, still: row.still, pack:row.pack, color: row.color || leaseNameColor(row.name)}])), [rows]);
    // a popover of the card's open (useLayer): the HUD lifts over the choices and the game's input (themes.css «Mod UI bands»)
    const lifted = React.useSyncExternalStore(watchLayers, layerOpen);
    const region = React.useRef(null);
    useStageCorner(region, Boolean(lease?.hud), device + ':' + chrome);
    if (!lease?.hud) return null;
    return h('div', {ref: region, className: 'fork-gal-lease-hud', 'data-device': device, 'data-stage-chrome': chrome, 'data-layer-open': lifted ? '' : undefined,
        onWheel: event => { if (leaseScrollOwner(event.target, event.currentTarget)) event.stopPropagation(); }},
        h(faces().Provider, {value: map},
            h(Boundary, {key: lease.owner, owner: lease.owner, fallback: h('p', {className: 'fork-gal-lease-hud-error', role: 'status'}, (globalThis.__dshTavernT?.("stageLeaseHud.d28d2b0d") ?? "玩法面板出错了，舞台仍可继续"))},
                h(lease.hud, {...lease.props, capabilities: available, read, displayed, device, openHistory, openPhone, performPage, openPage, stageControls: controls, stageToolsShown: toolsShown, parts, Avatar, Seats, Button, uiSound: surfaceSounds?.ui, useUiSounds, playSound: surfaceSounds?.playUrl, preloadSounds: surfaceSounds?.preloadUrls, useLayer, preloadImages, useImagesReady, FigureInput, FigureFace, FigurePortrait, FigureSource}))));
}
// uiSound(cue): one of the stage's interface cues (open, close, move - a hover or a focus step, confirm, cancel, toggle, choice)
// for a card's own control, through the same sounds: the skin's palette, the 界面音效 level and mute, the foreground gate and its
// spacing (a hover at most every 150 ms and never just after another cue, the rest 60 ms). → whether it sounded. A card's game
// sounds (a kill, a vote) stay its own (playSound).
// useUiSounds(ref), the card's: the controls inside ref sound as the stage's own panels' do (CONFIG, the mixer, dialogs), by
// the same rule: a click on a tab confirms, a radio, switch or pressed toggle toggles, an explicit data-ui-sfx (one of the
// cues; "" none) wins; a range or checkbox toggles on change; a plain button says nothing unless it names its cue. A hover
// says move: once on entering a control, as the stage's menu rows do. The card writes no sound rule of its own.
function useUiSounds(ref) {
    // bound to the element ref holds after each render: a panel that mounts its root later (nothing drawn until its data
    // arrives) or swaps it is bound then
    const bound = React.useRef(null);
    React.useEffect(() => {
        const node = ref.current;
        if (node === (bound.current?.node ?? null)) return;
        bound.current?.off();
        bound.current = node ? {node, off: bindUiSounds(node)} : null;
    });
    React.useEffect(() => () => { bound.current?.off(); bound.current = null; }, []);
}
function bindUiSounds(node) {
    const unbind = sounds.bind(node);
    const over = event => {
        const control = event.target.closest?.('button, [role=tab], [role=radio], [role=switch], [data-ui-sfx]');
        if (!control || !node.contains(control) || control.contains(event.relatedTarget) || control.disabled || control.getAttribute('aria-disabled') === 'true' || control.getAttribute('data-ui-sfx') === '') return;
        sounds.play('move');
    };
    node.addEventListener('pointerover', over);
    return () => { unbind(); node.removeEventListener('pointerover', over); };
}
// The stage's own button for a card's panel (继续, 确定): it looks and sounds as the stage's buttons do in the skin on show - the
// skin's drawn confirm button (art.confirm.button) where it has one, else the stage's plain button in the skin's palette
// (themes.css «lease button») - and the card writes neither a sound nor a style for it. One activation (a click, Enter or
// Space) plays one cue and calls onClick once; while the promise onClick returns is pending, further activations do nothing
// (no second cue, no second submit). sound: the cue, one of the stage's interface cues (default 'confirm'; 'open', 'close',
// 'cancel', 'toggle'), null for none. A disabled button is silent. The click stays the card's: it never turns the stage's page.
function Button({onClick, sound = 'confirm', disabled, className, children, ...rest}) {
    const h = React.createElement, running = React.useRef(false);
    const [pending, setPending] = React.useState(false);
    const activate = event => {
        event.stopPropagation();
        if (running.current) return;
        if (sound) sounds.play(sound);
        const result = onClick?.(event);
        if (typeof result?.then !== 'function') return;
        running.current = true; setPending(true);
        result.then(settle, settle);
    };
    const settle = () => { running.current = false; setPending(false); };
    return h('button', {...rest, type: 'button', className: 'fork-gal-lease-button' + (className ? ' ' + className : ''), disabled,
        'aria-busy': pending || undefined, 'aria-disabled': pending || undefined, onClick: activate}, children);
}
// A name's figure as a picture, not a face: its whole static 差分 (the library thumbnail of the still: 1024 px, or 2048 px when
// the picture as laid - the box's height over the head's share, in device pixels - is taller than that, the box measured once
// as it mounts) laid in a box the card sizes and clips (a tarot card, a dossier): the head's top at `top` of the box (fraction,
// default .14), the head `head` of the box's height tall (default .2), centred on the head. Laid by CSS from the head box. A name with
// no picture, or one that fails to load, draws `fallback` (the card's own stand-in), or nothing. While the picture loads
// `standIn` (default: fallback) covers it and the two cross-fade as it arrives - give it apart from fallback when the card
// tells "no figure" by its fallback being drawn.
function FigurePortrait({name, className, top = .14, head = .2, fallback = null, standIn = fallback}) {
    const h = React.createElement;
    const still = React.useContext(faces())?.get(name)?.still;
    if (!still?.hash) return fallback;
    return h(PortraitPicture, {key: JSON.stringify([name, still.packId, still.hash]), still, className, top, head, fallback, standIn});
}
function PortraitPicture({still, className, top, head, fallback, standIn}) {
    const h = React.createElement;
    const height = head / Math.max(.02, still.head.chin - still.head.top);
    const box = React.useRef(null), [size, setSize] = React.useState(0);
    // Only upgrade the current picture. A new figure mounts with its own measurement.
    (React.useLayoutEffect || React.useEffect)(() => {
        const node = box.current;
        if (!node || size === 2048) return;
        let media;
        const measure = () => {
            media?.removeEventListener('change', measure);
            const ratio = window.devicePixelRatio || 1;
            if (node.offsetHeight * height * ratio > 1024) return setSize(2048);
            if (!size) setSize(1024);
            media = window.matchMedia(`(resolution: ${ratio}dppx)`);
            media.addEventListener('change', measure);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => { observer.disconnect(); media?.removeEventListener('change', measure); };
    }, [height, size]);
    const src = size ? '/api/dsh-asset-library/v2/thumbnail?v=2&size=' + size + '&packId=' + encodeURIComponent(still.packId) + '&hash=' + encodeURIComponent(still.hash) : '';
    const phase = usePictureArrival(box, src && still.hash);
    if (phase === 'failed') return fallback;
    return h('span', {ref: box, className: 'fork-gal-lease-portrait' + (className ? ' ' + className : '') + (phase === 'waiting' || phase === 'arrived' ? ' is-' + phase : ''), 'aria-hidden': true},
        src ? h('img', {src, alt: '', draggable: false, decoding: 'async',
            style: {height: height * 100 + '%', top: (top - still.head.top * height) * 100 + '%', transform: 'translateX(' + (-still.head.x * 100) + '%)'}}) : null,
        standInLayer(h, phase, standIn));
}// A searched figure's face (searchFigures face {src, crop}), as Avatar draws one; without a face, the name's silhouette.
function FigureFace({face, name, size, fallback}) {
    const h = React.createElement, px = size || 32, style = {width: px + 'px', height: px + 'px'};
    if (!face?.src) return h(Avatar, {name, size, fallback});
    return h('span', {className: 'fork-gal-lease-avatar', style, 'aria-hidden': true},
        h(PackImage, {identity: face.src, src: face.src, crop: face.crop, className: 'fork-gal-lease-avatar-img', alt: ''}));
}
// The figures this machine's player picked lately, newest first (a machine preference, never on a card): FigureInput lists
// them first within a match tier.
const RECENT_FIGURES_KEY = 'dsh-tavern:recent-figures', RECENT_FIGURES_MAX = 16;
function recentFigures() {
    try { const list = JSON.parse(localStorage.getItem(RECENT_FIGURES_KEY) || '[]'); return Array.isArray(list) ? list : []; } catch (_) { return []; }
}
function rememberFigure(ref) {
    const list = [ref, ...recentFigures().filter(row => row?.packId !== ref.packId || row?.figureId !== ref.figureId)].slice(0, RECENT_FIGURES_MAX);
    try { localStorage.setItem(RECENT_FIGURES_KEY, JSON.stringify(list)); } catch (_) {}
}
// 人物联想: a name box that, as the player types, lists the library figures whose name or alias contains the text (face,
// name, the alias that matched, pack): the whole text first, then its start, then anywhere; within each, the figures the
// card prefers (prefer: refs, e.g. the ones already seated) and the ones picked lately on this machine. Only the player's
// choice picks a figure: a click, or ↑↓ to an item and Enter. onPick({name, figure, face}) - the card binds that figure to
// the name (scene.figures), no lookup by name. Typing (onChange(text)) only ever changes the text and the list: the name
// stays as typed, whatever it matches, and a name the library does not have is played by that name. Enter with no item
// chosen and Esc close the list. The list is drawn in the HUD layer, so the card's scrolling panel never clips it. It is a layer
// of its own (useLayer) over the card's popover it sits in: Esc or a press outside closes the list first, the popover stays.
// props: value, onChange, onPick, prefer, and the input's own className, placeholder, maxLength, aria-label, disabled.
const FIGURE_SEARCH_DELAY = 120;
function FigureInput({value, onChange, onPick, prefer, className, placeholder, maxLength, disabled, ...rest}) {
    const h = React.createElement;
    const field = React.useRef(null), listId = React.useId();
    const [open, setOpen] = React.useState(false), [results, setResults] = React.useState([]), [active, setActive] = React.useState(-1);
    const [box, setBox] = React.useState(null);
    const query = String(value || '').trim();
    const preferKey = JSON.stringify(prefer || []);
    React.useEffect(() => {
        if (!open || !query) { setResults([]); return; }
        let live = true;
        const timer = setTimeout(() => {
            Promise.resolve(searchFigures(query, [...(prefer || []), ...recentFigures()])).then(found => { if (live) { setResults(found || []); setActive(-1); } },
                () => { if (live) setResults([]); });
        }, FIGURE_SEARCH_DELAY);
        return () => { live = false; clearTimeout(timer); };
    }, [open, query, preferKey]);
    const shown = open && results.length > 0;
    const listRef = React.useRef(null);
    useLayer(shown, () => [field.current, listRef.current], () => setOpen(false));
    // where the list goes: under the box, in the HUD layer's own coordinates
    React.useLayoutEffect(() => {
        if (!shown || !field.current) { setBox(null); return; }
        const layer = field.current.closest('.fork-gal-lease-hud') || field.current.closest('[data-game-cast]')?.parentElement;
        if (!layer) { setBox(null); return; }
        const place = () => {
            const at = field.current.getBoundingClientRect(), base = layer.getBoundingClientRect();
            const below = base.bottom - at.bottom, up = below < 220 && at.top - base.top > below;
            setBox({layer, left: at.left - base.left, width: Math.max(at.width, 220), ...(up ? {bottom: base.bottom - at.top + 4} : {top: at.bottom - base.top + 4})});
        };
        place();
        const scroller = field.current.closest('[class*="scroll"]') || window;
        scroller.addEventListener('scroll', place, {passive: true});
        window.addEventListener('resize', place);
        return () => { scroller.removeEventListener('scroll', place); window.removeEventListener('resize', place); };
    }, [shown, results]);
    const pick = item => {
        setOpen(false);
        rememberFigure(item.figure);
        onPick?.({name: item.name, figure: item.figure, face: item.face, pack:item.pack});
    };
    const chosen = active >= 0 && active < results.length ? active : -1;
    const onKeyDown = event => {
        if (!shown) { if (event.key === 'ArrowDown' && query) { setOpen(true); event.preventDefault(); event.stopPropagation(); } return; }
        if (event.key === 'ArrowDown') setActive(index => (index + 1) % results.length);
        else if (event.key === 'ArrowUp') setActive(index => (index <= 0 ? results.length : index) - 1);
        else if (event.key === 'Enter') { if (chosen >= 0) pick(results[chosen]); else setOpen(false); }
        else if (event.key === 'Escape') setOpen(false);
        else return;
        event.preventDefault(); event.stopPropagation();
    };
    const list = shown && box ? h('ul', {ref: listRef, id: listId, role: 'listbox', className: 'fork-gal-figure-list', 'aria-label': (globalThis.__dshTavernT?.("stageLeaseHud.cc638808") ?? "素材库里的人物"),
        style: {left: box.left + 'px', width: box.width + 'px', top: box.top != null ? box.top + 'px' : undefined, bottom: box.bottom != null ? box.bottom + 'px' : undefined},
        onMouseDown: event => event.preventDefault()},
        results.map((item, index) => h('li', {key: item.figure.packId + '/' + item.figure.figureId, id: listId + '-' + index, role: 'option',
            'aria-selected': index === chosen, className: 'fork-gal-figure-option', onMouseEnter: () => setActive(index), onClick: () => pick(item)},
            h(FigureFace, {face: item.face, name: item.name, size: 30}),
            h('span', {className: 'fork-gal-figure-text'},
                h('b', null, item.name, item.alias ? h('small', null, '（' + item.alias + '）') : null),
                h('span', null, item.pack || ''))))) : null;
    return h(React.Fragment, null,
        h('input', {...rest, ref: field, type: 'text', className, placeholder, maxLength, disabled, value: value || '', autoComplete: 'off',
            role: 'combobox', 'aria-expanded': shown, 'aria-controls': shown ? listId : undefined, 'aria-autocomplete': 'list',
            'aria-activedescendant': shown && chosen >= 0 ? listId + '-' + chosen : undefined,
            onChange: event => { setResults([]); setOpen(true); onChange?.(event.target.value); },
            onFocus: () => setOpen(true), onBlur: () => setOpen(false), onKeyDown}),
        list && ReactDOM?.createPortal ? ReactDOM.createPortal(list, box.layer) : null);
}
// The seats of a multi-player game (座位): one medallion per player - the avatar in a ring of the figure's image colour,
// the seat number, the name. layout 'arc': across the top; 'rows': two rows (a phone); 'sides': down the stage's two edges,
// the first half up the left from the bottom and the rest down the right (round the table clockwise), each column's middle
// bowed in a little, the names facing inward (under the medallion on a phone). A seat keeps its place in every phase: who
// speaks, is picked, is next or is out shows on its medallion (light, colour), never by moving or resizing it. The card
// gives the state; the stage draws it in the skin's tokens, the speaking seat's voice right of its name (SeatVoice). A pickable or clickable seat is a button (onPick(key, element)); the others are not.
// seats: [{key, name, number?, caption?, self?, out?, speaking?, next?, picked?, pickable?, clickable?, dim?, fx?}] (fx: SeatFx below; renderFx?(fx, seat): what the card draws in it)
// (pickable: a target of the action now, lit; clickable: a button all the same, e.g. to open the card's notes on it)
// frame?: {tint, base?, width?, height?} images (the card's ring art, its ring centred on the avatar; width and height in
// avatars, default 1.5): tint is a grey shape coloured with the seat's colour (its shading kept), base is drawn over it
// unchanged (gold rims, gems). decorate?(seat): the card's own marks inside the medallion.
// size: the avatar's px (default 72; 44 on a phone); in 'sides' at most that, smaller when a column would not fit (themes.css).
// The speaking seat's voice right of its name: a speaker in the figure's image colour (--seat-color, the bubble's colour), its
// sound waves running while the text box speaks the line (voice playing or text typing, .fork-gal-box.is-speaking; themes.css).
function SeatVoice() {
    const h = React.createElement;
    return h('span', {className: 'fork-gal-seat-voice', 'data-part': 'voice', 'aria-hidden': true},
        h('svg', {viewBox: '0 0 24 24'},
            h('path', {className: 'fork-gal-seat-voice-body', d: 'M3 9.2h3.6L11.4 5v14l-4.8-4.2H3z'}),
            h('path', {className: 'fork-gal-seat-voice-wave is-1', d: 'M14.4 9.4a3.6 3.6 0 0 1 0 5.2'}),
            h('path', {className: 'fork-gal-seat-voice-wave is-2', d: 'M16.9 7.1a7 7 0 0 1 0 9.8'}),
            h('path', {className: 'fork-gal-seat-voice-wave is-3', d: 'M19.4 4.8a10.4 10.4 0 0 1 0 14.4'})));
}
// seat.fx: {key, kind, ms, to?} - a one-shot layer of the card's own on one medallion (a game's action landing on a seat). The
// card names its kind (data-fx, its own stylesheet animates it), how long it plays (ms, 100..5000) and draws what is in it
// (Seats renderFx(fx, seat)); the stage plays a key once - not again on a re-render, a replay, a rollback or a reload (the
// keys played are kept in browser storage, the last 128; put the game's id in the key) - and takes the layer away when ms
// has passed. to: another seat's key - the layer runs from this medallion's centre to that one's (a flying arrow, a thread,
// a badge handed over, a duel's slash): it starts at this centre, is --fx-len long along --fx-angle, and --fx-dx / --fx-dy
// are the far end from the start (px), so the card can draw a line along it or move a mark from 0 to the end. Under 减少动态
// the layer only fades in and out and the card's animations inside it are stilled (themes.css). A kind that is not a short
// word, a key not a short text, an ms out of range or a to that names no other seat (that layer is drawn on its own seat):
// no effect / no run.
const SEAT_FX_LEDGER = 'dsh-tavern:stage-lease-seat-fx';
const seatFxWord = value => typeof value === 'string' && value.trim() !== '' && value.length <= 120;
function SeatFx({fx, seat, renderFx}) {
    const h = React.createElement;
    const valid = fx && seatFxWord(fx.key) && seatFxWord(fx.kind) && fx.kind.length <= 40 && Number.isFinite(fx.ms) && fx.ms >= 100 && fx.ms <= 5000;
    const key = valid ? fx.key : '';
    const [playing, setPlaying] = React.useState(''), [run, setRun] = React.useState(null), layer = React.useRef(null);
    React.useEffect(() => {
        if (!key) return;
        let spent = [];
        try { spent = JSON.parse(localStorage.getItem(SEAT_FX_LEDGER) || '[]'); } catch (_) {}
        if (spent.includes(key)) return;
        try { localStorage.setItem(SEAT_FX_LEDGER, JSON.stringify([...spent, key].slice(-128))); } catch (_) {}
        setPlaying(key);
        const timer = setTimeout(() => setPlaying(''), fx.ms);
        return () => { clearTimeout(timer); setPlaying(''); };
    }, [key]);
    const to = playing && fx.to != null && String(fx.to) !== String(seat.key) ? String(fx.to) : null;
    React.useLayoutEffect(() => {
        if (!to || !layer.current) { setRun(null); return; }
        const from = layer.current.closest('.fork-gal-seat-medal');
        const target = [...from.closest('.fork-gal-seats').querySelectorAll('.fork-gal-seat')].find(item => item.dataset.seat === to)?.querySelector('.fork-gal-seat-medal');
        if (!target) { setRun(null); return; }
        const a = from.getBoundingClientRect(), b = target.getBoundingClientRect();
        const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
        setRun({dx, dy, len: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI});
    }, [to, playing]);
    if (!playing || playing !== key) return null;
    const travel = to && run;
    return h('span', {ref: layer, className: 'fork-gal-seat-fx' + (travel ? ' is-run' : ''), 'data-part': 'fx', 'data-fk-layer': '', 'data-fx': fx.kind, 'data-run': travel ? '' : undefined, 'aria-hidden': true,
        style: {'--seat-fx-ms': fx.ms + 'ms', ...(travel ? {'--fx-dx': run.dx.toFixed(1) + 'px', '--fx-dy': run.dy.toFixed(1) + 'px', '--fx-len': run.len.toFixed(1) + 'px', '--fx-angle': run.angle.toFixed(2) + 'deg'} : null)}},
        typeof renderFx === 'function' ? renderFx(fx, seat) : null);
}// fallback(seat): the card's stand-in for a seat's face (Avatar's fallback), where the stage has none or until it loads.
// The parts a card may style (its own CSS, the --gal-ui-* and --seat-* variables) are named by data-part, the stable hooks:
// seats (the list), seat (one; data-seat, data-side, data-state, data-picked, data-pickable, data-dim, data-self), button (the
// pressable or labelled box), medal (the ring: face, frame, number and the card's decorations), tint and frame (the frame art's
// two layers), number, name, voice (the speaking seat's speaker) and fx (a one-shot layer; data-fx, data-run while it runs to
// another seat). The class names are the stage's own and may change; a card selects [data-part=…], never them.
function Seats({seats, layout, size, frame, decorate, renderVoice, renderFx, onPick, label, fallback}) {
    const h = React.createElement, colors = React.useContext(faces());
    const rows = layout === 'rows', sides = layout === 'sides', px = size || (rows ? 44 : 72), n = seats.length;
    const perRow = rows ? Math.ceil(n / 2) : n;
    const left = Math.ceil(n / 2), slots = Math.max(1, left - 1);
    return h('ol', {className: 'fork-gal-seats ' + (sides ? 'is-sides' : rows ? 'is-rows' : 'is-arc'), 'data-part': 'seats', 'data-layout': sides ? 'sides' : rows ? 'rows' : 'arc', 'aria-label': label || (globalThis.__dshTavernT?.("stageLeaseHud.d3b8067d") ?? "座位"), style: {'--seat-px': px + 'px', '--seat-px-max': px + 'px', '--seat-per-row': perRow, '--seat-slots': slots, '--seat-frame-w': frame?.width || 1.5, '--seat-frame-h': frame?.height || 1.5}},
        seats.map((seat, index) => {
            const row = rows ? Math.floor(index / perRow) : 0, col = rows ? index % perRow : index;
            const inRow = rows ? (row ? n - perRow : perRow) : n;
            const u = inRow > 1 ? col / (inRow - 1) : .5;
            // sides: in reading order - the left column top-down (1 at the top), then the right top-down; a shorter right column
            // set between the left's rows
            const side = index < left ? 0 : 1, slot = side ? index - left + (left - (n - left)) / 2 : index;
            const color = colors?.get(seat.name)?.color || leaseNameColor(seat.name);
            const state = seat.out ? 'out' : seat.speaking ? 'speaking' : seat.next ? 'next' : '';
            const flag = seat.speaking ? (globalThis.__dshTavernT?.("stageLeaseHud.8f37f484") ?? "发言中") : seat.next ? (globalThis.__dshTavernT?.("stageLeaseHud.bbc6c318") ?? "下一位") : '';
            const body = [
                h('span', {key: 'medal', className: 'fork-gal-seat-medal', 'data-part': 'medal'},
                    frame?.tint ? h('span', {className: 'fork-gal-seat-tint', 'data-part': 'tint', 'aria-hidden': true, style: {'--seat-tint': 'url("' + frame.tint + '")'}}) : null,
                    h(Avatar, {name: seat.name, size: px, fallback: typeof fallback === 'function' ? fallback(seat) : undefined}),
                    frame?.base ? h('img', {className: 'fork-gal-seat-base', 'data-part': 'frame', src: frame.base, alt: '', draggable: false}) : null,
                    seat.number != null ? h('span', {className: 'fork-gal-seat-no', 'data-part': 'number', 'aria-hidden': true}, seat.number) : null,
                    decorate ? decorate(seat) : null,
                    seat.fx ? h(SeatFx, {fx: seat.fx, seat, renderFx}) : null),
                h('span', {key: 'name', className: 'fork-gal-seat-name', 'data-part': 'name'}, seat.caption || seat.name, seat.speaking && !seat.out ? (typeof renderVoice === 'function' ? renderVoice(seat) : h(SeatVoice, null)) : null),
            ];
            const name = (seat.number != null ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseHud.5ae79585", { p0: seat.number }) : (seat.number + '号 ')) : '') + seat.name + (seat.out ? (globalThis.__dshTavernT?.("stageLeaseHud.bf34608e") ?? "，已出局") : '') + (flag ? '，' + flag : '');
            return h('li', {key: seat.key, className: 'fork-gal-seat', 'data-part': 'seat', 'data-state': state || undefined, 'data-picked': seat.picked ? '' : undefined,
                'data-pickable': seat.pickable ? '' : undefined, 'data-dim': seat.dim ? '' : undefined, 'data-self': seat.self ? '' : undefined, 'data-seat': seat.key, 'data-side': sides ? (side ? 'right' : 'left') : undefined,
                style: {'--seat-color': color, '--seat-u': u, '--seat-lift': (2 * u - 1) ** 2, '--seat-row': row,
                    ...(sides ? {'--seat-side': side, '--seat-slot': slot, '--seat-bow': Math.sin(Math.PI * slot / slots).toFixed(3)} : null)}},
                (seat.pickable || seat.clickable) && onPick
                    ? h('button', {type: 'button', className: 'fork-gal-seat-button', 'data-part': 'button', 'aria-pressed': Boolean(seat.picked), 'aria-label': name, onClick: event => { event.stopPropagation(); onPick(seat.key, event.currentTarget); }}, body)
                    : h('div', {className: 'fork-gal-seat-button', 'data-part': 'button', role: 'img', 'aria-label': name}, body));
        }));
}
// The player's own line (scene.input, lease-scene.cjs) is the stage's choice menu (choices.cjs BorrowChoices, the look of
// every story's 自由输入): the card's actions are its rows, the line its last row - the field already open - over the text
// box, which keeps the line read last in view. A draft seeded with input.value, replaced when the card gives another key or
// value (a seat picked writes 「投给 3 号」); Enter or the send control sends it. While the card answers (a promise) the
// menu waits.
function leaseInputKey(input) { return JSON.stringify([input.key ?? '', String(input.value ?? '')]); }
// The typed draft, one per session: {key, text} for the input key it was typed into. It lives here, not in the text box,
// so the box may come and go (a card's overlay, the reading panel, a jump back in 履历) and the words wait for it. It goes
// when sent (onSubmit not answering false) and when the session's lease no longer offers that input (settleDraft: the
// turn moved on, another key or value, the lease ended).
const drafts = new Map(), draftWatchers = new Set();
function writeDraft(session, entry) {
    if (entry) drafts.set(session, entry); else if (drafts.has(session)) drafts.delete(session); else return;
    draftWatchers.forEach(fn => fn());
}
function settleDraft(session, offeredKey) { if (drafts.has(session) && drafts.get(session).key !== offeredKey) writeDraft(session, null); }
const watchDrafts = fn => { draftWatchers.add(fn); return () => draftWatchers.delete(fn); };
function StageLeaseInput({input, session}) {
    const h = React.createElement, key = leaseInputKey(input);
    const draft = React.useSyncExternalStore(watchDrafts, () => drafts.get(session));
    const text = draft?.key === key ? draft.text : String(input.value ?? '');
    const [pending, setPending] = React.useState(false);
    // one answer at a time: a synchronous lock, so two activations in one frame (Enter twice, a row and the send) submit once
    const running = React.useRef(false);
    const run = async fn => {
        if (running.current) return;
        running.current = true; setPending(true);
        try { await fn(); } finally { running.current = false; setPending(false); }
    };
    const actions = input.actions || [];
    // an action is handed the words written so far (a skill armed for the line may add to them)
    return h(Choices, {lease: true, pending,
        choices: actions.map(action => ({id: action.id, label: action.label, icon: action.icon, pressed: action.pressed})),
        onPick: id => void run(() => actions.find(action => action.id === id).onSelect(text)),
        field: {text, placeholder: input.placeholder, sendLabel: input.submitLabel, className: input.className,
            onChange: value => writeDraft(session, {key, text: value}),
            onSend: () => void run(async () => { if (await input.onSubmit(text) !== false) settleDraft(session, null); })}});
}
function pageCast({read, revision}) {
    // figures: the library figure picked for a name; names: names to look up in the library as well (the one figure of exactly that name or alias)
    function Cast({figures, names, children}) {
        const generation = revision(), key = JSON.stringify([figures || {}, names || []]);
        const [snapshot, setSnapshot] = React.useState(null);
        React.useEffect(() => {
            let current = true;
            read(...JSON.parse(key)).then(rows => { if (current) setSnapshot({key, generation, rows:new Map(rows.map(row => [row.name, row]))}); });
            return () => { current = false; };
        }, [key, generation]);
        return React.createElement(faces().Provider, {value:snapshot?.key === key && snapshot.generation === generation ? snapshot.rows : null},
            React.createElement('div', {'data-game-cast':'', style:{display:'contents'}}, children));
    }
    return {Cast, Avatar, FigureInput, FigureFace, FigurePortrait, FigureSource};
}
function FigureSource({name}) { return React.useContext(faces())?.get(name)?.pack || null; }
return {pageCast, StageLeaseHud, Avatar, Seats, Button, uiSound: surfaceSounds?.ui, useUiSounds, useLayer, layerOpen, preloadImages, useImagesReady, StageLeaseInput, leaseInputKey, settleDraft, leaseNameColor, FigureInput, FigureFace, FigurePortrait};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageLeaseHud};
