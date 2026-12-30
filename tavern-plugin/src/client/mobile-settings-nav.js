// The action slot mounts once per settings dialog. Keep the host buttons as the source
// of truth for selection (including deep links), labels and plugin lifetime.
const MOBILE_SETTINGS_KEY = "dsh-tavern:mobile-settings-pins";
const MOBILE_SETTINGS_DEFAULTS = ["dream-skin", "models", "dsh-tavern", "dsh-tavern-image"];
const MOBILE_SETTINGS_APP = new Set(["general", "account", "remote-connection", "pocket", "profile-bridge", "dsh-local-voice", "dsh-tavern-about"]);
const MOBILE_SETTINGS_SHORT = new Map([
    ["dream-skin", "settingsNav.appearance"], ["dsh-tavern", "settingsNav.tavern"],
    ["dsh-tavern-image", "settingsNav.illustration"], ["tts", "settingsNav.voice"],
    ["general", "settingsNav.general"], ["profile-bridge", "settingsNav.launcher"],
    ["better-sidebar", "settingsNav.cards"], ["remote-connection", "settingsNav.remote"],
    ["dsh-tavern-plugins", "common.76fcd732"]
]);

function readMobileSettingsPins() {
    try {
        const ids = JSON.parse(localStorage.getItem(MOBILE_SETTINGS_KEY));
        if (Array.isArray(ids) && ids.length && ids.length <= 4 && ids.every(id => typeof id === "string" && id)) return [...new Set(ids)];
    } catch {}
    return MOBILE_SETTINGS_DEFAULTS;
}

