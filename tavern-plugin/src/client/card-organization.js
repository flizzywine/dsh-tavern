// Shared library search, tag filters and editing. Card grids also have stars, sort, columns and multi-selection.
const TAVERN_CARD_SORTS = [
  { value: 'auto', label: (globalThis.__dshTavernT?.("common.4afad877") ?? "自动") }, { value: 'played', label: (globalThis.__dshTavernT?.("cardOrganization.c9a4fa4f") ?? "最近游玩") },
  { value: 'name', label: (globalThis.__dshTavernT?.("common.364bd1bf") ?? "名字") }, { value: 'imported', label: (globalThis.__dshTavernT?.("cardOrganization.86e07167") ?? "导入时间") }
];
const TAVERN_CARD_FAVORITES = 'fav', TAVERN_CARD_UNTAGGED = 'untagged';

function tavernCardSortName(card) { return String(card.displayName || card.name || card.path || ''); }

// The visible cards: search, then the filter ('' 全部, 'fav', 'untagged' or 'tag:NAME'), then the order. 自动 keeps the
// host's order (收藏 first, then recent imports and the most played, orderCardsForLibrary).
function filterOrganizedCards(cards, filter, query, sort = 'auto') {
  const needle = query.trim().toLocaleLowerCase();
  const list = cards.filter(card => {
    const tags = card.tags || [];
    return (!needle || [card.displayName, card.name, card.title, card.path].join(' ').toLocaleLowerCase().includes(needle))
      && (!filter || (filter === TAVERN_CARD_FAVORITES ? card.starred : filter === TAVERN_CARD_UNTAGGED ? !tags.length : tags.includes(filter.slice(4))));
  });
  if (sort === 'played') return list.slice().sort((a, b) => (Number(b.lastPlayedAt) || 0) - (Number(a.lastPlayedAt) || 0));
  if (sort === 'name') return list.slice().sort((a, b) => tavernCardSortName(a).localeCompare(tavernCardSortName(b), 'zh-CN'));
  if (sort === 'imported') return list.slice().sort((a, b) => (Number(b.importedAt) || 0) - (Number(a.importedAt) || 0));
  return list;
}

function readTavernCardSort(place) {
  try { const value = window.localStorage.getItem('dsh-tavern-card-sort-' + place); return TAVERN_CARD_SORTS.some(sort => sort.value === value) ? value : 'auto'; }
  catch (_) { return 'auto'; }
}

