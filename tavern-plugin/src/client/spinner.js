// Preserve delayed display, inline space and the fade-out lifecycle for existing callers.
const SPINNER_DELAY_MS = 150;
function Spinner(props) {
    const h = React.createElement;
    const p = props || {}, out = !!p.out, delay = typeof p.delay === "number" ? p.delay : SPINNER_DELAY_MS;
    const [ready, setReady] = React.useState(delay <= 0);
    React.useEffect(function () {
        if (ready || out) return;
        const timer = setTimeout(() => setReady(true), delay);
        return () => clearTimeout(timer);
    }, [ready, out, delay]);
    if (p.fill && !ready) return null;
    return h("span", { className: "fork-spinner" + (p.fill ? " is-fill" : "") + (p.className ? " " + p.className : ""),
        "data-out": ready && out ? true : undefined, role: p.label ? "status" : undefined,
        "aria-label": p.label || undefined, "aria-hidden": p.label ? undefined : true },
        ready ? h(tavernModernUi.UI.Spinner, { size: "100%" }) : null);
}
