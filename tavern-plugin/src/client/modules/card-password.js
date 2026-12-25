let activeTavernCardPassword = null;
function askTavernCardPassword(options = {}) {
    if (activeTavernCardPassword || typeof document === 'undefined') return Promise.resolve(null);
    if (document.body && typeof ReactDOMClient !== 'undefined' && ReactDOMClient?.createRoot && typeof tavernModernUi !== 'undefined' && tavernModernUi?.overlays?.askCardPasswordViaUi) {
        const active = {};
        activeTavernCardPassword = active;
        try {
            return Promise.resolve(tavernModernUi.overlays.askCardPasswordViaUi(ReactDOMClient, options))
                .catch(() => null)
                .finally(() => { if (activeTavernCardPassword === active) activeTavernCardPassword = null; });
        } catch (_) { activeTavernCardPassword = null; }
    }
    return new Promise(resolve => {
        const opener = document.activeElement;
        const dialog = document.createElement('dialog'); dialog.className = 'dsh-tavern-prompt';
        const panel = document.createElement('form'); panel.className = 'dsh-tavern-prompt-panel';
        const title = document.createElement('div'); title.className = 'dsh-tavern-prompt-title';
        title.textContent = options.confirm ? (globalThis.__dshTavernT?.("cardPassword.1460549c") ?? "设置人物卡密码") : (globalThis.__dshTavernT?.("cardPassword.bc1190ed") ?? "输入人物卡密码");
        dialog.setAttribute('aria-label', title.textContent);
        const description = document.createElement('div'); description.textContent = options.name || (globalThis.__dshTavernT?.("cardPassword.2e1890bf") ?? "加密人物卡");
        const message = document.createElement('div'); message.setAttribute('role', 'alert'); message.textContent = options.error || '';
        const field = document.createElement('input'); field.type = 'text'; field.required = true;
        field.autocomplete = options.confirm ? 'new-password' : 'current-password'; field.setAttribute('aria-label', (globalThis.__dshTavernT?.("cardPassword.c839a8ff") ?? "密码"));
        field.placeholder = (globalThis.__dshTavernT?.("cardPassword.c839a8ff") ?? "密码"); field.style.width = '100%'; field.style.boxSizing = 'border-box';
        panel.append(title, description, field);
        const actions = document.createElement('div'); actions.className = 'dsh-tavern-prompt-actions';
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'dsh-tavern-btn'; cancel.textContent = (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消");
        const submit = document.createElement('button'); submit.type = 'submit'; submit.className = 'dsh-tavern-btn primary'; submit.textContent = options.action || (options.confirm ? (globalThis.__dshTavernT?.("cardPassword.a62520e0") ?? "加密并下载") : (globalThis.__dshTavernT?.("cardPassword.7d441025") ?? "解锁并导入"));
        actions.append(cancel, submit); panel.append(message, actions); dialog.append(panel);
        let finished = false;
        function finish(value) {
            if (finished) return; finished = true;
            field.value = '';
            window.removeEventListener('pagehide', abort);
            window.removeEventListener('popstate', abort);
            if (dialog.open) dialog.close(); dialog.remove(); activeTavernCardPassword = null;
            if (opener?.isConnected) opener.focus({ preventScroll: true });
            resolve(value);
        }
        function abort() { finish(null); }
        cancel.addEventListener('click', abort);
        dialog.addEventListener('cancel', event => { event.preventDefault(); abort(); });
        dialog.addEventListener('close', abort);
        panel.addEventListener('submit', event => {
            event.preventDefault();
            if (!field.value) { message.textContent = (globalThis.__dshTavernT?.("cardPassword.713b7382") ?? "请输入密码"); field.focus(); return; }
            finish(field.value);
        });
        dialog.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault(); });
        window.addEventListener('pagehide', abort); window.addEventListener('popstate', abort);
        activeTavernCardPassword = dialog;
        try { document.body.append(dialog); dialog.showModal(); field.focus(); } catch (_) { abort(); }
    });
}

