// Shared library search, tag filters and editing. Card grids also have stars, sort, columns and multi-selection.
// Native DSH UI primitive helpers (safe fallback when DshUi is absent in isolated unit tests).
function dshCardUi() {
  return typeof DshUi !== 'undefined' && DshUi ? DshUi : null;
}

function dshCardModernUi() {
  return typeof tavernModernUi !== 'undefined' && tavernModernUi && tavernModernUi.UI || null;
}

// React.forwardRef / React.memo components are objects with $$typeof or render(), not plain functions.
function dshCardIsComponent(value) {
  return typeof value === 'function' || (value !== null && typeof value === 'object' && ('$$typeof' in value || typeof value.render === 'function'));
}

function dshCardHasTooltip() {
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.Tooltip)) return true;
  const ui = dshCardUi();
  return Boolean(ui && dshCardIsComponent(ui.Tooltip));
}

const DSH_CARD_ICON_PATHS = {
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.35-4.35',
  filter: 'M3.5 5h17l-6.6 7.4v5.2l-3.8 1.9v-7.1L3.5 5z',
  // A sort's own order: bars shortening downwards with a down arrow; reversed: bars growing with an up arrow.
  sortForward: 'M4 6h9M4 12h6M4 18h3M17 5v14m0 0l-3-3m3 3l3-3',
  sortReverse: 'M4 6h3M4 12h6M4 18h9M17 19V5m0 0l-3 3m3-3l3 3',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  select: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  close: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  download: 'M12 4v11m0 0l-4-4m4 4l4-4M4 19h16',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
  link: 'M10 14a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.5 6.43M14 10a5 5 0 0 0-7.07 0L4.81 12.12a5 5 0 0 0 7.07 7.07l1.62-1.62',
  trash: 'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-8 0l1 12a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1l1-12',
  edit: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z',
  star: 'M12 3.5l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 17.02l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86L12 3.5z',
  starFilled: 'M12 3.5l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 17.02l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86L12 3.5z',
  chevDown: 'M6 9l6 6 6-6',
  chevRight: 'M9 6l6 6-6 6',
  chevLeft: 'M15 6l-6 6 6 6',
  script: 'M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm8 0v4h4M8 12h8M8 16h5',
  hash: 'M9 4L7 20M17 4l-2 16M4 9h16M3 15h16'
};

const DSH_CARD_ICON_MAP = {
  search: ['IconSearchOutlineRegular'],
  plus: ['IconPlusOutlineRegular'],
  select: ['IconChecklistOutlineRegular'],
  close: ['IconCloseOutlineRegular'],
  more: ['IconEllipsisOutlineRegular'],
  check: ['IconCheckOutlineRegular'],
  download: ['IconDownloadOutlineRegular'],
  folder: ['IconFolderOpenRegular', 'IconFolderOpenOutlineRegular'],
  link: ['IconLinkOutlineRegular'],
  trash: ['IconTrashOutlineRegular'],
  edit: ['IconEditOutlineRegular'],
  chevDown: ['IconChevronDownOutlineRegular'],
  chevRight: ['IconChevronRightOutlineRegular'],
  script: ['IconPlanOutlineRegular']
};
const DSH_CARD_REGISTERED_ICONS = new WeakMap();

function dshCardIcon(name, size = 15, extraClass = '') {
  const h = React.createElement;
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.Icon) && typeof modern.registerIcons === 'function' && DSH_CARD_ICON_PATHS[name]) {
    // Register the existing artwork so filled stars and sort direction retain their meaning.
    const iconName = 'dsh-card-' + name + '-' + size;
    let registered = DSH_CARD_REGISTERED_ICONS.get(modern);
    if (!registered) { registered = new Set(); DSH_CARD_REGISTERED_ICONS.set(modern, registered); }
    if (!registered.has(iconName)) {
      modern.registerIcons({ [iconName]: () => h('svg', {
        viewBox: '0 0 24 24', width: size, height: size,
        fill: name === 'starFilled' ? 'currentColor' : 'none', stroke: 'currentColor',
        strokeWidth: name === 'more' ? 2.4 : 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true
      }, h('path', { d: DSH_CARD_ICON_PATHS[name] })) });
      registered.add(iconName);
    }
    return h(modern.Icon, { name: iconName, size, className: extraClass ? 'dsh-card-ui-icon ' + extraClass : 'dsh-card-ui-icon' });
  }
  const ui = dshCardUi();
  const candidates = DSH_CARD_ICON_MAP[name];
  if (ui && candidates) {
    for (const key of candidates) {
      if (dshCardIsComponent(ui[key])) {
        return h(ui[key], { size, width: size, height: size, className: extraClass ? ('dsh-card-ui-icon ' + extraClass) : 'dsh-card-ui-icon', 'aria-hidden': true });
      }
    }
  }
  const path = DSH_CARD_ICON_PATHS[name] || '';
  const filled = name === 'starFilled';
  return h('svg', {
    className: extraClass ? ('dsh-card-ui-icon ' + extraClass) : 'dsh-card-ui-icon',
    viewBox: '0 0 24 24', width: size, height: size,
    fill: filled ? 'currentColor' : 'none',
    stroke: 'currentColor', strokeWidth: name === 'more' ? 2.4 : 1.75,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true
  }, h('path', { d: path }));
}

