		// An entry's lamp, the one place its state is read: 常驻 (constant) · 非常驻 (keyword) · 禁用 (off); an entry only for the
		// background variable update or program-managed rules ([mvu_code]) is 启用 / 禁用 (on / off). The lamp's words are the groups' titles.
		function worldBookEntryLamp(entry) {
			if (isMvuUpdateEntry(entry) || isMvuCodeEntry(entry)) return entry.enabled === false ? "off" : "on";
			return entry.enabled === false ? "off" : entry.constant === true ? "constant" : "keyword";
		}
		function worldBookLampPatch(mode) { return mode === "off" ? { enabled: false } : mode === "on" ? { enabled: true } : { enabled: true, constant: mode === "constant" }; }
		const WORLD_BOOK_LAMP_WORDS = { constant: (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻"), keyword: (globalThis.__dshTavernT?.("worldbookLibrary.6d17ba0f") ?? "非常驻"), on: (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用"), off: (globalThis.__dshTavernT?.("worldbookLibrary.be70be5a") ?? "禁用") };
		function worldBookEntryTag(entry) {
			if (!entry || isMvuUpdateEntry(entry) || isMvuCodeEntry(entry)) return "";
			const title = String(entry.comment || entry.title || "").trim();
			const match = title.match(/^\[([a-zA-Z0-9_\-\u4e00-\u9fa5]{1,32})\]/);
			return match ? match[1] : "";
		}
		// The entry list in groups — 常驻 · 非常驻 · 禁用 · 仅后台变量更新 · 程序管理 · 以及按标题 [tag] 自动分组 — each in the book's order; `filter` keeps one lamp.
		function groupWorldBookEditorEntries(entries, query, filter) {
			const groups = { constant: [], keyword: [], off: [], background: [], code: [] };
			const needle = String(query || "").trim().toLocaleLowerCase();
			for (const [index, entry] of (entries || []).entries()) {
				const background = isMvuUpdateEntry(entry), code = isMvuCodeEntry(entry), lamp = worldBookEntryLamp(entry);
				if (filter && filter !== "all" && (background || code || lamp !== filter)) continue;
				if (needle && ![entry.comment, entry.title, entry.content, ...(entry.primaryKeys || []), ...(entry.secondaryKeys || [])].join("\n").toLocaleLowerCase().includes(needle)) continue;
				let groupKey = code ? "code" : background ? "background" : lamp;
				if (!code && !background) {
					const tag = worldBookEntryTag(entry);
					if (tag) {
						groupKey = "tag:" + tag.toLocaleLowerCase();
						if (!groups[groupKey]) groups[groupKey] = [];
					}
				}
				groups[groupKey].push({ entry: entry, index: index });
			}
			return groups;
		}
		// @include-domain worldbook-mvu-entry.js
		// @include-domain worldbook-entry-dynamic.js
		// @include-domain worldbook-prompt-order.js
		// 条目排序 (one choice for every book, like the library's sort): 书中顺序 is the book's own order; 注入顺序 is the order the
		// entries are joined into the prompt (top first, the server's promptOrder); 标题 by the entry's name. Each group sorts on its own.
		const WORLD_BOOK_ENTRY_SORT_STORAGE_KEY = "dsh-tavern-worldbook-entry-sort";
		const WORLD_BOOK_ENTRY_SORT_REVERSE_STORAGE_KEY = "dsh-tavern-worldbook-entry-sort-reverse";
		const WORLD_BOOK_ENTRY_SORTS = [["book", (globalThis.__dshTavernT?.("worldbookLibrary.3f92c922") ?? "世界书内条目顺序")], ["prompt", (globalThis.__dshTavernT?.("worldbookLibrary.02277c30") ?? "注入顺序")], ["title", (globalThis.__dshTavernT?.("common.748d7dc7") ?? "标题")]];
		function normalizeWorldBookEntrySort(value) { return WORLD_BOOK_ENTRY_SORTS.some(function (item) { return item[0] === value; }) ? value : "book"; }
		// `reversed` turns each group round (倒序).
		function sortWorldBookEditorGroups(groups, entries, sort, reversed) {
			let compare = null;
			if (sort === "prompt") {
				const rank = new Map(promptOrder(entries || []).map(function (entry, position) { return [entry, position]; }));
				compare = function (a, b) { return rank.get(a.entry) - rank.get(b.entry); };
			} else if (sort === "title") {
				const name = function (entry) { return String(entry.comment || entry.title || ""); };
				compare = function (a, b) { return name(a.entry).localeCompare(name(b.entry), "zh-Hans-CN", { numeric: true }) || a.index - b.index; };
			}
			const sorted = {};
			for (const key of Object.keys(groups)) {
				const list = compare ? groups[key].slice().sort(compare) : groups[key].slice();
				sorted[key] = reversed ? list.reverse() : list;
			}
			return sorted;
		}
		// @include-domain worldbook-layout-reorder.js
		const WORLD_BOOK_BACKGROUND_HELP = (globalThis.__dshTavernT?.("worldbookLibrary.b89ac581") ?? "只交给后台变量更新任务，不发给正文模型");
		const WORLD_BOOK_CODE_HELP = "程序管理变量的规则说明，仅供阅读参考，不发给前后台模型（0 Token）";
		const WORLD_BOOK_ENTRY_GROUPS = [
			{ key: "constant", title: (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻"), help: (globalThis.__dshTavernT?.("worldbookLibrary.649105db") ?? "每轮都进入上下文，不用匹配触发词。") },
			{ key: "keyword", title: (globalThis.__dshTavernT?.("worldbookLibrary.6d17ba0f") ?? "非常驻"), help: (globalThis.__dshTavernT?.("worldbookLibrary.6029427f") ?? "静态条目命中触发词后注入尾部，也可由 Agent 按需检索。") },
			{ key: "off", title: (globalThis.__dshTavernT?.("worldbookLibrary.be70be5a") ?? "禁用"), help: (globalThis.__dshTavernT?.("worldbookLibrary.97d3218a") ?? "不参与游玩。") },
			{ key: "background", title: (globalThis.__dshTavernT?.("worldbookLibrary.0c3859c5") ?? "仅后台变量更新"), help: WORLD_BOOK_BACKGROUND_HELP },
			{ key: "code", title: "程序管理", help: WORLD_BOOK_CODE_HELP }];
		const WORLD_BOOK_TAG_GROUP_META = {
			world_event: { title: "世界事件", help: "标记为 [world_event] 的条目，供世界事件引擎按条件与权重读取。" },
			constant_tool: { title: "常驻工具", help: "标记为 [constant_tool] 的常驻基础工具声明，进入稳定前缀。" },
			dynamic_tool: { title: "非常驻工具", help: "标记为 [dynamic_tool] 的非常驻场景工具，按条件动态激活并经万能工具调用。" },
			tool_module: { title: "工具模块", help: "标记为 [tool_module] 的条目，按条件动态挂载为万能工具可用模块。" },
			initvar: { title: "初始变量", help: "标记为 [initvar] 的条目，定义对局初始变量快照。" }
		};
		function worldBookEditorGroupDefs(groups) {
			const defs = WORLD_BOOK_ENTRY_GROUPS.slice();
			const seen = new Set(defs.map(function (item) { return item.key; }));
			for (const key of Object.keys(groups || {})) {
				if (seen.has(key) || !key.startsWith("tag:")) continue;
				seen.add(key);
				const tagKey = key.slice(4);
				const firstEntry = (groups[key] && groups[key][0] && groups[key][0].entry) || null;
				const rawTag = (firstEntry && worldBookEntryTag(firstEntry)) || tagKey;
				const meta = WORLD_BOOK_TAG_GROUP_META[tagKey];
				defs.push({
					key: key,
					title: meta ? meta.title : "[" + rawTag + "]",
					help: meta ? meta.help : ("按标题标签 [" + rawTag + "] 自动分组的条目。")
				});
			}
			return defs;
		}
		const WORLD_BOOK_ENTRY_FILTERS = [["all", (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ["constant", (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻")], ["keyword", (globalThis.__dshTavernT?.("worldbookLibrary.6d17ba0f") ?? "非常驻")], ["off", (globalThis.__dshTavernT?.("worldbookLibrary.be70be5a") ?? "禁用")]];

		const WORLD_BOOK_SORT_STORAGE_KEY = "dsh-tavern-worldbook-sort";
		const WORLD_BOOK_SORT_REVERSE_STORAGE_KEY = "dsh-tavern-worldbook-sort-reverse";
		// 正序 reads 导入时间 newest first, 名称 A→Z, 条目数 most first (as 人物卡库); 倒序 turns each band round.
		const WORLD_BOOK_SORTS = [["imported", (globalThis.__dshTavernT?.("cardOrganization.86e07167") ?? "导入时间")], ["name", (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称")], ["entries", (globalThis.__dshTavernT?.("worldbookLibrary.b795a52b") ?? "条目数")]];
		// The saved sort: the earlier 最新导入 / 最早导入 are 导入时间 正序 / 倒序; retired or unknown values fall back to the default.
		function readWorldBookSort(storedSort, storedReverse) {
			if (storedSort === "newest" || storedSort === "oldest") return { sort: "imported", reversed: storedSort === "oldest" };
			if (!WORLD_BOOK_SORTS.some(function (item) { return item[0] === storedSort; })) return { sort: "imported", reversed: false };
			return { sort: storedSort, reversed: storedReverse === "1" };
		}
		const WORLD_BOOK_BANDS = { global: 0, card: 1, off: 2 };
		function worldBookSameSource(left, right) {
			if (!left || !right || left.kind !== right.kind) return false;
			return left.kind === "card" ? left.cardPath === right.cardPath : left.path === right.path;
		}
		// The library's rows from listWorldBooks (+ the open chat's card binding): every book once, with its state seen from
		// that card — 全局 (standalone, globally on) · 本卡 (bound to the card; a card's own book counts when nothing else is
		// bound) · 关闭. Without a card there is no 本卡 and a card's book has no state to switch. The first bound book is 主书;
		// a bound book that is gone stays as a row so it can be switched off.
		function worldBookLibraryRows(catalog) {
			const cardPath = catalog && catalog.sessionCardPath || "";
			const binding = cardPath ? catalog.sessionBinding : null;
			const bound = !binding ? [] : binding.kind === "multiple" ? binding.books || [] : binding.source ? [binding] : [];
			function boundIndex(source) { return bound.findIndex(function (book) { return worldBookSameSource(book.source, source); }); }
			function row(item, kind) {
				const source = kind === "card" ? { kind: "card", cardPath: item.cardPath } : { kind: "standalone", path: item.path };
				const index = boundIndex(source), global = kind === "standalone" && item.globalEnabled === true;
				const state = global ? "global" : index >= 0 ? "card" : "off";
				const options = kind === "standalone" ? (cardPath ? ["global", "card", "off"] : ["global", "off"]) : cardPath ? ["card", "off"] : [];
				return { id: (kind === "card" ? "card:" + item.cardPath : "book:" + item.path), kind: kind, source: source, resourcePath: kind === "card" ? item.cardPath : item.path,
					name: item.name, cardName: kind === "card" ? item.cardName || "" : "", boundCards: item.boundCards || [], own: kind === "card" && item.cardPath === cardPath, available: true,
					entryCount: Number(item.entryCount) || 0, enabledCount: Number(item.enabledCount) || 0, diagnostics: Number(item.diagnostics) || 0,
					importedAt: Number(item.importedAt) || 0, revision: item.revision, bound: index >= 0, boundIndex: index, primary: index === 0, state: state, rank: WORLD_BOOK_BANDS[state], options: options };
			}
			const rows = (catalog && catalog.standalone || []).map(function (item) { return row(item, "standalone"); })
				.concat((catalog && catalog.embedded || []).map(function (item) { return row(item, "card"); }));
			bound.forEach(function (book, index) {
				if (rows.some(function (item) { return worldBookSameSource(item.source, book.source); })) return;
				const kind = book.source.kind === "card" ? "card" : "standalone";
				rows.push({ id: (kind === "card" ? "card:" + book.source.cardPath : "book:" + book.source.path), kind: kind, source: book.source, resourcePath: book.source.cardPath || book.source.path,
					name: book.name || "", cardName: "", own: false, available: false, entryCount: 0, enabledCount: 0, diagnostics: 0, importedAt: 0,
					bound: true, boundIndex: index, primary: index === 0, state: "card", rank: WORLD_BOOK_BANDS.card, options: ["card", "off"] });
			});
			return rows;
		}
		function worldBookRowMatches(row, query) {
			const needle = String(query || "").trim().toLocaleLowerCase();
			return !needle || [row.name, row.cardName].some(function (value) { return String(value || "").toLocaleLowerCase().includes(needle); });
		}
		// Bands in a fixed order (`rank`: the band each row had when the list was read); 本卡 keeps the card's own order (主书
		// first), 关闭 lists independent books before cards' books, and the chosen sort orders the rest.
		function orderWorldBookLibraryRows(rows, sort, reversed, rank) {
			const direction = reversed ? -1 : 1;
			const byName = function (left, right) { return String(left.name || "").localeCompare(String(right.name || ""), "zh-Hans-CN", { numeric: true }); };
			const byKey = sort === "name" ? byName
				: sort === "entries" ? function (left, right) { return right.entryCount - left.entryCount; }
				: function (left, right) { return right.importedAt - left.importedAt; };
			const band = function (row) { return rank && rank.has(row.id) ? rank.get(row.id) : row.rank; };
			return (rows || []).slice().sort(function (left, right) {
				const byBand = band(left) - band(right);
				if (byBand !== 0) return byBand;
				if (left.bound && right.bound && band(left) === WORLD_BOOK_BANDS.card) return left.boundIndex - right.boundIndex;
				const byKind = (left.kind === "card" ? 1 : 0) - (right.kind === "card" ? 1 : 0);
				if (byKind !== 0) return byKind;
				return (byKey(left, right) || byName(left, right) || String(left.resourcePath).localeCompare(String(right.resourcePath), "zh-CN")) * direction;
			});
		}
		function worldBookStateTitles(cardName) {
			return { global: (globalThis.__dshTavernT?.("worldbookLibrary.d622bd23") ?? "全局：所有人物卡都使用"), card: (globalThis.__dshTavernT?.("worldbookLibrary.d413447f") ?? "本卡：只在") + (cardName ? "「" + cardName + "」" : (globalThis.__dshTavernT?.("common.44fd2492") ?? "这张人物卡")) + (globalThis.__dshTavernT?.("common.0e2d3a3c") ?? "使用"), off: (globalThis.__dshTavernT?.("worldbookLibrary.b608edc0") ?? "关闭：不使用") };
		}

		const WORLD_BOOK_RECALL_STEPS = [
			{ title: (globalThis.__dshTavernT?.("worldbookLibrary.909d6909") ?? "常驻条目直接加入上下文"), body: (globalThis.__dshTavernT?.("worldbookLibrary.9a88557f") ?? "静态常驻条目默认写入注入头部（可改为注入尾部），无需匹配触发词。") },
			{ title: (globalThis.__dshTavernT?.("worldbookLibrary.38371b6a") ?? "匹配触发词"), body: (globalThis.__dshTavernT?.("worldbookLibrary.c5b1b5c4") ?? "默认扫描本轮输入和上一条剧情正文，跳过开场白。非常驻条目按主触发词和启用的二级条件匹配，扫描消息数可以单独设置。") },
			{ title: (globalThis.__dshTavernT?.("worldbookLibrary.9e114357") ?? "按相关性自动注入正文"), body: (globalThis.__dshTavernT?.("worldbookLibrary.1accaf79") ?? "用 BM25 比较对话与命中条目的标题、触发词和正文，在 Token 预算内每轮最多注入 5 条。注入后冷却 10 个已完成的剧情回合，成功压缩上下文后重置冷却。") },
			{ title: (globalThis.__dshTavernT?.("worldbookLibrary.e6818e1b") ?? "动态条目有变化时追加"), body: (globalThis.__dshTavernT?.("worldbookLibrary.60ffde0d") ?? "参与注入的 EJS 或提示词模板初次生效或结果变化时，只在本轮上下文追加一次，保留原有消息和缓存前缀。") },
			{ title: (globalThis.__dshTavernT?.("worldbookLibrary.08bf52b6") ?? "Agent 按需检索正文"), body: (globalThis.__dshTavernT?.("worldbookLibrary.9f0e2bb1") ?? "Agent 可按标题、别名或剧情线索检索，包括未注入和冷却中的条目。未入选的命中标题在单独的 Token 预算内提示。") }
		];
		const WORLD_BOOK_RECALL_NOTES = [
			(globalThis.__dshTavernT?.("worldbookLibrary.66f12eec") ?? "人物卡绑定的世界书与全局世界书合并使用，同一本书只加载一次。"),
			(globalThis.__dshTavernT?.("worldbookLibrary.7a606a5c") ?? "可检索的动态条目使用最近一次渲染的快照。")
		];
		// The 「?」 right after the 世界书库 heading text, inside the h2 like the stage pages' section heads (owner 11-24).
		function WorldBookRecallGuide() {
			const h = React.createElement;
			return h(HelpTip, { label: (globalThis.__dshTavernT?.("worldbookLibrary.cc01a705") ?? "世界书如何召回") },
				h("span", { className: "dsh-tavern-recall-tip" },
					h("b", { className: "dsh-tavern-recall-title" }, (globalThis.__dshTavernT?.("worldbookLibrary.cc01a705") ?? "世界书如何召回")),
					h("ol", { className: "dsh-tavern-recall-steps" }, WORLD_BOOK_RECALL_STEPS.map(function (step) {
						return h("li", { key: step.title }, h("b", null, step.title), h("span", null, step.body));
					})),
					h("ul", { className: "dsh-tavern-recall-notes" }, WORLD_BOOK_RECALL_NOTES.map(function (note) { return h("li", { key: note }, note); }))));
		}
		// One book in the library list: the name opens it (as does the row), 主书 and where the book comes from (worldBookSourceLabel) follow the
		// name, then the entry count and the state tag. Right click, Shift+F10 / the menu key or a long press: 打开 · 在对话中引用 ·
		// 复制 · 导出 · 删除… (复制 makes a standalone copy, also of a card's own book).
		function WorldBookLibraryRow(props) {
			const h = React.createElement, row = props.row;
			const rowMenu = packUi.useContextMenu({ label: (row.name || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")) + (globalThis.__dshTavernT?.("common.eddbcfbd") ?? " 操作"), content: row.available ? function (close) {
				const run = function (fn) { return function () { close(); fn(); }; };
				return h(React.Fragment, null,
					h(packUi.MenuItem, { onClick: run(props.onOpen) }, (globalThis.__dshTavernT?.("common.65fc81e1") ?? "打开")),
					props.mention ? h(packUi.MenuItem, { onClick: run(props.onMention) }, (globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用")) : null,
					h(packUi.MenuItem, { disabled: props.busy, onClick: run(props.onCopy) }, (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
					h(packUi.MenuItem, { onClick: run(props.onExport) }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
					h("div", { className: "ap-menu-sep", role: "separator" }),
					h(packUi.MenuItem, { danger: true, disabled: props.busy, onClick: run(props.onDelete) }, (globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…")));
			} : null });
			const open = function (event) {
				const target = event.target;
				if (!event.currentTarget.contains(target) || (target.closest && target.closest("button,a,input,label,[role=menu],[role=dialog]"))) return;
				props.onOpen();
			};
			const where = row.available ? worldBookSourceLabel(row.kind === "card" ? { kind: "card", cardPath: row.resourcePath, cardName: row.cardName } : row, props.cardPath) : "";
			const count = row.enabledCount === row.entryCount ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: row.entryCount }) : (row.entryCount + " 条")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.59d02571", { p0: row.enabledCount, p1: row.entryCount }) : (row.enabledCount + " / " + row.entryCount + " 条"));
			return h("li", Object.assign({ className: "ap-pack-row dsh-tavern-wblib-row" + (row.available ? " is-openable" : " is-missing"), "data-state": row.state, onClick: row.available ? open : undefined }, rowMenu.target),
				rowMenu.layer,
				h("span", { className: "ap-pack-title" },
					row.available
						? h("button", { type: "button", className: "ap-pack-name", "data-dsh-list-key": props.listKey, title: row.name, "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bb6cc13a", { p0: row.name }) : ("打开 " + row.name)), "aria-keyshortcuts": rowMenu.trigger["aria-keyshortcuts"], onClick: function (event) { event.stopPropagation(); props.onOpen(); } }, row.name)
						: h("span", { className: "ap-pack-name is-missing", title: (globalThis.__dshTavernT?.("common.6f2a0e46") ?? "这本世界书已被删除或移走") }, h(InlineGlyph, { name: "warning" }), (globalThis.__dshTavernT?.("common.9dd90580") ?? "找不到这本世界书")),
					row.primary ? h(HelpTip, { label: (globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书"), face: (globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书"), faceClassName: "dsh-tavern-worldbook-primary" }, (globalThis.__dshTavernT?.("worldbookLibrary.98bb558d") ?? "主书：游戏里新建的人物写进这本。在人物卡库的世界书列表里拖动排序可以换主书。")) : null,
					where ? h("span", { className: "dsh-tavern-wblib-where", title: where }, where) : null,
					row.diagnostics ? h("span", { className: "ap-hint-mark", role: "img", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.b155c0f5", { p0: row.diagnostics }) : (row.diagnostics + " 个诊断")), title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.b155c0f5", { p0: row.diagnostics }) : (row.diagnostics + " 个诊断")) }, h(InlineGlyph, { name: "warning" })) : null),
				row.available ? h("span", { className: "dsh-tavern-wblib-count", title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.f7dc5e65", { p0: row.enabledCount, p1: row.entryCount }) : ("启用 " + row.enabledCount + " 条，共 " + row.entryCount + " 条")) }, count) : null,
				row.options.length ? h(packUi.PackStateTag, { scope: props.scope, id: row.id, name: row.name || (globalThis.__dshTavernT?.("common.b405aaa5") ?? "这本世界书") }) : null);
		}

		// Keep rejected edits outside the displayed snapshot: reload must show the other writer's version first.
		function useRevisionDraft(reload, apply, setError) {
			const rejected = React.useRef([]), banner = React.useRef(null);
			const [phase, setPhase] = React.useState("");
			const [epoch, setEpoch] = React.useState(0);
			React.useEffect(() => { if (phase === "conflict") banner.current?.scrollIntoView({ block: "nearest" }); }, [phase]);
			function reject(edit) {
				rejected.current.push(edit);
				setPhase("conflict");
			}
			async function resolve() {
				setError("");
				if (phase === "conflict") {
					setPhase("loading");
					try {
						await reload();
						setEpoch(n => n + 1);
						setPhase("review");
					} catch (err) { setError(err); setPhase("conflict"); }
				} else if (phase === "review") {
					const edits = rejected.current.splice(0);
					setPhase("");
					for (const edit of edits) {
						try { await apply(edit); }
						catch (err) { reject(edit); setError(err); }
					}
				}
			}
			const review = phase === "review", loading = phase === "loading", h = React.createElement;
			const notice = phase ? h("div", { role: "alert", ref: banner },
				h(packUi.HintLine, { text: loading ? "正在重新载入…" : review ? "已载入最新内容，请核对后再应用你的改动。" : "内容已被修改，本次未保存。你的改动已保留。",
					action: loading ? null : review ? "重新应用" : "重新载入", onAction: resolve }),
				h("details", null, h("summary", null, "查看未保存的改动"), rejected.current.map((edit, index) =>
					h("p", { key: index, style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, edit.preview))),
				review ? h("button", { type: "button", className: "dsh-tavern-btn", onClick: () => { rejected.current = []; setPhase(""); } }, "放弃未保存的改动") : null) : null;
			return { reject, notice, epoch };
		}

		function createWorldBookLibraryFeatureModule() {
		const bookWrites = createLibraryWriteQueue();
		// @include features/worldbook-detail.js
		// @include features/worldbook-layout.js
		function WorldBookLibraryTab(props) {
			const listReturn = useDshListReturn();
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
			// 世界书库列表（库文件 + 全局生效标记）与会话无关，只有「本卡」跟着本局的人物卡。把上一次结果放在 window 上跨面板实例复用：
			// 重开面板或切换会话先直接渲染（别的会话留下的先不带本卡），再后台刷新，不必再等一次空加载。
			const initialCatalog = (function () {
				try {
					const cached = window.__dshTavernWorldBookCatalog;
					if (!cached || typeof cached !== "object") return null;
					return cached.forSession === props.scope.sessionId ? cached : Object.assign({}, cached, { sessionCardPath: "", sessionCardName: "", sessionBinding: null });
				} catch (_) { return null; }
			})();
			const [catalog, setCatalog] = React.useState(initialCatalog);
			const [catalogWarning, setCatalogWarning] = React.useState("");
			const [record, setRecord] = React.useState(null);
			const [associations, setAssociations] = React.useState(null);
			const [layoutOpen, setLayoutOpen] = React.useState(false);
			const [layoutSnapshot, setLayoutSnapshot] = React.useState(null);
			const [initialEntryRef, setInitialEntryRef] = React.useState("");
			const [returnToLayout, setReturnToLayout] = React.useState(false);
			const [loading, setLoading] = React.useState(!initialCatalog);
			const [recordLoading, setRecordLoading] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [bindingBusy, setBindingBusy] = React.useState(false);
			const [searchQuery, setSearchQuery] = React.useState("");
			const [savedSort] = React.useState(function () {
				try { return readWorldBookSort(window.localStorage.getItem(WORLD_BOOK_SORT_STORAGE_KEY), window.localStorage.getItem(WORLD_BOOK_SORT_REVERSE_STORAGE_KEY)); }
				catch (_) { return readWorldBookSort(null, null); }
			});
			const [sortMode, setSortMode] = React.useState(savedSort.sort);
			const [sortReversed, setSortReversedState] = React.useState(savedSort.reversed);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("worldbookLibrary.4fc71981") ?? "世界书库"));
			const [bookPending, setBookPending] = React.useState({});
			const frozenBands = React.useRef({ key: null, rank: null });
			const sessionRef = React.useRef(null);
			sessionRef.current = props.scope.sessionId;
			const importInput = React.useRef(null);
			// The book and its card associations arrive separately now; late answers from a
			// previous selection must not overwrite the current one.
			const loadSequence = React.useRef(0);
			const refreshModule = React.useRef(null);
			const draftDirty = React.useRef(false);
			const activeSourceRef = React.useRef(null);
			activeSourceRef.current = record ? record.source : null;
			function sameSource(left, right) {
				if (!left || !right || left.kind !== right.kind) return false;
				return left.kind === "card" ? left.cardPath === right.cardPath : left.path === right.path;
			}
			function sourceKey(source) {
				if (!source) return "";
				return source.kind === "card" ? "card:" + source.cardPath : "standalone:" + source.path;
			}
			const [recordStale, setRecordStale] = React.useState(false);
			const requestedSource = props.tab && props.tab.meta && props.tab.meta.worldBookSource ? props.tab.meta.worldBookSource : null;
			const sessionMode = useTavernSessionMode(props.scope.sessionId);
			const h = React.createElement;
			if (!refreshModule.current) refreshModule.current = createWorldBookLibraryRefreshModule({
				// 本卡 is the open chat's card: its binding (in order, 主书 first) comes with the list. A card that can no longer be
				// read has no 本卡.
				load: async function () {
					const sessionId = sessionRef.current;
					const result = Object.assign({ standalone: [], embedded: [] }, await rpcWithTimeout("listWorldBooks", {}, sessionId), { forSession: sessionId });
					if (!result.sessionCardPath) return result;
					const binding = await rpcWithTimeout("getWorldBookBinding", { cardPath: result.sessionCardPath }, sessionId).then(function (answer) { return answer.binding; }, function () { return null; });
					return binding ? Object.assign(result, { sessionBinding: binding }) : Object.assign(result, { sessionCardPath: "", sessionCardName: "" });
				},
				onValue: function (result) { try { window.__dshTavernWorldBookCatalog = result; } catch (_) {} setCatalog(result); setCatalogWarning(worldBookCatalogDiagnostic(result)); },
				onError: function (err) { setError(String(err && err.message || err)); },
				onBusyChange: setLoading
			});
			function refresh() {
				setError("");
				refreshModule.current.request();
				return refreshModule.current.whenIdle();
			}
			function load(source, entryRef, fromLayout) {
				const loadId = ++loadSequence.current;
				const sameBook = Boolean(source && sameSource(activeSourceRef.current, source));
				setRecordStale(false);
				setInitialEntryRef(entryRef || "");
				setReturnToLayout(Boolean(fromLayout));
				if (source) setLayoutOpen(false);
				if (!source) {
					activeSourceRef.current = null;
					draftDirty.current = false;
					setRecordLoading(false);
					setRecord(null);
					setAssociations(null);
					return Promise.resolve();
				}
				if (!sameBook) {
					activeSourceRef.current = null;
					draftDirty.current = false;
					setRecord(null);
					setAssociations(null);
				}
				setRecordLoading(true); setError("");
				// Entries paint as soon as the book is read: the association scan walks the whole
				// card library for the binding panel below, so it must not hold the book open.
				// 已经拿着同一本书的 revision 时走条件读取：文件没改就复用本地这份，
				// 不再把整本文档取回来再解析一遍。
				const known = sameBook && record ? record.revision : null;
				const bookArgs = known === undefined || known === null ? { source: source } : { source: source, ifRevision: known };
				const bookRequest = bookWrites.wait(sourceKey(source)).then(function () {
					if (loadSequence.current !== loadId) return;
					return rpcWithTimeout("getWorldBook", bookArgs, props.scope.sessionId);
				}).then(function (result) {
					if (loadSequence.current !== loadId) return;
					if (result && result.unchanged === true) { setRecordLoading(false); return; }
					activeSourceRef.current = result && result.source ? result.source : source;
					setRecord(result);
					setRecordLoading(false);
				}, function (err) {
					if (loadSequence.current !== loadId) return;
					activeSourceRef.current = null;
					setRecord(null); setAssociations(null);
					setError(String(err && err.message || err)); setRecordLoading(false);
				});
				const associationRequest = rpcWithTimeout("getWorldBookAssociations", { source: source }, props.scope.sessionId).then(function (result) {
					if (loadSequence.current !== loadId) return;
					setAssociations(result && result.associations ? result.associations : { cards: [], boundCards: [], conflict: false });
				}, function () {});
				return Promise.all([bookRequest, associationRequest]);
			}
			function reloadAssociations(source) {
				return rpcWithTimeout("getWorldBookAssociations", { source: source }, props.scope.sessionId).then(function (result) {
					const relations = result && result.associations ? result.associations : { cards: [], boundCards: [], conflict: false };
					if (sameSource(activeSourceRef.current, source)) setAssociations(relations);
					return relations;
				});
			}
			function refreshLayoutSummary() {
				const sessionId = sessionRef.current;
				return rpcWithTimeout("getWorldBookPromptLayout", {}, sessionId).then(function (result) {
					if (result && result.summary) setLayoutSnapshot(result);
					return result;
				}, function () { return null; });
			}
			// An open book must follow external edits too, not only the catalog.
			function refreshAll() {
				const listed = refresh();
				const summaryTask = refreshLayoutSummary();
				if (!record) return Promise.all([listed, summaryTask]);
				if (draftDirty.current) { setRecordStale(true); return Promise.all([listed, summaryTask]); }
				const source = record.source;
				// 书没改就只回一个空壳：切会话、重开面板不再把整本文档取回来再解析一遍。
				const ifRevision = record.revision === undefined ? null : record.revision;
				return Promise.all([listed, summaryTask, rpcWithTimeout("getWorldBook", { source: source, ifRevision: ifRevision }, props.scope.sessionId).then(function (result) {
					if (result && result.unchanged === true) return;
					if (document.activeElement?.closest?.('.dsh-wbd-detail .fork-inline-field')) { setRecordStale(true); return; }
					setRecord(function (current) { return current === record && !draftDirty.current ? result : current; });
				}, function () {})]);
			}
			useVisibleDataRefresh(props.visible, function (event) { return tavernDataChangeAffects(event, ["worldbooks", "cards"], "worldbooks"); }, refreshAll, props.scope.sessionId);
			React.useEffect(function () { return function () { refreshModule.current.dispose(); }; }, []);
			React.useEffect(function () { if (requestedSource) load(requestedSource); }, [JSON.stringify(requestedSource)]);
			function clear() {
				loadSequence.current += 1;
				activeSourceRef.current = null;
				draftDirty.current = false;
				setRecordStale(false);
				setRecordLoading(false);
				setRecord(null); setAssociations(null); setInitialEntryRef("");
				if (returnToLayout) { setReturnToLayout(false); setLayoutOpen(true); }
				if (props.ctx && props.tab) props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
			}
			function setSortReversed(value) {
				setSortReversedState(value);
				try { window.localStorage.setItem(WORLD_BOOK_SORT_REVERSE_STORAGE_KEY, value ? "1" : "0"); } catch (_) {}
			}
			// Another sort starts 正序 (as 人物卡库).
			function changeSortMode(value) {
				const next = readWorldBookSort(value, null).sort;
				setSortMode(next);
				setSortReversed(false);
				try { window.localStorage.setItem(WORLD_BOOK_SORT_STORAGE_KEY, next); } catch (_) {}
			}
			async function importFile(file) { if (!file) return; setBusy(true); setError(""); try { const result = await rpc("importWorldBook", { payload: await parseTextResourceFile(file) }, props.scope.sessionId); await refresh(); await load({ kind: "standalone", path: result.worldBook.path }); notifyTavernDataChanged(["worldbooks"], "worldbooks"); } catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); } }
			async function toggleGlobal(enabled) {
                if (!record || busy) return;
                const targetSource = record.source;
                setBusy(true); setError("");
                try {
                    const result = await rpc("setGlobalWorldBook", { source: targetSource, enabled: enabled }, props.scope.sessionId);
                    setRecord(function (previous) { return previous && sameSource(previous.source, targetSource) ? Object.assign({}, previous, { globalEnabled: result.globalEnabled }) : previous; }); await refresh(); notifyTavernDataChanged(["worldbooks"], "worldbooks");
                } catch (err) { setError(String(err && err.message || err)); }
                finally { setBusy(false); }
            }
			async function rename() {
				if (!record || record.source.kind !== "standalone" || busy) return;
				const { source, revision } = record;
				const current = source.path.split("/").pop();
				const name = await askTavernText({ title: (globalThis.__dshTavernT?.("worldbookLibrary.78af0fbc") ?? "重命名世界书文件"), initialValue: current, maxLength: 120 });
				if (name === null || name === current) return;
				setBusy(true); setError("");
				try {
					const result = await rpc("renameResource", { path: source.path, name: name, expectedRevision: revision }, props.scope.sessionId);
					await refresh();
					if (sameSource(activeSourceRef.current, source)) await load({ kind: "standalone", path: result.resource.path });
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function remove(source, name, revision) {
				if (busy || bindingBusy || !source) return;
				const detail = source.kind === "card" ? (globalThis.__dshTavernT?.("worldbookLibrary.e0dc7c45") ?? "将移除人物卡内的整本世界书，保留人物卡其他内容，并解除相关绑定。") : (globalThis.__dshTavernT?.("worldbookLibrary.acd4c777") ?? "工作版和原版都会删除，并解除相关绑定。");
				if (!await askConfirm(detail, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.2bf4cf44", { p0: name }) : ("删除世界书“" + name + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "worldbook" })) return;
				setBusy(true); setError("");
				try {
					await rpc("deleteWorldBook", { source: source, expectedRevision: revision }, props.scope.sessionId);
					if (sameSource(activeSourceRef.current, source)) clear();
					await refresh(); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			async function exportFile() { if (!record) return; try { const result = await rpc("exportWorldBook", { source: record.source }, props.scope.sessionId); const item = result.worldBook; downloadTavernBlob(new Blob([JSON.stringify(item.document, null, 2)], { type: "application/json" }), (item.name || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")) + ".json"); } catch (err) { setError(String(err && err.message || err)); } }
			async function bindCard(cardPath) {
				if (!record || !cardPath) return;
				setBindingBusy(true); setError("");
				try {
					await rpc("bindWorldBook", { cardPath: cardPath, source: record.source }, props.scope.sessionId);
					await reloadAssociations(record.source); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBindingBusy(false); }
			}
			async function unbindCard(cardPath) {
				if (!record || !cardPath) return;
				setBindingBusy(true); setError("");
				try {
					await rpc("unbindWorldBook", { cardPath: cardPath, source: record.source }, props.scope.sessionId);
					await reloadAssociations(record.source); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBindingBusy(false); }
			}
			if (recordLoading) return h("div", { className: "fork-tab-scroll dsh-wbd-detail-scroll" }, h("div", { className: "ap-ui dsh-wbd-detail" }, h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…") })));
			if (record) {
				const bookPath = record.source.kind === "card" ? record.source.cardPath : record.source.path;
				return h(WorldBookDetail, { key: sourceKey(record.source), record: record, sessionId: props.scope.sessionId, initialOpenRef: initialEntryRef, onBack: clear, stale: recordStale, error: error, busy: busy || bindingBusy,
					enqueueWrite: function (write) { return bookWrites.enqueue(sourceKey(record.source), write); },
					onReload: function () { if (!draftDirty.current) return load(record.source, initialEntryRef, returnToLayout); },
					onDirty: function (value, dirtySource) {
						if (dirtySource && !sameSource(activeSourceRef.current, dirtySource)) return;
						draftDirty.current = value;
						if (!value) setRecordStale(false);
					},
					onSaved: function (result, savedSource) {
						const targetSource = savedSource || (result && typeof result === "object" ? result.source : null);
						setRecord(function (current) {
							if (!current || !current.source || (targetSource && !sameSource(current.source, targetSource))) return current;
							const next = typeof result === "function" ? result(current) : result;
							if (!next || !next.source || !sameSource(next.source, current.source)) return current;
							return next;
						});
						refresh();
						refreshLayoutSummary();
					},
					globalEnabled: record.globalEnabled === true, onToggleGlobal: toggleGlobal,
					associations: associations, bindingBusy: bindingBusy, onBindCard: bindCard, onUnbindCard: unbindCard, onOpenCard: props.openCard,
					onExport: exportFile, onRename: record.source.kind === "standalone" ? rename : null, onDelete: function () { remove(record.source, record.view.displayName, record.revision); },
					onMention: sessionMode === "card" ? function () { props.appendMention("worldbook", bookPath, record.view.displayName); } : null });
			}
			if (layoutOpen) {
				return h(WorldBookPromptLayoutPage, {
					sessionId: props.scope.sessionId,
					visible: props.visible,
					initialLayout: layoutSnapshot,
					onLayoutLoaded: setLayoutSnapshot,
					onBack: function () { setLayoutOpen(false); refresh(); refreshLayoutSummary(); },
					onOpenBookEntry: function (bookSource, entryRef) { load(bookSource, entryRef, true); }
				});
			}
			// One flat list like 舞台素材: 全局 → 本卡 → 关闭 bands, each row with the shared 全局 / 本卡 / 关闭 state tag.
			async function setBookState(row, next) {
				const cardPath = catalog && catalog.sessionCardPath;
				const was = row.state;
				if (was === next || bookPending[row.id]) return;
				setBookPending(function (current) { return Object.assign({}, current, { [row.id]: true }); }); setError("");
				try {
					if (was === "global") await rpc("setGlobalWorldBook", { source: row.source, enabled: false, lean: true }, props.scope.sessionId);
					if (next === "global") await rpc("setGlobalWorldBook", { source: row.source, enabled: true, lean: true }, props.scope.sessionId);
					if (next === "card" && !row.bound) await rpc("bindWorldBook", { cardPath: cardPath, source: row.source }, props.scope.sessionId);
					if (next === "off" && row.bound) await rpc("unbindWorldBook", { cardPath: cardPath, source: row.source }, props.scope.sessionId);
					await refresh(); notifyTavernDataChanged(["worldbooks", "cards"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBookPending(function (current) { const rest = Object.assign({}, current); delete rest[row.id]; return rest; }); }
			}
			async function exportBook(row) { try { const result = await rpc("exportWorldBook", { source: row.source }, props.scope.sessionId); const item = result.worldBook; downloadTavernBlob(new Blob([JSON.stringify(item.document, null, 2)], { type: "application/json" }), (item.name || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")) + ".json"); } catch (err) { setError(String(err && err.message || err)); } }
			// 复制 = the export imported again as a standalone book named 「… 副本」.
			async function copyBook(row) {
				setBusy(true); setError("");
				try {
					const item = (await rpc("exportWorldBook", { source: row.source }, props.scope.sessionId)).worldBook;
					const name = (item.name || row.name || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")) + (globalThis.__dshTavernT?.("worldbookLibrary.21ddfa7f") ?? " 副本");
					await rpc("importWorldBook", { payload: { name: name + ".json", type: "application/json", text: JSON.stringify(Object.assign({}, item.document, { name: name })) } }, props.scope.sessionId);
					await refresh(); notifyTavernDataChanged(["worldbooks"], "worldbooks");
				} catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			const rows = catalog ? worldBookLibraryRows(catalog) : [];
			// Bands are fixed while the same books are listed, so a row never jumps away from its tag after a change.
			const bandKey = rows.map(function (row) { return row.id; }).join("\n") + "\n" + (catalog && catalog.sessionCardPath || "");
			if (frozenBands.current.key !== bandKey) frozenBands.current = { key: bandKey, rank: new Map(rows.map(function (row) { return [row.id, row.rank]; })) };
			const shown = orderWorldBookLibraryRows(rows.filter(function (row) { return worldBookRowMatches(row, searchQuery); }), sortMode, sortReversed, frozenBands.current.rank);
			const scope = {
				pending: bookPending,
				stateOf: function (id) { const row = rows.find(function (item) { return item.id === id; }); return row ? row.state : "off"; },
				options: function (id) { const row = rows.find(function (item) { return item.id === id; }); return row ? row.options : []; },
				set: function (id, next) { const row = rows.find(function (item) { return item.id === id; }); if (row) setBookState(row, next); },
				titles: worldBookStateTitles(catalog && catalog.sessionCardName)
			};
			const list = !catalog ? (loading ? h(PanelLoading, { shape: "rows", label: (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…") }) : null)
				: !rows.length ? h(EmptyState, { noun: (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书") })
				: !shown.length ? h(EmptyState, { query: searchQuery, onClear: function () { setSearchQuery(""); } })
				: h("ul", { className: "ap-pack-list dsh-tavern-wblib-list", "aria-label": (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书") }, shown.map(function (row) {
					return h(WorldBookLibraryRow, { key: row.id, listKey: listReturn.keyFor(row.id), row: row, cardPath: catalog && catalog.sessionCardPath || "", scope: scope, busy: busy, mention: sessionMode === "card", onOpen: function () { listReturn.remember(row.id); load(row.source); }, onMention: function () { props.appendMention("worldbook", row.resourcePath, row.name); }, onCopy: function () { copyBook(row); }, onExport: function () { exportBook(row); }, onDelete: function () { remove(row.source, row.name, row.revision); } });
				}));
			const layoutSum = layoutSnapshot && layoutSnapshot.summary ? layoutSnapshot.summary : null;
			const layoutBtnLabel = layoutSum
				? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.196e3c2b", { p0: layoutSum.totalCount, p1: wblFmtTokens(layoutSum.totalTokens) }) : ("常驻排布：当前启用的 " + layoutSum.totalCount + " 条 · " + wblFmtTokens(layoutSum.totalTokens)))
				: (globalThis.__dshTavernT?.("common.31e7951f") ?? "常驻排布");
			return h("div", { className: "fork-tab-scroll dsh-tavern-wblib", ref: listReturn.ref }, h("div", { className: "ap-ui ap-library" },
				h(DshPanelHeader, { inset: true, title: (globalThis.__dshTavernT?.("worldbookLibrary.4fc71981") ?? "世界书库"), help: h(WorldBookRecallGuide) }),
				h("input", { ref: importInput, type: "file", accept: ".json,application/json", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; importFile(file); event.target.value = ""; } }),
				h("div", { className: "ap-pack-toolbar" },
					h(packUi.PackSearchBox, { panel: true, label: (globalThis.__dshTavernT?.("worldbookLibrary.fa3094ee") ?? "搜索世界书"), placeholder: (globalThis.__dshTavernT?.("worldbookLibrary.87a4b154") ?? "搜索世界书或人物卡"), value: searchQuery, onChange: setSearchQuery }),
					h(packUi.IconButton, { icon: "layers", label: layoutBtnLabel, onClick: function () { setLayoutOpen(true); } }),
					h(packUi.SortMenu, { sort: sortMode, onSort: changeSortMode, sorts: WORLD_BOOK_SORTS, reversed: sortReversed, onReverse: setSortReversed }),
					h(packUi.IconButton, { icon: "download", label: (globalThis.__dshTavernT?.("common.0270837c") ?? "导入世界书"), disabled: busy, onClick: function () { importInput.current && importInput.current.click(); } })),
				error ? h(packUi.HintLine, { text: error, action: (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"), onAction: refresh }) : null,
				catalogWarning ? h(packUi.HintLine, { text: catalogWarning }) : null,
				list));
		}
		// Inline worldbook detail embedded inside 人物卡详情: shares the same write queue, editor,
		// conflict handling and batch layout modal as 世界书库, without opening a second sidebar tab.
		function InlineWorldBookPanel(props) {
			const askConfirm = useTavernConfirm(props.sessionId);
			const h = React.createElement, source = props.source;
			const sourceId = source ? (source.kind === "card" ? "card:" + source.cardPath : "standalone:" + source.path) : "";
			const changeSource = "card-worldbook:" + sourceId;
			const [record, setRecord] = React.useState(null);
			const [loading, setLoading] = React.useState(true);
			const [busy, setBusy] = React.useState(false);
			const [recordStale, setRecordStale] = React.useState(false);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("worldbookDetail.cbe956cc") ?? "世界书编辑"));
			const recordRef = React.useRef(null);
			recordRef.current = record;
			const draftDirty = React.useRef(false);
			const loadSeq = React.useRef(0);
			const mountedRef = React.useRef(true);
			React.useEffect(function () {
				mountedRef.current = true;
				return function () { mountedRef.current = false; };
			}, []);
			const loadBook = React.useCallback(function (conditional) {
				if (!source) return Promise.resolve();
				const seq = ++loadSeq.current;
				const current = recordRef.current;
				const known = conditional && current && worldBookSameSource(current.source, source) ? current.revision : null;
				const args = known === undefined || known === null ? { source: source } : { source: source, ifRevision: known };
				if (!conditional) { setLoading(true); setError(""); setRecordStale(false); }
				return bookWrites.wait(sourceId).then(function () {
					if (!mountedRef.current || loadSeq.current !== seq) return;
					return rpcWithTimeout("getWorldBook", args, props.sessionId);
				}).then(function (result) {
					if (!mountedRef.current || loadSeq.current !== seq || !result) return;
					if (result.unchanged === true) { setLoading(false); return; }
					if (conditional && document.activeElement?.closest?.(".dsh-card-wb-body .fork-inline-field")) {
						setRecordStale(true);
						return;
					}
					setRecord(result);
					setRecordStale(false);
					setLoading(false);
				}, function (err) {
					if (!mountedRef.current || loadSeq.current !== seq) return;
					if (!conditional) { setError(String(err && err.message || err)); setLoading(false); }
				});
			}, [sourceId, props.sessionId]);
			React.useEffect(function () {
				draftDirty.current = false;
				setRecord(null);
				setRecordStale(false);
				loadBook(false);
			}, [loadBook]);
			React.useEffect(function () {
				function onData(event) {
					if (!tavernDataChangeAffects(event, ["worldbooks", "cards"], changeSource)) return;
					if (draftDirty.current) { setRecordStale(true); return; }
					loadBook(true);
				}
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onData); };
			}, [changeSource, loadBook]);
			async function toggleGlobal(enabled) {
				if (!record || busy) return;
				setBusy(true); setError("");
				try {
					const result = await rpc("setGlobalWorldBook", { source: source, enabled: enabled }, props.sessionId);
					if (mountedRef.current) setRecord(function (previous) { return previous ? Object.assign({}, previous, { globalEnabled: result.globalEnabled }) : previous; });
					notifyTavernDataChanged(["worldbooks"], changeSource);
				} catch (err) { if (mountedRef.current) setError(String(err && err.message || err)); }
				finally { if (mountedRef.current) setBusy(false); }
			}
			async function exportFile() {
				if (!record) return;
				try {
					const result = await rpc("exportWorldBook", { source: source }, props.sessionId);
					const item = result.worldBook;
					downloadTavernBlob(new Blob([JSON.stringify(item.document, null, 2)], { type: "application/json" }), (item.name || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")) + ".json");
				} catch (err) { if (mountedRef.current) setError(String(err && err.message || err)); }
			}
			async function renameFile() {
				if (!record || source.kind !== "standalone" || busy) return;
				const current = source.path.split("/").pop();
				const name = await askTavernText({ title: (globalThis.__dshTavernT?.("worldbookLibrary.78af0fbc") ?? "重命名世界书文件"), initialValue: current, maxLength: 120 });
				if (name === null || name === current) return;
				setBusy(true); setError("");
				try {
					await rpc("renameResource", { path: source.path, name: name, expectedRevision: record.revision }, props.sessionId);
					notifyTavernDataChanged(["worldbooks", "cards"], "");
				} catch (err) { if (mountedRef.current) setError(String(err && err.message || err)); }
				finally { if (mountedRef.current) setBusy(false); }
			}
			async function removeBook() {
				if (!record || busy) return;
				const bookName = record.view && record.view.displayName || "";
				const detail = source.kind === "card"
					? (globalThis.__dshTavernT?.("worldbookLibrary.e0dc7c45") ?? "将移除人物卡内的整本世界书，保留人物卡其他内容，并解除相关绑定。")
					: (globalThis.__dshTavernT?.("worldbookLibrary.acd4c777") ?? "工作版和原版都会删除，并解除相关绑定。");
				if (!await askConfirm(detail, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.2bf4cf44", { p0: bookName }) : ("删除世界书“" + bookName + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "worldbook" })) return;
				setBusy(true); setError("");
				try {
					await rpc("deleteWorldBook", { source: source, expectedRevision: record.revision }, props.sessionId);
					notifyTavernDataChanged(["worldbooks", "cards"], "");
					if (typeof props.onDeleted === "function") props.onDeleted();
				} catch (err) { if (mountedRef.current) setError(String(err && err.message || err)); }
				finally { if (mountedRef.current) setBusy(false); }
			}
			if (loading && !record) return h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "正在读取世界书…") });
			if (!record) return h(packUi.HintLine, { text: error || (globalThis.__dshTavernT?.("common.3e46f2f1") ?? "世界书读取失败"), action: (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"), onAction: function () { loadBook(false); } });
			const bookPath = source.kind === "card" ? source.cardPath : source.path;
			return h(WorldBookDetail, {
				key: sourceId,
				embedded: true,
				changeSource: changeSource,
				record: record,
				sessionId: props.sessionId,
				stale: recordStale,
				error: error,
				busy: busy,
				enqueueWrite: function (write) { return bookWrites.enqueue(sourceId, write); },
				onReload: function () { if (!draftDirty.current) return loadBook(false); },
				onDirty: function (value) {
					draftDirty.current = value;
					if (!value) setRecordStale(false);
				},
				onSaved: function (result) {
					setRecord(function (current) {
						if (!current || !current.source) return current;
						const next = typeof result === "function" ? result(current) : result;
						if (!next || !next.source || !worldBookSameSource(next.source, current.source)) return current;
						return next;
					});
				},
				onSummaryChange: props.onSummaryChange,
				globalEnabled: record.globalEnabled === true,
				onToggleGlobal: toggleGlobal,
				onExport: exportFile,
				onRename: source.kind === "standalone" ? renameFile : null,
				onDelete: removeBook,
				onMention: typeof props.onMention === "function" ? function () { props.onMention("worldbook", bookPath, record.view.displayName); } : null
			});
		}
		function register(input) {
			const ctx = input.ctx;
			const appendMention = input.appendMention;
			return ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:worldbooks",
				title: (globalThis.__dshTavernT?.("worldbookLibrary.4fc71981") ?? "世界书库"),
				order: 6,
				single: true,
				component: function (props) {
					return React.createElement(WorldBookLibraryTab, Object.assign({}, props, {
						appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); },
						openCard: function (cardPath) {
							openTavernSidebarTab(ctx, { type: "dsh-tavern:cards", meta: { cardPath: cardPath } }, { sessionId: props.scope.sessionId });
						}
					}));
				}
			}), "dsh-tavern: Better Sidebar worldbook library tab");
		}
		return Object.freeze({ register: register, InlineWorldBookPanel: InlineWorldBookPanel });
		}
		const worldBookLibraryFeature = createWorldBookLibraryFeatureModule();
