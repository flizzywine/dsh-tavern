// The library gives unlabelled copies a number while keeping the card's own name.
function cardLibraryDisplayName(card, displayName = card.displayName) {
    if (displayName) return displayName;
    const suffix = String(card.path || '').match(/ ([\(][1-9]\d*[\)])\.json$/i);
    return card.name + (suffix ? suffix[1] : '');
}

// Without the pack service (no stage package) the card page's one 「导出」 (its ⋯ › 导出) lists these formats; 加密导出 is last.
function cardExportFormats(hasImage, exportFile, encrypt) {
    return [
        { label: (globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"), note: (globalThis.__dshTavernT?.("cardLibrary.931fcf22") ?? "可打包素材和插件"), run: () => exportFile("dshcard") },
        { label: "JSON", note: (globalThis.__dshTavernT?.("cardLibrary.8ab4e225") ?? "卡片数据"), run: () => exportFile("json") },
        { label: "PNG", note: hasImage === false ? (globalThis.__dshTavernT?.("cardLibrary.103b842a") ?? "需要封面") : (globalThis.__dshTavernT?.("cardLibrary.81b9c3c4") ?? "封面和卡片数据"), disabled: hasImage === false, run: () => exportFile("png") },
        { label: (globalThis.__dshTavernT?.("cardLibrary.0d3cf028") ?? "加密导出…"), note: (globalThis.__dshTavernT?.("cardLibrary.e4bf4641") ?? "DSH 人物卡，设置密码"), run: encrypt }];
}

// One long text of the card page (角色描述, 开场白 …): a row that reads › label · its first line; open, the whole text reads as
// plain prose (no box), and ✎ (or a double click) turns it into the field, which saves when it is left.
function CardTextFold(props) {
    const modern = typeof tavernModernUi !== 'undefined' && tavernModernUi && tavernModernUi.workbenches && tavernModernUi.workbenches.CardLibrary;
    if (modern && modern.CardTextFoldUi) return React.createElement(modern.CardTextFoldUi, Object.assign({}, props, {
        InlineField,
        editLabel: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.99341213", { p0: props.label }) : ("编辑" + props.label)),
        editTitle: (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")
    }));
    return React.createElement(CardTextFoldLegacy, props);
}
function CardTextFoldLegacy({ label, value, open, onToggle, onCommit, disabled }) {
    const h = React.createElement, [editing, setEditing] = React.useState(false);
    const preview = String(value || "").replace(/\s+/g, " ").trim();
    return h("div", { className: "dsh-card-fold", "data-open": open || undefined },
        h("div", { className: "dsh-card-fold-row" },
            h("button", { type: "button", className: "dsh-card-fold-head", "aria-expanded": open, onClick: () => { if (open) setEditing(false); onToggle(); } },
                h(packUi.Glyph, { name: "chevRight" }), h("span", { className: "dsh-card-fold-label" }, label),
                h("span", { className: "dsh-card-fold-preview" }, open ? "" : preview)),
            open && !editing && !disabled ? h("button", { type: "button", className: "ap-icon-button dsh-card-fold-edit", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.99341213", { p0: label }) : ("编辑" + label)), title: (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑"), onClick: () => setEditing(true) }, h(packUi.Glyph, { name: "edit" })) : null),
        open ? h("div", { className: "dsh-card-fold-body", onBlur: event => { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(() => setEditing(false), 0); } },
            editing ? h(InlineField, { kind: "text", multiline: true, lines: true, wide: true, hideLabel: true, label, value, autoEdit: true, onCommit })
                : h("div", { className: "dsh-card-fold-text", onDoubleClick: disabled ? undefined : () => setEditing(true) }, value)) : null);
}

// 素材包: the stage packs this card binds (its stage settings' boundPackIds), named from the pack list; null without the
// stage package. A row opens the pack in 舞台素材, whose ‹ comes back here.
function useCardStagePacks(cardPath) {
    const service = typeof packClient === "function" ? packClient() : undefined, [packs, setPacks] = React.useState(null);
    React.useEffect(() => {
        if (!service || !cardPath) { setPacks(null); return; }
        let live = true;
        Promise.all([rpc("getCardAssetBindings", { path: cardPath, metadataOnly: true }), service.listPackSummaries()]).then(([card, rows]) => {
            // a card without the stage extension has no 素材包 section (its 画风 row needs the extension too).
            if (!(card && card.extension)) { if (live) setPacks(null); return; }
            const ids = card.extension.assetBindings && card.extension.assetBindings.boundPackIds || [];
            const byId = new Map((rows || []).map(row => [row.packId || row.manifest && row.manifest.id, row]));
            if (live) setPacks(ids.map(id => { const row = byId.get(id), manifest = row && row.manifest || {};
                return { id, name: row ? row.name || manifest.name || id : id, note: row ? row.description || manifest.description || "" : (globalThis.__dshTavernT?.("cardLibrary.d1ce3d00") ?? "本机没有这个素材包"), missing: !row }; }));
        }, () => { if (live) setPacks(null); });
        return () => { live = false; };
    }, [cardPath, !!service]);
    return packs;
}
function openCardStagePack(packId, sessionId) {
    packNav.go({ packId, back: { label: (globalThis.__dshTavernT?.("cardLibrary.b72f199d") ?? "人物卡库"), open: () => openSidebarTab("dsh-tavern:cards", sessionId).catch(error => navFailed((globalThis.__dshTavernT?.("cardLibrary.1aa49159") ?? "返回人物卡库"), error)) } });
    openSidebarTab("dsh-asset-library:library", sessionId).catch(error => navFailed((globalThis.__dshTavernT?.("common.284ef402") ?? "打开舞台素材"), error));
}

// 人物卡库's one 「导入」 (the ⤓ of 舞台素材's 获取素材包): 选择本地文件… first, with a folder (the system file picker, several at
// once; on a phone with a download folder the 从手机下载目录导入 sheet); with the card ZIP entry, 从网址导入… a quieter row
// that opens a box for a card's address in its place (pasted or typed; Enter reads it). Opening the menu focuses the first row.
function CardImportMenu({ disabled, pickFile, openAddress }) {
    const h = React.createElement, popup = useInlinePopup(), [address, setAddress] = React.useState(""), [typing, setTyping] = React.useState(false);
    const label = (globalThis.__dshTavernT?.("common.0d4948c9") ?? "导入人物卡");
    function read() { const url = address.trim(); if (!url) return; popup.close(false); setAddress(""); setTyping(false); openAddress(url); }
    if (!openAddress) return dshCardIconButton({ icon: dshCardIcon("download", 15), label, disabled, onClick: pickFile });
    const toggle = () => { if (!popup.open) setTyping(false); popup.setOpen(!popup.open); };
    return h("span", { className: "fork-inline-anchor", ref: popup.root, onKeyDown: popup.keys },
        dshCardIconButton({ ref: popup.trigger, icon: dshCardIcon("download", 15), label, disabled, "aria-haspopup": "menu", "aria-expanded": popup.open, onClick: toggle }),
        popup.open ? popup.layer({ className: "fork-inline-pop dsh-tavern-card-import-pop dsh-card-native-menu", role: "menu", "aria-label": label, onKeyDown: typing ? undefined : inlineMenuKeys },
            h("button", { type: "button", role: "menuitem", className: "fork-inline-option dsh-tavern-card-import-file", onClick: () => { popup.close(false); pickFile(); } }, dshCardIcon("folder", 15), (globalThis.__dshTavernT?.("cardLibrary.c0d0b19b") ?? "选择本地文件…")),
            typing ? h("div", { className: "dsh-tavern-card-import-url" },
                dshCardInput({ type: "url", "aria-label": (globalThis.__dshTavernT?.("cardLibrary.422e77ce") ?? "卡片网址"), placeholder: (globalThis.__dshTavernT?.("cardLibrary.4c468e71") ?? "粘贴卡片网址"), value: address, onChange: event => setAddress(event.target.value), spellCheck: false, autoFocus: true,
                    onKeyDown: event => { if (event.key === "Enter") { event.preventDefault(); read(); } } }),
                dshCardButton({ variant: "primary", size: "sm", disabled: !address.trim(), onClick: read }, (globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入")))
                : h("button", { type: "button", role: "menuitem", className: "fork-inline-option", onClick: () => setTyping(true) }, dshCardIcon("link", 15), (globalThis.__dshTavernT?.("cardLibrary.6229cfd9") ?? "从网址导入…"))) : null);
}

// The cover's upload button takes either a picture (the new cover) or a card file (更新). A PNG is a card when it
// carries card data (chara / ccv3, what 导入 reads); a PNG without it can only be a picture, so it becomes the cover.
async function cardCoverFileIsCard(file) {
    const name = String(file.name || '').toLowerCase();
    if (/\.(json|dshcard|charx)$/.test(name)) return true;
    if (!name.endsWith('.png')) return false;
    return parseCardFile(file).then(() => true, () => false);
}

// The cover's one upload flow, for the cover's button on the card page and 「上传封面…」 in the card's menu: pick(card) opens
// the file picker; a card file opens 更新 with it (update.start), a picture opens 调整封面 (the asset library's ImageFramer at
// the cover's 3:4, the shape the library shows) and only 使用这张 writes it (setCardCover); 取消 / Esc leave the cover as it
// was. The crop keeps the picture's own pixels (never enlarged), its longer side at most COVER_FRAME_LIMIT. `saving` is the
// card whose new cover is being written; `input` is the hidden picker, `element` the dialog.
const COVER_FRAME_ASPECT = 3 / 4, COVER_FRAME_LIMIT = 2160;
function useTavernCardCover({ update, displayName, onChanged, onError }) {
    const h = React.createElement, input = React.useRef(null), target = React.useRef(null);
    const [framing, setFraming] = React.useState(null), [saving, setSaving] = React.useState("");
    async function choose(card, file) {
        onError("");
        if (await cardCoverFileIsCard(file)) { update.start(card.path, displayName(card), file); return; }
        setFraming({ card, file });
    }
    async function write(card, file) {
        setFraming(null); setSaving(card.path);
        try {
            await rpc("setCardCover", { path: card.path, image: bytesToBase64(new Uint8Array(await file.arrayBuffer())) });
            noteTavernCardCoverChanged(card.path);
            await onChanged(card.path);
        } catch (err) { onError(String(err && err.message || err)); }
        finally { setSaving(""); }
    }
    return {
        saving,
        pick(card) { if (saving) return; target.current = card; input.current?.click(); },
        input: h("input", { ref: input, type: "file", accept: TAVERN_CARD_FILE_ACCEPT, hidden: true, onChange: event => {
            const file = event.target.files?.[0]; event.target.value = "";
            if (file && target.current) void choose(target.current, file);
        } }),
        element: framing ? h(packUi.Modal, { title: "调整封面", className: "ap-framer-modal dsh-card-cover-framer", closable: false, onClose: () => setFraming(null) },
            h(packUi.ImageFramer, { key: framing.file.name + framing.file.size, file: framing.file, aspect: COVER_FRAME_ASPECT, limit: COVER_FRAME_LIMIT,
                onCancel: () => setFraming(null), onDone: file => { void write(framing.card, file); } })) : null
    };
}

// Over the cover's bottom-right corner, half see-through; a quiet spinner while the new cover is saved.
function CardCoverUpload({ onUpload, saving, disabled }) {
    const h = React.createElement;
    return h('button', { type: 'button', className: 'dsh-card-cover-upload', disabled: disabled || saving, 'aria-label': (globalThis.__dshTavernT?.("cardLibrary.0865f265") ?? "上传封面或人物卡"), title: (globalThis.__dshTavernT?.("cardLibrary.0865f265") ?? "上传封面或人物卡"), 'aria-busy': saving || undefined,
        onClick: onUpload }, saving ? h(Spinner) : h(packUi.Glyph, { name: 'upload' }));
}

// The world book list's bind action: a menu of the books that can still be bound (a search above 8); picking one binds it.
// `label` / `noun`: the 世界书 page binds a card with the same menu (绑定人物卡).
function WorldBookAddMenu({ choices, loading, disabled, onOpen, onPick, label = (globalThis.__dshTavernT?.("cardLibrary.7f390558") ?? "绑定世界书"), noun = (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"), text = "" }) {
    const h = React.createElement, popup = useInlinePopup({ focusSelector: "input" }), [query, setQuery] = React.useState("");
    const kit = typeof tavernModernUi !== "undefined" && tavernModernUi?.UI;
    const needle = query.trim().toLowerCase();
    const shown = needle ? choices.filter(choice => (choice.name + " " + choice.note).toLowerCase().includes(needle)) : choices;
    const toggle = () => { if (!popup.open) { setQuery(""); onOpen(); } popup.setOpen(!popup.open); };
    return h("div", { className: "fork-inline-anchor dsh-tavern-worldbook-add-anchor", ref: popup.root, onKeyDown: popup.keys },
        h(kit?.Button || "button", { ref: popup.trigger, type: "button", ...(kit ? { size: "sm", variant: "soft" } : { className: "dsh-tavern-worldbook-add-row" }), disabled, "aria-label": label, title: label,
            "aria-haspopup": "menu", "aria-expanded": popup.open, onClick: toggle,
            onKeyDown: event => { if (event.key === "ArrowDown" && !popup.open) { event.preventDefault(); toggle(); } } },
            h(InlineGlyph, { name: "plus" }), text || label),
        popup.open ? popup.layer({ className: "fork-inline-pop dsh-tavern-worldbook-add-pop", role: "menu", "aria-label": label, onKeyDown: inlineMenuKeys },
            choices.length > 8 ? h(SearchBox, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c32673a2", { p0: noun }) : ("搜索" + noun)), value: query, onChange: setQuery, className: "ap-search dsh-tavern-worldbook-add-search" }) : null,
            loading && !choices.length ? h("div", { className: "dsh-tavern-worldbook-add-loading" }, h(Spinner)) : null,
            !loading && !shown.length ? h(EmptyState, { compact: true, plain: !!needle, query: needle ? query : undefined, text: needle ? undefined : (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.c5d6740c", { p0: noun }) : ("没有可以绑定的" + noun)) }) : null,
            shown.map(choice => h("button", { key: choice.value, type: "button", role: "menuitem", className: "fork-inline-option", title: choice.name,
                onClick: () => { popup.close(true); onPick(choice.value); } },
                h("span", { className: "dsh-tavern-worldbook-add-name" }, choice.name), h("span", { className: "fork-inline-option-note" }, choice.note)))) : null);
}

		function createCardLibraryFeatureModule() {
		const cardWrites = createLibraryWriteQueue();
		function CardLibraryTab(props) {
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);

			const [cards, setCards] = React.useState([]);
			const [selectedPath, setSelectedPath] = React.useState("");
			const selectedPathRef = React.useRef("");
			selectedPathRef.current = selectedPath;
			const [card, setCard] = React.useState(null);
			const [staleRevision, setStaleRevision] = React.useState(null);
			const [loading, setLoading] = React.useState(false);
						const [busy, setBusy] = React.useState(false);
			const cardBatch = useCardBatchDeletion(cards, busy, setBusy, refreshCards, props.archiveSession);
			const organization = useLibraryOrganization(cards, busy, refreshCards, error => setError(error), cardBatch);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("cardLibrary.b72f199d") ?? "人物卡库"));
			const dshExport = useDshCardExport({ sessionId: props.scope && props.scope.sessionId || "" });
			// 更新 (card-update-dialog.js): a card replaced or put back is read again.
			const cardUpdate = useTavernCardUpdate({ call: rpc, onChanged: async function (path) {
				noteTavernCardCoverChanged(path);
				await refreshCards(); notifyTavernDataChanged(["cards"], "cards");
				if (path === selectedPathRef.current) loadCard(path);
			} });
			const cardCover = useTavernCardCover({ update: cardUpdate, displayName: cardLibraryDisplayName, onError: setError,
				onChanged: async function () { await refreshCards(); notifyTavernDataChanged(["cards"], "cards"); } });
			const importInput = React.useRef(null), mobileImport = React.useRef(null);
			const [importStatus, setImportStatus] = React.useState("");
			const actions = useTavernCardActions({ busy, setBusy, refresh: refreshCards, onError: setError, onNotice: setImportStatus, archiveSession: props.archiveSession,
				displayName: cardLibraryDisplayName, update: cardUpdate, uploadCover: cardCover.pick,
				// With the pack service 导出 is the one export sheet; without it the card's page keeps the format menu.
				exportCard: function (item) { if (dshExport.open) dshExport.open(item, { hasImage: item.hasImage }); else loadCard(item.path); },
				onDuplicated: function (path) { if (selectedPathRef.current) return loadCard(path); },
				onDeleted: function (path) { if (path === selectedPathRef.current) { cardRequest.current += 1; setSelectedPath(""); setCard(null); } },
				select: function (path) { if (selectedPathRef.current) clearCard(); cardBatch.begin([path]); } });
			const cardMenu = function (item) { return function (close) { return React.createElement(TavernCardMenu, { card: item, actions, organization, close }); }; };
			const [transferStatus, setTransferStatus] = React.useState("");
			const importing = React.useRef(false);
			const cardRequest = React.useRef(0);
			const visibleRef = React.useRef(Boolean(props.visible));
			const refreshModule = React.useRef(null);
			visibleRef.current = Boolean(props.visible);
			if (!refreshModule.current) refreshModule.current = createCardLibraryRefreshModule();
			const sessionMode = useTavernSessionMode(props.scope.sessionId);
			const requestedPath = props.tab && props.tab.meta && typeof props.tab.meta.cardPath === "string" ? props.tab.meta.cardPath : "";
			function refreshCards() {
				return rpcWithTimeout("listCards", {}).then(function (result) { setCards(result.cards || []); setError(""); return result.cards || []; }, function (err) { if (visibleRef.current) setError(String(err && err.message || err)); return []; });
			}
			function loadCard(path) {
				if (!path) { setSelectedPath(""); setCard(null); setLoading(false); return Promise.resolve(); }
				const request = ++cardRequest.current;
				if (path !== selectedPathRef.current) setCard(null);
				setSelectedPath(path); setLoading(true); setError("");
				return cardWrites.wait(path).then(function () {
					if (request !== cardRequest.current) return;
					return refreshModule.current.load(path, () => rpcWithTimeout("getCard", { path: path })).then(function (result) {
						if (request !== cardRequest.current) return;
						if (document.activeElement?.closest?.('.dsh-card-detail .fork-inline-field')) {
							setStaleRevision(result.card.fileRevision);
							return;
						}
						setStaleRevision(null);
						const next = result.card || null;
						const withPath = next ? Object.assign({}, next, { path: next.path || path }) : null;
						setCard(function (current) { return JSON.stringify(current) === JSON.stringify(withPath) ? current : withPath; });
					}, function (err) {
						if (request !== cardRequest.current) return;
						if (err?.code === 'NOT_FOUND') { setSelectedPath(''); setError('这张人物卡已删除'); }
						else setError(String(err && err.message || err));
						setCard(null);
					}).finally(function () { if (request === cardRequest.current) setLoading(false); });
				});
			}
			React.useEffect(function () {
				if (!props.visible) return function () { cardRequest.current += 1; refreshModule.current.dispose(); };
				refreshCards();
				function onData(event) {
					if (!tavernDataChangeAffects(event, ["cards"], "cards")) return;
					refreshCards().then(function (items) {
						if (!selectedPath || selectedPathRef.current !== selectedPath) return;
						if (!items.some(function (item) { return item.path === selectedPath; })) { setSelectedPath(""); setCard(null); return; }
						loadCard(selectedPath);
					});
				}
				function onActivate() { refreshModule.current.activate(function () { if (selectedPath) loadCard(selectedPath); else refreshCards(); }); }
				function onVisibility() { if (document.visibilityState === "visible") onActivate(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				window.addEventListener("focus", onActivate);
				document.addEventListener("visibilitychange", onVisibility);
				return function () {
					window.removeEventListener("dsh-tavern-data-changed", onData);
					window.removeEventListener("focus", onActivate);
					document.removeEventListener("visibilitychange", onVisibility);
					refreshModule.current.dispose();
				};
			}, [selectedPath, props.visible]);
			React.useEffect(function () {
				// Tab metadata supplies navigation requests. A local selection must not replay one.
				if (props.visible && requestedPath) loadCard(requestedPath);
			}, [requestedPath, props.visible]);
			function clearCard() {
				cardRequest.current += 1;
				setSelectedPath("");
				setCard(null);
				setLoading(false);
				props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
			}
			// 「导入人物卡」 also takes a card ZIP and hands it to the 导入卡片 sheet
			// (card-zip-entry.js); PNG / JSON files picked with it import here as before.
			const forkCardZip = props.forkCardZip && props.forkCardZip.available ? props.forkCardZip : null;
			if (props.forkCardZip && props.forkCardZip.pickerRef) props.forkCardZip.pickerRef.current = function () { if (importInput.current) importInput.current.click(); };
			async function importCardFiles(picked) {
				if (!picked.length || busy || importing.current) return;
				importing.current = true;
				setBusy(true); setError(""); setImportStatus("");
				setTransferStatus((globalThis.__dshTavernT?.("common.420096b1") ?? "正在准备导入…"));
				let failures = [];
				try {
					const result = await importTavernCardSelection(picked, rpc, { cardZip: forkCardZip, onProgress: setImportStatus, onTransfer: setTransferStatus });
					failures = result.failures;
					setImportStatus(result.summary);
					if (result.lastPath) {
						setTransferStatus((globalThis.__dshTavernT?.("cardLibrary.209dbc36") ?? "正在刷新人物卡库…"));
						notifyTavernDataChanged(["cards"], "cards");
						await refreshCards();
						if (picked.length === 1) await loadCard(result.lastPath);
					}
					if (failures.length) setError(failures.join("\n"));
				} catch (err) { setError(failures.concat((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.cacaff3e", { p0: String(err && err.message || err) }) : ("刷新人物卡库失败：" + String(err && err.message || err)))).join("\n")); }
				finally { importing.current = false; setBusy(false); setTransferStatus(''); }
			}
			// The exports the library saves itself (JSON, PNG, and the .dshcard and 加密导出 without the pack service; with it
			// they go through the DSH card export sheet): the save-as dialog first, inside the click (Downloads the
			// first time, then the last export's folder), then the progress dialog while the host packs and the file streams to
			// it, then the result line saying where it is (saveExportFile `said`), or the host's reason. Without a dialog (phones)
			// the file goes to an ordinary download. `source()` resolves {url, filename} of the GET that streams the file.
			async function saveCardExport({ extension, type, description, suffix = '', title, packing, source }) {
				const name = card.name + suffix;
				let target = null;
				try { target = await pickExportTarget({ name, description, extension, type }); }
				catch (error) { if (error?.name !== 'AbortError') setError(error); return; }
				setBusy(true); setError(''); setImportStatus('');
				const progress = beginTavernCardImportProgress(name + extension, { title });
				progress.update(packing);
				let saving = false;
				try {
					const archive = await source();
					saving = true;
					const saved = await saveExportFile(archive, { target, name, onProgress: function (p) {
						progress.update(p.total ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.be7fc85e", { p0: (p.loaded / 1048576).toFixed(1), p1: (p.total / 1048576).toFixed(1) }) : ('正在保存 ' + (p.loaded / 1048576).toFixed(1) + ' / ' + (p.total / 1048576).toFixed(1) + ' MB')) : packing);
					} });
					setImportStatus(saved.said);
				} catch (error) {
					if (!saving && target?.empty) await target.file.remove?.().catch(function () {});
					setError(error);
				}
				finally { progress.close(); setBusy(false); }
			}
			// With the pack service 导出 is the one export sheet (DshCardExportSheet: format, 加密, packs and world books). Without it
			// (no stage package) the page's ⋯ › 导出 lists the formats and 加密导出, saving through saveCardExport.
			function openCardExport() { if (card && !busy) dshExport.open(card, { hasImage: cards.find(item => item.path === card.path)?.hasImage }); }
			async function encryptCurrentCard() {
				if (!card || busy) return;
				const path = card.path;
				const password = await askTavernCardPassword({ name: card.name, confirm: true });
				if (password === null) return;
				await saveCardExport({ extension: '.dshcard', type: 'application/zip', description: (globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"), suffix: (globalThis.__dshTavernT?.("cardLibrary.2f0a5f59") ?? "-加密"), title: (globalThis.__dshTavernT?.("cardLibrary.565b7e0c") ?? "正在加密导出人物卡"),
					packing: (globalThis.__dshTavernT?.("cardLibrary.014d186f") ?? "正在整理当前卡片、封面、插件和素材并加密…"),
					source: async function () { const result = await runCardExport(rpc, { path, password }); return { url: result.downloadUrl, filename: result.filename, size: result.bytes }; } });
			}
			const CARD_EXPORT_FILES = { dshcard: { extension: '.dshcard', type: 'application/zip', description: (globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡") }, json: { extension: '.json', type: 'application/json', description: (globalThis.__dshTavernT?.("cardLibrary.5e57a324") ?? "JSON 人物卡") }, png: { extension: '.png', type: 'image/png', description: (globalThis.__dshTavernT?.("cardLibrary.a77b5c33") ?? "PNG 人物卡") } };
			function exportCardFile(format) {
				if (!card) return;
				const url = "/api/dsh-tavern/card-export?" + new URLSearchParams({ path: card.path, format });
				return saveCardExport(Object.assign({ title: (globalThis.__dshTavernT?.("cardLibrary.3b13696b") ?? "正在导出人物卡"), packing: format === 'dshcard' ? (globalThis.__dshTavernT?.("cardLibrary.a10b8488") ?? "正在打包卡片、封面和素材…") : (globalThis.__dshTavernT?.("common.572335f8") ?? "正在准备…"),
					source: function () { return { url, filename: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8a6caaa8", { p0: CARD_EXPORT_FILES[format].extension }) : ('人物卡' + CARD_EXPORT_FILES[format].extension)) }; } }, CARD_EXPORT_FILES[format]));
			}
			const libraryDrop = useTavernCardDrop(importCardFiles, !selectedPath);
			const h = React.createElement;
			if (selectedPath) {
				if (!card || (card.path && card.path !== selectedPath)) return h("div", { className: "dsh-tavern-library dsh-tavern-card-library" }, h("div", { className: "dsh-tavern-status-head" }, h("button", { className: "dsh-tavern-btn", onClick: clearCard }, (globalThis.__dshTavernT?.("cardLibrary.9a518457") ?? "← 返回人物卡库"))), loading ? h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("common.c1719848") ?? "正在读取人物卡…") }) : error ? h("div", { className: "dsh-tavern-dock-error" }, error, h("button", { className: "dsh-tavern-btn", onClick: function () { loadCard(selectedPath); } }, (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"))) : h("div", { className: "dsh-tavern-empty" }, (globalThis.__dshTavernT?.("cardLibrary.9e3e2906") ?? "人物卡读取失败"), h("button", { className: "dsh-tavern-btn", onClick: function () { loadCard(selectedPath); } }, (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"))));
				const listedCard = cards.find(item => item.path === selectedPath);
				// The header: the name with ✎ (重命名), its tags and the card's ⋯ (TavernCardMenu, as on its tile, with the page's
				// low-frequency actions: 导出, 管理存档, 引用 …); 开始游玩 is the standalone primary button in the hero.
				const detailMenu = {
					exportCard: dshExport.open ? openCardExport : null,
					exportFormats: dshExport.open ? null : cardExportFormats(listedCard?.hasImage, exportCardFile, encryptCurrentCard),
					manageSaves: function () { window.dispatchEvent(new CustomEvent("dsh-tavern-manage-saves", { detail: { path: card.path } })); },
					attach: sessionMode === "card" ? function () { props.appendMention(card.path, card.name); } : null };
				return h(React.Fragment, null, error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null, importStatus ? h("div", { role: "status" }, importStatus) : null, h(CardFieldsPanel, { key: selectedPath, view: { card: card }, stale: staleRevision != null && staleRevision !== card.fileRevision, library: true, displayName: listedCard?.displayName, organizationSettings: listedCard ? h(TavernLibraryItemTags, { card: listedCard, organization }) : null, hasImage: listedCard?.hasImage, onCoverUpload: listedCard ? function () { cardCover.pick(listedCard); } : null, coverSaving: cardCover.saving === selectedPath, busy: busy, sessionId: props.scope && props.scope.sessionId || "", onBack: clearCard, onOpenWorldBook: props.openWorldBook, onOpenStoryGraph: props.openStoryGraph, onRename: listedCard ? function () { actions.rename(listedCard); } : null, menu: listedCard ? function (close) { return h(TavernCardMenu, { card: listedCard, actions, organization, close, detail: detailMenu }); } : null, onSaved: function (saved, savedPath) {
					const targetPath = savedPath || (saved && saved.path) || "";
					if (targetPath && targetPath === selectedPathRef.current) {
						refreshModule.current.invalidate(targetPath);
						cardRequest.current += 1;
						setLoading(false);
						setStaleRevision(null);
						setCard(Object.assign({}, saved, { path: targetPath }));
					}
					refreshCards();
				} }), dshExport.element, cardUpdate.input, cardUpdate.element, cardCover.input, cardCover.element);
			}
			const visible = organization.visible;
			// "@" quotes a card into the card workspace conversation; only there does it mean anything.
			const mentionButton = sessionMode === "card" ? function (item) { return dshCardIconButton({ icon: h("span", { className: "dsh-tavern-card-mention-glyph", "aria-hidden": true }, "@"), className: "dsh-tavern-card-mention dsh-tavern-card-corner-btn", label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.142f7b48", { p0: item.name }) : ("在对话中引用：" + item.name)), title: (globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用"), onClick: function (event) { event.stopPropagation(); props.appendMention(item.path, item.name); } }); } : null;
			const libraryTitle = (globalThis.__dshTavernT?.("cardLibrary.b72f199d") ?? "人物卡库");
			const modernLibrary = typeof tavernModernUi !== "undefined" && tavernModernUi && tavernModernUi.workbenches && tavernModernUi.workbenches.CardLibrary;
			const headerActionNodes = [
				h(MobileCardImportButton, { key: "mobile-import", inputRef: importInput, activateRef: mobileImport, batch: false, disabled: busy, onImported: async function (imported) { await refreshCards(); await loadCard(imported.path); notifyTavernDataChanged(["cards"], "cards"); } }),
				h("input", { key: "import-input", ref: importInput, type: "file", multiple: true, accept: TAVERN_CARD_FILE_ACCEPT, style: { display: "none" }, onChange: function (event) { const files = Array.from(event.target.files || []); event.target.value = ""; void importCardFiles(files); } })
			];
			const headerActions = modernLibrary && modernLibrary.CardLibraryHeaderUi
				? h(React.Fragment, null, ...headerActionNodes)
				: h("div", { className: "dsh-tavern-library-head-actions" }, ...headerActionNodes);
			const ShellTag = (modernLibrary && modernLibrary.CardLibraryShellUi) || "div";
			return h(ShellTag, { className: "dsh-tavern-library dsh-tavern-card-library" + (libraryDrop.dragging ? " is-dropping" : ""), 'aria-busy': !!transferStatus, ...libraryDrop.handlers },
				modernLibrary && modernLibrary.CardLibraryHeaderUi ? h(modernLibrary.CardLibraryHeaderUi, { title: libraryTitle, actions: headerActions }) : h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, libraryTitle), headerActions),
				// Only while importing, or to say how the last import went.
				transferStatus || importStatus ? h("div", { className: "dsh-tavern-question-sub dsh-tavern-card-import-hint", role: "status", 'aria-live': 'polite', style: { display: 'flex', alignItems: 'center', gap: 10 } },
					transferStatus ? h('span', { style: { flexShrink: 0 }, 'aria-hidden': true }, h(Spinner)) : null,
					h('span', { style: { whiteSpace: 'pre-line', overflowWrap: 'anywhere', minWidth: 0 } }, transferStatus ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.933c75e3", { p0: transferStatus, p1: importStatus }) : (transferStatus + '\n' + importStatus + '\n大卡包可能需要一会儿，请保持页面打开。')) : importStatus)) : null,
				organization.toolbar(h(CardImportMenu, { disabled: busy || Boolean(forkCardZip && forkCardZip.busy), pickFile: function () { if (mobileImport.current) mobileImport.current(); },
					openAddress: forkCardZip && forkCardZip.openAddress ? forkCardZip.openAddress : null })),
				h("div", { className: "dsh-tavern-resource-body" }, error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null, visible.length ? h(TavernCardList, { place: "library", cards: visible, cardTags: organization.cardTags, columns: organization.columns, displayName: cardLibraryDisplayName, batch: cardBatch, busy: busy, open: function (item) { loadCard(item.path); }, menu: cardMenu, mention: mentionButton, toggleStar: organization.toggleStar }) : h(EmptyState, cards.length ? { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" } : { noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡") }), organization.batchBar()),
				libraryDrop.overlay,
				dshExport.element, cardUpdate.input, cardUpdate.element, cardCover.input, cardCover.element
			);
		}

		// The detail header's ⋯: the card's menu (TavernCardMenu, as on its tile), under the button.
		function CardDetailMenuButton(props) {
			const menu = packUi.useContextMenu({ label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: props.label }) : (props.label + " 操作")), content: props.menu });
			return React.createElement(React.Fragment, null,
				React.createElement("button", { type: "button", className: "ap-icon-button dsh-card-more", disabled: props.disabled, "aria-label": (globalThis.__dshTavernT?.("common.77836d3a") ?? "更多操作"), title: (globalThis.__dshTavernT?.("common.77836d3a") ?? "更多操作"), "aria-haspopup": "menu",
					onClick: function (event) { menu.show(event.currentTarget); } }, React.createElement(packUi.Glyph, { name: "more" })),
				menu.layer);
		}

		function CardFieldsPanel(props) {
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("cardLibrary.c36fb9ad") ?? "人物卡详情"));
			const [script, setScript] = React.useState(null);
			const [availableResources, setAvailableResources] = React.useState([]);
			const [scriptCatalogLoaded, setScriptCatalogLoaded] = React.useState(false);
			const [scriptCatalogLoading, setScriptCatalogLoading] = React.useState(false);
			const [selectedScriptPath, setSelectedScriptPath] = React.useState("");
			const [scriptBusy, setScriptBusy] = React.useState(false);
			const [scriptError, setScriptError] = usePersistentError((globalThis.__dshTavernT?.("cardLibrary.14be6179") ?? "剧本管理"));
			const [styleReference, setStyleReference] = React.useState(null);
			const [styleReferenceError, setStyleReferenceError] = usePersistentError((globalThis.__dshTavernT?.("cardLibrary.8cceba74") ?? "文风参考绑定"));
			const [worldBookBinding, setWorldBookBinding] = React.useState(null);
			const [availableWorldBooks, setAvailableWorldBooks] = React.useState([]);
			const [worldBookCatalogLoaded, setWorldBookCatalogLoaded] = React.useState(false);
			const [worldBookCatalogLoading, setWorldBookCatalogLoading] = React.useState(false);
			const [worldBookCatalogWarning, setWorldBookCatalogWarning] = React.useState("");
			const [worldBookBusy, setWorldBookBusy] = React.useState(false);
			const [worldBookError, setWorldBookError] = usePersistentError((globalThis.__dshTavernT?.("cardLibrary.5cbc67e7") ?? "世界书绑定"));
			const [storyGraph, setStoryGraph] = React.useState(null);
			const scriptFileRef = React.useRef(null);
			const worldBookDetailsRef = React.useRef(null);
			// open folds of this page (texts by field, world books by source); the first bound book starts open.
			const [openFolds, setOpenFolds] = React.useState({});
			const stagePacks = useCardStagePacks(props.view.card.path);
			const worldBookCatalogRequestRef = React.useRef(null);
			const cardPath = props.view.card.path;
			const mountedRef = React.useRef(true);
			React.useEffect(function () {
				mountedRef.current = true;
				return function () { mountedRef.current = false; };
			}, []);
			const cardPathRef = React.useRef(cardPath);
			cardPathRef.current = cardPath;
			const nextAltIdRef = React.useRef(1);
			function wrapAlternates(list) {
				return (Array.isArray(list) ? list : []).map(function (text) {
					return { id: nextAltIdRef.current++, text: String(text || "") };
				});
			}
			const [altItems, setAltItems] = React.useState(function () { return wrapAlternates(props.view.card.alternate_greetings); });
			const confirmedAltItemsRef = React.useRef(altItems);
			const altItemsRef = React.useRef(altItems);
			altItemsRef.current = altItems;
			const pendingAltWritesRef = React.useRef(0);
			const lastCardPathRef = React.useRef(cardPath);
			const propAlternates = props.view.card.alternate_greetings || [];
			React.useEffect(function () {
				const cardChanged = lastCardPathRef.current !== cardPath;
				lastCardPathRef.current = cardPath;
				if (cardChanged) pendingAltWritesRef.current = 0;
				if (!cardChanged && pendingAltWritesRef.current > 0) return;
				const currentTexts = altItemsRef.current.map(function (item) { return item.text; });
				if (!cardChanged && currentTexts.length === propAlternates.length && currentTexts.every(function (text, index) { return text === String(propAlternates[index] || ""); })) {
					return;
				}
				const next = wrapAlternates(propAlternates);
				confirmedAltItemsRef.current = next;
				altItemsRef.current = next;
				setAltItems(next);
			}, [cardPath, propAlternates]);
			function call(method, args) { return rpc(method, args); }
			function worldBookChoiceValue(item) {
				if (!item) return "";
				return item.kind === "card" ? "card:" + item.cardPath : "standalone:" + item.path;
			}
			function worldBookChoiceSource(value) {
				if (value.indexOf("card:") === 0) return { kind: "card", cardPath: value.slice(5) };
				if (value.indexOf("standalone:") === 0) return { kind: "standalone", path: value.slice(11) };
				return null;
			}
			function loadScript() {
				if (!cardPath) return;
				const reqPath = cardPath;
				call("getScriptInfo", { path: reqPath }).then(function (result) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					const currentScript = result.script || null;
					setScript(currentScript);
					setSelectedScriptPath(currentScript ? currentScript.path : "");
					setScriptError("");
				}, function (err) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setScriptError(String(err && err.message || err));
				});
			}
			function loadScriptCatalog() {
				if (!cardPath || scriptCatalogLoaded || scriptCatalogLoading) return;
				const reqPath = cardPath;
				setScriptCatalogLoading(true);
				call("listResources").then(function (result) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setAvailableResources(result.resources || []);
					setScriptCatalogLoaded(true);
					setScriptError("");
				}, function (err) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setScriptError(String(err && err.message || err));
				})
					.finally(function () {
						if (!mountedRef.current || cardPathRef.current !== reqPath) return;
						setScriptCatalogLoading(false);
					});
			}
			function loadWorldBookBinding() {
				if (!cardPath) return;
				const reqPath = cardPath;
				call("getWorldBookBinding", { cardPath: reqPath }).then(function (result) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					const binding = result.binding || { kind: "none", source: null, name: "" };
					setWorldBookBinding(binding);
					setWorldBookError("");
				}, function (err) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setWorldBookError(String(err && err.message || err));
				});
			}
			function loadWorldBookCatalog(force) {
				if (!cardPath || (!force && worldBookCatalogLoaded)) return Promise.resolve();
				if (worldBookCatalogRequestRef.current) return worldBookCatalogRequestRef.current;
				const reqPath = cardPath;
				setWorldBookError("");
				setWorldBookCatalogLoading(true);
				const request = rpcWithTimeout("listWorldBooks", {}).then(function (result) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setAvailableWorldBooks((result.standalone || []).concat(result.embedded || []));
					setWorldBookCatalogLoaded(true);
					setWorldBookCatalogWarning(worldBookCatalogDiagnostic(result));
					setWorldBookError("");
				}, function (err) {
					if (!mountedRef.current || cardPathRef.current !== reqPath) return;
					setWorldBookError(String(err && err.message || err));
				})
					.finally(function () {
						if (worldBookCatalogRequestRef.current === request) worldBookCatalogRequestRef.current = null;
						if (mountedRef.current && cardPathRef.current === reqPath) setWorldBookCatalogLoading(false);
					});
				worldBookCatalogRequestRef.current = request;
				return request;
			}
			React.useEffect(function () {
				setAvailableResources([]); setScriptCatalogLoaded(false); setScriptCatalogLoading(false);
				setAvailableWorldBooks([]); setWorldBookCatalogLoaded(false); setWorldBookCatalogLoading(false);
				setWorldBookCatalogWarning(""); setOpenFolds({});
				loadScript();
				loadWorldBookBinding();
			}, [cardPath]);
			// the 剧本 menu lists the library's scripts as soon as the page shows.
			React.useEffect(function () { if (!scriptCatalogLoaded) loadScriptCatalog(); }, [cardPath, scriptCatalogLoaded]);
			const loadStyleReference = React.useCallback(function () {
				if (!cardPath) return;
				const reqPath = cardPath;
				setStyleReferenceError("");
				call("getCardStyleReference", { cardPath: reqPath }).then(function (result) {
					if (mountedRef.current && cardPathRef.current === reqPath && result && result.cardPath === reqPath) setStyleReference(result);
				}, function (err) {
					if (mountedRef.current && cardPathRef.current === reqPath) setStyleReferenceError(err);
				});
			}, [cardPath]);
			React.useEffect(function () {
				if (!cardPath) return;
				let active = true;
				setStyleReference(null);
				setStyleReferenceError("");
				call("getCardStyleReference", { cardPath: cardPath }).then(function (result) {
					if (active && result && result.cardPath === cardPath) setStyleReference(result);
				}, function (err) {
					if (active) setStyleReferenceError(err);
				});
				return function () { active = false; };
			}, [cardPath]);
			const loadStoryGraph = React.useCallback(function () {
				if (!cardPath) { setStoryGraph(null); return; }
				const reqPath = cardPath;
				call("getCardStoryGraph", { path: reqPath }).then(function (result) {
					if (mountedRef.current && cardPathRef.current === reqPath) setStoryGraph(result && result.storyGraph ? result.storyGraph : null);
				}, function () {
					if (mountedRef.current && cardPathRef.current === reqPath) setStoryGraph(null);
				});
			}, [cardPath]);
			React.useEffect(function () {
				if (!cardPath) { setStoryGraph(null); return; }
				let active = true;
				setStoryGraph(null);
				call("getCardStoryGraph", { path: cardPath }).then(function (result) {
					if (active) setStoryGraph(result && result.storyGraph ? result.storyGraph : null);
				}, function () {
					if (active) setStoryGraph(null);
				});
				return function () { active = false; };
			}, [cardPath]);
			React.useEffect(function () {
				function onResourceDataChanged(event) {
					if (tavernDataChangeAffects(event, ["scripts"])) {
						setScriptCatalogLoaded(false);
						loadScript();
						loadStyleReference();
					}
					if (!tavernDataChangeAffects(event, ["worldbooks", "cards"])) return;
					loadWorldBookBinding();
					loadStoryGraph();
					setAvailableWorldBooks([]);
					setWorldBookCatalogLoaded(false);
				}
				window.addEventListener("dsh-tavern-data-changed", onResourceDataChanged);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onResourceDataChanged); };
			}, [cardPath, loadStyleReference, loadStoryGraph]);
			const fileRevision = React.useRef(props.view.card.fileRevision);
			React.useEffect(() => { fileRevision.current = props.view.card.fileRevision; }, [props.view.card]);
			async function loadLatestCard() {
				await cardWrites.wait(cardPath);
				const result = await call("getCard", { path: cardPath });
				props.onSaved(result.card, cardPath);
			}
			const conflict = useRevisionDraft(loadLatestCard, ({ key, value, label }) => commitField(key, value, label), setError);
			async function writeField(path, key, value, label) {
				try {
					const result = await call("updateCard", { path, expectedFileRevision: fileRevision.current, patch: { [key]: value } });
					fileRevision.current = result.card.fileRevision;
					return result;
				} catch (err) {
					if (err.code !== "REVISION_CONFLICT") throw err;
					conflict.reject({ key, value, label, preview: label + "：" + (Array.isArray(value) ? value.join("\n") : value || "（清空）") });
					return null;
				}
			}
			// every field saves itself when it is left (R17): one key per write, the card read back from the reply.
			function commitField(key, value, label) {
				const targetPath = cardPath;
				if (mountedRef.current && cardPathRef.current === targetPath) setError("");
				return cardWrites.enqueue(targetPath, async function () {
					try {
						const res = await writeField(targetPath, key, value, label);
						if (!res) return;
						if (mountedRef.current && res && res.card) props.onSaved(res.card, targetPath);
						notifyTavernDataChanged(["cards", "sessions"], mountedRef.current ? "cards" : "");
					} catch (err) {
						if (mountedRef.current && cardPathRef.current === targetPath) setError(String(err && err.message || err));
					}
				});
			}
			function commitAlternates(applyChange) {
				const targetPath = cardPath;
				const optimistic = applyChange(altItemsRef.current);
				altItemsRef.current = optimistic;
				setAltItems(optimistic);
				pendingAltWritesRef.current += 1;
				if (mountedRef.current && cardPathRef.current === targetPath) setError("");
				return cardWrites.enqueue(targetPath, async function () {
					const nextItems = applyChange(confirmedAltItemsRef.current);
					const nextValues = nextItems.map(function (item) { return item.text; });
					try {
						const res = await writeField(targetPath, "alternate_greetings", nextValues, "备选开场白");
						if (!res) return;
						const serverList = res && res.card && Array.isArray(res.card.alternate_greetings) ? res.card.alternate_greetings : nextValues;
						const sameAsSent = serverList.length === nextItems.length && serverList.every(function (text, index) { return String(text || "") === nextItems[index].text; });
						confirmedAltItemsRef.current = sameAsSent ? nextItems : wrapAlternates(serverList);
						if (mountedRef.current && res && res.card) props.onSaved(res.card, targetPath);
						notifyTavernDataChanged(["cards", "sessions"], mountedRef.current ? "cards" : "");
					} catch (err) {
						if (mountedRef.current && cardPathRef.current === targetPath) setError(String(err && err.message || err));
					} finally {
						pendingAltWritesRef.current -= 1;
						if (pendingAltWritesRef.current === 0 && mountedRef.current && cardPathRef.current === targetPath) {
							const settled = confirmedAltItemsRef.current.slice();
							altItemsRef.current = settled;
							setAltItems(settled);
						}
					}
				});
			}
			async function importScriptFile(file) {
				if (!cardPath || !file) return;
				const targetPath = cardPath;
				setScriptBusy(true); setScriptError("");
				try {
					const res = await call("importScript", { cardPath: targetPath, payload: await parseTextResourceFile(file) });
					if (mountedRef.current && cardPathRef.current === targetPath) {
						setScript(res.script || null);
						setSelectedScriptPath(res.script ? res.script.path : "");
						loadScript();
					}
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) { if (mountedRef.current && cardPathRef.current === targetPath) setScriptError(String(err && err.message || err)); }
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setScriptBusy(false); }
			}
			async function bindScript(path) {
				if (!cardPath || !path) return;
				const targetPath = cardPath;
				setScriptBusy(true); setScriptError("");
				try {
					const res = await call("bindScript", { cardPath: targetPath, path: path });
					if (mountedRef.current && cardPathRef.current === targetPath) setScript(res.script || null);
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) { if (mountedRef.current && cardPathRef.current === targetPath) setScriptError(String(err && err.message || err)); }
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setScriptBusy(false); }
			}
			async function deleteScript() {
				const targetPath = cardPath;
				if (!script || !await askConfirm((globalThis.__dshTavernT?.("cardLibrary.db1758cb") ?? "解除剧本《") + (script.title || (globalThis.__dshTavernT?.("common.35563060") ?? "未命名")) + (globalThis.__dshTavernT?.("cardLibrary.31e157e5") ?? "》绑定？\n已有剧本会话保留，新会话将按自由故事推进。"))) return;
				if (mountedRef.current && cardPathRef.current === targetPath) { setScriptBusy(true); setScriptError(""); }
				try {
					await call("deleteScript", { cardPath: targetPath });
					if (mountedRef.current && cardPathRef.current === targetPath) {
						setScript(null);
						setSelectedScriptPath("");
					}
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) { if (mountedRef.current && cardPathRef.current === targetPath) setScriptError(String(err && err.message || err)); }
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setScriptBusy(false); }
			}
			async function bindStyleReference(source) {
				const targetPath = cardPath;
				setStyleReferenceError("");
				setStyleReference(current => current?.cardPath === targetPath ? { ...current, saving: true } : current);
				try {
					const result = await call("setCardStyleReference", { cardPath: targetPath, source: source });
					if (mountedRef.current && cardPathRef.current === targetPath) {
						setStyleReference(current => current?.cardPath === targetPath ? { ...current, ...result, saving: false } : result);
					}
					notifyTavernDataChanged(["scripts", "cards"], "cards");
				} catch (err) {
					if (mountedRef.current && cardPathRef.current === targetPath) {
						setStyleReference(current => current?.cardPath === targetPath ? { ...current, saving: false } : current);
						setStyleReferenceError(err);
					}
				}
			}
			async function bindWorldBook(value) {
				const source = worldBookChoiceSource(value);
				if (!cardPath || !source) return;
				const targetPath = cardPath;
				setWorldBookBusy(true); setWorldBookError("");
				try {
					const result = await call("bindWorldBook", { cardPath: targetPath, source: source });
					if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBinding(result.binding || null);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) { if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookError(String(err && err.message || err)); }
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBusy(false); }
			}
			async function unbindWorldBook(book) {
				if (!cardPath) return;
				const targetPath = cardPath;
				const named = book.available && book.name ? "「" + book.name + "」" : (globalThis.__dshTavernT?.("common.b405aaa5") ?? "这本世界书");
				if (!await askConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.745d399c", { p0: named }) : (named + "不再用于这张人物卡，世界书本身不会删除。")), { title: (globalThis.__dshTavernT?.("cardLibrary.8ba56fea") ?? "解绑世界书？"), confirmText: (globalThis.__dshTavernT?.("common.80d59b59") ?? "解绑"), danger: true, hide: "card-worldbook-unbind" })) return;
				if (mountedRef.current && cardPathRef.current === targetPath) { setWorldBookBusy(true); setWorldBookError(""); }
				try {
					const result = await call("unbindWorldBook", { cardPath: targetPath, source: book.source });
					if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBinding(result.binding || null);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) { if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookError(String(err && err.message || err)); }
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBusy(false); }
			}
			// useListReorder's drop: `id` goes in front of `beforeId` (null = last). The list shows the new order at once.
			async function moveWorldBook(id, beforeId) {
				const targetPath = cardPath;
				const books = boundWorldBooks.slice();
				const from = books.findIndex(function (book) { return worldBookChoiceValue(book.source) === id; });
				if (from < 0) return;
				const moved = books.splice(from, 1)[0];
				const at = beforeId === null ? books.length : books.findIndex(function (book) { return worldBookChoiceValue(book.source) === beforeId; });
				books.splice(at, 0, moved);
				setWorldBookBinding(Object.assign({}, worldBookBinding, { books: books, source: books[0].source }));
				setWorldBookBusy(true); setWorldBookError("");
				try {
					const result = await call("setWorldBookBindings", { cardPath: targetPath, sources: books.map(function (book) { return book.source; }) });
					if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBinding(result.binding);
					notifyTavernDataChanged(["worldbooks", "cards"], "cards");
				} catch (err) {
					if (mountedRef.current && cardPathRef.current === targetPath) { setWorldBookError(String(err && err.message || err)); loadWorldBookBinding(); }
				}
				finally { if (mountedRef.current && cardPathRef.current === targetPath) setWorldBookBusy(false); }
			}
			// A card text is one fold (CardTextFold): › label · its first line, opened to read and ✎ to edit; it saves when left.
			// An empty one is the grid's 「＋ 名称」 chip (R4), whose field becomes the fold once it has text.
			function fold(key, label, value, onCommit) {
				return h(CardTextFold, { key: key, label: label, value: value, open: openFolds[key] === true, disabled: props.busy, onCommit: onCommit,
					onToggle: function () { setOpenFolds(function (current) { return Object.assign({}, current, { [key]: !current[key] }); }); } });
			}
			function F(name, label) {
				const value = String(props.view.card[name] || ""), commit = function (v) { return commitField(name, v, label); };
				return value.trim() ? fold(name, label, value, commit)
					: h(InlineField, { key: name, kind: "text", multiline: true, lines: true, label: label, value: "", hideEmpty: true, wide: true, onCommit: commit });
			}
			// 开场白 and each 备选开场白 are one fold each; emptying an alternate removes it.
			function alternateField(item, index) {
				return fold("alt-" + item.id, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4f31bb5f", { p0: index + 1 }) : ("备选 " + (index + 1))), item.text,
					function (v) {
						return commitAlternates(function (list) {
							if (v.trim()) return list.map(function (row) { return row.id === item.id ? Object.assign({}, row, { text: v }) : row; });
							return list.filter(function (row) { return row.id !== item.id; });
						});
					});
			}
			const h = React.createElement;
			const cardExtensions = props.view.card.extensions || {};
			const cardRegexScripts = cardExtensions.regexScripts || [];
			const helperScripts = cardExtensions.helperScripts || [];
			const mvuResources = cardExtensions.mvuResources || [];
			const otherExtensions = cardExtensions.otherExtensions || [];
			const extensionCount = Number(cardExtensions.extensionCount) || 0;
			function extensionSectionTitle(title, count) {
				return count ? h("div", { className: "dsh-tavern-preset-section-title" }, title + " · " + count) : null;
			}
			function extensionTags(items) {
				return h("span", { className: "dsh-tavern-prompt-tags" }, items.filter(Boolean).map(function (item, index) { return h("span", { key: index, className: "dsh-tavern-prompt-tag" }, item); }));
			}
			function regexExtensionRow(item, index) {
				const placement = item.placement && item.placement.length ? item.placement.join(", ") : (globalThis.__dshTavernT?.("common.55a04b58") ?? "未设置");
				const snippet = String(item.findRegex || "").slice(0, 400).replace(/\s+/g, " ").trim() || (globalThis.__dshTavernT?.("common.eda73729") ?? "空查找规则");
				const metadata = [
					"placement: [" + placement + "]", "promptOnly: " + Boolean(item.promptOnly), "markdownOnly: " + Boolean(item.markdownOnly),
					"runOnEdit: " + Boolean(item.runOnEdit), "substituteRegex: " + String(item.substituteRegex === null ? "null" : item.substituteRegex),
					"minDepth: " + String(item.minDepth === null ? "null" : item.minDepth), "maxDepth: " + String(item.maxDepth === null ? "null" : item.maxDepth),
					"trimStrings: " + JSON.stringify(item.trimStrings || [])
				].join("\n");
				return h(TavernLazyDetails, { key: item.ref || item.id || index, className: "dsh-tavern-prompt-row role-regex",
					summary: h("summary", { className: "dsh-tavern-prompt-head" },
						h("span", { className: "dsh-tavern-prompt-role" }, "REGEX"),
						h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, snippet), extensionTags([(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.034dbcae", { p0: placement }) : ("位置 " + placement)), item.promptOnly ? (globalThis.__dshTavernT?.("cardLibrary.df0f4fd5") ?? "仅提示词") : "", item.markdownOnly ? (globalThis.__dshTavernT?.("cardLibrary.b3f3ce1a") ?? "仅 Markdown") : "", item.runOnEdit ? (globalThis.__dshTavernT?.("common.25ecd07a") ?? "编辑时运行") : ""])),
						h("span", { className: "dsh-tavern-prompt-state" + (item.enabled ? "" : " off") }, item.enabled ? (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭"))
					),
					render: function () { return h("div", { className: "dsh-tavern-regex-body" },
						h("div", { className: "dsh-tavern-regex-label" }, (globalThis.__dshTavernT?.("common.c23292c1") ?? "查找正则")), h("pre", { className: "dsh-tavern-regex-code" }, item.findRegex || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")),
						h("div", { className: "dsh-tavern-regex-label" }, (globalThis.__dshTavernT?.("common.f56aff4f") ?? "替换内容")), h("pre", { className: "dsh-tavern-regex-code" }, item.replaceString || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")),
						h("div", { className: "dsh-tavern-regex-meta" }, metadata)
					); }
				});
			}
			function helperScriptRow(item, index) {
				const snippet = String(item.content || "").slice(0, 400).replace(/\s+/g, " ").trim() || (globalThis.__dshTavernT?.("cardLibrary.eaf7a0f5") ?? "空脚本");
				return h(TavernLazyDetails, { key: item.ref || item.id || index, className: "dsh-tavern-prompt-row role-script",
					summary: h("summary", { className: "dsh-tavern-prompt-head" },
						h("span", { className: "dsh-tavern-prompt-role" }, "SCRIPT"),
						h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, snippet), extensionTags([item.type, item.buttonCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.86f3c121", { p0: item.buttonCount }) : (item.buttonCount + " 个按钮")) : "", (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8c2f619b", { p0: item.chars }) : (item.chars + " 字"))])),
						h("span", { className: "dsh-tavern-prompt-state" + (item.enabled ? "" : " off") }, item.enabled ? (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭"))
					),
					render: function () { return h("div", { className: "dsh-tavern-regex-body" },
						h(TavernScriptCode, { label: (globalThis.__dshTavernT?.("cardLibrary.2a33eaa9") ?? "脚本内容"), content: item.content, collapsible: true }),
						item.dataText ? h(TavernScriptCode, { label: (globalThis.__dshTavernT?.("cardLibrary.9667ec37") ?? "脚本配置"), content: item.dataText, collapsible: true }) : null,
						item.info ? h("div", null, h("div", { className: "dsh-tavern-regex-label" }, (globalThis.__dshTavernT?.("common.26670dda") ?? "说明")), h("pre", { className: "dsh-tavern-regex-code" }, item.info)) : null,
						item.exportWith !== null ? h("div", { className: "dsh-tavern-regex-meta" }, "export_with: " + JSON.stringify(item.exportWith)) : null
					); }
				});
			}
			function otherExtensionRow(item, index) {
				return h(TavernLazyDetails, { key: item.ref || item.name || index, className: "dsh-tavern-prompt-row role-extension",
					summary: h("summary", { className: "dsh-tavern-prompt-head" }, h("span", { className: "dsh-tavern-prompt-role" }, "EXT"), h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, item.name), h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.6b4c16fd", { p0: item.type, p1: item.chars }) : (item.type + " · " + item.chars + " 字")))), h("span", { className: "dsh-tavern-mvu-state" }, (globalThis.__dshTavernT?.("cardLibrary.ffc1d065") ?? "只读"))),
					render: function () { return h("pre", { className: "dsh-tavern-prompt-content" }, item.text || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")); }
				});
			}
			const extensionPanel = () => h("div", { className: "dsh-tavern-card-extensions" },
				extensionSectionTitle((globalThis.__dshTavernT?.("cardLibrary.f5ddc151") ?? "正则脚本"), cardRegexScripts.length), cardRegexScripts.map(regexExtensionRow),
				extensionSectionTitle((globalThis.__dshTavernT?.("cardLibrary.02022cc9") ?? "Tavern Helper 脚本"), helperScripts.length), helperScripts.map(helperScriptRow),
				extensionSectionTitle((globalThis.__dshTavernT?.("cardLibrary.43e377cd") ?? "MVU 相关资源"), mvuResources.length),
				mvuResources.length ? h("div", { className: "dsh-tavern-mvu-list" }, mvuResources.map(function (item, index) { return h("div", { key: item.ref || index, className: "dsh-tavern-mvu-row" }, h("span", { className: "dsh-tavern-mvu-kind" }, item.kindLabel), h("span", { className: "dsh-tavern-mvu-name", title: item.name }, item.name), h("span", { className: "dsh-tavern-mvu-state" }, item.enabled ? (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用") : (globalThis.__dshTavernT?.("cardLibrary.f628761b") ?? "已关闭"))); })) : null,
				extensionSectionTitle((globalThis.__dshTavernT?.("cardLibrary.53fd7945") ?? "其他扩展"), otherExtensions.length), otherExtensions.map(otherExtensionRow),
				extensionCount === 0 && mvuResources.length === 0 ? h("div", { className: "dsh-tavern-worldbook-empty" }, (globalThis.__dshTavernT?.("cardLibrary.acf63b35") ?? "这张人物卡没有可展示的扩展内容")) : null
			);
			const selectableResources = availableResources.filter(function (item) { return !Array.isArray(item.boundCards) || item.boundCards.length === 0 || item.boundCards.some(function (boundCard) { return boundCard.path === cardPath; }); });
			// 剧本 is one row while a script is bound (its menu binds another, imports one and binds it, or 未绑定 unbinds); unbound it
			// is the first dashed 「＋ 剧本」 chip, which opens the same menu.
			const SCRIPT_IMPORT = "\u0000import";
			const scriptOptions = (script ? [{ value: "", label: (globalThis.__dshTavernT?.("cardLibrary.3bf179d8") ?? "未绑定") }] : [])
				.concat(selectableResources.map(function (item) { return { value: item.path, label: item.title, note: item.path === (script && script.path) && script.chunkCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.75f7d1c9", { p0: script.chunkCount }) : (script.chunkCount + " 段")) : undefined }; }))
				.concat(script && !selectableResources.some(function (item) { return item.path === script.path; }) ? [{ value: script.path, label: script.title }] : [])
				.concat([{ value: SCRIPT_IMPORT, label: (globalThis.__dshTavernT?.("cardLibrary.404add4d") ?? "导入新剧本…") }]);
			const scriptField = h(InlineField, { key: "script", kind: "menu", label: (globalThis.__dshTavernT?.("common.16d62386") ?? "剧本"), value: script ? script.path : "", options: scriptOptions, disabled: scriptBusy, wide: true, hideEmpty: true,
				help: h(HelpTip, { label: (globalThis.__dshTavernT?.("cardLibrary.e052ccea") ?? "剧本说明") }, (globalThis.__dshTavernT?.("cardLibrary.36232295") ?? "绑定后，新开的游玩按剧本分段推进；更换或解绑会影响用这张卡的剧本对话。")),
				onCommit: function (value) {
					if (value === SCRIPT_IMPORT) { if (scriptFileRef.current) scriptFileRef.current.click(); return; }
					if (!value) return deleteScript();
					return bindScript(value);
				},
				trail: h("input", { ref: scriptFileRef, type: "file", hidden: true, onChange: function (e) { const f = e.target.files && e.target.files[0]; if (f) importScriptFile(f); e.target.value = ""; } }) });
			const styleSource = styleReference && typeof styleReference.source === "string" ? styleReference.source : "";
			const globalStyle = styleReference && styleReference.global && styleReference.global.enabled && styleReference.global.source ? styleReference.global.source : "";
			const globalStyleTitle = globalStyle ? ((availableResources.find(item => item.path === globalStyle) || {}).title || globalStyle.split("/").pop()) : "";
			const styleOptions = [{ value: "", label: "无参考" }, { value: "global", label: (globalThis.__dshTavernT?.("common.9d728e90") ?? "沿用全局默认"), note: globalStyleTitle ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.31e04d66", { p0: globalStyleTitle }) : ("当前：" + globalStyleTitle)) : undefined }]
				.concat(availableResources.map(item => ({ value: item.path, label: item.title })));
			if (styleSource && styleSource !== "global" && !availableResources.some(item => item.path === styleSource)) {
				styleOptions.push({ value: styleSource, label: styleSource.split("/").pop(), note: scriptCatalogLoaded ? (globalThis.__dshTavernT?.("cardLibrary.00df3a5b") ?? "剧本库中找不到") : undefined, disabled: true });
			}
			if (scriptCatalogLoaded && !availableResources.length) styleOptions.push({ value: "\u0000empty", label: (globalThis.__dshTavernT?.("cardLibrary.fe4c83cb") ?? "请先在剧本库导入小说"), disabled: true });
			const styleField = styleReference?.cardPath === cardPath ? h(InlineField, { key: "style-reference", kind: "menu", label: (globalThis.__dshTavernT?.("common.07fc1f78") ?? "文风参考"), value: styleSource,
				options: styleOptions, disabled: styleReference.saving || scriptCatalogLoading, wide: true, error: styleReferenceError,
				help: h(HelpTip, { label: (globalThis.__dshTavernT?.("cardLibrary.f995025c") ?? "文风参考说明") }, "默认无参考；也可为此卡选一本小说，或手动选择沿用全局默认。"),
				onCommit: bindStyleReference }) : null;
			const boundWorldBooks = worldBookBinding && worldBookBinding.kind === "multiple" ? worldBookBinding.books : worldBookBinding && worldBookBinding.source ? [worldBookBinding] : [];
			const hasWorldBookBinding = boundWorldBooks.length > 0;
			const ownWorldBook = props.view.card.character_book;
			const ownWorldBookName = String(ownWorldBook && ownWorldBook.name || "").trim() || String(props.view.card.name || "").trim() || cardPath;
			const worldBookChoices = availableWorldBooks.filter(function (item) { return !(item.kind === "card" && item.cardPath === cardPath); });
			const boundWorldBookIds = boundWorldBooks.map(function (book) { return worldBookChoiceValue(book.source); });
			const worldBookReorder = useListReorder({ ids: boundWorldBookIds, enabled: !worldBookBusy && boundWorldBooks.length > 1, onMove: moveWorldBook });
			const ownWorldBookValue = worldBookChoiceValue({ kind: "card", cardPath: cardPath });
			const worldBookAddChoices = (ownWorldBook && typeof ownWorldBook === "object" ? [{ value: ownWorldBookValue, name: ownWorldBookName, note: (globalThis.__dshTavernT?.("common.0120d1e8") ?? "本卡自带") }] : [])
				.concat(worldBookChoices.map(function (item) { return { value: worldBookChoiceValue(item), name: item.name, note: worldBookSourceLabel(item, cardPath) }; }))
				.filter(function (choice) { return boundWorldBookIds.indexOf(choice.value) < 0; });
			const ui = packUi, card = props.view.card, title = cardLibraryDisplayName(card, props.displayName);
			const storyGraphStageBooks = storyGraph ? (storyGraph.nodes || []).filter(function (n) { return Boolean(n.worldbook); }).length : 0;
			const storyGraphGlobalBooks = storyGraph ? (storyGraph.globalWorldbooks || []).length : 0;
			const storyGraphBookCount = storyGraphGlobalBooks + storyGraphStageBooks;
			const storyGraphSection = storyGraph ? h(ui.StageSection, { detail: true,
				title: (globalThis.__dshTavernT?.("common.77141e85") ?? "剧情图"),
				meta: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.0008af30", { p0: (storyGraph.nodes || []).length, p1: storyGraphBookCount }) : ((storyGraph.nodes || []).length + " 阶段 · " + storyGraphBookCount + " 本世界书")),
				foldKey: "card-detail:story-graph",
				help: (globalThis.__dshTavernT?.("cardLibrary.d977b573") ?? "本卡使用多阶段剧情图与分阶段世界书，点击右侧按钮在独立的「剧情图」面板中查看完整图谱与世界书内容。")
			},
				h("div", { className: "dsh-sg-summary-card" },
					h("div", { className: "dsh-sg-summary-top" },
						h("div", null,
							h("strong", null, storyGraph.title || storyGraph.id),
							h("div", { style: { fontSize: "12px", opacity: 0.75, marginTop: "2px" } },
								(globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.281cc187", { p0: storyGraphGlobalBooks, p1: (storyGraph.nodes || []).length, p2: storyGraphStageBooks }) : ("全局 " + storyGraphGlobalBooks + " 本世界书 · " + (storyGraph.nodes || []).length + " 个剧情阶段（" + storyGraphStageBooks + " 本阶段世界书）"))
							)
						),
						typeof props.onOpenStoryGraph === "function" ? h("button", {
							type: "button",
							className: "dsh-tavern-btn",
							onClick: function () { props.onOpenStoryGraph(cardPath); }
						}, (globalThis.__dshTavernT?.("common.94a81bdc") ?? "打开剧情图面板 ↗")) : null
					),
					h("div", { className: "dsh-sg-summary-nodes" },
						(storyGraph.nodes || []).map(function (node) {
							return h("span", { key: node.id, className: "dsh-sg-summary-pill" },
								node.title + (node.isEntry ? (globalThis.__dshTavernT?.("cardLibrary.0da0118c") ?? "（入口）") : node.isTerminal ? (globalThis.__dshTavernT?.("common.c50a7be5") ?? "（终局）") : "")
							);
						})
					)
				)
			) : null;
			// 世界书 right after 基本信息: one row per bound book — its name (a click opens the book's page in 世界书 ↗),
			// where it comes from, 主书, × to unbind; drag the rows to reorder.
			const worldBookPanel = h("div", { className: "dsh-tavern-worldbook" },
				!hasWorldBookBinding && storyGraph ? h("div", { style: { fontSize: "12px", opacity: 0.78, marginBottom: "8px", lineHeight: 1.5 } },
					(globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.0b08ee87", { p0: storyGraphGlobalBooks, p1: storyGraphStageBooks }) : ("这张卡的世界书由「剧情图」按阶段管理（全局 " + storyGraphGlobalBooks + " 本 + 阶段 " + storyGraphStageBooks + " 本），可在「剧情图」面板中完整查看；仍可在此额外绑定普通世界书。"))
				) : null,
				hasWorldBookBinding ? h("ul", { className: "dsh-tavern-worldbook-list", role: "listbox", "aria-label": (globalThis.__dshTavernT?.("cardLibrary.d4993524") ?? "已绑定的世界书"), "data-dragging": worldBookReorder.dragging || undefined },
					boundWorldBooks.map(function (book, index) {
						const id = boundWorldBookIds[index], open = book.available && typeof props.onOpenWorldBook === "function";
						// The binding names only the book; its catalog row carries the cards bound to it (as in the 添加 menu above).
						const where = worldBookSourceLabel(availableWorldBooks.find(function (item) { return worldBookChoiceValue(item) === id; }) || book.source, cardPath);
						return h("li", { key: id, className: "dsh-tavern-worldbook-row" + (book.available ? "" : " is-missing"), role: "option", "aria-selected": false, tabIndex: 0, ...worldBookReorder.row(id) },
							h("div", { className: "dsh-card-fold-row" },
								boundWorldBooks.length > 1 ? h("span", { className: "dsh-tavern-worldbook-grip", "aria-hidden": true, title: (globalThis.__dshTavernT?.("common.2980f293") ?? "拖动排序") },
									h("svg", { width: 10, height: 16, viewBox: "0 0 10 16", fill: "currentColor" }, [4, 8, 12].map(function (y) { return h(React.Fragment, { key: y }, h("circle", { cx: 3, cy: y, r: 1.2 }), h("circle", { cx: 7, cy: y, r: 1.2 })); }))) : null,
								book.available
									? h("button", { type: "button", className: "dsh-card-fold-head dsh-card-book-link", disabled: !open, title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.06147e56", { p0: book.name }) : ("在世界书里打开「" + book.name + "」")),
										onClick: function () { props.onOpenWorldBook(book.source); } },
										h(ui.Glyph, { name: "globe" }), h("span", { className: "dsh-card-book-name" }, book.name),
										where ? h("span", { className: "dsh-card-fold-preview" }, where) : null, open ? h(ui.Glyph, { name: "openExternal" }) : null)
									: h("span", { className: "dsh-tavern-worldbook-missing", title: (globalThis.__dshTavernT?.("common.6f2a0e46") ?? "这本世界书已被删除或移走") }, h(InlineGlyph, { name: "warning" }), (globalThis.__dshTavernT?.("common.9dd90580") ?? "找不到这本世界书")),
								index === 0 ? h(HelpTip, { label: (globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书"), face: (globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书"), faceClassName: "dsh-tavern-worldbook-primary" }, (globalThis.__dshTavernT?.("cardLibrary.e37f2410") ?? "主书：游戏里新建的人物写进这本。") + (boundWorldBooks.length > 1 ? (globalThis.__dshTavernT?.("cardLibrary.06fcec26") ?? "拖动别的书到第一位，就换成它当主书。") : "")) : null,
								h("button", { type: "button", className: "ap-icon-button dsh-card-row-icon", disabled: worldBookBusy, title: (globalThis.__dshTavernT?.("common.80d59b59") ?? "解绑"), "aria-label": (globalThis.__dshTavernT?.("common.80d59b59") ?? "解绑") + (book.available ? "「" + book.name + "」" : (globalThis.__dshTavernT?.("common.b405aaa5") ?? "这本世界书")), onClick: function () { unbindWorldBook(book); } }, h(ui.Glyph, { name: "close" }))));
					})) : null,
				h(WorldBookAddMenu, { choices: worldBookAddChoices, loading: worldBookCatalogLoading, disabled: worldBookBusy, onOpen: function () { loadWorldBookCatalog(); }, onPick: bindWorldBook }),
				worldBookError ? h("div", { className: "dsh-card-error" },
					worldBookError,
					h("button", { className: "dsh-tavern-btn", disabled: worldBookCatalogLoading, onClick: function () { loadWorldBookCatalog(true); } }, worldBookCatalogLoading ? (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…") : (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"))
				) : null,
				worldBookCatalogWarning ? h("div", { className: "dsh-card-error" }, worldBookCatalogWarning) : null
			);
			const coverUrl = props.hasImage ? tavernCardImageUrl(cardPath) : "";
			// The cover: a click shows it large; its bottom-right button uploads a new cover or a card file (CardCoverUpload, useTavernCardCover).
			// 开始游玩 is a standalone primary action in the hero info area (full-width under the cover on narrow screens).
			const cover = h("div", { className: "dsh-card-cover-wrap" },
				coverUrl
					? h("button", { type: "button", className: "dsh-card-cover", "aria-label": (globalThis.__dshTavernT?.("cardLibrary.47395c98") ?? "查看封面"), title: (globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"), onClick: function () { openImageViewer({ src: coverUrl, alt: title || (globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图") }); } }, h("img", { key: coverUrl, src: coverUrl, alt: "", decoding: "async" }))
					: h("span", { className: "dsh-card-cover is-empty", "aria-hidden": true }, h("span", null, title)),
				props.onCoverUpload ? h(CardCoverUpload, { onUpload: props.onCoverUpload, saving: props.coverSaving, disabled: props.busy }) : null);
			const startCard = () => window.dispatchEvent(new CustomEvent("dsh-tavern-play-card", { detail: { path: cardPath } }));
			const playButton = h(ui.Button, {
				primary: true,
				className: "ap-primary dsh-card-play",
				disabled: props.busy,
				onClick: startCard
			}, h(ui.Glyph, { name: "play" }), h("span", null, (globalThis.__dshTavernT?.("cardLibrary.9b65e2ea") ?? "开始游玩")));
			const more = props.menu ? h(CardDetailMenuButton, { menu: props.menu, label: title, disabled: props.busy }) : null;
			const back = props.onBack ? h("button", { type: "button", className: "ap-icon-button dsh-card-back", "aria-label": (globalThis.__dshTavernT?.("cardLibrary.1aa49159") ?? "返回人物卡库"), title: (globalThis.__dshTavernT?.("cardLibrary.1aa49159") ?? "返回人物卡库"), onClick: props.onBack }, h(ui.Glyph, { name: "back" })) : null;
			const name = h("h2", { className: "dsh-card-name", title: cardPath.split("/").pop() }, h("span", { className: "dsh-card-name-text" }, title),
				props.onRename ? h("button", { type: "button", className: "ap-icon-button dsh-card-rename", disabled: props.busy, "aria-label": (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名"), title: (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名"), onClick: props.onRename }, h(ui.Glyph, { name: "edit" })) : null);
			const countItems = [
				boundWorldBooks.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.02811146", { p0: boundWorldBooks.length }) : (boundWorldBooks.length + " 本世界书")) : "",
				storyGraph ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.d09c83d8", { p0: (storyGraph.nodes || []).length, p1: storyGraphBookCount }) : ("剧情图 " + (storyGraph.nodes || []).length + " 阶段 · " + storyGraphBookCount + " 本世界书")) : "",
				stagePacks && stagePacks.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.98284f54", { p0: stagePacks.length }) : (stagePacks.length + " 个素材包")) : "",
				(globalThis.__dshTavernT ? globalThis.__dshTavernT("cardLibrary.cac3b9cb", { p0: 1 + altItems.length }) : ((1 + altItems.length) + " 个开场白"))
			].filter(Boolean);
			const counts = countItems.join(" · ");
			const modernDetail = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.CardLibrary;
			const head = modernDetail?.CardDetailHeaderUi ? h(modernDetail.CardDetailHeaderUi, {
				title, pathLabel: cardPath.split("/").pop(), coverUrl, settings: props.organizationSettings, counts: countItems, more,
				previewLabel: globalThis.__dshTavernT?.("cardLibrary.47395c98") ?? "查看封面",
				onPreview: () => openImageViewer({ src: coverUrl, alt: title || (globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图") }),
				onUpload: props.onCoverUpload, uploading: props.coverSaving,
				uploadLabel: globalThis.__dshTavernT?.("cardLibrary.0865f265") ?? "上传封面或人物卡",
				playLabel: globalThis.__dshTavernT?.("cardLibrary.9b65e2ea") ?? "开始游玩", onPlay: startCard,
				onBack: props.onBack, backLabel: (globalThis.__dshTavernT?.("cardLibrary.1aa49159") ?? "返回人物卡库"),
				onRename: props.onRename, renameLabel: (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名"), busy: props.busy
			}) : h("header", { className: "dsh-card-head" },
				h("div", { className: "dsh-card-banner", "data-empty": coverUrl ? undefined : true }, coverUrl ? h("img", { className: "dsh-card-banner-bg", src: coverUrl, alt: "", "aria-hidden": true }) : null),
				h("div", { className: "dsh-card-title-row" }, back, name, more),
				h("div", { className: "dsh-card-hero" }, cover, h("div", { className: "dsh-card-side" }, props.organizationSettings, h("div", { className: "dsh-card-counts" }, counts)), playButton));
			const cardTextFields = [F("description", (globalThis.__dshTavernT?.("cardLibrary.a0a62a00") ?? "角色描述")), F("personality", (globalThis.__dshTavernT?.("common.492e0da9") ?? "性格")), F("scenario", (globalThis.__dshTavernT?.("cardLibrary.afb68c6a") ?? "场景设定")), F("mes_example", (globalThis.__dshTavernT?.("common.00900926") ?? "对话示例")),
				F("system_prompt", (globalThis.__dshTavernT?.("common.980c195f") ?? "系统提示")), F("post_history_instructions", (globalThis.__dshTavernT?.("common.21965a0a") ?? "历史后指令")), F("creator_notes", (globalThis.__dshTavernT?.("cardLibrary.2c78a6f1") ?? "创作者备注"))];
			const textFields = script ? cardTextFields.concat(scriptField, styleField) : [scriptField].concat(cardTextFields, styleField);
			const greetings = [fold("first_mes", (globalThis.__dshTavernT?.("common.05adbf55") ?? "开场白"), String(card.first_mes || ""), function (v) { return commitField("first_mes", v, "开场白"); })].concat(altItems.map(alternateField),
				[h(InlineField, { key: "alt-new-" + altItems.length, kind: "text", multiline: true, lines: true, wide: true, hideEmpty: true, label: (globalThis.__dshTavernT?.("common.51265d25") ?? "备选开场白"), value: "",
					onCommit: function (v) {
						if (!v.trim()) return;
						const addedId = nextAltIdRef.current++;
						return commitAlternates(function (list) { return list.concat([{ id: addedId, text: v }]); });
					} })]);
			const extensionTotal = extensionCount + mvuResources.length;
			// 素材包: only the packs the card uses (its count is theirs). 自动素材画风 is the card's own, a section of its own beside it
			// (asset-pack-style-ui.js CardGenStyleSection; its presets live in 设置 › 配图), shown however many packs there are.
			const styleSection = stagePacks && ui.CardGenStyleSection ? h(ui.CardGenStyleSection, { cardPath: cardPath, rpc: rpc, openSettings: function () { openSettingsSection("配图"); } }) : null;
			const packSection = stagePacks ? h(ui.StageSection, { detail: true, title: (globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"), meta: stagePacks.length || undefined, foldKey: "card-detail:packs", help: (globalThis.__dshTavernT?.("cardLibrary.014d31e7") ?? "这张卡在舞台上用的素材包，在舞台设置里增减。") },
				stagePacks.length ? (modernDetail?.CardDetailSectionsUi ? h(modernDetail.CardDetailSectionsUi, {
					packs: stagePacks, label: (globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),
					missingLabel: (globalThis.__dshTavernT?.("cardLibrary.d1ce3d00") ?? "本机没有这个素材包"),
					openLabel: (globalThis.__dshTavernT?.("cardLibrary.de5952e6") ?? "在舞台素材里打开"),
					onOpen: function (id) { openCardStagePack(id, props.sessionId); }
				}) : h("ul", { className: "dsh-card-packs", "aria-label": (globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包") }, stagePacks.map(function (pack) {
					return h("li", { key: pack.id, className: "dsh-card-fold-row" + (pack.missing ? " is-missing" : "") },
						h("button", { type: "button", className: "dsh-card-fold-head", disabled: pack.missing, title: pack.missing ? (globalThis.__dshTavernT?.("cardLibrary.d1ce3d00") ?? "本机没有这个素材包") : (globalThis.__dshTavernT?.("cardLibrary.de5952e6") ?? "在舞台素材里打开"), onClick: function () { openCardStagePack(pack.id, props.sessionId); } },
							h(ui.Glyph, { name: "stage" }), h("span", { className: "dsh-card-book-name" }, pack.name), h("span", { className: "dsh-card-fold-preview" }, pack.note)));
				}))) : h(EmptyState, { compact: true, noun: (globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包") })) : null;
			const Page = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.LibraryPage;
			return h(Page || "div", Page ? { className: "ap-ui dsh-card-detail" } : { className: "fork-tab-scroll dsh-card-detail-scroll" },
				h(Page ? tavernModernUi.UI.Stack : "section", { key: conflict.epoch, ...(Page ? { gap: 8, role: "region" } : { className: "ap-ui dsh-card-detail" }), "aria-label": title, onKeyDown: function (event) { if (event.key === "Escape" && !event.defaultPrevented && props.onBack && event.target === event.currentTarget) props.onBack(); } },
					head,
					conflict.notice,
					props.stale && !conflict.notice ? h(ui.HintLine, { text: "这张人物卡在别处改过了", action: "重新载入", onAction: () => loadLatestCard().catch(setError) }) : null,
					error ? h(ui.HintLine, { text: error }) : null,
					h(ui.StageSection, { detail: true, title: (globalThis.__dshTavernT?.("common.b122f813") ?? "基本信息"), foldKey: "card-detail:basic" },
						h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.b122f813") ?? "基本信息"), columns: 1, className: "dsh-card-fields" }, textFields),
						scriptError ? h(ui.HintLine, { text: scriptError }) : null,
						!styleField && styleReferenceError ? h(ui.HintLine, { text: styleReferenceError }) : null),
					h(ui.StageSection, { detail: true, title: (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"), meta: boundWorldBooks.length, foldKey: "card-detail:worldbooks", help: (globalThis.__dshTavernT?.("cardLibrary.2430ba15") ?? "绑定多本时，书里设定互相矛盾，AI 可能会混淆。") }, worldBookPanel),
					storyGraphSection,
					packSection,
					styleSection,
					h(ui.StageSection, { detail: true, title: (globalThis.__dshTavernT?.("common.05adbf55") ?? "开场白"), meta: 1 + altItems.length, foldKey: "card-detail:greetings" },
						h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.05adbf55") ?? "开场白"), columns: 1, className: "dsh-card-fields" }, greetings)),
					h(TavernCardPluginsSection, { path: cardPath }),
					extensionTotal ? h(ui.StageSection, { detail: true, title: (globalThis.__dshTavernT?.("cardLibrary.837f2554") ?? "扩展内容"), meta: extensionTotal, foldKey: "card-detail:extensions", defaultFolded: true,
						help: (globalThis.__dshTavernT?.("cardLibrary.c11a9bd9") ?? "只读：卡里的正则、脚本和其他扩展，这里不执行。") }, extensionPanel()) : null));
		}
		function register(input) {
			const ctx = input.ctx;
			const appendMention = input.appendMention;
			return ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:cards",
				title: (globalThis.__dshTavernT?.("cardLibrary.b72f199d") ?? "人物卡库"),
				order: 3,
				single: true,
				component: function (props) {
					return React.createElement(CardLibraryTab, Object.assign({}, props, {
						appendMention: function (path, label) { appendMention(props.scope.sessionId, "card", path, label); },
						archiveSession: function (sessionId) { return ctx.workspaces.archiveSession(sessionId); },
						openWorldBook: function (source) {
							openTavernSidebarTab(ctx, { type: "dsh-tavern:worldbooks", meta: { worldBookSource: source } }, { sessionId: props.scope.sessionId });
						},
						openStoryGraph: function (cardPath) {
							openTavernSidebarTab(ctx, { type: "dsh-tavern:story-graph", meta: { cardPath: cardPath } }, { sessionId: props.scope.sessionId });
						}
					}));
				}
			}), "dsh-tavern: Better Sidebar card library tab");
		}
		return Object.freeze({ register: register });
		}
		const cardLibraryFeature = createCardLibraryFeatureModule();
