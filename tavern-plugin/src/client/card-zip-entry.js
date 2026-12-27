// @include modules/zip-files.js
function useCardZipImport(options) {
    const opts = options || {};
    const serial = React.useRef(0), lastUrl = React.useRef("");
    const [sheet, setSheet] = React.useState(null), [asking, setAsking] = React.useState(false), [busy, setBusy] = React.useState(false);
    const target = opts.target === undefined ? cardZipTarget : opts.target;
    // The pack service (same transport as 素材库 / 舞台设置); a binding exists only while a sheet is open. Only its
    // availability re-renders the caller (the sidebar and the card library are large), not every pack change.
    if (!opts.binding && typeof usePackRevision === "function") usePackRevision(cardZipServiceReady);
    const service = opts.binding ? opts.binding.service : typeof packClient === "function" ? packClient() : undefined;
    const open_ = !!sheet, sessionId = opts.sessionId || "";
    const binding = useCardPackBinding(opts.binding, service, sessionId, open_);
    const available = !!target && !!service;
    async function begin(file, url) {
        if (!target) throw new Error((globalThis.__dshTavernT?.("cardZipEntry.de701672") ?? "现在不能导入卡片 ZIP。"));
        if (!service) throw new Error((globalThis.__dshTavernT?.("cardZipEntry.aff5a733") ?? "舞台素材还没准备好，请稍后再试。"));
        if (busy) return;
        setBusy(true);
        try { const reserved = await target.reserve(file); setSheet({ key: "card-zip-" + (++serial.current), file, url, path: reserved.path, release: reserved.release }); }
        catch (err) { throw new Error(cardZipErrorText(err)); }
        finally { setBusy(false); }
    }
    function release(current) { if (current) Promise.resolve().then(function () { return current.release && current.release(); }).catch(function () {}); }
    function cancel(current) { setSheet(null); release(current); }
    function finish(current) {
        setSheet(null);
        if (typeof notifyTavernDataChanged === "function") notifyTavernDataChanged(["cards"], "cards");
        if (opts.onDone) opts.onDone(current.path);
    }
    const api = {
        available, busy,
        openFile: function (file) { return begin(file, null); },
        openUrl: function () { if (!busy) setAsking(true); },
        // An address typed into 人物卡库's 「导入」 menu: the 从网址导入卡 sheet with it, read at once.
        openAddress: function (url) { if (!busy) { lastUrl.current = url; setAsking("read"); } }
    };
    const ui = typeof packUi === "object" && packUi ? packUi : opts.views;
    const h = React.createElement;
    // Both sheets portal themselves into the top layer (Modal → TopLayer, .ap-ui tokens).
    const element = h(React.Fragment, null,
        asking && ui && ui.CardUrlSheet ? h(ui.CardUrlSheet, { initial: lastUrl.current, busy, autoRead: asking === "read",
            onClose: function () { setAsking(false); },
            onRead: async function (url) { lastUrl.current = url; await begin(null, url); setAsking(false); } }) : null,
        sheet && binding && ui ? h(ui.CardImportSheet, { key: sheet.key, binding, path: sheet.path, file: sheet.file, url: sheet.url,
            // 「换一个文件」 picks again; for an address it reopens the address sheet with the address to correct.
            onPick: sheet.url ? function () { cancel(sheet); setAsking(true); } : opts.pickFile ? function () { cancel(sheet); opts.pickFile(); } : null,
            onClose: function () { cancel(sheet); },
            onDone: function () { finish(sheet); } }) : null);
    return { api, element };
}
// The 人物卡库 tab (registerTab wraps the host component): the host renders with `forkCardZip`, the sheets beside it.
function CardLibraryWithZip(props) {
    const hostProps = props.hostProps || {}, picker = React.useRef(null);
    const zip = useCardZipImport({ target: props.target, binding: props.binding, views: props.views, sessionId: hostProps.scope && hostProps.scope.sessionId || "",
        pickFile: function () { if (picker.current) picker.current(); },
        // The host tab opens a card named in its tab meta (card-library.js requestedPath).
        onDone: function (path) { const sidebar = hostProps.ctx && hostProps.ctx.betterSidebar; if (path && sidebar && hostProps.tab) sidebar.updateTab(hostProps.tab.id, { meta: { cardPath: path } }); } });
    const h = React.createElement, forkCardZip = props.target === null ? null : Object.assign({}, zip.api, { pickerRef: picker });
    return h(React.Fragment, null, h(props.host, Object.assign({}, hostProps, { forkCardZip })), zip.element);
}
