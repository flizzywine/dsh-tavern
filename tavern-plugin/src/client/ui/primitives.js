// Canonical DSH Tavern engine UI primitives, breakpoints & floating placement utility
// (see docs/specs/ui-architecture.md §3.3 & §3.4).
// Base rules use `@layer dsh.primitives`. Panel layout in panels.css shares --dsh-ui-* tokens.
const DSH_VIEWPORT_PHONE_MAX = 767;
const DSH_VIEWPORT_TABLET_MAX = 1023;
const DSH_PHONE_MEDIA_QUERY = "(max-width: " + DSH_VIEWPORT_PHONE_MAX + "px)";
const DSH_TABLET_MEDIA_QUERY = "(max-width: " + DSH_VIEWPORT_TABLET_MAX + "px)";

function placeFloating(anchor, size, view, options) {
    const opts = options || {};
    const mode = opts.mode || "vertical";
    const edge = typeof opts.edge === "number" ? opts.edge : 8;
    const gap = typeof opts.gap === "number" ? opts.gap : (mode === "beside" ? 10 : 4);
    const viewW = view && typeof view.width === "number" ? view.width : 1280;
    const viewH = view && typeof view.height === "number" ? view.height : 800;
    const rawW = size && typeof size.width === "number" ? size.width : 0;
    const rawH = size && typeof size.height === "number" ? size.height : 0;
    const w = Math.min(rawW, Math.max(0, viewW - 2 * edge));

    if (mode === "beside") {
        const h = Math.min(rawH, Math.max(0, viewH - 2 * edge));
        const offsetY = typeof opts.offsetY === "number" ? opts.offsetY : -8;
        const clampTop = top => Math.max(edge, Math.min(top, viewH - edge - h));
        if (opts.placement !== "below") {
            if (anchor.right + gap + w <= viewW - edge) {
                return { left: Math.round(anchor.right + gap), top: Math.round(clampTop(anchor.top + offsetY)), side: "right" };
            }
            if (anchor.left - gap - w >= edge) {
                return { left: Math.round(anchor.left - gap - w), top: Math.round(clampTop(anchor.top + offsetY)), side: "left" };
            }
        }
        const left = Math.max(edge, Math.min(anchor.left, viewW - edge - w));
        const below = viewH - anchor.bottom - gap - edge;
        const above = anchor.top - gap - edge;
        const up = !(h <= below || below >= above);
        const top = up ? anchor.top - gap - h : Math.min(anchor.bottom + gap, viewH - edge - h);
        return { left: Math.round(left), top: Math.round(Math.max(edge, top)), side: up ? "top" : "bottom", up };
    }

    const below = viewH - anchor.bottom - gap - edge;
    const above = anchor.top - gap - edge;
    const up = rawH > below && above > below;
    const maxHeight = Math.max(0, Math.floor(up ? above : below));
    const height = Math.min(rawH, maxHeight);
    const top = up
        ? Math.max(edge, anchor.top - gap - height)
        : Math.max(edge, Math.min(anchor.bottom + gap, viewH - edge - height));
    const offsetX = typeof opts.offsetX === "number" ? opts.offsetX : 0;
    const start = opts.alignEnd ? anchor.right - rawW : anchor.left + offsetX;
    const left = Math.max(edge, Math.min(start, viewW - edge - rawW));
    return { top: Math.round(top), left: Math.round(left), maxHeight, up };
}

