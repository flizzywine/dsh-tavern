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
// typesetting the prose. Only plain paragraphs can break across pages.
function storyReaderBlocks(props, floor, projection, turn, latest, pluginMedia, pluginText) {
    const h = React.createElement, blocks = [];
    const row = floor.reply;
    let paragraph = 0;
    function prose(text, player) {
        if (!text) return;
        blocks.push({ paragraph, text, player });
        paragraph++;
    }
    function rich(node, id) {
        if (node) blocks.push({ paragraph, id, node });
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

function TavernStoryReader(props) {
    const h = React.createElement;
    const { root, sessionId, rows, running, onClose } = props;
    const prefsKey = "dsh.reader.style", positionKey = "dsh.reader.position." + sessionId;
    const [prefs] = React.useState(() => {
        const saved = storyReaderRead(prefsKey);
        return { style: ["slide", "cover", "fade", "none"].includes(saved.style) ? saved.style : "slide",
            size: Math.min(28, Math.max(14, Number(saved.size) || 18)),
            face: saved.face === "sans" ? "sans" : "serif",
            spacing: [0, 1, 2].includes(saved.spacing) ? saved.spacing : 2 };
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
    const projectionTurn = reply ? storyRowProjectionTurn(reply) : 0;
    const projection = reply && storyRowProjection(reply, projectionTurn, props.projectionView, props.storyView);
    const play = projectionTurn > 0 && (typeof isPlayMode !== "function" || isPlayMode(props.projectionView?.mode));
    const extensions = useTavernUiExtensions();
    const { pluginMedia, pluginText } = useStoryRowMedia(readingKey ? sessionId : "", projectionTurn, play, reply?.streaming === true);
    const blocks = React.useMemo(() => ready && !original
        ? storyReaderBlocks(props, floor, projection, projectionTurn, latest, pluginMedia, pluginText) : [],
        [ready, original, floor, projection, latest, play, extensions, pluginMedia.items, props.helperView,
            props.loadImage, props.renderFactorySlot, props.executeSlash, props.frameOwner]);
    const surface = React.useRef(null);
    const position = React.useRef(start), pending = React.useRef(null);
    const request = React.useRef(0), lastPayload = React.useRef("");
    const actions = React.useRef(null);
    const scroll = root.querySelector("[data-conversation-scroll]");
    const [visit, newVisit] = React.useReducer(n => n + 1, 0);

    function go(i, end = false) {
        const next = floors[i];
        if (!next) return;
        position.current = { key: next.key, end };
        newVisit();
        setKey(next.key);
    }
    function previous(end) {
        if (index > 0) go(index - 1, end);
        else if (props.from > 0 && !props.loading) {
            pending.current = { before: floor.key, from: props.from, end };
            props.loadOlder();
        }
    }
    // Fetch short previews only while the directory is open. Paged by key so
    // that prepending older history cannot change which entry a tap selects.
    function directory(data) {
        const limit = 40;
        const at = data.anchor ? floors.findIndex(f => f.key === data.anchor) : index;
        if (at < 0) return;
        const start = Math.max(0, data.direction < 0 ? at - limit : data.direction > 0 ? at + 1 : at - limit / 2);
        const end = data.direction < 0 ? at : start + limit;
        const entries = floors.slice(start, end).map(f => ({
            key: f.key, floorNo: f.reply?.floorNo,
            preview: Array.from((f.inputs.find(input => input.text?.trim())?.text || "").trim()
                .slice(0, 100).replace(/\s+/g, " ")).slice(0, 40).join(""),
            current: f.key === floor.key, latest: f === floors.at(-1)
        }));
        tavernNativeReader.send({ type: "directory", key: floor.key, visit, entries,
            before: start > 0, older: start === 0 && props.from > 0, after: end < floors.length });
    }
    function showText() {
        const visible = storyReaderVisibleFloor(root, floors);
        if (visible >= 0 && visible !== index) go(visible);
        setOriginal(false);
    }
    function receive(data, event) {
        if (data.type === "close") return onClose();
        if (data.type === "text" && original) return showText();
        if (!ready || original) return;
        // A stream update can overtake a tap. Never apply stale card coordinates.
        if (data.request !== request.current && (data.type === "page" || data.key !== floor.key || data.visit !== visit)) return;
        switch (data.type) {
            case "original": setOriginal(true); break;
            case "directory": directory(data); break;
            case "jump": go(floors.findIndex(f => f.key === data.target)); break;
            case "older":
                if (props.from > 0 && !props.loading) {
                    pending.current = { directory: true, from: props.from, anchor: floors[0]?.key };
                    props.loadOlder();
                }
                break;
            case "earlier": previous(false); break;
            case "previous": previous(true); break;
            case "next": go(index + 1); break;
            case "latest": go(floors.length - 1); break;
            case "reply": {
                const editor = scroll.querySelector("[data-composer-seat] [data-dsh-native-composer]");
                if (editor) tavernNativeComposer.openForReader(editor, event);
                else setOriginal(true);
                break;
            }
            case "page": {
                const el = surface.current;
                if (!el) return;
                const bounds = el.getBoundingClientRect();
                const slots = new Map(data.slots.map(slot => [slot.id, slot]));
                el.style.fontSize = data.size + "px";
                el.style.setProperty("--reader-width", data.width + "px");
                for (const child of el.children) {
                    const slot = slots.get(child.dataset.readerBlock);
                    child.inert = !slot;
                    child.style.visibility = slot ? "visible" : "hidden";
                    if (Number.isInteger(data.paper)) child.style.backgroundColor = "#" + data.paper.toString(16).padStart(6, "0");
                    if (!slot) continue;
                    child.style.left = (slot.x - bounds.left) + "px";
                    child.style.top = (slot.y - bounds.top) + "px";
                    child.style.maxHeight = slot.height + "px";
                }
                storyReaderSave(prefsKey, { size: data.size, style: data.style,
                    face: data.face ?? prefs.face, spacing: data.spacing ?? prefs.spacing });
                const mark = { ...data.mark, key: floor.key, index: reply?.absoluteIndex };
                if (!pending.current && floor.key && !reply?.streaming) {
                    position.current = mark;
                    storyReaderSave(positionKey, mark);
                }
                break;
            }
        }
    }
    actions.current = receive;
    React.useLayoutEffect(() => {
        if (start.index < props.from && found < 0) {
            pending.current = { restore: start, from: props.from };
            props.loadOlder(start.index);
        }
        return tavernNativeReader.listen((data, event) => actions.current(data, event));
    }, []);
    React.useLayoutEffect(() => {
        if (!pending.current || props.loading) return;
        if (props.historyError) { pending.current = null; return; }
        if (props.from === pending.current.from) return;
        const old = pending.current;
        pending.current = null;
        if (old.directory) {
            directory({ anchor: old.anchor, direction: -1 });
        } else if (!old.restore && props.from < old.from) {
            const at = floors.findIndex(f => f.key === old.before);
            if (at > 0) go(at - 1, old.end);
        }
    }, [props.from, props.loading, props.historyError]);
    const wasRunning = React.useRef(running);
    React.useLayoutEffect(() => {
        if (running && !wasRunning.current) {
            setKey(null);
            position.current = {};
        }
        wasRunning.current = running;
    }, [running]);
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
        return () => { if (view) view.inert = wasInert; };
    }, [original, ready]);

    // Keep one copy of each live card in the host WebView. Only text and slot
    // dimensions cross the port. Android returns the visible rectangles in CSS px.
    React.useLayoutEffect(() => {
        if (original) {
            lastPayload.current = "";
            tavernNativeReader.send({ type: "original" });
            return;
        }
        if (!ready) return;
        const el = surface.current;
        const children = Array.from(el.children);
        function publish() {
            const style = getComputedStyle(el);
            let i = 0;
            const payload = {
                type: "floor", key: floor.key || "", visit, prefs, directory: true, floorNo: reply?.floorNo,
                viewport: window.innerWidth, bg: style.backgroundColor, ink: style.color, accent: style.borderTopColor,
                reduced: document.documentElement.dataset.dshMotion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches,
                label: props.loading ? "加载中…" : props.historyError ? "加载失败" : latest && (running || reply?.streaming)
                    ? "正在生成…" : reply?.floorNo ? "第 " + reply.floorNo + " 楼" : "最新",
                latest, earlier: !!(index || props.from), failure: latest && !!props.failure,
                waiting: !!(running || reply?.streaming),
                blocks: blocks.map(block => block.node ? { id: block.id, paragraph: block.paragraph,
                    height: Math.ceil(children[i++].firstElementChild.getBoundingClientRect().height) } : block)
            };
            const serialized = JSON.stringify(payload);
            if (serialized === lastPayload.current) return;
            lastPayload.current = serialized;
            request.current = tavernNativeReader.send({ ...payload,
                mark: position.current.key === floor.key ? position.current : {} });
        }
        publish();
        const observer = new ResizeObserver(publish);
        observer.observe(el);
        for (const child of children) observer.observe(child.firstElementChild);
        window.addEventListener("resize", publish);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", publish);
        };
    }, [ready, original, blocks, visit, floor, latest, running, props.loading, props.from, props.historyError, props.failure]);
    React.useLayoutEffect(() => {
        if (original) return;
        let covered = false;
        function sync() {
            const next = Array.from(document.querySelectorAll('.fork-viewer, dialog[open], [aria-modal="true"]'))
                .some(node => !surface.current?.contains(node) && node.getClientRects().length
                    && getComputedStyle(node).visibility === "visible");
            if (next === covered) return;
            covered = next;
            tavernNativeReader.send({ type: "overlay", covered });
        }
        const observer = new MutationObserver(sync);
        observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["open", "aria-modal", "hidden"] });
        sync();
        return () => observer.disconnect();
    }, [original]);
    return ReactDOM.createPortal(original
        ? h("div", { className: "dsh-reader-original", "data-conversation-composer-overlay": "" },
            h("button", { type: "button", onClick: onClose }, "‹ 返回"), "对话原貌",
            h("button", { type: "button", onClick: showText }, "读正文"))
        : h("div", { ref: surface, className: "dsh-reader", "data-conversation-composer-overlay": "" },
            blocks.filter(block => block.node).map(({ id, node }) =>
                h("div", { key: floor.key + ":" + id, className: "dsh-reader-block", "data-reader-block": id },
                    h("div", null, node)))), root);
}

