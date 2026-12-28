// small shared pieces for settings panels.

// Stage actions have historical names; keep their public keys stable.
const STAGE_ICON_NAMES = {
    "pencil": "edit",
    "speaker": "volume",
    "speaker-low": "volume",
    "speaker-off": "volumeMute",
    "chevron": "down",
    "chevron-left": "left",
    "zoom": "zoomIn",
    "replay": "refresh",
    "send": "arrowUp",
    "eye-off": "eyeOff",
    "backlog": "list",
    "shrink": "collapse",
    "figure": "user",
    "figure-off": "userOff",
    "prev": "previousTrack",
    "next": "nextTrack",
    "gear": "settings",
    "to-end": "skipToEnd",
    "film-mode": "film",
    "message": "chat",
    "die-covered": "dieHidden",
};
function Icon({ name, size = 16 }) {
    return React.createElement(tavernModernUi.UI.Icon, { name: STAGE_ICON_NAMES[name] || name, size, className: "fork-icon" });
}

// Floating panels (menus, tooltips) are placed in viewport coordinates from the trigger's rect: below it
// (above when there is more room there), starting at its left edge (or its right edge with align "end"),
// flipped and then clamped so they never leave the viewport or, inside a modal, its content area (the
// left nav would clip them otherwise). Pure; tests/fork-bubble-modes.test.mjs.
// anchor { left, top, right, bottom }, size { width, height } (natural), viewport { width, height },
// options { bounds { left, right }, gap, margin, minWidth, align, prefer } → { left, top, width, maxHeight, up }.
function floatingPanelPlace(anchor, size, viewport, options) {
    const o = options || {};
    const gap = o.gap == null ? 6 : o.gap, margin = o.margin == null ? 8 : o.margin;
    const want = Math.max(size.width || 0, o.minWidth || 0);
    let lo = margin, hi = viewport.width - margin;
    // Stay inside the content area when it is wide enough; otherwise float over it within the viewport.
    if (o.bounds) {
        const l = Math.max(lo, o.bounds.left + margin), r = Math.min(hi, o.bounds.right - margin);
        if (r - l >= want) { lo = l; hi = r; }
    }
    const width = Math.max(0, Math.min(want, hi - lo));
    const start = anchor.left, end = anchor.right - width;
    let left = o.align === "end" ? end : start;
    if (left < lo || left + width > hi) { const flipped = o.align === "end" ? start : end; if (flipped >= lo && flipped + width <= hi) left = flipped; }
    left = Math.min(Math.max(left, lo), hi - width);
    const below = viewport.height - margin - (anchor.bottom + gap), above = anchor.top - gap - margin;
    // prefer "up": above whenever it fits (or has more room), so a tip never covers the buttons below its trigger.
    const up = o.prefer === "up" ? size.height <= above || above > below : size.height > below && above > below;
    const maxHeight = Math.max(0, up ? above : below);
    const height = Math.min(size.height || 0, maxHeight);
    return { left: Math.round(left), top: Math.round(up ? anchor.top - gap - height : anchor.bottom + gap), width: Math.round(width), maxHeight: Math.floor(maxHeight), up };
}
// A floating panel rendered into <body> (above modals and their nav) with fixed positioning from
// `anchor` (a ref to the trigger). Re-placed after every render and on scroll / resize; a panel taller
// than its room scrolls inside itself, and its own scrolling (wheel, touch, focus into view) moves no
// trigger, so it does not re-place it (re-measuring the natural height would reset the scroll).
// props: anchor, className, style, align, minWidth, gap, popRef, children, and any DOM attributes.
function FloatingPanel(props) {
    const h = React.createElement;
    const { anchor, className, style, align, minWidth, gap, prefer, popRef, children, ...rest } = props;
    const node = React.useRef(null);
    const useLayout = React.useLayoutEffect || React.useEffect;
    function place() {
        const menu = node.current, trigger = anchor && anchor.current;
        if (!menu || !trigger || typeof window === "undefined") return;
        // Natural size first (no inline constraints), then the placement; the panel keeps its scroll.
        const scrolled = menu.scrollTop;
        menu.style.width = ""; menu.style.maxHeight = "";
        const natural = menu.getBoundingClientRect();
        const area = trigger.closest ? trigger.closest(".fork-modal-body") : null;
        const at = floatingPanelPlace(trigger.getBoundingClientRect(), { width: Math.ceil(natural.width), height: Math.ceil(natural.height) },
            { width: window.innerWidth, height: window.innerHeight }, { bounds: area ? area.getBoundingClientRect() : null, align, minWidth, gap, prefer });
        Object.assign(menu.style, { left: at.left + "px", top: at.top + "px", width: at.width + "px", maxHeight: at.maxHeight + "px" });
        menu.setAttribute("data-placed", at.up ? "up" : "down");
        menu.scrollTop = scrolled;
    }
    useLayout(function () { place(); });
    React.useEffect(function () {
        if (typeof window === "undefined") return undefined;
        const again = event => { if (!(event && event.type === "scroll" && node.current && node.current.contains(event.target))) place(); };
        window.addEventListener("resize", again);
        window.addEventListener("scroll", again, true);
        return () => { window.removeEventListener("resize", again); window.removeEventListener("scroll", again, true); };
    }, []);
    const element = h("div", { ...rest, ref: value => { node.current = value; if (popRef) popRef.current = value; }, className: "fork-popover" + (className ? " " + className : ""), style }, children);
    return typeof ReactDOM !== "undefined" && ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && document.body ? ReactDOM.createPortal(element, document.body) : element;
}