// The tag checklist of a card menu, the detail page's ＋ and the selection bar: one row per tag (✓ when `state(tag)` is
// true, – when some of the selected cards have it), then a box that creates a tag and puts it on at once.
function TavernCardTagChecklist({ tags, state, onToggle, onCreate, disabled, title, onBack, tagLabel = (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签") }) {
  const h = React.createElement, [draft, setDraft] = React.useState('');
  return h(React.Fragment, null,
    title ? h('div', { className: 'dsh-tavern-card-tag-title' }, onBack ? h('button', { type: 'button', 'aria-label': (globalThis.__dshTavernT?.("common.11d02415") ?? "返回"), onClick: onBack }, '‹') : null, h('span', null, title)) : null,
    tags.map(tag => {
      const on = state(tag);
      return h('button', { key: tag, type: 'button', role: 'menuitemcheckbox', className: 'fork-inline-option ap-menu-item dsh-tavern-card-tag-option', 'aria-checked': on === 'mixed' ? 'mixed' : Boolean(on), disabled,
        onClick: () => onToggle(tag, on !== true) }, h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, on === true ? '✓' : on === 'mixed' ? '–' : ''), h('span', null, tag));
    }),
    h('input', { className: 'dsh-tavern-card-tag-new', value: draft, maxLength: 40, disabled, placeholder: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.40d53663", { p0: tagLabel }) : ('新建' + tagLabel + '，回车添加')), 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)),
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
  const [filter, setFilter] = React.useState('');
  const [sort, setSortState] = React.useState(() => readTavernCardSort(place));
  const [wanted, setColumns] = useTavernCardGridColumns(place);
  // A narrow panel fits fewer columns than the one asked for: the stepper shows and steps the count the grid draws.
  const [width, setWidth] = React.useState(0);
  const watched = React.useRef(null);
  function measure(element) {
    if (watched.current) watched.current.disconnect();
    watched.current = null;
    if (!element || typeof ResizeObserver !== 'function') return;
    watched.current = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)));
    watched.current.observe(element);
  }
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
      setFilter(previous => previous.startsWith('tag:') && !next.includes(previous.slice(4)) ? '' : previous);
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
  function setSort(value) {
    setSortState(value);
    try { window.localStorage.setItem('dsh-tavern-card-sort-' + place, value); } catch (_) {}
  }
  async function nameTag(tag) {
    await askTavernText({ title: (tag !== undefined ? (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名") : (globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")) + tagLabel, maxLength: 40, initialValue: tag || '',
      onSubmit: async name => {
        await change({ action: tag !== undefined ? 'rename' : 'create', tag, name });
        if (tag !== undefined) setFilter(previous => previous === 'tag:' + tag ? 'tag:' + name : previous);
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
  const visible = filterOrganizedCards(cards, filter, deferredQuery, scripts ? 'auto' : sort);
  const filterLabel = !filter ? (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部") : filter === TAVERN_CARD_FAVORITES ? (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏") : filter === TAVERN_CARD_UNTAGGED ? untaggedLabel : filter.slice(4);
  function option(condition, label) {
    const on = filter === condition;
    return h('button', { key: condition || 'all', type: 'button', role: 'menuitemradio', className: 'fork-inline-option', 'aria-checked': on,
      onClick: () => { setFilter(condition); filterPop.close(true); } },
      h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, on ? '✓' : ''), h('span', null, label));
  }
  function popupButton(popup, props, ...children) {
    return h('button', Object.assign({ ref: popup.trigger, type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': popup.open,
      onClick: () => popup.setOpen(!popup.open),
      onKeyDown: event => { if (event.key === 'ArrowDown' && !popup.open) { event.preventDefault(); popup.setOpen(true); } } }, props), ...children);
  }
  // The row above the grid, the stage library's toolbar (舞台素材): search · tag filter · sort · − columns ＋ · 多选,
  // then the caller's tools (人物卡库's 导入). Quiet icon buttons; only the search keeps a box.
  function toolbar(extra) {
    const sortLabel = TAVERN_CARD_SORTS.find(item => item.value === sort).label;
    const glyph = name => h(packUi.Glyph, { name });
    return h(React.Fragment, null,
      h('div', { className: 'ap-ui ap-pack-toolbar dsh-tavern-card-organization', ref: scripts ? undefined : measure },
        h(packUi.PackSearchBox, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c32673a2", { p0: itemLabel }) : ('搜索' + itemLabel)), placeholder: (globalThis.__dshTavernT?.("common.f0409080") ?? "搜索"), value: query, onChange: setQuery }),
        h('span', { className: 'fork-inline-anchor dsh-tavern-card-filter', ref: filterPop.root, onKeyDown: filterPop.keys },
          popupButton(filterPop, { className: 'ap-kind-menu', 'data-on': filter ? true : undefined, 'aria-label': filterByLabel + '：' + filterLabel, title: filterByLabel + '：' + filterLabel },
            glyph('filter'), filter ? h('span', { className: 'dsh-tavern-card-filter-label' }, filterLabel) : null),
          filterPop.open ? filterPop.layer({ className: 'fork-inline-pop dsh-tavern-card-filter-pop', role: 'menu', 'aria-label': filterByLabel, onKeyDown: inlineMenuKeys },
            option('', (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")), scripts ? null : option(TAVERN_CARD_FAVORITES, (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏")), option(TAVERN_CARD_UNTAGGED, untaggedLabel),
            tags.length ? h('div', { className: 'dsh-tavern-card-menu-divider', role: 'separator' }) : null,
            tags.map(tag => option('tag:' + tag, tag)),
            h('div', { className: 'dsh-tavern-card-menu-divider', role: 'separator' }),
            // The two tag actions are quieter rows under the conditions, their names in the same column as the tags.
            h('button', { type: 'button', role: 'menuitem', className: 'fork-inline-option dsh-tavern-card-filter-action', disabled, onClick: () => { filterPop.close(false); void nameTag(); } },
              h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, '＋'), h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)))),
            tags.length ? h('button', { type: 'button', role: 'menuitem', className: 'fork-inline-option dsh-tavern-card-filter-action', onClick: () => { filterPop.close(false); setManaging(true); } },
              h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }), h('span', null, manageLabel)) : null) : null),
          scripts ? null : h('span', { className: 'fork-inline-anchor', ref: sortPop.root, onKeyDown: sortPop.keys },
            popupButton(sortPop, { className: 'ap-icon-button', 'data-on': sort !== 'auto' ? true : undefined, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c4368cea", { p0: sortLabel }) : ('排序：' + sortLabel)), title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c4368cea", { p0: sortLabel }) : ('排序：' + sortLabel)) }, glyph('sort')),
            sortPop.open ? sortPop.layer({ className: 'fork-inline-pop', role: 'menu', 'aria-label': (globalThis.__dshTavernT?.("common.dc35af8d") ?? "排序"), onKeyDown: inlineMenuKeys },
              TAVERN_CARD_SORTS.map(item => h('button', { key: item.value, type: 'button', role: 'menuitemradio', className: 'fork-inline-option', 'aria-checked': sort === item.value,
                onClick: () => { setSort(item.value); sortPop.close(true); } },
                h('span', { className: 'dsh-tavern-card-tag-mark', 'aria-hidden': true }, sort === item.value ? '✓' : ''), h('span', null, item.label)))) : null),
          !scripts && fit > 2 ? h('span', { className: 'dsh-tavern-card-columns', role: 'group', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.8055bbff") ?? "每行张数") },
            h('button', { type: 'button', className: 'ap-icon-button', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.a82f3b62") ?? "每行少一张"), title: (globalThis.__dshTavernT?.("cardOrganization.a82f3b62") ?? "每行少一张"), disabled: columns <= 2, onClick: () => setColumns(columns - 1) }, glyph('minus')),
            h('output', { 'aria-live': 'polite', title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.180d0b01", { p0: columns }) : ('每行 ' + columns + ' 张')) }, String(columns)),
            h('button', { type: 'button', className: 'ap-icon-button', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.b7695d26") ?? "每行多一张"), title: (globalThis.__dshTavernT?.("cardOrganization.b7695d26") ?? "每行多一张"), disabled: columns >= fit, onClick: () => setColumns(columns + 1) }, glyph('plus'))) : null,
          typeof batch.begin === 'function' ? h('button', { type: 'button', className: 'ap-icon-button', 'aria-pressed': Boolean(batch.managing), disabled: busy,
            'aria-label': (globalThis.__dshTavernT?.("common.83c68005") ?? "多选"), title: (globalThis.__dshTavernT?.("cardOrganization.b1e20166") ?? "多选（也可以 Ctrl+点卡片）"), onClick: () => batch.managing ? batch.reset() : batch.begin() }, glyph('select')) : null,
        extra || null),
      managing ? h('dialog', { className: 'dsh-tavern-group-manager', 'aria-label': manageLabel,
        ref: element => { if (element && !element.open) element.showModal(); },
        onCancel: () => setManaging(false), onClick: event => { if (event.target === event.currentTarget && !disabled) setManaging(false); }
      }, h('div', { className: 'dsh-tavern-group-manager-content' },
        h('div', { className: 'dsh-tavern-group-manager-head' }, h('h3', null, manageLabel),
          h('button', { className: 'dsh-tavern-btn', onClick: () => setManaging(false) }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
        tags.length ? tags.map(tag => h('div', { key: tag, className: 'dsh-tavern-group-manager-row' },
          h('span', null, tag),
          h('button', { className: 'dsh-tavern-btn', disabled, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faa99d6d", { p0: tagLabel, p1: tag }) : ('重命名' + tagLabel + '：' + tag)), onClick: () => nameTag(tag) }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
          h('button', { className: 'dsh-tavern-btn danger', disabled, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.01581586", { p0: tagLabel, p1: tag }) : ('删除' + tagLabel + '：' + tag)), onClick: async () => {
            const message = scripts ? (globalThis.__dshTavernT?.("cardOrganization.7a53ed1e") ?? "其中的剧本会保留。") : (globalThis.__dshTavernT?.("cardOrganization.f2e22f7c") ?? "只去掉这个标签，人物卡不受影响。");
            if (await askConfirm(message, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.20d6b06d", { p0: tagLabel, p1: tag }) : ('删除' + tagLabel + '“' + tag + '”？')), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: scripts ? 'script-group' : 'card-tag' })) submit({ action: 'delete', tag });
          } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")))) : h(EmptyState, { compact: true, noun: tagLabel }),
        h('div', { className: 'dsh-tavern-group-manager-footer' },
          h('button', { type: 'button', className: 'dsh-tavern-card-tag-add', disabled, 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)), title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardOrganization.faac09ce", { p0: tagLabel }) : ('新建' + tagLabel)), onClick: () => nameTag() }, '＋')))) : null);
  }
  // The selection bar's own actions: 标签 (on for all / off for all / – some) and 收藏.
  function batchActions() {
    if (!batch.managing) return null;
    const chosen = cards.filter(card => batch.paths.includes(card.path));
    const state = tag => {
      const count = chosen.filter(card => (card.tags || []).includes(tag)).length;
      return count && count === chosen.length ? true : count ? 'mixed' : false;
    };
    const none = disabled || !chosen.length;
    return h(React.Fragment, null,
      h('span', { className: 'fork-inline-anchor', ref: batchTagPop.root, onKeyDown: batchTagPop.keys },
        popupButton(batchTagPop, { className: 'dsh-tavern-btn', disabled: none }, (globalThis.__dshTavernT?.("cardOrganization.6599ceba") ?? "标签 ⌄")),
        batchTagPop.open ? batchTagPop.layer({ className: 'fork-inline-pop dsh-tavern-card-tag-pop', role: 'menu', 'aria-label': (globalThis.__dshTavernT?.("cardOrganization.13616d32") ?? "所选人物卡的标签"), onKeyDown: inlineMenuKeys },
          h(TavernCardTagChecklist, { tags, state, disabled,
            onToggle: (tag, on) => submit({ action: 'cards', paths: batch.paths, [on ? 'addTags' : 'removeTags']: [tag] }),
            onCreate: name => createAndTag(batch.paths, name) })) : null),
      h('button', { type: 'button', className: 'dsh-tavern-btn', disabled: none, onClick: () => {
        const starred = !chosen.every(card => card.starred);
        submit({ action: 'cards', paths: batch.paths, starred });
      } }, chosen.length && chosen.every(card => card.starred) ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏")));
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
  return { visible, columns, tags, toolbar, batchBar, tagChecklist, toggleStar, untag, disabled, tagLabel };
}

// The detail page's tags: one quiet line (# 同人 · 长篇世界观 · 待玩, or 「添加标签」) that wraps at any count; a click opens
// the same checklist as the card's menu, where tags are ticked on and off.
function TavernLibraryItemTags({ card, organization }) {
  const h = React.createElement, popup = useInlinePopup({ focusSelector: 'input' });
  if (!card) return null;
  const tags = card.tags || [];
  const { tagLabel } = organization, editLabel = (tags.length ? (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改") : (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")) + tagLabel;
  return h('span', { className: 'fork-inline-anchor dsh-tavern-card-detail-tags', ref: popup.root, onKeyDown: popup.keys },
    h('button', { ref: popup.trigger, type: 'button', className: 'dsh-tavern-card-tagline' + (tags.length ? '' : ' is-empty'), disabled: organization.disabled,
      'aria-label': tags.length ? tagLabel + '：' + tags.join('、') + '，' + editLabel : editLabel, title: editLabel, 'aria-haspopup': 'menu', 'aria-expanded': popup.open,
      onClick: () => popup.setOpen(!popup.open) },
      h(packUi.Glyph, { name: 'hash' }),
      tags.length ? tags.map(tag => h('span', { key: tag, className: 'dsh-tavern-card-tagline-tag' }, tag)) : h('span', null, editLabel)),
    popup.open ? popup.layer({ className: 'fork-inline-pop dsh-tavern-card-tag-pop', role: 'menu', 'aria-label': tagLabel, onKeyDown: inlineMenuKeys }, organization.tagChecklist(card)) : null);
}
