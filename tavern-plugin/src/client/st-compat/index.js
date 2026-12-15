// Unified client-side SillyTavern compatibility assembly facade.
// Centralizes:
// 1. Canonical ST_TAVERN_EVENTS registry (st-compat/tavern-events.js)
// 2. Host HTTP fetch interception layering (st-compat/http-interceptor.js beneath modules/script-card-update.js)
// 3. Host Virtual DOM bridge publication (window.__dshStCompat.virtualDom & legacy window.__dshStVirtualDomBridge alias)

// @include st-compat/tavern-events.js
// @include st-compat/http-interceptor.js
// @include st-compat/esm-shim.js

function resolveStVirtualDomBridge(hostWindow) {
    const win = hostWindow || (typeof window !== "undefined" ? window : null);
    if (!win) return null;
    if (win.__dshStCompat && win.__dshStCompat.virtualDom) return win.__dshStCompat.virtualDom;
    if (win.__dshStVirtualDomBridge) return win.__dshStVirtualDomBridge;
    return null;
}

function registerStCompatHostBridge({ window: targetWindow, virtualDom }) {
    const virtualDomBridge = Object.freeze({
        install: virtualDom.installStVirtualDomHost,
        sync: virtualDom.syncStVirtualDomState,
        notifyNewChat: virtualDom.notifyStVirtualDomNewChat,
        subscribeExtensionsMenuItems: virtualDom.subscribeStExtensionsMenuItems,
        getExtensionsMenuItems: virtualDom.getStExtensionsMenuItems,
        uninstall: virtualDom.uninstallStVirtualDomHost,
        resolveSendButton: virtualDom.resolveStVirtualSendButton,
    });
    const hostBridge = Object.freeze({
        events: ST_TAVERN_EVENTS,
        virtualDom: virtualDomBridge,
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
