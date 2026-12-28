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

// Let the chat projection resolve HTML, markers and illustration anchors before
// typesetting the prose. Only plain paragraphs can break across columns.
function storyReaderBlocks(props, floor, projection, turn, latest, pluginMedia, pluginText) {
    const h = React.createElement, blocks = [];
    const row = floor.reply;
    let paragraph = 0;
    function prose(text, player) {
        if (!text) return;
        blocks.push(h("p", { key: "p:" + paragraph, "data-paragraph": paragraph,
            className: player ? "is-player" : undefined }, text));
        paragraph++;
    }
    function rich(node, id) {
        if (node) blocks.push(h("div", { key: id, className: "dsh-reader-block", "data-reader-block": id,
            "data-paragraph": paragraph }, node));
    }
    for (const input of floor.inputs) {
        if (input.attachments?.length) rich(renderTavernUserAttachments(props, input.attachments, "end"), "input:" + input.key);
        prose(input.text, true);
    }
    if (!row) return blocks;
    function renderMarkdown(text, key) {
        const segments = parseBubbles(layoutTavernProseText(text), row.streaming);
        return h(React.Fragment, { key }, galParagraphs([{ segments }]).map((line, i) => {
            const value = line.kind === "line" && line.name ? line.name + "：" + line.text : line.text;
            // galPlain discards images. Use the host's URL checks and preview for these paragraphs.
            if ((line.block || value).includes("![")) {
                return h(TavernStoryMarkdown, { key: i, text: line.block || value, streaming: row.streaming });
            }
            return value;
        }));
    }
    function append(nodes, prefix) {
        React.Children.forEach(nodes, (node, i) => {
            if (typeof node === "string") return prose(node);
            if (!node) return;
            const id = prefix + ":" + (node.key ?? i);
            if (node.type === React.Fragment) append(node.props.children, id);
            else rich(node, id);
        });
    }
    append(renderTavernProjection(projection || { text: row.text }, {
        ...storyRowFrameOptions(props), sessionId: props.sessionId, turn, streaming: row.streaming,
        plugin: pluginText, eagerFrame: true, renderMarkdown
    }), "reply");
    for (const item of pluginMedia.items) {
        if (!pluginText?.placed.has(item.id)) rich(h(TavernPluginMediaItem, {
            item, sessionId: props.sessionId, turn
        }), "media:" + item.id);
    }
    rich(storyRowStatus(props, row, latest), "status");
    return blocks;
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
    function pageOf(block, offset) {
        if (block.hasAttribute("data-reader-block")) {
            return Math.round((block.getBoundingClientRect().left - left) / stride);
        }
        // Markdown may split a paragraph across multiple text nodes.
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let text = walker.nextNode();
        if (!text) return Math.round((block.getBoundingClientRect().left - left) / stride);
        while (offset >= text.length) {
            const next = walker.nextNode();
            if (!next) break;
            offset -= text.length;
            text = next;
        }
        const at = Math.max(0, Math.min(text.length - 1, offset));
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return Math.round((range.getBoundingClientRect().left - left - width / 2) / stride);
    }
    function locate(mark) {
        // Paragraphs are numbered independently of late-arriving illustrations.
        if (mark.paragraph === undefined || mark.start) return 0;
        const block = mark.block && el.querySelector(':scope > [data-reader-block="' + CSS.escape(mark.block) + '"]');
        const target = block || el.querySelector(':scope > :not([data-reader-block])[data-paragraph="' + Number(mark.paragraph) + '"]') || el.lastElementChild;
        return target ? pageOf(target, mark.offset || 0) : 0;
    }
    function bookmark(page) {
        // An illustration can arrive before the first paragraph after opening.
        if (!page) return { paragraph: 0, offset: 0, start: true };
        let start = 0, end = el.children.length;
        while (start < end) {
            const mid = (start + end) >> 1;
            if (pageOf(el.children[mid], Infinity) < page) start = mid + 1;
            else end = mid;
        }
        const block = el.children[start];
        if (!block) return {};
        const paragraph = Number(block.dataset.paragraph);
        if (block.dataset.readerBlock) return { paragraph, block: block.dataset.readerBlock, offset: 0 };
        let low = 0, high = block.textContent.length - 1;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (pageOf(block, mid) < page) low = mid + 1;
            else high = mid;
        }
        return { paragraph, offset: low };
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
    const [original, setOriginal] = React.useState(false);
    const readingKey = original ? null : reply?.key ?? null;
    const ready = props.readingKey === readingKey;
    React.useLayoutEffect(() => { props.setReadingKey(readingKey); }, [readingKey]);
    const useBlocks = props.useBlocks || useHostReaderBlocks;
    const blocks = useBlocks(props, floor, latest, ready && !original, readingKey);
    const [settings, setSettings] = React.useState(false);
    const [writing, setWriting] = React.useState(false);
    const [pageInfo, setPageInfo] = React.useState({ page: 0, count: 1 });
    const { page, count } = pageInfo;
    const columns = React.useRef(null), surface = React.useRef(null), stroke = React.useRef(null);
    const position = React.useRef(start), pending = React.useRef(null), saved = React.useRef(null);
    const actions = React.useRef(null);
    const scroll = root.querySelector("[data-conversation-scroll]");
    const seat = root.querySelector("[data-composer-seat]");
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
        if (!ready || !el || !el.offsetWidth || !el.offsetHeight) return;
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
        const options = { duration: 210, easing: "cubic-bezier(.2,.65,.3,1)" };
        const shift = n => ({ transform: "translateX(" + n * direction + "%)" });
        const fade = prefs.style === "fade", cover = prefs.style === "cover";
        // Cloning a live iframe would execute the card a second time.
        if (el.querySelector("[data-reader-block]")) {
            box.animate(fade ? [{ opacity: 0 }, { opacity: 1 }] : [shift(1), shift(0)], options);
            return;
        }
        const ghost = box.cloneNode(true);
        ghost.setAttribute("aria-hidden", "true");
        ghost.classList.add("is-leaving");
        box.after(ghost);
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
        if (editor && typeof tavernNativeComposer !== "undefined") tavernNativeComposer.openForReader(editor, event);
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
        const guard = (props.backGuard || createTavernPhonePanelBackGuard)({ view: window, doc: document, stateKey: "dshStoryReader",
            isOpen: () => true, collapse: onClose });
        guard.sync();
        function keydown(e) {
            if (e.target.closest?.("[data-reader-block]")) return;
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
        const guard = (props.backGuard || createTavernPhonePanelBackGuard)({ view: window, doc: document, stateKey: "dshReaderTools",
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
            if (!ready) return;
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
    }, [original, ready, compose, writing]);
    React.useLayoutEffect(() => {
        const mark = position.current;
        // Prepending history renders the old floor once before go() commits the
        // previous one. Keep its last-page request until that floor is mounted.
        if (mark.target !== undefined && mark.key !== floor.key) return;
        layout(mark.target);
        if (!ready || original) return;
        const media = columns.current.querySelectorAll(":scope > [data-reader-block]");
        if (!media.length) return;
        const observer = new ResizeObserver(() => actions.current.layout());
        for (const block of media) observer.observe(block);
        return () => observer.disconnect();
    }, [floor, blocks, prefs.size, original, ready]);
    React.useEffect(() => {
        if (typeof document === "undefined" || !document.body) return undefined;
        document.body.classList.toggle("dsh-tavern-reader-open", !original);
        return () => document.body.classList.remove("dsh-tavern-reader-open");
    }, [original]);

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
            button("原貌", showOriginal, { title: "查看对话原貌" })),
        h("div", { className: "dsh-reader-paper",
            onPointerDown(e) {
                stroke.current = !e.target.closest("[data-reader-block]") && e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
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
                blocks.length ? h(React.Fragment, { key: floor.key }, blocks)
                    : h("p", null, waiting ? "等待回复…" : "本楼暂无内容。")))),
        latest && props.failure ? button("发送失败 · 查看详情", showOriginal, { role: "alert" }) : null,
        h("div", { className: "dsh-reader-foot" },
            button("Aa", () => { setWriting(false); setSettings(!settings); }, { "aria-label": "阅读设置" }),
            button("‹", () => turn(-1), { "aria-label": "上一页", disabled: !page && !index && !props.from }),
            button((page + 1) + " / " + count, () => { setWriting(false); setSettings(!settings); }, { "aria-label": "本楼页码" }),
            button("›", () => turn(1), { "aria-label": "下一页", disabled: last }),
            button(writing ? "收起" : "回复", writing ? () => setWriting(false) : writeReply, { "aria-expanded": writing })),
        menu);
    return ReactDOM.createPortal(original ? raw : book, root);
}

// DSH supplies the full card runtime. Standalone readers provide the same block
// contract from their own transcript adapter, without loading DSH globals.
function useHostReaderBlocks(props, floor, latest, visible, readingKey) {
    const { sessionId } = props;
    const reply = floor.reply;
    const projectionTurn = reply ? storyRowProjectionTurn(reply) : 0;
    const projection = reply && storyRowProjection(reply, projectionTurn, props.projectionView, props.storyView);
    const play = projectionTurn > 0 && (typeof isPlayMode !== "function" || isPlayMode(props.projectionView?.mode));
    const extensions = useTavernUiExtensions();
    const { pluginMedia, pluginText } = useStoryRowMedia(readingKey ? sessionId : "", projectionTurn, play, reply?.streaming === true);
    return React.useMemo(() => visible
        ? storyReaderBlocks(props, floor, projection, projectionTurn, latest, pluginMedia, pluginText) : [],
        [visible, floor, projection, latest, play, extensions, pluginMedia.items, props.helperView,
            props.loadImage, props.renderFactorySlot, props.executeSlash, props.frameOwner]);
}
