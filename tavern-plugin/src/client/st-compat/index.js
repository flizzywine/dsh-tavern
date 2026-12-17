// Unified client-side SillyTavern compatibility assembly facade.
// Centralizes:
// 1. Canonical ST_TAVERN_EVENTS registry (st-compat/tavern-events.js)
// 2. Host HTTP fetch interception layering (st-compat/http-interceptor.js beneath modules/script-card-update.js)
// 3. Host Virtual DOM bridge publication (window.__dshStCompat.virtualDom & legacy window.__dshStVirtualDomBridge alias)
// 4. LittleWhiteBox (LWB) Clean-Room Mock assembly (window.__dshStCompat.lwb: M2 streaming, M3 tasks, M4 iframe bridges, M5 state/macros, M6 compat stubs)

// @include st-compat/tavern-events.js
// @include st-compat/http-interceptor.js
// @include st-compat/esm-shim.js
// @include-esm st-compat/lwb-streaming.js as stLwbStreamingClient
// @include-esm st-compat/lwb-tasks-runtime.js as stLwbTasksClient
// @include-esm st-compat/lwb-iframe-bridges.js as stLwbIframeBridgesClient
// @include-esm st-compat/lwb-state-macros.js as stLwbStateMacrosClient
// @include-esm st-compat/lwb-compat-stubs.js as stLwbCompatStubsClient

const __dshStCompatLwbInstances = new WeakMap();

function resolveStVirtualDomBridge(hostWindow) {
    const win = hostWindow || (typeof window !== "undefined" ? window : null);
    if (!win) return null;
    if (win.__dshStCompat && win.__dshStCompat.virtualDom) return win.__dshStCompat.virtualDom;
    if (win.__dshStVirtualDomBridge) return win.__dshStVirtualDomBridge;
    return null;
}