function mobileSettingsIcon(id) {
    const h = React.createElement;
    const path = Object.hasOwn(SETTINGS_NAV_ICONS, id) && tavernModernUi.UI.iconPath(SETTINGS_NAV_ICONS[id]);
    if (path) return h("svg", { width: 22, height: 22, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor",
        strokeWidth: 1.2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("path", { d: path }));
    const name = { general: "sliders", models: "package", "dream-skin": "palette", "better-sidebar": "card",
        "remote-connection": "phone", account: "users", "agent-presets": "figure" }[id];
    return h(Icon, { name: name || "gear", size: 22 });
}

function MobileSettingsNav({ slots }) {
    const anchor = React.useRef(null);
    const [host, setHost] = React.useState(null);
    React.useLayoutEffect(() => {
        const panel = anchor.current.closest('[data-shortcut-modal="settings"]');
        const list = panel?.querySelector(':scope > nav [class*="_navList"]');
        const close = panel?.querySelector(':scope > [class*="_header"] > button[class*="_close"]');
        const options = panel?.querySelector(':scope > [class*="_options"]');
        if (!list || !close || !options || !ReactDOM?.createPortal || !DshUi?.useModalLayer || !window.matchMedia) return;
        const media = window.matchMedia(DSH_PHONE_MEDIA_QUERY + ", " + DSH_TABLET_MEDIA_QUERY + " and (pointer: coarse)");
        const observer = new MutationObserver(sync);
        function sync() {
            if (!media.matches) return setHost(null);
            const buttons = [...list.querySelectorAll(":scope > button")];
            const ids = settingsSectionIds(slots.entries("settings.section"));
            const active = buttons.findIndex(b => b.getAttribute("aria-current") === "true");
            // During plugin registration the slot ledger can change before React commits the new list.
            if (active < 0 || ids.length !== buttons.length) return setHost(null);
            const rows = buttons.map((button, i) => ({ id: ids[i], button, label: button.textContent.trim() }));
            setHost({ panel, close, options, list, rows, active: rows[active] });
        }
        function resize() {
            observer.disconnect();
            if (media.matches) {
                observer.observe(list, { childList: true, subtree: true, characterData: true,
                    attributes: true, attributeFilter: ["aria-current"] });
                observer.observe(panel.ownerDocument.documentElement, { attributeFilter: ["data-dsh-native-webview", "data-dsh-native-edge-to-edge"] });
            }
            sync();
        }
        resize();
        media.addEventListener("change", resize);
        const unsubscribe = slots.subscribe("settings.section", sync);
        return () => { unsubscribe(); media.removeEventListener("change", resize); observer.disconnect(); };
    }, [slots]);
    return React.createElement(React.Fragment, null, React.createElement("span", { hidden: true, ref: anchor }),
        host && ReactDOM.createPortal(React.createElement(MobileSettingsControls, host), host.panel));
}

function MobileSettingsControls({ panel, close, options, list, rows, active }) {
    const h = React.createElement;
    useTavernLocale();
    const [saved, setSaved] = React.useState(readMobileSettingsPins);
    const [open, setOpen] = React.useState(false);
    const [draft, setDraft] = React.useState(null);
    const [warning, setWarning] = React.useState("");
    const sheet = React.useRef(null);
    const available = ids => ids.filter(id => rows.some(row => row.id === id));
    const visible = available(saved);
    const pins = visible.length ? visible : available(MOBILE_SETTINGS_DEFAULTS);
    const editing = draft !== null;
    const selected = editing ? available(draft) : [];
    const dismiss = () => { setWarning(""); setDraft(null); if (!editing) setOpen(false); };
    DshUi.useModalLayer(sheet, open, dismiss);

    React.useLayoutEffect(() => {
        const nav = list.closest("nav"), header = close.parentElement;
        const focused = nav.contains(document.activeElement);
        // Keep the pet behind this dialog without a body:has() selector that
        // invalidates the whole conversation on every composer mutation.
        const body = panel.ownerDocument.body;
        body.setAttribute("data-dsh-settings-dock", "");
        nav.inert = header.inert = true;
        if (focused) panel.focus({ preventScroll: true });
        return () => {
            body.removeAttribute("data-dsh-settings-dock");
            nav.inert = header.inert = false;
        };
    }, [list, close, panel]);
    React.useLayoutEffect(() => {
        if (!open) return;
        options.inert = true;
        return () => { options.inert = false; };
    }, [open, options]);
    React.useEffect(() => { setOpen(false); setDraft(null); setWarning(""); }, [active.id]);

    // The host reuses one scroller across sections. Remember positions only
    // during this dialog and leave external deep links to the host.
    const positions = React.useRef(new Map());
    const destination = React.useRef(null);
    React.useLayoutEffect(() => {
        const id = destination.current;
        destination.current = null;
        if (id !== active.id) return;
        const target = positions.current.get(id) || 0;
        options.scrollTop = target;
        const initial = options.scrollTop;
        if (initial >= target - 1) return;

        // A lazy section may still be showing its placeholder. Never compete
        // with a new gesture, keyboard navigation or a host focus change.
        const view = options.ownerDocument.defaultView;
        const deadline = view.performance.now() + 1500;
        const events = ["wheel", "touchstart", "pointerdown", "keydown", "focusin"];
        let frame;
        function stop() {
            view.cancelAnimationFrame(frame);
            for (const type of events) options.removeEventListener(type, stop, true);
        }
        function restore(now) {
            if (now > deadline || destination.current || Math.abs(options.scrollTop - initial) > 1) return stop();
            if (options.scrollHeight - options.clientHeight >= target - 1) {
                options.scrollTop = target;
                return stop();
            }
            frame = view.requestAnimationFrame(restore);
        }
        for (const type of events) options.addEventListener(type, stop, { capture: true, passive: true });
        frame = view.requestAnimationFrame(restore);
        return stop;
    }, [active.id, options]);

    function select(row) {
        setOpen(false);
        if (row.id !== active.id) {
            positions.current.set(active.id, options.scrollTop);
            destination.current = row.id;
            row.button.click();
        }
    }
    function toggle(id) {
        setWarning("");
        if (selected.includes(id)) setDraft(selected.filter(key => key !== id));
        else if (selected.length < 4) setDraft([...selected, id]);
        else setWarning(tavernT("settingsNav.full"));
    }
    function save() {
        try { localStorage.setItem(MOBILE_SETTINGS_KEY, JSON.stringify(selected)); }
        catch { setWarning(tavernT("settingsNav.error")); return; }
        setSaved(selected);
        setOpen(false);
        setDraft(null);
    }
    function entry(row, compact) {
        const index = selected.indexOf(row.id);
        const short = MOBILE_SETTINGS_SHORT.get(row.id);
        const label = short && (compact || row.id === "dsh-tavern") ? tavernT(short) : row.label;
        const edit = editing && !compact;
        return h("button", { key: row.id, type: "button", "data-section": row.id,
            "aria-label": row.label, "aria-pressed": edit ? index >= 0 : undefined,
            "aria-current": !edit && row.id === active.id ? "page" : undefined,
            onClick: () => edit ? toggle(row.id) : select(row) },
            mobileSettingsIcon(row.id), h("span", null, label),
            edit && index >= 0 && h("b", null, index + 1));
    }
    function group(title, items) {
        if (!items.length) return null;
        return h("section", null, title && h("h3", null, title),
            h("div", { className: "dsh-settings-grid" }, items.map(row => entry(row, false))));
    }
    const title = tavernT(editing ? "settingsNav.edit" : "settingsNav.all");
    const { dshNativeWebview, dshNativeEdgeToEdge } = panel.ownerDocument.documentElement.dataset;
    const isApk = dshNativeWebview === "1" || dshNativeEdgeToEdge === "1";
    return h(React.Fragment, null,
        h("div", { className: "dsh-settings-heading", "data-section": active.id, inert: open },
            h("strong", { "aria-live": "polite" }, active.label),
            h("button", { type: "button", onClick: () => close.click() }, tavernT(isApk ? "settingsNav.exit" : "common.33246f6a"))),
        h("div", { role: "navigation", className: "dsh-settings-dock", inert: open, "aria-label": tavernT("settingsNav.favorites") },
            pins.map(id => entry(rows.find(row => row.id === id), true)),
            h("button", { type: "button", "aria-label": tavernT("settingsNav.all"), "aria-haspopup": "dialog",
                "aria-expanded": open, "aria-current": pins.includes(active.id) ? undefined : "page", onClick: () => setOpen(true) },
                h(Icon, { name: "widget", size: 22 }), h("span", null, tavernT("common.778fc8f9")))),
        open && h("div", { className: "dsh-settings-scrim", onClick: e => { if (e.target === e.currentTarget) dismiss(); } },
            h("div", { ref: sheet, className: "dsh-settings-sheet", role: "dialog", "aria-modal": true, "aria-label": title },
                h("div", { className: "dsh-settings-heading" }, h("strong", null, title),
                    h("button", { type: "button", disabled: editing && !selected.length, onClick: editing ? save : () => setDraft(pins) },
                        tavernT(editing ? "common.fadf24db" : "settingsNav.edit")),
                    h("button", { type: "button", "aria-label": tavernT(editing ? "common.4d0b4688" : "common.6c14bd7f"), onClick: dismiss },
                        h(Icon, { name: "close", size: 18 }))),
                h("div", { className: "dsh-settings-directory" }, editing
                    ? h(React.Fragment, null, h("p", { role: "status" }, warning || tavernT("settingsNav.order")), group(null, rows))
                    : h(React.Fragment, null,
                        group(tavernT("settingsNav.creative"), rows.filter(row => !MOBILE_SETTINGS_APP.has(row.id))),
                        group(tavernT("settingsNav.system"), rows.filter(row => MOBILE_SETTINGS_APP.has(row.id))))))));
}