// The host unmounts an inactive tab. Save a number with the tab (or with the
// open Settings dialog), never a DOM reference or a persisted game preference.
const tavernPanelOffsets = new WeakMap();
function useDshPanelScroll(tab, sessionId, settingsPage) {
    const detach = React.useRef(null);
    return React.useCallback(node => {
        detach.current?.();
        detach.current = null;
        if (!node) return;
        const owner = settingsPage ? node.closest('[role="dialog"]') : tab;
        if (!owner) return;
        let pane = node;
        if (settingsPage) {
            // The host owns this scrollport and reuses it for other sections.
            while (pane && pane !== owner && !/^(auto|scroll)$/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
            if (!pane || pane === owner) return;
        }
        const saved = tavernPanelOffsets.get(owner);
        const top = saved && saved.sessionId === sessionId ? saved.top : 0;
        let last = top, stop = null;
        if (saved || settingsPage) pane.scrollTop = top;
        const content = settingsPage ? node : pane.firstElementChild;
        if (top > 0 && content && typeof ResizeObserver === "function") {
            // Options may arrive in several batches. Do not add the browser's
            // own anchoring delta to the requested position, or chase the user.
            const intent = ["pointerdown", "touchstart", "wheel", "keydown", "focusin"];
            const anchor = content.style.overflowAnchor;
            content.style.overflowAnchor = "none";
            const observer = new ResizeObserver(() => {
                if (stop && Math.abs(pane.scrollTop - top) > 1) pane.scrollTop = top;
            });
            const timer = setTimeout(() => stop?.(), 2000);
            stop = () => {
                clearTimeout(timer);
                observer.disconnect();
                content.style.overflowAnchor = anchor;
                for (const type of intent) pane.removeEventListener(type, stop, true);
                stop = null;
            };
            for (const type of intent) pane.addEventListener(type, stop, { capture: true, passive: true });
            observer.observe(content);
        }
        // During unmount the host can remove a row before detaching this ref,
        // clamping scrollTop. Keep the last visible offset, without rerenders.
        function record() { if (!stop) last = pane.scrollTop; }
        pane.addEventListener("scroll", record, { passive: true });
        detach.current = () => {
            pane.removeEventListener("scroll", record);
            tavernPanelOffsets.set(owner, { sessionId, top: last });
            stop?.();
        };
    }, [tab, sessionId, settingsPage]);
}

// A library swaps its scrollport for the detail page. Keep the return point
// with this tab only. Match by resource identity, even if a refresh reorders it.
function useDshListReturn(measure, columns) {
    const desktop = useTavernDesktopUi();
    const list = React.useRef(null), saved = React.useRef(null);
    function revealFocus() {
        const node = list.current, action = node?.ownerDocument.activeElement;
        if (!action?.hasAttribute("data-dsh-list-key") || !node.contains(action)) return;
        const bounds = node.getBoundingClientRect(), item = action.getBoundingClientRect();
        if (item.bottom > bounds.bottom) node.scrollTop += item.bottom - bounds.bottom;
        else if (item.top < bounds.top) node.scrollTop += item.top - bounds.top;
    }
    const ref = React.useCallback(node => {
        measure?.(node);
        list.current = node;
        if (!node || !saved.current) return;
        const { key, top } = saved.current;
        saved.current = null;
        node.scrollTop = top;
        if (!node.closest("[data-dsh-desktop-ui]")) return;
        const action = node.querySelector('[data-dsh-list-key="' + CSS.escape(key) + '"]');
        if (!action || node.ownerDocument.activeElement !== node.ownerDocument.body) return;
        action.focus({ preventScroll: true });
        revealFocus();
    }, [measure]);
    // A resize while the detail was open can reflow the grid after its first
    // measurement. Reveal the still-focused card in the resulting column count.
    React.useLayoutEffect(revealFocus, [columns]);
    function remember(key) {
        if (list.current) saved.current = { key, top: list.current.scrollTop };
    }
    return { ref, remember, keyFor: key => desktop ? key : undefined };
}

// Keep file inputs and action buttons mounted across viewport changes. The
// same title, disclosure and back affordance fit both sidebar and touch sizes.
function DshPanelHeader({ title, subtitle, help, back, children, inset }) {
    const h = React.createElement;
    const heading = h("h2", { className: "dsh-ui-panel-title" }, title, help);
    const label = back && back.label.replace(/^←\s*/, "");
    return h(inset ? "header" : "div", { className: "dsh-ui-panel-head" + (inset ? " is-inset" : "") },
        back ? h("button", {
            // Release focus when the destination changes, before list restoration.
            key: label, type: "button", className: "dsh-ui-panel-back", title: label, "aria-label": label,
            disabled: back.disabled, onClick: back.onClick
        }, dshCardIcon("chevLeft", 16)) : null,
        subtitle ? h("div", { className: "dsh-ui-panel-heading" }, heading,
            h("div", { className: "dsh-ui-panel-subtitle" }, subtitle)) : heading,
        children);
}

function DshButton(props) {
    const h = React.createElement;
    const p = props || {};
    const variant = p.variant || "secondary";
    const size = p.size || "md";
    const cls = [
        "dsh-ui-btn",
        // Panel skins and touch sizing still select the original class names.
        p.panel ? "dsh-tavern-btn" : "",
        p.panel && variant !== "secondary" ? variant : "",
        "is-" + variant,
        "is-" + size,
        p.loading ? "is-loading" : "",
        p.className || "",
    ].filter(Boolean).join(" ");
    return h("button", {
        type: p.type || "button",
        className: cls,
        disabled: Boolean(p.disabled || p.loading),
        title: p.title,
        "aria-label": p.ariaLabel || p["aria-label"],
        "aria-expanded": p["aria-expanded"],
        "aria-pressed": p.pressed != null ? Boolean(p.pressed) : p["aria-pressed"],
        onClick: p.onClick,
        ref: p.buttonRef,
    }, p.children);
}

function DshBadge(props) {
    const h = React.createElement;
    const p = props || {};
    const tone = p.tone || "neutral";
    const cls = ["dsh-ui-badge", "is-" + tone, p.className || ""].filter(Boolean).join(" ");
    return h("span", { className: cls, title: p.title }, p.children);
}

const DSH_SLIDING_DEFAULT_SELECTOR = 'button.active, button.is-active, button[aria-selected="true"], button[aria-pressed="true"], button[aria-checked="true"]';

function useSlidingIndicator(containerRef, activeKey, options) {
    const h = React.createElement;
    const opts = options || {};
    const enabled = opts.enabled !== false;
    const selector = opts.selector || DSH_SLIDING_DEFAULT_SELECTOR;
    const variant = opts.variant || "pill";
    const deps = Array.isArray(opts.deps) ? opts.deps : [];
    const indicatorRef = React.useRef(null);
    const readyRef = React.useRef(false);
    const lastKeyRef = React.useRef(activeKey);
    const rafRef = React.useRef(0);
    const animatingUntilRef = React.useRef(0);
    const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect;

    function nowMs() {
        return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    }

    function cancelFrame() {
        if (rafRef.current && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(rafRef.current);
        }
        rafRef.current = 0;
    }

    function measure(allowAnimate) {
        if (typeof window === "undefined" || !enabled) return;
        const container = containerRef && containerRef.current;
        const el = indicatorRef.current;
        if (!container || !el) return;
        const target = typeof container.querySelector === "function" ? container.querySelector(selector) : null;
        if (!target) {
            container.removeAttribute("data-sliding");
            container.removeAttribute("data-sliding-animate");
            el.style.opacity = "0";
            readyRef.current = false;
            animatingUntilRef.current = 0;
            return;
        }
        let x = 0, y = 0, w = 0, bh = 0;
        if (target.offsetParent === container) {
            x = target.offsetLeft;
            y = target.offsetTop;
            w = target.offsetWidth;
            bh = target.offsetHeight;
        } else if (typeof target.getBoundingClientRect === "function" && typeof container.getBoundingClientRect === "function") {
            const cr = container.getBoundingClientRect();
            const tr = target.getBoundingClientRect();
            x = tr.left - cr.left + (container.scrollLeft || 0) - (container.clientLeft || 0);
            y = tr.top - cr.top + (container.scrollTop || 0) - (container.clientTop || 0);
            w = tr.width;
            bh = tr.height;
        }
        if (!(w > 0) || !(bh > 0)) {
            container.removeAttribute("data-sliding");
            container.removeAttribute("data-sliding-animate");
            el.style.opacity = "0";
            readyRef.current = false;
            animatingUntilRef.current = 0;
            return;
        }
        const keyChanged = lastKeyRef.current !== activeKey;
        const shouldAnimate = Boolean(allowAnimate && readyRef.current && keyChanged);
        const now = nowMs();
        const keepTransition = Boolean(!shouldAnimate && readyRef.current && !keyChanged && now < animatingUntilRef.current);
        lastKeyRef.current = activeKey;
        cancelFrame();
        if (shouldAnimate) {
            animatingUntilRef.current = now + 260;
            delete el.dataset.instant;
            container.dataset.slidingAnimate = "true";
        } else if (!keepTransition) {
            animatingUntilRef.current = 0;
            el.dataset.instant = "true";
        }
        if (variant === "underline") {
            el.style.width = "1px";
            el.style.height = "";
            el.style.transform = "translate3d(" + Math.round(x * 100) / 100 + "px, " + Math.round((y + bh - 2) * 100) / 100 + "px, 0) scaleX(" + Math.round(w * 100) / 100 + ")";
        } else {
            el.style.width = Math.round(w * 100) / 100 + "px";
            el.style.height = Math.round(bh * 100) / 100 + "px";
            el.style.transform = "translate3d(" + Math.round(x * 100) / 100 + "px, " + Math.round(y * 100) / 100 + "px, 0)";
        }
        el.style.opacity = "1";
        container.dataset.sliding = "ready";
        if (!shouldAnimate && !keepTransition) {
            const release = function () {
                rafRef.current = 0;
                if (indicatorRef.current) delete indicatorRef.current.dataset.instant;
                readyRef.current = true;
            };
            if (typeof requestAnimationFrame === "function") {
                rafRef.current = requestAnimationFrame(release);
            } else {
                release();
            }
        }
    }

    useIsoLayoutEffect(function () {
        if (!enabled) {
            readyRef.current = false;
            const container = containerRef && containerRef.current;
            if (container) {
                container.removeAttribute("data-sliding");
                container.removeAttribute("data-sliding-animate");
            }
            return undefined;
        }
        measure(true);
        return undefined;
    }, [enabled, selector, variant, activeKey].concat(deps));

    React.useEffect(function () {
        if (typeof window === "undefined" || !enabled) return undefined;
        const container = containerRef && containerRef.current;
        if (!container) return undefined;
        const onResize = function () { measure(false); };
        let ro = null;
        if (typeof ResizeObserver === "function") {
            ro = new ResizeObserver(onResize);
            ro.observe(container);
        }
        window.addEventListener("resize", onResize);
        return function () {
            cancelFrame();
            if (ro) ro.disconnect();
            window.removeEventListener("resize", onResize);
        };
    }, [enabled, selector, variant].concat(deps));

    return {
        indicatorRef: indicatorRef,
        element: enabled ? h("span", { ref: indicatorRef, className: "dsh-sliding-indicator is-" + variant, "aria-hidden": "true" }) : null,
    };
}

function useLeavingPresence(open, durationMs) {
    const isOpen = Boolean(open);
    const delay = typeof durationMs === "number" && durationMs > 0 ? durationMs : 0;
    const isReduced = function () {
        if (typeof dshReducedMotion === "function") return dshReducedMotion();
        return Boolean(typeof document !== "undefined" && document.documentElement && document.documentElement.getAttribute("data-dsh-motion") === "reduced");
    };
    const [state, setState] = React.useState(function () { return { open: isOpen, leaving: false }; });
    if (state.open !== isOpen) {
        setState({ open: isOpen, leaving: !isOpen && delay > 0 && !isReduced() });
    }
    React.useEffect(function () {
        if (!state.leaving) return undefined;
        const timer = setTimeout(function () {
            setState(function (current) { return current.leaving ? { open: false, leaving: false } : current; });
        }, delay);
        return function () { clearTimeout(timer); };
    }, [state.leaving, delay]);
    return {
        mounted: isOpen || state.leaving,
        leaving: !isOpen && state.leaving,
    };
}

const dshTransientEnterCleanups = typeof WeakMap === "function" ? new WeakMap() : null;

function triggerTransientEnter(el, attrName, options) {
    const opts = options || {};
    const doc = opts.doc || (el && el.ownerDocument) || (typeof document !== "undefined" ? document : null);
    const view = opts.view || (doc && doc.defaultView) || (typeof window !== "undefined" ? window : null);
    if (!el || !attrName || typeof el.setAttribute !== "function") return function () {};
    if (doc && doc.documentElement && typeof doc.documentElement.getAttribute === "function" && doc.documentElement.getAttribute("data-dsh-motion") === "reduced") {
        return function () {};
    }
    let attrMap = dshTransientEnterCleanups ? dshTransientEnterCleanups.get(el) : null;
    if (attrMap && attrMap.has(attrName)) {
        const prevCleanup = attrMap.get(attrName);
        if (typeof prevCleanup === "function") prevCleanup();
    }
    let timer = 0, rafId = 0, cleaned = false;
    function onEnd(event) {
        if (event && event.target !== el) return;
        cleanup();
    }
    function cleanup() {
        if (cleaned) return;
        cleaned = true;
        if (rafId) {
            if (view && typeof view.cancelAnimationFrame === "function") view.cancelAnimationFrame(rafId);
            else if (view && typeof view.clearTimeout === "function") view.clearTimeout(rafId);
            rafId = 0;
        }
        if (timer && view && typeof view.clearTimeout === "function") view.clearTimeout(timer);
        timer = 0;
        if (typeof el.removeEventListener === "function") el.removeEventListener("animationend", onEnd);
        if (typeof el.removeAttribute === "function") el.removeAttribute(attrName);
        if (attrMap && attrMap.get(attrName) === cleanup) attrMap.delete(attrName);
    }
    if (dshTransientEnterCleanups) {
        if (!attrMap) {
            attrMap = new Map();
            dshTransientEnterCleanups.set(el, attrMap);
        }
        attrMap.set(attrName, cleanup);
    }
    const durationMs = typeof opts.durationMs === "number" ? opts.durationMs : 220;
    function arm() {
        if (cleaned) return;
        el.setAttribute(attrName, "true");
        if (typeof el.addEventListener === "function") el.addEventListener("animationend", onEnd);
        if (view && typeof view.setTimeout === "function") timer = view.setTimeout(cleanup, durationMs);
    }
    const hadAttr = typeof el.hasAttribute === "function" && el.hasAttribute(attrName);
    if (!hadAttr) {
        arm();
    } else {
        if (typeof el.removeAttribute === "function") el.removeAttribute(attrName);
        const startNext = function () { rafId = 0; arm(); };
        if (view && typeof view.requestAnimationFrame === "function") rafId = view.requestAnimationFrame(startNext);
        else if (view && typeof view.setTimeout === "function") rafId = view.setTimeout(startNext, 0);
        else arm();
    }
    return cleanup;
}

function attachDomSlidingIndicator(container, options) {
    const opts = options || {};
    const doc = opts.doc || (container && container.ownerDocument) || (typeof document !== "undefined" ? document : null);
    const view = opts.view || (doc && doc.defaultView) || (typeof window !== "undefined" ? window : null);
    if (!container || !doc || !view || typeof container.querySelector !== "function") {
        return { update: function () {}, dispose: function () {} };
    }
    const selector = opts.selector || '[role="tab"][aria-selected="true"]';
    const resolveStyle = typeof opts.resolveStyle === "function" ? opts.resolveStyle : null;
    const staticVariant = opts.variant || "underline";
    const getKey = typeof opts.getKey === "function"
        ? opts.getKey
        : function (target) { return (target && (target.getAttribute("data-tavern-view-tab") || target.getAttribute("data-dockkit-tab") || String(target.textContent || "").trim())) || target; };
    const measureTarget = typeof opts.measureTarget === "function" ? opts.measureTarget : null;
    const onActiveChange = typeof opts.onActiveChange === "function" ? opts.onActiveChange : null;
    const watchTheme = opts.watchTheme === true;

    let indicator = container.querySelector(":scope > [data-dsh-host-tab-indicator]") || container.querySelector("[data-dsh-host-tab-indicator]");
    if (!indicator) {
        indicator = doc.createElement("span");
        indicator.setAttribute("data-dsh-host-tab-indicator", "true");
        indicator.setAttribute("aria-hidden", "true");
        indicator.className = "dsh-sliding-indicator is-" + staticVariant;
        container.appendChild(indicator);
    }

    let resolvedVariant = resolveStyle ? "" : staticVariant;
    let ready = false;
    let lastKey = null;
    let lastTarget = null;
    let rafId = 0;
    let animatingUntil = 0;
    let disposed = false;

    function nowMs() {
        return view.performance && typeof view.performance.now === "function" ? view.performance.now() : Date.now();
    }
    function roundPx(value) {
        return Math.round(value * 100) / 100;
    }
    function cancelFrame() {
        if (!rafId) return;
        if (typeof view.cancelAnimationFrame === "function") view.cancelAnimationFrame(rafId);
        else if (typeof view.clearTimeout === "function") view.clearTimeout(rafId);
        rafId = 0;
    }
    function clearStyleVars() {
        if (!container.style || typeof container.style.removeProperty !== "function") return;
        container.style.removeProperty("--dsh-dock-ind-bg");
        container.style.removeProperty("--dsh-dock-ind-radius");
        container.style.removeProperty("--dsh-dock-ind-shadow");
    }
    function resetHidden() {
        cancelFrame();
        animatingUntil = 0;
        container.removeAttribute("data-sliding");
        container.removeAttribute("data-sliding-animate");
        if (indicator.style) {
            indicator.style.opacity = "0";
            indicator.style.width = "0px";
            indicator.style.height = "0px";
            indicator.style.transform = "translate3d(0px, 0px, 0)";
        }
        ready = false;
    }
    function applyResolvedStyle(target, needSample) {
        if (!resolveStyle) {
            if (resolvedVariant !== staticVariant) {
                resolvedVariant = staticVariant;
                indicator.className = "dsh-sliding-indicator is-" + resolvedVariant;
            }
            if (container.dataset) container.dataset.slidingVariant = resolvedVariant;
            return;
        }
        if (!needSample && resolvedVariant) return;
        container.removeAttribute("data-sliding");
        let spec = null;
        try { spec = resolveStyle(target, container, view); } catch (_) { spec = null; }
        const nextVariant = spec && spec.variant === "pill" ? "pill" : "underline";
        resolvedVariant = nextVariant;
        indicator.className = "dsh-sliding-indicator is-" + nextVariant;
        if (container.dataset) container.dataset.slidingVariant = nextVariant;
        if (nextVariant === "pill" && container.style && typeof container.style.setProperty === "function") {
            if (spec.bg) container.style.setProperty("--dsh-dock-ind-bg", spec.bg);
            else container.style.removeProperty("--dsh-dock-ind-bg");
            if (spec.radius) container.style.setProperty("--dsh-dock-ind-radius", spec.radius);
            else container.style.removeProperty("--dsh-dock-ind-radius");
            if (spec.shadow) container.style.setProperty("--dsh-dock-ind-shadow", spec.shadow);
            else container.style.removeProperty("--dsh-dock-ind-shadow");
        } else {
            clearStyleVars();
        }
    }
    function measure(target) {
        if (measureTarget) return measureTarget(target, container, view, resolvedVariant || staticVariant);
        if (typeof target.getBoundingClientRect !== "function" || typeof container.getBoundingClientRect !== "function") {
            return { x: 0, y: 0, w: 0, h: 0 };
        }
        const cr = container.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        return {
            x: tr.left - cr.left + (container.scrollLeft || 0) - (container.clientLeft || 0),
            y: tr.top - cr.top + (container.scrollTop || 0) - (container.clientTop || 0),
            w: tr.width,
            h: tr.height,
        };
    }
    function update(allowAnimate, resample) {
        if (disposed || !container.isConnected) return;
        const target = container.querySelector(selector);
        if (!target) {
            lastKey = null;
            lastTarget = null;
            resetHidden();
            return;
        }
        if (indicator.parentElement !== container) container.appendChild(indicator);
        const needSample = Boolean(resolveStyle && (resample || !ready || !resolvedVariant));
        applyResolvedStyle(target, needSample);
        const box = measure(target);
        const x = box ? Number(box.x) || 0 : 0;
        const y = box ? Number(box.y) || 0 : 0;
        const w = box ? Number(box.w) || 0 : 0;
        const h = box ? Number(box.h) || 0 : 0;
        if (!(w > 0) || !(h > 0)) {
            resetHidden();
            return;
        }
        const nextKey = getKey(target);
        const prevTarget = lastTarget;
        const keyChanged = lastKey !== nextKey;
        const shouldAnimate = Boolean(allowAnimate && ready && keyChanged && !resample);
        const now = nowMs();
        const keepTransition = Boolean(!shouldAnimate && !resample && ready && !keyChanged && now < animatingUntil);
        lastKey = nextKey;
        lastTarget = target;
        cancelFrame();
        if (shouldAnimate) {
            animatingUntil = now + 260;
            delete indicator.dataset.instant;
            container.dataset.slidingAnimate = "true";
        } else if (keepTransition) {
            // 过渡窗口内容器尺寸因标签显隐关闭键或宽度变化触发 ResizeObserver 时，
            // 保留当前 CSS transition 并直接更新终点几何，避免瞬移打断滑块。
        } else {
            animatingUntil = 0;
            indicator.dataset.instant = "true";
            if (resample) container.removeAttribute("data-sliding-animate");
        }
        if (resolvedVariant === "underline") {
            indicator.style.width = "1px";
            indicator.style.height = "";
            indicator.style.transform = "translate3d(" + roundPx(x) + "px, " + roundPx(y + h - 2) + "px, 0) scaleX(" + roundPx(w) + ")";
        } else {
            indicator.style.width = roundPx(w) + "px";
            indicator.style.height = roundPx(h) + "px";
            indicator.style.transform = "translate3d(" + roundPx(x) + "px, " + roundPx(y) + "px, 0)";
        }
        indicator.style.opacity = "1";
        container.dataset.sliding = "ready";
        if (shouldAnimate && onActiveChange) onActiveChange(target, prevTarget);
        if (!shouldAnimate && !keepTransition) {
            const release = function () {
                rafId = 0;
                if (!disposed && indicator) delete indicator.dataset.instant;
                ready = true;
            };
            if (typeof view.requestAnimationFrame === "function") {
                rafId = view.requestAnimationFrame(release);
            } else {
                release();
            }
        }
    }

    let pendingSyncRaf = 0;
    let pendingResample = false;
    function cancelSyncFrame() {
        if (!pendingSyncRaf) return;
        if (typeof view.cancelAnimationFrame === "function") view.cancelAnimationFrame(pendingSyncRaf);
        else if (typeof view.clearTimeout === "function") view.clearTimeout(pendingSyncRaf);
        pendingSyncRaf = 0;
    }
    function scheduleSync(resample) {
        if (disposed || !container.isConnected) return;
        if (resample) pendingResample = true;
        if (pendingSyncRaf) return;
        const run = function () {
            pendingSyncRaf = 0;
            const doResample = pendingResample;
            pendingResample = false;
            if (disposed || !container.isConnected) return;
            if (container.getClientRects && !container.getClientRects().length) return;
            update(false, doResample);
        };
        if (typeof view.requestAnimationFrame === "function") pendingSyncRaf = view.requestAnimationFrame(run);
        else if (typeof view.setTimeout === "function") pendingSyncRaf = view.setTimeout(run, 0);
        else run();
    }
    const THEME_CLASS_RE = /(?:^|[-_])(dark|light|theme|skin)(?:$|[-_])/i;
    function readThemeClassSignature() {
        const parts = [];
        const nodes = [doc.documentElement, doc.body];
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            const list = node && node.classList;
            if (!list || !list.length) continue;
            const matched = [];
            for (let j = 0; j < list.length; j++) {
                const name = list[j];
                if (THEME_CLASS_RE.test(name)) matched.push(name);
            }
            if (matched.length) parts.push(i + ":" + matched.sort().join(","));
        }
        return parts.join("|");
    }
    const onResize = function () { scheduleSync(false); };
    let ro = null;
    if (typeof view.ResizeObserver === "function") {
        ro = new view.ResizeObserver(onResize);
        ro.observe(container);
    }
    if (typeof view.addEventListener === "function") view.addEventListener("resize", onResize);

    let themeObserver = null;
    let lastThemeClasses = watchTheme ? readThemeClassSignature() : "";
    if (watchTheme && typeof view.MutationObserver === "function") {
        themeObserver = new view.MutationObserver(function (records) {
            let needResample = false;
            let classChanged = false;
            for (let i = 0; i < records.length; i++) {
                const name = records[i] && records[i].attributeName;
                if (name === "class") classChanged = true;
                else if (name) { needResample = true; break; }
            }
            if (!needResample && classChanged) {
                const nextSig = readThemeClassSignature();
                if (nextSig !== lastThemeClasses) {
                    lastThemeClasses = nextSig;
                    needResample = true;
                }
            }
            if (needResample) scheduleSync(true);
        });
        const attrs = ["data-ds-dark-theme", "data-dream-skin", "data-dsh-bloom-backdrop", "class"];
        if (doc.documentElement) themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: attrs });
        if (doc.body) themeObserver.observe(doc.body, { attributes: true, attributeFilter: attrs });
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        animatingUntil = 0;
        pendingResample = false;
        cancelSyncFrame();
        cancelFrame();
        if (ro) { try { ro.disconnect(); } catch (_) {} ro = null; }
        if (themeObserver) { try { themeObserver.disconnect(); } catch (_) {} themeObserver = null; }
        if (typeof view.removeEventListener === "function") view.removeEventListener("resize", onResize);
        if (indicator && indicator.parentElement === container) {
            try { indicator.remove(); } catch (_) {}
        }
        container.removeAttribute("data-sliding");
        container.removeAttribute("data-sliding-animate");
        container.removeAttribute("data-sliding-variant");
        clearStyleVars();
    }

    return { update: update, dispose: dispose };
}

