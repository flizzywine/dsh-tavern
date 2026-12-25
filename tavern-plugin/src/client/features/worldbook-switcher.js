// 世界书快捷面板：顶栏世界书按钮下方弹出，只做两件高频小事——换书、开关条目。
// 编辑、导入导出、绑定人物卡都留在右侧栏的世界书库，面板里的「完整」直接跳过去。
const WBSW_STORAGE_KEY = "dsh-tavern-worldbook-switcher";

function readWbSwitcherSelected() {
	try {
		const saved = JSON.parse(window.localStorage.getItem(WBSW_STORAGE_KEY) || "null");
		return saved && typeof saved.selectedKey === "string" ? saved.selectedKey : "";
	} catch (_) { return ""; }
}

function writeWbSwitcherSelected(key) {
	try { window.localStorage.setItem(WBSW_STORAGE_KEY, JSON.stringify({ selectedKey: String(key || "") })); } catch (_) {}
}

function wbSourceKey(source) {
	if (!source || typeof source !== "object") return "";
	return source.kind === "card" ? "card:" + String(source.cardPath || "") : "standalone:" + String(source.path || "");
}

function wbRowLabel(entry) {
	return String(entry && (entry.title || entry.comment) || "").trim() || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目");
}

// 本地先翻开关，等写入返回再换成服务端视图；写入失败回滚。
function wbEntryToggled(record, ref, enabled) {
	if (!record || !record.view || !Array.isArray(record.view.entries)) return record;
	const entries = record.view.entries.map(entry => entry.ref === ref ? Object.assign({}, entry, { enabled: enabled }) : entry);
	const view = Object.assign({}, record.view, { entries: entries });
	if (typeof record.view.enabledCount === "number") view.enabledCount = entries.filter(entry => entry.enabled !== false).length;
	return Object.assign({}, record, { view: view });
}

// 下拉分组：全局生效的书最常用，放最前；其余独立书与人物卡内置书各成一组。
function wbCatalogGroups(catalog) {
	const byName = (left, right) => String(left.name || "").localeCompare(String(right.name || ""), "zh-Hans-CN");
	const standalone = (catalog && catalog.standalone || []).slice().sort(byName);
	const embedded = (catalog && catalog.embedded || []).slice().sort(byName);
	return [
		{ label: (globalThis.__dshTavernT?.("common.3af2ad9a") ?? "全局生效"), rows: standalone.filter(row => row.globalEnabled === true) },
		{ label: (globalThis.__dshTavernT?.("worldbookSwitcher.daa56966") ?? "其他世界书"), rows: standalone.filter(row => row.globalEnabled !== true) },
		{ label: (globalThis.__dshTavernT?.("worldbookSwitcher.5d01f72a") ?? "人物卡内置"), rows: embedded }
	].filter(group => group.rows.length > 0);
}

function wbPickDefault(rows, selectedKey) {
	return rows.find(row => row.key === selectedKey) || rows.find(row => row.globalEnabled === true) || rows[0] || null;
}

