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
// Only chase late content while the reader still wants to go to the end.
function jumpLatestScroll(box, done) {
    const interrupts = ["wheel", "touchstart", "pointerdown", "keydown", "beforematch"];
    let finished = false, timer = 0, extensions = 0;
    let destination = box.scrollHeight - box.clientHeight;
    function progressing(event) {
        if (event.target !== box || finished) return;
        // Older WebViews do not dispatch scrollend. Give a long native glide
        // time to finish instead of cutting it off at a fixed deadline.
        clearTimeout(timer);
        timer = setTimeout(settle, 180);
    }
    function cleanup() {
        finished = true;
        clearTimeout(timer);
        box.removeEventListener("scrollend", settle);
        box.removeEventListener("scroll", progressing);
        for (const name of interrupts) box.removeEventListener(name, interrupt, true);
    }
    function settle(event) {
        if (finished || (event && event.target !== box)) return;
        const end = box.scrollHeight - box.clientHeight;
        // A streamed paragraph or a rising keyboard can move the destination
        // mid-flight. Keep the same interrupt handlers for the short follow-up.
        if (!reduced && typeof box.scrollTo === "function" && end > destination + JUMP_LATEST_SLACK
            && end > box.scrollTop + JUMP_LATEST_SLACK && extensions < 2) {
            destination = end;
            extensions++;
            glide();
            return;
        }
        cleanup();
        if (jumpLatestAway(box, 2)) box.scrollTop = box.scrollHeight;
        done(true);
    }
    function interrupt(event) {
        if (event.type === "keydown" && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) return;
        cleanup();
        // Stop the native glide too, before the browser applies the user's input.
        if (typeof box.scrollTo === "function") box.scrollTo({ top: box.scrollTop, behavior: "instant" });
        done(false);
    }
    const reduced = typeof dshReducedMotion === "function" ? dshReducedMotion()
        : box.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof box.scrollTo !== "function") {
        settle();
        return null;
    }
    box.addEventListener("scrollend", settle);
    box.addEventListener("scroll", progressing, { passive: true });
    for (const name of interrupts) box.addEventListener(name, interrupt, { capture: true, passive: true });
    function glide() {
        clearTimeout(timer);
        timer = setTimeout(settle, 900);
        box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    }
    glide();
    return cleanup;
}
// box: the scrolling element (or null while unknown). Returns { away, jump }. While a jump glides the control stays
// hidden; growth of the box's children re-evaluates `away` without a scroll event.
function useJumpLatest(box, options) {
    const slack = options && options.slack;
    const [away, setAway] = React.useState(false);
    const cancelJump = React.useRef(null);
    React.useEffect(function () {
        if (!box) { setAway(false); return undefined; }
        let frame = 0;
        const check = function () {
            if (frame || cancelJump.current) return;
            frame = requestAnimationFrame(function () {
                frame = 0;
                if (!cancelJump.current) setAway(jumpLatestAway(box, slack));
            });
        };
        check();
        box.addEventListener("scroll", check, { passive: true });
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
        if (observer) { observer.observe(box); Array.from(box.children).forEach(child => observer.observe(child)); }
        return function () {
            cancelJump.current?.();
            cancelJump.current = null;
            cancelAnimationFrame(frame);
            box.removeEventListener("scroll", check);
            observer?.disconnect();
        };
    }, [box, slack]);
    const jump = React.useCallback(function (after) {
        if (!box) return;
        cancelJump.current?.();
        setAway(false);
        cancelJump.current = jumpLatestScroll(box, function (completed) {
            cancelJump.current = null;
            setAway(jumpLatestAway(box, slack));
            if (completed && after) after();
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