const tavernNativeReader = (() => {
    let port, active, serial = 0, ready = false;
    const listeners = new Set();
    function notify() { for (const listener of listeners) listener(); }
    function send(data) {
        const request = ++serial;
        port?.postMessage(JSON.stringify({ ...data, request }));
        return request;
    }
    function install(view) {
        if (!view.DshTavernNative || view !== view.top) return;
        function detach() {
            port?.close();
            port = null;
            ready = false;
            active?.({ type: "close" });
            active = null;
            notify();
        }
        function connect(event) {
            if (!event.isTrusted || event.source !== null || event.data !== "dsh-native-reader-v1" || event.ports.length !== 1) return;
            detach();
            const channel = port = event.ports[0];
            channel.onmessage = message => {
                if (channel !== port) return;
                const data = JSON.parse(message.data);
                if (data.type === "attached") { ready = true; notify(); }
                else if (data.type === "off") detach();
                else if (ready) active?.(data, message);
            };
            send({ type: "ready" });
        }
        view.addEventListener("message", connect);
        return () => {
            view.removeEventListener("message", connect);
            send({ type: "detach" });
            detach();
        };
    }
    return {
        install, send, available: () => ready,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        listen(fn) {
            active = fn;
            return () => {
                if (active !== fn) return;
                active = null;
                send({ type: "close" });
            };
        }
    };
})();
