// session-owned inputs and continuous read-only direction observation.
// D supplies resource effects; F switches the UI. No second player runs here.
// @include-protocol performance-state.cjs
// @include-protocol performance-timeline.cjs
// @include mod-projection.cjs
// @include source-beat.cjs
// @include stage-runtime.cjs
// @include stage-page-index.cjs
// @include-protocol stage-skin-read.cjs

// Temporary read delegates for controls that have not yet moved into the plugin.
function useStageSelector(...args) { return stageViews.runtimeUi.useSelector(...args); }
const stageResourceAuthority = source => JSON.stringify([source.sessionId,source.authorityEpoch]);
const stageSessions = {
    get owner(){return stageViews?.sessions.owner || null;},
    get resourceOwner(){return stageViews?.sessions.resourceOwner || null;},
    get:id=>stageViews?.sessions.get(id) || null
};
function stageSessionInputs(ctx, signals){
    return {
        native:{sessions:ctx.sessions,selectedSessionId:()=>tavernMainSessionId(ctx.sessions),
            resolveChat:binding=>resolveConversationChatBinding(ctx.get('uiConversation')||ctx.get('conversation'),binding),
            views:liveTavernView,viewPaths:['chatId','mode','card','replyProjections','regeneratedDshTurns','suppressedDshTurns','latestAssistantTurn','historyWindow','foregroundError','failedTailTurn','streamingStoryTurn'].map(key=>[key]).concat([['tavernHelper','lifecycleRevision']]),
            readOlderHistory:(id,from)=>requestOlderHistory(id,from),
            coordination:tavernCoordination,settings:bubbleStore,storyTurn:tavernStoryTurnForDshTurn,projectionForTurn:tavernProjectionForTurn,superseded:galIsSuperseded},
        io:{presentation:args=>rpc('getAssetPackPresentation',args,args.sessionId),direction:args=>rpc('getStageDirection',args,args.sessionId),body:args=>rpc('getRoundBody',args,args.sessionId),
            probe:(method,args,signal)=>rpc(method,args,args.sessionId,{signal}),
            watch:(source,wake)=>{
                const stops=[];
                try{for(const kind of ['stage-direction','tavern-state'])stops.push(signals.subscribe(source.sessionId,kind,wake,wake,wake));}
                catch(error){for(const stop of stops)try{stop();}catch(_){}throw error;}
                return ()=>{const errors=[];for(const stop of stops)try{stop();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Stage signals cleanup failed');};
            }},
        // The resource owner and image decoding come from the stage client (entry.js, resources.cjs).
        assets:{service:()=>packTransport?.service},
        dialogue:{character:bubbleCharacter,media:bubbleMediaDescriptor,moods:bubbleMoodList},
        preferences:{get:()=>({reading:stageReading.get(),film:stageFilm.get(),audio:forkStageAudio.get()}),
            subscribe(listener){const stops=[stageReading,stageFilm,forkStageAudio].map(source=>source.subscribe(listener));return ()=>{const errors=[];for(const stop of stops)try{stop();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Stage preferences cleanup failed');};}},
        text:{pageCards:stagePageCards,paginate:stageBlockPages},
        observation:{packs:{subscribe:listener=>{packListeners.add(listener);return ()=>packListeners.delete(listener);},runtimeChanged:listener=>vendorRuntimeChanged(listener)},portraits:avatarCache,media:{background:bgManual}}
    };
}

// Workbench pages can request the same optional client independently of any open card.
let stageClientHold = null, stageClientLoader = null, stagePluginNavigation = null;
const galStageHold = () => stageClientHold?.() || (() => {});
const stageClientProblem = {
    subscribe: listener => stageClientLoader ? stageClientLoader.status.subscribe(listener) : () => {},
    get: () => stageClientLoader?.status.getSnapshot() ?? null
};
// The stage was taken away from a session it was showing (stage views.cjs): the play event says why, in the order the causes
// can be told apart. 'settings_off' is the host's answer that the card's stage is off, whoever or whatever made it say so.
const STAGE_SETTINGS_LOST = {FORBIDDEN: 'revoked', CONSUMER_UNAVAILABLE: 'assets_unavailable', ASSET_LIBRARY_UNAVAILABLE: 'assets_unavailable'};
function reportStageExit(sessionId, threw) {
    // Dropping the last demand lowers availability before React unmounts the old chat.
    if (!threw && stageClientLoader?.tracks?.(sessionId) === false) return;
    const away = stageClientProblem.get() || stageWantedOf(liveTavernView.getSnapshot(sessionId)) && !stageClientLoader?.availability.getSnapshot();
    const reason = threw ? 'render_error' : STAGE_SETTINGS_LOST[bubbleStore.lostTo(sessionId)] || (away ? 'service_unavailable' : 'settings_off');
    tavernPlayEvents.emit('stage_exit', sessionId, {reason});
}
// What a page that needs the stage client shows until the client is bound (舞台设置, 舞台素材, 舞台引擎): the wait, or why the
// client is not coming in plain words with the way to fix it. Every such page holds the client itself (galStageHold), so
// switching tabs or restarting never leaves one without its view.
function StageClientWait({shape = 'rows', count, label = (globalThis.__dshTavernT?.("stageSessionBinding.c40925c4") ?? "正在加载舞台…")}) {
    const h = React.createElement;
    const problem = React.useSyncExternalStore(stageClientProblem.subscribe, stageClientProblem.get, stageClientProblem.get);
    if (!problem) return h(PanelLoading, {shape, count, label});
    // The host's 插件 panel opens the stage package's page, where it is enabled (pluginNavigation, the plugin manager's).
    const enable = stagePluginNavigation && (() => stagePluginNavigation.openBundle('dsh-tavern-stage'));
    const [text, action, onAction] = problem.kind === 'off'
        ? [enable ? (globalThis.__dshTavernT?.("stageSessionBinding.2a30ca36") ?? "舞台插件没有启用") : (globalThis.__dshTavernT?.("stageSessionBinding.9b5415d0") ?? "舞台插件没有启用，请在左侧「插件」里启用 dsh-tavern-stage"), enable ? (globalThis.__dshTavernT?.("stageSessionBinding.18c8027a") ?? "去启用") : null, enable]
        : problem.kind === 'failed'
            ? [(globalThis.__dshTavernT?.("stageSessionBinding.35327b37") ?? "舞台没能启动，重启酒馆后再试"), null, null]
            : [(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageSessionBinding.8a74f26d", { p0: problem.message }) : ('舞台没能加载：' + problem.message)), (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"), () => stageClientLoader?.retry()];
    return h('div', {role: 'alert', className: 'ap-ui dsh-stage-client-problem'}, h(packUi.HintLine, {text, action: action || undefined, onAction: onAction || undefined}));
}

function installStageFrontend(ctx, signals, registrations) {
    const report = error => tavernErrorHub.report((globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台"), error);
    const loader = createStageClientLoader({
        sessions: ctx.sessions, views: liveTavernView,
        runtime: {
            read: ({workbench}) => rpc(workbench ? 'prepareStageWorkbench' : 'getStageRuntimeStatus', {}),
            subscribe: (changed, wake, reconnect) => signals.subscribe('plugin:dsh-tavern-stage', 'plugin-lifecycle', changed, wake, reconnect)
        },
        // WebKit remembers failed imports in this document. A fragment changes only the module key, not the HTTP request.
        load: attempt => import('/api/dsh-tavern/client-assets/stage-client.mjs' + (attempt ? '#retry-' + attempt : '')),
        install: plugin => ctx.plugin(plugin),
        report
    });
    ctx.provide('tavernStageFrontend', Object.freeze({availability: loader.availability, registrations, report,
        sessionInputs: () => stageSessionInputs(ctx, signals), stageLeases: tavernStageLeases}));
    ctx.effect(() => {
        stageClientHold = loader.hold;
        stageClientLoader = loader;
        return () => { if (stageClientLoader === loader) { stageClientHold = null; stageClientLoader = null; } };
    }, 'dsh-tavern: stage client hold');
    ctx.effect(loader.start, 'dsh-tavern: stage client loader');
    ctx.inject(['pluginNavigation'], child => {
        child.effect(() => {
            const navigation = child.get('pluginNavigation');
            stagePluginNavigation = navigation;
            return () => { if (stagePluginNavigation === navigation) stagePluginNavigation = null; };
        }, 'dsh-tavern: stage plugin navigation');
    });
}
