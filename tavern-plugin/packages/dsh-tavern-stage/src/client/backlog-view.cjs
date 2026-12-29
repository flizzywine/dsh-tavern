function createStageBacklogView({React:react, window, document, stageViews, voicePlayer, modClients, directionSignals, useClipBacklog, useJumpLatest, JumpLatest, useFigureTextContrast, useResolvedSpeakerColors = () => null, stageSkinBacklogPlateStyle, stageSkinBacklogPlate, bubbleCharacter, galQuoted, VoiceButton, PackImage, Icon, HelpTip, Spinner, ransom, getComputedStyle, ResizeObserver, setTimeout:hostSetTimeout, clearTimeout:hostClearTimeout, requestAnimationFrame:hostRequestFrame, cancelAnimationFrame:hostCancelFrame}) {
let disposed=false;
const cleanups=new Set(),timers=new Map(),frames=new Map();
function own(cleanup){let active=true;const release=()=>{if(!active)return;active=false;cleanups.delete(release);cleanup();};cleanups.add(release);return release;}
const effect=hook=>(setup,deps)=>hook(()=>{
    if(disposed)return;
    const cleanup=setup();return typeof cleanup==='function'?own(cleanup):undefined;
},deps);
const React={...react,useEffect:effect(react.useEffect),useLayoutEffect:effect(react.useLayoutEffect),createElement(type,props,...children){
    const guarded=props&&Object.fromEntries(Object.entries(props).map(([name,value])=>[name,/^on[A-Z]/.test(name)&&typeof value==='function'?(...args)=>{if(!disposed)return value(...args);}:value]));
    return react.createElement(type,guarded,...children);
}};
function schedule(map,start,callback,delay){
    if(disposed)return 0;
    const token={};const id=start((...args)=>{if(disposed||map.get(id)!==token)return;map.delete(id);callback(...args);},delay);map.set(id,token);return id;
}
const setTimeout=(fn,ms)=>schedule(timers,hostSetTimeout,fn,ms),clearTimeout=id=>{timers.delete(id);hostClearTimeout(id);};
const requestAnimationFrame=fn=>schedule(frames,hostRequestFrame,fn),cancelAnimationFrame=id=>{frames.delete(id);hostCancelFrame(id);};
// A name's width in em (CJK and full-width 1, Latin, digits and spaces about 0.6): an inline name (theme.css「art backlog inline name」)
// shrinks by it to keep within its column.
const nameEm = name => [...name].reduce((sum, ch) => sum + (/[\x20-\x7e]/.test(ch) ? .6 : 1), 0);
const BACKLOG_LIST = {layout:'list', close:'head', roles:{speech:{look:'row'}, player:{look:'row'}, narration:{look:'row'}, notice:{look:'row'}, divider:{look:'rule'}}, style:{}};
const SEALED_DIRECTION_LIMIT = 256, IN_FLIGHT_DIRECTION_LIMIT = 64;
const toRowToken = row => (row && typeof WeakRef === 'function' ? new WeakRef(row) : row);
const derefRowToken = token => (token && typeof token.deref === 'function' ? token.deref() : token);
let sealedDirectionScope = null, directionEpoch = 0;
let sealedSignalSession = null, stopSealedSignal = null;
const sealedMarkDirections = new Map(), inFlightMarkDirections = new Map(), epochListeners = new Set(), inFlightSubscribers = new Set(), activeMountGuards = new Set();
function releaseInFlightTicket(ticket) {
    if (!ticket) return;
    ticket.cancelled = true;
    ticket.rowToken = null;
    ticket.listeners.clear();
}
function detachSubscriberTickets(sub) {
    for (const ticket of sub.map.values()) ticket.listeners.delete(sub.notify);
    sub.map.clear();
}
function deleteInFlightTurn(turn) {
    const ticket = inFlightMarkDirections.get(turn);
    inFlightMarkDirections.delete(turn);
    for (const sub of inFlightSubscribers) sub.map.delete(turn);
    releaseInFlightTicket(ticket);
}
function clearAllInFlight() {
    const tickets = [...inFlightMarkDirections.values()];
    inFlightMarkDirections.clear();
    for (const sub of inFlightSubscribers) sub.map.clear();
    for (const ticket of tickets) releaseInFlightTicket(ticket);
}
function attachInFlightResolution(ticket, rawPromise) {
    Promise.resolve(rawPromise).then(value => {
        if (disposed || ticket.cancelled || inFlightMarkDirections.get(ticket.turn) !== ticket || directionEpoch !== ticket.epoch || (sealedDirectionScope || '') !== ticket.scope) {
            releaseInFlightTicket(ticket);
            return;
        }
        const rowToken = ticket.rowToken;
        const rowRef = derefRowToken(rowToken);
        if (ticket.hasRow && !rowRef) {
            deleteInFlightTurn(ticket.turn);
            return;
        }
        for (const guardRef of activeMountGuards) {
            const latest = guardRef.current;
            if (latest.dirScope !== ticket.scope || ticket.turn === latest.currentTurn || (latest.textIndex ? latest.textIndex.get(ticket.turn) : undefined) !== rowRef) {
                deleteInFlightTurn(ticket.turn);
                return;
            }
        }
        const listeners = [...ticket.listeners];
        deleteInFlightTurn(ticket.turn);
        if (!value) return;
        const direction = projectBacklogDirection(value);
        if (ticket.scope && value.phase === 'done' && rowRef && !rowRef.unloaded && directionEpoch === ticket.epoch && sealedDirectionScope === ticket.scope) {
            let visibleSet = null;
            for (const guardRef of activeMountGuards) visibleSet = guardRef.current.visibleSet;
            touchMapEntry(sealedMarkDirections, ticket.turn, { rowToken, direction });
            capSealedDirections(visibleSet);
        }
        for (const notify of listeners) notify(ticket.turn, ticket.scope, ticket.epoch, rowToken, rowRef, direction);
    }, () => {
        if (inFlightMarkDirections.get(ticket.turn) === ticket) deleteInFlightTurn(ticket.turn);
        else releaseInFlightTicket(ticket);
    });
}
function buildMountTicketListener(mountedRef, latestCommitRef, invalidatedTurnsRef, setMarkState) {
    return (turn, scope, epoch, rowToken, rowRef, direction) => {
        if (disposed || !mountedRef.current || !direction) return;
        const latest = latestCommitRef.current;
        if (directionEpoch !== epoch || latest.dirScope !== scope || turn === latest.currentTurn) return;
        if ((latest.textIndex ? latest.textIndex.get(turn) : undefined) !== rowRef) return;
        invalidatedTurnsRef.current.delete(turn);
        setMarkState(prev => {
            if (prev.scope !== scope || prev.epoch !== epoch) return prev;
            if (prev.directions.get(turn) === direction && (rowRef ? derefRowToken(prev.rowRefs.get(turn)) === rowRef : !prev.rowRefs.has(turn))) return prev;
            const directions = new Map(prev.directions).set(turn, direction);
            const rowRefs = new Map(prev.rowRefs);
            if (rowRef) rowRefs.set(turn, rowToken || toRowToken(rowRef)); else rowRefs.delete(turn);
            capStateDirectionMaps(directions, rowRefs, latest.visibleSet);
            return { scope, epoch, directions, rowRefs };
        });
    };
}
function invalidateCachedDirections(notify = false) {
    directionEpoch++;
    sealedMarkDirections.clear();
    clearAllInFlight();
    if (notify) for (const listener of [...epochListeners]) listener(directionEpoch);
}
const stopHistorySignalFallback = !directionSignals && typeof stageViews?.backlogHistory?.subscribeSignal === 'function'
    ? stageViews.backlogHistory.subscribeSignal(() => { if (!disposed) invalidateCachedDirections(true); })
    : null;
function stopDirectionSignalWatch() {
    const release = stopSealedSignal;
    stopSealedSignal = null;
    sealedSignalSession = null;
    if (typeof release === 'function') release();
}
function ensureDirectionSignalWatch(sessionId) {
    const wanted = sessionId || null;
    if (sealedSignalSession === wanted) return;
    stopDirectionSignalWatch();
    if (!wanted || typeof directionSignals?.subscribe !== 'function') return;
    sealedSignalSession = wanted;
    let subscribing = true;
    const onSignal = () => { if (!subscribing && !disposed) invalidateCachedDirections(true); };
    stopSealedSignal = directionSignals.subscribe(wanted, 'stage-direction', onSignal, onSignal, onSignal);
    subscribing = false;
}
function projectBacklogDirection(value) {
    if (!value) return null;
    const entries = value.entries || [];
    return {
        phase: value.phase,
        through: value.through,
        token: value.token,
        entries: entries.filter(entry => entry.ops?.some(op => op.op === 'mod.command') || entry.events?.some(event => event.kind === 'title')),
    };
}
function sameDirectionIdentity(cachedDir, liveValue) {
    if (!cachedDir || !liveValue || cachedDir.phase !== 'done' || liveValue.phase !== 'done' || cachedDir.through !== liveValue.through) return false;
    const ta = cachedDir.token, tb = liveValue.token;
    if (Boolean(ta) !== Boolean(tb)) return false;
    if (ta && (ta.bindingKey !== tb.bindingKey || ta.sourceKey !== tb.sourceKey || ta.generation !== tb.generation || ta.revision !== tb.revision || ta.digest !== tb.digest)) return false;
    const projected = projectBacklogDirection(liveValue);
    if (cachedDir.entries.length !== projected.entries.length) return false;
    return cachedDir.entries.length === 0 || JSON.stringify(cachedDir.entries) === JSON.stringify(projected.entries);
}
function touchMapEntry(map, key, value) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
}
function capSealedDirections(visibleSet) {
    if (visibleSet?.size) {
        for (const vt of visibleSet) {
            if (sealedMarkDirections.has(vt)) touchMapEntry(sealedMarkDirections, vt, sealedMarkDirections.get(vt));
        }
    }
    if (sealedMarkDirections.size <= SEALED_DIRECTION_LIMIT) return;
    for (const key of sealedMarkDirections.keys()) {
        if (sealedMarkDirections.size <= SEALED_DIRECTION_LIMIT) break;
        if (visibleSet?.has(key)) continue;
        sealedMarkDirections.delete(key);
    }
    while (sealedMarkDirections.size > SEALED_DIRECTION_LIMIT) {
        sealedMarkDirections.delete(sealedMarkDirections.keys().next().value);
    }
}
function capStateDirectionMaps(directions, rowRefs, visibleSet) {
    if (visibleSet?.size) {
        for (const vt of visibleSet) {
            if (directions.has(vt)) touchMapEntry(directions, vt, directions.get(vt));
            if (rowRefs.has(vt)) touchMapEntry(rowRefs, vt, rowRefs.get(vt));
        }
    }
    if (directions.size > SEALED_DIRECTION_LIMIT) {
        for (const key of directions.keys()) {
            if (directions.size <= SEALED_DIRECTION_LIMIT) break;
            if (visibleSet?.has(key) || sealedMarkDirections.has(key)) continue;
            directions.delete(key);
            rowRefs.delete(key);
        }
        for (const key of directions.keys()) {
            if (directions.size <= SEALED_DIRECTION_LIMIT) break;
            if (visibleSet?.has(key)) continue;
            directions.delete(key);
            rowRefs.delete(key);
        }
        while (directions.size > SEALED_DIRECTION_LIMIT) {
            const oldest = directions.keys().next().value;
            directions.delete(oldest);
            rowRefs.delete(oldest);
        }
    }
    for (const key of rowRefs.keys()) {
        if (!directions.has(key)) rowRefs.delete(key);
    }
}
function isTurnRowRefValid(turn, rowRefs, textIndex) {
    const currentRow = textIndex?.get(turn);
    if (textIndex && (!textIndex.has(turn) || currentRow?.unloaded)) return false;
    return rowRefs.has(turn) ? derefRowToken(rowRefs.get(turn)) === currentRow : !currentRow;
}
function readSealedMarkDirections(scope, textIndex, currentTurn) {
    if (!scope || scope !== sealedDirectionScope) {
        return { directions: new Map(), rowRefs: new Map(), epoch: directionEpoch };
    }
    const directions = new Map(), rowRefs = new Map();
    for (const [turn, record] of sealedMarkDirections) {
        if (turn === currentTurn) continue;
        const currentRow = textIndex?.get(turn);
        if (currentRow && !currentRow.unloaded && derefRowToken(record.rowToken) === currentRow) {
            directions.set(turn, record.direction);
            rowRefs.set(turn, record.rowToken);
        }
    }
    return { directions, rowRefs, epoch: directionEpoch };
}
function filterValidMarkDirections(state, scope, textIndex, currentTurn, invalidatedSet) {
    const source = state.scope === scope && state.epoch === directionEpoch
        ? state
        : readSealedMarkDirections(scope, textIndex, currentTurn);
    if (!source.directions.size) return source.directions;
    let filtered = null;
    for (const [turn, direction] of source.directions) {
        const valid = turn !== currentTurn && !invalidatedSet?.has(turn) && isTurnRowRefValid(turn, source.rowRefs, textIndex);
        if (!valid && !filtered) {
            filtered = new Map();
            for (const [k, v] of source.directions) {
                if (k === turn) break;
                filtered.set(k, v);
            }
        } else if (valid && filtered) {
            filtered.set(turn, direction);
        }
    }
    return filtered || source.directions;
}

