// The top bar, the start page and the settings list share one catalog of
// right-sidebar pages, so a page offered in settings is the one the start page opens.
// by default the top bar has no 酒馆状态 button (the status tab stays in the right sidebar);
// only 导出 (the fork's ⋯ menu). The owner can add pages, 酒馆状态 included, in 顶栏设置. Same default as DEFAULT_HEADER_ITEMS.
const TAVERN_HEADER_DEFAULT = Object.freeze({ display: "icon-text", items: Object.freeze(["header:export"]) });
const TAVERN_HEADER_NOT_FOLDED = Object.freeze(["dsh-tavern:status", "header:export"]);

const TAVERN_START_GROUPS = Object.freeze([
	[(globalThis.__dshTavernT?.("sidebarStart.f79acae4") ?? "本局"), Object.freeze(["dsh-tavern:status", "dsh-tavern:conversation-settings", "dsh-tavern:virtual-skills"])],
	[(globalThis.__dshTavernT?.("sidebarStart.68e16b6c") ?? "资料库"), Object.freeze(["dsh-tavern:cards", "dsh-tavern:worldbooks", "dsh-tavern:presets", "dsh-tavern:player-personas"])],
	[(globalThis.__dshTavernT?.("sidebarStart.614f418c") ?? "其他资料"), Object.freeze(["dsh-tavern:guide-library", "dsh-tavern:card-memory", "dsh-tavern:regex-library", "dsh-tavern:resources", "dsh-tavern:skills"])]
]);

// Header and settings use monochrome counterparts of the launcher icons.
const TAVERN_HEADER_ICONS = {
    "status": "gauge",
    "conversation-settings": "settings",
    "cards": "user",
    "worldbooks": "bookOpen",
    "presets": "nodes",
    "resources": "folder",
    "skills": "fileSparkle",
    "regex-library": "regex",
    "guide-library": "fileText",
    "system-prompts": "hash",
    "player-personas": "sliders",
    "card-memory": "fileText",
    "transfer": "download",
    "fallback": "widget",
};
function tavernStartIcon(id, option, size = 24) {
    const name = TAVERN_HEADER_ICONS[String(id || "").replace(/^dsh-tavern:/, "")];
    if (!name && typeof option?.icon === 'function') return React.createElement(option.icon, { size });
    if (!name && typeof option?.icon === 'string' && tavernModernUi.UI.iconPath(option.icon)) {
        return React.createElement(tavernModernUi.UI.Icon, { name: option.icon, size });
    }
    const path = !name && typeof pluginTabIconPath === "function" && pluginTabIconPath(id);
    if (path) return tabPathIcon(path, size);
    return React.createElement(tavernModernUi.UI.Icon, { name: name || TAVERN_HEADER_ICONS.fallback, size });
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
	for (const [title, ids] of TAVERN_START_GROUPS) {
		const found = ids.map(id => list.find(option => option.id === id)).filter(Boolean);
		if (found.length) groups.push([tr(title), found]);
	}
	const shared = new Map();
	for (const group of pluginGroups || []) {
		const tabs = (group && group.tabs || []).filter(id => !claimed.has(id) && (claimed.add(id), true));
		const found = tabs.map(id => list.find(option => option.id === id)).filter(Boolean);
		if (!found.length) continue;
		const groupTitle = tr(group.title);
		const section = shared.get(groupTitle);
		if (!section) { shared.set(groupTitle, found); groups.push([groupTitle, found]); continue; }
		section.push(...found);
		section.sort((a, b) => list.indexOf(a) - list.indexOf(b));
	}
	const plugins = list.filter(option => String(option.id).startsWith("tavern-plugin:") && !claimed.has(option.id));
	if (plugins.length) groups.push([(globalThis.__dshTavernT?.("common.76fcd732") ?? "插件"), plugins]);
	const others = list.filter(option => !claimed.has(option.id) && !String(option.id).startsWith("tavern-plugin:"));
	if (others.length) groups.push([(globalThis.__dshTavernT?.("sidebarStart.1a26edf9") ?? "其他"), others]);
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

const TAVERN_LAUNCHER_ICONS = new Map([
  ['dsh-tavern:status', 'tavernStatus'],
  ['dsh-tavern:conversation-settings', 'sessionSettings'],
  ['dsh-tavern:cards', 'characterCards'],
  ['dsh-tavern:worldbooks', 'worldBooks'],
  ['dsh-tavern:presets', 'presets'],
  ['dsh-tavern:player-personas', 'personas'],
  ['dsh-tavern:guide-library', 'guideLibrary'],
  ['dsh-tavern:card-memory', 'cardMemory'],
  ['dsh-tavern:regex-library', 'regexLibrary'],
  ['dsh-tavern:resources', 'scriptLibrary'],
  ['dsh-tavern:skills', 'skillLibrary'],
  ['dsh-tavern:bubbles', 'stageSettings'],
  ['dsh-asset-library:library', 'stageAssets'],
  ['dsh-tavern:stage-config', 'stageEngine'],
  ['tavern-plugin:dsh-tavern-fate-dice:fate-dice', 'fateDice'],
  ['tavern-plugin:dsh-tavern-narrative-damper:narrative-damper', 'narrativeDamper'],
  ['tavern-plugin:dsh-tavern-plot-compass:plot-compass', 'plotCompass'],
  ['tavern-plugin:dsh-tavern-story-director:director', 'storyDirector'],
  ['tavern-plugin:dsh-tavern-pure-writer:white-glove', 'whiteGlove'],
  ['dsh-tavern:transfer', 'importExport'],
  ['files', 'files'],
  ['dsh-tavern:card-scripts', 'cardScripts'],
  ['dsh-tavern:attachment-preview', 'attachmentPreview'],
  ['sidechat', 'sideChat'],
  ['dsh-better-sidebar:sidechat', 'sideChat'],
  ['clues', 'clueCollection'],
  ['dsh-tavern:appearance', 'appearance'],
]);

function tavernLauncherIcon(option, size) {
  const name = TAVERN_LAUNCHER_ICONS.get(option.id) || ({
    appearance: 'appearance', models: 'nodes', plugins: 'widget', preferences: 'sliders',
    global: 'settings', 'dsh-tavern:asset-packs': 'stageAssets',
  })[option.id];
  if (!name) return tavernStartIcon(option.id, option, size);
  return React.createElement(tavernModernUi.UI.Icon, { name, size });
}

function tavernSessionArt(id) {
  const h = React.createElement;
  const status = id === 'dsh-tavern:status';
  if (!status && id !== 'dsh-tavern:conversation-settings') return null;
  return h('svg', {
    className: 'dsh-tavern-start-art', 'aria-hidden': true, viewBox: '-60 -60 120 120',
    fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round',
  }, status ? h('g', null,
    h('circle', { r: 51, strokeWidth: 2 }),
    h('circle', { r: 44, strokeWidth: 6, opacity: .48, strokeDasharray: '157 140', transform: 'rotate(144)' }),
    Array.from({ length: 27 }, (_, i) => h('path', {
      key: i, d: i % 4 ? 'M0 -39v3.5' : 'M0 -39v7', strokeWidth: i % 4 ? 1.2 : 2,
      transform: 'rotate(' + (i * 10 - 130) + ')',
    })),
    h('circle', { r: 6, strokeWidth: 3 }),
    h('path', { d: 'M-4-4 17-31 5 1Z', fill: 'currentColor', stroke: 'none' }),
    h('circle', { r: 56, opacity: .5 })
  ) : h('g', { transform: 'rotate(-12)' },
    Array.from({ length: 10 }, (_, i) => h('path', {
      key: i, d: 'M-13-40L-9-41 -7.5-52.5H7.5L9-41 13-40', strokeWidth: 3,
      transform: 'rotate(' + (i * 36) + ')',
    })),
    h('circle', { r: 33, strokeWidth: 1.5 }),
    h('circle', { r: 23, strokeWidth: 6 }),
    h('circle', { r: 16, strokeWidth: 1.5 })
  ));
}

function TavernStartCards({ newTabOptions, onNewTab, pluginGroups }) {
  if (typeof useTavernLocale === 'function') useTavernLocale();
  const tr = typeof tavernTranslateText === 'function' ? tavernTranslateText : (s => s);
  const { PanelPage, Section, Grid } = tavernModernUi.UI;
  const h = React.createElement;
  const groups = tavernStartGroups(newTabOptions, pluginGroups);
  return h(PanelPage, { className: 'dsh-tavern-start' }, groups.map(([title, options]) => {
    const first = options[0].id;
    const session = TAVERN_START_GROUPS[0][1].includes(first);
    // Keep empty tracks so short groups align with the rest of the launcher.
    const style = session
      ? { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }
      : { gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 124px), 1fr))', maxWidth: 'none' };
    return h(Section, { key: first, title: tr(title), variant: session ? 'plain' : 'settings' },
      h(Grid, {
        style, gap: session ? 10 : 0, className: 'dsh-tavern-start-grid', 'data-layout': session ? 'session' : 'list',
      }, options.map(option => {
        const label = tr(option.label);
        return h('button', {
          key: option.id, type: 'button', className: 'dsh-tavern-start-card',
          disabled: option.disabled === true, title: label, onClick: () => onNewTab(option.id),
        },
        h('span', { className: 'dsh-tavern-start-icon', 'aria-hidden': true }, tavernLauncherIcon(option, session ? 32 : 24)),
        h('span', { className: 'dsh-tavern-start-label' }, label),
        session && tavernSessionArt(option.id));
      }))
    );
  }));
}


