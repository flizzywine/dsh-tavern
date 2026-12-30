// Single source of truth for DSH Tavern engine theme & viewport state
// (see docs/specs/ui-architecture.md §3.2 & §3.4).
// Writes canonical attributes on <html>:
//   data-dsh-color-scheme="light|dark"
//   data-dsh-viewport="phone|tablet|desktop"
//   data-dsh-input="touch|pointer"
const tavernHostThemeListeners = new Set();
let tavernHostThemeObserver = null, tavernHostTheme = null;

function resolveTavernColorScheme(win) {
    const doc = win && win.document;
    if (!doc) return "light";
    if (doc.body && doc.body.hasAttribute("data-ds-dark-theme")) return "dark";
    if (doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.contains("dark")) return "dark";
    try {
        const scheme = doc.body ? win.getComputedStyle(doc.body).colorScheme : "";
        if (scheme === "dark") return "dark";
    } catch (_) {}
    return "light";
}

function syncTavernColorSchemeAttr(win, colorScheme) {
    const rootEl = win && win.document && win.document.documentElement;
    if (rootEl && rootEl.dataset && rootEl.dataset.dshColorScheme !== colorScheme) {
        rootEl.dataset.dshColorScheme = colorScheme;
    }
}

function readTavernHostTheme(win) {
    const value = parseFloat(win.getComputedStyle(win.document.body).getPropertyValue("--dsh-content-font-size"));
    const colorScheme = resolveTavernColorScheme(win);
    syncTavernColorSchemeAttr(win, colorScheme);
    return {
        fontSize: Number.isFinite(value) && value >= 8 && value <= 48 ? value : 14,
        textColorOverrides: tavernTextColorOverrides(win),
        colorScheme,
    };
}
function currentTavernHostTheme(win) {
    return tavernHostTheme || readTavernHostTheme(win);
}
function subscribeTavernHostTheme(win, listener) {
    if (!tavernHostThemeObserver) {
        tavernHostTheme = readTavernHostTheme(win);
        // Mounting card fragments inserts many <style> nodes, each in its own task. Reading
        // computed style per mutation forced a full-page style recalc every time; read once
        // per frame instead, when the browser recalculates styles anyway.
        let queued = false;
        const schedule = win.requestAnimationFrame ? function (work) { win.requestAnimationFrame(work); } : function (work) { win.setTimeout(work, 16); };
        tavernHostThemeObserver = new win.MutationObserver(function () {
            if (queued) return;
            queued = true;
            schedule(function () {
                queued = false;
                if (!tavernHostThemeObserver) return;
                const next = readTavernHostTheme(win);
                if (next.fontSize === tavernHostTheme.fontSize && next.textColorOverrides.quote === tavernHostTheme.textColorOverrides.quote && next.colorScheme === tavernHostTheme.colorScheme) return;
                tavernHostTheme = next;
                tavernHostThemeListeners.forEach(function (notify) { notify(next); });
            });
        });
        tavernHostThemeObserver.observe(win.document.head, { subtree: true, childList: true, characterData: true });
        [win.document.documentElement, win.document.body].filter(Boolean).forEach(function (node) { tavernHostThemeObserver.observe(node, { attributes: true, attributeFilter: ["style", "class", "data-ds-dark-theme"] }); });
    }
    tavernHostThemeListeners.add(listener);
    return function () {
        tavernHostThemeListeners.delete(listener);
        if (tavernHostThemeListeners.size || !tavernHostThemeObserver) return;
        tavernHostThemeObserver.disconnect();
        tavernHostThemeObserver = null;
        tavernHostTheme = null;
    };
}

// Unified 3-tier viewport & input controller (phone < 768, tablet 768..1023, desktop >= 1024).
// Breakpoint constants DSH_VIEWPORT_PHONE_MAX / DSH_VIEWPORT_TABLET_MAX live in ui/primitives.js.
const tavernViewportListeners = new Set();
let tavernViewportState = null, tavernViewportCleanup = null;