// "?" badge whose help text shows on hover / keyboard focus / tap, instead of inline paragraphs. The
// visible text floats (FloatingPanel); a hidden copy stays in place for aria-describedby.
// A click (or tap) pins it open past the pointer leaving; a click while pinned, Esc or a click outside closes it.
// `interactive` lets the text hold links (a licence page) — the body takes the
// pointer and stays while the pointer crosses to it, Tab from「?」enters it and leaves it again, Esc closes it first.
// `face` replaces the「?」with a visible label of its own (a badge such as「主书」) whose meaning the text explains;
// `faceClassName` styles it. `prefer: "up"` opens it above the trigger when it fits (a tip over the last row must not cover the buttons below).
function HelpTip(props) {
    if (!props.face && typeof tavernModernUi !== "undefined" && tavernModernUi && tavernModernUi.UI && tavernModernUi.UI.HelpTip) {
        return React.createElement(tavernModernUi.UI.HelpTip, {
            label: props.label || (globalThis.__dshTavernT?.("common.26670dda") ?? "说明"),
            interactive: !!props.interactive,
            side: props.prefer === "up" ? "top" : "bottom",
        }, props.children);
    }
    const h = React.createElement;
    const id = React.useId();
    const [open, setOpen] = React.useState(false);
    const [pinned, setPinned] = React.useState(false);
    const button = React.useRef(null), pop = React.useRef(null), wrap = React.useRef(null), timer = React.useRef(0), quiet = React.useRef(false);
    const interactive = !!props.interactive;
    React.useEffect(() => () => clearTimeout(timer.current), []);
    const show = () => { clearTimeout(timer.current); setOpen(true); };
    const close = () => { clearTimeout(timer.current); setPinned(false); setOpen(false); };
    const hide = () => { if (pinned) return; clearTimeout(timer.current); if (interactive) timer.current = setTimeout(() => setOpen(false), 200); else setOpen(false); };
    const inside = node => !!node && !!(wrap.current?.contains(node) || pop.current?.contains(node));
    React.useEffect(() => {
        if (!pinned) return undefined;
        const away = event => { if (!inside(event.target)) close(); };
        document.addEventListener("pointerdown", away, true);
        return () => document.removeEventListener("pointerdown", away, true);
    }, [pinned]);
    const links = () => pop.current ? [...pop.current.querySelectorAll("a[href],button")] : [];
    const keyboard = target => { try { return target.matches(":focus-visible"); } catch (_) { return false; } };
    // Focus handed back to 「?」 (Esc, Tab past the last link) does not reopen it.
    const back = () => { quiet.current = true; button.current?.focus(); quiet.current = false; };
    const keys = event => {
        if (event.key === "Escape" && open) { event.stopPropagation(); close(); if (event.target !== button.current) back(); return; }
        if (!interactive || !open || event.key !== "Tab") return;
        const list = links();
        if (event.target === button.current && !event.shiftKey && list.length) { event.preventDefault(); list[0].focus(); }
        else if (event.target === list[0] && event.shiftKey) { event.preventDefault(); button.current?.focus(); }
        else if (event.target === list[list.length - 1] && !event.shiftKey) { close(); back(); }
    };
    return h("span", { ref: wrap, className: "fork-help-tip" + (open ? " is-open" : ""), onMouseEnter: show, onMouseLeave: hide, onKeyDown: keys,
            onBlur: interactive ? event => { if (!inside(event.relatedTarget)) close(); } : undefined },
        h("button", { ref: button, type: "button", className: props.face ? "fork-help-tip-face" + (props.faceClassName ? " " + props.faceClassName : "") : "fork-help-tip-button", "aria-label": props.label || (globalThis.__dshTavernT?.("common.26670dda") ?? "说明"), "aria-describedby": id, "aria-expanded": open,
            onClick: event => { event.preventDefault(); event.stopPropagation(); if (pinned) close(); else { clearTimeout(timer.current); setPinned(true); setOpen(true); } },
            onFocus: event => { if (!quiet.current && keyboard(event.target)) setOpen(true); },
            onBlur: interactive ? undefined : close }, props.face || "?"),
        h("span", { id: id, className: "fork-help-tip-text", inert: interactive || undefined }, props.children),
        open ? h(FloatingPanel, { anchor: button, popRef: pop, className: "fork-help-tip-body" + (interactive ? " is-interactive" : ""), gap: 6, prefer: props.prefer,
            ...(interactive ? { role: "group", "aria-label": props.label || (globalThis.__dshTavernT?.("common.26670dda") ?? "说明") } : { role: "tooltip", "aria-hidden": true }) }, props.children) : null);
}
