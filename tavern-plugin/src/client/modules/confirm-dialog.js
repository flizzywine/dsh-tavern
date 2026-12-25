// Native alert/confirm can strand Electron's input focus; prompt is unsupported.
// Keep product dialogs in the DOM. Never replace window.confirm with a Promise:
// callers expecting a boolean would treat even a cancelled Promise as approval.
let activeTavernConfirmation = null;
// options: confirmText / cancelText, `title` (default 「确认操作」; the message is then the consequence), `danger` (the
// confirm button in the danger colour), `hide` (a kind of confirmation: offers 「以后不再显示」 and, once ticked, resolves true at once).
function askTavernConfirm(message, options) {
    const opts = options || {};
    if (typeof document === 'undefined' || opts.signal?.aborted || activeTavernConfirmation) return Promise.resolve(false);
    if (opts.hide && hiddenConfirms.has(opts.hide)) return Promise.resolve(true);
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.overlays?.askConfirmViaUi && tavernModernUi.getGlobalTavernUiController?.()) {
        const active = {};
        const controller = new AbortController();
        activeTavernConfirmation = active;
        const abort = () => controller.abort();
        opts.signal?.addEventListener('abort', abort, { once: true });
        window.addEventListener('pagehide', abort);
        window.addEventListener('popstate', abort);
        window.addEventListener('hashchange', abort);
        if (opts.signal?.aborted) abort();
        return Promise.resolve().then(() => tavernModernUi.overlays.askConfirmViaUi(message, { ...opts, signal: controller.signal }))
            .then(result => {
                if (!result?.confirmed || controller.signal.aborted || opts.signal?.aborted) return false;
                if (opts.hide && result.dontAskAgain) hiddenConfirms.hide(opts.hide);
                return true;
            }, () => false)
            .finally(() => {
                opts.signal?.removeEventListener('abort', abort);
                window.removeEventListener('pagehide', abort);
                window.removeEventListener('popstate', abort);
                window.removeEventListener('hashchange', abort);
                if (activeTavernConfirmation === active) activeTavernConfirmation = null;
            });
    }
    return new Promise(resolve => {
        const opener = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.className = 'dsh-tavern-prompt';
        dialog.setAttribute('aria-label', (globalThis.__dshTavernT?.("confirmDialog.3161d348") ?? "确认操作"));
        const panel = document.createElement('div');
        panel.className = 'dsh-tavern-prompt-panel';
        const title = document.createElement('div');
        title.className = 'dsh-tavern-prompt-title';
        title.textContent = opts.title || (globalThis.__dshTavernT?.("confirmDialog.3161d348") ?? "确认操作");
        const description = document.createElement('div');
        description.textContent = String(message);
        description.style.whiteSpace = 'pre-wrap';
        const actions = document.createElement('div');
        actions.className = 'dsh-tavern-prompt-actions';
        const cancel = document.createElement('button');
        cancel.type = 'button'; cancel.className = 'dsh-tavern-btn'; cancel.textContent = opts.cancelText || (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消");
        const confirm = document.createElement('button');
        confirm.type = 'button'; confirm.className = 'dsh-tavern-btn ' + (opts.danger ? 'danger' : 'primary'); confirm.textContent = opts.confirmText || (globalThis.__dshTavernT?.("common.b56d9ac6") ?? "确认");
        let hide = null;
        if (opts.hide) {
            hide = document.createElement('button');
            hide.type = 'button'; hide.className = 'dsh-tavern-prompt-hide'; hide.setAttribute('role', 'checkbox'); hide.setAttribute('aria-checked', 'false');
            const mark = document.createElement('span'); mark.className = 'dsh-tavern-prompt-hide-mark'; mark.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span'); label.textContent = (globalThis.__dshTavernT?.("common.11cfb160") ?? "以后不再显示");
            hide.append(mark, label);
            hide.addEventListener('click', () => hide.setAttribute('aria-checked', String(hide.getAttribute('aria-checked') !== 'true')));
            actions.append(hide);
        }
        actions.append(cancel, confirm); panel.append(title, description, actions); dialog.append(panel);
        let settled = false, closing = false, closeTimer = null, popOverlay = null;
        function commitClose(value, restoreFocus) {
            if (settled) return;
            settled = true;
            if (popOverlay) { popOverlay(); popOverlay = null; }
            if (closeTimer !== null) { window.clearTimeout(closeTimer); closeTimer = null; }
            opts.signal?.removeEventListener('abort', abort);
            window.removeEventListener('pagehide', abort);
            window.removeEventListener('popstate', abort);
            window.removeEventListener('hashchange', abort);
            window.removeEventListener('keydown', keepEscape, true);
            if (dialog.open) dialog.close();
            dialog.remove();
            if (activeTavernConfirmation === dialog) activeTavernConfirmation = null;
            if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
            resolve(value === true && !opts.signal?.aborted);
        }
        function finish(value, restoreFocus = true) {
            if (settled) return;
            const reduced = typeof dshReducedMotion === 'function'
                ? dshReducedMotion()
                : Boolean(document.documentElement && document.documentElement.getAttribute('data-dsh-motion') === 'reduced');
            const animateExit = restoreFocus && !closing && !reduced
                && typeof dialog.animate === 'function' && typeof window.setTimeout === 'function';
            if (!animateExit) {
                commitClose(value, restoreFocus);
                return;
            }
            closing = true;
            dialog.setAttribute('data-leaving', 'true');
            dialog.style.pointerEvents = 'none';
            closeTimer = window.setTimeout(() => commitClose(value, restoreFocus), 120);
        }
        function abort() { finish(false, false); }
        // Esc answers this box alone (its native cancel): a window under it (设置) that closes on Esc must not see it.
        function keepEscape(event) { if (event.key === 'Escape' && dialog.contains(event.target)) event.stopImmediatePropagation(); }
        cancel.addEventListener('click', () => finish(false));
        confirm.addEventListener('click', () => { if (hide?.getAttribute('aria-checked') === 'true') hiddenConfirms.hide(opts.hide); finish(true); });
        dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
        dialog.addEventListener('close', () => finish(false));
        dialog.addEventListener('click', event => { if (event.target === dialog) finish(false); });
        dialog.addEventListener('keydown', event => {
            // WebKit 可能先发 compositionend；此时仍不能把选字确认当成操作确认。
            if ((event.isComposing || event.keyCode === 229) && event.key === 'Enter') event.preventDefault();
        });
        opts.signal?.addEventListener('abort', abort, { once: true });
        window.addEventListener('pagehide', abort);
        window.addEventListener('popstate', abort);
        window.addEventListener('hashchange', abort);
        window.addEventListener('keydown', keepEscape, true);
        if (typeof overlayPush === 'function') {
            popOverlay = overlayPush({ nodes: () => [dialog], close: () => finish(false) });
        }
        activeTavernConfirmation = dialog;
        try { document.body.append(dialog); dialog.showModal(); cancel.focus(); }
        catch (_) { finish(false); }
    });
}

// Tie outstanding confirmations to the initiating component and session.
function useTavernConfirm(scope) {
    const state = React.useRef({ scope, mounted: true, pending: null });
    state.current.scope = scope;
    React.useLayoutEffect(() => {
        state.current.mounted = true;
        return () => {
            state.current.mounted = false;
            state.current.pending?.abort();
            state.current.pending = null;
        };
    }, [scope]);
    return async (message, options) => {
        const owner = state.current;
        if (!owner.mounted || owner.scope !== scope || owner.pending) return false;
        const controller = new AbortController();
        owner.pending = controller;
        try {
            const accepted = await askTavernConfirm(message, { ...options, signal: controller.signal });
            return accepted && owner.mounted && owner.scope === scope && !controller.signal.aborted;
        } finally {
            if (owner.pending === controller) owner.pending = null;
        }
    };
}
