// Group the same visible rows the chat uses. Only the current floor is typeset.
// Keep consecutive inputs together until their reply arrives.
function storyReaderFloors(rows) {
    const floors = [];
    let inputs = [];
    for (const row of rows) {
        if (row.role === "user") inputs.push(row);
        if (row.role !== "assistant") continue;
        floors.push({ inputs, reply: row, key: row.key });
        inputs = [];
    }
    if (inputs.length) floors.push({ inputs, key: inputs[0].requestId || inputs[0].key });
    return floors;
}

function storyReaderParagraphs(floor, projection) {
    const paragraphs = [];
    for (const input of floor.inputs) {
        if (input.text) paragraphs.push({ player: true, text: input.text });
    }
    const row = floor.reply;
    if (!row) return paragraphs;
    const parts = projectionPartsOf(projection || { text: row.text });
    for (const part of parts) {
        if (part.kind !== "markdown") continue;
        const segments = parseBubbles(layoutTavernProseText(part.text), row.streaming);
        for (const line of galParagraphs([{ segments }])) {
            const text = line.kind === "line" && line.name ? line.name + "：" + line.text : line.text;
            if (text) paragraphs.push({ text });
        }
    }
    return paragraphs;
}

function storyReaderRead(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
function storyReaderSave(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function storyReaderVisibleFloor(root, floors) {
    const scroll = root.querySelector("[data-conversation-scroll]");
    if (!scroll) return -1;
    const top = scroll.getBoundingClientRect().top;
    for (const row of scroll.querySelectorAll("[data-story-row]")) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom <= top + 12 || !rect.height) continue;
        const key = row.dataset.rowKey;
        const index = floors.findIndex(f => f.key === key || f.inputs.some(input => input.key === key));
        if (index >= 0) return index;
    }
    return -1;
}

// CSS columns own line breaking. Bookmarks use the first text position on the page,
// so changing the font or rotating the device can find the same passage again.
function storyReaderColumns(el) {
    const width = el.getBoundingClientRect().width;
    const stride = width + parseFloat(getComputedStyle(el).columnGap);
    const count = Math.max(1, Math.round((el.scrollWidth - width) / stride) + 1);
    const left = el.getBoundingClientRect().left;
    const range = document.createRange();
    function pageOf(node, offset) {
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return Math.round((range.getBoundingClientRect().left - left - width / 2) / stride);
    }
    function locate(mark) {
        const text = el.children[mark.paragraph]?.firstChild;
        if (!text?.length) return 0;
        return pageOf(text, Math.min(text.length - 1, mark.offset || 0));
    }
    function bookmark(page) {
        if (!page) return { paragraph: 0, offset: 0 };
        let start = 0, end = el.children.length;
        while (start < end) {
            const mid = (start + end) >> 1;
            const text = el.children[mid].firstChild;
            if (pageOf(text, text.length - 1) < page) start = mid + 1;
            else end = mid;
        }
        const node = el.children[start]?.firstChild;
        if (!node) return {};
        let low = 0, high = node.length - 1;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (pageOf(node, mid) < page) low = mid + 1;
            else high = mid;
        }
        return { paragraph: start, offset: low };
    }
    return { stride, count, locate, bookmark };
}

const STORY_READER_STYLES = { slide: "平移", cover: "覆盖", fade: "淡入", none: "无动画" };

