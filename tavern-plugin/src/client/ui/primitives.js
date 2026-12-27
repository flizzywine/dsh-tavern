// Shared viewport breakpoints and floating placement.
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

// Keep the plugin API stable while the kit owns rendering, styling and keyboard behavior.
function DshButton(p) {
    const variant = p.variant || "secondary";
    return React.createElement(tavernModernUi.UI.Button, {
        type: p.type || "button",
        variant: variant === "danger" || variant === "outline" ? "secondary" : variant === "toolbar" ? "ghost" : variant,
        danger: variant === "danger", size: p.size, loading: p.loading, disabled: p.disabled,
        className: p.className, title: p.title, "aria-label": p.ariaLabel || p["aria-label"],
        "aria-pressed": p.pressed != null ? Boolean(p.pressed) : p["aria-pressed"],
        onClick: p.onClick, ref: p.buttonRef,
    }, p.children);
}

function DshBadge({ tone, className, title, children }) {
    return React.createElement(tavernModernUi.UI.Badge, {
        tone: tone === "warn" ? "warning" : tone || "neutral", className, title,
    }, children);
}

function DshTabs(p) {
    return React.createElement(tavernModernUi.UI.Tabs, {
        items: Array.isArray(p.items) ? p.items : [], value: p.value, onChange: p.onChange,
        label: p.label || p["aria-label"], className: p.className,
    });
}

function DshFieldRow(p) {
    return React.createElement(tavernModernUi.UI.Field, {
        label: p.label || "", description: p.description, error: p.error,
        className: [p.inline ? "is-inline" : "", p.className].filter(Boolean).join(" "),
    }, p.control ?? p.children);
}

function DshSection(p) {
    return React.createElement(tavernModernUi.UI.Section, {
        title: p.title || "", description: p.subtitle, action: p.actions, variant: "plain", className: p.className,
    }, p.children);
}