// Host tabs can be replaced without a React unmount on our side. Watch only
// their rows for selection changes and discover new rows in added subtrees.
function watchHostTabRows(doc, { selector, attributes, indicator, layout, subscribe, ignoreSessions }) {
    const view = doc?.defaultView, Observer = view?.MutationObserver;
    if (!doc?.body || !Observer) return () => {};
    const rows = new Map();
    // data-sidebar-drawer is on the entire mobile shell, including its chat header.
    const ignored = "[data-chat-flow], [data-conversation-scroll], [data-sidebar-right-panel], [data-dsh-bottom-panel], [data-sidebar-scrollport]"
        + (ignoreSessions ? ", [data-conversation-session]" : "");
    const isIndicator = node => node.nodeType === 1 && node.hasAttribute("data-dsh-host-tab-indicator");
    let frame = 0, animate = false;
    function release(entry) {
        entry.observer.disconnect();
        entry.indicator.dispose();
    }
    function update() {
        frame = 0;
        const allowAnimate = animate;
        animate = false;
        for (const [row, entry] of rows) {
            if (row.isConnected) continue;
            release(entry);
            rows.delete(row);
        }
        if (!rows.size) return;
        layout?.(rows.keys());
        for (const entry of rows.values()) entry.indicator.update(allowAnimate);
    }
    function schedule(allowAnimate) {
        if (allowAnimate) animate = true;
        if (!frame) frame = view.requestAnimationFrame ? view.requestAnimationFrame(update) : view.setTimeout(update, 0);
    }
    function watch(row) {
        if (rows.has(row) || !row.isConnected) return;
        const slider = attachDomSlidingIndicator(row, indicator(row));
        const observer = new Observer(records => {
            // Ignore our own indicator insertions and theme class updates.
            for (const record of records) {
                if (isIndicator(record.target)) continue;
                if (record.type === "childList" && [...record.addedNodes, ...record.removedNodes].every(isIndicator)) continue;
                schedule(true);
                break;
            }
        });
        observer.observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: attributes });
        rows.set(row, { observer, indicator: slider });
        schedule(false);
    }
    const bodyObserver = new Observer(records => {
        for (const row of rows.keys()) {
            if (!row.isConnected) { schedule(false); break; }
        }
        // Streaming chat updates and sidebar redraws never require a document scan.
        const skipped = new Map();
        for (const { target, addedNodes } of records) {
            if (!addedNodes.length) continue;
            if (!skipped.has(target)) skipped.set(target, Boolean(target.closest(ignored)));
            if (skipped.get(target)) continue;
            for (const node of addedNodes) {
                if (node.nodeType !== 1 || isIndicator(node)) continue;
                if (node.matches(selector)) watch(node);
                if (node.firstElementChild) for (const row of node.querySelectorAll(selector)) watch(row);
            }
        }
    });
    bodyObserver.observe(doc.body, { childList: true, subtree: true });
    for (const row of doc.querySelectorAll(selector)) watch(row);
    const unsubscribe = subscribe?.(() => schedule(false));
    return function () {
        unsubscribe?.();
        bodyObserver.disconnect();
        rows.forEach(release);
        rows.clear();
        if (frame) {
            if (view.cancelAnimationFrame) view.cancelAnimationFrame(frame);
            else view.clearTimeout(frame);
        }
    };
}

