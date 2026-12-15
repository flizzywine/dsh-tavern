// Unified client-side SillyTavern compatibility assembly facade.
// Centralizes:
// 1. Canonical ST_TAVERN_EVENTS registry (st-compat/tavern-events.js)
// 2. Host HTTP fetch interception layering (st-compat/http-interceptor.js beneath modules/script-card-update.js)
// 3. Host Virtual DOM bridge publication (window.__dshStCompat.virtualDom & legacy window.__dshStVirtualDomBridge alias)
// 4. LittleWhiteBox (LWB) Clean-Room Mock assembly (window.__dshStCompat.lwb: streaming pool & xiaobaix-tasks runtime)

// @include st-compat/tavern-events.js
// @include st-compat/http-interceptor.js
// @include st-compat/esm-shim.js
// @include-esm st-compat/lwb-streaming.js as stLwbStreamingClient
// @include-esm st-compat/lwb-tasks-runtime.js as stLwbTasksClient

const __dshStCompatLwbInstances = new WeakMap();

function resolveStVirtualDomBridge(hostWindow) {
    const win = hostWindow || (typeof window !== "undefined" ? window : null);
    if (!win) return null;
    if (win.__dshStCompat && win.__dshStCompat.virtualDom) return win.__dshStCompat.virtualDom;
    if (win.__dshStVirtualDomBridge) return win.__dshStVirtualDomBridge;
    return null;
}

function createStCompatLwbBridge({ window: defaultWindow, lwbStreaming, lwbTasks } = {}) {
    const streamingMod = lwbStreaming || (typeof stLwbStreamingClient !== "undefined" ? stLwbStreamingClient : null);
    const tasksMod = lwbTasks || (typeof stLwbTasksClient !== "undefined" ? stLwbTasksClient : null);
    const sharedState = { variables: {} };

    function install(options) {
        const opts = options && typeof options === "object" ? options : {};
        const targetWindow = opts.window || defaultWindow || (typeof window !== "undefined" ? window : null);
        if (!targetWindow) {
            return { installed: false, yielded: false, streaming: null, tasks: null, getButtonActivatedTasks: function () { return []; }, dispose: function () {} };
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

        function getButtonActivatedTasksForWindow(w) {
            const win = w || targetWindow;
            if (tasksMod && typeof tasksMod.getButtonActivatedTasks === "function") {
                return tasksMod.getButtonActivatedTasks(win);
            }
            return [];
        }

        function dispose() {
            if (__dshStCompatLwbInstances.get(targetWindow) === instance) {
                __dshStCompatLwbInstances.delete(targetWindow);
            }
            try { if (tasks && typeof tasks.dispose === "function") tasks.dispose(); } catch (_) {}
            try { if (streaming && typeof streaming.uninstall === "function") streaming.uninstall(); } catch (_) {}
            tasks = null;
            streaming = null;
        }

        const winLwbNamespace = {
            state: winState,
            install: install,
            installStreaming: streamingMod ? streamingMod.installLwbStreaming : null,
            installTasksRuntime: tasksMod ? tasksMod.installLwbTasksRuntime : null,
            getButtonActivatedTasks: getButtonActivatedTasksForWindow,
            get streaming() { return streaming; },
            get tasks() { return tasks; },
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

        // Install streaming pool first so /xbgen & /xbgenraw are registered before init tasks execute.
        if (streamingMod && typeof streamingMod.installLwbStreaming === "function") {
            streaming = streamingMod.installLwbStreaming(targetWindow, opts.streamingOptions || {});
        }
        if (tasksMod && typeof tasksMod.installLwbTasksRuntime === "function") {
            tasks = tasksMod.installLwbTasksRuntime(targetWindow, opts.tasksOptions || {});
        }

        const instance = {
            installed: Boolean((streaming && streaming.installed) || (tasks && tasks.installed)),
            yielded: Boolean((streaming ? streaming.yielded : true) && (tasks ? tasks.yielded : true)),
            streaming: streaming,
            tasks: tasks,
            state: winState,
            getButtonActivatedTasks: getButtonActivatedTasksForWindow,
            dispose: dispose,
        };
        __dshStCompatLwbInstances.set(targetWindow, instance);
        return instance;
    }

    return {
        state: sharedState,
        install: install,
        installStreaming: streamingMod ? streamingMod.installLwbStreaming : null,
        installTasksRuntime: tasksMod ? tasksMod.installLwbTasksRuntime : null,
        getButtonActivatedTasks: function (w) {
            const win = w || defaultWindow || (typeof window !== "undefined" ? window : null);
            return tasksMod && typeof tasksMod.getButtonActivatedTasks === "function"
                ? tasksMod.getButtonActivatedTasks(win)
                : [];
        },
        get streaming() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.streaming : null;
        },
        get tasks() {
            const active = defaultWindow ? __dshStCompatLwbInstances.get(defaultWindow) : null;
            return active ? active.tasks : null;
        },
    };
}

function registerStCompatHostBridge({ window: targetWindow, virtualDom, lwbStreaming, lwbTasks }) {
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