// Adapt the shell's route IDs at the boundary. The launcher always sees desktop tab IDs.
function TavernWorkbenchStart({ pages, onOpen, groups }) {
  const options = pages.map(page => ({
    id: page.launcherId || page.id, label: page.title, icon: page.icon, disabled: page.disabled,
  }));
  const routes = new Map(pages.map(page => [page.launcherId || page.id, page.id]));
  return React.createElement(TavernStartCards, {
    newTabOptions: options, pluginGroups: groups,
    onNewTab: id => onOpen(routes.get(id)),
  });
}

function useTavernHeaderItems() {
	const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
	const value = preferences && preferences.headerItems;
	return value && Array.isArray(value.items) ? value : TAVERN_HEADER_DEFAULT;
}

function TavernWorkbenchShortcuts({ pages, onOpen, sessionId, title }) {
  const { items } = useTavernHeaderItems();
  const routes = new Map(pages.map(page => [page.launcherId || page.id, page]));
  const visible = [...new Set(items)].filter(id => id === "header:export" || routes.has(id));
  if (!visible.length) return null;
  return React.createElement('nav', { className: 'dt-header-shortcuts', 'aria-label': '顶栏快捷入口' },
    visible.map(id => {
      if (id === "header:export") return React.createElement(TavernShellExport, { key: id, sessionId, title });
      const page = routes.get(id);
      const label = typeof tavernTranslateText === 'function' ? tavernTranslateText(page.title) : page.title;
      return React.createElement('button', {
        key: id, type: 'button', title: label, 'aria-label': label, disabled: page.disabled,
        onClick: () => onOpen(page.id),
      }, tavernStartIcon(id, page, 18));
    }));
}
