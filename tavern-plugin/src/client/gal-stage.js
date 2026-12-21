// galgame stage view.
// A presentation of the same reply the chat view shows: it never writes story, variables
// or prompts. The session runtime owns text, observation and accepted presentation.
// The chat view can stay frozen or unmounted; backlog reads the same session index.

// @include-domain stage-narration.cjs
// @include stage-offstage.cjs
// @include-protocol stage-pacing.cjs
// @include-protocol stage-soundscape.cjs
// @include gal-history.js
// @include-protocol stage-video.cjs
// @include mod-options.js

// @include gal-stage-helpers.cjs
// @include gal-stage-active.cjs

// Machine preference: film mode (letterbox + subtitles instead of the dialogue box), off by default.
const stageFilm = (function () {
    const KEY = "fork-stage-film";
    const listeners = new Set();
    function get() { try { return localStorage.getItem(KEY) === "on"; } catch (_) { return false; } }
    return {
        get,
        set(value) { try { localStorage.setItem(KEY, value ? "on" : "off"); } catch (_) {} listeners.forEach(fn => fn()); },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
    };
})();

// Machine preference: reading pace (Config → 文字). textSpeed = milliseconds per typed character (0 = the whole
// line at once); autoWait = the auto mode's pause after a line's voice ends. A silent page waits its reading
// time (galAutoHold) shifted by the same amount. autoSpeed scales both waits;
// the 1.3x default shortens idle dwell without speeding up or cutting off speech.
// textScale: { skinId: percent } (CONFIG 文字大小): the stage text at that percent of the skin's own size;
// a skin without an entry is at 100%.
// hudReveal: CONFIG 顶栏按钮 (PROPOSAL §二) - 'auto' | 'always' over the skin's hud.reveal; null = the skin's choice.
// The auto waits and a silent page's reading time (galAutoHold) are stage-auto-timing.cjs, shared with clip exports.
// @include stage-auto-timing.cjs
// @include stage-performance-kinds.cjs
const STAGE_READING_DEFAULTS = { textSpeed: 28, autoWait: STAGE_AUTO.wait, autoSpeed: STAGE_AUTO.speed, frameCap: null, reducedMotion:false, photosensitive:true, skipTitlePage:false, textScale:{}, hudReveal:null };
const STAGE_READING_LIMITS = { textSpeed: [0, 80, 2], autoWait: [0, 3000, 100], autoSpeed: [0.5, 3, 0.1] }; // [min, max, step]
const STAGE_TEXT_SCALE = [70, 130, 5]; // [min, max, step] percent of the skin's own size
function stageTextScaleMap(map) {
    const [min, max, step] = STAGE_TEXT_SCALE, out = {};
    for (const [skin, value] of Object.entries(map)) {
        const percent = Math.max(min, Math.min(max, Math.round(Number(value) / step) * step));
        if (Number.isFinite(percent) && percent !== 100) out[skin] = percent;
    }
    return out;
}
// The current skin's percent (no entry = 100%); the stage root carries it as --fk-text-scale and the pager re-fits.
function stageTextScaleOf(reading, skin) { return reading.textScale[skin] || 100; }
function stageReadingPrefs(saved) {
    const out = { ...STAGE_READING_DEFAULTS };
    if (!saved || typeof saved !== "object") return out;
    // frameCap null = not chosen: the device's own cap (galFrameRate: 30 on a handheld phone, else 60). Records before v 2
    // stored the old default 60 whether chosen or not, so that 60 is read as not chosen (once; the next write is v 2).
    if ([0, 30, 60, 120].includes(saved.frameCap) && (saved.v === 2 || saved.frameCap !== 60)) out.frameCap = saved.frameCap;
    for (const key of ['reducedMotion','photosensitive','skipTitlePage']) if (typeof saved[key] === 'boolean') out[key]=saved[key];
    if (saved.hudReveal === 'auto' || saved.hudReveal === 'always') out.hudReveal = saved.hudReveal;
    if (saved.textScale && typeof saved.textScale === 'object') out.textScale = stageTextScaleMap(saved.textScale);
    for (const key of Object.keys(STAGE_READING_LIMITS)) {
        const [min, max, step] = STAGE_READING_LIMITS[key], value = Number(saved[key]);
        if (saved[key] !== null && saved[key] !== "" && Number.isFinite(value)) out[key] = Math.max(min, Math.min(max, Number((Math.round(value / step) * step).toFixed(3))));
    }
    return out;
}