function dshCardTooltip(label, child, side = 'bottom') {
  const modern = dshCardModernUi();
  if (label && modern && dshCardIsComponent(modern.Tooltip)) return React.createElement(modern.Tooltip, { label, side }, child);
  const ui = dshCardUi();
  if (!label || !ui || !dshCardIsComponent(ui.Tooltip)) return child;
  return React.createElement(ui.Tooltip, { label, side, portal: true }, child);
}

function dshCardButton(props, ...children) {
  const h = React.createElement;
  const ui = dshCardUi();
  const { variant = 'secondary', size = 'sm', icon, danger, className = '', ...rest } = props || {};
  const toneClass = danger ? ' is-danger' : '';
  const fullClass = ('dsh-card-ui-btn is-' + variant + ' is-' + size + toneClass + (className ? ' ' + className : '')).trim();
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.Button)) {
    const mappedVariant = variant === 'primary' ? 'primary' : variant === 'ghost' ? 'ghost' : variant === 'soft' ? 'soft' : 'secondary';
    return h(modern.Button, Object.assign({ variant: mappedVariant, size, icon, danger, className: fullClass }, rest), ...children);
  }
  if (ui && dshCardIsComponent(ui.Button)) {
    const mappedVariant = variant === 'primary' ? 'primary' : variant === 'ghost' ? 'ghost' : 'outline';
    return h(ui.Button, Object.assign({ variant: mappedVariant, size, icon, className: fullClass }, rest), ...children);
  }
  return h('button', Object.assign({ type: 'button', className: fullClass }, rest),
    icon ? h('span', { className: 'dsh-card-ui-btn-icon', 'aria-hidden': true }, icon) : null,
    ...children);
}

function dshCardIconButton(props) {
  const { icon, label, title, active, danger, className = '', tooltipSide = 'bottom', ...rest } = props || {};
  const cls = ('dsh-card-ui-icon-btn' + (active ? ' is-active' : '') + (danger ? ' is-danger' : '') + (className ? ' ' + className : '')).trim();
  const tipText = title || label;
  const hasNativeTip = Boolean(tipText && dshCardHasTooltip());
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.IconButton) && icon && icon.type === modern.Icon && icon.props && icon.props.name) {
    const btn = React.createElement(modern.IconButton, Object.assign({
      name: icon.props.name, label, variant: 'ghost', size: 'sm', tooltip: false, danger,
      className: 'dsh-card-ui-btn is-ghost is-sm' + (danger ? ' is-danger ' : ' ') + cls,
      title: hasNativeTip ? undefined : tipText, 'data-on': active ? true : undefined
    }, rest));
    return dshCardTooltip(tipText, btn, tooltipSide);
  }
  const btn = dshCardButton(Object.assign({
    variant: 'ghost', size: 'sm', className: cls,
    'aria-label': label,
    title: hasNativeTip ? undefined : tipText,
    'data-on': active ? true : undefined
  }, rest), icon);
  return dshCardTooltip(tipText, btn, tooltipSide);
}

function dshCardInput(props) {
  const h = React.createElement;
  const ui = dshCardUi();
  const { className = '', ...rest } = props || {};
  const modern = dshCardModernUi();
  if (rest.type === 'search' && modern && dshCardIsComponent(modern.SearchInput)) {
    const { type: _t, icon: _i, ...searchRest } = rest;
    const hostClass = ('dsh-card-ui-input-host' + (className ? ' ' + className : '')).trim();
    return h(modern.SearchInput, Object.assign({ className: hostClass }, searchRest));
  }
  if (modern && dshCardIsComponent(modern.Input)) {
    const hostClass = ('dsh-card-ui-input-host' + (className ? ' ' + className : '')).trim();
    return h(modern.Input, Object.assign({ className: hostClass }, rest));
  }
  if (ui && dshCardIsComponent(ui.Input)) {
    const hostClass = ('dsh-card-ui-input-host' + (className ? ' ' + className : '')).trim();
    return h(ui.Input, Object.assign({ className: hostClass }, rest));
  }
  const fullClass = ('dsh-card-ui-input' + (className ? ' ' + className : '')).trim();
  const { icon, ...plain } = rest;
  return h('input', Object.assign({ className: fullClass }, plain));
}

function dshCardPill(props, ...children) {
  const h = React.createElement;
  const ui = dshCardUi();
  const { active, className = '', ...rest } = props || {};
  const fullClass = ('dsh-card-ui-pill' + (active ? ' is-active' : '') + (className ? ' ' + className : '')).trim();
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.Button)) {
    return h(modern.Button, Object.assign({ variant: 'ghost', size: 'sm', className: fullClass, 'aria-pressed': Boolean(active) }, rest), ...children);
  }
  if (ui && dshCardIsComponent(ui.Pill)) {
    return h(ui.Pill, Object.assign({ active: Boolean(active), className: fullClass }, rest), ...children);
  }
  return h('button', Object.assign({ type: 'button', className: fullClass, 'aria-pressed': Boolean(active) }, rest), ...children);
}

function dshCardTag(props, ...children) {
  const h = React.createElement;
  const ui = dshCardUi();
  const { tone = 'quiet', className = '', ...rest } = props || {};
  const fullClass = ('dsh-card-ui-tag' + (className ? ' ' + className : '')).trim();
  const modern = dshCardModernUi();
  if (modern && dshCardIsComponent(modern.Badge)) {
    const mappedTone = ['accent', 'success', 'warning', 'error'].includes(tone) ? tone : 'neutral';
    return h(modern.Badge, Object.assign({ tone: mappedTone, className: fullClass }, rest), ...children);
  }
  if (ui && dshCardIsComponent(ui.Tag)) {
    return h(ui.Tag, Object.assign({ tone, className: fullClass }, rest), ...children);
  }
  return h('span', Object.assign({ className: fullClass }, rest), ...children);
}

