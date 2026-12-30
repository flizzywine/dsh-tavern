// Group the same visible rows the chat uses. Only the current floor (or a small
// window around it in continuous stream mode) is typeset.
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
        plugin: pluginText, eagerFrame: true, renderMarkdown,
        paper: props.paper, paperFloor: [row.key, row.uid || row.message?.uid], paperSlot: true
    }), "reply");
    for (const item of pluginMedia.items) {
        if (!pluginText?.placed.has(item.id)) rich(h(TavernPluginMediaItem, {
            item, sessionId: props.sessionId, turn
        }), "media:" + item.id);
    }
    rich(storyRowStatus(props, row, latest), "status");
    return blocks;
}

const STORY_READER_MODES = ["book", "quiet", "stream"];
const STORY_READER_STYLES = ["slide", "cover", "fade", "none"];
const STORY_READER_DEFAULTS = {
    book: { size: 18, face: "serif", spacing: 2, style: "slide" },
    quiet: { size: 19, face: "sans", spacing: 1, style: "fade" },
    stream: { size: 17, face: "sans", spacing: 1, style: "slide" }
};

function storyReaderNormalizeMode(mode) {
    return STORY_READER_MODES.includes(mode) ? mode : "book";
}

function storyReaderNormalizeModePrefs(raw, fallback) {
    const src = raw && typeof raw === "object" ? raw : {};
    return {
        style: STORY_READER_STYLES.includes(src.style) ? src.style : fallback.style,
        size: Math.min(28, Math.max(14, Number(src.size) || fallback.size)),
        face: src.face === "sans" ? "sans" : src.face === "serif" ? "serif" : fallback.face,
        spacing: [0, 1, 2].includes(src.spacing) ? src.spacing : fallback.spacing
    };
}