function createStCompatLwbBridge({
    window: defaultWindow,
    lwbStreaming,
    lwbTasks,
    lwbIframeBridges,
    lwbStateMacros,
    lwbCompatStubs,
} = {}) {
    const streamingMod = lwbStreaming || (typeof stLwbStreamingClient !== "undefined" ? stLwbStreamingClient : null);
    const tasksMod = lwbTasks || (typeof stLwbTasksClient !== "undefined" ? stLwbTasksClient : null);
    const iframeBridgesMod = lwbIframeBridges || (typeof stLwbIframeBridgesClient !== "undefined" ? stLwbIframeBridgesClient : null);
    const stateMacrosMod = lwbStateMacros || (typeof stLwbStateMacrosClient !== "undefined" ? stLwbStateMacrosClient : null);
    const compatStubsMod = lwbCompatStubs || (typeof stLwbCompatStubsClient !== "undefined" ? stLwbCompatStubsClient : null);
    const sharedState = { variables: {} };

    function install(options) {
        const opts = options && typeof options === "object" ? options : {};
        const targetWindow = opts.window || defaultWindow || (typeof window !== "undefined" ? window : null);
        if (!targetWindow) {
            return {
                installed: false,
                yielded: false,
                streaming: null,
                tasks: null,
                iframeBridge: null,
                stateMacros: null,
                compatStubs: null,
                getButtonActivatedTasks: function () { return []; },
                resetSessionState: function () {},
                dispose: function () {},
            };
        }
        const existingInstance = __dshStCompatLwbInstances.get(targetWindow);
        if (existingInstance && opts.reinstall !== true) {
            return existingInstance;
        }
        if (existingInstance && typeof existingInstance.dispose === "function") {
            try { existingInstance.dispose(); } catch (_) {}
        }

        // Ensure ST ESM shim is installed on targetWindow so <<taskjs>> import("/script.js") resolves cleanly.
        if (typeof installStEsmShim === "function") {
            try { installStEsmShim(targetWindow); } catch (_) {}
        }

        // Preserve any pre-existing state hooks on targetWindow.__dshStCompat.lwb.state.
        const existingCompat = targetWindow.__dshStCompat && typeof targetWindow.__dshStCompat === "object"
            ? targetWindow.__dshStCompat
            : null;
        const winState = existingCompat && existingCompat.lwb && existingCompat.lwb.state && typeof existingCompat.lwb.state === "object"
            ? existingCompat.lwb.state
            : { variables: {} };

        let streaming = null;
        let tasks = null;
        let iframeBridge = null;
        let stateMacros = null;
        let compatStubs = null;

        function getButtonActivatedTasksForWindow(w) {
            const win = w || targetWindow;
            if (tasksMod && typeof tasksMod.getButtonActivatedTasks === "function") {
                return tasksMod.getButtonActivatedTasks(win);
            }
            return [];
        }

        function resetSessionState() {
            try { if (stateMacros && typeof stateMacros.resetSessionState === "function") stateMacros.resetSessionState(); } catch (_) {}
            try { if (compatStubs && typeof compatStubs.resetSessionState === "function") compatStubs.resetSessionState(); } catch (_) {}
            try { if (iframeBridge && typeof iframeBridge.resetSessionState === "function") iframeBridge.resetSessionState(); } catch (_) {}
            if (winState && typeof winState === "object") {
                if (winState.variables && typeof winState.variables === "object") {
                    for (const key of Object.keys(winState.variables)) delete winState.variables[key];
                } else {
                    winState.variables = {};
                }
            }
        }

        function dispose() {
            if (__dshStCompatLwbInstances.get(targetWindow) === instance) {
                __dshStCompatLwbInstances.delete(targetWindow);
            }
            try { if (iframeBridge && typeof iframeBridge.dispose === "function") iframeBridge.dispose(); } catch (_) {}
            try { if (compatStubs && typeof compatStubs.dispose === "function") compatStubs.dispose(); } catch (_) {}
            try { if (tasks && typeof tasks.dispose === "function") tasks.dispose(); } catch (_) {}
            try { if (streaming && typeof streaming.uninstall === "function") streaming.uninstall(); } catch (_) {}
            try { if (stateMacros && typeof stateMacros.dispose === "function") stateMacros.dispose(); } catch (_) {}
            try { if (typeof revokeStEsmVirtualModuleUrls === "function") revokeStEsmVirtualModuleUrls(targetWindow); } catch (_) {}
            iframeBridge = null;
            compatStubs = null;
            tasks = null;
            streaming = null;
            stateMacros = null;
        }

        const winLwbNamespace = {
            state: winState,
            install: install,
            ensureHostInstalled: function (w) { return ensureHostInstalled(w || targetWindow); },
            isHostInstalled: function (w) { return isHostInstalled(w || targetWindow); },
            installStreaming: streamingMod ? streamingMod.installLwbStreaming : null,
            installTasksRuntime: tasksMod ? tasksMod.installLwbTasksRuntime : null,
            installIframeHostBridge: iframeBridgesMod ? iframeBridgesMod.installLwbIframeHostBridge : null,
            installIframeClientApi: iframeBridgesMod ? iframeBridgesMod.installLwbIframeClientApi : null,
            buildIframeInlineSnippet: iframeBridgesMod ? iframeBridgesMod.buildLwbIframeInlineSnippet : null,
            installStateMacros: stateMacrosMod ? stateMacrosMod.installLwbStateMacros : null,
            expandLwbMacros: stateMacrosMod ? stateMacrosMod.expandLwbMacros : null,
            installCompatStubs: compatStubsMod ? compatStubsMod.installLwbCompatStubs : null,
            getButtonActivatedTasks: getButtonActivatedTasksForWindow,
            resetSessionState: resetSessionState,
            get streaming() { return streaming; },
            get tasks() { return tasks; },
            get iframeBridge() { return iframeBridge; },
            get stateMacros() { return stateMacros; },
            get compatStubs() { return compatStubs; },
            dispose: dispose,
        };

        if (!existingCompat) {
            targetWindow.__dshStCompat = {
                events: typeof ST_TAVERN_EVENTS !== "undefined" ? ST_TAVERN_EVENTS : undefined,
                rewriteStEsmImports: typeof rewriteStEsmImports === "function" ? rewriteStEsmImports : undefined,
                lwb: winLwbNamespace,
            };
        } else if (!Object.isFrozen(existingCompat)) {
            if (!existingCompat.events && typeof ST_TAVERN_EVENTS !== "undefined") existingCompat.events = ST_TAVERN_EVENTS;
            if (!existingCompat.rewriteStEsmImports && typeof rewriteStEsmImports === "function") existingCompat.rewriteStEsmImports = rewriteStEsmImports;
            existingCompat.lwb = winLwbNamespace;
        }

        // 1. M5: State engines, guard, varevent, and custom macros (wires winState for M1 /xb*var interop).
        if (opts.stateMacros !== false && stateMacrosMod && typeof stateMacrosMod.installLwbStateMacros === "function") {
            stateMacros = stateMacrosMod.installLwbStateMacros(targetWindow, opts.stateMacrosOptions || {});
        }

        // 2. M2: Streaming generation pool (registers /xbgen & /xbgenraw before init tasks execute).
        if (opts.streaming !== false && streamingMod && typeof streamingMod.installLwbStreaming === "function") {
            streaming = streamingMod.installLwbStreaming(targetWindow, opts.streamingOptions || {});
        }

        // 3. M3: xiaobaix-tasks runtime.
        if (opts.tasks !== false && tasksMod && typeof tasksMod.installLwbTasksRuntime === "function") {
            tasks = tasksMod.installLwbTasksRuntime(targetWindow, opts.tasksOptions || {});
        }

        // 4. M6: Global compat stubs & media bridges (automatically yields any external-occupied globals).
        if (opts.compatStubs !== false && compatStubsMod && typeof compatStubsMod.installLwbCompatStubs === "function") {
            compatStubs = compatStubsMod.installLwbCompatStubs(targetWindow, opts.compatStubsOptions || {});
        }

        // 5. M4: Iframe host postMessage bridge (automatically yields if external LittleWhiteBox is present).
        if (opts.iframeBridge !== false && iframeBridgesMod && typeof iframeBridgesMod.installLwbIframeHostBridge === "function") {
            iframeBridge = iframeBridgesMod.installLwbIframeHostBridge(targetWindow, opts.iframeBridgeOptions || {});
        }

        // Merge M4's richer contextBridge & assemblePrompt into M6's mock LittleWhiteBox facade
        // without touching any external plugin's LittleWhiteBox object.
        if (
            iframeBridge && iframeBridge.installed &&
            targetWindow.LittleWhiteBox && targetWindow.LittleWhiteBox.__dshLwbMock === true
        ) {
            if (iframeBridge.contextBridge) {
                if (targetWindow.LittleWhiteBox.contextBridge && targetWindow.LittleWhiteBox.contextBridge.__dshLwbMock === true) {
                    Object.assign(targetWindow.LittleWhiteBox.contextBridge, iframeBridge.contextBridge);
                } else if (!targetWindow.LittleWhiteBox.contextBridge) {
                    targetWindow.LittleWhiteBox.contextBridge = iframeBridge.contextBridge;
                }
            }
            if (
                typeof iframeBridge.assemblePrompt === "function" &&
                !(opts.compatStubsOptions && typeof opts.compatStubsOptions.assemblePrompt === "function")
            ) {
                targetWindow.LittleWhiteBox.assemblePrompt = iframeBridge.assemblePrompt;
            }
        }

        const activeModules = [stateMacros, streaming, tasks, compatStubs, iframeBridge].filter(Boolean);
        const instance = {
            installed: activeModules.some(function (mod) { return Boolean(mod.installed); }),
            yielded: activeModules.length > 0 && activeModules.every(function (mod) { return Boolean(mod.yielded); }),
            streaming: streaming,
            tasks: tasks,
            iframeBridge: iframeBridge,
            stateMacros: stateMacros,
            compatStubs: compatStubs,
            state: winState,
            getButtonActivatedTasks: getButtonActivatedTasksForWindow,
            resetSessionState: resetSessionState,
            dispose: dispose,
        };
        __dshStCompatLwbInstances.set(targetWindow, instance);
        return instance;
    }

    function isHostInstalled(w) {
        const win = w || defaultWindow || (typeof window !== "undefined" ? window : null);
        return Boolean(win && __dshStCompatLwbInstances.get(win));
    }

    function ensureHostInstalled(w) {
        const win = w || defaultWindow || (typeof window !== "undefined" ? window : null);
        if (!win) return null;
        const existing = __dshStCompatLwbInstances.get(win);
        if (existing) return existing;
        return install({
            window: win,
            streaming: false,
            tasks: false,
        });
    }

    return {
        state: sharedState,
        install: install,
        ensureHostInstalled: ensureHostInstalled,
        isHostInstalled: isHostInstalled,
        installStreaming: streamingMod ? streamingMod.installLwbStreaming : null,
        installTasksRuntime: tasksMod ? tasksMod.installLwbTasksRuntime : null,
        installIframeHostBridge: iframeBridgesMod ? iframeBridgesMod.installLwbIframeHostBridge : null,
        installIframeClientApi: iframeBridgesMod ? iframeBridgesMod.installLwbIframeClientApi : null,
        buildIframeInlineSnippet: iframeBridgesMod ? iframeBridgesMod.buildLwbIframeInlineSnippet : null,
        installStateMacros: stateMacrosMod ? stateMacrosMod.installLwbStateMacros : null,
        expandLwbMacros: stateMacrosMod ? stateMacrosMod.expandLwbMacros : null,
        installCompatStubs: compatStubsMod ? compatStubsMod.installLwbCompatStubs : null,
        getButtonActivatedTasks: function (w) {
            const win = w || defaultWindow || (typeof window !== "undefined" ? window : null);
            return tasksMod && typeof tasksMod.getButtonActivatedTasks === "function"
                ? tasksMod.getButtonActivatedTasks(win)
                : [];
        },
        resetSessionState: function (w) {
            const win = w || defaultWindow || (typeof window !== "undefined" ? window : null);
            const active = win ? __dshStCompatLwbInstances.get(win) : null;
            if (active && typeof active.resetSessionState === "function") {
                active.resetSessionState();
            }
            if (sharedState && sharedState.variables && typeof sharedState.variables === "object") {
                for (const key of Object.keys(sharedState.variables)) delete sharedState.variables[key];
            }
        },
        get streaming() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.streaming : null;
        },
        get tasks() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.tasks : null;
        },
        get iframeBridge() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.iframeBridge : null;
        },
        get stateMacros() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.stateMacros : null;
        },
        get compatStubs() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.compatStubs : null;
        },
    };
}

