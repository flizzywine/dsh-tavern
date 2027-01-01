'use strict';
function createStageText({React, document, performance, ResizeObserver, getComputedStyle,
    clock:forkForeground, fonts:tavernFonts, sounds:forkUiSfx, defaultTextSpeed}) {
// 逐字显示 (features/stage-typewriter.js): a page's line is typed out glyph by glyph, at the reader's 文字速度
// (CONFIG › 文字, modules/stage-runtime.js `textSpeed`, milliseconds per glyph; 0 shows the whole line at once).
// A glyph is a grapheme (an emoji with its modifiers or a letter with its marks is one step).
const STAGE_GLYPH_SEGMENTER = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
function stageGlyphs(text) {
	const value = String(text || "");
	return STAGE_GLYPH_SEGMENTER ? Array.from(STAGE_GLYPH_SEGMENTER.segment(value), part => part.segment) : Array.from(value);
}
// Extra glyph steps to wait after glyphs[index]: after a sentence end (also behind its closing quote, 。」) and a
// line break, a shorter one after a comma; none inside a run of punctuation or at the end.
function stageGlyphPause(glyphs, index) {
	const closers = /^[」』）)】〉》”"’'］\]]$/u, next = glyphs[index + 1];
	if (next === undefined || closers.test(next) || /^[、，,。．.！!？?…‥：:；;～~—―]$/u.test(next)) return 0;
	let at = index;
	while (at > 0 && closers.test(glyphs[at])) at--;
	const glyph = glyphs[at];
	if (glyph === "\n" || /^[。．.！？!?…‥]$/u.test(glyph) && (glyph !== "." || /^\s$/.test(next))) return 5;
	if (/^[、，,；;：:～~]$/u.test(glyph)) return 2;
	if (/^[—―]$/u.test(glyph)) return 1;
	return 0;
}
// Milliseconds before glyphs[index + 1] shows: one step at the reader's speed, plus the pause after glyphs[index].
function stageGlyphDelay(glyphs, index, speed) {
	return speed * (1 + (index >= 0 ? stageGlyphPause(glyphs, index) : 0));
}
// Text marks (a mod's words drawn its own way, features.cjs textMark; text-marks.cjs finds them): props.marks =
// [{start, end, render(text, key)}], UTF-16 ranges of the page's text. A mark is one typing step (it is stamped in
// whole and never broken over two lines); render draws the words of it it is given.
// (the stage bundle defines stageTextMarks; a page fixture that loads this file alone has no marks)
const stageMarkText = typeof stageTextMarks !== 'undefined' ? stageTextMarks : typeof require === 'function' ? require('../../../dsh-presentation-protocol/src/text-marks.cjs') : null;
const stageTextMarkKey = marks => (marks || []).map(row => row.start + '-' + row.end).join();
// The page's typing steps: graphemes of the plain runs and one step per mark; marked: step index -> its index in marks.
function stageMarkedGlyphs(text, marks) {
    if (!marks?.length) return {glyphs:stageGlyphs(text), marked:null};
    const value = String(text || ''), glyphs = [], marked = new Map();
    let at = 0;
    for (const mark of marks) {
        if (mark.start < at || mark.end > value.length || mark.start >= mark.end) continue;
        glyphs.push(...stageGlyphs(value.slice(at, mark.start)));
        marked.set(glyphs.length, marks.indexOf(mark));
        glyphs.push(value.slice(mark.start, mark.end));
        at = mark.end;
    }
    glyphs.push(...stageGlyphs(value.slice(at)));
    return {glyphs, marked};
}
// How long a glyph fades in (tavern.css 「stage typewriter」 dsh-tavern-stage-glyph-in).
const STAGE_GLYPH_FADE_MS = 220;


// textbox glyph hops are cut-out animation shot "on twos" - one even 12/s clock for
// the reveal steps and the glyph poses. 83.3 ms is exactly 5 frames at
// 60 Hz (10 at 120, 12 at 144), so every pose is held the same number of frames. The authored textFx.stepFps (6-14)
// was read literally before; 8/s glyph hops over a 60 Hz display alternated 7/8-frame holds and read as lag. The
// collage pieces keep their own slower authored clock (skin-overlay-motion.cjs).
const STAGE_SKIN_TEXT_FPS = 12;
function stageSkinReveal(skin, speed, {reducedMotion = false, photosensitive = true} = {}) {
    const fx = !skin || reducedMotion || photosensitive && skin.photosensitive ? {reveal:'type'} : skin.textFx;
    const interval = 1000/STAGE_SKIN_TEXT_FPS;
    const stepMs = fx.reveal === 'type' ? Math.min(speed * 1.2,Math.max(speed,fx.cps ? 1000/fx.cps : speed)) : interval;
    // The glyph track (skin-interface.md §18 E1): `poses` entrance poses (the reveal's own two, or textFx.poses), each held
    // `hold` whole steps (textFx.stepFps on the 12/s grid: round(12 / stepFps)); a glyph is at rest after poses x hold steps.
    return {kind:fx.reveal,stepMs,chars:fx.reveal === 'type' ? 1 : Math.max(fx.charsPerStep || 1,Math.ceil(interval/Math.max(1,speed))),
        chunk:fx.reveal === 'type' ? 1 : fx.charsPerStep || 1,maxDurationScale:1.2,speed,
        poses:fx.poses?.length || 2,hold:fx.stepFps ? Math.max(1,Math.round(STAGE_SKIN_TEXT_FPS/fx.stepFps)) : 1,jitter:fx.emphasis === 'jitter' ? fx.jitter ?? 1 : 0};
}
// A glyph's seeded entrance offset for emphasis jitter: [x, y] em within ± jitter x 0.05em.
function stageSkinGlyphJitter(index, jitter) {
    const r=k => ((Math.imul(index * 2 + k + 1,2654435761) >>> 0) % 1000) / 999 * 2 - 1;
    return [r(0),r(1)].map(v => Math.round(v * jitter * 50) / 1000);
}
// Glyphs revealed on hop step `step` (1-based) when `shown` are already out. The reading speed stays the budget:
// step k may show floor(k*stepMs/speed) glyphs, in authored chunks (charsPerStep) - a slow reader gets held steps
// on the same 12/s grid instead of a slower clock.
function stageSkinRevealCount(reveal, shown, step) {
    if (reveal.kind !== 'stutter') {
        const due = Math.floor(step*reveal.stepMs/Math.max(1,reveal.speed));
        return shown < due ? Math.max(reveal.chunk || 1,due-shown) : 0;
    }
    // Deterministic hesitation, but never an unbounded zero-character stall.
    const random = (Math.imul(step + 1,1103515245) + 12345) >>> 0;
    return Math.max(random % (2*reveal.chars + 1),Math.floor(step*reveal.stepMs/Math.max(1,reveal.speed*reveal.maxDurationScale))-shown,0);
}

// galgame typewriter (theme.css "stage typewriter"). The whole page is laid out from the
// first frame and glyphs are only revealed (opacity), so shown text never re-wraps: line breaks, kinsoku and
// the box are fixed before the first character appears. While the text still streams in, the last glyphs (and
// an unfinished Latin word) stay hidden so later text cannot move them. Each glyph fades in with a slight rise;
// the rhythm pauses briefly after punctuation. Fonts settle before the first glyph.
// props.speed: milliseconds per character (the reading preference; 0 shows the whole line at once).
const GAL_TEXT_INHERITED_PROPS = [
    "font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant",
    "font-feature-settings", "font-variation-settings", "font-kerning", "font-optical-sizing",
    "line-height", "letter-spacing", "word-spacing",
    "word-break", "overflow-wrap", "line-break",
    "text-indent", "text-align", "text-align-last", "text-transform",
    "text-wrap", "text-wrap-mode", "text-wrap-style", "text-autospace", "text-spacing-trim",
    "hyphens", "hyphenate-character", "tab-size", "direction", "writing-mode", "text-orientation", "unicode-bidi"
];
const GAL_TEXT_HOST_PROPS = [
    "box-sizing", "width",
    "padding-top", "padding-right", "padding-bottom", "padding-left",
    "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
    "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
    "white-space",
    ...GAL_TEXT_INHERITED_PROPS
];
const GAL_TEXT_COPY_PROPS = [
    "display", "white-space", "word-break", "overflow-wrap", "line-break",
    "letter-spacing", "word-spacing", "font-family", "font-size", "font-weight", "font-style", "line-height", "text-indent"
];
const GAL_TEXT_CUE_PROPS = [
    "display", "position", "width", "height",
    "margin-top", "margin-right", "margin-bottom", "margin-left",
    "padding-top", "padding-right", "padding-bottom", "padding-left",
    "box-sizing", "vertical-align", "float"
];
function galSyncStyleProps(target, live, props, prev) {
    for (let i = 0; i < props.length; i++) {
        const prop = props[i], val = live.getPropertyValue(prop);
        if (prev[i] !== val) { prev[i] = val; target.setProperty(prop, val); }
    }
}

// Measure visual lines only when text/fonts/width change. The line clock never queries layout.
function GalNarrationLines(props) {
    const h = React.createElement, ref = React.useRef(null), clock = React.useRef(null), probeRef = React.useRef(null), measureRef = React.useRef(null);
    const fontsReady = useGalFontsReady();
    const fontRevision = React.useSyncExternalStore(tavernFonts.subscribe, tavernFonts.getSnapshot);
    const glyphs = React.useMemo(() => stageGlyphs(props.text), [props.text]);
    const movableLen = React.useMemo(() => props.pending && props.movable ? stageGlyphs(props.movable).length : 0, [props.pending, props.movable]);
    const limit = Math.max(0, Math.min(galRevealLimit(glyphs, props.pending), glyphs.length - movableLen));
    const list = React.useMemo(() => glyphs.slice(0, limit), [glyphs, limit]);
    const text = React.useMemo(() => list.join(''), [list]);
    const latestText = React.useRef({ text, list }); latestText.current = { text, list };
    const [lines, setLines] = React.useState([]), [visible, setVisible] = React.useState(0);
    const instant = props.instant || props.reducedMotion || props.speed === 0;
    const callbacks = React.useRef(props); callbacks.current = props;
    React.useLayoutEffect(() => {
        if (!fontsReady || !ref.current) return;
        const parent = ref.current.parentElement;
        if (!parent) return;
        const container = parent.parentNode || parent;
        let entry = probeRef.current;
        if (!entry) {
            const probe = document.createElement('span'), words = document.createTextNode('');
            probe.className = 'fork-gal-measure-slot';
            probe.setAttribute('aria-hidden', 'true');
            probe.setAttribute('data-gal-measure', 'narration');
            Object.assign(probe.style, { display:'block', position:'fixed', left:'-100000px', top:'0', height:'auto', maxHeight:'none', minHeight:'0', margin:'0', padding:'0', border:'0', boxSizing:'content-box', visibility:'hidden', overflow:'visible', pointerEvents:'none', whiteSpace:'pre-wrap' });
            probe.appendChild(words);
            entry = probeRef.current = { probe, words, synced: new Array(GAL_TEXT_INHERITED_PROPS.length) };
        }
        if (entry.probe.parentNode !== container) container.appendChild(entry.probe);
        const measure = () => {
            const { text: curText, list: curList } = latestText.current;
            const style = getComputedStyle(parent);
            const width = (parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + 'px';
            galSyncStyleProps(entry.probe.style, style, GAL_TEXT_INHERITED_PROPS, entry.synced);
            if (entry.probe.style.width !== width) entry.probe.style.width = width;
            entry.words.data = curText;
            const node = entry.words, range = document.createRange(), result = [];
            try {
                if (curText.length && curList.length) {
                    // 预计算每个 grapheme 的 UTF-16 偏移，按行二分定位换行边界，将 O(N) Range 测高降至 O(L log N)。
                    const startsAt = new Array(curList.length + 1);
                    startsAt[0] = 0;
                    for (let i = 0; i < curList.length; i++) startsAt[i + 1] = startsAt[i] + curList[i].length;
                    const rowY = idx => {
                        range.setStart(node, startsAt[idx]);
                        range.setEnd(node, startsAt[idx + 1]);
                        return Math.round(range.getBoundingClientRect().top);
                    };
                    // Fast path: single-line text avoids the binary-search forced-reflow loop on mobile WebKit.
                    const firstY = rowY(0);
                    if (curList.length === 1 || (!curText.includes("\n") && rowY(curList.length - 1) === firstY)) {
                        result.push(curText);
                    } else {
                        let cursor = 0;
                        while (cursor < curList.length) {
                            const y = cursor === 0 ? firstY : rowY(cursor);
                            let lo = cursor, hi = curList.length - 1;
                            while (lo < hi) {
                                const mid = (lo + hi + 1) >> 1;
                                if (rowY(mid) === y) lo = mid;
                                else hi = mid - 1;
                            }
                            result.push(curText.slice(startsAt[cursor], startsAt[lo + 1]));
                            cursor = lo + 1;
                        }
                    }
                }
            } finally { entry.words.data = ''; }
            setLines(old => old.join('\u0000') === result.join('\u0000') ? old : result);
        };
        measureRef.current = measure;
        measure();
        const observer = new ResizeObserver(measure); observer.observe(parent);
        document.fonts?.addEventListener('loadingdone', measure);
        return () => { measureRef.current = null; entry.probe.remove(); observer.disconnect(); document.fonts?.removeEventListener('loadingdone', measure); };
    }, [fontsReady, fontRevision, props.skin]);
    React.useLayoutEffect(() => { measureRef.current?.(); }, [text]);
    React.useEffect(() => {
        if (!lines.length || props.hold || !fontsReady) return;
        if (clock.current === null) clock.current = forkForeground.now();
        const timers = [], {fade, stagger} = props.lines;
        const show = count => {
            setVisible(count);
            callbacks.current.onVisible?.(lines.slice(0, count).join(''));
            if (count === lines.length && !callbacks.current.pending) callbacks.current.onDone?.();
        };
        if (instant) show(lines.length);
        else lines.forEach((_, i) => timers.push(forkForeground.setTimeout(() => show(i + 1), Math.max(0, clock.current + (i * stagger + fade) * 1000 - forkForeground.now()))));
        return () => timers.forEach(timer => forkForeground.clearTimeout(timer));
    }, [lines, instant, fontsReady, props.hold, props.pending, props.lines.fade, props.lines.stagger]);
    const offsets = React.useMemo(() => {
        const arr = new Array(lines.length);
        let acc = 0;
        for (let i = 0; i < lines.length; i++) { arr[i] = acc; acc += lines[i].length; }
        return arr;
    }, [lines]);
    return h('span', {ref, className:'fork-gal-narration-lines', 'data-instant':instant || undefined, 'data-held':props.hold || !fontsReady || undefined},
        lines.map((line, i) => {
            const from = offsets[i], words = line.replace(/\r?\n$/, '');
            return h('span', {key:i, className:'fork-gal-narration-line', style:{'--nar-fade':props.lines.fade+'s', '--nar-delay':(i * props.lines.stagger)+'s', '--nar-rise':'calc('+(props.lines.rise || 0)+' * var(--nar-u))'}, 'data-visible':i < visible || undefined},
                words ? (props.marks?.length ? stageMarkText.textMarkNodes(text, from, from + words.length, props.marks) : words) : '\u200b');
        }));
}
function GalTypewriter(props) {
    const speed = props.speed == null ? defaultTextSpeed : props.speed;
    const instant = Boolean(props.instant) || !(speed > 0);
    const pending = Boolean(props.pending);
    const reveal = props.skin ? stageSkinReveal(props.skin,speed,{reducedMotion:props.reducedMotion === true,photosensitive:props.photosensitive !== false}) : null;
    const stepped = reveal && reveal.kind !== 'type' && !instant;
    const fadeMs = STAGE_GLYPH_FADE_MS;
    // Skin hop clock (stepped reveals only): the current hop step and the step each glyph appeared on.
    const [skinStep,setSkinStep] = React.useState(0);
    const hop = React.useRef({step:0,t0:null,base:0,born:[]});
    const markKey = stageTextMarkKey(props.marks);
    const steps = React.useMemo(() => stageMarkedGlyphs(props.text, props.marks), [props.text, markKey]);
    const glyphs = steps.glyphs;
    // a mark step draws the page's current mark (its render follows the taps); plain steps are their glyphs
    const markOf = at => { const index = steps.marked?.get(at); return index === undefined ? null : props.marks[index]; };
    const stepRun = (a, b) => {
        if (!steps.marked) return [glyphs.slice(a, b).join('')];
        const out = []; let run = '';
        for (let i = a; i < b; i++) { const mark = markOf(i); if (!mark) { run += glyphs[i]; continue; } if (run) out.push(run); run = ''; out.push(mark.render(glyphs[i], 'm' + i)); }
        if (run) out.push(run);
        return out;
    };
    // props.movable: the tail a streaming page may still hand to the next page (stagePageMovableTail); held too.
    const limit = Math.max(0, Math.min(galRevealLimit(glyphs, pending), glyphs.length - (pending && props.movable ? stageGlyphs(props.movable).length : 0)));
    const fontsReady = useGalFontsReady();
    // A ready page replaces the previous page with ink, not a blank typing step.
    // Streaming, held and animated skin pages keep their own start clocks.
    const startVisible = !instant && !pending && !stepped && !props.hold && fontsReady && limit > 0;
    const firstCue = React.useRef(startVisible);
    const [shown, setShown] = React.useState(instant ? limit : startVisible ? 1 : 0);
    const visible = instant ? limit : Math.min(shown, limit);
    // Only the glyphs still fading in are separate elements (one per glyph); shown text is one run and the
    // hidden rest another, so the text paints exactly as plain text (no per-glyph shadow overlap) once settled.
    const [settled, setSettled] = React.useState(startVisible ? 1 : -1);
    const onDone = React.useRef(props.onDone), onReveal=React.useRef(props.onReveal), onVisible=React.useRef(props.onVisible);
    onVisible.current=props.onVisible;
    const lastSentVisible = React.useRef({ key: undefined, text: undefined });
    const shownPrefix = React.useMemo(() => glyphs.slice(0, visible).join(""), [glyphs, visible]);
    React.useLayoutEffect(() => {
        if (lastSentVisible.current.key === props.visibleKey && lastSentVisible.current.text === shownPrefix) return;
        lastSentVisible.current = { key: props.visibleKey, text: shownPrefix };
        onVisible.current?.(shownPrefix);
    }, [shownPrefix, props.visibleKey]);
    onDone.current = props.onDone;onReveal.current=props.onReveal;
    // When the next glyph is due. A streaming chunk re-renders the page (new text after the shown glyphs); the glyph
    // keeps its time instead of restarting the wait, which stalled typing at every pause while chunks kept arriving.
    const due = React.useRef(null);
    React.useEffect(function () {
        if (stepped) return; // the hop clock below drives stepped skin reveals
        if (firstCue.current) {
            firstCue.current = false;
            onReveal.current?.(0);
        }
        if (!pending && visible >= glyphs.length) onDone.current && onDone.current();
        if (instant || !fontsReady || visible >= limit) {
            due.current = null;
            const timer = forkForeground.setTimeout(() => setSettled(visible), fadeMs + 40);
            return () => forkForeground.clearTimeout(timer);
        }
        // the page is laid out but its first glyph waits while the previous face clears (useGalFaceHandoff).
        if (props.hold) { due.current = null; return; }
        const delay = stageGlyphDelay(glyphs, visible - 1, reveal?.stepMs || speed);
        const now = forkForeground.now();
        if (!due.current || due.current.visible !== visible) due.current = { visible, at: now + delay };
        const timer = forkForeground.setTimeout(() => {
            setShown(Math.min(limit,visible + 1));
            onReveal.current?.(visible);
        },Math.max(0, due.current.at - now));
        return () => forkForeground.clearTimeout(timer);
    }, [visible, limit, glyphs, pending, instant, fontsReady, speed, stepped, reveal?.kind, reveal?.stepMs, reveal?.chars, Boolean(props.hold)]);
    // stepped skin reveals are cut-out animation on twos. One frame-quantized clock
    // (absolute from its start, read at the frame's own time) drives both the reveal steps and every glyph's pose,
    // so poses never drift off the steps and each is held the same number of display frames. A glyph enters in
    // one clean step (hop 0), lands on the next (hop 1) and then holds at rest; there are no CSS animation timers.
    // A long task skips poses rather than slowing the reading speed. The page reports done once its last glyphs
    // have landed, so the final hop is not cut short by the typed state.
    React.useEffect(function () {
        if (!stepped || !fontsReady) return;
        // The face handoff hold (props.hold) stops the hop clock too; it restarts with a fresh step when released.
        if (props.hold) { hop.current.t0 = null; return; }
        const state = hop.current, settledAt = visible > 0 ? (state.born[visible - 1] ?? 0) + reveal.poses * reveal.hold : 0;
        if (visible >= limit && state.step >= settledAt) {
            state.t0 = null;
            if (!pending && visible >= glyphs.length) onDone.current && onDone.current();
            return;
        }
        let frame = null;
        const tick = function () {
            const now = galFrameNow();
            if (state.t0 === null) { state.t0 = now; state.base = state.step + 1; }
            // 2 ms absorbs frame timestamp jitter without moving a step across a frame boundary (a 144 Hz frame is 6.9 ms).
            const step = state.base + Math.floor((now - state.t0 + 2) / reveal.stepMs);
            if (step <= state.step) { frame = forkForeground.requestAnimationFrame(tick); return; }
            let next = visible;
            for (let k = state.step + 1; k <= step; k++) {
                const count = next < limit ? Math.min(limit - next, stageSkinRevealCount(reveal, next, k)) : 0;
                // §18 E5: the skin's type cue (silent unless its sound palette has one; every n-th step).
                if (count > 0) { onReveal.current?.(next); if (k === step && typeof forkUiSfx === "object" && forkUiSfx) forkUiSfx.play("type"); }
                for (let i = next; i < next + count; i++) state.born[i] = k;
                next += count;
            }
            state.step = step;
            frame = null;
            setShown(next); setSkinStep(step);
        };
        frame = forkForeground.requestAnimationFrame(tick);
        return () => { if (frame !== null) forkForeground.cancelAnimationFrame(frame); };
    }, [stepped, fontsReady, visible, limit, glyphs, pending, skinStep, reveal?.kind, reveal?.stepMs, reveal?.chunk, reveal?.speed, reveal?.poses, reveal?.hold, Boolean(props.hold)]);
    // Glyphs before `settled` finished fading earlier (a held streaming tail), so they never fade again.
    const tail = Math.ceil(fadeMs/Math.max(1,speed))+1;
    // A glyph holds each of its `poses` entrance poses `hold` steps (stageSkinReveal), then joins the shown run.
    const span = stepped ? reveal.poses * reveal.hold : 0;
    const landed = stepped ? hop.current.born.findIndex((born, i) => i < visible && born + span > skinStep) : -1;
    // props.glyphFade false (画质 below high): glyphs appear without the fade, so typing only rewrites the shown and hidden
    // runs' text. Each fading glyph is an element put in and taken out, and on the host page every element inserted or
    // removed restyles the whole stage (its :has() rules), a phone's largest reading cost.
    const done = instant || props.glyphFade === false && !stepped ? visible : stepped ? (landed < 0 ? visible : landed) : Math.min(visible, Math.max(0, settled, visible - tail));
    const h = React.createElement;
    const fx = stepped ? props.skin.textFx : null;
    // The page's line starts as laid out whole (one run, as the typed page shows it). A revealing page is several runs
    // (shown, fading glyphs, hidden rest) and text-wrap pretty (themes.css data-fk-skin-wrap="phrase") weighs line ends
    // by the runs' rounded widths, so the page re-broke its lines as the run boundary moved (a glyph jumped a line while
    // typing, most often on a phone). While revealing, each laid-out line is one unbreakable run with a break
    // opportunity between lines, so the page keeps exactly the typed page's breaks.
    const typeRef = React.useRef(null);
    const [lineStarts, setLineStarts] = React.useState(null);
    const whole = React.useMemo(() => glyphs.join(""), [glyphs]);
    const latestWhole = React.useRef({ whole, glyphs }); latestWhole.current = { whole, glyphs };
    const measureLinesRef = React.useRef(null);
    React.useLayoutEffect(() => {
        const type = typeRef.current, host = type && type.parentElement;
        if (instant || !fontsReady || !host || !host.parentNode || typeof ResizeObserver !== "function") return;
        // Decouple observer/font-load subscriptions from streaming text updates: ResizeObserver calls that leave the
        // text's width and font as they were (its initial call, or the box growing a line taller) measure nothing.
        let laidFor = null;
        const measure = force => {
            const { whole: curWhole, glyphs: curGlyphs } = latestWhole.current;
            const style = getComputedStyle(host), key = [style.width, style.font, style.lineHeight, style.letterSpacing, style.padding, style.textIndent].join('|');
            if (force !== true && key === laidFor) return;
            laidFor = key;
            const starts = galTypeLineStarts(type, curWhole, curGlyphs, style);
            setLineStarts(old => old && old.join() === starts.join() ? old : starts);
        };
        measureLinesRef.current = () => measure(true);
        const fontLoaded = () => measure(true);
        const observer = new ResizeObserver(() => measure(false)); observer.observe(host);
        document.fonts?.addEventListener('loadingdone', fontLoaded);
        return () => { measureLinesRef.current = null; observer.disconnect(); document.fonts?.removeEventListener('loadingdone', fontLoaded); };
    }, [instant, fontsReady]);
    React.useLayoutEffect(() => { if (!instant && fontsReady) measureLinesRef.current?.(); }, [whole, instant, fontsReady]);
    const glyphNode = (glyph, at) => {
        const mark = markOf(at);
        if (mark) return h("span", { key: at, className: "fork-gal-glyph" }, mark.render(glyph, 'g' + at));
        const jitter = reveal?.jitter ? stageSkinGlyphJitter(at, reveal.jitter) : null;
        return h("span", { key: at, className: "fork-gal-glyph" }, glyph,
            stepped ? h('span',{className:'fork-skin-glyph-paint','data-glyph':glyph,'data-hop':Math.min(reveal.poses,Math.floor((skinStep-(hop.current.born[at] ?? skinStep))/reveal.hold)),'aria-hidden':true,
                style:jitter ? {'--gj-x':jitter[0] + 'em','--gj-y':jitter[1] + 'em'} : undefined}) : null);
    };
    // the shown run, the fading glyphs and the hidden rest within [from, to)
    // Typing without the fade keeps both runs of every line in place (empty while unused), so a line starting or ending
    // changes text, not elements.
    const steady = props.glyphFade === false && !stepped && !instant;
    const runs = (from, to) => {
        const a = Math.max(from, 0), b = Math.min(to, done), out = [];
        if (b > a || steady) out.push(h("span", { key: "shown", className: "fork-gal-type-shown" }, ...stepRun(a, Math.max(a, b))));
        for (let at = Math.max(from, done); at < Math.min(to, visible); at++) out.push(glyphNode(glyphs[at], at));
        const r = Math.max(from, visible);
        if (to > r || steady) out.push(h("span", { key: "rest", className: "fork-gal-type-rest" }, ...stepRun(Math.min(r, to), to)));
        return out;
    };
    // Keep the same line parents (even the first one) while the layout effect measures a new chunk before paint.
    // Flattening the runs in between remounts fading glyphs and restarts their animation at zero opacity.
    const lines = !instant && done < glyphs.length && lineStarts ? [0, ...lineStarts.filter(at => at < glyphs.length), glyphs.length] : null;
    return h("span", { ref: typeRef, className: "fork-gal-type" + (instant ? " is-instant" : ""), 'data-skin-reveal':stepped ? reveal.kind : undefined,
            'data-skin-poses':fx?.poses ? fx.poses.length : undefined, 'data-skin-emphasis':fx?.emphasis || undefined },
        lines ? lines.slice(1).flatMap((end, i) => [i ? h("wbr", { key: "b" + i }) : null, h("span", { key: "l" + i, className: "fork-gal-type-line", style: lines.length > 2 ? { whiteSpace: "nowrap" } : undefined }, runs(lines[i], end))])
            : runs(0, glyphs.length));
}
// The glyph indexes that start a new line when the page's text is laid out as one run in its text element (a persistent
// classless offscreen slot on the box, mirroring the host's computed typography and next-page cue reservation).
const galLineStartProbes = new WeakMap();
function getGalLineStartProbe(box, hostTag) {
    let entry = galLineStartProbes.get(box);
    if (entry && entry.probe.tagName === hostTag) {
        if (entry.probe.parentNode !== box) box.appendChild(entry.probe);
        return entry;
    }
    if (entry) entry.probe.remove();
    const probe = document.createElement(hostTag);
    probe.className = "fork-gal-measure-slot";
    probe.setAttribute("aria-hidden", "true");
    probe.setAttribute("data-gal-measure", "line-starts");
    Object.assign(probe.style, { position: "fixed", left: "-100000px", top: "0", height: "auto", maxHeight: "none", minHeight: "0", margin: "0", visibility: "hidden", overflow: "visible", pointerEvents: "none" });
    const copy = document.createElement("span"), words = document.createTextNode("");
    copy.appendChild(words);
    const cue = document.createElement("span"), afterText = document.createTextNode("");
    cue.setAttribute("aria-hidden", "true");
    cue.style.display = "none";
    probe.appendChild(copy);
    probe.appendChild(cue);
    probe.appendChild(afterText);
    box.appendChild(probe);
    entry = {
        probe, copy, words, cue, afterText,
        hostSynced: new Array(GAL_TEXT_HOST_PROPS.length),
        copySynced: new Array(GAL_TEXT_COPY_PROPS.length),
        cueSynced: new Array(GAL_TEXT_CUE_PROPS.length),
    };
    galLineStartProbes.set(box, entry);
    return entry;
}
function galCssContentText(raw) {
    if (!raw || raw === "none" || raw === "normal") return "";
    return (raw.startsWith('"') && raw.endsWith('"') || raw.startsWith("'") && raw.endsWith("'")) ? raw.slice(1, -1) : "";
}
function galTypeLineStarts(type, text, steps, layout) {
    const host = type.parentElement, box = host.parentNode;
    // Read all live computed styles up front before mutating the persistent offscreen probe to avoid style thrashing.
    const hostStyle = layout || getComputedStyle(host);
    const typeStyle = getComputedStyle(type);
    const liveCue = host.querySelector(":scope > .fork-gal-next");
    const cueStyle = liveCue ? getComputedStyle(liveCue) : null;
    const afterVal = galCssContentText(getComputedStyle(host, "::after").content);
    const entry = getGalLineStartProbe(box, host.tagName);
    const { probe, copy, words, cue, afterText } = entry;
    galSyncStyleProps(probe.style, hostStyle, GAL_TEXT_HOST_PROPS, entry.hostSynced);
    galSyncStyleProps(copy.style, typeStyle, GAL_TEXT_COPY_PROPS, entry.copySynced);
    if (cueStyle) galSyncStyleProps(cue.style, cueStyle, GAL_TEXT_CUE_PROPS, entry.cueSynced);
    else if (cue.style.display !== "none") { entry.cueSynced[0] = "none"; cue.style.display = "none"; }
    if (afterText.data !== afterVal) afterText.data = afterVal;
    words.data = text;
    const node = words, range = document.createRange(), starts = [];
    const half = (parseFloat(hostStyle.lineHeight) || parseFloat(hostStyle.fontSize) * 1.2) / 2;
    try {
        if (text.length && steps.length) {
            // 先收集所有拥有布局矩形的字形索引与偏移，再按行二分查找下一行起点，避免 O(N) 同步几何查询。
            const offsets = new Array(steps.length + 1);
            offsets[0] = 0;
            for (let i = 0; i < steps.length; i++) offsets[i + 1] = offsets[i] + steps[i].length;
            const rectTop = idx => {
                range.setStart(node, offsets[idx]);
                range.setEnd(node, offsets[idx + 1]);
                const rect = range.getClientRects()[0];
                return rect ? rect.top : null;
            };
            const nextMeasured = from => {
                for (let i = from; i < steps.length; i++) {
                    const y = rectTop(i);
                    if (y !== null) return { index: i, top: y };
                }
                return null;
            };
            let current = nextMeasured(0);
            while (current) {
                const lineTop = current.top;
                let lo = current.index, hi = steps.length - 1, firstNext = null;
                // 若末字形（或最后一个可测字形）仍在本行，直接结束无需二分。
                let tail = hi;
                let tailY = null;
                while (tail > lo && (tailY = rectTop(tail)) === null) tail--;
                if (tail <= lo || tailY <= lineTop + half) break;
                hi = tail;
                while (lo < hi) {
                    const mid = (lo + hi) >> 1;
                    let probeIdx = mid, probeY = rectTop(probeIdx);
                    while (probeY === null && probeIdx < hi) probeY = rectTop(++probeIdx);
                    if (probeY !== null && probeY > lineTop + half) {
                        hi = mid;
                    } else {
                        lo = Math.max(mid + 1, probeIdx + 1);
                    }
                }
                firstNext = nextMeasured(lo);
                if (!firstNext || firstNext.top <= lineTop + half) break;
                starts.push(firstNext.index);
                current = firstNext;
            }
        }
    } finally { if (words.data !== "") words.data = ""; }
    return starts;
}
// The presentation clock (forkForeground: stops while the window is in the background) at the current frame's start.
// Inside a frame callback document.timeline.currentTime is the frame time shared by every callback of that frame, so
// a Live2D or Pixi callback that ran first cannot push a hop step across a frame boundary.
function galFrameNow() {
    const now = forkForeground.now(), frame = typeof document !== "undefined" ? document.timeline?.currentTime : null;
    return typeof frame === "number" && typeof performance !== "undefined" ? now - Math.max(0, performance.now() - frame) : now;
}
// A streaming page keeps its last two glyphs (and a Latin word still being written) hidden: a following 。 or 」
// may pull the glyph before it onto the next line (kinsoku), and a growing word may wrap as a whole.
function galRevealLimit(glyphs, pending) {
    if (!pending) return glyphs.length;
    const word = glyph => /^[\p{L}\p{N}'\u2019-]$/u.test(glyph || "") && !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(glyph || "");
    let end = Math.max(0, glyphs.length - 2);
    while (end > 0 && word(glyphs[end - 1]) && word(glyphs[end])) end--;
    return end;
}
function useGalFontsReady() {
    const fonts = typeof document !== "undefined" ? document.fonts : null;
    const [ready, setReady] = React.useState(() => !fonts || fonts.status === "loaded");
    React.useEffect(function () {
        if (ready) return;
        let live = true;
        const done = () => { if (live) setReady(true); };
        fonts.ready.then(done, done);
        const timer = forkForeground.setTimeout(done, 800);
        return () => { live = false; forkForeground.clearTimeout(timer); };
    }, []);
    return ready;
}


return {Typewriter:GalTypewriter, NarrationLines:GalNarrationLines};
}
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = {createStageText};
