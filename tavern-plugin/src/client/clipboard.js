async function copyTavernText(text, targetWindow) {
    const win = targetWindow || (typeof window !== "undefined" ? window : globalThis);
    const nav = win && win.navigator ? win.navigator : (typeof navigator !== "undefined" ? navigator : null);
    const doc = win && win.document ? win.document : (typeof document !== "undefined" ? document : null);
    const value = String(text ?? "");
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === "function") {
        try {
            await nav.clipboard.writeText(value);
            return true;
        } catch (_) {}
    }
    if (doc && doc.body && typeof doc.execCommand === "function") {
        let area = null;
        try {
            area = doc.createElement("textarea");
            area.value = value;
            area.setAttribute("readonly", "");
            area.style.position = "fixed";
            area.style.top = "-9999px";
            area.style.left = "-9999px";
            area.style.opacity = "0";
            doc.body.appendChild(area);
            if (typeof area.focus === "function") area.focus({ preventScroll: true });
            area.select();
            if (typeof area.setSelectionRange === "function") {
                area.setSelectionRange(0, value.length);
            }
            const ok = doc.execCommand("copy");
            if (ok) return true;
        } catch (_) {
        } finally {
            if (area) area.remove();
        }
    }
    return false;
}