function beginTavernCardImportProgress(name, options = {}) {
    if (typeof document === 'undefined' || !document.body) return { update() {}, close() {} };
    if (typeof ReactDOMClient !== 'undefined' && ReactDOMClient?.createRoot && typeof tavernModernUi !== 'undefined' && tavernModernUi?.overlays?.beginCardImportProgressViaUi) {
        try { return tavernModernUi.overlays.beginCardImportProgressViaUi(ReactDOMClient, name, options); } catch (_) { /* use the legacy dialog */ }
    }
    const dialog = document.createElement('dialog'); dialog.className = 'dsh-tavern-prompt';
    dialog.style.cssText = 'inset:0;margin:auto;height:fit-content;max-height:calc(100vh - 32px);max-width:calc(100vw - 32px)';
    dialog.setAttribute('aria-label', options.title || (globalThis.__dshTavernT?.("cardPassword.dd26f63d") ?? "正在导入人物卡"));
    const panel = document.createElement('div'); panel.className = 'dsh-tavern-prompt-panel';
    const title = document.createElement('div'); title.className = 'dsh-tavern-prompt-title'; title.textContent = options.title || (globalThis.__dshTavernT?.("cardPassword.dd26f63d") ?? "正在导入人物卡");
    const filename = document.createElement('div'); filename.textContent = name; filename.style.overflowWrap = 'anywhere';
    const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:12px;margin:16px 0';
    const spinner = document.createElement('span'); spinner.className = 'dsh-tavern-card-import-progress-spinner'; spinner.setAttribute('aria-hidden', 'true');
    spinner.style.cssText = 'display:block;width:24px;height:24px;box-sizing:border-box;flex:none;border:3px solid #ccc;border-top-color:#c77855;border-radius:50%';
    const reduced = typeof dshReducedMotion === 'function' ? dshReducedMotion() : document.documentElement?.getAttribute?.('data-dsh-motion') === 'reduced';
    const animation = reduced ? undefined : spinner.animate?.([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 800, iterations: Infinity });
    const status = document.createElement('div'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.textContent = (globalThis.__dshTavernT?.("common.420096b1") ?? "正在准备导入…");
    const hint = document.createElement('div'); hint.textContent = (globalThis.__dshTavernT?.("cardPassword.7492cdf7") ?? "大卡包可能需要一会儿，请保持页面打开。");
    row.append(spinner, status); panel.append(title, filename, row, hint); dialog.append(panel);
    dialog.addEventListener('cancel', event => event.preventDefault());
    document.body.append(dialog); dialog.showModal();
    return { update(value) { status.textContent = value; }, close() { animation?.cancel(); if (dialog.open) dialog.close(); dialog.remove(); } };
}

async function importTavernPasswordCard(run, name, cleanup, askPassword = askTavernCardPassword) {
    let password;
    try {
        for (;;) {
            try { return await run(password); }
            catch (error) {
                if (!['TAVERN_CARD_PASSWORD_REQUIRED', 'TAVERN_CARD_PASSWORD_INVALID'].includes(error?.code)) throw error;
                password = await askPassword({ name, error: error.code === 'TAVERN_CARD_PASSWORD_INVALID' ? error.message : '' });
                if (password === null) {
                    if (cleanup) await cleanup();
                    throw Object.assign(new Error((globalThis.__dshTavernT?.("common.598c9bb5") ?? "已取消人物卡导入")), { code: 'TAVERN_CARD_IMPORT_CANCELLED' });
                }
            }
        }
    } finally { password = undefined; }
}

async function encryptTavernCardFile(file, call, decrypt = false) {
    const password = decrypt ? undefined : await askTavernCardPassword({ name: file.name, confirm: true });
    if (!decrypt && password === null) return null;
    const response = await fetch('/api/dsh-tavern/card-upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const reply = await response.json();
    if (!reply?.ok) throw new Error(reply?.error || (globalThis.__dshTavernT?.("cardPassword.a1841a9f") ?? "人物卡上传失败"));
    try {
        if (decrypt) return await importTavernPasswordCard(value => call('decryptCardUpload', { uploadId: reply.uploadId, name: file.name, password: value }), file.name, () => call('discardCardUpload', { uploadId: reply.uploadId }), options => askTavernCardPassword({ ...options, action: (globalThis.__dshTavernT?.("cardPassword.36bf2c85") ?? "解密并下载") }));
        return await call('encryptCardUpload', { uploadId: reply.uploadId, name: file.name, password });
    }
    catch (error) { await call('discardCardUpload', { uploadId: reply.uploadId }).catch(() => {}); throw error; }
}