const TAVERN_CARD_SORTS = [
  { value: 'auto', label: (globalThis.__dshTavernT?.("common.4afad877") ?? "自动") }, { value: 'played', label: (globalThis.__dshTavernT?.("cardOrganization.c9a4fa4f") ?? "最近游玩") },
  { value: 'name', label: (globalThis.__dshTavernT?.("common.364bd1bf") ?? "名字") }, { value: 'imported', label: (globalThis.__dshTavernT?.("cardOrganization.86e07167") ?? "导入时间") }
];
const TAVERN_CARD_FILTER_NONE = Object.freeze({ starred: false, untagged: false, tags: [], match: 'any' });

const TAVERN_CARD_COLLATOR = typeof Intl === 'object' && typeof Intl.Collator === 'function' ? new Intl.Collator('zh-CN') : null;

function tavernCardSortName(card) { return String(card.displayName || card.name || card.path || ''); }

function normalizeTavernCardFilter(filter) { return tavernCardFilterActive(filter) ? filter : TAVERN_CARD_FILTER_NONE; }
function tavernCardFilterActive(filter) { return filter.starred || filter.untagged || filter.tags.length > 0; }

// Every ticked condition (收藏, 未打标签, each tag) counts the same; 或 keeps a card that meets any of them, 且 one that
// meets them all (owner 12-09 picked this over 收藏 always narrowing), 非 one that meets none (owner 12-17: 非 NSFW hides
// every NSFW card; 收藏 非 is the cards not starred, 未打标签 非 the tagged ones). 未打标签 and the tags exclude each other.
function tavernCardMatchesFilter(card, filter) {
  const tags = card.tags || [], tests = [];
  if (filter.starred) tests.push(Boolean(card.starred));
  if (filter.untagged) tests.push(!tags.length);
  for (const tag of filter.tags) tests.push(tags.includes(tag));
  return !tests.length || (filter.match === 'all' ? tests.every(Boolean) : filter.match === 'none' ? !tests.some(Boolean) : tests.some(Boolean));
}

// A card's tags in the order of the tag list (a tag the list lacks goes last), and the ones its tile shows: a tag every
// visible card has says nothing there, so it is left out (only 自制 ticked → no 自制 on any card; 自制 且 舞台 → neither;
// 自制 或 舞台 → both stay, they tell why each card is in). The filter button still names it. A single card keeps them
// all, or its tile would go bare (owner 12-10).
function tavernSortTags(tags, order) {
  const rank = tag => { const index = order.indexOf(tag); return index < 0 ? order.length : index; };
  return tags.slice().sort((a, b) => rank(a) - rank(b));
}
function tavernCardTagView(visible, order) {
  const sorted = tags => tavernSortTags(tags, order);
  const shared = visible.length > 1 ? (visible[0].tags || []).filter(tag => visible.every(card => (card.tags || []).includes(tag))) : [];
  return card => { const all = sorted(card.tags || []); return { all, shown: all.filter(tag => !shared.includes(tag)) }; };
}

// The visible cards: search, then the filter, then the order. 自动 keeps the host's order (收藏 first, then recent
// imports and the most played, orderCardsForLibrary). Each order reads forward as 最近游玩 / 导入时间 newest first and
// 名字 A→Z; reversed turns the whole list round.
function filterOrganizedCards(cards, filter, query, sort = 'auto', reversed = false) {
  const needle = query.trim().toLocaleLowerCase();
  const list = cards.filter(card => (!needle || [card.displayName, card.name, card.title, card.path].join(' ').toLocaleLowerCase().includes(needle))
    && tavernCardMatchesFilter(card, filter));
  if (sort === 'played') list.sort((a, b) => (Number(b.lastPlayedAt) || 0) - (Number(a.lastPlayedAt) || 0));
  else if (sort === 'name') list.sort((a, b) => TAVERN_CARD_COLLATOR ? TAVERN_CARD_COLLATOR.compare(tavernCardSortName(a), tavernCardSortName(b)) : tavernCardSortName(a).localeCompare(tavernCardSortName(b), 'zh-CN'));
  else if (sort === 'imported') list.sort((a, b) => (Number(b.importedAt) || 0) - (Number(a.importedAt) || 0));
  return reversed ? list.reverse() : list;
}

// The order and its direction, remembered per place like the columns.
function readTavernCardSort(place) {
  try { const value = window.localStorage.getItem('dsh-tavern-card-sort-' + place); return TAVERN_CARD_SORTS.some(sort => sort.value === value) ? value : 'auto'; }
  catch (_) { return 'auto'; }
}
function readTavernCardSortReversed(place) {
  try { return window.localStorage.getItem('dsh-tavern-card-sort-reverse-' + place) === '1'; }
  catch (_) { return false; }
}