// skip (SKIP control or held Ctrl) turns a page every 150 ms, each painted fully before the
// next: 9 frames at 60 Hz (5 at a 30 fps cap), long enough to see each page and its snapped staging as a distinct
// frame, short enough for a 40-page round in about 6 s. It never waits for a performance: only a
// paragraph whose director prefix has not arrived holds it (data, not a performance). What it still shows is
// stageSkipShows (stage-runtime.cjs).
// The reader's auto wait on a page (stage-auto-timing.cjs stageAutoDelay) from a saved or partial reading preference.
function galAutoDelay(reading, voiced, text) {
    const wait = reading && Number.isFinite(reading.autoWait) ? reading.autoWait : STAGE_READING_DEFAULTS.autoWait;
    return stageAutoDelay(wait, stageReadingPrefs(reading).autoSpeed, voiced, text);
}
/* 2026-12-21：应用内开关与系统「减弱动效」两个源合成到同一个属性。
   全仓的减少动态规则都只认 :root[data-dsh-motion="reduced"]（2026-12-04 的单一
   事实源迁移），但这个属性此前**只**由应用内开关写——系统偏好开着、应用内没开
   时，动画照旧全跑（各 CSS 里的媒体查询在同一次迁移里被清掉了，于是系统偏好
   一度无人认领）。合成之后仍然是单一事实源，只是多了一个输入：应用内开关开着
   或系统偏好开着，任一成立即为 reduced。 */
function osPrefersReducedMotion() {
    if (typeof matchMedia !== "function") return false;
    try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (_) { return false; }
}
function syncDshMotionAttribute(reduced) {
    if (typeof document === "undefined" || !document.documentElement) return;
    if (reduced || osPrefersReducedMotion()) document.documentElement.setAttribute("data-dsh-motion", "reduced");
    else document.documentElement.removeAttribute("data-dsh-motion");
}
const stageReading = (function () {
    const KEY = "fork-stage-reading";
    const listeners = new Set();
    let cached = null;
    function read() {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) {}
        return stageReadingPrefs(saved);
    }
    function get() {
        if (!cached) { cached = read(); syncDshMotionAttribute(cached.reducedMotion === true); }
        return cached;
    }
    function set(patch) {
        cached = stageReadingPrefs({ ...get(), ...patch, v: 2 });
        try { localStorage.setItem(KEY, JSON.stringify({ ...cached, v: 2 })); } catch (_) {}
        syncDshMotionAttribute(cached.reducedMotion === true);
        listeners.forEach(fn => fn());
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("storage", event => {
            if (event && event.key !== KEY) return;
            cached = read();
            syncDshMotionAttribute(cached.reducedMotion === true);
            listeners.forEach(fn => fn());
        });
    }
    if (typeof matchMedia === "function") {
        try {
            const query = matchMedia("(prefers-reduced-motion: reduce)");
            if (query && typeof query.addEventListener === "function") {
                // 系统偏好是运行时会变的（用户在系统设置里改了），属性要跟着走。
                query.addEventListener("change", () => { syncDshMotionAttribute(cached?.reducedMotion === true); });
            }
        } catch (_) {}
    }
    if (typeof document !== "undefined" && document.documentElement) get();
    return {
        get,
        set,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
    };
})();
function dshReducedMotion() {
    if (typeof document !== "undefined" && document.documentElement && document.documentElement.getAttribute("data-dsh-motion") === "reduced") return true;
    return stageReading.get().reducedMotion === true;
}
if (typeof window !== "undefined") {
    window.__dshTavernMotion = Object.freeze({
        isReduced: dshReducedMotion,
        setReduced(value) { stageReading.set({ reducedMotion: Boolean(value) }); },
        subscribe(fn) { return stageReading.subscribe(() => fn(dshReducedMotion())); }
    });
}
function useStageReading() { return React.useSyncExternalStore(stageReading.subscribe, stageReading.get); }

function GalHudLabels(props) {
    return stageViews ? React.createElement(stageViews.HudLabels, props) : null;
}