function storyReaderLoadPrefs(saved) {
    const src = saved && typeof saved === "object" ? saved : {};
    const mode = storyReaderNormalizeMode(src.mode);
    const hasModes = src.modes && typeof src.modes === "object";
    const modes = {
        book: storyReaderNormalizeModePrefs(hasModes ? src.modes.book : src, STORY_READER_DEFAULTS.book),
        quiet: storyReaderNormalizeModePrefs(hasModes ? src.modes.quiet : null, STORY_READER_DEFAULTS.quiet),
        stream: storyReaderNormalizeModePrefs(hasModes ? src.modes.stream : null, STORY_READER_DEFAULTS.stream)
    };
    return { mode, ...modes[mode], modes };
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

function TavernStoryReaderFloor(props) {
    const h = React.createElement;
    const { readerProps, floor, latest, waiting, prefixed, onMeasure } = props;
    const reply = floor.reply;
    const projectionTurn = reply ? storyRowProjectionTurn(reply) : 0;
    const projection = reply && storyRowProjection(reply, projectionTurn, readerProps.projectionView, readerProps.storyView);
    const play = projectionTurn > 0 && (typeof isPlayMode !== "function" || isPlayMode(readerProps.projectionView?.mode));
    const extensions = useTavernUiExtensions();
    const { pluginMedia, pluginText } = useStoryRowMedia(reply?.key ? readerProps.sessionId : "", projectionTurn, play, reply?.streaming === true);
    const blocks = React.useMemo(
        () => storyReaderBlocks(readerProps, floor, projection, projectionTurn, latest, pluginMedia, pluginText),
        [floor, projection, projectionTurn, latest, play, extensions, pluginMedia.items, readerProps.paper,
            readerProps.helperView, readerProps.loadImage, readerProps.renderFactorySlot,
            readerProps.executeSlash, readerProps.frameOwner]
    );
    const nodeRefs = React.useRef([]);
    const richBlocks = blocks.filter(block => block.node);
    const slotKey = id => prefixed ? floor.key + "::" + id : id;

    React.useLayoutEffect(() => {
        const elements = nodeRefs.current.slice(0, richBlocks.length);
        function report(isResize) {
            let i = 0;
            const measuredBlocks = blocks.map(block => {
                if (!block.node) return block;
                const el = elements[i++];
                return {
                    id: slotKey(block.id),
                    paragraph: block.paragraph,
                    height: Math.ceil(el?.getBoundingClientRect().height || 0)
                };
            });
            const label = readerProps.loading ? "加载中…"
                : readerProps.historyError ? "加载失败"
                : latest && waiting ? "正在生成…"
                : reply?.floorNo ? "第 " + reply.floorNo + " 楼" : "最新";
            onMeasure(floor.key, {
                key: floor.key || "",
                floorNo: reply?.floorNo,
                label,
                latest,
                waiting,
                blocks: measuredBlocks
            }, isResize);
        }
        report(false);
        const observer = new ResizeObserver(() => report(true));
        for (const el of elements) if (el) observer.observe(el);
        return () => observer.disconnect();
    }, [blocks, floor.key, reply?.floorNo, latest, waiting, prefixed, readerProps.loading, readerProps.historyError]);

    return richBlocks.map(({ id, node }, idx) => {
        const key = slotKey(id);
        return h("div", {
            key: floor.key + ":" + id,
            className: "dsh-reader-block",
            "data-reader-block": key
        }, h("div", { ref: el => { nodeRefs.current[idx] = el; } }, node));
    });
}

function TavernStoryReader(props) {
    const h = React.createElement;
    const { root, sessionId, rows, running, onClose } = props;
    const prefsKey = "dsh.reader.style", positionKey = "dsh.reader.position." + sessionId;
    const prefsRef = React.useRef(null);
    if (prefsRef.current === null) prefsRef.current = storyReaderLoadPrefs(storyReaderRead(prefsKey));
    const [mode, setMode] = React.useState(prefsRef.current.mode);
    const modeRef = React.useRef(mode);
    modeRef.current = mode;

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
    const [streamSpan, setStreamSpan] = React.useState({ before: 2, after: 2 });

    const windowRange = React.useMemo(() => {
        if (!floors.length) return { start: 0, end: 0, list: [] };
        if (mode !== "stream") return { start: index, end: index + 1, list: [floors[index]] };
        const winStart = Math.max(0, index - streamSpan.before);
        const winEnd = Math.min(floors.length, index + streamSpan.after + 1);
        return { start: winStart, end: winEnd, list: floors.slice(winStart, winEnd) };
    }, [floors, index, mode, streamSpan.before, streamSpan.after]);
    const windowFloors = windowRange.list;
    const windowKeySet = React.useMemo(() => new Set(windowFloors.map(f => f.key)), [windowFloors]);

    const ownedKeys = React.useMemo(() => {
        if (original) return null;
        if (mode === "stream") return new Set(windowFloors.map(f => f.reply?.key).filter(Boolean));
        return reply?.key ?? null;
    }, [original, mode, windowFloors, reply?.key]);
    const ready = original ? props.readingKey === null
        : ownedKeys instanceof Set
            ? props.readingKey instanceof Set && ownedKeys.size === props.readingKey.size && [...ownedKeys].every(k => props.readingKey.has(k))
            : props.readingKey === ownedKeys;
    React.useLayoutEffect(() => { props.setReadingKey(ownedKeys); }, [ownedKeys]);

    const surface = React.useRef(null);
    const position = React.useRef(start), pending = React.useRef(null);
    const request = React.useRef(0), lastPayload = React.useRef("");
    const actions = React.useRef(null);
    const measuredRef = React.useRef(new Map());
    const activeWindowRef = React.useRef(false);
    const scroll = root.querySelector("[data-conversation-scroll]");
    const [visit, newVisit] = React.useReducer(n => n + 1, 0);

    function savePrefs(data, currentMode) {
        const prev = prefsRef.current;
        const targetMode = storyReaderNormalizeMode(currentMode ?? data.mode ?? prev.mode);
        const modes = {
            book: storyReaderNormalizeModePrefs(data.modes?.book ?? prev.modes.book, STORY_READER_DEFAULTS.book),
            quiet: storyReaderNormalizeModePrefs(data.modes?.quiet ?? prev.modes.quiet, STORY_READER_DEFAULTS.quiet),
            stream: storyReaderNormalizeModePrefs(data.modes?.stream ?? prev.modes.stream, STORY_READER_DEFAULTS.stream)
        };
        if (data.size !== undefined || data.style !== undefined || data.face !== undefined || data.spacing !== undefined) {
            modes[targetMode] = storyReaderNormalizeModePrefs({
                size: data.size ?? modes[targetMode].size,
                style: data.style ?? modes[targetMode].style,
                face: data.face ?? modes[targetMode].face,
                spacing: data.spacing ?? modes[targetMode].spacing
            }, STORY_READER_DEFAULTS[targetMode]);
        }
        const next = { mode: targetMode, ...modes[targetMode], modes };
        prefsRef.current = next;
        storyReaderSave(prefsKey, next);
    }

    function applySlots(data) {
        const el = surface.current;
        if (!el) return;
        const bounds = el.getBoundingClientRect();
        const slots = new Map((data.slots || []).map(slot => [slot.id, slot]));
        if (data.size !== undefined) el.style.fontSize = data.size + "px";
        if (data.width !== undefined) el.style.setProperty("--reader-width", data.width + "px");
        for (const child of el.children) {
            const slot = slots.get(child.dataset.readerBlock);
            child.inert = !slot;
            child.style.visibility = slot ? "visible" : "hidden";
            if (Number.isInteger(data.paper)) child.style.backgroundColor = "#" + data.paper.toString(16).padStart(6, "0");
            child.dataset.paperMode = data.mode || "book";
            child.dataset.paperDark = String(Boolean(data.dark));
            if (!slot) continue;
            child.style.left = (slot.x - bounds.left) + "px";
            child.style.top = (slot.y - bounds.top) + "px";
            child.style.maxHeight = slot.height + "px";
        }
    }

    function publish() {
        const el = surface.current;
        if (!el || original || !ready || !windowFloors.length) return;
        const style = getComputedStyle(el);
        const currentMode = modeRef.current;
        const anchorEntry = measuredRef.current.get(floor.key);
        const baseBlocks = anchorEntry?.blocks || [];
        const readingSummary = props.paper ? (typeof paperWeb !== "undefined" && paperWeb.summary
            ? paperWeb.summary(props.paper.catalog)
            : (props.paper.catalog.enabled ? "已启用" : "未启用")) : "";
        const payload = {
            type: "floor",
            readingSummary,
            mode: currentMode,
            key: floor.key || "",
            visit,
            prefs: prefsRef.current,
            directory: true,
            floorNo: reply?.floorNo,
            viewport: window.innerWidth,
            bg: style.backgroundColor,
            ink: style.color,
            accent: style.borderTopColor,
            reduced: document.documentElement.dataset.dshMotion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches,
            label: props.loading ? "加载中…" : props.historyError ? "加载失败" : latest && (running || reply?.streaming)
                ? "正在生成…" : reply?.floorNo ? "第 " + reply.floorNo + " 楼" : "最新",
            latest,
            earlier: !!(index || props.from),
            failure: latest && !!props.failure,
            waiting: !!(running || reply?.streaming),
            blocks: baseBlocks
        };
        if (currentMode === "stream") {
            payload.streamFloors = windowFloors.map(f => {
                const entry = measuredRef.current.get(f.key);
                return entry || {
                    key: f.key || "",
                    floorNo: f.reply?.floorNo,
                    label: f.reply?.floorNo ? "第 " + f.reply.floorNo + " 楼" : "最新",
                    latest: f === floors.at(-1),
                    waiting: !!(running || f.reply?.streaming),
                    blocks: []
                };
            });
            payload.streamBefore = windowRange.start > 0 || props.from > 0;
            payload.streamAfter = windowRange.end < floors.length;
            payload.streamTotal = floors.length;
            payload.streamStart = windowRange.start;
        }
        const serialized = JSON.stringify(payload);
        if (serialized === lastPayload.current) return;
        lastPayload.current = serialized;
        const markKey = position.current.key;
        const sendMark = currentMode === "stream"
            ? (windowKeySet.has(markKey) ? position.current : {})
            : (markKey === floor.key ? position.current : {});
        request.current = tavernNativeReader.send({ ...payload, mark: sendMark });
    }

    const publishRef = React.useRef(null);
    publishRef.current = publish;
    const stableMeasure = React.useCallback((floorKey, entry, isResize) => {
        measuredRef.current.set(floorKey, entry);
        if (isResize && activeWindowRef.current) publishRef.current?.();
    }, []);

    function resolveIndex(dataKey) {
        if (modeRef.current === "stream" && dataKey) {
            const at = floors.findIndex(f => f.key === dataKey);
            if (at >= 0) return at;
        }
        return index;
    }

    function go(i, end = false) {
        const next = floors[i];
        if (!next) return;
        position.current = { key: next.key, end };
        setStreamSpan({ before: 2, after: 2 });
        newVisit();
        setKey(next.key);
    }

    function previous(end, fromIndex = index) {
        if (fromIndex > 0) go(fromIndex - 1, end);
        else if (props.from > 0 && !props.loading) {
            pending.current = { before: floors[fromIndex]?.key || floor.key, from: props.from, end };
            props.loadOlder();
        }
    }

    // Fetch short previews only while the directory is open. Paged by key so
    // that prepending older history cannot change which entry a tap selects.
    function directory(data) {
        const limit = 40;
        const currentIndex = resolveIndex(data.key);
        const currentKey = floors[currentIndex]?.key || floor.key;
        const at = data.anchor ? floors.findIndex(f => f.key === data.anchor) : currentIndex;
        if (at < 0) return;
        const start = Math.max(0, data.direction < 0 ? at - limit : data.direction > 0 ? at + 1 : at - limit / 2);
        const end = data.direction < 0 ? at : start + limit;
        const entries = floors.slice(start, end).map(f => ({
            key: f.key, floorNo: f.reply?.floorNo,
            preview: Array.from((f.inputs.find(input => input.text?.trim())?.text || "").trim()
                .slice(0, 100).replace(/\s+/g, " ")).slice(0, 40).join(""),
            current: f.key === currentKey, latest: f === floors.at(-1)
        }));
        tavernNativeReader.send({ type: "directory", key: currentKey, visit, entries,
            before: start > 0, older: start === 0 && props.from > 0, after: end < floors.length });
    }

    function showText() {
        const visible = storyReaderVisibleFloor(root, floors);
        if (visible >= 0 && visible !== index) go(visible);
        setOriginal(false);
    }

    function isValidKey(dataKey) {
        if (modeRef.current === "stream") return windowKeySet.has(dataKey);
        return dataKey === floor.key;
    }

    function receive(data, event) {
        if (data.type === "close") return onClose();
        if (data.type === "text" && original) return showText();
        if (!ready || original) return;
        // A stream update can overtake a tap. Never apply stale card coordinates.
        if (data.request !== request.current && (data.type === "page" || data.type === "slots" || !isValidKey(data.key) || data.visit !== visit)) return;
        switch (data.type) {
            case "original": {
                const targetIndex = resolveIndex(data.key);
                if (targetIndex !== index && floors[targetIndex]) {
                    position.current = { ...position.current, key: floors[targetIndex].key };
                    setKey(floors[targetIndex].key);
                }
                setOriginal(true);
                break;
            }
            case "paperTheaterOpen":
            case "readingSettings":
                if (tavernNativeReader.theater()) tavernNativeReader.manage(sessionId);
                else if (props.paper) paperWeb.manage(sessionId);
                break;
            case "directory": directory(data); break;
            case "jump": go(floors.findIndex(f => f.key === data.target)); break;
            case "older":
                if (props.from > 0 && !props.loading) {
                    pending.current = { directory: true, from: props.from, anchor: floors[0]?.key };
                    props.loadOlder();
                }
                break;
            case "streamMore": {
                const dir = Number(data.direction);
                if (dir < 0) {
                    if (windowRange.start > 0) {
                        setStreamSpan(prev => {
                            const nextBefore = prev.before + 2;
                            const nextAfter = nextBefore + prev.after + 1 > 9 ? Math.max(1, prev.after - 2) : prev.after;
                            return { before: nextBefore, after: nextAfter };
                        });
                    } else if (props.from > 0 && !props.loading) {
                        pending.current = { streamOlder: true, from: props.from };
                        props.loadOlder();
                    }
                } else if (dir > 0 && windowRange.end < floors.length) {
                    setStreamSpan(prev => {
                        const nextAfter = prev.after + 2;
                        const nextBefore = prev.before + nextAfter + 1 > 9 ? Math.max(1, prev.before - 2) : prev.before;
                        return { before: nextBefore, after: nextAfter };
                    });
                }
                break;
            }
            case "earlier": previous(false, resolveIndex(data.key)); break;
            case "previous": previous(true, resolveIndex(data.key)); break;
            case "next": go(resolveIndex(data.key) + 1); break;
            case "latest": go(floors.length - 1); break;
            case "tail": go(floors.length - 1, true); break;
            case "mode": {
                const nextMode = storyReaderNormalizeMode(data.mode);
                savePrefs(data, nextMode);
                const markKey = data.mark?.key || data.key || floor.key;
                const targetFloor = floors.find(f => f.key === markKey) || floor;
                const nextMark = { ...data.mark, key: targetFloor.key, index: targetFloor.reply?.absoluteIndex };
                if (targetFloor.key && !targetFloor.reply?.streaming) {
                    position.current = nextMark;
                    storyReaderSave(positionKey, nextMark);
                }
                lastPayload.current = "";
                setStreamSpan({ before: 2, after: 2 });
                if (targetFloor.key && targetFloor.key !== key) setKey(targetFloor.key);
                setMode(nextMode);
                break;
            }
            case "slots":
                applySlots(data);
                break;
            case "reply": {
                const editor = scroll.querySelector("[data-composer-seat] [data-dsh-native-composer]");
                if (editor) tavernNativeComposer.openForReader(editor, event);
                else setOriginal(true);
                break;
            }
            case "page": {
                applySlots(data);
                savePrefs(data, modeRef.current);
                const markKey = modeRef.current === "stream" ? (data.mark?.key || data.key || floor.key) : floor.key;
                const targetFloor = floors.find(f => f.key === markKey) || floor;
                const mark = { ...data.mark, key: targetFloor.key, index: targetFloor.reply?.absoluteIndex };
                if (!pending.current && targetFloor.key && !targetFloor.reply?.streaming) {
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
        } else if (old.streamOlder) {
            setStreamSpan(prev => ({
                before: prev.before + 2,
                after: prev.before + prev.after + 3 > 9 ? Math.max(1, prev.after - 2) : prev.after
            }));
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
            setStreamSpan({ before: 2, after: 2 });
            newVisit();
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
            activeWindowRef.current = false;
            lastPayload.current = "";
            tavernNativeReader.send({ type: "original" });
            return;
        }
        if (!ready) {
            activeWindowRef.current = false;
            return;
        }
        activeWindowRef.current = true;
        for (const oldKey of Array.from(measuredRef.current.keys())) {
            if (!windowKeySet.has(oldKey)) measuredRef.current.delete(oldKey);
        }
        publish();
        const onResize = () => publishRef.current?.();
        const observer = new ResizeObserver(onResize);
        if (surface.current) observer.observe(surface.current);
        window.addEventListener("resize", onResize);
        return () => {
            activeWindowRef.current = false;
            observer.disconnect();
            window.removeEventListener("resize", onResize);
        };
    }, [ready, original, props.paper, mode, windowFloors, visit, floor, latest, running, props.loading, props.from, props.historyError, props.failure]);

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
            ready && windowFloors.map(f => h(TavernStoryReaderFloor, {
                key: f.key,
                readerProps: props,
                floor: f,
                latest: f === floors.at(-1),
                waiting: !!(running || f.reply?.streaming),
                prefixed: mode === "stream",
                onMeasure: stableMeasure
            }))), root);
}

