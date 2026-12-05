// one 「导入人物卡」 for every card a new user may hold — PNG / JSON
// card files go through the host importer as before, a card ZIP (by name, or a renamed file with a ZIP header) opens the
// 导入卡片 sheet (CardImportSheet, asset-pack-ui.js) for a new card. 「从网址导入卡」 sits beside it and opens the
// small 从网址导入卡 sheet (CardUrlSheet); reading the address happens in the same 导入卡片 sheet, so a download failure
// (404, no network, not a card, too large) is one plain line there with 「换一个网址」 / 「重试」.
//
// useCardZipImport(options) owns the reservation, the pack binding and both sheets; the 人物卡库 tab (through the
// registerTab wrapper below, tab-icons.js) and the 游玩 card picker (sidebar.js) each use it. The host components
// get `forkCardZip` = {openFile(file), openUrl(), openAddress(url), busy, available}; `openFile` rejects with a plain sentence.
// `openExample` is 「导入示例卡：大肥鱼」: the 从网址导入卡 sheet with the example's address, read at once (as if pasted and
// 读取 pressed), so progress, failures and 「换一个网址」/「重试」 are the pasted-address ones.
//
// Reservations allocate an identity, not a placeholder; ZIP validation stays in the import sheet.
const cardZipTarget = {
    async reserve() {
        const reserved = await rpc('reserveCardZipTarget', {});
        return { path: reserved.path, release: () => rpc('releaseCardZipTarget', { path: reserved.path }) };
    }
};
// A card ZIP by its name; a file named neither .png nor .json is sniffed for the ZIP header (4 bytes, never the whole file).
async function isCardZip(file) {
    const name = String(file && file.name || "");
    if (!file) return false;
    if (/\.zip$/i.test(name)) return true;
    // The picker routes native card formats by extension so encrypted .dshcard files can ask for their password.
    if (/\.(png|json|charx|dshcard)$/i.test(name) || typeof file.slice !== "function") return false;
    try { const head = new Uint8Array(await file.slice(0, 4).arrayBuffer()); return head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4; }
    catch (_) { return false; }
}
// A renamed native card still has a root card.json. Inspect just the ZIP directory before
// choosing between the native importer and the fork's pack-bundle import sheet.
async function nativeCardZipExtension(file) {
    try {
        const read = async (start, size) => new DataView(await file.slice(start, start + size).arrayBuffer());
        const tail = await read(Math.max(0, file.size - 65557), 65557);
        let end = tail.byteLength - 22;
        while (end >= 0 && (tail.getUint32(end, true) !== 0x06054b50 || end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)) end--;
        if (end < 0) return "";
        let size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true);
        if (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
            const extended = await read(Number(tail.getBigUint64(end - 12, true)), 56);
            if (extended.getUint32(0, true) !== 0x06064b50) return "";
            size = Number(extended.getBigUint64(40, true));
            offset = Number(extended.getBigUint64(48, true));
        }
        if (!Number.isSafeInteger(offset) || size > 64 * 1024 ** 2 || offset + size > file.size) return "";
        const directory = await read(offset, size), decoder = new TextDecoder();
        let card = false, dsh = false;
        for (let at = 0; at + 46 <= directory.byteLength;) {
            if (directory.getUint32(at, true) !== 0x02014b50) return "";
            const length = directory.getUint16(at + 28, true);
            if (at + 46 + length > directory.byteLength) return "";
            const name = decoder.decode(new Uint8Array(directory.buffer, at + 46, length));
            if (name === "card.json") card = true;
            if (name === "dsh.json") dsh = true;
            at += 46 + length + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
        }
        return card ? (dsh ? ".dshcard" : ".charx") : "";
    } catch (_) { return ""; }
}
async function splitCardFiles(files) {
    const cards = [], zips = [];
    for (const file of files || []) {
        if (!await isCardZip(file)) { cards.push(file); continue; }
        const extension = await nativeCardZipExtension(file);
        if (extension) cards.push(new File([file], file.name.replace(/\.[^.]+$/, "") + extension, { type: file.type, lastModified: file.lastModified }));
        else zips.push(file);
    }
    return { cards, zips };
}
function cardZipServiceReady() { return typeof packClient === "function" && !!packClient(); }
function cardZipErrorText(error) {
    const code = error && error.code || "";
    if (code === "DUPLICATE_ID") return (globalThis.__dshTavernT?.("cardZipEntry.bdc6cb3f") ?? "没能开始导入，请重试。");
    return playerErrorText(error, { fallback: (globalThis.__dshTavernT?.("cardZipEntry.bdc6cb3f") ?? "没能开始导入，请重试。") });
}
// The pack binding a card sheet opened from the card library works through (导入卡片, 导出 DSH 人物卡): the given one,
// else one over the pack service that exists only while `open`.
function useCardPackBinding(given, service, sessionId, open) {
    const binding = React.useMemo(function () {
        if (given) return given;
        if (!open || !service || typeof packTransport === "undefined" || !packTransport) return null;
        return createAssetPackBinding({ service, tts: typeof forkTtsScope !== "undefined" && forkTtsScope && forkTtsScope.get("ttsClient"), rpc: workbenchRpc(sessionId), settings: packTransport.settings,
            download: function (result, options) { return packTransport.download(result, options); }, pickSave: function (options) { return packTransport.pickSave(options); }, readExport: function (result) { return packTransport.bytes(result); },
            onUnavailable: function (fn) { return packTransport.onUnavailable(fn); } });
    }, [given, service, sessionId, open]);
    React.useEffect(function () { return function () { if (binding && binding !== given && binding.dispose) binding.dispose(); }; }, [binding]);
    return binding;
}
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