// Tabs and single-choice rows share one Tab stop. Use item positions for
// keyboard focus so ids need not be CSS selectors and disabled items are skipped.
function dshChoiceNavigation(count, selected, disabledAt, select, vertical = false) {
    const enabled = [];
    for (let i = 0; i < count; i++) if (!disabledAt(i)) enabled.push(i);
    const stop = enabled.includes(selected) ? selected : enabled[0];
    function onKeyDown(event) {
        if (!enabled.length || event.defaultPrevented || event.nativeEvent?.isComposing) return;
        const at = enabled.indexOf(stop);
        let next;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = enabled.length - 1;
        else if (event.key === "ArrowRight" || (vertical && event.key === "ArrowDown")) next = at + 1;
        else if (event.key === "ArrowLeft" || (vertical && event.key === "ArrowUp")) next = at - 1;
        else return;
        event.preventDefault();
        const index = enabled[(next + enabled.length) % enabled.length];
        event.currentTarget.querySelectorAll(":scope > button")[index]?.focus();
        if (index !== selected) select(index);
    }
    return { stop, onKeyDown };
}

function DshTabs(props) {
    const h = React.createElement;
    const p = props || {};
    const items = Array.isArray(p.items) ? p.items : [];
    const listRef = React.useRef(null);
    const sliding = useSlidingIndicator(listRef, p.value, {
        variant: "pill",
        selector: 'button[aria-selected="true"]',
        deps: [items.length],
    });
    const { stop, onKeyDown } = dshChoiceNavigation(items.length, items.findIndex(item => item.id === p.value),
        i => items[i].disabled, i => p.onChange?.(items[i].id));
    const cls = ["dsh-ui-tabs", p.className || ""].filter(Boolean).join(" ");
    return h("div", {
        ref: listRef,
        className: cls,
        role: "tablist",
        "aria-label": p.label || p["aria-label"],
        onKeyDown,
    }, sliding.element, items.map((item, index) => {
        const selected = item.id === p.value;
        return h("button", {
            key: item.id,
            type: "button",
            role: "tab",
            "data-dsh-tab": item.id,
            "aria-selected": selected,
            tabIndex: index === stop ? 0 : -1,
            disabled: Boolean(item.disabled),
            className: "dsh-ui-tab" + (selected ? " is-active" : ""),
            onClick: () => { if (!item.disabled && typeof p.onChange === "function") p.onChange(item.id); },
        }, item.label, item.badge != null ? h("span", { className: "dsh-ui-tab-badge" }, String(item.badge)) : null);
    }));
}