// The filter is remembered per place like the sort and the columns, so reopening a library keeps it. Remembered tags
// that have since been deleted drop out once the tags load.
function readTavernCardFilter(place) {
  try {
    const value = JSON.parse(window.localStorage.getItem('dsh-tavern-card-filter-' + place) || 'null');
    if (!value || typeof value !== 'object') return TAVERN_CARD_FILTER_NONE;
    const tags = Array.isArray(value.tags) ? value.tags.filter(tag => typeof tag === 'string' && tag) : [];
    const untagged = value.untagged === true && !tags.length;
    return { starred: value.starred === true && place !== 'scripts', untagged, tags, match: ['all', 'none'].includes(value.match) ? value.match : 'any' };
  } catch (_) { return TAVERN_CARD_FILTER_NONE; }
}

// The tag checklist of a card menu, the detail page's ＋ and the selection bar: one row per tag (✓ when `state(tag)` is
// true, – when some of the selected cards have it), then a box that creates a tag and puts it on at once.
function TavernCardTagChecklist({ tags, state, onToggle, onCreate, disabled, title, onBack, tagLabel = (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签") }) {
  const h = React.createElement, [draft, setDraft] = React.useState('');
  return h(React.Fragment, null,
    title ? h('div', { className: 'dsh-tavern-card-tag-title' }, onBack ? dshCardIconButton({ icon: dshCardIcon('chevLeft', 14), label: (globalThis.__dshTavernT?.("common.11d02415") ?? "返回"), className: 'dsh-tavern-card-tag-back', onClick: onBack }) : null, h('span', null, title)) : null,
    tags.map(tag => {
      const on = state(tag);
      return h('button', { key: tag, type: 'button', role: 'menuitemcheckbox', className: 'fork-inline-option ap-menu-item dsh-tavern-card-tag-option', 'aria-checked': on === 'mixed' ? 'mixed' : Boolean(on), disabled,
        onClick: () => onToggle(tag, on !== true) }, h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, on === true ? '✓' : on === 'mixed' ? '–' : ''), h('span', null, tag));
    }),
    dshCardInput({ className: 'dsh-tavern-card-tag-new', value: draft, maxLength: 40, disabled, placeholder: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.40d53663", { p0: tagLabel }) : ('新建' + tagLabel + '，回车添加')), 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)),
      onChange: event => setDraft(event.target.value),
      onKeyDown: event => {
        if (event.key !== 'Enter' || event.nativeEvent?.isComposing || !draft.trim()) return;
        event.preventDefault();
        const name = draft.trim();
        setDraft('');
        onCreate(name);
      } }));
}

function useLibraryOrganization(cards, busy, refresh, onError, batch = {}, place = 'library', sessionId) {
  const scripts = place === 'scripts';
  const itemLabel = scripts ? (globalThis.__dshTavernT?.("common.16d62386") ?? "剧本") : (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡");
  const tagLabel = scripts ? (globalThis.__dshTavernT?.("cardOrganization.97d8a6c0") ?? "分组") : (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签");
  const untaggedLabel = scripts ? (globalThis.__dshTavernT?.("cardOrganization.8de957a7") ?? "未分组") : (globalThis.__dshTavernT?.("cardOrganization.2e3d4ee7") ?? "未打标签");
  const manageLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.5760f9dc", { p0: tagLabel }) : ('管理' + tagLabel));
  const filterByLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.e15fcc93", { p0: tagLabel }) : ('按' + tagLabel + '筛选'));
  const itemAction = scripts ? 'scripts' : 'cards';
  const askConfirm = useTavernConfirm(sessionId);
  const h = React.createElement;
  const [tags, setTags] = React.useState([]);
  const [query, setQuery] = React.useState('');
  // Filtering hundreds of rows must not block typing in the search box.
  const deferredQuery = React.useDeferredValue(query);
  const [filter, setFilterState] = React.useState(() => normalizeTavernCardFilter(readTavernCardFilter(place)));
  function setFilter(next) {
    setFilterState(previous => {
      const value = normalizeTavernCardFilter(typeof next === 'function' ? next(previous) : next);
      try { window.localStorage.setItem('dsh-tavern-card-filter-' + place, JSON.stringify(value)); } catch (_) {}
      return value;
    });
  }
  const [sort, setSortState] = React.useState(() => readTavernCardSort(place));
  const [reversed, setReversedState] = React.useState(() => readTavernCardSortReversed(place));
  const [wanted, setColumns] = useTavernCardGridColumns(place);
  // A narrow panel fits fewer columns than the one asked for: the stepper shows and steps the count the grid draws.
  const [width, setWidth] = React.useState(0);
  const watched = React.useRef(null);
  const measure = React.useCallback(function measure(element) {
    if (watched.current) watched.current.disconnect();
    watched.current = null;
    if (!element || typeof ResizeObserver !== 'function') return;
    watched.current = new ResizeObserver(entries => {
      const next = Math.round(entries[0].contentRect.width);
      setWidth(previous => previous === next ? previous : next);
    });
    watched.current.observe(element);
  }, []);
  // A phone keeps two; wider, as many as leave each card about 100px (10px gaps), at most 6 (owner 11-24: more than 3
  // in a ~620px panel).
  const fit = !width ? 6 : width <= 400 ? 2 : Math.max(3, Math.min(6, Math.floor((width + 10) / 110)));
  const columns = Math.min(wanted, fit);
  const [managing, setManaging] = React.useState(false);
  const filterPop = useInlinePopup(), sortPop = useInlinePopup({ alignEnd: true }), batchTagPop = useInlinePopup();
  const [saving, setSaving] = React.useState(false);
  const running = React.useRef(false);
  React.useEffect(function () {
    let active = true;
    rpc(scripts ? 'getScriptOrganization' : 'getCardOrganization', {}, sessionId).then(result => {
      if (!active) return;
      const next = result.tags || [];
      setTags(next);
      setFilter(previous => previous.tags.every(tag => next.includes(tag)) ? previous : Object.assign({}, previous, { tags: previous.tags.filter(tag => next.includes(tag)) }));
    }, error => { if (active) onError(String(error.message || error)); });
    return () => { active = false; };
  }, [cards, sessionId]);
  async function change(input) {
    if (running.current || busy) return;
    running.current = true; setSaving(true);
    try {
      const result = await rpc(scripts ? 'organizeScripts' : 'organizeCards', input, sessionId);
      setTags(result.tags || []);
      await refresh();
      notifyTavernDataChanged([itemAction], scripts ? 'script-organization' : 'card-organization');
    } finally { running.current = false; setSaving(false); }
  }
  function submit(input) { void change(input).catch(error => onError(String(error.message || error))); }
  // Picking another order starts it forward; picking the current one again turns its direction.
  function setSort(value) {
    const nextReversed = value === sort ? !reversed : false;
    setSortState(value); setReversedState(nextReversed);
    try {
      window.localStorage.setItem('dsh-tavern-card-sort-' + place, value);
      window.localStorage.setItem('dsh-tavern-card-sort-reverse-' + place, nextReversed ? '1' : '0');
    } catch (_) {}
  }
  async function nameTag(tag) {
    await askTavernText({ title: (tag !== undefined ? (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名") : (globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")) + tagLabel, maxLength: 40, initialValue: tag || '',
      onSubmit: async name => {
        await change({ action: tag !== undefined ? 'rename' : 'create', tag, name });
        if (tag !== undefined) setFilter(previous => previous.tags.includes(tag) ? Object.assign({}, previous, { tags: previous.tags.map(item => item === tag ? name : item) }) : previous);
      }
    });
  }
  // A new tag from a checklist: created, then put on the cards in one go.
  function createAndTag(paths, name) {
    void (async () => {
      if (!tags.includes(name)) await change({ action: 'create', name });
      if (paths.length) await change({ action: itemAction, paths, addTags: [name] });
    })().catch(error => onError(String(error.message || error)));
  }
  const disabled = busy || saving;
  const visible = React.useMemo(() => filterOrganizedCards(cards, filter, deferredQuery, scripts ? 'auto' : sort, !scripts && reversed), [cards, filter, deferredQuery, scripts, sort, reversed]);
  const active = tavernCardFilterActive(filter);
  const allLabel = (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部"), starLabel = (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏");
  const anyLabel = "或", everyLabel = "且", noneLabel = "非";
  const excluding = active && filter.match === 'none';
  const ticks = [filter.starred ? starLabel : '', filter.untagged ? untaggedLabel : '', ...tavernSortTags(filter.tags, tags)].filter(Boolean);
  const filterLabel = !active ? allLabel : excluding ? noneLabel + ' ' + ticks.join('、') : ticks.join(' ' + (filter.match === 'all' ? everyLabel : anyLabel) + ' ');
  const ticked = (filter.starred ? 1 : 0) + (filter.untagged ? 1 : 0) + filter.tags.length;
  // 未打标签 and the tags exclude each other: ticking one side clears the other. A tick keeps the menu open.
  function toggle(key, tag) {
    setFilter(previous => {
      if (key === 'starred') return Object.assign({}, previous, { starred: !previous.starred });
      if (key === 'untagged') return Object.assign({}, previous, { untagged: !previous.untagged, tags: [] });
      const on = previous.tags.includes(tag);
      return Object.assign({}, previous, { untagged: false, tags: on ? previous.tags.filter(item => item !== tag) : previous.tags.concat(tag) });
    });
  }
  // One ✓ column for every row, as in the sort menu: 全部 is ticked while nothing else is, and clears the rest.
  function filterOption(key, label, on, onClick) {
    return h('button', { key, type: 'button', role: key === 'all' ? 'menuitemradio' : 'menuitemcheckbox', className: 'fork-inline-option', 'aria-checked': on, onClick },
      h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, on ? '✓' : ''), h('span', null, label));
  }
  function divider(key) { return h('div', { key, className: 'dsh-tavern-card-menu-divider', role: 'separator' }); }
  // A single condition needs both inclusion and exclusion; intersection needs two.
  function matchOption(value, label) {
    const on = filter.match === value, needs = value === 'all' ? 2 : 1;
    return h('button', { key: 'match-' + value, type: 'button', role: 'menuitemradio', className: 'fork-inline-option', 'aria-checked': on, disabled: ticked < needs,
      title: ticked < needs ? (needs > 1 ? "勾选两个以上条件后生效" : "勾选一个条件后生效") : undefined, onClick: () => setFilter(previous => Object.assign({}, previous, { match: value })) },
      h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, on ? '✓' : ''), h('span', null, label));
  }
  function toolRow(key, mark, label, onClick, rowDisabled) {
    return h('button', { key, type: 'button', role: 'menuitem', className: 'fork-inline-option dsh-tavern-card-filter-action', disabled: rowDisabled, onClick },
      h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, mark), h('span', null, label));
  }
  function filterRows() {
    return [
      filterOption('all', allLabel, !active, () => { setFilter(TAVERN_CARD_FILTER_NONE); filterPop.close(true); }),
      scripts ? null : filterOption('starred', starLabel, filter.starred, () => toggle('starred')),
      filterOption('untagged', untaggedLabel, filter.untagged, () => toggle('untagged')),
      tags.length ? divider('tags') : null,
      ...tags.map(tag => filterOption('tag:' + tag, tag, filter.tags.includes(tag), () => toggle('tag', tag))),
      divider('match'),
      matchOption('any', "满足任一条件（或）"), matchOption('all', "满足全部条件（且）"), matchOption('none', "不满足所选条件（非）"),
      divider('tools'),
      toolRow('new', '＋', (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)), () => { filterPop.close(false); void nameTag(); }, disabled),
      tags.length ? toolRow('manage', '', manageLabel, () => { filterPop.close(false); setManaging(true); }, false) : null];
  }  function popupButton(popup, props, ...children) {
    return h('button', Object.assign({ ref: popup.trigger, type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': popup.open,
      onClick: () => popup.setOpen(!popup.open),
      onKeyDown: event => { if (event.key === 'ArrowDown' && !popup.open) { event.preventDefault(); popup.setOpen(true); } } }, props), ...children);
  }
  // One toolbar row, grouped input → view density → data actions → page actions: the search, the columns stepper
  // (− n ＋), then filter · sort · multi-select, then the caller's tools (人物卡库's 导入); a quick-filter pill strip below
  // switches All / Starred / a tag in one click. Only the search keeps a frame.
  function toolbar(extra) {
    const sortLabel = TAVERN_CARD_SORTS.find(item => item.value === sort).label;
    const forwardLabel = (globalThis.__dshTavernT?.("cardOrganization.sortForward") ?? "正序"), reverseLabel = (globalThis.__dshTavernT?.("cardOrganization.sortReverse") ?? "倒序");
    const directionLabel = reversed ? reverseLabel : forwardLabel;
    const searchLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c32673a2", { p0: itemLabel }) : ('搜索' + itemLabel));
    const hasStarred = !scripts && cards.some(card => card.starred);
    const showPills = !scripts && (tags.length > 0 || hasStarred || active);
    const ui = dshCardUi();
    const modern = dshCardModernUi();
    const nativeInput = Boolean(modern && dshCardIsComponent(modern.Input) || ui && dshCardIsComponent(ui.Input));
    const tagManagerBody = tags.length ? h('div', { className: 'dsh-tavern-group-manager-list' }, tags.map(tag => h('div', { key: tag, className: 'dsh-tavern-group-manager-row' },
      h('span', null, tag),
      dshCardButton({ variant: 'ghost', size: 'sm', disabled, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faa99d6d", { p0: tagLabel, p1: tag }) : ('重命名' + tagLabel + '：' + tag)), onClick: () => nameTag(tag) }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
      dshCardButton({ variant: 'ghost', size: 'sm', danger: true, disabled, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.01581586", { p0: tagLabel, p1: tag }) : ('删除' + tagLabel + '：' + tag)), onClick: async () => {
        const message = scripts ? (globalThis.__dshTavernT?.("cardOrganization.7a53ed1e") ?? "其中的剧本会保留。") : (globalThis.__dshTavernT?.("cardOrganization.f2e22f7c") ?? "只去掉这个标签，人物卡不受影响。");
        if (await askConfirm(message, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.20d6b06d", { p0: tagLabel, p1: tag }) : ('删除' + tagLabel + '“' + tag + '”？')), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: scripts ? 'script-group' : 'card-tag' })) submit({ action: 'delete', tag });
      } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))))) : h(EmptyState, { compact: true, noun: tagLabel });
    const tagManagerFooter = dshCardButton({ variant: 'secondary', size: 'sm', icon: dshCardIcon('plus', 14), disabled, onClick: () => nameTag() },
      (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)));
    const filterTip = filterByLabel + '：' + filterLabel;
    const filterUsesTooltip = !active && dshCardHasTooltip();
    const filterTrigger = dshCardButton({
      ref: filterPop.trigger, variant: 'ghost', size: 'sm',
      className: 'dsh-tavern-card-filter-btn' + (active ? ' is-active' : ''),
      'data-on': active ? true : undefined,
      'aria-haspopup': 'menu', 'aria-expanded': filterPop.open,
      'aria-label': filterTip,
      title: filterUsesTooltip ? undefined : filterTip,
      icon: dshCardIcon('filter', 15),
      onClick: () => filterPop.setOpen(!filterPop.open),
      onKeyDown: event => { if (event.key === 'ArrowDown' && !filterPop.open) { event.preventDefault(); filterPop.setOpen(true); } }
    }, active ? h('span', { className: 'dsh-tavern-card-filter-label' }, filterLabel) : null);
    const sortTrigger = dshCardIconButton({
      ref: sortPop.trigger, icon: dshCardIcon(reversed ? 'sortReverse' : 'sortForward', 15),
      active: sort !== 'auto' || reversed,
      'aria-haspopup': 'menu', 'aria-expanded': sortPop.open,
      label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c4368cea", { p0: sortLabel }) : ('排序：' + sortLabel)) + '，' + directionLabel,
      onClick: () => sortPop.setOpen(!sortPop.open),
      onKeyDown: event => { if (event.key === 'ArrowDown' && !sortPop.open) { event.preventDefault(); sortPop.setOpen(true); } }
    });
    return h(React.Fragment, null,
      h('div', { className: 'dsh-tavern-card-org-wrap', ref: scripts ? undefined : measure },
        h('div', { className: 'dsh-tavern-card-organization' },
          h('div', { className: 'dsh-tavern-card-search' },
            // DshUi.Input draws its own icon inside its one frame; the plain fallback places the icon over its input.
            nativeInput ? null : h('span', { className: 'dsh-tavern-card-search-icon', 'aria-hidden': true }, dshCardIcon('search', 15)),
            dshCardInput({
              type: 'search', role: 'searchbox', className: 'dsh-tavern-card-search-input',
              icon: nativeInput ? dshCardIcon('search', 15) : undefined,
              'aria-label': searchLabel, placeholder: (globalThis.__dshTavernT?.("common.f0409080") ?? "搜索"),
              value: query, onChange: event => setQuery(event.target.value)
            }),
            query ? dshCardIconButton({
              icon: dshCardIcon('close', 13), className: 'dsh-tavern-card-search-clear',
              label: (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空"),
              onClick: () => setQuery('')
            }) : null),
          !scripts && fit > 2 ? h('span', { className: 'dsh-tavern-card-columns', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.8055bbff") ?? "每行张数") },
            dshCardIconButton({ icon: dshCardIcon('minus', 14), label: (globalThis.__dshTavernT?.("cardOrganization.a82f3b62") ?? "每行少一张"), disabled: columns <= 2, onClick: () => setColumns(columns - 1) }),
            h('output', { 'aria-live': 'polite', title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.180d0b01", { p0: columns }) : ('每行 ' + columns + ' 张')) }, String(columns)),
            dshCardIconButton({ icon: dshCardIcon('plus', 14), label: (globalThis.__dshTavernT?.("cardOrganization.b7695d26") ?? "每行多一张"), disabled: columns >= fit, onClick: () => setColumns(columns + 1) })) : null,
          h('div', { className: 'dsh-tavern-card-org-controls' },
            h('span', { className: 'fork-inline-anchor dsh-tavern-card-filter', ref: filterPop.root, onKeyDown: filterPop.keys },
              active ? filterTrigger : dshCardTooltip(filterByLabel + '：' + filterLabel, filterTrigger),
              filterPop.open ? filterPop.layer({ className: 'fork-inline-pop dsh-tavern-card-filter-pop dsh-card-native-menu', role: 'menu', 'aria-label': filterByLabel, onKeyDown: inlineMenuKeys },
                ...filterRows()) : null),
            scripts ? null : h('span', { className: 'fork-inline-anchor', ref: sortPop.root, onKeyDown: sortPop.keys },
              sortTrigger,
              sortPop.open ? sortPop.layer({ className: 'fork-inline-pop dsh-card-native-menu', role: 'menu', 'aria-label': (globalThis.__dshTavernT?.("common.dc35af8d") ?? "排序"), onKeyDown: inlineMenuKeys },
                // The current order shows its direction; picking it again turns the direction (the menu stays open).
                TAVERN_CARD_SORTS.map(item => {
                  const current = sort === item.value;
                  return h('button', { key: item.value, type: 'button', role: 'menuitemradio', className: 'fork-inline-option dsh-tavern-card-sort-option', 'aria-checked': current,
                    'aria-label': current ? item.label + '，' + directionLabel : item.label,
                    onClick: () => { setSort(item.value); if (!current) sortPop.close(true); } },
                    h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, current ? '✓' : ''), h('span', null, item.label),
                    current ? h('span', { className: 'dsh-tavern-card-sort-direction', 'aria-hidden': true }, dshCardIcon(reversed ? 'sortReverse' : 'sortForward', 13), directionLabel) : null);
                })) : null),
            typeof batch.begin === 'function' ? dshCardIconButton({
              icon: dshCardIcon('select', 15), active: Boolean(batch.managing), 'aria-pressed': Boolean(batch.managing), disabled: busy,
              label: (globalThis.__dshTavernT?.("common.83c68005") ?? "多选"),
              title: (globalThis.__dshTavernT?.("cardOrganization.b1e20166") ?? "多选（也可以 Ctrl+点卡片）"),
              onClick: () => batch.managing ? batch.reset() : batch.begin()
            }) : null,
            extra || null)),
        showPills ? h('div', { className: 'dsh-tavern-card-pills', role: 'group', 'aria-label': filterByLabel },
          dshCardPill({ active: !active, onClick: () => setFilter(TAVERN_CARD_FILTER_NONE) }, allLabel),
          hasStarred || filter.starred ? dshCardPill({ active: filter.starred, className: excluding && filter.starred ? 'is-excluded' : '', onClick: () => toggle('starred') },
            dshCardIcon(filter.starred ? 'starFilled' : 'star', 12, 'dsh-card-pill-star'), starLabel) : null,
          tags.map(tag => dshCardPill({ key: tag, active: filter.tags.includes(tag), className: excluding && filter.tags.includes(tag) ? 'is-excluded' : '', onClick: () => toggle('tag', tag) }, tag)),
          tags.length > 0 ? dshCardPill({ active: filter.untagged, className: excluding && filter.untagged ? 'is-excluded' : '', onClick: () => toggle('untagged') }, untaggedLabel) : null
        ) : null),
      managing ? (ui && dshCardIsComponent(ui.Modal)
        ? h(ui.Modal, {
          open: true, onClose: () => { if (!disabled) setManaging(false); },
          title: manageLabel, closeLabel: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),
          className: 'dsh-tavern-tag-manager-modal',
          footer: tagManagerFooter
        }, tagManagerBody)
        : h('dialog', { className: 'dsh-tavern-group-manager', 'aria-label': manageLabel,
          ref: element => { if (element && !element.open) element.showModal(); },
          onCancel: () => setManaging(false), onClick: event => { if (event.target === event.currentTarget && !disabled) setManaging(false); }
        }, h('div', { className: 'dsh-tavern-group-manager-content' },
          h('div', { className: 'dsh-tavern-group-manager-head' }, h('h3', null, manageLabel),
            dshCardButton({ variant: 'ghost', size: 'sm', onClick: () => setManaging(false) }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
          tagManagerBody,
          h('div', { className: 'dsh-tavern-group-manager-footer' }, tagManagerFooter)))) : null);
  }
  // The selection bar's own actions: 标签 (on for all / off for all / – some) and 收藏.
  function batchActions() {
    if (!batch.managing) return null;
    const selectedPaths = new Set(batch.paths);
    const chosen = cards.filter(card => selectedPaths.has(card.path));
    const state = tag => {
      const count = chosen.filter(card => (card.tags || []).includes(tag)).length;
      return count && count === chosen.length ? true : count ? 'mixed' : false;
    };
    const none = disabled || !chosen.length;
    return h(React.Fragment, null,
      h('span', { className: 'fork-inline-anchor', ref: batchTagPop.root, onKeyDown: batchTagPop.keys },
        dshCardButton({
          ref: batchTagPop.trigger, variant: 'ghost', size: 'sm', disabled: none,
          'aria-haspopup': 'menu', 'aria-expanded': batchTagPop.open,
          onClick: () => batchTagPop.setOpen(!batchTagPop.open),
          onKeyDown: event => { if (event.key === 'ArrowDown' && !batchTagPop.open) { event.preventDefault(); batchTagPop.setOpen(true); } }
        }, (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"), dshCardIcon('chevDown', 13)),
        batchTagPop.open ? batchTagPop.layer({ className: 'fork-inline-pop dsh-tavern-card-tag-pop dsh-card-native-menu', role: 'menu', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.13616d32") ?? "所选人物卡的标签"), onKeyDown: inlineMenuKeys },
          h(TavernCardTagChecklist, { tags, state, disabled,
            onToggle: (tag, on) => submit({ action: 'cards', paths: batch.paths, [on ? 'addTags' : 'removeTags']: [tag] }),
            onCreate: name => createAndTag(batch.paths, name) })) : null),
      dshCardButton({
        variant: 'ghost', size: 'sm', disabled: none,
        icon: dshCardIcon(chosen.length && chosen.every(card => card.starred) ? 'starFilled' : 'star', 14),
        onClick: () => {
          const starred = !chosen.every(card => card.starred);
          submit({ action: 'cards', paths: batch.paths, starred });
        }
      }, chosen.length && chosen.every(card => card.starred) ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏")));
  }
  // The floating selection bar (render it after the grid).
  function batchBar() { return batch.managing ? batch.toolbar(visible, batchActions()) : null; }
  // A card's tag checklist (its menu's 标签 page, the detail page's ＋).
  function tagChecklist(card, extra = {}) {
    return h(TavernCardTagChecklist, Object.assign({ tags, disabled, tagLabel, state: tag => (card.tags || []).includes(tag),
      onToggle: (tag, on) => submit({ action: itemAction, paths: [card.path], [on ? 'addTags' : 'removeTags']: [tag] }),
      onCreate: name => createAndTag([card.path], name) }, extra));
  }
  function toggleStar(card) { submit({ action: 'cards', paths: [card.path], starred: !card.starred }); }
  function untag(card, tag) { submit({ action: 'cards', paths: [card.path], removeTags: [tag] }); }
  const cardTags = tavernCardTagView(visible, tags);
  return { visible, cardTags, columns, tags, toolbar, batchBar, tagChecklist, toggleStar, untag, disabled, tagLabel };
}

// The detail page's tags: one quiet line (# 同人 · 长篇世界观 · 待玩, or 「添加标签」) that wraps at any count; a click opens
// the same checklist as the card's menu, where tags are ticked on and off.
function TavernLibraryItemTags({ card, organization }) {
  const h = React.createElement, popup = useInlinePopup({ focusSelector: 'input' });
  if (!card) return null;
  const tags = tavernSortTags(card.tags || [], organization.tags);
  const { tagLabel } = organization, editLabel = (tags.length ? (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改") : (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")) + tagLabel;
  return h('span', { className: 'fork-inline-anchor dsh-tavern-card-detail-tags', ref: popup.root, onKeyDown: popup.keys },
    h('button', { ref: popup.trigger, type: 'button', className: 'dsh-tavern-card-tagline' + (tags.length ? '' : ' is-empty'), disabled: organization.disabled,
      'aria-label': tags.length ? tagLabel + '：' + tags.join('、') + '，' + editLabel : editLabel, title: editLabel, 'aria-haspopup': 'menu', 'aria-expanded': popup.open,
      onClick: () => popup.setOpen(!popup.open) },
      dshCardIcon('hash', 14),
      tags.length ? tags.map(tag => h('span', { key: tag, className: 'dsh-tavern-card-tagline-tag' }, tag)) : h('span', null, editLabel)),
    popup.open ? popup.layer({ className: 'fork-inline-pop dsh-tavern-card-tag-pop', role: 'menu', 'aria-label': tagLabel, onKeyDown: inlineMenuKeys }, organization.tagChecklist(card)) : null);
}