function registerStCompatHostBridge({
    window: targetWindow,
    virtualDom,
    lwbStreaming,
    lwbTasks,
    lwbIframeBridges,
    lwbStateMacros,
    lwbCompatStubs,
}) {
    const virtualDomBridge = Object.freeze({
        install: virtualDom.installStVirtualDomHost,
        sync: virtualDom.syncStVirtualDomState,
        notifyNewChat: virtualDom.notifyStVirtualDomNewChat,
        subscribeExtensionsMenuItems: virtualDom.subscribeStExtensionsMenuItems,
        getExtensionsMenuItems: virtualDom.getStExtensionsMenuItems,
        uninstall: virtualDom.uninstallStVirtualDomHost,
        resolveSendButton: virtualDom.resolveStVirtualSendButton,
    });
    const lwbBridge = createStCompatLwbBridge({
        window: targetWindow,
        lwbStreaming: lwbStreaming,
        lwbTasks: lwbTasks,
        lwbIframeBridges: lwbIframeBridges,
        lwbStateMacros: lwbStateMacros,
        lwbCompatStubs: lwbCompatStubs,
    });
    const hostBridge = Object.freeze({
        events: ST_TAVERN_EVENTS,
        virtualDom: virtualDomBridge,
        lwb: lwbBridge,
        rewriteStEsmImports: typeof rewriteStEsmImports === "function" ? rewriteStEsmImports : undefined,
        installHttpLayer: installStCompatClientHttpLayer,
    });
    if (targetWindow) {
        targetWindow.__dshStCompat = hostBridge;
        // Backwards-compatible alias for serialized iframe facades and tests.
        targetWindow.__dshStVirtualDomBridge = virtualDomBridge;
    }
    return hostBridge;
}

// Installs the ST Virtual Backend HTTP interceptor underneath the card self-update
// confirmation interceptor in guaranteed order, returning a single combined disposer.
function installStCompatClientHttpLayer({ window: w, rpc, onCardMutated = () => {}, onCardUpdated = () => {} }) {
    const disposeHttp = installStCompatHttpInterceptor({ window: w, onCardMutated });
    const disposeCardUpdate = installTavernScriptCardUpdate({
        window: w,
        rpc,
        onUpdated: onCardUpdated,
        virtualBackend: true,
    });
    return function disposeStCompatClientHttpLayer() {
        try { disposeCardUpdate(); } finally { disposeHttp(); }
    };
}