function createWorldBookSwitcherFeatureModule() {
	let switcherState = { open: false, anchor: null, rect: null, sessionId: "" };
	const switcherListeners = new Set();

	// 面板每次打开都会重新挂载。目录和上次打开的那本书留在 window 上，打开即渲染，
	// 再按 revision 后台校验：只有真的改过才重新取整本，不再每次都转一圈「正在读取」。
	function readSwitcherCache() {
		try {
			const value = window.__dshTavernWorldBookSwitcher;
			return value && typeof value === "object" ? value : null;
		} catch (_) { return null; }
	}
	function writeSwitcherCache(patch) {
		try {
			const cache = readSwitcherCache() || {};
			window.__dshTavernWorldBookSwitcher = Object.assign({}, cache, patch);
		} catch (_) {}
	}
	function cachedBook(key) {
		const cache = readSwitcherCache();
		const books = cache && cache.books;
		return books && key && books[key] ? books[key] : null;
	}
	// localStorage 为空（换设备、清缓存）时，目录里默认那本书已经在内存缓存里：
	// 直接拿它首屏渲染，不必再空等一次冷加载。
	function cachedDefaultBook() {
		const cache = readSwitcherCache();
		const rows = cache && cache.catalog && Array.isArray(cache.catalog.all) ? cache.catalog.all : null;
		if (!rows || rows.length === 0) return null;
		const row = wbPickDefault(rows, readWbSwitcherSelected());
		return row ? cachedBook(row.key) : null;
	}
	// 每本缓存都带着整份条目正文，只留最近几本，避免长期运行越攒越大。
	const SWITCHER_BOOK_CACHE_LIMIT = 6;
	function rememberBook(cacheKey, book) {
		if (!cacheKey || !book) return;
		const cache = readSwitcherCache() || {};
		const books = Object.assign({}, cache.books || {}, { [cacheKey]: book });
		const keys = Object.keys(books);
		for (const stale of keys.slice(0, Math.max(0, keys.length - SWITCHER_BOOK_CACHE_LIMIT))) delete books[stale];
		writeSwitcherCache({ books: books });
	}

	function publishSwitcher(next) {
		switcherState = Object.assign({}, switcherState, next);
		for (const listener of Array.from(switcherListeners)) {
			try { listener(); } catch (_) {}
		}
	}

	function subscribeSwitcher(listener) {
		switcherListeners.add(listener);
		return function () { switcherListeners.delete(listener); };
	}

	function snapshotSwitcher() {
		return switcherState;
	}

	function openWorldBookSwitcher(anchor, sessionId) {
		const element = anchor && anchor.nodeType === 1 ? anchor : null;
		if (switcherState.open && switcherState.anchor === element) {
			publishSwitcher({ open: false, anchor: null, rect: null });
			return false;
		}
		let rect = null;
		if (element) {
			const box = element.getBoundingClientRect();
			rect = { top: box.top, left: box.left, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
		}
		publishSwitcher({ open: true, anchor: element, rect: rect, sessionId: String(sessionId || "") });
		return true;
	}

	function closeWorldBookSwitcher() {
		if (!switcherState.open) return;
		publishSwitcher({ open: false, anchor: null, rect: null });
	}

	async function loadWbCatalog(sessionId) {
		const result = await rpcWithTimeout("listWorldBooks", {}, sessionId);
		const tag = function (row, source) { return Object.assign({}, row, { key: wbSourceKey(source), source: source }); };
		const standalone = (result && Array.isArray(result.standalone) ? result.standalone : []).map(row => tag(row, { kind: "standalone", path: row.path }));
		const cardRows = (result && Array.isArray(result.embedded) ? result.embedded : []).map(row => tag(row, { kind: "card", cardPath: row.cardPath }));
		// 人物卡内置的世界书属于它那张卡：本局用的是别的卡，就不该在这里看见。
		// 宿主没带回会话卡（老版本、或这一局没有卡）时保持原样，全部列出。
		const scoped = Boolean(result && typeof result.sessionCardPath === "string");
		const embedded = scoped ? cardRows.filter(row => row.cardPath === result.sessionCardPath) : cardRows;
		return { standalone: standalone, embedded: embedded, all: standalone.concat(embedded) };
	}

	// the one shared switch; the row click stays the big target.
	function WbSwitch(props) {
		const h = React.createElement;
		return h("span", { className: "dsh-tavern-wbsw-switch", onClick: function (event) { event.stopPropagation(); } },
			h(Switch, { label: props.label || props.title, title: props.title, checked: Boolean(props.checked), disabled: Boolean(props.disabled), onChange: function (next) { props.onChange(next); } }));
	}

	function WorldBookSwitcherPanel(props) {
		const h = React.createElement;
		const state = props.state;
		const sessionId = state.sessionId;
		const cache = readSwitcherCache();
		const initialBook = cachedBook(readWbSwitcherSelected()) || cachedDefaultBook();
		const [catalog, setCatalog] = React.useState(cache && cache.catalog ? cache.catalog : null);
		const [book, setBook] = React.useState(initialBook);
		const [loading, setLoading] = React.useState(!initialBook);
		const [error, setError] = React.useState("");
		const [query, setQuery] = React.useState("");
		const [geometry, setGeometry] = React.useState(null);
		const rootRef = React.useRef(null);
		const fullBookFetch = React.useRef(false);

		async function selectRow(row, options) {
			if (!row) return;
			setError("");
			const held = cachedBook(row.key);
			// 换书时先用缓存里那本顶上，避免又空等一次读取；随后按 revision 校验。
			if (!(options && options.quiet) && held) setBook(Object.assign({}, held, { key: row.key, source: row.source }));
			try {
				const ifRevision = held && held.revision !== undefined ? held.revision : null;
				// 列表只需要条目名和开关：先取摘要视图（几 KB），正文等用户搜索时再补。
				const record = await rpcWithTimeout("getWorldBook", { source: row.source, ifRevision: ifRevision, summaryOnly: true }, sessionId);
				if (record && record.unchanged === true) {
					if (held) setBook(Object.assign({}, held, { key: row.key, source: row.source }));
				} else {
					const next = Object.assign({}, record, { key: row.key, source: row.source });
					setBook(next);
					rememberBook(row.key, next);
				}
				setQuery("");
				writeWbSwitcherSelected(row.key);
			} catch (err) {
				setError(String(err && err.message || err));
			}
		}

		React.useEffect(function () {
			let alive = true;
			if (!initialBook) setLoading(true);
			loadWbCatalog(sessionId).then(async function (next) {
				if (!alive) return;
				setCatalog(next);
				writeSwitcherCache({ catalog: next });
				const row = wbPickDefault(next.all, readWbSwitcherSelected());
				if (row) await selectRow(row, { quiet: true });
				if (alive) setLoading(false);
			}).catch(function (err) {
				if (!alive) return;
				setError(String(err && err.message || err));
				setLoading(false);
			});
			return function () { alive = false; };
		}, [sessionId]);

		// 贴在按钮下方，水平居中于按钮，整块不越出视口；窄屏铺满宽度。
		React.useLayoutEffect(function () {
			const rect = state.rect;
			const vw = window.innerWidth || 1280;
			const vh = window.innerHeight || 720;
			const width = Math.min(320, vw - 16);
			const top = Math.max(8, rect ? rect.bottom + 8 : 72);
			const height = Math.max(240, Math.min(520, vh - top - 8));
			const center = rect ? rect.left + rect.width / 2 : vw / 2;
			const left = Math.max(8, Math.min(vw - width - 8, Math.round(center - width / 2)));
			setGeometry({ left: left, top: top, width: width, height: height });
		}, [state.rect]);

		React.useEffect(function () {
			function onPointer(event) {
				const root = rootRef.current;
				if (!root || root.contains(event.target)) return;
				if (state.anchor && state.anchor.contains(event.target)) return;
				// The modern picker portals its menu alongside the panel, outside the clipped shell.
				const portal = root.parentElement;
				if (portal && portal.hasAttribute("data-worldbook-switcher-portal") && portal.contains(event.target)) return;
				// the book menu (InlineField) opens in the shared popup layer on <body>; a pick there is inside.
				if (event.target && event.target.closest && event.target.closest(".fork-inline-layer")) return;
				closeWorldBookSwitcher();
			}
			function onKey(event) { if (event.key === "Escape") closeWorldBookSwitcher(); }
			document.addEventListener("pointerdown", onPointer, true);
			document.addEventListener("keydown", onKey);
			return function () {
				document.removeEventListener("pointerdown", onPointer, true);
				document.removeEventListener("keydown", onKey);
			};
		}, [state.anchor]);

		async function toggleEntry(entry, next) {
			if (!book) return;
			const previous = book;
			const optimistic = wbEntryToggled(book, entry.ref, next);
			setBook(optimistic);
			rememberBook(optimistic.key, optimistic);
			try {
				// lean：服务端只回 revision，视图用本地这份，省掉每次开关的整本传输。
				const record = await rpc("updateWorldBook", { source: previous.source, expectedRevision: previous.revision, lean: true, update: { operations: [{ op: "update", ref: entry.ref, patch: { enabled: next } }] } }, sessionId);
				const saved = Object.assign({}, optimistic, {
					revision: record && record.revision !== undefined ? record.revision : optimistic.revision,
					globalEnabled: record && typeof record.globalEnabled === "boolean" ? record.globalEnabled : optimistic.globalEnabled
				});
				setBook(saved);
				rememberBook(saved.key, saved);
				notifyTavernDataChanged(["worldbooks"], "worldbook-switcher");
			} catch (err) {
				setBook(previous);
				rememberBook(previous.key, previous);
				if (err.code === "REVISION_CONFLICT") await selectRow(previous);
				setError(String(err && err.message || err));
			}
		}

		function openLibrary() {
			closeWorldBookSwitcher();
			props.openLibrary(book ? book.source : null, sessionId);
		}

		const allEntries = book && book.view && Array.isArray(book.view.entries) ? book.view.entries : [];
		// 摘要视图只带元数据：一旦开始搜索，就补拉一次整本，保证正文全文搜索可用。
		React.useEffect(function () {
			if (!query.trim() || !book || book.summaryOnly !== true || fullBookFetch.current) return;
			const key = book.key, source = book.source;
			fullBookFetch.current = true;
			rpcWithTimeout("getWorldBook", { source: source }, sessionId).then(function (record) {
				fullBookFetch.current = false;
				if (!record || record.unchanged === true) return;
				const restored = Object.assign({}, record, { key: key, source: source });
				setBook(function (current) { return current && current.key === key ? restored : current; });
				rememberBook(key, restored);
			}, function () { fullBookFetch.current = false; });
		}, [query, book]);
		const needle = query.trim().toLocaleLowerCase();
		const entries = needle ? allEntries.filter(function (entry) {
			return [entry.title, entry.comment, entry.content].concat(entry.primaryKeys || [], entry.secondaryKeys || [])
				.some(value => String(value || "").toLocaleLowerCase().includes(needle));
		}) : allEntries;
		const groups = wbCatalogGroups(catalog);
		const ModernWorldBookSwitcher = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.WorldbookWorkbench?.WorldBookSwitcherUi;
		if (ModernWorldBookSwitcher) return h(ModernWorldBookSwitcher, {
			rootRef: rootRef, geometry: geometry, book: book, groups: groups, entries: entries, allEntries: allEntries,
			loading: loading, error: error, query: query, needle: needle, setQuery: setQuery,
			selectKey: function (value) { const row = (catalog ? catalog.all : []).find(item => item.key === value); if (row) void selectRow(row); },
			openLibrary: openLibrary, toggleEntry: function (entry, enabled) { void toggleEntry(entry, enabled); }, rowLabel: wbRowLabel
		});

		return h("div", {
			ref: rootRef,
			className: "dsh-tavern-wbsw-shell",
			role: "dialog", "aria-label": (globalThis.__dshTavernT?.("worldbookSwitcher.350f0aee") ?? "世界书快捷面板"),
			style: geometry
				? { left: geometry.left + "px", top: geometry.top + "px", width: geometry.width + "px", height: geometry.height + "px" }
				: { visibility: "hidden" }
		},
			h("div", { className: "dsh-tavern-wbsw-head" },
				// the shared inline menu, its groups are 独立 / the card's own books.
				h(InlineField, {
					kind: "menu", className: "dsh-tavern-wbsw-select", label: (globalThis.__dshTavernT?.("worldbookSwitcher.6143800d") ?? "选择世界书"), hideLabel: true, value: book ? book.key : "", disabled: groups.length === 0,
					options: groups.length === 0 ? [{ value: "", label: (globalThis.__dshTavernT?.("worldbookSwitcher.1daaec8a") ?? "暂无世界书") }] : groups.flatMap(function (group) {
						return group.rows.map(row => ({ value: row.key, label: row.name + (row.cardName ? " · " + row.cardName : ""), group: group.label }));
					}),
					onCommit: function (value) {
						const row = (catalog ? catalog.all : []).find(item => item.key === value);
						if (row) void selectRow(row);
					}
				}),
				h("button", { type: "button", className: "dsh-tavern-wbsw-btn", title: (globalThis.__dshTavernT?.("worldbookSwitcher.535be19b") ?? "在右侧栏打开完整世界书库"), onClick: openLibrary }, (globalThis.__dshTavernT?.("worldbookSwitcher.6e6e5811") ?? "完整"))),
			h("div", { className: "dsh-tavern-wbsw-list" },
				// the shared loading and empty states.
				loading ? h(PanelLoading, { label: (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…") }) : null,
				error ? h("div", { className: "dsh-tavern-wbsw-error", role: "alert" }, error) : null,
				!loading && !book && !error ? h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("worldbookSwitcher.10bdf856") ?? "还没有世界书。点「完整」进入世界书库导入。") }) : null,
				!loading && book && entries.length === 0 ? (needle ? h(EmptyState, { compact: true, plain: true, query: query.trim(), onClear: function () { setQuery(""); } }) : h(EmptyState, { compact: true, noun: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目") })) : null,
				entries.map(function (entry) {
					const enabled = entry.enabled !== false;
					const gateState = entry.gateControlled === true ? (entry.gateEffectiveEnabled === true ? "on" : (enabled ? "off" : "standby")) : "";
					const gateLabel = gateState === "on"
						? (globalThis.__dshTavernT?.("worldbookDetail.gateOn") ?? "程序开启")
						: gateState === "off"
							? (globalThis.__dshTavernT?.("worldbookDetail.gateOff") ?? "程序关闭")
							: gateState === "standby"
								? (globalThis.__dshTavernT?.("worldbookDetail.gateStandby") ?? "程序待命")
								: "";
					const effectiveEnabled = gateState ? gateState === "on" : enabled;
					return h("div", { key: entry.ref, className: "dsh-tavern-wbsw-row" + (effectiveEnabled ? "" : " is-disabled"), "data-gate": gateState || undefined, onClick: function () { void toggleEntry(entry, !enabled); } },
						h(WbSwitch, { checked: enabled, title: enabled ? (globalThis.__dshTavernT?.("worldbookSwitcher.6968384c") ?? "停用条目") : (globalThis.__dshTavernT?.("worldbookSwitcher.8029c35e") ?? "启用条目"), onChange: function (next) { void toggleEntry(entry, next); } }),
						h("span", { className: "dsh-tavern-wbsw-row-name", title: wbRowLabel(entry) }, wbRowLabel(entry)),
						gateLabel ? h("span", { className: "dsh-wbd-gate-badge", "data-gate": gateState }, gateLabel) : null);
				})),
			allEntries.length > 8 ? h("div", { className: "dsh-tavern-wbsw-footer" },
				h(SearchBox, { bare: true, inputClassName: "dsh-tavern-wbsw-search", value: query, placeholder: (globalThis.__dshTavernT?.("worldbookSwitcher.afdcaa5d") ?? "搜索条目…"), label: (globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"), onChange: function (value) { setQuery(value); } })) : null);
	}

	function WorldBookSwitcherLayer(props) {
		const state = React.useSyncExternalStore(subscribeSwitcher, snapshotSwitcher, snapshotSwitcher);
		if (!state.open) return null;
		return React.createElement(WorldBookSwitcherPanel, { key: state.sessionId, state: state, openLibrary: props.openLibrary });
	}

	function register(input) {
		const container = document.createElement("div");
		container.className = "dsh-tavern-wbsw-portal";
		document.body.append(container);
		const root = require("react-dom/client").createRoot(container);
		root.render(React.createElement(WorldBookSwitcherLayer, { openLibrary: input.openLibrary }));
		return function () {
			closeWorldBookSwitcher();
			try { root.unmount(); } catch (_) {}
			container.remove();
		};
	}

	return Object.freeze({
		register: register,
		open: openWorldBookSwitcher,
		close: closeWorldBookSwitcher,
		snapshot: snapshotSwitcher,
		catalogGroups: wbCatalogGroups,
		pickDefault: wbPickDefault
	});
}

const worldBookSwitcherFeature = createWorldBookSwitcherFeatureModule();
