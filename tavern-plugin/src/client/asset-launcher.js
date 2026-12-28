// one workbench, one slot registration, one transport lifetime.
let packTransport;
const packUi = createAssetPackUI(React,{DecisionModelField,VoicePicker:BubbleLibraryPicker,AvatarImage:PackImage,HelpTip:typeof HelpTip==='function'?HelpTip:undefined,
    live2d:typeof LIVE2D_PREVIEW_KIT==='object'?LIVE2D_PREVIEW_KIT:undefined,
    // the Spine importer's reader and live preview (spine-preview.js).
    spine:typeof forkSpineKit==='function'?forkSpineKit():undefined,
    // 开场画面 previews the stage's compensating background grade (same math as the live stage).
    timeGrade:projection=>{const grade=createPackSceneLayers()(projection).backgroundGrade;return galMatrix.isIdentity(grade)?null:grade;},
    emotions:{moods:BUBBLE_MOODS,max:CUSTOM_MOOD_MAX,colors:customMoodColors,upsert:(list,value)=>emotionUpsert(list,value)}});
const packListeners = new Set();
let packRevision = 0;
function notifyPackChange(event) {
    packRevision++; for (const fn of packListeners) fn(event);
    // a pack's new revision changes who its names and aliases name: open chats' speakers re-resolve (bubbles.js watch).
    if (event?.packId && event.revision !== undefined) notifyTavernDataChanged(['asset-packs'], 'asset-library');
}
function subscribePackChanges(fn) { packListeners.add(fn); return () => packListeners.delete(fn); }
function usePackRevision(select) { return React.useSyncExternalStore(subscribePackChanges, select || (() => packRevision)); }
function packClient() { return packTransport?.available() ? packTransport.service : undefined; }
// 舞台设置 ↔ 素材库 deep links. The target waits here until the library tab consumes it.
let stageSidebar;
const packNav = (function () {
    let pending = null; const listeners = new Set();
    return { go(target) { pending = target || {}; for (const fn of [...listeners]) fn(); }, take() { const next = pending; pending = null; return next; },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
})();
function navFailed(label, error) { try { tavernErrorHub.report(label, error); } catch (_) { console.warn(label, error); } }
function openSidebarTab(type, sessionId) {
    if (!stageSidebar) return Promise.reject(new Error((globalThis.__dshTavernT?.("assetLauncher.8408f9e8") ?? "当前页面无法切换侧栏标签")));
    return Promise.resolve().then(() => stageSidebar.openTab({ type }, sessionId ? { sessionId } : undefined));
}
// the first entry into 舞台模式 on a card that binds no
// 素材包 opens 舞台设置 straight on 设置向导 instead (once per card; packUi.stageSetup decides and holds the request until
// the page takes it). null: enter as usual; else a promise of whether the wizard opened.
function stageSetupGate(sessionId, current = () => true) {
    const data = bubbleStore.get(sessionId);
    return packUi.stageSetup.enter({ current, service: packClient(), path: data?.cardPath, stageOn: data?.config?.stage?.director === true,
        open: () => openSidebarTab('dsh-tavern:bubbles', sessionId) });
}
// a section of the app's 设置 window by its name in the window's list (「配图」): the host offers no link into the window,
// so this opens it the way a player does (the sidebar's 设置 button › its 「设置」 item, then the section in the window's list),
// like the theme menu's 「更多外观设置…」.
let settingsWatch = null;
const settingsOpenWaitMs = 5000;
function findSettingsEntry() {
    const launcher = document.querySelector('[data-slot="settings.launcher"] button[aria-haspopup="menu"]')
        || document.querySelector('[data-slot="settings.launcher"] button[aria-haspopup="dialog"]')
        || [...document.querySelectorAll('[data-slot="settings.launcher"] button')].find(node => !node.closest('[data-slot="settings.launcher.notifications"]'))
        || document.querySelector('[data-slot="sidebar.settings"] button[aria-haspopup="dialog"]');
    if (launcher) return launcher;
    const settingsLabel = (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置").trim();
    const own = node => (node.getAttribute('aria-label') || node.textContent || '').trim();
    return [...document.querySelectorAll('button')].find(node =>
        (own(node) === settingsLabel || own(node) === '设置' || own(node) === 'Settings')
        && !node.closest('[role="dialog"]:not([data-shortcut-modal="sidebar"]), .ap-ui')
    ) || null;
}
function openSettingsSection(name, signal) {
    if (settingsWatch) settingsWatch();
    const settingsLabel = (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置").trim();
    const pick = () => {
        if (!name) return !!document.querySelector('[data-shortcut-modal="settings"]');
        const item = [...document.querySelectorAll('[data-shortcut-modal="settings"] nav button')].find(node => node.textContent.trim() === name);
        if (item) item.click();
        return !!item;
    };
    if (pick()) return true;
    const entry = findSettingsEntry();
    if (!entry) { navFailed((globalThis.__dshTavernT?.("assetLauncher.857329ea") ?? "打开设置"), new Error((globalThis.__dshTavernT?.("assetLauncher.58daf6fb") ?? "找不到「设置」入口"))); return false; }
    let menu = false;
    const step = () => {
        if (pick()) { settingsWatch(); return; }
        const item = !menu && [...document.querySelectorAll('[role="menuitem"]')].find(node => {
            const text = node.textContent.trim();
            return (settingsLabel && text.startsWith(settingsLabel)) || /^(Settings|设置)/.test(text);
        });
        if (item) { menu = true; item.click(); }
    };
    const observer = new MutationObserver(step), timer = setTimeout(() => settingsWatch(), settingsOpenWaitMs);
    const abort = () => {
        stop();
        if (!menu && entry.getAttribute('aria-expanded') === 'true') entry.click();
    };
    const stop = settingsWatch = () => {
        signal?.removeEventListener('abort', abort);
        observer.disconnect(); clearTimeout(timer); settingsWatch = null;
    };
    signal?.addEventListener('abort', abort, { once: true });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded', 'hidden', 'open'] });
    if (entry.getAttribute('aria-expanded') !== 'true') entry.click();
    step();
    return true;
}
function stageNav(sessionId) {
    return { openTab: type => openSidebarTab(type, sessionId).catch(error => navFailed((globalThis.__dshTavernT?.("assetLauncher.4eb281e0") ?? "打开侧栏标签"), error)),
        openSettings: openSettingsSection,
        // a pack opened from 舞台设置 gets the sub-page ‹ back to it.
        openLibrary: target => { packNav.go(target && target.packId ? { ...target, back: { label: (globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"), open: () => openSidebarTab('dsh-tavern:bubbles', sessionId).catch(error => navFailed((globalThis.__dshTavernT?.("assetLauncher.35f6100d") ?? "返回舞台设置"), error)) } } : target); return openSidebarTab('dsh-asset-library:library', sessionId).catch(error => navFailed((globalThis.__dshTavernT?.("common.284ef402") ?? "打开舞台素材"), error)); } };
}
// a card save from 舞台设置 / 素材库 shows at once, as 开启 BGM does: the card's dialogue
// settings reload (the BGM player follows stage.music) and an open stage re-projects (BGM / 音效 / 环境音, default skin),
// instead of waiting for the 60 s poll or the next turn.
function cardStageSaved(sessionId) {
    if (!sessionId) return;
    bubbleStore.load(sessionId, true);
    const store = typeof stageSessions !== 'undefined' ? stageSessions.get(sessionId) : null, source = store?.getSnapshot().source;
    if (source) store.dispatch({ type: 'REFRESH_BEGIN', source });
}
function workbenchRpc(sessionId) {
    return (method,args) => rpc(method,args || {},sessionId).then(result => { if (method === 'saveCardAssetBindings' || method === 'saveAssetEngineSettings') cardStageSaved(sessionId); return result; });
}
// machine-wide engine RPCs (getJudgeConfig …) take no sessionId: their strict
// argument check refuses it, so they go out without the session.
function engineRpc(method,args) { return rpc(method,args || {}); }
// The pack pages are the stage package's (asset-pack-ui.js stageScope): a surface that draws them holds the stage client while
// mounted and draws the wait until they are bound. `view` picks the page off the API; props go to it.
function StagePackView({view,...props}) {
    React.useEffect(() => galStageHold(), []);
    const bound = packUi.stageScope.use(), View = bound ? view(packUi) : null;
    return View ? React.createElement(View, props) : React.createElement(StageClientWait, {shape:'fields', count:3});
}
function PackWorkbench({sessionId,cardPath,cardName,cardStamp,loading,page = 'library',prompts}) {
    usePackRevision();
    // 素材库 and the 舞台 tab both open the stage's pack pages (the pack modal's 生图, 舞台设置).
    React.useEffect(() => galStageHold(), []);
    const stageBound = packUi.stageScope.use();
    const transport = packTransport, service = packClient(), tts=forkTtsScope?.get('ttsClient');
    const binding = React.useMemo(() => service ? createAssetPackBinding({service,tts,
        rpc:workbenchRpc(sessionId), engineRpc:engineRpc, settings:transport.settings,
        download:(result,options) => transport.download(result,options), pickSave:options => transport.pickSave(options), readExport:result => transport.bytes(result),
        onUnavailable:fn => transport.onUnavailable(fn)
    }) : {rpc:workbenchRpc(sessionId),engineRpc:engineRpc,download:(result,options)=>transport.download(result,options),pickSave:options=>transport.pickSave(options),tts}, [transport,service,sessionId,tts]);
    const nav = React.useMemo(() => stageNav(sessionId), [sessionId]);
    // the library's deep links (packNav) plus the sidebar tabs its pages open (the voice page's 「语音后端 ›」).
    const libraryNav = React.useMemo(() => ({ take: packNav.take, subscribe: packNav.subscribe, openTab: nav.openTab }), [nav]);
    React.useEffect(() => () => binding?.dispose?.(),[binding]);
    // the Tavern 舞台 tab is one card-centric page.
    // the host's tab body is a fixed-height column that clips (overflow: hidden) and
    // scrolls nothing itself, so a page taller than the panel was cut off. The page scrolls in its own box (.fork-tab-scroll).
    const page_=!stageBound?React.createElement('div',{className:'ap-ui'},React.createElement(StageClientWait,{shape:'rows'})):
        page==='stage'?React.createElement(packUi.StagePanel,{binding,sessionId,cardPath,cardName,loading,nav,prompts}):
        React.createElement(packUi.App,{key:service ? 'available' : 'unavailable',enabled:true,binding,nav:libraryNav,sessionId,cardPath,cardStamp});
    return React.createElement('div',{className:'fork-tab-scroll'},page_);
}
// the library owns no card, but it reads the open chat's card (when there is one) so a
// pack bound to that card shows 「本卡使用」 and is listed right after the 全局 packs instead of claiming 「关闭」. Without a chat it shows
// global state only.
function AssetLibraryTab(props) {
    const sessionId=props.scope?.sessionId || '',data=useBubbles(sessionId,!!sessionId);
    return React.createElement(PackWorkbench,{key:sessionId,sessionId,cardPath:sessionId?data?.cardPath:undefined,cardStamp:sessionId?data:undefined});
}
// the host half of 舞台设置 › 提示词 (asset-pack-card-ui.js StagePrompts). usePrompts() reads what
// the story model receives (the shared dialogue store: getDialogueBubbles `injection`, `config.injection` for 恢复默认)
// and the director preview; the 对话气泡 page body (dialogueEditor) and its reset write the global engine dialogue.injection.
function stagePrompts(sessionId) {
    return {
        usePrompts() {
            const data = useBubbles(sessionId, true), [director, refreshDirector] = useDirectorPreview(sessionId), injection = data?.config?.injection;
            return { story: data ? { parts: Array.isArray(data.injection) ? data.injection : data.instruction ? [{ key: 'format', text: data.instruction, tokens: null }] : [],
                custom: !!(injection?.template?.trim() || injection?.extra?.trim()),
                // the bubble entries the bound worldbooks really hold, so one another card left behind shows too.
                entries: Array.isArray(data.placement?.entries) ? data.placement.entries : null, userName: data.userName || '' } : null,
                director, refresh: () => { bubbleStore.load(sessionId, true); refreshDirector(); } };
        },
        dialogueEditor: onBack => React.createElement(StageDialogueEditor, { sessionId, onClose: onBack })
    };
}
// The game's card as its session view names it (view.card): the page needs only the path to start reading, so it never
// waits for getDialogueBubbles (the chat, the bubble config and the foreground preview; the 提示词 section reads that
// itself). null while the view is still on its way; '' for a session without a card.
function useSessionCardField(sessionId, field) {
    const subscribe = React.useCallback(notify => sessionId ? liveTavernView.subscribe(sessionId, notify, [['card']]) : () => {}, [sessionId]);
    const read = React.useCallback(() => {
        if (!sessionId) return '';
        const state = liveTavernView.getSnapshot(sessionId);
        return state?.view ? String(state.view.card?.[field] || '') : state?.phase === 'unavailable' ? '' : null;
    }, [sessionId, field]);
    return React.useSyncExternalStore(subscribe, read, read);
}
function TavernStageTab(props) {
    const sessionId=props.scope?.sessionId || '',cardPath=useSessionCardField(sessionId,'path'),cardName=useSessionCardField(sessionId,'name'),prompts=React.useMemo(() => stagePrompts(sessionId),[sessionId]);
    return React.createElement(PackWorkbench,{key:sessionId,sessionId,page:'stage',cardPath:cardPath||undefined,cardName:cardName||undefined,loading:cardPath===null,prompts});
}
// One provider for the library tab body: client apply offers it at startup (so `dsh-asset-library`
// never waits for a play session), and the launcher below offers it again when the host starts there.
let assetPackWorkbenchProvided = false;
function provideAssetPackWorkbench(ctx) {
    if (assetPackWorkbenchProvided) return;
    assetPackWorkbenchProvided = true;
    ctx.provide('assetPackWorkbench',{render:props=>React.createElement(AssetLibraryTab,props)});
}
function installTavernAssetLaunchers(ctx, slots) {
    if (ctx.betterSidebar) { const sidebar = ctx.betterSidebar; stageSidebar = sidebar; ctx.effect(() => () => { if (stageSidebar === sidebar) stageSidebar = undefined; }); }
    ctx.inject(['ttsClient'], child => {
        forkTtsScope = child;
        voicePlayer.setEnabled(true); notifyPackChange();
        const off=child.get('ttsClient').subscribe(event => {
            // a preset keeps its ID when its synthesis parameters change.
            if (event?.type === 'voicesChanged') voicePlayer.invalidate();
            // a finished synthesis only refreshes the confirmed-failure ⚠ (its own listeners). Treating it as a
            // pack change reloads the stage, which re-synthesizes the failed line, which fires again: a retry loop that
            // also made the 配音 ⚠ blink.
            if (event?.type === 'modelValidationChanged') return;
            // another reading preset (or an edit to it) changes each line's
            // identity in dsh-tavern-tts; drop decoded clips so a replay asks again (re-synthesised there only when replayed).
            if (event?.type === 'readingsChanged') { voicePlayer.invalidate(); return; }
            notifyPackChange(event);
        });
        child.effect(() => () => {off();if(forkTtsScope!==child)return;forkTtsScope=undefined;voicePlayer.setEnabled(false);voicePlayer.invalidate();notifyPackChange();});
    });
    ctx.effect(() => {
        const wsClient = typeof tavernWsRpc !== 'undefined' ? tavernWsRpc : null;
        const transport = createPackTransport(wsClient && typeof wsClient.subscribe === 'function' ? {
            subscribeChanges: handlers => wsClient.subscribe('asset-pack-changes', {
                getArgs: () => ({since: handlers.getSince()}),
                onEvent: handlers.onEvent,
                onUnavailable: handlers.onUnavailable,
                onFallback: handlers.onFallback,
                onReconnected: handlers.onReconnected
            })
        } : undefined);
        packTransport = transport;
        const stop = transport.service.subscribe(notifyPackChange);
        transport.start();
        return () => { stop(); transport.dispose(); if (packTransport === transport) packTransport = undefined; notifyPackChange(); };
    });
    provideAssetPackWorkbench(ctx);
    // the global 读音词典 drawn with the shared panel components; the 配音
    // page (dsh-tavern-tts) places it and supplies its control RPC.
    ctx.provide('ttsReadingsEditor',{render:props=>React.createElement(StagePackView,{view:ui=>ui.ReadingsEditor,...props})});
    // 语音后端 › 语音识别 (speech-recognition-ui.js), drawn with the page's own parts.
    ctx.inject(['ttsPanelSections'], child => child.effect(() => child.get('ttsPanelSections').register('tavern:speech-recognition', RecognitionSection)));
}
