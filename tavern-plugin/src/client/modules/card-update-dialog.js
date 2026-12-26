function tavernCardUpdateMetadata(document) {
    const raw = document && (document.raw || document);
    const card = raw && (raw.data || raw) || {};
    return { name: String(card.name || ''), version: String(card.character_version || '').trim() };
}

// A PNG or JSON card's name and version, read in the browser. A card archive is read by the server
// (previewCardUpload), which also lists the installed packs it carries another version of.
async function readTavernCardUpdateMetadata(file) {
    const limit = 2 * 1024 * 1024;
    if (file.size > (/\.png$/i.test(file.name) ? 16 * limit : limit)) throw new Error((globalThis.__dshTavernT?.("cardUpdateDialog.2519dc5e") ?? "此文件将在更新时读取版本"));
    const payload = await parseCardFile(file);
    const text = payload.kind === 'png' ? new TextDecoder().decode(Uint8Array.from(atob(payload.b64), c => c.charCodeAt(0))) : payload.text;
    return tavernCardUpdateMetadata(JSON.parse(text));
}

// The installed packs of one decision all go the same way: 'update' (完全替换) or 'merge' (增量更新).
function tavernCardPackDecisions(packs, way) {
    return Object.fromEntries(packs.map(pack => [pack.packId, way]));
}

// The packs as 舞台设置 lists them: name and what each holds (packUi.PackPreviewList, read from the installed version).
function TavernCardPackList(props) {
    const h = React.createElement;
    usePackRevision(cardZipServiceReady);
    React.useEffect(() => galStageHold(), []);
    const staged = packUi.stageScope.use(), binding = useCardPackBinding(null, cardZipServiceReady() ? packClient() : null, '', true);
    return staged && binding ? h(packUi.PackPreviewList, { binding, packs: props.packs })
        : h('ul', { className: 'ap-pack-list' }, props.packs.map(pack => h('li', { key: pack.packId, className: 'ap-pack-row' }, pack.title)));
}

// 更新人物卡 (card library › 批量管理 › 更新) and 导入人物卡 (mode 'import',
// only when the card carries another version of an installed pack).
//   current {name, version, cover}, incoming {name, version, cover} (null while the file is read: loading),
//   packs [{packId, title, choices, removed}], way / onWay, file / pick, result (after the update) / revert.
//   request {source, changes[], current, incoming} instead of a file: the card's own script asks for this update (script-card-update.js).
function TavernCardUpdateDialog(props) {
    return React.createElement(tavernModernUi.overlays.CardUpdateDialogUi, { ...props, PackList: TavernCardPackList });
}

