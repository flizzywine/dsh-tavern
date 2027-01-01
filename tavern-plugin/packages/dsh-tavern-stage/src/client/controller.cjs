// Complete stage controller. Display/runtime collaborators come from this plugin activation.
function createStageController({React:react,window,document,views:stageViews,navigation,services,legacy,options}) {
const {useLiveView,storyTurn,useCoordination:useTavernCoordination,rpc,phoneCall:readPhoneCall,
    dialogue:{color:bubbleColor,displayName:bubbleDisplayName,moodBadge:bubbleMoodBadge,moods:bubbleMoodList,actor:stageActorCharacter},
    figures:{layers:createPackSceneLayers,performance:packPerformanceScene,render:packFigureRenderInputs,reactions:packFigureReactions},
    modClients,narration:stageNarrationPresentation,offstage:stageOffstage,skinFigures:stageSkinFigures,phoneBeat:phoneModBeat,ClipStatus,playEvents}=services;
const optimisticRegen=services.optimisticRegen && typeof services.optimisticRegen.subscribe==='function' && typeof services.optimisticRegen.get==='function'
    ? services.optimisticRegen
    : {subscribe:()=>()=>{},get:()=>null};
const packStillMedia=services.figures.still;
// galVisitCount: navigation.visit, read here because GalStage's own `navigation` (its paging ref) shadows the parameter.
const {galActive,galMenuRequest,visit:galVisitCount,getEntryPage:galEntryPage}=navigation;
const galCurrentEntry=()=>navigation.getEntry(),galHoldLeave=hold=>navigation.holdLeave(hold);
const voicePlayer=options.speech?.player,bubbleCharacter=options.speaker?.character,figureLatin=options.speaker?.latin,galQuoted=options.backlogView?.galQuoted;
const forkForeground=options.sceneServices?.foreground,forkLipSync=options.sceneServices?.lipSync,forkStageAudio=options.mixer?.audio,forkUiSfx=options.widgets?.sounds;
const stageSfx=stageViews.sfx,stageEntries=options.widgets?.entries,stageEntryContextType=legacy.entryContext,createStageEntryStore=legacy.entryStore;
const {StageWaitLines,StageWaitStop,waitLines:STAGE_WAIT_LINES,episode:stageWaitLinesEpisode,Icon}=options.choices || {};
const useFigureTextContrast=options.backlogView?.useFigureTextContrast;
const useSpeakerColors=options.backlogView?.useResolvedSpeakerColors || (() => null);
const stagePageHeldTail=options.subtitles?.heldTail,STAGE_PERFORMANCE_CORE=options.performances?.core;
const stagePerformanceKindOf=(...args)=>options.runtimeProtocol.performanceKindsKernel.stagePerformanceKindOf(...args);
const {stageEffectResolve,stageSafety}=options.effects?.policy || {};
const stageTextScaleOf=options.configText?.scaleOf;
const useStageFilm=()=>React.useSyncExternalStore(legacy.film.subscribe,legacy.film.get);
const useStageReading=()=>React.useSyncExternalStore(options.entrance.reading.subscribe,options.entrance.reading.get);
const useStageQuality=()=>React.useSyncExternalStore(stageViews.quality.subscribe,stageViews.quality.get);
const stageSessions={get:id=>stageViews.sessions.get(id),get owner(){return stageViews.sessions.owner;},get resourceOwner(){return stageViews.sessions.resourceOwner;}};
const {Event}=window;
const matchMedia=(...args)=>window.matchMedia(...args),queueMicrotask=fn=>window.queueMicrotask(()=>{if(!closed)fn();});
let closed=false;const cleanups=new Set(),timers=new Map(),foregroundTimers=new Set();
function clean(actions){const errors=[];for(const action of actions)try{action();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Stage controller cleanup failed');}
function own(cleanup){let live=true;const release=()=>{if(!live)return;live=false;cleanups.delete(release);cleanup();};cleanups.add(release);return release;}
function effect(hook,setup,deps){hook(()=>{if(closed)return;const cleanup=setup();if(typeof cleanup==='function')return own(cleanup);},deps);}
const React={...react,useEffect:(setup,deps)=>effect(react.useEffect,setup,deps),useLayoutEffect:(setup,deps)=>effect(react.useLayoutEffect,setup,deps),
useSyncExternalStore:(subscribe,get,...rest)=>react.useSyncExternalStore(react.useCallback(listener=>closed?()=>{}:own(subscribe(listener)),[subscribe]),get,...rest)};
const setTimeout=(fn,ms)=>{if(closed)return null;const id=window.setTimeout(()=>{timers.delete(id);if(!closed)fn();},ms);timers.set(id,()=>window.clearTimeout(id));return id;};
const clearTimeout=id=>{timers.delete(id);window.clearTimeout(id);};
// 卡片页面 with an icon (status-panel.cjs, card-status-panel.js CARD_PAGE_ICONS): one top-bar button each, after the mods'
// launcher; its shortcut is named in the title. ctx.cardPages: {pages, open(id), openId} of the stage on screen.
// The stage control ids of the registered top-bar entries whose control is named for what it does (hud stageControls).
const STAGE_ENTRY_CONTROLS = Object.freeze({background: 'place', bgm: 'music', sound: 'mixer'});
// Where a top-bar popover a card's control opened stands on a card-chrome phone screen (themes.css «card chrome»): under the
// anchor element (over it when the anchor sits in the stage's lower half), on the anchor's side of the stage; without an anchor
// at the stage's top right. Set on the bar in its own units (a docked stage is scaled).
const CHROME_ANCHOR_GAP = 6;
function stageChromeAnchor(bar, anchor) {
    for (const side of ['top', 'bottom', 'left', 'right']) bar.style.removeProperty('--fk-chrome-anchor-' + side);
    if (!anchor) return;
    const box = bar.getBoundingClientRect(), stage = bar.parentElement.getBoundingClientRect(), at = anchor.getBoundingClientRect();
    const k = box.width ? bar.offsetWidth / box.width : 1, set = (side, px) => bar.style.setProperty('--fk-chrome-anchor-' + side, px === 'auto' ? px : Math.round(px * k) + 'px');
    if (at.top + at.height / 2 > stage.top + stage.height / 2) { set('top', 'auto'); set('bottom', box.bottom - at.top + CHROME_ANCHOR_GAP); }
    else set('top', at.bottom - box.top + CHROME_ANCHOR_GAP);
    if (at.left + at.width / 2 > box.left + box.width / 2) { set('left', 'auto'); set('right', box.right - at.right); }
    else { set('right', 'auto'); set('left', at.left - box.left); }
}
// An open popover of the bar on a card-chrome screen that would cross the stage's side: moved in, its width kept.
const CHROME_ANCHOR_EDGE = 8;
function stageChromeFit(bar) {
    const popover = bar.querySelector(':scope > :is(.fork-gal-topleft, .fork-gal-topright) [data-level="popover"]');
    if (!popover) return;
    const box = bar.getBoundingClientRect(), at = popover.getBoundingClientRect(), k = box.width ? bar.offsetWidth / box.width : 1;
    if (at.left >= box.left + CHROME_ANCHOR_EDGE && at.right <= box.right - CHROME_ANCHOR_EDGE) return;
    const left = Math.max(CHROME_ANCHOR_EDGE, Math.min(at.left - box.left, box.width - at.width - CHROME_ANCHOR_EDGE));
    bar.style.setProperty('--fk-chrome-anchor-right', 'auto');
    bar.style.setProperty('--fk-chrome-anchor-left', Math.round(left * k) + 'px');
}
// cardPageControls: the same buttons as stage controls (stageControls below), page:<id> each.
function cardPageControls({pages,open,openId}) {
    return pages.filter(page => page.icon).map(page => ({id:'page:' + page.id, page:page.id, icon:page.icon, active:openId === page.id,
        label:page.label + (page.shortcut ? '（' + page.shortcut.toUpperCase() + '）' : ''), onSelect:() => open(page.id)}));
}
// skinPageButtons: the skin's drawn page buttons (art.pages, stageSkinArt pageButtons) bound to this card's pages - one per
// icon, for the first page that declares it; a drawn icon no page declares stays away.
function skinPageButtons(drawn, cardPages) {
    if (!drawn?.length) return [];
    const controls=cardPageControls(cardPages);
    return drawn.flatMap(button => {
        const control=controls.find(entry => entry.icon === button.icon);
        return control ? [{...button, page:control.page, label:control.label, lit:control.active}] : [];
    });
}
function GalCardPageEntries(cardPages) {
    // a page the skin draws as its own button (art.pages; cardPages.drawn: those page ids) is not repeated in the top bar
    const shown=cardPageControls(cardPages).filter(control => !cardPages.drawn?.includes(control.page));
    options.widgets?.report?.('card-pages',{available:shown.length>0});
    return shown.map(control => React.createElement('button',{key:control.page,type:'button',className:'fork-gal-page-entry','data-page':control.page,title:control.label,'aria-label':control.label,'aria-pressed':control.active,
        onClick:event => { event.stopPropagation(); control.onSelect(); event.currentTarget.blur(); }},React.createElement(Icon,{name:control.icon,size:16})));
}
if (stageEntries) own(stageEntries.register({id:'card-pages',priority:85,group:'feature',icon:'card',label:'卡片页面',render:ctx => ctx.cardPages ? React.createElement(GalCardPageEntries,ctx.cardPages) : null}));
const VOICE_GIVE_UP_MS=10000;
function foregroundTimeout(fn,ms){if(closed)return null;const id=forkForeground.setTimeout(()=>{foregroundTimers.delete(id);if(!closed)fn();},ms);foregroundTimers.add(id);return id;}
const useBgManualScene=(...args)=>legacy.background(...args);
const useWidgetTheme=(...args)=>legacy.widgetTheme(...args);
const useCgStage=(...args)=>stageViews.cg.useStage(...args);
const useGalEntry=(...args)=>stageViews.admission.useEntry(...args);
const useGalEntryLoader=(...args)=>stageViews.admission.useLoader(...args);
const useModPerformances=(...args)=>stageViews.modSurface.usePerformances(...args);
const usePerformanceLayer=(...args)=>stageViews.performanceSurface.useLayer(...args);
const usePhoneSettings=(...args)=>stageViews.sourceWidgets.usePhoneSettings(...args);
const useSkinLeave=(...args)=>stageViews.transitions.useLeave(...args);
const useSkinParts=(...args)=>stageViews.transitions.useParts(...args);
const useSkinSweep=(...args)=>stageViews.transitions.useSweep(...args);
const useStageConfigSkin=(...args)=>stageViews.skinResources.useConfig(...args);
const useStageConsumers=(...args)=>stageViews.displayConsumers.useConsumers(...args);
const useStageEntrance=(...args)=>stageViews.entrance.useEntrance(...args);
// sessionId → the stage entry (navigation.visit()) whose showOn page was handled: a remount, a round change or a settings
// toggle within the same entry from text mode does not show it again.
const cardPageVisits = new Map();
const useStageLoadProgress=(...args)=>stageViews.progress.useProgress(...args);
const useStagePerformanceKinds=(...args)=>stageViews.runtimeUi.usePerformanceKinds(...args);
const useStagePosition=(...args)=>stageViews.position.usePosition(...args);
const useStageRuntime=(...args)=>stageViews.runtimeUi.useRuntime(...args);
const useStageSelector=(...args)=>stageViews.runtimeUi.useSelector(...args);
const useStageSkin=(...args)=>stageViews.skinPresentation.useSkin(...args);
// The stage HUD slots (features.cjs huds; a countdown): each view's useSlot(props) returns {shown,element,onInputActivity,fallbackRef}; the
// controller merges them: shown if any is, every element, every input callback, the first fallbackRef.
const useStageHuds=props=>{const list=stageViews.huds.map(view=>view.useSlot(props));return {
    shown:list.some(item=>item.shown),elements:list.map(item=>item.element),
    onInputActivity:(...args)=>{for(const item of list)item.onInputActivity?.(...args);},fallbackRef:list.find(item=>item.fallbackRef)?.fallbackRef};};
// The stage features that take the stage over for a performance (features.cjs takeovers; a full-screen text card): each view's
// useStage({sessionId,reducedMotion,blocked}) returns {accepts,play,skip,cancel,up,busy,node}, and the controller drives them as one.
const useStageTakeovers=props=>{const list=stageViews.takeovers.map(view=>view.useStage(props));return {
    accepts:performance=>list.some(item=>item.accepts(performance)),play:(effect,options)=>list.find(item=>item.accepts(effect.performance)).play(effect,options),
    skip:()=>list.some(item=>item.skip()),cancel:()=>{for(const item of list)item.cancel();},up:list.some(item=>item.up),busy:list.some(item=>item.busy),
    node:React.createElement(React.Fragment,null,...list.map(item=>item.node))};};
const useWidgetStage=(...args)=>stageViews.sourceWidgets.useStage(...args);
const stageVoiceAvailable=(...args)=>stageViews.speech.available(...args);
const stageVoiceHandle=(...args)=>stageViews.speech.handle(...args);
const stageVoiceWindowFromIndex=(...args)=>stageViews.speech.window(...args);
// The round's text marks per page (features.cjs textMark, text-marks.cjs): a paragraph's marks are found in its pages
// joined, so words that run over a page break are covered on both pages. -> [{ranges}] by page.
function stageTextMarkPages(pages, direction, kinds) {
    if (!kinds?.length) return pages.map(() => ({ranges:[]}));
    const byPara = new Map();
    for (const page of pages) { if (!byPara.has(page.anchor.para)) byPara.set(page.anchor.para, []); byPara.get(page.anchor.para).push(page.text); }
    const marks = new Map([...byPara.keys()].map(para => [para, stageTextMarks.textMarksAt(direction, para, kinds)])), seen = new Map();
    return pages.map(page => {
        const para = page.anchor.para, index = seen.get(para) || 0, own = marks.get(para);
        seen.set(para, index + 1);
        return {ranges:own.length ? stageTextMarks.textMarkPageRanges(byPara.get(para), index, own) : []};
    });
}
// The round's text marks per page and where their taps are kept, from the runtime state (useStageRuntime or the store's
// snapshot): [{ranges, place}] by page. One authority for the marks a page draws and the cover of its voice - the page's own
// voice (its replay control, AUTO's wait) and the voice the runtime plays when the page is shown (display-consumers.cjs
// voiceCover) - so the line that sounds is the line AUTO waits for, its covered words heard as noise.
function stageTextMarkCovers(sessionId, state) {
    const pages = stageTextMarkPages(state.text.pages, state.director, stageViews.textMarks), turn = state.source?.turn;
    const at = {sessionId, turn:state.textIndex.get(turn)?.nativeTurn ?? turn, source:state.director.token?.sourceKey || ''};
    return state.text.pages.map((page, index) => ({ranges:pages[index].ranges, place:{...at, para:page.anchor.para}}));
}
// A page's voice over its covered words (speech.cjs covered: a covered name is heard as noise, never as words).
// text: the words the view shows; cover: the page's {ranges, place} (stageTextMarkCovers).
function stageTextMarkVoice(voice, text, cover) {
    return voice && cover.ranges.length ? {...voice, cover:{text, ranges:cover.ranges, place:cover.place}} : voice;
}
// A leased line's own marks (StageScene lines[].marks): drawn by the text mark kind that declares lease (features.cjs), as a
// director's mark of that kind is - the same Mark, ranges and voice cover - its taps kept by the line's id. -> {ranges, place}.
function stageLeaseTextMarks(sessionId, row) {
    const kind = row.marks ? stageViews.textMarks?.find(item => typeof item.lease === 'function') : null;
    if (!kind) return {ranges:[], place:null};
    const marks = row.marks.map((mark, index) => ({modId:kind.modId, commandId:kind.command, params:kind.lease(mark), quote:mark.quote, index, kind}));
    return {ranges:stageTextMarks.textMarkPageRanges([row.text], 0, marks), place:{sessionId, line:row.lineId}};
}
// The voice the runtime plays as a page is shown (display-consumers.cjs play): the shown page's voice over its covered words.
function stageShownVoice(sessionId, state, value, anchor) {
    const index = state.text.pages.findIndex(page => page.anchor.paragraphId === anchor.paragraphId && page.anchor.offset === anchor.offset);
    return index < 0 ? value : stageTextMarkVoice(value, state.text.pages[index].text, stageTextMarkCovers(sessionId, state)[index]);
}
// The marks of a text a view shows, drawn by their mods' Mark (place: where the taps are kept, still: reduced motion).
function stageTextMarkRender(ranges, place, still) {
    return ranges.map(range => ({start:range.start, end:range.end,
        render:(text, key) => React.createElement(range.mark.kind.Mark, {key, mark:range.mark, text, place, still})}));
}
const galCallView=(...args)=>stageViews.sceneMath.galCallView(...args);
const stageHistoryModPlays=(...args)=>stageViews.runtimeKernel.stageHistoryModPlays(...args);
const galPlaceholderFace=(...args)=>stageViews.placeholderFace(...args);
const skinTxLeaveMs=(...args)=>stageViews.transitions.leaveMs(...args);
const applyStageSkinMode=(...args)=>stageViews.skin.applyStageSkinMode(...args);
const stageSkinBacklog=(...args)=>stageViews.skin.stageSkinBacklog(...args);
const stageSkinMenuTint=(...args)=>stageViews.skin.stageSkinMenuTint(...args);
const stageSkinMode=(...args)=>stageViews.skin.stageSkinMode(...args);
const stageSkinMotionKeyframes=(...args)=>stageViews.skin.stageSkinMotionKeyframes(...args);
const stageSkinTint=(...args)=>stageViews.skin.stageSkinTint(...args);
const stageSkinVoiceBox=(...args)=>stageViews.skin.stageSkinVoiceBox(...args);
function CgGallery(props){return React.createElement(stageViews.gallery.Gallery,props);}
function GalBoxFrame(props){return React.createElement(stageViews.BoxFrame,props);}
function GalConfigScreen(props){return React.createElement(stageViews.configScreen.Screen,props);}
function GalEntryOverlay(props){return React.createElement(stageViews.admission.Overlay,props);}
function GalNarrationLines(props){return React.createElement(stageViews.NarrationLines,props);}
function GalScene(props){return React.createElement(stageViews.scene.Scene,props);}
function GalSide(props){return React.createElement(stageViews.Side,props);}
function GalTitle(props){return React.createElement(stageViews.Title,props);}
function GalTypewriter(props){return React.createElement(stageViews.Typewriter,props);}
function GalWidgets(props){return React.createElement(stageViews.widgets.Widgets,props);}
function SkinSweep(props){return React.createElement(stageViews.transitions.Sweep,props);}
function StageSkinCursor(props){return React.createElement(stageViews.skinCursor.Cursor,props);}
function StageSkinFrame(props){return React.createElement(stageViews.skinFrame.Frame,props);}
// Host chat snapshots and canonical direction projection enter through this adapter.
function useGalPlayerInputs(sessionId, useChat) {
    const nodes = useChat ? useChat(snapshot => snapshot && snapshot.legacy && snapshot.legacy.nodes || null) : null;
    const live = useLiveView(sessionId, "gal-backlog");
    const view = live && live.view;
    return React.useMemo(function () {
        const sources = view && view.inputSources;
        return stageViews.backlogRows.galPlayerInputs(nodes, dsh => storyTurn(view, dsh),
            dsh => sources && Object.prototype.hasOwnProperty.call(sources, String(dsh)) && sources[dsh] != null ? String(sources[dsh]) : null);
    }, [nodes, view]);
}
function GalBacklog(props) {
    const inputs=useGalPlayerInputs(props.sessionId,props.useChat);
    const chatId=useLiveView(props.sessionId,"gal-backlog")?.view?.chatId || "";
    const sessionRuntime=stageViews?.sessionRuntime;
    const readDirection=React.useMemo(()=>props.readDirection ? async request=>{
        const value=await props.readDirection(request);
        const projected=value.token ? await sessionRuntime?.projectDirection(value,{sessionId:props.sessionId,turn:request.turn}) : null;
        return projected ? {...value,entries:projected.entries} : value;
    } : null,[props.sessionId,props.readDirection,sessionRuntime]);
    return stageViews ? React.createElement(stageViews.backlogView.Backlog,{...props,inputs:props.lease ? STAGE_LEASE_NO_INPUTS : inputs,chatId,readDirection}) : null;
}

// Stage lease (舞台借用): while a gameMode view leases this session's stage (the host's in-memory stageLeases, entry.js),
// its lines are the pages read through this controller - the skin's text box, AUTO, SKIP, LOG and the stage speech
// handle. The story's position is never touched (no navigation, bookmark or read mark), so releasing the lease shows the
// story page it left. The reading cursor is bookmarked per lease (session · owner) in browser storage; nothing is written
// to the director, the persistent stage state or the Story Timeline.
// story: {pages, page, setPage, markRead} - the story reading the lease stands in for while it is held.
const STAGE_NO_LEASE = Object.freeze({subscribe:()=>()=>{},get:()=>null,layerOpen:()=>false}), STAGE_NO_LENT = Object.freeze([]), NO_PARTS = Object.freeze([]);
const stageNoRoundAction = () => null;
const STAGE_LEASE_NO_INPUTS = Object.freeze({}), STAGE_LEASE_NO_ROUNDS = new Map();
// The same seating rule selects the entry assets and the actors sent to the renderer.
function stageLeaseActors(view, read, value, narrow) {
    if (!value || !view.borrow && narrow && value.area?.narrow === 'hidden') return [];
    const actors = view.scene.actors;
    const rule = {speakerOnly:view.lease?.scene.speakerOnly === true, sceneAliases:value.cast || actors.map(actor => actor.alias)};
    return value.characters.map(({alias}) => ({...actors.find(actor => actor.alias === alias), id:alias}))
        .filter(actor => stageViews.lease?.stands(read, actor, rule) && actor.id !== value.waiting);
}

// Project the whole table once (leaseTable); prepare the opening cast first, then warm the rest without another RPC.
// cueLook: a one-shot cue's look while it plays, worn over the scene's own look.
function useStageLeaseAssets(sessionId, view, source, assetRevision, cueLook, {rootRef, narrow, projection, setProjection, visible}) {
    const line = view.leasing ? view.pages[view.page] : null;
    const names = view.scene?.hudNames || [];
    const table = view.leasing ? stageViews.lease?.table(view.lease.scene, names) : [];
    // A line may change the background (lines[].background); the lines after it keep it, the ones before show the scene's.
    const sceneLines = view.lease?.scene.lines || [];
    let background = view.lease?.scene.background;
    for (let index = Math.min(view.page, sceneLines.length - 1); index >= 0; index -= 1) if (sceneLines[index].background !== undefined) { background = sceneLines[index].background; break; }
    // names: every name the lease shows; the ones the card's cast does not know come back lent from the library (lent).
    // look / sfx: the card's own mood look and one-shot sound, checked by the projection (stage-lease-projection.js leaseExtras)
    const raw = view.lease?.scene || {};
    // the lines' 数据删除 marks (lines[].marks), checked by the projection against their own line's words
    const marks = sceneLines.filter(line => Array.isArray(line.marks) && line.marks.length).map(line => ({line:line.id, text:line.text, marks:line.marks}));
    // A game following its director (lease.game.director: the game view's stage, plugin-game-mode.js): the host fills what the card leaves
    // out from the record the game shows now - background, look, outfits, and the cast when the card gives no actors.
    const director = view.lease && !view.borrow && view.lease.game?.director ? {cast:raw.actors === undefined} : null;
    const request = {sessionId, actors:table, names, ...(view.scene?.figures ? {figures:view.scene.figures} : {}), ...(background === undefined ? {} : {scene:background}), ...(director ? {director} : {}),
        ...(cueLook || raw.look ? {look:cueLook || raw.look} : {}), ...(raw.sfx ? {sfx:raw.sfx} : {}), ...(raw.actorsArea ? {actorsArea:raw.actorsArea} : {}), ...(marks.length ? {marks} : {})};
    const key = view.leasing && source ? JSON.stringify([view.key, source.authorityEpoch, assetRevision, view.scope.changes.serial, request, director ? view.lease.game.director.digest : null]) : '';
    const [loaded, setLoaded] = React.useState(null);
    const warm = React.useRef(null);
    const progress = stageViews.progress.store;
    React.useEffect(() => {
        if (!key) { setProjection(null); setLoaded(null); return; }
        const id = Symbol();
        let cancelled = false;
        progress.begin(view.key, id);
        // Resolve names before selecting the visible cast: a borrowed speaker's alias only exists in this answer.
        stageViews.lease?.project(request).catch(error => {
            if (!cancelled) console.warn('Stage lease projection', error);
            return null;
        }).then(value => {
            if (!cancelled) setProjection({key, id, scope:view.scope, value});
        });
        return () => { cancelled = true; progress.end(view.key, id); };
    }, [key]);
    const current = key && projection?.key === key ? projection : null;
    function openingRows(value, nodes) {
        const standing = new Set(stageLeaseActors(view, line, value, narrow).map(actor => actor.id));
        // Speakers from the history are in the table too. Only the card's mounted, visible faces belong to this frame.
        const faces = new Set(nodes.filter(node => node.getClientRects().length).map(node => node.dataset.leaseFace));
        const shown = new Set((value.lent || []).filter(row => faces.has(row.name) || row.alias === line?.alias).map(row => row.alias));
        return {characters:value.characters.filter(row => standing.has(row.alias)), avatars:value.avatars.filter(row => shown.has(row.alias))};
    }
    React.useEffect(() => {
        if (!current) return;
        const {id, value} = current;
        if (!value) { progress.end(view.key, id); setLoaded({key, scope:view.scope, value:null}); return; }
        const owner = stageSessions.resourceOwner, authority = JSON.stringify([sessionId, source.authorityEpoch]);
        const abort = new AbortController(), {signal} = abort, pins = [];
        // Even a cached bundle still needs a new GPU model on re-entry. Keep offstage rows out of figurePreload until reveal.
        const {characters:actors, avatars} = visible ? value : openingRows(value, [...rootRef.current.querySelectorAll('[data-lease-face]')]);
        progress.plan(view.key, id, {background:value.scene, avatars, ...Object.fromEntries(actors.map(row => ['figure:' + row.alias, row]))}, {isPrepared:item => owner.isPrepared(item, authority)});
        async function prepare(item, group) {
            if (!item) return null;
            try {
                const onResource = group === 'avatars' ? (media, error) => progress.resource(view.key, id, media, error) : undefined;
                const pin = await owner.prepare(item, authority, {signal, onResource});
                if (signal.aborted) { pin.release(); return null; }
                pins.push(pin);
                if (group && group !== 'avatars') progress.settle(view.key, id, group);
                return pin.value;
            } catch (error) {
                if (!signal.aborted) {
                    console.warn('Stage lease media', error, error.budget);
                    if (group && group !== 'avatars') progress.settle(view.key, id, group, true);
                }
                return null;
            }
        }
        const batch = (rows, group) => Promise.all(rows.map(row => prepare(row, group(row)))).then(results => results.filter(Boolean));
        const patch = change => {
            if (!signal.aborted) setLoaded(old => old?.key === key ? {...old, value:{...old.value, ...change(old.value)}} : old);
        };
        const ready = Promise.all([prepare(value.scene, 'background'), batch(actors, row => 'figure:' + row.alias), batch(avatars, () => 'avatars')]);
        const sound = prepare(value.sfx);
        ready.then(([scene, characters, avatars]) => {
            if (signal.aborted) return;
            progress.end(view.key, id);
            // The runtime belongs to the cast even if the background could not be prepared.
            setLoaded({key, scope:view.scope, value:{...value, table:value.characters, core:value.scene?.core, scene, characters, avatars, sfx:null}});
            if (value.sfx) sound.then(sfx => patch(() => ({sfx})));
        });
        // A new speaker or a HUD mount need not change the projection. Promote only those rows from the warm queue.
        const started = new Set([...actors, ...avatars]), pending = new Set();
        warm.current = (wanted = value, displayed) => {
            let ready = true;
            for (const field of ['characters', 'avatars']) for (const row of wanted[field]) {
                if (!started.has(row)) {
                    started.add(row);
                    if (displayed) pending.add(row);
                    prepare(row).then(result => {
                        if (!result) { pending.delete(row); return; }
                        patch(old => {
                            const all = new Map([...old[field], result].map(item => [item.alias, item]));
                            return {[field]:value[field].map(item => all.get(item.alias)).filter(Boolean)};
                        });
                    });
                }
                // A successful prepare still needs its React commit; a failed row stays a stand-in.
                if (displayed && pending.has(row)) {
                    if (displayed[field].some(item => item.alias === row.alias)) pending.delete(row);
                    else ready = false;
                }
            }
            return ready;
        };
        return () => { warm.current = null; abort.abort(); pins.forEach(pin => pin.release()); };
    }, [current]);
    React.useEffect(() => { if (visible) warm.current?.(); }, [visible, current]);
    // Within one lease the last projection stays while the next (a line's background, a new seat) loads.
    const value = React.useMemo(() => stageLeaseSelection(loaded, view.scope), [loaded, view.scope]);
    const borrowed = useStageLeaseLine(sessionId, view, source, assetRevision, value, line);
    const openingReady = nodes => !current?.value || loaded?.key !== key || warm.current(openingRows(current.value, nodes), value);
    return {borrowed, openingReady, pending:!!key && (loaded?.key !== key || !!borrowed?.waiting)};
}

// The line read on its speaker's projected figure: a Live2D or Spine figure turns to the line's emotion on the client
// (lease-scene.cjs leaseLineFigure); a still is projected for it - the speaker alone, a small request kept per speaker and
// emotion for the lease (LEASE_STILLS_KEPT, the oldest released first). Until its still is ready the speaker does not stand
// (waiting: its alias), so the table's picture of another emotion never shows for a moment; a still that fails to project
// leaves the table's.
const LEASE_STILLS_KEPT = 8;
function useStageLeaseLine(sessionId, view, source, assetRevision, value, line) {
    const speaker = value && line?.kind === 'line' && line.alias && line.mood !== undefined ? value.characters.find(figure => figure.alias === line.alias) || null : null;
    const stillMood = speaker?.form === 'sprite' && speaker.spriteResolution?.requestedEmotion !== line.mood ? line.mood : null;
    const figures = view.scene?.figures;
    const scope = view.leasing && source ? JSON.stringify([view.key, source.authorityEpoch, assetRevision, view.scope.changes.serial, figures || null]) : '';
    const want = scope && stillMood !== null ? JSON.stringify([line.name, speaker.alias, stillMood]) : '';
    const [stills, setStills] = React.useState(() => ({scope:'', rows:new Map()}));
    const held = React.useRef(new Map());
    React.useEffect(() => () => { for (const prepared of held.current.values()) prepared.release(); held.current.clear(); }, [scope]);
    React.useEffect(() => {
        if (!want || stills.scope === scope && stills.rows.has(want)) return;
        const abort = new AbortController(), [name, alias, mood] = JSON.parse(want);
        const settle = figure => setStills(old => {
            const rows = new Map(old.scope === scope ? old.rows : []);
            rows.set(want, figure);
            for (const key of rows.keys()) {
                if (rows.size <= LEASE_STILLS_KEPT) break;
                rows.delete(key); held.current.get(key)?.release(); held.current.delete(key);
            }
            return {scope, rows};
        });
        const request = {sessionId, actors:[{name, emotion:mood}], names:[name], ...(figures ? {figures} : {}), scene:null};
        stageViews.lease?.project(request).then(value => {
            const figure = value?.characters.find(row => row.alias === alias);
            return figure && !abort.signal.aborted ? stageSessions.resourceOwner.prepare(figure, JSON.stringify([sessionId, source.authorityEpoch]), {signal:abort.signal}) : null;
        }).then(prepared => {
            if (abort.signal.aborted) { prepared?.release(); return; }
            if (prepared) held.current.set(want, prepared);
            settle(prepared?.value || null);
        }).catch(error => {
            if (abort.signal.aborted) return;
            console.warn('Stage lease still', error);
            settle(null);
        });
        return () => abort.abort();
    }, [want, scope]);
    const still = want && stills.scope === scope ? stills.rows.get(want) : undefined;
    return React.useMemo(() => {
        if (!speaker) return value;
        if (want && still === undefined) return {...value, waiting:speaker.alias};
        const shown = still || stageViews.lease?.lineFigure(speaker, line.mood);
        return shown ? {...value, characters:value.characters.map(figure => figure === speaker ? shown : figure)} : value;
    }, [value, speaker, line?.mood, want, still]);
}

// A seat's alias survives a change of person. Retire the old seat immediately, both in the
// projection (speech) and in the separately prepared media, without blanking the rest of the table.
function stageLeaseSelection(snapshot, scope) {
    if (!snapshot?.value || !scope || snapshot.scope.key !== scope.key || snapshot.scope.epoch !== scope.epoch) return null;
    const {value, scope:before} = snapshot;
    if (before === scope) return value;
    const changed = name => {
        const a = before.figures && Object.hasOwn(before.figures, name) && before.figures[name];
        const b = scope.figures && Object.hasOwn(scope.figures, name) && scope.figures[name];
        return a && b ? a.packId !== b.packId || a.figureId !== b.figureId || a.outfitKey !== b.outfitKey
            || before.changes.packs.get(a.packId) !== scope.changes.packs.get(b.packId) : Boolean(a) !== Boolean(b);
    };
    const retired = new Set((value.lent || []).filter(row => changed(row.name)).map(row => row.alias));
    const keep = row => !retired.has(row.alias);
    return {...value, lent:value.lent?.filter(keep), characters:value.characters.filter(keep), avatars:value.avatars.filter(keep),
        table:value.table?.filter(keep), issues:value.issues?.filter(row => !changed(row.name))};
}

function useStageLease({sessionId, config, voiceAvailable, story, lent = STAGE_NO_LENT, projection, epoch}) {
    const source = stageViews.lease || STAGE_NO_LEASE;
    const subscribe = React.useCallback(changed => source.subscribe(sessionId, changed), [source, sessionId]);
    const lease = React.useSyncExternalStore(subscribe, () => source.get(sessionId));
    const figures = lease?.scene.figures;
    const borrow = lease?.props?.borrow || null;
    const key = lease ? JSON.stringify(borrow ? [sessionId, lease.owner, borrow.id] : [sessionId, lease.owner]) : '';
    // The host publishes library changes even for packs not bound to this card. The director's revision need not move.
    const [changes, setChanges] = React.useState(() => ({serial:0, packs:new Map()}));
    React.useLayoutEffect(() => {
        if (!figures || !source.packs) return;
        const ids = new Set(Object.values(figures).map(ref => ref?.packId).filter(Boolean));
        if (!ids.size) return;
        return source.packs.subscribe(event => {
            const reset = event?.type === 'reset';
            if (!reset && !ids.has(event?.packId)) return;
            setChanges(old => {
                const serial = old.serial + 1, packs = new Map();
                for (const id of ids) packs.set(id, reset || id === event.packId ? serial : old.packs.get(id));
                return {serial, packs};
            });
        });
    }, [source, figures]);
    const scope = React.useMemo(() => key ? {key, epoch, figures, changes} : null, [key, epoch, figures, changes]);
    const selected = React.useMemo(() => stageLeaseSelection(projection, scope), [projection, scope]);
    if (projection) lent = selected?.lent || STAGE_NO_LENT;
    const characters = config.characters;
    // a lent row is a picked figure (figures[name]) or one the projection found in the library by the name alone (byName)
    const rows = React.useMemo(() => {
        const lentRows = lent.filter(row => {
            if (row.byName) return !figures || !Object.hasOwn(figures, row.name);
            const ref = figures && Object.hasOwn(figures, row.name) && figures[row.name];
            return ref && ref.packId === row.ref.packId && ref.figureId === row.ref.figureId;
        }).map(row => ({alias:row.alias, actorKey:row.alias, name:row.name, aliases:[], enabled:true, lent:true, ref:row.ref, color:row.color, voice:row.voice?.voiceId || '',
            voiceKey:row.voice?.voiceKey || null, voiceLanguage:row.voice?.language, voiceLang:row.voice?.language, emotions:row.emotions}));
        return figures ? lentRows : [...(characters || []).map(row => ({...row, actorKey:row.alias})), ...lentRows];
    }, [figures, characters, lent]);
    const voiceConfig = React.useMemo(() => figures || rows.some(row => row.lent) ? {...config, characters:rows} : config, [figures, config, rows]);
    // A line's emotion word resolves against its speaker's own 差分 (a lent figure's emotions ride on its row), for the figure
    // shown and the voice mood alike.
    const scene = React.useMemo(() => lease ? source.scene(lease.scene, {rows, config:voiceConfig}) : null, [lease, rows, voiceConfig]);
    const lines = lease && lease.scene.lines || [];
    const pages = React.useMemo(() => scene ? scene.pages.map((row, index) => {
        const line = lines[index], paragraphId = 'lease:' + row.lineId, cover = stageLeaseTextMarks(sessionId, row);
        // An unresolved speaker keeps the line and its name, with no figure and no voice (row.voice null); a lent one speaks
        // with its pack's voice, or silently when the pack binds it none. Its marks cover its words and its voice.
        return {kind:line.speaker ? 'line' : 'narration', text:row.text, alias:row.voice?.alias, name:line.speaker || undefined, mood:row.emotion, tag:row.tag, badge:row.badge, beat:row.beat, offstage:row.offstage === true, light:row.light,
            textbox:line.textbox !== false, lineId:row.lineId, para:index + 1, anchor:{para:index + 1, paragraphId}, pending:line.pending === true, textMarks:cover.ranges, textMarkPlace:cover.place,
            voice:!line.pending && row.voice ? stageVoiceHandle(sessionId, stageTextMarkVoice(row.voice, row.text, cover), voiceConfig, paragraphId, voiceAvailable) : null};
    }) : null, [scene, sessionId, voiceConfig, voiceAvailable]);
    // A story's borrow is read once per scene it plays: its own key, never bookmarked.
    // key -> {read: the last line read, index: the line shown, waiting: the line count the reader turned past the end at}
    const [marks, setMarks] = React.useState(() => new Map());
    const bookmarkKey = borrow ? '' : 'dsh-tavern:stage-lease-position:' + key;
    const saved = React.useMemo(() => {
        if (!key || !bookmarkKey) return null;
        try { return JSON.parse(window.localStorage.getItem(bookmarkKey) || 'null'); } catch (_) { return null; }
    }, [bookmarkKey]);
    const kept = key ? marks.get(key) || saved : null;
    // A cursor whose line has gone (the game replaced its lines) starts the reading again.
    const mark = kept && (kept.read === null || lines.some(line => line.id === kept.read)) ? kept : null;
    // An announcement already performed by the game stays in the backlog and can be visited explicitly.
    // Consume it only on arrival, never by moving a reader away from a page they chose.
    const cursor = lease ? source.cursor(mark ? mark.read : null, lines) : 0;
    let firstUnread = cursor;
    while (lines[firstUnread]?.delivered === true) firstUnread++;
    const last = Math.max(0, lines.length - 1);
    // A game can retire old lines as it appends. Resume after the last read id, not at the old array length:
    // even an unchanged length can contain several unread lines. A pending page has not been read yet.
    const passedEnd = mark && mark.waiting !== null && mark.read !== null && mark.index < mark.waiting;
    const delivered = firstUnread > cursor && (!mark || mark.waiting !== null);
    const resume = passedEnd || delivered ? firstUnread : mark?.waiting;
    const index = !lease ? 0 : Math.min(resume ?? mark?.index ?? firstUnread, last);
    const waiting = resume != null && lines.length <= resume;
    const update = patch => {
        const next = {read:mark ? mark.read : null, index, waiting:waiting ? resume : null, ...patch};
        // Commit at the reading action: leaving the stage can unmount this hook immediately.
        if (bookmarkKey) try { window.localStorage.setItem(bookmarkKey, JSON.stringify(next)); } catch (_) {}
        setMarks(old => new Map(old).set(key, next));
    };
    if (!lease) return {leasing:false, lease:null, borrow:null, scene:null, key:'', pages:story.pages, page:story.page, setPage:story.setPage, markRead:story.markRead,
        pastEnd:null, waiting:false, read:null, isRead:() => false};
    const readAt = firstUnread - 1;
    return {leasing:true, lease, borrow, scene, key, pages, page:index, scope, selected, castConfig:voiceConfig,
        setPage:next => { if (!lines[next]?.pending) update({index:next, waiting:null}); else update({index:next, waiting:next}); },
        // (also settles a read-on index into the cursor; an unchanged mark is not rewritten)
        markRead:() => { if (lines[index] && (index > readAt || !mark || mark.index !== index)) update({read:lines[Math.max(index, readAt)].id, index}); },
        pastEnd:() => update({waiting:lines.length, ...(lines.length && !lines[last].pending ? {read:lines[last].id, index:last} : {})}),
        waiting,
        read:{lineId:readAt >= 0 ? lines[readAt].id : null, unread:lines.length - firstUnread},
        isRead:at => at <= readAt};
}

// Play events (tavernUi.onPlayEvent): how long a page was read, in visible time only, and the AUTO / skip switches.
// paused: the page is not being read (box hidden, backlog, config, gallery, still streaming); its time is not counted.
function usePlayPageEvents(sessionId, turn, page, version, paused, skipping, auto) {
    React.useEffect(() => {
        if (!turn || paused) return;
        let started = document.hidden ? null : window.performance.now(), elapsed = 0;
        function pause() { if (started !== null) { elapsed += window.performance.now() - started; started = null; } }
        function visibility() { if (document.hidden) pause(); else started = window.performance.now(); }
        function commit() {
            pause();
            if (elapsed > 0) playEvents.emit('page', sessionId, { turn, page, dwellMs: Math.round(elapsed), skipped: skipping });
            elapsed = 0;
        }
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pagehide', commit);
        return () => { commit(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', commit); };
    }, [sessionId, turn, page, version, paused, skipping]);
    const previous = React.useRef({ auto: false, skipping: false });
    React.useEffect(() => {
        if (auto !== previous.current.auto) playEvents.emit(auto ? 'auto_on' : 'auto_off', sessionId, { turn });
        if (skipping && !previous.current.skipping) playEvents.emit('skip', sessionId, { turn });
        previous.current = { auto, skipping };
    }, [sessionId, turn, auto, skipping]);
}

function GalStage(props) {
    const phoneModCall=readPhoneCall?.() || null;
    const h = React.createElement;
    const sessionId = props.sessionId;
    // Leaving or failing the stage must not leave its music playing over ordinary chat; opening it again resumes.
    // The hold is not the player's pause, so a reload or reopened chat plays again (bgm.cjs away).
    React.useEffect(() => {
        const bgm = stageViews.bgm;
        if (bgm.get().sessionId === sessionId) bgm.away(false);
        return () => { if (bgm.get().sessionId === sessionId) bgm.away(true); };
    }, [sessionId]);
    const runtime = useStageRuntime(sessionId);
    const partsMap = React.useMemo(() => new Map([...runtime.textIndex.values()].flatMap(row => (row.unloaded ? [{scope:'unloaded:' + row.turn,turn:row.turn,segments:[],unloaded:true}] : row.parts).map(part => [part.scope, part]))), [runtime.textIndex]);
    const config = props.data && props.data.config || { characters: [] };
    const [, redraw] = React.useState(0);
    // The voice player notifies on every clip it prepares, fails or retires for any line; the stage draws again only
    // when what it shows of the line on screen changes (galVoiceView, kept below once the line is known).
    const voiceSeen = React.useRef({voice:null,view:''});
    React.useEffect(() => voicePlayer.subscribe(() => { if (galVoiceView(voicePlayer, voiceSeen.current.voice) !== voiceSeen.current.view) redraw(n => n + 1); }), []);
    const grouped = React.useMemo(() => stageViews.position.turnIndex(partsMap ? Array.from(partsMap.values()) : []), [partsMap]);
    const turns = Array.from(runtime.textIndex.keys()).sort((a, b) => a - b);
    const latestTurn = runtime.latestSource?.turn || turns[turns.length - 1] || 0;
    if (latestTurn && !turns.includes(latestTurn)) turns.push(latestTurn);
    // The active session string does not change when an entry targets an already mounted stage.
    const entry = React.useSyncExternalStore(galActive.subscribe, () => {const entry = galCurrentEntry(); return entry?.sessionId === sessionId ? entry : null;});
    const initial = React.useMemo(() => ({ saved: stageViews.position.readBookmark(sessionId), entry }), [sessionId]);
    const turn = runtime.source?.turn || latestTurn;
    const target = entry;
    const viewed = runtime.source;
    const resumeReady = true;
    const parts = grouped.get(turn) || [];
    const voiceAvailable = stageVoiceAvailable();
    // the mods' text marks over this round's words (features.cjs textMark, text-marks.cjs): each page carries its ranges,
    // and its voice covers the marked words with noise.
    const textMarkCovers = stageTextMarkCovers(sessionId, runtime);
    const storyPages = runtime.text.pages.map((page, index) => ({...page, para:page.anchor.para, textMarks:textMarkCovers[index].ranges, textMarkPlace:textMarkCovers[index].place,
        voice:stageVoiceHandle(sessionId,stageTextMarkVoice(page.voice,page.text,textMarkCovers[index]),config,page.anchor.paragraphId,voiceAvailable)}));
    const turnIndex = turns.indexOf(turn);
    const [restored, setRestored] = React.useState(null);
    const restoreLoading = React.useRef(null);
    const [storyPage, setStoryPage, savedPosition, markStoryRead] = useStagePosition(sessionId,runtime,parts,storyPages,
        {restored:restored === sessionId, onSelect:() => setRestored(sessionId)});
    const [openedReader, setOpenedReader] = React.useState(null);
    const [readerState, setReaderState] = React.useState(null);
    const readerPanel = openedReader?.sessionId === sessionId ? openedReader : null;
    const reader = readerPanel && readerState;
    const readerPages = React.useMemo(() => (reader?.lines || []).map((line, index) => ({
        kind: line.speaker ? 'line' : 'narration', text: line.text, alias: line.alias, name: line.speaker,
        lineId: line.id, para: index + 1, anchor: {para: index + 1, paragraphId: line.id, offset: 0},
    })), [reader?.lines]);
    // While a gameMode view leases the stage its lines are the pages read here (useStageLease); the story keeps its place.
    // The names the lease's presentation lent from the library (useStageLeaseAssets below), kept for the next reading.
    const [leaseProjection, setLeaseProjection] = React.useState(null);
    const gameLease = useStageLease({sessionId, config, voiceAvailable, projection:leaseProjection, epoch:runtime.source?.authorityEpoch, story:{pages:storyPages, page:storyPage, setPage:setStoryPage, markRead:markStoryRead}});
    const leaseView = readerPanel ? {
        leasing: true, scene: {actors: []}, key: readerPanel.pageId + ':' + (reader?.section || ''),
        pages: readerPages, page: reader?.index || 0, waiting: !reader?.canAdvance,
        setPage: index => { if (index !== reader?.index) reader?.command('select', index); },
        markRead() {}, pastEnd: () => { if (reader?.canAdvance) reader.command('next'); }, isRead: () => false,
    } : gameLease;
    const leaseLent = leaseView.selected?.lent || STAGE_NO_LENT;
    const leaseIssues = leaseView.selected?.issues;
    const lineConfig = leaseView.scene?.figures ? leaseView.castConfig : config;
    // The player's own submit (scene.input.onSubmit) stands as the line read on into until the card appends it, like a story's
    // sending: the card withdraws the input first and appends the player's line a moment later, and the text box must not
    // fall back to the last line (the previous speaker) between the two.
    const [leaseSent, setLeaseSent] = React.useState(null);
    const sentLines = gameLease.lease?.scene.lines.length ?? 0;
    const sentAfter = gameLease.lease?.scene.lines.at(-1)?.id;
    const leaseSentLive = Boolean(leaseSent && !readerPanel && gameLease.leasing && !gameLease.borrow && leaseSent.key === gameLease.key && leaseSent.after === sentAfter);
    // the card answered with something else to do (its input again, or choices): the sent line stands no longer
    const leaseSentOn = leaseSentLive && !gameLease.scene?.input && !gameLease.scene?.choices?.length;
    const leasePages = React.useMemo(() => leaseSentOn ? [...gameLease.pages, {kind:'line', text:leaseSent.text, name:leaseSent.name, alias:leaseSent.alias, offstage:true, tag:leaseSent.tag, badge:leaseSent.badge,
        lineId:'sent:' + sentLines, para:sentLines + 1, anchor:{para:sentLines + 1, paragraphId:'lease:sent'}, pending:false, voice:null}] : null, [leaseSentOn, leaseSent, gameLease.pages, sentLines]);
    const leasing = leaseView.leasing, pages = leasePages || leaseView.pages, page = leasePages ? sentLines : leaseView.page, setPage = leaseView.setPage, markRead = leaseView.markRead;
    React.useEffect(() => {
        if (!leaseSent) return;
        if (!leaseSentLive) { setLeaseSent(null); return; }
        if (gameLease.scene?.input) { if (leaseSent.gone) setLeaseSent(null); } else if (!leaseSent.gone) setLeaseSent({...leaseSent, gone:true});
    }, [leaseSent, leaseSentLive, Boolean(gameLease.scene?.input)]);
    // The reading's identity in page keys: the round, or the lease (its pages are not the round's).
    const readTurn = leasing ? 'lease:' + leaseView.key : turn;
    React.useLayoutEffect(() => {
        if (restored === sessionId) return;
        const saved = initial.saved;
        if (!initial.entry && saved && latestTurn < (saved.latestSeenTurn || saved.turn)) return;
        const selected = stageViews.position.resumeTurn(saved,turns,initial.entry), row = runtime.textIndex.get(selected);
        if (row?.unloaded) {
            const key = sessionId + ':' + selected;
            if (restoreLoading.current !== key) {
                restoreLoading.current = key;
                void stageSessions.owner.navigate(sessionId,selected,saved?.page || 0,selected === latestTurn && !initial.entry,initial.entry?.para,!initial.entry);
            }
            return;
        }
        if (!row) return;
        let textDigest = null;
        const digestOf = () => textDigest === null ? (textDigest = stageViews.position.digest(row.parts)) : textDigest;
        if (!stageViews.position.ready(initial.entry ? null : saved,selected,row.parts,row.text.pages,digestOf)) return;
        const index = initial.entry?.para ? row.text.pages.findIndex(page => page.anchor.para >= initial.entry.para) :
            stageViews.position.restore(saved,selected,row.text.pages.length,digestOf(),row.text.pages).page;
        // A restored position (reload) shows its history page still (it never auto-plays); an explicit entry is a jump.
        stageSessions.owner.navigate(sessionId,selected,Math.max(0,index || 0),selected === latestTurn && !initial.entry,initial.entry?.para,!initial.entry);
        setRestored(sessionId);
    },[sessionId,runtime.textIndex,latestTurn,restored]);
    const [transition, setTransition] = React.useState(null);
    const transitioning = !leasing && transition === turn;
    const playerInputs = useGalPlayerInputs(sessionId, props.choiceProps && props.choiceProps.useChat);
    const film = useStageFilm();
    const textScales = useStageReading().textScale;
    const subtitles = stageViews.subtitles.useSubtitles(film, pages, page, sessionId + ":" + readTurn, config.stage && config.stage.theme, textScales, !transitioning);
    const card = subtitles.card;
    const lastCard = card >= subtitles.cards.length - 1;
    const [textComplete, setTyped] = React.useState(false);
    // A HUD announcement has no typewriter to finish. Keep ordinary page turns and AUTO.
    const hudLine = leasing && !readerPanel && pages[page]?.textbox === false;
    const typed = hudLine || textComplete;
    React.useLayoutEffect(function () { setTyped(false); }, [sessionId, turn, runtime.source?.generation]);
    // Taking the lease starts its line untyped; releasing it shows the story page it left as it was, typed.
    const leaseShown = React.useRef(leaseView.key);
    React.useLayoutEffect(function () {
        if (leaseShown.current === leaseView.key) return;
        leaseShown.current = leaseView.key;
        setTyped(!leasing); setEndedAt(null);
    }, [leaseView.key]);
    // A new page types normally, except when a rolling window moved the already visible submission to a new index.
    React.useLayoutEffect(function () {
        if (!leasing) return;
        const sameSubmission = leaseSent?.key === leaseView.key && leaseSent.gone && pages[page]?.name === leaseSent.name && pages[page]?.text === leaseSent.text;
        setTyped(leaseSentOn || Boolean(sameSubmission));
    }, [leasing && page]);
    const readingPage = transitioning ? { kind: "transition", para: pages[page]?.para || 1, text: playerInputs[turns[turnIndex + 1]] || (globalThis.__dshTavernT?.("stageController.df3beac7") ?? "（这一轮没有可显示的玩家输入）") } : pages[page] || null;
    // the player's input page (「你 · 第 N 轮」) is paginated by the same pager into cards that fit the
    // box (kinsoku, balanced last card); paging forward and back walks its cards like any page's (go). The input shows
    // at most stageViews.subtitles.inputCards cards, the last one ending in 「……」 when the input needs more; the backlog keeps it whole.
    const inputSubtitles = stageViews.subtitles.useSubtitles(film, transitioning ? [readingPage] : [], 0, sessionId + ":" + turn + ":input", config.stage && config.stage.theme, textScales, transitioning, stageViews.subtitles.inputCards);
    const inputCard = transitioning ? inputSubtitles.card : 0, inputLast = inputCard >= inputSubtitles.cards.length - 1;
    const textRef = React.useCallback(node => { subtitles.textRef(node); inputSubtitles.textRef(node); }, [subtitles.textRef, inputSubtitles.textRef]);
    const streaming = leasing ? pages.at(-1)?.pending === true : parts.some(part => part.streaming);
    // only a clip export (clip-render.js) replays a round, from its starting state,
    // everything as if live (stage-runtime.cjs mode 'replay'); the player has no replay (removed 回放本轮)
    // and history reading never plays.
    const replaying = runtime.cursor.mode === 'replay', presenting = runtime.cursor.mode === 'history' ? 'history' : 'live';
    // The latest round's last line is on screen (complete). The end panel waits for the player to turn past it (atEnd below).
    const atLastLine = leasing ? Boolean(readingPage && !readingPage.pending) && lastCard && page >= pages.length - 1
        : !replaying && turn === latestTurn && !transitioning && !streaming && lastCard && page >= pages.length - 1 && (!readingPage || !readingPage.pending);
    // the position the player turned past the last line at; any
    // other position (another page or card, a new generation, a reopened round) has not been turned past.
    const [endedAt, setEndedAt] = React.useState(null);
    const endKey = sessionId + ":" + readTurn + ":" + (runtime.source?.generation ?? "") + ":" + page + ":" + card;
    // A card page's fillInput (page action 'fill'): once the jump lands on the latest round's last line, the round reads as
    // ended so the end panel's 自由输入 shows the text at once.
    const endOnArrival = React.useRef(false);
    React.useEffect(() => { if (endOnArrival.current && atLastLine && turn === latestTurn) { endOnArrival.current = false; setEndedAt(endKey); } }, [atLastLine, turn, latestTurn, endKey]);
    const stageConfig = config.stage || {};
    const offstage = stageOffstage(config);
    const [sceneVisit, setSceneVisit] = React.useState(0);
    const [forwardReading, setForwardReading] = React.useState(false);
    // After a choice is sent, the old turn stays on screen until the reply starts streaming;
    // show a "writing" state so the stage never looks stuck.
    const useSession = props.choiceProps && props.choiceProps.useSession;
    const running = useSession ? useSession(snapshot => snapshot.running === true) : false;
    // Where the reader stands in the round, for the mods' parts: a tool result called for partway through the reply shows
    // where the text goes on after the call (its `at`; a check's dice fall on that page, mods/dice place.js). para: this
    // page's paragraph (0 while a page turns); first: its first page; end: the complete round's last page; start: the round's
    // first page; units: its paragraphs so far; `running`: a reply is being written. null while a lease reads.
    const placePara = transitioning ? 0 : pages[page]?.para || 0, placeEnd = !streaming && !(running && turn === latestTurn) && page >= pages.length - 1;
    const readerPlace = React.useMemo(() => leasing ? null : {turn: runtime.textIndex.get(turn)?.nativeTurn || 0, para: placePara,
        first: pages.findIndex(row => row.para === placePara) === page, end: placeEnd, start: page === 0, units: runtime.text.units?.length || 0, streaming, running},
        [leasing, runtime.text.units, runtime.textIndex, turn, streaming, running, placeEnd, placePara, page, pages]);
    // the system-menu action shares upstream settlement activity.
    const regenerationActivity = useTavernCoordination(sessionId, String(running) + ":" + latestTurn);
    // the worldbook prefilter yields to any other task and never blocks the player (as in
    // describeTavernActivity); counting it flipped 重新生成 on and off at every turn end.
    const regenerationBusy = regenerationActivity.view?.activity?.role !== "worldbook-filter" && (regenerationActivity.view?.activity?.busy || regenerationActivity.view?.activity?.phase === "pending");
    const awaitingText = galAwaitingText(regenerationActivity.view?.activity);
    const bodyFailure = useStageSelector(sessionId, state => state.interrupted && state.cursor.mode !== 'history');
    // The failed attempt is a native turn the host replays (the chat's 重新生成本轮); a rejected send has none.
    const bodyRetry = useStageSelector(sessionId, state => state.retryable) && typeof props.replayFailed === 'function' ? () => props.replayFailed(sessionId) : null;
    const [waiting, setWaiting] = React.useState(null); // { turn, text, seen }
    // a submit holds the wait until the reply has a page to
    // read - on the submitting turn and on the new turn before its first page - so no frame between them falls back to
    // the box's normal (empty) state.
    const sending = Boolean(waiting && (waiting.turn === turn || !readingPage)) || (running && atLastLine && !streaming);
    const receivedDirection = {...runtime.director, status:runtime.director.phase === 'partial' ? 'running' : runtime.director.phase};
    const regenerateBlocked = Boolean(!latestTurn || running || streaming || regenerationBusy || ["running", "partial"].includes(receivedDirection?.status));
    const entryKey = sessionId + ':' + sceneVisit;
    const accepted = runtime.accepted;
    const interopNotice = useCapabilityNotice(sessionId, runtime.cursor.mode === 'live', accepted.scene?.interopNotices);
    // with 「导演布景」 off the scene shows the manual picture; director state is untouched.
    // The game's lease (not a plugin reader's stand-in) names the assets.
    const [cueLook, setCueLook] = React.useState(null); // the one-shot cue's look while it plays (scene cue, below)
    const rootRef = React.useRef(null), revealHeldRef = React.useRef(false), leaseFrame = React.useRef(null);
    const loadGate = useGalEntry(runtime.store, rootRef, revealHeldRef, leaseFrame);
    const entrance = useStageEntrance(runtime.store, stageConfig.entrance, loadGate);
    const entryGate = entrance.gate;
    const narrow = useGalNarrow(); // the one stage breakpoint, 640px
    const {borrowed, openingReady, pending:leasePending} = useStageLeaseAssets(sessionId, gameLease, runtime.source, runtime.director.assetRevision,
        gameLease.leasing && !gameLease.borrow ? cueLook : null, {rootRef, narrow, projection:leaseProjection, setProjection:setLeaseProjection, visible:entryGate.visible});
    // A story's borrow that names no background (yet) keeps the story's own scene behind its lines.
    const borrowKeepsScene = Boolean(leaseView.borrow && leaseView.lease.scene.background === undefined && !leaseView.lease.scene.lines.slice(0, page + 1).some(line => line.background !== undefined));
    const pack = {state:accepted.layout?.state || accepted.scene?.state, scene:useBgManualScene(sessionId, leasing && !borrowKeepsScene ? borrowed?.scene : accepted.scene), characters:leasing ? borrowed?.characters || [] : accepted.figures || [],
        avatars:(leaseView.scene?.figures ? borrowed?.avatars : accepted.avatars) || [], widgets:accepted.widgets || [],
        audio:{music:accepted.music,soundscape:accepted.ambience,sfx:[]}, core:leasing ? borrowed?.core || '' : accepted.layout?.core || accepted.scene?.core || ''};
    const entryLoader = useGalEntryLoader(entrance.active ? null : stageConfig.skin);
    // the current load's real progress (stage-load-progress.cjs).
    const loadProgress = useStageLoadProgress(gameLease.leasing ? gameLease.key : sessionId);
    const sceneHolding = !entryGate.visible;
    // The session's performance kinds (core and the installed managed mods'), read into the runtime as the stage opens.
    const performanceKinds = useStagePerformanceKinds(sessionId, runtime.store);
    const firstRun = useGalFirstRunHints(entryGate.visible, rootRef, turn + ':' + page);
    // the page shown at the entry reveal; figures that finish loading while it is still the
    // page on screen fade in (the scene keeps snapping figures that were ready at the reveal).
    const entryPage = React.useRef(null);
    React.useEffect(function () {
        if (!waiting) return;
        if (waiting.turn !== turn && readingPage) { setWaiting(null); return; }
        if (running && !waiting.seen) { setWaiting(current => current ? { ...current, seen: true } : null); return; }
        if (!running && waiting.seen) { setWaiting(null); return; }
        // submit acknowledgement bookkeeping is not a presentation timer.
        if (!waiting.seen) { const timer = setTimeout(() => setWaiting(null), 15000); return () => clearTimeout(timer); }
    }, [waiting, running, turn, Boolean(readingPage)]);
    React.useEffect(function () {
        if (!waiting || waiting.leaving !== true) return undefined;
        const timer = setTimeout(() => setWaiting(current => current && current.leaving ? { ...current, leaving: false } : current), 180);
        return () => clearTimeout(timer);
    }, [waiting && waiting.leaving]);
    // The completed previous page must not hide the submit acknowledgement.
    // Once the new source has text it always wins, even without any direction.
    const optimisticRegenPhase = React.useSyncExternalStore(
        optimisticRegen.subscribe,
        () => optimisticRegen.get(sessionId),
        () => optimisticRegen.get(sessionId)
    );
    const optimisticRegenActive = !leasing && turn === latestTurn && !(streaming && readingPage);
    const regenLeaving = optimisticRegenActive && optimisticRegenPhase === "leaving";
    const regenWaiting = optimisticRegenActive && optimisticRegenPhase === "settled";
    const sendLeaving = !leasing && Boolean(waiting && waiting.leaving === true && waiting.turn === turn && !(streaming && readingPage));
    const boxLeaving = regenLeaving || sendLeaving;
    const prevRegenPhaseRef = React.useRef(null);
    const prevWaitingTurnRef = React.useRef(null);
    const [regenRestoring, setRegenRestoring] = React.useState(false);
    React.useEffect(function () {
        const previous = prevRegenPhaseRef.current;
        const prevWaitingTurn = prevWaitingTurnRef.current;
        prevRegenPhaseRef.current = optimisticRegenPhase;
        prevWaitingTurnRef.current = waiting ? waiting.turn : null;
        const regenCancelled = Boolean(previous && !optimisticRegenPhase && !streaming && !leasing);
        const sendCancelled = Boolean(prevWaitingTurn !== null && !waiting && prevWaitingTurn === turn && !streaming && !leasing);
        if (regenCancelled || sendCancelled) {
            setRegenRestoring(true);
            const timer = setTimeout(() => setRegenRestoring(false), 220);
            return () => clearTimeout(timer);
        }
        if (optimisticRegenPhase || waiting) setRegenRestoring(false);
        return undefined;
    }, [optimisticRegenPhase, waiting, turn, streaming, leasing]);
    const awaiting = !leasing && (regenWaiting || (!boxLeaving && (sending && (!streaming || !readingPage) || !readingPage && runtime.indicators.writing)));
    // while the body is written the text box rotates the wait lines shared with
    // the choice panel (wait-lines.js); each wait opens on its own line and keeps its cycle across re-renders.
    const writingWaitRef = React.useRef(null);
    if (!awaiting) writingWaitRef.current = null;
    else if (!writingWaitRef.current) writingWaitRef.current = stageWaitLinesEpisode(null, "writing");
    // the stage notice is one block with two layers - the page layer
    // 「正在生成演出…」 (indicators.awaitingDirection) and under it the round's phase 「正在生成正文…」 / 「正在生成后续演出…」
    // (indicators.roundPhase) on whatever page of the round is read. Before the first page the text box's wait owns the stop.
    const roundPhase = awaiting ? null : runtime.indicators.roundPhase;
    // 停止 while the round works - on the text box's wait, or on
    // the round line once a page shows (StageWaitStop, wait-lines.js). The host stops the run and withdraws the
    // uncommitted pick (round-history interrupt: the failed-tail clearing of 撤回这条输入), so the stage lands back on
    // the end of the previous round - its last page, typed, the same choices live again; typed or edited words wait in
    // 自由输入. A body that committed first is a Round and stays (nothing is withdrawn); the same stop cancels its staging
    // (lib/index.js interruptTurn: stageDirector.cancel), so later pages read with heuristic staging.
    const pickRef = React.useRef(null); // { text, offered } of the last pick sent from the stage
    const [stopping, setStopping] = React.useState(false);
    const [withdrawal, setWithdrawal] = React.useState(null); // { branch, text, landed, done }
    const interruptTurn = props.choiceProps && props.choiceProps.interruptTurn;
    const stopReply = typeof interruptTurn === "function" && (awaiting || roundPhase) ? async function () {
        if (stopping) return;
        forkUiSfx.play("cancel");
        setAuto(false); setSkipping(false);
        setStopping(true);
        const branch = runtime.source && runtime.source.branchId;
        const view = await interruptTurn(sessionId);
        setStopping(false);
        if (!view || !view.withdrawn) return;
        const pick = pickRef.current;
        pickRef.current = null;
        setWaiting(null);
        setWithdrawal({ branch, text: pick && pick.offered ? "" : String(view.clearedInput || pick && pick.text || ""), landed: false, done: false });
    } : null;
    // The withdrawal changes the stage branch (suppressed turns are part of its context); on the new branch the latest turn
    // is the previous round: go to its last page once, and count it as read there so its choices come straight back.
    React.useEffect(function () {
        if (leasing || !withdrawal || withdrawal.done || running || !runtime.source || runtime.source.branchId === withdrawal.branch || turn !== latestTurn) return;
        if (!withdrawal.landed) {
            setWithdrawal({ ...withdrawal, landed: true });
            if (pages.length > 1) stageSessions.owner.navigate(sessionId, turn, -1, true);
            return;
        }
        if (page >= pages.length - 1) { setTyped(true); setEndedAt(endKey); setWithdrawal({ ...withdrawal, done: true }); }
    }, [withdrawal, running, runtime.source, turn, latestTurn, page, pages.length]);
    const current = readingPage;
    // A new chat with no round at all (runtime `empty`: a blank opening started with 「跳过设定，直接开始」) is the same: nothing
    // to read, so the end panel's 自由输入 takes the player's first message.
    const openingOnly = !leasing && !current && atLastLine && !awaiting && Boolean(runtime.source || runtime.empty);
    const figureRecord = receivedDirection;
    const direction = receivedDirection;
    const [hidden, setHidden] = React.useState(false);
    // A CG that arrives while reading forward is first seen alone: the box is hidden and the line's voice and typing wait for the next click (cgHeld).
    const [cgHeld, setCgHeld] = React.useState(false);
    // the box's slot for the choices wait (gal-choices.js portals it here).
    const [choiceWaitSlot, setChoiceWaitSlot] = React.useState(null);
    const [auto, setAuto] = React.useState(false);
    // AUTO, and a round streaming with voice, start the next line from a timer, not a tap: the mixer stays awake for them
    // (stage-audio.js keepAwake; iOS may not resume a suspended context without a gesture).
    const audioOwner = React.useRef({}).current, audioAwake = auto || (streaming && voiceAvailable);
    React.useEffect(() => { forkStageAudio.keepAwake(audioOwner, audioAwake); return () => forkStageAudio.keepAwake(audioOwner, false); }, [audioAwake]);
    // Skip is either latched (the SKIP control) or held (Ctrl down, like most galgames).
    const [skipLatch, setSkipping] = React.useState(false);
    const [skipHeld, setSkipHeld] = React.useState(false);
    const skipping = skipLatch || skipHeld;
    // the round is read to its end - the end panel (choices, their 生成选项 wait, 自由输入) is up,
    // and auto / skip have nothing left. One rule for every skin: the last line stays on screen with its voice until the player
    // turns past it like any other page (click / key / wheel: go below; auto after the voice and the usual auto wait). Skip
    // passes it at once, in the same frame (no frame of the last line without the panel; skip plays no voice). A round with
    // nothing to read (openingOnly) is at its end.
    // A lease is at its end once the reader turned past its last line (pastEnd) until the game appends more.
    const atEnd = leasing ? atLastLine && (leaseView.waiting || (!readerPanel && skipping)) : atLastLine && (!readingPage || endedAt === endKey || skipping);
    function turnPastEnd() {
        if (leasing) { leaseView.pastEnd(); return; }
        setEndedAt(endKey);
        if (endedAt === endKey || !atLastLine || !readingPage || pageOpen || !cardPages?.openingEndPage ||
            runtime.textIndex.get(turn)?.body?.greeting !== true) return;
        openCardPage(cardPages.openingEndPage);
    }
    // A story's borrow read to its end: its choices wait there; one without choices gives the stage back.
    const borrowEnded = Boolean(leaseView.borrow && atEnd);
    // A game lease's own turn (scene.choices, scene.input: lease-scene.cjs) once its lines are read past their end: the skin's
    // choice rows, and the text box turned into the player's line.
    // A game lease whose scene says textbox: false is a whole-stage screen once its lines are read (at once when it has none):
    // no text box, choices or input, its HUD from the top bar down. Its lines read in the text box first, and a jump back to
    // one of them (履历) brings the text box back.
    const leaseActionReady = leasing && !readerPanel && (!pages.length || atEnd);
    // A card's own overlay the player opened (scene overlay: true - an identity sheet, a rule book, a result looked at again)
    // takes the whole stage at once, unread lines or not: the reading waits where it is (no page turn, AUTO, SKIP or voice),
    // the stage's top bar and drawn buttons step aside, and the overlay's own close is the only one on screen. Closing it
    // gives the text box back on the line it left.
    const leaseOverlay = leasing && !readerPanel && leaseView.scene?.overlay === true;
    // a card's popover is open (lease-hud.cjs useLayer): it keeps the keyboard, and no click or wheel turns the page under it
    const leaseLayerOpen = (stageViews.lease || STAGE_NO_LEASE).layerOpen;
    const leaseFull = leaseOverlay || (leaseActionReady && leaseView.scene?.textbox === false);
    // A whole-stage screen whose scene says chrome: 'card' draws the stage's top-bar controls itself (the hud's stageControls):
    // on a phone the stage draws none of its top bar there, on a desktop only its tools (stageToolsShown below; themes.css
    // «card chrome»). The bar's entries stay mounted, unseen on a phone, so a control pressed on the card opens just what the
    // bar's own button opens. While its lines read in the box, the bar is as ever.
    const leaseChromeCard = leaseFull && !leaseOverlay && leaseView.scene?.chrome === 'card';
    const leaseTurn = leaseActionReady && !leaseView.borrow ? leaseView.scene : null;
    const leaseChoices = !leaseFull && leaseTurn?.choices?.length ? leaseTurn.choices : null;
    const offeredLeaseInput = !leaseFull && leaseTurn?.input && stageViews.lease?.Input ? leaseTurn.input : null;
    // (the submit is stood in for by the player's own line until the card appends it: leaseSent above)
    const leaseInput = offeredLeaseInput ? {...offeredLeaseInput, async onSubmit(text) {
        setLeaseSent({key:gameLease.key, after:sentAfter, text, name:offeredLeaseInput.name, alias:leaseTurn.inputAlias, tag:offeredLeaseInput.tag, badge:offeredLeaseInput.badge, gone:false});
        try {
            const result = await offeredLeaseInput.onSubmit(text);
            if (result === false) setLeaseSent(null);
            return result;
        } catch (error) { setLeaseSent(null); throw error; }
    }} : null;
    // The menu with the player's own line is up (drawn below).
    const leaseInputUp = Boolean(leaseInput && (typed || !current) && !hidden);
    // scene.input.since: the line the player's turn starts after. While the menu stands on that line or one before it (no line
    // of the game's has come since), the text box gives way to the menu (themes.css --gal-box-yield) rather than show a line the
    // game has moved past; a line appended after it reads as ever. The reading, its bookmark and 履历 are untouched.
    const leaseSince = leaseInputUp && leaseInput.since != null ? pages.findIndex(entry => entry.lineId === leaseInput.since) : -1;
    // sinceYields: the turn has moved past the line in the box; its speaker steps down with it (the figures below, owner 12-19)
    // and the box stays drawn, empty, under the menu (is-since, themes.css --gal-box-empty)
    const sinceYields = leaseSince >= 0 && page <= leaseSince;
    const boxYields = hudLine || sinceYields;
    // The player's typed line outlives its text box (lease-hud.cjs drafts): it waits while the box is put away - the card's
    // overlay, the reading panel, a jump back to a read line - and goes once the game's lease no longer offers that input (an
    // overlay up is not the turn moving on, whatever the card's scene leaves out meanwhile).
    const offeredInput = gameLease.borrow ? null : gameLease.scene?.input;
    const offeredInputKey = offeredInput ? stageViews.lease?.inputKey(offeredInput) : null;
    React.useEffect(() => { if (!gameLease.scene?.overlay) stageViews.lease?.settleDraft(sessionId, offeredInputKey); }, [sessionId, offeredInputKey, gameLease.scene?.overlay]);
    const [leaseChoicePending, setLeaseChoicePending] = React.useState(false);
    const pickLeaseChoice = id => {
        if (leaseChoicePending) return;
        setLeaseChoicePending(true);
        Promise.resolve().then(() => leaseTurn.onChoice(id)).catch(error => console.warn('Stage lease choice', error)).finally(() => setLeaseChoicePending(false));
    };
    React.useEffect(() => { if (borrowEnded && !leaseView.borrow.choices.length) leaseView.borrow.finish(); }, [borrowEnded, leaseView.key]);
    // The borrows hear whether a reply is being written here (none starts meanwhile: 等这一轮写完再开始).
    React.useEffect(() => { stageViews.lease?.borrows?.busy(sessionId, running); }, [sessionId, running]);
    React.useEffect(() => () => stageViews.lease?.borrows?.busy(sessionId, false), [sessionId]);
    // A card plugin's button beside the read latest round's choices (registerPanel roundAction): asked once the round is read
    // and nothing is being written; another reply of the round asks again. It never takes the choices' place or stops AUTO.
    const roundAction = (stageViews.statusPanel?.useRoundAction || stageNoRoundAction)(sessionId, runtime.textIndex.get(turn)?.nativeTurn ?? turn,
        String(runtime.source?.generation ?? '') + ':' + (runtime.director.token?.sourceKey || ''), Boolean(!leasing && atEnd && turn === latestTurn && !running && !streaming && props.Choices));
    // Backlog (gal-backlog.js): while open, auto and skip pause and the choices are hidden.
    const [backlog, setBacklog] = React.useState(false);
    const backlogClosedAt = React.useRef(0);
    // The remaining cues are speculative: they load after the entry, not in its six connections.
    React.useEffect(() => { if (entryGate.visible) forkUiSfx.preload(); }, [entryGate.visible]);
    // galgame UI cues (ui-sfx.js) on the user-facing open / close paths only.
    function openBacklog() { forkLipSync.wake(); forkUiSfx.play("open"); setHidden(false); setBacklog(true); }
    function closeBacklog() { forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setBacklog(false); }
    // Config screen (gal-config.js): pauses auto / skip like the backlog; closing returns focus to the opener.
    const [configOpen, setConfig] = React.useState(false);
    // gallery is a local modal, never a second stage cursor.
    const [galleryOpen,setGallery]=React.useState(false);
    // 卡片页面 (status-panel.cjs): the card's own pages, a local overlay like the gallery - a page's shortcut, its menu row or
    // its showOn entry open it; auto / skip pause while one is up. cardPages: {pages, fresh} (null: none or card mode;
    // undefined: not read yet, which holds the entry reveal so an entry page is decided before the stage shows).
    const cardPages = stageViews.statusPanel ? stageViews.statusPanel.usePages(sessionId) : null;
    const pageList = cardPages ? cardPages.pages : [];
    // openPage: the open page's id (null: none). Every overlay condition below reads pageOpen.
    const [openPage, setOpenPage] = React.useState(null);
    const openStageReader = React.useCallback((panel, pageId) => {
        setReaderState(null);
        setOpenedReader({...panel, pageId, sessionId});
        setOpenPage(null);
    }, [sessionId]);
    const openDeclared = openPage === null ? null : pageList.find(declared => declared.id === openPage) || null;
    const pageOpen = openDeclared !== null;
    // A full card page (size 'full') fills the stage: the scene under it stops drawing once settled, as under the handheld
    // phone (scene.cjs desc.covered), so the page's own frames do not share the display with figures and effects nobody sees.
    // entryCardPage: the page this visit's showOn entry opened, while it is the open one. It stands in front of a stage not
    // entered yet: its line waits for it (stageRevealed) and closing it is 返回主页面; continueGame() / fillInput enter.
    const [entryCardPage, setEntryCardPage] = React.useState(null);
    const entryOpen = pageOpen && entryCardPage === openPage;
    // a session whose card has no such page (or another session) has nothing open
    React.useEffect(() => { if (openPage !== null && !openDeclared) setOpenPage(null); }, [cardPages, openPage]);
    React.useEffect(() => { if (entryCardPage !== null && entryCardPage !== openPage) setEntryCardPage(null); }, [openPage, entryCardPage]);
    usePlayPageEvents(sessionId, leasing ? 0 : turn, page, runtime.source?.generation, hidden || backlog || configOpen || galleryOpen || pageOpen || streaming, skipping, auto);
    // 场景生图 (pictures.cjs, the core's useStagePictures): this round's pictures on its paragraphs. A ready one is a CG insert
    // page after its paragraph; one being drawn is the notice's 「正在生成 CG…」. A clip export records none, and while the
    // round streams nothing is placed (as in the chat). The insert is this view's state only: { key, list, index, delta, view, since }.
    const pictureState = stageViews.pictures && services.pictures ? services.pictures.use(sessionId, turn, runtime.text.units, !replaying && !streaming) : null;
    const pictureKey = sessionId + ':' + turn + ':' + (runtime.source?.generation ?? '');
    const [inserted, setInserted] = React.useState(null);
    // Only a page turn holds an insert page: another round, or a jump to another page (履历, a mode change), leaves it behind.
    React.useEffect(() => { setInserted(null); }, [pictureKey, page]);
    // insertPicture: the page's picture once it is ready; one AUTO met still being drawn shows nothing until it is.
    const insert = inserted && inserted.key === pictureKey ? inserted : null, insertPicture = insert ? stageViews.pictures.showable(pictureState?.items, insert.list[insert.index]) : null;
    // The insert page whose picture has loaded and shows (its page key); AUTO's wait starts there, not at the page turn.
    const insertPageKey = insertPicture ? insert.key + ':' + insertPicture.id : '';
    const [pictureShown, setPictureShown] = React.useState('');
    const [picturePaused, setPicturePaused] = React.useState(false);
    React.useEffect(() => { setPicturePaused(false); }, [auto, insertPageKey]);
    // the page that has just closed fades out for leaveMs over the stage (not when skipping or with reduced motion)
    const lastPicture = React.useRef(null), [leavingPicture, setLeavingPicture] = React.useState(null);
    // Mount the fading page before paint so the menu cannot flash between the two pages.
    React.useLayoutEffect(() => {
        if (insertPicture) { lastPicture.current = insertPicture; setLeavingPicture(null); return; }
        const gone = lastPicture.current; lastPicture.current = null;
        if (!gone || skipping || reading.reducedMotion === true) return;
        setLeavingPicture(gone);
        const timer = setTimeout(() => setLeavingPicture(null), stageViews.pictures.leaveMs);
        return () => clearTimeout(timer);
    }, [insertPageKey]);
    React.useEffect(() => { if (!insertPageKey) setPictureShown(''); }, [insertPageKey]);
    const pictureWorking = pictureState ? stageViews.pictures.working(pictureState) : null;
    // A picture finished after its page was read: 「CG 已生成 · 查看」 for a while; 查看 opens it where the reader is.
    const [pictureLate, setPictureLate] = React.useState(null);
    const seenPictures = React.useRef(null);
    React.useEffect(() => {
        if (!pictureState) return;
        const pending = new Set(pictureState.items.filter(item => item.state === 'pending').map(item => item.id));
        const seen = seenPictures.current;
        seenPictures.current = {key:pictureKey, pending};
        if (!seen || seen.key !== pictureKey) return;
        const late = stageViews.pictures.late(pictureState.items, seen.pending, pages[page]?.para || 1, atEnd);
        if (late) setPictureLate({key:pictureKey, picture:late});
    }, [pictureState, pictureKey]);
    const lateShown = pictureLate && pictureLate.key === pictureKey && !insert ? pictureLate : null;
    React.useEffect(() => { if (!lateShown) return; const timer = setTimeout(() => setPictureLate(null), 24000); return () => clearTimeout(timer); }, [lateShown]);
    // opened from the system menu's 回想 item (gal-menu.js), not from the control row.
    function openGallery() { setHidden(false); setGallery(true); }
    function closeGallery() { setGallery(false); backlogClosedAt.current = Date.now(); }
    function openCardPage(id) {
        if (!pageList.some(declared => declared.id === id)) return;
        if (readerPanel?.pageId === id) { forkUiSfx.play("close"); setOpenedReader(null); setReaderState(null); setAuto(false); return; }
        forkLipSync.wake(); forkUiSfx.play("open"); setHidden(false); setOpenPage(id);
    }
    function closeCardPage() { forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setOpenPage(null); }
    // 卡页面演出 (status-panel.cjs Performance): a mod overlay's cardPage.perform(pageId, cue) plays one of the card's pages
    // over the scene, above the text box; one at a time. perform({name, html, media}, cue) plays a sandboxed skin page.
    // Returns {done} or {skipped}; rejects if the source is missing, it cannot be read, or another performance is up.
    // The caller can then show what it would have shown without a performance. With options.holdLine, the line's typing,
    // voice and AUTO wait until the performance ends (the player's choice plays before the reply it opens).
    const [pagePerform, setPagePerform] = React.useState(null);
    const pagePerformNow = React.useRef(null), pageListNow = React.useRef(pageList);
    pageListNow.current = pageList;
    const cardPagePerformer = React.useMemo(() => Object.freeze({ perform(source, cue, options) {
        const skinPage = source && typeof source === 'object' ? source : null, pageId = skinPage ? String(source.name || '') : source;
        if (!skinPage && !pageListNow.current.some(declared => declared.id === pageId)) return Promise.reject(new Error('本卡没有页面「' + String(pageId) + '」'));
        if (pagePerformNow.current) return Promise.reject(new Error('舞台正在演另一段页面'));
        return new Promise((resolve, reject) => {
            const root = rootRef.current, box = root?.querySelector('.fork-gal-box');
            const bottom = root && box ? Math.max(0, root.getBoundingClientRect().bottom - box.getBoundingClientRect().top) : 0;
            const item = { key: sessionId + ':' + pageId + ':' + Date.now(), sessionId, pageId, skinPage, cue, region: { bottom }, holdLine: options?.holdLine === true,
                end: result => { if (pagePerformNow.current !== item) return; pagePerformNow.current = null; setPagePerform(null); if (result.failed) reject(new Error(result.failed)); else resolve(result); } };
            pagePerformNow.current = item;
            setPagePerform(item);
        });
    } }), [sessionId]);
    // another session ends what the last one was playing
    React.useEffect(() => () => { pagePerformNow.current?.end({ skipped: true }); }, [sessionId]);
    // A leasing game's HUD opens one of the card's pages (lease-hud.cjs openPage), as the menu's page:<id> row does.
    const openCardPageNow = React.useRef(openCardPage);
    openCardPageNow.current = openCardPage;
    const leaseOpenPage = React.useCallback(id => {
        const pageId = String(id ?? '');
        if (!pageListNow.current.some(declared => declared.id === pageId)) return Promise.reject(new Error('本卡没有页面「' + pageId + '」'));
        openCardPageNow.current(pageId);
        return Promise.resolve(true);
    }, []);
    // closing an entry page (×, Esc, the backdrop, close()) is not entering: 返回主页面, as the stage menu's row.
    function leaveEntryPage() { forkUiSfx.play("close"); props.onExit(); }
    // A page's DshCardPage actions (status-panel.cjs onAction): open(id) switches to another page; openSettings() opens the
    // stage's CONFIG over the page, which stays up behind it; fillInput(text) has handed the text to the 自由输入 draft
    // (choices.cjs fill), which waits at the latest round's end - the page closes and the reader goes there (跳到最新).
    // openGallery() opens 回想 and openBacklog() 履历 over the page (which stays up behind it; a 履历 jump closes it and the
    // stage is entered at that line); exit() (and newGame() into a 游戏准备) is 返回主页面; continueGame() (and newGame() on an unsaved chat with nothing to prepare) closes the page (an entry page
    // too: the stage is entered).
    function cardPageAction(kind, arg) {
        if (kind === 'continue') { closeCardPage(); return; }
        if (kind === 'settings') { openConfig(); return; }
        if (kind === 'gallery') { forkUiSfx.play("open"); openGallery(); return; }
        if (kind === 'backlog') { openBacklog(); return; }
        if (kind === 'exit') { props.onExit(); return; }
        // (a page an entry page opens stands in for the entry in its place)
        if (kind === 'open') { if (arg !== openPage && pageList.some(declared => declared.id === arg)) { backlogClosedAt.current = Date.now(); setOpenPage(arg); if (entryOpen) setEntryCardPage(arg); } return; }
        if (kind !== 'fill') return;
        setOpenPage(null);
        backlogClosedAt.current = Date.now();
        arriveAtEnd();
    }
    // A filled draft waits in the round's end panel: go to the latest round's last line and open it there.
    function arriveAtEnd() {
        endOnArrival.current = true;
        if (turn !== latestTurn) jumpLatest();
        else if (page < pages.length - 1) jumpBack(pages.length - 1);
        else if (atLastLine) { endOnArrival.current = false; setEndedAt(endKey); }
    }
    // The mods' input (mod-clients.js): a part's fill(text) goes to the stage's 自由输入 draft (choices.cjs fill), which waits
    // for the round's end panel; the player edits and sends it there. Built only where a mod part takes it.
    const modInput = () => modClients.input(props.choiceProps.executeSlash, sessionId, text => { stageViews.choices.fill(sessionId, text); arriveAtEnd(); });
    const [sceneError, setSceneError] = React.useState(""); // shown in the notice stack, not over the HUD
    const [sceneReload, setSceneReload] = React.useState(0); // the notice's 重新载入 presses (GalScene props.reload)
    const configOpener = React.useRef(null);
    function openConfig(opener) { forkLipSync.wake(); forkUiSfx.play("open"); configOpener.current = opener || (typeof document !== "undefined" ? document.activeElement : null); setHidden(false); setConfig(true); }
    function closeConfig() {
        forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setConfig(false);
        const opener = configOpener.current; configOpener.current = null;
        if (opener && opener.focus) foregroundTimeout(() => { if (opener.isConnected) opener.focus({ preventScroll: true }); }, 0);
    }
    // System menu (gal-menu.js): Esc opens it; auto / skip pause like the backlog. Leaving system full screen
    // (the browser takes that Esc) opens it too, and closing it asks for full screen again.
    const [menuOpen, setMenu] = React.useState(false);
    // the menu's 回想 row is there only while the chat's gallery has something to show (read again each time the menu opens).
    const galleryPresent = stageViews.gallery.usePresence(sessionId, menuOpen);
    // a page performing ends when something covers the stage (as the mods' live overlays stop)
    const performCovered = hidden || film || backlog || configOpen || galleryOpen || pageOpen || menuOpen;
    React.useEffect(() => { if (performCovered) pagePerformNow.current?.end({ skipped: true }); }, [performCovered]);
    // the turn-end menu's 「重新生成」 opens the menu straight into its 重新生成 dialog.
    const [menuRegenerate, setMenuRegenerate] = React.useState(false);
    const menuOpener = React.useRef(null);
    const menuFullscreen = React.useRef(false);
    function openRegenerate() { openMenu(false); setMenuRegenerate(true); }
    function openMenu(fullscreenLost) {
        forkLipSync.wake();
        setMenuRegenerate(false);
        menuOpener.current = typeof document !== "undefined" ? document.activeElement : null;
        menuFullscreen.current = Boolean(fullscreenLost);
        setHidden(false); setMenuLeaving(false); setMenu(true);
    }
    // a drawn menu with an exit motion stays mounted (inert) while its items leave.
    const [menuLeaving, setMenuLeaving] = React.useState(false);
    function closeMenu() {
        backlogClosedAt.current = Date.now(); setMenu(false);
        // (the items' leave and the device's own frameOut: the longer of the two)
        // (and the skin's menu transition, transitions.menu.leave, at every width)
        const motion = activeSkin?.art?.menu?.motion, leave = motion?.leave, frameOut = activeSkin?.art?.menu?.frame ? motion?.frameOut : null;
        // (a phone draws the menu only with art.menu.narrow, and no frame there)
        const drawn = narrow ? Boolean(leave && activeSkin.art.menu.narrow) : Boolean(leave || frameOut), tx = skinTxLeaveMs(activeSkin, "menu", reading.reducedMotion === true);
        if ((drawn || tx) && !reading.reducedMotion && menuOpen) {
            setMenuLeaving(true);
            foregroundTimeout(() => setMenuLeaving(false), Math.max(drawn && leave ? leave.ms + (leave.stagger || 0) * 10 : 0, drawn && !narrow ? frameOut?.ms || 0 : 0, tx));
        }
        if (!menuFullscreen.current) return;
        menuFullscreen.current = false;
        const root = typeof document !== "undefined" ? document.documentElement : null;
        if (root && root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => {});
    }
    // the request opens the menu inside the host's fullscreenchange task (flushSync there),
    // so it lands in the first windowed frame. A store read + passive effect took two re-renders of the resized stage
    // (~130 ms): the window shrank, then the menu dimmed it a few frames later - a visible double flash.
    const menuRequestOpen = React.useRef(null);
    menuRequestOpen.current = function () { if (!menuOpen && !backlog && !configOpen && !galleryOpen && !pageOpen) openMenu(true); };
    React.useLayoutEffect(() => galMenuRequest.subscribe(() => menuRequestOpen.current()), []);
    const menuActions = {
        onClose: closeMenu,
        onBacklog() { closeMenu(); openBacklog(); },
        onPage(id) { closeMenu(); openCardPage(id); },
        onGallery() { closeMenu(); openGallery(); },
        onConfig() { const opener = menuOpener.current; closeMenu(); openConfig(opener); },
        onLatest() { closeMenu(); jumpLatest(); },
        onKeys() { closeMenu(); firstRun.showKeys(); },
        onLeave() { menuFullscreen.current = false; setMenu(false); props.onExit(); },
        // 自动 / 跳过 rows where the screen shows no such control (stageViews.controls.actionHomes).
        onAuto() { closeMenu(); setSkipping(false); setAuto(value => !value); },
        onSkip() { closeMenu(); toggleSkip(); },
        // a row of the leasing card's own tools (scene menu, lease-scene.cjs)
        onGameItem(id) { closeMenu(); leaseView.scene?.menu?.find(item => item.id === id)?.onSelect(); }
    };
    const reading = useStageReading();
    // showOn stage-enter: each entry from text mode (navigation.visit(), bumped by galOpen) opens the page stageEnterPage picks,
    // once the declarations are read. It stands in for that visit's entrance; closing it continues with the normal resume.
    const stageVisit = React.useSyncExternalStore(galActive.subscribe, galVisitCount);
    React.useLayoutEffect(() => {
        if (!cardPages || !stageVisit || galActive.get() !== sessionId || cardPageVisits.get(sessionId) === stageVisit) return;
        cardPageVisits.set(sessionId, stageVisit);
        // an entry that names its page (galEnter target.page: a new game's opening page, or none for its first act)
        const asked = galEntryPage(), named = asked?.sessionId === sessionId && asked.visit === stageVisit;
        const id = named ? (cardPages.pages.some(page => page.id === asked.page) ? asked.page : null)
            : stageViews.controls.stageEnterPage({pages: cardPages.pages, fresh: cardPages.fresh, skip: reading.skipTitlePage === true});
        if (named && id === null) return;
        if (id === null) {
            if (reading.skipTitlePage === true && cardPages.pages.some(page => page.showOn && !page.initial)) jumpLatest();
            return;
        }
        setHidden(false);
        if (named && asked.reader) openStageReader(asked.reader, id);
        else { setOpenPage(id); setEntryCardPage(id); }
        entrance.end();
    // a layout effect: the page is open in the same paint its declarations arrive in, never a frame of the stage before it
    }, [cardPages, stageVisit, sessionId, reading.skipTitlePage]);
    // Card chrome on a desktop keeps the stage's tools (the scene entries and the feature buttons) in its top bar, one row at the
    // top centre, without the menu control and ✕ (the card draws its menu); on a phone the stage draws no top bar and the card
    // takes every control (themes.css «card chrome»). The hud's stageToolsShown: whether the bar on screen carries the tools.
    const stageToolsShown = !(leaseChromeCard && narrow);
    const chromeTools = leaseChromeCard && stageToolsShown;
    // on phones the top bar's icons are one group centred at the top of the stage.
    const [topbarNode, topbarRef] = React.useState(null);
    useGalTopbarGroup(topbarNode, narrow);
    const performanceLayer=usePerformanceLayer(rootRef,sessionId,reading);
    // while a keyframe phase that holds the dialogue
    // plays (e.g. 「开始」 / 「终了」 titles) the box is put away. The page's words, voice and AUTO wait for it through
    // the page's sequencing point (beatHold below); skip ends the hold (it goes on at once, as skip does everywhere).
    const performancePlayback = performanceLayer.playback;
    const heldPhase = performancePlayback && (performancePlayback.phase === 'entry' || performancePlayback.phase === 'exit') ? performancePlayback.document.keyframes?.[performancePlayback.phase] : null;
    const dialogueHeld = Boolean(heldPhase?.holdDialogue) && !skipping;
    // the page's one sequencing point (stage-runtime.cjs
    // stageBeatHold): the line - its typing, its voice (held in the runtime) and so AUTO - starts once the stage is revealed and the
    // page's blocking performances (a title card, a text card, the 「审问开始」 combination) have ended. 'loading' | 'performance' | null.
    const beatHold = runtime.indicators.beatHold, beatHeld = Boolean(beatHold);
    const beatHoldRef = React.useRef(null);
    beatHoldRef.current = beatHold;
    // the config's skin draws at once with its bundle (useStageConfigSkin), holding the skin on
    // screen and its default key until the new bundle is ready; a projection made for the current default wins as before.
    const configKey=JSON.stringify(stageConfig.defaultSkin), configSkin=useStageConfigSkin(sessionId,stageConfig.skin,configKey);
    revealHeldRef.current = configSkin.loading === true || cardPages === undefined || leasePending;
    // The story revision does not change when the leased scene arrives. Its earlier empty frame is not a receipt for this one.
    const leaseEntry = gameLease.leasing && !loadGate.visible;
    leaseFrame.current = leaseEntry ? {value:borrowed, openingReady, failed:!!sceneError} : null;
    const projectedKey=pack.scene?.skinDefault ? JSON.stringify(pack.scene.skinDefault) : null;
    const defaultKey=projectedKey===configKey ? configKey : configSkin.defaultKey;
    const projectedSkin=projectedKey && projectedKey!==defaultKey ? configSkin.skin : pack.scene?.skin;
    const shownSkin = React.useRef(null);
    // the device profile (device.cjs): the stage projects its state and picks the skin's device side by it; a profile change re-renders.
    const device = stageViews.device.useProfile();
    const drawnSkin = useStageSkin(rootRef, performanceLayer.skin || projectedSkin || configSkin.skin, sessionId + ':' + turn + ':' + page, film, stageConfig.theme || 'classic', {side:stageViews.device.skinSide(device),shown:shownSkin,defaultKey,fallback:configSkin.skin,controls:projectedSkin || configSkin.skin,deferFonts:!entryGate.visible,ready:Boolean(accepted.provenanceByChannel?.background),snap:runtime.cursor.mode === 'history' || skipping || !!(performanceLayer.skin && performanceLayer.snap)});
    // a display mode changes only chrome - film mode's letterbox,
    // subtitles and controls replace the skin's box, art and buttons (activeSkin) - while the skin's stage projection
    // (skinFigures) and the director's camera apply in every mode.
    const activeSkin = film ? null : drawnSkin, skinFigures = stageSkinFigures(drawnSkin, narrow);
    // In-stage DOM inherits the palette. Only the names of the optional skin pieces need passing to a renderer.
    const skinParts = activeSkin?.resolvedArt?.parts || NO_PARTS;
    const capabilities = React.useMemo(() => Object.freeze({
        theme: Object.freeze({parts: skinParts}), sounds: stageViews.surfaceSounds,
        toast: (text, options) => stageViews.toasts.push(sessionId, {text, type: options?.type, tag: options?.tag})
    }), [skinParts, sessionId]);
    const waitLines = activeSkin?.waitLines || STAGE_WAIT_LINES; // the skin's wait lines (wait-lines.js), else the default ones
    const skinMotionKeyframes = React.useMemo(() => activeSkin ? stageSkinMotionKeyframes(activeSkin) : '', [activeSkin]);
    const backlogLooks = React.useMemo(() => activeSkin ? stageSkinBacklog(activeSkin) : null, [activeSkin]);
    const voiceBox = stageSkinVoiceBox(activeSkin); // the box's replay control: the skin's opt-in (skin-adapter.cjs)
    // a closed backlog / CONFIG stays mounted (inert) while the skin's leave plays.
    const backlogLeaving = useSkinLeave(backlog, activeSkin, "backlog", reading.reducedMotion === true);
    const configLeaving = useSkinLeave(configOpen, activeSkin, "config", reading.reducedMotion === true);
    // The stage's own leave (transitions.stage.leave): 返回主页面 / ✕ / F12 wait for it (galLeave asks the mounted stage).
    const [stageLeaving, setStageLeaving] = React.useState(false);
    React.useEffect(() => {
        const hold = done => {
            const ms = skinTxLeaveMs(activeSkin, "stage", reading.reducedMotion === true);
            if (!ms) return false;
            setStageLeaving(true); setTimeout(done, ms);
            return true;
        };
        return galHoldLeave(hold);
    }, [activeSkin, reading.reducedMotion]);
    // ADV skins (textbox.layout other than box) read like the official games: no
    // 【】「」, no face window; quickMenu capsule / orb folds the quick buttons into the system menu behind one top-right
    // control (R13: one place each).
    // slash (layered jagged plates) reads the same way; a ransom plate cuts the name into glyph blocks.
    // while the current performance declares a
    // skinMode the skin has, the root carries the mode (the statement layout in theme.css). Presentation only.
    const skinMode = React.useMemo(() => stageSkinMode(activeSkin, performanceLayer.skinMode), [activeSkin, performanceLayer.skinMode]);
    // Replaced in one step like the skin itself (useStageSkin): no commit sees the root between two modes.
    const appliedMode = React.useRef(null);
    React.useLayoutEffect(() => () => { appliedMode.current?.(); appliedMode.current = null; }, []);
    React.useLayoutEffect(() => {
        const root = rootRef.current;
        if (!appliedMode.current && !skinMode) return;
        appliedMode.current?.();
        appliedMode.current = root && skinMode ? applyStageSkinMode(root, skinMode) : null;
        root?.dispatchEvent(new Event('stage-layout'));
    }, [skinMode]);
    const textPercent = film ? 100 : stageTextScaleOf(reading, shownSkin.current.id);
    const skinLayout = activeSkin?.textbox?.layout, advLayout = Boolean(skinLayout) && skinLayout !== 'box';
    const ransom = activeSkin?.nameplate?.shape === 'ransom';
    // art.nameplate.initials sets the name by part (galNameParts).
    const nameInitials = Boolean(activeSkin?.art?.nameplate?.initials);
    // art.nameplate.latin (bauhaus C01): the speaker's Latin-letter alias as the plate's second layer (figureLatinAlias).
    const nameLatin = Boolean(activeSkin?.art?.nameplate?.latin);
    // art.nameplate.mood: the plate's mood slot shows the line's 差分 label, the speaker's default one too (the badge without its
    // speaker leaves the default in); elsewhere the badge marks only a change from the default.
    const nameMood = Boolean(activeSkin?.art?.nameplate?.mood);
    // where each reading action lives on this stage (stageViews.controls.actionHomes) - the control row or the
    // folded menu control, the skin's drawn buttons, and the Esc menu rows for what has no home on screen.
    const homes = stageViews.controls.actionHomes(activeSkin, narrow), menuFold = homes.fold;
    // the box's own control row (none under a folded menu); its count sizes a control column's gutter (theme.css, 641-1024 px band)
    const boxControls = menuFold ? [] : stageViews.controls.ids(narrow).filter(id => stageViews.controls.drawn(id, activeSkin));
    // art.decor clipped to the stage and off the menu control, the box's control row and the key strip (galClipStageDecor):
    // again when the stage or the box resizes (a phone box grows with its lines), the skin changes or the strip toggles.
    const decorPrints = activeSkin?.resolvedArt?.decor?.length || 0;
    React.useLayoutEffect(function () {
        const root = rootRef.current;
        if (!decorPrints || !root || typeof window.ResizeObserver !== "function") return undefined;
        let frame = 0;
        const clip = () => { frame = 0; stageViews.clipStageDecor(root); };
        const size = new window.ResizeObserver(() => { if (!frame) frame = forkForeground.requestAnimationFrame(clip); });
        size.observe(root);
        root.querySelectorAll(":scope > .fork-gal-box").forEach(box => size.observe(box));
        clip();
        return () => { size.disconnect(); if (frame) forkForeground.cancelAnimationFrame(frame); };
    }, [decorPrints, activeSkin, firstRun.keys, menuFold, page]);
    // the entries' reports - a badge keeps its entry on screen while the top
    // bar hides.
    const entryStore = React.useMemo(createStageEntryStore, []);
    const entryStates = React.useSyncExternalStore(entryStore.subscribe, entryStore.get);
    // The entries whose popover was open as this press began (card chrome, pressEntry): the popover's own outside press closes
    // it, and the card's control under that press must not open it again - the bar's own button closes it the same way.
    const chromeGesture = React.useRef(null);
    React.useEffect(() => {
        if (!leaseChromeCard || !topbarNode) return undefined;
        const down = () => { chromeGesture.current = new Set([...topbarNode.querySelectorAll('[data-stage-entry] [aria-expanded="true"]')].map(node => node.closest('[data-stage-entry]').dataset.stageEntry)); };
        const done = () => { chromeGesture.current = null; };
        // on a phone a popover that opens at the card's anchor is kept inside the stage's width (before it is painted); on a
        // desktop it hangs under its own button in the bar, as ever
        const fit = new window.MutationObserver(() => stageChromeFit(topbarNode));
        if (!stageToolsShown) fit.observe(topbarNode, { childList: true, subtree: true });
        window.addEventListener('pointerdown', down, true); window.addEventListener('click', done); window.addEventListener('keydown', done, true);
        return () => { fit.disconnect(); window.removeEventListener('pointerdown', down, true); window.removeEventListener('click', done); window.removeEventListener('keydown', done, true); };
    }, [leaseChromeCard, stageToolsShown, topbarNode]);
    // the top bar hides while reading and reveals on demand; the
    // player's CONFIG 顶栏按钮 overrides the skin's hud.reveal (default auto).
    const hud = useGalHudReveal(rootRef, { mode: reading.hudReveal || activeSkin?.hud?.reveal || "auto",
        labels: (pack.scene?.backgroundName || "") + "\n" + (accepted.music?.name || ""), live: runtime.cursor.mode !== "history" && !skipping && !film });
    useWidgetTheme(rootRef,pack.scene,activeSkin,{theme:stageConfig.theme || 'classic',snap:runtime.cursor.mode==='history' || skipping || performanceLayer.snap,reducedMotion:reading.reducedMotion});
    // the phone's own Settings app saves its settings to this card or globally.
    const phoneSettings = usePhoneSettings({ sessionId });
    // The stage's current faces by actor key (avatarOf: the backlog's speaker faces).
    const portraits = stageViews.speaker.portraits(pack.avatars, sessionId);
    const leaseCast = leasing && !readerPanel ? leaseHudRows() : [];
    // (the source widgets read the story: a lease does not move a phone's lines)
    const sourceWidget = useWidgetStage({ sessionId, leaseCast, gameLease:leasing && !readerPanel && !leaseView.borrow ? leaseView.lease : null, skinKey:drawnSkin?.id || '', chatId:props.data?.chatId, config, actors:pack.state?.actors, placeKey:props.data && props.data.cardPath, source:runtime.source, turn, pages:storyPages, page:storyPage, card, record:receivedDirection, phoneSettings, phoneCall:typeof phoneModCall === 'object' && phoneModCall ? phoneModCall : null,
        widgets:[...(pack.widgets || []),...performanceLayer.widgets.map(widget=>({...widget,performance:true}))], assetRevision:accepted.presentationRevision,
        mode:presenting, auto, skipping, rootRef, enabled:true, film, revealed:typed && lastCard && !current?.pending,
        // A settled history page's mod one-shots (HISTORY_DWELL): the phone sounds its line's incoming tone once more.
        replays:stageHistoryModPlays(runtime),
        historyVoice:line=>stageVoiceHandle(sessionId,line.voice,config,line.anchor?.paragraphId),
        // only covering overlays suspend mods. Waiting for the reply, the end-of-round choices
        // and free input are play time (core-mod-architecture §暂停): the top-right launcher and an open phone stay usable.
        reducedMotion:reading.reducedMotion, paused:hidden || backlog || configOpen || galleryOpen || pageOpen || menuOpen || transitioning || sceneHolding,
        onPause:()=>{setAuto(false);setSkipping(false);} });
    const wheelGesture = React.useRef(null);
    // the loading veil and the 入场演出 always block - the stage is revealed to the
    // runtime's sequencing point once the gate shows the stage, the entrance has ended (its fade included) and the performance
    // kinds are read. Until then the first page's text and voice wait (voice prefetch does not).
    // An entry page (a title or opening page) stands in front of the stage like the entrance: the line, its voice and AUTO
    // wait for the stage to be entered, then start from the current line. A page opened while reading (a window, a map)
    // does not hold: what sounds goes on.
    // A card page performing the outcome of the player's choice (cardPage.perform holdLine) holds the line the same way.
    const stageRevealed = entryGate.visible && !entrance.active && performanceKinds.settled && !entryOpen && !(pagePerform?.holdLine && pagePerform.sessionId === sessionId);
    // A lease line waits for entry and is read only once the stage is revealed, so its first showing still
    // speaks (the lease voice effect below skips a read line).
    React.useEffect(function () {
        if (typed && lastCard && !subtitles.provisional && current && !current.pending && !transitioning && !hidden && !backlog && !configOpen && !galleryOpen && !pageOpen && !menuOpen && !sceneHolding && (!leasing || stageRevealed)) markRead();
    }, [sessionId, turn, page, typed, lastCard, subtitles.provisional, current && current.text, current && current.lineId, current && current.pending, transitioning, hidden, backlog, configOpen, galleryOpen, pageOpen, menuOpen, sceneHolding, leasing && stageRevealed]);
    // the end-of-round choices and an open mod take turns. A mod still open when the choices
    // arrive (a phone run ending the round) folds back to its launcher once; the player can reopen it from the top-right
    // icon, and while it is open the choices step aside (kept mounted, so a free-input draft survives).
    const choicesUp = Boolean(!leasing && atEnd && (typed || openingOnly) && !hidden && props.Choices);
    // the veil was shown (so its leave uncovers the stage; a quick entry never showed it)
    // and the stage's reveal window (transitions.stage.enter plays on the box only then, not on every later box mount).
    const veilShown = React.useRef(false);
    if (["loading", "slow", "failed"].includes(entryGate.phase)) veilShown.current = true;
    const [stageEntering, setStageEntering] = React.useState(false);
    const revealed = entryGate.phase === "revealing" || entryGate.phase === "ready" || !entryGate.phase;
    React.useEffect(() => {
        const enter = activeSkin?.transitions?.stage?.enter;
        if (!revealed || !enter) return undefined;
        setStageEntering(true);
        const timer = setTimeout(() => setStageEntering(false), (enter.delay || 0) + enter.ms + 50);
        return () => clearTimeout(timer);
    }, [revealed, Boolean(activeSkin?.transitions?.stage?.enter)]);
    // (bauhaus v2) the second layer: each surface's own parts after (enter) or before (leave) it
    useSkinParts(rootRef, activeSkin, { loading: entryGate.phase === "loading" || entryGate.phase === "slow", stage: revealed && !stageLeaving, menu: menuOpen, config: configOpen, backlog },
        reading.reducedMotion === true);
    const choicesArrived = React.useRef(null);
    React.useEffect(function () {
        if (!choicesUp) { choicesArrived.current = null; return; }
        const key = sessionId + ':' + turn;
        if (choicesArrived.current === key) return;
        choicesArrived.current = key;
        if (sourceWidget.openKey) sourceWidget.action(sourceWidget.openKey, 'collapse');
    }, [choicesUp, sessionId, turn]);
    function selectTurn(nextTurn, nextPage, para, forward = false) {
        // Stop the line being heard only: what keeps warming is the session observation's (it keeps the latest turn).
        voicePlayer.stopPlayback();
        setTransition(null);
        setForwardReading(forward);
        if (!forward) setSceneVisit(n => n + 1);
        const row = runtime.textIndex.get(nextTurn);
        const index = para ? row?.text.pages.findIndex(page => page.anchor.para >= para) : nextPage < 0 ? (row?.text.pages.length || 1) - 1 : nextPage;
        stageSessions.owner.navigate(sessionId,nextTurn,nextPage < 0 && row?.unloaded ? -1 : Math.max(0,index || 0),forward,para);
        setTyped(false); setEndedAt(null);
    }
    const navigation = React.useRef(initial.entry && initial.entry.token || 0);
    const entryVisit = React.useRef(entry);
    React.useLayoutEffect(function () {
        if (entryVisit.current === entry) return;
        entryVisit.current = entry;
        if (!entry) return;
        setAuto(false); setSkipping(false); setHidden(false); setBacklog(false); setConfig(false); setMenu(false);
        selectTurn(entry.turn, 0, entry.para);
    }, [entry]);
    function jumpBack(target, targetTurn = turn, targetPara) {
        closeBacklog();
        if (leasing) { setAuto(false); setSkipping(false); showCard(Math.max(0, Math.min(pages.length - 1, target)), 0, false); return; }
        if (awaiting && targetTurn === turn) return;
        setAuto(false); setSkipping(false);
        if (targetTurn !== turn || targetPara) { selectTurn(targetTurn, target, targetPara); return; }
        setTransition(null); setForwardReading(false); setSceneVisit(n => n + 1);
        const next = Math.max(0, Math.min(pages.length - 1, target));
        subtitles.select(next, 0); stageSessions.owner.navigate(sessionId,turn,next,false); setTyped(true); setEndedAt(null);
    }
    // 「跳到最新一轮」: the latest available page (where skip also stops), through the same navigation as a backlog jump.
    function jumpLatest() {
        if (leasing || turn === latestTurn || !latestTurn) return;
        setAuto(false); setSkipping(false);
        selectTurn(latestTurn, -1);
    }
    // The CG insert pages a page turn passes (pictures.cjs passed): forward off a page's last card to the next page's paragraph
    // (or past the round's last page), back off a page's first card. Skip never stops on them.
    function enterPictures(delta) {
        if (leasing || !pictureState || skipping || transitioning || !pages[page] || delta > 0 && atEnd) return false;
        const from = pages[page].para;
        const list = delta > 0 ? (lastCard ? stageViews.pictures.passed(pictureState.items, from, page < pages.length - 1 ? pages[page + 1].para : null, true, auto) : [])
            : card === 0 && page > 0 ? stageViews.pictures.passed(pictureState.items, from, pages[page - 1].para, false) : [];
        if (!list.length) return false;
        voicePlayer.stopPlayback();
        setInserted({key:pictureKey, list, index:0, delta, view:false, since:Date.now()});
        return true;
    }
    // On an insert page: the way it was entered walks its pictures, then turns the page it was entered for; the other way
    // walks back and lands where it was entered. A picture opened from the notice (view) closes on any input.
    function turnPicture(delta) {
        if (insert.view) { setInserted(null); return true; }
        const index = insert.index + (delta === insert.delta ? 1 : -1);
        if (index >= 0 && index < insert.list.length) { setInserted({...insert, index, since:Date.now()}); return true; }
        setInserted(null);
        return index < 0 ? true : go(delta, true, true);
    }
    function go(delta, fromSkip, pastPictures) {
        forkLipSync.wake();
        // An insert page closes first: a picture finished late is opened (查看) while the next reply is being written, and
        // that wait must not keep it up until the new round's text arrives.
        if (insert && !pastPictures) { if (!skipping) return turnPicture(delta); setInserted(null); }
        if (awaiting || sceneHolding || leaseSentOn) return false; // (the player's own sent line waits for the card's: no turn from it)
        if (!fromSkip && skipLatch) { setSkipping(false); return; }
        if (!fromSkip && delta > 0 && current && !typed) { setTyped(true); return; } // first click finishes the line (a streaming one up to its stable end)
        if (!pastPictures && enterPictures(delta)) return true;
        // turning past the round's last line opens the end panel. It is a page turn: like
        // PAGE (stage-runtime.cjs cancel-playback) it cuts the line's voice, or a voice still on its way.
        if (delta > 0 && atLastLine && !atEnd) { voicePlayer.stopPlayback(); turnPastEnd(); return true; }
        if (transitioning && (delta > 0 ? !inputLast : inputCard > 0)) { inputSubtitles.select(0, inputCard + delta); setTyped(false); return true; }
        if (transitioning || delta > 0 && lastCard && page >= pages.length - 1 || delta < 0 && card === 0 && page === 0) {
            if (leasing) return false; // a lease's lines are its whole reading: no other round before or after them
            const nextTurn = stageViews.position.turnStep(turns, turn, page, pages.length, delta, transitioning);
            if (!nextTurn) return false;
            if (nextTurn.transition) { inputSubtitles.select(0, 0); setTransition(turn); setTyped(false); }
            else if (nextTurn.turn !== turn) selectTurn(nextTurn.turn, nextTurn.page, undefined, delta > 0);
            else { setTransition(null); setTyped(false); }
            return true;
        }
        const next = stageViews.subtitles.step(page, card, delta, subtitles.counts);
        if (next.page === page && next.card === card) return false;
        showCard(next.page, next.card, delta > 0);
        return true;
    }
    // One page turn to a card of this round (go, and a clip export's replay driver below).
    function showCard(nextPage, nextCard, forward) {
        // (the runtime cuts a story line's voice on its page turn; a lease line's is the controller's own)
        if (leasing && nextPage !== page) voicePlayer.stopPlayback();
        setForwardReading(forward);
        if (!forward) setSceneVisit(n => n + 1);
        subtitles.select(nextPage, nextCard); setPage(nextPage); setTyped(!forward); setEndedAt(null); // reading back shows the line whole (a forward turn types it)
    }
    // a clip export (clip-render.js) reads the text box pager's cards of
    // the page on screen and turns its cards the way auto does, so the video walks the same cards as the stage.
    if (props.clipPager) props.clipPager.current = { turn, page, card, provisional: subtitles.provisional,
        cards: subtitles.cards.map(item => ({ text: item.text, start: item.start, end: item.end })), show: next => showCard(page, next, true) };
    // Any manual input stops auto; any input while hidden only brings the box back.
    // the box comes back first and a playing 文字演出 card keeps
    // playing; the next input ends the card. The input that stopped a fast-forward does only that (skipStopped).
    function input(delta) {
        if (hidden) { setHidden(false); return; }
        if (controlsInput.consumeInterrupted()) return;
        if (takeover.skip()) return; // input during a takeover (a 文字演出 card) ends it
        // while the line waits for this page's blocking performances, an input skips
        // them (a title ends, a combination's phase lands on its sustained state) and the line starts at once; it does not turn
        // the page. Nothing skips the loader here (the entrance takes its own clicks).
        if (!leasing && beatHoldRef.current === 'performance') { endTitle(); runtime.store.dispatch({type:'BEAT_SKIP'}); return; }
        if (auto) setAuto(false);
        go(delta);
    }
    // skip turns pages at a fixed fast pace (GAL_SKIP_PAGE_MS) to the latest available
    // page, whether read before or not - every round is written live, so there is no read-only skip. A streaming round
    // is followed as its pages arrive; skip ends at the round's end. A held Ctrl ends there like the SKIP control.
    function stopSkip() { setSkipping(false); setSkipHeld(false); }
    // The one SKIP toggle every home calls (control row, a mode widget's row, a skin's drawn button, the Esc menu row): skip
    // on ends auto. Every home's control carries stageViews.controls.skipSelector, which the stop-on-any-press rule below leaves alone.
    function toggleSkip() { setAuto(false); setSkipping(value => !value); }
    // the SKIP control behaves like a held Ctrl — any key, click or
    // wheel stops it (the Ctrl hold effect below owns that for both), and that input is not also a page turn.
    const skippingRef = React.useRef(false);
    skippingRef.current = skipping;
    // Leaving the stage silences it; the latest turn's lines still being synthesized finish into the cache, so the
    // transcript's ▶ plays them at once (the session observation cancels whatever it no longer keeps).
    React.useEffect(() => () => voicePlayer.stopPlayback(),[sessionId]);
    // Warm a small spoken opening even when its first page is narration; keep the existing two workers. A lease's lines warm as a
    // story turn's do: every finished line from the one shown on (a game's NPC lines arrive ahead of the reader), in reading order.
    const voiceWindow = skipping || backlog || awaiting ? [] : leasing ? [...new Map(pages.slice(page).filter(row => row.voice).map(row => [JSON.stringify([row.voice.owner,row.voice.id]), row.voice])).values()].slice(0, entryGate.visible ? Infinity : 1)
        : stageVoiceWindowFromIndex(sessionId,runtime.textIndex,turn,pages,page,config,entryGate.visible ? Infinity : 1);
    React.useEffect(() => {
        voicePlayer.prioritize(voiceWindow);
        for (const handle of voiceWindow) void handle.prefetch?.();
        voicePlayer.prioritize(voiceWindow);
    },[sessionId,JSON.stringify(voiceWindow.map(handle=>[handle.owner,handle.id]))]);
    // Cached playback starts before paint; the outgoing line has a short fading tail.
    // (a story page's beat hold and phone beat are the round's; a lease line is not held by them)
    const voice = (leasing || !beatHeld && !cgHeld && !sourceWidget.phoneBeat) && current && current.voice;
    const player = voicePlayer.get();
    const playingHere = Boolean(voice && player && player.owner === voice.owner && player.id === voice.id);
    // A phone voice message that is the current beat is not the stage's own line (no autoplay, no status), but V replays it.
    const replayVoice = voice || (!beatHeld && !cgHeld && sourceWidget.phoneVoice && current && current.voice) || null;
    function replay() {
        forkLipSync.wake();
        if (readerPanel) { reader?.command('replay'); return; }
        if (!replayVoice) return;
        playEvents.emit('voice_replay', sessionId, { turn, page });
        const now = voicePlayer.get();
        if (now && now.audio && now.owner === replayVoice.owner && now.id === replayVoice.id) { now.audio.currentTime = 0; now.audio.play().catch(() => {}); }
        else replayVoice.click();
    }
    // A title card (报幕) is a blocking one-shot: its play lasts until it ends (done), so the line waits for it.
    const [title, setTitle] = React.useState(null);
    const endTitle = () => setTitle(old => { old?.done?.(); return null; });
    // The surface also takes a settled history page's plays (HISTORY_DWELL); the runtime decides what plays, and cancels it.
    const modPerformances=useModPerformances(sessionId,{live:true,overlay:backlog||configOpen||galleryOpen||pageOpen||menuOpen||hidden,sourceKey:receivedDirection.token?.sourceKey,generation:receivedDirection.token?.generation,assetRevision:receivedDirection.assetRevision});
    const takeover=useStageTakeovers({sessionId,reducedMotion:reading.reducedMotion,blocked:backlog||configOpen||galleryOpen||pageOpen||menuOpen});
    // Auto and skip wait for each presentation's own clock; manual navigation still cancels immediately.
    const presentationBusy = takeover.busy || modPerformances.busy || !!title;
    // A HUD view may own a stage-open wall clock. UI playback and the selected history floor do not hold the live budget.
    // A reply timeout may offer a fallback only while the choices' input lock still permits it.
    // skinKey: the drawn skin - its mod options and locks are a HUD view's look (mod-options.js).
    const stageHuds = useStageHuds({sessionId, rootRef, reading, source:runtime.source, token:receivedDirection.token, turn, skinKey:drawnSkin?.id || '',
        mode:replaying ? 'replay' : runtime.cursor.mode === 'history' || turn !== latestTurn ? 'history' : 'live', visit:runtime.cursor.visitId,
        at:Math.min(pages[page]?.para || 1, runtime.director.through || 0), offset:runtime.cursor.anchor?.offset || 0, sending:!!waiting, running,
        waiting:!leasing && atEnd && (typed || openingOnly) && !hidden && !awaiting && !running && !sourceWidget.openKey && !!props.Choices});
    const awaitingDirection = runtime.indicators.awaitingDirection;
    // AUTO does not wait forever on a line whose voice has not started: past VOICE_GIVE_UP_MS the page goes on by its text
    // reading time and the voice line says so (notices.cjs 'text-slow'). Manual reading was never held by it.
    const voiceKey = voice ? JSON.stringify([voice.owner, voice.id]) : '';
    const [voiceGaveUp, setVoiceGaveUp] = React.useState('');
    const voiceStarting = auto && playingHere && player.loading && !player.audio;
    React.useEffect(() => {
        if (!voiceStarting) return;
        const id = foregroundTimeout(() => setVoiceGaveUp(voiceKey), VOICE_GIVE_UP_MS);
        return () => { forkForeground.clearTimeout(id); foregroundTimers.delete(id); };
    }, [voiceStarting, voiceKey]);
    const voiceSkipped = !!voiceKey && voiceGaveUp === voiceKey;
    const audioBusy = readerPanel ? reader?.playing === true : playingHere && !voiceSkipped && !player.error && (player.loading || forkForeground.isPlaying(player.audio));
    const voiceEnded = !!voice && voicePlayer.hasEnded(voice);
    const controlsInput=stageViews.input.useInput({sessionId,rootRef,
        modal:configOpen||galleryOpen||menuOpen||leaseOverlay,backlog,page:pageOpen?openPage:null,pages:pageList,hidden,auto,skipping,atEnd,widgetOpen:!!sourceWidget.openKey,layerOpen:leaseLayerOpen},action=>{
        switch(action.type){
            // {type:'page', delta}: a page turn; {type:'page', open, id}: a card page's shortcut (or Esc / that key closing it).
            case 'page':if(action.open===undefined)input(action.delta);else if(action.open)openCardPage(action.id);else closeCardPage();break;
            case 'backlog':action.open?openBacklog():closeBacklog();break;
            case 'hidden':setHidden(action.value);break;
            case 'collapse-widget':sourceWidget.action(sourceWidget.openKey,'collapse');break;
            case 'menu':openMenu(false);break;
            case 'replay':replay();break;
            case 'auto':setAuto(action.value);break;
            case 'skip':setSkipping(action.value);break;
            case 'held':setSkipHeld(action.value);break;
        }
    });
    const para = current && current.para || 1;
    // A stage actor key (speaker, member ids) may be a carried key: its card character comes through the figure ref.
    function characterOf(alias) { return stageActorCharacter(lineConfig, pack.characters, alias); }
    function colorOf(alias) { return bubbleColor(characterOf(alias), props.data?.temporarySpeakerColors, alias) || (alias ? 'var(--fork-figure-fallback)' : ''); }
    // the accepted state as this device shows it (stage plugin device profile); a profile change re-renders.
    const state = React.useMemo(() => stageViews.device.state(pack.state, device), [pack.state, device]);
    const [shot, setShot] = React.useState({key:'',n:0,acts:{},effects:[],emotes:[]});
    const [debugEmote, setDebugEmote] = React.useState(null);
    const cgSeen = React.useRef(!!accepted.cg);
    React.useEffect(() => {
        const shown = !!accepted.cg, arrived = shown && !cgSeen.current;
        cgSeen.current = shown;
        if (arrived && !leasing && forwardReading && !skipping && !auto && runtime.cursor.mode !== 'history') { setHidden(true); setCgHeld(true); }
    }, [!!accepted.cg]);
    React.useEffect(() => { if (!hidden) setCgHeld(false); }, [hidden]);
    const cg = useCgStage(sessionId,runtime.store,{paused:backlog || configOpen || galleryOpen || pageOpen || menuOpen || sceneHolding,reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive,forward:forwardReading && !skipping});
    // The card's accent is its anchored line's speaker's 形象色, before or after that line.
    const takeoverAccent = anchor => { const line = pages.find(row => row.anchor?.para === anchor?.para && row.kind === 'line'); const alias = line ? bubbleCharacter(config,line)?.alias : ''; return alias ? colorOf(alias) : ''; };
    const onPresented = useStageConsumers(sessionId,runtime.store,(effect,token) => {
        if (effect.kind === 'mod-performance' && takeover.accepts(effect.performance)) return takeover.play(effect,{accent:takeoverAccent(token.anchor)});
        if (effect.kind === 'mod-performance') return modPerformances.play(effect,token);
        if (effect.kind === 'title') return new Promise(done => setTitle(old => { old?.done?.(); return {text:effect.value,nonce:token.id,done}; }));
        // The shot belongs to the token's own page: a forward page turn plays its events inside the same runtime dispatch,
        // before this component renders the new page (the last render's turn/page is still the page left).
        else if (['act', 'beat', 'emote'].includes(effect.kind)) setShot(old => ({key:JSON.stringify([token.visitId, token.anchor.paragraphId, token.anchor.offset]),n:token.id,
            acts:effect.kind === 'act' ? {...old.acts,[effect.id]:effect.value} : old.acts,
            effects:effect.kind === 'beat' ? [{...effect,nonce:token.id}] : old.effects,
            emotes:effect.kind === 'emote' ? [{...effect,nonce:token.id}] : old.emotes}));
    // A page turn while skipping also ends the title it showed (stageSkipShows: nothing outlives its page).
    },performanceLayer.accept,cg.accept,{play:modPerformances.play,cancel:intent=>{modPerformances.cancel(intent);takeover.cancel();if(skippingRef.current)endTitle();}},
    (value,token,state)=>stageShownVoice(sessionId,state,value,token.anchor));
    React.useLayoutEffect(() => { runtime.store.dispatch({type:'STAGE_REVEAL', revealed:stageRevealed}); }, [stageRevealed, runtime.store]);
    // Replacing a seat can change the voice without turning the page.
    React.useLayoutEffect(() => {
        if (!leasing || !voice) return;
        return () => {
            const active = voicePlayer.get();
            if (active?.owner === voice.owner && active.id === voice.id) voicePlayer.stopPlayback(voice.owner);
        };
    }, [leasing, voiceKey]);
    // The runtime voices story lines as they are presented; a lease line speaks when it is first shown, unread, through the
    // same stage speech handle and player (skip is silent: a line shown under SKIP stays silent when the skip stops on it).
    // Taking or releasing the lease cuts what was sounding.
    const leaseVoiced = React.useRef(leasing);
    const leaseVoiceDue = React.useRef(false);
    React.useEffect(() => {
        if (leaseVoiced.current !== leasing) { leaseVoiced.current = leasing; voicePlayer.stopPlayback(); }
        // Only a new presentation arms playback. A jump or release replaces the decision, never queues an old handle.
        leaseVoiceDue.current = Boolean(leasing && !leaseFull && voice && !skipping && stageRevealed && !leaseView.isRead(page));
    }, [leasing, leaseFull, leaseView.key, current?.lineId, voiceKey, stageRevealed]);
    React.useEffect(() => {
        // A line completed under history waits for the box. Opening history on a playing line never rearms it.
        if (backlog || !leaseVoiceDue.current) return;
        leaseVoiceDue.current = false;
        if (!skipping && !leaseView.isRead(page)) void voice.click({handoff:true, automatic:true});
    });
    // A card's overlay coming up quiets the line under it (still unread, it speaks again when the overlay closes) and ends a SKIP.
    React.useEffect(() => { if (leaseOverlay) { voicePlayer.stopPlayback(); stopSkip(); } }, [leaseOverlay]);
    // 一次性音效 (the lease's sfx): rung once per key. The keys already rung are kept per lease in browser storage, so a re-render,
    // a replay of the scene, a rollback and a reload stay silent; a new key rings. It rings through the stage's own SE player and
    // volume (0 is silent). A key shown under SKIP is spent without a sound, as a skipped voiced line is.
    // The lease's one-shot beat (scene beat: a director screen beat) keeps its own ledger the same way and plays through the
    // director's effect path and safety policy (playModBeat below: 减少动态, 光敏保护).
    // → true when this key is new (it is spent now); false when already spent or nothing to do.
    function spendLeaseKey(ledger, key) {
        const storeKey = 'dsh-tavern:stage-lease-' + ledger + ':' + JSON.stringify([sessionId, leaseView.lease.owner]);
        let spent = [];
        try { spent = JSON.parse(window.localStorage.getItem(storeKey) || '[]'); } catch (_) {}
        if (spent.includes(key)) return false;
        try { window.localStorage.setItem(storeKey, JSON.stringify([...spent, key].slice(-64))); } catch (_) {}
        return true;
    }
    const leaseSfx = leasing ? borrowed?.sfx || null : null;
    React.useEffect(() => {
        if (!leaseSfx || !stageRevealed || !spendLeaseKey('sfx', leaseSfx.key) || skipping) return;
        const {key, url, identity, ref, ...authored} = leaseSfx;
        void stageSfx.play(url, identity, ref, undefined, 1, {...authored, trace:{reason:'lease-sfx', token:key}});
    }, [leaseSfx?.key, stageRevealed]);
    // The lease's one-shot cue (scene cue: a mood look of the card's own packs worn for ms, then the scene's own look again),
    // once per key by the same ledger; the look comes and goes with the mood layer's own fade (none under 减少动态).
    const leaseCue = leasing && !leaseView.borrow ? leaseView.scene?.cue || null : null;
    React.useEffect(() => {
        if (!leaseCue || !stageRevealed || !spendLeaseKey('cue', leaseCue.key) || skipping) return;
        setCueLook(leaseCue.look);
        const timer = setTimeout(() => setCueLook(null), leaseCue.ms);
        return () => { clearTimeout(timer); setCueLook(null); };
    }, [leaseCue?.key, stageRevealed]);
    const leaseBeat = leasing && !leaseView.borrow ? leaseView.scene?.beat || null : null;
    React.useEffect(() => {
        if (leaseBeat && stageRevealed && spendLeaseKey('beat', leaseBeat.key) && !skipping) playModBeat(leaseBeat.name);
    }, [leaseBeat?.key, stageRevealed]);
    // A line's own beat (lines[].beat): when its line is the one in the box, once per key by the beat ledger. Lines passed on
    // the way there in one jump (to the latest, from 履历) spend theirs silently, as SKIP does, so reading back plays none.
    const lineBeat = leasing && !leaseView.borrow ? current?.beat || null : null;
    React.useEffect(() => {
        if (!leasing || leaseView.borrow || !stageRevealed) return;
        for (const passed of pages.slice(0, page)) if (passed?.beat) spendLeaseKey('beat', passed.beat.key);
        if (lineBeat && spendLeaseKey('beat', lineBeat.key) && !skipping) playModBeat(lineBeat.name);
    }, [page, lineBeat?.key, stageRevealed]);
    // A game lease's rule checks (scene checks: the card's own rulings' records) for the mods' overlays (mod-clients.js overlay
    // lease): {key, checks, live, skipping, spend(callId), choose(record, choice)}. checks: the records due, in the scene's order -
    // one with atLine (a line id of the scene) once that line is the one in the box (or read past), any other as it arrives.
    // spend: the check ledger, kept as the beat's (true once per callId: a re-render, a replay, a rollback and a reload perform
    // none again); a check seen under SKIP is spent unperformed. live: the reader is on the stage itself (nothing over it, no
    // skip, the box shown). choose: the scene's onCheckChoose({record, choice}) answering an awaiting record. null otherwise.
    const leaseCheckList = leasing && !leaseView.borrow && !readerPanel ? leaseView.scene?.checks || null : null;
    const leaseChecks = leaseCheckList ? {key:leaseView.key,
        checks:leaseCheckList.filter(record => { if (typeof record.atLine !== 'string') return true; const at = pages.findIndex(row => row.lineId === record.atLine); return at >= 0 && at <= page; }),
        live:stageRevealed && !skipping && !film && !hidden && !backlog && !configOpen && !galleryOpen && !pageOpen && !menuOpen && !leaseOverlay, skipping,
        spend:callId => spendLeaseKey('check', callId),
        choose:leaseView.scene.onCheckChoose ? (record, choice) => leaseView.scene.onCheckChoose({record, choice}) : null} : null;
    // A scene presented under an entrance's cover (the renderer starts with the load) plays its one-shots once it is shown.
    const heldPresented = React.useRef(null);
    React.useEffect(() => {
        if (!entryGate.visible || heldPresented.current === null) return;
        const revision = heldPresented.current;
        heldPresented.current = null;
        onPresented(revision);
    }, [entryGate.visible]);
    // Skip is silent: the voice sounding when it starts stops with it (SKIP_START cuts the page's SE, the widget stage its SE).
    React.useLayoutEffect(() => {
        if (!skipping) return;
        voicePlayer.stopPlayback(); runtime.store.dispatch({type:'SKIP_START'});
        return () => runtime.store.dispatch({type:'SKIP_END'});
    },[skipping,runtime.store]);
    const moodList = bubbleMoodList(lineConfig, current ? bubbleCharacter(lineConfig, current)?.alias : undefined);
    // The DOM UI follows the scene (colour, flashes, vignette, grain, shake) through the stage root.
    React.useLayoutEffect(function () {
        const root = rootRef.current;
        if (!root || typeof document === "undefined") return;
        const opener = document.activeElement;
        root.focus({ preventScroll: true });
        // After the same commit uncovers the chat (GalStageHost): focusing inside the still-covered
        // transcript would force its whole skipped layout first.
        return () => { queueMicrotask(() => { if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true }); }); };
    }, [sessionId]);
    const onUi = stageViews.lookUi.useApply(rootRef);
    const track = accepted.music;
    // Every dialogue consumer resolves the same current figure ref; off-stage speakers keep their card identity.
    const speakerRows = React.useMemo(() => stageViews.speaker.rows(pack.characters), [pack.characters]);
    const stageSpeaker = React.useCallback(row => stageViews.speaker.key(config,speakerRows,row,leasing && !readerPanel), [leasing,readerPanel,config,speakerRows]);
    const speaker = stageSpeaker(current);
    const skinSweep = useSkinSweep(activeSkin, { loading: entryGate.phase === "loading" || entryGate.phase === "slow", stage: revealed && !stageLeaving, menu: menuOpen, config: configOpen, backlog,
        // page: every page the reader turns to, a box card of a long page included (its text is replaced just as a page's);
        // the page's speaker lets transitions.page.enter.sameSpeaker keep a change of speaker quiet (§18 N14)
        choices: choicesUp, page: skipping || runtime.cursor.mode === "history" ? "" : readTurn + ":" + page + ":" + card }, reading.reducedMotion === true, speaker);
    // a change of speaker (to someone) plays its shapes once.
    const speakerSweep = useSkinSweep(activeSkin, { speaker: skipping || runtime.cursor.mode === "history" ? "" : speaker }, reading.reducedMotion === true);
    const audio = playingHere && player.audio ? player.audio : null;
    // while a phone contact speaks on the call, her figure on
    // stage moves its mouth to the call's voice (and nobody else's does).
    // The phone call module is optional to the stage, as music and sound are: without it the phone offers no call.
    const phoneCall = typeof phoneModCall === 'object' && phoneModCall ? phoneModCall : null;
    const phoneCallKey = React.useSyncExternalStore((phoneCall || GAL_NO_PHONE_CALL).subscribe, (phoneCall || GAL_NO_PHONE_CALL).stage);
    const phoneVoice = phoneCallKey ? phoneCall.speaking() : null, callAudio = phoneVoice?.audio || null;
    voiceSeen.current = {voice, view:galVoiceView(voicePlayer, voice)};
    const voiceError = (playingHere ? player.error : null) || voicePlayer.getError(voice);
    const voiceState = readerPanel && reader?.voiced ? (reader.playing ? "playing" : "ready")
        : voiceError ? "error" : playingHere ? (player.audio ? (player.audio.paused ? "paused" : "playing") : "loading") : voice ? "ready" : "";
    // The top-right voice line (notices.cjs useVoiceStatus): her reply on a call, else the line on screen (silent under SKIP).
    const callVoice = React.useSyncExternalStore((phoneCall || GAL_NO_PHONE_CALL).subscribe, () => galCallVoice(phoneCall));
    const voiceStatus = useGalVoiceStatus(callVoice ? JSON.parse(callVoice)
        : voice && !skipping && voiceSkipped ? {key:[voice.owner, voice.id], state:"text"}
        : voice && !skipping && (voiceState === "error" || voiceState === "loading") ? {key:[voice.owner, voice.id], state:voiceState} : null);
    // A phone held as a reading sheet (handheld: the call fills the screen, widgets.cjs is-reading) covers the top bar: the
    // call's voice line then stands over the sheet's top-right instead, the same notice in one place only.
    const voiceOverSheet = Boolean(voiceStatus && callVoice && !sourceWidget.paused && sourceWidget.items.some(item => item.presentation.state === "open" && item.presentation.surface === "sheet"));
    const topVoice = voiceOverSheet ? null : voiceStatus;
    // the call view the phone page leaves clear - her stage
    // figure (the stage's own entry when she stands on stage, else a figure loaded off stage), the player's own while the camera
    // is on, the stage's background behind her. The scene draws it over everything, in the page's boxes.
    React.useSyncExternalStore(phoneCall?.videoSubscribe || GAL_NO_PHONE_CALL.subscribe, phoneCall?.videoKey || GAL_NO_PHONE_CALL.stage);
    const callVideo = phoneCall?.video ? phoneCall.video() : null;
    const callView = callVideo ? galCallView(callVideo, packFigureRenderInputs, {skipping, sessionId}) : null;
    const renderInputs = stageViews.speaker.voiceInputs(pack.characters, {audio,speaker,skipping,turn,page,sessionId,phoneVoice,callAudio,phoneCallKey});
    const shotHere = !leasing && !awaiting && shot.key === (runtime.cursor.anchor ? JSON.stringify([runtime.cursor.visitId, runtime.cursor.anchor.paragraphId, runtime.cursor.anchor.offset]) : '');
    // reserve the full directed cast's slots while individual resources arrive.
    // A lease's actors stand through the same cast input, left to right (the card's order), each as the stage figure of its
    // card character (stageSpeaker); one with no figure loaded on this stage draws no sprite. focus / dim / emotion ride along.
    // A game's figures follow its reading: a line read with a speaker stands that speaker alone (a focus actor - a picked target -
    // stays), the player's own line or a name with no figure standing nobody; narration keeps the scene's actors. While the player
    // writes (scene.input, the choice menu) the box keeps the line read last, and its speaker stands as on any choice - unless
    // the input's since puts that line behind the turn (sinceYields).
    const speakerOnly = leasing && leaseView.lease?.scene.speakerOnly === true;
    // a line given way to the player's turn (sinceYields) is not read for who stands: as with nothing read, the scene's own
    // actors (a speakerOnly game: nobody), so the past speaker does not stand behind the player's menu as if still speaking
    const leaseActors = leasing ? stageLeaseActors(leaseView, sinceYields ? null : pages?.[page], borrowed, narrow).filter(actor => !!renderInputs.get(actor.id)?.stage) : null;
    const members = leaseActors ? leaseActors.map((actor, index) => ({id:actor.id, x:(index + 1) / (leaseActors.length + 1), gaze:null, lease:actor}))
        : state ? stageViews.speaker.members(state).filter(member => !!renderInputs.get(member.id)?.stage) : [];
    const xs = Object.fromEntries(members.map(member => [member.id,member.x]));
    const figureSizing = (selected, input) => ({pack:true,heightCm:selected.heightCm,version:1,source:selected.geometry.stage,sourceUrl:input.src,heightBasis:selected.heightBasis,outfitKey:selected.outfitKey,anatomy:selected.anatomy,head:selected.head,face:selected.face,assetScale:selected.anatomy?.assetScale ?? 1,elevationCm:selected.elevationCm});
    // A lease's cast is placed by the card, not the director: its ruler is its own whole table (everyone lent who can
    // stand), never the story scene's (a taller seat than that ruler stood with its head over the top of the stage).
    const rulerTable = leasing ? borrowed?.table || pack.characters : [];
    const rulerKey = leasing ? rulerTable.map(c => [c.alias, c.heightCm, c.outfitKey, renderInputs.get(c.alias)?.stage?.src || ''].join(':')).join('|') : '';
    const rulerFigures = React.useMemo(() => leasing ? rulerTable.filter(c => c.views?.stage).map(c => ({figureSizing:figureSizing(c, renderInputs.get(c.alias)?.stage || {})})) : null, [rulerKey]);
    // The rest of a lease's table joins preload as each model arrives after reveal (live2d-figures.cjs).
    const figurePreload = pack.characters.flatMap(c => { const input = renderInputs.get(c.alias)?.stage; return input?.kind === 'live2d' ? [{key:c.alias, url:input.url, figureSizing:figureSizing(c, input)}] : []; });
    const items = members.map(member => {
        const selected = pack.characters.find(figure => figure.alias === member.id), input = renderInputs.get(member.id).stage;
        return {...input,alias:member.id,x:member.x,speaking:member.id===speaker,light:member.light,color:colorOf(member.id),shade:stageViews.speaker.shade(member.id,speaker,members,leasing ? null : state?.camera,skinFigures.dimListeners),
            ...(member.lease ? {emotion:member.lease.emotion,focus:member.lease.focus,dim:member.lease.dim,unfiltered:member.lease.unfiltered === true} : null),
            // reopening/restoring is not a new entrance (same policy as the background cut).
            visible:true,enter:forwardReading&&!skipping?'soft':'none',exit:'soft',gaze:stageViews.speaker.gaze(member.gaze,member.x,xs),act:shotHere&&shot.acts[member.id]?{name:shot.acts[member.id],nonce:shot.n}:null,
            figureSizing:figureSizing(selected, input)};
    });
    // actorsArea (checked by the projection): the cast stands evenly in that stretch of the stage; on a narrow stage top / scale frame it lower and larger,
    // on a wide one wideScale shrinks it (feet kept)
    const area = leasing && !leaseView.borrow ? borrowed?.area || null : null;
    const areaSlots = area?.from !== undefined ? Object.fromEntries([1, 2, 3, 4].map(count => [count, Array.from({length:count}, (_, index) => area.from + (area.to - area.from) * (index + 1) / (count + 1))])) : null;
    const areaFraming = !area ? null : narrow ? (area.top !== undefined || area.scale !== undefined ? {...skinFigures.framing, ...(area.top === undefined ? {} : {top:area.top}), ...(area.scale === undefined ? {} : {scale:area.scale})} : null)
        : area.wideScale === undefined ? null : {...skinFigures.framing, shrink:area.wideScale};
    const quality = useStageQuality();
    // core stage behaviour; tap reactions borrow the figure's own emotionMap entries.
    for (const item of items) item.reactions = packFigureReactions(pack.characters.find(figure => figure.alias === item.alias),bubbleMoodList(config,item.alias));
    // A tap on a figure is claimed (reaction, no page turn) only while a stage click would be a plain page turn: not while
    // the box is hidden (the click brings it back), a click just stopped SKIP, a text card plays, or a menu, the backlog,
    // CONFIG, the gallery or a widget reader is open. Read at click time (gal-scene.js onStageTap).
    const tapGateRef = React.useRef(() => false);
    tapGateRef.current = () => !hidden && !controlsInput.wasInterrupted() && !takeover.up && !backlog && !configOpen && !galleryOpen && !pageOpen && !menuOpen && !sourceWidget.openKey;
    const tapGate = React.useCallback(() => tapGateRef.current(), []);
    // A reaction still is acquired under this session's stage authority on the first tap only (gal-scene.js).
    const tapMedia = React.useCallback(descriptor => {
        const source = stageSessions.get(sessionId)?.getSnapshot().source, owner = stageSessions.resourceOwner;
        return source && owner ? owner.acquire(descriptor,JSON.stringify([source.sessionId,source.authorityEpoch])) : Promise.reject(new Error('RESOURCE_UNAVAILABLE'));
    }, [sessionId]);
    const onStage = alias => members.some(member => member.id === alias);
    // A mod overlay's screen beats (overlay prop screen(name): a core stage effect by its director name, e.g. a check
    // outcome's shake), played by the scene like the director's, under the same safety policy.
    const [modBeats, setModBeats] = React.useState([]), modBeatSerial = React.useRef(0);
    const playModBeat = React.useCallback(name => { if (typeof name === 'string') setModBeats(old => old.slice(-3).concat({op:'beat',kind:'beat',value:name,nonce:'mod:' + (++modBeatSerial.current)})); }, []);
    const sceneEffects = (shotHere ? shot.effects.concat(shot.emotes.filter(effect => onStage(effect.id))) : []).concat(modBeats);
    const faceEmoteCue = shotHere ? shot.emotes.find(effect => !onStage(effect.id)&&effect.id===speaker) : null;
    const faceEmote = faceEmoteCue ? {kind:faceEmoteCue.value,color:colorOf(speaker),nonce:faceEmoteCue.nonce} : debugEmote;
    // the viewport may show only part of the cast; this ranks who stays
    // (gal-scene.js galFigureLayout). The directed cast is never changed.
    const castIds = leaseActors ? leaseActors.map(actor => actor.id) : state ? state.cast : [];
    // a skin may draw no figures (mode none) - presentation only.
    const figuresShown = skinFigures.shown;
    const recentSpeakers = React.useMemo(() => stageViews.speaker.recent(runtime.text.pages, page,
        [turns[turnIndex - 1], turns[turnIndex - 2]].map(value => runtime.textIndex.get(value)?.text?.pages),
        stageSpeaker), [runtime.text.pages, runtime.textIndex, page, turnIndex, stageSpeaker]);
    // On a phone the lease's standing actor is its focus actor, else the speaker.
    const figurePriority = leaseActors ? stageViews.speaker.priority(castIds, [leaseActors.find(actor => actor.focus)?.id || '', speaker])
        : stageViews.speaker.priority(castIds, [speaker, state?.camera.mode === 'close' ? state.camera.actor : '', ...recentSpeakers]);
    const [figureLayout, setFigureLayout] = React.useState(null);
    // the holding performance's speaker shot. From its entry's end (or its
    // start, from: start) only the subject is drawn, framed by its rest head box on its side; through the exit the last shot
    // stays; after it the ordinary stage is back. Presentation only - the cast, positions and camera state are untouched.
    const shotSpec = performancePlayback?.document?.shot || null;
    const shotHolds = Boolean(shotSpec) && (performancePlayback.phase === 'rest' || performancePlayback.phase === 'exit' || performancePlayback.phase === 'entry' && shotSpec.from === 'start');
    const heldShot = React.useRef(null);
    let stageShot = null;
    if (shotHolds && performancePlayback.phase !== 'exit' && performancePlayback.value.phase !== 'exit') {
        const started = performancePlayback.value.startedAt, first = started?.turn === turn ? Math.max(0, started.page) : 0;
        const ids = pages.slice(first, page + 1).map(row => { const alias = stageSpeaker(row); return onStage(alias) ? alias : ''; });
        const subject = stageViews.speaker.shotSubject(ids, shotSpec.side, id => figureLayout?.x?.[id] ?? 0.5);
        stageShot = subject ? { ...subject, ...stageViews.speaker.shotSide(shotSpec, subject.side) } : null;
        heldShot.current = stageShot;
    } else if (shotHolds) stageShot = heldShot.current;
    else heldShot.current = null;
    const layers = React.useMemo(() => createPackSceneLayers(),[]);
    const layeredScene=React.useMemo(()=>packPerformanceScene(pack.scene,performanceLayer.look),[pack.scene,performanceLayer.look]);
    const packLayers = layeredScene ? layers(layeredScene) : null;
    // A game's lease is a screen of its own: the story's world state (its weather, held screen look, camera, depth of field) is not
    // kept under it; its own screen look is the scene's (scene screen). A story's borrow is the story and keeps its weather and look.
    const gameWorld = leasing && !leaseView.borrow;
    // A game following its director (lease.game.director) takes its weather, and its held screen look where the card gives none.
    const gameDirector = gameWorld ? leaseView.lease?.game?.director || null : null;
    if (entryGate.visible && entryPage.current === null) entryPage.current = turn + ':' + page;
    // the effects tables the one resolver merges over the engine's defaults
    // (card-local > skin > engine; card-local entries arrive with P3), and the one safety policy.
    const effectTables = React.useMemo(() => ({skin:activeSkin?.resolvedEffects?.effects || null,local:null,screen:activeSkin?.resolvedEffects?.screen || 576}),[activeSkin]);
    const effectSafety = stageSafety(reading,typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const sceneChange = stageEffectResolve('transition',effectTables.skin,effectTables.local);
    const changeKind = pack.scene?.transition || sceneChange.default;
    const scene = {presentationRevision:accepted.presentationRevision,leaseEntry,figureScale:leasing ? null : accepted.layout?.ruler || accepted.ruler,rulerFigures,core:pack.core || '',quality,film,holding:false,visit:runtime.cursor.visitId,snap:!entryGate.visible || runtime.cursor.mode === 'history' || skipping,
        lateFade:entryGate.visible && !skipping && entryPage.current === turn + ':' + page,
        // a picture the player switched to (bg-manual.js) takes its own transition (fade, or cut under 「减少动态」).
        background:pack.scene?.backgroundUrl ? {identity:pack.scene.backgroundMedia.identity,url:pack.scene.backgroundUrl,relight:pack.scene.backgroundMedia.relight || null,scene:JSON.stringify(pack.scene.background),transition:pack.scene.userTransition || (forwardReading&&!skipping?changeKind:'cut'),timing:!pack.scene.userTransition ? sceneChange : null} : null,
        backdropBlur:leasing && !borrowKeepsScene ? borrowed?.scene?.blur || 0 : 0,backdropLight:gameWorld ? stageViews.lease?.lightAt(leaseView.scene, pages, page) || null : null,hideFigures:!!accepted.cg || cg.visible,figureMode:figuresShown ? 'stage' : 'none',figuresAway:sourceWidget.phoneShade,covered:(sourceWidget.covered && !callView) || openDeclared?.size === 'full',reducedMotion:reading.reducedMotion===true,figures:items,cutCast:speakerOnly,figureLayout:{cast:castIds,priority:figurePriority,slots:areaSlots || skinFigures.slots,max:skinFigures.max,phone:skinFigures.phone,framing:areaFraming || skinFigures.framing},packLayers,grade:packLayers?JSON.stringify([packLayers.time,packLayers.mood]):'',timeFadeMs:pack.scene?.timeTransitionMs || 0,figureLighting:pack.scene?.figureLighting !== false,
        tapGate,tapMedia,weather:gameWorld ? gameDirector?.weather || 'none' : state?.weather || 'none',screen:(gameWorld ? (gameDirector && leaseView.lease.scene.screen === undefined ? gameDirector.screen : leaseView.scene?.screen) : state?.screen) || null,camera:leasing ? {shot:'',target:''} : {shot:state?.camera.mode || '',target:state?.camera.actor || ''},dof:leasing ? null : state?.dof,effects:sceneEffects,effectTables,safety:effectSafety,skipping,preload:[],figurePreload,
        // The inner-monologue backdrop (the resolved `thinking` effect) while the line on screen is inner monologue.
        thinking:!awaiting && !transitioning && current?.thought ? stageEffectResolve('thinking',effectTables.skin,effectTables.local) : null,
        animatedUi:Boolean(speaker || stageConfig.widgets || !typed || title || faceEmote), callView};
    const displayScene = scene;
    function onSceneDebug(effect) {
        if (effect.op === "title") setTitle({ text: effect.value, nonce: "debug:" + Date.now() });
        else if (effect.op === "emote" && stageViews.emotes.kinds.includes(effect.value)) setDebugEmote({ id: effect.id, kind: effect.value, color: effect.color || colorOf(effect.id), nonce: effect.nonce });
    }
    const place = pack.scene?.backgroundName || '';
    // accepted CG suppresses the face DOM through the complete exit handoff.
    // an ADV layout shows the face window only where its skin places a portrait.
    // an ADV layout without a face window of its own
    // (art.portrait) shows none on wide stages, where its figures stand; on a phone the face shows as a chip on the box's top edge
    // (theme.css「phone face chip」) - out of the text's flow, so no face column (facing) either. faceMode is set below,
    // once the box speaker and who stands on stage are known.
    // a phone line is read in the phone; the dialogue box stays up and keeps the last line read
    // outside the phone (no blank, no hide, no face handoff). The phone line still types through a hidden reader, which
    // drives the phone's reveal, AUTO and the next-page cue exactly as before.
    const phoneLine = Boolean(!leasing && sourceWidget.phoneLine && current && !transitioning && !awaiting);
    const heldBox = React.useRef(null);
    let boxIndex = page;
    if (phoneLine) { boxIndex = -1; for (let i = page - 1; i >= 0; i--) if (!phoneModBeat(receivedDirection, pages[i]?.para)) { boxIndex = i; break; } }
    const boxLine = !phoneLine ? current : boxIndex >= 0 ? pages[boxIndex] : heldBox.current && heldBox.current.turn < turn ? heldBox.current.line : null;
    if (!leasing && !phoneLine && current && !transitioning && !current.pending) heldBox.current = { turn, line: current };
    const boxSpeaker = phoneLine ? (boxLine?.kind === 'line' ? bubbleCharacter(config,boxLine)?.alias || '' : '') : speaker;
    const speakerColors = useSpeakerColors(!leasing && !props.clipPager ? sessionId : '', config, props.data?.temporarySpeakerColors,
        [current,boxLine].filter(row => row?.kind === 'line'));
    const colorPending = !leasing && speakerColors?.pending(boxLine);
    const boxMoodList = phoneLine ? bubbleMoodList(config, boxLine ? bubbleCharacter(config, boxLine)?.alias : undefined) : moodList;
    const portraitFace = !film && speaker ? portraits.get(speaker) || null : null;
    const boxFace = phoneLine ? (!film && boxSpeaker ? portraits.get(boxSpeaker) || null : null) : portraitFace;
    // a cast figure is never dropped silently. A sprite outfit
    // without any image stands in as its avatar (its slot), and every display fallback is listed in the stage notice.
    const castMembers = state && !leasing ? stageViews.speaker.members(state) : [];
    const standIns = castMembers.filter(member => !renderInputs.get(member.id)?.stage && portraits.get(member.id)?.src && stageViews.speaker.standIn(pack.characters.find(figure => figure.alias === member.id)))
        .flatMap(member => !figureLayout ? [member] : member.id in figureLayout.x ? [{...member, x:figureLayout.x[member.id]}] : []);
    const spriteFallbacks = useGalSpriteFallbacks(sessionId, stageViews.speaker.fallbacks(pack.characters, alias => castMembers.some(member => member.id === alias), alias => !!portraits.get(alias)?.src));
    // the host projected an on-stage Live2D figure down to its sprite (no Core).
    // 「人物重名」: read again whenever the card's figures or their pack revisions change (a rename, an alias removed, a
    // pack switched off), not on every page: the projection's avatars list every enabled figure of the card's packs, each
    // with its pack revision. A figure in the notice leaves the stage for its page in 素材库 (as 回想's 编辑).
    const nameConflicts = useGalNameConflicts(sessionId, JSON.stringify((accepted.avatars || []).map(figure => [figure.ref?.packId || '', figure.ref?.figureId || figure.alias, figure.revision || ''])));
    const openConflictFigure = figure => { const open = stageViews.notices.openLibrary; props.onExit(); if (open) void open(sessionId, {packId:figure.packId, kind:'figures', figureId:figure.figureId}); };
    // the speaker's own 声音 page, for a voice she has not finished (the name plate's ⚠ opens it; labels.cjs).
    const speakerRef = characterOf(speaker)?.ref;
    const openLibrary = stageViews.notices.openLibrary;
    const openSpeakerVoice = openLibrary && speakerRef?.packId ? () => { props.onExit(); void openLibrary(sessionId, {packId:speakerRef.packId, kind:'figures', figureId:speakerRef.figureId, tab:'voice'}); } : null;
    const live2dMissing = pack.characters.some(figure => figure.diagnostics?.includes('live2d-core-missing') && castMembers.some(member => member.id === figure.alias));
    const live2dRequest = React.useCallback((method, args) => rpc(method, args, sessionId), [sessionId]);
    // Who the stage draws (a figure or its stand-in): the box anchors to them, and a skin's off-stage face rule reads it.
    const speakerDrawn = alias => figuresShown && (members.some(member => member.id === alias) || standIns.some(member => member.id === alias));
    // on a wide stage a box
    // speaker drawn on stage shows no face - the figure is the speaker - so the page is faceless (no column, as narration; the
    // face side stays mounted, so the last face clears as it does before narration); phones keep it.
    const faceOffStage = !narrow && activeSkin?.resolvedArt?.marks?.['data-fk-skin-portrait-when'] === 'off-stage' && Boolean(boxSpeaker) && speakerDrawn(boxSpeaker);
    // a phone portrait shows a box face only where the skin places one for it (data-fk-skin-phone-face: its phone side on
    // the box, or the chip it opts into; skin-fix r4) - the classic stage, a skin without art and a wide stage's face
    // window or bust show none there (an engine default for every skin).
    const artMarks = activeSkin?.resolvedArt?.marks;
    // A CG hides the face column only for skins that draw no portrait panel: a framed skin keeps its panel (and the text's room beside it) under a CG.
    const cgHidesFace = (accepted.cg || cg.visible) && !(advLayout && artMarks?.['data-fk-skin-portrait'] && !narrow);
    const faceMode = film || cgHidesFace || narrow && !(artMarks && 'data-fk-skin-phone-face' in artMarks) ? 'off' : advLayout && !artMarks?.['data-fk-skin-portrait'] ? (narrow && artMarks?.['data-fk-skin-face-chip'] === '' ? 'chip' : 'off') : 'always';
    // the gutter is latched per page (useGalFaceColumn); every theme only shows a face in a page
    // that reserved its column (narration and faceless pages start at the
    // box padding in every theme, not only classic).
    const pageKey = readTurn + ":" + page + ":" + card + (transitioning ? ":transition" : "");
    // A phone line keeps the held line's page key, so the box's face and gutter do not change hands.
    const boxPageKey = !phoneLine ? pageKey : heldBox.current && boxLine === heldBox.current.line ? heldBox.current.key : turn + ":" + boxIndex + ":held";
    if (!phoneLine && heldBox.current && heldBox.current.line === current) heldBox.current.key = pageKey;
    const name = current && current.kind === "line" ? bubbleDisplayName(current, lineConfig) : "";
    const boxName = !phoneLine ? name : boxLine && boxLine.kind === "line" ? bubbleDisplayName(boxLine, config) : "";
    // a named line the avatar resolver (portraits) gives no face shows the skin's stand-in - its image, or the engine's disc
    // with the displayed name's first glyph - in the face window; narration shows none. Without the declaration such a page
    // stays faceless, as before.
    const placeholderSpec = activeSkin?.resolvedArt?.placeholder || null;
    const standIn = placeholderSpec && boxName && !boxFace?.src ? galPlaceholderFace(placeholderSpec, boxName) : null;
    const facing = useGalFaceColumn(sessionId, boxPageKey, boxSpeaker, portraits, lineConfig.characters, faceMode === "always" && !faceOffStage, Boolean(standIn));
    // the shown skin's sound palette replaces the engine's UI cues and voices the
    // stage's own moments - auto / skip switched on (a moment it has no sound for stays silent). A page turn and a speaker
    // change are always silent (mainstream galgame: they would step on the voice line's start).
    const skinSfx = activeSkin?.resolvedSfx || null;
    React.useEffect(() => galSkinSfx("", skinSfx), [skinSfx]);
    // The shown skin's `duck` amounts (upstream stage core 37) while it shows; the engine's once it goes.
    const skinDuck = JSON.stringify(activeSkin?.duck || null);
    React.useEffect(() => {
        if (typeof forkStageAudio !== "object" || !forkStageAudio?.duckBy) return undefined;
        forkStageAudio.duckBy(JSON.parse(skinDuck));
        return () => forkStageAudio.duckBy(null);
    }, [skinDuck]);
    React.useEffect(() => { if (auto) galSkinSfx("auto"); }, [auto]);
    React.useEffect(() => { if (skipLatch) galSkinSfx("skip"); }, [skipLatch]);
    const face = !faceOffStage && (facing || faceMode === "chip") ? standIn || boxFace : null; // a chip takes no column: it shows whenever the speaker has a face
    // a bust portrait is the box speaker's own stage figure, drawn by the
    // scene; the face window keeps the avatar only for a speaker without a figure on stage.
    // a framed portrait (art.portrait.bust) walks the skin's source order
    // (stageSkinPortraitOrder) for the box speaker and takes the first they have: sprite = their static 差分 picture whatever their
    // stage form and whether they stand on stage (their face record's still, packStillMedia), avatar = the face window, bust =
    // their own stage figure cut live (on stage only). The scene
    // draws a sprite or bust; the face window steps aside while it does (data-fk-portrait-bust).
    const bustSpec = activeSkin?.resolvedArt?.bust || null;
    let bustAlias = '', portraitStill = null;
    // only with the text box that carries the speaker's line: a whole-stage lease screen (textbox: false, e.g. a card's walking map)
    // and the reply wait show no box, so no bust (its layer stands over the lease HUD, .fork-gal-bust).
    if (bustSpec && faceMode !== 'off' && !faceOffStage && boxSpeaker && !leaseFull && !awaiting) for (const source of bustSpec.order) {
        if (source === 'sprite' && (portraitStill = packStillMedia(pack.avatars.find(figure => figure.alias === boxSpeaker)))) { bustAlias = boxSpeaker; break; }
        if (source === 'avatar' && boxFace?.src) break;
        if (source === 'bust' && members.some(member => member.id === boxSpeaker)) { bustAlias = boxSpeaker; break; }
    }
    scene.bust = bustAlias && !stageShot ? {...bustSpec,alias:bustAlias,still:portraitStill} : null;
    scene.shot = stageShot ? { alias: stageShot.alias, head: stageShot.head, roll: stageShot.roll } : null;
    // face → no-face pages clear the face before writing (useGalFaceHandoff). Every theme's text
    // column follows the gutter. Skip and backward reading show the final state at once.
    const faceSnap = skipping || !forwardReading;
    const calmMotion = reading.reducedMotion === true;
    const handoff = useGalFaceHandoff(sessionId + ":" + boxPageKey, { facing, shown: Boolean(face && (face.src || face.glyph)), moves: faceMode !== "off", snap: faceSnap || !!accepted.cg || cg.visible, calm: calmMotion, typed });
    const historyRolls=stageViews.playback.usePlayback({sessionId,runtime,reading,auto,skipping,hidden,sourceWidget,
        overlay:backlog||configOpen||galleryOpen||pageOpen||menuOpen||leaseOverlay||!!insert,typed,current,atEnd,awaiting,sceneHolding,
        line:{turn,page,card,inputCard,transitioning,subtitles,inputSubtitles,lastCard,voice,audioBusy,voiceEnded,heldMs:handoff.heldMs,film,pageCount:pages.length,rollPlace:Boolean(readerPlace && (readerPlace.first || readerPlace.end))},
        performance:{replayable:performanceKinds.replayable,holds:[...modPerformances.holds,{remainingMs:cg.holdMs()}],holdKey:cg.holdTick,blocking:takeover.busy||!!title,dialogueHeld,busy:presentationBusy}},
        {advance:()=>go(1,true),finishSkip:()=>{turnPastEnd();stopSkip();},finishTyping:()=>setTyped(true)});
    // An insert page holds the playback clock (overlay above): AUTO turns it a wordless page's wait (the CONFIG auto wait,
    // galAutoDelay), at least the picture minimum, after its picture has shown, or passes it once the grace from reaching
    // it ends with nothing shown (pictures.cjs autoDelay); skip passes it at once.
    React.useEffect(() => {
        if (!insert) return;
        if (skipping) { setInserted(null); return; }
        if (!auto || picturePaused || hidden || backlog || configOpen || galleryOpen || pageOpen || menuOpen) return;
        const shown = !!insertPageKey && pictureShown === insertPageKey;
        const timer = setTimeout(() => go(1, true), stageViews.pictures.autoDelay(shown, options.configText.autoDelay(reading, false, ''), Date.now() - insert.since));
        return () => clearTimeout(timer);
    }, [insert, auto, picturePaused, skipping, hidden, backlog, configOpen, galleryOpen, pageOpen, menuOpen, pictureShown, insertPageKey]);
    function lineNamePlate(config) {
        return name ? h(GalNamePlate, { key: name, name, tag: leasing ? current.tag : undefined, badge: leasing ? current.badge : undefined, parts: nameInitials && !film ? galNameParts(name, bubbleCharacter(config, current)) : null, latin: nameLatin && !film ? figureLatin(bubbleCharacter(config, current)) : null, mood: bubbleMoodBadge(current.mood, moodList, config, nameMood ? undefined : speaker)?.label, classic, film, ransom, voiceState: voiceBox === "control" || voiceBox === "notice" && voiceState === "error" ? voiceState : "", voiceError, onReplay: replay, onOpenVoice: openSpeakerVoice }) : null;
    }
    // Portraits retain historical stage actor keys; the card speaker identifies the same figure by ref.
    function avatarOf(entry) { return stageViews.speaker.avatarOf(lineConfig, pack.avatars, portraits, entry); }
    function nameOf(alias) { const character = bubbleCharacter(lineConfig,alias); return character && character.name || ""; }
    // The lease HUD's names (its seat list, actors and speakers) with the face the backlog would show for each (avatarOf); unresolved: none.
    // still: the figure's whole static 差分 picture and its head box (packFigureStill: {hash, head}) with its pack, for the
    // HUD's FigurePortrait; none without a picture.
    function leaseHudRows() {
        const lentAvatars = borrowed?.avatars || [];
        const lentFaces = leaseView.scene.figures ? portraits : stageViews.speaker.portraits(lentAvatars, sessionId);
        const stillOf = figure => {
            const still = figure ? (figure.still === undefined ? options.resourceDependencies?.packFigureStill?.(figure) : figure.still) : null;
            return still?.hash && figure.ref?.packId ? {packId:figure.ref.packId, hash:still.hash, head:still.head} : undefined;
        };
        // color: the figure's image colour (the card's character, else the lent figure's), as the name plate and bubbles read it
        return leaseView.scene.hudNames.map(name => {
            const lent = leaseLent.find(row => row.name === name);
            if (leaseView.scene.figures) {
                const figure = lentAvatars.find(row => lent && row.alias === lent.alias);
                return {name, face:lentFaces.get(lent?.alias), still:stillOf(figure), color:lent?.color, pack:lent?.pack};
            }
            const figure = stageViews.speaker.figureOf(config, pack.avatars, {name});
            return {name, face:avatarOf({name}) || lentFaces.get(lent?.alias) || undefined, still:stillOf(figure), color:(lent ? lent.color : bubbleCharacter(config, {name})?.color) || undefined};
        });
    }
    // Generic skin hook: the box carries --speaker-x / --stage-w (stage px) only while the line's speaker stands on stage.
    // Under a shot the subject's side is known exactly (no body sampling lag): the statement stands opposite at once.
    // Narration under a shot takes the subject's side too, so it never lies across the figure.
    const shotWide = stageShot && figureLayout?.width > 640;
    const speakerAnchor = stageShot ? ((boxLine?.kind === 'line' && boxSpeaker === stageShot.alias || boxLine?.kind === 'narration') && figureLayout?.width > 0 && !film && !accepted.cg && !cg.visible
        ? { x: Math.round((shotWide ? stageShot.head[0] : 0.5) * figureLayout.width), width: Math.round(figureLayout.width), u: shotWide ? stageShot.head[0] : 0.5, side: stageShot.side } : null)
        : stageViews.speaker.anchor({ line: boxLine, speaker: boxSpeaker, layout: figureLayout, covered: film || !!accepted.cg || cg.visible || sourceWidget.phoneOpen,
        drawn: speakerDrawn });
    const color = (!leasing && speakerColors?.color(current)) || (speaker ? colorOf(speaker) : '');
    const boxColor = (!leasing && speakerColors?.color(boxLine)) || (boxSpeaker ? colorOf(boxSpeaker) : '');
    const speakerTint = /^#[\da-f]{6}$/i.test(boxColor) ? boxColor : '';
    // art.nameplate.tint (skin-interface.md §2.5): the name's glyphs in the speaker's hue at the plate ink's luminance.
    // art.textbox.height fit lines (skin-interface.md §2.3): the shown card's lines and block set the box's height.
    const boxFit = (transitioning ? inputSubtitles : subtitles).fit;
    // A card's lines stand centred in the box's reading room (theme.css「A fixed box, its lines centred」); a card shown while
    // its page still streams keeps a full card's place until it is left, so arriving lines never move the typed ones.
    const openCard = React.useRef(null), cardKey = sessionId + ":" + turn + ":" + page + ":" + card;
    if (!transitioning && !phoneLine && current && current.pending && lastCard) openCard.current = cardKey;
    const openBlock = openCard.current === cardKey && !transitioning && !phoneLine ? subtitles.block : 0;
    const nameTint = speakerTint && activeSkin?.resolvedArt?.marks?.["data-fk-skin-art-name-tint"] !== undefined ? stageSkinTint(activeSkin.nameplate.paint.fg, speakerTint) : "";
    const cueCursor = React.useMemo(() => activeSkin?.cursor && activeSkin.resolvedArt?.tintCue && speakerTint
        ? { ...activeSkin.cursor, ...Object.fromEntries(["color", "accent"].filter(key => activeSkin.cursor[key]).map(key => [key, stageSkinTint(activeSkin.cursor[key], speakerTint)])) } : activeSkin?.cursor, [activeSkin, speakerTint]);
    // the speaker's colour on the stage root too, for what lives outside the
    // box - a button's tint mask (the SKIP frame) and, where the skin opts in (art.textbox.tint.menu), the stage menu's accent:
    // the skin's accent in the speaker's hue, kept readable on its panel. Narration and a speaker without a colour: none.
    const menuTint = React.useMemo(() => speakerTint && activeSkin?.resolvedArt?.marks?.["data-fk-skin-art-tint-menu"] !== undefined ? stageSkinMenuTint(activeSkin, speakerTint) : null, [activeSkin, speakerTint]);
    // the box speaker's own art from the skin (art.cast,
    // keyed by the figure id): its box / plate images and name inks ride on the box as tokens.
    const boxCast = boxSpeaker && boxLine?.kind === "line" && activeSkin?.resolvedArt?.cast ? activeSkin.resolvedArt.cast[characterOf(boxSpeaker)?.ref?.figureId] || null : null;
    // Classic theme (the default): the name is the box's first line (【名字】), spoken lines read 「…」, the side
    // image rises out of the box's left end. Every theme puts the replay button right after the name.
    const theme = stageConfig.theme || "classic";
    const classic = theme === "classic" && !advLayout;
    useFigureTextContrast(React,rootRef,true,theme,film,boxColor,boxName,boxLine?.mood);
    const shownText = current ? (transitioning ? inputSubtitles.text : !film && classic && current.kind === "line" ? galQuoted(subtitles.text, current.pending) : subtitles.text) : "";
    // the page's text marks in the words the box shows (a subtitle card of the page, a quoted line)
    const boxMarks = (function () {
        const shift = current?.textMarks?.length && !transitioning ? shownText.indexOf(subtitles.text) : -1;
        let own = [];
        if (shift >= 0) {
            const start = Array.from(current.text).slice(0, subtitles.cards[card]?.start || 0).join('').length;
            const ranges = stageTextMarks.textMarkShift(current.textMarks, start, subtitles.text.length).map(row => ({...row, start:row.start + shift, end:row.end + shift}));
            own = stageTextMarkRender(ranges, current.textMarkPlace, reading.reducedMotion === true);
        }
        const all = stageTextMarks.textMarksHighlighted(shownText, activeSkin?.textStyle?.highlight, own, React.createElement);
        return all.length ? all : undefined;
    })();
    // the unfinished sentence that may still move to the next page stays
    // hidden on the last card of a streaming narration page, so the page never takes back text it showed. Only the last
    // card is the live tail: an earlier card of a streaming page is complete and types to its end (the typewriter's
    // `pending` hold of the last two glyphs is for the tail only).
    const movable = current && current.pending && current.kind === "narration" && !transitioning && lastCard ? stagePageHeldTail(current.text) : "";
    const heldText = boxLine ? (classic && boxLine.kind === "line" ? galQuoted(boxLine.text, false) : boxLine.text) : "";
    // The stage's wheel gestures: up opens the log, down turns a page. an open overlay that
    // owns scroll (the backlog, Config, gallery, system menu, or an open phone / widget sheet: sourceWidget.scrollOwner)
    // keeps every wheel — over the overlay or over the dimmed stage around it, at the top of its content too. A wheel that
    // landed on the stage scrolls that overlay's view; one the overlay's own view forwarded (fromView) is simply dropped.
    function wheel(event) {
        if (sourceWidget.scrollOwner) { if (!event.fromView) sourceWidget.scroll(event); return; }
        if (backlog || configOpen || galleryOpen || pageOpen || menuOpen || leaseOverlay || leaseLayerOpen() || Date.now() - backlogClosedAt.current < 450) return;
        if (controlsInput.consumeInterrupted()) return; // this notch only stopped a fast-forward
        if (event.deltaY > 0 && !hidden && takeover.skip()) return; // hidden → the box comes back first
        const decision = stageViews.controls.wheel(wheelGesture.current, { now: Date.now(), deltaY: event.deltaY, deltaMode: event.deltaMode, typed, hidden });
        wheelGesture.current = decision.state;
        if (decision.action === 'backlog') openBacklog();
        else if (decision.action !== 'none') input(1);
    }
    // Mixer and Config: cheap previews (a short built-in one-shot, the current voice line).
    const testSfx = pack.audio?.sfx[0]?.url;
    const mixTests = { voice: replayVoice || reader?.voiced ? replay : null, sfx: testSfx ? () => stageSfx.play(testSfx) : null };
    // Boxless narration (centre dim / image band) is opt-in: only a skin that declares art.narration gets a layout; every
    // other skin keeps its own narration box (a figure under classic must not read as another skin).
    const narrationPresentation=React.useRef(null);
    if(!entryGate.visible)narrationPresentation.current=null;
    const narrationLine=sessionId+':'+turn+':'+(boxLine?.para ?? page)+':'+runtime.cursor.visitId;
    narrationPresentation.current=stageNarrationPresentation(narrationPresentation.current,narrationLine,
        {cg:accepted.cg || cg.visible,items:modPerformances.visibleRows,performance:performanceLayer.performance,device:sourceWidget.phoneHeld,regions:modPerformances.regions,scheduled:Object.values(runtime.ledger).map(entry=>({...entry,regions:STAGE_PERFORMANCE_CORE.find(definition=>definition.kind===stagePerformanceKindOf(entry.descriptor))?.regions}))});
    const narrationLayout = activeSkin?.art?.narration ? narrationPresentation.current.layout : undefined;
    const narrationLines = !film && boxLine?.kind === 'narration' && activeSkin?.art?.narration?.lines;
    // while a gained item's frame shows, a skin with
    // art.item.gain.hideText hides the box's words (the original's acquisition has no text up).
    const skinItem = film ? null : activeSkin?.resolvedArt?.item || null;
    const itemHidesText = Boolean(skinItem?.hideText && modPerformances.visibleRows.some(row => row.performance?.payload?.action === 'gain'));
    // A mode's hud.hide puts drawn buttons away while it is on (the debate has no menu gear; Esc still opens the menu); the skin's
    // hud.timer.hide while a HUD view shows, in every mode, so the clock stands in one place across dialogue and debate.
    const timerHide = stageHuds.shown ? activeSkin?.resolvedArt?.timerHide || [] : [];
    const skinButtons = [...(activeSkin?.resolvedArt?.buttons || []).filter(button => !skinMode?.hide.includes(button.action) && !timerHide.includes(button.action)), ...(skinMode && !dialogueHeld && !narrow ? activeSkin?.resolvedArt?.modeButtons?.[skinMode.id] || [] : []),
        // art.pages: the card page whose icon the skin draws, as that drawn button (the first page with the icon)
        ...skinPageButtons(activeSkin?.resolvedArt?.pageButtons, {pages: pageList, open: openCardPage, openId: openPage})];
    // A game's whole-stage screen draws the skin's menu button (art.buttons.menu) where reading draws it, the one drawn button
    // there (no LOG, AUTO or SKIP: nothing reads): every screen of a skin keeps the same way to the menu. Not over a card's own
    // overlay (its close is the only control) nor where the card draws the top bar itself (chrome: 'card').
    const leaseMenuColor = leaseView.scene?.tint ? leaseCast.find(row => row.name === leaseView.scene.tint)?.color : null;
    const leaseSkinMenu = leaseFull && !leaseOverlay && !leaseChromeCard ? skinButtons.filter(button => button.action === 'menu' && !button.mode) : [];
    // is-lease-bare: the whole-stage screen draws no skin button, so its top bar is the plain one (themes.css)
    const leaseBare = leaseFull && !leaseSkinMenu.length;
    const backDisabled = (leasing || turnIndex <= 0) && page === 0 && card === 0 && !transitioning;
    // The menu control (the folded ≡) and ✕, as the bar draws them and as stage controls.
    const menuControl = {id: 'menu', icon: 'menu', label: (globalThis.__dshTavernT?.("common.ba067d31") ?? "菜单（Esc）"), active: menuOpen, onSelect: () => openMenu(false)};
    const exitControl = {id: 'exit', icon: 'close', label: (globalThis.__dshTavernT?.("common.bd7fc5c2") ?? "返回主页面"), onSelect: () => props.onExit()};
    const showMenuFold = Boolean(menuFold || leaseFull);
    // drawn: the card pages a skin button on screen stands for - none on a whole-stage screen, which draws only leaseSkinMenu
    const entryCardPages = { pages: pageList, open: openCardPage, openId: openPage, drawn: (leaseFull ? leaseSkinMenu : skinButtons).filter(button => button.action === 'page').map(button => button.page) };
    // The stage's top-bar controls for the leasing card's hud (stageControls), read from what the bar draws, in its order: the
    // registered entries whose button reports available (place, music, mixer, scene-image, film; other entries by their own
    // id), the card pages' icons (page:<id>), the mods (mod:…, widgets.cjs), the menu control while the bar has it, ✕.
    const stageControls = [...entryOrder('scene'), ...entryOrder('feature')].flatMap(entry =>
        entry.id === 'card-pages' ? cardPageControls(entryCardPages) :
        entry.id === 'widgets' ? stageViews.widgets.controls(sourceWidget) :
        entryStates[entry.id]?.available ? [entryControl(entry, entryStates[entry.id])] : [])
        .concat(showMenuFold ? [menuControl] : [], [exitControl]);
    // data-reduced-motion mirrors CONFIG 「减少动态」 for CSS-only theme motion (the crt power-on/blink).
    const menuProps = leaving => Object.assign({ leaving, sessionId, useChat: props.choiceProps.useChat, Regenerate: props.Regenerate, waitLines, regenerate: menuRegenerate, historical: turn !== latestTurn, latestTurn,
        busy: regenerateBlocked, controls: homes.menu, auto, skipping: skipLatch, atEnd, touch: firstRun.touch, gallery: galleryPresent === true,
        gameItems: leaseView.scene?.menu || [],
        letter: activeSkin?.art?.menu?.rows?.letter, titleLetter: activeSkin?.art?.menu?.title?.letter, glyphTiles: activeSkin?.art?.menu?.glyphTiles,
        // art.menu.tiles.groups: the rows grouped with their captions; the ids the skin's phone menu has an icon for (menu.cjs)
        groups: activeSkin?.art?.menu?.tiles?.groups ? { captions: activeSkin.art.menu.tiles.groups.captions, cols: activeSkin.art.menu.tiles.cols, narrowCols: activeSkin.art.menu.narrow?.rows?.cols } : undefined,
        icons: Object.keys(activeSkin?.art?.menu?.narrow?.rows?.icons || {}),
        pages: readerPanel ? pageList.map(item => item.id === readerPanel.pageId ? {...item, label: (globalThis.__dshTavernT?.("stageController.4b834a85") ?? "返回序章")} : item) : pageList }, menuActions);
    return h("div", { ref: rootRef, tabIndex: -1, className: "fork-gal-stage" + (film ? " is-film" : "") + (backlog ? " is-backlog" : "") + (configOpen ? " is-config" : "") + (menuOpen ? " is-menu" : "") + (hidden ? " is-ui-hidden" : "") + (leaseFull ? " is-lease-full" : hudLine ? " is-hud-line" : "") + (leaseBare ? " is-lease-bare" : "") + (leaseOverlay ? " is-lease-overlay" : "") + (chromeTools ? " is-lease-chrome-tools" : leaseChromeCard ? " is-lease-chrome-card" : "") + (takeover.up ? " is-takeover" : "") + (insertPicture || leavingPicture ? " is-picture" : ""), "data-theme": theme, "data-card-page-menu": pageList.filter(declared => declared.menu).map(declared => declared.id).join(" ") || undefined, "data-entry": entryGate.phase, "data-entrance": entrance.stageAttr, "data-skin-buttons": homes.declared.join(" ") || undefined, "data-reduced-motion": reading.reducedMotion === true || undefined, "data-cg-visible": !!accepted.cg || cg.visible || undefined, "data-narration-layout": narrationLayout, "data-fk-device": device, "data-fk-quality": quality, "data-phone-open": sourceWidget.phoneOpen || undefined, "data-covered": scene.covered || undefined, "data-fk-context": "stage-" + theme, "data-hud": hud.state || undefined, "data-speaking": speaker ? "true" : "false", "data-fk-portrait-bust": bustAlias ? "" : undefined,
        // a square skin (its --gal-ui-radius, stage-skin-adapter.cjs, is 0): its engine widgets drop their soft shadows (theme.css)
        "data-fk-skin-square": activeSkin && (activeSkin.ui?.radius ?? activeSkin.textbox?.shape?.radius ?? 10) === 0 ? "" : undefined, "data-fork-stage-turn": turn, "data-fork-stage-para": para,
        "data-stage-lease": gameLease.lease?.owner, "data-stage-reader": readerPanel?.id,
        "data-fk-tx-leaving": stageLeaving || undefined, "data-fk-tx-entering": stageEntering || undefined, "data-fk-veil": veilShown.current || undefined,
        // the current skin's text percent; theme.css multiplies the skin's own sizes by it
        // and keeps the text block where the skin puts it (data-fk-text-scale: only set off 100%, so 100% is untouched).
        style: { ...(textPercent === 100 ? null : { "--fk-text-scale": textPercent / 100 }), ...(speakerTint ? { "--speaker-tint": speakerTint } : null), ...menuTint }, "data-fk-text-scale": textPercent === 100 ? undefined : textPercent,
        "data-speaker-tint": speakerTint ? "" : undefined, "data-fk-item-gain": itemHidesText || undefined, "data-fk-dialogue-held": dialogueHeld || undefined, "data-fk-shot": stageShot ? stageShot.side : undefined,
        onClick: event => { if (galleryOpen || pageOpen || menuOpen || leaseOverlay || leaseLayerOpen() || event.target.closest("button, a, input, textarea, select")) return; input(1); },
        onPointerMove: hud.onPointerMove, onPointerLeave: hud.onPointerLeave,
        // conventional galgame wheel: up opens the log, down advances.
        // A gesture that just closed the backlog does not also turn pages.
        onWheel: wheel,
        onContextMenu: event => { if (event.target.closest?.("input, textarea, select, [contenteditable=\"true\"]")) return; event.preventDefault(); if (galleryOpen || pageOpen || leaseOverlay || awaiting || insertPicture || !entryGate.visible) return; if (hidden) setHidden(false); else setHidden(true); } },
        h(GalScene, { start:loadGate.visible, onPresented:revision => { loadGate.onPresented(revision, borrowed); if (entryGate.visible) onPresented(revision); else if (entrance.active) heldPresented.current = revision; }, onBackdrop:loadGate.onBackdrop, scene: displayScene, onDebug: onSceneDebug, onUi, onError: setSceneError, reload: sceneReload, onLayout: setFigureLayout }),
        readerPanel ? h('div', {className:'fork-gal-reader-scene', style:{position:'absolute',inset:0,zIndex:1}}, h(stageViews.statusPanel.PluginPanel, {
            key:JSON.stringify([sessionId, readerPanel.pageId, readerPanel.anchor]), sessionId, plugin:readerPanel.plugin, id:readerPanel.id,
            stagePageId:readerPanel.pageId, entryAnchor:readerPanel.anchor, capabilities,
            reader:{publish:setReaderState, paused:backlog || configOpen || galleryOpen || pageOpen || menuOpen, silent:skipping,
                key:(key, released, shiftKey) => window.dispatchEvent(new window.KeyboardEvent(released ? 'keyup' : 'keydown', {key, shiftKey, cancelable:true}))},
        })) : null,
        !accepted.cg && !cg.visible && figuresShown && !stageShot && standIns.length ? h(GalStandIns, { members: standIns, portraits, colorOf }) : null,
        cg.node,
        // the item glow takes the speaker's 形象色.
        // art.item (stage-skin-adv.md): the skin draws the card as the original's frame.
        modPerformances.node && React.cloneElement(modPerformances.node,{accent:color || undefined,skinItem:skinItem || undefined}),
        takeover.node,
        // The insert covers the reading controls, not runtime notices or open panels.
        insertPicture ? h(stageViews.pictures.Page, { key: insertPageKey, picture: insertPicture, auto, paused: picturePaused, Icon,
            onTogglePause: event => { setPicturePaused(value => !value); refocusStage(event); },
            onShown: () => setPictureShown(insertPageKey), onFailed: () => turnPicture(insert.view ? 0 : insert.delta) })
            : leavingPicture ? h(stageViews.pictures.Page, { key: 'leaving:' + leavingPicture.id, picture: leavingPicture, leaving: true }) : null,
        h("div", {className:"fork-gal-scene-hold" + (entryGate.visible ? " is-resolved" : ""), "aria-hidden":true}),
        h(GalWidgets,{owner:sourceWidget,onBacklog:openBacklog,onAdvance:()=>input(1),onWheel:wheel}),
        voiceOverSheet ? h(GalRuntimeStatus, { voice: voiceStatus, overSheet: true, scope: sessionId }) : null,
        sourceWidget.claim ? h('div', { className: 'fork-widget-source-controls', role: 'toolbar', 'aria-label': (globalThis.__dshTavernT?.("stageController.7dc669ce") ?? "模组演出控制"), onClick: event => event.stopPropagation() },
            control('auto', auto ? (globalThis.__dshTavernT?.("common.0e5969c9") ?? "停止自动（A）") : (globalThis.__dshTavernT?.("common.82d3ea01") ?? "自动翻页（A）"), () => { setSkipping(false); setAuto(!auto); }, auto),
            control('skip', skipLatch ? (globalThis.__dshTavernT?.("common.8d6a0e0c") ?? "停止跳过") : (globalThis.__dshTavernT?.("common.5171c625") ?? "跳过（按住 Ctrl 快进）"), toggleSkip, skipping, atEnd),
            control('backlog', (globalThis.__dshTavernT?.("common.980da7d7") ?? "履历（L）"), openBacklog), menuButton(), h('button', { type: 'button', className: 'fork-gal-control', onClick: () => input(1) }, (globalThis.__dshTavernT?.("assetPackCatalogueUi.1fc1afc5") ?? "继续"))) : null,
        // the skin's box and plate motion as numeric keyframes (stageSkinMotionKeyframes).
        skinMotionKeyframes ? h("style", null, skinMotionKeyframes) : null,
        // §9.1: the skin's flat transition shapes sweeping over the stage while a surface comes or goes.
        h(SkinSweep, { sweep: skinSweep }),
        h(SkinSweep, { sweep: speakerSweep }),
        // the skin's swappable images kept decoded (--art-warm, stageSkinArt)
        h("i", { className: "fork-skin-art-warm", "data-fk-layer": "", "aria-hidden": true }),
        // A skin's name and UI faces shaped once while the stage opens (theme.css «skin font warm»): a large CJK face first
        // used at a speaker's entrance otherwise builds its glyph tables in that frame (~70-130 ms at 4k).
        activeSkin ? h("span", { className: "fork-skin-font-warm", "aria-hidden": true }, h("i", null, (globalThis.__dshTavernT?.("stageController.6d17b4fb") ?? "永あA")), h("b", null, (globalThis.__dshTavernT?.("stageController.6d17b4fb") ?? "永あA"))) : null,
        h("svg", { className: "fork-gal-look-defs", "aria-hidden": true, width: 0, height: 0, focusable: "false" },
            h("filter", { id: "fork-gal-look-ui", colorInterpolationFilters: "sRGB", filterUnits: "userSpaceOnUse", x: "-640", y: "-640", width: "5200", height: "3400" }, h("feColorMatrix", { type: "matrix", values: "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0" }))),
        h("div", { className: "fork-gal-letterbox", "aria-hidden": true }, h("i"), h("i")),
        h(stageEntryContextType().Provider, { value: entryStore }, h("div", { ref: topbarRef, className: "fork-gal-topbar", onClick: event => event.stopPropagation(), onFocus: hud.onFocus, onBlur: hud.onBlur },
            h("div", { className: "fork-gal-topleft" },
                turn !== latestTurn && receivedDirection && !["done", "error"].includes(receivedDirection.status) ? h("div", { className: "fork-gal-history-direction", "data-state": receivedDirection.status, "aria-live": "polite" },
                    receivedDirection.status === "running" ? h("span", { className: "fork-gal-history-direction-progress", role: "status" }, (globalThis.__dshTavernT?.("stageController.d41870f0") ?? "演出生成中…")) :
                        h("button", { type: "button", className: "fork-gal-generate-turn", onClick: () => rpc('retryStageDirection',{turn},sessionId).then(() => runtime.store.dispatch({type:'DIRECTOR_WAKE'})) }, (globalThis.__dshTavernT?.("stageController.239ce669") ?? "为这一轮生成演出"))) : null,
                entryDock("scene")), // background (bg-manual.js), BGM (bgm-player.js), 声音 (gal-mixer.js)
            h("div", { className: "fork-gal-topright" },
                entryDock("feature"), // mods (gal-widgets.js), 电影模式
                showMenuFold && !chromeTools ? menuFoldButton() : null,
                // the stage's own ✕, last in the top bar, revealed with it in every skin (a card-chrome desktop: the card's menu has it).
                chromeTools ? null : h("button", { type: "button", className: "fork-gal-quit", title: exitControl.label, "aria-label": exitControl.label, onClick: () => exitControl.onSelect() }, h(Icon, { name: exitControl.icon, size: 16 }))),
            // the runtime notice is laid out from the top bar's own box
            // (theme.css ".fork-gal-topbar > .fork-gal-notices"), so it sits under whatever the skin puts top-right.
            (leaseIssues?.length || interopNotice || awaitingDirection || roundPhase || topVoice || firstRun.keys || firstRun.sound || runtime.indicators.error || accepted.scene?.diagnostics?.length || sceneError || cg.notice || spriteFallbacks.length || nameConflicts.length || live2dMissing || pictureWorking || lateShown) ?
            h(GalRuntimeStatus, { leaseIssues, interopNotice, page: awaitingDirection, round: roundPhase, voice: topVoice, onStop: roundPhase ? stopReply : null, stopping, hints: firstRun, bodyFailure, onRetry: bodyRetry, error: runtime.indicators.error, diagnostics: accepted.scene?.diagnostics, sceneError, onReloadScene: () => setSceneReload(n => n + 1), cgNotice:cg.notice, spriteFallbacks, nameOf, pages: pageList, picture: pictureWorking, nameConflicts, onOpenFigure: stageViews.notices.openLibrary ? openConflictFigure : null,
                pictureReady: lateShown ? { onView: () => { setPictureLate(null); setInserted({key:pictureKey, list:[lateShown.picture], index:0, delta:1, view:true, since:Date.now()}); } } : null,
                live2dRequest: live2dMissing ? live2dRequest : null, scope: sessionId }) : null)),
        // the skin's own LOG / AUTO / SKIP on the stage;
        // with them the top bar's chips wait behind Esc and the folded menu control (theme.css「stage skin: art」).
        // A skin mode's own buttons (modes.<id>.buttons: the debate's fast-forward) while the mode is on and no title holds the box.
        leaseFull ? (leaseSkinMenu.length ? h(stageViews.SkinButtons, { buttons: leaseSkinMenu, menuColor: leaseMenuColor, keyCaps: stageViews.controls.keyCaps, menuOpen, onMenu: () => openMenu(false) }) : null) :
        (skinButtons.length || activeSkin?.resolvedArt?.decor?.length) ? h(stageViews.SkinButtons, { buttons: skinButtons, decor: activeSkin.resolvedArt.decor || [], keyCaps: stageViews.controls.keyCaps, auto, skipping: skipLatch, atEnd, menuOpen, onPage: openCardPage,
            onBacklog: openBacklog, onAuto: () => { setSkipping(false); setAuto(!auto); }, onSkip: toggleSkip, onMenu: () => menuOpen ? closeMenu() : openMenu(false), onKeys: firstRun.toggleKeys }) : null,

        // a whole-stage lease screen (textbox: false) has no text box at all; admission counts its HUD as drawn
        leaseFull ? null : awaiting ? h("div", { className: "fork-gal-box is-awaiting", role: "status", "aria-label": awaitingText },
            activeSkin ? h(StageSkinFrame,{skin:activeSkin,page:'awaiting'}) : h(GalBoxFrame),
            // the box does not echo the submitted text (it reads in the backlog); only the wait.
            // the wait is UI, not story text - the shared wait look (UI type, accent dots and
            // rules, theme.css "stage wait"), and it is the 停止 control while the reply can be stopped.
            h("div", { className: "fork-gal-text fork-gal-writing" }, (function () {
                const wait = awaitingText === GAL_AWAITING_WRITING && writingWaitRef.current
                    ? h(StageWaitLines, { first: writingWaitRef.current.first, start: writingWaitRef.current.start, lines: waitLines }) : h(StageWaitLines, { text: awaitingText });
                return stopReply ? h(StageWaitStop, { label: awaitingText, busy: stopping, onStop: stopReply }, wait) : h("span", { className: "stage-wait" }, h("span", { className: "stage-wait-body" }, wait));
            })()),
            h("div", { className: "fork-gal-progress", "aria-hidden": true })) :
        // is-speaking = the page's line is still being delivered -
        // its words typing, or its voice playing (a skin's art.portrait.frame.speaking frame shows then).
        h("div", { className: "fork-gal-box" + (sourceWidget.claim ? " is-source-widget-line" : "") + (transitioning ? " fork-gal-transition" : "") + (boxLine && boxLine.kind === "narration" ? " is-narration" : "") + (hidden ? " is-hidden" : "") + (boxLeaving ? " is-regen-leaving" : "") + (regenRestoring ? " is-regen-restoring" : "") + (boxYields ? " is-yielding" : "") + (sinceYields ? " is-since" : "") + (skipping ? " is-skipping" : "") + (menuFold && auto ? " is-auto" : "") + (boxLine && boxLine.thought ? " is-thought" : "") + (phoneLine ? " is-phone-held" : "") + (faceMode !== "off" ? " has-face" : "") + (facing ? " is-facing" : "") + (current && !current.pending && !phoneLine && (!typed || voiceState === "playing") ? " is-speaking" : ""), style: { visibility: colorPending ? 'hidden' : undefined, "--bubble-color": boxColor || "var(--fork-accent)", "--speaker-tint": speakerTint || undefined, "--art-np-tint": nameTint || undefined, "--art-fit-block": boxFit ? boxFit.block + "px" : undefined, "--art-qc-n": boxControls.length, "--art-qc-aspect": narrow ? boxControls.map(id => activeSkin?.resolvedControlIcons?.[stageViews.controls.actionFor(id)]?.button?.narrow?.aspect).find(Boolean) : undefined, ...boxCast?.style, ...(speakerAnchor ? { "--speaker-x": speakerAnchor.x + "px", "--stage-w": speakerAnchor.width + "px", "--speaker-u": String(speakerAnchor.u) } : null) }, 'data-speaker-side': speakerAnchor ? speakerAnchor.side : undefined, 'data-speaker-tint': speakerTint ? "" : undefined, 'data-fit-lines': boxFit ? boxFit.lines : undefined, 'data-art-cast': boxCast ? (boxCast.fill ? 'fill' : '') : undefined, 'data-figure-skip-color':boxColor, role: "region", "aria-label": (globalThis.__dshTavernT?.("stageController.8c8c519c") ?? "舞台文本"), "aria-hidden": sourceWidget.claim || undefined },
            // textbox.motion (§18 E4): the frame remounts on each page, so its motion plays once per page.
            // (art.shape.thought, §18 N25: an inner thought drawn in the narration box - Persona 5's thought cloud)
            activeSkin ? h(StageSkinFrame,{key:activeSkin.textbox.motion ? 'frame:' + boxPageKey : 'frame',skin:activeSkin,page:boxPageKey,narration:boxLine?.kind === 'narration' || Boolean(boxLine?.thought && activeSkin.art?.shape?.thought)}) : h(GalBoxFrame),
            // every theme shares the bottom-aligned sprite face window.
            faceMode !== "off" ? h(GalSide, { face, emote: faceEmote, snap: faceSnap || handoff.cut || Boolean(leaseView.scene?.figures && !boxSpeaker), calm: calmMotion, clearMs: galFaceClearMs(calmMotion),
                name: boxName, nameArc: activeSkin?.resolvedArt?.faceName || null, tint: activeSkin?.resolvedArt?.marks['data-fk-skin-portrait-tint'] === '',
                moodOf: activeSkin?.resolvedArt?.marks['data-fk-skin-portrait-mood'] === '' ? stateId => bubbleMoodBadge(stateId, boxMoodList, lineConfig, boxSpeaker)?.label : null }) : null,
            phoneLine ? (boxName ? h(GalNamePlate, { key: boxName, name: boxName, mood: bubbleMoodBadge(boxLine.mood, boxMoodList, config, boxSpeaker)?.label, classic, film, ransom, voiceState: "", voiceError: null, onReplay: replay }) : null) :
            lineNamePlate(lineConfig),
            transitioning ? h("div", { className: "fork-gal-transition-label" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageController.af41ca58", { p0: turns[turnIndex + 1] }) : ("你 · 第 " + turns[turnIndex + 1] + " 轮"))) : null,
            h("div", { ref: textRef, className: "fork-gal-text", "aria-live": phoneLine ? "off" : "polite", 'data-fk-open': openBlock ? "" : undefined, style: openBlock ? { "--fk-page-block": openBlock + "px" } : undefined },
                phoneLine && boxLine ? h(GalTypewriter, { key: "held:" + boxPageKey, text: heldText, speed: reading.textSpeed, skin: activeSkin, instant: true, reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive }) : null,
                current ? h(phoneLine ? "span" : React.Fragment, phoneLine ? { className: "fork-gal-phone-reader", "aria-hidden": true } : null, h(narrationLines ? GalNarrationLines : GalTypewriter, { key: sessionId + ":" + readTurn + ":" + page + ":" + card + (transitioning ? ":transition:" + inputCard : ""), text: shownText, marks: boxMarks, lines: narrationLines, speed: reading.textSpeed, skin: activeSkin, instant: typed || skipping, hold: colorPending || handoff.holding || beatHeld || cgHeld || !stageRevealed, pending: current.pending && lastCard, movable,reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive,glyphFade:quality === "high",
                    visibleKey:sourceWidget.readingKey,onVisible:value=>sourceWidget.onVisible(Array.from(current.text).slice(0,subtitles.cards[card]?.start || 0).join('') + value.slice(Math.max(0,shownText.indexOf(subtitles.text)),Math.max(0,shownText.indexOf(subtitles.text))+subtitles.text.length)),
                    onReveal:ordinal=>performanceLayer.cue({cueId:'type',ordinal:[page,card,ordinal]}), onDone: () => setTyped(true) }))
                    : h("span", { className: "stage-waiting" }, streaming || leasing ? "……" : (globalThis.__dshTavernT?.("stageController.df16a795") ?? "还没有正文")),
                // the next-page cue is laid out with the page from its first frame and only shown when
                // typed, so its arrival cannot re-wrap the last line (theme.css "stage typewriter").
                current && !current.pending ? h("span", { className: "fork-gal-next" + (activeSkin?.cursor ? " fork-skin-next" : "") + (typed && !atEnd ? "" : " is-waiting"), "aria-hidden": true }, activeSkin?.cursor ? h(StageSkinCursor,{cursor:cueCursor,active:typed&&!atEnd,snap:runtime.cursor.mode==='history'||skipping}) : null) : null),
            // while this reply's choices generate their wait sits here, under the page, in
            // the reply wait's look (StageWaitStop + StageWaitLines, portalled by gal-choices.js); empty, it takes no room.
            h("div", { ref: setChoiceWaitSlot, className: "fork-gal-box-wait" }),
            // the mods' page parts sit on the box's top edge, out of its flow (mod-clients.js; e.g. a live roll's one-shot strip).
            props.choiceProps && props.choiceProps.useChat ? modClients.slot('page').map(part => h(part.value, { key: part.modId, useChat: props.choiceProps.useChat, nativeTurn: runtime.textIndex.get(turn)?.nativeTurn || 0, pageKey, sessionId, place: readerPlace, input: modInput() })) : null,
            // film mode shows the page count briefly on each page turn
            // (the keyed node restarts its CSS fade); hover still shows it in full.
            h("div", { key: film ? "flash:" + pageKey : "meta", className: "fork-gal-meta" + (film ? " is-flash" : "") },
                h("span", null, pages.length ? (page + 1) + " / " + pages.length + (streaming ? "+" : "") : "")),
            // phones show only stageViews.controls.ids(true); the rest is in the menu.
            menuFold ? null : h("div", { className: "fork-gal-controls", role: "toolbar", "aria-label": (globalThis.__dshTavernT?.("stageController.c9a16ea1") ?? "舞台控制"), "data-compact": narrow || undefined },
                boxControls.map(id =>
                    id === "auto" ? control("auto", auto ? (globalThis.__dshTavernT?.("common.0e5969c9") ?? "停止自动（A）") : (globalThis.__dshTavernT?.("common.82d3ea01") ?? "自动翻页（A）"), () => { setSkipping(false); setAuto(!auto); }, auto) :
                    id === "skip" ? control("skip", skipLatch ? (globalThis.__dshTavernT?.("common.8d6a0e0c") ?? "停止跳过") : (globalThis.__dshTavernT?.("common.5171c625") ?? "跳过（按住 Ctrl 快进）"), toggleSkip, skipping, atEnd) :
                    id === "eye-off" ? control("eye-off", (globalThis.__dshTavernT?.("stageController.97a58ab1") ?? "隐藏文本框（H / 右键）"), () => setHidden(true)) :
                    id === "chevron-left" ? control("chevron-left", (globalThis.__dshTavernT?.("stageController.a7afc711") ?? "上一页（左箭头 / PageUp）"), () => input(-1), undefined, backDisabled) :
                    id === "backlog" ? control("backlog", (globalThis.__dshTavernT?.("common.980da7d7") ?? "履历（L）"), openBacklog) :
                    // ≡ opens the system menu for touch and mouse too; Esc still opens it.
                    menuButton()))),
        // the leasing game's own controls (lease-hud.cjs), in this skin's theme scope.
        // After the text box in the tree: its bottom line is CSS-anchored to the box's frame, and an anchor must precede the element positioned against it.
        // Follow the text box's held line through transitions, not the read high-water mark or game queue.
        leasing && !readerPanel && !(sourceWidget.openPhone && sourceWidget.phoneHeld) ? h(stageViews.lease.Hud, { capabilities, openPhone:sourceWidget.openPhone, lease: leaseView.lease, rows: leaseCast, device, openHistory: openBacklog,
            controls: stageControls, toolsShown: stageToolsShown, chrome: leaseChromeCard ? 'card' : undefined, parts: skinParts, performPage: stageViews.statusPanel ? cardPagePerformer.perform : undefined, openPage: stageViews.statusPanel ? leaseOpenPage : undefined,
            read: {...leaseView.read, atEnd: leaseActionReady},
            displayed: readingPage ? {lineId:readingPage.lineId, speaker:readingPage.kind === 'line' ? readingPage.name || null : null} : null }) : null,
        // the HUD slots (a countdown plate); its own pause button is the only control on it.
        // After the text box: a skin's box art may span the whole stage (e.g. a frame that carries the top-right flourish), and the
        // digits stay above it; the top bar, drawn buttons and panels stay above the plate (theme.css).
        h("div", { className: "fork-gal-hud-slots" }, ...stageHuds.elements),
        // The entry veil: it covers the whole stage until the gate is ready (gal-entry.js), never a notice over the scene.
        h(GalEntryOverlay, {phase:entryGate.phase, failure:entryGate.visible ? null : entryGate.failure, onExit:props.onExit,
            progress:loadProgress, nameOf, loader:entryLoader, entrance:entrance.overlay}),
        entrance.element,
        // the mods' overlay parts (mod-clients.js; e.g. a live roll thrown above the box). live: the reader follows the
        // arrival with nothing over the stage and no skip; calm: only the CONFIG 减少动态 setting, not the OS one (ui-design
        // R20); veiled: under the first-entry veil; replay: a clip replay's visit or the settled history page's replay;
        // place: where the reader stands in the round (above).
        // lease: a leased game's rule checks (scene checks, leaseChecks below), null without a game lease.
        props.choiceProps && props.choiceProps.useChat ? modClients.slot('overlay').map(part => h(part.value, { key: part.modId, sessionId, useChat: props.choiceProps.useChat, running, place: readerPlace, following: presenting === 'live', device, rootRef, calm: reading.reducedMotion === true, safety: effectSafety,
            veiled: !entryGate.visible, input: modInput(), screen: playModBeat, lease: leaseChecks,
            replay: replaying && runtime.replay?.phase === 'play' ? runtime.cursor.visitId : historyRolls, nativeTurn: runtime.textIndex.get(turn)?.nativeTurn || 0,
            cardPage: stageViews.statusPanel ? cardPagePerformer : undefined,
            live: (presenting === 'live' || !!historyRolls) && !skipping && !film && !hidden && !backlog && !configOpen && !galleryOpen && !pageOpen && !menuOpen })) : null,
        // a card page performing (cardPage.perform above), over the scene and the mods' layers, clear of the text box
        pagePerform && pagePerform.sessionId === sessionId ? h(stageViews.statusPanel.Performance, { key: pagePerform.key, sessionId, pageId: pagePerform.pageId, skinPage: pagePerform.skinPage, cue: pagePerform.cue, calm: reading.reducedMotion === true, region: pagePerform.region, onEnd: pagePerform.end }) : null,
        // Reading done: the next move sits in the middle of the screen.
        // a latest turn with nothing to read (an HTML introduction / opening chooser) is done too: the
        // panel offers 生成选项 and 自由输入 (no 重新生成); leaving is the existing 返回主页面 (R13).
        !leasing && atEnd && (typed || openingOnly) && !hidden && props.Choices ? h(props.Choices, Object.assign({}, props.choiceProps, { key: sessionId + ":" + turn, sessionId, atEnd, hidden: awaiting || boxLeaving || Boolean(sourceWidget.openKey), waitSlot: choiceWaitSlot, waitLines,
            // 重新生成 — the same busy rule as the system menu's 重新生成 item.
            onRegenerate: props.Regenerate && !openingOnly ? openRegenerate : undefined, regenerateDisabled: regenerateBlocked,
            withdrawnText: withdrawal && withdrawal.landed ? withdrawal.text : "",
            onSending: (text, how) => { setAuto(false); setWithdrawal(null); pickRef.current = { text: String(text || ""), offered: Boolean(how && how.offered) }; setWaiting({ turn, text: String(text || ""), seen: false, leaving: reading.reducedMotion !== true }); },
            onSendFailed: () => setWaiting(null), onInputActivity: stageHuds.onInputActivity, fallbackRef: stageHuds.fallbackRef, roundAction })) : null,
        // A story's borrow ends on the author's choices, in the skin's choice look; AUTO stops at them by itself.
        borrowEnded && leaseView.borrow.choices.length && typed && !hidden && stageViews.choices.BorrowChoices ? h(stageViews.choices.BorrowChoices, { key: leaseView.key, choices: leaseView.borrow.choices,
            pending: leaseView.borrow.pending, onPick: id => leaseView.borrow.choose(id) }) : null,
        // A game lease's choices (scene.choices), in the same look as a borrow's.
        leaseChoices && typed && !hidden && stageViews.choices.BorrowChoices ? h(stageViews.choices.BorrowChoices, { key: leaseView.key + ':' + leaseChoices.map(choice => choice.id).join(','), choices: leaseChoices,
            pending: leaseChoicePending, onPick: pickLeaseChoice, lease: true }) : null,
        // The player's own line (scene.input) in the same menu, its field open (lease-hud.cjs StageLeaseInput); the box keeps the
        // line read last (unless it gives way: boxYields). Kept by the input's key, not its value: a seat picked rewrites the draft in place.
        leaseInputUp ? h(stageViews.lease.Input, { key: leaseView.key + ':input:' + String(leaseInput.key ?? ''), input: leaseInput, session: sessionId }) : null,
        galleryOpen ? h(CgGallery,{key:sessionId,sessionId,store:runtime.store,onClose:closeGallery,
            // 在素材库中编辑 leaves the stage for the 素材库 tab (the stage covers the chat and its sidebar).
            onExit:()=>{setGallery(false);props.onExit();}}) : null,
        // CONFIG, 回想 or 履历 opened from a page (openSettings / openGallery / openBacklog) stands over it: Esc, which the page takes
        // first, closes that then.
        pageOpen ? h(stageViews.statusPanel.Overlay, { capabilities, key: sessionId + ":" + openPage, sessionId, pageId: openPage, label: openDeclared.label, shortcut: openDeclared.shortcut, config, source: runtime.source, size: openDeclared.size,
            closeControl: openDeclared.closeControl, covered: configOpen || galleryOpen || backlog, saved: cardPages.fresh !== true, entry: entryOpen, openingPage: pageList.find(declared => declared.opening === true)?.id || '', opening: openDeclared.opening === true, onClose: configOpen ? closeConfig : galleryOpen ? closeGallery : backlog ? closeBacklog : entryOpen ? leaveEntryPage : closeCardPage, onAction: cardPageAction, onStageReader:openStageReader }) : null,
        configOpen || configLeaving ? h(GalConfigScreen, { sessionId, data: props.data, tests: mixTests, textSkin: shownSkin.current, skinHud: activeSkin?.hud?.reveal || "auto", skinPending: configSkin.pending === true, onClose: closeConfig, leaving: configLeaving }) : null,
        // §18 E3: after closing, a drawn menu with an exit motion stays mounted (inert) while its items leave.
        menuOpen ? h(stageViews.menu.Menu, menuProps(false)) : menuLeaving ? h(stageViews.menu.Menu, menuProps(true)) : null,
        // a running / finished clip export, while the reader keeps playing.
        !backlog && ClipStatus ? h(ClipStatus, { sessionId, hidden: hidden || film }) : null,
        // A lease's log is its own lines (lease: no rounds, inputs or performances around them).
        backlog || backlogLeaving ? h(GalBacklog, { leaving: backlogLeaving, sessionId, chatId:props.data?.chatId, branchId:runtime.source?.branchId, authorityEpoch:runtime.source?.authorityEpoch, config:lineConfig, temporarySpeakerColors:props.data?.temporarySpeakerColors, lease: leasing, game: leasing && !readerPanel && !leaseView.borrow, history: leaseView.lease?.scene.history, direction:leasing ? null : receivedDirection, readDirection:leasing ? null : args=>rpc('getStageDirection',args,sessionId), textIndex:leasing ? STAGE_LEASE_NO_ROUNDS : runtime.textIndex, voiceOf:descriptor => stageVoiceHandle(sessionId,descriptor,lineConfig,descriptor.paragraphId), turn, pages, page, useChat: props.choiceProps && props.choiceProps.useChat, colorOf, avatarOf, nameOf, quote: classic && !film, onJump: pageOpen ? (...target) => { setOpenPage(null); jumpBack(...target); } : jumpBack, onClose: closeBacklog,
            // the skin's per-role looks; a bubble's side is the speaker's slot in the
            // stage's figure layout (galFigureLayout x, the side rule galShotSubject reads), null when not standing.
            looks: backlogLooks, sideOf: alias => figureLayout?.x && alias in figureLayout.x ? (figureLayout.x[alias] > 0.5 ? "right" : "left") : null,
            nameParts: nameInitials && !film ? (name, entry) => galNameParts(name, bubbleCharacter(lineConfig, entry)) : null }) : null,
        // the card pages' toasts (toasts.cjs) over everything the stage draws, a page and its CONFIG / 履历 included.
        stageViews.toasts ? h(stageViews.toasts.Layer, { sessionId }) : null,
        title ? h(GalTitle, { key: title.nonce, title, timing: stageEffectResolve("title", effectTables.skin, effectTables.local), reducedMotion: reading.reducedMotion === true, onDone: endTitle }) : null);
    // the registered entries of one top-bar side, in priority order. Each sits in a
    // .fork-stage-entry (display: contents); one with a badge carries data-attention and stays on screen while the bar hides.
    function entryDock(group) {
        const ctx = { sessionId, rpc, place, live: runtime.cursor.mode !== 'history' && !skipping, widgets: sourceWidget, film, cardPages: entryCardPages,
            // the page's round, whether the latest page is shown, whether a reply is under way, AUTO's stop.
            turn, atEnd, busy: running, stopAuto: () => setAuto(false),
            openConfig: (tab, opener) => { stageViews.configScreen.select(tab); openConfig(opener); } };
        const node = entry => h("span", { key: entry.id, className: "fork-stage-entry", "data-stage-entry": entry.id,
            "data-attention": entryStates[entry.id]?.badge ? "" : undefined }, entry.render(ctx));
        // HUD-line entries (the place / background and track / BGM labels) share one line: phones truncate it as a unit.
        const list = entryOrder(group), hud = list.filter(entry => entry.hud);
        return [hud.length ? h("span", { key: "hud-line", className: "fork-gal-hud-line" }, hud.map(node)) : null, ...list.filter(entry => !entry.hud).map(node)];
    }
    // one top-bar side's entries in the order the bar shows them: the HUD line first, then the others, each by priority
    function entryOrder(group) {
        const list = stageEntries.list(group);
        return [...list.filter(entry => entry.hud), ...list.filter(entry => !entry.hud)];
    }
    // A registered entry as a stage control: its fixed control id (place, music, mixer; the rest by the entry's own id), the
    // words and state its mounted button reports (useStageEntryState), and a press of that very button.
    function entryControl(entry, state) {
        const badge = state.badge === true ? '\u2022' : state.badge ? String(state.badge) : undefined;
        return { id: STAGE_ENTRY_CONTROLS[entry.id] || entry.id, label: state.label || entry.label, icon: state.icon || entry.icon,
            detail: state.detail || undefined, active: state.on, badge, onSelect: anchor => pressEntry(entry.id, anchor) };
    }
    // A card's control presses the entry's own button in the bar; the popover it opens stands at the card's anchor element on
    // a card-chrome phone screen (stageChromeAnchor; on a desktop under the entry's own button, the bar draws it). A press that
    // began with this entry's popover open has closed it already.
    function pressEntry(id, anchor) {
        if (chromeGesture.current?.has(id)) return;
        stageChromeAnchor(topbarNode, anchor);
        topbarNode.querySelector('[data-stage-entry="' + id + '"] button').click();
    }
    // the folded quick menu's one top-right control - 「菜单」 capsule or ≡ orb. A game's whole-stage screen on a phone takes the
    // 44 px ≡ orb whatever the skin folds to: a 「菜单」 capsule pushes its top bar onto a second row over the game's own screen.
    function menuFoldButton() {
        const kind = leaseFull && narrow ? "orb" : menuFold;
        return h("button", { key: "menu-fold", type: "button", className: "fork-gal-menu-fold", "data-kind": kind, "data-action": "menu", title: menuControl.label, "aria-label": (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
            onClick: event => { event.stopPropagation(); menuControl.onSelect(); } },
            kind === "orb" ? h(Icon, { name: menuControl.icon, size: 20 }) : [h("i", { key: "arrow", className: "fork-gal-menu-fold-arrow", "aria-hidden": true }), h("span", { key: "label" }, (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"))]);
    }
    // ≡ opens the system menu; its own Enter / Space (keyboard focus) never also turns the page -
    // the stage's key guard leaves them to the button (galKeyboardFocus).
    function menuButton() {
        return h("button", { key: "menu", type: "button", className: "fork-gal-control fork-gal-menu-toggle", "data-action": "menu", title: (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), "aria-label": (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
            onClick: event => { event.stopPropagation(); openMenu(false); } }, controlIcon("menu", menuOpen));
    }
    function control(icon, label, action, active, disabled) {
        return h("button", { key: icon, type: "button", className: "fork-gal-control" + (active ? " is-active" : ""), "data-action": stageViews.controls.actionFor(icon), title: label, "aria-label": label, "aria-pressed": active === undefined ? undefined : Boolean(active), disabled: Boolean(disabled),
            onClick: event => { event.stopPropagation(); action(); refocusStage(event, icon === "eye-off"); } }, controlIcon(icon, active, disabled));
    }
    function controlIcon(icon, active, disabled) {
        const art = activeSkin?.resolvedControlIcons?.[stageViews.controls.actionFor(icon)];
        if (!art) return h(Icon, { name: icon, size: 17 });
        const glyph = h("img", { key: "icon", className: "fork-gal-control-icon", src: active && art.on || art.image, alt: "", "aria-hidden": true, draggable: false });
        // the icon on the skin's drawn body - its
        // normal / on / disabled image by state, the hover image over it under the pointer and keyboard focus (theme.css
        // 「box controls」).
        const body = art.button;
        if (!body) return glyph;
        // narrow (§18 N14): the phone's own bodies beside the wide ones; the stylesheet shows one set per width.
        const drawn = (set, narrow) => {
            const [x, y, w, hh] = set.glyph;
            return h("span", { key: narrow ? "narrow" : "wide", className: "fork-gal-control-art" + (narrow ? " is-narrow" : ""), "aria-hidden": true, "data-hover": set.hover ? "" : undefined, "data-disabled": set.disabled ? "" : undefined,
                style: { "--qm-aspect": set.aspect, "--qm-gx": x, "--qm-gy": y, "--qm-gw": w, "--qm-gh": hh } },
                h("img", { key: "body", className: "fork-gal-control-body", src: disabled && set.disabled || active && set.on || set.normal, alt: "", draggable: false }),
                set.hover && !disabled ? h("img", { key: "hover", className: "fork-gal-control-body is-hover", src: active && set.on || set.hover, alt: "", draggable: false }) : null,
                narrow ? h("img", { key: "icon", className: "fork-gal-control-icon", src: active && art.on || art.image, alt: "", "aria-hidden": true, draggable: false }) : glyph);
        };
        return body.narrow ? [drawn(body, false), drawn(body.narrow, true)] : drawn(body, false);
    }
    // a pointer click leaves focus on the button, where the next Space
    // or Enter would press it again (the hide button re-hid the box). Pointer clicks hand focus back to the stage root;
    // keyboard presses keep it, except hiding, whose button is no longer on screen.
    function refocusStage(event, always) {
        const root = rootRef.current;
        if ((always || event && event.detail > 0) && root && typeof root.focus === "function") root.focus({ preventScroll: true });
    }
}

function useGalFaceColumn(...args) { return stageViews.useFaceColumn(...args); }
function useGalFaceHandoff(...args) { return stageViews.useFaceHandoff(...args); }
function galFaceClearMs(...args) { return stageViews.faceClearMs(...args); }
function galHandoffAutoDelay(...args) { return stageViews.handoffAutoDelay(...args); }
function useGalSpriteFallbacks(...args) { return stageViews.notices.useSpriteFallbacks(...args); }
function GalStandIns(props) { return stageViews ? React.createElement(stageViews.StandIns, props) : null; }
// an on-stage Live2D figure is showing its static sprite (or nothing) because
// this machine has no Cubism Core (the user imports it: official page, then the file). One ⚠ notice 「Live2D 未安装 · 安装」; 安装 unfolds the shared licence + install entry
// (CubismCoreEntry, as in 设置 › 舞台 › 运行库) in place. Installing re-reads the stage (stage-session-binding.js),
// so the figures switch to Live2D without a reload; the notice goes as soon as the Core is in.

// first-run hints, shown in the stage's notice stack (not a modal) once the entry
// is revealed. keys: the stage's real shortcuts (GAL_SHORTCUTS), once per profile — 「已看过」 is kept in the persisted
// host-only frame storage (forkFrameStorage.seen / markSeen, frame-storage.json), which survives restarts and port changes;
// nothing shows before that store has loaded, nor without it. sound: 「点任意处开启声音」 while the browser's autoplay policy
// holds the BGM back (stageMusic.blocked()), at most once per page load. Any key or click dismisses both; the same
// gesture resumes the audio (the BGM kick and the mixer resume listen to it). A click on the bare stage only dismisses
// (it does not also turn the page); keys pass through (A still starts auto). the first page turn
// (auto, skip or a click) also retires the key list, and the system menu's 「快捷键」 shows it again (showKeys).
const GAL_NO_PHONE_CALL = Object.freeze({ subscribe: () => () => {}, stage: () => '' });
// The call's voice for the notice as a string snapshot ('' = none): a 'loading' reply only while she is still answering.
function galCallVoice(call) {
    const state = call?.get?.(), voice = state?.voice;
    if (!voice || voice.state === 'loading' && state.status !== 'thinking') return '';
    return JSON.stringify({key:['phone-call', voice.turn], state:voice.state, failed:voice.failed === true});
}
// What the stage shows of the voice player for the line on screen, as a string: the clip playing (whose, loaded,
// paused, failed) and the line's own failure.
function galVoiceView(player, voice) {
    const now = player.get(), audio = now?.audio;
    return JSON.stringify([now?.owner ?? null, now?.id ?? null, Boolean(now?.loading), Boolean(audio), Boolean(audio?.paused), now?.error ?? null, voice ? player.getError(voice) ?? null : null, !!voice && player.hasEnded(voice)]);
}
function useGalFirstRunHints(...args) { return stageViews.hints.useHints(...args); }
// The text box's wait names it (its aria-label); the default one shows the rotating wait lines (wait-lines.js).
const GAL_AWAITING_WRITING = (globalThis.__dshTavernT?.("stageController.2addf3f5") ?? "正在书写下一幕");
function galAwaitingText(activity) {
    if (activity?.role === 'settlement' && (activity.busy || ['pending', 'running'].includes(activity.phase))) {
        return (globalThis.__dshTavernT?.("stageController.bc3f4b16") ?? "正在等待上一轮后台结算，完成后开始正文");
    }
    return GAL_AWAITING_WRITING;
}
function useCapabilityNotice(...args) { return stageViews.notices.useCapabilityNotice(...args); }
function useGalVoiceStatus(...args) { return stageViews.notices.useVoiceStatus(...args); }
function useGalNameConflicts(...args) { return stageViews.notices.useNameConflicts(...args); }
function GalRuntimeStatus(props) { return stageViews ? React.createElement(stageViews.notices.Status, props) : null; }
// a stage moment's skin cue, or (cue "") the shown skin's palette (returns its
// cleanup). Pages without the UI sound module (tests, previews) stay silent.
function galSkinSfx(cue, palette) {
    const sfx = typeof forkUiSfx === "object" && forkUiSfx ? forkUiSfx : null;
    if (cue) return void sfx?.play?.(cue);
    sfx?.useSkin?.(palette || null);
    return () => sfx?.useSkin?.(null);
}
function useGalNarrow() { return stageViews.useNarrow(); }
function useGalTopbarGroup(...args) { return stageViews.useTopbarGroup(...args); }
function useGalHudReveal(...args) { return stageViews.useHudReveal(...args); }

function GalHudLabels(props) {
    return stageViews ? React.createElement(stageViews.HudLabels, props) : null;
}
function GalNamePlate(props) {
    return stageViews ? React.createElement(stageViews.NamePlate, props) : null;
}
function galNameParts(...args) { return stageViews.nameParts(...args); }


return {Stage:GalStage,useLease:useStageLease,dispose(){if(closed)return;closed=true;clean([...cleanups].reverse().concat([...timers.values()], [...foregroundTimers].map(id=>()=>forkForeground.clearTimeout(id)),()=>{timers.clear();foregroundTimers.clear();}));}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageController};
