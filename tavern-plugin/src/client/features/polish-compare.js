		// 精修: the latest 精修 of this game, original and polished text side by side, each change
		// numbered and coloured with its reason. Shown while that turn still holds the polished text.
		// Pointing at a change shows its reason and lights up the same change in the other column.
		function tavernPolishParagraphs(segments, side, hover) {
			const h = React.createElement;
			const paragraphs = [[]];
			function push(text, wrap) {
				String(text).split(/\n+/).forEach(function (piece, index) {
					if (index > 0) paragraphs.push([]);
					if (piece) paragraphs[paragraphs.length - 1].push(wrap ? wrap(piece) : piece);
				});
			}
			segments.forEach(function (segment, at) {
				if (segment.kind === "same") { push(segment.text); return; }
				const lit = hover.current && hover.current.n === segment.n ? " is-lit" : "";
				const events = hover.events(segment);
				const cls = "dsh-polish-mark" + lit;
				if (side === "before") push(segment.find, function (piece) { return h("del", Object.assign({ key: at + piece, className: cls }, events), piece); });
				else if (segment.replace) push(segment.replace, function (piece) { return h("ins", Object.assign({ key: at + piece, className: cls }, events), piece); });
				else paragraphs[paragraphs.length - 1].push(h("span", Object.assign({ key: at + "cut", className: "dsh-polish-cut" + lit }, events), (globalThis.__dshTavernT?.("polishCompare.13d33ee7") ?? "（删去）")));
				paragraphs[paragraphs.length - 1].push(h("sup", Object.assign({ key: at + "n", className: "dsh-polish-badge dsh-polish-n" + (segment.n % 8) }, events), segment.n));
			});
			return paragraphs.filter(function (children) { return children.length; }).map(function (children, index) { return h("p", { key: index }, children); });
		}

		function PolishComparisonView(props) {
			const h = React.createElement;
			const sessionId = props.polishSessionId;
			const [state, setState] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [tip, setTip] = React.useState(null);
			const [undoing, setUndoing] = React.useState(false);
			const [notice, setNotice] = React.useState("");
			const [saving, setSaving] = React.useState(false);
			const [catalog, setCatalog] = React.useState([]);
			const refresh = React.useRef(null);
			React.useEffect(function () {
				let active = true;
				rpc("getTavernModelCatalog").then(function (result) { if (active) setCatalog(Array.isArray(result.modelCatalog) ? result.modelCatalog : []); }, function () {});
				return function () { active = false; };
			}, []);
			const hover = {
				current: tip,
				events: function (segment) {
					function show(event) { setTip({ n: segment.n, reason: segment.reason || (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改"), x: event.clientX, y: event.clientY }); }
					return { onMouseEnter: show, onMouseMove: show, onMouseLeave: function () { setTip(null); },
						// A tap shows it on touch screens; another tap hides it.
						onClick: function (event) { if (tip && tip.n === segment.n) setTip(null); else show(event); } };
				}
			};
			React.useEffect(function () {
				setState(null);
				const controller = createSessionRefreshController({
					loadTimeoutMs: 10000,
					retryDelaysMs: TAVERN_PROJECTION_RETRY_DELAYS_MS,
					onStart: () => setBusy(true),
					load: ({ signal }) => rpc("polishComparison", {}, sessionId, { signal }),
					onResult(result) {
						setState({ sessionId, comparison: result.comparison || null, prereview: result.prereview === true, polishModel: result.polishModel || null, error: "" });
						setBusy(false);
					},
					onError(error) {
						setState(previous => ({ ...(previous?.sessionId === sessionId ? previous : { sessionId, comparison: null }), error: String(error?.message || error) }));
						setBusy(false);
					}
				});
				refresh.current = controller;
				controller.start();
				const unsubscribe = tavernSessionSignals?.subscribe(sessionId, "polish-saved", () => controller.request());
				controller.request();
				return function () {
					unsubscribe?.();
					controller.stop();
					refresh.current = null;
				};
			}, [sessionId]);
			function load() { refresh.current?.request(); }
			// 自动精修 is one switch for every game: each reply is reviewed as it is written and reworded in place.
			async function togglePrereview(enabled) {
				setSaving(true); setNotice("");
				try {
					const result = await rpc("updateTavernSettings", { patch: { polishPrereview: enabled } });
					setState(function (current) { return current ? Object.assign({}, current, { prereview: result.settings.polishPrereview === true }) : current; });
				} catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error && error.message || error) }) : ("保存失败：" + String(error && error.message || error)))); }
				finally { setSaving(false); }
			}
			// 精修模型 is one choice for every game too; unset, 精修 uses the game's story model.
			async function savePolishModel(selection) {
				setSaving(true); setNotice("");
				try {
					const result = await rpc("updateTavernSettings", { patch: { polishModel: selection } });
					setState(function (current) { return current ? Object.assign({}, current, { polishModel: result.settings.polishModel || null }) : current; });
				} catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error && error.message || error) }) : ("保存失败：" + String(error && error.message || error)))); }
				finally { setSaving(false); }
			}
			async function undo() {
				setUndoing(true); setNotice("");
				try {
					const result = await rpc("undoPolish", {}, sessionId);
					liveTavernView.setView(sessionId, result.view);
					notifyTavernDataChanged(["sessions"], "polish-compare");
					tavernCoordination.invalidate(sessionId);
					setNotice((globalThis.__dshTavernT?.("polishCompare.53aa18ce") ?? "已撤销精修，正文恢复成精修前的样子。"));
					load();
				} catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("polishCompare.9df3791b", { p0: String(error && error.message || error) }) : ("撤销失败：" + String(error && error.message || error)))); }
				finally { setUndoing(false); }
			}
			const current = state && state.sessionId === sessionId ? state : null;
			const comparison = current && current.comparison;
			const edits = comparison ? comparison.segments.filter(function (segment) { return segment.kind === "edit"; }).sort(function (a, b) { return a.n - b.n; }) : [];
			const prereview = current ? current.prereview === true : false;
			return h("section", { className: "dsh-tavern-full-context dsh-tavern-polish-compare" },
				h("div", { className: "dsh-polish-settings" },
				h("label", { className: "dsh-tavern-background-task" },
					h("span", null, (globalThis.__dshTavernT?.("polishCompare.a0768e12") ?? "自动精修"), h("span", { className: "dsh-tavern-settings-desc" }, prereview
						? (globalThis.__dshTavernT?.("polishCompare.bf1853e8") ?? "每轮正文写完，后台按「正文精修原则」审稿，等本轮结算完成后直接改进正文，正文下方标「已自动精修」；改了什么在这里对比，可撤销。每轮多一次模型调用。")
						: (globalThis.__dshTavernT?.("polishCompare.17e703f3") ?? "开启后，每轮正文写完自动精修，不用再手动点「精修」；每轮多一次模型调用。关闭时点「精修」才开始审稿，要等半分钟到一分钟。"))),
					h(Switch, { bare: true, label: (globalThis.__dshTavernT?.("polishCompare.a0768e12") ?? "自动精修"), checked: prereview, disabled: !current || saving, onChange: function (on) { void togglePrereview(on); } })),
				h(TavernDefaultModelSetting, { label: (globalThis.__dshTavernT?.("polishCompare.bdb1114c") ?? "精修模型"), title: (globalThis.__dshTavernT?.("polishCompare.bdb1114c") ?? "精修模型"), description: (globalThis.__dshTavernT?.("polishCompare.156d8854") ?? "审稿和改字用的模型，对所有游戏生效。推理强度越低越快，但容易漏掉前后矛盾这类问题。"),
					fallback: (globalThis.__dshTavernT?.("polishCompare.d947caaa") ?? "跟随正文模型"), selection: current ? current.polishModel : null, catalog: catalog, disabled: !current || saving, onChange: function (selection) { void savePolishModel(selection); } })),
				h("header", { className: "dsh-context-header" },
					h("div", null, h("h3", null, (globalThis.__dshTavernT?.("polishCompare.cbd6518a") ?? "精修结果")),
						h("p", null, !current ? (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…") : comparison
							? (comparison.auto ? (globalThis.__dshTavernT?.("polishCompare.f11433e9") ?? "自动精修 · ") : "") + (globalThis.__dshTavernT?.("common.f495347d") ?? "第 ") + comparison.turn + (globalThis.__dshTavernT?.("polishCompare.82d3fb91") ?? " 轮 · 改了 ") + comparison.count + (globalThis.__dshTavernT?.("polishCompare.ffa9a85f") ?? " 处") + (comparison.seconds ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("polishCompare.e01df30c", { p0: comparison.seconds }) : (" · 用时 " + comparison.seconds + " 秒")) : "") + " · " + new Date(comparison.at).toLocaleString()
							: current.error ? (globalThis.__dshTavernT?.("common.d9f607a2") ?? "读取失败") : (globalThis.__dshTavernT?.("polishCompare.6ef7394a") ?? "最近一次精修"))),
					h("div", { className: "dsh-polish-actions" },
						comparison ? h("button", { disabled: busy || undoing, onClick: undo }, undoing ? (globalThis.__dshTavernT?.("polishCompare.d2a19bc7") ?? "正在撤销…") : (globalThis.__dshTavernT?.("polishCompare.4d876e19") ?? "撤销精修")) : null,
						h("button", { disabled: busy, onClick: load }, busy ? (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…") : (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")))),
				notice ? h("p", { role: "status" }, notice) : null,
				current && current.error ? h("p", { role: "status" }, current.error) : null,
				// the shared empty state.
				current && !comparison && !current.error ? h(EmptyState, { text: (globalThis.__dshTavernT?.("polishCompare.1d5dac2c") ?? "还没有可对比的精修。在最后一轮正文下点「重新生成正文」→「精修」，改完回到这里看前后对比、撤销精修；那轮正文再改动或重新生成后，这里就清空。") }) : null,
				comparison ? h("div", { className: "dsh-polish-cols" },
					h("div", { className: "dsh-polish-col" }, h("h4", null, (globalThis.__dshTavernT?.("polishCompare.4d69dbdf") ?? "原文")), tavernPolishParagraphs(comparison.segments, "before", hover)),
					h("div", { className: "dsh-polish-col" }, h("h4", null, (globalThis.__dshTavernT?.("common.9b35f7e7") ?? "精修")), tavernPolishParagraphs(comparison.segments, "after", hover))) : null,
				tip ? h("div", { className: "dsh-polish-tip", role: "tooltip", style: { left: Math.min(tip.x + 14, window.innerWidth - 336) + "px", top: (tip.y + 18) + "px" } },
					h("span", { className: "dsh-polish-badge dsh-polish-n" + (tip.n % 8) }, tip.n), tip.reason) : null,
				edits.length ? h("ol", { className: "dsh-polish-reasons" }, edits.map(function (segment) {
					return h("li", { key: segment.n }, h("span", { className: "dsh-polish-badge dsh-polish-n" + (segment.n % 8) }, segment.n), segment.reason || (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改"));
				})) : null);
		}
