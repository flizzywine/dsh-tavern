		function tavernCardListViewCard(card, cardTags) {
			const tags = cardTags ? cardTags(card) : { all: Array.isArray(card.tags) ? card.tags : [], shown: Array.isArray(card.tags) ? card.tags : [] };
			return {
				path: card.path, name: card.displayName || card.name || (globalThis.__dshTavernT?.("common.79091c93") ?? "未命名人物卡"), fileName: String(card.path).replace(/\\/g, "/").split("/").pop(),
				imageUrl: card.hasImage ? tavernCardImageUrl(card.path) : "",
				script: card.script ? { title: card.script.title } : null,
				tags: tags.all, shownTags: tags.shown, starred: Boolean(card.starred), error: card.readError || ""
			};
		}
		// A tile's tags in one line over the cover's top edge: as many as fit, the rest folded into "+N" (the tile's tooltip and
		// its menu's 标签 page list them all). The tags past the fold stay laid out, out of the flow, so each width is read
		// again whenever the line's width changes; scrollWidth is a chip's whole width even while it is cut short.
		function TavernCardGridTags(props) {
			const h = React.createElement, tags = props.tags, line = React.useRef(null);
			const [fit, setFit] = React.useState(tags.length);
			const key = tags.join("\n");
			(React.useLayoutEffect || React.useEffect)(function () {
				const element = line.current;
				if (!element) return undefined;
				function measure() {
					const chips = Array.from(element.children), more = chips.pop(), width = element.clientWidth;
					const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
					let used = 0, count = 0;
					for (; count < chips.length; count++) {
						const next = used + (count ? gap : 0) + chips[count].scrollWidth;
						const rest = count + 1 < chips.length ? gap + more.scrollWidth : 0;
						if (next + rest > width) break;
						used = next;
					}
					// The first tag always shows, cut short if it must.
					setFit(Math.max(1, count));
				}
				measure();
				if (typeof ResizeObserver !== "function") return undefined;
				const observer = new ResizeObserver(measure);
				observer.observe(element);
				return function () { observer.disconnect(); };
			}, [key]);
			if (!tags.length) return null;
			const shown = Math.min(fit, tags.length), folded = tags.length - shown;
			return h("span", { ref: line, className: "dsh-tavern-card-grid-tags", "aria-hidden": "true" },
				tags.map(function (tag, index) {
					return dshCardTag({ key: tag, tone: "quiet", className: "dsh-tavern-card-grid-tag" + (index < shown ? "" : " is-folded") }, tag);
				}),
				dshCardTag({ tone: "quiet", className: "dsh-tavern-card-grid-tag dsh-tavern-card-grid-tag-more" + (folded ? "" : " is-folded") }, "+" + Math.max(1, folded)));
		}

		// Masonry cover gallery (2-6 columns per place, remembered). Natural aspect ratios are
		// cached per cover URL so reopens lay out at true height with minimal shift.
		const TAVERN_CARD_GRID_COLUMNS = [2, 3, 4, 5, 6];
		const TAVERN_CARD_ASPECT_STORAGE = "dsh-tavern-card-aspect-v1";
		const TAVERN_CARD_ASPECT_MIN = 0.52;
		const TAVERN_CARD_ASPECT_MAX = 1.75;
		const TAVERN_CARD_ASPECT_FALLBACK = 0.78;
		const tavernCardAspectCache = (function () {
			const map = new Map();
			try {
				const raw = typeof window !== "undefined" && window.localStorage ? window.localStorage.getItem(TAVERN_CARD_ASPECT_STORAGE) : null;
				if (raw) {
					const parsed = JSON.parse(raw);
					if (parsed && typeof parsed === "object") {
						for (const [k, v] of Object.entries(parsed)) {
							const n = Number(v);
							if (Number.isFinite(n) && n >= TAVERN_CARD_ASPECT_MIN && n <= TAVERN_CARD_ASPECT_MAX) map.set(k, n);
						}
					}
				}
			} catch (_) {}
			let saveTimer = null;
			function persist() {
				saveTimer = null;
				try {
					if (typeof window === "undefined" || !window.localStorage) return;
					const entries = Array.from(map.entries()).slice(-400);
					window.localStorage.setItem(TAVERN_CARD_ASPECT_STORAGE, JSON.stringify(Object.fromEntries(entries)));
				} catch (_) {}
			}
			return {
				get(url) { return url ? (map.get(url) || 0) : 0; },
				set(url, ratio) {
					if (!url || !Number.isFinite(ratio) || ratio <= 0) return false;
					const clamped = Math.round(Math.min(TAVERN_CARD_ASPECT_MAX, Math.max(TAVERN_CARD_ASPECT_MIN, ratio)) * 1000) / 1000;
					const prev = map.get(url);
					if (prev && Math.abs(prev - clamped) < 0.015) return false;
					map.set(url, clamped);
					if (!saveTimer && typeof setTimeout === "function") saveTimer = setTimeout(persist, 400);
					return true;
				}
			};
		})();
		function clampCardAspect(ratio) {
			if (!Number.isFinite(ratio) || ratio <= 0) return TAVERN_CARD_ASPECT_FALLBACK;
			return Math.min(TAVERN_CARD_ASPECT_MAX, Math.max(TAVERN_CARD_ASPECT_MIN, ratio));
		}
		const TAVERN_CARD_MASONRY_EPSILON = 0.08;
		const TAVERN_CARD_MASONRY_GAP_WEIGHT = 0.06;
		function estimateMasonryCardWeight(card, aspect) {
			return (card.imageUrl ? (1 / clampCardAspect(aspect)) : 1.18) + TAVERN_CARD_MASONRY_GAP_WEIGHT;
		}
		function distributeMasonryColumns(cards, colCount) {
			const count = Math.max(1, Math.min(6, Math.round(Number(colCount) || 4)));
			const buckets = Array.from({ length: count }, function () { return []; });
			const heights = new Array(count).fill(0);
			for (let i = 0; i < cards.length; i++) {
				const card = cards[i];
				let minHeight = heights[0];
				for (let c = 1; c < count; c++) {
					if (heights[c] < minHeight) minHeight = heights[c];
				}
				// Pick the leftmost column within visual tolerance of the shortest column so
				// 1-2px rounding differences (e.g. 737x1106 vs 512x768) never leave gaps mid-row.
				let best = 0;
				for (let c = 0; c < count; c++) {
					if (heights[c] <= minHeight + TAVERN_CARD_MASONRY_EPSILON) { best = c; break; }
				}
				buckets[best].push(card);
				heights[best] += estimateMasonryCardWeight(card, tavernCardAspectCache.get(card.imageUrl));
			}
			return buckets;
		}
		// The column count of one place and its setter (remembered); the card list toolbar's − n ＋ drives it.
		function useTavernCardGridColumns(place) {
			const [columns, setColumns] = React.useState(function () { return readTavernCardGridColumns(place); });
			return [columns, function (next) {
				const value = Math.min(TAVERN_CARD_GRID_COLUMNS[TAVERN_CARD_GRID_COLUMNS.length - 1], Math.max(TAVERN_CARD_GRID_COLUMNS[0], next));
				setColumns(value);
				try { window.localStorage.setItem("dsh-tavern-card-grid-cols-" + place, String(value)); } catch (_) {}
			}];
		}
		function readTavernCardGridColumns(place) {
			const fallback = 6;
			try {
				// The plugin's own key, so its users keep their setting.
				const stored = window.localStorage.getItem("dsh-tavern-card-grid-cols-" + place) || window.localStorage.getItem("tavern-card-grid-cols-" + place);
				return Math.min(6, Math.max(2, Math.round(Number(stored) || fallback)));
			} catch (_) { return fallback; }
		}
		function TavernCardGridCover(props) {
			const h = React.createElement;
			const card = props.card;
			const cachedRatio = tavernCardAspectCache.get(card.imageUrl);
			if (card.imageUrl && !props.failed) {
				return h("span", { className: "dsh-tavern-card-media" + (cachedRatio ? " has-aspect" : ""), style: cachedRatio ? { aspectRatio: String(cachedRatio) } : undefined },
					h("img", {
						className: "dsh-tavern-card-grid-cover", src: card.imageUrl, alt: "", loading: "lazy", decoding: "async",
						onLoad: function (event) {
							const img = event.currentTarget;
							if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
								if (tavernCardAspectCache.set(card.imageUrl, img.naturalWidth / img.naturalHeight) && props.onAspect) {
									props.onAspect();
								}
							}
						},
						onError: function () { if (props.onFailed) props.onFailed(); }
					}));
			}
			const initial = String(card.name || "?").trim().slice(0, 1) || "?";
			return h("span", { className: "dsh-tavern-card-media is-placeholder", "aria-hidden": "true" },
				h("span", { className: "dsh-tavern-card-grid-cover placeholder" },
					h("span", { className: "dsh-tavern-card-placeholder-glyph" }, initial)));
		}
		// One gallery card: full cover on top, clean DSH-native metadata overlay at bottom.
		// Hover reveals quiet native corner actions (star, @ mention, ⋯ menu); right-click / long-press opens the menu.
		function TavernCardGridItem(props) {
			const h = React.createElement, input = props.input, card = props.card;
			const [imageFailed, setImageFailed] = React.useState(false);
			React.useEffect(function () { setImageFailed(false); }, [card.imageUrl]);
			const content = input.menu(card.path);
			const menu = typeof packUi === "object" && packUi && packUi.useContextMenu ? packUi.useContextMenu({ label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: card.name }) : (card.name + " 操作")), content: content }) : null;
			const selected = input.isSelected(card.path);
			const mention = input.mention(card.path);
			const script = card.script && card.script.title ? card.script.title : "";
			const tags = card.shownTags && card.shownTags.length ? card.shownTags : null;
			const star = card.starred && !input.selecting;
			const canStar = typeof input.toggleStar === "function" && !input.selecting;
			const cornerCount = (canStar ? 1 : 0) + (mention ? 1 : 0) + (menu && content ? 1 : 0);
			const hasCorner = cornerCount > 0;
			const placeholder = !card.imageUrl || imageFailed;
			const staggerStyle = props.staggerIndex !== undefined && props.staggerIndex !== null
				? { "--dsh-stagger-i": String(props.staggerIndex) }
				: null;
			const itemStyle = hasCorner
				? Object.assign({ "--dsh-tavern-card-corner-n": String(cornerCount) }, staggerStyle || undefined)
				: (staggerStyle || undefined);
			return h("div", Object.assign({ className: "dsh-tavern-card-grid-item" + (hasCorner ? " has-corner" : "") + (input.selecting ? " picking" : "") + (selected ? " selected" : "") + (card.starred ? " starred" : "") + (card.error ? " broken" : ""),
				"data-dsh-stagger": staggerStyle ? "true" : undefined,
				style: itemStyle }, menu && menu.target),
				h("button", Object.assign({
					type: "button", className: "dsh-tavern-card-grid-open" + (placeholder ? " is-placeholder" : ""),
					title: card.error || [card.name, card.fileName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.fc8d22fd", { p0: card.fileName }) : ("文件：" + card.fileName)) : "", script ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.743d310c", { p0: script }) : ("剧本：" + script)) : (globalThis.__dshTavernT?.("pluginExtensions.ba286961") ?? "自由故事"), card.tags.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.93966fd0", { p0: card.tags.join("、") }) : ("标签：" + card.tags.join("、"))) : "", card.starred ? (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏") : ""].filter(Boolean).join("\n"),
					"aria-label": card.name, "aria-pressed": input.selecting ? selected : undefined,
					disabled: input.busy || (!input.selecting && input.place === "play" && Boolean(card.error)),
					onClick: function (event) { input.open(card.path, event); }
				}, menu && menu.trigger),
					h(TavernCardGridCover, { key: card.imageUrl, card: card, failed: imageFailed, onFailed: function () { setImageFailed(true); }, onAspect: props.onAspect }),
					h("span", { className: "dsh-tavern-card-overlay" },
						h("span", { className: "dsh-tavern-card-grid-name" }, card.name),
						script ? h("span", { className: "dsh-tavern-card-script-tag" }, dshCardIcon("script", 11), h("span", null, script)) : null)),
				// The band over the cover's top-left edge: the star, then the tags in one line (the rest folded into +N).
				star || tags ? h("div", { className: "dsh-tavern-card-grid-band" },
					star ? h("span", { className: "dsh-tavern-card-star-badge", "aria-hidden": "true" }, dshCardIcon("starFilled", 12)) : null,
					tags ? h(TavernCardGridTags, { tags: tags }) : null) : null,
				input.selecting ? h("span", { className: "dsh-tavern-card-grid-check", "aria-hidden": "true" }, selected ? dshCardIcon("check", 13) : null) : null,
				hasCorner ? h("span", { className: "dsh-tavern-card-grid-corner" },
					canStar ? dshCardIconButton({
						icon: dshCardIcon(card.starred ? "starFilled" : "star", 14),
						className: "dsh-tavern-card-corner-btn" + (card.starred ? " is-starred" : ""),
						disabled: input.busy,
						label: card.starred ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"),
						onClick: function (event) { event.stopPropagation(); input.toggleStar(card.path); }
					}) : null,
					mention,
					menu && content ? dshCardIconButton({
						icon: dshCardIcon("more", 15),
						className: "dsh-tavern-card-grid-more dsh-tavern-card-corner-btn",
						label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: card.name }) : (card.name + " 操作")),
						title: (globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"),
						"aria-haspopup": "menu",
						onClick: function (event) { event.stopPropagation(); menu.show(event.currentTarget); }
					}) : null) : null,
				menu && menu.layer);
		}
		function TavernCardGrid(props) {
			const h = React.createElement;
			const input = props.input, columns = input.columns;
			const [, bumpAspect] = React.useState(0);
			const [staggerActive, setStaggerActive] = React.useState(true);
			const rafRef = React.useRef(null);
			React.useEffect(function () {
				const timer = setTimeout(function () { setStaggerActive(false); }, 420);
				return function () { clearTimeout(timer); };
			}, []);
			const scheduleRelayout = React.useCallback(function () {
				if (rafRef.current) return;
				const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : function (fn) { return setTimeout(fn, 16); };
				rafRef.current = schedule(function () {
					rafRef.current = null;
					bumpAspect(function (n) { return n + 1; });
				});
			}, []);
			React.useEffect(function () {
				return function () {
					if (!rafRef.current) return;
					if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafRef.current);
					else clearTimeout(rafRef.current);
					rafRef.current = null;
				};
			}, []);
			if (!input.cards.length) return h(EmptyState, { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" });
			const buckets = distributeMasonryColumns(input.cards, columns);
			const staggerIndexByPath = staggerActive ? new Map(input.cards.slice(0, 8).map(function (card, idx) { return [card.path, idx]; })) : null;
			return h("div", { className: "dsh-tavern-card-grid-container" },
				h("div", { className: "dsh-tavern-card-grid dsh-tavern-card-masonry" + (columns >= 5 ? " dense" : ""), style: { "--dsh-tavern-card-grid-cols": String(columns) } },
					buckets.map(function (bucket, colIndex) {
						return h("div", { key: colIndex, className: "dsh-tavern-card-masonry-col" },
							bucket.map(function (card) {
								const staggerIndex = staggerIndexByPath && staggerIndexByPath.has(card.path) ? staggerIndexByPath.get(card.path) : undefined;
								return h(TavernCardGridItem, { key: card.path, card: card, input: input, staggerIndex: staggerIndex, onAspect: scheduleRelayout });
							}));
					})));
		}
		// One shared masonry gallery for the library and every character picker. Legacy
		// registerCardListView registrations remain accepted, but cannot replace it.
		function TavernCardList(props) {
			const byPath = new Map(props.cards.map(function (card) { return [card.path, card]; }));
			const batch = props.batch || {};
			const input = {
				place: props.place, columns: props.columns,
				cards: props.cards.map(function (card) {
					const view = tavernCardListViewCard(card, props.cardTags);
					if (props.displayName) view.name = props.displayName(card);
					return view;
				}),
				busy: Boolean(props.busy),
				selecting: Boolean(batch.managing),
				isSelected: function (path) { return batch.managing && batch.isSelected(path); },
				toggle: function (path) { if (!props.busy && batch.managing && byPath.has(path)) batch.toggle(path); },
				toggleStar: typeof props.toggleStar === "function" ? function (path) { const card = byPath.get(path); if (card && !props.busy) props.toggleStar(card); } : null,
				// Ctrl / Shift / ⌘ + click starts selecting with that card, as in a file manager.
				open: function (path, event) {
					const card = byPath.get(path);
					if (!card || props.busy) return;
					if (batch.managing) batch.toggle(path);
					else if (event && (event.ctrlKey || event.metaKey || event.shiftKey) && batch.begin) batch.begin([path]);
					else props.open(card);
				},
				menu: function (path) { const card = byPath.get(path); return card && props.menu && !batch.managing ? props.menu(card) : null; },
				mention: function (path) { const card = byPath.get(path); return card && props.mention && !batch.managing ? props.mention(card) : null; }
			};
			return React.createElement(TavernCardGrid, { key: props.place, input: input });
		}
