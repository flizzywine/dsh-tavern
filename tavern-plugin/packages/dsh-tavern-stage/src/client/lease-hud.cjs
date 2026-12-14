'use strict';
// Stage lease HUD (舞台借用): the region between the top bar and the text box where a gameMode view's
// stage.hud(props) draws its own controls while it leases the stage. The engine only places, scopes and guards it:
// it is a child of the stage (so it inherits the skin theme scope and styles with --gal-ui-* tokens only), the
// region itself is see-through to the pointer (themes.css .fork-gal-lease-hud) and the card's controls opt back in.
// A throwing hud is caught by the host's plugin boundary (Boundary, props {owner, fallback}); the stage keeps going.
// lease: {owner, hud, props} - the whole, in-memory lease snapshot; rows: [{name, face, still, color}] - the lease's names, face
// being the portraits pipeline's face ({identity, src, crop, avatar}) for a resolved figure, absent otherwise, still its whole
// static picture ({packId, hash, head: {x, top, chin}} in fractions of the picture) when it has one, and color
// the figure's image colour (imageColor, else autoColor: the one every consumer reads), absent without a figure.
// playSound(url): a sound effect of the card's own (an assetUrl), played as the stage's SE: its volume and mute.
// searchFigures(query) → [{figure, name, alias, pack, face}]: the library figures a lease can lend whose name or alias contains
// the query (RPC searchStageFigures); FigureInput suggests them as the player types a name.
// Choices: the stage's choice menu (choices.cjs BorrowChoices), the player's own line (StageLeaseInput) draws in it.
function createStageLeaseHud({React, ReactDOM, Boundary, PackImage, playSound, searchFigures, Choices}) {
let facesContext;
// Created on first use: non-UI consumers load the bundle without React's component runtime.
function faces() { return facesContext ||= React.createContext(null); }
// A name with no figure still needs to be told apart at a glance: it gets a colour of its own, stable for the name (a hue
// from the name's characters), where a figure has its image colour.
function leaseNameColor(name) {
    let hash = 2166136261;
    for (const char of String(name || '')) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return 'hsl(' + ((hash >>> 0) % 360) + ' 42% 46%)';
}
// The card's avatar: a resolved figure's portrait, else a stand-in silhouette on a disc of the name's colour.
function Avatar({name, size}) {
    const h = React.createElement, px = size || 32;
    const row = React.useContext(faces())?.get(name), face = row?.face;
    const style = {width: px + 'px', height: px + 'px'};
    if (face?.src) return h('span', {className: 'fork-gal-lease-avatar', style, 'aria-hidden': true},
        h(PackImage, {identity: face.identity, src: face.src, crop: face.crop, avatar: face.avatar, className: 'fork-gal-lease-avatar-img', alt: ''}));
    return h('span', {className: 'fork-gal-lease-avatar is-placeholder', style: {...style, '--face-color': row?.color || leaseNameColor(name)}, 'aria-hidden': true},
        h('svg', {viewBox: '0 0 64 64', className: 'fork-gal-lease-avatar-silhouette'},
            h('circle', {cx: 32, cy: 25, r: 12}), h('path', {d: 'M9 64c0-15 10-24 23-24s23 9 23 24z'})));
}
// displayed: null or {lineId, speaker: string|null}, the text box's visible line (including backward navigation).
// read remains the monotonic read high-water mark for pacing; it is not the visible speaker.
// standing: how many figures the stage draws now; while one stands the seats' arc opens its middle (themes.css).
// A wheel over a card panel that scrolls (a sheet, a result list) is that panel's, at its top or end too: it never reaches
// the stage's wheel gestures (up opens the log, down turns a page), like the stage's own scrolling overlays.
function leaseScrollOwner(target, layer) {
    for (let node = target; node && node !== layer; node = node.parentElement) {
        const overflow = node.ownerDocument.defaultView.getComputedStyle(node).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node;
    }
    return null;
}
function StageLeaseHud({lease, rows, device, read, displayed, standing}) {
    const h = React.createElement;
    const map = React.useMemo(() => new Map((rows || []).map(row => [row.name, {face: row.face, still: row.still, color: row.color || leaseNameColor(row.name)}])), [rows]);
    if (!lease?.hud) return null;
    return h('div', {className: 'fork-gal-lease-hud', 'data-device': device, 'data-standing': standing ? '' : undefined,
        onWheel: event => { if (leaseScrollOwner(event.target, event.currentTarget)) event.stopPropagation(); }},
        h(faces().Provider, {value: map},
            h(Boundary, {key: lease.owner, owner: lease.owner, fallback: h('p', {className: 'fork-gal-lease-hud-error', role: 'status'}, (globalThis.__dshTavernT?.("stageLeaseHud.d28d2b0d") ?? "玩法面板出错了，舞台仍可继续"))},
                h(lease.hud, {...lease.props, read, displayed, device, Avatar, Seats, playSound, FigureInput, FigureFace, FigurePortrait}))));
}
// A name's figure as a picture, not a face: its whole static 差分 (the library thumbnail of the still, 1024 px) laid in a box
// the card sizes and clips (a tarot card, a dossier): the head's top at `top` of the box (fraction, default .14), the head
// `head` of the box's height tall (default .2), centred on the head. Pure CSS from the head box, no measuring. A name with
// no picture draws `fallback` (the card's own stand-in), or nothing.
function FigurePortrait({name, className, top = .14, head = .2, fallback = null}) {
    const h = React.createElement;
    const still = React.useContext(faces())?.get(name)?.still;
    const [failed, setFailed] = React.useState('');
    const src = still?.hash ? '/api/dsh-asset-library/v2/thumbnail?v=2&size=1024&packId=' + encodeURIComponent(still.packId) + '&hash=' + encodeURIComponent(still.hash) : '';
    if (!src || failed === src) return fallback;
    const tall = Math.max(.02, still.head.chin - still.head.top);
    const height = head / tall;
    return h('span', {className: 'fork-gal-lease-portrait' + (className ? ' ' + className : ''), 'aria-hidden': true},
        h('img', {src, alt: '', draggable: false, decoding: 'async', onError: () => setFailed(src),
            style: {height: height * 100 + '%', top: (top - still.head.top * height) * 100 + '%', transform: 'translateX(' + (-still.head.x * 100) + '%)'}}));
}
// A searched figure's face (searchFigures face {src, crop}), as Avatar draws one; without a face, the name's silhouette.
function FigureFace({face, name, size}) {
    const h = React.createElement, px = size || 32, style = {width: px + 'px', height: px + 'px'};
    if (!face?.src) return h(Avatar, {name, size});
    return h('span', {className: 'fork-gal-lease-avatar', style, 'aria-hidden': true},
        h(PackImage, {identity: face.src, src: face.src, crop: face.crop, className: 'fork-gal-lease-avatar-img', alt: ''}));
}
// 人物联想: a name box that, as the player types, lists the library figures whose name or alias contains the text (face,
// name, the alias that matched, pack). ↑↓ move, Enter or a click picks one: onPick({name, figure, face}) - the card binds
// that figure to the name (scene.figures), no lookup by name. Typing (onChange(text)) is a plain name: one the library does
// not have stays as typed. Esc closes the list. The list is drawn in the HUD layer, so the card's scrolling panel never clips it.
// props: value, onChange, onPick, and the input's own className, placeholder, maxLength, aria-label, disabled.
const FIGURE_SEARCH_DELAY = 120;
function FigureInput({value, onChange, onPick, className, placeholder, maxLength, disabled, ...rest}) {
    const h = React.createElement;
    const field = React.useRef(null), listId = React.useId();
    const [open, setOpen] = React.useState(false), [results, setResults] = React.useState([]), [active, setActive] = React.useState(0);
    const [box, setBox] = React.useState(null);
    const query = String(value || '').trim();
    React.useEffect(() => {
        if (!open || !query) { setResults([]); return; }
        let live = true;
        const timer = setTimeout(() => {
            Promise.resolve(searchFigures(query)).then(found => { if (live) { setResults(found || []); setActive(0); } }, () => { if (live) setResults([]); });
        }, FIGURE_SEARCH_DELAY);
        return () => { live = false; clearTimeout(timer); };
    }, [open, query]);
    const shown = open && results.length > 0;
    // where the list goes: under the box, in the HUD layer's own coordinates
    React.useLayoutEffect(() => {
        if (!shown || !field.current) { setBox(null); return; }
        const layer = field.current.closest('.fork-gal-lease-hud');
        if (!layer) { setBox(null); return; }
        const place = () => {
            const at = field.current.getBoundingClientRect(), base = layer.getBoundingClientRect();
            const below = base.bottom - at.bottom, up = below < 220 && at.top - base.top > below;
            setBox({layer, left: at.left - base.left, width: Math.max(at.width, 220), ...(up ? {bottom: base.bottom - at.top + 4} : {top: at.bottom - base.top + 4})});
        };
        place();
        const scroller = field.current.closest('[class*="scroll"]') || window;
        scroller.addEventListener('scroll', place, {passive: true});
        window.addEventListener('resize', place);
        return () => { scroller.removeEventListener('scroll', place); window.removeEventListener('resize', place); };
    }, [shown, results]);
    const pick = item => {
        setOpen(false);
        onPick?.({name: item.name, figure: item.figure, face: item.face});
    };
    const onKeyDown = event => {
        if (!shown) { if (event.key === 'ArrowDown' && query) { setOpen(true); event.preventDefault(); event.stopPropagation(); } return; }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive(index => (index + step + results.length) % results.length);
        } else if (event.key === 'Enter') pick(results[Math.min(active, results.length - 1)]);
        else if (event.key === 'Escape') setOpen(false);
        else return;
        event.preventDefault(); event.stopPropagation();
    };
    const list = shown && box ? h('ul', {id: listId, role: 'listbox', className: 'fork-gal-figure-list', 'aria-label': (globalThis.__dshTavernT?.("stageLeaseHud.cc638808") ?? "素材库里的人物"),
        style: {left: box.left + 'px', width: box.width + 'px', top: box.top != null ? box.top + 'px' : undefined, bottom: box.bottom != null ? box.bottom + 'px' : undefined},
        onMouseDown: event => event.preventDefault()},
        results.map((item, index) => h('li', {key: item.figure.packId + '/' + item.figure.figureId, id: listId + '-' + index, role: 'option',
            'aria-selected': index === active, className: 'fork-gal-figure-option', onMouseEnter: () => setActive(index), onClick: () => pick(item)},
            h(FigureFace, {face: item.face, name: item.name, size: 30}),
            h('span', {className: 'fork-gal-figure-text'},
                h('b', null, item.name, item.alias ? h('small', null, '（' + item.alias + '）') : null),
                h('span', null, item.pack || ''))))) : null;
    return h(React.Fragment, null,
        h('input', {...rest, ref: field, type: 'text', className, placeholder, maxLength, disabled, value: value || '', autoComplete: 'off',
            role: 'combobox', 'aria-expanded': shown, 'aria-controls': shown ? listId : undefined, 'aria-autocomplete': 'list',
            'aria-activedescendant': shown ? listId + '-' + Math.min(active, results.length - 1) : undefined,
            onChange: event => { setOpen(true); onChange?.(event.target.value); },
            onFocus: () => setOpen(true), onBlur: () => setOpen(false), onKeyDown}),
        list && ReactDOM?.createPortal ? ReactDOM.createPortal(list, box.layer) : null);
}
// The seats of a multi-player game (座位): one medallion per player - the avatar in a ring of the figure's image colour,
// the seat number, the name - laid on an arc across the top (layout 'arc') or in rows (phones, layout 'rows'). The card
// gives the state; the stage draws it in the skin's tokens. A pickable or clickable seat is a button (onPick(key, element)); the others are not.
// seats: [{key, name, number?, caption?, self?, out?, speaking?, next?, picked?, pickable?, clickable?, dim?, tally?}]
// (pickable: a target of the action now, lit; clickable: a button all the same, e.g. to open the card's notes on it)
// frame?: {tint, base?, width?, height?} images (the card's ring art, its ring centred on the avatar; width and height in
// avatars, default 1.5): tint is a grey shape coloured with the seat's colour (its shading kept), base is drawn over it
// unchanged (gold rims, gems). decorate?(seat): the card's own marks inside the medallion.
// size: the avatar's px (default 72; 44 on a phone).
const WING = .27;
function Seats({seats, layout, size, frame, decorate, onPick, label}) {
    const h = React.createElement, colors = React.useContext(faces());
    const rows = layout === 'rows', px = size || (rows ? 44 : 72), n = seats.length;
    const perRow = rows ? Math.ceil(n / 2) : n;
    return h('ol', {className: 'fork-gal-seats' + (rows ? ' is-rows' : ' is-arc'), 'aria-label': label || (globalThis.__dshTavernT?.("stageLeaseHud.d3b8067d") ?? "座位"), style: {'--seat-px': px + 'px', '--seat-per-row': perRow, '--seat-frame-w': frame?.width || 1.5, '--seat-frame-h': frame?.height || 1.5}},
        seats.map((seat, index) => {
            const row = rows ? Math.floor(index / perRow) : 0, col = rows ? index % perRow : index;
            const inRow = rows ? (row ? n - perRow : perRow) : n;
            const u = inRow > 1 ? col / (inRow - 1) : .5;
            // While a figure stands (the HUD's data-standing) the arc opens its middle: the seats go to two wings down the sides,
            // the first half on the left from the outer foot up to the inner top, the rest mirrored on the right.
            // Rows (a phone) shrink into two thin columns down the screen's edges, clear of a centred face (themes.css).
            const left = Math.ceil(n / 2), wing = index < left, j = wing ? index : index - left, inWing = wing ? left : n - left;
            const w = inWing > 1 ? j / (inWing - 1) : .5, wingU = wing ? w * WING : 1 - WING + w * WING, wingLift = wing ? 1 - w : w;
            const color = colors?.get(seat.name)?.color || leaseNameColor(seat.name);
            const state = seat.out ? 'out' : seat.speaking ? 'speaking' : seat.next ? 'next' : '';
            const flag = seat.speaking ? (globalThis.__dshTavernT?.("stageLeaseHud.8f37f484") ?? "发言中") : seat.next ? (globalThis.__dshTavernT?.("stageLeaseHud.bbc6c318") ?? "下一位") : '';
            const body = [
                h('span', {key: 'medal', className: 'fork-gal-seat-medal'},
                    frame?.tint ? h('span', {className: 'fork-gal-seat-tint', 'aria-hidden': true, style: {'--seat-tint': 'url("' + frame.tint + '")'}}) : null,
                    h(Avatar, {name: seat.name, size: px}),
                    frame?.base ? h('img', {className: 'fork-gal-seat-base', src: frame.base, alt: '', draggable: false}) : null,
                    seat.number != null ? h('span', {className: 'fork-gal-seat-no', 'aria-hidden': true}, seat.number) : null,
                    decorate ? decorate(seat) : null),
                h('span', {key: 'name', className: 'fork-gal-seat-name'}, seat.caption || seat.name),
                flag ? h('span', {key: 'flag', className: 'fork-gal-seat-flag'}, flag) : null,
                seat.tally ? h('span', {key: 'tally', className: 'fork-gal-seat-tally', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseHud.b6c90b7c", { p0: seat.tally }) : (seat.tally + ' 票'))}, Array.from({length: Math.min(seat.tally, 9)}, (_, i) => h('i', {key: i}))) : null,
            ];
            const name = (seat.number != null ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseHud.5ae79585", { p0: seat.number }) : (seat.number + '号 ')) : '') + seat.name + (seat.out ? (globalThis.__dshTavernT?.("stageLeaseHud.bf34608e") ?? "，已出局") : '') + (flag ? '，' + flag : '') + (seat.tally ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseHud.97b7a9f2", { p0: seat.tally }) : ('，' + seat.tally + ' 票')) : '');
            return h('li', {key: seat.key, className: 'fork-gal-seat', 'data-state': state || undefined, 'data-picked': seat.picked ? '' : undefined,
                'data-pickable': seat.pickable ? '' : undefined, 'data-dim': seat.dim ? '' : undefined, 'data-self': seat.self ? '' : undefined, 'data-seat': seat.key,
                style: {'--seat-color': color, '--seat-u': u, '--seat-lift': (2 * u - 1) ** 2, '--seat-row': row, '--seat-j': j, '--seat-side': wing ? 0 : 1, '--seat-wing-u': wingU, '--seat-wing-lift': wingLift}},
                (seat.pickable || seat.clickable) && onPick
                    ? h('button', {type: 'button', className: 'fork-gal-seat-button', 'aria-pressed': Boolean(seat.picked), 'aria-label': name, onClick: event => { event.stopPropagation(); onPick(seat.key, event.currentTarget); }}, body)
                    : h('div', {className: 'fork-gal-seat-button', role: 'img', 'aria-label': name}, body));
        }));
}
// The player's own line (scene.input, lease-scene.cjs) is the stage's choice menu (choices.cjs BorrowChoices, the look of
// every story's 自由输入): the card's actions are its rows, the line its last row - the field already open - over the text
// box, which keeps the line read last in view. A draft seeded with input.value, replaced when the card gives another key or
// value (a seat picked writes 「投给 3 号」); Enter or the send control sends it. While the card answers (a promise) the
// menu waits.
function leaseInputKey(input) { return JSON.stringify([input.key ?? '', String(input.value ?? '')]); }
// The typed draft, one per session: {key, text} for the input key it was typed into. It lives here, not in the menu, so the
// menu may come and go (the reading panel, a jump back in 履历) and the words wait for it; a draft for another key is not
// shown. It goes when sent (onSubmit not answering false).
const drafts = new Map(), draftWatchers = new Set();
function writeDraft(session, entry) {
    if (entry) drafts.set(session, entry); else if (drafts.has(session)) drafts.delete(session); else return;
    draftWatchers.forEach(fn => fn());
}
const watchDrafts = fn => { draftWatchers.add(fn); return () => draftWatchers.delete(fn); };
function StageLeaseInput({input, session}) {
    const h = React.createElement, key = leaseInputKey(input);
    const draft = React.useSyncExternalStore(watchDrafts, () => drafts.get(session));
    const text = draft?.key === key ? draft.text : String(input.value ?? '');
    const [pending, setPending] = React.useState(false);
    // one answer at a time: a synchronous lock, so two activations in one frame (Enter twice, a row and the send) submit once
    const running = React.useRef(false);
    const run = async fn => {
        if (running.current) return;
        running.current = true; setPending(true);
        try { await fn(); } finally { running.current = false; setPending(false); }
    };
    const actions = input.actions || [];
    // an action is handed the words written so far (a skill armed for the line may add to them)
    return h(Choices, {lease: true, pending,
        choices: actions.map(action => ({id: action.id, label: action.label, icon: action.icon, pressed: action.pressed})),
        onPick: id => void run(() => actions.find(action => action.id === id).onSelect(text)),
        field: {text, placeholder: input.placeholder, sendLabel: input.submitLabel, className: input.className,
            onChange: value => writeDraft(session, {key, text: value}),
            onSend: () => void run(async () => { if (await input.onSubmit(text) !== false && drafts.get(session)?.key === key) writeDraft(session, null); })}});
}return {StageLeaseHud, Avatar, Seats, StageLeaseInput, leaseInputKey, leaseNameColor, FigureInput, FigureFace, FigurePortrait};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageLeaseHud};