function readTavernViewport(win) {
    const width = (win && typeof win.innerWidth === "number" && win.innerWidth > 0) ? win.innerWidth : 1280;
    const tier = width <= DSH_VIEWPORT_PHONE_MAX ? "phone" : (width <= DSH_VIEWPORT_TABLET_MAX ? "tablet" : "desktop");
    const coarse = Boolean(win && typeof win.matchMedia === "function" && win.matchMedia("(pointer: coarse)").matches);
    const input = coarse ? "touch" : "pointer";
    // The same switch drives both the desktop stylesheet and structural choices in React.
    // A wide Android WebView is still using the native drawer and touch layout.
    const desktopUi = tier === "desktop" && !coarse && !win?.DshTavernNative;
    const rootEl = win && win.document && win.document.documentElement;
    if (rootEl && rootEl.dataset) {
        if (rootEl.dataset.dshViewport !== tier) rootEl.dataset.dshViewport = tier;
        if (rootEl.dataset.dshInput !== input) rootEl.dataset.dshInput = input;
        if (desktopUi !== (rootEl.dataset.dshDesktopUi !== undefined)) {
            if (desktopUi) rootEl.dataset.dshDesktopUi = "";
            else delete rootEl.dataset.dshDesktopUi;
        }
    }
    return { tier, input, width, desktopUi };
}

function subscribeDesktopUi(listener) {
    return subscribeTavernViewport(window, listener);
}
function desktopUiSnapshot() {
    return Boolean(tavernViewportState?.desktopUi);
}
function useTavernDesktopUi() {
    return React.useSyncExternalStore(subscribeDesktopUi, desktopUiSnapshot, () => false);
}

function subscribeTavernViewport(win, listener) {
    if (!tavernViewportCleanup && win && typeof win.addEventListener === "function") {
        tavernViewportState = readTavernViewport(win);
        const onChange = function () {
            const next = readTavernViewport(win);
            if (tavernViewportState && next.tier === tavernViewportState.tier && next.input === tavernViewportState.input && next.desktopUi === tavernViewportState.desktopUi) return;
            tavernViewportState = next;
            tavernViewportListeners.forEach(function (notify) { notify(next); });
        };
        const mqPhone = typeof win.matchMedia === "function" ? win.matchMedia("(max-width: " + DSH_VIEWPORT_PHONE_MAX + "px)") : null;
        const mqTablet = typeof win.matchMedia === "function" ? win.matchMedia("(max-width: " + DSH_VIEWPORT_TABLET_MAX + "px)") : null;
        const mqCoarse = typeof win.matchMedia === "function" ? win.matchMedia("(pointer: coarse)") : null;
        const mediaQueries = [mqPhone, mqTablet, mqCoarse].filter(Boolean);
        mediaQueries.forEach(function (mq) {
            if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
            else if (typeof mq.addListener === "function") mq.addListener(onChange);
        });
        win.addEventListener("resize", onChange, { passive: true });
        tavernViewportCleanup = function () {
            mediaQueries.forEach(function (mq) {
                if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
                else if (typeof mq.removeListener === "function") mq.removeListener(onChange);
            });
            win.removeEventListener("resize", onChange);
            tavernViewportCleanup = null;
            tavernViewportState = null;
        };
    }
    tavernViewportListeners.add(listener);
    return function () {
        tavernViewportListeners.delete(listener);
        if (!tavernViewportListeners.size && tavernViewportCleanup) tavernViewportCleanup();
    };
}

function installTavernUiControllers(win) {
    if (!win || !win.document) return function () {};
    const noop = function () {};
    const offTheme = subscribeTavernHostTheme(win, noop);
    const offViewport = subscribeTavernViewport(win, noop);
    return function () {
        offTheme();
        offViewport();
    };
}

// Card iframes keep their own typography (their text is never rewritten). Zoom
// the plugin-owned slot instead: the frame's viewport shrinks by the same factor,
// so the card reflows at a larger scale and viewport units cannot overflow.
function bindTavernFontZoom(node, win) {
    function apply(theme) { node.style.zoom = theme.fontSize === 14 ? "" : String(theme.fontSize / 14); }
    const unsubscribe = subscribeTavernHostTheme(win, apply);
    apply(currentTavernHostTheme(win));
    return function () { unsubscribe(); node.style.zoom = ""; };
}
