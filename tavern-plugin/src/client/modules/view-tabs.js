		// 顶部视图标签（对话 / 轨迹 / 完整上下文 / 画廊 / 精修）：设置决定
		// 显示哪些、按什么顺序。「对话」由宿主注册，始终保留在最前，不能移除。
		// 标签行由宿主渲染，包装层先筛选，DOM 布局兼容旧宿主。
		const TAVERN_VIEW_TAB_RESIDENT = "chat";
		const TAVERN_VIEW_TAB_ITEM_LIMIT = 24;
		const TAVERN_VIEW_TABS_DEFAULT = Object.freeze({ items: Object.freeze(["chat", "trajectory", "dsh-tavern:gallery", "dsh-tavern:polish"]) });
		// 槽位就绪前设置页也能列出这些标签；就绪后用槽位里的实际名称覆盖。
		const TAVERN_VIEW_TAB_KNOWN = Object.freeze([
			Object.freeze({ id: "chat", label: (globalThis.__dshTavernT?.("viewTabs.00d4cbaf") ?? "对话"), locked: true }),
			Object.freeze({ id: "trajectory", label: (globalThis.__dshTavernT?.("viewTabs.1c508a1c") ?? "轨迹") }),
			Object.freeze({ id: "dsh-tavern:full-context", label: (globalThis.__dshTavernT?.("common.b05d4d87") ?? "完整上下文") }),
			Object.freeze({ id: "dsh-tavern:gallery", label: (globalThis.__dshTavernT?.("common.7032f8c7") ?? "画廊") }),
			Object.freeze({ id: "dsh-tavern:polish", label: (globalThis.__dshTavernT?.("common.9b35f7e7") ?? "精修") })
		]);

		// 读取统一的可见清单：「对话」缺失时补上，排在后面时挪回首位。
		function tavernViewTabItems(value) {
			const source = value && Array.isArray(value.items) ? value.items : null;
			if (!source) return TAVERN_VIEW_TABS_DEFAULT.items.slice();
			const items = [];
			for (const id of source) {
				if (typeof id !== "string" || id === "" || items.includes(id)) continue;
				items.push(id);
			}
			const resident = items.indexOf(TAVERN_VIEW_TAB_RESIDENT);
			if (resident > 0) items.splice(resident, 1);
			if (resident !== 0) items.unshift(TAVERN_VIEW_TAB_RESIDENT);
			return items.slice(0, TAVERN_VIEW_TAB_ITEM_LIMIT);
		}

		// 宿主的标签是 () => t("view.chat") 形式，读的时候才解析成本地化文字。
		function tavernViewTabLabel(label) {
			if (typeof label === "function") {
				try { return String(label() || "").trim(); } catch (_) { return ""; }
			}
			return String(label || "").trim();
		}

		function tavernViewTabEntries(slots) {
			const list = [];
			if (!slots || typeof slots.entries !== "function") return list;
			for (const entry of slots.entries("conversation.view")) {
				const options = entry && entry.options;
				const id = options && options.id;
				if (!id || list.some(item => item.id === id)) continue;
				list.push({ id: String(id), label: tavernViewTabLabel(options.label) || String(id).replace(/^[^:]+:/, "") });
			}
			return list;
		}

		// 在宿主决定标签行与更多菜单之前应用设置，避免依赖 WebView 的后续布局时机。
		function tavernConfiguredViewTabs(tabs, preferences) {
			if (!Array.isArray(tabs)) return TAVERN_VIEW_TABS_EMPTY;
			const byId = new Map(tabs.map(tab => [tab.id, tab]));
			return tavernViewTabItems(preferences?.viewTabs)
				.filter(id => id !== "dsh-tavern:polish" || preferences?.polishEnabled === true)
				.map(id => byId.get(id)).filter(Boolean);
		}

		// 标签按钮没有 data 属性，按文字与槽位条目对齐。宿主只在开发者工具
		// 关闭时藏掉「轨迹」，所以文字对不上且少一个时再试一次去掉「轨迹」。
		function tavernViewTabPlan(buttons, entries, items) {
			const order = new Map();
			(items || []).forEach(function (id, index) { if (!order.has(id)) order.set(id, index); });
			const list = Array.isArray(entries) ? entries.slice() : [];
			const textOf = button => String(button.textContent || "").trim();
			const byLabel = function (candidates) {
				const remaining = candidates.slice();
				const pairs = [];
				for (const button of buttons) {
					const index = remaining.findIndex(entry => entry.label === textOf(button));
					if (index < 0) return null;
					pairs.push({ button: button, entry: remaining.splice(index, 1)[0] });
				}
				return pairs;
			};
			let pairs = byLabel(list);
			if (!pairs && buttons.length === list.length - 1) {
				const withoutTrajectory = list.filter(entry => entry.id !== "trajectory");
				if (withoutTrajectory.length === list.length - 1) pairs = byLabel(withoutTrajectory);
			}
			// 宿主改版、本地化取不到时按顺序兜底；数量对不上就不猜，免得隐藏错标签。
			if (!pairs) {
				if (buttons.length !== list.length) return [];
				pairs = buttons.map((button, index) => ({ button: button, entry: list[index] || null }));
			}
			return pairs.map(function (pair) {
				const id = pair.entry ? pair.entry.id : "";
				const position = order.has(id) ? order.get(id) : -1;
				return { button: pair.button, id: id, visible: position >= 0, order: position };
			});
		}

		function applyTavernViewTabRow(row, entries, items, { polishEnabled } = {}) {
			const buttons = Array.from(row.querySelectorAll('button[role="tab"]'));
			const available = items.filter(id => id !== "dsh-tavern:polish" || polishEnabled === true);
			const plan = tavernViewTabPlan(buttons, entries, available);
			if (!plan.length) return 0;
			let visible = 0;
			for (const item of plan) {
				if (item.id && item.button.getAttribute("data-tavern-view-tab") !== item.id) item.button.setAttribute("data-tavern-view-tab", item.id);
				const nextDisplay = item.visible ? "" : "none";
				if (item.button.style.display !== nextDisplay) item.button.style.display = nextDisplay;
				const nextOrder = item.visible ? String(item.order) : "";
				if (item.button.style.order !== nextOrder) item.button.style.order = nextOrder;
				if (item.visible) visible += 1;
			}
			const nextVisible = String(visible);
			if (row.getAttribute("data-tavern-view-tabs") !== nextVisible) row.setAttribute("data-tavern-view-tabs", nextVisible);
			// 当前视图被隐藏时切到第一个可见标签，否则页面会停在一个没有入口的标签上。
			const active = plan.find(item => item.button.getAttribute("aria-selected") === "true");
			const fallback = plan.find(item => item.visible);
			if (active && !active.visible && fallback) fallback.button.click();
			return visible;
		}

		function installTavernViewTabLayout(options) {
			const doc = options && options.document;
			const slots = options && options.slots;
			if (!doc || !doc.body || typeof doc.querySelectorAll !== "function") return function () { };
			const view = doc.defaultView;
			const Observer = view && view.MutationObserver;
			if (!Observer) return function () { };
			const rows = new Map();
			let frame = 0, pendingAnimate = false;
			function isIndicatorNode(node) {
				return Boolean(node && node.nodeType === 1 && typeof node.hasAttribute === "function" && node.hasAttribute("data-dsh-host-tab-indicator"));
			}
			function isOwnIndicatorMutation(records) {
				if (!records || !records.length) return false;
				for (const record of records) {
					if (record.type !== "childList") return false;
					const touched = [...(record.addedNodes || []), ...(record.removedNodes || [])];
					if (!touched.length) return false;
					if (!touched.every(isIndicatorNode)) return false;
				}
				return true;
			}
			function triggerViewEnter(row) {
				if (typeof triggerTransientEnter !== "function" || typeof row.closest !== "function") return;
				const phase = row.closest("[data-phase]");
				if (!phase) return;
				let headerBlock = row;
				while (headerBlock && headerBlock.parentElement !== phase) headerBlock = headerBlock.parentElement;
				if (!headerBlock || headerBlock.parentElement !== phase) return;
				let bodyEl = null;
				for (let sibling = headerBlock.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
					if (sibling.nodeType !== 1 || sibling.hidden) continue;
					bodyEl = sibling;
					break;
				}
				if (!bodyEl) return;
				if (typeof bodyEl.querySelector === "function" && (bodyEl.querySelector(".dsh-tavern-full-context") || bodyEl.querySelector("[data-story-phase]"))) return;
				if (typeof bodyEl.matches === "function" && (bodyEl.matches(".dsh-tavern-full-context") || bodyEl.matches("[data-story-phase]"))) return;
				triggerTransientEnter(bodyEl, "data-dsh-view-enter", { doc: doc, view: view });
			}
			function createIndicator(row) {
				if (typeof attachDomSlidingIndicator !== "function") return null;
				return attachDomSlidingIndicator(row, {
					doc: doc,
					view: view,
					variant: "underline",
					selector: 'button[role="tab"][aria-selected="true"]',
					getKey: function (btn) {
						return btn.getAttribute("data-tavern-view-tab") || String(btn.textContent || "").trim() || btn;
					},
					measureTarget: function (target, container, win) {
						if (typeof target.getBoundingClientRect !== "function" || typeof container.getBoundingClientRect !== "function") {
							return { x: 0, y: 0, w: 0, h: 0 };
						}
						const cr = container.getBoundingClientRect();
						const tr = target.getBoundingClientRect();
						const cs = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(target) : null;
						const padL = cs ? (parseFloat(cs.paddingLeft) || 0) : 0;
						const padR = cs ? (parseFloat(cs.paddingRight) || 0) : 0;
						return {
							x: tr.left - cr.left + (container.scrollLeft || 0) - (container.clientLeft || 0) + padL,
							y: tr.top - cr.top + (container.scrollTop || 0) - (container.clientTop || 0),
							w: Math.max(0, tr.width - padL - padR),
							h: tr.height
						};
					},
					onActiveChange: function () { triggerViewEnter(row); }
				});
			}
			function apply() {
				const allowAnimate = pendingAnimate;
				pendingAnimate = false;
				frame = 0;
				for (const [row, entry] of Array.from(rows)) {
					if (row.isConnected) continue;
					entry.observer.disconnect();
					if (entry.indicator) entry.indicator.dispose();
					rows.delete(row);
				}
				if (!rows.size) return;
				const preferences = displayPreferences.snapshot();
				const entries = tavernViewTabEntries(slots), current = tavernViewTabItems(preferences?.viewTabs);
				const availability = { polishEnabled: preferences?.polishEnabled };
				rows.forEach(function (entry, row) {
					applyTavernViewTabRow(row, entries, current, availability);
					if (entry.indicator) entry.indicator.update(allowAnimate);
				});
			}
			function schedule(allowAnimate) {
				if (allowAnimate) pendingAnimate = true;
				if (frame) return;
				frame = view.requestAnimationFrame ? view.requestAnimationFrame(apply) : view.setTimeout(apply, 0);
			}
			function watch(row) {
				if (rows.has(row)) return;
				// 一个标签行内部的增删与选中变化就够了；正文流式更新不会进来。
				const observer = new Observer(function (records) {
					if (isOwnIndicatorMutation(records)) return;
					if (records.some(record => record.type === "childList" || record.attributeName === "aria-selected")) schedule(true);
				});
				observer.observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
				const indicator = createIndicator(row);
				rows.set(row, { observer: observer, indicator: indicator });
				schedule(false);
			}
			function discover() {
				for (const row of doc.querySelectorAll("[data-conversation-tabs]")) watch(row);
				schedule(false);
			}
			// 空会话切到有内容、换会话或重挂布局时，标签行会被整体增删；跳过正文流和抽屉内部节点以免全树扫描。
			const ignoreSubtree = "[data-chat-flow], [data-conversation-scroll], [data-sidebar-right-panel], [data-dsh-bottom-panel], [data-sidebar-drawer]";
			const observer = new Observer(function (records) {
				if (rows.size > 0) {
					for (const row of rows.keys()) {
						if (!row.isConnected) { schedule(false); break; }
					}
				}
				const checkedTargets = new Set();
				const ignoredTargets = new Set();
				for (let i = 0; i < records.length; i++) {
					const record = records[i];
					if (record.type !== "childList" || !record.addedNodes || !record.addedNodes.length) continue;
					const target = record.target;
					if (target && target.nodeType === 1) {
						if (ignoredTargets.has(target)) continue;
						if (!checkedTargets.has(target)) {
							checkedTargets.add(target);
							if (typeof target.closest === "function" && target.closest(ignoreSubtree)) {
								ignoredTargets.add(target);
								continue;
							}
						}
					}
					const added = record.addedNodes;
					for (let j = 0; j < added.length; j++) {
						const node = added[j];
						if (!node || node.nodeType !== 1 || isIndicatorNode(node)) continue;
						if ((node.matches && node.matches("[data-conversation-tabs]")) || (node.querySelector && node.querySelector("[data-conversation-tabs]"))) {
							discover();
							return;
						}
					}
				}
			});
			observer.observe(doc.body, { childList: true, subtree: true });
			discover();
			const stopPreferences = typeof displayPreferences.subscribe === "function" ? displayPreferences.subscribe(function () { schedule(false); }) : function () { };
			return function () {
				stopPreferences();
				observer.disconnect();
				rows.forEach(function (entry) {
					entry.observer.disconnect();
					if (entry.indicator) entry.indicator.dispose();
				});
				rows.clear();
				if (frame) {
					if (view.cancelAnimationFrame) view.cancelAnimationFrame(frame);
					else view.clearTimeout(frame);
				}
				frame = 0;
				pendingAnimate = false;
			};
		}

		// DSH 0.2.2 的 ConversationSessionHeader 在检测到 conversation.session.header.views.actions
		// 有注册时，会按固定 120px/个估算可见标签上限（Math.floor((clientWidth - 48) / 120)），
		// 手机端宽度不足 408px 时只渲染前 2 个标签并把其余标签折叠进「⋯」，导致右侧大面积留白。
		// 在插件侧包装 conversation.session.header：向宿主传入关闭截断的 useEntryActions，
		// 由宿主渲染设置中保留的视图标签供 view-tabs 排序与移动端横向滚动，同时把原「⋯」更多菜单
		// （conversation.session.header.views.actions）以 Portal 挂回同一标签行右侧。
		const TAVERN_VIEW_TABS_EMPTY = Object.freeze([]);
		function tavernDisableHostViewTruncation() { return false; }

		function tavernResolveActiveViewTab(tabs, selectedId) {
			if (!Array.isArray(tabs) || !tabs.length) return undefined;
			if (selectedId) {
				const hit = tabs.find(tab => tab && tab.id === selectedId);
				if (hit) return hit;
			}
			return tabs.find(tab => tab && tab.id === TAVERN_VIEW_TAB_RESIDENT) || tabs[0];
		}

		function TavernHostViewsMoreMenu(props) {
			const h = React.createElement;
			const [open, setOpen] = React.useState(false);
			const onDismiss = React.useCallback(function () { setOpen(false); }, []);
			const onToggle = React.useCallback(function () { setOpen(value => !value); }, []);
			const ui = props.ui;
			const button = h(ui.Button, {
				size: "sm",
				className: "dsh-tavern_viewsMore" + (props.current ? " dsh-tavern_viewsMoreActive" : ""),
				"aria-label": props.label,
				"aria-haspopup": "menu",
				"aria-expanded": open,
				onClick: onToggle
			}, ui.IconEllipsisOutlineRegular ? h(ui.IconEllipsisOutlineRegular, { size: 13 }) : "⋯");
			const anchor = ui.Tooltip ? h(ui.Tooltip, { label: props.label, portal: true }, button) : button;
			return h(ui.Menu, {
				open: open,
				onClose: onDismiss,
				portal: true,
				autoFocus: true,
				className: "dsh-tavern_viewsMoreAnchor",
				listClassName: "dsh-tavern_viewsMoreMenu",
				anchor: anchor
			}, props.renderSlot("conversation.session.header.views.actions", {
				entries: props.entries,
				onOpen: props.onOpen,
				onPinnedChange: props.onPinnedChange,
				onDismiss: onDismiss
			}));
		}

		function installTavernHostSessionHeaderViewTabs(options) {
			const slots = options && options.slots;
			const ui = options && options.ui;
			const reactDom = options && options.reactDom;
			if (!slots || typeof slots.inject !== "function" || typeof slots.entries !== "function") return function () { };
			if (!ui || !ui.Menu || !ui.Button || !reactDom || typeof reactDom.createPortal !== "function") return function () { };
			const key = "conversation.session.header";
			return slots.inject(key, function () {
				let activeEntry = null, dispose = null, installing = false, stopped = false;
				function detach() {
					const current = dispose;
					dispose = null;
					activeEntry = null;
					if (current) current();
				}
				function install() {
					if (stopped || installing || (activeEntry && slots.entries(key).includes(activeEntry))) return;
					installing = true;
					try {
						detach();
						const entries = slots.entries(key).filter(entry => entry && entry.component);
						const native = entries.find(entry => entry.children && entry.children["conversation.session.header.views.actions"]) || entries[0];
						if (!native) return;
						if (native.children !== undefined && !Object.getOwnPropertyDescriptor(native, "component")?.writable) return;
						const original = native.component;
						function TavernHostSessionHeader(props) {
							const h = React.createElement;
							if (!props || typeof props.useEntryActions !== "function" || typeof props.renderSlot !== "function") {
								return h(original, props);
							}
							const hasEntryActions = Boolean(props.useEntryActions(registered => registered));
							const tabs = typeof props.useConversationViews === "function" ? props.useConversationViews(value => value) : TAVERN_VIEW_TABS_EMPTY;
							const selectedId = typeof props.useStore === "function" ? props.useStore(state => state && state.view) : undefined;
							const unpinned = typeof props.useEntryPins === "function" ? props.useEntryPins(ids => ids) : TAVERN_VIEW_TABS_EMPTY;
							const markerRef = React.useRef(null);
							const [tabsRow, setTabsRow] = React.useState(null);
							const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
							const tabList = React.useMemo(() => tavernConfiguredViewTabs(tabs, preferences), [tabs, preferences]);
							// 被过滤的按钮不会挂载，DOM 布局无法再通过点击「对话」退出隐藏视图。
							React.useLayoutEffect(function () {
								if (!preferences || !selectedId || props.hideChrome || typeof props.selectView !== "function") return;
								if (tabList.some(tab => tab.id === selectedId) || !tabList.some(tab => tab.id === TAVERN_VIEW_TAB_RESIDENT)) return;
								if (tabs.some(tab => tab.id === selectedId)) props.selectView(TAVERN_VIEW_TAB_RESIDENT);
							}, [preferences, selectedId, tabs, tabList, props.hideChrome, props.selectView]);
							const unpinnedList = Array.isArray(unpinned) ? unpinned : TAVERN_VIEW_TABS_EMPTY;
							const showTabs = !props.hideChrome && tabList.length > 1;
							React.useLayoutEffect(function () {
								if (!showTabs || !hasEntryActions) {
									setTabsRow(prev => (prev === null ? prev : null));
									return;
								}
								const marker = markerRef.current;
								const parent = marker && marker.parentElement;
								const tablistEl = parent ? parent.querySelector("[data-conversation-tabs]") : null;
								const row = tablistEl && tablistEl.parentElement && tablistEl.parentElement !== parent ? tablistEl.parentElement : null;
								setTabsRow(prev => (prev === row ? prev : row));
							}, [showTabs, hasEntryActions, tabList.length, props.sessionId, props.hideChrome]);
							const active = tavernResolveActiveViewTab(tabList, selectedId);
							const moreTabs = React.useMemo(function () {
								if (!tabList.length || !unpinnedList.length) return TAVERN_VIEW_TABS_EMPTY;
								const unpinnedSet = new Set(unpinnedList);
								return tabList.filter(tab => tab && tab.id !== TAVERN_VIEW_TAB_RESIDENT && unpinnedSet.has(tab.id));
							}, [tabList, unpinnedList]);
							const moreEntries = React.useMemo(function () {
								return moreTabs.map(function (viewTab) {
									return {
										id: viewTab.id,
										label: viewTab.label,
										pinned: !unpinnedList.includes(viewTab.id),
										active: Boolean(active && viewTab.id === active.id)
									};
								});
							}, [moreTabs, unpinnedList, active && active.id]);
							const currentInMore = Boolean(active && moreTabs.some(tab => tab.id === active.id));
							const delegatedProps = Object.assign({}, props, {
								useConversationViews: selector => selector(tabList),
								useEntryActions: tavernDisableHostViewTruncation
							});
							const moreLabel = (typeof props.t === "function" ? props.t("session.moreViews") : "") || "";
							const portal = showTabs && hasEntryActions && tabsRow && tabsRow.isConnected
								? reactDom.createPortal(
									h(TavernHostViewsMoreMenu, {
										ui: ui,
										label: moreLabel,
										current: currentInMore,
										entries: moreEntries,
										onOpen: props.selectView,
										onPinnedChange: props.setPinned,
										renderSlot: props.renderSlot
									}),
									tabsRow
								)
								: null;
							return h(React.Fragment, null,
								h(original, delegatedProps),
								h("span", { ref: markerRef, style: { display: "none" }, "aria-hidden": true }),
								portal
							);
						}
						if (native.children !== undefined) {
							native.component = TavernHostSessionHeader;
							dispose = function () { if (native.component === TavernHostSessionHeader) native.component = original; };
						} else {
							const registration = { name: key, priority: -1, registrant: "dsh-tavern" };
							for (const field of ["inject", "store", "locale"]) if (native[field] !== undefined) registration[field] = native[field];
							dispose = slots.register(registration, TavernHostSessionHeader);
						}
						activeEntry = native;
					} finally { installing = false; }
				}
				const unsubscribe = typeof slots.subscribe === "function" ? slots.subscribe(key, install) : function () { };
				function stop() {
					if (stopped) return;
					stopped = true;
					try { unsubscribe(); } finally { detach(); }
				}
				try { install(); } catch (error) { stop(); throw error; }
				return stop;
			});
		}

		// 设置页用的标签目录：槽位注册什么就列什么。
		function createTavernViewTabCatalog() {
			let entries = [];
			const listeners = new Set();
			return {
				subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
				snapshot() { return entries; },
				publish(next) {
					const list = (Array.isArray(next) ? next : []).map(entry => ({ id: entry.id, label: entry.label, locked: entry.id === TAVERN_VIEW_TAB_RESIDENT }));
					if (list.length === entries.length && list.every((entry, index) => entry.id === entries[index].id && entry.label === entries[index].label)) return;
					entries = list;
					listeners.forEach(listener => listener());
				}
			};
		}
		const tavernViewTabCatalog = createTavernViewTabCatalog();

		function TavernViewTabsSettings() {
			const h = React.createElement;
			const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
			const catalog = React.useSyncExternalStore(tavernViewTabCatalog.subscribe, tavernViewTabCatalog.snapshot, tavernViewTabCatalog.snapshot);
			const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState("");
			const [dragging, setDragging] = React.useState("");
			const dragRef = React.useRef("");
			const items = tavernViewTabItems(preferences && preferences.viewTabs);
			const known = React.useMemo(function () {
				const list = [], seen = new Set();
				function push(entry) {
					if (!entry || !entry.id || seen.has(entry.id)) return;
					seen.add(entry.id);
					list.push({ id: entry.id, label: entry.label || entry.id, locked: entry.id === TAVERN_VIEW_TAB_RESIDENT });
				}
				// 槽位里的实际名称优先；槽位还没就绪时用内置名称占位。
				catalog.forEach(push);
				TAVERN_VIEW_TAB_KNOWN.forEach(push);
				return list;
			}, [catalog]);
			const byId = function (id) {
				return known.find(entry => entry.id === id) || { id: id, label: String(id).replace(/^[^:]+:/, ""), locked: id === TAVERN_VIEW_TAB_RESIDENT };
			};
			async function save(next) {
				setBusy(true); setNotice("");
				try {
					await displayPreferences.save({ viewTabs: { items: next } });
					setNotice((globalThis.__dshTavernT?.("common.9aa2ecbd") ?? "已保存，对所有对话立即生效"));
				} catch (error) { setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1a1cb2ff", { p0: String(error.message || error) }) : ("保存失败：" + String(error.message || error)))); }
				finally { setBusy(false); }
			}
			function toggle(id) {
				if (busy || id === TAVERN_VIEW_TAB_RESIDENT) return undefined;
				return save(items.includes(id) ? items.filter(value => value !== id) : items.concat([id]));
			}
			function move(id, delta) {
				if (busy || id === TAVERN_VIEW_TAB_RESIDENT) return undefined;
				const index = items.indexOf(id), target = index + delta;
				// 对话固定在第 1 位：第二位不能再往上换。
				if (index < 0 || target < 1 || target >= items.length) return undefined;
				const next = items.slice();
				[next[index], next[target]] = [next[target], next[index]];
				return save(next);
			}
			function drop(target) {
				const source = dragRef.current;
				dragRef.current = ""; setDragging("");
				if (busy || !source || source === target) return undefined;
				const next = items.filter(value => value !== source);
				const at = next.indexOf(target);
				if (at < 0) return undefined;
				// 拖到「对话」上表示紧跟在它后面；其余按拖动方向插到目标前后。
				if (target === TAVERN_VIEW_TAB_RESIDENT) next.splice(1, 0, source);
				else next.splice(at + (items.indexOf(source) < items.indexOf(target) ? 1 : 0), 0, source);
				return save(next);
			}
			function row(id, index) {
				const entry = byId(id);
				const locked = id === TAVERN_VIEW_TAB_RESIDENT;
				return h("li", {
					key: id,
					className: "dsh-tavern-view-tab-row" + (dragging === id ? " is-dragging" : ""),
					onDragOver: function (event) { if (dragRef.current && dragRef.current !== id) event.preventDefault(); },
					onDrop: function (event) { event.preventDefault(); void drop(id); }
				},
					locked
						? h("span", { className: "dsh-tavern-view-tab-grip is-locked", "aria-hidden": true }, "•")
						: h("span", {
							className: "dsh-tavern-view-tab-grip", title: (globalThis.__dshTavernT?.("common.2980f293") ?? "拖动排序"), "aria-hidden": true, draggable: !busy,
							onDragStart: function (event) {
								dragRef.current = id; setDragging(id);
								if (event.dataTransfer) { event.dataTransfer.effectAllowed = "move"; try { event.dataTransfer.setData("text/plain", id); } catch (_) { } }
							},
							onDragEnd: function () { dragRef.current = ""; setDragging(""); }
						}, "⋮⋮"),
					h("span", { className: "dsh-tavern-view-tab-name" },
						h("strong", null, entry.label),
						locked ? h("small", null, (globalThis.__dshTavernT?.("viewTabs.ec09026a") ?? "始终显示，不能移除")) : null),
					locked
						? h("span", { className: "dsh-tavern-view-tab-lock" }, (globalThis.__dshTavernT?.("common.f34fcf6d") ?? "固定"))
						: h("span", { className: "dsh-tavern-view-tab-ops" },
							h("button", { type: "button", className: "dsh-tavern-view-tab-op", "aria-label": (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), title: (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移"), disabled: busy || index <= 1, onClick: function () { void move(id, -1); } }, "↑"),
							h("button", { type: "button", className: "dsh-tavern-view-tab-op", "aria-label": (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), title: (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"), disabled: busy || index >= items.length - 1, onClick: function () { void move(id, 1); } }, "↓"),
							h("button", { type: "button", className: "dsh-tavern-view-tab-op is-danger", "aria-label": (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), title: (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), disabled: busy, onClick: function () { void toggle(id); } }, "×")));
			}
			const addable = known.filter(entry => !items.includes(entry.id));
			return h("section", { className: "dsh-tavern-view-tabs", "aria-label": (globalThis.__dshTavernT?.("viewTabs.ccee2970") ?? "顶部标签") },
				h("div", { className: "dsh-tavern-settings-copy" },
					h("strong", { className: "dsh-tavern-settings-title" }, (globalThis.__dshTavernT?.("viewTabs.ccee2970") ?? "顶部标签")),
					h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("viewTabs.808d7192") ?? "决定会话上方「对话 / 轨迹 / 完整上下文 / 画廊 / 精修」这排标签显示哪些、按什么顺序。「对话」始终显示并排在最前，不能移除。"))),
				h("ul", { className: "dsh-tavern-view-tab-list" }, items.map(row)),
				h("div", { className: "dsh-tavern-view-tab-catalog" },
					h("strong", { className: "dsh-tavern-settings-title" }, (globalThis.__dshTavernT?.("viewTabs.d5aed4f1") ?? "可添加的标签")),
					h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("viewTabs.eeb00912") ?? "点击将标签加回末尾。关闭配图后仍可在画廊查看已有图片。开启精修后会显示精修标签。手机端可左右滑动。")),
					h("div", { className: "dsh-tavern-view-tab-chips" },
						addable.length
							? addable.map(entry => h("button", { key: entry.id, type: "button", className: "dsh-tavern-view-tab-chip", disabled: busy, onClick: function () { void toggle(entry.id); } },
								h("span", { className: "dsh-tavern-view-tab-chip-plus", "aria-hidden": true }, "＋"), entry.label))
							: h("span", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("viewTabs.2445bed5") ?? "所有标签都已显示。")))),
				h("div", { className: "dsh-tavern-view-tab-foot" },
					h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("viewTabs.d9684ebe") ?? "改动立即保存，对所有对话生效。")),
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { void save(TAVERN_VIEW_TABS_DEFAULT.items.slice()); } }, (globalThis.__dshTavernT?.("viewTabs.d17481e2") ?? "恢复默认标签"))),
				notice ? h("p", { className: "dsh-tavern-settings-desc", role: "status" }, notice) : null);
		}
