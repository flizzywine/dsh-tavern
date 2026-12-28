'use strict';

function createStageNavigation({window, document, navigator, playCue, checkSetup, getSessionId, getSettings}) {
// The covered transcript stays mounted, but must not be forced back into layout by
// fullscreen, focus or host scroll sampling. content-visibility:hidden (theme.css,
// [data-fork-gal-covered]) skips its style/layout/paint and keeps it out of focus, find
// and the accessibility tree, while keeping the rendering state (styles, boxes, scroll
// offsets): leaving the stage repaints it instead of restyling ~20k nodes. Only the
// session roots are touched, so no document-wide style invalidation. Each root's box is
// pinned at its covered size, so a fullscreen resize cannot dirty the skipped layout and
// a forced host read inside it stays a cache hit.
const GAL_COVER_BOX = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'flex'];
let releaseCover = null;
function galUncover() { releaseCover?.(); }
// wholeApp (a phone or tablet, device.cjs galDevicePortable): the rest of the host app is covered too - every region beside
// the session on its way up to the app's root (sidebar, side panels, ...). The host's own :has() rules restyle every rendered
// element of the document whenever the stage inserts or removes one (a typed page, a measuring clone), so those regions are
// what a phone pays for on every page. Each region is its own cover: a host read inside one (a panel's polled visibility)
// restyles only that region, never the whole app. A desktop keeps them: its title strip's window drag region is in the app
// and works through the stage (drag regions go by position).
// iOS pans the page to show the keyboard for a text field on the stage (a card page's login box, the stage's input) and,
// once the keyboard is gone, can leave the document or visual viewport shifted vertically or horizontally: the stage's screen
// then sits offset with an empty strip or clipped chrome. Nothing behind the stage is meant to scroll while it stands, so
// whenever the visual viewport is back to the full unzoomed window (no keyboard up, no manual pinch-zoom) and any residual
// scroll/viewport offset remains, it settles back to (0, 0).
function galSettleViewport() {
    const viewport = window.visualViewport;
    if (viewport && (viewport.scale > 1.02 || viewport.height < window.innerHeight - 1)) return;
    if (window.scrollX || window.scrollY || viewport?.offsetTop || viewport?.offsetLeft) window.scrollTo(0, 0);
}
function galCoverPieces(node) {
    return window.getComputedStyle(node).display === 'contents' ? [...node.children].flatMap(galCoverPieces) : [node];
}
function galCoverChat({wholeApp = false} = {}) {
    if (releaseCover) return;
    const session = document.querySelector('[data-dsh-fork-session="play"]');
    const roots = [...document.querySelectorAll('[data-dsh-fork-session="play"] > *')];
    if (wholeApp && session) for (let node = session; node.parentElement && node.parentElement !== document.body; node = node.parentElement)
        for (const region of node.parentElement.children) if (region !== node) roots.push(...galCoverPieces(region));
    // One layout read for all roots before any write.
    const boxes = roots.map(node => node.getBoundingClientRect());
    const saved = roots.map((node, i) => {
        const style = node.style, inline = GAL_COVER_BOX.map(name => [name, style.getPropertyValue(name), style.getPropertyPriority(name)]);
        const pin = {width:boxes[i].width + 'px', height:boxes[i].height + 'px', 'min-width':'0', 'min-height':'0', 'max-width':'none', 'max-height':'none', flex:'none'};
        if (boxes[i].width || boxes[i].height) GAL_COVER_BOX.forEach(name => style.setProperty(name, pin[name], 'important'));
        node.setAttribute('data-fork-gal-covered', '');
        return [node, inline];
    });
    document.documentElement.setAttribute('data-fork-gal-stage', '');
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', galSettleViewport);
    viewport?.addEventListener('scroll', galSettleViewport);
    window.addEventListener('scroll', galSettleViewport);
    galSettleViewport();
    releaseCover = () => {
        viewport?.removeEventListener('resize', galSettleViewport);
        viewport?.removeEventListener('scroll', galSettleViewport);
        window.removeEventListener('scroll', galSettleViewport);
        document.documentElement.removeAttribute('data-fork-gal-stage');
        saved.forEach(([node, inline]) => {
            node.removeAttribute('data-fork-gal-covered');
            inline.forEach(([name, value, priority]) => { if (value) node.style.setProperty(name, value, priority); else node.style.removeProperty(name); });
        });
        releaseCover = null;
    };
}