// 人物卡库 › 批量管理 › 更新: open(path, name) picks the new file; the dialog shows once a file is chosen. An archive is
// uploaded and read at once (previewTavernCardArchive) so its packs show before 更新; 撤回 takes the update back
// (revertCardUpdate). onChanged(path) after an update or 撤回. `input` is the hidden file picker, `element` the dialog.
// start(path, name, file) with a file already chosen (the cover's upload button) skips the picker.
function useTavernCardUpdate({ call, onChanged }) {
    const h = React.createElement, [state, setState] = React.useState(null), picker = React.useRef(null), latest = React.useRef(null), ticket = React.useRef(0);
    latest.current = state;
    const patch = next => setState(value => value && { ...value, ...next });
    const message = error => String(error?.message || error);
    const discard = stage => { if (stage?.uploadId) call('discardCardUpload', { uploadId: stage.uploadId }).catch(() => {}); };
    async function choose(file) {
        const mine = ++ticket.current, before = latest.current;
        discard(before?.stage);
        setState(value => ({ target: value.target, name: value.name, current: value.current, file, stage: null, way: 'update', error: '', result: null, busy: false }));
        try {
            const stage = isTavernCardPackArchive(file) ? await previewTavernCardArchive(file, call)
                : { card: await readTavernCardUpdateMetadata(file).catch(() => ({ name: '', version: '' })), packs: [] };
            if (mine === ticket.current) patch({ stage }); else discard(stage);
        } catch (error) {
            if (mine !== ticket.current) return;
            if (error?.code === 'TAVERN_CARD_IMPORT_CANCELLED') setState(null); else patch({ error: message(error) });
        }
    }
    async function replace() {
        const s = latest.current;
        patch({ busy: true, error: '' });
        try {
            const reply = await commitTavernCardFile(s.file, s.stage.uploadId ? s.stage : null, call, { replacePath: s.target, packDecisions: tavernCardPackDecisions(s.stage.packs, s.way) });
            await onChanged(s.target);
            const updated = await call('getCard', { path: s.target }).catch(() => null);
            patch({ busy: false, result: { ...reply.card, version: updated ? tavernCardUpdateMetadata(updated.card).version : '' } });
        } catch (error) { patch({ busy: false, error: message(error) }); }
    }
    async function revert() {
        const s = latest.current;
        patch({ busy: true, error: '' });
        try { await call('revertCardUpdate', { updateId: s.result.updateId }); await onChanged(s.target); setState(null); }
        catch (error) { patch({ busy: false, error: message(error) }); }
    }
    function close() {
        const s = latest.current;
        if (s?.busy) return;
        ticket.current++;
        if (s && !s.result) discard(s.stage);
        setState(null);
    }
    const open = Boolean(state && (state.file || state.result));
    return {
        open,
        start(target, name, file) {
            const cover = tavernCardImageUrl(target);
            setState({ target, name, current: null, file: null, stage: null, way: 'update', error: '', result: null, busy: false });
            if (file) void choose(file); else picker.current?.click();
            call('getCard', { path: target }).then(reply => tavernCardUpdateMetadata(reply.card), () => ({ name, version: '' }))
                .then(current => setState(value => value && value.target === target ? { ...value, current: { ...current, cover } } : value));
        },
        input: h('input', { ref: picker, type: 'file', accept: '.json,.png,.charx,.dshcard', style: { display: 'none' }, onChange: event => {
            const file = event.target.files?.[0]; event.target.value = '';
            if (file && latest.current) void choose(file);
        } }),
        element: open ? h(TavernCardUpdateDialog, { current: state.current || { name: state.name, version: '' }, incoming: state.stage?.card || null, packs: state.stage?.packs || [], packNotices: state.stage?.packNotices, scriptPacks: state.stage?.scriptPacks,
            way: state.way, onWay: way => patch({ way }), file: state.file, pick: () => picker.current?.click(), error: state.error, result: state.result, busy: state.busy,
            ready: Boolean(state.stage && state.current), close, replace, revert }) : null
    };
}

// 导入人物卡 when the card carries another version of an installed pack, or packs with program files: resolves to
// 'update' or 'merge', or null (取消).
function askTavernCardPackWay(file, staged) {
    if (typeof document === 'undefined' || !document.body) return Promise.resolve(null);
    if (typeof ReactDOMClient !== 'undefined' && ReactDOMClient?.createRoot && typeof tavernModernUi !== 'undefined' && tavernModernUi?.overlays?.askCardPackWayViaUi) {
        try { return tavernModernUi.overlays.askCardPackWayViaUi(ReactDOMClient, file, staged, TavernCardPackList); } catch (_) { /* use the legacy dialog */ }
    }
    return new Promise(resolve => {
        const container = document.createElement('div');
        document.body.append(container);
        const root = require('react-dom/client').createRoot(container);
        function Dialog() {
            const [way, setWay] = React.useState('update');
            function settle(value) { root.unmount(); container.remove(); resolve(value); }
            return React.createElement(TavernCardUpdateDialog, { mode: 'import', file, incoming: staged.card, packs: staged.packs, packNotices: staged.packNotices, scriptPacks: staged.scriptPacks, way, onWay: setWay, ready: true,
                close: () => settle(null), replace: () => settle(way) });
        }
        root.render(React.createElement(Dialog));
    });
}
