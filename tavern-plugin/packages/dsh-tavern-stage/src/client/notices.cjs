'use strict';
function createStageNotices({React, document, foreground, displayPreferences, getSelection, StageWaitStop, Spinner, Icon, providerRefusal:tavernProviderRefusalNotice, errorText:stageRuntimeErrorText, diagnosticText:stageDiagnosticText, shortcuts:galShortcuts, live2d:live2dRuntime = null, nameConflicts:nameConflictSource = null}) {
let disposed = false;
const notifiedSessions = new Set(), pendingNotices = new Set();
function useCapabilityNotice(sessionId, live, rows) {
    const [notice, setNotice] = React.useState(null);
    React.useEffect(() => {
        if (disposed || !live || notifiedSessions.has(sessionId)) return;
        const missing = rows?.find(row => row.message);
        if (!missing) return;
        notifiedSessions.add(sessionId);
        setNotice({sessionId, message:missing.message});
    }, [sessionId, live, rows]);
    React.useEffect(() => {
        if (disposed || !notice || notice.sessionId !== sessionId) return;
        let active = true;
        const timer = foreground.setTimeout(() => {
            if (!disposed && active) setNotice(current => current === notice ? null : current);
            pendingNotices.delete(stop);
        }, 6000);
        const stop = () => { active = false; foreground.clearTimeout(timer); pendingNotices.delete(stop); };
        pendingNotices.add(stop);
        return stop;
    }, [sessionId, notice]);
    return live && notice?.sessionId === sessionId ? notice.message : null;
}
// The voice line of the stack (owner 11-08 「配音状态」): source = {key, state:'loading'|'error'|'text', failed} from the
// line on screen (its voice player state) or her reply on a phone call (phone-call.js state.voice); null: nothing to say.
// A voice that keeps up shows nothing: synthesizing becomes a quiet line only after VOICE_QUIET_MS and 「配音较慢…」
// after VOICE_SLOW_MS; a failure or a reply gone to text shows for VOICE_RESULT_MS. Local timers only, no voice polling.
const VOICE_QUIET_MS = 300, VOICE_SLOW_MS = 1500, VOICE_RESULT_MS = 4000;
function useVoiceStatus(source) {
    const state = source?.state || '', key = state ? JSON.stringify([source.key, state, source.failed === true]) : '';
    const since = React.useRef({key:'', at:0});
    if (since.current.key !== key) since.current = {key, at:Date.now()};
    const [, redraw] = React.useReducer(n => n + 1, 0);
    React.useEffect(() => {
        if (disposed || !key) return;
        const marks = (state === 'loading' ? [VOICE_QUIET_MS, VOICE_SLOW_MS] : [VOICE_RESULT_MS]).map(ms => since.current.at + ms - Date.now()).filter(ms => ms > 0);
        const timers = marks.map(ms => foreground.setTimeout(() => { if (!disposed) redraw(); }, ms + 16));
        const stop = () => { timers.forEach(timer => foreground.clearTimeout(timer)); pendingNotices.delete(stop); };
        pendingNotices.add(stop);
        return stop;
    }, [key]);
    if (!key) return null;
    const elapsed = Date.now() - since.current.at;
    if (state === 'loading') return elapsed < VOICE_QUIET_MS ? null : elapsed < VOICE_SLOW_MS ? 'working' : 'slow';
    return elapsed >= VOICE_RESULT_MS ? null : state === 'text' ? source.failed ? 'text-failed' : 'text-slow' : 'failed';
}
// 「人物重名」 (owner 11-12): figure names that several figures of the card's packs, so the stage shows none of
// them. read(sessionId) → {conflicts:[{name, figures:[{packId, figureId, name, packName}]}]} (getStageNameConflicts, the
// resolver's verdict). Read again when `key` changes (the card's figures or their pack revisions); a failed read shows nothing.
function useNameConflicts(sessionId, key) {
    const [value, setValue] = React.useState({sessionId:null, conflicts:[]});
    React.useEffect(() => {
        if (disposed || !sessionId || !nameConflictSource) return;
        let live = true;
        const stop = () => { live = false; pendingNotices.delete(stop); };
        pendingNotices.add(stop);
        Promise.resolve(nameConflictSource.read(sessionId)).then(result => { if (live && !disposed) setValue({sessionId, conflicts:result?.conflicts || []}); }, () => {});
        return stop;
    }, [sessionId, key]);
    return value.sessionId === sessionId ? value.conflicts : [];
}
const GAL_VOICE_TEXT = { working: (globalThis.__dshTavernT?.("stageNotices.e6338f67") ?? "配音中…"), slow: (globalThis.__dshTavernT?.("stageNotices.2d9e3475") ?? "配音较慢…"), failed: (globalThis.__dshTavernT?.("stageNotices.3be03fb9") ?? "配音失败，已跳过"), 'text-slow': (globalThis.__dshTavernT?.("stageNotices.2d127751") ?? "配音太慢，已转文字"), 'text-failed': (globalThis.__dshTavernT?.("stageNotices.566e143b") ?? "配音失败，已转文字") };
function useAlive() {
    const ref = React.useRef(null);
    React.useEffect(() => { const token = {}; ref.current = token; return () => { if (ref.current === token) ref.current = null; }; }, []);
    return () => { const token = ref.current; return () => !disposed && !!token && ref.current === token; };
}
// localized, theme-matching runtime notices. Display only;
// they stack under the top-right controls, clear of the place/music HUD; Chinese failure details list right under the title. No reassurance
// subtitles (panel-ui-design.md §一.5): a short title is the whole notice.
// Scene diagnostics are internal: only the 调试视图 (body.dsh-fork-debug) shows them.
const GAL_DIAGNOSTIC_TEXT = { 'legacy-media-reconstructed': (globalThis.__dshTavernT?.("stageNotices.8f416dbb") ?? "旧存档未记录素材版本，已按当前素材重建") };
const GAL_DEBUG_HOWTO = (globalThis.__dshTavernT?.("stageNotices.3fa95344") ?? "打开「设置 › DSH Tavern › 调试视图」，这里会显示具体原因。");
// with the shared display preference in scope (features/settings.js) the line is
// one action instead — 「打开调试视图」 turns the same switch on, and the technical line shows in place.
const GAL_DEBUG_PREFS = () => typeof displayPreferences === 'object' && displayPreferences && typeof displayPreferences.save === 'function' ? displayPreferences : null;
// The shared display preference snapshot (settings.js displayPreferences): null until read, then { hideContextAndReasoning, … }.
const galDebugHidden = snapshot => snapshot ? snapshot.hideContextAndReasoning : null;
// every display fallback of a missing 差分 image in this
// session (packSpriteFallbacks rows), once per figure · outfit · 差分, in the order they first happened. Rows are kept
// across pages until the session changes; nothing is written anywhere.
function useGalSpriteFallbacks(sessionId, rows) {
    const seen = React.useRef(null);
    if (!seen.current || seen.current.sessionId !== sessionId) seen.current = { sessionId, rows: new Map(), list: [] };
    const current = seen.current;
    let added = false;
    for (const row of rows) if (!current.rows.has(row.key)) { current.rows.set(row.key, row); added = true; }
    if (added) current.list = [...current.rows.values()];
    return current.list;
}
// 「大肥鱼 · 女仆装 · 平和 → 喜悦」: figure · outfit · requested 差分 → what the stage showed instead.
function galSpriteFallbackLine(row, nameOf) {
    const shown = row.shown === '@avatar' ? (globalThis.__dshTavernT?.("stageNotices.2026741c") ?? "头像（小图）") : row.shown ? row.shownLabel || row.shown : (globalThis.__dshTavernT?.("stageNotices.0e12660a") ?? "没有可显示的图");
    return [row.figure || (nameOf && nameOf(row.alias)) || row.alias, row.outfit, row.requestedLabel || row.requested].filter(Boolean).join(' · ') + ' → ' + shown;
}
function galSpriteFallbackTitle(rows) {
    return rows.every(row => row.shown === 'calm') ? (globalThis.__dshTavernT?.("stageNotices.596fa225") ?? "差分缺图，已临时显示平和") : (globalThis.__dshTavernT?.("stageNotices.0ac50e0f") ?? "差分缺图，已临时替代显示");
}

// a notice row's raw technical text (code: message) sits right under its
// reason in the same list — secondary mono ink, selectable. Longer than three lines it is clamped and a click (not a text
// selection) or Enter / Space unfolds it in place.
function GalRawText({ text }) {
    const h = React.createElement, ref = React.useRef(null);
    const [open, setOpen] = React.useState(false), [long, setLong] = React.useState(false);
    React.useLayoutEffect(function () {
        const el = ref.current;
        if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
    }, [text, open]);
    const toggle = () => setOpen(value => !value);
    const expandable = long || open;
    return h('code', { ref, className: 'fork-gal-runtime-raw', 'data-clamped': open ? undefined : '',
        ...(expandable ? { role: 'button', tabIndex: 0, 'aria-expanded': open,
            onClick: () => { const selection = typeof getSelection === 'function' ? getSelection() : null; if (!selection || selection.isCollapsed) toggle(); },
            onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); toggle(); } } } : {}) }, text);
}
// With the shared preference the raw text follows the 调试视图 switch (re-rendered when it changes, here or in 设置).
function GalRawLine({ text }) {
    const prefs = GAL_DEBUG_PREFS();
    const hidden = galDebugHidden(React.useSyncExternalStore(prefs.subscribe, prefs.snapshot, prefs.snapshot));
    return hidden === false ? React.createElement(GalRawText, { text }) : null;
}
// The list's last row while the 调试视图 is off: one action 「打开调试视图」, and the raw text shows under each reason.
function GalDebugLine() {
    const h = React.createElement, prefs = GAL_DEBUG_PREFS();
    const hidden = galDebugHidden(React.useSyncExternalStore(prefs.subscribe, prefs.snapshot, prefs.snapshot));
    const [opening, setOpening] = React.useState(false), [failed, setFailed] = React.useState(false);
    const alive = useAlive();
    if (hidden === false) return null;
    async function open() {
        const live = alive();
        if (opening || !live()) return;
        setOpening(true); setFailed(false);
        try { await prefs.save({ hideContextAndReasoning: false }); } catch (_) { if (live()) setFailed(true); } finally { if (live()) setOpening(false); }
    }
    return h('li', { className: 'fork-gal-runtime-howto' }, failed ? (globalThis.__dshTavernT?.("stageNotices.d1de491d") ?? "⚠ 没能打开调试视图 ") : null,
        h('button', { type: 'button', className: 'fork-gal-runtime-open-debug', disabled: opening, onClick: open }, opening ? (globalThis.__dshTavernT?.("stageNotices.e82601e5") ?? "正在打开…") : (globalThis.__dshTavernT?.("stageNotices.152788cf") ?? "打开调试视图")));
}

