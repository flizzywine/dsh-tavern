		function createResourcesLibraryFeatureModule() {
			const SCRIPT_LIBRARY_GUIDE_STEPS = [
				{ title: "剧本绑定", body: "一对一绑定到人物卡。绑定后，新开的游玩按剧本分段推进剧情。" },
				{ title: "文风参考", body: "可设为全局默认，或单独绑定给多张人物卡。每轮用当前输入和前情做 BM25 关键词匹配，选取最相关的一段原文交给正文模型模仿文风，无需额外调用模型。" }
			];
			const SCRIPT_LIBRARY_GUIDE_NOTES = [
				"自由游玩、剧本游玩和纯净写作均可使用文风参考。",
				"人物卡详情里也可单独切换文风参考（选书、沿用全局默认或关闭）。"
			];

			function ScriptLibraryGuide() {
				const h = React.createElement;
				return h(HelpTip, { label: "剧本库说明" },
					h("span", { className: "dsh-tavern-recall-tip" },
						h("b", { className: "dsh-tavern-recall-title" }, "剧本库"),
						h("ol", { className: "dsh-tavern-recall-steps" }, SCRIPT_LIBRARY_GUIDE_STEPS.map(function (step) {
							return h("li", { key: step.title }, h("b", null, step.title), h("span", null, step.body));
						})),
						h("ul", { className: "dsh-tavern-recall-notes" }, SCRIPT_LIBRARY_GUIDE_NOTES.map(function (note) { return h("li", { key: note }, note); }))));
			}

			function formatScriptStats(item) {
				const parts = [];
				if (item.chunkCount) parts.push(item.chunkCount + " 块");
				if (item.sourceChars) parts.push(item.sourceChars.toLocaleString("zh-CN") + " 字");
				return parts.join(" · ");
			}

			function excerptOf(text) {
				const trimmed = String(text || "").trim();
				if (!trimmed) return "";
				return trimmed.length > 320 ? trimmed.slice(0, 320).trimEnd() + "…" : trimmed;
			}

			// Level 3: full paginated content reader.
			function TavernScriptPreview({ item, sessionId, onBack }) {
				const h = React.createElement, ui = packUi;
				const [request, setRequest] = React.useState({ page: 1 });
				const [page, setPage] = React.useState(null);
				const [loading, setLoading] = React.useState(true);
				const [error, setError] = React.useState("");
				function load(number) {
					setLoading(true);
					setError("");
					setRequest({ page: number });
				}
				React.useEffect(function () {
					const controller = new AbortController();
					const signal = controller.signal;
					rpc("getResource", { path: item.path, page: request.page }, sessionId, { signal }).then(result => {
						if (signal.aborted) return;
						setPage(result);
					}, err => {
						if (!signal.aborted) setError(String(err?.message || err));
					}).finally(() => { if (!signal.aborted) setLoading(false); });
					return () => controller.abort();
				}, [item.path, request, sessionId]);
				const keys = function (event) { if (event.key === "Escape" && !event.defaultPrevented && onBack && event.target === event.currentTarget) onBack(); };
				return h("div", { className: "dsh-tavern-resources dsh-tavern-script-reader", tabIndex: -1, onKeyDown: keys },
					h("header", { className: "ap-ui dsh-script-reader-head" },
						h("div", { className: "dsh-card-title-row" },
							h("button", { type: "button", className: "ap-icon-button dsh-card-back", "aria-label": "返回详情", title: "返回详情", onClick: onBack }, h(ui.Glyph, { name: "back" })),
							h("h2", { className: "dsh-card-name", title: item.title }, h("span", { className: "dsh-card-name-text" }, item.title)),
							page ? h("span", { className: "dsh-script-reader-count" }, page.pageCount > 1 ? "第 " + page.page + " / " + page.pageCount + " 页" : "共 1 页") : null)),
					error ? h("div", { className: "ap-ui dsh-script-reader-error", role: "alert" },
						h(ui.HintLine, { text: error, action: "重试", onAction: () => load(request.page) })) : null,
					h("div", { key: page?.page, className: "dsh-tavern-resource-body dsh-tavern-script-reading-area", role: "region",
						"aria-label": "剧本正文", "aria-busy": loading, tabIndex: 0 },
						page ? h("pre", { className: "dsh-tavern-script-preview" }, page.text)
							: loading ? h("p", { role: "status" }, "正在读取剧本…") : null),
					page?.pageCount > 1 ? h("nav", { className: "dsh-tavern-script-pages", "aria-label": "剧本翻页" },
						h("button", { type: "button", className: "dsh-tavern-btn", disabled: loading || page.page <= 1, onClick: () => load(page.page - 1) }, "上一页"),
						h("span", { role: "status" }, "第 " + page.page + " / " + page.pageCount + " 页"),
						h("button", { type: "button", className: "dsh-tavern-btn", disabled: loading || page.page >= page.pageCount, onClick: () => load(page.page + 1) }, "下一页"),
						h(InlineField, { kind: "number", label: "跳转到", controlLabel: "剧本页码", unit: "页", integer: true,
							min: 1, max: page.pageCount, value: page.page, disabled: loading, onCommit: load })) : null);
			}

			// Level 1 row: clean single-line entry with read-only status badges; click opens Level 2 detail.
			function ScriptLibraryRow(props) {
				const h = React.createElement, ui = packUi, item = props.item;
				const boundCard = item.boundCards && item.boundCards[0];
				const styleCards = item.styleReferenceCards || [];
				const isGlobalStyle = item.styleReferenceGlobal === true;
				const menuItems = function (close) {
					const run = function (fn) { return function () { close(); fn(); }; };
					return h(React.Fragment, null,
						h(ui.MenuItem, { onClick: run(props.onOpen) }, "打开"),
						h(ui.MenuItem, { onClick: run(props.onRead) }, "查看完整内容"),
						props.onMention ? h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onMention) }, "在对话中引用") : null,
						h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onRename) }, "重命名"),
						h("div", { className: "ap-menu-sep", role: "separator" }),
						h(ui.MenuItem, { danger: true, disabled: props.busy, onClick: run(props.onDelete) }, "删除…"));
				};
				const rowMenu = ui.useContextMenu({ label: item.title + " 操作", content: menuItems });
				const open = function (event) {
					const target = event.target;
					if (!event.currentTarget.contains(target) || (target.closest && target.closest("button,a,input,label,[role=menu],[role=dialog]"))) return;
					props.onOpen();
				};
				const more = h(ui.Popover, { label: "更多操作：" + item.title, className: "dsh-script-row-more",
					trigger: function (t) {
						return h(ui.IconButton, { icon: "more", label: "更多操作：" + item.title, "aria-expanded": t.open, className: "ap-icon-button dsh-card-row-icon",
							onClick: function (event) { event.stopPropagation(); t.toggle(event); } });
					},
					content: menuItems });
				const styleBadgeText = styleCards.length === 1 ? "文风 · " + styleCards[0].name : "文风 · " + styleCards.length + " 张卡";
				return h("li", Object.assign({ className: "ap-pack-row dsh-tavern-wblib-row dsh-tavern-script-row is-openable", onClick: open }, rowMenu.target),
					rowMenu.layer,
					h("span", { className: "ap-pack-title" },
						h("button", { type: "button", className: "ap-pack-name", title: item.title, "aria-label": "打开 " + item.title,
							"aria-keyshortcuts": rowMenu.trigger["aria-keyshortcuts"],
							onClick: function (event) { event.stopPropagation(); props.onOpen(); } }, item.title),
						isGlobalStyle ? h("span", { className: "dsh-tavern-script-badge is-global", title: "当前设为全局默认文风参考" }, "全局文风") : null,
						boundCard ? h("span", { className: "dsh-tavern-script-badge is-script", title: "已绑定为「" + boundCard.name + "」的剧本" }, "剧本 · " + boundCard.name) : null,
						styleCards.length ? h("span", { className: "dsh-tavern-script-badge is-style", title: "文风参考绑定：" + styleCards.map(c => c.name).join("、") }, styleBadgeText) : null),
					item.chunkCount ? h("span", { className: "dsh-tavern-wblib-count", title: formatScriptStats(item) }, item.chunkCount + " 块") : null,
					more);
			}

			// Level 2: single script/novel detail page aligned with WorldBookDetail.
			function TavernScriptDetail(props) {
				const h = React.createElement, ui = packUi, item = props.item;
				const [preview, setPreview] = React.useState(null);
				const [previewLoading, setPreviewLoading] = React.useState(true);
				const [previewError, setPreviewError] = React.useState("");
				const [previewAttempt, retryPreview] = React.useState(0);
				React.useEffect(function () {
					const controller = new AbortController();
					const signal = controller.signal;
					setPreviewLoading(true);
					setPreviewError("");
					rpc("getResource", { path: item.path, page: 1 }, props.sessionId, { signal }).then(result => {
						if (signal.aborted) return;
						setPreview(result);
					}, err => {
						if (!signal.aborted) setPreviewError(String(err?.message || err));
					}).finally(() => { if (!signal.aborted) setPreviewLoading(false); });
					return () => controller.abort();
				}, [item.path, props.sessionId, previewAttempt]);

				const boundCard = item.boundCards && item.boundCards[0];
				const styleCards = item.styleReferenceCards || [];
				const isGlobalStyle = item.styleReferenceGlobal === true;
				const globalStyle = props.globalStyleReference || { source: "", enabled: false };
				const otherGlobal = globalStyle.enabled && globalStyle.source && globalStyle.source !== item.path ? globalStyle.source : "";
				const otherGlobalTitle = otherGlobal ? props.titleOf(otherGlobal) : "";
				const availableScriptCards = props.cards.filter(function (card) { return !card.readError && card.script == null; });
				const styleCardChoices = props.cards
					.filter(function (card) { return !card.readError && card.styleReference !== item.path; })
					.map(function (card) {
						const note = card.styleReference === null ? "已关闭文风参考"
							: card.styleReference ? "当前绑定 · " + props.titleOf(card.styleReference)
							: "沿用全局默认";
						return { value: card.path, name: card.name || card.path, note: note };
					});

				const more = h(ui.Popover, { label: item.title + " 操作", className: "dsh-wbd-more",
					trigger: function (t) { return h(ui.IconButton, { icon: "more", label: "更多操作", "aria-expanded": t.open, className: "ap-icon-button dsh-card-more", onClick: t.toggle }); },
					content: function (close) {
						const run = function (fn) { return function () { close(); fn(); }; };
						return h(React.Fragment, null,
							h(ui.MenuItem, { onClick: run(props.onOpenReader) }, "查看完整内容"),
							props.onMention ? h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onMention) }, "在对话中引用") : null,
							h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onRename) }, "重命名文件…"),
							h("div", { className: "ap-menu-sep", role: "separator" }),
							h(ui.MenuItem, { danger: true, disabled: props.busy, onClick: run(props.onDelete) }, "删除剧本…"));
					} });
				const stats = formatScriptStats(item);
				const head = h("header", { className: "dsh-wbd-head" },
					h("div", { className: "dsh-card-title-row" },
						h("button", { type: "button", className: "ap-icon-button dsh-card-back", "aria-label": "返回剧本库", title: "返回剧本库", onClick: props.onBack }, h(ui.Glyph, { name: "back" })),
						h("h2", { className: "dsh-card-name" },
							h("span", { className: "dsh-card-name-text", title: item.title }, item.title),
							h("button", { type: "button", className: "ap-icon-button dsh-card-rename", disabled: props.busy, "aria-label": "重命名", title: "重命名", onClick: props.onRename }, h(ui.Glyph, { name: "edit" }))),
						more),
					stats ? h("p", { className: "dsh-wbd-sub" }, stats) : null,
					h("div", { className: "dsh-script-detail-tags" }, h(TavernLibraryItemTags, { card: item, organization: props.organization })));

				const scriptBindingSection = h(ui.StageSection, { key: "script-binding", title: "剧本绑定", meta: boundCard ? "已绑定" : 0, foldKey: "script-detail:script",
					help: "绑定后，新开的游玩按剧本分段推进；一本剧本只能绑定一张人物卡。" },
					boundCard
						? h("ul", { className: "dsh-wbd-cards", "aria-label": "已绑定剧本的人物卡" },
							h("li", { key: boundCard.path, className: "dsh-wbd-card" },
								h("button", { type: "button", className: "dsh-wbd-card-link", disabled: !props.onOpenCard, title: "在人物卡库打开「" + boundCard.name + "」",
									onClick: function () { if (props.onOpenCard) props.onOpenCard(boundCard.path); } },
									h(ui.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, boundCard.name),
									props.onOpenCard ? h(ui.Glyph, { name: "openExternal" }) : null),
								h("button", { type: "button", className: "ap-icon-button dsh-card-row-icon", disabled: props.busy, title: "解绑剧本", "aria-label": "解绑「" + boundCard.name + "」",
									onClick: function () { props.onUnbindScript(boundCard); } }, h(ui.Glyph, { name: "close" }))))
						: h(WorldBookAddMenu, { label: "绑定剧本人物卡", noun: "人物卡",
							choices: availableScriptCards.map(function (card) { return { value: card.path, name: card.name || card.path, note: "" }; }),
							loading: false, disabled: props.busy, onOpen: function () {}, onPick: props.onBindScript }));

				const globalHelp = otherGlobalTitle
					? "所有沿用全局默认的人物卡都会使用这本书作为文风参考。当前全局默认是「" + otherGlobalTitle + "」，开启后将改用本书。"
					: "所有沿用全局默认的人物卡都会使用这本书作为文风参考。全局默认同时只能设一本。";
				const styleMeta = [isGlobalStyle ? "全局默认" : "", styleCards.length ? styleCards.length + " 张卡" : ""].filter(Boolean).join(" · ") || 0;
				const styleBindingSection = h(ui.StageSection, { key: "style-reference", title: "文风参考", meta: styleMeta, foldKey: "script-detail:style",
					help: "每轮用当前输入和前情做 BM25 关键词匹配，选取最相关的一段原文供正文模仿文风，无需额外调用模型。自由游玩、剧本游玩和纯净写作均可使用。" },
					h(ui.SwitchRow, { icon: "globe", label: "设为全局默认", checked: isGlobalStyle, disabled: props.busy, help: globalHelp,
						onChange: props.onToggleGlobalStyle }),
					styleCards.length ? h("ul", { className: "dsh-wbd-cards", "aria-label": "已绑定文风参考的人物卡" }, styleCards.map(function (card) {
						const label = card.name || card.path;
						return h("li", { key: card.path, className: "dsh-wbd-card" },
							h("button", { type: "button", className: "dsh-wbd-card-link", disabled: !props.onOpenCard, title: "在人物卡库打开「" + label + "」",
								onClick: function () { if (props.onOpenCard) props.onOpenCard(card.path); } },
								h(ui.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, label),
								props.onOpenCard ? h(ui.Glyph, { name: "openExternal" }) : null),
							h("button", { type: "button", className: "ap-icon-button dsh-card-row-icon", disabled: props.busy, title: "解除文风参考绑定", "aria-label": "解除「" + label + "」的文风参考绑定",
								onClick: function () { props.onUnbindStyleCard(card); } }, h(ui.Glyph, { name: "close" })));
					})) : null,
					h(WorldBookAddMenu, { label: "绑定文风参考人物卡", noun: "人物卡", choices: styleCardChoices,
						loading: false, disabled: props.busy, onOpen: function () {}, onPick: props.onBindStyleCard }));

				const excerpt = excerptOf(preview && preview.text);
				const contentMeta = preview ? "共 " + preview.pageCount + " 页" : (item.chunkCount ? item.chunkCount + " 块" : undefined);
				const contentSection = h(ui.StageSection, { key: "content", title: "正文内容", meta: contentMeta, foldKey: "script-detail:content",
					help: "先查看开头节选，需要浏览完整正文时再展开分页阅读器。" },
					previewError ? h(ui.HintLine, { text: previewError, action: "重试", onAction: function () { retryPreview(n => n + 1); } })
						: h("div", { className: "dsh-script-excerpt-card" },
							h("div", { className: "dsh-script-excerpt-body", onClick: props.onOpenReader },
								previewLoading ? h("span", { className: "dsh-script-excerpt-status", role: "status" }, "正在读取节选…")
									: excerpt ? h("p", { className: "dsh-script-excerpt-text" }, excerpt)
									: h("span", { className: "dsh-script-excerpt-status" }, "暂无正文内容")),
							h("div", { className: "dsh-script-excerpt-foot" },
								h("span", { className: "dsh-script-excerpt-meta" }, [stats, preview ? "共 " + preview.pageCount + " 页" : ""].filter(Boolean).join(" · ")),
								h("button", { type: "button", className: "dsh-tavern-btn", onClick: props.onOpenReader }, "查看完整内容"))));

				const keys = function (event) { if (event.key === "Escape" && !event.defaultPrevented && props.onBack && event.target === event.currentTarget) props.onBack(); };
				return h("div", { className: "fork-tab-scroll dsh-wbd-detail-scroll" },
					h("section", { className: "ap-ui dsh-wbd-detail dsh-script-detail", "aria-label": item.title, tabIndex: -1, onKeyDown: keys },
						head,
						props.error ? h(ui.HintLine, { text: props.error }) : null,
						scriptBindingSection,
						styleBindingSection,
						contentSection));
			}

			function TavernResourcesTab(props) {
				const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
				const [resources, setResources] = React.useState([]);
				const [cards, setCards] = React.useState([]);
				const [globalStyleReference, setGlobalStyleReference] = React.useState({ source: "", enabled: false });
				const [loaded, setLoaded] = React.useState(false);
				const [openedPath, setOpenedPath] = React.useState("");
				const [reading, setReading] = React.useState(false);
				const [error, setError] = usePersistentError("剧本库");
				const [busy, setBusy] = React.useState(false);
				const sourceInput = React.useRef(null);
				const requestedPath = props.tab && props.tab.meta && typeof props.tab.meta.scriptPath === "string" ? props.tab.meta.scriptPath : "";
				function refresh() {
					return rpc("listResources", {}, props.sessionId).then(function (result) {
						setResources(result?.resources || []);
						setCards(result?.cards || []);
						setGlobalStyleReference(result?.globalStyleReference || { source: "", enabled: false });
						setLoaded(true);
						setError("");
					}, function (err) { setLoaded(true); setError(String(err && err.message || err)); });
				}
				React.useEffect(function () {
					if (requestedPath) { setOpenedPath(requestedPath); setReading(false); }
				}, [requestedPath]);
				async function importSourceResource(file) {
					if (!file) return;
					setBusy(true); setError("");
					try {
						await rpc("importSource", { payload: await parseTextResourceFile(file) }, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				useVisibleDataRefresh(props.visible, function (event) { return tavernDataChangeAffects(event, ["scripts", "cards", "sessions"], "resources"); }, refresh, props.sessionId);
				const organization = useLibraryOrganization(resources, busy, refresh, setError, undefined, "scripts", props.sessionId);
				const h = React.createElement;
				const titleOf = function (path) {
					const found = resources.find(function (item) { return item.path === path; });
					return found ? found.title : String(path || "").split("/").pop();
				};
				function clearOpened() {
					setOpenedPath("");
					setReading(false);
					if (props.ctx && props.tab) props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
				}
				async function renameResource(item) {
					const current = item.path.split("/").pop();
					const name = await askTavernText({ title: "重命名文件", initialValue: current, maxLength: 120 });
					if (name === null || name === current) return;
					setBusy(true); setError("");
					try {
						const result = await rpc("renameResource", { path: item.path, name: name }, props.sessionId);
						const nextPath = result && result.resource && result.resource.path ? result.resource.path : "";
						if (openedPath === item.path && nextPath) setOpenedPath(nextPath);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards", "sessions"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function deleteResource(item) {
					const hasStyle = item.styleReferenceGlobal === true || (item.styleReferenceCards && item.styleReferenceCards.length > 0);
					const detail = hasStyle ? "工作版和原版都会删除，并解除文风参考绑定。" : "工作版和原版都会删除。";
					if (!await askConfirm(detail, { title: "删除剧本“" + item.title + "”？", confirmText: "删除", danger: true, hide: "script" })) return;
					setBusy(true); setError("");
					try {
						await rpc("deleteResource", { path: item.path }, props.sessionId);
						if (openedPath === item.path) clearOpened();
						await refresh();
						notifyTavernDataChanged(["scripts", "cards", "sessions"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function bindScriptToCard(item, cardPath) {
					if (!cardPath) return;
					setBusy(true); setError("");
					try {
						await rpc("bindScript", { cardPath: cardPath, path: item.path }, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function unbindScriptFromCard(item, boundCard) {
					if (!await askConfirm("解除剧本《" + item.title + "》与人物卡“" + boundCard.name + "”的绑定吗？")) return;
					setBusy(true); setError("");
					try {
						await rpc("deleteScript", { cardPath: boundCard.path }, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function toggleGlobalStyle(item, enabled) {
					setBusy(true); setError("");
					try {
						const patch = enabled ? { source: item.path, enabled: true } : { enabled: false };
						await rpc("setGlobalStyleReference", patch, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function bindStyleToCard(item, cardPath) {
					if (!cardPath) return;
					const card = cards.find(function (entry) { return entry.path === cardPath; });
					const cardName = card ? (card.name || card.path) : cardPath;
					if (card && card.styleReference === null) {
						if (!await askConfirm("「" + cardName + "」当前已关闭文风参考。改为绑定《" + item.title + "》？",
							{ title: "更换人物卡的文风参考", confirmText: "绑定" })) return;
					} else if (card && card.styleReference && card.styleReference !== item.path) {
						if (!await askConfirm("「" + cardName + "」当前绑定《" + titleOf(card.styleReference) + "》。换为《" + item.title + "》？",
							{ title: "更换人物卡的文风参考", confirmText: "更换" })) return;
					}
					setBusy(true); setError("");
					try {
						await rpc("setCardStyleReference", { cardPath: cardPath, source: item.path }, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				async function unbindStyleFromCard(item, boundCard) {
					setBusy(true); setError("");
					try {
						await rpc("setCardStyleReference", { cardPath: boundCard.path, source: "" }, props.sessionId);
						await refresh();
						notifyTavernDataChanged(["scripts", "cards"], "resources");
					} catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}

				const openedItem = openedPath ? resources.find(function (item) { return item.path === openedPath; }) || null : null;
				if (openedItem && reading) {
					return h(TavernScriptPreview, { key: openedItem.path, item: openedItem, sessionId: props.sessionId, onBack: () => setReading(false) });
				}
				if (openedItem) {
					return h(TavernScriptDetail, {
						key: openedItem.path,
						item: openedItem,
						cards: cards,
						globalStyleReference: globalStyleReference,
						organization: organization,
						sessionId: props.sessionId,
						busy: busy,
						error: error,
						titleOf: titleOf,
						onBack: clearOpened,
						onOpenReader: () => setReading(true),
						onOpenCard: props.openCard,
						onMention: props.appendMention ? () => props.appendMention("source", openedItem.path, openedItem.title) : null,
						onRename: () => renameResource(openedItem),
						onDelete: () => deleteResource(openedItem),
						onBindScript: cardPath => bindScriptToCard(openedItem, cardPath),
						onUnbindScript: boundCard => unbindScriptFromCard(openedItem, boundCard),
						onToggleGlobalStyle: enabled => toggleGlobalStyle(openedItem, enabled),
						onBindStyleCard: cardPath => bindStyleToCard(openedItem, cardPath),
						onUnbindStyleCard: boundCard => unbindStyleFromCard(openedItem, boundCard)
					});
				}

				// ST JSONL files may have no registered MIME type, so let the importer check the file.
				const importButton = h(packUi.IconButton, {
					icon: "download",
					label: "导入小说或剧本",
					disabled: organization.disabled,
					onClick: function () { sourceInput.current && sourceInput.current.click(); }
				});
				const list = !loaded ? h(PanelLoading, { shape: "rows", label: "正在读取剧本库…" })
					: !resources.length ? h(EmptyState, { noun: "剧本" })
					: !organization.visible.length ? h(EmptyState, { compact: true, text: "没有匹配的剧本" })
					: h("ul", { className: "ap-pack-list dsh-tavern-wblib-list dsh-tavern-script-list", "aria-label": "剧本" }, organization.visible.map(function (item) {
						return h(ScriptLibraryRow, {
							key: item.path,
							item: item,
							busy: busy,
							onOpen: () => { setOpenedPath(item.path); setReading(false); },
							onRead: () => { setOpenedPath(item.path); setReading(true); },
							onMention: props.appendMention ? () => props.appendMention("source", item.path, item.title) : null,
							onRename: () => renameResource(item),
							onDelete: () => deleteResource(item)
						});
					}));
				return h("div", { className: "fork-tab-scroll dsh-tavern-wblib dsh-tavern-script-lib" },
					h("div", { className: "ap-ui ap-library" },
						h("header", { className: "ap-head" },
							h("h2", null, "剧本库", h(ScriptLibraryGuide))),
						h("input", { ref: sourceInput, type: "file", style: { display: "none" },
							onChange: function (event) { const file = event.target.files && event.target.files[0]; importSourceResource(file); event.target.value = ""; } }),
						organization.toolbar(importButton),
						error ? h(packUi.HintLine, { text: error, action: "重新读取", onAction: refresh }) : null,
						list));
			}

			function register(input) {
				const ctx = input.ctx;
				const appendMention = input.appendMention;
				return ctx.effect(() => registerTab(ctx.betterSidebar, {
					id: "dsh-tavern:resources",
					title: "剧本库",
					order: 7,
					single: true,
					component: function (props) {
						return React.createElement(TavernResourcesTab, Object.assign({}, props, {
							sessionId: props.scope.sessionId,
							visible: props.visible,
							appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); },
							openCard: function (cardPath) {
								openTavernSidebarTab(ctx, { type: "dsh-tavern:cards", meta: { cardPath: cardPath } }, { sessionId: props.scope.sessionId });
							}
						}));
					}
				}), "dsh-tavern: Better Sidebar resources tab");
			}
			return Object.freeze({ register: register });
		}
		const resourcesLibraryFeature = createResourcesLibraryFeatureModule();