function TavernStoryReader(props) {
    const h = React.createElement;
    const { root, sessionId, rows, running, onClose } = props;
    const prefsKey = "dsh.reader.style", positionKey = "dsh.reader.position." + sessionId;
    const [prefs, setPrefs] = React.useState(() => {
        const saved = storyReaderRead(prefsKey);
        return { style: Object.hasOwn(STORY_READER_STYLES, saved.style) ? saved.style : "slide",
            size: Math.min(28, Math.max(14, Number(saved.size) || 19)) };
    });
    const floors = React.useMemo(() => storyReaderFloors(rows), [rows]);
    const [start] = React.useState(() => {
        const mark = storyReaderRead(positionKey);
        if (floors.some(f => f.key === mark.key) || mark.index < props.from) return mark;
        return { key: floors[storyReaderVisibleFloor(root, floors)]?.key };
    });
    const [key, setKey] = React.useState(start.key);
    const found = floors.findIndex(f => f.key === key);
    const index = found < 0 ? floors.length - 1 : found;
    const floor = floors[index] || { inputs: [] };
    const reply = floor.reply;
    const latest = index === floors.length - 1;
    const projection = reply && storyRowProjection(reply, storyRowProjectionTurn(reply), props.projectionView, props.storyView);
    const paragraphs = React.useMemo(() => storyReaderParagraphs(floor, projection), [floor, projection]);
    const [original, setOriginal] = React.useState(false);
    const [settings, setSettings] = React.useState(false);
    const [writing, setWriting] = React.useState(false);
    const [pageInfo, setPageInfo] = React.useState({ page: 0, count: 1 });
    const { page, count } = pageInfo;
    const columns = React.useRef(null), surface = React.useRef(null), stroke = React.useRef(null);
    const position = React.useRef(start), pending = React.useRef(null), saved = React.useRef(null);
    const actions = React.useRef(null);
    const scroll = root.querySelector("[data-conversation-scroll]");
    const seat = scroll.querySelector("[data-composer-seat]");
    const last = latest && page === count - 1;
    const waiting = running || reply?.streaming;
    const compose = writing || (latest && waiting);
    const label = reply?.floorNo ? "第 " + reply.floorNo + " 楼" : "最新";
    function change(patch) {
        const next = { ...prefs, ...patch };
        setPrefs(next);
        storyReaderSave(prefsKey, next);
    }
    function layout(target) {
        const el = columns.current;
        if (!el || !el.offsetWidth || !el.offsetHeight) return;
        const grid = storyReaderColumns(el);
        const previous = position.current;
        const requested = target ?? (previous.key === floor.key ? grid.locate(previous) : 0);
        const next = Math.max(0, Math.min(grid.count - 1, requested));
        // Read ranges before moving the column and keep the original anchor through
        // successive resizes (keyboard animation can fire several in one second).
        const mark = previous.key === floor.key && previous.index === reply?.absoluteIndex && target === undefined && previous.paragraph !== undefined
            ? previous : { key: floor.key, index: reply?.absoluteIndex, ...grid.bookmark(next) };
        el.style.transform = "translate3d(" + (-next * grid.stride) + "px,0,0)";
        position.current = mark;
        if (mark !== saved.current && floor.key && !reply?.streaming && !pending.current) {
            storyReaderSave(positionKey, mark);
            saved.current = mark;
        }
        setPageInfo(old => old.page === next && old.count === grid.count ? old : { page: next, count: grid.count });
    }
    function animate(direction) {
        const el = columns.current;
        if (!el || prefs.style === "none" || document.documentElement.dataset.dshMotion === "reduced"
            || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const box = el.parentElement;
        box.parentElement.querySelector(".is-leaving")?.remove();
        for (const animation of box.getAnimations()) animation.cancel();
        // Only plain text is copied for the outgoing page. Live cards stay in chat.
        const ghost = box.cloneNode(true);
        ghost.setAttribute("aria-hidden", "true");
        ghost.classList.add("is-leaving");
        box.after(ghost);
        const options = { duration: 210, easing: "cubic-bezier(.2,.65,.3,1)" };
        const shift = n => ({ transform: "translateX(" + n * direction + "%)" });
        const fade = prefs.style === "fade", cover = prefs.style === "cover";
        const out = ghost.animate(fade ? [{ opacity: 1 }, { opacity: 0 }] : [shift(0), shift(cover && direction > 0 ? 0 : -1)], options);
        if (!fade && !(cover && direction < 0)) {
            box.style.zIndex = "1";
            box.animate([shift(1), shift(0)], options);
        } else box.style.zIndex = "";
        out.onfinish = out.oncancel = () => ghost.remove();
    }
    function go(i, target = 0) {
        const next = floors[i];
        if (!next) return;
        if (i === index) layout(target);
        else {
            position.current = { key: next.key, target };
            setKey(next.key);
        }
    }
    function earlier() {
        if (props.from > 0 && !props.loading) {
            pending.current = { before: floor.key, from: props.from };
            props.loadOlder();
        }
    }
    function writeReply(event) {
        setSettings(false);
        setWriting(true);
        const editor = seat?.querySelector("[data-dsh-native-composer]");
        if (editor) tavernNativeComposer.openForReader(editor, event);
    }
    function turn(direction) {
        if (settings) { setSettings(false); return; }
        if (writing) { setWriting(false); return; }
        if (direction > 0 && last) { setWriting(true); return; }
        if (direction < 0 && !index && !page) {
            if (props.from > 0) earlier();
            else setSettings(true);
            return;
        }
        animate(direction);
        if (page + direction >= 0 && page + direction < count) layout(page + direction);
        else go(index + direction, direction > 0 ? 0 : Infinity);
    }
    function closeLayer() {
        if (settings) setSettings(false);
        else if (writing) setWriting(false);
        else if (original) showText();
        else onClose();
    }
    function showText() {
        const visible = storyReaderVisibleFloor(root, floors);
        if (visible >= 0 && visible !== index) go(visible);
        setOriginal(false);
    }
    function showOriginal() {
        setSettings(false);
        setWriting(false);
        setOriginal(true);
    }
    actions.current = { closeLayer, turn, layout };
    React.useLayoutEffect(() => {
        if (start.index < props.from && found < 0) {
            pending.current = { restore: start, from: props.from };
            props.loadOlder(start.index);
        }
        const guard = createTavernPhonePanelBackGuard({ view: window, doc: document, stateKey: "dshStoryReader",
            isOpen: () => true, collapse: onClose });
        guard.sync();
        function keydown(e) {
            if (e.key === "Escape") actions.current.closeLayer();
            else if (columns.current && !seat?.contains(e.target) && ["ArrowLeft", "ArrowRight"].includes(e.key))
                actions.current.turn(e.key === "ArrowLeft" ? -1 : 1);
            else return;
            e.preventDefault();
            e.stopPropagation();
        }
        window.addEventListener("keydown", keydown, true);
        return () => {
            guard.dispose();
            window.removeEventListener("keydown", keydown, true);
        };
    }, []);
    React.useLayoutEffect(() => {
        if (!pending.current || props.loading) return;
        if (props.historyError) { pending.current = null; return; }
        if (props.from === pending.current.from) return;
        const request = pending.current;
        pending.current = null;
        if (props.from >= request.from) return;
        if (request.restore) position.current = request.restore;
        else {
            const at = floors.findIndex(f => f.key === request.before);
            if (at > 0) go(at - 1, Infinity);
        }
    }, [props.from, props.loading, props.historyError]);
    const layer = original || settings || writing;
    React.useLayoutEffect(() => {
        if (!layer) return;
        const guard = createTavernPhonePanelBackGuard({ view: window, doc: document, stateKey: "dshReaderTools",
            isOpen: () => true, collapse: () => actions.current.closeLayer() });
        guard.sync();
        return () => guard.dispose();
    }, [layer]);
    const wasRunning = React.useRef(running);
    React.useLayoutEffect(() => {
        if (writing && running && !wasRunning.current) {
            setWriting(false);
            setKey(null);
            position.current = {};
        }
        wasRunning.current = running;
    }, [running, writing]);
    React.useLayoutEffect(() => {
        if (original) {
            const row = scroll.querySelector('[data-row-key="' + CSS.escape(reply?.key || floor.inputs[0]?.key || "") + '"]');
            if (row) scroll.scrollTop += row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
            return;
        }
        const view = scroll.querySelector("[data-chat-flow]");
        const wasInert = view?.inert;
        if (view) view.inert = true;
        const observer = new ResizeObserver(() => {
            if (compose && seat && surface.current) surface.current.style.bottom = seat.offsetHeight + "px";
            actions.current.layout();
        });
        observer.observe(columns.current);
        if (compose && seat) observer.observe(seat);
        if (writing) {
            const editor = seat?.querySelector('[data-composer-input], [contenteditable="true"], textarea');
            // On touch devices the host decides whether a tap on the field is required.
            if (!editor?.hasAttribute("data-dsh-native-composer")) editor?.focus({ preventScroll: true });
        }
        return () => {
            observer.disconnect();
            if (view) view.inert = wasInert;
            if (seat?.contains(document.activeElement)) document.activeElement.blur();
            surface.current?.style.removeProperty("bottom");
        };
    }, [original, compose, writing]);
    React.useLayoutEffect(() => {
        const mark = position.current;
        // Prepending history renders the old floor once before go() commits the
        // previous one. Keep its last-page request until that floor is mounted.
        if (mark.target !== undefined && mark.key !== floor.key) return;
        layout(mark.target);
    }, [floor, paragraphs, prefs.size, original]);

    function button(text, click, extra) {
        return h("button", { type: "button", onClick: click, ...extra }, text);
    }
    const exit = button("‹ 返回", onClose, { "aria-label": "退出阅读模式" });
    const raw = h("div", { className: "dsh-reader-original", "data-conversation-composer-overlay": "" },
        exit, h("span", null, "对话原貌"), button("读正文", showText));
    const menu = settings && h("section", { className: "dsh-reader-settings", "aria-label": "阅读设置" },
        h("div", null, h("strong", null, "翻页样式"), button("完成", () => setSettings(false))),
        h("div", null, Object.entries(STORY_READER_STYLES).map(([style, name]) => button(name, () => change({ style }), {
            key: style, "aria-pressed": style === prefs.style }))),
        h("div", null, h("span", null, "字号"), button("A−", () => change({ size: prefs.size - 1 }), { disabled: prefs.size <= 14, "aria-label": "减小字号" }),
            h("span", null, prefs.size), button("A＋", () => change({ size: prefs.size + 1 }), { disabled: prefs.size >= 28, "aria-label": "增大字号" })),
        h("div", null, button("上一楼", () => { setSettings(false); if (index) go(index - 1); else earlier(); }, { disabled: !index && !props.from }),
            button("下一楼", () => { setSettings(false); go(index + 1); }, { disabled: latest }),
            button("最新", () => { setSettings(false); go(floors.length - 1); })));
    const book = h("section", { className: "dsh-reader", ref: surface, "aria-label": "阅读模式",
        "data-conversation-composer-overlay": "", "data-writing": compose || undefined },
        h("div", { className: "dsh-reader-top" }, exit,
            h("span", null, props.loading ? "加载中…" : props.historyError ? "加载失败" : latest && waiting ? "正在生成…" : label),
            button("原貌", showOriginal, { title: "查看插图、状态栏和互动卡片" })),
        h("div", { className: "dsh-reader-paper",
            onPointerDown(e) {
                stroke.current = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
                if (stroke.current) e.currentTarget.setPointerCapture(e.pointerId);
            },
            onPointerCancel() { stroke.current = null; },
            onPointerUp(e) {
                const point = stroke.current;
                stroke.current = null;
                if (!point || point.id !== e.pointerId || window.getSelection()?.isCollapsed === false) return;
                const dx = e.clientX - point.x, dy = e.clientY - point.y;
                if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.3) return turn(dx < 0 ? 1 : -1);
                if (Math.hypot(dx, dy) > 10) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = (point.x - rect.left) / rect.width;
                if (writing || settings || x < .32 || x > .68) turn(x < .32 ? -1 : 1);
                else setSettings(true);
            }
        }, h("div", { className: "dsh-reader-sheet" },
            h("article", { ref: columns, style: { fontSize: prefs.size + "px" } },
                paragraphs.length ? paragraphs.map((p, i) => h("p", { key: i, className: p.player ? "is-player" : undefined }, p.text))
                    : h("p", null, waiting ? "等待回复…" : "本楼没有可分页的文字，点「原貌」查看完整内容。")))),
        latest && props.failure ? button("发送失败 · 查看详情", showOriginal, { role: "alert" }) : null,
        h("div", { className: "dsh-reader-foot" },
            button("Aa", () => { setWriting(false); setSettings(!settings); }, { "aria-label": "阅读设置" }),
            button((page + 1) + " / " + count, () => { setWriting(false); setSettings(!settings); }, { "aria-label": "本楼页码" }),
            button(writing ? "收起" : "回复", writing ? () => setWriting(false) : writeReply, { "aria-expanded": writing })),
        menu);
    return ReactDOM.createPortal(original ? raw : book, root);
}
