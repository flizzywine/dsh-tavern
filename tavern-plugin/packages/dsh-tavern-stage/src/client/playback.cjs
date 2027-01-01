// Display-owned reading clocks. Session state stays authoritative; this scope only schedules actions.
function createStagePlayback({React,clock,player,subtitles:subtitlesApi,timing,handoffDelay,now=()=>Date.now(),historySettleMs=1000}) {
let disposed=false;
const scopes=new Set();
const STAGE_HISTORY_SETTLE_MS=historySettleMs,GAL_SKIP_PAGE_MS=150;
function schedule(callback,ms,repeating){
    if(disposed)return ()=>{};
    let active=true;
    const cancel=()=>{if(!active)return;active=false;scopes.delete(cancel);if(repeating)clock.clearInterval(id);else clock.clearTimeout(id);};
    const run=()=>{if(!active||disposed)return;if(!repeating){active=false;scopes.delete(cancel);}callback();};
    const id=repeating?clock.setInterval(run,ms):clock.setTimeout(run,ms);
    scopes.add(cancel);return cancel;
}
const timeout=(callback,ms)=>schedule(callback,ms,false),interval=(callback,ms)=>schedule(callback,ms,true);
function subscribeAudio(listener){
    if(disposed)return ()=>{};
    const stop=clock.subscribeAudio(()=>{if(!disposed)listener();});let active=true;
    const release=()=>{if(!active)return;active=false;scopes.delete(release);stop();};
    scopes.add(release);return release;
}
function useEffect(setup,deps){React.useEffect(()=>disposed?undefined:setup(),deps);}
function usePlayback(frame,{advance,finishSkip,finishTyping}){
    const {sessionId,runtime,reading,auto,skipping,hidden,overlay,typed,current,atEnd,awaiting,sceneHolding,line,performance}=frame;
    const {turn,page,card,inputCard,transitioning,subtitles,inputSubtitles,lastCard,voice,audioBusy,voiceEnded,heldMs,film,pageCount,rollPlace}=line;
    const dialogueHeld=performance.dialogueHeld,presentationBusy=performance.busy;
    const pages={length:pageCount};
    // a history page the reader settles on plays its own
    // one-shots (the runtime's HISTORY_DWELL: projection only, no write, no consumption) - shortly after a jump or a single
    // page turn, and only 1 s after the last turn while paging continuously. A page left earlier plays nothing; what plays is cut with its page. Overlays (the text-only 履历 included),
    // skip and a restored page (still) never play.
    const replayableKinds = performance.replayable;
    const dwellPageKey = runtime.cursor.anchor ? JSON.stringify([sessionId,runtime.cursor.visitId, runtime.cursor.anchor.paragraphId, runtime.cursor.anchor.offset]) : '';
    const pageTurned = React.useRef({key: '', at: 0, rapid: false});
    React.useLayoutEffect(() => {
        if (!dwellPageKey || pageTurned.current.key === dwellPageKey) return;
        const at = now();
        pageTurned.current = {key: dwellPageKey, at, rapid: at - pageTurned.current.at < STAGE_HISTORY_SETTLE_MS};
    }, [dwellPageKey]);
    const dwellBlocked = runtime.cursor.mode !== 'history' || runtime.cursor.still || !!runtime.cursor.dwell || !replayableKinds ||
        skipping || overlay || hidden;
    useEffect(() => {
        if (dwellBlocked) return;
        // A landing waits a moment for the closing overlay and the page's projection; continuous paging waits the full dwell.
        const {visitId, anchor} = runtime.cursor, turned = pageTurned.current;
        const delay = Math.max(0, turned.at + (turned.rapid ? STAGE_HISTORY_SETTLE_MS : 250) - now());
        return timeout(() => runtime.store.dispatch({type: 'HISTORY_DWELL', visitId, anchor, kinds: replayableKinds}), delay);
    }, [dwellPageKey, dwellBlocked, runtime.store, replayableKinds]);
    // The round's rolls are thrown again when the settled history page is where they show (core.dice.roll replays): its
    // first page, or a page where a roll called for partway through a reply may be (rollPlace: a paragraph's first page or the
    // round's last; the mod throws the rolls whose place is there).
    const historyRolls = runtime.cursor.dwell?.kinds.includes('core.dice.roll') && runtime.text.pages[0] && runtime.cursor.anchor &&
        (rollPlace || runtime.text.pages[0].anchor.paragraphId === runtime.cursor.anchor.paragraphId && runtime.cursor.anchor.offset === 0) ? 'history:' + dwellPageKey : null;
    // auto and skip wait for this paragraph's director prefix and say so; manual paging stays immediate.
    const awaitingDirection = runtime.indicators.awaitingDirection;
    // a voiced page's voice still waits a moment for its direction: auto starts the page's dwell from its voice, not before.
    const awaitingVoice = runtime.indicators.awaitingVoiceDirection;
    // Intermediate voiced cards follow the paragraph audio clock, not a new playback lease.
    const autoDeadline=React.useRef(null),phone=frame.sourceWidget?.phoneReading;
    // auto waits while DSH Tavern is not in front - a voiced line is held by its paused
    // audio; a silent page keeps the rest of its wait for the return.
    const audible = React.useSyncExternalStore(subscribeAudio, clock.isAudible);
    useEffect(function () {
        if (!auto || skipping || hidden || overlay || !typed || !current || current.pending) {autoDeadline.current=null;return;}
        if (atEnd || awaitingDirection) return;
        if (awaitingVoice) {autoDeadline.current=null;return;}
        if (!audible) { if (autoDeadline.current && autoDeadline.current.left === undefined) autoDeadline.current.left = autoDeadline.current.at - now(); return; }
        if (autoDeadline.current?.left !== undefined) { autoDeadline.current.at = now() + autoDeadline.current.left; delete autoDeadline.current.left; }
        const holds=[...performance.holds,{pending:performance.blocking || dialogueHeld}];
        if (!lastCard && voice && audioBusy) {
            if(timing.remaining(0,holds)===Infinity)return;
            return interval(function () {
                const now = player.get();
                const audio = now && now.owner === voice.owner && now.id === voice.id && now.audio;
                const target = audio && subtitlesApi.voiceTime(subtitles.cards, card, audio.duration);
                if (audio && !audio.paused && target !== null && audio.currentTime >= target) advance();
            }, 80);
        }
        if (audioBusy || phone && !phone.ready) {autoDeadline.current=null;return;}
        // Only a finished clip earns the post-voice wait. A binding or failed lease is not playback.
        const voiced=voiceEnded && lastCard, text=transitioning ? inputSubtitles.text : subtitles.text;
        const key=JSON.stringify([sessionId,turn,page,card,inputCard,text,voiced,reading.autoWait,reading.autoSpeed,phone?.id,phone?.text]);
        if(autoDeadline.current?.key!==key){
            const delay=timing.delay(reading.autoWait,reading.autoSpeed,voiced,text);
            autoDeadline.current={key,at:now()+(voiced ? handoffDelay(delay,heldMs) : delay)};
        }
        const remaining=timing.remaining(autoDeadline.current.at-now(),holds);
        if(remaining===Infinity)return;
        return timeout(() => advance(), remaining);
    }, [sessionId, auto, skipping, hidden, overlay, typed, turn, transitioning, page, card, inputCard, inputSubtitles.text, film, subtitles.text, lastCard, audioBusy, voiceEnded, current && current.text, current?.pending, awaiting, reading.autoWait, reading.autoSpeed, atEnd, sceneHolding, presentationBusy, dialogueHeld, awaitingDirection, awaitingVoice, audible, performance.holdKey]);
    // skip turns a page every GAL_SKIP_PAGE_MS and never waits for a performance (a
    // text card, title or anything still sounding is cut by the next turn); staging snaps and nothing sounds. Only data
    // holds it: a streaming page's text and a paragraph's director prefix. Input, the round's end, its choices or
    // toggling skip off stop it.
    useEffect(function () {
        if (!skipping || awaiting || sceneHolding) return;
        if (atEnd) { finishSkip(); return; }
        // like AUTO, skip does not turn pages while DSH Tavern is not in front; it resumes on return.
        if (!audible) return;
        if (overlay || (current && current.pending) || awaitingDirection) return;
        return timeout(() => {
            advance(); finishTyping();
        }, GAL_SKIP_PAGE_MS);
    }, [sessionId, skipping, turn, transitioning, page, card, inputCard, subtitles.text, pages.length, current && current.pending, overlay, awaiting, atEnd, sceneHolding, awaitingDirection, audible]);
    return historyRolls;
}
return {usePlayback,dispose(){
    if(disposed)return;disposed=true;const errors=[];
    for(const cancel of [...scopes])try{cancel();}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,'Stage playback clock cleanup failed');
}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStagePlayback};
