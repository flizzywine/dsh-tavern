// Player-only MVU variable inspector for the current story floor. Editing is a
// direct card-side write; it never reaches the foreground model or reruns MVU.
function TavernMvuVariables(props) {
  const h = React.createElement;
  const desktop = typeof useTavernDesktopUi === 'function' && useTavernDesktopUi();
  const Action = desktop ? DshButton : 'button';
  const view = props.view || {};
  const helper = view.tavernHelper || null;
  const visibility = React.useMemo(function () {
    const raw = view.mvuVisibility || (helper && helper.mvuVisibility) || null;
    return typeof normalizeMvuVisibility === 'function' ? normalizeMvuVisibility(raw) : null;
  }, [view.mvuVisibility, helper && helper.mvuVisibility]);
  const viewFloor = React.useMemo(function () { return readMvuVariableFloor(helper, view.latestAssistantTurn); }, [helper, view.latestAssistantTurn]);
  const floorKey = viewFloor ? JSON.stringify([props.sessionId, viewFloor.turn, viewFloor.messageId, viewFloor.swipeId, visibility]) : '';
  const revision = helper && helper.lifecycleRevision;
  // Reopening or saving again can precede the view refresh. Use the reply only for this snapshot.
  const [saved, setSaved] = React.useState(null);
  const floor = saved && saved.viewFloor === viewFloor && saved.key === floorKey && saved.revision === revision ? saved.floor : viewFloor;
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState('fields');
  const [draft, setDraft] = React.useState(null);
  const [jsonText, setJsonText] = React.useState('');
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const loadedRef = React.useRef(null);
  const liveRef = React.useRef(null);
  liveRef.current = { key: floorKey, revision, viewFloor, floor };
  const dirtyRef = React.useRef(false);
  dirtyRef.current = dirty;
  const mvuTabsRef = React.useRef(null);
  const editable = Boolean(floor && floor.statData);
  const mvuTabsSliding = useSlidingIndicator(mvuTabsRef, tab, {
    enabled: Boolean(open && floor && editable),
    variant: 'pill',
    selector: 'button[role="tab"][aria-selected="true"]',
    deps: [open, editable]
  });

  function editorData(source) {
    const data = source.statData || {};
    return visibility && !source.displayData && typeof maskMvuStatDataForEditor === 'function'
      ? maskMvuStatDataForEditor(data, visibility) : data;
  }
  // A saved projection may omit the input to revealWhen. Compare the two
  // projections instead of testing the condition again on masked data.
  function locked(value, display) {
    return value === MVU_HIDDEN_SENTINEL && display !== value;
  }
  function hiddenField(path) {
    const base = loadedRef.current;
    if (!base || !base.display) return null;
    const displayText = rawAtPath(base.display, path);
    return locked(rawAtPath(base.data, path), displayText) ? { displayText } : null;
  }
  function parseDraft() {
    const parsed = parseMvuStatData(jsonText);
    function preserveLocks(data, base, display) {
      if (!data || typeof data !== 'object' || !base || typeof base !== 'object') return;
      for (const key of Object.keys(data)) {
        if (!Object.hasOwn(base, key)) continue;
        if (locked(base[key], display?.[key])) data[key] = MVU_HIDDEN_SENTINEL;
        else preserveLocks(data[key], base[key], display?.[key]);
      }
    }
    const base = loadedRef.current;
    if (base && base.display) preserveLocks(parsed, base.data, base.display);
    return parsed;
  }
  function loadDraft(snapshot) {
    const data = mvuCloneJson(editorData(snapshot.floor));
    const display = visibility && (snapshot.floor.displayData || maskMvuStatDataForDisplay(snapshot.floor.statData, visibility));
    loadedRef.current = { key: snapshot.key, revision: snapshot.revision, data, display };
    setDraft(data);
    setJsonText(serializeMvuStatData(data));
    setDirty(false);
  }
  // A refresh can change the floor while the field or JSON draft is still open.
  function matchesDraft(base, current) {
    return base && current.floor && base.key === current.key && base.revision === current.revision
      && JSON.stringify(base.data) === JSON.stringify(editorData(current.floor));
  }
  React.useEffect(function () {
    if (!open) return;
    if (!floor) { loadedRef.current = null; return; }
    const changedFloor = !loadedRef.current || loadedRef.current.key !== floorKey;
    if (dirtyRef.current && !changedFloor) return;
    loadDraft(liveRef.current);
    if (changedFloor) { setError(''); setNotice(''); }
  }, [open, floorKey, revision, floor && floor.variables]);

  function toggle() {
    if (open) setOpen(false);
    else { loadedRef.current = null; setTab('fields'); setError(''); setNotice(''); setOpen(true); }
  }
  function editPath(path, value) {
    if (path.some(function (key) { return key === '__proto__' || key === 'constructor' || key === 'prototype'; })) {
      setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.59745582", { p0: String(path.at(-1)) }) : ('不支持的变量名：' + String(path.at(-1)))));
      return;
    }
    if (hiddenField(path)) return;
    setDraft(function (current) { return mvuSetAtPath(current, path, value); });
    setDirty(true); setNotice(''); setError('');
  }
  function switchTab(next) {
    if (next === tab) return;
    if (next === 'fields') {
      try { setDraft(parseDraft()); }
      catch (e) { setError(String(e.message || e)); return; }
    } else {
      setJsonText(serializeMvuStatData(draft));
    }
    setError(''); setTab(next);
  }
  function reset() {
    if (!floor) return;
    loadDraft(liveRef.current);
    setError(''); setNotice('');
  }
  function staleDraft() {
    setError((globalThis.__dshTavernT?.("mvuVariables.5c3d1853") ?? "对话已变化，变量未保存。请刷新后再试。"));
    liveTavernView.invalidate(props.sessionId);
  }
  async function save() {
    if (busy || !floor || !floor.statData) return;
    const base = loadedRef.current;
    if (!matchesDraft(base, liveRef.current)) return staleDraft();
    let statData = draft;
    if (tab === 'json') {
      try { statData = parseDraft(); }
      catch (e) { setError(String(e.message || e)); return; }
    }
    if (visibility && !floor.displayData && typeof restoreHiddenMvuStatData === 'function') {
      statData = restoreHiddenMvuStatData(statData, floor.statData, visibility, { lockHidden: true });
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await rpc('updateMvuPanelVariables', Object.assign(mvuVariablesUpdateRequest({
        sessionId: props.sessionId,
        floor: floor,
        statData: statData,
        lifecycleRevision: revision
      }), { variableUpdate: { afterTurn: floor.turn, before: base.data } }), props.sessionId);
      const current = liveRef.current;
      if (current.key !== base.key) return;
      if (result && result.stale) return staleDraft();
      if (!matchesDraft(base, current)) {
        loadDraft(current);
        liveTavernView.invalidate(props.sessionId);
        return;
      }
      const committed = result && result.updated && result.variables && result.variables.stat_data;
      if (committed) statData = committed;
      const next = { ...current, floor: { ...current.floor, statData, displayData: result && result.displayData } };
      if (committed) setSaved(next);
      loadDraft(next);
      const clamped = result && Array.isArray(result.clamped) ? result.clamped.length : 0;
      setNotice((globalThis.__dshTavernT?.("mvuVariables.7546035d") ?? "已保存到当前楼层") + (floor.turn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.7fc0ecfd", { p0: floor.turn }) : ('（第 ' + floor.turn + ' 轮）')) : ' #' + floor.messageId) + '。' + (clamped ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.92c678c1", { p0: clamped }) : (clamped + ' 项超出了卡写的范围，已按范围收回。')) : '') + (globalThis.__dshTavernT?.("mvuVariables.c47d8356") ?? "下一轮生成会读取新变量。"));
      liveTavernView.invalidate(props.sessionId);
    } catch (e) { if (liveRef.current.key === base.key) setError(String(e.message || e)); }
    finally { setBusy(false); }
  }

  // a leaf is one shared inline field (text / number commit on Enter or blur into the
  // draft; 保存修改 still writes the floor), a yes/no leaf the shared switch.
  function leaf(value, path, label, key) {
    if (typeof value === 'boolean') {
      return h(InlineRow, { key: key, className: 'dsh-mvu-field', label: label },
        h('span', { className: 'dsh-mvu-check' },
          h(Switch, { label: label, checked: value, disabled: busy, onChange: function (next) { editPath(path, next); } }),
          value ? (globalThis.__dshTavernT?.("common.30160a21") ?? "是") : (globalThis.__dshTavernT?.("common.8bf5c10a") ?? "否")));
    }
    if (typeof value === 'number' || typeof value === 'string') {
      const number = typeof value === 'number';
      return h(InlineField, { key: key, className: 'dsh-mvu-field', kind: number ? 'number' : 'text', label: label, trim: false, disabled: busy,
        value: number ? (Number.isFinite(value) ? value : 0) : value, validate: number ? function (next) { return next === null ? (globalThis.__dshTavernT?.("common.5956fe52") ?? "请输入数字") : ''; } : undefined,
        onCommit: function (next) { editPath(path, next); } });
    }
    return h(InlineRow, { key: key, className: 'dsh-mvu-field', label: label }, h('span', { className: 'dsh-mvu-null' }, 'null'));
  }

  function rawAtPath(root, path) {
    let cur = root;
    for (let i = 0; i < path.length; i += 1) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = cur[path[i]];
    }
    return cur;
  }

  function node(value, path, label, depth) {
    const key = JSON.stringify(path);
    const hiddenInfo = hiddenField(path);
    if (hiddenInfo) {
      return h(InlineRow, { key: key, className: 'dsh-mvu-field', label: label },
        h('span', { className: 'dsh-mvu-hidden', title: (globalThis.__dshTavernT?.("mvuVariables.266a0695") ?? "隐藏属性，具体数值不可查看或直接修改") }, '🔒 ' + hiddenInfo.displayText));
    }
    if (Array.isArray(value)) {
      return h('details', { key: key, className: 'dsh-mvu-node', open: depth < 1 },
        h('summary', null, h('span', { className: 'dsh-mvu-node-label' }, label), h('span', { className: 'dsh-mvu-kind' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.667496c5", { p0: value.length }) : ('数组 · ' + value.length)))),
        value.length ? value.map(function (item, index) { return node(item, path.concat(index), String(index), depth + 1); }) : h('span', { className: 'dsh-mvu-empty' }, (globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空")));
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value);
      return h('details', { key: key, className: 'dsh-mvu-node', open: depth < 1 },
        h('summary', null, h('span', { className: 'dsh-mvu-node-label' }, label), h('span', { className: 'dsh-mvu-kind' }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: entries.length }) : (entries.length + ' 项')))),
        entries.length ? entries.map(function ([childKey, child]) { return node(child, path.concat(childKey), childKey, depth + 1); }) : h('span', { className: 'dsh-mvu-empty' }, (globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空")));
    }
    return leaf(value, path, label, key);
  }
  const badge = floor ? (floor.turn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: floor.turn }) : ('第 ' + floor.turn + ' 轮')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.5f68dd8b", { p0: floor.messageId }) : ('楼层 #' + floor.messageId))) : (globalThis.__dshTavernT?.("common.5dbd0154") ?? "暂无");
  return h('section', { className: 'dsh-tavern-status-section dsh-mvu-variables', 'aria-label': (globalThis.__dshTavernT?.("common.9aa7a02c") ?? "MVU 变量") },
    h('div', { className: 'dsh-tavern-character-design-head' },
      h('button', { type: 'button', className: 'dsh-ledger-toggle', 'aria-expanded': open, onClick: toggle },
        (globalThis.__dshTavernT?.("common.9aa7a02c") ?? "MVU 变量"), h('span', null, open ? (globalThis.__dshTavernT?.("common.5d581564") ?? "收起") : (globalThis.__dshTavernT?.("common.f7acefd2") ?? "查看"))),
      h('span', { className: 'dsh-mvu-floor' }, badge)),
    h('p', { className: 'dsh-tavern-status-empty' },
      !helper ? (globalThis.__dshTavernT?.("mvuVariables.d6939b21") ?? "当前会话没有可用的酒馆变量上下文。")
        : helper.mvuEnabled === false ? (globalThis.__dshTavernT?.("mvuVariables.d67cc26b") ?? "本局没有启用 MVU 兼容运行时。")
          : !floor ? (globalThis.__dshTavernT?.("mvuVariables.62220db2") ?? "还没有可编辑的楼层。")
            : editable ? (floor.turn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.70e91f9a", { p0: floor.turn, p1: floor.messageId }) : ('第 ' + floor.turn + ' 轮楼层 #' + floor.messageId)) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("mvuVariables.5f68dd8b", { p0: floor.messageId }) : ('楼层 #' + floor.messageId))) + (globalThis.__dshTavernT?.("mvuVariables.e00bcaea") ?? " 的 MVU 状态数据。保存后下一轮从这些值接着走；更早的楼层不变，也不会重新结算。")
              : (globalThis.__dshTavernT?.("mvuVariables.00fa75f8") ?? "当前楼层还没有 MVU 状态数据。首次变量结算后会出现。")),
    open && floor && editable ? h('div', null,
      h('div', { ref: mvuTabsRef, className: 'dsh-ledger-tabs dsh-mvu-tabs', role: 'tablist', 'aria-label': (globalThis.__dshTavernT?.("mvuVariables.e9a7f465") ?? "MVU 变量编辑方式") },
        mvuTabsSliding.element,
        [['fields', (globalThis.__dshTavernT?.("mvuVariables.77a49f2c") ?? "字段")], ['json', 'JSON']].map(function ([id, label]) {
          return h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, onClick: function () { switchTab(id); } }, label);
        })),
      tab === 'fields'
        ? h('div', { key: 'fields', className: 'dsh-mvu-tree dsh-tab-panel-enter' },
          Object.keys(draft || {}).length
            ? Object.entries(draft || {}).map(function ([key, value]) { return node(value, [key], key, 0); })
            : h('p', { className: 'dsh-tavern-status-empty' }, (globalThis.__dshTavernT?.("mvuVariables.dd5cac74") ?? "状态数据还是空的。可以在 JSON 里添加字段。")))
        : h('div', { key: 'json', className: 'dsh-tab-panel-enter' },
          h('p', { className: 'dsh-tavern-status-empty' }, (globalThis.__dshTavernT?.("mvuVariables.fd8a37f1") ?? "直接编辑 stat_data。schema、display_data 和其他变量字段会原样保留。")),
          // the shared draft text area.
          h(TextArea, { className: 'dsh-mvu-json', value: jsonText, spellCheck: false, disabled: busy, label: (globalThis.__dshTavernT?.("mvuVariables.d5a4b634") ?? "MVU 状态数据 JSON"), rows: 12,
            onChange: function (next) { setJsonText(next); setDirty(true); setNotice(''); } })),
      error ? h('div', { className: 'dsh-card-error', role: 'alert' }, error) : null,
      notice ? h('p', { className: 'dsh-tavern-status-empty', role: 'status' }, notice) : null,
      h('div', { className: 'dsh-mvu-actions' },
        dirty ? h('span', { className: 'dsh-mvu-dirty' }, (globalThis.__dshTavernT?.("common.b035e280") ?? "有未保存的修改")) : null,
        h(Action, { type: 'button', className: 'dsh-mvu-reset', disabled: busy || !dirty, onClick: reset }, (globalThis.__dshTavernT?.("mvuVariables.457d449c") ?? "还原")),
        h(Action, { type: 'button', className: 'dsh-mvu-save', disabled: busy || !dirty, onClick: save }, busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.60b4ae90") ?? "保存修改")))
    ) : null);
}

function mvuCloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

// @include-domain mvu-variable-editor.js
