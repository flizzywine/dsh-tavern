'use strict';
function createStageViews({React, ReactDOM, window, document, navigation, useBubbles, settingsFailed = () => false, watchSettings = () => () => {}, useGalEntryLoader, GalStage, Icon, leases = null, portable = () => false, stageExited = () => {}}) {
const cleanups = new Set();
let disposed = false;
function own(cleanup) {
    let active = true;
    const release = () => {
        if (!active) return;
        active = false;
        cleanups.delete(release);
        cleanup();
    };
    cleanups.add(release);
    return release;
}
function dispose() {
    if (disposed) return;
    disposed = true;
    const errors = [];
    for (const cleanup of [...cleanups]) {
        try { cleanup(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Stage host cleanup failed');
}
const {galStageAvailable, galCoverChat, galUncover, galHandoverEnd, galActive, galMenuRequest, galEscapeLock, galLeave, galEnter, galEnterCurrent} = navigation;
function useGalOn(sessionId, onStageOff) {
    const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    const active = React.useSyncExternalStore(galActive.subscribe, galActive.get);
    const data = useBubbles(sessionId, enabled && Boolean(sessionId), undefined, true, onStageOff);
    // The stage opens with 对话气泡 or 舞台模式 on for this card: either is a way the card shows on it (the two are independent).
    const available = !disposed && enabled && Boolean(data && data.cardPath && data.config && (data.config.enabled || data.config.stage?.enabled));
    // 舞台模式 in effect for this card (card-stage-settings.js effectiveCardStage, projected as config.stage.enabled): the one
    // judgement of whether a game can borrow this stage, with or without 对话气泡. 对话气泡 alone (舞台模式 本卡关闭) lets the stage open, never lends it a game.
    const leasable = available && Boolean(data.config.stage?.enabled);
    return { available, leasable, on: available && active === sessionId, data };
}
// Mounted in the session shell; the stage covers the whole window (and the screen, when the
// browser grants full screen). Leaving full screen opens the stage menu (Esc exits full screen first).
function StagePortal(props) {
    const state = useGalOn(props.sessionId);
    // Admit the stage and its veil atomically with decoded loader art. Keep the
    // transcript visible during the cold read rather than showing an empty veil.
    // An entrance (config.stage.entrance) is the veil itself: the stage opens at once, without waiting for the skin's loader art.
    const loader = useGalEntryLoader(state.on && !state.data?.config?.stage?.entrance ? state.data?.config?.stage?.skin : null);
    const [target, setTarget] = React.useState(null);
    const admitted = state.on && (!!target || loader !== 'pending');
    React.useLayoutEffect(function () {
        if (disposed) return;
        if (!admitted) { setTarget(null); return; }
        const mount = document.createElement("div");
        mount.className = "fork-gal-mount";
        let active = true;
        let wasFull = Boolean(document.fullscreenElement), lostSent = false;
        // Leaving system full screen (Esc, which the browser takes first) opens the stage menu instead of leaving.
        // Commit it before the first windowed frame paints (flushSync): one transition, not resize then menu.
        function fullscreenLost() {
            if (!active || disposed || lostSent || galActive.get() !== props.sessionId) return;
            lostSent = true;
            if (ReactDOM && typeof ReactDOM.flushSync === "function") ReactDOM.flushSync(galMenuRequest.request); else galMenuRequest.request();
        }
        // Electron shrinks the window 50-100 ms before fullscreenchange; the window no
        // longer filling the screen is the first sign, so the menu lands in that same frame.
        function onResize() {
            if (wasFull && document.fullscreenElement && (window.outerWidth !== window.screen.width || window.outerHeight !== window.screen.height)) fullscreenLost();
        }
        function onFullscreen() {
            if (!active || disposed) return;
            if (wasFull && !document.fullscreenElement) fullscreenLost();
            wasFull = Boolean(document.fullscreenElement); lostSent = false;
            galEscapeLock(wasFull);
        }
        const release = own(() => {
            active = false;
            const errors = [];
            for (const cleanup of [
                () => galEscapeLock(false),
                () => document.removeEventListener("fullscreenchange", onFullscreen),
                () => window.removeEventListener("resize", onResize),
                () => mount.remove(),
                () => galUncover?.(),
                () => { if (!disposed) setTarget(null); },
            ]) { try { cleanup(); } catch (error) { errors.push(error); } }
            if (errors.length) throw new AggregateError(errors, 'Stage portal cleanup failed');
        });
        try {
            document.body.appendChild(mount);
            galCoverChat({wholeApp: portable()});
            document.addEventListener("fullscreenchange", onFullscreen);
            window.addEventListener("resize", onResize);
            // The stage is shown in full screen on the Windows Desktop whenever it stands, also when it comes back without a click (a
            // reload): there the native minimise / maximise / close are hidden and only the stage's own controls remain.
            // The Desktop grants it without a user gesture; a plain browser asks on the opening click (galOpen).
            const root = document.documentElement;
            if (!wasFull && root.hasAttribute("data-windows-titlebar") && root.requestFullscreen) root.requestFullscreen().catch(() => {});
            galEscapeLock(wasFull);
            setTarget(mount);
            return release;
        } catch (error) {
            try { release(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Stage portal mount failed'); }
            throw error;
        }
    }, [props.sessionId, admitted]);
    // the new game's stage stands: the handover veil (navigation.cjs galHandover) has done its work
    React.useEffect(() => { if (target) galHandoverEnd(); }, [target]);
    React.useEffect(() => {
        if (disposed) return;
        return own(() => { if (galActive.get() === props.sessionId) galLeave(); });
    }, [props.sessionId]);
    const h = React.createElement;
    return admitted && target && ReactDOM && ReactDOM.createPortal ? ReactDOM.createPortal(h(GalStage, { sessionId: props.sessionId, data: state.data, Regenerate: props.Regenerate, replayFailed: props.replayFailed, Choices: props.Choices, choiceProps: props.choiceProps, onExit: galLeave }), target) : null;
}

// This boundary belongs to the shell slot, outside the stage portal and controller subtree.
// It can uncover chat and exit without running a broken controller's leave animation.
let StageBoundary;
function boundaryType() {
    if (StageBoundary) return StageBoundary;
    StageBoundary = class extends React.Component {
        state = {failed:false,reason:''};
        // The reason rides in the notice so a player's screenshot carries it; the console keeps the stack.
        static getDerivedStateFromError(error) { return {failed:true,reason:String(error?.message || error || '')}; }
        recover(exit = false) {
            const actions = [() => galUncover?.(), () => galEscapeLock(false)];
            if (exit) actions.push(() => (navigation.galLeaveNow || galLeave)());
            for (const action of actions) {
                try { action(); } catch (error) { window.console?.error('Stage recovery failed',error); }
            }
        }
        componentDidCatch(error,info) {
            window.console?.error((globalThis.__dshTavernT?.("stageViews.e3d13cb2") ?? "[dsh-tavern-stage] 舞台渲染失败"),error,info?.componentStack || '');
            this.recover();
            leases?.refuse(this.props.sessionId);
            stageExited(this.props.sessionId, true);
        }
        render() {
            if (!this.state.failed) return this.props.children;
            return React.createElement('div',{role:'alert','data-stage-failure':true},
                React.createElement('p',null,(globalThis.__dshTavernT?.("stageViews.35c1999a") ?? "舞台显示出错，普通聊天仍可使用。")),
                this.state.reason ? React.createElement('p',{'data-stage-failure-reason':true},(globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.5a6c5d1d", { p0: this.state.reason }) : ('原因：'+this.state.reason))) : null,
                React.createElement('button',{type:'button',onClick:()=>{
                    this.recover(true);
                    if (!galActive.get()) this.setState({failed:false,reason:''});
                }},(globalThis.__dshTavernT?.("stageViews.3850cff4") ?? "返回普通聊天")));
        }
    };
    return StageBoundary;
}
// 舞台借用: while this session's stage can show it (the stage loaded, the card's 舞台模式 in effect: useGalOn leasable), the stage is the consumer of its
// lease, open or not, so a game played on the stage never falls back to its page view just because the player stepped out
// to the chat; the chat's way back is the header's 舞台 and a card's own opening (GalStageEntryButton). Inside the boundary: a failed
// stage detaches and the game keeps its page view.
function StageStandby(props) {
    const state = useGalOn(props.sessionId, leases.stageOff);
    const unreadable = React.useSyncExternalStore(watchSettings, () => settingsFailed(props.sessionId));
    React.useEffect(() => state.leasable ? leases.attach(props.sessionId) : undefined, [props.sessionId, state.leasable]);
    React.useEffect(() => { if (unreadable) leases.refuse(props.sessionId); }, [props.sessionId, unreadable]);
    // A stage taken away while it showed this session (its game, or open on the story) is told once (stageExited). The player
    // leaving it, or going to another chat, is not: the stage could still show it. A stage that threw is told by the boundary.
    const lease = useLease(props.sessionId), shown = React.useRef('');
    React.useEffect(() => {
        const lostGame = shown.current === 'game' && !state.leasable;
        const taken = lostGame || (shown.current === 'story' && !state.available);
        // Bubbles can keep the story portal above the returning game page. Only
        // leave the open stage that just lost its game, not a story or another chat.
        const uncoverGame = lostGame && state.on && galActive.get() === props.sessionId;
        shown.current = state.leasable && lease ? 'game' : state.on && !uncoverGame ? 'story' : '';
        if (uncoverGame) (navigation.galLeaveNow || galLeave)();
        if (taken) stageExited(props.sessionId);
    }, [props.sessionId, state.available, state.leasable, state.on, lease]);
    React.useEffect(() => () => { if (shown.current && (disposed || !galStageAvailable.get())) stageExited(props.sessionId); }, [props.sessionId]);
    return null;
}
function GalStageHost(props) {
    const active = React.useSyncExternalStore(galActive.subscribe,galActive.get);
    const h = React.createElement;
    return h(boundaryType(),{key:props.sessionId,sessionId:props.sessionId},
        leases && !disposed ? h(StageStandby,{sessionId:props.sessionId}) : null,
        !disposed && active === props.sessionId ? h(StagePortal,props) : null);
}
// The game borrowing this session's stage, if any (the host's stageLeases).
function useLease(sessionId) {
    const subscribe = React.useCallback(changed => leases && sessionId ? leases.subscribe(sessionId, changed) : () => {}, [sessionId]);
    return React.useSyncExternalStore(subscribe, () => leases && sessionId ? leases.get(sessionId) : null);
}

// Header button: enter the stage (full screen). Esc opens the stage menu; its 「返回主页面」(or the chat button) leaves.
function GalStageToggle(props) {
    const state = useGalOn(props.sessionId);
    if (!state.available) return null;
    return React.createElement("button", { type: "button", className: "dsh-tavern-btn fork-gal-toggle", title: (globalThis.__dshTavernT?.("stageViews.03d29ea0") ?? "进入舞台模式（F12 切换，Esc 打开菜单）"), "aria-keyshortcuts": "F12", onClick: () => { if (!disposed) galEnter(props.sessionId); } },
        React.createElement(Icon, { name: "stage", size: 16 }), React.createElement("span", null, (globalThis.__dshTavernT?.("common.9c9d0fd9") ?? "舞台")));
}

// The stage button a card's own opening places and styles (registerTurnView's stageEntry). By the header button's rule.
function GalStageEntryButton({sessionId}) {
    const state = useGalOn(sessionId), lease = useLease(sessionId), h = React.createElement;
    if (!state.available) return null;
    return h("button", { type: "button", className: "fork-gal-stage-entry", onClick: () => { if (!disposed) galEnterCurrent(sessionId); } },
        h(Icon, { name: "stage", size: 18 }), h("span", null, lease ? (globalThis.__dshTavernT?.("common.42352ad7") ?? "回到舞台") : (globalThis.__dshTavernT?.("stageViews.9056a684") ?? "进入舞台")));
}

return {Host:GalStageHost, Toggle:GalStageToggle, EntryButton:GalStageEntryButton, dispose};
}
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = {createStageViews};
