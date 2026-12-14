		// ==== 世界书库 › one book ====
		// The book's page in the 舞台素材 language, like the card detail page: ‹ name ✎ … ⋯ (导出 · 重命名文件… · 在对话中引用 ·
		// 删除世界书…), then StageSection headings — 设置 (全局生效, 说明), 人物卡 (the cards bound to it: a name opens that card's page in
		// 人物卡库, ✕ unbinds, ＋ binds another), 条目 (search,
		// the lamp filter, the sort (书中顺序 · 注入顺序 · 标题) and ＋ on one row; groups 常驻 · 非常驻 · 禁用 · 仅后台变量更新, each a windowed list). An entry's lamp is its
		// state (蓝 常驻, 绿 非常驻, 灰 禁用). Every change saves itself when it is left (R17): one entry update per change, the book
		// itself only when an entry is added or deleted; the head says 正在保存… / 已保存.
		const WORLD_BOOK_SELECTIVE_LOGIC = [(globalThis.__dshTavernT?.("worldbookDetail.b1ec3b0a") ?? "至少一个命中"), (globalThis.__dshTavernT?.("worldbookDetail.74fc540b") ?? "不全部命中"), (globalThis.__dshTavernT?.("worldbookDetail.0de7996c") ?? "全部不命中"), (globalThis.__dshTavernT?.("worldbookDetail.27903e5e") ?? "全部命中")];
		const WORLD_BOOK_CHANNEL_OPTIONS = [
			{ value: "auto", label: (globalThis.__dshTavernT?.("common.4afad877") ?? "自动") },
			{ value: "prefix", label: (globalThis.__dshTavernT?.("common.668cf70f") ?? "稳定前缀") },
			{ value: "tail", label: (globalThis.__dshTavernT?.("common.117ab3d4") ?? "每轮尾部") }
		];
		const WORLD_BOOK_CHANNEL_LABELS = { auto: (globalThis.__dshTavernT?.("common.4afad877") ?? "自动"), prefix: (globalThis.__dshTavernT?.("common.668cf70f") ?? "稳定前缀"), tail: (globalThis.__dshTavernT?.("common.117ab3d4") ?? "每轮尾部") };
		const WORLD_BOOK_CHANNEL_INHERIT = "";
		const WORLD_BOOK_CHANNEL_HINTS = {
			auto: (globalThis.__dshTavernT?.("worldbookDetail.25a44cc5") ?? "静态常驻条目进入稳定前缀。静态非常驻条目按触发词和相关性选择注入，动态条目按运行时规则处理。"),
			prefix: (globalThis.__dshTavernT?.("worldbookDetail.df8efb89") ?? "稳定前缀：固定设定放这里最省 token，改一次才重建一次；含模板或随机的条目仍走每轮尾部。"),
			tail: (globalThis.__dshTavernT?.("worldbookDetail.6f1dde5d") ?? "每轮尾部：每轮都贴着最新消息出现，注意力最高；不看触发词、不吃冷却，但同样计入 Token 预算。")
		};
		function worldBookChannelValue(value) {
			const text = String(value || "auto");
			return WORLD_BOOK_CHANNEL_LABELS[text] ? text : "auto";
		}
		function worldBookEntryTitle(entry) { return entry.comment || entry.title || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目"); }
		// The quiet text after an entry's name: its trigger words, else the start of its text.
		function worldBookEntryHint(entry) {
			const keys = entry.constant === true || isMvuUpdateEntry(entry) ? [] : entry.primaryKeys || [];
			return keys.length ? keys.join("、") : String(entry.content || "").replace(/\s+/g, " ").trim().slice(0, 80);
		}
		function worldBookViewClone(view) { return JSON.parse(JSON.stringify(view || { displayName: "", description: "", entries: [], diagnostics: [] })); }
		// One entry in a group: its lamp (a menu: 常驻 / 非常驻 / 禁用), the name and the quiet hint; a click opens it. `children` is
		// the entry's fields when it opens in place.
		function WorldBookEntryRow(props) {
			const h = React.createElement, entry = props.entry, title = worldBookEntryTitle(entry), hint = worldBookEntryHint(entry);
			return h("li", { className: "dsh-wbd-entry", role: "option", "aria-selected": !!props.selected, "data-open": props.children ? true : undefined, "data-off": entry.enabled === false || undefined },
				h("div", { className: "dsh-wbd-entry-row", onClick: props.onOpen },
					h(packUi.LampMenu, { mode: worldBookEntryLamp(entry), onOff: isMvuUpdateEntry(entry), words: WORLD_BOOK_LAMP_WORDS, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c701008c", { p0: title }) : ("「" + title + "」的状态")),
						anchorClassName: "ap-item-lamp-anchor", className: "ap-item-lamp", onChange: props.onLamp }),
					h("button", { type: "button", className: "dsh-wbd-entry-main", "aria-expanded": !!props.selected, title: title,
						onClick: function (event) { event.stopPropagation(); props.onOpen(); } },
						h("span", { className: "dsh-wbd-entry-name" }, title), hint ? h("span", { className: "dsh-wbd-entry-hint" }, hint) : null),
					props.menu || null),
				props.children || null);
		}
		// 内容: the text reads as prose under its label (like the card page's opened texts); ✎ or a double click turns it into the
		// field, which saves when it is left.
		function WorldBookEntryText(props) {
			const h = React.createElement, [editing, setEditing] = React.useState(false);
			return h("div", { className: "dsh-wbd-text", onBlur: function (event) { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(function () { setEditing(false); }, 0); } },
				h("div", { className: "dsh-wbd-text-head" }, h("span", null, (globalThis.__dshTavernT?.("common.163aec91") ?? "内容")),
					editing ? null : h("button", { type: "button", className: "ap-icon-button dsh-card-fold-edit", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.b527a049") ?? "编辑内容"), title: (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑"), onClick: function () { setEditing(true); } }, h(packUi.Glyph, { name: "edit" }))),
				editing
					? h(InlineField, { kind: "text", multiline: true, lines: true, wide: true, hideLabel: true, trim: false, label: (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), value: props.value, autoEdit: true, onCommit: props.onCommit })
					: h("div", { className: "dsh-wbd-text-body", "data-empty": (globalThis.__dshTavernT?.("worldbookDetail.b4473300") ?? "还没有内容"), onDoubleClick: function () { setEditing(true); } }, props.value));
		}
		// An entry's fields. 标题 · 状态 · 触发词 · 内容 first; the rest of the trigger rules and the SillyTavern-only fields are two
		// folded headings. Each field saves when it is left (onPatch).
		function WorldBookEntryEditor(props) {
			const h = React.createElement, entry = props.entry, background = isMvuUpdateEntry(entry), st = props.format === "sillytavern-worldbook";
			const set = function (patch) { return props.onPatch(patch); };
			const help = function (label, text) { return h(HelpTip, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label + " 说明")) }, text); };
			const number = function (key, label, fallback, extra) {
				return h(InlineField, Object.assign({ key: key, kind: "number", integer: true, label: label, value: entry[key] ?? (extra && extra.optional ? null : fallback),
					onCommit: function (value) { return set({ [key]: value === null ? (extra && extra.optional ? null : fallback) : value }); } }, extra || {}));
			};
			const toggle = function (key, label, checked, tip) {
				return h(InlineRow, { key: key, label: label, help: tip ? help(label, tip) : null }, h(Switch, { label: label, checked: checked, onChange: function (value) { return set({ [key]: value }); } }));
			};
			const words = !background && entry.constant !== true;
			const bookChannel = worldBookChannelValue(props.bookChannel);
			const entryChannel = worldBookChannelValue(entry.channel);
			const channelInherited = entry.channelInherited !== false;
			return h("div", { className: "dsh-wbd-editor" },
				h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), columns: 1, className: "dsh-wbd-fields" },
					h(InlineField, { key: "comment", kind: "text", label: (globalThis.__dshTavernT?.("common.748d7dc7") ?? "标题"), value: entry.comment || "", onCommit: function (value) { return set({ comment: value, title: value }); } }),
					h(InlineRow, { key: "lamp", label: (globalThis.__dshTavernT?.("common.62e951a6") ?? "状态") }, h(packUi.LampMenu, { named: true, mode: worldBookEntryLamp(entry), onOff: background, words: WORLD_BOOK_LAMP_WORDS, label: (globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"), onChange: props.onLamp })),
					!background ? h(InlineField, {
						key: "channel", kind: "menu", label: (globalThis.__dshTavernT?.("worldbookDetail.817f1462") ?? "注入通道"),
						value: channelInherited ? WORLD_BOOK_CHANNEL_INHERIT : entryChannel,
						options: [{ value: WORLD_BOOK_CHANNEL_INHERIT, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.dc311cb4", { p0: WORLD_BOOK_CHANNEL_LABELS[bookChannel] }) : ("跟随整本（" + WORLD_BOOK_CHANNEL_LABELS[bookChannel] + "）")) }].concat(WORLD_BOOK_CHANNEL_OPTIONS),
						help: help((globalThis.__dshTavernT?.("worldbookDetail.817f1462") ?? "注入通道"), (channelInherited ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.75dcb8ad", { p0: WORLD_BOOK_CHANNEL_LABELS[bookChannel] }) : ("跟随整本默认（" + WORLD_BOOK_CHANNEL_LABELS[bookChannel] + "）。")) : "") + WORLD_BOOK_CHANNEL_HINTS[entryChannel]),
						onCommit: function (value) {
							return value === WORLD_BOOK_CHANNEL_INHERIT
								? set({ channel: null, channelInherited: true })
								: set({ channel: value, channelInherited: false });
						}
					}) : null,
					words ? h(InlineField, { key: "primaryKeys", kind: "chips", label: (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), value: entry.primaryKeys || [], help: help((globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), (globalThis.__dshTavernT?.("worldbookDetail.6314153f") ?? "在本轮输入和近期对话中匹配，默认忽略大小写。可以写 /正则/，也可在触发规则中开启整词匹配。")), onCommit: function (value) { return set({ primaryKeys: value }); } }) : null,
					words ? h(InlineField, { key: "secondaryKeys", kind: "chips", label: (globalThis.__dshTavernT?.("worldbookDetail.e58134f3") ?? "二级触发词"), hideEmpty: true, value: entry.secondaryKeys || [], onCommit: function (value) { return set({ secondaryKeys: value }); } }) : null),
				h(WorldBookEntryText, { value: entry.content || "", onCommit: function (value) { return set({ content: value }); } }),
				h(packUi.StageSection, { level: 2, title: (globalThis.__dshTavernT?.("worldbookDetail.7106dc46") ?? "触发规则"), foldKey: "worldbook-detail:entry-rules", defaultFolded: true,
					help: (globalThis.__dshTavernT?.("worldbookDetail.a81d2bc3") ?? "默认扫描 2 条消息，通常是本轮输入和上一条剧情正文。自动注入的静态条目优先按 BM25 相关性挑选，同分时沿用原有激活顺序。") },
					h(InlineGrid, { label: (globalThis.__dshTavernT?.("worldbookDetail.7106dc46") ?? "触发规则"), columns: 2, className: "dsh-wbd-fields" },
						number("order", (globalThis.__dshTavernT?.("common.dc35af8d") ?? "排序"), 100),
						number("displayIndex", (globalThis.__dshTavernT?.("worldbookDetail.0128a293") ?? "展示顺序"), props.index),
						number("scanDepth", (globalThis.__dshTavernT?.("worldbookDetail.9475bc8f") ?? "扫描消息数"), null, { optional: true, min: 0, max: 1000, placeholder: (globalThis.__dshTavernT?.("worldbookDetail.f5a9392b") ?? "跟随世界书") }),
						h(InlineField, { key: "selectiveLogic", kind: "menu", label: (globalThis.__dshTavernT?.("worldbookDetail.9db6f894") ?? "二级条件"), value: entry.selectiveLogic || 0,
							options: WORLD_BOOK_SELECTIVE_LOGIC.map(function (label, value) { return { value: value, label: label }; }), onCommit: function (value) { return set({ selectiveLogic: value }); } }),
						number("delayUntilRecursion", (globalThis.__dshTavernT?.("worldbookDetail.d5a2c0c7") ?? "递归等级"), 0, { min: 0 }),
						h(InlineField, { key: "group", kind: "text", label: (globalThis.__dshTavernT?.("worldbookDetail.058265b8") ?? "包含组"), value: entry.group || "", onCommit: function (value) { return set({ group: value }); } }),
						number("groupWeight", (globalThis.__dshTavernT?.("worldbookDetail.07f9f1f5") ?? "组权重"), 100, { min: 0 }),
						h(InlineField, { key: "position", kind: st ? "number" : "text", integer: st || undefined, label: (globalThis.__dshTavernT?.("worldbookDetail.7649917f") ?? "注入位置"), value: entry.position ?? (st ? 0 : ""),
							onCommit: function (value) { return set({ position: st ? (value === null ? 0 : value) : value }); } }),
						toggle("selective", (globalThis.__dshTavernT?.("worldbookDetail.a6d89c08") ?? "使用二级条件"), entry.selective === true),
						toggle("caseSensitive", (globalThis.__dshTavernT?.("worldbookDetail.e6f5345b") ?? "区分大小写"), entry.caseSensitive === true),
						toggle("matchWholeWords", (globalThis.__dshTavernT?.("worldbookDetail.75a0da54") ?? "整词匹配"), entry.matchWholeWords === true),
						toggle("groupOverride", (globalThis.__dshTavernT?.("worldbookDetail.697b671d") ?? "组内按排序"), entry.groupOverride === true),
						toggle("useGroupScoring", (globalThis.__dshTavernT?.("worldbookDetail.3db756c0") ?? "组内计分"), entry.useGroupScoring === true),
						toggle("excludeRecursion", (globalThis.__dshTavernT?.("worldbookDetail.8c84cdaa") ?? "不被递归触发"), entry.excludeRecursion === true),
						toggle("preventRecursion", (globalThis.__dshTavernT?.("worldbookDetail.331c96a5") ?? "不触发递归"), entry.preventRecursion === true))),
				h(packUi.StageSection, { level: 2, title: (globalThis.__dshTavernT?.("worldbookDetail.06e8a356") ?? "兼容字段"), foldKey: "worldbook-detail:entry-compat", defaultFolded: true,
					help: (globalThis.__dshTavernT?.("worldbookDetail.8514e72c") ?? "只用于和 SillyTavern 互相导入导出，不影响这里的游玩；人物卡脚本仍能读到。") },
					h(InlineGrid, { label: (globalThis.__dshTavernT?.("worldbookDetail.06e8a356") ?? "兼容字段"), columns: 2, className: "dsh-wbd-fields" },
						number("depth", (globalThis.__dshTavernT?.("worldbookDetail.a1128a97") ?? "深度"), 4),
						number("probability", (globalThis.__dshTavernT?.("worldbookDetail.1b95e9d5") ?? "概率 %"), 100, { min: 0, max: 100 }),
						toggle("probabilityEnabled", (globalThis.__dshTavernT?.("worldbookDetail.3680f895") ?? "启用概率"), entry.probabilityEnabled !== false),
						toggle("vectorized", (globalThis.__dshTavernT?.("worldbookDetail.ea611e31") ?? "向量候选"), entry.vectorized === true))));
		}
		function WorldBookDetail(props) {
			const askConfirm = useTavernConfirm(props.sessionId);
			const h = React.createElement, ui = packUi, record = props.record, source = record.source;
			const [draft, setDraft] = React.useState(function () { return worldBookViewClone(record.view); });
			const draftRef = React.useRef(draft);
			draftRef.current = draft;
			const mountedRef = React.useRef(true);
			React.useEffect(function () {
				mountedRef.current = true;
				return function () { mountedRef.current = false; };
			}, []);
			const confirmedViewRef = React.useRef(draft);
			// The parent echoes our own view after a save. Do not keep old books alive just to identify those echoes.
			const savedViewsRef = React.useRef(null);
			if (!savedViewsRef.current) savedViewsRef.current = new WeakSet();
			React.useEffect(function () {
				if (savedViewsRef.current.has(record.view)) return;
				const fresh = worldBookViewClone(record.view);
				confirmedViewRef.current = fresh;
				draftRef.current = fresh;
				setDraft(fresh);
			}, [record.view]);
			const [pending, setPending] = React.useState(0);
			const edits = React.useRef([]), batchFailed = React.useRef(false);
			const deletingRef = React.useRef(false);
			const [deleting, setDeleting] = React.useState(false);
			const [saved, setSaved] = React.useState(false);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("worldbookDetail.cbe956cc") ?? "世界书编辑"));
			const [query, setQuery] = React.useState(""), deferredQuery = React.useDeferredValue(query);
			const [filter, setFilter] = React.useState("all");
			const [entrySort, setEntrySort] = React.useState(function () {
				try { return normalizeWorldBookEntrySort(window.localStorage.getItem(WORLD_BOOK_ENTRY_SORT_STORAGE_KEY)); }
				catch (_) { return "book"; }
			});
			function changeEntrySort(value) {
				const next = normalizeWorldBookEntrySort(value);
				setEntrySort(next);
				try { window.localStorage.setItem(WORLD_BOOK_ENTRY_SORT_STORAGE_KEY, next); } catch (_) {}
			}
			const [openRefs, setOpenRefs] = React.useState(function () { return props.initialOpenRef ? new Set([props.initialOpenRef]) : new Set(); });
			React.useEffect(function () {
				if (!props.initialOpenRef) return;
				setOpenRefs(function (current) { return current.has(props.initialOpenRef) ? current : new Set(current).add(props.initialOpenRef); });
			}, [props.initialOpenRef]);
			const [renaming, setRenaming] = React.useState(false);
			// Writes run one after another. `applyView` (an entry or the name / 说明) is a lean write: the server answers with the
			// revision and the page keeps its own copy; without it (add, delete) the whole book comes back.
			function persist(update, applyView) {
				if (applyView) {
					draftRef.current = applyView(draftRef.current);
					setDraft(draftRef.current);
				}
				if (!edits.current.length) { batchFailed.current = false; setError(""); }
				edits.current.push(applyView);
				setPending(edits.current.length);
				setSaved(false);
				if (props.onDirty) props.onDirty(true, source);
				return props.enqueueWrite(async function () {
					let result;
					try {
						result = await rpc("updateWorldBook", { source: source, lean: !!applyView, update: update }, props.sessionId);
					} catch (err) {
						batchFailed.current = true;
						if (mountedRef.current) setError(String(err && err.message || err));
					}
					edits.current.shift();
					if (result) {
						const committed = applyView ? applyView(confirmedViewRef.current) : result.view;
						confirmedViewRef.current = committed;
						savedViewsRef.current.add(committed);
						if (mountedRef.current) {
							props.onSaved(applyView ? function (current) {
								if (!current || !worldBookSameSource(current.source, source)) return current;
								return Object.assign({}, current, { view: committed, revision: result.revision ?? current.revision });
							} : result, source);
						}
					}
					if (mountedRef.current) {
						// Rebase edits made while an add was in flight, or remove a rejected patch from the draft.
						if (!applyView || !result) {
							let next = confirmedViewRef.current;
							for (const edit of edits.current) if (edit) next = edit(next);
							draftRef.current = next;
							setDraft(next);
						}
						setPending(edits.current.length);
						if (!edits.current.length) {
							setSaved(!batchFailed.current);
							if (props.onDirty) props.onDirty(false, source);
						}
					}
					if (result) notifyTavernDataChanged(["worldbooks", "cards"], mountedRef.current ? "worldbooks" : "");
					return result;
				});
			}
			function applyEntryPatch(base, ref, patch) {
				const bookChannel = worldBookChannelValue(base.channel);
				const localPatch = Object.assign({}, patch);
				if (Object.prototype.hasOwnProperty.call(patch, "channel")) {
					if (patch.channel === null || patch.channel === "") {
						localPatch.channel = bookChannel;
						localPatch.channelInherited = true;
					} else {
						const nextChannel = worldBookChannelValue(patch.channel);
						localPatch.channel = nextChannel;
						localPatch.channelInherited = nextChannel === "auto" && bookChannel === "auto";
					}
				}
				return Object.assign({}, base, { entries: (base.entries || []).map(function (entry) { return entry.ref === ref ? Object.assign({}, entry, localPatch) : entry; }) });
			}
			function patchEntry(ref, patch) {
				if (deletingRef.current || !mountedRef.current) return;
				const sent = Object.assign({}, patch);
				delete sent.title;
				delete sent.channelInherited;
				return persist({ operations: [{ op: "update", ref: ref, patch: sent }] }, function (base) { return applyEntryPatch(base, ref, patch); });
			}
			// 一次点击把整本默认和全部条目同时改掉，之后仍可在条目里单独覆盖或还原为跟随整本。
			function applyBookChannel(value) {
				const nextChannel = worldBookChannelValue(value);
				const inherited = nextChannel === "auto";
				const currentEntries = draftRef.current.entries || [];
				return persist({
					channel: nextChannel,
					operations: currentEntries.map(function (entry) { return { op: "update", ref: entry.ref, patch: { channel: nextChannel } }; })
				}, function (base) {
					return Object.assign({}, base, {
						channel: nextChannel,
						entries: (base.entries || []).map(function (entry) {
							return Object.assign({}, entry, { channel: nextChannel, channelInherited: inherited });
						})
					});
				});
			}
			function saveMeta(key, value) {
				const current = draftRef.current, field = key === "name" ? "displayName" : key;
				if ((current[field] || "") === value) return;
				return persist({ [key]: value }, function (base) { return Object.assign({}, base, { [field]: value }); });
			}
			function openEntry(ref) {
				setOpenRefs(function (current) { const next = new Set(current); if (next.has(ref)) next.delete(ref); else next.add(ref); return next; });
			}
			async function addEntry() {
				if (deletingRef.current || edits.current.length) return;
				const before = new Set(draftRef.current.entries.map(function (entry) { return entry.ref; }));
				const result = await persist({ operations: [{ op: "add", entry: {
					comment: (globalThis.__dshTavernT?.("worldbookDetail.03c91822") ?? "新条目"), content: "", enabled: true, primaryKeys: [], secondaryKeys: [], constant: false, selective: false, selectiveLogic: 0, order: 100,
					position: draftRef.current.format === "sillytavern-worldbook" ? 0 : "after_char", depth: 4, role: 0,
					probabilityEnabled: true, probability: 100, caseSensitive: false, matchWholeWords: false } }] }, null);
				const created = result && result.view && (result.view.entries || []).find(function (entry) { return !before.has(entry.ref); });
				if (!created || !mountedRef.current) return;
				setQuery(""); setFilter("all");
				setOpenRefs(function (current) { return new Set(current).add(created.ref); });
			}
			async function removeEntry(entry) {
				if (!await askConfirm((globalThis.__dshTavernT?.("worldbookDetail.fbdb4a74") ?? "删除后不能恢复。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.d6c06345", { p0: worldBookEntryTitle(entry) }) : ("删除条目「" + worldBookEntryTitle(entry) + "」？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "worldbook-entry" })) return;
				if (!mountedRef.current || deletingRef.current) return;
				// Embedded refs are array offsets. Do not accept actions on the old rows during a splice.
				deletingRef.current = true;
				setDeleting(true);
				try {
					const before = draftRef.current;
					const result = await persist({ operations: [{ op: "delete", ref: entry.ref }] }, null);
					if (!result || !mountedRef.current) return;
					const remaining = before.entries.filter(item => item.ref !== entry.ref);
					setOpenRefs(current => {
						const next = new Set();
						remaining.forEach((item, index) => {
							const ref = before.format === "sillytavern-worldbook" ? item.ref : result.view.entries[index]?.ref;
							if (ref && current.has(item.ref)) next.add(ref);
						});
						return next;
					});
				} finally {
					deletingRef.current = false;
					if (mountedRef.current) setDeleting(false);
				}
			}
			const entries = draft.entries || [];
			const title = draft.displayName || (globalThis.__dshTavernT?.("worldbookDetail.b8fa090b") ?? "未命名世界书");
			const entryMenu = function (entry) {
				return h(ui.Popover, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c95d29dd", { p0: worldBookEntryTitle(entry) }) : ("「" + worldBookEntryTitle(entry) + "」操作")), className: "dsh-wbd-entry-more",
					trigger: function (t) { return h(ui.IconButton, { icon: "more", label: (globalThis.__dshTavernT?.("worldbookDetail.acd3b86a") ?? "条目操作"), "aria-expanded": t.open, className: "ap-icon-button dsh-card-row-icon", onClick: function (event) { event.stopPropagation(); t.toggle(event); } }); },
					content: function (close) { return h(ui.MenuItem, { danger: true, onClick: function () { close(); removeEntry(entry); } }, (globalThis.__dshTavernT?.("worldbookDetail.99056fd2") ?? "删除条目…")); } });
			};
			const currentBookChannel = worldBookChannelValue(draft.channel);
			const editor = function (entry) {
				return h(WorldBookEntryEditor, { key: "editor:" + entry.ref, entry: entry, index: entries.indexOf(entry), format: draft.format, bookChannel: currentBookChannel,
					onPatch: function (patch) { return patchEntry(entry.ref, patch); }, onLamp: function (mode) { return patchEntry(entry.ref, worldBookLampPatch(mode)); } });
			};
			// ---- head
			const more = h(ui.Popover, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: title }) : (title + " 操作")), className: "dsh-wbd-more",
				trigger: function (t) { return h(ui.IconButton, { icon: "more", label: (globalThis.__dshTavernT?.("common.77836d3a") ?? "更多操作"), "aria-expanded": t.open, className: "ap-icon-button dsh-card-more", onClick: t.toggle }); },
				content: function (close) {
					const run = function (fn) { return function () { close(); fn(); }; };
					return h(React.Fragment, null,
						h(ui.MenuItem, { onClick: run(props.onExport) }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
						props.onRename ? h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onRename) }, (globalThis.__dshTavernT?.("common.c2a64683") ?? "重命名文件…")) : null,
						props.onMention ? h(ui.MenuItem, { onClick: run(props.onMention) }, (globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用")) : null,
						h("div", { className: "ap-menu-sep", role: "separator" }),
						h(ui.MenuItem, { danger: true, disabled: props.busy, onClick: run(props.onDelete) }, (globalThis.__dshTavernT?.("worldbookDetail.4b590178") ?? "删除世界书…")));
				} });
			const name = renaming
				? h("div", { className: "dsh-wbd-name-edit", onBlur: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) setTimeout(function () { setRenaming(false); }, 0); } },
					h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("worldbookDetail.37087321") ?? "世界书名称"), hideLabel: true, value: draft.displayName || "", autoEdit: true,
						onCommit: function (value) { setRenaming(false); if (value.trim()) saveMeta("name", value.trim()); } }))
				: h("h2", { className: "dsh-card-name" }, h("span", { className: "dsh-card-name-text", title: title }, title),
					h("button", { type: "button", className: "ap-icon-button dsh-card-rename", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名"), title: (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名"), onClick: function () { setRenaming(true); } }, h(ui.Glyph, { name: "edit" })));
			const from = source.kind === "card" ? "「" + (source.cardName || (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡")) + (globalThis.__dshTavernT?.("worldbookDetail.0bbf8dcd") ?? "」自带") : (globalThis.__dshTavernT?.("common.e1810e12") ?? "独立世界书");
			const head = h("header", { className: "dsh-wbd-head" },
				h("div", { className: "dsh-card-title-row" },
					h("button", { type: "button", className: "ap-icon-button dsh-card-back", "aria-label": (globalThis.__dshTavernT?.("common.20f4da75") ?? "返回世界书库"), title: (globalThis.__dshTavernT?.("common.20f4da75") ?? "返回世界书库"), onClick: props.onBack }, h(ui.Glyph, { name: "back" })),
					name,
					pending || saved ? h("span", { className: "ap-save-state dsh-wbd-save", role: "status" }, pending ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")) : null,
					more),
				h("p", { className: "dsh-wbd-sub" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.0e2cc005", { p0: from, p1: entries.length }) : (from + " · " + entries.length + " 条"))));
			const notes = h(React.Fragment, null,
				props.stale ? h(ui.HintLine, { text: (globalThis.__dshTavernT?.("worldbookDetail.fcc8afeb") ?? "这本世界书在别处改过了"), action: (globalThis.__dshTavernT?.("common.0a12f2eb") ?? "重新载入"), onAction: props.onReload }) : null,
				props.error ? h(ui.HintLine, { text: props.error }) : null,
				error ? h(ui.HintLine, { text: error }) : null,
				(record.view.diagnostics || []).map(function (item, index) { return h(ui.HintLine, { key: "d" + index, text: item.message }); }));
			// ---- 设置 and 人物卡
			const channelGroupKeys = function (event) {
				if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
				const buttons = event.currentTarget && event.currentTarget.querySelectorAll ? Array.from(event.currentTarget.querySelectorAll("button")) : [];
				if (!buttons.length) return;
				const active = typeof document !== "undefined" ? document.activeElement : null;
				const at = Math.max(0, buttons.indexOf(active));
				const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
					: (at + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
				event.preventDefault();
				const chosen = WORLD_BOOK_CHANNEL_OPTIONS[next];
				if (chosen && pending === 0) applyBookChannel(chosen.value);
				if (buttons[next] && buttons[next].focus) buttons[next].focus();
			};
			const settings = h(ui.StageSection, { key: "settings", title: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), foldKey: "worldbook-detail:settings" },
				source.kind === "standalone" ? h(ui.SwitchRow, { icon: "globe", label: (globalThis.__dshTavernT?.("common.3af2ad9a") ?? "全局生效"), checked: props.globalEnabled, disabled: props.busy, onChange: props.onToggleGlobal,
					help: (globalThis.__dshTavernT?.("worldbookDetail.0a79e5df") ?? "所有人物卡都使用这本书。新对话直接生效；已有对话要重新载入人物卡和世界书，这会覆盖对话里对世界书的修改。") }) : null,
				h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), columns: 1, className: "dsh-wbd-fields" },
					h(InlineRow, {
						key: "channel", label: (globalThis.__dshTavernT?.("worldbookDetail.817f1462") ?? "注入通道"),
						help: h(HelpTip, { label: (globalThis.__dshTavernT?.("worldbookDetail.6dd1e0cf") ?? "整本注入通道 说明") }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c9643c9c", { p0: entries.length, p1: WORLD_BOOK_CHANNEL_LABELS[currentBookChannel] }) : ("一键把全部 " + entries.length + " 个条目设为该通道，同时作为整本默认（之后新增的条目自动跟随）；设完还能在条目里单独改成别的通道。当前默认：" + WORLD_BOOK_CHANNEL_LABELS[currentBookChannel] + "。固定设定用稳定前缀，随时会切换、需要更高注意力的用每轮尾部。")))
					}, h("div", { className: "ap-segmented dsh-wbd-channel-seg", role: "group", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.9a662570") ?? "整本注入通道"), onKeyDown: channelGroupKeys },
						WORLD_BOOK_CHANNEL_OPTIONS.map(function (option) {
							return h("button", {
								key: option.value, type: "button", className: "dsh-wbd-channel-opt",
								"aria-pressed": currentBookChannel === option.value,
								disabled: pending > 0 || undefined,
								onClick: function () { applyBookChannel(option.value); }
							}, option.label);
						}))),
					h(InlineField, { key: "description", kind: "text", multiline: true, lines: true, wide: true, hideEmpty: true, label: (globalThis.__dshTavernT?.("common.26670dda") ?? "说明"), value: draft.description || "",
						onCommit: function (value) { return saveMeta("description", value); } })));
			const relations = props.associations;
			const bound = relations ? relations.boundCards || [] : null;
			const unbound = relations ? (relations.cards || []).filter(function (card) { return !card.bound; }) : [];
			const cards = h(ui.StageSection, { key: "cards", title: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), meta: bound ? bound.length : undefined, foldKey: "worldbook-detail:cards",
				help: (globalThis.__dshTavernT?.("worldbookDetail.21c7e76d") ?? "绑定了这本书的人物卡。一张卡绑多本书时，书里设定互相矛盾，AI 可能会混淆。") },
				!bound ? h(PanelLoading, { shape: "rows", count: 1, label: (globalThis.__dshTavernT?.("common.c1719848") ?? "正在读取人物卡…") }) : h(React.Fragment, null,
					bound.length ? h("ul", { className: "dsh-wbd-cards", "aria-label": (globalThis.__dshTavernT?.("common.6ca11c45") ?? "已绑定的人物卡") }, bound.map(function (card) {
						const label = card.name || card.path;
						return h("li", { key: card.path, className: "dsh-wbd-card" },
							h("button", { type: "button", className: "dsh-wbd-card-link", title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0062c8b2", { p0: label }) : ("在人物卡库打开「" + label + "」")), onClick: function () { props.onOpenCard(card.path); } },
								h(ui.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, label), h(ui.Glyph, { name: "openExternal" })),
							h("button", { type: "button", className: "ap-icon-button dsh-card-row-icon", disabled: props.bindingBusy, title: (globalThis.__dshTavernT?.("common.80d59b59") ?? "解绑"), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.385fe7f4", { p0: label }) : ("解绑「" + label + "」")),
								onClick: function () { props.onUnbindCard(card.path); } }, h(ui.Glyph, { name: "close" })));
					})) : null,
					h(WorldBookAddMenu, { label: (globalThis.__dshTavernT?.("common.79cd85fb") ?? "绑定人物卡"), noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), choices: unbound.map(function (card) { return { value: card.path, name: card.name || card.path, note: "" }; }),
						loading: false, disabled: props.bindingBusy, onOpen: function () {}, onPick: props.onBindCard })));
			// ---- 条目
			const groups = sortWorldBookEditorGroups(groupWorldBookEditorEntries(entries, deferredQuery, filter), entries, entrySort);
			const narrowing = !!deferredQuery.trim() || filter !== "all";
			const filterName = WORLD_BOOK_ENTRY_FILTERS.find(function (item) { return item[0] === filter; })[1];
			const filterMenu = h(ui.Popover, { label: (globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目"), className: "ap-filter-anchor",
				trigger: function (t) { return h(ui.Button, { className: "ap-icon-button", "data-on": filter !== "all" || undefined, "aria-label": filter === "all" ? (globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.d246e184", { p0: filterName }) : ("筛选条目：" + filterName)), "aria-expanded": t.open, title: (globalThis.__dshTavernT?.("common.dcce9a14") ?? "筛选"), onClick: t.toggle }, h(ui.Glyph, { name: "filter" })); },
				content: function (close) {
					return WORLD_BOOK_ENTRY_FILTERS.map(function (item) {
						return h("button", { key: item[0], type: "button", role: "menuitemradio", "aria-checked": filter === item[0], className: "ap-menu-item ap-lamp-opt", "data-mode": item[0], onClick: function () { setFilter(item[0]); close(); } },
							h("span", { className: "ap-lamp-dot" }), h("span", { className: "ap-lamp-opt-name" }, item[1]), filter === item[0] ? h("span", { className: "ap-state-check" }, h(ui.Glyph, { name: "check" })) : null);
					});
				} });
			const tools = h("div", { className: "dsh-wbd-tools" },
				h(ui.PackSearchBox, { label: (globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"), placeholder: (globalThis.__dshTavernT?.("worldbookDetail.df7533b0") ?? "搜索标题、内容或触发词"), value: query, onChange: setQuery }),
				filterMenu,
				h(ui.SortMenu, { sort: entrySort, onSort: changeEntrySort, sorts: WORLD_BOOK_ENTRY_SORTS }),
				h(ui.IconButton, { icon: "plus", label: (globalThis.__dshTavernT?.("worldbookDetail.ca62aa6b") ?? "新增条目"), disabled: pending > 0, onClick: addEntry }));
			const row = function (item) {
				const entry = item.entry, open = openRefs.has(entry.ref);
				return h(WorldBookEntryRow, { key: entry.ref, entry: entry, selected: open, onOpen: function () { openEntry(entry.ref); },
					onLamp: function (mode) { return patchEntry(entry.ref, worldBookLampPatch(mode)); }, menu: open ? entryMenu(entry) : null }, open ? editor(entry) : null);
			};
			const shownGroups = WORLD_BOOK_ENTRY_GROUPS.filter(function (group) { return groups[group.key].length; });
			const list = deleting ? h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") })
				: !entries.length ? h(EmptyState, { noun: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目") })
				: !shownGroups.length ? h(EmptyState, { query: deferredQuery, filter: filter !== "all" ? filterName : "", noun: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), onClear: function () { setQuery(""); setFilter("all"); } })
				: shownGroups.map(function (group) {
					return h(ui.StageSection, { key: group.key, level: 2, title: group.title, meta: groups[group.key].length, help: group.help, foldKey: "worldbook-detail:group:" + group.key, className: "dsh-wbd-group", reveal: narrowing },
						h(ui.WindowedItems, { className: "dsh-wbd-entries", label: group.title, items: groups[group.key], render: row }));
				});
			const entryCount = narrowing ? groups.constant.length + groups.keyword.length + groups.off.length + groups.background.length + " / " + entries.length : entries.length;
			const keys = function (event) { if (event.key === "Escape" && !event.defaultPrevented && props.onBack && event.target === event.currentTarget) props.onBack(); };
			const body = h(React.Fragment, null, settings, cards,
				h(ui.StageSection, { key: "entries", title: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), meta: entryCount, foldKey: "worldbook-detail:entries" }, tools, list));
			return h("div", { className: "fork-tab-scroll dsh-wbd-detail-scroll" },
				h("section", { className: "ap-ui dsh-wbd-detail", "aria-label": title, tabIndex: -1, onKeyDown: keys }, head, notes, body));
		}