// ---------- Backlog view ----------
// Without the export module (isolated fixtures) the backlog has no export mode.
const GAL_NO_CLIP = { on: false, range: null, job: null, band: [], posOf: () => null };
// props: { sessionId, config, textIndex, voiceOf(descriptor, anchor), turn, pages, page, useChat, colorOf(alias), avatarOf(alias, mood),
// nameOf(alias), quote (classic theme: spoken lines read 「…」), looks (stageSkinBacklog: layout, close, per-role looks, plate tokens),
// sideOf(alias) ('left' | 'right' where the stage's figure layout stands the speaker, else null), onJump(page), onClose() }.
// Mounted only while open.
function GalBacklog(props) {
    const h = React.createElement;
    const scroller = React.useRef(null);
    const openedAt = React.useRef(Date.now());
    const movedAt = React.useRef(0);
    const [, redraw] = React.useState(0);
    const [hiddenReview, setHiddenReview] = React.useState(null);
    const review = props.game ? props.history : null;
    const showReview = review && hiddenReview !== review.key;
    const reviewRows = showReview ? review.rows : null;
    React.useEffect(() => voicePlayer.subscribe(() => {if(!disposed)redraw(n => n + 1);}), []);
    const inputs = props.inputs || {};
    const modHistory = stageViews.backlogHistory.useHistory(props.sessionId);
    // Isolated text-only fixtures load the backlog without the kind registry (and so without performance rows).
    const registry = React.useMemo(() => stageViews.backlogRows.backlogPerformanceRegistry(modHistory?.kinds), [modHistory?.kinds]);
    // the mods' 履历 rows (mod-clients.js backlog parts, e.g. each round's open checks); isolated fixtures run without them.
    // The parts are fixed for the client's life, so their hooks run in the same order on every render.
    const backlogParts = modClients ? modClients.slot('backlog') : [];
    const modRows = backlogParts.map(part => part.value.use(props.useChat));
    const chatId = props.chatId || "", branchId = props.branchId || "", authorityEpoch = props.authorityEpoch ?? "";
    const dirScope = props.sessionId ? [props.sessionId, chatId, branchId, authorityEpoch].join("\0") : "";
    const [observedEpoch, setObservedEpoch] = React.useState(() => directionEpoch);
    const mountedRef = React.useRef(true);
    const readDirectionRef = React.useRef(props.readDirection);
    readDirectionRef.current = props.readDirection;
    const invalidatedTurnsRef = React.useRef(null);
    if (!invalidatedTurnsRef.current) invalidatedTurnsRef.current = new Set();
    const latestCommitRef = React.useRef({ dirScope, textIndex: props.textIndex, currentTurn: props.turn, visibleSet: null });
    const [markState,setMarkState]=React.useState(()=>({scope:dirScope,...readSealedMarkDirections(dirScope,props.textIndex,props.turn)}));
    const subscriberRef = React.useRef(null);
    if (!subscriberRef.current) {
        subscriberRef.current = {
            map: new Map(),
            notify: buildMountTicketListener(mountedRef, latestCommitRef, invalidatedTurnsRef, setMarkState),
        };
    }
    React.useLayoutEffect(() => {
        const sub = subscriberRef.current;
        inFlightSubscribers.add(sub);
        activeMountGuards.add(latestCommitRef);
        const onEpoch = next => {
            detachSubscriberTickets(sub);
            if (!disposed) setObservedEpoch(next);
        };
        epochListeners.add(onEpoch);
        setObservedEpoch(prev => (prev === directionEpoch ? prev : directionEpoch));
        return () => {
            epochListeners.delete(onEpoch);
            activeMountGuards.delete(latestCommitRef);
            inFlightSubscribers.delete(sub);
            detachSubscriberTickets(sub);
        };
    }, []);
    React.useEffect(() => {
        const sub = subscriberRef.current;
        mountedRef.current = true;
        inFlightSubscribers.add(sub);
        activeMountGuards.add(latestCommitRef);
        return () => {
            mountedRef.current = false;
            activeMountGuards.delete(latestCommitRef);
            inFlightSubscribers.delete(sub);
            detachSubscriberTickets(sub);
        };
    }, []);
    const markDirections = React.useMemo(
        () => filterValidMarkDirections(markState, dirScope, props.textIndex, props.turn, invalidatedTurnsRef.current),
        [markState, dirScope, props.textIndex, props.turn, observedEpoch],
    );
    const lineKinds = React.useMemo(() => stageViews.backlogRows.backlogLineKinds(registry), [registry]);
    const looks = props.looks || BACKLOG_LIST;
    const lookOf = entry => looks.roles[stageViews.backlogRows.backlogRole(entry)]?.look || 'row';
    // A bubble's plate per side and outer-line colour (tint by speaker: the speaker's image colour, colorOf), drawn once each.
    const plates = React.useRef({looks:null, map:new Map()});
    if (plates.current.looks !== looks) plates.current = {looks, map:new Map()};
    function bubbleStyle(role, side, color) {
        const look = looks.roles[role];
        if (!look?.paint || !looks.bubble) return undefined;
        const ink = look.tint ? color || look.tint.fallback : look.paint.line, key = role + side + ink;
        if (!plates.current.map.has(key)) plates.current.map.set(key, {...stageSkinBacklogPlateStyle(stageSkinBacklogPlate(look, looks.bubble, side, ink)),
            ...(look.tint ? {"--bl-name": ink} : null)});
        return plates.current.map.get(key);
    }
    const entries = React.useMemo(() => {
        // A game publishes its own visible log. Reading position only highlights the current line.
        if (props.game) return stageViews.backlogRows.gameHistoryEntries(props.turn, props.pages, props.page, reviewRows);
        // Story borrows and reader panels still hide unread lines.
        if (props.lease) return stageViews.backlogRows.stageHistoryEntries(null, props.turn, props.pages || [], props.page, {}).filter(entry => entry.type !== 'turn');
        const directions=new Map(markDirections);directions.set(props.turn,props.direction);
        const text = stageViews.backlogRows.stageHistoryEntries(props.textIndex, props.turn, props.pages || [], props.page, inputs);
        const rows = stageViews.backlogRows.backlogLineKindEntries(registry ? stageViews.backlogRows.stageModHistoryEntries(text,modHistory?.turns,registry,directions) : text,directions,lineKinds);
        let all = rows;
        backlogParts.forEach((part, i) => {
            const kind = registry?.get(part.value.kind);
            if (kind && modRows[i]) all = part.value.entries(all, modRows[i], turn => props.textIndex?.get(turn)?.nativeTurn,
                (value, turn) => { const row = stageViews.backlogRows.backlogPerformanceEntry(kind, value, {turn, id:{call:value.callId}}); return row && {...row, line:part.value.line}; });
        });
        // A role the skin draws as none leaves no row (the overlay's round separators).
        return looks.roles.divider?.look === 'none' ? all.filter(entry => entry.type !== 'turn') : all;
    }, [props.game, reviewRows, props.lease, props.textIndex, props.turn, props.pages, props.page, props.direction, inputs,modHistory,registry,lineKinds,markDirections,...modRows,looks]);
    // the mods' text marks over the rows' words (features.cjs textMark, text-marks.cjs): a paragraph's marks are found in
    // its page rows joined, as the stage finds them. -> index -> {ranges, place}
    const textMarkRows = React.useMemo(() => {
        const kinds = stageViews.textMarks;
        if (!kinds?.length) return null;
        // a lease's lines carry their own marks (lines[].marks, controller.cjs stageLeaseTextMarks): one row per line
        if (props.lease) return new Map(entries.flatMap((entry, index) => entry.type === 'page' && entry.textMarks?.length ? [[index, {ranges:entry.textMarks, place:entry.textMarkPlace}]] : []));
        const directions = new Map(markDirections); directions.set(props.turn, props.direction);
        const groups = new Map(), out = new Map();
        entries.forEach((entry, index) => {
            if (entry.type !== 'page' || typeof entry.text !== 'string') return;
            const para = entry.para || entry.anchor?.para || entry.targetPara || entry.page + 1, key = entry.turn + ':' + para;
            if (!groups.has(key)) groups.set(key, {turn:entry.turn, para, rows:[]});
            groups.get(key).rows.push(index);
        });
        for (const {turn, para, rows} of groups.values()) {
            const direction = directions.get(turn), marks = stageTextMarks.textMarksAt(direction, para, kinds);
            if (!marks.length) continue;
            const place = {sessionId:props.sessionId, turn:props.textIndex?.get(turn)?.nativeTurn ?? turn, source:direction?.token?.sourceKey || '', para};
            rows.forEach((index, n) => out.set(index, {ranges:stageTextMarks.textMarkPageRanges(rows.map(i => entries[i].text), n, marks), place}));
        }
        return out;
    }, [entries, markDirections, props.direction, props.turn, props.lease]);
    // A row's words with its marks drawn; shown: the words as the row writes them (a quoted line), which contain the row's text.
    function markedText(index, text, shown = text) {
        const row = textMarkRows?.get(index), shift = row?.ranges.length ? shown.indexOf(text) : -1;
        if (shift < 0 && !looks.highlight) return shown;
        const own = shift < 0 ? [] : row.ranges.map(range => ({start:range.start + shift, end:range.end + shift,
            render:(words, key) => h(range.mark.kind.Mark, {key, mark:range.mark, text:words, place:row.place, still:false})}));
        const marks = stageTextMarks.textMarksHighlighted(shown, looks.highlight, own, h);
        return marks.length ? stageTextMarks.textMarkNodes(shown, 0, shown.length, marks) : shown;
    }
    // art.backlog.plates (C1): each entry's place among its role's entries, which picks its plate image and pose.
    const places = React.useMemo(() => {
        if (!looks.plates) return null;
        const seen = {};
        return entries.map(entry => { const role = stageViews.backlogRows.backlogRole(entry); seen[role] = (seen[role] || 0) + 1; return seen[role] - 1; });
    }, [entries, looks]);
    // A plated row (a role with a plate, drawn as a row or rule): its role, image index and pose index as data-bl-*, and --bp-*
    // pointing at its own --art-bl-p-<role>-* tokens (theme.css 「art backlog plates」). Null for every other row.
    function plated(entry, index, look, style) {
        const role = stageViews.backlogRows.backlogRole(entry), plate = looks.plates?.[role];
        if (!plate || look !== "row" && look !== "rule") return { style };
        const place = places[index], image = place % plate.images, q = "--art-bl-p-" + role, own = { ...style };
        for (const edge of ["st", "sr", "sb", "sl", "ot", "or", "ob", "ol", "sx", "sy"]) own["--bp-" + edge] = "var(" + q + "-" + edge + ")";
        Object.assign(own, { "--bp": "var(" + q + "-" + image + ")", "--bp-ink": "var(" + q + "-" + image + "-ink)" });
        const pose = plate.poses ? place % plate.poses : undefined;
        if (pose !== undefined) for (const axis of ["x", "y", "rot"]) own["--bp-" + axis] = "var(" + q + "-pose-" + pose + "-" + axis + ")";
        if (plate.slant) own["--bp-slant"] = "var(" + q + "-slant)";
        return { style: own, "data-bl-role": role, "data-bl-plate": image, "data-bl-pose": pose, "data-bl-slant": plate.slant ? "" : undefined };
    }
    // ransom words (C2: art.backlog.name.letter, plates.divider.letter): the plain text for screen readers and the word cut into
    // glyph tiles by the name plate's picker (labels.cjs ransomGlyphs / ransomBlocks, ransom), shown by theme.css 「art backlog
    // glyph tiles」. accent.tile: exactly one glyph of the word on the accent tile - the first glyph of the highest variant the
    // picker gave (the lead only when it is alone), so a word always reads the same.
    function lettered(text, on) {
        const tiles = looks.letter?.tiles;
        if (!on || !tiles || !ransom) return text;
        const glyphs = ransom.ransomGlyphs(text, tiles.tiles), accent = tiles.accent?.tile, rank = block => block.r === "lead" ? -1 : block.r;
        let list = tiles.tiles;
        if (accent) {
            let at = -1;
            glyphs.forEach((block, index) => { if (!block.gap && (at < 0 || rank(block) > rank(glyphs[at]))) at = index; });
            if (at >= 0) { glyphs[at] = { ...glyphs[at], tile: list.length }; list = [...list, accent]; }
        }
        return [h("bdi", { key: "t", className: "fork-gal-ransom-text" }, text),
            h("bdi", { key: "r", className: "fork-gal-ransom", "aria-hidden": true, "data-shape": tiles.shape, "data-fk-outline": "",
                style: { "--gt-rot": (tiles.jitter?.rotate || 0) + "deg", "--gt-scale": tiles.jitter?.scale || 0 } }, ransom.ransomBlocks(h, glyphs, list))];
    }
    // art.backlog.avatar (C3): the face column of a spoken row (and of the player's with avatar.player) - the resolver's face
    // (avatarOf), else the skin's placeholder (the name's first glyph on the neutral disc, or its image), else the column
    // empty with its room kept. Decorative: the row's name is its accessible text. Drawn by theme.css 「art backlog avatar」.
    function avatarColumn(face, name) {
        const placeholder = looks.avatar.placeholder;
        const picture = face ? h(PackImage, { identity: face.identity, src: face.src, crop: face.crop, avatar: face.avatar, alt: "" })
            : placeholder === "initial" ? h("i", null, Array.from(name || "")[0] || "") : placeholder === "image" ? h("i", { className: "is-art" }) : null;
        return h("div", { key: "avatar", className: "fork-gal-backlog-avatar", "aria-hidden": true, "data-empty": picture ? undefined : "" }, h("b", null, h("span", null, picture)));
    }
    // export mode — a band of host paragraphs up to the current page.
    const currentPage = (props.pages || [])[Math.min(props.page, (props.pages || []).length - 1)];
    // clip-export.js owns the mode (isolated backlog fixtures run without it).
    // (a lease's lines are no host paragraphs: nothing to export)
    const clip = typeof useClipBacklog === "function" ? useClipBacklog(props.sessionId, chatId, props.turn && !props.lease ? { turn: props.turn, para: currentPage?.para || 1 } : null, entries) : GAL_NO_CLIP;
    const band = clip.band;
    // The last pointer on a row: a touch tap stretches the band, a long press starts it (and is not also a click).
    const press = React.useRef({ type: "", timer: 0, x: 0, y: 0, fired: false });
    React.useEffect(()=>()=>clearTimeout(press.current.timer),[]);
    const bandRef = React.useRef(null);
    const heights = React.useRef(new Map());
    const heightsVersion = React.useRef(0);
    const nodes = React.useRef(new Map());
    const pendingFocus = React.useRef(null);
    const pendingEnd = React.useRef(false);
    const anchorRow = React.useRef(null);
    const drawn = React.useRef(null);
    // Two numbers, not one {top, height} object: readViewport runs in every layout pass, and while a scroll or resize
    // reading of a lower priority is still pending React rebases the state, so an object (even one the updater returns
    // unchanged) comes back as a new one, the pass re-renders and reads again - a synchronous loop that ends the stage
    // (React #185, 履历 open while its list resizes). Equal numbers compare equal and end the pass.
    const [viewTop, setViewTop] = React.useState(Infinity);
    const [viewHeight, setViewHeight] = React.useState(800);
    const viewport = { top: viewTop, height: viewHeight };
    // 回到最新 at the sheet's bottom edge once the reader scrolls up (jump-latest.js).
    const [listBox, setListBox] = React.useState(null);
    const latest = useJumpLatest(listBox);
    const listRef = React.useCallback(node => { scroller.current = node; setListBox(node); }, []);
    const offsets = React.useMemo(() => {
        const arr = new Array(entries.length + 1);
        arr[0] = 0;
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            arr[i + 1] = arr[i] + (heights.current.get(entry.key) || (entry.type === "turn" ? 54 : 100));
        }
        return arr;
    }, [entries, heightsVersion.current]);
    // Rows inserted above the reader (earlier rounds paging in, a title row) move the row being read down the list: the window
    // is drawn round where that row now is, so the row stays drawn and the browser's anchoring keeps it in place.
    const moved = anchorRow.current && anchorRow.current.entries !== entries && viewport.top !== Infinity
        ? entries.findIndex(entry => entry.key === anchorRow.current.key) : -1;
    // The window drawn last over these rows stays while it holds what is read (galBacklogWindow kept).
    const kept = moved < 0 && drawn.current?.entries === entries ? drawn.current : null;
    const range = stageViews.backlogRows.galBacklogWindow(offsets, moved >= 0 ? viewport.top + offsets[moved] - anchorRow.current.offset : viewport.top, viewport.height, 20, kept);
    // names in an image colour too dark/light for this panel get the nearest readable lightness.
    useFigureTextContrast(React, scroller, true, range.start, range.end, entries.length, props.page);
    const visibleEntries = entries.slice(range.start, range.end);
    const speakerColors = useResolvedSpeakerColors(props.lease ? '' : props.sessionId, props.config, props.temporarySpeakerColors,
        visibleEntries.filter(entry => entry.kind === 'line'));
    const visibleTurnList = React.useMemo(
        () => [...new Set(visibleEntries.map(row => row.turn))].filter(turn => turn !== props.turn),
        [visibleEntries, props.turn],
    );
    const visibleTurns = JSON.stringify(visibleTurnList);
    const firstTurn = entries.length ? entries[0].turn : null;
    const atTop = viewport.top !== Infinity && range.start === 0;
    const {older,loadOlder}=stageViews.backlogPaging.usePaging({sessionId:props.sessionId,textIndex:props.textIndex,visibleTurns,firstTurn,atTop});
    React.useLayoutEffect(() => {
        ensureDirectionSignalWatch(dirScope ? props.sessionId : null);
        latestCommitRef.current = {
            dirScope,
            textIndex: props.textIndex,
            currentTurn: props.turn,
            visibleSet: new Set(visibleTurnList),
        };
        if (dirScope && props.turn != null) {
            deleteInFlightTurn(props.turn);
            const curRow = props.textIndex?.get(props.turn);
            const cachedRec = sealedDirectionScope === dirScope ? sealedMarkDirections.get(props.turn) : null;
            if (cachedRec && (!curRow || curRow.unloaded || derefRowToken(cachedRec.rowToken) !== curRow || !sameDirectionIdentity(cachedRec.direction, props.direction))) {
                sealedMarkDirections.delete(props.turn);
            }
            if (markState.scope === dirScope && markState.epoch === directionEpoch && markState.directions.has(props.turn)) {
                const stateDir = markState.directions.get(props.turn);
                const stateRow = derefRowToken(markState.rowRefs.get(props.turn));
                if (!curRow || curRow.unloaded || stateRow !== curRow || !sameDirectionIdentity(stateDir, props.direction)) {
                    invalidatedTurnsRef.current.add(props.turn);
                }
            }
        }
    });
    React.useEffect(()=>{
        const sub = subscriberRef.current;
        ensureDirectionSignalWatch(dirScope ? props.sessionId : null);
        const targetScope = dirScope || null;
        if (sealedDirectionScope !== targetScope) {
            const hadCached = sealedMarkDirections.size > 0 || inFlightMarkDirections.size > 0;
            sealedDirectionScope = targetScope;
            if (hadCached) invalidateCachedDirections(false);
            detachSubscriberTickets(sub);
            invalidatedTurnsRef.current.clear();
        } else if (dirScope && props.turn != null) {
            deleteInFlightTurn(props.turn);
            if (sealedMarkDirections.has(props.turn)) {
                const prevRec = sealedMarkDirections.get(props.turn);
                const currentTurnRow = props.textIndex?.get(props.turn);
                if (!currentTurnRow || currentTurnRow.unloaded || derefRowToken(prevRec.rowToken) !== currentTurnRow || !sameDirectionIdentity(prevRec.direction, props.direction)) {
                    sealedMarkDirections.delete(props.turn);
                }
            }
        }
        if (props.textIndex) {
            for (const [t, rec] of sealedMarkDirections) {
                const recRow = derefRowToken(rec.rowToken);
                if (!recRow || !props.textIndex.has(t) || props.textIndex.get(t)?.unloaded || props.textIndex.get(t) !== recRow) sealedMarkDirections.delete(t);
            }
            for (const [t, ticket] of inFlightMarkDirections) {
                const ticketRow = derefRowToken(ticket.rowToken);
                if (!ticketRow || !props.textIndex.has(t) || props.textIndex.get(t)?.unloaded || props.textIndex.get(t) !== ticketRow) {
                    deleteInFlightTurn(t);
                }
            }
        }
        for (const [t, subTicket] of sub.map) {
            if (inFlightMarkDirections.get(t) !== subTicket || subTicket.cancelled || subTicket.scope !== dirScope || subTicket.epoch !== directionEpoch) {
                subTicket.listeners.delete(sub.notify);
                sub.map.delete(t);
            }
        }
        if (markState.scope !== dirScope || markState.epoch !== directionEpoch) {
            invalidatedTurnsRef.current.clear();
            const next = readSealedMarkDirections(dirScope, props.textIndex, props.turn);
            setMarkState(prev => {
                if (prev.directions.size === 0 && next.directions.size === 0) {
                    return prev.scope === dirScope && prev.epoch === next.epoch
                        ? prev
                        : { scope: dirScope, epoch: next.epoch, directions: prev.directions, rowRefs: prev.rowRefs };
                }
                return { scope: dirScope, ...next };
            });
        }
        const readDirection = readDirectionRef.current;
        if (!readDirection) return;
        const staleTurns = [];
        if (markState.scope === dirScope && markState.epoch === directionEpoch) {
            for (const [t, stateDir] of markState.directions) {
                const cur = props.textIndex?.get(t);
                const currentTurnMismatch = t === props.turn && (!cur || cur.unloaded || derefRowToken(markState.rowRefs.get(t)) !== cur || !sameDirectionIdentity(stateDir, props.direction));
                if (!isTurnRowRefValid(t, markState.rowRefs, props.textIndex) || currentTurnMismatch || invalidatedTurnsRef.current.has(t)) {
                    staleTurns.push(t);
                    sealedMarkDirections.delete(t);
                    deleteInFlightTurn(t);
                }
            }
        }
        const parsedVisibleTurns = JSON.parse(visibleTurns);
        const visibleSet = new Set(parsedVisibleTurns);
        if (dirScope && dirScope === sealedDirectionScope) capSealedDirections(visibleSet);
        const staleSet = new Set(staleTurns);
        const cachedHits = [];
        for (const turn of parsedVisibleTurns) {
            const currentRow = props.textIndex?.get(turn);
            const validInState = !staleSet.has(turn) && !invalidatedTurnsRef.current.has(turn) &&
                markState.scope === dirScope && markState.epoch === directionEpoch && markState.directions.has(turn) &&
                isTurnRowRefValid(turn, markState.rowRefs, props.textIndex);
            if (validInState) continue;
            const cachedRec = dirScope && dirScope === sealedDirectionScope ? sealedMarkDirections.get(turn) : null;
            const cachedRow = cachedRec ? derefRowToken(cachedRec.rowToken) : null;
            if (cachedRec && currentRow && !currentRow.unloaded && cachedRow === currentRow) {
                deleteInFlightTurn(turn);
                invalidatedTurnsRef.current.delete(turn);
                touchMapEntry(sealedMarkDirections, turn, cachedRec);
                cachedHits.push([turn, cachedRec.direction, cachedRec.rowToken]);
                continue;
            }
            if (cachedRec && currentRow !== cachedRow) {
                sealedMarkDirections.delete(turn);
            }
            if (props.textIndex && (!currentRow || currentRow.unloaded)) continue;
            let ticket = inFlightMarkDirections.get(turn);
            if (!ticket || ticket.cancelled || ticket.scope !== dirScope || ticket.epoch !== directionEpoch || (ticket.hasRow ? derefRowToken(ticket.rowToken) !== currentRow : Boolean(currentRow))) {
                // Read once per visible earlier turn: its mods' line marks (the line kinds' badges) and its director titles (报幕 rows),
                // projected as the stage projects them (stage-director-source.cjs) so a title keeps its ledger ordinals.
                if (ticket) deleteInFlightTurn(turn);
                while (inFlightMarkDirections.size >= IN_FLIGHT_DIRECTION_LIMIT) {
                    deleteInFlightTurn(inFlightMarkDirections.keys().next().value);
                }
                const nextTicket = { turn, scope: dirScope, epoch: directionEpoch, hasRow: Boolean(currentRow), rowToken: toRowToken(currentRow), cancelled: false, listeners: new Set() };
                inFlightMarkDirections.set(turn, nextTicket);
                ticket = nextTicket;
                let rawPromise;
                try { rawPromise = readDirection({ turn, readOnly: true }); } catch (err) { rawPromise = Promise.reject(err); }
                attachInFlightResolution(nextTicket, rawPromise);
            }
            if (sub.map.get(turn) !== ticket) {
                const prevSub = sub.map.get(turn);
                if (prevSub) prevSub.listeners.delete(sub.notify);
                sub.map.set(turn, ticket);
                ticket.listeners.add(sub.notify);
            }
        }
        if (staleTurns.length || cachedHits.length) {
            const currentEpoch = directionEpoch;
            for (const t of staleTurns) invalidatedTurnsRef.current.delete(t);
            setMarkState(prev => {
                if (prev.scope !== dirScope || prev.epoch !== currentEpoch) return prev;
                const directions = new Map(prev.directions), rowRefs = new Map(prev.rowRefs);
                let mutated = false;
                for (const t of staleTurns) {
                    if (directions.delete(t)) mutated = true;
                    if (rowRefs.delete(t)) mutated = true;
                }
                for (const [t, dir, rowToken] of cachedHits) {
                    const hitRow = derefRowToken(rowToken);
                    if (directions.get(t) !== dir || derefRowToken(rowRefs.get(t)) !== hitRow) {
                        touchMapEntry(directions, t, dir);
                        touchMapEntry(rowRefs, t, rowToken);
                        mutated = true;
                    }
                }
                if (!mutated) return prev;
                capStateDirectionMaps(directions, rowRefs, visibleSet);
                return { scope: dirScope, epoch: currentEpoch, directions, rowRefs };
            });
        }
    },[dirScope,observedEpoch,markState,props.direction,props.textIndex,props.turn,visibleTurns]);
    const barRef = React.useRef(null);
    const barDrag = React.useRef(null);
    const following = React.useRef(true);
    // Use the same tolerance when pinning: writing scrollTop within it cancels a small native scroll up.
    function isAtEnd(box) { return box.scrollTop + box.clientHeight >= box.scrollHeight - 2; }
    function keepPlace(box) { following.current = isAtEnd(box); }
    function startBarDrag(event) {
        const bar = event.currentTarget, thumb = bar.firstElementChild;
        if (props.leaving || barDrag.current || event.pointerType !== "mouse" || event.button !== 0 || event.target !== thumb) return;
        const rect = thumb.getBoundingClientRect();
        if (rect.height <= 0 || rect.height >= bar.getBoundingClientRect().height) return;
        event.preventDefault(); event.stopPropagation();
        // Capture on the track, so releasing over a row or button cannot click it.
        bar.setPointerCapture(event.pointerId);
        barDrag.current = { bar, id: event.pointerId, y: event.clientY, grip: (event.clientY - rect.top) / rect.height, moved: false, frame: 0 };
    }
    function scrollFromBar(drag) {
        const box = scroller.current, track = drag.bar.getBoundingClientRect();
        const thumb = drag.bar.firstElementChild.getBoundingClientRect();
        // Pointer and both rectangles use screen coordinates, including any dock scale.
        const travel = track.height - thumb.height, room = box.scrollHeight - box.clientHeight;
        if (travel <= 0 || room <= 0) return;
        const ratio = (drag.y - track.top - drag.grip * thumb.height) / travel;
        const top = Math.round(Math.min(1, Math.max(0, ratio)) * room);
        if (Math.abs(top - box.scrollTop) < 1) return;
        pendingEnd.current = false;
        box.scrollTop = top;
        keepPlace(box);
    }
    function moveBarDrag(event) {
        const drag = barDrag.current;
        if (!drag || drag.id !== event.pointerId || drag.y === event.clientY) return;
        drag.y = event.clientY;
        drag.moved = true;
        scrollFromBar(drag);
    }
    function endBarDrag(event) {
        const drag = barDrag.current;
        if (!drag || (event && drag.id !== event.pointerId)) return;
        barDrag.current = null;
        if (drag.frame) cancelAnimationFrame(drag.frame);
        // Up/cancel release capture implicitly; closing or disposing must release it explicitly.
        if (!event && drag.bar.hasPointerCapture(drag.id)) drag.bar.releasePointerCapture(drag.id);
    }
    React.useLayoutEffect(() => () => endBarDrag(), [props.leaving]);
    function readViewport() {
        if(disposed)return;
        const box = scroller.current;
        if (!box) return;
        const top = box.scrollTop, height = box.clientHeight;
        const bar = barRef.current, room = box.scrollHeight - height;
        if (bar) {
            bar.toggleAttribute("data-scrollable", room > 0);
            bar.style.setProperty("--bl-thumb", String(Math.min(1, height / Math.max(1, box.scrollHeight))));
            bar.style.setProperty("--bl-pos", String(room > 0 ? top / room : 1));
        }
        // Row measurement can change both the scroll range and the thumb size. Reconcile once per frame, outside
        // the virtual list's measuring pass, so the same point on the thumb stays under a stationary pointer.
        const drag = barDrag.current;
        if (drag?.moved && !drag.frame) drag.frame = requestAnimationFrame(() => {
            drag.frame = 0;
            scrollFromBar(drag);
        });
        // Layout corrections, scroll events and ResizeObserver can report the same viewport.
        setViewTop(top); setViewHeight(height);
    }
    // The list follows new rows only while the reader is at the end: where the last scroll left the list (the list opens
    // there), not where content that grew since puts it.
    // Away from the end, the browser's scroll anchoring keeps what the reader sees in place when anything above it changes
    // size: a row drawn over its estimate in the spacer, a row measured, an earlier turn's rows arriving, a late face or voice
    // control. It moves the list by exactly how far the visible row moved and, unlike a script setting scrollTop, carries a
    // wheel's or touchpad's glide on instead of stopping it, so nothing here writes scrollTop while the reader reads above.
    //
    // The row at the top of the view (anchorRow), for the drawn window when rows are inserted above it, is read after the
    // browser has anchored, and the viewport with it, so the next drawing (a measuring pass, before any scroll event) keeps
    // the window there. The browser does not anchor a list scrolled to its very top: there the list keeps the row itself.
    React.useLayoutEffect(function () {
        const box = scroller.current, previous = anchorRow.current;
        if (!box) return;
        if (previous?.top != null && previous.entries !== entries && box.scrollTop === 0 && !following.current) {
            const node = nodes.current.get(entries.findIndex(entry => entry.key === previous.key));
            if (node) box.scrollTop = node.offsetTop - previous.top;
        }
        const first = stageViews.backlogRows.galBacklogWindow(offsets, box.scrollTop, box.clientHeight, 0).start;
        anchorRow.current = { entries, key: entries[first]?.key, offset: offsets[first] || 0, top: nodes.current.get(first)?.offsetTop };
        drawn.current = { entries, start: range.start, end: range.end };
        readViewport();
    });
    React.useLayoutEffect(function () {
        const box = scroller.current;
        if (!box) return;
        if (pendingEnd.current) { pendingEnd.current = false; box.scrollTop = box.scrollHeight; keepPlace(box); readViewport(); }
        const atEnd = following.current;
        let changed = false;
        for (let i = range.start; i < range.end; i++) {
            const node = nodes.current.get(i), next = nodes.current.get(i + 1);
            if (!node) continue;
            // Layout units (a docked stage is only scaled, createModStageDock): only the last row needs getComputedStyle / getBoundingClientRect.
            let height;
            if (next) {
                height = next.offsetTop - node.offsetTop;
            } else {
                const style = getComputedStyle(node);
                const last = node.getBoundingClientRect(), k = last.width > 0 && Math.abs(last.width - node.offsetWidth) >= 1 ? node.offsetWidth / last.width : 1;
                height = last.height * k + (parseFloat(style.marginBottom) || 0);
            }
            const previous = heights.current.get(entries[i].key) || (entries[i].type === "turn" ? 54 : 100);
            // offsetTop rounds each edge separately: a spacer shift can change their difference by one pixel without resizing
            // the row. Do not feed that jitter back into the window (it would redraw it back and forth).
            if (height > 0 && Math.abs(height - previous) > 1) { heights.current.set(entries[i].key, height); changed = true; }
        }
        if (changed) {
            heightsVersion.current++;
            // The spacers take the measured heights; at the end the list then lands on the end again.
            if (atEnd) pendingEnd.current = true;
            redraw(n => n + 1);
        } else if (atEnd && !isAtEnd(box)) {
            // a new row (or one grown) at the end, read where the reader follows it
            box.scrollTop = box.scrollHeight; keepPlace(box); readViewport();
        } else if (pendingFocus.current != null) {
            const node = nodes.current.get(pendingFocus.current.index);
            if (node) {
                const focus = pendingFocus.current, buttons = node.querySelectorAll('button:not([disabled])');
                const target = focus.last ? buttons[buttons.length - 1] || node : focus.controlOnly ? buttons[0] || node : node;
                target.focus({ preventScroll: true }); pendingFocus.current = null;
            }
        }
    });
    // the band is one plate behind its rows, from the start row's top to the end row's bottom
    // (rows outside the rendered window use their measured / estimated offsets), so the turn gaps inside it stay filled.
    React.useLayoutEffect(function () {
        const plate = bandRef.current;
        if (!plate) return;
        const first = clip.range ? band.findIndex(Boolean) : -1, last = first < 0 ? -1 : band.findLastIndex(Boolean);
        if (first < 0) { plate.hidden = true; return; }
        const pad = parseFloat(getComputedStyle(plate.parentNode).paddingTop) || 0;
        const start = nodes.current.get(first), end = nodes.current.get(last);
        const top = start ? start.offsetTop : pad + offsets[first];
        const bottom = end ? end.offsetTop + end.offsetHeight : pad + offsets[last + 1];
        plate.hidden = false;
        plate.style.top = top + "px";
        plate.style.height = Math.max(0, bottom - top) + "px";
    });
    React.useEffect(function () {
        const box = scroller.current;
        if (!box || typeof ResizeObserver !== "function") return;
        let width = box.clientWidth, frame = 0, active=true;
        const observer = new ResizeObserver(function () {
            if(!active||disposed)return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(function () {
                if(!active||disposed)return;
                if (width !== box.clientWidth) { width = box.clientWidth; heights.current.clear(); heightsVersion.current++; }
                // a drawn row that changed size (a face or a late voice control) is measured again, so the rows above the
                // reader keep their place and the end stays followed
                readViewport(); redraw(n => n + 1);
            });
        });
        observer.observe(box);
        nodes.current.forEach(node => observer.observe(node));
        return () => { active=false;cancelAnimationFrame(frame); observer.disconnect(); };
    }, [range.start, range.end]);
    function onListKey(event) {
        if (event.key !== "Tab") return;
        const box = scroller.current, active = document.activeElement;
        const items = Array.from(box.querySelectorAll('[tabindex="0"], button:not([disabled])'));
        if (active !== (event.shiftKey ? items[0] : items[items.length - 1])) return;
        const step = event.shiftKey ? -1 : 1;
        let index = event.shiftKey ? range.start - 1 : range.end;
        while (index >= 0 && index < entries.length && !(entries[index].type === "page")) index += step;
        if (index < 0 || index >= entries.length) return;
        event.preventDefault(); event.stopPropagation();
        pendingFocus.current = { index, last: event.shiftKey, controlOnly: false };
        box.scrollTop = offsets[index];
        readViewport();
    }
    // Opens with the current page (the last row) at the bottom, keyboard scrolling ready.
    React.useLayoutEffect(function () {
        const box = scroller.current;
        if (!box) return;
        // The current page is the last row; pin to the end (the measuring pass keeps the end pinned).
        box.scrollTop = box.scrollHeight;
        keepPlace(box);
        box.focus({ preventScroll: true });
        readViewport();
    }, []);
    // Wheel down past the end closes (galgame convention); a gesture still scrolling does not.
    function onWheel(event) {
        event.stopPropagation();
        const box = scroller.current;
        // positive LINE/PAGE and small trackpad deltas count at the end too.
        if (!box || !Number.isFinite(event.deltaY) || event.deltaY <= 0) return;
        const now = Date.now();
        const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
        if (atEnd && now - movedAt.current > 220 && now - openedAt.current > 300) props.onClose();
    }
    const player = voicePlayer.get();
    // in export mode a row click picks instead of jumping — a mouse click is a new start,
    // Shift-click / a touch tap stretches the band to it; outside it Shift-click (or a long press) starts the mode.
    function pick(pos, event) {
        if (press.current.fired) { press.current.fired = false; return true; }
        if (!pos || !clip.on && !event.shiftKey) return false;
        const touch = press.current.type === "touch" || press.current.type === "pen";
        clip.pick(pos, clip.on && (event.shiftKey || touch));
        return true;
    }
    function pressDown(pos, event) {
        clearTimeout(press.current.timer);
        press.current = { type: event.pointerType, timer: 0, x: event.clientX, y: event.clientY, fired: false };
        if (!pos || event.pointerType === "mouse") return;
        press.current.timer = setTimeout(() => { press.current.fired = true; clip.pick(pos, false); }, 450);
    }
    function pressMove(event) {
        if (press.current.timer && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) { clearTimeout(press.current.timer); press.current.timer = 0; }
    }
    function pressEnd() { clearTimeout(press.current.timer); press.current.timer = 0; }
    function bandClass(index) {
        const mark = band[index];
        return mark ? " is-clip" + (mark.start ? " is-clip-start" : "") + (mark.end ? " is-clip-end" : "") : "";
    }
    function plateArt(entry, look) {
        return looks.plates?.[stageViews.backlogRows.backlogRole(entry)] && (look === "row" || look === "rule")
            ? h("i", { key: "plate", className: "fork-gal-backlog-plate", "aria-hidden": true }) : null;
    }
    function row(entry, index) {
        const ref = node => { if (node) nodes.current.set(index, node); else nodes.current.delete(index); };
        if (entry.type === "turn") return h("div", { key: entry.key, ref, className: "fork-gal-backlog-turn" + (entry.current ? " is-current" : "") + bandClass(index), role: "separator", ...plated(entry, index, lookOf(entry)) },
            plateArt(entry, lookOf(entry)), h("span", null, lettered((globalThis.__dshTavernT?.("common.f495347d") ?? "第 ") + entry.turn + (globalThis.__dshTavernT?.("imageMain.cdf19f6c") ?? " 轮") + (entry.current ? (globalThis.__dshTavernT?.("stageBacklogView.4ad71de1") ?? " · 本轮") : ""), looks.letter?.divider && looks.plates?.divider)));
        // The player's own words; as a bubble they stand on the player's side, the right (no figure layout places the player).
        if (entry.type === "input" && lookOf(entry) === "bubble") return h("div", { key: entry.key, ref, className: "fork-gal-backlog-input is-look-bubble" + bandClass(index), "data-bl-role": "player", "data-bl-side": "right" },
            h("div", { className: "fork-gal-backlog-bubble", style: bubbleStyle("player", "right", "") },
                h("div", { className: "fork-gal-backlog-name" }, h("b", { "data-figure-ink": "4.5" }, (globalThis.__dshTavernT?.("common.5630b886") ?? "你"))), h("p", { className: "fork-gal-backlog-text" }, entry.text)));
        if (entry.type === "input") {
            // avatar.player: the player's face only when the resolver gives one for the row's name (「你」); no placeholder.
            const playerFace = looks.avatar?.player ? props.avatarOf((globalThis.__dshTavernT?.("common.5630b886") ?? "你")) || null : null;
            return h("div", { key: entry.key, ref, className: "fork-gal-backlog-input" + bandClass(index), "data-bl-role": "player", "data-bl-avatar": playerFace ? "" : undefined, ...plated(entry, index, "row") },
                plateArt(entry, "row"), playerFace ? avatarColumn(playerFace, (globalThis.__dshTavernT?.("common.5630b886") ?? "你")) : null, h("span", { className: "fork-gal-backlog-you" }, (globalThis.__dshTavernT?.("common.5630b886") ?? "你")), h("p", null, entry.text));
        }
        // one muted line per performance at its place in the
        // round (文字演出 card, item, 报幕; a check 「魔力检定 · 20 · 成功」 ahead of the round's text). The 履历 is text only: it plays
        // nothing; jumping to that page on the stage plays its performances.
        // A plaque or band (overlay looks) holds the same tag and words, centred on its own plate.
        if (entry.type === "performance") {
            const look = lookOf(entry), wrap = looks.roles[entry.role]?.wrap;
            // art.backlog.roll (C4): the skin's mark beside the generic die; the art layer shows the mark, film mode the die.
            const die = h(Icon, { key: "lead", name: "die", size: 16 });
            const lead = !entry.roll ? h("span", { key: "lead", className: "fork-gal-backlog-card-tag" }, entry.tag)
                : looks.roll ? h(React.Fragment, { key: "lead" }, die, h("i", { className: "fork-gal-backlog-roll-mark", "aria-hidden": true })) : die;
            const words = entry.roll ? entry.line(h, entry.roll) : entry.parts ? entry.parts.flatMap((part, i) => i ? [h("span", { key: i, className: "fork-gal-backlog-card-sep", "aria-hidden": true }, " / "), part] : [part]) : entry.text;
            return h("div", { key: entry.key, ref, className: "fork-gal-backlog-card fork-gal-backlog-perf is-look-" + look + (entry.roll ? " fork-gal-backlog-roll" : "") + bandClass(index),
                "data-tier": entry.roll ? entry.roll.tier : undefined, "data-perf-kind": entry.kind, "data-bl-role": entry.role, ...plated(entry, index, look) },
                plateArt(entry, look), ...(look === "row" ? [lead, h("p", { key: "p" }, words)] : [h("p", { key: "p", style: looks.roles[entry.role]?.plate }, lead, wrap ? [wrap[0], h(React.Fragment, { key: "w" }, words), wrap[1]] : words)]));
        }
        const line = entry.kind === "line", role = line ? "speech" : "narration", look = lookOf(entry);
        // use the stage/voice resolver before indexing canonical figure media.
        const speaker = line ? (bubbleCharacter(props.config, entry)?.alias || entry.alias) : "";
        // A bubble's tail points where the stage's figure layout stands its speaker; a speaker not on stage stands left.
        const side = look === "bubble" ? props.sideOf?.(speaker) || "left" : undefined;
        const color = line ? (!props.lease && speakerColors?.color(entry)) || props.colorOf(speaker) : '';
        const pendingColor = line && speakerColors?.pending(entry);
        const avatar = line ? props.avatarOf(speaker, entry.mood) : "";
        const name = line ? entry.name || props.nameOf(speaker) || entry.alias : "";
        const jump = !entry.historyOnly;
        // A narration page's handle is the narrator's (null while it is silent on this card).
        // An earlier round's voice covers the row's marked words as the stage's does (speech.cjs covered).
        const marked = textMarkRows?.get(index), voiceOf = descriptor => props.voiceOf?.(marked?.ranges.length ? {...descriptor, cover:{text:entry.text, ranges:marked.ranges, place:marked.place}} : descriptor);
        const handle = line ? entry.voice || (entry.descriptor ? voiceOf(entry.descriptor) : null)
            : entry.voice?.narration ? entry.voice : stageViews.backlogVoice.narration((entry.descriptors || []).map(voiceOf).filter(Boolean));
        // A skin whose original log has no replay control (art.voice.backlog false, stageSkinBacklog) shows none; R still replays.
        const voice = looks.voice !== false ? stageViews.backlogVoice.voice(handle, player) : null;
        const pos = clip.posOf(entry), mark = band[index];
        // A mod-declared line kind's badge (「手机」), drawn as the skin's backlog.badge says (look, place, paint; stageSkinBacklog):
        // the kind's icon (its label the accessible name) or its label. It only marks where the line was read (
        // 「只是图标变为"手机"，点击以后效果仍然是播放，而不是跳转到手机」): the row reads and plays as any line.
        const badgePlace = line && entry.lineKind && looks.badge?.show !== false ? looks.badge?.place || "name" : null;
        const kind = entry.lineKind;
        // (art.backlog.badges, §18 N26: the skin's own image for this kind, the label its accessible name)
        const drawn = badgePlace && looks.badge?.art && Object.hasOwn(looks.badge.art, kind.kind) && looks.badge.art[kind.kind];
        const badge = badgePlace ? h("span", { className: "fork-gal-backlog-badge is-badge-" + (looks.badge?.look || "pill") + (drawn ? " has-art" : kind.icon ? " has-icon" + (looks.badge?.icon === "bold" ? " is-icon-bold" : "") : ""), "data-line-kind": kind.kind,
                style: drawn ? { ...looks.badge?.style, "--bl-badge-art": "var(" + drawn + ")" } : looks.badge?.style,
                ...(kind.icon || drawn ? { role: "img", "aria-label": kind.label, title: kind.label } : null) },
            drawn ? null : kind.icon ? h("svg", { viewBox: "0 0 24 24", "aria-hidden": true, focusable: "false" }, h("path", { d: kind.icon, fill: "currentColor", fillRule: "evenodd" })) : kind.label) : null;
        const classes = "fork-gal-backlog-row is-look-" + look + (line ? " is-line" : " is-narration") + (entry.thought ? " is-thought" : "") + (jump ? " is-jump" : " is-past") + (entry.here ? " is-here" : "") + bandClass(index) + (clip.on ? " is-picking" : "");
        const go = event => { if (!pick(pos, event)) props.onJump(entry.page, entry.turn, entry.targetPara); };
        // The voice control follows the speaker's name in every look;
        // narration has no name: its narrator voice (旁白配音) stands alone in the name's place.
        const nameRow = !line ? (voice ? h("div", { className: "fork-gal-backlog-name is-narrator" }, h(VoiceButton, { voice, glyph: "speaker" })) : null) : h("div", { className: "fork-gal-backlog-name", style: { "--bl-name-em": nameEm(name) } }, looks.letter?.name ? h("b", { "data-text": name }, lettered(name, true)) : h("b", { "data-figure-ink": "4.5", "data-text": name },
                    props.nameParts ? props.nameParts(name, entry).map((text, index) => text ? h("i", { key: index, "data-np": ["lead", "rest", "given-lead", "given-rest"][index] }, text) : null) : name), voice ? h(VoiceButton, { voice, glyph: "speaker" }) : null, entry.thought ? h("span", { className: "fork-gal-backlog-tag" }, (globalThis.__dshTavernT?.("stageBacklogView.a3a3bc0c") ?? "心声")) : null, props.lease && entry.tag ? h("span", { className: "fork-gal-backlog-tag" }, entry.tag) : null, badgePlace === "name" ? badge : null);
        const wrap = looks.roles[role]?.wrap;
        const text = h("p", { className: "fork-gal-backlog-text" }, badgePlace === "text" ? badge : null, look === "band" && wrap ? [wrap[0], markedText(index, entry.text), wrap[1]] : props.quote && line && look === "row" ? markedText(index, entry.text, galQuoted(entry.text, entry.pending)) : markedText(index, entry.text), entry.pending ? h("span", { className: "fork-gal-typing", "aria-label": (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成") }, h("i"), h("i"), h("i")) : null);
        const face = h("div", { className: "fork-gal-backlog-face" },
            line && avatar && look === "row" ? h(PackImage, { identity:avatar.identity, src: avatar.src, crop: avatar.crop, avatar:avatar.avatar, alt: "" }) : null);
        const column = line && look === "row" && looks.avatar ? avatarColumn(avatar, name) : null;
        return h("div", { key: entry.key, ref, className: classes, "data-bl-role": role, "data-bl-side": side, "data-bl-avatar": column ? "" : undefined, ...plated(entry, index, look, { "--row-color": color || undefined, visibility: pendingColor ? 'hidden' : undefined }),
            role: jump ? "button" : undefined, tabIndex: jump ? 0 : undefined, title: clip.on ? undefined : jump ? (entry.here ? (globalThis.__dshTavernT?.("stageBacklogView.1ea25153") ?? "当前这一页（点击回到舞台）") : (globalThis.__dshTavernT?.("stageBacklogView.ff9ba54c") ?? "回到这一页")) : undefined,
            "aria-current": entry.here ? "true" : undefined, "aria-selected": clip.on ? Boolean(mark) : undefined, "data-fork-stage-turn": entry.turn, "data-fork-stage-para": entry.para, "data-clip-para": pos?.para, "data-line-kind": entry.lineKind?.kind,
            onClick: jump ? go : undefined,
            onPointerDown: event => pressDown(pos, event), onPointerMove: pressMove, onPointerUp: pressEnd, onPointerCancel: pressEnd,
            onKeyDown: jump ? event => { if (event.target !== event.currentTarget) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); press.current.type = "key"; go(event); } } : undefined },
            plateArt(entry, look),
            mark && mark.start ? clip.handle(h, clip, "from", scroller) : null,
            mark && mark.end ? clip.handle(h, clip, "to", scroller) : null,
            // bubble: the plate with its tail, the name and its voice at the head on the tail's side; band: the words
            // centred on the plate.
            look === "bubble" ? h("div", { className: "fork-gal-backlog-bubble", style: bubbleStyle(role, side, color) }, nameRow, face, text)
            : look === "band" ? h("div", { className: "fork-gal-backlog-band", style: looks.roles[role].plate }, text)
            // art.nameplate.initials: the name in the box plate's parts (galNameParts via props.nameParts).
            : [column, h(React.Fragment, { key: "face" }, face), h("div", { key: "body", className: "fork-gal-backlog-body" }, nameRow, text)]);
    }
    return h("div", { "data-leaving": props.leaving || undefined, inert: props.leaving || undefined, className: "fork-gal-backlog" + (props.quote ? " is-quoted" : "") + (clip.on ? " is-clipping" : "") + (clip.on || clip.job ? " has-clip-bar" : ""), role: "dialog", "aria-modal": "true", "aria-label": (globalThis.__dshTavernT?.("common.9d53d63b") ?? "履历"),
        "data-bl-layout": looks.layout, "data-bl-lease": props.lease ? "" : undefined, "data-bl-anchor": looks.anchor || undefined, "data-bl-close": looks.close, "data-bl-metrics": looks.metrics || undefined, style: looks.style,
        onClick: event => event.stopPropagation(),
        // A touch long press is the export start, not a close; in export mode right click (and Esc, clip-export.js) leave the mode first.
        onContextMenu: event => { event.preventDefault(); event.stopPropagation(); if (press.current.type === "touch" || press.current.type === "pen") return; if (clip.on) clip.close(); else props.onClose(); },
        // In export mode the wheel only scrolls (a drag to the end must not close the sheet).
        onWheel: clip.on ? event => event.stopPropagation() : onWheel },
        // art.backlog.decor: the skin's still or looping pictures over the sheet (theme.css 「art backlog decor」 draws them wide only).
        looks.decor ? h("div", { className: "fork-gal-backlog-decor", "data-fk-layer": "", "aria-hidden": true }, looks.decor.map((item, index) => h("i", { key: index, "data-motion": item.motion || undefined, "data-turn": item.turn || undefined,
            style: Object.fromEntries(["img", "x", "y", "w", "h", "period", "delay"].map(key => ["--bd-" + key, "var(--art-bl-decor-" + index + "-" + key + ")"])) }))) : null,
        // art.backlog.turn: the current turn's number on the sheet (a folio); the digits' count sizes a long number down (theme.css 「art backlog turn」).
        props.turn && !props.lease ? h("p", { className: "fork-gal-backlog-folio", style: { "--bl-turn-digits": String(props.turn).length } },
            h("span", null, (globalThis.__dshTavernT?.("common.f495347d") ?? "第 ")), String(props.turn), h("span", null, (globalThis.__dshTavernT?.("imageMain.cdf19f6c") ?? " 轮"))) : null,
        // How to use it lives in a ? tip next to the title, not in a permanent hint line.
        h("div", { className: "fork-gal-backlog-head" },
            // The overlay layout has no title row: the name stays the dialog's label, the ? tip goes with the row.
            looks.layout === "overlay" ? null : h("div", { className: "fork-gal-backlog-title" }, h("i", { className: "fork-gal-backlog-gem", "aria-hidden": true }), h("b", null, (globalThis.__dshTavernT?.("common.9d53d63b") ?? "履历")),
                h(HelpTip, { label: (globalThis.__dshTavernT?.("stageBacklogView.165dd0ec") ?? "履历操作说明") }, h("span", null, (globalThis.__dshTavernT?.("stageBacklogView.9a583be3") ?? "点击本轮的句子回到那一页")), h("span", null, (globalThis.__dshTavernT?.("stageBacklogView.5200b3f1") ?? "滚轮向下到底、右键或 Esc 关闭")))),
            // Close: part of the sheet's title row, at the column's right end in the title's ink — the only
            // visible close; Esc / right click / wheel past the end close too.
            // the export mode's entry, beside the close.
            // The overlay draws only the original's ×: there the export mode starts from a row (Shift-click,
            // long press), as in every layout.
            clip.Bar && looks.layout !== "overlay" ? h("button", { type: "button", className: "fork-gal-backlog-clip" + (clip.on ? " is-on" : ""), title: (globalThis.__dshTavernT?.("common.009cb610") ?? "导出片段"), "aria-label": (globalThis.__dshTavernT?.("common.009cb610") ?? "导出片段"), "aria-pressed": clip.on,
                onClick: () => clip.on ? clip.close() : clip.open(props.turn) }, h(Icon, { name: "clip", size: 18 })) : null,
            // The game's hidden information (roles, private choices) stays in the title row's round-button group, left of the export clip.
            review ? h("button", { type: "button", className: "fork-gal-backlog-hidden-info", "aria-pressed": showReview,
                title: (globalThis.__dshTavernT?.("stageBacklogView.hiddenInfo") ?? "隐藏信息"), "aria-label": (globalThis.__dshTavernT?.("stageBacklogView.hiddenInfo") ?? "隐藏信息"),
                onClick: () => setHiddenReview(showReview ? review.key : null) },
                h("svg", { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: "false" },
                    h("path", { d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" }), h("circle", { cx: 12, cy: 12, r: 2.8 }),
                    showReview ? null : h("path", { d: "M4 4l16 16" }))) : null,
            h("button", { type: "button", className: "fork-gal-backlog-close", title: (globalThis.__dshTavernT?.("stageBacklogView.bd04e365") ?? "关闭履历"), "aria-label": (globalThis.__dshTavernT?.("stageBacklogView.bd04e365") ?? "关闭履历"), onClick: props.onClose },
                h("svg", { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", "aria-hidden": true, focusable: "false" }, h("path", { d: "M7 7l10 10M17 7L7 17" }))),
            // Paging state of the earlier turns, over the top edge of the list (it never shifts the rows).
            older === "loading" ? h("div", { className: "fork-gal-backlog-older" }, h(Spinner, { label: (globalThis.__dshTavernT?.("stageBacklogView.e155955c") ?? "正在读取更早的轮次") })) : null,
            older === "failed" ? h("div", { className: "fork-gal-backlog-older" },
                h("span", null, (globalThis.__dshTavernT?.("stageBacklogView.22434c8a") ?? "⚠ 更早的轮次没有读取到")),
                h("button", { type: "button", className: "fork-gal-backlog-older-retry", onClick: event => { event.stopPropagation(); loadOlder(); } }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))) : null),
        h("div", { className: "fork-gal-backlog-list", ref: listRef, tabIndex: 0, "aria-label": (globalThis.__dshTavernT?.("stageBacklogView.2c4fc178") ?? "已读内容"),
            onKeyDown: onListKey, onScroll: () => { movedAt.current = Date.now(); keepPlace(scroller.current); readViewport(); } },
            h("div", { className: "fork-gal-backlog-col" },
                h("div", { ref: bandRef, className: "fork-clip-band", "aria-hidden": true, hidden: true }),
                h("div", { className: "fork-gal-backlog-spacer", "aria-hidden": true, style: { height: offsets[range.start], overflowAnchor: "none" } }),
                entries.length ? visibleEntries.map((entry, index) => row(entry, range.start + index)) : h("p", { className: "fork-gal-backlog-empty" }, (globalThis.__dshTavernT?.("stageBacklogView.1bcaeca2") ?? "还没有可以回看的内容")),
                h("div", { className: "fork-gal-backlog-spacer", "aria-hidden": true, style: { height: offsets[entries.length] - offsets[range.end], overflowAnchor: "none" } }))),
        h("i", { ref: barRef, className: "fork-gal-backlog-bar", "aria-hidden": true,
            onPointerDown: startBarDrag, onPointerMove: moveBarDrag, onPointerUp: endBarDrag,
            onPointerCancel: endBarDrag, onLostPointerCapture: endBarDrag }, h("b")),
        h("div", { className: "fork-gal-backlog-latest" },
            h(JumpLatest, { skin: "stage", away: latest.away, onJump: latest.jump, focusAfter: () => scroller.current && scroller.current.focus({ preventScroll: true }) })),
        clip.Bar ? h(clip.Bar, { clip, sessionId: props.sessionId }) : null);
}

return {Backlog:GalBacklog,dispose(){
    if(disposed)return;disposed=true;const errors=[];
    try{stopDirectionSignalWatch();}catch(error){errors.push(error);}
    try{stopHistorySignalFallback?.();}catch(error){errors.push(error);}
    epochListeners.clear();
    invalidateCachedDirections(false);for(const sub of inFlightSubscribers)detachSubscriberTickets(sub);inFlightSubscribers.clear();activeMountGuards.clear();sealedDirectionScope=null;
    for(const cleanup of [...cleanups]){try{cleanup();}catch(error){errors.push(error);}}
    for(const [map,cancel] of [[timers,hostClearTimeout],[frames,hostCancelFrame]]){for(const id of map.keys()){try{cancel(id);}catch(error){errors.push(error);}}map.clear();}
    if(errors.length)throw new AggregateError(errors,'Backlog view cleanup failed');
}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageBacklogView};