function DshFieldRow(props) {
    const h = React.createElement;
    const p = props || {};
    const cls = ["dsh-ui-field", p.inline ? "is-inline" : "", p.className || ""].filter(Boolean).join(" ");
    return h("div", { className: cls },
        h("div", { className: "dsh-ui-field-meta" },
            p.label ? h("div", { className: "dsh-ui-field-label" }, p.label) : null,
            p.description ? h("div", { className: "dsh-ui-field-desc" }, p.description) : null,
        ),
        h("div", { className: "dsh-ui-field-control" }, p.control != null ? p.control : p.children),
        p.error ? h("div", { className: "dsh-ui-field-error", role: "alert" }, p.error) : null,
    );
}

function DshSection(props) {
    const h = React.createElement;
    const p = props || {};
    const cls = ["dsh-ui-section", p.className || ""].filter(Boolean).join(" ");
    return h("section", { className: cls },
        (p.title || p.subtitle || p.actions) ? h("header", { className: "dsh-ui-section-head" },
            h("div", { className: "dsh-ui-section-titles" },
                p.title ? h("h4", { className: "dsh-ui-section-title" }, p.title) : null,
                p.subtitle ? h("p", { className: "dsh-ui-section-subtitle" }, p.subtitle) : null,
            ),
            p.actions ? h("div", { className: "dsh-ui-section-actions" }, p.actions) : null,
        ) : null,
        h("div", { className: "dsh-ui-section-body" }, p.children),
    );
}
