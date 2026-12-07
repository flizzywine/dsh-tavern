// Complete stage controller. Display/runtime collaborators come from this plugin activation.
function createStageController({React:react,window,document,views:stageViews,navigation,services,legacy,options}) {
const {useLiveView,storyTurn,useCoordination:useTavernCoordination,rpc,phoneCall:readPhoneCall,
    dialogue:{color:bubbleColor,displayName:bubbleDisplayName,moodBadge:bubbleMoodBadge,moods:bubbleMoodList,actor:stageActorCharacter},
    figures:{layers:createPackSceneLayers,performance:packPerformanceScene,render:packFigureRenderInputs,reactions:packFigureReactions,still:packStillMedia},
    modClients,narration:stageNarrationPresentation,skinFigures:stageSkinFigures,phoneBeat:phoneModBeat,ClipStatus,playEvents}=services;
const {galActive,galMenuRequest,visit:galVisitCount,getEntryPage:galEntryPage}=navigation;
const galCurrentEntry=()=>navigation.getEntry(),galHoldLeave=hold=>navigation.holdLeave(hold);
const voicePlayer=options.speech?.player,bubbleCharacter=options.speaker?.character,figureLatin=options.speaker?.latin,galQuoted=options.backlogView?.galQuoted;
const forkForeground=options.sceneServices?.foreground,forkLipSync=options.sceneServices?.lipSync,forkStageAudio=options.mixer?.audio,forkUiSfx=options.widgets?.sounds;
const stageEntries=options.widgets?.entries,stageEntryContextType=legacy.entryContext,createStageEntryStore=legacy.entryStore;
const {StageWaitLines,StageWaitStop,waitLines:STAGE_WAIT_LINES,episode:stageWaitLinesEpisode,Icon}=options.choices || {};
const useFigureTextContrast=options.backlogView?.useFigureTextContrast;
const stagePageHeldTail=options.subtitles?.heldTail,STAGE_PERFORMANCE_CORE=options.performances?.core;
const stagePerformanceKindOf=(...args)=>options.runtimeProtocol.performanceKindsKernel.stagePerformanceKindOf(...args);
const {stageEffectResolve,stageSafety}=options.effects?.policy || {};
const stageTextScaleOf=options.configText?.scaleOf;
const useStageFilm=()=>React.useSyncExternalStore(legacy.film.subscribe,legacy.film.get);
const useStageReading=()=>React.useSyncExternalStore(options.entrance.reading.subscribe,options.entrance.reading.get);
const useStageQuality=()=>React.useSyncExternalStore(stageViews.quality.subscribe,stageViews.quality.get);
const stageSessions={get:id=>stageViews.sessions.get(id),get owner(){return stageViews.sessions.owner;},get resourceOwner(){return stageViews.sessions.resourceOwner;}};
const {Event}=window,matchMedia=(...args)=>window.matchMedia(...args),queueMicrotask=fn=>window.queueMicrotask(()=>{if(!closed)fn();});
let closed=false;const cleanups=new Set(),timers=new Map(),foregroundTimers=new Set();
function clean(actions){const errors=[];for(const action of actions)try{action();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Stage controller cleanup failed');}
function own(cleanup){let live=true;const release=()=>{if(!live)return;live=false;cleanups.delete(release);cleanup();};cleanups.add(release);return release;}
function effect(hook,setup,deps){hook(()=>{if(closed)return;const cleanup=setup();if(typeof cleanup==='function')return own(cleanup);},deps);}
const React={...react,useEffect:(setup,deps)=>effect(react.useEffect,setup,deps),useLayoutEffect:(setup,deps)=>effect(react.useLayoutEffect,setup,deps),
useSyncExternalStore:(subscribe,get,...rest)=>react.useSyncExternalStore(react.useCallback(listener=>closed?()=>{}:own(subscribe(listener)),[subscribe]),get,...rest)};
const setTimeout=(fn,ms)=>{if(closed)return null;const id=window.setTimeout(()=>{timers.delete(id);if(!closed)fn();},ms);timers.set(id,()=>window.clearTimeout(id));return id;};
const clearTimeout=id=>{timers.delete(id);window.clearTimeout(id);};
function GalCardPageEntries({pages,open,openId}) {
    const shown=pages.filter(page => page.icon);
    options.widgets?.report?.('card-pages',{available:shown.length>0});
    return shown.map(page => {
        const name=page.label + (page.shortcut ? '（' + page.shortcut.toUpperCase() + '）' : '');
        return React.createElement('button',{key:page.id,type:'button',className:'fork-gal-page-entry','data-page':page.id,title:name,'aria-label':name,'aria-pressed':openId===page.id,
            onClick:event => { event.stopPropagation(); open(page.id); event.currentTarget.blur(); }},React.createElement(Icon,{name:page.icon,size:16}));
    });
}
if (stageEntries) own(stageEntries.register({id:'card-pages',priority:85,group:'feature',icon:'card',label:'卡片页面',render:ctx => ctx.cardPages ? React.createElement(GalCardPageEntries,ctx.cardPages) : null}));
const VOICE_GIVE_UP_MS=10000;
function foregroundTimeout(fn,ms){if(closed)return null;const id=forkForeground.setTimeout(()=>{foregroundTimers.delete(id);if(!closed)fn();},ms);foregroundTimers.add(id);return id;}
const cardPageVisits = new Map();
const useStageHuds=props=>{const list=stageViews.huds.map(view=>view.useSlot(props));return {
    shown:list.some(item=>item.shown),elements:list.map(item=>item.element),
    onInputActivity:(...args)=>{for(const item of list)item.onInputActivity?.(...args);},fallbackRef:list.find(item=>item.fallbackRef)?.fallbackRef};};
const useStageTakeovers=props=>{const list=stageViews.takeovers.map(view=>view.useStage(props));return {
    accepts:performance=>list.some(item=>item.accepts(performance)),play:(effect,options)=>list.find(item=>item.accepts(effect.performance)).play(effect,options),
    skip:()=>list.some(item=>item.skip()),cancel:()=>{for(const item of list)item.cancel();},up:list.some(item=>item.up),busy:list.some(item=>item.busy),
    node:React.createElement(React.Fragment,null,...list.map(item=>item.node))};};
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
function stageTextMarkCovers(sessionId, state) {
    const pages = stageTextMarkPages(state.text.pages, state.director, stageViews.textMarks), turn = state.source?.turn;
    const at = {sessionId, turn:state.textIndex.get(turn)?.nativeTurn ?? turn, source:state.director.token?.sourceKey || ''};
    return state.text.pages.map((page, index) => ({ranges:pages[index].ranges, place:{...at, para:page.anchor.para}}));
}
const stageTextMarkVoice=(voice, text, cover)=>voice && cover.ranges.length ? {...voice, cover:{text, ranges:cover.ranges, place:cover.place}} : voice;
function stageShownVoice(sessionId, state, value, anchor) {
    const index = state.text.pages.findIndex(page => page.anchor.paragraphId === anchor.paragraphId && page.anchor.offset === anchor.offset);
    return index < 0 ? value : stageTextMarkVoice(value, state.text.pages[index].text, stageTextMarkCovers(sessionId, state)[index]);
}
const stageTextMarkRender=(ranges, place, still)=>ranges.map(range => ({start:range.start, end:range.end,
    render:(text, key) => React.createElement(range.mark.kind.Mark, {key, mark:range.mark, text, place, still})}));
function useGalPlayerInputs(sessionId, useChat) {
    const nodes = useChat ? useChat(snapshot => snapshot && snapshot.legacy && snapshot.legacy.nodes || null) : null;
    const view = useLiveView(sessionId, "gal-backlog")?.view;
    return React.useMemo(() => {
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

const STAGE_NO_LEASE = Object.freeze({subscribe:()=>()=>{},get:()=>null}), STAGE_NO_LENT = Object.freeze([]);
const stageNoRoundAction = () => null, STAGE_LEASE_NO_INPUTS = Object.freeze({}), STAGE_LEASE_NO_ROUNDS = new Map();
function useStageLeaseAssets(sessionId, view, source, assetRevision) {
    const line = view.leasing ? view.pages[view.page] : null, actors = view.lease?.scene.actors || [];
    const present = line?.name ? [{name:line.name, emotion:line.mood}, ...actors.filter(actor => actor.name !== line.name)].slice(0, 4) : actors;
    const sceneLines = view.lease?.scene.lines || [];
    let background = view.lease?.scene.background;
    for (let index = Math.min(view.page, sceneLines.length - 1); index >= 0; index -= 1) if (sceneLines[index].background !== undefined) { background = sceneLines[index].background; break; }
    const request = {sessionId, actors:present, names:view.scene?.hudNames || [], ...(view.scene?.figures ? {figures:view.scene.figures} : {}), ...(background === undefined ? {} : {scene:background})};
    const key = view.leasing && source ? JSON.stringify([view.key, source.authorityEpoch, assetRevision, request]) : '';
    const [loaded, setLoaded] = React.useState(null);
    React.useEffect(() => {
        if (!key) return;
        const abort = new AbortController();
        let prepared;
        stageViews.lease?.prepare(request, JSON.stringify([sessionId, source.authorityEpoch]), abort.signal).then(value => {
            if (abort.signal.aborted) { value?.release(); return; }
            prepared = value;
            setLoaded(value ? {key, lease:view.key, value:value.value} : null);
        }).catch(error => {
            if (abort.signal.aborted) return;
            const budget = error?.budget;
            console.warn('Stage lease projection', error, ...(budget ? [{requestedBytes:budget.requestedBytes, tierBytes:budget.tiers.bytes, pinnedBytes:budget.tiers.pinnedBytes, byUsage:budget.tiers.byUsage}] : []));
        });
        return () => { abort.abort(); prepared?.release(); };
    }, [key]);
    return loaded?.key === key || loaded?.lease === view.key && view.leasing ? loaded.value : null;
}

function useStageLease({sessionId, config, voiceAvailable, story, lent = STAGE_NO_LENT}) {
    const source = stageViews.lease || STAGE_NO_LEASE;
    const subscribe = React.useCallback(changed => source.subscribe(sessionId, changed), [source, sessionId]);
    const lease = React.useSyncExternalStore(subscribe, () => source.get(sessionId));
    const characters = config.characters;
    const rows = React.useMemo(() => [...(characters || []).map(row => ({...row, actorKey:row.alias})),
        ...lent.map(row => ({alias:row.alias, actorKey:row.alias, name:row.name, aliases:[], enabled:true, lent:true, ref:row.ref, voice:row.voice?.voiceId || '',
            voiceKey:row.voice?.voiceKey || null, voiceLanguage:row.voice?.language, voiceLang:row.voice?.language}))], [characters, lent]);
    const voiceConfig = React.useMemo(() => lent.length ? {...config, characters:[...(characters || []), ...rows.filter(row => row.lent)]} : config, [config, characters, rows, lent]);
    const scene = React.useMemo(() => lease ? source.scene(lease.scene, {rows, config}) : null, [lease, rows, config]);
    const lines = lease && lease.scene.lines || [];
    const pages = React.useMemo(() => scene ? scene.pages.map((row, index) => {
        const line = lines[index], paragraphId = 'lease:' + row.lineId;
        return {kind:line.speaker ? 'line' : 'narration', text:row.text, alias:row.voice?.alias, name:line.speaker || undefined, mood:row.emotion, tag:row.tag,
            lineId:row.lineId, para:index + 1, anchor:{para:index + 1, paragraphId},
            voice:row.voice ? stageViews.speech.handle(sessionId, row.voice, voiceConfig, paragraphId, voiceAvailable) : null};
    }) : null, [scene, sessionId, voiceConfig, voiceAvailable]);
    const borrow = lease?.props?.borrow || null;
    const key = lease ? JSON.stringify(borrow ? [sessionId, lease.owner, borrow.id] : [sessionId, lease.owner]) : '';
    const [marks, setMarks] = React.useState(() => new Map());
    const bookmarkKey = borrow ? '' : 'dsh-tavern:stage-lease-position:' + key;
    const saved = React.useMemo(() => {
        if (!key || !bookmarkKey) return null;
        try { return JSON.parse(window.localStorage.getItem(bookmarkKey) || 'null'); } catch (_) { return null; }
    }, [bookmarkKey]);
    const kept = key ? marks.get(key) || saved : null;
    const mark = kept && (kept.read === null || lines.some(line => line.id === kept.read)) ? kept : null;
    const firstUnread = lease ? source.cursor(mark ? mark.read : null, lines) : 0, last = Math.max(0, lines.length - 1);
    const index = !lease ? 0 : mark && mark.waiting !== null && lines.length > mark.waiting ? mark.waiting
        : Math.min(mark && mark.index !== null ? mark.index : firstUnread, last);
    const waiting = Boolean(mark && mark.waiting !== null && lines.length <= mark.waiting);
    const update = patch => {
        const next = {read:mark ? mark.read : null, index, waiting:waiting ? mark.waiting : null, ...patch};
        if (bookmarkKey) try { window.localStorage.setItem(bookmarkKey, JSON.stringify(next)); } catch (_) {}
        setMarks(old => new Map(old).set(key, next));
    };
    if (!lease) return {leasing:false, lease:null, borrow:null, scene:null, key:'', pages:story.pages, page:story.page, setPage:story.setPage, markRead:story.markRead,
        pastEnd:null, waiting:false, read:null, isRead:() => false};
    const readAt = firstUnread - 1;
    return {leasing:true, lease, borrow, scene, key, pages, page:index,
        setPage:next => update({index:next, waiting:null}),
        markRead:() => { if (lines[index] && (index > readAt || !mark || mark.index !== index)) update({read:lines[Math.max(index, readAt)].id, index}); },
        pastEnd:() => update({waiting:lines.length}),
        waiting,
        read:{lineId:readAt >= 0 ? lines[readAt].id : null, unread:lines.length - firstUnread},
        isRead:at => at <= readAt};
}

function usePlayPageEvents(sessionId, turn, page, version, paused, skipping, auto) {
    React.useEffect(() => {
        if (!turn || paused) return;
        let started = document.hidden ? null : window.performance.now(), elapsed = 0;
        const pause = () => { if (started !== null) { elapsed += window.performance.now() - started; started = null; } };
        const visibility = () => { if (document.hidden) pause(); else started = window.performance.now(); };
        const commit = () => {
            pause();
            if (elapsed > 0) playEvents.emit('page', sessionId, { turn, page, dwellMs: Math.round(elapsed), skipped: skipping });
            elapsed = 0;
        };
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
    const phoneModCall=readPhoneCall?.() || null, h = React.createElement, sessionId = props.sessionId;
    React.useEffect(() => {
        const bgm = stageViews.bgm;
        if (bgm.get().sessionId === sessionId) bgm.away(false);
        return () => { if (bgm.get().sessionId === sessionId) bgm.away(true); };
    }, [sessionId]);
    const runtime = stageViews.runtimeUi.useRuntime(sessionId);
    const partsMap = React.useMemo(() => new Map([...runtime.textIndex.values()].flatMap(row => (row.unloaded ? [{scope:'unloaded:' + row.turn,turn:row.turn,segments:[],unloaded:true}] : row.parts).map(part => [part.scope, part]))), [runtime.textIndex]);
    const config = props.data && props.data.config || { characters: [] };
    const [, redraw] = React.useState(0), voiceSeen = React.useRef({voice:null,view:''});
    React.useEffect(() => voicePlayer.subscribe(() => { if (galVoiceView(voicePlayer, voiceSeen.current.voice) !== voiceSeen.current.view) redraw(n => n + 1); }), []);
    const grouped = React.useMemo(() => stageViews.position.turnIndex(partsMap ? Array.from(partsMap.values()) : []), [partsMap]);
    const turns = Array.from(runtime.textIndex.keys()).sort((a, b) => a - b);
    const latestTurn = runtime.latestSource?.turn || turns[turns.length - 1] || 0;
    if (latestTurn && !turns.includes(latestTurn)) turns.push(latestTurn);
    const entry = React.useSyncExternalStore(galActive.subscribe, () => { const cur = galCurrentEntry(); return cur?.sessionId === sessionId ? cur : null; });
    const initial = React.useMemo(() => ({ saved: stageViews.position.readBookmark(sessionId), entry }), [sessionId]);
    const turn = runtime.source?.turn || latestTurn, parts = grouped.get(turn) || [], voiceAvailable = stageViews.speech.available();
    const textMarkCovers = stageTextMarkCovers(sessionId, runtime);
    const storyPages = runtime.text.pages.map((page, index) => ({...page, para:page.anchor.para, textMarks:textMarkCovers[index].ranges, textMarkPlace:textMarkCovers[index].place,
        voice:stageViews.speech.handle(sessionId,stageTextMarkVoice(page.voice,page.text,textMarkCovers[index]),config,page.anchor.paragraphId,voiceAvailable)}));
    const turnIndex = turns.indexOf(turn), [restored, setRestored] = React.useState(null), restoreLoading = React.useRef(null);
    const [storyPage, setStoryPage, , markStoryRead] = stageViews.position.usePosition(sessionId,runtime,parts,storyPages,
        {restored:restored === sessionId, onSelect:() => setRestored(sessionId)});
    const [openedReader, setOpenedReader] = React.useState(null), [readerState, setReaderState] = React.useState(null);
    const readerPanel = openedReader?.sessionId === sessionId ? openedReader : null, reader = readerPanel && readerState;
    const readerPages = React.useMemo(() => (reader?.lines || []).map((line, index) => ({
        kind: line.speaker ? 'line' : 'narration', text: line.text, alias: line.alias, name: line.speaker,
        lineId: line.id, para: index + 1, anchor: {para: index + 1, paragraphId: line.id, offset: 0},
    })), [reader?.lines]);
    const [leaseLent, setLeaseLent] = React.useState(STAGE_NO_LENT);
    const gameLease = useStageLease({sessionId, config, voiceAvailable, lent:leaseLent, story:{pages:storyPages, page:storyPage, setPage:setStoryPage, markRead:markStoryRead}});
    const leaseView = readerPanel ? {
        leasing: true, scene: {actors: []}, key: readerPanel.pageId + ':' + (reader?.section || ''),
        pages: readerPages, page: reader?.index || 0, waiting: !reader?.canAdvance,
        setPage: index => { if (index !== reader?.index) reader?.command('select', index); },
        markRead() {}, pastEnd: () => { if (reader?.canAdvance) reader.command('next'); }, isRead: () => false,
    } : gameLease;
    const {leasing, pages, page, setPage, markRead} = leaseView, readTurn = leasing ? 'lease:' + leaseView.key : turn;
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
        stageSessions.owner.navigate(sessionId,selected,Math.max(0,index || 0),selected === latestTurn && !initial.entry,initial.entry?.para,!initial.entry);
        setRestored(sessionId);
    },[sessionId,runtime.textIndex,latestTurn,restored]);
    const [transition, setTransition] = React.useState(null), transitioning = !leasing && transition === turn;
    const playerInputs = useGalPlayerInputs(sessionId, props.choiceProps && props.choiceProps.useChat);
    const film = useStageFilm(), textScales = useStageReading().textScale;
    const subtitles = stageViews.subtitles.useSubtitles(film, pages, page, sessionId + ":" + readTurn, config.stage && config.stage.theme, textScales, !transitioning);
    const card = subtitles.card, lastCard = card >= subtitles.cards.length - 1;
    const [typed, setTyped] = React.useState(false);
    React.useLayoutEffect(() => { setTyped(false); }, [sessionId, turn, runtime.source?.generation]);
    const leaseShown = React.useRef(leaseView.key);
    React.useLayoutEffect(() => {
        if (leaseShown.current === leaseView.key) return;
        leaseShown.current = leaseView.key;
        setTyped(!leasing); setEndedAt(null);
    }, [leaseView.key]);
    React.useLayoutEffect(() => { if (leasing) setTyped(false); }, [leasing && page]);
    const readingPage = transitioning ? { kind: "transition", para: pages[page]?.para || 1, text: playerInputs[turns[turnIndex + 1]] || (globalThis.__dshTavernT?.("stageController.df3beac7") ?? "（这一轮没有可显示的玩家输入）") } : pages[page] || null;
    const inputSubtitles = stageViews.subtitles.useSubtitles(film, transitioning ? [readingPage] : [], 0, sessionId + ":" + turn + ":input", config.stage && config.stage.theme, textScales, transitioning, stageViews.subtitles.inputCards);
    const inputCard = transitioning ? inputSubtitles.card : 0, inputLast = inputCard >= inputSubtitles.cards.length - 1;
    const textRef = React.useCallback(node => { subtitles.textRef(node); inputSubtitles.textRef(node); }, [subtitles.textRef, inputSubtitles.textRef]);
    const streaming = parts.some(part => part.streaming), replaying = runtime.cursor.mode === 'replay', presenting = runtime.cursor.mode === 'history' ? 'history' : 'live';
    const atLastLine = leasing ? Boolean(readingPage) && lastCard && page >= pages.length - 1
        : !replaying && turn === latestTurn && !transitioning && !streaming && lastCard && page >= pages.length - 1 && (!readingPage || !readingPage.pending);
    const [endedAt, setEndedAt] = React.useState(null);
    const endKey = sessionId + ":" + readTurn + ":" + (runtime.source?.generation ?? "") + ":" + page + ":" + card;
    const endOnArrival = React.useRef(false);
    React.useEffect(() => { if (endOnArrival.current && atLastLine && turn === latestTurn) { endOnArrival.current = false; setEndedAt(endKey); } }, [atLastLine, turn, latestTurn, endKey]);
    const stageConfig = config.stage || {}, [sceneVisit, setSceneVisit] = React.useState(0), [forwardReading, setForwardReading] = React.useState(false);
    const useSession = props.choiceProps && props.choiceProps.useSession, running = useSession ? useSession(snapshot => snapshot.running === true) : false;
    const placePara = transitioning ? 0 : pages[page]?.para || 0, placeEnd = !streaming && !(running && turn === latestTurn) && page >= pages.length - 1;
    const readerPlace = React.useMemo(() => leasing ? null : {turn: runtime.textIndex.get(turn)?.nativeTurn || 0, para: placePara,
        first: pages.findIndex(row => row.para === placePara) === page, end: placeEnd, start: page === 0, units: runtime.text.units?.length || 0, streaming, running},
        [leasing, runtime.text.units, runtime.textIndex, turn, streaming, running, placeEnd, placePara, page, pages]);
    const regenerationActivity = useTavernCoordination(sessionId, String(running) + ":" + latestTurn);
    const regenerationBusy = regenerationActivity.view?.activity?.role !== "worldbook-filter" && (regenerationActivity.view?.activity?.busy || regenerationActivity.view?.activity?.phase === "pending");
    const awaitingText = galAwaitingText(regenerationActivity.view?.activity);
    const bodyFailure = stageViews.runtimeUi.useSelector(sessionId, state => state.interrupted && state.cursor.mode !== 'history');
    const bodyRetry = stageViews.runtimeUi.useSelector(sessionId, state => state.retryable) && typeof props.replayFailed === 'function' ? () => props.replayFailed(sessionId) : null;
    const [waiting, setWaiting] = React.useState(null);
    const sending = Boolean(waiting && (waiting.turn === turn || !readingPage)) || (running && atLastLine && !streaming);
    const receivedDirection = {...runtime.director, status:runtime.director.phase === 'partial' ? 'running' : runtime.director.phase};
    const regenerateBlocked = Boolean(!latestTurn || running || streaming || regenerationBusy || ["running", "partial"].includes(receivedDirection?.status));
    const accepted = runtime.accepted;
    const interopNotice = stageViews.notices.useCapabilityNotice(sessionId, runtime.cursor.mode === 'live', accepted.scene?.interopNotices);
    const borrowed = useStageLeaseAssets(sessionId, gameLease, runtime.source, runtime.director.assetRevision);
    const lentKey = JSON.stringify(borrowed?.lent || []);
    React.useEffect(() => { setLeaseLent(old => JSON.stringify(old) === lentKey ? old : Object.freeze(JSON.parse(lentKey))); }, [lentKey]);
    const borrowKeepsScene = Boolean(leaseView.borrow && leaseView.lease.scene.background === undefined && !leaseView.lease.scene.lines.slice(0, page + 1).some(line => line.background !== undefined));
    const pack = {state:accepted.layout?.state || accepted.scene?.state, scene:legacy.background(sessionId, leasing && !borrowKeepsScene ? borrowed?.scene : accepted.scene), characters:leasing ? borrowed?.characters || [] : accepted.figures || [],
        avatars:accepted.avatars || [], widgets:accepted.widgets || [],
        audio:{music:accepted.music,soundscape:accepted.ambience,sfx:[]}, core:leasing ? borrowed?.scene?.core || '' : accepted.layout?.core || accepted.scene?.core || ''};
    const rootRef = React.useRef(null), revealHeldRef = React.useRef(false);
    const loadGate = stageViews.admission.useEntry(runtime.store, rootRef, revealHeldRef);
    const entrance = stageViews.entrance.useEntrance(runtime.store, stageConfig.entrance, loadGate);
    const entryGate = entrance.gate, entryLoader = stageViews.admission.useLoader(entrance.active ? null : stageConfig.skin);
    const loadProgress = stageViews.progress.useProgress(sessionId), sceneHolding = !entryGate.visible;
    const performanceKinds = stageViews.runtimeUi.usePerformanceKinds(sessionId, runtime.store);
    const firstRun = stageViews.hints.useHints(entryGate.visible, rootRef, turn + ':' + page);
    const entryPage = React.useRef(null);
    React.useEffect(() => {
        if (!waiting) return;
        if (waiting.turn !== turn && readingPage) { setWaiting(null); return; }
        if (running && !waiting.seen) { setWaiting({ ...waiting, seen: true }); return; }
        if (!running && waiting.seen) { setWaiting(null); return; }
        if (!waiting.seen) { const timer = setTimeout(() => setWaiting(null), 15000); return () => clearTimeout(timer); }
    }, [waiting, running, turn, Boolean(readingPage)]);
    const awaiting = !leasing && (sending && (!streaming || !readingPage) || !readingPage && runtime.indicators.writing);
    const writingWaitRef = React.useRef(null);
    if (!awaiting) writingWaitRef.current = null;
    else if (!writingWaitRef.current) writingWaitRef.current = stageWaitLinesEpisode(null, "writing");
    const roundPhase = awaiting ? null : runtime.indicators.roundPhase;
    const pickRef = React.useRef(null), [stopping, setStopping] = React.useState(false), [withdrawal, setWithdrawal] = React.useState(null);
    const interruptTurn = props.choiceProps && props.choiceProps.interruptTurn;
    const stopReply = typeof interruptTurn === "function" && (awaiting || roundPhase) ? async function () {
        if (stopping) return;
        forkUiSfx.play("cancel"); setAuto(false); setSkipping(false); setStopping(true);
        const branch = runtime.source && runtime.source.branchId;
        const view = await interruptTurn(sessionId);
        setStopping(false);
        if (!view || !view.withdrawn) return;
        const pick = pickRef.current; pickRef.current = null; setWaiting(null);
        setWithdrawal({ branch, text: pick && pick.offered ? "" : String(view.clearedInput || pick && pick.text || ""), landed: false, done: false });
    } : null;
    React.useEffect(() => {
        if (leasing || !withdrawal || withdrawal.done || running || !runtime.source || runtime.source.branchId === withdrawal.branch || turn !== latestTurn) return;
        if (!withdrawal.landed) {
            setWithdrawal({ ...withdrawal, landed: true });
            if (pages.length > 1) stageSessions.owner.navigate(sessionId, turn, -1, true);
            return;
        }
        if (page >= pages.length - 1) { setTyped(true); setEndedAt(endKey); setWithdrawal({ ...withdrawal, done: true }); }
    }, [withdrawal, running, runtime.source, turn, latestTurn, page, pages.length]);
    const current = readingPage, openingOnly = !leasing && !current && atLastLine && !awaiting && Boolean(runtime.source);
    const [hidden, setHidden] = React.useState(false), [cgHeld, setCgHeld] = React.useState(false), [choiceWaitSlot, setChoiceWaitSlot] = React.useState(null), [auto, setAuto] = React.useState(false);
    const audioOwner = React.useRef({}).current, audioAwake = auto || (streaming && voiceAvailable);
    React.useEffect(() => { forkStageAudio.keepAwake(audioOwner, audioAwake); return () => forkStageAudio.keepAwake(audioOwner, false); }, [audioAwake]);
    const [skipLatch, setSkipping] = React.useState(false), [skipHeld, setSkipHeld] = React.useState(false), skipping = skipLatch || skipHeld;
    const atEnd = leasing ? atLastLine && (leaseView.waiting || (!readerPanel && skipping)) : atLastLine && (!readingPage || endedAt === endKey || skipping);
    function turnPastEnd() {
        if (leasing) { leaseView.pastEnd(); return; }
        setEndedAt(endKey);
        if (endedAt === endKey || !atLastLine || !readingPage || pageOpen || !cardPages?.openingEndPage ||
            runtime.textIndex.get(turn)?.body?.greeting !== true) return;
        openCardPage(cardPages.openingEndPage);
    }
    const borrowEnded = Boolean(leaseView.borrow && atEnd);
    const leaseTurn = leasing && !leaseView.borrow && !readerPanel && atEnd ? leaseView.scene : null, leaseTextbox = leaseView.scene?.textbox;
    const leaseFull = leasing && !readerPanel && (leaseTextbox === false || (leaseTextbox === 'until-end' && (atEnd || !pages.length)));
    const leaseChoices = !leaseFull && leaseTurn?.choices?.length ? leaseTurn.choices : null;
    const leaseInput = !leaseFull && leaseTurn?.input && stageViews.lease?.Input ? leaseTurn.input : null;
    const [leaseChoicePending, setLeaseChoicePending] = React.useState(false);
    const pickLeaseChoice = id => {
        if (leaseChoicePending) return;
        setLeaseChoicePending(true);
        Promise.resolve().then(() => leaseTurn.onChoice(id)).catch(error => console.warn('Stage lease choice', error)).finally(() => setLeaseChoicePending(false));
    };
    React.useEffect(() => { if (borrowEnded && !leaseView.borrow.choices.length) leaseView.borrow.finish(); }, [borrowEnded, leaseView.key]);
    React.useEffect(() => { stageViews.lease?.borrows?.busy(sessionId, running); }, [sessionId, running]);
    React.useEffect(() => () => stageViews.lease?.borrows?.busy(sessionId, false), [sessionId]);
    const roundAction = (stageViews.statusPanel?.useRoundAction || stageNoRoundAction)(sessionId, runtime.textIndex.get(turn)?.nativeTurn ?? turn,
        String(runtime.source?.generation ?? '') + ':' + (runtime.director.token?.sourceKey || ''), Boolean(!leasing && atEnd && turn === latestTurn && !running && !streaming && props.Choices));
    const [backlog, setBacklog] = React.useState(false), backlogClosedAt = React.useRef(0);
    React.useEffect(() => { if (entryGate.visible) forkUiSfx.preload(); }, [entryGate.visible]);
    const [configOpen, setConfig] = React.useState(false), [galleryOpen, setGallery] = React.useState(false);
    const cardPages = stageViews.statusPanel ? stageViews.statusPanel.usePages(sessionId) : null, pageList = cardPages ? cardPages.pages : [];
    const [openPage, setOpenPage] = React.useState(null), [entryCardPage, setEntryCardPage] = React.useState(null);
    const openStageReader = React.useCallback((panel, pageId) => { setReaderState(null); setOpenedReader({...panel, pageId, sessionId}); setOpenPage(null); }, [sessionId]);
    const openDeclared = openPage === null ? null : pageList.find(declared => declared.id === openPage) || null;
    const pageOpen = openDeclared !== null, entryOpen = pageOpen && entryCardPage === openPage;
    React.useEffect(() => { if (openPage !== null && !openDeclared) setOpenPage(null); }, [cardPages, openPage]);
    React.useEffect(() => { if (entryCardPage !== null && entryCardPage !== openPage) setEntryCardPage(null); }, [openPage, entryCardPage]);
    usePlayPageEvents(sessionId, leasing ? 0 : turn, page, runtime.source?.generation, hidden || backlog || configOpen || galleryOpen || pageOpen || streaming, skipping, auto);
    const pictureState = stageViews.pictures && services.pictures ? services.pictures.use(sessionId, turn, runtime.text.units, !replaying && !streaming) : null;
    const pictureKey = sessionId + ':' + turn + ':' + (runtime.source?.generation ?? ''), [inserted, setInserted] = React.useState(null);
    React.useEffect(() => { setInserted(null); }, [pictureKey, page]);
    const insert = inserted && inserted.key === pictureKey ? inserted : null, insertPicture = insert ? stageViews.pictures.showable(pictureState?.items, insert.list[insert.index]) : null;
    const insertPageKey = insertPicture ? insert.key + ':' + insertPicture.id : '', [pictureShown, setPictureShown] = React.useState(''), [picturePaused, setPicturePaused] = React.useState(false);
    React.useEffect(() => { setPicturePaused(false); }, [auto, insertPageKey]);
    const lastPicture = React.useRef(null), [leavingPicture, setLeavingPicture] = React.useState(null);
    React.useEffect(() => {
        if (insertPicture) { lastPicture.current = insertPicture; setLeavingPicture(null); return; }
        const gone = lastPicture.current; lastPicture.current = null;
        if (!gone || skipping || reading.reducedMotion === true) return;
        setLeavingPicture(gone);
        const timer = setTimeout(() => setLeavingPicture(null), stageViews.pictures.leaveMs);
        return () => clearTimeout(timer);
    }, [insertPageKey]);
    React.useEffect(() => { if (!insertPageKey) setPictureShown(''); }, [insertPageKey]);
    const pictureWorking = pictureState ? stageViews.pictures.working(pictureState) : null;
    const [pictureLate, setPictureLate] = React.useState(null), seenPictures = React.useRef(null);
    React.useEffect(() => {
        if (!pictureState) return;
        const pending = new Set(pictureState.items.filter(item => item.state === 'pending').map(item => item.id)), seen = seenPictures.current;
        seenPictures.current = {key:pictureKey, pending};
        if (!seen || seen.key !== pictureKey) return;
        const late = stageViews.pictures.late(pictureState.items, seen.pending, pages[page]?.para || 1, atEnd);
        if (late) setPictureLate({key:pictureKey, picture:late});
    }, [pictureState, pictureKey]);
    const lateShown = pictureLate && pictureLate.key === pictureKey && !insert ? pictureLate : null;
    React.useEffect(() => { if (!lateShown) return; const timer = setTimeout(() => setPictureLate(null), 24000); return () => clearTimeout(timer); }, [lateShown]);
    function openBacklog() { forkLipSync.wake(); forkUiSfx.play("open"); setHidden(false); setBacklog(true); }
    function closeBacklog() { forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setBacklog(false); }
    function openGallery() { setHidden(false); setGallery(true); }
    function closeGallery() { setGallery(false); backlogClosedAt.current = Date.now(); }
    function openCardPage(id) {
        if (!pageList.some(declared => declared.id === id)) return;
        if (readerPanel?.pageId === id) { forkUiSfx.play("close"); setOpenedReader(null); setReaderState(null); setAuto(false); return; }
        forkLipSync.wake(); forkUiSfx.play("open"); setHidden(false); setOpenPage(id);
    }
    function closeCardPage() { forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setOpenPage(null); }
    const [pagePerform, setPagePerform] = React.useState(null), pagePerformNow = React.useRef(null), pageListNow = React.useRef(pageList);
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
            pagePerformNow.current = item; setPagePerform(item);
        });
    } }), [sessionId]);
    React.useEffect(() => () => { pagePerformNow.current?.end({ skipped: true }); }, [sessionId]);
    function leaveEntryPage() { forkUiSfx.play("close"); props.onExit(); }
    function cardPageAction(kind, arg) {
        if (kind === 'continue') { closeCardPage(); return; }
        if (kind === 'settings') { openConfig(); return; }
        if (kind === 'gallery') { forkUiSfx.play("open"); openGallery(); return; }
        if (kind === 'backlog') { openBacklog(); return; }
        if (kind === 'exit') { props.onExit(); return; }
        if (kind === 'open') { if (arg !== openPage && pageList.some(declared => declared.id === arg)) { backlogClosedAt.current = Date.now(); setOpenPage(arg); if (entryOpen) setEntryCardPage(arg); } return; }
        if (kind !== 'fill') return;
        setOpenPage(null); backlogClosedAt.current = Date.now(); arriveAtEnd();
    }
    function arriveAtEnd() {
        endOnArrival.current = true;
        if (turn !== latestTurn) jumpLatest();
        else if (page < pages.length - 1) jumpBack(pages.length - 1);
        else if (atLastLine) { endOnArrival.current = false; setEndedAt(endKey); }
    }
    const modInput = () => modClients.input(props.choiceProps.executeSlash, sessionId, text => { stageViews.choices.fill(sessionId, text); arriveAtEnd(); });
    const [sceneError, setSceneError] = React.useState(""), [sceneReload, setSceneReload] = React.useState(0), configOpener = React.useRef(null);
    function openConfig(opener) { forkLipSync.wake(); forkUiSfx.play("open"); configOpener.current = opener || (typeof document !== "undefined" ? document.activeElement : null); setHidden(false); setConfig(true); }
    function closeConfig() {
        forkUiSfx.play("close"); backlogClosedAt.current = Date.now(); setConfig(false);
        const opener = configOpener.current; configOpener.current = null;
        if (opener && opener.focus) foregroundTimeout(() => { if (opener.isConnected) opener.focus({ preventScroll: true }); }, 0);
    }
    const [menuOpen, setMenu] = React.useState(false), modalOpen = backlog || configOpen || galleryOpen || pageOpen || menuOpen;
    const performCovered = hidden || film || modalOpen;
    React.useEffect(() => { if (performCovered) pagePerformNow.current?.end({ skipped: true }); }, [performCovered]);
    const [menuRegenerate, setMenuRegenerate] = React.useState(false), menuOpener = React.useRef(null), menuFullscreen = React.useRef(false), [menuLeaving, setMenuLeaving] = React.useState(false);
    function openRegenerate() { openMenu(false); setMenuRegenerate(true); }
    function openMenu(fullscreenLost) {
        forkLipSync.wake(); setMenuRegenerate(false);
        menuOpener.current = typeof document !== "undefined" ? document.activeElement : null;
        menuFullscreen.current = Boolean(fullscreenLost);
        setHidden(false); setMenuLeaving(false); setMenu(true);
    }
    function closeMenu() {
        backlogClosedAt.current = Date.now(); setMenu(false);
        const motion = activeSkin?.art?.menu?.motion, leave = motion?.leave, frameOut = activeSkin?.art?.menu?.frame ? motion?.frameOut : null;
        const drawn = narrow ? Boolean(leave && activeSkin.art.menu.narrow) : Boolean(leave || frameOut), tx = stageViews.transitions.leaveMs(activeSkin, "menu", reading.reducedMotion === true);
        if ((drawn || tx) && !reading.reducedMotion && menuOpen) {
            setMenuLeaving(true);
            foregroundTimeout(() => setMenuLeaving(false), Math.max(drawn && leave ? leave.ms + (leave.stagger || 0) * 10 : 0, drawn && !narrow ? frameOut?.ms || 0 : 0, tx));
        }
        if (!menuFullscreen.current) return;
        menuFullscreen.current = false;
        const root = typeof document !== "undefined" ? document.documentElement : null;
        if (root && root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => {});
    }
    const menuRequestOpen = React.useRef(null);
    menuRequestOpen.current = () => { if (!modalOpen) openMenu(true); };
    React.useLayoutEffect(() => galMenuRequest.subscribe(() => menuRequestOpen.current()), []);
    const menuActions = {
        onClose: closeMenu, onBacklog() { closeMenu(); openBacklog(); }, onPage(id) { closeMenu(); openCardPage(id); }, onGallery() { closeMenu(); openGallery(); },
        onConfig() { const opener = menuOpener.current; closeMenu(); openConfig(opener); }, onLatest() { closeMenu(); jumpLatest(); }, onKeys() { closeMenu(); firstRun.showKeys(); },
        onLeave() { menuFullscreen.current = false; setMenu(false); props.onExit(); },
        onAuto() { closeMenu(); setSkipping(false); setAuto(value => !value); }, onSkip() { closeMenu(); toggleSkip(); }
    };
    const reading = useStageReading(), stageVisit = React.useSyncExternalStore(galActive.subscribe, galVisitCount);
    React.useLayoutEffect(() => {
        if (!cardPages || !stageVisit || galActive.get() !== sessionId || cardPageVisits.get(sessionId) === stageVisit) return;
        cardPageVisits.set(sessionId, stageVisit);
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
    }, [cardPages, stageVisit, sessionId, reading.skipTitlePage]);
    const narrow = stageViews.useNarrow(), [topbarNode, topbarRef] = React.useState(null);
    stageViews.useTopbarGroup(topbarNode, narrow);
    const performanceLayer = stageViews.performanceSurface.useLayer(rootRef, sessionId, reading);
    const performancePlayback = performanceLayer.playback;
    const heldPhase = performancePlayback && (performancePlayback.phase === 'entry' || performancePlayback.phase === 'exit') ? performancePlayback.document.keyframes?.[performancePlayback.phase] : null;
    const dialogueHeld = Boolean(heldPhase?.holdDialogue) && !skipping;
    const beatHold = runtime.indicators.beatHold, beatHeld = Boolean(beatHold), beatHoldRef = React.useRef(null);
    beatHoldRef.current = beatHold;
    const configKey=JSON.stringify(stageConfig.defaultSkin), configSkin=stageViews.skinResources.useConfig(sessionId,stageConfig.skin,configKey);
    revealHeldRef.current = configSkin.loading === true || cardPages === undefined;
    const projectedKey=pack.scene?.skinDefault ? JSON.stringify(pack.scene.skinDefault) : null;
    const defaultKey=projectedKey===configKey ? configKey : configSkin.defaultKey;
    const projectedSkin=projectedKey && projectedKey!==defaultKey ? configSkin.skin : pack.scene?.skin;
    const shownSkin = React.useRef(null), device = stageViews.device.useProfile();
    const drawnSkin = stageViews.skinPresentation.useSkin(rootRef, performanceLayer.skin || projectedSkin || configSkin.skin, sessionId + ':' + turn + ':' + page, film, stageConfig.theme || 'classic', {side:stageViews.device.skinSide(device),shown:shownSkin,defaultKey,fallback:configSkin.skin,controls:projectedSkin || configSkin.skin,deferFonts:!entryGate.visible,ready:Boolean(accepted.provenanceByChannel?.background),snap:runtime.cursor.mode === 'history' || skipping || !!(performanceLayer.skin && performanceLayer.snap)});
    const activeSkin = film ? null : drawnSkin, skinFigures = stageSkinFigures(drawnSkin, narrow);
    const waitLines = activeSkin?.waitLines || STAGE_WAIT_LINES;
    const skinMotionKeyframes = React.useMemo(() => activeSkin ? stageViews.skin.stageSkinMotionKeyframes(activeSkin) : '', [activeSkin]);
    const backlogLooks = React.useMemo(() => activeSkin ? stageViews.skin.stageSkinBacklog(activeSkin) : null, [activeSkin]);
    const voiceBox = stageViews.skin.stageSkinVoiceBox(activeSkin);
    const backlogLeaving = stageViews.transitions.useLeave(backlog, activeSkin, "backlog", reading.reducedMotion === true);
    const configLeaving = stageViews.transitions.useLeave(configOpen, activeSkin, "config", reading.reducedMotion === true);
    const [stageLeaving, setStageLeaving] = React.useState(false);
    React.useEffect(() => galHoldLeave(done => {
        const ms = stageViews.transitions.leaveMs(activeSkin, "stage", reading.reducedMotion === true);
        if (!ms) return false;
        setStageLeaving(true); setTimeout(done, ms);
        return true;
    }), [activeSkin, reading.reducedMotion]);
    const skinMode = React.useMemo(() => stageViews.skin.stageSkinMode(activeSkin, performanceLayer.skinMode), [activeSkin, performanceLayer.skinMode]);
    const appliedMode = React.useRef(null);
    React.useLayoutEffect(() => () => { appliedMode.current?.(); appliedMode.current = null; }, []);
    React.useLayoutEffect(() => {
        const root = rootRef.current;
        if (!appliedMode.current && !skinMode) return;
        appliedMode.current?.();
        appliedMode.current = root && skinMode ? stageViews.skin.applyStageSkinMode(root, skinMode) : null;
        root?.dispatchEvent(new Event('stage-layout'));
    }, [skinMode]);
    const textPercent = film ? 100 : stageTextScaleOf(reading, shownSkin.current.id);
    const skinLayout = activeSkin?.textbox?.layout, advLayout = Boolean(skinLayout) && skinLayout !== 'box';
    const ransom = activeSkin?.nameplate?.shape === 'ransom', nameInitials = Boolean(activeSkin?.art?.nameplate?.initials), nameLatin = Boolean(activeSkin?.art?.nameplate?.latin);
    const homes = stageViews.controls.actionHomes(activeSkin, narrow), menuFold = homes.fold;
    const boxControls = menuFold ? [] : stageViews.controls.ids(narrow).filter(id => stageViews.controls.drawn(id, activeSkin));
    const decorPrints = activeSkin?.resolvedArt?.decor?.length || 0;
    React.useLayoutEffect(() => {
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
    const entryStore = React.useMemo(createStageEntryStore, []), entryStates = React.useSyncExternalStore(entryStore.subscribe, entryStore.get);
    const hud = stageViews.useHudReveal(rootRef, { mode: reading.hudReveal || activeSkin?.hud?.reveal || "auto",
        labels: (pack.scene?.backgroundName || "") + "\n" + (accepted.music?.name || ""), live: runtime.cursor.mode !== "history" && !skipping && !film });
    legacy.widgetTheme(rootRef,pack.scene,activeSkin,{theme:stageConfig.theme || 'classic',snap:runtime.cursor.mode==='history' || skipping || performanceLayer.snap,reducedMotion:reading.reducedMotion});
    const phoneSettings = stageViews.sourceWidgets.usePhoneSettings({ sessionId });
    const portraits = stageViews.speaker.portraits(pack.avatars, sessionId);
    const sourceWidget = stageViews.sourceWidgets.useStage({ sessionId, skinKey:drawnSkin?.id || '', chatId:props.data?.chatId, config, actors:pack.state?.actors, placeKey:props.data && props.data.cardPath, source:runtime.source, turn, pages:storyPages, page:storyPage, card, record:receivedDirection, phoneSettings, phoneCall:typeof phoneModCall === 'object' && phoneModCall ? phoneModCall : null,
        widgets:[...(pack.widgets || []),...performanceLayer.widgets.map(widget=>({...widget,performance:true}))], assetRevision:accepted.presentationRevision,
        mode:presenting, skipping, rootRef, enabled:true, film, revealed:typed && lastCard && !current?.pending,
        replays:stageViews.runtimeKernel.stageHistoryModPlays(runtime),
        historyVoice:line=>stageViews.speech.handle(sessionId,line.voice,config,line.anchor?.paragraphId),
        reducedMotion:reading.reducedMotion, paused:hidden || modalOpen || transitioning || sceneHolding,
        onPause:()=>{setAuto(false);setSkipping(false);} });
    const wheelGesture = React.useRef(null);
    const stageRevealed = entryGate.visible && !entrance.active && performanceKinds.settled && !entryOpen && !(pagePerform?.holdLine && pagePerform.sessionId === sessionId);
    React.useEffect(() => {
        if (typed && lastCard && !subtitles.provisional && current && !current.pending && !transitioning && !hidden && !modalOpen && !sceneHolding && (!leasing || stageRevealed)) markRead();
    }, [sessionId, turn, page, typed, lastCard, subtitles.provisional, current && current.text, current && current.pending, transitioning, hidden, modalOpen, sceneHolding, leasing && stageRevealed]);
    const choicesUp = Boolean(!leasing && atEnd && (typed || openingOnly) && !hidden && props.Choices);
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
    stageViews.transitions.useParts(rootRef, activeSkin, { loading: entryGate.phase === "loading" || entryGate.phase === "slow", stage: revealed && !stageLeaving, menu: menuOpen, config: configOpen, backlog },
        reading.reducedMotion === true);
    const choicesArrived = React.useRef(null);
    React.useEffect(() => {
        if (!choicesUp) { choicesArrived.current = null; return; }
        const key = sessionId + ':' + turn;
        if (choicesArrived.current === key) return;
        choicesArrived.current = key;
        if (sourceWidget.openKey) sourceWidget.action(sourceWidget.openKey, 'collapse');
    }, [choicesUp, sessionId, turn]);
    function selectTurn(nextTurn, nextPage, para, forward = false) {
        voicePlayer.stopPlayback(); setTransition(null); setForwardReading(forward);
        if (!forward) setSceneVisit(n => n + 1);
        const row = runtime.textIndex.get(nextTurn);
        const index = para ? row?.text.pages.findIndex(page => page.anchor.para >= para) : nextPage < 0 ? (row?.text.pages.length || 1) - 1 : nextPage;
        stageSessions.owner.navigate(sessionId,nextTurn,nextPage < 0 && row?.unloaded ? -1 : Math.max(0,index || 0),forward,para);
        setTyped(false); setEndedAt(null);
    }
    const entryVisit = React.useRef(entry);
    React.useLayoutEffect(() => {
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
    function jumpLatest() {
        if (leasing || turn === latestTurn || !latestTurn) return;
        setAuto(false); setSkipping(false);
        selectTurn(latestTurn, -1);
    }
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
    function turnPicture(delta) {
        if (insert.view) { setInserted(null); return true; }
        const index = insert.index + (delta === insert.delta ? 1 : -1);
        if (index >= 0 && index < insert.list.length) { setInserted({...insert, index, since:Date.now()}); return true; }
        setInserted(null);
        return index < 0 ? true : go(delta, true, true);
    }
    function go(delta, fromSkip, pastPictures) {
        forkLipSync.wake();
        if (insert && !pastPictures) { if (!skipping) return turnPicture(delta); setInserted(null); }
        if (awaiting || sceneHolding) return false;
        if (!fromSkip && skipLatch) { setSkipping(false); return; }
        if (!fromSkip && delta > 0 && current && !typed) { setTyped(true); return; }
        if (!pastPictures && enterPictures(delta)) return true;
        if (delta > 0 && atLastLine && !atEnd) { voicePlayer.stopPlayback(); turnPastEnd(); return true; }
        if (transitioning && (delta > 0 ? !inputLast : inputCard > 0)) { inputSubtitles.select(0, inputCard + delta); setTyped(false); return true; }
        if (transitioning || delta > 0 && lastCard && page >= pages.length - 1 || delta < 0 && card === 0 && page === 0) {
            if (leasing) return false;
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
    function showCard(nextPage, nextCard, forward) {
        if (leasing && nextPage !== page) voicePlayer.stopPlayback();
        setForwardReading(forward);
        if (!forward) setSceneVisit(n => n + 1);
        subtitles.select(nextPage, nextCard); setPage(nextPage); setTyped(!forward); setEndedAt(null);
    }
    if (props.clipPager) props.clipPager.current = { turn, page, card, provisional: subtitles.provisional,
        cards: subtitles.cards.map(item => ({ text: item.text, start: item.start, end: item.end })), show: next => showCard(page, next, true) };
    function input(delta) {
        if (hidden) { setHidden(false); return; }
        if (controlsInput.consumeInterrupted()) return;
        if (takeover.skip()) return;
        if (!leasing && beatHoldRef.current === 'performance') { endTitle(); runtime.store.dispatch({type:'BEAT_SKIP'}); return; }
        if (auto) setAuto(false);
        go(delta);
    }
    function stopSkip() { setSkipping(false); setSkipHeld(false); }
    function toggleSkip() { setAuto(false); setSkipping(value => !value); }
    const skippingRef = React.useRef(false);
    skippingRef.current = skipping;
    React.useEffect(() => () => voicePlayer.stopPlayback(),[sessionId]);
    const voiceWindow = skipping || backlog || awaiting ? [] : leasing ? pages.slice(page, page + 2).map(row => row.voice).filter(Boolean)
        : stageViews.speech.window(sessionId,runtime.textIndex,turn,pages,page,config,entryGate.visible ? Infinity : 1);
    React.useEffect(() => {
        for (const handle of voiceWindow) void handle.prefetch?.();
        voicePlayer.prioritize(voiceWindow);
    },[sessionId,JSON.stringify(voiceWindow.map(handle=>[handle.owner,handle.id]))]);
    const voice = (leasing || !beatHeld && !cgHeld && !sourceWidget.phoneBeat) && current && current.voice;
    const player = voicePlayer.get(), playingHere = Boolean(voice && player && player.owner === voice.owner && player.id === voice.id);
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
    const [title, setTitle] = React.useState(null), endTitle = () => setTitle(old => { old?.done?.(); return null; });
    const modPerformances=stageViews.modSurface.usePerformances(sessionId,{live:true,overlay:modalOpen||hidden,sourceKey:receivedDirection.token?.sourceKey,generation:receivedDirection.token?.generation,assetRevision:receivedDirection.assetRevision});
    const takeover=useStageTakeovers({sessionId,reducedMotion:reading.reducedMotion,blocked:modalOpen});
    const presentationBusy = takeover.busy || modPerformances.busy || !!title;
    const stageHuds = useStageHuds({sessionId, rootRef, reading, source:runtime.source, token:receivedDirection.token, turn, skinKey:drawnSkin?.id || '',
        mode:replaying ? 'replay' : runtime.cursor.mode === 'history' || turn !== latestTurn ? 'history' : 'live', visit:runtime.cursor.visitId,
        at:Math.min(pages[page]?.para || 1, runtime.director.through || 0), offset:runtime.cursor.anchor?.offset || 0, sending:!!waiting, running,
        waiting:!leasing && atEnd && (typed || openingOnly) && !hidden && !awaiting && !running && !sourceWidget.openKey && !!props.Choices});
    const awaitingDirection = runtime.indicators.awaitingDirection;
    const voiceKey = voice ? JSON.stringify([voice.owner, voice.id]) : '', [voiceGaveUp, setVoiceGaveUp] = React.useState('');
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
        modal:configOpen||galleryOpen||menuOpen,backlog,page:pageOpen?openPage:null,pages:pageList,hidden,auto,skipping,atEnd,widgetOpen:!!sourceWidget.openKey},action=>{
        switch(action.type){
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
    function characterOf(alias) { return stageActorCharacter(config, pack.characters, alias); }
    function colorOf(alias) { const character = characterOf(alias); return character?.color || (alias ? bubbleColor(character, props.data?.temporarySpeakerColors, alias) : ''); }
    const state = React.useMemo(() => stageViews.device.state(pack.state, device), [pack.state, device]);
    const [shot, setShot] = React.useState({key:'',n:0,acts:{},effects:[],emotes:[]}), [debugEmote, setDebugEmote] = React.useState(null);
    const cgSeen = React.useRef(!!accepted.cg);
    React.useEffect(() => {
        const shown = !!accepted.cg, arrived = shown && !cgSeen.current;
        cgSeen.current = shown;
        if (arrived && !leasing && forwardReading && !skipping && !auto && runtime.cursor.mode !== 'history') { setHidden(true); setCgHeld(true); }
    }, [!!accepted.cg]);
    React.useEffect(() => { if (!hidden) setCgHeld(false); }, [hidden]);
    const cg = stageViews.cg.useStage(sessionId,runtime.store,{paused:modalOpen || sceneHolding,reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive,forward:forwardReading && !skipping});
    const takeoverAccent = anchor => { const line = pages.find(row => row.anchor?.para === anchor?.para && row.kind === 'line'); const alias = line ? bubbleCharacter(config,line)?.alias : ''; return alias ? colorOf(alias) : ''; };
    const onPresented = stageViews.displayConsumers.useConsumers(sessionId,runtime.store,(effect,token) => {
        if (effect.kind === 'mod-performance' && takeover.accepts(effect.performance)) return takeover.play(effect,{accent:takeoverAccent(token.anchor)});
        if (effect.kind === 'mod-performance') return modPerformances.play(effect,token);
        if (effect.kind === 'title') return new Promise(done => setTitle(old => { old?.done?.(); return {text:effect.value,nonce:token.id,done}; }));
        if (['act', 'beat', 'emote'].includes(effect.kind)) setShot(old => ({key:JSON.stringify([token.visitId, token.anchor.paragraphId, token.anchor.offset]),n:token.id,
            acts:effect.kind === 'act' ? {...old.acts,[effect.id]:effect.value} : old.acts,
            effects:effect.kind === 'beat' ? [{...effect,nonce:token.id}] : old.effects,
            emotes:effect.kind === 'emote' ? [{...effect,nonce:token.id}] : old.emotes}));
    },performanceLayer.accept,cg.accept,{play:modPerformances.play,cancel:intent=>{modPerformances.cancel(intent);takeover.cancel();if(skippingRef.current)endTitle();}},
    (value,token,state)=>stageShownVoice(sessionId,state,value,token.anchor));
    React.useLayoutEffect(() => { runtime.store.dispatch({type:'STAGE_REVEAL', revealed:stageRevealed}); }, [stageRevealed, runtime.store]);
    const leaseVoiced = React.useRef(leasing);
    React.useEffect(() => {
        if (leaseVoiced.current !== leasing) { leaseVoiced.current = leasing; voicePlayer.stopPlayback(); }
        if (!leasing || leaseFull || !voice || skipping || !stageRevealed || leaseView.isRead(page)) return;
        void voice.click({handoff:true, automatic:true});
    }, [leasing, leaseFull, leaseView.key, current?.lineId, Boolean(voice), stageRevealed]);
    const heldPresented = React.useRef(null);
    React.useEffect(() => {
        if (!entryGate.visible || heldPresented.current === null) return;
        const revision = heldPresented.current; heldPresented.current = null; onPresented(revision);
    }, [entryGate.visible]);
    React.useLayoutEffect(() => {
        if (!skipping) return;
        voicePlayer.stopPlayback(); runtime.store.dispatch({type:'SKIP_START'});
        return () => runtime.store.dispatch({type:'SKIP_END'});
    },[skipping,runtime.store]);
    const moodList = bubbleMoodList(config, current ? bubbleCharacter(config, current)?.alias : undefined);
    React.useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root || typeof document === "undefined") return;
        const opener = document.activeElement;
        root.focus({ preventScroll: true });
        return () => { queueMicrotask(() => { if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true }); }); };
    }, [sessionId]);
    const onUi = stageViews.lookUi.useApply(rootRef);
    const speakerRows = React.useMemo(() => stageViews.speaker.rows(pack.characters), [pack.characters]);
    const stageSpeaker = React.useCallback(row => stageViews.speaker.key(config,speakerRows,row), [config,speakerRows]);
    const speaker = stageSpeaker(current), noSweep = skipping || runtime.cursor.mode === "history";
    const skinSweep = stageViews.transitions.useSweep(activeSkin, { loading: entryGate.phase === "loading" || entryGate.phase === "slow", stage: revealed && !stageLeaving, menu: menuOpen, config: configOpen, backlog,
        choices: choicesUp, page: noSweep ? "" : readTurn + ":" + page + ":" + card }, reading.reducedMotion === true, speaker);
    const speakerSweep = stageViews.transitions.useSweep(activeSkin, { speaker: noSweep ? "" : speaker }, reading.reducedMotion === true);
    const audio = playingHere && player.audio ? player.audio : null;
    const phoneCall = typeof phoneModCall === 'object' && phoneModCall ? phoneModCall : null;
    const phoneCallKey = React.useSyncExternalStore((phoneCall || GAL_NO_PHONE_CALL).subscribe, (phoneCall || GAL_NO_PHONE_CALL).stage);
    const phoneVoice = phoneCallKey ? phoneCall.speaking() : null, callAudio = phoneVoice?.audio || null;
    voiceSeen.current = {voice, view:galVoiceView(voicePlayer, voice)};
    const voiceError = (playingHere ? player.error : null) || voicePlayer.getError(voice);
    const voiceState = readerPanel && reader?.voiced ? (reader.playing ? "playing" : "ready")
        : voiceError ? "error" : playingHere ? (player.audio ? (player.audio.paused ? "paused" : "playing") : "loading") : voice ? "ready" : "";
    const callVoice = React.useSyncExternalStore((phoneCall || GAL_NO_PHONE_CALL).subscribe, () => galCallVoice(phoneCall));
    const voiceStatus = stageViews.notices.useVoiceStatus(callVoice ? JSON.parse(callVoice)
        : voice && !skipping && voiceSkipped ? {key:[voice.owner, voice.id], state:"text"}
        : voice && !skipping && (voiceState === "error" || voiceState === "loading") ? {key:[voice.owner, voice.id], state:voiceState} : null);
    const voiceOverSheet = Boolean(voiceStatus && callVoice && !sourceWidget.paused && sourceWidget.items.some(item => item.presentation.state === "open" && item.presentation.surface === "sheet"));
    const topVoice = voiceOverSheet ? null : voiceStatus;
    React.useSyncExternalStore(phoneCall?.videoSubscribe || GAL_NO_PHONE_CALL.subscribe, phoneCall?.videoKey || GAL_NO_PHONE_CALL.stage);
    const callVideo = phoneCall?.video ? phoneCall.video() : null;
    const callView = callVideo ? stageViews.sceneMath.galCallView(callVideo, packFigureRenderInputs, {skipping, sessionId}) : null;
    const renderInputs = stageViews.speaker.voiceInputs(pack.characters, {audio,speaker,skipping,turn,page,sessionId,phoneVoice,callAudio,phoneCallKey});
    const shotHere = !leasing && !awaiting && shot.key === (runtime.cursor.anchor ? JSON.stringify([runtime.cursor.visitId, runtime.cursor.anchor.paragraphId, runtime.cursor.anchor.offset]) : '');
    const leaseRead = leasing && !leaseInput ? leaseView.pages?.[leaseView.page] : null;
    const leaseStands = actor => leaseInput ? leaseView.scene.actors.some(item => item.alias === actor.id)
        : !leaseRead || leaseRead.kind !== 'line' || actor.id === leaseRead.alias || actor.focus === true;
    const leaseActors = leasing ? pack.characters.map(character => ({...leaseView.scene.actors.find(actor => actor.alias === character.alias), id:character.alias})).filter(actor => !!renderInputs.get(actor.id)?.stage
        && leaseStands(actor)) : null;
    const members = leaseActors ? leaseActors.map((actor, index) => ({id:actor.id, x:(index + 1) / (leaseActors.length + 1), gaze:null, lease:actor}))
        : state ? stageViews.speaker.members(state).filter(member => !!renderInputs.get(member.id)?.stage) : [];
    const xs = Object.fromEntries(members.map(member => [member.id,member.x]));
    const items = members.map(member => {
        const selected = pack.characters.find(figure => figure.alias === member.id), input = renderInputs.get(member.id).stage;
        return {...input,alias:member.id,x:member.x,speaking:member.id===speaker,light:member.light,color:colorOf(member.id),shade:stageViews.speaker.shade(member.id,speaker,members,leasing ? null : state?.camera,skinFigures.dimListeners),
            ...(member.lease ? {emotion:member.lease.emotion,focus:member.lease.focus,dim:member.lease.dim} : null),
            visible:true,enter:forwardReading&&!skipping?'soft':'none',exit:'soft',gaze:stageViews.speaker.gaze(member.gaze,member.x,xs),act:shotHere&&shot.acts[member.id]?{name:shot.acts[member.id],nonce:shot.n}:null,
            reactions:packFigureReactions(selected,bubbleMoodList(config,member.id)),
            figureSizing:{pack:true,heightCm:selected.heightCm,version:1,source:selected.geometry.stage,sourceUrl:input.src,heightBasis:selected.heightBasis,outfitKey:selected.outfitKey,anatomy:selected.anatomy,head:selected.head,face:selected.face,assetScale:selected.anatomy?.assetScale ?? 1,elevationCm:selected.elevationCm}};
    });
    const quality = useStageQuality();
    const tapGateRef = React.useRef(() => false);
    tapGateRef.current = () => !hidden && !controlsInput.wasInterrupted() && !takeover.up && !modalOpen && !sourceWidget.openKey;
    const tapGate = React.useCallback(() => tapGateRef.current(), []);
    const tapMedia = React.useCallback(descriptor => {
        const source = stageSessions.get(sessionId)?.getSnapshot().source, owner = stageSessions.resourceOwner;
        return source && owner ? owner.acquire(descriptor,JSON.stringify([source.sessionId,source.authorityEpoch])) : Promise.reject(new Error('RESOURCE_UNAVAILABLE'));
    }, [sessionId]);
    const onStage = alias => members.some(member => member.id === alias);
    const [modBeats, setModBeats] = React.useState([]), modBeatSerial = React.useRef(0);
    const playModBeat = React.useCallback(name => { if (typeof name === 'string') setModBeats(old => old.slice(-3).concat({op:'beat',kind:'beat',value:name,nonce:'mod:' + (++modBeatSerial.current)})); }, []);
    const sceneEffects = (shotHere ? shot.effects.concat(shot.emotes.filter(effect => onStage(effect.id))) : []).concat(modBeats);
    const faceEmoteCue = shotHere ? shot.emotes.find(effect => !onStage(effect.id)&&effect.id===speaker) : null;
    const faceEmote = faceEmoteCue ? {kind:faceEmoteCue.value,color:colorOf(speaker),nonce:faceEmoteCue.nonce} : debugEmote;
    const castIds = leaseActors ? leaseActors.map(actor => actor.id) : state ? state.cast : [], figuresShown = skinFigures.shown;
    const recentSpeakers = React.useMemo(() => stageViews.speaker.recent(runtime.text.pages, page,
        [turns[turnIndex - 1], turns[turnIndex - 2]].map(value => runtime.textIndex.get(value)?.text?.pages),
        stageSpeaker), [runtime.text.pages, runtime.textIndex, page, turnIndex, stageSpeaker]);
    const figurePriority = leaseActors ? stageViews.speaker.priority(castIds, [leaseActors.find(actor => actor.focus)?.id || '', speaker])
        : stageViews.speaker.priority(castIds, [speaker, state?.camera.mode === 'close' ? state.camera.actor : '', ...recentSpeakers]);
    const [figureLayout, setFigureLayout] = React.useState(null);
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
    if (entryGate.visible && entryPage.current === null) entryPage.current = turn + ':' + page;
    const effectTables = React.useMemo(() => ({skin:activeSkin?.resolvedEffects?.effects || null,local:null,screen:activeSkin?.resolvedEffects?.screen || 576}),[activeSkin]);
    const effectSafety = stageSafety(reading,typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    const sceneChange = stageEffectResolve('transition',effectTables.skin,effectTables.local), changeKind = pack.scene?.transition || sceneChange.default;
    const scene = {presentationRevision:accepted.presentationRevision,figureScale:accepted.layout?.ruler || accepted.ruler,core:pack.core || '',quality,film,holding:false,visit:runtime.cursor.visitId,snap:!entryGate.visible || runtime.cursor.mode === 'history' || skipping,
        lateFade:entryGate.visible && !skipping && entryPage.current === turn + ':' + page,
        background:pack.scene?.backgroundUrl ? {identity:pack.scene.backgroundMedia.identity,url:pack.scene.backgroundUrl,scene:JSON.stringify(pack.scene.background),transition:pack.scene.userTransition || (forwardReading&&!skipping?changeKind:'cut'),timing:!pack.scene.userTransition ? sceneChange : null} : null,
        hideFigures:!!accepted.cg || cg.visible,figureMode:figuresShown ? 'stage' : 'none',figuresAway:sourceWidget.phoneShade,covered:(sourceWidget.covered && !callView) || openDeclared?.size === 'full',reducedMotion:reading.reducedMotion===true,figures:items,figureLayout:{cast:castIds,priority:figurePriority,slots:skinFigures.slots,max:skinFigures.max,phone:skinFigures.phone,framing:skinFigures.framing},packLayers,grade:packLayers?JSON.stringify([packLayers.time,packLayers.mood]):'',timeFadeMs:pack.scene?.timeTransitionMs || 0,
        tapGate,tapMedia,weather:state?.weather || 'none',screen:state?.screen || null,camera:leasing ? {shot:'',target:''} : {shot:state?.camera.mode || '',target:state?.camera.actor || ''},dof:leasing ? null : state?.dof,effects:sceneEffects,effectTables,safety:effectSafety,skipping,preload:[],
        thinking:!awaiting && !transitioning && current?.thought ? stageEffectResolve('thinking',effectTables.skin,effectTables.local) : null,
        animatedUi:Boolean(speaker || stageConfig.widgets || !typed || title || faceEmote), callView};
    function onSceneDebug(effect) {
        if (effect.op === "title") setTitle({ text: effect.value, nonce: "debug:" + Date.now() });
        else if (effect.op === "emote" && stageViews.emotes.kinds.includes(effect.value)) setDebugEmote({ id: effect.id, kind: effect.value, color: effect.color || colorOf(effect.id), nonce: effect.nonce });
    }
    const place = pack.scene?.backgroundName || '';
    const phoneLine = Boolean(!leasing && sourceWidget.phoneLine && current && !transitioning && !awaiting), heldBox = React.useRef(null);
    let boxIndex = page;
    if (phoneLine) { boxIndex = -1; for (let i = page - 1; i >= 0; i--) if (!phoneModBeat(receivedDirection, pages[i]?.para)) { boxIndex = i; break; } }
    const boxLine = !phoneLine ? current : boxIndex >= 0 ? pages[boxIndex] : heldBox.current && heldBox.current.turn < turn ? heldBox.current.line : null;
    if (!leasing && !phoneLine && current && !transitioning && !current.pending) heldBox.current = { turn, line: current };
    const boxSpeaker = phoneLine ? (boxLine?.kind === 'line' ? bubbleCharacter(config,boxLine)?.alias || '' : '') : speaker;
    const boxMoodList = phoneLine ? bubbleMoodList(config, boxLine ? bubbleCharacter(config, boxLine)?.alias : undefined) : moodList;
    const portraitFace = !film && speaker ? portraits.get(speaker) || null : null;
    const boxFace = phoneLine ? (!film && boxSpeaker ? portraits.get(boxSpeaker) || null : null) : portraitFace;
    const castMembers = state && !leasing ? stageViews.speaker.members(state) : [];
    const standIns = castMembers.filter(member => !renderInputs.get(member.id)?.stage && portraits.get(member.id)?.src && stageViews.speaker.standIn(pack.characters.find(figure => figure.alias === member.id)))
        .flatMap(member => !figureLayout ? [member] : member.id in figureLayout.x ? [{...member, x:figureLayout.x[member.id]}] : []);
    const spriteFallbacks = stageViews.notices.useSpriteFallbacks(sessionId, stageViews.speaker.fallbacks(pack.characters, alias => castMembers.some(member => member.id === alias), alias => !!portraits.get(alias)?.src));
    const nameConflicts = stageViews.notices.useNameConflicts(sessionId, JSON.stringify((accepted.avatars || []).map(figure => [figure.ref?.packId || '', figure.ref?.figureId || figure.alias, figure.revision || ''])));
    const openLibrary = stageViews.notices.openLibrary;
    const openConflictFigure = figure => { props.onExit(); if (openLibrary) void openLibrary(sessionId, {packId:figure.packId, kind:'figures', figureId:figure.figureId}); };
    const speakerRef = characterOf(speaker)?.ref;
    const openSpeakerVoice = openLibrary && speakerRef?.packId ? () => { props.onExit(); void openLibrary(sessionId, {packId:speakerRef.packId, kind:'figures', figureId:speakerRef.figureId, tab:'voice'}); } : null;
    const live2dMissing = pack.characters.some(figure => figure.diagnostics?.includes('live2d-core-missing') && castMembers.some(member => member.id === figure.alias));
    const live2dRequest = React.useCallback((method, args) => rpc(method, args, sessionId), [sessionId]);
    const speakerDrawn = alias => figuresShown && (members.some(member => member.id === alias) || standIns.some(member => member.id === alias));
    const artMarks = activeSkin?.resolvedArt?.marks;
    const faceOffStage = !narrow && artMarks?.['data-fk-skin-portrait-when'] === 'off-stage' && Boolean(boxSpeaker) && speakerDrawn(boxSpeaker);
    const cgHidesFace = (accepted.cg || cg.visible) && !(advLayout && artMarks?.['data-fk-skin-portrait'] && !narrow);
    const faceMode = film || cgHidesFace || narrow && !(artMarks && 'data-fk-skin-phone-face' in artMarks) ? 'off' : advLayout && !artMarks?.['data-fk-skin-portrait'] ? (narrow && artMarks?.['data-fk-skin-face-chip'] === '' ? 'chip' : 'off') : 'always';
    const pageKey = readTurn + ":" + page + ":" + card + (transitioning ? ":transition" : "");
    const boxPageKey = !phoneLine ? pageKey : heldBox.current && boxLine === heldBox.current.line ? heldBox.current.key : turn + ":" + boxIndex + ":held";
    if (!phoneLine && heldBox.current && heldBox.current.line === current) heldBox.current.key = pageKey;
    const name = current && current.kind === "line" ? bubbleDisplayName(current, config) : "";
    const boxName = !phoneLine ? name : boxLine && boxLine.kind === "line" ? bubbleDisplayName(boxLine, config) : "";
    const placeholderSpec = activeSkin?.resolvedArt?.placeholder || null;
    const standIn = placeholderSpec && boxName && !boxFace?.src ? stageViews.placeholderFace(placeholderSpec, boxName) : null;
    const facing = stageViews.useFaceColumn(sessionId, boxPageKey, boxSpeaker, portraits, config.characters, faceMode === "always" && !faceOffStage, Boolean(standIn));
    const skinSfx = activeSkin?.resolvedSfx || null, skinDuck = JSON.stringify(activeSkin?.duck || null);
    React.useEffect(() => galSkinSfx("", skinSfx), [skinSfx]);
    React.useEffect(() => {
        if (typeof forkStageAudio !== "object" || !forkStageAudio?.duckBy) return undefined;
        forkStageAudio.duckBy(JSON.parse(skinDuck));
        return () => forkStageAudio.duckBy(null);
    }, [skinDuck]);
    React.useEffect(() => { if (auto) galSkinSfx("auto"); }, [auto]);
    React.useEffect(() => { if (skipLatch) galSkinSfx("skip"); }, [skipLatch]);
    const face = !faceOffStage && (facing || faceMode === "chip") ? standIn || boxFace : null;
    const bustSpec = activeSkin?.resolvedArt?.bust || null;
    let bustAlias = '', portraitStill = null;
    if (bustSpec && faceMode !== 'off' && !faceOffStage && boxSpeaker) for (const source of bustSpec.order) {
        if (source === 'sprite' && (portraitStill = packStillMedia(pack.avatars.find(figure => figure.alias === boxSpeaker)))) { bustAlias = boxSpeaker; break; }
        if (source === 'avatar' && boxFace?.src) break;
        if (source === 'bust' && members.some(member => member.id === boxSpeaker)) { bustAlias = boxSpeaker; break; }
    }
    scene.bust = bustAlias && !stageShot ? {...bustSpec,alias:bustAlias,still:portraitStill} : null;
    scene.shot = stageShot ? { alias: stageShot.alias, head: stageShot.head, roll: stageShot.roll } : null;
    const faceSnap = skipping || !forwardReading, calmMotion = reading.reducedMotion === true;
    const handoff = stageViews.useFaceHandoff(sessionId + ":" + boxPageKey, { facing, shown: Boolean(face && (face.src || face.glyph)), moves: faceMode !== "off", snap: faceSnap || !!accepted.cg || cg.visible, calm: calmMotion, typed });
    const historyRolls=stageViews.playback.usePlayback({sessionId,runtime,reading,auto,skipping,hidden,
        overlay:backlog||configOpen||galleryOpen||pageOpen||menuOpen||!!insert,typed,current,atEnd,awaiting,sceneHolding,
        line:{turn,page,card,inputCard,transitioning,subtitles,inputSubtitles,lastCard,voice,audioBusy,voiceEnded,heldMs:handoff.heldMs,film,pageCount:pages.length,rollPlace:Boolean(readerPlace && (readerPlace.first || readerPlace.end))},
        performance:{replayable:performanceKinds.replayable,holds:[...modPerformances.holds,{remainingMs:cg.holdMs()}],holdKey:cg.holdTick,blocking:takeover.busy||!!title,dialogueHeld,busy:presentationBusy}},
        {advance:()=>go(1,true),finishSkip:()=>{turnPastEnd();stopSkip();},finishTyping:()=>setTyped(true)});
    React.useEffect(() => {
        if (!insert) return;
        if (skipping) { setInserted(null); return; }
        if (!auto || picturePaused || hidden || backlog || configOpen || galleryOpen || pageOpen || menuOpen) return;
        const shown = !!insertPageKey && pictureShown === insertPageKey;
        const timer = setTimeout(() => go(1, true), stageViews.pictures.autoDelay(shown, options.configText.autoDelay(reading, false, ''), Date.now() - insert.since));
        return () => clearTimeout(timer);
    }, [insert, auto, picturePaused, skipping, hidden, backlog, configOpen, galleryOpen, pageOpen, menuOpen, pictureShown, insertPageKey]);
    function avatarOf(entry) { return stageViews.speaker.avatarOf(config, pack.avatars, portraits, entry); }
    function nameOf(alias) { const character = bubbleCharacter(config,alias); return character && character.name || ""; }
    function leaseHudRows() {
        const lentAvatars = borrowed?.avatars || [], lentFaces = stageViews.speaker.portraits(lentAvatars, sessionId);
        const stillOf = figure => {
            const still = figure ? (figure.still === undefined ? options.resourceDependencies?.packFigureStill?.(figure) : figure.still) : null;
            return still?.hash && figure.ref?.packId ? {packId:figure.ref.packId, hash:still.hash, head:still.head} : undefined;
        };
        return leaseView.scene.hudNames.map(name => {
            const lent = leaseLent.find(row => row.name === name);
            const figure = stageViews.speaker.figureOf(config, pack.avatars, {name}) || (lent ? lentAvatars.find(row => row.alias === lent.alias) : null);
            return {name, face:avatarOf({name}) || lentFaces.get(lent?.alias) || undefined, still:stillOf(figure), color:(lent ? lent.color : bubbleCharacter(config, {name})?.color) || undefined};
        });
    }
    const shotWide = stageShot && figureLayout?.width > 640;
    const speakerAnchor = stageShot ? ((boxLine?.kind === 'line' && boxSpeaker === stageShot.alias || boxLine?.kind === 'narration') && figureLayout?.width > 0 && !film && !accepted.cg && !cg.visible
        ? { x: Math.round((shotWide ? stageShot.head[0] : 0.5) * figureLayout.width), width: Math.round(figureLayout.width), u: shotWide ? stageShot.head[0] : 0.5, side: stageShot.side } : null)
        : stageViews.speaker.anchor({ line: boxLine, speaker: boxSpeaker, layout: figureLayout, covered: film || !!accepted.cg || cg.visible || sourceWidget.phoneOpen, drawn: speakerDrawn });
    const color = speaker ? colorOf(speaker) : "", boxColor = boxSpeaker ? colorOf(boxSpeaker) : "";
    const speakerTint = boxSpeaker && /^#[\da-f]{6}$/i.test(characterOf(boxSpeaker)?.color || "") ? characterOf(boxSpeaker).color : "";
    const boxFit = (transitioning ? inputSubtitles : subtitles).fit;
    const openCard = React.useRef(null), cardKey = sessionId + ":" + turn + ":" + page + ":" + card;
    if (!transitioning && !phoneLine && current && current.pending && lastCard) openCard.current = cardKey;
    const openBlock = openCard.current === cardKey && !transitioning && !phoneLine ? subtitles.block : 0;
    const nameTint = speakerTint && artMarks?.["data-fk-skin-art-name-tint"] !== undefined ? stageViews.skin.stageSkinTint(activeSkin.nameplate.paint.fg, speakerTint) : "";
    const cueCursor = React.useMemo(() => activeSkin?.cursor && activeSkin.resolvedArt?.tintCue && speakerTint
        ? { ...activeSkin.cursor, ...Object.fromEntries(["color", "accent"].filter(key => activeSkin.cursor[key]).map(key => [key, stageViews.skin.stageSkinTint(activeSkin.cursor[key], speakerTint)])) } : activeSkin?.cursor, [activeSkin, speakerTint]);
    const menuTint = React.useMemo(() => speakerTint && artMarks?.["data-fk-skin-art-tint-menu"] !== undefined ? stageViews.skin.stageSkinMenuTint(activeSkin, speakerTint) : null, [activeSkin, speakerTint]);
    const boxCast = boxSpeaker && boxLine?.kind === "line" && activeSkin?.resolvedArt?.cast ? activeSkin.resolvedArt.cast[characterOf(boxSpeaker)?.ref?.figureId] || null : null;
    const theme = stageConfig.theme || "classic", classic = theme === "classic" && !advLayout;
    useFigureTextContrast(React,rootRef,true,theme,film,boxColor,boxName,boxLine?.mood);
    const shownText = current ? (transitioning ? inputSubtitles.text : !film && classic && current.kind === "line" ? galQuoted(subtitles.text, current.pending) : subtitles.text) : "";
    const boxMarks = (() => {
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
    const movable = current && current.pending && current.kind === "narration" && !transitioning && lastCard ? stagePageHeldTail(current.text) : "";
    const heldText = boxLine ? (classic && boxLine.kind === "line" ? galQuoted(boxLine.text, false) : boxLine.text) : "";
    function wheel(event) {
        if (sourceWidget.scrollOwner) { if (!event.fromView) sourceWidget.scroll(event); return; }
        if (modalOpen || Date.now() - backlogClosedAt.current < 450) return;
        if (controlsInput.consumeInterrupted()) return;
        if (event.deltaY > 0 && !hidden && takeover.skip()) return;
        const decision = stageViews.controls.wheel(wheelGesture.current, { now: Date.now(), deltaY: event.deltaY, deltaMode: event.deltaMode, typed, hidden });
        wheelGesture.current = decision.state;
        if (decision.action === 'backlog') openBacklog();
        else if (decision.action !== 'none') input(1);
    }
    const testSfx = pack.audio?.sfx[0]?.url;
    const mixTests = { voice: replayVoice || reader?.voiced ? replay : null, sfx: testSfx ? () => stageViews.sfx.play(testSfx) : null };
    const narrationPresentation = React.useRef(null);
    if (!entryGate.visible) narrationPresentation.current = null;
    const narrationLine = sessionId + ':' + turn + ':' + (boxLine?.para ?? page) + ':' + runtime.cursor.visitId;
    narrationPresentation.current = stageNarrationPresentation(narrationPresentation.current, narrationLine,
        {cg:accepted.cg || cg.visible,items:modPerformances.visibleRows,performance:performanceLayer.performance,device:sourceWidget.phoneHeld,regions:modPerformances.regions,scheduled:Object.values(runtime.ledger).map(entry=>({...entry,regions:STAGE_PERFORMANCE_CORE.find(definition=>definition.kind===stagePerformanceKindOf(entry.descriptor))?.regions}))});
    const narrationLayout = activeSkin?.art?.narration ? narrationPresentation.current.layout : undefined;
    const narrationLines = !film && boxLine?.kind === 'narration' && activeSkin?.art?.narration?.lines;
    const skinItem = film ? null : activeSkin?.resolvedArt?.item || null;
    const itemHidesText = Boolean(skinItem?.hideText && modPerformances.visibleRows.some(row => row.performance?.payload?.action === 'gain'));
    const timerHide = stageHuds.shown ? activeSkin?.resolvedArt?.timerHide || [] : [];
    const skinButtons = [...(activeSkin?.resolvedArt?.buttons || []).filter(button => !skinMode?.hide.includes(button.action) && !timerHide.includes(button.action)), ...(skinMode && !dialogueHeld && !narrow ? activeSkin?.resolvedArt?.modeButtons?.[skinMode.id] || [] : [])];
    const backDisabled = (leasing || turnIndex <= 0) && page === 0 && card === 0 && !transitioning;
    const menuProps = leaving => Object.assign({ leaving, sessionId, useChat: props.choiceProps.useChat, Regenerate: props.Regenerate, waitLines, regenerate: menuRegenerate, historical: turn !== latestTurn, latestTurn,
        busy: regenerateBlocked, controls: homes.menu, auto, skipping: skipLatch, atEnd, touch: firstRun.touch,
        letter: activeSkin?.art?.menu?.rows?.letter, titleLetter: activeSkin?.art?.menu?.title?.letter, glyphTiles: activeSkin?.art?.menu?.glyphTiles,
        pages: readerPanel ? pageList.map(item => item.id === readerPanel.pageId ? {...item, label: (globalThis.__dshTavernT?.("stageController.4b834a85") ?? "返回序章")} : item) : pageList }, menuActions);
    const stdControl = id => id === "auto" ? control("auto", auto ? (globalThis.__dshTavernT?.("common.0e5969c9") ?? "停止自动（A）") : (globalThis.__dshTavernT?.("common.82d3ea01") ?? "自动翻页（A）"), () => { setSkipping(false); setAuto(!auto); }, auto)
        : id === "skip" ? control("skip", skipLatch ? (globalThis.__dshTavernT?.("common.8d6a0e0c") ?? "停止跳过") : (globalThis.__dshTavernT?.("common.5171c625") ?? "跳过（按住 Ctrl 快进）"), toggleSkip, skipping, atEnd)
        : id === "eye-off" ? control("eye-off", (globalThis.__dshTavernT?.("stageController.97a58ab1") ?? "隐藏文本框（H / 右键）"), () => setHidden(true))
        : id === "chevron-left" ? control("chevron-left", (globalThis.__dshTavernT?.("stageController.a7afc711") ?? "上一页（左箭头 / PageUp）"), () => input(-1), undefined, backDisabled)
        : id === "backlog" ? control("backlog", (globalThis.__dshTavernT?.("common.980da7d7") ?? "履历（L）"), openBacklog) : menuButton();
    const hasNotice = interopNotice || awaitingDirection || roundPhase || topVoice || firstRun.keys || firstRun.sound || runtime.indicators.error || accepted.scene?.diagnostics?.length || sceneError || cg.notice || spriteFallbacks.length || nameConflicts.length || live2dMissing || pictureWorking || lateShown;
    return h("div", { ref: rootRef, tabIndex: -1, className: "fork-gal-stage" + (film ? " is-film" : "") + (backlog ? " is-backlog" : "") + (configOpen ? " is-config" : "") + (menuOpen ? " is-menu" : "") + (hidden ? " is-ui-hidden" : "") + (leaseFull ? " is-lease-full" : "") + (takeover.up ? " is-takeover" : "") + (insertPicture ? " is-picture" : ""), "data-theme": theme, "data-card-page-menu": pageList.filter(declared => declared.menu).map(declared => declared.id).join(" ") || undefined, "data-entry": entryGate.phase, "data-entrance": entrance.stageAttr, "data-skin-buttons": homes.declared.join(" ") || undefined, "data-reduced-motion": reading.reducedMotion === true || undefined, "data-cg-visible": !!accepted.cg || cg.visible || undefined, "data-narration-layout": narrationLayout, "data-fk-device": device, "data-fk-quality": quality, "data-phone-open": sourceWidget.phoneOpen || undefined, "data-covered": scene.covered || undefined, "data-fk-context": "stage-" + theme, "data-hud": hud.state || undefined, "data-speaking": speaker ? "true" : "false", "data-fk-portrait-bust": bustAlias ? "" : undefined,
        "data-fk-skin-square": activeSkin && (activeSkin.ui?.radius ?? activeSkin.textbox?.shape?.radius ?? 10) === 0 ? "" : undefined, "data-fork-stage-turn": turn, "data-fork-stage-para": para,
        "data-stage-lease": gameLease.lease?.owner, "data-stage-reader": readerPanel?.id,
        "data-fk-tx-leaving": stageLeaving || undefined, "data-fk-tx-entering": stageEntering || undefined, "data-fk-veil": veilShown.current || undefined,
        style: { ...(textPercent === 100 ? null : { "--fk-text-scale": textPercent / 100 }), ...(speakerTint ? { "--speaker-tint": speakerTint } : null), ...menuTint }, "data-fk-text-scale": textPercent === 100 ? undefined : textPercent,
        "data-speaker-tint": speakerTint ? "" : undefined, "data-fk-item-gain": itemHidesText || undefined, "data-fk-dialogue-held": dialogueHeld || undefined, "data-fk-shot": stageShot ? stageShot.side : undefined,
        onClick: event => { if (galleryOpen || pageOpen || menuOpen || event.target.closest("button, a, input, textarea, select")) return; input(1); },
        onPointerMove: hud.onPointerMove, onPointerLeave: hud.onPointerLeave, onWheel: wheel,
        onContextMenu: event => { if (event.target.closest?.("input, textarea, select, [contenteditable=\"true\"]")) return; event.preventDefault(); if (galleryOpen || pageOpen || awaiting || insertPicture || !entryGate.visible) return; setHidden(!hidden); } },
        h(stageViews.scene.Scene, { start:loadGate.visible, onPresented:revision => { loadGate.onPresented(revision); if (entryGate.visible) onPresented(revision); else if (entrance.active) heldPresented.current = revision; }, onBackdrop:loadGate.onBackdrop, scene, onDebug: onSceneDebug, onUi, onError: setSceneError, reload: sceneReload, onLayout: setFigureLayout }),
        readerPanel ? h('div', {className:'fork-gal-reader-scene', style:{position:'absolute',inset:0,zIndex:1}}, h(stageViews.statusPanel.PluginPanel, {
            key:JSON.stringify([sessionId, readerPanel.pageId, readerPanel.anchor]), sessionId, plugin:readerPanel.plugin, id:readerPanel.id,
            stagePageId:readerPanel.pageId, entryAnchor:readerPanel.anchor,
            reader:{publish:setReaderState, paused:modalOpen, silent:skipping,
                key:(key, released, shiftKey) => window.dispatchEvent(new window.KeyboardEvent(released ? 'keyup' : 'keydown', {key, shiftKey, cancelable:true}))},
        })) : null,
        !accepted.cg && !cg.visible && figuresShown && !stageShot && standIns.length ? h(stageViews.StandIns, { members: standIns, portraits, colorOf }) : null,
        cg.node,
        modPerformances.node && React.cloneElement(modPerformances.node,{accent:color || undefined,skinItem:skinItem || undefined}),
        takeover.node,
        insertPicture ? h(stageViews.pictures.Page, { key: insertPageKey, picture: insertPicture, auto, paused: picturePaused, Icon,
            onTogglePause: event => { setPicturePaused(value => !value); refocusStage(event); },
            onShown: () => setPictureShown(insertPageKey), onFailed: () => turnPicture(insert.view ? 0 : insert.delta) })
            : leavingPicture ? h(stageViews.pictures.Page, { key: 'leaving:' + leavingPicture.id, picture: leavingPicture, leaving: true }) : null,
        h("div", {className:"fork-gal-scene-hold" + (entryGate.visible ? " is-resolved" : ""), "aria-hidden":true}),
        h(stageViews.widgets.Widgets,{owner:sourceWidget,onBacklog:openBacklog,onAdvance:()=>input(1),onWheel:wheel}),
        voiceOverSheet ? h(stageViews.notices.Status, { voice: voiceStatus, overSheet: true, scope: sessionId }) : null,
        sourceWidget.claim ? h('div', { className: 'fork-widget-source-controls', role: 'toolbar', 'aria-label': (globalThis.__dshTavernT?.("stageController.7dc669ce") ?? "模组演出控制"), onClick: event => event.stopPropagation() },
            stdControl('auto'), stdControl('skip'), stdControl('backlog'), menuButton(), h('button', { type: 'button', className: 'fork-gal-control', onClick: () => input(1) }, (globalThis.__dshTavernT?.("assetPackCatalogueUi.1fc1afc5") ?? "继续"))) : null,
        skinMotionKeyframes ? h("style", null, skinMotionKeyframes) : null,
        h(stageViews.transitions.Sweep, { sweep: skinSweep }),
        h(stageViews.transitions.Sweep, { sweep: speakerSweep }),
        h("i", { className: "fork-skin-art-warm", "data-fk-layer": "", "aria-hidden": true }),
        activeSkin ? h("span", { className: "fork-skin-font-warm", "aria-hidden": true }, h("i", null, (globalThis.__dshTavernT?.("stageController.6d17b4fb") ?? "永あA")), h("b", null, (globalThis.__dshTavernT?.("stageController.6d17b4fb") ?? "永あA"))) : null,
        h("svg", { className: "fork-gal-look-defs", "aria-hidden": true, width: 0, height: 0, focusable: "false" },
            h("filter", { id: "fork-gal-look-ui", colorInterpolationFilters: "sRGB", filterUnits: "userSpaceOnUse", x: "-640", y: "-640", width: "5200", height: "3400" }, h("feColorMatrix", { type: "matrix", values: "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0" }))),
        h("div", { className: "fork-gal-letterbox", "aria-hidden": true }, h("i"), h("i")),
        h(stageEntryContextType().Provider, { value: entryStore }, h("div", { ref: topbarRef, className: "fork-gal-topbar", onClick: event => event.stopPropagation(), onFocus: hud.onFocus, onBlur: hud.onBlur },
            h("div", { className: "fork-gal-topleft" },
                turn !== latestTurn && receivedDirection && !["done", "error"].includes(receivedDirection.status) ? h("div", { className: "fork-gal-history-direction", "data-state": receivedDirection.status, "aria-live": "polite" },
                    receivedDirection.status === "running" ? h("span", { className: "fork-gal-history-direction-progress", role: "status" }, (globalThis.__dshTavernT?.("stageController.d41870f0") ?? "演出生成中…")) :
                        h("button", { type: "button", className: "fork-gal-generate-turn", onClick: () => rpc('retryStageDirection',{turn},sessionId).then(() => runtime.store.dispatch({type:'DIRECTOR_WAKE'})) }, (globalThis.__dshTavernT?.("stageController.239ce669") ?? "为这一轮生成演出"))) : null,
                entryDock("scene")),
            h("div", { className: "fork-gal-topright" },
                entryDock("feature"),
                menuFold || leaseFull ? menuFoldButton() : null,
                h("button", { type: "button", className: "fork-gal-quit", title: (globalThis.__dshTavernT?.("common.bd7fc5c2") ?? "返回主页面"), "aria-label": (globalThis.__dshTavernT?.("common.bd7fc5c2") ?? "返回主页面"), onClick: props.onExit }, h(Icon, { name: "close", size: 16 }))),
            hasNotice ? h(stageViews.notices.Status, { interopNotice, page: awaitingDirection, round: roundPhase, voice: topVoice, onStop: roundPhase ? stopReply : null, stopping, hints: firstRun, bodyFailure, onRetry: bodyRetry, error: runtime.indicators.error, diagnostics: accepted.scene?.diagnostics, sceneError, onReloadScene: () => setSceneReload(n => n + 1), cgNotice:cg.notice, spriteFallbacks, nameOf, pages: pageList, picture: pictureWorking, nameConflicts, onOpenFigure: openLibrary ? openConflictFigure : null,
                pictureReady: lateShown ? { onView: () => { setPictureLate(null); setInserted({key:pictureKey, list:[lateShown.picture], index:0, delta:1, view:true, since:Date.now()}); } } : null,
                live2dRequest: live2dMissing ? live2dRequest : null, scope: sessionId }) : null)),
        !leaseFull && (skinButtons.length || activeSkin?.resolvedArt?.decor?.length) ? h(stageViews.SkinButtons, { buttons: skinButtons, decor: activeSkin.resolvedArt.decor || [], keyCaps: stageViews.controls.keyCaps, auto, skipping: skipLatch, atEnd, menuOpen,
            onBacklog: openBacklog, onAuto: () => { setSkipping(false); setAuto(!auto); }, onSkip: toggleSkip, onMenu: () => openMenu(false), onKeys: firstRun.toggleKeys }) : null,
        leaseFull ? null : awaiting ? h("div", { className: "fork-gal-box is-awaiting", role: "status", "aria-label": awaitingText },
            activeSkin ? h(stageViews.skinFrame.Frame,{skin:activeSkin,page:'awaiting'}) : h(stageViews.BoxFrame),
            h("div", { className: "fork-gal-text fork-gal-writing" }, (() => {
                const wait = awaitingText === GAL_AWAITING_WRITING && writingWaitRef.current
                    ? h(StageWaitLines, { first: writingWaitRef.current.first, start: writingWaitRef.current.start, lines: waitLines }) : h(StageWaitLines, { text: awaitingText });
                return stopReply ? h(StageWaitStop, { label: awaitingText, busy: stopping, onStop: stopReply }, wait) : h("span", { className: "stage-wait" }, h("span", { className: "stage-wait-body" }, wait));
            })()),
            h("div", { className: "fork-gal-progress", "aria-hidden": true })) :
        h("div", { className: "fork-gal-box" + (leaseInput ? " is-lease-input" : "") + (sourceWidget.claim ? " is-source-widget-line" : "") + (transitioning ? " fork-gal-transition" : "") + (boxLine && boxLine.kind === "narration" ? " is-narration" : "") + (hidden ? " is-hidden" : "") + (skipping ? " is-skipping" : "") + (menuFold && auto ? " is-auto" : "") + (boxLine && boxLine.thought ? " is-thought" : "") + (phoneLine ? " is-phone-held" : "") + (faceMode !== "off" ? " has-face" : "") + (facing ? " is-facing" : "") + (current && !current.pending && !phoneLine && (!typed || voiceState === "playing") ? " is-speaking" : ""), style: { "--bubble-color": boxColor || "var(--fork-accent)", "--speaker-tint": speakerTint || undefined, "--art-np-tint": nameTint || undefined, "--art-fit-block": boxFit ? boxFit.block + "px" : undefined, "--art-qc-n": boxControls.length, "--art-qc-aspect": narrow ? boxControls.map(id => activeSkin?.resolvedControlIcons?.[stageViews.controls.actionFor(id)]?.button?.narrow?.aspect).find(Boolean) : undefined, ...boxCast?.style, ...(speakerAnchor ? { "--speaker-x": speakerAnchor.x + "px", "--stage-w": speakerAnchor.width + "px", "--speaker-u": String(speakerAnchor.u) } : null) }, 'data-speaker-side': speakerAnchor ? speakerAnchor.side : undefined, 'data-speaker-tint': speakerTint ? "" : undefined, 'data-fit-lines': boxFit ? boxFit.lines : undefined, 'data-art-cast': boxCast ? (boxCast.fill ? 'fill' : '') : undefined, 'data-figure-skip-color':boxColor, role: "region", "aria-label": (globalThis.__dshTavernT?.("stageController.8c8c519c") ?? "舞台文本"), "aria-hidden": sourceWidget.claim || undefined },
            activeSkin ? h(stageViews.skinFrame.Frame,{key:activeSkin.textbox.motion ? 'frame:' + boxPageKey : 'frame',skin:activeSkin,page:boxPageKey,narration:boxLine?.kind === 'narration' || Boolean(boxLine?.thought && activeSkin.art?.shape?.thought)}) : h(stageViews.BoxFrame),
            faceMode !== "off" ? h(stageViews.Side, { face, emote: faceEmote, snap: faceSnap || handoff.cut, calm: calmMotion, clearMs: stageViews.faceClearMs(calmMotion),
                name: boxName, nameArc: activeSkin?.resolvedArt?.faceName || null, tint: artMarks?.['data-fk-skin-portrait-tint'] === '',
                moodOf: artMarks?.['data-fk-skin-portrait-mood'] === '' ? stateId => bubbleMoodBadge(stateId, boxMoodList, config, boxSpeaker)?.label : null }) : null,
            phoneLine ? (boxName ? h(stageViews.NamePlate, { key: boxName, name: boxName, mood: bubbleMoodBadge(boxLine.mood, boxMoodList, config, boxSpeaker)?.label, classic, film, ransom, voiceState: "", voiceError: null, onReplay: replay }) : null) :
            leaseInput ? (leaseInput.name ? h(stageViews.NamePlate, { key: 'input:' + leaseInput.name, name: leaseInput.name, tag: leaseInput.tag, classic, film, ransom, voiceState: "", voiceError: null, onReplay: replay }) : null) :
            name ? h(stageViews.NamePlate, { key: name, name, tag: leasing ? current.tag : undefined, parts: nameInitials && !film ? stageViews.nameParts(name, bubbleCharacter(config, current)) : null, latin: nameLatin && !film ? figureLatin(bubbleCharacter(config, current)) : null, mood: bubbleMoodBadge(current.mood, moodList, config, speaker)?.label, classic, film, ransom, voiceState: voiceBox === "control" || voiceBox === "notice" && voiceState === "error" ? voiceState : "", voiceError, onReplay: replay, onOpenVoice: openSpeakerVoice }) : null,
            transitioning ? h("div", { className: "fork-gal-transition-label" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageController.af41ca58", { p0: turns[turnIndex + 1] }) : ("你 · 第 " + turns[turnIndex + 1] + " 轮"))) : null,
            h("div", { ref: textRef, className: "fork-gal-text", "aria-live": phoneLine ? "off" : "polite", 'data-fk-open': openBlock ? "" : undefined, style: openBlock ? { "--fk-page-block": openBlock + "px" } : undefined },
                phoneLine && boxLine ? h(stageViews.Typewriter, { key: "held:" + boxPageKey, text: heldText, speed: reading.textSpeed, skin: activeSkin, instant: true, reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive }) : null,
                leaseInput ? h(stageViews.lease.Input, { key: stageViews.lease?.inputKey(leaseInput), input: leaseInput }) :
                current ? h(phoneLine ? "span" : React.Fragment, phoneLine ? { className: "fork-gal-phone-reader", "aria-hidden": true } : null, h(narrationLines ? stageViews.NarrationLines : stageViews.Typewriter, { key: sessionId + ":" + readTurn + ":" + page + ":" + card + (transitioning ? ":transition:" + inputCard : ""), text: shownText, marks: boxMarks, lines: narrationLines, speed: reading.textSpeed, skin: activeSkin, instant: typed || skipping, hold: handoff.holding || beatHeld || cgHeld, pending: current.pending && lastCard, movable,reducedMotion:reading.reducedMotion,photosensitive:reading.photosensitive,glyphFade:quality === "high",
                    visibleKey:sourceWidget.readingKey,onVisible:value=>sourceWidget.onVisible(Array.from(current.text).slice(0,subtitles.cards[card]?.start || 0).join('') + value.slice(Math.max(0,shownText.indexOf(subtitles.text)),Math.max(0,shownText.indexOf(subtitles.text))+subtitles.text.length)),
                    onReveal:ordinal=>performanceLayer.cue({cueId:'type',ordinal:[page,card,ordinal]}), onDone: () => setTyped(true) }))
                    : h("span", { className: "stage-waiting" }, streaming || leasing ? "……" : (globalThis.__dshTavernT?.("stageController.df16a795") ?? "还没有正文")),
                current && current.pending && !phoneLine ? h("span", { className: "fork-gal-typing", "aria-label": (globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成") }, h("i"), h("i"), h("i")) : null,
                current && !current.pending && !leaseInput ? h("span", { className: "fork-gal-next" + (activeSkin?.cursor ? " fork-skin-next" : "") + (typed && !atEnd ? "" : " is-waiting"), "aria-hidden": true }, activeSkin?.cursor ? h(stageViews.skinCursor.Cursor,{cursor:cueCursor,active:typed&&!atEnd,snap:runtime.cursor.mode==='history'||skipping}) : null) : null),
            h("div", { ref: setChoiceWaitSlot, className: "fork-gal-box-wait" }),
            props.choiceProps && props.choiceProps.useChat ? modClients.slot('page').map(part => h(part.value, { key: part.modId, useChat: props.choiceProps.useChat, nativeTurn: runtime.textIndex.get(turn)?.nativeTurn || 0, pageKey, sessionId, place: readerPlace, input: modInput() })) : null,
            h("div", { key: film ? "flash:" + pageKey : "meta", className: "fork-gal-meta" + (film ? " is-flash" : "") },
                h("span", null, pages.length ? (page + 1) + " / " + pages.length + (streaming ? "+" : "") : "")),
            menuFold ? null : h("div", { className: "fork-gal-controls", role: "toolbar", "aria-label": (globalThis.__dshTavernT?.("stageController.c9a16ea1") ?? "舞台控制"), "data-compact": narrow || undefined },
                boxControls.map(stdControl))),
        leasing && !readerPanel ? h(stageViews.lease.Hud, { lease: leaseView.lease, rows: leaseHudRows(), device, read: leaseView.read, standing: leaseActors ? leaseActors.length : 0,
            displayed: boxLine ? {lineId:boxLine.lineId, speaker:boxLine.kind === 'line' ? boxLine.name || null : null} : null }) : null,
        ...stageHuds.elements,
        h(stageViews.admission.Overlay, {phase:entryGate.phase, failure:entryGate.visible ? null : entryGate.failure, onExit:props.onExit,
            progress:loadProgress, nameOf, loader:entryLoader, entrance:entrance.overlay}),
        entrance.element,
        props.choiceProps && props.choiceProps.useChat ? modClients.slot('overlay').map(part => h(part.value, { key: part.modId, sessionId, useChat: props.choiceProps.useChat, running, place: readerPlace, following: presenting === 'live', device, rootRef, calm: reading.reducedMotion === true, safety: effectSafety,
            veiled: !entryGate.visible, input: modInput(), screen: playModBeat,
            replay: replaying && runtime.replay?.phase === 'play' ? runtime.cursor.visitId : historyRolls, nativeTurn: runtime.textIndex.get(turn)?.nativeTurn || 0,
            cardPage: stageViews.statusPanel ? cardPagePerformer : undefined,
            live: (presenting === 'live' || !!historyRolls) && !skipping && !film && !hidden && !modalOpen })) : null,
        pagePerform && pagePerform.sessionId === sessionId ? h(stageViews.statusPanel.Performance, { key: pagePerform.key, sessionId, pageId: pagePerform.pageId, skinPage: pagePerform.skinPage, cue: pagePerform.cue, calm: reading.reducedMotion === true, region: pagePerform.region, onEnd: pagePerform.end }) : null,
        !leasing && atEnd && (typed || openingOnly) && !hidden && props.Choices ? h(props.Choices, Object.assign({}, props.choiceProps, { key: sessionId + ":" + turn, sessionId, atEnd, hidden: awaiting || Boolean(sourceWidget.openKey), waitSlot: choiceWaitSlot, waitLines,
            onRegenerate: props.Regenerate && !openingOnly ? openRegenerate : undefined, regenerateDisabled: regenerateBlocked,
            withdrawnText: withdrawal && withdrawal.landed ? withdrawal.text : "",
            onSending: (text, how) => { setAuto(false); setWithdrawal(null); pickRef.current = { text: String(text || ""), offered: Boolean(how && how.offered) }; setWaiting({ turn, text: String(text || ""), seen: false }); },
            onSendFailed: () => setWaiting(null), onInputActivity: stageHuds.onInputActivity, fallbackRef: stageHuds.fallbackRef, roundAction })) : null,
        borrowEnded && leaseView.borrow.choices.length && typed && !hidden && stageViews.choices.BorrowChoices ? h(stageViews.choices.BorrowChoices, { key: leaseView.key, choices: leaseView.borrow.choices,
            pending: leaseView.borrow.pending, onPick: id => leaseView.borrow.choose(id) }) : null,
        leaseChoices && typed && !hidden && stageViews.choices.BorrowChoices ? h(stageViews.choices.BorrowChoices, { key: leaseView.key + ':' + leaseChoices.map(choice => choice.id).join(','), choices: leaseChoices,
            pending: leaseChoicePending, onPick: pickLeaseChoice, lease: true }) : null,
        galleryOpen ? h(stageViews.gallery.Gallery,{key:sessionId,sessionId,store:runtime.store,onClose:closeGallery,onExit:()=>{setGallery(false);props.onExit();}}) : null,
        pageOpen ? h(stageViews.statusPanel.Overlay, { key: sessionId + ":" + openPage, sessionId, pageId: openPage, label: openDeclared.label, shortcut: openDeclared.shortcut, config, source: runtime.source, size: openDeclared.size,
            closeControl: openDeclared.closeControl, covered: configOpen || galleryOpen || backlog, saved: cardPages.fresh !== true, entry: entryOpen, openingPage: pageList.find(declared => declared.opening === true)?.id || '', opening: openDeclared.opening === true, onClose: configOpen ? closeConfig : galleryOpen ? closeGallery : backlog ? closeBacklog : entryOpen ? leaveEntryPage : closeCardPage, onAction: cardPageAction, onStageReader:openStageReader }) : null,
        configOpen || configLeaving ? h(stageViews.configScreen.Screen, { sessionId, data: props.data, tests: mixTests, textSkin: shownSkin.current, skinHud: activeSkin?.hud?.reveal || "auto", skinPending: configSkin.pending === true, onClose: closeConfig, leaving: configLeaving }) : null,
        menuOpen ? h(stageViews.menu.Menu, menuProps(false)) : menuLeaving ? h(stageViews.menu.Menu, menuProps(true)) : null,
        !backlog && ClipStatus ? h(ClipStatus, { sessionId, hidden: hidden || film }) : null,
        backlog || backlogLeaving ? h(GalBacklog, { leaving: backlogLeaving, sessionId, config, lease: leasing, direction:leasing ? null : receivedDirection, readDirection:leasing ? null : args=>rpc('getStageDirection',args,sessionId), textIndex:leasing ? STAGE_LEASE_NO_ROUNDS : runtime.textIndex, voiceOf:descriptor => stageViews.speech.handle(sessionId,descriptor,config,descriptor.paragraphId), turn, pages, page, useChat: props.choiceProps && props.choiceProps.useChat, colorOf, avatarOf, nameOf, quote: classic && !film, onJump: pageOpen ? (...target) => { setOpenPage(null); jumpBack(...target); } : jumpBack, onClose: closeBacklog,
            looks: backlogLooks, sideOf: alias => figureLayout?.x && alias in figureLayout.x ? (figureLayout.x[alias] > 0.5 ? "right" : "left") : null,
            nameParts: nameInitials && !film ? (name, entry) => stageViews.nameParts(name, bubbleCharacter(config, entry)) : null }) : null,
        stageViews.toasts ? h(stageViews.toasts.Layer, { sessionId }) : null,
        title ? h(stageViews.Title, { key: title.nonce, title, timing: stageEffectResolve("title", effectTables.skin, effectTables.local), reducedMotion: reading.reducedMotion === true, onDone: endTitle }) : null);
    function entryDock(group) {
        const ctx = { sessionId, rpc, place, live: runtime.cursor.mode !== 'history' && !skipping, widgets: sourceWidget, film, cardPages: { pages: pageList, open: openCardPage, openId: openPage },
            turn, atEnd, busy: running, stopAuto: () => setAuto(false),
            openConfig: (tab, opener) => { stageViews.configScreen.select(tab); openConfig(opener); } };
        const list = stageEntries.list(group), node = entry => h("span", { key: entry.id, className: "fork-stage-entry", "data-stage-entry": entry.id,
            "data-attention": entryStates[entry.id]?.badge ? "" : undefined }, entry.render(ctx));
        const hudItems = list.filter(entry => entry.hud);
        return [hudItems.length ? h("span", { key: "hud-line", className: "fork-gal-hud-line" }, hudItems.map(node)) : null, ...list.filter(entry => !entry.hud).map(node)];
    }
    function menuFoldButton() {
        const kind = leaseFull && narrow ? "orb" : menuFold;
        return h("button", { key: "menu-fold", type: "button", className: "fork-gal-menu-fold", "data-kind": kind, "data-action": "menu", title: (globalThis.__dshTavernT?.("common.ba067d31") ?? "菜单（Esc）"), "aria-label": (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), "aria-haspopup": "menu", "aria-expanded": menuOpen,
            onClick: event => { event.stopPropagation(); openMenu(false); } },
            kind === "orb" ? h(Icon, { name: "menu", size: 20 }) : [h("i", { key: "arrow", className: "fork-gal-menu-fold-arrow", "aria-hidden": true }), h("span", { key: "label" }, (globalThis.__dshTavernT?.("common.70824562") ?? "菜单"))]);
    }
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
        const glyph = () => h("img", { key: "icon", className: "fork-gal-control-icon", src: active && art.on || art.image, alt: "", "aria-hidden": true, draggable: false });
        const body = art.button;
        if (!body) return glyph();
        const drawn = (set, isNarrow) => {
            const [x, y, w, hh] = set.glyph;
            return h("span", { key: isNarrow ? "narrow" : "wide", className: "fork-gal-control-art" + (isNarrow ? " is-narrow" : ""), "aria-hidden": true, "data-hover": set.hover ? "" : undefined, "data-disabled": set.disabled ? "" : undefined,
                style: { "--qm-aspect": set.aspect, "--qm-gx": x, "--qm-gy": y, "--qm-gw": w, "--qm-gh": hh } },
                h("img", { key: "body", className: "fork-gal-control-body", src: disabled && set.disabled || active && set.on || set.normal, alt: "", draggable: false }),
                set.hover && !disabled ? h("img", { key: "hover", className: "fork-gal-control-body is-hover", src: active && set.on || set.hover, alt: "", draggable: false }) : null,
                glyph());
        };
        return body.narrow ? [drawn(body, false), drawn(body.narrow, true)] : drawn(body, false);
    }
    function refocusStage(event, always) {
        const root = rootRef.current;
        if ((always || event && event.detail > 0) && root && typeof root.focus === "function") root.focus({ preventScroll: true });
    }
}

const GAL_NO_PHONE_CALL = Object.freeze({ subscribe: () => () => {}, stage: () => '' });
function galCallVoice(call) {
    const state = call?.get?.(), voice = state?.voice;
    if (!voice || voice.state === 'loading' && state.status !== 'thinking') return '';
    return JSON.stringify({key:['phone-call', voice.turn], state:voice.state, failed:voice.failed === true});
}
function galVoiceView(player, voice) {
    const now = player.get(), audio = now?.audio;
    return JSON.stringify([now?.owner ?? null, now?.id ?? null, Boolean(now?.loading), Boolean(audio), Boolean(audio?.paused), now?.error ?? null, voice ? player.getError(voice) ?? null : null, !!voice && player.hasEnded(voice)]);
}
const GAL_AWAITING_WRITING = (globalThis.__dshTavernT?.("stageController.2addf3f5") ?? "正在书写下一幕");
function galAwaitingText(activity) {
    if (activity?.role === 'settlement' && (activity.busy || ['pending', 'running'].includes(activity.phase))) {
        return (globalThis.__dshTavernT?.("stageController.bc3f4b16") ?? "正在等待上一轮后台结算，完成后开始正文");
    }
    return GAL_AWAITING_WRITING;
}
function galSkinSfx(cue, palette) {
    const sfx = typeof forkUiSfx === "object" && forkUiSfx ? forkUiSfx : null;
    if (cue) return void sfx?.play?.(cue);
    sfx?.useSkin?.(palette || null);
    return () => sfx?.useSkin?.(null);
}

return {Stage:GalStage,useLease:useStageLease,dispose(){if(closed)return;closed=true;clean([...cleanups].reverse().concat([...timers.values()], [...foregroundTimers].map(id=>()=>forkForeground.clearTimeout(id)),()=>{timers.clear();foregroundTimers.clear();}));}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageController};
