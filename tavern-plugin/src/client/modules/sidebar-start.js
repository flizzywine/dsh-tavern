// The top bar, the start page and the settings list share one catalog of
// right-sidebar pages, so a page offered in settings is the one the start page opens.
// by default the top bar has no 酒馆状态 button (the status tab stays in the right sidebar);
// only 导出 (the fork's ⋯ menu). The owner can add pages, 酒馆状态 included, in 顶栏设置. Same default as DEFAULT_HEADER_ITEMS.
const TAVERN_HEADER_DEFAULT = Object.freeze({ display: "icon-text", items: Object.freeze(["header:export"]) });
const TAVERN_HEADER_NOT_FOLDED = Object.freeze(["dsh-tavern:status", "header:export"]);

const TAVERN_START_GROUPS = Object.freeze([
	[(globalThis.__dshTavernT?.("sidebarStart.f79acae4") ?? "本局"), Object.freeze(["dsh-tavern:status", "dsh-tavern:conversation-settings", "dsh-tavern:virtual-skills"]), "session"],
	[(globalThis.__dshTavernT?.("sidebarStart.68e16b6c") ?? "资料库"), Object.freeze(["dsh-tavern:cards", "dsh-tavern:worldbooks", "dsh-tavern:presets", "dsh-tavern:player-personas"]), "library"],
	[(globalThis.__dshTavernT?.("sidebarStart.614f418c") ?? "其他资料"), Object.freeze(["dsh-tavern:guide-library", "dsh-tavern:card-memory", "dsh-tavern:regex-library", "dsh-tavern:resources", "dsh-tavern:skills"]), "materials"]
]);

const TAVERN_START_ICON_PATHS = Object.freeze({
	status: 'M3.7 19a10 10 0 1 1 16.6 0ZM12 14l5-5M12 6v1M5 13h1m12 0h1M7 8l.7.7M11 14a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
	'conversation-settings': 'M10 2h4l.7 2.6 2 .9 2.4-1.3 2 3.5-2 1.9v4.8l2 1.9-2 3.5-2.4-1.3-2 .9L14 22h-4l-.7-2.6-2-.9-2.4 1.3-2-3.5 2-1.9V9.6l-2-1.9 2-3.5 2.4 1.3 2-.9zM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
	cards: 'M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21a8 8 0 0 1 16 0',
	presets: 'M10 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0M3 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 6l-3 8M16 6l3 8M9 19h6',
	resources: 'M3 8V5h7l3 3h8v12H3zM3 11h18',
	skills: 'M13 21H5V3h14v9M8 7h8M8 11h5M18 14l1.5 3.5L23 19l-3.5 1.5L18 24l-1.5-3.5L13 19l3.5-1.5z',
	'regex-library': 'M15 4v9M11 6.2l8 4.6M11 10.8l8-4.6M4 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
	'guide-library': 'M5 3h14v18H5zM8 7h8M8 11h8M8 15h5',
	'system-prompts': 'M10 3L6 21M18 3l-4 18M3 9h18M2 15h18',
	'player-personas': 'M3 6h10m4 0h4M3 12h4m4 0h10M3 18h10m4 0h4M13 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
	'card-memory': 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
	fallback: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'
});

