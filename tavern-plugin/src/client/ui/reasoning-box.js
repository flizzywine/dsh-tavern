// A step and a whole turn differ in how they collect text. Formatting, disclosure
// and following the live tail belong here so every message surface behaves alike.
function TavernReasoningBox({ text, live, reasoningView, depth, wholeTurn }) {
    const h = React.createElement;
    const active = Boolean(live);
    const display = typeof formatTavernReasoningText === "function"
        ? formatTavernReasoningText(text, { view: reasoningView, depth })
        : String(text || "");
    const details = React.useRef(null), pre = React.useRef(null);
    const scroll = React.useRef({ pinned: true, lastTop: 0, programmaticTop: null, frame: 0 });

    function follow() {
        const el = pre.current, state = scroll.current;
        if (!el || !active || !details.current?.open || !state.pinned) return;
        const floor = Math.max(0, el.scrollHeight - el.clientHeight);
        if (floor - el.scrollTop > 1) {
            el.scrollTop = floor;
            state.programmaticTop = el.scrollTop;
        }
        state.lastTop = el.scrollTop;
    }
    function onScroll(event) {
        const el = event.currentTarget, state = scroll.current;
        const top = el.scrollTop;
        // Our scroll event can arrive after another chunk has enlarged the box.
        const own = state.programmaticTop !== null && Math.abs(top - state.programmaticTop) <= 1;
        if (el.scrollHeight - el.clientHeight - top <= 16) state.pinned = true;
        else if (!own && (top < state.lastTop - 1 || state.programmaticTop === null)) state.pinned = false;
        state.programmaticTop = null;
        state.lastTop = top;
    }
    React.useLayoutEffect(() => {
        const state = scroll.current;
        state.pinned = true;
        state.programmaticTop = null;
        return () => {
            if (state.frame) cancelAnimationFrame(state.frame);
            state.frame = 0;
        };
    }, [active]);
    React.useLayoutEffect(() => {
        const state = scroll.current;
        if (!display || !active || !state.pinned || state.frame) return;
        if (typeof requestAnimationFrame !== "function") return follow();
        state.frame = requestAnimationFrame(() => {
            state.frame = 0;
            follow();
        });
    }, [active, display]);

    if (!display) return null;
    return h("details", {
        ref: details, open: active, onToggle: follow,
        className: "dsh-tavern-assistant-reasoning" + (wholeTurn ? " dsh-tavern-stream-reasoning" : "")
    },
        h("summary", null, active ? (globalThis.__dshTavernT?.("common.29653ff3") ?? "思考中…") : (globalThis.__dshTavernT?.("common.bcc347f5") ?? "思考过程")),
        h("pre", { ref: pre, onScroll }, display));
}
