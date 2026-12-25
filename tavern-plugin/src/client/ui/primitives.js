// Canonical DSH Tavern engine UI primitives, breakpoints & floating placement utility
// (see docs/specs/ui-architecture.md §3.3 & §3.4).
// All visual rules live under `@layer dsh.primitives` in tavern.css using --dsh-ui-* tokens.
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

function DshButton(props) {
    const h = React.createElement;
    const p = props || {};
    const variant = p.variant || "secondary";
    const size = p.size || "md";
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Button) {
        return h(tavernModernUi.UI.Button, {
            type: p.type || "button", variant: variant === "danger" || variant === "secondary" ? "outline" : variant,
            danger: variant === "danger", size, loading: p.loading, disabled: Boolean(p.disabled || p.loading),
            className: p.className, title: p.title, "aria-label": p.ariaLabel || p["aria-label"],
            "aria-pressed": p.pressed != null ? Boolean(p.pressed) : p["aria-pressed"],
            onClick: p.onClick, ref: p.buttonRef,
        }, p.children);
    }
    const cls = [
        "dsh-ui-btn",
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
        "aria-pressed": p.pressed != null ? Boolean(p.pressed) : p["aria-pressed"],
        onClick: p.onClick,
        ref: p.buttonRef,
    }, p.children);
}

function DshBadge(props) {
    const h = React.createElement;
    const p = props || {};
    const tone = p.tone || "neutral";
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Badge) {
        return h(tavernModernUi.UI.Badge, { tone, className: p.className, title: p.title }, p.children);
    }
    const cls = ["dsh-ui-badge", "is-" + tone, p.className || ""].filter(Boolean).join(" ");
    return h("span", { className: cls, title: p.title }, p.children);
}

function DshTabs(props) {
    const h = React.createElement;
    const p = props || {};
    const items = Array.isArray(p.items) ? p.items : [];
    const listRef = React.useRef(null);
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Tabs) {
        return h(tavernModernUi.UI.Tabs, { items, value: p.value, onChange: p.onChange,
            label: p.label || p["aria-label"], className: p.className });
    }
    function onKeyDown(event) {
        if (!items.length) return;
        const enabled = items.filter(item => !item.disabled);
        if (!enabled.length) return;
        const idx = enabled.findIndex(item => item.id === p.value);
        let next = null;
        if (event.key === "ArrowRight") next = enabled[(idx + 1 + enabled.length) % enabled.length];
        else if (event.key === "ArrowLeft") next = enabled[(idx - 1 + enabled.length) % enabled.length];
        else if (event.key === "Home") next = enabled[0];
        else if (event.key === "End") next = enabled[enabled.length - 1];
        if (!next) return;
        event.preventDefault();
        if (typeof p.onChange === "function") p.onChange(next.id);
        const btn = listRef.current && listRef.current.querySelector('[data-dsh-tab="' + String(next.id).replace(/"/g, '\\"') + '"]');
        if (btn && typeof btn.focus === "function") btn.focus();
    }
    const cls = ["dsh-ui-tabs", p.className || ""].filter(Boolean).join(" ");
    return h("div", {
        ref: listRef,
        className: cls,
        role: "tablist",
        "aria-label": p.label || p["aria-label"],
        onKeyDown,
    }, items.map(item => {
        const selected = item.id === p.value;
        return h("button", {
            key: item.id,
            type: "button",
            role: "tab",
            "data-dsh-tab": item.id,
            "aria-selected": selected,
            tabIndex: selected ? 0 : -1,
            disabled: Boolean(item.disabled),
            className: "dsh-ui-tab" + (selected ? " is-active" : ""),
            onClick: () => { if (!item.disabled && typeof p.onChange === "function") p.onChange(item.id); },
        }, item.label, item.badge != null ? h("span", { className: "dsh-ui-tab-badge" }, String(item.badge)) : null);
    }));
}

function DshFieldRow(props) {
    const h = React.createElement;
    const p = props || {};
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Field) {
        return h(tavernModernUi.UI.Field, { label: p.label || "", description: p.description, error: p.error,
            className: [p.inline ? "is-inline" : "", p.className || ""].filter(Boolean).join(" ") },
            p.control != null ? p.control : p.children);
    }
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
    if (typeof tavernModernUi !== "undefined" && tavernModernUi?.UI?.Section) {
        return h(tavernModernUi.UI.Section, { title: p.title || "", description: p.subtitle,
            action: p.actions, variant: "plain", className: p.className }, p.children);
    }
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
