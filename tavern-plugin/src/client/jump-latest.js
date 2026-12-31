// 回到最新 — the one jump-to-latest control.
// Shown only while the reader is scrolled away from the newest content; a click (or Enter / Space) glides back to
// the end. The chat page (in place of the host's always-on 回到底部) and the stage backlog both use it, each in
// its own paint (`skin`). Pure helpers are tested in tests/jump-latest.test.mjs.

// How far from the end (px) still counts as "at the latest" (host chat uses 25; rows settle by a few px).
const JUMP_LATEST_SLACK = 32;
function jumpLatestAway(box, slack) {
    if (!box) return false;
    const floor = Math.max(0, box.scrollHeight - box.clientHeight);
    return floor - box.scrollTop > (slack == null ? JUMP_LATEST_SLACK : slack);
}
// Only continue a native glide when new content actually moved the end. A
// reader who intervenes owns the scroll position, including after unmount.
function jumpLatestScroll(box, done) {
    if (!box) return null;
    const reduced = typeof dshReducedMotion === "function" ? dshReducedMotion()
        : box.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced || !box.scrollTo || !jumpLatestAway(box, 2)) {
        if (box.scrollTo) box.scrollTo({ top: box.scrollHeight, behavior: "instant" });
        else box.scrollTop = box.scrollHeight;
        done?.(true);
        return null;
    }

    const controller = new AbortController();
    const signal = controller.signal;
    let target, timeout, retries = 2;
    function stop(cancelMotion = false) {
        if (signal.aborted) return;
        controller.abort();
        clearTimeout(timeout);
        if (cancelMotion && box.isConnected) box.scrollTo({ top: box.scrollTop, behavior: "instant" });
    }
    function interrupt(event) {
        if (event.type === "keydown" && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ", "Escape", "Tab"].includes(event.key)) return;
        stop(true);
        done?.(false);
    }
    function settle() {
        if (signal.aborted) return;
        const end = box.scrollHeight - box.clientHeight;
        if (end > target + 2 && end - box.scrollTop > 2 && retries > 0) {
            retries--;
            glide();
            return;
        }
        stop();
        done?.(!jumpLatestAway(box));
    }
    function fallback(delay) {
        clearTimeout(timeout);
        timeout = setTimeout(settle, delay);
    }
    function glide() {
        target = box.scrollHeight - box.clientHeight;
        fallback(1800);
        box.scrollTo({ top: target, behavior: "smooth" });
    }
    const input = { capture: true, passive: true, signal };
    for (const type of ["wheel", "touchstart", "pointerdown", "beforematch"]) box.addEventListener(type, interrupt, input);
    // The button becomes hidden on activation, so key events can target the document body.
    box.ownerDocument.addEventListener("keydown", interrupt, input);
    box.addEventListener("scrollend", settle, { signal });
    if (!("onscrollend" in box)) box.addEventListener("scroll", () => fallback(180), { passive: true, signal });
    glide();
    return () => stop(true);
}
// box: the scrolling element (or null while unknown). Returns { away, jump }. While a jump glides the control stays
// hidden; growth of the box's children re-evaluates `away` without a scroll event.
function useJumpLatest(box, options) {
    const slack = options && options.slack;
    const [away, setAway] = React.useState(false);
    const pending = React.useRef(null);
    React.useEffect(function () {
        if (!box) { setAway(false); return undefined; }
        let frame = 0;
        const check = function () {
            if (frame || pending.current) return;
            frame = requestAnimationFrame(function () {
                frame = 0;
                if (!pending.current) setAway(jumpLatestAway(box, slack));
            });
        };
        check();
        box.addEventListener("scroll", check, { passive: true });
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
        if (observer) { observer.observe(box); Array.from(box.children).forEach(child => observer.observe(child)); }
        return function () {
            pending.current?.();
            pending.current = null;
            cancelAnimationFrame(frame);
            box.removeEventListener("scroll", check);
            observer?.disconnect();
        };
    }, [box, slack]);
    const jump = React.useCallback(function (after) {
        if (!box) return;
        pending.current?.();
        setAway(false);
        pending.current = jumpLatestScroll(box, function (arrived) {
            pending.current = null;
            setAway(jumpLatestAway(box, slack));
            if (arrived && after) after();
        });
    }, [box, slack]);
    return { away, jump };
}
// props: { away, onJump(event), skin: "chat" | "stage", label?, className? }. Always mounted so it can animate in; while
// hidden it is visibility:hidden (out of the tab order and the accessibility tree). A keyboard press hands focus to
// props.focusAfter() (the list / the composer) once the control hides.
function JumpLatest(props) {
    const h = React.createElement;
    const label = props.label || (globalThis.__dshTavernT?.("common.5bf60b31") ?? "回到最新");
    return h("button", { type: "button", className: "fork-jump-latest is-" + (props.skin || "chat") + (props.className ? " " + props.className : ""),
        "data-shown": props.away ? "true" : undefined, "aria-hidden": props.away ? undefined : "true", tabIndex: props.away ? undefined : -1,
        title: label, "aria-label": label,
        onClick: function (event) {
            event.stopPropagation();
            const keyboard = event.detail === 0;
            props.onJump(keyboard && props.focusAfter ? props.focusAfter : undefined);
        } },
        h("svg", { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: "false" },
            h("path", { d: "M7 7.5l5 5 5-5M7 17.5h10" })));
}
