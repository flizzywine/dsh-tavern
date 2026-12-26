		function tavernGeneratedCardImagePath(src) {
			try {
				const url = new URL(src, window.location.href);
				const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
				if (url.origin !== window.location.origin
					&& !(loopback.has(url.hostname) && loopback.has(window.location.hostname) && /^https?:$/.test(url.protocol))) return "";
				return /^\/dsh-tavern-gen\/img\/[\w-]+\.(?:png|jpe?g|webp|gif)$/i.test(url.pathname) ? url.pathname : "";
			} catch (_) { return ""; }
		}

		async function addTavernCardImageToDraft(sessionId, url, name, opener) {
			const scopeSelector = "[data-conversation-session]";
			const owner = opener ? opener.closest(scopeSelector) : null;
			const scopes = owner ? [owner] : document.querySelectorAll(scopeSelector);
			const fileInput = Array.from(scopes)
				.filter(scope => scope.getAttribute("data-conversation-session") === sessionId && !scope.closest("[hidden], [inert]"))
				.flatMap(scope => Array.from(scope.querySelectorAll('[data-composer-card] input[type="file"]:not(:disabled)')))
				.find(input => input.closest(scopeSelector)?.getAttribute("data-conversation-session") === sessionId);
			if (!fileInput) throw new Error((globalThis.__dshTavernT?.("sceneImages.8fcf6746") ?? "当前对话暂时无法添加图片"));
			const response = await fetch(url, { redirect: "error" }).catch(() => null);
			if (!response?.ok) throw new Error((globalThis.__dshTavernT?.("sceneImages.e27fc69d") ?? "读取这张图片失败，请刷新后重试"));
			const image = await response.blob();
			const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[image.type];
			if (!image.size || !extension) throw new Error((globalThis.__dshTavernT?.("sceneImages.967d8874") ?? "这张图片的格式不受支持"));
			if (!fileInput.isConnected || fileInput.disabled || fileInput.closest("[hidden]:not(input), [inert]")
				|| fileInput.closest(scopeSelector)?.getAttribute("data-conversation-session") !== sessionId) {
				throw new Error((globalThis.__dshTavernT?.("sceneImages.0195e930") ?? "原对话暂时无法添加图片"));
			}
			// Use the host's file picker intake so its draft, upload limits and attachment previews stay in sync.
			const transfer = new DataTransfer();
			transfer.items.add(new File([image], name || ((globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.88626d05", { p0: extension }) : ("工作台生图." + extension))), { type: image.type }));
			fileInput.files = transfer.files;
			try { fileInput.dispatchEvent(new Event("change", { bubbles: true })); }
			finally { fileInput.value = ""; }
		}

		function registerTavernCardImageMenu(ctx) {
			return ctx.inject(["contextMenus"], child => {
				child.effect(() => child.contextMenus.register({
					id: "dsh-tavern:reference-card-image", target: "image", order: 10,
					resolve(target) {
						const sessionId = target.sessionId;
						if (!sessionId) return [];
						const mode = liveTavernView.getSnapshot(sessionId)?.view?.mode || tavernSessionModes.values[sessionId];
						const path = mode === "card" && tavernGeneratedCardImagePath(target.url);
						return path ? [{
							id: "reference", label: (globalThis.__dshTavernT?.("sceneImages.4996c0cf") ?? "引用这张图"), failureLabel: (globalThis.__dshTavernT?.("sceneImages.554ddbc9") ?? "无法引用图片，请检查图片和当前输入框"),
							run: () => addTavernCardImageToDraft(sessionId, path, path.split("/").pop()),
						}] : [];
					},
				}), "dsh-tavern: card image reference menu");
			});
		}

		// Gallery tab beside 对话/轨迹/完整上下文: the pictures plugins attached to this game, one
		// row per turn from the first turn on. Delete one from its corner, or pick several;
		// deleting removes the picture only, the story text and saves are untouched.
		function SceneImageGallery(props) {
			const h = React.createElement;
			const askConfirm = useTavernConfirm();
			const cardMode = useTavernSessionMode(props.gallerySessionId) === "card";
			const [items, setItems] = React.useState(null);
			const [picking, setPicking] = React.useState(false);
			const [picked, setPicked] = React.useState({});
			const [revealed, setRevealed] = React.useState("");
			const [busy, setBusy] = React.useState(false);
			const [notice, setNotice] = React.useState("");
			const referencePending = React.useRef(null);
			const [referencing, setReferencing] = React.useState(null);
			const loadRevision = React.useRef(0);
			const galleryRevision = React.useRef(0);
			const load = React.useCallback(async function () {
				const requested = ++loadRevision.current;
				const sessionId = props.gallerySessionId;
				setBusy(true);
				try {
					const result = await rpc("listSceneImageHistory", { sessionId: sessionId }, sessionId);
					if (requested === loadRevision.current) { setItems({ sessionId: sessionId, plugin: result.pluginItems || [] }); setNotice(""); }
				}
				catch (e) { if (requested === loadRevision.current) setNotice(String(e.message || e)); }
				finally { if (requested === loadRevision.current) setBusy(false); }
			}, [props.gallerySessionId]);
			React.useEffect(function () {
				++galleryRevision.current;
				++loadRevision.current;
				setItems(null); setPicked({}); setPicking(false); setRevealed(""); setNotice(""); void load();
				function changed() { void load(); }
				window.addEventListener("dsh-tavern-image-changed", changed);
				// A plugin attached or removed a picture.
				const stopPlugin = props.gallerySessionId ? tavernPluginMediaIndex.subscribe(props.gallerySessionId, changed) : function () {};
				return function () { ++galleryRevision.current; ++loadRevision.current; window.removeEventListener("dsh-tavern-image-changed", changed); stopPlugin(); };
			}, [load]);
			const currentItems = items && items.sessionId === props.gallerySessionId ? items : null;
			const rows = [];
			(currentItems ? currentItems.plugin : []).forEach(function (item) {
				let row = rows.find(function (entry) { return item.provider ? entry.provider === item.provider : !entry.provider && entry.turn === item.turn; });
				if (!row) rows.push(row = item.provider ? { provider: item.provider, shots: [] } : { turn: item.turn, shots: [] });
				row.shots.push({ item: item, plugin: true, version: { id: item.id, description: item.caption, createdAt: item.createdAt }, id: "plugin/" + item.id,
					url: item.provider
						? "/api/dsh-tavern/plugin-gallery-media?" + new URLSearchParams({ sessionId: props.gallerySessionId, id: item.id }).toString()
						: "/api/dsh-tavern/plugin-media?" + new URLSearchParams({ sessionId: props.gallerySessionId, id: item.id, v: String(item.updatedAt || "") }).toString() });
			});
			rows.sort(function (a, b) { return a.provider ? (b.provider ? a.provider.localeCompare(b.provider) : 1) : b.provider ? -1 : a.turn - b.turn; });
			rows.forEach(function (row) { row.shots.sort(function (a, b) { return a.version.createdAt - b.version.createdAt; }); });
			const shots = rows.flatMap(function (row) { return row.shots; });
			const urls = shots.map(function (shot) { return shot.url; });
			const chosen = shots.filter(function (shot) { return picked[shot.id]; });
			function toggle(shot, on) { setPicked(function (value) { const next = Object.assign({}, value); if (on) next[shot.id] = true; else delete next[shot.id]; return next; }); }
			async function reference(shot, opener) {
				const sessionId = props.gallerySessionId;
				if (referencePending.current?.sessionId === sessionId) return;
				const revision = galleryRevision.current, request = { sessionId, id: shot.id };
				referencePending.current = request;
				setReferencing(request); setNotice("");
				try { await addTavernCardImageToDraft(sessionId, shot.url, "", opener); }
				catch (error) { if (revision === galleryRevision.current) setNotice(String(error.message || error)); }
				finally {
					if (referencePending.current === request) {
						referencePending.current = null;
						setReferencing(null);
					}
				}
			}
			async function remove(list) {
				const revision = galleryRevision.current;
				const sessionId = props.gallerySessionId;
				const hasProviderItems = list.some(function (shot) { return Boolean(shot.item.provider); });
				if (!list.length || !await askConfirm(hasProviderItems
					? (list.length === 1 ? (globalThis.__dshTavernT?.("sceneImages.6f6e3ccf") ?? "这会调用插件的删除方法，可能同时删除本地图片文件。") : (globalThis.__dshTavernT?.("sceneImages.ed064061") ?? "这会调用对应插件的删除方法，可能同时删除本地图片文件。"))
					: (globalThis.__dshTavernT?.("sceneImages.ba20cb43") ?? "只移除图片，不影响正文与存档。"), {
					title: list.length > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.100d1cc8", { p0: list.length }) : ("删除选中的 " + list.length + " 张图片？")) : list[0].item.provider ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.1f9f3d18", { p0: list[0].item.provider }) : ("删除「" + list[0].item.provider + "」图库里的这张图片？")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.7380ba4d", { p0: list[0].item.turn }) : ("删除第 " + list[0].item.turn + " 轮的这张图片？")),
					confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: list.length > 1 ? "scene-image-bulk" : "scene-image" })) return;
				if (revision !== galleryRevision.current) return;
				setBusy(true); setNotice("");
				try {
					const results = (await rpc("removeSceneImageHistory", {
						sessionId: sessionId,
						pluginItems: list.map(function (shot) { return shot.item.id; })
					}, sessionId)).results;
					const failed = results.filter(function (row) { return !row.ok; });
					if (revision === galleryRevision.current) {
						if (failed.length || list.length > 1) setNotice((globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + (results.length - failed.length) + (globalThis.__dshTavernT?.("common.972cc4b6") ?? " 张") + (failed.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.9d65060c", { p0: failed.length, p1: failed[0].error }) : ("，" + failed.length + " 张失败：" + failed[0].error)) : ""));
						setPicked({}); setPicking(false);
					}
					// Turns showing a removed picture refresh; this listener reloads the gallery too.
					window.dispatchEvent(new CustomEvent("dsh-tavern-image-changed"));
				} catch (e) { if (revision === galleryRevision.current) setNotice(String(e.message || e)); }
				finally { if (revision === galleryRevision.current) setBusy(false); }
			}
			const panels = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.SessionPanels;
			return h(panels?.SessionPage || "section", { className: "dsh-tavern-full-context dsh-tavern-gallery" + (picking ? " is-picking" : "") },
				panels ? h(panels.GalleryHeader, {
					count: shots.length, ready: !!currentItems, failed: !!notice, busy, picking, selected: chosen.length, refresh: load,
					begin: () => { setRevealed(""); setPicking(true); }, finish: () => { setPicking(false); setPicked({}); },
					toggleAll: () => setPicked(chosen.length === shots.length ? {} : Object.fromEntries(shots.map(shot => [shot.id, true]))),
					remove: () => void remove(chosen)
				}) : h(React.Fragment, null,
				h("header", { className: "dsh-context-header" },
					h("div", null, h("h3", null, (globalThis.__dshTavernT?.("common.7032f8c7") ?? "画廊")), h("p", null, currentItems ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.526fe979", { p0: shots.length }) : ("本局共 " + shots.length + " 张，按轮次排列")) : notice ? (globalThis.__dshTavernT?.("common.d9f607a2") ?? "读取失败") : (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…"))),
					h("div", { className: "dsh-tavern-gallery-tools" },
						h("button", { type: "button", className: "dsh-gallery-icon", "aria-label": (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"), title: (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"), disabled: busy, onClick: load },
							h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", "aria-hidden": true },
								h("path", { d: "M13.5 7a5.5 5.5 0 1 0-.8 4.3M13.5 3.5V7H10", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" }))),
						shots.length && !picking ? h("button", { type: "button", disabled: busy, onClick: function () { setRevealed(""); setPicking(true); } }, (globalThis.__dshTavernT?.("sceneImages.362aedce") ?? "批量删除")) : null)),
				picking ? h("div", { className: "dsh-context-toolbar" },
						h("button", { type: "button", disabled: busy, onClick: function () { setPicked(chosen.length === shots.length ? {} : Object.fromEntries(shots.map(function (shot) { return [shot.id, true]; }))); } }, chosen.length === shots.length ? (globalThis.__dshTavernT?.("common.78fe5b03") ?? "取消全选") : (globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选")),
						h("button", { type: "button", className: "danger", disabled: busy || !chosen.length, onClick: function () { void remove(chosen); } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.1a662166", { p0: chosen.length }) : ("删除选中的 " + chosen.length + " 张"))),
						h("button", { type: "button", disabled: busy, onClick: function () { setPicking(false); setPicked({}); } }, (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"))) : null),
				notice ? h("p", { role: "status" }, notice) : null,
				currentItems && !shots.length ? h("p", { className: "dsh-context-empty" }, (globalThis.__dshTavernT?.("sceneImages.ee94dcab") ?? "这一局还没有插图。")) : null,
				rows.map(function (row) {
					return h("section", { key: row.provider || "turn-" + row.turn, className: "dsh-tavern-gallery-turn" },
						h("h4", null, row.provider ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.0db72bef", { p0: row.provider }) : ("本局生图 · " + row.provider)) : row.turn > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: row.turn }) : ("第 " + row.turn + " 轮")) : (globalThis.__dshTavernT?.("common.413be2b2") ?? "开场"), h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.30a97706", { p0: row.shots.length }) : (row.shots.length + " 张")))),
						h(MasonryGrid, { pressure: !picking, reserveFooter: true, className: "dsh-tavern-gallery-row" + (row.shots.length < 3 ? " is-compact" : "") }, row.shots.map(function (shot) {
							return h("article", { key: shot.id, className: "dsh-tavern-gallery-shot" + (picked[shot.id] ? " is-picked" : ""),
								"data-selecting": picking || undefined, "data-revealed": revealed === shot.id || undefined,
								onBlur: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(value => value === shot.id ? "" : value); } },
									h("button", { type: "button", className: "dsh-tavern-image-preview", "aria-label": shot.item.provider ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.c740b600", { p0: shot.item.provider }) : ("放大「" + shot.item.provider + "」图库图片")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.550e4f13", { p0: shot.item.turn }) : ("放大第 " + shot.item.turn + " 轮插图")), onClick: function (event) {
									if (picking) toggle(shot, !picked[shot.id]);
									else if (event.nativeEvent.pointerType === "touch" && revealed !== shot.id) {
										event.currentTarget.focus({ preventScroll: true }); setRevealed(shot.id);
									} else openSceneImagePreview(shot.url, event.currentTarget, null, { urls: urls, index: urls.indexOf(shot.url), previews: true });
								} }, h("img", { src: shot.url, alt: shot.version.description || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), loading: "lazy" })),
								picking ? panels ? h("div", { className: "dsh-tavern-gallery-pick" }, h(tavernModernUi.UI.Checkbox, {
									"aria-label": globalThis.__dshTavernT?.("sceneImages.6ad151b9", { p0: shot.item.turn }) ?? ("选择第 " + shot.item.turn + " 轮插图"),
									checked: Boolean(picked[shot.id]), disabled: busy, onCheckedChange: checked => toggle(shot, checked)
								})) : h("label", { className: "dsh-tavern-gallery-pick" }, h("input", { type: "checkbox", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("sceneImages.6ad151b9", { p0: shot.item.turn }) : ("选择第 " + shot.item.turn + " 轮插图")), checked: Boolean(picked[shot.id]), disabled: busy, onChange: function (event) { toggle(shot, event.target.checked); } }))
									: h("footer", { className: "dsh-tavern-gallery-actions" },
										h("span", { title: shot.version.description }, shot.version.description),
										h(panels ? tavernModernUi.UI.Button : "button", { ...(panels ? { size: "sm", variant: "ghost", danger: true } : {}), type: "button", className: "dsh-tavern-gallery-delete", "aria-label": (globalThis.__dshTavernT?.("sceneImages.4d1f719e") ?? "删除这张图片"), title: (globalThis.__dshTavernT?.("sceneImages.4d1f719e") ?? "删除这张图片"), disabled: busy, onClick: function () { void remove([shot]); } }, panels ? h(tavernModernUi.UI.Icon, { name: "trash", size: 14 }) : h(DshUi.IconTrashOutlineRegular, null)),
										cardMode && shot.item.provider ? h(panels ? tavernModernUi.UI.Button : "button", {
											type: "button", ...(panels ? { size: "sm" } : { className: "dsh-tavern-btn" }), "aria-label": (globalThis.__dshTavernT?.("sceneImages.4996c0cf") ?? "引用这张图"),
											disabled: referencing?.sessionId === props.gallerySessionId,
											onClick: function (event) { void reference(shot, event.currentTarget); },
										}, referencing?.sessionId === props.gallerySessionId && referencing.id === shot.id ? (globalThis.__dshTavernT?.("sceneImages.12c5c83f") ?? "正在添加…") : (globalThis.__dshTavernT?.("common.23c0e102") ?? "引用")) : null));
						})));
				}));
		}