// One icon for a page, wherever it is drawn: the start page card, the top bar
// button, or the settings list. Tavern tabs keep their path; a plugin tab hands
// over its own component; everything else gets the neutral square.
function tavernStartIcon(id, option, size) {
	const key = String(id || "").replace(/^dsh-tavern:/, "");
	const dimension = size ? { width: size, height: size } : {};
	const path = TAVERN_START_ICON_PATHS[key] || TAB_ICON_PATHS[id];
	if (!path && option && option.icon) return React.createElement(option.icon, { size: size || 24 });
	const pluginPath = !path && typeof pluginTabIconPath === "function" ? pluginTabIconPath(id) : "";
	return React.createElement("svg", Object.assign({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, dimension), React.createElement("path", { d: path || pluginPath || TAVERN_START_ICON_PATHS.fallback }));
}

// Group the flat catalog the same way the start page does: Tavern's own groups
// first, then groups plugins registered, then plugin tabs, then the rest.
// Plugins that name the same group share one section, in sidebar order.
function tavernStartGroups(options, pluginGroups) {
	const list = Array.isArray(options) ? options.filter(Boolean) : [];
	const tr = typeof tavernTranslateText === "function" ? tavernTranslateText : (s => s);
	const claimed = new Set();
	for (const group of TAVERN_START_GROUPS) for (const id of group[1]) claimed.add(id);
	const groups = [];
	for (const [title, ids, layout] of TAVERN_START_GROUPS) {
		const found = ids.map(id => list.find(option => option.id === id)).filter(Boolean);
		if (found.length) groups.push([tr(title), found, layout]);
	}
	const shared = new Map();
	for (const group of pluginGroups || []) {
		const tabs = (group && group.tabs || []).filter(id => !claimed.has(id) && (claimed.add(id), true));
		const found = tabs.map(id => list.find(option => option.id === id)).filter(Boolean);
		if (!found.length) continue;
		const groupTitle = tr(group.title);
		const section = shared.get(groupTitle);
		if (!section) { shared.set(groupTitle, found); groups.push([groupTitle, found, "tools"]); continue; }
		section.push(...found);
		section.sort((a, b) => list.indexOf(a) - list.indexOf(b));
	}
	const plugins = list.filter(option => String(option.id).startsWith("tavern-plugin:") && !claimed.has(option.id));
	if (plugins.length) groups.push([(globalThis.__dshTavernT?.("common.76fcd732") ?? "插件"), plugins, "list"]);
	const others = list.filter(option => !claimed.has(option.id) && !String(option.id).startsWith("tavern-plugin:"));
	if (others.length) groups.push([(globalThis.__dshTavernT?.("sidebarStart.1a26edf9") ?? "其他"), others, "list"]);
	return groups;
}

// How many trailing pinned pages no longer fit. Fixed buttons (酒馆状态, 导出)
// stay: 导出 opens its own menu, and 酒馆状态 is the way back into the panel.
function tavernHeaderFold(ids, widthOf, available, options) {
	const list = Array.isArray(ids) ? ids : [];
	const gap = Number(options && options.gap) || 0;
	const fixed = new Set(options && options.fixed || []);
	const moreWidth = Number(options && options.moreWidth) || 0;
	const width = id => Number(widthOf(id)) || 0;
	let total = 0;
	for (const id of list) total += width(id);
	total += gap * Math.max(0, list.length - 1);
	if (total <= available) return [];
	let budget = available - moreWidth;
	for (const id of list) if (fixed.has(id)) budget -= width(id) + gap;
	const folded = [];
	let folding = false;
	for (const id of list) {
		if (fixed.has(id)) continue;
		const itemWidth = width(id);
		if (!folding && itemWidth + gap <= budget) budget -= itemWidth + gap;
		else { folding = true; folded.push(id); }
	}
	return folded;
}

// 手机上一行放不下所有快捷入口：固定最多 3 个，其余进 ⋮ 菜单。
// 上限与当前标题长短无关，所以不会出现「按钮随标题内容忽隐忽现」。
const TAVERN_HEADER_MOBILE_LIMIT = 3;
// 一格按钮的占宽：40px 按钮 + 2px 间距；标题行剩余宽度按它折算槽位。
const TAVERN_HEADER_MOBILE_SLOT = 42;

// 导出是独立下拉菜单，折进 ⋮ 里点不到，所以优先保留它。
function tavernHeaderMobileFold(ids, limit) {
	const list = Array.isArray(ids) ? ids : [];
	const max = Math.max(1, Number(limit) || TAVERN_HEADER_MOBILE_LIMIT);
	if (list.length <= max) return [];
	const keep = new Set();
	if (list.includes("header:export")) keep.add("header:export");
	for (const id of list) {
		if (keep.size >= max) break;
		keep.add(id);
	}
	return list.filter(id => !keep.has(id));
}

// 手机上一行能留几个快捷入口。**只做一次预算，不看当前渲染结果**：
//   槽位数 = 标题行内容宽 / 42
//   全部放得下（且 ≤ 上限 3）→ 全显示，不出现 ⋮
//   放不下：
//     - 需要独立 ⋮（reserveMore !== false）→ 留 slots-1 个图标，最后一个槽位给 ⋮
//     - 合并进 ⋯（reserveMore === false）  → 直接留 fits 个图标，不再为 ⋮ 多扣一格
// 「标题行内容宽」不随当前保留数量变化，所以不会收一个→标题变宽→又想放回。
function tavernHeaderMobileCapacity(itemCount, rowWidth, options) {
	const slot = Number(options && options.slot) > 0 ? Number(options.slot) : TAVERN_HEADER_MOBILE_SLOT;
	const limit = Number(options && options.limit) > 0 ? Number(options.limit) : TAVERN_HEADER_MOBILE_LIMIT;
	const reserveMore = !(options && options.reserveMore === false);
	const count = Math.max(0, Number(itemCount) || 0);
	const slots = Math.max(1, Math.floor(Math.max(0, Number(rowWidth) || 0) / slot));
	// 读数是「这一行放得下几个」，不随当前条目数缩水，便于夹具与排查。
	const fits = Math.min(limit, slots);
	if (count <= fits || !reserveMore) return fits;
	// 需要 ⋮：最后一个格位留给它。极端窄屏（约 320px）只剩 1 个位置时，
	// 优先给导出——它是独立下拉，折进 ⋮ 里点不到；其余条目都在 ⋮ 里可达。
	return Math.max(1, Math.min(limit, slots - 1));
}

// 标题行里「不归快捷入口」的固定开销，实测值（390px 视口）：
//   标题行两处间距 4 + 4、标题簇内间距 10、宿主动作组（目录开关 28 + 全屏 40）68、
//   角落按钮 40、标题至少留 16；标题行没有内边距（角落按钮在行内 flex 流里）。
// （手机方向 A「极简游玩」）：手机游玩会话（调试视图关闭）没有角落按钮，全屏收进 ⋯（动作组 68 → 28），
// 固定开销降到 58 = 4 + 10 + 28 + 16（角落按钮没了，标题行只剩一处间距；审计按两处估 62，390px 实测 58），
// 由 tavern.css 在 html.dsh-fork-phone-play 下给出；卡片模式与桌面仍是 142。
// CSS 变量 --dsh-tavern-header-fixed 是权威值，这里只是读不到时的同值后备。
const TAVERN_HEADER_MOBILE_CHROME = 142;
const TAVERN_HEADER_MOBILE_CHROME_PHONE_PLAY = 58;
function tavernHeaderMobileChrome(row) {
	const fallback = typeof document !== "undefined" && document.documentElement.classList.contains("dsh-fork-phone-play") ? TAVERN_HEADER_MOBILE_CHROME_PHONE_PLAY : TAVERN_HEADER_MOBILE_CHROME;
	if (!row) return fallback;
	const raw = window.getComputedStyle(row).getPropertyValue("--dsh-tavern-header-fixed");
	const value = Number.parseFloat(raw);
	return Number.isFinite(value) && value > 0 ? value : fallback;
}

// 手机判定：窄屏、触屏，或安卓壳注入的 frame 容器。
function tavernMobileHeader() {
	if (typeof window === "undefined") return false;
	const coarse = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
	const narrow = window.innerWidth <= 767;
	const frame = typeof document !== "undefined" && document.querySelector('[data-mobile-nav="frame"]');
	return narrow || coarse || Boolean(frame);
}
function useTavernMobileHeader() {
	const [mobile, setMobile] = React.useState(tavernMobileHeader);
	React.useEffect(function () {
		if (typeof window === "undefined" || !window.matchMedia) return undefined;
		const query = window.matchMedia(DSH_PHONE_MEDIA_QUERY);
		const onChange = function () { setMobile(tavernMobileHeader()); };
		if (query.addEventListener) query.addEventListener("change", onChange);
		else if (query.addListener) query.addListener(onChange);
		window.addEventListener("resize", onChange);
		onChange();
		return function () {
			if (query.removeEventListener) query.removeEventListener("change", onChange);
			else if (query.removeListener) query.removeListener(onChange);
			window.removeEventListener("resize", onChange);
		};
	}, []);
	return mobile;
}

// The catalog follows `sidebarRightTabs`: every guide entry becomes a page the
// top bar can show. Entries are rebuilt only when the registry changes, so the
// snapshot stays reference-stable for useSyncExternalStore.
function createTavernHeaderCatalog() {
	let registry = null, entries = [], attached = false;
	const listeners = new Set();
	function publish() {
		const source = registry && typeof registry.guide === "function" ? registry.guide() : [];
		entries = source.map(function (entry) {
			let label = "";
			try { label = String(entry.title() || ""); } catch (_) {}
			return { id: String(entry.kind || ""), label: label || String(entry.kind || ""), icon: entry.icon || null };
		}).filter(entry => entry.id);
		listeners.forEach(listener => listener());
	}
	function attach(next) {
		if (registry === next && attached) return function () {};
		registry = next;
		attached = true;
		const unsubscribe = next && typeof next.subscribe === "function" ? next.subscribe(publish) : null;
		publish();
		return function () {
			if (typeof unsubscribe === "function") unsubscribe();
			if (registry === next) { registry = null; attached = false; entries = []; listeners.forEach(listener => listener()); }
		};
	}
	return {
		attach: attach,
		subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
		snapshot() { return entries; }
	};
}
const tavernHeaderCatalog = createTavernHeaderCatalog();

function useTavernHeaderCatalog() {
	return React.useSyncExternalStore(tavernHeaderCatalog.subscribe, tavernHeaderCatalog.snapshot, tavernHeaderCatalog.snapshot);
}

function useTavernHeaderItems() {
	const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
	const value = preferences && preferences.headerItems;
	return value && Array.isArray(value.items) ? value : TAVERN_HEADER_DEFAULT;
}

// A pair of small landscapes for the two session shortcuts. The silhouettes inherit
// the button's ink so they also work on a dark surface.
function tavernStartLandscape(night) {
	const h = React.createElement;
	const pine = "M0 0l-3 9h1.6L-5 16h2.4L-7 24H7l-4.4-8H5L1.4 9H3Z";
	return h("svg", { className: "dsh-tavern-start-landscape", viewBox: "0 0 120 76", fill: "currentColor", "aria-hidden": true },
		night ? h("path", { opacity: .8, d: "M80 10a10 10 0 1 0 12 13A11 11 0 0 1 80 10M62 16l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM104 7l.8 2.2L107 10l-2.2.8L104 13l-.8-2.2L101 10l2.2-.8zM99 28h2v2h-2zM48 30h2v2h-2z" })
			: h("circle", { cx: 83, cy: 29, r: 13, opacity: .68 }),
		h("path", { opacity: .19, d: night ? "M0 69l37-19 14 2 22-19 9 7 5-1 14 9 19-12v40H0Z" : "M0 72l28-19 11 2 18-11 8 1 13-7 8 2 24-11 10 2v45H0Z" }),
		h("path", { opacity: .29, d: "M0 76l33-15 17-2 12-7 15-1 9-5 8 1 26-12v41Z" }),
		h("path", { opacity: .5, d: "M15 76l39-10 17-1 21-8 10-1 18-7v27Z" }),
		!night && h("path", { opacity: .85, fillRule: "evenodd", d: "M61 59l12-11 7 6v-5h3v8l3 2h-4v6l-17 3v-9ZM70 58v4h4v-4Z" }),
		h("g", { opacity: .82 },
			h("path", { d: "M46 76l20-4 24-6 30-8v18Z" }),
			(night ? [[80, 54, .6], [90, 40, 1.1], [100, 47, .75], [111, 25, 1.55], [120, 39, 1]] : [[91, 49, .75], [103, 32, 1.35], [115, 39, 1]]).map(([x, y, scale]) =>
				h("path", { key: x, transform: `translate(${x} ${y}) scale(${scale})`, d: pine }))));
}

function TavernStartCards(props) {
	if (typeof useTavernLocale === "function") useTavernLocale();
	const tr = typeof tavernTranslateText === "function" ? tavernTranslateText : (s => s);
	const { newTabOptions, onNewTab } = props;
	const h = React.createElement;
	const [query, setQuery] = React.useState("");
	const needle = query.trim().toLowerCase();
	const groups = tavernStartGroups(newTabOptions, props.pluginGroups);
	const searchLabel = globalThis.__dshTavernT?.("common.f0409080") ?? "搜索";
	const sections = groups.map(([title, options, layout], index) => {
		if (needle) options = options.filter(option => {
			const label = tr(option.label);
			return [title, label, tavernPhoneTabShortName(label)].some(text => text.toLowerCase().includes(needle));
		});
		if (!options.length) return null;
		const displayTitle = tr(title);
		return h("section", { key: index + ":" + title, "aria-label": displayTitle, "data-layout": layout },
			layout !== "session" && h("h3", null, displayTitle),
			h("div", { className: "dsh-tavern-start-grid" }, options.map(option => {
				const displayLabel = tr(option.label);
				const night = option.id === "dsh-tavern:conversation-settings";
				return h("button", { key: option.id, type: "button", className: "dsh-tavern-start-card", "data-start-label": displayLabel, "data-start-id": option.id, disabled: option.disabled === true, title: displayLabel, onClick: () => onNewTab(option.id) },
					(night || option.id === "dsh-tavern:status") && tavernStartLandscape(night),
					h("span", { className: "dsh-tavern-start-icon", "aria-hidden": true }, tavernStartIcon(option.id, option, 20)),
					h("span", { className: "dsh-tavern-start-label" }, displayLabel));
			})));
	}).filter(Boolean);
	return h("div", { className: "dsh-tavern-start" },
		h("label", { className: "dsh-tavern-start-find" },
			h("svg", { viewBox: "0 0 24 24", width: 18, height: 18, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", "aria-hidden": true },
				h("circle", { cx: 10.5, cy: 10.5, r: 7 }), h("path", { d: "M16 16l5 5" })),
			h("input", { className: "dsh-tavern-start-search", type: "search", placeholder: searchLabel, "aria-label": searchLabel, value: query, onChange: e => setQuery(e.target.value) })),
		sections.length ? sections : h("div", { className: "dsh-tavern-empty", role: "status" }, globalThis.__dshTavernT?.("sidebarStart.noMatches") ?? "没有匹配项"));
}

function registerTavernStartPage(ctx, slots) {
 ctx.inject(["sidebarRightTabs"], injected => {
  const registry = injected.get("sidebarRightTabs");
  injected.effect(() => tavernHeaderCatalog.attach(registry), "dsh-tavern: header item catalog");
  injected.effect(() => slots.inject("sidebar.right.tab.guide", () => slots.register({name:"sidebar.right.tab.guide",id:"dsh-tavern:start",priority:-1,select:()=>true}, function TavernStartPage(props) {
   const entries = useTavernHeaderCatalog();
   const {tab} = props.useTabInfo();
   useTavernUiExtensions();
   return React.createElement(TavernStartCards,{pluginGroups:tavernUiExtensions.startGroups(),newTabOptions:entries,onNewTab:id=>tab.actions.openTab(id,{replaceTab:true})});
  })), "dsh-tavern: native start page");
 });
}

// below 768px the host shows the right panel full screen, over the story. A phone page does not
// inherit a panel left expanded on the desktop, nor one that the session's restore expands on its own (a card status
// panel, a restored tab): for a few seconds after a session's panel first mounts on this page load at phone width,
// an expansion without a recent tap or key press is collapsed again. A window narrowed past that width without a reload
// folds an open panel the same way, and widening it again reopens it. Opening it yourself works as usual. While a
// full-screen panel is open, the existing DockKit strip sits below its content.
const TAVERN_PHONE_PANEL_QUERY = DSH_PHONE_MEDIA_QUERY, TAVERN_PHONE_DRAWER_QUERY = DSH_TABLET_MEDIA_QUERY, TAVERN_PHONE_PANEL_GUARD_MS = 5000, TAVERN_PHONE_PANEL_GESTURE_MS = 1500;
const TAVERN_PHONE_PANEL_SELF_BACK_MS = 1200, TAVERN_PHONE_LEFT_DRAWER_CLOSE_MS = 380;
const TAVERN_PHONE_SWIPE_LOCK_PX = 8, TAVERN_PHONE_SWIPE_DIST_RATIO = 0.16, TAVERN_PHONE_SWIPE_MIN_PX = 56;
const TAVERN_PHONE_SWIPE_VELOCITY = 0.45, TAVERN_PHONE_SWIPE_VEL_MIN_DX = 32, TAVERN_PHONE_SWIPE_COOLDOWN_MS = 350;
function tavernPanelSessionId(panel) {
 // ctx.sidebarRight.mounted: the store naming the Session the column draws (null while none is on screen).
 return panel.mounted.getSnapshot() || "";
}
function tavernFullscreenRightPanelEl(doc) {
 try { return doc && typeof doc.querySelector === "function" ? doc.querySelector('[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]') : null; } catch (_) { return null; }
}
function tavernSidebarCollapsed(frame) {
 if (!frame || typeof frame.hasAttribute !== "function") return true;
 if (!frame.hasAttribute("data-sidebar-collapsed")) return false;
 return typeof frame.getAttribute === "function" ? frame.getAttribute("data-sidebar-collapsed") !== "false" : true;
}
function tavernMobileLeftDrawerFrame(doc, view) {
 if (!doc || typeof doc.querySelector !== "function") return null;
 const mobileFrame = doc.querySelector('[data-mobile-nav="frame"]');
 if (mobileFrame) return mobileFrame;
 const drawerFrame = doc.querySelector('[data-slot="root"] > [class*="_frame"][data-sidebar-drawer]');
 if (drawerFrame) return drawerFrame;
 const narrow = Boolean(view && typeof view.matchMedia === "function" && view.matchMedia(TAVERN_PHONE_PANEL_QUERY).matches);
 if (narrow) return doc.querySelector('[data-slot="root"] > [class*="_frame"]');
 return null;
}
function tavernMobileLeftDrawerBackdropClosing(doc) {
 try {
  const backdrop = doc && typeof doc.querySelector === "function" ? doc.querySelector('[data-mobile-nav="backdrop"]') : null;
  return Boolean(backdrop && backdrop.style && backdrop.style.pointerEvents === "none");
 } catch (_) { return false; }
}
function tavernMobileLeftDrawerOpen(doc, view) {
 const frame = tavernMobileLeftDrawerFrame(doc, view);
 if (!frame || tavernSidebarCollapsed(frame)) return false;
 if (tavernMobileLeftDrawerBackdropClosing(doc)) return false;
 return true;
}
function tavernHasModalAboveLeftDrawer(doc) {
 if (!doc) return false;
 if (doc.body && doc.body.classList && doc.body.classList.contains("dsh-tavern-picker-open")) return true;
 if (typeof doc.querySelector === "function" && doc.querySelector("dialog[open]")) return true;
 if (typeof doc.querySelectorAll !== "function") return false;
 const modals = doc.querySelectorAll('[aria-modal="true"]');
 for (let i = 0; i < modals.length; i++) {
  const modal = modals[i];
  if (!modal) continue;
  if (typeof modal.getAttribute === "function" && modal.getAttribute("data-shortcut-modal") === "sidebar") continue;
  if (modal.style && modal.style.display === "none") continue;
  if (typeof modal.closest === "function" && modal.closest('[style*="display: none"], [style*="display:none"]')) continue;
  return true;
 }
 return false;
}
function tavernDispatchEscape(doc, view) {
 try {
  const Ctor = (view && view.KeyboardEvent) || (typeof KeyboardEvent === "function" ? KeyboardEvent : null);
  const target = (doc && doc.activeElement) || doc || view;
  if (!Ctor || !target || typeof target.dispatchEvent !== "function") return false;
  const event = new Ctor("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return true;
 } catch (_) { return false; }
}
function tavernCollapseMobileLeftDrawer(doc, view, toggleSidebar) {
 const frame = tavernMobileLeftDrawerFrame(doc, view);
 if (!frame || tavernSidebarCollapsed(frame)) return false;
 if (tavernMobileLeftDrawerBackdropClosing(doc)) return false;
 const backdrop = typeof doc.querySelector === "function" ? doc.querySelector('[data-mobile-nav="backdrop"]') : null;
 if (backdrop && typeof backdrop.click === "function") {
  try { backdrop.click(); } catch (_) {}
  if (tavernSidebarCollapsed(frame) || tavernMobileLeftDrawerBackdropClosing(doc)) return true;
 }
 if (typeof toggleSidebar === "function") {
  try { toggleSidebar(); return true; } catch (_) {}
 }
 const fallbackBtn = typeof doc.querySelector === "function" ? doc.querySelector('.dsh-tavern-side-collapse, [data-mobile-nav="toggle"]') : null;
 if (fallbackBtn && typeof fallbackBtn.click === "function") {
  try { fallbackBtn.click(); return true; } catch (_) {}
 }
 return false;
}
function tavernPhonePanelSwipeBlocked(target, boundary, view) {
 try {
  const sel = view && typeof view.getSelection === "function" ? view.getSelection() : null;
  if (sel && String(sel.toString() || "").length > 0) return true;
 } catch (_) {}
 for (let node = target; node && node !== boundary; node = node.parentElement) {
  if (node.nodeType !== 1) continue;
  const tag = String(node.tagName || "").toUpperCase();
  if (tag === "INPUT" && String(node.type || "").toLowerCase() === "range") return true;
  if (typeof node.getAttribute === "function") {
   if (node.getAttribute("role") === "slider" || node.hasAttribute("data-swipe-ignore") || node.hasAttribute("data-dockkit-strip-tabs")) return true;
  }
  if ((Number(node.scrollWidth) || 0) > (Number(node.clientWidth) || 0) + 2 && (Number(node.scrollLeft) || 0) > 1) {
   try {
    const ox = view && typeof view.getComputedStyle === "function" ? view.getComputedStyle(node).overflowX : "";
    if (ox === "auto" || ox === "scroll") return true;
   } catch (_) {}
  }
 }
 return false;
}
const tavernPhoneBackCoordinators = typeof WeakMap === "function" ? new WeakMap() : null;
function getTavernPhoneBackCoordinator(view) {
 if (!view || typeof view.addEventListener !== "function") return null;
 let coord = tavernPhoneBackCoordinators ? tavernPhoneBackCoordinators.get(view) : view.__dshTavernBackCoord;
 if (coord) return coord;
 const stack = [], guards = new Set();
 let selfBackPending = 0, selfBackTimer = 0, listening = false;
 function clearSelfBack() {
  selfBackPending = 0;
  if (selfBackTimer) { view.clearTimeout(selfBackTimer); selfBackTimer = 0; }
 }
 function selfBack(steps = 1) {
  if (!view.history || typeof view.history.back !== "function") return;
  for (let i = 0; i < steps; i++) {
   selfBackPending += 1;
   if (selfBackTimer) view.clearTimeout(selfBackTimer);
   selfBackTimer = view.setTimeout(clearSelfBack, TAVERN_PHONE_PANEL_SELF_BACK_MS);
   try { view.history.back(); }
   catch (_) {
    selfBackPending = Math.max(0, selfBackPending - 1);
    if (!selfBackPending) clearSelfBack();
   }
  }
 }
 function drainInactiveTop() {
  let popCount = 0;
  while (stack.length > 0 && !stack[stack.length - 1].active) {
   stack.pop();
   popCount += 1;
  }
  if (popCount > 0) selfBack(popCount);
 }
 function onPopState(event) {
  if (selfBackPending > 0) {
   selfBackPending -= 1;
   if (selfBackPending === 0 && selfBackTimer) { view.clearTimeout(selfBackTimer); selfBackTimer = 0; }
   if (event && typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
   return;
  }
  while (stack.length > 0 && !stack[stack.length - 1].active) stack.pop();
  if (stack.length === 0) return;
  const top = stack.pop();
  top.onPop(event);
  drainInactiveTop();
 }
 function ensureListening() {
  if (listening) return;
  listening = true;
  view.addEventListener("popstate", onPopState, true);
 }
 function maybeStopListening() {
  if (guards.size > 0 || !listening) return;
  listening = false;
  view.removeEventListener("popstate", onPopState, true);
  clearSelfBack();
 }
 function handleFallbackBack() {
  for (let i = stack.length - 1; i >= 0; i--) {
   const entry = stack[i];
   if (!entry.active) continue;
   if (entry.tryFallbackClose()) return true;
  }
  for (const guard of [...guards].reverse()) {
   if (guard.tryFallbackClose()) return true;
  }
  return false;
 }
 coord = {
  stack,
  guards,
  push(entry) {
   ensureListening();
   stack.push(entry);
  },
  release(entry) {
   entry.active = false;
   drainInactiveTop();
  },
  dropWithoutHistoryBack(entry) {
   entry.active = false;
   const idx = stack.indexOf(entry);
   if (idx >= 0) stack.splice(idx, 1);
  },
  register(guard) {
   guards.add(guard);
   ensureListening();
   try { view.__dshTavernHandleBack = handleFallbackBack; } catch (_) {}
  },
  unregister(guard) {
   guards.delete(guard);
   maybeStopListening();
   if (guards.size === 0) {
    try { if (view.__dshTavernHandleBack === handleFallbackBack) delete view.__dshTavernHandleBack; } catch (_) {}
   }
  },
 };
 if (tavernPhoneBackCoordinators) tavernPhoneBackCoordinators.set(view, coord);
 else view.__dshTavernBackCoord = coord;
 return coord;
}
function createTavernPhonePanelBackGuard(options) {
 const view = options.view, doc = options.doc, isOpen = options.isOpen, collapse = options.collapse;
 const stateKey = typeof options.stateKey === "string" && options.stateKey ? options.stateKey : "dshTavernRightPanel";
 const shouldSkipArm = typeof options.shouldSkipArm === "function" ? options.shouldSkipArm : () => false;
 const isPickerOpen = () => Boolean(doc && doc.body && doc.body.classList && doc.body.classList.contains("dsh-tavern-picker-open"));
 const shouldIgnorePop = typeof options.shouldIgnorePop === "function" ? options.shouldIgnorePop : isPickerOpen;
 const shouldBlockArm = typeof options.shouldBlockArm === "function" ? options.shouldBlockArm : isPickerOpen;
 const onBlockedPop = typeof options.onBlockedPop === "function" ? options.onBlockedPop : null;
 const coord = getTavernPhoneBackCoordinator(view);
 let entry = null, disposed = false;
 function tryFallbackClose() {
  if (disposed || !isOpen()) return false;
  if (shouldIgnorePop()) {
   return Boolean(onBlockedPop && onBlockedPop(true));
  }
  if (entry && coord) {
   const current = entry;
   entry = null;
   coord.dropWithoutHistoryBack(current);
  }
  return collapse() !== false;
 }
 function sync() {
  if (disposed || !coord) return;
  const open = Boolean(isOpen());
  if (open) {
   if (entry || shouldBlockArm() || shouldSkipArm()) return;
   if (!view.history || typeof view.history.pushState !== "function") return;
   const nextEntry = {
    active: true,
    onPop() {
     if (entry === nextEntry) entry = null;
     if (disposed) return;
     if (shouldIgnorePop()) {
      if (onBlockedPop) onBlockedPop(false);
      return;
     }
     if (isOpen()) collapse();
    },
    tryFallbackClose,
   };
   entry = nextEntry;
   try {
    view.history.pushState({ [stateKey]: true }, "");
    coord.push(nextEntry);
   } catch (_) {
    entry = null;
   }
   return;
  }
  if (entry) {
   const current = entry;
   entry = null;
   coord.release(current);
  }
 }
 const guardRef = { tryFallbackClose };
 if (coord) coord.register(guardRef);
 return {
  sync,
  isArmed: () => Boolean(entry && entry.active),
  dispose() {
   disposed = true;
   if (entry && coord) {
    const current = entry;
    entry = null;
    coord.release(current);
   }
   if (coord) coord.unregister(guardRef);
  }
 };
}
function installTavernPhonePanelSwipe(options) {
 const view = options.view, doc = options.doc, narrow = options.narrow, isOpen = options.isOpen, collapse = options.collapse;
 if (!doc || typeof doc.addEventListener !== "function") return () => {};
 let track = null, lastCloseAt = -Infinity;
 const reducedMotion = () => {
  try {
   if (doc && doc.documentElement && doc.documentElement.getAttribute("data-dsh-motion") === "reduced") return true;
   return typeof dshReducedMotion === "function" ? dshReducedMotion() : false;
  } catch (_) { return false; }
 };
 function clearDragStyle(el) {
  if (!el || !el.style) return;
  el.style.transform = "";
  el.style.transition = "";
 }
 function reset() {
  if (track) clearDragStyle(track.panelEl);
  track = null;
 }
 function onPointerDown(event) {
  if (!event || !narrow.matches) return;
  if (event.pointerType !== "touch" || event.isPrimary === false) return;
  // dsh-web-mobile 自带右栏右滑关闭手势，存在时不重复接管，避免双触发。
  if (typeof doc.querySelector === "function" && doc.querySelector('[data-mobile-nav="frame"]')) return;
  if (Date.now() - lastCloseAt < TAVERN_PHONE_SWIPE_COOLDOWN_MS) return;
  if (doc.body && doc.body.classList && doc.body.classList.contains("dsh-tavern-picker-open")) return;
  const panelEl = tavernFullscreenRightPanelEl(doc);
  if (!panelEl || !isOpen()) return;
  if (typeof panelEl.contains === "function" && event.target && !panelEl.contains(event.target)) return;
  if (tavernPhonePanelSwipeBlocked(event.target, panelEl, view)) return;
  const now = Number(event.timeStamp) || Date.now();
  track = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastTime: now, velX: 0, locked: false, panelEl };
 }
 function onPointerMove(event) {
  if (!track || !event || event.pointerId !== track.pointerId) return;
  const dx = event.clientX - track.startX, dy = event.clientY - track.startY;
  if (!track.locked) {
   if (Math.hypot(dx, dy) < TAVERN_PHONE_SWIPE_LOCK_PX) return;
   if (dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2) track.locked = true;
   else { reset(); return; }
  }
  const now = Number(event.timeStamp) || Date.now(), dt = now - track.lastTime;
  if (dt > 0) track.velX = (event.clientX - track.lastX) / dt;
  track.lastX = event.clientX; track.lastTime = now;
  if (!reducedMotion() && track.panelEl && track.panelEl.style) {
   track.panelEl.style.transition = "none";
   track.panelEl.style.transform = `translate3d(${Math.max(0, Math.round(dx))}px, 0, 0)`;
  }
 }
 function onPointerEnd(event) {
  if (!track || !event || event.pointerId !== track.pointerId) return;
  const current = track;
  reset();
  if (event.type !== "pointerup" || !current.locked) return;
  const dx = event.clientX - current.startX;
  const viewportW = Number(view.innerWidth) || 390;
  const distOk = dx >= Math.max(TAVERN_PHONE_SWIPE_MIN_PX, viewportW * TAVERN_PHONE_SWIPE_DIST_RATIO);
  const velOk = dx >= TAVERN_PHONE_SWIPE_VEL_MIN_DX && current.velX >= TAVERN_PHONE_SWIPE_VELOCITY;
  if ((distOk || velOk) && isOpen()) {
   lastCloseAt = Date.now();
   collapse();
  }
 }
 doc.addEventListener("pointerdown", onPointerDown, { passive: true });
 doc.addEventListener("pointermove", onPointerMove, { passive: true });
 doc.addEventListener("pointerup", onPointerEnd, { passive: true });
 doc.addEventListener("pointercancel", onPointerEnd, { passive: true });
 return () => {
  reset();
  doc.removeEventListener("pointerdown", onPointerDown);
  doc.removeEventListener("pointermove", onPointerMove);
  doc.removeEventListener("pointerup", onPointerEnd);
  doc.removeEventListener("pointercancel", onPointerEnd);
 };
}
function registerTavernPhoneLeftDrawer(ctx) {
 ctx.effect(() => {
  const view = window, doc = document;
  if (!view || !doc) return () => {};
  const narrow = typeof view.matchMedia === "function" ? view.matchMedia(TAVERN_PHONE_PANEL_QUERY) : null;
  const tablet = typeof view.matchMedia === "function" ? view.matchMedia(TAVERN_PHONE_DRAWER_QUERY) : null;
  let disposed = false, closingUntil = 0, observedFrame = null, observedRoot = null;
  const resyncTimers = new Set();
  function scheduleResync(delayMs) {
   if (disposed || typeof view.setTimeout !== "function") return;
   const id = view.setTimeout(() => {
    resyncTimers.delete(id);
    if (disposed) return;
    rebindFrameObserver();
    backGuard.sync();
   }, delayMs);
   resyncTimers.add(id);
  }
  const isOpen = () => {
   const frame = tavernMobileLeftDrawerFrame(doc, view);
   if (!frame || tavernSidebarCollapsed(frame)) { closingUntil = 0; return false; }
   if (Date.now() < closingUntil || tavernMobileLeftDrawerBackdropClosing(doc)) return false;
   return true;
  };
  const collapse = () => {
   const ok = tavernCollapseMobileLeftDrawer(doc, view, () => { ctx.layout?.toggleSidebar?.(); });
   if (ok) closingUntil = Date.now() + TAVERN_PHONE_LEFT_DRAWER_CLOSE_MS;
   return ok;
  };
  const hasModalAbove = () => tavernHasModalAboveLeftDrawer(doc);
  const onBlockedPop = fromFallback => {
   // 左侧栏之上盖着设置弹窗等模态层时，先尝试把上层弹窗关掉，保留左侧栏并在关闭后重新武装返回键。
   const openDialog = typeof doc.querySelector === "function" ? doc.querySelector("dialog[open]") : null;
   let handled = false;
   if (openDialog) {
    // 确认框/密码框在 popstate 时会自行关闭；兜底路径（无 popstate）时主动关闭。
    if (fromFallback && typeof openDialog.close === "function") {
     try { openDialog.close(); } catch (_) {}
    }
    handled = true;
   } else {
    handled = tavernDispatchEscape(doc, view);
   }
   scheduleResync(80);
   scheduleResync(300);
   return handled;
  };
  const backGuard = createTavernPhonePanelBackGuard({
   view,
   doc,
   stateKey: "dshTavernLeftDrawer",
   isOpen,
   collapse,
   shouldBlockArm: hasModalAbove,
   shouldIgnorePop: hasModalAbove,
   onBlockedPop,
  });
  const frameObserver = typeof view.MutationObserver === "function" ? new view.MutationObserver(() => { backGuard.sync(); }) : null;
  const rootObserver = typeof view.MutationObserver === "function" ? new view.MutationObserver(() => { rebindFrameObserver(); backGuard.sync(); }) : null;
  const bodyObserver = typeof view.MutationObserver === "function" && doc.body ? new view.MutationObserver(() => { rebindFrameObserver(); backGuard.sync(); }) : null;
  bodyObserver?.observe(doc.body, { childList: true, attributes: true, attributeFilter: ["class"] });
  function rebindFrameObserver() {
   if (disposed) return;
   if (rootObserver) {
    const nextRoot = doc.querySelector('[data-slot="root"]');
    if (nextRoot !== observedRoot) {
     rootObserver.disconnect();
     observedRoot = nextRoot;
     if (observedRoot) rootObserver.observe(observedRoot, { childList: true });
    }
   }
   if (!frameObserver) return;
   const nextFrame = doc.querySelector('[data-mobile-nav="frame"]') || doc.querySelector('[data-slot="root"] > [class*="_frame"]');
   if (nextFrame === observedFrame && observedFrame && observedFrame.isConnected) return;
   frameObserver.disconnect();
   observedFrame = nextFrame;
   if (observedFrame) frameObserver.observe(observedFrame, { attributes: true, attributeFilter: ["data-sidebar-collapsed", "data-mobile-nav", "data-sidebar-drawer"] });
  }
  const syncSoon = () => {
   if (disposed) return;
   rebindFrameObserver();
   queueMicrotask(() => { if (!disposed) { rebindFrameObserver(); backGuard.sync(); } });
  };
  const onQueryChange = () => { rebindFrameObserver(); backGuard.sync(); };
  view.addEventListener("pointerdown", syncSoon, true);
  view.addEventListener("keydown", syncSoon, true);
  view.addEventListener("load", onQueryChange);
  if (narrow?.addEventListener) narrow.addEventListener("change", onQueryChange);
  else if (narrow?.addListener) narrow.addListener(onQueryChange);
  if (tablet?.addEventListener) tablet.addEventListener("change", onQueryChange);
  else if (tablet?.addListener) tablet.addListener(onQueryChange);
  rebindFrameObserver();
  backGuard.sync();
  return () => {
   disposed = true;
   for (const id of resyncTimers) view.clearTimeout(id);
   resyncTimers.clear();
   backGuard.dispose();
   frameObserver?.disconnect();
   rootObserver?.disconnect();
   bodyObserver?.disconnect();
   observedFrame = null;
   observedRoot = null;
   view.removeEventListener("pointerdown", syncSoon, true);
   view.removeEventListener("keydown", syncSoon, true);
   view.removeEventListener("load", onQueryChange);
   if (narrow?.removeEventListener) narrow.removeEventListener("change", onQueryChange);
   else if (narrow?.removeListener) narrow.removeListener(onQueryChange);
   if (tablet?.removeEventListener) tablet.removeEventListener("change", onQueryChange);
   else if (tablet?.removeListener) tablet.removeListener(onQueryChange);
  };
 }, "dsh-tavern: phone left drawer back");
}
const TAVERN_TAB_OVERFLOW_THRESHOLD_PX = 2;
const TAVERN_PHONE_TAB_NAMES = new Map(Object.entries({
 "酒馆状态": "状态", "本局设置": "设置", "本局对话设置": "设置", "人物卡库": "卡库", "世界书库": "书库",
 "人设管理": "人设", "改卡记忆": "记忆", "正则库": "正则", "剧本库": "剧本", "剧情罗盘": "罗盘",
 "命运之骰": "骰子", "插图画廊": "画廊", "插图生成": "生图", "插图修图": "修图", "剧情配图": "配图",
 "侧边导演": "导演", "舞台素材": "素材", "舞台设置": "舞台", "舞台引擎": "引擎", "游戏地图": "地图", "导出与导入": "导入导出",
}));
function tavernPhoneTabShortName(title) {
 const text = String(title || "").trim();
 return TAVERN_PHONE_TAB_NAMES.get(text) || Array.from(text).slice(0, /[一-鿿]/u.test(text) ? 3 : 5).join("");
}
// Keep names distinct even for plugins sharing an icon and a common prefix.
function tavernPhoneTabLabels(infos) {
 const names = infos.map(info => tavernPhoneTabShortName(info.title));
 const used = new Set();
 return infos.map(({ title, active }, i) => {
  let name = names[i];
  if (names.indexOf(name) !== names.lastIndexOf(name)) {
   name = Array.from(title).slice(-3).join("");
   if (used.has(name) || names.includes(name) && names[i] !== name) name = title;
  }
  if (used.has(name)) name = names[i] + " " + (i + 1);
  used.add(name);
  return active ? title : name;
 });
}
function collectVisibleTabText(node, parts) {
 if (!node) return;
 if (node.nodeType === 3) {
  const t = String(node.textContent || "").trim();
  if (t) parts.push(t);
  return;
 }
 if (node.nodeType !== 1) return;
 if (typeof node.getAttribute === "function" && node.getAttribute("aria-hidden") === "true") return;
 const children = node.childNodes || [];
 for (let i = 0; i < children.length; i++) collectVisibleTabText(children[i], parts);
}
function readTavernDockTabInfo(tab) {
 if (!tab || typeof tab.querySelector !== "function") return null;
 const titleHost = tab.querySelector("[data-dockkit-tab-title]");
 let title = "";
 if (titleHost) {
  const parts = [];
  collectVisibleTabText(titleHost, parts);
  title = parts.join(" ").trim() || String(titleHost.textContent || "").trim();
 }
 if (!title) title = String((typeof tab.getAttribute === "function" && tab.getAttribute("aria-label")) || tab.textContent || "").trim() || (globalThis.__dshTavernT?.("sidebarStart.mobileTabsTitle") ?? "标签页");
 const statusIcon = tab.querySelector(".fork-status-tab-icon[data-state]");
 const rawState = statusIcon && typeof statusIcon.getAttribute === "function" ? String(statusIcon.getAttribute("data-state") || "") : "";
 const state = rawState === "error" || rawState === "running" ? rawState : "";
 const closeBtn = tab.querySelector("[data-dockkit-tab-close]");
 const closable = Boolean(closeBtn && !closeBtn.disabled);
 return {
  tab,
  title,
  active: typeof tab.getAttribute === "function" && tab.getAttribute("aria-selected") === "true",
  state,
  closable,
  closeBtn: closable ? closeBtn : null,
 };
}
function syncTavernStripFade(stripTabs) {
 if (!stripTabs || typeof stripTabs.setAttribute !== "function" || typeof stripTabs.removeAttribute !== "function") return false;
 const scrollW = Number(stripTabs.scrollWidth) || 0;
 const clientW = Number(stripTabs.clientWidth) || 0;
 const scrollL = Number(stripTabs.scrollLeft) || 0;
 const overflow = scrollW - clientW > TAVERN_TAB_OVERFLOW_THRESHOLD_PX;
 const fadeLeft = overflow && scrollL > TAVERN_TAB_OVERFLOW_THRESHOLD_PX;
 const fadeRight = overflow && (scrollL + clientW) < (scrollW - TAVERN_TAB_OVERFLOW_THRESHOLD_PX);
 const hasLeft = typeof stripTabs.hasAttribute === "function" && stripTabs.hasAttribute("data-tv-fade-left");
 const hasRight = typeof stripTabs.hasAttribute === "function" && stripTabs.hasAttribute("data-tv-fade-right");
 if (fadeLeft && !hasLeft) stripTabs.setAttribute("data-tv-fade-left", "");
 else if (!fadeLeft && hasLeft) stripTabs.removeAttribute("data-tv-fade-left");
 if (fadeRight && !hasRight) stripTabs.setAttribute("data-tv-fade-right", "");
 else if (!fadeRight && hasRight) stripTabs.removeAttribute("data-tv-fade-right");
 return overflow;
}
function isOpaqueDockTabColor(color) {
 const raw = String(color || "").trim().toLowerCase();
 if (!raw || raw === "transparent" || raw === "none") return false;
 const rgba = /^rgba?\(([^)]+)\)$/.exec(raw);
 if (!rgba) return true;
 const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
 if (parts.length >= 4) {
  const alpha = parseFloat(parts[3]);
  return Number.isFinite(alpha) && alpha > 0.01;
 }
 return true;
}
function installTavernPhoneTabStrip(options) {
 const view = options.view, doc = options.doc, narrow = options.narrow;
 if (!view || !doc || typeof doc.querySelectorAll !== "function") return () => {};
 let disposed = false, rafId = 0, syncTimer = 0, pendingAnimate = false;
 const stripStates = new Map(); // strip -> { tabsEl, switcherBtn, onScroll, resizeObserver, sliding }
 let openPopover = null; // { strip, backdrop, popover, listEl, titleEl, addBtn }
 const leavingNodes = new Set(); // { node, timer, onEnd }
 function isReducedMotion() {
  return Boolean(doc.documentElement && typeof doc.documentElement.getAttribute === "function" && doc.documentElement.getAttribute("data-dsh-motion") === "reduced");
 }
 function finishLeaving(entry) {
  if (!entry) return;
  leavingNodes.delete(entry);
  if (entry.timer) { try { view.clearTimeout(entry.timer); } catch (_) {} entry.timer = 0; }
  if (entry.onEnd && typeof entry.node.removeEventListener === "function") {
   try { entry.node.removeEventListener("animationend", entry.onEnd); } catch (_) {}
  }
  try { entry.node.remove(); } catch (_) {}
 }
 function flushLeaving() {
  for (const entry of [...leavingNodes]) finishLeaving(entry);
 }
 function removeWithExit(node) {
  if (!node) return;
  if (disposed || isReducedMotion() || typeof node.setAttribute !== "function") {
   try { node.remove(); } catch (_) {}
   return;
  }
  node.setAttribute("data-leaving", "true");
  const entry = { node, timer: 0, onEnd: null };
  entry.onEnd = event => {
   if (event && event.target !== node) return;
   finishLeaving(entry);
  };
  if (typeof node.addEventListener === "function") node.addEventListener("animationend", entry.onEnd);
  entry.timer = view.setTimeout(() => finishLeaving(entry), 150);
  leavingNodes.add(entry);
 }
 const tTabsTitle = () => globalThis.__dshTavernT?.("sidebarStart.mobileTabsTitle") ?? "标签页";
 const tTabsAria = count => globalThis.__dshTavernT ? globalThis.__dshTavernT("sidebarStart.mobileTabsAria", { p0: count }) : `已打开 ${count} 个标签页`;
 const tStart = () => globalThis.__dshTavernT?.("common.79cc871c") ?? "开始";
 const tSearch = () => globalThis.__dshTavernT?.("common.f0409080") ?? "搜索";
 const tCloseTab = () => globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭";
 const backGuard = createTavernPhonePanelBackGuard({
  view,
  doc,
  stateKey: "dshTavernTabPopover",
  isOpen: () => Boolean(openPopover),
  collapse: () => { closePopover(false); },
  shouldBlockArm: () => false,
  shouldIgnorePop: () => false,
 });
 function isNarrow() {
  return Boolean(narrow && narrow.matches);
 }
 function createCloseSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", "M3 3L9 9M9 3L3 9");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);
  return svg;
 }
 function closePopover(restoreFocus = false) {
  if (!openPopover) return;
  const { strip, backdrop, popover } = openPopover;
  openPopover = null;
  if (typeof backdrop.removeAttribute === "function") backdrop.removeAttribute("data-dsh-mobile-tab-backdrop");
  if (typeof popover.removeAttribute === "function") {
   popover.removeAttribute("data-dsh-mobile-tab-popover");
   popover.removeAttribute("role");
   popover.removeAttribute("aria-modal");
  }
  if (backdrop.style) backdrop.style.pointerEvents = "none";
  if (popover.style) popover.style.pointerEvents = "none";
  removeWithExit(backdrop);
  removeWithExit(popover);
  const st = stripStates.get(strip);
  if (st && st.switcherBtn) {
   st.switcherBtn.setAttribute("aria-expanded", "false");
   if (restoreFocus && typeof st.switcherBtn.focus === "function") {
    try { st.switcherBtn.focus(); } catch (_) {}
   }
  }
  backGuard.sync();
 }
 // The host may already have a Start tab, in which case it omits its + button.
 function startTarget(strip) {
  const guide = Array.from(strip.querySelectorAll('[role="tab"]')).find(tab =>
   tab.hasAttribute("data-dockkit-tab-quiet") || [tStart(), "开始", "Start"].includes(readTavernDockTabInfo(tab).title));
  return guide || strip.querySelector("[data-dockkit-add-tab]");
 }
 function openStart(strip, search) {
  const target = startTarget(strip);
  const panel = strip.closest("[data-sidebar-right-panel]");
  closePopover(false);
  if (!target || !panel) return;
  target.click();
  if (!search) return;
  // DockKit may replace the first guide node while restoring its pane.
  const deadline = Date.now() + 1200;
  let lastInput = null;
  function focusSearch() {
   if (disposed || !panel.isConnected || !panel.hasAttribute("data-sidebar-right-open")) return;
   const input = Array.from(panel.querySelectorAll(".dsh-tavern-start-search")).find(el => el.getClientRects().length);
   if (input && input === lastInput) {
    input.focus();
    // 触屏守卫要求点到输入框才弹键盘。此时只把搜索框带回视野，避免 select 再次触发聚焦。
    if (doc.activeElement === input) input.select();
    else input.scrollIntoView({ block: "nearest" });
    return;
   }
   lastInput = input;
   if (Date.now() < deadline) view.requestAnimationFrame(focusSearch);
  }
  focusSearch();
 }
 function renderPopoverList() {
  if (!openPopover) return;
  const { strip, listEl, titleEl, addBtn, searchBtn } = openPopover;
  if (!strip.isConnected || !isNarrow()) { closePopover(false); return; }
  const rightPanel = typeof strip.closest === "function" ? strip.closest("[data-sidebar-right-panel]") : null;
  if (rightPanel && (!rightPanel.hasAttribute("data-sidebar-right-open") || rightPanel.getAttribute("data-sidebar-right-open") === "false")) {
   closePopover(false);
   return;
  }
  const tabsEl = strip.querySelector("[data-dockkit-strip-tabs]");
  const tabs = tabsEl ? Array.from(tabsEl.querySelectorAll('[role="tab"]')) : [];
  if (!tabs.length) { closePopover(false); return; }
  const heading = tTabsAria(tabs.length);
  if (titleEl.textContent !== heading) titleEl.textContent = heading;
  addBtn.hidden = searchBtn.hidden = !startTarget(strip);
  const infos = tabs.map(readTavernDockTabInfo);
  const previous = openPopover.infos;
  if (previous?.length === infos.length && infos.every((info, i) =>
   info.tab === previous[i].tab && info.title === previous[i].title && info.active === previous[i].active &&
   info.state === previous[i].state && info.closeBtn === previous[i].closeBtn)) return;
  openPopover.infos = infos;
  listEl.textContent = "";
  for (const info of infos) {
   const row = doc.createElement("div");
   row.className = "dsh-tavern-mobile-tab-item";
   row.setAttribute("role", "listitem");
   if (info.active) row.setAttribute("data-active", "true");
   const mainBtn = doc.createElement("button");
   mainBtn.type = "button";
   mainBtn.className = "dsh-tavern-mobile-tab-item-main";
   mainBtn.setAttribute("aria-current", info.active ? "page" : "false");
   if (info.state === "error" || info.state === "running") {
    const stateEl = doc.createElement("span");
    stateEl.className = "dsh-tavern-mobile-tab-item-state";
    stateEl.setAttribute("data-state", info.state);
    stateEl.setAttribute("aria-hidden", "true");
    if (info.state === "error") stateEl.textContent = "!";
    mainBtn.appendChild(stateEl);
   } else {
    const dot = doc.createElement("span");
    dot.className = "dsh-tavern-mobile-tab-item-dot";
    dot.setAttribute("aria-hidden", "true");
    mainBtn.appendChild(dot);
   }
   const labelEl = doc.createElement("span");
   labelEl.className = "dsh-tavern-mobile-tab-item-label";
   labelEl.textContent = info.title;
   mainBtn.appendChild(labelEl);
   mainBtn.addEventListener("click", () => {
    closePopover(false);
    try { info.tab.click(); } catch (_) {}
    try { info.tab.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); }
    catch (_) { try { info.tab.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) {} }
    scheduleSync();
   });
   row.appendChild(mainBtn);
   if (info.closable && info.closeBtn) {
    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "dsh-tavern-mobile-tab-item-close";
    closeBtn.setAttribute("aria-label", `${tCloseTab()} ${info.title}`);
    closeBtn.appendChild(createCloseSvg());
    closeBtn.addEventListener("click", event => {
     event.stopPropagation();
     try { info.closeBtn.click(); } catch (_) {}
     scheduleSync(true);
    });
    row.appendChild(closeBtn);
   }
   listEl.appendChild(row);
  }
 }
 function togglePopover(strip) {
  if (openPopover && openPopover.strip === strip) { closePopover(true); return; }
  closePopover(false);
  flushLeaving();
  if (!isNarrow() || !doc.body) return;
  const backdrop = doc.createElement("div");
  backdrop.className = "dsh-tavern-mobile-tab-backdrop";
  backdrop.setAttribute("data-dsh-mobile-tab-backdrop", "true");
  backdrop.setAttribute("data-swipe-ignore", "true");
  backdrop.addEventListener("click", () => closePopover(false));
  const popover = doc.createElement("div");
  popover.className = "dsh-tavern-mobile-tab-popover";
  popover.setAttribute("data-dsh-mobile-tab-popover", "true");
  popover.setAttribute("data-swipe-ignore", "true");
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-modal", "true");
  popover.setAttribute("aria-label", tTabsTitle());
  const head = doc.createElement("div");
  head.className = "dsh-tavern-mobile-tab-popover-head";
  const titleEl = doc.createElement("span");
  titleEl.className = "dsh-tavern-mobile-tab-popover-title";
  head.appendChild(titleEl);
  const actions = doc.createElement("div");
  actions.className = "dsh-tavern-mobile-tab-actions";
  function action(label, onClick) {
   const button = doc.createElement("button");
   button.type = "button";
   button.textContent = label;
   button.addEventListener("click", onClick);
   actions.appendChild(button);
   return button;
  }
  action(globalThis.__dshTavernT?.("common.5d581564") ?? "收起", () => closePopover(true));
  const searchBtn = action(tSearch(), () => openStart(strip, true));
  const addBtn = action(tStart(), () => openStart(strip, false));
  addBtn.className = "dsh-tavern-mobile-tab-popover-add";
  const listEl = doc.createElement("div");
  listEl.className = "dsh-tavern-mobile-tab-popover-list";
  listEl.setAttribute("role", "list");
  popover.appendChild(head);
  popover.appendChild(listEl);
  popover.appendChild(actions);
  doc.body.appendChild(backdrop);
  doc.body.appendChild(popover);
  openPopover = { strip, backdrop, popover, listEl, titleEl, addBtn, searchBtn };
  const st = stripStates.get(strip);
  if (st && st.switcherBtn) st.switcherBtn.setAttribute("aria-expanded", "true");
  renderPopoverList();
  const current = listEl.querySelector('[aria-current="page"]');
  if (current) current.scrollIntoView({ block: "nearest" });
  backGuard.sync();
 }
 function ensureSwitcherButton(strip, state) {
  if (state.switcherBtn && state.switcherBtn.parentElement === strip) return state.switcherBtn;
  const existing = strip.querySelector(":scope > [data-dsh-mobile-tab-switcher]");
  if (existing) { state.switcherBtn = existing; return existing; }
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.setAttribute("data-dsh-mobile-tab-switcher", "true");
  btn.setAttribute("data-swipe-ignore", "true");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.hidden = true;
  const countSpan = doc.createElement("span");
  countSpan.className = "dsh-tavern-mobile-tab-count";
  btn.appendChild(countSpan);
  btn.addEventListener("click", event => {
   event.stopPropagation();
   togglePopover(strip);
  });
  strip.appendChild(btn);
  state.switcherBtn = btn;
  return btn;
 }
 function cleanupStrip(strip, state) {
  if (openPopover && openPopover.strip === strip) closePopover(false);
  clearPhoneDock(strip, state);
  if (state.tabsEl && state.onScroll) state.tabsEl.removeEventListener("scroll", state.onScroll);
  if (state.resizeObserver) { try { state.resizeObserver.disconnect(); } catch (_) {} }
  if (state.sliding) { try { state.sliding.dispose(); } catch (_) {} state.sliding = null; }
  if (state.switcherBtn) { try { state.switcherBtn.remove(); } catch (_) {} }
  stripStates.delete(strip);
 }
 function createDockSliding(strip, tabsEl) {
  if (typeof attachDomSlidingIndicator !== "function") return null;
  return attachDomSlidingIndicator(tabsEl, {
   doc,
   view,
   selector: '[role="tab"][aria-selected="true"]',
   watchTheme: true,
   getKey: tab => tab.getAttribute("data-dockkit-tab") || readTavernDockTabInfo(tab)?.title || tab,
   resolveStyle(target, _container, win) {
    const cs = typeof win.getComputedStyle === "function" ? win.getComputedStyle(target) : null;
    const bg = cs ? String(cs.backgroundColor || "") : "";
    if (isOpaqueDockTabColor(bg)) {
     const radius = cs.borderRadius && cs.borderRadius !== "0px" ? cs.borderRadius : "8px";
     const shadow = cs.boxShadow && cs.boxShadow !== "none" ? cs.boxShadow : "";
     return { variant: "pill", bg, radius, shadow };
    }
    return { variant: "underline" };
   },
   measureTarget(target, container, win, resolvedVariant) {
    const cr = container.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    let x = tr.left - cr.left + (container.scrollLeft || 0) - (container.clientLeft || 0);
    const y = tr.top - cr.top + (container.scrollTop || 0) - (container.clientTop || 0);
    let w = tr.width;
    const h = tr.height;
    if (resolvedVariant === "underline" && typeof win.getComputedStyle === "function") {
     const cs = win.getComputedStyle(target);
     const padL = parseFloat(cs.paddingLeft) || 0;
     const padR = parseFloat(cs.paddingRight) || 0;
     if (w - padL - padR >= 12) {
      x += padL;
      w -= padL + padR;
     }
    }
    return { x, y, w, h };
   },
   onActiveChange() {
    if (typeof triggerTransientEnter !== "function") return;
    const pane = strip.closest ? strip.closest("[data-dockkit-pane]") : null;
    if (!pane) return;
    let bodyEl = null;
    for (let child = pane.firstElementChild; child; child = child.nextElementSibling) {
     if (child === strip || child.contains(strip) || child.hidden) continue;
     bodyEl = child;
     break;
    }
    if (bodyEl) triggerTransientEnter(bodyEl, "data-dsh-pane-enter", { doc, view });
   },
  });
 }
 function clearPhoneDock(strip, state) {
  strip.removeAttribute("data-dsh-phone-dock");
  for (const tab of strip.querySelectorAll("[data-dsh-tab-label]")) tab.removeAttribute("data-dsh-tab-label");
  state.stopPreview?.();
  state.stopPreview = null;
  state.active = null;
 }
 function installPreview(strip) {
  let timer, tip, origin, held;
  function clear() {
   view.clearTimeout(timer);
   tip?.remove();
   tip = origin = null;
  }
  function down(event) {
   clear();
   held = null;
   const tab = event.target.closest('[role="tab"]');
   if (!tab || event.target.closest("[data-dockkit-tab-close]") || event.button !== 0 || !event.isPrimary) return;
   origin = event;
   timer = view.setTimeout(() => {
    if (!tab.isConnected) return;
    held = tab;
    tip = doc.createElement("div");
    tip.className = "dsh-tavern-mobile-tab-preview";
    tip.textContent = readTavernDockTabInfo(tab).title;
    doc.body.appendChild(tip);
    const box = tab.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(view.innerWidth - tip.offsetWidth - 6, box.left + (box.width - tip.offsetWidth) / 2)) + "px";
    tip.style.top = Math.max(0, box.top - tip.offsetHeight - 6) + "px";
   }, 440);
  }
  function move(event) {
   if (origin && Math.hypot(event.clientX - origin.clientX, event.clientY - origin.clientY) > 9) clear();
  }
  function up() {
   view.clearTimeout(timer);
   origin = null;
   if (tip) timer = view.setTimeout(clear, 850);
  }
  function click(event) {
   if (held && held.contains(event.target) && event.detail) {
    event.preventDefault();
    event.stopPropagation();
    held = null;
   }
  }
  function context(event) {
   if (event.target.closest('[role="tab"]')) event.preventDefault();
  }
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: clear, pointerleave: up, contextmenu: context, click };
  for (const [name, fn] of Object.entries(handlers)) strip.addEventListener(name, fn, true);
  return () => {
   clear();
   for (const [name, fn] of Object.entries(handlers)) strip.removeEventListener(name, fn, true);
  };
 }
 function syncPhoneDock(strip, state, tabs) {
  if (!state.stopPreview) {
   strip.setAttribute("data-dsh-phone-dock", "");
   state.stopPreview = installPreview(strip);
  }
  const infos = tabs.map(readTavernDockTabInfo);
  const labels = tavernPhoneTabLabels(infos);
  const titles = new Set(infos.map(info => info.title));
  for (const [i, tab] of tabs.entries()) {
   if (tab.getAttribute("data-dsh-tab-label") !== labels[i]) tab.setAttribute("data-dsh-tab-label", labels[i]);
  }
  const pane = strip.closest("[data-dockkit-pane]") || strip.parentElement;
  for (const card of pane.querySelectorAll(".dsh-tavern-start-card[data-start-label]")) {
   card.toggleAttribute("data-tab-open", titles.has(card.getAttribute("data-start-label")));
  }
  const active = infos.find(info => info.active)?.tab;
  if (active && state.active !== active && state.tabsEl.clientWidth) {
   active.scrollIntoView({ inline: "nearest", block: "nearest" });
   state.active = active;
  }
 }
 function syncOneStrip(strip, allowAnimate) {
  const tabsEl = strip.querySelector("[data-dockkit-strip-tabs]");
  if (!tabsEl) return;
  let state = stripStates.get(strip);
  if (!state) {
   state = { tabsEl: null, switcherBtn: null, onScroll: null, resizeObserver: null, sliding: null };
   stripStates.set(strip, state);
  }
  if (state.tabsEl !== tabsEl) {
   if (state.tabsEl && state.onScroll) state.tabsEl.removeEventListener("scroll", state.onScroll);
   if (state.resizeObserver) { try { state.resizeObserver.disconnect(); } catch (_) {} state.resizeObserver = null; }
   if (state.sliding) { try { state.sliding.dispose(); } catch (_) {} state.sliding = null; }
   state.tabsEl = tabsEl;
   state.onScroll = () => { syncTavernStripFade(tabsEl); };
   tabsEl.addEventListener("scroll", state.onScroll, { passive: true });
   if (typeof view.ResizeObserver === "function") {
    state.resizeObserver = new view.ResizeObserver(() => { scheduleSync(false, false); });
    state.resizeObserver.observe(tabsEl);
    state.resizeObserver.observe(strip);
   }
   state.sliding = createDockSliding(strip, tabsEl);
  }
  const tabs = Array.from(tabsEl.querySelectorAll('[role="tab"]'));
  const mobile = isNarrow() && strip.closest("[data-sidebar-right-panel]");
  const shouldShow = mobile && tabs.length > 0;
  if (!mobile && state.stopPreview) clearPhoneDock(strip, state);
  if (shouldShow) {
   const btn = ensureSwitcherButton(strip, state);
   const countEl = btn.querySelector(".dsh-tavern-mobile-tab-count");
   const nextCount = String(tabs.length);
   if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount;
   const nextAria = tTabsAria(tabs.length);
   if (btn.getAttribute("aria-label") !== nextAria) btn.setAttribute("aria-label", nextAria);
   if (btn.hidden) btn.hidden = false;
  } else {
   if (state.switcherBtn && !state.switcherBtn.hidden) state.switcherBtn.hidden = true;
   if (!isNarrow() && state.switcherBtn) {
    try { state.switcherBtn.remove(); } catch (_) {}
    state.switcherBtn = null;
   }
   if (openPopover && openPopover.strip === strip) closePopover(false);
  }
  if (mobile) syncPhoneDock(strip, state, tabs);
  syncTavernStripFade(tabsEl);
  if (state.sliding) state.sliding.update(allowAnimate);
 }
 function syncAll() {
  const allowAnimate = pendingAnimate;
  pendingAnimate = false;
  rafId = 0;
  if (disposed) return;
  const connected = new Set(doc.querySelectorAll("[data-sidebar-right-panel] [data-dockkit-strip], [data-dsh-bottom-panel] [data-dockkit-strip]"));
  for (const [strip, state] of [...stripStates.entries()]) {
   if (!connected.has(strip) || !strip.isConnected) cleanupStrip(strip, state);
  }
  for (const strip of connected) syncOneStrip(strip, allowAnimate);
  if (openPopover) renderPopoverList();
 }
 function scheduleSync(delayed = false, allowAnimate = true) {
  if (disposed) return;
  if (allowAnimate) pendingAnimate = true;
  if (delayed) {
   if (syncTimer) view.clearTimeout(syncTimer);
   syncTimer = view.setTimeout(() => { syncTimer = 0; syncAll(); }, 40);
  }
  if (rafId) return;
  if (typeof view.requestAnimationFrame === "function") rafId = view.requestAnimationFrame(syncAll);
  else rafId = view.setTimeout(syncAll, 0);
 }
 function isIndicatorNode(node) {
  return Boolean(node && node.nodeType === 1 && typeof node.hasAttribute === "function" && node.hasAttribute("data-dsh-host-tab-indicator"));
 }
 function isOwnMutation(records) {
  for (let i = 0; i < records.length; i++) {
   const record = records[i];
   const target = record && record.target;
   if (!target || target.nodeType !== 1) return false;
   if (target.closest && target.closest("[data-dsh-mobile-tab-popover], [data-dsh-mobile-tab-backdrop], .dsh-tavern-mobile-tab-popover, .dsh-tavern-mobile-tab-backdrop, [data-dsh-mobile-tab-switcher], [data-dsh-host-tab-indicator]")) continue;
   if (record.type === "childList") {
    const touched = [...(record.addedNodes || []), ...(record.removedNodes || [])];
    if (touched.length > 0 && touched.every(node => isIndicatorNode(node) || (node && node.nodeType === 1 && node.matches && node.matches(".dsh-tavern-mobile-tab-popover, .dsh-tavern-mobile-tab-backdrop")))) continue;
   }
   return false;
  }
  return records.length > 0;
 }
 // 流式正文在 [data-chat-flow] 里逐帧插入节点；整个 body 的 childList 观察
 // 都会回调到这里。只有右侧栏、底部面板、dock 标签条和本模块自己的标签 UI 变化才需要重算。
 const tabUiSelector = "[data-sidebar-right-session], [data-sidebar-right-panel], [data-dsh-bottom-panel], [data-dockkit-strip], [data-dsh-mobile-tab-popover], [data-dsh-mobile-tab-backdrop], [data-dsh-mobile-tab-switcher]";
 const ignoreFlowSelector = "[data-chat-flow], [data-conversation-scroll]";
 function affectsTabUi(records) {
  if (stripStates.size > 0) {
   for (const strip of stripStates.keys()) {
    if (!strip.isConnected) return true;
   }
  }
  if (openPopover && !openPopover.strip.isConnected) return true;
  const checkedTargets = new Set();
  const ignoredTargets = new Set();
  for (let i = 0; i < records.length; i++) {
   const record = records[i];
   const target = record && record.target;
   if (!target || target.nodeType !== 1) continue;
   if (ignoredTargets.has(target)) continue;
   if (!checkedTargets.has(target)) {
    checkedTargets.add(target);
    if (target.closest && target.closest(tabUiSelector)) return true;
    if (target.closest && target.closest(ignoreFlowSelector)) {
     ignoredTargets.add(target);
     continue;
    }
   }
   const nodes = record.addedNodes;
   if (!nodes || !nodes.length) continue;
   for (let n = 0; n < nodes.length; n++) {
    const node = nodes[n];
    if (!node || node.nodeType !== 1) continue;
    if ((node.matches && node.matches(tabUiSelector)) || (node.querySelector && node.querySelector(tabUiSelector))) return true;
   }
  }
  return false;
 }
 const observer = typeof view.MutationObserver === "function" && doc.body
  ? new view.MutationObserver(records => { if (!isOwnMutation(records) && affectsTabUi(records)) scheduleSync(false, true); })
  : null;
 observer?.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "data-sidebar-right-open", "data-sidebar-right-panel", "data-state"] });
 const onKeyDown = event => {
  if (openPopover && event && event.key === "Escape") {
   event.preventDefault();
   event.stopPropagation();
   closePopover(true);
  }
 };
 const onResize = () => {
  if (openPopover && !isNarrow()) closePopover(false);
  scheduleSync(false, false);
 };
 view.addEventListener("keydown", onKeyDown, true);
 view.addEventListener("resize", onResize, { passive: true });
 if (narrow && narrow.addEventListener) narrow.addEventListener("change", onResize);
 else if (narrow && narrow.addListener) narrow.addListener(onResize);
 syncAll();
 return () => {
  disposed = true;
  if (rafId) {
   if (typeof view.cancelAnimationFrame === "function") view.cancelAnimationFrame(rafId);
   else view.clearTimeout(rafId);
   rafId = 0;
  }
  if (syncTimer) { view.clearTimeout(syncTimer); syncTimer = 0; }
  closePopover(false);
  flushLeaving();
  backGuard.dispose();
  observer?.disconnect();
  for (const [strip, state] of [...stripStates.entries()]) cleanupStrip(strip, state);
  view.removeEventListener("keydown", onKeyDown, true);
  view.removeEventListener("resize", onResize);
  if (narrow && narrow.removeEventListener) narrow.removeEventListener("change", onResize);
  else if (narrow && narrow.removeListener) narrow.removeListener(onResize);
 };
}
function registerTavernPhonePanel(ctx) {
 registerTavernPhoneLeftDrawer(ctx);
 ctx.inject(["sidebarRight"], injected => {
  const panel = injected.get("sidebarRight");
  injected.effect(() => {
   const view = window, narrow = view.matchMedia(TAVERN_PHONE_PANEL_QUERY), list = ctx.sessions && ctx.sessions.list;
   const guarded = new Map(); // sessionId → guard end (ms), set when its panel first mounts on this page load
   // foldedByNarrow: the panel was open on a wide window and folded when the window narrowed past the phone width.
   let timer = 0, deadline = 0, disposed = false, gestureAt = -Infinity, observedPanel = null, foldedByNarrow = false;
   const expanded = () => { try { return panel.isExpanded(); } catch (_) { return false; } };
   const isFullscreenOpen = () => Boolean(narrow.matches && expanded() && tavernFullscreenRightPanelEl(document));
   const collapse = () => { if (expanded()) { try { panel.toggleExpanded(); } catch (_) {} } };
   const inSilentGuard = () => {
    const current = list ? tavernMainSessionId(ctx.sessions) : "";
    const until = current ? guarded.get(current) : 0;
    return Boolean(until && Date.now() < until && Date.now() - gestureAt > TAVERN_PHONE_PANEL_GESTURE_MS);
   };
   const backGuard = createTavernPhonePanelBackGuard({ view, doc: document, isOpen: isFullscreenOpen, collapse, shouldSkipArm: inSilentGuard });
   const panelObserver = typeof view.MutationObserver === "function" ? new view.MutationObserver(() => { if (narrow.matches && expanded() && Date.now() - gestureAt <= TAVERN_PHONE_PANEL_GESTURE_MS) foldedByNarrow = false; backGuard.sync(); }) : null;
   const bodyObserver = typeof view.MutationObserver === "function" && document.body ? new view.MutationObserver(() => { backGuard.sync(); }) : null;
   bodyObserver?.observe(document.body, { attributes: true, attributeFilter: ["class"] });
   function rebindPanelObserver() {
    if (disposed || !panelObserver) return;
    if (observedPanel && observedPanel.isConnected) return;
    panelObserver.disconnect();
    observedPanel = document.querySelector("[data-sidebar-right-panel]");
    if (observedPanel) panelObserver.observe(observedPanel, { attributes: true, attributeFilter: ["data-sidebar-right-open", "data-sidebar-right-panel"] });
   }
   const gesture = () => {
    gestureAt = Date.now();
    rebindPanelObserver();
    queueMicrotask(() => { rebindPanelObserver(); backGuard.sync(); });
   };
   function tick() {
    timer = 0;
    if (disposed || !list) return;
    rebindPanelObserver();
    const current = tavernMainSessionId(ctx.sessions), now = Date.now();
    if (!current) { if (now < deadline) timer = view.setTimeout(tick, 150); return; }
    if (!guarded.has(current)) {
     if (!narrow.matches) { guarded.set(current, 0); backGuard.sync(); return; }
     // The seat binds the session's surface (restored from storage) shortly after the session is selected.
     if (tavernPanelSessionId(panel) !== current) { if (now < deadline) timer = view.setTimeout(tick, 100); return; }
     guarded.set(current, now + TAVERN_PHONE_PANEL_GUARD_MS);
    }
    const until = guarded.get(current);
    if (now >= until || tavernPanelSessionId(panel) !== current) { backGuard.sync(); return; }
    if (narrow.matches && expanded() && now - gestureAt > TAVERN_PHONE_PANEL_GESTURE_MS) { try { panel.toggleExpanded(); } catch (_) {} }
    backGuard.sync();
    timer = view.setTimeout(tick, 150);
   }
   function schedule() {
    if (disposed) return;
    rebindPanelObserver();
    deadline = Date.now() + 8000;
    if (!timer) timer = view.setTimeout(tick, 0);
   }
   // Narrowing a window past the phone width folds a panel left open on the wide layout, as loading at that width does;
   // widening it again reopens the panel unless the player opened it on the narrow layout meanwhile.
   const onNarrowChange = () => {
    rebindPanelObserver();
    if (narrow.matches && expanded()) { foldedByNarrow = true; collapse(); }
    else if (!narrow.matches && foldedByNarrow) { foldedByNarrow = false; if (!expanded()) { try { panel.toggleExpanded(); } catch (_) {} } }
    backGuard.sync();
   };
   const stopList = list ? list.subscribe(schedule) : null;
   view.addEventListener("pointerdown", gesture, true);
   view.addEventListener("keydown", gesture, true);
   if (narrow.addEventListener) narrow.addEventListener("change", onNarrowChange);
   else if (narrow.addListener) narrow.addListener(onNarrowChange);
   schedule();
   const stopSwipe = installTavernPhonePanelSwipe({ view, doc: document, narrow, isOpen: isFullscreenOpen, collapse });
   const stopTabStrip = installTavernPhoneTabStrip({ view, doc: document, narrow });
   const stopBottom = tavernPhoneBottomGuard(ctx, view, () => gestureAt);
   return () => {
    disposed = true; if (timer) view.clearTimeout(timer);
    stopList?.(); stopSwipe(); stopTabStrip(); stopBottom(); backGuard.dispose();
    panelObserver?.disconnect(); bodyObserver?.disconnect(); observedPanel = null;
    view.removeEventListener("pointerdown", gesture, true); view.removeEventListener("keydown", gesture, true);
    if (narrow.removeEventListener) narrow.removeEventListener("change", onNarrowChange);
    else if (narrow.removeListener) narrow.removeListener(onNarrowChange);
   };
  }, "dsh-tavern: phone right panel");
 });
}
// the inherited bottom workbench (dsh-better-sidebar's bottom panel, e.g. a 舞台设置 tab left
// there on the desktop) starts collapsed on a phone (≤720px): when a session's sidebar state first loads on this page
// load, and for a few seconds after, an open bottom panel without a recent tap or key press is collapsed through the
// panel's own collapse button (the sidebar store has no other write face). Opening a tab into it, or the ⋯ menu's
// 「底部面板」 (tavernBottomPanel), opens it as usual. Its persisted state follows the host (collapsing is saved).
const TAVERN_PHONE_BOTTOM_QUERY = DSH_PHONE_MEDIA_QUERY;
const tavernBottomPanel = {
 open: sidebar => { try { return sidebar?.getSnapshot()?.state?.bottomOpen === true; } catch (_) { return false; } },
 tabs: sidebar => { try { const root = sidebar?.getSnapshot()?.state?.bottomSplits; const walk = node => !node ? 0 : node.kind === "leaf" ? node.tabs.length : (node.children || []).reduce((n, child) => n + walk(child), 0); return walk(root); } catch (_) { return 0; } },
 toggle() { const close = document.querySelector("[data-dsh-bottom-panel] > button"); if (close) close.click(); return !!close; }
};
function tavernPhoneBottomGuard(ctx, view, gestureAt) {
 const sidebar = ctx.betterSidebar, list = ctx.sessions && ctx.sessions.list;
 if (!sidebar || typeof sidebar.subscribeState !== "function" || !list) return () => {};
 const narrow = view.matchMedia(TAVERN_PHONE_BOTTOM_QUERY), guarded = new Map();
 let timer = 0, disposed = false;
 function check() {
  if (timer) view.clearTimeout(timer);
  timer = 0;
  if (disposed) return;
  const current = tavernMainSessionId(ctx.sessions), snapshot = sidebar.getSnapshot(), now = Date.now();
  if (!current || !snapshot || snapshot.sessionId !== current || !snapshot.state) return;
  if (!guarded.has(current)) guarded.set(current, narrow.matches ? now + TAVERN_PHONE_PANEL_GUARD_MS : 0);
  if (now >= guarded.get(current)) return;
  // Before the panel host mounts there is no collapse button yet: look again shortly.
  if (narrow.matches && tavernBottomPanel.open(sidebar) && now - gestureAt() > TAVERN_PHONE_PANEL_GESTURE_MS && !tavernBottomPanel.toggle()) timer = view.setTimeout(check, 50);
  else timer = view.setTimeout(check, 150);
 }
 // A state change is checked right after the store's notification (a microtask, before the next paint).
 const wake = () => { if (!disposed) queueMicrotask(check); };
 const stops = [sidebar.subscribeState(wake), list.subscribe(wake)];
 check();
 return () => { disposed = true; if (timer) view.clearTimeout(timer); stops.forEach(stop => stop()); };
}
