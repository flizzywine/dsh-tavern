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
