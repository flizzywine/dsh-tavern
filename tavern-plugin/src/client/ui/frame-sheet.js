// 展开大屏 / 放大面板: the card frame in a dialog sheet over a
// dimmed page. 关闭, Esc and a press on the dimmed page close it through the shared popup
// stack (inline-field.js overlayPush). The live iframe never moves: reparenting would reload
// card scripts. It is lifted into the top layer and laid exactly over the sheet's body.
// The sheet starts below the Windows title bar (--fork-safe-top), whose native window buttons
// cover the top 40 px of the page.
let closeTavernFrameSheet = null;
function openTavernFrameSheet(frame, options) {
    closeTavernFrameSheet?.();
    const doc = frame.ownerDocument, win = doc.defaultView;
    const title = options?.title || (globalThis.__dshTavernT?.("common.846dedf8") ?? "人物卡面板"), wide = Boolean(options?.wide);
    const previousStyle = frame.getAttribute("style");
    const previousPopover = frame.getAttribute("popover");
    const previousFocus = doc.activeElement;
    const height = Math.round(frame.getBoundingClientRect().height);

    const layer = doc.createElement("div");
    layer.className = "dsh-tavern-frame-sheet-layer";
    const scrim = doc.createElement("div");
    scrim.className = "dsh-tavern-frame-sheet-scrim";
    scrim.style.cssText = "position:fixed;inset:0;z-index:var(--dsh-z-modal);display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:max(var(--dsh-safe-top), 18px) max(var(--dsh-safe-right), 18px) max(var(--dsh-safe-bottom), 18px) max(var(--dsh-safe-left), 18px);border:0;background:var(--dsh-ui-scrim);";
    const sheet = doc.createElement("section");
    sheet.className = "dsh-tavern-frame-sheet" + (wide ? " is-wide" : "");
    sheet.style.cssText = "display:flex;flex-direction:column;box-sizing:border-box;width:" + (wide ? "100%" : "min(760px, 100%)") + ";height:" + (wide ? "100%" : "auto") + ";max-height:100%;min-height:0;overflow:hidden;border:1px solid var(--dsh-ui-border);border-radius:var(--dsh-ui-radius-lg);background:var(--dsh-ui-surface);color:var(--dsh-ui-text);font-family:var(--dsh-ui-font-sans);";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", title);
    const head = doc.createElement("header");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:var(--dsh-ui-space-3);padding:var(--dsh-ui-space-3) var(--dsh-ui-space-4);";
    const heading = doc.createElement("h2");
    heading.style.cssText = "margin:0;font-size:var(--dsh-ui-fs-title);";
    heading.textContent = title;
    const close = doc.createElement("button");
    close.type = "button";
    close.style.cssText = "padding:var(--dsh-ui-space-2) var(--dsh-ui-space-3);border:1px solid var(--dsh-ui-border);border-radius:var(--dsh-ui-radius-md);background:var(--dsh-ui-surface-raised);color:var(--dsh-ui-text);font:inherit;cursor:pointer;";
    close.textContent = (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭");
    close.setAttribute("aria-label", (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"));
    head.append(heading, close);
    const body = doc.createElement("div");
    body.className = "dsh-tavern-frame-sheet-body";
    body.style.cssText = "flex:1 1 auto;min-height:120px;width:100%;height:" + (wide ? "auto" : "var(--dsh-frame-sheet-height, auto)") + ";";
    if (!wide && height > 0) body.style.setProperty("--dsh-frame-sheet-height", height + "px");
    sheet.append(head, body);
    scrim.append(sheet);
    const style = doc.createElement("style");
    style.textContent = "@media (max-width: 600px) { .dsh-tavern-frame-sheet-scrim { padding: 0 !important; } .dsh-tavern-frame-sheet { width: 100% !important; height: 100% !important; border: 0 !important; border-radius: 0 !important; } }";
    layer.append(style, scrim);

    const place = () => {
        const box = body.getBoundingClientRect();
        frame.style.cssText = (previousStyle || "") + ";position:fixed!important;inset:auto!important;left:" + box.left + "px!important;top:" + box.top + "px!important;width:" + box.width + "px!important;height:" + box.height + "px!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;box-sizing:border-box!important;border:0!important;border-radius:var(--dsh-ui-radius-md)!important;z-index:calc(var(--dsh-z-modal) + 1)!important;overflow:hidden!important;pointer-events:auto!important;";
    };
    let observer, resize, unstack, frameWindow = null;
    const onFrameKey = event => { if (event.key === "Escape") { event.preventDefault(); restore(); } };
    const hidePopover = element => {
        try { if (typeof element.hidePopover === "function" && element.matches(":popover-open")) element.hidePopover(); } catch (_) { /* unsupported selector or already closed */ }
    };
    const restore = () => {
        if (closeTavernFrameSheet !== restore) return;
        closeTavernFrameSheet = null;
        unstack?.();
        observer?.disconnect();
        resize?.disconnect();
        win.removeEventListener("resize", place);
        try { frameWindow?.removeEventListener("keydown", onFrameKey); } catch (_) { /* the frame navigated away */ }
        frame.removeAttribute("data-dsh-tavern-expanded");
        hidePopover(frame);
        if (previousPopover === null) frame.removeAttribute("popover");
        else frame.setAttribute("popover", previousPopover);
        if (previousStyle === null) frame.removeAttribute("style");
        else frame.setAttribute("style", previousStyle);
        hidePopover(scrim);
        layer.remove();
        if (previousFocus?.isConnected) previousFocus.focus();
    };
    closeTavernFrameSheet = restore;
    close.addEventListener("click", restore);
    try {
        frame.setAttribute("data-dsh-tavern-expanded", "");
        doc.body.append(layer);
        // Top layer, so the sheet also covers a page already in fullscreen or a modal stage.
        // The frame is shown after the scrim and therefore stacks above it.
        if (typeof scrim.showPopover === "function" && typeof frame.showPopover === "function") {
            try {
                scrim.setAttribute("popover", "manual");
                scrim.showPopover();
                place();
                frame.setAttribute("popover", "manual");
                frame.showPopover();
            } catch (_) {
                hidePopover(frame);
                hidePopover(scrim);
                scrim.removeAttribute("popover");
                if (previousPopover === null) frame.removeAttribute("popover");
                else frame.setAttribute("popover", previousPopover);
            }
        }
        place();
        unstack = overlayPush({ nodes: () => [sheet, frame], close: restore });
        // A same-origin (trusted) card keeps Esc working after a click inside it; a sandboxed
        // frame's keys never reach the page.
        try { frameWindow = frame.contentWindow; frameWindow?.addEventListener("keydown", onFrameKey); } catch (_) { frameWindow = null; }
        close.focus({ preventScroll: true });
        win.addEventListener("resize", place);
        if (typeof win.ResizeObserver === "function") { resize = new win.ResizeObserver(place); resize.observe(body); }
        observer = new win.MutationObserver(() => {
            if (!frame.isConnected || frame.getAttribute("aria-hidden") === "true") restore();
        });
        observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-hidden"] });
    } catch (error) { restore(); throw error; }
    return restore;
}