// a notice with rows starts folded to its header chip; the
// open / folded choice per notice is kept for the current session view only (module memory, reset when the session changes).
const galNoticeFolds = { scope: undefined, open: new Map() };
function galNoticeOpen(scope) {
    if (galNoticeFolds.scope !== scope) { galNoticeFolds.scope = scope; galNoticeFolds.open = new Map(); }
    return galNoticeFolds.open;
}
// the failure notice's one action, the host's replay of the failed turn (the
// chat error row's 重新生成本轮). It lives in the title line; a click never folds the notice or turns the page.
function GalRetryBody({ onRetry }) {
    const [busy, setBusy] = React.useState(false);
    const alive = useAlive();
    async function retry(event) {
        event.preventDefault(); event.stopPropagation();
        const live = alive();
        if (busy || !live()) return;
        setBusy(true);
        try { await onRetry(); } finally { if (live()) setBusy(false); }
    }
    return React.createElement('button', { type: 'button', className: 'fork-gal-runtime-action', 'data-action': 'retry-body', disabled: busy, 'aria-busy': busy || undefined, onClick: retry }, busy ? (globalThis.__dshTavernT?.("stageNotices.f7adee6c") ?? "正在重新生成…") : (globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"));
}
// 「画面载入失败」 says what failed in plain words. A picture failure is not fixed by
// regenerating the story, so the notice never hints at 重新生成 (AGENTS 「玩家界面不显示…「重新生成」提示」); its one action is
// 重新载入, which retries the failed models (or starts the renderer again). The raw error is the 调试视图's only.
function galSceneFailureText(error) {
    const text = String(error || '');
    const network = /Failed to fetch|Network error|Load failed|NetworkError|ERR_|资源读取失败|网络/i.test(text);
    const what = /^(Spine )?模型加载失败/.test(text) ? (globalThis.__dshTavernT?.("stageNotices.2c574177") ?? "人物模型没能载入")
        : /Live2D|Cubism|live2d/.test(text) ? (globalThis.__dshTavernT?.("stageNotices.5e360f74") ?? "Live2D 运行组件没能载入")
        : /pixi|WebGL|renderer|canvas/i.test(text) ? (globalThis.__dshTavernT?.("stageNotices.0b065190") ?? "画面渲染组件没能载入")
        : network ? (globalThis.__dshTavernT?.("stageNotices.729db5ca") ?? "画面资源没能载入") : (globalThis.__dshTavernT?.("stageNotices.79a01a8c") ?? "部分画面没能载入");
    return network ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageNotices.89e63f30", { p0: what }) : (what + '：网络连接失败')) : what;
}
function GalSceneReload({ onReload }) {
    const click = event => { event.preventDefault(); event.stopPropagation(); onReload(); };
    return React.createElement('button', { type: 'button', className: 'fork-gal-runtime-action', 'data-action': 'reload-scene', onClick: click }, (globalThis.__dshTavernT?.("common.0a12f2eb") ?? "重新载入"));
}

// page = this page's beats are not accepted yet (「正在生成演出…」, a spinner and
// no progress bar);
// round = the round's phase, 'body' | 'staging' | null (「正在生成正文…」 / 「正在生成后续演出…」, the round's 停止 when onStop is given).
// The stop's label is the phrase without the ellipsis, like the text box's 「正在生成选项」.
const GAL_ROUND_TEXT = { body: (globalThis.__dshTavernT?.("stageNotices.f5efbe5b") ?? "正在生成正文"), staging: (globalThis.__dshTavernT?.("stageNotices.05ce6dd5") ?? "正在生成后续演出") };
// an on-stage Live2D figure is showing its static sprite (or nothing) because this machine has no Live2D runtime.
// One ⚠ notice 「Live2D 未安装 · 安装」; 安装 unfolds the shared licence + install entry (the Live2D module's CubismCoreEntry via
// live2d-loader.cjs, as in 设置 › 舞台 › 运行库) in place. Installing re-reads the stage (session-observation.cjs), so the figures
// switch to Live2D without a reload; the notice goes as soon as the runtime is in.
function GalCubismNotice({ icon, request }) {
    const h = React.createElement, store = live2dRuntime.runtime;
    React.useSyncExternalStore(store.subscribe, store.snapshot);
    const [open, setOpen] = React.useState(false), panel = React.useId(), toggle = React.useRef(null);
    if (store.core) return null;
    // The stage reads Enter/Space/Esc on window; keys on the notice's own controls stay here, Esc folds the entry first.
    const keys = event => {
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); toggle.current?.focus(); }
        else if ([' ', 'Enter'].includes(event.key) && event.target.closest?.('button,a')) event.stopPropagation();
    };
    return h('div', { className: 'fork-gal-runtime-status', 'data-tone': 'error', role: 'status', onKeyDown: keys }, icon,
        h('div', { className: 'fork-gal-runtime-text' },
            h('div', { className: 'fork-gal-runtime-head' }, h('strong', null, (globalThis.__dshTavernT?.("stageNotices.1ec591e2") ?? "Live2D 未安装")), ' · ',
                h('button', { type: 'button', ref: toggle, className: 'fork-gal-runtime-action', 'aria-expanded': open, 'aria-controls': panel, onClick: () => setOpen(!open) }, (globalThis.__dshTavernT?.("common.087db63a") ?? "安装"))),
            open ? h('div', { id: panel, className: 'fork-gal-cubism-install' }, h(live2dRuntime.Entry, { request, head: false })) : null));
}
// picture: a 场景生图 picture of this round is being drawn ({progress}: the plugin's 0..1 once it reports one, else null);
// pictureReady: one finished after its page was read ({onView} opens its insert page where the reader is).
// voice: useVoiceStatus's phase (GAL_VOICE_TEXT): synthesizing is a quiet line, slow a busy one, a reply gone to text a hint,
// a failure the ⚠ line. overSheet: the stack stands over a reading sheet (the handheld phone call) rather than under the top bar.
// nameConflicts: useNameConflicts's list; each row names the figures, and a figure opens in 素材库 (onOpenFigure).
function GalRuntimeStatus({ leaseIssues = [], interopNotice, page = false, round = null, voice = null, overSheet = false, onStop, stopping, hints, pages = [], error, bodyFailure = false, onRetry = null, diagnostics, sceneError, onReloadScene = null, cgNotice, spriteFallbacks = [], live2dRequest = null, nameOf, scope, picture = null, pictureReady = null, nameConflicts = [], onOpenFigure = null }) {
    const h = React.createElement;
    const cancelled = error === 'cancelled';
    const icon = h('svg', { className: 'fork-gal-runtime-icon', width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M12 4.5 20.5 19h-17L12 4.5zM12 10v4.2M12 16.8v.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    // one flat notice — the title line, then directly one list (a single
    // opaque panel), each row 「第 N 段 · reason」 with its raw technical line (code: message) attached under it. The title is
    // the only fold (native details, folded by default, galNoticeOpen). Raw text renders only while the 调试视图 is on (body.dsh-fork-debug,
    // read each render, or the shared preference); otherwise the list ends with 「打开调试视图」. rows: [{ at, text, raw,
    // always }] — always: the whole notice is debug-only already (scene diagnostics). Raw validator prose never reaches
    // the player's DOM.
    const debugView = typeof document !== 'undefined' && !!document.body && document.body.classList.contains('dsh-fork-debug');
    const prefs = GAL_DEBUG_PREFS();
    const debugOn = prefs ? galDebugHidden(prefs.snapshot()) === false : debugView;
    const notes = [...(diagnostics || []), ...(debugOn && !bodyFailure && error ? [{message: stageRuntimeErrorText(error)}] : [])];
    const rawOf = row => !row.raw ? null : row.always || (!prefs && debugView) ? h(GalRawText, { text: row.raw }) : prefs ? h(GalRawLine, { text: row.raw }) : null;
    const opened = galNoticeOpen(scope);
    const keys = event => { if ([' ', 'Enter'].includes(event.key) && event.target.closest?.('summary, button')) event.stopPropagation(); };
    // action: one control after the title (「⚠ 正文生成失败 · 重新生成」, ui-design §三.18).
    const notice = (key, tone, mark, title, rows, action, after = null) => {
        rows = (rows || []).filter(row => row && row.text);
        const hiddenRaw = rows.some(row => row.raw && !row.always);
        return h('div', { key, className: 'fork-gal-runtime-status', 'data-tone': tone, role: 'status', onKeyDown: rows.length || action ? keys : undefined }, mark,
            h('div', { className: 'fork-gal-runtime-text' }, !rows.length ? action ? h('div', { className: 'fork-gal-runtime-head' }, h('strong', null, title), ' · ', action) : h(React.Fragment, null, title ? h('strong', null, title) : null, after) : h('details', { open: opened.get(key) === true, onToggle: event => opened.set(key, event.currentTarget.open) },
                h('summary', null, h('strong', null, title), action ? ' · ' : null, action, rows.length > 1 ? h('span', { className: 'fork-gal-runtime-count' }, rows.length) : null),
                h('ul', { className: 'fork-gal-runtime-rows' }, rows.map((row, index) => h('li', { key: index, 'data-at': row.at ? '' : undefined },
                    row.at ? h('span', { className: 'fork-gal-runtime-at' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageNotices.600f631c", { p0: row.at }) : ('第 ' + row.at + ' 段'))) : null, h('span', { className: 'fork-gal-runtime-reason' }, row.text), row.links || null, rawOf(row))),
                    hiddenRaw ? prefs ? h(GalDebugLine, { key: 'debug' }) : debugView ? null : h('li', { key: 'debug', className: 'fork-gal-runtime-howto' }, GAL_DEBUG_HOWTO) : null))));
    };
    // The round line: one quiet line under the page layer (or alone, page staged); while the round works it is the stage's
    // 停止 (gal-stage.js stopReply), the same StageWaitStop as the text box's wait.
    const roundText = GAL_ROUND_TEXT[round] || null;
    const roundLine = roundText ? h('span', { className: 'fork-gal-runtime-round', 'data-round': round },
        onStop ? h(StageWaitStop, { className: 'is-plain', label: roundText, busy: stopping, onStop }, roundText + '…') : roundText + '…') : null;
    const providerRefusal = bodyFailure && error && tavernProviderRefusalNotice(stageRuntimeErrorText(error));
    const errorTitle = providerRefusal ? (globalThis.__dshTavernT?.("stageNotices.935ad9c1") ?? "正文模型被服务商内容审核拒绝") : cancelled ? (globalThis.__dshTavernT?.("stageNotices.e10bbb47") ?? "正文生成已停止") : (globalThis.__dshTavernT?.("stageNotices.3ea04ec0") ?? "正文生成失败");
    // The player sees the title and its action; a provider refusal adds its one plain line. The technical text is the
    // 调试视图's only (AGENTS 「玩家界面不显示错误码、开发文案」).
    const failureRaw = bodyFailure && error && !cancelled ? stageDiagnosticText(stageRuntimeErrorText(error), true) : '';
    const failureRows = providerRefusal ? [{ text: providerRefusal, raw: debugOn ? failureRaw : '', always: true }] : debugOn ? [{ text: failureRaw }] : [];
    const direction = bodyFailure && error ? notice('direction', 'error', icon, errorTitle, cancelled ? [] : failureRows, cancelled || !onRetry ? null : h(GalRetryBody, { onRetry }))
        : page ? notice('direction', 'busy', h(Spinner, { className: 'fork-gal-runtime-spinner' }), (globalThis.__dshTavernT?.("stageNotices.587cc964") ?? "正在生成演出…"), null, null, roundLine)
        : roundLine ? notice('direction', 'round', h(Spinner, { className: 'fork-gal-runtime-spinner' }), null, null, null, roundLine) : null;
    // first-run hints ride the same stack (no modal): 「点任意处开启声音」 while the
    // browser holds the BGM back, and the stage's real shortcuts once (useGalFirstRunHints).
    const missing = leaseIssues.map(({name, kind}) => ({text:'「' + name + '」' + ({
        figure:'所选人物不可用，可继续游戏或重新选人。', image:'缺少立绘，可继续游戏。', voice:'所选声音不可用，已跳过配音。'
    })[kind]}));
    return h('div', { className: 'fork-gal-notices' + (overSheet ? ' is-over-sheet' : ''), onWheel: event => event.stopPropagation(), onClick: event => event.stopPropagation() },
        hints?.sound ? notice('sound', 'hint', h('span', { className: 'fork-gal-runtime-icon', 'aria-hidden': true }, h(Icon, { name: 'speaker', size: 15 })), (globalThis.__dshTavernT?.("stageNotices.14619d23") ?? "点任意处开启声音")) : null,
        hints?.keys ? h('div', { key: 'keys', className: 'fork-gal-runtime-status fork-gal-runtime-keys', 'data-tone': 'hint', role: 'note', 'aria-label': (globalThis.__dshTavernT?.("common.31e33107") ?? "快捷键") },
            h('dl', null, galShortcuts({ pages }).map(([label, key]) => h(React.Fragment, { key: label }, h('dt', null, h('kbd', null, key)), h('dd', null, label))))) : null,
        direction,
        voice ? notice('voice', voice === 'working' ? 'quiet' : voice === 'slow' ? 'busy' : voice === 'text-slow' ? 'hint' : 'error',
            voice === 'working' || voice === 'slow' ? h(Spinner, { className: 'fork-gal-runtime-spinner' })
                : voice === 'text-slow' ? h('span', { className: 'fork-gal-runtime-icon', 'aria-hidden': true }, h(Icon, { name: 'speaker', size: 15 })) : icon,
            GAL_VOICE_TEXT[voice]) : null,
        picture ? notice('picture', 'busy', h(Spinner, { className: 'fork-gal-runtime-spinner' }), (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageNotices.c15da67e", { p0: typeof picture.progress === 'number' ? ' ' + Math.round(picture.progress * 100) + '%' : '' }) : ('正在生成 CG…' + (typeof picture.progress === 'number' ? ' ' + Math.round(picture.progress * 100) + '%' : '')))) : null,
        pictureReady ? notice('picture-ready', 'hint', null, (globalThis.__dshTavernT?.("stageNotices.c93436a4") ?? "CG 已生成"), null,
            h('button', { type: 'button', className: 'fork-gal-runtime-action', 'data-action': 'view-picture', onClick: event => { event.preventDefault(); event.stopPropagation(); pictureReady.onView(); } }, (globalThis.__dshTavernT?.("common.f7acefd2") ?? "查看"))) : null,
        missing.length ? notice('lease', 'error', icon, missing.length === 1 ? missing[0].text : '部分人物素材不可用，可继续游戏', missing.length === 1 ? null : missing) : null,
        interopNotice ? notice('interop', 'hint', null, interopNotice) : null,
        live2dRequest && live2dRuntime ? h(GalCubismNotice, { key: 'live2d-core', icon, request: live2dRequest }) : null,
        notes.length ? notice('diagnostics', 'debug', icon, (globalThis.__dshTavernT?.("stageNotices.788ff9f1") ?? "场景诊断"), notes.map(note => ({
            text: GAL_DIAGNOSTIC_TEXT[typeof note === 'string' ? note.split(':')[0] : note?.code] || stageDiagnosticText(note), raw: stageDiagnosticText(note, true), always: true }))) : null,
        spriteFallbacks.length ? notice('sprite-fallback', 'error', icon, galSpriteFallbackTitle(spriteFallbacks),
            spriteFallbacks.map(row => ({ text: galSpriteFallbackLine(row, nameOf) }))) : null,
        nameConflicts.length ? notice('name-conflict', 'error', icon, (globalThis.__dshTavernT?.("stageNotices.677b355c") ?? "人物重名"), nameConflicts.map(conflict => ({ text: '「' + conflict.name + '」',
            links: h('span', { className: 'fork-gal-runtime-links' }, conflict.figures.map(figure => onOpenFigure
                ? h('button', { key: figure.packId + '/' + figure.figureId, type: 'button', className: 'fork-gal-runtime-action', 'data-action': 'open-figure',
                    title: (globalThis.__dshTavernT?.("stageNotices.4d9193fd") ?? "在素材库中打开"), onClick: event => { event.preventDefault(); event.stopPropagation(); onOpenFigure(figure); } }, figure.name + ' · ' + figure.packName)
                : h('span', { key: figure.packId + '/' + figure.figureId }, figure.name + ' · ' + figure.packName))) }))) : null,
        cgNotice ? notice('cg-gallery', 'error', icon, cgNotice) : null,
        sceneError ? notice('scene', 'error', icon, (globalThis.__dshTavernT?.("stageNotices.118e262c") ?? "画面载入失败"), [{ text: galSceneFailureText(sceneError), raw: String(sceneError) }],
            onReloadScene ? h(GalSceneReload, { onReload: onReloadScene }) : null) : null);
}

return {useCapabilityNotice, useVoiceStatus, useNameConflicts, openLibrary:nameConflictSource?.openLibrary || null, Status:GalRuntimeStatus, Retry:GalRetryBody, useSpriteFallbacks:useGalSpriteFallbacks, dispose() {
    if (disposed) return;
    disposed = true; galNoticeFolds.open.clear(); notifiedSessions.clear();
    const errors = [];
    for (const stop of [...pendingNotices]) { try {stop();} catch (error) {errors.push(error);} }
    pendingNotices.clear();
    if (errors.length) throw new AggregateError(errors, "Stage notice cleanup failed");
}};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageNotices};