// A game started from the stage (a card's opening page) replaces the chat the stage stands on: the old session's stage
// unmounts with its shell and the new one mounts only after its own data has loaded. This veil stands in the gap, so the
// host chat never shows between the opening page and the new stage's loading screen. Ended by the new stage's mount, a
// leave or a failed start (galHandoverEnd).
let endHandover = null;
function galHandover() {
    if (endHandover) return;
    const veil = document.createElement('div');
    veil.className = 'fork-gal-handover';
    document.body.appendChild(veil);
    endHandover = () => { veil.remove(); endHandover = null; };
}
function galHandoverEnd() { endHandover?.(); }

const galStageAvailable = (() => {
    let enabled = false;
    const listeners = new Set();
    return {get: () => enabled, subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn);},
        set(value) {if (enabled === value) return; enabled = value; for (const fn of listeners) fn();}};
})();
let galVisitGeneration = 0;
function galStageLifetime() {
    galStageAvailable.set(true);
    let live = true;
    return () => {
        if (!live) return;
        live = false;
        galVisitGeneration++;
        galHandoverEnd(); galEntry = null; galEntryPage = null; galEntering.set(""); galLeaveHold = null; galLeavePending = false;
        try { galStageAvailable.set(false); }
        finally {
            try { galLeaveNow(); }
            finally { galEscapeLock(false); galUncover(); }
        }
    };
}
const galActive = (function () {
    let session = "";
    const listeners = new Set();
    return {
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        get: () => session,
        set(value) { session = value || ""; listeners.forEach(fn => fn()); }
    };
})();
// The session whose stage entry was asked for and is not mounted yet (the setup check below is a host read). The
// transcript under it starts no new face leases meanwhile: they would take the entry's connections (bubbles.js).
const galEntering = (function () {
    let session = "";
    return { get: () => session, set(value) { session = value || ""; } };
})();
let galEntry = null, galEntryPage = null;
// One count per stage entry from text mode (galOpen): a card's showOn stage-enter page opens once per entry (controller.cjs),
// never on a remount, a round change or a settings toggle.
let galVisit = 0;
function galEnter(sessionId, target) {
    if (!galStageAvailable.get()) return;
    const generation = ++galVisitGeneration;
    const current = () => galStageAvailable.get() && generation === galVisitGeneration;
    // the first entry on a card without 素材包 opens 舞台设置 › 设置向导 instead
    // (asset-launcher.js stageSetupGate; absent where the stage is loaded on its own). The host check is one
    // local read, well inside the click's activation window, so full screen is still granted afterwards.
    const setup = checkSetup?.(sessionId, current);
    if (setup) {
        galEntering.set(sessionId);
        setup.then(opened => { if (!current()) return; galEntering.set(""); if (!opened) galOpen(sessionId, target); }, () => {if (current()) galEntering.set("");});
        return;
    }
    galOpen(sessionId, target);
}
// A button a card's plugin placed: it may outlive its floor, so it acts only while its game is the open one.
function galEnterCurrent(sessionId) { if (getSessionId() === sessionId) galEnter(sessionId); }
function galOpen(sessionId, target) {
    if (!galStageAvailable.get()) return;
    playCue("open"); // ui-sfx.js (fetches only this cue; the rest follow the entry)
    galVisit++;
    galEntry = target && Number.isInteger(target.turn) ? { sessionId, turn: target.turn, para: Math.max(1, Number(target.para) || 1), token: Date.now() } : null;
    // target.page: this entry opens that card page in place of the one stageEnterPage picks ('' : none; a new game's
    // opening page, or the first act right after it)
    galEntryPage = target && typeof target.page === 'string'
        ? {sessionId, page:target.page, visit:galVisit, ...(target.reader ? {reader:target.reader} : {})} : null;
    galActive.set(sessionId);
    // Called from the click itself, so the browser grants full screen.
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) root.requestFullscreen().catch(() => {});
}
// Requests for the stage's system menu from outside the stage (the host: system full screen was left, which the
// browser does on Esc before the page sees the key). A counter; the mounted stage opens its menu on a change.
const galMenuRequest = (function () {
    let count = 0;
    const listeners = new Set();
    return {
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        get: () => count,
        request() { count++; listeners.forEach(fn => fn()); }
    };
})();
// in full screen the stage holds Esc (Keyboard Lock), so a press reaches the page and opens
// the menu in place - no exit, no window shrink. Holding Esc still leaves full screen (the browser's rule). Without the
// API the host's fullscreen-lost path opens the menu instead.
function galEscapeLock(on) {
    const keyboard = typeof navigator !== "undefined" ? navigator.keyboard : null;
    if (!keyboard || typeof keyboard.lock !== "function") return;
    if (on) keyboard.lock(["Escape"]).catch(() => {}); else keyboard.unlock();
}
// 「返回主页面」(the system menu, the chat button and the top-bar ✕): leave the stage, keep the bookmark.
// a mounted stage whose skin declares transitions.stage.leave plays it first
// (galLeaveHold returns true and calls back when it ends); a second request during it is the same leave.
let galLeaveHold = null, galLeavePending = false;
function galLeave() {
    if (galLeavePending) return;
    playCue("close");
    const leaving = galActive.get();
    if (galLeaveHold && galLeaveHold(() => { galLeavePending = false; if (galActive.get() === leaving) galLeaveNow(); })) { galLeavePending = true; return; }
    galLeaveNow();
}
function galLeaveNow() {
    galHandoverEnd();
    galVisitGeneration++;
    galEntering.set("");
    galActive.set("");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
// One plugin-owned capture listener also works when an editor or modal has focus.
function galStageShortcut(isBlocked = () => false) {
    let composing = false, keyAt = -Infinity;
    const html = document.documentElement;
    const onFocus = event => {
        if (galActive.get() && event.timeStamp - keyAt < 400) html.setAttribute('data-fork-keynav', '');
    };
    const onPointer = () => {keyAt = -Infinity; html.removeAttribute('data-fork-keynav');};
    const compositionStart = () => { composing = true; };
    const compositionEnd = () => { composing = false; };
    function onKey(event) {
        if (galActive.get()) keyAt = event.timeStamp;
        if (event.key !== "F12" || composing || event.isComposing || event.keyCode === 229 || isBlocked()) return;
        const sessionId = getSessionId();
        const data = sessionId && getSettings(sessionId);
        if (!data?.cardPath || !(data.config?.enabled || data.config?.stage?.enabled)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (galActive.get() === sessionId) galLeave();
        else galEnter(sessionId);
    }
    const stopFocus = galActive.subscribe(() => {if (!galActive.get()) onPointer();});
    document.addEventListener("focusin", onFocus, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("compositionstart", compositionStart, true);
    window.addEventListener("compositionend", compositionEnd, true);
    window.addEventListener("blur", compositionEnd);
    window.addEventListener("keydown", onKey, true);
    return function () {
        stopFocus();
        document.removeEventListener("focusin", onFocus, true);
        window.removeEventListener("pointerdown", onPointer, true);
        onPointer();
        window.removeEventListener("compositionstart", compositionStart, true);
        window.removeEventListener("compositionend", compositionEnd, true);
        window.removeEventListener("blur", compositionEnd);
        window.removeEventListener("keydown", onKey, true);
    };
}
return {galKeyboardFocus:() => document.documentElement.hasAttribute("data-fork-keynav"), galCoverChat, galUncover, galHandover, galHandoverEnd, galStageAvailable, galStageLifetime, galActive, galEntering, galEnter, galEnterCurrent, galOpen, galMenuRequest, galEscapeLock, galLeave, galLeaveNow, galStageShortcut,
    getEntry: () => galEntry,
    getEntryPage: () => galEntryPage,
    visit: () => galVisit,
    holdLeave(hold) {galLeaveHold = hold; return () => {if (galLeaveHold === hold) galLeaveHold = null;};}};
}
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = {createStageNavigation};