// Stable slots render only the optional plugin's current view implementation.
let stageViews = null;
// The session slash executor for card page frames (the one message frames use), made once the app context exists.
let stageCardPageSlashExecutor = null;
function stageCardPageSlash() {
    return stageCardPageSlashExecutor || (stageCardPageSlashExecutor = createTavernFrameSlashExecutor(tavernUiExtensions.service.ctx));
}
function GalStageHost(props) {
    const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    return enabled && stageViews ? React.createElement(stageViews.Host, props) : null;
}
function GalStageToggle(props) {
    const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    return enabled && stageViews ? React.createElement(stageViews.Toggle, props) : null;
}
// The card's standard fields the opening panel shows: its name, its cover (the card image; the panel drops a cover that
// fails to load, i.e. a card without one) and its creator notes. One stable object per change, so the panel re-renders only when one of them does.
const GAL_OPENING_CARD_PATHS = [['card', 'path'], ['card', 'name'], ['card', 'creator_notes']];
function useGalOpeningCard(sessionId) {
    const subscribe = React.useCallback(notify => sessionId ? liveTavernView.subscribe(sessionId, notify, GAL_OPENING_CARD_PATHS) : () => {}, [sessionId]);
    const read = React.useCallback(() => {
        const view = sessionId ? liveTavernView.getSnapshot(sessionId)?.view : null;
        return [String(view?.card?.name || ''), (view?.card?.path ? tavernCardImageUrl(String(view.card.path)) : ''), String(view?.card?.creator_notes || '')].join('\u0000');
    }, [sessionId]);
    const key = React.useSyncExternalStore(subscribe, read, read);
    return React.useMemo(() => { const [name, cover, notes] = key.split('\u0000'); return {name, cover, notes}; }, [key]);
}
function GalStageOpeningMarkdown(props) { return React.createElement(TavernColoredMarkdown, { text: props.text }); }
// The opening floor: its greeting (children) in the card's opening panel when the card is played on the stage (stage
// views.cjs OpeningEntry); without the stage, the greeting as it is.
function GalStageOpeningEntry(props) {
    const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    const card = useGalOpeningCard(props.sessionId);
    return enabled && stageViews?.OpeningEntry ? React.createElement(stageViews.OpeningEntry, { sessionId: props.sessionId, card }, props.children) : React.createElement(React.Fragment, null, props.children);
}
function bindStageViews(createViews) {
    if (stageViews) throw new Error('Stage views already mounted');
    const views = createViews({React, ReactDOM, window, document, navigation:stageNavigation,
        speech:{player:voicePlayer,available:stageVoicingAvailable,subscribe:subscribeStageVoicing,speechInput:segmentSpeechInput,character:bubbleCharacter,language:characterVoiceLanguage,open:(id,args)=>rpc('openAssetPackVoice',args,id)},
        transcriptOutfits:{rpc,signals:tavernSessionSignals},
        // what every stage feature (a mod's client/stage.cjs, features.cjs) may use: the host's RPC for its own requests
        features:{rpc},
        sourceWidgets:{storage:(()=>{try{return localStorage;}catch{return null;}})(),foreground:forkForeground,rpc,signals:tavernSessionSignals,characters:{character:bubbleCharacter,mood:bubbleMood,moods:bubbleMoodList,actor:stageActorCharacter,face:bubbleCardFace},avatarCache,phoneProtocol:tavernModClients.slot('source')[0]?.value.protocol,figureResolution,playerErrorText,fetch,createImageBitmap,useModOptions,
            sandbox:{stopSfx:()=>stageWidgetMediaOwner?.stopSfx(),scroll:(id,...args)=>stageWidgetScrollTargets.get(id)?.wheel(...args),theme:root=>stageWidgetThemeOwners.get(root)}},
        modSurface:{timing:{validate:validateStagePerformanceTiming,overlaps:stagePerformanceRegionsOverlap},readItems:(id,turn)=>rpc('getStageItems',{turn},id)},
        performanceSurface:{fonts:tavernFonts,resolution:galResolution,subscribeResolution:galResolutionSubscribe,policy:{stageFlashAt,stageFlashDark,stageFlashGate,stageFlashSafe,stageSafety,stageEffectHex,stageEffectRgb}},
        textIndex:{pageCards:stagePageCards},
        playbackTiming:{delay:stageAutoDelay,remaining:stageAutoRemaining},
        performances:{read:id=>rpc('getStagePerformanceKinds',{},id),registry:createStagePerformanceRegistry,core:STAGE_PERFORMANCE_CORE},
        directorCommands,
        resourceDependencies:{createPerformanceTimeline,performanceSustained,packFigureStill},
        runtimeProtocol:{performanceStateKernel:{performanceSustained,reducePerformanceEvent},modProjectionKernel:{modPerformanceLedgerKey},phoneBeatKernel:{phoneModAutoVoiceAllowed:stageAutoVoiceAllowed},
            performanceKindsKernel:{stagePerformanceKindOf,stagePerformanceBlocks,stagePerformancePhaseBlocks,STAGE_PERFORMANCE_CORE}},
        entrance:{reading:stageReading,safety:stageSafety,flashGate:stageFlashGate},
        entranceMedia:{getService:()=>packTransport.service,fetch,AbortController},
        skinPresentation:{fonts:tavernFonts,appearance:stageSkinAppearance,forDevice:stageSkinForDevice},
        skinResources:{setTimeout,clearTimeout,classic:BUILTIN_STAGE_SKINS.classic},
        skinContract:{stageSkinImageOf,stageSkinSliceEdges,stageSkinScreenFiles,stageSkinPortraitOrder,skinContrast},
        skinReadableInk:forkSurfaces.readableInk,
        useBubbles, Icon, Markdown:GalStageOpeningMarkdown,
        controller:{useLiveView:useLiveTavernView,storyTurn:tavernStoryTurnForDshTurn,useCoordination:useTavernCoordination,rpc,phoneCall:()=>typeof phoneModCall==='object'?phoneModCall:null,
            optimisticRegen:{
                subscribe:listener=>typeof tavernOptimisticStoryTransitions!=='undefined'&&tavernOptimisticStoryTransitions?tavernOptimisticStoryTransitions.subscribe(listener):()=>{},
                get:id=>typeof tavernOptimisticStoryTransitions!=='undefined'&&tavernOptimisticStoryTransitions?tavernOptimisticStoryTransitions.getSnapshot(id).regenPhase:null
            },
            dialogue:{color:bubbleColor,displayName:bubbleDisplayName,moodBadge:bubbleMoodBadge,moods:bubbleMoodList,actor:stageActorCharacter},figures:{layers:createPackSceneLayers,performance:packPerformanceScene,render:packFigureRenderInputs,reactions:packFigureReactions,still:packStillMedia},
            modClients:tavernModClients,narration:stageNarrationPresentation,offstage:stageOffstage,skinFigures:stageSkinFigures,phoneBeat:stageSourceBeat,playEvents:tavernPlayEvents,
            // 场景生图 pictures of the round on screen (stage-scene-images.js): the CG insert pages and the 「正在生成 CG…」 notice.
            pictures:{use:useStagePictures}},
        // Clip export (clip-export.cjs) lives in the stage package; these are the core names it uses.
        clipExport:{rpc,Icon,Spinner,EmptyState,overlayEscape,useOverlay,InlineField},
        // 舞台借用 (lease-hud.cjs): a card's popovers (useLayer) and the figure suggestion list join the one popup stack.
        leaseHud:{useOverlay},
        controllerLegacy:{film:stageFilm,background:useBgManualScene,widgetTheme:useWidgetTheme,entryContext:stageEntryContextType,entryStore:createStageEntryStore},
        // 设置 › 舞台 (stage global-settings.js): the page's core rows and controls (modules/global-settings.js).
        globalSettings:stageGlobalSettingsOptions,
        // 素材库 / 舞台 tab pages (stage asset-pack-{gen,card,engine}-ui.js, mod-manager.js): the core asset-pack closure's names in, its stage names bound back (asset-pack-ui.js stageScope).
        assetPack:packUi.stageScope,
        admission:{performance, setTimeout, clearTimeout, Spinner},
        widgets:{sandbox:WidgetSandbox, sounds:forkUiSfx, report:useStageEntryState, entries:stageEntries, setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame},
        phoneAdjust:{navigator, pad:8, setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame},
        skinDecoration:{clock:forkForeground, MutationObserver:globalThis.MutationObserver, ResizeObserver:globalThis.ResizeObserver},
        skinCursor:{matchMedia, clock:forkForeground},
        effects:{policy:{STAGE_EFFECT_BEATS, STAGE_EFFECT_LOOKS, STAGE_EFFECTS, stageEffectResolve, stageSafety, stageEffectRed, stageEffectLuma, stageFlashDark, stageFlashSafe, stageFlashGate, stageFlashAt, stageShakeAt, stagePulseAt, stageGlitchAt},loadScript:forkLoadScript,filtersUrl:PIXI_VENDOR+"pixi-filters.js",thunder:(...args)=>stageSfx.thunder(...args)},
        looks:{math:stageLookMath,fade:stageLookFadeMs,Image},
        spineFigures:{rig:spineRig,bottomFade:packSpineBottomFade},
        // Live2D is the stage's on-demand module (dsh-tavern-live2d, stage live2d-loader.cjs); the core holds no Live2D code.
        // `host`: the core names the module uses (the shared runtime entry, the pixi loader); `measure`: the core's figure measurement.
        live2d:{host:{rpc,Spinner,RUNTIMES,RuntimeEntry,vendorRuntimeStore,forkLoadScript,loadPixiRuntime,forkLipSync,galResolution,galFollowResolution,resolveFigureSizing},
            measure:{figureMeasureLive2d,figureMeasurePackLive2d,figureMeasureLive2dHead,figureMeasureLive2dCentre,figureKnowsBody,packFigureAnatomy,packFigureRecord}},
        sceneServices:{foreground:forkForeground,lipSync:forkLipSync,loadPixi:loadPixiRuntime,resolution:galResolution,subscribeResolution:galResolutionSubscribe,
            layered:{urls:layeredSpriteUrls,paint:layeredSpritePaint,voice:layeredSpriteVoice},canvas:{paint:stagePaintEmpty,palette:stageEmptyPalette}},
        sceneFigureProtocol:{FIGURE_DISPLAY,figureSceneFrame,figureSceneUpdate,figureMixedWarning,resolveFigureSizing},
        sceneLighting:{stageLighting,stageApplyLight},
        sceneColorMath:{galMatrix,galClamp01},
        figureScale:{FIGURE_DISPLAY,figureDisplayCm,figurePixelsPerCm,figureGroundY},
        figureMetrics:{source:figureSource,measure:figureMeasureTexture,anatomy:packFigureAnatomy,record:packFigureRecord,resolve:resolveFigureSizing,bodyCentre:figureBodyCentre},
        figureBlink:{clock:forkForeground},
        callViews:{subscribeFrames:callback=>typeof phoneModCall==='object' && phoneModCall?.frames ? phoneModCall.frames(callback) : null},
        backgrounds:{correction:galLayerCorrection,timeGrade:galTimeGrade},
        sceneGraphics:{paintEmpty:stagePaintEmpty,emptyPalette:stageEmptyPalette},
        textcard:{clock:forkForeground},
        textcardFonts:{FontFace:globalThis.FontFace,fonts:tavernFonts},
        textcardPlayer:{performance,requestAnimationFrame,cancelAnimationFrame,setInterval,clearInterval,setTimeout,clearTimeout},
        textcardLayout:{getComputedStyle,figureTextColor,figurePlateColor},
        choices:{ReactDOM,playEvents:tavernPlayEvents,sounds:forkUiSfx,useSounds:useForkUiSfxControls,episode:stageWaitLinesEpisode,waitLines:STAGE_WAIT_LINES,TextArea,Icon,StageWaitStop,StageWaitLines,getComputedStyle,ResizeObserver:globalThis.ResizeObserver,setTimeout,clearTimeout,requestAnimationFrame,cancelAnimationFrame},
        choiceLayout:{getComputedStyle},
        regenerate:{report:(...args)=>tavernErrorHub.report(...args),sounds:forkUiSfx,useSounds:useForkUiSfxControls,episode:stageWaitLinesEpisode,waitLines:STAGE_WAIT_LINES,HelpTip,Segmented,TextArea,StageWaitStop,StageWaitLines},
        backlogView:{voicePlayer,modClients:tavernModClients,useJumpLatest,JumpLatest,useFigureTextContrast,useResolvedSpeakerColors,bubbleCharacter,galQuoted,VoiceButton,PackImage,Icon,HelpTip,Spinner,getComputedStyle,ResizeObserver:globalThis.ResizeObserver,setTimeout,clearTimeout,requestAnimationFrame,cancelAnimationFrame},
        backlogHistory:{read:sessionId=>rpc('getStageModHistory',{},sessionId), subscribe:(sessionId,refresh)=>tavernSessionSignals.subscribe(sessionId,'stage-direction',refresh,refresh,refresh)},
        backlogVoice:{player:voicePlayer, wake:()=>forkLipSync?.wake?.()},
        backlogRows:{registry:createStagePerformanceRegistry, core:STAGE_PERFORMANCE_CORE, pointer:stagePerformancePointer},
        configAppearance:{getComputedStyle, rpc, cards:bubbleStore, reading:stageReading, quality:stageQuality, sounds:forkUiSfx, FloatingPanel, Icon, Spinner, ResetButton},
        configText:{reading:stageReading, limits:STAGE_READING_LIMITS, defaults:STAGE_READING_DEFAULTS, scale:STAGE_TEXT_SCALE, scaleOf:stageTextScaleOf, fonts:tavernFonts, clock:forkForeground, autoDelay:galAutoDelay},
        fontPicker:{Icon, FloatingPanel, fonts:tavernFonts},
        // pluginPages: the plugins' own 设置 pages of a game (registerStageSettings), PluginPage draws one in the plugin's boundary
        configScreen:{matchMedia, rpc, sections:STAGE_CONFIG_SECTIONS, useSounds:useForkUiSfxControls, sounds:forkUiSfx, Icon, usePluginPages:useTavernStagePluginSettings, PluginPage:TavernStagePluginSettings},
        configFields:{HelpTip, Segmented, Slider, ResetButton, InlineField, sounds:forkUiSfx, classify:type=>type===GalConfigSwitch?"toggle":null},
        phoneLayout:{storage:(() => {try {return localStorage;} catch (_) {return null;}})(), width:()=>innerWidth, ResetButton, sections:STAGE_CONFIG_SECTIONS},
        cg:{ResizeObserver, clock:forkForeground, consumer:createCgConsumer, paint:cgPaintFrame, policy:cgMotionPolicy, rpc},
        gallery:{ResizeObserver, IntersectionObserver, AbortController, clock:forkForeground, consumer:createCgConsumer, paint:cgPaintFrame, revision:usePackRevision, rpc, Spinner, EmptyState,
            // 回想 › 在素材库中编辑: the 素材库 tab opened at that CG entry (asset-launcher.js stageNav).
            openLibrary:(sessionId,target)=>stageNav(sessionId).openLibrary(target)},
        // 卡片页面 (stage status-panel.cjs): each page frame is the core message-frame lifecycle (the text-mode card HTML
        // document, Helper and trust model) with the session slash executor message frames use; the page's data is re-read
        // after each session state signal while open; asset() reads the card's bound packs through the pack service.
        // newGame() asks with the core confirm, and the sidebar opens the session card's 游戏准备 (dsh-tavern-new-game).
        // newGame(id, {fresh:true}) (a never-played chat) resolves true when the sidebar opened a 游戏准备 that replaces it,
        // false when there is nothing to prepare (no listener answers: false).
        statusPanel:{rpc, signals:{subscribe:(id,refresh)=>tavernSessionSignals.subscribe(id,'tavern-state',refresh,()=>{},refresh)}, themeTokens:stageWidgetThemeTokens, sounds:forkUiSfx,
            // the card frames' document scheme (frame-document.js: the host's light or dark): the frame element takes the same, else the browser paints an opaque canvas behind a transparent page
            colorScheme:()=>currentTavernHostTheme(window).colorScheme,
            confirm:askTavernConfirm, newGame:(sessionId,options)=>new Promise(resolve=>{const detail={sessionId,fresh:options?.fresh===true,respond:resolve};window.dispatchEvent(new CustomEvent('dsh-tavern-new-game',{detail}));if(!detail.handled)resolve(false);}),
            // startOpening(id, {openingId, values, withoutGreeting}): a card's opening page starts the game (the sidebar's
            // one start path, dsh-tavern-stage-opening); it settles once the game stands and the stage has entered it.
            startOpening:(sessionId,choice)=>new Promise((resolve,reject)=>{const detail={sessionId,choice,respond:resolve,fail:reject};window.dispatchEvent(new CustomEvent('dsh-tavern-stage-opening',{detail}));if(!detail.handled)reject(new Error((globalThis.__dshTavernT?.("galStage.cfea20d7") ?? "开始游戏不可用")));}),
            useLiveView:useLiveTavernView, packService:()=>packTransport?.service,
            findPluginPanel:findTavernStagePluginPanel, PluginPanel:TavernStagePluginPanel,
            // the card plugins' round-end buttons (registerPanel roundAction), read when a round has been read
            roundActions:sessionId=>tavernUiExtensions.stageRoundActions(sessionId),
            createCardFrame:props=>createTavernMessageFrameLifecycle(props,{executeSlash:stageCardPageSlash()})},
        device:{matchMedia},
        mixer:{Icon, Slider, audio:forkStageAudio, sounds:forkUiSfx, entries:stageEntries, report:useStageEntryState, icons:ICON_PATHS},
        sfx:{fetch, audio:forkStageAudio, foreground:forkForeground},
        music:{audio:forkStageAudio,foreground:forkForeground,fetch,AbortController},
        bgm:{
            read:id => rpc("getStageMusicTracks",{},id), storage:(() => {try {return localStorage;} catch (_) {return null;}})(), authority:source => stageResourceAuthority(source)},
        ambience:{authority:source => stageResourceAuthority(source)},
        soundscape:{Audio, mixer:forkStageAudio},
        timer:{rpc, crypto, performance, setInterval, clearInterval, Icon, foreground:forkForeground, ResizeObserver, MutationObserver,
            resourceAuthority:stageResourceAuthority, useModOptions},
        video:{getService:() => packTransport.service, fetch, URL, stageVideo, audio:forkStageAudio, foreground:forkForeground, setTimeout, clearTimeout},
        loader:{getService:() => packTransport.service, fetch, URL, AbortController},
        transitions:{getComputedStyle, DOMMatrixReadOnly, setTimeout, clearTimeout},
        speaker:{character:bubbleCharacter,resolve:(...args) => figureResolution.resolveFigureName(...args),latin:figureResolution.figureLatinAlias,render:packFigureRenderInputs},
        chatEntry:{MutationObserver,markdown:TavernColoredMarkdown,enter:galEnter,plain:galPlain,blocks:galBlocks,paragraphs:galParagraphs,parse:parseBubbles,schedule:setTimeout,cancel:clearTimeout},
        menu:{sounds:forkUiSfx},
        position:{storage:(() => {try {return localStorage;} catch (_) {return null;}})(), setTimeout, clearTimeout},
        subtitles:{foreground:forkForeground, fonts:tavernFonts, getComputedStyle, ResizeObserver, heldTail:stagePageHeldTail, quote:galQuoted},
        notices:{foreground:forkForeground, displayPreferences, getSelection, StageWaitStop, Spinner, Icon, providerRefusal:tavernProviderRefusalNotice, errorText:stageRuntimeErrorText, diagnosticText:stageDiagnosticText,
            // 「人物重名」: the card's ambiguous names, and a figure's page in 素材库 (asset-launcher.js stageNav).
            nameConflicts:{read:id => rpc('getStageNameConflicts',{},id), openLibrary:(sessionId,target)=>stageNav(sessionId).openLibrary(target)}},
        hints:{storage:forkFrameStorage,setTimeout,clearTimeout},
        presentation:{foreground:forkForeground, titleTiming:STAGE_EFFECTS.title, matchMedia, getComputedStyle, ResizeObserver, MutationObserver},
        portraits:{foreground:forkForeground, SpriteImage, PackImage, MutationObserver, getComputedStyle, matchMedia},
        labels:{getComputedStyle, ResizeObserver, requestAnimationFrame, cancelAnimationFrame},
        text:{performance, ResizeObserver, getComputedStyle, clock:forkForeground,
            fonts:tavernFonts, sounds:forkUiSfx, defaultTextSpeed:STAGE_READING_DEFAULTS.textSpeed}});
    stageViews = views;
    let stopBgm = null, disposed = false;
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        if (stageViews === views) stageViews = null;
        const errors = [];
        for (const cleanup of [() => stopBgm?.(), bgmChanged, () => views.dispose()]) {
            try { cleanup(); } catch (error) { errors.push(error); }
        }
        if (errors.length) throw new AggregateError(errors, 'Stage views cleanup failed');
    };
    try {
        stopBgm = views.bgm.subscribe(bgmChanged);
        bgmChanged();
        return dispose;
    } catch (error) {
        try { dispose(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Stage view binding failed'); }
        throw error;
    }
}
