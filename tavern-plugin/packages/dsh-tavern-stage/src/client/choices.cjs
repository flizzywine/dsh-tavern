const stageCandidateTabs = typeof candidateTabs !== "undefined" ? candidateTabs : typeof require === "function" ? require("../../../dsh-presentation-protocol/src/candidate-tabs.cjs") : null;
function createStageChoices({React:react,ReactDOM,window,document,layout,playEvents,sounds:forkUiSfx,useSounds:useForkUiSfxControls,episode:stageWaitLinesEpisode,waitLines:STAGE_WAIT_LINES,TextArea,Icon,StageWaitStop,StageWaitLines,getComputedStyle,ResizeObserver,setTimeout:hostSetTimeout,clearTimeout:hostClearTimeout,requestAnimationFrame:hostRequestFrame,cancelAnimationFrame:hostCancelFrame}) {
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
// the galgame stage's "what next" menu.
// Included inside the play-controls feature module so it reuses the candidate pipeline
// (Candidate Generator via submitTask, the shared candidate panel) instead of a new one.
// The host schedules automatic generation on live completion. This view only generates on
// an explicit click; opening the stage never starts a second task or retries a failed one.
// "generating" only while a candidate task for this message is pending or running (status "loading"). The auto
// preference alone is not enough: the host never backfills an older reply, so auto-on with no task offers the button.
function galEndPanelState({ status, atEnd }) {
    if (!atEnd) return "hidden";
    if (status === "ready") return "ready";
    if (status === "error") return "failed";
    if (status === "loading") return "generating";
    return "off";
}
// the wait lines take turns, one every 2.4 s, cross-fading in one reserved
// slot (theme.css "stage choices"). The lines come from the pool shared with the text box (wait-lines.js).
// the end panel of one reply starts on one wait line and plays its entrance
// once. A remount of the same panel (the stage re-rendering at the end of the turn) or a state change and back must
// neither restart the cycle nor wipe the rows in again — that read as the panel blinking while its choices generate.
// `start` is the reply's cycle clock; a remount resumes the cycle where it was.
let galChoiceWait = { key: "", first: 0, start: 0 };
let galChoicesShown = "";
// Choices stored before the host fix may hold double-escaped model output ("\\u7a97…"): show real characters.
// A draft the user has not changed (still the suggestion, or still empty for 「自由输入」): closing it keeps nothing.
function galChoiceUntouched(editing) {
    return Boolean(editing) && String(editing.text || "").trim() === String(editing.initial || "").trim();
}
// the draft key of 「自由输入」; a suggestion's key is the text it sends.
const GAL_FREE = "\u0000free";
// A card page's fillInput(text, key) (status-panel.cjs): the text waits per session until the 自由输入 field of the end panel
// takes it as its draft, open and focused. Only filled - the player still sends it. It goes after what the draft already
// holds, on its own line, so the player's own words stay. A fill with a key replaces the piece that key put in last time
// (the same plan filled twice stays once) while that piece is still in the draft.
const galFills = new Map(), galFillListeners = new Set(), galPieces = new Map();
function galFill(sessionId, text, key) {
    const id = String(sessionId);
    galFills.set(id, [...(galFills.get(id) || []), {text: String(text), key: key ? id + "\u0000" + String(key) : ""}]);
    for (const fn of [...galFillListeners]) fn();
}
function galFillInto(draft, text, replaced) {
    const at = replaced ? draft.indexOf(replaced) : -1;
    if (at >= 0) return draft.slice(0, at) + text + draft.slice(at + replaced.length);
    const kept = draft.replace(/\s+$/, "");
    return kept ? kept + "\n" + text : text;
}
// The stage lists the options flat, as a visual novel does: the featured list (the AI's combined options, or the
// per-actor picks when there are none) with each option's actor shown on it. The chat view keeps its tabs.
function galFlatChoices(choices) {
    const group = stageCandidateTabs.buildCandidateChoiceTabs(choices);
    return { current: group.hasTabs ? group.tabs[0] : group.current, badges: group.hasTabs };
}
function galChoiceBadges(choice, tabKind, hasTabs) {
    return stageCandidateTabs.candidateChoiceBadges(choice, { tabKind, hasTabs });
}
// A skin's bar menu (data-fk-skin-choices): the rows' entrance waits until its bar images have decoded, and the bars sit on the
// pixel step and fit the screen (galSnapChoices / galFitChoices) after layout, on a resize and a change of pixel ratio; a row
// that changes size (an open field growing a line) re-snaps before that frame is painted. resnapRef.current(closed, opened, retyped)
// re-snaps for a field opened or closed in place. waitKey / snapKey: what starts the wait / the fit over.
function useChoiceArt(rootRef, resnapRef, active, waitKey, snapKey) {
    // The rows' entrance waits (data-fk-wait, set before the first paint) until the skin's bar images have decoded.
    (React.useLayoutEffect || React.useEffect)(function () {
        const el = rootRef.current;
        if (!el || !active || typeof window.Image !== "function" || !el.closest || !el.closest("[data-fk-skin-choices]")) return;
        const urls = layout.galChoiceBarUrls(el);
        if (!urls.length) return;
        let live = true;
        el.setAttribute("data-fk-wait", "");
        Promise.all(urls.map(url => { const image = new window.Image(); image.src = url; return image.decode().then(() => layout.galChoiceBarsDecoded.add(url), () => {}); }))
            .then(() => { if (live) el.removeAttribute("data-fk-wait"); });
        return function () { live = false; el.removeAttribute("data-fk-wait"); };
    }, [active, waitKey]);
    (React.useLayoutEffect || React.useEffect)(function () {
        const el = rootRef.current;
        if (!el || !active || typeof window === "undefined" || !el.closest || !el.closest("[data-fk-skin-choices]")) return;
        let frame = 0, media = null, stopped = false;
        const rest = new WeakMap();
        let fieldHeights = new WeakMap();
        const run = () => {
            frame = 0;
            if (stopped) return;
            if (layout.galSnapChoices(el, window.devicePixelRatio || 1) || layout.galFitChoices(el)) { frame = requestAnimationFrame(run); return; }
            const inp = el.querySelector?.(":scope > .is-editing .fork-gal-choice-input");
            if (inp) fieldHeights.set(inp, inp.offsetHeight);
        };
        const later = () => { if (!stopped && !disposed && !frame) frame = requestAnimationFrame(run); };
        const resize = () => {
            if(stopped||disposed)return;
            fieldHeights = new WeakMap();
            for (const row of [el, ...el.children]) row.style.removeProperty("--fk-snap-h");
            el.style.removeProperty("--art-choice-fit");
            later();
        };
        const watch = () => { media?.removeEventListener?.("change", onRatio); media = window.matchMedia?.("(resolution: " + (window.devicePixelRatio || 1) + "dppx)") || null; media?.addEventListener?.("change", onRatio); };
        function onRatio() { if(stopped||disposed)return;watch(); resize(); }
        // A row that changes size (the open field growing a line as the player types) re-snaps before that frame is painted,
        // as opening a field does (resnapRef): one snap pass per frame painted every pass - the list a step taller each frame,
        // its rows stretched - so each typed character made the menu jump and come back.
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => resnapRef.current ? resnapRef.current(null, null) : later()) : null;
        observer?.observe(el);
        window.addEventListener("resize", resize);
        watch();
        for (const row of [el, ...el.children]) row.style.removeProperty("--fk-snap-h");
        el.style.removeProperty("--art-choice-fit");
        // The settled snaps are a fixed point (the list's snapped height stretches its grid rows): the rows keep theirs, the
        // list starts over, and the passes run here until they settle, before the frame is painted.
        resnapRef.current = (closed, opened, retyped) => {
            if(stopped||disposed)return;
            const field = el.querySelector?.(":scope > .is-editing"), input = field?.querySelector?.(".fork-gal-choice-input");
            if (!frame && retyped && !closed && !opened && input && fieldHeights.has(input)) {
                if (Math.abs(input.offsetHeight - fieldHeights.get(input)) <= 0.5) return;
            }
            if (frame) { cancelAnimationFrame(frame); frame = 0; }
            if (closed && closed !== opened && closed.parentNode === el && rest.has(closed)) {
                if (rest.get(closed)) closed.style.setProperty("--fk-snap-h", rest.get(closed)); else closed.style.removeProperty("--fk-snap-h");
            }
            if (opened && opened !== closed) rest.set(opened, opened.style.getPropertyValue("--fk-snap-h"));
            el.style.removeProperty("--fk-snap-h");
            // retyped: the open field's text changed (a game's input field, BorrowChoices) - its bar is laid out from the text as it
            // is now. Its snapped height is its min-height and the menu's fit scale only ever steps down, so a field that held five
            // lines kept its tallest bar and the whole menu its smallest scale once they were deleted. The bar and the scale start
            // over; the other bars keep theirs.
            // Only a field that lost height starts over: typing within its lines keeps every bar and the scale as they are (a fit
            // started over on each keystroke measured the field at its old scale and stepped the menu's width back and forth).
            let shrunk = false;
            if (retyped && input && input.offsetHeight < (fieldHeights.get(input) ?? 0) - 0.5) { el.style.removeProperty("--art-choice-fit"); field.style.removeProperty("--fk-snap-h"); shrunk = true; }
            // TextArea fits its text in px at the scale it was typed at: a scale step re-fits it at the new size before measuring.
            const refit = () => { if (!input) return; input.style.height = "auto"; input.style.height = input.scrollHeight + Math.max(0, input.offsetHeight - input.clientHeight) + "px"; };
            const settle = () => {
                for (let pass = 0; pass < 8; pass++) {
                    if (layout.galSnapChoices(el, window.devicePixelRatio || 1)) continue;
                    if (!layout.galFitChoices(el)) return true;
                    refit();
                }
                return false;
            };
            if (input && (shrunk || !fieldHeights.has(input))) refit();
            const settled = settle();
            if (settled && input) fieldHeights.set(input, input.offsetHeight);
            if (!settled) later();
        };
        // Fit before the first paint: one pass per frame painted the menu at every in-between size (it jumped on each tab switch).
        resnapRef.current(null, null);
        return function () { stopped = true; resnapRef.current = null; if (frame) cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener("resize", resize); media?.removeEventListener?.("change", onRatio); };
    }, [active, snapKey]);
}
function GalChoices(props) {
    const h = React.createElement;
    const sessionId = props.sessionId;
    const {panel,taskForMessage,running,messageId,commands}=props;
    const lifetime=React.useRef({active:false,epoch:0}),pickTimer=React.useRef(0);
    React.useEffect(()=>{lifetime.current.active=true;lifetime.current.epoch++;return()=>{lifetime.current.active=false;clearTimeout(pickTimer.current);};},[]);
    const alive=()=>!disposed&&lifetime.current.active;
    // one ribbon at a time is a field (`editingAt`, a draft key). Its text lives
    // in `drafts` and follows the inline-edit rule: a click outside closes the field and keeps
    // the text (the ribbon then reads as the draft; touch has no Esc), Esc reverts it, Enter sends.
    const [editingAt, setEditingAt] = React.useState(null);
    const [drafts, setDrafts] = React.useState({});
    const [sending, setSending] = React.useState(false);
    const [stopping, setStopping] = React.useState(false);
    const [error, setError] = React.useState("");
    // the suggestion being picked while its motion plays (null otherwise).
    const [picked, setPicked] = React.useState(null);
    // A card plugin's button beside the choices (props.roundAction {label, owner, invoke}, status-panel.cjs useRoundAction):
    // one more row of the same menu, gone once pressed for this round; it never replaces or locks the choices.
    const [actionUsed, setActionUsed] = React.useState(null);
    const roundAction = props.roundAction && actionUsed !== props.roundAction ? props.roundAction : null;
    const editorRef = React.useRef(null);
    const requestRef = React.useRef(false);
    React.useEffect(() => {
        const take = () => {
            const queued = galFills.get(String(sessionId));
            if (!queued) return;
            galFills.delete(String(sessionId));
            const steps = queued.map(({text, key}) => { const step = {text, replaced: key ? galPieces.get(key) : undefined}; if (key) galPieces.set(key, text); return step; });
            setDrafts(current => ({...current, [GAL_FREE]: steps.reduce((draft, step) => galFillInto(draft, step.text, step.replaced), String(current[GAL_FREE] || ""))}));
            setEditingAt(GAL_FREE);
        };
        take();
        galFillListeners.add(take);
        return () => { galFillListeners.delete(take); };
    }, [sessionId]);
    // a task the player stopped reads as never started - 生成选项 again, not an error.
    const status = panel ? panel.phase : taskForMessage ? taskForMessage.busy ? "loading" : taskForMessage.status === "succeeded" ? "ready" : taskForMessage.status === "cancelled" ? "idle" : "error" : "idle";
    const state = galEndPanelState({ status, atEnd: props.atEnd !== false && !running });
    const panelKey = String(sessionId) + ":" + String(messageId || "");
    if (state === "generating") galChoiceWait = stageWaitLinesEpisode(galChoiceWait, panelKey, (props.waitLines || STAGE_WAIT_LINES).length);
    const settledRef = React.useRef(null);
    if (state !== "hidden" && settledRef.current === null) settledRef.current = galChoicesShown === panelKey;
    React.useEffect(function () { if (state !== "hidden") galChoicesShown = panelKey; }, [state !== "hidden", panelKey]);
    // galgame UI cues (ui-sfx.js): a chime when this reply's options appear, confirm on sending.
    const rootRef = React.useRef(null);
    useForkUiSfxControls(rootRef, state !== "hidden");
    const rawChoices = panel && panel.phase === "ready" ? (panel.choices || []).map(choice => stageCandidateTabs.normalizeCandidateChoice(choice, undefined, props.decode)) : [];
    const flat = galFlatChoices(rawChoices);
    const currentTab = flat.current;
    // A short stage: when the list overflows its bottom rows stay in view and the choices above scroll.
    const choiceCount = currentTab.items.length;
    (React.useLayoutEffect || React.useEffect)(function () {
        const el = rootRef.current;
        if (el && el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    }, [state, choiceCount, currentTab.key]);
    // Image bars on the pixel step (galSnapChoices): after layout, on every resize of the list or the window, and
    // when the screen's pixel ratio changes (a window moved to another monitor, the zoom).
    // only new choices, a new state or a resize
    // start the fit over. Opening or closing a field changes that one row: `resnapRef` keeps the fit and every bar as it is,
    // the field at least its bar's height (so opening it moves nothing) and the bar back at its own height when it closes;
    // only a field taller than its bar grows the menu (and may shrink it once more). A fresh fit painted every bar at full
    // size for a frame or more before it shrank them again.
    const resnapRef = React.useRef(null), fieldRowRef = React.useRef(null);
    useChoiceArt(rootRef, resnapRef, state !== "hidden", state + ":" + choiceCount, state + ":" + choiceCount + ":" + currentTab.key);
    (React.useLayoutEffect || React.useEffect)(function () {
        const field = rootRef.current?.querySelector?.(":scope > .is-editing") || null;
        // An opened suggestion is edited from its end: the caret after its text (autoFocus left it at the start).
        const input = field?.querySelector?.(".fork-gal-choice-input");
        if (input && input === document.activeElement) input.setSelectionRange(input.value.length, input.value.length);
        resnapRef.current?.(fieldRowRef.current, field);
        fieldRowRef.current = field;
    }, [editingAt]);
    // A field that outgrows the menu's room (the list's own max height, whatever the skin's art makes of it) stops growing there
    // and scrolls inside - the whole field stays on the bar, never past the list's edge - and each keystroke brings the field
    // back into the list's view, where the caret line stands (the field scrolls to its caret itself). Nothing here runs between
    // keystrokes, so a list scrolled up by hand stays where it is until the next one.
    (React.useLayoutEffect || React.useEffect)(function () {
        const list = rootRef.current, field = list?.querySelector?.(":scope > .is-editing"), input = field?.querySelector?.(".fork-gal-choice-input");
        if (!input) return;
        input.style.maxHeight = "";
        resnapRef.current?.(null, null, true);
        if (list.scrollHeight > list.clientHeight + 1) {
            const box = getComputedStyle(list), room = list.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom) - (field.offsetHeight - input.offsetHeight);
            input.style.maxHeight = Math.max(room, parseFloat(getComputedStyle(input).lineHeight) || 0) + "px";
        }
        // A caret at the end stands on the last line, with the field's bottom padding under it (the browser stops at the line).
        if (input.selectionEnd === input.value.length && input.scrollHeight > input.clientHeight) input.scrollTop = input.scrollHeight;
        const edge = field.getBoundingClientRect(), view = list.getBoundingClientRect();
        if (edge.bottom > view.bottom) list.scrollTop += edge.bottom - view.bottom;
        else if (edge.top < view.top) list.scrollTop -= view.top - edge.top;
    }, [editingAt, editingAt !== null && drafts[editingAt]]);
    const offered = state === "ready" && Boolean(panel && panel.choices && panel.choices.length);
    React.useEffect(function () { if (offered) forkUiSfx.play("choice"); }, [offered, messageId]);
    // A click outside the open field closes it and keeps what was typed (capture phase, before the click acts).
    const refocusRef = React.useRef(null);
    React.useEffect(function () {
        if (editingAt === null || sending || typeof document === "undefined" || !document.addEventListener) return;
        function onPointerDown(event) {
            if(!alive())return;
            const card = editorRef.current;
            if (card && event.target && typeof card.contains === "function" && card.contains(event.target)) return;
            closeField(false);
        }
        document.addEventListener("pointerdown", onPointerDown, true);
        return function () { document.removeEventListener("pointerdown", onPointerDown, true); };
    }, [editingAt, drafts, sending]);
    // Esc hands the keyboard back to the ribbon it reverted.
    React.useEffect(function () {
        const selector = refocusRef.current, root = rootRef.current;
        if (editingAt !== null || !selector || !root || typeof root.querySelector !== "function") return;
        refocusRef.current = null;
        const target = root.querySelector(selector);
        if (target && typeof target.focus === "function") target.focus();
    }, [editingAt]);
    // Close the field: Esc reverts its draft; a click away keeps a changed one (an unchanged one is simply dropped).
    function closeField(revert) {
        const key = editingAt;
        if (key === null) return;
        setDrafts(function (previous) {
            const next = Object.assign({}, previous);
            if (revert || galChoiceUntouched({ text: next[key], initial: key === GAL_FREE ? "" : key })) delete next[key];
            return next;
        });
        setEditingAt(null);
    }
    // a pick the player stopped and withdrew (the stage's 停止 while the reply was written)
    // comes back. A suggestion sent as offered is simply live again; typed or edited words wait in 自由输入 as its draft
    // (the stage passes only those, see onSending).
    const withdrawn = String(props.withdrawnText || "").trim();
    React.useEffect(function () {
        if (withdrawn) setDrafts(previous => previous[GAL_FREE] ? previous : Object.assign({}, previous, { [GAL_FREE]: withdrawn }));
    }, [withdrawn]);
    // the player has started an input - a field open, a draft
    // kept, a pick or a send under way. The deadline stops counting then, and its fallback never overrides it.
    const inputStarted = editingAt !== null || sending || picked !== null || Object.values(drafts).some(text => String(text || "").trim());
    React.useEffect(function () { props.onInputActivity?.(inputStarted); }, [inputStarted]);
    React.useEffect(function () { return function () { props.onInputActivity?.(false); if (props.fallbackRef) props.fallbackRef.current = null; }; }, []);
    // the 自由输入 row has exactly
    // one action control - 发送 while that draft holds text (open or closed), else 重新生成 (发送, disabled, when 重新生成 is not
    // offered). Skins only draw it (art.choices.tool.image / .send, else the shared replay / send glyphs in the skin's ink).
    // Each change after the first look flips data-swap, which restarts the badge's turn (theme.css).
    const canRegenerate = typeof props.onRegenerate === "function" && state !== "generating";
    const toolSend = Boolean(String(drafts[GAL_FREE] || "").trim()) || !canRegenerate;
    const swapRef = React.useRef({ send: toolSend, count: 0 });
    if (swapRef.current.send !== toolSend) swapRef.current = { send: toolSend, count: swapRef.current.count + 1 };
    if (state === "hidden") { if (props.fallbackRef) props.fallbackRef.current = null; return null; }
    // the wait chip stops this reply's choices (host stopChoices:
    // only the candidate task; the director, settlement and the body keep going). The panel then offers 生成选项,
    // 自由输入 and 重新生成 again.
    async function stopChoices() {
        if(!alive()||stopping||!taskForMessage)return;
        const epoch=lifetime.current.epoch;
        forkUiSfx.play('cancel');setStopping(true);setError('');
        try {await commands.stop(taskForMessage.taskId);}
        catch(err){if(alive()&&epoch===lifetime.current.epoch)setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageChoices.81ef3c1a", { p0: String(err?.message||err) }) : ('停止失败：'+String(err?.message||err))));}
        finally{if(alive()&&epoch===lifetime.current.epoch)setStopping(false);}
    }
    async function send(text, cued) {
        const value = String(text || "").trim();
        if (!alive() || !value || sending) return;
        const epoch=lifetime.current.epoch;
        const current=()=>alive()&&epoch===lifetime.current.epoch;
        if (typeof props.executeSlash !== "function") { setError((globalThis.__dshTavernT?.("stageChoices.82b4c28a") ?? "当前界面无法发送，请回到聊天视图输入")); setPicked(null); return; }
        if (!cued) forkUiSfx.play("confirm");
        setSending(true); setError("");
        // offered: a suggestion sent exactly as offered (withdrawing it needs no draft; see withdrawnText).
        props.onSending?.(value, { offered: choices.some(choice => textOf(choice) === value) });
        try {
            // A pipe would split the slash command; the full-width bar reads the same.
            await props.executeSlash("/send " + value.replace(/\|/g, "｜") + "|/trigger", sessionId);
            const choiceIndex = choices.findIndex(choice => textOf(choice) === value);
            if (choiceIndex >= 0) playEvents.emit('choice', sessionId, { choiceIndex });
            if (withdrawn && withdrawn !== value) playEvents.emit('input_rewrite', sessionId, { editChars: playEvents.editChars(withdrawn, value) });
            if(!current())return;
            commands.clear(); setEditingAt(null); setDrafts({});
            props.onSent && props.onSent(value);
        } catch (err) {
            if(!current())return;
            setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageChoices.6687295b", { p0: String(err && err.message || err) }) : ("发送失败：" + String(err && err.message || err))));
            setPicked(null);
            props.onSendFailed?.(err);
        }
        finally { if(current())setSending(false); }
    }
    // a skin's bar menu plays the original's pick (the
    // picked bar squeezes and swells out while the others fade) and then sends. Its length is the list's CSS
    // --gal-choice-pick-ms: 0 in every other look and under CONFIG 「减少动态」, which send at once.
    function pick(key, text) {
        if (!alive() || sending || picked !== null) return;
        const root = rootRef.current;
        const ms = root && typeof getComputedStyle === "function" ? parseFloat(getComputedStyle(root).getPropertyValue("--gal-choice-pick-ms")) || 0 : 0;
        if (!ms) { send(text); return; }
        forkUiSfx.play("confirm");
        setPicked(key);
        pickTimer.current=setTimeout(() => send(text, true), ms);
    }
    async function generate() {
        if(!alive()||!messageId||requestRef.current||status==='loading'||taskForMessage?.busy)return;
        forkUiSfx.play('confirm');requestRef.current=true;
        try {await commands.generate();}finally{requestRef.current=false;}
    }
    const choices = rawChoices;
    const visibleChoices = currentTab.items;
    const textOf = choice => stageCandidateTabs.formatCandidateChoiceText(choice);
    // The reply deadline's fallback goes through this panel's one send lock, synchronously checked: nothing typed or picked,
    // nothing sending. It returns whether it was sent (the caller marks the offer consumed before, so it is never retried).
    if (props.fallbackRef) props.fallbackRef.current = function (text) {
        if (!alive() || inputStarted || sending || picked !== null) return false;
        send(text);
        return true;
    };
    const draftOf = key => drafts[key] != null ? drafts[key] : key === GAL_FREE ? "" : key;
    const freeDraft = drafts[GAL_FREE] && drafts[GAL_FREE].trim() ? drafts[GAL_FREE] : "";
    // a ribbon turns into its own field in place — the same element (no remount,
    // so no entrance wipe) and, for one line, the same height (theme.css), so nothing below or above it moves. One
    // send control: 自由输入's is the row's one badge (below); an edited suggestion gets the same badge as 发送 (owner
    // 2026-10-26: the skin's art.choices.tool.send, else the shared send glyph, at the row's end). There is no 取消
    // button: Esc reverts, a click away closes and keeps the text (touch included).
    function editor(key, refocus) {
        const text = draftOf(key);
        return [
            // Styled only through the stage UI tokens (theme.css "stage choices"), which also shield it from skins.
            h(TextArea, { key: "input", className: "fork-gal-choice-input", "aria-label": key === GAL_FREE ? (globalThis.__dshTavernT?.("stageChoices.0ca4f396") ?? "自由输入下一步") : (globalThis.__dshTavernT?.("stageChoices.e8c75a36") ?? "修改选项"), autoFocus: true, rows: 1, value: text,
                placeholder: key === GAL_FREE ? (globalThis.__dshTavernT?.("stageChoices.0447bfd6") ?? "你想怎么做？") : (globalThis.__dshTavernT?.("stageChoices.149b3789") ?? "改完按 Enter 发送"),
                onChange: value => setDrafts(previous => Object.assign({}, previous, { [key]: value })),
                onClick: e => e.stopPropagation(),
                onKeyDown: e => {
                    e.stopPropagation();
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); }
                    else if (e.key === "Escape") { e.preventDefault(); forkUiSfx.play("cancel"); refocusRef.current = refocus; closeField(true); }
                } }),
            key === GAL_FREE ? null : h("button", { key: "send", type: "button", role: "menuitem", "data-action": "send", "data-tool": "send", className: "fork-gal-choice-tool", title: (globalThis.__dshTavernT?.("stageChoices.c27cd754") ?? "发送（Enter）"), "aria-label": (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送"),
                disabled: sending || !text.trim(), onClick: e => { e.stopPropagation(); send(text); } }, h(Icon, { name: "send", size: 17 }), h("span", null, (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送")))];
    }
    function open(key) { setEditingAt(key); }
    // One status slot (生成选项 / the wait line / 选项生成失败): switching between them reuses the card, so it never wipes in again.
    // Generating (wait redesign): a quiet chip, not a card — the wait line ending in six breathing accent dots.
    // Every line sits in the same grid cell, so the chip is sized by the longest and never moves when the line changes;
    // only the first is read out (the others are aria-hidden), and without motion it is the one shown.
    // the chip is the stop control (StageWaitStop, wait-lines.js).
    // the wait is not a chip over the menu any more; it is portalled
    // into the text box's slot (props.waitSlot, gal-stage.js), the same wait the box shows while a reply is written.
    const waitRow = state === "generating" && props.waitSlot ? ReactDOM.createPortal(h("div", { className: "fork-gal-box-wait-row", role: "status", "aria-live": "polite", onClick: e => e.stopPropagation() },
            h(StageWaitStop, { label: (globalThis.__dshTavernT?.("stageChoices.c308b84c") ?? "正在生成选项"), busy: stopping, onStop: stopChoices },
                h(StageWaitLines, { first: galChoiceWait.first, start: galChoiceWait.start, lines: props.waitLines }))), props.waitSlot) : null;
    const statusRow = state === "off" ? h("div", { key: "status", className: "fork-gal-choice" },
            h("button", { type: "button", role: "menuitem", "data-action": "generate", className: "fork-gal-choice-main", disabled: !messageId || sending, onClick: generate }, (globalThis.__dshTavernT?.("stageChoices.71113fd4") ?? "生成选项")), layout.galChoiceArt())
        : state === "failed" ? h("div", { key: "status", className: "fork-gal-choice is-error" }, h("span", null, (globalThis.__dshTavernT?.("stageChoices.1e9f8c24") ?? "选项生成失败")),
            h("button", { type: "button", role: "menuitem", "data-action": "retry", className: "fork-gal-choice-edit", disabled: !messageId || sending, onClick: generate,
                title: String(panel && panel.error || taskForMessage && taskForMessage.error || (globalThis.__dshTavernT?.("stageChoices.82551d30") ?? "选项生成未完成")) }, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")))
        : null;
    // 重新生成 is the trailing control of the 自由输入 row
    // (open or not); without 自由输入 it keeps the same slot as a compact row. One row either way, so --rows (the bar rows of a
    // skin's bar menu, theme.css 「stage skin: art choices」 fits its stack to the screen) counts it once.
    // while the choices generate neither shows (an open field stays).
    const freeShown = !(state === "generating" && editingAt !== GAL_FREE);
    const toolShown = canRegenerate || (freeShown && (editingAt === GAL_FREE || Boolean(freeDraft)));
    const rows = visibleChoices.length + (roundAction ? 1 : 0) + (statusRow ? 1 : 0) + (freeShown || toolShown ? 1 : 0);
    const actionRow = roundAction ? h("div", { key: "round-action", className: "fork-gal-choice is-plugin", "data-owner": roundAction.owner },
        h("button", { type: "button", role: "menuitem", "data-action": "plugin", className: "fork-gal-choice-main", disabled: sending,
            onClick: e => { e.stopPropagation(); forkUiSfx.play("confirm"); setActionUsed(props.roundAction); roundAction.invoke(); }, onPointerEnter: () => forkUiSfx.play("move") },
            h("span", { className: "fork-gal-choice-text" }, roundAction.label)), layout.galChoiceArt()) : null;
    // 重新生成 opens the stage's own regenerate dialog (gal-regenerate.js: 正文 / MVU / 舞台指导 / 选项, 正文 preselected,
    // optional guidance + 确定; 正文 is the same regenBody RPC as the chat view's 「重新生成正文」); the stage passes onRegenerate,
    // its busy rule and the G key (gal-stage.js presses this control). After 自由输入 in the DOM, so in focus order too.
    // An open field closes first and keeps its text, as a click anywhere else would.
    // Holding text it is 发送 instead: it sends the 自由输入 draft, and G (which presses only [data-action="regenerate"])
    // leaves it alone.
    const swap = swapRef.current.count ? (swapRef.current.count % 2 ? "a" : "b") : undefined;
    const tool = toolShown ? (toolSend
        ? h("button", { key: "regenerate", type: "button", role: "menuitem", "data-action": "send", "data-tool": "send", "data-swap": swap, className: "fork-gal-choice-tool", title: (globalThis.__dshTavernT?.("stageChoices.c27cd754") ?? "发送（Enter）"), "aria-label": (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送"),
            disabled: sending || !freeDraft, onClick: e => { e.stopPropagation(); send(drafts[GAL_FREE]); } }, h(Icon, { name: "send", size: 17 }), h("span", null, (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送")))
        : h("button", { key: "regenerate", type: "button", role: "menuitem", "data-action": "regenerate", "data-tool": "regenerate", "data-swap": swap, className: "fork-gal-choice-tool", title: (globalThis.__dshTavernT?.("stageChoices.f5f06d1d") ?? "重新生成（G）"), "aria-label": (globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"), "aria-keyshortcuts": "G",
            disabled: sending || Boolean(props.regenerateDisabled), onClick: e => { e.stopPropagation(); closeField(false); props.onRegenerate(); } }, h(Icon, { name: "replay", size: 17 }), h("span", null, (globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成")))) : null;
    return h("div", { ref: rootRef, className: "fork-gal-choices fork-gal-endpanel", style: props.hidden ? { display: "none" } : { "--rows": rows }, "data-hidden": props.hidden ? "" : undefined, "data-state": state, "data-settled": settledRef.current ? "" : undefined, "data-picked": picked !== null ? "" : undefined, role: "menu", "aria-label": (globalThis.__dshTavernT?.("stageChoices.997fc05c") ?? "接下来"), onKeyDown: e => choiceMenuKeys(e, rootRef.current), onClick: e => e.stopPropagation(), onWheel: e => e.stopPropagation() },
        visibleChoices.map(function (choice, index) {
            const key = textOf(choice), draft = drafts[key];
            const badges = draft == null ? galChoiceBadges(choice, currentTab.kind, flat.badges) : [];
            const actorAttr = choice.actor || (Array.isArray(choice.actors) && choice.actors.length > 0 ? choice.actors.join(",") : undefined);
            // data-index stays on the open field: a numbered skin keeps its number in the cell (theme.css) and the rows below it theirs.
            if (editingAt === key) return h("div", { key: key, ref: editorRef, className: "fork-gal-choice is-editing", "data-type": choice.type, "data-index": index }, editor(key, '[data-index="' + index + '"] > .fork-gal-choice-main'));
            // A suggestion edited and left (click away) reads as its draft and sends what it shows; Esc in its field reverts it.
            return h("div", { key: key, className: "fork-gal-choice" + (picked === key ? " is-picked" : ""), "data-type": choice.type, "data-actor": actorAttr, "data-index": index, "data-edited": draft != null ? "" : undefined },
                h("button", { type: "button", role: "menuitem", className: "fork-gal-choice-main", disabled: sending, onClick: () => pick(key, draft != null ? draft : key), onPointerEnter: () => forkUiSfx.play("move") },
                    h("span", { className: "fork-gal-choice-text" },
                        badges.map((badge, badgeIndex) => h("span", { key: badgeIndex, className: "fork-gal-choice-badge is-" + badge.kind }, "〔" + badge.label + "〕")),
                        draft != null ? draft : choice.text)),
                h("button", { type: "button", className: "fork-gal-choice-edit", "data-ui-sfx": "toggle", "aria-label": (globalThis.__dshTavernT?.("stageChoices.93a13275") ?? "改一改再发送"), title: (globalThis.__dshTavernT?.("stageChoices.93a13275") ?? "改一改再发送"), disabled: sending, onClick: () => open(key) }, h(Icon, { name: "pencil", size: 15 })), layout.galChoiceArt());
        }),
        actionRow,
        statusRow,
        waitRow,
        // 自由输入 is the menu's last ribbon (dashed edge, secondary ink); it turns
        // into the field in place and, closed with text in it, reads as that draft. (「生成中的
        // 时候隐藏这个『自由输入』」): not shown while the choices generate (an open field stays); stopping brings it back.
        !freeShown ? (tool ? h("div", { key: "free", className: "fork-gal-choice is-free is-compact" }, tool) : null)
        : editingAt === GAL_FREE ? h("div", { key: "free", ref: editorRef, className: "fork-gal-choice is-free is-editing" }, editor(GAL_FREE, '[data-action="free"]'), tool)
        : h("div", { key: "free", className: "fork-gal-choice is-free", "data-edited": freeDraft ? "" : undefined },
            h("button", { type: "button", role: "menuitem", "data-action": "free", className: "fork-gal-choice-main", "data-ui-sfx": "toggle", disabled: sending, onClick: () => open(GAL_FREE) },
                h(Icon, { name: "pencil", size: 15 }), h("span", { className: "fork-gal-choice-text" }, freeDraft || (globalThis.__dshTavernT?.("common.b956a5fc") ?? "自由输入"))), tool, layout.galChoiceArt()),
        error ? h("p", { className: "fork-gal-choice-error", role: "alert" }, error) : null);
}
// A story's borrow (lease-borrow.cjs) ends on the author's choices: the same menu rows as the round's choices, in the skin's
// choice look (theme.css "stage choices"), with no 自由输入, editing or 重新生成 - the author wrote what can be picked.
// choices: [{id, label, icon?, pressed?}] (pressed: a toggle the player has on, e.g. a skill armed for the line being written;
// icon: the card's own picture for the row, an image URL, before its words - none: the row as any other);
// pending: the plugin is answering a pick (the rows wait, disabled); onPick(id).
// lease: a game's choices - they sit just above the text box whatever the skin's choice place, the middle being the game's.
// field: the player's own words as the menu's last row, the 自由输入 field already open (a game's scene.input, lease-hud.cjs):
// {text, onChange(text), onSend(), placeholder?, sendLabel?, className?}. Enter (or Ctrl+Enter) sends, Shift+Enter is a
// new line; the field takes the keyboard when the menu appears, its caret after the words.
// The menu's own keys (a story's turn-end menu and a leased game's): ↑ ↓ move between its rows (the open field one of them),
// Home End to the first and last, wrapping, each move with the stage's move cue. A key handled here goes no further (the stage's
// page keys never see it). → whether it moved.
function choiceMenuKeys(event, root) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !root) return false;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
    const rows = [...root.querySelectorAll(".fork-gal-choice-main:not(:disabled), .fork-gal-choice-input:not(:disabled)")];
    if (!rows.length) return false;
    const at = rows.indexOf(root.ownerDocument.activeElement), n = rows.length;
    const next = event.key === "Home" ? 0 : event.key === "End" ? n - 1 : event.key === "ArrowDown" ? (at + 1) % n : at < 0 ? n - 1 : (at - 1 + n) % n;
    event.preventDefault(); event.stopPropagation();
    if (next === at) return true;
    rows[next].focus({ preventScroll: true });
    forkUiSfx.play("move");
    return true;
}function BorrowChoices({choices, pending, onPick, lease, field}) {
    const h = React.createElement, rootRef = React.useRef(null), inputRef = React.useRef(null), resnapRef = React.useRef(null);
    useForkUiSfxControls(rootRef, true);
    const rowsKey = choices.map(choice => choice.id).join("|") + (field ? "|field" : "");
    useChoiceArt(rootRef, resnapRef, true, rowsKey, rowsKey);
    // The field grows a line as the player types (TextArea fits its text): its bar re-snaps to hold it before the frame is painted.
    // A drawn bar holds one line and scrolls (theme.css 「art choices」): with the caret at the end - typing on, or a line the
    // card wrote - its latest line is the one in view.
    (React.useLayoutEffect || React.useEffect)(function () {
        resnapRef.current?.(null, null, true);
        const input = inputRef.current;
        if (input && input.selectionEnd === input.value.length) input.scrollTop = input.scrollHeight;
    }, [field ? field.text : null]);
    React.useEffect(function () { forkUiSfx.play("choice"); }, []);
    React.useEffect(function () {
        const input = inputRef.current;
        if (input) { input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); input.scrollTop = input.scrollHeight; }
        else rootRef.current?.querySelector('.fork-gal-choice-main')?.focus?.();
    }, []);
    // A seat picked that writes the line (a vote: 「本轮我投票给 3号…」): the keyboard goes back to the field, the caret at the
    // end, so the player edits and sends without reaching for it. Only when the pick changed the text: a seat that opens the
    // card's own menu keeps its focus there.
    const shownText = React.useRef(field ? field.text : null);
    React.useEffect(function () {
        const text = field ? field.text : null, before = shownText.current;
        shownText.current = text;
        const input = inputRef.current, active = input?.ownerDocument.activeElement;
        if (!input || input.disabled || text === before || !active?.closest?.('[data-part=seats]')) return;
        if (active.closest('.fork-gal-stage') !== input.closest('.fork-gal-stage')) return;
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
        input.scrollTop = input.scrollHeight;
    }, [field ? field.text : null]);
    // the card's answer done: the keyboard back in the field (it was disabled while waiting, and lost focus)
    const wasPending = React.useRef(pending);
    React.useEffect(function () {
        if (wasPending.current && !pending && inputRef.current) inputRef.current.focus({ preventScroll: true });
        wasPending.current = pending;
    }, [pending]);
    const canSend = Boolean(field && !pending && String(field.text || "").trim());
    const send = () => { if (!canSend) return; forkUiSfx.play("confirm"); field.onSend(); };
    const sendLabel = field && field.sendLabel || (globalThis.__dshTavernT?.("storyDirectorClient.1214d633") ?? "发送");
    return h("div", { ref: rootRef, className: "fork-gal-choices fork-gal-endpanel fork-gal-borrow-choices" + (lease ? " is-lease" : "") + (field ? " has-field" : "") + (field && field.className ? " " + field.className : ""), style: { "--rows": choices.length + (field ? 1 : 0) }, "data-state": "ready", "data-pending": pending ? "" : undefined, role: "menu", "aria-label": (globalThis.__dshTavernT?.("stageChoices.997fc05c") ?? "接下来"), "aria-busy": pending ? "true" : undefined, onKeyDown: e => choiceMenuKeys(e, rootRef.current), onClick: e => e.stopPropagation(), onWheel: e => e.stopPropagation() },
        choices.map(function (choice, index) {
            return h("div", { key: choice.id, className: "fork-gal-choice", "data-index": index, "data-pressed": choice.pressed ? "" : undefined },
                h("button", { type: "button", role: "menuitem", className: "fork-gal-choice-main", "data-choice": choice.id, disabled: pending, "aria-pressed": typeof choice.pressed === "boolean" ? choice.pressed : undefined,
                    onClick: () => { forkUiSfx.play("confirm"); onPick(choice.id); }, onPointerEnter: () => forkUiSfx.play("move") },
                    typeof choice.icon === "string" && choice.icon ? h("img", { className: "fork-gal-choice-icon", src: choice.icon, alt: "", draggable: false }) : null,
                    h("span", { className: "fork-gal-choice-text" }, choice.label)), layout.galChoiceArt());
        }),
        field ? h("div", { key: "field", className: "fork-gal-choice is-free is-editing" },
            h(TextArea, { key: "input", inputRef, className: "fork-gal-choice-input", rows: 1, maxLength: 1200, value: field.text, disabled: pending,
                "aria-label": field.placeholder || sendLabel, placeholder: field.placeholder || "",
                onChange: value => field.onChange(value),
                onKeyDown: e => {
                    e.stopPropagation();
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
                    // Esc leaves the field for the menu's first row (the innermost layer first); the next Esc is the stage's
                    if (e.key === "Escape") { e.preventDefault(); const row = rootRef.current?.querySelector(".fork-gal-choice-main:not(:disabled), .fork-gal-choice-tool:not(:disabled)"); (row || rootRef.current?.closest(".fork-gal-stage"))?.focus?.({ preventScroll: true }); return; }
                    // ↑ at the text's start or ↓ at its end is a move between the rows; inside the text it moves the caret
                    const box = e.currentTarget, whole = box.selectionStart === box.selectionEnd;
                    if (whole && ((e.key === "ArrowUp" && box.selectionStart === 0) || (e.key === "ArrowDown" && box.selectionEnd === box.value.length))) choiceMenuKeys(e, rootRef.current);
                } }),
            h("button", { key: "send", type: "button", role: "menuitem", "data-action": "send", "data-tool": "send", className: "fork-gal-choice-tool", title: sendLabel + "（Enter）", "aria-label": sendLabel,
                disabled: !canSend, onClick: e => { e.stopPropagation(); send(); } }, h(Icon, { name: "send", size: 17 }), h("span", null, sendLabel))) : null);
}
return {Choices:GalChoices,BorrowChoices,fill:galFill,pendingFill:sessionId=>galFills.get(String(sessionId)),dispose(){if(disposed)return;disposed=true;galFills.clear();galPieces.clear();galFillListeners.clear();const errors=[];for(const fn of [...cleanups]){try{fn();}catch(error){errors.push(error);}}for(const [map,cancel] of [[timers,hostClearTimeout],[frames,hostCancelFrame]]){for(const id of map.keys()){try{cancel(id);}catch(error){errors.push(error);}}map.clear();}if(errors.length)throw new AggregateError(errors,'Choices cleanup failed');}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageChoices};