const tavernNativeReader = (() => {
    let port, active, serial = 0, ready = false, theater = false;
    const listeners = new Set();
    function notify() { for (const listener of listeners) listener(); }
    function send(data) {
        const request = ++serial;
        port?.postMessage(JSON.stringify({ ...data, request }));
        return request;
    }
    function readPaperCatalog(sessionId) {
        if (typeof paperWeb !== "undefined" && paperWeb.read) return paperWeb.read(sessionId);
        return typeof rpc === "function" ? rpc("paperTheater", { op: "read" }, sessionId) : Promise.reject(new Error("纸上剧场服务不可用"));
    }
    function savePaperCatalog(sessionId, payload) {
        if (typeof paperWeb !== "undefined" && paperWeb.save) return paperWeb.save(sessionId, payload);
        return typeof rpc === "function" ? rpc("paperTheater", { op: "save", ...payload }, sessionId) : Promise.reject(new Error("纸上剧场服务不可用"));
    }
    function install(view) {
        if (!view.DshTavernNative || view !== view.top) return;
        function detach() {
            port?.close();
            port = null;
            ready = theater = false;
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
                if (data.type === "attached") { ready = true; theater = data.paperTheater === 1; notify(); }
                else if (data.type === "off") detach();
                else if (data.type === "paperTheaterSave") {
                    // 未打开阅读模式时 active 为空，必须在通道顶层直接处理原生管理页保存请求。
                    savePaperCatalog(data.sessionId, data.payload).then(res => {
                        if (typeof paperWeb !== "undefined" && paperWeb.refresh) paperWeb.refresh(data.payload?.card);
                        if (channel === port) send({ type: "paperTheaterSaved", requestId: data.requestId, ok: true, catalog: res?.view });
                    }).catch(err => {
                        if (channel === port) send({ type: "paperTheaterSaved", requestId: data.requestId, ok: false, error: String(err?.message || err) });
                    });
                }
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
        install, send, available: () => ready, theater: () => theater,
        manage(sessionId) {
            if (!theater || !sessionId) return;
            const card = liveTavernView.getSnapshot(sessionId)?.view?.card;
            if (!card?.path) return;
            const style = getComputedStyle(document.body);
            const meta = {
                type: "paperTheater",
                sessionId,
                cardPath: card.path,
                cardName: card.name,
                baseUrl: typeof location !== "undefined" ? location.origin : "",
                reduced: document.documentElement.dataset.dshMotion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches,
                bg: style.backgroundColor,
                ink: style.color,
                accent: style.getPropertyValue("--dsw-alias-brand-primary").trim()
            };
            readPaperCatalog(sessionId).then(catalog => {
                send({ ...meta, catalog });
            }).catch(err => {
                send({ ...meta, error: String(err?.message || err) });
            });
        },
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
